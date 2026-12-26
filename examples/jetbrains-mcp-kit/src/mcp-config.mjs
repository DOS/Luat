/**
 * JetBrains AI Assistant / Junie MCP configuration catalog (all 22 canonical DOS Legal Core tools)
 * and offline validators for JetBrains MCP JSON, External Tools XML, and Live Templates XML.
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import {
  DEFAULT_DOS_MCP_URL,
  MCP_PROTOCOL_VERSION,
  validateCanonicalUriSyntax,
  validateDosMcpUrl,
} from "./security.mjs";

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
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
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
  Object.freeze({
    group: "2026–2027 Deterministic Tax & VAT Cutover Screeners",
    tools: Object.freeze(["screen_decree_141", "screen_decree_441", "check_vat_2027", "check_pit_bhxh_2026"]),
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

function decodeXmlEntities(str) {
  return String(str ?? "")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replaceAll("&#10;", "\n");
}

/**
 * Parses JetBrains `<template name="..." value="...">` entries and expands each template's
 * `<variable name="..." defaultValue="..." />` defaults for canonical URI verification.
 */
export function expandLiveTemplateDefaults(xmlText) {
  const expanded = {};
  const templateRe = /<template\s+name="([^"]+)"\s+value="([^"]+)"[^>]*>([\s\S]*?)<\/template>/g;
  const varRe = /<variable\s+name="([^"]+)"[^>]*defaultValue="([^"]*)"[^>]*\/>/g;
  let match;
  while ((match = templateRe.exec(xmlText)) !== null) {
    const name = match[1];
    let value = decodeXmlEntities(match[2]).replaceAll("$END$", "");
    const body = match[3];
    const vars = new Map();
    let vMatch;
    varRe.lastIndex = 0;
    while ((vMatch = varRe.exec(body)) !== null) {
      const rawDefault = decodeXmlEntities(vMatch[2]).replace(/^"|"$/g, "");
      vars.set(vMatch[1], rawDefault);
    }
    for (const [varName, defaultVal] of vars.entries()) {
      value = value.replaceAll(`$${varName}$`, defaultVal);
    }
    expanded[name] = value;
  }
  return expanded;
}

/**
 * Validates JetBrains Live Templates XML (`DOS_Law_Vietnamese_ELI.xml`),
 * including verifying that all ELI/AKN URI templates expand to valid Canonical URIs by default.
 */
export function validateJetBrainsLiveTemplatesXml(xmlText) {
  const errors = checkCommonXmlHygiene(xmlText, "Live Templates XML");
  if (!/<templateSet\s+group="[^"]+">/.test(xmlText) || !xmlText.includes("</templateSet>")) {
    errors.push('Live Templates XML must define a balanced <templateSet group="..."> root element');
  }
  for (const requiredAbbr of [
    "vnlaw",
    "vnbl",
    "vnnd",
    "vnndart",
    "vnndcl",
    "vntt",
    "vnqd",
    "vnnq",
    "vnvbhn",
    "vntthc",
    "vnhs",
    "vndisclaimer",
  ]) {
    if (!xmlText.includes(`name="${requiredAbbr}"`)) {
      errors.push(`Live Templates XML missing required template "${requiredAbbr}"`);
    }
  }
  const expanded = expandLiveTemplateDefaults(xmlText);
  for (const uriAbbr of [
    "vnlaw",
    "vnbl",
    "vnnd",
    "vnndart",
    "vnndcl",
    "vntt",
    "vnqd",
    "vnnq",
    "vnvbhn",
  ]) {
    if (uriAbbr in expanded) {
      const err = validateCanonicalUriSyntax(expanded[uriAbbr]);
      if (err) {
        errors.push(`Live template "${uriAbbr}" default expansion "${expanded[uriAbbr]}" is invalid: ${err}`);
      }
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
