# Cấu hình Streamable HTTP MCP cho các Agent Framework (`api.dos.ai`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Bộ mẫu cấu hình sẵn dùng **22 công cụ Streamable HTTP MCP** (`https://api.dos.ai/mcp/law`, `MCP-Protocol-Version: 2025-03-26`, giấy phép `Apache-2.0`, phiên bản `v0.56.0`) cho **LangGraph**, **AutoGen v0.4+**, **Haystack 2.x** và **Vercel AI SDK v6+**, kết nối trực tiếp tới **[Luat.app API & MCP](https://luat.app/api-mcp)**.

| Tệp cấu hình | Framework & Gói thư viện | Lớp / Hàm Client |
|---|---|---|
| [`langgraph-mcp.json`](./langgraph-mcp.json) | **LangGraph** (`langchain-mcp-adapters`) | `MultiServerMCPClient` (`streamable_http`) |
| [`autogen-mcp-workbench.json`](./autogen-mcp-workbench.json) | **AutoGen v0.4+** (`autogen-ext[mcp]`) | `StreamableHttpServerParams` + `McpWorkbench` |
| [`haystack-mcp-toolset.json`](./haystack-mcp-toolset.json) | **Haystack 2.x** (`mcp-haystack`) | `StreamableHttpServerInfo` + `MCPToolset` |
| [`vercel-ai-sdk-mcp.json`](./vercel-ai-sdk-mcp.json) | **Vercel AI SDK v6+** (`@ai-sdk/mcp`) | `createMCPClient` (`transport: { type: "http" }`) |

> **Xác thực qua biến môi trường:** Luôn cung cấp khóa API thống nhất qua biến môi trường `DOS_API_KEY` (tạo khóa tại [https://app.dos.ai](https://app.dos.ai)). Tuyệt đối không ghi cứng hoặc commit API key `dos_sk_...` thật vào tệp cấu hình hay kho mã nguồn.
>
> **Cổng kết nối (Gateway):** Production `https://api.dos.ai/mcp/law` · Beta `https://beta-api.dos.ai/mcp/law`.

```bash
export DOS_API_KEY="dos_sk_..."
```

---

## 1. LangGraph (`langchain-mcp-adapters`)

```bash
pip install langgraph langchain-mcp-adapters
```

```python
import asyncio
from datetime import timedelta
import json
import os
from pathlib import Path
from langchain_mcp_adapters.client import MultiServerMCPClient

cfg = json.loads(
    Path("connectors/agent-frameworks/langgraph-mcp.json").read_text(encoding="utf-8")
)
server = dict(cfg["servers"]["dos_law"])
server["headers"] = {
    **server["headers"],
    "Authorization": f"Bearer {os.environ['DOS_API_KEY']}",
}
server["timeout"] = timedelta(seconds=server["timeout"])
server["sse_read_timeout"] = timedelta(seconds=server["sse_read_timeout"])
require_approval = set(cfg["approval_policy"]["require_approval_tools"])


async def main() -> None:
    client = MultiServerMCPClient({"dos_law": server})
    all_tools = await client.get_tools()
    # Mặc định kiểm soát chặt: loại trừ công cụ ghi (`subscribe_changes`) khỏi luồng tự động
    safe_tools = [t for t in all_tools if t.name not in require_approval]
    approval_gated_tools = [t for t in all_tools if t.name in require_approval]
    print(
        f"Đã tải {len(safe_tools)} công cụ chỉ đọc; "
        f"{len(approval_gated_tools)} công cụ yêu cầu phê duyệt qua LangGraph interrupt()"
    )


asyncio.run(main())
```

---

## 2. AutoGen v0.4+ (`autogen-ext[mcp]`)

```bash
pip install "autogen-agentchat>=0.4" "autogen-ext[mcp]>=0.4"
```

```python
import asyncio
import json
import os
from pathlib import Path
from autogen_ext.tools.mcp import McpWorkbench, StreamableHttpServerParams

cfg = json.loads(
    Path("connectors/agent-frameworks/autogen-mcp-workbench.json").read_text(
        encoding="utf-8"
    )
)
params_cfg = cfg["workbench"]["server_params"]
params_cfg["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

server_params = StreamableHttpServerParams(
    url=params_cfg["url"],
    headers=params_cfg["headers"],
    timeout=params_cfg["timeout"],
    sse_read_timeout=params_cfg["sse_read_timeout"],
    terminate_on_close=params_cfg["terminate_on_close"],
)


async def main() -> None:
    require_approval = set(cfg["approval_policy"]["require_approval_tools"])
    async with McpWorkbench(server_params) as workbench:
        tools = await workbench.list_tools()
        # Mặc định kiểm soát chặt: chỉ tự động cấp các công cụ chỉ đọc; khóa `subscribe_changes` chờ người dùng xác nhận
        safe_tools = [t for t in tools if t["name"] not in require_approval]
        print(
            f"Đã tải {len(safe_tools)} công cụ tự động phê duyệt "
            f"({len(tools) - len(safe_tools)} công cụ ghi yêu cầu xác nhận rõ ràng của người dùng)"
        )


asyncio.run(main())
```

---

## 3. Haystack 2.x (`mcp-haystack`)

```bash
pip install haystack-ai mcp-haystack
```

```python
import json
import os
from pathlib import Path
from haystack_integrations.tools.mcp import MCPToolset, StreamableHttpServerInfo

cfg = json.loads(
    Path("connectors/agent-frameworks/haystack-mcp-toolset.json").read_text(
        encoding="utf-8"
    )
)
info_cfg = cfg["toolset"]["server_info"]
info_cfg["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

server_info = StreamableHttpServerInfo(
    url=info_cfg["url"],
    headers=info_cfg["headers"],
    timeout=info_cfg["timeout"],
)

# Mặc định kiểm soát chặt: chỉ nạp 19 công cụ chỉ đọc tự động phê duyệt.
# Khi muốn bật `subscribe_changes`, truyền `cfg["toolset"]["tool_names"]` và gắn
# Haystack ConfirmationStrategy (ví dụ: BlockingConfirmationStrategy) cho `subscribe_changes`.
toolset = MCPToolset(
    server_info=server_info,
    tool_names=cfg["approval_policy"]["auto_approved_tools"],
    eager_connect=cfg["toolset"]["eager_connect"],
)
```

---

## 4. Vercel AI SDK v6+ (`@ai-sdk/mcp`)

```bash
npm install ai @ai-sdk/mcp @ai-sdk/openai
```

```ts
import { readFileSync } from "node:fs";
import { createMCPClient } from "@ai-sdk/mcp";
import { openai } from "@ai-sdk/openai";
import { generateText, stepCountIs } from "ai";

const cfg = JSON.parse(
  readFileSync("./connectors/agent-frameworks/vercel-ai-sdk-mcp.json", "utf8"),
);
const { url, headers } = cfg.client_config.transport;

const mcpClient = await createMCPClient({
  transport: {
    type: "http",
    url,
    headers: {
      ...headers,
      Authorization: `Bearer ${process.env.DOS_API_KEY}`,
    },
  },
});

try {
  const mcpTools = await mcpClient.tools();

  // Bắt buộc phê duyệt từ người dùng (AI SDK v6 needsApproval) cho `subscribe_changes`
  const gatedTools = Object.fromEntries(
    Object.entries(mcpTools).map(([name, toolDef]) => [
      name,
      cfg.approval_policy.require_approval_tools.includes(name)
        ? { ...toolDef, needsApproval: true }
        : toolDef,
    ]),
  );

  const result = await generateText({
    model: openai("gpt-5"),
    prompt:
      "Kiểm tra hiệu lực Điều 10 Nghị định 123/2020/NĐ-CP tại ngày 2026-01-01 và xác minh trích dẫn.",
    tools: gatedTools,
    stopWhen: stepCountIs(5),
  });

  console.log(result.text);
} finally {
  await mcpClient.close();
}
```

---

## 5. Bảng đồng bộ 22 công cụ chuẩn & Chính sách phê duyệt

Đồng bộ 1:1 với [`mcp/tools.json`](../../mcp/tools.json) (`15` công cụ Miễn phí chỉ đọc + `5` công cụ Trả phí: `4` chỉ đọc + `1` công cụ ghi bắt buộc phê duyệt từ người dùng):

| # | Tên công cụ | Gói | Chế độ | Phê duyệt người dùng |
|---:|---|---|---|---|
| 1 | `search_laws` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 2 | `get_article` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 3 | `get_law_as_of` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 4 | `check_effectiveness` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 5 | `compare_versions` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 6 | `get_related_laws` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 7 | `get_recent_changes` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 8 | `get_wiki_topic` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 9 | `verify_citation` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 10 | `check_obligations` | Trả phí | Chỉ đọc | Tự động (`never`) |
| 11 | `subscribe_changes` | Trả phí | Ghi | **Bắt buộc (`always`)** |
| 12 | `assess_regulatory_impact` | Trả phí | Chỉ đọc | Tự động (`never`) |
| 13 | `search_precedents` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 14 | `get_precedent` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 15 | `search_templates` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 16 | `get_template` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 17 | `check_business_risk` | Trả phí | Chỉ đọc | Tự động (`never`) |
| 18 | `check_invoice_vendor_risk` | Trả phí | Chỉ đọc | Tự động (`never`) |
| 19 | `search_hs_codes` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 20 | `get_hs_tariff` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 21 | `search_procedures` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 22 | `get_procedure` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 23 | `screen_decree_141` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 24 | `screen_decree_441` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 25 | `check_vat_2027` | Miễn phí | Chỉ đọc | Tự động (`never`) |
| 26 | `check_pit_bhxh_2026` | Miễn phí | Chỉ đọc | Tự động (`never`) |

---

## 6. Bảo mật & Rào chắn kiểm soát chặt (Fail-Closed)

- **Chỉ dùng biến môi trường cho API key:** Luôn truyền `DOS_API_KEY` từ môi trường thực thi; không bao giờ commit khóa `dos_sk_...` thật vào Git.
- **Cô lập tổ chức phía máy chủ:** Phạm vi tổ chức được xác định hoàn toàn phía máy chủ từ thông tin xác thực—không bao giờ truyền mã tổ chức từ phía client trong tham số công cụ.
- **Phê duyệt người dùng cho `subscribe_changes`:** `subscribe_changes` là công cụ ghi duy nhất (đăng ký thông báo Legal Watch và webhook chỉ hỗ trợ HTTPS có chống SSRF) và luôn phải yêu cầu người dùng xác nhận rõ ràng trước khi chạy.
- **Giấy phép:** [Apache License 2.0](../../LICENSE).
