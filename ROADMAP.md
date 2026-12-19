# Public Roadmap (`DOS/Luat`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./ROADMAP.vi.md) · [Main README](./README.md) · [Changelog](./CHANGELOG.md)

This roadmap tracks the **DOS Legal Open Ecosystem (`DOS/Luat`)** — public SDKs, MCP connectors, OpenAPI/JSON schemas, developer tooling, Agent Skills, and transparent benchmarks fronting **[Luat.app](https://luat.app)** and the unified DOS Legal Gateway (**REST `https://api.dos.ai/v1/law`**, **MCP `https://api.dos.ai/mcp/law`**, **[luat.app/api-mcp](https://luat.app/api-mcp)**).

---

## Architecture Boundary: Closed Core + Open Ecosystem

`DOS/Luat` (`Apache-2.0`) strictly maintains a clean separation between **open developer interfaces** and **proprietary core intelligence**:

| Layer | Repository | License | Scope |
| --- | --- | --- | --- |
| **Open Ecosystem** | `DOS/Luat` | `Apache-2.0` | Thin TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`sdks/go`), PHP (`sdks/php`), and C#/.NET (`sdks/dotnet`) SDKs; `dos-law-check` CLI, `pre-commit` hook & GitHub Action (`actions/audit-citations/`); `MCP 2025-03-26` manifest, 13 client configs, Claude Code plugin & AI rule packs (`mcp/`, `connectors/`, `server.json`); OpenAPI v1 & bilingual developer docs (`docs/`, `site/`); 6 Agent Skills (`skills/`); No-Code/spreadsheet templates (`workflows/`, `collections/`, `examples/`); Canonical URI, `EvidencePack`, Webhook & Benchmark specs (`specs/`, `benchmarks/`). |
| **Closed Core** | `DOS/DOS.AI` | Proprietary | Vietnamese legal corpus ingestion & normalization pipeline, Bitemporal Graph, Hybrid GraphRAG retrieval engine, Legal Wiki synthesis, human-approved Compliance Rules engine, Gold editorial workflow, `luat.app` web app, and `api.dos.ai` commercial gateway (DOS.Me OAuth 2.1, metering, tenant isolation). |

> **Dataset Licensing Note:** Official Vietnamese normative legal texts (*văn bản quy phạm pháp luật*) are excluded from copyright protection under Clause 2, Article 15 of the Vietnam Intellectual Property Law. Bootstrap open dataset metadata attribution (`CC BY 4.0`, `th1nhng0/vietnamese-legal-documents`) is strictly separate from the `Apache-2.0` software license of `DOS/Luat`; zero corpus dumps are stored in this repository.

---

## Shipped Milestones (`v0.1.0` – `v0.10.0`)

### `v0.1.0` (2026-12-11) — Specs, MCP, TS/Python SDKs & Conformance Foundation
- Established Closed Core + Open Ecosystem (`Apache-2.0`) repository layout and boundary guards.
- Published Canonical ELI/AKN URI grammar (15 `doc_type` codes, structural depth ordering), `EvidencePack` + 12-code `LawApiError` JSON Schema, flat discriminated-union `WebhookEvent` schema, Legal Ontology overview, and sanitized 8-axis `PublicBenchmarkReport` schema (`1.0.0`).
- Published OpenAPI 3.1.0 contract (`docs/openapi-v1.yaml`), `MCP 2025-03-26` 11-tool manifest (`mcp/tools.json`), initial IDE/AI client configs, thin TypeScript & Python SDKs (REST v1, Streamable HTTP MCP, constant-time HMAC-SHA256 webhooks), `dos-law-check` CLI, runnable examples, and cross-SDK conformance harness (`scripts/run-conformance.mjs`).

### `v0.2.0` (2026-12-11) — Resilience, AI Agent Tool Adapters & Bilingual Entry Docs
- Synchronized gateway routes (`feedback`, `annotations`, `openapi.json`, `entity_profile_id`) and bounded `429`/`503` retries with `Retry-After` & `X-Request-Id` diagnostics across TypeScript and Python SDKs.
- Added zero-dependency AI Agent tool adapters (`toOpenAiTools`, `toAnthropicTools`, `toGeminiTools`, and Python equivalents) plus `dos-law-check rest-check` and `dos-law-check init <client>`.
- Added ChatGPT Custom GPT Actions OpenAPI (`connectors/chatgpt/`), Vietnamese entry documentation (`README.vi.md`, `docs/vi/quickstart.md`), and deterministic benchmark scoreboard renderer (`scripts/render-scoreboard.mjs`).

### `v0.3.0` (2026-12-12) — Async Python, MCP Proxy, Diagnostics & Static Docs Portal
- Shipped zero-dependency `async`/`await` Python SDK (`AsyncDosLawClient`, `AsyncDosLawMcpClient`, `async_execute_law_tool`).
- Shipped `dos-law-check mcp-proxy` (`stdio`-to-Streamable-HTTP bridge) and `dos-law-check doctor` all-in-one diagnostics.
- Added zero-provider-SDK agent loop examples (OpenAI, Claude, Gemini), upgraded TypeScript SDK dev tooling to TypeScript 7, and launched the zero-dependency bilingual GitHub Pages developer portal (`site/`, `scripts/build-docs-site.mjs`).

### `v0.4.0` (2026-12-15) — Unified `api.dos.ai` Gateway, Catalog, 64 Provinces & API Collections
- **Unified Gateway Migration (`DOS/DOS.AI#10581`):** Standardized all REST (`https://api.dos.ai/v1/law`), Streamable HTTP MCP (`https://api.dos.ai/mcp/law`), and developer links (`https://luat.app/api-mcp`) around 1 base domain + 1 `dos_sk_...` API key.
- Finalized clean package branding (`@dos.ai/law` on npm, `dos-law` on PyPI) with keyless npm/PyPI OIDC Trusted Publishing (`.github/workflows/release.yml`).
- Synchronized `GET /catalog` (`browseCatalog` / `browse_catalog`), enriched `EvidenceItem` highlights & metadata, `AI_DISABLED` (13th `LawErrorCode`) + `locale` (`vi` | `en`) on `/as-of`, jurisdiction `scope` + all 64 canonical `VietnamProvinceCode` slugs, and 5 advanced search filters (`doc_type`, `status`, `issuer`, `year`, `search_in`).
- Completed full Vietnamese developer docs (`docs/vi/`), framework guides (Vercel AI SDK, LangChain, OpenAI Agents SDK), deterministic Postman/Insomnia/Bruno collections (`collections/`), and interactive Canonical URI Inspector + Web Crypto HMAC tester in `site/`.

### `v0.5.0` (2026-12-16) — Go SDK, Agent Skills, No-Code Workflows, `audit-citations` & 13 MCP Clients
- Shipped zero-dependency **Go SDK** (`sdks/go`, `github.com/DOS/Luat/sdks/go`) with 19 REST operations, Streamable HTTP MCP client, Canonical URI helpers, and HMAC-SHA256 verification.
- Published Official MCP Registry manifest (`server.json` for `ai.dos/law`) and 3 open Vietnamese Legal Agent Skills (`skills/`: `vn-law-research`, `vn-citation-verify`, `vn-compliance-check`).
- Expanded local MCP client configs to **13 clients** (adding Windsurf, Zed, Cline/Roo Code, JetBrains AI, Cherry Studio) with full TypeScript & Python `init` CLI parity.
- Added **n8n** & **Dify** no-code templates (`workflows/`), **Google Sheets** custom formulas (`examples/google-sheets/`), **Telegram Law Bot** starter (`examples/telegram-law-bot/`), `audit-citations` CLI/library across `@dos.ai/law` and `dos-law`, daily live contract smoke CI (`.github/workflows/contract-smoke.yml`), Luat.app `#0AA06E` SVG branding, `llms.txt` / `llms-full.txt`, and 1-click API Snippet Generator.

---

### `v0.6.0` (2026-12-16) — Sandbox Explorer, Go Conformance, `audit-citations` Action, CrewAI/LlamaIndex & Zalo/Slack/Lark Bots

All five Wave `v0.6.0` deliverables are **Shipped / Ready** on `main` (release-ready via [`#129`](https://github.com/DOS/Luat/issues/129)):

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Zalo OA & Slack/Lark Bot & Legal Watch Alert Starters** | [`#119`](https://github.com/DOS/Luat/issues/119) (PR `#128`) | **Shipped:** Zero-extra-dependency Node 22+ starters (`examples/zalo-oa-law-bot/`, `examples/slack-lark-law-bot/`) with constant-time webhook signature verification (`X-ZEvent-Signature`, `X-Slack-Signature`, `X-Lark-Signature` / AES-256-CBC) and Legal Watch fan-out. |
| **Reusable `audit-citations` GitHub Action & Bilingual Roadmap** | [`#120`](https://github.com/DOS/Luat/issues/120) (PR `#125`) | **Shipped:** Composite GitHub Action (`actions/audit-citations/`) with workspace-bounded globs, offline/live modes, escaped PR annotations, `$GITHUB_STEP_SUMMARY` tables, and `ROADMAP.md` / `ROADMAP.vi.md`. |
| **CrewAI & LlamaIndex Python Integration Templates** | [`#121`](https://github.com/DOS/Luat/issues/121) (PR `#126`) | **Shipped:** Offline-verifiable and live Python integration guides/templates (`docs/integrations/{crewai,llamaindex}.md`, `examples/python/integration_{crewai,llamaindex}.py`) connecting `dos-law` to CrewAI and LlamaIndex. |
| **Go SDK Cross-SDK Conformance Parity** | [`#122`](https://github.com/DOS/Luat/issues/122) (PR `#124`) | **Shipped:** Integrated `sdks/go/cmd/conformance` into `scripts/run-conformance.mjs` and CI to verify TypeScript + Python + Go 3-SDK parity on REST v1, `MCP 2025-03-26`, Canonical URI, and HMAC-SHA256 golden vectors. |
| **Offline Interactive API & MCP Sandbox Explorer** | [`#123`](https://github.com/DOS/Luat/issues/123) (PR `#127`) | **Shipped:** Upgraded `site/` with a 100% client-side, zero-network Interactive API & MCP Sandbox Explorer (`#sandbox-explorer`) rendering `EvidencePack` previews, JSON-RPC payloads, and `$DOS_API_KEY` commands. |

---

### `v0.7.0` (2026-12-17) — Discord & Teams Bots, Google ADK / PydanticAI / Claude Agent SDK, `pre-commit` Hook, 4 Scenario Packs & MCP Registry Publishing

All five Wave `v0.7.0` deliverables are **Shipped / Ready** on `main` (release-ready via [`#141`](https://github.com/DOS/Luat/issues/141)):

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Discord & Microsoft Teams Legal Bot & Legal Watch Alert Starters** | [`#131`](https://github.com/DOS/Luat/issues/131) (PR `#139`) | **Shipped:** Zero-extra-dependency Node 22+ starters (`examples/discord-law-bot/`, `examples/teams-law-bot/`) with native Ed25519 (`crypto.verify`) / HMAC (`crypto.timingSafeEqual`) signature verification, Discord Embeds, Teams Adaptive Cards v1.4, SSRF-guarded outbound webhooks, and Legal Watch `HMAC-SHA256` alerts. |
| **Google ADK & PydanticAI Python Guides & Templates** | [`#132`](https://github.com/DOS/Luat/issues/132) (PR `#138`) | **Shipped:** Zero-dependency Python guides and offline/live templates (`docs/integrations/{google-adk,pydantic-ai}.md`, `docs/vi/integrations-{google-adk,pydantic-ai}.md`, `examples/python/integration_{google_adk,pydantic_ai}.py`) with `FunctionTool`/`BaseToolset` and async `RunContext[DosLawDeps]` + `StructuredLegalAnswer` fail-closed citation guards. |
| **Claude Agent SDK Template & `pre-commit` Citation Audit Hook** | [`#133`](https://github.com/DOS/Luat/issues/133) (PR `#140`) | **Shipped:** TypeScript Claude Agent SDK integration (`examples/typescript/integration-claude-agent.ts`, `docs/integrations/claude-agent-sdk.md`) with fail-closed `PreToolUse`/`PostToolUse` hooks, plus `.pre-commit-hooks.yaml`, `scripts/precommit-audit-citations.mjs`, and bilingual `pre-commit` docs (`docs/pre-commit.md`, `docs/vi/pre-commit.md`). |
| **Real-World Vietnamese Legal Workflow Scenario Packs** | [`#134`](https://github.com/DOS/Luat/issues/134) (PR `#136`) | **Shipped:** Added 4 sequential 4-step workflow scenario packs (`VAT & Tax Transitions 2025 → 2026`, `E-Invoice & Accounting`, `Labor & Social Insurance`, `Legal Watch Monitoring`) across Postman, Insomnia, and Bruno (`collections/`, `scripts/generate-collections.mjs`, `tests/collections-scenarios.test.mjs`). |
| **Official MCP Registry Publishing Workflow, Validator & npm `mcpName`** | [`#135`](https://github.com/DOS/Luat/issues/135) (PR `#137`), [`#141`](https://github.com/DOS/Luat/issues/141) | **Shipped:** Added opt-in `.github/workflows/mcp-registry-publish.yml`, zero-dep `scripts/validate-mcp-registry.mjs` (`--require-mcp-name` wired in CI), bilingual guide (`docs/mcp-registry.md`, `docs/vi/mcp-registry.md`), and `"mcpName": "ai.dos/law"` in `sdks/typescript/package.json`. |

---

### `v0.8.0` (2026-12-17) — PHP & .NET SDKs, 5-SDK Conformance, Excel Office Scripts, 6 Agent Skills, Make.com / Flowise, Claude Code Plugin & AI Rule Packs

All Wave `v0.8.0` deliverables are **Shipped / Ready** on `main` (release-ready via [`#155`](https://github.com/DOS/Luat/issues/155)):

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Contract Smoke Scheduling & Optional `DOS_API_KEY` Gate** | [`#143`](https://github.com/DOS/Luat/issues/143) (PR `#144`) | **Shipped:** Separated always-on offline smoke tests from scheduled live OpenAPI/MCP checks (`ENABLE_LIVE_CONTRACT_SMOKE == 'true'`) and safely skipped unkeyed live steps on non-scheduled triggers unless required. |
| **Microsoft Excel Office Scripts & 3 Enterprise Legal Agent Skills** | [`#145`](https://github.com/DOS/Luat/issues/145) (PR `#152`) | **Shipped:** Added Excel TypeScript Office Script (`examples/excel-office-scripts/dos-law-excel.osts` + Power Automate flow + `dos-law-excel-core.mjs` tests) and expanded `skills/` to **6 skills** (`vn-contract-review`, `vn-tax-deadline-check`, `vn-labor-hr-check`). |
| **Zero-Dependency PHP 8.2+ SDK (`sdks/php`, `dos-ai/law`)** | [`#146`](https://github.com/DOS/Luat/issues/146) (PR `#153`) | **Shipped:** Pure PHP 8.2+ REST v1 (`DosLawClient`), `MCP 2025-03-26` (`DosLawMcpClient`), Canonical `Uri`, constant-time `Webhooks`, `Autoload.php`, unit tests & `bin/conformance.php`. |
| **Zero-Dependency C# / .NET 8+ SDK (`sdks/dotnet`, `Dos.Law`)** | [`#147`](https://github.com/DOS/Luat/issues/147) (PR `#151`) | **Shipped:** 100% .NET BCL SDK (`DosLawClient`, `DosLawMcpClient`, `CanonicalUri`, `WebhookVerifier`, `LawConstants`), unit tests & `Dos.Law.Conformance` runner. |
| **Make.com Scenario Blueprints & Flowise Agentflow / Custom Tools** | [`#148`](https://github.com/DOS/Luat/issues/148) (PR `#154`) | **Shipped:** Added importable Make.com search/verify & Legal Watch webhook blueprints (`workflows/make/`) and Flowise Agentflow V2 + 4-tool bundle (`workflows/flowise/`) with offline sandbox tests. |
| **Claude Code Plugin (`dos-law`) & IDE AI Coding Rule Packs** | [`#149`](https://github.com/DOS/Luat/issues/149) (PR `#150`) | **Shipped:** Added `connectors/claude-code-plugin/` (`.mcp.json` + `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`) and drop-in `connectors/ai-rules/` for Cursor, Windsurf, Copilot & `CLAUDE.md`. |
| **Wave `v0.8.0` 5-SDK Conformance, CI Jobs & Portal Sync** | [`#155`](https://github.com/DOS/Luat/issues/155) | **Shipped:** Wired PHP & .NET into `scripts/run-conformance.mjs` (**5-SDK parity**), `.github/workflows/ci.yml`, and `.github/workflows/release.yml`, bumped ecosystem manifests to `0.8.0`, and synced `site/` & `llms*.txt`. |

---

## Upcoming Upstream-Gated Milestones

These ecosystem expansions depend on upstream `DOS/DOS.AI` core/gateway releases or owner-approved publication gates before OpenAPI/SDK/docs integration lands in `DOS/Luat`:

| Milestone | Tracking | Upstream Gate | Planned Open Ecosystem Scope |
| --- | --- | --- | --- |
| **Administrative Procedures (`TTHC`)** | Upstream `DOS/DOS.AI` | Core TTHC corpus ingestion, schema & REST/MCP gateway endpoints | OpenAPI v1 routes, MCP tool schemas, Canonical URI / `EvidencePack` extensions, and typed TS/Python/Go/PHP/.NET SDK helpers for Vietnamese administrative procedures (*thủ tục hành chính*: dossiers, timelines, fees, authorities, and legal bases). |
| **Enhanced Legal Watch Alerts** | Upstream `DOS/DOS.AI` | Legal Watch pipeline & granular change-diff webhook rollout | Extended `WebhookEvent` schema variants, clause-level diff alert templates, and channel starters for proactive regulatory monitoring. |
| **Legal Risk Lookup** | Upstream `DOS/DOS.AI` | Compliance risk engine & API contract publication | Public schema, OpenAPI/MCP documentation, and SDK methods for structured statutory risk & penalty lookup anchored to Gold `version_id`s. |
| **Vietnamese Legal AI Benchmark Scoreboard** | [`#5`](https://github.com/DOS/Luat/issues/5) | `DOS/DOS.AI#9835` (`packages/luat-eval`) Wave 1 Stream 4 Beta corpus runs | Publish sanitized `v0.1.0` 8-axis benchmark JSON & Markdown reports under `benchmarks/scoreboards/reports/` and update `benchmarks/README.md` via `scripts/render-scoreboard.mjs`. |
| **Official MCP Registry Listing & Registry Releases** | [`server.json`](./server.json) | Owner approval & `ENABLE_REGISTRY_PUBLISH` / `ENABLE_MCP_REGISTRY_PUBLISH` activation | Workflows, `mcpName`, and validators are ready; awaiting tag-gated publishing of `@dos.ai/law` (npm) & `dos-law` (PyPI) and live submission of `ai.dos/law` to the Official MCP Registry. |

---

## Contributing

Contributions to thin SDKs, client connectors, documentation, Agent Skills, workflow templates, and tests are welcome — please review [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`SECURITY.md`](./SECURITY.md) before opening a pull request.
