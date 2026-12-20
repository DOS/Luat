# Vercel AI SDK v6+ Integration (`@dos.ai/law` + `@ai-sdk/mcp`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../vi/integrations-vercel-ai-sdk.md)

Integrate **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`) with **Vercel AI SDK v6+** (`ai` + `@ai-sdk/mcp`) using `ToolLoopAgent`, `Output.object()`, `stepCountIs(6)`, `tool({ description, inputSchema, execute })`, and `toUIMessageStreamResponse()`.

---

## 1. Zero-Dependency 18-Tool Starter (`examples/typescript/integration-vercel-ai.ts`)

[`examples/typescript/integration-vercel-ai.ts`](../../examples/typescript/integration-vercel-ai.ts) wraps all **18 canonical DOS Law MCP tools** (**13 Free read-only + 5 Paid**: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`; **17 read-only + 1 write** `subscribe_changes`) via `@dos.ai/law`:

- Exports `buildVercelAiLawTools`, `bindVercelAiSdkTools`, `createVercelAiToolLoopAgent`, `createVercelAiMcpConfig`, `GROUNDED_LEGAL_ANSWER_SCHEMA`, and `validateGroundedLegalAnswer`.
- Enforces fail-closed abstention on `insufficient_evidence`, strict `VBHN` non-operative separation (`consolidated_references`), official Vietnamese host checks (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`, `https://anle.toaan.gov.vn/`), `curated:<slug>` `.docx` path validation, and explicit caller approval (`SubscribeChangesApprovalError`) before `subscribe_changes`.

Run immediately with `--offline` (zero API keys or extra packages) or live against `https://api.dos.ai/v1/law`:

```bash
# Build @dos.ai/law once locally
pnpm --dir sdks/typescript install --frozen-lockfile && pnpm --dir sdks/typescript run build

# Self-contained offline loopback demo (Node 22.7+ with zero external deps)
node --experimental-strip-types examples/typescript/integration-vercel-ai.ts --offline

# Live mode against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/integration-vercel-ai.ts
```

---

## 2. Pattern A: `ToolLoopAgent` + `Output.object()` + `stepCountIs(6)` (Recommended)

Use `createVercelAiToolLoopAgent` with Vercel AI SDK v6's `ToolLoopAgent`, `Output.object()`, `stepCountIs(6)`, `tool({ description, inputSchema, execute })`, and an AI Gateway model ID (`"google/gemini-2.5-pro"`):

```ts
import { Output, ToolLoopAgent, jsonSchema, stepCountIs, tool } from "ai";
import { DosLawClient } from "@dos.ai/law";
import {
  createVercelAiToolLoopAgent,
  validateGroundedLegalAnswer,
} from "./examples/typescript/integration-vercel-ai.js";

const lawClient = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });

// Default: 13 Free read-only tools (pass includePaid: true, readOnlyOnly: true for 17 read-only)
const { agent } = createVercelAiToolLoopAgent(
  lawClient,
  { ToolLoopAgent, Output, stepCountIs, tool, jsonSchema },
  {
    model: "google/gemini-2.5-pro",
    maxStepCount: 6,
    toolOptions: {
      includePaid: false,
      approveSubscribeChanges: false,
    },
  }
);

// Non-streaming structured legal answer validated fail-closed
const result = await agent.generate({
  prompt:
    "Ngày 31/12/2025, hóa đơn điện tử khởi tạo từ máy tính tiền áp dụng quy định nào?",
});
const check = validateGroundedLegalAnswer(result.output);
if (!check.valid) {
  throw new Error(`GroundedLegalAnswer failed closed: ${check.errors.join("; ")}`);
}
```

### Streaming Next.js Route Handler (`toUIMessageStreamResponse()`)

For chat UIs built with `useChat`, stream directly from `ToolLoopAgent` using `toUIMessageStreamResponse()`:

```ts
export async function POST(req: Request) {
  const { prompt } = (await req.json()) as { prompt: string };
  const streamResult = await agent.stream({ prompt });
  return streamResult.toUIMessageStreamResponse();
}
```

---

## 3. Pattern B: Direct Streamable HTTP MCP via `@ai-sdk/mcp` (`https://api.dos.ai/mcp/law`)

Connect `@ai-sdk/mcp` (`createMCPClient`) directly to `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`) using [`connectors/agent-frameworks/vercel-ai-sdk-mcp.json`](../../connectors/agent-frameworks/vercel-ai-sdk-mcp.json) or `createVercelAiMcpConfig`:

```bash
npm install ai @ai-sdk/mcp
```

```ts
import { createMCPClient } from "@ai-sdk/mcp";
import { generateText, stepCountIs } from "ai";
import { createVercelAiMcpConfig } from "./examples/typescript/integration-vercel-ai.js";

// Fail-closed default: excludes write tool (`subscribe_changes`) unless allowSubscribeChanges: true
const mcpConfig = createVercelAiMcpConfig({
  apiKey: process.env.DOS_API_KEY,
  includePaid: true,
  allowSubscribeChanges: false,
});

const mcpClient = await createMCPClient({ transport: mcpConfig.transport });

try {
  const rawMcpTools = await mcpClient.tools();
  const filteredTools = Object.fromEntries(
    Object.entries(rawMcpTools).filter(([name]) =>
      mcpConfig.allowedTools.includes(name as (typeof mcpConfig.allowedTools)[number])
    )
  );

  const result = await generateText({
    model: "google/gemini-2.5-pro",
    stopWhen: stepCountIs(6),
    prompt:
      "Kiểm tra hiệu lực Điều 11 Nghị định 123/2020/NĐ-CP tại ngày 2025-12-31 và xác minh trích dẫn.",
    tools: filteredTools,
  });

  console.log(result.text);
} finally {
  await mcpClient.close();
}
```

> **Human-in-the-Loop Approval:** When exposing `subscribe_changes` over remote MCP, attach `needsApproval: true` to that tool entry or keep `allowSubscribeChanges: false` so only the 17 read-only tools execute automatically. Tenant identity is strictly server-bound from `DOS_API_KEY`.

---

## 4. Canonical 18-Tool Split & Safety Invariants

- **13 Free read-only (`includePaid: false`):** `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`.
- **+4 Paid read-only (`includePaid: true, readOnlyOnly: true` → 17 read-only):** `check_obligations`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`.
- **+1 Paid write (`includePaid: true, readOnlyOnly: false` → 18 Full):** `subscribe_changes` (always gated behind explicit human approval).

---

## Related Resources

- [AI Agent & Framework Integration Guides](./README.md)
- [Agent Frameworks MCP Config Pack (`connectors/agent-frameworks/README.md`)](../../connectors/agent-frameworks/README.md)
- [Vercel AI SDK v6 Runnable Starter (`examples/typescript/integration-vercel-ai.ts`)](../../examples/typescript/integration-vercel-ai.ts)
- [Anti-Hallucination Citation Prompt Patterns](./citation-prompt-patterns.md)
- [Hướng dẫn Vercel AI SDK v6+ (Tiếng Việt)](../vi/integrations-vercel-ai-sdk.md)
