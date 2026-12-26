# DOS Legal Open Ecosystem (`docs.luat.app`)

**Vietnamese Legal Intelligence Infrastructure for Humans, Enterprises & AI Agents.**

Welcome to the official English documentation hub for **[Luat.app](https://luat.app)** and the **DOS Legal Open Ecosystem (`DOS/Luat`, `v0.54.0`, `Apache-2.0`)**.

- **For Humans — [Luat.app](https://luat.app):** Free Vietnamese legal search portal with structured articles, point-in-time effectiveness timelines, version diffs, official Supreme People's Court Precedents (*Án lệ TANDTC*), Official Legal Templates & Forms (*Biểu mẫu pháp lý*), and Business & E-Invoice Vendor Risk verification.
- **For Developers & AI Agents — [api.dos.ai/v1/law](https://luat.app/api-mcp):** Unified DOS Gateway providing **REST API v1** (`https://api.dos.ai/v1/law`), **Streamable HTTP MCP** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`), and `HMAC-SHA256` signed Legal Watch webhooks — **1 unified base domain (`api.dos.ai`) + 1 `dos_sk_...` API key or 1-click `DOS.Me` OAuth 2.1**.

---

## Ecosystem at a Glance (`v0.54.0`)

| Surface | Coverage | Start Here |
|---|---|---|
| **REST API v1** | **37 REST operations across 34 paths** (`OpenAPI 3.1.0`) + **9 API Collection Scenario Packs (36 requests)** for Postman, Insomnia & Bruno | [REST API v1 Overview](ecosystem/rest-api-v1.md) |
| **Remote MCP Server** | **22 structured MCP tools** (`MCP 2025-03-26`, Streamable HTTP + `DOS.Me` OAuth 2.1) | [MCP Server Tool Reference](mcp-tools.md) |
| **Zero-Dependency SDKs** | **8 zero-dep SDKs** (TypeScript, Python, Go, PHP, .NET, Java/Kotlin, Rust, Ruby `dos-law` gem) + `dos-law-check` CLI across **7/7 SDKs** | [Zero-Dependency SDKs](ecosystem/sdks.md) |
| **AI Connectors & Agent Skills** | **20 Agent Skills** (`npx skills add DOS/Luat`), **17 local MCP clients** (incl. OpenCode, Goose, Continue.dev & Amazon Q Developer), Claude Code Plugin (**11 slash commands**), AI Rule Packs (**4 VN verticals**), OpenAI Apps, Gemini Extensions, **M365 Copilot Declarative Agent**, **Enterprise MCP Gateway Docker/K8s & Helm/Terraform Production Blueprint**, **22-Tool Streamable HTTP `MCP 2025-03-26` Conformance & Agent Guardrail Harness (`examples/mcp-conformance-harness/`)**, **Langfuse & Arize Phoenix Legal Citation Eval Adapter (`examples/eval-langfuse-phoenix/`)**, **DOS Claw / OpenClaw Legal Assistant & Release Broadcaster Blueprint** & **JetBrains IDEs MCP Kit** | [AI Connectors & Agent Skills](ecosystem/ai-connectors-and-skills.md) |
| **No-Code & CI/CD Automation** | **4 No-Code platforms** (**n8n, Dify, Make.com & Flowise 22-Tool `MCP 2025-03-26` + REST v1 parity** & Zapier), **Microsoft Power Automate Custom Connector**, **Airtable, Lark Base, Confluence & Jira/Linear Legal Sync Starters** + **3 reusable GitHub Actions** + **GitLab CI & Bitbucket Pipelines Legal Gate Templates** + **Opt-In DOS Claw Release Auto-Announcer** + `pre-commit` hook | [Automation & Workflows](ecosystem/automation-workflows.md) |
| **Full-Stack Web App Starters** | **5 Full-Stack Web Frameworks** (Next.js App Router, Nuxt 3/4 Nitro, SvelteKit 2, FastAPI, Django 5 — 6 canonical routes, server-only `DOS_API_KEY`, raw-body HMAC + replay cache, drop-in `adapters/*.example`) | [Full-Stack Web App Starters](ecosystem/web-starters.md) |
| **Mobile & Edge Runtime Starters** | **4 Mobile & Edge Platforms** (React Native / Expo, Flutter / Dart 3, Cloudflare Workers, Deno Deploy — zero-3P-dep Mobile BFF `dos_sk_` guards & pure Web Crypto `crypto.subtle` edge BFFs/webhooks) + **Zalo Mini App & Vietnam E-Commerce Seller Compliance Starter (`examples/zalo-miniapp-compliance/`)** | [Mobile & Edge Runtime Starters](ecosystem/mobile-and-edge.md) |
| **Interactive Walkthroughs & Sandboxes** | **Docs Portal Walkthroughs (5 scenarios)** & **Offline Inspectors** (incl. **Interactive Vietnam Vertical Compliance Playground `#vn-industry-compliance-playground`**, **Interactive Vietnam Statutory Legal, Tax & BHXH Deadline Calendar Explorer `#statutory-deadline-explorer`**, **Interactive Regulatory Impact Diff Playground `#regulatory-impact-playground`**, **Interactive DVCQG TTHC & `#545` Legal Basis Drift Explorer `#tthc-drift-explorer`**, **Interactive E-Invoice & 5M VND Cashless Vendor Risk Playground `#einvoice-risk-playground`**, **Interactive Legal AI Citation Faithfulness & Hallucination Checker `#citation-eval-playground`**, **Interactive HS/FTA Customs Duty & Tax Playground `#hs-fta-calculator`**, **Bitemporal Legal Timeline Visualizer `#bitemporal-timeline-inspector`**, **Free vs Paid 22-MCP Usage Planner `#api-usage-estimator`**, **Legal Watch Webhook Simulator `#webhook-simulator`** & Corporate Playbook Checker), **4 1-click StackBlitz/CodeSandbox templates** (`legal-search-ts`, `webhook-verifier-ts`, `mcp-agent-inspector` 22 tools, `templates-and-vbhn`), & **5 Playwright demo/video scripts** (incl. `05-hs-and-tthc` HS Tariff & TTHC Drift) | [Interactive Walkthroughs & Cloud Sandboxes](ecosystem/interactive-walkthroughs.md) |
| **Vietnam & Enterprise ERPs, Bots, Browser & IDE/Desktop** | **3 Vietnam ERPs** (Odoo VN, MISA AMIS, Bravo 8R3) + **MISA AMIS/Fast Accounting/Base.vn E-Invoice & MST Compliance Bridge (`examples/vn-accounting-einvoice-bridge/`)** + **SAP Business One & Oracle NetSuite**, **Vietnam Customs/HS/C/O Batch Checker (`examples/vn-customs-logistics-co-checker/`), Vietnam HR/Labor/BHXH 41/2024 Compliance (`examples/vn-hr-labor-bhxh-compliance/`), Google Drive/SharePoint Batch Legal Folder Auditor (`examples/cloud-drive-legal-folder-auditor/`), Vietnam Statutory `.ics` Deadline Calendar (`examples/vn-statutory-deadline-calendar/`), Vietnam Real Estate & Land Law `31/2024` (`examples/vn-real-estate-land-law-compliance/`), Vietnam FinTech, Payments `52/2024` & AML `14/2022` (`examples/vn-fintech-aml-payments-compliance/`), Vietnam Healthcare, Cosmetics & Medical Device DVCQG (`examples/vn-healthcare-cosmetics-dvcqg-compliance/`) & Vietnam E-Commerce Platform Tax (`252/2026`, `122/2025`/`248/2026` from `2026-07-01`; `117/2025` prior) (`examples/vn-ecommerce-platform-tax-compliance/`)**, **5 Chat Bots** (Telegram, Zalo OA, Slack/Lark, Discord, Microsoft Teams — all supporting `/bieumau` & `/hopdong`), **Word Add-in, Outlook & M365 Email Compliance Add-in (`examples/outlook-addin/`), Google Docs Add-on, Gmail Workspace Add-on, Standalone Contract Redline CLI, Notion, Airtable, Lark Base, Confluence & Jira/Linear Legal Sync Starters, Obsidian Legal Vault Auditor, Power Automate & M365 Copilot, Enterprise MCP Gateway Docker/K8s & Helm/Terraform Blueprint, DOS Claw Agent Kit**, **Chrome/Edge MV3 Extension (22-tool parity, `#545` TTHC/HS & 4 VN vertical scanners)**, **VS Code & Raycast (VS Code/Cursor 22-tool MCP parity & 4 VN vertical diagnostics)**, **JetBrains IDEs MCP Kit**, Google Sheets & Excel Office Scripts (full HS/FTA + TTHC parity) | [Vietnam ERPs, Chat Bots & IDE Extensions](ecosystem/erp-bots-ide.md) |
| **Observability & OpenTelemetry** | **OpenTelemetry** (`dos.law.*` semantic conventions for all **37 REST / 22 MCP** ops, W3C `traceparent`, PromQL, SLOs, TS/Python/Go starters) + **Grafana, Datadog & OTel GenAI MCP Gateway Observability Pack (`examples/otel-grafana-datadog-dashboards/`)** + **Langfuse & Arize Phoenix (OpenInference OTLP) Citation Eval Adapter (`examples/eval-langfuse-phoenix/`)** | [Production Observability & OpenTelemetry](observability.md) |
| **Contract Testing & Schema Drift** | **3 Automated Verifiers** (Prod/Beta Live Smoke Matrix, 3-Mode Schema Drift Detector, 7-SDK/7-CLI Contract Matrix Auditor) + **22-Tool MCP Conformance Harness (`examples/mcp-conformance-harness/`)** + **2 Hardened Daily Workflows** | [Contract Testing & Schema Drift](contract-testing.md) |
| **Open Specifications** | Canonical ELI/AKN Legal URI (`vn/...`), `EvidencePack`, 13 `LawErrorCode`s, 64 `VietnamProvinceCode`s, Webhook & Benchmark Schemas | [Canonical Legal URI](specs/canonical-uri.md) · [EvidencePack](specs/evidence-pack.md) |

---

## Choose Your Path

### 1. Using Luat.app (End Users, Lawyers, Accountants & SMEs)
- [Legal Search & Point-in-Time Effectiveness](luat-app/search-and-effectiveness.md) — Search central & 64-province Vietnamese legislation, inspect amendment timelines, and compare versions across dates.
- [Supreme People's Court Precedents (Án lệ TANDTC)](luat-app/supreme-court-precedents.md) — Browse official precedents anchored to `https://anle.toaan.gov.vn/` with active/superseded/revoked status and linked statutory bases.
- [Official Legal Templates & Forms (Biểu mẫu pháp lý)](luat-app/legal-templates-and-forms.md) — Search official `.gov.vn` procedure attachments and statutory appendices with point-in-time `effectiveness_status` and verified `legal_bases`.
- [Business & E-Invoice Vendor Risk Verification](luat-app/business-and-invoice-risk.md) — Screen Vietnamese enterprise MST / household HKD tax codes and verify point-in-time e-invoice validity before payment.
- [1-Click AI Connectors (Claude, ChatGPT & Local Agents)](luat-app/one-click-ai-connectors.md) — Connect `https://api.dos.ai/mcp/law` in Claude.ai Web/Mobile, ChatGPT Connectors, Cursor, or VS Code with zero local server setup.

### 2. Building with the API, MCP & SDKs (Developers & AI Engineers)
- [Quickstart Guide](quickstart.md) — Get a `dos_sk_...` key at [`app.dos.ai`](https://app.dos.ai), run your first `curl`/TypeScript/Python calls, and diagnose setup with `dos-law-check doctor`.
- [Authentication, Tiers & Webhooks](authentication.md) — Dual auth (`dos_sk_...` + `DOS.Me` OAuth 2.1), commercial tiers, `402`/`429`/`503` handling, and `HMAC-SHA256` webhook verification.
- [AI Agent & Framework Integrations](integrations/README.md) — Guides for 17 local MCP clients, Vercel AI SDK v6+, LangGraph, Microsoft AutoGen v0.4+, deepset Haystack 2.x, OpenAI Agents SDK, LangChain, CrewAI, LlamaIndex, Google ADK, PydanticAI, and Claude Agent SDK.
- [Pre-Commit Citation Audit Hook](pre-commit.md) — Catch broken Canonical URIs and expired legal citations locally before `git commit`.

---

## Architecture Boundary & Licensing

`DOS/Luat` (`Apache-2.0`) is the **thin public Open Ecosystem repository** hosted on [GitHub (`DOS/Luat`)](https://github.com/DOS/Luat). All proprietary core data pipelines, Gold corpus operations, `luat.app`, and the `api.dos.ai` gateway run privately in `DOS/DOS.AI`.

- **Software, SDKs, Specs & Documentation:** Licensed under **Apache-2.0**.
- **Official Vietnamese Normative Texts:** Excluded from copyright protection under Clause 2, Article 15 of the Vietnam Intellectual Property Law.
- **Interactive Sandbox & LLM-Native Docs:** Explore the client-side API & MCP Sandbox at [https://dos.github.io/Luat/](https://dos.github.io/Luat/) or feed `llms.txt` directly to AI coding tools.
