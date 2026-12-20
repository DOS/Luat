# Overview

**Vietnamese Legal Intelligence Infrastructure for Humans, Enterprises & AI Agents.**

Welcome to the official English documentation hub for [**Luat.app**](https://luat.app) and the **DOS Legal Open Ecosystem (`DOS/Luat`, `v0.20.0`, `Apache-2.0`)**.

* **For Humans —** [**Luat.app**](https://luat.app)**:** Free Vietnamese legal search portal with structured articles, point-in-time effectiveness timelines, version diffs, official Supreme People's Court Precedents (_Án lệ TANDTC_), Official Legal Templates & Forms (_Biểu mẫu pháp lý_), and Business & E-Invoice Vendor Risk verification.
* **For Developers & AI Agents —** [**api.dos.ai/v1/law**](https://luat.app/api-mcp)**:** Unified DOS Gateway providing **REST API v1** (`https://api.dos.ai/v1/law`), **Streamable HTTP MCP** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`), and `HMAC-SHA256` signed Legal Watch webhooks — **1 unified base domain (`api.dos.ai`) + 1 `dos_sk_...` API key or 1-click `DOS.Me` OAuth 2.1**.

***

## Ecosystem at a Glance (`v0.20.0`)

| Surface                              | Coverage                                                                                                                                                                                   | Start Here                                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **REST API v1**                      | **31 REST operations across 28 paths** (`OpenAPI 3.1.0`)                                                                                                                                   | [REST API v1 Overview](open-ecosystem-hubs/rest-api-v1.md)                                                         |
| **Remote MCP Server**                | **18 structured MCP tools** (`MCP 2025-03-26`, Streamable HTTP + `DOS.Me` OAuth 2.1)                                                                                                       | [MCP Server Tool Reference](mcp-protocol-and-registry/mcp-tools.md)                                                |
| **Zero-Dependency SDKs**             | **7 zero-dep SDKs** (TypeScript, Python, Go, PHP, .NET, Java/Kotlin, Rust)                                                                                                                 | [Zero-Dependency SDKs](open-ecosystem-hubs/sdks.md)                                                                |
| **AI Connectors & Agent Skills**     | **10 Agent Skills** (`npx skills add DOS/Luat`), 13 local MCP clients, Claude Code Plugin, AI Rule Packs, OpenAI Apps & Gemini Extensions                                                   | [AI Connectors & Agent Skills](open-ecosystem-hubs/ai-connectors-and-skills.md)                                    |
| **No-Code & CI/CD Automation**       | **4 No-Code platforms** (n8n, Make.com, Zapier, Dify & Flowise AI builders) + **3 reusable GitHub Actions** + `pre-commit` hook                                                            | [Automation & Workflows](open-ecosystem-hubs/automation-workflows.md)                                              |
| **Vietnam ERPs, Bots & IDE/Desktop** | **3 Vietnam ERPs** (Odoo VN, MISA AMIS, Bravo 8R3), **5 Chat Bots** (Telegram, Zalo OA, Slack/Lark, Discord, Microsoft Teams), **VS Code & Raycast**, Google Sheets & Excel Office Scripts | [Vietnam ERPs, Chat Bots & IDE Extensions](open-ecosystem-hubs/erp-bots-ide.md)                                    |
| **Observability & OpenTelemetry**    | **OpenTelemetry** (`dos.law.*` semantic conventions, W3C `traceparent`, PromQL, SLOs, TS/Python/Go starters)                                                                               | [Production Observability & OpenTelemetry](ci-cd-observability-and-governance/observability.md)                    |
| **Open Specifications**              | Canonical ELI/AKN Legal URI (`vn/...`), `EvidencePack`, 13 `LawErrorCode`s, 64 `VietnamProvinceCode`s, Webhook & Benchmark Schemas                                                         | [Canonical Legal URI](open-specifications/canonical-uri.md) · [EvidencePack](open-specifications/evidence-pack.md) |

***

## Choose Your Path

### 1. Using Luat.app (End Users, Lawyers, Accountants & SMEs)

* [Legal Search & Point-in-Time Effectiveness](luat.app-end-user-guides/search-and-effectiveness.md) — Search central & 64-province Vietnamese legislation, inspect amendment timelines, and compare versions across dates.
* [Supreme People's Court Precedents (Án lệ TANDTC)](luat.app-end-user-guides/supreme-court-precedents.md) — Browse official precedents anchored to `https://anle.toaan.gov.vn/` with active/superseded/revoked status and linked statutory bases.
* [Official Legal Templates & Forms (Biểu mẫu pháp lý)](luat.app-end-user-guides/legal-templates-and-forms.md) — Search official `.gov.vn` procedure attachments and statutory appendices with point-in-time `effectiveness_status` and verified `legal_bases`.
* [Business & E-Invoice Vendor Risk Verification](luat.app-end-user-guides/business-and-invoice-risk.md) — Screen Vietnamese enterprise MST / household HKD tax codes and verify point-in-time e-invoice validity before payment.
* [1-Click AI Connectors (Claude, ChatGPT & Local Agents)](luat.app-end-user-guides/one-click-ai-connectors.md) — Connect `https://api.dos.ai/mcp/law` in Claude.ai Web/Mobile, ChatGPT Connectors, Cursor, or VS Code with zero local server setup.

### 2. Building with the API, MCP & SDKs (Developers & AI Engineers)

* [Quickstart Guide](getting-started/quickstart.md) — Get a `dos_sk_...` key at [`app.dos.ai`](https://app.dos.ai), run your first `curl`/TypeScript/Python calls, and diagnose setup with `dos-law-check doctor`.
* [Authentication, Tiers & Webhooks](getting-started/authentication.md) — Dual auth (`dos_sk_...` + `DOS.Me` OAuth 2.1), commercial tiers, `402`/`429`/`503` handling, and `HMAC-SHA256` webhook verification.
* [AI Agent & Framework Integrations](ai-agent-and-framework-integrations/integrations.md) — Guides for 13 local MCP clients, Vercel AI SDK, OpenAI Agents SDK, LangChain, CrewAI, LlamaIndex, Google ADK, PydanticAI, and Claude Agent SDK.
* [Pre-Commit Citation Audit Hook](ci-cd-observability-and-governance/pre-commit.md) — Catch broken Canonical URIs and expired legal citations locally before `git commit`.

***

## Architecture Boundary & Licensing

`DOS/Luat` (`Apache-2.0`) is the **thin public Open Ecosystem repository** hosted on [GitHub (`DOS/Luat`)](https://github.com/DOS/Luat). All proprietary core data pipelines, Gold corpus operations, `luat.app`, and the `api.dos.ai` gateway run privately in `DOS/DOS.AI`.

* **Software, SDKs, Specs & Documentation:** Licensed under **Apache-2.0**.
* **Official Vietnamese Normative Texts:** Excluded from copyright protection under Clause 2, Article 15 of the Vietnam Intellectual Property Law.
* **Interactive Sandbox & LLM-Native Docs:** Explore the client-side API & MCP Sandbox at [https://dos.github.io/Luat/](https://dos.github.io/Luat/) or feed `llms.txt` directly to AI coding tools.
