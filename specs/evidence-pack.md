# EvidencePack Specification

> **JSON Schema:** [`evidence-pack.schema.json`](./evidence-pack.schema.json)
> **Status:** `v0.1.0-draft` (Public Open Ecosystem Specification, `Apache-2.0`).

Every retrieval and verification response from `https://law.dos.ai` (both REST v1 and `MCP 2025-03-26`) returns a structured **`EvidencePack`** instead of ungrounded walls of text.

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
          "effective_from": "2026-07-01"
        }
      ]
    }
  ],
  "wiki_context": [],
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
| **Derived Legal Wiki** | Allowed (always links back to immutable `version_id`) | Discovery only; calculations MUST run verified deterministic rules |
| **Uncertainty (`insufficient_evidence`)** | Warn user, surface conflicting/expiring versions, link official URLs | **Fail-closed:** halt automated execution and escalate to human review |

## Field Semantics

- `query_as_of_date`: The point-in-time date (`YYYY-MM-DD`) used to evaluate temporal effectiveness.
- `confidence`:
  - `high`: Grounded in verified primary provisions matching the requested date.
  - `medium`: Grounded in `silver` provisions or contains unresolved transitional nuances (check `warnings`).
  - `insufficient_evidence`: No authoritative provision supports the query; agents MUST abstain rather than fabricate citations.
- `valid_range`: Half-open interval `[effective_from, effective_to)`. A `null` upper bound means no scheduled expiration is recorded.
- `warnings`: Human- and agent-readable notices regarding expiration dates, Silver-tier verification disclaimers, or stale wiki entries.
