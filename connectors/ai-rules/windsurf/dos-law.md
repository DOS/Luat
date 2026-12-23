---
trigger: model_decision
description: "Vietnamese legal engineering, Canonical ELI/AKN URI, point-in-time as_of_date, HS/FTA & TTHC guardrails, VBHN primary-source verification, and fail-closed citation verification rules for DOS Legal Core (https://api.dos.ai/mcp/law)."
---

# DOS Legal Core — Windsurf Rule (`dos-law`)

Follow these rules whenever researching Vietnamese regulations, generating legal citations, looking up HS/FTA tariffs or TTHC administrative procedures, or writing code that calls **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law` and `https://api.dos.ai/v1/law`).

## 1. Security & Endpoint Rules

- **Allowed Endpoints:** `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`, Streamable HTTP) and `https://api.dos.ai/v1/law` (REST OpenAPI v1; Beta: `https://beta-api.dos.ai/...`).
- **Environment Placeholders Only:** Always inject `${DOS_API_KEY}` from environment variables (`~/.codeium/windsurf/mcp_config.json`, `process.env.DOS_API_KEY`, or `os.environ["DOS_API_KEY"]`). Never hardcode real `dos_sk_...` API keys or `whsec_...` webhook secrets.
- **No `tenant_org_id` Argument:** `subscribe_changes` binds `tenant_org_id` strictly server-side from `DOS_API_KEY`. Never add `tenant_org_id` to client payloads.

## 2. Temporal, VBHN & Canonical URI Discipline

- **Always Specify `as_of_date` (`YYYY-MM-DD`):** Every legal query, article lookup, and citation verification must pin an explicit evaluation date (`as_of_date`).
- **Canonical ELI/AKN URIs (`8..256` chars, lowercase ASCII):**
  - Document: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`).
  - Structural Node: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
  - Valid `doc_type` codes (15): `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`.
  - Depth ordering must strictly increase: `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6).
- **Mandatory Citation Fields:** Report `doc_number`, structural article/clause/point, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_at_date` + `valid_range`, and `official_url`.
- **VBHN Primary-Source Verification:** *Văn bản hợp nhất* (`doc_type: "vbhn"` or `get_law_as_of` `consolidation_type: "official_consolidated"` / `"synthesized"`) is a consolidated reference only, never a primary legal source. Always surface `consolidation_type` and `official_source_disclaimer`, and verify underlying primary promulgating/amending statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.

## 3. Exact 22 MCP Tools (`mcp/tools.json` — `17 Free / 5 Paid`, `21 Read-Only / 1 Write`)

Only invoke or reference these exact 22 tools (`17 Free / 5 Paid`; `21 Read-Only / 1 Write`, with `subscribe_changes` as the sole write tool):

| Tool | Tier / Mode | Role | Key Rule |
|---|---|---|---|
| `search_laws` | Free · Read-Only | Hybrid bitemporal search | Pass `as_of_date`; never combine `province` with `scope: "central"` |
| `get_article` | Free · Read-Only | Exact clause & breadcrumbs | Query by `node_uri` + optional `as_of_date` |
| `get_law_as_of` | Free · Read-Only | Point-in-time consolidation | Surface `consolidation_type` (`synthesized` vs `official_consolidated`) and `official_source_disclaimer`; verify primary statutes for VBHN |
| `check_effectiveness` | Free · Read-Only | Deterministic validity check | Required before citing any provision as active |
| `compare_versions` | Free · Read-Only | Date-to-date clause diff | Diff `node_uri` across `date_a` and `date_b` |
| `get_related_laws` | Free · Read-Only | Graph traversal (`depth` `1..3`) | Trace `amends`, `replaces`, `repeals`, `guides`, `exception_to` |
| `get_recent_changes` | Free · Read-Only | Regulatory change feed | Flag `preliminary: true` items for verification |
| `get_wiki_topic` | Free · Read-Only | Legal Wiki synthesis | Discovery-only; check `verification_status` / `staleness_reason` |
| `verify_citation` | Free · Read-Only | Anti-hallucination gate | Require `verdict === "supported"`, `citation_exists === true`, and `effective_on_date === true` |
| `check_obligations` | Paid · Read-Only | Deterministic compliance rules | Require `status: "human_approved"` + Gold `source_version_ids` |
| `subscribe_changes` | Paid · Write | Legal Watch setup | Supports `subscription_scope` & `delivery_mode`; enforce public `https://` SSRF-safe `webhook_url`; omit `tenant_org_id` |
| `assess_regulatory_impact` | Paid · Read-Only | Regulatory impact delta | `POST /v1/law/compliance/impact`; requires `node_uri`/`doc_uri`, `date_a <= date_b`, and `entity_profile`/`entity_profile_id`/`project_id`; always `human_review_required: true` |
| `search_precedents` | Free · Read-Only | Search Supreme Court Precedents | `GET /v1/law/case-law`; filter by `q`, `domain`, `status`, `year`, `doc_uri`, `page`, `limit` |
| `get_precedent` | Free · Read-Only | Get Supreme Court Precedent detail | `GET /v1/law/case-law/{slug}`; requires kebab-case `slug`, returns `https://anle.toaan.gov.vn/` `source_url` and `legal_bases` |
| `search_templates` | Free · Read-Only | Search Official Legal Templates & Curated Contracts | `GET /v1/law/templates`; filter by `q`, `domain`, `source_type`, `status`, `as_of_date`, `page`, `limit` |
| `get_template` | Free · Read-Only | Get Official Legal Template detail | `GET /v1/law/templates/{id}`; requires `proc:<id>`, `app:<version_id>`, or `curated:<slug>`; official `*.gov.vn`/`vbpl.vn`/`quochoi.vn` URLs for `proc:`/`app:`, `docx_download_path` for `curated:`, plus `legal_bases` |
| `check_business_risk` | Paid · Read-Only | Business risk & MST lookup | REST is strictly `POST /v1/law/risk/lookup` JSON body, never GET |
| `check_invoice_vendor_risk` | Paid · Read-Only | Point-in-time invoice risk | Verify historical tax notice windows & Gate 4 cashless thresholds |
| `search_hs_codes` | Free · Read-Only | Search Vietnam HS codes & FTA tariffs | `GET /v1/law/hs-codes`; validate `chapter`/`level`/`regime`/`as_of` before HTTP across 21 regimes |
| `get_hs_tariff` | Free · Read-Only | Get HS code detail & tariff rates | `GET /v1/law/hs-codes/{code}`; validate 2/4/6/8-digit `hs_code` before HTTP; surface `co_form`, `MFN` fallback & Decree provenance |
| `search_procedures` | Free · Read-Only | Search Administrative Procedures (TTHC) | `GET /v1/law/procedures`; filters 7,145 DVCQG procedures; verify `https://dichvucong.gov.vn/` `source_url` |
| `get_procedure` | Free · Read-Only | Get Administrative Procedure detail (TTHC) | `GET /v1/law/procedures/{codeOrSlug}`; validate `code_or_slug` before HTTP; pass `as_of_date` & surface `has_drift_alert` / `legal_bases[].drift_alert` |

## 4. Pre-HTTP HS/FTA & TTHC Guardrails

- **Pre-HTTP HS Code Validation (`search_hs_codes`, `get_hs_tariff`):** Validate inputs before any HTTP/MCP call: `hs_code` must match `^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$` (prefer 8-digit national tariff lines for duty calculations), `chapter` matches `^[0-9]{2}$`, `level` in `{2, 4, 6, 8}`, `as_of` is `YYYY-MM-DD`, and `regime` is one of the 21 canonical regimes (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, `VIFTA`). Always surface `co_form` and `MFN` fallback, verify non-null `source_doc_uri` (canonical `vn/...`) via `check_effectiveness` + `verify_citation`, require any non-null `source_url` to be HTTPS on `*.gov.vn`/`vbpl.vn`/`quochoi.vn` (flag null provenance for manual verification), and never guess rates or FX values.
- **Pre-HTTP TTHC Validation & `https://dichvucong.gov.vn/` Provenance (`search_procedures`, `get_procedure`):** Validate `code_or_slug` against `^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$` (reject `..`, slashes, whitespace), `level` in `{"ministry", "province", "ward"}`, and `as_of_date` (`YYYY-MM-DD`) before any HTTP/MCP call. Require `source_url` strictly prefixed with `https://dichvucong.gov.vn/`. Surface `has_drift_alert` and every `legal_bases[]` entry with `drift_alert === true`, plus its `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) and `drift_message`, verify drifted `doc_uri`s via `check_effectiveness` + `verify_citation`, and flag `doc_uri: null` entries for manual verification on `https://dichvucong.gov.vn/`.

## 5. Fail-Closed Verification Gate & Disclaimer

- **Abstain on Unverified Citations:** Never cite a law from memory. If `verify_citation` returns `"not_found"`, `"contradicted"`, `"expired"`, or `evidence_pack.confidence === "insufficient_evidence"`, fail closed and refuse or escalate rather than guessing.
- **Knowledge vs. Execution Split:** Never calculate taxes, statutory thresholds, or filing deadlines from `get_wiki_topic` prose or `silver`-tier snippets. Require `check_obligations` (`human_approved`) and stop on missing rules or `402` / `EXECUTION_GATE_BLOCKED`.
- **SDK & Local Checks:** Prefer `@dos.ai/law` (TypeScript), `dos-law` (Python), or `sdks/go` (Go); verify webhook signatures via HMAC-SHA256 on raw body bytes and validate URIs with `dos-law-check uri-check`.
- **Bilingual Non-Professional-Advice Disclaimer (required on user-facing legal/tax outputs):**
  - **EN:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
  - **VI:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
