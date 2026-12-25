# Tự động hóa No-Code, Bảng tính & 3 GitHub Actions

Không cần viết backend riêng — đội ngũ pháp chế, kế toán, vận hành và DevOps có thể nhúng **DOS Legal Core** trực tiếp vào quy trình làm việc qua **4 nhóm nền tảng No-Code**, **Google Sheets / Excel Office Scripts** và **3 GitHub Actions tái sử dụng**.

---

## 1. 4 Nền tảng Tự động hóa No-Code / Low-Code

Toàn bộ mẫu workflow sẵn sàng import (JSON/YAML) nằm trong [`workflows/`](https://github.com/DOS/Luat/tree/main/workflows):

| Nền tảng | Thư mục mẫu | Kịch bản phổ biến |
|---|---|---|
| **n8n** | [`workflows/n8n/`](https://github.com/DOS/Luat/tree/main/workflows/n8n) · [`workflows/n8n/mcp-22tools/`](https://github.com/DOS/Luat/tree/main/workflows/n8n/mcp-22tools) | Nhận Legal Watch webhook (xác minh `HMAC-SHA256`), cộng bộ mẫu **22 công cụ `MCP 2025-03-26` + REST v1** cho Hải quan HS/FTA & C/O, giám sát độ trễ TTHC DVCQG & `#545`, cổng tiền ghi sổ Hóa đơn điện tử/MST (ngưỡng 5 triệu VNĐ) và Đánh giá tác động/Án lệ/Biểu mẫu (kèm hướng dẫn Header Auth n8n 2.x) |
| **Make.com** | [`workflows/make/`](https://github.com/DOS/Luat/tree/main/workflows/make) | Tự động kiểm tra rủi ro hóa đơn đầu vào (`HOLD` về Kế toán trưởng), cộng bộ blueprint **22 công cụ `MCP 2025-03-26` + REST v1** (`dos-law-mcp-22tools-connector`, `legal-templates-and-version-compare`) có cổng fail-closed, tách VBHN & kiểm chứng nguồn `.gov.vn`/`anle.toaan.gov.vn` |
| **Zapier** | [`workflows/zapier/`](https://github.com/DOS/Luat/tree/main/workflows/zapier) | Code Steps zero-dep kiểm chứng trích dẫn luật, tra cứu MST khách hàng mới trên CRM và đồng bộ bảng theo dõi |
| **Dify & Flowise** | [`workflows/dify/`](https://github.com/DOS/Luat/tree/main/workflows/dify) · [`workflows/flowise/`](https://github.com/DOS/Luat/tree/main/workflows/flowise) | Bộ mẫu **22 công cụ `MCP 2025-03-26` + REST v1** cho cả **Dify** (`dos-law-openapi-22tools.yaml`, `dos-law-mcp-22tools-connector.yaml`, 4 DSL gia cố kiểm tra `triggering_notices`/`confirmed_signals` & xác minh TTHC độc lập kèm hướng dẫn rebind `ApiToolProvider.id`) và **Flowise** (`dos-law-mcp-22tools-agentflow.json`, `dos-law-custom-tools-22tools.json`, cùng Chatbot Pháp chế nội bộ chống bịa đặt trích dẫn) |
| **Microsoft Power Automate & M365 Copilot** | [`examples/power-automate-copilot/`](https://github.com/DOS/Luat/tree/main/examples/power-automate-copilot) | Power Platform Custom Connector (`apiDefinition.swagger.json`, `apiProperties.json`), luồng duyệt hợp đồng SharePoint fail-closed và M365 Copilot Declarative Agent (10 thao tác chỉ đọc khớp schema `docs/openapi-v1.yaml`) |
| **Airtable Legal Register** | [`examples/airtable-legal-register/`](https://github.com/DOS/Luat/tree/main/examples/airtable-legal-register) | CLI Node.js 20+ & Airtable Scripting Extension đồng bộ văn bản, TTHC DVCQG và mã HS/FTA vào Airtable kèm chống trùng khóa chuẩn hóa và cảnh báo độ trễ căn cứ pháp lý |
| **Lark Base / Feishu Bitable Legal Register** | [`examples/lark-base-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/lark-base-legal-sync) | CLI Node.js 20+ không phụ thuộc ngoài đồng bộ văn bản pháp luật, TTHC DVCQG và mã HS/FTA vào Lark Base / Feishu Bitable với xác thực `tenant_access_token`, chống trùng khóa chuẩn hóa và cảnh báo độ trễ căn cứ pháp lý |
| **Confluence Cloud Legal Knowledge Base** | [`examples/confluence-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/confluence-legal-sync) | CLI Node.js 20+ không phụ thuộc ngoài đồng bộ văn bản pháp luật, TTHC DVCQG và mã HS/FTA thành trang XHTML storage-format trên Confluence Cloud (REST v2) kèm chống trùng khóa chuẩn hóa, cảnh báo độ trễ căn cứ pháp lý và `--offline` |
| **Jira Cloud & Linear Legal Watch Sync** | [`examples/jira-linear-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/jira-linear-legal-sync) | Máy chủ webhook & CLI batch Node.js 20+ xác minh `HMAC-SHA256` Legal Watch (cửa sổ ±300s, chống phát lại `delivery_id`, rào chắn SSRF/bí mật) và tự động tạo/cập nhật issue tuân thủ chống trùng trên Jira Cloud (REST v3) & Linear (GraphQL) |

---

## 2. Bảng tính không cần lập trình (Google Sheets & Excel)

### Google Sheets (`examples/google-sheets/`)
Cài đặt tập lệnh Apps Script từ [`examples/google-sheets/`](https://github.com/DOS/Luat/tree/main/examples/google-sheets) để dùng ngay các hàm công thức pháp lý ngay trong ô bảng tính:
- `=LUAT_TRA_CUU(query, domains, limit)` — tra cứu văn bản qua `POST /v1/law/search` (`domains` tùy chọn cách nhau bởi dấu phẩy, vd `"tax,einvoice"`; `limit` tùy chọn `1..50`, mặc định `3`).
- `=LUAT_HIEU_LUC(uriOrCitation, asOfDate)` — kiểm tra hiệu lực theo ngày qua `POST /v1/law/effectiveness` (`asOfDate` tùy chọn `YYYY-MM-DD`, mặc định hôm nay), trả về `Còn hiệu lực` / `Hết hiệu lực` / `Sửa đổi một phần` / `Chưa có hiệu lực`.
- `=LUAT_XAC_MINH(citation, asOfDate)` — xác minh trích dẫn hợp đồng hàng loạt qua `POST /v1/law/citations/verify` (`asOfDate` tùy chọn `YYYY-MM-DD`).
- `=DOS_LAW_TEMPLATES(query, sourceType, domain, asOfDate)` — tra cứu biểu mẫu pháp lý chính thức (`*.gov.vn` / `vbpl.vn` / `quochoi.vn`) qua `GET /v1/law/templates` kèm lọc URL nghiêm ngặt.
- `=DOS_LAW_CONTRACT_DOCX(curatedId, asOfDate)` — tra cứu hợp đồng mẫu tuyển chọn (`curated:<slug>`) qua `GET /v1/law/templates/{id}` kèm liên kết tải `.docx` ghim vào `https://api.dos.ai`.
- `=DOS_LAW_HS_TARIFF` / `=DOS_LAW_HS_SEARCH` / `=DOS_LAW_HS_DETAIL` / `=DOS_LAW_HS_CALCULATE` — tra cứu biểu thuế 21 FTA (EVFTA, ATIGA, CPTPP...), mẫu C/O và tính thuế nhập khẩu/TTĐB/GTGT theo CIF VND/USD (chặn cache khi `degraded`/`no-store`, mặc định múi giờ `Asia/Ho_Chi_Minh`).
- `=DOS_LAW_TTHC` / `=DOS_LAW_TTHC_SEARCH` / `=DOS_LAW_PROCEDURES` / `=DOS_LAW_PROCEDURE_DETAIL` — tra cứu TTHC DVCQG (`1.001193`, `1.004602`, `2.002043`) kèm cảnh báo độ trễ căn cứ pháp lý và lọc URL nghiêm ngặt theo `https://dichvucong.gov.vn/`.

### Microsoft Excel Office Scripts (`examples/excel-office-scripts/`)
Sử dụng `dos-law-excel.osts` (+ `dos-law-excel-core.mjs`) kết hợp luồng **Power Automate Secure Inputs** (`power-automate-hs-tthc-flow.example.json`) tại [`examples/excel-office-scripts/`](https://github.com/DOS/Luat/tree/main/examples/excel-office-scripts) để kiểm tra bảng kê hiệu lực, trích dẫn, biểu mẫu chính thức (`tra_cuu_bieu_mau`), hợp đồng mẫu `.docx` (`hop_dong_mau`), **tính thuế & tra cứu 21 biểu thuế HS/FTA theo lô** (`hs_search`, `hs_detail`, `hs_calculate`, `hs_tariff_batch`) và **kiểm toán độ trễ căn cứ pháp lý TTHC DVCQG** (`procedures_search`, `procedure_detail`, `procedures_batch`) trực tiếp trong Microsoft 365 Excel.

---

## 3. 3 Reusable GitHub Actions (`actions/`)

Đưa kiểm toán pháp lý, theo dõi biến động luật và cổng kiểm soát rủi ro nhà cung cấp thẳng vào quy trình CI/CD trên GitHub (quyền hạn tối thiểu *least-privilege*):

| GitHub Action | Thư mục | Chức năng chính |
|---|---|---|
| **`audit-citations`** | [`actions/audit-citations/`](https://github.com/DOS/Luat/tree/main/actions/audit-citations) | Quét tài liệu Markdown, hợp đồng mẫu, chính sách nội bộ trên Pull Request để phát hiện trích dẫn luật sai cú pháp Canonical URI hoặc đã hết hiệu lực, kèm chế độ tùy chọn `audit-procedures` (mã TTHC & URL `dichvucong.gov.vn`) và `audit-hs-codes` (mã HS 2/4/6/8 chữ số) (hỗ trợ offline & live) |
| **`legal-watch-digest`** | [`actions/legal-watch-digest/`](https://github.com/DOS/Luat/tree/main/actions/legal-watch-digest) | Chạy định kỳ theo lịch cron để tổng hợp biến động văn bản pháp luật đang theo dõi, Án lệ TANDTC mới và kiểm toán độ trễ căn cứ pháp lý TTHC (`procedure-codes`), tự động mở GitHub Issue / báo cáo tóm tắt cho đội Pháp chế |
| **`vendor-risk-gate`** | [`actions/vendor-risk-gate/`](https://github.com/DOS/Luat/tree/main/actions/vendor-risk-gate) | Cổng kiểm soát **fail-closed** cho danh sách MST nhà cung cấp / hóa đơn trên PR (kèm chế độ tùy chọn kiểm tra mã HS/FTA & giấy phép con TTHC DVCQG) — tự động chặn (`HOLD`) khi phát hiện MST rủi ro `HIGH`/`CRITICAL` hoặc `UNVERIFIED`, giữ nguyên trạng thái `issued_before_notice` kèm checklist hồ sơ giải trình |

### Ví dụ nhanh: Bật `audit-citations` trên Pull Request

```yaml
name: Legal Citation Audit
on: [pull_request]

permissions:
  contents: read

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: DOS/Luat/actions/audit-citations@v0.50.0
        with:
          paths: "docs/**/*.md"
          api-key: ${{ secrets.DOS_API_KEY }}
          require-live: "true"
```

> **Kiểm tra sớm ngay trên máy & trên GitLab CI / Bitbucket Pipelines:** Kết hợp thêm [Pre-commit Hook `dos-law-audit-citations`](../pre-commit.md) để phát hiện trích dẫn lỗi ngay tại thời điểm `git commit`, hoặc dùng bộ mẫu CI/CD tái sử dụng cho **GitLab CI** ([`workflows/gitlab-ci/`](https://github.com/DOS/Luat/tree/main/workflows/gitlab-ci)) và **Bitbucket Pipelines** ([`workflows/bitbucket-pipelines/`](https://github.com/DOS/Luat/tree/main/workflows/bitbucket-pipelines), xuất JSON Bitbucket Code Insights). Để tự động phát tin phát hành đa kênh qua DOS Claw sau mỗi bản release, xem `scripts/announce-dosclaw-release.mjs` (`ENABLE_DOSCLAW_RELEASE_ANNOUNCE=true`) tại [Hướng dẫn Phát hành Đa Registry §3.9](../PUBLISHING.md#39-tự-động-công-bố-phát-hành-qua-dos-claw-opt-in).

---

## Tài liệu liên quan

- [ERP Việt Nam, 5 Chat Bot & IDE](./erp-bots-ide.md)
- [Kiểm tra rủi ro Doanh nghiệp & Hóa đơn](../luat-app/rui-ro-doanh-nghiep-hoa-don.md)
- [Pre-commit Hook kiểm toán trích dẫn](../pre-commit.md)
- [REST API v1 & OpenAPI 3.1.0](./rest-api-v1.md)
