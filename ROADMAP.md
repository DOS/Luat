# Public Roadmap (`DOS/Luat`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./ROADMAP.vi.md) · [Main README](./README.md) · [Changelog](./CHANGELOG.md)

This roadmap tracks the **DOS Legal Open Ecosystem (`DOS/Luat`)** — public SDKs, MCP connectors, OpenAPI/JSON schemas, developer tooling, Agent Skills, and transparent benchmarks fronting **[Luat.app](https://luat.app)** and the unified DOS Legal Gateway (**REST `https://api.dos.ai/v1/law`**, **MCP `https://api.dos.ai/mcp/law`**, **[luat.app/api-mcp](https://luat.app/api-mcp)**).

---

## Architecture Boundary: Closed Core + Open Ecosystem

`DOS/Luat` (`Apache-2.0`) strictly maintains a clean separation between **open developer interfaces** and **proprietary core intelligence**:

| Layer | Repository | License | Scope |
| --- | --- | --- | --- |
| **Open Ecosystem** | `DOS/Luat` | `Apache-2.0` | 8 zero-dependency SDKs — TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`sdks/go`), PHP (`sdks/php`), C#/.NET (`sdks/dotnet`), Java/Kotlin (`sdks/java`), Rust (`sdks/rust`), and Ruby (`sdks/ruby`); `dos-law-check` CLI (7/7 SDKs), `pre-commit` hook & GitHub Action (`actions/audit-citations/`); `MCP 2025-03-26` 22-tool manifest, 17 client configs, Claude Code plugin & AI rule packs (`mcp/`, `connectors/`, `server.json`); OpenAPI v1 (37 ops across 34 paths) & bilingual developer docs (`docs/`, `site/`); 16 Agent Skills (`skills/`); No-Code/spreadsheet templates (`workflows/`, `collections/`, `examples/`); Canonical URI, `EvidencePack`, Webhook & Benchmark specs (`specs/`, `benchmarks/`). |
| **Closed Core** | `DOS/DOS.AI` | Proprietary | Vietnamese legal corpus ingestion & normalization pipeline, Bitemporal Graph, Hybrid GraphRAG retrieval engine, Legal Wiki synthesis, human-approved Compliance Rules engine, Gold editorial workflow, `luat.app` web app, and `api.dos.ai` commercial gateway (DOS.Me OAuth 2.1, metering, tenant isolation). |

> **Dataset Licensing Note:** Official Vietnamese normative legal texts (*văn bản quy phạm pháp luật*) are excluded from copyright protection under Clause 2, Article 15 of the Vietnam Intellectual Property Law. Bootstrap open dataset metadata attribution (`CC BY 4.0`, `th1nhng0/vietnamese-legal-documents`) is strictly separate from the `Apache-2.0` software license of `DOS/Luat`; zero corpus dumps are stored in this repository.

---

## Shipped Milestones (`v0.1.0` – `v0.51.0`)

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

### `v0.9.0` (2026-12-17) — Business Risk & MST Watchlist, 26-Route OpenAPI, 13-Tool MCP, OAuth 2.1 Docs & 7th Agent Skill

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Business Risk & MST Watchlist Across 5 SDKs (`TS`, `Python`, `Go`, `PHP`, `.NET`)** | [`#156`](https://github.com/DOS/Luat/issues/156)–[`#161`](https://github.com/DOS/Luat/issues/161) | **Shipped:** Added `GET /entitlements`, `POST /risk/lookup`, `POST /risk/invoice-check`, `GET/POST/DELETE /risk/watchlist`, `POST /risk/corrections`, `check_business_risk` & `check_invoice_vendor_risk` MCP tools, `TaxCode` helpers, and Business Risk webhook events (`business.risk.detected`, `business.status.changed`). |
| **26-Route OpenAPI v1, 13-Tool MCP, OAuth 2.1 Docs & 5th Scenario Pack** | [`#162`](https://github.com/DOS/Luat/issues/162) | **Shipped:** Synchronized OpenAPI v1 (26 routes + `DOSMeOAuth2` PKCE S256), `mcp/tools.json` (13 tools), 4-branch `WebhookEvent` schema, Postman/Insomnia/Bruno collections + Business Risk invoice audit scenario pack, and offline Sandbox Explorer fixtures. |
| **7th Agent Skill (`vn-invoice-vendor-risk-check`) & TS Audit Starter** | [`#163`](https://github.com/DOS/Luat/issues/163) (PR `#170`) | **Shipped:** Added `skills/vn-invoice-vendor-risk-check/` (Law 48/2024/QH15 5,000,000 VND cashless threshold, Decree 125/2020/NĐ-CP) and zero-extra-dependency TypeScript starter `examples/typescript/business-risk-audit.ts`. |

---

### `v0.10.0` (2026-12-19) — Regulatory Impact Assessment (`POST /compliance/impact`, 27-Route OpenAPI & 14-Tool MCP)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Regulatory Impact Assessment Across 5 SDKs (`TS`, `Python`, `Go`, `PHP`, `.NET`)** | [`#173`](https://github.com/DOS/Luat/issues/173)–[`#177`](https://github.com/DOS/Luat/issues/177) (PR `#179`–`#183`) | **Shipped:** Added `POST /v1/law/compliance/impact` and `assess_regulatory_impact` MCP tool with strict client-side validation (`date_a <= date_b`, server-bound `tenant_org_id` guard) and typed diff/delta models. |
| **27-Route OpenAPI v1, 14-Tool MCP, Collections, Connectors & Portal Sync** | [`#178`](https://github.com/DOS/Luat/issues/178) (PR `#184`) | **Shipped:** Expanded OpenAPI to 27 routes, `mcp/tools.json` to 14 tools (canonical position #12), flipped default agent adapters to 14 tools, regenerated collections/AI rules/Claude Code plugin/`site/`, and expanded 5-SDK conformance. |

---

### `v0.11.0` (2026-12-19) — Zero-Dependency Java 17+/Kotlin & Rust SDKs + 7-SDK Cross-Conformance

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Zero-Dependency Java 17+ / Kotlin SDK (`sdks/java`, `ai.dos:dos-law`)** | [`#185`](https://github.com/DOS/Luat/issues/185) (PR `#188`) | **Shipped:** Pure JDK 17+ stdlib (`java.net.http.HttpClient`, `javax.crypto.Mac`, zero `<dependencies>`) covering all 27 REST v1 operations, 14 `MCP 2025-03-26` tools (JSON + SSE), Canonical URI, `TaxCode`, HMAC-SHA256 webhooks, unit tests & `ConformanceMain`. |
| **Zero-Dependency Rust SDK (`sdks/rust`, `dos-law`)** | [`#186`](https://github.com/DOS/Luat/issues/186) (PR `#189`) | **Shipped:** Pure Rust 1.75+ stdlib (`#![forbid(unsafe_code)]`, zero crate dependencies) covering all 27 REST v1 operations, 14 `MCP 2025-03-26` tools, Canonical URI, `TaxCode`, constant-time HMAC-SHA256 webhooks, unit/integration tests & `src/bin/conformance.rs`. |
| **Wave `v0.11.0` 7-SDK Conformance, CI/Release Wiring & Portal Sync** | [`#187`](https://github.com/DOS/Luat/issues/187) | **Shipped:** Wired `java-sdk` & `rust-sdk` into `.github/workflows/ci.yml` (10 CI checks) and `.github/workflows/release.yml`, expanded `scripts/run-conformance.mjs` to **7-SDK parity** (TS/Python/Go/PHP/.NET/Java/Rust), bumped active version to `0.11.0`, and synced bilingual READMEs, Roadmap & `site/`. |

---

### `v0.12.0` (2026-12-19) — Multi-Registry SDK Publishing Automation (NuGet, crates.io, Maven Central Portal, Packagist) & 7-SDK Manifest Validator

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **NuGet Packaging Hardening (`Dos.Law`)** | [`#191`](https://github.com/DOS/Luat/issues/191) | **Shipped:** Hardened `sdks/dotnet/src/Dos.Law/Dos.Law.csproj` (`PackageReadmeFile`, `IncludeSymbols`, `snupkg`, `Deterministic`). |
| **Rust crates.io Packaging Hardening (`dos-law`)** | [`#192`](https://github.com/DOS/Luat/issues/192) | **Shipped:** Hardened `sdks/rust/Cargo.toml` (`authors`, `readme`, `include`, offline `cargo package` readiness). |
| **Zero-Maven Central Portal Bundle Packager (`scripts/pack-java-bundle.mjs`)** | [`#193`](https://github.com/DOS/Luat/issues/193) | **Shipped:** Pure Node.js + JDK 17+/21 packager producing `.jar`, `-sources.jar`, `-javadoc.jar`, `.pom`, `.md5`/`.sha1` checksums, optional GPG `.asc` signatures, and Central Portal upload `.zip` without `META-INF/MANIFEST.MF`. |
| **Packagist Metadata Hardening & Bilingual Multi-Registry Publishing Guide** | [`#194`](https://github.com/DOS/Luat/issues/194) | **Shipped:** Hardened `sdks/php/composer.json` (`authors`, `support`, `archive.exclude`, omitting `"version"` for Git-tag-driven Packagist releases) and added `docs/PUBLISHING.md` & `docs/vi/PUBLISHING.md` covering all 8 channels (npm, PyPI, Go Proxy, NuGet.org, crates.io, Maven Central Portal, Packagist, Official MCP Registry). |
| **Wave `v0.12.0` Multi-Registry `release.yml`, 7-SDK Manifest Validator & Portal Sync** | [`#195`](https://github.com/DOS/Luat/issues/195) | **Shipped:** Added `scripts/validate-package-manifests.mjs` & `tests/multi-registry-publishing.test.mjs` in CI, upgraded `.github/workflows/release.yml` to attach all 6 artifact sets (`npm`, `python`, `nuget`, `rust`, `java`, `php`) and added 4 opt-in registry jobs (`publish-nuget`, `publish-crates`, `publish-maven`, `publish-packagist`), bumped active version to `0.12.0`, and synced docs & `site/`. |

---

### `v0.13.0` (2026-12-19) — `#11148` Regulatory Impact Provenance & VBHN Guardrails Across All 7 SDKs, 8th Agent Skill & TS/Python Impact Starters

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **`#11148` OpenAPI, MCP & Canonical URI VBHN Spec Sync** | PR `#207` | **Shipped:** Added `RegulatoryImpactBasis` (`mapped_obligations`, `unmapped_text_change`, `no_change`), `OperativeAmendingAct`, `consolidated_source_doc_*` fields, and `VBHN` non-operative reference guardrails across `docs/openapi-v1.yaml`, `mcp/tools.json`, and `specs/canonical-uri.md`. |
| **`#11148` Provenance & `isConsolidatedLegalDocRef` Across All 7 SDKs** | PR `#208`–`#211` | **Shipped:** Synchronized `impact_basis`, `operative_amending_acts`, `consolidated_source_doc_*`, and `isConsolidatedLegalDocRef` / `is_consolidated_legal_doc_ref` helpers across TypeScript, Python, Rust, .NET, Java/Kotlin, Go, and PHP SDKs with golden VBHN unit & conformance tests. |
| **8th Agent Skill (`vn-regulatory-impact`), TS/Python Starters, 7-SDK Conformance & `v0.13.0` Prep** | [`#206`](https://github.com/DOS/Luat/issues/206) | **Shipped:** Added `skills/vn-regulatory-impact/SKILL.md` (8 skills total), runnable `--mock`/live starters (`examples/typescript/regulatory-impact-report.ts`, `examples/python/regulatory_impact_report.py`) + CI test (`tests/regulatory-impact-starters.test.mjs`), enriched 7-SDK `#11148` conformance in `scripts/run-conformance.mjs`, bumped all 17 version anchors to `0.13.0`, and synced docs & `site/`. |

---

### `v0.14.0` (2026-12-19) — 5 Zero-Dependency Enterprise Framework Starters (Spring Boot/Kotlin, ASP.NET Core, Laravel/Symfony, Go Gin/Fiber, Rust Axum) & CI Hygiene Suite

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Java Spring Boot 3 / Kotlin Enterprise Starter (`examples/java-spring-boot/`)** | [`#213`](https://github.com/DOS/Luat/issues/213) (PR `#222`) | **Shipped:** Pure JDK 17+ `WebhookReplayCache`, `DosLawWebhookVerifier`, `LegalComplianceGuard` (`EXECUTION_GATE_BLOCKED`, `impact_basis`, `VBHN` separation), `DemoHttpServer`, Spring Boot `OncePerRequestFilter` & Kotlin DSL adapters, and `SpringStarterTestRunner`. |
| **.NET 8+ ASP.NET Core Enterprise Starter (`examples/dotnet-aspnet-core/`)** | [`#214`](https://github.com/DOS/Luat/issues/214) (PR `#220`) | **Shipped:** Pure .NET 8 BCL ASP.NET Core Minimal API middleware, `WebhookReplayCache`, `DosLawWebhookGuard`, `LegalComplianceGuard`, and offline end-to-end test runner (`Dos.Law.AspNetCore.Tests`). |
| **PHP 8.2+ Laravel 11 / Symfony Enterprise Starter (`examples/php-laravel/`)** | [`#215`](https://github.com/DOS/Luat/issues/215) (PR `#219`) | **Shipped:** Zero-dependency `DeliveryIdStore`, `DosLawWebhookMiddleware`, `LegalComplianceGuard`, Laravel middleware & Symfony `EventSubscriber` adapters, and offline unit/loopback tests (`tests/run.php`). |
| **Go 1.22+ `net/http`, Gin & Fiber Enterprise Starter (`examples/go-gin/`)** | [`#216`](https://github.com/DOS/Luat/issues/216) (PR `#221`) | **Shipped:** Pure Go stdlib `ReplayCache`, HMAC webhook middleware, compliance guard (`EXECUTION_GATE_BLOCKED`, `VBHN`, `impact_basis`), Gin & Fiber adapter templates, and `-race` test suite (`guard_test.go`). |
| **Rust 1.75+ Axum Enterprise Starter (`examples/rust-axum/`)** | [`#217`](https://github.com/DOS/Luat/issues/217) (PR `#223`) | **Shipped:** `#![forbid(unsafe_code)]` zero-external-crate `ReplayCache`, `WebhookGuard`, `LegalComplianceService`, Axum router adapter template, and offline integration tests (`tests/starter_tests.rs`). |
| **Wave `v0.14.0` CI Wiring, Hygiene Test Suite, Docs/Portal Sync & `0.14.0` Bump** | [`#218`](https://github.com/DOS/Luat/issues/218) | **Shipped:** Wired all 5 enterprise starters into their respective language jobs in `.github/workflows/ci.yml`, added `tests/enterprise-starters.test.mjs` in `validate-specs`, hardened `.gitignore` & `validate-specs.mjs` build-dir exclusions, bumped all 17 version anchors to `0.14.0`, and synced `examples/README.md`, `README*.md`, `ROADMAP*.md`, `CHANGELOG.md`, `docs/{,vi/}PUBLISHING.md` & `site/**`. |

---

### `v0.15.0` (2026-12-20) — AI/MCP Directory Distribution (Glama, Smithery, PulseMCP), OpenAI Apps & Gemini CLI Extensions, and Cross-CLI `dos-law-check mcp-test`

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Glama, Smithery & PulseMCP Directory Manifests & Playbook (`glama.json`, `smithery.yaml`, `connectors/directories/`)** | [`#225`](https://github.com/DOS/Luat/issues/225) (PR `#232`) | **Shipped:** Added root `glama.json` & `smithery.yaml` (`dos-law-check mcp-proxy` stdio bridge), 14-tool `pulsemcp-listing.json`, `awesome-mcp-entry.md`, and bilingual distribution playbook (`README.md`, `README.vi.md`). |
| **OpenAI Apps SDK, Responses API Remote MCP & ChatGPT Connector (`connectors/openai-apps/`)** | [`#226`](https://github.com/DOS/Luat/issues/226) (PR `#231`) | **Shipped:** Added 14-tool `responses-mcp.json` (`require_approval.always: ["subscribe_changes"]`), `chatgpt-connector.json` (OAuth 2.1 + fail-closed system instructions), `apps-sdk-manifest.json` (tool annotations), and bilingual READMEs. |
| **Gemini CLI Extension Pack & Vertex AI Agent Builder Template (`connectors/gemini-extensions/`)** | [`#227`](https://github.com/DOS/Luat/issues/227) (PR `#233`) | **Shipped:** Added `gemini-extension.json` (`name: "dos-law"`, Streamable HTTP `https://api.dos.ai/mcp/law`), fail-closed `GEMINI.md` guardrails, 14-tool `vertex-ai-tool.json`, and bilingual READMEs. |
| **TypeScript `dos-law-check mcp-test` CLI with Offline `--mock` (`sdks/typescript/`)** | [`#228`](https://github.com/DOS/Luat/issues/228) (PR `#234`) | **Shipped:** Added `dos-law-check mcp-test` supporting `--mock`, `--all`, `--json`, `--endpoint`, `--timeout`, and loopback mock MCP server exercising `initialize`, `tools/list` (14 tools), and 4 read-only `tools/call` steps (never calling `subscribe_changes`). |
| **Python `dos-law-check mcp-test` CLI with Offline `--mock` (`sdks/python/`)** | [`#229`](https://github.com/DOS/Luat/issues/229) (PR `#235`) | **Shipped:** Added Python `dos-law-check mcp-test` (`dos_law.mcp_test`) with exact JSON schema and 6-step parity with TypeScript, loopback proxy bypass, and zero external dependencies. |
| **Wave `v0.15.0` Directory/CLI Parity Suite, CI Wiring, Docs Portal Sync & `0.15.0` Bump** | [`#230`](https://github.com/DOS/Luat/issues/230) | **Shipped:** Added `tests/mcp-directories-and-cli.test.mjs` wired into `.github/workflows/ci.yml` (`validate-specs` + `conformance`), verified 14-tool directory parity & TS/Python `mcp-test --mock --all --json` schema parity, bumped all 17+ version anchors to `0.15.0`, and synced `connectors/README*.md`, `README*.md`, `ROADMAP*.md`, `CHANGELOG.md`, `docs/{,vi/}PUBLISHING.md`, `scripts/build-docs-site.mjs` & `site/**`. |

---

### `v0.16.0` (2026-12-20) — Supreme Court Precedents (*Án lệ TANDTC*: 29 REST / 16 MCP), 9th Agent Skill (`vn-precedent-research`) & 7-SDK Conformance

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **TypeScript SDK Supreme Court Precedents (`sdks/typescript/`)** | [`#237`](https://github.com/DOS/Luat/issues/237) (PR `#243`) | **Shipped:** Added `CASE_LAW_STATUSES`, `CASE_LAW_DOMAINS`, `CASE_LAW_SLUG_REGEX`, `ANLE_SOURCE_URL_PREFIX`, `isValidCaseLawSlug`, REST `searchCaseLawPrecedents` / `getCaseLawPrecedent`, and MCP `searchPrecedents` / `getPrecedent`. |
| **Python SDK Supreme Court Precedents (`sdks/python/`)** | [`#238`](https://github.com/DOS/Luat/issues/238) (PR `#244`) | **Shipped:** Added sync & async `search_case_law_precedents` / `get_case_law_precedent`, MCP `search_precedents` / `get_precedent`, slug validation, and Case Law TypedDicts/constants. |
| **Go & PHP SDKs Supreme Court Precedents (`sdks/go/`, `sdks/php/`)** | [`#239`](https://github.com/DOS/Luat/issues/239) (PR `#246`) | **Shipped:** Added Case Law REST/MCP methods, strict slug validation, constants, unit tests, and `enableCaseLaw` conformance hooks in both Go (`-race`) and PHP. |
| **.NET & Java/Kotlin SDKs Supreme Court Precedents (`sdks/dotnet/`, `sdks/java/`)** | [`#240`](https://github.com/DOS/Luat/issues/240) (PR `#247`) | **Shipped:** Added Case Law models, REST/MCP methods, slug helpers, and `enableCaseLaw` conformance hooks across C#/.NET 8+ and Java 17+. |
| **Rust SDK Supreme Court Precedents (`sdks/rust/`)** | [`#241`](https://github.com/DOS/Luat/issues/241) (PR `#245`) | **Shipped:** Added zero-dependency `#![forbid(unsafe_code)]` Case Law REST/MCP methods, `is_valid_case_law_slug`, constants, and conformance hooks in Rust 1.75+. |
| **Atomic Ecosystem Flip (`29` REST / `16` MCP), 9th Skill (`vn-precedent-research`), 7-SDK Conformance & `0.16.0` Prep** | [`#242`](https://github.com/DOS/Luat/issues/242) | **Shipped:** Flipped `docs/openapi-v1.yaml` (29 ops / 26 paths), `mcp/tools.json` (16 tools), TS/Python agent tools & `mcp-test`, Java/Rust `CANONICAL_MCP_TOOLS`, 7-SDK `scripts/run-conformance.mjs` (`enableCaseLaw: true`), `collections/**`, all connectors/directories, 9th Agent Skill (`skills/vn-precedent-research/SKILL.md`), bilingual docs, `site/**`, and all 17+ version anchors to `0.16.0`. |

---

### `v0.17.0` (2026-12-20) — Legal Automation Workflow Templates (`n8n`, `Make.com`, `Zapier` & `GitHub Actions`)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **n8n Regulatory Impact + Precedents Watch & Invoice/Vendor Risk Templates (`workflows/n8n/`)** | [`#249`](https://github.com/DOS/Luat/issues/249) (PR `#256`) | **Shipped:** Added `regulatory-impact-and-precedents-watch.workflow.json` (HMAC-SHA256 + dedup + VBHN separation + `anle.toaan.gov.vn` filter) and `invoice-vendor-risk-webhook.workflow.json` (MST/CCCD gate + fail-closed `HOLD`) with bilingual READMEs. |
| **Make.com Regulatory Impact + Precedents Watch & Invoice/Vendor Risk Blueprints (`workflows/make/`)** | [`#250`](https://github.com/DOS/Luat/issues/250) (PR `#257`) | **Shipped:** Added `regulatory-impact-and-precedents-watch.blueprint.json` and `invoice-vendor-risk-check.blueprint.json` (`metadata.version: 1`, `escapeJSON`, `handleErrors: false`, fail-closed routes) with bilingual READMEs. |
| **Zapier Legal Automation Templates, CLI Schema & Code by Zapier Scripts (`workflows/zapier/`)** | [`#251`](https://github.com/DOS/Luat/issues/251) (PR `#255`) | **Shipped:** Added `legal-watch-precedents-zap.json`, `invoice-vendor-risk-zap.json`, `dos-law-zapier-cli-schema.json`, and Node.js Code steps (`verify-webhook-and-enrich.js`, `check-invoice-vendor-risk.js`) with bilingual READMEs. |
| **Reusable Legal Watch Digest GitHub Action (`actions/legal-watch-digest/`)** | [`#252`](https://github.com/DOS/Luat/issues/252) (PR `#258`) | **Shipped:** Added zero-dependency composite GitHub Action monitoring watched Canonical URIs for effectiveness, regulatory impact (VBHN separation), and Án lệ TANDTC with offline dry-run, `require-live`, SSRF protection, and unit tests. |
| **Reusable Vendor & Invoice Risk Gate GitHub Action & Workflow Templates (`actions/vendor-risk-gate/`, `workflows/github-actions/`)** | [`#253`](https://github.com/DOS/Luat/issues/253) (PR `#259`) | **Shipped:** Added composite GitHub Action gating MST lists & CSV/JSON vendor/invoice manifests (path-traversal/symlink & SSRF guards, fail-closed exit codes) plus `weekly-legal-watch-digest.yml` and `pr-vendor-risk-and-citation-gate.yml`. |
| **Wave `v0.17.0` Offline Automation Tests, CI & Validator Wiring, Docs Portal & `0.17.0` Prep** | [`#254`](https://github.com/DOS/Luat/issues/254) | **Shipped:** Added `tests/workflows-legal-automation.test.mjs` and `tests/legal-automation-actions.test.mjs` (Node `vm` + loopback mock + subprocess), wired into `.github/workflows/ci.yml` & `scripts/validate-specs.mjs`, updated bilingual docs & Docs Portal (`site/**`), and bumped all 17+ version anchors to `0.17.0`. |

---

### `v0.18.0` (2026-12-20) — IDE & Desktop Starters + Production Observability (`VS Code`, `Raycast` & `OpenTelemetry`)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **VS Code / Cursor / Windsurf Extension Starter (`examples/vscode-extension/`)** | [`#261`](https://github.com/DOS/Luat/issues/261) (PR `#271`) | **Shipped:** Added zero-dependency ESM starter with 4 commands (`searchLaws`, `searchPrecedents`, `verifySelection`, `checkEffectiveness`), Canonical URI hover & diagnostics, `SecretStorage` key management, SSRF/redirect guards, VBHN separation, `anle.toaan.gov.vn` check, and 14 offline tests. |
| **Raycast Desktop Quick-Lookup Extension Starter (`examples/raycast-extension/`)** | [`#262`](https://github.com/DOS/Luat/issues/262) (PR `#268`) | **Shipped:** Added zero-dependency Node 22 ESM core + TSX adapter with 4 commands (`search-laws`, `search-precedents`, `check-vendor-risk`, `verify-citation`), MST/CCCD validation, SSRF/redirect blocking, fail-closed `HOLD`/`REFUSE` gates, and 22 offline tests. |
| **OpenTelemetry TypeScript / Node.js Starter (`examples/observability-otel-ts/`)** | [`#263`](https://github.com/DOS/Luat/issues/263) (PR `#267`) | **Shipped:** Added zero-dependency OTLP/HTTP JSON (`/v1/traces`, `/v1/metrics`) + W3C `traceparent` wrapper for `@dos.ai/law`, `dos.law.*` attributes, p50/p95 & risk/evidence metrics aggregator, SSRF/PII redaction guards, and `@opentelemetry/api` adapter template. |
| **OpenTelemetry Python Starter (`examples/observability-otel-python/`)** | [`#264`](https://github.com/DOS/Luat/issues/264) (PR `#269`) | **Shipped:** Added zero-dependency Python 3.11+ stdlib OTLP/HTTP JSON + W3C `traceparent` wrapper & `dos-law` transport adapter, thread-safe metrics aggregator, strict secret/PII redaction, SSRF/redirect guard, and 10 offline `unittest` checks. |
| **Bilingual OpenTelemetry & SLO Guide + Go OTel Starter (`docs/{,vi/}observability.md`, `examples/observability-otel-go/`)** | [`#265`](https://github.com/DOS/Luat/issues/265) (PR `#270`) | **Shipped:** Added canonical `dos.law.*` semantic conventions (29 REST ops, 16 MCP tools, 7 webhook events), SLOs & PromQL alerts, OTel Collector config, and zero-dependency Go `http.RoundTripper` + OTLP exporter verified with `go test -race`. |
| **Wave `v0.18.0` Hygiene Suite, CI & Validator Wiring, Docs Portal & `0.18.0` Prep** | [`#266`](https://github.com/DOS/Luat/issues/266) | **Shipped:** Added `tests/ide-desktop-and-observability.test.mjs`, wired all 5 new starter suites into `.github/workflows/ci.yml` & `scripts/validate-specs.mjs`, updated bilingual docs & Docs Portal (`site/**`), and bumped all 17+ version anchors to `0.18.0`. |

---

### `v0.19.0` (2026-12-20) — Vietnam ERP Adapters & Internal Chat Bot Upgrades (`MISA/Bravo`, `Odoo VN`, `Zalo OA`, `Slack/Lark`, `Telegram`)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **MISA AMIS / meInvoice & Bravo ERP Webhook Adapter Starter (`examples/erp-misa-bravo-adapter/`)** | [`#273`](https://github.com/DOS/Luat/issues/273) (PR `#281`) | **Shipped:** Added zero-dependency Node.js 22+ webhook & batch adapter bridging MISA AMIS/meInvoice & Bravo 8R3 to `POST /v1/law/risk/invoice-check`, `POST /v1/law/risk/lookup`, and `GET /v1/law/case-law`, with SSRF/redirect blocking, HMAC-SHA256 Legal Watch + dedup, fail-closed `HOLD`, `anle.toaan.gov.vn` check, and offline tests. |
| **Odoo 17/18 Vietnam Localization (`l10n_vn`) Legal Risk & Watch Starter (`examples/erp-odoo-vn/`)** | [`#274`](https://github.com/DOS/Luat/issues/274) (PR `#283`) | **Shipped:** Added pure Python 3.11+ stdlib bridge + Odoo `account.move` addon templates for `res.partner` MST screening, fail-closed `action_post()` pre-posting `HOLD` gate, HMAC-SHA256 Legal Watch Chatter alerts (VBHN separation + `anle.toaan.gov.vn`), SSRF/redirect blocking, and offline `unittest` suite. |
| **Zalo OA Law Bot Upgrade — `/anle`, `/mst`, `/hoadon` (`examples/zalo-oa-law-bot/`)** | [`#275`](https://github.com/DOS/Luat/issues/275) (PR `#279`) | **Shipped:** Upgraded Zalo OA bot with `/anle` (Supreme Court Precedents + `anle.toaan.gov.vn`), `/mst` (taxpayer risk), and `/hoadon` (point-in-time e-invoice risk) commands, fail-closed `HOLD` banners, secret redaction, and expanded offline tests. |
| **Slack & Lark/Feishu Law Bot Upgrade — `/luat anle\|mst\|hoadon` (`examples/slack-lark-law-bot/`)** | [`#276`](https://github.com/DOS/Luat/issues/276) (PR `#282`) | **Shipped:** Upgraded unified Slack Block Kit & Lark Interactive Card bot with `/luat anle`, `/luat mst`, and `/luat hoadon` commands, strict `anle.toaan.gov.vn` validation, fail-closed `HOLD`, secret redaction, and expanded offline tests. |
| **Telegram Law Bot Upgrade — `/anle`, `/mst`, `/hoadon` (`examples/telegram-law-bot/`)** | [`#277`](https://github.com/DOS/Luat/issues/277) (PR `#280`) | **Shipped:** Upgraded Telegram bot with `/anle`, `/mst`, and `/hoadon` commands, strict `anle.toaan.gov.vn` HTML link verification, fail-closed `HOLD` alerts, secret redaction, and expanded offline tests. |
| **Wave `v0.19.0` Hygiene & Parity Suite, CI & Validator Wiring, Docs Portal & `0.19.0` Prep** | [`#278`](https://github.com/DOS/Luat/issues/278) | **Shipped:** Added `tests/erp-and-chat-bots.test.mjs`, wired ERP & cross-starter suites into `.github/workflows/ci.yml` & `scripts/validate-specs.mjs`, updated bilingual docs & Docs Portal (`site/**`), and bumped all 17+ version anchors to `0.19.0`. |

---

### `v0.20.0` (2026-12-20) — Official Legal Templates & Forms (`DOS/DOS.AI#11333`), 10th Skill & GitBook CI Sync

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **TypeScript SDK (`@dos.ai/law`) Official Legal Templates REST & MCP (`sdks/typescript/`)** | [`#289`](https://github.com/DOS/Luat/issues/289) (PR `#295`) | **Shipped:** Added `listTemplates`, `getTemplateById`, `searchTemplates`, `getTemplate`, `isValidTemplateId`, and strict official `.gov.vn`/`vbpl.vn`/`quochoi.vn` URL sanitizer. |
| **Python SDK (`dos-law`) Official Legal Templates Sync/Async REST & MCP (`sdks/python/`)** | [`#290`](https://github.com/DOS/Luat/issues/290) (PR `#297`) | **Shipped:** Added sync & async `list_templates`, `get_template_by_id`, `search_templates`, `get_template`, strict ID validator, and official gov URL sanitizer. |
| **Go & PHP SDKs Official Legal Templates REST & MCP (`sdks/go/`, `sdks/php/`)** | [`#291`](https://github.com/DOS/Luat/issues/291) (PR `#298`) | **Shipped:** Added `ListTemplates`, `GetTemplateByID`, `SearchTemplates`, `GetTemplate` and conformance runners across Go & PHP with strict UTF-8 & canonical URL sanitization. |
| **.NET & Java/Kotlin SDKs Official Legal Templates REST & MCP (`sdks/dotnet/`, `sdks/java/`)** | [`#292`](https://github.com/DOS/Luat/issues/292) (PR `#299`) | **Shipped:** Added typed REST/MCP methods, conformance runners, and exact host-matching official gov URL sanitizers across C#/.NET and Java 17+. |
| **Rust SDK (`dos-law`) Official Legal Templates REST & MCP (`sdks/rust/`)** | [`#293`](https://github.com/DOS/Luat/issues/293) (PR `#296`) | **Shipped:** Added zero-dep `#![forbid(unsafe_code)]` `list_templates`, `get_template_by_id`, `search_templates`, `get_template`, and conformance runner. |
| **Atomic Ecosystem Flip (`31 REST / 18 MCP`), 10th Skill (`vn-legal-templates`), GitBook CI Wiring & `0.20.0` Prep** | [`#294`](https://github.com/DOS/Luat/issues/294) | **Shipped:** Flipped OpenAPI (`31 ops / 28 paths`), `mcp/tools.json` (`18 tools`), 7-SDK conformance (`enableTemplates: true`), collections (`32 ops`), connectors, 10th skill, GitBook VI/EN guides + CI sync check (`tests/gitbook-docs-sync.test.mjs`), Docs Portal (`site/**`), and bumped all 17+ version anchors to `0.20.0`. |

---

### `v0.21.0` (2026-12-20) — GitBook Single-Source Consolidation (`Luật VI` Live), CLI Templates/Precedents & Docs Portal Inspector

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **GitBook Single-Source Consolidation (`docs/en/`) & `Luật VI` Live** | [`#301`](https://github.com/DOS/Luat/issues/301) (PR `#306`) | **Shipped:** Replaced duplicate `docs/docs/` tree with deterministic `scripts/sync-gitbook-docs.mjs` (`docs/` -> `docs/en/`), published `Luật VI` live in `docs/gitbook-docs.yaml`, and expanded `tests/gitbook-docs-sync.test.mjs`. |
| **TypeScript CLI `templates` & `precedents` + Offline Validators (`sdks/typescript/`)** | [`#302`](https://github.com/DOS/Luat/issues/302) (PR `#307`) | **Shipped:** Added `dos-law-check templates` (list/detail, `--validate-id`, `--check-url`) and `dos-law-check precedents` (list/detail, `--validate-slug`) with strict SSRF guards and secret redaction. |
| **Python CLI `templates` & `precedents` + Offline Validators (`sdks/python/`)** | [`#303`](https://github.com/DOS/Luat/issues/303) (PR `#308`) | **Shipped:** Added full-parity Python `dos-law-check templates` and `precedents` subcommands with offline validators, flag conflict validation, and secret redaction. |
| **Docs Portal Dynamic Counts, `docs.luat.app` Link & Template/Gov URL Inspector (`site/`)** | [`#304`](https://github.com/DOS/Luat/issues/304) (PR `#309`) | **Shipped:** Derived live OpenAPI/MCP counts from specs, added `docs.luat.app` link, and added client-side Template ID & official `.gov.vn`/`vbpl.vn`/`quochoi.vn` URL inspector. |
| **Wave `v0.21.0` CI Wiring, CLI/Docs Sync, Docs Portal Rebuild & `0.21.0` Prep** | [`#305`](https://github.com/DOS/Luat/issues/305) | **Shipped:** Wired `scripts/sync-gitbook-docs.mjs --check` into CI, documented `templates`/`precedents` CLI commands across VI/EN guides, rebuilt `site/**` & `docs/en/**`, and bumped all 17+ version anchors to `0.21.0`. |

---

### `v0.22.0` (2026-12-20) — Chrome & Edge Manifest V3 Browser Extension Starter (`Luat.app`)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Browser Extension Core Selection Detector & REST v1 API Client (`examples/browser-extension/src/`)** | [`#311`](https://github.com/DOS/Luat/issues/311) (PR `#318`) | **Shipped:** Zero-dependency ESM 6-intent detector, 9 canonical REST v1 routes, strict SSRF/redirect guards, VBHN separation, `.gov.vn`/`anle.toaan.gov.vn` sanitizers, and fail-closed `classifyRiskGate`. |
| **Manifest V3, Brand PNG Icons & Stateless Service Worker (`examples/browser-extension/`)** | [`#312`](https://github.com/DOS/Luat/issues/312) (PR `#319`) | **Shipped:** Strict MV3 `manifest.json` (zero `<all_urls>`, zero V2 keys), real 16/48/128 PNG icons, 5 selection context menus, `chrome.alarms` badge clearing, and stateless message routing. |
| **Bilingual VI/EN Side Panel UI, Options Page & CSP/XSS Safety Suite (`examples/browser-extension/`)** | [`#313`](https://github.com/DOS/Luat/issues/313) (PR `#317`) | **Shipped:** Zero-inline-script, zero-`innerHTML` Side Panel (4 tabs) & Options page with bilingual VI/EN parity, VBHN separation notices, and fail-closed `HOLD`/`REFUSE` risk banners. |
| **Bilingual READMEs, `CHROMEWEBSTORE.md` Publishing Kit & Strict Packager (`examples/browser-extension/`)** | [`#314`](https://github.com/DOS/Luat/issues/314) (PR `#316`) | **Shipped:** Chrome Web Store & Edge Add-ons publishing kit, permissions justification, privacy disclosures, and `package-extension.mjs --dry-run --strict` bundler. |
| **Wave `v0.22.0` E2E Integration Suite, CI Wiring, GitBook/Docs Portal Sync & `0.22.0` Prep** | [`#315`](https://github.com/DOS/Luat/issues/315) | **Shipped:** Wired `core.mjs`/`api-client.mjs` into `service-worker.mjs`, added `tests/browser-extension.test.mjs`, wired CI & `validate-specs.mjs`, synced `docs/en/**` & `site/**`, and bumped all 17+ version anchors to `0.22.0`. |

---

### `v0.23.0` (2026-12-20) — Curated Contract Templates & Binary `.docx` Export (`DOS/DOS.AI#11357`)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **TypeScript SDK (`@dos.ai/law`) & CLI Curated Contracts + `.docx` Export (`sdks/typescript/`)** | [`#322`](https://github.com/DOS/Luat/issues/322) (PR `#328`) | **Shipped:** Added `downloadTemplateDocx`, `isValidCuratedTemplateId`, `isValidDocxDownloadPath`, curated template types, and `dos-law-check templates --download-docx`. |
| **Python SDK (`dos-law`) Sync/Async & CLI Curated Contracts + `.docx` Export (`sdks/python/`)** | [`#323`](https://github.com/DOS/Luat/issues/323) (PR `#330`) | **Shipped:** Added sync & async `download_template_docx`, atomic `.docx` writes, strict filename sanitization, curated helpers, and CLI `--download-docx`. |
| **Go & PHP SDKs Curated Contracts + `.docx` Export (`sdks/go/`, `sdks/php/`)** | [`#324`](https://github.com/DOS/Luat/issues/324) (PR `#332`) | **Shipped:** Added `DownloadTemplateDocx` / `downloadTemplateDocx`, RFC 6266 / RFC 5987 safe filename handling, curated helpers, and conformance runners. |
| **.NET & Java/Kotlin SDKs Curated Contracts + `.docx` Export (`sdks/dotnet/`, `sdks/java/`)** | [`#325`](https://github.com/DOS/Luat/issues/325) (PR `#329`) | **Shipped:** Added `DownloadTemplateDocxAsync` / `downloadTemplateDocx`, `TemplateDocxDownload`, curated contract helpers, and conformance runners. |
| **Rust SDK (`dos-law`) & Browser Extension Curated Contracts + `.docx` Export (`sdks/rust/`, `examples/browser-extension/`)** | [`#326`](https://github.com/DOS/Luat/issues/326) (PR `#331`) | **Shipped:** Added `#![forbid(unsafe_code)]` `download_template_docx` + conformance runner, and added `curated:<slug>` detection & `.docx` download in the Chrome/Edge MV3 extension. |
| **Wave `v0.23.0` Atomic Flip (`32 REST / 29 Paths`), 7-SDK Binary `.docx` Conformance, Docs Sync & `0.23.0` Prep** | [`#327`](https://github.com/DOS/Luat/issues/327) | **Shipped:** Flipped OpenAPI v1 (`32 ops / 29 paths`, `GET /v1/law/templates/{id}/docx`), updated `mcp/tools.json`, flipped 7-SDK conformance (`enableCuratedDocx: true`), regenerated `collections/**` & `site/**`, synced GitBook VI/EN docs (`docs/en/**`), and bumped all 17+ version anchors + browser extension manifests to `0.23.0`. |

---

### `v0.24.0` (2026-12-20) — Official Forms (`/bieumau`) & Curated `.docx` Contracts (`/hopdong`) across 5 Chat Bots & 2 Spreadsheets

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Zalo OA Law Bot `/bieumau` & `/hopdong` (`examples/zalo-oa-law-bot/`)** | [`#334`](https://github.com/DOS/Luat/issues/334) (PR `#340`) | **Shipped:** Added `/bieumau` & `/hopdong` commands with strict `.gov.vn`/`vbpl.vn`/`quochoi.vn` URL sanitization, `curated:<slug>` validation, and pinned `.docx` links. |
| **Slack & Lark/Feishu Law Bot `/luat bieumau` & `/luat hopdong` (`examples/slack-lark-law-bot/`)** | [`#335`](https://github.com/DOS/Luat/issues/335) (PR `#343`) | **Shipped:** Added `/luat bieumau` & `/luat hopdong` with Block Kit / Interactive Card rendering, official gov URL sanitization, and pinned `.docx` links. |
| **Telegram Law Bot `/bieumau` & `/hopdong` (`examples/telegram-law-bot/`)** | [`#336`](https://github.com/DOS/Luat/issues/336) (PR `#341`) | **Shipped:** Added `/bieumau` & `/hopdong` with surrogate-safe query clamping, HTML formatting, official gov URL sanitization, and pinned `.docx` links. |
| **Discord & Microsoft Teams Law Bots `/bieumau` & `/hopdong` (`examples/{discord,teams}-law-bot/`)** | [`#337`](https://github.com/DOS/Luat/issues/337) (PR `#342`) | **Shipped:** Added `/luat bieumau` & `/luat hopdong` (Discord Embeds) and `/bieumau` & `/hopdong` (Teams Adaptive Card v1.4) with `.gov.vn` & `.docx` pinning. |
| **Google Sheets & Excel Office Scripts Templates & Curated `.docx` Helpers (`examples/{google-sheets,excel-office-scripts}/`)** | [`#338`](https://github.com/DOS/Luat/issues/338) (PR `#344`) | **Shipped:** Added `=DOS_LAW_TEMPLATES`, `=DOS_LAW_CONTRACT_DOCX`, Excel `tra_cuu_bieu_mau` / `hop_dong_mau` batch workflows, and `templates.test.mjs`. |
| **Wave `v0.24.0` Cross-Starter Parity Tests, CI Wiring, GitBook/Docs Portal Sync & `0.24.0` Prep** | [`#339`](https://github.com/DOS/Luat/issues/339) | **Shipped:** Added `tests/bots-and-spreadsheets-templates.test.mjs`, wired CI, synced GitBook VI/EN docs (`docs/en/**`) & Docs Portal (`site/**`), and bumped all 17+ version anchors + bot & browser extension manifests to `0.24.0`. |

---

### `v0.25.0` (2026-12-20) — `GET /catalog` In-Catalog Search (`q`) + `degraded` Flag across All 7 SDKs & `DOS.Me` Gatekeeper PO Config

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **TypeScript SDK (`@dos.ai/law`) & CLI `GET /catalog` `q` + `degraded` (`sdks/typescript/`)** | [`#346`](https://github.com/DOS/Luat/issues/346) (PR `#352`) | **Shipped:** Added optional trimmed `q` (`1..160` chars, whitespace-only omitted, `>160` client-side rejection), `degraded?: boolean`, and `dos-law-check catalog --q`. |
| **Python SDK (`dos-law`) Sync/Async & CLI `GET /catalog` `q` + `degraded` (`sdks/python/`)** | [`#347`](https://github.com/DOS/Luat/issues/347) (PR `#355`) | **Shipped:** Added sync/async `browse_catalog(..., q=...)` trimming/validation (`CATALOG_QUERY_MAX_LENGTH = 160`), `degraded` handling, and CLI `--q`. |
| **Go & PHP SDKs `GET /catalog` `q` + `degraded` (`sdks/go/`, `sdks/php/`)** | [`#348`](https://github.com/DOS/Luat/issues/348) (PR `#354`) | **Shipped:** Added `Q`/`Degraded` (`CatalogQueryMaxLength = 160`) in Go and `q`/`degraded` (`CATALOG_QUERY_MAX_LENGTH = 160`) in PHP with conformance runners. |
| **.NET & Java/Kotlin SDKs `GET /catalog` `q` + `degraded` (`sdks/dotnet/`, `sdks/java/`)** | [`#349`](https://github.com/DOS/Luat/issues/349) (PR `#356`) | **Shipped:** Added `Q`/`Degraded` (`CatalogQueryMaxLength = 160`) in .NET and `q`/`degraded` (`CATALOG_QUERY_MAX_LENGTH = 160`) in Java with conformance runners. |
| **Rust SDK (`dos-law`) `GET /catalog` `q` + `degraded` (`sdks/rust/`)** | [`#350`](https://github.com/DOS/Luat/issues/350) (PR `#353`) | **Shipped:** Added `#![forbid(unsafe_code)]` `q` trimming/validation (`CATALOG_QUERY_MAX_LENGTH = 160`), `degraded` handling, and conformance runner. |
| **Cross-Repo `DOS/DOS.Me` `#3084`/`#3083` PO Config Boundary (`docs/product-owner-config.md`)** | [`#321`](https://github.com/DOS/Luat/issues/321) | **Shipped:** Adopted `DOS/DOS.Me#3084` Self-Serve PR Gatekeeper + `#3083` `-- replay-migration:` pgTAP auto-discovery while preserving `DOS/Luat`'s zero-DB Closed-Core boundary and refreshing live OIDC tag publishing notes. |
| **Wave `v0.25.0` Atomic Flip, 7-SDK Conformance (`enableCatalogQuery: true`), GitBook/Docs Portal Sync & `0.25.0` Prep** | [`#351`](https://github.com/DOS/Luat/issues/351) | **Shipped:** Updated `docs/openapi-v1.yaml` & `connectors/chatgpt/openapi-custom-gpt.json`, regenerated `collections/**`, flipped `scripts/run-conformance.mjs` (`enableCatalogQuery: true`), synced `docs/en/**` & `site/**`, and bumped all 17+ version anchors + starter/extension manifests to `0.25.0`. |

---

### `v0.26.0` (2026-12-20) — 18-Tool AI Agent Frameworks Pack (LangGraph, AutoGen v0.4+, Haystack 2.x & Vercel AI SDK v6+)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **LangGraph 18-Tool Stateful Vietnamese Legal Agent Starter (`examples/python/integration_langgraph.py`)** | [`#358`](https://github.com/DOS/Luat/issues/358) (PR `#366`) | **Shipped:** Zero-dependency 4-node `StateGraph` (`research_laws_node`, `vbhn_and_risk_guard_node`, `precedents_and_templates_node`, `verify_citations_node`), all 18 MCP tools (13 Free + 5 Paid), `build_langgraph_mcp_config`, fail-closed `HOLD`/`REFUSE` & human approval on `subscribe_changes`, and `tests/test_integrations_langgraph.py`. |
| **Microsoft AutoGen v0.4+ 18-Tool Multi-Agent Legal Team (`examples/python/integration_autogen.py`)** | [`#359`](https://github.com/DOS/Luat/issues/359) (PR `#365`) | **Shipped:** Async `FunctionTool`-compatible `AutoGenLawToolkit`, 3-role `AutoGenLegalTeam` (`ResearcherAgent`, `CitationVerifierAgent`, `RiskAndTemplateAuditorAgent`), `McpWorkbench` (`StreamableHttpServerParams`) config builder, `APPROVE`/`HOLD`/`REFUSE` termination guards, and `tests/test_integrations_autogen.py`. |
| **deepset Haystack 2.x 18-Tool Legal GraphRAG & `MCPToolset` (`examples/python/integration_haystack.py`)** | [`#360`](https://github.com/DOS/Luat/issues/360) (PR `#368`) | **Shipped:** Zero-dependency `HaystackLawToolset`, 3 `@component` GraphRAG nodes (`DosLawRetrieverComponent`, `CitationVerificationGateComponent`, `RegulatoryAndTemplateComponent`), `MCPToolset` (`StreamableHttpServerInfo`) builder, out-of-band approval gate, and `tests/test_integrations_haystack.py`. |
| **Vercel AI SDK v6+ `ToolLoopAgent` & `@ai-sdk/mcp` Upgrade (`examples/typescript/integration-vercel-ai.ts`)** | [`#361`](https://github.com/DOS/Luat/issues/361) (PR `#367`) | **Shipped:** Upgraded starter to AI SDK v6 (`ToolLoopAgent`, `Output.object()`, `stepCountIs(6)`, `tool({ description, inputSchema, execute })`, `toUIMessageStreamResponse()`, `@ai-sdk/mcp`), 18 MCP tools, fail-closed `validateGroundedLegalAnswer`, and `tests/vercel-ai-sdk-integration.test.mjs`. |
| **18-Tool Agent Frameworks Streamable HTTP MCP Config Pack (`connectors/agent-frameworks/`)** | [`#362`](https://github.com/DOS/Luat/issues/362) (PR `#364`) | **Shipped:** Drop-in 18-tool Streamable HTTP MCP configs (`langgraph-mcp.json`, `autogen-mcp-workbench.json`, `haystack-mcp-toolset.json`, `vercel-ai-sdk-mcp.json`), bilingual READMEs, fail-closed `subscribe_changes` approval policy, and `tests/agent-frameworks-connectors.test.mjs`. |
| **Wave `v0.26.0` Bilingual GitBook Guides, CI Wiring, GitBook/Docs Portal Sync & `0.26.0` Prep** | [`#363`](https://github.com/DOS/Luat/issues/363) | **Shipped:** Published bilingual EN/VI GitBook guides for LangGraph, AutoGen v0.4+, Haystack 2.x, and Vercel AI SDK v6+, wired all 4 remaining Stage A suites into CI, synced `docs/en/**` & `site/**`, and bumped all 17+ version anchors + starter/connector/extension manifests to `0.26.0`. |

---

### `v0.27.0` (2026-12-20) — Vietnam ERPs & 5 Chat Bots `/danhmuc` + `GET /catalog` `q` (`1..160`) & `degraded` Parity

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Vietnam ERPs `GET /catalog` `q` + `degraded` Parity (`examples/erp-misa-bravo-adapter/`, `examples/erp-odoo-vn/`)** | [`#370`](https://github.com/DOS/Luat/issues/370) (PR `#379`) | **Shipped:** Added `browseCatalog()` & `GET /v1/erp/catalog` (MISA/Bravo) and `browse_catalog()` + XSS-safe Chatter banner (Odoo VN) with `1..160`-char pre-HTTP `q` validation, VBHN non-operative flags, and `degraded` (`Cache-Control: no-store`) warnings. |
| **Zalo OA Bot `/danhmuc` `q` + `degraded` Warning Banner (`examples/zalo-oa-law-bot/`)** | [`#371`](https://github.com/DOS/Luat/issues/371) (PR `#377`) | **Shipped:** Added `/danhmuc` with `1..160`-char pre-HTTP `q` validation, inline filters, VBHN separation notice, and prominent `degraded` (`Cache-Control: no-store`) banner. |
| **Slack & Lark/Feishu Bot `/luat danhmuc` `q` + `degraded` Warning Banner (`examples/slack-lark-law-bot/`)** | [`#372`](https://github.com/DOS/Luat/issues/372) (PR `#378`) | **Shipped:** Added `/luat danhmuc` across Slack Block Kit & Lark Interactive Cards with `1..160`-char pre-HTTP `q` validation, VBHN separation, and `degraded` (`Cache-Control: no-store`) banner. |
| **Telegram Bot `/danhmuc` `q` + `degraded` Warning Banner (`examples/telegram-law-bot/`)** | [`#373`](https://github.com/DOS/Luat/issues/373) (PR `#376`) | **Shipped:** Added `/danhmuc` HTML formatting with `1..160`-char pre-HTTP `q` validation, VBHN non-operative notice, verified `.gov.vn` links, and `degraded` (`Cache-Control: no-store`) banner. |
| **Discord & Microsoft Teams Bots `/danhmuc` `q` + `degraded` Warning Banner (`examples/discord-law-bot/`, `examples/teams-law-bot/`)** | [`#374`](https://github.com/DOS/Luat/issues/374) (PR `#380`) | **Shipped:** Added `/luat danhmuc` (Discord) and `/danhmuc` (Teams Adaptive Card v1.4) with `1..160`-char pre-HTTP `q` validation, VBHN separation, and `degraded` (`Cache-Control: no-store`) warning callouts. |
| **Wave `v0.27.0` Cross-Starter Parity Tests, CI Wiring, Bilingual GitBook/Docs Portal Sync & `0.27.0` Prep** | [`#375`](https://github.com/DOS/Luat/issues/375) | **Shipped:** Added `tests/erp-and-bots-catalog-q.test.mjs` covering all 2 ERPs + 5 Chat Bots, wired into CI, synced bilingual GitBook `docs/en/**` & Docs Portal `site/**`, and bumped all 17+ version anchors + starter/connector/extension manifests to `0.27.0`. |

---

### `v0.28.0` (2026-12-20) — Zero-Dependency `dos-law-check` CLIs for Go, Rust & .NET SDKs

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Go SDK `dos-law-check` CLI (`sdks/go/cmd/dos-law-check`)** | [`#382`](https://github.com/DOS/Luat/issues/382) (PR `#386`) | **Shipped:** Zero-dep Go CLI (`doctor`, `mcp-test`, `templates`, `catalog`) with secret redaction, strict URL/ID validation, `.docx` `PK\x03\x04` checks, and `main_test.go`. |
| **Rust SDK `dos-law-check` CLI Binary (`sdks/rust/src/bin/dos-law-check.rs`)** | [`#383`](https://github.com/DOS/Luat/issues/383) (PR `#387`) | **Shipped:** Zero-external-crate Rust binary (`#![forbid(unsafe_code)]`) with `doctor`, `mcp-test`, `templates`, `catalog` parity, secret redaction on all paths, and `tests/cli_tests.rs`. |
| **.NET SDK `Dos.Law.Cli` Global Tool (`sdks/dotnet/src/Dos.Law.Cli/`)** | [`#384`](https://github.com/DOS/Luat/issues/384) (PR `#388`) | **Shipped:** Zero-dep .NET 8+ `dos-law-check` global tool with `doctor`, `mcp-test`, `templates`, `catalog` parity, secret redaction, and `tests/Dos.Law.Cli.Tests/`. |
| **Wave `v0.28.0` Cross-CLI Parity Test, CI & Manifest Validator Wiring, Docs Sync & `0.28.0` Prep** | [`#385`](https://github.com/DOS/Luat/issues/385) | **Shipped:** Added `tests/cli-go-rust-dotnet-parity.test.mjs`, wired `.NET` CLI tests & cross-CLI parity into CI, added `Dos.Law.Cli.csproj` to `validate-package-manifests.mjs` (18 anchors), synced bilingual GitBook `docs/en/**` & Docs Portal `site/**`, and bumped all anchors & manifests to `0.28.0`. |

---

### `v0.29.0` (2026-12-20) — 7/7 Official SDKs `dos-law-check` CLI Parity (PHP & Java/Kotlin CLIs)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **PHP SDK `dos-law-check` CLI (`sdks/php/bin/dos-law-check`, `src/Cli.php`)** | [`#390`](https://github.com/DOS/Luat/issues/390) (PR `#394`) | **Shipped:** Zero-dep PHP 8.2+ `dos-law-check` CLI (`doctor`, `mcp-test`, `templates`, `catalog`) with secret redaction, Composer `bin` + `src/Autoload.php` fallback, `.docx` `PK\x03\x04` checks, and `tests/cli_test.php`. |
| **Java / Kotlin SDK `DosLawCheckCli` (`sdks/java/src/main/java/ai/dos/law/DosLawCheckCli.java`)** | [`#391`](https://github.com/DOS/Luat/issues/391) (PR `#393`) | **Shipped:** Zero-dep Java 17+ / Kotlin `ai.dos.law.DosLawCheckCli` (`doctor`, `mcp-test`, `templates`, `catalog`) with secret redaction, embedded `HttpServer` loopback mock, and `CliTestRunner`. |
| **Wave `v0.29.0` Cross-CLI Parity Test, CI Wiring, 7/7 CLI Bilingual Docs Sync & `0.29.0` Prep** | [`#392`](https://github.com/DOS/Luat/issues/392) | **Shipped:** Added `tests/cli-php-java-parity.test.mjs`, wired PHP/Java CLI tests, `javadoc`, and cross-CLI parity into CI, updated bilingual docs celebrating **7/7 Official SDKs** with zero-dep `dos-law-check` CLI parity, synced GitBook `docs/en/**` & Docs Portal `site/**`, and bumped all 18 anchors & manifests to `0.29.0`. |

---

### `v0.30.0` (2026-12-21) — 5 Zero-Dependency Full-Stack Web App Starters (Next.js, Nuxt, SvelteKit, FastAPI & Django 5)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Next.js App Router Full-Stack Starter (`examples/nextjs-app/`)** | [`#397`](https://github.com/DOS/Luat/issues/397) (PR `#405`) | **Shipped:** Zero-3P-dep `@dos.ai/law` starter with 6 canonical `/api/law/*` routes, server-only `DOS_API_KEY`, raw-body HMAC + replay cache, `degraded` `Cache-Control: no-store`, VBHN badge, CSP/nosniff headers, offline preview server, and drop-in `adapters/app/**` templates. |
| **Nuxt 3/4 Nitro Full-Stack Starter (`examples/nuxt-app/`)** | [`#398`](https://github.com/DOS/Luat/issues/398) (PR `#406`) | **Shipped:** Zero-3P-dep `@dos.ai/law` Nitro starter with 6 canonical `/api/law/*` routes, raw-body HMAC + replay cache, `degraded` `Cache-Control: no-store`, VBHN badge, CSP/nosniff headers, and drop-in `adapters/server/api/law/[...path].ts.example` & `pages/index.vue.example`. |
| **SvelteKit 2 Full-Stack Starter (`examples/sveltekit-app/`)** | [`#399`](https://github.com/DOS/Luat/issues/399) (PR `#403`) | **Shipped:** Zero-3P-dep `@dos.ai/law` SvelteKit 2 starter with 6 canonical `/api/law/*` routes, raw-body HMAC + replay cache, `degraded` `Cache-Control: no-store`, VBHN badge, CSP/nosniff headers, and drop-in `+server.ts.example` / `+page.svelte.example` adapters. |
| **FastAPI Full-Stack Starter (`examples/fastapi-app/`)** | [`#400`](https://github.com/DOS/Luat/issues/400) (PR `#407`) | **Shipped:** Pure Python 3.11+ stdlib `dos-law` core + `adapters/main.py.example` FastAPI adapter with 6 canonical `/api/law/*` routes, raw-body HMAC + replay cache, `degraded` `Cache-Control: no-store`, VBHN badge, and CSP/nosniff headers. |
| **Django 5 Full-Stack Starter (`examples/django-app/`)** | [`#401`](https://github.com/DOS/Luat/issues/401) (PR `#404`) | **Shipped:** Pure Python 3.11+ stdlib `dos-law` core + `adapters/{views,urls,settings_snippet}.py.example` & template with 6 canonical `/api/law/*` routes, raw-body HMAC + replay cache, `degraded` `Cache-Control: no-store`, VBHN badge, and CSP/nosniff headers. |
| **Wave `v0.30.0` Cross-Starter Parity Test, CI Wiring, Bilingual GitBook/Docs Portal Guides & `0.30.0` Prep** | [`#402`](https://github.com/DOS/Luat/issues/402) | **Shipped:** Added `tests/fullstack-web-starters.test.mjs`, wired all 5 starters into `.github/workflows/ci.yml`, published bilingual `docs/{,vi/}ecosystem/web-starters.md`, synced GitBook `docs/en/**` & Docs Portal `site/**`, and atomically bumped all 18 anchors & manifests to `0.30.0`. |

---

### `v0.31.0` (2026-12-21) — Automated Schema Drift Detector, Prod/Beta Live Smoke Matrix, 7-SDK/7-CLI Contract Matrix Auditor & Hardened Workflows

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Automated Schema Drift Detector (`scripts/detect-schema-drift.mjs`)** | [`#409`](https://github.com/DOS/Luat/issues/409) | **Shipped:** Zero-dependency 3-mode drift detector (`--internal` 4-way spec consistency, `--live-openapi`/`--live-mcp` gateway diff, `--upstream-policy` read-only local Go `policy.go` diff) with `--fail-on-drift`/`--strict-breaking` exit codes, secret redaction, and `tests/schema-drift-detector.test.mjs`. |
| **Multi-Environment Prod/Beta Live Contract Smoke Matrix (`scripts/smoke-live-contract.mjs`)** | [`#410`](https://github.com/DOS/Luat/issues/410) | **Shipped:** Upgraded live smoke verifier with `--env-matrix prod,beta`, `--targets`, deep read-only REST probes (`/catalog` `degraded` `Cache-Control: no-store`, oversized `q`, `anle.toaan.gov.vn`, `.docx`, `EvidencePack`), and 6 safe read-only MCP probes forbidding `subscribe_changes`. |
| **7-SDK & 7-CLI E2E Contract Matrix Auditor (`scripts/verify-sdk-contract-matrix.mjs`)** | [`#412`](https://github.com/DOS/Luat/issues/412) | **Shipped:** Zero-dependency auditor verifying all 7 Official SDKs and 7 `dos-law-check` CLIs against 13 canonical REST endpoints, 18 MCP tools, `CATALOG_QUERY_MAX_LENGTH = 160`, VBHN helper parity, 3 webhook headers, and canonical `api.dos.ai` base URLs (`tests/sdk-contract-matrix.test.mjs`). |
| **Wave `v0.31.0` Hardened Workflows, CI Wiring, Bilingual Contract Testing Guide & `0.31.0` Prep** | [`#411`](https://github.com/DOS/Luat/issues/411) | **Shipped:** Upgraded `.github/workflows/contract-smoke.yml`, added `.github/workflows/schema-drift.yml` & `tests/contract-workflows.test.mjs`, wired all checks into `.github/workflows/ci.yml`, published bilingual `docs/{,vi/}contract-testing.md`, synced GitBook `docs/en/**` & Docs Portal `site/**`, and atomically bumped all 18 anchors & manifests to `0.31.0`. |

---

### `v0.32.0` (2026-12-21) — 4 Zero-Dependency Mobile & Edge Runtime Starters (React Native/Expo, Flutter/Dart 3, Cloudflare Workers & Deno Deploy)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **React Native / Expo Mobile Starter (`examples/react-native-expo/`)** | [`#417`](https://github.com/DOS/Luat/issues/417) (PR `#425`) | **Shipped:** Zero-3P-dep `@dos.ai/law` mobile BFF/Free-tier client enforcing pre-HTTP `dos_sk_` rejection, `https://anle.toaan.gov.vn/` link allowlist, VBHN editorial badge, bounded LRU+TTL cache bypassing `degraded` / `no-store`, and drop-in `adapters/*.example` hooks & screens. |
| **Flutter / Dart 3 Mobile Starter (`examples/flutter-dart/`)** | [`#418`](https://github.com/DOS/Luat/issues/418) (PR `#426`) | **Shipped:** Zero-external-dependency Dart 3 stdlib client (`pubspec.yaml` zero deps, offline `dart analyze` + unit tests) enforcing pre-HTTP `dos_sk_` rejection, `anle.toaan.gov.vn` allowlist, VBHN separation, bounded LRU+TTL cache bypassing `degraded` / `no-store`, and drop-in `adapters/lib/**.example` widgets. |
| **Cloudflare Workers Edge BFF & Webhook Starter (`examples/cloudflare-workers/`)** | [`#419`](https://github.com/DOS/Luat/issues/419) (PR `#424`) | **Shipped:** Pure Web Standards edge BFF (zero `node:*` imports, empty `dependencies`) with 6 canonical `/api/law/*` routes + `/health`, pure Web Crypto `crypto.subtle` HMAC-SHA256 webhook verification, KV-compatible replay cache, `degraded` `Cache-Control: no-store`, CSP + nosniff, and `wrangler.jsonc` Logs + Traces observability. |
| **Deno Deploy Edge BFF & Webhook Starter (`examples/deno-deploy/`)** | [`#420`](https://github.com/DOS/Luat/issues/420) (PR `#423`) | **Shipped:** Pure Web Standards edge BFF (`deno.json` `"lock": false`, zero `node:*` imports) with 6 canonical `/api/law/*` routes + `/health`, pure Web Crypto `crypto.subtle` HMAC-SHA256 webhook verification, Deno KV-compatible replay cache, `degraded` `Cache-Control: no-store`, CSP + nosniff, and XSS-safe preview UI. |
| **Wave `v0.32.0` Mobile & Edge Parity Test, CI Wiring, Bilingual GitBook/Docs Portal Guides & `0.32.0` Prep** | [`#421`](https://github.com/DOS/Luat/issues/421) | **Shipped:** Added `tests/mobile-and-edge-starters.test.mjs`, wired all 4 starters (`tsc --noEmit`, npm test, `dart analyze`/test, `deno check`/test) into `.github/workflows/ci.yml`, published bilingual `docs/{,vi/}ecosystem/mobile-and-edge.md`, synced GitBook `docs/en/**` & Docs Portal `site/**`, and atomically bumped all 18 anchors & manifests to `0.32.0`. |

---

### `v0.33.0` (2026-12-21) — Interactive Walkthroughs, 4 Cloud Sandbox Templates (StackBlitz/CodeSandbox) & 4 Playwright Demos

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **4 One-Click StackBlitz & CodeSandbox Cloud Templates (`examples/sandbox-templates/`)** | [`#428`](https://github.com/DOS/Luat/issues/428) (PR `#433`) | **Shipped:** Zero-3P-dep Node 22+ ESM templates (`legal-search-ts`, `webhook-verifier-ts`, `mcp-agent-inspector`, `templates-and-vbhn`) with `catalog.json`, `.stackblitzrc`, `sandbox.config.json`, offline `--mock` loopback fallback, strict URL/secret redaction guards, and `tests/sandboxes.test.mjs`. |
| **Playwright Demo Scripts & Deterministic Walkthrough Runner (`examples/playwright-demos/`)** | [`#429`](https://github.com/DOS/Luat/issues/429) (PR `#432`) | **Shipped:** Zero-dependency loopback `src/demo-server.mjs`, offline `src/walkthrough-runner.mjs` (`--markdown`/`--json`), 4 drop-in `scenarios/01..04-*.spec.mjs.example` Playwright E2E/video recording scripts, and `tests/playwright-demos.test.mjs`. |
| **Docs Portal Interactive Walkthroughs & Cloud Sandbox Launcher (`site/`)** | [`#430`](https://github.com/DOS/Luat/issues/430) (PR `#434`) | **Shipped:** Bilingual VI/EN `#interactive-walkthroughs` section in `site/index.html` & `site/app.js` with 4 step-by-step scenarios, deterministic offline dry-run simulation, and 1-click StackBlitz, CodeSandbox & Playwright deep links. |
| **Wave `v0.33.0` Cross-Artifact Parity Test, CI Wiring, Bilingual GitBook Guide & `0.33.0` Prep** | [`#431`](https://github.com/DOS/Luat/issues/431) | **Shipped:** Added `tests/walkthroughs-and-sandboxes.test.mjs`, wired all 3 walkthrough/sandbox/Playwright suites into `.github/workflows/ci.yml`, published bilingual `docs/{,vi/}ecosystem/interactive-walkthroughs.md`, synced GitBook `docs/en/**` & Docs Portal `site/**`, and atomically bumped all 18 anchors & manifests to `0.33.0`. |

### `v0.34.0` (2026-12-21) — Vietnam HS Code & FTA Tariff Lookup (35 REST / 32 Paths / 20 MCP Tools & 7-SDK Parity)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **OpenAPI v1 (`35 ops / 32 paths`), MCP (`20 tools`) & All 7 SDKs HS/FTA Parity** | [`#441`](https://github.com/DOS/Luat/issues/441) (PR `#447`) | **Shipped:** Added `GET /hs-codes`, `GET /hs-codes/{code}`, `POST /hs-codes/calculate`, `search_hs_codes`, and `get_hs_tariff` across 21 canonical tariff regimes (MFN/NORMAL/EXPORT/VAT/SCT + 16 FTAs), implemented HS REST/MCP methods across all 7 SDKs (`#442`–`#446`), published bilingual `docs/{,vi/}luat-app/hs-codes-and-fta-tariffs.md`, and shipped `v0.34.0`. |

### `v0.35.0` (2026-12-22) — 11th Agent Skill (`vn-hs-tariff`), `dos-law-check hs` CLI, Scenario 6 & Store Disclaimers

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Store & Directory Bilingual Non-Professional-Advice Disclaimers** | [`#449`](https://github.com/DOS/Luat/issues/449) (PR `#455`) | **Shipped:** Added canonical EN/VI non-legal/non-tax/non-professional-advice disclaimers across connectors, MCP directories, and high-sensitivity tax/invoice/HS skills, guarded by `tests/store-disclaimers.test.mjs`. |
| **HS Code & FTA Tariff CLI (`dos-law-check hs`)** | [`#450`](https://github.com/DOS/Luat/issues/450) (PR `#456`) | **Shipped:** Added `dos-law-check hs search`, `hs detail`, and `hs calc` subcommands to TypeScript (`@dos.ai/law`) and Python (`dos-law`) CLIs with offline/mock and loopback tests. |
| **Scenario 6 HS/FTA Pack & Google Sheets / Excel HS Helpers** | [`#451`](https://github.com/DOS/Luat/issues/451) (PR `#457`) | **Shipped:** Added Postman/Insomnia/Bruno Scenario 6 (`HS Code & FTA Tariff Lookup`), Google Sheets (`=DOS_LAW_HS_SEARCH`, `=DOS_LAW_HS_DETAIL`, `=DOS_LAW_HS_CALCULATE`) & Excel Office Scripts HS helpers, and `tests/hs-spreadsheets-and-scenarios.test.mjs`. |
| **11th Agent Skill (`vn-hs-tariff`), Ruleset Sync, CI Wiring & Atomic `0.35.0` Prep** | [`#453`](https://github.com/DOS/Luat/issues/453), [`#458`](https://github.com/DOS/Luat/issues/458) | **Shipped:** Synced required checks with Ruleset `#30191680` (PR `#454`), shipped `skills/vn-hs-tariff/SKILL.md`, flipped ecosystem `10 -> 11 Agent Skills`, wired new tests into `.github/workflows/ci.yml`, synced GitBook `docs/en/**` & `site/**`, and bumped all 18 anchors & manifests to `0.35.0`. |

### `v0.36.0` (2026-12-22) — 7/7 CLI `dos-law-check hs` Parity, 5 Bots, 3 Extensions, 2 ERPs, 3 Workflows & Docs Portal HS/FTA Inspector

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Go, Rust & .NET `dos-law-check hs` CLI Parity** | [`#461`](https://github.com/DOS/Luat/issues/461) (PR `#467`) | **Shipped:** Added `dos-law-check hs` (`search`, `detail`, `calc`, `--normalize`) to Go, Rust, and .NET CLIs with full unit/CLI tests. |
| **PHP & Java/Kotlin `dos-law-check hs` CLI Parity (7/7 Official CLIs)** | [`#462`](https://github.com/DOS/Luat/issues/462) (PR `#466`) | **Shipped:** Added `dos-law-check hs` (`search`, `detail`, `calc`, `--normalize`) to PHP and Java/Kotlin CLIs, completing 7/7 cross-CLI parity. |
| **3 Extensions HS Code Detection & FTA Tariff Lookup** | [`#460`](https://github.com/DOS/Luat/issues/460) (PR `#468`) | **Shipped:** Added HS Code detection, normalization, 21-regime FTA lookup, and bilingual non-advice disclaimers to Chrome/Edge, VS Code, and Raycast starters. |
| **5 Chat Bots `/hs` (`/luat hs`) HS Code & FTA Tariff Lookup** | [`#463`](https://github.com/DOS/Luat/issues/463) (PR `#470`) | **Shipped:** Added `/hs` HS Code & FTA Tariff lookup + explicit non-legal/non-tax disclaimers across Zalo OA, Slack/Lark, Telegram, Discord, and Microsoft Teams starters. |
| **2 ERPs & 3 No-Code Workflow Suites HS/FTA Customs Duty Lookup** | [`#464`](https://github.com/DOS/Luat/issues/464) (PR `#469`) | **Shipped:** Added HS Code & FTA customs duty lookup to MISA/Bravo ERP, Odoo 17/18 VN localization, n8n, Make.com, and Zapier templates with bilingual disclaimers. |
| **Docs Portal Offline HS/FTA Inspector, Cross-Ecosystem Parity Tests, CI Wiring & `0.36.0` Prep** | [`#465`](https://github.com/DOS/Luat/issues/465) | **Shipped:** Added client-side `#hs-fta-inspector` (normalizer + 21-regime calculator) to `site/`, added `tests/hs-ecosystem-parity.test.mjs`, upgraded `verify-sdk-contract-matrix.mjs` to 5/5 CLI subcommands, wired CI, synced GitBook `docs/en/**` & `site/**`, and bumped all 18 anchors & manifests to `0.36.0`. |

### `v0.37.0` (2026-12-23) — Vietnamese Administrative Procedures (TTHC — 37 REST / 34 Paths / 22 MCP Tools, 12th Skill & 7-SDK Parity)

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **OpenAPI v1 (`37 ops / 34 paths`), MCP (`22 tools`), 12th Skill (`vn-admin-procedures`) & 7-SDK TTHC Parity** | [`#472`](https://github.com/DOS/Luat/issues/472)–[`#477`](https://github.com/DOS/Luat/issues/477) (PRs `#478`–`#483`) | **Shipped:** Added `GET /procedures`, `GET /procedures/{codeOrSlug}`, `search_procedures`, and `get_procedure` indexing 7,145 DVCQG procedures with deterministic Legal-Basis Drift Alerts, shipped across all 7 SDKs + 7/7 conformance, added 12th skill `skills/vn-admin-procedures/SKILL.md`, published bilingual `docs/{,vi/}luat-app/*`, and released `v0.37.0`. |

### `v0.38.0` (2026-12-23) — Microsoft Word Add-in, 7/7 CLI `procedures` Parity, 5 Bots `/thutuc`, 3 Extensions, Scenario 7 / Sheets / Excel / 3 Workflows & Docs Portal TTHC Inspector

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Microsoft Word Add-in Starter for Corporate Legal (`examples/word-addin/`)** | [`#487`](https://github.com/DOS/Luat/issues/487) (PR `#497`) | **Shipped:** Zero-dependency Office.js taskpane starter for contract citation verification, Vietnamese MST counterparty risk lookup, and TTHC procedure lookup with fail-closed badges, zero `innerHTML`, and bilingual disclaimers. |
| **7/7 Official CLI `dos-law-check procedures` Parity (`Go`, `Rust`, `.NET`, `PHP`, `Java/Kotlin`)** | [`#489`](https://github.com/DOS/Luat/issues/489) (PR `#494`) | **Shipped:** Added `dos-law-check procedures` (`--validate-code`, `search`, `detail`, `--mock`) across Go, Rust, .NET, PHP, and Java/Kotlin CLIs, completing 7/7 cross-CLI parity alongside TypeScript and Python. |
| **3 Extensions DVCQG TTHC Detection & Lookup** | [`#490`](https://github.com/DOS/Luat/issues/490) (PR `#493`) | **Shipped:** Added `https://dichvucong.gov.vn/` URL detection, `ProcedureCodeOrSlug` validation, TTHC search/detail, and bilingual disclaimers across Chrome/Edge, VS Code, and Raycast starters. |
| **5 Chat Bots `/thutuc` (`/luat thutuc`) TTHC Lookup** | [`#488`](https://github.com/DOS/Luat/issues/488) (PR `#495`) | **Shipped:** Added `/thutuc` TTHC search/detail lookup, dossier checklists, and legal-basis drift alerts across Zalo OA, Slack/Lark, Telegram, Discord, and Microsoft Teams starters. |
| **Scenario 7 TTHC Drift Audit, Sheets/Excel Helpers & n8n/Make/Zapier Templates** | [`#491`](https://github.com/DOS/Luat/issues/491) (PR `#496`) | **Shipped:** Added Scenario 7 across Bruno/Postman/Insomnia, Google Sheets & Excel Office Scripts TTHC helpers, and n8n, Make.com, and Zapier TTHC drift alert workflows. |
| **Docs Portal Offline TTHC Inspector, Cross-Ecosystem Parity Tests, CI Wiring & `0.38.0` Prep** | [`#492`](https://github.com/DOS/Luat/issues/492) | **Shipped:** Added client-side `#tthc-inspector` to `site/`, added `tests/tthc-ecosystem-parity.test.mjs`, upgraded `verify-sdk-contract-matrix.mjs` to 6/6 CLI subcommands, wired CI, synced GitBook `docs/en/**` & `site/**`, and bumped all 18 anchors & manifests to `0.38.0`. |

### `v0.39.0` (2026-12-23) — Corporate Legal Playbooks in Word Add-in & 100% Web, Mobile, Edge, ERP & Cloud Sandbox HS/TTHC Parity

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Microsoft Word Add-in Corporate Legal Playbook JSON Ruleset & Redline Checklist** | [`#499`](https://github.com/DOS/Luat/issues/499) (PR `#509`) | **Shipped:** Added deterministic Corporate Legal Playbook ruleset engine (Commercial, Labor, SaaS/PDPA 91/2025, NDA, >8% penalty traps) + redline checklist to `examples/word-addin/` and `skills/vn-contract-review/SKILL.md` with zero `innerHTML` and bilingual disclaimers. |
| **5 Full-Stack Web Starters HS Code/FTA & TTHC Procedure Routes** | [`#500`](https://github.com/DOS/Luat/issues/500) (PR `#508`) | **Shipped:** Added `/api/law/hs-codes*` and `/api/law/procedures*` routes with strict validation, `Cache-Control: no-store`, drift alerts, and bilingual disclaimers across Next.js, Nuxt, SvelteKit, FastAPI, and Django starters. |
| **4 Mobile & Edge Starters HS Code/FTA & TTHC Procedure Support** | [`#501`](https://github.com/DOS/Luat/issues/501) (PR `#507`) | **Shipped:** Added HS Code/FTA and DVCQG TTHC lookup with `dos_sk_` guards, `dichvucong.gov.vn` sanitization, and bilingual disclaimers across React Native/Expo, Flutter/Dart 3, Cloudflare Workers, and Deno Deploy starters. |
| **2 Vietnam ERP Starters TTHC & Legal-Basis Drift Lookup** | [`#502`](https://github.com/DOS/Luat/issues/502) (PR `#505`) | **Shipped:** Added fail-closed Administrative Procedures (TTHC) & Legal-Basis Drift lookup to MISA/Bravo and Odoo 17/18 VN ERP starters. |
| **Cloud Sandboxes (22 MCP Tools) & Playwright Scenario 5 (`HS Tariff & TTHC Drift`)** | [`#503`](https://github.com/DOS/Luat/issues/503) (PR `#506`) | **Shipped:** Upgraded `mcp-agent-inspector` to 22 MCP tools (10 safe read-only calls) and added Playwright Scenario 5 (`05-hs-and-tthc.spec.mjs.example`) + loopback HS/TTHC demo server routes. |
| **Docs Portal Scenario 5 Walkthrough, Bilingual GitBook Sync & Atomic `0.39.0` Prep** | [`#504`](https://github.com/DOS/Luat/issues/504) | **Shipped:** Embedded Scenario 5 (`hs-and-tthc`) into Docs Portal `#interactive-walkthroughs` with bilingual non-advice disclaimer, synced GitBook `docs/en/**` & `site/**`, and atomically bumped all 18 anchors & manifests to `0.39.0`. |

### `v0.40.0` (2026-12-23) — 100% 22-Tool AI Agent Framework, Enterprise Backend, OpenTelemetry & GitHub Actions Parity

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **4 AI Agent Framework Starters Upgraded to 22 MCP Tools (`LangGraph`, `AutoGen v0.4+`, `Haystack 2.x`, `Vercel AI SDK v6+`)** | [`#511`](https://github.com/DOS/Luat/issues/511) (PR `#519`) | **Shipped:** Upgraded all 4 agent starters to full 22-tool `MCP 2025-03-26` parity (`search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`) with opt-in HS/TTHC live enrichment, drift warnings, and required bilingual non-advice disclaimers. |
| **5 AI Agent Framework Starters Upgraded to 22 MCP Tools (`CrewAI`, `LlamaIndex`, `Google ADK`, `PydanticAI`, `Claude Agent SDK`)** | [`#512`](https://github.com/DOS/Luat/issues/512) (PR `#517`) | **Shipped:** Upgraded all 5 remaining agent starters to full 22-tool `MCP 2025-03-26` parity with deterministic offline loopback verification. |
| **5 Enterprise Backend Starters HS/FTA & TTHC Legal-Basis Drift Guard Helpers** | [`#513`](https://github.com/DOS/Luat/issues/513) (PR `#521`) | **Shipped:** Added fail-closed HS/FTA tariff regime (`rates[]` & `co_form`) validation and DVCQG TTHC legal-basis drift guard helpers across Java Spring Boot, .NET ASP.NET Core, PHP Laravel, Go Gin, and Rust Axum starters. |
| **3 OpenTelemetry Starters & Bilingual SLO Guide Upgraded to 37 REST / 22 MCP** | [`#514`](https://github.com/DOS/Luat/issues/514) (PR `#520`) | **Shipped:** Upgraded TS, Python, and Go OTLP/HTTP JSON starters and `docs/{,vi/}observability.md` to full 37-REST / 22-MCP semantic conventions, `has_drift_alert` severity extraction, and PromQL/SLO denominators. |
| **Reusable `actions/legal-watch-digest/` TTHC `procedure-codes` Legal-Basis Drift Audit Mode** | [`#515`](https://github.com/DOS/Luat/issues/515) (PR `#518`) | **Shipped:** Added `procedure-codes` input, strict DVCQG code/slug validation, `GET /procedures/{codeOrSlug}?as_of_date=...` drift auditing, and updated `workflows/github-actions/weekly-legal-watch-digest.yml` (`@v0.40.0`). |
| **Full 37-REST / 22-MCP Parity Verification, Bilingual GitBook Sync & Atomic `0.40.0` Prep** | [`#516`](https://github.com/DOS/Luat/issues/516) | **Shipped:** Verified 100% 37-REST / 22-MCP parity across all Wave `v0.40.0` deliverables, updated bilingual docs & `actions/legal-watch-digest/README*.md`, synced GitBook `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.40.0`. |

### `v0.41.0` (2026-12-24) — Dify/Flowise 37 REST / 22 MCP, IDE AI Rules, ChatGPT/Gemini, TTHC/HS Citation Audit & Google Docs Add-on Starter

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Dify & Flowise Workflows Upgraded to 37 REST / 22 MCP (HS/FTA & TTHC)** | [`#523`](https://github.com/DOS/Luat/issues/523) (PR `#531`) | **Shipped:** Upgraded `workflows/dify/` and `workflows/flowise/` with HS/FTA & DVCQG TTHC precheck routing, fail-closed `drift_alert` handling, and bilingual disclaimers. |
| **IDE AI Coding Rule Packs Upgraded to 22 MCP Tools & HS/TTHC/VBHN Guardrails** | [`#524`](https://github.com/DOS/Luat/issues/524) (PR `#529`) | **Shipped:** Upgraded Cursor (`.mdc`), Windsurf, GitHub Copilot, and `CLAUDE.md` rule packs in `connectors/ai-rules/` to full 22-tool `MCP 2025-03-26` parity. |
| **ChatGPT 14-Op Custom GPT & Gemini Function Calling / Vertex AI Connectors** | [`#525`](https://github.com/DOS/Luat/issues/525) (PR `#530`) | **Shipped:** Expanded `connectors/chatgpt/openapi-custom-gpt.json` to 14 operations (adding HS/FTA & TTHC), added `connectors/gemini/` Function Calling & Vertex AI schemas, and wired `tests/chatgpt-gemini-connectors.test.mjs` into CI. |
| **Opt-In TTHC Procedure-Code & HS-Code Citation Audit Modes (`actions/audit-citations/` & `pre-commit`)** | [`#526`](https://github.com/DOS/Luat/issues/526) (PR `#533`) | **Shipped:** Added opt-in `audit-procedures` / `--audit-procedures` and `audit-hs-codes` / `--audit-hs-codes` modes with ReDoS-safe GFM parsing, fail-closed size caps, live REST verification, and bilingual disclaimers. |
| **Google Docs Apps Script Add-on Starter (`examples/google-docs-addon/`)** | [`#527`](https://github.com/DOS/Luat/issues/527) (PR `#532`) | **Shipped:** Zero-dependency Google Workspace Apps Script V8 starter with least-privilege OAuth scopes, pinned `urlFetchWhitelist`, citation verification, VBHN detection, Corporate Legal Playbook redline checklists, HS/FTA & TTHC lookups, zero `innerHTML`, and bilingual disclaimers. |
| **Wave `v0.41.0` CI Wiring, Bilingual GitBook Sync, Docs Portal Rebuild & Atomic `0.41.0` Prep** | [`#528`](https://github.com/DOS/Luat/issues/528) | **Shipped:** Wired Google Docs Add-on tests into `.github/workflows/ci.yml`, updated bilingual docs (`actions/audit-citations/README*.md`, `docs/{,vi/}pre-commit.md`, `examples/README.md`, `docs/{,vi/}ecosystem/*`), synced GitBook `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.41.0`. |

### `v0.42.0` (2026-12-24) — Gemini/OpenAI/Claude 22 MCP, Vendor Risk HS/TTHC Gate, Claude Code Slash Commands, Notion Legal Sync, Docs Portal Playbook Inspector & `#545` Sample Parity

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Gemini CLI Extension, OpenAI Apps SDK & Claude Desktop Upgraded to 22 MCP Tools** | [`#535`](https://github.com/DOS/Luat/issues/535) (PR `#544`) | **Shipped:** Upgraded `connectors/gemini-extensions/`, `connectors/openai-apps/`, and Claude Desktop configs to full 22-tool `MCP 2025-03-26` parity (HS/FTA & TTHC) with `tests/connectors-22-mcp-parity.test.mjs` wired in CI. |
| **Opt-In HS/FTA & TTHC Sub-License Compliance Gate in `vendor-risk-gate`** | [`#536`](https://github.com/DOS/Luat/issues/536) (PR `#542`) | **Shipped:** Added opt-in HS/FTA tariff & DVCQG TTHC sub-license drift checks to `actions/vendor-risk-gate/` (`@v0.42.0`) with fail-closed `HOLD`/`WARN` reporting and bilingual disclaimers. |
| **4 Bilingual Claude Code Slash Commands (`/luat-check`, `/luat-hs`, `/luat-thutuc`, `/luat-contract`)** | [`#537`](https://github.com/DOS/Luat/issues/537) (PR `#541`) | **Shipped:** Added 4 bilingual slash commands to `connectors/claude-code-plugin/` with fail-closed citation, VBHN, HS/FTA, TTHC drift, and contract playbook guardrails. |
| **Docs Portal Interactive Corporate Legal Playbook & Citation Checker (`#contract-playbook-inspector`)** | [`#538`](https://github.com/DOS/Luat/issues/538) (PR `#548`) | **Shipped:** Embedded 100% client-side, zero-network `#contract-playbook-inspector` into `site/` (NDA, SaaS, Game/Tech Licensing, FCT, PDPA, IP, 8% Commercial Penalty Cap, zero `innerHTML`, bilingual disclaimers). |
| **Zero-Dependency Notion Legal Register Sync Starter (`examples/notion-legal-sync/`)** | [`#539`](https://github.com/DOS/Luat/issues/539) (PR `#543`), [`#546`](https://github.com/DOS/Luat/issues/546) (PR `#547`) | **Shipped:** Added zero-dependency Node.js 20+ Notion Legal Register sync starter with legal-basis drift alerts, `Asia/Ho_Chi_Minh` default date & stable Sync Hash (`#546`), and offline `--offline` tests wired into CI. |
| **Offline TTHC Sample Parity (`#545`), Wave `v0.42.0` CI Wiring, GitBook/Portal Sync & Atomic `0.42.0` Prep** | [`#540`](https://github.com/DOS/Luat/issues/540), [`#545`](https://github.com/DOS/Luat/issues/545) (PR `#549`) | **Shipped:** Aligned all offline CLI, Action, Docs Portal, Notion, Playwright, Cloud Sandbox, and AI Agent samples for Decree `01/2021/NĐ-CP` expiry (`168/2025/NĐ-CP`) & official DVCQG codes (`1.001193`, `1.004602`), wired Notion Sync tests in CI, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.42.0`. |

### `v0.43.0` (2026-12-24) — Power Automate & M365 Copilot, Airtable Legal Register, Obsidian Legal Vault, Docs Portal Bitemporal Timeline & Enterprise MCP Gateway Docker/K8s

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Microsoft Power Automate Custom Connector & M365 Copilot Declarative Agent Starter (`examples/power-automate-copilot/`)** | [`#551`](https://github.com/DOS/Luat/issues/551) (PR `#560`) | **Shipped:** Zero-dependency Power Platform Custom Connector (`apiDefinition.swagger.json`, `apiProperties.json`, SharePoint contract approval flow) and M365 Copilot Declarative Agent (`declarativeAgent.json`, `ai-plugin.json`, `openapi-copilot.json`) covering 10 read-only operations schema-matched to canonical `docs/openapi-v1.yaml`, fail-closed citation/effectiveness/TTHC drift gates, and offline tests wired into CI. |
| **Zero-Dependency Airtable Legal Register & Compliance Automation Starter (`examples/airtable-legal-register/`)** | [`#552`](https://github.com/DOS/Luat/issues/552) (PR `#558`) | **Shipped:** Zero-dependency Node.js 20+ CLI + Airtable Scripting Extension syncing Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines with canonical-key deduplication, incremental batch flush, fail-closed payload/SSRF guards, and offline tests wired into CI. |
| **Zero-Dependency Obsidian Legal Research Vault Citation Auditor (`examples/obsidian-legal-vault/`)** | [`#553`](https://github.com/DOS/Luat/issues/553) (PR `#561`) | **Shipped:** Zero-dependency Node.js 20+ CLI and mobile-safe Obsidian Community Plugin (`manifest.json`, `versions.json`, `main.js`) auditing Markdown vaults for `vn/...` URIs, superseded decrees (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), DVCQG TTHC codes, and HS/FTA codes with idempotent callouts/frontmatter and offline tests wired into CI. |
| **Docs Portal Interactive Bitemporal Point-in-Time Legal Timeline Visualizer (`#bitemporal-timeline-inspector`)** | [`#554`](https://github.com/DOS/Luat/issues/554) (PR `#557`) | **Shipped:** Embedded 100% client-side, zero-network `#bitemporal-timeline-inspector` into `site/` visualizing Enterprise Registration, PDPA, and VAT/E-Invoice amendment timelines with live `as_of_date` scrubber, point-in-time CLI/REST snippets, zero `innerHTML`, and bilingual disclaimers. |
| **Hardened Enterprise MCP Gateway Docker / Compose / Kubernetes Starter (`examples/mcp-proxy-docker/`)** | [`#555`](https://github.com/DOS/Luat/issues/555) (PR `#559`) | **Shipped:** Zero-dependency Node.js 22+ Streamable HTTP `MCP 2025-03-26` (22 tools) reverse-proxy gateway (`node:22-alpine` UID `10001`, Docker Compose, K8s `Deployment`/`Service`/`NetworkPolicy`) with W3C `traceparent` + OTLP/HTTP JSON observability, `/healthz` + `/readyz` probes, and offline tests wired into CI. |
| **Wave `v0.43.0` Starter CI Wiring, Bilingual GitBook Sync, Docs Portal Rebuild & Atomic `0.43.0` Prep** | [`#556`](https://github.com/DOS/Luat/issues/556) | **Shipped:** Wired all 4 new starter test suites into `.github/workflows/ci.yml`, updated bilingual README/Roadmap/Examples/Ecosystem docs, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.43.0`. |

### `v0.44.0` (2026-12-24) — DOS Claw Release Auto-Announcer, Lark Base Legal Sync, SAP/NetSuite ERP Adapter, DOS Claw Agent Kit, JetBrains MCP Kit & Docs Portal Usage Planner

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **DOS Claw Release Auto-Announcer (`scripts/announce-dosclaw-release.mjs` & Workflows)** | [`#563`](https://github.com/DOS/Luat/issues/563) (PR `#564`) | **Shipped:** Strictly opt-in (`ENABLE_DOSCLAW_RELEASE_ANNOUNCE=true`, `continue-on-error: true`) release broadcaster calling DOS Claw Direct Agent Chat API with deterministic `Idempotency-Key`, `auto`/`draft` modes, manual `workflow_dispatch` (`dry_run: true` default), secret redaction, and `tests/announce-dosclaw-release.test.mjs` wired into CI. |
| **Zero-Dependency Lark Base (Bitable) Legal Register Sync Starter (`examples/lark-base-legal-sync/`)** | [`#565`](https://github.com/DOS/Luat/issues/565) (PR `#571`) | **Shipped:** Zero-dependency Node.js 20+ CLI syncing Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines into Lark Base / Feishu Bitable with `tenant_access_token` auth, canonical-key deduplication, legal-basis drift alerts, SSRF/secret guards, and offline tests wired into CI. |
| **Zero-Dependency SAP Business One & Oracle NetSuite ERP Compliance & HMAC Webhook Adapter (`examples/erp-sap-netsuite-adapter/`)** | [`#566`](https://github.com/DOS/Luat/issues/566) (PR `#575`) | **Shipped:** Zero-dependency Node.js 22+ HTTP & batch compliance adapter bridging SAP Business One and Oracle NetSuite with fail-closed e-invoice vendor risk pre-posting gates, VND FX validation, HS/FTA & TTHC drift lookups, HMAC-SHA256 Legal Watch replay/in-flight guards, and offline tests wired into CI. |
| **DOS Claw / OpenClaw Legal Assistant & Multi-Channel Release Broadcaster Blueprint (`examples/dosclaw-luat-agent-kit/`)** | [`#567`](https://github.com/DOS/Luat/issues/567) (PR `#573`) | **Shipped:** Zero-dependency Node.js 20+ agent blueprint (`SOUL.md`, `AGENTS.md`, `mcp-tool-guardrails.json`, Telegram/Zalo/Facebook/Discord templates, CLI & Direct Agent Chat harness) with 22-tool MCP fail-closed guardrails, scoped idempotency keys, deep JSON redaction, and offline tests wired into CI. |
| **JetBrains IDEs MCP & External Citation Auditor Kit (`examples/jetbrains-mcp-kit/`)** | [`#568`](https://github.com/DOS/Luat/issues/568) (PR `#574`) | **Shipped:** Zero-dependency Node.js 20+ JetBrains kit (`jetbrains/mcp.json`, `DOS_Law_Tools.xml`, `DOS_Law_Vietnamese_ELI.xml`, `src/audit-file.mjs`) auditing TS/JS/Kotlin/Java/Python/Go/PHP/Rust & Markdown for Canonical Legal URIs (`vn/...`), superseded decrees, DVCQG TTHC codes, and HS/FTA codes with offline tests wired into CI. |
| **Docs Portal Interactive Free vs Paid 22-MCP Tool & API Usage Planner (`#api-usage-estimator`)** | [`#569`](https://github.com/DOS/Luat/issues/569) (PR `#572`) | **Shipped:** Embedded 100% client-side, zero-network `#api-usage-estimator` into `site/` with exact 17 Free / 5 Paid `mcp/tools.json` parity, seat/env/client configurator, zero invented prices, shell-escaped REST/MCP snippets, zero `innerHTML`, and bilingual disclaimers. |
| **Wave `v0.44.0` Starter CI Wiring, Bilingual GitBook Sync, Docs Portal Rebuild & Atomic `0.44.0` Prep** | [`#570`](https://github.com/DOS/Luat/issues/570) | **Shipped:** Wired all 4 new starter test suites alongside `announce-dosclaw-release` into `.github/workflows/ci.yml`, updated bilingual README/Roadmap/Publishing/Examples/Ecosystem docs, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.44.0`. |

### `v0.45.0` (2026-12-24) — GitLab CI & Bitbucket Pipelines, Jira/Linear & Confluence Sync Starters, Enterprise MCP Gateway Helm/Terraform, Docs Portal Webhook Simulator & GitHub Actions Node 24 Upgrade

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **GitLab CI & Bitbucket Pipelines Legal Citation, TTHC/HS & Vendor Risk Gate Templates (`workflows/gitlab-ci/`, `workflows/bitbucket-pipelines/`)** | [`#577`](https://github.com/DOS/Luat/issues/577) (PR `#587`) | **Shipped:** Zero-dependency Node.js 20+ ESM compliance gate runners (`node:22-alpine`, `@dos.ai/law@0.45.0`) for GitLab CI (`legal-citation-audit.yml`, `vendor-risk-gate.yml`, `legal-watch-digest.yml`) and Bitbucket Pipelines (`bitbucket-pipelines.yml` emitting Code Insights JSON) with fail-closed citation/TTHC/HS/invoice-risk gates, symlink/redaction guards, and offline tests wired into CI. |
| **Zero-Dependency Jira Cloud & Linear Legal Watch HMAC Webhook Sync Starter (`examples/jira-linear-legal-sync/`)** | [`#578`](https://github.com/DOS/Luat/issues/578) (PR `#586`) | **Shipped:** Zero-dependency Node.js 20+ ESM webhook receiver & batch CLI verifying DOS Legal Watch `HMAC-SHA256` webhooks (±300s replay guard, bounded `delivery_id` dedup, bounded 413 drain, SSRF/secret redaction) and syncing idempotent compliance issues to Jira Cloud (REST v3) and Linear (GraphQL) with offline tests wired into CI. |
| **Zero-Dependency Confluence Legal Knowledge Base Sync Starter (`examples/confluence-legal-sync/`)** | [`#579`](https://github.com/DOS/Luat/issues/579) (PR `#583`) | **Shipped:** Zero-dependency Node.js 20+ ESM CLI syncing Vietnamese laws, DVCQG TTHC procedures, and HS/FTA tariff lines into Confluence Cloud (REST v2) storage-format XHTML pages with canonical-key dedup, legal-basis drift alerts, fail-closed SSRF/secret guards, `--offline` mode, and offline tests wired into CI. |
| **Docs Portal Interactive Legal Watch Webhook Simulator (`#webhook-simulator`) & Mode-Scoped DOS Claw `Idempotency-Key`** | [`#580`](https://github.com/DOS/Luat/issues/580) (PR `#585`) | **Shipped:** Embedded 100% client-side, zero-network Web Crypto (`crypto.subtle`) `HMAC-SHA256` Legal Watch Webhook Simulator (`#webhook-simulator`) into `site/` covering all 4 `WebhookEvent` branches, timestamp skew/replay checks, zero `innerHTML`, and bilingual disclaimers; added mode-scoped `Idempotency-Key` (`-draft` suffix + override) in `scripts/announce-dosclaw-release.mjs`. |
| **Helm Chart & Terraform Production Blueprint for Enterprise MCP Gateway (`examples/mcp-proxy-helm-terraform/`)** | [`#582`](https://github.com/DOS/Luat/issues/582) (PR `#584`) | **Shipped:** Production-hardened Kubernetes Helm v2 chart (`charts/dos-law-mcp-gateway/` with Restricted PSS UID/GID `10001`, `values.schema.json`, `NetworkPolicy`, `HPA`, `PDB`, `Ingress`, `ExternalSecret`, OTLP config) + reusable Terraform module (`terraform/*.tf`), zero-dependency validator, and offline tests wired into CI. |
| **Wave `v0.45.0` Starter CI Wiring, GitHub Actions Node 24 Upgrade, Bilingual GitBook/Portal Sync & Atomic `0.45.0` Prep** | [`#581`](https://github.com/DOS/Luat/issues/581) | **Shipped:** Wired all 4 new starter/workflow test suites into `.github/workflows/ci.yml`, upgraded deprecated Node 20 GitHub Actions across `.github/workflows/*.yml` to Node 24-native majors, updated bilingual README/Roadmap/Publishing/Examples/Workflows/Ecosystem docs, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.45.0`. |

### `v0.46.0` (2026-12-24) — Gmail Workspace Add-on, Zalo Mini App Seller Compliance, Standalone Contract Redline CLI, Sheets/Excel HS+TTHC Parity & Docs Portal HS/FTA Customs Duty Playground

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Zero-Dependency Gmail Workspace Add-on Starter (`examples/gmail-addon/`)** | [`#589`](https://github.com/DOS/Luat/issues/589) (PR `#599`) | **Shipped:** Zero-dependency Google Apps Script V8 & `CardService` Gmail Add-on (`Code.gs`, `appsscript.json`, Node.js 22+ core) with least-privilege single-message OAuth scopes (`gmail.addons.current.message.readonly`), pinned `urlFetchWhitelist`, contextual MST vendor risk (`HOLD`/`WARN`/`ALLOW`), citation & VBHN checks, DVCQG TTHC drift alerts, HS/FTA lookups, zero `innerHTML`, and offline tests wired into CI. |
| **Zero-Dependency Zalo Mini App & Vietnam E-Commerce Seller Compliance Starter (`examples/zalo-miniapp-compliance/`)** | [`#590`](https://github.com/DOS/Luat/issues/590) (PR `#597`) | **Shipped:** Zero-dependency Zalo Mini App (`app-config.json`, pure DOM UI in `public/`, zero `innerHTML`) + hardened Node.js 20+ ESM BFF server for Shopee/TikTok Shop/Lazada sellers covering 21-regime HS/FTA import tariffs, DVCQG TTHC sub-license drift (`1.001193`, `1.004602`, `2.002043`), and Supplier MST + Law `48/2024/QH15` `5,000,000 VND` cashless e-invoice risk gates with pre-HTTP `dos_sk_` rejection and offline tests wired into CI. |
| **Zero-Dependency Standalone Contract Redline & Corporate Legal Playbook CLI Starter (`examples/contract-redline-cli/`)** | [`#591`](https://github.com/DOS/Luat/issues/591) (PR `#596`) | **Shipped:** Zero-dependency Node.js 20+ ESM CLI auditing `.docx` (pure `node:zlib` OOXML reader with zip-bomb/CRC-32/XXE guards — no Word/LibreOffice required), `.md`, and `.txt` contracts across 8 Vietnam corporate legal playbook categories with live/offline citation & VBHN verification, SARIF 2.1.0 / JSON / Markdown outputs, `--fail-on-severity` CI gates, and offline tests wired into CI. |
| **Google Sheets & Microsoft Excel Office Scripts Full HS/FTA & DVCQG TTHC Parity (`examples/google-sheets/`, `examples/excel-office-scripts/`)** | [`#592`](https://github.com/DOS/Luat/issues/592) (PR `#598`) | **Shipped:** Upgraded `Code.gs` (+ `sheets-core.mjs`) with 8 HS/FTA & DVCQG TTHC formulas, degraded/`no-store` no-cache guard, and `Asia/Ho_Chi_Minh` defaults; upgraded `dos-law-excel.osts` (+ `dos-law-excel-core.mjs` & `power-automate-hs-tthc-flow.example.json`) with 7 HS/FTA & TTHC actions, `#545` drift parity, and `tests/sheets-excel-hs-tthc.test.mjs` wired into CI. |
| **Docs Portal Interactive Vietnam HS/FTA Customs Duty & Tax Playground (`#hs-fta-calculator`)** | [`#593`](https://github.com/DOS/Luat/issues/593) (PR `#595`) | **Shipped:** Embedded 100% client-side, zero-network `#hs-fta-calculator` into `site/` comparing MFN vs preferential FTAs (`EVFTA`, `ATIGA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, `UKVFTA`), C/O guidance, VND/USD CIF landed-cost duty/SCT/VAT breakdown, copyable REST/CLI snippets, zero `innerHTML`, and bilingual disclaimers. |
| **Wave `v0.46.0` Starter CI Wiring, Bilingual GitBook/Portal Sync & Atomic `0.46.0` Prep** | [`#594`](https://github.com/DOS/Luat/issues/594) | **Shipped:** Wired all 4 new Wave `v0.46.0` test suites (`gmail-addon`, `zalo-miniapp-compliance`, `contract-redline-cli`, `sheets-excel-hs-tthc`) into `.github/workflows/ci.yml`, updated bilingual README/Roadmap/Publishing/Examples/Ecosystem docs, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.46.0`. |

### `v0.47.0` (2026-12-25) — Langfuse/Phoenix Legal Citation Eval Adapter, 22-Tool MCP Conformance Harness, Enterprise/Infra Security Hardening & Docs Portal Citation Eval Playground

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Zero-Dependency Langfuse & Arize Phoenix Vietnamese Legal Citation Eval Adapter (`examples/eval-langfuse-phoenix/`)** | [`#601`](https://github.com/DOS/Luat/issues/601) (PR `#609`) | **Shipped:** Zero-dependency Node.js 20+ ESM 5-axis faithfulness evaluator (`citation_grounding`, `superseded_decree`, `vbhn_primary_source`, `tthc_drift`, `disclaimer_presence`) with `as_of_date`, `#545` Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP` (`2025-07-01`), DVCQG TTHC (`1.001193`/`1.004602`/`2.002043`), Langfuse Batch Ingestion & Arize Phoenix OpenInference OTLP/HTTP JSON exporters, SSRF/secret redaction guards, and offline tests wired into CI. |
| **Zero-Dependency 22-Tool Streamable HTTP `MCP 2025-03-26` Conformance & Agent Guardrail Harness (`examples/mcp-conformance-harness/`)** | [`#602`](https://github.com/DOS/Luat/issues/602) (PR `#610`) | **Shipped:** Zero-dependency Node.js 20+ ESM CLI & library verifying 1:1 22-tool parity (17 Free + 5 Paid) across JSON & SSE transports, built-in fault-injecting loopback mock server, `EvidencePack`/VBHN/`#545`/TTHC checks, fail-closed `subscribe_changes` SSRF & `tenant_org_id` guards, JSON/Markdown/JUnit XML reports, and offline tests wired into CI. |
| **Enterprise Starters Security & Concurrency Hardening (`jira-linear-legal-sync`, `erp-sap-netsuite-adapter`, `zalo-miniapp-compliance`)** | [`#603`](https://github.com/DOS/Luat/issues/603) (PR `#608`) | **Shipped:** Serialized external-key upserts, `reconcileIssues` & deadline clearing in `jira-linear-legal-sync`; fail-closed handler default, replay eviction, `fdi_compliance_enriched` & body size cap in `erp-sap-netsuite-adapter`; unconditional Law `48/2024/QH15` `5,000,000 VND` cashless gate in `zalo-miniapp-compliance`. |
| **Helm/Terraform `NetworkPolicy` Hardening & Disjoint DOS Claw Draft Namespace (`examples/mcp-proxy-helm-terraform/`, `scripts/announce-dosclaw-release.mjs`)** | [`#604`](https://github.com/DOS/Luat/issues/604) (PR `#607`) | **Shipped:** Empty-`except` CIDR guard, Ingress rule & controller label selectors in Helm `NetworkPolicy`, non-secret Terraform `sensitive` cleanup, and disjoint `dos-luat-release-draft-<tag>` draft idempotency namespace. |
| **Docs Portal Interactive Legal AI Citation Faithfulness & Hallucination Checker (`#citation-eval-playground`) & Portal Polish (`site/`)** | [`#605`](https://github.com/DOS/Luat/issues/605) (PR `#611`) | **Shipped:** Embedded 100% client-side, zero-network `#citation-eval-playground` (4 presets, 4-pillar 0–100 scoring, `#545`/VBHN/TTHC/EN-VI disclaimers, copyable CLI/Eval/MCP/REST snippets), hardened `#webhook-simulator` (malformed JSON `400`, Go/Node/Python verifiers), and synced `#hs-fta-calculator` custom HS Apply rates. |
| **Wave `v0.47.0` Starter CI Wiring, `PUBLISHING.md` Draft Namespace Sync, Bilingual GitBook/Portal Sync & Atomic `0.47.0` Prep** | [`#606`](https://github.com/DOS/Luat/issues/606) | **Shipped:** Wired `eval-langfuse-phoenix` & `mcp-conformance-harness` test suites into `.github/workflows/ci.yml`, updated `docs/{,en/,vi/}PUBLISHING.md` draft namespace, updated bilingual README/Roadmap/Examples/Ecosystem docs, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.47.0`. |

### `v0.48.0` (2026-12-25) — MISA/Fast/Base.vn E-Invoice Bridge, Outlook & M365 Add-in, n8n/Dify 22-Tool MCP Parity, MCP Conformance P2 Hardening & Docs Portal E-Invoice Risk Playground

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Zero-Dependency MISA AMIS, Fast Accounting & Base.vn E-Invoice & MST Compliance Bridge (`examples/vn-accounting-einvoice-bridge/`)** | [`#613`](https://github.com/DOS/Luat/issues/613) (PR `#621`) | **Shipped:** Zero-dependency Node.js 20+ ESM HTTP/webhook & CLI bridge enforcing fail-closed `HOLD`/`WARN`/`ALLOW` pre-posting gates, Law `48/2024/QH15` `5,000,000 VND` cashless threshold, Decree `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP` timeline, `#545` & DVCQG TTHC (`1.001193`/`1.004602`/`2.002043`) drift verification, HMAC-SHA256 replay/SSRF/redaction guards, and offline tests wired into CI. |
| **Zero-Dependency Microsoft Outlook & M365 Email Legal Compliance Add-in (`examples/outlook-addin/`)** | [`#614`](https://github.com/DOS/Luat/issues/614) (PR `#623`) | **Shipped:** Zero-dependency Outlook/M365 Add-in (`ReadItem` least-privilege `manifest.xml`, zero-`innerHTML` bilingual taskpane UI) + hardened Node.js BFF auditing Canonical ELI/AKN URIs per distinct claim, `#545` superseded decrees, VBHN, TTHC, HS/FTA, and Supplier MST + 5M VND multi-invoice cashless risk with offline tests wired into CI. |
| **n8n & Dify No-Code Templates Upgraded to 22-Tool `MCP 2025-03-26` + REST v1 Parity (`workflows/n8n/mcp-22tools/`, `workflows/dify/`)** | [`#615`](https://github.com/DOS/Luat/issues/615) (PR `#622`) | **Shipped:** Added 22-tool `MCP 2025-03-26` + REST v1 parity templates across n8n & Dify (HS/FTA Customs & C/O, DVCQG TTHC & `#545` drift monitor, E-Invoice/MST pre-posting risk gate, Regulatory Impact/Precedents/Templates, n8n 2.x Header Auth & Dify `ApiToolProvider.id` rebinding docs) with `tests/workflows-n8n-dify-22tools.test.mjs` wired into CI. |
| **22-Tool MCP Conformance Harness Fallback, Recursive Schema Parity & SSE ID Separation (`examples/mcp-conformance-harness/`)** | [`#616`](https://github.com/DOS/Luat/issues/616) (PR `#619`) | **Shipped:** Hardened `examples/mcp-conformance-harness/` with standalone 1:1 canonical schema fallback, recursive JSON Schema validation-keyword parity, and SSE bidirectional `id`-collision response separation. |
| **Docs Portal Interactive E-Invoice & 5M VND Cashless Vendor Risk Playground (`#einvoice-risk-playground`) & Citation Eval Fix (`site/`)** | [`#617`](https://github.com/DOS/Luat/issues/617) (PR `#620`) | **Shipped:** Embedded 100% client-side, zero-network `#einvoice-risk-playground` (4 presets, Vietnam MST check-digit, Decree `123/2020` → `70/2025` → `254/2026`, copyable REST/MCP/CLI/MISA-Base.vn snippets, zero `innerHTML`) and fixed `#citation-eval-playground` URI-form replacement historical-context matching. |
| **Wave `v0.48.0` Ecosystem Sync, Starter CI Wiring, Bilingual GitBook/Portal Sync & Atomic `0.48.0` Prep** | [`#618`](https://github.com/DOS/Luat/issues/618) | **Shipped:** Wired `vn-accounting-einvoice-bridge`, `outlook-addin`, and `workflows-n8n-dify-22tools` test suites into `.github/workflows/ci.yml`, updated bilingual README/Roadmap/Examples/Workflows/Ecosystem/Store docs, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.48.0`. |

### `v0.49.0` (2026-12-25) — 17 MCP Clients, Grafana/Datadog OTel Pack, Make/Flowise 22-Tool MCP Parity, Portal TTHC Drift Explorer & P2 Hardening

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **17 Local MCP Client Connectors & Cross-SDK `dos-law-check init` Parity (`mcp/configs/`, `sdks/typescript`, `sdks/python`)** | [`#625`](https://github.com/DOS/Luat/issues/625) (PR `#633`) | **Shipped:** Expanded local MCP client connectors & TS/Python `dos-law-check init` parity from 13 to **17 clients** (adding **OpenCode**, **Goose**, **Continue.dev**, and **Amazon Q Developer**) with `--list`, `--format`, `--dry-run`, non-destructive JSON merges (TOML/YAML overwrite only with `--force`), placeholder-safe secret redaction, and `tests/mcp-17-clients.test.mjs` wired into CI. |
| **Zero-Dependency Grafana, Datadog & OpenTelemetry GenAI MCP Gateway Observability Pack (`examples/otel-grafana-datadog-dashboards/`)** | [`#626`](https://github.com/DOS/Luat/issues/626) (PR `#634`) | **Shipped:** Added OTel Collector secret-redaction pipeline (`RE2`/OTTL), Grafana dashboard + Prometheus SLO burn-rate alerts, Datadog dashboard + 10 monitors, OTLP/HTTP JSON synthetic emitter & 22-tool validator CLI (`dos-law-obs`) with strict loopback/cluster SSRF/cleartext-auth guards and offline tests wired into CI. |
| **Make.com & Flowise No-Code Templates Upgraded to 22-Tool `MCP 2025-03-26` + REST v1 Parity (`workflows/make/`, `workflows/flowise/`)** | [`#627`](https://github.com/DOS/Luat/issues/627) (PR `#635`) | **Shipped:** Upgraded Make.com with 22-tool Streamable HTTP MCP connector & templates/precedents/version-compare blueprints and Flowise with 22-tool Agentflow V2 & 22-tool Custom Tools bundle, fail-closed gates & provenance checks, and `tests/workflows-make-flowise-22tools.test.mjs` wired into CI. |
| **Wave `v0.48.0` P2 Hardening Sweep (`vn-accounting-einvoice-bridge`, `mcp-conformance-harness`, `dify`/`n8n` 22-Tool Workflows)** | [`#628`](https://github.com/DOS/Luat/issues/628) (PR `#631`) | **Shipped:** Enforced org-scoped Fast Accounting same-day batch totals, added max-depth overflow reporting & `$defs`/`definitions` named schema map normalization to `mcp-conformance-harness`, and hardened Dify & n8n fail-closed missing `triggering_notices`/`confirmed_signals` validation & independent TTHC verification tracking. |
| **Docs Portal Interactive DVCQG TTHC & `#545` Legal Basis Drift Explorer (`#tthc-drift-explorer`, `site/`)** | [`#629`](https://github.com/DOS/Luat/issues/629) (PR `#632`) | **Shipped:** Embedded 100% client-side, zero-network `#tthc-drift-explorer` into `site/` with canonical DVCQG presets (`2.002043` Enterprise `#545`, `1.001193` Birth Registration, `1.004602` International Travel Licensing, Custom audit), `as_of_date` transitions, fail-closed `>25` citations guard, sanitized `dichvucong.gov.vn` deep-links, REST/MCP/CLI/Webhook snippets, and zero `innerHTML`. |
| **Wave `v0.49.0` Ecosystem Sync, Starter CI Wiring, Bilingual GitBook/Portal Sync & Atomic `0.49.0` Prep** | [`#630`](https://github.com/DOS/Luat/issues/630) | **Shipped:** Wired `mcp-17-clients`, `otel-grafana-datadog-dashboards`, and `workflows-make-flowise-22tools` test suites into `.github/workflows/ci.yml`, updated active MCP client counts (`13` → `17`) & bilingual README/Roadmap/Examples/Workflows/Ecosystem/Store docs, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.49.0`. |

### `v0.50.0` (2026-12-25) — Vietnam Customs/C/O Checker, HR & BHXH 41/2024 Compliance, Cloud Drive Legal Folder Auditor, Statutory `.ics` Deadline Calendar & Docs Portal Regulatory Impact Playground

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Zero-Dependency Vietnam Customs, Logistics HS & 21-FTA C/O Batch Checker (`examples/vn-customs-logistics-co-checker/`)** | [`#637`](https://github.com/DOS/Luat/issues/637) (PR `#646`) | **Shipped:** Zero-dependency Node.js 20+ ESM CLI & loopback HTTP batch checker for VNACCS/VCIS CSV and Commercial Invoice JSON feeds covering all 21 tariff regimes (MFN + 16 preferential FTAs), C/O form & origin-country rules, cascading Import Duty -> SCT -> VAT savings math, DVCQG TTHC & citation/VBHN checks, formula-safe CSV/JSON/Markdown reporters, method-bound HMAC-SHA256 guards, and offline tests wired into CI. |
| **Zero-Dependency Vietnam HR, Labor Contract & Social Insurance (`BHXH 41/2024/QH15`) Compliance Starter (`examples/vn-hr-labor-bhxh-compliance/`)** | [`#638`](https://github.com/DOS/Luat/issues/638) (PR `#644`) | **Shipped:** Zero-dependency Node.js 20+ ESM CLI & loopback HTTP compliance checker auditing labor contracts (`.md`/`.txt`) and JSON onboarding batches against Labor Code `45/2019/QH14`, Decree `145/2020/NĐ-CP`, Res `17/2022/UBTVQH15`, BHXH `58/2014/QH13` -> `41/2024/QH15` (`2025-07-01` cohorts), `#545` Decree `01/2021` -> `168/2025` & VBHN separation, Markdown/JSON/SARIF 2.1.0 reporters, and offline tests wired into CI. |
| **Zero-Dependency Google Drive, SharePoint & Local Batch Legal Folder Auditor (`examples/cloud-drive-legal-folder-auditor/`)** | [`#639`](https://github.com/DOS/Luat/issues/639) (PR `#647`) | **Shipped:** Zero-dependency Node.js 20+ ESM batch folder auditor with pure `node:zlib` `.docx` (OOXML table/zip-bomb/XXE guards) + `.md`/`.txt` extractor, Local (`O_NOFOLLOW`), Google Drive API v3 & Microsoft Graph SharePoint/OneDrive adapters, Canonical URI/statutory drift/VBHN/TTHC/HS checks, incremental SHA-256 cache, Markdown/JSON/SARIF 2.1.0/CSV reporters, and offline tests wired into CI. |
| **Zero-Dependency Vietnam Statutory Legal, Tax & BHXH Deadline Calendar (`.ics` RFC 5545) Generator (`examples/vn-statutory-deadline-calendar/`)** | [`#640`](https://github.com/DOS/Luat/issues/640) (PR `#645`) | **Shipped:** Zero-dependency Node.js 20+ ESM CLI, loopback `.ics` subscription HTTP server & DNS-pinned HTTPS webhook alert emitter generating RFC 5545 `CRLF` 75-octet UTF-8 folded `.ics` calendars & JSON/Markdown schedules for 2025–2027 Vietnam VAT/PIT/CIT/audited FS, BHXH Art. 34(4) `41/2024/QH15` & Circular `80/2021/TT-BTC` holiday rollovers, Law `108/2025/QH15` & Decree `254/2026/NĐ-CP` cutovers, and offline tests wired into CI. |
| **Docs Portal Interactive Regulatory Impact Diff Playground (`#regulatory-impact-playground`, `site/`)** | [`#641`](https://github.com/DOS/Luat/issues/641) (PR `#643`) | **Shipped:** Embedded 100% client-side, zero-network `#regulatory-impact-playground` into `site/` simulating `POST /v1/law/compliance/impact` & MCP `assess_regulatory_impact` across 4 canonical Vietnam statutory cutover presets (`enterprise_545`, `vat_cashless_5m`, `social_insurance_bhxh`, `einvoice_decree_254`) with `#11148` `impact_basis`, operative amending acts vs VBHN separation, Before/After obligations diff, REST/MCP/CLI/SDK snippets, and zero `innerHTML`. |
| **Wave `v0.50.0` Ecosystem Sync, Starter CI Wiring, Bilingual GitBook/Portal Sync & Atomic `0.50.0` Prep** | [`#642`](https://github.com/DOS/Luat/issues/642) | **Shipped:** Wired all 4 new Wave `v0.50.0` starter test suites (`vn-customs-logistics-co-checker`, `vn-hr-labor-bhxh-compliance`, `cloud-drive-legal-folder-auditor`, `vn-statutory-deadline-calendar`) into `.github/workflows/ci.yml`, updated bilingual README/Roadmap/Examples/Ecosystem/Store docs, synced `docs/en/**` & `site/**`, and atomically bumped all 18+ anchors & manifests to `0.50.0`. |

### `v0.51.0` (2026-12-25) — Zero-Dependency Ruby 3.2+ SDK (`dos-law` Gem), Ruby on Rails/Rack Enterprise Starter, 16 Agent Skills, Docs Portal Statutory Deadline Explorer & 8-SDK Conformance

| Deliverable | Tracking | Scope & Status |
| --- | --- | --- |
| **Zero-Dependency Ruby 3.2+ SDK (`sdks/ruby/`, `dos-law` gem)** | [`#650`](https://github.com/DOS/Luat/issues/650) (PR `#656`) | **Shipped:** 8th official zero-dependency SDK (`Apache-2.0`, pure Ruby 3.2+ stdlib through Ruby 4.0) covering all 37 OpenAPI REST v1 operations, 22 `MCP 2025-03-26` Streamable HTTP tools (JSON + SSE), Canonical URI/VBHN/`TaxCode`/HMAC-SHA256 helpers, `bin/conformance.rb`, pure-Ruby unit tests, and `tests/ruby-sdk-contract.test.mjs` wired into CI. |
| **Zero-Dependency Ruby on Rails & Rack Enterprise Compliance Starter (`examples/ruby-rails/`)** | [`#651`](https://github.com/DOS/Luat/issues/651) (PR `#657`) | **Shipped:** 6th zero-dependency enterprise backend starter (`RackWebhookMiddleware`, `DosLawWebhookVerifier`, bounded `WebhookReplayCache`, `LegalComplianceGuard`, `DemoServer`, Rails initializer/controller templates) with fail-closed `EXECUTION_GATE_BLOCKED`, VBHN, HS/FTA & TTHC drift guards, Minitest suite, and `tests/ruby-rails.test.mjs` wired into CI. |
| **Wave `v0.50.0` Starters P2 Hardening Sweep** | [`#652`](https://github.com/DOS/Luat/issues/652) (PR `#658`) | **Shipped:** Hardened `vn-hr-labor-bhxh-compliance`, `vn-statutory-deadline-calendar`, `cloud-drive-legal-folder-auditor`, and `vn-customs-logistics-co-checker` across date/threshold edge cases, security boundaries, and deterministic reporting. |
| **16 Vietnam Enterprise Agent Skills (`skills/`) & Docs Portal Statutory Deadline Explorer (`#statutory-deadline-explorer`)** | [`#653`](https://github.com/DOS/Luat/issues/653) (PR `#655`) | **Shipped:** Expanded `skills/` from 12 to **16 Agent Skills** (`vn-customs-co-audit`, `vn-hr-bhxh-41-2024`, `vn-statutory-calendar`, `vn-cloud-drive-legal-audit`; 16/16 strict `YAML.safe_load` valid, verified by `tests/skills-16-parity.test.mjs`), added client-side `#statutory-deadline-explorer` (2025–2027 schedules & live RFC 5545 `.ics` generator), and shipped P2 EN i18n/a11y/custom-URI polish on `#regulatory-impact-playground`. |
| **8-SDK Cross-Conformance, Ruby CI/RubyGems OIDC Wiring, Bilingual GitBook/Portal Sync & Atomic `0.51.0` Prep** | [`#654`](https://github.com/DOS/Luat/issues/654) | **Shipped:** Wired `sdks/ruby/bin/conformance.rb` into `scripts/run-conformance.mjs` (**8-SDK parity**), updated `scripts/validate-package-manifests.mjs` & `tests/multi-registry-publishing.test.mjs` (8 SDKs / 9 channels), added `ruby-sdk` CI job, `dos-law.gem` release artifact & opt-in `publish-rubygems` OIDC job in `release.yml`, synced bilingual docs & `site/**`, and atomically bumped active version anchors to `0.51.0`. |

---

## Upcoming Upstream-Gated Milestones

These ecosystem expansions depend on upstream `DOS/DOS.AI` core/gateway releases or owner-approved publication gates before OpenAPI/SDK/docs integration lands in `DOS/Luat`:

| Milestone | Tracking | Upstream Gate | Planned Open Ecosystem Scope |
| --- | --- | --- | --- |
| **Enhanced Legal Watch Alerts** | Upstream `DOS/DOS.AI` | Legal Watch pipeline & granular change-diff webhook rollout | Extended `WebhookEvent` schema variants, clause-level diff alert templates, and channel starters for proactive regulatory monitoring. |
| **Legal Risk Lookup** | Upstream `DOS/DOS.AI` | Compliance risk engine & API contract publication | Public schema, OpenAPI/MCP documentation, and SDK methods for structured statutory risk & penalty lookup anchored to Gold `version_id`s. |
| **Vietnamese Legal AI Benchmark Scoreboard** | [`#5`](https://github.com/DOS/Luat/issues/5) | `DOS/DOS.AI#9835` (`packages/luat-eval`) Wave 1 Stream 4 Beta corpus runs | Publish sanitized `v0.1.0` 8-axis benchmark JSON & Markdown reports under `benchmarks/scoreboards/reports/` and update `benchmarks/README.md` via `scripts/render-scoreboard.mjs`. |

---

## Contributing

Contributions to thin SDKs, client connectors, documentation, Agent Skills, workflow templates, and tests are welcome — please review [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`SECURITY.md`](./SECURITY.md) before opening a pull request.
