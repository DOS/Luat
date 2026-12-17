---
name: vn-contract-review
description: Review Vietnamese contracts and verify every governing statutory or regulatory citation via DOS Legal Core MCP tools (`search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `verify_citation`) with strict fail-closed `insufficient_evidence` and Canonical URI guardrails. Use when reviewing B2B commercial contracts, service agreements, employment contracts, leases, NDAs, or data-privacy clauses governed by Vietnamese law.
---

# Vietnamese Contract Review & Statutory Grounding (`api.dos.ai/mcp/law`)

Review Vietnamese contract clauses and verify every referenced statute, decree, circular, or statutory cap using the DOS Legal Core MCP server (`https://api.dos.ai/mcp/law`, or local stdio bridge `dos-law-check mcp-proxy` from `@dos.ai/law@0.8.0` with `DOS_API_KEY`).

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
