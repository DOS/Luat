import type {
  BrowseCatalogInput,
  BrowseCatalogItem,
  BrowseCatalogOutput,
  BusinessEntityKind,
  BusinessRiskNoticeType,
  BusinessRiskOverallStatus,
  CaseLawDomain,
  CaseLawPrecedentDetail,
  CaseLawPrecedentSummary,
  CaseLawSearchOutput,
  CaseLawStatus,
  CashlessProofRequirement,
  CheckBusinessRiskResponse,
  CheckEffectivenessResponse,
  CheckInvoiceVendorRiskResponse,
  CitationVerdict,
  ConfidenceLevel,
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
  TemplatesListResponse,
  TemplateSourceType,
  VerifyCitationResponse,
} from "@dos.ai/law";

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
export const LUAT_APP_URL = "https://luat.app";
export const LUAT_API_MCP_URL = "https://luat.app/api-mcp";
export const LUAT_HS_CODE_URL = "https://luat.app/hs-code";
export const DEFAULT_API_BASE_URL = "https://api.dos.ai/v1/law";
export const ANLE_OFFICIAL_URL_PREFIX = "https://anle.toaan.gov.vn/";
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const PROCEDURE_CODE_OR_SLUG_RE =
  /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$/;

const TRUNCATION_NOTICE_HTML =
  "\n\n<i>… (nội dung đã rút gọn do giới hạn 4096 ký tự của Telegram)</i>";

export const LEGAL_DISCLAIMER_HTML =
  `⚖️ <i>Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý. ` +
  `Tra cứu đầy đủ tại <a href="${LUAT_APP_URL}">luat.app</a>.</i>`;

export const HS_TARIFF_DISCLAIMER_HTML =
  `⚖️ <i>Lưu ý: Chỉ mang tính tham khảo, không phải tư vấn pháp lý hay tư vấn thuế chuyên nghiệp / Not legal or tax advice. ` +
  `Tra cứu đầy đủ tại <a href="${LUAT_HS_CODE_URL}">luat.app/hs-code</a>.</i>`;

export const PROCEDURE_DISCLAIMER_HTML =
  `⚖️ <i>Lưu ý: Chỉ mang tính tham khảo thông tin thủ tục hành chính, không phải tư vấn pháp lý hay tư vấn chuyên nghiệp / Not legal or professional advice. ` +
  `Luôn đối chiếu hồ sơ, lệ phí và căn cứ pháp lý mới nhất tại <a href="${DVCQG_SOURCE_URL_PREFIX}">dichvucong.gov.vn</a>.</i>`;

export const CASE_LAW_DISCLAIMER_HTML =
  `⚖️ <i>Lưu ý thứ bậc hiệu lực: Án lệ TANDTC chỉ có giá trị tham khảo và áp dụng thống nhất pháp luật trong xét xử, ` +
  `không thay thế văn bản quy phạm pháp luật (Hiến pháp, Luật, Nghị định, Thông tư) và không phải tư vấn pháp lý. ` +
  `Tra cứu đầy đủ tại <a href="${LUAT_APP_URL}">luat.app</a>.</i>`;

export const CATALOG_DEGRADED_BANNER_HTML =
  `⚠️ <b>CẢNH BÁO DỮ LIỆU CHƯA ĐẦY ĐỦ (DEGRADED):</b> ` +
  `Kết quả danh mục hiện là dữ liệu dự phòng / một phần (partial/fallback; <code>Cache-Control: no-store</code>). ` +
  `Vui lòng thử lại sau ít phút hoặc đối chiếu trực tiếp tại <a href="${LUAT_APP_URL}">luat.app</a>.`;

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

const CASE_LAW_STATUS_LABELS: Record<CaseLawStatus, string> = {
  active: "✅ Đang áp dụng (active)",
  superseded: "🟡 Đã bị thay thế (superseded)",
  revoked: "⛔ Đã bãi bỏ (revoked)",
};

const CASE_LAW_DOMAIN_LABELS: Record<CaseLawDomain, string> = {
  "dan-su": "Dân sự",
  "hinh-su": "Hình sự",
  "hanh-chinh": "Hành chính",
  "kinh-doanh-thuong-mai": "Kinh doanh - Thương mại",
  "lao-dong": "Lao động",
  "hon-nhan-gia-dinh": "Hôn nhân & Gia đình",
  "dat-dai": "Đất đai",
  "thue-tai-chinh": "Thuế - Tài chính",
  khac: "Khác",
};

const BUSINESS_ENTITY_KIND_LABELS: Record<BusinessEntityKind, string> = {
  enterprise: "Doanh nghiệp",
  branch: "Chi nhánh / Đơn vị phụ thuộc",
  household: "Hộ kinh doanh / Cá nhân kinh doanh",
  not_found: "Không tìm thấy",
};

const BUSINESS_RISK_OVERALL_LABELS: Record<BusinessRiskOverallStatus, string> = {
  no_adverse_record: "Không ghi nhận cảnh báo bất lợi",
  tax_status_abnormal: "Trạng thái thuế bất thường",
  status_unverified: "Chưa xác minh được trạng thái",
  adverse_bulletin_recorded: "Có thông báo rủi ro bất lợi đang hiệu lực",
  not_found: "Không tìm thấy người nộp thuế",
};

const RISK_NOTICE_TYPE_LABELS: Record<BusinessRiskNoticeType, string> = {
  tax_high_risk_invoice: "Rủi ro cao về hóa đơn",
  tax_abandoned_address: "Bỏ địa chỉ kinh doanh",
  tax_status_03_ceased: "Ngừng hoạt động (Mã 03)",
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

const INVOICE_TEMPORAL_VERDICT_LABELS: Record<InvoiceTemporalVerdict, string> = {
  no_notice_recorded_verify_directly:
    "Không ghi nhận thông báo rủi ro — cần đối chiếu trực tiếp",
  issued_before_notice:
    "Phát hành trước ngày có thông báo rủi ro (issued_before_notice)",
  issued_during_adverse_notice_window:
    "Phát hành trong giai đoạn có thông báo rủi ro bất lợi",
  seller_status_abnormal_date_unknown:
    "Người bán có trạng thái thuế bất thường (không rõ mốc ngày)",
  seller_status_unverified: "Chưa xác minh được trạng thái người bán",
  seller_not_found: "Không tìm thấy MST người bán",
  verification_required_unapproved_rule:
    "Cần kiểm tra thủ công (quy tắc chưa được duyệt Gate-4)",
};

const CASHLESS_PROOF_LABELS: Record<CashlessProofRequirement, string> = {
  mandatory: "Bắt buộc có chứng từ thanh toán không dùng tiền mặt",
  conditional_on_same_day_total:
    "Tùy thuộc tổng giá trị thanh toán trong ngày",
  recommended: "Khuyến nghị thanh toán không dùng tiền mặt",
  unknown_amount: "Chưa rõ giá trị hóa đơn để đánh giá ngưỡng",
};

const REQUIRED_LEVEL_LABELS: Record<
  "mandatory" | "conditional" | "recommended",
  string
> = {
  mandatory: "Bắt buộc",
  conditional: "Có điều kiện",
  recommended: "Khuyến nghị",
};

const TEMPLATE_EFFECTIVENESS_LABELS: Record<TemplateEffectivenessStatus, string> = {
  valid: "✅ Còn hiệu lực",
  amended: "🟡 Đã sửa đổi / bổ sung",
  expired: "⛔ Hết hiệu lực",
  not_yet_effective: "⏳ Chưa có hiệu lực",
  unknown: "❓ Chưa rõ hiệu lực",
};

const TEMPLATE_SOURCE_TYPE_LABELS: Record<TemplateSourceType, string> = {
  procedure_attachment: "Biểu mẫu TTHC",
  statutory_appendix: "Phụ lục VBQPPL",
  curated_contract: "Hợp đồng mẫu (.docx)",
};

const TEMPLATE_LANGUAGE_LABELS: Record<TemplateLanguage, string> = {
  vi: "Tiếng Việt",
  "vi-en": "Song ngữ Việt - Anh",
};

const OFFICIAL_GOV_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn)$/;
const OFFICIAL_CATALOG_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn|chinhphu\.vn)$|^(?:vbpl\.vn|quochoi\.vn|chinhphu\.vn)$/;
const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;
const DOCX_PATH_PREFIX_LEN = "/v1/law/templates/".length;
const DOCX_PATH_SUFFIX_LEN = "/docx".length;
const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const WHITESPACE_RE = /\s/;
const MAX_OFFICIAL_GOV_URL_LENGTH = 2048;

/**
 * Escapes HTML special characters for Telegram `parse_mode: "HTML"`.
 */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Escapes special characters for Telegram `parse_mode: "MarkdownV2"`.
 */
export function escapeMarkdownV2(text: string): string {
  return text.replace(/([_*[\]()~`>#+\-=|{}.!\\])/g, "\\$1");
}

/**
 * Sanitizes external URLs for HTML `href` attributes, allowing only `http:` and `https:`.
 */
export function sanitizeHttpUrl(rawUrl: string | null | undefined): string | null {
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
 * Verifies that a Supreme People's Court Precedent URL strictly targets `https://anle.toaan.gov.vn/`.
 */
export function sanitizeAnLeOfficialUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string") {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith(ANLE_OFFICIAL_URL_PREFIX)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname.toLowerCase() !== "anle.toaan.gov.vn" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      (parsed.port !== "" && parsed.port !== "443")
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Verifies that an official Vietnamese government template/source URL strictly uses HTTPS,
 * has no embedded credentials/control chars/whitespace, uses default port 443, and targets
 * `*.gov.vn`, `vbpl.vn`, or `quochoi.vn`.
 */
export function sanitizeOfficialGovUrl(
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
 * Verifies that a catalog `official_url` strictly uses HTTPS, has no embedded credentials/control
 * chars/whitespace, uses default port 443, and targets `*.gov.vn`, `vbpl.vn`, `quochoi.vn`, or `chinhphu.vn`.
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

/**
 * Resolves a curated contract `.docx` download path against the pinned HTTPS API origin.
 * Only accepts paths strictly matching `DOCX_DOWNLOAD_PATH_RE` (`/v1/law/templates/curated:<slug>/docx`)
 * with a curated template ID of length 9..128.
 */
export function resolvePinnedDocxDownloadUrl(
  docxDownloadPath: string | null | undefined,
  apiBaseUrl: string = DEFAULT_API_BASE_URL
): string | null {
  if (
    typeof docxDownloadPath !== "string" ||
    ASCII_CONTROL_RE.test(docxDownloadPath)
  ) {
    return null;
  }
  const trimmedPath = docxDownloadPath.trim();
  if (
    trimmedPath.length === 0 ||
    trimmedPath.length > 160 ||
    WHITESPACE_RE.test(trimmedPath) ||
    !DOCX_DOWNLOAD_PATH_RE.test(trimmedPath)
  ) {
    return null;
  }

  const curatedId = trimmedPath.slice(
    DOCX_PATH_PREFIX_LEN,
    trimmedPath.length - DOCX_PATH_SUFFIX_LEN
  );
  if (curatedId.length < 9 || curatedId.length > 128) {
    return null;
  }

  if (typeof apiBaseUrl !== "string" || ASCII_CONTROL_RE.test(apiBaseUrl)) {
    return null;
  }
  let baseParsed: URL;
  try {
    baseParsed = new URL(apiBaseUrl.trim());
  } catch {
    return null;
  }

  if (
    baseParsed.protocol !== "https:" ||
    baseParsed.username !== "" ||
    baseParsed.password !== ""
  ) {
    return null;
  }

  let resolved: URL;
  try {
    resolved = new URL(trimmedPath, baseParsed.origin);
  } catch {
    return null;
  }

  if (
    resolved.origin !== baseParsed.origin ||
    resolved.pathname !== trimmedPath ||
    resolved.search !== "" ||
    resolved.hash !== ""
  ) {
    return null;
  }

  return resolved.toString();
}

/**
 * Formats a VND numeric amount using Vietnamese grouping (e.g., `20.000.000 đ`).
 */
export function formatVndAmount(amount: number): string {
  return `${new Intl.NumberFormat("vi-VN").format(amount)} đ`;
}

/**
 * Builds a `https://luat.app` link optionally carrying a document/query hint.
 */
export function buildLuatAppUrl(queryOrDocNumber?: string): string {
  const cleaned = queryOrDocNumber?.trim();
  if (!cleaned) {
    return LUAT_APP_URL;
  }
  return `${LUAT_APP_URL}/?q=${encodeURIComponent(cleaned)}`;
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
 * Redacts API keys, Telegram bot tokens, and bearer credentials from logs and error text.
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
  const sortedLiterals = Array.from(literals).sort((a, b) => b.length - a.length);

  let output = text
    .replace(/\/bot\d{5,}:[A-Za-z0-9_-]{12,}/g, "/bot[REDACTED]")
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_BOT_TOKEN]")
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [REDACTED]")
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]");

  for (const literal of sortedLiterals) {
    output = output.replaceAll(literal, "[REDACTED]");
  }
  return output;
}

const VOID_OR_SELF_CLOSING_HTML_TAGS = new Set(["br", "hr"]);

function collectOpenHtmlTags(htmlSlice: string): string[] {
  const stack: string[] = [];
  const tagPattern = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(htmlSlice)) !== null) {
    const full = match[0];
    const tagName = (match[1] ?? "").toLowerCase();
    if (VOID_OR_SELF_CLOSING_HTML_TAGS.has(tagName) || full.endsWith("/>")) {
      continue;
    }
    if (full.startsWith("</")) {
      const idx = stack.lastIndexOf(tagName);
      if (idx !== -1) {
        stack.splice(idx, 1);
      }
    } else {
      stack.push(tagName);
    }
  }
  return stack;
}

/**
 * Enforces Telegram's 4096-character limit without splitting HTML tags or entities.
 */
export function ensureTelegramMaxLength(
  html: string,
  maxLength: number = TELEGRAM_MAX_MESSAGE_LENGTH
): string {
  if (html.length <= maxLength) {
    return html;
  }

  const notice =
    maxLength >= TRUNCATION_NOTICE_HTML.length + 32 ? TRUNCATION_NOTICE_HTML : "…";
  let budget = Math.max(0, maxLength - notice.length);

  for (let pass = 0; pass < 3; pass++) {
    let slice = html.slice(0, budget);

    // Avoid slicing inside an open `<tag ...`
    const lastOpenBracket = slice.lastIndexOf("<");
    const lastCloseBracket = slice.lastIndexOf(">");
    if (lastOpenBracket > lastCloseBracket) {
      slice = slice.slice(0, lastOpenBracket);
    }

    // Avoid slicing inside an incomplete HTML entity such as `&amp;`
    slice = slice.replace(/&[a-zA-Z0-9#]*$/, "");

    const openTags = collectOpenHtmlTags(slice);
    const closingTags = openTags
      .reverse()
      .map((tag) => `</${tag}>`)
      .join("");
    const candidate = `${slice.trimEnd()}${closingTags}${notice}`;
    if (candidate.length <= maxLength) {
      return candidate;
    }
    budget = Math.max(0, budget - (candidate.length - maxLength));
  }

  const plainFallback = escapeHtml(
    truncatePlainText(html.replace(/<[^>]+>/g, " "), maxLength)
  );
  return plainFallback.slice(0, maxLength);
}

function formatValidRange(range: [string, string | null] | null | undefined): string {
  if (!range) {
    return "Chưa rõ mốc hiệu lực";
  }
  const [from, to] = range;
  return to ? `${from} → ${to}` : `Từ ${from} (đang áp dụng)`;
}

function formatEvidenceItemHtml(item: EvidenceItem, index: number): string {
  const statusLabel = EFFECTIVENESS_LABELS[item.effectiveness_at_date];
  const tierLabel = QUALITY_TIER_LABELS[item.quality_tier];
  const docTitle = item.title ? ` — ${escapeHtml(truncatePlainText(item.title, 110))}` : "";
  const breadcrumbLine = item.breadcrumb
    ? `\n   📍 <i>${escapeHtml(truncatePlainText(item.breadcrumb, 100))}</i>`
    : "";
  const excerpt = escapeHtml(truncatePlainText(item.excerpt, 280));
  const safeOfficialUrl = sanitizeHttpUrl(item.official_url);
  const luatUrl = buildLuatAppUrl(item.doc_number || item.node_uri);

  const linkParts = [`<a href="${escapeHtml(luatUrl)}">Xem trên Luat.app</a>`];
  if (safeOfficialUrl) {
    linkParts.push(`<a href="${escapeHtml(safeOfficialUrl)}">Nguồn chính thức</a>`);
  }

  return [
    `<b>${index + 1}. ${escapeHtml(item.doc_number)}</b>${docTitle}`,
    `   ${statusLabel} · Chuẩn ${escapeHtml(tierLabel)} · ${escapeHtml(formatValidRange(item.valid_range))}`,
    `   URI: <code>${escapeHtml(item.node_uri)}</code>${breadcrumbLine}`,
    `   “${excerpt}”`,
    `   🔗 ${linkParts.join(" · ")}`,
  ].join("\n");
}

function assembleWithBudget(
  header: string,
  blocks: string[],
  trailingSections: string[],
  maxLength: number = TELEGRAM_MAX_MESSAGE_LENGTH
): string {
  const footer = trailingSections.filter((s) => s.length > 0).join("\n\n");
  const included: string[] = [];

  for (const block of blocks) {
    const candidateParts = [header, ...included, block, ...(footer ? [footer] : [])];
    const candidate = candidateParts.join("\n\n");
    if (candidate.length <= maxLength) {
      included.push(block);
    } else {
      break;
    }
  }

  if (included.length < blocks.length) {
    const omittedCount = blocks.length - included.length;
    const omittedNote = `<i>(+${omittedCount} kết quả khác được rút gọn để vừa tin nhắn Telegram)</i>`;
    const withNote = [header, ...included, omittedNote, ...(footer ? [footer] : [])].join(
      "\n\n"
    );
    if (withNote.length <= maxLength) {
      return withNote;
    }
  }

  const assembled = [header, ...included, ...(footer ? [footer] : [])].join("\n\n");
  return ensureTelegramMaxLength(assembled, maxLength);
}

/**
 * Formats bilingual `/start` and `/help` guidance for Telegram users.
 */
export function formatHelpMessage(): string {
  return ensureTelegramMaxLength(
    [
      `⚖️ <b>Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app)</b>`,
      `<i>Vietnamese Legal Assistant powered by api.dos.ai/v1/law</i>`,
      [
        `<b>Các lệnh hỗ trợ / Supported commands:</b>`,
        `• <code>/tra &lt;nội dung&gt;</code> — Tìm kiếm văn bản &amp; trích dẫn có đối chiếu hiệu lực`,
        `• <code>/danhmuc &lt;từ khóa&gt; [domain:&lt;slug&gt;] [loai:&lt;loại&gt;] [nam:&lt;YYYY&gt;]</code> — Duyệt &amp; tìm danh mục văn bản pháp luật (tối đa 160 ký tự cho từ khóa <code>q</code>)`,
        `• <code>/hieuluc &lt;uri_hoặc_số_hiệu&gt;</code> — Kiểm tra hiệu lực văn bản theo Canonical URI (<code>vn/...</code>) hoặc số hiệu (vd: <code>123/2020/NĐ-CP</code>)`,
        `• <code>/xacminh &lt;trích dẫn&gt;</code> — Xác minh trích dẫn điều khoản, chống suy diễn (vd: <code>Điều 10 123/2020/NĐ-CP</code> hoặc <code>Điều 10 123/2020/NĐ-CP | Nội dung cần kiểm chứng</code>)`,
        `• <code>/anle &lt;từ khóa | slug&gt;</code> — Tra cứu Án lệ TANDTC (tìm kiếm theo từ khóa hoặc xem chi tiết theo slug như <code>an-le-so-01-2016-al</code>)`,
        `• <code>/mst &lt;mã_số_thuế&gt;</code> — Kiểm tra rủi ro doanh nghiệp / hộ kinh doanh (MST 10 số, 10-3 hoặc 12 số CCCD)`,
        `• <code>/hoadon &lt;mst&gt; &lt;YYYY-MM-DD&gt; [loại_hđ] [số_tiền_vnd]</code> — Kiểm tra rủi ro hóa đơn &amp; nhà cung cấp theo mốc thời gian xuất hóa đơn`,
        `• <code>/bieumau &lt;từ khóa | id&gt;</code> — Tra cứu biểu mẫu pháp lý chính thức (<code>*.gov.vn</code>, <code>vbpl.vn</code>, <code>quochoi.vn</code>) hoặc xem chi tiết theo ID (vd: <code>proc:...</code>, <code>app:...</code>)`,
        `• <code>/hopdong &lt;từ khóa | curated:&lt;slug&gt;&gt;</code> — Tra cứu hợp đồng mẫu biên soạn sẵn (.docx), xem trường cần điền, lưu ý tuân thủ &amp; liên kết tải <code>.docx</code>`,
        `• <code>/hs &lt;từ khóa | mã HS | mã HS CIF FTA&gt;</code> — Tra cứu mã HS Việt Nam, thuế suất ưu đãi FTA (21 biểu thuế) &amp; ước tính thuế nhập khẩu`,
        `• <code>/thutuc &lt;từ khóa | mã TTHC&gt; [YYYY-MM-DD]</code> — Tra cứu 7.145 Thủ tục hành chính DVCQG (hồ sơ, thời hạn, lệ phí &amp; cảnh báo căn cứ)`,
        `• <code>/help</code> — Xem hướng dẫn sử dụng`,
      ].join("\n"),
      [
        `<b>Ví dụ nhanh / Quick examples:</b>`,
        `• <code>/tra hóa đơn điện tử từ máy tính tiền</code>`,
        `• <code>/danhmuc hóa đơn điện tử domain:tax loai:nd nam:2020</code>`,
        `• <code>/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2</code>`,
        `• <code>/xacminh Điều 10 123/2020/NĐ-CP</code>`,
        `• <code>/anle tranh chấp đất đai</code> hoặc <code>/anle an-le-so-01-2016-al</code>`,
        `• <code>/mst 0101234567</code>`,
        `• <code>/hoadon 0101234567 2025-06-15 vat_einvoice 25000000</code>`,
        `• <code>/bieumau đăng ký doanh nghiệp</code> hoặc <code>/bieumau proc:1.001234</code>`,
        `• <code>/hopdong hợp đồng lao động</code> hoặc <code>/hopdong curated:hdld-khong-xac-dinh-thoi-han</code>`,
        `• <code>/hs laptop</code>, <code>/hs 8471.30.20</code> hoặc <code>/hs 84713020 10000 EVFTA</code>`,
        `• <code>/thutuc đăng ký doanh nghiệp</code> hoặc <code>/thutuc 2.002043.H26 2026-06-01</code>`,
      ].join("\n"),
      LEGAL_DISCLAIMER_HTML,
    ].join("\n\n")
  );
}

/**
 * Formats `/tra <query>` search output (`EvidencePack`) for Telegram HTML.
 */
export function formatSearchResult(query: string, pack: EvidencePack): string {
  const confidenceLabel = CONFIDENCE_LABELS[pack.confidence] ?? pack.confidence;
  const header = [
    `🔎 <b>Kết quả tra cứu:</b> “${escapeHtml(truncatePlainText(query, 160))}”`,
    `📅 Mốc thời gian: <code>${escapeHtml(pack.query_as_of_date)}</code> · Độ tin cậy: <b>${escapeHtml(confidenceLabel)}</b>`,
  ].join("\n");

  const warningBlock =
    pack.warnings.length > 0
      ? `⚠️ <b>Cảnh báo:</b>\n${pack.warnings
          .slice(0, 3)
          .map((w) => `• ${escapeHtml(truncatePlainText(w, 220))}`)
          .join("\n")}`
      : "";

  if (pack.evidence.length === 0) {
    const emptyBody = [
      `Không tìm thấy điều khoản khớp với truy vấn này trong kho dữ liệu đã kiểm chứng.`,
      `Bạn có thể thử từ khóa cụ thể hơn hoặc tra cứu trực tiếp tại <a href="${escapeHtml(buildLuatAppUrl(query))}">luat.app</a>.`,
    ].join("\n");
    return ensureTelegramMaxLength(
      [header, emptyBody, ...(warningBlock ? [warningBlock] : []), LEGAL_DISCLAIMER_HTML].join(
        "\n\n"
      )
    );
  }

  const itemBlocks = pack.evidence.map((item, idx) => formatEvidenceItemHtml(item, idx));
  return assembleWithBudget(header, itemBlocks, [warningBlock, LEGAL_DISCLAIMER_HTML]);
}

/**
 * Formats `/hieuluc <uri_or_citation>` output (`CheckEffectivenessResponse`) for Telegram HTML.
 */
export function formatEffectivenessResult(
  result: CheckEffectivenessResponse,
  options?: { resolvedFromCitation?: string; docNumber?: string }
): string {
  const statusLabel = EFFECTIVENESS_LABELS[result.effectiveness_status];
  const luatUrl = buildLuatAppUrl(options?.docNumber ?? result.uri);

  const lines = [
    `📜 <b>Kiểm tra hiệu lực văn bản</b>`,
    ...(options?.resolvedFromCitation
      ? [
          `📎 Trích dẫn đầu vào: “${escapeHtml(truncatePlainText(options.resolvedFromCitation, 140))}”`,
        ]
      : []),
    `🆔 Canonical URI: <code>${escapeHtml(result.uri)}</code>`,
    `📅 Tại ngày: <code>${escapeHtml(result.as_of_date)}</code>`,
    `📌 Trạng thái: <b>${statusLabel}</b>`,
    `🗓️ Khoảng hiệu lực: ${escapeHtml(formatValidRange(result.valid_range))}`,
  ];

  const blocks: string[] = [];
  if (result.modifying_edges.length > 0) {
    const edgeLines = result.modifying_edges.slice(0, 6).map((edge) => {
      const rel = RELATION_LABELS[edge.relation_type] ?? edge.relation_type;
      return `• <b>${escapeHtml(rel)}</b> từ <code>${escapeHtml(edge.source_node_uri)}</code> (hiệu lực ${escapeHtml(edge.effective_from)})`;
    });
    blocks.push(`🔄 <b>Văn bản tác động liên quan:</b>\n${edgeLines.join("\n")}`);
  }

  const warningBlock =
    result.warnings.length > 0
      ? `⚠️ <b>Cảnh báo:</b>\n${result.warnings
          .slice(0, 3)
          .map((w) => `• ${escapeHtml(truncatePlainText(w, 220))}`)
          .join("\n")}`
      : "";

  const linksLine = `🔗 <a href="${escapeHtml(luatUrl)}">Mở văn bản trên Luat.app</a>`;
  return assembleWithBudget(
    lines.join("\n"),
    blocks,
    [linksLine, warningBlock, LEGAL_DISCLAIMER_HTML]
  );
}

/**
 * Formats `/xacminh <citation>` output (`VerifyCitationResponse`) for Telegram HTML.
 */
export function formatVerificationResult(
  rawInput: string,
  result: VerifyCitationResponse
): string {
  const verdictLabel = CITATION_VERDICT_LABELS[result.verdict];
  const existsLabel = result.citation_exists ? "Có tồn tại" : "Không tìm thấy";
  const effectiveLabel =
    result.effective_on_date === true
      ? "Còn hiệu lực"
      : result.effective_on_date === false
        ? "Không còn hiệu lực"
        : "Chưa xác định";

  const header = [
    `🛡️ <b>Xác minh trích dẫn pháp lý</b>`,
    `📎 Đầu vào: “${escapeHtml(truncatePlainText(rawInput, 180))}”`,
    `📌 Kết luận: <b>${verdictLabel}</b>`,
    `• Văn bản/điều khoản: <b>${existsLabel}</b> · Hiệu lực tại ngày tra cứu (<code>${escapeHtml(result.evidence_pack.query_as_of_date)}</code>): <b>${effectiveLabel}</b>`,
  ].join("\n");

  const itemBlocks = result.evidence_pack.evidence
    .slice(0, 3)
    .map((item, idx) => formatEvidenceItemHtml(item, idx));

  const warningBlock =
    result.evidence_pack.warnings.length > 0
      ? `⚠️ <b>Cảnh báo:</b>\n${result.evidence_pack.warnings
          .slice(0, 3)
          .map((w) => `• ${escapeHtml(truncatePlainText(w, 220))}`)
          .join("\n")}`
      : "";

  const fallbackLink =
    itemBlocks.length === 0
      ? `🔗 <a href="${escapeHtml(buildLuatAppUrl(rawInput))}">Tra cứu lại trên Luat.app</a>`
      : "";

  return assembleWithBudget(
    header,
    itemBlocks,
    [fallbackLink, warningBlock, LEGAL_DISCLAIMER_HTML]
  );
}

function formatCaseLawSummaryItemHtml(
  item: CaseLawPrecedentSummary,
  index: number
): string {
  const statusLabel = CASE_LAW_STATUS_LABELS[item.status] ?? escapeHtml(item.status);
  const domainLabel = CASE_LAW_DOMAIN_LABELS[item.domain_slug] ?? item.domain_slug;
  const effectiveInfo = item.effective_date
    ? ` · Hiệu lực: ${escapeHtml(item.effective_date)}`
    : item.promulgated_date
      ? ` · Công bố: ${escapeHtml(item.promulgated_date)}`
      : "";
  const verifiedOfficialUrl = sanitizeAnLeOfficialUrl(item.source_url);
  const officialLink = verifiedOfficialUrl
    ? `<a href="${escapeHtml(verifiedOfficialUrl)}">Cổng Án lệ TANDTC</a>`
    : `<i>(URL nguồn không thuộc anle.toaan.gov.vn — đã ẩn)</i>`;
  const luatUrl = buildLuatAppUrl(item.precedent_number || item.slug);

  return [
    `<b>${index + 1}. ${escapeHtml(item.precedent_number)}</b> — ${escapeHtml(truncatePlainText(item.title, 120))}`,
    `   ${statusLabel} · ${escapeHtml(domainLabel)}${effectiveInfo}`,
    `   Slug: <code>${escapeHtml(item.slug)}</code> (chi tiết: <code>/anle ${escapeHtml(item.slug)}</code>)`,
    `   📌 ${escapeHtml(truncatePlainText(item.legal_issue, 220))}`,
    `   🔗 ${officialLink} · <a href="${escapeHtml(luatUrl)}">Luat.app</a>`,
  ].join("\n");
}

/**
 * Formats `/anle <query>` search output (`CaseLawSearchOutput`) for Telegram HTML.
 */
export function formatCaseLawSearchResult(
  query: string,
  output: CaseLawSearchOutput
): string {
  const header = [
    `⚖️ <b>Tra cứu Án lệ TANDTC:</b> “${escapeHtml(truncatePlainText(query, 160))}”`,
    `📚 Tìm thấy <b>${output.total}</b> án lệ phù hợp (hiển thị tối đa ${output.items.length})`,
  ].join("\n");

  if (output.items.length === 0) {
    const emptyBody = [
      `Không tìm thấy án lệ nào khớp với từ khóa này.`,
      `Bạn có thể thử từ khóa ngắn hơn, tra cứu tại <a href="${ANLE_OFFICIAL_URL_PREFIX}">anle.toaan.gov.vn</a> hoặc <a href="${escapeHtml(buildLuatAppUrl(query))}">luat.app</a>.`,
    ].join("\n");
    return ensureTelegramMaxLength(
      [header, emptyBody, CASE_LAW_DISCLAIMER_HTML].join("\n\n")
    );
  }

  const itemBlocks = output.items.map((item, idx) =>
    formatCaseLawSummaryItemHtml(item, idx)
  );
  return assembleWithBudget(header, itemBlocks, [CASE_LAW_DISCLAIMER_HTML]);
}

/**
 * Formats `/anle <slug>` detail output (`CaseLawPrecedentDetail`) for Telegram HTML.
 */
export function formatCaseLawDetailResult(
  detail: CaseLawPrecedentDetail
): string {
  const statusLabel =
    CASE_LAW_STATUS_LABELS[detail.status] ?? escapeHtml(detail.status);
  const domainLabel =
    CASE_LAW_DOMAIN_LABELS[detail.domain_slug] ?? detail.domain_slug;

  const metaParts: string[] = [
    `🏷️ Lĩnh vực: <b>${escapeHtml(domainLabel)}</b>`,
  ];
  if (detail.decision_number) {
    metaParts.push(`QĐ: <code>${escapeHtml(detail.decision_number)}</code>`);
  }
  const dateParts: string[] = [];
  if (detail.promulgated_date) {
    dateParts.push(`Công bố: <code>${escapeHtml(detail.promulgated_date)}</code>`);
  }
  if (detail.effective_date) {
    dateParts.push(`Áp dụng: <code>${escapeHtml(detail.effective_date)}</code>`);
  }

  const headerLines = [
    `⚖️ <b>${escapeHtml(detail.precedent_number)}</b>`,
    `<b>${escapeHtml(truncatePlainText(detail.title, 220))}</b>`,
    `📌 Trạng thái: <b>${statusLabel}</b>`,
    metaParts.join(" · "),
    ...(dateParts.length > 0 ? [`📅 ${dateParts.join(" · ")}`] : []),
    `🆔 Slug: <code>${escapeHtml(detail.slug)}</code>`,
  ];

  const blocks: string[] = [];
  if (detail.legal_issue) {
    blocks.push(
      `📋 <b>Khái quát nội dung án lệ:</b>\n${escapeHtml(truncatePlainText(detail.legal_issue, 600))}`
    );
  }
  if (detail.situation_summary) {
    blocks.push(
      `🧩 <b>Tình huống án lệ:</b>\n${escapeHtml(truncatePlainText(detail.situation_summary, 700))}`
    );
  }
  if (detail.legal_solution) {
    blocks.push(
      `💡 <b>Giải pháp pháp lý:</b>\n${escapeHtml(truncatePlainText(detail.legal_solution, 700))}`
    );
  }
  if (detail.legal_bases.length > 0) {
    const basisLines = detail.legal_bases.slice(0, 5).map((basis) => {
      const uriSuffix = basis.node_uri
        ? ` (<code>${escapeHtml(basis.node_uri)}</code>)`
        : basis.doc_uri
          ? ` (<code>${escapeHtml(basis.doc_uri)}</code>)`
          : "";
      return `• ${escapeHtml(truncatePlainText(basis.citation_text, 160))}${uriSuffix}`;
    });
    blocks.push(
      `📚 <b>Quy định pháp luật liên quan (${detail.legal_bases.length}):</b>\n${basisLines.join("\n")}`
    );
  }

  const verifiedOfficialUrl = sanitizeAnLeOfficialUrl(detail.source_url);
  const officialLink = verifiedOfficialUrl
    ? `<a href="${escapeHtml(verifiedOfficialUrl)}">Xem bản gốc trên Cổng Án lệ TANDTC</a>`
    : `<i>(URL nguồn không thuộc https://anle.toaan.gov.vn/ — đã ẩn để bảo vệ người dùng)</i>`;
  const luatUrl = buildLuatAppUrl(detail.precedent_number || detail.slug);
  const linksLine = `🔗 ${officialLink} · <a href="${escapeHtml(luatUrl)}">Tra cứu trên Luat.app</a>`;

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linksLine,
    CASE_LAW_DISCLAIMER_HTML,
  ]);
}

function formatRiskSignalLineHtml(signal: RiskEvidenceSignal): string {
  const typeLabel =
    RISK_NOTICE_TYPE_LABELS[signal.notice_type] ?? signal.notice_type;
  const amountPart =
    typeof signal.amount_vnd === "number" && Number.isFinite(signal.amount_vnd)
      ? ` · Số tiền: <b>${escapeHtml(formatVndAmount(signal.amount_vnd))}</b>`
      : "";
  const safeUrl = sanitizeHttpUrl(signal.source_url);
  const linkPart = safeUrl
    ? ` (<a href="${escapeHtml(safeUrl)}">Nguồn</a>)`
    : "";
  const noticeNumber = signal.notice_number
    ? ` số <code>${escapeHtml(truncatePlainText(signal.notice_number, 64))}</code>`
    : "";
  const summary = signal.status_summary_verbatim
    ? `\n   “${escapeHtml(truncatePlainText(signal.status_summary_verbatim, 200))}”`
    : "";

  return [
    `• <b>${escapeHtml(typeLabel)}</b>${noticeNumber} — ${escapeHtml(truncatePlainText(signal.issuing_authority, 100))} (${escapeHtml(signal.notice_date)})${amountPart}${linkPart}${summary}`,
  ].join("");
}

function isBusinessRiskHold(result: CheckBusinessRiskResponse): boolean {
  if (result.overall_status !== "no_adverse_record") {
    return true;
  }
  if (result.entity_profile.tax_status_code !== "00") {
    return true;
  }
  if (result.entity_profile.degraded) {
    return true;
  }
  if (result.confirmed_signals.some((signal) => signal.is_active)) {
    return true;
  }
  return false;
}

/**
 * Formats `/mst <tax_code>` output (`CheckBusinessRiskResponse`) for Telegram HTML.
 */
export function formatBusinessRiskResult(
  result: CheckBusinessRiskResponse
): string {
  const hold = isBusinessRiskHold(result);
  const decisionBadge = hold
    ? `🛑 <b>CHẶN THANH TOÁN (HOLD)</b>`
    : `✅ <b>ĐẠT (PASS)</b>`;

  const profile = result.entity_profile;
  const entityKindLabel =
    BUSINESS_ENTITY_KIND_LABELS[profile.entity_kind] ?? profile.entity_kind;
  const overallLabel =
    BUSINESS_RISK_OVERALL_LABELS[result.overall_status] ?? result.overall_status;
  const taxStatusText = profile.tax_status_verbatim
    ? `${escapeHtml(profile.tax_status_code)} — ${escapeHtml(truncatePlainText(profile.tax_status_verbatim, 140))}`
    : escapeHtml(profile.tax_status_code);

  const headerLines = [
    `🏢 <b>Kiểm tra rủi ro đối tác (MST)</b>`,
    `🚦 Kết luận: ${decisionBadge}`,
    `🏷️ MST: <code>${escapeHtml(result.tax_code)}</code> · Loại hình: <b>${escapeHtml(entityKindLabel)}</b>`,
    ...(profile.official_name
      ? [`🏛️ Tên chính thức: <b>${escapeHtml(truncatePlainText(profile.official_name, 180))}</b>`]
      : []),
    ...(profile.official_address
      ? [`📍 Địa chỉ: ${escapeHtml(truncatePlainText(profile.official_address, 200))}`]
      : []),
    ...(profile.tax_department
      ? [`🧾 Cơ quan thuế quản lý: ${escapeHtml(truncatePlainText(profile.tax_department, 140))}`]
      : []),
    `📌 Trạng thái thuế: <b>${taxStatusText}</b>`,
    `📊 Tổng quan rủi ro: <b>${escapeHtml(overallLabel)}</b>`,
    ...(profile.degraded
      ? [
          `⚠️ <i>Dữ liệu nguồn tra cứu đang suy giảm/không đầy đủ (degraded) — áp dụng nguyên tắc an toàn CHẶN THANH TOÁN (HOLD).</i>`,
        ]
      : []),
    `🕒 Thời điểm đánh giá: <code>${escapeHtml(result.evaluated_at)}</code>`,
  ];

  const blocks: string[] = [];

  if (result.confirmed_signals.length > 0) {
    const lines = result.confirmed_signals
      .slice(0, 5)
      .map((sig) => formatRiskSignalLineHtml(sig));
    blocks.push(
      `🚨 <b>Cảnh báo xác nhận đang hiệu lực (${result.confirmed_signals.length}):</b>\n${lines.join("\n")}`
    );
  }

  if (result.upcoming_notices && result.upcoming_notices.length > 0) {
    const lines = result.upcoming_notices
      .slice(0, 3)
      .map((sig) => formatRiskSignalLineHtml(sig));
    blocks.push(
      `⏳ <b>Thông báo sắp có hiệu lực (${result.upcoming_notices.length}):</b>\n${lines.join("\n")}`
    );
  }

  if (result.fuzzy_candidates.length > 0) {
    const lines = result.fuzzy_candidates
      .slice(0, 3)
      .map((sig) => formatRiskSignalLineHtml(sig));
    blocks.push(
      `🔍 <b>Bản ghi trùng khớp gần đúng cần đối chiếu thủ công (${result.fuzzy_candidates.length}):</b>\n${lines.join("\n")}`
    );
  }

  const deepLinkParts: string[] = [];
  const gdtTaxpayer = sanitizeHttpUrl(
    result.official_deep_links?.gdt_taxpayer_lookup
  );
  if (gdtTaxpayer) {
    deepLinkParts.push(
      `<a href="${escapeHtml(gdtTaxpayer)}">Tra cứu NNT (Tổng cục Thuế)</a>`
    );
  }
  const gdtInvoiceRisk = sanitizeHttpUrl(
    result.official_deep_links?.gdt_invoice_risk_lookup
  );
  if (gdtInvoiceRisk) {
    deepLinkParts.push(
      `<a href="${escapeHtml(gdtInvoiceRisk)}">Hóa đơn rủi ro</a>`
    );
  }
  const gdtPublic = sanitizeHttpUrl(
    result.official_deep_links?.gdt_public_disclosure
  );
  if (gdtPublic) {
    deepLinkParts.push(
      `<a href="${escapeHtml(gdtPublic)}">Công khai thông tin</a>`
    );
  }

  const linksLine =
    deepLinkParts.length > 0 ? `🔗 Đối chiếu chính thức: ${deepLinkParts.join(" · ")}` : "";

  const disclaimerBlock =
    result.coverage_disclaimers.length > 0
      ? `ℹ️ <i>${escapeHtml(truncatePlainText(result.coverage_disclaimers.slice(0, 2).join(" "), 320))}</i>`
      : "";

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linksLine,
    disclaimerBlock,
    LEGAL_DISCLAIMER_HTML,
  ]);
}

function classifyInvoiceDecisionHtml(
  result: CheckInvoiceVendorRiskResponse
): { decisionBadge: string; note?: string } {
  const unapprovedRegime =
    result.applicable_regime !== null &&
    result.applicable_regime.gate4_approved === false;

  if (unapprovedRegime) {
    return {
      decisionBadge: `🛑 <b>CHẶN THANH TOÁN (HOLD)</b>`,
      note: `Quy tắc chế độ hóa đơn áp dụng chưa được phê duyệt Gate-4 — áp dụng chế độ an toàn fail-closed.`,
    };
  }

  if (result.temporal_verdict === "no_notice_recorded_verify_directly") {
    const summary = result.business_risk_summary;
    if (!summary || isBusinessRiskHold(summary)) {
      return {
        decisionBadge: `🛑 <b>CHẶN THANH TOÁN (HOLD)</b>`,
        note: `Hồ sơ người bán đang ở trạng thái bất thường, chưa xác minh hoặc dữ liệu nguồn bị suy giảm (degraded) — áp dụng nguyên tắc an toàn fail-closed.`,
      };
    }
    return {
      decisionBadge: `✅ <b>ĐẠT (PASS)</b>`,
    };
  }

  if (result.temporal_verdict === "issued_before_notice") {
    const noticeDateNote = result.earliest_subsequent_adverse_notice_date
      ? ` (trước mốc thông báo bất lợi sớm nhất <code>${escapeHtml(result.earliest_subsequent_adverse_notice_date)}</code>)`
      : "";
    return {
      decisionBadge: `⚠️ <b>ĐẠT (PASS — issued_before_notice)</b>`,
      note: `Hóa đơn phát hành trước thời điểm cơ quan thuế ra thông báo rủi ro${noticeDateNote}. Cần lưu đủ hồ sơ giải trình theo danh mục bên dưới trước khi hạch toán/khấu trừ.`,
    };
  }

  return {
    decisionBadge: `🛑 <b>CHẶN THANH TOÁN (HOLD)</b>`,
  };
}

/**
 * Formats `/hoadon <tax_code> <YYYY-MM-DD> [invoice_type] [amount_vnd]` output
 * (`CheckInvoiceVendorRiskResponse`) for Telegram HTML.
 */
export function formatInvoiceVendorRiskResult(
  result: CheckInvoiceVendorRiskResponse
): string {
  const { decisionBadge, note } = classifyInvoiceDecisionHtml(result);
  const verdictLabel =
    INVOICE_TEMPORAL_VERDICT_LABELS[result.temporal_verdict] ??
    result.temporal_verdict;

  const summary = result.business_risk_summary;
  const sellerProfile = summary?.entity_profile;
  const sellerOverallLabel = summary
    ? BUSINESS_RISK_OVERALL_LABELS[summary.overall_status] ??
      summary.overall_status
    : undefined;

  const headerLines = [
    `🧾 <b>Kiểm tra rủi ro hóa đơn &amp; nhà cung cấp</b>`,
    `🚦 Kết luận: ${decisionBadge}`,
    `🏷️ MST người bán: <code>${escapeHtml(result.tax_code)}</code> · Ngày hóa đơn: <code>${escapeHtml(result.invoice_date)}</code>`,
    `📌 Đánh giá theo thời điểm: <b>${escapeHtml(verdictLabel)}</b> (<code>${escapeHtml(result.temporal_verdict)}</code>)`,
    ...(result.earliest_subsequent_adverse_notice_date
      ? [
          `📅 Thông báo bất lợi sớm nhất sau ngày hóa đơn: <code>${escapeHtml(result.earliest_subsequent_adverse_notice_date)}</code>`,
        ]
      : []),
    ...(note ? [`📝 ${note}`] : []),
    ...(sellerProfile?.official_name
      ? [
          `🏛️ Người bán: <b>${escapeHtml(truncatePlainText(sellerProfile.official_name, 160))}</b>`,
        ]
      : []),
    ...(sellerProfile
      ? [
          `📊 Trạng thái hiện tại của người bán: Mã <b>${escapeHtml(sellerProfile.tax_status_code)}</b>` +
            (sellerOverallLabel ? ` · ${escapeHtml(sellerOverallLabel)}` : ""),
        ]
      : []),
  ];

  const blocks: string[] = [];

  if (result.applicable_regime) {
    if (result.applicable_regime.gate4_approved) {
      const cashlessLabel =
        CASHLESS_PROOF_LABELS[result.applicable_regime.cashless_proof_required] ??
        result.applicable_regime.cashless_proof_required;
      blocks.push(
        [
          `💳 <b>Chế độ thanh toán áp dụng:</b> ${escapeHtml(truncatePlainText(result.applicable_regime.regime_label, 160))}`,
          `• Ngưỡng không dùng tiền mặt: <b>${escapeHtml(formatVndAmount(result.applicable_regime.cashless_threshold_vnd))}</b>`,
          `• Yêu cầu chứng từ: <b>${escapeHtml(cashlessLabel)}</b>`,
        ].join("\n")
      );
    } else {
      blocks.push(
        `💳 <b>Chế độ thanh toán áp dụng:</b> ${escapeHtml(truncatePlainText(result.applicable_regime.regime_label, 160))} (<i>chưa phê duyệt Gate-4</i>)`
      );
    }
  }

  if (result.triggering_notices.length > 0) {
    const noticeLines = result.triggering_notices
      .slice(0, 4)
      .map((sig) => formatRiskSignalLineHtml(sig));
    blocks.push(
      `🚨 <b>Thông báo thuế liên quan (${result.triggering_notices.length}):</b>\n${noticeLines.join("\n")}`
    );
  }

  if (result.explanatory_dossier_checklist.length > 0) {
    const checklistLines = result.explanatory_dossier_checklist
      .slice(0, 5)
      .map((item) => {
        const level = REQUIRED_LEVEL_LABELS[item.required_level] ?? item.required_level;
        const itemNote = item.notes_vi
          ? ` — ${escapeHtml(truncatePlainText(item.notes_vi, 120))}`
          : "";
        return `• <b>[${escapeHtml(level)}]</b> ${escapeHtml(truncatePlainText(item.title_vi, 120))}${itemNote}`;
      });
    blocks.push(
      `📁 <b>Hồ sơ giải trình khuyến nghị (${result.explanatory_dossier_checklist.length}):</b>\n${checklistLines.join("\n")}`
    );
  }

  if (result.statutory_citations.length > 0) {
    const citeLines = result.statutory_citations.slice(0, 4).map((cite) => {
      return `• <b>${escapeHtml(cite.doc_number)}</b> — ${escapeHtml(truncatePlainText(cite.heading, 120))} (<code>${escapeHtml(cite.node_uri)}</code>)`;
    });
    blocks.push(`📜 <b>Căn cứ pháp lý:</b>\n${citeLines.join("\n")}`);
  }

  const warningBlock =
    result.warnings.length > 0
      ? `⚠️ <b>Cảnh báo:</b>\n${result.warnings
          .slice(0, 3)
          .map((w) => `• ${escapeHtml(truncatePlainText(w, 220))}`)
          .join("\n")}`
      : "";

  const deepLinkParts: string[] = [];
  const gdtTaxpayer = sanitizeHttpUrl(
    summary?.official_deep_links?.gdt_taxpayer_lookup
  );
  if (gdtTaxpayer) {
    deepLinkParts.push(
      `<a href="${escapeHtml(gdtTaxpayer)}">Tra cứu NNT (Tổng cục Thuế)</a>`
    );
  }
  const gdtInvoiceRisk = sanitizeHttpUrl(
    summary?.official_deep_links?.gdt_invoice_risk_lookup
  );
  if (gdtInvoiceRisk) {
    deepLinkParts.push(
      `<a href="${escapeHtml(gdtInvoiceRisk)}">Hóa đơn rủi ro</a>`
    );
  }
  const linksLine =
    deepLinkParts.length > 0 ? `🔗 Đối chiếu chính thức: ${deepLinkParts.join(" · ")}` : "";

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linksLine,
    warningBlock,
    LEGAL_DISCLAIMER_HTML,
  ]);
}

export interface TemplateFormatOptions {
  apiBaseUrl?: string;
}

function formatTemplateSummaryItemHtml(
  item: TemplateItem,
  index: number,
  options?: TemplateFormatOptions
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    escapeHtml(item.effectiveness_status);
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[item.source_type] ?? item.source_type;
  const formCodePart = item.form_code
    ? ` (<code>${escapeHtml(truncatePlainText(item.form_code, 60))}</code>)`
    : "";
  const fileTypePart = item.file_type
    ? ` · <code>${escapeHtml(item.file_type.toUpperCase())}</code>`
    : "";
  const detailCmd =
    item.source_type === "curated_contract" ? "hopdong" : "bieumau";

  const lines: string[] = [
    `<b>${index + 1}. ${escapeHtml(truncatePlainText(item.title, 120))}</b>${formCodePart}`,
    `   ${statusLabel} · ${escapeHtml(sourceLabel)}${fileTypePart}`,
    `   ID: <code>${escapeHtml(item.id)}</code> (chi tiết: <code>/${detailCmd} ${escapeHtml(item.id)}</code>)`,
  ];

  const metaParts: string[] = [];
  if (item.issuing_body) {
    metaParts.push(escapeHtml(truncatePlainText(item.issuing_body, 100)));
  }
  if (item.legal_basis_doc_number) {
    metaParts.push(`Căn cứ: <code>${escapeHtml(truncatePlainText(item.legal_basis_doc_number, 64))}</code>`);
  }
  if (metaParts.length > 0) {
    lines.push(`   🏛️ ${metaParts.join(" · ")}`);
  }

  if (item.summary) {
    lines.push(`   📌 ${escapeHtml(truncatePlainText(item.summary, 180))}`);
  }

  const linkParts: string[] = [];
  if (item.download_url) {
    const verifiedGovUrl = sanitizeOfficialGovUrl(item.download_url);
    if (verifiedGovUrl) {
      linkParts.push(
        `<a href="${escapeHtml(verifiedGovUrl)}">Tải biểu mẫu chính thức</a>`
      );
    } else {
      linkParts.push(
        `<i>(URL tải không thuộc *.gov.vn / vbpl.vn / quochoi.vn — đã ẩn)</i>`
      );
    }
  }
  if (item.docx_download_path) {
    const verifiedDocxUrl = resolvePinnedDocxDownloadUrl(
      item.docx_download_path,
      options?.apiBaseUrl
    );
    if (verifiedDocxUrl) {
      linkParts.push(`<a href="${escapeHtml(verifiedDocxUrl)}">Tải file .docx</a>`);
    } else {
      linkParts.push(`<i>(Đường dẫn .docx không hợp lệ — đã ẩn)</i>`);
    }
  }
  if (linkParts.length > 0) {
    lines.push(`   🔗 ${linkParts.join(" · ")}`);
  }

  return lines.join("\n");
}

/**
 * Formats `/bieumau <query>` search output (`TemplatesListResponse`) for Telegram HTML.
 */
export function formatTemplatesSearchResult(
  query: string,
  response: TemplatesListResponse,
  options?: TemplateFormatOptions
): string {
  const header = [
    `📄 <b>Tra cứu biểu mẫu pháp lý:</b> “${escapeHtml(truncatePlainText(query, 160))}”`,
    `📚 Tìm thấy <b>${response.pagination.total_items}</b> biểu mẫu (hiển thị ${response.items.length}) · Mốc: <code>${escapeHtml(response.as_of_date)}</code>`,
  ].join("\n");

  if (response.items.length === 0) {
    const emptyBody = [
      `Không tìm thấy biểu mẫu phù hợp với từ khóa này.`,
      `Thử từ khóa ngắn hơn hoặc dùng <code>/hopdong &lt;từ khóa&gt;</code> để tìm hợp đồng mẫu (.docx).`,
    ].join("\n");
    return ensureTelegramMaxLength(
      [header, emptyBody, LEGAL_DISCLAIMER_HTML].join("\n\n")
    );
  }

  const itemBlocks = response.items.map((item, idx) =>
    formatTemplateSummaryItemHtml(item, idx, options)
  );
  return assembleWithBudget(header, itemBlocks, [LEGAL_DISCLAIMER_HTML]);
}

/**
 * Formats `/bieumau <id>` detail output (`TemplateDetail`) for Telegram HTML.
 */
export function formatTemplateDetailResult(
  detail: TemplateDetail,
  options?: TemplateFormatOptions
): string {
  if (detail.source_type === "curated_contract") {
    return formatContractTemplateDetailResult(detail, options);
  }

  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[detail.effectiveness_status] ??
    escapeHtml(detail.effectiveness_status);
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[detail.source_type] ?? detail.source_type;

  const idLineParts = [`🆔 ID: <code>${escapeHtml(detail.id)}</code>`];
  if (detail.form_code) {
    idLineParts.push(
      `Mã mẫu: <code>${escapeHtml(truncatePlainText(detail.form_code, 60))}</code>`
    );
  }

  const domainParts = [
    `🏷️ Lĩnh vực: <b>${escapeHtml(truncatePlainText(detail.domain, 100))}</b>`,
  ];
  if (detail.file_type) {
    domainParts.push(`Định dạng: <code>${escapeHtml(detail.file_type.toUpperCase())}</code>`);
  }

  const headerLines = [
    `📄 <b>${escapeHtml(truncatePlainText(detail.title, 200))}</b>`,
    `📌 Trạng thái: <b>${statusLabel}</b> · Phân loại: <b>${escapeHtml(sourceLabel)}</b>`,
    idLineParts.join(" · "),
    domainParts.join(" · "),
    ...(detail.issuing_body
      ? [
          `🏛️ Cơ quan ban hành: ${escapeHtml(truncatePlainText(detail.issuing_body, 140))}`,
        ]
      : []),
    ...(detail.procedure_name
      ? [
          `🗂️ Thủ tục hành chính: ${escapeHtml(truncatePlainText(detail.procedure_name, 160))}` +
            (detail.procedure_code
              ? ` (<code>${escapeHtml(truncatePlainText(detail.procedure_code, 60))}</code>)`
              : ""),
        ]
      : []),
    `📅 Mốc đối chiếu: <code>${escapeHtml(detail.as_of_date)}</code>`,
  ];

  const blocks: string[] = [];

  if (detail.summary) {
    blocks.push(
      `📋 <b>Mô tả:</b>\n${escapeHtml(truncatePlainText(detail.summary, 400))}`
    );
  }

  if (detail.preview_text) {
    blocks.push(
      `📝 <b>Trích đoạn nội dung:</b>\n${escapeHtml(truncatePlainText(detail.preview_text, 600))}`
    );
  }

  if (detail.legal_bases && detail.legal_bases.length > 0) {
    const basisLines = detail.legal_bases.slice(0, 5).map((basis) => {
      const basisStatus =
        TEMPLATE_EFFECTIVENESS_LABELS[basis.effectiveness_status] ??
        escapeHtml(basis.effectiveness_status);
      return `• <b>${escapeHtml(basis.doc_number)}</b> — ${escapeHtml(truncatePlainText(basis.doc_title, 120))} (${basisStatus}, <code>${escapeHtml(basis.doc_uri)}</code>)`;
    });
    blocks.push(
      `📜 <b>Căn cứ pháp lý (${detail.legal_bases.length}):</b>\n${basisLines.join("\n")}`
    );
  } else if (detail.legal_basis_doc_number) {
    const uriSuffix = detail.legal_basis_doc_uri
      ? ` (<code>${escapeHtml(detail.legal_basis_doc_uri)}</code>)`
      : "";
    blocks.push(
      `📜 <b>Căn cứ pháp lý:</b>\n• <b>${escapeHtml(detail.legal_basis_doc_number)}</b>${uriSuffix}`
    );
  }

  const linkParts: string[] = [];
  let verifiedDownloadUrl: string | null = null;
  if (detail.download_url) {
    verifiedDownloadUrl = sanitizeOfficialGovUrl(detail.download_url);
    if (verifiedDownloadUrl) {
      linkParts.push(
        `<a href="${escapeHtml(verifiedDownloadUrl)}">Tải biểu mẫu chính thức</a>`
      );
    } else {
      linkParts.push(
        `<i>(URL tải không thuộc *.gov.vn / vbpl.vn / quochoi.vn — đã ẩn để bảo vệ người dùng)</i>`
      );
    }
  }

  if (detail.source_url) {
    const verifiedSourceUrl = sanitizeOfficialGovUrl(detail.source_url);
    if (verifiedSourceUrl) {
      if (verifiedSourceUrl !== verifiedDownloadUrl) {
        linkParts.push(
          `<a href="${escapeHtml(verifiedSourceUrl)}">Nguồn chính thức</a>`
        );
      }
    } else {
      linkParts.push(
        `<i>(URL nguồn không thuộc *.gov.vn / vbpl.vn / quochoi.vn — đã ẩn)</i>`
      );
    }
  }

  const linksLine = linkParts.length > 0 ? `🔗 ${linkParts.join(" · ")}` : "";

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linksLine,
    LEGAL_DISCLAIMER_HTML,
  ]);
}

function formatContractSummaryItemHtml(
  item: TemplateItem,
  index: number,
  options?: TemplateFormatOptions
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    escapeHtml(item.effectiveness_status);
  const langLabel = item.language
    ? ` · ${escapeHtml(TEMPLATE_LANGUAGE_LABELS[item.language] ?? item.language)}`
    : "";
  const categoryPart = item.category
    ? ` · <code>${escapeHtml(truncatePlainText(item.category, 60))}</code>`
    : "";

  const lines: string[] = [
    `<b>${index + 1}. ${escapeHtml(truncatePlainText(item.title, 120))}</b>`,
    `   ${statusLabel}${langLabel}${categoryPart}`,
    `   ID: <code>${escapeHtml(item.id)}</code> (chi tiết: <code>/hopdong ${escapeHtml(item.id)}</code>)`,
  ];

  if (item.summary) {
    lines.push(`   📌 ${escapeHtml(truncatePlainText(item.summary, 180))}`);
  }

  if (item.placeholders && item.placeholders.length > 0) {
    const preview = item.placeholders
      .slice(0, 4)
      .map((p) => `<code>${escapeHtml(truncatePlainText(p, 50))}</code>`)
      .join(", ");
    const extra =
      item.placeholders.length > 4
        ? ` <i>(+${item.placeholders.length - 4})</i>`
        : "";
    lines.push(`   🧩 Trường cần điền: ${preview}${extra}`);
  }

  if (item.compliance_notes && item.compliance_notes.length > 0) {
    const firstNote = item.compliance_notes[0]!;
    lines.push(`   ⚠️ ${escapeHtml(truncatePlainText(firstNote, 160))}`);
  }

  if (item.docx_download_path) {
    const verifiedDocxUrl = resolvePinnedDocxDownloadUrl(
      item.docx_download_path,
      options?.apiBaseUrl
    );
    if (verifiedDocxUrl) {
      lines.push(
        `   📥 <a href="${escapeHtml(verifiedDocxUrl)}">Tải hợp đồng mẫu (.docx)</a>`
      );
    } else {
      lines.push(`   <i>(Đường dẫn tải .docx không hợp lệ — đã ẩn)</i>`);
    }
  }

  return lines.join("\n");
}

/**
 * Formats `/hopdong <query>` search output (`TemplatesListResponse` filtered to `curated_contract`) for Telegram HTML.
 */
export function formatContractTemplatesSearchResult(
  query: string,
  response: TemplatesListResponse,
  options?: TemplateFormatOptions
): string {
  const header = [
    `📑 <b>Tra cứu hợp đồng mẫu (.docx):</b> “${escapeHtml(truncatePlainText(query, 160))}”`,
    `📚 Tìm thấy <b>${response.pagination.total_items}</b> hợp đồng mẫu (hiển thị ${response.items.length}) · Mốc: <code>${escapeHtml(response.as_of_date)}</code>`,
  ].join("\n");

  if (response.items.length === 0) {
    const emptyBody = [
      `Không tìm thấy hợp đồng mẫu nào khớp với từ khóa này.`,
      `Thử từ khóa ngắn hơn (vd: <code>/hopdong lao động</code>, <code>/hopdong thuê nhà</code>) hoặc tìm biểu mẫu hành chính bằng <code>/bieumau &lt;từ khóa&gt;</code>.`,
    ].join("\n");
    return ensureTelegramMaxLength(
      [header, emptyBody, LEGAL_DISCLAIMER_HTML].join("\n\n")
    );
  }

  const itemBlocks = response.items.map((item, idx) =>
    formatContractSummaryItemHtml(item, idx, options)
  );
  return assembleWithBudget(header, itemBlocks, [LEGAL_DISCLAIMER_HTML]);
}

/**
 * Formats `/hopdong curated:<slug>` detail output (`TemplateDetail`) for Telegram HTML,
 * including placeholders, compliance notes, legal bases, and pinned-origin `.docx` download link.
 */
export function formatContractTemplateDetailResult(
  detail: TemplateDetail,
  options?: TemplateFormatOptions
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[detail.effectiveness_status] ??
    escapeHtml(detail.effectiveness_status);
  const langPart = detail.language
    ? ` · Ngôn ngữ: <b>${escapeHtml(TEMPLATE_LANGUAGE_LABELS[detail.language] ?? detail.language)}</b>`
    : "";
  const categoryPart = detail.category
    ? ` · Danh mục: <code>${escapeHtml(truncatePlainText(detail.category, 60))}</code>`
    : "";

  const headerLines = [
    `📑 <b>${escapeHtml(truncatePlainText(detail.title, 200))}</b>`,
    `📌 Trạng thái: <b>${statusLabel}</b>${langPart}`,
    `🆔 ID: <code>${escapeHtml(detail.id)}</code>${categoryPart}`,
    `📅 Mốc đối chiếu: <code>${escapeHtml(detail.as_of_date)}</code>`,
  ];

  const blocks: string[] = [];

  if (detail.summary) {
    blocks.push(
      `📋 <b>Mô tả:</b>\n${escapeHtml(truncatePlainText(detail.summary, 400))}`
    );
  }

  if (detail.placeholders && detail.placeholders.length > 0) {
    const shown = detail.placeholders
      .slice(0, 15)
      .map((p) => `<code>${escapeHtml(truncatePlainText(p, 80))}</code>`)
      .join(", ");
    const remaining =
      detail.placeholders.length > 15
        ? ` <i>(+${detail.placeholders.length - 15} trường khác)</i>`
        : "";
    blocks.push(
      `🧩 <b>Trường cần điền (${detail.placeholders.length}):</b>\n${shown}${remaining}`
    );
  }

  if (detail.compliance_notes && detail.compliance_notes.length > 0) {
    const noteLines = detail.compliance_notes
      .slice(0, 6)
      .map((note) => `• ${escapeHtml(truncatePlainText(note, 220))}`);
    blocks.push(
      `⚠️ <b>Lưu ý tuân thủ (${detail.compliance_notes.length}):</b>\n${noteLines.join("\n")}`
    );
  }

  if (detail.sections && detail.sections.length > 0) {
    const sectionLines = detail.sections
      .slice(0, 6)
      .map((sec) => `• ${escapeHtml(truncatePlainText(sec.heading, 120))}`);
    blocks.push(
      `📂 <b>Cấu trúc điều khoản (${detail.sections.length} mục):</b>\n${sectionLines.join("\n")}`
    );
  }

  if (detail.curated_legal_bases && detail.curated_legal_bases.length > 0) {
    const basisLines = detail.curated_legal_bases.slice(0, 5).map((basis) => {
      const articlePart = basis.articles
        ? ` (${escapeHtml(truncatePlainText(basis.articles, 60))})`
        : "";
      return `• <b>${escapeHtml(basis.doc_number)}</b>${articlePart} — ${escapeHtml(truncatePlainText(basis.title, 120))} (<code>${escapeHtml(basis.doc_uri)}</code>)`;
    });
    blocks.push(
      `📜 <b>Căn cứ pháp lý (${detail.curated_legal_bases.length}):</b>\n${basisLines.join("\n")}`
    );
  } else if (detail.legal_bases && detail.legal_bases.length > 0) {
    const basisLines = detail.legal_bases.slice(0, 5).map((basis) => {
      return `• <b>${escapeHtml(basis.doc_number)}</b> — ${escapeHtml(truncatePlainText(basis.doc_title, 120))} (<code>${escapeHtml(basis.doc_uri)}</code>)`;
    });
    blocks.push(
      `📜 <b>Căn cứ pháp lý (${detail.legal_bases.length}):</b>\n${basisLines.join("\n")}`
    );
  }

  const linkParts: string[] = [];
  if (detail.docx_download_path) {
    const verifiedDocxUrl = resolvePinnedDocxDownloadUrl(
      detail.docx_download_path,
      options?.apiBaseUrl
    );
    if (verifiedDocxUrl) {
      linkParts.push(
        `📥 <a href="${escapeHtml(verifiedDocxUrl)}">Tải hợp đồng mẫu (.docx)</a>`
      );
    } else {
      linkParts.push(
        `<i>(Đường dẫn tải .docx không hợp lệ hoặc API origin không phải HTTPS — đã ẩn)</i>`
      );
    }
  }

  if (detail.source_url) {
    const verifiedSourceUrl = sanitizeOfficialGovUrl(detail.source_url);
    if (verifiedSourceUrl) {
      linkParts.push(
        `🔗 <a href="${escapeHtml(verifiedSourceUrl)}">Nguồn chính thức</a>`
      );
    } else {
      linkParts.push(
        `<i>(URL nguồn không thuộc *.gov.vn / vbpl.vn / quochoi.vn — đã ẩn)</i>`
      );
    }
  }

  const linksLine = linkParts.join(" · ");

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    linksLine,
    LEGAL_DISCLAIMER_HTML,
  ]);
}

function isVbhnCatalogItem(item: BrowseCatalogItem): boolean {
  return item.doc_type === "vbhn" || /\bVBHN\b/i.test(item.doc_number);
}

function formatCatalogItemHtml(item: BrowseCatalogItem, index: number): string {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_status] ?? item.effectiveness_status;
  const isVbhn = isVbhnCatalogItem(item);
  const typeLabel = item.doc_type_label?.trim() || item.doc_type;
  const lines: string[] = [
    `<b>${index + 1}. ${escapeHtml(item.doc_number)}</b> — ${escapeHtml(truncatePlainText(item.title, 180))}`,
    `📌 ${escapeHtml(typeLabel)} · <b>${escapeHtml(statusLabel)}</b>`,
  ];

  const metaParts: string[] = [];
  if (item.issuer) {
    metaParts.push(`🏛️ ${escapeHtml(truncatePlainText(item.issuer, 90))}`);
  }
  if (item.issued_date) {
    metaParts.push(`Ban hành: <code>${escapeHtml(item.issued_date)}</code>`);
  }
  if (item.effective_date) {
    metaParts.push(`Hiệu lực: <code>${escapeHtml(item.effective_date)}</code>`);
  }
  if (metaParts.length > 0) {
    lines.push(metaParts.join(" · "));
  }

  lines.push(`🆔 <code>${escapeHtml(item.doc_uri)}</code>`);

  if (isVbhn) {
    lines.push(
      `📎 <i>Lưu ý VBHN (văn bản hợp nhất — không phải VBQPPL độc lập): Chỉ dùng để tham khảo hợp nhất nội dung, không thay thế văn bản quy phạm pháp luật gốc và không có giá trị hiệu lực độc lập.</i>`
    );
  }

  const linkParts: string[] = [
    `🔗 <a href="${escapeHtml(buildLuatAppUrl(item.doc_number || item.doc_uri))}">Luat.app</a>`,
  ];
  if (item.official_url) {
    const safeOfficialUrl = sanitizeCatalogOfficialUrl(item.official_url);
    if (safeOfficialUrl) {
      linkParts.push(
        `🌐 <a href="${escapeHtml(safeOfficialUrl)}">Nguồn chính thức</a>`
      );
    } else {
      linkParts.push(
        `<i>(URL nguồn không thuộc *.gov.vn / vbpl.vn / quochoi.vn / chinhphu.vn — đã ẩn)</i>`
      );
    }
  }
  lines.push(linkParts.join(" · "));

  return lines.join("\n");
}

/**
 * Formats `/danhmuc <q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]` output (`BrowseCatalogOutput`)
 * for Telegram HTML, prepending a prominent degraded banner when `result.degraded === true`.
 */
export function formatCatalogResult(
  params: BrowseCatalogInput,
  result: BrowseCatalogOutput
): string {
  const filterParts: string[] = [];
  if (params.domain) {
    filterParts.push(`domain:<code>${escapeHtml(params.domain)}</code>`);
  }
  if (params.doc_type) {
    filterParts.push(`loai:<code>${escapeHtml(params.doc_type)}</code>`);
  }
  if (params.year !== undefined) {
    filterParts.push(`nam:<code>${escapeHtml(String(params.year))}</code>`);
  }

  const headerLines: string[] = [];
  if (result.degraded === true) {
    headerLines.push(CATALOG_DEGRADED_BANNER_HTML, "");
  }

  if (params.q) {
    headerLines.push(
      `📚 <b>Danh mục văn bản pháp luật:</b> “${escapeHtml(truncatePlainText(params.q, 160))}”`
    );
  } else {
    headerLines.push(`📚 <b>Danh mục văn bản pháp luật</b>`);
  }

  if (filterParts.length > 0) {
    headerLines.push(`🏷️ Bộ lọc: ${filterParts.join(" · ")}`);
  }

  const totalItems = result.pagination.total_items;
  const page = result.pagination.page;
  const totalPages = Math.max(1, result.pagination.total_pages);
  headerLines.push(
    `📅 Mốc hiệu lực: <code>${escapeHtml(result.as_of_date)}</code> · Tổng: <b>${totalItems}</b> văn bản (Trang ${page}/${totalPages})`
  );

  const header = headerLines.join("\n");

  if (result.items.length === 0) {
    const fallbackQuery = params.q || params.domain || "";
    const emptyBody = [
      `Không tìm thấy văn bản pháp luật nào phù hợp với điều kiện lọc trong danh mục.`,
      `Bạn có thể bỏ bớt bộ lọc (<code>domain:</code>, <code>loai:</code>, <code>nam:</code>), thử từ khóa rộng hơn hoặc tra cứu trực tiếp tại <a href="${escapeHtml(buildLuatAppUrl(fallbackQuery))}">luat.app</a>.`,
    ].join("\n");
    return ensureTelegramMaxLength(
      [header, emptyBody, LEGAL_DISCLAIMER_HTML].join("\n\n")
    );
  }

  const itemBlocks = result.items.map((item, idx) =>
    formatCatalogItemHtml(item, idx)
  );
  return assembleWithBudget(header, itemBlocks, [LEGAL_DISCLAIMER_HTML]);
}

const HS_ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const HS_WHITESPACE_RE = /\s/;
const MAX_HS_SOURCE_URL_LENGTH = 2048;

/**
 * Sanitizes an HS tariff source URL (HTTPS-only, non-empty hostname, no credentials,
 * default port, no ASCII control chars or whitespace, length <= 2048).
 */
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

/**
 * Builds a verified `https://luat.app/hs-code` link.
 */
export function buildLuatHsCodeUrl(codeOrQuery?: string): string {
  const cleaned = codeOrQuery?.trim();
  if (!cleaned) {
    return LUAT_HS_CODE_URL;
  }
  return `${LUAT_HS_CODE_URL}?q=${encodeURIComponent(cleaned.slice(0, 120))}`;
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

function formatHsSummaryItemHtml(item: HsCodeSummary, index: number): string {
  const codeDisplay = item.code_formatted || item.code;
  const descVi = truncatePlainText(item.description_vi, 160);
  const rateParts: string[] = [];
  if (item.mfn_rate_pct !== undefined || item.mfn_rate_text) {
    rateParts.push(
      `MFN: <b>${escapeHtml(formatHsRateValue(item.mfn_rate_pct, item.mfn_rate_text))}</b>`
    );
  }
  if (item.best_fta_regime) {
    const ftaRate = formatHsRateValue(
      item.best_fta_rate_pct,
      item.best_fta_rate_text
    );
    const coNote = item.best_fta_co_form
      ? ` (C/O ${escapeHtml(item.best_fta_co_form)})`
      : "";
    rateParts.push(
      `FTA tốt nhất: <b>${escapeHtml(item.best_fta_regime)} ${escapeHtml(ftaRate)}</b>${coNote}`
    );
  }
  const linkParts = [
    `<a href="${escapeHtml(buildLuatHsCodeUrl(item.code))}">Luat.app HS Code</a>`,
  ];
  const safeSourceUrl = sanitizeHsSourceUrl(item.source_url);
  if (safeSourceUrl) {
    linkParts.push(`<a href="${escapeHtml(safeSourceUrl)}">Nguồn biểu thuế</a>`);
  }
  return [
    `<b>${index + 1}. <code>${escapeHtml(codeDisplay)}</code></b> (Chương ${escapeHtml(item.chapter)}) — ${escapeHtml(descVi)}`,
    ...(rateParts.length > 0 ? [`   ${rateParts.join(" · ")}`] : []),
    `   🔗 ${linkParts.join(" · ")}`,
  ].join("\n");
}

/**
 * Formats `/hs <keyword>` search output (`HsCodeSearchResponse`) for Telegram HTML.
 */
export function formatHsSearchResult(
  query: string,
  result: HsCodeSearchResponse
): string {
  const header = [
    `📦 <b>Tra cứu mã HS &amp; biểu thuế:</b> “${escapeHtml(truncatePlainText(query, 140))}”`,
    `📚 Tìm thấy <b>${result.total}</b> mã HS (hiển thị ${result.items.length})${result.as_of ? ` · Mốc: <code>${escapeHtml(result.as_of)}</code>` : ""}`,
  ].join("\n");

  if (result.items.length === 0) {
    return ensureTelegramMaxLength(
      [
        header,
        `Không tìm thấy mã HS phù hợp. Hãy thử từ khóa tiếng Việt/tiếng Anh khác hoặc tra cứu tại <a href="${escapeHtml(buildLuatHsCodeUrl(query))}">luat.app/hs-code</a>.`,
        HS_TARIFF_DISCLAIMER_HTML,
      ].join("\n\n")
    );
  }

  const itemBlocks = result.items.map((item, idx) =>
    formatHsSummaryItemHtml(item, idx)
  );
  return assembleWithBudget(header, itemBlocks, [HS_TARIFF_DISCLAIMER_HTML]);
}

function formatHsRateLineHtml(rate: HsTariffRate): string {
  const value = formatHsRateValue(rate.rate_pct, rate.rate_text);
  const extras: string[] = [];
  if (rate.co_form) {
    extras.push(`C/O ${escapeHtml(rate.co_form)}`);
  }
  if (rate.effective_year) {
    extras.push(`năm ${rate.effective_year}`);
  }
  const suffix = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  return `• <code>${escapeHtml(rate.regime)}</code>: <b>${escapeHtml(value)}</b>${suffix}`;
}

/**
 * Formats `/hs <code > [regime]` detail output (`HsCodeDetail`) for Telegram HTML.
 */
export function formatHsDetailResult(
  detail: HsCodeDetail,
  requestedRegime?: HsTariffRegime
): string {
  const codeDisplay = detail.code_formatted || detail.code;
  const headerLines = [
    `📦 <b>Chi tiết mã HS <code>${escapeHtml(codeDisplay)}</code></b> (Chương ${escapeHtml(detail.chapter)} · Cấp ${detail.level} số)`,
    `<b>Mô tả (VI):</b> ${escapeHtml(truncatePlainText(detail.description_vi, 280))}`,
    ...(detail.description_en
      ? [`<b>Mô tả (EN):</b> ${escapeHtml(truncatePlainText(detail.description_en, 220))}`]
      : []),
    ...(detail.unit_vi
      ? [`📏 Đơn vị tính: <b>${escapeHtml(truncatePlainText(detail.unit_vi, 60))}</b>`]
      : []),
    ...(detail.as_of
      ? [`📅 Mốc áp dụng: <code>${escapeHtml(detail.as_of)}</code>`]
      : []),
  ];

  const blocks: string[] = [];
  if (detail.best_preferential_rate) {
    const best = detail.best_preferential_rate;
    const bestVal = formatHsRateValue(best.rate_pct, best.rate_text);
    blocks.push(
      `⭐ <b>Ưu đãi FTA tốt nhất:</b> <code>${escapeHtml(best.regime)}</code> — <b>${escapeHtml(bestVal)}</b>${best.co_form ? ` (C/O ${escapeHtml(best.co_form)})` : ""}`
    );
  }

  const matchedRates = requestedRegime
    ? detail.rates.filter((r) => r.regime === requestedRegime)
    : detail.rates.slice(0, 12);
  if (requestedRegime && matchedRates.length === 0) {
    blocks.push(
      `ℹ️ Không có dữ liệu biểu thuế <code>${escapeHtml(requestedRegime)}</code> cho mã HS này.`
    );
    if (detail.rates.length > 0) {
      const shown = detail.rates.slice(0, 12);
      const omitted = detail.rates.length - shown.length;
      blocks.push(
        [
          `<b>Biểu thuế hiện có (${detail.rates.length} biểu thuế):</b>`,
          ...shown.map(formatHsRateLineHtml),
          ...(omitted > 0
            ? [`<i>… và ${omitted} biểu thuế khác — xem tại <a href="${escapeHtml(buildLuatHsCodeUrl(detail.code))}">luat.app/hs-code</a></i>`]
            : []),
        ].join("\n")
      );
    }
  } else if (matchedRates.length > 0) {
    const title = requestedRegime
      ? `<b>Biểu thuế (${escapeHtml(requestedRegime)}):</b>`
      : `<b>Biểu thuế nhập khẩu / FTA (${detail.rates.length} biểu thuế):</b>`;
    const omitted = !requestedRegime ? detail.rates.length - matchedRates.length : 0;
    blocks.push(
      [
        title,
        ...matchedRates.map(formatHsRateLineHtml),
        ...(omitted > 0
          ? [`<i>… và ${omitted} biểu thuế khác — xem tại <a href="${escapeHtml(buildLuatHsCodeUrl(detail.code))}">luat.app/hs-code</a></i>`]
          : []),
      ].join("\n")
    );
  } else {
    blocks.push(`ℹ️ Chưa có dữ liệu biểu thuế cho mã HS này.`);
  }

  const linkParts = [
    `<a href="${escapeHtml(buildLuatHsCodeUrl(detail.code))}">Tra cứu đầy đủ tại luat.app/hs-code</a>`,
  ];
  const safeSourceUrl = sanitizeHsSourceUrl(detail.source_url);
  if (safeSourceUrl) {
    linkParts.push(`<a href="${escapeHtml(safeSourceUrl)}">Nguồn biểu thuế</a>`);
  }

  return assembleWithBudget(headerLines.join("\n"), blocks, [
    `🔗 ${linkParts.join(" · ")}`,
    HS_TARIFF_DISCLAIMER_HTML,
  ]);
}

/**
 * Formats `/hs <code > <cif> <regime>` or `/hs calc ...` output (`HsTariffCalculateResponse`) for Telegram HTML.
 */
export function formatHsCalculateResult(
  result: HsTariffCalculateResponse
): string {
  const codeDisplay = result.code_formatted || result.hs_code;
  const cifDisplay =
    result.currency === "USD"
      ? `${escapeHtml(result.cif_value.toLocaleString("en-US"))} USD (= ${escapeHtml(formatVndInteger(result.cif_value_vnd))} VND${result.exchange_rate_vnd ? ` @ ${escapeHtml(formatVndInteger(result.exchange_rate_vnd))}` : ""})`
      : `${escapeHtml(formatVndInteger(result.cif_value_vnd))} VND`;
  const importDutyRate = formatHsRateValue(
    result.import_duty_rate_pct,
    result.import_duty_rate_text
  );
  const vatRate = formatHsRateValue(result.vat_rate_pct, result.vat_rate_text);

  const lines = [
    `🧮 <b>Ước tính thuế nhập khẩu — Mã HS <code>${escapeHtml(codeDisplay)}</code></b>`,
    escapeHtml(truncatePlainText(result.description_vi, 220)),
    `• Biểu thuế: <code>${escapeHtml(result.regime)}</code>${result.co_form ? ` (C/O ${escapeHtml(result.co_form)})` : ""} · Mốc: <code>${escapeHtml(result.as_of)}</code>`,
    `• Trị giá CIF: <b>${cifDisplay}</b>`,
    `• Thuế nhập khẩu (${escapeHtml(importDutyRate)}): <b>${escapeHtml(formatVndInteger(result.import_duty_vnd))} VND</b>`,
    ...(result.sct_rate_pct !== null && result.sct_rate_pct !== undefined
      ? [
          `• Thuế TTĐB (${escapeHtml(String(result.sct_rate_pct))}%): <b>${escapeHtml(formatVndInteger(result.sct_vnd))} VND</b>`,
        ]
      : []),
    `• Thuế GTGT (${escapeHtml(vatRate)}): <b>${escapeHtml(formatVndInteger(result.vat_vnd))} VND</b>`,
    `• <b>Tổng thuế ước tính: ${escapeHtml(formatVndInteger(result.total_tax_vnd))} VND</b>`,
    `• <b>Tổng chi phí sau thuế (Landed cost): ${escapeHtml(formatVndInteger(result.landed_cost_vnd))} VND</b>`,
    ...(result.notes
      ? [`• Ghi chú: ${escapeHtml(truncatePlainText(result.notes, 200))}`]
      : []),
    `🔗 <a href="${escapeHtml(buildLuatHsCodeUrl(result.hs_code))}">Tra cứu đầy đủ tại luat.app/hs-code</a>`,
  ];

  return ensureTelegramMaxLength(
    [lines.join("\n"), HS_TARIFF_DISCLAIMER_HTML].join("\n\n")
  );
}

const PROCEDURE_DRIFT_SEVERITY_LABELS: Record<ProcedureDriftSeverity, string> = {
  expired: "⛔ HẾT HIỆU LỰC (expired)",
  partially_repealed: "🟠 BÃI BỎ MỘT PHẦN (partially_repealed)",
  amended: "🟡 ĐÃ SỬA ĐỔI / BỔ SUNG (amended)",
  not_yet_effective: "⏳ CHƯA CÓ HIỆU LỰC (not_yet_effective)",
};

const PROCEDURE_ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const PROCEDURE_WHITESPACE_RE = /\s/;
const MAX_DVCQG_URL_LENGTH = 2048;

/**
 * Strictly validates a DVCQG Administrative Procedure code or canonical slug.
 */
export function isValidProcedureCodeOrSlug(raw: string): boolean {
  if (typeof raw !== "string" || PROCEDURE_ASCII_CONTROL_RE.test(raw)) {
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
    PROCEDURE_WHITESPACE_RE.test(trimmed)
  ) {
    return false;
  }
  return PROCEDURE_CODE_OR_SLUG_RE.test(trimmed);
}

/**
 * Strictly allowlists canonical `https://dichvucong.gov.vn/...` URLs.
 */
export function sanitizeDvcqgSourceUrl(
  raw: string | null | undefined
): string | null {
  if (typeof raw !== "string" || PROCEDURE_ASCII_CONTROL_RE.test(raw)) {
    return null;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_DVCQG_URL_LENGTH ||
    PROCEDURE_WHITESPACE_RE.test(trimmed)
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
    ? truncatePlainText(fee.description.trim(), 80)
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

function formatProcedureMethodLineHtml(
  method: ProcedureExecutionMethod
): string {
  const timePart =
    typeof method.processing_time === "number" &&
    Number.isFinite(method.processing_time)
      ? `${method.processing_time}${method.processing_time_unit ? ` ${method.processing_time_unit}` : ""}`
      : method.description?.trim()
        ? truncatePlainText(method.description.trim(), 70)
        : "Theo quy định";
  const feeParts =
    method.fees.length > 0
      ? method.fees.slice(0, 3).map(formatProcedureFeeSummary).join("; ")
      : "Chưa ghi nhận phí";
  return `• <b>${escapeHtml(truncatePlainText(method.submission_method, 60))}</b> — Thời hạn: ${escapeHtml(timePart)} · ${escapeHtml(feeParts)}`;
}

function formatProcedureDriftLineHtml(basis: ProcedureLegalBasis): string {
  const sev = basis.drift_severity
    ? (PROCEDURE_DRIFT_SEVERITY_LABELS[basis.drift_severity] ??
      basis.drift_severity)
    : "⚠️ Cần rà soát hiệu lực";
  const ref = basis.doc_number || basis.raw_code || basis.title;
  const msg = basis.drift_message?.trim()
    ? ` — ${escapeHtml(truncatePlainText(basis.drift_message.trim(), 120))}`
    : "";
  return `• <code>${escapeHtml(truncatePlainText(ref, 60))}</code>: ${escapeHtml(sev)}${msg}`;
}

/**
 * Formats `/thutuc <query>` search output (`ProcedureSearchResponse`) for Telegram HTML.
 */
export function formatProcedureSearchResult(
  queryLabel: string,
  response: ProcedureSearchResponse
): string {
  const total = response.pagination.total_items;
  const header = [
    `🏛️ <b>Kết quả tra cứu TTHC:</b> “${escapeHtml(truncatePlainText(queryLabel, 140))}”`,
    `📊 Tìm thấy <b>${total}</b> thủ tục (trang ${response.pagination.page}/${Math.max(1, response.pagination.total_pages)})`,
  ].join("\n");

  if (response.items.length === 0) {
    return ensureTelegramMaxLength(
      [
        header,
        `Không tìm thấy thủ tục hành chính phù hợp trên hệ thống DVCQG.`,
        `Gợi ý: Thử từ khóa ngắn gọn hơn (vd: <code>/thutuc đăng ký doanh nghiệp</code>) hoặc nhập trực tiếp mã TTHC (vd: <code>/thutuc 2.002043.H26</code>).`,
        PROCEDURE_DISCLAIMER_HTML,
      ].join("\n\n")
    );
  }

  const itemBlocks = response.items.map((item, idx) => {
    const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
    const channels = formatProcedureChannels(item);
    const lines = [
      `<b>${idx + 1}. ${escapeHtml(truncatePlainText(item.name, 160))}</b>`,
      `Mã TTHC: <code>${escapeHtml(item.procedure_code)}</code> · Cấp: ${escapeHtml(formatProcedureLevels(item))}${channels ? ` · ${escapeHtml(channels)}` : ""}`,
      ...(item.promulgating_agency_name
        ? [`Cơ quan: ${escapeHtml(truncatePlainText(item.promulgating_agency_name, 100))}`]
        : []),
      ...(item.has_drift_alert
        ? [`⚠️ <b>CẢNH BÁO CĂN CỨ PHÁP LÝ:</b> Có văn bản căn cứ hết/đổi hiệu lực`]
        : []),
      ...(safeUrl
        ? [`🔗 <a href="${escapeHtml(safeUrl)}">Xem trên Cổng DVCQG</a>`]
        : []),
    ];
    return lines.join("\n");
  });

  const hint = `💡 Xem chi tiết hồ sơ, lệ phí &amp; căn cứ: <code>/thutuc &lt;mã TTHC&gt; [YYYY-MM-DD]</code>`;
  return assembleWithBudget(header, itemBlocks, [hint, PROCEDURE_DISCLAIMER_HTML]);
}

/**
 * Formats `/thutuc <codeOrSlug> [YYYY-MM-DD]` detail output (`ProcedureDetail`) for Telegram HTML.
 */
export function formatProcedureDetailResult(detail: ProcedureDetail): string {
  const headerParts: string[] = [];

  const driftedBases = detail.legal_bases.filter((b) => b.drift_alert);
  if (detail.has_drift_alert || driftedBases.length > 0) {
    const driftLines = [
      `⚠️ <b>CẢNH BÁO CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT — mốc <code>${escapeHtml(detail.as_of_date)}</code>):</b>`,
      ...(driftedBases.length > 0
        ? driftedBases.slice(0, 5).map(formatProcedureDriftLineHtml)
        : [
            `• Thủ tục có căn cứ pháp lý đã thay đổi hoặc hết hiệu lực tại ngày <code>${escapeHtml(detail.as_of_date)}</code>.`,
          ]),
    ];
    headerParts.push(driftLines.join("\n"));
  }

  const channels = formatProcedureChannels(detail);
  const headerLines = [
    `🏛️ <b>Thủ tục hành chính: ${escapeHtml(truncatePlainText(detail.name, 220))}</b>`,
    `• Mã TTHC (DVCQG): <code>${escapeHtml(detail.procedure_code)}</code> · Slug: <code>${escapeHtml(detail.slug)}</code>`,
    `• Cấp thực hiện: ${escapeHtml(formatProcedureLevels(detail))}${channels ? ` · ${escapeHtml(channels)}` : ""}`,
    ...(detail.promulgating_agency_name
      ? [`• Cơ quan ban hành: ${escapeHtml(truncatePlainText(detail.promulgating_agency_name, 120))}`]
      : []),
    ...(detail.executing_agencies
      ? [`• Cơ quan thực hiện: ${escapeHtml(truncatePlainText(detail.executing_agencies, 140))}`]
      : []),
    `• Mốc đánh giá (<code>as_of_date</code>): <code>${escapeHtml(detail.as_of_date)}</code> · Căn cứ: ${detail.linked_legal_basis_count}/${detail.legal_basis_count} VBQPPL`,
  ];
  headerParts.push(headerLines.join("\n"));

  const bodyBlocks: string[] = [];
  if (detail.execution_methods.length > 0) {
    bodyBlocks.push(
      [
        `⏱️ <b>Cách thức, thời hạn &amp; lệ phí:</b>`,
        ...detail.execution_methods.slice(0, 4).map(formatProcedureMethodLineHtml),
      ].join("\n")
    );
  }

  const dossierLines: string[] = [];
  for (const execCase of detail.execution_cases.slice(0, 2)) {
    if (execCase.name && detail.execution_cases.length > 1) {
      dossierLines.push(`<i>[${escapeHtml(truncatePlainText(execCase.name, 80))}]</i>`);
    }
    for (const comp of execCase.profile_components.slice(0, 6)) {
      const qtyParts: string[] = [];
      if (typeof comp.original_qty === "number") {
        qtyParts.push(`Bản chính: ${comp.original_qty}`);
      }
      if (typeof comp.copy_qty === "number") {
        qtyParts.push(`Bản sao: ${comp.copy_qty}`);
      }
      const reqBadge = comp.required ? "Bắt buộc" : "Tùy chọn";
      dossierLines.push(
        `• ${escapeHtml(truncatePlainText(comp.name, 120))} (${reqBadge}${qtyParts.length > 0 ? `, ${qtyParts.join(", ")}` : ""})`
      );
    }
  }
  if (dossierLines.length > 0) {
    bodyBlocks.push([`📋 <b>Thành phần hồ sơ:</b>`, ...dossierLines].join("\n"));
  }

  const safeUrl = sanitizeDvcqgSourceUrl(detail.source_url);
  const trailing: string[] = [];
  if (safeUrl) {
    trailing.push(
      `🔗 <a href="${escapeHtml(safeUrl)}">Xem thủ tục chính thức trên Cổng DVCQG</a>`
    );
  }
  trailing.push(PROCEDURE_DISCLAIMER_HTML);

  return assembleWithBudget(headerParts.join("\n\n"), bodyBlocks, trailing);
}
