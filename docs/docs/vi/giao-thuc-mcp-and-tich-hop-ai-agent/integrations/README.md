# Tích hợp AI Framework & Agent

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../../../../integrations/)

Kết nối trực tiếp [**Luat.app API & MCP**](https://luat.app/api-mcp) qua gateway thống nhất **`api.dos.ai`** (**1 tên miền gốc `api.dos.ai` + 1 API key `dos_sk_...`** trên toàn hệ sinh thái DOS, thay thế tên miền cũ `law.dos.ai`) vào các AI framework phổ biến (**Vercel AI SDK**, **LangChain / LangGraph**, **OpenAI Agents SDK**, **CrewAI**, **LlamaIndex**, **Google ADK**, **PydanticAI**, **Claude Agent SDK**) hoặc các vòng lặp agent không phụ thuộc ngoài để tra cứu pháp luật Việt Nam có kiểm chứng hiệu lực theo thời điểm (_point-in-time_) và chống bịa đặt trích dẫn.

***

## 1. Chọn cách tích hợp: Streamable HTTP MCP hay SDK Tool Adapters

| Bề mặt tích hợp                                                          | Phù hợp cho                                                                                                                                                                                         | Giao thức & Xác thực                                                                                                                                                               |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Streamable HTTP MCP** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`) | 13 IDE/Desktop/CLI agent cục bộ (Claude, Cursor, Windsurf, Zed, Cline, JetBrains AI, Cherry Studio, Antigravity, Gemini CLI, Codex CLI, VS Code, DOSClaw), `@ai-sdk/mcp`, `MCPServerStreamableHttp` | JSON-RPC 2.0 qua Streamable HTTP + `Authorization: Bearer dos_sk_...`                                                                                                              |
| **SDK Tool Adapters** (`@dos.ai/law` TS / `dos-law` Python)              | Kiểm soát chặt schema, lọc công cụ Free/Paid, tích hợp pipeline/backend hoặc kiểm tra offline                                                                                                       | REST v1 (`https://api.dos.ai/v1/law/*`) + `createLawToolMap`, `createLawToolExecutor`, `get_law_tool_definitions`, `to_openai_tools`, `execute_law_tool`, `async_execute_law_tool` |

> **Bảo mật thuê bao (`tenant_org_id`):** Quyền sở hữu tổ chức luôn được gắn phía server từ `DOS_API_KEY` / `DOS.Me` token. Các adapter công cụ của `@dos.ai/law` và `dos-law` tự động loại bỏ `tenant_org_id` nếu model cố truyền vào `subscribe_changes`.

***

## 2. Nguyên tắc an toàn 2 chế độ (`knowledge` vs `execution`)

Luôn cấu hình `system prompt` và bộ lọc công cụ (`includePaid` / `include_paid`) theo mục đích của agent:

* **Knowledge Agent (Hỏi đáp, nghiên cứu pháp lý):**
  * Dùng bộ 9 công cụ miễn phí chỉ đọc (`includePaid: false` / `include_paid=False`).
  * Luôn đi theo chuỗi: `search_laws` → `check_effectiveness` → `verify_citation`.
  * Mọi trích dẫn cần nêu rõ `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date` và `official_url`.
  * Nếu `confidence == "insufficient_evidence"`, bắt buộc từ chối rõ ràng và không suy đoán.
* **Execution Agent (Tính thuế, hạn kê khai, tác vụ tuân thủ):**
  * Dùng `check_obligations` (công cụ gói Paid) và chỉ tin cậy quy tắc có `status: "human_approved"` gắn với `source_version_ids` chuẩn Gold.
  * Phải **fail-closed** và chuyển chuyên gia rà soát khi thiếu bằng chứng hoặc chỉ có dữ liệu Silver.

Xem thêm mẫu prompt tiếng Việt/tiếng Anh sẵn dùng tại [`../integrations/citation-prompt-patterns.md`](../../../../integrations/citation-prompt-patterns.md).

***

## 3. Vercel AI SDK (TypeScript — `@dos.ai/law`)

`@dos.ai/law` cung cấp sẵn `createLawToolMap(client, options)` và `createLawToolExecutor(client, options)` đồng bộ 1:1 với 16 công cụ chuẩn của `api.dos.ai`. Mỗi phần tử trong `createLawToolMap` đã khớp sẵn cấu trúc `{ description, inputSchema, execute }` để gắn thẳng vào hàm `tool()` và `jsonSchema()` của Vercel AI SDK (`ai`):

```ts
import { generateText, jsonSchema, stepCountIs, tool } from "ai";
import { DosLawClient, createLawToolMap } from "@dos.ai/law";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const rawTools = createLawToolMap(law, { includePaid: false }); // 9 công cụ Free chỉ đọc

const lawTools = Object.fromEntries(
  Object.entries(rawTools).map(([name, def]) => [
    name,
    tool({
      description: def.description,
      inputSchema: jsonSchema(def.inputSchema),
      execute: def.execute,
    }),
  ])
);

const result = await generateText({
  model: "google/gemini-2.5-pro",
  stopWhen: stepCountIs(6),
  system:
    "Luôn dùng search_laws, check_effectiveness và verify_citation. Nếu confidence là insufficient_evidence, hãy từ chối rõ ràng.",
  prompt:
    "Ngày 31/12/2025, hóa đơn điện tử khởi tạo từ máy tính tiền theo Nghị định 123/2020/NĐ-CP áp dụng thế nào?",
  tools: lawTools,
});
```

### Chạy mẫu tích hợp Vercel AI SDK (`examples/typescript/integration-vercel-ai.ts`)

Template [`examples/typescript/integration-vercel-ai.ts`](../../../../../examples/typescript/integration-vercel-ai.ts) minh họa `buildVercelAiLawTools`, `bindVercelAiSdkTools` và chính sách chặn công cụ Paid khi `includePaid: false`, hỗ trợ kiểm thử ngay không cần cài gói `ai` hay khóa thật:

```bash
# Build @dos.ai/law cục bộ một lần
pnpm --dir sdks/typescript install --frozen-lockfile && pnpm --dir sdks/typescript run build

# Chạy chế độ --offline (tự bật mock server loopback cục bộ, không cần API key)
node --experimental-strip-types examples/typescript/integration-vercel-ai.ts --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/integration-vercel-ai.ts
```

Xem thêm chi tiết về `@ai-sdk/mcp` tại [`../integrations/vercel-ai-sdk.md`](../../../../integrations/vercel-ai-sdk.md).

***

## 4. LangChain / LangGraph (Python — `dos-law`)

`dos-law` cung cấp `get_law_tool_definitions(include_paid=False)` và `execute_law_tool(client, name, arguments, include_paid=False)` để bọc thành các `StructuredTool` trong LangChain hoặc node hậu kiểm `verify_citations_guard` trong LangGraph:

```python
import json, os
from langchain_core.tools import StructuredTool
from dos_law import DosLawClient, execute_law_tool, get_law_tool_definitions

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])

langchain_tools = [
    StructuredTool.from_function(
        func=lambda _name=defn["name"], **kwargs: json.dumps(
            execute_law_tool(client, _name, kwargs, include_paid=False),
            ensure_ascii=False,
        ),
        name=defn["name"],
        description=defn["description"],
        args_schema=defn["input_schema"],
    )
    for defn in get_law_tool_definitions(include_paid=False)
]
```

### Chạy mẫu tích hợp LangChain (`examples/python/integration_langchain.py`)

Template [`examples/python/integration_langchain.py`](../../../../../examples/python/integration_langchain.py) tự động dùng `langchain_core.tools.StructuredTool` nếu bạn đã cài `langchain-core`, hoặc chạy hoàn toàn độc lập với `LangChainLawTool` tương thích chuẩn `.invoke(...)` cùng bước hậu kiểm `verify_citations_guard`:

```bash
# Chạy chế độ --offline (tự bật mock server loopback cục bộ, không cần thư viện ngoài hay API key)
PYTHONPATH=sdks/python/src python3 examples/python/integration_langchain.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_langchain.py
```

Xem thêm hướng dẫn LangGraph verification edge tại [`../integrations/langchain.md`](../../../../integrations/langchain.md).

***

## 5. OpenAI Agents SDK (Python — `dos-law` `AsyncDosLawClient`)

Với **OpenAI Agents SDK** (`openai-agents`), bạn có 2 lựa chọn tùy kiến trúc:

1. **Function Tools bất đồng bộ (`AsyncDosLawClient` + `to_openai_tools` + `async_execute_law_tool`):** Tiện lọc quyền công cụ (`include_paid=False`, `read_only_only=True`) và xử lý lỗi ngay trong code Python:

```python
import json, os
from agents import Agent, FunctionTool, Runner
from dos_law import AsyncDosLawClient, async_execute_law_tool, to_openai_tools

async def run_legal_agent() -> None:
    async with AsyncDosLawClient(api_key=os.environ["DOS_API_KEY"]) as client:
        tools = []
        for entry in to_openai_tools(include_paid=False):
            fn = entry["function"]
            tool_name = fn["name"]

            async def _on_invoke(_ctx, input_json: str, _name: str = tool_name) -> str:
                args = json.loads(input_json or "{}")
                res = await async_execute_law_tool(client, _name, args, include_paid=False)
                return json.dumps(res, ensure_ascii=False)

            tools.append(
                FunctionTool(
                    name=tool_name,
                    description=fn["description"],
                    params_json_schema=fn["parameters"],
                    on_invoke_tool=_on_invoke,
                )
            )

        agent = Agent(
            name="Vietnamese Legal Researcher",
            instructions="Luôn gọi search_laws, check_effectiveness và verify_citation.",
            tools=tools,
        )
        result = await Runner.run(agent, "Kiểm tra Nghị định 123/2020/NĐ-CP ngày 2025-12-31.")
        print(result.final_output)
```

2. **Streamable HTTP MCP trực tiếp (`MCPServerStreamableHttp`):** Trỏ thẳng tới `https://api.dos.ai/mcp/law` với header `MCP-Protocol-Version: 2025-03-26` (xem [`../integrations/openai-agents.md`](../../../../integrations/openai-agents.md)).

### Chạy mẫu tích hợp OpenAI Agents (`examples/python/integration_openai_agents.py`)

Template [`examples/python/integration_openai_agents.py`](../../../../../examples/python/integration_openai_agents.py) dùng `AsyncDosLawClient` và `async_execute_law_tool` (chạy đồng thời `check_effectiveness` và `verify_citation` qua `asyncio.gather`), tự động nâng cấp lên `agents.FunctionTool` nếu có cài `openai-agents`:

```bash
# Chạy chế độ --offline (không cần cài openai-agents hay API key)
PYTHONPATH=sdks/python/src python3 examples/python/integration_openai_agents.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_openai_agents.py
```

***

## 6. CrewAI (Python — `dos-law`)

Template [`examples/python/integration_crewai.py`](../../../../../examples/python/integration_crewai.py) bọc `dos_law.get_law_tool_definitions` và `dos_law.execute_law_tool` thành `CrewAiLawTool` (tự nâng cấp lên `crewai.tools.BaseTool` khi cài `crewai`), triển khai mô hình 2 vai trò (`Knowledge Researcher` + `Citation Verifier`) kèm `verify_citations_guard`:

```bash
# Chạy chế độ --offline (không cần cài crewai hay API key)
PYTHONPATH=sdks/python/src python3 examples/python/integration_crewai.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_crewai.py
```

Xem hướng dẫn đầy đủ tại [`integrations-crewai.md`](integrations-crewai.md) ([English](../../../../integrations/crewai.md)).

***

## 7. LlamaIndex (Python — `dos-law` `AsyncDosLawClient`)

Template [`examples/python/integration_llamaindex.py`](../../../../../examples/python/integration_llamaindex.py) kết nối `AsyncDosLawClient` và `async_execute_law_tool` thành `LlamaIndexLawTool` bất đồng bộ (tự nâng cấp lên `llama_index.core.tools.FunctionTool` khi cài `llama-index-core`), thực thi hỏi đáp theo `as_of_date` và kiểm chứng trích dẫn song song qua `asyncio.gather`:

```bash
# Chạy chế độ --offline (không cần cài llama-index-core hay API key)
PYTHONPATH=sdks/python/src python3 examples/python/integration_llamaindex.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_llamaindex.py
```

Xem hướng dẫn đầy đủ tại [`integrations-llamaindex.md`](integrations-llamaindex.md) ([English](../../../../integrations/llamaindex.md)).

***

## 8. Google ADK (Python — `dos-law`)

Template [`examples/python/integration_google_adk.py`](../../../../../examples/python/integration_google_adk.py) chuyển đổi `dos_law.get_law_tool_definitions` và `dos_law.execute_law_tool` thành `GoogleAdkLawTool` / `GoogleAdkLawToolset` (tự nâng cấp lên `google.adk.tools.FunctionTool` khi cài `google-adk`), triển khai pipeline 2 agent (`knowledge_researcher` -> `citation_verifier`) kèm `verify_citations_guard`:

```bash
# Chạy chế độ --offline (không cần cài google-adk hay API key)
PYTHONPATH=sdks/python/src python3 examples/python/integration_google_adk.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_google_adk.py
```

Xem hướng dẫn đầy đủ tại [`integrations-google-adk.md`](integrations-google-adk.md) ([English](../../../../integrations/google-adk.md)).

***

## 9. PydanticAI (Python — `dos-law` `AsyncDosLawClient`)

Template [`examples/python/integration_pydantic_ai.py`](../../../../../examples/python/integration_pydantic_ai.py) kết nối `AsyncDosLawClient` và `async_execute_law_tool` thành `PydanticAiLawTool` / `PydanticAiLawToolset` với `RunContext[DosLawDeps]`, đầu ra cấu trúc `StructuredLegalAnswer` và hậu kiểm fail-closed `async_verify_citations_guard` (tự nâng cấp lên `pydantic_ai.Tool` khi cài `pydantic-ai`):

```bash
# Chạy chế độ --offline (không cần cài pydantic-ai hay API key)
PYTHONPATH=sdks/python/src python3 examples/python/integration_pydantic_ai.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_pydantic_ai.py
```

Xem hướng dẫn đầy đủ tại [`integrations-pydantic-ai.md`](integrations-pydantic-ai.md) ([English](../../../../integrations/pydantic-ai.md)).

***

## 10. Claude Agent SDK (TypeScript — `@dos.ai/law`)

Template [`examples/typescript/integration-claude-agent.ts`](../../../../../examples/typescript/integration-claude-agent.ts) cung cấp cấu hình Streamable HTTP MCP (`createClaudeSdkQueryOptions` / `createClaudeAgentMcpConfig`) cùng `toAnthropicTools`, `createLawToolExecutor` và cặp hook `PreToolUse` (`createModePreToolUseHook`) / `PostToolUse` (`createVerifyCitationPostHook`, `assertTurnHasVerifiedCitations`) tách biệt nghiêm ngặt chế độ `knowledge` và `execution`:

```bash
# Build @dos.ai/law cục bộ một lần và chạy chế độ --offline (không cần API key hay gói ngoài)
pnpm --dir sdks/typescript install --frozen-lockfile && pnpm --dir sdks/typescript run build
node --experimental-strip-types examples/typescript/integration-claude-agent.ts --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/integration-claude-agent.ts
```

Xem hướng dẫn đầy đủ tại [`integrations-claude-agent-sdk.md`](integrations-claude-agent-sdk.md) ([English](../../../../integrations/claude-agent-sdk.md)).

***

## 11. Vòng lặp Agent thuần không phụ thuộc ngoài (`fetch` / `urllib`)

Nếu bạn muốn gọi trực tiếp OpenAI, Anthropic Claude hoặc Google Gemini mà không cài bất kỳ AI framework nào, hãy xem 6 mẫu chạy sẵn trong [`../../examples/README.md`](../../../../../examples/):

| Nhà cung cấp                               | TypeScript (`fetch`)                                                                        | Python (`urllib`)                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **OpenAI** (Chat Completions)              | [`examples/typescript/agent-openai.ts`](../../../../../examples/typescript/agent-openai.ts) | [`examples/python/agent_openai.py`](../../../../../examples/python/agent_openai.py) |
| **Anthropic** (Claude Messages)            | [`examples/typescript/agent-claude.ts`](../../../../../examples/typescript/agent-claude.ts) | [`examples/python/agent_claude.py`](../../../../../examples/python/agent_claude.py) |
| **Google Gemini** (`generateContent` REST) | [`examples/typescript/agent-gemini.ts`](../../../../../examples/typescript/agent-gemini.ts) | [`examples/python/agent_gemini.py`](../../../../../examples/python/agent_gemini.py) |

***

## Tài liệu liên quan

* [Trung tâm Tài liệu Tiếng Việt (`docs/vi/README.md`)](../../)
* [AI Agent & Framework Integration Guides (English)](../../../../integrations/)
* [Hướng dẫn bắt đầu nhanh (Tiếng Việt)](../../bat-dau-cho-lap-trinh-vien/quickstart.md)
* [Xác thực & Bảo mật Webhook (Tiếng Việt)](../../bat-dau-cho-lap-trinh-vien/authentication.md)
* [Tài liệu tham chiếu 16 công cụ MCP (`MCP 2025-03-26`, Tiếng Việt)](../mcp-tools.md)
* [Đặc tả Canonical URI (Tiếng Việt)](../../dac-ta-ky-thuat-and-van-hanh-production/canonical-uri.md)
* [Đặc tả EvidencePack, Lỗi chuẩn & Webhook (Tiếng Việt)](../../dac-ta-ky-thuat-and-van-hanh-production/evidence-pack.md)
* [Hướng dẫn tích hợp CrewAI (Tiếng Việt)](integrations-crewai.md) · [English](../../../../integrations/crewai.md)
* [Hướng dẫn tích hợp LlamaIndex (Tiếng Việt)](integrations-llamaindex.md) · [English](../../../../integrations/llamaindex.md)
* [Hướng dẫn tích hợp Google ADK (Tiếng Việt)](integrations-google-adk.md) · [English](../../../../integrations/google-adk.md)
* [Hướng dẫn tích hợp PydanticAI (Tiếng Việt)](integrations-pydantic-ai.md) · [English](../../../../integrations/pydantic-ai.md)
* [Hướng dẫn tích hợp Claude Agent SDK (Tiếng Việt)](integrations-claude-agent-sdk.md) · [English](../../../../integrations/claude-agent-sdk.md)
* [Pre-commit Hook kiểm toán trích dẫn (Tiếng Việt)](../../dac-ta-ky-thuat-and-van-hanh-production/pre-commit.md) · [English](../../../../pre-commit.md)
* [Mẫu prompt chống bịa đặt trích dẫn](../../../../integrations/citation-prompt-patterns.md)
* [Tất cả ví dụ chạy được (`examples/README.md`)](../../../../../examples/)
* [Bộ kết nối CLI/IDE & ChatGPT (`connectors/README.vi.md`)](../../../../../connectors/README.vi.md)
