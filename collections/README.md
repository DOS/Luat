# API Client Collections (`api.dos.ai/v1/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Ready-to-import **Postman**, **Insomnia**, and **Bruno** collections generated deterministically from [`docs/openapi-v1.yaml`](../docs/openapi-v1.yaml) (all **37 REST v1 operations** plus **`GET /openapi.json`** = **38 endpoint requests** across 6 domain folders, plus **9 end-to-end Vietnamese legal workflow scenario packs** = **36 scenario requests** under `Scenarios`).

---

## Included Collections

| Client | File / Directory | Format | Environment / Variables |
|---|---|---|---|
| **Postman** | [`postman/law-dos-ai-v1.postman_collection.json`](./postman/law-dos-ai-v1.postman_collection.json) | Postman Collection v2.1.0 | Collection variables `base_url` (`https://api.dos.ai/v1/law`) and `api_key` (empty placeholder) |
| **Insomnia** | [`insomnia/law-dos-ai-v1.insomnia.json`](./insomnia/law-dos-ai-v1.insomnia.json) | Insomnia Export v4 | `Base Environment` with `base_url` (`https://api.dos.ai/v1/law`) and `api_key` (empty placeholder) |
| **Bruno** | [`bruno/`](./bruno/bruno.json) | Git-native `.bru` collection + `bruno.json` | [`bruno/environments/production.bru`](./bruno/environments/production.bru) (`base_url`, secret `api_key`) |

---

## Quick Import & Setting `api_key`

All collections default `base_url` to `https://api.dos.ai/v1/law` and leave `api_key` empty/secret so no credentials are ever stored in Git.

### 1. Postman
1. Open Postman → **Import** → drop [`postman/law-dos-ai-v1.postman_collection.json`](./postman/law-dos-ai-v1.postman_collection.json) (or paste its raw GitHub file URL).
2. Open the imported **DOS Legal Core API (api.dos.ai/v1/law / Luat.app)** collection → **Variables** tab.
3. Keep `base_url` as `https://api.dos.ai/v1/law`, paste your `dos_sk_...` key into the **Current value** column of `api_key`, and save. (Using **Current value** keeps your key local to your Postman session.)
4. Run **Discovery → Get OpenAPI Spec** (unauthenticated) or any `/v1/law/*` request.

### 2. Insomnia
1. Open Insomnia → **Create / Import** → **From File** and select [`insomnia/law-dos-ai-v1.insomnia.json`](./insomnia/law-dos-ai-v1.insomnia.json).
2. Open **Base Environment** in the top-left environment switcher.
3. Confirm `base_url` is `https://api.dos.ai/v1/law` and set `api_key` to your `dos_sk_...` key (or create a private sub-environment overriding `api_key`).
4. Every `/v1/law/*` request automatically injects `Authorization: Bearer {{ _.api_key }}`, while **Discovery → Get OpenAPI Spec** sends no auth header.

### 3. Bruno (Desktop App & CLI)
1. Open Bruno → **Open Collection** → select the [`collections/bruno`](./bruno/bruno.json) folder directly from your clone.
2. Select the **`production`** environment in the top-right dropdown (`environments/production.bru`).
3. Click **Configure** on `production` and paste your `dos_sk_...` key into the secret **`api_key`** field (stored locally in Bruno's encrypted secret store — never written back into Git).
4. Or run from the terminal with Bruno CLI:
   ```bash
   bru run --env production --env-var api_key="dos_sk_<your_key>"
   ```

---

## Domain Folders & Endpoint Coverage (38 Requests)

| Folder | Endpoints | Auth & Tier Notes |
|---|---|---|
| **Discovery** | `GET /v1/law/openapi.json` (`{{base_url}}/openapi.json`) | Public (unauthenticated OpenAPI 3.1.0 discovery) |
| **Laws & Bitemporal** | `POST /v1/law/search`, `GET /v1/law/article`, `GET /v1/law/as-of`, `POST /v1/law/effectiveness`, `POST /v1/law/compare`, `POST /v1/law/related`, `POST /v1/law/recent-changes`, `GET /v1/law/catalog`, `GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`, `GET /v1/law/templates`, `GET /v1/law/templates/{id}`, `GET /v1/law/templates/{id}/docx`, `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate`, `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Bearer `{{api_key}}` — Free & Paid tiers |
| **Citations & Wiki** | `POST /v1/law/wiki/topics`, `GET /v1/law/wiki/topics/{slug}`, `POST /v1/law/citations/verify` | Bearer `{{api_key}}` — Free & Paid tiers |
| **Compliance & Watch** | `POST /v1/law/compliance/obligations`, `POST /v1/law/compliance/impact`, `POST /v1/law/watch/subscriptions`, `GET /v1/law/watch/subscriptions`, `DELETE /v1/law/watch/subscriptions/{id}` | Bearer `{{api_key}}` — Paid tier (mutations require non-viewer org role) |
| **Feedback & Annotations** | `POST /v1/law/feedback`, `GET /v1/law/annotations`, `POST /v1/law/annotations`, `DELETE /v1/law/annotations/{id}` | Bearer `{{api_key}}` — Paid tier (mutations require non-viewer org role) |
| **Business Risk & Entitlements** | `GET /v1/law/entitlements`, `POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check`, `GET /v1/law/risk/watchlist`, `POST /v1/law/risk/watchlist`, `DELETE /v1/law/risk/watchlist/{id}`, `POST /v1/law/risk/corrections` | Bearer `{{api_key}}` — `GET /entitlements` Free & Paid; `/risk/*` Paid tier (POST JSON only; mutations require write role) |

> **Notes on optional query parameters & security:**
> - Optional query parameters without active defaults (such as `locale` on `/v1/law/as-of`, `as_of_date`/`status`/`issuer`/`year`/`scope`/`province` on `/v1/law/catalog`, and `include_stale` on `/v1/law/wiki/topics/{slug}`) are included in each collection as disabled examples so requests succeed immediately and can be toggled on in one click. Note that `province` cannot be combined with `scope=central` (HTTP 400).
> - **Tenant isolation (`tenant_org_id`):** Organization ownership is always derived server-side from your `dos_sk_...` API key or `DOS.Me` SSO JWT (see [`docs/authentication.md`](../docs/authentication.md)). Never include `tenant_org_id` in `POST /v1/law/watch/subscriptions` or any request payload.
> - **Secret hygiene:** Never commit real `dos_sk_...` keys into `collections/` or any repository file.

---

## End-to-End Vietnamese Legal Scenario Packs (`Scenarios/`, 36 Requests)

Alongside the 6 OpenAPI domain folders, every collection includes a **`Scenarios`** folder (`collections/bruno/scenarios/`) with **9 ready-to-run real-world workflow packs** (4 sequential steps each) demonstrating bitemporal point-in-time queries, citation verification, compliance rules, Legal Watch webhooks, Business Risk audits, HS/FTA customs tariffs, DVCQG TTHC drift checks, Real Estate & FinTech/AML compliance, and Healthcare/Cosmetics & E-Commerce Platform Tax workflows:

| Scenario Pack | Domain Focus | Sequential API Workflow | Tier & Notes |
|---|---|---|---|
| **1. VAT & Tax Rate Transitions 2025 → 2026 (`Thuế GTGT`)** | VAT law & 2025–2026 transition (`48/2024/QH15`) | `POST /search` → `GET /as-of` → `POST /compare` → `POST /citations/verify` | Free & Paid tiers (`as_of_date`: `2026-01-01`, diff `2025-01-01` → `2026-01-01`) |
| **2. E-Invoice & Accounting Compliance (`Hóa đơn điện tử`)** | POS e-invoices (`vn/nd/2020/123-nd-cp/art-10/cl-2`) | `GET /article` → `POST /effectiveness` → `POST /related` → `POST /compliance/obligations` | Steps 1–3 Free & Paid; Step 4 (`checkObligations`) Paid tier (`period_ym`: `2026-07`) |
| **3. Labor & Social Insurance HR Check (`Lao động & BHXH`)** | Mandatory SI & labor contracts (`41/2024/QH15`) | `POST /search` → `POST /wiki/topics` (`get_wiki_topic`) → `POST /effectiveness` → `POST /citations/verify` | Free & Paid tiers (`as_of_date`: `2026-01-01`; Wiki discovery verified against primary clause) |
| **4. Legal Watch & Change Monitoring (`Theo dõi biến động pháp luật`)** | Regulatory watch & webhook lifecycle | `POST /recent-changes` → `POST /watch/subscriptions` → `GET /watch/subscriptions` → `DELETE /watch/subscriptions/{id}` | Step 1 Free & Paid; Steps 2–4 Paid tier (non-viewer role for mutations; uses `https://example.com/webhooks/dos-law` placeholder) |
| **5. Business Risk & Invoice Vendor Audit (`Rủi ro doanh nghiệp & Hóa đơn`)** | Taxpayer registration & e-invoice vendor risk | `GET /entitlements` → `POST /risk/lookup` → `POST /risk/invoice-check` → `POST /risk/watchlist` | Step 1 Free & Paid; Steps 2–4 Paid tier (Step 4 requires write role) |
| **6. Import/Export HS Code & FTA Tariff Comparison (`Mã HS & Thuế quan FTA`)** | HS nomenclature, MFN/EVFTA/ATIGA landed cost & Decree `26/2023/NĐ-CP` provenance | `GET /hs-codes` → `GET /hs-codes/{code}` → `POST /hs-codes/calculate` → `POST /citations/verify` | Free & Paid tiers (`as_of`: `2026-01-01`, HS `09012110`, EVFTA vs MFN comparison). *Not legal advice, not tax advice, and not professional advice.* |
| **7. Administrative Procedures & Legal-Basis Drift Audit (`Thủ tục hành chính TTHC`)** | DVCQG procedures (`https://dichvucong.gov.vn/`), dossier checklists, fees & linked VBQPPL drift audit (`59/2020/QH14`) | `GET /procedures` → `GET /procedures/{codeOrSlug}` → `POST /effectiveness` → `POST /citations/verify` | Free & Paid tiers (`as_of_date`: `2026-01-01`, procedure `1.000123`, Law on Enterprises `59/2020/QH14`). *Not legal advice, not tax advice, and not professional advice.* |
| **8. Vietnam Real Estate & FinTech/AML Compliance (`Bất động sản & Thanh toán AML`)** | Land Law (`31/2024/QH15`), Real Estate Business Law (`29/2023/QH15`), AML Law (`14/2022/QH15`) & Cashless Payments (`52/2024/NĐ-CP`) | `POST /citations/verify` → `POST /effectiveness` → `POST /compliance/impact` → `POST /risk/lookup` | Steps 1–2 Free & Paid; Steps 3–4 Paid tier (`date_a`: `2024-01-01` ≤ `date_b`: `2026-07-01`, `as_of_date`: `2026-07-01`, POST JSON MST lookup). *Not legal advice, not tax advice, and not professional advice.* |
| **9. Vietnam Healthcare/Cosmetics DVCQG & E-Commerce Tax (`Y tế/Mỹ phẩm & Thuế TMĐT`)** | Cosmetics/Food/Medical Device regulations (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`), canonical `#545` DVCQG codes (`2.002043` Enterprise / `1.001193` Birth / `1.004602` International Travel) & E-Commerce Platform Tax (`252/2026/NĐ-CP` Ch. III Art. 44 effective `2026-07-01`, replacing historical `< 2026-07-01` `117/2025/NĐ-CP`, alongside E-Commerce Law `122/2025/QH15` & Decree `248/2026/NĐ-CP` Art. 53 transition through `2027-06-30`) | `GET /procedures/{codeOrSlug}` → `GET /hs-codes/{code}` → `POST /citations/verify` → `POST /risk/invoice-check` | Steps 1–3 Free & Paid; Step 4 Paid tier (`as_of_date`: `2026-07-01`, procedure `2.002043`, HS `33049930`, `5,000,000 VND` cashless check). *Not legal advice, not medical advice, not tax advice, and not professional advice.* |

> **Running a scenario pack:**
> - **Postman:** Select any subfolder under **Scenarios** and click **Run folder** in Collection Runner. In Scenario 4, Step 2 automatically stores `subscription_id` in the `watch_subscription_id` collection variable so Step 4 deletes the newly created subscription (replace `https://example.com/webhooks/dos-law` in Step 2 with your HTTPS webhook endpoint before running live).
> - **Insomnia:** Run steps `01` → `04` inside the target subfolder under **Scenarios**. In Scenario 4, update `watch_subscription_id` in **Base Environment** with the `subscription_id` returned by Step 2 or Step 3 before running Step 4.
> - **Bruno CLI:** Run a single scenario folder directly (Step 2 of Scenario 4 captures `watch_subscription_id` via `vars:post-response` for Step 4 cleanup):
>   ```bash
>   bru run scenarios/01-vat-tax-transitions --env production --env-var api_key="dos_sk_<your_key>"
>   ```
>   *(Before running Scenario 4 against a live Paid-tier key, replace `https://example.com/webhooks/dos-law` in Step 2 with your HTTPS webhook endpoint.)*

---

## Regenerating & Verifying OpenAPI v1 Parity

All files under `collections/postman/`, `collections/insomnia/`, and `collections/bruno/` are generated deterministically by [`scripts/generate-collections.mjs`](../scripts/generate-collections.mjs) from [`docs/openapi-v1.yaml`](../docs/openapi-v1.yaml):

```bash
# Regenerate all 3 collections from docs/openapi-v1.yaml
node scripts/generate-collections.mjs

# Verify zero drift against docs/openapi-v1.yaml (runs in CI via validate-specs.mjs)
node scripts/generate-collections.mjs --check

# Full spec, collection parity, and secret hygiene validation
node scripts/validate-specs.mjs
```
