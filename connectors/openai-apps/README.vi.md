# OpenAI Apps SDK, Responses API Remote MCP & ChatGPT Connector (`api.dos.ai`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Bộ mẫu cấu hình sẵn dùng (`Apache-2.0`, `v0.38.0`) để kết nối **OpenAI Responses API**, **ChatGPT Remote MCP Connector** và **OpenAI Apps SDK** trực tiếp tới **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, Streamable HTTP, `MCP 2025-03-26`) với đủ **20 công cụ chuẩn** cùng bộ rào chắn pháp lý Việt Nam kiểm soát chặt (fail-closed).

> **Tuyên bố miễn trừ trách nhiệm:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

| Tệp cấu hình | Mục đích |
|---|---|
| [`responses-mcp.json`](./responses-mcp.json) | Đối tượng công cụ `type: "mcp"` sẵn sàng cho OpenAI Responses API (`server_label: "dos_law"`, đủ 16 công cụ, `require_approval`: `never` cho 15 công cụ chỉ đọc và `always` cho `subscribe_changes`). |
| [`chatgpt-connector.json`](./chatgpt-connector.json) | Metadata cho ChatGPT Remote MCP Connector (OAuth 2.1 PKCE `S256` qua `DOS.Me` hoặc Bearer `dos_sk_...`) kèm chỉ dẫn hệ thống pháp lý Việt Nam fail-closed. |
| [`apps-sdk-manifest.json`](./apps-sdk-manifest.json) | Manifest cho OpenAI Apps SDK và bảng chú thích 16 công cụ MCP (`readOnlyHint`, `idempotentHint`, `destructiveHint`, `openWorldHint`) đồng bộ 1:1 với [`mcp/tools.json`](../../mcp/tools.json). |

> **Cổng kết nối (Gateway):** Production `https://api.dos.ai/mcp/law` · Beta `https://beta-api.dos.ai/mcp/law`. Lấy khóa thống nhất `dos_sk_...` tại [https://app.dos.ai](https://app.dos.ai). Không bao giờ ghi cứng hoặc commit API key `dos_sk_...` thật vào Git.

---

## 1. OpenAI Responses API Remote MCP (`curl`, Node.js, Python)

Trước hết, thiết lập cả `OPENAI_API_KEY` và `DOS_API_KEY` trong môi trường shell:

```bash
export OPENAI_API_KEY="sk-..."
export DOS_API_KEY="dos_sk_..."
```

### `curl`

```bash
curl -sS https://api.openai.com/v1/responses \
  -H "Authorization: Bearer ${OPENAI_API_KEY}" \
  -H "Content-Type: application/json" \
  -d "{
    \"model\": \"gpt-5\",
    \"input\": \"Kiểm tra hiệu lực Điều 10 Nghị định 123/2020/NĐ-CP tại ngày 2026-01-01 và xác minh trích dẫn.\",
    \"tools\": [
      {
        \"type\": \"mcp\",
        \"server_label\": \"dos_law\",
        \"server_url\": \"https://api.dos.ai/mcp/law\",
        \"headers\": {
          \"Authorization\": \"Bearer ${DOS_API_KEY}\",
          \"MCP-Protocol-Version\": \"2025-03-26\"
        },
        \"allowed_tools\": [
          \"search_laws\",
          \"get_article\",
          \"get_law_as_of\",
          \"check_effectiveness\",
          \"compare_versions\",
          \"get_related_laws\",
          \"get_recent_changes\",
          \"get_wiki_topic\",
          \"verify_citation\",
          \"check_obligations\",
          \"subscribe_changes\",
          \"assess_regulatory_impact\",
          \"check_business_risk\",
          \"check_invoice_vendor_risk\"
        ],
        \"require_approval\": {
          \"never\": {
            \"tool_names\": [
              \"search_laws\",
              \"get_article\",
              \"get_law_as_of\",
              \"check_effectiveness\",
              \"compare_versions\",
              \"get_related_laws\",
              \"get_recent_changes\",
              \"get_wiki_topic\",
              \"verify_citation\",
              \"check_obligations\",
              \"assess_regulatory_impact\",
              \"check_business_risk\",
              \"check_invoice_vendor_risk\"
            ]
          },
          \"always\": {
            \"tool_names\": [\"subscribe_changes\"]
          }
        }
      }
    ]
  }"
```

### Node.js (`openai` SDK)

```js
import { readFileSync } from "node:fs";
import OpenAI from "openai";

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const mcpTool = JSON.parse(
  readFileSync("./connectors/openai-apps/responses-mcp.json", "utf8")
);
mcpTool.headers.Authorization = `Bearer ${process.env.DOS_API_KEY}`;

const connector = JSON.parse(
  readFileSync("./connectors/openai-apps/chatgpt-connector.json", "utf8")
);

const response = await client.responses.create({
  model: "gpt-5",
  instructions: connector.system_instructions,
  input:
    "So sánh điều khoản vn/nd/2020/123-nd-cp/art-10/cl-2 giữa 2024-01-01 và 2026-01-01 cho doanh nghiệp SME kê khai thuế GTGT khấu trừ.",
  tools: [mcpTool],
});

console.log(response.output_text);
```

### Python (`openai` SDK)

```python
import json
import os
from pathlib import Path
from openai import OpenAI

client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])

mcp_tool = json.loads(Path("connectors/openai-apps/responses-mcp.json").read_text(encoding="utf-8"))
mcp_tool["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

connector = json.loads(Path("connectors/openai-apps/chatgpt-connector.json").read_text(encoding="utf-8"))

response = client.responses.create(
    model="gpt-5",
    instructions=connector["system_instructions"],
    input="Kiểm tra rủi ro nhà cung cấp hóa đơn điện tử cho mã số thuế 0100109106 ngày lập 2026-01-15.",
    tools=[mcp_tool],
)

print(response.output_text)
```

---

## 2. Cài đặt ChatGPT Remote MCP Connector

1. Mở **ChatGPT → Cài đặt (Settings) → Connectors (hoặc Apps / Developer Mode) → Thêm Remote MCP Server**.
2. Nhập **MCP Server URL** là `https://api.dos.ai/mcp/law` (Streamable HTTP, `MCP 2025-03-26`).
3. Chọn phương thức **Xác thực (Authentication)**:
   - **OAuth 2.1 (PKCE `S256` qua `DOS.Me`):** tự động phát hiện qua chuẩn RFC 9728 Protected Resource Metadata với các phạm vi quyền `law:read`, `law:risk:read`, `law:watch:write`.
   - **Bearer API Key:** dùng `Authorization: Bearer dos_sk_...` lấy từ [https://app.dos.ai](https://app.dos.ai).
4. Sao chép trường `system_instructions` từ [`chatgpt-connector.json`](./chatgpt-connector.json) vào phần chỉ dẫn hệ thống để bắt buộc kiểm soát Canonical URI + `version_id`, `impact_basis`, tách biệt VBHN và chặn `EXECUTION_GATE_BLOCKED`.
5. Giữ bật xác nhận người dùng đối với `subscribe_changes` (công cụ ghi duy nhất).

---

## 3. Bảng chú thích 16 công cụ cho OpenAI Apps SDK

Đồng bộ 1:1 với [`mcp/tools.json`](../../mcp/tools.json) và [`apps-sdk-manifest.json`](./apps-sdk-manifest.json):

| # | Tên công cụ | Gói | Phê duyệt | `readOnlyHint` | `idempotentHint` | `destructiveHint` | `openWorldHint` |
|---:|---|---|---|---|---|---|---|
| 1 | `search_laws` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 2 | `get_article` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 3 | `get_law_as_of` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 4 | `check_effectiveness` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 5 | `compare_versions` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 6 | `get_related_laws` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 7 | `get_recent_changes` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 8 | `get_wiki_topic` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 9 | `verify_citation` | Miễn phí | `never` | `true` | `true` | `false` | `false` |
| 10 | `check_obligations` | Trả phí | `never` | `true` | `true` | `false` | `false` |
| 11 | `subscribe_changes` | Trả phí | `always` | `false` | `false` | `false` | `true` |
| 12 | `assess_regulatory_impact` | Trả phí | `never` | `true` | `true` | `false` | `false` |
| 13 | `check_business_risk` | Trả phí | `never` | `true` | `true` | `false` | `true` |
| 14 | `check_invoice_vendor_risk` | Trả phí | `never` | `true` | `true` | `false` | `true` |

---

## 4. Rào chắn pháp lý kiểm soát chặt (Fail-Closed) & Bảo mật

- **Canonical URI + `version_id` bất biến:** Mọi trích dẫn pháp lý đều phải đính kèm `doc_number`, Canonical ELI/AKN URI (`vn/...`), mã phiên bản `uuidv7` `version_id` bất biến, ngày đối chiếu `as_of_date`, khoảng hiệu lực `valid_range` và `official_url`.
- **Kỷ luật `impact_basis`:** Luôn kiểm tra trường `impact_basis` (`mapped_obligations`, `unmapped_text_change`, `no_change`) khi gọi `assess_regulatory_impact`. Không bao giờ tự gắn nhãn mức độ `low` khi gặp `unmapped_text_change`; luôn giữ nguyên cờ `human_review_required: true`.
- **Tách biệt Văn bản hợp nhất (VBHN):** Không bao giờ trích dẫn Văn bản hợp nhất (`VBHN`, tiền tố URI `vn/vbhn/...`, `consolidated_source_doc_*`) như văn bản sửa đổi trực tiếp có hiệu lực pháp lý độc lập; luôn tách riêng `operative_amending_acts` khỏi metadata tham chiếu hợp nhất.
- **Cổng thực thi (`EXECUTION_GATE_BLOCKED`):** Không suy diễn thuế suất, ngưỡng nghĩa vụ, mức phạt hay hạn nộp từ `get_wiki_topic`, `get_recent_changes` hoặc dữ liệu hạng `silver`. Các phép tính tuân thủ phải dùng quy tắc `status: "human_approved"` kèm Gold `source_version_ids` từ `check_obligations` và dừng để chuyên gia rà soát khi gặp lỗi `402` hoặc `EXECUTION_GATE_BLOCKED`.
- **Cô lập Tenant phía server:** Danh tính tenant được xác định hoàn toàn ở phía server từ thông tin xác thực—không bao giờ truyền mã định danh tổ chức tenant từ phía client.
- **Giấy phép:** [Apache License 2.0](../../LICENSE).
