# Automation, No-Code Workflows & Reusable GitHub Actions

Automate Vietnamese legal citation audits, Legal Watch webhook alerts, Supreme Court Precedent monitoring, and fail-closed e-invoice vendor risk gates across **4 No-Code platforms**, **AI workflow builders**, **3 reusable GitHub Actions**, and local **`pre-commit`** hooks.

---

## 1. No-Code & AI Workflow Templates (`workflows/`)

All importable blueprints live in [`workflows/` on GitHub](https://github.com/DOS/Luat/tree/main/workflows) and connect directly to `https://api.dos.ai/v1/law` and `https://api.dos.ai/mcp/law` using your unified `dos_sk_...` API key:

| Platform | Included Blueprints | Key Guardrails |
|---|---|---|
| **n8n** | `law-search-and-verify`, `legal-watch-webhook-alert`, `regulatory-impact-and-precedents-watch`, `invoice-vendor-risk-webhook` + **22-Tool `MCP 2025-03-26` pack (`workflows/n8n/mcp-22tools/`)**: `hs-fta-customs-co-comparison`, `tthc-dvcqg-drift-monitor`, `einvoice-mst-preposting-risk-gate`, `regulatory-impact-precedents-templates` | `rawBody: true` constant-time `HMAC-SHA256` + ±300s replay guard, VBHN separation, fail-closed `HOLD` on invalid MST / Law `48/2024/QH15` 5M VND cashless risk, `#545` TTHC drift alerts, and n8n 2.x Header Auth guidance |
| **Make.com** | `law-search-and-verify`, `legal-watch-webhook-alert`, `regulatory-impact-and-precedents-watch`, `invoice-vendor-risk-check` + **22-Tool `MCP 2025-03-26` pack (`workflows/make/`)**: `dos-law-mcp-22tools-connector`, `legal-templates-and-version-compare` | `handleErrors: false`, `jsonPassThrough` raw-body HMAC verification, 22-tool Streamable HTTP MCP routing, fail-closed `insufficient_evidence` & `HOLD` gates, VBHN separation & `.gov.vn`/`anle.toaan.gov.vn` provenance checks |
| **Zapier** | `legal-watch-precedents-zap` + `invoice-vendor-risk-zap` + Code by Zapier scripts + Zapier CLI schema | Catch Raw Hook HMAC-SHA256 verification, strict `POST /v1/law/risk/*` calls (never `GET`), `issued_before_notice` dossier handling |
| **Dify & Flowise** | **Dify:** **22-Tool `MCP 2025-03-26` + REST v1 pack** (`dos-law-openapi-22tools.yaml`, `dos-law-mcp-22tools-connector.yaml`, `vn-legal-assistant`, `hs-fta-customs-co-workflow`, `tthc-dvcqg-drift-monitor`, `einvoice-mst-risk-gate`, `regulatory-impact-precedents-templates` + `ApiToolProvider.id` rebinding guide) · **Flowise:** **22-Tool `MCP 2025-03-26` + REST v1 pack** (`dos-law-mcp-22tools-agentflow.json`, `dos-law-custom-tools-22tools.json`, plus starter `vn-legal-agentflow` & `dos-law-custom-tools`) | Pre-check `/v1/law/search`, `/v1/law/hs-codes`, `/v1/law/procedures`, and `/v1/law/risk/invoice-check` confidence, missing `triggering_notices`/`confirmed_signals` & independent TTHC `drift_alert` gates with fail-closed `DirectReply` / `HOLD` refusal when evidence is insufficient |
| **Microsoft Power Automate & M365 Copilot** | [`examples/power-automate-copilot/`](https://github.com/DOS/Luat/tree/main/examples/power-automate-copilot) (`apiDefinition.swagger.json`, `apiProperties.json`, `sharepoint-contract-approval.flow.example.json`, `declarativeAgent.json`) | 10 read-only operations schema-matched to canonical `docs/openapi-v1.yaml`, fail-closed citation/effectiveness/TTHC legal-basis drift gates, VBHN primary-source checks, and SharePoint contract approval routing |
| **Airtable Legal Register** | [`examples/airtable-legal-register/`](https://github.com/DOS/Luat/tree/main/examples/airtable-legal-register) (Node.js 20+ CLI + `scripts/airtable-scripting-extension.js`) | Canonical-key deduplication, incremental batch flush, fail-closed malformed-payload & SSRF guards syncing Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines |
| **Lark Base / Feishu Bitable Legal Register** | [`examples/lark-base-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/lark-base-legal-sync) (Node.js 20+ zero-dep ESM CLI) | `tenant_access_token` auth (`open.larksuite.com` / `open.feishu.cn`), canonical-key deduplication, DVCQG TTHC legal-basis drift alerts, fail-closed SSRF/secret guards, and `--offline` dry-run mode |
| **Confluence Cloud Legal Knowledge Base** | [`examples/confluence-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/confluence-legal-sync) (Node.js 20+ zero-dep ESM CLI) | Syncs Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines into Confluence Cloud (REST v2) storage-format XHTML pages with canonical-key dedup, legal-basis drift alerts, fail-closed SSRF/secret guards, and `--offline` mode |
| **Jira Cloud & Linear Legal Watch Sync** | [`examples/jira-linear-legal-sync/`](https://github.com/DOS/Luat/tree/main/examples/jira-linear-legal-sync) (Node.js 20+ zero-dep webhook server & batch CLI) | Constant-time `HMAC-SHA256` Legal Watch verification (±300s replay guard, bounded `delivery_id` dedup, bounded 413 drain, SSRF/secret redaction) creating/updating idempotent compliance tracking issues in Jira Cloud (REST v3) & Linear (GraphQL) |

---

## 2. 3 Reusable Composite GitHub Actions (`actions/`)

Drop deterministic Vietnamese legal compliance checks directly into your CI/CD pipelines:

| Action | Path | Purpose |
|---|---|---|
| **Audit Citations** | `DOS/Luat/actions/audit-citations@v0.49.0` | Scans Markdown, legal policies, and code for Canonical ELI/AKN URIs (plus opt-in `audit-procedures` for DVCQG TTHC codes/URLs and `audit-hs-codes` for 2/4/6/8-digit Vietnam HS codes) and verifies syntax (offline) or live effectiveness & citations via `api.dos.ai/v1/law` |
| **Legal Watch Digest** | `DOS/Luat/actions/legal-watch-digest@v0.49.0` | Scheduled workflow monitoring watched Canonical URIs for effectiveness changes, regulatory impact (`VBHN`-separated), *Án lệ TANDTC*, and watched DVCQG TTHC `procedure-codes` for legal-basis drift alerts, opening or updating a GitHub Issue on changes |
| **Vendor Risk Gate** | `DOS/Luat/actions/vendor-risk-gate@v0.49.0` | Pull-request compliance gate validating supplier MST manifests, e-invoice risk (`POST /v1/law/risk/invoice-check` / `lookup`), and opt-in HS/FTA tariff & DVCQG TTHC sub-license drift checks with least-privilege `contents: read` permissions |

Ready-to-copy workflow files (`weekly-legal-watch-digest.yml` and `pr-vendor-risk-and-citation-gate.yml`) are in [`workflows/github-actions/`](https://github.com/DOS/Luat/tree/main/workflows/github-actions). For **GitLab CI** (`legal-citation-audit.yml`, `vendor-risk-gate.yml`, `legal-watch-digest.yml`) and **Bitbucket Pipelines** (`bitbucket-pipelines.yml` emitting Bitbucket Code Insights JSON), see [`workflows/gitlab-ci/`](https://github.com/DOS/Luat/tree/main/workflows/gitlab-ci) and [`workflows/bitbucket-pipelines/`](https://github.com/DOS/Luat/tree/main/workflows/bitbucket-pipelines). For automated post-release multi-channel broadcasting via DOS Claw, see `scripts/announce-dosclaw-release.mjs` (`ENABLE_DOSCLAW_RELEASE_ANNOUNCE=true`) in [Multi-Registry Publishing Guide §3.9](../PUBLISHING.md#39-post-release-dos-claw-auto-announcer-opt-in).

---

## 3. Spreadsheets (Google Sheets & Microsoft Excel Office Scripts)

- **Google Sheets (`examples/google-sheets/`):** Custom Apps Script formulas (`Code.gs` + testable `sheets-core.mjs`): `=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH`, `=DOS_LAW_TEMPLATES` (official `.gov.vn` forms), `=DOS_LAW_CONTRACT_DOCX` (curated `.docx` contract links), plus full **HS/FTA Tariff (21 regimes)** & **DVCQG TTHC Legal-Basis Drift** parity (`=DOS_LAW_HS_TARIFF`, `=DOS_LAW_HS_SEARCH`, `=DOS_LAW_HS_DETAIL`, `=DOS_LAW_HS_CALCULATE`, `=DOS_LAW_TTHC`, `=DOS_LAW_TTHC_SEARCH`, `=DOS_LAW_PROCEDURES`, `=DOS_LAW_PROCEDURE_DETAIL`) with degraded/`no-store` no-cache guards and `Asia/Ho_Chi_Minh` defaults.
- **Microsoft Excel Office Scripts (`examples/excel-office-scripts/`):** `dos-law-excel.osts` (+ `dos-law-excel-core.mjs`) & Power Automate Secure Inputs flow (`power-automate-hs-tthc-flow.example.json`) for batch effectiveness, citation verification, official forms (`tra_cuu_bieu_mau`), curated `.docx` contracts (`hop_dong_mau`), **21-regime HS/FTA tariff & landed-cost batches** (`hs_search`, `hs_detail`, `hs_calculate`, `hs_tariff_batch`), and **DVCQG TTHC legal-basis drift audits** (`procedures_search`, `procedure_detail`, `procedures_batch`).

---

## 4. Local Pre-Commit Hook

Catch malformed Canonical URIs and expired legal references before code or compliance documents ever leave your workstation using `.pre-commit-hooks.yaml` (`dos-law-audit-citations` and `dos-law-audit-citations-strict`).

See the full setup guide in [Pre-Commit Citation Audit Hook](../pre-commit.md).
