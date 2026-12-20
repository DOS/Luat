# REST API v1 (31 Operations)

The **DOS Legal Core REST API v1** is an OpenAPI 3.1.0 HTTP JSON API served on the unified DOS Gateway:

* **Production Base URL:** `https://api.dos.ai/v1/law`
* **Beta Base URL:** `https://beta-api.dos.ai/v1/law`
* **Live OpenAPI Discovery:** `GET https://api.dos.ai/v1/law/openapi.json`
* **Public Contract Spec:** [`docs/openapi-v1.yaml`](https://github.com/DOS/Luat/blob/main/docs/openapi-v1.yaml)
* **Authentication:** `Authorization: Bearer dos_sk_...` (see [Authentication, Tiers & Webhooks](../getting-started/authentication.md))

Every retrieval and verification endpoint returns a grounded [`EvidencePack`](../open-specifications/evidence-pack.md) referencing stable [Canonical Legal URIs](../open-specifications/canonical-uri.md) (`node_uri`) and immutable `uuidv7` `version_id`s.

***

## Complete Route Map (31 Operations across 28 Paths)

### 1. Legal Retrieval, Point-in-Time Consolidation & Graph (8 Operations)

| Method & Path          | Purpose                                                                                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /search`         | Hybrid legal search with `as_of_date`, `domains`, `min_tier`, `doc_type`, `status`, `issuer`, `year`, `search_in`, `scope` (`central` / `provincial` / `all`), and 64-province `province` filtering |
| `GET /article`         | Fetch an exact article/clause by `node_uri` with hierarchy breadcrumbs and active amendments                                                                                                        |
| `GET /as-of`           | Point-in-time consolidated document view (`synthesized` vs `official_consolidated`) with optional `locale`                                                                                          |
| `POST /effectiveness`  | Deterministic effectiveness status check on `as_of_date` with `valid_range` and modifying edges                                                                                                     |
| `POST /compare`        | Structured clause-level and word-level diff between `date_a` and `date_b`                                                                                                                           |
| `POST /related`        | Traverse the Temporal Knowledge Graph (`amends`, `guides`, `repeals`, `replaced_by`, etc.) up to depth 3                                                                                            |
| `POST /recent-changes` | List newly published, amended, repealed, or upcoming provisions since `since_date`                                                                                                                  |
| `GET /catalog`         | Browse paginated Vietnamese normative legal catalog by metadata, `scope`, and `province`                                                                                                            |

### 2. Derived Legal Wiki & Citation Verification (3 Operations)

| Method & Path             | Purpose                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `POST /wiki/topics`       | Search verified Legal Wiki synthesis pages grounded to `source_version_ids`                                         |
| `GET /wiki/topics/{slug}` | Fetch a specific Legal Wiki topic by slug                                                                           |
| `POST /citations/verify`  | Anti-hallucination verifier returning `supported`, `partially_supported`, `contradicted`, `not_found`, or `expired` |

### 3. Compliance Obligations & Regulatory Impact (2 Operations)

| Method & Path                  | Purpose                                                                                                                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /compliance/obligations` | Evaluate `human_approved` Compliance Rules for an `EntityProfile` and `period_ym` (`YYYY-MM`)                                                                                           |
| `POST /compliance/impact`      | Deterministic before-vs-after regulatory impact assessment correlating legal diffs with obligations (`human_review_required: true`, strict `VBHN` vs operative amending act separation) |

### 4. Legal Watch Subscriptions (3 Operations)

| Method & Path                      | Purpose                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `POST /watch/subscriptions`        | Register Legal Watch (`legal`, `business_risk_mst`, or `both`) in-app or HTTPS `HMAC-SHA256` webhook delivery |
| `GET /watch/subscriptions`         | List active Legal Watch subscriptions for the authenticated workspace                                         |
| `DELETE /watch/subscriptions/{id}` | Remove a Legal Watch subscription                                                                             |

### 5. Workspace Feedback, Annotations & Entitlements (5 Operations)

| Method & Path              | Purpose                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `POST /feedback`           | Submit practitioner accuracy feedback anchored to a `node_uri` / `version_id`       |
| `GET /annotations`         | List private workspace per-article annotations                                      |
| `POST /annotations`        | Create a private per-article annotation                                             |
| `DELETE /annotations/{id}` | Delete a private annotation                                                         |
| `GET /entitlements`        | Inspect active commercial tier, quotas, and feature flags for the authenticated key |

### 6. Business & E-Invoice Vendor Risk (6 Operations)

| Method & Path                 | Purpose                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `POST /risk/lookup`           | Screen Vietnamese taxpayer MST / branch MST / 12-digit HKD CCCD (strictly `POST` JSON body for privacy)       |
| `POST /risk/invoice-check`    | Point-in-time e-invoice vendor risk evaluation against historical notice windows & Gate 4 cashless thresholds |
| `GET /risk/watchlist`         | List monitored supplier MST entries                                                                           |
| `POST /risk/watchlist`        | Add a supplier MST to continuous risk monitoring                                                              |
| `DELETE /risk/watchlist/{id}` | Remove a supplier MST from the watchlist                                                                      |
| `POST /risk/corrections`      | Submit documented evidence to request a risk record review                                                    |

### 7. Supreme People's Court Precedents (_Án lệ TANDTC_) (2 Operations)

| Method & Path          | Purpose                                                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `GET /case-law`        | Search official Supreme People's Court Precedents with domain, status (`active`/`superseded`/`revoked`), year, and `doc_uri` facets |
| `GET /case-law/{slug}` | Retrieve full precedent text, official `https://anle.toaan.gov.vn/` `source_url`, and linked statutory `legal_bases`                |

### 8. Official Legal Templates & Forms (_Biểu mẫu pháp lý_) (2 Operations)

| Method & Path         | Purpose                                                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /templates`      | Search official Vietnamese Legal Templates & Forms by keyword (`q`), `domain`, `source_type`, `status`, and `as_of_date`                     |
| `GET /templates/{id}` | Retrieve full template detail (`proc:`/`app:` ID), `preview_text`, official `*.gov.vn`/`vbpl.vn`/`quochoi.vn` URLs, and linked `legal_bases` |

***

## Ready-to-Import API Collections & Sandbox

* **Postman, Insomnia & Bruno Collections + 5 Real-World Scenario Packs:** Download directly from [`collections/` on GitHub](../../../../collections).
* **Interactive Client-Side Sandbox Explorer:** Test all REST routes and MCP tools in the browser at [https://dos.github.io/Luat/](https://dos.github.io/Luat/).
