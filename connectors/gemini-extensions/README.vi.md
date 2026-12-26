# Gói Gemini CLI Extension & Mẫu Vertex AI Agent Builder cho DOS Law (`dos-law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

**Gói mở rộng chính thức cho Gemini CLI** và **mẫu cấu hình công cụ cho Vertex AI Agent Builder / Gemini** (`Apache-2.0`, phiên bản `0.56.0`) cung cấp **trí tuệ pháp lý Việt Nam song thời (bitemporal), Biểu thuế HS & ưu đãi FTA (21 chế độ), Thủ tục hành chính DVCQG (`https://dichvucong.gov.vn/`), Án lệ TANDTC, Biểu mẫu pháp lý, đánh giá tác động pháp lý và kiểm tra rủi ro doanh nghiệp** qua **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, chuẩn `MCP 2025-03-26`, **22 công cụ chuẩn: 17 Miễn phí / 5 Trả phí, 21 Chỉ đọc / 1 Ghi**) và OpenAPI v1 REST API (`https://api.dos.ai/v1/law`).

> **Tuyên bố miễn trừ trách nhiệm:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

Thành phần đi kèm:
- [`gemini-extension.json`](./gemini-extension.json) — Manifest của Gemini CLI Extension (`name: "dos-law"`, `version: "0.56.0"`, `contextFileName: "GEMINI.md"`, kết nối Streamable HTTP MCP tới `https://api.dos.ai/mcp/law`)
- [`GEMINI.md`](./GEMINI.md) — Bộ quy tắc ngữ cảnh kiểm soát chặt (fail-closed) cho pháp luật Việt Nam: bắt buộc Canonical ELI/AKN URI + `version_id` bất biến, `as_of_date`, `impact_basis`, đối chiếu nguồn gốc văn bản chính khi gặp VBHN (`consolidated_source_doc_*` tách biệt khỏi `operative_amending_acts`), nguồn DVCQG `https://dichvucong.gov.vn/` kèm cảnh báo lệch căn cứ pháp lý fail-closed (`has_drift_alert` / `drift_alert`), và cổng chặn tự động `EXECUTION_GATE_BLOCKED`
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
3. Dán bộ quy tắc kiểm soát chặt từ [`GEMINI.md`](./GEMINI.md) vào mục **System Instructions** của Agent để đảm bảo tuân thủ Canonical ELI/AKN URI, `as_of_date`, `impact_basis`, tách biệt VBHN với văn bản gốc (`operative_amending_acts`), trích dẫn nguồn DVCQG `https://dichvucong.gov.vn/` kèm cảnh báo `has_drift_alert` / `drift_alert` fail-closed, và cổng chặn `EXECUTION_GATE_BLOCKED`.
4. Sử dụng [`vertex-ai-tool.json`](./vertex-ai-tool.json) làm manifest `functionDeclarations` tương thích chuẩn Gemini (đã lược bỏ `additionalProperties` và `enum` không phải kiểu chuỗi) cùng bảng ánh xạ `restOperationMap` cho các Cloud Run / webhook executor tùy chỉnh.

### Cách B — Tích hợp qua SDK Google GenAI / Vertex AI (`vertex-ai-tool.json` + `@dos.ai/law` / `dos-law`)

Nạp trực tiếp 22 `functionDeclarations` đã chuẩn hóa từ [`vertex-ai-tool.json`](./vertex-ai-tool.json) (đã lược bỏ `additionalProperties` và `enum` không phải kiểu chuỗi để tương thích chặt Gemini Schema) và thực thi qua `@dos.ai/law` hoặc `dos-law`:

**TypeScript (`@google/genai` + `@dos.ai/law`):**

```ts
import { readFileSync } from "node:fs";
import { GoogleGenAI } from "@google/genai";
import { DosLawClient, createLawToolExecutor } from "@dos.ai/law";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const { tools, systemInstruction } = JSON.parse(
  readFileSync("./connectors/gemini-extensions/vertex-ai-tool.json", "utf8")
); // Đủ 22 công cụ chuẩn đã sanitize (17 Miễn phí + 5 Trả phí)
const executeTool = createLawToolExecutor(law, { includePaid: true });

const response = await ai.models.generateContent({
  model: "gemini-2.5-pro",
  contents:
    "Tra cứu thuế suất EVFTA cho mã HS 09012110 tại ngày 2026-01-01 và tìm thủ tục hành chính đăng ký doanh nghiệp trên DVCQG kèm kiểm tra has_drift_alert.",
  config: { systemInstruction, tools },
});

// Bắt buộc xác nhận người dùng trước khi gọi công cụ ghi duy nhất (`subscribe_changes`)
// if (call.name === "subscribe_changes" && !userConfirmed) throw new Error("Confirmation required");
// const result = await executeTool(call.name, call.args);
```

**Python (`google-genai` + `dos-law`):**

```python
import json
import os
from pathlib import Path
from google import genai
from google.genai import types
from dos_law import DosLawClient, execute_law_tool

ai = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
vertex_pack = json.loads(
    Path("connectors/gemini-extensions/vertex-ai-tool.json").read_text(encoding="utf-8")
)

response = ai.models.generate_content(
    model="gemini-2.5-pro",
    contents="Tra cứu thuế suất EVFTA cho mã HS 09012110 tại ngày 2026-01-01 và kiểm tra cảnh báo has_drift_alert trên DVCQG.",
    config=types.GenerateContentConfig(
        system_instruction=vertex_pack["systemInstruction"],
        tools=vertex_pack["tools"],  # Đủ 22 công cụ chuẩn đã sanitize (17 Miễn phí + 5 Trả phí)
    ),
)

# Bắt buộc xác nhận người dùng trước khi gọi công cụ ghi duy nhất (`subscribe_changes`):
# if call.name == "subscribe_changes" and not user_confirmed:
#     raise RuntimeError("Confirmation required")
# result = execute_law_tool(client, call.name, dict(call.args), include_paid=True)
```

---

## 5. Danh sách 22 công cụ MCP & Vertex AI (17 Miễn phí / 5 Trả phí · 21 Chỉ đọc / 1 Ghi)

Đồng bộ 1:1 với [`mcp/tools.json`](../../mcp/tools.json) và [`vertex-ai-tool.json`](./vertex-ai-tool.json):

| # | Công cụ | Gói | Chế độ | Tuyến REST (`https://api.dos.ai/v1/law`) | Chức năng chính |
|---:|---|---|---|---|---|
| 1 | `search_laws` | Miễn phí | Chỉ đọc | `POST /search` | Tìm kiếm lai song thời (`as_of_date`, `scope`/`province`, `doc_type`, `status`, `issuer`, `year`, `search_in`) |
| 2 | `get_article` | Miễn phí | Chỉ đọc | `GET /article` | Lấy nội dung điều/khoản theo `node_uri` kèm breadcrumb và sửa đổi đang hiệu lực |
| 3 | `get_law_as_of` | Miễn phí | Chỉ đọc | `GET /as-of` | Tái dựng văn bản hợp nhất tại thời điểm `as_of_date` (`synthesized` hoặc `official_consolidated`) |
| 4 | `check_effectiveness` | Miễn phí | Chỉ đọc | `POST /effectiveness` | Kiểm tra hiệu lực pháp lý tại ngày `as_of_date` theo đồ thị sửa đổi/bãi bỏ |
| 5 | `compare_versions` | Miễn phí | Chỉ đọc | `POST /compare` | So sánh diff từng điều khoản giữa `date_a` và `date_b` |
| 6 | `get_related_laws` | Miễn phí | Chỉ đọc | `POST /related` | Duyệt đồ thị văn bản liên quan (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | Miễn phí | Chỉ đọc | `POST /recent-changes` | Theo dõi văn bản mới ban hành, sửa đổi, bãi bỏ hoặc sắp có hiệu lực từ `since_date` |
| 8 | `get_wiki_topic` | Miễn phí | Chỉ đọc | `POST /wiki/topics` | Tổng hợp Legal Wiki gắn `source_version_ids` (chỉ dùng định hướng/khám phá) |
| 9 | `verify_citation` | Miễn phí | Chỉ đọc | `POST /citations/verify` | Kiểm chứng chống bịa đặt về sự tồn tại, hiệu lực và mức độ hậu thuẫn nhận định |
| 10 | `check_obligations` | Trả phí | Chỉ đọc | `POST /compliance/obligations` | Truy vấn quy tắc tuân thủ `human_approved` gắn Gold `source_version_ids` |
| 11 | `subscribe_changes` | Trả phí | **Ghi** | `POST /watch/subscriptions` | Đăng ký theo dõi in-app hoặc webhook Legal Watch HTTPS (`subscription_scope`, `delivery_mode`; chặn SSRF) |
| 12 | `assess_regulatory_impact` | Trả phí | Chỉ đọc | `POST /compliance/impact` | Đánh giá tác động pháp lý trước–sau đối chiếu diff điều khoản với nghĩa vụ `human_approved` (`impact_basis`, `human_review_required: true`) |
| 13 | `search_precedents` | Miễn phí | Chỉ đọc | `GET /case-law` | Tìm kiếm Án lệ TANDTC chính thức theo từ khóa, lĩnh vực, trạng thái, năm hoặc `doc_uri` |
| 14 | `get_precedent` | Miễn phí | Chỉ đọc | `GET /case-law/{slug}` | Toàn văn Án lệ TANDTC kèm nguồn `https://anle.toaan.gov.vn/` và `legal_bases` |
| 15 | `search_templates` | Miễn phí | Chỉ đọc | `GET /templates` | Tìm kiếm Biểu mẫu pháp lý, phụ lục văn bản & Hợp đồng mẫu chính thức |
| 16 | `get_template` | Miễn phí | Chỉ đọc | `GET /templates/{id}` | Chi tiết biểu mẫu, trường điền (placeholders), điều khoản, đường dẫn `.docx` và căn cứ `doc_uri` |
| 17 | `check_business_risk` | Trả phí | Chỉ đọc | `POST /risk/lookup` | Tra cứu tình trạng thuế doanh nghiệp/HKD (MST) và danh sách rủi ro công khai (Thuế, BHXH, Đấu thầu) kèm liên kết xác minh chính thức |
| 18 | `check_invoice_vendor_risk` | Trả phí | Chỉ đọc | `POST /risk/invoice-check` | Đánh giá rủi ro pháp lý hóa đơn điện tử theo ngày lập đối chiếu khung thông báo thuế lịch sử và ngưỡng thanh toán không dùng tiền mặt Gate 4 |
| 19 | `search_hs_codes` | Miễn phí | Chỉ đọc | `GET /hs-codes` | Tra cứu danh mục mã HS Việt Nam (2/4/6/8 chữ số) kèm thuế suất MFN và ưu đãi FTA tốt nhất trên 21 chế độ thuế |
| 20 | `get_hs_tariff` | Miễn phí | Chỉ đọc | `GET /hs-codes/{code}` | Chi tiết cây phân cấp mã HS và thuế suất MFN/NORMAL/EXPORT/VAT/SCT + FTA kèm mẫu C/O (`co_form`) và Nghị định nguồn |
| 21 | `search_procedures` | Miễn phí | Chỉ đọc | `GET /procedures` | Tìm kiếm Thủ tục hành chính (TTHC) từ Cổng DVCQG (`https://dichvucong.gov.vn/`) theo từ khóa, cấp thực hiện (`level`), cơ quan (`agency_code`), lĩnh vực hoặc dịch vụ công toàn trình (`full_process`) |
| 22 | `get_procedure` | Miễn phí | Chỉ đọc | `GET /procedures/{codeOrSlug}` | Chi tiết TTHC theo mã DVCQG hoặc slug gồm cách thức, phí/lệ phí, trình tự, thành phần hồ sơ, nguồn `https://dichvucong.gov.vn/` và cảnh báo lệch căn cứ pháp lý (`has_drift_alert`) |
| 23 | `screen_decree_141` | Miễn phí | Chỉ đọc | MCP `screen_decree_141` | Sàng lọc tuân thủ Nghị định 141/2026/NĐ-CP (hóa đơn điện tử HKD 1 tỷ & miễn thuế TNDN DNNVV) |
| 24 | `screen_decree_441` | Miễn phí | Chỉ đọc | MCP `screen_decree_441` | Sàng lọc tuân thủ Nghị định 441/2026/NĐ-CP (ưu đãi TNDN công nghệ cao & ngoại lệ tiền mặt 5 triệu) |
| 25 | `check_vat_2027` | Miễn phí | Chỉ đọc | MCP `check_vat_2027` | Kiểm tra chuyển tiếp Thuế GTGT 2027 (`8% -> 10%` từ `01/01/2027`) & Luật 48/2024/QH15 |
| 26 | `check_pit_bhxh_2026` | Miễn phí | Chỉ đọc | MCP `check_pit_bhxh_2026` | Kiểm tra Thuế TNCN 2026 (Luật 109/2025/QH15 & Nghị định 253/2026/NĐ-CP Điều 50(2)) & BHXH/BHYT/BHTN bắt buộc |

---

## 6. Rào chắn pháp lý kiểm soát chặt (Fail-Closed)

- **Nguồn gốc DVCQG & Cảnh báo lệch căn cứ pháp lý (Fail-Closed):** Mọi câu trả lời về TTHC từ `search_procedures` / `get_procedure` phải trích dẫn `source_url` thuộc `https://dichvucong.gov.vn/` và `procedure_code`. Khi `has_drift_alert === true` hoặc bất kỳ mục `legal_bases[].drift_alert === true`, áp dụng nguyên tắc fail-closed: hiển thị cảnh báo lệch căn cứ pháp lý rõ ràng và kiểm tra lại `doc_uri` qua `check_effectiveness` trước khi khuyến nghị nộp hồ sơ.
- **Đối chiếu nguồn văn bản gốc với VBHN:** Không bao giờ trích dẫn Văn bản hợp nhất (`VBHN`, `vn/vbhn/...`, `consolidated_source_doc_*`) như văn bản sửa đổi trực tiếp có hiệu lực độc lập; luôn kiểm tra văn bản quy phạm pháp luật gốc và trích dẫn `operative_amending_acts`.
- **Căn cứ Biểu thuế HS & FTA:** Luôn chốt ngày `as_of` (`YYYY-MM-DD`) và trích dẫn `code`, `regime`, `co_form`, `source_doc_uri`, `valid_range`; không suy diễn thuế suất ưu đãi.
- **Cổng thực thi (`EXECUTION_GATE_BLOCKED`):** Không suy diễn thuế suất, ngưỡng nghĩa vụ, mức phạt hay hạn nộp từ `get_wiki_topic`, `get_recent_changes` hoặc dữ liệu hạng `silver`; bắt buộc dùng `check_obligations` (`status: "human_approved"` + Gold `source_version_ids`).

---

## Quyền riêng tư & Giấy phép

- **Chính sách quyền riêng tư:** Áp dụng theo điều khoản DOS Legal Gateway tại [`https://luat.app/api-mcp`](https://luat.app/api-mcp) và [`https://app.dos.ai`](https://app.dos.ai).
- **Giấy phép:** [Apache License 2.0](../../LICENSE).
