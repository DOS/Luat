# Selective Public Legal Ontology Specification

> **Status:** `v0.1.0-draft` (Public Open Ecosystem Specification, `Apache-2.0`).

This specification documents the public conceptual vocabulary exposed by `https://api.dos.ai/v1/law` and `https://api.dos.ai/mcp/law` (`EvidencePack` payloads and `MCP 2025-03-26` tools). Internal database schemas and proprietary processing pipelines remain private in `DOS/DOS.AI`.

---

## 1. Structural AST Node Types (Akoma Ntoso `AKN 3.1` Inspired)

Vietnamese legal documents are represented as a deterministic hierarchy of addressable nodes:

| `node_type` | URI Prefix | Vietnamese Term | Description |
|---|---|---|---|
| `document` | *(root)* | Văn bản | Top-level normative instrument |
| `chapter` | `ch-` | Chương | Major thematic division |
| `section` | `sec-` | Mục | Sub-division within a chapter |
| `article` | `art-` | Điều | Primary operative legal unit |
| `clause` | `cl-` | Khoản | Numbered paragraph within an article |
| `point` | `pt-` | Điểm | Lettered sub-item (`a`, `b`, `c`, ...) within a clause |
| `appendix` | `app-` | Phụ lục | Attached schedules, forms, or rate tables |

*(Optional `part-` / Phần prefix is supported for large Codes such as Civil Code or Criminal Code.)*

---

## 2. Temporal Knowledge Graph Relations (ELI-Impact Vocabulary)

Directed, bitemporal relations connect `source_node_uri` to `target_node_uri`:

| `relation_type` | Meaning |
|---|---|
| `amends` | Modifies text or scope of the target provision |
| `replaces` | Supersedes the entire target document or provision |
| `repeals` | Revokes the target document or provision in full |
| `partially_repeals` | Revokes specific articles/clauses while leaving others active |
| `guides` | Provides administrative/ministerial implementation guidance (e.g., Circular -> Decree) |
| `implements` | Implements statutory mandates from a higher-ranking instrument |
| `cites` | Explicit cross-reference without modifying legal effect |
| `exception_to` | Carves out a special-case exemption from a general rule |
| `suspends` | Temporarily halts effectiveness during a specified `valid_range` |

---

## 3. Bitemporal Validity Model

Every legal provision and relation tracks two orthogonal timelines:
1. **Valid Time (`valid_range`):** Half-open date range `[effective_from, effective_to)` indicating when the rule has legal force in Vietnam.
2. **Recorded Time (`recorded_range`):** System timestamp range `[ingested_at, superseded_at)` recording when DOS captured or corrected the representation, guaranteeing full auditability of historical queries.

---

## 4. 3-Tier Data Quality Medallion

| Tier | Description | Intended Consumers |
|---|---|---|
| `bronze` | Raw immutable official source capture (`sha256` + capture timestamp) | Internal archival / provenance only (not returned for advisory answers by default) |
| `silver` | Automated structured AST parse, Vietnamese FTS, semantic index, and graph links | Broad search on `Luat.app` & `knowledge` agents (always flagged with official-source verification notice) |
| `gold` | Human-verified article structure, amendment/repeal ranges, transitional clauses, and curated Legal Wiki | Priority domains, `execution` agents, and `human_approved` compliance rules |

---

## 5. Priority Legal Domain Taxonomy

DOS Legal Core organizes Vietnamese law across **45 legal domains**, prioritizing high-frequency business and practitioner domains for Gold verification first:

- `tax` — Thuế (VAT, CIT, PIT, Tax Administration)
- `accounting` — Kế toán & Chế độ kế toán doanh nghiệp / hộ kinh doanh
- `e-invoices` — Hóa đơn điện tử & Chứng từ
- `enterprise` — Doanh nghiệp, Đầu tư & Đăng ký kinh doanh
- `labor` — Lao động, Tiền lương & Bảo hiểm xã hội
- `contracts` — Hợp đồng thương mại & Dân sự
- `data-privacy-ai` — Bảo vệ dữ liệu cá nhân, An ninh mạng & AI

---

## 6. Provenance Metadata (W3C PROV-O Inspired)

Every verified document and provision links back to transparent provenance fields:
- `official_url`: Canonical official state portal link (`vbpl.vn`, `vanban.chinhphu.vn`, Ministry of Finance, General Department of Taxation).
- `provenance_id`: Traceable ingestion & review record identifier.
- `license_tag`: Source rights classification (e.g., official normative text under Vietnam IP Law Art. 15(2), or `CC-BY-4.0` bootstrap attribution).
