# Gemini Connectors (`api.dos.ai`)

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

`toGeminiTools()` emits Google GenAI `functionDeclarations` with unsupported keywords (`additionalProperties`) automatically stripped:

```ts
import { GoogleGenAI } from "@google/genai";
import { DosLawClient, createLawToolExecutor, toGeminiTools } from "@dos.ai/law";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const tools = toGeminiTools({ includePaid: false }); // 9 Free-tier legal tools
const executeTool = createLawToolExecutor(law, { includePaid: false });

const response = await ai.models.generateContent({
  model: "gemini-2.5-pro",
  contents: "Kiểm tra hiệu lực Điều 10 Khoản 2 Nghị định 123/2020/NĐ-CP vào ngày 2025-12-31.",
  config: { tools },
});

// Dispatch any returned functionCall via executeTool(call.name, call.args)
```

---

## 3. Google GenAI SDK — Python (`google-genai` + `dos-law`)

```python
import os
from dos_law import DosLawClient, execute_law_tool, to_gemini_tools

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
tools = to_gemini_tools(include_paid=False)

# When Gemini returns a function_call(name, args):
result = execute_law_tool(client, call.name, dict(call.args), include_paid=False)
```
