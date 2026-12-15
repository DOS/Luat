# DOS Legal Open Ecosystem (`DOS/Luat`)

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](./LICENSE)
[![MCP Protocol](https://img.shields.io/badge/MCP-2025--03--26-0a7ea4.svg)](./mcp/README.md)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Vietnamese Docs Hub (`docs/vi/`)](./docs/vi/README.md)

**Closed-Core, Open-Ecosystem Vietnamese Legal Intelligence Infrastructure for Humans & AI Agents.**

- **For Humans — [Luat.app](https://luat.app)** (*Powered by DOS*): Free Vietnamese legal search portal with structured articles, amendment/repeal timelines, version diffs, official source links, and practitioner feedback.
- **For Developers & AI Agents — [api.dos.ai/v1/law](https://luat.app/api-mcp)** (*Unified DOS Gateway*): Versioned REST API (`https://api.dos.ai/v1/law`, OpenAPI v1), Streamable HTTP MCP Server (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 11 structured tools), and HMAC-SHA256 signed Legal Watch webhooks — **1 unified base domain (`api.dos.ai`) + 1 `dos_sk_...` API key across the entire DOS ecosystem** (replaces the retired `law.dos.ai` subdomain).

> **Contract Sync Status:** Public specs, OpenAPI v1 REST routes, `MCP 2025-03-26` 11-tool `inputSchema`/`outputSchema` + handshake, thin TypeScript/Python SDKs, and public Benchmark Report schema (`1.0.0`) are **100% synchronized** with `packages/luat-contracts`, `packages/luat-eval`, and `apps/luat-api`.
>
> **Unified Gateway & Web Connectors:** **1 unified base domain (`api.dos.ai`) + 1 `dos_sk_...` API key** serves all DOS Legal Core APIs — Production REST `https://api.dos.ai/v1/law` (Beta: `https://beta-api.dos.ai/v1/law`), Remote MCP `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`), and OpenAPI discovery `GET https://api.dos.ai/v1/law/openapi.json` (see **[luat.app/api-mcp](https://luat.app/api-mcp)** and [`app.dos.ai`](https://app.dos.ai)). **Claude.ai Web/Mobile** and **ChatGPT Connector** users connect directly to `https://api.dos.ai/mcp/law` with zero local setup (1-click **DOS.Me OAuth 2.1** is handled server-side on `api.dos.ai`).

---

## Architecture Boundary: Closed Core + Open Ecosystem

`DOS/Luat` (`Apache-2.0`) is the **thin public Open Ecosystem repository**. All proprietary core processing engines, verified Gold data operations, `luat.app` web application, and `api.dos.ai` commercial gateway run privately in `DOS/DOS.AI`.

| Layer | Location | License |
|---|---|---|
| Thin TypeScript (`@dos.ai/law`) & Python (`dos-law`) SDKs (REST, MCP, retries, AI tool adapters, `dos-law-check` CLI) | `DOS/Luat` (`sdks/`) | `Apache-2.0` |
| Local CLI/IDE MCP Configs (Claude, Gemini CLI, Codex, VS Code, Cursor, Antigravity, DOSClaw) & Custom GPT Action OpenAPI | `DOS/Luat` (`connectors/`, `mcp/`) | `Apache-2.0` |
| Public OpenAPI v1 & 11-Tool MCP Documentation | `DOS/Luat` (`docs/`) | `Apache-2.0` |
| Canonical ELI/AKN URI, `EvidencePack`, Legal Ontology, Webhook & Benchmark Report Specs | `DOS/Luat` (`specs/`) | `Apache-2.0` |
| Public Vietnamese Legal AI Benchmark Methodology & Scoreboards | `DOS/Luat` (`benchmarks/`) | `Apache-2.0` |
| Legal Corpus Pipeline, Bitemporal Graph, Hybrid GraphRAG, Legal Wiki, Compliance Rules, `luat.app`, `api.dos.ai` Gateway | `DOS/DOS.AI` (Private) | Proprietary |

---

## Repository Map

```text
.
├── collections/           # Ready-to-import Postman, Insomnia & Bruno API collections synced with OpenAPI v1
├── connectors/            # Setup guides & trimmed Custom GPT Action OpenAPI for ChatGPT, Claude, Gemini, Codex, VS Code
├── docs/                  # Quickstart, auth & tiers, 11-tool MCP docs, OpenAPI v1, AI Agent guides, Vietnamese suite (docs/vi/)
├── examples/              # Runnable TypeScript & Python REST, MCP, and HMAC webhook receiver examples
├── specs/                 # Canonical URI grammar, EvidencePack, Webhook & Benchmark JSON Schemas, Legal Ontology
├── mcp/                   # MCP 2025-03-26 tool manifest + local configs for Claude, Gemini CLI, Codex, VS Code, Cursor, Antigravity, DOSClaw
├── sdks/
│   ├── typescript/        # @dos.ai/law (zero-dep Node 20+ REST + MCP + HMAC webhook verifier)
│   └── python/            # dos-law (zero-dep Python 3.11+ REST + MCP + HMAC webhook verifier)
├── tests/conformance/     # Golden JSON Schema & Vietnamese UTF-8 cross-SDK HMAC test fixtures
├── benchmarks/            # 8-axis Vietnamese Legal AI Benchmark methodology & scoreboards
├── site/                  # Bilingual (VI/EN) zero-dependency interactive developer portal source
└── scripts/               # Spec, conformance, docs portal, and repository boundary hygiene validators
```

---

## Quickstart

> **AI Frameworks & Runnable Examples:** Connect **Vercel AI SDK**, **LangChain**, **OpenAI Agents SDK**, Claude, or Gemini with zero-dependency tool adapters — see [`docs/integrations/README.md`](./docs/integrations/README.md) ([Tiếng Việt](./docs/vi/integrations.md)) and offline-verifiable templates in [`examples/README.md`](./examples/README.md).
>
> **Vietnamese Docs & API Collections:** Browse the complete Vietnamese developer documentation suite at [`docs/vi/README.md`](./docs/vi/README.md), and import ready-to-use Postman, Insomnia, and Bruno API collections from [`collections/README.md`](./collections/README.md).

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

Ready-to-use templates for Claude Desktop, Claude Code, Gemini CLI, OpenAI Codex CLI, VS Code, Cursor, Antigravity, and OpenClaw/DOSClaw are in [`mcp/configs/`](./mcp/configs/) and [`connectors/`](./connectors/README.md) (including ChatGPT Custom GPT Actions). See [`docs/mcp-tools.md`](./docs/mcp-tools.md) for all 11 tools.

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

### 4. Verify Legal Watch Webhooks (HMAC-SHA256)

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

### 5. Interactive Bilingual Developer Portal (`site/`)

Build and preview the offline-friendly Vietnamese/English portal (11 MCP tools, 19 REST v1 operations, 8 local CLI/IDE configs, and Custom GPT OpenAPI) into `site/dist/`:

```bash
node scripts/build-docs-site.mjs
# Open site/dist/index.html directly or serve site/dist/
```

---

## Licensing & Open Data Attribution

- **Software, SDKs, Specs & Documentation in `DOS/Luat`:** Licensed under the [Apache License, Version 2.0](./LICENSE).
- **Official Vietnamese Normative Legal Texts:** Under Clause 2, Article 15 of the Vietnam Intellectual Property Law, official normative legal documents (*văn bản quy phạm pháp luật*) are excluded from copyright protection.
- **Bootstrap Open Dataset Attribution (Separate from Software License):** The underlying legal data pipeline incorporates open-licensed bootstrap metadata/corpus from [`th1nhng0/vietnamese-legal-documents`](https://huggingface.co/datasets/th1nhng0/vietnamese-legal-documents), licensed under **CC BY 4.0**. Dataset licensing is strictly separate from the `Apache-2.0` license of this repository; no corpus dumps are stored in `DOS/Luat`.
