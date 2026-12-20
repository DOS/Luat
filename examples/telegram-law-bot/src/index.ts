import { createHash, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { DosLawClient, DosLawClientOptions } from "@dos.ai/law";
import {
  handleTelegramUpdate,
  type LawApiClient,
  type TelegramSendMessageParams,
  type TelegramSender,
  type TelegramUpdate,
} from "./bot.ts";
import { redactSecrets } from "./format.ts";

export const DEFAULT_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_TELEGRAM_API_BASE_URL = "https://api.telegram.org";
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MiB
export const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";

export type BotMode = "polling" | "webhook";

export interface BotConfig {
  telegramBotToken: string;
  dosApiKey: string;
  dosLawBaseUrl: string;
  telegramApiBaseUrl: string;
  botMode: BotMode;
  port: number;
  host: string;
  webhookPath: string;
  webhookSecret?: string;
  pollTimeoutSeconds: number;
}

interface TelegramApiEnvelope<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

export interface TelegramClientOptions {
  botToken: string;
  apiBaseUrl?: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface TelegramPollingClient extends TelegramSender {
  getUpdates(params: {
    offset?: number;
    timeout?: number;
    signal?: AbortSignal;
  }): Promise<TelegramUpdate[]>;
}

/**
 * Loads `@dos.ai/law`'s `DosLawClient`, falling back to the local workspace build inside `DOS/Luat`.
 */
export async function createDosLawClient(
  options: DosLawClientOptions
): Promise<DosLawClient> {
  try {
    const sdk = await import("@dos.ai/law");
    return new sdk.DosLawClient(options);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== "ERR_MODULE_NOT_FOUND") {
      throw err;
    }

    const candidates = [
      new URL("../../../sdks/typescript/dist/index.js", import.meta.url).href,
      new URL("../../../../sdks/typescript/dist/index.js", import.meta.url).href,
    ];
    for (const candidateUrl of candidates) {
      try {
        const sdk = (await import(candidateUrl)) as typeof import("@dos.ai/law");
        return new sdk.DosLawClient(options);
      } catch {
        // Try next local workspace path
      }
    }
    throw err;
  }
}

/**
 * Creates a zero-dependency Telegram Bot API client powered by Node 22+ `fetch`.
 */
export function createTelegramClient(
  options: TelegramClientOptions
): TelegramPollingClient {
  const token = options.botToken.trim();
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN must be a non-empty string.");
  }
  const baseUrl = (options.apiBaseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL)
    .trim()
    .replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 45_000;

  async function callTelegramApi<T>(
    method: string,
    payload: Record<string, unknown>,
    externalSignal?: AbortSignal
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort(externalSignal?.reason);
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        throw new DOMException("Aborted", "AbortError");
      }
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    try {
      const response = await fetchImpl(`${baseUrl}/bot${token}/${method}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: controller.signal,
      });

      const rawText = await response.text();
      let parsed: TelegramApiEnvelope<T> | undefined;
      if (rawText.length > 0) {
        try {
          parsed = JSON.parse(rawText) as TelegramApiEnvelope<T>;
        } catch {
          parsed = undefined;
        }
      }

      if (!response.ok || !parsed?.ok || parsed.result === undefined) {
        const detail = parsed?.description ?? `HTTP ${response.status}`;
        throw new Error(
          redactSecrets(`Telegram API ${method} failed: ${detail}`, [token])
        );
      }

      return parsed.result;
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError")
      ) {
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(redactSecrets(message, [token]));
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  return {
    sendMessage(params: TelegramSendMessageParams): Promise<unknown> {
      return callTelegramApi("sendMessage", { ...params });
    },
    getUpdates({
      offset,
      timeout = 30,
      signal,
    }: {
      offset?: number;
      timeout?: number;
      signal?: AbortSignal;
    }): Promise<TelegramUpdate[]> {
      return callTelegramApi<TelegramUpdate[]>(
        "getUpdates",
        {
          ...(offset !== undefined ? { offset } : {}),
          timeout,
          allowed_updates: ["message"],
        },
        signal
      );
    },
  };
}

/**
 * Performs constant-time verification of `X-Telegram-Bot-Api-Secret-Token`.
 */
export function verifyTelegramWebhookSecret(
  headerValue: string | string[] | undefined,
  expectedSecret: string | undefined
): boolean {
  if (!expectedSecret) {
    return true;
  }
  if (typeof headerValue !== "string" || headerValue.length === 0) {
    return false;
  }
  const actualDigest = createHash("sha256").update(headerValue, "utf8").digest();
  const expectedDigest = createHash("sha256")
    .update(expectedSecret, "utf8")
    .digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>
): void {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function isTelegramUpdatePayload(value: unknown): value is TelegramUpdate {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return typeof obj["update_id"] === "number" && Number.isInteger(obj["update_id"]);
}

export interface WebhookHandlerOptions {
  lawClient: LawApiClient;
  telegram: TelegramSender;
  apiBaseUrl?: string;
  webhookSecret?: string;
  webhookPath?: string;
  maxBodyBytes?: number;
  secrets?: ReadonlyArray<string | undefined>;
  getTodayIsoDate?: () => string;
  onError?: (redactedMessage: string) => void;
}

/**
 * Creates a zero-dependency `node:http` request handler for Telegram webhook updates.
 */
export function createTelegramWebhookHandler(options: WebhookHandlerOptions) {
  const expectedPath = options.webhookPath ?? "/webhook";
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const secrets = options.secrets ?? [];

  return async function handleWebhookRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && (requestUrl.pathname === "/" || requestUrl.pathname === "/healthz")) {
      sendJson(res, 200, { ok: true, service: "telegram-law-bot" });
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "method_not_allowed" });
      return;
    }

    if (requestUrl.pathname !== expectedPath) {
      sendJson(res, 404, { ok: false, error: "not_found" });
      return;
    }

    if (
      !verifyTelegramWebhookSecret(
        req.headers[TELEGRAM_SECRET_HEADER],
        options.webhookSecret
      )
    ) {
      sendJson(res, 401, { ok: false, error: "unauthorized" });
      return;
    }

    const rawContentLength = req.headers["content-length"];
    if (typeof rawContentLength === "string" && /^\d+$/.test(rawContentLength)) {
      if (Number(rawContentLength) > maxBodyBytes) {
        req.resume();
        sendJson(
          res,
          413,
          { ok: false, error: "payload_too_large" },
          { connection: "close" }
        );
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    try {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBodyBytes) {
          sendJson(
            res,
            413,
            { ok: false, error: "payload_too_large" },
            { connection: "close" }
          );
          return;
        }
        chunks.push(buf);
      }
    } catch {
      if (!res.headersSent) {
        sendJson(res, 400, { ok: false, error: "request_stream_error" });
      } else if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      sendJson(res, 400, { ok: false, error: "invalid_json" });
      return;
    }

    if (!isTelegramUpdatePayload(parsed)) {
      sendJson(res, 400, { ok: false, error: "invalid_telegram_update" });
      return;
    }

    try {
      const outcome = await handleTelegramUpdate(parsed, {
        lawClient: options.lawClient,
        telegram: options.telegram,
        apiBaseUrl: options.apiBaseUrl,
        secrets,
        getTodayIsoDate: options.getTodayIsoDate,
        onError: options.onError,
      });
      sendJson(res, 200, {
        ok: true,
        handled: outcome.handled,
        ...(outcome.command ? { command: outcome.command } : {}),
      });
    } catch (err) {
      const rawDetail = err instanceof Error ? err.stack ?? err.message : String(err);
      options.onError?.(
        redactSecrets(
          `[telegram-law-bot] Webhook update ${parsed.update_id} failed: ${rawDetail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    }
  };
}

export interface PollingLoopOptions {
  telegram: TelegramPollingClient;
  lawClient: LawApiClient;
  apiBaseUrl?: string;
  signal: AbortSignal;
  pollTimeoutSeconds?: number;
  retryDelayMs?: number;
  secrets?: ReadonlyArray<string | undefined>;
  getTodayIsoDate?: () => string;
  onError?: (redactedMessage: string) => void;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolvePromise();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolvePromise();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Runs Telegram `getUpdates` long-polling until `signal` is aborted.
 */
export async function startPolling(options: PollingLoopOptions): Promise<void> {
  const pollTimeoutSeconds = options.pollTimeoutSeconds ?? 30;
  const retryDelayMs = options.retryDelayMs ?? 1_500;
  const secrets = options.secrets ?? [];
  let offset: number | undefined;

  while (!options.signal.aborted) {
    try {
      const updates = await options.telegram.getUpdates({
        offset,
        timeout: pollTimeoutSeconds,
        signal: options.signal,
      });

      for (const update of updates) {
        if (options.signal.aborted) {
          break;
        }
        offset =
          offset === undefined
            ? update.update_id + 1
            : Math.max(offset, update.update_id + 1);
        try {
          await handleTelegramUpdate(update, {
            lawClient: options.lawClient,
            telegram: options.telegram,
            apiBaseUrl: options.apiBaseUrl,
            secrets,
            getTodayIsoDate: options.getTodayIsoDate,
            onError: options.onError,
          });
        } catch (err) {
          const detail = err instanceof Error ? err.stack ?? err.message : String(err);
          options.onError?.(
            redactSecrets(
              `[telegram-law-bot] Update ${update.update_id} failed: ${detail}`,
              secrets
            )
          );
        }
      }
    } catch (err) {
      if (options.signal.aborted) {
        break;
      }
      const detail = err instanceof Error ? err.message : String(err);
      options.onError?.(
        redactSecrets(`[telegram-law-bot] Polling error: ${detail}`, secrets)
      );
      await abortableSleep(retryDelayMs, options.signal);
    }
  }
}

/**
 * Parses and validates runtime environment configuration for the Telegram bot.
 */
export function loadBotConfig(
  env: Record<string, string | undefined> = process.env
): BotConfig {
  const telegramBotToken = env["TELEGRAM_BOT_TOKEN"]?.trim() ?? "";
  if (!telegramBotToken) {
    throw new Error("Missing required environment variable TELEGRAM_BOT_TOKEN.");
  }

  const dosApiKey = env["DOS_API_KEY"]?.trim() ?? "";
  if (!dosApiKey) {
    throw new Error("Missing required environment variable DOS_API_KEY.");
  }

  const rawMode = (env["BOT_MODE"] ?? "polling").trim().toLowerCase();
  if (rawMode !== "polling" && rawMode !== "webhook") {
    throw new Error(
      `Invalid BOT_MODE "${rawMode}". Expected "polling" or "webhook".`
    );
  }

  const rawPort = env["PORT"]?.trim() ?? "8080";
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${rawPort}". Expected integer 1..65535.`);
  }

  const rawTimeout = env["TELEGRAM_POLL_TIMEOUT"]?.trim() ?? "30";
  const pollTimeoutSeconds = Number.parseInt(rawTimeout, 10);
  if (
    !Number.isInteger(pollTimeoutSeconds) ||
    pollTimeoutSeconds < 1 ||
    pollTimeoutSeconds > 50
  ) {
    throw new Error(
      `Invalid TELEGRAM_POLL_TIMEOUT "${rawTimeout}". Expected integer 1..50.`
    );
  }

  const rawPath = env["TELEGRAM_WEBHOOK_PATH"]?.trim() || "/webhook";
  const webhookPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  const webhookSecret = env["TELEGRAM_WEBHOOK_SECRET"]?.trim() || undefined;

  return {
    telegramBotToken,
    dosApiKey,
    dosLawBaseUrl: env["DOS_LAW_BASE_URL"]?.trim() || DEFAULT_LAW_BASE_URL,
    telegramApiBaseUrl:
      env["TELEGRAM_API_BASE_URL"]?.trim() || DEFAULT_TELEGRAM_API_BASE_URL,
    botMode: rawMode,
    port,
    host: env["HOST"]?.trim() || "0.0.0.0",
    webhookPath,
    ...(webhookSecret ? { webhookSecret } : {}),
    pollTimeoutSeconds,
  };
}

async function main(): Promise<void> {
  const config = loadBotConfig();
  const secrets = [
    config.telegramBotToken,
    config.dosApiKey,
    config.webhookSecret,
  ];
  const logError = (msg: string) => {
    console.error(redactSecrets(msg, secrets));
  };

  const lawClient = await createDosLawClient({
    apiKey: config.dosApiKey,
    baseUrl: config.dosLawBaseUrl,
  });
  const telegram = createTelegramClient({
    botToken: config.telegramBotToken,
    apiBaseUrl: config.telegramApiBaseUrl,
  });

  if (config.botMode === "webhook") {
    const server: Server = createServer(
      createTelegramWebhookHandler({
        lawClient,
        telegram,
        apiBaseUrl: config.dosLawBaseUrl,
        webhookSecret: config.webhookSecret,
        webhookPath: config.webhookPath,
        secrets,
        onError: logError,
      })
    );

    const shutdown = () => {
      console.log("[telegram-law-bot] Shutting down webhook server...");
      server.close(() => {
        process.exit(0);
      });
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);

    server.listen(config.port, config.host, () => {
      console.log(
        `[telegram-law-bot] Webhook server listening on http://${config.host}:${config.port}${config.webhookPath} (API: ${config.dosLawBaseUrl})`
      );
    });
    return;
  }

  const controller = new AbortController();
  const shutdown = () => {
    console.log("[telegram-law-bot] Stopping polling loop...");
    controller.abort();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  console.log(
    `[telegram-law-bot] Starting long-polling mode (API: ${config.dosLawBaseUrl})`
  );
  await startPolling({
    telegram,
    lawClient,
    apiBaseUrl: config.dosLawBaseUrl,
    signal: controller.signal,
    pollTimeoutSeconds: config.pollTimeoutSeconds,
    secrets,
    onError: logError,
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
      redactSecrets(`[telegram-law-bot] Fatal error: ${raw}`, [
        process.env["TELEGRAM_BOT_TOKEN"],
        process.env["DOS_API_KEY"],
        process.env["TELEGRAM_WEBHOOK_SECRET"],
      ])
    );
    process.exit(1);
  });
}
