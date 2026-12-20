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
import {
  createTeamsOutgoingWebhookHandler,
  createTeamsWebhookSender,
  isValidTeamsHmacSecret,
  validateTeamsWebhookUrl,
  type TeamsWebhookSender,
} from "./teams.ts";

export interface TeamsBotConfig {
  dosApiKey: string;
  dosLawBaseUrl: string;
  dosLegalWebhookSecret: string;
  teamsOutgoingHmacSecret: string;
  teamsWebhookUrl?: string;
  port: number;
  host: string;
  teamsWebhookPath: string;
  dosLegalWebhookPath: string;
}

export interface TeamsBotServerOptions {
  dosLegalWebhookSecret: string;
  verifyWebhookSignature: VerifyWebhookSignatureFn;
  teamsOutgoingHmacSecret: string;
  lawClient: LawApiClient;
  apiBaseUrl?: string;
  teamsSender?: TeamsWebhookSender;
  teamsWebhookPath?: string;
  dosLegalWebhookPath?: string;
  seenDeliveryIds?: Set<string>;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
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

/**
 * Creates the unified zero-dep `node:http` handler serving:
 * - Microsoft Teams Outgoing Webhooks (`POST /teams/messages`)
 * - DOS Legal Watch Webhooks (`POST /webhooks/dos-law`)
 * - Health check (`GET /`, `GET /healthz`)
 */
export function createTeamsBotServerHandler(options: TeamsBotServerOptions) {
  const teamsWebhookPath = normalizePath(
    options.teamsWebhookPath,
    "/teams/messages"
  );
  const dosLegalWebhookPath = normalizePath(
    options.dosLegalWebhookPath,
    "/webhooks/dos-law"
  );
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const secrets = options.secrets ?? [
    options.dosLegalWebhookSecret,
    options.teamsOutgoingHmacSecret,
  ];

  const handleTeams = createTeamsOutgoingWebhookHandler({
    hmacSecretBase64: options.teamsOutgoingHmacSecret,
    lawClient: options.lawClient,
    apiBaseUrl: options.apiBaseUrl,
    maxBodyBytes,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: options.nowSeconds,
    getTodayIsoDate: options.getTodayIsoDate,
    secrets,
    onError: options.onError,
  });

  const handleLegalWatch = createLegalWatchHandler({
    webhookSecret: options.dosLegalWebhookSecret,
    verifyWebhookSignature: options.verifyWebhookSignature,
    teamsSender: options.teamsSender,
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
      sendJson(res, 200, { ok: true, service: "teams-law-bot" });
      return;
    }

    if (requestUrl.pathname === teamsWebhookPath) {
      await handleTeams(req, res);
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
          `[teams-law-bot] Unexpected server error: ${detail}`,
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
 * Parses and validates runtime environment configuration for the Microsoft Teams Legal Bot.
 */
export function loadBotConfig(
  env: Record<string, string | undefined> = process.env
): TeamsBotConfig {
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

  const teamsOutgoingHmacSecret =
    env["TEAMS_OUTGOING_HMAC_SECRET"]?.trim() ?? "";
  if (!isValidTeamsHmacSecret(teamsOutgoingHmacSecret)) {
    throw new Error(
      "Missing or invalid TEAMS_OUTGOING_HMAC_SECRET (expected non-zero base64 encoding at least 16 bytes)."
    );
  }

  const rawWebhookUrl = env["TEAMS_WEBHOOK_URL"]?.trim() || undefined;
  if (
    rawWebhookUrl &&
    (rawWebhookUrl.includes("replace_with_") ||
      rawWebhookUrl.includes("00000000-0000-0000-0000-000000000001"))
  ) {
    throw new Error(
      "Placeholder TEAMS_WEBHOOK_URL detected: replace with your real Microsoft Teams webhook URL."
    );
  }
  const teamsWebhookUrl = rawWebhookUrl
    ? validateTeamsWebhookUrl(rawWebhookUrl) ?? undefined
    : undefined;
  if (rawWebhookUrl && !teamsWebhookUrl) {
    throw new Error(
      "Invalid TEAMS_WEBHOOK_URL: expected an https:// Microsoft Teams Incoming Webhook or Workflows URL."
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

  return {
    dosApiKey,
    dosLawBaseUrl,
    dosLegalWebhookSecret,
    teamsOutgoingHmacSecret,
    ...(teamsWebhookUrl ? { teamsWebhookUrl } : {}),
    port,
    host: env["HOST"]?.trim() || "0.0.0.0",
    teamsWebhookPath: normalizePath(
      env["TEAMS_WEBHOOK_PATH"],
      "/teams/messages"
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
    config.teamsOutgoingHmacSecret,
    config.teamsWebhookUrl,
  ];
  const logError = (msg: string) => {
    console.error(redactSecrets(msg, secrets));
  };

  const sdk = await loadDosLawSdk();
  const lawClient = await createDosLawClient({
    apiKey: config.dosApiKey,
    baseUrl: config.dosLawBaseUrl,
    timeoutMs: 3_800,
    maxRetries: 0,
  });

  const teamsSender = config.teamsWebhookUrl
    ? createTeamsWebhookSender({ webhookUrl: config.teamsWebhookUrl })
    : undefined;
  if (!teamsSender) {
    console.warn(
      "[teams-law-bot] TEAMS_WEBHOOK_URL is not set; /webhooks/dos-law will verify and deduplicate events without forwarding to Teams."
    );
  }

  const server: Server = createServer(
    createTeamsBotServerHandler({
      dosLegalWebhookSecret: config.dosLegalWebhookSecret,
      verifyWebhookSignature: sdk.verifyWebhookSignature,
      teamsOutgoingHmacSecret: config.teamsOutgoingHmacSecret,
      lawClient,
      apiBaseUrl: config.dosLawBaseUrl,
      teamsSender,
      teamsWebhookPath: config.teamsWebhookPath,
      dosLegalWebhookPath: config.dosLegalWebhookPath,
      secrets,
      onError: logError,
    })
  );

  const shutdown = () => {
    console.log("[teams-law-bot] Shutting down HTTP server...");
    server.close(() => {
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  server.listen(config.port, config.host, () => {
    console.log(
      `[teams-law-bot] Listening on http://${config.host}:${config.port} (Teams: ${config.teamsWebhookPath}, Legal Watch: ${config.dosLegalWebhookPath}, API: ${config.dosLawBaseUrl})`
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
      redactSecrets(`[teams-law-bot] Fatal error: ${raw}`, [
        process.env["DOS_API_KEY"],
        process.env["DOS_LEGAL_WEBHOOK_SECRET"],
        process.env["TEAMS_OUTGOING_HMAC_SECRET"],
        process.env["TEAMS_WEBHOOK_URL"],
      ])
    );
    process.exit(1);
  });
}
