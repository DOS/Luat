import type {
  CitationVerdict,
  ConfidenceLevel,
  EffectivenessStatus,
  EvidenceItem,
  QualityTier,
  WebhookEvent,
} from "@dos.ai/law";
import {
  redactPayloadStrings,
  redactSecrets,
  type CommandOutcome,
} from "./commands.ts";

export const LUAT_APP_URL = "https://luat.app";
export const LUAT_API_MCP_URL = "https://luat.app/api-mcp";
export const DISCORD_EPHEMERAL_FLAG = 64;
export const LEGAL_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý · ${LUAT_APP_URL}`;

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

/**
 * Renders a `CommandOutcome` as a Discord HTTP Interaction Response (`type: 4`).
 */
export function renderDiscordCommandResponse(
  outcome: CommandOutcome,
  secrets: ReadonlyArray<string | undefined> = []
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
                "• `/luat hieuluc target:<doc_uri_hoặc_số_hiệu> [as_of_date:YYYY-MM-DD]` — Kiểm tra hiệu lực tại ngày chỉ định",
                "• `/luat xacminh citation:<trích dẫn> [claim:<nhận định>]` — Xác minh trích dẫn điều khoản, chống suy diễn",
                "• `/luat help` — Xem hướng dẫn sử dụng",
              ].join("\n"),
              fields: [
                makeField(
                  "Ví dụ nhanh / Quick examples",
                  [
                    "• `/luat tra query:hóa đơn điện tử khởi tạo từ máy tính tiền`",
                    "• `/luat hieuluc target:vn/nd/2020/123-nd-cp/art-10/cl-2 as_of_date:2026-07-01`",
                    "• `/luat xacminh citation:Điều 10 123/2020/NĐ-CP claim:Hóa đơn điện tử phải có chữ ký số`",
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
        hieuluc:
          "Nhập Canonical URI (`vn/...`) hoặc số hiệu văn bản vào `target` (có thể thêm `as_of_date:YYYY-MM-DD`).\nVí dụ: `/luat hieuluc target:vn/nd/2020/123-nd-cp/art-10/cl-2 as_of_date:2026-07-01`",
        xacminh:
          "Nhập số hiệu văn bản / điều khoản vào `citation` và tùy chọn `claim` (hoặc phân tách bằng dấu `|`).\nVí dụ: `/luat xacminh citation:Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số`",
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
              footer: { text: LEGAL_DISCLAIMER_TEXT },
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
              description: `Lệnh \`${escapeDiscordCode(safeCmd)}\` chưa được hỗ trợ. Vui lòng dùng \`/luat tra\`, \`/luat hieuluc\`, \`/luat xacminh\` hoặc \`/luat help\`.`,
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
