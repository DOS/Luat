# Vietnamese Legal AI Benchmarks

> **Status:** Methodology published (`v0.1.0-draft`). Live scoreboards will be populated once Wave 1 Stream 4 (`packages/luat-eval`) runs complete.

DOS Legal Core publishes transparent, reproducible benchmark methodologies and scoreboards so practitioners and AI agent builders can verify retrieval quality, temporal accuracy, citation fidelity, and abstention discipline.

---

## 1. Benchmark Datasets & Adversarial Categories

Evaluation combines public Vietnamese legal benchmarks with domain-specific practitioner test cases:

- **`ViLegalExpert`:** Real-world Vietnamese legal reasoning and statutory retrieval benchmarks.
- **Adversarial Temporal & Practitioner Suite (Anonymized):**
  - **2025 vs 2026 Regulatory Transitions:** Point-in-time (`as_of_date`) validity across amended/replaced tax, e-invoice, accounting, and labor provisions.
  - **Multi-Document Exceptions:** General rule + ministerial guidance + carve-out exception traversal.
  - **Repealed / Expired Provisions:** Detecting partially or fully repealed clauses.
  - **Fabricated Citations & Missing Evidence:** Verifying strict abstention (`insufficient_evidence`) rather than hallucinated citations.

---

## 2. Eight Evaluation Axes

| # | Axis | Candidates Benchmarked | Primary Metrics |
|---|---|---|---|
| 1 | **Retrieval** | Vector-only vs Hybrid (FTS + Vector) vs Hybrid + GraphRAG vs Agentic Multi-Hop | Recall@10, MRR, Multi-hop accuracy, p95 latency, token cost |
| 2 | **Graph Storage** | PostgreSQL Recursive CTE + GiST `daterange` vs Neo4j / Graphiti | 3-hop temporal query latency (p95), operational complexity |
| 3 | **Document Parsing** | Deterministic VN regex/AST parser vs Docling vs LLM-assisted hybrid | Clause boundary F1, table/appendix preservation, cost per 1k docs |
| 4 | **Embeddings** | Open-source multilingual / Vietnamese models (BGE-M3, Qwen3-Embedding, etc.) | Vietnamese legal NDCG@10, index size, query latency |
| 5 | **Chunking** | Fixed token window vs Article/Clause AST vs Hierarchical Parent-Child | Citation precision, context completeness |
| 6 | **Legal Wiki** | Direct primary-law retrieval vs Wiki-first + primary verification | Latency reduction, token savings, hallucination delta |
| 7 | **AI Reasoning** | Single-step vs Multi-hop vs Agentic tool-calling loop | Multi-document exception accuracy, abstention rate |
| 8 | **Full-Text Search** | PostgreSQL FTS + unaccent/trigram vs OpenSearch | Diacritic & non-diacritic query precision, p95 latency |

---

## 3. Production Rollout Quality Gates

No capability is promoted to Production without clearing hard automated gates:

| Gate | Required Threshold |
|---|---|
| **Bronze/Silver Search** | `>= 99%` parse integrity on top 500 active business/tax/labor laws; `< 400ms` p95 search latency; `0` cross-tenant leakage |
| **Knowledge Agent (MCP)** | `>= 95%` citation existence accuracy; `>= 95%` point-in-time (`as_of_date`) validity accuracy on 2025 vs 2026 transitions; `100%` abstention on fabricated/unsupported claims |
| **Gold Corpus** | Automated diff verification + human domain sign-off with recorded `provenance_id` and `official_url` |
| **Execution Agent & Compliance Rules** | Linked to Gold `version_id`s + deterministic unit tests + explicit `status = 'human_approved'` |

---

## 4. Published Scoreboard

<!-- BEGIN:PUBLISHED_SCOREBOARD -->
| Run Date | Suite Version | Parse Integrity | Search p95 | Citation Existence | Point-in-Time Validity | Fabricated Abstention | Report |
|---|---|---:|---:|---:|---:|---:|---|
| *Pending Wave 1 Stream 4* | `v0.1.0` | TBD | TBD | TBD | TBD | TBD | [`scoreboards/`](./scoreboards/README.md) |
<!-- END:PUBLISHED_SCOREBOARD -->
