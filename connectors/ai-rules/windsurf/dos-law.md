---
trigger: model_decision
description: "Vietnamese legal engineering, Canonical ELI/AKN URI, point-in-time as_of_date, 4 Vietnam enterprise vertical guardrails (Real Estate, FinTech/AML, Healthcare, E-Commerce Tax), HS/FTA & #545 TTHC guardrails, VBHN primary-source verification, and fail-closed citation verification rules for DOS Legal Core (https://api.dos.ai/mcp/law)."
---

# DOS Legal Core — Windsurf Rule (`dos-law`)

Follow these rules whenever researching Vietnamese regulations, generating legal citations, looking up HS/FTA tariffs or TTHC administrative procedures, auditing Vietnam enterprise verticals (Real Estate, FinTech/AML, Healthcare/Cosmetics, E-Commerce Tax), or writing code that calls **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law` and `https://api.dos.ai/v1/law`). Pairs with **20 Agent Skills** (`npx skills add DOS/Luat`) and **11 Claude Code slash commands** (`/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`, `/dos-law:luat-check`, `/dos-law:luat-hs`, `/dos-law:luat-thutuc`, `/dos-law:luat-contract`, `/dos-law:luat-bds`, `/dos-law:luat-fintech`, `/dos-law:luat-yte`, `/dos-law:luat-tmdt`).

## 1. Security & Endpoint Rules

- **Allowed Endpoints:** `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`, Streamable HTTP) and `https://api.dos.ai/v1/law` (REST OpenAPI v1; Beta: `https://beta-api.dos.ai/...`).
- **Environment Placeholders Only:** Always inject `${DOS_API_KEY}` from environment variables (`~/.codeium/windsurf/mcp_config.json`, `process.env.DOS_API_KEY`, or `os.environ["DOS_API_KEY"]`). Never hardcode real `dos_sk_...` API keys or `whsec_...` webhook secrets.
- **No `tenant_org_id` Argument:** `api.dos.ai` binds `tenant_org_id` strictly server-side from `DOS_API_KEY`. Never add `tenant_org_id` to client or tool payloads.

## 2. Temporal, VBHN & Canonical URI Discipline

- **Always Specify `as_of_date` (`YYYY-MM-DD`) & `date_a <= date_b`:** Every legal query, article lookup, and citation verification must pin an explicit evaluation date (`as_of_date`); strictly enforce `date_a <= date_b` on `compare_versions` and `assess_regulatory_impact`.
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
| `compare_versions` | Free · Read-Only | Date-to-date clause diff | Diff `node_uri` across `date_a` and `date_b` (`date_a <= date_b`) |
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
| `screen_decree_141` | Free · Read-Only | Decree 141/2026/NĐ-CP tax screener | HKD 1B VND e-invoice mandate & SME CIT exemption; always `requires_accountant_verification: true` |
| `screen_decree_441` | Free · Read-Only | Decree 441/2026/NĐ-CP tax screener | High-tech CIT incentives & 5M VND cash-payment exceptions; always `requires_accountant_verification: true` |
| `check_vat_2027` | Free · Read-Only | Vietnam VAT 2027 cutover (`8% -> 10%`) | Pin `supply_date` & `invoice_date` (`YYYY-MM-DD`); Law 48/2024/QH15 & NQ 204/2025/QH15; always `requires_accountant_verification: true` |
| `check_pit_bhxh_2026` | Free · Read-Only | Vietnam PIT 2026 & compulsory BHXH/BHYT/BHTN | Pin `as_of_date` (`YYYY-MM-DD`) & `gross_salary_vnd`; Law 109/2025/QH15, Decree 253/2026/NĐ-CP Art. 50(2) (5M VND from 2026-07-01), Law 41/2024/QH15; always `requires_accountant_verification: true` |

## 4. Pre-HTTP HS/FTA, `#545` TTHC & 4 Vietnam Enterprise Vertical Guardrails

- **Pre-HTTP HS Code Validation (`search_hs_codes`, `get_hs_tariff`):** Validate inputs before any HTTP/MCP call: `hs_code` must match `^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$` (prefer 8-digit national tariff lines for duty calculations), `chapter` matches `^[0-9]{2}$`, `level` in `{2, 4, 6, 8}`, `as_of` is `YYYY-MM-DD`, and `regime` is one of the 21 canonical regimes (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, `VIFTA`). Always surface `co_form` and `MFN` fallback, verify non-null `source_doc_uri` (canonical `vn/...`) via `check_effectiveness` + `verify_citation`, require any non-null `source_url` to be HTTPS on `*.gov.vn`/`vbpl.vn`/`quochoi.vn` (flag null provenance for manual verification), and never guess rates or FX values.
- **Pre-HTTP TTHC Validation & Non-Swapped `#545` DVCQG Codes (`search_procedures`, `get_procedure`):** Validate `code_or_slug` against `^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$` (reject `..`, slashes, whitespace), `level` in `{"ministry", "province", "ward"}`, and `as_of_date` (`YYYY-MM-DD`) before any HTTP/MCP call. Require `source_url` strictly prefixed with `https://dichvucong.gov.vn/`. Preserve exact non-swapped `#545` DVCQG codes (`2.002043` = Enterprise Registration with Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` drift on `2025-07-01`, `1.001193` = Birth Registration, `1.004602` = International Travel Business Licensing). Surface `has_drift_alert` and every `legal_bases[]` entry with `drift_alert === true`, plus its `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) and `drift_message`, verify drifted `doc_uri`s via `check_effectiveness` + `verify_citation`, and flag `doc_uri: null` entries for manual verification on `https://dichvucong.gov.vn/`.
- **4 Vietnam Enterprise Vertical Guardrails (verify primary text via MCP at `as_of_date`):**
  1. **Real Estate (`/dos-law:luat-bds`):** `2024-08-01` triple-law cutover (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`), off-plan caps (`<= 5%` deposit, `<= 30%` initial, `<= 70%` domestic / `<= 50%` FDI & off-plan lease-purchase pre-handover, `<= 95%` pre-pink-book), and Art. 48 non-cash bank payments.
  2. **FinTech & AML (`/dos-law:luat-fintech`):** Cashless Decree `52/2024/NĐ-CP` (replacing `101/2012/NĐ-CP`), AML Law `14/2022/QH15` & Decision `11/2023/QĐ-TTg` (`>= 400M VND` cash LVR; same-day split-structuring summing `>= 400M VND` -> EDD/STR review), SBV Decision `2345/QĐ-NHNN` (`10M/tx`, `20M/day` biometric -> `50/2024/TT-NHNN`), Circular `27/2025/TT-NHNN` (`500M VND` domestic / `USD 1,000` cross-border EFT), and PDPA `13/2023/NĐ-CP` -> `91/2025/QH15` + `356/2025/NĐ-CP`.
  3. **Healthcare, Cosmetics, Supplements, Devices & Pharmacy (`/dos-law:luat-yte`):** Cosmetics (`06/2011/TT-BYT`), Health Supplements & Food (`15/2018/NĐ-CP` + Art. 27 `"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"`), Medical Devices Class A–D (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), Pharmacy (`44/2024/QH15`), and Advertising Law `16/2012/QH13` prohibited curative claims.
  4. **E-Commerce Platform & Household Seller Tax (`/dos-law:luat-tmdt`):** Enforce the `2026-07-01` cutover — `< 2026-07-01`: Decree `117/2025/NĐ-CP` (eff. `2025-07-01`) & Decrees `52/2013/NĐ-CP` / `85/2021/NĐ-CP`; `>= 2026-07-01`: **Decree `252/2026/NĐ-CP`** (issued `2026-06-30`, Art. 74(3)(a)–(b), (d) replacing `126/2020/NĐ-CP`, `91/2022/NĐ-CP` & `117/2025/NĐ-CP`; Ch. III Arts. 43–46 & Art. 44(2)(b) highest-rate fallback when supply type cannot be determined; Art. 24(2) quarterly provisional CIT due last day of 1st month of following quarter `30/04`/`31/07`/`31/10`/`31/01` + Art. 24(3)(a) `80%` floor) and **Law `122/2025/QH15`** & **Decree `248/2026/NĐ-CP`** (repealing `52/2013` & `85/2021`, subject to **Art. 53** transition through `2027-06-30` for pre-`2026-07-01` confirmed platforms) — applying VAT+PIT withholding (`goods` 1% + 0.5%/1%, `services` 5% + 2%/5%, `transport_or_attached_services` 3% + 1.5%/2% for `resident`/`non_resident`; `corporate` exclusion), Consumer Protection `19/2023/QH15`, and `70/2025/NĐ-CP` / `254/2026/NĐ-CP` e-invoices.

## 5. Fail-Closed Verification Gate & Disclaimer

- **Abstain on Unverified Citations:** Never cite a law from memory. If `verify_citation` returns `"not_found"`, `"contradicted"`, `"expired"`, or `evidence_pack.confidence === "insufficient_evidence"`, fail closed and refuse or escalate rather than guessing.
- **Knowledge vs. Execution Split:** Never calculate taxes, statutory thresholds, or filing deadlines from `get_wiki_topic` prose or `silver`-tier snippets. Require `check_obligations` (`human_approved`) and stop on missing rules or `402` / `EXECUTION_GATE_BLOCKED`.
- **SDK & Local Checks:** Prefer `@dos.ai/law` (TypeScript), `dos-law` (Python), or `sdks/go` (Go); verify webhook signatures via HMAC-SHA256 on raw body bytes and validate URIs with `dos-law-check uri-check`.
- **Bilingual Non-Legal, Non-Medical & Non-Tax Advice Disclaimer (required on user-facing outputs):**
  - **EN:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice — always consult a licensed medical, pharmacist, or regulatory professional for healthcare, cosmetic, supplement, medical device, or pharmacy compliance.
  - **VI:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế — luôn tham vấn bác sĩ, dược sĩ hoặc chuyên gia pháp chế y tế đối với lĩnh vực y tế, mỹ phẩm, thực phẩm bảo vệ sức khỏe, trang thiết bị y tế và dược.
