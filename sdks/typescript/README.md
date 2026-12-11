# `@dos/law-sdk` (TypeScript)

Thin, zero-runtime-dependency TypeScript SDK (`Apache-2.0`) for **[law.dos.ai](https://law.dos.ai)**:

- `DosLawClient` — Typed REST API v1 client for all 11 Vietnamese legal intelligence endpoints.
- `DosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client targeting `https://law.dos.ai/mcp`.
- `verifyWebhookSignature` / `assertValidWebhookSignature` — Constant-time HMAC-SHA256 webhook verification with ±5-minute replay protection.
- Canonical ELI/AKN URI parsers & builders (`parseCanonicalUri`, `isValidCanonicalUri`, `buildDocumentUri`, `buildNodeUri`).

## Usage

```ts
import {
  DosLawClient,
  DosLawMcpClient,
  assertValidWebhookSignature,
} from "@dos/law-sdk";

const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const pack = await client.searchLaws({
  query: "hóa đơn điện tử khởi tạo từ máy tính tiền",
  domains: ["tax", "e-invoices"],
  as_of_date: "2026-01-01",
});

const mcp = new DosLawMcpClient({ apiKey: process.env.DOS_API_KEY! });
const eff = await mcp.checkEffectiveness({
  doc_uri_or_node_uri: "vn/nd/2020/123-nd-cp/art-10/cl-2",
  as_of_date: "2025-12-31",
});

// Inside your Legal Watch webhook handler:
const verified = assertValidWebhookSignature({
  secret: process.env.DOS_LEGAL_WEBHOOK_SECRET!,
  rawBody,
  headers: req.headers,
});
```

## AI Agent Tool Adapters & Automatic Retries

- **Bounded automatic retries:** Safe read-only REST and MCP calls automatically retry HTTP `429` (honoring `Retry-After` up to `retryMaxDelayMs`) and `503` (exponential backoff, default `maxRetries: 2`). Mutating writes (`subscribeChanges`, `submitFeedback`, `createAnnotation`) are never auto-retried.
- **Zero-dependency framework adapters:** Export `toOpenAiTools`, `toAnthropicTools`, `toGeminiTools`, `createLawToolExecutor`, and `createLawToolMap` synced 1:1 with the 11 canonical `law.dos.ai` tools:

```ts
import {
  DosLawClient,
  createLawToolExecutor,
  toAnthropicTools,
  toGeminiTools,
  toOpenAiTools,
} from "@dos/law-sdk";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY!, maxRetries: 2 });
const openAiTools = toOpenAiTools({ includePaid: false }); // 9 Free-tier tools
const claudeTools = toAnthropicTools({ readOnlyOnly: true }); // 10 read-only tools
const geminiTools = toGeminiTools({ includePaid: false });
const runTool = createLawToolExecutor(law, { includePaid: false });
```

## Developer CLI (`dos-law-check`)

`@dos/law-sdk` ships a zero-dependency CLI to verify MCP connectivity, inspect Canonical URIs, and test local HMAC-SHA256 webhook receivers (secrets are always read from env vars):

```bash
# Check https://law.dos.ai/openapi.json and optional authenticated REST v1 search
DOS_API_KEY="dos_sk_..." npx dos-law-check rest-check

# Check https://law.dos.ai/mcp handshake, ping, and 11-tool discovery
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-check

# Validate & parse a Canonical Vietnamese Legal URI
npx dos-law-check uri-check vn/nd/2020/123-nd-cp/art-10/cl-2

# Send a signed Legal Watch test webhook to your local receiver
DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx dos-law-check webhook-send --url http://127.0.0.1:8787
```

## Development

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```
