---
name: vn-contract-review
description: Review Vietnamese contracts and verify every governing statutory or regulatory citation via DOS Legal Core MCP tools (`search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `verify_citation`) with strict fail-closed `insufficient_evidence` and Canonical URI guardrails. Use when reviewing B2B commercial contracts, service agreements, employment contracts, leases, NDAs, or data-privacy clauses governed by Vietnamese law.
---

# Vietnamese Contract Review & Statutory Grounding (`api.dos.ai/mcp/law`)

Review Vietnamese contract clauses and verify every referenced statute, decree, circular, or statutory cap using the DOS Legal Core MCP server (`https://api.dos.ai/mcp/law`, or local stdio bridge `dos-law-check mcp-proxy` from `@dos.ai/law@0.53.0` with `DOS_API_KEY`).

## Fail-Closed Contract Review Invariants

1. **Zero unverified citations:** Never rely on memorized Vietnamese code, decree, or article numbers (e.g., Civil Code, Commercial Law, Enterprise Law, Labor Code, or personal data protection rules) without verifying them via MCP tool outputs.
2. **Pin dual `as_of_date` (`YYYY-MM-DD`) when needed:**
   - Check validity on the **execution/signing date** (or amendment date) to evaluate contract formation legality.
   - Check validity on the **current review / enforcement date** to flag provisions superseded or amended since signing.
3. **Strict `insufficient_evidence` & fail-closed gate:**
   - If `search_laws` or `get_article` returns `evidence_pack.confidence === "insufficient_evidence"` or an empty `evidence[]` array, **halt and report** that verified legal grounds were not found — never fill gaps by guessing or paraphrasing unretrieved articles.
   - If `verify_citation` returns `verdict === "not_found"`, `"contradicted"`, or `"expired"`, or `citation_exists === false`, flag the contract clause as **unsupported / high risk** and cite only verified replacing provisions if found.
4. **Canonical URI + immutable `version_id`:** Every statutory finding MUST carry a Canonical ELI/AKN URI (`vn/{doc_type}/{year}/{normalized_number}[/part-...][/ch-...][/sec-...][/art-...][/cl-...][/pt-...][/app-...]`, `8..256` chars), `version_id` (`uuidv7`), `valid_range`, and `official_url`.

## Contract Review Workflow

### 1. Map Contract Clauses to Statutory Grounds — `search_laws`

Extract each substantive obligation, limitation of liability, liquidated damages / penalty cap, termination notice, governing law, dispute resolution, or personal-data/confidentiality clause and locate governing provisions:

- **Required:** `query` (`1..1000` chars)
- **Recommended parameters:**
  - `as_of_date` (`YYYY-MM-DD`): contract signing or review date
  - `min_tier`: `"silver"` or `"gold"`
  - `domains`: e.g., `["contracts", "commerce", "enterprise", "labor", "data_privacy"]`
  - `doc_type`: e.g., `"bl"` / `"luat"` / `"nd"` / `"tt"` (or Vietnamese `snake_case` aliases)
  - `status`: `"effective"` (or omit to inspect amended/expired citations referenced in old templates)
  - `scope`: `"central"` for national codes/laws; `"provincial"` + `province` for local rules (never combine `province` with `scope: "central"`)

### 2. Inspect Exact Verbatim Clauses — `get_article` & `get_law_as_of`

Read the verbatim text before evaluating whether a contract clause complies or conflicts:

- Call `get_article(node_uri, as_of_date)` for exact `breadcrumbs`, verbatim `excerpt`, and active amendments.
- Call `get_law_as_of(doc_uri, as_of_date, locale)` when reviewing an entire governing statute at signing vs today; always surface `consolidation_type` (`"synthesized" | "official_consolidated"`) and `official_source_disclaimer`.

### 3. Check Point-in-Time Validity & Legislative Changes — `check_effectiveness`, `compare_versions`, `get_related_laws`

- Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` on every statute/article cited in the contract draft to verify it was `"effective"` (not `"expired"`, `"amended"`, or `"not_yet_effective"`).
- When a template cites an older provision or spans an effective-date boundary, run `compare_versions(node_uri, date_a, date_b)` to show exact clause-level `diff_hunks`.
- Run `get_related_laws(doc_uri, relation_types: ["amends", "replaces", "repeals", "partially_repeals", "guides", "implements", "exception_to", "suspends"], depth: 2)` to catch mandatory guiding decrees or statutory exceptions.

### 4. Verify Every Contract Citation & Legal Conclusion — `verify_citation`

Before emitting any redline or compliance finding, call `verify_citation`:

- **Required:** `claim_text` (`1..4000` chars), `cited_doc_number` (`1..128` chars)
- **Optional:** `cited_article`, `as_of_date` (`YYYY-MM-DD`)

| Verdict / Evidence Condition | Mandatory Review Action |
|---|---|
| `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` | Valid legal basis; include `node_uri`, `version_id`, `valid_range`, and `official_url` in redline notes. |
| `verdict === "partially_supported"` | Restrict redline strictly to what `evidence_pack.evidence` proves; explicitly note unverified scope. |
| `verdict === "expired"` or `effectiveness_status === "expired"` | Flag **Outdated Template Citation**; identify superseding rule via `get_related_laws` before recommending replacement wording. |
| `verdict === "contradicted"` | Mark contract clause as **Non-Compliant / Conflicting** against the verified text and propose compliant revision grounded in `evidence_pack.evidence`. |
| `verdict === "not_found"` or `citation_exists === false` or `evidence_pack.confidence === "insufficient_evidence"` | **Fail closed:** report `"Không đủ căn cứ xác thực"` / insufficient evidence; do not invent fallback citations. |
| `quality_tier === "silver"` or non-empty `warnings` | Flag silver-tier caveat and instruct legal counsel to cross-check `official_url`. |

## Mandatory Output Format per Reviewed Clause

For each material clause reviewed, present:
1. **Contract Clause & Risk Level** (`High` / `Medium` / `Low` / `Insufficient Evidence`)
2. **Verified Governing Law:** `doc_number`, Điều / Khoản / Điểm, `node_uri`, and immutable `version_id`
3. **Temporal Status & Verdict:** `effectiveness_status` + `valid_range` at `as_of_date`, plus `verify_citation` `verdict`
4. **Official Source & Caveats:** `official_url` and any `silver`-tier or `warnings` notices
5. **Recommended Action:** grounded redline suggestion or explicit abstention when `insufficient_evidence`

## Corporate Legal Playbook Workflow (Tech / Game / Fintech)

For rapid commercial pre-screening before statutory verification, apply the declarative Corporate Legal Playbook preset in `examples/word-addin/playbooks/vn-corporate-tech-game.json` (schema: `examples/word-addin/playbooks/playbook.schema.json`, offline Word Task Pane **Playbook Redline** tab):

1. **Screen 7 Corporate Risk Domains Offline:**
   - **NDA / Confidentiality (`nda`)**: return/destruction obligations, bounded survival term vs trade secrets, standard exclusions & compelled legal disclosure carve-out.
   - **SaaS / Cloud (`saas`)**: liability caps vs unlimited/consequential damages, unilateral pricing/terms changes, auto-renewal, post-termination data export & SLA remedies.
   - **Cross-border Licensing & Game Publishing (`cross_border_licensing`)**: Vietnam G1/G2/G3/G4 licensing & content approval (Decree `147/2024/NĐ-CP`), territory & sublicensing controls.
   - **Foreign Contractor Withholding Tax (`fct_tax`)**: `net-of-tax` / gross-up shifts (Circular `103/2014/TT-BTC`), software vs service fee itemization, withholding tax receipts & DTA relief.
   - **Personal Data Protection (`pdpa`)**: outbound Transfer Impact Assessment (TIA / DPIA) and 72-hour breach notification safeguards under Vietnam's Personal Data Protection Law (`91/2025/QH15`) & Decree `356/2025/NĐ-CP` (effective 2026-01-01, superseding legacy Decree `13/2023/NĐ-CP`).
   - **IP Ownership (`ip_ownership`)**: moral rights non-transferability under Vietnam IP Law (`50/2005/QH11`, amended `07/2022/QH15`), Background IP vs Foreground IP separation.
   - **Governing Law & Arbitration (`governing_law_arbitration`)**: foreign court enforceability vs VIAC/SIAC arbitration (`54/2010/QH12`), foreign-element choice of law (`91/2015/QH13`), and the 8% commercial penalty cap (Article 301, Commercial Law `36/2005/QH11`).
2. **Mandatory Statutory Verification Gate:** Playbook `statutory_refs` are starting points only — ALWAYS verify every cited statute and its current effectiveness on the signing/review `as_of_date` via `search_laws`, `get_article`, `check_effectiveness`, and `verify_citation` before finalizing any redline.

## Non-Legal-Advice Disclaimer

- **EN:** Not legal advice, not tax advice, and not professional advice. Contract review outputs, playbook flags, and redline suggestions are automated informational references only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before executing contracts.
- **VI:** Lưu ý: Thông tin chỉ mang tính tham khảo tự động, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham vấn luật sư hoặc chuyên gia thuế trước khi ký kết hợp đồng.
