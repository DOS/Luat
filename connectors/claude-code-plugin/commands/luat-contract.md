---
description: "Review a Vietnamese contract or clause set using the 7-domain Corporate Legal Playbook redline checklist backed by fail-closed MCP statutory verification and VBHN primary-source checks."
argument-hint: "<contract file path or pasted clauses> [--signing-date YYYY-MM-DD] [--as-of YYYY-MM-DD]"
---

# Vietnamese Contract Review & Corporate Legal Playbook Redline (`/dos-law:luat-contract`)

Review the contract file or clauses in `$ARGUMENTS` using the **7-domain Corporate Legal Playbook** redline checklist (`examples/word-addin/playbooks/vn-corporate-tech-game.json`) combined with fail-closed statutory verification via `https://api.dos.ai/mcp/law` (`dos-law`, 22 MCP tools).

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Non-Negotiable Contract Review & Grounding Invariants

1. **Dual `as_of_date` Pinning (`YYYY-MM-DD`):**
   - Pin `--as-of YYYY-MM-DD` (current review/enforcement date; defaults to today `Asia/Ho_Chi_Minh`, UTC+7) AND `--signing-date YYYY-MM-DD` when evaluating an executed or legacy contract.
   - Flag any statutory citation that was valid at signing but amended/repealed by the review `as_of_date` using `compare_versions` and `get_related_laws`.
2. **Canonical ELI/AKN URI Standard (`8..256` chars, lowercase ASCII):**
   - Format: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]`.
   - Every verified statutory finding MUST output `doc_number`, Điều/Khoản/Điểm, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_status` + `valid_range`, and `official_url`.
3. **VBHN Primary-Source Verification:**
   - *Văn bản hợp nhất* (`VBHN`, `doc_type: "vbhn"`, or `get_law_as_of` `consolidation_type: "official_consolidated"` / `"synthesized"`) is a consolidated reference only — **not** an independent primary source of law. Always surface `consolidation_type` and `official_source_disclaimer`, and verify the underlying primary statutes via `get_related_laws`, `check_effectiveness`, and `verify_citation`.
4. **Strict Fail-Closed Gate:**
   - Playbook `statutory_refs` are starting points only — **never** emit a statutory redline without calling `check_effectiveness` AND `verify_citation`.
   - If `evidence_pack.confidence === "insufficient_evidence"`, `citation_exists === false`, or `verdict` is `"not_found"`, `"contradicted"`, or `"expired"`, fail closed: flag the clause as unsupported/outdated/conflicting and abstain from inventing fallback citations.
   - Never pass `tenant_org_id` as a tool parameter, never combine `province` with `scope: "central"`, and never log/print real `dos_sk_...` keys.

## Step 1 — Corporate Legal Playbook Redline Checklist (7 Risk Domains)

Screen the contract against all 7 corporate risk domains aligned with `examples/word-addin/playbooks/vn-corporate-tech-game.json` (the inline checklist below is self-contained when this plugin runs outside a `DOS/Luat` checkout):

1. **NDA / Confidentiality (`nda`):**
   - Check return or secure destruction within 15 days + written certification upon termination; separate general confidentiality survival (2–5 years) from statutory trade-secret protection; verify 4 standard exclusions (public domain, prior knowledge, independent development, lawful third-party receipt) & compelled legal disclosure carve-out (verify Civil Code `91/2015/QH13` Điều 387).
2. **SaaS / Cloud (`saas`):**
   - Flag unlimited liability or uncapped indirect/consequential damages (verify Commercial Law `36/2005/QH11` Điều 302); unilateral pricing/terms modification without prior notice & termination right (verify Civil Code `91/2015/QH13` Điều 421, Điều 513); silent auto-renewal; missing post-termination data export window & SLA remedies.
3. **Cross-Border Licensing & Game Publishing (`cross_border_licensing`):**
   - Verify Vietnam G1/G2/G3/G4 licensing, local publisher sponsorship, and content approval obligations (verify Decree `147/2024/NĐ-CP`), territory restrictions, and sublicensing controls.
4. **Foreign Contractor Withholding Tax (`fct_tax`):**
   - Flag `net-of-tax` / gross-up shifts (verify Circular `103/2014/TT-BTC`), require clear itemization of software license vs technical service fees, withholding tax receipts, and Double Taxation Agreement (DTA) relief documentation.
5. **Personal Data Protection (`pdpa`):**
   - Check cross-border Transfer Impact Assessment (TIA / DPIA), data-subject consent, and 72-hour breach notification safeguards under Vietnam's Personal Data Protection Law (`91/2025/QH15`) and Decree `356/2025/NĐ-CP` (effective `2026-01-01`, superseding legacy Decree `13/2023/NĐ-CP`). When the review `as_of_date >= 2026-01-01`, flag any contract still citing Decree `13/2023/NĐ-CP` as outdated; for earlier dates (`as_of_date < 2026-01-01`), treat Decree `13/2023/NĐ-CP` as the regime then in force and note the upcoming `2026-01-01` replacement.
6. **IP Ownership (`ip_ownership`):**
   - Check moral rights non-transferability under Vietnam IP Law (`50/2005/QH11`, amended `07/2022/QH15`), explicit separation of Background IP vs Foreground IP, and work-for-hire/assignment scope.
7. **Governing Law & Arbitration (`governing_law_arbitration`):**
   - Evaluate foreign court judgment enforceability risks in Vietnam vs VIAC/SIAC arbitration (verify Commercial Arbitration Law `54/2010/QH12`), foreign-element choice of law (`91/2015/QH13`), and the **8% commercial penalty cap** (verify Commercial Law `36/2005/QH11` Điều 301).

## Step 2 — Statutory Grounding, Precedents, Templates & Counterparty Risk

1. **Locate & Read Primary Text:** Call `search_laws(query, as_of_date, min_tier?)`, `get_article(node_uri, as_of_date?)`, and `get_law_as_of(doc_uri, as_of_date)` (preserving `consolidation_type` and `official_source_disclaimer`).
2. **Trace Amendments & Diffs:** Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)`, `compare_versions(node_uri, date_a, date_b)`, and `get_related_laws(doc_uri, relation_types?, depth?)` (`amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `implements`, `exception_to`, `suspends`).
3. **Verify Every Citation (`verify_citation`):** Require `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` AND `evidence_pack.confidence !== "insufficient_evidence"`.
4. **Optional Enrichments (When Relevant):**
   - **Supreme Court Precedents:** `search_precedents` / `get_precedent(slug)` (`https://anle.toaan.gov.vn/` `source_url`) for dispute-resolution or contract-interpretation guidance.
   - **Curated Contract Templates:** `search_templates` / `get_template(id, as_of_date?)` (`curated:<slug>` + `docx_download_path`, or `proc:`/`app:` official forms) when proposing compliant replacement clauses.
   - **Counterparty Risk (Paid — When Counterparty MST Is Provided):** `check_business_risk(tax_code)` or `check_invoice_vendor_risk(tax_code, invoice_date, ...)` with `official_deep_links` and `coverage_disclaimers`.

## Bilingual Redline Output Format (EN / VI)

For each material clause or playbook flag, present:
1. **Clause & Playbook Domain / Điều khoản & Nhóm rủi ro:** Domain (`nda`, `saas`, `cross_border_licensing`, `fct_tax`, `pdpa`, `ip_ownership`, `governing_law_arbitration`) + Risk Level (`High` / `Medium` / `Low` / `Insufficient Evidence`).
2. **Verified Governing Law / Căn cứ pháp lý đã kiểm chứng:** `doc_number`, Điều/Khoản/Điểm, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_status` + `valid_range`, `verify_citation` `verdict`, and `official_url`.
3. **VBHN & Caveats / Lưu ý VBHN & Cảnh báo:** `consolidation_type` + `official_source_disclaimer` (if applicable), `quality_tier` (`silver`), and `warnings`.
4. **Bilingual Redline Suggestion / Đề xuất sửa đổi (Redline):** Grounded EN/VI replacement language — or explicit abstention (`Không đủ căn cứ xác thực` / `insufficient_evidence`).
5. **Mandatory Disclaimer:** Include the EN/VI non-professional-advice disclaimer above.
