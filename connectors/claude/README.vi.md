# Bộ kết nối Claude (`api.dos.ai` — Đủ 22 công cụ MCP chuẩn)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Kết nối **Claude.ai (Web & Mobile)**, **Claude Desktop**, **Claude Code (CLI)** và **Anthropic Claude API** tới **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, Streamable HTTP, `MCP 2025-03-26`) với đầy đủ **22 công cụ MCP chuẩn (`17 Miễn phí / 5 Trả phí`, `21 Chỉ đọc / 1 Ghi`)** — bao gồm **Biểu thuế HS & ưu đãi FTA (21 chế độ)** và **Thủ tục hành chính DVCQG (`https://dichvucong.gov.vn/`)**.

> **Tuyên bố miễn trừ trách nhiệm:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

---

## 1. Claude.ai Web & Mobile (Không cần clone mã nguồn)

Người dùng phổ thông trên **Claude.ai (Web / Mobile)** **không** cần cài đặt công cụ cục bộ. Chỉ cần thêm Custom Remote Connector trỏ tới:

- **Remote MCP Server URL:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
- **Giao thức:** Streamable HTTP (`MCP-Protocol-Version: 2025-03-26`)
- **Xác thực:** Khóa API thống nhất `DOS.AI` (`dos_sk_...` lấy tại [`https://app.dos.ai`](https://app.dos.ai)) hoặc đăng nhập 1 chạm `DOS.Me` OAuth 2.1 khi được bật trên `api.dos.ai`.

---

## 2. Claude Code (CLI)

Đăng ký máy chủ MCP từ xa bằng một câu lệnh duy nhất (đọc `DOS_API_KEY` từ biến môi trường shell):

```bash
export DOS_API_KEY="dos_sk_..."
claude mcp add --transport http dos-law https://api.dos.ai/mcp/law \
  --header "Authorization: Bearer ${DOS_API_KEY}" \
  --header "MCP-Protocol-Version: 2025-03-26"
```

Hoặc đặt [`../../mcp/configs/claude-code.json`](../../mcp/configs/claude-code.json) vào tệp `.mcp.json` của dự án.

---

## 3. Claude Desktop

- **Khuyến nghị (Remote Streamable HTTP):** Thêm trực tiếp `https://api.dos.ai/mcp/law` tại **Claude Desktop → Settings → Connectors** (xác thực OAuth 2.1 qua `DOS.Me` hoặc Bearer `dos_sk_...`).
- **Tệp cấu hình cục bộ `claude_desktop_config.json` (`stdio` proxy):** Vì tệp cấu hình cục bộ của Claude Desktop khởi chạy máy chủ `stdio` theo `command` và truyền nguyên văn giá trị trong `env` (không tự mở rộng `${VAR}`), hãy dùng cầu nối `mcp-proxy` của `@dos.ai/law` và chỉ thay `"dos_sk_your_key_here"` **trong tệp cấu hình cục bộ không commit lên Git**:

```json
{
  "mcpServers": {
    "dos-law": {
      "command": "npx",
      "args": ["-y", "--package", "@dos.ai/law", "dos-law-check", "mcp-proxy"],
      "env": {
        "DOS_API_KEY": "dos_sk_your_key_here"
      }
    }
  }
}
```

Với các MCP host hỗ trợ HTTP trực tiếp và tự mở rộng biến môi trường `${DOS_API_KEY}`, tệp [`./claude-desktop-config.json`](./claude-desktop-config.json) đồng bộ 1:1 với [`../../mcp/configs/claude-desktop.json`](../../mcp/configs/claude-desktop.json).

---

## 4. Anthropic Claude API (`@dos.ai/law` & `dos-law`)

Sử dụng bộ chuyển đổi không phụ thuộc ngoài `toAnthropicTools` / `to_anthropic_tools` để mở đủ **22 công cụ chuẩn** (`includePaid: true`) hoặc **17 công cụ Miễn phí chỉ đọc** (`includePaid: false`):

**TypeScript (`@dos.ai/law`):**

```ts
import { DosLawClient, createLawToolExecutor, toAnthropicTools } from "@dos.ai/law";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const tools = toAnthropicTools({ includePaid: false }); // 17 công cụ Miễn phí chỉ đọc (đặt true để dùng đủ 22 công cụ)
const runTool = createLawToolExecutor(law, { includePaid: false });
```

**Python (`dos-law`):**

```python
import os
from dos_law import DosLawClient, execute_law_tool, to_anthropic_tools

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
tools = to_anthropic_tools(include_paid=True)  # Đủ 22 công cụ chuẩn (17 Miễn phí + 5 Trả phí)
```

---

## 5. Danh sách 22 công cụ MCP chuẩn (`17 Miễn phí / 5 Trả phí`, `21 Chỉ đọc / 1 Ghi`)

Đồng bộ 1:1 với [`mcp/tools.json`](../../mcp/tools.json):

| # | Công cụ | Gói | Chế độ | Chức năng chính |
|---:|---|---|---|---|
| 1 | `search_laws` | Miễn phí | Chỉ đọc | Tìm kiếm lai pháp luật Việt Nam song thời (`as_of_date`, `scope`/`province`, `doc_type`, `status`, `issuer`, `year`) |
| 2 | `get_article` | Miễn phí | Chỉ đọc | Lấy nội dung điều/khoản theo Canonical ELI/AKN `node_uri` kèm breadcrumb và sửa đổi hiệu lực |
| 3 | `get_law_as_of` | Miễn phí | Chỉ đọc | Tái dựng văn bản hợp nhất tại thời điểm `as_of_date` (`synthesized` hoặc `official_consolidated`) |
| 4 | `check_effectiveness` | Miễn phí | Chỉ đọc | Kiểm tra hiệu lực pháp lý và đồ thị sửa đổi/bãi bỏ tại ngày `as_of_date` |
| 5 | `compare_versions` | Miễn phí | Chỉ đọc | So sánh diff chi tiết cấp điều khoản giữa `date_a` và `date_b` |
| 6 | `get_related_laws` | Miễn phí | Chỉ đọc | Duyệt đồ thị văn bản liên quan (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | Miễn phí | Chỉ đọc | Liệt kê văn bản mới ban hành, sửa đổi, bãi bỏ hoặc sắp có hiệu lực từ `since_date` |
| 8 | `get_wiki_topic` | Miễn phí | Chỉ đọc | Tổng hợp Legal Wiki gắn `source_version_ids` bất biến (chỉ dùng định hướng) |
| 9 | `verify_citation` | Miễn phí | Chỉ đọc | Kiểm chứng trích dẫn chống bịa đặt về sự tồn tại, hiệu lực và mức độ hậu thuẫn |
| 10 | `check_obligations` | Trả phí | Chỉ đọc | Truy vấn quy tắc tuân thủ `human_approved` gắn Gold `source_version_ids` |
| 11 | `subscribe_changes` | Trả phí | **Ghi** | Đăng ký theo dõi Legal Watch in-app hoặc HTTPS webhook (cần xác nhận tường minh; chặn SSRF) |
| 12 | `assess_regulatory_impact` | Trả phí | Chỉ đọc | Đánh giá tác động pháp lý trước–sau (`impact_basis`, `human_review_required: true`) |
| 13 | `search_precedents` | Miễn phí | Chỉ đọc | Tìm kiếm Án lệ TANDTC chính thức |
| 14 | `get_precedent` | Miễn phí | Chỉ đọc | Lấy toàn văn Án lệ TANDTC kèm nguồn `https://anle.toaan.gov.vn/` và `legal_bases` |
| 15 | `search_templates` | Miễn phí | Chỉ đọc | Tìm kiếm Biểu mẫu pháp lý, phụ lục văn bản & Hợp đồng mẫu chính thức |
| 16 | `get_template` | Miễn phí | Chỉ đọc | Chi tiết biểu mẫu, trường điền (placeholders), điều khoản, đường dẫn `.docx` và căn cứ `doc_uri` |
| 17 | `check_business_risk` | Trả phí | Chỉ đọc | Tra cứu tình trạng đăng ký thuế (MST/HKD) và cảnh báo công khai (Thuế, BHXH, Đấu thầu) kèm liên kết chính thức |
| 18 | `check_invoice_vendor_risk` | Trả phí | Chỉ đọc | Kiểm tra rủi ro nhà cung cấp hóa đơn điện tử theo ngày lập và ngưỡng thanh toán không dùng tiền mặt Gate 4 |
| 19 | `search_hs_codes` | Miễn phí | Chỉ đọc | Tra cứu danh mục mã HS Việt Nam (2/4/6/8 chữ số) kèm thuế suất MFN và ưu đãi FTA tốt nhất trên 21 chế độ |
| 20 | `get_hs_tariff` | Miễn phí | Chỉ đọc | Chi tiết phân cấp mã HS và thuế suất MFN/NORMAL/EXPORT/VAT/SCT + FTA kèm mẫu C/O (`co_form`) và Nghị định nguồn |
| 21 | `search_procedures` | Miễn phí | Chỉ đọc | Tìm kiếm Thủ tục hành chính (TTHC) từ Cổng DVCQG (`https://dichvucong.gov.vn/`) |
| 22 | `get_procedure` | Miễn phí | Chỉ đọc | Chi tiết TTHC DVCQG (trình tự, phí/lệ phí, đính kèm, nguồn `https://dichvucong.gov.vn/`) và cảnh báo lệch căn cứ pháp lý (`has_drift_alert`) |
| 23 | `screen_decree_141` | Miễn phí | Chỉ đọc | Sàng lọc tuân thủ Nghị định 141/2026/NĐ-CP (hóa đơn điện tử HKD 1 tỷ & miễn thuế TNDN DNNVV) |
| 24 | `screen_decree_441` | Miễn phí | Chỉ đọc | Sàng lọc tuân thủ Nghị định 441/2026/NĐ-CP (ưu đãi TNDN công nghệ cao & ngoại lệ tiền mặt 5 triệu) |
| 25 | `check_vat_2027` | Miễn phí | Chỉ đọc | Kiểm tra chuyển tiếp Thuế GTGT 2027 (`8% -> 10%` từ `01/01/2027`) & Luật 48/2024/QH15 |
| 26 | `check_pit_bhxh_2026` | Miễn phí | Chỉ đọc | Kiểm tra Thuế TNCN 2026 (Luật 109/2025/QH15 & Nghị định 253/2026/NĐ-CP Điều 50(2)) & BHXH/BHYT/BHTN bắt buộc |

---

## 6. Rào chắn pháp lý kiểm soát chặt (Fail-Closed)

- **Nguồn gốc DVCQG & Cảnh báo lệch căn cứ pháp lý (Fail-Closed):** Luôn trích dẫn `source_url` chính thức thuộc `https://dichvucong.gov.vn/` và `procedure_code` cho mọi câu trả lời TTHC. Khi `has_drift_alert === true` hoặc bất kỳ `legal_bases[].drift_alert === true`, áp dụng cơ chế fail-closed: hiển thị cảnh báo lệch căn cứ pháp lý rõ ràng và kiểm tra lại `doc_uri` qua `check_effectiveness` / `get_related_laws` trước khi khuyến nghị nộp hồ sơ.
- **Đối chiếu nguồn văn bản gốc với VBHN:** Không bao giờ trích dẫn Văn bản hợp nhất (`VBHN`, `vn/vbhn/...`, `consolidated_source_doc_*`) như văn bản sửa đổi trực tiếp có hiệu lực độc lập; luôn đối chiếu văn bản quy phạm pháp luật gốc và trích dẫn `operative_amending_acts`.
- **Căn cứ Biểu thuế HS & FTA:** Luôn chốt ngày `as_of` (`YYYY-MM-DD`) và trích dẫn `code`, `regime` (21 chế độ chuẩn), `co_form`, `source_doc_uri`, `valid_range`; không tự suy diễn thuế suất.
- **Canonical URI, `version_id` & Cổng thực thi (`EXECUTION_GATE_BLOCKED`):** Luôn chốt `as_of_date`, trích dẫn Canonical ELI/AKN URI + `version_id` bất biến, yêu cầu xác nhận trước khi gọi `subscribe_changes`, và không bao giờ truyền mã tổ chức tenant từ phía client.
