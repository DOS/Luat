/**
 * Multi-channel release broadcaster & legal brief formatters for
 * Telegram, Discord, Zalo, and Facebook.
 *
 * Enforces per-channel character ceilings, platform-native formatting rules
 * (e.g., plain text without raw markdown links on Zalo and Facebook),
 * all 5 official DOS/Luat release links, secret redaction, and mandatory
 * EN/VI non-professional-advice disclaimers.
 *
 * Zero external dependencies — Node.js 20+ built-ins only.
 *
 * @license Apache-2.0
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  KitValidationError,
  OFFICIAL_RELEASE_LINKS,
  redactSecrets,
  sanitizeDvcqgUrl,
  validateIsoDate,
  validateMode,
  validateReleaseTag,
} from "./security.mjs";

const KIT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export const SUPPORTED_CHANNELS = Object.freeze(["telegram", "discord", "zalo", "facebook"]);

export const CHANNEL_SPECS = Object.freeze({
  telegram: Object.freeze({
    id: "telegram",
    templateFile: "templates/telegram.md",
    maxChars: 4096,
    allowMarkdownLinks: false,
    bulletPrefix: "• ",
  }),
  discord: Object.freeze({
    id: "discord",
    templateFile: "templates/discord.md",
    maxChars: 2000,
    allowMarkdownLinks: true,
    bulletPrefix: "- ",
  }),
  zalo: Object.freeze({
    id: "zalo",
    templateFile: "templates/zalo.md",
    maxChars: 2000,
    allowMarkdownLinks: false,
    bulletPrefix: "- ",
  }),
  facebook: Object.freeze({
    id: "facebook",
    templateFile: "templates/facebook.md",
    maxChars: 5000,
    allowMarkdownLinks: false,
    bulletPrefix: "• ",
  }),
});

export function validateChannelName(channel) {
  const normalized = typeof channel === "string" ? channel.trim().toLowerCase() : "";
  if (!SUPPORTED_CHANNELS.includes(normalized)) {
    throw new KitValidationError(
      `Unsupported channel "${redactSecrets(String(channel ?? ""))}": expected one of ${SUPPORTED_CHANNELS.join(", ")}`
    );
  }
  return normalized;
}

export function loadChannelTemplate(channel, kitRoot = KIT_ROOT) {
  const id = validateChannelName(channel);
  const spec = CHANNEL_SPECS[id];
  const templatePath = join(kitRoot, spec.templateFile);
  return readFileSync(templatePath, "utf8");
}

function normalizeMarkdownToPlainText(text) {
  return String(text ?? "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1 ($2)")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1");
}

function extractHighlightsFromChangelog(changelogBody, maxItems = 6) {
  const lines = String(changelogBody ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[-*]\s+/.test(line))
    .map((line) => normalizeMarkdownToPlainText(line.replace(/^[-*]\s+/, "")).trim())
    .filter(Boolean);

  if (lines.length === 0) {
    const fallback = normalizeMarkdownToPlainText(String(changelogBody ?? ""))
      .replace(/\s+/g, " ")
      .trim();
    return fallback
      ? [truncatePreservingSuffix(fallback, 220)]
      : ["Cập nhật độ ổn định và tài liệu hệ sinh thái DOS/Luat."];
  }

  return lines.slice(0, maxItems);
}

function truncatePreservingSuffix(text, maxChars, suffix = "...") {
  if (text.length <= maxChars) return text;
  const budget = Math.max(0, maxChars - suffix.length);
  return `${text.slice(0, budget).trimEnd()}${suffix}`;
}

export function getOfficialReleaseLinksForTag(rawTag) {
  const { tag, version } = validateReleaseTag(rawTag);
  return {
    tag,
    version,
    githubReleaseUrl: `${OFFICIAL_RELEASE_LINKS.githubReleaseBase}/${tag}`,
    npmUrl: OFFICIAL_RELEASE_LINKS.npm,
    pypiUrl: OFFICIAL_RELEASE_LINKS.pypi,
    docsPortalUrl: OFFICIAL_RELEASE_LINKS.docsPortal,
    gitBookUrl: OFFICIAL_RELEASE_LINKS.gitBook,
  };
}

/**
 * Formats a release announcement natively for one channel (`telegram`, `discord`, `zalo`, or `facebook`),
 * enforcing character ceilings, all 5 official links, and `auto` vs `draft` mode markers.
 */
export function formatReleaseForChannel({
  channel,
  tag: rawTag,
  releaseDate = null,
  headline = "Cập nhật mới cho lập trình viên, đội pháp chế và doanh nghiệp Việt Nam.",
  changelogBody = "",
  mode = "draft",
  extraSecrets = [],
}) {
  const channelId = validateChannelName(channel);
  const spec = CHANNEL_SPECS[channelId];
  const validatedMode = validateMode(mode);
  const links = getOfficialReleaseLinksForTag(rawTag);
  const dateSuffix = releaseDate
    ? ` (${validateIsoDate(releaseDate, "releaseDate")})`
    : "";
  const highlights = extractHighlightsFromChangelog(changelogBody);

  const modeFooter =
    validatedMode === "draft"
      ? "[BẢN NHÁP CHỜ DUYỆT 1 CHẠM — CHƯA ĐĂNG CÔNG KHAI]"
      : "Phát hành chính thức từ hệ sinh thái mở DOS/Luat.";

  const buildBody = (bulletList) => {
    const formattedBullets = bulletList
      .map((item) => `${spec.bulletPrefix}${item}`)
      .join("\n");

    if (channelId === "telegram") {
      return [
        `🚀 DOS/Luat ${links.tag} đã phát hành!${dateSuffix}`,
        "",
        headline,
        "",
        `✨ Điểm nổi bật trong phiên bản ${links.version}:`,
        formattedBullets,
        "",
        "🔗 Liên kết chính thức:",
        `• GitHub Release (${links.tag}): ${links.githubReleaseUrl}`,
        `• npm (@dos.ai/law): ${links.npmUrl}`,
        `• PyPI (dos-law): ${links.pypiUrl}`,
        `• Docs Portal: ${links.docsPortalUrl}`,
        `• GitBook: ${links.gitBookUrl}`,
        "",
        modeFooter,
      ].join("\n");
    }

    if (channelId === "discord") {
      return [
        `## 🚀 DOS/Luat ${links.tag} Released${dateSuffix}`,
        "",
        headline,
        "",
        `### Highlights (\`${links.version}\`)`,
        formattedBullets,
        "",
        "### Official Links",
        `- [GitHub Release (${links.tag})](${links.githubReleaseUrl})`,
        `- [npm (\`@dos.ai/law\`)](${links.npmUrl})`,
        `- [PyPI (\`dos-law\`)](${links.pypiUrl})`,
        `- [Docs Portal](${links.docsPortalUrl})`,
        `- [GitBook](${links.gitBookUrl})`,
        "",
        modeFooter,
      ].join("\n");
    }

    if (channelId === "zalo") {
      return [
        `[THÔNG BÁO PHÁT HÀNH] DOS/Luat ${links.tag}${dateSuffix}`,
        "",
        headline,
        "",
        `Điểm mới đáng chú ý trong bản ${links.version}:`,
        formattedBullets,
        "",
        "Liên kết chính thức:",
        `1. GitHub Release (${links.tag}): ${links.githubReleaseUrl}`,
        `2. npm (@dos.ai/law): ${links.npmUrl}`,
        `3. PyPI (dos-law): ${links.pypiUrl}`,
        `4. Docs Portal: ${links.docsPortalUrl}`,
        `5. GitBook: ${links.gitBookUrl}`,
        "",
        modeFooter,
      ].join("\n");
    }

    // facebook
    return [
      `🚀 DOS/Luat chính thức phát hành phiên bản ${links.tag}${dateSuffix}!`,
      "",
      headline,
      "",
      `✨ Những cập nhật nổi bật trong bản ${links.version}:`,
      formattedBullets,
      "",
      "📌 Trải nghiệm và tích hợp ngay qua 5 kênh chính thức:",
      `1. GitHub Release (${links.tag}): ${links.githubReleaseUrl}`,
      `2. npm (@dos.ai/law): ${links.npmUrl}`,
      `3. PyPI (dos-law): ${links.pypiUrl}`,
      `4. Docs Portal: ${links.docsPortalUrl}`,
      `5. GitBook: ${links.gitBookUrl}`,
      "",
      modeFooter,
      "",
      "#DOSLuat #LegalTechVN #PhapLyVietNam #MCP #OpenSource #DOSClaw",
    ].join("\n");
  };

  // Fit highlights cleanly within channel maxChars while preserving all 5 official links.
  let fittedBullets = highlights.map((item) => item.slice(0, 220));
  let text = redactSecrets(buildBody(fittedBullets), extraSecrets);

  while (text.length > spec.maxChars && fittedBullets.length > 1) {
    fittedBullets = fittedBullets.slice(0, -1);
    text = redactSecrets(buildBody(fittedBullets), extraSecrets);
  }
  if (text.length > spec.maxChars && fittedBullets.length === 1) {
    const excess = text.length - spec.maxChars + 3;
    const shortened = truncatePreservingSuffix(
      fittedBullets[0],
      Math.max(24, fittedBullets[0].length - excess)
    );
    text = redactSecrets(buildBody([shortened]), extraSecrets);
  }

  if (text.length > spec.maxChars) {
    throw new KitValidationError(
      `Rendered ${channelId} message exceeds hard ceiling (${text.length} > ${spec.maxChars})`
    );
  }

  return {
    channel: channelId,
    mode: validatedMode,
    publishable: validatedMode === "auto",
    charCount: text.length,
    maxChars: spec.maxChars,
    requiredLinks: [
      links.githubReleaseUrl,
      links.npmUrl,
      links.pypiUrl,
      links.docsPortalUrl,
      links.gitBookUrl,
    ],
    text,
  };
}

/**
 * Formats a multi-channel release broadcast bundle across the requested channels.
 */
export function formatMultiChannelBroadcast({
  channels = SUPPORTED_CHANNELS,
  tag,
  releaseDate,
  headline,
  changelogBody,
  mode = "draft",
  extraSecrets = [],
}) {
  const uniqueChannels = Array.from(new Set(channels.map((ch) => validateChannelName(ch))));
  const messages = {};
  for (const channel of uniqueChannels) {
    messages[channel] = formatReleaseForChannel({
      channel,
      tag,
      releaseDate,
      headline,
      changelogBody,
      mode,
      extraSecrets,
    });
  }
  return {
    tag: validateReleaseTag(tag).tag,
    mode: validateMode(mode),
    channels: uniqueChannels,
    messages,
  };
}

/**
 * Formats a grounded legal brief for a target channel, always enforcing:
 * - strict `https://dichvucong.gov.vn/` validation when a DVCQG URL is supplied,
 * - secret redaction,
 * - mandatory EN & VI non-professional-advice disclaimers.
 */
export function formatLegalBriefForChannel({
  channel,
  asOfDate,
  summary,
  citations = [],
  dvcqgSourceUrl = null,
  extraSecrets = [],
}) {
  const channelId = validateChannelName(channel);
  const spec = CHANNEL_SPECS[channelId];
  const safeDate = validateIsoDate(asOfDate, "asOfDate");
  const safeSummary = redactSecrets(String(summary ?? "").trim(), extraSecrets);
  if (!safeSummary) {
    throw new KitValidationError("Legal brief summary must be non-empty");
  }

  let verifiedDvcqgUrl = null;
  if (dvcqgSourceUrl !== null && dvcqgSourceUrl !== undefined) {
    verifiedDvcqgUrl = sanitizeDvcqgUrl(dvcqgSourceUrl);
    if (!verifiedDvcqgUrl) {
      throw new KitValidationError(
        "dvcqgSourceUrl must strictly start with https://dichvucong.gov.vn/"
      );
    }
  }

  const citationLines = (Array.isArray(citations) ? citations : [])
    .map((c) => redactSecrets(String(c ?? "").trim(), extraSecrets))
    .filter(Boolean)
    .map((c) => `${spec.bulletPrefix}${c}`)
    .join("\n") || `${spec.bulletPrefix}(Chưa có trích dẫn được xác minh)`;

  const sourceLine = verifiedDvcqgUrl
    ? verifiedDvcqgUrl
    : "https://dichvucong.gov.vn/";

  let text;
  if (channelId === "discord") {
    text = [
      `## ⚖️ Vietnamese Legal Brief (\`as_of: ${safeDate}\`)`,
      "",
      `**Summary:** ${safeSummary}`,
      "",
      "### Verified Citations",
      citationLines,
      "",
      `- **Official Source:** ${sourceLine}`,
      "",
      `> **Disclaimer (VI):** ${BILINGUAL_DISCLAIMER.vi}`,
      `> **Disclaimer (EN):** ${BILINGUAL_DISCLAIMER.en}`,
    ].join("\n");
  } else if (channelId === "zalo") {
    text = [
      `[TRA CỨU PHÁP LÝ VIỆT NAM | Ngày đối chiếu: ${safeDate}]`,
      "",
      `Tóm tắt: ${safeSummary}`,
      "",
      "Căn cứ đã kiểm chứng:",
      citationLines,
      "",
      `Nguồn chính thức: ${sourceLine}`,
      "",
      `Lưu ý (VI): ${BILINGUAL_DISCLAIMER.vi}`,
      `Note (EN): ${BILINGUAL_DISCLAIMER.en}`,
    ].join("\n");
  } else if (channelId === "facebook") {
    text = [
      `⚖️ Tổng hợp tra cứu pháp lý Việt Nam (Ngày hiệu lực đối chiếu: ${safeDate})`,
      "",
      safeSummary,
      "",
      "📚 Căn cứ pháp lý đã kiểm chứng:",
      citationLines,
      "",
      `🏛️ Tra cứu nguồn chính thức: ${sourceLine}`,
      "",
      `⚠️ Lưu ý (VI): ${BILINGUAL_DISCLAIMER.vi}`,
      `⚠️ Disclaimer (EN): ${BILINGUAL_DISCLAIMER.en}`,
    ].join("\n");
  } else {
    text = [
      `⚖️ Tra cứu pháp lý Việt Nam (as_of: ${safeDate})`,
      "",
      `📌 Kết luận: ${safeSummary}`,
      "📚 Căn cứ đã xác minh:",
      citationLines,
      `🏛️ Nguồn chính thức: ${sourceLine}`,
      "",
      `⚠️ ${BILINGUAL_DISCLAIMER.vi}`,
      `⚠️ ${BILINGUAL_DISCLAIMER.en}`,
    ].join("\n");
  }

  const redacted = redactSecrets(text, extraSecrets);
  if (redacted.length > spec.maxChars) {
    throw new KitValidationError(
      `Rendered ${channelId} legal brief exceeds hard ceiling (${redacted.length} > ${spec.maxChars})`
    );
  }

  return {
    channel: channelId,
    asOfDate: safeDate,
    verifiedDvcqgUrl,
    charCount: redacted.length,
    maxChars: spec.maxChars,
    disclaimer: BILINGUAL_DISCLAIMER,
    text: redacted,
  };
}
