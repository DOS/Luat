# AI Connectors, MCP Directories & Agent Skills

DOS Legal Core is designed to plug directly into every major AI assistant, coding IDE, agent framework, and MCP directory using the unified `https://api.dos.ai/mcp/law` endpoint (`MCP 2025-03-26`, **22 structured tools**).

---

## 1. 12 Vietnamese Legal Agent Skills (`npx skills add DOS/Luat`)

Install all **12 open-source (`Apache-2.0`) Agent Skills** in a single command for Claude Code, Cursor, Antigravity, OpenAI Codex CLI, and OpenClaw / DOSClaw:

```bash
npx skills add DOS/Luat
```

| # | Skill | Primary Workflow |
|---|---|---|
| 1 | **`vn-law-research`** | Bitemporal Vietnamese legal search (central & 64 provinces), point-in-time consolidation, clause diffs, and relation graphs |
| 2 | **`vn-citation-verify`** | Strict anti-hallucination citation verification requiring Canonical URIs, immutable `version_id`s, and `as_of_date` checks |
| 3 | **`vn-compliance-check`** | Fail-closed enterprise compliance obligations (`human_approved` rules), Legal Wiki discovery, and `HMAC-SHA256` Legal Watch webhooks |
| 4 | **`vn-contract-review`** | Contract clause review and dual `as_of_date` statutory verification with strict `insufficient_evidence` guardrails |
| 5 | **`vn-tax-deadline-check`** | Point-in-time VAT, e-invoice, and tax research paired with `human_approved` filing deadlines (`check_obligations`) |
| 6 | **`vn-labor-hr-check`** | Labor Code, BHXH/BHYT/BHTN social insurance, and regional minimum-wage checks enforcing valid `scope`/`province` pairs |
| 7 | **`vn-invoice-vendor-risk-check`** | Point-in-time e-invoice & vendor MST legal risk audits (5M VND cashless threshold from `2025-07-01`, `EXECUTION_GATE_BLOCKED` fail-closed guards) |
| 8 | **`vn-regulatory-impact`** | Deterministic before-vs-after regulatory impact assessment with `impact_basis` checks, strict `VBHN` vs operative act separation, and `human_review_required: true` |
| 9 | **`vn-precedent-research`** | Official Supreme People's Court Precedents (*Án lệ TANDTC*) research enforcing `status`, `https://anle.toaan.gov.vn/` provenance, and statutory `verify_citation` checks |
| 10 | **`vn-legal-templates`** | Official Vietnamese Legal Templates & Forms (*Biểu mẫu pháp lý*) discovery enforcing `effectiveness_status` + `as_of_date`, strict `https://*.gov.vn`/`vbpl.vn`/`quochoi.vn` URL checks, and statutory `verify_citation` checks |
| 11 | **`vn-hs-tariff`** | Vietnam HS nomenclature (2/4/6/8-digit) & 21-regime FTA tariff lookup (`search_hs_codes`, `get_hs_tariff`, `POST /hs-codes/calculate`), C/O form reminders, strict `as_of` date & official Decree provenance verification |
| 12 | **`vn-admin-procedures`** | Vietnam Administrative Procedures (*Thủ tục hành chính — TTHC*, 7,145 DVCQG procedures) lookup (`search_procedures`, `get_procedure`), strict `https://dichvucong.gov.vn/` source verification & deterministic legal-basis drift alerts |

---

## 2. Official MCP Registry, Directories & Platform Connectors

- **Official MCP Registry (`ai.dos/law`):** Manifest in [`server.json`](https://github.com/DOS/Luat/blob/main/server.json) supporting both Remote Streamable HTTP (`https://api.dos.ai/mcp/law`) and stdio bridge (`dos-law-check mcp-proxy`) — see [Official MCP Registry Guide](../mcp-registry.md).
- **MCP Directories:** Ready-to-verify manifests for **Glama** (`glama.json`), **Smithery** (`smithery.yaml`), and **PulseMCP** in [`connectors/directories/`](https://github.com/DOS/Luat/tree/main/connectors/directories).
- **OpenAI Apps SDK, Responses API & ChatGPT:** 22-tool Responses API MCP config, Apps SDK annotation map, and 14-op Custom GPT Actions schema (incl. HS/FTA & DVCQG TTHC) in [`connectors/openai-apps/`](https://github.com/DOS/Luat/tree/main/connectors/openai-apps) and [`connectors/chatgpt/`](https://github.com/DOS/Luat/tree/main/connectors/chatgpt).
- **Gemini Function Calling, CLI Extension & Vertex AI Agent Builder:** Gemini Function Calling declarations (`connectors/gemini/function-declarations.json`) & Vertex AI tools (`connectors/gemini/vertex-ai-tools.json`), plus official `gemini-extension.json` + `GEMINI.md` guardrails and 22-tool Vertex AI tool template in [`connectors/gemini/`](https://github.com/DOS/Luat/tree/main/connectors/gemini) and [`connectors/gemini-extensions/`](https://github.com/DOS/Luat/tree/main/connectors/gemini-extensions).
- **Claude Code Plugin (`dos-law`) & AI Rule Packs (22 MCP Tools):** Self-contained Claude Code plugin (`/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`, plus 4 bilingual slash commands `/dos-law:luat-check`, `/dos-law:luat-hs`, `/dos-law:luat-thutuc`, `/dos-law:luat-contract`) and drop-in 22-tool citation + HS/TTHC/VBHN rules for Cursor (`.mdc`), Windsurf, GitHub Copilot, and `CLAUDE.md`/`AGENTS.md` in [`connectors/claude-code-plugin/`](https://github.com/DOS/Luat/tree/main/connectors/claude-code-plugin) and [`connectors/ai-rules/`](https://github.com/DOS/Luat/tree/main/connectors/ai-rules).
- **Microsoft 365 Copilot Declarative Agent & Power Automate Connector (`examples/power-automate-copilot/`):** Zero-dependency M365 Copilot Declarative Agent (`declarativeAgent.json`, `ai-plugin.json`, `openapi-copilot.json`) and Power Platform Custom Connector (`apiDefinition.swagger.json`, `apiProperties.json`) covering 10 read-only operations schema-matched to canonical `docs/openapi-v1.yaml`, fail-closed citation/TTHC drift gates, and VBHN primary-source separation in [`examples/power-automate-copilot/`](https://github.com/DOS/Luat/tree/main/examples/power-automate-copilot).
- **Hardened Enterprise MCP Gateway (`examples/mcp-proxy-docker/`) & Helm Chart / Terraform Production Blueprint (`examples/mcp-proxy-helm-terraform/`):** Zero-dependency Node.js 22+ Streamable HTTP `MCP 2025-03-26` (22 tools) reverse-proxy gateway (`Dockerfile` `node:22-alpine` non-root UID `10001`, `docker-compose.yml`, Kubernetes `Deployment`/`Service`/`NetworkPolicy`/`Secret`) with W3C `traceparent`, OTLP/HTTP JSON observability, and `/healthz` + `/readyz` probes in [`examples/mcp-proxy-docker/`](https://github.com/DOS/Luat/tree/main/examples/mcp-proxy-docker), paired with a production Kubernetes Helm v2 Chart (`Restricted` PSS, `values.schema.json`, `HPA`, `PDB`, `Ingress`, `ExternalSecret`) and reusable Terraform module in [`examples/mcp-proxy-helm-terraform/`](https://github.com/DOS/Luat/tree/main/examples/mcp-proxy-helm-terraform).
- **DOS Claw / OpenClaw Legal Assistant & Multi-Channel Release Broadcaster Blueprint (`examples/dosclaw-luat-agent-kit/`):** Zero-dependency Node.js 20+ agent blueprint (`SOUL.md`, `AGENTS.md`, `config/dosclaw.json`, `config/mcp-tool-guardrails.json`, Telegram/Zalo/Facebook/Discord templates, CLI & Direct Agent Chat API harness) combining 22-tool `MCP 2025-03-26` fail-closed legal guardrails with multi-channel release announcement rendering (`draft` default / `auto`), scoped idempotency keys, and key-aware deep JSON redaction in [`examples/dosclaw-luat-agent-kit/`](https://github.com/DOS/Luat/tree/main/examples/dosclaw-luat-agent-kit).
- **JetBrains IDEs MCP & External Citation Auditor Kit (`examples/jetbrains-mcp-kit/`):** Zero-dependency Node.js 20+ kit for IntelliJ IDEA, WebStorm, PyCharm, GoLand, Rider, PhpStorm, CLion, and RustRover bundling 22-tool `MCP 2025-03-26` config (`jetbrains/mcp.json`), External Tools XML (`DOS_Law_Tools.xml`), Vietnamese ELI/AKN Live Templates XML (`DOS_Law_Vietnamese_ELI.xml`), and `src/audit-file.mjs` in [`examples/jetbrains-mcp-kit/`](https://github.com/DOS/Luat/tree/main/examples/jetbrains-mcp-kit).
- **22-Tool Streamable HTTP `MCP 2025-03-26` Conformance & Agent Guardrail Harness (`examples/mcp-conformance-harness/`):** Zero-dependency Node.js 20+ CLI & library verifying 1:1 parity with `mcp/tools.json` (**17 Free + 5 Paid**, including standalone 1:1 canonical schema fallback, recursive JSON Schema validation-keyword parity, max-depth overflow reporting & `$defs`/`definitions` named schema map normalization) over JSON and SSE Streamable HTTP transports (with bidirectional SSE `id`-collision separation), `EvidencePack`/VBHN/`#545`/DVCQG TTHC (`1.001193`, `1.004602`) structural guardrails, built-in fault-injecting loopback mock server, fail-closed `subscribe_changes` SSRF & server-bound tenant-isolation checks, and JSON/Markdown/JUnit XML CI reports in [`examples/mcp-conformance-harness/`](https://github.com/DOS/Luat/tree/main/examples/mcp-conformance-harness).
- **Grafana, Datadog & OpenTelemetry GenAI MCP Gateway Observability Pack (`examples/otel-grafana-datadog-dashboards/`):** Zero-dependency OTel Collector secret-redaction pipeline (`RE2`/OTTL), Grafana dashboard + Prometheus SLO burn-rate alerts, Datadog dashboard + 10 monitors, and OTLP/HTTP JSON synthetic emitter & 22-tool validator CLI (`dos-law-obs`) with strict loopback/cluster SSRF & cleartext-auth guards in [`examples/otel-grafana-datadog-dashboards/`](https://github.com/DOS/Luat/tree/main/examples/otel-grafana-datadog-dashboards).
- **Langfuse & Arize Phoenix Vietnamese Legal Citation Eval Adapter (`examples/eval-langfuse-phoenix/`):** Zero-dependency Node.js 20+ deterministic 5-axis faithfulness evaluator (`citation_grounding`, `superseded_decree`, `vbhn_primary_source`, `tthc_drift`, `disclaimer_presence`) exporting traces, scores, and OpenInference OTLP/HTTP JSON spans (`traceparent`) to **Langfuse** and **Arize Phoenix** in [`examples/eval-langfuse-phoenix/`](https://github.com/DOS/Luat/tree/main/examples/eval-langfuse-phoenix).

---

## 3. 17 Local MCP Clients, Agent Framework MCP Packs & 11 AI Agent Frameworks

- **17 Local MCP Clients:** Claude Desktop, Claude Code, Gemini CLI, OpenAI Codex CLI, VS Code Copilot, Cursor, Windsurf, Zed, Cline / Roo Code, JetBrains AI, Cherry Studio, Antigravity, OpenClaw / DOSClaw, **OpenCode**, **Goose**, **Continue.dev**, and **Amazon Q Developer** — see [17 Local MCP Clients](../integrations/mcp-clients.md).
- **22-Tool Agent Framework MCP Configs:** Drop-in Streamable HTTP MCP manifests (`https://api.dos.ai/mcp/law`) for **LangGraph**, **AutoGen v0.4+**, **Haystack 2.x**, and **Vercel AI SDK v6+** in [`connectors/agent-frameworks/`](https://github.com/DOS/Luat/tree/main/connectors/agent-frameworks).
- **11 AI Agent Frameworks:** Vercel AI SDK v6+, LangGraph, Microsoft AutoGen v0.4+, deepset Haystack 2.x, OpenAI Agents SDK, LangChain, CrewAI, LlamaIndex, Google ADK, PydanticAI, and Claude Agent SDK — see [AI Agent & Framework Integrations](../integrations/README.md).
