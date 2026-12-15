import { realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DosLawClient,
  createLawToolExecutor,
  createLawToolMap,
  toOpenAiTools,
  type LawToolEntry,
  type LawToolFilterOptions,
} from "../../sdks/typescript/dist/index.js";

const DEFAULT_DOS_LAW_BASE_URL = "https://api.dos.ai/v1/law";
const OFFLINE_DEMO_API_KEY = "dos_sk_offline_demo";

export const VERCEL_AI_SYSTEM_PROMPT = [
  "Bạn là trợ lý tra cứu pháp luật Việt Nam (Knowledge Mode) kết nối với nền tảng DOS/Luat (api.dos.ai/v1/law).",
  "1. Luôn gọi search_laws, check_effectiveness và verify_citation trước khi kết luận.",
  "2. Mọi trích dẫn phải nêu rõ doc_number, node_uri, version_id, effectiveness_at_date và official_url.",
  '3. Nếu confidence là "insufficient_evidence", hãy từ chối rõ ràng và không suy đoán.',
].join("\n");

/**
 * Minimal structural adapter matching Vercel AI SDK's `tool` and `jsonSchema` helpers.
 *
 * In an application with `ai` installed:
 * ```ts
 * import { generateText, jsonSchema, stepCountIs, tool } from "ai";
 *
 * const tools = bindVercelAiSdkTools(lawClient, { tool, jsonSchema }, { includePaid: false });
 * const result = await generateText({
 *   model: "google/gemini-2.5-pro",
 *   stopWhen: stepCountIs(6),
 *   system: VERCEL_AI_SYSTEM_PROMPT,
 *   prompt: "Ngày 31/12/2025, hóa đơn điện tử từ máy tính tiền áp dụng quy định nào?",
 *   tools,
 * });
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

export interface VercelAiLawToolbox {
  tools: Record<string, LawToolEntry>;
  executeTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  openAiCompatibleCount: number;
}

export interface VercelAiWorkflowResult {
  mode: "offline" | "live";
  toolNames: string[];
  searchConfidence: string;
  topCitation: string | null;
  effectivenessStatus: string | null;
  citationVerdict: string | null;
  paidToolBlockedWhenFreeOnly: boolean;
}

/**
 * Builds Vercel AI SDK-compatible `{ description, inputSchema, execute }` tool entries
 * alongside a guarded `createLawToolExecutor` dispatcher.
 */
export function buildVercelAiLawTools(
  client: DosLawClient,
  options: LawToolFilterOptions = { includePaid: false }
): VercelAiLawToolbox {
  const rawMap = createLawToolMap(client, options);
  const executeTool = createLawToolExecutor(client, options);

  const tools: Record<string, LawToolEntry> = {};
  for (const [name, entry] of Object.entries(rawMap)) {
    tools[name] = {
      description: entry.description,
      inputSchema: entry.inputSchema,
      execute: (args) => executeTool(name, args),
    };
  }

  return {
    tools,
    executeTool,
    openAiCompatibleCount: toOpenAiTools(options).length,
  };
}

/**
 * Converts `@dos.ai/law` tool entries directly into Vercel AI SDK `tool(...)` instances.
 */
export function bindVercelAiSdkTools<TTool, TSchema>(
  client: DosLawClient,
  adapter: VercelAiSdkAdapter<TTool, TSchema>,
  options: LawToolFilterOptions = { includePaid: false }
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
 * Runs a grounded 3-step legal verification workflow through the Vercel AI tool map
 * and `createLawToolExecutor` (`search_laws` -> `check_effectiveness` -> `verify_citation`).
 */
export async function runVercelAiLawWorkflow(
  client: DosLawClient,
  options: {
    mode: "offline" | "live";
    includePaid?: boolean;
    query?: string;
    asOfDate?: string;
  }
): Promise<VercelAiWorkflowResult> {
  const includePaid = options.includePaid ?? false;
  const query = options.query ?? "hóa đơn điện tử khởi tạo từ máy tính tiền";
  const asOfDate = options.asOfDate ?? "2025-12-31";

  const toolbox = buildVercelAiLawTools(client, { includePaid });
  const toolNames = Object.keys(toolbox.tools);

  // Verify the tool map satisfies Vercel AI SDK's { description, inputSchema, execute } contract
  for (const [name, entry] of Object.entries(toolbox.tools)) {
    if (
      typeof entry.description !== "string" ||
      !entry.inputSchema ||
      typeof entry.execute !== "function"
    ) {
      throw new Error(`Tool ${name} does not expose { description, inputSchema, execute }`);
    }
  }

  // Also show bindVercelAiSdkTools with an identity adapter matching Vercel AI's `tool({ description, inputSchema: jsonSchema(...), execute })`
  const boundTools = bindVercelAiSdkTools(
    client,
    {
      jsonSchema: (schema) => ({ jsonSchema: schema }),
      tool: (def) => def,
    },
    { includePaid }
  );
  if (Object.keys(boundTools).length !== toolbox.openAiCompatibleCount) {
    throw new Error("Bound Vercel AI tool count does not match tool definitions");
  }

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
      official_url?: string;
    }>;
  };

  const confidence = searchResult.confidence ?? "insufficient_evidence";
  const topEvidence = searchResult.evidence?.[0];
  let effectivenessStatus: string | null = null;
  let citationVerdict: string | null = null;

  if (confidence !== "insufficient_evidence" && topEvidence?.node_uri) {
    // Step 2: Check deterministic point-in-time effectiveness via Vercel AI tool entry
    const effResult = (await toolbox.tools.check_effectiveness.execute({
      doc_uri_or_node_uri: topEvidence.node_uri,
      as_of_date: asOfDate,
    })) as { effectiveness_status?: string };
    effectivenessStatus = effResult.effectiveness_status ?? null;

    // Step 3: Anti-hallucination citation verification via `createLawToolExecutor`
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

  // Confirm policy isolation: when `includePaid` is false, paid tools are rejected fail-closed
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
 * Starts a self-contained loopback mock HTTP server and runs the Vercel AI tool workflow
 * with zero external packages or live API keys.
 */
export async function runVercelAiOfflineDemo(): Promise<VercelAiWorkflowResult> {
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${OFFLINE_DEMO_API_KEY}`) {
      sendJson(res, 401, { error: { code: "UNAUTHORIZED", message: "Bad demo token" } });
      return;
    }

    if (req.method === "POST" && req.url === "/search") {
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
            excerpt: "Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu với cơ quan thuế.",
            related_modifications: [],
          },
        ],
        wiki_context: [],
        warnings: [],
      });
      return;
    }

    if (req.method === "POST" && req.url === "/effectiveness") {
      await readJsonBody(req);
      sendJson(res, 200, {
        doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-11",
        as_of_date: "2025-12-31",
        effectiveness_status: "effective",
        valid_range: ["2022-07-01", null],
      });
      return;
    }

    if (req.method === "POST" && req.url === "/citations/verify") {
      await readJsonBody(req);
      sendJson(res, 200, {
        citation_exists: true,
        effective_on_date: true,
        verdict: "supported",
        official_url: "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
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
    return await runVercelAiLawWorkflow(client, { mode: "offline" });
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
  }
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const offline = args.has("--offline") || process.env.DOS_OFFLINE === "1";

  let result: VercelAiWorkflowResult;
  if (offline) {
    result = await runVercelAiOfflineDemo();
  } else {
    const apiKey = process.env.DOS_API_KEY?.trim() ?? "";
    if (!apiKey) {
      console.error(
        "Missing required environment variable: DOS_API_KEY.\n" +
          "Run against https://api.dos.ai/v1/law:\n" +
          '  DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/integration-vercel-ai.ts\n' +
          "Or run the self-contained offline loopback demo (no API key needed):\n" +
          "  node --experimental-strip-types examples/typescript/integration-vercel-ai.ts --offline"
      );
      process.exitCode = 1;
      return;
    }

    const client = new DosLawClient({
      apiKey,
      baseUrl: process.env.DOS_LAW_BASE_URL?.trim() || DEFAULT_DOS_LAW_BASE_URL,
    });
    result = await runVercelAiLawWorkflow(client, { mode: "live" });
  }

  console.log(`Mode: ${result.mode}`);
  console.log(`Vercel AI Tools (${result.toolNames.length}): ${result.toolNames.join(", ")}`);
  console.log(`Search confidence: ${result.searchConfidence}`);
  console.log(`Top citation: ${result.topCitation ?? "none"}`);
  console.log(`Effectiveness: ${result.effectivenessStatus ?? "n/a"}`);
  console.log(`Citation verdict: ${result.citationVerdict ?? "n/a"}`);
  console.log(`Paid tools blocked in Free mode: ${result.paidToolBlockedWhenFreeOnly}`);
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
