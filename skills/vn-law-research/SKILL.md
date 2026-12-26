---
name: vn-law-research
description: Perform bitemporal Vietnamese legal research using DOS Legal Core MCP tools (`search_laws`, `get_law_as_of`, `get_article`, `compare_versions`, `get_related_laws`) with strict point-in-time `as_of_date`, jurisdiction (`scope`/`province`), and Canonical URI rules. Use whenever researching Vietnamese laws, decrees, circulars, provincial regulations, consolidated legal text, or legislative amendment history.
---

# Vietnamese Bitemporal Legal Research (`api.dos.ai/mcp/law`)

Research Vietnamese normative legal documents accurately across time using the DOS Legal Core MCP server (`https://api.dos.ai/mcp/law`, or local stdio bridge `dos-law-check mcp-proxy` from `@dos.ai/law@0.52.0` with `DOS_API_KEY`).

## Core Rules

1. **Always ground in MCP tool outputs:** Never recall Vietnamese document numbers, article numbers, clause text, or effective dates from memory.
2. **Always specify `as_of_date` (`YYYY-MM-DD`):** Vietnamese law changes frequently. Pin the exact legal date relevant to the user's transaction, tax period, or dispute.
3. **Use Canonical ELI/AKN URIs (`8..256` chars):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`, `vn/tt/2021/78-2021-tt-btc`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
   - Normalization: lowercase ASCII only (NFD, strip diacritics, `Đ`/`đ` -> `d`), non-alphanumeric runs collapsed to `-`; inserted units like `Điều 10a` -> `art-10a`.
   - Strictly increasing hierarchy depths: `part` (1) / `app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6).
4. **Verify before answering:** Pair this skill with `vn-citation-verify` (`verify_citation` + `check_effectiveness`) before presenting any legal citation as authoritative.

## Tool Workflow

### 1. Discover Provisions — `search_laws`

Use `search_laws` to locate matching documents and clauses via hybrid exact + FTS + vector + graph rerank search.

- **Required:** `query` (`1..1000` chars)
- **Temporal & quality controls:**
  - `as_of_date` (`YYYY-MM-DD`): filter temporal validity at target date.
  - `min_tier`: `"bronze" | "silver" | "gold"` (prefer `"silver"` or `"gold"` for authoritative research).
  - `domains`: up to 20 legal domain slugs (e.g., `["tax", "e-invoices", "labor"]`).
  - `limit`: `1..50` (default `10`).
- **Jurisdiction filters:**
  - `scope`: `"central" | "provincial" | "all"`.
  - `province`: `1..120` chars — one of the 64 canonical `VietnamProvinceCode` slugs (e.g., `ha-noi`, `ho-chi-minh`, `da-nang`, `thua-thien-hue`, including historical `ha-tay`) or Vietnamese province name/alias resolved server-side.
  - **Constraint:** Never combine `province` with `scope: "central"` (returns HTTP `400`).
- **5 advanced metadata & field filters:**
  - `doc_type`: 28 accepted values — 15 canonical codes (`hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`) or 13 Vietnamese `snake_case` aliases (`hien_phap`, `bo_luat`, `nghi_quyet`, `phap_lenh`, `lenh`, `nghi_dinh`, `quyet_dinh`, `thong_tu`, `thong_tu_lien_tich`, `chi_thi`, `van_ban_hop_nhat`, `cong_van`, `thong_bao`).
  - `status`: `"effective" | "amended" | "expired" | "not_yet_effective"` at `as_of_date`.
  - `issuer`: `1..120` chars (e.g., `"Quốc hội"`, `"Chính phủ"`, `"Bộ Tài chính"`).
  - `year`: integer `1945..2100`.
  - `search_in`: `"all" | "number" | "title" | "content"` (use `"number"` when looking up a known document number).

Returns an `EvidencePack` (`query_as_of_date`, `answer_mode`, `confidence`, `evidence[]`, `wiki_context[]`, `warnings[]`).

### 2. Inspect Exact Clause & Hierarchy — `get_article`

Call `get_article` once you have a `node_uri` from `search_laws` or a known provision path:

- **Required:** `node_uri` (`8..256` chars, e.g., `"vn/nd/2020/123-nd-cp/art-10/cl-2"`)
- **Optional:** `as_of_date` (`YYYY-MM-DD`)
- **Returns:** `{ breadcrumbs: [{ node_uri, heading }], evidence_pack }` including active amendments at `as_of_date`.

### 3. Reconstruct Point-in-Time Document — `get_law_as_of`

Call `get_law_as_of` to retrieve a consolidated document view as it stood on a specific date:

- **Required:** `doc_uri` (`8..256` chars, e.g., `"vn/nd/2020/123-nd-cp"`), `as_of_date` (`YYYY-MM-DD`)
- **Optional:** `locale` (`"vi" | "en"` — selects localization for rendered metadata and disclaimers)
- **Returns:** `{ doc_uri, as_of_date, consolidation_type: "synthesized" | "official_consolidated", official_source_disclaimer, evidence_pack }`
- **Requirement:** Always surface `consolidation_type` and `official_source_disclaimer` so the user knows whether the consolidated view is engine-synthesized (`synthesized`) or an official *Văn bản hợp nhất* (`official_consolidated`).

### 4. Diff Two Legal Dates — `compare_versions`

When a question covers a transition or amendment across dates, diff the exact clause:

- **Required:** `node_uri` (`8..256` chars), `date_a` (`YYYY-MM-DD`), `date_b` (`YYYY-MM-DD`)
- **Returns:** `{ node_uri, date_a, date_b, version_a_id, version_b_id, changed, diff_hunks }` where `diff_hunks[].op` is `"equal" | "insert" | "delete" | "replace"`.

### 5. Traverse Legal Knowledge Graph — `get_related_laws`

Discover guiding decrees/circulars, amending instruments, partial repeals, suspensions, or statutory exceptions:

- **Required:** `doc_uri` (`8..256` chars)
- **Optional:**
  - `relation_types`: up to 9 ELI-Impact values (`amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `implements`, `cites`, `exception_to`, `suspends`)
  - `depth`: integer `1..3` (default `1`)
- **Returns:** `{ root_doc_uri, depth, edges[] }` with `edge_id`, `source_node_uri`, `target_node_uri`, `relation_type`, `valid_range`, and `confidence`.

## Output Discipline

- Always report `doc_number`, structural article/clause/point, Canonical URI (`node_uri`), immutable `version_id` (`uuidv7`), `effectiveness_at_date` + `valid_range`, and `official_url`.
- If `evidence_pack.confidence === "insufficient_evidence"` or no relevant provision is returned, state clearly that verified legal grounds were not found — never fabricate or extrapolate.
- If any item is `quality_tier: "silver"` or `warnings` is non-empty, flag the warning and advise cross-checking against `official_url`.
