import { realpathSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { redactSecrets, sanitizeHttpUrl } from "./format.ts";
import {
  createLegalWatchHandler,
  type VerifyWebhookSignatureFn,
} from "./legal-watch.ts";
import {
  createDosLawClient,
  DEFAULT_LAW_BASE_URL,
  loadDosLawSdk,
  MAX_WEBHOOK_BODY_BYTES,
  parseRequestUrl,
  PayloadTooLargeError,
  readRawBody,
  recordBoundedSeen,
  sendJson,
  type LawApiClient,
} from "./sdk.ts";
import {
  createZaloOaClient,
  DEFAULT_ZALO_API_BASE_URL,
  handleZaloWebhookEvent,
  precheckZaloSignatureHeader,
  verifyZaloWebhookSignature,
  type ZaloOaSender,
  type ZaloWebhookEvent,
} from "./zalo.ts";
import type { WebhookEvent } from "@dos.ai/law";

export interface ZaloBotConfig {
  zaloAppId: string;
  zaloOaSecret: string;
  zaloOaAccessToken: string;
  zaloAlertUserIds: string[];
  dosApiKey: string;
  dosLawBaseUrl: string;
  dosLegalWebhookSecret: string;
  zaloApiBaseUrl: string;
  port: number;
  host: string;
  zaloWebhookPath: string;
  dosLegalWebhookPath: string;
}

export interface ZaloBotServerHandlerOptions {
  zaloAppId: string;
  zaloOaSecret: string;
  dosLegalWebhookSecret: string;
  verifyWebhookSignature: VerifyWebhookSignatureFn;
  lawClient: LawApiClient;
  lawBaseUrl?: string;
  zalo: ZaloOaSender;
  subscribedUserIds: ReadonlyArray<string>;
  zaloWebhookPath?: string;
  dosLegalWebhookPath?: string;
  seenDeliveryIds?: Set<string>;
  seenZaloEventIds?: Set<string>;
  maxSeenEntries?: number;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  zaloToleranceMs?: number;
  nowSeconds?: () => number;
  nowMs?: () => number;
  getTodayIsoDate?: () => string;
  secrets?: ReadonlyArray<string | undefined>;
  onLegalWatchEvent?: (
    event: WebhookEvent,
    deliveryId: string
  ) => void | Promise<void>;
  onError?: (redactedMessage: string) => void;
}

function normalizePath(rawPath: string | undefined, fallback: string): string {
  const cleaned = (rawPath ?? fallback).trim() || fallback;
  return cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

function isZaloWebhookObject(value: unknown): value is ZaloWebhookEvent {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function getZaloEventDedupKey(event: ZaloWebhookEvent): string | null {
  if (event.event_name === "user_send_text") {
    const msgId =
      typeof event.message?.msg_id === "string"
        ? event.message.msg_id.trim()
        : "";
    if (msgId) {
      return `msg:${msgId}`;
    }
    const senderId =
      typeof event.sender?.id === "string" ? event.sender.id.trim() : "";
    if (senderId) {
      return `text:${senderId}:${String(event.timestamp ?? "")}`;
    }
    return null;
  }
  if (event.event_name === "follow") {
    const rawId = event.follower?.id ?? event.sender?.id;
    const followerId = typeof rawId === "string" ? rawId.trim() : "";
    if (followerId) {
      return `follow:${followerId}:${String(event.timestamp ?? "")}`;
    }
  }
  return null;
}

/**
 * Creates the unified zero-dep `node:http` handler serving Zalo OA webhooks and
 * DOS Legal Watch webhooks (`/webhooks/dos-law`).
 */
export function createZaloBotServerHandler(
  options: ZaloBotServerHandlerOptions
) {
  const zaloWebhookPath = normalizePath(
    options.zaloWebhookPath,
    "/webhooks/zalo"
  );
  const dosLegalWebhookPath = normalizePath(
    options.dosLegalWebhookPath,
    "/webhooks/dos-law"
  );
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const maxSeenEntries = options.maxSeenEntries ?? 10_000;
  const seenZaloEventIds = options.seenZaloEventIds ?? new Set<string>();
  const inFlightZaloEventIds = new Set<string>();
  const secrets = options.secrets ?? [
    options.zaloOaSecret,
    options.dosLegalWebhookSecret,
  ];
  const resolveNowMs = () =>
    options.nowMs
      ? options.nowMs()
      : options.nowSeconds
        ? options.nowSeconds() * 1000
        : Date.now();

  const handleLegalWatch = createLegalWatchHandler({
    webhookSecret: options.dosLegalWebhookSecret,
    verifyWebhookSignature: options.verifyWebhookSignature,
    zalo: options.zalo,
    subscribedUserIds: options.subscribedUserIds,
    seenDeliveryIds: options.seenDeliveryIds,
    maxSeenEntries,
    maxBodyBytes,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: options.nowSeconds,
    secrets,
    onEvent: options.onLegalWatchEvent,
    onError: options.onError,
  });

  async function routeRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    const requestUrl = parseRequestUrl(req.url);
    if (!requestUrl) {
      sendJson(res, 400, { ok: false, error: "bad_request" });
      return;
    }

    if (
      req.method === "GET" &&
      (requestUrl.pathname === "/" || requestUrl.pathname === "/healthz")
    ) {
      sendJson(res, 200, { ok: true, service: "zalo-oa-law-bot" });
      return;
    }

    if (requestUrl.pathname === dosLegalWebhookPath) {
      await handleLegalWatch(req, res);
      return;
    }

    if (requestUrl.pathname !== zaloWebhookPath) {
      sendJson(res, 404, { ok: false, error: "not_found" });
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "method_not_allowed" });
      return;
    }

    let rawBody: Buffer;
    try {
      rawBody = await readRawBody(req, maxBodyBytes);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(res, 413, { ok: false, error: "payload_too_large" });
        return;
      }
      sendJson(res, 400, { ok: false, error: "request_stream_error" });
      return;
    }

    const headerPrecheck = precheckZaloSignatureHeader(
      options.zaloAppId,
      options.zaloOaSecret,
      req.headers
    );
    if (!headerPrecheck.valid) {
      sendJson(res, 401, {
        ok: false,
        error: "unauthorized",
        ...(headerPrecheck.reason ? { reason: headerPrecheck.reason } : {}),
      });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString("utf8"));
    } catch {
      sendJson(res, 400, { ok: false, error: "invalid_json" });
      return;
    }

    if (!isZaloWebhookObject(parsed)) {
      sendJson(res, 400, { ok: false, error: "invalid_zalo_payload" });
      return;
    }

    const sigCheck = verifyZaloWebhookSignature({
      appId: options.zaloAppId,
      oaSecret: options.zaloOaSecret,
      rawBody,
      headers: req.headers,
      timestamp: parsed.timestamp,
      payloadAppId: parsed.app_id,
      toleranceMs: options.zaloToleranceMs,
      nowMs: resolveNowMs(),
    });
    if (!sigCheck.valid) {
      sendJson(res, 401, {
        ok: false,
        error: "unauthorized",
        ...(sigCheck.reason ? { reason: sigCheck.reason } : {}),
      });
      return;
    }

    const dedupKey = getZaloEventDedupKey(parsed);
    if (dedupKey) {
      if (seenZaloEventIds.has(dedupKey)) {
        sendJson(res, 200, {
          ok: true,
          status: "duplicate",
          handled: false,
        });
        return;
      }
      if (inFlightZaloEventIds.has(dedupKey)) {
        sendJson(res, 200, {
          ok: true,
          status: "in_progress",
          handled: false,
        });
        return;
      }
      inFlightZaloEventIds.add(dedupKey);
    }

    try {
      const outcome = await handleZaloWebhookEvent(parsed, {
        lawClient: options.lawClient,
        lawBaseUrl: options.lawBaseUrl,
        zalo: options.zalo,
        secrets,
        getTodayIsoDate: options.getTodayIsoDate,
        onError: options.onError,
      });
      if (dedupKey) {
        recordBoundedSeen(seenZaloEventIds, dedupKey, maxSeenEntries);
      }
      sendJson(res, 200, {
        ok: true,
        handled: outcome.handled,
        ...(outcome.command ? { command: outcome.command } : {}),
      });
    } catch (err) {
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      options.onError?.(
        redactSecrets(
          `[zalo-oa-law-bot] Zalo webhook processing failed: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    } finally {
      if (dedupKey) {
        inFlightZaloEventIds.delete(dedupKey);
      }
    }
  }

  return async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    try {
      await routeRequest(req, res);
    } catch (err) {
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      options.onError?.(
        redactSecrets(
          `[zalo-oa-law-bot] Unexpected server error: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    }
  };
}

/**
 * Parses and validates runtime environment configuration for the Zalo OA bot.
 */
export function loadBotConfig(
  env: Record<string, string | undefined> = process.env
): ZaloBotConfig {
  const zaloAppId = env["ZALO_APP_ID"]?.trim() ?? "";
  if (!zaloAppId) {
    throw new Error("Missing required environment variable ZALO_APP_ID.");
  }

  const zaloOaSecret = env["ZALO_OA_SECRET"]?.trim() ?? "";
  if (!zaloOaSecret) {
    throw new Error("Missing required environment variable ZALO_OA_SECRET.");
  }

  const zaloOaAccessToken = env["ZALO_OA_ACCESS_TOKEN"]?.trim() ?? "";
  if (!zaloOaAccessToken) {
    throw new Error(
      "Missing required environment variable ZALO_OA_ACCESS_TOKEN."
    );
  }

  const dosApiKey = env["DOS_API_KEY"]?.trim() ?? "";
  if (!dosApiKey) {
    throw new Error("Missing required environment variable DOS_API_KEY.");
  }

  const dosLegalWebhookSecret =
    env["DOS_LEGAL_WEBHOOK_SECRET"]?.trim() ?? "";
  if (dosLegalWebhookSecret.length < 16) {
    throw new Error(
      "Missing or too short DOS_LEGAL_WEBHOOK_SECRET (minimum 16 characters)."
    );
  }

  const rawPort = env["PORT"]?.trim() ?? "8080";
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${rawPort}". Expected integer 1..65535.`);
  }

  const rawAlertIds = env["ZALO_ALERT_USER_IDS"] ?? "";
  const zaloAlertUserIds = Array.from(
    new Set(
      rawAlertIds
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    )
  );

  const dosLawBaseUrl = sanitizeHttpUrl(
    env["DOS_LAW_BASE_URL"]?.trim() || DEFAULT_LAW_BASE_URL
  );
  if (!dosLawBaseUrl) {
    throw new Error("Invalid DOS_LAW_BASE_URL: expected http:// or https:// URL.");
  }
  const zaloApiBaseUrl = sanitizeHttpUrl(
    env["ZALO_API_BASE_URL"]?.trim() || DEFAULT_ZALO_API_BASE_URL
  );
  if (!zaloApiBaseUrl) {
    throw new Error("Invalid ZALO_API_BASE_URL: expected http:// or https:// URL.");
  }

  return {
    zaloAppId,
    zaloOaSecret,
    zaloOaAccessToken,
    zaloAlertUserIds,
    dosApiKey,
    dosLawBaseUrl,
    dosLegalWebhookSecret,
    zaloApiBaseUrl,
    port,
    host: env["HOST"]?.trim() || "0.0.0.0",
    zaloWebhookPath: normalizePath(env["ZALO_WEBHOOK_PATH"], "/webhooks/zalo"),
    dosLegalWebhookPath: normalizePath(
      env["DOS_LEGAL_WEBHOOK_PATH"],
      "/webhooks/dos-law"
    ),
  };
}

async function main(): Promise<void> {
  const config = loadBotConfig();
  const secrets = [
    config.zaloOaSecret,
    config.zaloOaAccessToken,
    config.dosApiKey,
    config.dosLegalWebhookSecret,
  ];
  const logError = (msg: string) => {
    console.error(redactSecrets(msg, secrets));
  };

  const sdk = await loadDosLawSdk();
  const lawClient = await createDosLawClient({
    apiKey: config.dosApiKey,
    baseUrl: config.dosLawBaseUrl,
  });
  const zalo = createZaloOaClient({
    accessToken: config.zaloOaAccessToken,
    apiBaseUrl: config.zaloApiBaseUrl,
  });

  const server: Server = createServer(
    createZaloBotServerHandler({
      zaloAppId: config.zaloAppId,
      zaloOaSecret: config.zaloOaSecret,
      dosLegalWebhookSecret: config.dosLegalWebhookSecret,
      verifyWebhookSignature: sdk.verifyWebhookSignature,
      lawClient,
      lawBaseUrl: config.dosLawBaseUrl,
      zalo,
      subscribedUserIds: config.zaloAlertUserIds,
      zaloWebhookPath: config.zaloWebhookPath,
      dosLegalWebhookPath: config.dosLegalWebhookPath,
      secrets,
      onError: logError,
    })
  );

  const shutdown = () => {
    console.log("[zalo-oa-law-bot] Shutting down HTTP server...");
    server.close(() => {
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  server.listen(config.port, config.host, () => {
    console.log(
      `[zalo-oa-law-bot] Listening on http://${config.host}:${config.port} (Zalo: ${config.zaloWebhookPath}, Legal Watch: ${config.dosLegalWebhookPath}, API: ${config.dosLawBaseUrl})`
    );
  });
}

function isMainEntrypoint(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return (
      realpathSync(resolve(entry)) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isMainEntrypoint()) {
  main().catch((err) => {
    const raw = err instanceof Error ? err.message : String(err);
    console.error(
      redactSecrets(`[zalo-oa-law-bot] Fatal error: ${raw}`, [
        process.env["ZALO_OA_SECRET"],
        process.env["ZALO_OA_ACCESS_TOKEN"],
        process.env["DOS_API_KEY"],
        process.env["DOS_LEGAL_WEBHOOK_SECRET"],
      ])
    );
    process.exit(1);
  });
}
