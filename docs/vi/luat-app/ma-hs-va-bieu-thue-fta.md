# Tra cứu Mã HS & Biểu thuế XNK – FTA Việt Nam

Luat.app lập chỉ mục chính thức **Danh mục hàng hóa xuất khẩu, nhập khẩu Việt Nam (Mã HS 2/4/6/8 chữ số)** cùng **Biểu thuế XNK & 16 Biểu thuế ưu đãi đặc biệt FTA theo thời điểm (`as_of`)** căn cứ Thông tư 31/2022/TT-BTC, Nghị định 26/2023/NĐ-CP và các Nghị định biểu thuế FTA của Chính phủ, giúp doanh nghiệp XNK, đại lý hải quan, phần mềm ERP và AI Agent tra cứu và tính thuế tất định, có trích dẫn văn bản gốc.

---

## 1. 21 Chế độ Thuế chuẩn & Nguồn Văn bản Pháp lý

Mỗi mức thuế suất trả về từ Luat.app và DOS Legal Core API đều gắn chặt khoảng hiệu lực (`valid_range`), mẫu C/O áp dụng (`co_form`) và văn bản Nghị định gốc (`source_doc_uri`, `source_url`):

- **5 Biểu thuế cơ bản & nội địa:** `MFN` (Nhập khẩu ưu đãi), `NORMAL` (Nhập khẩu thông thường), `EXPORT` (Xuất khẩu), `VAT` (Thuế GTGT), và `SCT` (Thuế Tiêu thụ đặc biệt).
- **16 Biểu thuế ưu đãi đặc biệt FTA:** `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, và `VIFTA`.
- **Liên kết nguồn chính phủ (`source_url`):** Chỉ chấp nhận URL `https://` trên tên miền cơ quan nhà nước chính thức (`*.gov.vn`, `vbpl.vn`, hoặc `quochoi.vn`).
- **Phân cấp 4 tầng (`level: 2 | 4 | 6 | 8`):** Trả đầy đủ cây phân cấp `breadcrumb[]` và mã con `children[]` từ Chương 2 số (`09`) tới dòng thuế quốc gia 8 số (`09012110` / `0901.21.10`).

---

## 2. Công cụ Tính Thuế Nhập khẩu, TTĐB & GTGT Tất định

`POST https://api.dos.ai/v1/law/hs-codes/calculate` ước tính tất định chi phí nhập khẩu bằng VND từ mã HS, trị giá CIF (`VND` hoặc `USD` kèm `exchange_rate_vnd`), chế độ thuế `regime` và ngày hiệu lực `as_of` (`YYYY-MM-DD`):

| Trường kết quả | Ý nghĩa |
|---|---|
| `cif_value_vnd` | Trị giá hải quan CIF quy đổi sang VND |
| `import_duty_rate_pct` / `import_duty_vnd` | Thuế suất nhập khẩu (%) và tiền thuế nhập khẩu (VND) |
| `sct_rate_pct` / `sct_vnd` | Thuế suất và tiền Thuế Tiêu thụ đặc biệt (VND, nếu áp dụng) |
| `vat_rate_pct` / `vat_vnd` | Thuế suất và tiền Thuế GTGT (VND) |
| `total_tax_vnd` | Tổng tiền thuế phải nộp (NK + TTĐB + GTGT) |
| `landed_cost_vnd` | Tổng chi phí nhập khẩu (`cif_value_vnd + total_tax_vnd`) |
| `co_form` & `source_doc_uri` | Mẫu C/O cần xuất trình (vd: `EUR.1 / REX`, `Form D`) và Canonical URI Nghị định gốc |

---

## 3. Truy cập qua REST API v1 & MCP (Gói Miễn phí)

Tra cứu Mã HS & Biểu thuế FTA thuộc **nhóm đọc miễn phí (`AccessFreeRead`)** trên cả REST API v1 và Streamable HTTP MCP:

- **REST API v1 (`https://api.dos.ai/v1/law`):**
  - `GET /hs-codes` — Tìm kiếm theo mô tả hàng hóa hoặc tiền tố mã HS (`q`), `chapter` (`00..99`), `level` (`2|4|6|8`), `regime` (21 biểu thuế), `as_of` / `as_of_date`, `page`, và `limit`.
  - `GET /hs-codes/{code}` — Lấy chi tiết đầy đủ `breadcrumb[]`, `children[]`, toàn bộ `rates[]` có hiệu lực tại `as_of` và `best_preferential_rate`.
  - `POST /hs-codes/calculate` — Tính thuế nhập khẩu, TTĐB, GTGT và tổng chi phí nhập khẩu bằng VND.
- **Công cụ MCP 2025-03-26 (`https://api.dos.ai/mcp/law`):**
  - `search_hs_codes` — Tìm kiếm mã HS và mức thuế MFN / FTA tốt nhất (miễn phí, chỉ đọc).
  - `get_hs_tariff` — Lấy chi tiết phân cấp mã HS và đầy đủ biểu thuế theo thời điểm (miễn phí, chỉ đọc).
- **8 SDK Chính thức (Zero-Dependency):** Có sẵn trên TypeScript (`@dos.ai/law`), Python (`dos-law` sync & async), Go, PHP, .NET, Java, Rust và Ruby (`dos-law` gem, `v0.51.0`).
- **Đồng bộ 7/7 CLI Chính thức (`dos-law-check hs`):** Chạy `dos-law-check hs --normalize`, `dos-law-check hs search`, `dos-law-check hs detail` và `dos-law-check hs calc` trên đủ **7 CLI chính thức** (TypeScript, Python, Go, Rust, .NET, PHP và Java/Kotlin).
- **5 Chat Bot, 3 Extension, 2 ERP & 3 Bộ Workflow No-Code:** Hỗ trợ tra cứu Mã HS & Biểu thuế FTA (`/hs` / `/luat hs`) kèm khuyến cáo miễn trừ tư vấn pháp lý/thuế/chuyên môn trên Zalo OA, Slack/Lark, Telegram, Discord, Microsoft Teams, Chrome/Edge, VS Code, Raycast, MISA/Bravo ERP, Odoo 17/18 VN, n8n, Make.com và Zapier.
- **Docs Portal HS/FTA Inspector Ngoại tuyến (`site/#hs-fta-inspector`):** Trình chuẩn hóa Mã HS (`8471.30.20` -> `84713020`), tính thuế 21 biểu thuế FTA và tạo lệnh REST/CLI chạy 100% cục bộ trên trình duyệt (0 kết nối mạng).
- **Agent Skill (`vn-hs-tariff`):** Cài đặt `npx skills add DOS/Luat --skill vn-hs-tariff` để bắt buộc kiểm tra mốc ngày `as_of`, nhắc mẫu C/O (`co_form`), 21 biểu thuế và kiểm chứng Nghị định gốc.
- **Bảng tính & Bộ Kịch bản mẫu:** Sử dụng hàm Google Sheets (`=DOS_LAW_HS_SEARCH`, `=DOS_LAW_HS_DETAIL`, `=DOS_LAW_HS_CALCULATE`), hàm Excel Office Scripts HS và **Kịch bản 6** trên Postman/Insomnia/Bruno (`Tra cứu Mã HS & Biểu thuế FTA`).

## Tài liệu liên quan

- [REST API v1 (37 Operations)](../ecosystem/rest-api-v1.md)
- [Tài liệu 22 công cụ MCP (`MCP 2025-03-26`)](../mcp-tools.md)
- [8 SDK chính thức & CLI `dos-law-check`](../ecosystem/sdks.md)
- [AI Connectors & 16 Agent Skills (`vn-hs-tariff`)](../ecosystem/ai-connectors-and-skills.md)
