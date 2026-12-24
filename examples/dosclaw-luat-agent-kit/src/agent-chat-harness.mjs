/**
 * DOS Claw Direct Agent Chat API (`POST /v1/agent/:id/sessions` + `messages`)
 * client, offline loopback mock server, and blueprint kit validator for
 * `examples/dosclaw-luat-agent-kit`.
 *
 * Strictly aligned with `scripts/announce-dosclaw-release.mjs` and `mcp/configs/dosclaw.json`.
 * Zero external dependencies — Node.js 20+ built-ins only.
 *
 * @license Apache-2.0
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  SUPPORTED_CHANNELS,
  formatLegalBriefForChannel,
  formatMultiChannelBroadcast,
  validateChannelName,
} from "./channels.mjs";
import {
  CANONICAL_22_MCP_TOOLS,
  OFFLINE_LEGAL_FIXTURES,
  evaluateProcedureDriftGate,
} from "./mcp-guardrails.mjs";
import {
  BILINGUAL_DISCLAIMER,
  CANONICAL_MCP_ENDPOINT,
  CANONICAL_MCP_PROTOCOL_VERSION,
  DEFAULT_AGENT_API_ORIGIN,
  DEFAULT_MODE,
  DEFAULT_SESSION_USER,
  DEFAULT_TIMEOUT_MS,
  DRY_RUN_PLACEHOLDER_AGENT_ID,
  DVCQG_ORIGIN_PREFIX,
  KIT_VERSION,
  MAX_ERROR_READ_BYTES,
  MAX_RESPONSE_BYTES,
  OFFICIAL_RELEASE_LINKS,
  KitValidationError,
  readBoundedResponseText,
  redactSecrets,
  redactValueDeep,
  summarizeErrorSnippet,
  validateAgentApiKey,
  validateAgentId,
  validateBaseUrl,
  validateIdempotencyKey,
  validateMcpEndpointUrl,
  validateMode,
  validateReleaseTag,
  validateSessionId,
  validateSessionUser,
  validateTimeoutMs,
} from "./security.mjs";

const KIT_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const RETIRED_HOST_LABEL = ["law", "dos", "ai"].join(".");
const RETIRED_HOST_RE = new RegExp(`\\b${RETIRED_HOST_LABEL.replaceAll(".", "\\.")}\\b`, "i");
const HARDCODED_REAL_KEY_RE =
  /\b(?:dos_sk|dos_ag)_(?!\[REDACTED\])(?!REPLACE_ME)(?!demo)(?!sample)(?!test)[A-Za-z0-9._-]{16,}/;
const OBSOLETE_TTHC_CODE_RE = new RegExp(
  [
    ["1", "007410"],
    ["1", "004567"],
    ["1", "004912"],
  ]
    .map((parts) => `\\b${parts.join("\\.")}\\b`)
    .join("|")
);

export const SAMPLE_RELEASE_CHANGELOG = [
  "### Added",
  "- Interactive Bitemporal Point-in-Time Legal Timeline Visualizer (`#bitemporal-timeline-inspector`) for Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`.",
  "- Zero-dependency DOS Claw / OpenClaw Legal Assistant & Multi-Channel Release Broadcaster Blueprint (`examples/dosclaw-luat-agent-kit/`).",
  "- Strict 22-MCP tool guardrails aligned with `https://api.dos.ai/mcp/law` and `https://dichvucong.gov.vn/` provenance checks.",
].join("\n");

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const STRUCTURED_HEADING_RE =
  /^##\s+(?:\[[^\]]+\]|v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\s+-\s+\d{4}-\d{2}-\d{2})?\s*$/;

/**
 * If `changelogText` contains structured version headings (`## [x.y.z]`, `## x.y.z`, `## vX.Y.Z`),
 * extracts strictly the section matching `rawTagOrVersion` (and fails closed if absent or empty).
 * Otherwise treats the text as standalone release notes for `rawTagOrVersion`.
 */
export function extractChangelogSectionIfStructured(changelogText, rawTagOrVersion) {
  if (typeof changelogText !== "string" || changelogText.trim().length === 0) {
    throw new KitValidationError("CHANGELOG content must be a non-empty string");
  }
  const { tag, version } = validateReleaseTag(rawTagOrVersion);
  const lines = changelogText.split(/\r?\n/);
  const hasStructuredHeadings = lines.some((line) => STRUCTURED_HEADING_RE.test(line));
  if (!hasStructuredHeadings) {
    return { tag, version, releaseDate: null, body: changelogText.trim(), structured: false };
  }

  const escapedVersion = escapeRegExp(version);
  const headingRe = new RegExp(
    `^##\\s+(?:\\[v?${escapedVersion}\\]|v?${escapedVersion})(?:\\s+-\\s+(\\d{4}-\\d{2}-\\d{2}))?\\s*$`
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
    throw new KitValidationError(
      `Could not find section for version "${version}" in structured CHANGELOG`
    );
  }
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (STRUCTURED_HEADING_RE.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  const body = lines
    .slice(startIdx + 1, endIdx)
    .join("\n")
    .trim();
  if (body.length === 0) {
    throw new KitValidationError(`Section for version "${version}" in CHANGELOG is empty`);
  }
  return { tag, version, releaseDate, body, structured: true };
}

export function buildReleaseAnnouncementPrompt({
  tag: rawTag,
  releaseDate = null,
  changelogBody = SAMPLE_RELEASE_CHANGELOG,
  mode = DEFAULT_MODE,
  channels = SUPPORTED_CHANNELS,
}) {
  const { tag, version } = validateReleaseTag(rawTag);
  const validatedMode = validateMode(mode);
  const selectedSet = new Set(
    (Array.isArray(channels) && channels.length > 0 ? channels : SUPPORTED_CHANNELS).map((ch) =>
      validateChannelName(ch)
    )
  );
  const normalizedChannels = SUPPORTED_CHANNELS.filter((ch) => selectedSet.has(ch));
  const channelCsv = normalizedChannels.join(", ");
  const releaseUrl = `${OFFICIAL_RELEASE_LINKS.githubReleaseBase}/${tag}`;
  const dateLine = releaseDate ? ` (${releaseDate})` : "";

  const modeInstruction =
    validatedMode === "auto"
      ? [
          "CHẾ ĐỘ THỰC THI: AUTO-PUBLISH (ĐĂNG TRỰC TIẾP)",
          `KÊNH MỤC TIÊU: ${channelCsv}`,
          "- Hãy soạn thông báo phát hành hoàn chỉnh bằng tiếng Việt dễ hiểu, hấp dẫn, phù hợp cho cả lập trình viên lẫn người dùng pháp lý/doanh nghiệp Việt Nam.",
          `- Sau khi soạn xong, hãy ĐĂNG TRỰC TIẾP thông báo này CHỈ tới các kênh được chỉ định sau: ${channelCsv}. Không đăng lên kênh ngoài danh sách này.`,
          "- Trả về tóm tắt ngắn gọn các kênh đã đăng thành công (hoặc lỗi nếu có).",
        ].join("\n")
      : [
          "CHẾ ĐỘ THỰC THI: DRAFT (GỬI BẢN NHÁP DUYỆT 1 CHẠM)",
          `KÊNH MỤC TIÊU: ${channelCsv}`,
          "- Hãy soạn bản nháp thông báo phát hành bằng tiếng Việt dễ hiểu, hấp dẫn, phù hợp cho cả lập trình viên lẫn người dùng pháp lý/doanh nghiệp Việt Nam.",
          "- KHÔNG đăng công khai ra các kênh truyền thông ngay lúc này.",
          `- Chỉ gửi bản nháp cho các kênh (${channelCsv}) tới chủ sở hữu (owner) để duyệt 1 chạm (1-tap approval) trước khi đăng công khai.`,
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
    `  2. npm (@dos.ai/law): ${OFFICIAL_RELEASE_LINKS.npm}`,
    `  3. PyPI (dos-law): ${OFFICIAL_RELEASE_LINKS.pypi}`,
    `  4. Docs Portal: ${OFFICIAL_RELEASE_LINKS.docsPortal}`,
    `  5. GitBook: ${OFFICIAL_RELEASE_LINKS.gitBook}`,
    "",
    `=== CHANGELOG (${version}) ===`,
    String(changelogBody ?? "").trim(),
  ].join("\n");
}

export function buildSessionRequest({
  baseUrl = DEFAULT_AGENT_API_ORIGIN,
  agentId,
  user = DEFAULT_SESSION_USER,
}) {
  return {
    method: "POST",
    url: `${baseUrl}/v1/agent/${agentId}/sessions`,
    body: {
      user: validateSessionUser(user),
    },
  };
}

export function buildMessageRequest({
  baseUrl = DEFAULT_AGENT_API_ORIGIN,
  agentId,
  sessionId,
  idempotencyKey,
  prompt,
}) {
  return {
    method: "POST",
    url: `${baseUrl}/v1/agent/${agentId}/sessions/${encodeURIComponent(sessionId)}/messages`,
    idempotencyKey: validateIdempotencyKey(idempotencyKey),
    body: {
      type: "user.message",
      content: [{ type: "text", text: String(prompt ?? "") }],
      stream: false,
    },
  };
}

function buildAuthHeaders(apiKey, extraHeaders = {}) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    ...extraHeaders,
  };
}

/**
 * Sends a synchronous prompt to a DOS Claw agent via the Direct Agent Chat API:
 * 1. `POST /v1/agent/:id/sessions`
 * 2. `POST /v1/agent/:id/sessions/:sessionId/messages` (`stream: false`, `Idempotency-Key`)
 *
 * Enforces strict origin pinning (`https://api.dos.ai`), UUID & `dos_ag_*` validation,
 * fail-closed redirect blocking, bounded response reads, and full secret redaction.
 */
export async function sendDirectAgentMessage(options) {
  const {
    prompt,
    idempotencyKey: rawIdempotencyKey,
    user = DEFAULT_SESSION_USER,
    dryRun = false,
    baseUrl: rawBaseUrl = DEFAULT_AGENT_API_ORIGIN,
    allowLoopbackForTest = false,
    timeoutMs: rawTimeoutMs = DEFAULT_TIMEOUT_MS,
    agentId: rawAgentId,
    apiKey: rawApiKey,
    fetchImpl = globalThis.fetch,
  } = options ?? {};

  if (typeof prompt !== "string" || prompt.trim().length === 0) {
    throw new Error("prompt must be a non-empty string");
  }

  const baseUrl = validateBaseUrl(rawBaseUrl, { allowLoopbackForTest });
  const timeoutMs = validateTimeoutMs(rawTimeoutMs);
  const idempotencyKey = validateIdempotencyKey(rawIdempotencyKey);
  const sessionUser = validateSessionUser(user);

  const hasAgentId = typeof rawAgentId === "string" && rawAgentId.trim().length > 0;
  const hasApiKey = typeof rawApiKey === "string" && rawApiKey.trim().length > 0;

  const activeSecrets = [];
  if (hasApiKey) activeSecrets.push(rawApiKey.trim());

  if (!dryRun && (!hasAgentId || !hasApiKey)) {
    const missing = [];
    if (!hasAgentId) missing.push("DOSCLAW_LUAT_AGENT_ID");
    if (!hasApiKey) missing.push("DOSCLAW_LUAT_API_KEY");
    throw new Error(`Missing required configuration: ${missing.join(", ")}`);
  }

  const agentId = hasAgentId
    ? validateAgentId(rawAgentId)
    : DRY_RUN_PLACEHOLDER_AGENT_ID;
  const apiKey = hasApiKey ? validateAgentApiKey(rawApiKey) : null;

  const sessionReq = buildSessionRequest({ baseUrl, agentId, user: sessionUser });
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
      baseUrl,
      idempotencyKey,
      credentialsConfigured: hasAgentId && hasApiKey,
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

  // Step 1: Create session
  let sessionRes;
  try {
    sessionRes = await fetchImpl(sessionReq.url, {
      method: sessionReq.method,
      headers: buildAuthHeaders(apiKey),
      body: JSON.stringify(sessionReq.body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = redactSecrets(err?.message ?? String(err), activeSecrets);
    throw new Error(`DOS Claw create-session request failed: ${reason}`);
  }

  if (sessionRes.status >= 300 && sessionRes.status < 400) {
    throw new Error(`DOS Claw create-session rejected unexpected redirect (HTTP ${sessionRes.status})`);
  }

  if (!sessionRes.ok) {
    const errBody = await readBoundedResponseText(sessionRes, MAX_ERROR_READ_BYTES, {
      truncateOnLimit: true,
    }).catch(() => "");
    const snippet = summarizeErrorSnippet(errBody, activeSecrets);
    throw new Error(
      `DOS Claw create-session failed with HTTP ${sessionRes.status}${snippet ? `: ${snippet}` : ""}`
    );
  }

  let sessionRawText;
  try {
    sessionRawText = await readBoundedResponseText(sessionRes, MAX_RESPONSE_BYTES);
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

  let sessionId;
  try {
    sessionId = validateSessionId(sessionData?.id);
  } catch {
    throw new Error("DOS Claw create-session response missing valid session id (expected ses_*)");
  }
  activeSecrets.push(sessionId);

  if (sessionData?.agent_id !== undefined && sessionData.agent_id !== agentId) {
    throw new Error("DOS Claw create-session response agent_id mismatch");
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

  if (messageRes.status >= 300 && messageRes.status < 400) {
    throw new Error(`DOS Claw send-message rejected unexpected redirect (HTTP ${messageRes.status})`);
  }

  if (!messageRes.ok) {
    const errBody = await readBoundedResponseText(messageRes, MAX_ERROR_READ_BYTES, {
      truncateOnLimit: true,
    }).catch(() => "");
    const snippet = summarizeErrorSnippet(errBody, activeSecrets);
    throw new Error(
      `DOS Claw send-message failed with HTTP ${messageRes.status}${snippet ? `: ${snippet}` : ""}`
    );
  }

  let messageRawText;
  try {
    messageRawText = await readBoundedResponseText(messageRes, MAX_RESPONSE_BYTES);
  } catch (err) {
    const reason = redactSecrets(err?.message ?? String(err), activeSecrets);
    throw new Error(`DOS Claw send-message response read failed: ${reason}`);
  }

  let parsedPayload = null;
  let responseType = null;
  try {
    const rawParsed = JSON.parse(messageRawText);
    parsedPayload = redactValueDeep(rawParsed, activeSecrets);
    if (typeof parsedPayload?.type === "string") {
      responseType = parsedPayload.type;
    }
  } catch {
    // Non-JSON 2xx response is accepted after bounded read.
  }

  return {
    status: "sent",
    baseUrl,
    idempotencyKey,
    sessionStatus: sessionRes.status,
    messageStatus: messageRes.status,
    responseType,
    assistantResponse: parsedPayload,
  };
}

function readNodeRequestBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        rejectBody(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", rejectBody);
  });
}

function writeJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * Creates a zero-dependency offline loopback mock server simulating the DOS Claw
 * Direct Agent Chat API (`POST /v1/agent/:id/sessions` + `POST /v1/agent/:id/sessions/:sessionId/messages`).
 */
export async function createMockDirectAgentChatServer(options = {}) {
  const {
    expectedAgentId,
    expectedApiKey,
    faultMode = null,
  } = options;

  validateAgentId(expectedAgentId);
  validateAgentApiKey(expectedApiKey);

  const sessions = new Map();
  const idempotencyCache = new Map();
  const recordedRequests = [];
  let sessionSeq = 1;
  let messageSeq = 1;

  const server = createServer(async (req, res) => {
    const method = req.method || "GET";
    const urlPath = (req.url || "/").split("?")[0];

    if (faultMode === "redirect") {
      res.writeHead(302, { Location: "https://evil.example/steal" });
      res.end();
      return;
    }

    const authHeader = req.headers.authorization || "";
    if (authHeader !== `Bearer ${expectedApiKey}`) {
      writeJson(res, 401, {
        error: "unauthorized",
        message: `Invalid credentials for ${authHeader}`,
      });
      return;
    }

    let rawBody = "";
    try {
      rawBody = await readNodeRequestBody(req);
    } catch (err) {
      writeJson(res, 413, { error: "payload_too_large", message: err.message });
      return;
    }

    let body = null;
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      writeJson(res, 400, { error: "invalid_json" });
      return;
    }

    // Route 1: POST /v1/agent/:id/sessions
    const sessionMatch = urlPath.match(/^\/v1\/agent\/([0-9a-f-]{36})\/sessions$/);
    if (method === "POST" && sessionMatch) {
      const agentId = sessionMatch[1];
      if (agentId !== expectedAgentId) {
        writeJson(res, 404, { error: "agent_not_found" });
        return;
      }
      if (faultMode === "oversized_session") {
        const big = JSON.stringify({ id: "ses_big", pad: "x".repeat(MAX_RESPONSE_BYTES + 1024) });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(big);
        return;
      }
      if (faultMode === "mismatched_agent_id") {
        writeJson(res, 201, {
          id: `ses_mock_${sessionSeq++}`,
          agent_id: "ffffffff-ffff-ffff-ffff-ffffffffffff",
          user: body.user || DEFAULT_SESSION_USER,
        });
        return;
      }

      const sessionId = `ses_mock_${String(sessionSeq++).padStart(4, "0")}`;
      const record = {
        id: sessionId,
        agent_id: agentId,
        user: typeof body.user === "string" ? body.user : DEFAULT_SESSION_USER,
        created_at: "2026-12-24T00:00:00Z",
      };
      sessions.set(sessionId, record);
      recordedRequests.push({ route: "create_session", method, path: urlPath, body });
      writeJson(res, 201, record);
      return;
    }

    // Route 2: POST /v1/agent/:id/sessions/:sessionId/messages
    const messageMatch = urlPath.match(
      /^\/v1\/agent\/([0-9a-f-]{36})\/sessions\/([^/]+)\/messages$/
    );
    if (method === "POST" && messageMatch) {
      const [, agentId, rawSessionId] = messageMatch;
      const sessionId = decodeURIComponent(rawSessionId);
      if (agentId !== expectedAgentId || !sessions.has(sessionId)) {
        writeJson(res, 404, { error: "session_not_found" });
        return;
      }

      const idempotencyKey = req.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || idempotencyKey.trim().length === 0) {
        writeJson(res, 400, { error: "missing_idempotency_key" });
        return;
      }

      if (body.type !== "user.message" || body.stream !== false || !Array.isArray(body.content)) {
        writeJson(res, 400, {
          error: "invalid_message_payload",
          message: "Expected type='user.message', stream=false, content=[{type:'text',text}]",
        });
        return;
      }

      if (faultMode === "message_500_with_secret") {
        writeJson(res, 500, {
          error: "upstream_error",
          detail: `Failed using ${expectedApiKey} on session ${sessionId} with {"signing_secret_once":"whsec_leaked_500_value","api_key":"opaque_500_key"}`,
        });
        return;
      }

      recordedRequests.push({
        route: "send_message",
        method,
        path: urlPath,
        idempotencyKey,
        body,
      });

      if (faultMode === "message_200_escaped_secret") {
        writeJson(res, 200, {
          id: `msg_mock_${String(messageSeq++).padStart(4, "0")}`,
          type: "assistant.message",
          workflow: "delivery_report",
          note: `Header was "Bearer ${expectedApiKey}" on session "${sessionId}"`,
          idempotent_replay: false,
        });
        return;
      }

      if (idempotencyCache.has(idempotencyKey)) {
        const cached = idempotencyCache.get(idempotencyKey);
        writeJson(res, 200, { ...cached, idempotent_replay: true });
        return;
      }

      const promptText = String(body.content?.[0]?.text ?? "");
      const isReleasePrompt = /CHẾ ĐỘ THỰC THI:\s*(AUTO-PUBLISH|DRAFT)/i.test(promptText);

      let responsePayload;
      if (isReleasePrompt) {
        const mode = /AUTO-PUBLISH/i.test(promptText) ? "auto" : "draft";
        const tagMatch = promptText.match(/DOS\/Luat:\s*(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
        const tag = tagMatch ? tagMatch[1] : `v${KIT_VERSION}`;
        const channelsMatch = promptText.match(/KÊNH MỤC TIÊU:\s*([a-z,\s]+)/i);
        const targetChannels = channelsMatch
          ? channelsMatch[1]
              .split(",")
              .map((c) => c.trim().toLowerCase())
              .filter((c) => SUPPORTED_CHANNELS.includes(c))
          : [...SUPPORTED_CHANNELS];
        const resolvedChannels =
          targetChannels.length > 0 ? Array.from(new Set(targetChannels)) : [...SUPPORTED_CHANNELS];
        const changelogSplit = promptText.split(/=== CHANGELOG[^\n]*===\n?/);
        const changelogBody = changelogSplit[1] || SAMPLE_RELEASE_CHANGELOG;
        const bundle = formatMultiChannelBroadcast({
          channels: resolvedChannels,
          tag,
          releaseDate: "2026-12-24",
          changelogBody,
          mode,
        });
        responsePayload = {
          id: `msg_mock_${String(messageSeq++).padStart(4, "0")}`,
          type: "assistant.message",
          workflow: "release_broadcast",
          mode,
          tag: bundle.tag,
          published_channels: mode === "auto" ? [...resolvedChannels] : [],
          draft_channels: mode === "draft" ? [...resolvedChannels] : [],
          channels: bundle.messages,
          idempotent_replay: false,
        };
      } else {
        // Legal assistant Q&A mode (#545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP parity)
        const driftGate = evaluateProcedureDriftGate(
          OFFLINE_LEGAL_FIXTURES.procedureEnterpriseDrifted
        );
        const telegramBrief = formatLegalBriefForChannel({
          channel: "telegram",
          asOfDate: "2026-12-24",
          summary:
            "Nghị định 01/2021/NĐ-CP đã hết hiệu lực từ 2025-07-01 và được thay thế bởi Nghị định 168/2025/NĐ-CP. TTHC 2.002043 cần HOLD_FOR_LEGAL_REVIEW và đối chiếu trực tiếp trên DVCQG.",
          citations: [
            "vn/nd/2021/01-nd-cp (expired -> replaced by vn/nd/2025/168-nd-cp effective 2025-07-01)",
            "TTHC 2.002043 (Đăng ký thành lập công ty cổ phần) — drift gate: HOLD_FOR_LEGAL_REVIEW",
          ],
          dvcqgSourceUrl: OFFLINE_LEGAL_FIXTURES.procedureEnterpriseDrifted.source_url,
        });
        responsePayload = {
          id: `msg_mock_${String(messageSeq++).padStart(4, "0")}`,
          type: "assistant.message",
          workflow: "legal_assistant",
          decision: driftGate.decision,
          sanitized_dvcqg_url: driftGate.sanitizedSourceUrl,
          disclaimer: BILINGUAL_DISCLAIMER,
          content: [{ type: "text", text: telegramBrief.text }],
          idempotent_replay: false,
        };
      }

      idempotencyCache.set(idempotencyKey, responsePayload);
      writeJson(res, 200, responsePayload);
      return;
    }

    writeJson(res, 404, { error: "not_found" });
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    recordedRequests,
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  };
}

/**
 * Runs a complete offline loopback end-to-end verification against an ephemeral
 * localhost mock Direct Agent Chat API server (zero external network traffic).
 */
export async function runOfflineLoopbackSelfTest() {
  const testAgentId = "550e8400-e29b-41d4-a716-446655440567";
  const testApiKey = "dos_ag_test_loopback_567";

  const mock = await createMockDirectAgentChatServer({
    expectedAgentId: testAgentId,
    expectedApiKey: testApiKey,
  });

  try {
    const draftPrompt = buildReleaseAnnouncementPrompt({
      tag: `v${KIT_VERSION}`,
      releaseDate: "2026-12-24",
      changelogBody: SAMPLE_RELEASE_CHANGELOG,
      mode: "draft",
    });

    const dryRunResult = await sendDirectAgentMessage({
      prompt: draftPrompt,
      idempotencyKey: `dos-luat-release-v${KIT_VERSION}-dry`,
      dryRun: true,
      agentId: testAgentId,
      apiKey: testApiKey,
    });

    const draftResult = await sendDirectAgentMessage({
      prompt: draftPrompt,
      idempotencyKey: `dos-luat-release-v${KIT_VERSION}-draft`,
      baseUrl: mock.baseUrl,
      allowLoopbackForTest: true,
      agentId: testAgentId,
      apiKey: testApiKey,
    });

    const replayResult = await sendDirectAgentMessage({
      prompt: draftPrompt,
      idempotencyKey: `dos-luat-release-v${KIT_VERSION}-draft`,
      baseUrl: mock.baseUrl,
      allowLoopbackForTest: true,
      agentId: testAgentId,
      apiKey: testApiKey,
    });

    const autoPrompt = buildReleaseAnnouncementPrompt({
      tag: `v${KIT_VERSION}`,
      releaseDate: "2026-12-24",
      changelogBody: SAMPLE_RELEASE_CHANGELOG,
      mode: "auto",
    });

    const autoResult = await sendDirectAgentMessage({
      prompt: autoPrompt,
      idempotencyKey: `dos-luat-release-v${KIT_VERSION}-auto`,
      baseUrl: mock.baseUrl,
      allowLoopbackForTest: true,
      agentId: testAgentId,
      apiKey: testApiKey,
    });

    const legalQaResult = await sendDirectAgentMessage({
      prompt:
        "Kiểm tra hiệu lực Nghị định 01/2021/NĐ-CP và TTHC 2.002043 tại ngày 2026-12-24.",
      idempotencyKey: "dos-luat-legal-qa-545-check",
      user: "legal-ops-qa",
      baseUrl: mock.baseUrl,
      allowLoopbackForTest: true,
      agentId: testAgentId,
      apiKey: testApiKey,
    });

    return {
      ok:
        dryRunResult.status === "dry-run" &&
        draftResult.assistantResponse?.mode === "draft" &&
        draftResult.assistantResponse?.published_channels?.length === 0 &&
        draftResult.assistantResponse?.draft_channels?.length === 4 &&
        replayResult.assistantResponse?.idempotent_replay === true &&
        autoResult.assistantResponse?.mode === "auto" &&
        autoResult.assistantResponse?.published_channels?.length === 4 &&
        legalQaResult.assistantResponse?.decision === "HOLD_FOR_LEGAL_REVIEW",
      checks: {
        dryRunStatus: dryRunResult.status,
        draftChannels: draftResult.assistantResponse?.draft_channels ?? [],
        idempotentReplay: replayResult.assistantResponse?.idempotent_replay === true,
        autoPublishedChannels: autoResult.assistantResponse?.published_channels ?? [],
        legalQaDecision: legalQaResult.assistantResponse?.decision ?? null,
        totalMockHttpRequests: mock.recordedRequests.length,
      },
      disclaimer: BILINGUAL_DISCLAIMER,
    };
  } finally {
    await mock.close();
  }
}

const IGNORED_SCAN_DIRS = new Set(["node_modules", ".git"]);

function collectKitFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_SCAN_DIRS.has(entry.name)) continue;
      out.push(...collectKitFiles(join(dir, entry.name)));
    } else {
      if (
        (entry.name === ".env" || entry.name.startsWith(".env.")) &&
        entry.name !== ".env.example"
      ) {
        continue;
      }
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

/**
 * Validates all blueprint files in `examples/dosclaw-luat-agent-kit/` offline.
 */
export function validateBlueprintKit(kitRoot = KIT_ROOT) {
  const errors = [];
  const check = (cond, msg) => {
    if (!cond) errors.push(msg);
  };

  const requiredFiles = [
    "package.json",
    ".env.example",
    "SOUL.md",
    "AGENTS.md",
    "README.md",
    "README.vi.md",
    "config/dosclaw.json",
    "config/mcp-tool-guardrails.json",
    "templates/telegram.md",
    "templates/discord.md",
    "templates/zalo.md",
    "templates/facebook.md",
    "src/security.mjs",
    "src/mcp-guardrails.mjs",
    "src/channels.mjs",
    "src/agent-chat-harness.mjs",
    "src/cli.mjs",
  ];

  for (const rel of requiredFiles) {
    check(existsSync(join(kitRoot, rel)), `Missing required file: ${rel}`);
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }

  // Validate package.json
  const pkg = JSON.parse(readFileSync(join(kitRoot, "package.json"), "utf8"));
  check(pkg.version === KIT_VERSION, `package.json version must be ${KIT_VERSION}`);
  check(pkg.type === "module", "package.json type must be 'module'");
  check(pkg.license === "Apache-2.0", "package.json license must be 'Apache-2.0'");
  check(
    !pkg.dependencies && !pkg.devDependencies,
    "package.json must declare zero dependencies and zero devDependencies"
  );

  // Validate config/dosclaw.json
  const dosclawCfg = JSON.parse(readFileSync(join(kitRoot, "config/dosclaw.json"), "utf8"));
  const server = dosclawCfg?.mcp?.servers?.["dos-law"];
  check(server?.transport === "streamable-http", "config/dosclaw.json transport must be streamable-http");
  try {
    validateMcpEndpointUrl(server?.url);
  } catch (err) {
    check(false, `config/dosclaw.json invalid MCP url: ${err.message}`);
  }
  check(
    server?.protocolVersion === CANONICAL_MCP_PROTOCOL_VERSION,
    `config/dosclaw.json protocolVersion must be ${CANONICAL_MCP_PROTOCOL_VERSION}`
  );
  check(
    server?.headers?.Authorization === "Bearer ${DOS_API_KEY}",
    "config/dosclaw.json must use Bearer ${DOS_API_KEY} header placeholder"
  );

  // Validate config/mcp-tool-guardrails.json
  const rawGuardrails = readFileSync(join(kitRoot, "config/mcp-tool-guardrails.json"), "utf8");
  check(
    !rawGuardrails.includes("tenant_org_id"),
    "config/mcp-tool-guardrails.json must never expose tenant_org_id"
  );
  const guardrails = JSON.parse(rawGuardrails);
  const configuredTools = (guardrails.tools ?? []).map((t) => t.name);
  check(
    JSON.stringify(configuredTools) === JSON.stringify(CANONICAL_22_MCP_TOOLS),
    "config/mcp-tool-guardrails.json tools must strictly match all 22 canonical MCP tools in order"
  );
  check(
    guardrails.mcpEndpoint === CANONICAL_MCP_ENDPOINT &&
      guardrails.agentChatApiOrigin === DEFAULT_AGENT_API_ORIGIN &&
      guardrails.dvcqgOrigin === DVCQG_ORIGIN_PREFIX,
    "config/mcp-tool-guardrails.json endpoints/origins mismatch"
  );

  // Validate SOUL.md & AGENTS.md
  const soulMd = readFileSync(join(kitRoot, "SOUL.md"), "utf8");
  const agentsMd = readFileSync(join(kitRoot, "AGENTS.md"), "utf8");
  for (const [name, text] of [
    ["SOUL.md", soulMd],
    ["AGENTS.md", agentsMd],
  ]) {
    check(text.includes(CANONICAL_MCP_ENDPOINT), `${name} must reference ${CANONICAL_MCP_ENDPOINT}`);
    check(text.includes(DVCQG_ORIGIN_PREFIX), `${name} must reference ${DVCQG_ORIGIN_PREFIX}`);
    check(
      text.includes("01/2021/NĐ-CP") && text.includes("168/2025/NĐ-CP") && text.includes("2025-07-01"),
      `${name} must include #545 Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP (2025-07-01) parity`
    );
    check(text.includes(BILINGUAL_DISCLAIMER.en), `${name} must include canonical EN disclaimer`);
    check(text.includes(BILINGUAL_DISCLAIMER.vi), `${name} must include canonical VI disclaimer`);
  }
  for (const toolName of CANONICAL_22_MCP_TOOLS) {
    check(agentsMd.includes(`\`${toolName}\``), `AGENTS.md missing MCP tool guardrail entry for ${toolName}`);
  }

  // Hygiene scan across all kit files
  for (const file of collectKitFiles(kitRoot)) {
    const text = readFileSync(file, "utf8");
    check(!RETIRED_HOST_RE.test(text), `Retired host ${RETIRED_HOST_LABEL} found in ${file}`);
    check(!HARDCODED_REAL_KEY_RE.test(text), `Possible hardcoded key found in ${file}`);
    check(!OBSOLETE_TTHC_CODE_RE.test(text), `Obsolete TTHC code found in ${file}`);
    if (file.endsWith(".json")) {
      check(!text.includes("tenant_org_id"), `tenant_org_id must never appear in JSON file ${file}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    toolCount: configuredTools.length,
    channels: [...SUPPORTED_CHANNELS],
  };
}
