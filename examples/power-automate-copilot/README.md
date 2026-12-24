# Microsoft Power Automate Custom Connector & M365 Copilot Declarative Agent Starter

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency **Microsoft Power Automate Custom Connector** (OpenAPI 2.0) and **Microsoft 365 Copilot Declarative Agent** (Declarative Agent `v1.2` + API Plugin `v2.2` + OpenAPI `3.0.3`) starter targeting the canonical DOS Legal Public API v1 at **`https://api.dos.ai/v1/law`**.

Designed for Vietnamese enterprise **legal, HR, finance, and import/export compliance teams** running Microsoft 365 (SharePoint, Microsoft Teams, Power Automate, and M365 Copilot).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

---

## Included Files

| File | Purpose |
|---|---|
| [`apiDefinition.swagger.json`](./apiDefinition.swagger.json) | Power Automate Custom Connector **OpenAPI 2.0 (Swagger 2.0)** definition pinned to `https://api.dos.ai/v1/law` (10 read-only operations) |
| [`apiProperties.json`](./apiProperties.json) | Power Automate Custom Connector connection metadata (`securestring` masked `Authorization` header for `Bearer dos_sk_...`) |
| [`declarativeAgent.json`](./declarativeAgent.json) | Microsoft 365 Copilot **Declarative Agent `v1.2`** manifest with anti-hallucination, VBHN primary-source, DVCQG provenance, and fail-closed drift instructions |
| [`ai-plugin.json`](./ai-plugin.json) | Microsoft 365 Copilot **API Plugin `v2.2`** manifest using `ApiKeyPluginVault` (`${{DOS_LAW_API_KEY_REGISTRATION_ID}}`) |
| [`openapi-copilot.json`](./openapi-copilot.json) | Microsoft 365 Copilot **OpenAPI 3.0.3** specification matching all 10 read-only operations in `apiDefinition.swagger.json` and `docs/openapi-v1.yaml` |
| [`flows/sharepoint-contract-approval.flow.example.json`](./flows/sharepoint-contract-approval.flow.example.json) | Reference SharePoint & Microsoft Teams fail-closed compliance approval flow |
| [`src/validator.mjs`](./src/validator.mjs) | Zero-dependency Node.js ESM manifest validator and fail-closed compliance guardrail helpers |
| [`test/`](./test/) | Offline Node.js unit test suite (zero network calls, zero external dependencies) |

---

## 10 Read-Only Operations (`https://api.dos.ai/v1/law`)

All operations are strictly **read-only** (no write/delete endpoints, strictly server-bound tenant isolation) and mirror canonical `docs/openapi-v1.yaml`:

| Area | `operationId` | HTTP Route | Purpose |
|---|---|---|---|
| **Citation Verification** | `verifyCitation` | `POST /citations/verify` | Verify that a legal claim and cited Vietnamese document/article exist, are effective on `as_of_date`, and support the claim |
| **Point-in-Time Effectiveness** | `checkEffectiveness` | `POST /effectiveness` | Deterministic validity check (`effective`, `amended`, `expired`, `not_yet_effective`) for a canonical URI |
| **Legal Research & VBHN Audit** | `searchLaws` | `POST /search` | Hybrid bitemporal search with `doc_type` (all 28 codes/aliases including `vbhn`), `scope`, `province`, `status`, and `as_of_date` |
| **Exact Clause Lookup** | `getArticle` | `GET /article` | Fetch exact article/clause text by canonical ELI/AKN `node_uri` with hierarchy breadcrumbs |
| **Consolidated View (VBHN)** | `getLawAsOf` | `GET /as-of` | Reconstruct point-in-time consolidated text labeled `synthesized` or `official_consolidated` with `official_source_disclaimer` |
| **Temporal Graph Traversal** | `getRelatedLaws` | `POST /related` | Trace amending, replacing, repealing, guiding, and implementing statutory instruments (required for VBHN primary-source checks) |
| **HS/FTA Tariff Search** | `searchHsCodes` | `GET /hs-codes` | Search 2/4/6/8-digit Vietnam HS codes across all 21 canonical tariff regimes (`MFN`, `VAT`, `SCT`, `EVFTA`, `CPTPP`, `ATIGA`, `RCEP`, etc.) |
| **HS/FTA Tariff Detail** | `getHsCodeDetail` | `GET /hs-codes/{code}` | Fetch full HS hierarchy breadcrumb, children, active MFN/FTA/VAT/SCT rates, C/O form (`EUR.1`, `Form D`), and Decree provenance |
| **DVCQG TTHC Search** | `searchProcedures` | `GET /procedures` | Search 7,145 official Vietnamese Administrative Procedures from `https://dichvucong.gov.vn/` with drift indicators |
| **DVCQG TTHC Detail** | `getProcedure` | `GET /procedures/{codeOrSlug}` | Fetch full dossier checklist, fees, `https://dichvucong.gov.vn/` `source_url`, and deterministic point-in-time legal-basis drift alerts |

---

## Mandatory Enterprise Guardrails

1. **Host Pinning (`https://api.dos.ai/v1/law`)**: Both `apiDefinition.swagger.json` (`host: "api.dos.ai"`, `basePath: "/v1/law"`, `schemes: ["https"]`) and `openapi-copilot.json` (`servers: [{ url: "https://api.dos.ai/v1/law" }]`) allow HTTPS traffic solely to the canonical DOS Legal gateway.
2. **Official DVCQG Provenance (`https://dichvucong.gov.vn/`)**: Procedure links are accepted as official DVCQG provenance only when `source_url` begins with `https://dichvucong.gov.vn/`.
3. **Fail-Closed Legal-Basis Drift Gate**: Whenever `getProcedure` returns `has_drift_alert: true` or any entry in `legal_bases` reports `drift_alert: true` or a non-`effective` status (`expired`, `partially_repealed`, `amended`, `not_yet_effective`), flows and Copilot **fail closed** (`HOLD_FOR_LEGAL_REVIEW`) and escalate to human legal counsel in Teams.
   - Example: Decree **`01/2021/NĐ-CP`** (Enterprise Registration) is **`expired`** and replaced by Decree **`168/2025/NĐ-CP`** effective **`2025-07-01`**.
   - Official DVCQG sample codes used across this starter: **`1.001193`** (*Đăng ký khai sinh*) and **`1.004602`** (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*).
4. **VBHN (Văn bản hợp nhất) Primary-Source Check**: Consolidated texts (`doc_type: "vbhn"` / `van_ban_hop_nhat`, `/vbhn/` URIs, or `consolidation_type: "synthesized" | "official_consolidated"`) are reference consolidations only. Copilot and approval flows flag VBHN citations and require verifying the underlying primary statutory acts and amending decrees via `getRelatedLaws` + `checkEffectiveness`.
5. **No Hardcoded Secrets**: Power Automate masks the API key via `apiProperties.json` (`securestring`, `clearText: false`); M365 Copilot uses `ApiKeyPluginVault` (`${{DOS_LAW_API_KEY_REGISTRATION_ID}}`).

---

## Setup Guide

### 1. Deploy the Power Automate Custom Connector

#### Option A — Power Platform CLI (`paconn`)

```bash
cd examples/power-automate-copilot
paconn login
paconn create --api-prop apiProperties.json --api-def apiDefinition.swagger.json
```

#### Option B — Power Automate Maker Portal

1. Open [https://make.powerautomate.com](https://make.powerautomate.com) → **Custom connectors** → **+ New custom connector** → **Import an OpenAPI file**.
2. Upload [`apiDefinition.swagger.json`](./apiDefinition.swagger.json).
3. Under **Security**, confirm **API Key** (`Header`, parameter name `Authorization`).
4. Save the connector, create a connection using your unified DOS.AI key formatted as `Bearer dos_sk_...` (from [https://luat.app/api-mcp](https://luat.app/api-mcp)), and wire actions into your SharePoint/Teams approval flow (see [`flows/sharepoint-contract-approval.flow.example.json`](./flows/sharepoint-contract-approval.flow.example.json)).

### 2. Deploy the Microsoft 365 Copilot Declarative Agent

1. Copy `declarativeAgent.json`, `ai-plugin.json`, and `openapi-copilot.json` into your Microsoft 365 Agents Toolkit (Teams Toolkit) `appPackage/` folder and reference `declarativeAgent.json` inside your app `manifest.json` (`copilotAgents.declarativeAgents`).
2. Register your raw `dos_sk_...` API key (without the `Bearer ` prefix — because `openapi-copilot.json` declares `type: http, scheme: bearer`, Microsoft 365 Copilot prepends `Bearer ` automatically; keep the `Bearer ` prefix only in the Power Automate connection above) in the **Microsoft 365 Developer Portal → Tools → API key registration** (Target URL: `https://api.dos.ai/v1/law`, Auth Type: `Bearer Token`).
3. Set `DOS_LAW_API_KEY_REGISTRATION_ID` in your Teams Toolkit environment file so `${{DOS_LAW_API_KEY_REGISTRATION_ID}}` resolves to your vault registration ID at package build time.
4. Sideload or publish the app package to your Microsoft 365 tenant and test the built-in conversation starters in M365 Copilot.

### 3. Run Offline Validation & Unit Tests

```bash
cd examples/power-automate-copilot
npm run validate
npm test
```

---

## License

Apache-2.0 — see repository [`LICENSE`](../../LICENSE).
