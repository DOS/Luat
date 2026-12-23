# Hướng dẫn Import Flowise Agentflow & Custom Tools (`api.dos.ai`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · **Workflows:** [Tiếng Việt](../README.vi.md) | [English](../README.md)

Bộ mẫu **Flowise** sẵn sàng import để kết nối tới **DOS Legal Core (`v0.40.0+` — 37 REST / 22 MCP)** qua **REST v1 ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** và **Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)** chỉ với 1 API key `dos_sk_...` lấy từ [`app.dos.ai`](https://app.dos.ai).

---

## Danh sách Mẫu có sẵn

| Tệp mẫu | Mô tả |
|---|---|
| [`vn-legal-agentflow.json`](./vn-legal-agentflow.json) | Sơ đồ **Flowise Agentflow V2** sẵn sàng import: `Start` → `Custom Function (POST https://api.dos.ai/v1/law/search)` → `Condition (status == GROUNDED)` → `Agent` gắn Streamable HTTP MCP (`https://api.dos.ai/mcp/law` — 22 công cụ MCP gồm mã HS/FTA & TTHC DVCQG) với system prompt chống bịa đặt trích dẫn, xác minh nguồn `https://dichvucong.gov.vn/`, xử lý fail-closed trôi căn cứ pháp lý và miễn trừ trách nhiệm song ngữ VI/EN (hoặc nhánh `DirectReply` từ chối an toàn khi thiếu căn cứ). |
| [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) | Bộ **Flowise Custom Tool** (`Tool[]`) định nghĩa **8 công cụ**: `search_laws`, `verify_citation`, `check_effectiveness`, `get_law_as_of`, `search_hs_codes`, `get_hs_code_detail`, `search_procedures`, và `get_procedure` gọi `https://api.dos.ai/v1/law` và đọc `process.env.DOS_API_KEY` (có fallback sang `$vars.DOS_API_KEY`). |

---

## Bước 1: Cấu hình `DOS_API_KEY` trong Flowise

- **Biến toàn cục Flowise (`$vars.DOS_API_KEY` — Bắt buộc cho MCP trong `vn-legal-agentflow.json`):** Mở **Flowise → Variables → Add Variable**, đặt **Name** là `DOS_API_KEY`, **Type** là `Static`, rồi dán khóa `dos_sk_...` từ [`app.dos.ai`](https://app.dos.ai). *(Node `customMCP` trong `vn-legal-agentflow.json` đọc `Bearer {{$vars.DOS_API_KEY}}` từ Flowise Variables; không bao giờ commit khóa thật vào file JSON.)*
- **Biến môi trường (`process.env.DOS_API_KEY` — Khuyên dùng cho Custom Tools):** Khai báo `DOS_API_KEY="dos_sk_<your_key>"` trong môi trường máy chủ Flowise (self-hosted/Docker) cho [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) và bước kiểm tra `Custom Function` (cả hai cũng tự fallback sang `$vars.DOS_API_KEY`). *(Trên bản Flowise `NodeVM` cũ chưa có `fetch` toàn cục, hãy bật thêm `TOOL_FUNCTION_EXTERNAL_DEP=node-fetch`.)*

---

## Bước 2: Import Bộ Custom Tools (`dos-law-custom-tools.json`)

1. Trong Flowise, mở **Settings → Import** (hoặc Workspace **Import**) và tải lên tệp [`dos-law-custom-tools.json`](./dos-law-custom-tools.json).
   - *Cách thay thế (Tạo từng tool):* Mở **Tools → Create** và sao chép `name`, `description`, các trường `schema` và đoạn mã JavaScript `func` của từng công cụ từ [`dos-law-custom-tools.json`](./dos-law-custom-tools.json).
2. Kiểm tra đủ **8 công cụ** xuất hiện trong mục **Tools**:
   - `search_laws` → `POST https://api.dos.ai/v1/law/search`
   - `verify_citation` → `POST https://api.dos.ai/v1/law/citations/verify`
   - `check_effectiveness` → `POST https://api.dos.ai/v1/law/effectiveness`
   - `get_law_as_of` → `GET https://api.dos.ai/v1/law/as-of`
   - `search_hs_codes` → `GET https://api.dos.ai/v1/law/hs-codes` (mã HS 2/4/6/8 chữ số trên 21 biểu thuế)
   - `get_hs_code_detail` → `GET https://api.dos.ai/v1/law/hs-codes/{code}` (thuế suất MFN/FTA/VAT/SCT, mẫu C/O, căn cứ Nghị định)
   - `search_procedures` → `GET https://api.dos.ai/v1/law/procedures` (7.145 TTHC đồng bộ từ `https://dichvucong.gov.vn/`)
   - `get_procedure` → `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (thành phần hồ sơ, lệ phí, nguồn `https://dichvucong.gov.vn/` và cảnh báo `has_drift_alert` / `legal_bases[].drift_alert`)
3. Đảm bảo `DOS_API_KEY` đã có trong `process.env.DOS_API_KEY` (hoặc `$vars.DOS_API_KEY`) trước khi thử nghiệm.

---

## Bước 3: Import Agentflow Pháp lý Việt Nam (`vn-legal-agentflow.json`)

1. Trong Flowise, mở **Agentflows → Add New**.
2. Nhấn biểu tượng **Settings (bánh răng) → Load Agentflow** ở góc trên bên phải và chọn [`vn-legal-agentflow.json`](./vn-legal-agentflow.json).
3. Kiểm tra các node trên sơ đồ:
   - **`DOS Law Search Precheck (POST /v1/law/search)`:** tự động mã hóa JSON an toàn cho `{{ question }}`, đọc `process.env.DOS_API_KEY` (hoặc `$vars.DOS_API_KEY`), tra cứu trước `EvidencePack` và trả `"FAIL_CLOSED"` nếu gặp lỗi HTTP hoặc `confidence == "insufficient_evidence"`.
   - **`Cổng kiểm tra căn cứ (Fail-Closed)`:** chỉ chuyển nhánh `output-0` khi precheck trả `"status":"GROUNDED"`, còn lại đi thẳng nhánh `Else` (`output-1`) tới **`Từ chối an toàn (Thiếu căn cứ)`**.
   - **`Trợ lý Pháp lý Việt Nam (DOS/Luat)`:** gắn credential mô hình LLM (ví dụ `gpt-4o-mini`, `claude-sonnet`, hoặc `gemini-2.5-flash`) với `temperature: 0.1`, sau đó nhấn **Refresh Available Actions** trên công cụ **`customMCP`** (`https://api.dos.ai/mcp/law` — 22 công cụ MCP gồm `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`) — hoặc gắn 8 Custom Tools vừa import nếu môi trường Flowise chặn MCP ra ngoài.
4. Nhấn **Save**, mở khung chat và thử hỏi:
   - `"Quy định về hóa đơn điện tử khởi tạo từ máy tính tiền hiện hành là gì?"`
   - `"Kiểm tra hiệu lực của Điều 10 Nghị định 123/2020/NĐ-CP tại ngày 2026-07-01"`
   - `"Tra cứu mã HS 09012110 và thuế suất ưu đãi MFN/EVFTA tại ngày 2026-07-01"`
   - `"Thủ tục hành chính đăng ký thành lập doanh nghiệp (TTHC DVCQG) có căn cứ nào bị trôi hiệu lực không?"`

---

## Quy tắc Chống Bịa đặt, Nguồn gốc & Bảo mật

- **Chặn từ chối an toàn (Fail-Closed):** Cả cổng `Custom Function` + `Condition` lẫn system prompt đều chặn trả lời khi `confidence == "insufficient_evidence"`, đồng thời bắt buộc đối chiếu `verify_citation` kèm Canonical URI (`node_uri`), `version_id`, `effectiveness_at_date`, `valid_range` và `official_url`.
- **Nguồn gốc DVCQG & cảnh báo trôi căn cứ pháp lý:** `search_procedures`, `get_procedure` và system prompt xác minh URL nguồn `https://dichvucong.gov.vn/` và phát hiện cờ boolean `has_drift_alert === true` / `legal_bases[].drift_alert === true` kèm `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) và `drift_message` để không trình bày căn cứ đã hết hiệu lực như quy định đang áp dụng.
- **Miễn trừ trách nhiệm song ngữ VI/EN bắt buộc:** System prompt và nhánh từ chối bắt buộc đính kèm thông báo miễn trừ trách nhiệm không thay thế tư vấn chuyên nghiệp bằng cả tiếng Việt và tiếng Anh.
- **Không lưu khóa cứng & cô lập tổ chức:** Luôn đọc khóa từ `process.env.DOS_API_KEY` hoặc `$vars.DOS_API_KEY`; `tenant_org_id` luôn được xác định phía server trên `api.dos.ai`, không bao giờ truyền trong payload.
