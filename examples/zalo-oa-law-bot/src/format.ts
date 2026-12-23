import type {
  BrowseCatalogItem,
  BrowseCatalogOutput,
  BusinessRiskNoticeType,
  BusinessRiskOverallStatus,
  CaseLawPrecedentDetail,
  CaseLawPrecedentSummary,
  CaseLawSearchOutput,
  CaseLawStatus,
  CashlessProofRequirement,
  CatalogDocTypeInput,
  CheckBusinessRiskResponse,
  CheckEffectivenessResponse,
  CheckInvoiceVendorRiskResponse,
  CitationVerdict,
  ConfidenceLevel,
  DosLawApiError,
  EffectivenessStatus,
  EvidenceItem,
  EvidencePack,
  HsCodeDetail,
  HsCodeSearchResponse,
  HsCodeSummary,
  HsTariffCalculateResponse,
  HsTariffRate,
  HsTariffRegime,
  InvoiceTemporalVerdict,
  ProcedureDetail,
  ProcedureDriftSeverity,
  ProcedureExecutionMethod,
  ProcedureFee,
  ProcedureLegalBasis,
  ProcedureSearchResponse,
  ProcedureSummary,
  QualityTier,
  RiskEvidenceSignal,
  TemplateDetail,
  TemplateEffectivenessStatus,
  TemplateItem,
  TemplateLanguage,
  TemplateSourceType,
  TemplatesListResponse,
  VerifyCitationResponse,
  WebhookEvent,
} from "@dos.ai/law";

export const ZALO_MAX_MESSAGE_LENGTH = 2000;
export const LUAT_APP_URL = "https://luat.app";
export const LUAT_API_MCP_URL = "https://luat.app/api-mcp";
export const LUAT_HS_CODE_URL = "https://luat.app/hs-code";
export const ANLE_OFFICIAL_URL_PREFIX = "https://anle.toaan.gov.vn/";
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const DEFAULT_TEMPLATE_BASE_URL = "https://api.dos.ai/v1/law";
export const PROCEDURE_CODE_OR_SLUG_RE =
  /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;

export const CURATED_TEMPLATE_ID_RE = /^curated:[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
export const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;

const OFFICIAL_GOV_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn)$/;
const OFFICIAL_CATALOG_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|chinhphu\.vn|vbpl\.vn|quochoi\.vn)$|^(?:chinhphu\.vn|vbpl\.vn|quochoi\.vn)$/;
const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const WHITESPACE_RE = /\s/;
const MAX_OFFICIAL_GOV_URL_LENGTH = 2048;

const TRUNCATION_NOTICE =
  "\n\n… (nội dung đã rút gọn do giới hạn 2000 ký tự của Zalo OA)";

export const LEGAL_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý. ` +
  `Xem đầy đủ tại ${LUAT_APP_URL}`;

export const HS_TARIFF_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Chỉ mang tính tham khảo, không phải tư vấn pháp lý hay tư vấn thuế chuyên nghiệp / Not legal or tax advice. ` +
  `Tra cứu đầy đủ tại ${LUAT_HS_CODE_URL}`;

export const PROCEDURE_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Chỉ mang tính tham khảo thông tin thủ tục hành chính, không phải tư vấn pháp lý hay tư vấn chuyên nghiệp / Not legal or professional advice. ` +
  `Luôn đối chiếu hồ sơ, lệ phí và căn cứ pháp lý mới nhất tại ${DVCQG_SOURCE_URL_PREFIX}`;

export const CASE_LAW_HIERARCHY_DISCLAIMER =
  `⚖️ Thứ bậc nguồn luật: Án lệ TANDTC chỉ có giá trị tham khảo áp dụng tương tự khi pháp luật thành văn chưa quy định trực tiếp, không thay thế văn bản quy phạm pháp luật (Luật, Nghị định, Thông tư). ` +
  `Xem thêm tại ${LUAT_APP_URL}`;

export const CATALOG_DEGRADED_WARNING_BANNER =
  `⚠️ CẢNH BÁO CHẾ ĐỘ SUY GIẢM (DEGRADED): Kết quả danh mục chỉ là dữ liệu một phần / dự phòng (partial/fallback results; Cache-Control: no-store) — không lưu đệm, vui lòng thử lại sau để nhận dữ liệu đầy đủ.`;

export const VBHN_NON_OPERATIVE_NOTICE =
  `📌 Tách bạch Văn bản hợp nhất (VBHN): Văn bản hợp nhất chỉ mang tính tham khảo biên tập, KHÔNG phải văn bản quy phạm pháp luật có hiệu lực độc lập (non-operative). Vui lòng luôn đối chiếu văn bản gốc và văn bản sửa đổi, bổ sung.`;

const VBHN_DOC_NUMBER_RE = /(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i;

const EFFECTIVENESS_LABELS: Record<EffectivenessStatus, string> = {
  effective: "✅ Còn hiệu lực",
  amended: "🟡 Đã sửa đổi / bổ sung",
  expired: "⛔ Hết hiệu lực",
  not_yet_effective: "⏳ Chưa có hiệu lực",
};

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

const WEBHOOK_EVENT_TITLES_VI: Record<WebhookEvent["event_type"], string> = {
  "legal.obligation.impacted": "🚨 Cảnh báo Nghĩa vụ Tuân thủ bị ảnh hưởng",
  "legal.document.published": "📜 Văn bản pháp luật mới ban hành",
  "legal.document.amended": "📝 Văn bản pháp luật được sửa đổi, bổ sung",
  "legal.document.repealed": "⛔ Văn bản pháp luật hết hiệu lực / bãi bỏ",
  "legal.wiki.stale": "⚠️ Trang Legal Wiki cần rà soát cập nhật",
  "business.risk.detected": "🚨 Phát hiện rủi ro pháp lý doanh nghiệp / MST",
  "business.status.changed": "⚠️ Thay đổi tình trạng thuế doanh nghiệp / MST",
};

const CASE_LAW_STATUS_LABELS: Record<CaseLawStatus, string> = {
  active: "✅ Đang có hiệu lực áp dụng (active)",
  superseded: "🟡 Đã bị thay thế (superseded)",
  revoked: "⛔ Đã bị bãi bỏ (revoked)",
};

const BUSINESS_RISK_STATUS_LABELS: Record<BusinessRiskOverallStatus, string> = {
  no_adverse_record: "Chưa ghi nhận cảnh báo bất lợi",
  tax_status_abnormal: "Trạng thái thuế bất thường",
  status_unverified: "Chưa xác minh được trạng thái thuế",
  adverse_bulletin_recorded: "Có thông báo rủi ro bất lợi",
  not_found: "Không tìm thấy MST trong hệ thống",
};

const BUSINESS_RISK_NOTICE_LABELS: Record<BusinessRiskNoticeType, string> = {
  tax_high_risk_invoice: "Rủi ro cao về hóa đơn",
  tax_abandoned_address: "Bỏ địa chỉ kinh doanh",
  tax_status_03_ceased: "Ngừng hoạt động / đóng MST (03)",
  tax_invoice_suspension: "Ngừng sử dụng hóa đơn",
  tax_invoice_suspension_lifted: "Đã khôi phục sử dụng hóa đơn",
  tax_debt_public: "Công khai nợ thuế",
  tax_exit_ban: "Tạm hoãn xuất cảnh",
  bhxh_delinquent: "Chậm đóng BHXH",
  procurement_ban: "Cấm tham gia đấu thầu",
  food_safety_violation: "Vi phạm an toàn thực phẩm",
  securities_sanction: "Xử phạt chứng khoán",
  ecommerce_violation: "Vi phạm thương mại điện tử",
};

const ADVERSE_TAX_INVOICE_NOTICES: ReadonlySet<BusinessRiskNoticeType> =
  new Set([
    "tax_high_risk_invoice",
    "tax_abandoned_address",
    "tax_status_03_ceased",
    "tax_invoice_suspension",
  ]);

const INVOICE_TEMPORAL_VERDICT_LABELS: Record<InvoiceTemporalVerdict, string> =
  {
    no_notice_recorded_verify_directly:
      "Chưa ghi nhận thông báo bất lợi (cần đối chiếu trực tiếp Tổng cục Thuế)",
    issued_before_notice:
      "Hóa đơn lập TRƯỚC ngày có thông báo rủi ro (issued_before_notice)",
    issued_during_adverse_notice_window:
      "Hóa đơn lập TRONG thời gian có thông báo rủi ro thuế",
    seller_status_abnormal_date_unknown:
      "Người bán có trạng thái thuế bất thường, chưa rõ mốc thời điểm",
    seller_status_unverified:
      "Chưa xác minh được trạng thái thuế của người bán",
    seller_not_found: "Không tìm thấy mã số thuế người bán",
    verification_required_unapproved_rule:
      "Cần rà soát thủ công (quy tắc chưa được phê duyệt Gate 4)",
  };

const CASHLESS_PROOF_LABELS: Record<CashlessProofRequirement, string> = {
  mandatory: "Bắt buộc chứng từ thanh toán không dùng tiền mặt",
  conditional_on_same_day_total:
    "Phụ thuộc tổng giá trị hóa đơn mua cùng ngày từ cùng người bán",
  recommended: "Khuyến nghị thanh toán không dùng tiền mặt",
  unknown_amount: "Chưa nhập số tiền hóa đơn để xét ngưỡng thanh toán",
};

const TEMPLATE_EFFECTIVENESS_LABELS: Record<TemplateEffectivenessStatus, string> =
  {
    valid: "✅ Còn hiệu lực",
    amended: "🟡 Đã sửa đổi / bổ sung",
    expired: "⛔ Hết hiệu lực",
    not_yet_effective: "⏳ Chưa có hiệu lực",
    unknown: "❔ Chưa rõ hiệu lực",
  };

const TEMPLATE_SOURCE_TYPE_LABELS: Record<TemplateSourceType, string> = {
  procedure_attachment: "Biểu mẫu TTHC",
  statutory_appendix: "Phụ lục VBQPPL",
  curated_contract: "Hợp đồng mẫu chuẩn hóa",
};

const TEMPLATE_LANGUAGE_LABELS: Record<TemplateLanguage, string> = {
  vi: "Tiếng Việt (vi)",
  "vi-en": "Song ngữ Việt – Anh (vi-en)",
};

/**
 * Validates whether `id` is a curated contract template identifier (`curated:<slug>`, 9..128 chars).
 */
export function isValidCuratedTemplateId(id: string): boolean {
  if (typeof id !== "string" || ASCII_CONTROL_RE.test(id)) {
    return false;
  }
  const trimmed = id.trim();
  return (
    trimmed.length >= 9 &&
    trimmed.length <= 128 &&
    CURATED_TEMPLATE_ID_RE.test(trimmed)
  );
}

/**
 * Validates whether `id` is an official template identifier (`proc:...`, `app:...`, or `curated:...`).
 */
export function isValidTemplateId(id: string): boolean {
  if (typeof id !== "string" || ASCII_CONTROL_RE.test(id)) {
    return false;
  }
  const trimmed = id.trim();
  if (trimmed.startsWith("curated:")) {
    return isValidCuratedTemplateId(trimmed);
  }
  return (
    trimmed.length >= 5 &&
    trimmed.length <= 200 &&
    TEMPLATE_ID_RE.test(trimmed)
  );
}

/**
 * Validates whether `path` strictly matches `/v1/law/templates/curated:<slug>/docx`.
 */
export function isValidDocxDownloadPath(path: string): boolean {
  if (
    typeof path !== "string" ||
    ASCII_CONTROL_RE.test(path) ||
    WHITESPACE_RE.test(path.trim())
  ) {
    return false;
  }
  const trimmed = path.trim();
  if (trimmed.length > 160 || !DOCX_DOWNLOAD_PATH_RE.test(trimmed)) {
    return false;
  }
  const templateId = trimmed.slice("/v1/law/templates/".length, -"/docx".length);
  return isValidCuratedTemplateId(templateId);
}

/**
 * Sanitizes and validates an official Vietnamese government download/source URL.
 * Allows HTTPS-only URLs up to 2048 chars with no ASCII control chars, whitespace,
 * or embedded credentials, default port (empty or 443), and hostname strictly matching
 * `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`.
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
 * Resolves a validated curated `.docx` download path against the pinned API base origin.
 */
export function buildSafeDocxDownloadUrl(
  docxDownloadPath: string | null | undefined,
  pinnedBaseUrl: string = DEFAULT_TEMPLATE_BASE_URL
): string | null {
  if (!docxDownloadPath || !isValidDocxDownloadPath(docxDownloadPath)) {
    return null;
  }
  const trimmedPath = docxDownloadPath.trim();
  let baseParsed: URL;
  try {
    baseParsed = new URL(pinnedBaseUrl.trim());
  } catch {
    return null;
  }
  if (
    (baseParsed.protocol !== "https:" && baseParsed.protocol !== "http:") ||
    baseParsed.username !== "" ||
    baseParsed.password !== ""
  ) {
    return null;
  }

  try {
    const resolved = new URL(trimmedPath, baseParsed.origin);
    if (
      resolved.origin !== baseParsed.origin ||
      resolved.pathname !== trimmedPath ||
      resolved.search !== "" ||
      resolved.hash !== ""
    ) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Verifies that a case-law source URL points strictly to `https://anle.toaan.gov.vn/`.
 */
export function sanitizeAnLeSourceUrl(
  rawUrl: string | null | undefined
): string | null {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) {
    return null;
  }
  try {
    const parsed = new URL(safe);
    if (
      parsed.origin !== "https://anle.toaan.gov.vn" ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Sanitizes external URLs, allowing only `http:` and `https:`.
 */
export function sanitizeHttpUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl) {
    return null;
  }
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Sanitizes an HS tariff source URL (HTTPS-only, non-empty hostname, no credentials,
 * default port, no ASCII control chars or whitespace, length <= 2048).
 */
export function sanitizeHsSourceUrl(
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
    normalized.length > MAX_OFFICIAL_GOV_URL_LENGTH ||
    ASCII_CONTROL_RE.test(normalized) ||
    WHITESPACE_RE.test(normalized)
  ) {
    return null;
  }
  return normalized;
}

/**
 * Builds a verified `https://luat.app/hs-code` link (optionally pre-filled with a code or keyword).
 */
export function buildLuatHsCodeUrl(codeOrQuery?: string): string {
  const cleaned = codeOrQuery?.trim();
  if (!cleaned) {
    return LUAT_HS_CODE_URL;
  }
  return `${LUAT_HS_CODE_URL}?q=${encodeURIComponent(cleaned.slice(0, 120))}`;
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
    return `${LUAT_APP_URL}/${cleaned.slice(0, 256).toLowerCase()}`;
  }
  return `${LUAT_APP_URL}/?q=${encodeURIComponent(cleaned.slice(0, 200))}`;
}

/**
 * Truncates plain text cleanly to `maxLength` characters with an ellipsis.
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
    return normalized.slice(0, maxLength);
  }
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Redacts API keys, Zalo OA secrets/tokens, and bearer credentials from logs and error text.
 */
export function redactSecrets(
  text: string,
  secrets: ReadonlyArray<string | undefined> = []
): string {
  const literals = new Set<string>();
  for (const secret of secrets) {
    if (!secret) continue;
    const trimmed = secret.trim();
    if (trimmed.length >= 4) {
      literals.add(trimmed);
      literals.add(encodeURIComponent(trimmed));
    }
  }
  const sortedLiterals = Array.from(literals).sort(
    (a, b) => b.length - a.length
  );

  let output = text
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/access_token[=:]\s*[^\s"',;&]+/gi, "access_token=[REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/whsec_[A-Za-z0-9_.-]+/g, "whsec_[REDACTED]");

  for (const literal of sortedLiterals) {
    output = output.replaceAll(literal, "[REDACTED]");
  }
  return output;
}

/**
 * Enforces Zalo OA's 2000-character plain-text limit cleanly at line/word boundaries.
 */
export function ensureZaloMaxLength(
  text: string,
  maxLength: number = ZALO_MAX_MESSAGE_LENGTH
): string {
  const normalized = text.trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  const notice =
    maxLength >= TRUNCATION_NOTICE.length + 24 ? TRUNCATION_NOTICE : "…";
  const budget = Math.max(0, maxLength - notice.length);
  if (budget === 0) {
    return normalized.slice(0, maxLength);
  }

  let slice = normalized.slice(0, budget);
  const lastNewline = slice.lastIndexOf("\n");
  if (lastNewline > Math.floor(budget * 0.6)) {
    slice = slice.slice(0, lastNewline);
  } else {
    const lastSpace = slice.lastIndexOf(" ");
    if (lastSpace > Math.floor(budget * 0.7)) {
      slice = slice.slice(0, lastSpace);
    }
  }

  const candidate = `${slice.trimEnd()}${notice}`;
  return candidate.length <= maxLength
    ? candidate
    : candidate.slice(0, maxLength);
}

function assembleWithBudget(
  header: string,
  blocks: string[],
  trailingSections: string[],
  maxLength: number = ZALO_MAX_MESSAGE_LENGTH
): string {
  const footer = trailingSections.filter((s) => s.length > 0).join("\n\n");
  const included: string[] = [];

  for (const block of blocks) {
    const candidate = [
      header,
      ...included,
      block,
      ...(footer ? [footer] : []),
    ].join("\n\n");
    if (candidate.length <= maxLength) {
      included.push(block);
    } else {
      break;
    }
  }

  if (included.length < blocks.length) {
    const omittedCount = blocks.length - included.length;
    const omittedNote = `(+${omittedCount} kết quả khác được rút gọn để vừa tin nhắn Zalo OA)`;
    const withNote = [
      header,
      ...included,
      omittedNote,
      ...(footer ? [footer] : []),
    ].join("\n\n");
    if (withNote.length <= maxLength) {
      return withNote;
    }
  }

  const assembled = [
    header,
    ...included,
    ...(footer ? [footer] : []),
  ].join("\n\n");
  return ensureZaloMaxLength(assembled, maxLength);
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

function formatEvidenceItemText(item: EvidenceItem, index: number): string {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_at_date] ??
    String(item.effectiveness_at_date);
  const tierLabel =
    QUALITY_TIER_LABELS[item.quality_tier] ?? String(item.quality_tier);
  const docTitle = item.title
    ? ` — ${truncatePlainText(item.title, 90)}`
    : "";
  const breadcrumbLine = item.breadcrumb
    ? `\n   📍 ${truncatePlainText(item.breadcrumb, 90)}`
    : "";
  const excerpt = truncatePlainText(item.excerpt, 200);
  const safeOfficialUrl = sanitizeHttpUrl(item.official_url);
  const luatUrl = buildLuatAppUrl(item.node_uri || item.doc_number);

  const linkParts = [`Luat.app: ${luatUrl}`];
  if (safeOfficialUrl) {
    linkParts.push(`Nguồn: ${safeOfficialUrl}`);
  }

  return [
    `${index + 1}. ${item.doc_number}${docTitle}`,
    `   ${statusLabel} · Chuẩn ${tierLabel} · ${formatValidRange(item.valid_range)}`,
    `   URI: ${item.node_uri}${breadcrumbLine}`,
    `   “${excerpt}”`,
    `   🔗 ${linkParts.join(" | ")}`,
  ].join("\n");
}

/**
 * Structural check matching `@dos.ai/law`'s `DosLawApiError` without a runtime import.
 */
export function isDosLawApiError(error: unknown): error is DosLawApiError {
  if (!(error instanceof Error)) {
    return false;
  }
  const candidate = error as Partial<DosLawApiError>;
  return (
    typeof candidate.status === "number" &&
    Number.isInteger(candidate.status) &&
    (error.name === "DosLawApiError" ||
      "body" in candidate ||
      "code" in candidate)
  );
}

/**
 * Formats bilingual `/help` guidance for Zalo OA users.
 */
export function formatHelpMessage(): string {
  return ensureZaloMaxLength(
    [
      `⚖️ Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app)`,
      `Vietnamese Legal Assistant powered by ${LUAT_API_MCP_URL}`,
      [
        `Các lệnh hỗ trợ / Supported commands:`,
        `• /tra <nội dung> — Tra cứu văn bản & trích dẫn có đối chiếu hiệu lực`,
        `• /danhmuc <từ khóa q> [domain:...] [loai:...] [nam:YYYY] — Tìm & lọc danh mục văn bản (≤160 ký tự)`,
        `• /hieuluc <uri_hoặc_số_hiệu> [YYYY-MM-DD] — Kiểm tra hiệu lực theo Canonical URI hoặc số hiệu`,
        `• /xacminh <trích dẫn> — Xác minh trích dẫn điều khoản (hỗ trợ: trích dẫn | nhận định)`,
        `• /anle <từ khóa | slug> — Tra cứu Án lệ TANDTC hoặc xem chi tiết theo slug`,
        `• /mst <mã số thuế> — Kiểm tra rủi ro pháp lý doanh nghiệp / MST (10, 10-3, 12 số)`,
        `• /hoadon <mst> <YYYY-MM-DD> [loại_hđ] [số_tiền] — Kiểm tra rủi ro hóa đơn theo mốc thời điểm`,
        `• /bieumau <từ khóa | proc:... | app:...> — Tra cứu biểu mẫu pháp lý (.gov.vn)`,
        `• /hopdong <từ khóa | curated:slug> — Tra cứu hợp đồng mẫu & tải .docx`,
        `• /hs <từ khóa | mã HS | mã HS CIF FTA> — Tra cứu mã HS, thuế FTA & tính thuế`,
        `• /thutuc <từ khóa | mã TTHC> [YYYY-MM-DD] — Tra cứu TTHC DVCQG (hồ sơ, lệ phí, cảnh báo căn cứ)`,
        `• /help — Xem hướng dẫn sử dụng`,
      ].join("\n"),
      [
        `Ví dụ nhanh:`,
        `• /tra hóa đơn điện tử khởi tạo từ máy tính tiền`,
        `• /danhmuc hóa đơn điện tử domain:thue loai:nd nam:2020`,
        `• /hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01`,
        `• /xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số`,
        `• /anle hợp đồng tín dụng | /anle an-le-so-01-2016-al`,
        `• /mst 0101234567 | /hoadon 0101234567 2026-03-15 vat_einvoice 25000000`,
        `• /bieumau proc:1.001526 | /hopdong curated:hop-dong-lao-dong`,
        `• /hs laptop | /hs 8471.30.20 | /hs 84713020 10000 EVFTA`,
        `• /thutuc đăng ký doanh nghiệp | /thutuc 2.002043.H26 2026-06-01`,
      ].join("\n"),
      LEGAL_DISCLAIMER_TEXT,
    ].join("\n\n")
  );
}

/**
 * Formats `/tra <query>` search output (`EvidencePack`) for Zalo OA plain text.
 */
export function formatSearchResult(query: string, pack: EvidencePack): string {
  const confidenceLabel = CONFIDENCE_LABELS[pack.confidence] ?? pack.confidence;
  const header = [
    `🔎 Kết quả tra cứu: “${truncatePlainText(query, 140)}”`,
    `📅 Mốc thời gian: ${pack.query_as_of_date} · Độ tin cậy: ${confidenceLabel}`,
  ].join("\n");

  const warningBlock =
    pack.warnings.length > 0
      ? `⚠️ Cảnh báo:\n${pack.warnings
          .slice(0, 2)
          .map((w) => `• ${truncatePlainText(w, 180)}`)
          .join("\n")}`
      : "";

  if (pack.evidence.length === 0) {
    const emptyBody = [
      `Không tìm thấy điều khoản khớp với truy vấn này trong kho dữ liệu đã kiểm chứng.`,
      `Bạn có thể thử từ khóa cụ thể hơn hoặc tra cứu tại ${buildLuatAppUrl(query)}`,
    ].join("\n");
    return ensureZaloMaxLength(
      [
        header,
        emptyBody,
        ...(warningBlock ? [warningBlock] : []),
        LEGAL_DISCLAIMER_TEXT,
      ].join("\n\n")
    );
  }

  const itemBlocks = pack.evidence.map((item, idx) =>
    formatEvidenceItemText(item, idx)
  );
  return assembleWithBudget(header, itemBlocks, [
    warningBlock,
    LEGAL_DISCLAIMER_TEXT,
  ]);
}

export interface FormatCatalogQueryContext {
  q?: string;
  domain?: string;
  doc_type?: CatalogDocTypeInput;
  year?: number;
}

/**
 * Identifies whether a catalog entry is an editorial VBHN (Văn bản hợp nhất)
 * consolidated text, which is non-operative and must be separated from operative statutes.
 */
export function isCatalogItemVbhn(item: BrowseCatalogItem): boolean {
  if (item.doc_type === "vbhn") {
    return true;
  }
  const uri =
    typeof item.doc_uri === "string" ? item.doc_uri.trim().toLowerCase() : "";
  if (uri.startsWith("vn/vbhn/")) {
    return true;
  }
  const docNum =
    typeof item.doc_number === "string" ? item.doc_number.trim() : "";
  return docNum.length > 0 && VBHN_DOC_NUMBER_RE.test(docNum);
}

/**
 * Sanitizes an official Vietnamese legal catalog URL (`*.gov.vn`, `chinhphu.vn`,
 * `vbpl.vn`, `quochoi.vn`, HTTPS-only, default port, no credentials or control chars).
 */
export function sanitizeCatalogOfficialUrl(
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

  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.port !== "" && parsed.port !== "443")
  ) {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!OFFICIAL_CATALOG_HOSTNAME_RE.test(hostname)) {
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

function formatCatalogItemText(
  item: BrowseCatalogItem,
  index: number,
  isVbhn: boolean
): string {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    String(item.effectiveness_status);
  const typeLabel = item.doc_type_label || item.doc_type;
  const vbhnBadge = isVbhn
    ? " [VBHN — chỉ tham khảo biên tập, non-operative]"
    : "";
  const titleText = truncatePlainText(item.title, 100);

  const metaParts: string[] = [
    statusLabel,
    truncatePlainText(typeLabel, 40),
  ];
  if (item.issuer) {
    metaParts.push(truncatePlainText(item.issuer, 50));
  }

  const dateParts: string[] = [];
  if (item.issued_date) {
    dateParts.push(`Ban hành: ${item.issued_date}`);
  }
  if (item.effective_date) {
    dateParts.push(`Hiệu lực: ${item.effective_date}`);
  }

  const safeOfficialUrl = sanitizeCatalogOfficialUrl(item.official_url);
  const luatUrl = buildLuatAppUrl(item.doc_uri || item.doc_number);
  const linkParts = [`Luat.app: ${luatUrl}`];
  if (safeOfficialUrl) {
    linkParts.push(`Nguồn: ${safeOfficialUrl}`);
  }

  return [
    `${index + 1}. ${item.doc_number} — ${titleText}${vbhnBadge}`,
    `   ${metaParts.join(" · ")}`,
    `   URI: ${item.doc_uri}${dateParts.length > 0 ? ` · ${dateParts.join(" · ")}` : ""}`,
    `   🔗 ${linkParts.join(" | ")}`,
  ].join("\n");
}

/**
 * Formats `/danhmuc` catalog search output (`BrowseCatalogOutput`) for Zalo OA plain text.
 * Prepends a prominent Vietnamese degraded warning banner (`Cache-Control: no-store`)
 * whenever `result.degraded === true`, separates non-operative VBHN items, and sanitizes official URLs.
 */
export function formatCatalogResult(
  context: FormatCatalogQueryContext,
  result: BrowseCatalogOutput
): string {
  const filterLabels: string[] = [];
  if (context.domain) {
    filterLabels.push(`domain:${context.domain}`);
  }
  if (context.doc_type) {
    filterLabels.push(`loai:${context.doc_type}`);
  }
  if (context.year !== undefined) {
    filterLabels.push(`nam:${context.year}`);
  }

  const titleSuffix = context.q
    ? `: “${truncatePlainText(context.q, 100)}”`
    : filterLabels.length > 0
      ? ` (${filterLabels.join(" · ")})`
      : "";

  const headerLines = [
    `📚 Danh mục Văn bản pháp luật${titleSuffix}`,
    `📊 Tìm thấy ${result.pagination.total_items} văn bản (hiển thị tối đa ${Math.min(result.items.length, 5)} · mốc ${result.as_of_date})`,
    ...(context.q && filterLabels.length > 0
      ? [`🏷️ Bộ lọc: ${filterLabels.join(" · ")}`]
      : []),
  ];

  const header =
    result.degraded === true
      ? [CATALOG_DEGRADED_WARNING_BANNER, headerLines.join("\n")].join("\n\n")
      : headerLines.join("\n");

  if (result.items.length === 0) {
    const emptyBody = [
      `Không tìm thấy văn bản pháp luật nào phù hợp trong danh mục.`,
      `Bạn có thể thử từ khóa ngắn gọn hơn, bỏ bớt bộ lọc hoặc tra cứu tại ${buildLuatAppUrl(context.q)}`,
    ].join("\n");
    return ensureZaloMaxLength(
      [header, emptyBody, LEGAL_DISCLAIMER_TEXT].join("\n\n")
    );
  }

  const displayedItems = result.items.slice(0, 5);
  const operativeItems = displayedItems.filter(
    (item) => !isCatalogItemVbhn(item)
  );
  const vbhnItems = displayedItems.filter((item) => isCatalogItemVbhn(item));

  const blocks: string[] = [];
  operativeItems.forEach((item, idx) => {
    blocks.push(formatCatalogItemText(item, idx, false));
  });

  if (vbhnItems.length > 0) {
    const vbhnHeader = `📎 Văn bản hợp nhất (VBHN — chỉ tham khảo biên tập, KHÔNG có hiệu lực pháp lý độc lập):`;
    vbhnItems.forEach((item, idx) => {
      const formatted = formatCatalogItemText(
        item,
        operativeItems.length + idx,
        true
      );
      blocks.push(idx === 0 ? `${vbhnHeader}\n${formatted}` : formatted);
    });
  }

  return assembleWithBudget(header, blocks, [
    ...(vbhnItems.length > 0 ? [VBHN_NON_OPERATIVE_NOTICE] : []),
    LEGAL_DISCLAIMER_TEXT,
  ]);
}

/**
 * Formats `/hieuluc <doc_uri_or_citation> [date]` output (`CheckEffectivenessResponse`).
 */
export function formatEffectivenessResult(
  result: CheckEffectivenessResponse,
  options?: { resolvedFromCitation?: string; docNumber?: string }
): string {
  const statusLabel =
    EFFECTIVENESS_LABELS[result.effectiveness_status] ??
    String(result.effectiveness_status);
  const luatUrl = buildLuatAppUrl(result.uri || options?.docNumber);

  const lines = [
    `📜 Kiểm tra hiệu lực văn bản`,
    ...(options?.resolvedFromCitation
      ? [
          `📎 Trích dẫn đầu vào: “${truncatePlainText(options.resolvedFromCitation, 120)}”`,
        ]
      : []),
    `🆔 Canonical URI: ${result.uri}`,
    `📅 Tại ngày: ${result.as_of_date}`,
    `📌 Trạng thái: ${statusLabel}`,
    `🗓️ Khoảng hiệu lực: ${formatValidRange(result.valid_range)}`,
  ];

  const blocks: string[] = [];
  if (result.modifying_edges.length > 0) {
    const edgeLines = result.modifying_edges.slice(0, 5).map((edge) => {
      const rel = RELATION_LABELS[edge.relation_type] ?? edge.relation_type;
      return `• ${rel} từ ${edge.source_node_uri} (hiệu lực ${edge.effective_from})`;
    });
    blocks.push(`🔄 Văn bản tác động liên quan:\n${edgeLines.join("\n")}`);
  }

  const warningBlock =
    result.warnings.length > 0
      ? `⚠️ Cảnh báo:\n${result.warnings
          .slice(0, 2)
          .map((w) => `• ${truncatePlainText(w, 180)}`)
          .join("\n")}`
      : "";

  const linksLine = `🔗 Xem văn bản trên Luat.app: ${luatUrl}`;
  return assembleWithBudget(lines.join("\n"), blocks, [
    linksLine,
    warningBlock,
    LEGAL_DISCLAIMER_TEXT,
  ]);
}

/**
 * Formats `/xacminh <citation>` output (`VerifyCitationResponse`).
 */
export function formatVerificationResult(
  rawInput: string,
  result: VerifyCitationResponse
): string {
  const verdictLabel =
    CITATION_VERDICT_LABELS[result.verdict] ?? String(result.verdict);
  const existsLabel = result.citation_exists ? "Có tồn tại" : "Không tìm thấy";
  const effectiveLabel =
    result.effective_on_date === true
      ? "Còn hiệu lực"
      : result.effective_on_date === false
        ? "Không còn hiệu lực"
        : "Chưa xác định";

  const header = [
    `🛡️ Xác minh trích dẫn pháp lý`,
    `📎 Đầu vào: “${truncatePlainText(rawInput, 150)}”`,
    `📌 Kết luận: ${verdictLabel}`,
    `• Văn bản/điều khoản: ${existsLabel} · Hiệu lực (${result.evidence_pack.query_as_of_date}): ${effectiveLabel}`,
  ].join("\n");

  const itemBlocks = result.evidence_pack.evidence
    .slice(0, 2)
    .map((item, idx) => formatEvidenceItemText(item, idx));

  const warningBlock =
    result.evidence_pack.warnings.length > 0
      ? `⚠️ Cảnh báo:\n${result.evidence_pack.warnings
          .slice(0, 2)
          .map((w) => `• ${truncatePlainText(w, 180)}`)
          .join("\n")}`
      : "";

  const fallbackLink =
    itemBlocks.length === 0
      ? `🔗 Tra cứu lại trên Luat.app: ${buildLuatAppUrl(rawInput)}`
      : "";

  return assembleWithBudget(header, itemBlocks, [
    fallbackLink,
    warningBlock,
    LEGAL_DISCLAIMER_TEXT,
  ]);
}

function formatVndAmount(amount: number): string {
  return `${Math.round(amount).toLocaleString("en-US")} VND`;
}

function formatCaseLawSummaryItem(
  item: CaseLawPrecedentSummary,
  index: number
): string {
  const statusLabel =
    CASE_LAW_STATUS_LABELS[item.status] ?? String(item.status);
  const officialUrl =
    sanitizeAnLeSourceUrl(item.source_url) ?? ANLE_OFFICIAL_URL_PREFIX;
  const issueText = truncatePlainText(item.legal_issue, 160);

  return [
    `${index + 1}. Án lệ số ${item.precedent_number} — ${truncatePlainText(item.title, 100)}`,
    `   ${statusLabel} · Slug: ${item.slug}`,
    ...(issueText ? [`   Vấn đề pháp lý: ${issueText}`] : []),
    `   🔗 Nguồn TANDTC: ${officialUrl}`,
  ].join("\n");
}

/**
 * Formats `/anle <query>` search output (`CaseLawSearchOutput`) for Zalo OA plain text.
 */
export function formatCaseLawSearchResult(
  query: string,
  result: CaseLawSearchOutput
): string {
  const header = [
    `⚖️ Tra cứu Án lệ TANDTC: “${truncatePlainText(query, 140)}”`,
    `📊 Tìm thấy ${result.total} án lệ phù hợp (hiển thị tối đa ${Math.min(result.items.length, 5)})`,
  ].join("\n");

  if (result.items.length === 0) {
    return ensureZaloMaxLength(
      [
        header,
        `Không tìm thấy án lệ TANDTC phù hợp với từ khóa này.\nBạn có thể tra cứu thêm tại ${ANLE_OFFICIAL_URL_PREFIX}`,
        CASE_LAW_HIERARCHY_DISCLAIMER,
      ].join("\n\n")
    );
  }

  const blocks = result.items
    .slice(0, 5)
    .map((item, idx) => formatCaseLawSummaryItem(item, idx));
  const detailHint = `💡 Xem chi tiết án lệ bằng lệnh: /anle <slug>`;

  return assembleWithBudget(header, blocks, [
    detailHint,
    CASE_LAW_HIERARCHY_DISCLAIMER,
  ]);
}

/**
 * Formats `/anle <slug>` detail output (`CaseLawPrecedentDetail`) for Zalo OA plain text.
 */
export function formatCaseLawDetailResult(
  detail: CaseLawPrecedentDetail
): string {
  const statusLabel =
    CASE_LAW_STATUS_LABELS[detail.status] ?? String(detail.status);
  const officialUrl =
    sanitizeAnLeSourceUrl(detail.source_url) ?? ANLE_OFFICIAL_URL_PREFIX;

  const headerLines = [
    `⚖️ Án lệ số ${detail.precedent_number}`,
    `📌 ${truncatePlainText(detail.title, 180)}`,
    `• Trạng thái: ${statusLabel}`,
    `• Slug: ${detail.slug} · Lĩnh vực: ${detail.domain_slug}`,
    ...(detail.decision_number
      ? [`• Quyết định công bố: ${truncatePlainText(detail.decision_number, 100)}`]
      : []),
    ...(detail.effective_date
      ? [`• Ngày áp dụng: ${detail.effective_date}`]
      : []),
  ];

  const blocks: string[] = [];
  if (detail.legal_issue) {
    blocks.push(
      `📎 Khái quát nội dung án lệ:\n${truncatePlainText(detail.legal_issue, 300)}`
    );
  }
  if (detail.situation_summary) {
    blocks.push(
      `📄 Tình huống án lệ:\n${truncatePlainText(detail.situation_summary, 300)}`
    );
  }
  if (detail.legal_solution) {
    blocks.push(
      `✅ Giải pháp pháp lý:\n${truncatePlainText(detail.legal_solution, 300)}`
    );
  }
  if (detail.legal_bases.length > 0) {
    const basisLines = detail.legal_bases.slice(0, 3).map((b) => {
      const uriSuffix = b.node_uri
        ? ` (${b.node_uri})`
        : b.doc_uri
          ? ` (${b.doc_uri})`
          : "";
      return `• ${truncatePlainText(b.citation_text, 120)}${uriSuffix}`;
    });
    blocks.push(`📚 Căn cứ pháp luật liên quan:\n${basisLines.join("\n")}`);
  }

  const sourceLine = `🔗 Nguồn chính thức TANDTC: ${officialUrl}`;
  return assembleWithBudget(headerLines.join("\n"), blocks, [
    sourceLine,
    CASE_LAW_HIERARCHY_DISCLAIMER,
  ]);
}

function formatRiskSignalLine(signal: RiskEvidenceSignal): string {
  const noticeLabel =
    BUSINESS_RISK_NOTICE_LABELS[signal.notice_type] ?? signal.notice_type;
  const summary = truncatePlainText(signal.status_summary_verbatim, 140);
  return `• [${noticeLabel}] Số ${signal.notice_number} (${signal.notice_date}, ${truncatePlainText(signal.issuing_authority, 60)}): ${summary}`;
}

/**
 * Formats `/mst <tax_code>` business risk screening output (`CheckBusinessRiskResponse`),
 * failing closed on HIGH/CRITICAL/abnormal/unverified/not_found states.
 */
export function formatBusinessRiskResult(
  result: CheckBusinessRiskResponse
): string {
  const hasCriticalNotice = result.confirmed_signals.some((s) =>
    ADVERSE_TAX_INVOICE_NOTICES.has(s.notice_type)
  );
  const isCritical =
    result.overall_status === "tax_status_abnormal" || hasCriticalNotice;
  const isHigh =
    !isCritical &&
    (result.overall_status !== "no_adverse_record" ||
      result.entity_profile.degraded ||
      result.confirmed_signals.length > 0);

  const actionBanner = isCritical
    ? `🛑 RỦI RO NGHIÊM TRỌNG (CRITICAL) — CHẶN GIAO DỊCH (FAIL-CLOSED / HOLD)`
    : isHigh
      ? `🚨 RỦI RO CAO (HIGH) — CHẶN / CẦN RÀ SOÁT TRƯỚC KHI GIAO DỊCH (FAIL-CLOSED / HOLD)`
      : `✅ ĐẠT (PASS) — Chưa ghi nhận cảnh báo rủi ro bất lợi`;

  const overallLabel =
    BUSINESS_RISK_STATUS_LABELS[result.overall_status] ??
    String(result.overall_status);
  const profile = result.entity_profile;
  const taxStatusLine = profile.tax_status_verbatim
    ? `${profile.tax_status_code} — ${truncatePlainText(profile.tax_status_verbatim, 90)}`
    : profile.tax_status_code;

  const headerLines = [
    `🏢 Kiểm tra rủi ro doanh nghiệp / MST: ${result.tax_code}`,
    actionBanner,
    `• Kết luận tổng quát: ${overallLabel}`,
    `• Tên đơn vị: ${profile.official_name ? truncatePlainText(profile.official_name, 120) : "Chưa có thông tin"}`,
    `• Trạng thái thuế: ${taxStatusLine}`,
    ...(profile.tax_department
      ? [`• Cơ quan thuế: ${truncatePlainText(profile.tax_department, 100)}`]
      : []),
    ...(profile.degraded
      ? [`• ⚠️ Dữ liệu tra cứu đang ở trạng thái suy giảm (degraded) — áp dụng nguyên tắc fail-closed.`]
      : []),
  ];

  const blocks: string[] = [];
  if (result.confirmed_signals.length > 0) {
    const signalLines = result.confirmed_signals
      .slice(0, 3)
      .map(formatRiskSignalLine);
    blocks.push(`🚨 Cảnh báo đã xác nhận:\n${signalLines.join("\n")}`);
  }
  if (result.upcoming_notices && result.upcoming_notices.length > 0) {
    const upcomingLines = result.upcoming_notices
      .slice(0, 2)
      .map(formatRiskSignalLine);
    blocks.push(`⏳ Thông báo sắp có hiệu lực:\n${upcomingLines.join("\n")}`);
  }

  const gdtUrl = sanitizeHttpUrl(result.official_deep_links.gdt_taxpayer_lookup);
  const linkLine = gdtUrl ? `🔗 Tra cứu chính thức Tổng cục Thuế: ${gdtUrl}` : "";
  const coverageLine =
    result.coverage_disclaimers.length > 0
      ? `ℹ️ ${truncatePlainText(result.coverage_disclaimers[0]!, 200)}`
      : "";

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linkLine,
    coverageLine,
    LEGAL_DISCLAIMER_TEXT,
  ]);
}

/**
 * Formats `/hoadon <mst> <YYYY-MM-DD> [loại_hđ] [số_tiền]` output (`CheckInvoiceVendorRiskResponse`),
 * preserving point-in-time `issued_before_notice` and formatting clear `CHẶN THANH TOÁN (HOLD)` vs `ĐẠT (PASS)`.
 */
export function formatInvoiceVendorRiskResult(
  result: CheckInvoiceVendorRiskResponse
): string {
  const verdict = result.temporal_verdict;
  const isPass =
    verdict === "no_notice_recorded_verify_directly" ||
    verdict === "issued_before_notice";

  const decisionBanner =
    verdict === "issued_before_notice"
      ? `✅ ĐẠT (PASS) — Hóa đơn lập trước ngày thông báo rủi ro (issued_before_notice)`
      : isPass
        ? `✅ ĐẠT (PASS) — Chưa ghi nhận thông báo rủi ro tại ngày lập hóa đơn`
        : `🛑 CHẶN THANH TOÁN (HOLD) — Rủi ro hóa đơn / người bán (FAIL-CLOSED)`;

  const verdictLabel =
    INVOICE_TEMPORAL_VERDICT_LABELS[verdict] ?? String(verdict);
  const profile = result.business_risk_summary.entity_profile;

  const headerLines = [
    `🧾 Kiểm tra rủi ro hóa đơn & người bán`,
    decisionBanner,
    `• MST người bán: ${result.tax_code}${profile.official_name ? ` — ${truncatePlainText(profile.official_name, 100)}` : ""}`,
    `• Ngày lập hóa đơn: ${result.invoice_date}`,
    `• Đánh giá thời điểm: ${verdictLabel}`,
    `• Trạng thái thuế hiện tại: ${profile.tax_status_code}${profile.tax_status_verbatim ? ` (${truncatePlainText(profile.tax_status_verbatim, 80)})` : ""}`,
    ...(result.earliest_subsequent_adverse_notice_date
      ? [
          `• Ngày thông báo bất lợi sớm nhất sau đó: ${result.earliest_subsequent_adverse_notice_date}`,
        ]
      : []),
  ];

  const blocks: string[] = [];

  if (result.applicable_regime) {
    const regime = result.applicable_regime;
    if (regime.gate4_approved) {
      const proofLabel =
        CASHLESS_PROOF_LABELS[regime.cashless_proof_required] ??
        String(regime.cashless_proof_required);
      blocks.push(
        [
          `📋 Chế độ hóa đơn áp dụng: ${truncatePlainText(regime.regime_label, 100)}`,
          `• Ngưỡng không dùng tiền mặt: ${formatVndAmount(regime.cashless_threshold_vnd)}`,
          `• Chứng từ thanh toán: ${proofLabel}`,
        ].join("\n")
      );
    } else {
      blocks.push(
        `📋 Chế độ hóa đơn áp dụng: ${truncatePlainText(regime.regime_label, 100)} (chưa phê duyệt Gate 4 — cần kiểm tra thủ công)`
      );
    }
  }

  if (result.triggering_notices.length > 0) {
    const triggerLines = result.triggering_notices
      .slice(0, 3)
      .map(formatRiskSignalLine);
    blocks.push(`🚨 Thông báo kích hoạt cảnh báo:\n${triggerLines.join("\n")}`);
  }

  if (result.explanatory_dossier_checklist.length > 0) {
    const checklistLines = result.explanatory_dossier_checklist
      .slice(0, 3)
      .map(
        (item) =>
          `• [${item.required_level}] ${truncatePlainText(item.title_vi, 120)}`
      );
    blocks.push(`🗂️ Hồ sơ giải trình cần chuẩn bị:\n${checklistLines.join("\n")}`);
  }

  if (result.statutory_citations.length > 0) {
    const citLines = result.statutory_citations
      .slice(0, 2)
      .map(
        (c) =>
          `• ${c.doc_number}: ${truncatePlainText(c.heading, 100)} (${c.node_uri})`
      );
    blocks.push(`📜 Căn cứ pháp lý:\n${citLines.join("\n")}`);
  }

  const warningBlock =
    result.warnings.length > 0
      ? `⚠️ Cảnh báo:\n${result.warnings
          .slice(0, 2)
          .map((w) => `• ${truncatePlainText(w, 180)}`)
          .join("\n")}`
      : "";

  const gdtInvoiceUrl = sanitizeHttpUrl(
    result.business_risk_summary.official_deep_links.gdt_invoice_risk_lookup
  );
  const linkLine = gdtInvoiceUrl
    ? `🔗 Đối chiếu hóa đơn Tổng cục Thuế: ${gdtInvoiceUrl}`
    : "";

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linkLine,
    warningBlock,
    LEGAL_DISCLAIMER_TEXT,
  ]);
}

/**
 * Wraps API/network errors with an explicit fail-closed HOLD banner for `/mst` and `/hoadon`.
 */
export function formatFailClosedRiskErrorVi(
  command: "mst" | "hoadon",
  error: unknown,
  secrets: ReadonlyArray<string | undefined> = []
): string {
  const banner =
    command === "hoadon"
      ? `🛑 CHẶN THANH TOÁN (HOLD — FAIL-CLOSED): Không thể xác minh rủi ro hóa đơn do lỗi kết nối/API. Không duyệt thanh toán cho đến khi kiểm tra lại thành công.`
      : `🛑 CHẶN GIAO DỊCH (HOLD — FAIL-CLOSED): Không thể xác minh rủi ro MST do lỗi kết nối/API. Không tiếp tục giao dịch cho đến khi kiểm tra lại thành công.`;
  const baseError = formatLawApiErrorVi(error, secrets);
  return ensureZaloMaxLength(`${banner}\n\n${baseError}`);
}

function formatTemplateListItem(
  item: TemplateItem,
  index: number,
  pinnedBaseUrl?: string
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    String(item.effectiveness_status);
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[item.source_type] ?? String(item.source_type);
  const codePrefix = item.form_code
    ? `[${truncatePlainText(item.form_code, 40)}] `
    : "";
  const lines = [
    `${index + 1}. ${codePrefix}${truncatePlainText(item.title, 100)}`,
    `   ${statusLabel} · ${sourceLabel} · ID: ${item.id}`,
  ];

  const metaParts: string[] = [];
  if (item.issuing_body) {
    metaParts.push(`Cơ quan: ${truncatePlainText(item.issuing_body, 70)}`);
  }
  if (item.legal_basis_doc_number || item.legal_basis_doc_uri) {
    metaParts.push(
      `Căn cứ: ${truncatePlainText(
        item.legal_basis_doc_number ?? item.legal_basis_doc_uri ?? "",
        70
      )}`
    );
  }
  if (metaParts.length > 0) {
    lines.push(`   🏛️ ${metaParts.join(" · ")}`);
  }

  const safeGovUrl = sanitizeOfficialGovDownloadUrl(item.download_url);
  if (safeGovUrl) {
    lines.push(`   📥 Tải mẫu (.gov.vn): ${safeGovUrl}`);
  } else {
    const safeDocxUrl = buildSafeDocxDownloadUrl(
      item.docx_download_path,
      pinnedBaseUrl
    );
    if (safeDocxUrl) {
      lines.push(`   📥 Tải .docx: ${safeDocxUrl}`);
    }
  }

  return lines.join("\n");
}

/**
 * Formats `/bieumau <query>` search output (`TemplatesListResponse`) for Zalo OA plain text.
 */
export function formatTemplateSearchResult(
  query: string,
  result: TemplatesListResponse,
  options?: { pinnedBaseUrl?: string }
): string {
  const header = [
    `📋 Tra cứu Biểu mẫu pháp lý: “${truncatePlainText(query, 140)}”`,
    `📊 Tìm thấy ${result.pagination.total_items} biểu mẫu (hiển thị tối đa ${Math.min(result.items.length, 5)} · mốc ${result.as_of_date})`,
  ].join("\n");

  if (result.items.length === 0) {
    return ensureZaloMaxLength(
      [
        header,
        `Không tìm thấy biểu mẫu pháp lý phù hợp với từ khóa này.\nBạn có thể thử từ khóa khác hoặc tra cứu tại ${buildLuatAppUrl(query)}`,
        LEGAL_DISCLAIMER_TEXT,
      ].join("\n\n")
    );
  }

  const blocks = result.items
    .slice(0, 5)
    .map((item, idx) =>
      formatTemplateListItem(item, idx, options?.pinnedBaseUrl)
    );
  const detailHint = `💡 Xem chi tiết biểu mẫu bằng lệnh: /bieumau <id> (vd: proc:..., app:...)`;

  return assembleWithBudget(header, blocks, [detailHint, LEGAL_DISCLAIMER_TEXT]);
}

/**
 * Formats `/bieumau <proc:...|app:...|curated:...>` detail output (`TemplateDetail`).
 */
export function formatTemplateDetailResult(
  detail: TemplateDetail,
  options?: { pinnedBaseUrl?: string }
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[detail.effectiveness_status] ??
    String(detail.effectiveness_status);
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[detail.source_type] ??
    String(detail.source_type);
  const codePrefix = detail.form_code
    ? `[${truncatePlainText(detail.form_code, 40)}] `
    : "";

  const headerLines = [
    `📋 Chi tiết Biểu mẫu pháp lý`,
    `📌 ${codePrefix}${truncatePlainText(detail.title, 160)}`,
    `• Mã biểu mẫu (ID): ${detail.id}`,
    `• Trạng thái hiệu lực: ${statusLabel} (mốc ${detail.as_of_date})`,
    `• Phân loại: ${sourceLabel}${detail.domain ? ` · Lĩnh vực: ${truncatePlainText(detail.domain, 60)}` : ""}`,
    ...(detail.form_code
      ? [`• Ký hiệu mẫu: ${truncatePlainText(detail.form_code, 60)}`]
      : []),
    ...(detail.issuing_body
      ? [`• Cơ quan ban hành: ${truncatePlainText(detail.issuing_body, 100)}`]
      : []),
    ...(detail.legal_basis_doc_number || detail.legal_basis_doc_uri
      ? [
          `• Văn bản căn cứ: ${truncatePlainText(
            detail.legal_basis_doc_number ?? detail.legal_basis_doc_uri ?? "",
            100
          )}`,
        ]
      : []),
    ...(detail.procedure_code || detail.procedure_name
      ? [
          `• Thủ tục hành chính: ${truncatePlainText(
            [detail.procedure_code, detail.procedure_name]
              .filter(Boolean)
              .join(" — "),
            120
          )}`,
        ]
      : []),
    ...(detail.file_type
      ? [`• Định dạng tệp: ${detail.file_type.toUpperCase()}`]
      : []),
  ];

  const blocks: string[] = [];
  if (detail.legal_bases.length > 0) {
    const basisLines = detail.legal_bases.slice(0, 3).map((b) => {
      const bStatus =
        TEMPLATE_EFFECTIVENESS_LABELS[b.effectiveness_status] ??
        String(b.effectiveness_status);
      return `• ${truncatePlainText(b.doc_number, 50)} — ${truncatePlainText(b.doc_title, 90)} (${bStatus})`;
    });
    blocks.push(`📚 Căn cứ pháp lý:\n${basisLines.join("\n")}`);
  }
  if (detail.preview_text) {
    blocks.push(
      `📄 Trích yếu nội dung:\n${truncatePlainText(detail.preview_text, 280)}`
    );
  }

  const linkLines: string[] = [];
  const safeDownloadUrl = sanitizeOfficialGovDownloadUrl(detail.download_url);
  if (safeDownloadUrl) {
    linkLines.push(`📥 Tải biểu mẫu chính thức: ${safeDownloadUrl}`);
  }
  const safeSourceUrl = sanitizeOfficialGovDownloadUrl(detail.source_url);
  if (safeSourceUrl && safeSourceUrl !== safeDownloadUrl) {
    linkLines.push(`🔗 Nguồn chính thức: ${safeSourceUrl}`);
  }
  const safeDocxUrl = buildSafeDocxDownloadUrl(
    detail.docx_download_path,
    options?.pinnedBaseUrl
  );
  if (safeDocxUrl) {
    linkLines.push(`📥 Tải tệp .docx: ${safeDocxUrl}`);
  }

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linkLines.join("\n"),
    LEGAL_DISCLAIMER_TEXT,
  ]);
}

function formatContractListItem(
  item: TemplateItem,
  index: number,
  pinnedBaseUrl?: string
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    String(item.effectiveness_status);
  const langLabel = item.language
    ? (TEMPLATE_LANGUAGE_LABELS[item.language] ?? item.language)
    : "Tiếng Việt (vi)";
  const categoryLabel = item.category ?? item.domain;

  const lines = [
    `${index + 1}. ${truncatePlainText(item.title, 100)}`,
    `   ${statusLabel} · ID: ${item.id}`,
    `   📂 Nhóm: ${truncatePlainText(categoryLabel, 60)} · Ngôn ngữ: ${langLabel}`,
  ];
  if (item.summary) {
    lines.push(`   ${truncatePlainText(item.summary, 140)}`);
  }
  const safeDocxUrl = buildSafeDocxDownloadUrl(
    item.docx_download_path,
    pinnedBaseUrl
  );
  if (safeDocxUrl) {
    lines.push(`   📥 Tải .docx: ${safeDocxUrl}`);
  }
  return lines.join("\n");
}

/**
 * Formats `/hopdong <query>` curated contract search output (`TemplatesListResponse`).
 */
export function formatContractSearchResult(
  query: string,
  result: TemplatesListResponse,
  options?: { pinnedBaseUrl?: string }
): string {
  const header = [
    `📝 Tra cứu Hợp đồng mẫu chuẩn hóa: “${truncatePlainText(query, 140)}”`,
    `📊 Tìm thấy ${result.pagination.total_items} mẫu hợp đồng (hiển thị tối đa ${Math.min(result.items.length, 5)} · mốc ${result.as_of_date})`,
  ].join("\n");

  if (result.items.length === 0) {
    return ensureZaloMaxLength(
      [
        header,
        `Không tìm thấy mẫu hợp đồng chuẩn hóa phù hợp với từ khóa này.\nBạn có thể thử từ khóa khác hoặc tra cứu tại ${buildLuatAppUrl(query)}`,
        LEGAL_DISCLAIMER_TEXT,
      ].join("\n\n")
    );
  }

  const blocks = result.items
    .slice(0, 5)
    .map((item, idx) =>
      formatContractListItem(item, idx, options?.pinnedBaseUrl)
    );
  const detailHint = `💡 Xem chi tiết, trường cần điền & lưu ý tuân thủ: /hopdong <curated:slug>`;

  return assembleWithBudget(header, blocks, [detailHint, LEGAL_DISCLAIMER_TEXT]);
}

/**
 * Formats `/hopdong <curated:slug>` detail output (`TemplateDetail`).
 */
export function formatContractDetailResult(
  detail: TemplateDetail,
  options?: { pinnedBaseUrl?: string }
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[detail.effectiveness_status] ??
    String(detail.effectiveness_status);
  const langLabel = detail.language
    ? (TEMPLATE_LANGUAGE_LABELS[detail.language] ?? detail.language)
    : "Tiếng Việt (vi)";
  const categoryLabel = detail.category ?? detail.domain;

  const headerLines = [
    `📝 Chi tiết Hợp đồng mẫu chuẩn hóa`,
    `📌 ${truncatePlainText(detail.title, 160)}`,
    `• Mã mẫu (ID): ${detail.id}`,
    `• Trạng thái hiệu lực: ${statusLabel} (mốc ${detail.as_of_date})`,
    `• Nhóm hợp đồng: ${truncatePlainText(categoryLabel, 80)} · Ngôn ngữ: ${langLabel}`,
  ];

  const blocks: string[] = [];
  if (detail.summary) {
    blocks.push(`📄 Tóm tắt:\n${truncatePlainText(detail.summary, 240)}`);
  }
  if (detail.placeholders && detail.placeholders.length > 0) {
    const shown = detail.placeholders
      .slice(0, 8)
      .map((p) => truncatePlainText(p, 40));
    const remaining = detail.placeholders.length - shown.length;
    const suffix = remaining > 0 ? ` (+${remaining} trường khác)` : "";
    blocks.push(
      `✏️ Trường cần điền (${detail.placeholders.length}): ${shown.join(", ")}${suffix}`
    );
  }
  if (detail.compliance_notes && detail.compliance_notes.length > 0) {
    const noteLines = detail.compliance_notes
      .slice(0, 3)
      .map((n) => `• ${truncatePlainText(n, 160)}`);
    blocks.push(`⚠️ Lưu ý tuân thủ:\n${noteLines.join("\n")}`);
  }
  if (detail.curated_legal_bases && detail.curated_legal_bases.length > 0) {
    const basisLines = detail.curated_legal_bases.slice(0, 3).map((b) => {
      const articles = b.articles ? ` (${truncatePlainText(b.articles, 50)})` : "";
      return `• ${truncatePlainText(b.doc_number, 50)} — ${truncatePlainText(b.title, 90)}${articles}`;
    });
    blocks.push(`📚 Căn cứ pháp lý:\n${basisLines.join("\n")}`);
  } else if (detail.legal_bases.length > 0) {
    const basisLines = detail.legal_bases
      .slice(0, 3)
      .map(
        (b) =>
          `• ${truncatePlainText(b.doc_number, 50)} — ${truncatePlainText(b.doc_title, 90)}`
      );
    blocks.push(`📚 Căn cứ pháp lý:\n${basisLines.join("\n")}`);
  }

  const linkLines: string[] = [];
  const safeDocxUrl = buildSafeDocxDownloadUrl(
    detail.docx_download_path,
    options?.pinnedBaseUrl
  );
  if (safeDocxUrl) {
    linkLines.push(`📥 Tải tệp .docx: ${safeDocxUrl}`);
  }
  const safeSourceUrl = sanitizeOfficialGovDownloadUrl(detail.source_url);
  if (safeSourceUrl) {
    linkLines.push(`🔗 Nguồn tham chiếu: ${safeSourceUrl}`);
  }

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linkLines.join("\n"),
    LEGAL_DISCLAIMER_TEXT,
  ]);
}

/**
 * Formats a verified DOS Legal Watch webhook event as a Vietnamese Zalo OA alert.
 */
export function formatLegalWatchAlert(
  event: WebhookEvent,
  deliveryId: string
): string {
  const title =
    WEBHOOK_EVENT_TITLES_VI[event.event_type] ??
    `🔔 Sự kiện pháp lý: ${event.event_type}`;
  const docLabel =
    event.doc_number ?? event.doc_uri ?? "Chưa gắn số hiệu cụ thể";
  const docSuffix =
    event.doc_uri && event.doc_number ? ` (${event.doc_uri})` : "";
  const domainsText =
    Array.isArray(event.domains) && event.domains.length > 0
      ? event.domains.join(", ")
      : "Không rõ";
  const luatUrl = buildLuatAppUrl(event.doc_uri ?? event.doc_number);

  const lines = [
    title,
    `• Văn bản: ${docLabel}${docSuffix}`,
    `• Lĩnh vực: ${domainsText}`,
  ];

  if (event.effective_from) {
    lines.push(`• Hiệu lực áp dụng từ: ${event.effective_from}`);
  }

  if (event.event_type === "legal.obligation.impacted") {
    const profiles =
      event.affected_entity_profiles.length > 0
        ? event.affected_entity_profiles.join(", ")
        : "Không chỉ định";
    lines.push(`• Đối tượng ảnh hưởng: ${profiles}`);
    lines.push(
      `• Kiểm chứng Gold: ${
        event.gold_verified
          ? "Đã kiểm chứng Gold ✅"
          : "Chưa xác nhận Gold ⚠️"
      }`
    );
  } else if (
    event.event_type === "business.risk.detected" ||
    event.event_type === "business.status.changed"
  ) {
    lines.push(`• Mã số thuế (MST): ${event.tax_code}`);
    if (event.tax_status_code) {
      lines.push(`• Trạng thái thuế: ${event.tax_status_code}`);
    }
    if (event.summary) {
      lines.push(`• Tóm tắt: ${truncatePlainText(event.summary, 450)}`);
    }
  } else {
    const isPreliminary =
      event.preliminary !== undefined ? Boolean(event.preliminary) : true;
    lines.push(
      `• Trạng thái kiểm duyệt: ${
        isPreliminary ? "Sơ bộ (chờ rà soát biên tập) ⚠️" : "Đã xác nhận ✅"
      }`
    );
    if (event.summary) {
      lines.push(`• Tóm tắt: ${truncatePlainText(event.summary, 450)}`);
    }
  }

  lines.push(`• Tham chiếu: ${luatUrl}`);
  lines.push(`• Mã giao nhận: ${deliveryId} (${event.occurred_at})`);

  return ensureZaloMaxLength([lines.join("\n"), LEGAL_DISCLAIMER_TEXT].join("\n\n"));
}

/**
 * Formats API, rate-limit, quota, AI_DISABLED, and network errors into safe Vietnamese text.
 */
export function formatLawApiErrorVi(
  error: unknown,
  secrets: ReadonlyArray<string | undefined> = []
): string {
  let message: string;

  if (isDosLawApiError(error)) {
    const code = error.code ? String(error.code) : undefined;
    if (code === "AI_DISABLED") {
      message = [
        `🚫 Tính năng AI / tra cứu nâng cao đang tạm tắt (AI_DISABLED).`,
        `Khóa API hiện tại chưa bật quyền truy cập tính năng này. Bạn vẫn có thể tra cứu miễn phí tại ${LUAT_APP_URL}`,
      ].join("\n");
    } else if (error.status === 401 || code === "UNAUTHORIZED") {
      message = [
        `🔐 Lỗi xác thực API (401 Unauthorized).`,
        `Khóa DOS_API_KEY không hợp lệ hoặc đã hết hạn. Quản trị viên cần kiểm tra khóa tại https://app.dos.ai`,
      ].join("\n");
    } else if (
      error.status === 402 ||
      error.errorType === "insufficient_quota"
    ) {
      message = [
        `💳 Tài khoản API đã hết hạn mức sử dụng (402 Payment Required).`,
        `Vui lòng nâng cấp hoặc nạp thêm hạn mức tại https://app.dos.ai để tiếp tục truy vấn.`,
      ].join("\n");
    } else if (error.status === 429 || code === "RATE_LIMITED") {
      const waitHint =
        error.retryAfterSeconds !== undefined
          ? `Vui lòng thử lại sau ${error.retryAfterSeconds} giây.`
          : `Vui lòng đợi một chút rồi thử lại.`;
      message = `⏳ Hệ thống đang quá tải yêu cầu (429 Rate Limited).\n${waitHint}`;
    } else if (
      error.status === 400 ||
      code === "INVALID_URI" ||
      code === "INVALID_DATE_RANGE"
    ) {
      message = [
        `⚠️ Tham số hoặc Canonical URI không hợp lệ (${code ?? String(error.status)}).`,
        `Ví dụ URI chuẩn: vn/nd/2020/123-nd-cp/art-10/cl-2 hoặc ngày dạng YYYY-MM-DD.`,
      ].join("\n");
    } else if (error.status === 404 || code === "NOT_FOUND") {
      message = `🔎 Không tìm thấy văn bản hoặc điều khoản phù hợp (404).\nHãy thử tìm kiếm rộng hơn bằng lệnh /tra <từ khóa>.`;
    } else if (error.status >= 500) {
      message = `🛠️ Máy chủ tra cứu pháp luật tạm thời gián đoạn (${error.status}).\nVui lòng thử lại sau ít phút.`;
    } else {
      const safeDetail = truncatePlainText(
        redactSecrets(error.message, secrets),
        180
      );
      message = `⚠️ Không thể hoàn tất yêu cầu (${error.status}): ${safeDetail}`;
    }
  } else {
    const rawDetail = error instanceof Error ? error.message : String(error);
    const isNetworkOrTimeout =
      (error instanceof Error &&
        (error.name === "AbortError" || error.name === "TimeoutError")) ||
      /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|network|timeout/i.test(
        rawDetail
      );

    message = isNetworkOrTimeout
      ? `🌐 Không thể kết nối tới máy chủ tra cứu pháp luật.\nKết nối mạng bị gián đoạn hoặc quá thời gian chờ. Vui lòng thử lại sau.`
      : `⚠️ Đã xảy ra lỗi hệ thống khi xử lý yêu cầu.\nVui lòng thử lại sau ít phút.`;
  }

  const redacted = redactSecrets(message, secrets);
  return ensureZaloMaxLength(`${redacted}\n\n${LEGAL_DISCLAIMER_TEXT}`);
}

function formatHsRateValue(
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

function formatVndInteger(amount: number): string {
  if (!Number.isFinite(amount)) {
    return String(amount);
  }
  return Math.round(amount).toLocaleString("vi-VN");
}

function formatHsSummaryItemText(item: HsCodeSummary, index: number): string {
  const codeDisplay = item.code_formatted || item.code;
  const descVi = truncatePlainText(item.description_vi, 120);
  const rateParts: string[] = [];
  if (item.mfn_rate_pct !== undefined || item.mfn_rate_text) {
    rateParts.push(`MFN: ${formatHsRateValue(item.mfn_rate_pct, item.mfn_rate_text)}`);
  }
  if (item.best_fta_regime) {
    const ftaRate = formatHsRateValue(
      item.best_fta_rate_pct,
      item.best_fta_rate_text
    );
    const coNote = item.best_fta_co_form ? ` (C/O ${item.best_fta_co_form})` : "";
    rateParts.push(`FTA tốt nhất: ${item.best_fta_regime} ${ftaRate}${coNote}`);
  }
  const safeSourceUrl = sanitizeHsSourceUrl(item.source_url);
  const linkParts = [`Luat.app: ${buildLuatHsCodeUrl(item.code)}`];
  if (safeSourceUrl) {
    linkParts.push(`Nguồn: ${safeSourceUrl}`);
  }
  const lines = [
    `${index + 1}. ${codeDisplay} (Chương ${item.chapter}) — ${descVi}`,
    ...(rateParts.length > 0 ? [`   ${rateParts.join(" · ")}`] : []),
    `   🔗 ${linkParts.join(" | ")}`,
  ];
  return lines.join("\n");
}

/**
 * Formats `/hs <keyword>` search output (`HsCodeSearchResponse`) for Zalo OA plain text.
 */
export function formatHsSearchResult(
  query: string,
  result: HsCodeSearchResponse
): string {
  const header = [
    `📦 Tra cứu mã HS & biểu thuế: “${truncatePlainText(query, 120)}”`,
    `Tìm thấy ${result.total} mã HS (hiển thị ${result.items.length})${result.as_of ? ` · Mốc: ${result.as_of}` : ""}`,
  ].join("\n");

  if (result.items.length === 0) {
    return ensureZaloMaxLength(
      [
        header,
        `Không tìm thấy mã HS phù hợp với từ khóa này. Bạn có thể thử từ khóa tiếng Việt/tiếng Anh khác hoặc tra cứu tại ${buildLuatHsCodeUrl(query)}`,
        HS_TARIFF_DISCLAIMER_TEXT,
      ].join("\n\n")
    );
  }

  const itemBlocks = result.items.map((item, idx) =>
    formatHsSummaryItemText(item, idx)
  );
  return assembleWithBudget(header, itemBlocks, [HS_TARIFF_DISCLAIMER_TEXT]);
}

function formatHsRateLine(rate: HsTariffRate): string {
  const value = formatHsRateValue(rate.rate_pct, rate.rate_text);
  const extras: string[] = [];
  if (rate.co_form) {
    extras.push(`C/O ${rate.co_form}`);
  }
  if (rate.effective_year) {
    extras.push(`năm ${rate.effective_year}`);
  }
  const suffix = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  return `• ${rate.regime}: ${value}${suffix}`;
}

/**
 * Formats `/hs <8-digit code> [regime]` detail output (`HsCodeDetail`) for Zalo OA plain text.
 */
export function formatHsDetailResult(
  detail: HsCodeDetail,
  requestedRegime?: HsTariffRegime
): string {
  const codeDisplay = detail.code_formatted || detail.code;
  const headerLines = [
    `📦 Chi tiết mã HS ${codeDisplay} (Chương ${detail.chapter} · Cấp ${detail.level} số)`,
    `Mô tả (VI): ${truncatePlainText(detail.description_vi, 240)}`,
    ...(detail.description_en
      ? [`Mô tả (EN): ${truncatePlainText(detail.description_en, 180)}`]
      : []),
    ...(detail.unit_vi ? [`Đơn vị tính: ${truncatePlainText(detail.unit_vi, 60)}`] : []),
    ...(detail.as_of ? [`Mốc áp dụng: ${detail.as_of}`] : []),
  ];

  const sections: string[] = [headerLines.join("\n")];

  if (detail.best_preferential_rate) {
    const best = detail.best_preferential_rate;
    const bestVal = formatHsRateValue(best.rate_pct, best.rate_text);
    sections.push(
      `⭐ Ưu đãi FTA tốt nhất: ${best.regime} — ${bestVal}${best.co_form ? ` (C/O ${best.co_form})` : ""}`
    );
  }

  const matchedRates = requestedRegime
    ? detail.rates.filter((r) => r.regime === requestedRegime)
    : detail.rates.slice(0, 8);
  if (requestedRegime && matchedRates.length === 0) {
    sections.push(`ℹ️ Không có dữ liệu biểu thuế ${requestedRegime} cho mã HS này.`);
    if (detail.rates.length > 0) {
      const shown = detail.rates.slice(0, 8);
      const omitted = detail.rates.length - shown.length;
      sections.push(
        [
          `Biểu thuế hiện có (${detail.rates.length} biểu thuế):`,
          ...shown.map(formatHsRateLine),
          ...(omitted > 0
            ? [`… và ${omitted} biểu thuế khác (xem tại ${buildLuatHsCodeUrl(detail.code)})`]
            : []),
        ].join("\n")
      );
    }
  } else if (matchedRates.length > 0) {
    const rateHeader = requestedRegime
      ? `Biểu thuế (${requestedRegime}):`
      : `Biểu thuế nhập khẩu / FTA (${detail.rates.length} biểu thuế):`;
    const omitted = !requestedRegime ? detail.rates.length - matchedRates.length : 0;
    sections.push(
      [
        rateHeader,
        ...matchedRates.map(formatHsRateLine),
        ...(omitted > 0
          ? [`… và ${omitted} biểu thuế khác (xem tại ${buildLuatHsCodeUrl(detail.code)})`]
          : []),
      ].join("\n")
    );
  } else {
    sections.push(`ℹ️ Chưa có dữ liệu biểu thuế cho mã HS này.`);
  }

  const safeSourceUrl = sanitizeHsSourceUrl(detail.source_url);
  const linkParts = [`Luat.app: ${buildLuatHsCodeUrl(detail.code)}`];
  if (safeSourceUrl) {
    linkParts.push(`Nguồn: ${safeSourceUrl}`);
  }
  sections.push(`🔗 ${linkParts.join(" | ")}`);
  sections.push(HS_TARIFF_DISCLAIMER_TEXT);

  return ensureZaloMaxLength(sections.join("\n\n"));
}

/**
 * Formats `/hs <code > <cif> <regime>` or `/hs calc ...` output (`HsTariffCalculateResponse`) for Zalo OA plain text.
 */
export function formatHsCalculateResult(
  result: HsTariffCalculateResponse
): string {
  const codeDisplay = result.code_formatted || result.hs_code;
  const cifDisplay =
    result.currency === "USD"
      ? `${result.cif_value.toLocaleString("en-US")} USD (= ${formatVndInteger(result.cif_value_vnd)} VND${result.exchange_rate_vnd ? ` @ ${formatVndInteger(result.exchange_rate_vnd)}` : ""})`
      : `${formatVndInteger(result.cif_value_vnd)} VND`;
  const importDutyRate = formatHsRateValue(
    result.import_duty_rate_pct,
    result.import_duty_rate_text
  );
  const vatRate = formatHsRateValue(result.vat_rate_pct, result.vat_rate_text);

  const lines = [
    `🧮 Ước tính thuế nhập khẩu — Mã HS ${codeDisplay}`,
    truncatePlainText(result.description_vi, 200),
    `• Biểu thuế: ${result.regime}${result.co_form ? ` (C/O ${result.co_form})` : ""} · Mốc: ${result.as_of}`,
    `• Trị giá CIF: ${cifDisplay}`,
    `• Thuế nhập khẩu (${importDutyRate}): ${formatVndInteger(result.import_duty_vnd)} VND`,
    ...(result.sct_rate_pct !== null && result.sct_rate_pct !== undefined
      ? [
          `• Thuế TTĐB (${result.sct_rate_pct}%): ${formatVndInteger(result.sct_vnd)} VND`,
        ]
      : []),
    `• Thuế GTGT (${vatRate}): ${formatVndInteger(result.vat_vnd)} VND`,
    `• Tổng thuế ước tính: ${formatVndInteger(result.total_tax_vnd)} VND`,
    `• Tổng giá trị sau thuế (Landed cost): ${formatVndInteger(result.landed_cost_vnd)} VND`,
    ...(result.notes
      ? [`• Ghi chú: ${truncatePlainText(result.notes, 180)}`]
      : []),
    `🔗 Tra cứu đầy đủ: ${buildLuatHsCodeUrl(result.hs_code)}`,
  ];

  return ensureZaloMaxLength(
    [lines.join("\n"), HS_TARIFF_DISCLAIMER_TEXT].join("\n\n")
  );
}

const PROCEDURE_DRIFT_SEVERITY_LABELS: Record<ProcedureDriftSeverity, string> = {
  expired: "⛔ HẾT HIỆU LỰC (expired)",
  partially_repealed: "🟠 BÃI BỎ MỘT PHẦN (partially_repealed)",
  amended: "🟡 ĐÃ SỬA ĐỔI / BỔ SUNG (amended)",
  not_yet_effective: "⏳ CHƯA CÓ HIỆU LỰC (not_yet_effective)",
};

/**
 * Strictly validates a DVCQG Administrative Procedure code or canonical slug.
 * Allows 1..200 ASCII alphanumeric, `.`, `_`, or `-` characters with at least one alphanumeric,
 * and rejects `..`, slashes, whitespace, and ASCII control characters.
 */
export function isValidProcedureCodeOrSlug(raw: string): boolean {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return false;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length < 1 ||
    trimmed.length > 200 ||
    trimmed !== raw ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("..") ||
    /^\.+$/.test(trimmed) ||
    WHITESPACE_RE.test(trimmed)
  ) {
    return false;
  }
  return PROCEDURE_CODE_OR_SLUG_RE.test(trimmed);
}

/**
 * Strictly allowlists canonical `https://dichvucong.gov.vn/...` URLs:
 * `https:` scheme, exact hostname `dichvucong.gov.vn`, default port (empty or 443),
 * no embedded credentials, no control chars or whitespace, and length <= 2048.
 */
export function sanitizeDvcqgSourceUrl(
  raw: string | null | undefined
): string | null {
  if (typeof raw !== "string" || ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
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

function formatProcedureMethodLine(method: ProcedureExecutionMethod): string {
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
  return `• ${truncatePlainText(method.submission_method, 50)} — Thời hạn: ${timePart} · ${feeParts}`;
}

function formatProcedureDriftLine(basis: ProcedureLegalBasis): string {
  const sev = basis.drift_severity
    ? (PROCEDURE_DRIFT_SEVERITY_LABELS[basis.drift_severity] ??
      basis.drift_severity)
    : "⚠️ Cần rà soát hiệu lực";
  const ref = basis.doc_number || basis.raw_code || basis.title;
  const msg = basis.drift_message?.trim()
    ? ` — ${truncatePlainText(basis.drift_message.trim(), 90)}`
    : "";
  return `• ${truncatePlainText(ref, 60)}: ${sev}${msg}`;
}

/**
 * Formats `/thutuc <query>` search output (`ProcedureSearchResponse`) for Zalo OA plain text.
 */
export function formatProcedureSearchResult(
  queryLabel: string,
  response: ProcedureSearchResponse
): string {
  const total = response.pagination.total_items;
  const headerLines = [
    `🏛️ Kết quả tra cứu TTHC: “${truncatePlainText(queryLabel, 120)}”`,
    `📊 Tìm thấy ${total} thủ tục (trang ${response.pagination.page}/${Math.max(1, response.pagination.total_pages)})`,
  ];

  if (response.items.length === 0) {
    return ensureZaloMaxLength(
      [
        headerLines.join("\n"),
        `Không tìm thấy thủ tục hành chính phù hợp trên hệ thống DVCQG.`,
        `Gợi ý: Thử từ khóa ngắn gọn hơn (ví dụ: /thutuc đăng ký doanh nghiệp) hoặc nhập trực tiếp mã TTHC (ví dụ: /thutuc 2.002043.H26).`,
        PROCEDURE_DISCLAIMER_TEXT,
      ].join("\n\n")
    );
  }

  const itemBlocks = response.items.map((item, idx) => {
    const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
    const channels = formatProcedureChannels(item);
    const lines = [
      `${idx + 1}. ${truncatePlainText(item.name, 140)}`,
      `   Mã TTHC: ${item.procedure_code} · Cấp: ${formatProcedureLevels(item)}${channels ? ` · ${channels}` : ""}`,
      ...(item.promulgating_agency_name
        ? [`   Cơ quan: ${truncatePlainText(item.promulgating_agency_name, 80)}`]
        : []),
      ...(item.has_drift_alert
        ? [`   ⚠️ CẢNH BÁO CĂN CỨ PHÁP LÝ: Có văn bản căn cứ hết/đổi hiệu lực`]
        : []),
      ...(safeUrl ? [`   🔗 ${safeUrl}`] : []),
    ];
    return lines.join("\n");
  });

  const hint = `💡 Xem chi tiết hồ sơ, lệ phí & căn cứ: /thutuc <mã TTHC> [YYYY-MM-DD]`;
  return assembleWithBudget(
    headerLines.join("\n"),
    itemBlocks,
    [hint, PROCEDURE_DISCLAIMER_TEXT]
  );
}

/**
 * Formats `/thutuc <codeOrSlug> [YYYY-MM-DD]` detail output (`ProcedureDetail`) for Zalo OA plain text.
 */
export function formatProcedureDetailResult(detail: ProcedureDetail): string {
  const headerParts: string[] = [];

  const driftedBases = detail.legal_bases.filter((b) => b.drift_alert);
  if (detail.has_drift_alert || driftedBases.length > 0) {
    const driftLines = [
      `⚠️ CẢNH BÁO CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT — mốc ${detail.as_of_date}):`,
      ...(driftedBases.length > 0
        ? driftedBases.slice(0, 3).map(formatProcedureDriftLine)
        : [
            `• Thủ tục có căn cứ pháp lý đã thay đổi hoặc hết hiệu lực tại ngày ${detail.as_of_date}.`,
          ]),
    ];
    headerParts.push(driftLines.join("\n"));
  }

  const channels = formatProcedureChannels(detail);
  const headerLines = [
    `🏛️ Thủ tục hành chính: ${truncatePlainText(detail.name, 180)}`,
    `• Mã TTHC (DVCQG): ${detail.procedure_code} · Slug: ${detail.slug}`,
    `• Cấp thực hiện: ${formatProcedureLevels(detail)}${channels ? ` · ${channels}` : ""}`,
    ...(detail.promulgating_agency_name
      ? [`• Cơ quan ban hành: ${truncatePlainText(detail.promulgating_agency_name, 90)}`]
      : []),
    ...(detail.executing_agencies
      ? [`• Cơ quan thực hiện: ${truncatePlainText(detail.executing_agencies, 100)}`]
      : []),
    `• Mốc đánh giá căn cứ (as_of_date): ${detail.as_of_date} · Căn cứ: ${detail.linked_legal_basis_count}/${detail.legal_basis_count} VBQPPL`,
  ];
  headerParts.push(headerLines.join("\n"));

  const bodyBlocks: string[] = [];
  if (detail.execution_methods.length > 0) {
    const methodLines = [
      `⏱️ Cách thức, thời hạn & lệ phí:`,
      ...detail.execution_methods.slice(0, 3).map(formatProcedureMethodLine),
    ];
    bodyBlocks.push(methodLines.join("\n"));
  }

  const dossierLines: string[] = [];
  for (const execCase of detail.execution_cases.slice(0, 2)) {
    if (execCase.name && detail.execution_cases.length > 1) {
      dossierLines.push(`  [${truncatePlainText(execCase.name, 60)}]`);
    }
    for (const comp of execCase.profile_components.slice(0, 4)) {
      const qtyParts: string[] = [];
      if (typeof comp.original_qty === "number") {
        qtyParts.push(`Bản chính: ${comp.original_qty}`);
      }
      if (typeof comp.copy_qty === "number") {
        qtyParts.push(`Bản sao: ${comp.copy_qty}`);
      }
      const reqBadge = comp.required ? "Bắt buộc" : "Tùy chọn";
      dossierLines.push(
        `• ${truncatePlainText(comp.name, 90)} (${reqBadge}${qtyParts.length > 0 ? `, ${qtyParts.join(", ")}` : ""})`
      );
    }
  }
  if (dossierLines.length > 0) {
    bodyBlocks.push([`📋 Thành phần hồ sơ:`, ...dossierLines].join("\n"));
  }

  const safeUrl = sanitizeDvcqgSourceUrl(detail.source_url);
  const trailing: string[] = [];
  if (safeUrl) {
    trailing.push(`🔗 Cổng DVCQG chính thức: ${safeUrl}`);
  }
  trailing.push(PROCEDURE_DISCLAIMER_TEXT);

  return assembleWithBudget(headerParts.join("\n\n"), bodyBlocks, trailing);
}
