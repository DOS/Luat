# Hướng dẫn Tích hợp Dify (`api.dos.ai/v1/law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · **Quay lại Workflows:** [Tiếng Việt](../README.vi.md) | [English](../README.md)

Tích hợp **DOS Legal Core (`https://api.dos.ai/v1/law`, `v0.40.0+` — 37 REST / 22 MCP)** vào Dify (Cloud hoặc self-hosted) trong 2 bước: trước hết khai báo schema OpenAPI 3.0.3 tinh gọn (14 thao tác chỉ đọc bao gồm tra cứu mã HS/thuế suất FTA và Thủ tục hành chính TTHC từ DVCQG), sau đó import Chatflow DSL trợ lý pháp lý Việt Nam chống bịa đặt trích dẫn.

---

## Tệp mẫu trong Thư mục này

| Tệp mẫu | Mô tả |
|---|---|
| [`dos-law-openapi-tool.yaml`](./dos-law-openapi-tool.yaml) | Schema **OpenAPI 3.0.3** tinh gọn trỏ về `https://api.dos.ai/v1/law` gồm **14 thao tác chỉ đọc cốt lõi**: `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`, `searchHsCodes`, `getHsCodeDetail`, `searchProcedures`, và `getProcedure`. |
| [`vn-legal-assistant.dsl.yml`](./vn-legal-assistant.dsl.yml) | Tệp **Dify Chatflow (`advanced-chat`)** DSL sẵn sàng import hỗ trợ 3 chế độ tra cứu (`law`, `hs_tariff`, `tthc`) kết nối `searchLaws` + `verifyCitation`, `searchHsCodes` + `getHsCodeDetail`, và `searchProcedures` + `getProcedure` qua cổng từ chối an toàn (fail-closed), xác minh nguồn `https://dichvucong.gov.vn/`, cảnh báo trôi căn cứ pháp lý (`has_drift_alert`), và miễn trừ trách nhiệm song ngữ VI/EN bắt buộc. |
| [`dos-law-openapi-22tools.yaml`](./dos-law-openapi-22tools.yaml) | Schema **OpenAPI 3.0.3** đầy đủ cho Dify Custom Tool đạt chuẩn **22 công cụ MCP** (17 Miễn phí + 5 Trả phí + `/hs-codes/calculate`) trỏ về `https://api.dos.ai/v1/law`. |
| [`dos-law-mcp-22tools-connector.yaml`](./dos-law-mcp-22tools-connector.yaml) | Tệp cấu hình connector **MCP `2025-03-26`** Streamable HTTP trỏ về `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`) dùng biến bí mật `{{#env.DOS_API_KEY#}}` cho đủ 22 công cụ chuẩn. |
| [`hs-fta-customs-co-workflow.dsl.yml`](./hs-fta-customs-co-workflow.dsl.yml) | Dify Chatflow DSL so sánh **Thuế XNK HS/FTA & Mẫu C/O** (`search_hs_codes`, `get_hs_tariff` — MFN vs EVFTA / ATIGA / CPTPP / RCEP). |
| [`tthc-dvcqg-drift-monitor.dsl.yml`](./tthc-dvcqg-drift-monitor.dsl.yml) | Dify Chatflow DSL giám sát **TTHC DVCQG & Quy tắc `#545`** (`search_procedures`, `get_procedure`, `check_effectiveness` — mã chuẩn `1.001193`, `1.004602`, `2.002043`; Nghị định `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` từ `2025-07-01`). |
| [`einvoice-mst-risk-gate.dsl.yml`](./einvoice-mst-risk-gate.dsl.yml) | Dify Workflow DSL **Cổng Rủi ro Hóa đơn Điện tử & MST Nhà cung cấp** (`check_business_risk`, `check_invoice_vendor_risk` — ngưỡng `5.000.000 VND` theo Luật `48/2024/QH15` từ `2025-07-01` & định tuyến `HOLD`/`WARN`/`ALLOW`). |
| [`regulatory-impact-precedents-templates.dsl.yml`](./regulatory-impact-precedents-templates.dsl.yml) | Dify Chatflow DSL **Đánh giá Tác động Pháp lý, Án lệ TANDTC & Biểu mẫu Hợp đồng** (`assess_regulatory_impact`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`) tách bạch VBHN. |

---

## Bước 1: Import Custom Tool DOS Law (`dos-law-openapi-tool.yaml`)

1. Mở workspace Dify và chọn **Tools → Custom → Create Custom Tool**.
2. Đặt **Name** là `dos-law-api` (tên hiển thị trong workspace; lưu ý Dify định giải Custom API Tool theo `ApiToolProvider.id` đã lưu, nên sau khi import DSL cần chọn lại/rebind các node Tool trong Dify Studio vào Custom Tool này).
3. Tại mục **Schema**, chọn **Import from URL** hoặc dán toàn bộ nội dung [`dos-law-openapi-tool.yaml`](./dos-law-openapi-tool.yaml) (định dạng `OpenAPI 3.0.3`).
4. Kiểm tra đủ **14 công cụ** xuất hiện trong bảng bên dưới:
   - **Tra cứu & Xác minh Pháp luật (10):** `searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`
   - **Tra cứu Mã HS & Thuế suất FTA (2):** `searchHsCodes` (`GET /v1/law/hs-codes`), `getHsCodeDetail` (`GET /v1/law/hs-codes/{code}`) — 21 biểu thuế (MFN, NORMAL, EXPORT, VAT, SCT và 16 FTA)
   - **Thủ tục Hành chính DVCQG / TTHC (2):** `searchProcedures` (`GET /v1/law/procedures`), `getProcedure` (`GET /v1/law/procedures/{codeOrSlug}`) — 7.145 thủ tục đồng bộ từ `https://dichvucong.gov.vn/` kèm cảnh báo trôi căn cứ pháp lý
5. Nhấn **Authentication Method** và cấu hình:
   - **Authentication Type:** `API Key`
   - **Auth Type:** `Bearer`
   - **Header Name:** `Authorization` *(Dify tự thêm tiền tố `Bearer ` khi chọn `Bearer`)*
   - **API Key:** dán khóa thống nhất `dos_sk_...` lấy từ [`app.dos.ai`](https://app.dos.ai)
6. Nhấn **Save** và thử **Test** `searchLaws` (`{"query": "hóa đơn điện tử", "limit": 2}`), `searchHsCodes` (`{"q": "cà phê", "limit": 3}`), hoặc `searchProcedures` (`{"q": "thành lập doanh nghiệp", "page_size": 3}`) để xác nhận phản hồi `200 OK`.

---

## Bước 2: Import Chatflow Trợ lý Pháp lý Việt Nam (`vn-legal-assistant.dsl.yml`)

1. Trong Dify, vào **Studio → Import DSL File**.
2. Tải lên [`vn-legal-assistant.dsl.yml`](./vn-legal-assistant.dsl.yml) và xác nhận tạo ứng dụng.
3. Mở sơ đồ **Trợ lý Pháp lý Việt Nam (DOS/Luat)** và kiểm tra liên kết tool + mô hình LLM:
   - **Nhánh Pháp luật (`lookup_mode = law`):** `Tra cứu DOS Law (/search)` → `dos-law-api` / `searchLaws`; `Xác minh trích dẫn (/citations/verify)` → `dos-law-api` / `verifyCitation`.
   - **Nhánh Mã HS/FTA (`lookup_mode = hs_tariff`):** `Tra cứu mã HS (/hs-codes)` → `dos-law-api` / `searchHsCodes`; `Chi tiết thuế suất HS/FTA (/hs-codes/{code})` → `dos-law-api` / `getHsCodeDetail`.
   - **Nhánh TTHC DVCQG (`lookup_mode = tthc`):** `Tra cứu TTHC DVCQG (/procedures)` → `dos-law-api` / `searchProcedures`; `Chi tiết TTHC & drift (/procedures/{codeOrSlug})` → `dos-law-api` / `getProcedure`.
   - **Các node LLM:** chọn nhà cung cấp/mô hình LLM đã cấu hình (ví dụ `gpt-4o-mini`, `claude-sonnet`, hoặc `gemini-2.5-flash`) với `temperature: 0.1` để tránh trôi trích dẫn.
4. Nhấn **Preview** (hoặc **Publish**) và thử các câu hỏi gợi ý sẵn trên cả 3 chế độ `law`, `hs_tariff`, `tthc` cùng mốc ngày `as_of_date` (`YYYY-MM-DD`).

---

## Bước 3: Cấu hình Bộ 22 Công cụ MCP (`dos-law-api-22tools` & 4 DSL chuyên ngành)

Cả 4 tệp DSL chuẩn **22 công cụ MCP** (`hs-fta-customs-co-workflow.dsl.yml`, `tthc-dvcqg-drift-monitor.dsl.yml`, `einvoice-mst-risk-gate.dsl.yml`, và `regulatory-impact-precedents-templates.dsl.yml`) dùng `provider_id: dos-law-api-22tools` làm **giá trị giữ chỗ (placeholder)**. Do Dify định giải Custom API Tool theo **`ApiToolProvider.id`** được sinh ra và lưu trong từng workspace (không dựa trên tên hiển thị `provider_name`), việc đặt trùng tên hiển thị **không** tự liên kết node tool:

1. Vào **Tools → Custom → Create Custom Tool**.
2. Đặt **Name** là **`dos-law-api-22tools`** (nhãn hiển thị khuyến nghị).
3. Dán toàn bộ nội dung [`dos-law-openapi-22tools.yaml`](./dos-law-openapi-22tools.yaml) (`OpenAPI 3.0.3`, đủ 22 thao tác tương đương MCP: 17 Miễn phí + 5 Trả phí + `/hs-codes/calculate`).
4. Cấu hình **Authentication Method:** `API Key` → `Bearer` → Header `Authorization` → khóa `dos_sk_...` từ [`app.dos.ai`](https://app.dos.ai), sau đó nhấn **Save**.
5. Nếu dùng trực tiếp Streamable HTTP MCP (`MCP-Protocol-Version: 2025-03-26`), import [`dos-law-mcp-22tools-connector.yaml`](./dos-law-mcp-22tools-connector.yaml) trỏ tới `https://api.dos.ai/mcp/law` và cấu hình biến bí mật `DOS_API_KEY`.
6. Import từng tệp trong 4 DSL chuyên ngành qua **Studio → Import DSL File**, **gán lại (rebind) từng node Tool trong Dify Studio sang Custom Tool `dos-law-api-22tools` vừa tạo** *(hoặc thay `provider_id: dos-law-api-22tools` bằng `ApiToolProvider.id` đã lưu trong workspace trước khi import)*, kiểm tra biến bí mật `DOS_API_KEY` trong phần Environment Variables rồi nhấn **Preview** hoặc **Publish**.

---

## Quy tắc Chống Bịa đặt, Nguồn gốc & Miễn trừ Trách nhiệm

- **Cổng từ chối an toàn (Fail-Closed):** Cả 3 nhánh (`law`, `hs_tariff`, `tthc`) đều có cổng `if-else` chuyển thẳng tới thông báo từ chối an toàn mà không gọi LLM khi `confidence == "insufficient_evidence"` hoặc không tìm thấy dữ liệu xác thực.
- **Nguồn gốc `https://dichvucong.gov.vn/` & xử lý trôi căn cứ pháp lý:** Với truy vấn TTHC, quy trình kiểm tra URL nguồn `https://dichvucong.gov.vn/` và cờ boolean `has_drift_alert === true` / `legal_bases[].drift_alert === true` kèm `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) và `drift_message`. Khi phát hiện trôi căn cứ, trợ lý bắt buộc cảnh báo fail-closed và không trình bày căn cứ hết hiệu lực như quy định đang áp dụng.
- **Nguồn mức `silver` & cảnh báo:** System prompt yêu cầu giữ nguyên `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date`, `valid_range` và `official_url`, đồng thời cảnh báo khi nguồn ở mức `silver`.
- **Miễn trừ trách nhiệm song ngữ & cảnh báo VBHN bắt buộc:** Không phải tư vấn pháp lý hoặc thuế (Not legal or tax advice). Văn bản hợp nhất (VBHN) chỉ để tham khảo, KHÔNG thay thế Luật/Nghị định/Thông tư gốc đang có hiệu lực — luôn đối chiếu trên cổng thông tin nhà nước chính thức (`https://vbpl.vn`, `https://dichvucong.gov.vn/`).
- **Bảo mật:** Không lưu cứng khóa `dos_sk_...` trong tệp `.dsl.yml`, `.yaml` hay prompt — luôn lưu khóa trong Custom Tool Authentication của Dify hoặc biến môi trường bí mật `DOS_API_KEY`, và không bao giờ truyền định danh tenant từ phía client vào `subscribe_changes` hay `assess_regulatory_impact`.
