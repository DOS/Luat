/**
 * Zero-dependency MCP 2025-03-26 (22 canonical tools) & 37-op REST v1 parity catalog,
 * VS Code / Cursor / Windsurf MCP configuration generators & validators, and
 * Streamable HTTP JSON-RPC 2.0 MCP client for `examples/vscode-extension`.
 *
 * Synced 1:1 with `mcp/tools.json`, `mcp/configs/vscode.json`, `mcp/configs/cursor.json`,
 * and `docs/openapi-v1.yaml`.
 *
 * @license Apache-2.0
 */

import {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  DosLawApiError,
  isAllowedEndpointUrl,
  redactSecrets,
} from "./client.mjs";

export const DEFAULT_MCP_URL = "https://api.dos.ai/mcp/law";
export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const EXTENSION_VERSION = "0.55.0";

const HARDCODED_SECRET_RE = /\bdos_sk_(?!REPLACE_ME\b)[A-Za-z0-9_-]{16,}\b/;
const RETIRED_HOST_LITERAL = ["law", "dos", "ai"].join(".");
const FORBIDDEN_TENANT_KEY = ["tenant", "org", "id"].join("_");
const RETIRED_HOST_RE = new RegExp(`\\b${RETIRED_HOST_LITERAL.replaceAll(".", "\\.")}\\b`, "i");
const FORBIDDEN_TENANT_RE = new RegExp(`\\b${FORBIDDEN_TENANT_KEY}\\b`);

/**
 * Exact 22 canonical MCP tool names exposed at `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`),
 * synced 1:1 with `mcp/tools.json`.
 */
export const CANONICAL_MCP_TOOLS = Object.freeze([
  "search_laws",
  "get_article",
  "get_law_as_of",
  "check_effectiveness",
  "compare_versions",
  "get_related_laws",
  "get_recent_changes",
  "get_wiki_topic",
  "verify_citation",
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "search_precedents",
  "get_precedent",
  "search_templates",
  "get_template",
  "check_business_risk",
  "check_invoice_vendor_risk",
  "search_hs_codes",
  "get_hs_tariff",
  "search_procedures",
  "get_procedure",
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
]);

const CANONICAL_MCP_TOOL_SET = new Set(CANONICAL_MCP_TOOLS);

/**
 * Logical grouping of all 22 canonical MCP tools for VS Code / Cursor docs & QuickPick menus.
 */
export const MCP_TOOL_GROUPS = Object.freeze([
  Object.freeze({
    group: "Core Statutory & Bitemporal Search",
    tools: Object.freeze([
      "search_laws",
      "get_article",
      "get_law_as_of",
      "check_effectiveness",
      "compare_versions",
      "get_related_laws",
      "get_recent_changes",
      "get_wiki_topic",
    ]),
  }),
  Object.freeze({
    group: "Citation Verification, Obligations & Regulatory Impact",
    tools: Object.freeze([
      "verify_citation",
      "check_obligations",
      "subscribe_changes",
      "assess_regulatory_impact",
    ]),
  }),
  Object.freeze({
    group: "Supreme Court Precedents (Án lệ TANDTC) & Legal Templates",
    tools: Object.freeze([
      "search_precedents",
      "get_precedent",
      "search_templates",
      "get_template",
    ]),
  }),
  Object.freeze({
    group: "Business Risk & E-Invoice Vendor Risk",
    tools: Object.freeze(["check_business_risk", "check_invoice_vendor_risk"]),
  }),
  Object.freeze({
    group: "Vietnam HS Nomenclature & 21-Regime FTA Tariffs",
    tools: Object.freeze(["search_hs_codes", "get_hs_tariff"]),
  }),
  Object.freeze({
    group: "DVCQG Administrative Procedures (TTHC) & Legal-Basis Drift",
    tools: Object.freeze(["search_procedures", "get_procedure"]),
  }),
  Object.freeze({
    group: "2026–2027 Deterministic Tax & VAT Cutover Screeners",
    tools: Object.freeze(["screen_decree_141", "screen_decree_441", "check_vat_2027", "check_pit_bhxh_2026"]),
  }),
]);

/**
 * Exact 37 canonical REST v1 operations synced 1:1 with `docs/openapi-v1.yaml`
 * under `https://api.dos.ai/v1/law`.
 */
export const CANONICAL_REST_OPERATIONS = Object.freeze([
  Object.freeze({ operationId: "searchLaws", method: "POST", path: "/search", mcpTool: "search_laws" }),
  Object.freeze({ operationId: "getArticle", method: "GET", path: "/article", mcpTool: "get_article" }),
  Object.freeze({ operationId: "getLawAsOf", method: "GET", path: "/as-of", mcpTool: "get_law_as_of" }),
  Object.freeze({ operationId: "checkEffectiveness", method: "POST", path: "/effectiveness", mcpTool: "check_effectiveness" }),
  Object.freeze({ operationId: "compareVersions", method: "POST", path: "/compare", mcpTool: "compare_versions" }),
  Object.freeze({ operationId: "getRelatedLaws", method: "POST", path: "/related", mcpTool: "get_related_laws" }),
  Object.freeze({ operationId: "getRecentChanges", method: "POST", path: "/recent-changes", mcpTool: "get_recent_changes" }),
  Object.freeze({ operationId: "browseCatalog", method: "GET", path: "/catalog", mcpTool: null }),
  Object.freeze({ operationId: "getWikiTopic", method: "POST", path: "/wiki/topics", mcpTool: "get_wiki_topic" }),
  Object.freeze({ operationId: "getWikiTopicBySlug", method: "GET", path: "/wiki/topics/{slug}", mcpTool: "get_wiki_topic" }),
  Object.freeze({ operationId: "verifyCitation", method: "POST", path: "/citations/verify", mcpTool: "verify_citation" }),
  Object.freeze({ operationId: "checkObligations", method: "POST", path: "/compliance/obligations", mcpTool: "check_obligations" }),
  Object.freeze({ operationId: "assessRegulatoryImpact", method: "POST", path: "/compliance/impact", mcpTool: "assess_regulatory_impact" }),
  Object.freeze({ operationId: "subscribeChanges", method: "POST", path: "/watch/subscriptions", mcpTool: "subscribe_changes" }),
  Object.freeze({ operationId: "listWatchSubscriptions", method: "GET", path: "/watch/subscriptions", mcpTool: null }),
  Object.freeze({ operationId: "deleteWatchSubscription", method: "DELETE", path: "/watch/subscriptions/{id}", mcpTool: null }),
  Object.freeze({ operationId: "submitFeedback", method: "POST", path: "/feedback", mcpTool: null }),
  Object.freeze({ operationId: "listAnnotations", method: "GET", path: "/annotations", mcpTool: null }),
  Object.freeze({ operationId: "createAnnotation", method: "POST", path: "/annotations", mcpTool: null }),
  Object.freeze({ operationId: "deleteAnnotation", method: "DELETE", path: "/annotations/{id}", mcpTool: null }),
  Object.freeze({ operationId: "getEntitlements", method: "GET", path: "/entitlements", mcpTool: null }),
  Object.freeze({ operationId: "checkBusinessRisk", method: "POST", path: "/risk/lookup", mcpTool: "check_business_risk" }),
  Object.freeze({ operationId: "checkInvoiceVendorRisk", method: "POST", path: "/risk/invoice-check", mcpTool: "check_invoice_vendor_risk" }),
  Object.freeze({ operationId: "listMstWatchlist", method: "GET", path: "/risk/watchlist", mcpTool: null }),
  Object.freeze({ operationId: "addMstWatchlistItems", method: "POST", path: "/risk/watchlist", mcpTool: null }),
  Object.freeze({ operationId: "deleteMstWatchlistItem", method: "DELETE", path: "/risk/watchlist/{id}", mcpTool: null }),
  Object.freeze({ operationId: "createBusinessRiskCorrection", method: "POST", path: "/risk/corrections", mcpTool: null }),
  Object.freeze({ operationId: "searchCaseLawPrecedents", method: "GET", path: "/case-law", mcpTool: "search_precedents" }),
  Object.freeze({ operationId: "getCaseLawPrecedent", method: "GET", path: "/case-law/{slug}", mcpTool: "get_precedent" }),
  Object.freeze({ operationId: "listTemplates", method: "GET", path: "/templates", mcpTool: "search_templates" }),
  Object.freeze({ operationId: "getTemplateById", method: "GET", path: "/templates/{id}", mcpTool: "get_template" }),
  Object.freeze({ operationId: "downloadTemplateDocx", method: "GET", path: "/templates/{id}/docx", mcpTool: null }),
  Object.freeze({ operationId: "searchHsCodes", method: "GET", path: "/hs-codes", mcpTool: "search_hs_codes" }),
  Object.freeze({ operationId: "getHsCodeDetail", method: "GET", path: "/hs-codes/{code}", mcpTool: "get_hs_tariff" }),
  Object.freeze({ operationId: "calculateHsTariff", method: "POST", path: "/hs-codes/calculate", mcpTool: "get_hs_tariff" }),
  Object.freeze({ operationId: "searchProcedures", method: "GET", path: "/procedures", mcpTool: "search_procedures" }),
  Object.freeze({ operationId: "getProcedure", method: "GET", path: "/procedures/{codeOrSlug}", mcpTool: "get_procedure" }),
]);

/**
 * Validates and normalizes the DOS MCP Streamable HTTP endpoint URL.
 * Strictly pinned to `https://api.dos.ai`, `https://beta-api.dos.ai`, or local loopback HTTP
 * without embedded credentials, query strings, or fragments.
 */
export function validateMcpUrl(raw = DEFAULT_MCP_URL) {
  const candidate =
    typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : DEFAULT_MCP_URL;
  if (!isAllowedEndpointUrl(candidate)) {
    throw new Error(
      "Invalid DOS Law mcpUrl: must target https://api.dos.ai, https://beta-api.dos.ai, or local loopback http://127.0.0.1 / http://localhost without embedded credentials."
    );
  }
  const parsed = new URL(candidate);
  if (parsed.search || parsed.hash) {
    throw new Error("Invalid DOS Law mcpUrl: query strings and fragments are not permitted.");
  }
  return candidate.replace(/\/+$/, "");
}

/**
 * Returns true if `toolName` is one of the 22 canonical DOS Legal MCP tools.
 */
export function isCanonicalMcpTool(toolName) {
  return typeof toolName === "string" && CANONICAL_MCP_TOOL_SET.has(toolName);
}

/**
 * Recursively checks whether an argument payload contains a server-bound tenant identifier key.
 */
export function containsForbiddenTenantField(value, depth = 0) {
  if (depth > 8 || !value || typeof value !== "object") {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsForbiddenTenantField(item, depth + 1));
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === FORBIDDEN_TENANT_KEY || k === "tenantOrgId") {
      return true;
    }
    if (containsForbiddenTenantField(v, depth + 1)) {
      return true;
    }
  }
  return false;
}

/**
 * Generates a canonical VS Code `.vscode/mcp.json` config matching `mcp/configs/vscode.json`.
 */
export function buildVsCodeMcpConfig({ mcpUrl = DEFAULT_MCP_URL } = {}) {
  const url = validateMcpUrl(mcpUrl);
  return {
    inputs: [
      {
        id: "dos_api_key",
        type: "promptString",
        description: "DOS.AI API Key (dos_sk_...) from https://luat.app/api-mcp",
        password: true,
      },
    ],
    servers: {
      "dos-law": {
        type: "http",
        url,
        headers: {
          Authorization: "Bearer ${input:dos_api_key}",
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        },
      },
    },
  };
}

/**
 * Generates a canonical Cursor `.cursor/mcp.json` config matching `mcp/configs/cursor.json`.
 */
export function buildCursorMcpConfig({ mcpUrl = DEFAULT_MCP_URL } = {}) {
  const url = validateMcpUrl(mcpUrl);
  return {
    mcpServers: {
      "dos-law": {
        url,
        transport: "streamable-http",
        headers: {
          Authorization: "Bearer ${env:DOS_API_KEY}",
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        },
      },
    },
  };
}

/**
 * Generates a canonical Windsurf MCP config (`mcp_config.json`) matching `mcp/configs/windsurf.json`.
 */
export function buildWindsurfMcpConfig({ mcpUrl = DEFAULT_MCP_URL } = {}) {
  const url = validateMcpUrl(mcpUrl);
  return {
    mcpServers: {
      "dos-law": {
        serverUrl: url,
        headers: {
          Authorization: "Bearer ${env:DOS_API_KEY}",
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        },
      },
    },
  };
}

/**
 * Offline validator for VS Code, Cursor, or Windsurf MCP JSON configs.
 * Enforces canonical HTTPS endpoint, `MCP-Protocol-Version: 2025-03-26`, placeholder auth,
 * zero hardcoded `dos_sk_` keys, zero retired hosts, and zero server-bound tenant fields.
 */
export function validateIdeMcpConfig(config, target = "vscode") {
  const errors = [];
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return { valid: false, errors: ["MCP config must be a JSON object."] };
  }

  const raw = JSON.stringify(config);
  if (RETIRED_HOST_RE.test(raw)) {
    errors.push("MCP config references a retired DOS host (must use https://api.dos.ai/mcp/law).");
  }
  if (HARDCODED_SECRET_RE.test(raw)) {
    errors.push("MCP config appears to contain a hardcoded dos_sk_ API key.");
  }
  if (FORBIDDEN_TENANT_RE.test(raw)) {
    errors.push("MCP config must never expose a server-bound tenant identifier.");
  }

  if (target === "vscode") {
    const server = config.servers?.["dos-law"];
    if (!server || typeof server !== "object") {
      errors.push('VS Code MCP config missing servers["dos-law"].');
    } else {
      if (server.type !== "http") {
        errors.push('VS Code servers["dos-law"].type must be "http".');
      }
      try {
        validateMcpUrl(server.url);
      } catch (err) {
        errors.push(err.message);
      }
      if (server.headers?.["MCP-Protocol-Version"] !== MCP_PROTOCOL_VERSION) {
        errors.push(`MCP-Protocol-Version must be "${MCP_PROTOCOL_VERSION}".`);
      }
      if (
        typeof server.headers?.Authorization !== "string" ||
        !server.headers.Authorization.includes("${input:dos_api_key}")
      ) {
        errors.push('VS Code Authorization header must use "Bearer ${input:dos_api_key}".');
      }
    }
    const inputDef = Array.isArray(config.inputs)
      ? config.inputs.find((item) => item?.id === "dos_api_key")
      : null;
    if (!inputDef || inputDef.type !== "promptString" || inputDef.password !== true) {
      errors.push('VS Code MCP config must declare password-masked input "dos_api_key".');
    }
  } else if (target === "cursor") {
    const server = config.mcpServers?.["dos-law"];
    if (!server || typeof server !== "object") {
      errors.push('Cursor MCP config missing mcpServers["dos-law"].');
    } else {
      if (server.transport !== "streamable-http") {
        errors.push('Cursor mcpServers["dos-law"].transport must be "streamable-http".');
      }
      try {
        validateMcpUrl(server.url);
      } catch (err) {
        errors.push(err.message);
      }
      if (server.headers?.["MCP-Protocol-Version"] !== MCP_PROTOCOL_VERSION) {
        errors.push(`MCP-Protocol-Version must be "${MCP_PROTOCOL_VERSION}".`);
      }
      if (
        typeof server.headers?.Authorization !== "string" ||
        !server.headers.Authorization.includes("${env:DOS_API_KEY}")
      ) {
        errors.push('Cursor Authorization header must use "Bearer ${env:DOS_API_KEY}".');
      }
    }
  } else if (target === "windsurf") {
    const server = config.mcpServers?.["dos-law"];
    if (!server || typeof server !== "object") {
      errors.push('Windsurf MCP config missing mcpServers["dos-law"].');
    } else {
      try {
        validateMcpUrl(server.serverUrl);
      } catch (err) {
        errors.push(err.message);
      }
      if (server.headers?.["MCP-Protocol-Version"] !== MCP_PROTOCOL_VERSION) {
        errors.push(`MCP-Protocol-Version must be "${MCP_PROTOCOL_VERSION}".`);
      }
      if (
        typeof server.headers?.Authorization !== "string" ||
        !server.headers.Authorization.includes("${env:DOS_API_KEY}")
      ) {
        errors.push('Windsurf Authorization header must use "Bearer ${env:DOS_API_KEY}".');
      }
    }
  } else {
    errors.push(`Unsupported IDE target "${String(target)}": expected vscode, cursor, or windsurf.`);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Parses Server-Sent Events (`text/event-stream`) frames returned by Streamable HTTP MCP servers
 * and extracts the matching JSON-RPC 2.0 response envelope, ignoring server-to-client requests
 * and notifications.
 */
export function parseSseJsonRpcResponse(rawText, expectedId) {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return null;
  }
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = normalized.split("\n\n");
  const responses = [];

  for (const block of blocks) {
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).replace(/^ /, ""));
      }
    }
    if (dataLines.length === 0) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const msg = JSON.parse(payload);
      if (msg && typeof msg === "object" && !Array.isArray(msg)) {
        // Ignore server-to-client requests (`method` present) and notifications (`id` absent)
        if (!("method" in msg) && "id" in msg && ("result" in msg || "error" in msg)) {
          responses.push(msg);
        }
      }
    } catch {
      // Ignore malformed SSE frame
    }
  }

  if (responses.length === 0) {
    return null;
  }
  if (expectedId !== undefined) {
    return responses.find((m) => m.id === expectedId) ?? null;
  }
  return responses[responses.length - 1];
}

/**
 * Creates a zero-dependency Streamable HTTP MCP 2025-03-26 JSON-RPC 2.0 client
 * targeting `https://api.dos.ai/mcp/law` (or loopback mock server in offline tests).
 */
export function createDosMcpClient({
  mcpUrl = DEFAULT_MCP_URL,
  apiKey = "",
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  clientName = "dos-law-vscode",
  clientVersion = EXTENSION_VERSION,
} = {}) {
  const normalizedUrl = validateMcpUrl(mcpUrl);
  const trimmedKey = typeof apiKey === "string" ? apiKey.trim() : "";

  if (typeof fetchImpl !== "function") {
    throw new Error("A Fetch API implementation is required.");
  }

  let nextId = 1;
  let sessionId = null;

  async function sendRpcPayload(payload, { isNotification = false } = {}) {
    if (!isAllowedEndpointUrl(normalizedUrl)) {
      throw new DosLawApiError("Blocked MCP request to disallowed endpoint URL.", {
        code: "SSRF_BLOCKED",
      });
    }

    const headers = {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
    };
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }
    if (sessionId) {
      headers["Mcp-Session-Id"] = sessionId;
    }

    let response;
    try {
      response = await fetchImpl(normalizedUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const safeMsg = redactSecrets(err?.message || String(err), [trimmedKey]);
      throw new DosLawApiError(`DOS Law MCP network error: ${safeMsg}`, {
        code: "NETWORK_ERROR",
      });
    }

    const requestId = response.headers?.get?.("x-request-id") ?? null;
    const returnedSession = response.headers?.get?.("mcp-session-id");
    if (returnedSession) {
      sessionId = returnedSession;
    }

    const contentType = (response.headers?.get?.("content-type") ?? "").toLowerCase();
    const rawText = await response.text();

    if (isNotification && response.ok && (response.status === 202 || response.status === 204 || rawText.trim().length === 0)) {
      return null;
    }

    let parsed = null;
    if (contentType.includes("text/event-stream") || /^(?:event|data):/m.test(rawText.trim())) {
      parsed = parseSseJsonRpcResponse(rawText, payload.id);
    } else if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errCode = parsed?.error?.code ?? `HTTP_${response.status}`;
      const rawErrMsg =
        parsed?.error?.message || rawText.slice(0, 300) || `HTTP ${response.status}`;
      const safeMsg = redactSecrets(rawErrMsg, [trimmedKey]);
      throw new DosLawApiError(`DOS Law MCP error (${response.status} ${errCode}): ${safeMsg}`, {
        status: response.status,
        code: String(errCode),
        requestId,
      });
    }

    if (isNotification) {
      return null;
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new DosLawApiError("DOS Law MCP server returned invalid JSON-RPC payload.", {
        status: response.status,
        code: "INVALID_RESPONSE",
        requestId,
      });
    }

    if ("error" in parsed && parsed.error) {
      const safeMsg = redactSecrets(parsed.error.message || "MCP JSON-RPC error", [trimmedKey]);
      throw new DosLawApiError(
        `DOS Law MCP JSON-RPC error (${parsed.error.code ?? "UNKNOWN"}): ${safeMsg}`,
        {
          status: response.status,
          code: String(parsed.error.code ?? "MCP_RPC_ERROR"),
          requestId,
        }
      );
    }

    if (!("result" in parsed) || parsed.id !== payload.id) {
      throw new DosLawApiError(
        "DOS Law MCP server returned malformed JSON-RPC response (missing result or mismatched id).",
        {
          status: response.status,
          code: "INVALID_RESPONSE",
          requestId,
        }
      );
    }

    return parsed.result;
  }

  async function rpc(method, params = undefined) {
    const id = nextId++;
    const payload = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };
    return sendRpcPayload(payload, { isNotification: false });
  }

  async function notify(method, params = undefined) {
    const payload = {
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    };
    return sendRpcPayload(payload, { isNotification: true });
  }

  return {
    mcpUrl: normalizedUrl,
    restBaseUrl: DEFAULT_BASE_URL,
    protocolVersion: MCP_PROTOCOL_VERSION,
    canonicalTools: CANONICAL_MCP_TOOLS,

    async initialize() {
      const result = await rpc("initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: {
          name: clientName,
          version: clientVersion,
        },
      });
      await notify("notifications/initialized");
      return result;
    },

    async listTools() {
      const result = await rpc("tools/list", {});
      const tools = Array.isArray(result?.tools) ? result.tools : [];
      return {
        ...result,
        tools,
        canonicalParityCount: tools.filter((t) => isCanonicalMcpTool(t?.name)).length,
      };
    },

    async callTool(name, args = {}) {
      if (!isCanonicalMcpTool(name)) {
        throw new Error(
          `Unknown MCP tool "${String(name ?? "")}": must be one of the 22 canonical DOS Legal MCP tools.`
        );
      }
      if (!args || typeof args !== "object" || Array.isArray(args)) {
        throw new Error("MCP tool arguments must be a plain JSON object.");
      }
      if (containsForbiddenTenantField(args)) {
        throw new Error(
          "Forbidden parameter: server-bound tenant identity is derived from Bearer token and must never be passed in tool arguments."
        );
      }
      return rpc("tools/call", {
        name,
        arguments: args,
      });
    },
  };
}
