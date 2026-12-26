---
name: vn-real-estate-land-31-2024
description: "Audit Vietnamese real estate sale, off-plan housing, deposit, lease, and land-use-right transfer contracts and project batches against the `2024-08-01` triple-law cutover (Land Law `31/2024/QH15`, Housing Law `27/2023/QH15`, Real Estate Business Law `29/2023/QH15` accelerated by `43/2024/QH15`), off-plan payment caps (`5%`/`30%`/`70%`/`50%`/`95%`), Art. 48 mandatory non-cash payments, and VAT Law `48/2024/QH15` (`5,000,000 VND`) using DOS Legal Core MCP tools (`search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`, `check_obligations`, `search_templates`, `get_template`, `get_procedure`) and REST v1 endpoints (`POST /citations/verify`, `POST /effectiveness`, `POST /compliance/impact`, `POST /compliance/obligations`, `GET /templates`, `GET /procedures/{codeOrSlug}`). Enforces fail-closed `HOLD > WARN > ALLOW` gates, `date_a <= date_b`, `scope`/`province` safety, non-swapped `#545` DVCQG codes, VBHN separation, and `human_review_required: true`."
---

# Vietnam Real Estate, Land Law `31/2024`, Housing & Off-Plan Compliance Audit (`api.dos.ai/mcp/law`)

Audit Vietnamese real estate deposit, off-plan housing sale/lease-purchase, lease, and land-use-right transfer contracts (`.md`, `.txt`) and JSON project/transaction batches against the **`2024-08-01` triple-law cutover** — **Land Law `31/2024/QH15`** (`vn/luat/2024/31-2024-qh15`), **Housing Law `27/2023/QH15`** (`vn/luat/2023/27-2023-qh15`), and **Real Estate Business Law `29/2023/QH15`** (`vn/luat/2023/29-2023-qh15`, accelerated by **Law `43/2024/QH15`**) — plus **VAT Law `48/2024/QH15`** cashless rules via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.54.0` with `$DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Fail-Closed Compliance Gates (`HOLD` > `WARN` > `ALLOW`)

1. **Enforce the `2024-08-01` Triple-Law Cutover (`Asia/Ho_Chi_Minh`, UTC+7) accelerated by Law `43/2024/QH15` (`vn/luat/2024/43-2024-qh15`):**
   - **Land Law:** On or after `2024-08-01`, flag any operative citation to expired **Land Law `45/2013/QH13`** (`vn/luat/2013/45-2013-qh13`) as **`HOLD`** and recommend operative **Land Law `31/2024/QH15`** (`vn/luat/2024/31-2024-qh15`, guided by Decrees `101/2024/NĐ-CP` and `102/2024/NĐ-CP`).
   - **Housing Law:** On or after `2024-08-01`, flag expired **Housing Law `65/2014/QH13`** (`vn/luat/2014/65-2014-qh13`) as **`HOLD`** -> replaced by **Housing Law `27/2023/QH15`** (`vn/luat/2023/27-2023-qh15`, guided by Decree `95/2024/NĐ-CP`).
   - **Real Estate Business Law:** On or after `2024-08-01`, flag expired **Real Estate Business Law `66/2014/QH13`** (`vn/luat/2014/66-2014-qh13`) as **`HOLD`** -> replaced by **Real Estate Business Law `29/2023/QH15`** (`vn/luat/2023/29-2023-qh15`, guided by Decree `96/2024/NĐ-CP`).
   - **Before `2024-08-01`:** Evaluate legacy contracts under the pre-cutover statutes and emit non-blocking **`WARN`** transition advisories for upcoming `2024-08-01` obligations.
2. **Enforce Off-Plan Housing Statutory Payment Caps & Eligibility (Law `29/2023/QH15`, effective `2024-08-01`):**
   - **Deposit cap (`<= 5%`, Art. 23(5)):** Project developers may collect a deposit of at most **`5%`** of the sale or lease-purchase price, and **ONLY after** the off-plan housing satisfies all Art. 24 sales eligibility conditions (`HOLD` if deposit `> 5%` or collected pre-eligibility).
   - **Initial installment cap (`<= 30%`, Art. 25(1)):** First installment MUST NOT exceed **`30%`** of contract value, **explicitly including the deposit** (`HOLD` if `deposit + first_installment > 30%`).
   - **Cumulative pre-handover caps (Art. 25(1)–(2)):**
     - **`<= 70%`** cumulative before handover for **domestic developers** (Art. 25(1)).
     - **`<= 50%`** cumulative before handover for **foreign-invested (FDI) developers** and for **off-plan lease-purchase** contracts (Art. 25(2)).
   - **Pre-LURC / Pink-Book cap (`<= 95%`, Art. 25(3)):** Cumulative collections MUST NOT exceed **`95%`** prior to issuance of the Certificate of Land Use Rights and Ownership of Assets Attached to Land (*Giấy chứng nhận / sổ hồng*), retaining at least `5%` until certificate issuance (`HOLD` on breach).
   - **Sales Eligibility, Bank Guarantee & Anti-Dual-Price (Art. 24, Art. 26, Art. 47):** Flag missing provincial housing authority sales eligibility notice (`HOLD`), unlawful waivers of buyer bank-guarantee rights (`HOLD`), and dual-price / under-declared contract value clauses (`HOLD`).
3. **Enforce Mandatory Non-Cash Bank Payments & `5,000,000 VND` VAT Cashless Threshold:**
   - **Art. 48 Law `29/2023/QH15` (effective `2024-08-01`):** Real estate project investors, real estate business enterprises, and real estate service enterprises MUST receive all contract payments via bank accounts at lawful credit institutions or foreign bank branches operating in Vietnam (`HOLD` on cash settlement clauses).
   - **VAT Law `48/2024/QH15` (`vn/luat/2024/48-2024-qh15`) & Decree `181/2025/NĐ-CP` (`vn/nd/2025/181-nd-cp`, effective `2025-07-01`):** Input VAT deduction requires non-cash payment vouchers for purchases **`>= 5,000,000 VND`** (lowered from `20,000,000 VND` under superseded Law `13/2008/QH12`).
4. **Enforce `#545` DVCQG Procedure Accuracy, VBHN Separation, Jurisdiction Safety & Closed-Core Hygiene:**
   - **NEVER swap canonical `#545` DVCQG TTHC codes:** **`2.002043`** (Enterprise Establishment — Decree `01/2021/NĐ-CP` -> **`168/2025/NĐ-CP`** on `2025-07-01`), **`1.001193`** (Birth Registration), and **`1.004602`** (International Travel Business Licensing). Flag expired Decree `01/2021/NĐ-CP` (`vn/nd/2021/01-nd-cp`) on/after `2025-07-01` as `HOLD` -> `168/2025/NĐ-CP` (`vn/nd/2025/168-nd-cp`).
   - **Strict VBHN separation:** NEVER cite a consolidated text (**VBHN / Văn bản hợp nhất**, `vn/vbhn/...`, e.g., `04/VBHN-VPQH`) as an operative amending act — always separate editorial VBHN references (`WARN`) from operative primary statutes.
   - **Jurisdiction (`scope`/`province`) safety:** NEVER combine `province` with `scope: "central"` in `search_laws` (returns HTTP `400`). Use `scope: "central"` without `province` for national Land/Housing/RE Business laws; use `scope: "provincial"` (or `"all"`) with a canonical `province` slug (`ha-noi`, `ho-chi-minh`, `da-nang`, etc.) for provincial land price tables (*bảng giá đất*).
   - **Closed-Core & Security Hygiene:** Never pass `tenant_org_id` in client payloads (always bound server-side via `$DOS_API_KEY`). Enforce `date_a <= date_b` on impact/diff calls, preserve `human_review_required: true`, fail closed to `HOLD` on upstream API errors, and accept only official `https://*.gov.vn`, `vbpl.vn`, or `quochoi.vn` URLs.

## Vietnam Real Estate & Land Law `31/2024/QH15` Audit Workflow

### 1. Verify Statutory Citations & Point-in-Time Effectiveness — `verify_citation`, `check_effectiveness`, `get_article`

1. Extract every Land, Housing, Real Estate Business, VAT, and Enterprise Registration citation from the contract or project batch.
2. Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` to confirm `"effective"` vs `"expired"` / `"amended"` status and record immutable `version_id` UUIDs.
3. Call `get_article(node_uri, as_of_date)` or `get_law_as_of(doc_uri, as_of_date)` for exact clause text on Art. 23–26 & Art. 48 Law `29/2023/QH15` or provincial land rules via `search_laws(query, domains: ["land", "real_estate"], scope: "provincial", province, as_of_date)`.

### 2. Evaluate Transition Impact & Enterprise Obligations — `assess_regulatory_impact` & `check_obligations`

1. Call `assess_regulatory_impact(doc_uri: "vn/luat/2014/66-2014-qh13", date_a, date_b, entity_profile, domains: ["real_estate", "land"])` (Paid Tier) strictly enforcing **`date_a <= date_b`** — e.g., `date_a: "2024-07-31"`, `date_b: <as_of_date>` when `as_of_date >= "2024-08-01"`, or `date_a = min(as_of_date, "2024-07-31")` -> `date_b = max(as_of_date, "2024-08-01")` for pre-cutover readiness. Inspect `impact_basis` (never downgrade `unmapped_text_change` to `"low"`), separate `operative_amending_acts` from `VBHN`, and preserve `human_review_required: true`.
2. Call `check_obligations(entity_profile, period_ym)` (Paid Tier; `additionalProperties: false` — filter `obligations[].domain` client-side) to retrieve `status: "human_approved"` compliance rules with Gold `source_version_ids`.

### 3. Verify Official Templates, DVCQG Procedures & Batch CI Gate — `search_templates`, `get_template`, `get_procedure`

1. Call `search_templates(q: "mua bán nhà ở", status: "valid")` and `get_template(id, as_of_date)` to cross-check mandatory model real estate contracts under Decree `96/2024/NĐ-CP`, validating `https://*.gov.vn` / `vbpl.vn` / `quochoi.vn` URLs.
2. Call `get_procedure(code_or_slug, as_of_date)` for linked DVCQG land/housing/enterprise procedures (surfacing `has_drift_alert` and `https://dichvucong.gov.vn/` provenance).
3. For automated CI/CD or batch `.md`/`.txt`/JSON contract audits (Markdown / JSON / SARIF 2.1.0), run the reference starter `examples/vn-real-estate-land-law-compliance/src/cli.mjs` (`--offline` or live `https://api.dos.ai/v1/law`, `--fail-on-severity high`).

## Output Discipline

Structure every Vietnam Real Estate & Land Law `31/2024/QH15` compliance report with:

1. **Overall Gate Decision & `as_of_date`:** `HOLD`, `WARN`, or `ALLOW`, `human_review_required: true`, and contract/transaction anchor date (`Asia/Ho_Chi_Minh`).
2. **Triple-Law `2024-08-01` Cutover Status:** Operative verification across `31/2024/QH15` (Land), `27/2023/QH15` (Housing), `29/2023/QH15` (Real Estate Business), `48/2024/QH15` (VAT), and `168/2025/NĐ-CP` (`#545` Enterprise Registration).
3. **Off-Plan Payment Cap & Non-Cash Audit Table:** `5%` deposit (Art. 23(5)), `30%` first installment incl. deposit (Art. 25(1)), `70%` domestic / `50%` FDI & lease-purchase pre-handover (Art. 25(1)–(2)), `95%` pre-pink-book (Art. 25(3)), Art. 24/26 eligibility & bank guarantee, and Art. 48 non-cash bank payment verification.
4. **Verified Provenance & Disclaimer:** Canonical ELI/AKN URIs, immutable `version_id` / `source_version_ids`, separated non-operative `VBHN` callouts, official `https://*.gov.vn` / `https://dichvucong.gov.vn/` links, and the bilingual disclaimer above.
