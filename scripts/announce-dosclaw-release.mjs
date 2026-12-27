#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DEFAULT_BASE_URL = "https://api.dos.ai";
export const DEFAULT_CHANGELOG_PATH = "CHANGELOG.md";
export const DEFAULT_MODE = "auto";
export const DEFAULT_TIMEOUT_MS = 300_000;
export const MIN_TIMEOUT_MS = 100;
export const MAX_TIMEOUT_MS = 600_000;
export const MAX_CHANGELOG_CHARS = 6_000;
export const MAX_RESPONSE_BYTES = 512 * 1024;
export const MAX_ERROR_READ_BYTES = 8 * 1024;
export const MAX_ERROR_SNIPPET_CHARS = 240;

export const ALLOWED_MODES = Object.freeze(["auto", "draft"]);
export const SESSION_USER = "github-release-bot";
export const LINKS = Object.freeze({
  githubReleaseBase: "https://github.com/DOS/Luat/releases/tag",
  npm: "https://www.npmjs.com/package/@dos.ai/law",
  pypi: "https://pypi.org/project/dos-law/",
  docsPortal: "https://dos.github.io/Luat/",
  gitBook: "https://docs.luat.app",
});

const STRICT_LOWERCASE_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STRICT_API_KEY_RE = /^dos_ag_[A-Za-z0-9._~+/=-]{4,}$/;
const STRICT_SESSION_ID_RE = /^ses_[A-Za-z0-9._-]+$/;
const STRICT_TAG_RE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const STRICT_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._-]+$/;
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DRY_RUN_PLACEHOLDER_AGENT_ID = "00000000-0000-0000-0000-000000000000";

export class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliUsageError";
    this.exitCode = 2;
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectRedactionSecrets(extraSecrets = []) {
  const candidates = Array.isArray(extraSecrets)
    ? extraSecrets
    : extraSecrets
      ? [extraSecrets]
      : [];
  const envKey =
    typeof process.env.DOSCLAW_LUAT_API_KEY === "string"
      ? process.env.DOSCLAW_LUAT_API_KEY
      : "";

  const variants = new Set();
  for (const raw of [...candidates, envKey]) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length < 4) continue;
    variants.add(trimmed);
    try {
      const encoded = encodeURIComponent(trimmed);
      if (encoded && encoded !== trimmed) {
        variants.add(encoded);
      }
    } catch {
      // Ignore encoding edge cases for malformed strings.
    }
  }
  return Array.from(variants).sort((a, b) => b.length - a.length);
}

function redactPreservingTrailingPunct(prefix, token) {
  const match = token.match(/^([\s\S]*?)([",;}\])]+)$/);
  if (match && match[1].length > 0) {
    return `${prefix}[REDACTED]${match[2]}`;
  }
  return `${prefix}[REDACTED]`;
}

export function redactSecrets(text, extraSecrets = []) {
  if (typeof text !== "string") return "";
  let out = text;
  for (const secret of collectRedactionSecrets(extraSecrets)) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out
    .replace(/dos_ag_(?!\[REDACTED\])[^\s"'`\\,;&)}\]]+/g, "dos_ag_[REDACTED]")
    .replace(/dos_sk_(?!\[REDACTED\])[^\s"'`\\,;&)}\]]+/g, "dos_sk_[REDACTED]")
    .replace(
      /(?<![A-Za-z0-9])ses_(?!\[REDACTED\])[A-Za-z0-9._-]+/g,
      "ses_[REDACTED]"
    )
    .replace(
      /Bearer\s+(?!\[REDACTED\])(?!dos_ag_\[REDACTED\])(?!dos_sk_\[REDACTED\])([^\s"']+)/gi,
      (_full, token) => redactPreservingTrailingPunct("Bearer ", token)
    )
    .replace(
      /(["']?authorization["']?\s*[:=]\s*["']?)(?!Bearer\s+\[REDACTED\])(?!Bearer\s+dos_ag_\[REDACTED\])(?!\[REDACTED\])((?:(?:Basic|Digest|Token|ApiKey)\s+)?[^\s"']+)/gi,
      (_full, prefix, token) => redactPreservingTrailingPunct(prefix, token)
    )
    .replace(
      /([?&](?:api_?key|token|access_token|secret|session_?id)=)[^&#\s"']+/gi,
      "$1[REDACTED]"
    );
}

function summarizeErrorSnippet(rawText, extraSecrets = []) {
  const cleaned = redactSecrets(String(rawText ?? ""), extraSecrets)
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= MAX_ERROR_SNIPPET_CHARS) {
    return cleaned;
  }
  return `${cleaned.slice(0, MAX_ERROR_SNIPPET_CHARS)}...`;
}

export function isLoopbackHostname(hostname) {
  return LOOPBACK_HOSTNAMES.has(String(hostname ?? "").toLowerCase());
}

export function validateAgentId(rawAgentId) {
  if (typeof rawAgentId !== "string") {
    throw new Error(
      "DOSCLAW_LUAT_AGENT_ID must be a strict 36-char lowercase UUID"
    );
  }
  const trimmed = rawAgentId.trim();
  if (!STRICT_LOWERCASE_UUID_RE.test(trimmed)) {
    throw new Error(
      "DOSCLAW_LUAT_AGENT_ID must be a strict 36-char lowercase UUID (^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$)"
    );
  }
  return trimmed;
}

export function validateApiKey(rawKey) {
  if (typeof rawKey !== "string") {
    throw new Error(
      "DOSCLAW_LUAT_API_KEY must be a non-empty per-agent API key starting with dos_ag_"
    );
  }
  const trimmed = rawKey.trim();
  if (!STRICT_API_KEY_RE.test(trimmed)) {
    throw new Error(
      "DOSCLAW_LUAT_API_KEY must start with 'dos_ag_' and contain only valid token characters (no whitespace or control characters)"
    );
  }
  return trimmed;
}

export function validateIdempotencyKey(rawKey) {
  if (typeof rawKey !== "string" || rawKey.trim().length === 0) {
    throw new CliUsageError(
      "Idempotency-Key must be a non-empty string containing only [A-Za-z0-9._-]"
    );
  }
  const trimmed = rawKey.trim();
  if (trimmed.length > 128 || !STRICT_IDEMPOTENCY_KEY_RE.test(trimmed)) {
    throw new CliUsageError(
      `Invalid Idempotency-Key "${redactSecrets(trimmed)}": expected 1-128 chars matching ^[A-Za-z0-9._-]+$`
    );
  }
  return trimmed;
}

export function buildDefaultIdempotencyKey(rawTag, rawMode = DEFAULT_MODE) {
  return validateReleaseTag(rawTag, rawMode).idempotencyKey;
}

export function validateReleaseTag(rawTag, rawMode = DEFAULT_MODE) {
  if (typeof rawTag !== "string" || rawTag.trim().length === 0) {
    throw new CliUsageError(
      "Release tag is required (pass --tag <vX.Y.Z> or set RELEASE_TAG)"
    );
  }
  const trimmed = rawTag.trim();
  const match = trimmed.match(STRICT_TAG_RE);
  if (!match) {
    throw new CliUsageError(
      `Invalid release tag "${redactSecrets(trimmed)}": expected semver tag like v0.56.0`
    );
  }
  const version = match[1];
  const tag = `v${version}`;
  const mode = validateMode(rawMode);
  const candidateKey =
    mode === "draft"
      ? `dos-luat-release-draft-${tag}`
      : `dos-luat-release-${tag}`;
  const idempotencyKey = validateIdempotencyKey(candidateKey);
  return { tag, version, idempotencyKey };
}

export function validateMode(rawMode) {
  const candidate =
    typeof rawMode === "string" && rawMode.trim().length > 0
      ? rawMode.trim()
      : DEFAULT_MODE;
  if (!ALLOWED_MODES.includes(candidate)) {
    throw new CliUsageError(
      `Invalid mode "${redactSecrets(candidate)}": expected one of ${ALLOWED_MODES.join(", ")}`
    );
  }
  return candidate;
}

export function validateBaseUrl(rawUrl, options = {}) {
  const { allowLoopbackForTest = false } = options;
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new CliUsageError("--base-url must be a non-empty URL");
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new CliUsageError(
      `Invalid --base-url: ${redactSecrets(rawUrl)}`
    );
  }

  if (parsed.username || parsed.password) {
    throw new CliUsageError("--base-url must not embed credentials");
  }
  if (parsed.search || parsed.hash) {
    throw new CliUsageError(
      "--base-url must not contain query parameters or fragments"
    );
  }
  if (parsed.pathname !== "" && parsed.pathname !== "/") {
    throw new CliUsageError(
      `--base-url must be an origin without a path prefix (got pathname "${parsed.pathname}")`
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  const isCanonicalProd =
    parsed.protocol === "https:" &&
    hostname === "api.dos.ai" &&
    parsed.port === "";

  if (isCanonicalProd) {
    return "https://api.dos.ai";
  }

  if (
    allowLoopbackForTest &&
    isLoopbackHostname(hostname) &&
    (parsed.protocol === "http:" || parsed.protocol === "https:")
  ) {
    return parsed.origin;
  }

  throw new CliUsageError(
    `Refusing untrusted --base-url "${parsed.origin}": only https://api.dos.ai is allowed${allowLoopbackForTest ? " (or loopback http/https with --allow-loopback-for-test)" : ""}`
  );
}

export function validateTimeoutMs(rawTimeout) {
  if (rawTimeout === undefined || rawTimeout === null || rawTimeout === "") {
    return DEFAULT_TIMEOUT_MS;
  }
  const num = Number(rawTimeout);
  if (
    !Number.isInteger(num) ||
    num < MIN_TIMEOUT_MS ||
    num > MAX_TIMEOUT_MS
  ) {
    throw new CliUsageError(
      `--timeout-ms must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`
    );
  }
  return num;
}

export function extractChangelogSection(
  changelogText,
  rawTagOrVersion,
  options = {}
) {
  const { maxChars = MAX_CHANGELOG_CHARS } = options;
  if (typeof changelogText !== "string") {
    throw new Error("CHANGELOG content must be a string");
  }
  const { tag, version } = validateReleaseTag(rawTagOrVersion);
  const lines = changelogText.split(/\r?\n/);
  const headingRe = new RegExp(
    `^##\\s+\\[${escapeRegExp(version)}\\](?:\\s+-\\s+(\\d{4}-\\d{2}-\\d{2}))?\\s*$`
  );

  let startIdx = -1;
  let releaseDate = null;
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(headingRe);
    if (match) {
      startIdx = i;
      releaseDate = match[1] ?? null;
      break;
    }
  }

  if (startIdx === -1) {
    throw new Error(
      `Could not find section "## [${version}]" in CHANGELOG`
    );
  }

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^##\s+\[/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  const rawBody = lines
    .slice(startIdx + 1, endIdx)
    .join("\n")
    .trim();

  if (rawBody.length === 0) {
    throw new Error(
      `Section "## [${version}]" in CHANGELOG is empty`
    );
  }

  let body = rawBody;
  let truncated = false;
  if (body.length > maxChars) {
    const releaseUrl = `${LINKS.githubReleaseBase}/${tag}`;
    const suffix = `\n\n... (rút gọn do vượt giới hạn độ dài; xem đầy đủ tại ${releaseUrl})`;
    const budget = Math.max(120, maxChars - suffix.length);
    let cut = body.slice(0, budget);
    const lastNewline = cut.lastIndexOf("\n");
    if (lastNewline > Math.floor(budget * 0.6)) {
      cut = cut.slice(0, lastNewline);
    } else {
      const lastSpace = cut.lastIndexOf(" ");
      if (lastSpace > Math.floor(budget * 0.75)) {
        cut = cut.slice(0, lastSpace);
      }
    }
    body = `${cut.trimEnd()}${suffix}`;
    truncated = true;
  }

  return {
    tag,
    version,
    releaseDate,
    body,
    truncated,
  };
}

export function buildAnnouncementPrompt({
  tag,
  version,
  releaseDate,
  changelogBody,
  mode,
}) {
  const validatedMode = validateMode(mode);
  const releaseUrl = `${LINKS.githubReleaseBase}/${tag}`;
  const dateLine = releaseDate ? ` (${releaseDate})` : "";

  const modeInstruction =
    validatedMode === "auto"
      ? [
          "CHẾ ĐỘ THỰC THI: AUTO-PUBLISH (ĐĂNG TRỰC TIẾP)",
          "- Hãy soạn thông báo phát hành hoàn chỉnh bằng tiếng Việt dễ hiểu, hấp dẫn, phù hợp cho cả lập trình viên lẫn người dùng pháp lý/doanh nghiệp Việt Nam.",
          "- Sau khi soạn xong, hãy ĐĂNG TRỰC TIẾP thông báo này tới TẤT CẢ các kênh truyền thông đã được tích hợp trên Luat agent này trên DOS Claw.",
          "- Trả về tóm tắt ngắn gọn các kênh đã đăng thành công (hoặc lỗi nếu có).",
        ].join("\n")
      : [
          "CHẾ ĐỘ THỰC THI: DRAFT (GỬI BẢN NHÁP DUYỆT 1 CHẠM)",
          "- Hãy soạn bản nháp thông báo phát hành bằng tiếng Việt dễ hiểu, hấp dẫn, phù hợp cho cả lập trình viên lẫn người dùng pháp lý/doanh nghiệp Việt Nam.",
          "- KHÔNG đăng công khai ra các kênh truyền thông ngay lúc này.",
          "- Chỉ gửi bản nháp cho chủ sở hữu (owner) để duyệt 1 chạm (1-tap approval) trước khi đăng công khai.",
        ].join("\n");

  return [
    `Phát hành mới của DOS/Luat: ${tag}${dateLine} (phiên bản ${version}).`,
    "",
    modeInstruction,
    "",
    "Yêu cầu nội dung bắt buộc:",
    "- Viết bằng tiếng Việt tự nhiên, rõ ràng, tránh thuật ngữ nội bộ khó hiểu; nêu bật giá trị thực tế cho lập trình viên, đội pháp chế và doanh nghiệp Việt Nam.",
    "- Chỉ nêu đúng các tính năng và thay đổi có trong CHANGELOG bên dưới; tuyệt đối không tự bịa thêm tính năng chưa phát hành.",
    "- Bắt buộc đính kèm đầy đủ 5 liên kết chính thức sau:",
    `  1. GitHub Release (${tag}): ${releaseUrl}`,
    `  2. npm (@dos.ai/law): ${LINKS.npm}`,
    `  3. PyPI (dos-law): ${LINKS.pypi}`,
    `  4. Docs Portal: ${LINKS.docsPortal}`,
    `  5. GitBook: ${LINKS.gitBook}`,
    "",
    `=== CHANGELOG (${version}) ===`,
    changelogBody,
  ].join("\n");
}

export function buildSessionRequest({ baseUrl, agentId }) {
  return {
    method: "POST",
    url: `${baseUrl}/v1/agent/${agentId}/sessions`,
    body: {
      user: SESSION_USER,
    },
  };
}

export function buildMessageRequest({
  baseUrl,
  agentId,
  sessionId,
  idempotencyKey,
  prompt,
}) {
  return {
    method: "POST",
    url: `${baseUrl}/v1/agent/${agentId}/sessions/${encodeURIComponent(sessionId)}/messages`,
    idempotencyKey,
    body: {
      type: "user.message",
      content: [{ type: "text", text: prompt }],
      stream: false,
    },
  };
}

export async function readBoundedResponseText(
  response,
  maxBytes,
  { truncateOnLimit = false } = {}
) {
  const contentLengthRaw = response.headers?.get?.("content-length");
  if (contentLengthRaw !== null && contentLengthRaw !== undefined) {
    const declared = Number(contentLengthRaw);
    if (Number.isFinite(declared) && declared > maxBytes && !truncateOnLimit) {
      try {
        await response.body?.cancel?.();
      } catch {
        // Ignore stream cancellation errors.
      }
      throw new Error(
        `Response body exceeds maximum allowed size of ${maxBytes} bytes`
      );
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    const byteLength = Buffer.byteLength(text, "utf8");
    if (byteLength > maxBytes) {
      if (truncateOnLimit) {
        return Buffer.from(text, "utf8").subarray(0, maxBytes).toString("utf8");
      }
      throw new Error(
        `Response body exceeds maximum allowed size of ${maxBytes} bytes`
      );
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const chunk =
        value instanceof Uint8Array ? value : Buffer.from(value);
      if (totalBytes + chunk.byteLength > maxBytes) {
        if (truncateOnLimit) {
          const remaining = Math.max(0, maxBytes - totalBytes);
          if (remaining > 0) {
            chunks.push(chunk.subarray(0, remaining));
          }
          await reader.cancel();
          break;
        }
        await reader.cancel();
        throw new Error(
          `Response body exceeds maximum allowed size of ${maxBytes} bytes`
        );
      }
      chunks.push(chunk);
      totalBytes += chunk.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore if already released.
    }
  }

  return Buffer.concat(chunks).toString("utf8");
}

function buildAuthHeaders(apiKey, extraHeaders = {}) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    ...extraHeaders,
  };
}

export async function announceRelease(options) {
  const {
    tag: rawTag,
    changelogPath = DEFAULT_CHANGELOG_PATH,
    mode: rawMode = DEFAULT_MODE,
    idempotencyKey: rawIdempotencyKey,
    dryRun = false,
    ifConfigured = false,
    baseUrl: rawBaseUrl = DEFAULT_BASE_URL,
    allowLoopbackForTest = false,
    timeoutMs: rawTimeoutMs = DEFAULT_TIMEOUT_MS,
    agentId: rawAgentId,
    apiKey: rawApiKey,
    cwd = process.cwd(),
    fetchImpl = globalThis.fetch,
  } = options ?? {};

  const mode = validateMode(rawMode);
  const { tag, version, idempotencyKey: defaultIdempotencyKey } =
    validateReleaseTag(rawTag, mode);
  const idempotencyKey =
    rawIdempotencyKey !== undefined && rawIdempotencyKey !== null
      ? validateIdempotencyKey(rawIdempotencyKey)
      : defaultIdempotencyKey;
  const baseUrl = validateBaseUrl(rawBaseUrl, { allowLoopbackForTest });
  const timeoutMs = validateTimeoutMs(rawTimeoutMs);

  const hasAgentId =
    typeof rawAgentId === "string" && rawAgentId.trim().length > 0;
  const hasApiKey =
    typeof rawApiKey === "string" && rawApiKey.trim().length > 0;

  const activeSecrets = [];
  if (hasApiKey) {
    activeSecrets.push(rawApiKey.trim());
  }

  if (!dryRun && (!hasAgentId || !hasApiKey)) {
    const missing = [];
    if (!hasAgentId) missing.push("DOSCLAW_LUAT_AGENT_ID");
    if (!hasApiKey) missing.push("DOSCLAW_LUAT_API_KEY");
    if (ifConfigured) {
      return {
        status: "skipped",
        reason: `Missing required configuration: ${missing.join(", ")}`,
        tag,
        mode,
        baseUrl,
      };
    }
    throw new Error(
      `Missing required configuration: ${missing.join(", ")}`
    );
  }

  const agentId = hasAgentId
    ? validateAgentId(rawAgentId)
    : DRY_RUN_PLACEHOLDER_AGENT_ID;
  const apiKey = hasApiKey ? validateApiKey(rawApiKey) : null;

  const resolvedChangelogPath = resolve(cwd, changelogPath);
  const changelogText = readFileSync(resolvedChangelogPath, "utf8");
  const section = extractChangelogSection(changelogText, tag);
  const prompt = buildAnnouncementPrompt({
    tag: section.tag,
    version: section.version,
    releaseDate: section.releaseDate,
    changelogBody: section.body,
    mode,
  });

  const sessionReq = buildSessionRequest({ baseUrl, agentId });
  const dryRunMessageReq = buildMessageRequest({
    baseUrl,
    agentId,
    sessionId: "ses_[REDACTED]",
    idempotencyKey,
    prompt,
  });

  if (dryRun) {
    return {
      status: "dry-run",
      tag: section.tag,
      version: section.version,
      releaseDate: section.releaseDate,
      mode,
      baseUrl,
      idempotencyKey,
      credentialsConfigured: hasAgentId && hasApiKey,
      changelogTruncated: section.truncated,
      requests: {
        createSession: {
          method: sessionReq.method,
          url: sessionReq.url,
          headers: {
            Authorization: "Bearer dos_ag_[REDACTED]",
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: sessionReq.body,
        },
        sendMessage: {
          method: dryRunMessageReq.method,
          url: `${baseUrl}/v1/agent/${agentId}/sessions/ses_[REDACTED]/messages`,
          headers: {
            Authorization: "Bearer dos_ag_[REDACTED]",
            "Content-Type": "application/json",
            Accept: "application/json",
            "Idempotency-Key": dryRunMessageReq.idempotencyKey,
          },
          body: dryRunMessageReq.body,
        },
      },
    };
  }

  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch API is not available (Node.js >= 20 required)");
  }

  // Step 1: Create Session (fast control call, capped at 60s when timeoutMs is larger)
  const sessionTimeoutMs = Math.min(timeoutMs, 60_000);
  let sessionRes;
  try {
    sessionRes = await fetchImpl(sessionReq.url, {
      method: sessionReq.method,
      headers: buildAuthHeaders(apiKey),
      body: JSON.stringify(sessionReq.body),
      redirect: "error",
      signal: AbortSignal.timeout(sessionTimeoutMs),
    });
  } catch (err) {
    const reason = redactSecrets(err?.message ?? String(err), activeSecrets);
    throw new Error(`DOS Claw create-session request failed: ${reason}`);
  }

  if (!sessionRes.ok) {
    const errBody = await readBoundedResponseText(
      sessionRes,
      MAX_ERROR_READ_BYTES,
      { truncateOnLimit: true }
    ).catch(() => "");
    const snippet = summarizeErrorSnippet(errBody, activeSecrets);
    throw new Error(
      `DOS Claw create-session failed with HTTP ${sessionRes.status}${snippet ? `: ${snippet}` : ""}`
    );
  }

  let sessionRawText;
  try {
    sessionRawText = await readBoundedResponseText(
      sessionRes,
      MAX_RESPONSE_BYTES
    );
  } catch (err) {
    const reason = redactSecrets(err?.message ?? String(err), activeSecrets);
    throw new Error(`DOS Claw create-session response read failed: ${reason}`);
  }
  let sessionData;
  try {
    sessionData = JSON.parse(sessionRawText);
  } catch {
    throw new Error("DOS Claw create-session returned invalid JSON");
  }

  const sessionId = sessionData?.id;
  if (typeof sessionId !== "string" || !STRICT_SESSION_ID_RE.test(sessionId)) {
    throw new Error(
      "DOS Claw create-session response missing valid session id (expected ses_*)"
    );
  }
  activeSecrets.push(sessionId);

  if (
    sessionData?.agent_id !== undefined &&
    sessionData.agent_id !== agentId
  ) {
    throw new Error(
      "DOS Claw create-session response agent_id mismatch"
    );
  }

  // Step 2: Send synchronous message turn
  const messageReq = buildMessageRequest({
    baseUrl,
    agentId,
    sessionId,
    idempotencyKey,
    prompt,
  });

  let messageRes;
  try {
    messageRes = await fetchImpl(messageReq.url, {
      method: messageReq.method,
      headers: buildAuthHeaders(apiKey, {
        "Idempotency-Key": messageReq.idempotencyKey,
      }),
      body: JSON.stringify(messageReq.body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = redactSecrets(err?.message ?? String(err), activeSecrets);
    throw new Error(`DOS Claw send-message request failed: ${reason}`);
  }

  if (!messageRes.ok) {
    const errBody = await readBoundedResponseText(
      messageRes,
      MAX_ERROR_READ_BYTES,
      { truncateOnLimit: true }
    ).catch(() => "");
    const snippet = summarizeErrorSnippet(errBody, activeSecrets);
    throw new Error(
      `DOS Claw send-message failed with HTTP ${messageRes.status}${snippet ? `: ${snippet}` : ""}`
    );
  }

  let messageRawText;
  try {
    messageRawText = await readBoundedResponseText(
      messageRes,
      MAX_RESPONSE_BYTES
    );
  } catch (err) {
    const reason = redactSecrets(err?.message ?? String(err), activeSecrets);
    throw new Error(`DOS Claw send-message response read failed: ${reason}`);
  }
  let responseType = null;
  try {
    const parsedMsg = JSON.parse(messageRawText);
    if (typeof parsedMsg?.type === "string") {
      responseType = redactSecrets(parsedMsg.type, activeSecrets);
    }
  } catch {
    // Non-JSON 2xx response is accepted after bounded read.
  }

  return {
    status: "announced",
    tag: section.tag,
    version: section.version,
    releaseDate: section.releaseDate,
    mode,
    baseUrl,
    idempotencyKey,
    sessionStatus: sessionRes.status,
    messageStatus: messageRes.status,
    responseType,
    changelogTruncated: section.truncated,
  };
}

export function parseArgs(argv, env = process.env) {
  const envIdempotencyKey =
    typeof env.DOSCLAW_IDEMPOTENCY_KEY === "string" &&
    env.DOSCLAW_IDEMPOTENCY_KEY.trim().length > 0
      ? env.DOSCLAW_IDEMPOTENCY_KEY.trim()
      : undefined;

  const args = {
    tag: env.RELEASE_TAG ?? "",
    changelogPath: DEFAULT_CHANGELOG_PATH,
    mode: env.DOSCLAW_ANNOUNCE_MODE || DEFAULT_MODE,
    idempotencyKey: envIdempotencyKey,
    dryRun: false,
    ifConfigured: false,
    baseUrl: DEFAULT_BASE_URL,
    allowLoopbackForTest: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextValue = () => {
      if (i + 1 >= argv.length) {
        throw new CliUsageError(`Missing value for flag ${arg}`);
      }
      i += 1;
      return argv[i];
    };

    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--tag") {
      args.tag = nextValue();
    } else if (arg.startsWith("--tag=")) {
      args.tag = arg.slice("--tag=".length);
    } else if (arg === "--changelog") {
      args.changelogPath = nextValue();
    } else if (arg.startsWith("--changelog=")) {
      args.changelogPath = arg.slice("--changelog=".length);
    } else if (arg === "--mode") {
      args.mode = nextValue();
    } else if (arg.startsWith("--mode=")) {
      args.mode = arg.slice("--mode=".length);
    } else if (arg === "--idempotency-key") {
      args.idempotencyKey = nextValue();
    } else if (arg.startsWith("--idempotency-key=")) {
      args.idempotencyKey = arg.slice("--idempotency-key=".length);
    } else if (arg === "--base-url") {
      args.baseUrl = nextValue();
    } else if (arg.startsWith("--base-url=")) {
      args.baseUrl = arg.slice("--base-url=".length);
    } else if (arg === "--timeout-ms") {
      args.timeoutMs = nextValue();
    } else if (arg.startsWith("--timeout-ms=")) {
      args.timeoutMs = arg.slice("--timeout-ms=".length);
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--if-configured") {
      args.ifConfigured = true;
    } else if (arg === "--github-alerts") {
      // Failure-only flag: runCli reads it from argv so parse errors alert too.
    } else if (arg === "--allow-loopback-for-test") {
      args.allowLoopbackForTest = true;
    } else {
      throw new CliUsageError(`Unknown argument: ${redactSecrets(arg)}`);
    }
  }

  return args;
}

export function getUsageText() {
  return [
    "Usage: node scripts/announce-dosclaw-release.mjs [options]",
    "",
    "Announces a DOS/Luat GitHub release to the Luat agent via DOS Claw Direct Agent Chat API.",
    "",
    "Options:",
    "  --tag <vX.Y.Z>              Release tag (defaults to RELEASE_TAG env)",
    "  --changelog <path>          Path to CHANGELOG.md (default: CHANGELOG.md)",
    "  --mode <auto|draft>         Announcement mode (default: DOSCLAW_ANNOUNCE_MODE or auto)",
    "  --idempotency-key <key>     Override Idempotency-Key header (default: dos-luat-release-<tag> or dos-luat-release-draft-<tag>)",
    "  --dry-run                   Print redacted request payload; make zero HTTP calls",
    "  --if-configured             Exit 0 with notice if DOSCLAW_LUAT_* credentials are unset",
    "  --github-alerts             On failure, emit a GitHub Actions ::error:: annotation and job summary",
    "  --base-url <url>            API base URL (default: https://api.dos.ai)",
    "  --allow-loopback-for-test   Allow http/https loopback --base-url for unit tests only",
    "  --timeout-ms <ms>           Per-request timeout in ms (default: 300000)",
    "  -h, --help                  Show this help message",
    "",
    "Environment:",
    "  DOSCLAW_LUAT_AGENT_ID       Strict 36-char lowercase UUID of the Luat agent",
    "  DOSCLAW_LUAT_API_KEY        Per-agent Bearer API key starting with dos_ag_",
    "  DOSCLAW_ANNOUNCE_MODE       Default mode (auto or draft)",
    "  DOSCLAW_IDEMPOTENCY_KEY     Optional override for Idempotency-Key header",
    "  RELEASE_TAG                 Default release tag (e.g. v0.56.0)",
  ].join("\n");
}

function escapeAnnotationData(text) {
  return text
    .replaceAll("%", "%25")
    .replaceAll("\r", "%0D")
    .replaceAll("\n", "%0A");
}

/**
 * Surfaces a failed announcement on the GitHub Actions run page. `message` must
 * already be redacted. Never throws: an alerting problem must not hide the
 * original error or change the exit code.
 */
function reportGithubFailure({ message, tag, summaryPath, stdout, stderr }) {
  // The tag is unvalidated here (validation may be what failed).
  const safeTag = STRICT_TAG_RE.test(String(tag ?? "").trim())
    ? String(tag).trim()
    : "unknown tag";
  stdout.write(
    `::error title=DOS Claw release announcement failed::${escapeAnnotationData(
      `${safeTag}: ${message}`
    )}\n`
  );
  if (!summaryPath) return;
  try {
    // Indented code block: message content cannot close it or render as Markdown.
    const indented = message.replace(/^/gm, "    ");
    appendFileSync(
      summaryPath,
      [
        `### DOS Claw release announcement failed: ${safeTag}`,
        "",
        indented,
        "",
        "Some channels may already have received this announcement. Check every channel before re-sending: each run opens a new session, so `Idempotency-Key` does not prevent duplicate posts across runs.",
        "",
      ].join("\n")
    );
  } catch (err) {
    stderr.write(
      `Warning: could not write job summary (${err?.code ?? "unknown error"})\n`
    );
  }
}

export async function runCli(
  argv = process.argv.slice(2),
  {
    env = process.env,
    cwd = process.cwd(),
    stdout = process.stdout,
    stderr = process.stderr,
    fetchImpl = globalThis.fetch,
  } = {}
) {
  const activeSecrets = [env?.DOSCLAW_LUAT_API_KEY].filter(Boolean);
  try {
    const parsed = parseArgs(argv, env);
    if (parsed.help) {
      stdout.write(`${getUsageText()}\n`);
      return 0;
    }

    const result = await announceRelease({
      tag: parsed.tag,
      changelogPath: parsed.changelogPath,
      mode: parsed.mode,
      idempotencyKey: parsed.idempotencyKey,
      dryRun: parsed.dryRun,
      ifConfigured: parsed.ifConfigured,
      baseUrl: parsed.baseUrl,
      allowLoopbackForTest: parsed.allowLoopbackForTest,
      timeoutMs: parsed.timeoutMs,
      agentId: env.DOSCLAW_LUAT_AGENT_ID,
      apiKey: env.DOSCLAW_LUAT_API_KEY,
      cwd,
      fetchImpl,
    });

    const sanitizedJson = redactSecrets(
      JSON.stringify(result, null, 2),
      activeSecrets
    );
    stdout.write(`${sanitizedJson}\n`);
    return 0;
  } catch (err) {
    const message = redactSecrets(
      err?.message ?? String(err),
      activeSecrets
    );
    stderr.write(`Error: ${message}\n`);
    if (argv.includes("--github-alerts")) {
      reportGithubFailure({
        message,
        tag: env?.RELEASE_TAG,
        summaryPath: env?.GITHUB_STEP_SUMMARY,
        stdout,
        stderr,
      });
    }
    return typeof err?.exitCode === "number" ? err.exitCode : 1;
  }
}

const isMain =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const code = await runCli(process.argv.slice(2));
  process.exit(code);
}
