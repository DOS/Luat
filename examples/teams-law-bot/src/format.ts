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
export const ADAPTIVE_CARD_SCHEMA_URL =
  "http://adaptivecards.io/schemas/adaptive-card.json";
export const ADAPTIVE_CARD_CONTENT_TYPE =
  "application/vnd.microsoft.card.adaptive";
export const LEGAL_DISCLAIMER_TEXT =
  `⚖️ Lưu ý: Thông tin chỉ phục vụ tra cứu văn bản, không phải tư vấn pháp lý. Xem đầy đủ tại ${LUAT_APP_URL}`;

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

/**
 * Renders a `CommandOutcome` as a Microsoft Teams Adaptive Card v1.4 message payload.
 */
export function renderTeamsCommandCard(
  outcome: CommandOutcome,
  secrets: ReadonlyArray<string | undefined> = []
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
              "• `/hieuluc <doc_uri_hoặc_số_hiệu> [YYYY-MM-DD]` — Kiểm tra hiệu lực theo Canonical URI (`vn/...`) hoặc số hiệu",
              "• `/xacminh <trích dẫn>` — Xác minh trích dẫn điều khoản, chống suy diễn (hỗ trợ `trích dẫn | nhận định`)",
              "• `/help` — Xem hướng dẫn sử dụng",
            ].join("\n\n"),
            wrap: true,
          },
          {
            type: "TextBlock",
            text: [
              "**Ví dụ nhanh:**",
              "• `@LuatBot /tra hóa đơn điện tử khởi tạo từ máy tính tiền`",
              "• `@LuatBot /hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01`",
              "• `@LuatBot /xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số`",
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
            text: "Hãy dùng lệnh `/tra <nội dung>`, `/hieuluc <uri_hoặc_số_hiệu> [YYYY-MM-DD]`, hoặc `/xacminh <trích dẫn>`. Nhắn `/help` để xem ví dụ.",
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
        hieuluc:
          "**Cách dùng `/hieuluc`:** Nhập Canonical URI (`vn/...`) hoặc số hiệu văn bản (có thể kèm ngày `YYYY-MM-DD`).\n\nVí dụ: `/hieuluc vn/nd/2020/123-nd-cp/art-10/cl-2 2026-07-01`",
        xacminh:
          "**Cách dùng `/xacminh`:** Nhập số hiệu văn bản / điều khoản hoặc ngăn cách bằng dấu `|` để kiểm chứng nhận định.\n\nVí dụ: `/xacminh Điều 10 123/2020/NĐ-CP | Hóa đơn điện tử phải có chữ ký số`",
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
        disclaimerBlock(),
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
          text: `Lệnh \`${escapeTeamsCode(safeCmd)}\` chưa được hỗ trợ. Vui lòng dùng \`/tra\`, \`/hieuluc\`, \`/xacminh\` hoặc \`/help\`.`,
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
