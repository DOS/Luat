import { createPublicKey, verify, type KeyObject } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  executeLawCommand,
  isValidIsoDate,
  parseCatalogArgs,
  parseHsCommandArgs,
  parseLawCommand,
  parseProcedureCommandArgs,
  redactSecrets,
  type CatalogFilterOptions,
  type HsExplicitOptions,
  type ParsedLawCommand,
  type ProcedureExplicitOptions,
} from "./commands.ts";
import {
  DISCORD_EPHEMERAL_FLAG,
  renderDiscordCommandResponse,
  type DiscordInteractionResponse,
  type DiscordWebhookPayload,
} from "./format.ts";
import {
  getSingleHeader,
  MAX_WEBHOOK_BODY_BYTES,
  PayloadTooLargeError,
  readRawBody,
  sendJson,
  type LawApiClient,
} from "./sdk.ts";

export const DISCORD_SIGNATURE_HEADER = "x-signature-ed25519";
export const DISCORD_TIMESTAMP_HEADER = "x-signature-timestamp";
export const DISCORD_REPLAY_TOLERANCE_SECONDS = 300; // ±5 minutes

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const HEX_128_RE = /^[0-9a-f]{128}$/i;
const INTEGER_RE = /^[0-9]+$/;
const SNOWFLAKE_RE = /^[0-9]{15,22}$/;
const INTERACTION_TOKEN_RE = /^[A-Za-z0-9._-]{16,512}$/;
const DISCORD_WEBHOOK_PATH_RE =
  /^\/api(?:\/v(?:6|7|8|9|10))?\/webhooks\/[0-9]+\/[A-Za-z0-9._-]+$/;
const ALLOWED_DISCORD_WEBHOOK_HOSTS = new Set([
  "discord.com",
  "ptb.discord.com",
  "canary.discord.com",
  "discordapp.com",
]);
// ASN.1 SPKI header for 32-byte raw Ed25519 public key (RFC 8410)
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/**
 * Application Command definition for registering `/luat` (`tra`, `danhmuc`, `hieuluc`, `xacminh`, `bieumau`, `hopdong`, `help`)
 * with Discord's Slash Commands API.
 */
export const DISCORD_LUAT_COMMAND_DEFINITION = {
  name: "luat",
  description: "Tra cứu pháp luật Việt Nam & xác minh trích dẫn (DOS / Luat.app)",
  type: 1,
  options: [
    {
      name: "tra",
      description: "Tìm kiếm văn bản & trích dẫn có đối chiếu hiệu lực",
      type: 1,
      options: [
        {
          name: "query",
          description: "Từ khóa hoặc câu hỏi pháp lý (vd: hóa đơn điện tử)",
          type: 3,
          required: true,
        },
      ],
    },
    {
      name: "danhmuc",
      description: "Lọc & tìm kiếm danh mục văn bản pháp luật (q, domain:, loai:, nam:)",
      type: 1,
      options: [
        {
          name: "q",
          description: "Từ khóa danh mục (tối đa 160 ký tự; hỗ trợ domain:, loai:, nam:)",
          type: 3,
          required: false,
        },
        {
          name: "domain",
          description: "Lọc theo lĩnh vực (vd: thue, lao-dong, doanh-nghiep)",
          type: 3,
          required: false,
        },
        {
          name: "loai",
          description: "Lọc theo loại văn bản (vd: luat, nd, tt, vbhn)",
          type: 3,
          required: false,
        },
        {
          name: "nam",
          description: "Lọc theo năm ban hành (YYYY, vd: 2024)",
          type: 3,
          required: false,
        },
      ],
    },
    {
      name: "hieuluc",
      description: "Kiểm tra hiệu lực văn bản theo Canonical URI hoặc số hiệu",
      type: 1,
      options: [
        {
          name: "target",
          description: "Canonical URI (vn/...) hoặc số hiệu (123/2020/NĐ-CP)",
          type: 3,
          required: true,
        },
        {
          name: "as_of_date",
          description: "Ngày kiểm tra hiệu lực (YYYY-MM-DD, mặc định hôm nay)",
          type: 3,
          required: false,
        },
      ],
    },
    {
      name: "xacminh",
      description: "Xác minh trích dẫn điều khoản, chống suy diễn",
      type: 1,
      options: [
        {
          name: "citation",
          description: "Số hiệu / điều khoản (vd: Điều 10 123/2020/NĐ-CP)",
          type: 3,
          required: true,
        },
        {
          name: "claim",
          description: "Nhận định cần kiểm chứng đối chiếu với điều khoản",
          type: 3,
          required: false,
        },
      ],
    },
    {
      name: "bieumau",
      description: "Tìm kiếm hoặc xem chi tiết biểu mẫu pháp lý chính thức",
      type: 1,
      options: [
        {
          name: "query",
          description: "Từ khóa hoặc mã biểu mẫu (proc:..., app:..., curated:...)",
          type: 3,
          required: true,
        },
      ],
    },
    {
      name: "hopdong",
      description: "Tìm kiếm hoặc xem chi tiết hợp đồng mẫu chuẩn hóa (.docx)",
      type: 1,
      options: [
        {
          name: "query",
          description: "Từ khóa hợp đồng hoặc mã curated:<slug>",
          type: 3,
          required: true,
        },
      ],
    },
    {
      name: "hs",
      description: "Tra cứu mã HS Việt Nam, thuế FTA (21 biểu thuế) & ước tính thuế nhập khẩu",
      type: 1,
      options: [
        {
          name: "query",
          description: "Từ khóa (laptop), mã HS (8471.30.20) hoặc tính thuế (84713020 10000 EVFTA)",
          type: 3,
          required: true,
        },
        {
          name: "cif_value",
          description: "Trị giá CIF (VND); với USD dùng query:calc <mã_HS> <CIF> <FTA> USD <tỷ_giá>",
          type: 10,
          required: false,
        },
        {
          name: "regime",
          description: "Biểu thuế áp dụng (vd: MFN, EVFTA, ATIGA, CPTPP, RCEP, ACFTA)",
          type: 3,
          required: false,
        },
      ],
    },
    {
      name: "thutuc",
      description: "Tra cứu 7.145 Thủ tục hành chính (TTHC) DVCQG: hồ sơ, lệ phí & cảnh báo căn cứ",
      type: 1,
      options: [
        {
          name: "query",
          description: "Từ khóa (đăng ký doanh nghiệp) hoặc mã/slug TTHC (2.002043.H26)",
          type: 3,
          required: true,
        },
        {
          name: "as_of_date",
          description: "Ngày kiểm tra hiệu lực căn cứ pháp lý (YYYY-MM-DD, tùy chọn)",
          type: 3,
          required: false,
        },
        {
          name: "level",
          description: "Cấp thực hiện (ministry | province | ward, tùy chọn)",
          type: 3,
          required: false,
        },
      ],
    },
    {
      name: "help",
      description: "Xem hướng dẫn các lệnh /luat",
      type: 1,
    },
  ],
} as const;

export interface VerifyDiscordSignatureOptions {
  publicKeyHex: string;
  rawBody: string | Uint8Array;
  headers: Record<string, string | string[] | undefined>;
  toleranceSeconds?: number;
  nowSeconds?: number;
}

export interface DiscordVerificationResult {
  valid: boolean;
  timestamp?: number;
  reason?: string;
}

export interface DiscordInteractionOption {
  name?: string;
  type?: number;
  value?: string | number | boolean;
  options?: DiscordInteractionOption[];
}

export interface DiscordInteractionPayload {
  id?: string;
  application_id?: string;
  type?: number;
  token?: string;
  data?: {
    id?: string;
    name?: string;
    type?: number;
    options?: DiscordInteractionOption[];
  };
}

export interface DiscordWebhookSender {
  sendEmbeds(payload: DiscordWebhookPayload): Promise<unknown>;
}

export interface DiscordWebhookSenderOptions {
  webhookUrl: string;
  fetchImpl?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface DiscordInteractionHandlerOptions {
  publicKeyHex: string;
  lawClient: LawApiClient;
  apiBaseUrl?: string;
  maxBodyBytes?: number;
  toleranceSeconds?: number;
  nowSeconds?: () => number;
  getTodayIsoDate?: () => string;
  deferResponse?: boolean;
  commandTimeoutMs?: number;
  fetchImpl?: typeof globalThis.fetch;
  secrets?: ReadonlyArray<string | undefined>;
  onError?: (redactedMessage: string) => void;
}

function createEd25519PublicKey(publicKeyHex: string): KeyObject | null {
  const cleaned = publicKeyHex.trim();
  if (!HEX_64_RE.test(cleaned) || /^0+$/.test(cleaned)) {
    return null;
  }
  try {
    const rawKey = Buffer.from(cleaned, "hex");
    const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, rawKey]);
    return createPublicKey({
      key: spkiDer,
      format: "der",
      type: "spki",
    });
  } catch {
    return null;
  }
}

/**
 * Performs fail-closed Ed25519 verification of Discord's `X-Signature-Ed25519`
 * and `X-Signature-Timestamp` headers using Node native `crypto.verify`, with
 * ±5-minute replay protection.
 */
export function verifyDiscordSignature(
  options: VerifyDiscordSignatureOptions
): DiscordVerificationResult {
  const publicKey = createEd25519PublicKey(options.publicKeyHex);
  if (!publicKey) {
    return { valid: false, reason: "invalid_or_missing_discord_public_key" };
  }

  const tsLookup = getSingleHeader(options.headers, DISCORD_TIMESTAMP_HEADER);
  if (!tsLookup.ok) {
    return { valid: false, reason: tsLookup.reason };
  }
  const sigLookup = getSingleHeader(options.headers, DISCORD_SIGNATURE_HEADER);
  if (!sigLookup.ok) {
    return { valid: false, reason: sigLookup.reason };
  }

  const rawTs = tsLookup.value?.trim();
  const rawSig = sigLookup.value?.trim();
  if (!rawTs) {
    return { valid: false, reason: "missing_timestamp_header" };
  }
  if (!rawSig) {
    return { valid: false, reason: "missing_signature_header" };
  }

  if (!INTEGER_RE.test(rawTs)) {
    return { valid: false, reason: "invalid_timestamp_format" };
  }
  const timestamp = Number.parseInt(rawTs, 10);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) {
    return { valid: false, reason: "invalid_timestamp_value" };
  }

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const toleranceSeconds =
    options.toleranceSeconds ?? DISCORD_REPLAY_TOLERANCE_SECONDS;
  if (
    !Number.isFinite(nowSeconds) ||
    !Number.isFinite(toleranceSeconds) ||
    toleranceSeconds < 0
  ) {
    return { valid: false, timestamp, reason: "invalid_tolerance_parameters" };
  }
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    return { valid: false, timestamp, reason: "timestamp_outside_tolerance" };
  }

  if (!HEX_128_RE.test(rawSig)) {
    return { valid: false, timestamp, reason: "invalid_signature_format" };
  }

  const bodyBuf =
    typeof options.rawBody === "string"
      ? Buffer.from(options.rawBody, "utf8")
      : Buffer.from(options.rawBody);
  const message = Buffer.concat([Buffer.from(rawTs, "utf8"), bodyBuf]);
  const signatureBuf = Buffer.from(rawSig, "hex");

  try {
    const ok = verify(null, message, publicKey, signatureBuf);
    if (!ok) {
      return { valid: false, timestamp, reason: "signature_mismatch" };
    }
    return { valid: true, timestamp };
  } catch {
    return { valid: false, timestamp, reason: "signature_verification_error" };
  }
}

/**
 * Strictly validates a Discord Webhook URL (`https://discord.com/api/webhooks/...`)
 * to prevent SSRF, credential injection, and path confusion.
 */
export function validateDiscordWebhookUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port !== "") {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_DISCORD_WEBHOOK_HOSTS.has(hostname)) {
    return null;
  }
  if (!DISCORD_WEBHOOK_PATH_RE.test(parsed.pathname)) {
    return null;
  }
  for (const [paramKey, paramValue] of parsed.searchParams.entries()) {
    if (paramKey === "wait") {
      if (paramValue !== "true" && paramValue !== "false") {
        return null;
      }
      continue;
    }
    if (paramKey === "thread_id") {
      if (!INTEGER_RE.test(paramValue)) {
        return null;
      }
      continue;
    }
    return null;
  }
  return parsed.toString();
}

/**
 * Creates a zero-dep, SSRF-hardened (`redirect: "error"`) Discord Incoming Webhook sender.
 * Sets `?wait=true` by default so Discord confirms persistence before Legal Watch marks delivery complete.
 */
export function createDiscordWebhookSender(
  options: DiscordWebhookSenderOptions
): DiscordWebhookSender {
  const validatedUrl = validateDiscordWebhookUrl(options.webhookUrl);
  if (!validatedUrl) {
    throw new Error(
      "Invalid DISCORD_WEBHOOK_URL: expected https://discord.com/api/webhooks/<id>/<token>."
    );
  }
  const deliveryUrlObj = new URL(validatedUrl);
  if (!deliveryUrlObj.searchParams.has("wait")) {
    deliveryUrlObj.searchParams.set("wait", "true");
  }
  const deliveryUrl = deliveryUrlObj.toString();
  const waitEnabled = deliveryUrlObj.searchParams.get("wait") !== "false";
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  return {
    async sendEmbeds(payload: DiscordWebhookPayload): Promise<unknown> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const secretList = [options.webhookUrl, validatedUrl, deliveryUrl];

      try {
        const res = await fetchImpl(deliveryUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json; charset=utf-8",
            accept: "application/json",
          },
          body: JSON.stringify(payload),
          redirect: "error",
          signal: controller.signal,
        });

        const text = await res.text();
        if (!res.ok) {
          throw new Error(
            redactSecrets(
              `Discord webhook delivery failed (HTTP ${res.status}): ${text.slice(0, 180)}`,
              secretList
            )
          );
        }
        if (!waitEnabled && (res.status === 204 || text.length === 0)) {
          return { ok: true, status: res.status };
        }
        let parsed: unknown;
        try {
          parsed = text.length > 0 ? (JSON.parse(text) as unknown) : undefined;
        } catch {
          parsed = undefined;
        }
        if (
          waitEnabled &&
          (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        ) {
          throw new Error(
            redactSecrets(
              `Discord webhook confirmation missing valid JSON response (HTTP ${res.status}).`,
              secretList
            )
          );
        }
        return parsed ?? { ok: true, status: res.status };
      } catch (err) {
        if (
          err instanceof Error &&
          (err.name === "AbortError" || err.name === "TimeoutError")
        ) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(redactSecrets(msg, secretList));
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function getStringOption(
  options: ReadonlyArray<DiscordInteractionOption>,
  names: ReadonlyArray<string>
): string | undefined {
  for (const candidateName of names) {
    const found = options.find(
      (opt) => opt.name?.toLowerCase() === candidateName
    );
    if (typeof found?.value === "string" && found.value.trim()) {
      return found.value.trim();
    }
  }
  return undefined;
}

function getStringOrNumberOption(
  options: ReadonlyArray<DiscordInteractionOption>,
  names: ReadonlyArray<string>
): string | undefined {
  for (const candidateName of names) {
    const found = options.find(
      (opt) => opt.name?.toLowerCase() === candidateName
    );
    if (typeof found?.value === "string" && found.value.trim()) {
      return found.value.trim();
    }
    if (typeof found?.value === "number" && Number.isFinite(found.value)) {
      return String(found.value);
    }
  }
  return undefined;
}

/**
 * Extracts a normalized command & optional explicit `as_of_date` / catalog filters from a Discord
 * `APPLICATION_COMMAND` (`type: 2`) interaction payload.
 */
export function extractDiscordCommandInput(
  interaction: DiscordInteractionPayload
): {
  parsed: ParsedLawCommand;
  explicitAsOfDate?: string;
  explicitCatalogFilters?: CatalogFilterOptions;
  explicitHsOptions?: HsExplicitOptions;
  explicitProcedureOptions?: ProcedureExplicitOptions;
} {
  const rootName = (interaction.data?.name ?? "").trim().toLowerCase();
  const rootOptions = Array.isArray(interaction.data?.options)
    ? interaction.data.options
    : [];

  let subcommandName = rootName;
  let leafOptions: DiscordInteractionOption[] = rootOptions;

  if (rootName === "luat") {
    const firstSubGroupOrCmd = rootOptions.find(
      (opt) => opt.type === 1 || opt.type === 2
    );
    if (firstSubGroupOrCmd?.type === 2) {
      const nestedSub = (firstSubGroupOrCmd.options ?? []).find(
        (opt) => opt.type === 1
      );
      subcommandName = (nestedSub?.name ?? firstSubGroupOrCmd.name ?? "")
        .trim()
        .toLowerCase();
      leafOptions = nestedSub?.options ?? [];
    } else if (firstSubGroupOrCmd?.type === 1) {
      subcommandName = (firstSubGroupOrCmd.name ?? "").trim().toLowerCase();
      leafOptions = firstSubGroupOrCmd.options ?? [];
    } else {
      const rawTextArg = getStringOption(rootOptions, [
        "command",
        "text",
        "query",
      ]);
      if (rawTextArg) {
        return { parsed: parseLawCommand(rawTextArg) };
      }
      return { parsed: { command: "help", args: "", recognized: true } };
    }
  }

  switch (subcommandName) {
    case "help":
    case "start":
      return { parsed: { command: "help", args: "", recognized: true } };

    case "tra": {
      const query =
        getStringOption(leafOptions, ["query", "noi_dung", "q", "text"]) ??
        getStringOption(leafOptions, [
          ...leafOptions
            .filter((o) => typeof o.value === "string")
            .map((o) => (o.name ?? "").toLowerCase()),
        ]) ??
        "";
      return {
        parsed: { command: "tra", args: query, recognized: true },
      };
    }

    case "danhmuc": {
      const query =
        getStringOption(leafOptions, ["q", "query", "tu_khoa", "text"]) ?? "";
      const domain = getStringOption(leafOptions, ["domain", "linh_vuc"]);
      const docType = getStringOption(leafOptions, ["loai", "doc_type"]);
      const year = getStringOrNumberOption(leafOptions, ["nam", "year"]);
      const explicitCatalogFilters: CatalogFilterOptions | undefined =
        domain !== undefined || docType !== undefined || year !== undefined
          ? {
              ...(domain !== undefined ? { domain } : {}),
              ...(docType !== undefined ? { docType } : {}),
              ...(year !== undefined ? { year } : {}),
            }
          : undefined;
      return {
        parsed: { command: "danhmuc", args: query, recognized: true },
        ...(explicitCatalogFilters ? { explicitCatalogFilters } : {}),
      };
    }

    case "hieuluc": {
      const target =
        getStringOption(leafOptions, [
          "target",
          "uri",
          "doc_uri",
          "van_ban",
          "doc_number",
        ]) ??
        (typeof leafOptions[0]?.value === "string"
          ? leafOptions[0].value.trim()
          : "");
      const asOfDate = getStringOption(leafOptions, [
        "as_of_date",
        "date",
        "ngay",
      ]);
      return {
        parsed: { command: "hieuluc", args: target, recognized: true },
        ...(asOfDate ? { explicitAsOfDate: asOfDate } : {}),
      };
    }

    case "xacminh": {
      const citation =
        getStringOption(leafOptions, [
          "citation",
          "trich_dan",
          "doc",
          "input",
        ]) ??
        (typeof leafOptions[0]?.value === "string"
          ? leafOptions[0].value.trim()
          : "");
      const claim = getStringOption(leafOptions, ["claim", "nhan_dinh"]);
      const combined =
        claim && citation && !citation.includes("|")
          ? `${citation} | ${claim}`
          : citation || claim || "";
      return {
        parsed: { command: "xacminh", args: combined, recognized: true },
      };
    }

    case "bieumau": {
      const query =
        getStringOption(leafOptions, [
          "query",
          "id",
          "template_id",
          "bieu_mau",
          "q",
          "text",
        ]) ??
        getStringOption(leafOptions, [
          ...leafOptions
            .filter((o) => typeof o.value === "string")
            .map((o) => (o.name ?? "").toLowerCase()),
        ]) ??
        "";
      return {
        parsed: { command: "bieumau", args: query, recognized: true },
      };
    }

    case "hopdong": {
      const query =
        getStringOption(leafOptions, [
          "query",
          "id",
          "template_id",
          "slug",
          "hop_dong",
          "q",
          "text",
        ]) ??
        getStringOption(leafOptions, [
          ...leafOptions
            .filter((o) => typeof o.value === "string")
            .map((o) => (o.name ?? "").toLowerCase()),
        ]) ??
        "";
      return {
        parsed: { command: "hopdong", args: query, recognized: true },
      };
    }

    case "hs": {
      const query =
        getStringOption(leafOptions, ["query", "code", "hs_code", "q", "text"]) ??
        "";
      const cifOpt = leafOptions.find(
        (o) => (o.name ?? "").toLowerCase() === "cif_value"
      );
      const cifValue =
        typeof cifOpt?.value === "number" ? cifOpt.value : undefined;
      const regime = getStringOption(leafOptions, ["regime", "fta"]);
      const explicitHsOptions: HsExplicitOptions | undefined =
        cifValue !== undefined || regime !== undefined
          ? {
              ...(cifValue !== undefined ? { cifValue } : {}),
              ...(regime !== undefined ? { regime } : {}),
            }
          : undefined;
      return {
        parsed: { command: "hs", args: query.trim(), recognized: true },
        ...(explicitHsOptions ? { explicitHsOptions } : {}),
      };
    }

    case "thutuc": {
      const query =
        getStringOption(leafOptions, ["query", "code", "slug", "q", "text"]) ??
        "";
      const asOfDate = getStringOption(leafOptions, [
        "as_of_date",
        "as_of",
        "ngay",
        "date",
      ]);
      const level = getStringOption(leafOptions, ["level", "cap"]);
      const explicitProcedureOptions: ProcedureExplicitOptions | undefined =
        asOfDate !== undefined || level !== undefined
          ? {
              ...(asOfDate !== undefined ? { asOfDate } : {}),
              ...(level !== undefined ? { level } : {}),
            }
          : undefined;
      return {
        parsed: { command: "thutuc", args: query.trim(), recognized: true },
        ...(explicitProcedureOptions ? { explicitProcedureOptions } : {}),
      };
    }

    default:
      return {
        parsed: {
          command: subcommandName || rootName,
          args: "",
          recognized: false,
        },
      };
  }
}

/**
 * Processes a verified Discord `APPLICATION_COMMAND` (`type: 2`) interaction
 * and returns a Discord Interaction Response (`type: 4`).
 */
export async function handleDiscordSlashInteraction(
  interaction: DiscordInteractionPayload,
  options: {
    lawClient: LawApiClient;
    apiBaseUrl?: string;
    getTodayIsoDate?: () => string;
    secrets?: ReadonlyArray<string | undefined>;
    onError?: (redactedMessage: string) => void;
  }
): Promise<DiscordInteractionResponse> {
  const {
    parsed,
    explicitAsOfDate,
    explicitCatalogFilters,
    explicitHsOptions,
    explicitProcedureOptions,
  } = extractDiscordCommandInput(interaction);
  const outcome = await executeLawCommand(parsed, {
    lawClient: options.lawClient,
    getTodayIsoDate: options.getTodayIsoDate,
    explicitAsOfDate,
    explicitCatalogFilters,
    explicitHsOptions,
    explicitProcedureOptions,
    secrets: options.secrets,
    onError: options.onError,
    logPrefix: "[discord-law-bot]",
  });
  return renderDiscordCommandResponse(
    outcome,
    options.secrets,
    options.apiBaseUrl
  );
}

function buildDiscordFollowupEndpoints(
  interaction: DiscordInteractionPayload
): { patchOriginalUrl: string; followupPostUrl: string } | null {
  const appId = interaction.application_id?.trim() ?? "";
  const token = interaction.token?.trim() ?? "";
  if (!SNOWFLAKE_RE.test(appId) || !INTERACTION_TOKEN_RE.test(token)) {
    return null;
  }
  if (token.includes("..")) {
    return null;
  }
  const base = `https://discord.com/api/v10/webhooks/${appId}/${token}`;
  return {
    patchOriginalUrl: `${base}/messages/@original`,
    followupPostUrl: base,
  };
}

/**
 * Creates the `node:http` handler for Discord HTTP Interactions (`POST /discord/interactions`).
 */
export function createDiscordInteractionHandler(
  options: DiscordInteractionHandlerOptions
) {
  const maxBodyBytes = options.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;
  const secrets = options.secrets ?? [options.publicKeyHex];
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const deferResponse = options.deferResponse ?? true;
  const commandTimeoutMs = options.commandTimeoutMs ?? 2_400;

  return async function handleDiscordInteractionRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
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

    // Fail closed: verify Ed25519 signature BEFORE handling PING or parsing interaction commands.
    const verification = verifyDiscordSignature({
      publicKeyHex: options.publicKeyHex,
      rawBody,
      headers: req.headers,
      toleranceSeconds: options.toleranceSeconds,
      ...(options.nowSeconds ? { nowSeconds: options.nowSeconds() } : {}),
    });
    if (!verification.valid) {
      sendJson(res, 401, {
        ok: false,
        error: "unauthorized",
        ...(verification.reason ? { reason: verification.reason } : {}),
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

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      sendJson(res, 400, { ok: false, error: "invalid_discord_interaction" });
      return;
    }

    const interaction = parsed as DiscordInteractionPayload;

    // Type 1: PING handshake
    if (interaction.type === 1) {
      sendJson(res, 200, { type: 1 });
      return;
    }

    // Type 2: APPLICATION_COMMAND (/luat)
    if (interaction.type !== 2) {
      sendJson(res, 400, { ok: false, error: "unsupported_interaction_type" });
      return;
    }

    const {
      parsed: cmdPreview,
      explicitAsOfDate,
      explicitCatalogFilters,
      explicitHsOptions,
      explicitProcedureOptions,
    } = extractDiscordCommandInput(interaction);
    const needsApiCall =
      cmdPreview.recognized &&
      cmdPreview.command !== "help" &&
      (cmdPreview.command === "danhmuc"
        ? parseCatalogArgs(cmdPreview.args, explicitCatalogFilters).ok
        : cmdPreview.command === "hs"
          ? parseHsCommandArgs(cmdPreview.args, explicitHsOptions).ok
          : cmdPreview.command === "thutuc"
            ? parseProcedureCommandArgs(
                cmdPreview.args,
                explicitProcedureOptions
              ).ok
            : Boolean(cmdPreview.args)) &&
      (explicitAsOfDate === undefined || isValidIsoDate(explicitAsOfDate));

    const followupEndpoints =
      deferResponse && needsApiCall
        ? buildDiscordFollowupEndpoints(interaction)
        : null;

    if (followupEndpoints) {
      // Acknowledge immediately (type: 5) well within Discord's 3-second deadline.
      sendJson(res, 200, { type: 5 });

      const allSecrets = [...secrets, interaction.token];
      void handleDiscordSlashInteraction(interaction, {
        lawClient: options.lawClient,
        apiBaseUrl: options.apiBaseUrl,
        getTodayIsoDate: options.getTodayIsoDate,
        secrets: allSecrets,
        onError: options.onError,
      })
        .then(async (reply) => {
          const data = reply.data ?? {};
          const isEphemeralOutcome = data.flags === DISCORD_EPHEMERAL_FLAG;

          if (isEphemeralOutcome) {
            // Post private ephemeral follow-up, then delete the public "thinking..." placeholder.
            const postResp = await fetchImpl(
              followupEndpoints.followupPostUrl,
              {
                method: "POST",
                headers: { "content-type": "application/json; charset=utf-8" },
                body: JSON.stringify({
                  ...data,
                  flags: DISCORD_EPHEMERAL_FLAG,
                }),
                redirect: "error",
                signal: AbortSignal.timeout(10_000),
              }
            );
            if (!postResp.ok) {
              const errText = await postResp.text().catch(() => "");
              throw new Error(
                `Follow-up POST HTTP ${postResp.status}${errText ? `: ${errText.slice(0, 140)}` : ""}`
              );
            }
            const delResp = await fetchImpl(
              followupEndpoints.patchOriginalUrl,
              {
                method: "DELETE",
                redirect: "error",
                signal: AbortSignal.timeout(10_000),
              }
            );
            if (!delResp.ok && delResp.status !== 404) {
              const errText = await delResp.text().catch(() => "");
              throw new Error(
                `Original DELETE HTTP ${delResp.status}${errText ? `: ${errText.slice(0, 140)}` : ""}`
              );
            }
            return;
          }

          // Strip flags on PATCH @original (Discord rejects changing ephemeral flag after type: 5).
          const { flags: _ignoredFlags, ...patchPayload } = data;
          const resp = await fetchImpl(followupEndpoints.patchOriginalUrl, {
            method: "PATCH",
            headers: { "content-type": "application/json; charset=utf-8" },
            body: JSON.stringify(patchPayload),
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
          });
          if (!resp.ok) {
            const errText = await resp.text().catch(() => "");
            throw new Error(
              `HTTP ${resp.status}${errText ? `: ${errText.slice(0, 140)}` : ""}`
            );
          }
        })
        .catch((err) => {
          const detail = err instanceof Error ? err.message : String(err);
          options.onError?.(
            redactSecrets(
              `[discord-law-bot] Deferred interaction follow-up failed: ${detail}`,
              allSecrets
            )
          );
        });
      return;
    }

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      const workPromise = handleDiscordSlashInteraction(interaction, {
        lawClient: options.lawClient,
        apiBaseUrl: options.apiBaseUrl,
        getTodayIsoDate: options.getTodayIsoDate,
        secrets,
        onError: options.onError,
      });
      const reply = needsApiCall
        ? await Promise.race([
            workPromise,
            new Promise<DiscordInteractionResponse>((resolveTimeout) => {
              timeoutHandle = setTimeout(() => {
                resolveTimeout(
                  renderDiscordCommandResponse(
                    {
                      kind: "error",
                      summaryVi:
                        "Yêu cầu tra cứu vượt quá giới hạn phản hồi 3 giây của Discord.",
                      detailVi:
                        "Vui lòng bật DISCORD_DEFER_RESPONSE=true hoặc thử lại với từ khóa cụ thể hơn.",
                      ephemeral: true,
                    },
                    secrets
                  )
                );
              }, commandTimeoutMs);
              timeoutHandle.unref();
            }),
          ])
        : await workPromise;
      sendJson(res, 200, reply as unknown as Record<string, unknown>);
    } catch (err) {
      const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
      options.onError?.(
        redactSecrets(
          `[discord-law-bot] Interaction handler failed: ${detail}`,
          secrets
        )
      );
      sendJson(res, 500, { ok: false, error: "internal_error" });
    } finally {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
      }
    }
  };
}
