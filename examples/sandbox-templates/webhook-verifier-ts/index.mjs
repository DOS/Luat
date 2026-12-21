#!/usr/bin/env node
/**
 * DOS Law Sandbox Template 02: webhook-verifier-ts
 *
 * Demonstrates:
 *  1. HMAC-SHA256 Legal Watch webhook signing & verification using canonical headers:
 *     - X-DOS-Legal-Timestamp
 *     - X-DOS-Legal-Delivery-Id
 *     - X-DOS-Legal-Signature (v1=<64-hex>)
 *  2. Bounded TTL replay guard preventing duplicate delivery replay & unbounded memory growth.
 *  3. Ephemeral loopback webhook receiver verifying valid, replayed, tampered, and expired deliveries.
 *
 * Run offline (default in StackBlitz/CodeSandbox):
 *   node index.mjs --mock
 *
 * Run live verification check:
 *   DOS_WEBHOOK_SECRET=<your-webhook-secret> node index.mjs
 */

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
const DEFAULT_TOLERANCE_SECONDS = 300;
const MIN_SECRET_LENGTH = 16;
const SIGNATURE_PREFIX = "v1=";
const HEX_64_RE = /^[0-9a-f]{64}$/;
const INT_RE = /^[0-9]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const REQUEST_TIMEOUT_MS = 10_000;

export function redactSecrets(value, extraSecrets = []) {
  let text = String(value ?? "");
  for (const secret of extraSecrets) {
    if (typeof secret === "string" && secret.length >= 4) {
      text = text.split(secret).join("[REDACTED]");
    }
  }
  return text
    .replace(/\bdos_sk_[A-Za-z0-9_-]{4,}\b/g, "dos_sk_[REDACTED]")
    .replace(/\bwhsec_[A-Za-z0-9_-]{4,}\b/g, "whsec_[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1[REDACTED]");
}

export function validateApiBaseUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new RangeError("DOS_LAW_BASE_URL must be a non-empty URL.");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new RangeError("Invalid DOS_LAW_BASE_URL: malformed URL.");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError("DOS_LAW_BASE_URL must not contain embedded credentials.");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:") {
    return parsed.toString().replace(/\/+$/, "");
  }
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(hostname)) {
    return parsed.toString().replace(/\/+$/, "");
  }
  throw new RangeError(
    `Unsafe DOS_LAW_BASE_URL protocol/host (${parsed.protocol}//${hostname}): only https:// or loopback http:// (127.0.0.1, localhost, [::1]) is allowed.`
  );
}

/**
 * Bounded TTL replay guard using insertion-ordered Map eviction.
 */
export class BoundedReplayGuard {
  constructor({ ttlSeconds = DEFAULT_TOLERANCE_SECONDS, maxEntries = 1000 } = {}) {
    this.ttlMs = ttlSeconds * 1000;
    this.maxEntries = maxEntries;
    this.seen = new Map();
  }

  prune(nowMs = Date.now()) {
    for (const [id, expiresAt] of this.seen) {
      if (expiresAt <= nowMs) {
        this.seen.delete(id);
      }
    }
  }

  checkAndRemember(deliveryId, nowMs = Date.now()) {
    this.prune(nowMs);
    const existing = this.seen.get(deliveryId);
    if (existing !== undefined && existing > nowMs) {
      return { accepted: false, reason: "duplicate_delivery_id" };
    }
    if (this.seen.size >= this.maxEntries) {
      // Fail closed when full of unexpired entries so unexpired IDs cannot be evicted for replay.
      return { accepted: false, reason: "replay_guard_capacity_exceeded" };
    }
    this.seen.set(deliveryId, nowMs + this.ttlMs);
    return { accepted: true };
  }

  get size() {
    return this.seen.size;
  }
}

function fallbackComputeSignature(secret, timestamp, rawBody) {
  const hmac = createHmac("sha256", secret).update(`${timestamp}.`, "utf8");
  if (typeof rawBody === "string") {
    hmac.update(rawBody, "utf8");
  } else {
    hmac.update(rawBody);
  }
  return `${SIGNATURE_PREFIX}${hmac.digest("hex")}`;
}

function fallbackSignWebhookPayload({ secret, rawBody, timestampSec, deliveryId }) {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`Webhook signing secret must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  const ts = timestampSec !== undefined ? Math.trunc(timestampSec) : Math.floor(Date.now() / 1000);
  const id = deliveryId ?? randomUUID();
  const signature = fallbackComputeSignature(secret, ts, rawBody);
  return {
    timestampSec: ts,
    deliveryId: id,
    signature,
    headers: {
      "X-DOS-Legal-Timestamp": String(ts),
      "X-DOS-Legal-Delivery-Id": id,
      "X-DOS-Legal-Signature": signature,
    },
  };
}

function getHeader(headers, targetName) {
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v.length > 1 ? null : v[0];
      return v;
    }
  }
  return undefined;
}

function fallbackVerifyWebhookSignature({
  secret,
  rawBody,
  headers,
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  nowSeconds = Math.floor(Date.now() / 1000),
}) {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    return { valid: false, code: "WEBHOOK_SIGNATURE_INVALID", reason: "invalid_or_missing_secret" };
  }
  const rawTs = getHeader(headers, "x-dos-legal-timestamp")?.trim();
  const deliveryId = getHeader(headers, "x-dos-legal-delivery-id")?.trim();
  const signature = getHeader(headers, "x-dos-legal-signature")?.trim();

  if (!rawTs || !INT_RE.test(rawTs)) {
    return { valid: false, code: "WEBHOOK_SIGNATURE_INVALID", reason: "invalid_timestamp" };
  }
  if (!deliveryId || !UUID_RE.test(deliveryId)) {
    return { valid: false, code: "WEBHOOK_SIGNATURE_INVALID", reason: "invalid_delivery_id_uuid" };
  }
  if (!signature || !signature.startsWith(SIGNATURE_PREFIX)) {
    return { valid: false, code: "WEBHOOK_SIGNATURE_INVALID", reason: "invalid_signature_version" };
  }
  const timestamp = Number.parseInt(rawTs, 10);
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_REPLAY_EXPIRED",
      reason: "timestamp_outside_tolerance",
    };
  }
  const providedHex = signature.slice(SIGNATURE_PREFIX.length);
  if (!HEX_64_RE.test(providedHex)) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "invalid_signature_format",
    };
  }
  const expectedSig = fallbackComputeSignature(secret, timestamp, rawBody);
  const expectedBuf = Buffer.from(expectedSig.slice(SIGNATURE_PREFIX.length), "hex");
  const providedBuf = Buffer.from(providedHex, "hex");
  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    return {
      valid: false,
      deliveryId,
      timestamp,
      code: "WEBHOOK_SIGNATURE_INVALID",
      reason: "signature_mismatch",
    };
  }
  return { valid: true, deliveryId, timestamp };
}

async function loadWebhookHelpers() {
  for (const specifier of ["@dos.ai/law", "../../../sdks/typescript/dist/index.js"]) {
    try {
      const mod = await import(specifier);
      if (mod?.signWebhookPayload && mod?.verifyWebhookSignature) {
        return {
          source: specifier,
          signWebhookPayload: mod.signWebhookPayload,
          verifyWebhookSignature: mod.verifyWebhookSignature,
        };
      }
    } catch {
      // Fall through to pure Node 22 crypto fallback.
    }
  }
  return {
    source: "node-stdlib-fallback",
    signWebhookPayload: fallbackSignWebhookPayload,
    verifyWebhookSignature: fallbackVerifyWebhookSignature,
  };
}

async function startMockWebhookReceiver({ secret, verifyWebhookSignature, replayGuard }) {
  const server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/webhooks/dos-law") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, code: "NOT_FOUND" }));
      return;
    }

    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const verification = verifyWebhookSignature({
        secret,
        rawBody,
        headers: req.headers,
        toleranceSeconds: DEFAULT_TOLERANCE_SECONDS,
      });

      if (!verification.valid) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            code: verification.code,
            reason: verification.reason,
          })
        );
        return;
      }

      const replay = replayGuard.checkAndRemember(verification.deliveryId);
      if (!replay.accepted) {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            code: "WEBHOOK_REPLAY_DETECTED",
            reason: replay.reason,
            delivery_id: verification.deliveryId,
          })
        );
        return;
      }

      let event;
      try {
        event = JSON.parse(rawBody);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, code: "INVALID_JSON" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          accepted: true,
          delivery_id: verification.deliveryId,
          event_type: event.event_type,
        })
      );
    });
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}/webhooks/dos-law`,
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  };
}

async function postWebhook(url, rawBody, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: rawBody,
      signal: controller.signal,
    });
    const body = await response.json();
    return { status: response.status, body };
  } finally {
    clearTimeout(timer);
  }
}

export async function runSandbox({ mock = false, env = process.env } = {}) {
  const configuredBaseUrl = validateApiBaseUrl(env.DOS_LAW_BASE_URL || DEFAULT_BASE_URL);
  const secret =
    env.DOS_WEBHOOK_SECRET || (mock ? "sandbox_demo_webhook_secret_32_chars" : "");
  const secretsToRedact = [secret, env.DOS_API_KEY ?? ""].filter(Boolean);

  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `DOS_WEBHOOK_SECRET (at least ${MIN_SECRET_LENGTH} chars) is required in live mode. Pass --mock for offline loopback mode.`
    );
  }

  const helpers = await loadWebhookHelpers();
  const replayGuard = new BoundedReplayGuard({
    ttlSeconds: DEFAULT_TOLERANCE_SECONDS,
    maxEntries: 500,
  });

  const sampleEvent = {
    event_type: "legal.document.amended",
    delivery_id: randomUUID(),
    occurred_at: new Date().toISOString(),
    doc_uri: "vn/nd/2020/123-nd-cp",
    node_uri: "vn/nd/2020/123-nd-cp/art-10",
    summary: "Nghị định 70/2025/NĐ-CP sửa đổi Điều 10 Nghị định 123/2020/NĐ-CP về hóa đơn điện tử.",
  };
  const rawBody = JSON.stringify(sampleEvent);
  const nowSec = Math.floor(Date.now() / 1000);

  let receiver = null;
  try {
    const signedValid = helpers.signWebhookPayload({
      secret,
      rawBody,
      timestampSec: nowSec,
      deliveryId: sampleEvent.delivery_id,
    });

    const signedExpired = helpers.signWebhookPayload({
      secret,
      rawBody,
      timestampSec: nowSec - (DEFAULT_TOLERANCE_SECONDS + 300),
      deliveryId: randomUUID(),
    });

    if (mock) {
      receiver = await startMockWebhookReceiver({
        secret,
        verifyWebhookSignature: helpers.verifyWebhookSignature,
        replayGuard,
      });

      const validDelivery = await postWebhook(receiver.url, rawBody, signedValid.headers);
      const replayDelivery = await postWebhook(receiver.url, rawBody, signedValid.headers);
      const tamperedBody = JSON.stringify({ ...sampleEvent, summary: "TAMPERED_SUMMARY" });
      const tamperedDelivery = await postWebhook(receiver.url, tamperedBody, signedValid.headers);
      const expiredDelivery = await postWebhook(receiver.url, rawBody, signedExpired.headers);

      return {
        template: "webhook-verifier-ts",
        mode: "mock",
        sdk_source: helpers.source,
        configured_base_url: configuredBaseUrl,
        secret_redacted: true,
        canonical_headers: [
          "X-DOS-Legal-Timestamp",
          "X-DOS-Legal-Delivery-Id",
          "X-DOS-Legal-Signature",
        ],
        signature_prefix: signedValid.signature.slice(0, 3),
        replay_guard: {
          ttl_seconds: DEFAULT_TOLERANCE_SECONDS,
          max_entries: 500,
          tracked_deliveries: replayGuard.size,
        },
        deliveries: {
          valid: validDelivery,
          replay: replayDelivery,
          tampered: tamperedDelivery,
          expired: expiredDelivery,
        },
      };
    }

    // Live self-test mode: locally sign & verify with configured secret without mutating remote state.
    const verified = helpers.verifyWebhookSignature({
      secret,
      rawBody,
      headers: signedValid.headers,
      toleranceSeconds: DEFAULT_TOLERANCE_SECONDS,
    });
    const firstCheck = replayGuard.checkAndRemember(signedValid.deliveryId);
    const secondCheck = replayGuard.checkAndRemember(signedValid.deliveryId);

    return {
      template: "webhook-verifier-ts",
      mode: "live",
      sdk_source: helpers.source,
      configured_base_url: configuredBaseUrl,
      secret_redacted: true,
      verification_valid: verified.valid,
      replay_guard_blocked_duplicate: firstCheck.accepted && !secondCheck.accepted,
    };
  } catch (err) {
    throw new Error(redactSecrets(err instanceof Error ? err.message : String(err), secretsToRedact));
  } finally {
    if (receiver) {
      await receiver.close();
    }
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const mock = process.argv.includes("--mock");
  runSandbox({ mock })
    .then((report) => {
      const safeJson = redactSecrets(JSON.stringify(report, null, 2), [
        process.env.DOS_WEBHOOK_SECRET ?? "",
        process.env.DOS_API_KEY ?? "",
      ]);
      process.stdout.write(`${safeJson}\n`);
    })
    .catch((err) => {
      const safeMsg = redactSecrets(err instanceof Error ? err.message : String(err), [
        process.env.DOS_WEBHOOK_SECRET ?? "",
        process.env.DOS_API_KEY ?? "",
      ]);
      process.stderr.write(`Error: ${safeMsg}\n`);
      process.exitCode = 1;
    });
}
