# Published Benchmark Scoreboards

> **JSON Schema:** [`../../specs/benchmark-report.schema.json`](../../specs/benchmark-report.schema.json) (`schema_version: "1.0.0"`, synced with `packages/luat-eval` `PublicBenchmarkReportSchema`).

Sanitized, versioned benchmark runs from Wave 1 Stream 4 (`packages/luat-eval`) will be published under [`reports/`](./reports/) using the naming convention:

- `reports/YYYY-MM-DD-<suite-version>.json` — Machine-readable report conforming strictly to `specs/benchmark-report.schema.json` (`sanitized_for_public_release: true`; zero secrets, internal URLs, tenant IDs, or raw corpus dumps).
- `YYYY-MM-DD-<suite-version>.md` (or `reports/YYYY-MM-DD-<suite-version>.md`) — Optional human-readable Markdown scoreboard with axis-by-axis comparisons.

## Publishing a Scoreboard Report

Once a sanitized JSON report is placed under `benchmarks/scoreboards/reports/*.json`, validate it and regenerate [`../README.md`](../README.md) in one step:

```bash
node scripts/render-scoreboard.mjs
node scripts/render-scoreboard.mjs --check
```

## Canonical JSON Report Shape (`1.0.0`)

```json
{
  "schema_version": "1.0.0",
  "generated_at": "2026-12-20T00:00:00.000Z",
  "sanitized_for_public_release": true,
  "overall_gate_passed": true,
  "dataset": {
    "dataset_id": "vilegalexpert-dos-v1",
    "version": "1.0.0",
    "description": "Sanitized Vietnamese legal benchmark suite",
    "total_cases": 500,
    "by_suite": { "vilegalexpert": 350, "adversarial": 150 },
    "by_category": { "temporal_2025_2026": 75, "fabricated_citation": 75 },
    "by_domain": { "tax": 180, "labor": 120, "enterprise": 200 }
  },
  "axes": [
    {
      "axis": "retrieval",
      "label": "Retrieval",
      "candidates_scope": "Vector-only vs Hybrid (FTS + Vector) vs Hybrid + GraphRAG vs Agentic Multi-Hop",
      "primary_metrics": ["Recall@10", "MRR", "Multi-hop accuracy", "p95 latency", "Token cost"],
      "case_count": 500,
      "winner_candidate_id": "hybrid-graphrag",
      "candidates": []
    }
  ]
}
```
