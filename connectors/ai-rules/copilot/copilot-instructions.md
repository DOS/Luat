# DOS Legal Core — GitHub Copilot Instructions

Follow these repository rules whenever generating, reviewing, or explaining Vietnamese legal code, compliance workflows, HS/FTA tariff lookups, TTHC administrative procedures, Vietnam enterprise vertical rules (Real Estate, FinTech/AML, Healthcare/Cosmetics, E-Commerce Tax), or legal citations backed by **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law` and `https://api.dos.ai/v1/law`). Pairs with **20 Agent Skills** (`npx skills add DOS/Luat`) and **11 Claude Code slash commands** (`/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`, `/dos-law:luat-check`, `/dos-law:luat-hs`, `/dos-law:luat-thutuc`, `/dos-law:luat-contract`, `/dos-law:luat-bds`, `/dos-law:luat-fintech`, `/dos-law:luat-yte`, `/dos-law:luat-tmdt`).

## Security & Endpoint Rules

- **Official Endpoints:** Point Streamable HTTP MCP clients (`MCP 2025-03-26`) to `https://api.dos.ai/mcp/law` and REST OpenAPI v1 clients to `https://api.dos.ai/v1/law` (Beta: `https://beta-api.dos.ai/...`).
- **No Hardcoded Credentials:** Never commit real `dos_sk_...` API keys or `whsec_...` webhook secrets. Reference `${DOS_API_KEY}` from environment variables or VS Code secret inputs (`${input:dos_api_key}` in `.vscode/mcp.json`).
- **Server-Bound Tenant Context:** `tenant_org_id` is bound strictly server-side from the authenticated `DOS_API_KEY` on `api.dos.ai` and must never be accepted or passed as a tool parameter.

## Grounding, VBHN & Canonical ELI/AKN URI Standards

1. **Zero Memory Citations:** Never invent or recall Vietnamese `doc_number`s, article/clause/point numbers, or effective dates from memory. Retrieve and verify via DOS Legal Core tools.
2. **Pin `as_of_date` (`YYYY-MM-DD`) & `date_a <= date_b`:** Evaluate every query, consolidated view, and citation verification at an explicit `as_of_date`; enforce `date_a <= date_b` on `compare_versions` and `assess_regulatory_impact`.
3. **Canonical URI Grammar (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`.
   - Strictly increasing depth order: `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6).
4. **Required Attribution Metadata:** Include `doc_number`, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_at_date` + `valid_range`, and `official_url`.
5. **VBHN Primary-Source Verification:** *Văn bản hợp nhất* (`doc_type: "vbhn"` or `get_law_as_of` `consolidation_type: "official_consolidated"` / `"synthesized"`) is a consolidated reference only, never a primary legal source. Always surface `consolidation_type` and `official_source_disclaimer`, and verify underlying primary promulgating/amending statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.

## Exact 22 MCP Tools (`mcp/tools.json` — `17 Free / 5 Paid`, `21 Read-Only / 1 Write`)

- **Knowledge / Read-Only (`17 Free` tools, all Read-Only):**
  - `search_laws` — hybrid bitemporal search (never combine `province` with `scope: "central"`).
  - `get_article` — exact clause/article with hierarchy breadcrumbs and active amendments.
  - `get_law_as_of` — point-in-time consolidated text (always display `consolidation_type` and `official_source_disclaimer`; verify primary statutes for VBHN).
  - `check_effectiveness` — deterministic validity & modifying edges at `as_of_date`.
  - `compare_versions` — structured clause-level diff between `date_a` and `date_b` (`date_a <= date_b`).
  - `get_related_laws` — temporal knowledge graph traversal (`amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `implements`, `cites`, `exception_to`, `suspends`).
  - `get_recent_changes` — newly published/amended/repealed/upcoming provisions since `since_date` (surface `preliminary` flag).
  - `get_wiki_topic` — Legal Wiki discovery synthesis (check `verification_status` / `staleness_reason`; never treat as binding law).
  - `verify_citation` — anti-hallucination verifier checking existence, effectiveness on `as_of_date`, and claim support.
  - `search_precedents` — Free-read search across official Supreme People's Court Precedents (*Án lệ TANDTC*; `GET /v1/law/case-law`).
  - `get_precedent` — Free-read full Supreme People's Court Precedent detail by kebab-case `slug` with official `https://anle.toaan.gov.vn/` `source_url` and linked statutory `legal_bases` (`GET /v1/law/case-law/{slug}`).
  - `search_templates` — Free-read search across official Vietnamese Legal Templates, Forms & Curated Contracts (*Biểu mẫu pháp lý & Hợp đồng mẫu*; `GET /v1/law/templates`).
  - `get_template` — Free-read full Official Legal Template or Curated Contract detail by canonical ID (`proc:<id>`, `app:<version_id>`, or `curated:<slug>`) with official `*.gov.vn`/`vbpl.vn`/`quochoi.vn` `download_url`/`source_url` for `proc:`/`app:`, `docx_download_path` for `curated:`, and linked statutory `legal_bases` (`GET /v1/law/templates/{id}`).
  - `search_hs_codes` — Free-read search across Vietnam 2/4/6/8-digit HS nomenclature codes with point-in-time MFN and best FTA tariff highlights across 21 canonical regimes (`GET /v1/law/hs-codes`).
  - `get_hs_tariff` — Free-read full Vietnam HS code hierarchy, child subheadings, and point-in-time MFN/NORMAL/EXPORT/VAT/SCT & preferential FTA tariff rates with `co_form` and Decree provenance (`GET /v1/law/hs-codes/{code}`).
  - `search_procedures` — Free-read search across 7,145 Vietnamese Administrative Procedures (TTHC) from DVCQG (`GET /v1/law/procedures`).
  - `get_procedure` — Free-read full Vietnamese Administrative Procedure (TTHC) dossier checklist, fees, steps, attachments, `https://dichvucong.gov.vn/` provenance, and deterministic point-in-time legal-basis drift alerts (`GET /v1/law/procedures/{codeOrSlug}`).
- **Execution, Watch, Regulatory Impact & Business Risk (`5 Paid` tools — `4 Read-Only`, `1 Write`):**
  - `check_obligations` *(Read-Only)* — deterministic `human_approved` Compliance Rules backed by Gold `source_version_ids`.
  - `subscribe_changes` *(Write — sole write tool)* — Legal Watch in-app or HTTPS webhook subscription (`subscription_scope`, `delivery_mode`, public `https://` SSRF-safe `webhook_url`, one-time `signing_secret_once`, verify incoming `HMAC-SHA256` signatures over raw unparsed request body bytes).
  - `assess_regulatory_impact` *(Read-Only)* — deterministic before-vs-after regulatory impact assessment correlating legal diffs (`date_a <= date_b`) with `human_approved` compliance obligation deltas (always `human_review_required: true`; `POST /v1/law/compliance/impact`).
  - `check_business_risk` *(Read-Only)* — Vietnamese taxpayer registration status (MST/HKD) & public risk bulletins (REST is strictly `POST /v1/law/risk/lookup` JSON body, never GET).
  - `check_invoice_vendor_risk` *(Read-Only)* — point-in-time e-invoice vendor risk evaluation against historical tax notice windows and Gate 4 human-approved cashless thresholds.

## Pre-HTTP HS/FTA, `#545` TTHC & 4 Vietnam Enterprise Vertical Guardrails

- **Pre-HTTP HS Code Validation (`search_hs_codes`, `get_hs_tariff`):** Validate inputs before any HTTP/MCP request: `hs_code` must match `^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$` (prefer 8-digit national tariff lines for duty calculations), `chapter` matches `^[0-9]{2}$`, `level` in `{2, 4, 6, 8}`, `as_of` is `YYYY-MM-DD`, and `regime` is one of the 21 canonical regimes (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, `VIFTA`). Always present `co_form` requirements alongside `MFN` fallback, verify non-null `source_doc_uri` (canonical `vn/...`) via `check_effectiveness` + `verify_citation`, require any non-null `source_url` to be HTTPS on `*.gov.vn`/`vbpl.vn`/`quochoi.vn` (flag null provenance for manual verification), and never fabricate tariff rates or exchange rates.
- **Pre-HTTP TTHC Validation & Non-Swapped `#545` DVCQG Codes (`search_procedures`, `get_procedure`):** Validate `code_or_slug` against `^(?!.*\.\.)(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,200}$` (reject `..`, slashes, whitespace), `level` in `{"ministry", "province", "ward"}`, and `as_of_date` (`YYYY-MM-DD`) before any HTTP/MCP request. Verify every TTHC `source_url` strictly starts with `https://dichvucong.gov.vn/`. Preserve exact non-swapped `#545` DVCQG codes (`2.002043` = Enterprise Registration with Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` drift on `2025-07-01`, `1.001193` = Birth Registration, `1.004602` = International Travel Business Licensing). Always surface `has_drift_alert` and every `legal_bases[]` entry with `drift_alert === true`, plus its `drift_severity` (`expired`, `partially_repealed`, `amended`, `not_yet_effective`) and `drift_message`, verify drifted `doc_uri`s via `check_effectiveness` + `verify_citation`, and flag `doc_uri: null` entries for manual verification on `https://dichvucong.gov.vn/`.
- **4 Vietnam Enterprise Vertical Guardrails (verify primary statutes via MCP at `as_of_date`):**
  1. **Real Estate (`/dos-law:luat-bds`):** Enforce `2024-08-01` triple-law cutover (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`), off-plan payment caps (`<= 5%` deposit, `<= 30%` initial, `<= 70%` domestic / `<= 50%` FDI & off-plan lease-purchase pre-handover, `<= 95%` pre-pink-book), and Art. 48 non-cash bank payments.
  2. **FinTech & AML (`/dos-law:luat-fintech`):** Enforce Decree `52/2024/NĐ-CP` (replacing `101/2012/NĐ-CP`), AML Law `14/2022/QH15` & Decision `11/2023/QĐ-TTg` (`>= 400M VND` cash LVR; same-day split-structuring summing `>= 400M VND` -> EDD/STR review), SBV Decision `2345/QĐ-NHNN` (`10M/tx`, `20M/day` biometric -> `50/2024/TT-NHNN`), Circular `27/2025/TT-NHNN` (`500M VND` domestic / `USD 1,000` cross-border EFT), and PDPA `13/2023/NĐ-CP` -> `91/2025/QH15` + `356/2025/NĐ-CP`.
  3. **Healthcare, Cosmetics, Supplements, Devices & Pharmacy (`/dos-law:luat-yte`):** Enforce Cosmetics (`06/2011/TT-BYT`), Health Supplements & Food (`15/2018/NĐ-CP` + Art. 27 `"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"`), Medical Devices Class A–D (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), Pharmacy (`44/2024/QH15`), and Advertising Law `16/2012/QH13` prohibited curative claims.
  4. **E-Commerce Platform & Household Seller Tax (`/dos-law:luat-tmdt`):** Enforce Decree `117/2025/NĐ-CP` (eff. `2025-07-01`) VAT+PIT withholding (`goods` 1% + 0.5%/1%, `services` 5% + 2%/5%, `transport_or_attached_services` 3% + 1.5%/2% for `resident`/`non_resident`; `corporate` exclusion), `52/2013/NĐ-CP` & `85/2021/NĐ-CP`, Consumer Protection `19/2023/QH15`, and `70/2025/NĐ-CP` / `254/2026/NĐ-CP` e-invoices.

## Fail-Closed Verification Policy & Disclaimer

- **Citation Gate:** Accept a citation as binding ONLY when `check_effectiveness` confirms validity on `as_of_date` AND `verify_citation` returns `verdict === "supported"`, `citation_exists === true`, and `effective_on_date === true` (with `evidence_pack.confidence !== "insufficient_evidence"`). Otherwise abstain, downgrade, or mark expired.
- **Execution Gate:** Production compliance workflows must rely exclusively on `check_obligations` rules with `status === "human_approved"` and valid Gold `source_version_ids`; halt and escalate to human review if missing, stale, or blocked (`402` / `EXECUTION_GATE_BLOCKED`).
- **SDKs & CI:** Use `@dos.ai/law` (TypeScript), `dos-law` (Python), or `sdks/go` (Go); validate URIs and citations locally with `dos-law-check uri-check`, `dos-law-check audit-citations <file> --fail-on-invalid`, or the `dos-law-audit-citations-strict` `pre-commit` hook.
- **Bilingual Non-Legal, Non-Medical & Non-Tax Advice Disclaimer (include in user-facing outputs):**
  - **EN:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice — always consult a licensed medical, pharmacist, or regulatory professional for healthcare, cosmetic, supplement, medical device, or pharmacy compliance.
  - **VI:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế — luôn tham vấn bác sĩ, dược sĩ hoặc chuyên gia pháp chế y tế đối với lĩnh vực y tế, mỹ phẩm, thực phẩm bảo vệ sức khỏe, trang thiết bị y tế và dược.
