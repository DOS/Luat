# Plugin Claude Code cho DOS Law (`dos-law`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md)

**Plugin chính thức cho Claude Code** (`Apache-2.0`) cung cấp **trí tuệ pháp lý Việt Nam song thời (bitemporal), Biểu thuế HS/FTA, Thủ tục hành chính (TTHC), Rà soát Hợp đồng, Rủi ro Doanh nghiệp & 4 ngành dọc doanh nghiệp Việt Nam (Bất động sản, FinTech/AML, Y tế/Mỹ phẩm, Thuế sàn TMĐT)** thông qua **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, **22 công cụ chuẩn** — `17 Free / 5 Paid`, `21 Read-Only / 1 Write`, đồng hành cùng **20 Agent Skills**) và REST API v1 (`https://api.dos.ai/v1/law`).

> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế — luôn tham vấn bác sĩ, dược sĩ hoặc chuyên gia pháp chế y tế đối với lĩnh vực y tế, mỹ phẩm, thực phẩm bảo vệ sức khỏe, trang thiết bị y tế và dược.
>
> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice — always consult a licensed medical, pharmacist, or regulatory professional for healthcare, cosmetic, supplement, medical device, or pharmacy compliance.

Thành phần đi kèm:
- Cấu hình **Streamable HTTP MCP server** sẵn sàng (`.mcp.json`) trỏ tới `https://api.dos.ai/mcp/law` dùng biến môi trường `${DOS_API_KEY}`
- **11 lệnh slash command song ngữ kiểm soát chặt (fail-closed):**
  - `/dos-law:luat-search` — Tra cứu pháp luật theo ngày hiệu lực `as_of_date`, Canonical ELI/AKN URI và kiểm chứng trước khi trả lời
  - `/dos-law:luat-verify` — Kiểm chứng trích dẫn chống bịa đặt (`check_effectiveness` + `verify_citation`)
  - `/dos-law:luat-audit` — Kiểm toán tài liệu, PR diff và cấu hình tuân thủ về tính hợp lệ của trích dẫn, ranh giới Knowledge/Execution và vệ sinh bảo mật
  - `/dos-law:luat-check` — Kiểm tra pháp lý & tuân thủ Việt Nam chỉ với 1 lệnh (trích dẫn, đối chiếu nguồn gốc VBHN, nghĩa vụ tuân thủ, án lệ, biểu mẫu, rủi ro MST/hóa đơn và đánh giá tác động)
  - `/dos-law:luat-hs` — Tra cứu mã HS 2/4/6/8 chữ số & 21 biểu thuế MFN/FTA kèm lưu ý mẫu C/O (`co_form`), xác minh nguồn Nghị định và ước tính thuế nhập khẩu
  - `/dos-law:luat-thutuc` — Tra cứu 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG (`https://dichvucong.gov.vn/`), thành phần hồ sơ, lệ phí, trình tự, biểu mẫu và cảnh báo độ trễ căn cứ pháp lý (fail-closed)
  - `/dos-law:luat-contract` — Rà soát hợp đồng & đề xuất redline song ngữ theo 7 nhóm rủi ro Corporate Legal Playbook (`examples/word-addin/playbooks/vn-corporate-tech-game.json`) kết hợp kiểm chứng văn bản gốc & VBHN
  - `/dos-law:luat-bds` — Kiểm tra tuân thủ Bất động sản, Luật Đất đai (`31/2024/QH15`), Luật Nhà ở (`27/2023/QH15`) & Luật Kinh doanh BĐS (`29/2023/QH15`): mốc `2024-08-01`, giới hạn thanh toán hình thành trong tương lai (`5%`/`30%`/`70%` trong nước/`50%` FDI/`95%`) và thanh toán không dùng tiền mặt Điều 48
  - `/dos-law:luat-fintech` — Kiểm tra FinTech, Thanh toán không dùng tiền mặt (`52/2024/NĐ-CP` thay thế `101/2012/NĐ-CP`), Phòng chống rửa tiền (`14/2022/QH15` & `11/2023/QĐ-TTg` ngưỡng `400M VND` LVR/STR), sinh trắc học NHNN (`2345/QĐ-NHNN` `10M/tx`, `20M/day`), báo cáo EFT (`27/2025/TT-NHNN` `500M VND` nội địa / `USD 1,000` quốc tế) & PDPA (`13/2023/NĐ-CP` -> `91/2025/QH15`)
  - `/dos-law:luat-yte` — Kiểm tra Y tế, Mỹ phẩm (`06/2011/TT-BYT`), Thực phẩm bảo vệ sức khỏe & Thực phẩm thường (`15/2018/NĐ-CP` + khuyến cáo bắt buộc Điều 27), Trang thiết bị y tế loại A–D (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), Dược (`44/2024/QH15`) và cấm quảng cáo chữa bệnh (`16/2012/QH13`)
  - `/dos-law:luat-tmdt` — Kiểm tra Thuế sàn TMĐT & Hộ kinh doanh (`< 2026-07-01`: `117/2025/NĐ-CP` hiệu lực `2025-07-01` & `52/2013`/`85/2021`; `>= 2026-07-01`: `252/2026/NĐ-CP` Chương III Điều 43–46 & Điều 44(2)(b) áp mức cao nhất, Điều 24(2) tạm nộp TNDN ngày cuối tháng, Luật `122/2025/QH15` & NĐ `248/2026/NĐ-CP` + Điều 53 chuyển tiếp đến `2027-06-30`; loại trừ `corporate`, Bảo vệ người tiêu dùng `19/2023/QH15`, hóa đơn điện tử `70/2025`/`254/2026`)

---

## Cài đặt nhanh trong 1 phút

### 1. Thiết lập API Key thống nhất (`DOS_API_KEY`)

Lấy khóa `dos_sk_...` thống nhất tại [`https://app.dos.ai`](https://app.dos.ai) (xem thêm [`https://luat.app/api-mcp`](https://luat.app/api-mcp)):

```bash
export DOS_API_KEY="dos_sk_your_key_here"
```

> **Quy tắc bảo mật:** Không bao giờ commit API key `dos_sk_...` thật vào Git. Tệp `.mcp.json` tự động đọc `${DOS_API_KEY}` từ môi trường shell lúc chạy.

### 2. Nạp Plugin vào Claude Code

**Cách A — Chạy trực tiếp từ bản clone cục bộ `DOS/Luat` (`--plugin-dir`):**

```bash
git clone https://github.com/DOS/Luat.git
cd Luat
claude --plugin-dir ./connectors/claude-code-plugin
```

**Cách B — Kiểm tra hợp lệ plugin bằng Claude Code CLI:**

```bash
claude plugin validate ./connectors/claude-code-plugin
```

**Cách C — Chỉ cấu hình MCP cho dự án (không cần nạp toàn bộ plugin):**

Chép [`../../mcp/configs/claude-code.json`](../../mcp/configs/claude-code.json) thành `.mcp.json` trong dự án, hoặc chạy lệnh:

```bash
claude mcp add --transport http dos-law https://api.dos.ai/mcp/law \
  --header "Authorization: Bearer ${DOS_API_KEY}" \
  --header "MCP-Protocol-Version: 2025-03-26"
```

> **Lưu ý Beta Gateway:** Nếu bạn thử nghiệm trên môi trường Beta khi Production đang hoàn tất triển khai, hãy trỏ URL sang `https://beta-api.dos.ai/mcp/law`.

---

## Các Slash Command đi kèm (11)

| Lệnh | Mục đích | Nguyên tắc kiểm soát (Fail-Closed) |
|---|---|---|
| `/dos-law:luat-search` | Tra cứu pháp luật Việt Nam theo thời điểm | Bắt buộc có `as_of_date`, Canonical URI (`vn/...`), `version_id` và chạy `verify_citation` trước khi trả lời |
| `/dos-law:luat-verify` | Kiểm chứng một trích dẫn hoặc nhận định cụ thể | Chạy song song `check_effectiveness` + `verify_citation`; từ chối ngay khi gặp `not_found`, `expired`, `contradicted` hoặc `insufficient_evidence` |
| `/dos-law:luat-audit` | Kiểm toán file Markdown, hợp đồng hoặc code diff | Kiểm tra ngữ pháp Canonical URI, hiệu lực điều khoản, ranh giới `check_obligations` (`human_approved`) và quét lộ key bí mật |
| `/dos-law:luat-check` | Kiểm tra pháp lý & tuân thủ song ngữ 1 lệnh | Neo ngày `as_of_date`, kiểm tra nguồn gốc VBHN, chạy `check_effectiveness` + `verify_citation` và giữ chặt ranh giới `human_approved` / `tenant_org_id` |
| `/dos-law:luat-hs` | Tra cứu mã HS & 21 biểu thuế MFN/FTA | Kiểm tra định dạng mã HS 2/4/6/8 số, nêu rõ `co_form` + thuế `MFN` dự phòng, xác minh `source_doc_uri` Nghị định và không bịa thuế suất/tỷ giá |
| `/dos-law:luat-thutuc` | Tra cứu Thủ tục hành chính (TTHC) DVCQG | Bắt buộc nguồn `https://dichvucong.gov.vn/`, kiểm tra `code_or_slug`, hiển thị cảnh báo độ trễ `has_drift_alert` / `drift_alert` (fail-closed) và đối chiếu văn bản gốc VBHN |
| `/dos-law:luat-contract` | Rà soát & redline hợp đồng theo Corporate Legal Playbook | Quét 7 nhóm rủi ro (NDA, SaaS, Cấp phép/Game, FCT, PDPA, SHTT, Luật áp dụng/Trọng tài), neo ngày ký & ngày rà soát `as_of_date`, từ chối trích dẫn chưa xác thực |
| `/dos-law:luat-bds` | Kiểm tra Bất động sản, Luật Đất đai & Nhà ở | Kiểm soát mốc `2024-08-01` (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`), trần thanh toán (`5%`/`30%`/`70%` nội địa/`50%` FDI/`95%`), Điều 48 không tiền mặt, `date_a <= date_b`, tách VBHN và mã DVCQG `#545` |
| `/dos-law:luat-fintech` | Kiểm tra FinTech, Thanh toán & AML | Kiểm soát `52/2024/NĐ-CP` (thay `101/2012/NĐ-CP`), AML `14/2022/QH15` (`400M VND` LVR/STR), sinh trắc học `2345/QĐ-NHNN` (`10M/tx`, `20M/day`), EFT `27/2025/TT-NHNN` (`500M VND` / `USD 1,000`), PDPA `13/2023` -> `91/2025/QH15`, `date_a <= date_b` và tách VBHN |
| `/dos-law:luat-yte` | Kiểm tra Y tế, Mỹ phẩm, TPBVSK, TBYT & Dược | Kiểm soát `06/2011/TT-BYT`, `15/2018/NĐ-CP` + khuyến cáo Điều 27, TBYT loại A–D (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), `44/2024/QH15`, quảng cáo `16/2012/QH13`, mã DVCQG `#545`, tách VBHN và miễn trừ y tế |
| `/dos-law:luat-tmdt` | Kiểm tra Thuế sàn TMĐT & Người bán HKD | Kiểm soát mốc `2026-07-01` (`< 2026-07-01`: `117/2025/NĐ-CP` & `52/2013`/`85/2021`; `>= 2026-07-01`: `252/2026/NĐ-CP` Chương III Điều 43–46, Điều 44(2)(b) mức cao nhất & Điều 24(2) TNDN, `122/2025/QH15` & `248/2026/NĐ-CP` + Điều 53 đến `2027-06-30`), loại trừ `corporate`, `19/2023/QH15`, hóa đơn `70/2025`/`254/2026`, `date_a <= date_b` và tách VBHN |

---

## Nguyên tắc kiểm soát chuẩn xuyên suốt các ngành dọc

- **Thứ tự so sánh thời điểm:** Luôn đảm bảo `date_a <= date_b` khi gọi `compare_versions` và `assess_regulatory_impact`.
- **Tách bạch Văn bản hợp nhất (VBHN):** Xem `VBHN` (`doc_type: "vbhn"`) chỉ là tài liệu hợp nhất tham khảo; luôn hiển thị `consolidation_type` + `official_source_disclaimer` và xác minh văn bản gốc bằng `get_related_laws`, `check_effectiveness` và `verify_citation`.
- **Mã TTHC DVCQG `#545` chính xác (không hoán đổi tiêu đề, nguồn `https://dichvucong.gov.vn/`):** `2.002043` = Đăng ký thành lập doanh nghiệp (NĐ `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` từ `2025-07-01`), `1.001193` = Đăng ký khai sinh, `1.004602` = Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế.
- **Không truyền `tenant_org_id`:** `tenant_org_id` được gắn cố định ở phía server `api.dos.ai` từ `${DOS_API_KEY}` và tuyệt đối không đưa vào tham số công cụ.

---

## Danh sách 22 công cụ MCP (đồng bộ với `mcp/tools.json` — `17 Free / 5 Paid`, `21 Read-Only / 1 Write`)

| # | Công cụ | Gói / Chế độ | Chức năng chính |
|---:|---|---|---|
| 1 | `search_laws` | Miễn phí (Knowledge) | Tìm kiếm lai với `as_of_date`, `scope`/`province`, `doc_type`, `status`, `issuer`, `year`, `search_in` |
| 2 | `get_article` | Miễn phí (Knowledge) | Lấy nội dung điều/khoản theo `node_uri` kèm breadcrumb và sửa đổi đang hiệu lực |
| 3 | `get_law_as_of` | Miễn phí (Knowledge) | Tái dựng văn bản hợp nhất tại thời điểm `as_of_date` (`synthesized` hoặc `official_consolidated`) |
| 4 | `check_effectiveness` | Miễn phí (Knowledge) | Kiểm tra hiệu lực pháp lý tại ngày `as_of_date` theo đồ thị sửa đổi/bãi bỏ |
| 5 | `compare_versions` | Miễn phí (Knowledge) | So sánh diff từng điều khoản giữa `date_a` và `date_b` (`date_a <= date_b`) |
| 6 | `get_related_laws` | Miễn phí (Knowledge) | Duyệt đồ thị văn bản liên quan (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | Miễn phí (Knowledge) | Theo dõi văn bản mới ban hành, sửa đổi, bãi bỏ hoặc sắp có hiệu lực từ `since_date` |
| 8 | `get_wiki_topic` | Miễn phí (Knowledge) | Tổng hợp Legal Wiki gắn `source_version_ids` (chỉ dùng định hướng/khám phá) |
| 9 | `verify_citation` | Miễn phí (Knowledge) | Kiểm chứng chống bịa đặt về sự tồn tại, hiệu lực và mức độ hậu thuẫn nhận định |
| 10 | `check_obligations` | Trả phí (Execution) | Truy vấn quy tắc tuân thủ `human_approved` gắn Gold `source_version_ids` |
| 11 | `subscribe_changes` | Trả phí (Watch) | Đăng ký theo dõi in-app hoặc webhook Legal Watch HTTPS (`subscription_scope`, `delivery_mode`; `tenant_org_id` gắn cố định phía server; chặn SSRF) |
| 12 | `assess_regulatory_impact` | Trả phí (Impact) | Đánh giá tác động pháp lý định lượng trước–sau đối chiếu diff điều khoản giữa `date_a` và `date_b` (`date_a <= date_b`) với nghĩa vụ tuân thủ `human_approved` (luôn trả `human_review_required: true`) |
| 13 | `search_precedents` | Miễn phí (Knowledge) | Tìm kiếm Án lệ TANDTC chính thức theo từ khóa, lĩnh vực, trạng thái (`active`/`superseded`/`revoked`), năm hoặc `doc_uri` liên kết |
| 14 | `get_precedent` | Miễn phí (Knowledge) | Lấy toàn văn Án lệ TANDTC theo slug kèm nguồn `https://anle.toaan.gov.vn/` và danh sách `legal_bases` liên kết |
| 15 | `search_templates` | Miễn phí (Knowledge) | Tìm kiếm Biểu mẫu pháp lý chính thức theo từ khóa, lĩnh vực, `source_type`, `status` và ngày `as_of_date` |
| 16 | `get_template` | Miễn phí (Knowledge) | Lấy chi tiết Biểu mẫu pháp lý theo mã chuẩn (`proc:`/`app:`/`curated:`) kèm liên kết chính thức `*.gov.vn`/`vbpl.vn`/`quochoi.vn` và `legal_bases` |
| 17 | `check_business_risk` | Trả phí (Risk) | Tra cứu tình trạng thuế doanh nghiệp/HKD (MST) và danh sách rủi ro công khai (Thuế, BHXH, Đấu thầu) kèm liên kết xác minh chính thức |
| 18 | `check_invoice_vendor_risk` | Trả phí (Risk) | Đánh giá rủi ro pháp lý hóa đơn điện tử theo ngày lập đối chiếu khung thông báo thuế lịch sử và ngưỡng thanh toán không dùng tiền mặt Gate 4 |
| 19 | `search_hs_codes` | Miễn phí (Knowledge) | Tìm kiếm mã HS 2/4/6/8 chữ số kèm thuế suất MFN và ưu đãi FTA tốt nhất theo thời điểm trên 21 biểu thuế |
| 20 | `get_hs_tariff` | Miễn phí (Knowledge) | Lấy đầy đủ phân cấp mã HS, mã con và biểu thuế MFN/FTA/VAT/SCT kèm mẫu C/O và nguồn Nghị định |
| 21 | `search_procedures` | Miễn phí (Knowledge) | Tìm kiếm 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG theo từ khóa, cấp thực hiện, cơ quan, lĩnh vực hoặc trực tuyến toàn trình |
| 22 | `get_procedure` | Miễn phí (Knowledge) | Lấy đầy đủ thành phần hồ sơ, lệ phí, trình tự, tệp đính kèm và cảnh báo độ trễ căn cứ pháp lý theo ngày `as_of_date` |
| 23 | `screen_decree_141` | Miễn phí (Knowledge) | Sàng lọc tuân thủ Nghị định 141/2026/NĐ-CP (hóa đơn điện tử HKD 1 tỷ & miễn thuế TNDN DNNVV) |
| 24 | `screen_decree_441` | Miễn phí (Knowledge) | Sàng lọc tuân thủ Nghị định 441/2026/NĐ-CP (ưu đãi TNDN công nghệ cao & ngoại lệ tiền mặt 5 triệu) |
| 25 | `check_vat_2027` | Miễn phí (Knowledge) | Kiểm tra chuyển tiếp Thuế GTGT 2027 (`8% -> 10%` từ `01/01/2027`) & Luật 48/2024/QH15 |
| 26 | `check_pit_bhxh_2026` | Miễn phí (Knowledge) | Kiểm tra Thuế TNCN 2026 (Luật 109/2025/QH15 & Nghị định 253/2026/NĐ-CP Điều 50(2) ngưỡng 5 triệu) & BHXH/BHYT/BHTN bắt buộc |

---

## Quyền riêng tư & Bảo mật

- **Chính sách quyền riêng tư:** Áp dụng theo điều khoản DOS Legal Gateway tại [`https://luat.app/api-mcp`](https://luat.app/api-mcp) và [`https://app.dos.ai`](https://app.dos.ai).
- **Cô lập Tenant:** `tenant_org_id` được xác định hoàn toàn ở phía server trên `api.dos.ai` từ `DOS_API_KEY` và không bao giờ truyền qua tham số công cụ.
- **Kết hợp 20 Agent Skills & AI Rules:** Dùng kèm [`../../skills/README.vi.md`](../../skills/README.vi.md) (`npx skills add DOS/Luat`) hoặc [`../ai-rules/CLAUDE.md`](../ai-rules/CLAUDE.md).
- **Giấy phép:** [Apache License 2.0](../../LICENSE).
