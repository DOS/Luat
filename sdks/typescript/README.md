# `@dos.ai/law-sdk` (TypeScript)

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
} from "@dos.ai/law-sdk";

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
} from "@dos.ai/law-sdk";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY!, maxRetries: 2 });
const openAiTools = toOpenAiTools({ includePaid: false }); // 9 Free-tier tools
const claudeTools = toAnthropicTools({ readOnlyOnly: true }); // 10 read-only tools
const geminiTools = toGeminiTools({ includePaid: false });
const runTool = createLawToolExecutor(law, { includePaid: false });
```

## Developer CLI (`dos-law-check`)

`@dos.ai/law-sdk` ships a zero-dependency CLI to run all-in-one diagnostics (`doctor`), generate MCP client configs (`init`), verify REST & MCP connectivity, inspect Canonical URIs, and test local HMAC-SHA256 webhook receivers (secrets are always read from env vars or secret prompts and are never printed):

```bash
# Run all-in-one diagnostics (anonymous mode skips key-gated checks; pass --portal-url or --check-portal for portal reachability)
npx dos-law-check doctor
DOS_API_KEY="dos_sk_..." DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx dos-law-check doctor --portal-url https://beta.luat.app

# Print or write/merge a local MCP client config (never embeds a real API key)
# Clients: claude-desktop, claude-code, gemini-cli, codex-cli, vscode, cursor, antigravity, dosclaw
npx dos-law-check init claude-code
npx dos-law-check init gemini-cli --write ~/.gemini/settings.json --force

# Check https://law.dos.ai/openapi.json and optional authenticated REST v1 search
DOS_API_KEY="dos_sk_..." npx dos-law-check rest-check

# Check https://law.dos.ai/mcp handshake, ping, and 11-tool discovery
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-check

# Bridge legacy stdio-only MCP clients to Streamable HTTP (https://law.dos.ai/mcp)
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-proxy [--endpoint https://law.dos.ai/mcp] [--api-key-env DOS_API_KEY]

# Validate & parse a Canonical Vietnamese Legal URI
npx dos-law-check uri-check vn/nd/2020/123-nd-cp/art-10/cl-2

# Send a signed Legal Watch test webhook to your local receiver
DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx dos-law-check webhook-send --url http://127.0.0.1:8787
```

`init <client>` prints to stdout by default; `--write <path>` refuses to overwrite existing files unless `--force` is passed (merging the `dos-law` server entry into existing JSON configs without clobbering other servers, and overwriting `codex-cli` TOML only with `--force`).

For legacy MCP clients that only support local `stdio` transport (without Streamable HTTP), configure the built-in zero-dependency `mcp-proxy` bridge:

```json
{
  "mcpServers": {
    "dos-law": {
      "command": "npx",
      "args": ["-y", "--package", "@dos.ai/law-sdk", "dos-law-check", "mcp-proxy"],
      "env": {
        "DOS_API_KEY": "${DOS_API_KEY}"
      }
    }
  }
}
```

## Development

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```
