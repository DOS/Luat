import type {
  BrowseCatalogItem,
  BusinessRiskOverallStatus,
  CaseLawDomain,
  CaseLawPrecedentSummary,
  CaseLawStatus,
  CashlessProofRequirement,
  CheckBusinessRiskResponse,
  CheckInvoiceVendorRiskResponse,
  CitationVerdict,
  ConfidenceLevel,
  EffectivenessStatus,
  EvidenceItem,
  HsCodeSummary,
  HsTariffRate,
  InvoiceTemporalVerdict,
  ProcedureDriftSeverity,
  ProcedureExecutionMethod,
  ProcedureFee,
  ProcedureLegalBasis,
  ProcedureSummary,
  QualityTier,
  RiskEvidenceSignal,
  TemplateDetail,
  TemplateEffectivenessStatus,
  TemplateItem,
  TemplateSourceType,
  WebhookEvent,
} from "@dos.ai/law";
import { redactPayloadStrings, type CommandOutcome } from "./commands.ts";
import { DEFAULT_LAW_API_ORIGIN } from "./sdk.ts";

export const LUAT_APP_URL = "https://luat.app";
export const LUAT_API_MCP_URL = "https://luat.app/api-mcp";
export const LUAT_HS_CODE_URL = "https://luat.app/hs-code";
export const ANLE_OFFICIAL_BASE_URL = "https://anle.toaan.gov.vn/";
export const DVCQG_SOURCE_URL_PREFIX = "https://dichvucong.gov.vn/";
export const ANLE_HIERARCHY_GUARDRAIL_VI =
  "⚖️ Thứ bậc pháp lý: Án lệ TANDTC chỉ có giá trị tham khảo áp dụng trong xét xử tương tự và không thay thế Hiến pháp, Luật, Bộ luật hay văn bản quy phạm pháp luật có hiệu lực cao hơn.";
export const CATALOG_DEGRADED_WARNING_VI =
  "⚠️ Cảnh báo dữ liệu chưa đầy đủ (Degraded): Danh mục văn bản đang trả về kết quả một phần / dự phòng (Cache-Control: no-store). Vui lòng thử lại sau ít phút hoặc đối chiếu trực tiếp trên luat.app trước khi kết luận pháp lý.";
export const CATALOG_VBHN_SEPARATION_NOTICE_VI =
  "📘 Tách bạch Văn bản hợp nhất (VBHN): VBHN chỉ có giá trị tham khảo biên tập, KHÔNG làm phát sinh hay thay đổi hiệu lực pháp lý (non-operative). Khi viện dẫn hoặc đánh giá tuân thủ, luôn đối chiếu văn bản quy phạm pháp luật gốc và văn bản sửa đổi, bổ sung đang có hiệu lực.";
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

function formatHsSummaryItemSlack(item: HsCodeSummary, index: number): string {
  const codeDisplay = item.code_formatted || item.code;
  const descVi = truncatePlainText(item.description_vi, 160);
  const rateParts: string[] = [];
  if (item.mfn_rate_pct !== undefined || item.mfn_rate_text) {
    rateParts.push(
      `MFN: *${escapeSlackMrkdwn(formatHsRateText(item.mfn_rate_pct, item.mfn_rate_text))}*`
    );
  }
  if (item.best_fta_regime) {
    const ftaRate = formatHsRateText(
      item.best_fta_rate_pct,
      item.best_fta_rate_text
    );
    const coNote = item.best_fta_co_form
      ? ` (C/O ${escapeSlackMrkdwn(item.best_fta_co_form)})`
      : "";
    rateParts.push(
      `FTA tốt nhất: *${escapeSlackMrkdwn(item.best_fta_regime)} ${escapeSlackMrkdwn(ftaRate)}*${coNote}`
    );
  }
  const linkParts = [
    formatSlackLink(buildLuatHsCodeUrl(item.code), "Luat.app/hs-code"),
  ];
  const safeSourceUrl = sanitizeHsSourceUrl(item.source_url);
  if (safeSourceUrl) {
    linkParts.push(formatSlackLink(safeSourceUrl, "Nguồn biểu thuế"));
  }
  return [
    `*${index + 1}. \`${escapeSlackMrkdwn(codeDisplay)}\`* (Chương ${escapeSlackMrkdwn(item.chapter)}) — ${escapeSlackMrkdwn(descVi)}`,
    ...(rateParts.length > 0 ? [rateParts.join(" · ")] : []),
    `🔗 ${linkParts.join(" · ")}`,
  ].join("\n");
}

function formatHsRateSlackLine(rate: HsTariffRate): string {
  const value = formatHsRateText(rate.rate_pct, rate.rate_text);
  const extras: string[] = [];
  if (rate.co_form) {
    extras.push(`C/O ${escapeSlackMrkdwn(rate.co_form)}`);
  }
  if (rate.effective_year) {
    extras.push(`năm ${rate.effective_year}`);
  }
  const suffix = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  return `• \`${escapeSlackMrkdwn(rate.regime)}\`: *${escapeSlackMrkdwn(value)}*${suffix}`;
}

function formatHsSummaryItemLark(item: HsCodeSummary, index: number): string {
  const codeDisplay = item.code_formatted || item.code;
  const descVi = truncatePlainText(item.description_vi, 160);
  const rateParts: string[] = [];
  if (item.mfn_rate_pct !== undefined || item.mfn_rate_text) {
    rateParts.push(
      `MFN: **${escapeLarkMarkdown(formatHsRateText(item.mfn_rate_pct, item.mfn_rate_text))}**`
    );
  }
  if (item.best_fta_regime) {
    const ftaRate = formatHsRateText(
      item.best_fta_rate_pct,
      item.best_fta_rate_text
    );
    const coNote = item.best_fta_co_form
      ? ` (C/O ${escapeLarkMarkdown(item.best_fta_co_form)})`
      : "";
    rateParts.push(
      `FTA tốt nhất: **${escapeLarkMarkdown(item.best_fta_regime)} ${escapeLarkMarkdown(ftaRate)}**${coNote}`
    );
  }
  const linkParts = [
    formatLarkLink(buildLuatHsCodeUrl(item.code), "Luat.app/hs-code"),
  ];
  const safeSourceUrl = sanitizeHsSourceUrl(item.source_url);
  if (safeSourceUrl) {
    linkParts.push(formatLarkLink(safeSourceUrl, "Nguồn biểu thuế"));
  }
  return [
    `**${index + 1}. \`${escapeLarkCode(codeDisplay)}\`** (Chương ${escapeLarkMarkdown(item.chapter)}) — ${escapeLarkMarkdown(descVi)}`,
    ...(rateParts.length > 0 ? [rateParts.join(" · ")] : []),
    `🔗 ${linkParts.join(" · ")}`,
  ].join("\n");
}

function formatHsRateLarkLine(rate: HsTariffRate): string {
  const value = formatHsRateText(rate.rate_pct, rate.rate_text);
  const extras: string[] = [];
  if (rate.co_form) {
    extras.push(`C/O ${escapeLarkMarkdown(rate.co_form)}`);
  }
  if (rate.effective_year) {
    extras.push(`năm ${rate.effective_year}`);
  }
  const suffix = extras.length > 0 ? ` (${extras.join(", ")})` : "";
  return `• \`${escapeLarkCode(rate.regime)}\`: **${escapeLarkMarkdown(value)}**${suffix}`;
}

export type SlackBlock =
  | {
      type: "header";
      text: { type: "plain_text"; text: string; emoji?: boolean };
    }
  | {
      type: "section";
      text?: { type: "mrkdwn"; text: string };
      fields?: Array<{ type: "mrkdwn"; text: string }>;
    }
  | { type: "divider" }
  | {
      type: "actions";
      elements: Array<{
        type: "button";
        text: { type: "plain_text"; text: string; emoji?: boolean };
        url: string;
        style?: "primary" | "danger";
      }>;
    }
  | {
      type: "context";
      elements: Array<{ type: "mrkdwn"; text: string }>;
    };

export interface SlackBlockKitPayload {
  response_type?: "ephemeral" | "in_channel";
  text: string;
  blocks: SlackBlock[];
}

export type LarkCardTemplate = "blue" | "green" | "orange" | "red";

export type LarkCardElement =
  | { tag: "div"; text: { tag: "lark_md"; content: string } }
  | {
      tag: "div";
      fields: Array<{
        is_short: boolean;
        text: { tag: "lark_md"; content: string };
      }>;
    }
  | { tag: "hr" }
  | {
      tag: "action";
      actions: Array<{
        tag: "button";
        text: { tag: "plain_text"; content: string };
        type?: "default" | "primary";
        url: string;
      }>;
    }
  | { tag: "note"; elements: Array<{ tag: "lark_md"; content: string }> };

export interface LarkInteractiveCardPayload {
  msg_type: "interactive";
  card: {
    config: { wide_screen_mode: boolean };
    header: {
      template: LarkCardTemplate;
      title: { tag: "plain_text"; content: string };
    };
    elements: LarkCardElement[];
  };
}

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
  revoked: "⛔ Đã bãi bỏ / hủy bỏ (revoked)",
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

const BUSINESS_RISK_STATUS_LABELS: Record<BusinessRiskOverallStatus, string> = {
  no_adverse_record: "Không ghi nhận cảnh báo rủi ro công khai",
  tax_status_abnormal: "Trạng thái thuế bất thường",
  status_unverified: "Chưa xác minh được trạng thái thuế",
  adverse_bulletin_recorded: "Có thông báo rủi ro công khai đang hiệu lực",
  not_found: "Không tìm thấy thông tin MST",
};

const INVOICE_TEMPORAL_VERDICT_LABELS: Record<InvoiceTemporalVerdict, string> = {
  no_notice_recorded_verify_directly:
    "Chưa ghi nhận thông báo rủi ro tại ngày hóa đơn (vẫn cần đối chiếu trực tiếp)",
  issued_before_notice:
    "Hóa đơn phát hành trước ngày có thông báo rủi ro (issued_before_notice)",
  issued_during_adverse_notice_window:
    "Hóa đơn phát hành trong thời gian hiệu lực thông báo rủi ro",
  seller_status_abnormal_date_unknown:
    "Trạng thái thuế người bán bất thường, không xác định được mốc ngày",
  seller_status_unverified: "Chưa xác minh được trạng thái thuế người bán",
  seller_not_found: "Không tìm thấy người bán theo MST",
  verification_required_unapproved_rule:
    "Chưa có quy tắc Gate 4 được phê duyệt — bắt buộc kiểm tra thủ công",
};

const CASHLESS_PROOF_LABELS: Record<CashlessProofRequirement, string> = {
  mandatory: "Bắt buộc có chứng từ thanh toán không dùng tiền mặt",
  conditional_on_same_day_total:
    "Tùy thuộc tổng giá trị mua hàng cùng ngày từ cùng người bán",
  recommended: "Khuyến nghị lưu chứng từ thanh toán không dùng tiền mặt",
  unknown_amount: "Chưa rõ giá trị hóa đơn để đối chiếu ngưỡng thanh toán",
};

const TEMPLATE_EFFECTIVENESS_LABELS: Record<
  TemplateEffectivenessStatus,
  string
> = {
  valid: "✅ Còn hiệu lực (valid)",
  amended: "🟡 Đã sửa đổi / bổ sung (amended)",
  expired: "⛔ Hết hiệu lực (expired)",
  not_yet_effective: "⏳ Chưa có hiệu lực (not_yet_effective)",
  unknown: "❓ Chưa rõ hiệu lực (unknown)",
};

const TEMPLATE_SOURCE_TYPE_LABELS: Record<TemplateSourceType, string> = {
  procedure_attachment: "Biểu mẫu TTHC",
  statutory_appendix: "Phụ lục VBQPPL",
  curated_contract: "Hợp đồng mẫu (.docx)",
};

const OFFICIAL_GOV_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn)$|^(?:vbpl\.vn|quochoi\.vn)$/;
const OFFICIAL_CATALOG_HOSTNAME_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:gov\.vn|vbpl\.vn|quochoi\.vn|chinhphu\.vn)$|^(?:vbpl\.vn|quochoi\.vn|chinhphu\.vn)$/;
const DOCX_DOWNLOAD_PATH_RE =
  /^\/v1\/law\/templates\/curated:[a-z0-9]+(?:-[a-z0-9]+)*\/docx$/;
const ASCII_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const WHITESPACE_RE = /\s/;
const MAX_OFFICIAL_GOV_URL_LENGTH = 2048;

const ALLOWED_PASS_INVOICE_VERDICTS: ReadonlySet<InvoiceTemporalVerdict> =
  new Set<InvoiceTemporalVerdict>([
    "no_notice_recorded_verify_directly",
    "issued_before_notice",
  ]);

const WEBHOOK_EVENT_META: Record<
  WebhookEvent["event_type"],
  { title: string; larkTemplate: LarkCardTemplate; slackBadge: string }
> = {
  "legal.obligation.impacted": {
    title: "🚨 Cảnh báo Nghĩa vụ Tuân thủ bị ảnh hưởng",
    larkTemplate: "red",
    slackBadge: "🔴 Tác động nghĩa vụ tuân thủ",
  },
  "legal.document.published": {
    title: "📜 Văn bản pháp luật mới ban hành",
    larkTemplate: "green",
    slackBadge: "🟢 Ban hành mới",
  },
  "legal.document.amended": {
    title: "📝 Văn bản pháp luật được sửa đổi, bổ sung",
    larkTemplate: "orange",
    slackBadge: "🟠 Sửa đổi / bổ sung",
  },
  "legal.document.repealed": {
    title: "⛔ Văn bản pháp luật hết hiệu lực / bãi bỏ",
    larkTemplate: "red",
    slackBadge: "🔴 Hết hiệu lực / bãi bỏ",
  },
  "legal.wiki.stale": {
    title: "⚠️ Trang Legal Wiki cần rà soát cập nhật",
    larkTemplate: "orange",
    slackBadge: "🟠 Wiki cần cập nhật",
  },
  "business.risk.detected": {
    title: "🚨 Phát hiện rủi ro pháp lý doanh nghiệp / MST",
    larkTemplate: "red",
    slackBadge: "🔴 Rủi ro doanh nghiệp / MST",
  },
  "business.status.changed": {
    title: "⚠️ Thay đổi tình trạng thuế doanh nghiệp / MST",
    larkTemplate: "orange",
    slackBadge: "🟠 Biến động trạng thái MST",
  },
};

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
 * Strictly validates that an Án lệ source URL belongs to `https://anle.toaan.gov.vn/`.
 */
export function sanitizeAnleSourceUrl(
  rawUrl: string | null | undefined
): string | null {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) {
    return null;
  }
  const parsed = new URL(safe);
  if (
    parsed.protocol === "https:" &&
    parsed.hostname.toLowerCase() === "anle.toaan.gov.vn" &&
    parsed.port === "" &&
    !parsed.username &&
    !parsed.password
  ) {
    return parsed.toString();
  }
  return null;
}

/**
 * Strictly validates an official Vietnamese government download/source URL against
 * `*.gov.vn`, `vbpl.vn`, or `quochoi.vn` (HTTPS-only, default port, no userinfo/control chars/whitespace).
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
 * Strictly validates a curated `.docx` download path (`^/v1/law/templates/curated:<slug>/docx$`)
 * and resolves it against the pinned HTTPS API origin (defaults to `https://api.dos.ai`).
 */
export function resolveSafeDocxDownloadUrl(
  rawPath: string | null | undefined,
  pinnedApiOrigin: string = DEFAULT_LAW_API_ORIGIN
): string | null {
  if (typeof rawPath !== "string" || ASCII_CONTROL_RE.test(rawPath)) {
    return null;
  }
  const trimmedPath = rawPath.trim();
  if (
    trimmedPath.length === 0 ||
    trimmedPath.length > 151 ||
    !DOCX_DOWNLOAD_PATH_RE.test(trimmedPath)
  ) {
    return null;
  }
  const curatedId = trimmedPath.slice("/v1/law/templates/".length, -"/docx".length);
  if (curatedId.length < 9 || curatedId.length > 128) {
    return null;
  }

  if (
    typeof pinnedApiOrigin !== "string" ||
    ASCII_CONTROL_RE.test(pinnedApiOrigin)
  ) {
    return null;
  }
  const trimmedOrigin = pinnedApiOrigin.trim();
  let originUrl: URL;
  try {
    originUrl = new URL(trimmedOrigin);
  } catch {
    return null;
  }
  if (
    originUrl.protocol !== "https:" ||
    originUrl.username !== "" ||
    originUrl.password !== ""
  ) {
    return null;
  }

  const pinnedOrigin = originUrl.origin;
  let resolved: URL;
  try {
    resolved = new URL(trimmedPath, pinnedOrigin);
  } catch {
    return null;
  }

  if (
    resolved.origin !== pinnedOrigin ||
    resolved.pathname !== trimmedPath ||
    resolved.search !== "" ||
    resolved.hash !== ""
  ) {
    return null;
  }

  return resolved.toString();
}

/**
 * Evaluates fail-closed `PASS` vs `HOLD` gate for `/luat mst`.
 */
export function evaluateBusinessRiskGate(result: CheckBusinessRiskResponse): {
  decision: "PASS" | "HOLD";
  badge: string;
  larkTemplate: LarkCardTemplate;
  reasonVi: string;
} {
  const isCleanPass =
    result.overall_status === "no_adverse_record" &&
    result.entity_profile.tax_status_code === "00" &&
    !result.entity_profile.degraded &&
    result.confirmed_signals.length === 0;

  if (isCleanPass) {
    return {
      decision: "PASS",
      badge: "🟢 PASS — Không ghi nhận cảnh báo rủi ro",
      larkTemplate: "green",
      reasonVi:
        "Trạng thái thuế bình thường (00) và không có thông báo rủi ro công khai đang hiệu lực.",
    };
  }

  const reasons: string[] = [];
  if (result.overall_status !== "no_adverse_record") {
    reasons.push(
      BUSINESS_RISK_STATUS_LABELS[result.overall_status] ??
        result.overall_status
    );
  }
  if (result.entity_profile.tax_status_code !== "00") {
    reasons.push(`mã trạng thái thuế ${result.entity_profile.tax_status_code}`);
  }
  if (result.entity_profile.degraded) {
    reasons.push("nguồn tra cứu đang suy giảm (degraded)");
  }
  if (result.confirmed_signals.length > 0) {
    reasons.push(`${result.confirmed_signals.length} tín hiệu rủi ro xác nhận`);
  }

  return {
    decision: "HOLD",
    badge: "🔴 HOLD — Tạm dừng giao dịch & xác minh",
    larkTemplate: "red",
    reasonVi: `Fail-closed HOLD: ${reasons.join("; ") || "cần kiểm tra thủ công"}.`,
  };
}

/**
 * Evaluates fail-closed `PASS` vs `HOLD` gate for `/luat hoadon`, preserving point-in-time `issued_before_notice`.
 */
export function evaluateInvoiceRiskGate(
  result: CheckInvoiceVendorRiskResponse
): {
  decision: "PASS" | "HOLD";
  badge: string;
  larkTemplate: LarkCardTemplate;
  reasonVi: string;
} {
  const outOfModernWindow =
    result.invoice_date < "2022-07-01" ||
    result.warnings.some((w) => w.includes("OUT_OF_MODERN_EINVOICE_WINDOW"));
  const unapprovedRegime =
    result.applicable_regime === null ||
    result.applicable_regime.gate4_approved === false;
  const degradedProfile = result.business_risk_summary.entity_profile.degraded;
  const hasTriggeringNotices = result.triggering_notices.length > 0;
  const verdictAllowedForPass = ALLOWED_PASS_INVOICE_VERDICTS.has(
    result.temporal_verdict
  );

  if (
    outOfModernWindow ||
    !verdictAllowedForPass ||
    hasTriggeringNotices ||
    unapprovedRegime ||
    degradedProfile
  ) {
    const reasons: string[] = [];
    if (outOfModernWindow) {
      reasons.push("ngày hóa đơn trước 2022-07-01 (OUT_OF_MODERN_EINVOICE_WINDOW)");
    }
    if (!verdictAllowedForPass) {
      reasons.push(
        INVOICE_TEMPORAL_VERDICT_LABELS[result.temporal_verdict] ??
          `kết luận chưa được phê duyệt (${String(result.temporal_verdict)})`
      );
    }
    if (hasTriggeringNotices) {
      reasons.push(
        `${result.triggering_notices.length} thông báo thuế kích hoạt rủi ro`
      );
    }
    if (unapprovedRegime) {
      reasons.push("chưa có quy tắc Gate 4 được phê duyệt");
    }
    if (degradedProfile) {
      reasons.push("dữ liệu trạng thái người bán đang suy giảm (degraded)");
    }

    return {
      decision: "HOLD",
      badge: "🔴 HOLD — Tạm dừng khấu trừ / thanh toán & xác minh",
      larkTemplate: "red",
      reasonVi: `Fail-closed HOLD: ${reasons.join("; ")}.`,
    };
  }

  if (result.temporal_verdict === "issued_before_notice") {
    return {
      decision: "PASS",
      badge: "🟢 PASS (issued_before_notice) — Phát hành trước thông báo rủi ro",
      larkTemplate: "orange",
      reasonVi: result.earliest_subsequent_adverse_notice_date
        ? `Hóa đơn lập trước thông báo rủi ro phát sinh sau (${result.earliest_subsequent_adverse_notice_date}); cần lưu đủ hồ sơ giải trình và chứng từ thanh toán.`
        : "Hóa đơn lập trước thông báo rủi ro; cần lưu đủ hồ sơ giải trình và chứng từ thanh toán.",
    };
  }

  return {
    decision: "PASS",
    badge: "🟢 PASS — Chưa ghi nhận thông báo rủi ro tại ngày hóa đơn",
    larkTemplate: "green",
    reasonVi:
      "Không có thông báo rủi ro hiệu lực tại ngày hóa đơn và đáp ứng quy tắc Gate 4; vẫn nên đối chiếu trực tiếp cổng CQT.",
  };
}

function formatVndAmount(amount: number): string {
  return `${Math.round(amount).toLocaleString("en-US")} VND`;
}

function escapeSlackCode(text: string): string {
  return escapeSlackMrkdwn(text).replaceAll("`", "'");
}

function formatAnleSummarySlack(
  item: CaseLawPrecedentSummary,
  index: number
): string {
  const statusLabel = CASE_LAW_STATUS_LABELS[item.status] ?? item.status;
  const domainLabel =
    CASE_LAW_DOMAIN_LABELS[item.domain_slug] ?? item.domain_slug;
  const officialUrl = sanitizeAnleSourceUrl(item.source_url);
  const links = [
    formatSlackLink(
      officialUrl ?? ANLE_OFFICIAL_BASE_URL,
      officialUrl ? "Nguồn chính thức TANDTC" : "Cổng Án lệ TANDTC"
    ),
    formatSlackLink(buildLuatAppUrl(item.precedent_number), "Xem trên Luat.app"),
  ];
  return [
    `*${index + 1}. ${escapeSlackMrkdwn(item.precedent_number)}* — ${escapeSlackMrkdwn(truncatePlainText(item.title, 110))}`,
    `${statusLabel} · Lĩnh vực: *${escapeSlackMrkdwn(domainLabel)}* · Slug: \`${escapeSlackCode(item.slug)}\``,
    `> *Vấn đề pháp lý:* ${escapeSlackMrkdwn(truncatePlainText(item.legal_issue, 200))}`,
    `🔗 ${links.join(" · ")}`,
  ].join("\n");
}

function formatAnleSummaryLark(
  item: CaseLawPrecedentSummary,
  index: number
): string {
  const statusLabel = CASE_LAW_STATUS_LABELS[item.status] ?? item.status;
  const domainLabel =
    CASE_LAW_DOMAIN_LABELS[item.domain_slug] ?? item.domain_slug;
  const officialUrl = sanitizeAnleSourceUrl(item.source_url);
  const links = [
    formatLarkLink(
      officialUrl ?? ANLE_OFFICIAL_BASE_URL,
      officialUrl ? "Nguồn chính thức TANDTC" : "Cổng Án lệ TANDTC"
    ),
    formatLarkLink(buildLuatAppUrl(item.precedent_number), "Xem trên Luat.app"),
  ];
  return [
    `**${index + 1}. ${escapeLarkMarkdown(item.precedent_number)}** — ${escapeLarkMarkdown(truncatePlainText(item.title, 110))}`,
    `${statusLabel} · Lĩnh vực: **${escapeLarkMarkdown(domainLabel)}** · Slug: \`${escapeLarkCode(item.slug)}\``,
    `*Vấn đề pháp lý:* ${escapeLarkMarkdown(truncatePlainText(item.legal_issue, 200))}`,
    `🔗 ${links.join(" · ")}`,
  ].join("\n");
}

function formatRiskSignalSlack(signal: RiskEvidenceSignal, index: number): string {
  const safeUrl = sanitizeHttpUrl(signal.source_url);
  const effectiveWindow = signal.effective_from
    ? `${signal.effective_from}${signal.effective_to ? ` → ${signal.effective_to}` : " → hiện tại"}`
    : signal.notice_date;
  const linkPart = safeUrl
    ? ` · ${formatSlackLink(safeUrl, "Nguồn thông báo")}`
    : "";
  return [
    `*${index + 1}. \`${escapeSlackCode(signal.notice_type)}\`* · Số TB: \`${escapeSlackCode(signal.notice_number)}\``,
    `Cơ quan: ${escapeSlackMrkdwn(truncatePlainText(signal.issuing_authority, 100))} · Hiệu lực: ${escapeSlackMrkdwn(effectiveWindow)}${linkPart}`,
    `> ${escapeSlackMrkdwn(truncatePlainText(signal.status_summary_verbatim, 220))}`,
  ].join("\n");
}

function formatRiskSignalLark(signal: RiskEvidenceSignal, index: number): string {
  const safeUrl = sanitizeHttpUrl(signal.source_url);
  const effectiveWindow = signal.effective_from
    ? `${signal.effective_from}${signal.effective_to ? ` → ${signal.effective_to}` : " → hiện tại"}`
    : signal.notice_date;
  const linkPart = safeUrl
    ? ` · ${formatLarkLink(safeUrl, "Nguồn thông báo")}`
    : "";
  return [
    `**${index + 1}. \`${escapeLarkCode(signal.notice_type)}\`** · Số TB: \`${escapeLarkCode(signal.notice_number)}\``,
    `Cơ quan: ${escapeLarkMarkdown(truncatePlainText(signal.issuing_authority, 100))} · Hiệu lực: ${escapeLarkMarkdown(effectiveWindow)}${linkPart}`,
    `${escapeLarkMarkdown(truncatePlainText(signal.status_summary_verbatim, 220))}`,
  ].join("\n");
}

function getTemplateCardColor(
  status: TemplateEffectivenessStatus
): LarkCardTemplate {
  switch (status) {
    case "valid":
      return "green";
    case "expired":
      return "red";
    case "amended":
    case "not_yet_effective":
      return "orange";
    default:
      return "blue";
  }
}

function formatTemplateSummarySlack(
  item: TemplateItem,
  index: number,
  pinnedApiOrigin: string
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    item.effectiveness_status;
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[item.source_type] ?? item.source_type;
  const metaParts = [
    statusLabel,
    `Loại: *${escapeSlackMrkdwn(sourceLabel)}*`,
    `Lĩnh vực: *${escapeSlackMrkdwn(truncatePlainText(item.domain, 60))}*`,
    ...(item.form_code
      ? [`Mã mẫu: \`${escapeSlackCode(item.form_code)}\``]
      : []),
    ...(item.language ? [`Ngôn ngữ: \`${escapeSlackCode(item.language)}\``] : []),
  ];

  const lines: string[] = [
    `*${index + 1}. ${escapeSlackMrkdwn(truncatePlainText(item.title, 120))}*`,
    `${metaParts.join(" · ")}`,
    `ID: \`${escapeSlackCode(item.id)}\`${item.legal_basis_doc_number ? ` · Căn cứ: *${escapeSlackMrkdwn(item.legal_basis_doc_number)}*` : ""}`,
  ];

  if (item.summary) {
    lines.push(
      `> ${escapeSlackMrkdwn(truncatePlainText(item.summary, 200))}`
    );
  }
  if (Array.isArray(item.placeholders) && item.placeholders.length > 0) {
    const sample = item.placeholders
      .slice(0, 5)
      .map((p) => `\`${escapeSlackCode(truncatePlainText(p, 40))}\``)
      .join(", ");
    const more =
      item.placeholders.length > 5
        ? ` (+${item.placeholders.length - 5})`
        : "";
    lines.push(`🧩 *Trường điền (${item.placeholders.length}):* ${sample}${more}`);
  }

  const links: string[] = [];
  const safeDocxUrl = resolveSafeDocxDownloadUrl(
    item.docx_download_path,
    pinnedApiOrigin
  );
  if (safeDocxUrl) {
    links.push(formatSlackLink(safeDocxUrl, "Tải mẫu .docx"));
  }
  const safeGovDownload = sanitizeOfficialGovDownloadUrl(item.download_url);
  if (safeGovDownload) {
    links.push(formatSlackLink(safeGovDownload, "Tải bản gốc chính thức"));
  }
  const luatTarget =
    item.reader_node_uri ||
    item.legal_basis_doc_uri ||
    item.legal_basis_doc_number ||
    item.title;
  links.push(formatSlackLink(buildLuatAppUrl(luatTarget), "Xem trên Luat.app"));

  lines.push(`🔗 ${links.join(" · ")}`);
  return lines.join("\n");
}

function formatTemplateSummaryLark(
  item: TemplateItem,
  index: number,
  pinnedApiOrigin: string
): string {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    item.effectiveness_status;
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[item.source_type] ?? item.source_type;
  const metaParts = [
    statusLabel,
    `Loại: **${escapeLarkMarkdown(sourceLabel)}**`,
    `Lĩnh vực: **${escapeLarkMarkdown(truncatePlainText(item.domain, 60))}**`,
    ...(item.form_code ? [`Mã mẫu: \`${escapeLarkCode(item.form_code)}\``] : []),
    ...(item.language ? [`Ngôn ngữ: \`${escapeLarkCode(item.language)}\``] : []),
  ];

  const lines: string[] = [
    `**${index + 1}. ${escapeLarkMarkdown(truncatePlainText(item.title, 120))}**`,
    `${metaParts.join(" · ")}`,
    `ID: \`${escapeLarkCode(item.id)}\`${item.legal_basis_doc_number ? ` · Căn cứ: **${escapeLarkMarkdown(item.legal_basis_doc_number)}**` : ""}`,
  ];

  if (item.summary) {
    lines.push(escapeLarkMarkdown(truncatePlainText(item.summary, 200)));
  }
  if (Array.isArray(item.placeholders) && item.placeholders.length > 0) {
    const sample = item.placeholders
      .slice(0, 5)
      .map((p) => `\`${escapeLarkCode(truncatePlainText(p, 40))}\``)
      .join(", ");
    const more =
      item.placeholders.length > 5
        ? ` (+${item.placeholders.length - 5})`
        : "";
    lines.push(
      `🧩 **Trường điền (${item.placeholders.length}):** ${sample}${more}`
    );
  }

  const links: string[] = [];
  const safeDocxUrl = resolveSafeDocxDownloadUrl(
    item.docx_download_path,
    pinnedApiOrigin
  );
  if (safeDocxUrl) {
    links.push(formatLarkLink(safeDocxUrl, "Tải mẫu .docx"));
  }
  const safeGovDownload = sanitizeOfficialGovDownloadUrl(item.download_url);
  if (safeGovDownload) {
    links.push(formatLarkLink(safeGovDownload, "Tải bản gốc chính thức"));
  }
  const luatTarget =
    item.reader_node_uri ||
    item.legal_basis_doc_uri ||
    item.legal_basis_doc_number ||
    item.title;
  links.push(formatLarkLink(buildLuatAppUrl(luatTarget), "Xem trên Luat.app"));

  lines.push(`🔗 ${links.join(" · ")}`);
  return lines.join("\n");
}

function buildTemplateDetailSlackBlocks(
  template: TemplateDetail,
  mode: "bieumau" | "hopdong",
  pinnedApiOrigin: string
): SlackBlock[] {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[template.effectiveness_status] ??
    template.effectiveness_status;
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[template.source_type] ?? template.source_type;
  const headerIcon = mode === "hopdong" ? "📝" : "📄";
  const headerPrefix = mode === "hopdong" ? "Hợp đồng mẫu" : "Biểu mẫu pháp lý";

  const fields: Array<{ type: "mrkdwn"; text: string }> = [
    slackField(`*Mã biểu mẫu (ID):*\n\`${escapeSlackCode(template.id)}\``),
    slackField(`*Trạng thái hiệu lực:*\n${escapeSlackMrkdwn(statusLabel)}`),
    slackField(
      `*Phân loại / Lĩnh vực:*\n${escapeSlackMrkdwn(sourceLabel)} · ${escapeSlackMrkdwn(truncatePlainText(template.domain, 60))}`
    ),
    slackField(
      `*Mốc đối chiếu:*\n\`${escapeSlackCode(template.as_of_date)}\`${template.form_code ? ` · Mã: \`${escapeSlackCode(template.form_code)}\`` : ""}`
    ),
  ];
  if (template.issuing_body) {
    fields.push(
      slackField(
        `*Cơ quan ban hành:*\n${escapeSlackMrkdwn(truncatePlainText(template.issuing_body, 100))}`
      )
    );
  }
  if (template.language) {
    fields.push(
      slackField(
        `*Ngôn ngữ:*\n\`${escapeSlackCode(template.language)}\`${template.category ? ` · Nhóm: ${escapeSlackMrkdwn(template.category)}` : ""}`
      )
    );
  }

  const blocks: SlackBlock[] = [
    slackHeader(
      `${headerIcon} ${headerPrefix}: ${truncatePlainText(template.title, 100)}`
    ),
    { type: "section", fields },
  ];

  const summaryOrPreview = template.summary || template.preview_text;
  if (summaryOrPreview) {
    blocks.push(
      slackSection(
        `*Tóm tắt / Nội dung chính:*\n${escapeSlackMrkdwn(truncatePlainText(summaryOrPreview, 600))}`
      )
    );
  }

  if (Array.isArray(template.placeholders) && template.placeholders.length > 0) {
    const shown = template.placeholders
      .slice(0, 12)
      .map((p) => `\`${escapeSlackCode(truncatePlainText(p, 50))}\``)
      .join(", ");
    const extra =
      template.placeholders.length > 12
        ? ` _(+${template.placeholders.length - 12} trường khác)_`
        : "";
    blocks.push(
      slackSection(
        `🧩 *Các trường cần điền (${template.placeholders.length}):*\n${shown}${extra}`
      )
    );
  }

  if (Array.isArray(template.sections) && template.sections.length > 0) {
    const sectionLines = template.sections
      .slice(0, 6)
      .map(
        (sec, idx) =>
          `${idx + 1}. *${escapeSlackMrkdwn(truncatePlainText(sec.heading, 90))}* (${sec.clauses.length} điều khoản)`
      );
    blocks.push(
      slackSection(`📑 *Cấu trúc điều khoản chính:*\n${sectionLines.join("\n")}`)
    );
  }

  const legalBasisLines: string[] = [];
  if (
    Array.isArray(template.curated_legal_bases) &&
    template.curated_legal_bases.length > 0
  ) {
    for (const basis of template.curated_legal_bases.slice(0, 5)) {
      const articlePart = basis.articles
        ? ` (${escapeSlackMrkdwn(truncatePlainText(basis.articles, 60))})`
        : "";
      const linkPart = basis.doc_uri
        ? ` — ${formatSlackLink(buildLuatAppUrl(basis.doc_uri), basis.doc_uri)}`
        : "";
      legalBasisLines.push(
        `• *${escapeSlackMrkdwn(basis.doc_number)}*${articlePart}: ${escapeSlackMrkdwn(truncatePlainText(basis.title, 100))}${linkPart}`
      );
    }
  } else if (
    Array.isArray(template.legal_bases) &&
    template.legal_bases.length > 0
  ) {
    for (const basis of template.legal_bases.slice(0, 5)) {
      const basisStatus =
        TEMPLATE_EFFECTIVENESS_LABELS[basis.effectiveness_status] ??
        basis.effectiveness_status;
      const linkPart = basis.doc_uri
        ? ` — ${formatSlackLink(buildLuatAppUrl(basis.doc_uri), basis.doc_uri)}`
        : "";
      legalBasisLines.push(
        `• *${escapeSlackMrkdwn(basis.doc_number)}* (${escapeSlackMrkdwn(basisStatus)}): ${escapeSlackMrkdwn(truncatePlainText(basis.doc_title, 100))}${linkPart}`
      );
    }
  } else if (template.legal_basis_doc_number) {
    const linkPart = template.legal_basis_doc_uri
      ? ` — ${formatSlackLink(buildLuatAppUrl(template.legal_basis_doc_uri), template.legal_basis_doc_uri)}`
      : "";
    legalBasisLines.push(
      `• *${escapeSlackMrkdwn(template.legal_basis_doc_number)}*${linkPart}`
    );
  }
  if (legalBasisLines.length > 0) {
    blocks.push(
      slackSection(`📚 *Căn cứ pháp lý:*\n${legalBasisLines.join("\n")}`)
    );
  }

  if (
    Array.isArray(template.compliance_notes) &&
    template.compliance_notes.length > 0
  ) {
    const noteLines = template.compliance_notes
      .slice(0, 6)
      .map(
        (note) => `• ${escapeSlackMrkdwn(truncatePlainText(note, 220))}`
      );
    blocks.push(
      slackSection(`🛡️ *Lưu ý tuân thủ:*\n${noteLines.join("\n")}`)
    );
  }

  const safeDocxUrl = resolveSafeDocxDownloadUrl(
    template.docx_download_path,
    pinnedApiOrigin
  );
  const safeGovDownloadUrl = sanitizeOfficialGovDownloadUrl(
    template.download_url
  );
  const safeGovSourceUrl = sanitizeOfficialGovDownloadUrl(template.source_url);
  const luatTarget =
    template.reader_node_uri ||
    template.legal_basis_doc_uri ||
    template.legal_basis_doc_number ||
    template.title;

  const buttonElements: Array<{
    type: "button";
    text: { type: "plain_text"; text: string; emoji?: boolean };
    url: string;
    style?: "primary" | "danger";
  }> = [];

  if (safeDocxUrl) {
    buttonElements.push({
      type: "button",
      text: { type: "plain_text", text: "📥 Tải hợp đồng (.docx)", emoji: true },
      url: safeDocxUrl,
      style: "primary",
    });
  }
  if (safeGovDownloadUrl) {
    buttonElements.push({
      type: "button",
      text: { type: "plain_text", text: "📥 Tải biểu mẫu chính thức", emoji: true },
      url: safeGovDownloadUrl,
      ...(buttonElements.length === 0 ? { style: "primary" as const } : {}),
    });
  }
  if (safeGovSourceUrl && safeGovSourceUrl !== safeGovDownloadUrl) {
    buttonElements.push({
      type: "button",
      text: { type: "plain_text", text: "🏛️ Nguồn cơ quan nhà nước", emoji: true },
      url: safeGovSourceUrl,
    });
  }
  buttonElements.push({
    type: "button",
    text: { type: "plain_text", text: "Mở trên Luat.app", emoji: true },
    url: buildLuatAppUrl(luatTarget),
  });

  blocks.push({ type: "actions", elements: buttonElements });

  const hasUnverifiedExternalUrl =
    (Boolean(template.download_url) && !safeGovDownloadUrl) ||
    (Boolean(template.source_url) && !safeGovSourceUrl) ||
    (Boolean(template.docx_download_path) && !safeDocxUrl);
  const securityNote = hasUnverifiedExternalUrl
    ? "🔒 _Một số đường dẫn tải ngoài chưa thuộc danh sách chính thức (*.gov.vn, vbpl.vn, quochoi.vn) hoặc không hợp lệ đã bị ẩn để bảo vệ người dùng._"
    : undefined;

  blocks.push(slackDisclaimerContext(securityNote));
  return blocks;
}

function buildTemplateDetailLarkElements(
  template: TemplateDetail,
  pinnedApiOrigin: string
): LarkCardElement[] {
  const statusLabel =
    TEMPLATE_EFFECTIVENESS_LABELS[template.effectiveness_status] ??
    template.effectiveness_status;
  const sourceLabel =
    TEMPLATE_SOURCE_TYPE_LABELS[template.source_type] ?? template.source_type;

  const fields: Array<{
    is_short: boolean;
    text: { tag: "lark_md"; content: string };
  }> = [
    {
      is_short: true,
      text: {
        tag: "lark_md",
        content: `**Mã biểu mẫu (ID):**\n\`${escapeLarkCode(template.id)}\``,
      },
    },
    {
      is_short: true,
      text: {
        tag: "lark_md",
        content: `**Trạng thái hiệu lực:**\n${escapeLarkMarkdown(statusLabel)}`,
      },
    },
    {
      is_short: true,
      text: {
        tag: "lark_md",
        content: `**Phân loại / Lĩnh vực:**\n${escapeLarkMarkdown(sourceLabel)} · ${escapeLarkMarkdown(truncatePlainText(template.domain, 60))}`,
      },
    },
    {
      is_short: true,
      text: {
        tag: "lark_md",
        content: `**Mốc đối chiếu:**\n\`${escapeLarkCode(template.as_of_date)}\`${template.form_code ? ` · Mã: \`${escapeLarkCode(template.form_code)}\`` : ""}`,
      },
    },
  ];
  if (template.issuing_body) {
    fields.push({
      is_short: true,
      text: {
        tag: "lark_md",
        content: `**Cơ quan ban hành:**\n${escapeLarkMarkdown(truncatePlainText(template.issuing_body, 100))}`,
      },
    });
  }
  if (template.language) {
    fields.push({
      is_short: true,
      text: {
        tag: "lark_md",
        content: `**Ngôn ngữ:**\n\`${escapeLarkCode(template.language)}\`${template.category ? ` · Nhóm: ${escapeLarkMarkdown(template.category)}` : ""}`,
      },
    });
  }

  const elements: LarkCardElement[] = [{ tag: "div", fields }];

  const summaryOrPreview = template.summary || template.preview_text;
  if (summaryOrPreview) {
    elements.push({
      tag: "div",
      text: {
        tag: "lark_md",
        content: `**Tóm tắt / Nội dung chính:**\n${escapeLarkMarkdown(truncatePlainText(summaryOrPreview, 600))}`,
      },
    });
  }

  if (Array.isArray(template.placeholders) && template.placeholders.length > 0) {
    const shown = template.placeholders
      .slice(0, 12)
      .map((p) => `\`${escapeLarkCode(truncatePlainText(p, 50))}\``)
      .join(", ");
    const extra =
      template.placeholders.length > 12
        ? ` *(+${template.placeholders.length - 12} trường khác)*`
        : "";
    elements.push({
      tag: "div",
      text: {
        tag: "lark_md",
        content: `🧩 **Các trường cần điền (${template.placeholders.length}):**\n${shown}${extra}`,
      },
    });
  }

  if (Array.isArray(template.sections) && template.sections.length > 0) {
    const sectionLines = template.sections
      .slice(0, 6)
      .map(
        (sec, idx) =>
          `${idx + 1}. **${escapeLarkMarkdown(truncatePlainText(sec.heading, 90))}** (${sec.clauses.length} điều khoản)`
      );
    elements.push({
      tag: "div",
      text: {
        tag: "lark_md",
        content: `📑 **Cấu trúc điều khoản chính:**\n${sectionLines.join("\n")}`,
      },
    });
  }

  const legalBasisLines: string[] = [];
  if (
    Array.isArray(template.curated_legal_bases) &&
    template.curated_legal_bases.length > 0
  ) {
    for (const basis of template.curated_legal_bases.slice(0, 5)) {
      const articlePart = basis.articles
        ? ` (${escapeLarkMarkdown(truncatePlainText(basis.articles, 60))})`
        : "";
      const linkPart = basis.doc_uri
        ? ` — ${formatLarkLink(buildLuatAppUrl(basis.doc_uri), basis.doc_uri)}`
        : "";
      legalBasisLines.push(
        `• **${escapeLarkMarkdown(basis.doc_number)}**${articlePart}: ${escapeLarkMarkdown(truncatePlainText(basis.title, 100))}${linkPart}`
      );
    }
  } else if (
    Array.isArray(template.legal_bases) &&
    template.legal_bases.length > 0
  ) {
    for (const basis of template.legal_bases.slice(0, 5)) {
      const basisStatus =
        TEMPLATE_EFFECTIVENESS_LABELS[basis.effectiveness_status] ??
        basis.effectiveness_status;
      const linkPart = basis.doc_uri
        ? ` — ${formatLarkLink(buildLuatAppUrl(basis.doc_uri), basis.doc_uri)}`
        : "";
      legalBasisLines.push(
        `• **${escapeLarkMarkdown(basis.doc_number)}** (${escapeLarkMarkdown(basisStatus)}): ${escapeLarkMarkdown(truncatePlainText(basis.doc_title, 100))}${linkPart}`
      );
    }
  } else if (template.legal_basis_doc_number) {
    const linkPart = template.legal_basis_doc_uri
      ? ` — ${formatLarkLink(buildLuatAppUrl(template.legal_basis_doc_uri), template.legal_basis_doc_uri)}`
      : "";
    legalBasisLines.push(
      `• **${escapeLarkMarkdown(template.legal_basis_doc_number)}**${linkPart}`
    );
  }
  if (legalBasisLines.length > 0) {
    elements.push({
      tag: "div",
      text: {
        tag: "lark_md",
        content: `📚 **Căn cứ pháp lý:**\n${legalBasisLines.join("\n")}`,
      },
    });
  }

  if (
    Array.isArray(template.compliance_notes) &&
    template.compliance_notes.length > 0
  ) {
    const noteLines = template.compliance_notes
      .slice(0, 6)
      .map(
        (note) => `• ${escapeLarkMarkdown(truncatePlainText(note, 220))}`
      );
    elements.push({
      tag: "div",
      text: {
        tag: "lark_md",
        content: `🛡️ **Lưu ý tuân thủ:**\n${noteLines.join("\n")}`,
      },
    });
  }

  const safeDocxUrl = resolveSafeDocxDownloadUrl(
    template.docx_download_path,
    pinnedApiOrigin
  );
  const safeGovDownloadUrl = sanitizeOfficialGovDownloadUrl(
    template.download_url
  );
  const safeGovSourceUrl = sanitizeOfficialGovDownloadUrl(template.source_url);
  const luatTarget =
    template.reader_node_uri ||
    template.legal_basis_doc_uri ||
    template.legal_basis_doc_number ||
    template.title;

  const actions: Array<{
    tag: "button";
    text: { tag: "plain_text"; content: string };
    type?: "default" | "primary";
    url: string;
  }> = [];

  if (safeDocxUrl) {
    actions.push({
      tag: "button",
      text: { tag: "plain_text", content: "Tải hợp đồng (.docx)" },
      type: "primary",
      url: safeDocxUrl,
    });
  }
  if (safeGovDownloadUrl) {
    actions.push({
      tag: "button",
      text: { tag: "plain_text", content: "Tải biểu mẫu chính thức" },
      type: actions.length === 0 ? "primary" : "default",
      url: safeGovDownloadUrl,
    });
  }
  if (safeGovSourceUrl && safeGovSourceUrl !== safeGovDownloadUrl) {
    actions.push({
      tag: "button",
      text: { tag: "plain_text", content: "Nguồn cơ quan nhà nước" },
      type: "default",
      url: safeGovSourceUrl,
    });
  }
  actions.push({
    tag: "button",
    text: { tag: "plain_text", content: "Mở trên Luat.app" },
    type: actions.length === 0 ? "primary" : "default",
    url: buildLuatAppUrl(luatTarget),
  });

  elements.push({ tag: "action", actions });

  const hasUnverifiedExternalUrl =
    (Boolean(template.download_url) && !safeGovDownloadUrl) ||
    (Boolean(template.source_url) && !safeGovSourceUrl) ||
    (Boolean(template.docx_download_path) && !safeDocxUrl);
  const noteElements: Array<{ tag: "lark_md"; content: string }> = [
    ...(hasUnverifiedExternalUrl
      ? [
          {
            tag: "lark_md" as const,
            content:
              "🔒 Một số đường dẫn tải ngoài chưa thuộc danh sách chính thức (*.gov.vn, vbpl.vn, quochoi.vn) hoặc không hợp lệ đã bị ẩn.",
          },
        ]
      : []),
    { tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT },
  ];
  elements.push({ tag: "note", elements: noteElements });

  return elements;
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
 * Escapes Slack mrkdwn special characters (`&`, `<`, `>`).
 */
export function escapeSlackMrkdwn(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function encodeUrlDelimiters(safeUrl: string): string {
  return safeUrl
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("|", "%7C")
    .replaceAll("<", "%3C")
    .replaceAll(">", "%3E");
}

function formatSlackLink(url: string | null | undefined, label: string): string {
  const safeUrl = sanitizeHttpUrl(url);
  if (!safeUrl) {
    return escapeSlackMrkdwn(label);
  }
  return `<${encodeUrlDelimiters(safeUrl)}|${escapeSlackMrkdwn(label)}>`;
}

function escapeLarkMarkdown(text: string): string {
  return text.replace(/([\\*`~[\]<>])/g, "\\$1");
}

function escapeLarkCode(text: string): string {
  return text.replaceAll("`", "'");
}

function formatLarkLink(url: string | null | undefined, label: string): string {
  const safeUrl = sanitizeHttpUrl(url);
  if (!safeUrl) {
    return escapeLarkMarkdown(label);
  }
  return `[${escapeLarkMarkdown(label)}](${encodeUrlDelimiters(safeUrl)})`;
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

function slackHeader(title: string): SlackBlock {
  return {
    type: "header",
    text: {
      type: "plain_text",
      text: truncatePlainText(title, 150),
      emoji: true,
    },
  };
}

function slackSection(mrkdwn: string): SlackBlock {
  return {
    type: "section",
    text: {
      type: "mrkdwn",
      text: truncatePlainTextPreservingNewlines(mrkdwn, 2900),
    },
  };
}

function slackDisclaimerContext(extra?: string): SlackBlock {
  const parts = [
    ...(extra ? [extra] : []),
    `⚖️ _Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý. Xem đầy đủ tại ${formatSlackLink(LUAT_APP_URL, "luat.app")}._`,
  ];
  return {
    type: "context",
    elements: [{ type: "mrkdwn", text: parts.join("\n") }],
  };
}

function truncatePlainTextPreservingNewlines(
  text: string,
  maxLength: number
): string {
  const normalized = text.trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function slackField(mrkdwn: string): { type: "mrkdwn"; text: string } {
  return {
    type: "mrkdwn",
    text: truncatePlainTextPreservingNewlines(mrkdwn, 1800),
  };
}

function formatEvidenceItemSlack(item: EvidenceItem, index: number): string {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_at_date] ??
    String(item.effectiveness_at_date);
  const tierLabel =
    QUALITY_TIER_LABELS[item.quality_tier] ?? String(item.quality_tier);
  const docTitle = item.title
    ? ` — ${escapeSlackMrkdwn(truncatePlainText(item.title, 100))}`
    : "";
  const breadcrumb = item.breadcrumb
    ? `\n📍 _${escapeSlackMrkdwn(truncatePlainText(item.breadcrumb, 90))}_`
    : "";
  const excerpt = escapeSlackMrkdwn(truncatePlainText(item.excerpt, 240));
  const luatUrl = buildLuatAppUrl(item.node_uri || item.doc_number);
  const safeOfficial = sanitizeHttpUrl(item.official_url);

  const links = [formatSlackLink(luatUrl, "Xem trên Luat.app")];
  if (safeOfficial) {
    links.push(formatSlackLink(safeOfficial, "Nguồn chính thức"));
  }

  return [
    `*${index + 1}. ${escapeSlackMrkdwn(item.doc_number)}*${docTitle}`,
    `${statusLabel} · Chuẩn *${escapeSlackMrkdwn(tierLabel)}* · ${escapeSlackMrkdwn(formatValidRange(item.valid_range))}`,
    `URI: \`${escapeSlackMrkdwn(item.node_uri)}\`${breadcrumb}`,
    `> “${excerpt}”`,
    `🔗 ${links.join(" · ")}`,
  ].join("\n");
}

function formatEvidenceItemLark(item: EvidenceItem, index: number): string {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_at_date] ??
    String(item.effectiveness_at_date);
  const tierLabel =
    QUALITY_TIER_LABELS[item.quality_tier] ?? String(item.quality_tier);
  const docTitle = item.title
    ? ` — ${escapeLarkMarkdown(truncatePlainText(item.title, 100))}`
    : "";
  const breadcrumb = item.breadcrumb
    ? `\n📍 *Vị trí:* ${escapeLarkMarkdown(truncatePlainText(item.breadcrumb, 90))}`
    : "";
  const excerpt = escapeLarkMarkdown(truncatePlainText(item.excerpt, 240));
  const luatUrl = buildLuatAppUrl(item.node_uri || item.doc_number);
  const safeOfficial = sanitizeHttpUrl(item.official_url);

  const links = [formatLarkLink(luatUrl, "Xem trên Luat.app")];
  if (safeOfficial) {
    links.push(formatLarkLink(safeOfficial, "Nguồn chính thức"));
  }

  return [
    `**${index + 1}. ${escapeLarkMarkdown(item.doc_number)}**${docTitle}`,
    `${statusLabel} · Chuẩn **${escapeLarkMarkdown(tierLabel)}** · ${escapeLarkMarkdown(formatValidRange(item.valid_range))}`,
    `URI: \`${escapeLarkCode(item.node_uri)}\`${breadcrumb}`,
    `“${excerpt}”`,
    `🔗 ${links.join(" · ")}`,
  ].join("\n");
}

/**
 * Strictly validates an official Vietnamese legal catalog source URL against
 * `*.gov.vn`, `vbpl.vn`, `quochoi.vn`, or `chinhphu.vn` (HTTPS-only, default port, no userinfo/control chars/whitespace).
 */
export function sanitizeOfficialCatalogUrl(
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

/**
 * Returns `true` when a catalog item is a consolidated editorial text (Văn bản hợp nhất / VBHN),
 * which must be strictly separated from operative primary/amending legislation.
 */
export function isCatalogVbhnItem(item: BrowseCatalogItem): boolean {
  if (item.doc_type === "vbhn") {
    return true;
  }
  const uriLower = (item.doc_uri ?? "").trim().toLowerCase();
  if (uriLower.startsWith("vn/vbhn/")) {
    return true;
  }
  return /\/vbhn(?:-[a-z0-9]+)?$/i.test((item.doc_number ?? "").trim());
}

function formatCatalogFilterSummaryPlain(filters: {
  domain?: string;
  doc_type?: string;
  year?: number;
}): string {
  const parts: string[] = [];
  if (filters.domain) parts.push(`domain:${filters.domain}`);
  if (filters.doc_type) parts.push(`loai:${filters.doc_type}`);
  if (filters.year !== undefined) parts.push(`nam:${filters.year}`);
  return parts.join(" · ");
}

function formatCatalogItemSlack(
  item: BrowseCatalogItem,
  index: number
): string {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    String(item.effectiveness_status);
  const tierLabel =
    QUALITY_TIER_LABELS[item.quality_tier] ?? String(item.quality_tier);
  const typeLabel = item.doc_type_label || item.doc_type;
  const vbhn = isCatalogVbhnItem(item);

  const lines: string[] = [
    `*${index + 1}. ${escapeSlackMrkdwn(item.doc_number)}* — ${escapeSlackMrkdwn(truncatePlainText(item.title, 150))}`,
    `${statusLabel} · Loại: *${escapeSlackMrkdwn(typeLabel)}* · Tier: \`${escapeSlackCode(tierLabel)}\``,
  ];

  if (vbhn) {
    lines.push(
      `📘 *VBHN (Văn bản hợp nhất — tham khảo biên tập, không có hiệu lực pháp lý độc lập / non-operative)*`
    );
  }

  const metaParts: string[] = [
    `URI: \`${escapeSlackCode(item.doc_uri)}\``,
    ...(item.issuer ? [`Cơ quan: ${escapeSlackMrkdwn(truncatePlainText(item.issuer, 80))}`] : []),
    ...(item.issued_date ? [`Ban hành: \`${escapeSlackCode(item.issued_date)}\``] : []),
    ...(item.effective_date ? [`Hiệu lực: \`${escapeSlackCode(item.effective_date)}\``] : []),
  ];
  lines.push(metaParts.join(" · "));

  if (Array.isArray(item.domains) && item.domains.length > 0) {
    const domainList = item.domains
      .slice(0, 4)
      .map((d) => `\`${escapeSlackCode(truncatePlainText(d, 40))}\``)
      .join(", ");
    lines.push(`🏷️ Lĩnh vực: ${domainList}`);
  }

  const links: string[] = [];
  const safeOfficialUrl = sanitizeOfficialCatalogUrl(item.official_url);
  if (safeOfficialUrl) {
    links.push(formatSlackLink(safeOfficialUrl, "Nguồn chính thức"));
  }
  links.push(
    formatSlackLink(
      buildLuatAppUrl(item.doc_number || item.doc_uri),
      "Xem trên Luat.app"
    )
  );
  lines.push(`🔗 ${links.join(" · ")}`);

  return lines.join("\n");
}

function formatCatalogItemLark(
  item: BrowseCatalogItem,
  index: number
): string {
  const statusLabel =
    EFFECTIVENESS_LABELS[item.effectiveness_status] ??
    String(item.effectiveness_status);
  const tierLabel =
    QUALITY_TIER_LABELS[item.quality_tier] ?? String(item.quality_tier);
  const typeLabel = item.doc_type_label || item.doc_type;
  const vbhn = isCatalogVbhnItem(item);

  const lines: string[] = [
    `**${index + 1}. ${escapeLarkMarkdown(item.doc_number)}** — ${escapeLarkMarkdown(truncatePlainText(item.title, 150))}`,
    `${statusLabel} · Loại: **${escapeLarkMarkdown(typeLabel)}** · Tier: \`${escapeLarkCode(tierLabel)}\``,
  ];

  if (vbhn) {
    lines.push(
      `📘 **VBHN (Văn bản hợp nhất — tham khảo biên tập, không có hiệu lực pháp lý độc lập / non-operative)**`
    );
  }

  const metaParts: string[] = [
    `URI: \`${escapeLarkCode(item.doc_uri)}\``,
    ...(item.issuer ? [`Cơ quan: ${escapeLarkMarkdown(truncatePlainText(item.issuer, 80))}`] : []),
    ...(item.issued_date ? [`Ban hành: \`${escapeLarkCode(item.issued_date)}\``] : []),
    ...(item.effective_date ? [`Hiệu lực: \`${escapeLarkCode(item.effective_date)}\``] : []),
  ];
  lines.push(metaParts.join(" · "));

  if (Array.isArray(item.domains) && item.domains.length > 0) {
    const domainList = item.domains
      .slice(0, 4)
      .map((d) => `\`${escapeLarkCode(truncatePlainText(d, 40))}\``)
      .join(", ");
    lines.push(`🏷️ Lĩnh vực: ${domainList}`);
  }

  const links: string[] = [];
  const safeOfficialUrl = sanitizeOfficialCatalogUrl(item.official_url);
  if (safeOfficialUrl) {
    links.push(formatLarkLink(safeOfficialUrl, "Nguồn chính thức"));
  }
  links.push(
    formatLarkLink(
      buildLuatAppUrl(item.doc_number || item.doc_uri),
      "Xem trên Luat.app"
    )
  );
  lines.push(`🔗 ${links.join(" · ")}`);

  return lines.join("\n");
}

/**
 * Renders a `CommandOutcome` as a Slack Block Kit JSON payload.
 */
export function renderSlackCommandPayload(
  outcome: CommandOutcome,
  secrets: ReadonlyArray<string | undefined> = [],
  options?: { pinnedApiOrigin?: string }
): SlackBlockKitPayload {
  const pinnedApiOrigin = options?.pinnedApiOrigin ?? DEFAULT_LAW_API_ORIGIN;
  let payload: SlackBlockKitPayload;

  switch (outcome.kind) {
    case "help":
      payload = {
        response_type: "ephemeral",
        text: "Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app) — /luat tra, /luat danhmuc, /luat hieuluc, /luat xacminh, /luat anle, /luat mst, /luat hoadon, /luat bieumau, /luat hopdong, /luat hs, /luat thutuc",
        blocks: [
          slackHeader("⚖️ Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app)"),
          slackSection(
            [
              `*Các lệnh hỗ trợ / Supported commands:*`,
              `• \`/luat tra <nội dung>\` — Tìm kiếm văn bản & trích dẫn có đối chiếu hiệu lực`,
              `• \`/luat danhmuc <từ khóa q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]\` — Duyệt & lọc danh mục văn bản (\`GET /v1/law/catalog\`, tối đa 160 ký tự \`q\`, tách bạch VBHN)`,
              `• \`/luat hieuluc <doc_uri_hoặc_số_hiệu> [YYYY-MM-DD]\` — Kiểm tra hiệu lực theo Canonical URI (\`vn/...\`) hoặc số hiệu`,
              `• \`/luat xacminh <trích dẫn>\` — Xác minh trích dẫn điều khoản, chống suy diễn (hỗ trợ \`trích dẫn | nhận định\`)`,
              `• \`/luat anle <từ khóa | slug>\` — Tra cứu hoặc xem chi tiết Án lệ TANDTC kèm nguồn \`anle.toaan.gov.vn\``,
              `• \`/luat mst <mã số thuế>\` — Rà soát rủi ro doanh nghiệp / nhà cung cấp theo MST (10, 10-3 hoặc 12 số CCCD)`,
              `• \`/luat hoadon <MST> <YYYY-MM-DD> [loại_hđ] [số_tiền_VND]\` — Kiểm tra rủi ro hóa đơn theo thời điểm (HOLD / PASS)`,
              `• \`/luat bieumau <từ khóa | id>\` — Tra cứu biểu mẫu TTHC & phụ lục pháp lý chính thức (\`*.gov.vn\`, \`vbpl.vn\`, \`quochoi.vn\`)`,
              `• \`/luat hopdong <từ khóa | curated:<slug>>\` — Tra cứu hợp đồng mẫu biên soạn sẵn kèm trường điền, lưu ý tuân thủ & tải \`.docx\``,
              `• \`/luat hs <từ khóa | mã HS | mã HS CIF FTA>\` — Tra cứu mã HS Việt Nam, thuế suất ưu đãi FTA (21 biểu thuế) & ước tính thuế nhập khẩu`,
              `• \`/luat thutuc <từ khóa | mã TTHC> [YYYY-MM-DD]\` — Tra cứu 7.145 Thủ tục hành chính DVCQG (hồ sơ, thời hạn, lệ phí & cảnh báo căn cứ)`,
              `• \`/luat help\` — Xem hướng dẫn sử dụng`,
            ].join("\n")
          ),
          slackSection(
            [
              `*Ví dụ nhanh:*`,
              `• \`/luat tra hóa đơn điện tử khởi tạo từ máy tính tiền\``,
              `• \`/luat danhmuc hóa đơn điện tử domain:thue loai:nd nam:2020\``,
              `• \`/luat hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01\``,
              `• \`/luat xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số\``,
              `• \`/luat anle tranh chấp hợp đồng đặt cọc\` hoặc \`/luat anle an-le-so-25-2018-al\``,
              `• \`/luat mst 0101234567\``,
              `• \`/luat hoadon 0101234567 2026-03-15 vat_einvoice 15000000\``,
              `• \`/luat bieumau đăng ký doanh nghiệp\` hoặc \`/luat bieumau proc:1.001234\``,
              `• \`/luat hopdong lao động\` hoặc \`/luat hopdong curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han\``,
              `• \`/luat hs laptop\`, \`/luat hs 8471.30.20\` hoặc \`/luat hs 84713020 10000 EVFTA\``,
              `• \`/luat thutuc đăng ký doanh nghiệp\` hoặc \`/luat thutuc 2.002043.H26 2026-06-01\``,
            ].join("\n")
          ),
          slackDisclaimerContext(`API: ${formatSlackLink(LUAT_API_MCP_URL, "luat.app/api-mcp")}`),
        ],
      };
      break;

    case "guide":
      payload = {
        response_type: "ephemeral",
        text: "Hãy dùng /luat tra, /luat danhmuc, /luat hieuluc, /luat xacminh, /luat anle, /luat mst, /luat hoadon, /luat bieumau, hoặc /luat hopdong.",
        blocks: [
          slackSection(
            `💡 Hãy dùng lệnh \`/luat tra <nội dung>\`, \`/luat danhmuc <từ khóa q> [domain:] [loai:] [nam:]\`, \`/luat hieuluc <uri_hoặc_số_hiệu>\`, \`/luat xacminh <trích dẫn>\`, \`/luat anle <từ khóa|slug>\`, \`/luat mst <MST>\`, \`/luat hoadon <MST> <YYYY-MM-DD>\`, \`/luat bieumau <từ khóa|id>\`, hoặc \`/luat hopdong <từ khóa|curated:slug>\`. Gõ \`/luat help\` để xem ví dụ.`
          ),
          slackDisclaimerContext(),
        ],
      };
      break;

    case "usage": {
      const hintByCmd: Record<typeof outcome.command, string> = {
        tra: `ℹ️ *Cách dùng \`/luat tra\`:*\nNhập từ khóa hoặc câu hỏi pháp lý.\nVí dụ: \`/luat tra hóa đơn điện tử khởi tạo từ máy tính tiền\``,
        hieuluc: `ℹ️ *Cách dùng \`/luat hieuluc\`:*\nNhập Canonical URI (\`vn/...\`) hoặc số hiệu văn bản (có thể kèm ngày \`YYYY-MM-DD\`).\nVí dụ: \`/luat hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01\` hoặc \`/luat hieuluc 123/2020/NĐ-CP\``,
        xacminh: `ℹ️ *Cách dùng \`/luat xacminh\`:*\nNhập số hiệu văn bản / điều khoản, hoặc ngăn cách bằng dấu \`|\` để kiểm chứng nhận định.\nVí dụ: \`/luat xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số\``,
        anle: `ℹ️ *Cách dùng \`/luat anle\`:*\nNhập từ khóa tra cứu Án lệ TANDTC hoặc slug chi tiết.\nVí dụ: \`/luat anle tranh chấp hợp đồng đặt cọc\` hoặc \`/luat anle an-le-so-25-2018-al\``,
        mst: `ℹ️ *Cách dùng \`/luat mst\`:*\nNhập mã số thuế Việt Nam (10 số, 10-3 chi nhánh, hoặc 12 số CCCD hộ kinh doanh).\nVí dụ: \`/luat mst 0101234567\` hoặc \`/luat mst 0101234567-001\``,
        hoadon: `ℹ️ *Cách dùng \`/luat hoadon\`:*\nNhập \`<MST> <YYYY-MM-DD> [vat_einvoice|sales_einvoice|pos_cash_register] [số_tiền_VND]\`.\nVí dụ: \`/luat hoadon 0101234567 2026-03-15 vat_einvoice 15000000\``,
        bieumau: `ℹ️ *Cách dùng \`/luat bieumau\`:*\nNhập từ khóa tìm kiếm biểu mẫu pháp lý hoặc mã biểu mẫu (\`proc:...\`, \`app:...\`, \`curated:...\`).\nVí dụ: \`/luat bieumau đăng ký doanh nghiệp\` hoặc \`/luat bieumau proc:1.001234\``,
        hopdong: `ℹ️ *Cách dùng \`/luat hopdong\`:*\nNhập từ khóa tìm kiếm hợp đồng mẫu hoặc mã \`curated:<slug>\` để xem trường điền, lưu ý tuân thủ & tải \`.docx\`.\nVí dụ: \`/luat hopdong lao động\` hoặc \`/luat hopdong curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han\``,
        danhmuc: `ℹ️ *Cách dùng \`/luat danhmuc\`:*\nNhập từ khóa tìm kiếm danh mục \`q\` (tối đa 160 ký tự) và/hoặc bộ lọc \`domain:<slug>\`, \`loai:<doc_type>\`, \`nam:<YYYY>\`.\nVí dụ: \`/luat danhmuc hóa đơn điện tử domain:thue loai:nd nam:2020\` hoặc \`/luat danhmuc loai:luat nam:2024\``,
        hs: `ℹ️ *Cách dùng \`/luat hs\`:*\nTra cứu mã HS Việt Nam, thuế suất ưu đãi FTA (21 biểu thuế) & ước tính thuế nhập khẩu.\nVí dụ: \`/luat hs laptop\`, \`/luat hs 8471.30.20\`, \`/luat hs 84713020 10000 EVFTA\`, hoặc \`/luat hs calc 84713020 10000 EVFTA USD 25500\``,
        thutuc: `ℹ️ *Cách dùng \`/luat thutuc\` (hoặc \`/thutuc\`):*\nTra cứu 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG (hồ sơ, thời hạn, lệ phí & cảnh báo căn cứ pháp lý).\nVí dụ: \`/luat thutuc đăng ký doanh nghiệp\`, \`/luat thutuc khai sinh cap:ward toantrinh:true\`, hoặc \`/luat thutuc 2.002043.H26 2026-06-01\``,
      };
      payload = {
        response_type: "ephemeral",
        text: `Cách dùng /luat ${outcome.command}`,
        blocks: [
          slackSection(hintByCmd[outcome.command]),
          outcome.command === "hs"
            ? {
                type: "context",
                elements: [{ type: "mrkdwn", text: HS_TARIFF_DISCLAIMER_TEXT }],
              }
            : outcome.command === "thutuc"
              ? {
                  type: "context",
                  elements: [{ type: "mrkdwn", text: PROCEDURE_DISCLAIMER_TEXT }],
                }
              : slackDisclaimerContext(),
        ],
      };
      break;
    }

    case "unknown": {
      const safeCmd = truncatePlainText(outcome.rawCommand, 120);
      payload = {
        response_type: "ephemeral",
        text: `Lệnh không được hỗ trợ: ${safeCmd}`,
        blocks: [
          slackSection(
            `❓ *Lệnh không được hỗ trợ:* \`${escapeSlackMrkdwn(safeCmd)}\`\nVui lòng dùng \`/luat tra\`, \`/luat danhmuc\`, \`/luat hieuluc\`, \`/luat xacminh\`, \`/luat anle\`, \`/luat mst\`, \`/luat hoadon\`, \`/luat bieumau\`, \`/luat hopdong\` hoặc \`/luat help\`.`
          ),
          slackDisclaimerContext(),
        ],
      };
      break;
    }

    case "search": {
      const { query, pack } = outcome;
      const confidence = CONFIDENCE_LABELS[pack.confidence] ?? pack.confidence;
      const blocks: SlackBlock[] = [
        slackHeader(`🔎 Kết quả tra cứu: ${truncatePlainText(query, 90)}`),
        {
          type: "section",
          fields: [
            {
              type: "mrkdwn",
              text: `*Mốc thời gian:*\n\`${escapeSlackMrkdwn(pack.query_as_of_date)}\``,
            },
            {
              type: "mrkdwn",
              text: `*Độ tin cậy:*\n${escapeSlackMrkdwn(confidence)}`,
            },
          ],
        },
      ];

      if (pack.evidence.length === 0) {
        blocks.push(
          slackSection(
            `Không tìm thấy điều khoản khớp với truy vấn này. Tra cứu thêm tại ${formatSlackLink(buildLuatAppUrl(query), "luat.app")}.`
          )
        );
      } else {
        for (const [idx, item] of pack.evidence.slice(0, 5).entries()) {
          blocks.push({ type: "divider" });
          blocks.push(slackSection(formatEvidenceItemSlack(item, idx)));
        }
      }

      if (pack.warnings.length > 0) {
        blocks.push(
          slackSection(
            `⚠️ *Cảnh báo:*\n${pack.warnings
              .slice(0, 3)
              .map((w) => `• ${escapeSlackMrkdwn(truncatePlainText(w, 200))}`)
              .join("\n")}`
          )
        );
      }

      blocks.push(slackDisclaimerContext());
      payload = {
        response_type: "in_channel",
        text: `Kết quả tra cứu (${pack.evidence.length} trích dẫn): ${truncatePlainText(query, 100)}`,
        blocks,
      };
      break;
    }

    case "effectiveness": {
      const { result, resolvedFromCitation, docNumber } = outcome;
      const statusLabel =
        EFFECTIVENESS_LABELS[result.effectiveness_status] ??
        String(result.effectiveness_status);
      const luatUrl = buildLuatAppUrl(result.uri || docNumber);

      const blocks: SlackBlock[] = [
        slackHeader("📜 Kiểm tra hiệu lực văn bản"),
        ...(resolvedFromCitation
          ? [
              slackSection(
                `📎 *Trích dẫn đầu vào:* “${escapeSlackMrkdwn(truncatePlainText(resolvedFromCitation, 140))}”`
              ),
            ]
          : []),
        {
          type: "section",
          fields: [
            slackField(`*Canonical URI:*\n\`${escapeSlackMrkdwn(result.uri)}\``),
            slackField(`*Tại ngày:*\n\`${escapeSlackMrkdwn(result.as_of_date)}\``),
            slackField(`*Trạng thái:*\n*${escapeSlackMrkdwn(statusLabel)}*`),
            slackField(
              `*Khoảng hiệu lực:*\n${escapeSlackMrkdwn(formatValidRange(result.valid_range))}`
            ),
          ],
        },
      ];

      if (result.modifying_edges.length > 0) {
        const edgeLines = result.modifying_edges.slice(0, 6).map((edge) => {
          const rel = RELATION_LABELS[edge.relation_type] ?? edge.relation_type;
          return `• *${escapeSlackMrkdwn(rel)}* từ \`${escapeSlackMrkdwn(edge.source_node_uri)}\` (hiệu lực ${escapeSlackMrkdwn(edge.effective_from)})`;
        });
        blocks.push(
          slackSection(`🔄 *Văn bản tác động liên quan:*\n${edgeLines.join("\n")}`)
        );
      }

      if (result.warnings.length > 0) {
        blocks.push(
          slackSection(
            `⚠️ *Cảnh báo:*\n${result.warnings
              .slice(0, 3)
              .map((w) => `• ${escapeSlackMrkdwn(truncatePlainText(w, 200))}`)
              .join("\n")}`
          )
        );
      }

      blocks.push(
        slackSection(`🔗 ${formatSlackLink(luatUrl, "Mở văn bản trên Luat.app")}`),
        slackDisclaimerContext()
      );
      payload = {
        response_type: "in_channel",
        text: `${result.uri}: ${statusLabel} (${result.as_of_date})`,
        blocks,
      };
      break;
    }

    case "unresolvable_citation":
      payload = {
        response_type: "ephemeral",
        text: `Không xác định được Canonical URI cho ${outcome.target}`,
        blocks: [
          slackSection(
            `❓ *Không xác định được Canonical URI cho “${escapeSlackMrkdwn(truncatePlainText(outcome.target, 140))}”.*\nVui lòng nhập số hiệu đầy đủ (vd: \`123/2020/NĐ-CP\`), dùng \`/luat tra\` để lấy URI chuẩn, hoặc tra cứu tại ${formatSlackLink(buildLuatAppUrl(outcome.target), "luat.app")}.`
          ),
          slackDisclaimerContext(),
        ],
      };
      break;

    case "verification": {
      const { rawInput, result } = outcome;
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

      const blocks: SlackBlock[] = [
        slackHeader("🛡️ Xác minh trích dẫn pháp lý"),
        slackSection(
          `📎 *Đầu vào:* “${escapeSlackMrkdwn(truncatePlainText(rawInput, 180))}”\n📌 *Kết luận:* *${escapeSlackMrkdwn(verdictLabel)}*`
        ),
        {
          type: "section",
          fields: [
            {
              type: "mrkdwn",
              text: `*Văn bản / điều khoản:*\n${escapeSlackMrkdwn(existsLabel)}`,
            },
            {
              type: "mrkdwn",
              text: `*Hiệu lực (${escapeSlackMrkdwn(result.evidence_pack.query_as_of_date)}):*\n${escapeSlackMrkdwn(effectiveLabel)}`,
            },
          ],
        },
      ];

      for (const [idx, item] of result.evidence_pack.evidence
        .slice(0, 3)
        .entries()) {
        blocks.push({ type: "divider" });
        blocks.push(slackSection(formatEvidenceItemSlack(item, idx)));
      }

      if (result.evidence_pack.evidence.length === 0) {
        blocks.push(
          slackSection(
            `🔗 ${formatSlackLink(buildLuatAppUrl(rawInput), "Tra cứu lại trên Luat.app")}`
          )
        );
      }

      if (result.evidence_pack.warnings.length > 0) {
        blocks.push(
          slackSection(
            `⚠️ *Cảnh báo:*\n${result.evidence_pack.warnings
              .slice(0, 3)
              .map((w) => `• ${escapeSlackMrkdwn(truncatePlainText(w, 200))}`)
              .join("\n")}`
          )
        );
      }

      blocks.push(slackDisclaimerContext());
      payload = {
        response_type: "in_channel",
        text: `${verdictLabel}: ${truncatePlainText(rawInput, 100)}`,
        blocks,
      };
      break;
    }

    case "anle_search": {
      const { query, result } = outcome;
      const blocks: SlackBlock[] = [
        slackHeader(`🏛️ Tra cứu Án lệ TANDTC: ${truncatePlainText(query, 90)}`),
        {
          type: "section",
          fields: [
            slackField(`*Tổng kết quả:*\n${result.total}`),
            slackField(
              `*Nguồn chính thức:*\n${formatSlackLink(ANLE_OFFICIAL_BASE_URL, "anle.toaan.gov.vn")}`
            ),
          ],
        },
      ];

      if (result.items.length === 0) {
        blocks.push(
          slackSection(
            `Không tìm thấy Án lệ phù hợp với truy vấn “${escapeSlackMrkdwn(truncatePlainText(query, 120))}”. Tra cứu trực tiếp tại ${formatSlackLink(ANLE_OFFICIAL_BASE_URL, "anle.toaan.gov.vn")}.`
          )
        );
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          blocks.push({ type: "divider" });
          blocks.push(slackSection(formatAnleSummarySlack(item, idx)));
        }
      }

      blocks.push(slackDisclaimerContext(ANLE_HIERARCHY_GUARDRAIL_VI));
      payload = {
        response_type: "in_channel",
        text: `Kết quả tra cứu Án lệ (${result.total}): ${truncatePlainText(query, 100)}`,
        blocks,
      };
      break;
    }

    case "anle_detail": {
      const { precedent } = outcome;
      const statusLabel =
        CASE_LAW_STATUS_LABELS[precedent.status] ?? precedent.status;
      const domainLabel =
        CASE_LAW_DOMAIN_LABELS[precedent.domain_slug] ?? precedent.domain_slug;
      const verifiedOfficialUrl = sanitizeAnleSourceUrl(precedent.source_url);
      const blocks: SlackBlock[] = [
        slackHeader(
          `🏛️ ${precedent.precedent_number}: ${truncatePlainText(precedent.title, 95)}`
        ),
        {
          type: "section",
          fields: [
            slackField(`*Trạng thái:*\n*${escapeSlackMrkdwn(statusLabel)}*`),
            slackField(`*Lĩnh vực:*\n${escapeSlackMrkdwn(domainLabel)}`),
            slackField(
              `*Quyết định công bố:*\n${escapeSlackMrkdwn(precedent.decision_number ?? "Chưa cập nhật")}`
            ),
            slackField(
              `*Công bố / Hiệu lực:*\n${escapeSlackMrkdwn(precedent.promulgated_date ?? "—")} / ${escapeSlackMrkdwn(precedent.effective_date ?? "—")}`
            ),
          ],
        },
        slackSection(
          [
            `*Khái quát nội dung án lệ:*\n${escapeSlackMrkdwn(truncatePlainText(precedent.legal_issue, 450))}`,
            `*Tình huống án lệ:*\n${escapeSlackMrkdwn(truncatePlainText(precedent.situation_summary, 450))}`,
            `*Giải pháp pháp lý:*\n${escapeSlackMrkdwn(truncatePlainText(precedent.legal_solution, 450))}`,
          ].join("\n\n")
        ),
      ];

      if (precedent.legal_bases.length > 0) {
        const basisLines = precedent.legal_bases.slice(0, 5).map((basis) => {
          const uriTarget = basis.node_uri ?? basis.doc_uri;
          const linkPart = uriTarget
            ? ` (${formatSlackLink(buildLuatAppUrl(uriTarget), uriTarget)})`
            : "";
          return `• ${escapeSlackMrkdwn(truncatePlainText(basis.citation_text, 160))}${linkPart}`;
        });
        blocks.push(
          slackSection(`📚 *Căn cứ pháp lý liên quan:*\n${basisLines.join("\n")}`)
        );
      }

      const detailLinks = [
        formatSlackLink(
          verifiedOfficialUrl ?? ANLE_OFFICIAL_BASE_URL,
          verifiedOfficialUrl
            ? "Xem bản chính thức trên anle.toaan.gov.vn"
            : "Mở cổng Án lệ TANDTC (anle.toaan.gov.vn)"
        ),
        formatSlackLink(
          buildLuatAppUrl(precedent.precedent_number),
          "Xem trên Luat.app"
        ),
      ];
      blocks.push(
        slackSection(`🔗 ${detailLinks.join(" · ")}`),
        slackDisclaimerContext(ANLE_HIERARCHY_GUARDRAIL_VI)
      );

      payload = {
        response_type: "in_channel",
        text: `${precedent.precedent_number} (${statusLabel}): ${truncatePlainText(precedent.title, 100)}`,
        blocks,
      };
      break;
    }

    case "business_risk": {
      const { result } = outcome;
      const gate = evaluateBusinessRiskGate(result);
      const profile = result.entity_profile;
      const statusLabel =
        BUSINESS_RISK_STATUS_LABELS[result.overall_status] ??
        result.overall_status;

      const blocks: SlackBlock[] = [
        slackHeader(`🏢 Rà soát rủi ro doanh nghiệp / MST: ${result.tax_code}`),
        slackSection(
          `📌 *Quyết định kiểm soát:* *${escapeSlackMrkdwn(gate.badge)}*\n${escapeSlackMrkdwn(gate.reasonVi)}`
        ),
        {
          type: "section",
          fields: [
            slackField(`*Mã số thuế (MST):*\n\`${escapeSlackMrkdwn(result.tax_code)}\``),
            slackField(
              `*Tên người nộp thuế:*\n${escapeSlackMrkdwn(truncatePlainText(profile.official_name ?? "Chưa xác định", 120))}`
            ),
            slackField(
              `*Trạng thái thuế:*\n\`${escapeSlackMrkdwn(profile.tax_status_code)}\`${profile.tax_status_verbatim ? ` — ${escapeSlackMrkdwn(truncatePlainText(profile.tax_status_verbatim, 80))}` : ""}`
            ),
            slackField(`*Đánh giá tổng quan:*\n${escapeSlackMrkdwn(statusLabel)}`),
          ],
        },
      ];

      if (profile.tax_department || profile.official_address) {
        const metaLines: string[] = [];
        if (profile.tax_department) {
          metaLines.push(
            `• *Cơ quan thuế quản lý:* ${escapeSlackMrkdwn(truncatePlainText(profile.tax_department, 120))}`
          );
        }
        if (profile.official_address) {
          metaLines.push(
            `• *Địa chỉ:* ${escapeSlackMrkdwn(truncatePlainText(profile.official_address, 180))}`
          );
        }
        blocks.push(slackSection(metaLines.join("\n")));
      }

      if (result.confirmed_signals.length > 0) {
        blocks.push({ type: "divider" });
        blocks.push(
          slackSection(
            `🚨 *Tín hiệu rủi ro đã xác nhận (${result.confirmed_signals.length}):*\n${result.confirmed_signals
              .slice(0, 5)
              .map((sig, idx) => formatRiskSignalSlack(sig, idx))
              .join("\n\n")}`
          )
        );
      }

      if (result.upcoming_notices && result.upcoming_notices.length > 0) {
        blocks.push(
          slackSection(
            `⏳ *Thông báo sắp hiệu lực (${result.upcoming_notices.length}):*\n${result.upcoming_notices
              .slice(0, 3)
              .map((sig, idx) => formatRiskSignalSlack(sig, idx))
              .join("\n\n")}`
          )
        );
      }

      const officialLinks = [
        sanitizeHttpUrl(result.official_deep_links.gdt_taxpayer_lookup)
          ? formatSlackLink(
              result.official_deep_links.gdt_taxpayer_lookup,
              "Tra cứu NNT (Tổng cục Thuế)"
            )
          : null,
        sanitizeHttpUrl(result.official_deep_links.gdt_invoice_risk_lookup)
          ? formatSlackLink(
              result.official_deep_links.gdt_invoice_risk_lookup,
              "Tra cứu hóa đơn rủi ro"
            )
          : null,
        sanitizeHttpUrl(result.official_deep_links.gdt_public_disclosure)
          ? formatSlackLink(
              result.official_deep_links.gdt_public_disclosure,
              "Công khai thông tin CQT"
            )
          : null,
      ].filter((x): x is string => x !== null);

      if (officialLinks.length > 0) {
        blocks.push(slackSection(`🔗 *Đối chiếu chính thức:* ${officialLinks.join(" · ")}`));
      }

      const disclaimerExtra =
        result.coverage_disclaimers.length > 0
          ? result.coverage_disclaimers
              .slice(0, 2)
              .map((d) => escapeSlackMrkdwn(truncatePlainText(d, 200)))
              .join(" · ")
          : undefined;
      blocks.push(slackDisclaimerContext(disclaimerExtra));

      payload = {
        response_type: "in_channel",
        text: `[${gate.decision}] MST ${result.tax_code}: ${statusLabel}`,
        blocks,
      };
      break;
    }

    case "invoice_risk": {
      const { result } = outcome;
      const gate = evaluateInvoiceRiskGate(result);
      const verdictLabel =
        INVOICE_TEMPORAL_VERDICT_LABELS[result.temporal_verdict] ??
        result.temporal_verdict;
      const seller = result.business_risk_summary.entity_profile;

      const blocks: SlackBlock[] = [
        slackHeader(`🧾 Kiểm tra rủi ro hóa đơn — MST ${result.tax_code}`),
        slackSection(
          `📌 *Quyết định kiểm soát:* *${escapeSlackMrkdwn(gate.badge)}*\n${escapeSlackMrkdwn(gate.reasonVi)}`
        ),
        {
          type: "section",
          fields: [
            slackField(`*Mã số thuế (MST):*\n\`${escapeSlackMrkdwn(result.tax_code)}\``),
            slackField(`*Ngày hóa đơn:*\n\`${escapeSlackMrkdwn(result.invoice_date)}\``),
            slackField(
              `*Kết luận theo thời điểm:*\n\`${escapeSlackMrkdwn(result.temporal_verdict)}\`\n${escapeSlackMrkdwn(verdictLabel)}`
            ),
            slackField(
              `*Người bán / Mã thuế:*\n${escapeSlackMrkdwn(truncatePlainText(seller.official_name ?? "Chưa xác định", 90))} (\`${escapeSlackMrkdwn(seller.tax_status_code)}\`)`
            ),
          ],
        },
      ];

      if (result.earliest_subsequent_adverse_notice_date) {
        blocks.push(
          slackSection(
            `🗓️ *Thông báo rủi ro phát sinh sau sớm nhất:* \`${escapeSlackMrkdwn(result.earliest_subsequent_adverse_notice_date)}\``
          )
        );
      }

      if (result.applicable_regime) {
        if (result.applicable_regime.gate4_approved) {
          const proofLabel =
            CASHLESS_PROOF_LABELS[
              result.applicable_regime.cashless_proof_required
            ] ?? result.applicable_regime.cashless_proof_required;
          blocks.push(
            slackSection(
              `⚖️ *Chế độ áp dụng (Gate 4 đã duyệt):* ${escapeSlackMrkdwn(result.applicable_regime.regime_label)}\n• *Ngưỡng thanh toán không dùng tiền mặt:* ${escapeSlackMrkdwn(formatVndAmount(result.applicable_regime.cashless_threshold_vnd))}\n• *Yêu cầu chứng từ:* ${escapeSlackMrkdwn(proofLabel)}`
            )
          );
        } else {
          blocks.push(
            slackSection(
              `⛔ *Chế độ áp dụng:* ${escapeSlackMrkdwn(result.applicable_regime.regime_label)} — *Chưa được phê duyệt Gate 4 (fail-closed HOLD)*`
            )
          );
        }
      }

      if (result.triggering_notices.length > 0) {
        blocks.push({ type: "divider" });
        blocks.push(
          slackSection(
            `🚨 *Thông báo thuế kích hoạt rủi ro (${result.triggering_notices.length}):*\n${result.triggering_notices
              .slice(0, 4)
              .map((sig, idx) => formatRiskSignalSlack(sig, idx))
              .join("\n\n")}`
          )
        );
      }

      if (result.statutory_citations.length > 0) {
        const citeLines = result.statutory_citations.slice(0, 4).map((cite) => {
          return `• *${escapeSlackMrkdwn(cite.doc_number)}* — ${escapeSlackMrkdwn(truncatePlainText(cite.heading, 120))} (${formatSlackLink(buildLuatAppUrl(cite.node_uri), cite.node_uri)})`;
        });
        blocks.push(
          slackSection(`📚 *Căn cứ pháp lý:*\n${citeLines.join("\n")}`)
        );
      }

      if (result.explanatory_dossier_checklist.length > 0) {
        const checklistLines = result.explanatory_dossier_checklist
          .slice(0, 4)
          .map(
            (item) =>
              `• *[${escapeSlackMrkdwn(item.required_level)}]* ${escapeSlackMrkdwn(truncatePlainText(item.title_vi, 120))}`
          );
        blocks.push(
          slackSection(`📋 *Hồ sơ giải trình cần lưu:*\n${checklistLines.join("\n")}`)
        );
      }

      if (result.warnings.length > 0) {
        blocks.push(
          slackSection(
            `⚠️ *Cảnh báo:*\n${result.warnings
              .slice(0, 3)
              .map((w) => `• ${escapeSlackMrkdwn(truncatePlainText(w, 200))}`)
              .join("\n")}`
          )
        );
      }

      const invoiceLinks = [
        sanitizeHttpUrl(
          result.business_risk_summary.official_deep_links.gdt_invoice_risk_lookup
        )
          ? formatSlackLink(
              result.business_risk_summary.official_deep_links
                .gdt_invoice_risk_lookup,
              "Tra cứu hóa đơn rủi ro (CQT)"
            )
          : null,
        sanitizeHttpUrl(
          result.business_risk_summary.official_deep_links.gdt_taxpayer_lookup
        )
          ? formatSlackLink(
              result.business_risk_summary.official_deep_links
                .gdt_taxpayer_lookup,
              "Tra cứu NNT (Tổng cục Thuế)"
            )
          : null,
      ].filter((x): x is string => x !== null);

      if (invoiceLinks.length > 0) {
        blocks.push(slackSection(`🔗 ${invoiceLinks.join(" · ")}`));
      }

      blocks.push(slackDisclaimerContext());
      payload = {
        response_type: "in_channel",
        text: `[${gate.decision}] Hóa đơn MST ${result.tax_code} (${result.invoice_date}): ${result.temporal_verdict}`,
        blocks,
      };
      break;
    }

    case "bieumau_search": {
      const { query, result } = outcome;
      const blocks: SlackBlock[] = [
        slackHeader(`📄 Tra cứu biểu mẫu pháp lý: ${truncatePlainText(query, 90)}`),
        {
          type: "section",
          fields: [
            slackField(`*Tổng kết quả:*\n${result.pagination.total_items}`),
            slackField(`*Mốc hiệu lực:*\n\`${escapeSlackCode(result.as_of_date)}\``),
          ],
        },
      ];

      if (result.items.length === 0) {
        blocks.push(
          slackSection(
            `Không tìm thấy biểu mẫu phù hợp với truy vấn “${escapeSlackMrkdwn(truncatePlainText(query, 120))}”. Tra cứu thêm tại ${formatSlackLink(buildLuatAppUrl(query), "luat.app")}.`
          )
        );
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          blocks.push({ type: "divider" });
          blocks.push(
            slackSection(formatTemplateSummarySlack(item, idx, pinnedApiOrigin))
          );
        }
        blocks.push(
          slackSection(
            `💡 _Gõ \`/luat bieumau <id>\` để xem chi tiết biểu mẫu và tải bản gốc chính thức._`
          )
        );
      }

      blocks.push(slackDisclaimerContext());
      payload = {
        response_type: "in_channel",
        text: `Kết quả tra cứu biểu mẫu (${result.pagination.total_items}): ${truncatePlainText(query, 100)}`,
        blocks,
      };
      break;
    }

    case "bieumau_detail": {
      const { template } = outcome;
      const statusLabel =
        TEMPLATE_EFFECTIVENESS_LABELS[template.effectiveness_status] ??
        template.effectiveness_status;
      payload = {
        response_type: "in_channel",
        text: `Biểu mẫu ${template.id} (${statusLabel}): ${truncatePlainText(template.title, 100)}`,
        blocks: buildTemplateDetailSlackBlocks(
          template,
          "bieumau",
          pinnedApiOrigin
        ),
      };
      break;
    }

    case "hopdong_search": {
      const { query, result } = outcome;
      const blocks: SlackBlock[] = [
        slackHeader(`📝 Tra cứu hợp đồng mẫu: ${truncatePlainText(query, 90)}`),
        {
          type: "section",
          fields: [
            slackField(`*Tổng kết quả:*\n${result.pagination.total_items}`),
            slackField(`*Mốc hiệu lực:*\n\`${escapeSlackCode(result.as_of_date)}\``),
          ],
        },
      ];

      if (result.items.length === 0) {
        blocks.push(
          slackSection(
            `Không tìm thấy hợp đồng mẫu phù hợp với truy vấn “${escapeSlackMrkdwn(truncatePlainText(query, 120))}”. Tra cứu thêm tại ${formatSlackLink(buildLuatAppUrl(query), "luat.app")}.`
          )
        );
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          blocks.push({ type: "divider" });
          blocks.push(
            slackSection(formatTemplateSummarySlack(item, idx, pinnedApiOrigin))
          );
        }
        blocks.push(
          slackSection(
            `💡 _Gõ \`/luat hopdong curated:<slug>\` để xem đầy đủ trường điền, lưu ý tuân thủ và tải file \`.docx\`._`
          )
        );
      }

      blocks.push(slackDisclaimerContext());
      payload = {
        response_type: "in_channel",
        text: `Kết quả tra cứu hợp đồng mẫu (${result.pagination.total_items}): ${truncatePlainText(query, 100)}`,
        blocks,
      };
      break;
    }

    case "hopdong_detail": {
      const { template } = outcome;
      const statusLabel =
        TEMPLATE_EFFECTIVENESS_LABELS[template.effectiveness_status] ??
        template.effectiveness_status;
      payload = {
        response_type: "in_channel",
        text: `Hợp đồng mẫu ${template.id} (${statusLabel}): ${truncatePlainText(template.title, 100)}`,
        blocks: buildTemplateDetailSlackBlocks(
          template,
          "hopdong",
          pinnedApiOrigin
        ),
      };
      break;
    }

    case "catalog": {
      const { query, filters, result } = outcome;
      const items = Array.isArray(result.items) ? result.items.slice(0, 5) : [];
      const totalItems = result.pagination?.total_items ?? items.length;
      const totalDocs = result.facets?.total_documents ?? totalItems;
      const page = result.pagination?.page ?? 1;
      const totalPages = result.pagination?.total_pages ?? 0;
      const filterSummary = formatCatalogFilterSummaryPlain(filters);
      const headerSuffix = query
        ? truncatePlainText(query, 80)
        : truncatePlainText(filterSummary || "Tất cả văn bản", 80);

      const blocks: SlackBlock[] = [
        slackHeader(`📚 Danh mục văn bản: ${headerSuffix}`),
      ];

      if (result.degraded === true) {
        blocks.push(
          slackSection(`*${escapeSlackMrkdwn(CATALOG_DEGRADED_WARNING_VI)}*`)
        );
      }

      const summaryFields = [
        slackField(
          `*Mốc thời gian:*\n\`${escapeSlackCode(result.as_of_date)}\``
        ),
        slackField(
          `*Kết quả:*\n${totalItems} văn bản khớp (trang ${page}/${totalPages || 1} · tổng kho ${totalDocs})`
        ),
      ];
      if (filterSummary) {
        summaryFields.push(
          slackField(`*Bộ lọc:*\n\`${escapeSlackCode(filterSummary)}\``)
        );
      }
      blocks.push({ type: "section", fields: summaryFields });

      const operativeItems = items.filter((item) => !isCatalogVbhnItem(item));
      const vbhnItems = items.filter((item) => isCatalogVbhnItem(item));
      const hasVbhnContext =
        vbhnItems.length > 0 ||
        filters.doc_type === "vbhn" ||
        filters.doc_type === "van_ban_hop_nhat";

      if (items.length === 0) {
        blocks.push(
          slackSection(
            `Không tìm thấy văn bản phù hợp trong danh mục. Tra cứu thêm tại ${formatSlackLink(buildLuatAppUrl(query), "luat.app")}.`
          )
        );
      } else {
        for (const [idx, item] of operativeItems.entries()) {
          blocks.push({ type: "divider" });
          blocks.push(slackSection(formatCatalogItemSlack(item, idx)));
        }
        if (vbhnItems.length > 0) {
          blocks.push({ type: "divider" });
          blocks.push(
            slackSection(
              `📘 *Văn bản hợp nhất (VBHN — chỉ tham khảo biên tập, tách bạch khỏi văn bản quy phạm pháp luật gốc):*`
            )
          );
          for (const [idx, item] of vbhnItems.entries()) {
            blocks.push(
              slackSection(
                formatCatalogItemSlack(item, operativeItems.length + idx)
              )
            );
          }
        }
      }

      if (hasVbhnContext) {
        blocks.push(slackSection(escapeSlackMrkdwn(CATALOG_VBHN_SEPARATION_NOTICE_VI)));
      }

      blocks.push(slackDisclaimerContext());
      payload = {
        response_type: "in_channel",
        text: `${result.degraded === true ? "[DEGRADED] " : ""}Danh mục văn bản (${totalItems} kết quả): ${headerSuffix}`,
        blocks,
      };
      break;
    }

    case "hs_search": {
      const { query, result } = outcome;
      const blocks: SlackBlock[] = [
        slackHeader(`📦 Tra cứu mã HS: “${truncatePlainText(query, 80)}”`),
        slackSection(
          `Tìm thấy *${result.total}* mã HS (hiển thị ${result.items.length})${result.as_of ? ` · Mốc: \`${escapeSlackMrkdwn(result.as_of)}\`` : ""}`
        ),
      ];
      if (result.items.length === 0) {
        blocks.push(
          slackSection(
            `Không tìm thấy mã HS phù hợp. Tra cứu thêm tại ${formatSlackLink(buildLuatHsCodeUrl(query), "luat.app/hs-code")}.`
          )
        );
      } else {
        for (const [idx, item] of result.items.entries()) {
          blocks.push({ type: "divider" });
          blocks.push(slackSection(formatHsSummaryItemSlack(item, idx)));
        }
      }
      blocks.push({
        type: "context",
        elements: [{ type: "mrkdwn", text: HS_TARIFF_DISCLAIMER_TEXT }],
      });
      payload = {
        response_type: "in_channel",
        text: `Tra cứu mã HS "${query}": ${result.total} kết quả`,
        blocks,
      };
      break;
    }

    case "hs_detail": {
      const { detail, regime } = outcome;
      const codeDisplay = detail.code_formatted || detail.code;
      const blocks: SlackBlock[] = [
        slackHeader(`📦 Chi tiết mã HS ${codeDisplay}`),
        slackSection(
          [
            `*Mô tả (VI):* ${escapeSlackMrkdwn(truncatePlainText(detail.description_vi, 260))}`,
            ...(detail.description_en
              ? [
                  `*Mô tả (EN):* ${escapeSlackMrkdwn(truncatePlainText(detail.description_en, 200))}`,
                ]
              : []),
            `Chương: \`${escapeSlackMrkdwn(detail.chapter)}\` · Cấp: \`${detail.level} số\`${detail.unit_vi ? ` · ĐVT: *${escapeSlackMrkdwn(detail.unit_vi)}*` : ""}${detail.as_of ? ` · Mốc: \`${escapeSlackMrkdwn(detail.as_of)}\`` : ""}`,
          ].join("\n")
        ),
      ];
      if (detail.best_preferential_rate) {
        const best = detail.best_preferential_rate;
        blocks.push(
          slackSection(
            `⭐ *Ưu đãi FTA tốt nhất:* \`${escapeSlackMrkdwn(best.regime)}\` — *${escapeSlackMrkdwn(formatHsRateText(best.rate_pct, best.rate_text))}*${best.co_form ? ` (C/O ${escapeSlackMrkdwn(best.co_form)})` : ""}`
          )
        );
      }
      const matchedRates = regime
        ? detail.rates.filter((r) => r.regime === regime)
        : detail.rates.slice(0, 12);
      if (regime && matchedRates.length === 0) {
        blocks.push({ type: "divider" });
        blocks.push(
          slackSection(
            `ℹ️ Không có dữ liệu biểu thuế \`${escapeSlackMrkdwn(regime)}\` cho mã HS này.`
          )
        );
        if (detail.rates.length > 0) {
          const shown = detail.rates.slice(0, 12);
          const omitted = detail.rates.length - shown.length;
          blocks.push(
            slackSection(
              [
                `*Biểu thuế hiện có (${detail.rates.length} biểu thuế):*`,
                ...shown.map(formatHsRateSlackLine),
                ...(omitted > 0
                  ? [`_… và ${omitted} biểu thuế khác — xem tại ${formatSlackLink(buildLuatHsCodeUrl(detail.code), "luat.app/hs-code")}_`]
                  : []),
              ].join("\n")
            )
          );
        }
      } else if (matchedRates.length > 0) {
        const omitted = !regime ? detail.rates.length - matchedRates.length : 0;
        blocks.push({ type: "divider" });
        blocks.push(
          slackSection(
            [
              regime
                ? `*Biểu thuế (${escapeSlackMrkdwn(regime)}):*`
                : `*Biểu thuế nhập khẩu / FTA (${detail.rates.length} biểu thuế):*`,
              ...matchedRates.map(formatHsRateSlackLine),
              ...(omitted > 0
                ? [`_… và ${omitted} biểu thuế khác — xem tại ${formatSlackLink(buildLuatHsCodeUrl(detail.code), "luat.app/hs-code")}_`]
                : []),
            ].join("\n")
          )
        );
      } else {
        blocks.push({ type: "divider" });
        blocks.push(slackSection(`ℹ️ Chưa có dữ liệu biểu thuế cho mã HS này.`));
      }
      const safeSourceUrl = sanitizeHsSourceUrl(detail.source_url);
      const actionButtons: Array<{
        type: "button";
        text: { type: "plain_text"; text: string; emoji?: boolean };
        url: string;
        style?: "primary" | "danger";
      }> = [
        {
          type: "button",
          text: { type: "plain_text", text: "Mở trên Luat.app/hs-code", emoji: true },
          url: buildLuatHsCodeUrl(detail.code),
          style: "primary",
        },
      ];
      if (safeSourceUrl) {
        actionButtons.push({
          type: "button",
          text: { type: "plain_text", text: "Nguồn biểu thuế", emoji: true },
          url: safeSourceUrl,
        });
      }
      blocks.push({ type: "actions", elements: actionButtons });
      blocks.push({
        type: "context",
        elements: [{ type: "mrkdwn", text: HS_TARIFF_DISCLAIMER_TEXT }],
      });
      payload = {
        response_type: "in_channel",
        text: `Chi tiết mã HS ${codeDisplay} — ${truncatePlainText(detail.description_vi, 120)}`,
        blocks,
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
      const blocks: SlackBlock[] = [
        slackHeader(`🧮 Ước tính thuế nhập khẩu — HS ${codeDisplay}`),
        slackSection(
          [
            `*Hàng hóa:* ${escapeSlackMrkdwn(truncatePlainText(result.description_vi, 200))}`,
            `*Biểu thuế:* \`${escapeSlackMrkdwn(result.regime)}\`${result.co_form ? ` (C/O ${escapeSlackMrkdwn(result.co_form)})` : ""} · Mốc: \`${escapeSlackMrkdwn(result.as_of)}\``,
            `• Trị giá CIF: *${escapeSlackMrkdwn(cifDisplay)}*`,
            `• Thuế nhập khẩu (${escapeSlackMrkdwn(formatHsRateText(result.import_duty_rate_pct, result.import_duty_rate_text))}): *${escapeSlackMrkdwn(formatHsVndAmount(result.import_duty_vnd))} VND*`,
            ...(result.sct_rate_pct !== null && result.sct_rate_pct !== undefined
              ? [
                  `• Thuế TTĐB (${result.sct_rate_pct}%): *${escapeSlackMrkdwn(formatHsVndAmount(result.sct_vnd))} VND*`,
                ]
              : []),
            `• Thuế GTGT (${escapeSlackMrkdwn(formatHsRateText(result.vat_rate_pct, result.vat_rate_text))}): *${escapeSlackMrkdwn(formatHsVndAmount(result.vat_vnd))} VND*`,
            `• *Tổng thuế ước tính: ${escapeSlackMrkdwn(formatHsVndAmount(result.total_tax_vnd))} VND*`,
            `• *Tổng chi phí hạ cánh (Landed cost): ${escapeSlackMrkdwn(formatHsVndAmount(result.landed_cost_vnd))} VND*`,
            ...(result.notes
              ? [`_Ghi chú:_ ${escapeSlackMrkdwn(truncatePlainText(result.notes, 200))}`]
              : []),
          ].join("\n")
        ),
        {
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: "Tra cứu tại Luat.app/hs-code", emoji: true },
              url: buildLuatHsCodeUrl(result.hs_code),
              style: "primary",
            },
          ],
        },
        {
          type: "context",
          elements: [{ type: "mrkdwn", text: HS_TARIFF_DISCLAIMER_TEXT }],
        },
      ];
      payload = {
        response_type: "in_channel",
        text: `Ước tính thuế HS ${codeDisplay} (${result.regime}): Tổng thuế ${formatHsVndAmount(result.total_tax_vnd)} VND`,
        blocks,
      };
      break;
    }

    case "thutuc_search": {
      const { queryLabel, result } = outcome;
      const blocks: SlackBlock[] = [
        slackHeader(`🏛️ Tra cứu TTHC DVCQG`),
        slackSection(
          `*Từ khóa:* “${escapeSlackMrkdwn(truncatePlainText(queryLabel, 120))}”\n📊 Tìm thấy *${result.pagination.total_items}* thủ tục (trang ${result.pagination.page}/${Math.max(1, result.pagination.total_pages)})`
        ),
      ];
      if (result.items.length === 0) {
        blocks.push(
          slackSection(
            `Không tìm thấy thủ tục hành chính phù hợp trên Cổng DVCQG.\nGợi ý: Thử từ khóa ngắn gọn hơn hoặc tra trực tiếp theo mã TTHC (vd: \`/luat thutuc 2.002043.H26\`).`
          )
        );
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
          const channels = formatProcedureChannels(item);
          blocks.push(
            slackSection(
              [
                `*${idx + 1}. ${escapeSlackMrkdwn(truncatePlainText(item.name, 160))}*`,
                `• Mã TTHC: \`${escapeSlackMrkdwn(item.procedure_code)}\` · Cấp: ${escapeSlackMrkdwn(formatProcedureLevels(item))}${channels ? ` · ${escapeSlackMrkdwn(channels)}` : ""}`,
                ...(item.promulgating_agency_name
                  ? [`• Cơ quan: ${escapeSlackMrkdwn(truncatePlainText(item.promulgating_agency_name, 100))}`]
                  : []),
                ...(item.has_drift_alert
                  ? [`⚠️ *CẢNH BÁO CĂN CỨ PHÁP LÝ:* Có văn bản căn cứ hết/đổi hiệu lực`]
                  : []),
                ...(safeUrl
                  ? [`🔗 ${formatSlackLink(safeUrl, "Xem trên Cổng DVCQG")}`]
                  : []),
              ].join("\n")
            )
          );
        }
        if (result.items.length > 5) {
          blocks.push(
            slackSection(
              `_(+${result.items.length - 5} kết quả khác trên trang này đã rút gọn — dùng \`page:\` hoặc thu hẹp từ khóa)_`
            )
          );
        }
        blocks.push(
          slackSection(
            `💡 Xem chi tiết hồ sơ, lệ phí & căn cứ: \`/luat thutuc <mã TTHC> [YYYY-MM-DD]\``
          )
        );
      }
      blocks.push({
        type: "context",
        elements: [{ type: "mrkdwn", text: PROCEDURE_DISCLAIMER_TEXT }],
      });
      payload = {
        response_type: "in_channel",
        text: `Kết quả tra cứu TTHC: ${queryLabel} (${result.pagination.total_items} thủ tục)`,
        blocks,
      };
      break;
    }

    case "thutuc_detail": {
      const { detail } = outcome;
      const blocks: SlackBlock[] = [
        slackHeader(`🏛️ TTHC ${truncatePlainText(detail.procedure_code, 60)}`),
      ];
      const driftedBases = detail.legal_bases.filter((b) => b.drift_alert);
      if (detail.has_drift_alert || driftedBases.length > 0) {
        blocks.push(
          slackSection(
            [
              `⚠️ *CẢNH BÁO CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT — mốc \`${escapeSlackMrkdwn(detail.as_of_date)}\`):*`,
              ...(driftedBases.length > 0
                ? driftedBases
                    .slice(0, 4)
                    .map((b) => `• ${escapeSlackMrkdwn(formatProcedureDriftSummary(b))}`)
                : [
                    `• Thủ tục có căn cứ pháp lý đã thay đổi hoặc hết hiệu lực tại ngày ${escapeSlackMrkdwn(detail.as_of_date)}.`,
                  ]),
            ].join("\n")
          )
        );
      }
      const channels = formatProcedureChannels(detail);
      blocks.push(
        slackSection(
          [
            `*${escapeSlackMrkdwn(truncatePlainText(detail.name, 220))}*`,
            `• Mã TTHC: \`${escapeSlackMrkdwn(detail.procedure_code)}\` · Slug: \`${escapeSlackMrkdwn(detail.slug)}\``,
            `• Cấp thực hiện: ${escapeSlackMrkdwn(formatProcedureLevels(detail))}${channels ? ` · ${escapeSlackMrkdwn(channels)}` : ""}`,
            ...(detail.promulgating_agency_name
              ? [`• Cơ quan ban hành: ${escapeSlackMrkdwn(truncatePlainText(detail.promulgating_agency_name, 120))}`]
              : []),
            ...(detail.executing_agencies
              ? [`• Cơ quan thực hiện: ${escapeSlackMrkdwn(truncatePlainText(detail.executing_agencies, 140))}`]
              : []),
            `• Mốc đánh giá (\`as_of_date\`): \`${escapeSlackMrkdwn(detail.as_of_date)}\` · Căn cứ: ${detail.linked_legal_basis_count}/${detail.legal_basis_count} VBQPPL`,
          ].join("\n")
        )
      );
      if (detail.execution_methods.length > 0) {
        blocks.push(
          slackSection(
            [
              `*⏱️ Cách thức, thời hạn & lệ phí:*`,
              ...detail.execution_methods
                .slice(0, 4)
                .map((m) => `• ${escapeSlackMrkdwn(formatProcedureMethodSummary(m))}`),
            ].join("\n")
          )
        );
      }
      const dossierLines: string[] = [];
      for (const execCase of detail.execution_cases.slice(0, 2)) {
        if (execCase.name && detail.execution_cases.length > 1) {
          dossierLines.push(`_${escapeSlackMrkdwn(truncatePlainText(execCase.name, 80))}_`);
        }
        for (const comp of execCase.profile_components.slice(0, 5)) {
          const qtyParts: string[] = [];
          if (typeof comp.original_qty === "number") qtyParts.push(`Bản chính: ${comp.original_qty}`);
          if (typeof comp.copy_qty === "number") qtyParts.push(`Bản sao: ${comp.copy_qty}`);
          const reqBadge = comp.required ? "Bắt buộc" : "Tùy chọn";
          dossierLines.push(
            `• ${escapeSlackMrkdwn(truncatePlainText(comp.name, 120))} (${reqBadge}${qtyParts.length > 0 ? `, ${qtyParts.join(", ")}` : ""})`
          );
        }
      }
      if (dossierLines.length > 0) {
        blocks.push(
          slackSection([`*📋 Thành phần hồ sơ:*`, ...dossierLines].join("\n"))
        );
      }
      const safeUrl = sanitizeDvcqgSourceUrl(detail.source_url);
      if (safeUrl) {
        blocks.push({
          type: "actions",
          elements: [
            {
              type: "button",
              text: { type: "plain_text", text: "Mở trên Cổng DVCQG", emoji: true },
              url: safeUrl,
              style: "primary",
            },
          ],
        });
      }
      blocks.push({
        type: "context",
        elements: [{ type: "mrkdwn", text: PROCEDURE_DISCLAIMER_TEXT }],
      });
      payload = {
        response_type: "in_channel",
        text: `TTHC ${detail.procedure_code}: ${detail.name}`,
        blocks,
      };
      break;
    }

    case "error":
      payload = {
        response_type: "ephemeral",
        text: `${outcome.summaryVi} ${outcome.detailVi}`,
        blocks: [
          slackSection(
            `⚠️ *${escapeSlackMrkdwn(outcome.summaryVi)}*\n${escapeSlackMrkdwn(outcome.detailVi)}`
          ),
          slackDisclaimerContext(),
        ],
      };
      break;
  }

  return redactPayloadStrings(payload, secrets);
}

/**
 * Renders a `CommandOutcome` as a Lark / Feishu Interactive Card payload.
 */
export function renderLarkCommandCard(
  outcome: CommandOutcome,
  secrets: ReadonlyArray<string | undefined> = [],
  options?: { pinnedApiOrigin?: string }
): LarkInteractiveCardPayload {
  const pinnedApiOrigin = options?.pinnedApiOrigin ?? DEFAULT_LAW_API_ORIGIN;
  let payload: LarkInteractiveCardPayload;

  switch (outcome.kind) {
    case "help":
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: "⚖️ Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app)",
            },
          },
          elements: [
            {
              tag: "div",
              text: {
                tag: "lark_md",
                content: [
                  `**Các lệnh hỗ trợ / Supported commands:**`,
                  `• \`/tra <nội dung>\` — Tìm kiếm văn bản & trích dẫn có đối chiếu hiệu lực`,
                  `• \`/danhmuc <từ khóa q> [domain:<slug>] [loai:<doc_type>] [nam:<YYYY>]\` — Duyệt & lọc danh mục văn bản (\`GET /v1/law/catalog\`, tối đa 160 ký tự \`q\`, tách bạch VBHN)`,
                  `• \`/hieuluc <doc_uri_hoặc_số_hiệu> [YYYY-MM-DD]\` — Kiểm tra hiệu lực theo Canonical URI (\`vn/...\`) hoặc số hiệu`,
                  `• \`/xacminh <trích dẫn>\` — Xác minh trích dẫn điều khoản, chống suy diễn (hỗ trợ \`trích dẫn | nhận định\`)`,
                  `• \`/anle <từ khóa | slug>\` — Tra cứu hoặc xem chi tiết Án lệ TANDTC kèm nguồn \`anle.toaan.gov.vn\``,
                  `• \`/mst <mã số thuế>\` — Rà soát rủi ro doanh nghiệp / nhà cung cấp theo MST (10, 10-3 hoặc 12 số CCCD)`,
                  `• \`/hoadon <MST> <YYYY-MM-DD> [loại_hđ] [số_tiền_VND]\` — Kiểm tra rủi ro hóa đơn theo thời điểm (HOLD / PASS)`,
                  `• \`/bieumau <từ khóa | id>\` — Tra cứu biểu mẫu TTHC & phụ lục pháp lý chính thức (\`*.gov.vn\`, \`vbpl.vn\`, \`quochoi.vn\`)`,
                  `• \`/hopdong <từ khóa | curated:<slug>>\` — Tra cứu hợp đồng mẫu biên soạn sẵn kèm trường điền, lưu ý tuân thủ & tải \`.docx\``,
                  `• \`/hs <từ khóa | mã HS | mã HS CIF FTA>\` — Tra cứu mã HS Việt Nam, thuế suất FTA (21 biểu thuế) & ước tính thuế nhập khẩu`,
                  `• \`/thutuc <từ khóa | mã TTHC> [YYYY-MM-DD]\` — Tra cứu 7.145 Thủ tục hành chính DVCQG (hồ sơ, thời hạn, lệ phí & cảnh báo căn cứ)`,
                  `• \`/help\` — Xem hướng dẫn sử dụng`,
                ].join("\n"),
              },
            },
            {
              tag: "action",
              actions: [
                {
                  tag: "button",
                  text: { tag: "plain_text", content: "Mở Luat.app" },
                  type: "primary",
                  url: LUAT_APP_URL,
                },
                {
                  tag: "button",
                  text: { tag: "plain_text", content: "API & MCP Docs" },
                  type: "default",
                  url: LUAT_API_MCP_URL,
                },
              ],
            },
            {
              tag: "note",
              elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
            },
          ],
        },
      };
      break;

    case "guide":
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: { tag: "plain_text", content: "💡 Hướng dẫn tra cứu nhanh" },
          },
          elements: [
            {
              tag: "div",
              text: {
                tag: "lark_md",
                content: `Hãy dùng lệnh \`/tra <nội dung>\`, \`/danhmuc <từ khóa q> [domain:] [loai:] [nam:]\`, \`/hieuluc <uri_hoặc_số_hiệu>\`, \`/xacminh <trích dẫn>\`, \`/anle <từ khóa|slug>\`, \`/mst <MST>\`, \`/hoadon <MST> <YYYY-MM-DD>\`, \`/bieumau <từ khóa|id>\`, hoặc \`/hopdong <từ khóa|curated:slug>\`. Nhắn \`/help\` để xem ví dụ.`,
              },
            },
            {
              tag: "note",
              elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
            },
          ],
        },
      };
      break;

    case "usage": {
      const hintByCmd: Record<typeof outcome.command, string> = {
        tra: `**Cách dùng \`/tra\`:** Nhập từ khóa hoặc câu hỏi pháp lý.\nVí dụ: \`/tra hóa đơn điện tử khởi tạo từ máy tính tiền\``,
        hieuluc: `**Cách dùng \`/hieuluc\`:** Nhập Canonical URI (\`vn/...\`) hoặc số hiệu văn bản (có thể kèm ngày \`YYYY-MM-DD\`).\nVí dụ: \`/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01\``,
        xacminh: `**Cách dùng \`/xacminh\`:** Nhập số hiệu văn bản / điều khoản hoặc ngăn cách bằng dấu \`|\` để kiểm chứng nhận định.\nVí dụ: \`/xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số\``,
        anle: `**Cách dùng \`/anle\`:** Nhập từ khóa tra cứu Án lệ TANDTC hoặc slug chi tiết.\nVí dụ: \`/anle tranh chấp hợp đồng đặt cọc\` hoặc \`/anle an-le-so-25-2018-al\``,
        mst: `**Cách dùng \`/mst\`:** Nhập mã số thuế Việt Nam (10 số, 10-3 chi nhánh, hoặc 12 số CCCD hộ kinh doanh).\nVí dụ: \`/mst 0101234567\` hoặc \`/mst 0101234567-001\``,
        hoadon: `**Cách dùng \`/hoadon\`:** Nhập \`<MST> <YYYY-MM-DD> [vat_einvoice|sales_einvoice|pos_cash_register] [số_tiền_VND]\`.\nVí dụ: \`/hoadon 0101234567 2026-03-15 vat_einvoice 15000000\``,
        bieumau: `**Cách dùng \`/bieumau\`:** Nhập từ khóa tìm kiếm biểu mẫu pháp lý hoặc mã biểu mẫu (\`proc:...\`, \`app:...\`, \`curated:...\`).\nVí dụ: \`/bieumau đăng ký doanh nghiệp\` hoặc \`/bieumau proc:1.001234\``,
        hopdong: `**Cách dùng \`/hopdong\`:** Nhập từ khóa tìm kiếm hợp đồng mẫu hoặc mã \`curated:<slug>\` để xem trường điền, lưu ý tuân thủ & tải \`.docx\`.\nVí dụ: \`/hopdong lao động\` hoặc \`/hopdong curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han\``,
        danhmuc: `**Cách dùng \`/danhmuc\`:** Nhập từ khóa tìm kiếm danh mục \`q\` (tối đa 160 ký tự) và/hoặc bộ lọc \`domain:<slug>\`, \`loai:<doc_type>\`, \`nam:<YYYY>\`.\nVí dụ: \`/danhmuc hóa đơn điện tử domain:thue loai:nd nam:2020\` hoặc \`/danhmuc loai:luat nam:2024\``,
        hs: `**Cách dùng \`/hs\`:** Tra cứu mã HS Việt Nam, thuế suất ưu đãi FTA (21 biểu thuế) & ước tính thuế nhập khẩu.\nVí dụ: \`/hs laptop\`, \`/hs 8471.30.20\`, \`/hs 84713020 10000 EVFTA\`, hoặc \`/hs calc 84713020 10000 EVFTA USD 25500\``,
        thutuc: `**Cách dùng \`/thutuc\`:** Tra cứu 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG (hồ sơ, thời hạn, lệ phí & cảnh báo căn cứ pháp lý).\nVí dụ: \`/thutuc đăng ký doanh nghiệp\`, \`/thutuc khai sinh cap:ward toantrinh:true\`, hoặc \`/thutuc 2.002043.H26 2026-06-01\``,
      };
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: `ℹ️ Hướng dẫn lệnh /${outcome.command}`,
            },
          },
          elements: [
            {
              tag: "div",
              text: { tag: "lark_md", content: hintByCmd[outcome.command] },
            },
            {
              tag: "note",
              elements: [
                {
                  tag: "lark_md",
                  content:
                    outcome.command === "hs"
                      ? HS_TARIFF_DISCLAIMER_TEXT
                      : outcome.command === "thutuc"
                        ? PROCEDURE_DISCLAIMER_TEXT
                        : LEGAL_DISCLAIMER_TEXT,
                },
              ],
            },
          ],
        },
      };
      break;
    }

    case "unknown": {
      const safeCmd = truncatePlainText(outcome.rawCommand, 120);
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "orange",
            title: { tag: "plain_text", content: "❓ Lệnh không được hỗ trợ" },
          },
          elements: [
            {
              tag: "div",
              text: {
                tag: "lark_md",
                content: `Lệnh \`${escapeLarkCode(escapeLarkMarkdown(safeCmd))}\` chưa được hỗ trợ. Vui lòng dùng \`/tra\`, \`/danhmuc\`, \`/hieuluc\`, \`/xacminh\`, \`/anle\`, \`/mst\`, \`/hoadon\`, \`/bieumau\`, \`/hopdong\` hoặc \`/help\`.`,
              },
            },
            {
              tag: "note",
              elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
            },
          ],
        },
      };
      break;
    }

    case "search": {
      const { query, pack } = outcome;
      const confidence = CONFIDENCE_LABELS[pack.confidence] ?? pack.confidence;
      const elements: LarkCardElement[] = [
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Mốc thời gian:**\n\`${escapeLarkCode(pack.query_as_of_date)}\``,
              },
            },
            {
              is_short: true,
              text: { tag: "lark_md", content: `**Độ tin cậy:**\n${confidence}` },
            },
          ],
        },
      ];

      if (pack.evidence.length === 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `Không tìm thấy điều khoản khớp với truy vấn này. Tra cứu thêm tại ${formatLarkLink(buildLuatAppUrl(query), "luat.app")}.`,
          },
        });
      } else {
        for (const [idx, item] of pack.evidence.slice(0, 5).entries()) {
          elements.push({ tag: "hr" });
          elements.push({
            tag: "div",
            text: { tag: "lark_md", content: formatEvidenceItemLark(item, idx) },
          });
        }
      }

      if (pack.warnings.length > 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `⚠️ **Cảnh báo:**\n${pack.warnings
              .slice(0, 3)
              .map((w) => `• ${escapeLarkMarkdown(truncatePlainText(w, 200))}`)
              .join("\n")}`,
          },
        });
      }

      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
      });

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(`🔎 Kết quả tra cứu: ${query}`, 96),
            },
          },
          elements,
        },
      };
      break;
    }

    case "effectiveness": {
      const { result, resolvedFromCitation, docNumber } = outcome;
      const statusLabel =
        EFFECTIVENESS_LABELS[result.effectiveness_status] ??
        String(result.effectiveness_status);
      const luatUrl = buildLuatAppUrl(result.uri || docNumber);
      const template: LarkCardTemplate =
        result.effectiveness_status === "effective"
          ? "green"
          : result.effectiveness_status === "expired"
            ? "red"
            : "orange";

      const elements: LarkCardElement[] = [
        ...(resolvedFromCitation
          ? [
              {
                tag: "div" as const,
                text: {
                  tag: "lark_md" as const,
                  content: `📎 **Trích dẫn đầu vào:** “${escapeLarkMarkdown(truncatePlainText(resolvedFromCitation, 140))}”`,
                },
              },
            ]
          : []),
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Canonical URI:**\n\`${escapeLarkCode(result.uri)}\``,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Tại ngày:**\n\`${escapeLarkCode(result.as_of_date)}\``,
              },
            },
            {
              is_short: true,
              text: { tag: "lark_md", content: `**Trạng thái:**\n${statusLabel}` },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Khoảng hiệu lực:**\n${escapeLarkMarkdown(formatValidRange(result.valid_range))}`,
              },
            },
          ],
        },
      ];

      if (result.modifying_edges.length > 0) {
        const edgeLines = result.modifying_edges.slice(0, 6).map((edge) => {
          const rel = RELATION_LABELS[edge.relation_type] ?? edge.relation_type;
          return `• **${escapeLarkMarkdown(rel)}** từ \`${escapeLarkCode(edge.source_node_uri)}\` (hiệu lực ${escapeLarkMarkdown(edge.effective_from)})`;
        });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `🔄 **Văn bản tác động liên quan:**\n${edgeLines.join("\n")}`,
          },
        });
      }

      if (result.warnings.length > 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `⚠️ **Cảnh báo:**\n${result.warnings
              .slice(0, 3)
              .map((w) => `• ${escapeLarkMarkdown(truncatePlainText(w, 200))}`)
              .join("\n")}`,
          },
        });
      }

      elements.push(
        {
          tag: "action",
          actions: [
            {
              tag: "button",
              text: { tag: "plain_text", content: "Mở văn bản trên Luat.app" },
              type: "primary",
              url: luatUrl,
            },
          ],
        },
        {
          tag: "note",
          elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
        }
      );

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template,
            title: { tag: "plain_text", content: "📜 Kiểm tra hiệu lực văn bản" },
          },
          elements,
        },
      };
      break;
    }

    case "unresolvable_citation":
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "orange",
            title: { tag: "plain_text", content: "❓ Chưa xác định được Canonical URI" },
          },
          elements: [
            {
              tag: "div",
              text: {
                tag: "lark_md",
                content: `Không xác định được Canonical URI cho “${escapeLarkMarkdown(truncatePlainText(outcome.target, 140))}”. Vui lòng nhập số hiệu đầy đủ (vd: \`123/2020/NĐ-CP\`) hoặc dùng \`/tra\`.`,
              },
            },
            {
              tag: "action",
              actions: [
                {
                  tag: "button",
                  text: { tag: "plain_text", content: "Tra cứu trên Luat.app" },
                  type: "primary",
                  url: buildLuatAppUrl(outcome.target),
                },
              ],
            },
            {
              tag: "note",
              elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
            },
          ],
        },
      };
      break;

    case "verification": {
      const { rawInput, result } = outcome;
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
      const template: LarkCardTemplate =
        result.verdict === "supported"
          ? "green"
          : result.verdict === "contradicted" || result.verdict === "expired"
            ? "red"
            : "orange";

      const elements: LarkCardElement[] = [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `📎 **Đầu vào:** “${escapeLarkMarkdown(truncatePlainText(rawInput, 180))}”\n📌 **Kết luận:** **${escapeLarkMarkdown(verdictLabel)}**`,
          },
        },
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: { tag: "lark_md", content: `**Văn bản / điều khoản:**\n${existsLabel}` },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Hiệu lực (${escapeLarkMarkdown(result.evidence_pack.query_as_of_date)}):**\n${effectiveLabel}`,
              },
            },
          ],
        },
      ];

      for (const [idx, item] of result.evidence_pack.evidence
        .slice(0, 3)
        .entries()) {
        elements.push({ tag: "hr" });
        elements.push({
          tag: "div",
          text: { tag: "lark_md", content: formatEvidenceItemLark(item, idx) },
        });
      }

      if (result.evidence_pack.evidence.length === 0) {
        elements.push({
          tag: "action",
          actions: [
            {
              tag: "button",
              text: { tag: "plain_text", content: "Tra cứu lại trên Luat.app" },
              type: "primary",
              url: buildLuatAppUrl(rawInput),
            },
          ],
        });
      }

      if (result.evidence_pack.warnings.length > 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `⚠️ **Cảnh báo:**\n${result.evidence_pack.warnings
              .slice(0, 3)
              .map((w) => `• ${escapeLarkMarkdown(truncatePlainText(w, 200))}`)
              .join("\n")}`,
          },
        });
      }

      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
      });

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template,
            title: { tag: "plain_text", content: "🛡️ Xác minh trích dẫn pháp lý" },
          },
          elements,
        },
      };
      break;
    }

    case "anle_search": {
      const { query, result } = outcome;
      const elements: LarkCardElement[] = [
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Tổng kết quả:**\n${result.total}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Nguồn chính thức:**\n${formatLarkLink(ANLE_OFFICIAL_BASE_URL, "anle.toaan.gov.vn")}`,
              },
            },
          ],
        },
      ];

      if (result.items.length === 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `Không tìm thấy Án lệ phù hợp với truy vấn “${escapeLarkMarkdown(truncatePlainText(query, 120))}”. Tra cứu trực tiếp tại ${formatLarkLink(ANLE_OFFICIAL_BASE_URL, "anle.toaan.gov.vn")}.`,
          },
        });
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          elements.push({ tag: "hr" });
          elements.push({
            tag: "div",
            text: { tag: "lark_md", content: formatAnleSummaryLark(item, idx) },
          });
        }
      }

      elements.push(
        {
          tag: "action",
          actions: [
            {
              tag: "button",
              text: { tag: "plain_text", content: "Mở cổng Án lệ TANDTC" },
              type: "primary",
              url: ANLE_OFFICIAL_BASE_URL,
            },
          ],
        },
        {
          tag: "note",
          elements: [
            {
              tag: "lark_md",
              content: `${ANLE_HIERARCHY_GUARDRAIL_VI}\n${LEGAL_DISCLAIMER_TEXT}`,
            },
          ],
        }
      );

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(`🏛️ Tra cứu Án lệ TANDTC: ${query}`, 96),
            },
          },
          elements,
        },
      };
      break;
    }

    case "anle_detail": {
      const { precedent } = outcome;
      const statusLabel =
        CASE_LAW_STATUS_LABELS[precedent.status] ?? precedent.status;
      const domainLabel =
        CASE_LAW_DOMAIN_LABELS[precedent.domain_slug] ?? precedent.domain_slug;
      const verifiedOfficialUrl = sanitizeAnleSourceUrl(precedent.source_url);
      const template: LarkCardTemplate =
        precedent.status === "active"
          ? "green"
          : precedent.status === "revoked"
            ? "red"
            : "orange";

      const elements: LarkCardElement[] = [
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Trạng thái:**\n${escapeLarkMarkdown(statusLabel)}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Lĩnh vực:**\n${escapeLarkMarkdown(domainLabel)}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Quyết định công bố:**\n${escapeLarkMarkdown(precedent.decision_number ?? "Chưa cập nhật")}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Công bố / Hiệu lực:**\n${escapeLarkMarkdown(precedent.promulgated_date ?? "—")} / ${escapeLarkMarkdown(precedent.effective_date ?? "—")}`,
              },
            },
          ],
        },
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: [
              `**Khái quát nội dung án lệ:**\n${escapeLarkMarkdown(truncatePlainText(precedent.legal_issue, 450))}`,
              `**Tình huống án lệ:**\n${escapeLarkMarkdown(truncatePlainText(precedent.situation_summary, 450))}`,
              `**Giải pháp pháp lý:**\n${escapeLarkMarkdown(truncatePlainText(precedent.legal_solution, 450))}`,
            ].join("\n\n"),
          },
        },
      ];

      if (precedent.legal_bases.length > 0) {
        const basisLines = precedent.legal_bases.slice(0, 5).map((basis) => {
          const uriTarget = basis.node_uri ?? basis.doc_uri;
          const linkPart = uriTarget
            ? ` (${formatLarkLink(buildLuatAppUrl(uriTarget), uriTarget)})`
            : "";
          return `• ${escapeLarkMarkdown(truncatePlainText(basis.citation_text, 160))}${linkPart}`;
        });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `📚 **Căn cứ pháp lý liên quan:**\n${basisLines.join("\n")}`,
          },
        });
      }

      elements.push(
        {
          tag: "action",
          actions: [
            {
              tag: "button",
              text: {
                tag: "plain_text",
                content: verifiedOfficialUrl
                  ? "Xem trên anle.toaan.gov.vn"
                  : "Cổng Án lệ TANDTC",
              },
              type: "primary",
              url: verifiedOfficialUrl ?? ANLE_OFFICIAL_BASE_URL,
            },
            {
              tag: "button",
              text: { tag: "plain_text", content: "Xem trên Luat.app" },
              type: "default",
              url: buildLuatAppUrl(precedent.precedent_number),
            },
          ],
        },
        {
          tag: "note",
          elements: [
            {
              tag: "lark_md",
              content: `${ANLE_HIERARCHY_GUARDRAIL_VI}\n${LEGAL_DISCLAIMER_TEXT}`,
            },
          ],
        }
      );

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template,
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `🏛️ ${precedent.precedent_number}: ${precedent.title}`,
                96
              ),
            },
          },
          elements,
        },
      };
      break;
    }

    case "business_risk": {
      const { result } = outcome;
      const gate = evaluateBusinessRiskGate(result);
      const profile = result.entity_profile;
      const statusLabel =
        BUSINESS_RISK_STATUS_LABELS[result.overall_status] ??
        result.overall_status;

      const elements: LarkCardElement[] = [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `📌 **Quyết định kiểm soát:** **${escapeLarkMarkdown(gate.badge)}**\n${escapeLarkMarkdown(gate.reasonVi)}`,
          },
        },
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Mã số thuế (MST):**\n\`${escapeLarkCode(result.tax_code)}\``,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Tên người nộp thuế:**\n${escapeLarkMarkdown(truncatePlainText(profile.official_name ?? "Chưa xác định", 120))}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Trạng thái thuế:**\n\`${escapeLarkCode(profile.tax_status_code)}\`${profile.tax_status_verbatim ? ` — ${escapeLarkMarkdown(truncatePlainText(profile.tax_status_verbatim, 80))}` : ""}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Đánh giá tổng quan:**\n${escapeLarkMarkdown(statusLabel)}`,
              },
            },
          ],
        },
      ];

      if (profile.tax_department || profile.official_address) {
        const metaLines: string[] = [];
        if (profile.tax_department) {
          metaLines.push(
            `• **Cơ quan thuế quản lý:** ${escapeLarkMarkdown(truncatePlainText(profile.tax_department, 120))}`
          );
        }
        if (profile.official_address) {
          metaLines.push(
            `• **Địa chỉ:** ${escapeLarkMarkdown(truncatePlainText(profile.official_address, 180))}`
          );
        }
        elements.push({
          tag: "div",
          text: { tag: "lark_md", content: metaLines.join("\n") },
        });
      }

      if (result.confirmed_signals.length > 0) {
        elements.push({ tag: "hr" });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `🚨 **Tín hiệu rủi ro đã xác nhận (${result.confirmed_signals.length}):**\n${result.confirmed_signals
              .slice(0, 5)
              .map((sig, idx) => formatRiskSignalLark(sig, idx))
              .join("\n\n")}`,
          },
        });
      }

      if (result.upcoming_notices && result.upcoming_notices.length > 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `⏳ **Thông báo sắp hiệu lực (${result.upcoming_notices.length}):**\n${result.upcoming_notices
              .slice(0, 3)
              .map((sig, idx) => formatRiskSignalLark(sig, idx))
              .join("\n\n")}`,
          },
        });
      }

      const actions: Array<{
        tag: "button";
        text: { tag: "plain_text"; content: string };
        type?: "default" | "primary";
        url: string;
      }> = [];
      const gdtTaxpayer = sanitizeHttpUrl(
        result.official_deep_links.gdt_taxpayer_lookup
      );
      if (gdtTaxpayer) {
        actions.push({
          tag: "button",
          text: { tag: "plain_text", content: "Tra cứu NNT (CQT)" },
          type: "primary",
          url: gdtTaxpayer,
        });
      }
      const gdtInvoice = sanitizeHttpUrl(
        result.official_deep_links.gdt_invoice_risk_lookup
      );
      if (gdtInvoice) {
        actions.push({
          tag: "button",
          text: { tag: "plain_text", content: "Hóa đơn rủi ro" },
          type: "default",
          url: gdtInvoice,
        });
      }
      if (actions.length > 0) {
        elements.push({ tag: "action", actions });
      }

      const noteParts = [
        ...(result.coverage_disclaimers.length > 0
          ? result.coverage_disclaimers
              .slice(0, 2)
              .map((d) => escapeLarkMarkdown(truncatePlainText(d, 200)))
          : []),
        LEGAL_DISCLAIMER_TEXT,
      ];
      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: noteParts.join("\n") }],
      });

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: gate.larkTemplate,
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `🏢 [${gate.decision}] Rủi ro MST ${result.tax_code}`,
                96
              ),
            },
          },
          elements,
        },
      };
      break;
    }

    case "invoice_risk": {
      const { result } = outcome;
      const gate = evaluateInvoiceRiskGate(result);
      const verdictLabel =
        INVOICE_TEMPORAL_VERDICT_LABELS[result.temporal_verdict] ??
        result.temporal_verdict;
      const seller = result.business_risk_summary.entity_profile;

      const elements: LarkCardElement[] = [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `📌 **Quyết định kiểm soát:** **${escapeLarkMarkdown(gate.badge)}**\n${escapeLarkMarkdown(gate.reasonVi)}`,
          },
        },
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Mã số thuế (MST):**\n\`${escapeLarkCode(result.tax_code)}\``,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Ngày hóa đơn:**\n\`${escapeLarkCode(result.invoice_date)}\``,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Kết luận theo thời điểm:**\n\`${escapeLarkCode(result.temporal_verdict)}\`\n${escapeLarkMarkdown(verdictLabel)}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Người bán / Mã thuế:**\n${escapeLarkMarkdown(truncatePlainText(seller.official_name ?? "Chưa xác định", 90))} (\`${escapeLarkCode(seller.tax_status_code)}\`)`,
              },
            },
          ],
        },
      ];

      if (result.earliest_subsequent_adverse_notice_date) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `🗓️ **Thông báo rủi ro phát sinh sau sớm nhất:** \`${escapeLarkCode(result.earliest_subsequent_adverse_notice_date)}\``,
          },
        });
      }

      if (result.applicable_regime) {
        if (result.applicable_regime.gate4_approved) {
          const proofLabel =
            CASHLESS_PROOF_LABELS[
              result.applicable_regime.cashless_proof_required
            ] ?? result.applicable_regime.cashless_proof_required;
          elements.push({
            tag: "div",
            text: {
              tag: "lark_md",
              content: `⚖️ **Chế độ áp dụng (Gate 4 đã duyệt):** ${escapeLarkMarkdown(result.applicable_regime.regime_label)}\n• **Ngưỡng thanh toán không dùng tiền mặt:** ${escapeLarkMarkdown(formatVndAmount(result.applicable_regime.cashless_threshold_vnd))}\n• **Yêu cầu chứng từ:** ${escapeLarkMarkdown(proofLabel)}`,
            },
          });
        } else {
          elements.push({
            tag: "div",
            text: {
              tag: "lark_md",
              content: `⛔ **Chế độ áp dụng:** ${escapeLarkMarkdown(result.applicable_regime.regime_label)} — **Chưa được phê duyệt Gate 4 (fail-closed HOLD)**`,
            },
          });
        }
      }

      if (result.triggering_notices.length > 0) {
        elements.push({ tag: "hr" });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `🚨 **Thông báo thuế kích hoạt rủi ro (${result.triggering_notices.length}):**\n${result.triggering_notices
              .slice(0, 4)
              .map((sig, idx) => formatRiskSignalLark(sig, idx))
              .join("\n\n")}`,
          },
        });
      }

      if (result.statutory_citations.length > 0) {
        const citeLines = result.statutory_citations.slice(0, 4).map((cite) => {
          return `• **${escapeLarkMarkdown(cite.doc_number)}** — ${escapeLarkMarkdown(truncatePlainText(cite.heading, 120))} (${formatLarkLink(buildLuatAppUrl(cite.node_uri), cite.node_uri)})`;
        });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `📚 **Căn cứ pháp lý:**\n${citeLines.join("\n")}`,
          },
        });
      }

      if (result.explanatory_dossier_checklist.length > 0) {
        const checklistLines = result.explanatory_dossier_checklist
          .slice(0, 4)
          .map(
            (item) =>
              `• **[${escapeLarkMarkdown(item.required_level)}]** ${escapeLarkMarkdown(truncatePlainText(item.title_vi, 120))}`
          );
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `📋 **Hồ sơ giải trình cần lưu:**\n${checklistLines.join("\n")}`,
          },
        });
      }

      if (result.warnings.length > 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `⚠️ **Cảnh báo:**\n${result.warnings
              .slice(0, 3)
              .map((w) => `• ${escapeLarkMarkdown(truncatePlainText(w, 200))}`)
              .join("\n")}`,
          },
        });
      }

      const actions: Array<{
        tag: "button";
        text: { tag: "plain_text"; content: string };
        type?: "default" | "primary";
        url: string;
      }> = [];
      const gdtInvoice = sanitizeHttpUrl(
        result.business_risk_summary.official_deep_links.gdt_invoice_risk_lookup
      );
      if (gdtInvoice) {
        actions.push({
          tag: "button",
          text: { tag: "plain_text", content: "Hóa đơn rủi ro (CQT)" },
          type: "primary",
          url: gdtInvoice,
        });
      }
      const gdtTaxpayer = sanitizeHttpUrl(
        result.business_risk_summary.official_deep_links.gdt_taxpayer_lookup
      );
      if (gdtTaxpayer) {
        actions.push({
          tag: "button",
          text: { tag: "plain_text", content: "Tra cứu NNT (CQT)" },
          type: "default",
          url: gdtTaxpayer,
        });
      }
      if (actions.length > 0) {
        elements.push({ tag: "action", actions });
      }

      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
      });

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: gate.larkTemplate,
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `🧾 [${gate.decision}] Hóa đơn MST ${result.tax_code}`,
                96
              ),
            },
          },
          elements,
        },
      };
      break;
    }

    case "bieumau_search": {
      const { query, result } = outcome;
      const elements: LarkCardElement[] = [
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Tổng kết quả:**\n${result.pagination.total_items}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Mốc hiệu lực:**\n\`${escapeLarkCode(result.as_of_date)}\``,
              },
            },
          ],
        },
      ];

      if (result.items.length === 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `Không tìm thấy biểu mẫu phù hợp với truy vấn “${escapeLarkMarkdown(truncatePlainText(query, 120))}”. Tra cứu thêm tại ${formatLarkLink(buildLuatAppUrl(query), "luat.app")}.`,
          },
        });
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          elements.push({ tag: "hr" });
          elements.push({
            tag: "div",
            text: {
              tag: "lark_md",
              content: formatTemplateSummaryLark(item, idx, pinnedApiOrigin),
            },
          });
        }
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `💡 *Gõ \`/bieumau <id>\` để xem chi tiết biểu mẫu và tải bản gốc chính thức.*`,
          },
        });
      }

      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
      });

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `📄 Tra cứu biểu mẫu: ${query}`,
                96
              ),
            },
          },
          elements,
        },
      };
      break;
    }

    case "bieumau_detail": {
      const { template } = outcome;
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: getTemplateCardColor(template.effectiveness_status),
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `📄 Biểu mẫu: ${template.title}`,
                96
              ),
            },
          },
          elements: buildTemplateDetailLarkElements(template, pinnedApiOrigin),
        },
      };
      break;
    }

    case "hopdong_search": {
      const { query, result } = outcome;
      const elements: LarkCardElement[] = [
        {
          tag: "div",
          fields: [
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Tổng kết quả:**\n${result.pagination.total_items}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: "lark_md",
                content: `**Mốc hiệu lực:**\n\`${escapeLarkCode(result.as_of_date)}\``,
              },
            },
          ],
        },
      ];

      if (result.items.length === 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `Không tìm thấy hợp đồng mẫu phù hợp với truy vấn “${escapeLarkMarkdown(truncatePlainText(query, 120))}”. Tra cứu thêm tại ${formatLarkLink(buildLuatAppUrl(query), "luat.app")}.`,
          },
        });
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          elements.push({ tag: "hr" });
          elements.push({
            tag: "div",
            text: {
              tag: "lark_md",
              content: formatTemplateSummaryLark(item, idx, pinnedApiOrigin),
            },
          });
        }
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `💡 *Gõ \`/hopdong curated:<slug>\` để xem đầy đủ trường điền, lưu ý tuân thủ và tải file \`.docx\`.*`,
          },
        });
      }

      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
      });

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `📝 Tra cứu hợp đồng mẫu: ${query}`,
                96
              ),
            },
          },
          elements,
        },
      };
      break;
    }

    case "hopdong_detail": {
      const { template } = outcome;
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: getTemplateCardColor(template.effectiveness_status),
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `📝 Hợp đồng mẫu: ${template.title}`,
                96
              ),
            },
          },
          elements: buildTemplateDetailLarkElements(template, pinnedApiOrigin),
        },
      };
      break;
    }

    case "catalog": {
      const { query, filters, result } = outcome;
      const items = Array.isArray(result.items) ? result.items.slice(0, 5) : [];
      const totalItems = result.pagination?.total_items ?? items.length;
      const totalDocs = result.facets?.total_documents ?? totalItems;
      const page = result.pagination?.page ?? 1;
      const totalPages = result.pagination?.total_pages ?? 0;
      const filterSummary = formatCatalogFilterSummaryPlain(filters);
      const headerSuffix = query
        ? truncatePlainText(query, 72)
        : truncatePlainText(filterSummary || "Tất cả văn bản", 72);

      const elements: LarkCardElement[] = [];

      if (result.degraded === true) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `**${escapeLarkMarkdown(CATALOG_DEGRADED_WARNING_VI)}**`,
          },
        });
        elements.push({ tag: "hr" });
      }

      const fields: Array<{
        is_short: boolean;
        text: { tag: "lark_md"; content: string };
      }> = [
        {
          is_short: true,
          text: {
            tag: "lark_md",
            content: `**Mốc thời gian:**\n\`${escapeLarkCode(result.as_of_date)}\``,
          },
        },
        {
          is_short: true,
          text: {
            tag: "lark_md",
            content: `**Kết quả:**\n${totalItems} văn bản khớp (trang ${page}/${totalPages || 1} · tổng kho ${totalDocs})`,
          },
        },
      ];
      if (filterSummary) {
        fields.push({
          is_short: false,
          text: {
            tag: "lark_md",
            content: `**Bộ lọc:** \`${escapeLarkCode(filterSummary)}\``,
          },
        });
      }
      elements.push({ tag: "div", fields });

      const operativeItems = items.filter((item) => !isCatalogVbhnItem(item));
      const vbhnItems = items.filter((item) => isCatalogVbhnItem(item));
      const hasVbhnContext =
        vbhnItems.length > 0 ||
        filters.doc_type === "vbhn" ||
        filters.doc_type === "van_ban_hop_nhat";

      if (items.length === 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `Không tìm thấy văn bản phù hợp trong danh mục. Tra cứu thêm tại ${formatLarkLink(buildLuatAppUrl(query), "luat.app")}.`,
          },
        });
      } else {
        for (const [idx, item] of operativeItems.entries()) {
          elements.push({ tag: "hr" });
          elements.push({
            tag: "div",
            text: { tag: "lark_md", content: formatCatalogItemLark(item, idx) },
          });
        }
        if (vbhnItems.length > 0) {
          elements.push({ tag: "hr" });
          elements.push({
            tag: "div",
            text: {
              tag: "lark_md",
              content: `📘 **Văn bản hợp nhất (VBHN — chỉ tham khảo biên tập, tách bạch khỏi văn bản quy phạm pháp luật gốc):**`,
            },
          });
          for (const [idx, item] of vbhnItems.entries()) {
            elements.push({
              tag: "div",
              text: {
                tag: "lark_md",
                content: formatCatalogItemLark(
                  item,
                  operativeItems.length + idx
                ),
              },
            });
          }
        }
      }

      if (hasVbhnContext) {
        elements.push({ tag: "hr" });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: escapeLarkMarkdown(CATALOG_VBHN_SEPARATION_NOTICE_VI),
          },
        });
      }

      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
      });

      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: result.degraded === true ? "orange" : "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `📚 Danh mục văn bản: ${headerSuffix}`,
                96
              ),
            },
          },
          elements,
        },
      };
      break;
    }

    case "hs_search": {
      const { query, result } = outcome;
      const elements: LarkCardElement[] = [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `Tìm thấy **${result.total}** mã HS (hiển thị ${result.items.length})${result.as_of ? ` · Mốc: \`${escapeLarkCode(result.as_of)}\`` : ""}`,
          },
        },
      ];
      if (result.items.length === 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `Không tìm thấy mã HS phù hợp. Tra cứu thêm tại ${formatLarkLink(buildLuatHsCodeUrl(query), "luat.app/hs-code")}.`,
          },
        });
      } else {
        for (const [idx, item] of result.items.entries()) {
          elements.push({ tag: "hr" });
          elements.push({
            tag: "div",
            text: { tag: "lark_md", content: formatHsSummaryItemLark(item, idx) },
          });
        }
      }
      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: HS_TARIFF_DISCLAIMER_TEXT }],
      });
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(`📦 Tra cứu mã HS: ${query}`, 96),
            },
          },
          elements,
        },
      };
      break;
    }

    case "hs_detail": {
      const { detail, regime } = outcome;
      const codeDisplay = detail.code_formatted || detail.code;
      const elements: LarkCardElement[] = [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: [
              `**Mô tả (VI):** ${escapeLarkMarkdown(truncatePlainText(detail.description_vi, 260))}`,
              ...(detail.description_en
                ? [
                    `**Mô tả (EN):** ${escapeLarkMarkdown(truncatePlainText(detail.description_en, 200))}`,
                  ]
                : []),
              `Chương: \`${escapeLarkCode(detail.chapter)}\` · Cấp: \`${detail.level} số\`${detail.unit_vi ? ` · ĐVT: **${escapeLarkMarkdown(detail.unit_vi)}**` : ""}${detail.as_of ? ` · Mốc: \`${escapeLarkCode(detail.as_of)}\`` : ""}`,
            ].join("\n"),
          },
        },
      ];
      if (detail.best_preferential_rate) {
        const best = detail.best_preferential_rate;
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `⭐ **Ưu đãi FTA tốt nhất:** \`${escapeLarkCode(best.regime)}\` — **${escapeLarkMarkdown(formatHsRateText(best.rate_pct, best.rate_text))}**${best.co_form ? ` (C/O ${escapeLarkMarkdown(best.co_form)})` : ""}`,
          },
        });
      }
      const matchedRates = regime
        ? detail.rates.filter((r) => r.regime === regime)
        : detail.rates.slice(0, 12);
      if (regime && matchedRates.length === 0) {
        elements.push({ tag: "hr" });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `ℹ️ Không có dữ liệu biểu thuế \`${escapeLarkCode(regime)}\` cho mã HS này.`,
          },
        });
        if (detail.rates.length > 0) {
          const shown = detail.rates.slice(0, 12);
          const omitted = detail.rates.length - shown.length;
          elements.push({
            tag: "div",
            text: {
              tag: "lark_md",
              content: [
                `**Biểu thuế hiện có (${detail.rates.length} biểu thuế):**`,
                ...shown.map(formatHsRateLarkLine),
                ...(omitted > 0
                  ? [`*… và ${omitted} biểu thuế khác — xem tại ${formatLarkLink(buildLuatHsCodeUrl(detail.code), "luat.app/hs-code")}*`]
                  : []),
              ].join("\n"),
            },
          });
        }
      } else if (matchedRates.length > 0) {
        const omitted = !regime ? detail.rates.length - matchedRates.length : 0;
        elements.push({ tag: "hr" });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: [
              regime
                ? `**Biểu thuế (${escapeLarkMarkdown(regime)}):**`
                : `**Biểu thuế nhập khẩu / FTA (${detail.rates.length} biểu thuế):**`,
              ...matchedRates.map(formatHsRateLarkLine),
              ...(omitted > 0
                ? [`*… và ${omitted} biểu thuế khác — xem tại ${formatLarkLink(buildLuatHsCodeUrl(detail.code), "luat.app/hs-code")}*`]
                : []),
            ].join("\n"),
          },
        });
      } else {
        elements.push({ tag: "hr" });
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: `ℹ️ Chưa có dữ liệu biểu thuế cho mã HS này.`,
          },
        });
      }
      const actions: Array<{
        tag: "button";
        text: { tag: "plain_text"; content: string };
        type?: "primary" | "default";
        url: string;
      }> = [
        {
          tag: "button",
          text: { tag: "plain_text", content: "Mở trên Luat.app/hs-code" },
          type: "primary",
          url: buildLuatHsCodeUrl(detail.code),
        },
      ];
      const safeSourceUrl = sanitizeHsSourceUrl(detail.source_url);
      if (safeSourceUrl) {
        actions.push({
          tag: "button",
          text: { tag: "plain_text", content: "Nguồn biểu thuế" },
          type: "default",
          url: safeSourceUrl,
        });
      }
      elements.push({ tag: "action", actions });
      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: HS_TARIFF_DISCLAIMER_TEXT }],
      });
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(`📦 Chi tiết mã HS ${codeDisplay}`, 96),
            },
          },
          elements,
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
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(
                `🧮 Ước tính thuế nhập khẩu — HS ${codeDisplay}`,
                96
              ),
            },
          },
          elements: [
            {
              tag: "div",
              text: {
                tag: "lark_md",
                content: [
                  `**Hàng hóa:** ${escapeLarkMarkdown(truncatePlainText(result.description_vi, 200))}`,
                  `**Biểu thuế:** \`${escapeLarkCode(result.regime)}\`${result.co_form ? ` (C/O ${escapeLarkMarkdown(result.co_form)})` : ""} · Mốc: \`${escapeLarkCode(result.as_of)}\``,
                  `• Trị giá CIF: **${escapeLarkMarkdown(cifDisplay)}**`,
                  `• Thuế nhập khẩu (${escapeLarkMarkdown(formatHsRateText(result.import_duty_rate_pct, result.import_duty_rate_text))}): **${escapeLarkMarkdown(formatHsVndAmount(result.import_duty_vnd))} VND**`,
                  ...(result.sct_rate_pct !== null && result.sct_rate_pct !== undefined
                    ? [
                        `• Thuế TTĐB (${result.sct_rate_pct}%): **${escapeLarkMarkdown(formatHsVndAmount(result.sct_vnd))} VND**`,
                      ]
                    : []),
                  `• Thuế GTGT (${escapeLarkMarkdown(formatHsRateText(result.vat_rate_pct, result.vat_rate_text))}): **${escapeLarkMarkdown(formatHsVndAmount(result.vat_vnd))} VND**`,
                  `• **Tổng thuế ước tính: ${escapeLarkMarkdown(formatHsVndAmount(result.total_tax_vnd))} VND**`,
                  `• **Tổng chi phí hạ cánh (Landed cost): ${escapeLarkMarkdown(formatHsVndAmount(result.landed_cost_vnd))} VND**`,
                  ...(result.notes
                    ? [`*Ghi chú:* ${escapeLarkMarkdown(truncatePlainText(result.notes, 200))}`]
                    : []),
                ].join("\n"),
              },
            },
            {
              tag: "action",
              actions: [
                {
                  tag: "button",
                  text: { tag: "plain_text", content: "Tra cứu tại Luat.app/hs-code" },
                  type: "primary",
                  url: buildLuatHsCodeUrl(result.hs_code),
                },
              ],
            },
            {
              tag: "note",
              elements: [{ tag: "lark_md", content: HS_TARIFF_DISCLAIMER_TEXT }],
            },
          ],
        },
      };
      break;
    }

    case "thutuc_search": {
      const { queryLabel, result } = outcome;
      const elements: LarkCardElement[] = [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `**Từ khóa:** “${escapeLarkMarkdown(truncatePlainText(queryLabel, 120))}”\n📊 Tìm thấy **${result.pagination.total_items}** thủ tục (trang ${result.pagination.page}/${Math.max(1, result.pagination.total_pages)})`,
          },
        },
      ];
      if (result.items.length === 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content:
              "Không tìm thấy thủ tục hành chính phù hợp trên Cổng DVCQG.\nGợi ý: Thử từ khóa ngắn gọn hơn hoặc nhập mã TTHC (vd: `/thutuc 2.002043.H26`).",
          },
        });
      } else {
        for (const [idx, item] of result.items.slice(0, 5).entries()) {
          const safeUrl = sanitizeDvcqgSourceUrl(item.source_url);
          const channels = formatProcedureChannels(item);
          elements.push({
            tag: "div",
            text: {
              tag: "lark_md",
              content: [
                `**${idx + 1}. ${escapeLarkMarkdown(truncatePlainText(item.name, 160))}**`,
                `• Mã TTHC: \`${escapeLarkMarkdown(item.procedure_code)}\` · Cấp: ${escapeLarkMarkdown(formatProcedureLevels(item))}${channels ? ` · ${escapeLarkMarkdown(channels)}` : ""}`,
                ...(item.promulgating_agency_name
                  ? [`• Cơ quan: ${escapeLarkMarkdown(truncatePlainText(item.promulgating_agency_name, 100))}`]
                  : []),
                ...(item.has_drift_alert
                  ? [`⚠️ **CẢNH BÁO CĂN CỨ PHÁP LÝ:** Có văn bản căn cứ hết/đổi hiệu lực`]
                  : []),
                ...(safeUrl
                  ? [`🔗 ${formatLarkLink(safeUrl, "Xem trên Cổng DVCQG")}`]
                  : []),
              ].join("\n"),
            },
          });
        }
        if (result.items.length > 5) {
          elements.push({
            tag: "div",
            text: {
              tag: "lark_md",
              content: `*(+${result.items.length - 5} kết quả khác trên trang này đã rút gọn — dùng \`page:\` hoặc thu hẹp từ khóa)*`,
            },
          });
        }
      }
      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: PROCEDURE_DISCLAIMER_TEXT }],
      });
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "blue",
            title: { tag: "plain_text", content: "🏛️ Tra cứu TTHC DVCQG" },
          },
          elements,
        },
      };
      break;
    }

    case "thutuc_detail": {
      const { detail } = outcome;
      const driftedBases = detail.legal_bases.filter((b) => b.drift_alert);
      const hasDrift = detail.has_drift_alert || driftedBases.length > 0;
      const elements: LarkCardElement[] = [];
      if (hasDrift) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: [
              `⚠️ **CẢNH BÁO CĂN CỨ PHÁP LÝ (LEGAL-BASIS DRIFT ALERT — mốc \`${escapeLarkMarkdown(detail.as_of_date)}\`):**`,
              ...(driftedBases.length > 0
                ? driftedBases
                    .slice(0, 4)
                    .map((b) => `• ${escapeLarkMarkdown(formatProcedureDriftSummary(b))}`)
                : [
                    `• Thủ tục có căn cứ pháp lý đã thay đổi hoặc hết hiệu lực tại ngày ${escapeLarkMarkdown(detail.as_of_date)}.`,
                  ]),
            ].join("\n"),
          },
        });
      }
      const channels = formatProcedureChannels(detail);
      elements.push({
        tag: "div",
        text: {
          tag: "lark_md",
          content: [
            `**${escapeLarkMarkdown(truncatePlainText(detail.name, 220))}**`,
            `• Mã TTHC: \`${escapeLarkMarkdown(detail.procedure_code)}\` · Slug: \`${escapeLarkMarkdown(detail.slug)}\``,
            `• Cấp thực hiện: ${escapeLarkMarkdown(formatProcedureLevels(detail))}${channels ? ` · ${escapeLarkMarkdown(channels)}` : ""}`,
            ...(detail.promulgating_agency_name
              ? [`• Cơ quan ban hành: ${escapeLarkMarkdown(truncatePlainText(detail.promulgating_agency_name, 120))}`]
              : []),
            ...(detail.executing_agencies
              ? [`• Cơ quan thực hiện: ${escapeLarkMarkdown(truncatePlainText(detail.executing_agencies, 140))}`]
              : []),
            `• Mốc đánh giá (\`as_of_date\`): \`${escapeLarkMarkdown(detail.as_of_date)}\` · Căn cứ: ${detail.linked_legal_basis_count}/${detail.legal_basis_count} VBQPPL`,
          ].join("\n"),
        },
      });
      if (detail.execution_methods.length > 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: [
              `**⏱️ Cách thức, thời hạn & lệ phí:**`,
              ...detail.execution_methods
                .slice(0, 4)
                .map((m) => `• ${escapeLarkMarkdown(formatProcedureMethodSummary(m))}`),
            ].join("\n"),
          },
        });
      }
      const dossierLines: string[] = [];
      for (const execCase of detail.execution_cases.slice(0, 2)) {
        if (execCase.name && detail.execution_cases.length > 1) {
          dossierLines.push(`*${escapeLarkMarkdown(truncatePlainText(execCase.name, 80))}*`);
        }
        for (const comp of execCase.profile_components.slice(0, 5)) {
          const qtyParts: string[] = [];
          if (typeof comp.original_qty === "number") qtyParts.push(`Bản chính: ${comp.original_qty}`);
          if (typeof comp.copy_qty === "number") qtyParts.push(`Bản sao: ${comp.copy_qty}`);
          const reqBadge = comp.required ? "Bắt buộc" : "Tùy chọn";
          dossierLines.push(
            `• ${escapeLarkMarkdown(truncatePlainText(comp.name, 120))} (${reqBadge}${qtyParts.length > 0 ? `, ${qtyParts.join(", ")}` : ""})`
          );
        }
      }
      if (dossierLines.length > 0) {
        elements.push({
          tag: "div",
          text: {
            tag: "lark_md",
            content: [`**📋 Thành phần hồ sơ:**`, ...dossierLines].join("\n"),
          },
        });
      }
      const safeUrl = sanitizeDvcqgSourceUrl(detail.source_url);
      if (safeUrl) {
        elements.push({
          tag: "action",
          actions: [
            {
              tag: "button",
              text: { tag: "plain_text", content: "Mở trên Cổng DVCQG" },
              type: "primary",
              url: safeUrl,
            },
          ],
        });
      }
      elements.push({
        tag: "note",
        elements: [{ tag: "lark_md", content: PROCEDURE_DISCLAIMER_TEXT }],
      });
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: hasDrift ? "orange" : "blue",
            title: {
              tag: "plain_text",
              content: truncatePlainText(`🏛️ TTHC ${detail.procedure_code}`, 96),
            },
          },
          elements,
        },
      };
      break;
    }

    case "error":
      payload = {
        msg_type: "interactive",
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: "red",
            title: {
              tag: "plain_text",
              content: truncatePlainText(`⚠️ ${outcome.summaryVi}`, 96),
            },
          },
          elements: [
            {
              tag: "div",
              text: {
                tag: "lark_md",
                content: escapeLarkMarkdown(outcome.detailVi),
              },
            },
            {
              tag: "note",
              elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
            },
          ],
        },
      };
      break;
  }

  return redactPayloadStrings(payload, secrets);
}

/**
 * Formats a verified DOS Legal Watch event into a Slack Block Kit webhook payload.
 */
export function formatSlackLegalWatchPayload(
  event: WebhookEvent,
  deliveryId: string
): SlackBlockKitPayload {
  const meta = WEBHOOK_EVENT_META[event.event_type] ?? {
    title: `🔔 Sự kiện pháp lý: ${event.event_type}`,
    larkTemplate: "blue" as LarkCardTemplate,
    slackBadge: event.event_type,
  };
  const docLabel = event.doc_number ?? event.doc_uri ?? "Chưa gắn số hiệu";
  const domainsText =
    Array.isArray(event.domains) && event.domains.length > 0
      ? event.domains.join(", ")
      : "Không rõ";
  const luatUrl = buildLuatAppUrl(event.doc_uri ?? event.doc_number);

  const fields: Array<{ type: "mrkdwn"; text: string }> = [
    slackField(
      `*Văn bản:*\n${escapeSlackMrkdwn(docLabel)}${event.doc_uri ? `\n\`${escapeSlackMrkdwn(event.doc_uri)}\`` : ""}`
    ),
    slackField(`*Lĩnh vực:*\n${escapeSlackMrkdwn(domainsText)}`),
    slackField(`*Loại sự kiện:*\n${escapeSlackMrkdwn(meta.slackBadge)}`),
    slackField(
      `*Hiệu lực từ:*\n${escapeSlackMrkdwn(event.effective_from ?? "Chưa xác định")}`
    ),
  ];

  const blocks: SlackBlock[] = [
    slackHeader(meta.title),
    { type: "section", fields },
  ];

  if (event.event_type === "legal.obligation.impacted") {
    const profiles =
      event.affected_entity_profiles.length > 0
        ? event.affected_entity_profiles.join(", ")
        : "Không chỉ định";
    blocks.push(
      slackSection(
        `• *Đối tượng ảnh hưởng:* ${escapeSlackMrkdwn(profiles)}\n• *Kiểm chứng Gold:* ${
          event.gold_verified
            ? "Đã kiểm chứng Gold ✅"
            : "Chưa xác nhận Gold ⚠️"
        }`
      )
    );
  } else if (
    event.event_type === "business.risk.detected" ||
    event.event_type === "business.status.changed"
  ) {
    const statusLine = event.tax_status_code
      ? `\n• *Trạng thái thuế:* \`${escapeSlackMrkdwn(event.tax_status_code)}\``
      : "";
    const summaryLine = event.summary
      ? `\n• *Tóm tắt:* ${escapeSlackMrkdwn(truncatePlainText(event.summary, 600))}`
      : "";
    blocks.push(
      slackSection(
        `• *Mã số thuế (MST):* \`${escapeSlackMrkdwn(event.tax_code)}\`${statusLine}${summaryLine}`
      )
    );
  } else {
    const isPreliminary =
      event.preliminary !== undefined ? Boolean(event.preliminary) : true;
    const statusText = isPreliminary
      ? "Sơ bộ (chờ rà soát biên tập) ⚠️"
      : "Đã xác nhận ✅";
    const summaryLine = event.summary
      ? `\n• *Tóm tắt:* ${escapeSlackMrkdwn(truncatePlainText(event.summary, 600))}`
      : "";
    blocks.push(
      slackSection(`• *Trạng thái kiểm duyệt:* ${statusText}${summaryLine}`)
    );
  }

  blocks.push(
    slackSection(`🔗 ${formatSlackLink(luatUrl, "Xem chi tiết trên Luat.app")}`),
    slackDisclaimerContext(
      `Mã giao nhận: \`${escapeSlackMrkdwn(deliveryId)}\` · Thời điểm: \`${escapeSlackMrkdwn(event.occurred_at)}\``
    )
  );

  return {
    text: `${meta.title} — ${docLabel} (${luatUrl})`,
    blocks,
  };
}

/**
 * Formats a verified DOS Legal Watch event into a Lark / Feishu Interactive Card.
 */
export function formatLarkLegalWatchCard(
  event: WebhookEvent,
  deliveryId: string
): LarkInteractiveCardPayload {
  const meta = WEBHOOK_EVENT_META[event.event_type] ?? {
    title: `🔔 Sự kiện pháp lý: ${event.event_type}`,
    larkTemplate: "blue" as LarkCardTemplate,
    slackBadge: event.event_type,
  };
  const docLabel = event.doc_number ?? event.doc_uri ?? "Chưa gắn số hiệu";
  const domainsText =
    Array.isArray(event.domains) && event.domains.length > 0
      ? event.domains.join(", ")
      : "Không rõ";
  const luatUrl = buildLuatAppUrl(event.doc_uri ?? event.doc_number);

  const elements: LarkCardElement[] = [
    {
      tag: "div",
      fields: [
        {
          is_short: true,
          text: {
            tag: "lark_md",
            content: `**Văn bản:**\n${escapeLarkMarkdown(docLabel)}${event.doc_uri ? `\n\`${escapeLarkCode(event.doc_uri)}\`` : ""}`,
          },
        },
        {
          is_short: true,
          text: {
            tag: "lark_md",
            content: `**Lĩnh vực:**\n${escapeLarkMarkdown(domainsText)}`,
          },
        },
        {
          is_short: true,
          text: {
            tag: "lark_md",
            content: `**Hiệu lực từ:**\n${escapeLarkMarkdown(event.effective_from ?? "Chưa xác định")}`,
          },
        },
        {
          is_short: true,
          text: {
            tag: "lark_md",
            content: `**Thời điểm ghi nhận:**\n\`${escapeLarkCode(event.occurred_at)}\``,
          },
        },
      ],
    },
  ];

  if (event.event_type === "legal.obligation.impacted") {
    const profiles =
      event.affected_entity_profiles.length > 0
        ? event.affected_entity_profiles.join(", ")
        : "Không chỉ định";
    elements.push({
      tag: "div",
      text: {
        tag: "lark_md",
        content: `• **Đối tượng ảnh hưởng:** ${escapeLarkMarkdown(profiles)}\n• **Kiểm chứng Gold:** ${
          event.gold_verified
            ? "Đã kiểm chứng Gold ✅"
            : "Chưa xác nhận Gold ⚠️"
        }`,
      },
    });
  } else if (
    event.event_type === "business.risk.detected" ||
    event.event_type === "business.status.changed"
  ) {
    const statusLine = event.tax_status_code
      ? `\n• **Trạng thái thuế:** \`${escapeLarkCode(event.tax_status_code)}\``
      : "";
    const summaryLine = event.summary
      ? `\n• **Tóm tắt:** ${escapeLarkMarkdown(truncatePlainText(event.summary, 600))}`
      : "";
    elements.push({
      tag: "div",
      text: {
        tag: "lark_md",
        content: `• **Mã số thuế (MST):** \`${escapeLarkCode(event.tax_code)}\`${statusLine}${summaryLine}`,
      },
    });
  } else {
    const isPreliminary =
      event.preliminary !== undefined ? Boolean(event.preliminary) : true;
    const statusText = isPreliminary
      ? "Sơ bộ (chờ rà soát biên tập) ⚠️"
      : "Đã xác nhận ✅";
    const summaryLine = event.summary
      ? `\n• **Tóm tắt:** ${escapeLarkMarkdown(truncatePlainText(event.summary, 600))}`
      : "";
    elements.push({
      tag: "div",
      text: {
        tag: "lark_md",
        content: `• **Trạng thái kiểm duyệt:** ${statusText}${summaryLine}`,
      },
    });
  }

  elements.push(
    {
      tag: "action",
      actions: [
        {
          tag: "button",
          text: { tag: "plain_text", content: "Xem chi tiết trên Luat.app" },
          type: "primary",
          url: luatUrl,
        },
      ],
    },
    {
      tag: "note",
      elements: [
        {
          tag: "lark_md",
          content: `Mã giao nhận: \`${escapeLarkCode(deliveryId)}\` · ${LEGAL_DISCLAIMER_TEXT}`,
        },
      ],
    }
  );

  return {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: meta.larkTemplate,
        title: {
          tag: "plain_text",
          content: truncatePlainText(meta.title, 96),
        },
      },
      elements,
    },
  };
}
