# Quickstart Guide

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./vi/quickstart.md)

## 1. Free Web Portal for Humans (`Luat.app`)

Visit **[https://luat.app](https://luat.app)** to search Vietnamese normative legal documents for free, browse structured articles, inspect amendment/repeal timelines, compare versions side by side, and submit practitioner feedback.

Sign in with **DOS.Me SSO** to unlock tenant-isolated bookmarks, private per-article notes, and Legal Watch alerts.

---

## 2. Unified Developer API & MCP Platform (`api.dos.ai`)

> **1 Unified Base Domain + Dual Auth (`dos_sk_...` & `DOS.Me` OAuth 2.1):** All 37 DOS Legal Core REST v1 operations across 34 paths (`https://api.dos.ai/v1/law`, Beta: `https://beta-api.dos.ai/v1/law`), the 22-tool Remote MCP server (`https://api.dos.ai/mcp/law`, Beta: `https://beta-api.dos.ai/mcp/law`), and OpenAPI discovery (`GET https://api.dos.ai/v1/law/openapi.json`) run on the unified `api.dos.ai` gateway with **1 unified `dos_sk_...` API key** or **1-click `DOS.Me` OAuth 2.1** (PKCE S256, scopes `law:read`, `law:risk:read`, `law:watch:write`, rolled out via Gateway `LAW_MCP_OAUTH_ENABLED`). See **[https://luat.app/api-mcp](https://luat.app/api-mcp)**.
>
> **Availability Note (Production & Beta):** Production `https://api.dos.ai/v1/law` (`200 OK` on `/openapi.json`) and `https://api.dos.ai/mcp/law` (live `dos_sk_*` auth gate) are **LIVE** alongside Beta (`https://beta-api.dos.ai/v1/law` and `https://beta-api.dos.ai/mcp/law`). `DOS.Me` Remote MCP OAuth 2.1 rolls out separately via Gateway `LAW_MCP_OAUTH_ENABLED`, and scheduled live contract smoke checks in [`.github/workflows/contract-smoke.yml`](../.github/workflows/contract-smoke.yml) activate via `ENABLE_LIVE_CONTRACT_SMOKE=true` once Production `/v1/law/openapi.json` exports all 27 paths and `DOS_SMOKE_API_KEY` is configured.

### Obtain an API Key (`dos_sk_...`)

1. Sign in to **[https://app.dos.ai](https://app.dos.ai)** with your `DOS.Me` account.
2. Open **Developer Settings -> API Keys** and create a scoped key (`dos_sk_...`).
3. Export it in your shell (never commit keys to Git):

```bash
export DOS_API_KEY="dos_sk_..."
```

### First REST Call (`curl`)

```bash
curl -sS -X POST "https://api.dos.ai/v1/law/search" \
  -H "Authorization: Bearer ${DOS_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "hóa đơn điện tử khởi tạo từ máy tính tiền",
    "domains": ["tax", "e-invoices"],
    "as_of_date": "2026-01-01",
    "min_tier": "silver",
    "limit": 5
  }'
```

### Check Point-in-Time Effectiveness (`POST /v1/law/effectiveness`)

```bash
curl -sS -X POST "https://api.dos.ai/v1/law/effectiveness" \
  -H "Authorization: Bearer ${DOS_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{
    "doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
    "as_of_date": "2025-12-31"
  }'
```

### TypeScript (`@dos.ai/law`)

```ts
import { DosLawClient, DosLawMcpClient } from "@dos.ai/law";

// REST v1
const rest = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const pack = await rest.searchLaws({
  query: "thời điểm lập hóa đơn điện tử",
  as_of_date: "2025-12-31",
});

// Streamable HTTP MCP (2025-03-26)
const mcp = new DosLawMcpClient({ apiKey: process.env.DOS_API_KEY! });
const tools = await mcp.listTools();
```

### Python (`dos-law`)

```python
import os
from dos_law import DosLawClient, DosLawMcpClient

# REST v1
rest = DosLawClient(api_key=os.environ["DOS_API_KEY"])
pack = rest.search_laws(
    query="thời điểm lập hóa đơn điện tử",
    as_of_date="2025-12-31",
)

# Streamable HTTP MCP (2025-03-26)
mcp = DosLawMcpClient(api_key=os.environ["DOS_API_KEY"])
tools = mcp.list_tools()
```

### Verify REST, MCP & Local Webhooks in One Command (`dos-law-check`)

```bash
# All-in-one diagnostic report (Node.js >= 20, env hygiene without printing secrets, REST OpenAPI/search, MCP handshake, optional portal)
npx --package @dos.ai/law dos-law-check doctor
DOS_API_KEY="dos_sk_..." DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx --package @dos.ai/law dos-law-check doctor --portal-url https://beta.luat.app

DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check rest-check
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check mcp-check
DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx --package @dos.ai/law dos-law-check webhook-send --url http://127.0.0.1:8787

# Browse the legal catalog with optional trimmed in-catalog search (`q`, 1..160 chars; responses may include optional `degraded: true` with `Cache-Control: no-store`)
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check catalog --q "hóa đơn điện tử" --domain tax --limit 5

# Search/inspect Official Legal Templates & Supreme Court Precedents (also available via Python `dos-law-check`)
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates "tờ khai thuế" --status valid --limit 5
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check templates --id proc:1.004914:1 --as-of 2026-01-01 --json
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check precedents "hợp đồng mua bán" --domain civil --status active --limit 5
DOS_API_KEY="dos_sk_..." npx --package @dos.ai/law dos-law-check precedents --slug an-le-so-01-2016-al --json

# Offline validators (zero network, no API key required — exit 0 valid / 1 invalid)
npx --package @dos.ai/law dos-law-check templates --validate-id proc:1.004914:1
npx --package @dos.ai/law dos-law-check templates --check-url https://dichvucong.gov.vn/files/mau-01.docx
npx --package @dos.ai/law dos-law-check precedents --validate-slug an-le-so-01-2016-al

# Native zero-dependency `dos-law-check` CLIs ship across all 7/7 Official SDKs (TS, Python, Go, Rust, .NET, PHP, Java/Kotlin)
(cd sdks/go && go run ./cmd/dos-law-check doctor --mock --json)
(cd sdks/rust && cargo run --bin dos-law-check -- mcp-test --mock --all --json)
(cd sdks/dotnet && dotnet run --project src/Dos.Law.Cli -- templates --validate-id curated:hop-dong-lao-dong)
php sdks/php/bin/dos-law-check doctor --mock --json
java -cp /path/to/dos-law.jar ai.dos.law.DosLawCheckCli mcp-test --mock --all --json
```

Or print any of the 17 local MCP client configs (`claude-desktop`, `claude-code`, `gemini-cli`, `codex-cli`, `vscode`, `cursor`, `antigravity`, `dosclaw`, `windsurf`, `zed`, `cline`, `jetbrains`, `cherry-studio`, `opencode`, `goose`, `continue`, `amazon-q`) — and non-destructively merge JSON configs (TOML/YAML overwrite only with `--force`) — via `npx --package @dos.ai/law dos-law-check init <client> [--write <path>] [--force]` (or `dos-law-check init --list`).

### Next Steps
- [Full-Stack Web App Starters (Next.js, Nuxt, SvelteKit, FastAPI, Django 5)](./ecosystem/web-starters.md)
- [Mobile & Edge Runtime Starters (React Native/Expo, Flutter/Dart 3, Cloudflare Workers, Deno Deploy)](./ecosystem/mobile-and-edge.md)
- [Interactive Walkthroughs, Cloud Sandboxes & Playwright Demos](./ecosystem/interactive-walkthroughs.md)
- [AI Agent & Framework Integration Guides (Vercel AI SDK, OpenAI Agents, LangChain, MCP Clients)](./integrations/README.md)
- [Anti-Hallucination Citation Prompt Patterns](./integrations/citation-prompt-patterns.md)
- [Runnable TypeScript & Python Examples](../examples/README.md)
- [Authentication & Webhook Verification](./authentication.md)
- [22-Tool MCP Reference (`MCP 2025-03-26`)](./mcp-tools.md)
- [OpenAPI v1 Specification (37 REST Operations / 34 Paths)](./openapi-v1.yaml)
- [Canonical URI & EvidencePack Specs](../specs/canonical-uri.md)
