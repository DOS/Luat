---
description: "Run fail-closed anti-hallucination verification on a Vietnamese legal citation or claim at an explicit as_of_date via check_effectiveness and verify_citation."
argument-hint: "<doc_number or Canonical URI> <claim or article> [--as-of YYYY-MM-DD]"
---

# Fail-Closed Legal Citation Verifier (`/dos-law:luat-verify`)

Independently verify every Vietnamese legal citation or legal proposition in `$ARGUMENTS` against `https://api.dos.ai/mcp/law` (`dos-law`). **Never approve an unverified, expired, contradicted, or malformed citation.**

## Mandatory Input Checks

1. **Pin `as_of_date` (`YYYY-MM-DD`):** Extract `--as-of YYYY-MM-DD` (or explicit legal date in `$ARGUMENTS`). If omitted, use today's `YYYY-MM-DD` (UTC+7) and state the evaluated `as_of_date` explicitly.
2. **Validate Canonical URI Syntax (when a URI is provided):**
   - Pattern: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]`
   - Total length `8..256` chars, no `..`, `//`, or `\`, lowercase ASCII only, `year` in `1900..2199`, `doc_type` in the 15 canonical codes (`hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`), strictly increasing hierarchy depth (`part`/`app` < `ch` < `sec` < `art` < `cl` < `pt`).
   - If the caller only supplied a `doc_number` (e.g., `123/2020/NĐ-CP`), locate its Canonical URI first via `search_laws(query=..., search_in="number", as_of_date=...)`.

## Verification Sequence (Read-Only MCP Tools Only)

1. **Deterministic Effectiveness Check (`check_effectiveness`):**
   - Call `check_effectiveness(doc_uri_or_node_uri, as_of_date)`.
   - Inspect `effectiveness_status` (`effective`, `amended`, `expired`, `not_yet_effective`), `valid_range`, `modifying_edges`, and `warnings`.
   - If `"amended"`, call `get_article(node_uri, as_of_date)` (and optionally `compare_versions(node_uri, date_a, date_b)` or `get_law_as_of(doc_uri, as_of_date)`) to obtain the effective text on `as_of_date`.
   - If `"expired"` or `"not_yet_effective"`, call `get_related_laws(doc_uri)` to identify superseding/replacing instruments.
2. **Claim Support & Existence Verification (`verify_citation`):**
   - Call `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)`.
   - Inspect `verdict` (`supported`, `partially_supported`, `contradicted`, `not_found`, `expired`), `citation_exists`, `effective_on_date`, and `evidence_pack`.
   - Do **not** invoke paid execution/mutation tools (`check_obligations`, `subscribe_changes`) during read-only citation verification unless explicitly requested for compliance obligations.

## Fail-Closed Verdict Policy

| Observed Result | Required Verdict & Action |
|---|---|
| `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true` AND `evidence_pack.confidence !== "insufficient_evidence"` | **VERIFIED:** Safe to cite with `doc_number`, `node_uri`, immutable `version_id` (`uuidv7`), `valid_range`, and `official_url`. |
| `verdict === "partially_supported"` | **PARTIAL (DOWNGRADE REQUIRED):** Narrow the claim strictly to what `evidence_pack.evidence` proves; list unsupported portions explicitly. |
| `verdict === "expired"` OR `effectiveness_status` in `{"expired", "not_yet_effective"}` OR `effective_on_date === false` | **FAIL CLOSED — NOT EFFECTIVE:** Do not cite as binding on `as_of_date`; report `valid_range` and superseding `modifying_edges` / `get_related_laws` targets. |
| `verdict === "contradicted"` | **FAIL CLOSED — CONTRADICTED:** Reject the claim and quote the contradicting primary provision from `get_article` / `evidence_pack`. |
| `verdict === "not_found"` OR `citation_exists === false` OR `evidence_pack.confidence === "insufficient_evidence"` | **FAIL CLOSED — ABSTAIN:** Report unverified/missing citation; never substitute guessed document or article numbers. |
| `quality_tier === "silver"` OR non-empty `warnings` | Emit a visible verification warning advising manual review of `official_url`. |
