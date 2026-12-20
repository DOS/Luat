# MCP Server Tool Reference (18 Tools)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](/broken/pages/Vy1VEsqrB6G2D8WIxiv8)

* **Endpoint:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
* **Transport:** Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`)
* **Auth:** Dual authentication — `Authorization: Bearer dos_sk_...` (1 unified `DOS.AI` key across `api.dos.ai`) **or** 1-click **DOS.Me OAuth 2.1** Authorization Code + PKCE S256 (scopes: `law:read`, `law:risk:read`, `law:watch:write`; RFC 9728 discovery at `GET /.well-known/oauth-protected-resource/mcp/law`; rolled out via Gateway `LAW_MCP_OAUTH_ENABLED`).
* **Machine-Readable Manifest (`inputSchema` + `outputSchema`):** [`../mcp/tools.json`](../../../../mcp/tools.json)

All retrieval and verification tools return structured [`EvidencePack`](../../../../specs/evidence-pack.md) payloads grounded to stable Canonical URIs (`node_uri`) and immutable `uuidv7` `version_id`s.

***

## Tool Summary

| #  | Tool                        | Signature                                                                                                                         | Primary Purpose                                                                                                                                                        |
| -- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | `search_laws`               | `search_laws(query, domains?, as_of_date?, min_tier?, doc_type?, status?, issuer?, year?, search_in?, scope?, province?, limit?)` | Hybrid search (exact + FTS + vector + graph rerank) filtered by temporal validity, metadata, field scope, jurisdiction scope, and province                             |
| 2  | `get_article`               | `get_article(node_uri, as_of_date?)`                                                                                              | Exact clause/article + hierarchy breadcrumbs + active amendments                                                                                                       |
| 3  | `get_law_as_of`             | `get_law_as_of(doc_uri, as_of_date, locale?)`                                                                                     | Point-in-time consolidated view (`synthesized` vs `official_consolidated`)                                                                                             |
| 4  | `check_effectiveness`       | `check_effectiveness(doc_uri_or_node_uri, as_of_date)`                                                                            | Deterministic temporal & relation validity check                                                                                                                       |
| 5  | `compare_versions`          | `compare_versions(node_uri, date_a, date_b)`                                                                                      | Structured clause-level diff between two legal dates                                                                                                                   |
| 6  | `get_related_laws`          | `get_related_laws(doc_uri, relation_types?, depth?)`                                                                              | Temporal Knowledge Graph traversal (`amends`, `guides`, `repeals`, `exception_to`, ...)                                                                                |
| 7  | `get_recent_changes`        | `get_recent_changes(since_date, domains?, impact_level?)`                                                                         | Newly published, amended, repealed, or upcoming provisions                                                                                                             |
| 8  | `get_wiki_topic`            | `get_wiki_topic(slug_or_query, include_stale?)`                                                                                   | Derived Legal Wiki synthesis grounded to `source_version_ids`                                                                                                          |
| 9  | `verify_citation`           | `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)`                                                      | Anti-hallucination verifier checking existence, effectiveness, and claim support                                                                                       |
| 10 | `check_obligations`         | `check_obligations(entity_profile, period_ym)`                                                                                    | Query `human_approved` Compliance Rules for filing deadlines & obligations                                                                                             |
| 11 | `subscribe_changes`         | `subscribe_changes(domains?, doc_uris?, entity_profile_id?, webhook_url?, subscription_scope?, delivery_mode?)`                   | Register Legal Watch in-app or HTTPS webhook notifications for authenticated tenant                                                                                    |
| 12 | `assess_regulatory_impact`  | `assess_regulatory_impact(node_uri? \| doc_uri?, date_a, date_b, entity_profile? \| entity_profile_id? \| project_id?, domains?)` | Deterministic before-vs-after regulatory impact assessment correlating legal diffs with `human_approved` compliance obligations (always `human_review_required: true`) |
| 13 | `search_precedents`         | `search_precedents(q?, domain?, status?, year?, doc_uri?, page?, limit?)`                                                         | Search official Supreme People's Court Precedents (_Án lệ TANDTC_) by keyword, domain, status (`active`/`superseded`/`revoked`), year, or linked `doc_uri`             |
| 14 | `get_precedent`             | `get_precedent(slug)`                                                                                                             | Fetch full Supreme People's Court Precedent detail with official `https://anle.toaan.gov.vn/` `source_url` and linked statutory `legal_bases`                          |
| 15 | `check_business_risk`       | `check_business_risk(tax_code, include_industries?, include_fuzzy_matches?, force_refresh?)`                                      | Look up Vietnamese taxpayer status (MST/HKD) & public risk bulletins (Tax, BHXH, Procurement) with 1-click official deep links                                         |
| 16 | `check_invoice_vendor_risk` | `check_invoice_vendor_risk(tax_code, invoice_date, invoice_amount_vnd?, same_day_total_vnd?, invoice_type?)`                      | Evaluate point-in-time e-invoice vendor legal risk against historical tax notice windows & Gate 4 cashless thresholds                                                  |

***

## Detailed Tool Contracts (Synced with `packages/luat-contracts`)

### 1. `search_laws`

* **Parameters:** `query` (`1..1000` chars, required), `domains?` (up to 20 strings), `as_of_date?` (`YYYY-MM-DD`), `min_tier?` (`bronze | silver | gold`), `doc_type?` (28 `CatalogDocTypeInput` values: 15 canonical codes + 13 snake\_case aliases), `status?` (`"effective" | "amended" | "expired" | "not_yet_effective"`), `issuer?` (`1..120` chars, trimmed), `year?` (integer `1945..2100`), `search_in?` (`"all" | "number" | "title" | "content"`), `scope?` (`"central" | "provincial" | "all"`), `province?` (`1..120` chars — canonical 64-province slug or Vietnamese province name/alias resolved server-side; cannot be combined with `scope="central"`), `limit?` (`1..50`, default 10).
* **Returns:** `EvidencePack`.

### 2. `get_article`

* **Parameters:** `node_uri` (Canonical URI, required), `as_of_date?` (`YYYY-MM-DD`).
* **Returns:** `{ breadcrumbs: [{ node_uri, heading }], evidence_pack }`.

### 3. `get_law_as_of`

* **Parameters:** `doc_uri` (Canonical document URI, required), `as_of_date` (`YYYY-MM-DD`, required), `locale?` (`"vi" | "en"`).
* **Returns:** `{ doc_uri, as_of_date, consolidation_type: "synthesized" | "official_consolidated", official_source_disclaimer, evidence_pack }`.

### 4. `check_effectiveness`

* **Parameters:** `doc_uri_or_node_uri` (Canonical URI, required), `as_of_date` (`YYYY-MM-DD`, required).
* **Returns:** `{ uri, as_of_date, effectiveness_status, valid_range, modifying_edges, warnings }`.

### 5. `compare_versions`

* **Parameters:** `node_uri` (Canonical URI, required), `date_a` (`YYYY-MM-DD`, required), `date_b` (`YYYY-MM-DD`, required).
* **Returns:** `{ node_uri, date_a, date_b, version_a_id, version_b_id, changed, diff_hunks, word_diff_ops?, amending_doc_number?, amending_doc_uri?, amendment_effective_date?, prior_version_date? }`.

### 6. `get_related_laws`

* **Parameters:** `doc_uri` (Canonical document URI, required), `relation_types?` (up to 9 ELI-Impact types), `depth?` (`1..3`, default 1).
* **Returns:** `{ root_doc_uri, depth, edges }`.

### 7. `get_recent_changes`

* **Parameters:** `since_date` (`YYYY-MM-DD`, required), `domains?` (up to 20 strings), `impact_level?` (`low | medium | high | critical`).
* **Returns:** `{ since_date, changes }` where each item is labeled `preliminary` until verified by the human review queue.

### 8. `get_wiki_topic`

* **Parameters:** `slug_or_query` (`1..500` chars, required), `include_stale?` (boolean, default `false`).
* **Returns:** `{ page_id, slug, category, title, summary_md, as_of_date, verification_status, staleness_reason, source_version_ids }`.

### 9. `verify_citation`

* **Parameters:** `claim_text` (`1..4000` chars, required), `cited_doc_number` (`1..128` chars, required), `cited_article?` (`1..128` chars), `as_of_date?` (`YYYY-MM-DD`).
* **Returns:** `{ verdict: "supported" | "partially_supported" | "contradicted" | "not_found" | "expired", citation_exists, effective_on_date, evidence_pack }`.

### 10. `check_obligations`

* **Parameters:** `entity_profile` (`EntityProfile`: required `entity_type: "sme" | "hkd" | "llc" | "jsc" | "fdi" | "individual" | "other"`, optional `industry_code`, `annual_revenue_vnd`, `employee_count`, `region_code`, `tax_method`), `period_ym` (`YYYY-MM`, required).
* **Returns:** `{ period_ym, obligations, warnings }` evaluated strictly against `status = "human_approved"` Compliance Rules linked to Gold `source_version_ids`.

### 11. `subscribe_changes`

* **Parameters:** `domains?` (up to 20 strings), `doc_uris?` (up to 100 Canonical doc URIs), `entity_profile_id?` (UUID), `webhook_url?` (`https://...` or `null`), `subscription_scope?` (`"legal" | "business_risk_mst" | "both"`), `delivery_mode?` (`"in_app_only" | "webhook"`). At least one of `domains`, `doc_uris`, or `subscription_scope="business_risk_mst"` is required.
* **Returns:** `{ subscription_id, domains, doc_uris, entity_profile_id, webhook_url_host, signing_secret_once, subscription_scope?, delivery_mode?, created_at }` (`webhook_url_host` and `signing_secret_once` are `null` for `in_app_only`).
* **Security Invariants:**
  * `tenant_org_id` is **never** accepted as a caller parameter (strictly rejected); it is bound exclusively server-side from the verified gateway claim.
  * `webhook_url` enforces HTTPS-only delivery and SSRF egress blocking (loopback, RFC 1918, link-local, and cloud metadata IP ranges are rejected).
  * `signing_secret_once` is returned once at creation time (`>= 32` chars) and must never be logged.

### 12. `assess_regulatory_impact`

* **Parameters:** `node_uri?` or `doc_uri?` (at least one required, `8..256` chars), `date_a` (`YYYY-MM-DD`, required, `<= date_b`), `date_b` (`YYYY-MM-DD`, required), at least one of `entity_profile?` (`EntityProfile`), `entity_profile_id?` (UUID), or `project_id?` (UUID), plus optional `domains?` (up to 20 strings). `tenant_org_id` is strictly rejected (`additionalProperties: false`).
* **Returns:** `{ target_uri, date_a, date_b, impact_level, impact_basis?, added_obligations, modified_obligations, removed_obligations, affected_rule_codes, action_items, transition_notes, diff_summary, source_version_ids, human_review_required: true, warnings }`:
  * `impact_basis?` (`"mapped_obligations" | "unmapped_text_change" | "no_change"`): clarifies whether `impact_level` was driven by matched `human_approved` obligation deltas, an unmapped legal text change, or no change.
  * `diff_summary` preserves `amending_doc_*` and adds optional `operative_amending_acts` (`OperativeAmendingAct[]`: `{ doc_uri, doc_number?, effective_date?, relation_type?, affected_node_uris? }`) alongside `consolidated_source_doc_number?`, `consolidated_source_doc_uri?`, and `consolidated_source_effective_date?` to separate official consolidated text (`vbhn`) provenance from operative amending acts.
* **Execution Safety & REST Parity:** Paid tier (`law:read`). REST equivalent is `POST /v1/law/compliance/impact`. Only correlates `human_approved` compliance rules and always sets `human_review_required: true`.

### 13. `search_precedents`

* **Parameters:** `q?` (`1..300` chars), `domain?` (`dan-su | hinh-su | hanh-chinh | kinh-doanh-thuong-mai | lao-dong | hon-nhan-gia-dinh | dat-dai | thue-tai-chinh | khac`), `status?` (`active | superseded | revoked`), `year?` (`2000..2100`), `doc_uri?` (Canonical document URI), `page?` (`1..200`, default `1`), `limit?` (`1..50`, default `20`).
* **Returns:** `{ items: CaseLawPrecedentSummary[], total, page, limit, facets: { domains, statuses, years } }`. Free-read tier (`GET /v1/law/case-law`).

### 14. `get_precedent`

* **Parameters:** `slug` (required — trimmed `1..160` lowercase kebab-case ASCII matching `/^[a-z0-9]+(?:-[a-z0-9]+)*$/`, e.g., `an-le-so-01-2016-al`).
* **Returns:** `CaseLawPrecedentDetail` (extends `CaseLawPrecedentSummary` with `full_text` and `legal_bases: [{ id, citation_text, doc_uri, node_uri, linked_doc_title?, ordinal }]`, anchored to official `https://anle.toaan.gov.vn/` `source_url`). Free-read tier (`GET /v1/law/case-law/{slug}`).

### 15. `search_templates`

* **Parameters:** `q?` (`1..200` chars), `domain?` (`1..160` chars), `source_type?` (`all | procedure | appendix`, default `all`), `status?` (`all | valid | amended | expired`, default `all`), `as_of_date?` (`YYYY-MM-DD`), `page?` (`1..1000`, default `1`), `limit?` (`1..100`, default `20`).
* **Returns:** `{ items: TemplateItem[], pagination, as_of_date, filters, counts_by_source?, available_domains }`. Free-read tier (`GET /v1/law/templates`).

### 16. `get_template`

* **Parameters:** `id` (required — canonical template ID `5..200` chars matching `/^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$/`, e.g., `proc:1.000123-mau-01`), `as_of_date?` (`YYYY-MM-DD`).
* **Returns:** `TemplateDetail` (extends `TemplateItem` with `as_of_date`, `file_name`, `component_name`, `preview_text`, `legal_bases`, and official Vietnamese government `source_url`/`download_url`). Free-read tier (`GET /v1/law/templates/{id}`).

### 17. `check_business_risk`

* **Parameters:** `tax_code` (required — 10-digit enterprise MST, `10-3` branch MST, or 12-digit CCCD household HKD), `include_industries?` (boolean, default `false`), `include_fuzzy_matches?` (boolean, default `false`), `force_refresh?` (boolean, default `false`).
* **Returns:** `{ tax_code, evaluated_at, entity_profile, overall_status, confirmed_signals, upcoming_notices?, fuzzy_candidates, official_deep_links, coverage_disclaimers }`.
* **Privacy & REST Parity:** Paid tier (`law:risk:read`). The REST equivalent is strictly `POST /v1/law/risk/lookup` (JSON body, never GET) so tax codes never leak into URLs or access logs.

### 18. `check_invoice_vendor_risk`

* **Parameters:** `tax_code` (required), `invoice_date` (`YYYY-MM-DD`, required), `invoice_amount_vnd?` (non-negative number), `same_day_total_vnd?` (non-negative number), `invoice_type?` (`"vat_einvoice" | "sales_einvoice" | "pos_cash_register"`).
* **Returns:** `{ tax_code, invoice_date, temporal_verdict, applicable_regime, earliest_subsequent_adverse_notice_date, triggering_notices, statutory_citations, explanatory_dossier_checklist, warnings, business_risk_summary }`.
* **Execution Safety:** Paid tier (`law:risk:read`). Evaluates Gate 4 `human_approved` statutory cashless thresholds (`20,000,000 VND` before `2025-07-01`; `5,000,000 VND` on/after `2025-07-01`) and fails closed (`verification_required_unapproved_rule` + `EXECUTION_GATE_BLOCKED`) whenever Gate 4 approval is absent.
