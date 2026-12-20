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
  createLarkClient,
  createLarkEventHandler,
  DEFAULT_LARK_API_BASE_URL,
  type LarkInteractiveSender,
  type LarkWebhookAlertSender,
} from "./lark.ts";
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
  createSlackAlertSender,
  createSlackCommandHandler,
  type SlackAlertSender,
} from "./slack.ts";

export interface SlackLarkBotConfig {
  dosApiKey: string;
  dosLawBaseUrl: string;
  dosLegalWebhookSecret: string;
  slackSigningSecret: string;
  slackWebhookUrl?: string;
  slackBotToken?: string;
  slackAlertChannel?: string;
  larkVerificationToken?: string;
  larkEncryptKey?: string;
  larkAppId?: string;
  larkAppSecret?: string;
  larkBotOpenId?: string;
  larkApiBaseUrl: string;
  larkBotWebhookUrl?: string;
  larkBotWebhookSecret?: string;
  slackUseResponseUrl: boolean;
  port: number;
  host: string;
  slackCommandsPath: string;
  larkEventsPath: string;
  dosLegalWebhookPath: string;
}

export interface SlackLarkServerOptions {
  dosLegalWebhookSecret: string;
  verifyWebhookSignature: VerifyWebhookSignatureFn;
  slackSigningSecret: string;
  larkVerificationToken?: string;
  larkEncryptKey?: string;
  lawClient: LawApiClient;
  slackAlertSender?: SlackAlertSender;
  larkReplySender?: LarkInteractiveSender;
  larkWebhookSender?: LarkWebhookAlertSender;
  larkBotOpenId?: string;
  allowLarkUnrepliedPreview?: boolean;
  slackCommandsPath?: string;
  larkEventsPath?: string;
  dosLegalWebhookPath?: string;
  seenDeliveryIds?: Set<string>;
  seenLarkEventIds?: Set<string>;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  getTodayIsoDate?: () => string;
  useSlackResponseUrl?: boolean;
  allowArbitrarySlackResponseUrl?: boolean;
  pinnedApiOrigin?: string;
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
 * Creates the unified zero-dep `node:http` server handler serving:
 * - Slack Slash Commands (`POST /slack/commands`)
 * - Lark/Feishu Event Callbacks (`POST /lark/events`)
 * - DOS Legal Watch Webhooks (`POST /webhooks/dos-law`)
 * - Health check (`GET /`, `GET /healthz`)
 */
export function createSlackLarkServerHandler(
  options: SlackLarkServerOptions
) {
  const slackCommandsPath = normalizePath(
    options.slackCommandsPath,
    "/slack/commands"
  );
  const larkEventsPath = normalizePath(options.larkEventsPath, "/lark/events");
  const dosLegalWebhookPath = normalizePath(
    options.dosLegalWebhookPath,
    "/webhooks/dos-law"
  );
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const secrets = options.secrets ?? [
    options.dosLegalWebhookSecret,
    options.slackSigningSecret,
    options.larkVerificationToken,
    options.larkEncryptKey,
  ];

  const handleSlack = createSlackCommandHandler({
    signingSecret: options.slackSigningSecret,
    lawClient: options.lawClient,
    maxBodyBytes,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: options.nowSeconds,
    getTodayIsoDate: options.getTodayIsoDate,
    pinnedApiOrigin: options.pinnedApiOrigin,
    secrets,
    useResponseUrl: options.useSlackResponseUrl ?? true,
    allowArbitraryResponseUrl: options.allowArbitrarySlackResponseUrl,
    fetchImpl: options.fetchImpl,
    onError: options.onError,
  });

  const handleLark = createLarkEventHandler({
    verificationToken: options.larkVerificationToken,
    encryptKey: options.larkEncryptKey,
    lawClient: options.lawClient,
    larkReplySender: options.larkReplySender,
    botOpenId: options.larkBotOpenId,
    allowUnrepliedPreview: options.allowLarkUnrepliedPreview,
    seenEventIds: options.seenLarkEventIds,
    maxBodyBytes,
    toleranceSeconds: options.toleranceSeconds,
    nowSeconds: options.nowSeconds,
    getTodayIsoDate: options.getTodayIsoDate,
    pinnedApiOrigin: options.pinnedApiOrigin,
    secrets,
    onError: options.onError,
  });

  const handleLegalWatch = createLegalWatchHandler({
    webhookSecret: options.dosLegalWebhookSecret,
    verifyWebhookSignature: options.verifyWebhookSignature,
    slackSender: options.slackAlertSender,
    larkSender: options.larkWebhookSender,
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
      sendJson(res, 200, { ok: true, service: "slack-lark-law-bot" });
      return;
    }

    if (requestUrl.pathname === slackCommandsPath) {
      await handleSlack(req, res);
      return;
    }

    if (requestUrl.pathname === larkEventsPath) {
      await handleLark(req, res);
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
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      options.onError?.(
        redactSecrets(
          `[slack-lark-law-bot] Unexpected server error: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    }
  };
}

/**
 * Parses and validates runtime environment configuration for the unified Slack & Lark server.
 */
export function loadBotConfig(
  env: Record<string, string | undefined> = process.env
): SlackLarkBotConfig {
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

  const slackSigningSecret = env["SLACK_SIGNING_SECRET"]?.trim() ?? "";
  if (!slackSigningSecret) {
    throw new Error(
      "Missing required environment variable SLACK_SIGNING_SECRET."
    );
  }

  const larkVerificationToken =
    env["LARK_VERIFICATION_TOKEN"]?.trim() || undefined;
  const larkEncryptKey = env["LARK_ENCRYPT_KEY"]?.trim() || undefined;
  if (!larkVerificationToken && !larkEncryptKey) {
    throw new Error(
      "Set at least one of LARK_VERIFICATION_TOKEN or LARK_ENCRYPT_KEY for fail-closed Lark verification."
    );
  }

  const rawPort = env["PORT"]?.trim() ?? "8080";
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${rawPort}". Expected integer 1..65535.`);
  }

  const rawSlackWebhookUrl = env["SLACK_WEBHOOK_URL"]?.trim() || undefined;
  const slackWebhookUrl = rawSlackWebhookUrl
    ? sanitizeHttpUrl(rawSlackWebhookUrl)
    : undefined;
  if (rawSlackWebhookUrl && (!slackWebhookUrl || !slackWebhookUrl.startsWith("https://"))) {
    throw new Error("Invalid SLACK_WEBHOOK_URL: expected https:// URL.");
  }

  const slackBotToken = env["SLACK_BOT_TOKEN"]?.trim() || undefined;
  const slackAlertChannel = env["SLACK_ALERT_CHANNEL"]?.trim() || undefined;
  const larkAppId = env["LARK_APP_ID"]?.trim() || undefined;
  const larkAppSecret = env["LARK_APP_SECRET"]?.trim() || undefined;
  const larkBotOpenId = env["LARK_BOT_OPEN_ID"]?.trim() || undefined;

  const rawLarkBotWebhookUrl = env["LARK_BOT_WEBHOOK_URL"]?.trim() || undefined;
  const larkBotWebhookUrl = rawLarkBotWebhookUrl
    ? sanitizeHttpUrl(rawLarkBotWebhookUrl)
    : undefined;
  if (
    rawLarkBotWebhookUrl &&
    (!larkBotWebhookUrl || !larkBotWebhookUrl.startsWith("https://"))
  ) {
    throw new Error("Invalid LARK_BOT_WEBHOOK_URL: expected https:// URL.");
  }

  const larkBotWebhookSecret =
    env["LARK_BOT_WEBHOOK_SECRET"]?.trim() || undefined;
  const dosLawBaseUrl = sanitizeHttpUrl(
    env["DOS_LAW_BASE_URL"]?.trim() || DEFAULT_LAW_BASE_URL
  );
  if (!dosLawBaseUrl) {
    throw new Error("Invalid DOS_LAW_BASE_URL: expected http:// or https:// URL.");
  }
  const larkApiBaseUrl = sanitizeHttpUrl(
    env["LARK_API_BASE_URL"]?.trim() || DEFAULT_LARK_API_BASE_URL
  );
  if (!larkApiBaseUrl) {
    throw new Error("Invalid LARK_API_BASE_URL: expected http:// or https:// URL.");
  }
  const slackUseResponseUrl =
    (env["SLACK_USE_RESPONSE_URL"]?.trim().toLowerCase() ?? "true") !== "false";

  return {
    dosApiKey,
    dosLawBaseUrl,
    dosLegalWebhookSecret,
    slackSigningSecret,
    ...(slackWebhookUrl ? { slackWebhookUrl } : {}),
    ...(slackBotToken ? { slackBotToken } : {}),
    ...(slackAlertChannel ? { slackAlertChannel } : {}),
    ...(larkVerificationToken ? { larkVerificationToken } : {}),
    ...(larkEncryptKey ? { larkEncryptKey } : {}),
    ...(larkAppId ? { larkAppId } : {}),
    ...(larkAppSecret ? { larkAppSecret } : {}),
    ...(larkBotOpenId ? { larkBotOpenId } : {}),
    larkApiBaseUrl,
    ...(larkBotWebhookUrl ? { larkBotWebhookUrl } : {}),
    ...(larkBotWebhookSecret ? { larkBotWebhookSecret } : {}),
    slackUseResponseUrl,
    port,
    host: env["HOST"]?.trim() || "0.0.0.0",
    slackCommandsPath: normalizePath(
      env["SLACK_COMMANDS_PATH"],
      "/slack/commands"
    ),
    larkEventsPath: normalizePath(env["LARK_EVENTS_PATH"], "/lark/events"),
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
    config.slackSigningSecret,
    config.slackWebhookUrl,
    config.slackBotToken,
    config.larkVerificationToken,
    config.larkEncryptKey,
    config.larkAppSecret,
    config.larkBotWebhookUrl,
    config.larkBotWebhookSecret,
  ];
  const logError = (msg: string) => {
    console.error(redactSecrets(msg, secrets));
  };

  const sdk = await loadDosLawSdk();
  const lawClient = await createDosLawClient({
    apiKey: config.dosApiKey,
    baseUrl: config.dosLawBaseUrl,
  });

  const slackAlertSender =
    config.slackWebhookUrl || (config.slackBotToken && config.slackAlertChannel)
      ? createSlackAlertSender({
          webhookUrl: config.slackWebhookUrl,
          botToken: config.slackBotToken,
          alertChannel: config.slackAlertChannel,
        })
      : undefined;

  const larkClient =
    (config.larkAppId && config.larkAppSecret) || config.larkBotWebhookUrl
      ? createLarkClient({
          appId: config.larkAppId,
          appSecret: config.larkAppSecret,
          apiBaseUrl: config.larkApiBaseUrl,
          botWebhookUrl: config.larkBotWebhookUrl,
          botWebhookSecret: config.larkBotWebhookSecret,
        })
      : undefined;

  const larkReplySender =
    config.larkAppId && config.larkAppSecret ? larkClient : undefined;
  if (!larkReplySender) {
    console.warn(
      "[slack-lark-law-bot] LARK_APP_ID/LARK_APP_SECRET not set; Lark im.message.receive_v1 interactive replies are disabled (url_verification and Legal Watch alerts remain active)."
    );
  }

  const server: Server = createServer(
    createSlackLarkServerHandler({
      dosLegalWebhookSecret: config.dosLegalWebhookSecret,
      verifyWebhookSignature: sdk.verifyWebhookSignature,
      slackSigningSecret: config.slackSigningSecret,
      larkVerificationToken: config.larkVerificationToken,
      larkEncryptKey: config.larkEncryptKey,
      lawClient,
      slackAlertSender,
      larkReplySender,
      larkWebhookSender: config.larkBotWebhookUrl ? larkClient : undefined,
      larkBotOpenId: config.larkBotOpenId,
      useSlackResponseUrl: config.slackUseResponseUrl,
      pinnedApiOrigin: config.dosLawBaseUrl,
      slackCommandsPath: config.slackCommandsPath,
      larkEventsPath: config.larkEventsPath,
      dosLegalWebhookPath: config.dosLegalWebhookPath,
      secrets,
      onError: logError,
    })
  );

  const shutdown = () => {
    console.log("[slack-lark-law-bot] Shutting down HTTP server...");
    server.close(() => {
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  server.listen(config.port, config.host, () => {
    console.log(
      `[slack-lark-law-bot] Listening on http://${config.host}:${config.port} (Slack: ${config.slackCommandsPath}, Lark: ${config.larkEventsPath}, Legal Watch: ${config.dosLegalWebhookPath}, API: ${config.dosLawBaseUrl})`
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
      redactSecrets(`[slack-lark-law-bot] Fatal error: ${raw}`, [
        process.env["DOS_API_KEY"],
        process.env["DOS_LEGAL_WEBHOOK_SECRET"],
        process.env["SLACK_SIGNING_SECRET"],
        process.env["SLACK_WEBHOOK_URL"],
        process.env["SLACK_BOT_TOKEN"],
        process.env["LARK_VERIFICATION_TOKEN"],
        process.env["LARK_ENCRYPT_KEY"],
        process.env["LARK_APP_SECRET"],
        process.env["LARK_BOT_WEBHOOK_URL"],
        process.env["LARK_BOT_WEBHOOK_SECRET"],
      ])
    );
    process.exit(1);
  });
}
