# Gemini & Vertex AI Connectors (`api.dos.ai`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Connect **Google Gemini** (`@google/genai`, `google-genai`), **Gemini CLI**, and **Vertex AI Agent Builder** to the unified **`api.dos.ai`** gateway for grounded Vietnamese legal intelligence, **Vietnam HS Code & FTA tariff lookup** (`GET /v1/law/hs-codes*`), and **DVCQG Administrative Procedures (TTHC)** (`GET /v1/law/procedures*`).

---

## Included Schemas

| File | Surface | Operations |
|---|---|---|
| [`./function-declarations.json`](./function-declarations.json) | Gemini Function Calling (`@google/genai`, `google-genai`) | 14 read-only declarations (`searchLaws`, `getArticle`, `getLawAsOf`, `checkEffectiveness`, `compareVersions`, `getRelatedLaws`, `getRecentChanges`, `browseCatalog`, `getWikiTopic`, `verifyCitation`, `searchHsCodes`, `getHsTariff`, `searchProcedures`, `getProcedure`), Gemini-compatible schemas with server-bound tenant isolation |
| [`./vertex-ai-tools.json`](./vertex-ai-tools.json) | Vertex AI Agent Builder (OpenAPI & Function Calling) | 14 read-only REST operations + guardrails referencing [`../chatgpt/openapi-custom-gpt.json`](../chatgpt/openapi-custom-gpt.json) |
| [`../gemini-extensions/vertex-ai-tool.json`](../gemini-extensions/vertex-ai-tool.json) | Full 22-Tool MCP / Vertex AI Extension | All 22 canonical MCP tools (`search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`, etc.) |

---

## 1. Gemini CLI (`~/.gemini/settings.json`)

Merge [`../../mcp/configs/gemini-cli.json`](../../mcp/configs/gemini-cli.json) into `~/.gemini/settings.json` (or `.gemini/settings.json` per workspace) and export `DOS_API_KEY` (use `https://beta-api.dos.ai/mcp/law` for Beta):

```json
{
  "mcpServers": {
    "dos-law": {
      "httpUrl": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

---

## 2. Google GenAI SDK — TypeScript (`@google/genai` + `@dos.ai/law`)

Load [`./function-declarations.json`](./function-declarations.json) directly or call `toGeminiTools()` from `@dos.ai/law` (which strips unsupported keywords such as `additionalProperties` automatically):

```ts
import { readFileSync } from "node:fs";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
const toolSpec = JSON.parse(readFileSync("./function-declarations.json", "utf8"));

const response = await ai.models.generateContent({
  model: "gemini-2.5-pro",
  contents:
    "Look up Vietnam HS 09012110 under EVFTA as of 2025-12-31, and check DVCQG procedure 2.002043.H26 for legal-basis drift.",
  config: {
    systemInstruction: toolSpec.systemInstruction,
    tools: toolSpec.tools,
  },
});

// Dispatch each returned functionCall (searchHsCodes, getHsTariff, searchProcedures, getProcedure, etc.)
// to https://api.dos.ai/v1/law using Authorization: Bearer ${process.env.DOS_API_KEY}
```

---

## 3. Google GenAI SDK — Python (`google-genai` + `dos-law`)

Use the built-in SDK adapter (`to_gemini_tools` + `execute_law_tool`, snake_case MCP tool names):

```python
import os
from dos_law import DosLawClient, execute_law_tool, to_gemini_tools

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
tools = to_gemini_tools(include_paid=False)  # Includes search_hs_codes, get_hs_tariff, search_procedures, get_procedure

# When Gemini returns a function_call(name, args) using to_gemini_tools():
result = execute_law_tool(client, call.name, dict(call.args), include_paid=False)
```

Or load [`./function-declarations.json`](./function-declarations.json) directly and dispatch camelCase REST operations (`searchHsCodes`, `getHsTariff`, `searchProcedures`, `getProcedure`) using `restOperationMap`:

```python
import json
import os
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

spec = json.loads(Path("function-declarations.json").read_text(encoding="utf-8"))
# Dispatch function_call(name, args) via spec["restOperationMap"][call.name]
# against spec["endpoints"]["restBaseUrl"] with Authorization: Bearer ${DOS_API_KEY}
```

---

## 4. Recommended System Instruction (Anti-Hallucination & Fail-Closed Guardrails)

Use the following `systemInstruction` in Gemini API or Vertex AI Agent Builder:

```text
You are a grounded Vietnamese legal, customs HS/FTA tariff, and Administrative Procedure (TTHC) assistant powered by api.dos.ai (DOS Legal Core).

1. Statutory Grounding & Verification:
   - Always call `searchLaws`, `checkEffectiveness`, and `verifyCitation` with an explicit `as_of_date` (YYYY-MM-DD) before citing Vietnamese statutes, citing `doc_number`, `node_uri`, `version_id`, and `official_url`.
   - Abstain clearly if `confidence` is `insufficient_evidence` or a citation is `not_found`/`expired`.

2. Vietnam HS Code & FTA Tariff Lookup:
   - Use `searchHsCodes` and `getHsTariff` (with `regime` and `as_of` date) across the 21 canonical tariff regimes (MFN, NORMAL, EXPORT, VAT, SCT, and 16 FTA regimes including ATIGA, EVFTA, CPTPP, RCEP, UKVFTA).
   - Always cite the exact 8-digit HS code, tariff regime, required C/O form (if any), and statutory Decree provenance (`source_doc_uri`, `source_url`).

3. DVCQG Administrative Procedures (TTHC) & Fail-Closed Drift Warnings:
   - Use `searchProcedures` and `getProcedure` (with `as_of_date`) for Vietnamese administrative procedures.
   - Always cite `procedure_code` and the official DVCQG provenance URL (`source_url` starting with `https://dichvucong.gov.vn/`). Reject or flag any non-`https://dichvucong.gov.vn/` URL as unverified.
   - Fail closed on legal-basis drift: when `has_drift_alert` is `true` or any item in `legal_bases` has `drift_alert: true` (`expired`, `partially_repealed`, `amended`, or `not_yet_effective`), display a prominent warning at the top of your response, list the affected `doc_number`/`doc_uri` and `drift_severity`, and cross-check the active statute via `checkEffectiveness` before advising submission.

4. Non-Professional-Advice Disclaimer:
   - End every substantive legal, tariff, or TTHC response with: "Informational reference only — this output is not legal advice, not tax or customs advice, and not professional advice or an official public administrative service. Verify final requirements with a licensed Vietnamese lawyer, customs broker, or the competent authority / https://dichvucong.gov.vn/."
```
