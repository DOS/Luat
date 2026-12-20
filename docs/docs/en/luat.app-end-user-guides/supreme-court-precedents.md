# Supreme Court Precedents (Án lệ)

Luat.app integrates official **Vietnamese Supreme People's Court Precedents (**_**Án lệ Tòa án nhân dân tối cao**_**)** directly alongside statutory codes, decrees, and circulars so practitioners and AI agents can verify judicial interpretation with zero guesswork.

***

## 1. Official Source Anchoring

Every precedent record on Luat.app and the DOS Legal Core API is strictly anchored to its official Supreme People's Court portal URL on **`https://anle.toaan.gov.vn/`** (`source_url`).

Each precedent detail includes:

* **Precedent Number & Slug:** Stable lowercase kebab-case identifier (for example, `an-le-so-01-2016-al`).
* **Publication Year & Adoption Metadata:** Official adoption resolution and publication year.
* **Legal Domain (`domain`):** Structured classification across 9 domains:
  * `dan-su` (Civil)
  * `hinh-su` (Criminal)
  * `hanh-chinh` (Administrative)
  * `kinh-doanh-thuong-mai` (Commercial & Business)
  * `lao-dong` (Labor)
  * `hon-nhan-gia-dinh` (Marriage & Family)
  * `dat-dai` (Land)
  * `thue-tai-chinh` (Tax & Finance)
  * `khac` (Other)
* **Full Official Text (`full_text`):** Complete precedent summary, legal situation (_tình huống án lệ_), legal solution (_giải pháp pháp lý_), and court reasoning.

***

## 2. Lifecycle Status Verification (`status`)

Not every published precedent remains applicable forever — statutory amendments can supersede or revoke prior precedents. Luat.app prominently displays the current lifecycle status on every precedent card:

| Status           | Meaning                                                  | Practitioner Guidance                                                   |
| ---------------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| **`active`**     | Currently in force                                       | Safe to cite alongside its linked statutory provisions                  |
| **`superseded`** | Replaced or superseded by newer legislation or precedent | Verify newer statutory text before relying on this reasoning            |
| **`revoked`**    | Officially abolished / revoked (_bãi bỏ_)                | Do **not** cite as binding precedent; keep for historical analysis only |

***

## 3. Linked Statutory Legal Bases (`legal_bases`)

Every precedent maps its cited statutes to stable **Canonical Legal URIs** (`doc_uri` and `node_uri`), allowing 1-click navigation from a court ruling directly to the underlying statutory article — and letting you check whether that underlying article is still effective on your case's `as_of_date`.

***

## 4. Programmatic & AI Access

Supreme People's Court Precedents are available on the **Free-read tier** via both REST and MCP:

* **REST API v1:**
  * `GET https://api.dos.ai/v1/law/case-law` — Search by keyword (`q`), `domain`, `status`, `year`, or linked `doc_uri` with faceted counts.
  * `GET https://api.dos.ai/v1/law/case-law/{slug}` — Fetch full precedent text, official `source_url`, and linked `legal_bases`.
* **MCP Tools (`https://api.dos.ai/mcp/law`):**
  * `search_precedents` and `get_precedent`
* **Agent Skill:** Install [`vn-precedent-research`](../open-ecosystem-hubs/ai-connectors-and-skills.md) (`npx skills add DOS/Luat --skill vn-precedent-research`) to enforce official `anle.toaan.gov.vn` provenance and statutory `verify_citation` checks automatically.
