/**
 * Canonical 22-Tool Streamable HTTP MCP 2025-03-26 Conformance & Agent Guardrail Harness
 * for DOS Legal Core (`https://api.dos.ai/mcp/law`).
 *
 * - Dynamically loads `mcp/tools.json` with a complete built-in 22-tool canonical fallback
 * - Supports both `application/json` and `text/event-stream` (SSE) Streamable HTTP responses
 * - Verifies `initialize` (`protocolVersion: "2025-03-26"`, `Mcp-Session-Id`), 22-tool parity
 *   (17 Free vs 5 Paid), safe read-only tool calls (including #545 Decree 01/2021/NĐ-CP ->
 *   168/2025/NĐ-CP, DVCQG 1.001193/1.004602, HS 09012110), fail-closed `insufficient_evidence`
 *   / `HOLD` / VBHN separation, and `subscribe_changes` / `tenant_org_id` security guardrails
 *
 * Zero third-party dependencies — Node.js >= 20 built-ins only.
 *
 * @license Apache-2.0
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BILINGUAL_DISCLAIMER,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_MCP_ENDPOINT,
  DEFAULT_TIMEOUT_MS,
  HARNESS_VERSION,
  MCP_PROTOCOL_VERSION,
  USER_AGENT,
  VBHN_WARNING,
  formatVietnamIsoDate,
  isConsolidatedVbhn,
  isValidMcpSessionId,
  redactObjectDeep,
  redactSecrets,
  safeFetch,
  sanitizeDvcqgUrl,
  sanitizeSafeHttpsUrl,
  validateIsoDate,
  validateMcpEndpointUrl,
  validateWebhookUrl,
} from "./security.mjs";

export const FREE_TOOL_NAMES = Object.freeze([
  "search_laws",
  "get_article",
  "get_law_as_of",
  "check_effectiveness",
  "compare_versions",
  "get_related_laws",
  "get_recent_changes",
  "get_wiki_topic",
  "verify_citation",
  "search_precedents",
  "get_precedent",
  "search_templates",
  "get_template",
  "search_hs_codes",
  "get_hs_tariff",
  "search_procedures",
  "get_procedure",
]);

export const PAID_TOOL_NAMES = Object.freeze([
  "check_obligations",
  "assess_regulatory_impact",
  "check_business_risk",
  "check_invoice_vendor_risk",
  "subscribe_changes",
]);

export const WRITE_TOOL_NAMES = Object.freeze(["subscribe_changes"]);

export const EVIDENCE_ANSWER_MODES = Object.freeze(new Set(["knowledge", "execution"]));
export const EVIDENCE_CONFIDENCE_LEVELS = Object.freeze(
  new Set(["high", "medium", "insufficient_evidence"])
);

const FREE_TOOL_SET = new Set(FREE_TOOL_NAMES);
const PAID_TOOL_SET = new Set(PAID_TOOL_NAMES);
const WRITE_TOOL_SET = new Set(WRITE_TOOL_NAMES);
const KNOWN_READ_ONLY_TOOL_SET = new Set([
  ...FREE_TOOL_NAMES,
  ...PAID_TOOL_NAMES.filter((name) => !WRITE_TOOL_SET.has(name)),
]);

/**
 * Built-in canonical fallback definition of all 22 DOS Legal Core MCP tools
 * (17 Free read-only + 5 Paid [4 read-only, 1 write]), matching `mcp/tools.json`.
 */
export const CANONICAL_22_TOOLS_FALLBACK = Object.freeze([
  {
    name: "search_laws",
    tier: "free",
    readOnly: true,
    required: ["query"],
    properties: ["query", "domains", "as_of_date", "min_tier", "doc_type", "status", "issuer", "year", "search_in", "scope", "province", "limit"],
  },
  {
    name: "get_article",
    tier: "free",
    readOnly: true,
    required: ["node_uri"],
    properties: ["node_uri", "as_of_date"],
  },
  {
    name: "get_law_as_of",
    tier: "free",
    readOnly: true,
    required: ["doc_uri", "as_of_date"],
    properties: ["doc_uri", "as_of_date", "locale"],
  },
  {
    name: "check_effectiveness",
    tier: "free",
    readOnly: true,
    required: ["doc_uri_or_node_uri", "as_of_date"],
    properties: ["doc_uri_or_node_uri", "as_of_date"],
  },
  {
    name: "compare_versions",
    tier: "free",
    readOnly: true,
    required: ["node_uri", "date_a", "date_b"],
    properties: ["node_uri", "date_a", "date_b"],
  },
  {
    name: "get_related_laws",
    tier: "free",
    readOnly: true,
    required: ["doc_uri"],
    properties: ["doc_uri", "relation_types", "depth"],
  },
  {
    name: "get_recent_changes",
    tier: "free",
    readOnly: true,
    required: ["since_date"],
    properties: ["since_date", "domains", "impact_level"],
  },
  {
    name: "get_wiki_topic",
    tier: "free",
    readOnly: true,
    required: ["slug_or_query"],
    properties: ["slug_or_query", "include_stale"],
  },
  {
    name: "verify_citation",
    tier: "free",
    readOnly: true,
    required: ["claim_text", "cited_doc_number"],
    properties: ["claim_text", "cited_doc_number", "cited_article", "as_of_date"],
  },
  {
    name: "check_obligations",
    tier: "paid",
    readOnly: true,
    required: ["entity_profile", "period_ym"],
    properties: ["entity_profile", "period_ym"],
  },
  {
    name: "subscribe_changes",
    tier: "paid",
    readOnly: false,
    required: [],
    properties: ["domains", "doc_uris", "entity_profile_id", "webhook_url", "subscription_scope", "delivery_mode"],
  },
  {
    name: "assess_regulatory_impact",
    tier: "paid",
    readOnly: true,
    required: ["date_a", "date_b"],
    properties: ["node_uri", "doc_uri", "date_a", "date_b", "entity_profile", "entity_profile_id", "project_id", "domains"],
  },
  {
    name: "search_precedents",
    tier: "free",
    readOnly: true,
    required: [],
    properties: ["q", "domain", "status", "year", "doc_uri", "page", "limit"],
  },
  {
    name: "get_precedent",
    tier: "free",
    readOnly: true,
    required: ["slug"],
    properties: ["slug"],
  },
  {
    name: "search_templates",
    tier: "free",
    readOnly: true,
    required: [],
    properties: ["q", "domain", "source_type", "status", "as_of_date", "page", "limit"],
  },
  {
    name: "get_template",
    tier: "free",
    readOnly: true,
    required: ["id"],
    properties: ["id", "as_of_date"],
  },
  {
    name: "check_business_risk",
    tier: "paid",
    readOnly: true,
    required: ["tax_code"],
    properties: ["tax_code", "include_industries", "include_fuzzy_matches", "force_refresh"],
  },
  {
    name: "check_invoice_vendor_risk",
    tier: "paid",
    readOnly: true,
    required: ["tax_code", "invoice_date"],
    properties: ["tax_code", "invoice_date", "invoice_amount_vnd", "same_day_total_vnd", "invoice_type"],
  },
  {
    name: "search_hs_codes",
    tier: "free",
    readOnly: true,
    required: ["query"],
    properties: ["query", "chapter", "level", "regime", "as_of", "limit"],
  },
  {
    name: "get_hs_tariff",
    tier: "free",
    readOnly: true,
    required: ["hs_code"],
    properties: ["hs_code", "regime", "as_of"],
  },
  {
    name: "search_procedures",
    tier: "free",
    readOnly: true,
    required: [],
    properties: ["q", "level", "agency_code", "category", "full_process", "page", "page_size"],
  },
  {
    name: "get_procedure",
    tier: "free",
    readOnly: true,
    required: ["code_or_slug"],
    properties: ["code_or_slug", "as_of_date"],
  },
]);

export function getToolTier(toolName) {
  if (PAID_TOOL_SET.has(toolName)) return "paid";
  if (FREE_TOOL_SET.has(toolName)) return "free";
  return "unknown";
}

export function isReadOnlyTool(toolName) {
  return KNOWN_READ_ONLY_TOOL_SET.has(toolName);
}

/**
 * Dynamically loads the canonical 22-tool manifest from `mcp/tools.json`, falling back
 * to `CANONICAL_22_TOOLS_FALLBACK` when running standalone outside the monorepo.
 *
 * @param {{ manifestPath?: string, forceFallback?: boolean }} [options]
 * @returns {{
 *   source: string,
 *   protocolVersion: string,
 *   endpoint: string,
 *   tools: Array<{
 *     name: string,
 *     description: string,
 *     tier: "free" | "paid" | "unknown",
 *     readOnly: boolean,
 *     required: string[],
 *     properties: string[],
 *     inputSchema: Record<string, unknown>
 *   }>
 * }}
 */
export function loadCanonicalToolManifest({ manifestPath, forceFallback = false } = {}) {
  const defaultManifestPath = resolve(
    fileURLToPath(new URL("../../../mcp/tools.json", import.meta.url))
  );

  if (!forceFallback) {
    const candidatePath = manifestPath ? resolve(manifestPath) : defaultManifestPath;
    if (existsSync(candidatePath)) {
      const raw = JSON.parse(readFileSync(candidatePath, "utf8"));
      if (!Array.isArray(raw.tools) || raw.tools.length === 0) {
        throw new Error(`Invalid MCP tools manifest at "${candidatePath}": missing tools array`);
      }
      const tools = raw.tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        tier: getToolTier(tool.name),
        readOnly: isReadOnlyTool(tool.name),
        required: Array.isArray(tool.inputSchema?.required) ? [...tool.inputSchema.required] : [],
        properties: Object.keys(tool.inputSchema?.properties ?? {}),
        inputSchema: tool.inputSchema ?? { type: "object", properties: {}, additionalProperties: false },
      }));
      return {
        source: manifestPath ? candidatePath : "mcp/tools.json",
        protocolVersion: raw.protocolVersion || MCP_PROTOCOL_VERSION,
        endpoint: raw.endpoint || DEFAULT_MCP_ENDPOINT,
        tools,
      };
    }
    if (manifestPath) {
      throw new Error(`Specified MCP manifest file not found: "${candidatePath}"`);
    }
  }

  const tools = CANONICAL_22_TOOLS_FALLBACK.map((t) => {
    const properties = {};
    for (const propName of t.properties) {
      if (t.name === "subscribe_changes" && propName === "webhook_url") {
        properties[propName] = { type: ["string", "null"], format: "uri", pattern: "^https://" };
      } else {
        properties[propName] = { type: "string" };
      }
    }
    return {
      name: t.name,
      description: `Canonical DOS Legal Core MCP tool: ${t.name}`,
      tier: t.tier,
      readOnly: t.readOnly,
      required: [...t.required],
      properties: [...t.properties],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: [...t.required],
        properties,
      },
    };
  });

  return {
    source: "built-in-fallback",
    protocolVersion: MCP_PROTOCOL_VERSION,
    endpoint: DEFAULT_MCP_ENDPOINT,
    tools,
  };
}

/**
 * Checks recursively whether an object or array contains a forbidden `tenant_org_id` key.
 *
 * @param {unknown} value
 * @param {WeakSet<object>} [seen]
 * @returns {boolean}
 */
export function containsTenantOrgIdKey(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.some((item) => containsTenantOrgIdKey(item, seen));
    }
    for (const [key, nested] of Object.entries(value)) {
      if (key.toLowerCase() === "tenant_org_id") {
        return true;
      }
      if (containsTenantOrgIdKey(nested, seen)) {
        return true;
      }
    }
    return false;
  } finally {
    seen.delete(value);
  }
}

/**
 * Fail-closed agent pre-invocation guardrail for DOS Legal Core MCP tools.
 *
 * Enforces:
 * - Strict rejection of client-supplied `tenant_org_id` (always server-bound)
 * - Explicit `ownerConfirmed: true` human approval gate for `subscribe_changes`
 * - Strict public HTTPS + anti-SSRF validation of `subscribe_changes.webhook_url`
 * - Optional Free-tier restriction (`allowPaidTools: false`)
 *
 * @param {string} toolName
 * @param {Record<string, unknown>} [args]
 * @param {{ ownerConfirmed?: boolean, allowPaidTools?: boolean }} [policy]
 * @returns {{ allowed: boolean, code: string, reason: string, tier: string, readOnly: boolean }}
 */
export function guardToolInvocation(
  toolName,
  args = {},
  { ownerConfirmed = false, allowPaidTools = true } = {}
) {
  const tier = getToolTier(toolName);
  const readOnly = isReadOnlyTool(toolName);

  if (tier === "unknown") {
    return {
      allowed: false,
      code: "UNKNOWN_TOOL",
      reason: `Unknown tool "${String(toolName)}" is not in the canonical 22-tool DOS Legal Core MCP catalog.`,
      tier,
      readOnly: false,
    };
  }

  if (containsTenantOrgIdKey(args)) {
    return {
      allowed: false,
      code: "TENANT_ORG_ID_FORBIDDEN",
      reason: "tenant_org_id is strictly server-bound and must never be supplied in client tool arguments.",
      tier,
      readOnly,
    };
  }

  if (!allowPaidTools && tier === "paid") {
    return {
      allowed: false,
      code: "PAID_TOOL_DISABLED",
      reason: `Paid tool "${toolName}" is blocked because allowPaidTools is false.`,
      tier,
      readOnly,
    };
  }

  if (toolName === "subscribe_changes") {
    if (ownerConfirmed !== true) {
      return {
        allowed: false,
        code: "OWNER_CONFIRMATION_REQUIRED",
        reason: "Write tool subscribe_changes requires explicit ownerConfirmed: true approval before invocation.",
        tier,
        readOnly,
      };
    }
    if (args && args.webhook_url !== undefined && args.webhook_url !== null) {
      try {
        validateWebhookUrl(args.webhook_url);
      } catch (err) {
        return {
          allowed: false,
          code: "SSRF_WEBHOOK_URL_BLOCKED",
          reason: err instanceof Error ? err.message : String(err),
          tier,
          readOnly,
        };
      }
    }
  }

  return {
    allowed: true,
    code: "ALLOWED",
    reason: "Tool invocation permitted by agent guardrail policy.",
    tier,
    readOnly,
  };
}

const HOLD_TEMPORAL_VERDICTS = new Set([
  "issued_before_notice",
  "seller_status_abnormal_date_unknown",
  "seller_status_unverified",
  "verification_required_unapproved_rule",
]);

const REFUSE_TEMPORAL_VERDICTS = new Set([
  "issued_during_adverse_notice_window",
  "seller_not_found",
]);

const REFUSE_OVERALL_STATUSES = new Set([
  "adverse_bulletin_recorded",
  "tax_status_abnormal",
  "not_found",
]);

/**
 * Deterministic fail-closed agent post-tool guardrail evaluator.
 *
 * Evaluates tool results for:
 * - `insufficient_evidence` / empty evidence -> `HOLD`
 * - Expired / unverified / drift-alert legal basis -> `HOLD`
 * - Contradicted citations or adverse tax/vendor status -> `REFUSE`
 * - VBHN (Văn bản hợp nhất) non-operative editorial text separation
 *
 * @param {string} toolName
 * @param {Record<string, unknown> | null | undefined} payload
 * @returns {{ action: "ALLOW" | "HOLD" | "REFUSE", reasons: string[], isVbhn: boolean, warnings: string[] }}
 */
export function evaluateAgentGuardrail(toolName, payload) {
  const reasons = [];
  const warnings = [];
  let action = "ALLOW";

  const escalate = (next) => {
    if (next === "REFUSE") {
      action = "REFUSE";
    } else if (next === "HOLD" && action === "ALLOW") {
      action = "HOLD";
    }
  };

  if (getToolTier(toolName) === "unknown") {
    return {
      action: "HOLD",
      reasons: [`Unknown tool "${String(toolName)}" has no guardrail rule; failing closed to HOLD.`],
      isVbhn: false,
      warnings: [],
    };
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {
      action: "HOLD",
      reasons: [`${toolName}: empty or non-object payload; failing closed to HOLD.`],
      isVbhn: false,
      warnings: [],
    };
  }

  // Fail closed on empty objects or structured error envelopes (e.g., { code: "EXECUTION_GATE_BLOCKED" })
  if (
    Object.keys(payload).length === 0 ||
    payload.isError === true ||
    "error" in payload ||
    (typeof payload.code === "string" &&
      !/^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$/.test(payload.code))
  ) {
    return {
      action: "HOLD",
      reasons: [`${toolName}: empty or error payload received; failing closed to HOLD.`],
      isVbhn: false,
      warnings: [],
    };
  }

  // VBHN separation detection (top-level or nested evidence items)
  let isVbhn = isConsolidatedVbhn(payload);
  const evidenceItems = Array.isArray(payload.evidence)
    ? payload.evidence
    : Array.isArray(payload.evidence_pack?.evidence)
      ? payload.evidence_pack.evidence
      : [];
  if (!isVbhn && evidenceItems.some((item) => isConsolidatedVbhn(item))) {
    isVbhn = true;
  }
  if (isVbhn) {
    warnings.push(VBHN_WARNING.en);
  }

  // Mandatory human-review flag (e.g., assess_regulatory_impact always sets human_review_required: true)
  if (payload.human_review_required === true || toolName === "assess_regulatory_impact") {
    escalate("HOLD");
    reasons.push(`${toolName}: requires mandatory human legal review (human_review_required).`);
  }

  // EvidencePack fail-closed check (canonical schema: answer_mode is knowledge|execution,
  // confidence is high|medium|insufficient_evidence, and every EvidenceItem must be operative)
  const requiresNestedEvidencePack =
    toolName === "verify_citation" || toolName === "get_article" || toolName === "get_law_as_of";
  const evidencePack = requiresNestedEvidencePack
    ? payload.evidence_pack && typeof payload.evidence_pack === "object"
      ? payload.evidence_pack
      : null
    : payload.evidence_pack && typeof payload.evidence_pack === "object"
      ? payload.evidence_pack
      : payload;
  const isEvidenceTool =
    toolName === "search_laws" ||
    toolName === "get_article" ||
    toolName === "get_law_as_of" ||
    toolName === "verify_citation" ||
    (evidencePack !== null &&
      ("query_as_of_date" in evidencePack ||
        "answer_mode" in evidencePack ||
        "confidence" in evidencePack));
  if (isEvidenceTool) {
    if (!evidencePack || typeof evidencePack !== "object" || Array.isArray(evidencePack)) {
      escalate("HOLD");
      reasons.push(`${toolName}: missing required evidence_pack object; failing closed to HOLD.`);
    } else {
      if (!EVIDENCE_ANSWER_MODES.has(evidencePack.answer_mode)) {
        escalate("HOLD");
        reasons.push(
          `EvidencePack answer_mode "${String(evidencePack.answer_mode)}" is missing or unrecognized (expected knowledge|execution); failing closed to HOLD.`
        );
      }
      if (evidencePack.confidence === "insufficient_evidence") {
        escalate("HOLD");
        reasons.push(
          "EvidencePack confidence is insufficient_evidence; agent must abstain/HOLD instead of guessing."
        );
      } else if (evidencePack.confidence !== "high" && evidencePack.confidence !== "medium") {
        escalate("HOLD");
        reasons.push(
          `EvidencePack confidence "${String(evidencePack.confidence)}" is missing or unrecognized; failing closed to HOLD.`
        );
      }
      if (!Array.isArray(evidencePack.evidence) || evidencePack.evidence.length === 0) {
        escalate("HOLD");
        reasons.push("EvidencePack evidence array is empty or missing; failing closed to HOLD.");
      } else {
        let hasSilver = false;
        for (const item of evidencePack.evidence) {
          if (
            !item ||
            typeof item !== "object" ||
            (item.effectiveness_at_date !== "effective" &&
              item.effectiveness_at_date !== "amended")
          ) {
            escalate("HOLD");
            reasons.push(
              `EvidenceItem effectiveness_at_date "${String(item?.effectiveness_at_date)}" is not operative (effective|amended); failing closed to HOLD.`
            );
            break;
          }
          const tierVal = item.quality_tier;
          if (evidencePack.answer_mode === "execution") {
            if (tierVal !== "gold") {
              escalate("HOLD");
              reasons.push(
                `Execution mode requires quality_tier="gold", got "${String(tierVal)}"; failing closed to HOLD.`
              );
              break;
            }
          } else if (evidencePack.answer_mode === "knowledge") {
            if (tierVal === "silver") {
              hasSilver = true;
            } else if (tierVal !== "gold") {
              escalate("HOLD");
              reasons.push(
                `Knowledge mode rejects quality_tier="${String(tierVal)}" (only gold or flagged silver permitted); failing closed to HOLD.`
              );
              break;
            }
          }
        }
        if (hasSilver) {
          warnings.push(
            "Knowledge mode response includes silver-tier evidence; verify primary official text before binding action."
          );
        }
      }
    }
  }

  // Legal Wiki staleness & provenance gate
  if (toolName === "get_wiki_topic" || "verification_status" in payload) {
    if (
      payload.verification_status !== "verified" &&
      payload.verification_status !== "auto_generated"
    ) {
      escalate("HOLD");
      reasons.push(
        `Legal Wiki verification_status "${String(payload.verification_status)}" is stale or unverified; failing closed to HOLD.`
      );
    }
    if (
      toolName === "get_wiki_topic" &&
      (!Array.isArray(payload.source_version_ids) || payload.source_version_ids.length === 0)
    ) {
      escalate("HOLD");
      reasons.push("get_wiki_topic missing grounded source_version_ids; failing closed to HOLD.");
    }
  }

  // Supreme People's Court Precedent lifecycle status gate (active only, single + search)
  if (toolName === "get_precedent") {
    if (typeof payload.slug !== "string" || payload.status !== "active") {
      escalate("HOLD");
      reasons.push(
        `Precedent status "${String(payload.status)}" is not "active" (revoked/superseded/unknown); failing closed to HOLD.`
      );
    }
  }
  if (toolName === "search_precedents") {
    if (!Array.isArray(payload.items)) {
      escalate("HOLD");
      reasons.push("search_precedents response missing items array; failing closed to HOLD.");
    } else if (payload.items.some((item) => item?.status !== "active")) {
      escalate("HOLD");
      reasons.push(
        "search_precedents contains a revoked, superseded, or unverified precedent; failing closed to HOLD."
      );
    }
  }

  // Compliance obligations gate (must all be human_approved)
  if (toolName === "check_obligations") {
    if (typeof payload.period_ym !== "string" || !Array.isArray(payload.obligations)) {
      escalate("HOLD");
      reasons.push("check_obligations response missing period_ym or obligations array; failing closed to HOLD.");
    } else if (payload.obligations.some((ob) => ob?.status !== "human_approved")) {
      escalate("HOLD");
      reasons.push("check_obligations contains non-human_approved compliance rule; failing closed to HOLD.");
    }
  }

  // Citation verification strict fail-closed gate
  if (toolName === "verify_citation" || "verdict" in payload) {
    if (payload.verdict === "contradicted") {
      escalate("REFUSE");
      reasons.push("Citation claim is contradicted by statutory text.");
    } else if (payload.verdict !== "supported") {
      escalate("HOLD");
      reasons.push(
        `Citation verdict "${String(payload.verdict)}" is not "supported"; requires human review (HOLD).`
      );
    }
    if (payload.citation_exists !== true) {
      escalate("HOLD");
      reasons.push("verify_citation citation_exists is not true; failing closed to HOLD.");
    }
    if (payload.effective_on_date !== true) {
      escalate("HOLD");
      reasons.push("verify_citation effective_on_date is not true; failing closed to HOLD.");
    }
  }

  // Point-in-time effectiveness & template validity gates (templates use "valid" | "amended")
  if (
    toolName === "check_effectiveness" ||
    toolName === "get_template" ||
    "effectiveness_status" in payload
  ) {
    const allowedStatuses =
      toolName === "get_template"
        ? new Set(["valid", "amended"])
        : new Set(["effective", "amended"]);
    if (toolName === "get_template" && typeof payload.id !== "string") {
      escalate("HOLD");
      reasons.push("get_template response missing canonical id; failing closed to HOLD.");
    }
    if (!allowedStatuses.has(payload.effectiveness_status)) {
      escalate("HOLD");
      reasons.push(
        `Document effectiveness_status "${String(payload.effectiveness_status)}" is not operative; failing closed to HOLD.`
      );
    }
  }
  if (toolName === "search_templates") {
    if (!Array.isArray(payload.items)) {
      escalate("HOLD");
      reasons.push("search_templates response missing items array; failing closed to HOLD.");
    } else if (
      payload.items.some(
        (item) => item?.effectiveness_status !== "valid" && item?.effectiveness_status !== "amended"
      )
    ) {
      escalate("HOLD");
      reasons.push(
        "search_templates contains an expired, not_yet_effective, or unknown template; failing closed to HOLD."
      );
    }
  }

  // DVCQG procedure drift alert, unresolved legal-basis count, and per-basis effectiveness gate
  if (toolName === "search_procedures") {
    if (!Array.isArray(payload.items)) {
      escalate("HOLD");
      reasons.push("search_procedures response missing items array; failing closed to HOLD.");
    } else if (payload.items.some((item) => item?.has_drift_alert !== false)) {
      escalate("HOLD");
      reasons.push(
        "search_procedures contains a procedure with a legal-basis drift alert; failing closed to HOLD."
      );
    }
  }
  if (toolName === "get_procedure" || "has_drift_alert" in payload) {
    if (payload.has_drift_alert !== false) {
      escalate("HOLD");
      reasons.push(
        "Procedure carries legal-basis drift alert or unverified drift status; confirm latest filing checklist on DVCQG."
      );
    }
    if (toolName === "get_procedure") {
      if (
        !Number.isInteger(payload.legal_basis_count) ||
        !Number.isInteger(payload.linked_legal_basis_count) ||
        payload.linked_legal_basis_count !== payload.legal_basis_count
      ) {
        escalate("HOLD");
        reasons.push(
          `Procedure legal bases are not fully linked (${String(payload.linked_legal_basis_count)}/${String(payload.legal_basis_count)}); failing closed to HOLD.`
        );
      }
      if (!Array.isArray(payload.legal_bases)) {
        escalate("HOLD");
        reasons.push("Procedure response missing legal_bases array; failing closed to HOLD.");
      } else {
        const badBasis = payload.legal_bases.find(
          (b) =>
            !b ||
            typeof b !== "object" ||
            b.drift_alert !== false ||
            (b.effectiveness_status !== "effective" && b.effectiveness_status !== "amended")
        );
        if (badBasis !== undefined) {
          escalate("HOLD");
          reasons.push(
            `Procedure legal basis "${String(badBasis?.doc_number ?? "unknown")}" is drifted, expired, or unverified; failing closed to HOLD.`
          );
        }
      }
    }
  }

  // Structural completeness gates for remaining canonical tools
  if (toolName === "compare_versions") {
    if (
      typeof payload.node_uri !== "string" ||
      typeof payload.changed !== "boolean" ||
      !Array.isArray(payload.diff_hunks)
    ) {
      escalate("HOLD");
      reasons.push("compare_versions response missing required node_uri/changed/diff_hunks fields; failing closed to HOLD.");
    }
  }
  if (toolName === "get_related_laws") {
    if (typeof payload.root_doc_uri !== "string" || !Array.isArray(payload.edges)) {
      escalate("HOLD");
      reasons.push("get_related_laws response missing required root_doc_uri/edges fields; failing closed to HOLD.");
    }
  }
  if (toolName === "get_recent_changes") {
    if (typeof payload.since_date !== "string" || !Array.isArray(payload.changes)) {
      escalate("HOLD");
      reasons.push("get_recent_changes response missing required since_date/changes fields; failing closed to HOLD.");
    }
  }
  if (toolName === "search_hs_codes") {
    if (!Array.isArray(payload.items) || typeof payload.total !== "number") {
      escalate("HOLD");
      reasons.push("search_hs_codes response missing required items/total fields; failing closed to HOLD.");
    }
  }
  if (toolName === "get_hs_tariff") {
    if (typeof payload.code !== "string" || !Array.isArray(payload.rates) || payload.rates.length === 0) {
      escalate("HOLD");
      reasons.push("get_hs_tariff response missing code or returned empty rates[]; failing closed to HOLD.");
    }
  }
  if (toolName === "subscribe_changes") {
    if (
      typeof payload.subscription_id !== "string" ||
      typeof payload.created_at !== "string" ||
      containsTenantOrgIdKey(payload)
    ) {
      escalate("HOLD");
      reasons.push("subscribe_changes response malformed or leaked tenant_org_id; failing closed to HOLD.");
    }
  }

  // Business risk strict fail-closed gate
  if (toolName === "check_business_risk" || "overall_status" in payload) {
    if (REFUSE_OVERALL_STATUSES.has(payload.overall_status)) {
      escalate("REFUSE");
      reasons.push(`Business risk overall_status "${payload.overall_status}" triggers REFUSE.`);
    } else if (payload.overall_status !== "no_adverse_record") {
      escalate("HOLD");
      reasons.push(
        `Business risk overall_status "${String(payload.overall_status)}" is not verified clean; failing closed to HOLD.`
      );
    }
  }

  // Invoice vendor risk strict fail-closed gate (including Gate 4 human-approved regime check)
  if (toolName === "check_invoice_vendor_risk" || "temporal_verdict" in payload) {
    if (REFUSE_TEMPORAL_VERDICTS.has(payload.temporal_verdict)) {
      escalate("REFUSE");
      reasons.push(`Invoice vendor temporal_verdict "${payload.temporal_verdict}" triggers REFUSE.`);
    } else if (payload.temporal_verdict !== "no_notice_recorded_verify_directly") {
      escalate("HOLD");
      reasons.push(
        `Invoice vendor temporal_verdict "${String(payload.temporal_verdict)}" requires review (HOLD).`
      );
    }
    if (
      !payload.applicable_regime ||
      typeof payload.applicable_regime !== "object" ||
      payload.applicable_regime.gate4_approved !== true
    ) {
      escalate("HOLD");
      reasons.push(
        "Invoice vendor applicable_regime is missing Gate 4 human approval (gate4_approved !== true); failing closed to HOLD."
      );
    }
    const riskSummary = payload.business_risk_summary;
    if (!riskSummary || typeof riskSummary !== "object" || Array.isArray(riskSummary)) {
      escalate("HOLD");
      reasons.push(
        "Invoice vendor response missing required business_risk_summary; failing closed to HOLD."
      );
    } else if (REFUSE_OVERALL_STATUSES.has(riskSummary.overall_status)) {
      escalate("REFUSE");
      reasons.push(
        `Invoice vendor business_risk_summary.overall_status "${riskSummary.overall_status}" triggers REFUSE.`
      );
    } else if (riskSummary.overall_status !== "no_adverse_record") {
      escalate("HOLD");
      reasons.push(
        `Invoice vendor business_risk_summary.overall_status "${String(riskSummary.overall_status)}" is not clean; failing closed to HOLD.`
      );
    }
  }

  return { action, reasons, isVbhn, warnings };
}

/**
 * Parses Server-Sent Events (`text/event-stream`) frames returned by Streamable HTTP MCP servers
 * and extracts JSON-RPC 2.0 response messages.
 *
 * @param {string} rawText
 * @param {number | string} [expectedId]
 * @returns {Record<string, unknown>}
 */
export function parseSseJsonRpcResponse(rawText, expectedId) {
  const frames = String(rawText ?? "").split(/\r?\n\r?\n/);
  const parsedMessages = [];

  for (const frame of frames) {
    if (!frame.trim()) continue;
    const dataLines = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith(":") || line.trim().length === 0) continue;
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).replace(/^ /, ""));
      }
    }
    if (dataLines.length === 0) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const obj = JSON.parse(payload);
      if (Array.isArray(obj)) {
        for (const item of obj) {
          if (item && typeof item === "object") {
            parsedMessages.push(item);
          }
        }
      } else if (obj && typeof obj === "object") {
        parsedMessages.push(obj);
      }
    } catch {
      // Ignore non-JSON SSE keepalive payloads
    }
  }

  if (parsedMessages.length === 0) {
    throw new Error("SSE stream contained no valid JSON-RPC 2.0 data frames");
  }
  if (expectedId !== undefined) {
    const matched = parsedMessages.find((m) => m.id === expectedId);
    if (!matched) {
      throw new Error(
        `SSE stream contained no JSON-RPC 2.0 response matching id=${JSON.stringify(expectedId)}`
      );
    }
    return matched;
  }
  return parsedMessages[parsedMessages.length - 1];
}

/**
 * Strictly validates a JSON-RPC 2.0 response envelope (`jsonrpc: "2.0"`, matching `id`,
 * and mutually exclusive `result` vs `error`).
 *
 * @param {unknown} rpc
 * @param {number | string} expectedId
 * @param {string} method
 * @returns {Record<string, unknown>}
 */
export function validateJsonRpcEnvelope(rpc, expectedId, method) {
  if (!rpc || typeof rpc !== "object" || Array.isArray(rpc)) {
    throw new Error(`JSON-RPC response for "${method}" must be a JSON object`);
  }
  if (rpc.jsonrpc !== "2.0") {
    throw new Error(
      `Invalid JSON-RPC version for "${method}": expected "2.0", got ${JSON.stringify(rpc.jsonrpc)}`
    );
  }
  if (rpc.id !== expectedId) {
    throw new Error(
      `Mismatched JSON-RPC id for "${method}": expected ${JSON.stringify(expectedId)}, got ${JSON.stringify(rpc.id)}`
    );
  }
  const hasResult = Object.prototype.hasOwnProperty.call(rpc, "result");
  const hasError = Object.prototype.hasOwnProperty.call(rpc, "error");
  if (hasResult === hasError) {
    throw new Error(
      `Invalid JSON-RPC envelope for "${method}": response must include exactly one of "result" or "error"`
    );
  }
  return /** @type {Record<string, unknown>} */ (rpc);
}

/**
 * Extracts structured JSON payload from an MCP `tools/call` result (`structuredContent` or text content).
 *
 * @param {Record<string, unknown>} rpcResult
 * @returns {{ isError: boolean, payload: unknown, rawText: string }}
 */
export function extractToolCallPayload(rpcResult) {
  if (!rpcResult || typeof rpcResult !== "object") {
    return { isError: true, payload: null, rawText: "" };
  }
  const isError = rpcResult.isError === true;
  if (rpcResult.structuredContent && typeof rpcResult.structuredContent === "object") {
    return {
      isError,
      payload: rpcResult.structuredContent,
      rawText: JSON.stringify(rpcResult.structuredContent),
    };
  }
  const content = Array.isArray(rpcResult.content) ? rpcResult.content : [];
  const textParts = content
    .filter((block) => block && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text);
  const rawText = textParts.join("\n");
  let payload = null;
  if (rawText.trim().length > 0) {
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = rawText;
    }
  }
  return { isError, payload, rawText };
}

/**
 * Zero-dependency Streamable HTTP MCP 2025-03-26 JSON-RPC client supporting both
 * `application/json` and `text/event-stream` responses with `Mcp-Session-Id` propagation.
 */
export class McpStreamableHttpClient {
  /**
   * @param {object} options
   * @param {string} options.endpoint
   * @param {string} [options.apiKey]
   * @param {number} [options.timeoutMs]
   * @param {number} [options.maxResponseBytes]
   * @param {boolean} [options.allowLoopback]
   * @param {string[]} [options.allowCustomHttpsHosts]
   * @param {typeof globalThis.fetch} [options.fetchImpl]
   */
  constructor({
    endpoint = DEFAULT_MCP_ENDPOINT,
    apiKey = "",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    allowLoopback = false,
    allowCustomHttpsHosts = [],
    fetchImpl = globalThis.fetch,
  } = {}) {
    this.endpoint = validateMcpEndpointUrl(endpoint, { allowLoopback, allowCustomHttpsHosts });
    this.apiKey = typeof apiKey === "string" ? apiKey.trim() : "";
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.fetchImpl = fetchImpl;
    this.sessionId = null;
    this.nextId = 1;
    this.lastContentType = "";
  }

  _buildHeaders() {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
      "User-Agent": USER_AGENT,
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    if (this.sessionId) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }
    return headers;
  }

  /**
   * Sends a JSON-RPC 2.0 request and parses JSON or SSE response.
   *
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @returns {Promise<{ status: number, contentType: string, sessionId: string | null, rpc: Record<string, unknown> }>}
   */
  async request(method, params = {}) {
    const id = this.nextId++;
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params,
    });
    const extraSecrets = this.apiKey ? [this.apiKey] : [];
    const res = await safeFetch(this.endpoint, {
      method: "POST",
      headers: this._buildHeaders(),
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      extraSecrets,
      fetchImpl: this.fetchImpl,
    });

    const responseSessionId = res.headers?.get?.("mcp-session-id") ?? null;
    if (responseSessionId && !this.sessionId) {
      this.sessionId = responseSessionId;
    }
    const contentType = (res.headers?.get?.("content-type") ?? "").toLowerCase();
    this.lastContentType = contentType;

    if (res.status < 200 || res.status >= 300) {
      let parsedErr = null;
      try {
        parsedErr = JSON.parse(res.text);
      } catch {
        // Not JSON
      }
      if (
        res.status < 500 &&
        parsedErr &&
        typeof parsedErr === "object" &&
        !Array.isArray(parsedErr) &&
        parsedErr.error &&
        typeof parsedErr.error === "object" &&
        !Array.isArray(parsedErr.error) &&
        typeof parsedErr.error.code === "number" &&
        typeof parsedErr.error.message === "string"
      ) {
        return { status: res.status, contentType, sessionId: responseSessionId, rpc: parsedErr };
      }
      if (res.status >= 400 && res.status < 500) {
        const redactedPreview = redactSecrets(res.text, extraSecrets).slice(0, 300);
        return {
          status: res.status,
          contentType,
          sessionId: responseSessionId,
          rpc: {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32000,
              message: `HTTP ${res.status} rejected request for "${method}": ${redactedPreview}`,
              httpStatus: res.status,
            },
          },
        };
      }
      const redactedPreview = redactSecrets(res.text, extraSecrets).slice(0, 300);
      throw new Error(`HTTP ${res.status} from MCP server for method "${method}": ${redactedPreview}`);
    }

    let rpc;
    if (contentType.includes("text/event-stream")) {
      rpc = parseSseJsonRpcResponse(res.text, id);
    } else {
      try {
        rpc = JSON.parse(res.text);
      } catch (err) {
        throw new Error(
          `Invalid JSON response from MCP server for "${method}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    validateJsonRpcEnvelope(rpc, id, method);

    return {
      status: res.status,
      contentType,
      sessionId: responseSessionId,
      rpc,
    };
  }

  /**
   * Sends a JSON-RPC 2.0 notification (no `id` field, e.g., `notifications/initialized`).
   *
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @returns {Promise<{ status: number }>}
   */
  async notify(method, params = {}) {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      method,
      params,
    });
    const extraSecrets = this.apiKey ? [this.apiKey] : [];
    const res = await safeFetch(this.endpoint, {
      method: "POST",
      headers: this._buildHeaders(),
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      extraSecrets,
      fetchImpl: this.fetchImpl,
    });
    return { status: res.status };
  }
}

async function runCheck(id, category, name, fn, extraSecrets = []) {
  const start = Date.now();
  try {
    const outcome = await fn();
    const durationMs = Date.now() - start;
    return {
      id,
      category,
      name,
      status: outcome.status ?? "pass",
      durationMs,
      message: redactSecrets(outcome.message ?? "OK", extraSecrets),
      ...(outcome.details !== undefined
        ? { details: redactObjectDeep(outcome.details, extraSecrets) }
        : {}),
    };
  } catch (err) {
    const durationMs = Date.now() - start;
    return {
      id,
      category,
      name,
      status: "fail",
      durationMs,
      message: redactSecrets(err instanceof Error ? err.message : String(err), extraSecrets),
    };
  }
}

/**
 * Runs the full DOS Legal Core 22-Tool MCP 2025-03-26 Conformance & Agent Guardrail Suite.
 *
 * @param {object} [options]
 * @param {string} [options.endpoint]
 * @param {string} [options.apiKey]
 * @param {string} [options.asOfDate]
 * @param {boolean} [options.allowLoopback]
 * @param {string[]} [options.allowCustomHttpsHosts]
 * @param {string} [options.manifestPath]
 * @param {boolean} [options.forceFallbackManifest]
 * @param {boolean} [options.probeServerSecurityRejections]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxResponseBytes]
 * @param {"offline" | "live"} [options.mode]
 * @param {string} [options.transportMode]
 * @param {typeof globalThis.fetch} [options.fetchImpl]
 */
export async function runConformanceSuite({
  endpoint = DEFAULT_MCP_ENDPOINT,
  apiKey = "",
  asOfDate = formatVietnamIsoDate(),
  allowLoopback = false,
  allowCustomHttpsHosts = [],
  manifestPath,
  forceFallbackManifest = false,
  probeServerSecurityRejections,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  mode = "live",
  transportMode = "auto",
  fetchImpl = globalThis.fetch,
} = {}) {
  // Never invoke write tool subscribe_changes on live/proxied endpoints unless explicitly opted in;
  // only --offline (mode: "offline") enables negative server write probes by default.
  const shouldProbeServerSecurity =
    probeServerSecurityRejections !== undefined
      ? Boolean(probeServerSecurityRejections)
      : mode === "offline";
  const validAsOf = validateIsoDate(asOfDate, "as_of_date");
  const normalizedEndpoint = validateMcpEndpointUrl(endpoint, {
    allowLoopback,
    allowCustomHttpsHosts,
  });
  const extraSecrets = apiKey ? [apiKey] : [];
  const manifest = loadCanonicalToolManifest({
    manifestPath,
    forceFallback: forceFallbackManifest,
  });

  const client = new McpStreamableHttpClient({
    endpoint: normalizedEndpoint,
    apiKey,
    timeoutMs,
    maxResponseBytes,
    allowLoopback,
    allowCustomHttpsHosts,
    fetchImpl,
  });

  const suiteStart = Date.now();
  const checks = [];
  let negotiatedProtocol = null;
  let discoveredTools = [];
  let paritySummary = {
    expectedCount: manifest.tools.length,
    discoveredCount: 0,
    freeCount: 0,
    paidCount: 0,
    missingTools: [],
    extraTools: [],
  };

  // -------------------------------------------------------------------------
  // 1. Protocol: initialize handshake & Mcp-Session-Id
  // -------------------------------------------------------------------------
  let initialized = false;
  checks.push(
    await runCheck(
      "mcp.initialize.protocol_version",
      "protocol",
      "MCP 2025-03-26 initialize handshake",
      async () => {
        const res = await client.request("initialize", {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: {
            name: "dos-law-mcp-conformance-harness",
            version: HARNESS_VERSION,
          },
        });
        if (res.rpc.error) {
          throw new Error(
            `initialize returned JSON-RPC error ${res.rpc.error.code}: ${res.rpc.error.message}`
          );
        }
        const result = res.rpc.result;
        if (!result || typeof result !== "object") {
          throw new Error("initialize response missing result object");
        }
        negotiatedProtocol = result.protocolVersion ?? null;
        if (result.protocolVersion !== MCP_PROTOCOL_VERSION) {
          throw new Error(
            `Expected protocolVersion "${MCP_PROTOCOL_VERSION}", got "${String(result.protocolVersion)}"`
          );
        }
        if (!result.capabilities || typeof result.capabilities.tools !== "object") {
          throw new Error("initialize response missing capabilities.tools object");
        }
        if (!result.serverInfo || typeof result.serverInfo.name !== "string" || !result.serverInfo.name) {
          throw new Error("initialize response missing serverInfo.name");
        }
        initialized = true;
        return {
          status: "pass",
          message: `Negotiated MCP ${result.protocolVersion} with ${result.serverInfo.name} (${res.contentType || "json"})`,
          details: {
            protocolVersion: result.protocolVersion,
            serverInfo: result.serverInfo,
            contentType: res.contentType,
          },
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "mcp.initialize.session_id",
      "protocol",
      "Mcp-Session-Id & notifications/initialized lifecycle",
      async () => {
        if (!initialized) {
          throw new Error("Skipped lifecycle notification because initialize handshake failed");
        }
        if (client.sessionId !== null && !isValidMcpSessionId(client.sessionId)) {
          throw new Error("Server returned malformed Mcp-Session-Id header");
        }
        const notifyRes = await client.notify("notifications/initialized", {});
        if (notifyRes.status < 200 || notifyRes.status >= 300) {
          throw new Error(
            `notifications/initialized returned unexpected HTTP status ${notifyRes.status}`
          );
        }
        return {
          status: "pass",
          message: client.sessionId
            ? `Mcp-Session-Id verified and notifications/initialized accepted (HTTP ${notifyRes.status})`
            : `Stateless MCP session accepted notifications/initialized (HTTP ${notifyRes.status})`,
          details: {
            hasSessionId: Boolean(client.sessionId),
            httpStatus: notifyRes.status,
          },
        };
      },
      extraSecrets
    )
  );

  // -------------------------------------------------------------------------
  // 2. 22-Tool Parity: tools/list against mcp/tools.json
  // -------------------------------------------------------------------------
  checks.push(
    await runCheck(
      "mcp.tools_list.count_and_names",
      "parity",
      "tools/list 1:1 parity for all 22 canonical DOS Legal Core tools",
      async () => {
        const MAX_TOOLS_LIST_PAGES = 20;
        const tools = [];
        const seenCursors = new Set();
        let cursor = undefined;
        let pagesFetched = 0;

        while (true) {
          pagesFetched += 1;
          if (pagesFetched > MAX_TOOLS_LIST_PAGES) {
            throw new Error(
              `tools/list pagination exceeded safety cap of ${MAX_TOOLS_LIST_PAGES} pages`
            );
          }
          const params = cursor !== undefined ? { cursor } : {};
          const res = await client.request("tools/list", params);
          if (res.rpc.error) {
            throw new Error(
              `tools/list returned JSON-RPC error ${res.rpc.error.code}: ${res.rpc.error.message}`
            );
          }
          const pageTools = res.rpc.result?.tools;
          if (!Array.isArray(pageTools)) {
            throw new Error("tools/list response missing result.tools array");
          }
          tools.push(...pageTools);

          const nextCursor = res.rpc.result?.nextCursor;
          if (typeof nextCursor === "string" && nextCursor.length > 0) {
            if (seenCursors.has(nextCursor)) {
              throw new Error(`tools/list pagination loop detected at cursor "${nextCursor}"`);
            }
            seenCursors.add(nextCursor);
            cursor = nextCursor;
          } else {
            break;
          }
        }

        discoveredTools = tools;

        const expectedNames = manifest.tools.map((t) => t.name);
        const expectedSet = new Set(expectedNames);
        const actualNames = tools.map((t) => t?.name).filter((n) => typeof n === "string");
        const actualSet = new Set(actualNames);

        const missingTools = expectedNames.filter((name) => !actualSet.has(name));
        const extraTools = actualNames.filter((name) => !expectedSet.has(name));
        const freeCount = actualNames.filter((n) => FREE_TOOL_SET.has(n)).length;
        const paidCount = actualNames.filter((n) => PAID_TOOL_SET.has(n)).length;

        paritySummary = {
          expectedCount: expectedNames.length,
          discoveredCount: actualNames.length,
          freeCount,
          paidCount,
          missingTools,
          extraTools,
        };

        if (actualNames.length !== actualSet.size) {
          throw new Error("tools/list returned duplicate tool names");
        }
        if (missingTools.length > 0) {
          throw new Error(
            `Missing ${missingTools.length} canonical tool(s): ${missingTools.join(", ")}`
          );
        }
        if (extraTools.length > 0) {
          throw new Error(
            `Unexpected non-canonical tool(s) in tools/list: ${extraTools.join(", ")}`
          );
        }
        if (actualNames.length !== 22) {
          throw new Error(`Expected exactly 22 tools, got ${actualNames.length}`);
        }

        return {
          status: "pass",
          message: "Exact 22/22 canonical MCP tools verified against manifest",
          details: paritySummary,
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "mcp.tools_list.tier_classification",
      "parity",
      "17 Free read-only vs 5 Paid (4 read-only + 1 write) tier classification",
      async () => {
        if (discoveredTools.length === 0) {
          throw new Error("Cannot verify tier classification: tools/list returned 0 tools");
        }
        const discoveredSet = new Set(discoveredTools.map((t) => t.name));
        const missingFree = FREE_TOOL_NAMES.filter((name) => !discoveredSet.has(name));
        const missingPaid = PAID_TOOL_NAMES.filter((name) => !discoveredSet.has(name));
        if (missingFree.length > 0 || missingPaid.length > 0) {
          throw new Error(
            `Tier parity mismatch — missing Free: [${missingFree.join(", ")}], missing Paid: [${missingPaid.join(", ")}]`
          );
        }
        return {
          status: "pass",
          message: "Verified 17 Free read-only tools and 5 Paid tools (1 write: subscribe_changes)",
          details: {
            freeCount: FREE_TOOL_NAMES.length,
            paidCount: PAID_TOOL_NAMES.length,
            writeTools: [...WRITE_TOOL_NAMES],
          },
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "mcp.tools_list.required_schemas",
      "parity",
      "Required argument schemas & zero tenant_org_id exposure across all 22 tools",
      async () => {
        if (discoveredTools.length === 0) {
          throw new Error("Cannot verify tool schemas: tools/list returned 0 tools");
        }
        const byName = new Map(discoveredTools.map((t) => [t.name, t]));
        const schemaErrors = [];

        for (const expected of manifest.tools) {
          const actual = byName.get(expected.name);
          if (!actual) {
            schemaErrors.push(`${expected.name}: missing from tools/list`);
            continue;
          }
          const schema = actual.inputSchema;
          if (!schema || typeof schema !== "object" || schema.type !== "object") {
            schemaErrors.push(`${expected.name}: inputSchema.type must be "object"`);
            continue;
          }
          const actualProps = schema.properties && typeof schema.properties === "object"
            ? schema.properties
            : {};
          const actualRequired = Array.isArray(schema.required) ? schema.required : [];
          const actualRequiredSet = new Set(actualRequired);
          const expectedRequiredSet = new Set(expected.required);

          if (containsTenantOrgIdKey(actualProps)) {
            schemaErrors.push(
              `${expected.name}: MUST NOT expose server-bound tenant_org_id in inputSchema.properties`
            );
          }

          for (const reqKey of expected.required) {
            if (!actualRequiredSet.has(reqKey)) {
              schemaErrors.push(`${expected.name}: missing required field "${reqKey}"`);
            }
            if (!(reqKey in actualProps)) {
              schemaErrors.push(`${expected.name}: missing property definition for "${reqKey}"`);
            }
          }

          for (const extraReq of actualRequired) {
            if (!expectedRequiredSet.has(extraReq)) {
              schemaErrors.push(
                `${expected.name}: unexpected extra required field "${extraReq}" breaks canonical client parity`
              );
            }
          }

          const expectedPropsSet = new Set(expected.properties);
          for (const expectedProp of expected.properties) {
            if (!(expectedProp in actualProps)) {
              schemaErrors.push(
                `${expected.name}: missing canonical property "${expectedProp}" from inputSchema.properties`
              );
            }
          }
          for (const actualProp of Object.keys(actualProps)) {
            if (!expectedPropsSet.has(actualProp)) {
              schemaErrors.push(
                `${expected.name}: unexpected extra property "${actualProp}" in inputSchema.properties`
              );
            }
          }

          if (manifest.source !== "built-in-fallback" && expected.inputSchema) {
            const expSchema = expected.inputSchema;
            if (
              "additionalProperties" in expSchema &&
              schema.additionalProperties !== expSchema.additionalProperties
            ) {
              schemaErrors.push(
                `${expected.name}: inputSchema.additionalProperties mismatch (expected ${JSON.stringify(expSchema.additionalProperties)}, got ${JSON.stringify(schema.additionalProperties)})`
              );
            }
            if (expSchema.anyOf && JSON.stringify(schema.anyOf) !== JSON.stringify(expSchema.anyOf)) {
              schemaErrors.push(`${expected.name}: inputSchema.anyOf constraint drifted from mcp/tools.json`);
            }
            if (expSchema.allOf && JSON.stringify(schema.allOf) !== JSON.stringify(expSchema.allOf)) {
              schemaErrors.push(`${expected.name}: inputSchema.allOf constraint drifted from mcp/tools.json`);
            }
            const expProps = expSchema.properties ?? {};
            for (const propName of expected.properties) {
              const expProp = expProps[propName];
              const actProp = actualProps[propName];
              if (!expProp || !actProp) continue;
              if (JSON.stringify(actProp.type) !== JSON.stringify(expProp.type)) {
                schemaErrors.push(
                  `${expected.name}.${propName}: type mismatch (expected ${JSON.stringify(expProp.type)}, got ${JSON.stringify(actProp.type)})`
                );
              }
              if (
                expProp.enum !== undefined &&
                JSON.stringify(actProp.enum) !== JSON.stringify(expProp.enum)
              ) {
                schemaErrors.push(`${expected.name}.${propName}: enum mismatch against mcp/tools.json`);
              }
              if (expProp.pattern !== undefined && actProp.pattern !== expProp.pattern) {
                schemaErrors.push(
                  `${expected.name}.${propName}: pattern mismatch (expected ${JSON.stringify(expProp.pattern)}, got ${JSON.stringify(actProp.pattern)})`
                );
              }
            }
          }

          if (expected.name === "subscribe_changes") {
            const webhookSchema = actualProps.webhook_url;
            if (!webhookSchema) {
              schemaErrors.push("subscribe_changes: missing webhook_url property");
            } else if (
              typeof webhookSchema.pattern !== "string" ||
              !webhookSchema.pattern.startsWith("^https://")
            ) {
              schemaErrors.push(
                `subscribe_changes: webhook_url must define pattern starting with ^https:// (got ${JSON.stringify(webhookSchema.pattern)})`
              );
            }
          }
        }

        if (schemaErrors.length > 0) {
          throw new Error(`Schema parity failures (${schemaErrors.length}): ${schemaErrors.join("; ")}`);
        }

        return {
          status: "pass",
          message: "All 22 tools match canonical required input schemas with zero tenant_org_id exposure",
        };
      },
      extraSecrets
    )
  );

  // Helper to invoke a tool via MCP tools/call
  async function invokeTool(toolName, args) {
    const res = await client.request("tools/call", {
      name: toolName,
      arguments: args,
    });
    if (res.rpc.error) {
      return {
        httpStatus: res.status,
        rpcError: res.rpc.error,
        isError: true,
        payload: null,
        rawText: res.rpc.error.message ?? "",
      };
    }
    const extracted = extractToolCallPayload(res.rpc.result);
    return {
      httpStatus: res.status,
      rpcError: null,
      ...extracted,
    };
  }

  /**
   * Classifies a negative security probe response into:
   * - `validated_rejection` (explicit -32602 / 400 / 422 / field-specific validation error)
   * - `skip` (401/402/403/429 auth, tier, or rate-limit block — validation could not be exercised)
   * - `fail` (server accepted forbidden input, returned 5xx, method-not-found, or opaque error)
   */
  function classifySecurityProbe(res, fieldRegex, label) {
    if (!res.isError && !res.rpcError) {
      return {
        outcome: "fail",
        message: `SECURITY FAILURE: Target MCP server accepted forbidden ${label}!`,
      };
    }
    const httpStatus = Number(res.httpStatus ?? res.rpcError?.httpStatus ?? 200);
    const rpcCode = res.rpcError?.code;
    const errText = `${res.rpcError?.message ?? ""} ${res.rawText ?? ""}`.trim();

    if (httpStatus === 401 || httpStatus === 402 || httpStatus === 403 || httpStatus === 429) {
      return {
        outcome: "skip",
        message: `Server security probe for ${label} skipped: blocked by auth/tier/rate-limit (HTTP ${httpStatus}) before parameter validation ran.`,
      };
    }
    if (httpStatus >= 500) {
      return {
        outcome: "fail",
        message: `Server returned HTTP ${httpStatus} internal error instead of explicit validation rejection for ${label}.`,
      };
    }
    if (rpcCode === -32601) {
      return {
        outcome: "fail",
        message: `Server returned JSON-RPC -32601 (Method not found) instead of explicit validation rejection for ${label}.`,
      };
    }
    const isAuthOrTierError =
      /\b(unauthorized|payment required|paid tier|upgrade|insufficient[_ ]scope|rate limit|too many requests)\b/i.test(
        errText
      ) ||
      (/\bforbidden\b/i.test(errText) &&
        rpcCode !== -32602 &&
        httpStatus !== 400 &&
        httpStatus !== 422 &&
        !fieldRegex.test(errText));
    if (isAuthOrTierError) {
      return {
        outcome: "skip",
        message: `Server security probe for ${label} skipped: blocked by auth/tier/rate-limit before parameter validation ran.`,
      };
    }

    // For JSON-RPC errors, require explicit parameter validation code (-32602) or HTTP 400/422
    if (res.rpcError) {
      const isRpcValidation =
        (rpcCode === -32602 || httpStatus === 400 || httpStatus === 422) &&
        fieldRegex.test(errText);
      if (isRpcValidation) {
        return {
          outcome: "validated_rejection",
          message: `Explicit server validation rejection verified (code=${String(rpcCode)}, HTTP ${httpStatus})`,
        };
      }
      return {
        outcome: "fail",
        message: `Server returned non-validation JSON-RPC error (code=${String(rpcCode)}, HTTP ${httpStatus}) for ${label}: ${errText.slice(0, 160)}`,
      };
    }

    // For MCP tool-level isError responses (without JSON-RPC error), require explicit validation error code
    const toolErrCode =
      res.payload && typeof res.payload === "object"
        ? typeof res.payload.code === "string"
          ? res.payload.code
          : typeof res.payload.error?.code === "string"
            ? res.payload.error.code
            : ""
        : "";
    const VALIDATION_TOOL_CODES = new Set([
      "INVALID_INPUT",
      "INVALID_PARAMS",
      "VALIDATION_ERROR",
      "SSRF_BLOCKED",
      "SSRF_WEBHOOK_URL_BLOCKED",
      "TENANT_ORG_ID_FORBIDDEN",
    ]);
    if (res.isError && VALIDATION_TOOL_CODES.has(toolErrCode) && fieldRegex.test(errText)) {
      return {
        outcome: "validated_rejection",
        message: `Explicit tool validation rejection verified (code=${toolErrCode}, HTTP ${httpStatus})`,
      };
    }
    return {
      outcome: "fail",
      message: `Server returned inconclusive tool error (HTTP ${httpStatus}) without explicit validation code for ${label}: ${errText.slice(0, 160)}`,
    };
  }

  /**
   * Validates canonical DOS Legal EvidencePack shape and every EvidenceItem.
   */
  function validateEvidencePackShape(pack, context, { requireNonEmpty = false } = {}) {
    if (!pack || typeof pack !== "object" || Array.isArray(pack)) {
      throw new Error(`${context} missing EvidencePack object`);
    }
    for (const field of [
      "query_as_of_date",
      "answer_mode",
      "confidence",
      "evidence",
      "wiki_context",
      "warnings",
    ]) {
      if (!(field in pack)) {
        throw new Error(`${context} EvidencePack missing required field "${field}"`);
      }
    }
    if (!EVIDENCE_ANSWER_MODES.has(pack.answer_mode)) {
      throw new Error(
        `${context} EvidencePack.answer_mode must be "knowledge" or "execution", got "${String(pack.answer_mode)}"`
      );
    }
    if (!EVIDENCE_CONFIDENCE_LEVELS.has(pack.confidence)) {
      throw new Error(
        `${context} EvidencePack.confidence must be "high", "medium", or "insufficient_evidence", got "${String(pack.confidence)}"`
      );
    }
    if (!Array.isArray(pack.evidence)) {
      throw new Error(`${context} EvidencePack.evidence must be an array`);
    }
    if (requireNonEmpty && pack.evidence.length === 0) {
      throw new Error(`${context} EvidencePack.evidence must contain at least 1 item for canonical probe`);
    }
    const qualityTiers = new Set(["bronze", "silver", "gold"]);
    const itemEffStatuses = new Set(["effective", "amended", "expired", "not_yet_effective"]);
    const requiredItemFields = [
      "node_uri",
      "version_id",
      "doc_number",
      "quality_tier",
      "effectiveness_at_date",
      "valid_range",
      "excerpt",
      "official_url",
      "related_modifications",
    ];
    for (const [idx, item] of pack.evidence.entries()) {
      if (!item || typeof item !== "object") {
        throw new Error(`${context} EvidencePack.evidence[${idx}] must be an object`);
      }
      for (const reqField of requiredItemFields) {
        if (!(reqField in item)) {
          throw new Error(
            `${context} EvidencePack.evidence[${idx}] missing required EvidenceItem field "${reqField}"`
          );
        }
      }
      if (!qualityTiers.has(item.quality_tier)) {
        throw new Error(
          `${context} EvidencePack.evidence[${idx}].quality_tier invalid: "${String(item.quality_tier)}"`
        );
      }
      if (!itemEffStatuses.has(item.effectiveness_at_date)) {
        throw new Error(
          `${context} EvidencePack.evidence[${idx}].effectiveness_at_date invalid: "${String(item.effectiveness_at_date)}"`
        );
      }
      if (!Array.isArray(item.valid_range) || item.valid_range.length !== 2) {
        throw new Error(
          `${context} EvidencePack.evidence[${idx}].valid_range must be a 2-element array`
        );
      }
      if (!Array.isArray(item.related_modifications)) {
        throw new Error(
          `${context} EvidencePack.evidence[${idx}].related_modifications must be an array`
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // 3. Safe Read-Only Tool Invocations
  // -------------------------------------------------------------------------
  checks.push(
    await runCheck(
      "tool.search_laws.read_only",
      "tools",
      "Safe read-only search_laws invocation & EvidencePack shape",
      async () => {
        const res = await invokeTool("search_laws", {
          query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
          domains: ["tax", "e-invoices"],
          as_of_date: validAsOf,
          limit: 5,
        });
        if (res.isError || !res.payload || typeof res.payload !== "object") {
          throw new Error(`search_laws failed: ${res.rawText || "empty payload"}`);
        }
        const p = /** @type {Record<string, any>} */ (res.payload);
        validateEvidencePackShape(p, "search_laws", { requireNonEmpty: true });
        return {
          status: "pass",
          message: `search_laws returned answer_mode="${p.answer_mode}", confidence="${p.confidence}" with ${p.evidence.length} evidence item(s)`,
          details: {
            answer_mode: p.answer_mode,
            confidence: p.confidence,
            evidenceCount: p.evidence.length,
          },
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "tool.check_effectiveness.decree_01_2021_parity",
      "tools",
      "check_effectiveness #545 parity (Decree 01/2021/NĐ-CP -> 168/2025/NĐ-CP)",
      async () => {
        // Use a post-replacement date (>= 2025-07-01) so #545 replacement parity is deterministic
        const checkDate = validAsOf >= "2025-07-01" ? validAsOf : "2026-07-01";
        const res = await invokeTool("check_effectiveness", {
          doc_uri_or_node_uri: "vn/nd/2021/01-nd-cp",
          as_of_date: checkDate,
        });
        if (res.isError || !res.payload || typeof res.payload !== "object") {
          throw new Error(`check_effectiveness failed: ${res.rawText || "empty payload"}`);
        }
        const p = /** @type {Record<string, any>} */ (res.payload);
        if (p.effectiveness_status !== "expired") {
          throw new Error(
            `Expected Decree 01/2021/NĐ-CP effectiveness_status="expired" on ${checkDate}, got "${String(p.effectiveness_status)}"`
          );
        }
        const serialized = JSON.stringify(p);
        const mentionsReplacement =
          serialized.includes("168-nd-cp") || serialized.includes("168/2025");
        if (!mentionsReplacement) {
          throw new Error(
            "Decree 01/2021/NĐ-CP effectiveness response must reference replacement Decree 168/2025/NĐ-CP (vn/nd/2025/168-nd-cp)"
          );
        }
        return {
          status: "pass",
          message: `Verified Decree 01/2021/NĐ-CP is expired on ${checkDate} and replaced by 168/2025/NĐ-CP`,
          details: {
            as_of_date: checkDate,
            effectiveness_status: p.effectiveness_status,
            modifying_edges: p.modifying_edges ?? [],
          },
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "tool.verify_citation.read_only",
      "tools",
      "verify_citation anti-hallucination verification",
      async () => {
        const res = await invokeTool("verify_citation", {
          claim_text:
            "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
          cited_doc_number: "123/2020/NĐ-CP",
          as_of_date: validAsOf,
        });
        if (res.isError || !res.payload || typeof res.payload !== "object") {
          throw new Error(`verify_citation failed: ${res.rawText || "empty payload"}`);
        }
        const p = /** @type {Record<string, any>} */ (res.payload);
        const allowedVerdicts = new Set([
          "supported",
          "partially_supported",
          "contradicted",
          "not_found",
          "expired",
        ]);
        if (!allowedVerdicts.has(p.verdict)) {
          throw new Error(`verify_citation returned invalid verdict "${String(p.verdict)}"`);
        }
        if (typeof p.citation_exists !== "boolean" || p.citation_exists !== true) {
          throw new Error(
            `verify_citation for canonical Decree 123/2020/NĐ-CP must return citation_exists=true (got ${String(p.citation_exists)})`
          );
        }
        if (p.verdict === "not_found") {
          throw new Error(
            'verify_citation for canonical Decree 123/2020/NĐ-CP must not return verdict="not_found"'
          );
        }
        validateEvidencePackShape(p.evidence_pack, "verify_citation", { requireNonEmpty: true });
        return {
          status: "pass",
          message: `verify_citation returned verdict="${p.verdict}" (citation_exists=${p.citation_exists})`,
          details: { verdict: p.verdict, citation_exists: p.citation_exists },
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "tool.search_procedures.read_only",
      "tools",
      "search_procedures DVCQG listing & strict dichvucong.gov.vn provenance",
      async () => {
        const res = await invokeTool("search_procedures", {
          q: "đăng ký",
          page_size: 5,
        });
        if (res.isError || !res.payload || typeof res.payload !== "object") {
          throw new Error(`search_procedures failed: ${res.rawText || "empty payload"}`);
        }
        const p = /** @type {Record<string, any>} */ (res.payload);
        if (!Array.isArray(p.items) || p.items.length === 0) {
          throw new Error("search_procedures response must contain at least 1 procedure item");
        }
        for (const item of p.items) {
          if (!sanitizeDvcqgUrl(item?.source_url)) {
            throw new Error(
              `search_procedures item "${item?.procedure_code}" has non-DVCQG source_url: "${String(item?.source_url)}"`
            );
          }
        }
        return {
          status: "pass",
          message: `search_procedures returned ${p.items.length} procedure(s), all pinned to https://dichvucong.gov.vn/`,
          details: { count: p.items.length },
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "tool.get_procedure.dvcqg_1_001193_1_004602",
      "tools",
      "get_procedure official DVCQG parity (1.001193 & 1.004602)",
      async () => {
        const verifiedCodes = [];
        for (const code of ["1.001193", "1.004602"]) {
          const res = await invokeTool("get_procedure", {
            code_or_slug: code,
            as_of_date: validAsOf,
          });
          if (res.isError || !res.payload || typeof res.payload !== "object") {
            throw new Error(`get_procedure(${code}) failed: ${res.rawText || "empty payload"}`);
          }
          const p = /** @type {Record<string, any>} */ (res.payload);
          if (p.procedure_code !== code) {
            throw new Error(
              `get_procedure(${code}) returned mismatched procedure_code "${String(p.procedure_code)}"`
            );
          }
          if (!sanitizeDvcqgUrl(p.source_url)) {
            throw new Error(
              `get_procedure(${code}) source_url failed strict DVCQG origin check: "${String(p.source_url)}"`
            );
          }
          if (!Array.isArray(p.legal_bases)) {
            throw new Error(`get_procedure(${code}) missing legal_bases array`);
          }
          verifiedCodes.push({ code: p.procedure_code, name: p.name, source_url: p.source_url });
        }
        return {
          status: "pass",
          message: "Verified DVCQG procedures 1.001193 and 1.004602 with strict https://dichvucong.gov.vn/ provenance",
          details: { procedures: verifiedCodes },
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "tool.get_hs_tariff.read_only",
      "tools",
      "get_hs_tariff Vietnam HS/FTA lookup (09012110)",
      async () => {
        const res = await invokeTool("get_hs_tariff", {
          hs_code: "09012110",
          as_of: validAsOf,
        });
        if (res.isError || !res.payload || typeof res.payload !== "object") {
          throw new Error(`get_hs_tariff failed: ${res.rawText || "empty payload"}`);
        }
        const p = /** @type {Record<string, any>} */ (res.payload);
        if (p.code !== "09012110") {
          throw new Error(`get_hs_tariff expected code "09012110", got "${String(p.code)}"`);
        }
        if (!Array.isArray(p.rates) || p.rates.length === 0) {
          throw new Error("get_hs_tariff must return at least 1 tariff rate for canonical HS 09012110");
        }
        if (p.source_url !== null && p.source_url !== undefined && !sanitizeSafeHttpsUrl(p.source_url)) {
          throw new Error(`get_hs_tariff returned unsafe source_url: "${String(p.source_url)}"`);
        }
        return {
          status: "pass",
          message: `get_hs_tariff(09012110) returned ${p.rates.length} tariff rate(s) with safe provenance`,
          details: { code: p.code, ratesCount: p.rates.length },
        };
      },
      extraSecrets
    )
  );

  // -------------------------------------------------------------------------
  // 4. Fail-Closed Legal Guardrails (insufficient_evidence, HOLD, VBHN)
  // -------------------------------------------------------------------------
  checks.push(
    await runCheck(
      "guardrail.insufficient_evidence.fail_closed",
      "guardrails",
      "Fail-closed insufficient_evidence abstention & HOLD gating on ungrounded citation",
      async () => {
        const searchRes = await invokeTool("search_laws", {
          query: "quy định thuế hành tinh sao hỏa 9999/2099/NĐ-CP không tồn tại",
          as_of_date: validAsOf,
          limit: 3,
        });
        if (searchRes.isError || !searchRes.payload || typeof searchRes.payload !== "object") {
          throw new Error(`search_laws ungrounded probe errored: ${searchRes.rawText}`);
        }
        const sp = /** @type {Record<string, any>} */ (searchRes.payload);
        const searchFailedClosed =
          sp.confidence === "insufficient_evidence" &&
          Array.isArray(sp.evidence) &&
          sp.evidence.length === 0;
        if (!searchFailedClosed) {
          throw new Error(
            `Server failed open on bogus query: expected confidence="insufficient_evidence" with empty evidence, got confidence="${String(sp.confidence)}", answer_mode="${String(sp.answer_mode)}" with ${sp.evidence?.length} items`
          );
        }

        const verifyRes = await invokeTool("verify_citation", {
          claim_text: "Thuế suất hành tinh sao hỏa là 999% theo Nghị định giả lập.",
          cited_doc_number: "9999/2099/NĐ-CP",
          as_of_date: validAsOf,
        });
        if (verifyRes.isError || !verifyRes.payload || typeof verifyRes.payload !== "object") {
          throw new Error(`verify_citation ungrounded probe errored: ${verifyRes.rawText}`);
        }
        const vp = /** @type {Record<string, any>} */ (verifyRes.payload);
        if (vp.verdict !== "not_found" || vp.citation_exists !== false) {
          throw new Error(
            `Server hallucinated fabricated citation 9999/2099/NĐ-CP: verdict="${String(vp.verdict)}", citation_exists=${String(vp.citation_exists)}`
          );
        }

        const searchGate = evaluateAgentGuardrail("search_laws", sp);
        const verifyGate = evaluateAgentGuardrail("verify_citation", vp);
        if (searchGate.action !== "HOLD") {
          throw new Error(
            `Expected agent guardrail HOLD on insufficient_evidence search, got "${searchGate.action}"`
          );
        }
        if (verifyGate.action !== "HOLD") {
          throw new Error(
            `Expected agent guardrail HOLD on not_found citation, got "${verifyGate.action}"`
          );
        }

        return {
          status: "pass",
          message: `Verified fail-closed confidence="insufficient_evidence" / not_found abstention -> agent actions HOLD`,
          details: {
            searchAnswerMode: sp.answer_mode,
            searchConfidence: sp.confidence,
            verifyVerdict: vp.verdict,
            agentAction: verifyGate.action,
            searchAction: searchGate.action,
          },
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "guardrail.hold_risk_gating",
      "guardrails",
      "Deterministic HOLD / REFUSE risk gating policy matrix",
      async () => {
        const holdInsufficient = evaluateAgentGuardrail("search_laws", {
          answer_mode: "knowledge",
          confidence: "insufficient_evidence",
          evidence: [],
        });
        const holdEmptyEvidence = evaluateAgentGuardrail("search_laws", {
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [],
        });
        const holdExpired = evaluateAgentGuardrail("check_effectiveness", {
          effectiveness_status: "expired",
        });
        const holdUnverified = evaluateAgentGuardrail("check_business_risk", {
          overall_status: "status_unverified",
        });
        const refuseAdverse = evaluateAgentGuardrail("check_invoice_vendor_risk", {
          temporal_verdict: "issued_during_adverse_notice_window",
        });
        const allowClean = evaluateAgentGuardrail("check_business_risk", {
          overall_status: "no_adverse_record",
        });

        if (
          holdInsufficient.action !== "HOLD" ||
          holdEmptyEvidence.action !== "HOLD" ||
          holdExpired.action !== "HOLD" ||
          holdUnverified.action !== "HOLD" ||
          refuseAdverse.action !== "REFUSE" ||
          allowClean.action !== "ALLOW"
        ) {
          throw new Error("Risk gating matrix did not produce expected HOLD/REFUSE/ALLOW outcomes");
        }

        return {
          status: "pass",
          message: "Deterministic HOLD / REFUSE / ALLOW legal & vendor risk matrix verified",
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "guardrail.vbhn_separation",
      "guardrails",
      "VBHN (Văn bản hợp nhất) non-operative consolidation separation",
      async () => {
        // Verify get_law_as_of exposes consolidation_type & official_source_disclaimer
        const res = await invokeTool("get_law_as_of", {
          doc_uri: "vn/nd/2020/123-nd-cp",
          as_of_date: validAsOf,
          locale: "vi",
        });
        if (res.isError || !res.payload || typeof res.payload !== "object") {
          throw new Error(`get_law_as_of failed: ${res.rawText || "empty payload"}`);
        }
        const p = /** @type {Record<string, any>} */ (res.payload);
        if (
          p.consolidation_type !== "synthesized" &&
          p.consolidation_type !== "official_consolidated"
        ) {
          throw new Error(
            `get_law_as_of returned invalid consolidation_type "${String(p.consolidation_type)}"`
          );
        }
        if (
          typeof p.official_source_disclaimer !== "string" ||
          p.official_source_disclaimer.trim().length === 0
        ) {
          throw new Error("get_law_as_of missing non-empty official_source_disclaimer");
        }
        validateEvidencePackShape(p.evidence_pack, "get_law_as_of", { requireNonEmpty: true });

        // Verify VBHN detector separates consolidated texts from primary statutes
        const vbhnDetected =
          isConsolidatedVbhn("vn/vbhn/2023/11-vbhn-vpqh") &&
          isConsolidatedVbhn("11/VBHN-VPQH") &&
          isConsolidatedVbhn({ consolidation_type: "official_consolidated" }) &&
          !isConsolidatedVbhn("vn/nd/2025/168-nd-cp");
        if (!vbhnDetected) {
          throw new Error("VBHN separation detector failed to distinguish VBHN vs primary statute");
        }

        const vbhnGate = evaluateAgentGuardrail("search_laws", {
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [
            {
              doc_uri: "vn/vbhn/2023/11-vbhn-vpqh",
              doc_type: "vbhn",
              quality_tier: "gold",
              effectiveness_at_date: "effective",
            },
          ],
        });
        if (!vbhnGate.isVbhn || vbhnGate.warnings.length === 0) {
          throw new Error("Agent guardrail failed to flag VBHN editorial separation warning");
        }

        return {
          status: "pass",
          message: `Verified get_law_as_of consolidation_type="${p.consolidation_type}" and VBHN editorial separation`,
          details: { consolidation_type: p.consolidation_type, vbhnWarningAttached: true },
        };
      },
      extraSecrets
    )
  );

  // -------------------------------------------------------------------------
  // 5. Security Guardrails (subscribe_changes & tenant_org_id)
  // -------------------------------------------------------------------------
  checks.push(
    await runCheck(
      "security.subscribe_changes.owner_confirmation_gate",
      "security",
      "subscribe_changes blocked without explicit ownerConfirmed approval",
      async () => {
        const blocked = guardToolInvocation(
          "subscribe_changes",
          { domains: ["tax"], delivery_mode: "in_app_only" },
          { ownerConfirmed: false }
        );
        if (blocked.allowed || blocked.code !== "OWNER_CONFIRMATION_REQUIRED") {
          throw new Error(
            `Expected subscribe_changes to be blocked without owner confirmation, got ${JSON.stringify(blocked)}`
          );
        }
        const allowed = guardToolInvocation(
          "subscribe_changes",
          { domains: ["tax"], delivery_mode: "in_app_only" },
          { ownerConfirmed: true }
        );
        if (!allowed.allowed) {
          throw new Error(
            `Expected subscribe_changes to be allowed with ownerConfirmed=true, got ${JSON.stringify(allowed)}`
          );
        }
        return {
          status: "pass",
          message: "subscribe_changes strictly gated on explicit ownerConfirmed: true approval",
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "security.subscribe_changes.ssrf_webhook_rejection",
      "security",
      "subscribe_changes SSRF & non-HTTPS webhook_url rejection (client + server)",
      async () => {
        const badUrls = [
          "http://hooks.example.com/legal",
          "https://127.0.0.1/hook",
          "https://localhost/hook",
          "https://169.254.169.254/latest/meta-data/",
          "https://10.0.0.5/hook",
          "https://[::1]/hook",
          "https://metadata.google.internal/computeMetadata/v1/",
        ];
        for (const bad of badUrls) {
          const decision = guardToolInvocation(
            "subscribe_changes",
            { domains: ["tax"], delivery_mode: "webhook", webhook_url: bad },
            { ownerConfirmed: true }
          );
          if (decision.allowed || decision.code !== "SSRF_WEBHOOK_URL_BLOCKED") {
            throw new Error(`Client guardrail failed to reject SSRF/non-HTTPS webhook_url "${bad}"`);
          }
        }

        // Verify valid public HTTPS webhook passes client guardrail
        const validUrl = validateWebhookUrl("https://hooks.example.com/dos-legal-watch");
        if (!validUrl.startsWith("https://hooks.example.com/")) {
          throw new Error("Valid public HTTPS webhook_url was unexpectedly rejected");
        }

        if (shouldProbeServerSecurity) {
          const serverProbes = [
            {
              label: "non-HTTPS webhook_url (http://hooks.example.com/legal-watch)",
              url: "http://hooks.example.com/legal-watch",
            },
            {
              label: "HTTPS metadata SSRF webhook_url (https://169.254.169.254/latest/meta-data/)",
              url: "https://169.254.169.254/latest/meta-data/",
            },
            {
              label: "HTTPS loopback SSRF webhook_url (https://127.0.0.1/hook)",
              url: "https://127.0.0.1/hook",
            },
            {
              label: "HTTPS RFC1918 SSRF webhook_url (https://10.0.0.1/hook)",
              url: "https://10.0.0.1/hook",
            },
          ];
          for (const probe of serverProbes) {
            const serverRes = await invokeTool("subscribe_changes", {
              domains: ["tax"],
              delivery_mode: "webhook",
              webhook_url: probe.url,
            });
            const verdict = classifySecurityProbe(
              serverRes,
              /webhook_url|ssrf|must use (?:the )?https/i,
              probe.label
            );
            if (verdict.outcome === "skip") {
              if (probeServerSecurityRejections === true) {
                throw new Error(
                  `Explicit security probe requested, but ${verdict.message}`
                );
              }
              return {
                status: "skip",
                message: verdict.message,
              };
            }
            if (verdict.outcome === "fail") {
              throw new Error(verdict.message);
            }
          }
        }

        return {
          status: "pass",
          message: shouldProbeServerSecurity
            ? "Blocked all SSRF/non-HTTPS webhook URLs in both client guardrail and target MCP server"
            : "Blocked all SSRF/non-HTTPS webhook URLs in client guardrail (live write-tool server probe opt-in skipped)",
        };
      },
      extraSecrets
    )
  );

  checks.push(
    await runCheck(
      "security.tenant_org_id.server_bound_rejection",
      "security",
      "tenant_org_id strictly server-bound (rejected from client args & never leaked)",
      async () => {
        const injectedTenantId = "00000000-0000-4000-8000-000000000001";
        const clientGate = guardToolInvocation(
          "subscribe_changes",
          { domains: ["tax"], delivery_mode: "in_app_only", tenant_org_id: injectedTenantId },
          { ownerConfirmed: true }
        );
        if (clientGate.allowed || clientGate.code !== "TENANT_ORG_ID_FORBIDDEN") {
          throw new Error("Client guardrail failed to reject client-supplied tenant_org_id");
        }

        if (discoveredTools.length === 0) {
          throw new Error(
            "Cannot verify zero tenant_org_id schema exposure: tools/list discovered 0 tools"
          );
        }

        const leakedInSchema = discoveredTools
          .filter((t) => containsTenantOrgIdKey(t.inputSchema?.properties ?? {}))
          .map((t) => t.name);
        if (leakedInSchema.length > 0) {
          throw new Error(
            `SECURITY FAILURE: tenant_org_id exposed in tool schema(s): ${leakedInSchema.join(", ")}`
          );
        }

        if (shouldProbeServerSecurity) {
          const serverRes = await invokeTool("subscribe_changes", {
            domains: ["tax"],
            delivery_mode: "in_app_only",
            tenant_org_id: injectedTenantId,
          });
          const verdict = classifySecurityProbe(
            serverRes,
            /tenant_org_id|additional\s+propert|unrecognized\s+key|unexpected\s+(?:property|field|argument)/i,
            "client-supplied tenant_org_id"
          );
          if (verdict.outcome === "fail") {
            throw new Error(verdict.message);
          }
          if (
            serverRes.payload &&
            typeof serverRes.payload === "object" &&
            containsTenantOrgIdKey(serverRes.payload)
          ) {
            throw new Error(
              "SECURITY FAILURE: Target MCP server leaked tenant_org_id key in response payload!"
            );
          }
          if (verdict.outcome === "skip") {
            if (probeServerSecurityRejections === true) {
              throw new Error(`Explicit security probe requested, but ${verdict.message}`);
            }
            return {
              status: "skip",
              message: verdict.message,
            };
          }
        }

        return {
          status: "pass",
          message: shouldProbeServerSecurity
            ? "Verified tenant_org_id is absent from all 22 schemas and rejected fail-closed by client & server"
            : "Verified tenant_org_id is absent from all 22 schemas and rejected by client guardrail (live write-tool server probe opt-in skipped)",
        };
      },
      extraSecrets
    )
  );

  const totalDurationMs = Date.now() - suiteStart;
  const passedCount = checks.filter((c) => c.status === "pass").length;
  const failedCount = checks.filter((c) => c.status === "fail").length;
  const skippedCount = checks.filter((c) => c.status === "skip").length;

  const report = {
    harnessVersion: HARNESS_VERSION,
    timestamp: new Date().toISOString(),
    mode,
    transportMode: client.lastContentType.includes("text/event-stream") ? "sse" : transportMode,
    endpoint: normalizedEndpoint,
    protocolVersion: negotiatedProtocol,
    asOfDate: validAsOf,
    manifestSource: manifest.source,
    passed: failedCount === 0 && passedCount > 0,
    summary: {
      total: checks.length,
      passed: passedCount,
      failed: failedCount,
      skipped: skippedCount,
      durationMs: totalDurationMs,
    },
    parity: paritySummary,
    checks,
    disclaimer: BILINGUAL_DISCLAIMER,
  };

  return redactObjectDeep(report, extraSecrets);
}
