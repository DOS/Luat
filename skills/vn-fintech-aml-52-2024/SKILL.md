---
name: vn-fintech-aml-52-2024
description: "Audit Vietnamese FinTech, payment intermediary, and treasury disbursement batches (CSV/JSON) and compliance policies against AML Law `14/2022/QH15`, Decision `11/2023/QĐ-TTg` (`400M VND` LVR/STR & split-structuring), Cashless Payments Decree `52/2024/NĐ-CP` (replacing `101/2012/NĐ-CP`), SBV biometric rules (`2345/QĐ-NHNN` -> `50/2024/TT-NHNN` as amended by `77/2025/TT-NHNN` & `17/2024/TT-NHNN`: `10M/tx`, `20M/day` for individuals), Circular `27/2025/TT-NHNN` (`500M VND` domestic / `USD 1,000` cross-border EFT effective `2025-11-01`, superseding `09/2023/TT-NHNN`), VAT Law `48/2024/QH15`, and PDPA `13/2023/NĐ-CP` -> `91/2025/QH15` (`2026-01-01`) using DOS Legal Core MCP tools (`search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `verify_citation`, `check_business_risk`, `assess_regulatory_impact`, `check_obligations`, `get_procedure`) and REST v1 endpoints (`POST /citations/verify`, `POST /effectiveness`, `POST /risk/lookup`, `POST /compliance/impact`, `POST /compliance/obligations`, `GET /procedures/{codeOrSlug}`). Enforces fail-closed `HOLD > WARN > ALLOW` gates, `date_a <= date_b`, non-swapped `#545` DVCQG codes, VBHN separation, and `human_review_required: true`."
---

# Vietnam FinTech, Cashless Payments (`52/2024/NĐ-CP`) & AML (`14/2022/QH15`) Compliance Audit (`api.dos.ai/mcp/law`)

Audit Vietnamese FinTech payment/disbursement batches (RFC 4180 CSV & JSON) and AML/KYC/privacy policies (`.md`, `.txt`) against **AML Law `14/2022/QH15`** (`vn/luat/2022/14-2022-qh15`), **Decision `11/2023/QĐ-TTg`** (`vn/qd/2023/11-2023-qd-ttg`), **Decree `52/2024/NĐ-CP`** (`vn/nd/2024/52-nd-cp`), **SBV Decision `2345/QĐ-NHNN` / Circular `50/2024/TT-NHNN` & Circular `17/2024/TT-NHNN`**, **Circular `27/2025/TT-NHNN`** (`vn/tt/2025/27-2025-tt-nhnn`), and **Personal Data Protection Law `91/2025/QH15`** (`vn/luat/2025/91-2025-qh15`) via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.56.0` with `$DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Fail-Closed Compliance Gates (`HOLD` > `WARN` > `ALLOW`)

1. **Enforce AML Large-Value Transaction Reporting (`400M VND`) & Split-Structuring (`14/2022/QH15` Art. 25–26 & `11/2023/QĐ-TTg`):**
   - **Single-transaction LVR threshold:** Flag any single cash or applicable reportable transaction **`>= 400,000,000 VND`** (`400M VND`, effective `2023-12-01` under Decision `11/2023/QĐ-TTg`, superseding Decision `20/2013/QĐ-TTg`) missing a Large-Value Transaction Report (`LVR` / `STR`) filing confirmation as **`HOLD`**.
   - **Same-customer, same-day split-structuring:** Aggregate same-customer, same-day transfers individually `< 400,000,000 VND`; whenever the cumulative daily sum reaches **`>= 400,000,000 VND`**, trigger **`HOLD`** for Enhanced Due Diligence (EDD) and Suspicious Transaction Report (STR) / LVR review.
   - Flag citations to repealed **AML Law `07/2012/QH13`** on/after `2023-03-01` as **`HOLD`** -> operative **AML Law `14/2022/QH15`**.
2. **Enforce Electronic Funds Transfer (EFT) Reporting — Circular `27/2025/TT-NHNN` (`2025-11-01`, superseding `09/2023/TT-NHNN`):**
   - **Effective `2025-11-01`:** Under **Circular `27/2025/TT-NHNN`** (`vn/tt/2025/27-2025-tt-nhnn`, superseding **Circular `09/2023/TT-NHNN`** `vn/tt/2023/09-2023-tt-nhnn`), require EFT reporting to the SBV AML Department for:
     - **Domestic electronic transfers `>= 500,000,000 VND`** (`500M VND` or foreign-currency equivalent); and
     - **Cross-border / international electronic transfers `>= USD 1,000`** (or equivalent in another foreign currency).
   - On or after `2025-11-01`, flag citations to expired **Circular `09/2023/TT-NHNN`** as **`HOLD`** and recommend operative **Circular `27/2025/TT-NHNN`**; before `2025-11-01`, verify under `09/2023/TT-NHNN` with a transition **`WARN`**.
3. **Enforce Cashless Payments Decree `52/2024/NĐ-CP` & SBV Biometric Authentication (`10M/tx`, `20M/day`):**
   - **Decree `52/2024/NĐ-CP` (effective `2024-07-01`):** Flag citations to repealed **Decree `101/2012/NĐ-CP`** (`vn/nd/2012/101-nd-cp`) on/after `2024-07-01` as **`HOLD`** -> replaced by **Decree `52/2024/NĐ-CP`** (`vn/nd/2024/52-nd-cp`) governing payment accounts, e-wallets, payment intermediaries, cross-border clearing, and e-money (*tiền điện tử*).
   - **SBV Strong Biometric Authentication (`2345/QĐ-NHNN` -> `50/2024/TT-NHNN`, amended by `77/2025/TT-NHNN` & `17/2024/TT-NHNN`, effective `2024-07-01`):** Require chip-based CCCD / VNeID biometric authentication for **individual** electronic transfers **`> 10,000,000 VND`** per single transaction (`10M/tx`) or **`> 20,000,000 VND`** cumulative daily per customer (`20M/day`). Emit **`HOLD`** on/after `2024-07-01` if biometric verification is missing (`WARN` transition advisory before `2024-07-01`). Note that **Circular `50/2024/TT-NHNN`** (`vn/tt/2024/50-2024-tt-nhnn`, effective `2025-01-01`) formally codifies and supersedes Decision `2345/QĐ-NHNN` (repealed `2025-01-01` per Decision `2872/QĐ-NHNN`) alongside **Circular `17/2024/TT-NHNN`** (`vn/tt/2024/17-2024-tt-nhnn`). **Circular `77/2025/TT-NHNN`** (`vn/tt/2025/77-2025-tt-nhnn`, issued `2025-12-31`) Art. 10 replaces Appendices 01, 02, and 04 of Circular `50/2024/TT-NHNN`; under Art. 12, the general effective date is `2026-03-01`, while Art. 3 and Art. 10 apply from `2026-07-01` for providers serving both individual and organizational customers and from `2026-10-01` for org-only providers. `10M/tx` and `20M/day` apply to individual customers (Part I, Group I.3); for organizational/business customers, verify official Circular `77/2025/TT-NHNN` Appendices 01, 02, and 04 directly via MCP / official texts rather than assuming individual thresholds apply.
4. **Enforce PDPA `13/2023/NĐ-CP` -> `91/2025/QH15` (`2026-01-01`) & VAT Cashless `5,000,000 VND` Cutovers:**
   - **Personal Data Protection (`2026-01-01`):** Flag expired **Decree `13/2023/NĐ-CP`** (`vn/nd/2023/13-nd-cp`) on/after `2026-01-01` as **`HOLD`** -> replaced by **Personal Data Protection Law `91/2025/QH15`** (`vn/luat/2025/91-2025-qh15`) and **Decree `356/2025/NĐ-CP`** (`vn/nd/2025/356-nd-cp`) for biometric eKYC data processing, consent, and cross-border transfers.
   - **VAT Cashless Proof (`2025-07-01`):** Under **VAT Law `48/2024/QH15`** (`vn/luat/2024/48-2024-qh15`) & **Decree `181/2025/NĐ-CP`** (`vn/nd/2025/181-nd-cp`), corporate disbursements `>= 5,000,000 VND` require non-cash vouchers (lowered from `20,000,000 VND`).
5. **Enforce `#545` DVCQG Accuracy, VBHN Separation & Closed-Core Security Hygiene:**
   - **NEVER swap canonical `#545` DVCQG TTHC codes:** **`2.002043`** (Enterprise Establishment — Decree `01/2021/NĐ-CP` -> **`168/2025/NĐ-CP`** on `2025-07-01`), **`1.001193`** (Birth Registration), **`1.004602`** (International Travel Business Licensing).
   - **Strict VBHN separation:** NEVER cite non-operative consolidated texts (**VBHN / Văn bản hợp nhất**, `vn/vbhn/...`, e.g., `05/VBHN-NHNN`, `12/VBHN-NHNN`) as operative amending acts — always isolate them as `WARN` editorial references.
   - **Closed-Core & Privacy Hygiene:** Never pass `tenant_org_id` in client payloads (strictly server-bound via `$DOS_API_KEY`). Screen merchant/corporate MSTs exclusively via `check_business_risk` / `POST /v1/law/risk/lookup` (POST JSON only — never put MST in GET URLs or logs). Enforce `date_a <= date_b`, `human_review_required: true`, `scope`/`province` safety (never combine `province` with `scope: "central"`), official `https://www.sbv.gov.vn/` / `https://*.gov.vn` provenance, and formula-safe CSV export (`=`, `+`, `-`, `@`, `\t`, `\r` neutralized).

## Vietnam FinTech, Payments & AML Compliance Workflow

### 1. Verify Statutory Citations & Point-in-Time Effectiveness — `verify_citation`, `check_effectiveness`, `get_article`

1. Extract all AML, payment-intermediary, biometric, EFT, VAT, and PDPA citations from policies or transaction rules.
2. Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` anchored to `as_of_date` (`Asia/Ho_Chi_Minh`) to verify `14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `50/2024/TT-NHNN` / `77/2025/TT-NHNN` / `2345/QĐ-NHNN`, `17/2024/TT-NHNN`, `27/2025/TT-NHNN`, and `91/2025/QH15`, recording immutable `version_id` UUIDs.
3. Call `get_article(node_uri, as_of_date)` or `get_law_as_of(doc_uri, as_of_date)` when checking exact SBV thresholds or transitional wording.

### 2. Screen Corporate Counterparties & Evaluate Regulatory Transitions — `check_business_risk`, `assess_regulatory_impact`, `check_obligations`

1. For corporate payees/merchants with Vietnamese MSTs (10-digit or `10-3` branch) or 12-digit CCCD HKD identifiers, call `check_business_risk(tax_code, include_industries: true, include_fuzzy_matches: false)` (`POST /v1/law/risk/lookup`) to check adverse tax/BHXH/procurement risk bulletins before releasing payouts.
2. Call `assess_regulatory_impact` (Paid Tier) strictly enforcing **`date_a <= date_b`** and targeting the exact statute for each transition, always preserving `human_review_required: true`:
   - **Cashless payments cutover (`101/2012/NĐ-CP` -> `52/2024/NĐ-CP`):** `assess_regulatory_impact(doc_uri: "vn/nd/2012/101-nd-cp", date_a, date_b, entity_profile, domains: ["banking", "fintech"])` with `date_a: "2024-06-30"`, `date_b: <as_of_date>` when `as_of_date >= "2024-07-01"`.
   - **EFT reporting cutover (`09/2023/TT-NHNN` -> `27/2025/TT-NHNN`):** `assess_regulatory_impact(doc_uri: "vn/tt/2023/09-2023-tt-nhnn", date_a, date_b, entity_profile, domains: ["banking", "fintech"])` with `date_a = min(as_of_date, "2025-10-31")` -> `date_b = max(as_of_date, "2025-11-01")`.
3. Call `check_obligations(entity_profile, period_ym)` (Paid Tier; `additionalProperties: false` — filter `obligations[].domain` client-side) for `status: "human_approved"` obligations backed by Gold `source_version_ids`.

### 3. Batch CSV/JSON Payment Audit & CI Gate

1. For linked licensing or enterprise registration procedures, call `get_procedure(code_or_slug, as_of_date)` (verifying `https://dichvucong.gov.vn/` provenance and `has_drift_alert`).
2. Run the zero-dependency reference starter `examples/vn-fintech-aml-payments-compliance/src/cli.mjs` (`--offline` or live `https://api.dos.ai/v1/law`, Markdown / JSON / SARIF 2.1.0 / formula-safe CSV, `--fail-on-severity high`) to cover `400M VND` LVR/STR, split-structuring, `10M/20M` biometric, `52/2024/NĐ-CP`, `48/2024/QH15`, and `91/2025/QH15` gates. **Note on starter scope:** that starter CLI does not yet enforce the `27/2025/TT-NHNN` (`500M VND` domestic / `USD 1,000` cross-border) EFT reporting rule, so always run a dedicated EFT threshold check and live `verify_citation`/`check_effectiveness` verification for `27/2025/TT-NHNN` alongside starter runs.

## Output Discipline

Structure every Vietnam FinTech & AML compliance report with:

1. **Overall Gate Decision & `as_of_date`:** `HOLD`, `WARN`, or `ALLOW`, `human_review_required: true`, and settlement/policy date (`Asia/Ho_Chi_Minh`).
2. **AML, EFT & Biometric Threshold Matrix:** `400M VND` LVR/STR & same-day split-structuring (`14/2022/QH15` & `11/2023/QĐ-TTg`), `500M VND` domestic / `USD 1,000` cross-border EFT (`27/2025/TT-NHNN` from `2025-11-01` vs `09/2023/TT-NHNN`), `10M/tx` & `20M/day` individual biometric gate (`2345/QĐ-NHNN` -> `50/2024/TT-NHNN`, amended by `77/2025/TT-NHNN`, & `17/2024/TT-NHNN`), and `5M VND` VAT cashless checks.
3. **Counterparty & Statute Cutover Findings:** Superseded statute flags (`101/2012/NĐ-CP` -> `52/2024/NĐ-CP`, `13/2023/NĐ-CP` -> `91/2025/QH15`, `01/2021/NĐ-CP` -> `168/2025/NĐ-CP`) and `check_business_risk` counterparty status.
4. **Verified Provenance & Disclaimer:** Canonical URIs, immutable `version_id` / `source_version_ids`, separated non-operative `VBHN` callouts, official `https://www.sbv.gov.vn/` & `https://dichvucong.gov.vn/` links, and the bilingual disclaimer above.
