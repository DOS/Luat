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
export const ADAPTIVE_CARD_SCHEMA_URL =
  "http://adaptivecards.io/schemas/adaptive-card.json";
export const ADAPTIVE_CARD_CONTENT_TYPE =
  "application/vnd.microsoft.card.adaptive";
export const LEGAL_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý. Xem đầy đủ tại ${LUAT_APP_URL}`;
export const HS_TARIFF_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Chỉ mang tính tham khảo, không phải tư vấn pháp lý hay tư vấn thuế chuyên nghiệp / Not legal or tax advice. Tra cứu đầy đủ tại ${LUAT_HS_CODE_URL}`;
export const PROCEDURE_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Chỉ mang tính tham khảo thông tin thủ tục hành chính, không phải tư vấn pháp lý hay tư vấn chuyên nghiệp / Not legal or professional advice. Luôn đối chiếu hồ sơ, lệ phí và căn cứ pháp lý mới nhất tại ${DVCQG_SOURCE_URL_PREFIX}`;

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

function procedureDisclaimerBlock(): AdaptiveCardTextBlock {
  return {
    type: "TextBlock",
    text: PROCEDURE_DISCLAIMER_TEXT,
    wrap: true,
    size: "small",
    isSubtle: true,
    separator: true,
  };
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

export type AdaptiveCardContainerStyle =
  | "default"
  | "emphasis"
  | "good"
  | "attention"
  | "warning"
  | "accent";

export type AdaptiveCardColor =
  | "default"
  | "dark"
  | "light"
  | "accent"
  | "good"
  | "warning"
  | "attention";

export interface AdaptiveCardTextBlock {
  type: "TextBlock";
  text: string;
  wrap?: boolean;
  weight?: "default" | "lighter" | "bolder";
  size?: "default" | "small" | "medium" | "large" | "extraLarge";
  color?: AdaptiveCardColor;
  isSubtle?: boolean;
  spacing?: "none" | "small" | "default" | "medium" | "large";
  separator?: boolean;
}

export interface AdaptiveCardFactSet {
  type: "FactSet";
  facts: Array<{ title: string; value: string }>;
  spacing?: "none" | "small" | "default" | "medium" | "large";
  separator?: boolean;
}

export interface AdaptiveCardContainer {
  type: "Container";
  style?: AdaptiveCardContainerStyle;
  items: AdaptiveCardElement[];
  separator?: boolean;
  spacing?: "none" | "small" | "default" | "medium" | "large";
}

export type AdaptiveCardElement =
  | AdaptiveCardTextBlock
  | AdaptiveCardFactSet
  | AdaptiveCardContainer;

export interface AdaptiveCardOpenUrlAction {
  type: "Action.OpenUrl";
  title: string;
  url: string;
}

export interface AdaptiveCardV14 {
  $schema: typeof ADAPTIVE_CARD_SCHEMA_URL;
  type: "AdaptiveCard";
  version: "1.4";
  body: AdaptiveCardElement[];
  actions?: AdaptiveCardOpenUrlAction[];
}

export interface TeamsAdaptiveCardAttachment {
  contentType: typeof ADAPTIVE_CARD_CONTENT_TYPE;
  contentUrl: null;
  content: AdaptiveCardV14;
}

export interface TeamsMessagePayload {
  type: "message";
  attachments: [TeamsAdaptiveCardAttachment];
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
  {
    title: string;
    style: AdaptiveCardContainerStyle;
    color: AdaptiveCardColor;
    badge: string;
  }
> = {
  "legal.obligation.impacted": {
    title: "🚨 Cảnh báo Nghĩa vụ Tuân thủ bị ảnh hưởng",
    style: "attention",
    color: "attention",
    badge: "🔴 Tác động nghĩa vụ tuân thủ",
  },
  "legal.document.published": {
    title: "📜 Văn bản pháp luật mới ban hành",
    style: "good",
    color: "good",
    badge: "🟢 Ban hành mới",
  },
  "legal.document.amended": {
    title: "📝 Văn bản pháp luật được sửa đổi, bổ sung",
    style: "warning",
    color: "warning",
    badge: "🟠 Sửa đổi / bổ sung",
  },
  "legal.document.repealed": {
    title: "⛔ Văn bản pháp luật hết hiệu lực / bãi bỏ",
    style: "attention",
    color: "attention",
    badge: "🔴 Hết hiệu lực / bãi bỏ",
  },
  "legal.wiki.stale": {
    title: "⚠️ Trang Legal Wiki cần rà soát cập nhật",
    style: "warning",
    color: "warning",
    badge: "🟠 Wiki cần cập nhật",
  },
  "business.risk.detected": {
    title: "🚨 Phát hiện rủi ro pháp lý doanh nghiệp / MST",
    style: "attention",
    color: "attention",
    badge: "🔴 Rủi ro doanh nghiệp / MST",
  },
  "business.status.changed": {
    title: "⚠️ Thay đổi tình trạng thuế doanh nghiệp / MST",
    style: "warning",
    color: "warning",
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

/**
 * Escapes Teams Adaptive Card CommonMark characters in untrusted text.
 */
export function escapeTeamsMarkdown(text: string): string {
  return text.replace(/([\\*_`~>[\]()])/g, "\\$1");
}

function escapeTeamsCode(text: string): string {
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

function formatTeamsLink(
  url: string | null | undefined,
  label: string
): string {
  const safeUrl = sanitizeHttpUrl(url);
  if (!safeUrl) {
    return escapeTeamsMarkdown(label);
  }
  return `[${escapeTeamsMarkdown(label)}](${encodeUrlDelimiters(safeUrl)})`;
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

function makeOpenUrlAction(
  title: string,
  url: string | null | undefined
): AdaptiveCardOpenUrlAction | null {
  const safeUrl = sanitizeHttpUrl(url);
  if (!safeUrl) {
    return null;
  }
  return {
    type: "Action.OpenUrl",
    title: truncatePlainText(title, 60),
    url: safeUrl,
  };
}

function disclaimerBlock(extra?: string): AdaptiveCardTextBlock {
  return {
    type: "TextBlock",
    text: extra ? `${extra} · ${LEGAL_DISCLAIMER_TEXT}` : LEGAL_DISCLAIMER_TEXT,
    wrap: true,
    size: "small",
    isSubtle: true,
    separator: true,
    spacing: "medium",
  };
}

function wrapTeamsAdaptiveCard(
  body: AdaptiveCardElement[],
  actions: Array<AdaptiveCardOpenUrlAction | null> = []
): TeamsMessagePayload {
  const safeActions = actions.filter(
    (a): a is AdaptiveCardOpenUrlAction => a !== null
  );
  const card: AdaptiveCardV14 = {
    $schema: ADAPTIVE_CARD_SCHEMA_URL,
    type: "AdaptiveCard",
    version: "1.4",
    body,
    ...(safeActions.length > 0 ? { actions: safeActions } : {}),
  };

  // Enforce safe <= 24 KiB payload size under Teams' 28 KiB Adaptive Card cap.
  const MAX_CARD_BYTES = 24_576;
  while (
    Buffer.byteLength(JSON.stringify(card), "utf8") > MAX_CARD_BYTES &&
    card.body.length > 2
  ) {
    card.body.splice(card.body.length - 2, 1);
  }

  return {
    type: "message",
    attachments: [
      {
        contentType: ADAPTIVE_CARD_CONTENT_TYPE,
        contentUrl: null,
        content: card,
      },
    ],
  };
}

function formatEvidenceContainer(
  item: EvidenceItem,
  index: number,
  secrets: ReadonlyArray<string | undefined> = []
): AdaptiveCardContainer {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_at_date] ??
    String(item.effectiveness_at_date);
  const tierLabel =
    QUALITY_TIER_LABELS[item.quality_tier] ?? String(item.quality_tier);
  const safeDocNumber = redactSecrets(item.doc_number, secrets);
  const safeTitle = item.title ? redactSecrets(item.title, secrets) : undefined;
  const docTitle = safeTitle
    ? ` — ${escapeTeamsMarkdown(truncatePlainText(safeTitle, 100))}`
    : "";
  const safeNodeUri = redactSecrets(item.node_uri, secrets);
  const safeBreadcrumb = item.breadcrumb
    ? redactSecrets(item.breadcrumb, secrets)
    : undefined;
  const safeExcerpt = redactSecrets(item.excerpt, secrets);
  const luatUrl = buildLuatAppUrl(safeNodeUri || safeDocNumber);
  const safeOfficial = sanitizeHttpUrl(item.official_url);

  const links = [formatTeamsLink(luatUrl, "Xem trên Luat.app")];
  if (safeOfficial) {
    links.push(formatTeamsLink(safeOfficial, "Nguồn chính thức"));
  }

  const items: AdaptiveCardElement[] = [
    {
      type: "TextBlock",
      text: `**${index + 1}. ${escapeTeamsMarkdown(safeDocNumber)}**${docTitle}`,
      wrap: true,
      weight: "bolder",
    },
    {
      type: "FactSet",
      facts: [
        { title: "Hiệu lực", value: statusLabel },
        { title: "Chuẩn dữ liệu", value: tierLabel },
        { title: "Khoảng hiệu lực", value: formatValidRange(item.valid_range) },
        { title: "Canonical URI", value: safeNodeUri },
        ...(safeBreadcrumb
          ? [{ title: "Vị trí", value: truncatePlainText(safeBreadcrumb, 90) }]
          : []),
      ],
    },
    {
      type: "TextBlock",
      text: `“${escapeTeamsMarkdown(truncatePlainText(safeExcerpt, 240))}”`,
      wrap: true,
    },
    {
      type: "TextBlock",
      text: `🔗 ${links.join(" · ")}`,
      wrap: true,
      size: "small",
    },
  ];

  return {
    type: "Container",
    style: "emphasis",
    separator: true,
    spacing: "medium",
    items,
  };
}

function formatCatalogItemContainer(
  item: BrowseCatalogItem,
  index: number,
  secrets: ReadonlyArray<string | undefined> = []
): AdaptiveCardContainer {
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

  const luatUrl = buildLuatAppUrl(safeDocUri || safeDocNumber);
  const safeOfficial = sanitizeHttpUrl(item.official_url);
  const links = [formatTeamsLink(luatUrl, "Xem trên Luat.app")];
  if (safeOfficial) {
    links.push(formatTeamsLink(safeOfficial, "Nguồn chính thức"));
  }

  const facts: Array<{ title: string; value: string }> = [
    { title: "Hiệu lực", value: statusLabel },
    { title: "Loại văn bản", value: truncatePlainText(safeDocTypeLabel, 64) },
    { title: "Chuẩn dữ liệu", value: tierLabel },
    { title: "Canonical URI", value: truncatePlainText(safeDocUri, 128) },
    ...(safeIssuer
      ? [{ title: "Cơ quan ban hành", value: truncatePlainText(safeIssuer, 80) }]
      : []),
    ...(item.issued_date
      ? [{ title: "Ngày ban hành", value: item.issued_date }]
      : []),
    ...(item.effective_date
      ? [{ title: "Ngày hiệu lực", value: item.effective_date }]
      : []),
    ...(safeDomains
      ? [{ title: "Lĩnh vực", value: truncatePlainText(safeDomains, 80) }]
      : []),
  ];

  const items: AdaptiveCardElement[] = [
    {
      type: "TextBlock",
      text: `**${index + 1}. ${escapeTeamsMarkdown(safeDocNumber)}**${safeTitle ? ` — ${escapeTeamsMarkdown(truncatePlainText(safeTitle, 100))}` : ""}`,
      wrap: true,
      weight: "bolder",
    },
    {
      type: "FactSet",
      facts,
    },
    ...(isVbhn
      ? [
          {
            type: "TextBlock" as const,
            text: "ℹ️ *Văn bản hợp nhất (VBHN): chỉ mang tính tham khảo hợp nhất, không thay thế văn bản gốc/sửa đổi có hiệu lực thi hành.*",
            wrap: true,
            size: "small" as const,
            color: "warning" as const,
          },
        ]
      : []),
    {
      type: "TextBlock",
      text: `🔗 ${links.join(" · ")}`,
      wrap: true,
      size: "small",
    },
  ];

  return {
    type: "Container",
    style: "emphasis",
    separator: true,
    spacing: "medium",
    items,
  };
}

function formatTemplateItemContainer(
  item: TemplateItem,
  index: number,
  apiBaseUrl: string,
  secrets: ReadonlyArray<string | undefined> = []
): AdaptiveCardContainer {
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

  const links: string[] = [];
  const docxUrl = resolveDocxDownloadUrl(item.docx_download_path, apiBaseUrl);
  if (docxUrl) {
    links.push(formatTeamsLink(docxUrl, "⬇️ Tải .docx"));
  }
  const officialDownloadUrl = sanitizeOfficialGovDownloadUrl(item.download_url);
  if (officialDownloadUrl) {
    links.push(formatTeamsLink(officialDownloadUrl, "📥 Biểu mẫu chính thức"));
  }
  const luatTarget =
    item.reader_node_uri ||
    item.legal_basis_doc_uri ||
    item.legal_basis_doc_number ||
    item.title;
  if (luatTarget) {
    links.push(
      formatTeamsLink(
        buildLuatAppUrl(redactSecrets(luatTarget, secrets)),
        "Xem trên Luat.app"
      )
    );
  }

  const facts: Array<{ title: string; value: string }> = [
    { title: "Mã biểu mẫu", value: truncatePlainText(safeId, 128) },
    { title: "Trạng thái", value: statusLabel },
    { title: "Nguồn", value: sourceLabel },
    { title: "Lĩnh vực", value: truncatePlainText(safeDomain, 64) },
    ...(safeLegalBasis
      ? [{ title: "Căn cứ pháp lý", value: truncatePlainText(safeLegalBasis, 80) }]
      : []),
    ...(item.language
      ? [{ title: "Ngôn ngữ", value: truncatePlainText(item.language, 16) }]
      : []),
  ];

  const items: AdaptiveCardElement[] = [
    {
      type: "TextBlock",
      text: `**${index + 1}. ${escapeTeamsMarkdown(truncatePlainText(safeTitle, 110))}**${safeFormCode ? ` (${escapeTeamsMarkdown(truncatePlainText(safeFormCode, 32))})` : ""}`,
      wrap: true,
      weight: "bolder",
    },
    {
      type: "FactSet",
      facts,
    },
    ...(safeSummary
      ? [
          {
            type: "TextBlock" as const,
            text: escapeTeamsMarkdown(truncatePlainText(safeSummary, 200)),
            wrap: true,
          },
        ]
      : []),
    ...(links.length > 0
      ? [
          {
            type: "TextBlock" as const,
            text: `🔗 ${links.join(" · ")}`,
            wrap: true,
            size: "small" as const,
          },
        ]
      : []),
  ];

  return {
    type: "Container",
    style: "emphasis",
    separator: true,
    spacing: "medium",
    items,
  };
}

function renderTemplateDetailCard(
  template: TemplateDetail,
  command: "bieumau" | "hopdong",
  apiBaseUrl: string,
  secrets: ReadonlyArray<string | undefined> = []
): TeamsMessagePayload {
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

  const style: AdaptiveCardContainerStyle =
    template.effectiveness_status === "valid"
      ? "good"
      : template.effectiveness_status === "expired"
        ? "attention"
        : template.effectiveness_status === "amended" ||
            template.effectiveness_status === "not_yet_effective"
          ? "warning"
          : "accent";

  const icon =
    command === "hopdong" || template.source_type === "curated_contract"
      ? "📑"
      : "📄";

  const body: AdaptiveCardElement[] = [
    {
      type: "Container",
      style,
      items: [
        {
          type: "TextBlock",
          text: `${icon} ${escapeTeamsMarkdown(truncatePlainText(safeTitle, 140))}`,
          wrap: true,
          weight: "bolder",
          size: "medium",
        },
      ],
    },
  ];

  const descriptionText = safeSummary
    ? escapeTeamsMarkdown(truncatePlainText(safeSummary, 400))
    : safePreview
      ? escapeTeamsMarkdown(truncatePlainText(safePreview, 400))
      : undefined;
  if (descriptionText) {
    body.push({
      type: "TextBlock",
      text: descriptionText,
      wrap: true,
    });
  }

  const facts: Array<{ title: string; value: string }> = [
    { title: "Mã biểu mẫu", value: truncatePlainText(safeId, 128) },
    { title: "Trạng thái", value: statusLabel },
    { title: "Nguồn", value: sourceLabel },
    { title: "Lĩnh vực", value: truncatePlainText(safeDomain, 64) },
    { title: "Mốc thời gian", value: truncatePlainText(template.as_of_date, 32) },
    ...(safeFormCode
      ? [{ title: "Mã hiệu", value: truncatePlainText(safeFormCode, 64) }]
      : []),
    ...(safeIssuingBody
      ? [
          {
            title: "Cơ quan ban hành",
            value: truncatePlainText(safeIssuingBody, 100),
          },
        ]
      : []),
    ...(template.language
      ? [{ title: "Ngôn ngữ", value: truncatePlainText(template.language, 16) }]
      : []),
  ];
  body.push({ type: "FactSet", facts });

  const legalBasisLines: string[] = [];
  if (
    Array.isArray(template.curated_legal_bases) &&
    template.curated_legal_bases.length > 0
  ) {
    for (const basis of template.curated_legal_bases.slice(0, 5)) {
      const num = redactSecrets(basis.doc_number, secrets);
      const title = redactSecrets(basis.title, secrets);
      const arts = basis.articles
        ? ` (${escapeTeamsMarkdown(redactSecrets(basis.articles, secrets))})`
        : "";
      legalBasisLines.push(
        `• **${escapeTeamsMarkdown(num)}**${arts} — ${escapeTeamsMarkdown(truncatePlainText(title, 80))}`
      );
    }
  } else if (
    Array.isArray(template.legal_bases) &&
    template.legal_bases.length > 0
  ) {
    for (const basis of template.legal_bases.slice(0, 5)) {
      const num = redactSecrets(basis.doc_number, secrets);
      const title = redactSecrets(basis.doc_title, secrets);
      const st =
        TEMPLATE_EFFECTIVENESS_LABELS[basis.effectiveness_status] ??
        String(basis.effectiveness_status);
      legalBasisLines.push(
        `• **${escapeTeamsMarkdown(num)}** (${escapeTeamsMarkdown(st)}) — ${escapeTeamsMarkdown(truncatePlainText(title, 80))}`
      );
    }
  } else if (template.legal_basis_doc_number) {
    legalBasisLines.push(
      `• **${escapeTeamsMarkdown(redactSecrets(template.legal_basis_doc_number, secrets))}**`
    );
  }
  if (legalBasisLines.length > 0) {
    body.push({
      type: "TextBlock",
      text: `📜 **Căn cứ pháp lý:**\n\n${legalBasisLines.join("\n\n")}`,
      wrap: true,
      separator: true,
    });
  }

  if (Array.isArray(template.placeholders) && template.placeholders.length > 0) {
    const shown = template.placeholders
      .slice(0, 12)
      .map(
        (p) =>
          `\`${escapeTeamsCode(truncatePlainText(redactSecrets(p, secrets), 60))}\``
      );
    const overflow =
      template.placeholders.length > 12
        ? ` *(+${template.placeholders.length - 12} trường khác)*`
        : "";
    body.push({
      type: "TextBlock",
      text: `📝 **Trường cần điền (Placeholders):** ${shown.join(", ")}${overflow}`,
      wrap: true,
      separator: true,
    });
  }

  if (
    Array.isArray(template.compliance_notes) &&
    template.compliance_notes.length > 0
  ) {
    const noteLines = template.compliance_notes
      .slice(0, 5)
      .map(
        (n) =>
          `• ${escapeTeamsMarkdown(truncatePlainText(redactSecrets(n, secrets), 180))}`
      );
    body.push({
      type: "TextBlock",
      text: `⚠️ **Lưu ý tuân thủ (Compliance notes):**\n\n${noteLines.join("\n\n")}`,
      wrap: true,
      color: "warning",
      separator: true,
    });
  }

  body.push(disclaimerBlock());

  const docxUrl = resolveDocxDownloadUrl(
    template.docx_download_path,
    apiBaseUrl
  );
  const officialDownloadUrl = sanitizeOfficialGovDownloadUrl(
    template.download_url
  );
  const officialSourceUrl = sanitizeOfficialGovDownloadUrl(template.source_url);
  const luatUrl = buildLuatAppUrl(
    redactSecrets(
      template.reader_node_uri ||
        template.legal_basis_doc_uri ||
        template.legal_basis_doc_number ||
        template.title,
      secrets
    )
  );

  const actions: Array<AdaptiveCardOpenUrlAction | null> = [
    docxUrl ? makeOpenUrlAction("⬇️ Tải hợp đồng .docx", docxUrl) : null,
    officialDownloadUrl
      ? makeOpenUrlAction("📥 Tải biểu mẫu chính thức", officialDownloadUrl)
      : null,
    officialSourceUrl
      ? makeOpenUrlAction("🏛️ Nguồn cổng chính thức", officialSourceUrl)
      : null,
    makeOpenUrlAction("Xem trên Luat.app", luatUrl),
  ];

  return wrapTeamsAdaptiveCard(body, actions);
}

/**
 * Renders a `CommandOutcome` as a Microsoft Teams Adaptive Card v1.4 message payload.
 */
export function renderTeamsCommandCard(
  outcome: CommandOutcome,
  secrets: ReadonlyArray<string | undefined> = [],
  apiBaseUrl: string = DEFAULT_LAW_BASE_URL
): TeamsMessagePayload {
  let payload: TeamsMessagePayload;

  switch (outcome.kind) {
    case "help":
      payload = wrapTeamsAdaptiveCard(
        [
          {
            type: "Container",
            style: "accent",
            items: [
              {
                type: "TextBlock",
                text: "⚖️ Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app)",
                wrap: true,
                weight: "bolder",
                size: "medium",
              },
            ],
          },
          {
            type: "TextBlock",
            text: [
              "**Các lệnh hỗ trợ / Supported commands:**",
              "• `/tra <nội dung>` — Tìm kiếm văn bản & trích dẫn có đối chiếu hiệu lực",
              "• `/danhmuc <từ khóa q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` — Lọc & tìm kiếm danh mục văn bản (`q` tối đa 160 ký tự)",
              "• `/hieuluc <doc_uri_hoặc_số_hiệu> [YYYY-MM-DD]` — Kiểm tra hiệu lực theo Canonical URI (`vn/...`) hoặc số hiệu",
              "• `/xacminh <trích dẫn>` — Xác minh trích dẫn điều khoản, chống suy diễn (hỗ trợ `trích dẫn | nhận định`)",
              "• `/bieumau <từ_khóa_hoặc_mã>` — Tra cứu & xem biểu mẫu pháp lý chính thức",
              "• `/hopdong <từ_khóa_hoặc_curated:slug>` — Tra cứu hợp đồng mẫu chuẩn hóa & tải `.docx`",
              "• `/hs <từ_khóa | mã_HS | mã_HS CIF FTA>` — Tra cứu mã HS Việt Nam, thuế FTA (21 biểu thuế) & ước tính thuế nhập khẩu",
              "• `/thutuc <từ_khóa | mã_TTHC> [YYYY-MM-DD]` — Tra cứu 7.145 TTHC DVCQG (hồ sơ, lệ phí & cảnh báo căn cứ)",
              "• `/help` — Xem hướng dẫn sử dụng",
            ].join("\n\n"),
            wrap: true,
          },
          {
            type: "TextBlock",
            text: [
              "**Ví dụ nhanh:**",
              "• `@LuatBot /tra hóa đơn điện tử khởi tạo từ máy tính tiền`",
              "• `@LuatBot /danhmuc hóa đơn domain:thue loai:nd nam:2020`",
              "• `@LuatBot /hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01`",
              "• `@LuatBot /xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số`",
              "• `@LuatBot /bieumau đăng ký doanh nghiệp` hoặc `@LuatBot /bieumau proc:1.000123-mau-01`",
              "• `@LuatBot /hopdong lao động` hoặc `@LuatBot /hopdong curated:hop-dong-lao-dong`",
              "• `@LuatBot /hs laptop`, `@LuatBot /hs 8471.30.20` hoặc `@LuatBot /hs 84713020 10000 EVFTA`",
              "• `@LuatBot /thutuc đăng ký doanh nghiệp` hoặc `@LuatBot /thutuc 2.002043.H26 2026-06-01`",
            ].join("\n\n"),
            wrap: true,
            separator: true,
          },
          disclaimerBlock(),
        ],
        [
          makeOpenUrlAction("Mở Luat.app", LUAT_APP_URL),
          makeOpenUrlAction("API & MCP Docs", LUAT_API_MCP_URL),
        ]
      );
      break;

    case "guide":
      payload = wrapTeamsAdaptiveCard(
        [
          {
            type: "TextBlock",
            text: "💡 Hướng dẫn tra cứu nhanh",
            wrap: true,
            weight: "bolder",
            size: "medium",
          },
          {
            type: "TextBlock",
            text: "Hãy dùng lệnh `/tra <nội dung>`, `/danhmuc <từ khóa q> [domain:...] [loai:...] [nam:...]`, `/hieuluc <uri_hoặc_số_hiệu> [YYYY-MM-DD]`, `/xacminh <trích dẫn>`, `/bieumau <từ_khóa_hoặc_mã>`, `/hopdong <từ_khóa_hoặc_curated:slug>`, `/hs <từ_khóa | mã_HS>`, hoặc `/thutuc <từ_khóa | mã_TTHC>`. Nhắn `/help` để xem ví dụ.",
            wrap: true,
          },
          disclaimerBlock(),
        ],
        [makeOpenUrlAction("Mở Luat.app", LUAT_APP_URL)]
      );
      break;

    case "usage": {
      const hintByCmd: Record<typeof outcome.command, string> = {
        tra: "**Cách dùng `/tra`:** Nhập từ khóa hoặc câu hỏi pháp lý.\n\nVí dụ: `/tra hóa đơn điện tử khởi tạo từ máy tính tiền`",
        danhmuc:
          "**Cách dùng `/danhmuc`:** Nhập từ khóa `q` (1–160 ký tự) và/hoặc bộ lọc nội tuyến `domain:<slug>`, `loai:<doc_type>`, `nam:<YYYY>`.\n\nVí dụ: `/danhmuc hóa đơn domain:thue loai:nd nam:2020`",
        hieuluc:
          "**Cách dùng `/hieuluc`:** Nhập Canonical URI (`vn/...`) hoặc số hiệu văn bản (có thể kèm ngày `YYYY-MM-DD`).\n\nVí dụ: `/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01`",
        xacminh:
          "**Cách dùng `/xacminh`:** Nhập số hiệu văn bản / điều khoản hoặc ngăn cách bằng dấu `|` để kiểm chứng nhận định.\n\nVí dụ: `/xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số`",
        bieumau:
          "**Cách dùng `/bieumau`:** Nhập từ khóa tìm kiếm hoặc mã biểu mẫu (`proc:...`, `app:...`, `curated:...`).\n\nVí dụ: `/bieumau đăng ký doanh nghiệp` hoặc `/bieumau proc:1.000123-mau-01`",
        hopdong:
          "**Cách dùng `/hopdong`:** Nhập từ khóa hợp đồng hoặc mã `curated:<slug>`.\n\nVí dụ: `/hopdong lao động` hoặc `/hopdong curated:hop-dong-lao-dong`",
        hs: "**Cách dùng `/hs`:** Tra cứu mã HS Việt Nam, thuế suất ưu đãi FTA (21 biểu thuế) & ước tính thuế nhập khẩu.\n\nVí dụ: `/hs laptop`, `/hs 8471.30.20`, `/hs 84713020 10000 EVFTA`, hoặc `/hs calc 84713020 10000 EVFTA USD 25500`",
        thutuc:
          "**Cách dùng `/thutuc`:** Tra cứu 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG (hồ sơ, thời hạn, lệ phí & cảnh báo căn cứ pháp lý).\n\nVí dụ: `/thutuc đăng ký doanh nghiệp`, `/thutuc khai sinh cap:ward toantrinh:true`, hoặc `/thutuc 2.002043.H26 2026-06-01`",
      };
      payload = wrapTeamsAdaptiveCard([
        {
          type: "TextBlock",
          text: `ℹ️ Hướng dẫn lệnh /${outcome.command}`,
          wrap: true,
          weight: "bolder",
          size: "medium",
        },
        {
          type: "TextBlock",
          text: hintByCmd[outcome.command],
          wrap: true,
        },
        outcome.command === "hs"
          ? hsDisclaimerBlock()
          : outcome.command === "thutuc"
            ? procedureDisclaimerBlock()
            : disclaimerBlock(),
      ]);
      break;
    }

    case "invalid_date": {
      const safeDate = redactSecrets(outcome.rawDate, secrets);
      payload = wrapTeamsAdaptiveCard([
        {
          type: "Container",
          style: "warning",
          items: [
            {
              type: "TextBlock",
              text: "⚠️ Ngày tra cứu không hợp lệ",
              wrap: true,
              weight: "bolder",
              color: "warning",
            },
          ],
        },
        {
          type: "TextBlock",
          text: `Giá trị \`${escapeTeamsCode(truncatePlainText(safeDate, 64))}\` không đúng định dạng ngày \`YYYY-MM-DD\` hợp lệ (ví dụ: \`2026-07-01\`).`,
          wrap: true,
        },
        disclaimerBlock(),
      ]);
      break;
    }

    case "invalid_catalog_query": {
      payload = wrapTeamsAdaptiveCard([
        {
          type: "Container",
          style: "warning",
          items: [
            {
              type: "TextBlock",
              text: "⚠️ Từ khóa danh mục quá dài",
              wrap: true,
              weight: "bolder",
              color: "warning",
            },
          ],
        },
        {
          type: "TextBlock",
          text: `Từ khóa \`q\` sau khi cắt khoảng trắng có **${outcome.length}** ký tự, vượt giới hạn tối đa **${outcome.maxLength}** ký tự của \`GET /v1/law/catalog\`. Vui lòng rút gọn từ khóa hoặc tách bộ lọc \`domain:\`, \`loai:\`, \`nam:\`.`,
          wrap: true,
        },
        disclaimerBlock(),
      ]);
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
      payload = wrapTeamsAdaptiveCard([
        {
          type: "Container",
          style: "warning",
          items: [
            {
              type: "TextBlock",
              text: "⚠️ Bộ lọc danh mục không hợp lệ",
              wrap: true,
              weight: "bolder",
              color: "warning",
            },
          ],
        },
        {
          type: "TextBlock",
          text: `Bộ lọc \`${outcome.field}:${escapeTeamsCode(truncatePlainText(safeVal, 64))}\` không hợp lệ.\n\n${filterHint}`,
          wrap: true,
        },
        disclaimerBlock(),
      ]);
      break;
    }

    case "unknown": {
      const safeCmd = truncatePlainText(
        redactSecrets(outcome.rawCommand, secrets),
        120
      );
      payload = wrapTeamsAdaptiveCard([
        {
          type: "Container",
          style: "warning",
          items: [
            {
              type: "TextBlock",
              text: "❓ Lệnh không được hỗ trợ",
              wrap: true,
              weight: "bolder",
            },
          ],
        },
        {
          type: "TextBlock",
          text: `Lệnh \`${escapeTeamsCode(safeCmd)}\` chưa được hỗ trợ. Vui lòng dùng \`/tra\`, \`/danhmuc\`, \`/hieuluc\`, \`/xacminh\`, \`/bieumau\`, \`/hopdong\` hoặc \`/help\`.`,
          wrap: true,
        },
        disclaimerBlock(),
      ]);
      break;
    }

    case "search": {
      const safeQuery = redactSecrets(outcome.query, secrets);
      const { pack } = outcome;
      const confidence = CONFIDENCE_LABELS[pack.confidence] ?? pack.confidence;
      const luatSearchUrl = buildLuatAppUrl(safeQuery);
      const body: AdaptiveCardElement[] = [
        {
          type: "TextBlock",
          text: escapeTeamsMarkdown(
            truncatePlainText(`🔎 Kết quả tra cứu: ${safeQuery}`, 120)
          ),
          wrap: true,
          weight: "bolder",
          size: "medium",
        },
        {
          type: "FactSet",
          facts: [
            { title: "Mốc thời gian", value: pack.query_as_of_date },
            { title: "Độ tin cậy", value: confidence },
          ],
        },
      ];

      if (pack.evidence.length === 0) {
        body.push({
          type: "TextBlock",
          text: `Không tìm thấy điều khoản khớp với truy vấn này. Tra cứu thêm tại ${formatTeamsLink(luatSearchUrl, "luat.app")}.`,
          wrap: true,
        });
      } else {
        for (const [idx, item] of pack.evidence.slice(0, 5).entries()) {
          body.push(formatEvidenceContainer(item, idx, secrets));
        }
      }

      if (pack.warnings.length > 0) {
        body.push({
          type: "TextBlock",
          text: `⚠️ **Cảnh báo:**\n\n${pack.warnings
            .slice(0, 3)
            .map(
              (w) =>
                `• ${escapeTeamsMarkdown(truncatePlainText(redactSecrets(w, secrets), 200))}`
            )
            .join("\n\n")}`,
          wrap: true,
          color: "warning",
        });
      }

      body.push(disclaimerBlock());
      payload = wrapTeamsAdaptiveCard(body, [
        makeOpenUrlAction("Xem thêm trên Luat.app", luatSearchUrl),
      ]);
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

      const body: AdaptiveCardElement[] = [
        {
          type: "Container",
          style: isDegraded ? "warning" : "accent",
          items: [
            {
              type: "TextBlock",
              text: escapeTeamsMarkdown(
                truncatePlainText(`📚 Danh mục văn bản: ${titleSuffix}`, 120)
              ),
              wrap: true,
              weight: "bolder",
              size: "medium",
            },
          ],
        },
      ];

      if (isDegraded) {
        body.push({
          type: "Container",
          style: "warning",
          spacing: "small",
          items: [
            {
              type: "TextBlock",
              text: "⚠️ **Cảnh báo suy giảm dữ liệu (Degraded — `Cache-Control: no-store`):** Hệ thống lọc danh mục đang tạm thời trả về kết quả suy giảm hoặc chưa đầy đủ và **không được lưu đệm**. Vui lòng thử lại sau hoặc đối chiếu trực tiếp trên Luat.app.",
              wrap: true,
              color: "warning",
            },
          ],
        });
      }

      body.push({
        type: "FactSet",
        facts: [
          { title: "Mốc thời gian", value: result.as_of_date },
          {
            title: "Tổng kết quả",
            value: `${result.pagination.total_items} văn bản`,
          },
          ...(filterChips.length > 0
            ? [{ title: "Bộ lọc", value: filterChips.join(" · ") }]
            : []),
        ],
      });

      if (result.items.length === 0) {
        body.push({
          type: "TextBlock",
          text: `Không tìm thấy văn bản phù hợp trong danh mục. Tra cứu thêm tại ${formatTeamsLink(luatCatalogUrl, "luat.app")}.`,
          wrap: true,
        });
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          body.push(formatCatalogItemContainer(item, idx, secrets));
        }
      }

      body.push(disclaimerBlock());
      payload = wrapTeamsAdaptiveCard(body, [
        makeOpenUrlAction("Xem danh mục trên Luat.app", luatCatalogUrl),
      ]);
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
      const style: AdaptiveCardContainerStyle =
        result.effectiveness_status === "effective"
          ? "good"
          : result.effectiveness_status === "expired"
            ? "attention"
            : "warning";

      const body: AdaptiveCardElement[] = [
        {
          type: "Container",
          style,
          items: [
            {
              type: "TextBlock",
              text: "📜 Kiểm tra hiệu lực văn bản",
              wrap: true,
              weight: "bolder",
              size: "medium",
            },
          ],
        },
        ...(safeCitation
          ? [
              {
                type: "TextBlock" as const,
                text: `📎 **Trích dẫn đầu vào:** “${escapeTeamsMarkdown(truncatePlainText(safeCitation, 140))}”`,
                wrap: true,
              },
            ]
          : []),
        {
          type: "FactSet",
          facts: [
            { title: "Canonical URI", value: safeUri },
            { title: "Tại ngày", value: result.as_of_date },
            { title: "Trạng thái", value: statusLabel },
            {
              title: "Khoảng hiệu lực",
              value: formatValidRange(result.valid_range),
            },
          ],
        },
      ];

      if (result.modifying_edges.length > 0) {
        const edgeLines = result.modifying_edges.slice(0, 6).map((edge) => {
          const rel = RELATION_LABELS[edge.relation_type] ?? edge.relation_type;
          const safeSrc = redactSecrets(edge.source_node_uri, secrets);
          return `• **${escapeTeamsMarkdown(rel)}** từ \`${escapeTeamsCode(safeSrc)}\` (hiệu lực ${escapeTeamsMarkdown(edge.effective_from)})`;
        });
        body.push({
          type: "TextBlock",
          text: `🔄 **Văn bản tác động liên quan:**\n\n${edgeLines.join("\n\n")}`,
          wrap: true,
          separator: true,
        });
      }

      if (result.warnings.length > 0) {
        body.push({
          type: "TextBlock",
          text: `⚠️ **Cảnh báo:**\n\n${result.warnings
            .slice(0, 3)
            .map(
              (w) =>
                `• ${escapeTeamsMarkdown(truncatePlainText(redactSecrets(w, secrets), 200))}`
            )
            .join("\n\n")}`,
          wrap: true,
          color: "warning",
        });
      }

      body.push(disclaimerBlock());
      payload = wrapTeamsAdaptiveCard(body, [
        makeOpenUrlAction("Mở văn bản trên Luat.app", luatUrl),
      ]);
      break;
    }

    case "unresolvable_citation": {
      const safeTarget = redactSecrets(outcome.target, secrets);
      payload = wrapTeamsAdaptiveCard(
        [
          {
            type: "Container",
            style: "warning",
            items: [
              {
                type: "TextBlock",
                text: "❓ Chưa xác định được Canonical URI",
                wrap: true,
                weight: "bolder",
              },
            ],
          },
          {
            type: "TextBlock",
            text: `Không xác định được Canonical URI cho “${escapeTeamsMarkdown(truncatePlainText(safeTarget, 140))}”. Vui lòng nhập số hiệu đầy đủ (vd: \`123/2020/NĐ-CP\`) hoặc dùng \`/tra\`.`,
            wrap: true,
          },
          disclaimerBlock(),
        ],
        [
          makeOpenUrlAction(
            "Tra cứu trên Luat.app",
            buildLuatAppUrl(safeTarget)
          ),
        ]
      );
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
      const style: AdaptiveCardContainerStyle =
        result.verdict === "supported"
          ? "good"
          : result.verdict === "contradicted" || result.verdict === "expired"
            ? "attention"
            : "warning";

      const body: AdaptiveCardElement[] = [
        {
          type: "Container",
          style,
          items: [
            {
              type: "TextBlock",
              text: "🛡️ Xác minh trích dẫn pháp lý",
              wrap: true,
              weight: "bolder",
              size: "medium",
            },
          ],
        },
        {
          type: "TextBlock",
          text: `📎 **Đầu vào:** “${escapeTeamsMarkdown(truncatePlainText(safeRawInput, 180))}”\n\n📌 **Kết luận:** **${escapeTeamsMarkdown(verdictLabel)}**`,
          wrap: true,
        },
        {
          type: "FactSet",
          facts: [
            { title: "Văn bản / điều khoản", value: existsLabel },
            {
              title: `Hiệu lực (${result.evidence_pack.query_as_of_date})`,
              value: effectiveLabel,
            },
          ],
        },
      ];

      for (const [idx, item] of result.evidence_pack.evidence
        .slice(0, 3)
        .entries()) {
        body.push(formatEvidenceContainer(item, idx, secrets));
      }

      if (result.evidence_pack.warnings.length > 0) {
        body.push({
          type: "TextBlock",
          text: `⚠️ **Cảnh báo:**\n\n${result.evidence_pack.warnings
            .slice(0, 3)
            .map(
              (w) =>
                `• ${escapeTeamsMarkdown(truncatePlainText(redactSecrets(w, secrets), 200))}`
            )
            .join("\n\n")}`,
          wrap: true,
          color: "warning",
        });
      }

      body.push(disclaimerBlock());
      payload = wrapTeamsAdaptiveCard(
        body,
        result.evidence_pack.evidence.length === 0
          ? [
              makeOpenUrlAction(
                "Tra cứu lại trên Luat.app",
                buildLuatAppUrl(safeRawInput)
              ),
            ]
          : []
      );
      break;
    }

    case "template_list": {
      const safeQuery = redactSecrets(outcome.query, secrets);
      const { result, command } = outcome;
      const luatSearchUrl = buildLuatAppUrl(safeQuery);
      const isContract = command === "hopdong";
      const body: AdaptiveCardElement[] = [
        {
          type: "TextBlock",
          text: escapeTeamsMarkdown(
            truncatePlainText(
              isContract
                ? `📑 Hợp đồng mẫu chuẩn hóa: ${safeQuery}`
                : `📄 Biểu mẫu pháp lý: ${safeQuery}`,
              120
            )
          ),
          wrap: true,
          weight: "bolder",
          size: "medium",
        },
        {
          type: "FactSet",
          facts: [
            { title: "Mốc thời gian", value: result.as_of_date },
            {
              title: "Tổng kết quả",
              value: `${result.pagination.total_items} ${isContract ? "hợp đồng mẫu" : "biểu mẫu"}`,
            },
          ],
        },
      ];

      if (result.items.length === 0) {
        body.push({
          type: "TextBlock",
          text: `${isContract ? "Không tìm thấy hợp đồng mẫu phù hợp" : "Không tìm thấy biểu mẫu phù hợp"}. Tra cứu thêm tại ${formatTeamsLink(luatSearchUrl, "luat.app")}.`,
          wrap: true,
        });
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          body.push(
            formatTemplateItemContainer(item, idx, apiBaseUrl, secrets)
          );
        }
      }

      body.push(disclaimerBlock());
      payload = wrapTeamsAdaptiveCard(body, [
        makeOpenUrlAction("Xem thêm trên Luat.app", luatSearchUrl),
      ]);
      break;
    }

    case "template_detail": {
      payload = renderTemplateDetailCard(
        outcome.template,
        outcome.command,
        apiBaseUrl,
        secrets
      );
      break;
    }

    case "hs_search": {
      const { query, result } = outcome;
      const body: AdaptiveCardElement[] = [
        {
          type: "Container",
          style: "accent",
          items: [
            {
              type: "TextBlock",
              text: `📦 Tra cứu mã HS: “${escapeTeamsMarkdown(truncatePlainText(query, 80))}”`,
              wrap: true,
              weight: "bolder",
              size: "medium",
            },
            {
              type: "TextBlock",
              text: `Tìm thấy **${result.total}** mã HS (hiển thị ${result.items.length})${result.as_of ? ` · Mốc: ${result.as_of}` : ""}`,
              wrap: true,
              isSubtle: true,
              size: "small",
            },
          ],
        },
      ];
      if (result.items.length === 0) {
        body.push({
          type: "TextBlock",
          text: `Không tìm thấy mã HS phù hợp. Tra cứu thêm tại ${LUAT_HS_CODE_URL}.`,
          wrap: true,
        });
      } else {
        for (const [idx, item] of result.items.entries()) {
          body.push(formatHsSummaryContainerTeams(item, idx));
        }
      }
      body.push(hsDisclaimerBlock());
      payload = wrapTeamsAdaptiveCard(body, [
        makeOpenUrlAction("Mở Luat.app/hs-code", buildLuatHsCodeUrl(query)),
      ]);
      break;
    }

    case "hs_detail": {
      const { detail, regime } = outcome;
      const codeDisplay = detail.code_formatted || detail.code;
      const body: AdaptiveCardElement[] = [
        {
          type: "Container",
          style: "accent",
          items: [
            {
              type: "TextBlock",
              text: `📦 Chi tiết mã HS ${codeDisplay}`,
              wrap: true,
              weight: "bolder",
              size: "medium",
            },
            {
              type: "TextBlock",
              text: `Chương ${detail.chapter} · Cấp ${detail.level} số${detail.unit_vi ? ` · ĐVT: ${detail.unit_vi}` : ""}${detail.as_of ? ` · Mốc: ${detail.as_of}` : ""}`,
              wrap: true,
              isSubtle: true,
              size: "small",
            },
          ],
        },
        {
          type: "TextBlock",
          text: [
            `**Mô tả (VI):** ${escapeTeamsMarkdown(truncatePlainText(detail.description_vi, 280))}`,
            ...(detail.description_en
              ? [
                  `**Mô tả (EN):** ${escapeTeamsMarkdown(truncatePlainText(detail.description_en, 220))}`,
                ]
              : []),
          ].join("\n\n"),
          wrap: true,
        },
      ];
      if (detail.best_preferential_rate) {
        const best = detail.best_preferential_rate;
        body.push({
          type: "Container",
          style: "good",
          items: [
            {
              type: "TextBlock",
              text: `⭐ **Ưu đãi FTA tốt nhất:** ${best.regime} — **${formatHsRateText(best.rate_pct, best.rate_text)}**${best.co_form ? ` (C/O ${escapeTeamsMarkdown(best.co_form)})` : ""}`,
              wrap: true,
            },
          ],
        });
      }
      const matchedRates = regime
        ? detail.rates.filter((r) => r.regime === regime)
        : detail.rates.slice(0, 12);
      if (regime && matchedRates.length === 0) {
        body.push({
          type: "TextBlock",
          text: `ℹ️ Không có dữ liệu biểu thuế \`${regime}\` cho mã HS này.`,
          wrap: true,
          separator: true,
        });
        if (detail.rates.length > 0) {
          const shown = detail.rates.slice(0, 12);
          const omitted = detail.rates.length - shown.length;
          body.push({
            type: "TextBlock",
            text: [
              `**Biểu thuế hiện có (${detail.rates.length} biểu thuế):**`,
              ...shown.map(formatHsRateTeamsLine),
              ...(omitted > 0
                ? [`*… và ${omitted} biểu thuế khác — [luat.app/hs-code](${buildLuatHsCodeUrl(detail.code)})*`]
                : []),
            ].join("\n\n"),
            wrap: true,
          });
        }
      } else if (matchedRates.length > 0) {
        const omitted = !regime ? detail.rates.length - matchedRates.length : 0;
        body.push({
          type: "TextBlock",
          text: [
            regime
              ? `**Biểu thuế (${regime}):**`
              : `**Biểu thuế nhập khẩu / FTA (${detail.rates.length} biểu thuế):**`,
            ...matchedRates.map(formatHsRateTeamsLine),
            ...(omitted > 0
              ? [`*… và ${omitted} biểu thuế khác — [luat.app/hs-code](${buildLuatHsCodeUrl(detail.code)})*`]
              : []),
          ].join("\n\n"),
          wrap: true,
          separator: true,
        });
      } else {
        body.push({
          type: "TextBlock",
          text: `ℹ️ Chưa có dữ liệu biểu thuế cho mã HS này.`,
          wrap: true,
          separator: true,
        });
      }
      body.push(hsDisclaimerBlock());

      const actions = [
        makeOpenUrlAction("Mở trên Luat.app/hs-code", buildLuatHsCodeUrl(detail.code)),
      ];
      const safeSourceUrl = sanitizeHsSourceUrl(detail.source_url);
      if (safeSourceUrl) {
        actions.push(makeOpenUrlAction("Nguồn biểu thuế", safeSourceUrl));
      }
      payload = wrapTeamsAdaptiveCard(body, actions);
      break;
    }

    case "hs_calculate": {
      const { result } = outcome;
      const codeDisplay = result.code_formatted || result.hs_code;
      const cifDisplay =
        result.currency === "USD"
          ? `${result.cif_value.toLocaleString("en-US")} USD (= ${formatHsVndAmount(result.cif_value_vnd)} VND)`
          : `${formatHsVndAmount(result.cif_value_vnd)} VND`;
      const facts: Array<{ title: string; value: string }> = [
        {
          title: "Biểu thuế",
          value: `${result.regime}${result.co_form ? ` (C/O ${result.co_form})` : ""}`,
        },
        { title: "Mốc áp dụng", value: result.as_of },
        { title: "Trị giá CIF", value: cifDisplay },
        {
          title: `Thuế nhập khẩu (${formatHsRateText(result.import_duty_rate_pct, result.import_duty_rate_text)})`,
          value: `${formatHsVndAmount(result.import_duty_vnd)} VND`,
        },
        ...(result.sct_rate_pct !== null && result.sct_rate_pct !== undefined
          ? [
              {
                title: `Thuế TTĐB (${result.sct_rate_pct}%)`,
                value: `${formatHsVndAmount(result.sct_vnd)} VND`,
              },
            ]
          : []),
        {
          title: `Thuế GTGT (${formatHsRateText(result.vat_rate_pct, result.vat_rate_text)})`,
          value: `${formatHsVndAmount(result.vat_vnd)} VND`,
        },
        {
          title: "Tổng thuế ước tính",
          value: `${formatHsVndAmount(result.total_tax_vnd)} VND`,
        },
        {
          title: "Tổng chi phí hạ cánh (Landed cost)",
          value: `${formatHsVndAmount(result.landed_cost_vnd)} VND`,
        },
      ];
      const body: AdaptiveCardElement[] = [
        {
          type: "Container",
          style: "accent",
          items: [
            {
              type: "TextBlock",
              text: `🧮 Ước tính thuế nhập khẩu — HS ${codeDisplay}`,
              wrap: true,
              weight: "bolder",
              size: "medium",
            },
            {
              type: "TextBlock",
              text: escapeTeamsMarkdown(truncatePlainText(result.description_vi, 220)),
              wrap: true,
              isSubtle: true,
              size: "small",
            },
          ],
        },
        {
          type: "FactSet",
          facts,
        },
        ...(result.notes
          ? [
              {
                type: "TextBlock" as const,
                text: `**Ghi chú:** ${escapeTeamsMarkdown(truncatePlainText(result.notes, 220))}`,
                wrap: true,
                size: "small" as const,
              },
            ]
          : []),
        hsDisclaimerBlock(),
      ];
      payload = wrapTeamsAdaptiveCard(body, [
        makeOpenUrlAction(
          "Tra cứu tại Luat.app/hs-code",
          buildLuatHsCodeUrl(result.hs_code)
        ),
      ]);
      break;
    }

    case "thutuc_search": {
      const { queryLabel, result } = outcome;
      const body: AdaptiveCardElement[] = [
        {
          type: "Container",
          style: "accent",
          items: [
            {
              type: "TextBlock",
              text: `🏛️ Tra cứu TTHC DVCQG: “${truncatePlainText(queryLabel, 120)}”`,
              wrap: true,
              weight: "bolder",
              size: "medium",
            },
            {
              type: "TextBlock",
              text: `📊 Tìm thấy ${result.pagination.total_items} thủ tục (trang ${result.pagination.page}/${Math.max(1, result.pagination.total_pages)})`,
              wrap: true,
              size: "small",
              isSubtle: true,
            },
          ],
        },
      ];

      if (result.items.length === 0) {
        body.push({
          type: "TextBlock",
          text: "Không tìm thấy thủ tục hành chính phù hợp trên Cổng DVCQG. Thử từ khóa ngắn gọn hơn hoặc tra trực tiếp theo mã TTHC (vd: `/thutuc 2.002043.H26`).",
          wrap: true,
        });
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
          const channels = formatProcedureChannels(item);
          body.push({
            type: "TextBlock",
            text: [
              `**${idx + 1}. ${escapeTeamsMarkdown(truncatePlainText(item.name, 160))}**`,
              `Mã TTHC: \`${item.procedure_code}\` · Cấp: ${escapeTeamsMarkdown(formatProcedureLevels(item))}${channels ? ` · ${escapeTeamsMarkdown(channels)}` : ""}`,
              ...(item.promulgating_agency_name
                ? [`Cơ quan: ${escapeTeamsMarkdown(truncatePlainText(item.promulgating_agency_name, 100))}`]
                : []),
              ...(item.has_drift_alert
                ? [`⚠️ **CẢNH BÁO CĂN CỨ PHÁP LÝ:** Có văn bản căn cứ hết/đổi hiệu lực`]
                : []),
              ...(safeUrl
                ? [`🔗 ${formatTeamsLink(safeUrl, "Xem trên Cổng DVCQG")}`]
                : []),
            ].join("\n\n"),
            wrap: true,
            separator: true,
          });
        }
        if (result.items.length > 5) {
          body.push({
            type: "TextBlock",
            text: `*(+${result.items.length - 5} thủ tục khác trên trang này đã rút gọn — dùng \`page:\` hoặc thu hẹp từ khóa)*`,
            wrap: true,
            size: "small",
            isSubtle: true,
          });
        }
        body.push({
          type: "TextBlock",
          text: "💡 Xem chi tiết hồ sơ, lệ phí & căn cứ: `/thutuc <mã TTHC> [YYYY-MM-DD]`",
          wrap: true,
          size: "small",
          isSubtle: true,
        });
      }
      body.push(procedureDisclaimerBlock());
      payload = wrapTeamsAdaptiveCard(body);
      break;
    }

    case "thutuc_detail": {
      const { detail } = outcome;
      const driftedBases = detail.legal_bases.filter((b) => b.drift_alert);
      const hasDrift = detail.has_drift_alert || driftedBases.length > 0;
      const body: AdaptiveCardElement[] = [];

      if (hasDrift) {
        body.push({
          type: "Container",
          style: "warning",
          items: [
            {
              type: "TextBlock",
              text: `⚠️ CẢNH BÁO CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT — mốc ${detail.as_of_date})`,
              wrap: true,
              weight: "bolder",
              color: "warning",
            },
            {
              type: "TextBlock",
              text: (driftedBases.length > 0
                ? driftedBases
                    .slice(0, 4)
                    .map((b) => `• ${escapeTeamsMarkdown(formatProcedureDriftSummary(b))}`)
                : [
                    `• Thủ tục có căn cứ pháp lý đã thay đổi hoặc hết hiệu lực tại ngày ${detail.as_of_date}.`,
                  ]
              ).join("\n\n"),
              wrap: true,
              size: "small",
            },
          ],
        });
      }

      const channels = formatProcedureChannels(detail);
      body.push({
        type: "Container",
        style: "accent",
        items: [
          {
            type: "TextBlock",
            text: `🏛️ TTHC ${detail.procedure_code}: ${truncatePlainText(detail.name, 180)}`,
            wrap: true,
            weight: "bolder",
            size: "medium",
          },
          {
            type: "TextBlock",
            text: `Cấp: ${formatProcedureLevels(detail)}${channels ? ` · ${channels}` : ""} · Mốc: ${detail.as_of_date}`,
            wrap: true,
            size: "small",
            isSubtle: true,
          },
        ],
      });

      const facts: Array<{ title: string; value: string }> = [
        { title: "Mã TTHC (DVCQG)", value: detail.procedure_code },
        { title: "Slug", value: detail.slug },
        ...(detail.promulgating_agency_name
          ? [{ title: "Cơ quan ban hành", value: truncatePlainText(detail.promulgating_agency_name, 120) }]
          : []),
        ...(detail.executing_agencies
          ? [{ title: "Cơ quan thực hiện", value: truncatePlainText(detail.executing_agencies, 140) }]
          : []),
        {
          title: "Căn cứ pháp lý",
          value: `${detail.linked_legal_basis_count}/${detail.legal_basis_count} VBQPPL (as_of_date: ${detail.as_of_date})`,
        },
      ];
      body.push({ type: "FactSet", facts });

      if (detail.execution_methods.length > 0) {
        body.push({
          type: "TextBlock",
          text: [
            "**⏱️ Cách thức, thời hạn & lệ phí:**",
            ...detail.execution_methods
              .slice(0, 4)
              .map((m) => `• ${escapeTeamsMarkdown(formatProcedureMethodSummary(m))}`),
          ].join("\n\n"),
          wrap: true,
          separator: true,
        });
      }

      const dossierLines: string[] = [];
      for (const execCase of detail.execution_cases.slice(0, 2)) {
        if (execCase.name && detail.execution_cases.length > 1) {
          dossierLines.push(`*${escapeTeamsMarkdown(truncatePlainText(execCase.name, 80))}*`);
        }
        for (const comp of execCase.profile_components.slice(0, 5)) {
          const qtyParts: string[] = [];
          if (typeof comp.original_qty === "number") qtyParts.push(`Bản chính: ${comp.original_qty}`);
          if (typeof comp.copy_qty === "number") qtyParts.push(`Bản sao: ${comp.copy_qty}`);
          const reqBadge = comp.required ? "Bắt buộc" : "Tùy chọn";
          dossierLines.push(
            `• ${escapeTeamsMarkdown(truncatePlainText(comp.name, 120))} (${reqBadge}${qtyParts.length > 0 ? `, ${qtyParts.join(", ")}` : ""})`
          );
        }
      }
      if (dossierLines.length > 0) {
        body.push({
          type: "TextBlock",
          text: ["**📋 Thành phần hồ sơ:**", ...dossierLines].join("\n\n"),
          wrap: true,
          separator: true,
        });
      }

      body.push(procedureDisclaimerBlock());
      const safeUrl = sanitizeDvcqgSourceUrl(detail.source_url);
      payload = wrapTeamsAdaptiveCard(
        body,
        safeUrl ? [makeOpenUrlAction("Mở trên Cổng DVCQG", safeUrl)] : undefined
      );
      break;
    }

    case "error": {
      const safeSummary = redactSecrets(outcome.summaryVi, secrets);
      const safeDetail = redactSecrets(outcome.detailVi, secrets);
      payload = wrapTeamsAdaptiveCard([
        {
          type: "Container",
          style: "attention",
          items: [
            {
              type: "TextBlock",
              text: `⚠️ ${escapeTeamsMarkdown(truncatePlainText(safeSummary, 140))}`,
              wrap: true,
              weight: "bolder",
              color: "attention",
            },
          ],
        },
        {
          type: "TextBlock",
          text: escapeTeamsMarkdown(safeDetail),
          wrap: true,
        },
        disclaimerBlock(),
      ]);
      break;
    }
  }

  return redactPayloadStrings(payload, secrets);
}

/**
 * Formats a verified DOS Legal Watch event into a Microsoft Teams Adaptive Card v1.4 message payload.
 */
export function formatTeamsLegalWatchCard(
  event: WebhookEvent,
  deliveryId: string,
  secrets: ReadonlyArray<string | undefined> = []
): TeamsMessagePayload {
  const meta = WEBHOOK_EVENT_META[event.event_type] ?? {
    title: `🔔 Sự kiện pháp lý: ${event.event_type}`,
    style: "accent" as AdaptiveCardContainerStyle,
    color: "accent" as AdaptiveCardColor,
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

  const facts: Array<{ title: string; value: string }> = [
    { title: "Văn bản", value: docLabel },
    ...(safeDocUri ? [{ title: "Canonical URI", value: safeDocUri }] : []),
    { title: "Lĩnh vực", value: domainsText },
    { title: "Loại sự kiện", value: meta.badge },
    { title: "Hiệu lực từ", value: event.effective_from ?? "Chưa xác định" },
    { title: "Thời điểm ghi nhận", value: event.occurred_at },
  ];

  const body: AdaptiveCardElement[] = [
    {
      type: "Container",
      style: meta.style,
      items: [
        {
          type: "TextBlock",
          text: meta.title,
          wrap: true,
          weight: "bolder",
          size: "medium",
          color: meta.color,
        },
      ],
    },
    {
      type: "FactSet",
      facts,
    },
  ];

  if (event.event_type === "legal.obligation.impacted") {
    const profiles =
      event.affected_entity_profiles.length > 0
        ? redactSecrets(event.affected_entity_profiles.join(", "), secrets)
        : "Không chỉ định";
    body.push({
      type: "TextBlock",
      text: `• **Đối tượng ảnh hưởng:** ${escapeTeamsMarkdown(profiles)}\n\n• **Kiểm chứng Gold:** ${
        event.gold_verified
          ? "Đã kiểm chứng Gold ✅"
          : "Chưa xác nhận Gold ⚠️"
      }`,
      wrap: true,
      separator: true,
    });
  } else if (
    event.event_type === "business.risk.detected" ||
    event.event_type === "business.status.changed"
  ) {
    const statusLine = event.tax_status_code
      ? `\n\n• **Trạng thái thuế:** \`${escapeTeamsCode(event.tax_status_code)}\``
      : "";
    const summaryBlock = event.summary
      ? `\n\n• **Tóm tắt:** ${escapeTeamsMarkdown(truncatePlainText(redactSecrets(event.summary, secrets), 600))}`
      : "";
    body.push({
      type: "TextBlock",
      text: `• **Mã số thuế (MST):** \`${escapeTeamsCode(event.tax_code)}\`${statusLine}${summaryBlock}`,
      wrap: true,
      separator: true,
    });
  } else {
    const isPreliminary =
      event.preliminary !== undefined ? Boolean(event.preliminary) : true;
    const statusText = isPreliminary
      ? "Sơ bộ (chờ rà soát biên tập) ⚠️"
      : "Đã xác nhận ✅";
    const summaryBlock = event.summary
      ? `\n\n• **Tóm tắt:** ${escapeTeamsMarkdown(truncatePlainText(redactSecrets(event.summary, secrets), 600))}`
      : "";
    body.push({
      type: "TextBlock",
      text: `• **Trạng thái kiểm duyệt:** ${statusText}${summaryBlock}`,
      wrap: true,
      separator: true,
    });
  }

  body.push(
    disclaimerBlock(
      `Mã giao nhận: \`${escapeTeamsCode(redactSecrets(deliveryId, secrets))}\``
    )
  );

  return redactPayloadStrings(
    wrapTeamsAdaptiveCard(body, [
      makeOpenUrlAction("Xem chi tiết trên Luat.app", luatUrl),
    ]),
    secrets
  );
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

function hsDisclaimerBlock(): AdaptiveCardTextBlock {
  return {
    type: "TextBlock",
    text: HS_TARIFF_DISCLAIMER_TEXT,
    wrap: true,
    size: "small",
    isSubtle: true,
    separator: true,
  };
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

function formatHsSummaryContainerTeams(
  item: HsCodeSummary,
  index: number
): AdaptiveCardElement {
  const codeDisplay = item.code_formatted || item.code;
  const rateParts: string[] = [];
  if (item.mfn_rate_pct !== undefined || item.mfn_rate_text) {
    rateParts.push(
      `MFN: **${formatHsRateText(item.mfn_rate_pct, item.mfn_rate_text)}**`
    );
  }
  if (item.best_fta_regime) {
    const ftaRate = formatHsRateText(
      item.best_fta_rate_pct,
      item.best_fta_rate_text
    );
    const co = item.best_fta_co_form
      ? ` (C/O ${escapeTeamsMarkdown(item.best_fta_co_form)})`
      : "";
    rateParts.push(`FTA tốt nhất: **${item.best_fta_regime} ${ftaRate}**${co}`);
  }
  const safeSourceUrl = sanitizeHsSourceUrl(item.source_url);
  const linkLine = [
    `[Luat.app/hs-code](${buildLuatHsCodeUrl(item.code)})`,
    ...(safeSourceUrl ? [`[Nguồn biểu thuế](${safeSourceUrl})`] : []),
  ].join(" · ");

  return {
    type: "Container",
    style: "default",
    separator: true,
    items: [
      {
        type: "TextBlock",
        text: `**${index + 1}. ${escapeTeamsMarkdown(codeDisplay)}** (Chương ${item.chapter}) — ${escapeTeamsMarkdown(truncatePlainText(item.description_vi, 160))}`,
        wrap: true,
      },
      ...(rateParts.length > 0
        ? [
            {
              type: "TextBlock" as const,
              text: rateParts.join(" · "),
              wrap: true,
              size: "small" as const,
            },
          ]
        : []),
      {
        type: "TextBlock",
        text: `🔗 ${linkLine}`,
        wrap: true,
        size: "small",
        isSubtle: true,
      },
    ],
  };
}

function formatHsRateTeamsLine(rate: HsTariffRate): string {
  const value = formatHsRateText(rate.rate_pct, rate.rate_text);
  const extras: string[] = [];
  if (rate.co_form) {
    extras.push(`C/O ${escapeTeamsMarkdown(rate.co_form)}`);
  }
  if (rate.effective_year) {
    extras.push(`năm ${rate.effective_year}`);
  }
  const suffix = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  return `• \`${rate.regime}\`: **${value}**${suffix}`;
}
