import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DosLawClient,
  createLawToolExecutor,
  toGeminiTools,
} from "../../sdks/typescript/dist/index.js";

const DEFAULT_MODEL = "gemini-2.5-flash";
const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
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

export interface GeminiAgentOptions {
  dosApiKey: string;
  geminiApiKey: string;
  model?: string;
  prompt?: string;
  systemPrompt?: string;
  maxRounds?: number;
  includePaid?: boolean;
  dosLawBaseUrl?: string;
  geminiBaseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof globalThis.fetch;
}

export interface AgentRunResult {
  answer: string;
  rounds: number;
  toolCalls: string[];
}

interface GeminiFunctionCall {
  name: string;
  args?: Record<string, unknown>;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: GeminiFunctionCall;
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
  };
  [key: string]: unknown;
}

interface GeminiContent {
  role?: string;
  parts: GeminiPart[];
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: GeminiContent;
  }>;
  promptFeedback?: unknown;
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
 * Runs a plain-fetch Google Gemini `generateContent` REST tool-calling loop backed by `@dos.ai/law`.
 */
export async function runGeminiLawAgent(
  options: GeminiAgentOptions
): Promise<AgentRunResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const rawModel = options.model ?? DEFAULT_MODEL;
  const model = rawModel.replace(/^models\//, "");
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const includePaid = options.includePaid ?? false;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const geminiBaseUrl = (
    options.geminiBaseUrl ?? DEFAULT_GEMINI_BASE_URL
  ).replace(/\/+$/, "");

  const lawClient = new DosLawClient({
    apiKey: options.dosApiKey,
    baseUrl: options.dosLawBaseUrl ?? DEFAULT_DOS_LAW_BASE_URL,
    fetch: fetchImpl,
  });
  const tools = toGeminiTools({ includePaid });
  const executeTool = createLawToolExecutor(lawClient, { includePaid });

  const contents: GeminiContent[] = [
    { role: "user", parts: [{ text: options.prompt ?? DEFAULT_PROMPT }] },
  ];
  const executedTools: string[] = [];

  for (let round = 1; round <= maxRounds; round++) {
    const endpoint = `${geminiBaseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "x-goog-api-key": options.geminiApiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: options.systemPrompt ?? SYSTEM_PROMPT }],
        },
        contents,
        tools,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Gemini generateContent HTTP ${response.status}: ${errorText.slice(0, 500)}`
      );
    }

    const payload = (await response.json()) as GeminiGenerateContentResponse;
    const modelContent = payload.candidates?.[0]?.content;
    if (!modelContent || !Array.isArray(modelContent.parts)) {
      throw new Error(
        "Gemini response did not contain candidates[0].content.parts"
      );
    }

    const fnCallParts = modelContent.parts.filter(
      (part): part is GeminiPart & { functionCall: GeminiFunctionCall } =>
        Boolean(part) && isPlainRecord(part.functionCall)
    );

    if (fnCallParts.length === 0) {
      const answer = modelContent.parts
        .filter(
          (part) =>
            part &&
            typeof part.text === "string" &&
            part.thought !== true
        )
        .map((part) => part.text as string)
        .join("\n")
        .trim();

      return {
        answer,
        rounds: round,
        toolCalls: executedTools,
      };
    }

    contents.push({
      role: modelContent.role ?? "model",
      parts: modelContent.parts,
    });

    const responseParts: GeminiPart[] = [];
    for (const part of fnCallParts) {
      const { name, args } = part.functionCall;
      let responseObj: Record<string, unknown>;
      try {
        const parsedArgs = args ?? {};
        if (!isPlainRecord(parsedArgs)) {
          throw new Error("Gemini functionCall.args must be an object");
        }
        executedTools.push(name);
        const result = await executeTool(name, parsedArgs);
        responseObj = isPlainRecord(result) ? result : { result };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        responseObj = { error: msg };
      }

      responseParts.push({
        functionResponse: {
          name,
          response: responseObj,
        },
      });
    }

    contents.push({ role: "user", parts: responseParts });
  }

  throw new Error(
    `Exceeded max tool-call rounds (${maxRounds}) without a final assistant answer.`
  );
}

async function main(): Promise<void> {
  const dosApiKey = process.env.DOS_API_KEY?.trim() ?? "";
  const geminiApiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
  const missing: string[] = [];
  if (!dosApiKey) missing.push("DOS_API_KEY");
  if (!geminiApiKey) missing.push("GEMINI_API_KEY");

  if (missing.length > 0) {
    console.error(
      `Missing required environment variable(s): ${missing.join(", ")}.\n` +
        `Set them before running this example:\n` +
        `  DOS_API_KEY="dos_sk_..." GEMINI_API_KEY="AIza..." node --experimental-strip-types examples/typescript/agent-gemini.ts`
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

  const result = await runGeminiLawAgent({
    dosApiKey,
    geminiApiKey,
    model: process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL,
    prompt: process.env.DOS_AGENT_PROMPT?.trim() || DEFAULT_PROMPT,
    maxRounds,
    ...(process.env.DOS_LAW_BASE_URL
      ? { dosLawBaseUrl: process.env.DOS_LAW_BASE_URL }
      : {}),
    ...(process.env.GEMINI_BASE_URL
      ? { geminiBaseUrl: process.env.GEMINI_BASE_URL }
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
