import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DosLawClient,
  createLawToolExecutor,
  toOpenAiTools,
} from "../../sdks/typescript/dist/index.js";

const DEFAULT_MODEL = "gpt-4.1";
const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
const DEFAULT_MAX_ROUNDS = 6;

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

export interface OpenAiAgentOptions {
  dosApiKey: string;
  openaiApiKey: string;
  model?: string;
  prompt?: string;
  systemPrompt?: string;
  maxRounds?: number;
  includePaid?: boolean;
  dosLawBaseUrl?: string;
  openaiBaseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof globalThis.fetch;
}

export interface AgentRunResult {
  answer: string;
  rounds: number;
  toolCalls: string[];
}

interface OpenAiToolCall {
  id: string;
  type: string;
  function: {
    name: string;
    arguments: string;
  };
}

interface OpenAiMessage {
  role: string;
  content?: string | Array<{ type?: string; text?: string }> | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: OpenAiMessage;
  }>;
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

function extractTextContent(content: OpenAiMessage["content"]): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/**
 * Runs a plain-fetch OpenAI Chat Completions tool-calling loop backed by `@dos.ai/law`.
 */
export async function runOpenAiLawAgent(
  options: OpenAiAgentOptions
): Promise<AgentRunResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const model = options.model ?? DEFAULT_MODEL;
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const includePaid = options.includePaid ?? false;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const openaiBaseUrl = (
    options.openaiBaseUrl ?? DEFAULT_OPENAI_BASE_URL
  ).replace(/\/+$/, "");

  const lawClient = new DosLawClient({
    apiKey: options.dosApiKey,
    baseUrl: options.dosLawBaseUrl ?? DEFAULT_DOS_LAW_BASE_URL,
    fetch: fetchImpl,
  });
  const tools = toOpenAiTools({ includePaid });
  const executeTool = createLawToolExecutor(lawClient, { includePaid });

  const messages: OpenAiMessage[] = [
    { role: "system", content: options.systemPrompt ?? SYSTEM_PROMPT },
    { role: "user", content: options.prompt ?? DEFAULT_PROMPT },
  ];
  const executedTools: string[] = [];

  for (let round = 1; round <= maxRounds; round++) {
    const response = await fetchImpl(`${openaiBaseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.openaiApiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        tools,
        tool_choice: "auto",
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `OpenAI Chat Completions HTTP ${response.status}: ${errorText.slice(0, 500)}`
      );
    }

    const payload = (await response.json()) as OpenAiChatResponse;
    const assistantMessage = payload.choices?.[0]?.message;
    if (!assistantMessage) {
      throw new Error("OpenAI response did not contain choices[0].message");
    }

    const toolCalls = assistantMessage.tool_calls ?? [];
    if (toolCalls.length === 0) {
      return {
        answer: extractTextContent(assistantMessage.content).trim(),
        rounds: round,
        toolCalls: executedTools,
      };
    }

    messages.push(assistantMessage);

    for (const call of toolCalls) {
      const toolName = call.function?.name ?? "";
      let toolResult: unknown;
      try {
        const rawArgs = call.function?.arguments ?? "{}";
        const parsed: unknown =
          typeof rawArgs === "string" ? JSON.parse(rawArgs || "{}") : rawArgs;
        if (!isPlainRecord(parsed)) {
          throw new Error("Tool arguments must be a JSON object");
        }
        executedTools.push(toolName);
        toolResult = await executeTool(toolName, parsed);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        toolResult = { error: msg };
      }

      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(toolResult),
      });
    }
  }

  throw new Error(
    `Exceeded max tool-call rounds (${maxRounds}) without a final assistant answer.`
  );
}

async function main(): Promise<void> {
  const dosApiKey = process.env.DOS_API_KEY?.trim() ?? "";
  const openaiApiKey = process.env.OPENAI_API_KEY?.trim() ?? "";
  const missing: string[] = [];
  if (!dosApiKey) missing.push("DOS_API_KEY");
  if (!openaiApiKey) missing.push("OPENAI_API_KEY");

  if (missing.length > 0) {
    console.error(
      `Missing required environment variable(s): ${missing.join(", ")}.\n` +
        `Set them before running this example:\n` +
        `  DOS_API_KEY="dos_sk_..." OPENAI_API_KEY="sk-..." node --experimental-strip-types examples/typescript/agent-openai.ts`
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

  const result = await runOpenAiLawAgent({
    dosApiKey,
    openaiApiKey,
    model: process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL,
    prompt: process.env.DOS_AGENT_PROMPT?.trim() || DEFAULT_PROMPT,
    maxRounds,
    ...(process.env.DOS_LAW_BASE_URL
      ? { dosLawBaseUrl: process.env.DOS_LAW_BASE_URL }
      : {}),
    ...(process.env.OPENAI_BASE_URL
      ? { openaiBaseUrl: process.env.OPENAI_BASE_URL }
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
