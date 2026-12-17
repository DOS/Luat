import { realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DosLawClient,
  MCP_PROTOCOL_VERSION,
  createLawToolExecutor,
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
];

export const EXECUTION_TOOL_NAMES: readonly LawToolName[] = [
  "check_obligations",
  "check_effectiveness",
  "verify_citation",
  "get_article",
];

export const CLAUDE_AGENT_KNOWLEDGE_PROMPT = [
  "Bạn là trợ lý tra cứu pháp luật Việt Nam (Knowledge Mode) kết nối nền tảng DOS/Luat (api.dos.ai).",
  "1. Luôn gọi search_laws với as_of_date (YYYY-MM-DD), kiểm tra hiệu lực bằng check_effectiveness và xác minh trích dẫn bằng verify_citation.",
  "2. Mọi trích dẫn phải nêu rõ doc_number, node_uri, version_id, effectiveness_at_date và official_url.",
  '3. Nếu confidence là "insufficient_evidence" hoặc verify_citation không đạt verdict "supported", hãy từ chối rõ ràng và tuyệt đối không suy đoán.',
].join("\n");

export const CLAUDE_AGENT_EXECUTION_PROMPT = [
  "You are a Vietnamese compliance execution assistant operating in Execution Mode (api.dos.ai).",
  '1. Only rely on deterministic rules returned by check_obligations with status "human_approved" linked to immutable Gold source_version_ids.',
  "2. Fail closed and escalate to human review whenever approved rules are missing, stale, or Silver-only.",
  "3. Never pass tenant_org_id in tool arguments (tenant identity is bound strictly server-side from DOS_API_KEY).",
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
}

export interface AnthropicMessagesLoopResult {
  answer: string;
  rounds: number;
  toolCalls: string[];
  verifiedCitations: VerifiedCitationRecord[];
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
  const mcpMatch = /^mcp__.+?__(.+)$/.exec(toolName);
  return mcpMatch?.[1] ?? toolName;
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
  if (!isPlainRecord(raw)) {
    throw new CitationGuardError("Tool response payload must be a JSON object.", {
      code: "MALFORMED_TOOL_RESPONSE",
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
        ? [...KNOWLEDGE_READ_ONLY_TOOL_NAMES, "check_obligations", "subscribe_changes"]
        : [...EXECUTION_TOOL_NAMES];

  const allToolNames: LawToolName[] = [
    ...KNOWLEDGE_READ_ONLY_TOOL_NAMES,
    "check_obligations",
    "subscribe_changes",
  ];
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
    disallowedTools: allToolNames
      .filter((name) => !allowedSet.has(name))
      .map((name) => `mcp__${serverName}__${name}`),
  };
}

/**
 * Strict fail-closed validator for `verify_citation` results.
 * Rejects unverified, contradicted, expired, missing, or ineffective citations.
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
  if (effectiveOnDate === false || (options.requireEffectiveOnDate && effectiveOnDate !== true)) {
    throw new CitationGuardError(
      `Fail-closed citation guard: citation is not effective on target date for ${options.citedDocNumber ?? "citation"}.`,
      { code: "CITATION_INEFFECTIVE", verdict, citedDocNumber: options.citedDocNumber }
    );
  }

  const evidencePack = isPlainRecord(unpacked["evidence_pack"])
    ? (unpacked["evidence_pack"] as unknown as EvidencePack)
    : undefined;
  if (evidencePack?.confidence === "insufficient_evidence") {
    throw new CitationGuardError(
      `Fail-closed citation guard: verify_citation returned insufficient_evidence for ${options.citedDocNumber ?? "citation"}.`,
      { code: "INSUFFICIENT_EVIDENCE", verdict, citedDocNumber: options.citedDocNumber }
    );
  }
  const topStatus = evidencePack?.evidence?.[0]?.effectiveness_at_date;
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
 * backed by immutable Gold `source_version_ids`.
 */
export function validateExecutionObligations(payload: unknown): CheckObligationsResponse {
  const unpacked = unwrapHookToolPayload(payload);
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
    if (!Array.isArray(versionIds) || versionIds.length === 0) {
      throw new ExecutionGateError(
        `Execution gate blocked: obligation ${String(item["rule_code"] ?? "unknown")} lacks Gold source_version_ids.`
      );
    }
  }
  return unpacked as unknown as CheckObligationsResponse;
}

/**
 * Creates a Claude Agent SDK `PreToolUse` hook enforcing the `knowledge` vs `execution` boundary
 * and stripping `tenant_org_id` from `subscribe_changes` arguments.
 */
export function createModePreToolUseHook(
  mode: ClaudeAgentSafetyMode,
  options: { allowSubscribeChanges?: boolean } = {}
): ClaudeAgentHookCallback {
  const paidTools = new Set(["check_obligations", "subscribe_changes"]);

  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") {
      return {};
    }
    const baseName = normalizeToolBaseName(input.tool_name);
    if (mode === "knowledge" && paidTools.has(baseName)) {
      return {
        decision: "block",
        reason: `Knowledge mode forbids paid/execution tool "${baseName}".`,
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: `Knowledge mode permits only the 9 Free read-only tools; "${baseName}" requires Execution mode.`,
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
            permissionDecision: "allow",
            updatedInput: sanitized,
          },
        };
      }
    }

    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
      },
    };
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
        requireEffectiveOnDate: options.requireEffectiveOnDate,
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

/**
 * Ensures at least one `verify_citation` call passed the PostToolUse guard before emitting an answer.
 */
export function assertTurnHasVerifiedCitations(
  ledger: readonly VerifiedCitationRecord[]
): void {
  if (ledger.length === 0) {
    throw new CitationGuardError(
      "Fail-closed citation guard: answer cannot be released without at least one verified citation.",
      { code: "NO_VERIFIED_CITATIONS", verdict: null }
    );
  }
}

export function createClaudeAgentHooks(options: {
  mode?: ClaudeAgentSafetyMode;
  failMode?: "throw" | "block";
  allowPartial?: boolean;
  requireEffectiveOnDate?: boolean;
  allowSubscribeChanges?: boolean;
  ledger?: VerifiedCitationRecord[];
} = {}): ClaudeAgentHooksConfig {
  const mode = options.mode ?? "knowledge";
  return {
    PreToolUse: [
      {
        matcher: ".*",
        hooks: [
          createModePreToolUseHook(mode, {
            allowSubscribeChanges: options.allowSubscribeChanges,
          }),
        ],
      },
    ],
    PostToolUse: [
      {
        matcher: "(?:mcp__.+?__)?(?:search_laws|verify_citation|check_obligations)",
        hooks: [
          createVerifyCitationPostHook({
            mode,
            failMode: options.failMode ?? "throw",
            allowPartial: options.allowPartial,
            requireEffectiveOnDate: options.requireEffectiveOnDate,
            ledger: options.ledger,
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
 */
export function createClaudeSdkQueryOptions(options: {
  mode?: ClaudeAgentSafetyMode;
  apiKey?: string;
  endpoint?: string;
  serverName?: string;
  model?: string;
  failMode?: "throw" | "block";
  allowPartial?: boolean;
  allowSubscribeChanges?: boolean;
  ledger?: VerifiedCitationRecord[];
} = {}): ClaudeSdkQueryOptions {
  const mode: ClaudeAgentSafetyMode = options.mode ?? "knowledge";
  const mcp = createClaudeAgentMcpConfig({
    mode,
    ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : {}),
    ...(options.endpoint !== undefined ? { endpoint: options.endpoint } : {}),
    ...(options.serverName !== undefined ? { serverName: options.serverName } : {}),
    ...(options.allowSubscribeChanges !== undefined
      ? { allowSubscribeChanges: options.allowSubscribeChanges }
      : {}),
  });
  const hooks = createClaudeAgentHooks({
    mode,
    failMode: options.failMode ?? "block",
    ...(options.allowPartial !== undefined ? { allowPartial: options.allowPartial } : {}),
    ...(options.allowSubscribeChanges !== undefined
      ? { allowSubscribeChanges: options.allowSubscribeChanges }
      : {}),
    ...(options.ledger !== undefined ? { ledger: options.ledger } : {}),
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
 */
export function buildClaudeAgentLawToolbox(
  client: DosLawClient,
  options: ClaudeAgentToolboxOptions = {}
): ClaudeAgentLawToolbox {
  const mode: ClaudeAgentSafetyMode = options.mode ?? "knowledge";
  if (mode === "knowledge" && options.includePaid === true) {
    throw new Error("Knowledge mode cannot enable paid execution tools; use mode: 'execution'.");
  }

  const filterOptions: LawToolFilterOptions = {
    includePaid: mode === "execution" ? (options.includePaid ?? true) : false,
    readOnlyOnly: options.readOnlyOnly ?? (mode === "knowledge"),
    ...(options.names ? { names: options.names } : {}),
  };

  const tools = toAnthropicTools(filterOptions);
  const executeTool = createLawToolExecutor(client, filterOptions);
  const ledger: VerifiedCitationRecord[] = [];
  const hooks = createClaudeAgentHooks({
    mode,
    failMode: "throw",
    allowSubscribeChanges: !filterOptions.readOnlyOnly,
    ledger,
  });

  return {
    mode,
    tools,
    toolNames: tools.map((t) => t.name),
    executeTool,
    ledger,
    hooks,
  };
}

/**
 * Runs an Anthropic Messages API tool-calling loop with `toAnthropicTools`, `createLawToolExecutor`,
 * `PreToolUse` safety mode enforcement, and strict fail-closed `PostToolUse` `verify_citation` guarding.
 */
export async function runAnthropicMessagesLoopWithHooks(options: {
  dosClient: DosLawClient;
  anthropicApiKey: string;
  prompt: string;
  mode?: ClaudeAgentSafetyMode;
  model?: string;
  maxRounds?: number;
  maxTokens?: number;
  anthropicBaseUrl?: string;
  anthropicVersion?: string;
  requireVerifiedCitation?: boolean;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<AnthropicMessagesLoopResult> {
  const mode = options.mode ?? "knowledge";
  const toolbox = buildClaudeAgentLawToolbox(options.dosClient, { mode });
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl = (options.anthropicBaseUrl ?? DEFAULT_ANTHROPIC_BASE_URL).replace(/\/+$/, "");
  const anthropicVersion = options.anthropicVersion ?? DEFAULT_ANTHROPIC_VERSION;
  const maxRounds = options.maxRounds ?? 6;
  const model = options.model ?? DEFAULT_ANTHROPIC_MODEL;
  const maxTokens = options.maxTokens ?? 2048;

  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [
    { role: "user", content: options.prompt },
  ];
  const toolCalls: string[] = [];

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
      if (mode === "knowledge" && (options.requireVerifiedCitation ?? true)) {
        assertTurnHasVerifiedCitations(toolbox.ledger);
      }
      const answer = blocks
        .filter((b) => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text!)
        .join("\n")
        .trim();
      return {
        answer,
        rounds: round,
        toolCalls,
        verifiedCitations: [...toolbox.ledger],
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
      await runHooksForEvent(
        toolbox.hooks.PostToolUse,
        {
          hook_event_name: "PostToolUse",
          tool_name: toolName,
          tool_input: effectiveInput,
          tool_response: output,
        },
        toolId
      );

      toolResults.push({
        type: "tool_result",
        tool_use_id: toolId,
        content: JSON.stringify(output),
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
      const verifyArgs = {
        claim_text:
          top.excerpt ||
          "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
        cited_doc_number: top.doc_number,
        cited_article: extractCitedArticle(top.node_uri) ?? "Điều 11",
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
    executionObligationCount = obRes.obligations.length;
  }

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
 * Starts a self-contained loopback mock HTTP server (`127.0.0.1:0`) and runs the
 * Claude Agent SDK TypeScript workflow with zero external packages or API keys.
 */
export async function runClaudeAgentOfflineDemo(): Promise<ClaudeAgentWorkflowResult> {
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

    if (req.method === "POST" && req.url === "/search") {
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

    if (req.method === "POST" && req.url === "/effectiveness") {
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

    if (req.method === "POST" && req.url === "/citations/verify") {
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

    if (req.method === "POST" && req.url === "/compliance/obligations") {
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

  try {
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Failed to resolve loopback server port");
    }
    const client = new DosLawClient({
      apiKey: OFFLINE_DEMO_API_KEY,
      baseUrl: `http://127.0.0.1:${address.port}`,
      maxRetries: 0,
    });
    return await runClaudeAgentLawWorkflow(client, { mode: "offline" });
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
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
