# OpenAI Agents SDK Integration (TypeScript & Python)

Connect the OpenAI Agents SDK directly to `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`) over **Streamable HTTP (`MCP 2025-03-26`)** or wrap `dos-law` / `@dos.ai/law` as function tools.

## Option 1: Python OpenAI Agents SDK + Streamable HTTP MCP

```python
import asyncio
import os
from agents import Agent, Runner
from agents.mcp import MCPServerStreamableHttp

SYSTEM_PROMPT = """\
You are a Vietnamese legal research assistant (Knowledge Mode).
1. Always call `search_laws` with the relevant `as_of_date` (YYYY-MM-DD).
2. Confirm temporal validity with `check_effectiveness` on every key provision.
3. Call `verify_citation` before citing any article in your final answer.
4. Cite exact `doc_number`, `node_uri`, `version_id`, and `official_url`.
5. If `confidence == "insufficient_evidence"`, abstain and do not guess.
"""


async def main() -> None:
    api_key = os.environ["DOS_API_KEY"]
    async with MCPServerStreamableHttp(
        name="dos-law",
        params={
            "url": "https://api.dos.ai/mcp/law",
            "headers": {
                "Authorization": f"Bearer {api_key}",
                "MCP-Protocol-Version": "2025-03-26",
            },
        },
    ) as law_mcp:
        agent = Agent(
            name="Vietnamese Legal Researcher",
            instructions=SYSTEM_PROMPT,
            mcp_servers=[law_mcp],
        )
        result = await Runner.run(
            agent,
            "Kiểm tra hiệu lực của Điều 10 Khoản 2 Nghị định 123/2020/NĐ-CP vào ngày 2025-12-31.",
        )
        print(result.final_output)


if __name__ == "__main__":
    asyncio.run(main())
```

## Option 2: TypeScript OpenAI Agents SDK + `@dos.ai/law` Function Tools

```ts
import { Agent, run, tool } from "@openai/agents";
import { z } from "zod";
import { DosLawClient } from "@dos.ai/law";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });

const checkObligationsTool = tool({
  name: "check_obligations",
  description:
    "Query human_approved deterministic Compliance Rules for statutory filing obligations.",
  parameters: z.object({
    entity_type: z.enum(["sme", "hkd", "llc", "jsc", "fdi", "individual", "other"]),
    tax_method: z.enum(["deduction", "direct", "presumptive"]).optional(),
    period_ym: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  }),
  execute: async ({ entity_type, tax_method, period_ym }) =>
    law.checkObligations({
      entity_profile: { entity_type, ...(tax_method ? { tax_method } : {}) },
      period_ym,
    }),
});

const complianceAgent = new Agent({
  name: "Compliance Execution Assistant",
  instructions:
    "Execution Mode: Rely strictly on human_approved obligations returned by check_obligations. If no approved rule exists, fail closed and escalate to human review.",
  tools: [checkObligationsTool],
});

const out = await run(
  complianceAgent,
  "Liệt kê nghĩa vụ kê khai thuế tháng 2026-01 cho doanh nghiệp SME phương pháp khấu trừ."
);
console.log(out.finalOutput);
```

## Option 3: OpenAI Chat Completions / Responses Function Calling (Zero Extra Dependencies)

Both SDKs ship built-in schema builders (`toOpenAiTools` / `to_openai_tools`) and a safe tool dispatcher (`createLawToolExecutor` / `execute_law_tool`):

```python
import json, os
from dos_law import DosLawClient, execute_law_tool, to_openai_tools

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
tools = to_openai_tools(include_paid=False)  # 9 Free-tier read-only legal tools

# When OpenAI returns a tool_call(name, arguments):
result = execute_law_tool(
    client,
    tool_call.function.name,
    json.loads(tool_call.function.arguments),
    include_paid=False,
)
```
