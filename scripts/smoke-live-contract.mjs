#!/usr/bin/env node
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseSimpleYaml } from "./build-docs-site.mjs";

export const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

export const DEFAULT_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const MCP_PROTOCOL_VERSION = "2025-03-26";

const HTTP_METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "head",
  "trace",
]);

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const TRUSTED_AUTH_HOSTNAMES = new Set(["api.dos.ai", "beta-api.dos.ai"]);
const MAX_ERROR_SNIPPET_CHARS = 240;
const MAX_MCP_TOOL_PAGES = 20;

export function normalizeApiKey(rawKey) {
  if (rawKey === undefined || rawKey === null) return null;
  if (typeof rawKey !== "string") {
    throw new Error("DOS_API_KEY must be a string");
  }
  const trimmed = rawKey.trim();
  if (trimmed.length === 0) return null;
  if (/[\r\n]/.test(trimmed)) {
    throw new Error("DOS_API_KEY must not contain newline characters");
  }
  return trimmed;
}

function collectRedactionSecrets(extraSecrets = []) {
  const candidates = Array.isArray(extraSecrets)
    ? extraSecrets
    : extraSecrets
      ? [extraSecrets]
      : [];
  const envKey =
    typeof process.env.DOS_API_KEY === "string" ? process.env.DOS_API_KEY : "";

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
  // Replace explicit literal secrets first so multi-word or delimiter-containing keys are scrubbed whole.
  for (const secret of collectRedactionSecrets(extraSecrets)) {
    out = out.replaceAll(secret, "[REDACTED]");
  }
  return out
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/Bearer\s+(?!\[REDACTED\])([^\s"']+)/gi, (_full, token) =>
      redactPreservingTrailingPunct("Bearer ", token)
    )
    .replace(
      /(["']?authorization["']?\s*[:=]\s*["']?)(?!Bearer\s+\[REDACTED\])(?!\[REDACTED\])((?:(?:Basic|Digest|Token|ApiKey)\s+)?[^\s"']+)/gi,
      (_full, prefix, token) => redactPreservingTrailingPunct(prefix, token)
    )
    .replace(
      /([?&](?:api_?key|token|access_token|secret)=)[^&#\s"']+/gi,
      "$1[REDACTED]"
    );
}

function sanitizeReportValue(value, extraSecrets = []) {
  if (typeof value === "string") {
    return redactSecrets(value, extraSecrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeReportValue(item, extraSecrets));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeReportValue(v, extraSecrets);
    }
    return out;
  }
  return value;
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

export function isTrustedAuthEndpoint(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? "").trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (isLoopbackHostname(hostname)) {
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  }
  return (
    parsed.protocol === "https:" &&
    parsed.port === "" &&
    TRUSTED_AUTH_HOSTNAMES.has(hostname)
  );
}

function assertTrustedAuthEndpoint(rawUrl, allowCustomAuthHost = false) {
  if (allowCustomAuthHost || isTrustedAuthEndpoint(rawUrl)) {
    return;
  }
  const origin = (() => {
    try {
      return new URL(String(rawUrl ?? "").trim()).origin;
    } catch {
      return "invalid-url";
    }
  })();
  throw new Error(
    `Refusing to send DOS_API_KEY to untrusted host ${origin} (trusted hosts: api.dos.ai, beta-api.dos.ai, and loopback; pass --allow-custom-auth-host to opt in)`
  );
}

export function validateEndpointUrl(rawUrl, label = "Endpoint URL", options = {}) {
  const { requireLoopback = false, extraSecrets = [] } = options;
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new Error(`${label} must be a non-empty URL`);
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`${label} is not a valid URL: ${redactSecrets(rawUrl, extraSecrets)}`);
  }

  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not embed credentials`);
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname);

  if (!isHttps && !isLoopbackHttp) {
    throw new Error(
      `${label} must use HTTPS (plain HTTP is only allowed for localhost, 127.0.0.1, or ::1): ${parsed.origin}`
    );
  }

  if (requireLoopback && !isLoopbackHostname(parsed.hostname)) {
    throw new Error(
      `${label} must target a loopback host (localhost, 127.0.0.1, or ::1) in --offline mode: ${parsed.origin}`
    );
  }

  return parsed.toString();
}

export function isAllowedEndpointUrl(rawUrl, options = {}) {
  try {
    validateEndpointUrl(rawUrl, "Endpoint URL", options);
    return true;
  } catch {
    return false;
  }
}

export function joinEndpointPath(baseUrl, suffixPath) {
  const parsed = new URL(baseUrl);
  const basePath = parsed.pathname.replace(/\/+$/, "");
  const cleanSuffix = suffixPath.startsWith("/") ? suffixPath : `/${suffixPath}`;
  parsed.pathname = `${basePath}${cleanSuffix}`;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

function extractPathPrefix(rawServerUrl) {
  if (typeof rawServerUrl !== "string") return null;
  const trimmed = rawServerUrl.trim();
  if (!trimmed) return null;

  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      return null;
    }
  }
  if (!pathname.startsWith("/")) return null;
  const clean = pathname.replace(/\/+$/, "");
  return clean.length > 0 ? clean : null;
}

export function normalizeOpenApiPath(rawPath, candidatePrefixes = []) {
  let normalized = String(rawPath ?? "").trim();
  if (!normalized.startsWith("/")) {
    normalized = `/${normalized}`;
  }

  const uniquePrefixes = Array.from(
    new Set(
      [...candidatePrefixes, "/v1/law"]
        .map((prefix) => extractPathPrefix(prefix))
        .filter(Boolean)
    )
  ).sort((a, b) => b.length - a.length);

  for (const prefix of uniquePrefixes) {
    if (normalized === prefix) {
      normalized = "/";
      break;
    }
    if (normalized.startsWith(`${prefix}/`)) {
      normalized = normalized.slice(prefix.length);
      break;
    }
  }

  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, "");
  }
  return normalized;
}

export function extractOpenApiOperations(openApiDoc, candidatePrefixes = []) {
  if (
    !openApiDoc ||
    typeof openApiDoc !== "object" ||
    Array.isArray(openApiDoc) ||
    !openApiDoc.paths ||
    typeof openApiDoc.paths !== "object" ||
    Array.isArray(openApiDoc.paths)
  ) {
    throw new Error("OpenAPI specification must contain a 'paths' object");
  }

  const serverPrefixes = Array.isArray(openApiDoc.servers)
    ? openApiDoc.servers.map((entry) => entry?.url).filter(Boolean)
    : [];
  const allPrefixes = [...serverPrefixes, ...candidatePrefixes];

  const seen = new Set();
  for (const [rawPath, pathItem] of Object.entries(openApiDoc.paths)) {
    if (!pathItem || typeof pathItem !== "object" || Array.isArray(pathItem)) {
      continue;
    }
    const normalizedPath = normalizeOpenApiPath(rawPath, allPrefixes);
    for (const methodKey of Object.keys(pathItem)) {
      const lowerMethod = methodKey.toLowerCase();
      if (!HTTP_METHODS.has(lowerMethod)) continue;
      if (!pathItem[methodKey] || typeof pathItem[methodKey] !== "object") {
        continue;
      }
      seen.add(`${lowerMethod.toUpperCase()} ${normalizedPath}`);
    }
  }

  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

export function loadExpectedOpenApiOperations(repoRoot = REPO_ROOT) {
  const sourcePath = join(repoRoot, "docs", "openapi-v1.yaml");
  const rawYaml = readFileSync(sourcePath, "utf8");
  const parsed = parseSimpleYaml(rawYaml);
  const serverUrl =
    Array.isArray(parsed?.servers) && typeof parsed.servers[0]?.url === "string"
      ? parsed.servers[0].url
      : DEFAULT_BASE_URL;
  const operations = extractOpenApiOperations(parsed, [serverUrl]);
  return {
    sourcePath,
    serverUrl,
    operations,
  };
}

export function loadExpectedMcpTools(repoRoot = REPO_ROOT) {
  const sourcePath = join(repoRoot, "mcp", "tools.json");
  const manifest = JSON.parse(readFileSync(sourcePath, "utf8"));
  if (!Array.isArray(manifest?.tools)) {
    throw new Error("mcp/tools.json must define a 'tools' array");
  }
  const tools = manifest.tools.map((tool, index) => {
    if (typeof tool?.name !== "string" || tool.name.trim().length === 0) {
      throw new Error(`mcp/tools.json tool at index ${index} missing valid name`);
    }
    return tool.name.trim();
  });
  return {
    sourcePath,
    protocolVersion:
      typeof manifest.protocolVersion === "string"
        ? manifest.protocolVersion
        : MCP_PROTOCOL_VERSION,
    endpoint:
      typeof manifest.endpoint === "string"
        ? manifest.endpoint
        : DEFAULT_MCP_URL,
    tools: Array.from(new Set(tools)).sort((a, b) => a.localeCompare(b)),
  };
}

export function diffExpectedVsLive(expectedItems, liveItems) {
  const expectedSet = new Set(expectedItems);
  const liveSet = new Set(liveItems);

  const missing = Array.from(expectedSet)
    .filter((item) => !liveSet.has(item))
    .sort((a, b) => a.localeCompare(b));
  const extra = Array.from(liveSet)
    .filter((item) => !expectedSet.has(item))
    .sort((a, b) => a.localeCompare(b));

  return { missing, extra };
}

export function parseSseJsonRpc(rawSse, expectedId = undefined) {
  const lines = String(rawSse ?? "").split(/\r?\n/);
  const dataLines = [];
  const messages = [];

  const flushEvent = () => {
    if (dataLines.length === 0) return;
    const payload = dataLines.join("\n").trim();
    dataLines.length = 0;
    if (!payload || payload === "[DONE]") return;
    messages.push(JSON.parse(payload));
  };

  for (const line of lines) {
    if (line.startsWith(":")) {
      continue;
    }
    if (line.startsWith("data:")) {
      const value = line[5] === " " ? line.slice(6) : line.slice(5);
      dataLines.push(value);
      continue;
    }
    if (line.trim() === "") {
      flushEvent();
    }
  }
  flushEvent();

  if (messages.length === 0) {
    throw new Error("MCP SSE stream ended without a JSON-RPC payload");
  }

  if (expectedId !== undefined) {
    const exactMatch = messages.find((msg) => msg?.id === expectedId);
    if (exactMatch) return exactMatch;
  }

  const rpcResponse = [...messages]
    .reverse()
    .find((msg) => msg && ("result" in msg || "error" in msg));
  return rpcResponse ?? messages[messages.length - 1];
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs, extraSecrets = []) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchImpl(url, {
      ...init,
      redirect: init.redirect ?? "error",
      signal: controller.signal,
    });
  } catch (err) {
    const safeUrl = redactSecrets(url, extraSecrets);
    if (err && typeof err === "object" && err.name === "AbortError") {
      throw new Error(`Request timed out after ${timeoutMs}ms (${safeUrl})`);
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Network error requesting ${safeUrl}: ${redactSecrets(message, extraSecrets)}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkRestOpenApi({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  expectedOperations,
  apiKey = process.env.DOS_API_KEY,
  allowCustomAuthHost = false,
}) {
  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  const discoveryUrl = joinEndpointPath(baseUrl, "/openapi.json");
  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(discoveryUrl, allowCustomAuthHost);
  }
  const expectedList = Array.from(new Set(expectedOperations)).sort((a, b) =>
    a.localeCompare(b)
  );

  try {
    const headers = {
      Accept: "application/json",
    };
    if (normalizedApiKey) {
      headers.Authorization = `Bearer ${normalizedApiKey}`;
    }

    const response = await fetchWithTimeout(
      fetchImpl,
      discoveryUrl,
      {
        method: "GET",
        headers,
      },
      timeoutMs,
      secrets
    );

    const rawBody = await response.text();
    if (response.status !== 200) {
      const snippet = summarizeErrorSnippet(rawBody, secrets);
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url: discoveryUrl,
          httpStatus: response.status,
          expectedCount: expectedList.length,
          liveCount: 0,
          missing: expectedList,
          extra: [],
          liveOperations: [],
          error: `HTTP ${response.status} from ${discoveryUrl}${snippet ? `: ${snippet}` : ""}`,
        },
        secrets
      );
    }

    let doc;
    try {
      doc = JSON.parse(rawBody);
    } catch {
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url: discoveryUrl,
          httpStatus: response.status,
          expectedCount: expectedList.length,
          liveCount: 0,
          missing: expectedList,
          extra: [],
          liveOperations: [],
          error: `Invalid JSON returned from ${discoveryUrl}`,
        },
        secrets
      );
    }

    if (
      !doc ||
      typeof doc !== "object" ||
      Array.isArray(doc) ||
      !doc.paths ||
      typeof doc.paths !== "object" ||
      Array.isArray(doc.paths)
    ) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url: discoveryUrl,
          httpStatus: response.status,
          expectedCount: expectedList.length,
          liveCount: 0,
          missing: expectedList,
          extra: [],
          liveOperations: [],
          error: `OpenAPI JSON from ${discoveryUrl} is missing a valid 'paths' object`,
        },
        secrets
      );
    }

    const basePathname = new URL(baseUrl).pathname;
    const liveOperations = extractOpenApiOperations(doc, [basePathname]);
    const { missing, extra } = diffExpectedVsLive(expectedList, liveOperations);
    const ok = missing.length === 0 && extra.length === 0;

    return sanitizeReportValue(
      {
        ok,
        status: ok ? "pass" : "drift",
        url: discoveryUrl,
        httpStatus: response.status,
        expectedCount: expectedList.length,
        liveCount: liveOperations.length,
        missing,
        extra,
        liveOperations,
        error: null,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        status: "error",
        url: discoveryUrl,
        httpStatus: null,
        expectedCount: expectedList.length,
        liveCount: 0,
        missing: expectedList,
        extra: [],
        liveOperations: [],
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
      },
      secrets
    );
  }
}

function buildMcpHeaders(protocolVersion, sessionId, apiKey = null) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": protocolVersion,
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (sessionId) {
    headers["Mcp-Session-Id"] = sessionId;
  }
  return headers;
}

async function sendMcpStep({
  fetchImpl,
  mcpUrl,
  protocolVersion,
  sessionId,
  apiKey = null,
  secrets = [],
  payload,
  timeoutMs,
  stepLabel,
  expectJsonRpc,
}) {
  const response = await fetchWithTimeout(
    fetchImpl,
    mcpUrl,
    {
      method: "POST",
      headers: buildMcpHeaders(protocolVersion, sessionId, apiKey),
      body: JSON.stringify(payload),
    },
    timeoutMs,
    secrets
  );

  const nextSessionId = response.headers.get("mcp-session-id")?.trim() || sessionId;
  const contentType = response.headers.get("content-type") ?? "";
  const rawBody = await response.text();

  if (!response.ok) {
    const snippet = summarizeErrorSnippet(rawBody, secrets);
    const err = new Error(
      `MCP ${stepLabel} failed with HTTP ${response.status}${snippet ? `: ${snippet}` : ""}`
    );
    err.httpStatus = response.status;
    err.contentType = contentType;
    throw err;
  }

  if (!expectJsonRpc) {
    return {
      httpStatus: response.status,
      sessionId: nextSessionId,
      contentType,
      envelope: null,
    };
  }

  let envelope;
  const isSse = contentType.toLowerCase().includes("text/event-stream");
  try {
    if (isSse) {
      envelope = parseSseJsonRpc(rawBody, payload.id);
    } else {
      envelope = JSON.parse(rawBody);
    }
  } catch {
    // Avoid forwarding parser diagnostics because JSON.parse errors can include truncated response prefixes.
    const err = new Error(
      `MCP ${stepLabel} returned invalid ${isSse ? "SSE" : "JSON-RPC"} response payload`
    );
    err.httpStatus = response.status;
    err.contentType = contentType;
    throw err;
  }

  if (!envelope || typeof envelope !== "object") {
    const err = new Error(`MCP ${stepLabel} returned non-object JSON-RPC envelope`);
    err.httpStatus = response.status;
    err.contentType = contentType;
    throw err;
  }

  if (envelope.error) {
    const code = redactSecrets(String(envelope.error.code ?? "unknown"), secrets);
    const msg = redactSecrets(String(envelope.error.message ?? "JSON-RPC error"), secrets);
    const err = new Error(`MCP ${stepLabel} JSON-RPC error ${code}: ${msg}`);
    err.httpStatus = response.status;
    err.contentType = contentType;
    throw err;
  }

  return {
    httpStatus: response.status,
    sessionId: nextSessionId,
    contentType,
    envelope,
  };
}

export async function checkMcpDiscovery({
  mcpUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  expectedTools,
  protocolVersion = MCP_PROTOCOL_VERSION,
  apiKey = process.env.DOS_API_KEY,
  allowCustomAuthHost = false,
}) {
  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(mcpUrl, allowCustomAuthHost);
  }
  const expectedList = Array.from(new Set(expectedTools)).sort((a, b) =>
    a.localeCompare(b)
  );

  let sessionId = null;
  let lastHttpStatus = null;
  let lastContentType = null;
  let serverProtocolVersion = null;

  try {
    let nextId = 1;
    const initStep = await sendMcpStep({
      fetchImpl,
      mcpUrl,
      protocolVersion,
      sessionId,
      apiKey: normalizedApiKey,
      secrets,
      payload: {
        jsonrpc: "2.0",
        id: nextId++,
        method: "initialize",
        params: {
          protocolVersion,
          capabilities: {},
          clientInfo: {
            name: "dos-luat-contract-smoke",
            version: "1.0.0",
          },
        },
      },
      timeoutMs,
      stepLabel: "initialize",
      expectJsonRpc: true,
    });
    sessionId = initStep.sessionId;
    lastHttpStatus = initStep.httpStatus;
    lastContentType = initStep.contentType;
    if (typeof initStep.envelope?.result?.protocolVersion === "string") {
      serverProtocolVersion = initStep.envelope.result.protocolVersion;
    }

    const notifStep = await sendMcpStep({
      fetchImpl,
      mcpUrl,
      protocolVersion,
      sessionId,
      apiKey: normalizedApiKey,
      secrets,
      payload: {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      },
      timeoutMs,
      stepLabel: "notifications/initialized",
      expectJsonRpc: false,
    });
    sessionId = notifStep.sessionId;

    const collectedTools = [];
    let cursor = undefined;
    for (let page = 0; page < MAX_MCP_TOOL_PAGES; page++) {
      const listStep = await sendMcpStep({
        fetchImpl,
        mcpUrl,
        protocolVersion,
        sessionId,
        apiKey: normalizedApiKey,
        secrets,
        payload: {
          jsonrpc: "2.0",
          id: nextId++,
          method: "tools/list",
          ...(cursor !== undefined ? { params: { cursor } } : {}),
        },
        timeoutMs,
        stepLabel: "tools/list",
        expectJsonRpc: true,
      });
      sessionId = listStep.sessionId;
      lastHttpStatus = listStep.httpStatus;
      lastContentType = listStep.contentType;

      const result = listStep.envelope?.result;
      if (!result || !Array.isArray(result.tools)) {
        throw new Error("MCP tools/list response missing 'result.tools' array");
      }

      for (const tool of result.tools) {
        if (typeof tool?.name !== "string" || tool.name.trim().length === 0) {
          throw new Error("MCP tools/list returned a tool entry without a valid string 'name'");
        }
        collectedTools.push(tool.name.trim());
      }

      if (typeof result.nextCursor === "string" && result.nextCursor.length > 0) {
        cursor = result.nextCursor;
      } else {
        break;
      }
    }

    const liveTools = Array.from(new Set(collectedTools)).sort((a, b) =>
      a.localeCompare(b)
    );
    const { missing, extra } = diffExpectedVsLive(expectedList, liveTools);
    const ok = missing.length === 0 && extra.length === 0;

    return sanitizeReportValue(
      {
        ok,
        status: ok ? "pass" : "drift",
        url: mcpUrl,
        httpStatus: lastHttpStatus,
        sessionIdReceived: Boolean(sessionId),
        responseContentType: lastContentType || null,
        serverProtocolVersion,
        expectedCount: expectedList.length,
        liveCount: liveTools.length,
        missing,
        extra,
        liveTools,
        error: null,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        status: "error",
        url: mcpUrl,
        httpStatus: err && typeof err === "object" && "httpStatus" in err ? err.httpStatus : lastHttpStatus,
        sessionIdReceived: Boolean(sessionId),
        responseContentType:
          err && typeof err === "object" && "contentType" in err
            ? err.contentType || null
            : lastContentType || null,
        serverProtocolVersion,
        expectedCount: expectedList.length,
        liveCount: 0,
        missing: expectedList,
        extra: [],
        liveTools: [],
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
      },
      secrets
    );
  }
}

export async function runSmokeCheck(options = {}) {
  const {
    baseUrl = DEFAULT_BASE_URL,
    mcpUrl = DEFAULT_MCP_URL,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    offline = false,
    repoRoot = REPO_ROOT,
    fetchImpl = globalThis.fetch,
    hasCustomBaseUrl = baseUrl !== DEFAULT_BASE_URL,
    hasCustomMcpUrl = mcpUrl !== DEFAULT_MCP_URL,
    apiKey = process.env.DOS_API_KEY,
    allowCustomAuthHost = false,
  } = options;

  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`--timeout-ms must be a positive integer (got ${timeoutMs})`);
  }

  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];

  const expectedOpenApi = loadExpectedOpenApiOperations(repoRoot);
  const expectedMcp = loadExpectedMcpTools(repoRoot);

  const requireLoopback = offline && (hasCustomBaseUrl || hasCustomMcpUrl);
  const validatedBaseUrl = validateEndpointUrl(baseUrl, "--base-url", {
    requireLoopback,
    extraSecrets: secrets,
  });
  const validatedMcpUrl = validateEndpointUrl(mcpUrl, "--mcp-url", {
    requireLoopback,
    extraSecrets: secrets,
  });

  if (offline && !hasCustomBaseUrl && !hasCustomMcpUrl) {
    return sanitizeReportValue(
      {
        ok: true,
        mode: "offline-specs",
        checkedAt: new Date().toISOString(),
        rest: {
          ok: true,
          status: "offline",
          url: joinEndpointPath(validatedBaseUrl, "/openapi.json"),
          httpStatus: null,
          expectedCount: expectedOpenApi.operations.length,
          liveCount: expectedOpenApi.operations.length,
          missing: [],
          extra: [],
          liveOperations: expectedOpenApi.operations,
          error: null,
        },
        mcp: {
          ok: true,
          status: "offline",
          url: validatedMcpUrl,
          httpStatus: null,
          sessionIdReceived: false,
          responseContentType: null,
          serverProtocolVersion: expectedMcp.protocolVersion,
          expectedCount: expectedMcp.tools.length,
          liveCount: expectedMcp.tools.length,
          missing: [],
          extra: [],
          liveTools: expectedMcp.tools,
          error: null,
        },
      },
      secrets
    );
  }

  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(validatedBaseUrl, allowCustomAuthHost);
    assertTrustedAuthEndpoint(validatedMcpUrl, allowCustomAuthHost);
  }

  const [rest, mcp] = await Promise.all([
    checkRestOpenApi({
      baseUrl: validatedBaseUrl,
      timeoutMs,
      fetchImpl,
      expectedOperations: expectedOpenApi.operations,
      apiKey: normalizedApiKey ?? "",
      allowCustomAuthHost,
    }),
    checkMcpDiscovery({
      mcpUrl: validatedMcpUrl,
      timeoutMs,
      fetchImpl,
      expectedTools: expectedMcp.tools,
      protocolVersion: expectedMcp.protocolVersion,
      apiKey: normalizedApiKey ?? "",
      allowCustomAuthHost,
    }),
  ]);

  return sanitizeReportValue(
    {
      ok: rest.ok && mcp.ok,
      mode: offline ? "loopback" : "live",
      checkedAt: new Date().toISOString(),
      rest,
      mcp,
    },
    secrets
  );
}

export function formatTextReport(report, extraSecrets = []) {
  const lines = [
    `DOS/Luat Contract Smoke Check (${report.mode}) — ${report.ok ? "PASS" : "FAIL"}`,
    `Checked at: ${report.checkedAt}`,
    "",
    `[REST OpenAPI] ${report.rest.status.toUpperCase()} (${report.rest.url})`,
    `  HTTP Status: ${report.rest.httpStatus ?? "n/a"} | Expected: ${report.rest.expectedCount} | Live: ${report.rest.liveCount}`,
  ];

  if (report.rest.error) {
    lines.push(`  Error: ${report.rest.error}`);
  }
  if (report.rest.missing.length > 0) {
    lines.push(`  Missing routes (${report.rest.missing.length}): ${report.rest.missing.join(", ")}`);
  }
  if (report.rest.extra.length > 0) {
    lines.push(`  Extra live routes (${report.rest.extra.length}): ${report.rest.extra.join(", ")}`);
  }

  lines.push(
    "",
    `[MCP Discovery] ${report.mcp.status.toUpperCase()} (${report.mcp.url})`,
    `  HTTP Status: ${report.mcp.httpStatus ?? "n/a"} | Expected: ${report.mcp.expectedCount} | Live: ${report.mcp.liveCount} | Session Header: ${report.mcp.sessionIdReceived ? "yes" : "no"}`
  );
  if (report.mcp.responseContentType) {
    lines.push(`  Content-Type: ${report.mcp.responseContentType}`);
  }
  if (report.mcp.error) {
    lines.push(`  Error: ${report.mcp.error}`);
  }
  if (report.mcp.missing.length > 0) {
    lines.push(`  Missing tools (${report.mcp.missing.length}): ${report.mcp.missing.join(", ")}`);
  }
  if (report.mcp.extra.length > 0) {
    lines.push(`  Extra live tools (${report.mcp.extra.length}): ${report.mcp.extra.join(", ")}`);
  }

  return redactSecrets(lines.join("\n"), extraSecrets);
}

export function formatMarkdownSummary(report, extraSecrets = []) {
  const badge = report.ok ? "PASS" : "FAIL";
  const lines = [
    `## Live Contract Smoke Check: ${badge}`,
    "",
    `- **Mode:** \`${report.mode}\``,
    `- **Checked at:** \`${report.checkedAt}\``,
    "",
    "| Check | Status | HTTP | Expected | Live | Missing | Extra |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: |",
    `| REST OpenAPI (\`${report.rest.url}\`) | \`${report.rest.status}\` | ${report.rest.httpStatus ?? "n/a"} | ${report.rest.expectedCount} | ${report.rest.liveCount} | ${report.rest.missing.length} | ${report.rest.extra.length} |`,
    `| MCP Discovery (\`${report.mcp.url}\`) | \`${report.mcp.status}\` | ${report.mcp.httpStatus ?? "n/a"} | ${report.mcp.expectedCount} | ${report.mcp.liveCount} | ${report.mcp.missing.length} | ${report.mcp.extra.length} |`,
  ];

  const details = [];
  if (report.rest.error) {
    details.push(`- **REST error:** \`${report.rest.error}\``);
  }
  if (report.rest.missing.length > 0) {
    details.push(
      `- **REST missing routes (${report.rest.missing.length}):** ${report.rest.missing.map((r) => `\`${r}\``).join(", ")}`
    );
  }
  if (report.rest.extra.length > 0) {
    details.push(
      `- **REST extra live routes (${report.rest.extra.length}):** ${report.rest.extra.map((r) => `\`${r}\``).join(", ")}`
    );
  }
  if (report.mcp.error) {
    details.push(`- **MCP error:** \`${report.mcp.error}\``);
  }
  if (report.mcp.missing.length > 0) {
    details.push(
      `- **MCP missing tools (${report.mcp.missing.length}):** ${report.mcp.missing.map((t) => `\`${t}\``).join(", ")}`
    );
  }
  if (report.mcp.extra.length > 0) {
    details.push(
      `- **MCP extra live tools (${report.mcp.extra.length}):** ${report.mcp.extra.map((t) => `\`${t}\``).join(", ")}`
    );
  }

  if (details.length > 0) {
    lines.push("", "### Drift & Error Details", "", ...details);
  }

  return `${redactSecrets(lines.join("\n"), extraSecrets)}\n`;
}

export function appendGithubStepSummary(
  report,
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
  extraSecrets = []
) {
  if (typeof summaryPath !== "string" || summaryPath.trim().length === 0) {
    return false;
  }
  appendFileSync(summaryPath, formatMarkdownSummary(report, extraSecrets), "utf8");
  return true;
}

export const HELP_TEXT = `Usage: node scripts/smoke-live-contract.mjs [options]

Verify live REST OpenAPI and MCP 2025-03-26 tool contract parity against DOS/Luat specs
(docs/openapi-v1.yaml and mcp/tools.json); optionally uses DOS_API_KEY for authenticated endpoints.

Options:
  --base-url <url>          REST v1 base URL (default: ${DEFAULT_BASE_URL})
  --mcp-url <url>           Streamable HTTP MCP URL (default: ${DEFAULT_MCP_URL})
  --timeout-ms <n>          Per-request timeout in ms (default: ${DEFAULT_TIMEOUT_MS})
  --allow-custom-auth-host  Allow sending DOS_API_KEY to non-default custom hosts
  --json                    Emit machine-readable JSON report to stdout
  --offline                 Offline mode: verify local specs (or loopback URLs only)
  --help, -h                Show this help message

Environment:
  DOS_API_KEY          Optional Bearer API key (trimmed; omitted when empty)`;

export function parseCliArgs(argv) {
  const opts = {
    baseUrl: DEFAULT_BASE_URL,
    mcpUrl: DEFAULT_MCP_URL,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    allowCustomAuthHost: false,
    json: false,
    offline: false,
    help: false,
    hasCustomBaseUrl: false,
    hasCustomMcpUrl: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (arg === "--offline") {
      opts.offline = true;
      continue;
    }
    if (arg === "--allow-custom-auth-host") {
      opts.allowCustomAuthHost = true;
      continue;
    }

    let key = arg;
    let value;
    const eqIndex = arg.indexOf("=");
    if (arg.startsWith("--") && eqIndex !== -1) {
      key = arg.slice(0, eqIndex);
      value = arg.slice(eqIndex + 1);
    }

    if (key === "--base-url" || key === "--mcp-url" || key === "--timeout-ms") {
      if (value === undefined) {
        const next = argv[++i];
        if (next === undefined || next.startsWith("--")) {
          throw new Error(`${key} requires a value`);
        }
        value = next;
      }
      if (key === "--base-url") {
        opts.baseUrl = value;
        opts.hasCustomBaseUrl = true;
      } else if (key === "--mcp-url") {
        opts.mcpUrl = value;
        opts.hasCustomMcpUrl = true;
      } else if (key === "--timeout-ms") {
        if (!/^\d+$/.test(value.trim())) {
          throw new Error(`--timeout-ms must be a positive integer (got ${value})`);
        }
        opts.timeoutMs = Number(value.trim());
      }
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return opts;
}

export async function main(argv = process.argv.slice(2)) {
  const rawApiKey = process.env.DOS_API_KEY;
  const secrets =
    typeof rawApiKey === "string" && rawApiKey.trim().length > 0
      ? [rawApiKey.trim()]
      : [];
  const opts = parseCliArgs(argv);
  if (opts.help) {
    console.log(HELP_TEXT);
    return 0;
  }

  const report = sanitizeReportValue(
    await runSmokeCheck({
      ...opts,
      apiKey: rawApiKey,
    }),
    secrets
  );
  appendGithubStepSummary(report, process.env.GITHUB_STEP_SUMMARY, secrets);

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTextReport(report, secrets));
  }

  return report.ok ? 0 : 1;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const resolved = resolve(process.argv[1]);
  if (import.meta.url === pathToFileURL(resolved).href) {
    return true;
  }
  try {
    return import.meta.url === pathToFileURL(realpathSync(resolved)).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const rawApiKey = process.env.DOS_API_KEY;
  const secrets =
    typeof rawApiKey === "string" && rawApiKey.trim().length > 0
      ? [rawApiKey.trim()]
      : [];
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(
        redactSecrets(err instanceof Error ? err.message : String(err), secrets)
      );
      process.exitCode = 1;
    });
}
