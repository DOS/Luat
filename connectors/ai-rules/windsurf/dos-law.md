---
trigger: model_decision
description: "Vietnamese legal engineering, Canonical ELI/AKN URI, point-in-time as_of_date, and fail-closed citation verification rules for DOS Legal Core (https://api.dos.ai/mcp/law)."
---

# DOS Legal Core — Windsurf Rule (`dos-law`)

Follow these rules whenever researching Vietnamese regulations, generating legal citations, or writing code that calls **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law` and `https://api.dos.ai/v1/law`).

## 1. Security & Endpoint Rules

- **Allowed Endpoints:** `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`, Streamable HTTP) and `https://api.dos.ai/v1/law` (REST OpenAPI v1; Beta: `https://beta-api.dos.ai/...`).
- **Environment Placeholders Only:** Always inject `${DOS_API_KEY}` from environment variables (`~/.codeium/windsurf/mcp_config.json`, `process.env.DOS_API_KEY`, or `os.environ["DOS_API_KEY"]`). Never hardcode real `dos_sk_...` API keys or `whsec_...` webhook secrets.
- **No `tenant_org_id` Argument:** `subscribe_changes` binds `tenant_org_id` strictly server-side from `DOS_API_KEY`. Never add `tenant_org_id` to client payloads.

## 2. Temporal & Canonical URI Discipline

- **Always Specify `as_of_date` (`YYYY-MM-DD`):** Every legal query, article lookup, and citation verification must pin an explicit evaluation date (`as_of_date`).
- **Canonical ELI/AKN URIs (`8..256` chars, lowercase ASCII):**
  - Document: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`).
  - Structural Node: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
  - Valid `doc_type` codes (15): `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`.
  - Depth ordering must strictly increase: `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6).
- **Mandatory Citation Fields:** Report `doc_number`, structural article/clause/point, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_at_date` + `valid_range`, and `official_url`.

## 3. Exact 22 MCP Tools (`mcp/tools.json`)

Only invoke or reference these exact 22 tools:

| Tool | Role | Key Rule |
|---|---|---|
| `search_laws` | Hybrid bitemporal search | Pass `as_of_date`; never combine `province` with `scope: "central"` |
| `get_article` | Exact clause & breadcrumbs | Query by `node_uri` + optional `as_of_date` |
| `get_law_as_of` | Point-in-time consolidation | Surface `consolidation_type` (`synthesized` vs `official_consolidated`) and `official_source_disclaimer` |
| `check_effectiveness` | Deterministic validity check | Required before citing any provision as active |
| `compare_versions` | Date-to-date clause diff | Diff `node_uri` across `date_a` and `date_b` |
| `get_related_laws` | Graph traversal (`depth` `1..3`) | Trace `amends`, `replaces`, `repeals`, `guides`, `exception_to` |
| `get_recent_changes` | Regulatory change feed | Flag `preliminary: true` items for verification |
| `get_wiki_topic` | Legal Wiki synthesis | Discovery-only; check `verification_status` / `staleness_reason` |
| `verify_citation` | Anti-hallucination gate | Require `verdict === "supported"`, `citation_exists === true`, and `effective_on_date === true` |
| `check_obligations` | Deterministic compliance rules | Require `status: "human_approved"` + Gold `source_version_ids` |
| `subscribe_changes` | Legal Watch setup | Supports `subscription_scope` & `delivery_mode`; enforce public `https://` SSRF-safe `webhook_url`; omit `tenant_org_id` |
| `assess_regulatory_impact` | Regulatory impact delta | Paid read tool (`POST /v1/law/compliance/impact`); requires `node_uri`/`doc_uri`, `date_a <= date_b`, and `entity_profile`/`entity_profile_id`/`project_id`; always `human_review_required: true` |
| `search_precedents` | Search Supreme Court Precedents | Free read tool (`GET /v1/law/case-law`); filter by `q`, `domain`, `status`, `year`, `doc_uri`, `page`, `limit` |
| `get_precedent` | Get Supreme Court Precedent detail | Free read tool (`GET /v1/law/case-law/{slug}`); requires kebab-case `slug`, returns `https://anle.toaan.gov.vn/` `source_url` and `legal_bases` |
| `search_templates` | Search Official Legal Templates | Free read tool (`GET /v1/law/templates`); filter by `q`, `domain`, `source_type`, `status`, `as_of_date`, `page`, `limit` |
| `get_template` | Get Official Legal Template detail | Free read tool (`GET /v1/law/templates/{id}`); requires `proc:`/`app:` ID, returns official `*.gov.vn`/`vbpl.vn`/`quochoi.vn` URLs and `legal_bases` |
| `check_business_risk` | Business risk & MST lookup | Paid read tool; REST is strictly `POST /v1/law/risk/lookup` JSON body, never GET |
| `check_invoice_vendor_risk` | Point-in-time invoice risk | Paid read tool; verify historical tax notice windows & Gate 4 cashless thresholds |
| `search_hs_codes` | Search Vietnam HS codes & FTA tariffs | Free read tool (`GET /v1/law/hs-codes`); filter by `query`, `chapter`, `level`, `regime`, `as_of`, `limit` |
| `get_hs_tariff` | Get HS code detail & tariff rates | Free read tool (`GET /v1/law/hs-codes/{code}`); returns hierarchy, children, rates, C/O forms & Decree provenance |
| `search_procedures` | Search Administrative Procedures (TTHC) | Free read tool (`GET /v1/law/procedures`); filters 7,145 DVCQG procedures by keyword, level, agency, category & full-process status |
| `get_procedure` | Get Administrative Procedure detail (TTHC) | Free read tool (`GET /v1/law/procedures/{codeOrSlug}`); returns dossier checklist, fees, steps, attachments & point-in-time legal-basis drift alerts |

## 4. Fail-Closed Verification Gate

- **Abstain on Unverified Citations:** Never cite a law from memory. If `verify_citation` returns `"not_found"`, `"contradicted"`, `"expired"`, or `evidence_pack.confidence === "insufficient_evidence"`, fail closed and refuse or escalate rather than guessing.
- **Knowledge vs. Execution Split:** Never calculate taxes, statutory thresholds, or filing deadlines from `get_wiki_topic` prose or `silver`-tier snippets. Require `check_obligations` (`human_approved`) and stop on missing rules or `402` / `EXECUTION_GATE_BLOCKED`.
- **SDK & Local Checks:** Prefer `@dos.ai/law` (TypeScript), `dos-law` (Python), or `sdks/go` (Go); verify webhook signatures via HMAC-SHA256 on raw body bytes and validate URIs with `dos-law-check uri-check`.
