# Runnable Examples (`DOS/Luat`)

Self-contained TypeScript (`@dos.ai/law`), Python (`dos-law`), Go (`sdks/go`), PHP (`sdks/php`), C# / .NET (`sdks/dotnet`), Java/Kotlin (`sdks/java`), Rust (`sdks/rust`), Google Sheets Apps Script, Microsoft Excel Office Scripts (`.osts`), and Telegram / Zalo OA / Slack & Lark / Discord / Microsoft Teams Bot examples targeting **[`https://api.dos.ai/v1/law`](https://luat.app/api-mcp)**. See the integration guides in [English](../docs/integrations/README.md) and [Tiếng Việt](../docs/vi/integrations.md), no-code templates in [`workflows/`](../workflows/README.md), and 10 Agent Skills in [`skills/`](../skills/README.md).

> **Security:** Never hardcode real `dos_sk_...` API keys or webhook secrets in source code. Always pass them through environment variables (`DOS_API_KEY`, `DOS_LEGAL_WEBHOOK_SECRET`).

## TypeScript Examples (`examples/typescript/`)

Build `@dos.ai/law` once first:

```bash
cd sdks/typescript && pnpm install && pnpm run build && cd ../..
```

| Example | Description | Run Command (Node 22.7.0+) |
|---|---|---|
| [`search-and-effectiveness.ts`](./typescript/search-and-effectiveness.ts) | REST v1 search, point-in-time effectiveness (`2025-12-31` vs `2026-07-01`), citation verification, and compliance obligations | `DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/search-and-effectiveness.ts` |
| [`business-risk-audit.ts`](./typescript/business-risk-audit.ts) | Entitlements, Business Risk MST lookup (`POST /v1/law/risk/lookup`), and point-in-time e-invoice vendor risk audit (`POST /v1/law/risk/invoice-check`) with fail-closed `temporal_verdict` & `EXECUTION_GATE_BLOCKED` handling | `DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/business-risk-audit.ts` |
| [`regulatory-impact-report.ts`](./typescript/regulatory-impact-report.ts) | Deterministic before-vs-after Regulatory Impact Assessment (`POST /v1/law/compliance/impact`) with `#11148` `impact_basis`, `operative_amending_acts` vs `VBHN` (`isConsolidatedLegalDocRef`) separation, and `--mock` offline loopback mode | `node --experimental-strip-types examples/typescript/regulatory-impact-report.ts --mock` |
| [`mcp-agent-tool-call.ts`](./typescript/mcp-agent-tool-call.ts) | Streamable HTTP `MCP 2025-03-26` `initialize`, `listTools`, and tool calls | `DOS_API_KEY="dos_sk_..." node --experimental-strip-types examples/typescript/mcp-agent-tool-call.ts` |
| [`webhook-receiver.ts`](./typescript/webhook-receiver.ts) | Zero-dep `node:http` Legal Watch webhook receiver with constant-time HMAC-SHA256 verification, ±5-min replay protection, 1 MiB cap, and idempotent `delivery_id` deduplication | `DOS_LEGAL_WEBHOOK_SECRET="whsec_..." node --experimental-strip-types examples/typescript/webhook-receiver.ts` |
| [`agent-openai.ts`](./typescript/agent-openai.ts) | Zero-provider-SDK OpenAI Chat Completions agent loop (`fetch` + `toOpenAiTools` + `createLawToolExecutor`) | `DOS_API_KEY="dos_sk_..." OPENAI_API_KEY="sk-..." node --experimental-strip-types examples/typescript/agent-openai.ts` |
| [`agent-claude.ts`](./typescript/agent-claude.ts) | Zero-provider-SDK Anthropic Messages agent loop (`fetch` + `toAnthropicTools` + `createLawToolExecutor`) | `DOS_API_KEY="dos_sk_..." ANTHROPIC_API_KEY="sk-ant-..." node --experimental-strip-types examples/typescript/agent-claude.ts` |
| [`agent-gemini.ts`](./typescript/agent-gemini.ts) | Zero-provider-SDK Gemini `generateContent` REST agent loop (`fetch` + `toGeminiTools` + `createLawToolExecutor`) | `DOS_API_KEY="dos_sk_..." GEMINI_API_KEY="AIza..." node --experimental-strip-types examples/typescript/agent-gemini.ts` |
| [`integration-vercel-ai.ts`](./typescript/integration-vercel-ai.ts) | Vercel AI SDK v6+ 18-tool starter (`ToolLoopAgent`, `Output.object()`, `stepCountIs(6)`, `toUIMessageStreamResponse()`, `@ai-sdk/mcp` Streamable HTTP, `validateGroundedLegalAnswer`, supports `--offline` loopback demo & live `DOS_API_KEY`) | `node --experimental-strip-types examples/typescript/integration-vercel-ai.ts --offline` |
| [`integration-claude-agent.ts`](./typescript/integration-claude-agent.ts) | Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) Streamable HTTP MCP config + `toAnthropicTools` + fail-closed `PreToolUse`/`PostToolUse` `verify_citation` & `check_obligations` hooks (supports `--offline` & live `DOS_API_KEY`) | `node --experimental-strip-types examples/typescript/integration-claude-agent.ts --offline` |

## Python Examples (`examples/python/`)

| Example | Description | Run Command (Python 3.11+) |
|---|---|---|
| [`search_and_effectiveness.py`](./python/search_and_effectiveness.py) | REST v1 search, point-in-time effectiveness, citation verification, and compliance obligations | `DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/search_and_effectiveness.py` |
| [`regulatory_impact_report.py`](./python/regulatory_impact_report.py) | Deterministic before-vs-after Regulatory Impact Assessment (`POST /v1/law/compliance/impact`) with `#11148` `impact_basis`, `operative_amending_acts` vs `VBHN` (`is_consolidated_legal_doc_ref`) separation, and `--mock` offline loopback mode | `PYTHONPATH=sdks/python/src python3 examples/python/regulatory_impact_report.py --mock` |
| [`mcp_agent_tool_call.py`](./python/mcp_agent_tool_call.py) | Streamable HTTP `MCP 2025-03-26` `initialize`, `list_tools`, and tool calls | `DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/mcp_agent_tool_call.py` |
| [`webhook_receiver.py`](./python/webhook_receiver.py) | Zero-dep Python `http.server` Legal Watch webhook receiver with HMAC-SHA256 verification & idempotency | `DOS_LEGAL_WEBHOOK_SECRET="whsec_..." PYTHONPATH=sdks/python/src python3 examples/python/webhook_receiver.py` |
| [`agent_openai.py`](./python/agent_openai.py) | Stdlib `urllib` OpenAI Chat Completions agent loop (`to_openai_tools` + `execute_law_tool`) | `DOS_API_KEY="dos_sk_..." OPENAI_API_KEY="sk-..." PYTHONPATH=sdks/python/src python3 examples/python/agent_openai.py` |
| [`agent_claude.py`](./python/agent_claude.py) | Stdlib `urllib` Anthropic Messages agent loop (`to_anthropic_tools` + `execute_law_tool`) | `DOS_API_KEY="dos_sk_..." ANTHROPIC_API_KEY="sk-ant-..." PYTHONPATH=sdks/python/src python3 examples/python/agent_claude.py` |
| [`agent_gemini.py`](./python/agent_gemini.py) | Stdlib `urllib` Gemini `generateContent` REST agent loop (`to_gemini_tools` + `execute_law_tool`) | `DOS_API_KEY="dos_sk_..." GEMINI_API_KEY="AIza..." PYTHONPATH=sdks/python/src python3 examples/python/agent_gemini.py` |
| [`integration_langchain.py`](./python/integration_langchain.py) | LangChain `StructuredTool`-compatible bridge + citation guard (`get_law_tool_definitions` + `execute_law_tool`, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_langchain.py --offline` |
| [`integration_langgraph.py`](./python/integration_langgraph.py) | LangGraph 18-tool stateful 4-node Vietnamese Legal Agent (`build_langgraph_law_tools`, `build_langgraph_workflow`, `build_langgraph_mcp_config`, VBHN/risk/citation gates, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_langgraph.py --offline` |
| [`integration_autogen.py`](./python/integration_autogen.py) | Microsoft AutoGen v0.4+ 18-tool 3-role multi-agent team (`AsyncDosLawClient`, `build_autogen_law_toolkit`, `AutoGenLegalTeam`, `build_autogen_mcp_workbench_config`, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_autogen.py --offline` |
| [`integration_haystack.py`](./python/integration_haystack.py) | deepset Haystack 2.x 18-tool Legal GraphRAG pipeline & `MCPToolset` (`build_haystack_law_toolset`, `HaystackLegalPipeline`, `build_haystack_mcp_toolset`, out-of-band approval gate, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_haystack.py --offline` |
| [`integration_openai_agents.py`](./python/integration_openai_agents.py) | OpenAI Agents SDK async `FunctionTool` bridge (`AsyncDosLawClient` + `to_openai_tools` + `async_execute_law_tool`, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_openai_agents.py --offline` |
| [`integration_crewai.py`](./python/integration_crewai.py) | CrewAI `BaseTool` bridge & 2-role research/verification crew (`get_law_tool_definitions` + `execute_law_tool` + `verify_citations_guard`, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_crewai.py --offline` |
| [`integration_llamaindex.py`](./python/integration_llamaindex.py) | LlamaIndex async `FunctionTool` bridge & concurrent citation guard (`AsyncDosLawClient` + `async_execute_law_tool` + `async_verify_citations_guard`, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_llamaindex.py --offline` |
| [`integration_google_adk.py`](./python/integration_google_adk.py) | Google ADK `FunctionTool` / `BaseToolset` bridge & 2-agent `knowledge_researcher` / `citation_verifier` pipeline (`get_law_tool_definitions` + `execute_law_tool` + `verify_citations_guard`, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_google_adk.py --offline` |
| [`integration_pydantic_ai.py`](./python/integration_pydantic_ai.py) | PydanticAI async `RunContext` / `Tool` bridge & `StructuredLegalAnswer` fail-closed validator (`AsyncDosLawClient` + `async_execute_law_tool` + `async_verify_citations_guard`, supports `--offline` & live `DOS_API_KEY`) | `PYTHONPATH=sdks/python/src python3 examples/python/integration_pydantic_ai.py --offline` |

Pass `--offline` (or `DOS_OFFLINE=1`) to `integration-vercel-ai.ts`, `integration-claude-agent.ts`, `integration_langchain.py`, `integration_langgraph.py`, `integration_autogen.py`, `integration_haystack.py`, `integration_openai_agents.py`, `integration_crewai.py`, `integration_llamaindex.py`, `integration_google_adk.py`, and `integration_pydantic_ai.py` to spin up a self-contained local loopback mock server with zero external dependencies or API keys; omit `--offline` and set `DOS_API_KEY="dos_sk_..."` to query `https://api.dos.ai/v1/law` live.

Optional environment overrides for all 6 agent-loop examples: `OPENAI_MODEL` (default `gpt-4.1`), `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`), `GEMINI_MODEL` (default `gemini-2.5-flash`), `DOS_AGENT_PROMPT`, `DOS_MAX_ROUNDS` (default `6`), and `DOS_LAW_BASE_URL` / provider `*_BASE_URL`. Running without required API keys exits cleanly with setup instructions and makes zero network calls.

## Full-Stack Web App Starters (5 Frameworks, Zero Third-Party Runtime Dependencies)

Production-oriented full-stack web starters integrating `@dos.ai/law` (`^0.33.0`) and `dos-law` (`>=0.33.0`) with **100% 6-route server parity** (`/api/law/search`, `/api/law/catalog`, `/api/law/effectiveness`, `/api/law/templates`, `/api/law/risk`, `/api/law/webhooks/legal-watch`), server-only `DOS_API_KEY`, raw-body `HMAC-SHA256` webhook verification + bounded replay cache, `degraded` `Cache-Control: no-store` protection, `VBHN` editorial separation, XSS-safe UI with `Content-Security-Policy` + `X-Content-Type-Options: nosniff`, offline preview servers, and drop-in `adapters/*.example` files — see [`docs/ecosystem/web-starters.md`](../docs/ecosystem/web-starters.md) ([Tiếng Việt](../docs/vi/ecosystem/web-starters.md)):

| Starter | Framework, SDK & Drop-In Adapters | Offline Verification Command |
|---|---|---|
| [`nextjs-app/`](./nextjs-app/README.md) ([Tiếng Việt](./nextjs-app/README.vi.md)) | **Next.js App Router** (`@dos.ai/law` `^0.33.0`): `adapters/app/api/law/[...path]/route.ts.example`, `adapters/app/page.tsx.example`, `adapters/next.config.ts.example` | `npm --prefix examples/nextjs-app test` |
| [`nuxt-app/`](./nuxt-app/README.md) ([Tiếng Việt](./nuxt-app/README.vi.md)) | **Nuxt 3/4 Nitro** (`@dos.ai/law` `^0.33.0`): `adapters/server/api/law/[...path].ts.example`, `adapters/pages/index.vue.example`, `adapters/nuxt.config.ts.example` | `npm --prefix examples/nuxt-app test` |
| [`sveltekit-app/`](./sveltekit-app/README.md) ([Tiếng Việt](./sveltekit-app/README.vi.md)) | **SvelteKit 2** (`@dos.ai/law` `^0.33.0`): `adapters/src/routes/api/law/[...path]/+server.ts.example`, `+page.server.ts.example`, `+page.svelte.example`, `svelte.config.js.example` | `npm --prefix examples/sveltekit-app test` |
| [`fastapi-app/`](./fastapi-app/README.md) ([Tiếng Việt](./fastapi-app/README.vi.md)) | **FastAPI** (`dos-law>=0.33.0`, Python 3.11+ stdlib core): `adapters/main.py.example` | `PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/fastapi-app -v` |
| [`django-app/`](./django-app/README.md) ([Tiếng Việt](./django-app/README.vi.md)) | **Django 5** (`dos-law>=0.33.0`, Python 3.11+ stdlib core): `adapters/views.py.example`, `urls.py.example`, `settings_snippet.py.example`, `templates/law/index.html.example` | `PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/django-app -v` |

## Mobile & Edge Runtime Starters (4 Platforms, Zero Third-Party Runtime Dependencies)

Zero-third-party-runtime-dependency Mobile BFF clients (enforcing strict pre-HTTP `dos_sk_` rejection guards, `https://anle.toaan.gov.vn/` allowlists, VBHN badges, `degraded` / `no-store` cache bypass, and drop-in `adapters/*.example` files) and pure Web Standards Edge BFF + Legal Watch webhook starters (zero `node:*` imports, pure Web Crypto `crypto.subtle` HMAC-SHA256, 6 canonical `/api/law/*` routes + `/health`, `degraded` `Cache-Control: no-store`, CSP + nosniff) — see [`docs/ecosystem/mobile-and-edge.md`](../docs/ecosystem/mobile-and-edge.md) ([Tiếng Việt](../docs/vi/ecosystem/mobile-and-edge.md)):

| Starter | Platform, Runtime & Highlights | Offline Verification Command |
|---|---|---|
| [`react-native-expo/`](./react-native-expo/README.md) ([Tiếng Việt](./react-native-expo/README.vi.md)) | **React Native / Expo** (`@dos.ai/law` `^0.33.0`): `MobileDosLawClient` BFF/Free-tier client, pre-HTTP `dos_sk_` guard, `anle.toaan.gov.vn` allowlist, VBHN badge, LRU+TTL cache bypassing `degraded`/`no-store`, `adapters/{app.json,src/hooks/useDosLawSearch.ts,src/screens/LegalSearchScreen.tsx}.example` | `npm --prefix examples/react-native-expo test` |
| [`flutter-dart/`](./flutter-dart/README.md) ([Tiếng Việt](./flutter-dart/README.vi.md)) | **Flutter / Dart 3** (pure Dart `>=3.3.0 <4.0.0` stdlib, `pubspec.yaml` `0.33.0`, zero external deps): `DosLawMobileClient`, pre-HTTP `dos_sk_` guard, `anle.toaan.gov.vn` allowlist, VBHN badge, LRU+TTL cache bypassing `degraded`/`no-store`, `adapters/lib/{main.dart,screens/legal_search_page.dart}.example` | `dart analyze examples/flutter-dart && dart run examples/flutter-dart/test/law_mobile_client_test.dart` |
| [`cloudflare-workers/`](./cloudflare-workers/README.md) ([Tiếng Việt](./cloudflare-workers/README.vi.md)) | **Cloudflare Workers** (pure Web Standards, `package.json` `0.33.0`, empty `dependencies`, zero `node:*` imports): 6 `/api/law/*` routes + `/health`, Web Crypto `crypto.subtle` HMAC-SHA256 + KV-compatible replay cache, `wrangler.jsonc` Logs + Traces observability | `npm --prefix examples/cloudflare-workers test` |
| [`deno-deploy/`](./deno-deploy/README.md) ([Tiếng Việt](./deno-deploy/README.vi.md)) | **Deno Deploy** (pure Web Standards, `deno.json` `0.33.0`, `"lock": false`, zero `node:*` imports): 6 `/api/law/*` routes + `/health`, Web Crypto `crypto.subtle` HMAC-SHA256 + Deno KV-compatible replay cache, XSS-safe HTML preview UI | `deno check --config examples/deno-deploy/deno.json examples/deno-deploy/src/main.ts examples/deno-deploy/tests/app_test.ts && deno test --config examples/deno-deploy/deno.json --allow-net=127.0.0.1 --no-prompt examples/deno-deploy/tests/app_test.ts` |

## Interactive Walkthroughs, Cloud Sandboxes & Playwright Demos (Zero Third-Party Runtime Dependencies)

One-click **StackBlitz WebContainers** & **CodeSandbox** templates (`@dos.ai/law` `^0.33.0` with offline `--mock` loopback fallback) and a zero-dependency **Playwright** demo server + deterministic walkthrough runner + 4 drop-in E2E/video recording scripts — integrated directly into the [Docs Portal Interactive Walkthroughs](https://dos.github.io/Luat/#interactive-walkthroughs) and documented in [`docs/ecosystem/interactive-walkthroughs.md`](../docs/ecosystem/interactive-walkthroughs.md) ([Tiếng Việt](../docs/vi/ecosystem/interactive-walkthroughs.md)):

| Suite | Templates / Scenarios & Highlights | Offline Verification Command |
|---|---|---|
| [`sandbox-templates/`](./sandbox-templates/README.md) ([Tiếng Việt](./sandbox-templates/README.vi.md)) | **4 Cloud Sandbox Templates (`catalog.json` `0.33.0`):** `legal-search-ts` (`EvidencePack`, `/catalog` `q` `1..160`, `degraded` `no-store`), `webhook-verifier-ts` (`HMAC-SHA256` + bounded TTL replay guard), `mcp-agent-inspector` (`MCP 2025-03-26`, 18 tools, 6 safe read-only calls, blocks `subscribe_changes`), `templates-and-vbhn` (`.docx` + ELI/AKN URI + VBHN guide) | `node --test examples/sandbox-templates/tests/sandboxes.test.mjs` |
| [`playwright-demos/`](./playwright-demos/README.md) ([Tiếng Việt](./playwright-demos/README.vi.md)) | **4 Playwright Demo & Video Recording Scripts (`package.json` `0.33.0`, empty `dependencies`):** loopback `src/demo-server.mjs`, deterministic `src/walkthrough-runner.mjs` (`--markdown`/`--json`), and 4 drop-in `scenarios/01..04-*.spec.mjs.example` Playwright scripts | `node --test examples/playwright-demos/tests/playwright-demos.test.mjs` |

## Enterprise Framework Starters (Zero Third-Party Dependencies)

Production-oriented, fail-closed enterprise backend starters built directly on the zero-dependency native SDKs (`sdks/{java,dotnet,php,go,rust}`). Every starter implements constant-time HMAC-SHA256 Legal Watch webhook verification, bounded `delivery_id` replay protection, 1 MiB payload limits, fail-closed e-invoice vendor risk holds (`EXECUTION_GATE_BLOCKED`), `#11148` `impact_basis` checks (`unmapped_text_change`), and `VBHN` (`isConsolidatedLegalDocRef`) separation with offline unit tests:

| Starter | Stack & Adapter Templates | Offline Verification Command |
|---|---|---|
| [`java-spring-boot/`](./java-spring-boot/README.md) ([Tiếng Việt](./java-spring-boot/README.vi.md)) | Java 17+ / Spring Boot 3 `OncePerRequestFilter` & Kotlin DSL adapters (`ai.dos:dos-law`), `WebhookReplayCache`, `DosLawWebhookVerifier`, `LegalComplianceGuard` | `TMP_OUT="$(mktemp -d)" && find sdks/java/src/main/java examples/java-spring-boot/src/main/java examples/java-spring-boot/src/test/java -name '*.java' -print0 \| xargs -0 javac --release 17 -Xlint:all -Werror -d "$TMP_OUT" && java -cp "$TMP_OUT" ai.dos.law.examples.springboot.SpringStarterTestRunner` |
| [`dotnet-aspnet-core/`](./dotnet-aspnet-core/README.md) ([Tiếng Việt](./dotnet-aspnet-core/README.vi.md)) | .NET 8+ / ASP.NET Core Minimal API middleware & compliance guard (`Dos.Law`), `WebhookReplayCache`, `DosLawWebhookGuard`, `LegalComplianceGuard` | `dotnet build examples/dotnet-aspnet-core/Dos.Law.AspNetCore.sln --warnaserror && dotnet run --project examples/dotnet-aspnet-core/tests/Dos.Law.AspNetCore.Tests` |
| [`php-laravel/`](./php-laravel/README.md) ([Tiếng Việt](./php-laravel/README.vi.md)) | PHP 8.2+ / Laravel 11 middleware & Symfony `EventSubscriber` adapters (`dos-ai/law`), `DeliveryIdStore`, `DosLawWebhookMiddleware`, `LegalComplianceGuard` | `php examples/php-laravel/tests/run.php` |
| [`go-gin/`](./go-gin/README.md) ([Tiếng Việt](./go-gin/README.vi.md)) | Go 1.22+ / `net/http` + Gin & Fiber adapter templates (`github.com/DOS/Luat/sdks/go`), `ReplayCache`, webhook middleware & compliance guard | `(cd examples/go-gin && go vet ./... && go test -race -v ./...)` |
| [`rust-axum/`](./rust-axum/README.md) ([Tiếng Việt](./rust-axum/README.vi.md)) | Rust 1.75+ / Axum router adapter template (`dos-law`, `#![forbid(unsafe_code)]`), `ReplayCache`, `WebhookGuard`, `LegalComplianceService` | `(cd examples/rust-axum && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --offline)` |

## IDE, Desktop & Production Observability Starters (Zero Third-Party Dependencies)

Drop-in IDE/Desktop extensions and OpenTelemetry (OTLP/HTTP JSON + W3C `traceparent`) observability starters built with zero third-party runtime dependencies, strict HTTPS/loopback SSRF & redirect guards, and secret/PII redaction — see [`docs/observability.md`](../docs/observability.md) ([Tiếng Việt](../docs/vi/observability.md)) for canonical `dos.law.*` semantic conventions, SLOs, and PromQL alerts:

| Starter | Capabilities & Security Guards | Offline Verification Command |
|---|---|---|
| [`vscode-extension/`](./vscode-extension/README.md) ([Tiếng Việt](./vscode-extension/README.vi.md)) | VS Code / Cursor / Windsurf ESM starter: 4 commands (`searchLaws`, `searchPrecedents`, `verifySelection`, `checkEffectiveness`), Canonical URI hover & diagnostics, `SecretStorage` key handling, VBHN separation & `anle.toaan.gov.vn` check | `node --test examples/vscode-extension/test/extension.test.mjs` |
| [`raycast-extension/`](./raycast-extension/README.md) ([Tiếng Việt](./raycast-extension/README.vi.md)) | Raycast macOS/Windows desktop starter: 4 commands (`search-laws`, `search-precedents`, `check-vendor-risk`, `verify-citation`), MST/CCCD validation, fail-closed `HOLD`/`REFUSE` gates & `anle.toaan.gov.vn` verification | `node --test examples/raycast-extension/test/raycast.test.mjs` |
| [`browser-extension/`](./browser-extension/README.md) ([Tiếng Việt](./browser-extension/README.vi.md)) | Chrome & Edge Manifest V3 Browser Extension starter (`Luat.app`): stateless MV3 service worker, 5 selection context menus, bilingual VI/EN Side Panel & Options UI (zero inline scripts / zero `<all_urls>`), 9 REST v1 routes, VBHN separation, `.gov.vn`/`anle.toaan.gov.vn` URL guards, fail-closed `HOLD`/`REFUSE` MST/invoice risk banners, and `CHROMEWEBSTORE.md` publishing kit | `node --test examples/browser-extension/test/*.test.mjs && node --test tests/browser-extension.test.mjs` |
| [`observability-otel-ts/`](./observability-otel-ts/README.md) ([Tiếng Việt](./observability-otel-ts/README.vi.md)) | TypeScript / Node.js zero-dep OTLP/HTTP JSON (`/v1/traces`, `/v1/metrics`) + W3C `traceparent` wrapper for `@dos.ai/law`, p50/p95 & `insufficient_evidence`/`risk_hold` aggregator, `@opentelemetry/api` adapter template | `node --test examples/observability-otel-ts/test/otel-ts.test.mjs` |
| [`observability-otel-python/`](./observability-otel-python/README.md) ([Tiếng Việt](./observability-otel-python/README.vi.md)) | Python 3.11+ stdlib OTLP/HTTP JSON + W3C `traceparent` wrapper & `dos-law` transport adapter, thread-safe metrics, strict secret/PII redaction & `opentelemetry-sdk` adapter template | `python3 -B -W error -m unittest discover -s examples/observability-otel-python -v` |
| [`observability-otel-go/`](./observability-otel-go/README.md) ([Tiếng Việt](./observability-otel-go/README.vi.md)) | Go 1.22+ `http.RoundTripper` + OTLP/HTTP JSON exporter for `github.com/DOS/Luat/sdks/go`, 29-op REST & 16-tool MCP classification, webhook correlation & OTel Collector config | `(cd examples/observability-otel-go && test -z "$(gofmt -l .)" && go vet ./... && go test -race -v ./...)` |

## Vietnam ERP Adapters (Zero Third-Party Dependencies)

Fail-closed Vietnam accounting & ERP pre-posting gates and HMAC-SHA256 Legal Watch webhook bridges built with zero third-party runtime dependencies, strict HTTPS/loopback SSRF & redirect blocking, secret redaction, fail-closed `HOLD` (`block_posting`), and verified `https://anle.toaan.gov.vn/` precedent enrichment:

| Starter | ERP Stack & Capabilities | Offline Verification Command |
|---|---|---|
| [`erp-misa-bravo-adapter/`](./erp-misa-bravo-adapter/README.md) ([Tiếng Việt](./erp-misa-bravo-adapter/README.vi.md)) | Node.js 22+ zero-dep webhook & batch adapter for **MISA AMIS / meInvoice** and **Bravo 8R3**: Vietnamese MST/CCCD normalization, `POST /v1/law/risk/invoice-check` pre-posting gate (`ALLOW`/`ALLOW_WITH_DOSSIER`/`HOLD`), `GET /v1/erp/catalog` (`GET /v1/law/catalog` with `q` `1..160`, `degraded` `Cache-Control: no-store` warning & VBHN flags), HMAC-SHA256 Legal Watch verification + bounded `delivery_id` dedup, and `GET /v1/law/case-law` enrichment | `node --test examples/erp-misa-bravo-adapter/test/erp-adapter.test.mjs` |
| [`erp-odoo-vn/`](./erp-odoo-vn/README.md) ([Tiếng Việt](./erp-odoo-vn/README.vi.md)) | Python 3.11+ stdlib bridge + **Odoo 17/18 Vietnam Localization (`l10n_vn`)** `account.move` addon templates: `res.partner` MST screening, fail-closed `action_post()` pre-posting bill gate, `browse_catalog()` (`GET /v1/law/catalog` with `q` `1..160`, `degraded` `no-store` Chatter banner & VBHN flags), HMAC-SHA256 Legal Watch Chatter alerts with VBHN separation & `anle.toaan.gov.vn` filtering | `python3 -B -W error -m unittest discover -s examples/erp-odoo-vn -v` |

## No-Code, Spreadsheets, Bot & Native SDK Starters

| Starter | Description | Quickstart |
|---|---|---|
| [`google-sheets/`](./google-sheets/README.md) ([Tiếng Việt](./google-sheets/README.vi.md)) | Zero-code Google Sheets Apps Script custom formulas (`=LUAT_TRA_CUU`, `=LUAT_HIEU_LUC`, `=LUAT_XAC_MINH`, `=DOS_LAW_TEMPLATES`, `=DOS_LAW_CONTRACT_DOCX`) in [`Code.gs`](./google-sheets/Code.gs) with 10-minute `CacheService` caching, strict `.gov.vn` URL sanitization & pinned `.docx` links | Paste `Code.gs` into **Extensions → Apps Script** & set `DOS_API_KEY` in Script Properties |
| [`excel-office-scripts/`](./excel-office-scripts/README.md) ([Tiếng Việt](./excel-office-scripts/README.vi.md)) | Microsoft Excel on the web / M365 Desktop TypeScript Office Script (`dos-law-excel.osts` + `dos-law-excel-core.mjs`) & Power Automate HTTP flow for batch effectiveness, citation audits, official forms (`tra_cuu_bieu_mau`) & curated `.docx` contracts (`hop_dong_mau`) | `node --test examples/excel-office-scripts/templates.test.mjs` (or paste `dos-law-excel.osts` in **Automate → New Script**) |
| [`telegram-law-bot/`](./telegram-law-bot/README.md) ([Tiếng Việt](./telegram-law-bot/README.vi.md)) | Zero-dep Node 22+ Telegram Vietnamese Legal Assistant bot (`/tra`, `/danhmuc`, `/hieuluc`, `/xacminh`, `/anle`, `/mst`, `/hoadon`, `/bieumau`, `/hopdong` with catalog `q` `1..160` + `degraded` `no-store` banner, fail-closed `HOLD`, `anle.toaan.gov.vn` & `.gov.vn`/`.docx` guards) with Polling & constant-time HTTPS Webhook modes + offline unit tests | `node --experimental-strip-types --test examples/telegram-law-bot/test/*.test.ts` (or `npm install && npm test` standalone) |
| [`zalo-oa-law-bot/`](./zalo-oa-law-bot/README.md) ([Tiếng Việt](./zalo-oa-law-bot/README.vi.md)) | Zero-dep Node 22+ Zalo OA Vietnamese Legal Assistant bot (`/tra`, `/danhmuc`, `/hieuluc`, `/xacminh`, `/anle`, `/mst`, `/hoadon`, `/bieumau`, `/hopdong` with catalog `q` `1..160` + `degraded` `no-store` banner, `X-ZEvent-Signature`) & HMAC-SHA256 Legal Watch fan-out alerts + offline unit tests | `npm --prefix examples/zalo-oa-law-bot test` |
| [`slack-lark-law-bot/`](./slack-lark-law-bot/README.md) ([Tiếng Việt](./slack-lark-law-bot/README.vi.md)) | Zero-dep Node 22+ unified Slack (`/luat tra\|danhmuc\|hieuluc\|xacminh\|anle\|mst\|hoadon\|bieumau\|hopdong` with catalog `q` `1..160` + `degraded` `no-store` banner) & Lark/Feishu Vietnamese Legal Bot + Slack Block Kit / Lark Interactive Card Legal Watch alerts + offline unit tests | `npm --prefix examples/slack-lark-law-bot test` |
| [`discord-law-bot/`](./discord-law-bot/README.md) ([Tiếng Việt](./discord-law-bot/README.vi.md)) | Zero-dep Node 22+ Discord HTTP Interactions bot (`/luat tra\|danhmuc\|hieuluc\|xacminh\|bieumau\|hopdong\|help` with catalog `q` `1..160` + `degraded` `no-store` callout, Ed25519 `crypto.verify`) & HMAC-SHA256 Legal Watch Embed alerts + offline unit tests | `npm --prefix examples/discord-law-bot test` |
| [`teams-law-bot/`](./teams-law-bot/README.md) ([Tiếng Việt](./teams-law-bot/README.vi.md)) | Zero-dep Node 22+ Microsoft Teams Outgoing Webhook bot (`/tra`, `/danhmuc`, `/hieuluc`, `/xacminh`, `/bieumau`, `/hopdong`, `/help` with catalog `q` `1..160` + `degraded` `no-store` Adaptive Card v1.4 callout) & HMAC-SHA256 Legal Watch alerts + offline unit tests | `npm --prefix examples/teams-law-bot test` |
| [`workflows/`](../workflows/README.md) ([Tiếng Việt](../workflows/README.vi.md)) | Importable **n8n** blueprints, **Dify** OpenAPI + Chatflow DSL, **Make.com** scenario blueprints (`workflows/make/`), and **Flowise** Agentflow V2 + Custom Tools (`workflows/flowise/`) | Import JSON/YAML blueprints directly into n8n, Dify, Make.com, or Flowise |
| [`sdks/go/`](../sdks/go/README.md) | Zero-dependency Go 1.22+ REST v1, MCP `2025-03-26`, Canonical URI & HMAC-SHA256 SDK (`doslaw`) | `cd sdks/go && go test -race -v ./...` |
| [`sdks/php/`](../sdks/php/README.md) ([Tiếng Việt](../sdks/php/README.vi.md)) | Zero-dependency PHP 8.2+ REST v1, MCP `2025-03-26`, Canonical URI & HMAC-SHA256 SDK (`dos-ai/law`) | `php sdks/php/tests/run.php` |
| [`sdks/dotnet/`](../sdks/dotnet/README.md) ([Tiếng Việt](../sdks/dotnet/README.vi.md)) | Zero-dependency C# / .NET 8+ REST v1, MCP `2025-03-26`, Canonical URI & HMAC-SHA256 SDK (`Dos.Law`) | `dotnet run --project sdks/dotnet/tests/Dos.Law.Tests` |

## Offline Conformance & Contract Smoke Verification

Run the **7-SDK** (TypeScript + Python + Go + PHP + .NET + Java/Kotlin + Rust) offline conformance suite and unit test suites (zero real network calls):

```bash
node --experimental-strip-types scripts/run-conformance.mjs
node --test tests/*.test.mjs
PYTHONPATH=sdks/python/src python3 -W error -m unittest discover -s tests -p "test_integrations_*.py" -v
php sdks/php/tests/run.php
dotnet build sdks/dotnet/Dos.Law.sln --warnaserror && dotnet run --project sdks/dotnet/tests/Dos.Law.Tests
(cd sdks/go && go test -race -v ./...)
(cd examples/go-gin && go vet ./... && go test -race -v ./...)
php examples/php-laravel/tests/run.php
dotnet build examples/dotnet-aspnet-core/Dos.Law.AspNetCore.sln --warnaserror && dotnet run --project examples/dotnet-aspnet-core/tests/Dos.Law.AspNetCore.Tests
(cd examples/rust-axum && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --offline)
npm --prefix examples/zalo-oa-law-bot test && npm --prefix examples/slack-lark-law-bot test && npm --prefix examples/discord-law-bot test && npm --prefix examples/teams-law-bot test
npm --prefix examples/nextjs-app test && npm --prefix examples/nuxt-app test && npm --prefix examples/sveltekit-app test
PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/fastapi-app -v && PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/django-app -v
node --test examples/excel-office-scripts/templates.test.mjs && node --experimental-strip-types --test tests/bots-and-spreadsheets-templates.test.mjs
node --test examples/vscode-extension/test/extension.test.mjs && node --test examples/raycast-extension/test/raycast.test.mjs && node --test examples/browser-extension/test/*.test.mjs && node --test examples/observability-otel-ts/test/otel-ts.test.mjs
python3 -B -W error -m unittest discover -s examples/observability-otel-python -v
(cd examples/observability-otel-go && test -z "$(gofmt -l .)" && go vet ./... && go test -race -v ./...)
node --test examples/erp-misa-bravo-adapter/test/erp-adapter.test.mjs
python3 -B -W error -m unittest discover -s examples/erp-odoo-vn -v
```
