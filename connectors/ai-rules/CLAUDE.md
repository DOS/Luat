# Vietnamese Legal Engineering Rules (`DOS/Luat` · `api.dos.ai`)

Drop-in `CLAUDE.md` / `AGENTS.md` / `.clinerules` / `.roo/rules` instructions for AI coding agents working with Vietnamese legal citations, compliance logic, HS/FTA tariffs, TTHC administrative procedures, or **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, `https://api.dos.ai/v1/law`).

## 1. Gateway, Endpoints & Secret Hygiene

- **Unified Endpoints:**
  - Streamable HTTP MCP (`MCP 2025-03-26`): `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
  - OpenAPI v1 REST API: `https://api.dos.ai/v1/law` (Beta: `https://beta-api.dos.ai/v1/law`)
  - Developer Portal & Docs: `https://luat.app/api-mcp`
- **API Key Hygiene:** Always read `${DOS_API_KEY}` from the environment (`Authorization: Bearer ${DOS_API_KEY}`). **Never** hardcode, commit, print, or log real `dos_sk_...` keys or `whsec_...` webhook secrets.
- **Server-Bound Tenant Isolation:** Never include `tenant_org_id` in tool arguments or REST bodies — `api.dos.ai` binds tenant identity exclusively server-side from the authenticated `DOS_API_KEY`.

## 2. Non-Negotiable Legal Grounding & VBHN Invariants

1. **Zero Memory Citations:** Never cite Vietnamese document numbers (`doc_number`), article/clause/point numbers (`Điều`/`Khoản`/`Điểm`), or effective dates from training memory.
2. **Always Pin `as_of_date` (`YYYY-MM-DD`):** Every search, article inspection, effectiveness check, and citation verification must bind an explicit `as_of_date` (use the transaction/tax-period date or today UTC+7).
3. **Canonical ELI/AKN URIs (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`, `vn/tt/2021/78-2021-tt-btc`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`.
   - Strictly increasing depth order: `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6); normalize via NFD diacritic stripping (`Đ`/`đ` -> `d`).
4. **Required Citation Output Fields:** Every cited provision must surface `doc_number`, `node_uri`, immutable `uuidv7` `version_id`, `effectiveness_at_date` + `valid_range`, `official_url`, and any `silver` `quality_tier` / `warnings` caveats.
5. **VBHN Primary-Source Verification:** *Văn bản hợp nhất* (`doc_type: "vbhn"` or `get_law_as_of` `consolidation_type: "official_consolidated"` / `"synthesized"`) is a consolidated reference document, **not** an independent primary source of law. Always surface `consolidation_type` and `official_source_disclaimer`, and verify the underlying primary promulgating/amending statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation` before emitting binding conclusions.

## 3. Exact 22 MCP Tools (`mcp/tools.json` — `17 Free / 5 Paid`, `21 Read-Only / 1 Write`)

Only call or document these exact 22 canonical tools (`17 Free / 5 Paid`; `21 Read-Only / 1 Write`, with `subscribe_changes` as the sole write tool):

1. `search_laws(query, domains?, as_of_date?, min_tier?, doc_type?, status?, issuer?, year?, search_in?, scope?, province?, limit?)` *(Free · Read-Only)* — Never combine `province` with `scope: "central"`.
2. `get_article(node_uri, as_of_date?)` *(Free · Read-Only)* — Exact clause/article, hierarchy breadcrumbs, and active amendments.
3. `get_law_as_of(doc_uri, as_of_date, locale?)` *(Free · Read-Only)* — Consolidated document view; always preserve `consolidation_type` (`synthesized` vs `official_consolidated`) and `official_source_disclaimer`, and verify primary statutes for VBHN.
4. `check_effectiveness(doc_uri_or_node_uri, as_of_date)` *(Free · Read-Only)* — Deterministic temporal validity and `modifying_edges`.
5. `compare_versions(node_uri, date_a, date_b)` *(Free · Read-Only)* — Structured clause-level diff (`version_a_id`, `version_b_id`, `diff_hunks`, `word_diff_ops`).
6. `get_related_laws(doc_uri, relation_types?, depth?)` *(Free · Read-Only)* — Graph traversal (`amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `implements`, `cites`, `exception_to`, `suspends`; `depth` `1..3`).
7. `get_recent_changes(since_date, domains?, impact_level?)` *(Free · Read-Only)* — New/amended/repealed/upcoming changes; flag `preliminary: true` items.
8. `get_wiki_topic(slug_or_query, include_stale?)` *(Free · Read-Only)* — Discovery-only Legal Wiki summary; inspect `verification_status` & `staleness_reason`.
9. `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)` *(Free · Read-Only)* — Anti-hallucination existence, effectiveness, and claim-support verifier.
10. `check_obligations(entity_profile, period_ym)` *(Paid · Read-Only)* — Deterministic `human_approved` Compliance Rules (`status: "human_approved"` + Gold `source_version_ids`).
11. `subscribe_changes(domains?, doc_uris?, entity_profile_id?, webhook_url?, subscription_scope?, delivery_mode?)` *(Paid · Write)* — Legal Watch in-app or HTTPS webhook registration (`webhook_url` enforces HTTPS-only + SSRF blocking; `tenant_org_id` server-bound).
12. `assess_regulatory_impact(node_uri? | doc_uri?, date_a, date_b, entity_profile? | entity_profile_id? | project_id?, domains?)` *(Paid · Read-Only)* — Deterministic before-vs-after regulatory impact assessment correlating legal diffs with `human_approved` compliance obligations (`POST /v1/law/compliance/impact`; always `human_review_required: true`).
13. `search_precedents(q?, domain?, status?, year?, doc_uri?, page?, limit?)` *(Free · Read-Only)* — Search official Supreme People's Court Precedents (*Án lệ TANDTC*; `GET /v1/law/case-law`).
14. `get_precedent(slug)` *(Free · Read-Only)* — Full Supreme People's Court Precedent detail with `https://anle.toaan.gov.vn/` `source_url` and linked statutory `legal_bases` (`GET /v1/law/case-law/{slug}`).
15. `search_templates(q?, domain?, source_type?, status?, as_of_date?, page?, limit?)` *(Free · Read-Only)* — Search official Vietnamese Legal Templates, Forms & Curated Contracts (*Biểu mẫu pháp lý & Hợp đồng mẫu*; `GET /v1/law/templates`).
16. `get_template(id, as_of_date?)` *(Free · Read-Only)* — Full Official Legal Template or Curated Contract detail by canonical ID (`proc:<id>`, `app:<version_id>`, or `curated:<slug>`) with official `*.gov.vn`/`vbpl.vn`/`quochoi.vn` `download_url`/`source_url` for `proc:`/`app:`, `docx_download_path` for `curated:`, and `legal_bases` (`GET /v1/law/templates/{id}`).
17. `check_business_risk(tax_code, include_industries?, include_fuzzy_matches?, force_refresh?)` *(Paid · Read-Only)* — Vietnamese taxpayer registration status (MST/HKD) & public risk bulletins (REST route is strictly `POST /v1/law/risk/lookup` JSON body, never GET).
18. `check_invoice_vendor_risk(tax_code, invoice_date, invoice_amount_vnd?, same_day_total_vnd?, invoice_type?)` *(Paid · Read-Only)* — Point-in-time e-invoice vendor risk evaluation against historical adverse tax notice windows and Gate 4 human-approved cashless thresholds.
19. `search_hs_codes(query, chapter?, level?, regime?, as_of?, limit?)` *(Free · Read-Only)* — Search Vietnam 2/4/6/8-digit HS nomenclature codes with point-in-time MFN and best FTA tariff highlights across 21 canonical regimes (`GET /v1/law/hs-codes`).
20. `get_hs_tariff(hs_code, regime?, as_of?)` *(Free · Read-Only)* — Full Vietnam HS code hierarchy, child subheadings, and point-in-time MFN/NORMAL/EXPORT/VAT/SCT & preferential FTA tariff rates with `co_form` and Decree provenance (`GET /v1/law/hs-codes/{code}`).
21. `search_procedures(q?, level?, agency_code?, category?, full_process?, page?, page_size?)` *(Free · Read-Only)* — Search 7,145 Vietnamese Administrative Procedures (TTHC) from DVCQG (`GET /v1/law/procedures`).
22. `get_procedure(code_or_slug, as_of_date?)` *(Free · Read-Only)* — Full Vietnamese Administrative Procedure (TTHC) detail including dossier components, fees, steps, attachments, `https://dichvucong.gov.vn/` provenance, and deterministic point-in-time legal-basis drift alerts (`GET /v1/law/procedures/{codeOrSlug}`).

## 4. Pre-HTTP HS/FTA & TTHC Guardrails

- **Pre-HTTP HS Code Validation (`search_hs_codes`, `get_hs_tariff`):** Validate inputs before any HTTP/MCP call: `hs_code` must match `^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$` (prefer 8-digit national tariff lines for duty estimation), `chapter` matches `^[0-9]{2}$`, `level` in `{2, 4, 6, 8}`, `as_of` is `YYYY-MM-DD`, and `regime` is one of the 21 canonical regimes (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, `VIFTA`). Always surface Certificate of Origin (`co_form`) requirements + `MFN` fallback, verify non-null `source_doc_uri` (canonical `vn/...`) via `check_effectiveness` + `verify_citation`, require any non-null `source_url` to be HTTPS on `*.gov.vn`/`vbpl.vn`/`quochoi.vn` (flag null provenance for manual verification), and never fabricate rates or USD/VND exchange rates.
- **Pre-HTTP TTHC Validation & `https://dichvucong.gov.vn/` Provenance (`search_procedures`, `get_procedure`):** Validate `code_or_slug` against `^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$` (reject `..`, slashes, whitespace), `level` in `{"ministry", "province", "ward"}`, and `as_of_date` (`YYYY-MM-DD`) before any HTTP/MCP call. Enforce that every TTHC `source_url` is strictly prefixed with `https://dichvucong.gov.vn/`. Always surface `has_drift_alert` and every `legal_bases[]` entry with `drift_alert === true`, plus its `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) and `drift_message`, verify drifted `doc_uri`s via `check_effectiveness` + `verify_citation`, and flag `doc_uri: null` entries for manual verification on `https://dichvucong.gov.vn/`.

## 5. Fail-Closed Verification, Knowledge-vs-Execution Split & Disclaimer

- **Fail-Closed Citation Gate:** Never emit a binding legal citation unless `check_effectiveness` confirms validity at `as_of_date` AND `verify_citation` returns `verdict === "supported"`, `citation_exists === true`, and `effective_on_date === true` with `evidence_pack.confidence !== "insufficient_evidence"`. Abstain explicitly on `"not_found"` or insufficient evidence; narrow `"partially_supported"`; mark `"expired"` with `valid_range` and trace replacements via `get_related_laws`.
- **Fail-Closed Execution Gate:** Never compute tax rates, thresholds, penalties, or filing deadlines from `get_wiki_topic`, `get_recent_changes`, or `silver`-tier prose. Production compliance calculations require `check_obligations` rules with `status: "human_approved"` and Gold `source_version_ids`; stop and escalate to human review if missing, stale, or returning `402` / `EXECUTION_GATE_BLOCKED`.
- **Webhook Verification:** Verify incoming deliveries with constant-time `HMAC-SHA256` over `"<timestamp>.<raw_request_body>"` using `@dos.ai/law` (`assertValidWebhookSignature`) or `dos-law` (`assert_valid_webhook_signature`), enforcing ±300s timestamp replay checks and UUID `X-DOS-Legal-Delivery-Id` deduplication.
- **Offline / CI Guardrails:** Validate URIs and citations locally with `npx --package @dos.ai/law dos-law-check uri-check <uri>` and `dos-law-check audit-citations <file> --fail-on-invalid`, and gate Markdown/legal commits with the `dos-law-audit-citations-strict` `pre-commit` hook (`scripts/precommit-audit-citations.mjs --strict`).
- **Bilingual Non-Professional-Advice Disclaimer (include in user-facing legal/tax outputs):**
  - **EN:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
  - **VI:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
