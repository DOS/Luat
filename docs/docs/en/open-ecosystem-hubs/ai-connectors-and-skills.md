# AI Connectors & Agent Skills

DOS Legal Core is designed to plug directly into every major AI assistant, coding IDE, agent framework, and MCP directory using the unified `https://api.dos.ai/mcp/law` endpoint (`MCP 2025-03-26`, **18 structured tools**).

***

## 1. 10 Vietnamese Legal Agent Skills (`npx skills add DOS/Luat`)

Install all **10 open-source (`Apache-2.0`) Agent Skills** in a single command for Claude Code, Cursor, Antigravity, OpenAI Codex CLI, and OpenClaw / DOSClaw:

```bash
npx skills add DOS/Luat
```

| # | Skill                              | Primary Workflow                                                                                                                                                         |
| - | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 | **`vn-law-research`**              | Bitemporal Vietnamese legal search (central & 64 provinces), point-in-time consolidation, clause diffs, and relation graphs                                              |
| 2 | **`vn-citation-verify`**           | Strict anti-hallucination citation verification requiring Canonical URIs, immutable `version_id`s, and `as_of_date` checks                                               |
| 3 | **`vn-compliance-check`**          | Fail-closed enterprise compliance obligations (`human_approved` rules), Legal Wiki discovery, and `HMAC-SHA256` Legal Watch webhooks                                     |
| 4 | **`vn-contract-review`**           | Contract clause review and dual `as_of_date` statutory verification with strict `insufficient_evidence` guardrails                                                       |
| 5 | **`vn-tax-deadline-check`**        | Point-in-time VAT, e-invoice, and tax research paired with `human_approved` filing deadlines (`check_obligations`)                                                       |
| 6 | **`vn-labor-hr-check`**            | Labor Code, BHXH/BHYT/BHTN social insurance, and regional minimum-wage checks enforcing valid `scope`/`province` pairs                                                   |
| 7 | **`vn-invoice-vendor-risk-check`** | Point-in-time e-invoice & vendor MST legal risk audits (5M VND cashless threshold from `2025-07-01`, `EXECUTION_GATE_BLOCKED` fail-closed guards)                        |
| 8 | **`vn-regulatory-impact`**         | Deterministic before-vs-after regulatory impact assessment with `impact_basis` checks, strict `VBHN` vs operative act separation, and `human_review_required: true`      |
| 9 | **`vn-precedent-research`**        | Official Supreme People's Court Precedents (_Án lệ TANDTC_) research enforcing `status`, `https://anle.toaan.gov.vn/` provenance, and statutory `verify_citation` checks |
| 10 | **`vn-legal-templates`**          | Official Vietnamese Legal Templates & Forms (_Biểu mẫu pháp lý_) discovery enforcing `effectiveness_status` + `as_of_date`, strict `https://*.gov.vn`/`vbpl.vn`/`quochoi.vn` URL checks, and statutory `verify_citation` checks |

***

## 2. Official MCP Registry, Directories & Platform Connectors

* **Official MCP Registry (`ai.dos/law`):** Manifest in [`server.json`](https://github.com/DOS/Luat/blob/main/server.json) supporting both Remote Streamable HTTP (`https://api.dos.ai/mcp/law`) and stdio bridge (`dos-law-check mcp-proxy`) — see [Official MCP Registry Guide](../mcp-protocol-and-registry/mcp-registry.md).
* **MCP Directories:** Ready-to-verify manifests for **Glama** (`glama.json`), **Smithery** (`smithery.yaml`), and **PulseMCP** in [`connectors/directories/`](../../../../connectors/directories).
* **OpenAI Apps SDK, Responses API & ChatGPT:** 18-tool Responses API MCP config, Apps SDK annotation map, and trimmed 10-op Custom GPT Actions schema in [`connectors/openai-apps/`](../../../../connectors/openai-apps) and [`connectors/chatgpt/`](../../../../connectors/chatgpt).
* **Gemini CLI Extension & Vertex AI Agent Builder:** Official `gemini-extension.json` + `GEMINI.md` guardrails and 18-tool Vertex AI tool template in [`connectors/gemini-extensions/`](../../../../connectors/gemini-extensions).
* **Claude Code Plugin (`dos-law`) & AI Rule Packs:** Self-contained Claude Code plugin (`/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`) and drop-in citation rules for Cursor (`.mdc`), Windsurf, GitHub Copilot, and `CLAUDE.md`/`AGENTS.md` in [`connectors/claude-code-plugin/`](../../../../connectors/claude-code-plugin) and [`connectors/ai-rules/`](../../../../connectors/ai-rules).

***

## 3. 13 Local MCP Clients & 8 AI Agent Frameworks

* **13 Local MCP Clients:** Claude Desktop, Claude Code, Gemini CLI, OpenAI Codex CLI, VS Code Copilot, Cursor, Windsurf, Zed, Cline / Roo Code, JetBrains AI, Cherry Studio, Antigravity, and OpenClaw / DOSClaw — see [13 Local MCP Clients](../ai-agent-and-framework-integrations/mcp-clients.md).
* **8 AI Agent Frameworks:** Vercel AI SDK, OpenAI Agents SDK, LangChain / LangGraph, CrewAI, LlamaIndex, Google ADK, PydanticAI, and Claude Agent SDK — see [AI Agent & Framework Integrations](../ai-agent-and-framework-integrations/integrations.md).
