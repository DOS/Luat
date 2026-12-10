# Published Benchmark Scoreboards

Versioned benchmark runs from Wave 1 Stream 4 (`packages/luat-eval`) will be published in this directory using the naming convention:

- `YYYY-MM-DD-<suite-version>.json` — Machine-readable summary metrics (no proprietary eval prompts or raw corpus dumps).
- `YYYY-MM-DD-<suite-version>.md` — Human-readable report with axis-by-axis comparisons.

## Expected JSON Summary Shape

```json
{
  "run_date": "2026-12-20",
  "suite_version": "v0.1.0",
  "axes": {
    "retrieval": { "winner": "hybrid_graphrag", "recall_at_10": 0.0, "mrr": 0.0, "p95_ms": 0 },
    "citation_verification": { "existence_accuracy": 0.0, "as_of_validity_accuracy": 0.0, "fabricated_abstention": 1.0 }
  },
  "gates_passed": true
}
```
