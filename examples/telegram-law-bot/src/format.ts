import type {
  CheckEffectivenessResponse,
  CitationVerdict,
  ConfidenceLevel,
  EffectivenessStatus,
  EvidenceItem,
  EvidencePack,
  QualityTier,
  VerifyCitationResponse,
} from "@dos.ai/law";

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
export const LUAT_APP_URL = "https://luat.app";
export const LUAT_API_MCP_URL = "https://luat.app/api-mcp";

const TRUNCATION_NOTICE_HTML =
  "\n\n<i>… (nội dung đã rút gọn do giới hạn 4096 ký tự của Telegram)</i>";

export const LEGAL_DISCLAIMER_HTML =
  `⚖️ <i>Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý. ` +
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
        `• <code>/help</code> — Xem hướng dẫn sử dụng`,
      ].join("\n"),
      [
        `<b>Ví dụ nhanh / Quick examples:</b>`,
        `• <code>/tra hóa đơn điện tử từ máy tính tiền</code>`,
        `• <code>/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2</code>`,
        `• <code>/hieuluc 123/2020/NĐ-CP</code>`,
        `• <code>/xacminh Điều 10 123/2020/NĐ-CP</code>`,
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
