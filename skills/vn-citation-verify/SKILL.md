---
name: vn-citation-verify
description: Enforce strict anti-hallucination verification for Vietnamese legal citations using DOS Legal Core MCP tools (`verify_citation`, `check_effectiveness`) and Canonical URI checks before outputting any Vietnamese law citation. Use before finalizing any legal answer, contract review, memo, or compliance analysis that cites a Vietnamese statute, decree, circular, or article.
---

# Anti-Hallucination Vietnamese Legal Citation Verification

Verify every Vietnamese legal citation against `https://api.dos.ai/mcp/law` (or `@dos.ai/law@0.54.0` `dos-law-check mcp-proxy`) before presenting it to a user. **Never output an unverified citation.**

## Zero-Hallucination Invariants

1. **No memory citations:** Never invent or rely on memorized `doc_number`s, Điều/Khoản/Điểm numbers, effective dates, or repeal status.
2. **Pin `as_of_date` (`YYYY-MM-DD`):** Every effectiveness and support verdict is time-dependent. Always evaluate against an explicit `as_of_date` (use today's date for current law, or the event/tax-period date for historical/transitional questions).
3. **Require Canonical URI + `version_id`:** Every cited provision must be backed by a valid Canonical ELI/AKN URI (`vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]`, `8..256` chars) and an immutable `uuidv7` `version_id` from an `EvidencePack`.
   - You can optionally check Canonical URI syntax locally without API calls via:
     `npx --package @dos.ai/law dos-law-check uri-check "vn/nd/2020/123-nd-cp/art-10/cl-2"`

## Verification Workflow

Run **both** checks below for every core legal proposition before emitting your final answer:

### Step 1 — Deterministic Effectiveness Check: `check_effectiveness`

Check whether the document or structural clause was actually in force, amended, expired, or not yet effective on `as_of_date`:

- **Required parameters:**
  - `doc_uri_or_node_uri` (`8..256` chars Canonical URI, e.g., `"vn/nd/2020/123-nd-cp/art-10/cl-2"`)
  - `as_of_date` (`YYYY-MM-DD`)
- **Output:** `{ uri, as_of_date, effectiveness_status, valid_range, modifying_edges, warnings }`
  - `effectiveness_status`: `"effective" | "amended" | "expired" | "not_yet_effective"`
  - `modifying_edges[]`: `{ edge_id, relation_type, source_node_uri, effective_from }`

**Action on status:**
- `"effective"`: valid on `as_of_date`; inspect `warnings` for upcoming replacements (`valid_range[1]`).
- `"amended"`: retrieve the active amended text via `get_article(node_uri, as_of_date)` and inspect `modifying_edges` (`source_node_uri`, `effective_from`).
- `"expired"` or `"not_yet_effective"`: do **not** present the provision as currently binding on `as_of_date`; follow `modifying_edges` to the superseding instrument or explicitly report the effective window `valid_range`.

### Step 2 — Claim Support & Existence Verification: `verify_citation`

Verify that the cited document and article exist, are effective on `as_of_date`, and actually support the stated claim:

- **Required parameters:**
  - `claim_text` (`1..4000` chars): exact legal statement you intend to assert.
  - `cited_doc_number` (`1..128` chars): e.g., `"123/2020/NĐ-CP"`.
- **Optional parameters:**
  - `cited_article` (`1..128` chars): e.g., `"Điều 10"` or `"Điều 10 Khoản 2"`.
  - `as_of_date` (`YYYY-MM-DD`).
- **Output:** `{ verdict, citation_exists, effective_on_date, evidence_pack }`
  - `verdict`: `"supported" | "partially_supported" | "contradicted" | "not_found" | "expired"`
  - `citation_exists`: boolean
  - `effective_on_date`: boolean or `null`

## Verdict Gating Rules (Fail Closed)

| Condition | Required Action |
|---|---|
| `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` | Safe to cite with full metadata below. |
| `verdict === "partially_supported"` | Narrow or qualify the claim to match only what `evidence_pack.evidence` explicitly supports; never overstate scope. |
| `verdict === "expired"` or `effectiveness_status === "expired"` | Clearly mark as **expired** with `valid_range` and locate the replacing instrument via `get_related_laws` before advising current compliance. |
| `verdict === "contradicted"` | Withdraw or rewrite the claim to align with `evidence_pack.evidence`; never force a contradicted citation. |
| `verdict === "not_found"` or `citation_exists === false` or `evidence_pack.confidence === "insufficient_evidence"` | **Refuse safely (abstain):** state explicitly that verified legal grounds could not be confirmed. Do not substitute guessed citations. |
| `quality_tier === "silver"` or non-empty `warnings` | Display a clear verification notice advising manual cross-check against `official_url`. |

## Mandatory Output Format for Verified Citations

Every verified citation presented to the user MUST include all five elements:
1. **Instrument & Provision:** `doc_number` and Điều / Khoản / Điểm
2. **Canonical URI & Version:** `node_uri` and immutable `version_id` (`uuidv7`)
3. **Temporal Status:** `effectiveness_status` / `effectiveness_at_date` at `as_of_date` and `valid_range`
4. **Official Source:** `official_url`
5. **Caveats (if any):** `quality_tier` notice (`silver`) and any `warnings`
