---
name: vn-regulatory-impact
description: "Perform deterministic before-vs-after Vietnamese regulatory impact assessments using DOS Legal Core MCP tools (`assess_regulatory_impact`, `compare_versions`, `get_law_as_of`, `check_obligations`, `verify_citation`, `check_effectiveness`) with `#11148` fail-closed `impact_basis` handling, strict separation of `operative_amending_acts` from consolidated `VBHN` (`consolidated_source_doc_*`) reference texts, immutable `version_id` citations, and `human_review_required: true`. Use for amendment gap analyses, compliance transition memos, and obligation delta audits."
---

# Vietnamese Regulatory Impact Assessment (`api.dos.ai/mcp/law`)

Evaluate before-vs-after statutory changes and compliance obligation deltas between two exact ISO dates (`date_a <= date_b`) via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.50.0` with `DOS_API_KEY`).

## Fail-Closed Guardrails (`#11148` Provenance & Impact Basis Discipline)

1. **Always inspect `impact_basis` before reporting severity (NEVER fabricate an unsupported `low` label):**
   - `impact_basis === "mapped_obligations"`: `human_approved` compliance obligation rules are mapped to the target provision and evaluated across `date_a` -> `date_b`. Report `impact_level`, `added_obligations`, `modified_obligations`, `removed_obligations`, and `affected_rule_codes`.
   - `impact_basis === "unmapped_text_change"`: Statutory text changed (`diff_summary.changed === true`), but **zero `human_approved` obligation rules are mapped** to the target node yet. **NEVER fabricate an unsupported `low` or "no operational impact" label** when obligations are unmapped — explicitly state that statutory text changed without mapped compliance rules and escalate for qualified legal/compliance review.
   - `impact_basis === "no_change"`: Neither statutory text nor mapped obligations changed between `date_a` and `date_b`.
2. **NEVER cite a `VBHN` (`consolidated_source_doc_*`) as an operative amending act:**
   - A Vietnamese consolidated text (*Văn bản hợp nhất*, `VBHN`, Canonical URI prefix `vn/vbhn/...`) is an **administrative consolidation reference only** — it has no independent legal force to amend or repeal a statute.
   - Always cite `diff_summary.operative_amending_acts` (`doc_uri`, `doc_number`, `effective_date`, `relation_type`, `affected_node_uris`) **separately** from `diff_summary.consolidated_source_doc_number`, `diff_summary.consolidated_source_doc_uri`, and `diff_summary.consolidated_source_effective_date`.
   - Before presenting any document reference as an amending authority, check `isConsolidatedLegalDocRef(docUri, docNumber)` (TS/Go/PHP/.NET/Java) or `is_consolidated_legal_doc_ref(doc_uri, doc_number)` (Python/Rust). If it returns `true`, label it strictly as a **consolidated reference (`VBHN`)** and NEVER as an operative amending act.
3. **Require immutable `version_id` citations and `human_review_required: true`:**
   - Anchor every impact claim to exact `source_version_ids`, `diff_summary.version_a_id`, and `diff_summary.version_b_id` UUIDs plus Canonical URIs (`node_uri` / `doc_uri`).
   - Preserve and prominently display `human_review_required: true` on every regulatory impact report; never present automated impact output as final legal advice.
4. **Enforce strict input hygiene (`date_a <= date_b`, server-bound tenant isolation):**
   - Both `date_a` and `date_b` MUST be valid `YYYY-MM-DD` calendar dates with `date_a <= date_b`.
   - Supply at least one target (`node_uri` or `doc_uri`) and at least one profile context (`entity_profile`, `entity_profile_id`, or `project_id`).
   - **NEVER** pass `tenant_org_id` in any request payload; tenant scope is bound exclusively server-side from the authenticated credential.

## Regulatory Impact Assessment Workflow

### 1. Run Deterministic Impact Assessment — `assess_regulatory_impact`

Call `assess_regulatory_impact` with the target Canonical URI, comparison window (`date_a`, `date_b`), and enterprise profile:

- **Input:**
  - `node_uri` or `doc_uri` (at least one Canonical ELI/AKN URI, e.g., `"vn/nd/2020/123-nd-cp/art-10/cl-2"`).
  - `date_a` and `date_b` (`YYYY-MM-DD`, `date_a <= date_b`).
  - `entity_profile` (e.g., `{ entity_type: "sme", tax_method: "deduction" }`), `entity_profile_id`, or `project_id`.
  - `domains` (optional domain filter such as `["tax", "e-invoices"]`).
- **Output inspection:**
  - Read `impact_basis` (`"mapped_obligations" | "unmapped_text_change" | "no_change"`) first, then `impact_level` (`"none" | "low" | "medium" | "high" | "critical"`).
  - Separate `diff_summary.operative_amending_acts` (actual amending decrees/laws/circulars) from `diff_summary.consolidated_source_doc_*` (`VBHN` reference metadata).
  - Inspect `added_obligations`, `modified_obligations`, `removed_obligations`, `action_items`, `transition_notes`, `source_version_ids`, `human_review_required`, and `warnings`.

### 2. Inspect Exact Clause-Level Diff & Point-in-Time Text — `compare_versions` & `get_law_as_of`

When `diff_summary.changed === true` or `impact_basis === "unmapped_text_change"`:

- Call `compare_versions(node_uri, date_a, date_b)` to inspect exact added/deleted/replaced hunks and word-level diffs between `version_a_id` and `version_b_id`.
- Call `get_law_as_of(doc_uri, as_of_date: date_b)` to read the full point-in-time consolidated text at `date_b` (and `date_a` if full surrounding article context is needed).

### 3. Cross-Check Active Obligations — `check_obligations`

When `impact_basis === "mapped_obligations"` (or to confirm deadlines in the target compliance period):

- Call `check_obligations(entity_profile, period_ym, domains)` to verify active `human_approved` filing deadlines and rule metadata for the target period.

### 4. Verify Every Cited Provision & Effectiveness Status — `verify_citation` & `check_effectiveness`

Before finalizing any impact memo, board briefing, or compliance checklist:

- Call `check_effectiveness(doc_uri_or_node_uri, as_of_date: date_b)` on the target URI and each URI in `diff_summary.operative_amending_acts` to confirm `"effective"`, `"amended"`, `"expired"`, or `"not_yet_effective"` status on `date_b`.
- Call `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date: date_b)` on every drafted legal claim. Never retain a citation whose verdict is `"not_found"` or `"contradicted"`.

## Output Discipline

- Always structure the report with distinct sections for:
  1. **Scope & Window:** `target_uri`, `date_a` -> `date_b`, `impact_basis`, `impact_level`, and `human_review_required: true`.
  2. **Operative Amending Acts:** list each item in `diff_summary.operative_amending_acts` (`doc_number`, `doc_uri`, `effective_date`, `relation_type`, `affected_node_uris`) — never mix `VBHN` entries here.
  3. **Consolidated Reference Text (`VBHN`, Reference Only):** if `diff_summary.consolidated_source_doc_uri` or `consolidated_source_doc_number` is present, display it separately with an explicit note that `VBHN` is a non-operative consolidation reference.
  4. **Obligation Deltas & Action Items:** `added_obligations`, `modified_obligations`, `removed_obligations`, `action_items`, and `transition_notes` (or explicit unmapped-text-change escalation notice when `impact_basis === "unmapped_text_change"`).
  5. **Provenance & Warnings:** exact `version_a_id`, `version_b_id`, `source_version_ids`, and all `warnings` verbatim.
