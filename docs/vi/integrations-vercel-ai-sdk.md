# Hướng dẫn tích hợp Vercel AI SDK v6+ (`@dos.ai/law` & `@ai-sdk/mcp`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../integrations/vercel-ai-sdk.md)

Tích hợp **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`) vào **Vercel AI SDK v6+** (`ai` + `@ai-sdk/mcp`) bằng `ToolLoopAgent`, `Output.object()`, `stepCountIs(6)`, `tool({ description, inputSchema, execute })` và `toUIMessageStreamResponse()`.

---

## 1. Starter Vercel AI SDK v6+ 20 công cụ không phụ thuộc ngoài (`examples/typescript/integration-vercel-ai.ts`)

[`examples/typescript/integration-vercel-ai.ts`](../../examples/typescript/integration-vercel-ai.ts) bọc đầy đủ **20 công cụ MCP chuẩn của DOS Law** (**15 công cụ Free chỉ đọc + 5 công cụ Paid**: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`; tổng **17 chỉ đọc + 1 ghi** `subscribe_changes`) qua `@dos.ai/law`:

- Cung cấp `buildVercelAiLawTools`, `bindVercelAiSdkTools`, `createVercelAiToolLoopAgent`, `createVercelAiMcpConfig`, `GROUNDED_LEGAL_ANSWER_SCHEMA` và `validateGroundedLegalAnswer`.
- Áp dụng từ chối an toàn (*fail-closed abstention*) khi `insufficient_evidence`, tách Văn bản hợp nhất (`VBHN`) vào `consolidated_references`, kiểm tra miền chính thức (`*.gov.vn`, `vbpl.vn`, `quochoi.vn`, `https://anle.toaan.gov.vn/`), kiểm tra `curated:<slug>` + đường dẫn `.docx`, và khóa `subscribe_changes` bằng phê duyệt tường minh (`SubscribeChangesApprovalError`).

Chạy thử ngay với `--offline` (không cần API key hay cài gói `ai`) hoặc chạy trực tiếp với `https://api.dos.ai/v1/law`:

```bash
# Build @dos.ai/law cục bộ một lần
pnpm --dir sdks/typescript install --frozen-lockfile && pnpm --dir sdks/typescript run build

# Chạy chế độ --offline (Node 22.7+, tự bật loopback mock server cục bộ)
node --experimental-strip-types examples/typescript/integration-vercel-ai.ts --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/integration-vercel-ai.ts
```

---

## 2. Cách A: `ToolLoopAgent` + `Output.object()` + `stepCountIs(6)` (Khuyến nghị)

Sử dụng `createVercelAiToolLoopAgent` cùng `ToolLoopAgent`, `Output.object()`, `stepCountIs(6)`, `tool({ description, inputSchema, execute })` của Vercel AI SDK v6 và mã mô hình AI Gateway (`"google/gemini-2.5-pro"`):

```ts
import { Output, ToolLoopAgent, jsonSchema, stepCountIs, tool } from "ai";
import { DosLawClient } from "@dos.ai/law";
import {
  createVercelAiToolLoopAgent,
  validateGroundedLegalAnswer,
} from "./examples/typescript/integration-vercel-ai.js";

const lawClient = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });

// Mặc định: 15 công cụ Free chỉ đọc (truyền includePaid: true, readOnlyOnly: true cho 19 công cụ chỉ đọc)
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

// Trả lời pháp lý có cấu trúc và hậu kiểm fail-closed
const result = await agent.generate({
  prompt:
    "Ngày 31/12/2025, hóa đơn điện tử khởi tạo từ máy tính tiền áp dụng quy định nào?",
});
const check = validateGroundedLegalAnswer(result.output);
if (!check.valid) {
  throw new Error(`GroundedLegalAnswer không đạt kiểm chứng fail-closed: ${check.errors.join("; ")}`);
}
```

### Streaming trên Next.js Route Handler (`toUIMessageStreamResponse()`)

Với giao diện chat dùng `useChat`, trả luồng trực tiếp từ `ToolLoopAgent` bằng `toUIMessageStreamResponse()`:

```ts
export async function POST(req: Request) {
  const { prompt } = (await req.json()) as { prompt: string };
  const streamResult = await agent.stream({ prompt });
  return streamResult.toUIMessageStreamResponse();
}
```

---

## 3. Cách B: Kết nối Streamable HTTP MCP trực tiếp qua `@ai-sdk/mcp` (`https://api.dos.ai/mcp/law`)

Kết nối `@ai-sdk/mcp` (`createMCPClient`) thẳng tới `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`) bằng [`connectors/agent-frameworks/vercel-ai-sdk-mcp.json`](../../connectors/agent-frameworks/vercel-ai-sdk-mcp.json) hoặc `createVercelAiMcpConfig`:

```bash
npm install ai @ai-sdk/mcp
```

```ts
import { createMCPClient } from "@ai-sdk/mcp";
import { generateText, stepCountIs } from "ai";
import { createVercelAiMcpConfig } from "./examples/typescript/integration-vercel-ai.js";

// Mặc định fail-closed: loại bỏ công cụ ghi `subscribe_changes` trừ khi allowSubscribeChanges: true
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

> **Phê duyệt Con người (Human-in-the-Loop):** Khi bật `subscribe_changes` qua MCP từ xa, hãy gắn `needsApproval: true` cho công cụ đó hoặc giữ `allowSubscribeChanges: false` để chỉ 19 công cụ chỉ đọc được phép chạy tự động. Phạm vi thuê bao được gắn chặt ở phía server từ `DOS_API_KEY`.

---

## 4. Phân tách 18 Công cụ Chuẩn & Quy tắc An toàn

- **15 công cụ Free chỉ đọc (`includePaid: false`):** `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`.
- **+4 công cụ Paid chỉ đọc (`includePaid: true, readOnlyOnly: true` → 17 chỉ đọc):** `check_obligations`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`.
- **+1 công cụ Paid ghi (`includePaid: true, readOnlyOnly: false` → 18 đầy đủ):** `subscribe_changes` (luôn yêu cầu phê duyệt tường minh từ con người).

---

## Tài liệu liên quan

- [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./integrations.md)
- [Vercel AI SDK v6+ Guide (English)](../integrations/vercel-ai-sdk.md)
- [Bộ cấu hình MCP cho AI Agent Frameworks (`connectors/agent-frameworks/README.vi.md`)](../../connectors/agent-frameworks/README.vi.md)
- [Starter Vercel AI SDK v6 chạy được (`examples/typescript/integration-vercel-ai.ts`)](../../examples/typescript/integration-vercel-ai.ts)
- [Mẫu prompt chống bịa đặt trích dẫn](../integrations/citation-prompt-patterns.md)
