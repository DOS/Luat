---
description: "Run a 1-command bilingual Vietnamese legal & compliance check (citations, effectiveness, VBHN primary-source check, obligations, precedents, templates, business/invoice risk, and regulatory impact) at an explicit as_of_date."
argument-hint: "<legal claim, citation, tax/compliance query, or MST> [--as-of YYYY-MM-DD]"
---

# Bilingual Vietnamese Legal & Compliance Check (`/dos-law:luat-check`)

Execute a comprehensive, fail-closed Vietnamese legal and compliance check for `$ARGUMENTS` using the `dos-law` Streamable HTTP MCP server (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 22 structured tools) and REST API v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Non-Negotiable Grounding & VBHN Invariants

1. **Zero Memory Citations:** Never invent or recall Vietnamese `doc_number`s, article/clause numbers (`Điều`/`Khoản`/`Điểm`), tax rates, thresholds, deadlines, or repeal status from training memory.
2. **Mandatory `as_of_date` (`YYYY-MM-DD`):** Always pin an explicit `as_of_date`. Extract `--as-of YYYY-MM-DD` (or the transaction/tax-period date) from `$ARGUMENTS`; if omitted, resolve today's `YYYY-MM-DD` date (`Asia/Ho_Chi_Minh`, UTC+7) and state it explicitly.
3. **Canonical ELI/AKN URI Grammar (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`.
   - Strictly increasing depth order: `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6).
4. **VBHN Primary-Source Verification:** *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`, or `get_law_as_of` with `consolidation_type: "official_consolidated"` / `"synthesized"`) is a consolidated reference document only — **never** an independent primary source of law. Always surface `consolidation_type` and `official_source_disclaimer`, then trace and verify the underlying primary promulgating/amending statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
5. **Secret & Tenant Isolation Hygiene:** Never read, print, or emit real `dos_sk_...` keys or `whsec_...` secrets. Never pass `tenant_org_id` as a tool argument (`api.dos.ai` binds tenant identity strictly server-side from `${DOS_API_KEY}`). Never combine `province` with `scope: "central"` in `search_laws`.

## Step-by-Step Verification Workflow

1. **Discover & Inspect Statutory Grounds (Knowledge Tier — Free, Read-Only):**
   - Call `search_laws(query, as_of_date, min_tier?, domains?, doc_type?, status?, issuer?, year?, search_in?, scope?, province?, limit?)` to locate governing provisions and Canonical URIs.
   - Call `get_article(node_uri, as_of_date?)` for exact clause text, breadcrumbs, and active amendments.
   - Call `get_law_as_of(doc_uri, as_of_date, locale?)` when a consolidated point-in-time view is needed (always preserve `consolidation_type` and `official_source_disclaimer`).
   - Use `compare_versions(node_uri, date_a, date_b)`, `get_related_laws(doc_uri, relation_types?, depth?)`, `get_recent_changes(since_date, domains?, impact_level?)` (flagging `preliminary: true`), and `get_wiki_topic(slug_or_query, include_stale?)` (discovery only; never binding) when tracing legislative history or transitions.
2. **Run Mandatory Dual-Step Citation Verification (Fail Closed):**
   - **Step A (`check_effectiveness`):** Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and inspect `effectiveness_status` (`effective`, `amended`, `expired`, `not_yet_effective`), `valid_range`, `modifying_edges`, and `warnings`.
   - **Step B (`verify_citation`):** Call `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)` and require `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` AND `evidence_pack.confidence !== "insufficient_evidence"`.
   - **Fail-Closed Policy:**
     - `partially_supported` -> narrow the conclusion strictly to what `evidence_pack.evidence` proves.
     - `expired` / `not_yet_effective` / `effective_on_date === false` -> mark **NOT EFFECTIVE**, report `valid_range`, and trace replacements via `get_related_laws`.
     - `contradicted` -> reject the claim and quote the contradicting primary provision.
     - `not_found` / `citation_exists === false` / `insufficient_evidence` -> **abstain explicitly**; never fabricate fallback citations.
3. **Optional Domain Extensions (Invoke Only When Relevant to `$ARGUMENTS`):**
   - **Compliance Obligations & Impact (Paid — Execution Gate):** Use `check_obligations(entity_profile, period_ym)` strictly backed by `status: "human_approved"` rules and Gold `source_version_ids` (halt on missing rules or `402` / `EXECUTION_GATE_BLOCKED`). Use `assess_regulatory_impact` when comparing before-vs-after obligations (always surface `human_review_required: true`).
   - **Supreme Court Precedents (Free):** Use `search_precedents` / `get_precedent(slug)` citing `precedent_number`, `status`, official `https://anle.toaan.gov.vn/` `source_url`, and verified `legal_bases`.
   - **Official Legal Templates (Free):** Use `search_templates` / `get_template(id, as_of_date?)` (`proc:<id>`, `app:<version_id>`, or `curated:<slug>` + `docx_download_path`), verifying `effectiveness_status` and official `*.gov.vn` / `vbpl.vn` / `quochoi.vn` links.
   - **2026–2027 Deterministic Tax & VAT Screeners (Free):** Use `screen_decree_141` (Decree `141/2026/NĐ-CP`), `screen_decree_441` (Decree `441/2026/NĐ-CP`), `check_vat_2027` (Vietnam VAT 2027 `8% -> 10%` cutover), or `check_pit_bhxh_2026` (Vietnam PIT Law `109/2025/QH15`, Decree `253/2026/NĐ-CP` Art. 50(2) 5M VND short-term threshold & BHXH/BHYT/BHTN), always preserving `requires_accountant_verification: true` and exact statutory citations.
   - **Business & E-Invoice Vendor Risk (Paid):** Use `check_business_risk(tax_code)` or `check_invoice_vendor_risk(tax_code, invoice_date, ...)`, surfacing `official_deep_links`, `coverage_disclaimers`, and failing closed on `verification_required_unapproved_rule` (`EXECUTION_GATE_BLOCKED`).
   - **Legal Watch (Paid — Write, Explicit User Request Only):** Only invoke `subscribe_changes` when the user explicitly requests creating a monitoring subscription or HTTPS webhook.

## Bilingual Output Format (EN / VI)

Respond in the user's language (English or Vietnamese, or side-by-side when requested) with:
1. **Verdict & Evaluated Date / Kết luận & Ngày đối chiếu:** `VERIFIED` / `PARTIAL` / `FAIL CLOSED` at `as_of_date`.
2. **Verified Citations / Căn cứ pháp lý đã kiểm chứng:** `doc_number`, Điều/Khoản/Điểm, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_status` + `valid_range`, and `official_url`.
3. **VBHN & Caveats / Lưu ý VBHN & Cảnh báo:** `consolidation_type` + `official_source_disclaimer` (if VBHN/consolidated), `quality_tier` (`silver` warning), `warnings`, and any `human_review_required: true` notices.
4. **Mandatory Disclaimer:** Include the EN/VI non-professional-advice disclaimer above.
