import type {
  BrowseCatalogItem,
  CitationVerdict,
  ConfidenceLevel,
  EffectivenessStatus,
  EvidenceItem,
  HsCodeSummary,
  HsTariffRate,
  ProcedureDriftSeverity,
  ProcedureExecutionMethod,
  ProcedureFee,
  ProcedureLegalBasis,
  ProcedureSummary,
  QualityTier,
  TemplateDetail,
  TemplateEffectivenessStatus,
  TemplateItem,
  TemplateSourceType,
  WebhookEvent,
} from "@dos.ai/law";
import {
  isValidCuratedTemplateId,
  redactPayloadStrings,
  redactSecrets,
  type CommandOutcome,
} from "./commands.ts";
import { DEFAULT_LAW_BASE_URL } from "./sdk.ts";

export const LUAT_APP_URL = "https://luat.app";
export const LUAT_API_MCP_URL = "https://luat.app/api-mcp";
export const LUAT_HS_CODE_URL = "https://luat.app/hs-code";
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const DISCORD_EPHEMERAL_FLAG = 64;
export const LEGAL_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý · ${LUAT_APP_URL}`;
export const HS_TARIFF_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Chỉ mang tính tham khảo, không phải tư vấn pháp lý hay tư vấn thuế chuyên nghiệp / Not legal or tax advice · ${LUAT_HS_CODE_URL}`;
export const PROCEDURE_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Chỉ mang tính tham khảo thông tin TTHC, không phải tư vấn pháp lý hay tư vấn chuyên nghiệp / Not legal or professional advice · ${DVCQG_SOURCE_URL_PREFIX}`;

const PROCEDURE_DRIFT_SEVERITY_LABELS: Record<ProcedureDriftSeverity, string> = {
  expired: "⛔ HẾT HIỆU LỰC (expired)",
  partially_repealed: "🟠 BÃI BỎ MỘT PHẦN (partially_repealed)",
  amended: "🟡 ĐÃ SỬA ĐỔI / BỔ SUNG (amended)",
  not_yet_effective: "⏳ CHƯA CÓ HIỆU LỰC (not_yet_effective)",
};

/**
 * Strictly allowlists canonical `https://dichvucong.gov.vn/...` URLs.
 */
export function sanitizeDvcqgSourceUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string" || /[\u0000-\u001f\u007f]/.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 2048 || /\s/.test(trimmed)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "dichvucong.gov.vn" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }
  const normalized = parsed.toString();
  return normalized.startsWith(DVCQG_SOURCE_URL_PREFIX) ? normalized : null;
}

function formatProcedureLevels(item: ProcedureSummary): string {
  const levels: string[] = [];
  if (item.is_ministry) levels.push("Bộ/TW");
  if (item.is_province) levels.push("Cấp tỉnh");
  if (item.is_ward) levels.push("Cấp xã/phường");
  if (item.is_other_agency) levels.push("Cơ quan khác");
  return levels.length > 0 ? levels.join(", ") : "Khác";
}

function formatProcedureChannels(item: ProcedureSummary): string {
  const channels: string[] = [];
  if (item.is_full_process) channels.push("Trực tuyến toàn trình");
  if (item.is_non_territorial) channels.push("Phi địa giới");
  if (item.is_offline_only) channels.push("Trực tiếp");
  return channels.join(" · ");
}

function formatProcedureFeeSummary(fee: ProcedureFee): string {
  const typeLabel = fee.type?.trim() || "Phí/Lệ phí";
  const desc = fee.description?.trim()
    ? truncatePlainText(fee.description.trim(), 70)
    : "";
  if (typeof fee.value === "number" && Number.isFinite(fee.value)) {
    const amount =
      fee.value === 0
        ? "Miễn phí"
        : `${Math.round(fee.value).toLocaleString("vi-VN")} ${fee.currency_name?.trim() || "VND"}`;
    return desc ? `${typeLabel}: ${amount} (${desc})` : `${typeLabel}: ${amount}`;
  }
  if (desc) {
    return `${typeLabel}: ${desc}`;
  }
  return typeLabel;
}

function formatProcedureMethodSummary(method: ProcedureExecutionMethod): string {
  const timePart =
    typeof method.processing_time === "number" &&
    Number.isFinite(method.processing_time)
      ? `${method.processing_time}${method.processing_time_unit ? ` ${method.processing_time_unit}` : ""}`
      : method.description?.trim()
        ? truncatePlainText(method.description.trim(), 60)
        : "Theo quy định";
  const feeParts =
    method.fees.length > 0
      ? method.fees.slice(0, 2).map(formatProcedureFeeSummary).join("; ")
      : "Chưa ghi nhận phí";
  return `${truncatePlainText(method.submission_method, 60)} — Thời hạn: ${timePart} · ${feeParts}`;
}

function formatProcedureDriftSummary(basis: ProcedureLegalBasis): string {
  const sev = basis.drift_severity
    ? (PROCEDURE_DRIFT_SEVERITY_LABELS[basis.drift_severity] ??
      basis.drift_severity)
    : "⚠️ Cần rà soát hiệu lực";
  const ref = basis.doc_number || basis.raw_code || basis.title;
  const msg = basis.drift_message?.trim()
    ? ` — ${truncatePlainText(basis.drift_message.trim(), 100)}`
    : "";
  return `${truncatePlainText(ref, 60)}: ${sev}${msg}`;
}

export const DISCORD_COLORS = {
  emerald: 0x0aa06e,
  blue: 0x2563eb,
  green: 0x16a34a,
  amber: 0xd97706,
  red: 0xdc2626,
  slate: 0x64748b,
} as const;

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title?: string;
  description?: string;
  url?: string;
  color?: number;
  fields?: DiscordEmbedField[];
  footer?: { text: string };
  timestamp?: string;
}

export interface DiscordInteractionResponse {
  type: 1 | 4 | 5;
  data?: {
    content?: string;
    embeds?: DiscordEmbed[];
    flags?: number;
  };
}

export interface DiscordWebhookPayload {
  username?: string;
  content?: string;
  embeds: DiscordEmbed[];
}

const EFFECTIVENESS_LABELS: Record<EffectivenessStatus, string> = {
  effective: "✅ Còn hiệu lực",
  amended: "🟡 Đã sửa đổi / bổ sung",
  expired: "⛔ Hết hiệu lực",
  not_yet_effective: "⏳ Chưa có hiệu lực",
};

const TEMPLATE_EFFECTIVENESS_LABELS: Record<
  TemplateEffectivenessStatus,
  string
> = {
  valid: "✅ Còn hiệu lực",
  amended: "🟡 Đã sửa đổi / bổ sung",
  expired: "⛔ Hết hiệu lực",
  not_yet_effective: "⏳ Chưa có hiệu lực",
  unknown: "❔ Chưa rõ hiệu lực",
};

const TEMPLATE_SOURCE_TYPE_LABELS: Record<TemplateSourceType, string> = {
  procedure_attachment: "Biểu mẫu TTHC (DVC Quốc gia)",
  statutory_appendix: "Phụ lục văn bản QPPL",
  curated_contract: "Hợp đồng mẫu chuẩn hóa",
};

const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const WHITESPACE_RE = /\s/;
const MAX_OFFICIAL_GOV_URL_LENGTH = 2048;
const OFFICIAL_GOV_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn)$/;
const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/(curated:[a-z0-9]+(?:-[a-z0-9]+)*)\/docx$/;

const CONFIDENCE_LABELS: Record<ConfidenceLevel, string> = {
  high: "Cao",
  medium: "Trung bình",
  insufficient_evidence: "Chưa đủ căn cứ",
};

const QUALITY_TIER_LABELS: Record<QualityTier, string> = {
  gold: "Gold",
  silver: "Silver",
  bronze: "Bronze",
};

const CITATION_VERDICT_LABELS: Record<CitationVerdict, string> = {
  supported: "✅ ĐÃ XÁC MINH — Có căn cứ pháp lý",
  partially_supported: "🟡 XÁC MINH MỘT PHẦN — Cần đối chiếu thêm",
  contradicted: "❌ KHÔNG PHÙ HỢP — Mâu thuẫn với văn bản gốc",
  expired: "⛔ TRÍCH DẪN HẾT HIỆU LỰC",
  not_found: "❓ KHÔNG TÌM THẤY TRÍCH DẪN",
};

const RELATION_LABELS: Record<string, string> = {
  amends: "Sửa đổi, bổ sung",
  replaces: "Thay thế",
  repeals: "Bãi bỏ",
  partially_repeals: "Bãi bỏ một phần",
  guides: "Hướng dẫn",
  implements: "Quy định chi tiết",
  cites: "Viện dẫn",
  exception_to: "Ngoại lệ của",
  suspends: "Đình chỉ thi hành",
};

const WEBHOOK_EVENT_META: Record<
  WebhookEvent["event_type"],
  { title: string; color: number; badge: string }
> = {
  "legal.obligation.impacted": {
    title: "🚨 Cảnh báo Nghĩa vụ Tuân thủ bị ảnh hưởng",
    color: DISCORD_COLORS.red,
    badge: "🔴 Tác động nghĩa vụ tuân thủ",
  },
  "legal.document.published": {
    title: "📜 Văn bản pháp luật mới ban hành",
    color: DISCORD_COLORS.green,
    badge: "🟢 Ban hành mới",
  },
  "legal.document.amended": {
    title: "📝 Văn bản pháp luật được sửa đổi, bổ sung",
    color: DISCORD_COLORS.amber,
    badge: "🟠 Sửa đổi / bổ sung",
  },
  "legal.document.repealed": {
    title: "⛔ Văn bản pháp luật hết hiệu lực / bãi bỏ",
    color: DISCORD_COLORS.red,
    badge: "🔴 Hết hiệu lực / bãi bỏ",
  },
  "legal.wiki.stale": {
    title: "⚠️ Trang Legal Wiki cần rà soát cập nhật",
    color: DISCORD_COLORS.amber,
    badge: "🟠 Wiki cần cập nhật",
  },
  "business.risk.detected": {
    title: "🚨 Phát hiện rủi ro pháp lý doanh nghiệp / MST",
    color: DISCORD_COLORS.red,
    badge: "🔴 Rủi ro doanh nghiệp / MST",
  },
  "business.status.changed": {
    title: "⚠️ Thay đổi tình trạng thuế doanh nghiệp / MST",
    color: DISCORD_COLORS.amber,
    badge: "🟠 Biến động trạng thái MST",
  },
};

/**
 * Sanitizes external URLs, allowing only `http:` and `https:`.
 */
export function sanitizeHttpUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (parsed.username !== "" || parsed.password !== "") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Strictly sanitizes official Vietnamese government template download/source URLs.
 * Allows HTTPS-only URLs with default port, no userinfo, no control chars or whitespace,
 * max 2048 chars, and hostname strictly matching `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`.
 */
export function sanitizeOfficialGovDownloadUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string" || ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_OFFICIAL_GOV_URL_LENGTH ||
    WHITESPACE_RE.test(trimmed)
  ) {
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
  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!OFFICIAL_GOV_HOSTNAME_RE.test(hostname)) {
    return null;
  }
  const normalized = parsed.toString();
  if (
    normalized.length > MAX_OFFICIAL_GOV_URL_LENGTH ||
    ASCII_CONTROL_RE.test(normalized) ||
    WHITESPACE_RE.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

/**
 * Resolves a verified curated contract `.docx` download path strictly against the pinned API origin.
 */
export function resolveDocxDownloadUrl(
  docxDownloadPath: string | null | undefined,
  apiBaseUrl: string = DEFAULT_LAW_BASE_URL
): string | null {
  if (
    typeof docxDownloadPath !== "string" ||
    ASCII_CONTROL_RE.test(docxDownloadPath)
  ) {
    return null;
  }
  const trimmedPath = docxDownloadPath.trim();
  if (trimmedPath.length === 0 || trimmedPath.length > 160) {
    return null;
  }
  const match = DOCX_DOWNLOAD_PATH_RE.exec(trimmedPath);
  if (!match?.[1] || !isValidCuratedTemplateId(match[1])) {
    return null;
  }
  if (typeof apiBaseUrl !== "string" || ASCII_CONTROL_RE.test(apiBaseUrl)) {
    return null;
  }
  let parsedBase: URL;
  try {
    parsedBase = new URL(apiBaseUrl.trim());
  } catch {
    return null;
  }
  if (
    (parsedBase.protocol !== "https:" && parsedBase.protocol !== "http:") ||
    parsedBase.username !== "" ||
    parsedBase.password !== "" ||
    parsedBase.origin === "null"
  ) {
    return null;
  }
  let resolved: URL;
  try {
    resolved = new URL(trimmedPath, parsedBase.origin);
  } catch {
    return null;
  }
  if (
    resolved.origin !== parsedBase.origin ||
    resolved.pathname !== trimmedPath ||
    resolved.search !== "" ||
    resolved.hash !== "" ||
    resolved.username !== "" ||
    resolved.password !== ""
  ) {
    return null;
  }
  return resolved.toString();
}

function sliceUtf16Safe(text: string, maxUnits: number): string {
  if (maxUnits <= 0) {
    return "";
  }
  if (text.length <= maxUnits) {
    return text;
  }
  let end = maxUnits;
  const prevCode = text.charCodeAt(end - 1);
  if (prevCode >= 0xd800 && prevCode <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

/**
 * Builds a `https://luat.app` link for a query, document number, or canonical URI.
 */
export function buildLuatAppUrl(queryOrDocNumber?: string): string {
  const cleaned = queryOrDocNumber?.trim();
  if (!cleaned) {
    return LUAT_APP_URL;
  }
  if (/^vn\/[a-z0-9/_-]+$/i.test(cleaned)) {
    return `${LUAT_APP_URL}/${sliceUtf16Safe(cleaned, 256).toLowerCase()}`;
  }
  return `${LUAT_APP_URL}/?q=${encodeURIComponent(sliceUtf16Safe(cleaned, 200))}`;
}

/**
 * Truncates plain text cleanly to `maxLength` characters with an ellipsis without splitting surrogate pairs.
 */
export function truncatePlainText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (maxLength <= 0) {
    return "";
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  if (maxLength <= 1) {
    return sliceUtf16Safe(normalized, maxLength);
  }
  return `${sliceUtf16Safe(normalized, maxLength - 1).trimEnd()}…`;
}

function truncatePreservingNewlines(text: string, maxLength: number): string {
  const normalized = text.trim();
  if (maxLength <= 0) {
    return "";
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  if (maxLength <= 1) {
    return sliceUtf16Safe(normalized, maxLength);
  }
  return `${sliceUtf16Safe(normalized, maxLength - 1).trimEnd()}…`;
}

/**
 * Escapes Discord markdown control characters in untrusted text.
 */
export function escapeDiscordMarkdown(text: string): string {
  return text.replace(/([\\*_`~>|[\]()])/g, "\\$1");
}

function escapeDiscordCode(text: string): string {
  return text.replaceAll("`", "'");
}

function encodeUrlDelimiters(safeUrl: string): string {
  return safeUrl
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("|", "%7C")
    .replaceAll("<", "%3C")
    .replaceAll(">", "%3E");
}

function formatDiscordLink(
  url: string | null | undefined,
  label: string
): string {
  const safeUrl = sanitizeHttpUrl(url);
  if (!safeUrl) {
    return escapeDiscordMarkdown(label);
  }
  return `[${escapeDiscordMarkdown(label)}](${encodeUrlDelimiters(safeUrl)})`;
}

function formatValidRange(
  range: [string, string | null] | null | undefined
): string {
  if (!range) {
    return "Chưa rõ mốc hiệu lực";
  }
  const [from, to] = range;
  return to ? `${from} → ${to}` : `Từ ${from} (chưa có ngày hết hiệu lực)`;
}

function makeField(
  name: string,
  value: string,
  inline: boolean = false
): DiscordEmbedField {
  return {
    name: truncatePlainText(name, 256) || "—",
    value: truncatePreservingNewlines(value, 1024) || "—",
    inline,
  };
}

function enforceDiscordEmbedLimits(embeds: DiscordEmbed[]): DiscordEmbed[] {
  const maxEmbeds = embeds.slice(0, 10).map((embed) => {
    const out: DiscordEmbed = {
      ...(embed.title ? { title: truncatePlainText(embed.title, 256) } : {}),
      ...(embed.description
        ? { description: truncatePreservingNewlines(embed.description, 4096) }
        : {}),
      ...(embed.url && sanitizeHttpUrl(embed.url)
        ? { url: sanitizeHttpUrl(embed.url)! }
        : {}),
      ...(embed.color !== undefined ? { color: embed.color } : {}),
      ...(embed.fields
        ? {
            fields: embed.fields.slice(0, 25).map((f) => ({
              name: truncatePlainText(f.name, 256) || "—",
              value: truncatePreservingNewlines(f.value, 1024) || "—",
              ...(f.inline !== undefined ? { inline: f.inline } : {}),
            })),
          }
        : {}),
      ...(embed.footer
        ? { footer: { text: truncatePlainText(embed.footer.text, 2048) } }
        : {}),
      ...(embed.timestamp ? { timestamp: embed.timestamp } : {}),
    };
    return out;
  });

  // Enforce Discord's 6,000-char combined embed payload budget safely (cap at 5,800).
  const BUDGET = 5800;
  let totalChars = 0;
  const trimmed: DiscordEmbed[] = [];

  for (const embed of maxEmbeds) {
    const baseLen =
      (embed.title?.length ?? 0) +
      (embed.description?.length ?? 0) +
      (embed.footer?.text.length ?? 0);
    const fieldsLen = (embed.fields ?? []).reduce(
      (sum, f) => sum + f.name.length + f.value.length,
      0
    );
    if (totalChars + baseLen + fieldsLen <= BUDGET) {
      trimmed.push(embed);
      totalChars += baseLen + fieldsLen;
      continue;
    }

    if (trimmed.length === 0) {
      let clampedDesc = embed.description;
      if (baseLen > BUDGET && clampedDesc) {
        const nonDescLen = baseLen - clampedDesc.length;
        const maxDescLen = Math.max(0, BUDGET - nonDescLen);
        clampedDesc = maxDescLen > 0 ? truncatePreservingNewlines(clampedDesc, maxDescLen) : undefined;
      }
      const adjustedBaseLen =
        (embed.title?.length ?? 0) +
        (clampedDesc?.length ?? 0) +
        (embed.footer?.text.length ?? 0);
      const remaining = Math.max(0, BUDGET - adjustedBaseLen);
      const keptFields: DiscordEmbedField[] = [];
      let used = 0;
      for (const f of embed.fields ?? []) {
        const fLen = f.name.length + f.value.length;
        if (used + fLen <= remaining) {
          keptFields.push(f);
          used += fLen;
        } else {
          break;
        }
      }
      trimmed.push({
        ...embed,
        ...(clampedDesc !== undefined ? { description: clampedDesc } : {}),
        ...(embed.fields ? { fields: keptFields } : {}),
      });
    }
    break;
  }

  return trimmed;
}

function formatEvidenceField(
  item: EvidenceItem,
  index: number,
  secrets: ReadonlyArray<string | undefined> = []
): DiscordEmbedField {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_at_date] ??
    String(item.effectiveness_at_date);
  const tierLabel =
    QUALITY_TIER_LABELS[item.quality_tier] ?? String(item.quality_tier);
  const safeDocNumber = redactSecrets(item.doc_number, secrets);
  const safeTitle = item.title ? redactSecrets(item.title, secrets) : undefined;
  const docTitle = safeTitle ? ` — ${truncatePlainText(safeTitle, 80)}` : "";
  const fieldName = `${index + 1}. ${safeDocNumber}${docTitle}`;

  const safeBreadcrumb = item.breadcrumb
    ? redactSecrets(item.breadcrumb, secrets)
    : undefined;
  const breadcrumbLine = safeBreadcrumb
    ? `📍 *${escapeDiscordMarkdown(truncatePlainText(safeBreadcrumb, 80))}*\n`
    : "";
  const safeExcerpt = redactSecrets(item.excerpt, secrets);
  const excerpt = escapeDiscordMarkdown(truncatePlainText(safeExcerpt, 200));
  const safeNodeUri = redactSecrets(item.node_uri, secrets);
  const luatUrl = buildLuatAppUrl(safeNodeUri || safeDocNumber);
  const safeOfficial = sanitizeHttpUrl(item.official_url);

  const links = [formatDiscordLink(luatUrl, "Luat.app")];
  if (safeOfficial) {
    links.push(formatDiscordLink(safeOfficial, "Nguồn chính thức"));
  }

  const value = [
    `${statusLabel} · Chuẩn **${escapeDiscordMarkdown(tierLabel)}** · ${escapeDiscordMarkdown(formatValidRange(item.valid_range))}`,
    `URI: \`${escapeDiscordCode(safeNodeUri)}\``,
    `${breadcrumbLine}> “${excerpt}”`,
    `🔗 ${links.join(" · ")}`,
  ].join("\n");

  return makeField(fieldName, value, false);
}

function formatCatalogItemField(
  item: BrowseCatalogItem,
  index: number,
  secrets: ReadonlyArray<string | undefined> = []
): DiscordEmbedField {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    String(item.effectiveness_status);
  const tierLabel =
    QUALITY_TIER_LABELS[item.quality_tier] ?? String(item.quality_tier);
  const safeDocNumber = redactSecrets(item.doc_number, secrets);
  const safeTitle = redactSecrets(item.title, secrets);
  const safeDocUri = redactSecrets(item.doc_uri, secrets);
  const safeDocTypeLabel = redactSecrets(
    item.doc_type_label || item.doc_type,
    secrets
  );
  const safeIssuer = item.issuer ? redactSecrets(item.issuer, secrets) : "";
  const safeDomains =
    Array.isArray(item.domains) && item.domains.length > 0
      ? redactSecrets(item.domains.slice(0, 4).join(", "), secrets)
      : "";

  const isVbhn = item.doc_type === "vbhn";
  const fieldName = `${index + 1}. ${safeDocNumber}${safeTitle ? ` — ${truncatePlainText(safeTitle, 80)}` : ""}`;

  const dateParts: string[] = [];
  if (item.issued_date) {
    dateParts.push(`Ban hành: ${escapeDiscordMarkdown(item.issued_date)}`);
  }
  if (item.effective_date) {
    dateParts.push(`Hiệu lực: ${escapeDiscordMarkdown(item.effective_date)}`);
  }

  const lines: string[] = [
    `${statusLabel} · **${escapeDiscordMarkdown(truncatePlainText(safeDocTypeLabel, 48))}** · Chuẩn **${escapeDiscordMarkdown(tierLabel)}**`,
    `URI: \`${escapeDiscordCode(safeDocUri)}\``,
  ];
  if (safeIssuer || dateParts.length > 0) {
    const metaParts = [
      ...(safeIssuer
        ? [escapeDiscordMarkdown(truncatePlainText(safeIssuer, 72))]
        : []),
      ...dateParts,
    ];
    lines.push(metaParts.join(" · "));
  }
  if (safeDomains) {
    lines.push(
      `Lĩnh vực: ${escapeDiscordMarkdown(truncatePlainText(safeDomains, 80))}`
    );
  }
  if (isVbhn) {
    lines.push(
      "ℹ️ *Văn bản hợp nhất (VBHN): chỉ mang tính tham khảo hợp nhất, không thay thế văn bản gốc/sửa đổi có hiệu lực thi hành.*"
    );
  }

  const luatUrl = buildLuatAppUrl(safeDocUri || safeDocNumber);
  const safeOfficial = sanitizeHttpUrl(item.official_url);
  const links = [formatDiscordLink(luatUrl, "Luat.app")];
  if (safeOfficial) {
    links.push(formatDiscordLink(safeOfficial, "Nguồn chính thức"));
  }
  lines.push(`🔗 ${links.join(" · ")}`);

  return makeField(fieldName, lines.join("\n"), false);
}

function formatTemplateItemField(
  item: TemplateItem,
  index: number,
  apiBaseUrl: string,
  secrets: ReadonlyArray<string | undefined> = []
): DiscordEmbedField {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    String(item.effectiveness_status);
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[item.source_type] ?? String(item.source_type);
  const safeTitle = redactSecrets(item.title, secrets);
  const safeFormCode = item.form_code
    ? redactSecrets(item.form_code, secrets)
    : undefined;
  const safeId = redactSecrets(item.id, secrets);
  const safeDomain = redactSecrets(item.domain, secrets);
  const safeSummary = item.summary
    ? redactSecrets(item.summary, secrets)
    : undefined;
  const safeLegalBasis = item.legal_basis_doc_number
    ? redactSecrets(item.legal_basis_doc_number, secrets)
    : undefined;

  const fieldName = `${index + 1}. ${truncatePlainText(safeTitle, 90)}${safeFormCode ? ` (${truncatePlainText(safeFormCode, 32)})` : ""}`;

  const links: string[] = [];
  const docxUrl = resolveDocxDownloadUrl(item.docx_download_path, apiBaseUrl);
  if (docxUrl) {
    links.push(formatDiscordLink(docxUrl, "⬇️ Tải .docx"));
  }
  const officialDownloadUrl = sanitizeOfficialGovDownloadUrl(item.download_url);
  if (officialDownloadUrl) {
    links.push(formatDiscordLink(officialDownloadUrl, "📥 Biểu mẫu chính thức"));
  }
  const luatTarget =
    item.reader_node_uri ||
    item.legal_basis_doc_uri ||
    item.legal_basis_doc_number ||
    item.title;
  if (luatTarget) {
    links.push(
      formatDiscordLink(
        buildLuatAppUrl(redactSecrets(luatTarget, secrets)),
        "Luat.app"
      )
    );
  }

  const lines = [
    `${statusLabel} · ${escapeDiscordMarkdown(sourceLabel)} · ${escapeDiscordMarkdown(safeDomain)}${item.language ? ` · \`${escapeDiscordCode(item.language)}\`` : ""}`,
    `Mã: \`${escapeDiscordCode(safeId)}\``,
  ];
  if (safeLegalBasis) {
    lines.push(`Căn cứ: **${escapeDiscordMarkdown(truncatePlainText(safeLegalBasis, 64))}**`);
  }
  if (safeSummary) {
    lines.push(`> ${escapeDiscordMarkdown(truncatePlainText(safeSummary, 160))}`);
  }
  if (links.length > 0) {
    lines.push(`🔗 ${links.join(" · ")}`);
  }

  return makeField(fieldName, lines.join("\n"), false);
}

function formatTemplateDetailEmbed(
  template: TemplateDetail,
  command: "bieumau" | "hopdong",
  apiBaseUrl: string,
  secrets: ReadonlyArray<string | undefined> = []
): DiscordEmbed {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[template.effectiveness_status] ??
    String(template.effectiveness_status);
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[template.source_type] ??
    String(template.source_type);
  const safeTitle = redactSecrets(template.title, secrets);
  const safeId = redactSecrets(template.id, secrets);
  const safeDomain = redactSecrets(template.domain, secrets);
  const safeFormCode = template.form_code
    ? redactSecrets(template.form_code, secrets)
    : undefined;
  const safeIssuingBody = template.issuing_body
    ? redactSecrets(template.issuing_body, secrets)
    : undefined;
  const safeSummary = template.summary
    ? redactSecrets(template.summary, secrets)
    : undefined;
  const safePreview = template.preview_text
    ? redactSecrets(template.preview_text, secrets)
    : undefined;

  const color =
    template.effectiveness_status === "valid"
      ? DISCORD_COLORS.green
      : template.effectiveness_status === "expired"
        ? DISCORD_COLORS.red
        : template.effectiveness_status === "amended" ||
            template.effectiveness_status === "not_yet_effective"
          ? DISCORD_COLORS.amber
          : DISCORD_COLORS.blue;

  const fields: DiscordEmbedField[] = [
    makeField("Mã biểu mẫu", `\`${escapeDiscordCode(safeId)}\``, true),
    makeField("Trạng thái", `**${escapeDiscordMarkdown(statusLabel)}**`, true),
    makeField("Nguồn", escapeDiscordMarkdown(sourceLabel), true),
    makeField("Lĩnh vực", escapeDiscordMarkdown(safeDomain), true),
    makeField("Mốc thời gian", `\`${escapeDiscordCode(template.as_of_date)}\``, true),
  ];

  if (safeFormCode) {
    fields.push(makeField("Mã hiệu", escapeDiscordMarkdown(safeFormCode), true));
  }
  if (safeIssuingBody) {
    fields.push(
      makeField("Cơ quan ban hành", escapeDiscordMarkdown(safeIssuingBody), true)
    );
  }
  if (template.language) {
    fields.push(
      makeField("Ngôn ngữ", `\`${escapeDiscordCode(template.language)}\``, true)
    );
  }

  const legalBasisLines: string[] = [];
  if (Array.isArray(template.curated_legal_bases) && template.curated_legal_bases.length > 0) {
    for (const basis of template.curated_legal_bases.slice(0, 5)) {
      const num = redactSecrets(basis.doc_number, secrets);
      const title = redactSecrets(basis.title, secrets);
      const arts = basis.articles
        ? ` (${escapeDiscordMarkdown(redactSecrets(basis.articles, secrets))})`
        : "";
      legalBasisLines.push(
        `• **${escapeDiscordMarkdown(num)}**${arts} — ${escapeDiscordMarkdown(truncatePlainText(title, 80))}`
      );
    }
  } else if (Array.isArray(template.legal_bases) && template.legal_bases.length > 0) {
    for (const basis of template.legal_bases.slice(0, 5)) {
      const num = redactSecrets(basis.doc_number, secrets);
      const title = redactSecrets(basis.doc_title, secrets);
      const st =
        TEMPLATE_EFFECTIVENESS_LABELS[basis.effectiveness_status] ??
        String(basis.effectiveness_status);
      legalBasisLines.push(
        `• **${escapeDiscordMarkdown(num)}** (${escapeDiscordMarkdown(st)}) — ${escapeDiscordMarkdown(truncatePlainText(title, 80))}`
      );
    }
  } else if (template.legal_basis_doc_number) {
    legalBasisLines.push(
      `• **${escapeDiscordMarkdown(redactSecrets(template.legal_basis_doc_number, secrets))}**`
    );
  }
  if (legalBasisLines.length > 0) {
    fields.push(makeField("📜 Căn cứ pháp lý", legalBasisLines.join("\n")));
  }

  if (Array.isArray(template.placeholders) && template.placeholders.length > 0) {
    const shown = template.placeholders
      .slice(0, 12)
      .map((p) => `\`${escapeDiscordCode(truncatePlainText(redactSecrets(p, secrets), 60))}\``);
    const overflow =
      template.placeholders.length > 12
        ? ` *(+${template.placeholders.length - 12} trường khác)*`
        : "";
    fields.push(
      makeField("📝 Trường cần điền (Placeholders)", `${shown.join(", ")}${overflow}`)
    );
  }

  if (Array.isArray(template.compliance_notes) && template.compliance_notes.length > 0) {
    const noteLines = template.compliance_notes
      .slice(0, 5)
      .map(
        (n) =>
          `• ${escapeDiscordMarkdown(truncatePlainText(redactSecrets(n, secrets), 180))}`
      );
    fields.push(
      makeField("⚠️ Lưu ý tuân thủ (Compliance notes)", noteLines.join("\n"))
    );
  }

  const links: string[] = [];
  const docxUrl = resolveDocxDownloadUrl(template.docx_download_path, apiBaseUrl);
  if (docxUrl) {
    links.push(formatDiscordLink(docxUrl, "⬇️ Tải file .docx"));
  }
  const officialDownloadUrl = sanitizeOfficialGovDownloadUrl(
    template.download_url
  );
  if (officialDownloadUrl) {
    links.push(
      formatDiscordLink(officialDownloadUrl, "📥 Tải biểu mẫu chính thức")
    );
  }
  const officialSourceUrl = sanitizeOfficialGovDownloadUrl(template.source_url);
  if (officialSourceUrl) {
    links.push(
      formatDiscordLink(officialSourceUrl, "🏛️ Nguồn cổng chính thức")
    );
  }
  const luatUrl = buildLuatAppUrl(
    redactSecrets(
      template.reader_node_uri ||
        template.legal_basis_doc_uri ||
        template.legal_basis_doc_number ||
        template.title,
      secrets
    )
  );
  links.push(formatDiscordLink(luatUrl, "Mở Luat.app"));

  fields.push(makeField("🔗 Tải về & Nguồn tham khảo", links.join(" · ")));

  const descriptionText = safeSummary
    ? escapeDiscordMarkdown(truncatePlainText(safeSummary, 400))
    : safePreview
      ? escapeDiscordMarkdown(truncatePlainText(safePreview, 400))
      : undefined;

  const icon =
    command === "hopdong" || template.source_type === "curated_contract"
      ? "📑"
      : "📄";

  return {
    title: `${icon} ${truncatePlainText(safeTitle, 240)}`,
    url: luatUrl,
    color,
    ...(descriptionText ? { description: descriptionText } : {}),
    fields,
    footer: { text: LEGAL_DISCLAIMER_TEXT },
  };
}

/**
 * Renders a `CommandOutcome` as a Discord HTTP Interaction Response (`type: 4`).
 */
export function renderDiscordCommandResponse(
  outcome: CommandOutcome,
  secrets: ReadonlyArray<string | undefined> = [],
  apiBaseUrl: string = DEFAULT_LAW_BASE_URL
): DiscordInteractionResponse {
  let response: DiscordInteractionResponse;

  switch (outcome.kind) {
    case "help":
      response = {
        type: 4,
        data: {
          flags: DISCORD_EPHEMERAL_FLAG,
          embeds: enforceDiscordEmbedLimits([
            {
              title: "⚖️ Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app)",
              url: LUAT_APP_URL,
              color: DISCORD_COLORS.emerald,
              description: [
                "**Các lệnh `/luat` hỗ trợ / Supported slash subcommands:**",
                "• `/luat tra query:<nội dung>` — Tìm kiếm văn bản & trích dẫn có đối chiếu hiệu lực",
                "• `/luat danhmuc q:<từ khóa> [domain:<slug>] [loai:<loại>] [nam:<YYYY>]` — Lọc & tìm kiếm danh mục văn bản (`q` tối đa 160 ký tự)",
                "• `/luat hieuluc target:<doc_uri_hoặc_số_hiệu> [as_of_date:YYYY-MM-DD]` — Kiểm tra hiệu lực tại ngày chỉ định",
                "• `/luat xacminh citation:<trích dẫn> [claim:<nhận định>]` — Xác minh trích dẫn điều khoản, chống suy diễn",
                "• `/luat bieumau query:<từ_khóa_hoặc_mã>` — Tra cứu & xem biểu mẫu pháp lý chính thức",
                "• `/luat hopdong query:<từ_khóa_hoặc_curated:slug>` — Tra cứu hợp đồng mẫu chuẩn hóa & tải `.docx`",
                "• `/luat hs query:<từ_khóa | mã_HS | mã_HS CIF FTA>` — Tra cứu mã HS Việt Nam, thuế FTA (21 biểu thuế) & ước tính thuế nhập khẩu",
                "• `/luat thutuc query:<từ_khóa | mã_TTHC> [as_of_date:YYYY-MM-DD]` — Tra cứu 7.145 TTHC DVCQG (hồ sơ, lệ phí & cảnh báo căn cứ)",
                "• `/luat help` — Xem hướng dẫn sử dụng",
              ].join("\n"),
              fields: [
                makeField(
                  "Ví dụ nhanh / Quick examples",
                  [
                    "• `/luat tra query:hóa đơn điện tử khởi tạo từ máy tính tiền`",
                    "• `/luat danhmuc q:hóa đơn domain:thue loai:nd nam:2020`",
                    "• `/luat hieuluc target:vn/nd/2020/123-nd-cp/art-10/cl-2 as_of_date:2026-07-01`",
                    "• `/luat xacminh citation:Điều 10 123/2020/NĐ-CP claim:Hóa đơn điện tử phải có chữ ký số`",
                    "• `/luat bieumau query:đăng ký doanh nghiệp` hoặc `/luat bieumau query:proc:1.000123-mau-01`",
                    "• `/luat hopdong query:lao động` hoặc `/luat hopdong query:curated:hop-dong-lao-dong`",
                    "• `/luat hs query:laptop`, `/luat hs query:8471.30.20` hoặc `/luat hs query:84713020 10000 EVFTA`",
                    "• `/luat thutuc query:đăng ký doanh nghiệp` hoặc `/luat thutuc query:2.002043.H26 as_of_date:2026-06-01`",
                    `• Tài liệu API & MCP: ${formatDiscordLink(LUAT_API_MCP_URL, "luat.app/api-mcp")}`,
                  ].join("\n")
                ),
              ],
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;

    case "usage": {
      const hintByCmd: Record<typeof outcome.command, string> = {
        tra: "Nhập từ khóa hoặc câu hỏi pháp lý vào tham số `query`.\nVí dụ: `/luat tra query:hóa đơn điện tử khởi tạo từ máy tính tiền`",
        danhmuc:
          "Nhập từ khóa `q` (1–160 ký tự) và/hoặc bộ lọc nội tuyến `domain:<slug>`, `loai:<doc_type>`, `nam:<YYYY>`.\nVí dụ: `/luat danhmuc q:hóa đơn domain:thue loai:nd nam:2020`",
        hieuluc:
          "Nhập Canonical URI (`vn/...`) hoặc số hiệu văn bản vào `target` (có thể thêm `as_of_date:YYYY-MM-DD`).\nVí dụ: `/luat hieuluc target:vn/nd/2020/123-nd-cp/art-10/cl-2 as_of_date:2026-07-01`",
        xacminh:
          "Nhập số hiệu văn bản / điều khoản vào `citation` và tùy chọn `claim` (hoặc phân tách bằng dấu `|`).\nVí dụ: `/luat xacminh citation:Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số`",
        bieumau:
          "Nhập từ khóa tìm kiếm hoặc mã biểu mẫu (`proc:...`, `app:...`, `curated:...`) vào `query`.\nVí dụ: `/luat bieumau query:đăng ký doanh nghiệp` hoặc `/luat bieumau query:proc:1.000123-mau-01`",
        hopdong:
          "Nhập từ khóa hợp đồng hoặc mã `curated:<slug>` vào `query`.\nVí dụ: `/luat hopdong query:lao động` hoặc `/luat hopdong query:curated:hop-dong-lao-dong`",
        hs: "Nhập từ khóa (vd: `laptop`), mã HS (`8471.30.20`), hoặc tính thuế (`84713020 10000 EVFTA`).\nVí dụ: `/luat hs query:84713020 10000 EVFTA` hoặc `/luat hs query:calc 84713020 10000 EVFTA USD 25500`",
        thutuc:
          "Nhập từ khóa (vd: `đăng ký doanh nghiệp`) hoặc mã/slug TTHC DVCQG (vd: `2.002043.H26`) kèm tùy chọn `as_of_date:YYYY-MM-DD`.\nVí dụ: `/luat thutuc query:2.002043.H26 as_of_date:2026-06-01`",
      };
      response = {
        type: 4,
        data: {
          flags: DISCORD_EPHEMERAL_FLAG,
          embeds: enforceDiscordEmbedLimits([
            {
              title: `ℹ️ Cách dùng /luat ${outcome.command}`,
              color: DISCORD_COLORS.blue,
              description: hintByCmd[outcome.command],
              footer: {
                text:
                  outcome.command === "hs"
                    ? HS_TARIFF_DISCLAIMER_TEXT
                    : outcome.command === "thutuc"
                      ? PROCEDURE_DISCLAIMER_TEXT
                      : LEGAL_DISCLAIMER_TEXT,
              },
            },
          ]),
        },
      };
      break;
    }

    case "invalid_date": {
      const safeDate = redactSecrets(outcome.rawDate, secrets);
      response = {
        type: 4,
        data: {
          flags: DISCORD_EPHEMERAL_FLAG,
          embeds: enforceDiscordEmbedLimits([
            {
              title: "⚠️ Ngày tra cứu không hợp lệ",
              color: DISCORD_COLORS.amber,
              description: `Giá trị \`${escapeDiscordCode(truncatePlainText(safeDate, 64))}\` không đúng định dạng ngày \`YYYY-MM-DD\` hợp lệ (ví dụ: \`2026-07-01\`).`,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "invalid_catalog_query": {
      response = {
        type: 4,
        data: {
          flags: DISCORD_EPHEMERAL_FLAG,
          embeds: enforceDiscordEmbedLimits([
            {
              title: "⚠️ Từ khóa danh mục quá dài",
              color: DISCORD_COLORS.amber,
              description: `Từ khóa \`q\` sau khi cắt khoảng trắng có **${outcome.length}** ký tự, vượt giới hạn tối đa **${outcome.maxLength}** ký tự của \`GET /v1/law/catalog\`. Vui lòng rút gọn từ khóa hoặc tách bộ lọc \`domain:\`, \`loai:\`, \`nam:\`.`,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "invalid_catalog_filter": {
      const safeVal = redactSecrets(outcome.rawValue, secrets);
      const filterHint =
        outcome.field === "domain"
          ? "Slug lĩnh vực chỉ gồm chữ thường, số, `-` hoặc `_` (vd: `domain:thue`, `domain:lao-dong`)."
          : outcome.field === "loai"
            ? "Loại văn bản hợp lệ ví dụ: `loai:luat`, `loai:nd`, `loai:tt`, `loai:qd`, `loai:nq`, `loai:vbhn`."
            : "Năm ban hành phải gồm 4 chữ số từ `1945` đến `2100` (vd: `nam:2024`).";
      response = {
        type: 4,
        data: {
          flags: DISCORD_EPHEMERAL_FLAG,
          embeds: enforceDiscordEmbedLimits([
            {
              title: "⚠️ Bộ lọc danh mục không hợp lệ",
              color: DISCORD_COLORS.amber,
              description: `Bộ lọc \`${outcome.field}:${escapeDiscordCode(truncatePlainText(safeVal, 64))}\` không hợp lệ.\n${filterHint}`,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "unknown": {
      const safeCmd = truncatePlainText(
        redactSecrets(outcome.rawCommand, secrets),
        120
      );
      response = {
        type: 4,
        data: {
          flags: DISCORD_EPHEMERAL_FLAG,
          embeds: enforceDiscordEmbedLimits([
            {
              title: "❓ Lệnh chưa được hỗ trợ",
              color: DISCORD_COLORS.slate,
              description: `Lệnh \`${escapeDiscordCode(safeCmd)}\` chưa được hỗ trợ. Vui lòng dùng \`/luat tra\`, \`/luat danhmuc\`, \`/luat hieuluc\`, \`/luat xacminh\`, \`/luat bieumau\`, \`/luat hopdong\` hoặc \`/luat help\`.`,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "search": {
      const safeQuery = redactSecrets(outcome.query, secrets);
      const { pack } = outcome;
      const confidence = CONFIDENCE_LABELS[pack.confidence] ?? pack.confidence;
      const luatSearchUrl = buildLuatAppUrl(safeQuery);

      const fields: DiscordEmbedField[] = [
        makeField("Mốc thời gian", `\`${escapeDiscordCode(pack.query_as_of_date)}\``, true),
        makeField("Độ tin cậy", escapeDiscordMarkdown(confidence), true),
      ];

      if (pack.evidence.length === 0) {
        fields.push(
          makeField(
            "Không tìm thấy trích dẫn phù hợp",
            `Hãy thử từ khóa khác hoặc tra cứu trực tiếp tại ${formatDiscordLink(luatSearchUrl, "luat.app")}.`
          )
        );
      } else {
        for (const [idx, item] of pack.evidence.slice(0, 5).entries()) {
          fields.push(formatEvidenceField(item, idx, secrets));
        }
      }

      if (pack.warnings.length > 0) {
        fields.push(
          makeField(
            "⚠️ Cảnh báo",
            pack.warnings
              .slice(0, 3)
              .map(
                (w) =>
                  `• ${escapeDiscordMarkdown(truncatePlainText(redactSecrets(w, secrets), 200))}`
              )
              .join("\n")
          )
        );
      }

      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: `🔎 Kết quả tra cứu: ${truncatePlainText(safeQuery, 200)}`,
              url: luatSearchUrl,
              color: DISCORD_COLORS.emerald,
              fields,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "catalog": {
      const { result, filters } = outcome;
      const safeQuery = outcome.query
        ? redactSecrets(outcome.query, secrets)
        : undefined;
      const isDegraded = result.degraded === true;
      const filterChips: string[] = [];
      if (filters.domain) {
        filterChips.push(`domain:${redactSecrets(filters.domain, secrets)}`);
      }
      if (filters.doc_type) {
        filterChips.push(`loai:${filters.doc_type}`);
      }
      if (filters.year !== undefined) {
        filterChips.push(`nam:${filters.year}`);
      }
      const titleSuffix =
        safeQuery ?? (filterChips.length > 0 ? filterChips.join(" ") : "Tất cả");
      const luatCatalogUrl = buildLuatAppUrl(safeQuery);

      const fields: DiscordEmbedField[] = [
        makeField(
          "Mốc thời gian",
          `\`${escapeDiscordCode(result.as_of_date)}\``,
          true
        ),
        makeField(
          "Tổng kết quả",
          `${result.pagination.total_items} văn bản`,
          true
        ),
      ];
      if (filterChips.length > 0) {
        fields.push(
          makeField(
            "Bộ lọc",
            filterChips.map((c) => `\`${escapeDiscordCode(c)}\``).join(" · "),
            true
          )
        );
      }

      if (result.items.length === 0) {
        fields.push(
          makeField(
            "Không tìm thấy văn bản phù hợp trong danh mục",
            `Hãy thử từ khóa hoặc bộ lọc khác, hoặc tra cứu trực tiếp tại ${formatDiscordLink(luatCatalogUrl, "luat.app")}.`
          )
        );
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          fields.push(formatCatalogItemField(item, idx, secrets));
        }
      }

      const degradedBanner = isDegraded
        ? "⚠️ **Cảnh báo suy giảm dữ liệu (Degraded — `Cache-Control: no-store`):** Hệ thống lọc danh mục đang tạm thời trả về kết quả suy giảm hoặc chưa đầy đủ và **không được lưu đệm**. Vui lòng thử lại sau hoặc đối chiếu trực tiếp trên Luat.app."
        : undefined;

      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: `📚 Danh mục văn bản: ${truncatePlainText(titleSuffix, 200)}`,
              url: luatCatalogUrl,
              color: isDegraded
                ? DISCORD_COLORS.amber
                : DISCORD_COLORS.emerald,
              ...(degradedBanner ? { description: degradedBanner } : {}),
              fields,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "effectiveness": {
      const { result, resolvedFromCitation, docNumber } = outcome;
      const statusLabel =
        EFFECTIVENESS_LABELS[result.effectiveness_status] ??
        String(result.effectiveness_status);
      const safeUri = redactSecrets(result.uri, secrets);
      const safeCitation = resolvedFromCitation
        ? redactSecrets(resolvedFromCitation, secrets)
        : undefined;
      const luatUrl = buildLuatAppUrl(safeUri || docNumber);
      const color =
        result.effectiveness_status === "effective"
          ? DISCORD_COLORS.green
          : result.effectiveness_status === "expired"
            ? DISCORD_COLORS.red
            : DISCORD_COLORS.amber;

      const fields: DiscordEmbedField[] = [
        makeField("Canonical URI", `\`${escapeDiscordCode(safeUri)}\``, true),
        makeField("Tại ngày", `\`${escapeDiscordCode(result.as_of_date)}\``, true),
        makeField("Trạng thái", `**${escapeDiscordMarkdown(statusLabel)}**`, true),
        makeField(
          "Khoảng hiệu lực",
          escapeDiscordMarkdown(formatValidRange(result.valid_range)),
          false
        ),
      ];

      if (result.modifying_edges.length > 0) {
        const edgeLines = result.modifying_edges.slice(0, 6).map((edge) => {
          const rel = RELATION_LABELS[edge.relation_type] ?? edge.relation_type;
          const safeSrc = redactSecrets(edge.source_node_uri, secrets);
          return `• **${escapeDiscordMarkdown(rel)}** từ \`${escapeDiscordCode(safeSrc)}\` (hiệu lực ${escapeDiscordMarkdown(edge.effective_from)})`;
        });
        fields.push(makeField("🔄 Văn bản tác động liên quan", edgeLines.join("\n")));
      }

      if (result.warnings.length > 0) {
        fields.push(
          makeField(
            "⚠️ Cảnh báo",
            result.warnings
              .slice(0, 3)
              .map(
                (w) =>
                  `• ${escapeDiscordMarkdown(truncatePlainText(redactSecrets(w, secrets), 200))}`
              )
              .join("\n")
          )
        );
      }

      fields.push(
        makeField(
          "Liên kết",
          `🔗 ${formatDiscordLink(luatUrl, "Mở văn bản trên Luat.app")}`
        )
      );

      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: "📜 Kiểm tra hiệu lực văn bản",
              url: luatUrl,
              color,
              ...(safeCitation
                ? {
                    description: `📎 **Trích dẫn đầu vào:** “${escapeDiscordMarkdown(truncatePlainText(safeCitation, 140))}”`,
                  }
                : {}),
              fields,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "unresolvable_citation": {
      const safeTarget = redactSecrets(outcome.target, secrets);
      response = {
        type: 4,
        data: {
          flags: DISCORD_EPHEMERAL_FLAG,
          embeds: enforceDiscordEmbedLimits([
            {
              title: "❓ Chưa xác định được Canonical URI",
              color: DISCORD_COLORS.amber,
              description: `Không xác định được Canonical URI cho “${escapeDiscordMarkdown(truncatePlainText(safeTarget, 140))}”.\nVui lòng nhập số hiệu đầy đủ (vd: \`123/2020/NĐ-CP\`), dùng \`/luat tra\` để lấy URI chuẩn, hoặc tra cứu tại ${formatDiscordLink(buildLuatAppUrl(safeTarget), "luat.app")}.`,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "verification": {
      const safeRawInput = redactSecrets(outcome.rawInput, secrets);
      const { result } = outcome;
      const verdictLabel =
        CITATION_VERDICT_LABELS[result.verdict] ?? String(result.verdict);
      const existsLabel = result.citation_exists
        ? "Có tồn tại"
        : "Không tìm thấy";
      const effectiveLabel =
        result.effective_on_date === true
          ? "Còn hiệu lực"
          : result.effective_on_date === false
            ? "Không còn hiệu lực"
            : "Chưa xác định";
      const color =
        result.verdict === "supported"
          ? DISCORD_COLORS.green
          : result.verdict === "contradicted" || result.verdict === "expired"
            ? DISCORD_COLORS.red
            : DISCORD_COLORS.amber;

      const fields: DiscordEmbedField[] = [
        makeField("Văn bản / điều khoản", existsLabel, true),
        makeField(
          `Hiệu lực (${result.evidence_pack.query_as_of_date})`,
          effectiveLabel,
          true
        ),
      ];

      for (const [idx, item] of result.evidence_pack.evidence
        .slice(0, 3)
        .entries()) {
        fields.push(formatEvidenceField(item, idx, secrets));
      }

      if (result.evidence_pack.evidence.length === 0) {
        fields.push(
          makeField(
            "Tra cứu lại",
            `🔗 ${formatDiscordLink(buildLuatAppUrl(safeRawInput), "Mở Luat.app")}`
          )
        );
      }

      if (result.evidence_pack.warnings.length > 0) {
        fields.push(
          makeField(
            "⚠️ Cảnh báo",
            result.evidence_pack.warnings
              .slice(0, 3)
              .map(
                (w) =>
                  `• ${escapeDiscordMarkdown(truncatePlainText(redactSecrets(w, secrets), 200))}`
              )
              .join("\n")
          )
        );
      }

      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: "🛡️ Xác minh trích dẫn pháp lý",
              url: buildLuatAppUrl(safeRawInput),
              color,
              description: `📎 **Đầu vào:** “${escapeDiscordMarkdown(truncatePlainText(safeRawInput, 180))}”\n📌 **Kết luận:** **${escapeDiscordMarkdown(verdictLabel)}**`,
              fields,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "template_list": {
      const safeQuery = redactSecrets(outcome.query, secrets);
      const { result, command } = outcome;
      const luatSearchUrl = buildLuatAppUrl(safeQuery);
      const isContract = command === "hopdong";
      const fields: DiscordEmbedField[] = [
        makeField("Mốc thời gian", `\`${escapeDiscordCode(result.as_of_date)}\``, true),
        makeField(
          "Tổng kết quả",
          `${result.pagination.total_items} ${isContract ? "hợp đồng mẫu" : "biểu mẫu"}`,
          true
        ),
      ];

      if (result.items.length === 0) {
        fields.push(
          makeField(
            isContract
              ? "Không tìm thấy hợp đồng mẫu phù hợp"
              : "Không tìm thấy biểu mẫu phù hợp",
            `Hãy thử từ khóa khác hoặc tra cứu trực tiếp tại ${formatDiscordLink(luatSearchUrl, "luat.app")}.`
          )
        );
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          fields.push(formatTemplateItemField(item, idx, apiBaseUrl, secrets));
        }
      }

      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: isContract
                ? `📑 Hợp đồng mẫu chuẩn hóa: ${truncatePlainText(safeQuery, 190)}`
                : `📄 Biểu mẫu pháp lý: ${truncatePlainText(safeQuery, 200)}`,
              url: luatSearchUrl,
              color: isContract ? DISCORD_COLORS.blue : DISCORD_COLORS.emerald,
              fields,
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "template_detail": {
      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            formatTemplateDetailEmbed(
              outcome.template,
              outcome.command,
              apiBaseUrl,
              secrets
            ),
          ]),
        },
      };
      break;
    }

    case "hs_search": {
      const { query, result } = outcome;
      const fields: DiscordEmbedField[] = result.items.map((item, idx) =>
        formatHsSummaryFieldDiscord(item, idx)
      );
      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: truncatePlainText(`📦 Tra cứu mã HS: “${query}”`, 240),
              url: buildLuatHsCodeUrl(query),
              color: DISCORD_COLORS.emerald,
              description:
                result.items.length === 0
                  ? `Không tìm thấy mã HS phù hợp. Tra cứu thêm tại ${formatDiscordLink(buildLuatHsCodeUrl(query), "luat.app/hs-code")}.`
                  : `Tìm thấy **${result.total}** mã HS (hiển thị ${result.items.length})${result.as_of ? ` · Mốc: \`${result.as_of}\`` : ""}`,
              ...(fields.length > 0 ? { fields } : {}),
              footer: { text: HS_TARIFF_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "hs_detail": {
      const { detail, regime } = outcome;
      const codeDisplay = detail.code_formatted || detail.code;
      const fields: DiscordEmbedField[] = [];
      if (detail.best_preferential_rate) {
        const best = detail.best_preferential_rate;
        fields.push(
          makeField(
            "⭐ Ưu đãi FTA tốt nhất",
            `\`${best.regime}\` — **${formatHsRateText(best.rate_pct, best.rate_text)}**${best.co_form ? ` (C/O ${escapeDiscordMarkdown(best.co_form)})` : ""}`,
            true
          )
        );
      }
      const matchedRates = regime
        ? detail.rates.filter((r) => r.regime === regime)
        : detail.rates.slice(0, 12);
      if (regime && matchedRates.length === 0) {
        fields.push(
          makeField(
            `Biểu thuế (${regime})`,
            `ℹ️ Không có dữ liệu biểu thuế \`${regime}\` cho mã HS này.`
          )
        );
        if (detail.rates.length > 0) {
          const shown = detail.rates.slice(0, 12);
          const omitted = detail.rates.length - shown.length;
          fields.push(
            makeField(
              `Biểu thuế hiện có (${detail.rates.length} biểu thuế)`,
              [
                ...shown.map(formatHsRateDiscordLine),
                ...(omitted > 0
                  ? [`… và ${omitted} biểu thuế khác — ${formatDiscordLink(buildLuatHsCodeUrl(detail.code), "luat.app/hs-code")}`]
                  : []),
              ].join("\n")
            )
          );
        }
      } else if (matchedRates.length > 0) {
        const omitted = !regime ? detail.rates.length - matchedRates.length : 0;
        fields.push(
          makeField(
            regime
              ? `Biểu thuế (${regime})`
              : `Biểu thuế nhập khẩu / FTA (${detail.rates.length} biểu thuế)`,
            [
              ...matchedRates.map(formatHsRateDiscordLine),
              ...(omitted > 0
                ? [`… và ${omitted} biểu thuế khác — ${formatDiscordLink(buildLuatHsCodeUrl(detail.code), "luat.app/hs-code")}`]
                : []),
            ].join("\n")
          )
        );
      } else {
        fields.push(
          makeField("Biểu thuế", "ℹ️ Chưa có dữ liệu biểu thuế cho mã HS này.")
        );
      }
      const linkParts = [
        formatDiscordLink(buildLuatHsCodeUrl(detail.code), "Luat.app/hs-code"),
      ];
      const safeSourceUrl = sanitizeHsSourceUrl(detail.source_url);
      if (safeSourceUrl) {
        linkParts.push(formatDiscordLink(safeSourceUrl, "Nguồn biểu thuế"));
      }
      fields.push(makeField("🔗 Liên kết", linkParts.join(" · ")));

      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: truncatePlainText(`📦 Chi tiết mã HS ${codeDisplay}`, 240),
              url: buildLuatHsCodeUrl(detail.code),
              color: DISCORD_COLORS.blue,
              description: [
                `**Mô tả (VI):** ${escapeDiscordMarkdown(truncatePlainText(detail.description_vi, 300))}`,
                ...(detail.description_en
                  ? [
                      `**Mô tả (EN):** ${escapeDiscordMarkdown(truncatePlainText(detail.description_en, 240))}`,
                    ]
                  : []),
                `Chương \`${detail.chapter}\` · Cấp \`${detail.level} số\`${detail.unit_vi ? ` · ĐVT: **${escapeDiscordMarkdown(detail.unit_vi)}**` : ""}${detail.as_of ? ` · Mốc: \`${detail.as_of}\`` : ""}`,
              ].join("\n"),
              fields,
              footer: { text: HS_TARIFF_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "hs_calculate": {
      const { result } = outcome;
      const codeDisplay = result.code_formatted || result.hs_code;
      const cifDisplay =
        result.currency === "USD"
          ? `${result.cif_value.toLocaleString("en-US")} USD (= ${formatHsVndAmount(result.cif_value_vnd)} VND)`
          : `${formatHsVndAmount(result.cif_value_vnd)} VND`;
      const fields: DiscordEmbedField[] = [
        makeField(
          "Biểu thuế",
          `\`${result.regime}\`${result.co_form ? ` (C/O ${escapeDiscordMarkdown(result.co_form)})` : ""}`,
          true
        ),
        makeField("Trị giá CIF", cifDisplay, true),
        makeField(
          `Thuế nhập khẩu (${formatHsRateText(result.import_duty_rate_pct, result.import_duty_rate_text)})`,
          `${formatHsVndAmount(result.import_duty_vnd)} VND`,
          true
        ),
        ...(result.sct_rate_pct !== null && result.sct_rate_pct !== undefined
          ? [
              makeField(
                `Thuế TTĐB (${result.sct_rate_pct}%)`,
                `${formatHsVndAmount(result.sct_vnd)} VND`,
                true
              ),
            ]
          : []),
        makeField(
          `Thuế GTGT (${formatHsRateText(result.vat_rate_pct, result.vat_rate_text)})`,
          `${formatHsVndAmount(result.vat_vnd)} VND`,
          true
        ),
        makeField(
          "Tổng thuế ước tính",
          `**${formatHsVndAmount(result.total_tax_vnd)} VND**`,
          true
        ),
        makeField(
          "Tổng chi phí hạ cánh (Landed cost)",
          `**${formatHsVndAmount(result.landed_cost_vnd)} VND**`,
          true
        ),
      ];
      if (result.notes) {
        fields.push(
          makeField("Ghi chú", escapeDiscordMarkdown(truncatePlainText(result.notes, 240)))
        );
      }
      fields.push(
        makeField(
          "🔗 Tra cứu đầy đủ",
          formatDiscordLink(buildLuatHsCodeUrl(result.hs_code), "luat.app/hs-code")
        )
      );

      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: truncatePlainText(
                `🧮 Ước tính thuế nhập khẩu — HS ${codeDisplay}`,
                240
              ),
              url: buildLuatHsCodeUrl(result.hs_code),
              color: DISCORD_COLORS.emerald,
              description: `${escapeDiscordMarkdown(truncatePlainText(result.description_vi, 240))}\nMốc áp dụng: \`${result.as_of}\``,
              fields,
              footer: { text: HS_TARIFF_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "thutuc_search": {
      const { queryLabel, result } = outcome;
      const fields: DiscordEmbedField[] =
        result.items.length === 0
          ? [
              makeField(
                "Không tìm thấy kết quả",
                "Thử từ khóa ngắn gọn hơn hoặc nhập trực tiếp mã TTHC (vd: `/luat thutuc query:2.002043.H26`)."
              ),
            ]
          : result.items.slice(0, 5).map((item, idx) => {
              const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
              const channels = formatProcedureChannels(item);
              const lines = [
                `Mã TTHC: \`${item.procedure_code}\` · Cấp: ${escapeDiscordMarkdown(formatProcedureLevels(item))}${channels ? ` · ${escapeDiscordMarkdown(channels)}` : ""}`,
                ...(item.promulgating_agency_name
                  ? [`Cơ quan: ${escapeDiscordMarkdown(truncatePlainText(item.promulgating_agency_name, 100))}`]
                  : []),
                ...(item.has_drift_alert
                  ? [`⚠️ **CẢNH BÁO CĂN CỨ PHÁP LÝ:** Có văn bản căn cứ hết/đổi hiệu lực`]
                  : []),
                ...(safeUrl
                  ? [`🔗 ${formatDiscordLink(safeUrl, "Xem trên Cổng DVCQG")}`]
                  : []),
              ];
              return makeField(
                truncatePlainText(`${idx + 1}. ${item.name}`, 240),
                lines.join("\n")
              );
            });
      if (result.items.length > 5) {
        fields.push(
          makeField(
            "Kết quả rút gọn",
            `(+${result.items.length - 5} thủ tục khác trên trang này — dùng \`page:\` hoặc thu hẹp từ khóa)`
          )
        );
      }

      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: truncatePlainText(
                `🏛️ Tra cứu TTHC: “${queryLabel}”`,
                240
              ),
              color: DISCORD_COLORS.blue,
              description: `📊 Tìm thấy **${result.pagination.total_items}** thủ tục (trang ${result.pagination.page}/${Math.max(1, result.pagination.total_pages)})\n💡 Xem chi tiết: \`/luat thutuc query:<mã TTHC> as_of_date:YYYY-MM-DD\``,
              fields,
              footer: { text: PROCEDURE_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "thutuc_detail": {
      const { detail } = outcome;
      const driftedBases = detail.legal_bases.filter((b) => b.drift_alert);
      const hasDrift = detail.has_drift_alert || driftedBases.length > 0;
      const fields: DiscordEmbedField[] = [];

      if (hasDrift) {
        fields.push(
          makeField(
            `⚠️ CẢNH BÁO CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT — ${detail.as_of_date})`,
            (driftedBases.length > 0
              ? driftedBases
                  .slice(0, 4)
                  .map((b) => `• ${escapeDiscordMarkdown(formatProcedureDriftSummary(b))}`)
              : [
                  `• Thủ tục có căn cứ pháp lý đã thay đổi hoặc hết hiệu lực tại ngày \`${detail.as_of_date}\`.`,
                ]
            ).join("\n")
          )
        );
      }

      if (detail.execution_methods.length > 0) {
        fields.push(
          makeField(
            "⏱️ Cách thức, thời hạn & lệ phí",
            detail.execution_methods
              .slice(0, 4)
              .map((m) => `• ${escapeDiscordMarkdown(formatProcedureMethodSummary(m))}`)
              .join("\n")
          )
        );
      }

      const dossierLines: string[] = [];
      for (const execCase of detail.execution_cases.slice(0, 2)) {
        if (execCase.name && detail.execution_cases.length > 1) {
          dossierLines.push(`*${escapeDiscordMarkdown(truncatePlainText(execCase.name, 80))}*`);
        }
        for (const comp of execCase.profile_components.slice(0, 5)) {
          const qtyParts: string[] = [];
          if (typeof comp.original_qty === "number") qtyParts.push(`Bản chính: ${comp.original_qty}`);
          if (typeof comp.copy_qty === "number") qtyParts.push(`Bản sao: ${comp.copy_qty}`);
          const reqBadge = comp.required ? "Bắt buộc" : "Tùy chọn";
          dossierLines.push(
            `• ${escapeDiscordMarkdown(truncatePlainText(comp.name, 120))} (${reqBadge}${qtyParts.length > 0 ? `, ${qtyParts.join(", ")}` : ""})`
          );
        }
      }
      if (dossierLines.length > 0) {
        fields.push(makeField("📋 Thành phần hồ sơ", dossierLines.join("\n")));
      }

      const safeUrl = sanitizeDvcqgSourceUrl(detail.source_url);
      if (safeUrl) {
        fields.push(
          makeField(
            "🔗 Cổng DVCQG chính thức",
            formatDiscordLink(safeUrl, "Xem thủ tục trên dichvucong.gov.vn")
          )
        );
      }

      const channels = formatProcedureChannels(detail);
      response = {
        type: 4,
        data: {
          embeds: enforceDiscordEmbedLimits([
            {
              title: truncatePlainText(
                `🏛️ TTHC ${detail.procedure_code} — ${detail.name}`,
                240
              ),
              ...(safeUrl ? { url: safeUrl } : {}),
              color: hasDrift ? DISCORD_COLORS.amber : DISCORD_COLORS.emerald,
              description: [
                `• Mã TTHC: \`${detail.procedure_code}\` · Slug: \`${detail.slug}\``,
                `• Cấp thực hiện: ${escapeDiscordMarkdown(formatProcedureLevels(detail))}${channels ? ` · ${escapeDiscordMarkdown(channels)}` : ""}`,
                ...(detail.promulgating_agency_name
                  ? [`• Cơ quan ban hành: ${escapeDiscordMarkdown(truncatePlainText(detail.promulgating_agency_name, 120))}`]
                  : []),
                ...(detail.executing_agencies
                  ? [`• Cơ quan thực hiện: ${escapeDiscordMarkdown(truncatePlainText(detail.executing_agencies, 140))}`]
                  : []),
                `• Mốc đánh giá (\`as_of_date\`): \`${detail.as_of_date}\` · Căn cứ: ${detail.linked_legal_basis_count}/${detail.legal_basis_count} VBQPPL`,
              ].join("\n"),
              fields,
              footer: { text: PROCEDURE_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }

    case "error": {
      const safeSummary = redactSecrets(outcome.summaryVi, secrets);
      const safeDetail = redactSecrets(outcome.detailVi, secrets);
      response = {
        type: 4,
        data: {
          flags: DISCORD_EPHEMERAL_FLAG,
          embeds: enforceDiscordEmbedLimits([
            {
              title: `⚠️ ${truncatePlainText(safeSummary, 240)}`,
              color: DISCORD_COLORS.red,
              description: escapeDiscordMarkdown(safeDetail),
              footer: { text: LEGAL_DISCLAIMER_TEXT },
            },
          ]),
        },
      };
      break;
    }
  }

  return redactPayloadStrings(response, secrets);
}

const HS_ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const HS_WHITESPACE_RE = /\s/;
const MAX_HS_SOURCE_URL_LENGTH = 2048;

export function sanitizeHsSourceUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string" || HS_ASCII_CONTROL_RE.test(rawUrl)) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_HS_SOURCE_URL_LENGTH ||
    HS_WHITESPACE_RE.test(trimmed)
  ) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.length === 0 ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }
  const normalized = parsed.toString();
  if (
    normalized.length > MAX_HS_SOURCE_URL_LENGTH ||
    HS_ASCII_CONTROL_RE.test(normalized) ||
    HS_WHITESPACE_RE.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

export function buildLuatHsCodeUrl(codeOrQuery?: string): string {
  const cleaned = codeOrQuery?.trim();
  if (!cleaned) {
    return LUAT_HS_CODE_URL;
  }
  return `${LUAT_HS_CODE_URL}?q=${encodeURIComponent(cleaned.slice(0, 120))}`;
}

function formatHsRateText(
  ratePct: number | null | undefined,
  rateText: string | null | undefined
): string {
  if (typeof rateText === "string" && rateText.trim().length > 0) {
    return truncatePlainText(rateText, 40);
  }
  if (typeof ratePct === "number" && Number.isFinite(ratePct)) {
    return `${ratePct}%`;
  }
  return "Chưa công bố";
}

function formatHsVndAmount(amount: number): string {
  if (!Number.isFinite(amount)) {
    return String(amount);
  }
  return Math.round(amount).toLocaleString("vi-VN");
}

function formatHsSummaryFieldDiscord(
  item: HsCodeSummary,
  index: number
): DiscordEmbedField {
  const codeDisplay = item.code_formatted || item.code;
  const rateParts: string[] = [];
  if (item.mfn_rate_pct !== undefined || item.mfn_rate_text) {
    rateParts.push(`MFN: **${formatHsRateText(item.mfn_rate_pct, item.mfn_rate_text)}**`);
  }
  if (item.best_fta_regime) {
    const ftaRate = formatHsRateText(item.best_fta_rate_pct, item.best_fta_rate_text);
    const co = item.best_fta_co_form ? ` (C/O ${escapeDiscordMarkdown(item.best_fta_co_form)})` : "";
    rateParts.push(`FTA tốt nhất: **${item.best_fta_regime} ${ftaRate}**${co}`);
  }
  const linkParts = [
    formatDiscordLink(buildLuatHsCodeUrl(item.code), "Luat.app/hs-code"),
  ];
  const safeSourceUrl = sanitizeHsSourceUrl(item.source_url);
  if (safeSourceUrl) {
    linkParts.push(formatDiscordLink(safeSourceUrl, "Nguồn"));
  }
  return makeField(
    `${index + 1}. ${codeDisplay} (Chương ${item.chapter})`,
    [
      escapeDiscordMarkdown(truncatePlainText(item.description_vi, 160)),
      ...(rateParts.length > 0 ? [rateParts.join(" · ")] : []),
      `🔗 ${linkParts.join(" · ")}`,
    ].join("\n")
  );
}

function formatHsRateDiscordLine(rate: HsTariffRate): string {
  const value = formatHsRateText(rate.rate_pct, rate.rate_text);
  const extras: string[] = [];
  if (rate.co_form) {
    extras.push(`C/O ${escapeDiscordMarkdown(rate.co_form)}`);
  }
  if (rate.effective_year) {
    extras.push(`năm ${rate.effective_year}`);
  }
  const suffix = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  return `• \`${rate.regime}\`: **${value}**${suffix}`;
}

/**
 * Formats a verified DOS Legal Watch event into a Discord Incoming Webhook Embed payload.
 */
export function formatDiscordLegalWatchPayload(
  event: WebhookEvent,
  deliveryId: string,
  secrets: ReadonlyArray<string | undefined> = []
): DiscordWebhookPayload {
  const meta = WEBHOOK_EVENT_META[event.event_type] ?? {
    title: `🔔 Sự kiện pháp lý: ${event.event_type}`,
    color: DISCORD_COLORS.blue,
    badge: event.event_type,
  };
  const safeDocNumber = event.doc_number
    ? redactSecrets(event.doc_number, secrets)
    : undefined;
  const safeDocUri = event.doc_uri
    ? redactSecrets(event.doc_uri, secrets)
    : undefined;
  const docLabel = safeDocNumber ?? safeDocUri ?? "Chưa gắn số hiệu";
  const domainsText =
    Array.isArray(event.domains) && event.domains.length > 0
      ? redactSecrets(event.domains.join(", "), secrets)
      : "Không rõ";
  const luatUrl = buildLuatAppUrl(safeDocUri ?? safeDocNumber);

  const fields: DiscordEmbedField[] = [
    makeField(
      "Văn bản",
      `${escapeDiscordMarkdown(docLabel)}${safeDocUri ? `\n\`${escapeDiscordCode(safeDocUri)}\`` : ""}`,
      true
    ),
    makeField("Lĩnh vực", escapeDiscordMarkdown(domainsText), true),
    makeField("Loại sự kiện", escapeDiscordMarkdown(meta.badge), true),
    makeField(
      "Hiệu lực từ",
      escapeDiscordMarkdown(event.effective_from ?? "Chưa xác định"),
      true
    ),
  ];

  if (event.event_type === "legal.obligation.impacted") {
    const profiles =
      event.affected_entity_profiles.length > 0
        ? redactSecrets(event.affected_entity_profiles.join(", "), secrets)
        : "Không chỉ định";
    fields.push(
      makeField("Đối tượng ảnh hưởng", escapeDiscordMarkdown(profiles), true),
      makeField(
        "Kiểm chứng Gold",
        event.gold_verified ? "Đã kiểm chứng Gold ✅" : "Chưa xác nhận Gold ⚠️",
        true
      )
    );
  } else if (
    event.event_type === "business.risk.detected" ||
    event.event_type === "business.status.changed"
  ) {
    fields.push(
      makeField("Mã số thuế (MST)", `\`${escapeDiscordCode(event.tax_code)}\``, true)
    );
    if (event.tax_status_code) {
      fields.push(
        makeField("Trạng thái thuế", `\`${escapeDiscordCode(event.tax_status_code)}\``, true)
      );
    }
    if (event.summary) {
      const safeSummary = redactSecrets(event.summary, secrets);
      fields.push(
        makeField(
          "Tóm tắt",
          escapeDiscordMarkdown(truncatePlainText(safeSummary, 600)),
          false
        )
      );
    }
  } else {
    const isPreliminary =
      event.preliminary !== undefined ? Boolean(event.preliminary) : true;
    fields.push(
      makeField(
        "Trạng thái kiểm duyệt",
        isPreliminary
          ? "Sơ bộ (chờ rà soát biên tập) ⚠️"
          : "Đã xác nhận ✅",
        false
      )
    );
    if (event.summary) {
      const safeSummary = redactSecrets(event.summary, secrets);
      fields.push(
        makeField(
          "Tóm tắt",
          escapeDiscordMarkdown(truncatePlainText(safeSummary, 600)),
          false
        )
      );
    }
  }

  fields.push(
    makeField(
      "Chi tiết",
      `🔗 ${formatDiscordLink(luatUrl, "Xem chi tiết trên Luat.app")} · Mã giao nhận: \`${escapeDiscordCode(redactSecrets(deliveryId, secrets))}\``,
      false
    )
  );

  const parsedTs = Date.parse(event.occurred_at);
  const embeds = enforceDiscordEmbedLimits([
    {
      title: meta.title,
      url: luatUrl,
      color: meta.color,
      fields,
      footer: { text: LEGAL_DISCLAIMER_TEXT },
      ...(Number.isFinite(parsedTs)
        ? { timestamp: new Date(parsedTs).toISOString() }
        : {}),
    },
  ]);

  return redactPayloadStrings(
    {
      username: "DOS Legal Watch",
      embeds,
    },
    secrets
  );
}
