import type {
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
  InvoiceTemporalVerdict,
  QualityTier,
  RiskEvidenceSignal,
  VerifyCitationResponse,
} from "@dos.ai/law";

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
export const LUAT_APP_URL = "https://luat.app";
export const LUAT_API_MCP_URL = "https://luat.app/api-mcp";
export const ANLE_OFFICIAL_URL_PREFIX = "https://anle.toaan.gov.vn/";

const TRUNCATION_NOTICE_HTML =
  "\n\n<i>… (nội dung đã rút gọn do giới hạn 4096 ký tự của Telegram)</i>";

export const LEGAL_DISCLAIMER_HTML =
  `⚖️ <i>Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý. ` +
  `Tra cứu đầy đủ tại <a href="${LUAT_APP_URL}">luat.app</a>.</i>`;

export const CASE_LAW_DISCLAIMER_HTML =
  `⚖️ <i>Lưu ý thứ bậc hiệu lực: Án lệ TANDTC chỉ có giá trị tham khảo và áp dụng thống nhất pháp luật trong xét xử, ` +
  `không thay thế văn bản quy phạm pháp luật (Hiến pháp, Luật, Nghị định, Thông tư) và không phải tư vấn pháp lý. ` +
  `Tra cứu đầy đủ tại <a href="${LUAT_APP_URL}">luat.app</a>.</i>`;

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
        `• <code>/hieuluc &lt;uri_hoặc_số_hiệu&gt;</code> — Kiểm tra hiệu lực văn bản theo Canonical URI (<code>vn/...</code>) hoặc số hiệu (vd: <code>123/2020/NĐ-CP</code>)`,
        `• <code>/xacminh &lt;trích dẫn&gt;</code> — Xác minh trích dẫn điều khoản, chống suy diễn (vd: <code>Điều 10 123/2020/NĐ-CP</code> hoặc <code>Điều 10 123/2020/NĐ-CP | Nội dung cần kiểm chứng</code>)`,
        `• <code>/anle &lt;từ khóa | slug&gt;</code> — Tra cứu Án lệ TANDTC (tìm kiếm theo từ khóa hoặc xem chi tiết theo slug như <code>an-le-so-01-2016-al</code>)`,
        `• <code>/mst &lt;mã_số_thuế&gt;</code> — Kiểm tra rủi ro doanh nghiệp / hộ kinh doanh (MST 10 số, 10-3 hoặc 12 số CCCD)`,
        `• <code>/hoadon &lt;mst&gt; &lt;YYYY-MM-DD&gt; [loại_hđ] [số_tiền_vnd]</code> — Kiểm tra rủi ro hóa đơn &amp; nhà cung cấp theo mốc thời gian xuất hóa đơn`,
        `• <code>/help</code> — Xem hướng dẫn sử dụng`,
      ].join("\n"),
      [
        `<b>Ví dụ nhanh / Quick examples:</b>`,
        `• <code>/tra hóa đơn điện tử từ máy tính tiền</code>`,
        `• <code>/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2</code>`,
        `• <code>/xacminh Điều 10 123/2020/NĐ-CP</code>`,
        `• <code>/anle tranh chấp đất đai</code> hoặc <code>/anle an-le-so-01-2016-al</code>`,
        `• <code>/mst 0101234567</code>`,
        `• <code>/hoadon 0101234567 2025-06-15 vat_einvoice 25000000</code>`,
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
