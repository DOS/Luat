# EvidencePack & Error Envelope Specification

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../docs/vi/evidence-pack.md)

> **JSON Schema:** [`evidence-pack.schema.json`](./evidence-pack.schema.json)
> **Status:** `v1.0.0` (Synced with `packages/luat-contracts`, `Apache-2.0`).

Every retrieval and verification response from `https://api.dos.ai` (`https://api.dos.ai/v1/law` for REST v1 and `https://api.dos.ai/mcp/law` for `MCP 2025-03-26`) returns a structured **`EvidencePack`** instead of ungrounded walls of text.

## Canonical Example

```json
{
  "query_as_of_date": "2025-12-31",
  "answer_mode": "knowledge",
  "confidence": "high",
  "evidence": [
    {
      "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
      "version_id": "01950000-0000-7000-8000-000000000001",
      "doc_number": "123/2020/ND-CP",
      "quality_tier": "gold",
      "effectiveness_at_date": "effective",
      "valid_range": ["2022-07-01", "2026-07-01"],
      "excerpt": "...",
      "official_url": "https://vanban.chinhphu.vn/...",
      "related_modifications": [
        {
          "relation_type": "replaced_by",
          "target_doc": "254/2026/ND-CP",
          "target_uri": "vn/nd/2026/254-nd-cp",
          "effective_from": "2026-07-01"
        }
      ]
    }
  ],
  "wiki_context": [
    {
      "page_id": "01950000-0000-7000-8000-000000000099",
      "slug": "hoa-don-dien-tu",
      "title": "Hóa đơn điện tử theo NĐ 123/2020/NĐ-CP",
      "as_of_date": "2025-12-31",
      "verification_status": "verified",
      "summary_excerpt": "Quy định nội dung hóa đơn điện tử...",
      "source_version_ids": ["01950000-0000-7000-8000-000000000001"]
    }
  ],
  "warnings": [
    "Document 123/2020/ND-CP expired on 2026-07-01; valid for requested 2025 period."
  ]
}
```

## Agent Safety Split (`knowledge` vs `execution`)

DOS Legal Core enforces a strict separation between exploratory research and high-stakes operational actions:

| Dimension | `knowledge` Mode (Q&A, Research) | `execution` Mode (Tax Calc, Filing, Contract Actions) |
|---|---|---|
| **Allowed Corpus** | `gold` (priority) + `silver` (flagged with verification badge) | **`gold` + `human_approved` Deterministic Rules ONLY** |
| **Derived Legal Wiki** | Allowed (always grounded to `source_version_ids`) | Discovery only; calculations MUST run verified deterministic rules |
| **Uncertainty (`insufficient_evidence`)** | Warn user, surface conflicting/expiring versions, link official URLs | **Fail-closed:** halt automated execution and escalate to human review |

## Canonical Error Envelope (`LawApiError`)

All non-2xx REST responses return `{ "error": { "code": "...", "message": "...", "request_id"?: "..." } }` using one of the 13 canonical error codes:

- `INVALID_URI`
- `INVALID_DATE_RANGE`
- `NOT_FOUND`
- `INSUFFICIENT_EVIDENCE`
- `EXECUTION_GATE_BLOCKED`
- `UNAUTHORIZED`
- `FORBIDDEN_REVIEWER_ROLE`
- `SSRF_BLOCKED`
- `WEBHOOK_REPLAY_EXPIRED`
- `WEBHOOK_SIGNATURE_INVALID`
- `RATE_LIMITED`
- `AI_DISABLED` — HTTP `503` / feature disabled when AI assistant or AI generation capabilities are disabled for the tenant or environment
- `INTERNAL_ERROR`

## Optional `EvidenceItem` Enrichment Fields

Each item in `evidence` may optionally carry display metadata and excerpt highlight spans (backward-compatible with minimal `EvidenceItem` payloads):

| Field | Type | Description |
|---|---|---|
| `title` | `string` | Document title |
| `doc_type` | `string` | Canonical document type code (e.g., `luat`, `nd`, `tt`) |
| `doc_type_label` | `string` | Vietnamese display label for `doc_type` (e.g., `Nghị định`) |
| `issuer` | `string` | Issuing authority |
| `issued_date` | `string \| null` | ISO date `YYYY-MM-DD` or `null` |
| `effective_date` | `string \| null` | ISO date `YYYY-MM-DD` or `null` |
| `domains` | `string[]` | Legal domain slugs |
| `breadcrumb` | `string` | Human-readable structural hierarchy path |
| `highlights` | `ExcerptHighlight[]` | Matched `{ start: int >= 0, end: int >= 1 }` spans in `excerpt` (`end > start`) |
| `jurisdiction_scope` | `DocumentJurisdictionScope` (`"central" \| "provincial"`) | Territorial jurisdiction scope (`central` for national instruments, `provincial` for local instruments) |
| `province_code` | `VietnamProvinceCode \| null` | Canonical lowercase province/municipality slug (64 slugs: 63 current provinces/municipalities + historical `ha-tay`) or `null` |
| `province_name` | `string \| null` | Human-readable Vietnamese province/municipality display name (non-empty when string) or `null` |

### Jurisdiction Scope & 64 Canonical Province Codes (`VietnamProvinceCode`)

- **`DocumentJurisdictionScope`:** `"central" | "provincial"` (document-level metadata returned on `EvidenceItem` and `BrowseCatalogItem`).
- **`JurisdictionScope`:** `"central" | "provincial" | "all"` (query-level filter accepted on `POST /v1/law/search`, MCP `search_laws`, and `GET /v1/law/catalog`).
- **`VietnamProvinceCode`:** Exact 64 canonical lowercase slugs defined in [`evidence-pack.schema.json`](./evidence-pack.schema.json) (`$defs.VietnamProvinceCode`) — 63 current provinces/municipalities plus historical `"ha-tay"`.
- **Query Constraint:** Supplying a `province` filter (`1..120` chars, canonical slug or Vietnamese province name/alias resolved server-side) alongside `scope="central"` is invalid and fails with HTTP `400`.
