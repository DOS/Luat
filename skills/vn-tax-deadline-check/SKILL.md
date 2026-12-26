---
name: vn-tax-deadline-check
description: Perform point-in-time Vietnamese tax, VAT, e-invoice, and filing deadline checks using DOS Legal Core MCP tools (`search_laws`, `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws`, `check_effectiveness`, `verify_citation`, `get_wiki_topic`, `get_recent_changes`, `check_obligations`, `subscribe_changes`) with strict `as_of_date`, `human_approved` rule gating, and Legal Watch alerts. Use for VAT transitions, e-invoice rules, tax thresholds, or monthly/quarterly filing schedules.
---

# Vietnamese Tax, E-Invoice & Point-in-Time Deadline Check (`api.dos.ai/mcp/law`)

Research Vietnamese tax, VAT (GTGT), CIT (TNDN), PIT (TNCN), and e-invoice regulations across transition dates and query deterministic compliance deadlines via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.56.0` with `DOS_API_KEY`).

> **Disclaimer / Tuyên bố miễn trừ trách nhiệm:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Execution Safety & Temporal Rules

1. **Always pin `as_of_date` (`YYYY-MM-DD`) and `period_ym` (`YYYY-MM`):** Vietnamese tax and e-invoice rules shift sharply across effective dates (for example, `2025-12-31` vs `2026-01-01` vs `2026-07-01`). Never answer without anchoring the exact tax period or transaction date.
2. **Knowledge vs Execution split:**
   - `get_wiki_topic` and `get_recent_changes` are **discovery-only (`knowledge`)** tools. Never compute statutory tax rates, revenue thresholds, penalty amounts, or due dates from Legal Wiki prose or `preliminary: true` change alerts.
   - Deterministic filing deadlines and thresholds MUST come from `check_obligations` rules marked `status: "human_approved"` backed by Gold `source_version_ids`.
3. **Fail closed on missing rules or errors:** If `check_obligations` returns zero applicable `human_approved` rules, if `evidence_pack.confidence === "insufficient_evidence"`, or if the API returns `402 Payment Required` / `EXECUTION_GATE_BLOCKED`, stop automated calculation and escalate to a licensed tax advisor / chief accountant with retrieved `official_url` links.

## Point-in-Time Tax & Deadline Workflow

### 1. Topic Discovery & Recent Regulatory Changes — `get_wiki_topic` & `get_recent_changes`

- `get_wiki_topic(slug_or_query, include_stale)`: orient on a tax topic (e.g., `"hoa-don-dien-tu-may-tinh-tien"`, `"thue-gia-tri-gia-tang"`). If `verification_status === "stale"`, surface `staleness_reason` and verify primary provisions before relying on it.
- `get_recent_changes(since_date, domains: ["tax", "e-invoices", "accounting"], impact_level)`: track newly published, amended, repealed, or `"upcoming_effective"` tax rules. Flag items with `preliminary: true` until confirmed via `check_effectiveness`.

### 2. Bitemporal Tax Law & Consolidated Text — `search_laws`, `get_law_as_of`, `get_article`

- `search_laws`: filter by `domains: ["tax", "e-invoices", "accounting"]`, `as_of_date`, `min_tier: "silver"` (or `"gold"`), `doc_type` (e.g., `"luat"`, `"nd"`, `"tt"`, `"vbhn"`), `issuer` (e.g., `"Quốc hội"`, `"Chính phủ"`, `"Bộ Tài chính"`), `year`, `status`, and `search_in`.
- `get_law_as_of(doc_uri, as_of_date, locale)`: reconstruct the consolidated view of a core tax instrument (e.g., `vn/nd/2020/123-nd-cp`) as it applied on `as_of_date`. Always display `consolidation_type` (`"synthesized" | "official_consolidated"`) and `official_source_disclaimer`.
- `get_article(node_uri, as_of_date)`: inspect exact rate, exemption, invoice-timing, or threshold wording and active amendments.

### 3. Trace Transition Diffs & Guiding Circulars — `compare_versions` & `get_related_laws`

- `compare_versions(node_uri, date_a, date_b)`: produce a structured clause-level diff (`equal`, `insert`, `delete`, `replace` with `version_a_id` / `version_b_id`) when comparing two tax years or effective-date cutovers.
- `get_related_laws(doc_uri, relation_types: ["amends", "replaces", "repeals", "partially_repeals", "guides", "implements", "exception_to", "suspends"], depth: 2)`: uncover guiding Ministry of Finance circulars, amending decrees, tax-reduction extensions, or statutory exceptions.

### 4. Deterministic Tax Deadlines & Thresholds — `check_obligations` (Paid Tier)

Query human-approved Compliance Rules for the target tax period (`YYYY-MM`):

- **Required:**
  - `entity_profile`:
    - `entity_type` (required): `"sme" | "hkd" | "llc" | "jsc" | "fdi" | "individual" | "other"`
    - `tax_method` (optional): `"deduction" | "direct" | "presumptive"`
    - `annual_revenue_vnd` (optional number `>= 0`)
    - `industry_code`, `employee_count`, `region_code` (optional strings/integers)
  - `period_ym` (required): `"YYYY-MM"` (regex `^[0-9]{4}-(0[1-9]|1[0-2])$`, e.g., `"2026-07"`)
- **Output:** `{ period_ym, obligations[], warnings[] }` where each rule includes `rule_id`, `rule_code`, `domain`, `title`, `due_date`, `status: "human_approved"`, Gold `source_version_ids`, and `details_jsonb`.
- **Rule:** Report `rule_code`, `due_date`, `source_version_ids`, and every `warning`. Never extrapolate deadlines for unqueried periods.

### 5. Verify Citations & Optional Legal Watch Subscription — `check_effectiveness`, `verify_citation`, `subscribe_changes`

- Run `check_effectiveness` and `verify_citation` before certifying any cited tax rule, invoice requirement, or transition date.
- Optionally register regulatory change alerts via `subscribe_changes(domains: ["tax", "e-invoices"], doc_uris, webhook_url)` (Paid Tier, non-viewer role). Never supply `tenant_org_id` (server-bound), enforce public `https://` `webhook_url`, store `signing_secret_once` securely once, and verify incoming webhooks with HMAC-SHA256 (`X-DOS-Legal-Signature`).

## Output Discipline

- Always state `as_of_date` / `period_ym`, `doc_number`, `node_uri`, immutable `version_id` (or `source_version_ids` + `rule_code` from `check_obligations`), `consolidation_type` when `get_law_as_of` was called, `valid_range`, and `official_url`.
- Flag `quality_tier: "silver"`, `preliminary: true`, stale Wiki items, and all `warnings` prominently.
