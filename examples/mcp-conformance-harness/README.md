# DOS.AI Vietnamese Law — 22-Tool MCP 2025-03-26 Conformance & Agent Guardrail Harness

> **Zero-dependency Node.js 20+ ESM conformance CLI and library** enabling third-party AI agent, IDE, and enterprise gateway developers to verify 1:1 compliance with DOS Legal Core **Streamable HTTP MCP `2025-03-26`** (`https://api.dos.ai/mcp/law`, all **22 tools** in `mcp/tools.json`) and enforce fail-closed Vietnamese legal guardrails.

Vietnamese guide: [README.vi.md](./README.vi.md)

## What It Verifies

1. **Streamable HTTP `MCP 2025-03-26` Protocol Handshake (`protocol`)**
   - `initialize` handshake negotiating `protocolVersion: "2025-03-26"`, `capabilities.tools`, and `serverInfo`.
   - `Mcp-Session-Id` validation and `notifications/initialized` lifecycle handling across both `application/json` and `text/event-stream` (SSE) responses.
2. **22-Tool `mcp/tools.json` 1:1 Parity (`parity`)**
   - Dynamically loads `mcp/tools.json` (with a built-in 22-tool canonical fallback when run standalone).
   - Verifies exact 22/22 tool names, required argument schemas, zero `tenant_org_id` exposure, and exact tier classification:
     - **17 Free read-only tools**: `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `search_precedents`, `get_precedent`, `search_templates`, `get_template`, `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`.
     - **5 Paid tools** (4 read-only + 1 write): `check_obligations`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`, and write tool `subscribe_changes`.
3. **Safe Read-Only Legal Tool Probes (`tools`)**
   - `search_laws`: Validates canonical `EvidencePack` structure (`query_as_of_date`, `answer_mode: "knowledge" | "execution"`, `confidence: "high" | "medium" | "insufficient_evidence"`, `evidence`, `wiki_context`, `warnings`).
   - `check_effectiveness`: Verifies `#545` Decree `01/2021/NĐ-CP` (`vn/nd/2021/01-nd-cp`) is `expired` and replaced by Decree `168/2025/NĐ-CP` (`vn/nd/2025/168-nd-cp`, effective `2025-07-01`).
   - `verify_citation`: Anti-hallucination citation verification (`verdict`, `citation_exists`, `evidence_pack`).
   - `search_procedures` & `get_procedure`: Verifies official DVCQG procedures **`1.001193`** (*Đăng ký khai sinh*) and **`1.004602`** (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*) with strict `https://dichvucong.gov.vn/` provenance.
   - `get_hs_tariff`: Verifies Vietnam HS/FTA tariff lookup (`09012110`) with safe HTTPS provenance.
4. **Fail-Closed Legal Guardrails (`guardrails`)**
   - `insufficient_evidence` abstention & `HOLD` gating on ungrounded/fabricated citations (`9999/2099/NĐ-CP`).
   - Deterministic `ALLOW` / `HOLD` / `REFUSE` risk gating matrix (`evaluateAgentGuardrail`).
   - **VBHN** (*Văn bản hợp nhất*) editorial consolidation separation from operative primary statutes via `get_law_as_of` and `isConsolidatedVbhn`.
5. **Security Guardrails (`security`)**
   - `subscribe_changes` strictly blocked without explicit `ownerConfirmed: true` approval (`guardToolInvocation`).
   - Strict anti-SSRF & HTTPS-only validation of `subscribe_changes.webhook_url` (blocks `http://`, loopback, RFC1918, link-local, and cloud metadata endpoints; live write-tool server probes are opt-in via `--probe-server-security-rejections`).
   - Strict rejection of client-supplied `tenant_org_id` (always server-bound; verified absent from all 22 schemas and rejected fail-closed on `tools/call`).

## Quickstart

### 1. Offline End-to-End Run (Zero Network, Built-In Loopback MCP Server)

```bash
# JSON Streamable HTTP transport (default)
node examples/mcp-conformance-harness/src/cli.mjs --offline

# Server-Sent Events (SSE) Streamable HTTP transport
node examples/mcp-conformance-harness/src/cli.mjs --offline --transport sse
```

### 2. Emit CI/CD Reports (`json`, `markdown`, or `junit`)

```bash
node examples/mcp-conformance-harness/src/cli.mjs \
  --offline \
  --format junit \
  --out conformance-junit.xml
```

### 3. Verify a Local Enterprise MCP Gateway or Live DOS Legal Core Endpoint

```bash
# Verify a local loopback MCP proxy (e.g. examples/mcp-proxy-docker on port 8080)
node examples/mcp-conformance-harness/src/cli.mjs \
  --endpoint http://127.0.0.1:8080/mcp/law \
  --allow-loopback \
  --format markdown

# Verify live DOS Legal Core MCP endpoint (get an API key at https://luat.app/api-mcp)
export DOS_API_KEY="your_dos_api_key"
node examples/mcp-conformance-harness/src/cli.mjs \
  --endpoint https://api.dos.ai/mcp/law \
  --format json
```

### 4. Programmatic Library Usage

```js
import {
  evaluateAgentGuardrail,
  guardToolInvocation,
  runConformanceSuite,
} from "./src/harness.mjs";
import { startMockMcpServer } from "./src/mock-mcp-server.mjs";
import { formatJunitXmlReport } from "./src/reporters.mjs";

const mock = await startMockMcpServer({ transportMode: "sse" });
try {
  const report = await runConformanceSuite({
    endpoint: mock.url,
    allowLoopback: true,
    mode: "offline",
  });
  console.log(formatJunitXmlReport(report));
} finally {
  await mock.close();
}

// Fail-closed pre-invocation agent guardrail
const decision = guardToolInvocation(
  "subscribe_changes",
  { domains: ["tax"], delivery_mode: "webhook", webhook_url: "https://127.0.0.1/hook" },
  { ownerConfirmed: false }
);
// => { allowed: false, code: "OWNER_CONFIRMATION_REQUIRED", ... }
```

## Security Model

- **Zero Third-Party Dependencies**: Pure Node.js >= 20 ESM (`node:http`, `node:fs`, `node:path`, `node:crypto`, native `fetch`).
- **Strict Endpoint Allowlists & SSRF Defense**: Defaults strictly to `https://api.dos.ai/mcp/law` (and `https://beta-api.dos.ai/mcp/law`). Loopback is disabled unless `--allow-loopback` or `--offline` is explicitly set. Custom HTTPS proxy hosts require explicit `--allow-host <host>` and still block private/loopback/metadata IPs.
- **Fail-Closed Redirect & Size Caps**: Every request uses `redirect: "manual"` (rejecting all HTTP 3xx responses fail-closed), bounded timeouts (`AbortController`), and streaming byte-length caps (`4 MiB`).
- **Deep Secret Redaction & Strict XML 1.0 Escaping**: Recursively redacts `dos_sk_*`, `whsec_*`, `Bearer *`, `x-api-key`, `authorization`, and caller secrets from all errors, JSON, Markdown, and JUnit XML reports. JUnit XML strips illegal XML 1.0 control characters and escapes `& < > " '` across every attribute and text node.
- **Safe Output Paths**: `--out` is constrained strictly inside `--workspace` with path-traversal (`..`) and symlink rejection.

## Testing

```bash
node --test examples/mcp-conformance-harness/test/*.test.mjs
```

## Legal & Professional Advice Disclaimer

> Not legal advice, not tax advice, and not professional advice. Automated MCP `2025-03-26` conformance results and Vietnamese legal guardrail checks are technical and informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify official texts on [https://luat.app/](https://luat.app/) and [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/) and consult qualified legal or tax counsel before making compliance decisions.
