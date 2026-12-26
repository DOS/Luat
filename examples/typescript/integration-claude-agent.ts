import { realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DosLawClient,
  MCP_PROTOCOL_VERSION,
  createLawToolExecutor,
  normalizeDocNumber,
  toAnthropicTools,
  type AnthropicTool,
  type CheckObligationsResponse,
  type EvidencePack,
  type LawToolFilterOptions,
  type LawToolName,
  type VerifyCitationResponse,
} from "../../sdks/typescript/dist/index.js";

export const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_DOS_LAW_MCP_URL = "https://api.dos.ai/mcp/law";
export const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-4-5";
export const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";
export const OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo";

export type ClaudeAgentSafetyMode = "knowledge" | "execution";

export const KNOWLEDGE_READ_ONLY_TOOL_NAMES: readonly LawToolName[] = [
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
  "screen_decree_141",
  "screen_decree_441",
  "check_vat_2027",
  "check_pit_bhxh_2026",
];

export const EXECUTION_TOOL_NAMES: readonly LawToolName[] = [
  "check_obligations",
  "check_effectiveness",
  "verify_citation",
  "get_article",
];

export const PAID_EXECUTION_TOOL_NAMES: readonly LawToolName[] = [
  "check_obligations",
  "subscribe_changes",
  "assess_regulatory_impact",
  "check_business_risk",
  "check_invoice_vendor_risk",
];

export const ALL_DOS_LAW_TOOL_NAMES: readonly LawToolName[] = [
  ...KNOWLEDGE_READ_ONLY_TOOL_NAMES,
  ...PAID_EXECUTION_TOOL_NAMES,
];
const ALL_DOS_LAW_TOOL_SET: ReadonlySet<string> = new Set(ALL_DOS_LAW_TOOL_NAMES);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_EXECUTION_WARNING_RE =
  /\b(?:stale|unverified|silver|missing|expired|repealed|replaced|outdated|escalate)\b/i;

export const NON_PROFESSIONAL_ADVICE_DISCLAIMER_EN =
  "Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.";

export const NON_PROFESSIONAL_ADVICE_DISCLAIMER_VI =
  "Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.";

export function assertNonProfessionalAdviceDisclaimer(disclaimer: {
  en?: unknown;
  vi?: unknown;
}): { en: string; vi: string } {
  const en = typeof disclaimer?.en === "string" ? disclaimer.en.trim() : "";
  const vi = typeof disclaimer?.vi === "string" ? disclaimer.vi.trim() : "";
  if (
    !en.toLowerCase().includes("not legal advice") ||
    !en.toLowerCase().includes("not professional advice") ||
    !vi.toLowerCase().includes("không phải tư vấn pháp lý") ||
    !vi.toLowerCase().includes("không thay thế tư vấn chuyên môn")
  ) {
    throw new CitationGuardError(
      "Fail-closed disclaimer guard: EN/VI non-professional-advice disclaimer is missing or incomplete.",
      { code: "MISSING_DISCLAIMER", verdict: null }
    );
  }
  return { en, vi };
}

export const CLAUDE_AGENT_KNOWLEDGE_PROMPT = [
  "Bạn là trợ lý tra cứu pháp luật Việt Nam (Knowledge Mode) kết nối nền tảng DOS/Luat (api.dos.ai).",
  "1. Luôn gọi search_laws với as_of_date (YYYY-MM-DD), kiểm tra hiệu lực bằng check_effectiveness và xác minh trích dẫn bằng verify_citation.",
  "2. Mọi trích dẫn phải nêu rõ doc_number, node_uri, version_id, effectiveness_at_date và official_url.",
  '3. Nếu confidence là "insufficient_evidence" hoặc verify_citation không đạt verdict "supported", hãy từ chối rõ ràng và tuyệt đối không suy đoán.',
  `4. Luôn kèm tuyên bố miễn trừ trách nhiệm: ${NON_PROFESSIONAL_ADVICE_DISCLAIMER_VI}`,
].join("\n");

export const CLAUDE_AGENT_EXECUTION_PROMPT = [
  "You are a Vietnamese compliance execution assistant operating in Execution Mode (api.dos.ai).",
  '1. Only rely on deterministic rules returned by check_obligations with status "human_approved" linked to immutable Gold source_version_ids.',
  "2. Fail closed and escalate to human review whenever approved rules are missing, stale, or Silver-only.",
  "3. Never pass tenant_org_id in tool arguments (tenant identity is bound strictly server-side from DOS_API_KEY).",
  `4. Always include the non-professional-advice disclaimer: ${NON_PROFESSIONAL_ADVICE_DISCLAIMER_EN}`,
].join("\n");

export interface ClaudeAgentHttpMcpServerConfig {
  type: "http";
  url: string;
  headers: {
    Authorization: string;
    "MCP-Protocol-Version": string;
  };
}

export interface ClaudeAgentMcpConfigResult {
  mode: ClaudeAgentSafetyMode;
  serverName: string;
  mcpServers: Record<string, ClaudeAgentHttpMcpServerConfig>;
  allowedTools: string[];
  disallowedTools: string[];
}

export interface ClaudeAgentMcpConfigOptions {
  apiKey?: string;
  endpoint?: string;
  serverName?: string;
  protocolVersion?: string;
  mode?: ClaudeAgentSafetyMode;
  allowSubscribeChanges?: boolean;
}

export interface ClaudeAgentToolboxOptions {
  mode?: ClaudeAgentSafetyMode;
  includePaid?: boolean;
  readOnlyOnly?: boolean;
  allowSubscribeChanges?: boolean;
  failMode?: "throw" | "block";
  names?: readonly LawToolName[];
}

export interface VerifiedCitationRecord {
  toolName: string;
  citedDocNumber: string;
  citedArticle?: string;
  asOfDate?: string;
  verdict: VerifyCitationResponse["verdict"];
  citationExists: boolean;
  effectiveOnDate: boolean | null;
  resolvedNodeUri?: string;
}

export interface ClaudeAgentHookInput {
  hook_event_name: "PreToolUse" | "PostToolUse" | string;
  tool_name: string;
  tool_input?: unknown;
  tool_response?: unknown;
  tool_result?: unknown;
}

export interface ClaudeAgentHookOutput {
  decision?: "block";
  reason?: string;
  hookSpecificOutput?: {
    hookEventName: "PreToolUse" | "PostToolUse";
    permissionDecision?: "allow" | "deny";
    permissionDecisionReason?: string;
    updatedInput?: Record<string, unknown>;
    additionalContext?: string;
  };
}

export type ClaudeAgentHookCallback = (
  input: ClaudeAgentHookInput,
  toolUseId?: string | null
) => Promise<ClaudeAgentHookOutput>;

export interface ClaudeAgentHookMatcher {
  matcher?: string;
  hooks: ClaudeAgentHookCallback[];
}

export interface ClaudeAgentHooksConfig {
  PreToolUse: ClaudeAgentHookMatcher[];
  PostToolUse: ClaudeAgentHookMatcher[];
}

export interface ClaudeAgentLawToolbox {
  mode: ClaudeAgentSafetyMode;
  tools: AnthropicTool[];
  toolNames: LawToolName[];
  executeTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  ledger: VerifiedCitationRecord[];
  executionLedger: CheckObligationsResponse[];
  hooks: ClaudeAgentHooksConfig;
}

export interface ClaudeAgentWorkflowResult {
  mode: "offline" | "live";
  agentMode: ClaudeAgentSafetyMode;
  anthropicToolCount: number;
  toolNames: LawToolName[];
  mcpEndpoint: string;
  allowedMcpTools: string[];
  disallowedMcpTools: string[];
  searchConfidence: string;
  topCitation: string | null;
  versionId: string | null;
  officialUrl: string | null;
  effectivenessStatus: string | null;
  citationVerdict: string | null;
  verifiedCitationCount: number;
  paidToolBlockedInKnowledgeMode: boolean;
  executionObligationCount: number | null;
  disclaimer: { en: string; vi: string };
}

export interface AnthropicMessagesLoopResult {
  answer: string;
  rounds: number;
  toolCalls: string[];
  verifiedCitations: VerifiedCitationRecord[];
  approvedObligationCount: number;
  abstained: boolean;
}

export class CitationGuardError extends Error {
  readonly code: string;
  readonly verdict: string | null;
  readonly citedDocNumber?: string;

  constructor(message: string, details: { code: string; verdict: string | null; citedDocNumber?: string }) {
    super(message);
    this.name = "CitationGuardError";
    this.code = details.code;
    this.verdict = details.verdict;
    this.citedDocNumber = details.citedDocNumber;
  }
}

export class ExecutionGateError extends Error {
  readonly code: string;

  constructor(message: string, code = "EXECUTION_GATE_BLOCKED") {
    super(message);
    this.name = "ExecutionGateError";
    this.code = code;
  }
}

export function isAllowedEndpointUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeToolBaseName(toolName: string): string {
  const mcpMatch = /^mcp__.+__(.+)$/.exec(toolName);
  return mcpMatch?.[1] ?? toolName;
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractCitedArticle(nodeUri: string | undefined): string | undefined {
  if (!nodeUri) {
    return undefined;
  }
  const match = /\/art-(\d+[a-z]?)/.exec(nodeUri);
  return match ? `Điều ${match[1]}` : undefined;
}

function unwrapHookToolPayload(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return {};
    }
    const parsed: unknown = JSON.parse(trimmed);
    return unwrapHookToolPayload(parsed);
  }
  if (Array.isArray(raw)) {
    return unwrapHookToolPayload({ content: raw });
  }
  if (!isPlainRecord(raw)) {
    throw new CitationGuardError("Tool response payload must be a JSON object.", {
      code: "MALFORMED_TOOL_RESPONSE",
      verdict: null,
    });
  }
  if (raw["isError"] === true) {
    const content = raw["content"];
    const errText =
      Array.isArray(content) &&
      isPlainRecord(content[0]) &&
      typeof content[0]["text"] === "string"
        ? content[0]["text"]
        : "MCP tool execution returned isError=true.";
    throw new CitationGuardError(`Fail-closed guard: tool returned error (${errText}).`, {
      code: "TOOL_EXECUTION_ERROR",
      verdict: null,
    });
  }
  if (isPlainRecord(raw["structuredContent"])) {
    return raw["structuredContent"];
  }
  const content = raw["content"];
  if (Array.isArray(content)) {
    const textBlock = content.find(
      (item): item is { type: string; text: string } =>
        isPlainRecord(item) && item["type"] === "text" && typeof item["text"] === "string"
    );
    if (textBlock) {
      const parsed: unknown = JSON.parse(textBlock.text);
      if (isPlainRecord(parsed)) {
        return parsed;
      }
    }
  }
  return raw;
}

/**
 * Builds a Claude Agent SDK `mcpServers` + `allowedTools` / `disallowedTools` configuration
 * targeting DOS Legal Core's Streamable HTTP MCP endpoint (`https://api.dos.ai/mcp/law`).
 */
export function createClaudeAgentMcpConfig(
  options: ClaudeAgentMcpConfigOptions = {}
): ClaudeAgentMcpConfigResult {
  const mode: ClaudeAgentSafetyMode = options.mode ?? "knowledge";
  const serverName = options.serverName?.trim() || "dos-law";
  if (serverName.includes("__")) {
    throw new Error(`Invalid MCP serverName "${serverName}": cannot contain '__'.`);
  }
  const endpoint = (options.endpoint?.trim() || DEFAULT_DOS_LAW_MCP_URL).replace(/\/+$/, "");
  if (!isAllowedEndpointUrl(endpoint)) {
    throw new Error(
      `Invalid MCP endpoint "${endpoint}": must use https:// or local loopback without embedded credentials.`
    );
  }

  const protocolVersion = options.protocolVersion?.trim() || MCP_PROTOCOL_VERSION;
  const authToken = options.apiKey?.trim() || "${DOS_API_KEY}";

  const allowedNames: LawToolName[] =
    mode === "knowledge"
      ? [...KNOWLEDGE_READ_ONLY_TOOL_NAMES]
      : options.allowSubscribeChanges
        ? [...ALL_DOS_LAW_TOOL_NAMES]
        : [...EXECUTION_TOOL_NAMES];

  const allowedSet = new Set<LawToolName>(allowedNames);

  return {
    mode,
    serverName,
    mcpServers: {
      [serverName]: {
        type: "http",
        url: endpoint,
        headers: {
          Authorization: `Bearer ${authToken}`,
          "MCP-Protocol-Version": protocolVersion,
        },
      },
    },
    allowedTools: allowedNames.map((name) => `mcp__${serverName}__${name}`),
    disallowedTools: ALL_DOS_LAW_TOOL_NAMES
      .filter((name) => !allowedSet.has(name))
      .map((name) => `mcp__${serverName}__${name}`),
  };
}

/**
 * Strict fail-closed validator for `verify_citation` results.
 * Rejects unverified, contradicted, expired, missing, ineffective, or ungrounded responses.
 */
export function validateCitationVerdict(
  payload: unknown,
  options: {
    citedDocNumber?: string;
    allowPartial?: boolean;
    requireEffectiveOnDate?: boolean;
  } = {}
): VerifyCitationResponse {
  const unpacked = unwrapHookToolPayload(payload);
  const verdict = typeof unpacked["verdict"] === "string" ? unpacked["verdict"] : null;
  const citationExists = unpacked["citation_exists"] === true;
  const hasEffectiveOnDate =
    "effective_on_date" in unpacked &&
    (typeof unpacked["effective_on_date"] === "boolean" || unpacked["effective_on_date"] === null);
  const effectiveOnDate =
    typeof unpacked["effective_on_date"] === "boolean" ? unpacked["effective_on_date"] : null;

  const allowedVerdicts = options.allowPartial
    ? new Set(["supported", "partially_supported"])
    : new Set(["supported"]);

  if (!verdict || !allowedVerdicts.has(verdict)) {
    throw new CitationGuardError(
      `Fail-closed citation guard rejected verdict="${verdict ?? "missing"}" for ${options.citedDocNumber ?? "citation"}.`,
      { code: "UNVERIFIED_CITATION", verdict, citedDocNumber: options.citedDocNumber }
    );
  }
  if (!citationExists) {
    throw new CitationGuardError(
      `Fail-closed citation guard: citation_exists is not true for ${options.citedDocNumber ?? "citation"}.`,
      { code: "CITATION_NOT_FOUND", verdict, citedDocNumber: options.citedDocNumber }
    );
  }
  if (!hasEffectiveOnDate) {
    throw new CitationGuardError(
      `Fail-closed citation guard: verify_citation response missing effective_on_date for ${options.citedDocNumber ?? "citation"}.`,
      { code: "MALFORMED_TOOL_RESPONSE", verdict, citedDocNumber: options.citedDocNumber }
    );
  }
  if (effectiveOnDate === false || (options.requireEffectiveOnDate && effectiveOnDate !== true)) {
    throw new CitationGuardError(
      `Fail-closed citation guard: citation is not effective on target date for ${options.citedDocNumber ?? "citation"}.`,
      { code: "CITATION_INEFFECTIVE", verdict, citedDocNumber: options.citedDocNumber }
    );
  }

  if (!isPlainRecord(unpacked["evidence_pack"])) {
    throw new CitationGuardError(
      `Fail-closed citation guard: verify_citation response missing evidence_pack for ${options.citedDocNumber ?? "citation"}.`,
      { code: "INSUFFICIENT_EVIDENCE", verdict, citedDocNumber: options.citedDocNumber }
    );
  }
  const evidencePack = unpacked["evidence_pack"] as unknown as EvidencePack;
  if (evidencePack.confidence === "insufficient_evidence") {
    throw new CitationGuardError(
      `Fail-closed citation guard: verify_citation returned insufficient_evidence for ${options.citedDocNumber ?? "citation"}.`,
      { code: "INSUFFICIENT_EVIDENCE", verdict, citedDocNumber: options.citedDocNumber }
    );
  }
  if (!Array.isArray(evidencePack.evidence) || evidencePack.evidence.length === 0) {
    throw new CitationGuardError(
      `Fail-closed citation guard: verify_citation evidence_pack has no grounded evidence items for ${options.citedDocNumber ?? "citation"}.`,
      { code: "INSUFFICIENT_EVIDENCE", verdict, citedDocNumber: options.citedDocNumber }
    );
  }
  const topStatus = evidencePack.evidence[0]?.effectiveness_at_date;
  if (topStatus === "expired" || topStatus === "not_yet_effective") {
    throw new CitationGuardError(
      `Fail-closed citation guard: underlying evidence has effectiveness_at_date="${topStatus}".`,
      { code: "CITATION_INEFFECTIVE", verdict, citedDocNumber: options.citedDocNumber }
    );
  }

  return unpacked as unknown as VerifyCitationResponse;
}

/**
 * Strict fail-closed validator for Execution Mode (`check_obligations`).
 * Requires at least one deterministic rule with `status === "human_approved"`
 * backed by valid immutable Gold UUID `source_version_ids` and no stale-dependency warnings.
 */
export function validateExecutionObligations(payload: unknown): CheckObligationsResponse {
  const unpacked = unwrapHookToolPayload(payload);
  const warnings = unpacked["warnings"];
  if (Array.isArray(warnings)) {
    for (const warning of warnings) {
      if (typeof warning === "string" && STALE_EXECUTION_WARNING_RE.test(warning)) {
        throw new ExecutionGateError(
          `Execution gate blocked: stale/unverified dependency warning ("${warning}"); escalate to human review.`
        );
      }
    }
  }
  const obligations = unpacked["obligations"];
  if (!Array.isArray(obligations) || obligations.length === 0) {
    throw new ExecutionGateError(
      "Execution gate blocked: no human_approved compliance obligations returned; escalate to human review."
    );
  }
  for (const item of obligations) {
    if (!isPlainRecord(item)) {
      throw new ExecutionGateError("Execution gate blocked: malformed obligation entry.");
    }
    if (item["status"] !== "human_approved") {
      throw new ExecutionGateError(
        `Execution gate blocked: obligation ${String(item["rule_code"] ?? "unknown")} is not human_approved.`
      );
    }
    const versionIds = item["source_version_ids"];
    if (
      !Array.isArray(versionIds) ||
      versionIds.length === 0 ||
      !versionIds.every((id) => typeof id === "string" && UUID_RE.test(id.trim()))
    ) {
      throw new ExecutionGateError(
        `Execution gate blocked: obligation ${String(item["rule_code"] ?? "unknown")} lacks valid Gold UUID source_version_ids.`
      );
    }
  }
  return unpacked as unknown as CheckObligationsResponse;
}

/**
 * Creates a Claude Agent SDK `PreToolUse` hook enforcing the `knowledge` vs `execution` boundary
 * strictly on DOS Law tools without auto-approving unrelated SDK tools (`Bash`, `Edit`, etc.),
 * and stripping `tenant_org_id` from `subscribe_changes` arguments.
 */
export function createModePreToolUseHook(
  mode: ClaudeAgentSafetyMode,
  options: { allowSubscribeChanges?: boolean; serverName?: string } = {}
): ClaudeAgentHookCallback {
  const paidTools = new Set<string>(PAID_EXECUTION_TOOL_NAMES);
  const expectedPrefix = options.serverName ? `mcp__${options.serverName}__` : null;

  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") {
      return {};
    }
    if (expectedPrefix && input.tool_name.startsWith("mcp__") && !input.tool_name.startsWith(expectedPrefix)) {
      return {};
    }
    const baseName = normalizeToolBaseName(input.tool_name);
    if (!ALL_DOS_LAW_TOOL_SET.has(baseName)) {
      // Never emit permissionDecision:"allow" for unrelated tools (Bash, Edit, WebFetch, etc.).
      return {};
    }

    if (mode === "knowledge" && paidTools.has(baseName)) {
      return {
        decision: "block",
        reason: `Knowledge mode forbids paid/execution tool "${baseName}".`,
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: `Knowledge mode permits only the 17 Free read-only tools; "${baseName}" requires Execution mode.`,
        },
      };
    }

    if (baseName === "subscribe_changes") {
      if (!options.allowSubscribeChanges) {
        return {
          decision: "block",
          reason: "subscribe_changes is disabled unless allowSubscribeChanges is enabled.",
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: "Mutating subscribe_changes tool is disabled by policy.",
          },
        };
      }
      if (isPlainRecord(input.tool_input) && "tenant_org_id" in input.tool_input) {
        const sanitized = { ...input.tool_input };
        delete sanitized["tenant_org_id"];
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            updatedInput: sanitized,
          },
        };
      }
    }

    return {};
  };
}

/**
 * Creates a Claude Agent SDK `PostToolUse` hook acting as a strict fail-closed
 * `verify_citation` post-hook guard (and `execution` mode `check_obligations` guard).
 */
export function createVerifyCitationPostHook(
  options: {
    mode?: ClaudeAgentSafetyMode;
    failMode?: "throw" | "block";
    allowPartial?: boolean;
    requireEffectiveOnDate?: boolean;
    ledger?: VerifiedCitationRecord[];
    executionLedger?: CheckObligationsResponse[];
  } = {}
): ClaudeAgentHookCallback {
  const mode = options.mode ?? "knowledge";
  const failMode = options.failMode ?? "throw";

  return async (input) => {
    if (input.hook_event_name !== "PostToolUse") {
      return {};
    }
    const baseName = normalizeToolBaseName(input.tool_name);
    const rawPayload = input.tool_response ?? input.tool_result;

    if (baseName === "search_laws") {
      if (rawPayload === undefined || rawPayload === null) {
        return {};
      }
      try {
        const unpacked = unwrapHookToolPayload(rawPayload);
        if (unpacked["confidence"] === "insufficient_evidence") {
          return {
            hookSpecificOutput: {
              hookEventName: "PostToolUse",
              additionalContext:
                "KNOWLEDGE SAFETY GUARD: search_laws returned confidence='insufficient_evidence'. Abstain clearly and do not fabricate legal citations.",
            },
          };
        }
        return {};
      } catch (err) {
        if (failMode === "throw") {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        return {
          decision: "block",
          reason: msg,
          hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: msg },
        };
      }
    }

    if (baseName === "check_obligations") {
      if (mode !== "execution") {
        const reason = "Execution tool check_obligations is disallowed in knowledge mode.";
        if (failMode === "throw") {
          throw new ExecutionGateError(reason);
        }
        return {
          decision: "block",
          reason,
          hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: reason },
        };
      }
      try {
        const checked = validateExecutionObligations(rawPayload);
        if (options.executionLedger) {
          options.executionLedger.push(checked);
        }
        return {
          hookSpecificOutput: {
            hookEventName: "PostToolUse",
            additionalContext: `Execution gate verified ${checked.obligations.length} human_approved obligation(s) with Gold source_version_ids.`,
          },
        };
      } catch (err) {
        if (failMode === "throw") {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        return {
          decision: "block",
          reason: msg,
          hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: msg },
        };
      }
    }

    if (baseName !== "verify_citation") {
      return {};
    }

    const toolInput = isPlainRecord(input.tool_input) ? input.tool_input : {};
    const citedDocNumber =
      typeof toolInput["cited_doc_number"] === "string"
        ? toolInput["cited_doc_number"]
        : "unknown";
    const citedArticle =
      typeof toolInput["cited_article"] === "string" ? toolInput["cited_article"] : undefined;
    const asOfDate =
      typeof toolInput["as_of_date"] === "string" ? toolInput["as_of_date"] : undefined;

    try {
      const verified = validateCitationVerdict(rawPayload, {
        citedDocNumber,
        allowPartial: options.allowPartial,
        requireEffectiveOnDate: options.requireEffectiveOnDate ?? asOfDate !== undefined,
      });
      const resolvedNodeUri = verified.evidence_pack?.evidence?.[0]?.node_uri;
      if (options.ledger) {
        options.ledger.push({
          toolName: input.tool_name,
          citedDocNumber,
          ...(citedArticle !== undefined ? { citedArticle } : {}),
          ...(asOfDate !== undefined ? { asOfDate } : {}),
          verdict: verified.verdict,
          citationExists: verified.citation_exists,
          effectiveOnDate: verified.effective_on_date,
          ...(resolvedNodeUri !== undefined ? { resolvedNodeUri } : {}),
        });
      }
      return {
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: `Citation verified (${verified.verdict}) for ${citedDocNumber}${asOfDate ? ` as of ${asOfDate}` : ""}.`,
        },
      };
    } catch (err) {
      if (failMode === "throw") {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      return {
        decision: "block",
        reason: msg,
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: `FAIL-CLOSED CITATION GUARD: ${msg}`,
        },
      };
    }
  };
}

const DOC_NUMBER_IN_TEXT_RE = /(?<![\p{L}\p{N}_])\d+\/\d{4}\/[A-ZĐ][A-Z0-9Đ]*(?:-[A-Z0-9Đ]+)*(?![\p{L}\p{N}_])/giu;
const SHORT_DOC_NUMBER_SOURCE =
  "(?<![\\p{L}\\p{N}_])(?:Nghị\\s*định|Thông\\s*tư(?:\\s+liên\\s+tịch)?|Quyết\\s*định|Luật|Nghị\\s*quyết|Pháp\\s*lệnh|Chỉ\\s*thị)\\s+(?:số\\s+)?(\\d+\\/\\d{4})(?![\\/\\p{L}\\p{N}_])";
const SHORT_DOC_NUMBER_IN_TEXT_RE = new RegExp(SHORT_DOC_NUMBER_SOURCE, "giu");
const CANONICAL_URI_IN_TEXT_RE =
  /(?<![\p{L}\p{N}_])vn\/[a-z]+\/\d{4}\/[a-z0-9-]+(?:\/[a-z0-9-]+)*(?![\p{L}\p{N}_])/giu;
const ARTICLE_IN_TEXT_RE = /(?<![\p{L}\p{N}_])Điều\s+(\d+[a-z]?)(?![\p{L}\p{N}_])/giu;

const DOC_MODIFIER_WORDS = new Set([
  "của",
  "thuộc",
  "tại",
  "và",
  "với",
  "số",
  "điều",
  "khoản",
  "điểm",
  "mục",
  "nghị",
  "định",
  "bộ",
  "luật",
  "thông",
  "tư",
  "liên",
  "tịch",
  "quyết",
  "pháp",
  "lệnh",
  "chỉ",
  "thị",
  "hiến",
  "văn",
  "bản",
  "hợp",
  "nhất",
]);

function isImmediateFollowingDocGap(gapAfterArticle: string): boolean {
  if (gapAfterArticle.length > 160 || /[.;\n)]/.test(gapAfterArticle)) {
    return false;
  }
  const tokens = gapAfterArticle
    .trim()
    .toLowerCase()
    .split(/[\s,():]+/)
    .filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === "và") {
      const next = tokens[i + 1];
      if (!next || !/^(?:điều|khoản|điểm|mục|\d+[a-zđ]?)$/iu.test(next)) {
        return false;
      }
      continue;
    }
    if (!DOC_MODIFIER_WORDS.has(tok) && !/^(?:\d+[a-zđ]?|[a-zđ])$/iu.test(tok)) {
      return false;
    }
  }
  return true;
}

/**
 * Ensures at least one `verify_citation` call passed the PostToolUse guard before emitting an answer.
 * When `answerText` is provided, every document number, cited article (`Điều N`), and Canonical URI
 * in the answer must match a verified ledger entry (with per-document article pairing when document
 * numbers appear alongside articles). Pass `{ consume: true }` in multi-turn loops.
 */
export function assertTurnHasVerifiedCitations(
  ledger: VerifiedCitationRecord[],
  options: { consume?: boolean; answerText?: string } = {}
): void {
  if (ledger.length === 0) {
    throw new CitationGuardError(
      "Fail-closed citation guard: answer cannot be released without at least one verified citation.",
      { code: "NO_VERIFIED_CITATIONS", verdict: null }
    );
  }

  if (typeof options.answerText === "string" && options.answerText.length > 0) {
    const verifiedDocs = new Set(ledger.map((item) => normalizeDocNumber(item.citedDocNumber)));
    const verifiedUris = new Set(
      ledger
        .map((item) => item.resolvedNodeUri?.trim().toLowerCase())
        .filter((uri): uri is string => Boolean(uri))
    );
    const verifiedArticles = new Set<string>();
    const verifiedDocArticles = new Map<string, Set<string>>();
    for (const item of ledger) {
      const normDoc = normalizeDocNumber(item.citedDocNumber);
      let docArticleSet = verifiedDocArticles.get(normDoc);
      if (!docArticleSet) {
        docArticleSet = new Set<string>();
        verifiedDocArticles.set(normDoc, docArticleSet);
      }
      const citedMatch = item.citedArticle
        ? /(\d+[a-z]?)/i.exec(item.citedArticle)
        : null;
      if (citedMatch?.[1]) {
        const artId = citedMatch[1].toLowerCase();
        verifiedArticles.add(artId);
        docArticleSet.add(artId);
      }
      const uriMatch = item.resolvedNodeUri
        ? /\/art-(\d+[a-z]?)(?:\/|$)/i.exec(item.resolvedNodeUri)
        : null;
      if (uriMatch?.[1]) {
        const artId = uriMatch[1].toLowerCase();
        verifiedArticles.add(artId);
        docArticleSet.add(artId);
      }
    }

    const docOccurrences: Array<{ doc: string; start: number; end: number }> = [];
    const verifiedByPrefix = new Map<string, Set<string>>();
    for (const normDoc of verifiedDocs) {
      const prefixMatch = /^(\d+-\d{4})(?:-|$)/.exec(normDoc);
      if (prefixMatch?.[1]) {
        let docsForPrefix = verifiedByPrefix.get(prefixMatch[1]);
        if (!docsForPrefix) {
          docsForPrefix = new Set<string>();
          verifiedByPrefix.set(prefixMatch[1], docsForPrefix);
        }
        docsForPrefix.add(normDoc);
      }
    }
    for (const docMatch of options.answerText.matchAll(DOC_NUMBER_IN_TEXT_RE)) {
      const rawDoc = docMatch[0];
      const normDoc = normalizeDocNumber(rawDoc);
      if (!verifiedDocs.has(normDoc)) {
        throw new CitationGuardError(
          `Fail-closed citation guard: answer cites unverified document "${rawDoc}".`,
          { code: "UNVERIFIED_CITATION", verdict: null, citedDocNumber: rawDoc }
        );
      }
      const start = docMatch.index ?? 0;
      docOccurrences.push({ doc: normDoc, start, end: start + rawDoc.length });
    }
    for (const shortMatch of options.answerText.matchAll(SHORT_DOC_NUMBER_IN_TEXT_RE)) {
      const shortNum = shortMatch[1];
      if (!shortNum) continue;
      const matchingDocs = verifiedByPrefix.get(normalizeDocNumber(shortNum));
      if (!matchingDocs || matchingDocs.size === 0) {
        throw new CitationGuardError(
          `Fail-closed citation guard: answer cites unverified document "${shortMatch[0]}".`,
          { code: "UNVERIFIED_CITATION", verdict: null, citedDocNumber: shortNum }
        );
      }
      if (matchingDocs.size === 1) {
        const [onlyDoc] = Array.from(matchingDocs);
        const start = shortMatch.index ?? 0;
        docOccurrences.push({ doc: onlyDoc, start, end: start + shortMatch[0].length });
      }
    }
    docOccurrences.sort((a, b) => a.start - b.start);

    for (const articleMatch of options.answerText.matchAll(ARTICLE_IN_TEXT_RE)) {
      const artId = articleMatch[1]?.toLowerCase();
      if (!artId) continue;
      if (!verifiedArticles.has(artId)) {
        throw new CitationGuardError(
          `Fail-closed citation guard: answer cites unverified article "Điều ${articleMatch[1]}".`,
          { code: "UNVERIFIED_CITATION", verdict: null }
        );
      }
      if (docOccurrences.length > 0) {
        const artStart = articleMatch.index ?? 0;
        const artEnd = artStart + articleMatch[0].length;
        const nextDoc = docOccurrences.find((d) => d.start >= artEnd);
        const prevDoc = [...docOccurrences].reverse().find((d) => d.end <= artStart);
        let boundDoc: string | undefined;
        if (
          nextDoc &&
          isImmediateFollowingDocGap(options.answerText.slice(artEnd, nextDoc.start))
        ) {
          boundDoc = nextDoc.doc;
        } else if (prevDoc) {
          boundDoc = prevDoc.doc;
        } else if (docOccurrences.length === 1) {
          boundDoc = docOccurrences[0].doc;
        }
        if (boundDoc) {
          const docArticles = verifiedDocArticles.get(boundDoc);
          if (!docArticles || !docArticles.has(artId)) {
            throw new CitationGuardError(
              `Fail-closed citation guard: answer cites unverified article "Điều ${articleMatch[1]}" for document "${boundDoc}".`,
              { code: "UNVERIFIED_CITATION", verdict: null, citedDocNumber: boundDoc }
            );
          }
        }
      }
    }

    const uriMatches = options.answerText.match(CANONICAL_URI_IN_TEXT_RE) ?? [];
    for (const rawUri of uriMatches) {
      const normalizedUri = rawUri.trim().toLowerCase();
      const matched = Array.from(verifiedUris).some(
        (verified) => verified === normalizedUri || verified.startsWith(`${normalizedUri}/`)
      );
      if (!matched) {
        throw new CitationGuardError(
          `Fail-closed citation guard: answer cites unverified Canonical URI "${rawUri}".`,
          { code: "UNVERIFIED_CITATION", verdict: null }
        );
      }
    }
  }

  if (options.consume) {
    ledger.length = 0;
  }
}

/**
 * Ensures at least one `check_obligations` call passed the Execution Mode PostToolUse guard
 * (`human_approved` + valid Gold `source_version_ids` + no stale warnings) before releasing advice.
 */
export function assertTurnHasApprovedObligations(
  executionLedger: CheckObligationsResponse[],
  options: { consume?: boolean } = {}
): void {
  if (executionLedger.length === 0) {
    throw new ExecutionGateError(
      "Execution gate blocked: answer cannot be released without validated human_approved obligations from check_obligations."
    );
  }
  if (options.consume) {
    executionLedger.length = 0;
  }
}

export function createClaudeAgentHooks(options: {
  mode?: ClaudeAgentSafetyMode;
  serverName?: string;
  failMode?: "throw" | "block";
  allowPartial?: boolean;
  requireEffectiveOnDate?: boolean;
  allowSubscribeChanges?: boolean;
  ledger?: VerifiedCitationRecord[];
  executionLedger?: CheckObligationsResponse[];
} = {}): ClaudeAgentHooksConfig {
  const mode = options.mode ?? "knowledge";
  const serverPrefix = options.serverName
    ? `mcp__${escapeRegExpLiteral(options.serverName)}__`
    : "mcp__.+__";
  const allLawToolsPattern = ALL_DOS_LAW_TOOL_NAMES.join("|");

  return {
    PreToolUse: [
      {
        matcher: `(?:${serverPrefix})?(?:${allLawToolsPattern})`,
        hooks: [
          createModePreToolUseHook(mode, {
            allowSubscribeChanges: options.allowSubscribeChanges,
            ...(options.serverName !== undefined ? { serverName: options.serverName } : {}),
          }),
        ],
      },
    ],
    PostToolUse: [
      {
        matcher: `(?:${serverPrefix})?(?:search_laws|verify_citation|check_obligations)`,
        hooks: [
          createVerifyCitationPostHook({
            mode,
            failMode: options.failMode ?? "throw",
            allowPartial: options.allowPartial,
            requireEffectiveOnDate: options.requireEffectiveOnDate,
            ledger: options.ledger,
            executionLedger: options.executionLedger,
          }),
        ],
      },
    ],
  };
}

async function runHooksForEvent(
  matchers: ClaudeAgentHookMatcher[],
  input: ClaudeAgentHookInput,
  toolUseId?: string | null
): Promise<ClaudeAgentHookOutput | null> {
  let lastOutput: ClaudeAgentHookOutput | null = null;
  for (const entry of matchers) {
    if (
      entry.matcher &&
      entry.matcher !== "*" &&
      !new RegExp(`^(?:${entry.matcher})$`).test(input.tool_name)
    ) {
      continue;
    }
    for (const cb of entry.hooks) {
      const out = await cb(input, toolUseId);
      if (out?.decision === "block" || out?.hookSpecificOutput?.permissionDecision === "deny") {
        return out;
      }
      if (out && Object.keys(out).length > 0) {
        lastOutput = out;
      }
    }
  }
  return lastOutput;
}

export interface ClaudeSdkQueryOptions {
  model: string;
  systemPrompt: string;
  mcpServers: Record<string, ClaudeAgentHttpMcpServerConfig>;
  allowedTools: string[];
  disallowedTools: string[];
  hooks: ClaudeAgentHooksConfig;
}

/**
 * Builds a complete `options` object ready to pass to `@anthropic-ai/claude-agent-sdk`'s
 * `query({ prompt, options })` with Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)
 * and `PreToolUse` / `PostToolUse` citation & safety-split guards.
 *
 * Always create fresh options and `ledger` / `executionLedger` instances per session/query —
 * never share one `options` object or ledger across concurrent agent sessions.
 */
export function createClaudeSdkQueryOptions(options: {
  mode?: ClaudeAgentSafetyMode;
  apiKey: string;
  endpoint?: string;
  serverName?: string;
  model?: string;
  failMode?: "throw" | "block";
  allowPartial?: boolean;
  allowSubscribeChanges?: boolean;
  ledger?: VerifiedCitationRecord[];
  executionLedger?: CheckObligationsResponse[];
}): ClaudeSdkQueryOptions {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) {
    throw new Error(
      "createClaudeSdkQueryOptions requires a non-empty apiKey (DOS_API_KEY); query() does not expand ${DOS_API_KEY} placeholders."
    );
  }
  const mode: ClaudeAgentSafetyMode = options.mode ?? "knowledge";
  const ledger = options.ledger ?? [];
  const executionLedger = options.executionLedger ?? [];
  const mcp = createClaudeAgentMcpConfig({
    mode,
    apiKey,
    ...(options.endpoint !== undefined ? { endpoint: options.endpoint } : {}),
    ...(options.serverName !== undefined ? { serverName: options.serverName } : {}),
    ...(options.allowSubscribeChanges !== undefined
      ? { allowSubscribeChanges: options.allowSubscribeChanges }
      : {}),
  });
  const hooks = createClaudeAgentHooks({
    mode,
    serverName: mcp.serverName,
    failMode: options.failMode ?? "block",
    ...(options.allowPartial !== undefined ? { allowPartial: options.allowPartial } : {}),
    ...(options.allowSubscribeChanges !== undefined
      ? { allowSubscribeChanges: options.allowSubscribeChanges }
      : {}),
    ledger,
    executionLedger,
  });

  return {
    model: options.model?.trim() || DEFAULT_ANTHROPIC_MODEL,
    systemPrompt:
      mode === "knowledge" ? CLAUDE_AGENT_KNOWLEDGE_PROMPT : CLAUDE_AGENT_EXECUTION_PROMPT,
    mcpServers: mcp.mcpServers,
    allowedTools: mcp.allowedTools,
    disallowedTools: mcp.disallowedTools,
    hooks,
  };
}

/**
 * Builds Anthropic tool schemas (`toAnthropicTools`), a policy-scoped `createLawToolExecutor`,
 * and Claude Agent SDK `PreToolUse` / `PostToolUse` hooks with zero extra runtime dependencies.
 * `subscribe_changes` is disabled by default unless `allowSubscribeChanges: true` in `execution` mode.
 */
export function buildClaudeAgentLawToolbox(
  client: DosLawClient,
  options: ClaudeAgentToolboxOptions = {}
): ClaudeAgentLawToolbox {
  const mode: ClaudeAgentSafetyMode = options.mode ?? "knowledge";
  if (mode === "knowledge" && options.includePaid === true) {
    throw new Error("Knowledge mode cannot enable paid execution tools; use mode: 'execution'.");
  }
  if (mode === "knowledge" && options.allowSubscribeChanges === true) {
    throw new Error("Knowledge mode cannot enable subscribe_changes; use mode: 'execution'.");
  }

  const allowSubscribeChanges = mode === "execution" && options.allowSubscribeChanges === true;
  const effectiveReadOnlyOnly = allowSubscribeChanges ? (options.readOnlyOnly ?? false) : true;
  const filteredNames = options.names
    ? options.names.filter((n) => allowSubscribeChanges || n !== "subscribe_changes")
    : undefined;

  const filterOptions: LawToolFilterOptions = {
    includePaid: mode === "execution" ? (options.includePaid ?? true) : false,
    readOnlyOnly: effectiveReadOnlyOnly,
    ...(filteredNames ? { names: filteredNames } : {}),
  };

  const tools = toAnthropicTools(filterOptions);
  const executeTool = createLawToolExecutor(client, filterOptions);
  const ledger: VerifiedCitationRecord[] = [];
  const executionLedger: CheckObligationsResponse[] = [];
  const hooks = createClaudeAgentHooks({
    mode,
    failMode: options.failMode ?? "throw",
    allowSubscribeChanges,
    ledger,
    executionLedger,
  });

  return {
    mode,
    tools,
    toolNames: tools.map((t) => t.name),
    executeTool,
    ledger,
    executionLedger,
    hooks,
  };
}

/**
 * Runs an Anthropic Messages API tool-calling loop with `toAnthropicTools`, `createLawToolExecutor`,
 * `PreToolUse` safety mode enforcement, and strict fail-closed `PostToolUse` `verify_citation` /
 * `check_obligations` guarding.
 */
export async function runAnthropicMessagesLoopWithHooks(options: {
  dosClient: DosLawClient;
  anthropicApiKey: string;
  prompt: string;
  mode?: ClaudeAgentSafetyMode;
  allowSubscribeChanges?: boolean;
  failMode?: "throw" | "block";
  model?: string;
  maxRounds?: number;
  maxTokens?: number;
  anthropicBaseUrl?: string;
  anthropicVersion?: string;
  requireVerifiedCitation?: boolean;
  requireApprovedObligations?: boolean;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<AnthropicMessagesLoopResult> {
  const mode = options.mode ?? "knowledge";
  const baseUrl = (options.anthropicBaseUrl ?? DEFAULT_ANTHROPIC_BASE_URL).replace(/\/+$/, "");
  if (!isAllowedEndpointUrl(baseUrl)) {
    throw new Error(
      `Invalid anthropicBaseUrl "${baseUrl}": must use https:// or local loopback without embedded credentials.`
    );
  }

  const toolbox = buildClaudeAgentLawToolbox(options.dosClient, {
    mode,
    allowSubscribeChanges: options.allowSubscribeChanges,
    failMode: options.failMode ?? "block",
  });
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const anthropicVersion = options.anthropicVersion ?? DEFAULT_ANTHROPIC_VERSION;
  const maxRounds = options.maxRounds ?? 6;
  const model = options.model ?? DEFAULT_ANTHROPIC_MODEL;
  const maxTokens = options.maxTokens ?? 2048;

  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [
    { role: "user", content: options.prompt },
  ];
  const toolCalls: string[] = [];
  let abstainRequired = false;

  for (let round = 1; round <= maxRounds; round++) {
    const response = await fetchImpl(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": options.anthropicApiKey,
        "anthropic-version": anthropicVersion,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system:
          mode === "knowledge" ? CLAUDE_AGENT_KNOWLEDGE_PROMPT : CLAUDE_AGENT_EXECUTION_PROMPT,
        tools: toolbox.tools,
        messages,
      }),
      signal: AbortSignal.timeout(60_000),
    });

    if (!response.ok) {
      throw new Error(`Anthropic HTTP ${response.status}: ${(await response.text()).slice(0, 400)}`);
    }

    const payload = (await response.json()) as {
      content?: Array<{
        type: string;
        id?: string;
        name?: string;
        input?: unknown;
        text?: string;
      }>;
    };
    const blocks = Array.isArray(payload.content) ? payload.content : [];
    const toolUses = blocks.filter((b) => b?.type === "tool_use" && typeof b.name === "string");

    if (toolUses.length === 0) {
      const answer = blocks
        .filter((b) => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text!)
        .join("\n")
        .trim();

      if (mode === "knowledge") {
        if (abstainRequired && toolbox.ledger.length === 0) {
          if (
            /(?<![\p{L}\p{N}_])\d+\/\d{4}\/[A-ZĐ]/iu.test(answer) ||
            new RegExp(SHORT_DOC_NUMBER_SOURCE, "iu").test(answer) ||
            /(?<![\p{L}\p{N}_])vn\/[a-z]+\/\d{4}\//iu.test(answer) ||
            /(?<![\p{L}\p{N}_])Điều\s+\d+[a-z]?(?![\p{L}\p{N}_])/iu.test(answer)
          ) {
            throw new CitationGuardError(
              "Fail-closed citation guard: answer cited legal provisions despite insufficient_evidence abstention.",
              { code: "ABSTAIN_VIOLATED", verdict: null }
            );
          }
          return {
            answer,
            rounds: round,
            toolCalls,
            verifiedCitations: [],
            approvedObligationCount: 0,
            abstained: true,
          };
        }
        if (options.requireVerifiedCitation ?? true) {
          assertTurnHasVerifiedCitations(toolbox.ledger, { answerText: answer });
        }
      } else if (options.requireApprovedObligations ?? true) {
        assertTurnHasApprovedObligations(toolbox.executionLedger);
      }

      return {
        answer,
        rounds: round,
        toolCalls,
        verifiedCitations: [...toolbox.ledger],
        approvedObligationCount: toolbox.executionLedger.reduce(
          (sum, item) => sum + item.obligations.length,
          0
        ),
        abstained: false,
      };
    }

    messages.push({ role: "assistant", content: blocks });
    const toolResults: Array<Record<string, unknown>> = [];

    for (const toolUse of toolUses) {
      const toolName = toolUse.name!;
      const toolId = toolUse.id ?? `tool_${round}`;
      const rawInput = isPlainRecord(toolUse.input) ? toolUse.input : {};

      const preDecision = await runHooksForEvent(
        toolbox.hooks.PreToolUse,
        {
          hook_event_name: "PreToolUse",
          tool_name: toolName,
          tool_input: rawInput,
        },
        toolId
      );

      if (
        preDecision?.decision === "block" ||
        preDecision?.hookSpecificOutput?.permissionDecision === "deny"
      ) {
        toolResults.push({
          type: "tool_result",
          tool_use_id: toolId,
          is_error: true,
          content: JSON.stringify({
            error:
              preDecision.hookSpecificOutput?.permissionDecisionReason ??
              preDecision.reason ??
              "Blocked by PreToolUse policy hook",
          }),
        });
        continue;
      }

      const effectiveInput =
        preDecision?.hookSpecificOutput?.updatedInput ?? rawInput;
      toolCalls.push(toolName);
      let output: unknown;
      try {
        output = await toolbox.executeTool(toolName, effectiveInput);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        toolResults.push({
          type: "tool_result",
          tool_use_id: toolId,
          is_error: true,
          content: JSON.stringify({ error: msg }),
        });
        continue;
      }

      // PostToolUse throws CitationGuardError / ExecutionGateError fail-closed on invalid verdicts.
      const postOut = await runHooksForEvent(
        toolbox.hooks.PostToolUse,
        {
          hook_event_name: "PostToolUse",
          tool_name: toolName,
          tool_input: effectiveInput,
          tool_response: output,
        },
        toolId
      );

      if (postOut?.decision === "block") {
        toolResults.push({
          type: "tool_result",
          tool_use_id: toolId,
          is_error: true,
          content: JSON.stringify({
            error: postOut.reason ?? "Blocked by PostToolUse guard",
          }),
        });
        continue;
      }

      const additionalContext = postOut?.hookSpecificOutput?.additionalContext;
      if (additionalContext && additionalContext.includes("insufficient_evidence")) {
        abstainRequired = true;
      } else if (
        (normalizeToolBaseName(toolName) === "search_laws" &&
          isPlainRecord(output) &&
          output["confidence"] !== "insufficient_evidence") ||
        normalizeToolBaseName(toolName) === "verify_citation"
      ) {
        abstainRequired = false;
      }

      toolResults.push({
        type: "tool_result",
        tool_use_id: toolId,
        content: additionalContext
          ? [
              { type: "text", text: JSON.stringify(output) },
              { type: "text", text: additionalContext },
            ]
          : JSON.stringify(output),
      });
    }

    messages.push({ role: "user", content: toolResults });
  }

  throw new Error(`Exceeded max rounds (${maxRounds}) without a final answer.`);
}

/**
 * Runs the grounded Knowledge Mode legal workflow (`search_laws` -> `check_effectiveness` -> `verify_citation`)
 * through `@dos.ai/law` Anthropic tools and `PreToolUse` / `PostToolUse` hooks, plus policy isolation checks.
 */
export async function runClaudeAgentLawWorkflow(
  client: DosLawClient,
  options: {
    mode: "offline" | "live";
    agentMode?: ClaudeAgentSafetyMode;
    query?: string;
    asOfDate?: string;
    mcpEndpoint?: string;
  }
): Promise<ClaudeAgentWorkflowResult> {
  const agentMode = options.agentMode ?? "knowledge";
  const query = options.query ?? "hóa đơn điện tử khởi tạo từ máy tính tiền";
  const asOfDate = options.asOfDate ?? "2025-12-31";
  const mcpConfig = createClaudeAgentMcpConfig({
    mode: agentMode,
    endpoint: options.mcpEndpoint ?? DEFAULT_DOS_LAW_MCP_URL,
  });
  const serverCfg = mcpConfig.mcpServers[mcpConfig.serverName]!;

  const toolbox = buildClaudeAgentLawToolbox(client, { mode: "knowledge" });

  // 1. Confirm PreToolUse hook & executor both block paid tools in Knowledge mode.
  const preBlock = await runHooksForEvent(toolbox.hooks.PreToolUse, {
    hook_event_name: "PreToolUse",
    tool_name: "check_obligations",
    tool_input: { entity_profile: { entity_type: "sme" }, period_ym: "2026-01" },
  });
  let executorBlocked = false;
  try {
    await toolbox.executeTool("check_obligations", {
      entity_profile: { entity_type: "sme" },
      period_ym: "2026-01",
    });
  } catch {
    executorBlocked = true;
  }
  const paidToolBlockedInKnowledgeMode =
    preBlock?.hookSpecificOutput?.permissionDecision === "deny" && executorBlocked;
  if (!paidToolBlockedInKnowledgeMode) {
    throw new Error("Expected check_obligations to be blocked in Knowledge mode.");
  }

  // 2. Execute search_laws and enforce PostToolUse inspection.
  const searchArgs = {
    query,
    domains: ["tax", "e-invoices"],
    as_of_date: asOfDate,
    min_tier: "silver",
    limit: 3,
  };
  const searchPack = (await toolbox.executeTool("search_laws", searchArgs)) as EvidencePack;
  await runHooksForEvent(toolbox.hooks.PostToolUse, {
    hook_event_name: "PostToolUse",
    tool_name: "search_laws",
    tool_input: searchArgs,
    tool_response: searchPack,
  });

  const top = searchPack.evidence?.[0];
  let effectivenessStatus: string | null = null;
  let citationVerdict: string | null = null;

  if (searchPack.confidence !== "insufficient_evidence" && top?.node_uri) {
    const effResult = (await toolbox.executeTool("check_effectiveness", {
      doc_uri_or_node_uri: top.node_uri,
      as_of_date: asOfDate,
    })) as { effectiveness_status?: string };
    effectivenessStatus = effResult.effectiveness_status ?? null;

    if (top.doc_number) {
      const citedArticle = extractCitedArticle(top.node_uri);
      const verifyArgs = {
        claim_text:
          top.excerpt ||
          "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
        cited_doc_number: top.doc_number,
        ...(citedArticle !== undefined ? { cited_article: citedArticle } : {}),
        as_of_date: asOfDate,
      };
      const verifyRes = (await toolbox.executeTool(
        "verify_citation",
        verifyArgs
      )) as VerifyCitationResponse;

      await runHooksForEvent(toolbox.hooks.PostToolUse, {
        hook_event_name: "PostToolUse",
        tool_name: "verify_citation",
        tool_input: verifyArgs,
        tool_response: verifyRes,
      });
      assertTurnHasVerifiedCitations(toolbox.ledger);
      citationVerdict = verifyRes.verdict;
    }
  }

  let executionObligationCount: number | null = null;
  if (agentMode === "execution" || options.mode === "offline") {
    const execToolbox = buildClaudeAgentLawToolbox(client, { mode: "execution" });
    const obArgs = {
      entity_profile: { entity_type: "sme", tax_method: "deduction" },
      period_ym: "2026-01",
    };
    const obRes = (await execToolbox.executeTool(
      "check_obligations",
      obArgs
    )) as CheckObligationsResponse;
    await runHooksForEvent(execToolbox.hooks.PostToolUse, {
      hook_event_name: "PostToolUse",
      tool_name: "check_obligations",
      tool_input: obArgs,
      tool_response: obRes,
    });
    assertTurnHasApprovedObligations(execToolbox.executionLedger);
    executionObligationCount = obRes.obligations.length;
  }

  const disclaimer = assertNonProfessionalAdviceDisclaimer({
    en: NON_PROFESSIONAL_ADVICE_DISCLAIMER_EN,
    vi: NON_PROFESSIONAL_ADVICE_DISCLAIMER_VI,
  });

  return {
    mode: options.mode,
    agentMode,
    anthropicToolCount: toolbox.tools.length,
    toolNames: toolbox.toolNames,
    mcpEndpoint: serverCfg.url,
    allowedMcpTools: mcpConfig.allowedTools,
    disallowedMcpTools: mcpConfig.disallowedTools,
    searchConfidence: searchPack.confidence,
    topCitation: top ? `${top.doc_number} (${top.node_uri})` : null,
    versionId: top?.version_id ?? null,
    officialUrl: top?.official_url ?? null,
    effectivenessStatus,
    citationVerdict,
    verifiedCitationCount: toolbox.ledger.length,
    paidToolBlockedInKnowledgeMode,
    executionObligationCount,
    disclaimer,
  };
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolveBody(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch (err) {
        rejectBody(err);
      }
    });
    req.on("error", rejectBody);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(payload));
}

/**
 * Starts a self-contained loopback mock HTTP server (`127.0.0.1:0`) supporting
 * core legal search/effectiveness/citation/obligation routes plus HS Code/FTA
 * and Administrative Procedures (TTHC) routes.
 */
export async function startClaudeAgentOfflineMockServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const sampleEvidence = {
    node_uri: "vn/nd/2020/123-nd-cp/art-11",
    doc_number: "123/2020/NĐ-CP",
    version_id: "01950000-0000-7000-8000-000000000123",
    quality_tier: "gold",
    effectiveness_at_date: "effective",
    valid_range: ["2022-07-01", null],
    official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
    excerpt:
      "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
    related_modifications: [],
  };

  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${OFFLINE_DEMO_API_KEY}`) {
      sendJson(res, 401, { error: { code: "UNAUTHORIZED", message: "Bad demo token" } });
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    if (req.method === "GET" && pathname === "/hs-codes") {
      const asOf = parsedUrl.searchParams.get("as_of") ?? "2025-12-31";
      sendJson(res, 200, {
        items: [
          {
            code: "84713020",
            code_formatted: "8471.30.20",
            parent_code: "847130",
            level: 8,
            chapter: "84",
            description_vi: "Máy tính xách tay, kể cả notebook và subnotebook",
            description_en: "Laptops including notebooks and subnotebooks",
            unit_vi: "Chiếc",
            unit_en: "Unit",
            source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
            source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
            valid_range: ["2023-07-15", null],
            mfn_rate_pct: 0,
            mfn_rate_text: "0%",
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
            best_fta_rate_text: "0%",
            best_fta_co_form: "EUR.1",
            updated_at: "2026-01-10T00:00:00Z",
          },
        ],
        total: 1,
        as_of: asOf,
      });
      return;
    }

    if (req.method === "GET" && pathname.startsWith("/hs-codes/")) {
      const code = decodeURIComponent(pathname.slice("/hs-codes/".length));
      const asOf = parsedUrl.searchParams.get("as_of") ?? "2025-12-31";
      const sampleRate = {
        id: "01960000-0000-7000-8000-000000000001",
        hs_code: code,
        regime: "EVFTA",
        rate_pct: 0,
        rate_text: "0%",
        in_quota_rate_pct: null,
        out_quota_rate_pct: null,
        co_form: "EUR.1",
        source_doc_uri: "vn/nd/2022/116-2022-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158301",
        notes: null,
        effective_year: 2026,
        is_overlay: false,
        valid_range: ["2026-01-01", "2027-01-01"],
        updated_at: "2026-01-10T00:00:00Z",
      };
      sendJson(res, 200, {
        code,
        code_formatted: code === "84713020" ? "8471.30.20" : code,
        parent_code: code.length > 2 ? code.slice(0, -2) : null,
        level: code.length,
        chapter: code.slice(0, 2),
        description_vi: "Máy tính xách tay, kể cả notebook và subnotebook",
        description_en: "Laptops including notebooks and subnotebooks",
        unit_vi: "Chiếc",
        unit_en: "Unit",
        source_doc_uri: "vn/nd/2023/26-2023-nd-cp",
        source_url: "https://customs.gov.vn/index.jsp?pageId=5281",
        valid_range: ["2023-07-15", null],
        updated_at: "2026-01-10T00:00:00Z",
        mfn_rate_pct: 0,
        mfn_rate_text: "0%",
        best_fta_regime: "EVFTA",
        best_fta_rate_pct: 0,
        best_fta_rate_text: "0%",
        best_fta_co_form: "EUR.1",
        breadcrumb: [
          {
            code: code.slice(0, 2),
            code_formatted: code.slice(0, 2),
            level: 2,
            description_vi: "Máy và thiết bị cơ khí",
            description_en: "Machinery and mechanical appliances",
          },
        ],
        children: [],
        rates: [sampleRate],
        best_preferential_rate: sampleRate,
        as_of: asOf,
      });
      return;
    }

    if (req.method === "GET" && pathname === "/procedures") {
      const fullProcessParam = parsedUrl.searchParams.get("full_process");
      sendJson(res, 200, {
        items: [
          {
            id: "01960000-0000-7000-8000-000000000101",
            dvcqg_id: "2002043",
            procedure_code: "2.002043.H26",
            slug: "dang-ky-thanh-lap-doanh-nghiep",
            name: "Đăng ký thành lập doanh nghiệp",
            formality_type: "TTHC",
            state: "active",
            decision_number: "1234/QĐ-BTC",
            decision_date: "2025-06-01",
            publication_date: "2025-06-15",
            promulgating_agency_code: "G12",
            promulgating_agency_name: "Bộ Tài chính",
            executing_agencies: "Sở Tài chính",
            is_ministry: true,
            is_province: true,
            is_ward: false,
            is_other_agency: false,
            is_full_process: true,
            is_non_territorial: false,
            is_offline_only: false,
            categories: ["Đăng ký doanh nghiệp"],
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
            source_updated_at: "2026-01-10T00:00:00Z",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            has_drift_alert: true,
          },
        ],
        pagination: {
          page: 1,
          page_size: 20,
          total_items: 1,
          total_pages: 1,
        },
        filters: {
          q: parsedUrl.searchParams.get("q"),
          level: parsedUrl.searchParams.get("level"),
          agency_code: parsedUrl.searchParams.get("agency_code"),
          category: parsedUrl.searchParams.get("category"),
          full_process:
            fullProcessParam === null ? null : fullProcessParam.toLowerCase() === "true",
        },
      });
      return;
    }

    if (req.method === "GET" && pathname.startsWith("/procedures/")) {
      const codeOrSlug = decodeURIComponent(pathname.slice("/procedures/".length));
      const asOfDate = parsedUrl.searchParams.get("as_of_date") ?? "2025-12-31";
      sendJson(res, 200, {
        id: "01960000-0000-7000-8000-000000000101",
        dvcqg_id: "2002043",
        procedure_code: codeOrSlug,
        slug: "dang-ky-thanh-lap-doanh-nghiep",
        name: "Đăng ký thành lập doanh nghiệp",
        formality_type: "TTHC",
        state: "active",
        decision_number: "1234/QĐ-BTC",
        decision_date: "2025-06-01",
        publication_date: "2025-06-15",
        promulgating_agency_code: "G12",
        promulgating_agency_name: "Bộ Tài chính",
        executing_agencies: "Sở Tài chính",
        is_ministry: true,
        is_province: true,
        is_ward: false,
        is_other_agency: false,
        is_full_process: true,
        is_non_territorial: false,
        is_offline_only: false,
        categories: ["Đăng ký doanh nghiệp"],
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
        source_updated_at: "2026-01-10T00:00:00Z",
        legal_basis_count: 1,
        linked_legal_basis_count: 1,
        has_drift_alert: true,
        executing_agencies_details: [{ code: "STC", name: "Sở Tài chính" }],
        categories_details: [{ name: "Đăng ký doanh nghiệp" }],
        subject_types: [{ name: "Doanh nghiệp" }],
        results: [{ name: "Giấy chứng nhận đăng ký doanh nghiệp" }],
        execution_methods: [
          {
            submission_method: "ONLINE",
            processing_time: 3,
            processing_time_unit: "WORKING_DAYS",
            description: "Nộp hồ sơ trực tuyến",
            fees: [],
          },
        ],
        execution_steps: [
          {
            step_order: 1,
            name: "Nộp hồ sơ",
            description: "Nộp hồ sơ trực tuyến trên DVCQG",
          },
        ],
        execution_cases: [],
        requirements_and_conditions: null,
        legal_bases: [
          {
            id: "01960000-0000-7000-8000-000000000201",
            raw_code: "01/2021/NĐ-CP",
            doc_number: "01/2021/NĐ-CP",
            title: "Nghị định về đăng ký doanh nghiệp",
            ordinal: 0,
            doc_uri: "vn/nd/2021/01-2021-nd-cp",
            linked_doc_title: "Nghị định 01/2021/NĐ-CP",
            effectiveness_status: "expired",
            is_partially_repealed: false,
            drift_alert: true,
            drift_severity: "expired",
            drift_message:
              "Legal basis 01/2021/NĐ-CP expired (replaced by Decree 168/2025/NĐ-CP effective 2025-07-01); confirm latest filing checklist on DVCQG.",
          },
        ],
        attachments: [],
        as_of_date: asOfDate,
        content_sha256: "a".repeat(64),
      });
      return;
    }

    if (req.method === "POST" && pathname === "/search") {
      const body = await readJsonBody(req);
      sendJson(res, 200, {
        query_as_of_date: body["as_of_date"] ?? "2025-12-31",
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [sampleEvidence],
        wiki_context: [],
        warnings: [],
      });
      return;
    }

    if (req.method === "POST" && pathname === "/effectiveness") {
      const body = await readJsonBody(req);
      sendJson(res, 200, {
        uri: body["doc_uri_or_node_uri"] ?? sampleEvidence.node_uri,
        as_of_date: body["as_of_date"] ?? "2025-12-31",
        effectiveness_status: "effective",
        valid_range: ["2022-07-01", null],
        modifying_edges: [],
        warnings: [],
      });
      return;
    }

    if (req.method === "POST" && pathname === "/citations/verify") {
      const body = await readJsonBody(req);
      sendJson(res, 200, {
        verdict: "supported",
        citation_exists: true,
        effective_on_date: true,
        evidence_pack: {
          query_as_of_date: body["as_of_date"] ?? "2025-12-31",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [sampleEvidence],
          wiki_context: [],
          warnings: [],
        },
      });
      return;
    }

    if (req.method === "POST" && pathname === "/compliance/obligations") {
      const body = await readJsonBody(req);
      sendJson(res, 200, {
        period_ym: body["period_ym"] ?? "2026-01",
        obligations: [
          {
            rule_id: "01950000-0000-7000-8000-000000000901",
            rule_code: "VAT_MONTHLY_FILING",
            domain: "tax",
            title: "Kê khai thuế GTGT tháng 01/2026",
            due_date: "2026-02-20",
            status: "human_approved",
            source_version_ids: ["01950000-0000-7000-8000-000000000123"],
            details_jsonb: { form: "01/GTGT" },
          },
        ],
        warnings: [],
      });
      return;
    }

    sendJson(res, 404, { error: { code: "NOT_FOUND", message: `Unknown route ${req.url}` } });
  });

  await new Promise<void>((resolveListen) => {
    server.listen(0, "127.0.0.1", resolveListen);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to resolve loopback server port");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

/**
 * Starts a self-contained loopback mock HTTP server (`127.0.0.1:0`) and runs the
 * Claude Agent SDK TypeScript workflow with zero external packages or API keys.
 */
export async function runClaudeAgentOfflineDemo(): Promise<ClaudeAgentWorkflowResult> {
  const mockServer = await startClaudeAgentOfflineMockServer();
  try {
    const client = new DosLawClient({
      apiKey: OFFLINE_DEMO_API_KEY,
      baseUrl: mockServer.baseUrl,
      maxRetries: 0,
    });
    return await runClaudeAgentLawWorkflow(client, { mode: "offline" });
  } finally {
    await mockServer.close();
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const offline = args.has("--offline") || process.env.DOS_OFFLINE === "1";

  let result: ClaudeAgentWorkflowResult;
  if (offline) {
    result = await runClaudeAgentOfflineDemo();
  } else {
    const apiKey = process.env.DOS_API_KEY?.trim() ?? "";
    if (!apiKey) {
      console.error(
        "Missing required environment variable: DOS_API_KEY.\n" +
          "Run live against https://api.dos.ai/v1/law:\n" +
          '  DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/integration-claude-agent.ts\n' +
          "Or run the self-contained offline loopback demo (no API key needed):\n" +
          "  node --experimental-strip-types examples/typescript/integration-claude-agent.ts --offline"
      );
      process.exitCode = 1;
      return;
    }

    const baseUrl = process.env.DOS_LAW_BASE_URL?.trim() || DEFAULT_DOS_LAW_BASE_URL;
    if (!isAllowedEndpointUrl(baseUrl)) {
      throw new Error(
        `Invalid DOS_LAW_BASE_URL "${baseUrl}": must use https:// or local loopback.`
      );
    }

    const client = new DosLawClient({ apiKey, baseUrl });
    const agentMode: ClaudeAgentSafetyMode =
      process.env.DOS_AGENT_MODE?.trim() === "execution" ? "execution" : "knowledge";
    result = await runClaudeAgentLawWorkflow(client, {
      mode: "live",
      agentMode,
      ...(process.env.DOS_LAW_MCP_URL?.trim()
        ? { mcpEndpoint: process.env.DOS_LAW_MCP_URL.trim() }
        : {}),
    });
  }

  console.log(`Mode: ${result.mode}`);
  console.log(`Agent safety mode: ${result.agentMode}`);
  console.log(`Anthropic tools (${result.anthropicToolCount}): ${result.toolNames.join(", ")}`);
  console.log(`Streamable HTTP MCP endpoint: ${result.mcpEndpoint}`);
  console.log(`Search confidence: ${result.searchConfidence}`);
  console.log(`Top citation: ${result.topCitation ?? "none"}`);
  console.log(`Effectiveness: ${result.effectivenessStatus ?? "n/a"}`);
  console.log(`Citation verdict: ${result.citationVerdict ?? "n/a"}`);
  console.log(`PostToolUse verified citations: ${result.verifiedCitationCount}`);
  console.log(`Paid tools blocked in Knowledge mode: ${result.paidToolBlockedInKnowledgeMode}`);
  if (result.executionObligationCount !== null) {
    console.log(`Execution obligations approved: ${result.executionObligationCount}`);
  }
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return (
      realpathSync(fileURLToPath(import.meta.url)) ===
      realpathSync(resolve(entry))
    );
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  main().catch((err: unknown) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
