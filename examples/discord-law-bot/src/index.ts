import { realpathSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { WebhookEvent } from "@dos.ai/law";
import { redactSecrets } from "./commands.ts";
import {
  createDiscordInteractionHandler,
  createDiscordWebhookSender,
  validateDiscordWebhookUrl,
  type DiscordWebhookSender,
} from "./discord.ts";
import { sanitizeHttpUrl } from "./format.ts";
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
  sendJson,
  type LawApiClient,
} from "./sdk.ts";

export interface DiscordBotConfig {
  dosApiKey: string;
  dosLawBaseUrl: string;
  dosLegalWebhookSecret: string;
  discordPublicKey: string;
  discordWebhookUrl?: string;
  discordDeferResponse: boolean;
  port: number;
  host: string;
  discordInteractionsPath: string;
  dosLegalWebhookPath: string;
}

export interface DiscordBotServerOptions {
  dosLegalWebhookSecret: string;
  verifyWebhookSignature: VerifyWebhookSignatureFn;
  discordPublicKey: string;
  lawClient: LawApiClient;
  apiBaseUrl?: string;
  discordSender?: DiscordWebhookSender;
  discordInteractionsPath?: string;
  dosLegalWebhookPath?: string;
  seenDeliveryIds?: Set<string>;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  getTodayIsoDate?: () => string;
  deferResponse?: boolean;
  fetchImpl?: typeof globalThis.fetch;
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

/**
 * Creates the unified zero-dep `node:http` handler serving:
 * - Discord HTTP Interactions (`POST /discord/interactions`)
 * - DOS Legal Watch Webhooks (`POST /webhooks/dos-law`)
 * - Health check (`GET /`, `GET /healthz`)
 */
export function createDiscordBotServerHandler(
  options: DiscordBotServerOptions
) {
  const discordInteractionsPath = normalizePath(
    options.discordInteractionsPath,
    "/discord/interactions"
  );
  const dosLegalWebhookPath = normalizePath(
    options.dosLegalWebhookPath,
    "/webhooks/dos-law"
  );
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const secrets = options.secrets ?? [
    options.dosLegalWebhookSecret,
    options.discordPublicKey,
  ];

  const handleDiscord = createDiscordInteractionHandler({
    publicKeyHex: options.discordPublicKey,
    lawClient: options.lawClient,
    apiBaseUrl: options.apiBaseUrl,
    maxBodyBytes,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: options.nowSeconds,
    getTodayIsoDate: options.getTodayIsoDate,
    deferResponse: options.deferResponse,
    fetchImpl: options.fetchImpl,
    secrets,
    onError: options.onError,
  });

  const handleLegalWatch = createLegalWatchHandler({
    webhookSecret: options.dosLegalWebhookSecret,
    verifyWebhookSignature: options.verifyWebhookSignature,
    discordSender: options.discordSender,
    seenDeliveryIds: options.seenDeliveryIds,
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
      sendJson(res, 200, { ok: true, service: "discord-law-bot" });
      return;
    }

    if (requestUrl.pathname === discordInteractionsPath) {
      await handleDiscord(req, res);
      return;
    }

    if (requestUrl.pathname === dosLegalWebhookPath) {
      await handleLegalWatch(req, res);
      return;
    }

    sendJson(res, 404, { ok: false, error: "not_found" });
  }

  return async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    try {
      await routeRequest(req, res);
    } catch (err) {
      const detail =
        err instanceof Error ? (err.stack ?? err.message) : String(err);
      options.onError?.(
        redactSecrets(
          `[discord-law-bot] Unexpected server error: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    }
  };
}

const PLACEHOLDER_API_KEYS = new Set(["dos_sk_replace_me"]);
const PLACEHOLDER_WEBHOOK_SECRETS = new Set([
  "whsec_replace_with_at_least_16_chars",
]);

/**
 * Parses and validates runtime environment configuration for the Discord Legal Bot.
 */
export function loadBotConfig(
  env: Record<string, string | undefined> = process.env
): DiscordBotConfig {
  const dosApiKey = env["DOS_API_KEY"]?.trim() ?? "";
  if (!dosApiKey || PLACEHOLDER_API_KEYS.has(dosApiKey)) {
    throw new Error(
      "Missing or placeholder environment variable DOS_API_KEY."
    );
  }

  const dosLegalWebhookSecret =
    env["DOS_LEGAL_WEBHOOK_SECRET"]?.trim() ?? "";
  if (
    dosLegalWebhookSecret.length < 16 ||
    PLACEHOLDER_WEBHOOK_SECRETS.has(dosLegalWebhookSecret)
  ) {
    throw new Error(
      "Missing, placeholder, or too short DOS_LEGAL_WEBHOOK_SECRET (minimum 16 characters)."
    );
  }

  const discordPublicKey = env["DISCORD_PUBLIC_KEY"]?.trim() ?? "";
  if (!/^[0-9a-f]{64}$/i.test(discordPublicKey) || /^0+$/.test(discordPublicKey)) {
    throw new Error(
      "Missing or invalid DISCORD_PUBLIC_KEY (expected non-zero 64-character hex Ed25519 public key)."
    );
  }

  const rawWebhookUrl = env["DISCORD_WEBHOOK_URL"]?.trim() || undefined;
  if (
    rawWebhookUrl &&
    (rawWebhookUrl.includes("replace_with_") ||
      /\/webhooks\/0+\//.test(rawWebhookUrl))
  ) {
    throw new Error(
      "Placeholder DISCORD_WEBHOOK_URL detected: replace with your real Discord webhook URL."
    );
  }
  const discordWebhookUrl = rawWebhookUrl
    ? validateDiscordWebhookUrl(rawWebhookUrl) ?? undefined
    : undefined;
  if (rawWebhookUrl && !discordWebhookUrl) {
    throw new Error(
      "Invalid DISCORD_WEBHOOK_URL: expected https://discord.com/api/webhooks/<id>/<token>."
    );
  }

  const rawPort = env["PORT"]?.trim() || "8080";
  if (!/^\d+$/.test(rawPort)) {
    throw new Error(`Invalid PORT "${rawPort}". Expected integer 1..65535.`);
  }
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${rawPort}". Expected integer 1..65535.`);
  }

  const dosLawBaseUrl = sanitizeHttpUrl(
    env["DOS_LAW_BASE_URL"]?.trim() || DEFAULT_LAW_BASE_URL
  );
  if (!dosLawBaseUrl) {
    throw new Error(
      "Invalid DOS_LAW_BASE_URL: expected http:// or https:// URL."
    );
  }

  const discordDeferResponse =
    (env["DISCORD_DEFER_RESPONSE"]?.trim().toLowerCase() ?? "true") !==
    "false";

  return {
    dosApiKey,
    dosLawBaseUrl,
    dosLegalWebhookSecret,
    discordPublicKey,
    ...(discordWebhookUrl ? { discordWebhookUrl } : {}),
    discordDeferResponse,
    port,
    host: env["HOST"]?.trim() || "0.0.0.0",
    discordInteractionsPath: normalizePath(
      env["DISCORD_INTERACTIONS_PATH"],
      "/discord/interactions"
    ),
    dosLegalWebhookPath: normalizePath(
      env["DOS_LEGAL_WEBHOOK_PATH"],
      "/webhooks/dos-law"
    ),
  };
}

async function main(): Promise<void> {
  const config = loadBotConfig();
  const secrets = [
    config.dosApiKey,
    config.dosLegalWebhookSecret,
    config.discordPublicKey,
    config.discordWebhookUrl,
  ];
  const logError = (msg: string) => {
    console.error(redactSecrets(msg, secrets));
  };

  const sdk = await loadDosLawSdk();
  const lawClient = await createDosLawClient({
    apiKey: config.dosApiKey,
    baseUrl: config.dosLawBaseUrl,
  });

  const discordSender = config.discordWebhookUrl
    ? createDiscordWebhookSender({ webhookUrl: config.discordWebhookUrl })
    : undefined;
  if (!discordSender) {
    console.warn(
      "[discord-law-bot] DISCORD_WEBHOOK_URL is not set; /webhooks/dos-law will verify and deduplicate events without forwarding to Discord."
    );
  }

  const server: Server = createServer(
    createDiscordBotServerHandler({
      dosLegalWebhookSecret: config.dosLegalWebhookSecret,
      verifyWebhookSignature: sdk.verifyWebhookSignature,
      discordPublicKey: config.discordPublicKey,
      lawClient,
      apiBaseUrl: config.dosLawBaseUrl,
      discordSender,
      discordInteractionsPath: config.discordInteractionsPath,
      dosLegalWebhookPath: config.dosLegalWebhookPath,
      deferResponse: config.discordDeferResponse,
      secrets,
      onError: logError,
    })
  );

  const shutdown = () => {
    console.log("[discord-law-bot] Shutting down HTTP server...");
    server.close(() => {
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  server.listen(config.port, config.host, () => {
    console.log(
      `[discord-law-bot] Listening on http://${config.host}:${config.port} (Discord: ${config.discordInteractionsPath}, Legal Watch: ${config.dosLegalWebhookPath}, API: ${config.dosLawBaseUrl})`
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
      redactSecrets(`[discord-law-bot] Fatal error: ${raw}`, [
        process.env["DOS_API_KEY"],
        process.env["DOS_LEGAL_WEBHOOK_SECRET"],
        process.env["DISCORD_PUBLIC_KEY"],
        process.env["DISCORD_WEBHOOK_URL"],
      ])
    );
    process.exit(1);
  });
}
