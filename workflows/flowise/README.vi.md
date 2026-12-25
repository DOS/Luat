# Hướng dẫn Import Flowise Agentflow & Custom Tools (`api.dos.ai`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · **Workflows:** [Tiếng Việt](../README.vi.md) | [English](../README.md)

Bộ mẫu **Flowise** sẵn sàng import để kết nối tới **DOS Legal Core (`v0.40.0+` — 37 REST / 22 MCP)** qua **REST v1 ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp))** và **Streamable HTTP MCP `2025-03-26` (`https://api.dos.ai/mcp/law`)** chỉ với 1 API key `dos_sk_...` lấy từ [`app.dos.ai`](https://app.dos.ai).

> **Miễn trừ trách nhiệm:** Không phải tư vấn pháp lý hoặc thuế. Các mẫu Flowise này chỉ mang tính tham khảo chung về pháp luật, hóa đơn điện tử, hải quan và TTHC Việt Nam. Luôn đối chiếu văn bản quy phạm pháp luật gốc trên cổng thông tin nhà nước chính thức (`https://vbpl.vn`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`) và tham vấn luật sư hoặc chuyên gia thuế có chứng chỉ. *(Not legal or tax advice.)*

---

## Danh sách Mẫu có sẵn

| Tệp mẫu | Mô tả |
|---|---|
| [`dos-law-mcp-22tools-agentflow.json`](./dos-law-mcp-22tools-agentflow.json) | **Flowise Agentflow V2 đủ 22 công cụ MCP `2025-03-26`** (`Start` → `CustomFunction` định tuyến precheck 5 nhóm nghiệp vụ → cổng `Condition` 3 nhánh `ALLOW` / `WARN` / `HOLD` → 2 Agent gắn Streamable HTTP MCP `2025-03-26` tại `https://api.dos.ai/mcp/law` + nhánh từ chối fail-closed `HOLD`): kiểm tra ngưỡng không dùng tiền mặt `5,000,000 VND` theo Luật `48/2024/QH15` (`2025-07-01`), lộ trình Nghị định `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP`, `#545` Nghị định `01/2021/NĐ-CP` → `168/2025/NĐ-CP`, mã DVCQG chuẩn (`1.001193`, `1.004602`, `2.002043`), tách bạch VBHN và xác thực bằng biến bí mật `$vars.DOS_API_KEY`. |
| [`dos-law-custom-tools-22tools.json`](./dos-law-custom-tools-22tools.json) | **Bộ Flowise Custom Tools đủ 22 công cụ (`Tool[]`)** khớp **1:1** với `mcp/tools.json` (**17 Free + 5 Paid**) trỏ đúng các tuyến REST v1 chuẩn tại `https://api.dos.ai/v1/law`, ưu tiên đọc biến bí mật `$vars.DOS_API_KEY` (fallback sang `process.env.DOS_API_KEY`), gắn quyết định `ALLOW` / `WARN` / `HOLD`, cảnh báo VBHN và miễn trừ song ngữ EN/VI. |
| [`vn-legal-agentflow.json`](./vn-legal-agentflow.json) | Sơ đồ **Flowise Agentflow V2** tương thích ngược: `Start` → `Custom Function (POST https://api.dos.ai/v1/law/search)` → `Condition (status == GROUNDED)` → `Agent` gắn Streamable HTTP MCP (`https://api.dos.ai/mcp/law` — 22 công cụ MCP gồm mã HS/FTA & TTHC DVCQG) kèm nhánh `DirectReply` từ chối an toàn. |
| [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) | Bộ **Flowise Custom Tool 8 công cụ** tương thích ngược (`Tool[]`): `search_laws`, `verify_citation`, `check_effectiveness`, `get_law_as_of`, `search_hs_codes`, `get_hs_code_detail`, `search_procedures`, và `get_procedure` gọi `https://api.dos.ai/v1/law` và đọc `process.env.DOS_API_KEY` (có fallback sang `$vars.DOS_API_KEY`). |

---

## Bước 1: Cấu hình `DOS_API_KEY` trong Flowise

- **Biến toàn cục Flowise (`$vars.DOS_API_KEY` — Chính cho `dos-law-mcp-22tools-agentflow.json`, `dos-law-custom-tools-22tools.json` và `vn-legal-agentflow.json`):** Mở **Flowise → Variables → Add Variable**, đặt **Name** là `DOS_API_KEY`, **Type** là `Static`, rồi dán khóa `dos_sk_...` từ [`app.dos.ai`](https://app.dos.ai). *(Cả node `customMCP` lẫn trọn bộ 22 công cụ trong `dos-law-custom-tools-22tools.json` đều ưu tiên đọc `$vars.DOS_API_KEY`; không bao giờ commit khóa thật vào file JSON.)*
- **Biến môi trường (`process.env.DOS_API_KEY` — Dự phòng & Docker Self-Hosted):** Khai báo `DOS_API_KEY="dos_sk_<your_key>"` trong môi trường máy chủ Flowise (self-hosted/Docker) cho [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) và làm nguồn dự phòng cho bộ 22 công cụ. *(Trên bản Flowise `NodeVM` cũ chưa có `fetch` toàn cục, hãy bật thêm `TOOL_FUNCTION_EXTERNAL_DEP=node-fetch`.)*

---

## Bước 2: Import Bộ Custom Tools (`dos-law-custom-tools-22tools.json` hoặc bản 8 công cụ `dos-law-custom-tools.json`)

1. Trong Flowise, mở **Settings → Import** (hoặc Workspace **Import**) và tải lên [`dos-law-custom-tools-22tools.json`](./dos-law-custom-tools-22tools.json) để dùng trọn bộ **22 công cụ** (hoặc [`dos-law-custom-tools.json`](./dos-law-custom-tools.json) cho bộ 8 công cụ gọn).
   - *Cách thay thế (Tạo từng tool):* Mở **Tools → Create** và sao chép `name`, `description`, `schema` và đoạn mã JavaScript `func` của từng công cụ từ tệp JSON.
2. Kiểm tra đủ **22 công cụ** (`17 Free` + `5 Paid`) xuất hiện trong **Tools** (khớp 1:1 với `mcp/tools.json`):
   - **Free (17):** `search_laws` (`POST /search`), `get_article` (`GET /article`), `get_law_as_of` (`GET /as-of`), `check_effectiveness` (`POST /effectiveness`), `compare_versions` (`POST /compare`), `get_related_laws` (`POST /related`), `get_recent_changes` (`POST /recent-changes`), `get_wiki_topic` (`POST /wiki/topics`), `verify_citation` (`POST /citations/verify`), `search_precedents` (`GET /case-law`), `get_precedent` (`GET /case-law/{slug}`), `search_templates` (`GET /templates`), `get_template` (`GET /templates/{id}`), `search_hs_codes` (`GET /hs-codes`), `get_hs_tariff` (`GET /hs-codes/{code}`; tên cũ bản 8 công cụ: `get_hs_code_detail`), `search_procedures` (`GET /procedures`), `get_procedure` (`GET /procedures/{codeOrSlug}`).
   - **Paid (5):** `check_obligations` (`POST /compliance/obligations`), `subscribe_changes` (`POST /watch/subscriptions`), `assess_regulatory_impact` (`POST /compliance/impact`), `check_business_risk` (`POST /risk/lookup`), `check_invoice_vendor_risk` (`POST /risk/invoice-check`).
3. Đảm bảo đã cấu hình biến bí mật `$vars.DOS_API_KEY` (hoặc `process.env.DOS_API_KEY`) trước khi thử nghiệm.

---

## Bước 3: Import Agentflow 22 công cụ MCP (`dos-law-mcp-22tools-agentflow.json` hoặc `vn-legal-agentflow.json`)

1. Trong Flowise, mở **Agentflows → Add New**.
2. Nhấn biểu tượng **Settings (bánh răng) → Load Agentflow** ở góc trên bên phải và chọn [`dos-law-mcp-22tools-agentflow.json`](./dos-law-mcp-22tools-agentflow.json) (khuyên dùng cho đủ 22 công cụ với cổng `ALLOW`/`WARN`/`HOLD`) hoặc [`vn-legal-agentflow.json`](./vn-legal-agentflow.json).
3. Kiểm tra các node trên sơ đồ:
   - **`DOS 22-Tool Intent & Fail-Closed Precheck` (`CustomFunction`):** đọc `$vars.DOS_API_KEY` (fallback `process.env.DOS_API_KEY`), định tuyến tra cứu pháp luật, rủi ro hóa đơn/MST (Luật `48/2024/QH15` ngưỡng `5,000,000 VND` từ `2025-07-01`; Nghị định `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP`), TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`; `#545` Nghị định `01/2021/NĐ-CP` → `168/2025/NĐ-CP`), biểu thuế HS/FTA, biểu mẫu và án lệ, tách bạch VBHN khỏi văn bản gốc và trả về `decision: "ALLOW" | "WARN" | "HOLD"`.
   - **`Fail-Closed Gate (ALLOW / WARN / HOLD)` (`Condition`):** chuyển `output-0` (`ALLOW`) tới Agent MCP chính, `output-1` (`WARN`) tới Agent MCP chế độ cảnh báo Drift/VBHN/ngưỡng 5 triệu VNĐ, và `Else` (`output-2` / `HOLD`) tới nhánh từ chối an toàn fail-closed.
   - **MCP Agents:** gắn credential mô hình LLM (`temperature: 0.1`), nhấn **Refresh Available Actions** trên `customMCP` (`https://api.dos.ai/mcp/law`, `MCP-Protocol-Version: 2025-03-26`, `Authorization: Bearer {{$vars.DOS_API_KEY}}`) — hoặc gắn 22 Custom Tools vừa import nếu môi trường chặn MCP ra ngoài.
4. Nhấn **Save**, mở khung chat và thử hỏi:
   - `"Kiểm tra rủi ro hóa đơn MST 0101234567 trị giá 8,500,000 VND ngày 2026-07-01 theo Luật 48/2024/QH15 và Nghị định 254/2026/NĐ-CP"`
   - `"Thủ tục hành chính 2.002043 tại ngày 2026-07-01 có trôi hiệu lực Nghị định 01/2021/NĐ-CP -> 168/2025/NĐ-CP không?"`
   - `"Tra cứu mã HS 09012110 và thuế suất ưu đãi MFN/EVFTA tại ngày 2026-07-01"`
   - `"So sánh Điều 10 Nghị định 123/2020/NĐ-CP giữa 2025-01-01 và 2026-07-01"`

---

## Quy tắc Chống Bịa đặt, Tách bạch VBHN, Nguồn gốc & Bảo mật

- **Cổng chặn Fail-Closed `ALLOW` / `WARN` / `HOLD`:** Cả cổng `CustomFunction` + `Condition` lẫn system prompt đều chặn trả lời khi `confidence == "insufficient_evidence"`, nhà cung cấp rủi ro/chưa xác thực, hoặc nguồn DVCQG không hợp lệ, đồng thời bắt buộc đối chiếu `verify_citation` kèm Canonical URI (`node_uri`), `version_id`, `effectiveness_at_date`, `valid_range` và `official_url`.
- **Tách bạch VBHN (Văn bản hợp nhất):** VBHN chỉ mang tính tham khảo kỹ thuật, KHÔNG phải văn bản quy phạm pháp luật gốc — luôn dẫn Luật, Nghị định, Thông tư sửa đổi/thay thế gốc.
- **Nguồn gốc DVCQG & cảnh báo trôi căn cứ `#545`:** `search_procedures`, `get_procedure` và system prompt xác minh URL nguồn `https://dichvucong.gov.vn/` và phát hiện `has_drift_alert === true` / `legal_bases[].drift_alert === true` (bao gồm Nghị định `01/2021/NĐ-CP` → `168/2025/NĐ-CP` từ `2025-07-01`) kèm `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`).
- **Miễn trừ trách nhiệm song ngữ VI/EN bắt buộc:** Không phải tư vấn pháp lý hoặc thuế (*Not legal or tax advice*). Cả tiếng Việt và tiếng Anh đều được đính kèm trong mọi tool, system prompt và nhánh từ chối.
- **Không lưu khóa cứng & cô lập tổ chức:** Luôn đọc khóa từ biến bí mật `$vars.DOS_API_KEY` (hoặc `process.env.DOS_API_KEY`); `tenant_org_id` luôn được xác định phía server trên `api.dos.ai`, không bao giờ truyền trong payload.
