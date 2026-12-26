---
name: vn-statutory-calendar
description: "Plan deterministic Vietnam statutory tax, accounting, BHXH, and regulatory cutover calendars (`2025`–`2027`, `Asia/Ho_Chi_Minh`) and generate RFC 5545 `.ics` feeds covering Tax Administration Law `38/2019/QH14` -> `108/2025/QH15` & Decree `252/2026/NĐ-CP` (`2026-07-01`, Art. 24(2) quarterly CIT last-day-of-month & Art. 74(3)(a)-(b),(d) replacing `126/2020`, `91/2022` & `117/2025`), E-Commerce `122/2025/QH15` & `248/2026/NĐ-CP` (Art. 53 to `2027-06-30`), Circular `80/2021/TT-BTC` Art. 86 weekend/holiday rollovers, Law on Accounting `88/2015/QH13` Art. 29(3) 90-day audited FS, and BHXH Law `41/2024/QH15` Art. 34(4) using DOS Legal Core MCP tools (`check_obligations`, `get_recent_changes`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`, `subscribe_changes`) and REST v1 endpoints (`POST /compliance/obligations`, `POST /recent-changes`, `POST /effectiveness`, `POST /citations/verify`, `POST /compliance/impact`). Enforces Gate 4 `human_approved` enrichment, strict RFC 5545 CRLF + 75-octet UTF-8 folding, and zero client-side `tenant_org_id`."
---

# Vietnam Statutory Legal, Tax & BHXH Calendar (`.ics` RFC 5545) (`api.dos.ai/mcp/law`)

Plan and verify enterprise Vietnamese statutory tax, accounting, social insurance (BHXH/BHYT/BHTN), and regulatory cutover deadlines (`2025`–`2027`, `Asia/Ho_Chi_Minh` / UTC+7) and export standards-compliant **RFC 5545 `.ics`** calendar schedules via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.53.0` with `$DOS_API_KEY`) and REST v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Mandatory Statutory Schedule & RFC 5545 Guardrails

1. **Resolve the operative Tax Administration Law & Decree by date & entity type:**
   - **Before `2026-01-01`:** Law `38/2019/QH14` (`vn/luat/2019/38-2019-qh14`) & Decrees `126/2020/NĐ-CP` (`vn/nd/2020/126-nd-cp`), `91/2022/NĐ-CP` (`vn/nd/2022/91-nd-cp`), and `117/2025/NĐ-CP` (eff. `2025-07-01`).
   - **`2026-01-01` – `2026-06-30` (split transition under Art. 52 Law `108/2025/QH15`):** **Law `108/2025/QH15` Art. 52** (`vn/luat/2025/108-2025-qh15`) applies specifically to the household-business (`hkd`) tax declaration, calculation, and e-invoice provisions effective `2026-01-01` (alongside presumptive tax *thuế khoán* abolition under Resolution `198/2025/QH15`; use `tax_method: "direct"` for `hkd` in `2026+`), while **Law `38/2019/QH14`** and Decrees `126/2020/NĐ-CP`, `91/2022/NĐ-CP`, and `117/2025/NĐ-CP` remain operative for general provisions taking effect on `2026-07-01`.
   - **On/after `2026-07-01`:** **Tax Administration Law `108/2025/QH15`** (`vn/luat/2025/108-2025-qh15`) and **Decree `252/2026/NĐ-CP`** (`vn/nd/2026/252-nd-cp`, issued `2026-06-30`, effective `2026-07-01`) take full effect, superseding Law `38/2019/QH14` and (per **Art. 74(3)(a)–(b), (d)** `vn/nd/2026/252-nd-cp/art-74/cl-3`) replacing Decrees `126/2020/NĐ-CP`, `91/2022/NĐ-CP`, and `117/2025/NĐ-CP`.
2. **Apply exact Vietnamese filing cadence, FYE & Art. 86 holiday rollover rules:**
   - **Monthly VAT & PIT:** `20th` day of the following month (Decree `126/2020/NĐ-CP` `< 2026-07-01`; **Decree `252/2026/NĐ-CP`** `>= 2026-07-01`).
   - **Quarterly VAT & PIT:** Last day of the 1st month of the following quarter (`01-31`, `04-30`, `07-31`, `10-31`).
   - **Quarterly Provisional CIT (corporate only) — `2026-07-01` Cutover:**
     - **Before `2026-07-01`:** `30th` day of the 1st month of the following quarter (with Fiscal Q4 `80%` cumulative annual CIT threshold under Decree `126/2020/NĐ-CP` & Decree `91/2022/NĐ-CP`, aligned to `fiscal_year_end_month`).
     - **On/after `2026-07-01`:** Under **Decree `252/2026/NĐ-CP` Art. 24(2)** (`vn/nd/2026/252-nd-cp/art-24/cl-2`), the due date shifts to the **last day of the 1st month of the following quarter** (`30/04`, `31/07`, `31/10`, `31/01` for calendar FYE — i.e., `04-30`, `07-31`, `10-31`, `01-31`), while retaining the **`80%`** cumulative annual CIT floor under **Art. 24(3)(a)** (`vn/nd/2026/252-nd-cp/art-24/cl-3/pt-a`, aligned to `fiscal_year_end_month`).
   - **Annual Finalizations & 90-Day Audited Financial Statements:**
     - **Annual PIT Finalization** is ALWAYS anchored to the calendar year: **`Mar 31`** for employers/organizations, **`Apr 30`** for `individual` self-finalization.
     - **Corporate Annual CIT Finalization:** Last day of the 3rd month after `fiscal_year_end_month`.
     - **Annual Financial Statements (90-Day Filing) & Mandatory Audit Scope:** Annual financial statements are due strictly within **90 days** after fiscal year-end for enterprises under **Art. 29(3) Law on Accounting `88/2015/QH13`** (`vn/luat/2015/88-2015-qh13#dieu_29`) (note: differs from end-of-3rd-month for Mar 31 / Jun 30 / Sep 30 FYEs — e.g., Mar 31 FYE -> FS due Jun 29 vs CIT due Jun 30!). Separate from that 90-day filing deadline, **mandatory independent audit** applies only to enumerated entities (such as FDI enterprises, public-interest entities, credit institutions, insurers, and state-owned enterprises) under the **Law on Independent Audit `67/2011/QH12`** and Decree `17/2012/NĐ-CP`.
   - **Circular `80/2021/TT-BTC` Art. 86 Rollover (`vn/tt/2021/80-tt-btc#dieu_86`):** When a tax or accounting deadline falls on a Saturday, Sunday, or Vietnam public holiday (Tet, Hung Kings' Day, Apr 30–May 1, Sep 2, plus compensatory days off under Labor Code `45/2019/QH14` Art. 111(3)), roll **forward** to the next working day and report BOTH `nominal_date` and `effective_due_date` (e.g., `2026-04-30` -> `2026-05-04`).
3. **Apply the BHXH `58/2014` -> `41/2024/QH15` Art. 34(4) transition (`2025-07-01`):**
   - **Before `2025-07-01`:** Monthly BHXH/BHYT/BHTN statutory deadline was the **last day of the same month** (`vn/luat/2014/58-2014-qh13`; operationally settled by the last working day of that month for bank clearing).
   - **On/after `2025-07-01`:** Under **Art. 34(4) Law `41/2024/QH15`** (`vn/luat/2024/41-2024-qh15#dieu_34`), the **statutory** monthly BHXH/BHYT/BHTN due date is the **last day of the following month**. Calendar reminders may additionally highlight the **last working day** of that following month (rolling backward within the month on weekends/holidays) strictly as an operational bank-settlement buffer — NOT as a statutory shortening of the Art. 34(4) deadline.
4. **Track major `2025`–`2026` statutory cutovers:**
   - `2025-06-01`: Decree `70/2025/NĐ-CP` (amending Decree `123/2020/NĐ-CP` e-invoices).
   - `2025-07-01`: VAT Law `48/2024/QH15` (`5,000,000 VND` cashless threshold, Decree `181/2025/NĐ-CP`), Decree `168/2025/NĐ-CP` (`#545` replacing `01/2021/NĐ-CP`), BHXH Law `41/2024/QH15`, Law `76/2025/QH15` (Beneficial Ownership).
   - `2026-07-01`: Tax Administration Law `108/2025/QH15` (replacing `38/2019/QH14`), **Decree `252/2026/NĐ-CP`** (issued `2026-06-30`; Art. 74(3)(a)–(b), (d) replacing `126/2020/NĐ-CP`, `91/2022/NĐ-CP` & `117/2025/NĐ-CP`; Art. 24(2) quarterly provisional CIT last-day-of-month `30/04`/`31/07`/`31/10`/`31/01` + Art. 24(3)(a) `80%` floor; Ch. III Arts. 43–46 & Art. 44(2)(b) platform withholding), **E-Commerce Law `122/2025/QH15`** & **Decree `248/2026/NĐ-CP`** (repealing `52/2013/NĐ-CP` & `85/2021/NĐ-CP`, with **Art. 53** transition allowing pre-`2026-07-01` confirmed platforms to operate through **`2027-06-30`** while filing dossier amendments), and Decree `254/2026/NĐ-CP` (e-invoice regime superseding `123/2020/NĐ-CP` & `70/2025/NĐ-CP`).
5. **Enforce Gate 4 fail-closed live enrichment & RFC 5545 `.ics` compliance:**
   - Only ingest live `check_obligations` entries where `status === "human_approved"` and `source_version_ids` is non-empty; log `due_date: null` rules in `warnings` rather than fabricating dates.
   - Tag discovery alerts from `get_recent_changes` with `preliminary: true` as `[PRELIMINARY]` / `STATUS:TENTATIVE`.
   - **NEVER pass `tenant_org_id`** in client requests (server-bound via `$DOS_API_KEY`).
   - Every exported `.ics` file MUST use strict **`CRLF` (`\r\n`)**, **75-octet UTF-8 code-point line folding** (never splitting Vietnamese diacritics), RFC 5545 `TEXT` escaping (`\\`, `\;`, `\,`, `\n`), `VTIMEZONE` (`Asia/Ho_Chi_Minh`, `+0700` `ICT`), deterministic `UID` (`<slug>@luat.app`), `VALUE=DATE` all-day `DTSTART`/`DTEND`, `VALARM` reminders, and bilingual EN/VI disclaimers.

## Statutory Calendar Planning & `.ics` Workflow

### 1. Query Human-Approved Enterprise Obligations — `check_obligations` (Paid Tier)

For each target compliance month (`period_ym`: `"YYYY-MM"`), call `check_obligations(entity_profile, period_ym)` (note: `check_obligations` has `additionalProperties: false` and accepts only `entity_profile` and `period_ym` — filter returned `obligations[].domain` client-side for `tax`, `e-invoices`, `accounting`, `labor`, `social_insurance`):

- Validate `entity_type` (`sme`, `llc`, `jsc`, `fdi`, `hkd`, `individual`, `other`) and `tax_method` (`deduction`, `direct`, or `presumptive` only for `hkd` prior to `2026-01-01`).
- Accept only `status === "human_approved"` rules with immutable Gold `source_version_ids`.

### 2. Surface Upcoming Regulatory Cutovers & Verify Effectiveness — `get_recent_changes`, `check_effectiveness`, `verify_citation`, `assess_regulatory_impact`

1. Call `get_recent_changes(since_date, domains: ["tax", "e-invoices", "labor", "social_insurance", "enterprise"])` (looking back to `${year - 1}-01-01` so statutes promulgated in the prior year but effective in `year`, such as Law `108/2025/QH15`, are captured; mark `preliminary: true` items as tentative).
2. Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and `verify_citation` to confirm operative statutory basis (`38/2019/QH14` vs `108/2025/QH15`, `126/2020/NĐ-CP` / `91/2022/NĐ-CP` / `117/2025/NĐ-CP` vs `252/2026/NĐ-CP`, `52/2013/NĐ-CP` / `85/2021/NĐ-CP` vs `122/2025/QH15` & `248/2026/NĐ-CP`, `58/2014/QH13` vs `41/2024/QH15`, `123/2020/NĐ-CP` vs `254/2026/NĐ-CP`).
3. Call `assess_regulatory_impact` across major transition dates when stakeholders need obligation delta memos, and optionally register ongoing Legal Watch alerts via `subscribe_changes` (public `https://` `webhook_url`, HMAC-SHA256 verified).

### 3. Generate RFC 5545 `.ics` Feeds & Webhook Digests

Use the zero-dependency reference generator `examples/vn-statutory-deadline-calendar/src/cli.mjs` (or the Docs Portal `#statutory-deadline-explorer` for 100% browser-side previews):

- `node examples/vn-statutory-deadline-calendar/src/cli.mjs generate --year 2026 --cadence quarterly --format ics --offline --output vn-deadlines-2026.ics`
- `node examples/vn-statutory-deadline-calendar/src/cli.mjs serve --offline --host 127.0.0.1 --port 8789`
- `node examples/vn-statutory-deadline-calendar/src/cli.mjs remind --year 2026 --cadence quarterly --from 2026-04-25 --window-days 14 --webhook-format slack --dry-run --offline`
- **Note on starter scope (`>= 2026-07-01` quarterly provisional CIT):** Older offline builds of that starter CLI may still emit day `30` under Decrees `126/2020/NĐ-CP` / `91/2022/NĐ-CP` for post-cutover quarters. Whenever generating schedules containing quarterly provisional CIT events due on or after `2026-07-01`, verify and override those CIT events to the **last day of the 1st month of the following quarter** under **Decree `252/2026/NĐ-CP` Art. 24(2)** (`vn/nd/2026/252-nd-cp/art-24/cl-2` — e.g., Q2 2026 `2026-07-31`; Q3 2026 nominal `2026-10-31` rolled forward under Circular `80/2021/TT-BTC` Art. 86 to `2026-11-02`; Q4 2026 nominal `2027-01-31` rolled forward to `2027-02-01`) and confirm via live `check_obligations` / `check_effectiveness`.

## Output Discipline

Structure every Vietnam statutory calendar brief with:

1. **Profile & Period Scope:** `year` (`2025`–`2027`), `entity_type`, `filing_cadence` (`monthly`/`quarterly`), `tax_method`, `fiscal_year_end_month`, and timezone (`Asia/Ho_Chi_Minh`).
2. **Chronological Deadline Table:** `nominal_date`, `effective_due_date`, Circular `80/2021/TT-BTC` Art. 86 rollover badge (`rollover_days`, `skipped_days`), BHXH Art. 34(4) rule indicator, and Canonical URI `legal_basis`.
3. **Major Regulatory Cutovers:** explicit callouts for `2025-07-01` and `2026-07-01` transitions plus any `preliminary: true` alerts.
4. **RFC 5545 `.ics` Export & Provenance:** confirmed `CRLF` + 75-octet UTF-8 folding, Gold `source_version_ids` (when live-enriched), official portal links (`https://thuedientu.gdt.gov.vn/`, `https://dichvucong.baohiemxahoi.gov.vn/`, `https://dichvucong.gov.vn/`), and the bilingual disclaimer above.
