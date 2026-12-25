# `@dos.ai/law` (TypeScript)

Thin, zero-runtime-dependency TypeScript SDK (`Apache-2.0`) for **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app))**:

- `DosLawClient` — Typed REST API v1 client for Vietnamese legal intelligence, Business Risk & Invoice Check, MST Watchlist, Entitlements, and Legal Watch endpoints (base URL `https://api.dos.ai/v1/law`).
- `DosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client targeting `https://api.dos.ai/mcp/law` (including `checkBusinessRisk` and `checkInvoiceVendorRisk`).
- `verifyWebhookSignature` / `assertValidWebhookSignature` — Constant-time HMAC-SHA256 webhook verification with ±5-minute replay protection (supports legal and `business.risk.detected` / `business.status.changed` events).
- Canonical ELI/AKN URI parsers & builders (`parseCanonicalUri`, `isValidCanonicalUri`, `buildDocumentUri`, `buildNodeUri`) and strict ASCII Vietnamese tax code helpers (`isValidTaxCode`, `classifyTaxCodeKind`).

## Usage

```ts
import {
  DosLawClient,
  DosLawMcpClient,
  assertValidWebhookSignature,
} from "@dos.ai/law";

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

## Business Risk, Invoice Check & MST Watchlist

```ts
import {
  DosLawClient,
  classifyTaxCodeKind,
  isValidTaxCode,
} from "@dos.ai/law";

if (isValidTaxCode("0101234567")) {
  console.log(classifyTaxCodeKind("0101234567")); // "enterprise" | "branch" | "household"
}

const client = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const entitlements = await client.getEntitlements();
const risk = await client.checkBusinessRisk({ tax_code: "0101234567" }); // POST JSON body (never query string)
const invoiceRisk = await client.checkInvoiceVendorRisk({
  tax_code: "0101234567",
  invoice_date: "2025-07-15",
  invoice_amount_vnd: 10_000_000,
});
const watchlist = await client.listMstWatchlist({ limit: 50, offset: 0 });
await client.addMstWatchlist({ items: [{ tax_code: "0101234567", label: "Key Vendor" }] });
```

## Regulatory Impact Assessment

Correlate clause-level legal diffs between `date_a` and `date_b` with `human_approved` compliance obligations (`POST /v1/law/compliance/impact` and MCP `assess_regulatory_impact`):

```ts
const impact = await client.assessRegulatoryImpact({
  node_uri: "vn/nd/2020/123-nd-cp/art-10",
  date_a: "2024-01-01",
  date_b: "2025-07-01",
  entity_profile: { entity_type: "sme", annual_revenue_vnd: 5_000_000_000 },
  domains: ["tax", "e-invoices"],
});
console.log(impact.impact_level, impact.human_review_required); // always true
```

`assess_regulatory_impact` is included by default (position #12) in the AI Agent tool adapters (`toOpenAiTools`, `toAnthropicTools`, `toGeminiTools`, `createLawToolExecutor`, `createLawToolMap`); pass `{ includeRegulatoryImpact: false }` to exclude it.

## AI Agent Tool Adapters & Automatic Retries

- **Bounded automatic retries:** Safe read-only REST and MCP calls automatically retry HTTP `429` (honoring `Retry-After` up to `retryMaxDelayMs`) and `503` (exponential backoff, default `maxRetries: 2`). Mutating writes and non-retryable POSTs (`assessRegulatoryImpact`, `subscribeChanges`, `submitFeedback`, `createAnnotation`, `addMstWatchlist`, `createBusinessRiskCorrection`) are never auto-retried.
- **Zero-dependency framework adapters:** Export `toOpenAiTools`, `toAnthropicTools`, `toGeminiTools`, `createLawToolExecutor`, and `createLawToolMap` synced 1:1 with all 14 canonical DOS Legal Core, Regulatory Impact, & Business Risk tools (`api.dos.ai/mcp/law`). All 14 tools are enabled by default (pass `{ includeRegulatoryImpact: false }` or `{ includeBusinessRisk: false }` to opt out):

```ts
import {
  DosLawClient,
  createLawToolExecutor,
  toAnthropicTools,
  toGeminiTools,
  toOpenAiTools,
} from "@dos.ai/law";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY!, maxRetries: 2 });
const openAiTools = toOpenAiTools({ includePaid: false }); // 9 Free-tier tools
const claudeTools = toAnthropicTools({ readOnlyOnly: true }); // 13 read-only tools
const geminiTools = toGeminiTools({ includePaid: false });
const runTool = createLawToolExecutor(law, { includePaid: false });
```

## Developer CLI (`dos-law-check`)

`@dos.ai/law` ships a zero-dependency CLI to run all-in-one diagnostics (`doctor`), generate MCP client configs (`init`), verify REST & MCP connectivity, inspect Canonical URIs, and test local HMAC-SHA256 webhook receivers (secrets are always read from env vars or secret prompts and are never printed):

```bash
# Run all-in-one diagnostics (anonymous mode skips key-gated checks; pass --portal-url or --check-portal for portal reachability)
npx dos-law-check doctor
DOS_API_KEY="dos_sk_..." DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx dos-law-check doctor --portal-url https://beta.luat.app

# List or print/write/merge a local MCP client config (17 clients, never embeds a real API key)
# Clients: claude-desktop, claude-code, gemini-cli, codex-cli, vscode, cursor, antigravity, dosclaw, windsurf, zed, cline, jetbrains, cherry-studio, opencode, goose, continue, amazon-q
npx dos-law-check init --list
npx dos-law-check init claude-code
npx dos-law-check init opencode --write opencode.json --dry-run
npx dos-law-check init gemini-cli --write ~/.gemini/settings.json --force

# Check https://api.dos.ai/v1/law/openapi.json and optional authenticated POST /v1/law/search
DOS_API_KEY="dos_sk_..." npx dos-law-check rest-check

# Check https://api.dos.ai/mcp/law handshake, ping, and 14-tool discovery
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-check

# End-to-end MCP tool tester (offline --mock mode needs no network/API key; --all runs 4 safe read-only smoke tools)
npx dos-law-check mcp-test --mock --all --json
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-test --all --json
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-test --tool verify_citation --args '{"claim_text":"...","cited_doc_number":"123/2020/ND-CP"}'

# Bridge legacy stdio-only MCP clients to Streamable HTTP (https://api.dos.ai/mcp/law)
DOS_API_KEY="dos_sk_..." npx dos-law-check mcp-proxy [--endpoint https://api.dos.ai/mcp/law] [--api-key-env DOS_API_KEY]

# Validate & parse a Canonical Vietnamese Legal URI
npx dos-law-check uri-check vn/nd/2020/123-nd-cp/art-10/cl-2

# Search/inspect Official Legal Templates (/v1/law/templates) & run zero-network offline validators
DOS_API_KEY="dos_sk_..." npx dos-law-check templates "đăng ký doanh nghiệp" --source-type procedure --status valid --json
DOS_API_KEY="dos_sk_..." npx dos-law-check templates --id proc:1.000123-mau-01 --as-of 2026-12-20
npx dos-law-check templates --validate-id proc:1.000123-mau-01 --json
npx dos-law-check templates --check-url https://dichvucong.gov.vn/files/mau-01.docx --json

# Search/inspect Supreme Court Precedents (Án lệ TANDTC, /v1/law/case-law) & offline slug validation
DOS_API_KEY="dos_sk_..." npx dos-law-check precedents "hợp đồng đặt cọc" --domain dan-su --status active --json
DOS_API_KEY="dos_sk_..." npx dos-law-check precedents --slug an-le-so-01-2016-al
npx dos-law-check precedents --validate-slug an-le-so-01-2016-al --json

# Scan a Markdown/text contract or memo for Vietnamese legal citations (--offline or live effectiveness check)
npx dos-law-check audit-citations contract.md --offline
DOS_API_KEY="dos_sk_..." npx dos-law-check audit-citations contract.md --as-of 2026-12-16 --fail-on-invalid

# Send a signed Legal Watch test webhook to your local receiver
DOS_LEGAL_WEBHOOK_SECRET="whsec_..." npx dos-law-check webhook-send --url http://127.0.0.1:8787
```

`init <client>` prints to stdout by default (`--list` lists all 17 clients; `--format json` emits structured metadata; `--dry-run` previews changes without writing to disk); `--write <path>` refuses to overwrite existing files unless `--force` is passed (merging the `dos-law` server entry into existing JSON configs without clobbering other servers, and overwriting TOML/YAML configs like `codex-cli`, `goose`, or `continue` only with `--force`).

For legacy MCP clients that only support local `stdio` transport (without Streamable HTTP), configure the built-in zero-dependency `mcp-proxy` bridge:

```json
{
  "mcpServers": {
    "dos-law": {
      "command": "npx",
      "args": ["-y", "--package", "@dos.ai/law", "dos-law-check", "mcp-proxy"],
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
