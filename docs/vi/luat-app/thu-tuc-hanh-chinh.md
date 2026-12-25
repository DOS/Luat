# Tra cứu Thủ tục hành chính Việt Nam (*TTHC — 7.145 thủ tục DVCQG*)

Luat.app lập chỉ mục **7.145 Thủ tục hành chính chính thức (TTHC)** đồng bộ từ Cổng Dịch vụ công Quốc gia (`https://dichvucong.gov.vn/`) và liên kết tất định với kho văn bản quy phạm pháp luật song thời (VBQPPL), giúp người dân, doanh nghiệp, bộ phận pháp chế và AI Agent tra cứu thành phần hồ sơ, lệ phí, thời hạn giải quyết, trình tự thực hiện, biểu mẫu đính kèm và **Cảnh báo độ trễ căn cứ pháp lý (*Legal-Basis Drift Alerts*)** tại đúng ngày `as_of_date`.

> **Lưu ý:** Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức, Cổng Dịch vụ công Quốc gia (`https://dichvucong.gov.vn/`) và tham khảo luật sư hoặc chuyên gia trước khi thực hiện thủ tục.

---

## 1. Phạm vi DVCQG & Cảnh báo Độ trễ Căn cứ Pháp lý (*Legal-Basis Drift Alerts*)

Mỗi thủ tục trả về từ Luat.app và DOS Legal Core API đều gắn chặt nguồn DVCQG chuẩn (`source_url` bắt đầu bằng `https://dichvucong.gov.vn/`), cấp thực hiện (`is_ministry`, `is_province`, `is_ward`, `is_other_agency`), trạng thái trực tuyến (`is_full_process`, `is_non_territorial`, `is_offline_only`) và đánh giá hiệu lực văn bản căn cứ:

- **Cấp thực hiện (`level`):** `ministry` (cấp Bộ), `province` (cấp Tỉnh/Thành phố) và `ward` (cấp Xã/Phường).
- **Cảnh báo độ trễ căn cứ pháp lý (`has_drift_alert`, `legal_bases[].drift_alert`):** Bất cứ khi nào VBQPPL căn cứ gắn `doc_uri` không còn hiệu lực toàn phần tại ngày `as_of_date`, hệ thống tự động gắn cờ `drift_severity`:
  - `expired` — Văn bản căn cứ pháp lý đã hết hiệu lực.
  - `partially_repealed` — Văn bản căn cứ pháp lý đã hết hiệu lực một phần.
  - `amended` — Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung.
  - `not_yet_effective` — Văn bản căn cứ pháp lý chưa có hiệu lực tại `as_of_date`.
- **Hồ sơ & Quy trình cấu trúc:** `execution_methods[]` (hình thức nộp, thời hạn giải quyết `processing_time`, lệ phí `fees[]`), `execution_steps[]`, `execution_cases[]` kèm `profile_components[]` (bản chính, bản sao, bắt buộc, tệp mẫu), `requirements_and_conditions`, `results[]` và `attachments[]`.

---

## 2. Truy cập qua REST API v1 & MCP (Gói Miễn phí)

Tra cứu Thủ tục hành chính (TTHC) thuộc **nhóm đọc miễn phí (`AccessFreeRead`)** trên cả REST API v1 và Streamable HTTP MCP:

- **REST API v1 (`https://api.dos.ai/v1/law`):**
  - `GET /procedures` — Tìm kiếm 7.145 thủ tục DVCQG theo từ khóa/mã thủ tục (`q`), cấp thực hiện `level` (`ministry|province|ward`), mã cơ quan ban hành (`agency_code`), lĩnh vực (`category`), dịch vụ công trực tuyến toàn trình (`full_process`), `page` và `page_size`.
  - `GET /procedures/{codeOrSlug}` — Lấy chi tiết TTHC theo mã DVCQG chuẩn (vd: `2.002043.H26`) hoặc slug, kèm tham số `as_of_date` (`YYYY-MM-DD`) để kiểm tra cảnh báo độ trễ căn cứ pháp lý theo thời điểm.
- **Công cụ MCP 2025-03-26 (`https://api.dos.ai/mcp/law`):**
  - `search_procedures` — Tìm kiếm TTHC trên 7.145 thủ tục DVCQG (miễn phí, chỉ đọc).
  - `get_procedure` — Lấy đầy đủ thành phần hồ sơ, lệ phí, trình tự, tệp đính kèm và cảnh báo độ trễ căn cứ pháp lý (miễn phí, chỉ đọc).
- **8 SDK Chính thức (Zero-Dependency) & Đồng bộ 7/7 CLI `dos-law-check procedures`:** Có sẵn trên TypeScript (`@dos.ai/law`), Python (`dos-law` sync & async), Go, PHP, .NET, Java, Rust và Ruby (`dos-law` gem, `v0.51.0`), với 7/7 CLI hỗ trợ đầy đủ `dos-law-check procedures` (`--validate-code`, `search`, `detail`, `--mock`).
- **Hệ sinh thái Starter, Office & Tự động hóa No-Code (`v0.51.0`):**
  - **Microsoft Word Add-in & Google Docs Add-on Starters (`examples/word-addin/`, `examples/google-docs-addon/`):** Bảng công cụ pháp chế doanh nghiệp kiểm chứng trích dẫn hợp đồng, nhận diện VBHN, Playbook & checklist redline, tra cứu rủi ro MST/HS/FTA và tra cứu TTHC DVCQG.
  - **5 Chat Bot (`/thutuc` / `/luat thutuc`):** Zalo OA, Slack/Lark, Telegram, Discord và Microsoft Teams.
  - **3 Extension:** Chrome/Edge Browser Extension, VS Code Extension và Raycast Extension tự động nhận diện URL `https://dichvucong.gov.vn/` và tra cứu TTHC.
  - **Kịch bản 7, Bảng tính & 3 Bộ Workflow No-Code:** Kịch bản 7 trên Bruno/Postman/Insomnia (`07-admin-procedures-drift-audit`), hàm TTHC trên Google Sheets & Excel Office Scripts, cùng mẫu cảnh báo độ trễ TTHC cho n8n, Make.com và Zapier.
  - **Docs Portal TTHC Inspector Ngoại tuyến (`site/#tthc-inspector`):** Trình kiểm tra `ProcedureCodeOrSlug` và URL `https://dichvucong.gov.vn/` chạy 100% phía trình duyệt, kèm lệnh gọi REST & CLI `dos-law-check procedures`.
- **Agent Skill (`vn-admin-procedures`):** Cài đặt `npx skills add DOS/Luat --skill vn-admin-procedures` để bắt buộc kiểm chứng nguồn `https://dichvucong.gov.vn/`, cảnh báo độ trễ căn cứ pháp lý theo `as_of_date` và nguyên tắc fail-closed.

## Tài liệu liên quan

- [REST API v1 (37 Operations)](../ecosystem/rest-api-v1.md)
- [Tài liệu 22 công cụ MCP (`MCP 2025-03-26`)](../mcp-tools.md)
- [8 SDK chính thức & CLI `dos-law-check`](../ecosystem/sdks.md)
- [AI Connectors & 16 Agent Skills (`vn-admin-procedures`)](../ecosystem/ai-connectors-and-skills.md)
