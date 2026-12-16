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
const MAX_ERROR_SNIPPET_CHARS = 240;
const MAX_MCP_TOOL_PAGES = 20;

export function redactSecrets(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/dos_sk_[A-Za-z0-9_.-]+/g, "dos_sk_[REDACTED]")
    .replace(/Bearer\s+(?!\[REDACTED\])\S+/gi, "Bearer [REDACTED]")
    .replace(
      /(authorization\s*[:=]\s*)(?!Bearer\s+\[REDACTED\])(?!\[REDACTED\])\S+/gi,
      "$1[REDACTED]"
    );
}

function summarizeErrorSnippet(rawText) {
  const cleaned = redactSecrets(String(rawText ?? ""))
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

export function validateEndpointUrl(rawUrl, label = "Endpoint URL", options = {}) {
  const { requireLoopback = false } = options;
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new Error(`${label} must be a non-empty URL`);
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`${label} is not a valid URL: ${redactSecrets(rawUrl)}`);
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

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err && typeof err === "object" && err.name === "AbortError") {
      throw new Error(`Request timed out after ${timeoutMs}ms (${url})`);
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Network error requesting ${url}: ${redactSecrets(message)}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkRestOpenApi({
  baseUrl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  expectedOperations,
}) {
  const discoveryUrl = joinEndpointPath(baseUrl, "/openapi.json");
  const expectedList = Array.from(new Set(expectedOperations)).sort((a, b) =>
    a.localeCompare(b)
  );

  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      discoveryUrl,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      },
      timeoutMs
    );

    const rawBody = await response.text();
    if (response.status !== 200) {
      const snippet = summarizeErrorSnippet(rawBody);
      return {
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
      };
    }

    let doc;
    try {
      doc = JSON.parse(rawBody);
    } catch {
      return {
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
      };
    }

    if (
      !doc ||
      typeof doc !== "object" ||
      Array.isArray(doc) ||
      !doc.paths ||
      typeof doc.paths !== "object" ||
      Array.isArray(doc.paths)
    ) {
      return {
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
      };
    }

    const basePathname = new URL(baseUrl).pathname;
    const liveOperations = extractOpenApiOperations(doc, [basePathname]);
    const { missing, extra } = diffExpectedVsLive(expectedList, liveOperations);
    const ok = missing.length === 0 && extra.length === 0;

    return {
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
    };
  } catch (err) {
    return {
      ok: false,
      status: "error",
      url: discoveryUrl,
      httpStatus: null,
      expectedCount: expectedList.length,
      liveCount: 0,
      missing: expectedList,
      extra: [],
      liveOperations: [],
      error: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

function buildMcpHeaders(protocolVersion, sessionId) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": protocolVersion,
  };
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
      headers: buildMcpHeaders(protocolVersion, sessionId),
      body: JSON.stringify(payload),
    },
    timeoutMs
  );

  const nextSessionId = response.headers.get("mcp-session-id")?.trim() || sessionId;
  const contentType = response.headers.get("content-type") ?? "";
  const rawBody = await response.text();

  if (!response.ok) {
    const snippet = summarizeErrorSnippet(rawBody);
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
  try {
    if (contentType.toLowerCase().includes("text/event-stream")) {
      envelope = parseSseJsonRpc(rawBody, payload.id);
    } else {
      envelope = JSON.parse(rawBody);
    }
  } catch (parseErr) {
    const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
    const err = new Error(`MCP ${stepLabel} returned invalid response payload: ${msg}`);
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
    const code = envelope.error.code ?? "unknown";
    const msg = redactSecrets(String(envelope.error.message ?? "JSON-RPC error"));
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
}) {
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

    return {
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
    };
  } catch (err) {
    return {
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
      error: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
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
  } = options;

  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`--timeout-ms must be a positive integer (got ${timeoutMs})`);
  }

  const expectedOpenApi = loadExpectedOpenApiOperations(repoRoot);
  const expectedMcp = loadExpectedMcpTools(repoRoot);

  const requireLoopback = offline && (hasCustomBaseUrl || hasCustomMcpUrl);
  const validatedBaseUrl = validateEndpointUrl(baseUrl, "--base-url", {
    requireLoopback,
  });
  const validatedMcpUrl = validateEndpointUrl(mcpUrl, "--mcp-url", {
    requireLoopback,
  });

  if (offline && !hasCustomBaseUrl && !hasCustomMcpUrl) {
    return {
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
    };
  }

  const [rest, mcp] = await Promise.all([
    checkRestOpenApi({
      baseUrl: validatedBaseUrl,
      timeoutMs,
      fetchImpl,
      expectedOperations: expectedOpenApi.operations,
    }),
    checkMcpDiscovery({
      mcpUrl: validatedMcpUrl,
      timeoutMs,
      fetchImpl,
      expectedTools: expectedMcp.tools,
      protocolVersion: expectedMcp.protocolVersion,
    }),
  ]);

  return {
    ok: rest.ok && mcp.ok,
    mode: offline ? "loopback" : "live",
    checkedAt: new Date().toISOString(),
    rest,
    mcp,
  };
}

export function formatTextReport(report) {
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

  return lines.join("\n");
}

export function formatMarkdownSummary(report) {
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

  return `${lines.join("\n")}\n`;
}

export function appendGithubStepSummary(
  report,
  summaryPath = process.env.GITHUB_STEP_SUMMARY
) {
  if (typeof summaryPath !== "string" || summaryPath.trim().length === 0) {
    return false;
  }
  appendFileSync(summaryPath, formatMarkdownSummary(report), "utf8");
  return true;
}

export const HELP_TEXT = `Usage: node scripts/smoke-live-contract.mjs [options]

Verify live REST OpenAPI and MCP 2025-03-26 tool contract parity against DOS/Luat specs
(docs/openapi-v1.yaml and mcp/tools.json) without requiring API secrets.

Options:
  --base-url <url>     REST v1 base URL (default: ${DEFAULT_BASE_URL})
  --mcp-url <url>      Streamable HTTP MCP URL (default: ${DEFAULT_MCP_URL})
  --timeout-ms <n>     Per-request timeout in ms (default: ${DEFAULT_TIMEOUT_MS})
  --json               Emit machine-readable JSON report to stdout
  --offline            Offline mode: verify local specs (or loopback URLs only)
  --help, -h           Show this help message`;

export function parseCliArgs(argv) {
  const opts = {
    baseUrl: DEFAULT_BASE_URL,
    mcpUrl: DEFAULT_MCP_URL,
    timeoutMs: DEFAULT_TIMEOUT_MS,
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
  const opts = parseCliArgs(argv);
  if (opts.help) {
    console.log(HELP_TEXT);
    return 0;
  }

  const report = await runSmokeCheck(opts);
  appendGithubStepSummary(report);

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatTextReport(report));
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
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(redactSecrets(err instanceof Error ? err.message : String(err)));
      process.exitCode = 1;
    });
}
