---
description: "Research Vietnamese normative laws, decrees, circulars, and provincial regulations at an explicit as_of_date using grounded DOS Legal Core MCP tools and fail-closed citation checks."
argument-hint: "<legal query or doc number> [--as-of YYYY-MM-DD]"
---

# Vietnamese Bitemporal Legal Search (`/dos-law:luat-search`)

Execute grounded Vietnamese legal research for the user's request (`$ARGUMENTS`) using the `dos-law` Streamable HTTP MCP server (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`).

## Non-Negotiable Grounding Rules

1. **Zero Memory Citations:** Never invent, guess, or recall Vietnamese document numbers (`doc_number`), article/clause numbers (`Điều`/`Khoản`/`Điểm`), effective dates, or repeal status from training memory.
2. **Mandatory `as_of_date` (`YYYY-MM-DD`):** Always pin an explicit `as_of_date`. If `$ARGUMENTS` does not include `--as-of YYYY-MM-DD` or a transaction/tax-period date, resolve today's `YYYY-MM-DD` date (Asia/Ho_Chi_Minh, UTC+7) and state it clearly in the response.
3. **Canonical ELI/AKN URI Standard (`8..256` chars):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
   - Canonical `doc_type` codes (15): `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`.
   - Strictly increasing depth order: `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6); lowercase ASCII only (`Đ`/`đ` -> `d`, diacritics stripped).
4. **Secret & Endpoint Hygiene:** Never read, print, or emit real `dos_sk_...` API keys; always target `https://api.dos.ai/mcp/law` or `https://api.dos.ai/v1/law` (reference docs at `https://luat.app/api-mcp`).

## Step-by-Step Workflow (Exact `mcp/tools.json` Tools)

1. **Discover Provisions (`search_laws`):**
   - Call `search_laws` with `query`, `as_of_date`, and `min_tier` (`"silver"` or `"gold"` preferred).
   - Apply optional filters when applicable: `domains`, `doc_type`, `status` (`effective`, `amended`, `expired`, `not_yet_effective`), `issuer`, `year`, `search_in` (`all`, `number`, `title`, `content`), `scope` (`central`, `provincial`, `all`), `province` (64 canonical slugs or Vietnamese name), and `limit` (`1..50`).
   - **Parameter constraint:** Never pass `province` together with `scope: "central"` (returns HTTP `400`).
2. **Optional Topic Orientation (`get_wiki_topic` & `get_recent_changes`):**
   - Call `get_wiki_topic(slug_or_query, include_stale?)` only for high-level orientation (never treat Legal Wiki summaries as binding rules; if `verification_status === "stale"`, surface `staleness_reason`).
   - Call `get_recent_changes(since_date, domains?, impact_level?)` when checking recent or upcoming amendments; treat `preliminary: true` items as unconfirmed until verified.
3. **Inspect Exact Clause & Consolidated View (`get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws`):**
   - Call `get_article(node_uri, as_of_date?)` for exact clause text, breadcrumbs, and active amendments.
   - Call `get_law_as_of(doc_uri, as_of_date, locale?)` when a consolidated document view is needed; always report `consolidation_type` (`synthesized` vs `official_consolidated`) and `official_source_disclaimer`.
   - Call `compare_versions(node_uri, date_a, date_b)` when comparing wording across two dates (`version_a_id`, `version_b_id`, `diff_hunks`).
   - Call `get_related_laws(doc_uri, relation_types?, depth?)` (`amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `implements`, `cites`, `exception_to`, `suspends`; `depth` `1..3`) to surface guiding or modifying instruments.
4. **Fail-Closed Pre-Output Verification (`check_effectiveness` & `verify_citation`):**
   - Before citing any provision as authoritative, run **both**:
     - `check_effectiveness(doc_uri_or_node_uri, as_of_date)` -> confirm `effectiveness_status` and `valid_range` + `modifying_edges`.
     - `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)` -> require `verdict === "supported"` AND `citation_exists === true` AND `effective_on_date === true`.
   - **Abstain / Fail Closed:** If `evidence_pack.confidence === "insufficient_evidence"`, `citation_exists === false`, `verdict === "not_found"`, or `verdict === "contradicted"`, do **not** fabricate or force a citation — state explicitly that verified legal grounds were not found. If `verdict === "expired"` or `effectiveness_status === "expired"`, mark it expired with `valid_range` and trace the superseding instrument via `get_related_laws`.

## Mandatory Output Format

For every verified legal finding, output:
- **Document & Provision:** `doc_number` + Điều / Khoản / Điểm
- **Canonical URI & Version:** `node_uri` + immutable `version_id` (`uuidv7`)
- **Temporal Validity (`as_of_date`):** `effectiveness_at_date` / `effectiveness_status` + `valid_range`
- **Official Source:** `official_url`
- **Verification Caveats:** `quality_tier` notice if `silver`, plus all `warnings` (and `consolidation_type` / `official_source_disclaimer` if `get_law_as_of` was used)
