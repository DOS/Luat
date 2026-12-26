# DOS Law Claude Code Plugin (`dos-law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Official **Claude Code plugin** (`Apache-2.0`) for **Vietnamese bitemporal legal intelligence, HS/FTA Tariffs, Administrative Procedures (TTHC), Contract Review, Business Risk & 4 Vietnam Enterprise Verticals (Real Estate, FinTech/AML, Healthcare/Cosmetics, E-Commerce Platform Tax)** powered by **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, **22 structured tools** — `17 Free / 5 Paid`, `21 Read-Only / 1 Write`, paired with **20 Agent Skills**) and REST API v1 (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice — always consult a licensed medical, pharmacist, or regulatory professional for healthcare, cosmetic, supplement, medical device, or pharmacy compliance.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế — luôn tham vấn bác sĩ, dược sĩ hoặc chuyên gia pháp chế y tế đối với lĩnh vực y tế, mỹ phẩm, thực phẩm bảo vệ sức khỏe, trang thiết bị y tế và dược.

Includes:
- Pre-configured **Streamable HTTP MCP server** (`.mcp.json`) targeting `https://api.dos.ai/mcp/law` using `${DOS_API_KEY}`
- **11 fail-closed bilingual legal slash commands:**
  - `/dos-law:luat-search` — Bitemporal legal search with `as_of_date`, Canonical ELI/AKN URIs, and pre-output verification
  - `/dos-law:luat-verify` — Strict anti-hallucination citation verification (`check_effectiveness` + `verify_citation`)
  - `/dos-law:luat-audit` — Audit documents, PR diffs, and compliance configs for citation validity, Knowledge-vs-Execution boundaries, and secret/endpoint hygiene
  - `/dos-law:luat-check` — 1-command bilingual Vietnamese legal & compliance check (citations, VBHN primary-source check, obligations, precedents, templates, business/invoice risk, and regulatory impact)
  - `/dos-law:luat-hs` — Vietnam 2/4/6/8-digit HS nomenclature & 21-regime FTA tariff lookup with `co_form` reminders, Decree provenance, and optional VND landed-cost calculation
  - `/dos-law:luat-thutuc` — Vietnam DVCQG (`https://dichvucong.gov.vn/`) Administrative Procedures (TTHC) dossier checklist, fees, steps, official forms, and fail-closed point-in-time legal-basis drift alerts
  - `/dos-law:luat-contract` — Bilingual Vietnamese contract review & redline checklist combining the 7-domain Corporate Legal Playbook (`examples/word-addin/playbooks/vn-corporate-tech-game.json`) with fail-closed statutory & VBHN primary-source verification
  - `/dos-law:luat-bds` — Vietnam Real Estate, Land Law (`31/2024/QH15`), Housing Law (`27/2023/QH15`), and Real Estate Business Law (`29/2023/QH15`) audit (`2024-08-01` triple-law cutover, 5%/30%/70%/50%/95% off-plan caps, Art. 48 non-cash bank payments)
  - `/dos-law:luat-fintech` — Vietnam FinTech, Cashless Payments (`52/2024/NĐ-CP` replacing `101/2012/NĐ-CP`), AML (`14/2022/QH15` & `11/2023/QĐ-TTg` `400M VND` LVR/STR), SBV biometric (`2345/QĐ-NHNN` `10M/tx`, `20M/day`), EFT reporting (`27/2025/TT-NHNN` `500M VND` domestic / `USD 1,000` cross-border), and PDPA (`13/2023/NĐ-CP` -> `91/2025/QH15`)
  - `/dos-law:luat-yte` — Vietnam Healthcare, Cosmetics (`06/2011/TT-BYT`), Health Supplements & Food (`15/2018/NĐ-CP` + Art. 27 mandatory disclaimer), Medical Devices Class A–D (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), Pharmacy (`44/2024/QH15`), and Advertising (`16/2012/QH13`) prohibited curative claims
  - `/dos-law:luat-tmdt` — Vietnam E-Commerce Platform & Household Seller Tax (`< 2026-07-01`: `117/2025/NĐ-CP` eff. `2025-07-01` & `52/2013`/`85/2021`; `>= 2026-07-01`: `252/2026/NĐ-CP` Ch. III Arts. 43–46 & Art. 44(2)(b) highest-rate fallback, Art. 24(2) CIT last-day-of-month, `122/2025/QH15` & `248/2026/NĐ-CP` + Art. 53 transition to `2027-06-30`; `corporate` exclusion, Consumer Protection `19/2023/QH15`, `70/2025`/`254/2026` e-invoices)

---

## 1-Minute Setup

### 1. Export Your Unified DOS API Key

Obtain a unified `dos_sk_...` key at [`https://app.dos.ai`](https://app.dos.ai) (see [`https://luat.app/api-mcp`](https://luat.app/api-mcp)):

```bash
export DOS_API_KEY="dos_sk_your_key_here"
```

> **Security Hygiene:** Never commit a real `dos_sk_...` key to Git. `.mcp.json` expands `${DOS_API_KEY}` from your environment at runtime.

### 2. Load the Plugin in Claude Code

**Option A — Run directly from a local `DOS/Luat` clone (`--plugin-dir`):**

```bash
git clone https://github.com/DOS/Luat.git
cd Luat
claude --plugin-dir ./connectors/claude-code-plugin
```

**Option B — Validate locally with Claude Code CLI:**

```bash
claude plugin validate ./connectors/claude-code-plugin
```

**Option C — Standalone project MCP config (without the full plugin):**

Copy [`../../mcp/configs/claude-code.json`](../../mcp/configs/claude-code.json) to `.mcp.json`, or register via CLI:

```bash
claude mcp add --transport http dos-law https://api.dos.ai/mcp/law \
  --header "Authorization: Bearer ${DOS_API_KEY}" \
  --header "MCP-Protocol-Version: 2025-03-26"
```

> **Beta Gateway Note:** To test against Beta while Production rollout is progressing, temporarily point `.mcp.json` at `https://beta-api.dos.ai/mcp/law`.

---

## Included Slash Commands (11)

| Command | Purpose | Key Guardrails |
|---|---|---|
| `/dos-law:luat-search` | Bitemporal Vietnamese legal research | Requires `as_of_date`, Canonical URIs (`vn/...`), `version_id`, and `verify_citation` before answering |
| `/dos-law:luat-verify` | Verify a specific document/article claim | Runs `check_effectiveness` + `verify_citation`; fails closed on `not_found`, `expired`, `contradicted`, or `insufficient_evidence` |
| `/dos-law:luat-audit` | Audit Markdown, contracts, or diffs | Checks Canonical URI syntax, citation validity, `check_obligations` `human_approved` split, and zero hardcoded keys |
| `/dos-law:luat-check` | 1-command bilingual legal & compliance check | Pins `as_of_date`, verifies VBHN primary sources, runs `check_effectiveness` + `verify_citation`, and enforces `human_approved` / `tenant_org_id` gates |
| `/dos-law:luat-hs` | Vietnam HS code & 21-regime FTA tariff lookup | Validates 2/4/6/8-digit HS codes, surfaces `co_form` + `MFN` fallback, checks Decree `source_doc_uri` provenance, and never fabricates rates/FX |
| `/dos-law:luat-thutuc` | Vietnam DVCQG Administrative Procedures (TTHC) | Enforces `https://dichvucong.gov.vn/` provenance, validates `code_or_slug`, surfaces fail-closed `has_drift_alert` / `drift_alert` warnings, and checks VBHN primary statutes |
| `/dos-law:luat-contract` | Corporate Legal Playbook contract redline review | Screens 7 risk domains (NDA, SaaS, Licensing/Game, FCT, PDPA, IP, Governing Law/Arbitration), pins signing & review `as_of_date`, and fails closed on unverified citations |
| `/dos-law:luat-bds` | Vietnam Real Estate, Land & Housing audit | Enforces `2024-08-01` triple-law cutover (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`), off-plan caps (`5%`/`30%`/`70%` domestic/`50%` FDI/`95%`), Art. 48 non-cash, `date_a <= date_b`, VBHN separation, and `#545` DVCQG codes |
| `/dos-law:luat-fintech` | Vietnam FinTech, Cashless Payments & AML audit | Enforces `52/2024/NĐ-CP` (replacing `101/2012/NĐ-CP`), AML `14/2022/QH15` (`400M VND` LVR/STR), SBV `2345/QĐ-NHNN` (`10M/tx`, `20M/day`), `27/2025/TT-NHNN` (`500M VND` / `USD 1,000` EFT), PDPA `13/2023` -> `91/2025/QH15`, `date_a <= date_b`, and VBHN separation |
| `/dos-law:luat-yte` | Vietnam Healthcare, Cosmetics, Supplements, Medical Devices & Pharmacy audit | Enforces `06/2011/TT-BYT`, `15/2018/NĐ-CP` + Art. 27 verbatim disclaimer, Class A–D `98/2021/NĐ-CP` & `07/2023/NĐ-CP`, `44/2024/QH15`, `16/2012/QH13` curative-claim checks, `#545` DVCQG codes, VBHN separation, and non-medical disclaimer |
| `/dos-law:luat-tmdt` | Vietnam E-Commerce Platform & Seller Tax audit | Enforces `2026-07-01` cutover (`< 2026-07-01`: `117/2025/NĐ-CP` & `52/2013`/`85/2021`; `>= 2026-07-01`: `252/2026/NĐ-CP` Ch. III Arts. 43–46, Art. 44(2)(b) highest-rate fallback & Art. 24(2) CIT, `122/2025/QH15` & `248/2026/NĐ-CP` + Art. 53 to `2027-06-30`), `corporate` exclusion, `19/2023/QH15`, `70/2025`/`254/2026` e-invoices, `date_a <= date_b`, and VBHN separation |

---

## Canonical Guardrails Across All Verticals

- **Temporal Diff Ordering:** Enforce `date_a <= date_b` on every `compare_versions` and `assess_regulatory_impact` call.
- **VBHN Primary-Source Separation:** Treat *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`) as consolidated reference only; always surface `consolidation_type` + `official_source_disclaimer` and verify primary statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
- **Exact Non-Swapped `#545` DVCQG TTHC Codes (`https://dichvucong.gov.vn/`):** `2.002043` = Enterprise Registration (Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` on `2025-07-01`), `1.001193` = Birth Registration, `1.004602` = International Travel Business Licensing.
- **Zero `tenant_org_id`:** Never pass `tenant_org_id` as a tool argument or REST parameter (`api.dos.ai` derives tenant identity strictly server-side from `${DOS_API_KEY}`).

---

## Exposed MCP Tools (22 Tools Aligned with `mcp/tools.json` — `17 Free / 5 Paid`, `21 Read-Only / 1 Write`)

| # | Tool | Tier / Mode | Purpose |
|---:|---|---|---|
| 1 | `search_laws` | Free (Knowledge) | Hybrid search with `as_of_date`, `scope`/`province`, `doc_type`, `status`, `issuer`, `year`, `search_in` |
| 2 | `get_article` | Free (Knowledge) | Exact article/clause text by `node_uri` with breadcrumbs and active amendments |
| 3 | `get_law_as_of` | Free (Knowledge) | Point-in-time consolidated text (`synthesized` vs `official_consolidated`) |
| 4 | `check_effectiveness` | Free (Knowledge) | Deterministic temporal validity check at `as_of_date` |
| 5 | `compare_versions` | Free (Knowledge) | Structured clause-level diff between `date_a` and `date_b` (`date_a <= date_b`) |
| 6 | `get_related_laws` | Free (Knowledge) | Temporal knowledge graph traversal (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | Free (Knowledge) | Newly published, amended, repealed, or upcoming provisions since `since_date` |
| 8 | `get_wiki_topic` | Free (Knowledge) | Derived Legal Wiki synthesis grounded to `source_version_ids` (discovery only) |
| 9 | `verify_citation` | Free (Knowledge) | Anti-hallucination verifier checking existence, effectiveness, and claim support |
| 10 | `check_obligations` | Paid (Execution) | Deterministic `human_approved` Compliance Rules backed by Gold `source_version_ids` |
| 11 | `subscribe_changes` | Paid (Watch) | Register in-app or HTTPS Legal Watch webhooks (`subscription_scope`, `delivery_mode`; `tenant_org_id` strictly server-bound; SSRF-protected) |
| 12 | `assess_regulatory_impact` | Paid (Impact) | Deterministic before-vs-after regulatory impact assessment correlating legal diffs (`date_a <= date_b`) with `human_approved` compliance obligations (always `human_review_required: true`) |
| 13 | `search_precedents` | Free (Knowledge) | Search official Supreme People's Court Precedents (*Án lệ TANDTC*) by keyword, domain, status (`active`/`superseded`/`revoked`), year, or `doc_uri` |
| 14 | `get_precedent` | Free (Knowledge) | Fetch full Supreme People's Court Precedent detail with official `https://anle.toaan.gov.vn/` `source_url` and linked statutory `legal_bases` |
| 15 | `search_templates` | Free (Knowledge) | Search official Vietnamese Legal Templates & Forms (*Biểu mẫu pháp lý*) by keyword, domain, `source_type`, `status`, and `as_of_date` |
| 16 | `get_template` | Free (Knowledge) | Fetch full Official Legal Template detail by canonical ID (`proc:`/`app:`/`curated:`) with official `*.gov.vn`/`vbpl.vn`/`quochoi.vn` URLs and linked `legal_bases` |
| 17 | `check_business_risk` | Paid (Risk) | Look up Vietnamese taxpayer registration status (MST/HKD) & public risk bulletins (Tax, BHXH, Procurement) with official deep links |
| 18 | `check_invoice_vendor_risk` | Paid (Risk) | Evaluate point-in-time e-invoice vendor legal risk against historical tax notice windows & Gate 4 cashless thresholds |
| 19 | `search_hs_codes` | Free (Knowledge) | Search Vietnam 2/4/6/8-digit HS nomenclature codes with point-in-time MFN and best FTA tariff highlights across 21 regimes |
| 20 | `get_hs_tariff` | Free (Knowledge) | Fetch full Vietnam HS code hierarchy, child subheadings, and point-in-time MFN/FTA/VAT/SCT tariff rates with C/O forms & Decree provenance |
| 21 | `search_procedures` | Free (Knowledge) | Search 7,145 Vietnamese Administrative Procedures (TTHC) from DVCQG by keyword, level, agency, category, or full-process online availability |
| 22 | `get_procedure` | Free (Knowledge) | Fetch full Vietnamese Administrative Procedure (TTHC) dossier checklist, fees, steps, attachments, and point-in-time legal-basis drift alerts |
| 23 | `screen_decree_141` | Free (Knowledge) | Deterministic Decree 141/2026/NĐ-CP tax compliance screener (HKD 1B VND e-invoice & SME CIT exemption) |
| 24 | `screen_decree_441` | Free (Knowledge) | Deterministic Decree 441/2026/NĐ-CP tax compliance screener (high-tech CIT incentives & 5M VND cash exceptions) |
| 25 | `check_vat_2027` | Free (Knowledge) | Deterministic Vietnam VAT 2027 cutover (`8% -> 10%` on `2027-01-01`) & Law 48/2024/QH15 rate checker |
| 26 | `check_pit_bhxh_2026` | Free (Knowledge) | Deterministic Vietnam PIT (Law 109/2025/QH15 & Decree 253/2026/NĐ-CP Art. 50(2) 5M VND short-term threshold) & compulsory BHXH/BHYT/BHTN checker |

---

## Privacy & Security

- **Privacy & Terms:** Managed under DOS Legal Gateway policies at [`https://luat.app/api-mcp`](https://luat.app/api-mcp) and [`https://app.dos.ai`](https://app.dos.ai).
- **Tenant Isolation:** `tenant_org_id` is derived exclusively server-side on `api.dos.ai` from `DOS_API_KEY` and is never passed as a tool parameter.
- **Pair with 20 Agent Skills & AI Rules:** Combine with [`../../skills/`](../../skills/README.md) (`npx skills add DOS/Luat`) or drop-in [`../ai-rules/CLAUDE.md`](../ai-rules/CLAUDE.md).
- **License:** [Apache License 2.0](../../LICENSE).
