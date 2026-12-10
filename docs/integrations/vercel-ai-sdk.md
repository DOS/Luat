# Vercel AI SDK Integration (`@dos/law-sdk` + MCP)

Integrate **[law.dos.ai](https://law.dos.ai)** with the Vercel AI SDK (`ai`) in TypeScript using either typed `@dos/law-sdk` tool wrappers or Streamable HTTP MCP.

## Pattern A: Typed `@dos/law-sdk` Tool Wrappers (Recommended for Full Control)

```ts
import { generateText, stepCountIs, tool } from "ai";
import { z } from "zod";
import { DosLawClient } from "@dos/law-sdk";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });

const lawTools = {
  search_laws: tool({
    description:
      "Search Vietnamese normative legal provisions filtered by point-in-time validity (returns EvidencePack).",
    inputSchema: z.object({
      query: z.string().min(1).max(1000),
      domains: z.array(z.string()).max(20).optional(),
      as_of_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      min_tier: z.enum(["bronze", "silver", "gold"]).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    execute: (input) => law.searchLaws(input),
  }),

  check_effectiveness: tool({
    description:
      "Deterministic point-in-time legal effectiveness check for a Canonical URI.",
    inputSchema: z.object({
      doc_uri_or_node_uri: z.string().min(8).max(256),
      as_of_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    execute: (input) => law.checkEffectiveness(input),
  }),

  verify_citation: tool({
    description:
      "Verify that a cited Vietnamese legal document/article exists, was effective on as_of_date, and supports a claim.",
    inputSchema: z.object({
      claim_text: z.string().min(1).max(4000),
      cited_doc_number: z.string().min(1).max(128),
      cited_article: z.string().optional(),
      as_of_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
    execute: (input) => law.verifyCitation(input),
  }),
};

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

If you prefer auto-discovering all 11 tools without writing Zod wrappers manually, connect `@ai-sdk/mcp` (or `@dos/law-sdk`'s `DosLawMcpClient`) directly to `https://law.dos.ai/mcp` with headers:

```ts
{
  Authorization: `Bearer ${process.env.DOS_API_KEY}`,
  "MCP-Protocol-Version": "2025-03-26",
}
```

See [`./citation-prompt-patterns.md`](./citation-prompt-patterns.md) for production Vietnamese & English system prompts.
