# Gói Gemini CLI Extension & Mẫu Vertex AI Agent Builder cho DOS Law (`dos-law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

**Gói mở rộng chính thức cho Gemini CLI** và **mẫu cấu hình công cụ cho Vertex AI Agent Builder / Gemini** (`Apache-2.0`, phiên bản `0.38.0`) cung cấp **trí tuệ pháp lý Việt Nam song thời (bitemporal), đánh giá tác động pháp lý và kiểm tra rủi ro doanh nghiệp** qua **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, chuẩn `MCP 2025-03-26`, 22 công cụ chuẩn) và OpenAPI v1 REST API (`https://api.dos.ai/v1/law`).

Thành phần đi kèm:
- [`gemini-extension.json`](./gemini-extension.json) — Manifest của Gemini CLI Extension (`name: "dos-law"`, `version: "0.38.0"`, `contextFileName: "GEMINI.md"`, kết nối Streamable HTTP MCP tới `https://api.dos.ai/mcp/law`)
- [`GEMINI.md`](./GEMINI.md) — Bộ quy tắc ngữ cảnh kiểm soát chặt (fail-closed) cho pháp luật Việt Nam: bắt buộc Canonical ELI/AKN URI + `version_id` bất biến, `as_of_date`, `impact_basis`, tách biệt VBHN (`consolidated_source_doc_*`) với văn bản sửa đổi trực tiếp (`operative_amending_acts`), và cổng chặn tự động `EXECUTION_GATE_BLOCKED` cho tuân thủ & rủi ro nhà cung cấp
- [`vertex-ai-tool.json`](./vertex-ai-tool.json) — Cấu hình công cụ cho Vertex AI Agent Builder / Gemini Function Calling trỏ tới `https://api.dos.ai/v1/law`, `https://api.dos.ai/mcp/law` và đầy đủ 22 công cụ chuẩn từ [`mcp/tools.json`](../../mcp/tools.json)

---

## 1. Điều kiện tiên quyết & Bảo mật API Key

Lấy khóa `dos_sk_...` thống nhất tại [`https://app.dos.ai`](https://app.dos.ai) (xem thêm [`https://luat.app/api-mcp`](https://luat.app/api-mcp)):

```bash
export DOS_API_KEY="dos_sk_your_key_here"
```

> **Quy tắc bảo mật:** Không bao giờ commit API key `dos_sk_...` thật vào Git. Cả `gemini-extension.json` và `vertex-ai-tool.json` đều đọc `${DOS_API_KEY}` từ biến môi trường lúc chạy. Danh tính tổ chức (tenant) được gắn cố định hoàn toàn phía server trên `api.dos.ai` — không bao giờ truyền mã tổ chức/tenant qua tham số công cụ.

---

## 2. Cài đặt Gemini CLI Extension

### Cách A — Liên kết trực tiếp từ bản clone cục bộ `DOS/Luat`

```bash
git clone https://github.com/DOS/Luat.git
cd Luat
gemini extensions link ./connectors/gemini-extensions
```

### Cách B — Sao chép vào thư mục `~/.gemini/extensions/dos-law`

```bash
mkdir -p ~/.gemini/extensions/dos-law
cp ./connectors/gemini-extensions/gemini-extension.json ~/.gemini/extensions/dos-law/
cp ./connectors/gemini-extensions/GEMINI.md ~/.gemini/extensions/dos-law/
```

Sau khi cài đặt, Gemini CLI tự động nạp `GEMINI.md` làm hướng dẫn ngữ cảnh và gắn máy chủ MCP Streamable HTTP `dos-law` (`https://api.dos.ai/mcp/law`).

### Cách C — Chỉ cấu hình `~/.gemini/settings.json` (không dùng gói Extension)

Trộn tệp [`../../mcp/configs/gemini-cli.json`](../../mcp/configs/gemini-cli.json) vào `~/.gemini/settings.json` (hoặc `.gemini/settings.json` theo dự án), hoặc khởi tạo tự động bằng CLI:

```bash
npx --package @dos.ai/law dos-law-check init gemini-cli --write ~/.gemini/settings.json
```

> **Lưu ý Beta Gateway:** Nếu cần thử nghiệm trên môi trường Beta khi Production đang hoàn tất triển khai, hãy tạm thời đổi `httpUrl` sang `https://beta-api.dos.ai/mcp/law`.

---

## 3. Phương án dự phòng `stdio` Proxy

Nếu phiên bản Gemini CLI hoặc môi trường sandbox của bạn chỉ hỗ trợ MCP qua `stdio` thay vì Streamable HTTP (`2025-03-26`), hãy dùng cầu nối `mcp-proxy` tích hợp trong `@dos.ai/law` để chuyển tiếp `stdin`/`stdout` tới `https://api.dos.ai/mcp/law`:

```json
{
  "mcpServers": {
    "dos-law": {
      "command": "npx",
      "args": ["-y", "--package", "@dos.ai/law", "dos-law-check", "mcp-proxy"],
      "env": {
        "DOS_API_KEY": "${DOS_API_KEY}"
      }
    }
  }
}
```

---

## 4. Thiết lập Vertex AI Agent Builder & Gemini Function Calling

### Cách A — Nhập trực tiếp vào Vertex AI Agent Builder (MCP / OpenAPI)

1. Trong **Google Cloud Console → Vertex AI Agent Builder**, mở Agent của bạn và chọn **Tools → Create**.
2. Chọn **MCP** (trỏ tới `https://api.dos.ai/mcp/law` kèm header `Authorization: Bearer ${DOS_API_KEY}` và `MCP-Protocol-Version: 2025-03-26`) **hoặc** chọn **OpenAPI** với đặc tả [`../../docs/openapi-v1.yaml`](../../docs/openapi-v1.yaml) trỏ tới `https://api.dos.ai/v1/law` và xác thực Bearer lưu trên Secret Manager.
3. Dán bộ quy tắc kiểm soát chặt từ [`GEMINI.md`](./GEMINI.md) vào mục **System Instructions** của Agent để đảm bảo tuân thủ Canonical ELI/AKN URI, `as_of_date`, `impact_basis`, tách biệt VBHN với `operative_amending_acts`, và cổng chặn `EXECUTION_GATE_BLOCKED`.
4. Sử dụng [`vertex-ai-tool.json`](./vertex-ai-tool.json) làm manifest `functionDeclarations` tương thích chuẩn Gemini (đã lược bỏ `additionalProperties`) cùng bảng ánh xạ `restOperationMap` cho các Cloud Run / webhook executor tùy chỉnh.

### Cách B — Tích hợp qua SDK Google GenAI / Vertex AI (`@dos.ai/law` & `dos-law`)

**TypeScript (`@google/genai` + `@dos.ai/law`):**

```ts
import { GoogleGenAI } from "@google/genai";
import { DosLawClient, createLawToolExecutor, toGeminiTools } from "@dos.ai/law";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const tools = toGeminiTools({ includePaid: true }); // Đủ 20 công cụ chuẩn
const executeTool = createLawToolExecutor(law, { includePaid: true });

const response = await ai.models.generateContent({
  model: "gemini-2.5-pro",
  contents: "Kiểm tra hiệu lực Điều 10 Khoản 2 Nghị định 123/2020/NĐ-CP vào ngày 2025-12-31.",
  config: { tools },
});

// Thực thi functionCall trả về bằng executeTool(call.name, call.args)
```

**Python (`google-genai` + `dos-law`):**

```python
import os
from dos_law import DosLawClient, execute_law_tool, to_gemini_tools

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
tools = to_gemini_tools(include_paid=True)  # Đủ 20 công cụ chuẩn

# Khi Gemini trả về function_call(name, args):
result = execute_law_tool(client, call.name, dict(call.args), include_paid=True)
```

---

## 5. Danh sách 16 công cụ MCP & Vertex AI (đồng bộ với `mcp/tools.json`)

| # | Công cụ | Gói / Chế độ | Tuyến REST (`https://api.dos.ai/v1/law`) | Chức năng chính |
|---:|---|---|---|---|
| 1 | `search_laws` | Miễn phí (Knowledge) | `POST /search` | Tìm kiếm lai song thời (`as_of_date`, `scope`/`province`, `doc_type`, `status`, `issuer`, `year`, `search_in`) |
| 2 | `get_article` | Miễn phí (Knowledge) | `GET /article` | Lấy nội dung điều/khoản theo `node_uri` kèm breadcrumb và sửa đổi đang hiệu lực |
| 3 | `get_law_as_of` | Miễn phí (Knowledge) | `GET /as-of` | Tái dựng văn bản hợp nhất tại thời điểm `as_of_date` (`synthesized` hoặc `official_consolidated`) |
| 4 | `check_effectiveness` | Miễn phí (Knowledge) | `POST /effectiveness` | Kiểm tra hiệu lực pháp lý tại ngày `as_of_date` theo đồ thị sửa đổi/bãi bỏ |
| 5 | `compare_versions` | Miễn phí (Knowledge) | `POST /compare` | So sánh diff từng điều khoản giữa `date_a` và `date_b` |
| 6 | `get_related_laws` | Miễn phí (Knowledge) | `POST /related` | Duyệt đồ thị văn bản liên quan (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | Miễn phí (Knowledge) | `POST /recent-changes` | Theo dõi văn bản mới ban hành, sửa đổi, bãi bỏ hoặc sắp có hiệu lực từ `since_date` |
| 8 | `get_wiki_topic` | Miễn phí (Knowledge) | `POST /wiki/topics` | Tổng hợp Legal Wiki gắn `source_version_ids` (chỉ dùng định hướng/khám phá) |
| 9 | `verify_citation` | Miễn phí (Knowledge) | `POST /citations/verify` | Kiểm chứng chống bịa đặt về sự tồn tại, hiệu lực và mức độ hậu thuẫn nhận định |
| 10 | `check_obligations` | Trả phí (Execution) | `POST /compliance/obligations` | Truy vấn quy tắc tuân thủ `human_approved` gắn Gold `source_version_ids` |
| 11 | `subscribe_changes` | Trả phí (Watch) | `POST /watch/subscriptions` | Đăng ký theo dõi in-app hoặc webhook Legal Watch HTTPS (`subscription_scope`, `delivery_mode`; chặn SSRF) |
| 12 | `assess_regulatory_impact` | Trả phí (Impact) | `POST /compliance/impact` | Đánh giá tác động pháp lý trước–sau đối chiếu diff điều khoản với nghĩa vụ `human_approved` (`impact_basis`, `human_review_required: true`) |
| 13 | `check_business_risk` | Trả phí (Risk) | `POST /risk/lookup` | Tra cứu tình trạng thuế doanh nghiệp/HKD (MST) và danh sách rủi ro công khai (Thuế, BHXH, Đấu thầu) kèm liên kết xác minh chính thức |
| 14 | `check_invoice_vendor_risk` | Trả phí (Risk) | `POST /risk/invoice-check` | Đánh giá rủi ro pháp lý hóa đơn điện tử theo ngày lập đối chiếu khung thông báo thuế lịch sử và ngưỡng thanh toán không dùng tiền mặt Gate 4 |

---

## Quyền riêng tư & Giấy phép

- **Chính sách quyền riêng tư:** Áp dụng theo điều khoản DOS Legal Gateway tại [`https://luat.app/api-mcp`](https://luat.app/api-mcp) và [`https://app.dos.ai`](https://app.dos.ai).
- **Giấy phép:** [Apache License 2.0](../../LICENSE).
