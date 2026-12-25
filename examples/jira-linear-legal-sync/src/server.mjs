/**
 * Zero-dependency Node.js HTTP webhook receiver for DOS Legal Watch events.
 * Enforces HTTP method (`405`), 1 MiB body cap (`413`), constant-time HMAC-SHA256
 * (`401`), ±300s replay protection, non-evicting `in_flight`/`done` deduplication
 * (`409` duplicate / `503` in-flight or saturated), and fail-safe `in_flight`
 * release on downstream Jira/Linear dispatch failure (`502`).
 *
 * @license Apache-2.0
 */

import http from "node:http";
import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_REPLAY_TOLERANCE_SECONDS,
  DeliveryReplayCache,
  MAX_WEBHOOK_BODY_BYTES,
  redactSecrets,
} from "./security.mjs";
import { verifyDosLegalWebhook } from "./webhook.mjs";
import { syncWebhookEvent } from "./sync.mjs";

const POSITIVE_INT_RE = /^\d+$/;

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(body);
}

async function readRequestBodyBounded(req, maxBytes) {
  const rawContentLength = req.headers["content-length"];
  if (typeof rawContentLength === "string" && POSITIVE_INT_RE.test(rawContentLength.trim())) {
    const declared = Number(rawContentLength.trim());
    if (declared > maxBytes) {
      return { ok: false, reason: "payload_too_large", buffer: null };
    }
  }

  const chunks = [];
  let total = 0;

  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        return { ok: false, reason: "payload_too_large", buffer: null };
      }
      chunks.push(buf);
    }
  } catch {
    return { ok: false, reason: "stream_error", buffer: null };
  }

  return { ok: true, reason: null, buffer: Buffer.concat(chunks) };
}

/**
 * Creates a Node.js `http` request listener for DOS Legal Watch webhooks.
 */
export function createWebhookRequestHandler({
  secret,
  webhookPath = "/webhooks/dos-legal",
  replayCache = new DeliveryReplayCache(),
  toleranceSeconds = DEFAULT_REPLAY_TOLERANCE_SECONDS,
  maxBodyBytes = MAX_WEBHOOK_BODY_BYTES,
  now = () => Date.now(),
  onEvent = null,
  syncOptions = {},
  secretsToRedact = [],
} = {}) {
  const normalizedPath = webhookPath.startsWith("/") ? webhookPath : `/${webhookPath}`;
  const allSecretsToRedact = [
    ...(typeof secret === "string" ? [secret] : []),
    ...(typeof syncOptions?.jira?.apiToken === "string" ? [syncOptions.jira.apiToken] : []),
    ...(typeof syncOptions?.linear?.apiKey === "string" ? [syncOptions.linear.apiKey] : []),
    ...secretsToRedact,
  ];

  return async function handleRequest(req, res) {
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      sendJson(res, 400, { ok: false, code: "INVALID_REQUEST_URL", message: "Malformed request URL." });
      return;
    }

    if (pathname === "/healthz") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(
          res,
          405,
          { ok: false, code: "METHOD_NOT_ALLOWED", message: "Only GET is allowed on /healthz." },
          { Allow: "GET, HEAD" },
        );
        return;
      }
      sendJson(res, 200, {
        ok: true,
        status: "healthy",
        in_flight: replayCache.inFlightCount(now()),
        disclaimer: BILINGUAL_DISCLAIMER,
      });
      return;
    }

    if (pathname !== normalizedPath) {
      sendJson(res, 404, { ok: false, code: "NOT_FOUND", message: "Route not found." });
      return;
    }

    if (req.method !== "POST") {
      sendJson(
        res,
        405,
        { ok: false, code: "METHOD_NOT_ALLOWED", message: "Only POST is allowed on the webhook endpoint." },
        { Allow: "POST" },
      );
      return;
    }

    const bodyRead = await readRequestBodyBounded(req, maxBodyBytes);
    if (!bodyRead.ok) {
      if (bodyRead.reason === "payload_too_large") {
        sendJson(res, 413, {
          ok: false,
          code: "WEBHOOK_PAYLOAD_TOO_LARGE",
          message: `Webhook body exceeds ${maxBodyBytes} byte limit.`,
        });
        if (!req.destroyed) {
          let drained = 0;
          const drainCap = Math.max(maxBodyBytes * 2, 2 * 1024 * 1024);
          req.on("data", (chunk) => {
            drained += chunk.byteLength;
            if (drained > drainCap) {
              req.destroy();
            }
          });
          req.resume();
        }
        return;
      }
      sendJson(res, 400, {
        ok: false,
        code: "WEBHOOK_STREAM_ERROR",
        message: "Failed to read webhook request body.",
      });
      return;
    }

    const verification = verifyDosLegalWebhook({
      secret,
      rawBody: bodyRead.buffer,
      headers: req.headers,
      rawHeaders: req.rawHeaders,
      replayCache,
      nowMs: now(),
      toleranceSeconds,
      maxBodyBytes,
      acquireInFlight: true,
    });

    if (!verification.ok) {
      const extraHeaders = verification.status === 503 ? { "Retry-After": "5" } : {};
      sendJson(
        res,
        verification.status,
        {
          ok: false,
          code: verification.code,
          ...(verification.deliveryId ? { delivery_id: verification.deliveryId } : {}),
          message: redactSecrets(verification.message, allSecretsToRedact),
        },
        extraHeaders,
      );
      return;
    }

    try {
      const syncResult = onEvent
        ? await onEvent(verification.event, {
            deliveryId: verification.deliveryId,
            branch: verification.branch,
          })
        : await syncWebhookEvent(verification.event, {
            ...syncOptions,
            now: new Date(now()),
          });

      const markedDone = replayCache.markDone(verification.deliveryId, now()) !== false;
      sendJson(res, 200, {
        ok: true,
        status: "processed",
        delivery_id: verification.deliveryId,
        event_type: verification.event.event_type,
        branch: verification.branch,
        dedup_recorded: markedDone,
        ...(!markedDone
          ? {
              warning:
                "Delivery processed, but replay cache could not record completion because all slots are occupied by active in-flight deliveries.",
            }
          : {}),
        result: redactSecrets(syncResult, allSecretsToRedact),
        disclaimer: BILINGUAL_DISCLAIMER,
      });
    } catch (err) {
      // Release only this worker's in_flight lock on dispatch failure so DOS Legal Watch retries succeed.
      replayCache.releaseInFlight(verification.deliveryId, verification.inFlightToken);
      sendJson(res, 502, {
        ok: false,
        code: "SYNC_DISPATCH_FAILED",
        delivery_id: verification.deliveryId,
        message: redactSecrets(err instanceof Error ? err.message : String(err), allSecretsToRedact),
      });
    }
  };
}

/**
 * Creates a configured Node.js `http.Server` for receiving signed DOS Legal Watch webhooks.
 */
export function createWebhookServer(options = {}) {
  const server = http.createServer(createWebhookRequestHandler(options));
  server.requestTimeout = options.requestTimeoutMs ?? 30_000;
  server.headersTimeout = options.headersTimeoutMs ?? 15_000;
  server.keepAliveTimeout = options.keepAliveTimeoutMs ?? 5_000;
  return server;
}
