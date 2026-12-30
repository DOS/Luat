# DOS Legal Open Ecosystem (`DOS/Luat`)

[![npm @dos.ai/law](https://img.shields.io/npm/v/@dos.ai/law?logo=npm&label=npm%20%40dos.ai%2Flaw&color=0AA06E)](https://www.npmjs.com/package/@dos.ai/law)
[![PyPI dos-law](https://img.shields.io/pypi/v/dos-law?logo=pypi&logoColor=white&label=PyPI%20dos-law&color=0AA06E)](https://pypi.org/project/dos-law/)
[![Release v0.56.0](https://img.shields.io/github/v/release/DOS/Luat?label=Release&color=0AA06E)](https://github.com/DOS/Luat/releases/tag/v0.56.0)
[![CI](https://github.com/DOS/Luat/actions/workflows/ci.yml/badge.svg)](https://github.com/DOS/Luat/actions/workflows/ci.yml)
[![MCP Protocol](https://img.shields.io/badge/MCP-2025--03--26-0AA06E.svg)](./mcp/README.md)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Vietnamese Docs Hub (`docs/vi/`)](./docs/vi/README.md) · [Roadmap](./ROADMAP.md) · [Changelog](./CHANGELOG.md)

**Closed-Core, Open-Ecosystem Vietnamese Legal Intelligence Infrastructure for Humans & AI Agents.**

- **For Humans — [Luat.app](https://luat.app)** (*Powered by DOS*): Free Vietnamese legal search portal with structured articles, amendment/repeal timelines, version diffs, official source links, and practitioner feedback.
- **For Developers & AI Agents — [api.dos.ai/v1/law](https://luat.app/api-mcp)** (*Unified DOS Gateway*): Versioned REST API (`https://api.dos.ai/v1/law`, OpenAPI v1, 37 operations), Streamable HTTP MCP Server (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 22 structured tools), and HMAC-SHA256 signed Legal Watch & Business Risk webhooks — **1 unified base domain (`api.dos.ai`) + 1 `dos_sk_...` API key or 1-click `DOS.Me` OAuth 2.1** across the entire DOS ecosystem.

> **Contract Sync Status:** Public specs, 37 OpenAPI v1 REST routes (34 paths), `MCP 2025-03-26` 22-tool `inputSchema`/`outputSchema` + handshake, 4-branch webhook schema, 8 zero-dependency SDKs & **7/7 `dos-law-check` CLIs (6/6 subcommands incl. `procedures`)** — TypeScript, Python, Go, PHP, .NET, Java/Kotlin, Rust, and Ruby (`dos-law` gem, `v0.56.0`, [Multi-Registry Publishing Guide](./docs/PUBLISHING.md)) — **Google Docs Apps Script Add-on (`examples/google-docs-addon/`), Gmail Workspace Add-on (`examples/gmail-addon/`), Microsoft Outlook & M365 Email Legal Compliance Add-in (`examples/outlook-addin/`), Standalone Contract Redline & Corporate Legal Playbook CLI (`examples/contract-redline-cli/`) & Microsoft Word Add-in Corporate Legal Playbooks (`examples/word-addin/`)**, **MISA AMIS, Fast Accounting & Base.vn E-Invoice & MST Compliance Bridge (`examples/vn-accounting-einvoice-bridge/`)**, **Vietnam Customs, Logistics HS & 21-FTA C/O Batch Checker (`examples/vn-customs-logistics-co-checker/`), Vietnam HR, Labor Contract & Social Insurance (`BHXH 41/2024/QH15`) Compliance Starter (`examples/vn-hr-labor-bhxh-compliance/`), Google Drive, SharePoint & Local Batch Legal Folder Auditor (`examples/cloud-drive-legal-folder-auditor/`), Vietnam Statutory Legal, Tax & BHXH Deadline Calendar `.ics` Generator (`examples/vn-statutory-deadline-calendar/`), Vietnam Real Estate, Land Law (`31/2024/QH15`), Housing (`27/2023/QH15`) & Real Estate Business (`29/2023/QH15`) Compliance Starter (`examples/vn-real-estate-land-law-compliance/`), Vietnam FinTech, Cashless Payments (`52/2024/NĐ-CP`) & AML (`14/2022/QH15`) Compliance Starter (`examples/vn-fintech-aml-payments-compliance/`), Vietnam Healthcare, Cosmetics (`06/2011/TT-BYT`), Supplements (`15/2018/NĐ-CP`) & Medical Device (`98/2021/NĐ-CP`) DVCQG Compliance Starter (`examples/vn-healthcare-cosmetics-dvcqg-compliance/`) & Vietnam E-Commerce Platform & Household Seller Tax (`252/2026/NĐ-CP`, `122/2025/QH15` & `248/2026/NĐ-CP` from `2026-07-01`; `117/2025/NĐ-CP` prior) Compliance Starter (`examples/vn-ecommerce-platform-tax-compliance/`)**, **Zalo Mini App & Vietnam E-Commerce Seller Compliance Starter (`examples/zalo-miniapp-compliance/`)**, **n8n, Dify, Make.com & Flowise 37 REST / 22 MCP Workflows (`workflows/n8n/mcp-22tools/`, `workflows/dify/`, `workflows/make/`, `workflows/flowise/`)**, **17 Local MCP Clients & TS/Python `init` Parity (incl. OpenCode, Goose, Continue.dev & Amazon Q Developer)**, **IDE AI Rules (22 MCP tools + HS/TTHC/VBHN guardrails)**, **ChatGPT 14-Op Custom GPT & Gemini Function Calling / Vertex AI Schemas**, **Opt-In TTHC & HS Citation Audit Modes (`actions/audit-citations/` & `pre-commit`)**, **9 AI Agent Framework Starters (22 MCP tools)**, **6 Enterprise Backend Starters (Java Spring Boot, ASP.NET Core, PHP Laravel, Go Gin, Rust Axum, Ruby on Rails/Rack — HS/FTA & TTHC drift guards)**, **3 OpenTelemetry Starters + Grafana/Datadog OTel GenAI MCP Gateway Observability Pack (`examples/otel-grafana-datadog-dashboards/`) + Bilingual SLO Guide (37 REST / 22 MCP)**, **Reusable `legal-watch-digest` Action (TTHC `procedure-codes` drift audit)**, **100% HS/FTA & TTHC Parity across 5 Web Starters, 4 Mobile/Edge Starters, Google Sheets & Excel Office Scripts, 4 ERP & Accounting Bridges (incl. MISA/Fast/Base.vn, Bravo, Odoo, SAP/NetSuite), 4 Cloud Sandboxes & 5 Playwright/Docs Portal Walkthroughs**, **20 Agent Skills**, **5 Chat Bots (`/hs`, `/thutuc`)**, **4 Extensions & IDE Kits (VS Code/Cursor 22-tool MCP & 4 VN vertical diagnostics, JetBrains, Raycast, Chrome/Edge MV3 22-tool parity & 4 VN vertical scanners)**, **9 API Collection Scenario Packs (36 requests) + Sheets/Excel (HS/FTA + TTHC) + 4 No-Code Workflow Suites**, **Docs Portal Offline HS/FTA, Interactive HS/FTA Customs Duty Playground (`#hs-fta-calculator`), Interactive Legal AI Citation Faithfulness & Hallucination Checker (`#citation-eval-playground`), Interactive E-Invoice & 5M VND Cashless Vendor Risk Playground (`#einvoice-risk-playground`), Interactive DVCQG TTHC & `#545` Legal Basis Drift Explorer (`#tthc-drift-explorer`), Interactive Regulatory Impact Diff Playground (`#regulatory-impact-playground`), Interactive Vietnam Statutory Legal, Tax & BHXH Deadline Calendar Explorer (`#statutory-deadline-explorer`), Interactive Vietnam Vertical Compliance Playground (`#vn-industry-compliance-playground`), TTHC, Corporate Playbook, Bitemporal Timeline, Free vs Paid 22-MCP Usage Planner & Legal Watch Webhook Simulator Inspectors (`#hs-fta-inspector`, `#hs-fta-calculator`, `#citation-eval-playground`, `#einvoice-risk-playground`, `#tthc-drift-explorer`, `#regulatory-impact-playground`, `#statutory-deadline-explorer`, `#vn-industry-compliance-playground`, `#tthc-inspector`, `#contract-playbook-inspector`, `#bitemporal-timeline-inspector`, `#api-usage-estimator`, `#webhook-simulator`, `#interactive-walkthroughs`)**, **Langfuse & Arize Phoenix Vietnamese Legal Citation Eval Adapter (`examples/eval-langfuse-phoenix/`) & Hardened 22-Tool Streamable HTTP `MCP 2025-03-26` Conformance & Agent Guardrail Harness (`examples/mcp-conformance-harness/`)**, **Notion (`examples/notion-legal-sync/`), Airtable (`examples/airtable-legal-register/`), Lark Base (`examples/lark-base-legal-sync/`), Confluence (`examples/confluence-legal-sync/`) & Jira/Linear (`examples/jira-linear-legal-sync/`) Legal Sync Starters, Obsidian Legal Vault Auditor (`examples/obsidian-legal-vault/`), Power Automate & M365 Copilot Declarative Agent (`examples/power-automate-copilot/`), Enterprise MCP Gateway Docker/K8s (`examples/mcp-proxy-docker/`) & Helm/Terraform Production Blueprint (`examples/mcp-proxy-helm-terraform/`), GitLab CI & Bitbucket Pipelines Legal Gate Templates (`workflows/gitlab-ci/`, `workflows/bitbucket-pipelines/`), DOS Claw / OpenClaw Legal Assistant & Multi-Channel Release Broadcaster Blueprint (`examples/dosclaw-luat-agent-kit/`), JetBrains IDEs MCP & Citation Auditor Kit (`examples/jetbrains-mcp-kit/`) & Opt-In DOS Claw Release Auto-Announcer (`scripts/announce-dosclaw-release.mjs`)**, **Gemini/OpenAI/Claude 22 MCP Parity + 11 Claude Code Slash Commands (`/luat-search`, `/luat-verify`, `/luat-audit`, `/luat-check`, `/luat-hs`, `/luat-thutuc`, `/luat-contract`, `/luat-bds`, `/luat-fintech`, `/luat-yte`, `/luat-tmdt`)**, **Vendor Risk Gate HS/FTA & TTHC Sub-License Compliance Gate**, and public Benchmark Report schema (`1.0.0`) are **100% synchronized** with `packages/luat-contracts`, `packages/luat-eval`, and `apps/luat-api`.
>
> **Unified Gateway & Web Connectors:** **1 unified base domain (`api.dos.ai`) + 1 `dos_sk_...` API key** serves all DOS Legal Core APIs — Production REST `https://api.dos.ai/v1/law` (Beta: `https://beta-api.dos.ai/v1/law`), Remote MCP `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`), and OpenAPI discovery `GET https://api.dos.ai/v1/law/openapi.json` (see **[luat.app/api-mcp](https://luat.app/api-mcp)** and [`app.dos.ai`](https://app.dos.ai)). **Claude.ai Web/Mobile** and **ChatGPT Connector** users connect directly to `https://api.dos.ai/mcp/law` with zero local setup (1-click **DOS.Me OAuth 2.1** is handled server-side on `api.dos.ai`).
>
> **Current Availability (Production & Beta):** Production `https://api.dos.ai/v1/law` (`200 OK` on `/openapi.json`) and `https://api.dos.ai/mcp/law` (live `dos_sk_*` auth gate) are **LIVE** alongside Beta (`https://beta-api.dos.ai/v1/law` and `https://beta-api.dos.ai/mcp/law`). REST `GET /v1/law/procedures` and `GET /v1/law/procedures/{codeOrSlug}` are merged on `dev` (`DOS/DOS.AI#12634`, `2e4d1554`, Refs `DOS/DOS.AI#12627`) and await the `line:api-gateway` Production release train (`DOS/Luat#714`). `DOS.Me` Remote MCP OAuth 2.1 rolls out separately via Gateway `LAW_MCP_OAUTH_ENABLED`. Scheduled live contract smoke checks in [`.github/workflows/contract-smoke.yml`](./.github/workflows/contract-smoke.yml) activate via `ENABLE_LIVE_CONTRACT_SMOKE=true` once Production `/v1/law/openapi.json` exports all 27 paths and `DOS_SMOKE_API_KEY` is configured (offline smoke tests run daily, and manual `workflow_dispatch` runs remain enabled).

---

## Architecture Boundary: Closed Core + Open Ecosystem

`DOS/Luat` (`Apache-2.0`) is the **thin public Open Ecosystem repository**. All proprietary core processing engines, verified Gold data operations, `luat.app` web application, and `api.dos.ai` commercial gateway run privately in `DOS/DOS.AI`.

| Layer | Location | License |
|---|---|---|
| 8 Zero-Dependency SDKs: TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`sdks/go`), PHP (`sdks/php`), .NET (`sdks/dotnet`), Java/Kotlin (`sdks/java`), Rust (`sdks/rust`) & Ruby (`sdks/ruby`, `dos-law` gem) (REST, MCP, retries, AI tool adapters, `dos-law-check` CLI) + [`actions/audit-citations/`](./actions/audit-citations/README.md) & [`pre-commit`](./docs/pre-commit.md) | `DOS/Luat` (`sdks/`, `actions/`, `.pre-commit-hooks.yaml`) | `Apache-2.0` |
| Official MCP Registry (`server.json`, [guide](./docs/mcp-registry.md)), Glama/Smithery/PulseMCP Directories (`glama.json`, `smithery.yaml`, `connectors/directories/`), OpenAI Apps & Gemini Extensions (`connectors/{openai-apps,gemini-extensions}/`), Agent Skills (`skills/`), CLI/IDE MCP Configs (`mcp/`, `connectors/`) & No-Code Workflows (`workflows/`) | `DOS/Luat` (`server.json`, `glama.json`, `smithery.yaml`, `skills/`, `mcp/`, `connectors/`, `workflows/`) | `Apache-2.0` |
| Public OpenAPI v1 (37 ops), 22-Tool MCP Docs & LLM-Native Reference (`llms.txt`) | `DOS/Luat` (`docs/`, `site/`) | `Apache-2.0` |
| Canonical ELI/AKN URI, `EvidencePack`, Legal Ontology, Webhook & Benchmark Report Specs | `DOS/Luat` (`specs/`) | `Apache-2.0` |
| Public Vietnamese Legal AI Benchmark Methodology & Scoreboards | `DOS/Luat` (`benchmarks/`) | `Apache-2.0` |
| Legal Corpus Pipeline, Bitemporal Graph, Hybrid GraphRAG, Legal Wiki, Compliance Rules, `luat.app`, `api.dos.ai` Gateway | `DOS/DOS.AI` (Private) | Proprietary |

---

## Repository Map

```text
.
├── .pre-commit-hooks.yaml # Local pre-commit citation audit hooks (docs/pre-commit.md)
├── actions/               # Reusable composite GitHub Actions (audit-citations, legal-watch-digest, vendor-risk-gate)
├── server.json            # Official MCP Registry manifest (ai.dos/law — docs/mcp-registry.md)
├── glama.json             # Glama MCP directory ownership & schema manifest
├── smithery.yaml          # Smithery MCP directory stdio-bridge configuration
├── skills/                # 20 open Vietnamese Legal Agent Skills (npx skills add DOS/Luat)
├── workflows/             # Importable n8n, Make.com, Zapier, GitHub Actions, GitLab CI, Bitbucket Pipelines, Dify & Flowise legal automation templates
├── collections/           # Ready-to-import Postman, Insomnia & Bruno API collections + 9 real-world scenario packs (36 requests)
├── connectors/            # Glama/Smithery/PulseMCP playbook, OpenAI Apps/Responses MCP, Gemini CLI Extension & Vertex AI, Claude Code plugin, AI rules, OAuth 2.1 & Custom GPT Action
├── docs/                  # Quickstart, auth & tiers, 22-tool MCP docs, 37-op OpenAPI v1, AI Agent, pre-commit, OpenTelemetry/SLO & MCP Registry guides, Vietnamese suite (docs/vi/)
├── examples/              # Runnable TS/Python, 5 Full-Stack Web Starters (Next.js/Nuxt/SvelteKit/FastAPI/Django), 4 Mobile & Edge Starters (React Native/Flutter/Cloudflare Workers/Deno Deploy) + Zalo Mini App Seller Compliance, 4 Cloud Sandbox Templates (StackBlitz/CodeSandbox), 5 Playwright Demos, Langfuse & Arize Phoenix Legal Citation Eval Adapter, 22-Tool MCP Conformance & Agent Guardrail Harness, Grafana/Datadog OTel GenAI MCP Gateway Observability Pack, Vietnam Customs/HS/C/O Batch Checker, Vietnam HR/Labor/BHXH 41/2024 Compliance, Google Drive/SharePoint Batch Legal Folder Auditor, Vietnam Statutory `.ics` Deadline Calendar, Vietnam Real Estate/Land Law `31/2024`, FinTech/AML `14/2022` & `52/2024`, Healthcare/Cosmetics/Supplements DVCQG & E-Commerce Platform Tax (`252/2026`, `122/2025`/`248/2026` from `2026-07-01`; `117/2025` prior) Vertical Starters, Microsoft Word Add-in, Outlook & M365 Email Compliance Add-in, Google Docs Add-on, Gmail Workspace Add-on & Standalone Contract Redline CLI + Corporate Legal Playbooks, Notion/Airtable/Lark Base/Confluence/Jira-Linear/Obsidian/Power Automate & M365 Copilot/MCP Gateway Docker & Helm-Terraform/DOS Claw Agent Kit starters, 5 Enterprise Starters, Vietnam & Enterprise ERP / Accounting Bridges (MISA/Fast/Base.vn, Bravo, Odoo, SAP/NetSuite), VS Code/JetBrains/Raycast/Browser Ext, OTel, Sheets/Excel (HS/FTA + TTHC) & 5 Legal Bots
├── specs/                 # Canonical URI grammar, EvidencePack, Webhook & Benchmark JSON Schemas, Legal Ontology
├── mcp/                   # MCP 2025-03-26 22-tool manifest + 17 local configs (Claude, Gemini CLI, Codex, VS Code, Cursor, Windsurf, Zed, Cline, JetBrains, Cherry Studio, Antigravity, DOSClaw, OpenCode, Goose, Continue.dev, Amazon Q)
├── sdks/
│   ├── typescript/        # @dos.ai/law (zero-dep Node 20+ REST + MCP + HMAC webhook verifier)
│   ├── python/            # dos-law (zero-dep Python 3.11+ REST + MCP + HMAC webhook verifier)
│   ├── go/                # github.com/DOS/Luat/sdks/go (zero-dep Go 1.22+ REST + MCP + URI + HMAC webhook verifier)
│   ├── php/               # dos-ai/law (zero-dep PHP 8.2+ REST + MCP + URI + HMAC webhook verifier)
│   ├── dotnet/            # Dos.Law (zero-dep C# / .NET 8+ REST + MCP + URI + HMAC webhook verifier)
│   ├── java/              # ai.dos:dos-law (zero-dep Java 17+ / Kotlin REST + MCP + URI + TaxCode + HMAC webhook verifier)
│   ├── rust/              # dos-law (zero-dep Rust 1.75+ stdlib REST + MCP + URI + TaxCode + HMAC webhook verifier)
│   └── ruby/              # dos-law gem (zero-dep Ruby 3.2+ stdlib REST + MCP + URI + VBHN + TaxCode + HMAC webhook verifier)
├── tests/                 # Golden JSON Schema fixtures, offline smoke, site explorer, MCP registry, scenarios, pre-commit, Excel/Make/Flowise, plugin/AI rules & integration tests
├── benchmarks/            # 8-axis Vietnamese Legal AI Benchmark methodology & scoreboards
├── site/                  # Bilingual (VI/EN) developer portal, Offline API & MCP Sandbox Explorer, llms.txt & llms-full.txt
└── scripts/               # Spec, 8-SDK conformance (TS + Python + Go + PHP + .NET + Java + Rust + Ruby), smoke, docs portal, and boundary validators
```

---

## Quickstart

> **AI Frameworks & Runnable Examples:** Connect **[Vercel AI SDK v6+](./docs/integrations/vercel-ai-sdk.md)**, **[LangGraph](./docs/integrations/langgraph.md)**, **[Microsoft AutoGen v0.4+](./docs/integrations/autogen.md)**, **[deepset Haystack 2.x](./docs/integrations/haystack.md)**, **LangChain**, **OpenAI Agents SDK**, **[CrewAI](./docs/integrations/crewai.md)**, **[LlamaIndex](./docs/integrations/llamaindex.md)**, **[Google ADK](./docs/integrations/google-adk.md)**, **[PydanticAI](./docs/integrations/pydantic-ai.md)**, **[Claude Agent SDK](./docs/integrations/claude-agent-sdk.md)**, or Gemini with zero-dependency tool adapters and 22-tool Streamable HTTP MCP configs ([`connectors/agent-frameworks/`](./connectors/agent-frameworks/README.md)) — see [`docs/integrations/README.md`](./docs/integrations/README.md) ([Tiếng Việt](./docs/vi/integrations.md)) and offline-verifiable templates in [`examples/README.md`](./examples/README.md).
>
> **Vietnamese Docs, API Collections, Pre-commit, Multi-Registry Publishing & Roadmap:** Browse [`docs/vi/README.md`](./docs/vi/README.md), import Postman/Insomnia/Bruno collections + 9 real-world scenario packs (36 requests) from [`collections/README.md`](./collections/README.md), install the local [`pre-commit` citation hook](./docs/pre-commit.md) ([Tiếng Việt](./docs/vi/pre-commit.md)), review the [Multi-Registry SDK Publishing Guide](./docs/PUBLISHING.md) ([Tiếng Việt](./docs/vi/PUBLISHING.md)) & [Official MCP Registry guide](./docs/mcp-registry.md) ([Tiếng Việt](./docs/vi/mcp-registry.md)), and track shipped & upcoming milestones in [`ROADMAP.md`](./ROADMAP.md) ([Tiếng Việt](./ROADMAP.vi.md)).

### 1. Connect via MCP (`MCP 2025-03-26`)

Point any Streamable HTTP MCP client at `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) with your unified `dos_sk_...` API key from [`app.dos.ai`](https://app.dos.ai):

```json
{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}"
      }
    }
  }
}
```

Ready-to-use templates for 17 local clients (Claude Desktop, Claude Code, Gemini CLI, OpenAI Codex CLI, VS Code, Cursor, Antigravity, OpenClaw/DOSClaw, Windsurf, Zed, Cline/Roo Code, JetBrains AI, Cherry Studio, OpenCode, Goose, Continue.dev, and Amazon Q Developer) are in [`mcp/configs/`](./mcp/configs/) and [`connectors/`](./connectors/README.md) (including ChatGPT Custom GPT Actions), or generate/merge via `npx --package @dos.ai/law dos-law-check init <client>` (`--list`, `--format`, `--dry-run`). See [`docs/mcp-tools.md`](./docs/mcp-tools.md) for all 22 tools.

> **CLI Parity Across All 7/7 Official SDKs (`dos-law-check` — TypeScript, Python, Go, Rust, .NET, PHP, Java/Kotlin):** Run `doctor`, `mcp-test`, `templates`, and `catalog` (plus `init`, `precedents`, `mcp-proxy`, and `audit-citations` in TS/Python), or run zero-network offline checks (`dos-law-check templates --validate-id <id>`, `dos-law-check templates --check-url <url>`, `dos-law-check precedents --validate-slug <slug>`). See [`docs/quickstart.md`](./docs/quickstart.md) and [`docs/ecosystem/sdks.md`](./docs/ecosystem/sdks.md).

### 2. TypeScript SDK (`@dos.ai/law`)

```ts
import { DosLawClient } from "@dos.ai/law";

const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });

const pack = await client.searchLaws({
  query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
  domains: ["tax", "e-invoices"],
  as_of_date: "2026-01-01",
  min_tier: "silver",
  limit: 5,
});

console.log(pack.confidence, pack.evidence[0]?.node_uri);
```

### 3. Python SDK (`dos-law`)

```python
import os
from dos_law import DosLawClient

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])

pack = client.search_laws(
    query="hóa đơn điện tử khởi tạo từ máy tính tiền",
    domains=["tax", "e-invoices"],
    as_of_date="2026-01-01",
    min_tier="silver",
    limit=5,
)
print(pack["confidence"], pack["evidence"][0]["node_uri"])
```

### 4. Go SDK (`github.com/DOS/Luat/sdks/go`)

```go
package main

import (
	"context"
	"fmt"
	"log"
	"os"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func main() {
	client, err := doslaw.NewClient(os.Getenv("DOS_API_KEY"))
	if err != nil {
		log.Fatal(err)
	}
	pack, err := client.SearchLaws(context.Background(), &doslaw.SearchLawsRequest{
		Query:    "hóa đơn điện tử khởi tạo từ máy tính tiền",
		Domains:  []string{"tax", "e-invoices"},
		AsOfDate: "2026-01-01",
		MinTier:  doslaw.QualityTierSilver,
		Limit:    5,
	})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(pack.Confidence, len(pack.Evidence))
}
```

See [`sdks/go/README.md`](./sdks/go/README.md) for the zero-dependency Go `Client`, `MCPClient`, Canonical URI helpers, and `VerifyWebhookSignature`, plus zero-dependency **PHP 8.2+** ([`sdks/php/README.md`](./sdks/php/README.md)), **C# / .NET 8+** ([`sdks/dotnet/README.md`](./sdks/dotnet/README.md)), **Java 17+ / Kotlin** ([`sdks/java/README.md`](./sdks/java/README.md)), **Rust** ([`sdks/rust/README.md`](./sdks/rust/README.md)), and **Ruby 3.2+** ([`sdks/ruby/README.md`](./sdks/ruby/README.md)) SDKs.

### 5. Verify Legal Watch Webhooks (HMAC-SHA256)

Every webhook delivery includes `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id` (UUID), and `X-DOS-Legal-Signature: v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>` with a ±5-minute replay window:

```ts
import { assertValidWebhookSignature } from "@dos.ai/law";

const verified = assertValidWebhookSignature({
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,
  rawBody, // exact raw request body string or Buffer
  headers: req.headers,
});
```

See [`docs/authentication.md`](./docs/authentication.md) for full details.

### 6. Agent Skills, MCP Registry, GitHub Action, Workflows & Bot Starters

- **Official MCP Registry (`server.json`):** Registered as `ai.dos/law` in [`server.json`](./server.json) (with matching `"mcpName": "ai.dos/law"` in [`sdks/typescript/package.json`](./sdks/typescript/package.json)) for both Remote Streamable HTTP (`https://api.dos.ai/mcp/law`) and `npx --package @dos.ai/law dos-law-check mcp-proxy` — see [`docs/mcp-registry.md`](./docs/mcp-registry.md) ([Tiếng Việt](./docs/vi/mcp-registry.md)) and [`.github/workflows/mcp-registry-publish.yml`](./.github/workflows/mcp-registry-publish.yml).
- **Vietnamese Legal Agent Skills (`skills/`):** Install all **20 skills** (`vn-law-research`, `vn-citation-verify`, `vn-compliance-check`, `vn-contract-review`, `vn-tax-deadline-check`, `vn-labor-hr-check`, `vn-invoice-vendor-risk-check`, `vn-regulatory-impact`, `vn-precedent-research`, `vn-legal-templates`, `vn-hs-tariff`, `vn-admin-procedures`, `vn-customs-co-audit`, `vn-hr-bhxh-41-2024`, `vn-statutory-calendar`, `vn-cloud-drive-legal-audit`, `vn-real-estate-land-31-2024`, `vn-fintech-aml-52-2024`, `vn-healthcare-cosmetics-dvcqg`, and `vn-ecommerce-tax-117-2025`) in one command (`npx skills add DOS/Luat` — see [`skills/README.md`](./skills/README.md)).
- **Claude Code Plugin & AI Coding Rule Packs (`connectors/`):** Load the self-contained **Claude Code plugin** (`dos-law` with **11 slash commands**: `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`, `/dos-law:luat-check`, `/dos-law:luat-hs`, `/dos-law:luat-thutuc`, `/dos-law:luat-contract`, `/dos-law:luat-bds`, `/dos-law:luat-fintech`, `/dos-law:luat-yte`, `/dos-law:luat-tmdt` in [`connectors/claude-code-plugin/`](./connectors/claude-code-plugin/README.md)) or drop-in **AI rule packs** (22 MCP tools + HS/TTHC/VBHN + 4 Vietnam enterprise vertical guardrails) for Cursor (`.mdc`), Windsurf, GitHub Copilot, and `CLAUDE.md`/`AGENTS.md` ([`connectors/ai-rules/`](./connectors/ai-rules/README.md)).
- **Reusable GitHub Actions & `pre-commit` Hook (`actions/`, `.pre-commit-hooks.yaml`):** Automatically audit Vietnamese legal citations & Canonical ELI/AKN URIs ([`actions/audit-citations/`](./actions/audit-citations/README.md)), monitor watched statutes & Supreme Court Precedents ([`actions/legal-watch-digest/`](./actions/legal-watch-digest/README.md)), gate vendor/invoice MST manifests on PRs ([`actions/vendor-risk-gate/`](./actions/vendor-risk-gate/README.md)), or run locally before `git commit` via [`pre-commit`](./docs/pre-commit.md) ([Tiếng Việt](./docs/vi/pre-commit.md)) in offline syntax mode or live against `https://api.dos.ai/v1/law`.
- **Legal & No-Code Automation Workflows (`workflows/`, `collections/`):** Ready-to-import **n8n** (`workflows/n8n/`), **Make.com** (`workflows/make/`), **Zapier** (`workflows/zapier/`), **GitHub Actions** (`workflows/github-actions/`), **Dify** (`workflows/dify/`), and **Flowise** (`workflows/flowise/`) automation templates — see [`workflows/README.md`](./workflows/README.md) — plus **9 end-to-end Postman / Insomnia / Bruno** Vietnamese legal workflow scenario packs (**36 requests**, incl. Real Estate/FinTech AML & Healthcare/E-Commerce Tax) in [`collections/README.md`](./collections/README.md) ([Tiếng Việt](./collections/README.vi.md)).
- **Browser, IDE/Desktop Extensions & Production OpenTelemetry Observability (`examples/`, `docs/observability.md`):** Zero-dependency **Chrome & Edge MV3 Browser Extension** (22-tool parity, `#545` TTHC/21-regime HS & 4 VN vertical compliance scanners: [`examples/browser-extension/`](./examples/browser-extension/README.md) · [`CHROMEWEBSTORE.md`](./examples/browser-extension/CHROMEWEBSTORE.md)), **VS Code / Cursor / Windsurf** (22-tool MCP parity, `#545` TTHC/HS & 4 VN vertical diagnostics + Quick Fixes: [`examples/vscode-extension/`](./examples/vscode-extension/README.md)), and **Raycast** ([`examples/raycast-extension/`](./examples/raycast-extension/README.md)) quick-lookup starters, plus bilingual **OpenTelemetry & SLO Guide** ([`docs/observability.md`](./docs/observability.md) · [Tiếng Việt](./docs/vi/observability.md)) and zero-dependency OTLP/HTTP + W3C `traceparent` starters for **TypeScript** ([`examples/observability-otel-ts/`](./examples/observability-otel-ts/README.md)), **Python** ([`examples/observability-otel-python/`](./examples/observability-otel-python/README.md)), and **Go** ([`examples/observability-otel-go/`](./examples/observability-otel-go/README.md)).
- **Automated Contract Testing, Schema Drift & 7-SDK/7-CLI Matrix Verification (`docs/contract-testing.md`):** Zero-dependency Prod/Beta live contract smoke matrix (`scripts/smoke-live-contract.mjs`), 3-mode automated schema drift detector (`scripts/detect-schema-drift.mjs`), 7-SDK & 7-CLI contract matrix auditor (`scripts/verify-sdk-contract-matrix.mjs`), and hardened daily GitHub Actions workflows (`.github/workflows/contract-smoke.yml`, `.github/workflows/schema-drift.yml`) — see the bilingual **Contract Testing & Schema Drift Guide** ([`docs/contract-testing.md`](./docs/contract-testing.md) · [Tiếng Việt](./docs/vi/contract-testing.md)).
- **Vietnam ERP Adapters & Upgraded Legal Chat Bots (`examples/`):** Zero-dependency fail-closed pre-posting & Legal Watch adapters for **MISA AMIS / meInvoice & Bravo 8R3** ([`examples/erp-misa-bravo-adapter/`](./examples/erp-misa-bravo-adapter/README.md)) and **Odoo 17/18 Vietnam Localization (`l10n_vn`)** ([`examples/erp-odoo-vn/`](./examples/erp-odoo-vn/README.md)), plus upgraded **Zalo OA** ([`examples/zalo-oa-law-bot/`](./examples/zalo-oa-law-bot/README.md)), **Slack & Lark/Feishu** ([`examples/slack-lark-law-bot/`](./examples/slack-lark-law-bot/README.md)), and **Telegram** ([`examples/telegram-law-bot/`](./examples/telegram-law-bot/README.md)) bots with `/anle`, `/mst`, and `/hoadon` commands.
- **Zero-Code Spreadsheets & Bot Starters (`examples/`):** Custom **Google Sheets** legal formulas (`=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH`, `=DOS_LAW_TEMPLATES`, `=DOS_LAW_CONTRACT_DOCX`) in [`examples/google-sheets/`](./examples/google-sheets/README.md), **Microsoft Excel Office Scripts** (`dos-law-excel.osts` + Power Automate flow with `tra_cuu_bieu_mau` & `hop_dong_mau`) in [`examples/excel-office-scripts/`](./examples/excel-office-scripts/README.md), zero-dep **Telegram** bot ([`examples/telegram-law-bot/`](./examples/telegram-law-bot/README.md)), plus **Zalo OA** ([`examples/zalo-oa-law-bot/`](./examples/zalo-oa-law-bot/README.md)), **Slack / Lark** ([`examples/slack-lark-law-bot/`](./examples/slack-lark-law-bot/README.md)), **Discord** ([`examples/discord-law-bot/`](./examples/discord-law-bot/README.md)), and **Microsoft Teams** ([`examples/teams-law-bot/`](./examples/teams-law-bot/README.md)) Legal Bot & Legal Watch `HMAC-SHA256` webhook alert starters — all 5 chat bots support `/bieumau` (official `.gov.vn` forms) and `/hopdong` (curated `.docx` contracts).
- **8-SDK Cross-Conformance & Live Contract Smoke Verification:** `node --experimental-strip-types scripts/run-conformance.mjs` verifies full **TypeScript + Python + Go + PHP + .NET + Java + Rust + Ruby** 8-SDK conformance (37 REST v1 routes, 22 `MCP 2025-03-26` tools, Canonical URI, `TaxCode`, and HMAC-SHA256 golden vectors), and [`.github/workflows/contract-smoke.yml`](./.github/workflows/contract-smoke.yml) runs offline smoke tests daily (`node --test tests/smoke-live-contract.test.mjs`) while scheduled live OpenAPI v1 & 22-tool MCP parity checks activate via `ENABLE_LIVE_CONTRACT_SMOKE=true` (manual `workflow_dispatch` is always enabled; live steps gracefully skip on unkeyed non-scheduled runs). See [`ROADMAP.md`](./ROADMAP.md) ([Tiếng Việt](./ROADMAP.vi.md)) for release history and upcoming upstream milestones.

### 7. Interactive Developer Portal, Sandbox Explorer & LLM-Native Docs (`site/`)

Explore the live bilingual portal at **[https://dos.github.io/Luat/](https://dos.github.io/Luat/)** — featuring the 100% client-side **Interactive API & MCP Sandbox Explorer** (`#sandbox-explorer` covering all 27 REST v1 routes and 14 `MCP 2025-03-26` tools + `initialize` + `tools/list`, Prod/Beta toggle, live URI/ISO date validation, visual `EvidencePack` cards, Raw JSON tabs, and 1-click `$DOS_API_KEY` snippets), Canonical URI Inspector, and Web Crypto HMAC tester — or feed [`site/llms.txt`](./site/llms.txt) / [`site/llms-full.txt`](./site/llms-full.txt) directly to AI coding tools. Build locally into `site/dist/`:

```bash
node scripts/build-docs-site.mjs
# Generates site/llms.txt, site/llms-full.txt, and offline bundle in site/dist/
```

---

## Licensing & Open Data Attribution

- **Software, SDKs, Specs & Documentation in `DOS/Luat`:** Licensed under the [Apache License, Version 2.0](./LICENSE).
- **Official Vietnamese Normative Legal Texts:** Under Clause 2, Article 15 of the Vietnam Intellectual Property Law, official normative legal documents (*văn bản quy phạm pháp luật*) are excluded from copyright protection.
- **Bootstrap Open Dataset Attribution (Separate from Software License):** The underlying legal data pipeline incorporates open-licensed bootstrap metadata/corpus from [`th1nhng0/vietnamese-legal-documents`](https://huggingface.co/datasets/th1nhng0/vietnamese-legal-documents), licensed under **CC BY 4.0**. Dataset licensing is strictly separate from the `Apache-2.0` license of this repository; no corpus dumps are stored in `DOS/Luat`.
