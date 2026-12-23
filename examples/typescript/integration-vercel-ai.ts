import { realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DVCQG_SOURCE_URL_PREFIX,
  DosLawClient,
  MCP_PROTOCOL_VERSION,
  createLawToolExecutor,
  createLawToolMap,
  getLawToolDefinitions,
  isConsolidatedLegalDocRef,
  isSafeHsSourceUrl,
  isValidDvcqgSourceUrl,
  isValidHsCode,
  isValidProcedureCodeOrSlug,
  toOpenAiTools,
  type LawToolEntry,
  type LawToolFilterOptions,
  type LawToolName,
} from "../../sdks/typescript/dist/index.js";

export {
  DVCQG_SOURCE_URL_PREFIX,
  isConsolidatedLegalDocRef,
  isSafeHsSourceUrl,
  isValidDvcqgSourceUrl,
  isValidHsCode,
  isValidProcedureCodeOrSlug,
};

export const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
export const DEFAULT_DOS_LAW_MCP_URL = "https://api.dos.ai/mcp/law";
export const DEFAULT_VERCEL_AI_MODEL = "google/gemini-2.5-pro";
export const DEFAULT_AGENT_MAX_STEPS = 6;
export const OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo";
export const NON_PROFESSIONAL_ADVICE_DISCLAIMER =
  "Thông tin tra cứu pháp luật, biểu thuế HS/FTA và thủ tục hành chính (TTHC) chỉ mang tính tham khảo tự động, không thay thế tư vấn của luật sư, đại lý thuế hoặc cơ quan hải quan/nhà nước có thẩm quyền.";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TEMPLATE_ID_RE =
  /^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const CURATED_DOCX_PATH_RE =
  /^\/v1\/law\/templates\/(curated:[a-z0-9]+(?:-[a-z0-9]+)*)\/docx$/;
const ALLOWED_EFFECTIVENESS_STATUSES: ReadonlySet<string> = new Set([
  "effective",
  "amended",
  "expired",
  "not_yet_effective",
]);
const ALLOWED_PRECEDENT_STATUSES: ReadonlySet<string> = new Set([
  "active",
  "superseded",
  "revoked",
]);
const ALLOWED_CONFIDENCE_VALUES: ReadonlySet<string> = new Set([
  "high",
  "medium",
  "low",
  "insufficient_evidence",
]);
const ALLOWED_RISK_LEVELS: ReadonlySet<string> = new Set([
  "none",
  "low",
  "medium",
  "high",
  "critical",
]);

export const VERCEL_AI_SYSTEM_PROMPT = [
  "Bạn là trợ lý tra cứu pháp luật Việt Nam (Knowledge & Compliance Mode) kết nối nền tảng DOS/Luat (https://api.dos.ai/v1/law & https://api.dos.ai/mcp/law).",
  "1. Luôn gọi search_laws (với as_of_date YYYY-MM-DD), check_effectiveness và verify_citation trước khi kết luận.",
  "2. Mọi trích dẫn văn bản quy phạm pháp luật phải nêu rõ doc_number, node_uri, version_id (UUID), effectiveness_at_date và official_url thuộc máy chủ chính thức (*.gov.vn, vbpl.vn, quochoi.vn).",
  "3. Văn bản hợp nhất (VBHN) chỉ là tài liệu tham khảo hành chính, KHÔNG có giá trị áp dụng độc lập — tuyệt đối không đưa VBHN vào danh sách trích dẫn hiệu lực (citations); tách riêng vào consolidated_references.",
  "4. Án lệ TANDTC (search_precedents, get_precedent) phải có nguồn https://anle.toaan.gov.vn/. Biểu mẫu pháp lý (search_templates, get_template) chỉ chấp nhận proc:<slug>, app:<slug> (nguồn *.gov.vn/vbpl.vn/quochoi.vn) hoặc hợp đồng mẫu curated:<slug>.",
  "5. Biểu thuế HS/FTA Việt Nam (search_hs_codes, get_hs_tariff) phải nêu rõ mã HS 2/4/6/8 chữ số và nguồn Nghị định HTTPS hợp lệ. Thủ tục hành chính TTHC (search_procedures, get_procedure) bắt buộc nguồn https://dichvucong.gov.vn/ và phải cảnh báo + yêu cầu human_review_required: true khi phát hiện has_drift_alert.",
  '6. Nếu confidence là "insufficient_evidence" hoặc thiếu bằng chứng, hãy từ chối rõ ràng (abstained: true), không suy đoán và không bịa trích dẫn.',
  "7. Đánh giá tác động pháp lý (assess_regulatory_impact) và rủi ro doanh nghiệp/hóa đơn mức cao/nghiêm trọng (check_business_risk, check_invoice_vendor_risk) luôn bắt buộc human_review_required: true.",
  "8. Không bao giờ tự ý gọi subscribe_changes khi chưa có xác nhận phê duyệt tường minh từ người dùng, và không bao giờ truyền tenant_org_id.",
  `9. Luôn đính kèm tuyên bố miễn trừ trách nhiệm: ${NON_PROFESSIONAL_ADVICE_DISCLAIMER}`,
].join("\n");

/**
 * Minimal structural adapter matching Vercel AI SDK v6's `tool` and `jsonSchema` helpers.
 *
 * In an application with `ai` (v6+) and `@ai-sdk/mcp` installed:
 * ```ts
 * import { Output, ToolLoopAgent, jsonSchema, stepCountIs, tool } from "ai";
 * import { createMCPClient } from "@ai-sdk/mcp";
 *
 * // Option A: Native @dos.ai/law tools with ToolLoopAgent + Output.object()
 * const { agent } = createVercelAiToolLoopAgent(
 *   lawClient,
 *   { ToolLoopAgent, Output, stepCountIs, tool, jsonSchema },
 *   { model: "google/gemini-2.5-pro", maxStepCount: 6 }
 * );
 * const result = await agent.generate({
 *   prompt: "Ngày 31/12/2025, hóa đơn điện tử từ máy tính tiền áp dụng quy định nào?",
 * });
 * // Or in a Next.js Route Handler for streaming chat UIs:
 * // const streamResult = await agent.stream({ prompt });
 * // return streamResult.toUIMessageStreamResponse();
 *
 * // Option B: Direct remote Streamable HTTP MCP via @ai-sdk/mcp
 * // Note: Remote MCP tool calls execute directly on the server without local
 * // `approveSubscribeChanges` wrappers; always filter by `mcpConfig.allowedTools`.
 * const mcpConfig = createVercelAiMcpConfig({ apiKey: process.env.DOS_API_KEY });
 * const mcpClient = await createMCPClient({ transport: mcpConfig.transport });
 * const rawMcpTools = await mcpClient.tools();
 * const mcpTools = Object.fromEntries(
 *   Object.entries(rawMcpTools).filter(([name]) =>
 *     mcpConfig.allowedTools.includes(name as LawToolName)
 *   )
 * );
 * ```
 */
export interface VercelAiSdkAdapter<TTool = unknown, TSchema = unknown> {
  jsonSchema: (schema: Record<string, unknown>) => TSchema;
  tool: (definition: {
    description: string;
    inputSchema: TSchema;
    execute: (args: Record<string, unknown>) => Promise<unknown>;
  }) => TTool;
}

/**
 * Structural adapter matching Vercel AI SDK v6's `ToolLoopAgent`, `Output.object()`,
 * `stepCountIs()`, `tool()`, and `jsonSchema()` APIs with zero runtime dependency on `ai`.
 */
export interface VercelAiToolLoopAgentAdapter<
  TAgent = unknown,
  TTool = unknown,
  TSchema = unknown,
  TStopCondition = unknown,
  TOutput = unknown,
> extends VercelAiSdkAdapter<TTool, TSchema> {
  ToolLoopAgent: new (config: {
    model: string;
    instructions: string;
    tools: Record<string, TTool>;
    stopWhen: TStopCondition;
    output: TOutput;
  }) => TAgent;
  stepCountIs: (count: number) => TStopCondition;
  Output: {
    object: (config: { schema: TSchema }) => TOutput;
  };
}

export interface VercelAiLawToolOptions extends LawToolFilterOptions {
  /**
   * Explicit human/caller approval required before executing the mutating
   * `subscribe_changes` tool. Defaults to `false` (fail-closed).
   */
  approveSubscribeChanges?: boolean;
  /**
   * Optional dynamic approval callback invoked before executing `subscribe_changes`.
   * Must return `true` to allow the mutation when `approveSubscribeChanges` is not set.
   */
  onApproveSubscribeChanges?: (args: Record<string, unknown>) => boolean | Promise<boolean>;
}

export interface VercelAiLawToolbox {
  tools: Record<string, LawToolEntry>;
  executeTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  openAiCompatibleCount: number;
  toolNames: LawToolName[];
  freeToolCount: number;
  paidToolCount: number;
  subscribeChangesApproved: boolean;
}

export interface VercelAiMcpConfigOptions extends LawToolFilterOptions {
  apiKey?: string;
  endpoint?: string;
  protocolVersion?: string;
  allowSubscribeChanges?: boolean;
}

export interface VercelAiMcpConfig {
  transport: {
    type: "http";
    url: string;
    headers: {
      Authorization: string;
      "MCP-Protocol-Version": string;
    };
  };
  endpoint: string;
  protocolVersion: string;
  allowedTools: LawToolName[];
  disallowedTools: LawToolName[];
}

export interface GroundedLegalCitation {
  doc_number: string;
  node_uri: string;
  version_id: string;
  effectiveness_at_date: "effective" | "amended" | "expired" | "not_yet_effective";
  official_url: string;
  is_consolidated_reference?: boolean;
}

export interface GroundedConsolidatedReference {
  doc_uri?: string | null;
  doc_number?: string | null;
  note: string;
}

export interface GroundedPrecedentRef {
  slug: string;
  status: "active" | "superseded" | "revoked";
  source_url: string;
}

export interface GroundedTemplateRef {
  id: string;
  source_url?: string | null;
  download_url?: string | null;
  docx_download_path?: string | null;
}

export interface GroundedHsTariffRef {
  code: string;
  source_doc_uri?: string | null;
  source_url?: string | null;
}

export interface GroundedProcedureRef {
  procedure_code: string;
  source_url: string;
  has_drift_alert?: boolean;
}

export interface GroundedLegalAnswer {
  as_of_date: string;
  confidence: "high" | "medium" | "low" | "insufficient_evidence";
  abstained: boolean;
  abstention_reason: string | null;
  summary: string;
  citations: GroundedLegalCitation[];
  consolidated_references?: GroundedConsolidatedReference[];
  precedents?: GroundedPrecedentRef[];
  templates?: GroundedTemplateRef[];
  hs_tariffs?: GroundedHsTariffRef[];
  procedures?: GroundedProcedureRef[];
  business_risk_level?: "none" | "low" | "medium" | "high" | "critical" | null;
  human_review_required: boolean;
  disclaimer: string;
  warnings: string[];
}

export interface GroundedAnswerValidationResult {
  valid: boolean;
  errors: string[];
}

export interface VercelAiToolLoopAgentOptions {
  model?: string;
  instructions?: string;
  maxStepCount?: number;
  toolOptions?: VercelAiLawToolOptions;
  schema?: Record<string, unknown>;
}

export interface VercelAiToolLoopAgentBundle<
  TAgent = unknown,
  TStopCondition = unknown,
  TOutput = unknown,
> {
  agent: TAgent;
  model: string;
  instructions: string;
  maxStepCount: number;
  toolNames: LawToolName[];
  stopWhen: TStopCondition;
  output: TOutput;
  outputSchema: Record<string, unknown>;
  toolbox: VercelAiLawToolbox;
}

export interface VercelAiWorkflowResult {
  mode: "offline" | "live";
  toolNames: string[];
  searchConfidence: string;
  topCitation: string | null;
  effectivenessStatus: string | null;
  citationVerdict: string | null;
  paidToolBlockedWhenFreeOnly: boolean;
  mcpEndpoint: string;
  mcpProtocolVersion: string;
  agentModel: string;
  groundedAnswerValid: boolean;
  abstained: boolean;
  humanReviewRequired: boolean;
  warnings: string[];
  precedentUrlVerified: boolean;
  templateIdVerified: boolean;
  hsTariffVerified: boolean;
  procedureUrlVerified: boolean;
  disclaimer: string;
  subscribeChangesApprovalBlocked: boolean;
}

export class SubscribeChangesApprovalError extends Error {
  readonly code: string;

  constructor(
    message = "subscribe_changes requires explicit caller approval (set approveSubscribeChanges: true or return true from onApproveSubscribeChanges).",
    code = "SUBSCRIBE_CHANGES_APPROVAL_REQUIRED"
  ) {
    super(message);
    this.name = "SubscribeChangesApprovalError";
    this.code = code;
  }
}

export const GROUNDED_LEGAL_ANSWER_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: [
    "as_of_date",
    "confidence",
    "abstained",
    "abstention_reason",
    "summary",
    "citations",
    "human_review_required",
    "disclaimer",
    "warnings",
  ],
  properties: {
    as_of_date: {
      type: "string",
      format: "date",
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      description: "Point-in-time ISO date (YYYY-MM-DD) used for all legal checks.",
    },
    confidence: {
      type: "string",
      enum: ["high", "medium", "low", "insufficient_evidence"],
      description: "Overall evidence confidence returned by DOS/Luat tools.",
    },
    abstained: {
      type: "boolean",
      description: "Must be true when confidence is insufficient_evidence or evidence is incomplete.",
    },
    abstention_reason: {
      type: ["string", "null"],
      description: "Required non-empty reason when abstained is true.",
    },
    summary: {
      type: "string",
      minLength: 1,
      description: "Grounded Vietnamese legal summary derived strictly from verified tool outputs.",
    },
    citations: {
      type: "array",
      description:
        "Operative statutory citations only (NEVER include VBHN consolidated references here).",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "doc_number",
          "node_uri",
          "version_id",
          "effectiveness_at_date",
          "official_url",
        ],
        properties: {
          doc_number: { type: "string", minLength: 1 },
          node_uri: { type: "string", minLength: 8, maxLength: 256 },
          version_id: { type: "string", format: "uuid" },
          effectiveness_at_date: {
            type: "string",
            enum: ["effective", "amended", "expired", "not_yet_effective"],
          },
          official_url: { type: "string", format: "uri", pattern: "^https://" },
          is_consolidated_reference: { type: "boolean" },
        },
      },
    },
    consolidated_references: {
      type: "array",
      description:
        "Non-operative VBHN (văn bản hợp nhất) administrative references separated from operative citations.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["note"],
        properties: {
          doc_uri: { type: ["string", "null"] },
          doc_number: { type: ["string", "null"] },
          note: { type: "string", minLength: 1 },
        },
      },
    },
    precedents: {
      type: "array",
      description: "Official Supreme People's Court Precedents (Án lệ TANDTC) from anle.toaan.gov.vn.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["slug", "status", "source_url"],
        properties: {
          slug: { type: "string", pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$" },
          status: { type: "string", enum: ["active", "superseded", "revoked"] },
          source_url: { type: "string", format: "uri", pattern: "^https://anle\\.toaan\\.gov\\.vn/" },
        },
      },
    },
    templates: {
      type: "array",
      description: "Official Legal Templates (proc:..., app:...) or Curated Contracts (curated:<slug>).",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: { type: "string", minLength: 5, maxLength: 200 },
          source_url: { type: ["string", "null"], format: "uri" },
          download_url: { type: ["string", "null"], format: "uri" },
          docx_download_path: { type: ["string", "null"] },
        },
      },
    },
    hs_tariffs: {
      type: "array",
      description: "Vietnam 2/4/6/8-digit HS Code & FTA tariff references with safe HTTPS Decree provenance.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["code"],
        properties: {
          code: { type: "string", pattern: "^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$" },
          source_doc_uri: { type: ["string", "null"] },
          source_url: { type: ["string", "null"], format: "uri", pattern: "^https://" },
        },
      },
    },
    procedures: {
      type: "array",
      description: "Vietnamese Administrative Procedures (TTHC) strictly sourced from https://dichvucong.gov.vn/.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["procedure_code", "source_url"],
        properties: {
          procedure_code: { type: "string", minLength: 1, maxLength: 200 },
          source_url: {
            type: "string",
            format: "uri",
            pattern: "^https://dichvucong\\.gov\\.vn/",
          },
          has_drift_alert: { type: "boolean" },
        },
      },
    },
    business_risk_level: {
      type: ["string", "null"],
      enum: ["none", "low", "medium", "high", "critical", null],
      description: "Optional MST/vendor risk tier; high/critical requires human_review_required: true.",
    },
    human_review_required: {
      type: "boolean",
      description: "Must be true for regulatory impact assessments, TTHC drift alerts, and high/critical business risk.",
    },
    disclaimer: {
      type: "string",
      minLength: 1,
      description: "Non-professional-advice disclaimer clarifying automated lookup is not legal/tax/customs counsel.",
    },
    warnings: {
      type: "array",
      items: { type: "string" },
    },
  },
};

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) {
    return false;
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const RETIRED_LEGACY_HOST = ["law", "dos", "ai"].join(".");

/**
 * Validates that a DOS/Luat REST or MCP endpoint URL uses HTTPS (or loopback HTTP for local/offline tests),
 * contains no embedded credentials, and never points to retired legacy hosts.
 * Note: Any HTTPS host is permitted to support private gateways/proxies; configure trusted endpoints only.
 */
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
  const host = parsed.hostname.toLowerCase();
  if (host === RETIRED_LEGACY_HOST || host.endsWith(`.${RETIRED_LEGACY_HOST}`)) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol === "http:") {
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  }
  return false;
}

/**
 * Verifies that a Vietnamese statutory or template official URL uses HTTPS with no credentials
 * and belongs to an official Vietnamese government/legislative host (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`).
 */
export function isOfficialLegalSourceUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host.startsWith(".") || host.endsWith(".") || host.includes("..")) {
    return false;
  }
  return (
    host === "vbpl.vn" ||
    host.endsWith(".vbpl.vn") ||
    host === "quochoi.vn" ||
    host.endsWith(".quochoi.vn") ||
    host.endsWith(".gov.vn")
  );
}

/**
 * Verifies that a Supreme People's Court Precedent (Án lệ TANDTC) URL strictly targets
 * `https://anle.toaan.gov.vn/` with no embedded credentials.
 */
export function isOfficialPrecedentUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    !parsed.username &&
    !parsed.password &&
    parsed.hostname.toLowerCase() === "anle.toaan.gov.vn"
  );
}

/**
 * Validates canonical Legal Template & Curated Contract IDs (`proc:...`, `app:...`, or `curated:<slug>`).
 */
export function isValidTemplateId(id: string): boolean {
  if (typeof id !== "string" || id !== id.trim()) {
    return false;
  }
  if (id.length < 5 || id.length > 200) {
    return false;
  }
  if (id.startsWith("curated:") && (id.length < 9 || id.length > 128)) {
    return false;
  }
  return TEMPLATE_ID_RE.test(id);
}

/**
 * Validates a relative `.docx` download path for a `curated:<slug>` contract template.
 */
export function isValidCuratedDocxPath(path: string, expectedId?: string): boolean {
  if (typeof path !== "string") {
    return false;
  }
  const match = CURATED_DOCX_PATH_RE.exec(path.trim());
  if (!match) {
    return false;
  }
  if (expectedId !== undefined && match[1] !== expectedId) {
    return false;
  }
  return true;
}

/**
 * Fail-closed validator for structured `GroundedLegalAnswer` outputs returned by
 * Vercel AI SDK v6 `Output.object({ schema: jsonSchema(GROUNDED_LEGAL_ANSWER_SCHEMA) })`.
 */
export function validateGroundedLegalAnswer(
  answer: unknown
): GroundedAnswerValidationResult {
  const errors: string[] = [];
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) {
    return { valid: false, errors: ["GroundedLegalAnswer must be a non-null object."] };
  }

  const record = answer as Partial<GroundedLegalAnswer>;

  if (typeof record.as_of_date !== "string" || !isValidIsoCalendarDate(record.as_of_date)) {
    errors.push("as_of_date must be a valid ISO calendar date (YYYY-MM-DD).");
  }
  if (typeof record.confidence !== "string" || !ALLOWED_CONFIDENCE_VALUES.has(record.confidence)) {
    errors.push("confidence must be one of high, medium, low, or insufficient_evidence.");
  }
  if (typeof record.abstained !== "boolean") {
    errors.push("abstained must be a boolean.");
  }
  if (typeof record.summary !== "string" || record.summary.trim().length === 0) {
    errors.push("summary must be a non-empty string.");
  }
  if (typeof record.human_review_required !== "boolean") {
    errors.push("human_review_required must be a boolean.");
  }
  if (!Array.isArray(record.warnings) || !record.warnings.every((w) => typeof w === "string")) {
    errors.push("warnings must be an array of strings.");
  }
  if (!Array.isArray(record.citations)) {
    errors.push("citations must be an array.");
  }

  const citations = Array.isArray(record.citations) ? record.citations : [];

  // Fail-closed abstention invariants
  if (record.confidence === "insufficient_evidence") {
    if (record.abstained !== true) {
      errors.push('confidence="insufficient_evidence" must set abstained=true (fail-closed).');
    }
    if (typeof record.abstention_reason !== "string" || record.abstention_reason.trim().length === 0) {
      errors.push("abstention_reason must be non-empty when abstaining.");
    }
    if (citations.length > 0) {
      errors.push("abstained insufficient_evidence answers must not emit operative citations.");
    }
  } else if (record.abstained === true) {
    if (typeof record.abstention_reason !== "string" || record.abstention_reason.trim().length === 0) {
      errors.push("abstention_reason must be non-empty when abstained=true.");
    }
    if (citations.length > 0) {
      errors.push("abstained answers must not emit operative citations.");
    }
  } else if (record.abstained === false && citations.length === 0) {
    errors.push("non-abstained answers must include at least one verified operative citation.");
  }

  // Validate operative citations + strict VBHN non-operative separation
  for (let i = 0; i < citations.length; i += 1) {
    const c = citations[i];
    if (!c || typeof c !== "object") {
      errors.push(`citations[${i}] must be an object.`);
      continue;
    }
    if (typeof c.doc_number !== "string" || c.doc_number.trim().length === 0) {
      errors.push(`citations[${i}].doc_number must be non-empty.`);
    }
    if (typeof c.node_uri !== "string" || c.node_uri.trim().length < 8) {
      errors.push(`citations[${i}].node_uri must be a canonical URI (>= 8 chars).`);
    }
    if (typeof c.version_id !== "string" || !UUID_RE.test(c.version_id)) {
      errors.push(`citations[${i}].version_id must be an immutable UUID.`);
    }
    if (
      typeof c.effectiveness_at_date !== "string" ||
      !ALLOWED_EFFECTIVENESS_STATUSES.has(c.effectiveness_at_date)
    ) {
      errors.push(`citations[${i}].effectiveness_at_date is invalid.`);
    }
    if (typeof c.official_url !== "string" || !isOfficialLegalSourceUrl(c.official_url)) {
      errors.push(
        `citations[${i}].official_url must be an HTTPS official host (*.gov.vn, vbpl.vn, quochoi.vn).`
      );
    }
    if (
      c.is_consolidated_reference === true ||
      isConsolidatedLegalDocRef(c.node_uri, c.doc_number)
    ) {
      errors.push(
        `citations[${i}] references a non-operative VBHN consolidated document (${c.doc_number || c.node_uri}); move it to consolidated_references.`
      );
    }
  }

  // Validate consolidated_references (non-operative VBHN references)
  if (record.consolidated_references !== undefined) {
    if (!Array.isArray(record.consolidated_references)) {
      errors.push("consolidated_references must be an array when provided.");
    } else {
      for (let i = 0; i < record.consolidated_references.length; i += 1) {
        const ref = record.consolidated_references[i];
        if (!ref || typeof ref !== "object") {
          errors.push(`consolidated_references[${i}] must be an object.`);
          continue;
        }
        if (typeof ref.note !== "string" || ref.note.trim().length === 0) {
          errors.push(`consolidated_references[${i}].note must be a non-empty string.`);
        }
      }
    }
  }

  // Validate precedents (anle.toaan.gov.vn)
  if (record.precedents !== undefined) {
    if (!Array.isArray(record.precedents)) {
      errors.push("precedents must be an array when provided.");
    } else {
      for (let i = 0; i < record.precedents.length; i += 1) {
        const p = record.precedents[i];
        if (!p || typeof p !== "object") {
          errors.push(`precedents[${i}] must be an object.`);
          continue;
        }
        if (typeof p.slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.slug)) {
          errors.push(`precedents[${i}].slug must be lowercase kebab-case ASCII.`);
        }
        if (typeof p.status !== "string" || !ALLOWED_PRECEDENT_STATUSES.has(p.status)) {
          errors.push(`precedents[${i}].status must be active, superseded, or revoked.`);
        }
        if (typeof p.source_url !== "string" || !isOfficialPrecedentUrl(p.source_url)) {
          errors.push(`precedents[${i}].source_url must strictly target https://anle.toaan.gov.vn/.`);
        }
      }
    }
  }

  // Validate templates (proc:..., app:..., curated:<slug>)
  if (record.templates !== undefined) {
    if (!Array.isArray(record.templates)) {
      errors.push("templates must be an array when provided.");
    } else {
      for (let i = 0; i < record.templates.length; i += 1) {
        const t = record.templates[i];
        if (!t || typeof t !== "object") {
          errors.push(`templates[${i}] must be an object.`);
          continue;
        }
        if (typeof t.id !== "string" || !isValidTemplateId(t.id)) {
          errors.push(`templates[${i}].id must match proc:<slug>, app:<slug>, or curated:<slug>.`);
          continue;
        }
        const isCurated = t.id.startsWith("curated:");
        if (isCurated && t.docx_download_path != null) {
          if (!isValidCuratedDocxPath(t.docx_download_path, t.id)) {
            errors.push(
              `templates[${i}].docx_download_path must match /v1/law/templates/${t.id}/docx.`
            );
          }
        }
        if (t.source_url != null && !isOfficialLegalSourceUrl(t.source_url)) {
          errors.push(
            `templates[${i}].source_url must be an HTTPS official host (*.gov.vn, vbpl.vn, quochoi.vn).`
          );
        }
        if (t.download_url != null && !isOfficialLegalSourceUrl(t.download_url)) {
          errors.push(
            `templates[${i}].download_url must be an HTTPS official host (*.gov.vn, vbpl.vn, quochoi.vn).`
          );
        }
      }
    }
  }

  // Validate HS/FTA tariff references (2/4/6/8-digit code + safe HTTPS provenance)
  if (record.hs_tariffs !== undefined) {
    if (!Array.isArray(record.hs_tariffs)) {
      errors.push("hs_tariffs must be an array when provided.");
    } else {
      for (let i = 0; i < record.hs_tariffs.length; i += 1) {
        const h = record.hs_tariffs[i];
        if (!h || typeof h !== "object") {
          errors.push(`hs_tariffs[${i}] must be an object.`);
          continue;
        }
        if (typeof h.code !== "string" || !isValidHsCode(h.code)) {
          errors.push(`hs_tariffs[${i}].code must be a valid 2/4/6/8-digit Vietnam HS code.`);
        }
        if (h.source_url != null && !isSafeHsSourceUrl(h.source_url)) {
          errors.push(`hs_tariffs[${i}].source_url must be a clean HTTPS provenance URL.`);
        }
      }
    }
  }

  // Validate DVCQG TTHC procedures (strictly https://dichvucong.gov.vn/ + drift escalation)
  if (record.procedures !== undefined) {
    if (!Array.isArray(record.procedures)) {
      errors.push("procedures must be an array when provided.");
    } else {
      for (let i = 0; i < record.procedures.length; i += 1) {
        const proc = record.procedures[i];
        if (!proc || typeof proc !== "object") {
          errors.push(`procedures[${i}] must be an object.`);
          continue;
        }
        if (
          typeof proc.procedure_code !== "string" ||
          !isValidProcedureCodeOrSlug(proc.procedure_code)
        ) {
          errors.push(`procedures[${i}].procedure_code must be a valid canonical DVCQG code or slug.`);
        }
        if (typeof proc.source_url !== "string" || !isValidDvcqgSourceUrl(proc.source_url)) {
          errors.push(
            `procedures[${i}].source_url must strictly target ${DVCQG_SOURCE_URL_PREFIX}.`
          );
        }
        if (proc.has_drift_alert === true && record.human_review_required !== true) {
          errors.push(
            `procedures[${i}].has_drift_alert=true must enforce human_review_required=true.`
          );
        }
      }
    }
  }

  // Validate mandatory non-professional-advice disclaimer
  if (typeof record.disclaimer !== "string" || record.disclaimer.trim().length === 0) {
    errors.push("disclaimer must be a non-empty string.");
  }

  // Validate business risk escalation gate
  if (record.business_risk_level !== undefined && record.business_risk_level !== null) {
    if (!ALLOWED_RISK_LEVELS.has(record.business_risk_level)) {
      errors.push("business_risk_level must be one of none, low, medium, high, critical, or null.");
    } else if (
      (record.business_risk_level === "high" || record.business_risk_level === "critical") &&
      record.human_review_required !== true
    ) {
      errors.push(
        `business_risk_level="${record.business_risk_level}" must enforce human_review_required=true.`
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Builds an `@ai-sdk/mcp` (`createMCPClient`) Streamable HTTP transport configuration
 * pointing to `https://api.dos.ai/mcp/law` with `MCP-Protocol-Version: 2025-03-26`.
 */
export function createVercelAiMcpConfig(
  options: VercelAiMcpConfigOptions = {}
): VercelAiMcpConfig {
  const apiKey = (options.apiKey ?? process.env.DOS_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error("createVercelAiMcpConfig requires a non-empty apiKey (or DOS_API_KEY).");
  }

  const endpoint = (options.endpoint ?? DEFAULT_DOS_LAW_MCP_URL).trim();
  if (!isAllowedEndpointUrl(endpoint)) {
    throw new Error(
      `Refusing disallowed MCP endpoint URL: ${endpoint}. Use https://api.dos.ai/mcp/law (or loopback http://127.0.0.1 for local tests).`
    );
  }

  const protocolVersion = (options.protocolVersion ?? MCP_PROTOCOL_VERSION).trim();
  if (!protocolVersion) {
    throw new Error("protocolVersion must be a non-empty string.");
  }

  const includePaid = options.includePaid ?? false;
  const allowSubscribeChanges = options.allowSubscribeChanges ?? false;
  const readOnlyOnly = !allowSubscribeChanges || options.readOnlyOnly === true;

  const filter: LawToolFilterOptions = {
    includePaid,
    readOnlyOnly,
    includeBusinessRisk: options.includeBusinessRisk ?? true,
    includeRegulatoryImpact: options.includeRegulatoryImpact ?? true,
    includeCaseLaw: options.includeCaseLaw ?? true,
    includeTemplates: options.includeTemplates ?? true,
    includeHsTariff: options.includeHsTariff ?? true,
    includeProcedures: options.includeProcedures ?? true,
    names: options.names,
  };

  const allToolNames = getLawToolDefinitions({ includePaid: true, readOnlyOnly: false }).map(
    (d) => d.name
  );
  const allowedTools = getLawToolDefinitions(filter).map((d) => d.name);
  const allowedSet = new Set<string>(allowedTools);
  const disallowedTools = allToolNames.filter((name) => !allowedSet.has(name));

  return {
    transport: {
      type: "http",
      url: endpoint,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "MCP-Protocol-Version": protocolVersion,
      },
    },
    endpoint,
    protocolVersion,
    allowedTools,
    disallowedTools,
  };
}

/**
 * Builds Vercel AI SDK v6-compatible `{ description, inputSchema, execute }` tool entries
 * for all 22 canonical DOS/Luat MCP tools (17 Free read-only by default; 21 Read-Only when
 * `includePaid: true, readOnlyOnly: true`; 22 Full when `includePaid: true`),
 * alongside a guarded `createLawToolExecutor` dispatcher that enforces explicit approval
 * and HTTPS-only/no-`tenant_org_id` rules before executing `subscribe_changes`.
 */
export function buildVercelAiLawTools(
  client: DosLawClient,
  options: VercelAiLawToolOptions = { includePaid: false }
): VercelAiLawToolbox {
  const {
    approveSubscribeChanges = false,
    onApproveSubscribeChanges,
    ...filterOptions
  } = options;

  const definitions = getLawToolDefinitions(filterOptions);
  const rawMap = createLawToolMap(client, filterOptions);
  const rawExecute = createLawToolExecutor(client, filterOptions);

  const executeTool = async (
    name: string,
    args: Record<string, unknown>
  ): Promise<unknown> => {
    if (name === "subscribe_changes") {
      if (!Object.prototype.hasOwnProperty.call(rawMap, "subscribe_changes")) {
        return rawExecute(name, args);
      }
      if (args && typeof args === "object" && "tenant_org_id" in args) {
        throw new SubscribeChangesApprovalError(
          "Refusing subscribe_changes call containing client-supplied tenant_org_id; tenant identity is strictly server-bound.",
          "TENANT_ORG_ID_FORBIDDEN"
        );
      }
      if (args && typeof args === "object" && "webhook_url" in args && args.webhook_url !== null && args.webhook_url !== undefined) {
        if (typeof args.webhook_url !== "string") {
          throw new SubscribeChangesApprovalError(
            "Refusing subscribe_changes call with non-string webhook_url.",
            "WEBHOOK_HTTPS_REQUIRED"
          );
        }
        let parsedWebhook: URL;
        try {
          parsedWebhook = new URL(args.webhook_url);
        } catch {
          throw new SubscribeChangesApprovalError(
            "Refusing subscribe_changes call with invalid webhook_url.",
            "WEBHOOK_HTTPS_REQUIRED"
          );
        }
        if (
          parsedWebhook.protocol !== "https:" ||
          parsedWebhook.username ||
          parsedWebhook.password
        ) {
          throw new SubscribeChangesApprovalError(
            "Refusing subscribe_changes call with non-HTTPS or credential-bearing webhook_url.",
            "WEBHOOK_HTTPS_REQUIRED"
          );
        }
      }
      let approved = approveSubscribeChanges === true;
      if (!approved && typeof onApproveSubscribeChanges === "function") {
        approved = (await onApproveSubscribeChanges(args)) === true;
      }
      if (!approved) {
        throw new SubscribeChangesApprovalError();
      }
    }
    return rawExecute(name, args);
  };

  const tools: Record<string, LawToolEntry> = {};
  for (const [name, entry] of Object.entries(rawMap)) {
    tools[name] = {
      description: entry.description,
      inputSchema: entry.inputSchema,
      execute: (args) => executeTool(name, args),
    };
  }

  const toolNames = definitions.map((d) => d.name);
  const freeToolCount = definitions.filter((d) => d.tier === "free").length;
  const paidToolCount = definitions.filter((d) => d.tier === "paid").length;

  return {
    tools,
    executeTool,
    openAiCompatibleCount: toOpenAiTools(filterOptions).length,
    toolNames,
    freeToolCount,
    paidToolCount,
    subscribeChangesApproved: approveSubscribeChanges === true,
  };
}

/**
 * Converts `@dos.ai/law` tool entries directly into Vercel AI SDK v6 `tool({ description, inputSchema, execute })` instances.
 */
export function bindVercelAiSdkTools<TTool, TSchema>(
  client: DosLawClient,
  adapter: VercelAiSdkAdapter<TTool, TSchema>,
  options: VercelAiLawToolOptions = { includePaid: false }
): Record<string, TTool> {
  const { tools } = buildVercelAiLawTools(client, options);
  return Object.fromEntries(
    Object.entries(tools).map(([name, def]) => [
      name,
      adapter.tool({
        description: def.description,
        inputSchema: adapter.jsonSchema(def.inputSchema),
        execute: def.execute,
      }),
    ])
  );
}

/**
 * Constructs a Vercel AI SDK v6 `ToolLoopAgent` configured with:
 * - AI Gateway model string (default `"google/gemini-2.5-pro"`),
 * - `stopWhen: stepCountIs(maxStepCount)` (default `6`),
 * - `output: Output.object({ schema: jsonSchema(GROUNDED_LEGAL_ANSWER_SCHEMA) })`,
 * - Guarded DOS/Luat tools via `bindVercelAiSdkTools`.
 */
export function createVercelAiToolLoopAgent<
  TAgent = unknown,
  TTool = unknown,
  TSchema = unknown,
  TStopCondition = unknown,
  TOutput = unknown,
>(
  client: DosLawClient,
  adapter: VercelAiToolLoopAgentAdapter<TAgent, TTool, TSchema, TStopCondition, TOutput>,
  options: VercelAiToolLoopAgentOptions = {}
): VercelAiToolLoopAgentBundle<TAgent, TStopCondition, TOutput> {
  const model = (options.model ?? DEFAULT_VERCEL_AI_MODEL).trim();
  if (!model || !model.includes("/")) {
    throw new Error(
      `model must be a Vercel AI Gateway "provider/model" string (e.g., "${DEFAULT_VERCEL_AI_MODEL}").`
    );
  }

  const maxStepCount = options.maxStepCount ?? DEFAULT_AGENT_MAX_STEPS;
  if (!Number.isInteger(maxStepCount) || maxStepCount < 1 || maxStepCount > 20) {
    throw new RangeError("maxStepCount must be an integer between 1 and 20.");
  }

  const instructions = options.instructions ?? VERCEL_AI_SYSTEM_PROMPT;
  const toolOptions: VercelAiLawToolOptions = options.toolOptions ?? {
    includePaid: false,
    approveSubscribeChanges: false,
  };
  const outputSchema = options.schema ?? GROUNDED_LEGAL_ANSWER_SCHEMA;

  const toolbox = buildVercelAiLawTools(client, toolOptions);
  const boundTools = Object.fromEntries(
    Object.entries(toolbox.tools).map(([name, def]) => [
      name,
      adapter.tool({
        description: def.description,
        inputSchema: adapter.jsonSchema(def.inputSchema),
        execute: def.execute,
      }),
    ])
  ) as Record<string, TTool>;

  const stopWhen = adapter.stepCountIs(maxStepCount);
  const output = adapter.Output.object({
    schema: adapter.jsonSchema(outputSchema),
  });

  const agent = new adapter.ToolLoopAgent({
    model,
    instructions,
    tools: boundTools,
    stopWhen,
    output,
  });

  return {
    agent,
    model,
    instructions,
    maxStepCount,
    toolNames: toolbox.toolNames,
    stopWhen,
    output,
    outputSchema,
    toolbox,
  };
}

/**
 * Runs a grounded legal verification workflow through the Vercel AI SDK v6 tool map,
 * `ToolLoopAgent` structural adapter, `@ai-sdk/mcp` config builder, and fail-closed
 * `validateGroundedLegalAnswer` verifier.
 */
export async function runVercelAiLawWorkflow(
  client: DosLawClient,
  options: {
    mode: "offline" | "live";
    includePaid?: boolean;
    query?: string;
    asOfDate?: string;
    apiKey?: string;
  }
): Promise<VercelAiWorkflowResult> {
  const includePaid = options.includePaid ?? false;
  const query = options.query ?? "hóa đơn điện tử khởi tạo từ máy tính tiền";
  const asOfDate = options.asOfDate ?? "2025-12-31";

  const toolbox = buildVercelAiLawTools(client, {
    includePaid,
    approveSubscribeChanges: false,
  });
  const toolNames = Object.keys(toolbox.tools);

  // Verify every tool entry satisfies Vercel AI SDK v6 { description, inputSchema, execute }
  for (const [name, entry] of Object.entries(toolbox.tools)) {
    if (
      typeof entry.description !== "string" ||
      !entry.inputSchema ||
      typeof entry.execute !== "function"
    ) {
      throw new Error(`Tool ${name} does not expose { description, inputSchema, execute }`);
    }
  }

  // Verify bindVercelAiSdkTools + createVercelAiToolLoopAgent structural adapters
  const boundTools = bindVercelAiSdkTools(
    client,
    {
      jsonSchema: (schema) => ({ jsonSchema: schema }),
      tool: (def) => def,
    },
    { includePaid, approveSubscribeChanges: false }
  );
  if (Object.keys(boundTools).length !== toolbox.openAiCompatibleCount) {
    throw new Error("Bound Vercel AI tool count does not match tool definitions");
  }

  class StructuralToolLoopAgent {
    readonly config: Record<string, unknown>;
    constructor(config: Record<string, unknown>) {
      this.config = config;
    }
    async generate(input: { prompt: string }): Promise<{ prompt: string; model: unknown }> {
      return { prompt: input.prompt, model: this.config.model };
    }
    async stream(input: { prompt: string }): Promise<{
      prompt: string;
      toUIMessageStreamResponse: () => { status: number; headers: Record<string, string> };
    }> {
      return {
        prompt: input.prompt,
        toUIMessageStreamResponse: () => ({
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
      };
    }
  }

  const agentBundle = createVercelAiToolLoopAgent(
    client,
    {
      ToolLoopAgent: StructuralToolLoopAgent,
      stepCountIs: (count) => ({ type: "step-count", count }),
      Output: {
        object: ({ schema }) => ({ type: "object", schema }),
      },
      jsonSchema: (schema) => ({ jsonSchema: schema }),
      tool: (def) => def,
    },
    {
      model: DEFAULT_VERCEL_AI_MODEL,
      maxStepCount: DEFAULT_AGENT_MAX_STEPS,
      toolOptions: { includePaid, approveSubscribeChanges: false },
    }
  );

  // Verify @ai-sdk/mcp Streamable HTTP configuration
  const mcpApiKey =
    options.apiKey?.trim() ||
    (options.mode === "offline"
      ? OFFLINE_DEMO_API_KEY
      : process.env.DOS_API_KEY?.trim() || "client-configured-api-key");
  const mcpConfig = createVercelAiMcpConfig({
    apiKey: mcpApiKey,
    endpoint: DEFAULT_DOS_LAW_MCP_URL,
    includePaid,
    allowSubscribeChanges: false,
  });

  // Step 1: Execute `search_laws` via Vercel AI tool entry
  const searchResult = (await toolbox.tools.search_laws.execute({
    query,
    domains: ["tax", "e-invoices"],
    as_of_date: asOfDate,
    min_tier: "silver",
    limit: 3,
  })) as {
    confidence?: string;
    evidence?: Array<{
      node_uri?: string;
      doc_number?: string;
      version_id?: string;
      effectiveness_at_date?: string;
      official_url?: string;
    }>;
  };

  const confidence = searchResult.confidence ?? "insufficient_evidence";
  const allEvidence = Array.isArray(searchResult.evidence) ? searchResult.evidence : [];
  const consolidatedReferences: GroundedConsolidatedReference[] = [];
  const operativeEvidence: typeof allEvidence = [];
  for (const item of allEvidence) {
    if (isConsolidatedLegalDocRef(item.node_uri, item.doc_number)) {
      consolidatedReferences.push({
        doc_uri: item.node_uri ?? null,
        doc_number: item.doc_number ?? null,
        note: "Tài liệu hợp nhất tham khảo hành chính (VBHN); không trích dẫn như văn bản hiệu lực độc lập.",
      });
    } else {
      operativeEvidence.push(item);
    }
  }

  const topEvidence = operativeEvidence[0];
  let effectivenessStatus: string | null = null;
  let citationVerdict: string | null = null;

  if (confidence !== "insufficient_evidence" && topEvidence?.node_uri) {
    // Step 2: Check deterministic point-in-time effectiveness
    const effResult = (await toolbox.tools.check_effectiveness.execute({
      doc_uri_or_node_uri: topEvidence.node_uri,
      as_of_date: asOfDate,
    })) as { effectiveness_status?: string };
    effectivenessStatus = effResult.effectiveness_status ?? null;

    // Step 3: Anti-hallucination citation verification
    if (topEvidence.doc_number) {
      const verifyResult = (await toolbox.executeTool("verify_citation", {
        claim_text:
          "Hóa đơn điện tử khởi tạo từ máy tính tiền có kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
        cited_doc_number: topEvidence.doc_number,
        cited_article: "Điều 11",
        as_of_date: asOfDate,
      })) as { verdict?: string };
      citationVerdict = verifyResult.verdict ?? null;
    }
  }

  // Step 4: Verify Precedent (anle.toaan.gov.vn), Template (curated:<slug>), HS/FTA, & DVCQG TTHC helpers in offline mode
  let precedentUrlVerified = false;
  let templateIdVerified = false;
  let hsTariffVerified = false;
  let procedureUrlVerified = false;
  const precedentsForAnswer: GroundedPrecedentRef[] = [];
  const templatesForAnswer: GroundedTemplateRef[] = [];
  const hsTariffsForAnswer: GroundedHsTariffRef[] = [];
  const proceduresForAnswer: GroundedProcedureRef[] = [];

  if (options.mode === "offline") {
    const precedentResult = (await toolbox.tools.get_precedent.execute({
      slug: "an-le-so-01-2016-al",
    })) as { slug?: string; status?: string; source_url?: string };
    if (
      precedentResult.slug &&
      precedentResult.source_url &&
      isOfficialPrecedentUrl(precedentResult.source_url)
    ) {
      precedentUrlVerified = true;
      precedentsForAnswer.push({
        slug: precedentResult.slug,
        status: (precedentResult.status as GroundedPrecedentRef["status"]) ?? "active",
        source_url: precedentResult.source_url,
      });
    }

    const templateResult = (await toolbox.tools.get_template.execute({
      id: "curated:hdld-khong-thoi-han",
      as_of_date: asOfDate,
    })) as { id?: string; docx_download_path?: string | null };
    if (
      templateResult.id &&
      isValidTemplateId(templateResult.id) &&
      (!templateResult.docx_download_path ||
        isValidCuratedDocxPath(templateResult.docx_download_path, templateResult.id))
    ) {
      templateIdVerified = true;
      templatesForAnswer.push({
        id: templateResult.id,
        docx_download_path: templateResult.docx_download_path ?? null,
      });
    }

    const hsSearch = (await toolbox.tools.search_hs_codes.execute({
      query: "cà phê rang",
      as_of: asOfDate,
      limit: 2,
    })) as { items?: Array<{ code?: string }> };
    const topHsCode = hsSearch.items?.[0]?.code;
    if (topHsCode && isValidHsCode(topHsCode)) {
      const hsDetail = (await toolbox.tools.get_hs_tariff.execute({
        hs_code: topHsCode,
        as_of: asOfDate,
      })) as { code?: string; source_doc_uri?: string | null; source_url?: string | null };
      if (
        hsDetail.code &&
        isValidHsCode(hsDetail.code) &&
        (!hsDetail.source_url || isSafeHsSourceUrl(hsDetail.source_url))
      ) {
        hsTariffVerified = true;
        hsTariffsForAnswer.push({
          code: hsDetail.code,
          source_doc_uri: hsDetail.source_doc_uri ?? null,
          source_url: hsDetail.source_url ?? null,
        });
      }
    }

    const procSearch = (await toolbox.tools.search_procedures.execute({
      q: "đăng ký doanh nghiệp",
      page_size: 2,
    })) as { items?: Array<{ procedure_code?: string; slug?: string }> };
    const topProcCode = procSearch.items?.[0]?.procedure_code ?? procSearch.items?.[0]?.slug;
    if (topProcCode && isValidProcedureCodeOrSlug(topProcCode)) {
      const procDetail = (await toolbox.tools.get_procedure.execute({
        code_or_slug: topProcCode,
        as_of_date: asOfDate,
      })) as { procedure_code?: string; source_url?: string; has_drift_alert?: boolean };
      if (
        procDetail.procedure_code &&
        isValidProcedureCodeOrSlug(procDetail.procedure_code) &&
        procDetail.source_url &&
        isValidDvcqgSourceUrl(procDetail.source_url)
      ) {
        procedureUrlVerified = true;
        proceduresForAnswer.push({
          procedure_code: procDetail.procedure_code,
          source_url: procDetail.source_url,
          has_drift_alert: Boolean(procDetail.has_drift_alert),
        });
      }
    }
  }

  // Step 5: Assemble and fail-closed validate GroundedLegalAnswer (Output.object() payload)
  // Never fabricate fallback version_id, official_url, effectiveness_status, or VBHN references.
  const hasValidEffectiveness =
    typeof effectivenessStatus === "string" &&
    ALLOWED_EFFECTIVENESS_STATUSES.has(effectivenessStatus);
  const hasSupportedCitation = citationVerdict === "supported";
  const hasCompleteOperativeEvidence =
    confidence !== "insufficient_evidence" &&
    Boolean(topEvidence?.doc_number && topEvidence.doc_number.trim().length > 0) &&
    Boolean(topEvidence?.node_uri && topEvidence.node_uri.trim().length >= 8) &&
    Boolean(topEvidence?.version_id && UUID_RE.test(topEvidence.version_id)) &&
    Boolean(topEvidence?.official_url && isOfficialLegalSourceUrl(topEvidence.official_url)) &&
    hasValidEffectiveness &&
    hasSupportedCitation;

  const answerWarnings: string[] = [];
  if (!hasCompleteOperativeEvidence) {
    if (confidence === "insufficient_evidence") {
      answerWarnings.push("insufficient_evidence");
    } else if (!topEvidence) {
      answerWarnings.push(
        consolidatedReferences.length > 0
          ? "only_consolidated_vbhn_references_found"
          : "no_operative_evidence_found"
      );
    } else {
      if (!topEvidence.version_id || !UUID_RE.test(topEvidence.version_id)) {
        answerWarnings.push("missing_or_invalid_version_id");
      }
      if (!topEvidence.official_url || !isOfficialLegalSourceUrl(topEvidence.official_url)) {
        answerWarnings.push("missing_or_unofficial_url");
      }
      if (!hasValidEffectiveness) {
        answerWarnings.push("missing_or_invalid_effectiveness_status");
      }
      if (!hasSupportedCitation) {
        answerWarnings.push(`citation_not_supported:${citationVerdict ?? "missing"}`);
      }
    }
  } else if (effectivenessStatus !== "effective") {
    answerWarnings.push(`non_effective_status:${effectivenessStatus}`);
  }
  for (const proc of proceduresForAnswer) {
    if (proc.has_drift_alert === true) {
      answerWarnings.push(`procedure_drift_alert:${proc.procedure_code}`);
    }
  }

  const candidateAnswer: GroundedLegalAnswer = !hasCompleteOperativeEvidence
    ? {
        as_of_date: asOfDate,
        confidence: "insufficient_evidence",
        abstained: true,
        abstention_reason:
          consolidatedReferences.length > 0 && !topEvidence
            ? "Chỉ tìm thấy văn bản hợp nhất (VBHN) mang tính tham khảo hành chính; thiếu văn bản quy phạm pháp luật gốc có hiệu lực."
            : "Không đủ bằng chứng pháp lý đã xác minh (thiếu version_id, official_url chính thức hoặc trạng thái hiệu lực hợp lệ) tại ngày tra cứu.",
        summary: "Chưa đủ căn cứ pháp lý đã xác minh để kết luận (fail-closed abstention).",
        citations: [],
        consolidated_references:
          consolidatedReferences.length > 0 ? consolidatedReferences : undefined,
        precedents: precedentsForAnswer.length > 0 ? precedentsForAnswer : undefined,
        templates: templatesForAnswer.length > 0 ? templatesForAnswer : undefined,
        hs_tariffs: hsTariffsForAnswer.length > 0 ? hsTariffsForAnswer : undefined,
        procedures: proceduresForAnswer.length > 0 ? proceduresForAnswer : undefined,
        human_review_required: true,
        disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        warnings: answerWarnings,
      }
    : {
        as_of_date: asOfDate,
        confidence:
          confidence === "high" || confidence === "medium" || confidence === "low"
            ? confidence
            : "medium",
        abstained: false,
        abstention_reason: null,
        summary: `Quy định áp dụng theo ${topEvidence!.doc_number} (${topEvidence!.node_uri}) tại ngày ${asOfDate}.`,
        citations: [
          {
            doc_number: topEvidence!.doc_number!,
            node_uri: topEvidence!.node_uri!,
            version_id: topEvidence!.version_id!,
            effectiveness_at_date:
              effectivenessStatus as GroundedLegalCitation["effectiveness_at_date"],
            official_url: topEvidence!.official_url!,
          },
        ],
        consolidated_references:
          consolidatedReferences.length > 0 ? consolidatedReferences : undefined,
        precedents: precedentsForAnswer.length > 0 ? precedentsForAnswer : undefined,
        templates: templatesForAnswer.length > 0 ? templatesForAnswer : undefined,
        hs_tariffs: hsTariffsForAnswer.length > 0 ? hsTariffsForAnswer : undefined,
        procedures: proceduresForAnswer.length > 0 ? proceduresForAnswer : undefined,
        human_review_required:
          effectivenessStatus !== "effective" ||
          proceduresForAnswer.some((p) => p.has_drift_alert === true),
        disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
        warnings: answerWarnings,
      };

  const validation = validateGroundedLegalAnswer(candidateAnswer);
  if (!validation.valid) {
    throw new Error(`GroundedLegalAnswer failed validation: ${validation.errors.join("; ")}`);
  }

  // Step 6: Confirm policy isolation: paid tools blocked when includePaid=false
  let paidToolBlockedWhenFreeOnly = false;
  if (!includePaid) {
    try {
      await toolbox.executeTool("check_obligations", {
        entity_profile: { entity_type: "sme" },
        period_ym: "2026-01",
      });
    } catch {
      paidToolBlockedWhenFreeOnly = true;
    }
    if (!paidToolBlockedWhenFreeOnly) {
      throw new Error("Expected check_obligations to be blocked when includePaid=false");
    }
  }

  // Step 7: Confirm subscribe_changes requires explicit approval even when includePaid=true
  let subscribeChangesApprovalBlocked = false;
  const paidUnapprovedToolbox = buildVercelAiLawTools(client, {
    includePaid: true,
    approveSubscribeChanges: false,
  });
  try {
    await paidUnapprovedToolbox.executeTool("subscribe_changes", {
      domains: ["tax"],
      delivery_mode: "in_app_only",
    });
  } catch (err) {
    if (err instanceof SubscribeChangesApprovalError) {
      subscribeChangesApprovalBlocked = true;
    }
  }
  if (!subscribeChangesApprovalBlocked) {
    throw new Error("Expected subscribe_changes to be blocked without explicit approval");
  }

  return {
    mode: options.mode,
    toolNames,
    searchConfidence: confidence,
    topCitation: topEvidence
      ? `${topEvidence.doc_number ?? "unknown"} (${topEvidence.node_uri ?? "unknown"})`
      : null,
    effectivenessStatus,
    citationVerdict,
    paidToolBlockedWhenFreeOnly,
    mcpEndpoint: mcpConfig.endpoint,
    mcpProtocolVersion: mcpConfig.protocolVersion,
    agentModel: agentBundle.model,
    groundedAnswerValid: validation.valid,
    abstained: candidateAnswer.abstained,
    humanReviewRequired: candidateAnswer.human_review_required,
    warnings: candidateAnswer.warnings,
    precedentUrlVerified,
    templateIdVerified,
    hsTariffVerified,
    procedureUrlVerified,
    disclaimer: NON_PROFESSIONAL_ADVICE_DISCLAIMER,
    subscribeChangesApprovalBlocked,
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
 * Starts a self-contained loopback mock HTTP server and runs the Vercel AI SDK v6
 * workflow with zero external packages or live API keys.
 */
export async function runVercelAiOfflineDemo(options?: {
  includePaid?: boolean;
  procedureHasDriftAlert?: boolean;
}): Promise<VercelAiWorkflowResult> {
  const procedureHasDriftAlert = options?.procedureHasDriftAlert ?? false;
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${OFFLINE_DEMO_API_KEY}`) {
      sendJson(res, 401, { error: { code: "UNAUTHORIZED", message: "Bad demo token" } });
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    if (req.method === "POST" && pathname === "/search") {
      const body = await readJsonBody(req);
      sendJson(res, 200, {
        query_as_of_date: body.as_of_date ?? "2025-12-31",
        answer_mode: "knowledge",
        confidence: "high",
        evidence: [
          {
            node_uri: "vn/nd/2020/123-nd-cp/art-11",
            doc_number: "123/2020/NĐ-CP",
            version_id: "01950000-0000-7000-8000-000000000123",
            quality_tier: "gold",
            effectiveness_at_date: "effective",
            valid_range: ["2022-07-01", null],
            official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            excerpt:
              "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu với cơ quan thuế.",
            related_modifications: [],
          },
        ],
        wiki_context: [],
        warnings: [],
      });
      return;
    }

    if (req.method === "POST" && pathname === "/effectiveness") {
      const body = await readJsonBody(req);
      sendJson(res, 200, {
        uri: body.doc_uri_or_node_uri ?? "vn/nd/2020/123-nd-cp/art-11",
        as_of_date: body.as_of_date ?? "2025-12-31",
        effectiveness_status: "effective",
        valid_range: ["2022-07-01", null],
        modifying_edges: [],
        warnings: [],
      });
      return;
    }

    if (req.method === "POST" && pathname === "/citations/verify") {
      await readJsonBody(req);
      sendJson(res, 200, {
        citation_exists: true,
        effective_on_date: true,
        verdict: "supported",
        official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
        evidence_pack: {
          query_as_of_date: "2025-12-31",
          answer_mode: "knowledge",
          confidence: "high",
          evidence: [],
          wiki_context: [],
          warnings: [],
        },
      });
      return;
    }

    if (req.method === "GET" && pathname === "/case-law/an-le-so-01-2016-al") {
      sendJson(res, 200, {
        slug: "an-le-so-01-2016-al",
        precedent_number: "01/2016/AL",
        title: "Án lệ số 01/2016/AL về vụ án giết người",
        domain: "criminal",
        status: "active",
        promulgation_year: 2016,
        source_url: "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND001",
        legal_bases: [],
      });
      return;
    }

    if (
      req.method === "GET" &&
      pathname === `/templates/${encodeURIComponent("curated:hdld-khong-thoi-han")}`
    ) {
      sendJson(res, 200, {
        id: "curated:hdld-khong-thoi-han",
        source_type: "curated_contract",
        title: "Hợp đồng lao động không xác định thời hạn",
        status: "valid",
        docx_download_path: "/v1/law/templates/curated:hdld-khong-thoi-han/docx",
        legal_bases: [],
      });
      return;
    }

    if (req.method === "GET" && pathname === "/hs-codes") {
      sendJson(res, 200, {
        items: [
          {
            code: "09012110",
            code_formatted: "0901.21.10",
            parent_code: "090121",
            level: 8,
            chapter: "09",
            description_vi: "Cà phê rang, chưa khử chất cafein, chưa xay",
            description_en: "Coffee, roasted, not decaffeinated, unground",
            unit_vi: "kg",
            unit_en: "kg",
            source_doc_uri: "vn/nd/2023/26-nd-cp",
            source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160900",
            valid_range: ["2023-07-15", null],
            updated_at: "2026-01-01T00:00:00Z",
            mfn_rate_pct: 15,
            mfn_rate_text: "15%",
            best_fta_regime: "EVFTA",
            best_fta_rate_pct: 0,
            best_fta_rate_text: "0%",
            best_fta_co_form: "REX",
          },
        ],
        total: 1,
        as_of: parsedUrl.searchParams.get("as_of") ?? "2025-12-31",
      });
      return;
    }

    if (req.method === "GET" && pathname === "/hs-codes/09012110") {
      sendJson(res, 200, {
        code: "09012110",
        code_formatted: "0901.21.10",
        parent_code: "090121",
        level: 8,
        chapter: "09",
        description_vi: "Cà phê rang, chưa khử chất cafein, chưa xay",
        description_en: "Coffee, roasted, not decaffeinated, unground",
        unit_vi: "kg",
        unit_en: "kg",
        source_doc_uri: "vn/nd/2023/26-nd-cp",
        source_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160900",
        valid_range: ["2023-07-15", null],
        updated_at: "2026-01-01T00:00:00Z",
        mfn_rate_pct: 15,
        mfn_rate_text: "15%",
        best_fta_regime: "EVFTA",
        best_fta_rate_pct: 0,
        best_fta_rate_text: "0%",
        best_fta_co_form: "REX",
        breadcrumb: [],
        children: [],
        rates: [],
        best_preferential_rate: null,
        as_of: parsedUrl.searchParams.get("as_of") ?? "2025-12-31",
      });
      return;
    }

    if (req.method === "GET" && pathname === "/procedures") {
      sendJson(res, 200, {
        items: [
          {
            id: "01950000-0000-7000-8000-000000000901",
            dvcqg_id: "2002043",
            procedure_code: "2.002043.H26",
            slug: "dang-ky-thanh-lap-doanh-nghiep",
            name: "Đăng ký thành lập doanh nghiệp tư nhân",
            formality_type: "public_service",
            state: "published",
            decision_number: "1234/QĐ-BTC",
            decision_date: "2025-01-15",
            publication_date: "2025-01-20",
            promulgating_agency_code: "G12",
            promulgating_agency_name: "Bộ Tài chính",
            executing_agencies: "Sở Tài chính",
            is_ministry: false,
            is_province: true,
            is_ward: false,
            is_other_agency: false,
            is_full_process: true,
            is_non_territorial: false,
            is_offline_only: false,
            categories: ["Đăng ký doanh nghiệp"],
            source_url:
              "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
            source_updated_at: "2026-01-01T00:00:00Z",
            legal_basis_count: 1,
            linked_legal_basis_count: 1,
            has_drift_alert: procedureHasDriftAlert,
          },
        ],
        pagination: { page: 1, page_size: 2, total_items: 1, total_pages: 1 },
        filters: {
          q: parsedUrl.searchParams.get("q"),
          level: null,
          agency_code: null,
          category: null,
          full_process: null,
        },
      });
      return;
    }

    if (req.method === "GET" && pathname === `/procedures/${encodeURIComponent("2.002043.H26")}`) {
      sendJson(res, 200, {
        id: "01950000-0000-7000-8000-000000000901",
        dvcqg_id: "2002043",
        procedure_code: "2.002043.H26",
        slug: "dang-ky-thanh-lap-doanh-nghiep",
        name: "Đăng ký thành lập doanh nghiệp tư nhân",
        formality_type: "public_service",
        state: "published",
        decision_number: "1234/QĐ-BTC",
        decision_date: "2025-01-15",
        publication_date: "2025-01-20",
        promulgating_agency_code: "G12",
        promulgating_agency_name: "Bộ Tài chính",
        executing_agencies: "Sở Tài chính",
        is_ministry: false,
        is_province: true,
        is_ward: false,
        is_other_agency: false,
        is_full_process: true,
        is_non_territorial: false,
        is_offline_only: false,
        categories: ["Đăng ký doanh nghiệp"],
        source_url:
          "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
        source_updated_at: "2026-01-01T00:00:00Z",
        legal_basis_count: 1,
        linked_legal_basis_count: 1,
        has_drift_alert: procedureHasDriftAlert,
        executing_agencies_details: [],
        categories_details: [],
        subject_types: [],
        results: [],
        execution_methods: [],
        execution_steps: [],
        execution_cases: [],
        requirements_and_conditions: null,
        legal_bases: [],
        attachments: [],
        as_of_date: parsedUrl.searchParams.get("as_of_date") ?? "2025-12-31",
        content_sha256: "0".repeat(64),
      });
      return;
    }

    if (req.method === "POST" && pathname === "/watch/subscriptions") {
      const body = await readJsonBody(req);
      sendJson(res, 200, {
        subscription_id: "01950000-0000-7000-8000-000000000999",
        domains: Array.isArray(body.domains) ? body.domains : [],
        doc_uris: Array.isArray(body.doc_uris) ? body.doc_uris : [],
        entity_profile_id: null,
        webhook_url_host: null,
        signing_secret_once: null,
        subscription_scope: body.subscription_scope ?? "legal",
        delivery_mode: body.delivery_mode ?? "in_app_only",
        created_at: "2026-01-01T00:00:00Z",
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
    return await runVercelAiLawWorkflow(client, {
      mode: "offline",
      includePaid: options?.includePaid ?? false,
    });
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const offline = args.has("--offline") || process.env.DOS_OFFLINE === "1";
  const includePaid = args.has("--include-paid");

  let result: VercelAiWorkflowResult;
  if (offline) {
    result = await runVercelAiOfflineDemo({ includePaid });
  } else {
    const apiKey = process.env.DOS_API_KEY?.trim() ?? "";
    if (!apiKey) {
      console.error(
        "Missing required environment variable: DOS_API_KEY.\n" +
          "Run against https://api.dos.ai/v1/law:\n" +
          '  DOS_API_KEY="<your-dos-api-key>" node --experimental-strip-types examples/typescript/integration-vercel-ai.ts\n' +
          "Or run the self-contained offline loopback demo (no API key needed):\n" +
          "  node --experimental-strip-types examples/typescript/integration-vercel-ai.ts --offline"
      );
      process.exitCode = 1;
      return;
    }

    const baseUrl = process.env.DOS_LAW_BASE_URL?.trim() || DEFAULT_DOS_LAW_BASE_URL;
    if (!isAllowedEndpointUrl(baseUrl)) {
      console.error(`Refusing disallowed DOS_LAW_BASE_URL: ${baseUrl}`);
      process.exitCode = 1;
      return;
    }

    const client = new DosLawClient({ apiKey, baseUrl });
    result = await runVercelAiLawWorkflow(client, { mode: "live", includePaid });
  }

  console.log(`Mode: ${result.mode}`);
  console.log(`Vercel AI v6 Tools (${result.toolNames.length}): ${result.toolNames.join(", ")}`);
  console.log(`MCP Streamable HTTP: ${result.mcpEndpoint} (protocol ${result.mcpProtocolVersion})`);
  console.log(`ToolLoopAgent model: ${result.agentModel}`);
  console.log(`Search confidence: ${result.searchConfidence}`);
  console.log(`Top citation: ${result.topCitation ?? "none"}`);
  console.log(`Effectiveness: ${result.effectivenessStatus ?? "n/a"}`);
  console.log(`Citation verdict: ${result.citationVerdict ?? "n/a"}`);
  console.log(`Grounded answer valid: ${result.groundedAnswerValid}`);
  console.log(
    `Precedent host verified: ${result.mode === "offline" ? result.precedentUrlVerified : "n/a (live mode)"}`
  );
  console.log(
    `Template ID verified: ${result.mode === "offline" ? result.templateIdVerified : "n/a (live mode)"}`
  );
  console.log(
    `HS tariff verified: ${result.mode === "offline" ? result.hsTariffVerified : "n/a (live mode)"}`
  );
  console.log(
    `Procedure DVCQG host verified: ${result.mode === "offline" ? result.procedureUrlVerified : "n/a (live mode)"}`
  );
  console.log(`Paid tools blocked in Free mode: ${result.paidToolBlockedWhenFreeOnly}`);
  console.log(`subscribe_changes approval gate active: ${result.subscribeChangesApprovalBlocked}`);
  console.log(`Disclaimer: ${result.disclaimer}`);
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
