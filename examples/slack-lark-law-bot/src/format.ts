import type {
  CitationVerdict,
  ConfidenceLevel,
  EffectivenessStatus,
  EvidenceItem,
  QualityTier,
  WebhookEvent,
} from "@dos.ai/law";
import { redactPayloadStrings, type CommandOutcome } from "./commands.ts";

export const LUAT_APP_URL = "https://luat.app";
export const LUAT_API_MCP_URL = "https://luat.app/api-mcp";
export const LEGAL_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý. Xem đầy đủ tại ${LUAT_APP_URL}`;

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
 * Renders a `CommandOutcome` as a Slack Block Kit JSON payload.
 */
export function renderSlackCommandPayload(
  outcome: CommandOutcome,
  secrets: ReadonlyArray<string | undefined> = []
): SlackBlockKitPayload {
  let payload: SlackBlockKitPayload;

  switch (outcome.kind) {
    case "help":
      payload = {
        response_type: "ephemeral",
        text: "Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app) — /luat tra, /luat hieuluc, /luat xacminh",
        blocks: [
          slackHeader("⚖️ Trợ lý Tra cứu Pháp luật Việt Nam (DOS / Luat.app)"),
          slackSection(
            [
              `*Các lệnh hỗ trợ / Supported commands:*`,
              `• \`/luat tra <nội dung>\` — Tìm kiếm văn bản & trích dẫn có đối chiếu hiệu lực`,
              `• \`/luat hieuluc <doc_uri_hoặc_số_hiệu> [YYYY-MM-DD]\` — Kiểm tra hiệu lực theo Canonical URI (\`vn/...\`) hoặc số hiệu`,
              `• \`/luat xacminh <trích dẫn>\` — Xác minh trích dẫn điều khoản, chống suy diễn (hỗ trợ \`trích dẫn | nhận định\`)`,
              `• \`/luat help\` — Xem hướng dẫn sử dụng`,
            ].join("\n")
          ),
          slackSection(
            [
              `*Ví dụ nhanh:*`,
              `• \`/luat tra hóa đơn điện tử khởi tạo từ máy tính tiền\``,
              `• \`/luat hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01\``,
              `• \`/luat xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số\``,
            ].join("\n")
          ),
          slackDisclaimerContext(`API: ${formatSlackLink(LUAT_API_MCP_URL, "luat.app/api-mcp")}`),
        ],
      };
      break;

    case "guide":
      payload = {
        response_type: "ephemeral",
        text: "Hãy dùng /luat tra <nội dung>, /luat hieuluc <uri>, hoặc /luat xacminh <trích dẫn>.",
        blocks: [
          slackSection(
            `💡 Hãy dùng lệnh \`/luat tra <nội dung>\`, \`/luat hieuluc <uri_hoặc_số_hiệu>\`, hoặc \`/luat xacminh <trích dẫn>\`. Gõ \`/luat help\` để xem ví dụ.`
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
      };
      payload = {
        response_type: "ephemeral",
        text: `Cách dùng /luat ${outcome.command}`,
        blocks: [
          slackSection(hintByCmd[outcome.command]),
          slackDisclaimerContext(),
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
            `❓ *Lệnh không được hỗ trợ:* \`${escapeSlackMrkdwn(safeCmd)}\`\nVui lòng dùng \`/luat tra\`, \`/luat hieuluc\`, \`/luat xacminh\` hoặc \`/luat help\`.`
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
  secrets: ReadonlyArray<string | undefined> = []
): LarkInteractiveCardPayload {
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
                  `• \`/hieuluc <doc_uri_hoặc_số_hiệu> [YYYY-MM-DD]\` — Kiểm tra hiệu lực theo Canonical URI (\`vn/...\`) hoặc số hiệu`,
                  `• \`/xacminh <trích dẫn>\` — Xác minh trích dẫn điều khoản, chống suy diễn (hỗ trợ \`trích dẫn | nhận định\`)`,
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
                content: `Hãy dùng lệnh \`/tra <nội dung>\`, \`/hieuluc <uri_hoặc_số_hiệu>\`, hoặc \`/xacminh <trích dẫn>\`. Nhắn \`/help\` để xem ví dụ.`,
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
              elements: [{ tag: "lark_md", content: LEGAL_DISCLAIMER_TEXT }],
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
                content: `Lệnh \`${escapeLarkCode(escapeLarkMarkdown(safeCmd))}\` chưa được hỗ trợ. Vui lòng dùng \`/tra\`, \`/hieuluc\`, \`/xacminh\` hoặc \`/help\`.`,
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
