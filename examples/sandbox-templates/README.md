# DOS Law Instant-Launch Sandbox Templates

[English](./README.md) | [Tiếng Việt](./README.vi.md)

Four self-contained, zero-third-party-runtime-dependency Node.js 22+ ESM templates ready for 1-click launch in **StackBlitz WebContainers** and **CodeSandbox**, or offline execution via loopback mock servers.

## Templates

| # | Template | What it demonstrates | StackBlitz | CodeSandbox |
| --- | --- | --- | --- | --- |
| 01 | [`legal-search-ts`](./legal-search-ts/index.mjs) | Vietnamese legal search (`EvidencePack` citations), `GET /catalog` `q` (`1..160` trimmed pre-HTTP check), and `degraded` (`Cache-Control: no-store`) warning | [Open in StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/legal-search-ts) | [Open in CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/legal-search-ts/index.mjs) |
| 02 | [`webhook-verifier-ts`](./webhook-verifier-ts/index.mjs) | HMAC-SHA256 Legal Watch webhook signing & verification (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`) + bounded TTL replay guard | [Open in StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/webhook-verifier-ts) | [Open in CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/webhook-verifier-ts/index.mjs) |
| 03 | [`mcp-agent-inspector`](./mcp-agent-inspector/index.mjs) | `MCP 2025-03-26` Streamable HTTP inspector (`initialize`, 22-tool `tools/list` including `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`, and 10 safe read-only `tools/call` checks — never calls mutating `subscribe_changes`) | [Open in StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/mcp-agent-inspector) | [Open in CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/mcp-agent-inspector/index.mjs) |
| 04 | [`templates-and-vbhn`](./templates-and-vbhn/index.mjs) | Curated Contract Templates (`.docx` export URL validation), Canonical ELI/AKN URI validator, and VBHN (`isConsolidatedLegalDocRef`) editorial vs operative statute walkthrough | [Open in StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/templates-and-vbhn) | [Open in CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/templates-and-vbhn/index.mjs) |

## Run Locally (Zero-Install Offline Mock Mode)

Every template defaults to `--mock` mode (`npm start`), spinning up an ephemeral loopback server on `127.0.0.1:0` and shutting it down cleanly in `finally`:

```bash
node examples/sandbox-templates/legal-search-ts/index.mjs --mock
node examples/sandbox-templates/webhook-verifier-ts/index.mjs --mock
node examples/sandbox-templates/mcp-agent-inspector/index.mjs --mock
node examples/sandbox-templates/templates-and-vbhn/index.mjs --mock
```

## Run Against Live DOS Law API / MCP

Set your API key (or webhook secret for `webhook-verifier-ts`) in the environment and run without `--mock`:

```bash
# REST API templates (defaults to https://api.dos.ai/v1/law)
DOS_API_KEY="<your-api-key>" node examples/sandbox-templates/legal-search-ts/index.mjs

# MCP Streamable HTTP inspector (defaults to https://api.dos.ai/mcp/law)
DOS_API_KEY="<your-api-key>" node examples/sandbox-templates/mcp-agent-inspector/index.mjs

# Webhook verifier self-test
DOS_WEBHOOK_SECRET="<your-webhook-secret>" node examples/sandbox-templates/webhook-verifier-ts/index.mjs
```

## Security & Hygiene Guarantees

- **Zero third-party runtime dependencies:** Each template declares only `@dos.ai/law` (`^0.51.0`) in `package.json` and falls back cleanly to pure Node.js 22+ built-ins when run offline without `node_modules/`.
- **Strict URL validation:** Non-loopback `http://` URLs and embedded credentials in `DOS_LAW_BASE_URL` / `DOS_LAW_MCP_URL` are rejected before any network call.
- **Secret redaction:** API keys, Bearer tokens, and webhook signing secrets are always redacted from stdout and stderr.
- **Read-only MCP safety:** `mcp-agent-inspector` only executes 10 read-only smoke tools (covering legal search, citations, effectiveness, regulatory impact, precedents, templates, HS tariff lookup, and TTHC procedures) and explicitly refuses to invoke mutating `subscribe_changes`.

## Non-Professional-Advice Disclaimer

> **Notice:** These sandbox templates and their mock/live outputs are for developer integration testing and informational reference only — they do **not** constitute legal, customs, tax, or professional advice. Always verify official Vietnamese legal documents, tariff schedules, and DVCQG administrative procedures with competent authorities or licensed counsel before acting.

## Verify End-to-End Tests

```bash
node --test examples/sandbox-templates/tests/sandboxes.test.mjs
```
