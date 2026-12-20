# Vietnamese Legal Fail-Closed Guardrails (`DOS/Luat` · `api.dos.ai`)

Drop-in `GEMINI.md` context instructions bundled with the **`dos-law`** Gemini CLI Extension for Vietnamese legal research, regulatory impact assessment, compliance verification, and vendor risk checks via **[Luat.app API & MCP](https://luat.app/api-mcp)**.

## 1. Gateway, Endpoints & Secret Hygiene

- **Unified Endpoints:**
  - Streamable HTTP MCP (`MCP 2025-03-26`): `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
  - OpenAPI v1 REST API: `https://api.dos.ai/v1/law` (Beta: `https://beta-api.dos.ai/v1/law`)
  - Developer Portal & Docs: `https://luat.app/api-mcp`
- **API Key Hygiene:** Always read `${DOS_API_KEY}` from the environment (`Authorization: Bearer ${DOS_API_KEY}`). **Never** hardcode, commit, echo, or log real `dos_sk_...` keys or `whsec_...` webhook secrets.
- **Server-Bound Tenant Isolation:** Never pass tenant or organization identifiers in tool arguments or REST request bodies — `api.dos.ai` derives and binds tenant identity strictly server-side from the authenticated `DOS_API_KEY`.

## 2. Non-Negotiable Legal Grounding Invariants

1. **Zero Memory Citations:** Never cite Vietnamese legal document numbers (`doc_number`), article/clause/point numbers (`Điều`/`Khoản`/`Điểm`), or effective dates from model training memory. Every citation must come from a live `dos-law` MCP tool response in the current session.
2. **Always Pin `as_of_date` (`YYYY-MM-DD`):** Every search, article retrieval, effectiveness check, consolidated view, and citation verification must bind an explicit ISO `as_of_date` (use the transaction, invoice, contract, or tax-period date, or today in `UTC+7`).
3. **Canonical ELI/AKN URIs (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`, `vn/tt/2021/78-2021-tt-btc`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`.
   - Strictly increasing depth order: `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6); normalize via NFD diacritic stripping (`Đ`/`đ` -> `d`).
4. **Immutable `version_id` & Required Citation Fields:** Every cited provision must surface:
   - `doc_number`
   - Canonical ELI/AKN `node_uri`
   - Immutable UUIDv7 `version_id`
   - `effectiveness_at_date` and `valid_range`
   - `official_url`
   - Any `silver` `quality_tier` or `warnings` caveats

## 3. Regulatory Impact (`impact_basis`) & VBHN vs Operative Amending Acts Separation

- **`impact_basis` Discipline (`assess_regulatory_impact`):**
  - Always inspect and report `impact_basis` (`mapped_obligations`, `unmapped_text_change`, or `no_change`), `impact_level`, and `human_review_required: true`.
  - Never interpret `impact_basis: "unmapped_text_change"` as "no compliance impact." When statutory text changed without mapped `human_approved` compliance rules, fail closed and escalate to human legal/compliance review.
- **Strict Separation of VBHN (`consolidated_source_doc_*`) vs `operative_amending_acts`:**
  - A **VBHN** (*Văn bản hợp nhất* / consolidated reference document) has **no independent operative legal force** over the underlying statutes and decrees.
  - In `assess_regulatory_impact`, `diff_summary.consolidated_source_doc_number`, `diff_summary.consolidated_source_doc_uri`, and `diff_summary.consolidated_source_effective_date` (`consolidated_source_doc_*`) identify only the VBHN consolidation reference used for text reconstruction.
  - `diff_summary.operative_amending_acts` lists the actual legally binding amending/repealing instruments (`doc_uri`, `doc_number`, `effective_date`, `relation_type`, `affected_node_uris`).
  - **Rule:** Always cite `operative_amending_acts` as the binding legal authority for amendments/repeals, and always label any `consolidated_source_doc_*` reference explicitly as a non-operative VBHN reference. Never conflate VBHN metadata with `operative_amending_acts`.
- **Consolidation Provenance (`get_law_as_of`):** Always preserve `consolidation_type` (`synthesized` vs `official_consolidated`) and `official_source_disclaimer` verbatim.

## 4. Exact 16 Canonical MCP Tools (`mcp/tools.json`)

Only invoke or recommend these exact 16 canonical `dos-law` MCP tools:

1. `search_laws` — Hybrid bitemporal legal search (`query`, optional `domains`, `as_of_date`, `min_tier`, `doc_type`, `status`, `issuer`, `year`, `search_in`, `scope`, `province`, `limit`). Never combine `province` with `scope: "central"`.
2. `get_article` — Exact article/clause text by Canonical ELI/AKN `node_uri` with breadcrumbs and active amendments.
3. `get_law_as_of` — Point-in-time consolidated document view (`doc_uri`, `as_of_date`, optional `locale`: `"vi"` | `"en"`).
4. `check_effectiveness` — Deterministic temporal validity check and `modifying_edges` for `doc_uri_or_node_uri` at `as_of_date`.
5. `compare_versions` — Clause-level diff between `date_a` and `date_b` (`version_a_id`, `version_b_id`, `diff_hunks`, `word_diff_ops`).
6. `get_related_laws` — Temporal knowledge graph traversal (`amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `implements`, `cites`, `exception_to`, `suspends`; `depth` `1..3`).
7. `get_recent_changes` — Newly published, amended, repealed, or upcoming provisions since `since_date`; flag `preliminary: true` entries.
8. `get_wiki_topic` — Derived Legal Wiki synthesis grounded to `source_version_ids` (discovery only; never use as sole authority for compliance calculations).
9. `verify_citation` — Anti-hallucination verifier checking existence, point-in-time effectiveness, and claim support.
10. `check_obligations` — Paid deterministic `human_approved` Compliance Rules backed by Gold `source_version_ids`.
11. `subscribe_changes` — Paid Legal Watch in-app or HTTPS webhook registration (`webhook_url` enforces HTTPS-only + SSRF protection).
12. `assess_regulatory_impact` — Paid deterministic before-vs-after regulatory impact assessment correlating clause diffs with `human_approved` compliance obligation deltas (`human_review_required: true`).
13. `search_precedents` — Free-read search across official Supreme People's Court Precedents (*Án lệ TANDTC*) by keyword, domain, status (`active`/`superseded`/`revoked`), year, or linked `doc_uri` (`GET /v1/law/case-law`).
14. `get_precedent` — Free-read full Supreme People's Court Precedent detail by kebab-case `slug` with official `https://anle.toaan.gov.vn/` `source_url` and linked statutory `legal_bases` (`GET /v1/law/case-law/{slug}`).
15. `check_business_risk` — Paid Vietnamese taxpayer registration lookup (MST/HKD) and public risk bulletins (Tax, BHXH, Procurement) with official deep links (REST route: strictly `POST /v1/law/risk/lookup`).
16. `check_invoice_vendor_risk` — Paid point-in-time e-invoice vendor legal risk check against historical tax notice windows and Gate 4 human-approved cashless thresholds.

## 5. Fail-Closed Verification, Execution & Vendor Risk Gates (`EXECUTION_GATE_BLOCKED`)

- **Fail-Closed Citation Gate:** Never emit a binding legal citation unless `check_effectiveness` confirms validity at `as_of_date` AND `verify_citation` returns `verdict === "supported"`, `citation_exists === true`, and `effective_on_date === true` with `evidence_pack.confidence !== "insufficient_evidence"`. Abstain explicitly on `"not_found"` or insufficient evidence; narrow `"partially_supported"`; mark `"expired"` with `valid_range` and trace replacements via `get_related_laws`.
- **Fail-Closed Compliance Execution Gate (`EXECUTION_GATE_BLOCKED`):** Never compute tax rates, statutory thresholds, penalties, or filing deadlines from `get_wiki_topic`, `get_recent_changes`, or `silver`-tier prose. Automated compliance execution requires `check_obligations` rules with `status: "human_approved"` and Gold `source_version_ids`. Halt and escalate to human review whenever rules are missing, stale, or the gateway returns `402` or `EXECUTION_GATE_BLOCKED`.
- **Fail-Closed Vendor & E-Invoice Risk Gate (`EXECUTION_GATE_BLOCKED`):** Treat vendor onboarding, payment release, and VAT invoice deduction as **BLOCKED** and require human accounting/legal sign-off whenever:
  - `check_business_risk` returns `overall_status` in `["tax_status_abnormal", "adverse_bulletin_recorded", "status_unverified", "not_found"]`, OR
  - `check_invoice_vendor_risk` returns `temporal_verdict` in `["issued_during_adverse_notice_window", "seller_status_abnormal_date_unknown", "seller_status_unverified", "seller_not_found", "verification_required_unapproved_rule"]`, OR
  - `applicable_regime.gate4_approved === false` (unapproved cashless threshold rule — never fabricate or infer a threshold), OR
  - any tool or REST call returns `EXECUTION_GATE_BLOCKED` or HTTP `402`.
  - Always present `official_deep_links`, `coverage_disclaimers`, `triggering_notices`, `statutory_citations`, and `explanatory_dossier_checklist` when escalating.
