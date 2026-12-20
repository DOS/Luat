# Legal Search & Effectiveness

[**Luat.app**](https://luat.app) is a free Vietnamese legal intelligence portal built for lawyers, accountants, HR teams, founders, and researchers who need exact statutory text and verified legal effectiveness on a specific date (_point-in-time_).

***

## 1. Hybrid Legal Search

Luat.app combines exact document-number matching, full-text search, semantic vector retrieval, and legal relation graph reranking so you can find the exact article (`Điều`), clause (`Khoản`), or point (`Điểm`) in seconds.

### Precision Filters

* **Document Type (`doc_type`):** Filter across 15 canonical Vietnamese instrument types — Constitution (`hp`), Code (`bl`), Law (`luat`), Resolution (`nq`), Ordinance (`pl`), Decree (`nd`), Decision (`qd`), Circular (`tt`), Joint Circular (`ttlt`), Official Consolidated Text (`vbhn`), Official Dispatch (`cv`), and more.
* **Effectiveness Status (`status`):** Narrow results to `effective`, `amended`, `expired`, or `not_yet_effective`.
* **Jurisdiction Scope & 64 Provinces (`scope` / `province`):** Switch between national (`central`) regulations and local (`provincial`) instruments across all 63 current Vietnamese provinces/municipalities plus historical `ha-tay`.
* **Field Targeting (`search_in`):** Search across `all`, document `number`, `title`, or article `content`.
* **Issuer & Year (`issuer`, `year`):** Filter by issuing authority (e.g., National Assembly, Government, Ministry of Finance) and issuance year (`1945–2100`).

***

## 2. Point-in-Time Effectiveness (`as_of_date`)

Vietnamese tax, labor, and commercial audits frequently evaluate transactions from **past periods** (for example, an invoice issued on `2025-06-15` vs `2025-07-01`). Checking only today's law can lead to wrong conclusions.

On Luat.app:

1. Open any legal document or specific article (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
2. Select an **`as_of_date`** (`YYYY-MM-DD`) in the temporal timeline bar.
3. Inspect the **effectiveness badge** (`effective`, `amended`, `expired`, `not_yet_effective`), exact `valid_range`, and linked amending/repealing instruments.

### Consolidated Views & Official `VBHN` Provenance

* **Synthesized point-in-time view:** Reconstructs how an article read on your chosen `as_of_date`.
* **Official Consolidated Text (`Văn bản hợp nhất` — `vbhn`):** Always clearly distinguished from **operative amending acts** (Laws, Decrees, Circulars) that actually enacted the legal change.

***

## 3. Side-by-Side Version Comparison & Relation Graph

* **Clause-Level Diff (`compare_versions`):** Compare any article between two dates (`date_a` vs `date_b`) to see exact added/removed wording, the amending document number, and the amendment effective date.
* **Temporal Knowledge Graph (`related`):** Follow `amends`, `amended_by`, `guides`, `guided_by`, `repeals`, `repealed_by`, and `replaced_by` edges up to 3 hops to trace implementing decrees and circulars.

***

## 4. Quality Tiers & Personal Workspace

Every retrieved article displays a transparent verification tier:

* **`gold`:** Human-verified against official government gazette / portal sources (`vanban.chinhphu.vn`, `vbpl.vn`).
* **`silver`:** Structurally parsed and cross-checked, surfaced with a verification badge for research.
* **`bronze`:** Raw ingested text flagged for manual verification.

Sign in with **DOS.Me SSO** to save tenant-isolated bookmarks, private per-article annotations, and **Legal Watch** alerts when watched statutes change.

***

## Next Steps

* Explore [Supreme Court Precedents (Án lệ)](supreme-court-precedents.md)
* Automate point-in-time checks via the [REST API v1](../open-ecosystem-hubs/rest-api-v1.md) or [MCP Server](../mcp-protocol-and-registry/mcp-tools.md)
