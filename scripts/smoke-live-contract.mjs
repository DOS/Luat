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

export const ENVIRONMENT_PRESETS = Object.freeze({
  prod: Object.freeze({
    name: "prod",
    baseUrl: "https://api.dos.ai/v1/law",
    mcpUrl: "https://api.dos.ai/mcp/law",
  }),
  beta: Object.freeze({
    name: "beta",
    baseUrl: "https://beta-api.dos.ai/v1/law",
    mcpUrl: "https://beta-api.dos.ai/mcp/law",
  }),
});

export const FORBIDDEN_MCP_TOOLS = Object.freeze(new Set(["subscribe_changes"]));

export const SAFE_READ_ONLY_MCP_PROBES = Object.freeze([
  Object.freeze({
    name: "search_laws",
    arguments: Object.freeze({ query: "thuế giá trị gia tăng", limit: 3 }),
  }),
  Object.freeze({
    name: "check_effectiveness",
    arguments: Object.freeze({
      doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp",
      as_of_date: "2026-01-01",
    }),
  }),
  Object.freeze({
    name: "search_precedents",
    arguments: Object.freeze({ limit: 3 }),
  }),
  Object.freeze({
    name: "search_templates",
    arguments: Object.freeze({ limit: 3 }),
  }),
  Object.freeze({
    name: "search_hs_codes",
    arguments: Object.freeze({ query: "cà phê", limit: 3 }),
  }),
  Object.freeze({
    name: "get_wiki_topic",
    arguments: Object.freeze({ slug_or_query: "thue-gtgt" }),
  }),
  Object.freeze({
    name: "get_recent_changes",
    arguments: Object.freeze({ since_date: "2026-01-01" }),
  }),
  Object.freeze({
    name: "verify_citation",
    arguments: Object.freeze({
      claim_text: "Nghị định 13/2023/NĐ-CP quy định về bảo vệ dữ liệu cá nhân.",
      cited_doc_number: "13/2023/NĐ-CP",
      as_of_date: "2026-12-23",
    }),
  }),
]);

const EVIDENCE_PACK_REQUIRED_FIELDS = Object.freeze([
  "query_as_of_date",
  "answer_mode",
  "confidence",
  "evidence",
  "wiki_context",
  "warnings",
]);

const EVIDENCE_PACK_ANSWER_MODES = new Set(["knowledge", "execution"]);
const EVIDENCE_PACK_CONFIDENCE_LEVELS = new Set([
  "high",
  "medium",
  "insufficient_evidence",
]);
const TEMPLATE_FILE_TYPES = new Set(["docx", "doc", "pdf", "html"]);
const CANONICAL_CASE_LAW_PORTAL_PREFIX = "https://anle.toaan.gov.vn/";

class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliUsageError";
    this.exitCode = 2;
  }
}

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

function buildProbeUrl(baseUrl, suffixPath, queryString = "") {
  const base = joinEndpointPath(baseUrl, suffixPath);
  if (!queryString) return base;
  return `${base}${queryString.startsWith("?") ? queryString : `?${queryString}`}`;
}

function measureDurationMs(startMs) {
  return Math.max(0, Math.round(performance.now() - startMs));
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
  const startMs = performance.now();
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
          duration_ms: measureDurationMs(startMs),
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
          duration_ms: measureDurationMs(startMs),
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
          duration_ms: measureDurationMs(startMs),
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
        duration_ms: measureDurationMs(startMs),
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
        duration_ms: measureDurationMs(startMs),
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

function buildRestHeaders(apiKey = null, includeJsonContentType = false) {
  const headers = {
    Accept: "application/json",
  };
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

export async function checkCatalogSearchProbe({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.DOS_API_KEY,
  allowCustomAuthHost = false,
}) {
  const startMs = performance.now();
  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  const url = buildProbeUrl(baseUrl, "/catalog", "?q=thu%E1%BA%BF&limit=5");
  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(url, allowCustomAuthHost);
  }

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: "GET", headers: buildRestHeaders(normalizedApiKey) },
      timeoutMs,
      secrets
    );
    const cacheControl = response.headers.get("cache-control") ?? "";
    const rawBody = await response.text();
    const duration_ms = measureDurationMs(startMs);

    if (response.status !== 200) {
      const snippet = summarizeErrorSnippet(rawBody, secrets);
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          degraded: false,
          cacheControl: cacheControl || null,
          itemCount: 0,
          error: `HTTP ${response.status} from ${url}${snippet ? `: ${snippet}` : ""}`,
        },
        secrets
      );
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          degraded: false,
          cacheControl: cacheControl || null,
          itemCount: 0,
          error: `Invalid JSON returned from ${url}`,
        },
        secrets
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.items)) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          degraded: Boolean(body?.degraded),
          cacheControl: cacheControl || null,
          itemCount: 0,
          error: "Catalog response missing 'items' array",
        },
        secrets
      );
    }

    const degraded = body.degraded === true;
    const hasNoStore = /\bno-store\b/i.test(cacheControl);
    if (degraded && !hasNoStore) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          degraded: true,
          cacheControl: cacheControl || null,
          itemCount: body.items.length,
          error: `Catalog response reported degraded=true without Cache-Control: no-store (got '${cacheControl || "none"}')`,
        },
        secrets
      );
    }

    return sanitizeReportValue(
      {
        ok: true,
        status: "pass",
        url,
        httpStatus: response.status,
        duration_ms,
        degraded,
        cacheControl: cacheControl || null,
        itemCount: body.items.length,
        error: null,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        status: "error",
        url,
        httpStatus: null,
        duration_ms: measureDurationMs(startMs),
        degraded: false,
        cacheControl: null,
        itemCount: 0,
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
      },
      secrets
    );
  }
}

export async function checkCatalogOversizedQueryProbe({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.DOS_API_KEY,
  allowCustomAuthHost = false,
}) {
  const startMs = performance.now();
  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  const oversizedQuery = "a".repeat(161);
  const url = buildProbeUrl(baseUrl, "/catalog", `?q=${oversizedQuery}`);
  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(url, allowCustomAuthHost);
  }

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: "GET", headers: buildRestHeaders(normalizedApiKey) },
      timeoutMs,
      secrets
    );
    const rawBody = await response.text();
    const duration_ms = measureDurationMs(startMs);

    if (response.status !== 400 && response.status !== 422) {
      const snippet = summarizeErrorSnippet(rawBody, secrets);
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          errorCode: null,
          error: `Expected HTTP 400 or 422 for 161-char catalog query, got HTTP ${response.status}${snippet ? `: ${snippet}` : ""}`,
        },
        secrets
      );
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          errorCode: null,
          error: `Oversized catalog query returned HTTP ${response.status} with non-JSON body`,
        },
        secrets
      );
    }

    const errObj = body?.error;
    const hasCanonicalEnvelope =
      Boolean(errObj) &&
      typeof errObj === "object" &&
      !Array.isArray(errObj) &&
      typeof errObj.code === "string" &&
      errObj.code.trim().length > 0 &&
      typeof errObj.message === "string" &&
      errObj.message.trim().length > 0;

    if (!hasCanonicalEnvelope) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          errorCode: null,
          error: "Oversized catalog query error response missing canonical ErrorEnvelope (error.code, error.message)",
        },
        secrets
      );
    }

    return sanitizeReportValue(
      {
        ok: true,
        status: "pass",
        url,
        httpStatus: response.status,
        duration_ms,
        errorCode: errObj.code,
        error: null,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        status: "error",
        url,
        httpStatus: null,
        duration_ms: measureDurationMs(startMs),
        errorCode: null,
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
      },
      secrets
    );
  }
}

export async function checkCaseLawProbe({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.DOS_API_KEY,
  allowCustomAuthHost = false,
}) {
  const startMs = performance.now();
  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  const url = buildProbeUrl(baseUrl, "/case-law", "?limit=3");
  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(url, allowCustomAuthHost);
  }

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: "GET", headers: buildRestHeaders(normalizedApiKey) },
      timeoutMs,
      secrets
    );
    const rawBody = await response.text();
    const duration_ms = measureDurationMs(startMs);

    if (response.status !== 200) {
      const snippet = summarizeErrorSnippet(rawBody, secrets);
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          error: `HTTP ${response.status} from ${url}${snippet ? `: ${snippet}` : ""}`,
        },
        secrets
      );
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          error: `Invalid JSON returned from ${url}`,
        },
        secrets
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.items)) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          error: "Case law response missing 'items' array",
        },
        secrets
      );
    }

    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i];
      if (!item || typeof item !== "object") {
        return sanitizeReportValue(
          {
            ok: false,
            status: "fail",
            url,
            httpStatus: response.status,
            duration_ms,
            itemCount: body.items.length,
            error: `Case law item[${i}] is not an object`,
          },
          secrets
        );
      }
      for (const field of ["portal_url", "source_url"]) {
        if (item[field] !== undefined && item[field] !== null) {
          if (
            typeof item[field] !== "string" ||
            !item[field].startsWith(CANONICAL_CASE_LAW_PORTAL_PREFIX)
          ) {
            return sanitizeReportValue(
              {
                ok: false,
                status: "fail",
                url,
                httpStatus: response.status,
                duration_ms,
                itemCount: body.items.length,
                error: `Case law item[${i}].${field} must start with ${CANONICAL_CASE_LAW_PORTAL_PREFIX}`,
              },
              secrets
            );
          }
        }
      }
    }

    return sanitizeReportValue(
      {
        ok: true,
        status: "pass",
        url,
        httpStatus: response.status,
        duration_ms,
        itemCount: body.items.length,
        error: null,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        status: "error",
        url,
        httpStatus: null,
        duration_ms: measureDurationMs(startMs),
        itemCount: 0,
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
      },
      secrets
    );
  }
}

export async function checkTemplatesProbe({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.DOS_API_KEY,
  allowCustomAuthHost = false,
}) {
  const startMs = performance.now();
  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  const url = buildProbeUrl(baseUrl, "/templates", "?limit=3");
  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(url, allowCustomAuthHost);
  }

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: "GET", headers: buildRestHeaders(normalizedApiKey) },
      timeoutMs,
      secrets
    );
    const rawBody = await response.text();
    const duration_ms = measureDurationMs(startMs);

    if (response.status !== 200) {
      const snippet = summarizeErrorSnippet(rawBody, secrets);
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          hasDocxMetadata: false,
          error: `HTTP ${response.status} from ${url}${snippet ? `: ${snippet}` : ""}`,
        },
        secrets
      );
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          hasDocxMetadata: false,
          error: `Invalid JSON returned from ${url}`,
        },
        secrets
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.items)) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          hasDocxMetadata: false,
          error: "Templates response missing 'items' array",
        },
        secrets
      );
    }

    let hasDocxMetadata = false;
    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i];
      if (!item || typeof item !== "object") {
        return sanitizeReportValue(
          {
            ok: false,
            status: "fail",
            url,
            httpStatus: response.status,
            duration_ms,
            itemCount: body.items.length,
            hasDocxMetadata,
            error: `Templates item[${i}] is not an object`,
          },
          secrets
        );
      }
      if (item.file_type !== undefined && item.file_type !== null) {
        if (typeof item.file_type !== "string" || !TEMPLATE_FILE_TYPES.has(item.file_type)) {
          return sanitizeReportValue(
            {
              ok: false,
              status: "fail",
              url,
              httpStatus: response.status,
              duration_ms,
              itemCount: body.items.length,
              hasDocxMetadata,
              error: `Templates item[${i}].file_type has invalid value '${String(item.file_type)}'`,
            },
            secrets
          );
        }
        if (item.file_type === "docx") {
          hasDocxMetadata = true;
        }
      }
      if (item.docx_download_path !== undefined && item.docx_download_path !== null) {
        if (
          typeof item.docx_download_path !== "string" ||
          (!/\/docx$/i.test(item.docx_download_path) && !/\.docx$/i.test(item.docx_download_path))
        ) {
          return sanitizeReportValue(
            {
              ok: false,
              status: "fail",
              url,
              httpStatus: response.status,
              duration_ms,
              itemCount: body.items.length,
              hasDocxMetadata,
              error: `Templates item[${i}].docx_download_path must reference a .docx export path`,
            },
            secrets
          );
        }
        hasDocxMetadata = true;
      }
    }

    return sanitizeReportValue(
      {
        ok: true,
        status: "pass",
        url,
        httpStatus: response.status,
        duration_ms,
        itemCount: body.items.length,
        hasDocxMetadata,
        error: null,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        status: "error",
        url,
        httpStatus: null,
        duration_ms: measureDurationMs(startMs),
        itemCount: 0,
        hasDocxMetadata: false,
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
      },
      secrets
    );
  }
}

export async function checkEvidencePackProbe({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  apiKey = process.env.DOS_API_KEY,
  allowCustomAuthHost = false,
}) {
  const startMs = performance.now();
  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  const url = joinEndpointPath(baseUrl, "/search");
  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(url, allowCustomAuthHost);
  }

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        method: "POST",
        headers: buildRestHeaders(normalizedApiKey, true),
        body: JSON.stringify({
          query: "thuế giá trị gia tăng",
          limit: 3,
        }),
      },
      timeoutMs,
      secrets
    );
    const rawBody = await response.text();
    const duration_ms = measureDurationMs(startMs);

    if (response.status !== 200) {
      const snippet = summarizeErrorSnippet(rawBody, secrets);
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          missingFields: [...EVIDENCE_PACK_REQUIRED_FIELDS],
          answerMode: null,
          confidence: null,
          evidenceCount: 0,
          error: `HTTP ${response.status} from ${url}${snippet ? `: ${snippet}` : ""}`,
        },
        secrets
      );
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          missingFields: [...EVIDENCE_PACK_REQUIRED_FIELDS],
          answerMode: null,
          confidence: null,
          evidenceCount: 0,
          error: `Invalid JSON returned from ${url}`,
        },
        secrets
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          missingFields: [...EVIDENCE_PACK_REQUIRED_FIELDS],
          answerMode: null,
          confidence: null,
          evidenceCount: 0,
          error: "EvidencePack response is not a JSON object",
        },
        secrets
      );
    }

    const missingFields = EVIDENCE_PACK_REQUIRED_FIELDS.filter(
      (field) => !(field in body)
    );
    const validationErrors = [];
    if (missingFields.length > 0) {
      validationErrors.push(`missing required fields: ${missingFields.join(", ")}`);
    } else {
      if (
        typeof body.query_as_of_date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(body.query_as_of_date)
      ) {
        validationErrors.push("query_as_of_date must be YYYY-MM-DD");
      }
      if (!EVIDENCE_PACK_ANSWER_MODES.has(body.answer_mode)) {
        validationErrors.push("answer_mode must be 'knowledge' or 'execution'");
      }
      if (!EVIDENCE_PACK_CONFIDENCE_LEVELS.has(body.confidence)) {
        validationErrors.push("confidence must be 'high', 'medium', or 'insufficient_evidence'");
      }
      if (!Array.isArray(body.evidence)) {
        validationErrors.push("evidence must be an array");
      }
      if (!Array.isArray(body.wiki_context)) {
        validationErrors.push("wiki_context must be an array");
      }
      if (!Array.isArray(body.warnings)) {
        validationErrors.push("warnings must be an array");
      }
    }

    if (validationErrors.length > 0) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          missingFields,
          answerMode: typeof body.answer_mode === "string" ? body.answer_mode : null,
          confidence: typeof body.confidence === "string" ? body.confidence : null,
          evidenceCount: Array.isArray(body.evidence) ? body.evidence.length : 0,
          error: `Invalid EvidencePack: ${validationErrors.join("; ")}`,
        },
        secrets
      );
    }

    return sanitizeReportValue(
      {
        ok: true,
        status: "pass",
        url,
        httpStatus: response.status,
        duration_ms,
        missingFields: [],
        answerMode: body.answer_mode,
        confidence: body.confidence,
        evidenceCount: body.evidence.length,
        error: null,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        status: "error",
        url,
        httpStatus: null,
        duration_ms: measureDurationMs(startMs),
        missingFields: [...EVIDENCE_PACK_REQUIRED_FIELDS],
        answerMode: null,
        confidence: null,
        evidenceCount: 0,
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
      },
      secrets
    );
  }
}

export async function checkHsCodesProbe({
  baseUrl,
  apiKey = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  allowCustomAuthHost = false,
}) {
  const startMs = performance.now();
  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  const url = buildProbeUrl(baseUrl, "/hs-codes", "?limit=3");
  if (normalizedApiKey) {
    assertTrustedAuthEndpoint(url, allowCustomAuthHost);
  }

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: "GET", headers: buildRestHeaders(normalizedApiKey) },
      timeoutMs,
      secrets
    );
    const rawBody = await response.text();
    const duration_ms = measureDurationMs(startMs);

    if (response.status !== 200) {
      const snippet = summarizeErrorSnippet(rawBody, secrets);
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          error: `HTTP ${response.status} from ${url}${snippet ? `: ${snippet}` : ""}`,
        },
        secrets
      );
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return sanitizeReportValue(
        {
          ok: false,
          status: "error",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          error: `Invalid JSON returned from ${url}`,
        },
        secrets
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.items)) {
      return sanitizeReportValue(
        {
          ok: false,
          status: "fail",
          url,
          httpStatus: response.status,
          duration_ms,
          itemCount: 0,
          error: "HS Codes response missing 'items' array",
        },
        secrets
      );
    }

    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i];
      if (!item || typeof item !== "object" || typeof item.code !== "string") {
        return sanitizeReportValue(
          {
            ok: false,
            status: "fail",
            url,
            httpStatus: response.status,
            duration_ms,
            itemCount: body.items.length,
            error: `HS Codes item[${i}] missing string 'code'`,
          },
          secrets
        );
      }
    }

    return sanitizeReportValue(
      {
        ok: true,
        status: "pass",
        url,
        httpStatus: response.status,
        duration_ms,
        itemCount: body.items.length,
      },
      secrets
    );
  } catch (err) {
    return sanitizeReportValue(
      {
        ok: false,
        status: "error",
        url,
        httpStatus: null,
        duration_ms: measureDurationMs(startMs),
        itemCount: 0,
        error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
      },
      secrets
    );
  }
}

export async function checkDeepRestProbes(options) {
  const [
    catalogSearch,
    catalogOversizedQ,
    caseLaw,
    templates,
    hsCodes,
    evidencePack,
  ] = await Promise.all([
    checkCatalogSearchProbe(options),
    checkCatalogOversizedQueryProbe(options),
    checkCaseLawProbe(options),
    checkTemplatesProbe(options),
    checkHsCodesProbe(options),
    checkEvidencePackProbe(options),
  ]);

  return {
    catalogSearch,
    catalogOversizedQ,
    caseLaw,
    templates,
    hsCodes,
    evidencePack,
  };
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

function assertReadOnlyMcpTool(toolName) {
  if (FORBIDDEN_MCP_TOOLS.has(toolName)) {
    throw new Error(
      `Refusing to invoke mutating MCP tool '${toolName}' during read-only smoke check`
    );
  }
}

function isHttp5xxCode(value) {
  return Number.isInteger(value) && value >= 500 && value <= 599;
}

function isInternalOr5xxCode(value) {
  if (isHttp5xxCode(value)) return true;
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return /^(?:INTERNAL_ERROR|ERR_INTERNAL(?:_[A-Z0-9_]+)?|HTTP_5\d{2}|5\d{2})$/i.test(
    trimmed
  );
}

function detectErrorObjectReason(obj, secrets = []) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return null;
  }

  if (typeof obj.error === "string" && obj.error.trim().length > 0) {
    if (
      /\bINTERNAL_ERROR\b/.test(obj.error) ||
      /\b(?:HTTP|status(?:\s+code)?)\s*[:=]?\s*5\d{2}\b/i.test(obj.error) ||
      /\b50[0234]\s+(?:Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)\b/i.test(
        obj.error
      )
    ) {
      return summarizeErrorSnippet(obj.error, secrets);
    }
  } else if (obj.error && typeof obj.error === "object" && !Array.isArray(obj.error)) {
    const nested = obj.error;
    const nestedCode = nested.code ?? nested.error_code ?? nested.errorCode;
    const nestedStatus =
      nested.status ?? nested.statusCode ?? nested.httpStatus ?? nested.http_status;
    if (isInternalOr5xxCode(nestedCode) || isHttp5xxCode(nestedStatus)) {
      const label = nestedCode ?? `HTTP ${nestedStatus}`;
      const detail =
        typeof nested.message === "string" && nested.message.trim().length > 0
          ? `: ${nested.message}`
          : "";
      return summarizeErrorSnippet(`${label}${detail}`, secrets);
    }
    if (typeof nested.message === "string" && /\bINTERNAL_ERROR\b/.test(nested.message)) {
      return summarizeErrorSnippet(nested.message, secrets);
    }
  }

  const topCode = obj.code ?? obj.error_code ?? obj.errorCode;
  const topStatus =
    obj.status ?? obj.statusCode ?? obj.httpStatus ?? obj.http_status;
  if (isInternalOr5xxCode(topCode) || isHttp5xxCode(topStatus)) {
    const label = topCode ?? `HTTP ${topStatus}`;
    const detail =
      typeof obj.message === "string" && obj.message.trim().length > 0
        ? `: ${obj.message}`
        : "";
    return summarizeErrorSnippet(`${label}${detail}`, secrets);
  }

  return null;
}

export function detectMcpToolPayloadError(result, secrets = []) {
  if (!result || typeof result !== "object") {
    return null;
  }

  if (result.structuredContent !== undefined) {
    const structuredReason = detectErrorObjectReason(result.structuredContent, secrets);
    if (structuredReason) {
      return structuredReason;
    }
  }

  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      if (typeof item?.text !== "string") continue;
      const trimmed = item.text.trim();
      if (!trimmed) continue;

      if (trimmed.startsWith("{")) {
        try {
          const parsed = JSON.parse(trimmed);
          const parsedReason = detectErrorObjectReason(parsed, secrets);
          if (parsedReason) {
            return parsedReason;
          }
        } catch {
          // Fall through to raw text inspection for non-JSON text.
        }
      }

      if (
        /\bINTERNAL_ERROR\b/.test(trimmed) ||
        /\b(?:HTTP|status(?:\s+code)?)\s*[:=]?\s*5\d{2}\b/i.test(trimmed) ||
        /\b50[0234]\s+(?:Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)\b/i.test(
          trimmed
        )
      ) {
        return summarizeErrorSnippet(trimmed, secrets);
      }
    }
  }

  return null;
}

export async function checkMcpDiscovery({
  mcpUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  expectedTools,
  protocolVersion = MCP_PROTOCOL_VERSION,
  apiKey = process.env.DOS_API_KEY,
  allowCustomAuthHost = false,
  deepMcp = false,
  mcpProbes = SAFE_READ_ONLY_MCP_PROBES,
}) {
  const startMs = performance.now();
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
    const discoveryOk = missing.length === 0 && extra.length === 0;

    let deepProbesReport = null;
    let deepProbesOk = true;
    if (deepMcp) {
      const liveToolSet = new Set(liveTools);
      const maxProbes = SAFE_READ_ONLY_MCP_PROBES.length;
      const selectedProbes = [];
      for (const probe of mcpProbes) {
        assertReadOnlyMcpTool(probe.name);
        if (liveToolSet.has(probe.name)) {
          selectedProbes.push(probe);
        }
        if (selectedProbes.length >= maxProbes) break;
      }

      const probeResults = [];
      const calledTools = [];
      for (const probe of selectedProbes) {
        assertReadOnlyMcpTool(probe.name);
        calledTools.push(probe.name);
        const probeStartMs = performance.now();
        try {
          const callStep = await sendMcpStep({
            fetchImpl,
            mcpUrl,
            protocolVersion,
            sessionId,
            apiKey: normalizedApiKey,
            secrets,
            payload: {
              jsonrpc: "2.0",
              id: nextId++,
              method: "tools/call",
              params: {
                name: probe.name,
                arguments: probe.arguments,
              },
            },
            timeoutMs,
            stepLabel: `tools/call(${probe.name})`,
            expectJsonRpc: true,
          });
          sessionId = callStep.sessionId;
          lastHttpStatus = callStep.httpStatus;
          lastContentType = callStep.contentType;
          const result = callStep.envelope?.result;
          const isError = result?.isError === true;
          const hasPayload =
            Boolean(result) &&
            typeof result === "object" &&
            (Array.isArray(result.content) || result.structuredContent !== undefined);

          if (!hasPayload) {
            probeResults.push({
              name: probe.name,
              ok: false,
              status: "fail",
              httpStatus: callStep.httpStatus,
              duration_ms: measureDurationMs(probeStartMs),
              isError: false,
              error: `MCP tools/call(${probe.name}) missing content or structuredContent`,
            });
          } else if (isError) {
            const firstText = Array.isArray(result.content)
              ? result.content.find((c) => typeof c?.text === "string")?.text ?? ""
              : "";
            const fallbackStructured =
              !firstText && result.structuredContent !== undefined
                ? JSON.stringify(result.structuredContent)
                : "";
            const snippet = summarizeErrorSnippet(firstText || fallbackStructured, secrets);
            probeResults.push({
              name: probe.name,
              ok: false,
              status: "fail",
              httpStatus: callStep.httpStatus,
              duration_ms: measureDurationMs(probeStartMs),
              isError: true,
              error: `MCP tools/call(${probe.name}) returned isError=true${snippet ? `: ${snippet}` : ""}`,
            });
          } else {
            const payloadError = detectMcpToolPayloadError(result, secrets);
            if (payloadError) {
              probeResults.push({
                name: probe.name,
                ok: false,
                status: "fail",
                httpStatus: callStep.httpStatus,
                duration_ms: measureDurationMs(probeStartMs),
                isError: false,
                error: `MCP tools/call(${probe.name}) returned error payload: ${payloadError}`,
              });
            } else {
              probeResults.push({
                name: probe.name,
                ok: true,
                status: "pass",
                httpStatus: callStep.httpStatus,
                duration_ms: measureDurationMs(probeStartMs),
                isError: false,
                error: null,
              });
            }
          }
        } catch (probeErr) {
          probeResults.push({
            name: probe.name,
            ok: false,
            status: "error",
            httpStatus:
              probeErr && typeof probeErr === "object" && "httpStatus" in probeErr
                ? probeErr.httpStatus
                : null,
            duration_ms: measureDurationMs(probeStartMs),
            isError: false,
            error: redactSecrets(
              probeErr instanceof Error ? probeErr.message : String(probeErr),
              secrets
            ),
          });
        }
      }

      const forbiddenToolsCalled = calledTools.filter((name) =>
        FORBIDDEN_MCP_TOOLS.has(name)
      );
      deepProbesOk =
        probeResults.length > 0 &&
        forbiddenToolsCalled.length === 0 &&
        probeResults.every((p) => p.ok);

      deepProbesReport = {
        enabled: true,
        ok: deepProbesOk,
        totalCount: probeResults.length,
        passedCount: probeResults.filter((p) => p.ok).length,
        calledTools,
        forbiddenToolsCalled,
        probes: probeResults,
      };
    }

    const ok = discoveryOk && (!deepMcp || deepProbesOk);
    const status = !discoveryOk ? "drift" : ok ? "pass" : "fail";

    return sanitizeReportValue(
      {
        ok,
        status,
        url: mcpUrl,
        httpStatus: lastHttpStatus,
        duration_ms: measureDurationMs(startMs),
        sessionIdReceived: Boolean(sessionId),
        responseContentType: lastContentType || null,
        serverProtocolVersion,
        expectedCount: expectedList.length,
        liveCount: liveTools.length,
        missing,
        extra,
        liveTools,
        ...(deepProbesReport ? { deepProbes: deepProbesReport } : {}),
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
        duration_ms: measureDurationMs(startMs),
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
    deep = false,
    deepMcp = false,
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
          duration_ms: 0,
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
          duration_ms: 0,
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

  const startMs = performance.now();
  const tasks = [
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
      deepMcp,
    }),
  ];
  if (deep) {
    tasks.push(
      checkDeepRestProbes({
        baseUrl: validatedBaseUrl,
        timeoutMs,
        fetchImpl,
        apiKey: normalizedApiKey ?? "",
        allowCustomAuthHost,
      })
    );
  }

  const [rest, mcp, probes] = await Promise.all(tasks);
  const probesOk = probes
    ? Object.values(probes).every((probe) => probe.ok)
    : true;

  return sanitizeReportValue(
    {
      ok: rest.ok && mcp.ok && probesOk,
      mode: offline ? "loopback" : "live",
      checkedAt: new Date().toISOString(),
      duration_ms: measureDurationMs(startMs),
      rest,
      mcp,
      ...(probes ? { probes } : {}),
    },
    secrets
  );
}

export function resolveMatrixTargets({ envMatrix, targetsJson, targets } = {}) {
  const hasEnvMatrix = envMatrix !== undefined && envMatrix !== null && envMatrix !== "";
  const hasTargetsJson = targetsJson !== undefined && targetsJson !== null && targetsJson !== "";
  const hasTargets = Array.isArray(targets);

  const sourcesCount = [hasEnvMatrix, hasTargetsJson, hasTargets].filter(Boolean).length;
  if (sourcesCount === 0) {
    throw new CliUsageError(
      "Matrix mode requires --env-matrix <prod,beta> or --targets <json>"
    );
  }
  if (sourcesCount > 1) {
    throw new CliUsageError(
      "Cannot combine --env-matrix with --targets; specify only one target source"
    );
  }

  if (hasEnvMatrix) {
    const rawItems = Array.isArray(envMatrix)
      ? envMatrix
      : String(envMatrix).split(",");
    if (rawItems.length === 0) {
      throw new CliUsageError("--env-matrix requires at least one environment name (prod, beta)");
    }
    const resolved = [];
    const seen = new Set();
    for (const rawItem of rawItems) {
      const name = String(rawItem ?? "").trim().toLowerCase();
      if (!name || !Object.prototype.hasOwnProperty.call(ENVIRONMENT_PRESETS, name)) {
        const allowed = Object.keys(ENVIRONMENT_PRESETS).join(", ");
        throw new CliUsageError(
          `Unknown environment '${String(rawItem ?? "").trim()}' in --env-matrix (allowed: ${allowed})`
        );
      }
      if (!seen.has(name)) {
        seen.add(name);
        resolved.push({ ...ENVIRONMENT_PRESETS[name] });
      }
    }
    return resolved;
  }

  let parsedTargets = targets;
  if (hasTargetsJson) {
    try {
      parsedTargets = JSON.parse(String(targetsJson));
    } catch {
      throw new CliUsageError("--targets must be valid JSON array of { name, baseUrl, mcpUrl }");
    }
  }

  if (!Array.isArray(parsedTargets) || parsedTargets.length === 0) {
    throw new CliUsageError("--targets must be a non-empty JSON array of { name, baseUrl, mcpUrl }");
  }

  return parsedTargets.map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new CliUsageError(`--targets[${idx}] must be an object with name, baseUrl, mcpUrl`);
    }
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const baseUrl = typeof entry.baseUrl === "string" ? entry.baseUrl.trim() : "";
    const mcpUrl = typeof entry.mcpUrl === "string" ? entry.mcpUrl.trim() : "";
    if (!name || !baseUrl || !mcpUrl) {
      throw new CliUsageError(
        `--targets[${idx}] requires non-empty string fields: name, baseUrl, mcpUrl`
      );
    }
    return { name, baseUrl, mcpUrl };
  });
}

export async function runSmokeMatrix(options = {}) {
  const {
    envMatrix,
    targetsJson,
    targets,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    offline = false,
    repoRoot = REPO_ROOT,
    fetchImpl = globalThis.fetch,
    apiKey = process.env.DOS_API_KEY,
    allowCustomAuthHost = false,
    deep = true,
    deepMcp = true,
  } = options;

  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`--timeout-ms must be a positive integer (got ${timeoutMs})`);
  }

  const normalizedApiKey = normalizeApiKey(apiKey);
  const secrets = normalizedApiKey ? [normalizedApiKey] : [];
  const rawTargets = resolveMatrixTargets({ envMatrix, targetsJson, targets });

  // Validate all targets strictly before issuing any network requests.
  const validatedTargets = rawTargets.map((target) => {
    const validatedBaseUrl = validateEndpointUrl(
      target.baseUrl,
      `target '${target.name}' baseUrl`,
      { requireLoopback: offline, extraSecrets: secrets }
    );
    const validatedMcpUrl = validateEndpointUrl(
      target.mcpUrl,
      `target '${target.name}' mcpUrl`,
      { requireLoopback: offline, extraSecrets: secrets }
    );
    if (normalizedApiKey) {
      assertTrustedAuthEndpoint(validatedBaseUrl, allowCustomAuthHost);
      assertTrustedAuthEndpoint(validatedMcpUrl, allowCustomAuthHost);
    }
    return {
      name: target.name,
      baseUrl: validatedBaseUrl,
      mcpUrl: validatedMcpUrl,
    };
  });

  const expectedOpenApi = loadExpectedOpenApiOperations(repoRoot);
  const expectedMcp = loadExpectedMcpTools(repoRoot);

  const environments = [];
  for (const target of validatedTargets) {
    const envStartMs = performance.now();
    const tasks = [
      checkRestOpenApi({
        baseUrl: target.baseUrl,
        timeoutMs,
        fetchImpl,
        expectedOperations: expectedOpenApi.operations,
        apiKey: normalizedApiKey ?? "",
        allowCustomAuthHost,
      }),
      checkMcpDiscovery({
        mcpUrl: target.mcpUrl,
        timeoutMs,
        fetchImpl,
        expectedTools: expectedMcp.tools,
        protocolVersion: expectedMcp.protocolVersion,
        apiKey: normalizedApiKey ?? "",
        allowCustomAuthHost,
        deepMcp,
      }),
    ];
    if (deep) {
      tasks.push(
        checkDeepRestProbes({
          baseUrl: target.baseUrl,
          timeoutMs,
          fetchImpl,
          apiKey: normalizedApiKey ?? "",
          allowCustomAuthHost,
        })
      );
    }

    const [rest, mcp, probes] = await Promise.all(tasks);
    const probesOk = probes
      ? Object.values(probes).every((probe) => probe.ok)
      : true;
    const envOk = rest.ok && mcp.ok && probesOk;

    environments.push({
      name: target.name,
      baseUrl: target.baseUrl,
      mcpUrl: target.mcpUrl,
      ok: envOk,
      duration_ms: measureDurationMs(envStartMs),
      rest,
      mcp,
      probes: probes ?? null,
    });
  }

  const overallOk = environments.length > 0 && environments.every((env) => env.ok);

  return sanitizeReportValue(
    {
      ok: overallOk,
      overallOk,
      mode: offline ? "loopback-matrix" : "live-matrix",
      generatedAt: new Date().toISOString(),
      environments,
    },
    secrets
  );
}

function escapeMarkdownCell(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function formatProbeStatusCell(probe) {
  if (!probe) return "SKIP";
  return probe.ok ? "PASS" : probe.status.toUpperCase();
}

function formatCatalogCell(probes) {
  if (!probes?.catalogSearch && !probes?.catalogOversizedQ) return "SKIP";
  const search = probes.catalogSearch;
  const oversized = probes.catalogOversizedQ;
  if (search?.ok && oversized?.ok) {
    return search.degraded ? "PASS (degraded/no-store)" : "PASS";
  }
  if (search && !search.ok) {
    return search.degraded ? "FAIL (missing no-store)" : "FAIL";
  }
  return "FAIL (oversized q)";
}

function formatMcpCell(mcp) {
  if (!mcp) return "ERROR";
  const base = `${mcp.status.toUpperCase()} (${mcp.liveCount}/${mcp.expectedCount})`;
  if (mcp.deepProbes?.enabled) {
    return `${mcp.ok ? "PASS" : mcp.status.toUpperCase()} (${mcp.liveCount}/${mcp.expectedCount}, ${mcp.deepProbes.passedCount}/${mcp.deepProbes.totalCount} calls)`;
  }
  return base;
}

export function formatMatrixMarkdown(matrixReport, extraSecrets = []) {
  const badge = matrixReport.overallOk ? "PASS" : "FAIL";
  const lines = [
    `## Multi-Environment Contract & Live Smoke Matrix: ${badge}`,
    "",
    `- **Mode:** \`${matrixReport.mode}\``,
    `- **Generated at:** \`${matrixReport.generatedAt}\``,
    "",
    "| Environment | OpenAPI 37 Ops | Catalog q/degraded | Case Law | Templates | HS Codes | EvidencePack | MCP 22 Tools | Latency (ms) | Status |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | ---: | --- |",
  ];

  const details = [];
  for (const env of matrixReport.environments ?? []) {
    const restCell = `${env.rest.status.toUpperCase()} (${env.rest.liveCount}/${env.rest.expectedCount})`;
    const catalogCell = formatCatalogCell(env.probes);
    const caseLawCell = formatProbeStatusCell(env.probes?.caseLaw);
    const templatesCell = formatProbeStatusCell(env.probes?.templates);
    const hsCodesCell = formatProbeStatusCell(env.probes?.hsCodes);
    const evidencePackCell = formatProbeStatusCell(env.probes?.evidencePack);
    const mcpCell = formatMcpCell(env.mcp);
    const statusCell = env.ok ? "PASS" : "FAIL";

    lines.push(
      `| \`${escapeMarkdownCell(env.name)}\` | ${escapeMarkdownCell(restCell)} | ${escapeMarkdownCell(catalogCell)} | ${escapeMarkdownCell(caseLawCell)} | ${escapeMarkdownCell(templatesCell)} | ${escapeMarkdownCell(hsCodesCell)} | ${escapeMarkdownCell(evidencePackCell)} | ${escapeMarkdownCell(mcpCell)} | ${env.duration_ms ?? 0} | **${statusCell}** |`
    );

    if (!env.ok) {
      if (env.rest?.error) {
        details.push(`- **${env.name} REST error:** \`${env.rest.error}\``);
      }
      if (env.rest?.missing?.length > 0) {
        details.push(
          `- **${env.name} REST missing (${env.rest.missing.length}):** ${env.rest.missing.map((r) => `\`${r}\``).join(", ")}`
        );
      }
      if (env.rest?.extra?.length > 0) {
        details.push(
          `- **${env.name} REST extra (${env.rest.extra.length}):** ${env.rest.extra.map((r) => `\`${r}\``).join(", ")}`
        );
      }
      if (env.probes) {
        for (const [probeName, probe] of Object.entries(env.probes)) {
          if (probe && !probe.ok) {
            details.push(
              `- **${env.name} ${probeName}:** \`${probe.error ?? "failed"}\``
            );
          }
        }
      }
      if (env.mcp?.error) {
        details.push(`- **${env.name} MCP error:** \`${env.mcp.error}\``);
      }
      if (env.mcp?.missing?.length > 0) {
        details.push(
          `- **${env.name} MCP missing (${env.mcp.missing.length}):** ${env.mcp.missing.map((t) => `\`${t}\``).join(", ")}`
        );
      }
      if (env.mcp?.extra?.length > 0) {
        details.push(
          `- **${env.name} MCP extra (${env.mcp.extra.length}):** ${env.mcp.extra.map((t) => `\`${t}\``).join(", ")}`
        );
      }
      if (env.mcp?.deepProbes?.probes) {
        for (const p of env.mcp.deepProbes.probes) {
          if (!p.ok) {
            details.push(
              `- **${env.name} MCP tools/call(${p.name}):** \`${p.error ?? "failed"}\``
            );
          }
        }
      }
    }
  }

  if (details.length > 0) {
    lines.push("", "### Failure & Drift Details", "", ...details);
  }

  return `${redactSecrets(lines.join("\n"), extraSecrets)}\n`;
}

export function formatMatrixTextReport(matrixReport, extraSecrets = []) {
  const lines = [
    `DOS/Luat Multi-Environment Contract Smoke Matrix (${matrixReport.mode}) — ${matrixReport.overallOk ? "PASS" : "FAIL"}`,
    `Generated at: ${matrixReport.generatedAt}`,
  ];

  for (const env of matrixReport.environments ?? []) {
    lines.push(
      "",
      `[${env.name}] ${env.ok ? "PASS" : "FAIL"} (${env.duration_ms ?? 0}ms)`,
      `  REST OpenAPI: ${env.rest.status.toUpperCase()} (${env.rest.liveCount}/${env.rest.expectedCount}) — ${env.rest.url}`,
      `  MCP Discovery: ${env.mcp.status.toUpperCase()} (${env.mcp.liveCount}/${env.mcp.expectedCount}) — ${env.mcp.url}`
    );
    if (env.probes) {
      lines.push(
        `  Catalog q/degraded: ${formatCatalogCell(env.probes)}`,
        `  Case Law: ${formatProbeStatusCell(env.probes.caseLaw)} (${env.probes.caseLaw?.duration_ms ?? 0}ms)`,
        `  Templates: ${formatProbeStatusCell(env.probes.templates)} (${env.probes.templates?.duration_ms ?? 0}ms)`,
        `  HS Codes: ${formatProbeStatusCell(env.probes.hsCodes)} (${env.probes.hsCodes?.duration_ms ?? 0}ms)`,
        `  EvidencePack: ${formatProbeStatusCell(env.probes.evidencePack)} (${env.probes.evidencePack?.duration_ms ?? 0}ms)`
      );
    }
    if (env.mcp?.deepProbes?.enabled) {
      lines.push(
        `  MCP Deep Calls: ${env.mcp.deepProbes.ok ? "PASS" : "FAIL"} (${env.mcp.deepProbes.passedCount}/${env.mcp.deepProbes.totalCount})`
      );
    }
  }

  return redactSecrets(lines.join("\n"), extraSecrets);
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
  if (report.mcp.deepProbes?.enabled) {
    lines.push(
      `  MCP Deep Calls: ${report.mcp.deepProbes.ok ? "PASS" : "FAIL"} (${report.mcp.deepProbes.passedCount}/${report.mcp.deepProbes.totalCount})`
    );
    for (const p of report.mcp.deepProbes.probes ?? []) {
      if (!p.ok) {
        lines.push(`    - ${p.name}: ${p.error ?? "failed"}`);
      }
    }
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
  if (report.mcp.deepProbes?.probes) {
    for (const p of report.mcp.deepProbes.probes) {
      if (!p.ok) {
        details.push(
          `- **MCP tools/call(${p.name}):** \`${p.error ?? "failed"}\``
        );
      }
    }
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
  const markdown = Array.isArray(report?.environments)
    ? formatMatrixMarkdown(report, extraSecrets)
    : formatMarkdownSummary(report, extraSecrets);
  appendFileSync(summaryPath, markdown, "utf8");
  return true;
}

export const HELP_TEXT = `Usage: node scripts/smoke-live-contract.mjs [options]

Verify live REST OpenAPI and MCP 2025-03-26 tool contract parity against DOS/Luat specs
(docs/openapi-v1.yaml and mcp/tools.json); optionally uses DOS_API_KEY for authenticated endpoints.

Options:
  --base-url <url>          REST v1 base URL (default: ${DEFAULT_BASE_URL})
  --mcp-url <url>           Streamable HTTP MCP URL (default: ${DEFAULT_MCP_URL})
  --env-matrix <list>       Comma-separated environments to probe (prod, beta)
  --targets <json>          JSON array of { name, baseUrl, mcpUrl } matrix targets
  --deep                    Run strictly read-only deep REST probes (default on in matrix mode)
  --deep-mcp                Run up to ${SAFE_READ_ONLY_MCP_PROBES.length} safe read-only MCP tools/call probes (default on in matrix mode)
  --timeout-ms <n>          Per-request timeout in ms (default: ${DEFAULT_TIMEOUT_MS})
  --allow-custom-auth-host  Allow sending DOS_API_KEY to non-default custom hosts
  --json                    Emit machine-readable JSON report to stdout
  --markdown                Emit Markdown table summary to stdout
  --offline                 Offline mode: verify local specs (or loopback URLs only)
  --help, -h                Show this help message

Environment:
  DOS_API_KEY          Optional Bearer API key (trimmed; omitted when empty)`;

export function parseCliArgs(argv) {
  const opts = {
    baseUrl: DEFAULT_BASE_URL,
    mcpUrl: DEFAULT_MCP_URL,
    envMatrix: null,
    targetsJson: null,
    deep: false,
    deepMcp: false,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    allowCustomAuthHost: false,
    json: false,
    markdown: false,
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
    if (arg === "--markdown") {
      opts.markdown = true;
      continue;
    }
    if (arg === "--deep") {
      opts.deep = true;
      continue;
    }
    if (arg === "--deep-mcp") {
      opts.deepMcp = true;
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

    if (
      key === "--base-url" ||
      key === "--mcp-url" ||
      key === "--timeout-ms" ||
      key === "--env-matrix" ||
      key === "--targets"
    ) {
      if (value === undefined) {
        const next = argv[++i];
        if (next === undefined || next.startsWith("--")) {
          throw new CliUsageError(`${key} requires a value`);
        }
        value = next;
      }
      if (key === "--base-url") {
        opts.baseUrl = value;
        opts.hasCustomBaseUrl = true;
      } else if (key === "--mcp-url") {
        opts.mcpUrl = value;
        opts.hasCustomMcpUrl = true;
      } else if (key === "--env-matrix") {
        opts.envMatrix = value;
      } else if (key === "--targets") {
        opts.targetsJson = value;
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

  const isMatrixMode = opts.envMatrix !== null || opts.targetsJson !== null;
  if (isMatrixMode) {
    const matrixReport = sanitizeReportValue(
      await runSmokeMatrix({
        envMatrix: opts.envMatrix,
        targetsJson: opts.targetsJson,
        timeoutMs: opts.timeoutMs,
        offline: opts.offline,
        allowCustomAuthHost: opts.allowCustomAuthHost,
        apiKey: rawApiKey,
        deep: true,
        deepMcp: true,
      }),
      secrets
    );
    appendGithubStepSummary(matrixReport, process.env.GITHUB_STEP_SUMMARY, secrets);

    if (opts.json) {
      console.log(JSON.stringify(matrixReport, null, 2));
    } else if (opts.markdown) {
      process.stdout.write(formatMatrixMarkdown(matrixReport, secrets));
    } else {
      console.log(formatMatrixTextReport(matrixReport, secrets));
    }

    return matrixReport.overallOk ? 0 : 1;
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
  } else if (opts.markdown) {
    process.stdout.write(formatMarkdownSummary(report, secrets));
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
      process.exitCode =
        err && typeof err === "object" && typeof err.exitCode === "number"
          ? err.exitCode
          : 1;
    });
}
