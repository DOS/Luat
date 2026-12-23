---
name: vn-precedent-research
description: Research official Vietnamese Supreme People's Court Precedents (Án lệ TANDTC) using DOS Legal Core MCP tools (`search_precedents`, `get_precedent`, `get_article`, `check_effectiveness`, `verify_citation`). Enforces strict citation of precedent number, slug, lifecycle `status` (`active` vs `superseded`/`revoked`), official `https://anle.toaan.gov.vn/` `source_url`, verification of linked statutory `legal_bases` via `verify_citation` + immutable `version_id`, and NEVER treating a precedent as overriding a later amended statute.
---

# Vietnamese Supreme Court Precedents Research (`api.dos.ai/mcp/law`)

Research and verify official Supreme People's Court of Vietnam precedents (*Án lệ TANDTC*) via `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.40.0` with `DOS_API_KEY`).

## Mandatory Guardrails (Án lệ TANDTC Provenance & Statutory Hierarchy)

1. **Always cite full precedent identity and lifecycle `status`:**
   - Every precedent reference MUST state its `precedent_number` (e.g., `Án lệ số 01/2016/AL`), canonical `slug` (lowercase kebab-case ASCII, e.g., `an-le-so-01-2016-al`), `domain_slug`, `promulgated_date` / `effective_date`, and explicit `status` (`active`, `superseded`, or `revoked`).
   - If `status` is `"superseded"` or `"revoked"`, **clearly flag it as non-binding / no longer in force** and never present it as current binding judicial guidance.
2. **Require the canonical Supreme People's Court portal URL (`https://anle.toaan.gov.vn/`):**
   - Always include the exact `source_url` returned by `search_precedents` / `get_precedent` and confirm it starts with `https://anle.toaan.gov.vn/`.
   - **NEVER** substitute third-party aggregator links, blogs, or cleartext `http://` URLs as official precedent provenance.
3. **Verify every linked statutory basis (`legal_bases`) at the target `as_of_date`:**
   - Precedents in Vietnam interpret statutory provisions under specific factual situations; they **NEVER override a later amended or newly promulgated statute** (Luật, Bộ luật, Nghị định).
   - For every relevant entry in `legal_bases` (`doc_uri`, `node_uri`, `citation_text`), call `get_article` / `check_effectiveness` and `verify_citation` at the user's target `as_of_date` to confirm whether the underlying statutory provision is still `"effective"`, `"amended"`, or `"expired"`, and anchor statutory claims to immutable `version_id` UUIDs.
   - If a later statute amended or repealed the provision interpreted by the precedent, explicitly warn the user that the later statutory text governs and human legal counsel must evaluate whether the precedent's legal solution still applies.
4. **Fail closed on missing or unverified evidence:**
   - Never fabricate a precedent number, slug, decision number, or statutory `node_uri`. If `search_precedents` returns zero matching items, report that no matching official precedent was found in the corpus.

## Supreme Court Precedent Research Workflow

### 1. Discover Candidate Precedents — `search_precedents`

Call `search_precedents` (Free-read tier) with optional filters:

- `q`: Vietnamese or legal keyword/phrase (1..300 chars).
- `domain`: one of the 9 canonical `CaseLawDomain` slugs (`dan-su`, `hinh-su`, `hanh-chinh`, `kinh-doanh-thuong-mai`, `lao-dong`, `hon-nhan-gia-dinh`, `dat-dai`, `thue-tai-chinh`, `khac`).
- `status`: `"active"` (default for current practice), `"superseded"`, or `"revoked"`.
- `year`: 4-digit promulgation year (`2000..2100`).
- `doc_uri`: filter precedents linked to a specific statutory Canonical Document URI (e.g., `vn/bl/2015/91-2015-qh13`).
- `page` (`1..200`), `limit` (`1..50`).

Inspect returned `items[]` (`precedent_number`, `slug`, `status`, `domain_slug`, `legal_issue`, `situation_summary`, `legal_solution`, `source_url`) and `facets` (`domains`, `statuses`, `years`).

### 2. Fetch Full Precedent Text & Linked Statutory Bases — `get_precedent`

For every candidate precedent you intend to cite, call `get_precedent` with its exact `slug`:

- Read `full_text` to verify the exact factual context (*tình huống án lệ*) and judicial solution (*giải pháp pháp lý*) match the user's case.
- Confirm `status` (`active` vs `superseded`/`revoked`) and `source_url` (`https://anle.toaan.gov.vn/...`).
- Extract all `legal_bases[]` (`citation_text`, `doc_uri`, `node_uri`, `linked_doc_title`, `ordinal`).

### 3. Verify Underlying Statutory Provisions — `get_article`, `check_effectiveness`, `verify_citation`

For each statutory `node_uri` / `doc_uri` in `legal_bases`:

1. Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)` to check whether the cited statutory provision is `"effective"`, `"amended"`, or `"expired"` on the target date.
2. Call `get_article(node_uri, as_of_date)` to read the current statutory text and capture its immutable `version_id`.
3. Call `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` on every statutory claim derived from the precedent's `legal_bases`. Never retain a citation whose verdict is `"not_found"` or `"contradicted"`.

## Output Discipline

Structure every precedent research brief with:

1. **Precedent Identity & Status:** `precedent_number`, `slug`, `decision_number`, `promulgated_date`, `effective_date`, `domain_slug`, explicit `status` (`active` / `superseded` / `revoked`), and official `source_url` (`https://anle.toaan.gov.vn/...`).
2. **Legal Issue, Situation & Solution:** concise synthesis of `legal_issue`, `situation_summary`, and `legal_solution` grounded in `full_text`.
3. **Verified Statutory Legal Bases (`legal_bases`):** each linked `doc_uri` / `node_uri`, its point-in-time `effectiveness_status` at `as_of_date`, immutable `version_id`, and `verify_citation` verdict — plus an explicit note if any underlying statute was later amended or repealed (a precedent never overrides a later amended statute).
4. **Scope Disclaimer:** note that applicability depends on factual similarity (*tình huống pháp lý tương tự*) and requires review by qualified Vietnamese legal counsel.
