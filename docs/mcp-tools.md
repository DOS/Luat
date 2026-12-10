# MCP Server Tool Reference (`MCP 2025-03-26`)

- **Endpoint:** `https://law.dos.ai/mcp`
- **Transport:** Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`)
- **Auth:** `Authorization: Bearer dos_sk_...`
- **Machine-Readable Manifest:** [`../mcp/tools.json`](../mcp/tools.json)

All retrieval and verification tools return structured [`EvidencePack`](../specs/evidence-pack.md) payloads grounded to stable Canonical URIs (`node_uri`) and immutable `uuidv7` `version_id`s.

---

## Tool Summary

| # | Tool | Signature | Primary Purpose |
|---|---|---|---|
| 1 | `search_laws` | `search_laws(query, domains?, as_of_date?, min_tier?, limit?)` | Hybrid search (exact + FTS + vector + graph rerank) filtered by temporal validity |
| 2 | `get_article` | `get_article(node_uri, as_of_date?)` | Exact clause/article + hierarchy breadcrumbs + active amendments |
| 3 | `get_law_as_of` | `get_law_as_of(doc_uri, as_of_date)` | Point-in-time consolidated view (`synthesized` vs `official_consolidated`) |
| 4 | `check_effectiveness` | `check_effectiveness(doc_uri_or_node_uri, as_of_date)` | Deterministic temporal & relation validity check |
| 5 | `compare_versions` | `compare_versions(node_uri, date_a, date_b)` | Structured clause-level diff between two legal dates |
| 6 | `get_related_laws` | `get_related_laws(doc_uri, relation_types?, depth?)` | Temporal Knowledge Graph traversal (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | `get_recent_changes(since_date, domains?, impact_level?)` | Newly published, amended, repealed, or upcoming provisions |
| 8 | `get_wiki_topic` | `get_wiki_topic(slug_or_query, include_stale?)` | Derived Legal Wiki synthesis grounded to `version_id` citations |
| 9 | `verify_citation` | `verify_citation(claim_text, cited_doc_number, cited_article?, as_of_date?)` | Anti-hallucination verifier checking existence, effectiveness, and claim support |
| 10 | `check_obligations` | `check_obligations(entity_profile, period_ym)` | Query `human_approved` Compliance Rules for filing deadlines & obligations |
| 11 | `subscribe_changes` | `subscribe_changes(domains, doc_uris?, entity_profile_id?, webhook_url)` | Register Legal Watch webhook notifications for authenticated tenant |

---

## Detailed Tool Contracts

### 1. `search_laws`
- **Parameters:** `query` (string, required), `domains?` (string[]), `as_of_date?` (`YYYY-MM-DD`), `min_tier?` (`bronze | silver | gold`, default `silver`), `limit?` (1–50, default 10).
- **Returns:** `EvidencePack`.

### 2. `get_article`
- **Parameters:** `node_uri` (Canonical URI, required), `as_of_date?` (`YYYY-MM-DD`).
- **Returns:** Exact node text, `version_id`, parent breadcrumbs, `official_url`, and active modifications.

### 3. `get_law_as_of`
- **Parameters:** `doc_uri` (Canonical document URI, required), `as_of_date` (`YYYY-MM-DD`, required).
- **Returns:** Point-in-time consolidated document with explicit `consolidation_type: "synthesized" | "official_consolidated"` label and official-source disclaimer when synthesized.

### 4. `check_effectiveness`
- **Parameters:** `doc_uri_or_node_uri` (string, required), `as_of_date` (`YYYY-MM-DD`, required).
- **Returns:** Deterministic status (`effective | amended | expired | not_yet_effective`), `valid_range`, and governing amendment/repeal edges.

### 5. `compare_versions`
- **Parameters:** `node_uri` (string, required), `date_a` (`YYYY-MM-DD`, required), `date_b` (`YYYY-MM-DD`, required).
- **Returns:** Structured clause-level diff referencing immutable `version_id_a` and `version_id_b`.

### 6. `get_related_laws`
- **Parameters:** `doc_uri` (string, required), `relation_types?` (array of ELI-Impact relation types), `depth?` (1–3, default 1).
- **Returns:** Directed graph edges with `valid_range`, `relation_type`, `confidence`, and provenance.

### 7. `get_recent_changes`
- **Parameters:** `since_date` (`YYYY-MM-DD`, required), `domains?` (string[]), `impact_level?` (`low | medium | high | critical`).
- **Returns:** Recent legal changes labeled `preliminary` until verified by the human review queue.

### 8. `get_wiki_topic`
- **Parameters:** `slug_or_query` (string, required), `include_stale?` (boolean, default `false`).
- **Returns:** Derived Legal Wiki Markdown synthesis with `verification_status` (`auto_generated | stale | verified`) and cited primary `version_id`s.

### 9. `verify_citation`
- **Parameters:** `claim_text` (string, required), `cited_doc_number` (string, required), `cited_article?` (string), `as_of_date?` (`YYYY-MM-DD`).
- **Returns:** Verification verdict (`supported | contradicted | not_effective_on_date | citation_not_found | insufficient_evidence`) plus grounded `EvidencePack`.

### 10. `check_obligations`
- **Parameters:** `entity_profile` (object, required), `period_ym` (`YYYY-MM`, required).
- **Returns:** Applicable statutory obligations, deadlines, and thresholds evaluated strictly against `status = 'human_approved'` Compliance Rules linked to Gold `version_id`s.

### 11. `subscribe_changes`
- **Parameters:** `domains` (non-empty string[], required), `doc_uris?` (string[]), `entity_profile_id?` (string), `webhook_url` (`https://...`, required).
- **Security Invariants:**
  - `tenant_org_id` is **never** accepted as a caller parameter; it is bound exclusively server-side from the verified gateway claim.
  - `webhook_url` enforces HTTPS-only delivery and SSRF egress blocking (loopback, RFC 1918, link-local, and cloud metadata IP ranges are rejected).
  - Returns `subscription_id` and a one-time high-entropy HMAC-SHA256 `signing_secret`.

---

## Example JSON-RPC 2.0 Request

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "check_effectiveness",
    "arguments": {
      "doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
      "as_of_date": "2025-12-31"
    }
  }
}
```
