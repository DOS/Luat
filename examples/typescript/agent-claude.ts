import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DosLawClient,
  createLawToolExecutor,
  toAnthropicTools,
} from "../../sdks/typescript/dist/index.js";

const DEFAULT_MODEL = "claude-sonnet-5-5";
const DEFAULT_ANTHROPIC_BASE_URL = "https://api.anthropic.com";
const DEFAULT_ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
const DEFAULT_MAX_ROUNDS = 6;
const DEFAULT_MAX_TOKENS = 2048;

export const SYSTEM_PROMPT = [
  "Bạn là trợ lý tra cứu pháp luật Việt Nam (Knowledge Mode) kết nối với nền tảng DOS/Luat (api.dos.ai/v1/law).",
  "QUY TẮC CHỐNG BỊA ĐẶT TRÍCH DẪN:",
  "1. Không bao giờ tự suy diễn số hiệu văn bản, Điều/Khoản/Điểm hoặc ngày hiệu lực từ trí nhớ; luôn gọi công cụ search_laws, get_article, check_effectiveness trước khi trả lời.",
  "2. Luôn xác định mốc thời gian áp dụng (as_of_date định dạng YYYY-MM-DD) và gọi verify_citation trước khi khẳng định trích dẫn cuối cùng.",
  "3. Mọi trích dẫn phải nêu rõ doc_number, node_uri, version_id, effectiveness_at_date và official_url.",
  '4. Nếu confidence là "insufficient_evidence" hoặc thiếu căn cứ xác thực, phải từ chối rõ ràng và không suy đoán.',
].join("\n");

export const DEFAULT_PROMPT =
  "Ngày 31/12/2025, hóa đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 123/2020/NĐ-CP có quy định gì và còn hiệu lực không? Trích dẫn rõ số hiệu văn bản, node_uri, version_id và official_url.";

export interface ClaudeAgentOptions {
  dosApiKey: string;
  anthropicApiKey: string;
  model?: string;
  prompt?: string;
  systemPrompt?: string;
  maxRounds?: number;
  maxTokens?: number;
  includePaid?: boolean;
  dosLawBaseUrl?: string;
  anthropicBaseUrl?: string;
  anthropicVersion?: string;
  timeoutMs?: number;
  fetchImpl?: typeof globalThis.fetch;
}

export interface AgentRunResult {
  answer: string;
  rounds: number;
  toolCalls: string[];
}

interface AnthropicTextBlock {
  type: "text";
  text: string;
}

interface AnthropicToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input?: Record<string, unknown>;
}

interface AnthropicToolResultBlock {
  type: "tool_result";
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

type AnthropicContentBlock =
  | AnthropicTextBlock
  | AnthropicToolUseBlock
  | AnthropicToolResultBlock
  | { type: string; [key: string]: unknown };

interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | AnthropicContentBlock[];
}

interface AnthropicMessagesResponse {
  content?: AnthropicContentBlock[];
  stop_reason?: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`DOS_MAX_ROUNDS must be a positive integer, got: ${raw}`);
  }
  return parsed;
}

/**
 * Runs a plain-fetch Anthropic Messages API tool-calling loop backed by `@dos.ai/law`.
 */
export async function runClaudeLawAgent(
  options: ClaudeAgentOptions
): Promise<AgentRunResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const model = options.model ?? DEFAULT_MODEL;
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const includePaid = options.includePaid ?? false;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const anthropicBaseUrl = (
    options.anthropicBaseUrl ?? DEFAULT_ANTHROPIC_BASE_URL
  ).replace(/\/+$/, "");
  const anthropicVersion =
    options.anthropicVersion ?? DEFAULT_ANTHROPIC_VERSION;

  const lawClient = new DosLawClient({
    apiKey: options.dosApiKey,
    baseUrl: options.dosLawBaseUrl ?? DEFAULT_DOS_LAW_BASE_URL,
    fetch: fetchImpl,
  });
  const tools = toAnthropicTools({ includePaid });
  const executeTool = createLawToolExecutor(lawClient, { includePaid });

  const messages: AnthropicMessage[] = [
    { role: "user", content: options.prompt ?? DEFAULT_PROMPT },
  ];
  const executedTools: string[] = [];

  for (let round = 1; round <= maxRounds; round++) {
    const response = await fetchImpl(`${anthropicBaseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": options.anthropicApiKey,
        "anthropic-version": anthropicVersion,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system: options.systemPrompt ?? SYSTEM_PROMPT,
        tools,
        messages,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Anthropic Messages HTTP ${response.status}: ${errorText.slice(0, 500)}`
      );
    }

    const payload = (await response.json()) as AnthropicMessagesResponse;
    const blocks = Array.isArray(payload.content) ? payload.content : [];
    const toolUses = blocks.filter(
      (block): block is AnthropicToolUseBlock =>
        Boolean(block) && block.type === "tool_use"
    );

    if (toolUses.length === 0) {
      const answer = blocks
        .filter(
          (block): block is AnthropicTextBlock =>
            Boolean(block) &&
            block.type === "text" &&
            typeof block.text === "string"
        )
        .map((block) => block.text)
        .join("\n")
        .trim();

      return {
        answer,
        rounds: round,
        toolCalls: executedTools,
      };
    }

    messages.push({ role: "assistant", content: blocks });

    const toolResults: AnthropicToolResultBlock[] = [];
    for (const toolUse of toolUses) {
      try {
        const input = toolUse.input ?? {};
        if (!isPlainRecord(input)) {
          throw new Error("Anthropic tool_use input must be an object");
        }
        executedTools.push(toolUse.name);
        const result = await executeTool(toolUse.name, input);
        toolResults.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: JSON.stringify(result),
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        toolResults.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          is_error: true,
          content: JSON.stringify({ error: msg }),
        });
      }
    }

    messages.push({ role: "user", content: toolResults });
  }

  throw new Error(
    `Exceeded max tool-call rounds (${maxRounds}) without a final assistant answer.`
  );
}

async function main(): Promise<void> {
  const dosApiKey = process.env.DOS_API_KEY?.trim() ?? "";
  const anthropicApiKey = process.env.ANTHROPIC_API_KEY?.trim() ?? "";
  const missing: string[] = [];
  if (!dosApiKey) missing.push("DOS_API_KEY");
  if (!anthropicApiKey) missing.push("ANTHROPIC_API_KEY");

  if (missing.length > 0) {
    console.error(
      `Missing required environment variable(s): ${missing.join(", ")}.\n` +
        `Set them before running this example:\n` +
        `  DOS_API_KEY="dos_sk_..." ANTHROPIC_API_KEY="sk-ant-..." node --experimental-strip-types examples/typescript/agent-claude.ts`
    );
    process.exitCode = 1;
    return;
  }

  let maxRounds: number;
  try {
    maxRounds = parsePositiveInt(process.env.DOS_MAX_ROUNDS, DEFAULT_MAX_ROUNDS);
  } catch (err: unknown) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return;
  }

  const result = await runClaudeLawAgent({
    dosApiKey,
    anthropicApiKey,
    model: process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL,
    prompt: process.env.DOS_AGENT_PROMPT?.trim() || DEFAULT_PROMPT,
    maxRounds,
    ...(process.env.DOS_LAW_BASE_URL
      ? { dosLawBaseUrl: process.env.DOS_LAW_BASE_URL }
      : {}),
    ...(process.env.ANTHROPIC_BASE_URL
      ? { anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL }
      : {}),
    ...(process.env.ANTHROPIC_VERSION
      ? { anthropicVersion: process.env.ANTHROPIC_VERSION }
      : {}),
  });

  console.log(`Rounds: ${result.rounds} | Tools: ${result.toolCalls.join(", ") || "none"}`);
  console.log(result.answer);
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
