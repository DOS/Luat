---
description: "Audit Markdown docs, contracts, prompts, or code diffs for Vietnamese legal citations, Canonical ELI/AKN URIs, temporal validity, Knowledge-vs-Execution gates, and secret/endpoint hygiene."
argument-hint: "<file paths, glob, or diff target> [--as-of YYYY-MM-DD]"
---

# Vietnamese Legal Citation & Compliance Audit (`/dos-law:luat-audit`)

Audit the files or diff specified in `$ARGUMENTS` for citation integrity, temporal accuracy (`as_of_date`), Canonical ELI/AKN URI syntax, Knowledge-vs-Execution safety, and repository security hygiene using `https://api.dos.ai/mcp/law` (`dos-law`) and `https://api.dos.ai/v1/law`.

## Scope & Hygiene Pre-Check (Fail Immediately on Violations)

1. **Secret Hygiene:** Confirm zero hardcoded `dos_sk_...` API keys, `whsec_...` webhook secrets, or raw Bearer tokens exist in the audited files — only `${DOS_API_KEY}` or environment-variable placeholders are permitted.
2. **Endpoint Hygiene:** Confirm all DOS Legal Core URLs use `https://api.dos.ai/v1/law`, `https://api.dos.ai/mcp/law` (or `https://beta-api.dos.ai/...` for Beta), and `https://luat.app/api-mcp` — reject any legacy/retired subdomain references.
3. **Offline CLI Cross-Check (when available in repo):** Suggest or run `npx --package @dos.ai/law dos-law-check uri-check <uri>` or `node scripts/precommit-audit-citations.mjs --strict --as-of <YYYY-MM-DD> <files>` for deterministic local verification.

## Audit Workflow (All 22 `mcp/tools.json` Tools Mapped)

1. **Extract Targets & Pin `as_of_date` (`YYYY-MM-DD`):**
   - Collect every Vietnamese document reference (`doc_number`, e.g., `123/2020/NĐ-CP`), article/clause mention (`Điều`/`Khoản`/`Điểm`), and Canonical URI (`vn/...`).
   - Pin an explicit `as_of_date` (`--as-of YYYY-MM-DD`, document effective date, or today UTC+7).
2. **Validate Canonical URI Grammar:**
   - Check each `vn/...` URI is `8..256` chars, lowercase ASCII, matches `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]`, and maintains strictly increasing structural depth (`part`/`app` < `ch` < `sec` < `art` < `cl` < `pt`).
3. **Resolve & Verify Every Citation (Fail Closed):**
   - Use `search_laws` (never combining `province` with `scope: "central"`) to resolve document numbers without Canonical URIs.
   - Use `get_article` / `get_law_as_of` / `compare_versions` / `get_related_laws` / `get_recent_changes` / `get_wiki_topic` to inspect exact text, consolidation disclaimers (`synthesized` vs `official_consolidated`), date diffs, amendment edges, and `preliminary` / `stale` flags.
   - Run `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)` on every legal citation.
   - **Fail the audit** if any citation yields `verdict` in `{"not_found", "expired", "contradicted"}`, `effectiveness_status` in `{"expired", "not_yet_effective"}`, `citation_exists !== true`, `effective_on_date !== true` (`false` or unconfirmed), `verdict === "partially_supported"` without explicit claim narrowing, or `evidence_pack.confidence === "insufficient_evidence"`.
4. **Audit Execution & Webhook Safety Boundaries (if compliance rules or webhooks appear in target):**
   - **Knowledge vs. Execution Split:** Statutory tax rates, thresholds, and filing deadlines MUST be backed by `check_obligations(entity_profile, period_ym)` rules with `status: "human_approved"` and Gold `source_version_ids` — never inferred from `get_wiki_topic` prose or `silver` snippets. Halt and escalate on missing rules, stale warnings, or `402` / `EXECUTION_GATE_BLOCKED`.
   - **Legal Watch Webhooks (`subscribe_changes`):** Verify callers NEVER pass `tenant_org_id` (server-bound to `api.dos.ai` auth), enforce public `https://` SSRF-safe `webhook_url`, protect `signing_secret_once` (`>= 32` chars), and validate incoming `X-DOS-Legal-Timestamp` (300s window), `X-DOS-Legal-Delivery-Id` (UUID), and `X-DOS-Legal-Signature` (`HMAC-SHA256`).
   - **Regulatory Impact Assessment (`assess_regulatory_impact`):** Verify callers supply `node_uri` or `doc_uri`, `date_a <= date_b`, and `entity_profile` / `entity_profile_id` / `project_id` (never `tenant_org_id`), and always surface `human_review_required: true` alongside `added_obligations`, `modified_obligations`, `removed_obligations`, and `diff_summary`.
   - **Supreme Court Precedents (`search_precedents`, `get_precedent`):** Verify callers cite `precedent_number`, kebab-case `slug`, `status` (`active`/`superseded`/`revoked`), official `https://anle.toaan.gov.vn/` `source_url`, and verify linked statutory `legal_bases` via `verify_citation` + `version_id` (never treat a precedent as overriding a later amended statute).
   - **Official Legal Templates (`search_templates`, `get_template`):** Verify callers check `effectiveness_status` at `as_of_date`, validate `download_url`/`source_url` strictly on `https://*.gov.vn` / `vbpl.vn` / `quochoi.vn`, verify `legal_bases` via `verify_citation` + `version_id`, and never recommend expired forms or fabricated download links.
   - **Business Risk & E-Invoice Checks (`check_business_risk`, `check_invoice_vendor_risk`):** Verify seller tax codes (`MST` / `CCCD` HKD) are sent via `POST /v1/law/risk/lookup` JSON body (never GET query params), surface `official_deep_links` & `coverage_disclaimers`, and fail closed on `verification_required_unapproved_rule` (`EXECUTION_GATE_BLOCKED`).
   - **Vietnam HS Codes & FTA Tariffs (`search_hs_codes`, `get_hs_tariff`):** Verify 2/4/6/8-digit HS codes, 21 canonical tariff regimes, point-in-time `as_of` dates, official `https://*.gov.vn` / `vbpl.vn` / `quochoi.vn` `source_url`, and statutory Decree provenance (`source_doc_uri`).
   - **Vietnam Administrative Procedures (`search_procedures`, `get_procedure`):** Verify DVCQG procedure codes/slugs, `https://dichvucong.gov.vn/` `source_url`, implementation level (`ministry`/`province`/`ward`), and point-in-time `legal_bases[].drift_alert` warnings (`expired`, `partially_repealed`, `amended`, `not_yet_effective`).
   - **2026–2027 Deterministic Tax & VAT Screeners (`screen_decree_141`, `screen_decree_441`, `check_vat_2027`, `check_pit_bhxh_2026`):** Screen Decree `141/2026/NĐ-CP`, Decree `441/2026/NĐ-CP`, Vietnam VAT 2027 cutover (`8% -> 10%` on `2027-01-01`), and Vietnam PIT/BHXH 2026 (Law `109/2025/QH15` & Decree `253/2026/NĐ-CP` Art. 50(2)), always preserving `requires_accountant_verification: true` and exact statutory citations.

## Output Format

Report:
- **Overall Audit Status:** `PASS` or `FAIL` (fail-closed) with evaluated `as_of_date`
- **Citation Table:** `location | cited_doc_number / node_uri | version_id | effectiveness_status | verify_citation verdict | official_url | action`
- **Security & Boundary Findings:** Secret hygiene, endpoint hygiene, and Knowledge-vs-Execution checks
