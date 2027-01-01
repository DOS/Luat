---
name: vn-hr-bhxh-41-2024
description: "Audit Vietnamese labor contract templates, HR policies, and employee onboarding batches against Labor Code `45/2019/QH14`, Decree `145/2020/NĐ-CP`, historical Resolution `17/2022/UBTVQH15` (2022 only), and the Social Insurance BHXH transition (`58/2014/QH13` -> `41/2024/QH15`, effective `2025-07-01`) using DOS Legal Core MCP tools (`search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`, `check_obligations`, `search_templates`, `get_template`) and REST v1 endpoints (`POST /citations/verify`, `POST /effectiveness`, `POST /compliance/impact`, `POST /compliance/obligations`, `GET /templates`). Enforces point-in-time `as_of_date` gating, all 4 BHXH worker cohorts, probation/overtime/termination caps, `scope`/`province` safety, VBHN separation, and `human_review_required: true`."
---

# Vietnam HR, Labor Code `45/2019` & BHXH `41/2024/QH15` Compliance Audit (`api.dos.ai/mcp/law`)

Audit Vietnamese employment contracts, HR handbooks, and employee onboarding batches across the **Labor Code `45/2019/QH14`** (`vn/bl/2019/45-2019-qh14`), **Decree `145/2020/NĐ-CP`** (`vn/nd/2020/145-nd-cp`), **Resolution `17/2022/UBTVQH15`**, and the **Social Insurance Law transition (`58/2014/QH13` -> `41/2024/QH15`, effective `2025-07-01`)** via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.56.0` with `$DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Guardrails (Point-in-Time `2025-07-01` Cutover, Jurisdiction & Fail-Closed Discipline)

1. **Always anchor `as_of_date` (`YYYY-MM-DD`, `Asia/Ho_Chi_Minh`, UTC+7) for the BHXH `58/2014` -> `41/2024/QH15` cutover:**
   - **On or after `2025-07-01`:** Flag any citation to Law `58/2014/QH13` (`vn/luat/2014/58-2014-qh13`) as expired (`HOLD`) and recommend operative **Social Insurance Law `41/2024/QH15`** (`vn/luat/2024/41-2024-qh15`).
   - **Compulsory BHXH enrollment across all 4 `worker_type` cohorts from `2025-07-01`:**
     - `full_time`: employment contracts `>= 1 month` or indefinite-term contracts.
     - `part_time`: part-time contracts `>= 1 month` earning `>=` the statutory BHXH reference level (**`2,340,000 VND/month`** before `2026-07-01` under Decree `73/2024/NĐ-CP`; **`2,530,000 VND/month`** from `2026-07-01` under Decree `161/2026/NĐ-CP` Art. 3(2), which ends Decree `73/2024/NĐ-CP` per Art. 6(2), paired with Art. 2(1)(l), Art. 7 & Art. 141 Law `41/2024/QH15`; verify updates for the target `as_of_date`).
     - `enterprise_manager_no_salary`: non-salaried enterprise managers, directors, and controllers under Art. 2(1)(n) Law `41/2024/QH15`.
     - `household_business_owner`: registered household business (*HKD*) owners under Art. 2(1)(m) Law `41/2024/QH15` and Decree `158/2025/NĐ-CP`.
   - **Before `2025-07-01`:** Emit non-blocking `WARN` transition advisories for the newly expanded `41/2024/QH15` cohorts rather than `HOLD`.
   - Note additional `41/2024/QH15` milestones: minimum pension contribution years reduced from `20` to `15` years, salary cap transitioning from base salary to statutory reference level (*mức tham chiếu*), and Art. 34(4) monthly remittance deadline shifting to the last working day of the following month.
2. **Enforce Labor Code `45/2019/QH14`, Decree `145/2020/NĐ-CP` & Resolution `17/2022/UBTVQH15` statutory caps:**
   - **Probation caps (Art. 24(3) & Art. 25):** Strictly prohibit probation on contracts `< 1 month` (`HOLD`); cap probation at **`180 days`** (enterprise executive), **`60 days`** (college degree or higher), **`30 days`** (vocational/intermediate), and **`6 working days`** (other roles).
   - **Overtime caps (Labor Code `45/2019/QH14` Art. 107–108, Decree `145/2020/NĐ-CP` Art. 60–62 & historical Resolution `17/2022/UBTVQH15`):**
     - **For `as_of_date >= 2023-01-01` (current law):** Enforce the statutory **`40 hours/month`** cap under **Art. 107(2)(b) Labor Code `45/2019/QH14`** (`> 40 hours/month` -> `HOLD`, while preserving **Art. 108** special-case national defense/security/disaster/emergency exceptions). Resolution `17/2022/UBTVQH15` (temporary `60 hours/month` cap) **expired after `2022-12-31`** and MUST NOT be applied to post-2022 payroll dates (only valid when auditing historical `2022` `as_of_date` records).
     - **Annual cap:** **`200 hours/year`** standard (`300 hours/year` only for eligible sectors under Art. 107(3) & Decree `145/2020/NĐ-CP` Art. 60–62 with mandatory written notification to the provincial labor authority).
   - **Unilateral termination & notice (Art. 35 & Art. 36):** Flag unlawful at-will / immediate termination clauses without statutory grounds (`HOLD`) and enforce minimum notice periods: **`45 days`** (indefinite-term), **`30 days`** (12–36 month fixed-term), **`3 working days`** (`< 12 months`).
3. **Respect `#545` Enterprise Registration cutover, `VBHN` separation & `scope`/`province` rules:**
   - Flag expired Decree `01/2021/NĐ-CP` (`vn/nd/2021/01-nd-cp`) on/after `2025-07-01` -> replaced by **`168/2025/NĐ-CP`** (`vn/nd/2025/168-nd-cp`).
   - **NEVER cite a `VBHN` (`vn/vbhn/...`, e.g. `19/VBHN-VPQH`) as an operative amending act** — keep consolidated texts strictly separate from operative primary statutes.
   - **NEVER combine `province` with `scope: "central"`** in `search_laws` (returns HTTP `400`). Use `scope: "central"` without `province` for national Labor/BHXH laws; use `scope: "provincial"` (or `"all"`) with a canonical `province` slug (`ha-noi`, `ho-chi-minh`, `binh-duong`, etc.) for local minimum-wage zone rules.
   - **NEVER pass `tenant_org_id`** in any request payload (strictly server-bound from `$DOS_API_KEY`). Preserve `human_review_required: true` on all impact/compliance outputs and fail closed to `HOLD` on upstream verification errors.

## Vietnam HR & BHXH `41/2024/QH15` Compliance Workflow

### 1. Verify Statutory Citations & Point-in-Time Effectiveness — `verify_citation` & `check_effectiveness`

1. Extract every Labor Code, BHXH, and enterprise registration citation from the contract/policy template.
2. Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` to confirm `"effective"` vs `"expired"` / `"amended"` status and record immutable `version_id` UUIDs.
3. For exact statutory wording on probation, overtime, termination, or BHXH coverage, call `get_article(node_uri, as_of_date)` or `get_law_as_of(doc_uri, as_of_date)` (always surfacing `consolidation_type` and `official_source_disclaimer`).

### 2. Evaluate Before-vs-After Transition Impact — `assess_regulatory_impact` & `check_obligations`

1. Call `assess_regulatory_impact(node_uri: "vn/luat/2014/58-2014-qh13/art-2/cl-1", date_a, date_b, entity_profile, domains: ["labor", "social_insurance"])` (Paid Tier) strictly enforcing `date_a <= date_b` — e.g., pass `date_a: "2025-06-30", date_b: <as_of_date>` ONLY when `as_of_date >= "2025-07-01"`, or compare `date_a = min(as_of_date, "2025-06-30")` -> `date_b = max(as_of_date, "2025-07-01")` for pre-cutover readiness reviews — to quantify added/modified/removed HR obligations across the `2025-07-01` cutover. Always inspect `impact_basis` (`#11148`, never downgrade `unmapped_text_change` to `"low"`) and separate `operative_amending_acts` from `VBHN`.
2. Call `check_obligations(entity_profile, period_ym)` (Paid Tier; `additionalProperties: false` — filter returned `obligations[].domain` client-side for `"labor"` and `"social_insurance"`) to retrieve `status: "human_approved"` rules backed by Gold `source_version_ids`.

### 3. Cross-Check Official HR & Labor Contract Templates — `search_templates` & `get_template`

1. Call `search_templates(q: "hợp đồng lao động", status: "valid")` and `get_template(id, as_of_date)` to locate verified official templates (`curated:` / `proc:` / `app:`).
2. Verify that every template download URL uses `https://` on `*.gov.vn`, `vbpl.vn`, or `quochoi.vn` (or official DOS `.docx` download endpoint for `curated:` contracts).
3. For automated CI/CD or batch JSON onboarding audits (Markdown / JSON / SARIF 2.1.0), run the reference starter `examples/vn-hr-labor-bhxh-compliance/src/cli.mjs` (`--offline` or live `https://api.dos.ai/v1/law`, `--fail-on-severity high`).

## Output Discipline

Structure every HR & BHXH `41/2024/QH15` compliance audit with:

1. **Overall Gate Decision & `as_of_date`:** `HOLD`, `WARN`, or `ALLOW`, `human_review_required: true`, and payroll/contract anchor date.
2. **BHXH `41/2024/QH15` Cohort Matrix:** compliance status across `full_time`, `part_time` (`>= 2,340,000 VND/month` before `2026-07-01` under `73/2024/NĐ-CP`; `>= 2,530,000 VND/month` from `2026-07-01` under `161/2026/NĐ-CP` reference floor), `enterprise_manager_no_salary`, and `household_business_owner`.
3. **Labor Code `45/2019/QH14` Clause Findings:** probation duration, monthly/annual overtime caps (`40h/month` under Art. 107(2)(b) for `as_of_date >= 2023-01-01` with Art. 108 special-case exceptions; `200h`/`300h` annual; expired Resolution `17/2022/UBTVQH15` flagged for historical `2022` audits only), unilateral termination notice (`45d`/`30d`/`3 working days`), and regional minimum-wage jurisdiction scope.
4. **Verified Provenance & Disclaimer:** Canonical URIs (`vn/bl/2019/45-2019-qh14`, `vn/nd/2020/145-nd-cp`, `vn/luat/2024/41-2024-qh15`), immutable `version_id` / `source_version_ids`, separated non-operative `VBHN` references, official `.gov.vn` links, and the bilingual disclaimer above.
