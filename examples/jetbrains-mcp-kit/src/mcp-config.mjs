/**
 * JetBrains AI Assistant / Junie MCP configuration catalog (all 22 canonical DOS Legal Core tools)
 * and offline validators for JetBrains MCP JSON, External Tools XML, and Live Templates XML.
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import { DEFAULT_DOS_MCP_URL, MCP_PROTOCOL_VERSION, validateDosMcpUrl } from "./security.mjs";

const HARDCODED_SECRET_RE = /\bdos_sk_(?!REPLACE_ME\b)[A-Za-z0-9_-]{16,}\b/;
const NON_CANONICAL_DOS_HOST_RE = /https?:\/\/(?!api\.dos\.ai(?:\/|$)|beta-api\.dos\.ai(?:\/|$))[a-z0-9.-]+\.dos\.ai\b/i;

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
]);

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
    group: "Vietnam HS Nomenclature & FTA Tariffs",
    tools: Object.freeze(["search_hs_codes", "get_hs_tariff"]),
  }),
  Object.freeze({
    group: "DVCQG Administrative Procedures (TTHC)",
    tools: Object.freeze(["search_procedures", "get_procedure"]),
  }),
]);

/**
 * Validates a JetBrains AI Assistant / Junie MCP JSON config object.
 * Ensures strict pinning to `https://api.dos.ai/mcp/law`, `MCP-Protocol-Version: 2025-03-26`,
 * placeholder env-var Authorization header (never a hardcoded `dos_sk_` key), and zero retired hosts.
 */
export function validateJetBrainsMcpConfig(config) {
  const errors = [];
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return { valid: false, errors: ["MCP config must be a JSON object"] };
  }

  const raw = JSON.stringify(config);
  if (NON_CANONICAL_DOS_HOST_RE.test(raw)) {
    errors.push("MCP config references a non-canonical *.dos.ai host (must use https://api.dos.ai/mcp/law)");
  }
  if (HARDCODED_SECRET_RE.test(raw)) {
    errors.push("MCP config appears to contain a hardcoded dos_sk_ API key");
  }

  const server = config.mcpServers?.["dos-law"];
  if (!server || typeof server !== "object") {
    errors.push('Missing mcpServers["dos-law"] server definition');
  } else {
    try {
      const normalized = validateDosMcpUrl(server.url);
      if (normalized !== DEFAULT_DOS_MCP_URL) {
        errors.push(`mcpServers["dos-law"].url must target ${DEFAULT_DOS_MCP_URL}`);
      }
    } catch (err) {
      errors.push(err.message);
    }

    const headers = server.headers;
    if (!headers || typeof headers !== "object") {
      errors.push('Missing mcpServers["dos-law"].headers');
    } else {
      if (headers["MCP-Protocol-Version"] !== MCP_PROTOCOL_VERSION) {
        errors.push(`MCP-Protocol-Version must be "${MCP_PROTOCOL_VERSION}"`);
      }
      const auth = headers.Authorization;
      if (typeof auth !== "string" || !auth.includes("${DOS_API_KEY}")) {
        errors.push('Authorization header must reference "Bearer ${DOS_API_KEY}" placeholder');
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function checkCommonXmlHygiene(xmlText, label) {
  const errors = [];
  if (typeof xmlText !== "string" || !xmlText.trim()) {
    return [`${label} must be a non-empty XML string`];
  }
  if (!xmlText.trim().startsWith("<?xml ")) {
    errors.push(`${label} must begin with an XML declaration`);
  }
  if (NON_CANONICAL_DOS_HOST_RE.test(xmlText)) {
    errors.push(`${label} references a non-canonical *.dos.ai host (must use https://api.dos.ai)`);
  }
  if (HARDCODED_SECRET_RE.test(xmlText)) {
    errors.push(`${label} appears to contain a hardcoded dos_sk_ API key`);
  }
  return errors;
}

/**
 * Validates JetBrains External Tools XML (`DOS_Law_Tools.xml`).
 */
export function validateJetBrainsExternalToolsXml(xmlText) {
  const errors = checkCommonXmlHygiene(xmlText, "External Tools XML");
  if (!/<toolSet\s+name="[^"]+">/.test(xmlText) || !xmlText.includes("</toolSet>")) {
    errors.push("External Tools XML must define a balanced <toolSet name=\"...\"> root element");
  }
  if (!xmlText.includes("$FilePath$") || !xmlText.includes("$ProjectFileDir$")) {
    errors.push("External Tools XML must reference JetBrains $FilePath$ and $ProjectFileDir$ macros");
  }
  if (!xmlText.includes("$DOS_LAW_KIT_DIR$/src/audit-file.mjs")) {
    errors.push("External Tools XML must invoke $DOS_LAW_KIT_DIR$/src/audit-file.mjs");
  }
  if (!xmlText.includes("$FILE_PATH$:$LINE$:$COLUMN$")) {
    errors.push("External Tools XML must define clickable $FILE_PATH$:$LINE$:$COLUMN$ output filter");
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates JetBrains Live Templates XML (`DOS_Law_Vietnamese_ELI.xml`).
 */
export function validateJetBrainsLiveTemplatesXml(xmlText) {
  const errors = checkCommonXmlHygiene(xmlText, "Live Templates XML");
  if (!/<templateSet\s+group="[^"]+">/.test(xmlText) || !xmlText.includes("</templateSet>")) {
    errors.push('Live Templates XML must define a balanced <templateSet group="..."> root element');
  }
  for (const requiredAbbr of ["vnlaw", "vnnd", "vnndart", "vntt", "vnvbhn", "vntthc", "vnhs", "vndisclaimer"]) {
    if (!xmlText.includes(`name="${requiredAbbr}"`)) {
      errors.push(`Live Templates XML missing required template "${requiredAbbr}"`);
    }
  }
  if (!xmlText.includes("https://dichvucong.gov.vn/")) {
    errors.push("Live Templates XML must reference official https://dichvucong.gov.vn/ portal URL");
  }
  if (!xmlText.includes("https://luat.app/")) {
    errors.push("Live Templates XML must reference official https://luat.app/ portal URL");
  }
  return { valid: errors.length === 0, errors };
}
