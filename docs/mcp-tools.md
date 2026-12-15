# MCP Server Tool Reference (`MCP 2025-03-26`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./vi/mcp-tools.md)

- **Endpoint:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
- **Transport:** Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`)
- **Auth:** `Authorization: Bearer dos_sk_...` (1 unified `DOS.AI` key across `api.dos.ai`)
- **Machine-Readable Manifest (`inputSchema` + `outputSchema`):** [`../mcp/tools.json`](../mcp/tools.json)

All retrieval and verification tools return structured [`EvidencePack`](../specs/evidence-pack.md) payloads grounded to stable Canonical URIs (`node_uri`) and immutable `uuidv7` `version_id`s.

---

## Tool Summary

| # | Tool | Signature | Primary Purpose |
|---|---|---|---|
| 1 | `search_laws` | `search_laws(query, domains?, as_of_date?, min_tier?, doc_type?, status?, issuer?, year?, search_in?, scope?, province?, limit?)` | Hybrid search (exact + FTS + vector + graph rerank) filtered by temporal validity, metadata, field scope, jurisdiction scope, and province |
| 2 | `get_article` | `get_article(node_uri, as_of_date?)` | Exact clause/article + hierarchy breadcrumbs + active amendments |
| 3 | `get_law_as_of` | `get_law_as_of(doc_uri, as_of_date, locale?)` | Point-in-time consolidated view (`synthesized` vs `official_consolidated`) |
| 4 | `check_effectiveness` | `check_effectiveness(doc_uri_or_node_uri, as_of_date)` | Deterministic temporal & relation validity check |
| 5 | `compare_versions` | `compare_versions(node_uri, date_a, date_b)` | Structured clause-level diff between two legal dates |
| 6 | `get_related_laws` | `get_related_laws(doc_uri, relation_types?, depth?)` | Temporal Knowledge Graph traversal (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | `get_recent_changes(since_date, domains?, impact_level?)` | Newly published, amended, repealed, or upcoming provisions |
| 8 | `get_wiki_topic` | `get_wiki_topic(slug_or_query, include_stale?)` | Derived Legal Wiki synthesis grounded to `source_version_ids` |
| 9 | `verify_citation` | `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)` | Anti-hallucination verifier checking existence, effectiveness, and claim support |
| 10 | `check_obligations` | `check_obligations(entity_profile, period_ym)` | Query `human_approved` Compliance Rules for filing deadlines & obligations |
| 11 | `subscribe_changes` | `subscribe_changes(domains, doc_uris?, entity_profile_id?, webhook_url)` | Register Legal Watch webhook notifications for authenticated tenant |

---

## Detailed Tool Contracts (Synced with `packages/luat-contracts`)

### 1. `search_laws`
- **Parameters:** `query` (`1..1000` chars, required), `domains?` (up to 20 strings), `as_of_date?` (`YYYY-MM-DD`), `min_tier?` (`bronze | silver | gold`), `doc_type?` (28 `CatalogDocTypeInput` values: 15 canonical codes + 13 snake_case aliases), `status?` (`"effective" | "amended" | "expired" | "not_yet_effective"`), `issuer?` (`1..120` chars, trimmed), `year?` (integer `1945..2100`), `search_in?` (`"all" | "number" | "title" | "content"`), `scope?` (`"central" | "provincial" | "all"`), `province?` (`1..120` chars — canonical 64-province slug or Vietnamese province name/alias resolved server-side; cannot be combined with `scope="central"`), `limit?` (`1..50`, default 10).
- **Returns:** `EvidencePack`.

### 2. `get_article`
- **Parameters:** `node_uri` (Canonical URI, required), `as_of_date?` (`YYYY-MM-DD`).
- **Returns:** `{ breadcrumbs: [{ node_uri, heading }], evidence_pack }`.

### 3. `get_law_as_of`
- **Parameters:** `doc_uri` (Canonical document URI, required), `as_of_date` (`YYYY-MM-DD`, required), `locale?` (`"vi" | "en"`).
- **Returns:** `{ doc_uri, as_of_date, consolidation_type: "synthesized" | "official_consolidated", official_source_disclaimer, evidence_pack }`.

### 4. `check_effectiveness`
- **Parameters:** `doc_uri_or_node_uri` (Canonical URI, required), `as_of_date` (`YYYY-MM-DD`, required).
- **Returns:** `{ uri, as_of_date, effectiveness_status, valid_range, modifying_edges, warnings }`.

### 5. `compare_versions`
- **Parameters:** `node_uri` (Canonical URI, required), `date_a` (`YYYY-MM-DD`, required), `date_b` (`YYYY-MM-DD`, required).
- **Returns:** `{ node_uri, date_a, date_b, version_a_id, version_b_id, changed, diff_hunks }`.

### 6. `get_related_laws`
- **Parameters:** `doc_uri` (Canonical document URI, required), `relation_types?` (up to 9 ELI-Impact types), `depth?` (`1..3`, default 1).
- **Returns:** `{ root_doc_uri, depth, edges }`.

### 7. `get_recent_changes`
- **Parameters:** `since_date` (`YYYY-MM-DD`, required), `domains?` (up to 20 strings), `impact_level?` (`low | medium | high | critical`).
- **Returns:** `{ since_date, changes }` where each item is labeled `preliminary` until verified by the human review queue.

### 8. `get_wiki_topic`
- **Parameters:** `slug_or_query` (`1..500` chars, required), `include_stale?` (boolean, default `false`).
- **Returns:** `{ page_id, slug, category, title, summary_md, as_of_date, verification_status, staleness_reason, source_version_ids }`.

### 9. `verify_citation`
- **Parameters:** `claim_text` (`1..4000` chars, required), `cited_doc_number` (`1..128` chars, required), `cited_article?` (`1..128` chars), `as_of_date?` (`YYYY-MM-DD`).
- **Returns:** `{ verdict: "supported" | "partially_supported" | "contradicted" | "not_found" | "expired", citation_exists, effective_on_date, evidence_pack }`.

### 10. `check_obligations`
- **Parameters:** `entity_profile` (`EntityProfile`: required `entity_type: "sme" | "hkd" | "llc" | "jsc" | "fdi" | "individual" | "other"`, optional `industry_code`, `annual_revenue_vnd`, `employee_count`, `region_code`, `tax_method`), `period_ym` (`YYYY-MM`, required).
- **Returns:** `{ period_ym, obligations, warnings }` evaluated strictly against `status = "human_approved"` Compliance Rules linked to Gold `source_version_ids`.

### 11. `subscribe_changes`
- **Parameters:** `domains` (`1..20` strings, required), `doc_uris?` (up to 100 Canonical doc URIs), `entity_profile_id?` (UUID), `webhook_url` (`https://...`, required).
- **Returns:** `{ subscription_id, domains, doc_uris, entity_profile_id, webhook_url_host, signing_secret_once, created_at }`.
- **Security Invariants:**
  - `tenant_org_id` is **never** accepted as a caller parameter (strictly rejected); it is bound exclusively server-side from the verified gateway claim.
  - `webhook_url` enforces HTTPS-only delivery and SSRF egress blocking (loopback, RFC 1918, link-local, and cloud metadata IP ranges are rejected).
  - `signing_secret_once` is returned once at creation time (`>= 32` chars) and must never be logged.
