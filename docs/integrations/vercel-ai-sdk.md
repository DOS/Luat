# Vercel AI SDK Integration (`@dos.ai/law` + MCP)

Integrate **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) with the Vercel AI SDK (`ai`) in TypeScript using either typed `@dos.ai/law` tool wrappers or Streamable HTTP MCP.

## Pattern A: Zero-Dependency `@dos.ai/law` Tool Map (Recommended — 3 Lines)

`@dos.ai/law` ships `createLawToolMap(client, options)` synced 1:1 with the 11 canonical `api.dos.ai` legal tools (pass `{ includePaid: false }` for the 9 Free-tier read-only tools):

```ts
import { generateText, jsonSchema, stepCountIs, tool } from "ai";
import { DosLawClient, createLawToolMap } from "@dos.ai/law";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const rawTools = createLawToolMap(law, { includePaid: false });

const lawTools = Object.fromEntries(
  Object.entries(rawTools).map(([name, def]) => [
    name,
    tool({
      description: def.description,
      inputSchema: jsonSchema(def.inputSchema),
      execute: def.execute,
    }),
  ])
);

const result = await generateText({
  model: "google/gemini-2.5-pro", // or your configured AI SDK provider/gateway model
  stopWhen: stepCountIs(6),
  system:
    "Always ground Vietnamese legal answers using search_laws, check_effectiveness, and verify_citation. Cite exact doc_number, node_uri, version_id, and official_url. If confidence is insufficient_evidence, abstain clearly.",
  prompt:
    "Ngày 31/12/2025, hóa đơn điện tử khởi tạo từ máy tính tiền áp dụng theo quy định nào?",
  tools: lawTools,
});

console.log(result.text);
```

## Pattern B: Streamable HTTP MCP Client

If you prefer auto-discovering all 11 tools without writing Zod wrappers manually, connect `@ai-sdk/mcp` (or `@dos.ai/law`'s `DosLawMcpClient`) directly to `https://api.dos.ai/mcp/law` with headers:

```ts
{
  Authorization: `Bearer ${process.env.DOS_API_KEY}`,
  "MCP-Protocol-Version": "2025-03-26",
}
```

See [`./citation-prompt-patterns.md`](./citation-prompt-patterns.md) for production Vietnamese & English system prompts.
