# Tài liệu Tham chiếu Công cụ MCP Server (`MCP 2025-03-26`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../mcp-tools.md)

- **Endpoint:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
- **Giao thức truyền tải:** Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`)
- **Xác thực:** Xác thực song song — `Authorization: Bearer dos_sk_...` (1 API key `DOS.AI` thống nhất trên `api.dos.ai`) **hoặc** đăng nhập 1-click **DOS.Me OAuth 2.1** Authorization Code + PKCE S256 (scopes: `law:read`, `law:risk:read`, `law:watch:write`; khám phá RFC 9728 tại `GET /.well-known/oauth-protected-resource/mcp/law`; kích hoạt qua `LAW_MCP_OAUTH_ENABLED` trên Gateway).
- **Manifest máy đọc (`inputSchema` + `outputSchema`):** [`../../mcp/tools.json`](../../mcp/tools.json)

Mọi công cụ truy xuất và kiểm chứng đều trả về payload [`EvidencePack`](./evidence-pack.md) có cấu trúc, gắn chặt với Canonical URI ổn định (`node_uri`) và định danh phiên bản bất biến `version_id` dạng `uuidv7` (xem [`./canonical-uri.md`](./canonical-uri.md)).

---

## Quy trình bắt tay Streamable HTTP (`MCP 2025-03-26`)

1. Gửi JSON-RPC `initialize` kèm header `Authorization: Bearer ${DOS_API_KEY}`, `Accept: application/json, text/event-stream`, và `MCP-Protocol-Version: 2025-03-26`.
2. Gửi tiếp thông báo `notifications/initialized` (không có `id`, chấp nhận phản hồi HTTP `202` rỗng; chuyển tiếp `Mcp-Session-Id` nếu server trả về).
3. Gọi `tools/list` để khám phá đủ 26 công cụ và `tools/call` để thực thi từng công cụ.

---

## Tóm tắt 26 công cụ MCP

| # | Công cụ | Chữ ký | Gói | Mục đích chính |
|---|---|---|---|---|
| 1 | `search_laws` | `search_laws(query, domains?, as_of_date?, min_tier?, doc_type?, status?, issuer?, year?, search_in?, scope?, province?, limit?)` | Free | Tìm kiếm lai (chính xác + FTS + vector + graph rerank) lọc theo thời điểm hiệu lực, loại văn bản, trạng thái, cơ quan ban hành, năm, trường tìm kiếm, phạm vi & tỉnh/thành |
| 2 | `get_article` | `get_article(node_uri, as_of_date?)` | Free | Lấy nguyên văn điều/khoản theo Canonical URI kèm breadcrumb phân cấp & sửa đổi đang hiệu lực |
| 3 | `get_law_as_of` | `get_law_as_of(doc_uri, as_of_date, locale?)` | Free | Tái dựng góc nhìn hợp nhất tại thời điểm (`synthesized` vs `official_consolidated`), hỗ trợ `locale` |
| 4 | `check_effectiveness` | `check_effectiveness(doc_uri_or_node_uri, as_of_date)` | Free | Kiểm tra tất định tình trạng hiệu lực và quan hệ sửa đổi/bãi bỏ tại một ngày |
| 5 | `compare_versions` | `compare_versions(node_uri, date_a, date_b)` | Free | So sánh khác biệt cấp điều khoản có cấu trúc giữa hai mốc ngày pháp lý |
| 6 | `get_related_laws` | `get_related_laws(doc_uri, relation_types?, depth?)` | Free | Duyệt đồ thị tri thức theo thời gian (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | `get_recent_changes(since_date, domains?, impact_level?)` | Free | Liệt kê văn bản mới ban hành, sửa đổi, bãi bỏ hoặc sắp có hiệu lực |
| 8 | `get_wiki_topic` | `get_wiki_topic(slug_or_query, include_stale?)` | Free | Lấy tổng hợp Legal Wiki phái sinh gắn chặt với `source_version_ids` |
| 9 | `verify_citation` | `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)` | Free | Bộ kiểm chứng chống bịa đặt trích dẫn: kiểm tra tồn tại, hiệu lực tại ngày và mức độ hậu thuẫn |
| 10 | `check_obligations` | `check_obligations(entity_profile, period_ym)` | Paid | Truy vấn các Quy tắc tuân thủ `human_approved` cho hạn nộp hồ sơ & nghĩa vụ thuế |
| 11 | `subscribe_changes` | `subscribe_changes(domains?, doc_uris?, entity_profile_id?, webhook_url?, subscription_scope?, delivery_mode?)` | Paid | Đăng ký theo dõi in-app hoặc webhook Legal Watch cho tenant đã xác thực phía server |
| 12 | `assess_regulatory_impact` | `assess_regulatory_impact(node_uri? \| doc_uri?, date_a, date_b, entity_profile? \| entity_profile_id? \| project_id?, domains?)` | Paid | Đánh giá tác động pháp lý định lượng trước–sau đối chiếu diff điều khoản với nghĩa vụ `human_approved` (luôn `human_review_required: true`) |
| 13 | `search_precedents` | `search_precedents(q?, domain?, status?, year?, doc_uri?, page?, limit?)` | Free | Tìm kiếm Án lệ TANDTC chính thức theo từ khóa, lĩnh vực, trạng thái (`active`/`superseded`/`revoked`), năm hoặc `doc_uri` liên kết |
| 14 | `get_precedent` | `get_precedent(slug)` | Free | Lấy toàn văn Án lệ TANDTC theo slug kèm nguồn `https://anle.toaan.gov.vn/` và danh sách `legal_bases` liên kết |
| 15 | `search_templates` | `search_templates(q?, domain?, source_type?, status?, as_of_date?, page?, limit?)` | Free | Tìm kiếm Biểu mẫu pháp lý chính thức theo từ khóa, lĩnh vực, nguồn, trạng thái hiệu lực và ngày `as_of_date` |
| 16 | `get_template` | `get_template(id, as_of_date?)` | Free | Lấy chi tiết Biểu mẫu pháp lý theo mã chuẩn (`proc:`/`app:`) kèm liên kết chính thức `*.gov.vn`/`vbpl.vn`/`quochoi.vn` và `legal_bases` |
| 17 | `check_business_risk` | `check_business_risk(tax_code, include_industries?, include_fuzzy_matches?, force_refresh?)` | Paid | Tra cứu tình trạng thuế doanh nghiệp/HKD (MST) & danh sách rủi ro công khai kèm liên kết xác minh chính thức |
| 18 | `check_invoice_vendor_risk` | `check_invoice_vendor_risk(tax_code, invoice_date, invoice_amount_vnd?, same_day_total_vnd?, invoice_type?)` | Paid | Đánh giá rủi ro pháp lý hóa đơn điện tử theo ngày lập đối chiếu thông báo thuế lịch sử & ngưỡng Gate 4 |
| 19 | `search_hs_codes` | `search_hs_codes(query, chapter?, level?, regime?, as_of?, limit?)` | Free | Tra cứu mã HS 2/4/6/8 số kèm thuế suất MFN và ưu đãi FTA tốt nhất theo thời điểm |
| 20 | `get_hs_tariff` | `get_hs_tariff(hs_code, regime?, as_of?)` | Free | Lấy đầy đủ phân cấp mã HS, mã con và biểu thuế MFN/FTA/VAT/SCT kèm mẫu C/O và nguồn Nghị định |
| 21 | `search_procedures` | `search_procedures(query, level?, agency?, field?, online_only?, page?, limit?)` | Free | Tìm kiếm 7.145 Thủ tục hành chính (TTHC) từ Cổng DVCQG theo từ khóa, cấp thực hiện (`ministry`/`province`/`ward`), cơ quan, lĩnh vực hoặc trực tuyến toàn trình |
| 22 | `get_procedure` | `get_procedure(code_or_slug, as_of_date?)` | Free | Lấy đầy đủ thành phần hồ sơ, lệ phí, thời hạn giải quyết, trình tự, tệp đính kèm, nguồn `https://dichvucong.gov.vn/` và cảnh báo độ trễ căn cứ pháp lý theo ngày `as_of_date` |
| 23 | `screen_decree_141` | `screen_decree_141(mode, annual_revenue_vnd, ...)` | Free | Sàng lọc tuân thủ Nghị định 141/2026/NĐ-CP (hóa đơn điện tử HKD ngưỡng 1 tỷ đồng & miễn thuế TNDN cho DNNVV, luôn `requires_accountant_verification: true`) |
| 24 | `screen_decree_441` | `screen_decree_441(mode, ...)` | Free | Sàng lọc tuân thủ Nghị định 441/2026/NĐ-CP (ưu đãi thuế TNDN công nghệ cao/chiến lược & ngoại lệ chi tiền mặt 5 triệu đồng, luôn `requires_accountant_verification: true`) |
| 25 | `check_vat_2027` | `check_vat_2027(category, supply_date, invoice_date, transaction_type?, tax_method?, net_amount_vnd?, locale?)` | Free | Kiểm tra chuyển tiếp thuế GTGT 2027 (`8% -> 10%` từ `01/01/2027`) & Luật Thuế GTGT 48/2024/QH15 với quy tắc hóa đơn điện tử lưỡng thời và trích dẫn điều khoản chính xác |
| 26 | `check_pit_bhxh_2026` | `check_pit_bhxh_2026(as_of_date, gross_salary_vnd, worker_type?, tax_residency?, region?, insurance_salary_vnd?, dependents_count?, payments_per_month?, has_valid_pit_commitment?, individual_withholding_request?, locale?)` | Free | Kiểm tra Thuế TNCN 2026 (Luật 109/2025/QH15 biểu 5 bậc & Nghị định 253/2026/NĐ-CP Điều 50(2) ngưỡng 5 triệu từ 01/07/2026) & BHXH/BHYT/BHTN bắt buộc (Luật 41/2024/QH15, Luật 74/2025/QH15) kèm `requires_accountant_verification: true` |

> **Phân biệt gọi đơn và gọi batch:** Gói `free` được phép gọi đơn lẻ 21 công cụ chỉ đọc (1–9, 13–16, 19–26); gọi JSON-RPC batch nhiều công cụ hoặc gọi `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk` yêu cầu gói trả phí (`usage_based_cloud`, `enterprise`, `private_deployment`), nếu không server trả về `402 Payment Required` (chi tiết tại [`./authentication.md`](./authentication.md)).
>
> **Công cụ kiểm tra tuân thủ 2027 công khai trên Luat.app:**
> - **Kiểm tra chuyển tiếp VAT 2027 (`8% -> 10%`):** [https://luat.app/kiem-tra-vat-2027](https://luat.app/kiem-tra-vat-2027)
> - **Kiểm tra TNCN & BHXH:** [https://luat.app/kiem-tra-tncn-bhxh](https://luat.app/kiem-tra-tncn-bhxh)
> - **Theo dõi Luật mới có hiệu lực 2027:** [https://luat.app/luat-moi-2027](https://luat.app/luat-moi-2027)

---

## Chi tiết hợp đồng 26 công cụ (Đồng bộ với `packages/luat-contracts`)

### 1. `search_laws`
- **Tham số:** `query` (`1..1000` ký tự, bắt buộc), `domains?` (tối đa 20 chuỗi), `as_of_date?` (`YYYY-MM-DD`), `min_tier?` (`bronze | silver | gold`), `doc_type?` (28 giá trị `CatalogDocTypeInput`: 15 mã chuẩn + 13 bí danh `snake_case`), `status?` (`"effective" | "amended" | "expired" | "not_yet_effective"`), `issuer?` (`1..120` ký tự, tự động trim), `year?` (số nguyên `1945..2100`), `search_in?` (`"all" | "number" | "title" | "content"` — giới hạn phạm vi khớp trường số hiệu, tiêu đề hoặc nội dung), `scope?` (`"central" | "provincial" | "all"` — phạm vi trung ương, địa phương hoặc tất cả), `province?` (`1..120` ký tự — slug chuẩn trong 64 mã `VietnamProvinceCode` hoặc tên/bí danh tỉnh thành được phân giải phía server; không thể kết hợp với `scope="central"`), `limit?` (`1..50`, mặc định `10`).
- **Kết quả:** `EvidencePack`.

### 2. `get_article`
- **Tham số:** `node_uri` (Canonical URI `8..256` ký tự, bắt buộc), `as_of_date?` (`YYYY-MM-DD`).
- **Kết quả:** `{ breadcrumbs: [{ node_uri, heading }], evidence_pack }`.

### 3. `get_law_as_of`
- **Tham số:** `doc_uri` (Canonical document URI `8..256` ký tự, bắt buộc), `as_of_date` (`YYYY-MM-DD`, bắt buộc), `locale?` (`"vi" | "en"`, tùy chọn — chọn ngôn ngữ hiển thị metadata và thông báo miễn trừ trách nhiệm).
- **Kết quả:** `{ doc_uri, as_of_date, consolidation_type: "synthesized" | "official_consolidated", official_source_disclaimer, evidence_pack }`.

### 4. `check_effectiveness`
- **Tham số:** `doc_uri_or_node_uri` (Canonical URI `8..256` ký tự, bắt buộc), `as_of_date` (`YYYY-MM-DD`, bắt buộc).
- **Kết quả:** `{ uri, as_of_date, effectiveness_status, valid_range, modifying_edges, warnings }` (`effectiveness_status` thuộc `effective | amended | expired | not_yet_effective`). Mỗi phần tử trong `modifying_edges[]` có `{ edge_id, relation_type, source_node_uri, effective_from, notes? }`, trong đó trường tùy chọn `notes` chứa ghi chú điều khoản chuyển tiếp ngoại lệ (chỉ xuất hiện trên cạnh `exception_to` có ghi chú luật định).

### 5. `compare_versions`
- **Tham số:** `node_uri` (Canonical URI `8..256` ký tự, bắt buộc), `date_a` (`YYYY-MM-DD`, bắt buộc), `date_b` (`YYYY-MM-DD`, bắt buộc).
- **Kết quả:** `{ node_uri, date_a, date_b, version_a_id, version_b_id, changed, diff_hunks, word_diff_ops?, amending_doc_number?, amending_doc_uri?, amendment_effective_date?, prior_version_date? }` (trong đó `diff_hunks[].op` thuộc `equal | insert | delete | replace`).

### 6. `get_related_laws`
- **Tham số:** `doc_uri` (Canonical document URI `8..256` ký tự, bắt buộc), `relation_types?` (tối đa 9 loại quan hệ ELI-Impact: `amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `implements`, `cites`, `exception_to`, `suspends`), `depth?` (`1..3`, mặc định `1`).
- **Kết quả:** `{ root_doc_uri, depth, edges }`.

### 7. `get_recent_changes`
- **Tham số:** `since_date` (`YYYY-MM-DD`, bắt buộc), `domains?` (tối đa 20 chuỗi), `impact_level?` (`low | medium | high | critical`).
- **Kết quả:** `{ since_date, changes }` trong đó mỗi mục đều có cờ `preliminary` cho tới khi hàng đợi rà soát bởi con người xác nhận (`change_type`: `published | amended | repealed | upcoming_effective`).

### 8. `get_wiki_topic`
- **Tham số:** `slug_or_query` (`1..500` ký tự, bắt buộc), `include_stale?` (boolean, mặc định `false`).
- **Kết quả:** `{ page_id, slug, category, title, summary_md, as_of_date, verification_status, staleness_reason, source_version_ids }`.

### 9. `verify_citation`
- **Tham số:** `claim_text` (`1..4000` ký tự, bắt buộc), `cited_doc_number` (`1..128` ký tự, bắt buộc), `cited_article?` (`1..128` ký tự), `as_of_date?` (`YYYY-MM-DD`).
- **Kết quả:** `{ verdict: "supported" | "partially_supported" | "contradicted" | "not_found" | "expired", citation_exists, effective_on_date, evidence_pack }`.

### 10. `check_obligations`
- **Tham số:** `entity_profile` (`EntityProfile`: bắt buộc `entity_type: "sme" | "hkd" | "llc" | "jsc" | "fdi" | "individual" | "other"`, tùy chọn `industry_code`, `annual_revenue_vnd`, `employee_count`, `region_code`, `tax_method: "deduction" | "direct" | "presumptive"`), `period_ym` (`YYYY-MM`, bắt buộc). *(Lưu ý: trên REST `POST /v1/law/compliance/obligations`, caller cũng có thể truyền `entity_profile_id` đã lưu thay cho `entity_profile` inline.)*
- **Kết quả:** `{ period_ym, obligations, warnings }` — đánh giá nghiêm ngặt trên các Quy tắc tuân thủ có `status = "human_approved"` gắn với `source_version_ids` chuẩn Gold.

### 11. `subscribe_changes`
- **Tham số:** `domains?` (tối đa 20 chuỗi), `doc_uris?` (tối đa 100 Canonical doc URI), `entity_profile_id?` (UUID), `webhook_url?` (`https://...` hoặc `null`), `subscription_scope?` (`"legal" | "business_risk_mst" | "both"`), `delivery_mode?` (`"in_app_only" | "webhook"`).
- **Kết quả:** `{ subscription_id, domains, doc_uris, entity_profile_id, webhook_url_host, signing_secret_once, subscription_scope?, delivery_mode?, created_at }` (`webhook_url_host` và `signing_secret_once` là `null` khi `delivery_mode="in_app_only"`).
- **Bất biến bảo mật (Security Invariants):**
  - `tenant_org_id` **không bao giờ** được chấp nhận làm tham số từ caller (bị từ chối nghiêm ngặt); giá trị này được gắn độc quyền phía server từ claim của gateway đã xác thực (các adapter trong `@dos.ai/law` và `dos-law` cũng tự động loại bỏ nếu LLM cố truyền vào).
  - `webhook_url` bắt buộc giao thức `https://` và bật chặn SSRF egress (từ chối loopback, dải IP riêng RFC 1918, link-local và dải IP cloud metadata).
  - `signing_secret_once` (`>= 32` ký tự) chỉ trả về đúng một lần lúc tạo và tuyệt đối không ghi log.

### 12. `assess_regulatory_impact`
- **Tham số:** `node_uri?` hoặc `doc_uri?` (bắt buộc ít nhất một, `8..256` ký tự), `date_a` (`YYYY-MM-DD`, bắt buộc, `<= date_b`), `date_b` (`YYYY-MM-DD`, bắt buộc), ít nhất một trong `entity_profile?` (`EntityProfile`), `entity_profile_id?` (UUID) hoặc `project_id?` (UUID), và tùy chọn `domains?` (tối đa 20 chuỗi). Từ chối nghiêm ngặt `tenant_org_id` (`additionalProperties: false`).
- **Kết quả:** `{ target_uri, date_a, date_b, impact_level, impact_basis?, added_obligations, modified_obligations, removed_obligations, affected_rule_codes, action_items, transition_notes, diff_summary, source_version_ids, human_review_required: true, warnings }`:
  - `impact_basis?` (`"mapped_obligations" | "unmapped_text_change" | "no_change"`): giải thích cơ sở tính `impact_level` — từ thay đổi nghĩa vụ `human_approved` đã ánh xạ (`mapped_obligations`), thay đổi lời văn pháp lý chưa có quy tắc ánh xạ (`unmapped_text_change`), hoặc không thay đổi (`no_change`).
  - `diff_summary` giữ nguyên các trường `amending_doc_*` và bổ sung tùy chọn `operative_amending_acts` (`OperativeAmendingAct[]`: `{ doc_uri, doc_number?, effective_date?, relation_type?, affected_node_uris? }`) cùng `consolidated_source_doc_number?`, `consolidated_source_doc_uri?`, `consolidated_source_effective_date?` để tách bạch nguồn Văn bản hợp nhất (`vbhn`) với văn bản sửa đổi có hiệu lực pháp lý trực tiếp.
- **An toàn thực thi & REST:** Gói trả phí (`law:read`). Endpoint REST tương ứng là `POST /v1/law/compliance/impact`. Chỉ đối chiếu quy tắc tuân thủ đã duyệt `human_approved` và luôn đặt `human_review_required: true`.

### 13. `search_precedents`
- **Tham số:** `q?` (`1..300` ký tự), `domain?` (`dan-su | hinh-su | hanh-chinh | kinh-doanh-thuong-mai | lao-dong | hon-nhan-gia-dinh | dat-dai | thue-tai-chinh | khac`), `status?` (`active | superseded | revoked`), `year?` (`2000..2100`), `doc_uri?` (Canonical Document URI), `page?` (`1..200`, mặc định `1`), `limit?` (`1..50`, mặc định `20`).
- **Kết quả:** `{ items: CaseLawPrecedentSummary[], total, page, limit, facets: { domains, statuses, years } }`. Gói Free (`GET /v1/law/case-law`).

### 14. `get_precedent`
- **Tham số:** `slug` (bắt buộc — chuỗi `1..160` ký tự lowercase kebab-case ASCII khớp `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`, ví dụ `an-le-so-01-2016-al`).
- **Kết quả:** `CaseLawPrecedentDetail` (kế thừa `CaseLawPrecedentSummary`, bổ sung `full_text` và `legal_bases: [{ id, citation_text, doc_uri, node_uri, linked_doc_title?, ordinal }]`, gắn nguồn chính thức `https://anle.toaan.gov.vn/`). Gói Free (`GET /v1/law/case-law/{slug}`).

### 15. `search_templates`
- **Tham số:** `q?` (`1..200` ký tự), `domain?` (`1..160` ký tự), `source_type?` (`all | procedure | appendix`, mặc định `all`), `status?` (`all | valid | amended | expired`, mặc định `all`), `as_of_date?` (`YYYY-MM-DD`), `page?` (`1..1000`, mặc định `1`), `limit?` (`1..100`, mặc định `20`).
- **Kết quả:** `{ items: TemplateItem[], pagination, as_of_date, filters, counts_by_source?, available_domains }`. Gói Free (`GET /v1/law/templates`).

### 16. `get_template`
- **Tham số:** `id` (bắt buộc — mã định danh chuẩn `5..200` ký tự khớp `/^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$/`, ví dụ `proc:1.000123-mau-01`), `as_of_date?` (`YYYY-MM-DD`).
- **Kết quả:** `TemplateDetail` (kế thừa `TemplateItem`, bổ sung `as_of_date`, `file_name`, `component_name`, `preview_text`, `legal_bases` và liên kết chính thức `source_url`/`download_url`). Gói Free (`GET /v1/law/templates/{id}`).

### 17. `check_business_risk`
- **Tham số:** `tax_code` (bắt buộc — MST doanh nghiệp 10 số, chi nhánh `10-3` hoặc CCCD hộ kinh doanh 12 số), `include_industries?` (boolean, mặc định `false`), `include_fuzzy_matches?` (boolean, mặc định `false`), `force_refresh?` (boolean, mặc định `false`).
- **Kết quả:** `{ tax_code, evaluated_at, entity_profile, overall_status, confirmed_signals, upcoming_notices?, fuzzy_candidates, official_deep_links, coverage_disclaimers }`.
- **Bảo mật & REST:** Gói trả phí (`law:risk:read`). Endpoint REST tương ứng bắt buộc `POST /v1/law/risk/lookup` (JSON body, không bao giờ dùng GET) để tránh lộ MST/CCCD vào URL log.

### 18. `check_invoice_vendor_risk`
- **Tham số:** `tax_code` (bắt buộc), `invoice_date` (`YYYY-MM-DD`, bắt buộc), `invoice_amount_vnd?` (số không âm), `same_day_total_vnd?` (số không âm), `invoice_type?` (`"vat_einvoice" | "sales_einvoice" | "pos_cash_register"`).
- **Kết quả:** `{ tax_code, invoice_date, temporal_verdict, applicable_regime, earliest_subsequent_adverse_notice_date, triggering_notices, statutory_citations, explanatory_dossier_checklist, warnings, business_risk_summary }`.
- **An toàn thực thi:** Gói trả phí (`law:risk:read`). Áp dụng ngưỡng thanh toán không dùng tiền mặt đã qua Gate 4 (`20.000.000 VND` trước `2025-07-01`; `5.000.000 VND` từ `2025-07-01`) và tự động fail-closed (`verification_required_unapproved_rule` + `EXECUTION_GATE_BLOCKED`) nếu thiếu quy tắc được duyệt.

### 23. `screen_decree_141`
- **Tham số:** `mode` (`"hkd_einvoice" | "sme_cit_exemption"`, bắt buộc), `annual_revenue_vnd` (số nguyên `0..1_000_000_000_000`, bắt buộc) cùng các trường theo chế độ (`entity_type`, `enterprise_type`, `tax_period_year?`, `locale?`, ...).
- **Kết quả:** Kết quả sàng lọc Nghị định 141/2026/NĐ-CP gồm `verdict`, `matched_rule_codes`, `citations`, `requires_accountant_verification: true` và `disclaimer`. Gói Free (`law:read`).

### 24. `screen_decree_441`
- **Tham số:** `mode` (`"cit_incentive" | "cash_exception"`, bắt buộc) cùng các trường theo chế độ (`entity_category`, `has_valid_certificate`, `expense_category`, `same_day_same_seller_amount_vnd`, ...).
- **Kết quả:** Kết quả sàng lọc Nghị định 441/2026/NĐ-CP gồm `verdict`, `matched_rule_codes`, `incentive_package?` / `cash_exception_detail?`, `citations`, `requires_accountant_verification: true` và `disclaimer`. Gói Free (`law:read`).

### 25. `check_vat_2027`
- **Tham số:** `category` (10 nhóm hàng hóa/dịch vụ, bắt buộc), `supply_date` (`YYYY-MM-DD`, bắt buộc), `invoice_date` (`YYYY-MM-DD`, bắt buộc), `transaction_type?`, `tax_method?` (`credit | direct_revenue`), `net_amount_vnd?`, `locale?` (`vi | en`).
- **Kết quả:** Kết quả kiểm tra chuyển tiếp thuế GTGT 2027 (`8% -> 10%` từ `2027-01-01`) theo Luật 48/2024/QH15, NQ 204/2025/QH15, NĐ 174/2025/NĐ-CP và quy tắc hóa đơn điện tử lưỡng thời (`status`, `regime`, `applicable_rate_percent`, `rate_badge`, `matched_rule_codes`, `reasons`, `warnings`, `invoice_action_steps`, `citations`, `calculation?`, `requires_accountant_verification: true`, `disclaimer`). Gói Free (`law:read`). Công cụ web: [https://luat.app/kiem-tra-vat-2027](https://luat.app/kiem-tra-vat-2027).

---

## Ví dụ gọi MCP bằng SDK

### TypeScript (`@dos.ai/law`)

```ts
import { DosLawMcpClient } from "@dos.ai/law";

const mcp = new DosLawMcpClient({ apiKey: process.env.DOS_API_KEY! });
await mcp.initialize();

const consolidated = await mcp.getLawAsOf({
  doc_uri: "vn/nd/2020/123-nd-cp",
  as_of_date: "2025-12-31",
  locale: "vi",
});
console.log(consolidated.structuredContent);
```

### Python (`dos-law` / `dos_law`)

```python
import os
from dos_law import DosLawMcpClient

mcp = DosLawMcpClient(api_key=os.environ["DOS_API_KEY"])
mcp.initialize()

consolidated = mcp.get_law_as_of(
    doc_uri="vn/nd/2020/123-nd-cp",
    as_of_date="2025-12-31",
    locale="vi",
)
print(consolidated["structuredContent"])
```

Để kiểm tra kết nối MCP từ terminal:

```bash
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check
```
