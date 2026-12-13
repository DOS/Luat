# Changelog

All notable changes to the **DOS Legal Open Ecosystem** (`DOS/Luat`, `@dos.ai/law`, `dos-law`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-13

### Added
- Added `browseCatalog()` (`GET /v1/laws/catalog` with domain, `doc_type`, `as_of`, `status`, `issuer`, `year`, `sort`, `page`, and `limit` filters, facets, and pagination) and enriched optional `EvidenceItem` metadata/highlight types (`ExcerptHighlight`, `title`, `doc_type`, `doc_type_label`, `issuer`, `issued_date`, `effective_date`, `domains`, `breadcrumb`, `highlights`) to `@dos.ai/law` (`sdks/typescript`) (#53, #55).
- Added sync and async `browse_catalog()` (`DosLawClient.browse_catalog()`, `AsyncDosLawClient.browse_catalog()`) plus `BrowseCatalogInput`, `BrowseCatalogItem`, `BrowseCatalogOutput`, `BrowseCatalogSort`, `CatalogDocTypeInput`, `CatalogFacetBucket`, `CatalogFacets`, `CatalogPagination`, and enriched `EvidenceItem` / `ExcerptHighlight` types to Python `dos-law` (`sdks/python`) (#54, #56).
- Synchronized `GET /v1/laws/catalog` and enriched `EvidenceItem` schema/docs across `specs/evidence-pack.schema.json`, `specs/evidence-pack.md`, `docs/openapi-v1.yaml` (19 REST operations across 17 paths), ChatGPT Custom GPT Action `connectors/chatgpt/openapi-custom-gpt.json` (10 read-only operations), the bilingual docs portal (`site/`, `scripts/build-docs-site.mjs`), `scripts/validate-specs.mjs`, and conformance fixtures (`tests/conformance/fixtures/browse-catalog.valid.json`, `tests/conformance/fixtures/evidence-pack.enriched.valid.json`) (#52, #57).
- Added `dos-law-check catalog` and `dos-law-check search` subcommands (`sdks/typescript/src/cli-query.ts`, wired into `cli.ts`) to `@dos.ai/law` CLI with human-readable and `--json` output, HTTPS/loopback URL validation, and strict secret redaction (#58, #61).
- Added zero-dependency Python `dos-law-check` CLI (`python -m dos_law`: `doctor`, `rest-check`, `catalog`, `search`, `verify-webhook`) in `dos-law` (`sdks/python/src/dos_law/cli.py`, `__main__.py`, `pyproject.toml`) with secret redaction and HTTPS/loopback endpoint guards (#59, #63).
- Added client-side interactive Canonical ELI/AKN URI Inspector and Web Crypto HMAC-SHA256 Webhook Signature Tester to the zero-dependency bilingual docs portal (`site/index.html`, `site/styles.css`, `site/app.js`, `scripts/build-docs-site.mjs`) (#60, #62).
- Synchronized upstream `DOS/DOS.AI#10217`: added `AI_DISABLED` as the 13th canonical `LawErrorCode` and optional `locale` (`vi` | `en`) query/input parameter on `GET /v1/laws/as-of` / `get_law_as_of` across `specs/evidence-pack.schema.json`, `specs/evidence-pack.md`, `docs/openapi-v1.yaml`, `docs/authentication.md`, `docs/mcp-tools.md`, `mcp/tools.json`, `mcp/README.md`, `connectors/chatgpt/openapi-custom-gpt.json`, the bilingual docs portal (`site/`, `scripts/build-docs-site.mjs`), `scripts/validate-specs.mjs`, and `scripts/run-conformance.mjs` (#70, #74).
- Added `AI_DISABLED` error code (`LawErrorCode`) and optional `LegalLocale` (`vi` | `en`) `locale` parameter forwarding on `getLawAsOf` / `get_law_as_of` across `@dos.ai/law` (`sdks/typescript`, TypeScript 7) and `dos-law` (`sdks/python`: `DosLawClient`, `AsyncDosLawClient`, `DosLawMcpClient`, `AsyncDosLawMcpClient`, and agent tool adapters) (#71, #73).
- Added runnable zero-extra-dependency AI framework integration templates (`examples/typescript/integration-vercel-ai.ts` for Vercel AI SDK, `examples/python/integration_langchain.py` for LangChain, and `examples/python/integration_openai_agents.py` for OpenAI Agents SDK) with `--offline` loopback verification and live `DOS_API_KEY` support, plus Vietnamese integration guide (`docs/vi/integrations.md`) and cross-links across `docs/integrations/README.md`, `examples/README.md`, `README.md`, and `README.vi.md` (#72, #75).

### Changed
- Renamed public SDK packages to clean brand names without `-sdk` suffix: npm `@dos.ai/law-sdk` -> `@dos.ai/law` (with `bin.dos-law-check` normalized from `./dist/cli.js` to `dist/cli.js` to eliminate `npm pkg fix` publish warnings) and PyPI `dos-law-sdk` (`dos_law_sdk`) -> `dos-law` (`dos_law`, keeping the `dos-law-check` CLI command), across SDKs, MCP default client names, docs, examples, developer portal, conformance checks, and CI/release workflows (#68).
- Aligned npm package scope from `@dos/law-sdk` to `@dos.ai/law-sdk` (owned `dos.ai` npm org) across `sdks/typescript`, MCP `clientName`, docs, examples, developer portal, and CI/release workflows, and removed `registry-url` from `actions/setup-node@v4` with `NODE_AUTH_TOKEN: ""` in `.github/workflows/release.yml` `publish-npm` for keyless npm OIDC Trusted Publishing (#66).
- Hardened `.github/workflows/release.yml` for npm OIDC Trusted Publishing (`actions/setup-node@v4` with `node-version: "24"` and `npm >= 11.5.1` enforcement in `publish-npm`, `repository.url` normalized to `git+https://github.com/DOS/Luat.git` in `sdks/typescript/package.json`) and added `node scripts/render-scoreboard.mjs --check` and `node scripts/build-docs-site.mjs --check` to `verify-and-build` (#64).
- Bumped `@dos.ai/law` and `dos-law` versions (including sync/async MCP client default versions and CLI/docs fallbacks) from `0.3.0` to `0.4.0` (#64).

## [0.3.0] - 2026-12-12

### Added
- Added zero-dependency bilingual Vietnamese/English interactive developer portal (`site/index.html`, `site/styles.css`, `site/app.js`, `scripts/build-docs-site.mjs`) generating `site/dist/` with `--check` validation wired into CI and an opt-in GitHub Pages workflow (`.github/workflows/docs-pages.yml`) (#43, #47).
- Added `dos-law-check mcp-proxy` zero-dependency `stdio`-to-Streamable-HTTP (`MCP 2025-03-26`) bridge in `@dos/law-sdk` (`sdks/typescript/src/mcp-proxy.ts`, wired into `cli.ts`), supporting JSON, `text/event-stream` SSE, HTTP `202` notifications, sticky `Mcp-Session-Id`, HTTPS/loopback URL enforcement, JSON-RPC error resilience, and secret redaction (#41, #44).
- Added `dos-law-check doctor` diagnostic command (`sdks/typescript/src/doctor.ts`) verifying Node.js `>= 20`, `DOS_API_KEY` / `DOS_LEGAL_WEBHOOK_SECRET` hygiene with strict secret redaction, `GET /openapi.json` and authenticated `POST /v1/laws/search`, `MCP 2025-03-26` handshake/ping/tools discovery, and optional `--portal-url` (`--check-portal`) reachability with HTTPS/loopback URL guards (#42, #45).
- Added zero-dependency `async`/`await` support in Python `dos-law-sdk` (`AsyncDosLawClient`, `AsyncDosLawMcpClient`, and `async_execute_law_tool`) with full REST v1 and MCP 2025-03-26 parity, `async with` context managers, non-blocking `asyncio.to_thread` transport delegation, bounded 429/503 retries, `tenant_org_id` stripping, and `IsolatedAsyncioTestCase` test coverage (#40, #46).
- Added runnable zero-provider-SDK agent-loop examples for OpenAI, Anthropic (Claude), and Google Gemini in TypeScript (`examples/typescript/agent-*.ts`, plain `fetch`) and Python (`examples/python/agent_*.py`, stdlib `urllib`), backed by SDK tool adapters with anti-hallucination Vietnamese prompts, clean missing-env handling, and offline loopback conformance tests (#32, #39).

### Changed
- Upgraded `@dos/law-sdk` TypeScript `devDependency` (`sdks/typescript/package.json`) from `^5.7.2` to TypeScript 7 (`^7.0.2`, `7.0.2`), regenerated `sdks/typescript/pnpm-lock.yaml`, and added explicit `"types": ["node"]` to `sdks/typescript/tsconfig.json` and `examples/typescript/tsconfig.json` for TS7 type resolution (#49, #50).

## [0.2.0] - 2026-12-11

### Added
- Synchronized commercial `law.dos.ai` API Gateway routes (`POST /v1/feedback`, `GET/POST /v1/annotations`, `DELETE /v1/annotations/{id}`, `GET /openapi.json`), optional `entity_profile_id` on `POST /v1/compliance/obligations`, and `active` field on `WatchSubscriptionSummary` across `docs/openapi-v1.yaml`, `@dos/law-sdk`, and `dos-law-sdk` (#20, #22).
- Enhanced `DosLawApiError` in both TypeScript and Python SDKs to parse gateway `error.type`, numeric `Retry-After` headers (`retryAfterSeconds` / `retry_after_seconds`), and `X-Request-Id` response header fallback, plus documented commercial tiers (`free`, `usage_based_cloud`, `enterprise`, `private_deployment`) and `402`/`429`/`503` handling in `docs/authentication.md` (#20, #22).
- Added `dos-law-check rest-check` command to `@dos/law-sdk` CLI for verifying `GET /openapi.json` and running an optional authenticated `POST /v1/laws/search` smoke check with structured gateway error diagnostics (#21, #23).
- Added bounded automatic retry with `Retry-After` and exponential backoff on HTTP `429`/`503` for read-only/idempotent REST and MCP operations across both `@dos/law-sdk` and `dos-law-sdk` (never auto-retrying mutating writes or exceeding configured max retry delay) (#24, #28).
- Added zero-dependency AI Agent tool adapters (`getLawToolDefinitions` / `get_law_tool_definitions`, `toOpenAiTools` / `to_openai_tools`, `toAnthropicTools` / `to_anthropic_tools`, `toGeminiTools` / `to_gemini_tools`, `createLawToolExecutor` / `execute_law_tool`, and `createLawToolMap`) across both SDKs with cross-SDK conformance parity against `mcp/tools.json` (#25, #29).
- Added AI client connector templates and guides under `connectors/` and `mcp/configs/` for Claude Code, Gemini CLI, OpenAI Codex CLI, VS Code Copilot, and ChatGPT Custom GPT Actions (`connectors/chatgpt/openapi-custom-gpt.json`, 9 read-only operations), clearly separating hosted web Remote MCP (`https://law.dos.ai/mcp`) from local CLI/IDE templates (#26, #30).
- Added Vietnamese entry documentation (`README.vi.md`, `docs/vi/quickstart.md`, `connectors/README.vi.md`) with full diacritics and top-of-page language switch links across `README.md`, `docs/quickstart.md`, and `connectors/README.md` (#34, #36).
- Added zero-dependency benchmark scoreboard renderer and validator (`scripts/render-scoreboard.mjs`) with `--check` mode wired into CI, explicit scoreboard markers in `benchmarks/README.md`, `benchmarks/scoreboards/reports/` staging directory, and synthetic conformance fixture `tests/conformance/fixtures/benchmark-report.synthetic.json` (#31, #37).
- Added `dos-law-check init <client> [--write <path>] [--force]` to `@dos/law-sdk` CLI with embedded byte-for-byte `mcp/configs/*` templates for all 8 local clients (`claude-desktop`, `claude-code`, `gemini-cli`, `codex-cli`, `vscode`, `cursor`, `antigravity`, `dosclaw`), overwrite protection, and non-destructive JSON server merging (#33, #38).

## [0.1.0] - 2026-12-11

### Added
- Initial public **Closed Core + Open Ecosystem (`Apache-2.0`)** repository layout fronting `https://luat.app` and `https://law.dos.ai` (#1).
- Public specifications (`specs/`): Canonical ELI/AKN URI grammar (15 `doc_type` codes, structural depth ordering), `EvidencePack` + 12-code `LawApiError` JSON Schema, flat discriminated-union `WebhookEvent` schema, selective Legal Ontology overview, and sanitized 8-axis `PublicBenchmarkReport` JSON Schema (`1.0.0`) (#1, #3, #7).
- `MCP 2025-03-26` 11-tool manifest (`mcp/tools.json` with `inputSchema` & `outputSchema`) and ready-to-use client configs for Claude Desktop, Cursor, Antigravity, and OpenClaw/DOSClaw (#1, #7).
- Public OpenAPI 3.1.0 specification (`docs/openapi-v1.yaml`), quickstart, authentication & HMAC-SHA256 webhook verification docs (#1, #7).
- Zero-runtime-dependency TypeScript (`@dos/law-sdk`) and Python (`dos-law-sdk`) SDKs with REST v1, Streamable HTTP MCP client, Canonical URI helpers, and constant-time HMAC-SHA256 webhook signature verification (#1, #7).
- Runnable TypeScript & Python examples (`examples/`) and cross-SDK TS ↔ Python conformance suite (`scripts/run-conformance.mjs`) with golden UTF-8 Vietnamese HMAC vectors (#8, #11).
- Packaging readiness for npm (`@dos/law-sdk`) and PyPI (`dos-law-sdk`), `SECURITY.md`, CI dry-run packaging checks, and tag-gated `.github/workflows/release.yml` (#9, #12).
- Practical AI Agent integration guides (`docs/integrations/`: Claude Desktop, Cursor, Antigravity, DOSClaw, Vercel AI SDK, OpenAI Agents SDK, LangChain/LangGraph, and Vietnamese/English anti-hallucination citation prompts) (#10, #13).
- Exact REST v1 route synchronization with `apps/luat-api` (`GET /v1/laws/article`, `GET /v1/laws/as-of`, `POST /v1/laws/compare`, `POST /v1/laws/related`, `POST /v1/laws/recent-changes`, `POST /v1/wiki/topics`, `GET/DELETE /v1/watch/subscriptions`) and full `MCP 2025-03-26` `notifications/initialized` (HTTP 202) handshake + `ping()` across both TS and Python SDKs (#4, #16).
- Full TypeScript webhook receiver loopback E2E tests (including retry recovery on transient handler failure) and 11-tool Streamable HTTP MCP mock server E2E verification across both SDKs (#14, #17).
- Thin zero-dependency `dos-law-check` developer CLI (`mcp-check`, `uri-check`, `webhook-sign`, `webhook-verify`, `webhook-send`) inside `@dos/law-sdk` (#15, #18).
- CC-PO repository configuration (`docs/product-owner-config.md`) (#2).

[Unreleased]: https://github.com/DOS/Luat/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/DOS/Luat/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/DOS/Luat/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/DOS/Luat/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/DOS/Luat/releases/tag/v0.1.0
