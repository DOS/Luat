# Bộ Kỹ năng AI Agent Pháp luật Việt Nam (`DOS/Luat`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

Bộ **Agent Skills** (`SKILL.md`) mã nguồn mở (`Apache-2.0`) xây dựng xoay quanh **DOS Legal Core** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26` và [`@dos.ai/law@0.55.0`](../sdks/typescript/README.md)) giúp AI Agent tra cứu pháp luật Việt Nam theo thời điểm, tra cứu Thủ tục hành chính (*TTHC — 7.145 thủ tục DVCQG*), tra cứu & kiểm toán Mã HS / 21 biểu thuế FTA & C/O, tra cứu Án lệ TANDTC, xác minh Biểu mẫu pháp lý chính thức, kiểm chứng trích dẫn chống bịa đặt, rà soát hợp đồng, lập lịch thuế & BHXH chuẩn RFC 5545 `.ics`, kiểm tra lao động `45/2019` & BHXH `41/2024/QH15`, kiểm tra rủi ro hóa đơn & MST nhà cung cấp, rà soát hàng loạt thư mục `.docx`/Google Drive/SharePoint, kiểm toán tuân thủ chuyên ngành Việt Nam (Bất động sản `31/2024/QH15`, FinTech & AML `52/2024/NĐ-CP`, Y tế/Mỹ phẩm/DVCQG, Thuế sàn TMĐT `117/2025/NĐ-CP` -> `252/2026/NĐ-CP` & `122/2025/QH15` / `248/2026/NĐ-CP`), đánh giá tác động quy định và theo dõi tuân thủ doanh nghiệp.

## Danh sách 20 kỹ năng đi kèm

| Kỹ năng | Thư mục | Công cụ MCP sử dụng | Quy trình chính |
|---|---|---|---|
| **`vn-law-research`** | [`vn-law-research/SKILL.md`](./vn-law-research/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws` | Tìm kiếm pháp luật song thời (trung ương & 64 tỉnh/thành, 5 bộ lọc nâng cao), tái dựng hợp nhất tại ngày `as_of_date`, so sánh diff & duyệt đồ thị quan hệ |
| **`vn-citation-verify`** | [`vn-citation-verify/SKILL.md`](./vn-citation-verify/SKILL.md) | `verify_citation`, `check_effectiveness` | Kiểm chứng trích dẫn chống bịa đặt: bắt buộc kiểm tra Canonical URI, `version_id` bất biến và hiệu lực tại `as_of_date` trước khi trả lời |
| **`vn-compliance-check`** | [`vn-compliance-check/SKILL.md`](./vn-compliance-check/SKILL.md) | `check_obligations`, `get_wiki_topic`, `get_recent_changes`, `subscribe_changes` | Kiểm tra nghĩa vụ tuân thủ theo quy tắc `human_approved` (fail-closed), tra cứu Legal Wiki, theo dõi biến động & đăng ký webhook `HMAC-SHA256` |
| **`vn-contract-review`** | [`vn-contract-review/SKILL.md`](./vn-contract-review/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `verify_citation` | Rà soát điều khoản hợp đồng và xác minh mọi trích dẫn luật/nghị định kèm cơ chế dừng an toàn `insufficient_evidence` và kiểm tra hiệu lực hai mốc ngày |
| **`vn-tax-deadline-check`** | [`vn-tax-deadline-check/SKILL.md`](./vn-tax-deadline-check/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws`, `check_effectiveness`, `verify_citation`, `get_wiki_topic`, `get_recent_changes`, `check_obligations`, `subscribe_changes` | Tra cứu GTGT/thuế/hóa đơn điện tử theo thời điểm (`as_of_date`, hợp nhất, diff điều khoản, văn bản hướng dẫn) kết hợp lịch nộp thuế `human_approved` qua `check_obligations` |
| **`vn-labor-hr-check`** | [`vn-labor-hr-check/SKILL.md`](./vn-labor-hr-check/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `check_obligations`, `subscribe_changes` | Kiểm tra Bộ luật Lao động, BHXH/BHYT/BHTN và lương tối thiểu vùng theo `scope`/`province` (cấm tuyệt đối kết hợp `province` với `scope: "central"`) |
| **`vn-invoice-vendor-risk-check`** | [`vn-invoice-vendor-risk-check/SKILL.md`](./vn-invoice-vendor-risk-check/SKILL.md) | `check_business_risk`, `check_invoice_vendor_risk`, `verify_citation`, `check_effectiveness` | Kiểm tra rủi ro pháp lý hóa đơn điện tử & MST nhà cung cấp theo thời điểm (Nghị định 125/2020/NĐ-CP, Luật 48/2024/QH15 mốc 5 triệu đồng từ `2025-07-01`, dừng an toàn `EXECUTION_GATE_BLOCKED`, deep link cổng thuế không CAPTCHA) |
| **`vn-regulatory-impact`** | [`vn-regulatory-impact/SKILL.md`](./vn-regulatory-impact/SKILL.md) | `assess_regulatory_impact`, `compare_versions`, `get_law_as_of`, `check_obligations`, `verify_citation`, `check_effectiveness` | Đánh giá tác động quy định trước-sau theo thời điểm với quy tắc fail-closed `#11148` cho `impact_basis`, tách biệt tuyệt đối `operative_amending_acts` với văn bản hợp nhất `VBHN` (`consolidated_source_doc_*`), trích dẫn `version_id` bất biến & `human_review_required: true` |
| **`vn-precedent-research`** | [`vn-precedent-research/SKILL.md`](./vn-precedent-research/SKILL.md) | `search_precedents`, `get_precedent`, `get_article`, `check_effectiveness`, `verify_citation` | Tra cứu Án lệ chính thức của Tòa án nhân dân tối cao (*Án lệ TANDTC*), bắt buộc nêu rõ `status` (`active`/`superseded`/`revoked`), nguồn `https://anle.toaan.gov.vn/` và kiểm chứng `legal_bases` bằng `verify_citation` + `version_id` |
| **`vn-legal-templates`** | [`vn-legal-templates/SKILL.md`](./vn-legal-templates/SKILL.md) | `search_templates`, `get_template`, `check_effectiveness`, `verify_citation` | Tra cứu và xác minh Biểu mẫu pháp lý chính thức (*Biểu mẫu pháp lý*) bắt buộc kiểm tra `effectiveness_status` theo `as_of_date`, chỉ chấp nhận link tải `https://*.gov.vn` / `vbpl.vn` / `quochoi.vn` và kiểm chứng `legal_bases` bằng `verify_citation` + `version_id` |
| **`vn-hs-tariff`** | [`vn-hs-tariff/SKILL.md`](./vn-hs-tariff/SKILL.md) | `search_hs_codes`, `get_hs_tariff`, `check_effectiveness`, `verify_citation` | Tra cứu Mã HS Việt Nam (2/4/6/8 chữ số) & 21 biểu thuế XNK – 16 FTA (MFN/VAT/SCT + ATIGA, EVFTA, CPTPP, RCEP, UKVFTA, ACFTA, AKFTA...), nhắc mẫu C/O, ước tính thuế qua `POST /hs-codes/calculate`, bắt buộc mốc ngày `as_of` & kiểm chứng Nghị định gốc |
| **`vn-admin-procedures`** | [`vn-admin-procedures/SKILL.md`](./vn-admin-procedures/SKILL.md) | `search_procedures`, `get_procedure`, `check_effectiveness`, `verify_citation` | Tra cứu Thủ tục hành chính Việt Nam (*TTHC — 7.145 thủ tục DVCQG*), thành phần hồ sơ, lệ phí, thời hạn giải quyết, nguồn `https://dichvucong.gov.vn/` và cảnh báo độ trễ căn cứ pháp lý (*legal-basis drift alert*) theo `as_of_date` |
| **`vn-customs-co-audit`** | [`vn-customs-co-audit/SKILL.md`](./vn-customs-co-audit/SKILL.md) | `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`, `check_effectiveness`, `verify_citation` | Kiểm toán tờ khai VNACCS/VCIS CSV & hóa đơn thương mại JSON: xác minh mã HS 8 số, 21 biểu thuế FTA & mẫu C/O/xuất xứ, tính lũy tiến Thuế NK -> TTĐB -> GTGT (`POST /hs-codes/calculate`) và kiểm tra độ trễ TTHC DVCQG (`HOLD`/`WARN`/`ALLOW`) |
| **`vn-hr-bhxh-41-2024`** | [`vn-hr-bhxh-41-2024/SKILL.md`](./vn-hr-bhxh-41-2024/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`, `check_obligations`, `search_templates`, `get_template` | Rà soát HĐLĐ, nội quy nhân sự & danh sách onboarding theo Bộ luật Lao động `45/2019/QH14`, NĐ `145/2020/NĐ-CP`, NQ `17/2022/UBTVQH15` (thử việc/làm thêm giờ/chấm dứt) và chuyển tiếp BHXH `58/2014` -> `41/2024/QH15` (`2025-07-01`) cho đủ 4 nhóm đối tượng |
| **`vn-statutory-calendar`** | [`vn-statutory-calendar/SKILL.md`](./vn-statutory-calendar/SKILL.md) | `check_obligations`, `get_recent_changes`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`, `subscribe_changes` | Lập lịch nghĩa vụ thuế (Luật `38/2019` -> `108/2025/QH15`, NĐ `252/2026/NĐ-CP` từ `2026-07-01` Điều 24(2) tạm nộp TNDN ngày cuối tháng `30/04`/`31/07`/`31/10`/`31/01` & Điều 74(3) thay `126/2020`/`91/2022`/`117/2025`, lùi ngày nghỉ Điều 86 TT `80/2021`), BCTC kiểm toán 90 ngày (`88/2015` Điều 29(3)), BHXH `41/2024` Điều 34(4) và xuất tệp `.ics` chuẩn RFC 5545 |
| **`vn-cloud-drive-legal-audit`** | [`vn-cloud-drive-legal-audit/SKILL.md`](./vn-cloud-drive-legal-audit/SKILL.md) | `verify_citation`, `check_effectiveness`, `get_procedure`, `search_procedures`, `get_hs_tariff`, `search_hs_codes`, `assess_regulatory_impact` | Rà soát hàng loạt thư mục `.docx`/`.md`/`.txt` cục bộ, Google Drive & SharePoint: xác minh trích dẫn luật, tách biệt `VBHN` tham khảo, kiểm tra TTHC `#545` (`2.002043` / `1.001193` / `1.004602`) & mã HS kèm báo cáo SARIF 2.1.0 và CSV chống công thức độc hại |
| **`vn-real-estate-land-31-2024`** | [`vn-real-estate-land-31-2024/SKILL.md`](./vn-real-estate-land-31-2024/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`, `check_obligations`, `search_templates`, `get_template`, `get_procedure` | Rà soát bất động sản theo mốc `2024-08-01` (Luật Đất đai `31/2024/QH15`, Luật Nhà ở `27/2023/QH15`, Luật KDBĐS `29/2023/QH15`), trần thanh toán nhà ở hình thành trong tương lai (`5%`/`30%`/`70%`/`50%`/`95%`), Điều 48 không tiền mặt & GTGT `48/2024/QH15` |
| **`vn-fintech-aml-52-2024`** | [`vn-fintech-aml-52-2024/SKILL.md`](./vn-fintech-aml-52-2024/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `verify_citation`, `check_business_risk`, `assess_regulatory_impact`, `check_obligations`, `get_procedure` | Kiểm toán FinTech & AML: Luật `14/2022/QH15` & QĐ `11/2023/QĐ-TTg` (`400 triệu` LVR/STR), NĐ `52/2024/NĐ-CP`, sinh trắc học NHNN (`2345/QĐ-NHNN`/`50/2024`/`17/2024`: `10tr/lần`, `20tr/ngày`), TT `27/2025/TT-NHNN` (`500tr`/`1.000 USD` EFT) & Luật BVDLCN `91/2025/QH15` |
| **`vn-healthcare-cosmetics-dvcqg`** | [`vn-healthcare-cosmetics-dvcqg/SKILL.md`](./vn-healthcare-cosmetics-dvcqg/SKILL.md) | `search_procedures`, `get_procedure`, `search_hs_codes`, `get_hs_tariff`, `search_laws`, `get_article`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact` | Rà soát hồ sơ Bộ Y tế & DVCQG: Mỹ phẩm (`06/2011/TT-BYT`), Thực phẩm thường vs TPBVSK & khuyến cáo Điều 27 (`15/2018/NĐ-CP`), Thiết bị y tế loại A–D (`98/2021` & `07/2023`), Luật Dược (`44/2024/QH15`) & quét quảng cáo chữa bệnh cấm (`16/2012/QH13`) |
| **`vn-ecommerce-tax-117-2025`** | [`vn-ecommerce-tax-117-2025/SKILL.md`](./vn-ecommerce-tax-117-2025/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `verify_citation`, `check_business_risk`, `check_invoice_vendor_risk`, `assess_regulatory_impact`, `check_obligations`, `get_procedure` | Kiểm toán khấu trừ thuế GTGT+TNCN sàn TMĐT (`< 2026-07-01` `117/2025/NĐ-CP` -> `>= 2026-07-01` `252/2026/NĐ-CP` Chương III Điều 43–46 & Điều 44(2)(b) áp mức cao nhất khi không xác định được loại hình, loại trừ `corporate` MST), TMĐT `52/2013` & `85/2021` -> Luật `122/2025/QH15` & NĐ `248/2026/NĐ-CP` (Điều 53 chuyển tiếp đến `2027-06-30`), BVQLNTD `19/2023/QH15`, HĐĐT `70/2025`->`254/2026` & Luật `108/2025/QH15` Điều 52 |

---

## Cài đặt nhanh (`npx skills`)

Cài trực tiếp cả 20 kỹ năng từ `DOS/Luat`:

```bash
# Xem danh sách kỹ năng trong DOS/Luat
npx skills add DOS/Luat --list

# Cài đặt tương tác hoặc chọn đích danh từng kỹ năng
npx skills add DOS/Luat
npx skills add DOS/Luat --skill vn-law-research --skill vn-citation-verify --skill vn-compliance-check --skill vn-contract-review --skill vn-tax-deadline-check --skill vn-labor-hr-check --skill vn-invoice-vendor-risk-check --skill vn-regulatory-impact --skill vn-precedent-research --skill vn-legal-templates --skill vn-hs-tariff --skill vn-admin-procedures --skill vn-customs-co-audit --skill vn-hr-bhxh-41-2024 --skill vn-statutory-calendar --skill vn-cloud-drive-legal-audit --skill vn-real-estate-land-31-2024 --skill vn-fintech-aml-52-2024 --skill vn-healthcare-cosmetics-dvcqg --skill vn-ecommerce-tax-117-2025
```

---

## Điều kiện tiên quyết: Kết nối MCP Server DOS Legal

Các kỹ năng này điều hướng AI Agent gọi đúng **22 công cụ chuẩn** tại `https://api.dos.ai/mcp/law` (xem [`../mcp/README.md`](../mcp/README.md) và [`https://luat.app/api-mcp`](https://luat.app/api-mcp)):

- **Endpoint MCP thống nhất:** `https://api.dos.ai/mcp/law` (`Authorization: Bearer ${DOS_API_KEY}`, tạo key tại [`https://app.dos.ai`](https://app.dos.ai))
- **Tên trên Official MCP Registry:** `ai.dos/law` (manifest tại [`../server.json`](../server.json))
- **Cầu nối stdio (cho client chỉ hỗ trợ stdio):** `npx -y --package @dos.ai/law dos-law-check mcp-proxy` cùng biến môi trường `DOS_API_KEY`

---

## Cài đặt thủ công theo từng AI Client

Sao chép các thư mục kỹ năng (`vn-law-research/`, `vn-citation-verify/`, `vn-compliance-check/`, `vn-contract-review/`, `vn-tax-deadline-check/`, `vn-labor-hr-check/`, `vn-invoice-vendor-risk-check/`, `vn-regulatory-impact/`, `vn-precedent-research/`, `vn-legal-templates/`, `vn-hs-tariff/`, `vn-admin-procedures/`, `vn-customs-co-audit/`, `vn-hr-bhxh-41-2024/`, `vn-statutory-calendar/`, `vn-cloud-drive-legal-audit/`, `vn-real-estate-land-31-2024/`, `vn-fintech-aml-52-2024/`, `vn-healthcare-cosmetics-dvcqg/`, `vn-ecommerce-tax-117-2025/`) vào thư mục skills của từng công cụ, kèm cấu hình MCP tương ứng trong [`../mcp/configs/`](../mcp/configs/):

### Claude Code
- **Phạm vi dự án:** `.claude/skills/<skill-name>/SKILL.md`
- **Phạm vi người dùng:** `~/.claude/skills/<skill-name>/SKILL.md`
- **Cấu hình MCP:** chạy `claude mcp add --transport http dos-law https://api.dos.ai/mcp/law` hoặc chép [`../mcp/configs/claude-code.json`](../mcp/configs/claude-code.json) thành `.mcp.json`.

### Cursor
- **Phạm vi dự án:** `.cursor/skills/<skill-name>/SKILL.md`
- **Phạm vi toàn cục:** `~/.cursor/skills/<skill-name>/SKILL.md`
- **Cấu hình MCP:** chép [`../mcp/configs/cursor.json`](../mcp/configs/cursor.json) vào `.cursor/mcp.json` hoặc `~/.cursor/mcp.json`.

### Antigravity
- **Phạm vi workspace:** `.agents/skills/<skill-name>/SKILL.md`
- **Cài bằng CLI:** `npx skills add DOS/Luat`
- **Cấu hình MCP:** gộp [`../mcp/configs/antigravity.json`](../mcp/configs/antigravity.json) vào `mcp_config.json` (hoặc chạy `npx --package @dos.ai/law dos-law-check init antigravity`).

### OpenAI Codex CLI
- **Phạm vi workspace / người dùng:** `.agents/skills/<skill-name>/SKILL.md` hoặc `~/.codex/skills/<skill-name>/SKILL.md`
- **Cấu hình MCP:** chép [`../mcp/configs/codex-cli.toml`](../mcp/configs/codex-cli.toml) vào `~/.codex/config.toml` và export `DOS_API_KEY` trong shell.

### OpenClaw / DOSClaw
- **Phạm vi workspace / người dùng:** `skills/<skill-name>/SKILL.md` hoặc `~/.openclaw/skills/<skill-name>/SKILL.md`
- **Cấu hình MCP:** gộp [`../mcp/configs/dosclaw.json`](../mcp/configs/dosclaw.json) vào `openclaw.json` (hoặc chạy `npx --package @dos.ai/law dos-law-check init dosclaw`).

---

## Giấy phép

Toàn bộ Agent Skills trong `skills/` được phát hành theo [Apache License, Version 2.0](../LICENSE).
