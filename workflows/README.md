# Legal & No-Code Automation Templates (`n8n`, `Make.com`, `Zapier`, `GitHub Actions`, `GitLab CI`, `Bitbucket Pipelines`, `Dify` & `Flowise`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Ready-to-import **n8n** workflow JSON blueprints, **Make.com** scenario blueprints, **Zapier** templates & Code by Zapier scripts, **GitHub Actions**, **GitLab CI**, and **Bitbucket Pipelines** reusable compliance workflows, **Dify** OpenAPI tool + Chatflow DSL templates, and **Flowise** Agentflow V2 + Custom Tool bundles connecting directly to the unified DOS Legal Core REST API at **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)** and Streamable HTTP MCP (`https://api.dos.ai/mcp/law`) using a single `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai).

---

## What Is Included

| Platform | Asset | Purpose |
|---|---|---|
| **n8n** | [`n8n/law-search-and-verify.workflow.json`](./n8n/law-search-and-verify.workflow.json) | Accepts a Manual or Webhook Vietnamese legal query, calls `POST https://api.dos.ai/v1/law/search`, verifies the top retrieved citation via `POST https://api.dos.ai/v1/law/citations/verify`, and formats a grounded Vietnamese summary with Canonical URIs and official links. |
| **n8n** | [`n8n/legal-watch-webhook-alert.workflow.json`](./n8n/legal-watch-webhook-alert.workflow.json) | Receives DOS Legal Watch webhook deliveries (`rawBody: true`), verifies `X-DOS-Legal-Timestamp` (±300s replay window), `X-DOS-Legal-Delivery-Id` (UUID + deduplication), and constant-time `X-DOS-Legal-Signature` (`v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>`), then formats Vietnamese alerts for Telegram, Slack, and Email. |
| **n8n** | [`n8n/regulatory-impact-and-precedents-watch.workflow.json`](./n8n/regulatory-impact-and-precedents-watch.workflow.json) | Verifies Legal Watch HMAC-SHA256 webhooks, enriches changes with `POST /v1/law/compliance/impact` (strict VBHN vs operative amending act separation + `unmapped_text_change` fail-closed warning) and `GET /v1/law/case-law` (validating official `https://anle.toaan.gov.vn/` URLs), and routes alerts to Slack, Telegram, Zalo OA, or Email ([Guide](./n8n/README.md)). |
| **n8n** | [`n8n/invoice-vendor-risk-webhook.workflow.json`](./n8n/invoice-vendor-risk-webhook.workflow.json) | ERP/e-invoice webhook payment gate validating Vietnamese MST/CCCD syntax, routing to `POST /v1/law/risk/invoice-check` or `POST /v1/law/risk/lookup`, and failing closed (`HOLD`, `block_payment: true`) on invalid MST, HIGH/CRITICAL risk, or upstream non-2xx errors ([Guide](./n8n/README.md)). |
| **n8n (22-Tool MCP)** | [`n8n/mcp-22tools/`](./n8n/mcp-22tools/) (`dos-law-mcp-22tools-connector.json` + 4 workflows: `hs-fta-customs-co-comparison`, `tthc-dvcqg-drift-monitor`, `einvoice-mst-preposting-risk-gate`, `regulatory-impact-precedents-templates`) | Full 22-Tool `MCP 2025-03-26` + REST v1 parity blueprints for HS/FTA customs & C/O comparison, DVCQG TTHC & `#545` drift monitoring, E-Invoice/MST pre-posting risk gate (Law `48/2024/QH15` `5,000,000 VND`), and Regulatory Impact/Precedents/Templates with n8n 2.x Header Auth guidance ([Guide](./n8n/README.md)). |
| **Make.com** | [`make/law-search-and-verify.blueprint.json`](./make/law-search-and-verify.blueprint.json) | Importable Make.com scenario calling `POST /v1/law/search`, gating on `confidence != "insufficient_evidence"`, verifying the top citation via `POST /v1/law/citations/verify` (`supported` / `partially_supported`), and failing closed on missing queries or unverified citations. |
| **Make.com** | [`make/legal-watch-webhook-alert.blueprint.json`](./make/legal-watch-webhook-alert.blueprint.json) | Make.com Legal Watch webhook scenario (`getHeaders` + `jsonPassThrough`) verifying `X-DOS-Legal-Timestamp` (±300s) and `X-DOS-Legal-Signature` HMAC-SHA256 before routing Vietnamese alerts to Telegram, Slack, or Email ([Guide](./make/README.md)). |
| **Make.com** | [`make/regulatory-impact-and-precedents-watch.blueprint.json`](./make/regulatory-impact-and-precedents-watch.blueprint.json) | Make.com Legal Watch scenario verifying HMAC-SHA256 + replay window, enriching with `POST /v1/law/compliance/impact` and `GET /v1/law/case-law` (`handleErrors: false`), and formatting Vietnamese compliance & precedent alerts ([Guide](./make/README.md)). |
| **Make.com** | [`make/invoice-vendor-risk-check.blueprint.json`](./make/invoice-vendor-risk-check.blueprint.json) | Make.com ERP invoice payment gate validating Vietnamese MST + ISO invoice date, calling `POST /v1/law/risk/invoice-check` (`handleErrors: false`), and routing PASS vs fail-closed HOLD responses + finance alerts ([Guide](./make/README.md)). |
| **Make.com (22-Tool MCP)** | [`make/dos-law-mcp-22tools-connector.blueprint.json`](./make/dos-law-mcp-22tools-connector.blueprint.json), [`make/legal-templates-and-version-compare.blueprint.json`](./make/legal-templates-and-version-compare.blueprint.json) | Full 22-Tool `MCP 2025-03-26` Streamable HTTP connector & legal templates/precedents/version-compare blueprints with fail-closed gates, VBHN separation, and `.gov.vn`/`anle.toaan.gov.vn` provenance verification ([Guide](./make/README.md)). |
| **Zapier** | [`zapier/legal-watch-precedents-zap.json`](./zapier/legal-watch-precedents-zap.json) + [`code-steps/verify-webhook-and-enrich.js`](./zapier/code-steps/verify-webhook-and-enrich.js) | Zapier Catch Raw Hook + Code by Zapier workflow verifying HMAC-SHA256 + ±300s replay guard, enriching via `POST /v1/law/compliance/impact` (VBHN separation) and `GET /v1/law/case-law` (`anle.toaan.gov.vn` filter), and sending Slack/Email alerts ([Guide](./zapier/README.md)). |
| **Zapier** | [`zapier/invoice-vendor-risk-zap.json`](./zapier/invoice-vendor-risk-zap.json) + [`code-steps/check-invoice-vendor-risk.js`](./zapier/code-steps/check-invoice-vendor-risk.js) | Zapier ERP/Sheets invoice & vendor risk gate strictly calling `POST /v1/law/risk/invoice-check` or `POST /v1/law/risk/lookup` (never GET), handling `issued_before_notice`, and failing closed (`HOLD`) on invalid MST, HIGH/CRITICAL risk, or API errors ([CLI Schema](./zapier/dos-law-zapier-cli-schema.json)). |
| **GitHub Actions** | [`github-actions/weekly-legal-watch-digest.yml`](./github-actions/weekly-legal-watch-digest.yml) | Scheduled weekly CI workflow using [`DOS/Luat/actions/legal-watch-digest@v0.53.0`](../actions/legal-watch-digest/README.md) to monitor Canonical URIs for effectiveness changes, regulatory impact, and Án lệ TANDTC, opening/updating a GitHub Issue on changes ([Guide](./github-actions/README.md)). |
| **GitHub Actions** | [`github-actions/pr-vendor-risk-and-citation-gate.yml`](./github-actions/pr-vendor-risk-and-citation-gate.yml) | PR compliance gate combining [`DOS/Luat/actions/audit-citations@v0.53.0`](../actions/audit-citations/README.md) and [`DOS/Luat/actions/vendor-risk-gate@v0.53.0`](../actions/vendor-risk-gate/README.md) with least-privilege `contents: read` permissions ([Guide](./github-actions/README.md)). |
| **GitLab CI** | [`gitlab-ci/legal-citation-audit.yml`](./gitlab-ci/legal-citation-audit.yml), [`vendor-risk-gate.yml`](./gitlab-ci/vendor-risk-gate.yml), [`legal-watch-digest.yml`](./gitlab-ci/legal-watch-digest.yml) | Reusable GitLab CI compliance templates + zero-dep Node.js 20+ ESM runner (`node:22-alpine`, `@dos.ai/law@0.53.0`) for fail-closed legal citation, TTHC/HS, invoice vendor risk gates, and scheduled Legal Watch digests ([Guide](./gitlab-ci/README.md)). |
| **Bitbucket Pipelines** | [`bitbucket-pipelines/bitbucket-pipelines.yml`](./bitbucket-pipelines/bitbucket-pipelines.yml) | Bitbucket Pipelines legal compliance gates + zero-dep Node.js 20+ ESM runner (`node:22-alpine`, `@dos.ai/law@0.53.0`) emitting **Bitbucket Code Insights** JSON (`report` + `annotations`) for citations, TTHC/HS, and vendor risk ([Guide](./bitbucket-pipelines/README.md)). |
| **Dify** | [`dify/dos-law-openapi-tool.yaml`](./dify/dos-law-openapi-tool.yaml) | Trimmed **OpenAPI 3.0.3** specification (10 read-only core operations) built specifically for Dify Custom API Tool import. |
| **Dify** | [`dify/vn-legal-assistant.dsl.yml`](./dify/vn-legal-assistant.dsl.yml) | Importable Dify Chatflow (`advanced-chat`) DSL for a citation-grounded Vietnamese legal research assistant with fail-safe refusal when evidence is insufficient ([Guide](./dify/README.md)). |
| **Dify (22-Tool MCP)** | [`dify/dos-law-openapi-22tools.yaml`](./dify/dos-law-openapi-22tools.yaml), [`dify/dos-law-mcp-22tools-connector.yaml`](./dify/dos-law-mcp-22tools-connector.yaml) + 4 DSLs (`hs-fta-customs-co-workflow`, `tthc-dvcqg-drift-monitor`, `einvoice-mst-risk-gate`, `regulatory-impact-precedents-templates`) | Full 22-Tool `MCP 2025-03-26` + REST v1 parity OpenAPI/MCP connector & 4 Dify workflow DSLs covering HS/FTA Customs & C/O, DVCQG TTHC & `#545` drift monitoring, E-Invoice/MST pre-posting risk gate, and Regulatory Impact/Precedents/Templates with `ApiToolProvider.id` rebinding docs ([Guide](./dify/README.md)). |
| **Flowise** | [`flowise/vn-legal-agentflow.json`](./flowise/vn-legal-agentflow.json) | Importable **Flowise Agentflow V2** graph (`Start` → `/v1/law/search` precheck → binary `Condition` gate → `Agent` wired to Streamable HTTP MCP `https://api.dos.ai/mcp/law` or `DirectReply` fail-closed refusal). |
| **Flowise** | [`flowise/dos-law-custom-tools.json`](./flowise/dos-law-custom-tools.json) | Importable Flowise Custom Tool bundle (`search_laws`, `verify_citation`, `check_effectiveness`, `get_law_as_of`) targeting `https://api.dos.ai/v1/law` via `DOS_API_KEY` ([Guide](./flowise/README.md)). |
| **Flowise (22-Tool MCP)** | [`flowise/dos-law-mcp-22tools-agentflow.json`](./flowise/dos-law-mcp-22tools-agentflow.json), [`flowise/dos-law-custom-tools-22tools.json`](./flowise/dos-law-custom-tools-22tools.json) | Full 22-Tool `MCP 2025-03-26` Agentflow V2 graph + 22-Tool REST v1 Custom Tools bundle covering HS/FTA tariffs, DVCQG TTHC drift, e-invoice/MST risk, templates, precedents, and regulatory impact with fail-closed refusal & provenance guards ([Guide](./flowise/README.md)). |

> **Looking for Spreadsheets?** See [`examples/google-sheets/`](../examples/google-sheets/README.md) for Google Sheets formulas (`=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH`) and [`examples/excel-office-scripts/`](../examples/excel-office-scripts/README.md) for Microsoft Excel Office Scripts (`.osts`) + Power Automate workflows.

---

## Quick Setup: n8n

### 1. Search & Citation Verify Workflow (`law-search-and-verify.workflow.json`)
1. In n8n, open **Workflows → Add workflow → Import from File** and select [`n8n/law-search-and-verify.workflow.json`](./n8n/law-search-and-verify.workflow.json).
2. Create one **Header Auth** credential in n8n:
   - **Name:** `DOS Law API Key (Bearer)`
   - **Header Name:** `Authorization`
   - **Value:** `Bearer dos_sk_<your_key>`
3. Select this credential on both **DOS Law Search (`POST /search`)** and **Verify Top Citation (`POST /citations/verify`)** nodes.
4. Click **Test workflow** (Manual Trigger) or send a `POST` request to the Webhook URL:
   ```json
   {
     "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
     "domains": ["tax", "einvoice"],
     "as_of_date": "2026-01-01",
     "limit": 5
   }
   ```

### 2. Legal Watch Webhook Alert Workflow (`legal-watch-webhook-alert.workflow.json`)
1. Import [`n8n/legal-watch-webhook-alert.workflow.json`](./n8n/legal-watch-webhook-alert.workflow.json).
2. Set the environment variable **`DOS_WEBHOOK_SECRET`** in your n8n runtime (the `signing_secret_once` returned when registering `POST https://api.dos.ai/v1/law/watch/subscriptions`, minimum 16 characters). Ensure n8n allows the `crypto` builtin module and `$env` access in Code nodes (`NODE_FUNCTION_ALLOW_BUILTIN=crypto`).
3. Keep **`Raw Body` (`rawBody: true`)** enabled on the **Legal Watch Webhook** node so HMAC verification runs against the exact unparsed HTTP request bytes.
4. Enable and configure your preferred notification node(s) (**Telegram**, **Slack**, or **Email** — disabled by default so the webhook receiver activates cleanly right away).
5. Activate the workflow and register the production HTTPS Webhook URL via [`POST /v1/law/watch/subscriptions`](../docs/authentication.md).

---

## Quick Setup: Dify

Follow the step-by-step instructions in [`dify/README.md`](./dify/README.md) to import [`dify/dos-law-openapi-tool.yaml`](./dify/dos-law-openapi-tool.yaml) and [`dify/vn-legal-assistant.dsl.yml`](./dify/vn-legal-assistant.dsl.yml).

---

## Quick Setup: Make.com

Follow [`make/README.md`](./make/README.md) ([Tiếng Việt](./make/README.vi.md)) to import any of the 6 blueprints (`law-search-and-verify`, `legal-watch-webhook-alert`, `regulatory-impact-and-precedents-watch`, `invoice-vendor-risk-check`, `dos-law-mcp-22tools-connector`, or `legal-templates-and-version-compare`) via **Make.com → More (`...`) → Import Blueprint**, configure your `dos_sk_...` Bearer header / webhook secret, and verify fail-closed routing.

---

## Quick Setup: Zapier

Follow [`zapier/README.md`](./zapier/README.md) ([Tiếng Việt](./zapier/README.vi.md)) to set up Catch Raw Hook + [`code-steps/verify-webhook-and-enrich.js`](./zapier/code-steps/verify-webhook-and-enrich.js) or [`code-steps/check-invoice-vendor-risk.js`](./zapier/code-steps/check-invoice-vendor-risk.js), or scaffold a custom Zapier CLI integration from [`zapier/dos-law-zapier-cli-schema.json`](./zapier/dos-law-zapier-cli-schema.json).

---

## Quick Setup: GitHub Actions

Follow [`github-actions/README.md`](./github-actions/README.md) ([Tiếng Việt](./github-actions/README.vi.md)) to drop [`weekly-legal-watch-digest.yml`](./github-actions/weekly-legal-watch-digest.yml) or [`pr-vendor-risk-and-citation-gate.yml`](./github-actions/pr-vendor-risk-and-citation-gate.yml) into `.github/workflows/` and configure `secrets.DOS_API_KEY`.

---

## Quick Setup: GitLab CI & Bitbucket Pipelines

- **GitLab CI:** Follow [`gitlab-ci/README.md`](./gitlab-ci/README.md) ([Tiếng Việt](./gitlab-ci/README.vi.md)) to include `legal-citation-audit.yml`, `vendor-risk-gate.yml`, or `legal-watch-digest.yml` via [`.gitlab-ci.example.yml`](./gitlab-ci/.gitlab-ci.example.yml) with masked `DOS_API_KEY` CI/CD variables.
- **Bitbucket Pipelines:** Follow [`bitbucket-pipelines/README.md`](./bitbucket-pipelines/README.md) ([Tiếng Việt](./bitbucket-pipelines/README.vi.md)) to adopt [`bitbucket-pipelines.yml`](./bitbucket-pipelines/bitbucket-pipelines.yml) with secured `DOS_API_KEY` repository variables and Bitbucket Code Insights JSON reports.

---

## Quick Setup: Flowise

Follow [`flowise/README.md`](./flowise/README.md) ([Tiếng Việt](./flowise/README.vi.md)) to set `DOS_API_KEY` (and `$vars.DOS_API_KEY`) and import [`flowise/dos-law-custom-tools-22tools.json`](./flowise/dos-law-custom-tools-22tools.json) / [`flowise/dos-law-mcp-22tools-agentflow.json`](./flowise/dos-law-mcp-22tools-agentflow.json) (or the starter [`flowise/dos-law-custom-tools.json`](./flowise/dos-law-custom-tools.json) and [`flowise/vn-legal-agentflow.json`](./flowise/vn-legal-agentflow.json)).

---

## Security & Secret Hygiene

- **Never commit real keys or webhook secrets:** Always store `dos_sk_...` in n8n Credentials, Make variables, Flowise `$vars.DOS_API_KEY` / environment variables, or Dify Custom Tool Bearer Auth and store `DOS_WEBHOOK_SECRET` in runtime/team secrets.
- **Server-bound tenant isolation:** `tenant_org_id` is always resolved server-side on `api.dos.ai` and is never exposed in workflow payloads.
- **Anti-hallucination guardrails:** The n8n, Make.com, Flowise, and Dify templates enforce `EvidencePack` grounding and fail closed when `confidence === "insufficient_evidence"`.
