# Integrations Overview

> **Language / Ngôn ngữ:** English | [Tiếng Việt](/broken/pages/pDJdgqe5GNuMxn6hYSIu)

Connect any AI agent, IDE assistant, or backend workflow to [**Luat.app API & MCP**](https://luat.app/api-mcp) on the unified **`api.dos.ai`** gateway (**1 base domain `api.dos.ai` + 1 `dos_sk_...` API key across the entire DOS ecosystem**, replacing the retired `law.dos.ai` subdomain) for grounded, point-in-time Vietnamese legal intelligence.

## Choosing MCP vs REST SDK

| Integration Surface                                                      | Best For                                                                                           | Transport & Auth                                                                          |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Streamable HTTP MCP** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`) | IDE assistants, desktop agents, autonomous multi-hop agents with native MCP support                | Streamable HTTP JSON-RPC 2.0 + `Authorization: Bearer dos_sk_...`                         |
| **Thin SDKs** (`@dos.ai/law` TS / `dos-law` Python)                      | Custom tool wrappers, deterministic compliance pipelines, backend services, HMAC webhook receivers | REST v1 (`https://api.dos.ai/v1/law/*`) & MCP client + `Authorization: Bearer dos_sk_...` |

## Agent Safety Split (`knowledge` vs `execution`)

Always configure your agent prompt and tool policy around the two safety modes:

* **Knowledge Agent (Q\&A, Research):** Uses `search_laws` -> `check_effectiveness` -> `verify_citation` across `gold` + flagged `silver` corpus; MUST abstain on `confidence === "insufficient_evidence"`.
* **Execution Agent (Tax Calc, Filing, Contract Actions):** Uses `check_obligations` (`status: "human_approved"` deterministic rules linked to Gold `source_version_ids`) ONLY; MUST **fail closed** and escalate to human review whenever evidence is missing, stale, or Silver-only.

## Guides

| Guide                                                        | Target Stack                                                                                                                                                                                                                              |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`mcp-clients.md`](mcp-clients.md)                           | **13 Local MCP Clients** (**Claude Desktop/Code**, **Gemini CLI**, **Codex CLI**, **VS Code**, **Cursor**, **Windsurf**, **Zed**, **Cline / Roo Code**, **JetBrains AI**, **Cherry Studio**, **Antigravity**, and **OpenClaw / DOSClaw**) |
| [`vercel-ai-sdk.md`](vercel-ai-sdk.md)                       | **Vercel AI SDK** (TypeScript `ai` `tool()` wrappers + Streamable HTTP MCP)                                                                                                                                                               |
| [`openai-agents.md`](openai-agents.md)                       | **OpenAI Agents SDK** (TypeScript & Python `MCPServerStreamableHttp` + function tools)                                                                                                                                                    |
| [`langchain.md`](langchain.md)                               | **LangChain / LangGraph** (Python `dos-law` tools + citation verification guard)                                                                                                                                                          |
| [`crewai.md`](crewai.md)                                     | **CrewAI** (Python `dos-law` `BaseTool` wrappers + 2-role `Knowledge Researcher` / `Citation Verifier` crew)                                                                                                                              |
| [`llamaindex.md`](llamaindex.md)                             | **LlamaIndex** (Python `AsyncDosLawClient` async `FunctionTool`s + concurrent citation verification guard)                                                                                                                                |
| [`google-adk.md`](google-adk.md)                             | **Google ADK** (Python `dos-law` `FunctionTool` / `BaseToolset` + 2-agent `LlmAgent` / `SequentialAgent` + `McpToolset`)                                                                                                                  |
| [`pydantic-ai.md`](pydantic-ai.md)                           | **PydanticAI** (Python `AsyncDosLawClient` `RunContext[DosLawDeps]` + `StructuredLegalAnswer` validator + `MCPServerStreamableHTTP`)                                                                                                      |
| [`claude-agent-sdk.md`](claude-agent-sdk.md)                 | **Claude Agent SDK** (TypeScript `@anthropic-ai/claude-agent-sdk` Streamable HTTP MCP + `toAnthropicTools` + fail-closed `PreToolUse`/`PostToolUse` hooks)                                                                                |
| [`citation-prompt-patterns.md`](citation-prompt-patterns.md) | **Anti-Hallucination Prompt Templates** (Vietnamese + English for Knowledge & Execution Agents)                                                                                                                                           |

## Zero-Dependency Provider Agent Loops (`fetch` / `urllib`)

Copy-paste runnable multi-round tool-calling loops built directly on `@dos.ai/law` and `dos-law` adapters (`toOpenAiTools`/`to_openai_tools`, `toAnthropicTools`/`to_anthropic_tools`, `toGeminiTools`/`to_gemini_tools`, `createLawToolExecutor`/`execute_law_tool`) with zero third-party provider SDKs (see [`../../examples/README.md`](../../../../examples/)):

| Provider                                   | TypeScript (`fetch`)                                                                     | Python (`urllib`)                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **OpenAI** (Chat Completions)              | [`examples/typescript/agent-openai.ts`](../../../../examples/typescript/agent-openai.ts) | [`examples/python/agent_openai.py`](../../../../examples/python/agent_openai.py) |
| **Anthropic** (Claude Messages)            | [`examples/typescript/agent-claude.ts`](../../../../examples/typescript/agent-claude.ts) | [`examples/python/agent_claude.py`](../../../../examples/python/agent_claude.py) |
| **Google Gemini** (`generateContent` REST) | [`examples/typescript/agent-gemini.ts`](../../../../examples/typescript/agent-gemini.ts) | [`examples/python/agent_gemini.py`](../../../../examples/python/agent_gemini.py) |

## Runnable Framework Integration Templates (`--offline` & Live)

Zero-dependency framework bridge templates (each runnable immediately with `--offline` loopback mocks or live `DOS_API_KEY`):

| Framework                          | Template                                                                                                         | SDK Helpers Demonstrated                                                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vercel AI SDK** (TypeScript)     | [`examples/typescript/integration-vercel-ai.ts`](../../../../examples/typescript/integration-vercel-ai.ts)       | `createLawToolMap`, `createLawToolExecutor`, `toOpenAiTools`                                                                                 |
| **LangChain / LangGraph** (Python) | [`examples/python/integration_langchain.py`](../../../../examples/python/integration_langchain.py)               | `get_law_tool_definitions`, `execute_law_tool`, citation verification guard                                                                  |
| **OpenAI Agents SDK** (Python)     | [`examples/python/integration_openai_agents.py`](../../../../examples/python/integration_openai_agents.py)       | `AsyncDosLawClient`, `to_openai_tools`, `async_execute_law_tool`                                                                             |
| **CrewAI** (Python)                | [`examples/python/integration_crewai.py`](../../../../examples/python/integration_crewai.py)                     | `get_law_tool_definitions`, `execute_law_tool`, `CrewAiLawTool`, `verify_citations_guard`                                                    |
| **LlamaIndex** (Python)            | [`examples/python/integration_llamaindex.py`](../../../../examples/python/integration_llamaindex.py)             | `AsyncDosLawClient`, `async_execute_law_tool`, `LlamaIndexLawTool`, `async_verify_citations_guard`                                           |
| **Google ADK** (Python)            | [`examples/python/integration_google_adk.py`](../../../../examples/python/integration_google_adk.py)             | `get_law_tool_definitions`, `execute_law_tool`, `GoogleAdkLawTool`, `GoogleAdkLawToolset`, `verify_citations_guard`                          |
| **PydanticAI** (Python)            | [`examples/python/integration_pydantic_ai.py`](../../../../examples/python/integration_pydantic_ai.py)           | `AsyncDosLawClient`, `async_execute_law_tool`, `PydanticAiLawTool`, `DosLawDeps`, `StructuredLegalAnswer`, `async_verify_citations_guard`    |
| **Claude Agent SDK** (TypeScript)  | [`examples/typescript/integration-claude-agent.ts`](../../../../examples/typescript/integration-claude-agent.ts) | `toAnthropicTools`, `createLawToolExecutor`, `createClaudeSdkQueryOptions`, `createVerifyCitationPostHook`, `assertTurnHasVerifiedCitations` |
