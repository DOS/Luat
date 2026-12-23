# AI & MCP Directory Distribution Playbook (`ai.dos/law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

This playbook documents how **DOS Legal Core (Vietnamese Law MCP)** — hosted directly at `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`, **22 MCP tools**, **37 OpenAPI v1 REST routes**, `Apache-2.0` thin edge at `v0.38.0`) — is indexed, claimed, and verified across public MCP and AI directories while strictly preserving our **Closed Core direct-gateway architecture**.

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

---

## Architecture & Security Guardrails (Non-Negotiable)

1. **Direct Gateway Only (`https://api.dos.ai/mcp/law`):** Every directory listing must point clients directly to `https://api.dos.ai/mcp/law` (or the official `@dos.ai/law` `dos-law-check mcp-proxy` stdio bridge that talks directly to `https://api.dos.ai/mcp/law`).
2. **NEVER Enable Third-Party Gateway Proxies:** Do **not** enable third-party "protection", "managed proxy", "hosted wrapper", or "API gateway" relays in front of `https://api.dos.ai/mcp/law` (for example, MCPRush's **"Set up protection"** proxy). Placing a third-party proxy in front of `api.dos.ai`:
   - Exposes user `dos_sk_...` API keys and `DOS.Me` OAuth 2.1 access tokens to an untrusted third-party hop.
   - Breaks RFC 9728 Protected Resource Metadata (`/.well-known/oauth-protected-resource/mcp/law`) and RFC 8707 Resource Indicator audience binding.
   - Violates our Closed Core direct-gateway boundary and audit/rate-limit attribution.
3. **Zero Secret Leaks:** Never commit real `dos_sk_...` keys in manifests, docs, or directory forms. Always reference `DOS_API_KEY` or 1-click `DOS.Me` OAuth 2.1 (`law:read`, `law:risk:read`, `law:watch:write`).
4. **Server-Bound Tenant Isolation:** Authenticated tenant identity is resolved strictly server-side on `api.dos.ai` and is never passed as a client tool parameter.
5. **Version Parity:** Keep directory manifests aligned with [`server.json`](../../server.json) and all 7 SDKs (`0.38.0`; bumped together on scheduled releases).

---

## Directory Status Matrix

| Directory | Identifier / Artifact | Status | Verification / Ownership Mechanism |
|---|---|---|---|
| **Official MCP Registry** | `ai.dos/law` · [`server.json`](../../server.json) | **LIVE** | GitHub repo `DOS/Luat` + npm `@dos.ai/law` (`mcpName: "ai.dos/law"`) |
| **Smithery** | [`smithery.yaml`](../../smithery.yaml) | Ready to index | Root `smithery.yaml` (`startCommand` stdio bridge + Remote HTTP docs) |
| **Glama** | [`glama.json`](../../glama.json) | Ready to claim | Root `glama.json` (`"maintainers": ["JOY"]`) |
| **MCPRush** | Claim `CLM-3746` | Claim & verify | Listing metadata only — **NEVER enable "Set up protection" proxy** |
| **PulseMCP** | [`pulsemcp-listing.json`](./pulsemcp-listing.json) | Ready to submit | Structured metadata synced with `server.json` & `mcp/tools.json` |
| **Awesome MCP** | [`awesome-mcp-entry.md`](./awesome-mcp-entry.md) | Ready for PR | Copy-paste community list entries (22 tools, 37 REST routes, `Apache-2.0`) |

---

## Step-by-Step Ownership & Submission Guides

### 1. Official MCP Registry (`ai.dos/law` — LIVE)

- **Source of truth:** Root [`server.json`](../../server.json) (`$schema`: `2025-12-11/server.schema.json`) and `mcpName: "ai.dos/law"` in `sdks/typescript/package.json`.
- **What it publishes:**
  - Direct Streamable HTTP remote: `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`).
  - npm `stdio` bridge package: `@dos.ai/law` (`0.38.0`, `dos-law-check mcp-proxy`).
- **Maintenance:** Whenever a new release bumps `server.json` and `@dos.ai/law`, re-publish the updated `server.json` to the Official MCP Registry after npm publication so the registry stays in sync.

### 2. Smithery (`smithery.yaml`)

- **Manifest:** Root [`smithery.yaml`](../../smithery.yaml).
- **How it works:**
  - Declares `startCommand` (`type: stdio`) with `configSchema` requiring `dosApiKey` (`DOS_API_KEY`) and optional `endpoint` (defaulting to `https://api.dos.ai/mcp/law`).
  - `commandFunction` launches `npx -y --package @dos.ai/law dos-law-check mcp-proxy`, forwarding `--endpoint` when explicitly set.
  - Header comments document direct Streamable HTTP Remote MCP (`https://api.dos.ai/mcp/law`) and 1-click `DOS.Me` OAuth 2.1 for clients that support native remote HTTP.
- **Submission & verification steps:**
  1. Ensure `smithery.yaml` is merged to `DOS/Luat` `main`.
  2. Sign in to Smithery with the maintainer GitHub account (`JOY`) and submit `https://github.com/DOS/Luat`.
  3. Verify Smithery detects `smithery.yaml` and displays `DOS.AI API Key` + optional `MCP Endpoint URL` (`https://api.dos.ai/mcp/law`).
  4. If Smithery offers a hosted/remote connection option, register `https://api.dos.ai/mcp/law` directly without any third-party proxy wrapper.

### 3. Glama (`glama.json`)

- **Manifest:** Root [`glama.json`](../../glama.json):
  ```json
  {
    "$schema": "https://glama.ai/mcp/schemas/server.json",
    "maintainers": ["JOY"]
  }
  ```
- **Ownership verification steps:**
  1. Ensure `glama.json` is merged to `DOS/Luat` `main`.
  2. Open the `DOS/Luat` server page on Glama (or submit `https://github.com/DOS/Luat` if not yet indexed).
  3. Sign in to Glama using the GitHub account `JOY` and click **Claim Server** — Glama verifies `maintainers` in `glama.json` automatically.
  4. Confirm the listing links to `https://luat.app/api-mcp` and `https://api.dos.ai/mcp/law`.

### 4. MCPRush (`CLM-3746`)

> **CRITICAL SECURITY WARNING:** On MCPRush, **NEVER** enable **"Set up protection"** or any third-party gateway/proxy toggle in front of `https://api.dos.ai/mcp/law`.
>
> MCPRush's protection proxy routes client traffic and Bearer/OAuth credentials through an external intermediary. `api.dos.ai` already enforces TLS, `DOS.Me` OAuth 2.1 (PKCE `S256`), `dos_sk_...` key scoping, rate limiting, and server-side tenant isolation directly at our edge. Always keep MCPRush as a **directory listing only**, pointing directly to `https://api.dos.ai/mcp/law`.

- **Claim & verification steps (`CLM-3746`):**
  1. Sign in to MCPRush with the authorized maintainer account (`JOY`) and open claim **`CLM-3746`** for `DOS/Luat` (`ai.dos/law`).
  2. Complete repository ownership verification (GitHub OAuth or repo check against `DOS/Luat`).
  3. Update listing metadata from [`pulsemcp-listing.json`](./pulsemcp-listing.json):
     - Remote MCP URL: `https://api.dos.ai/mcp/law`
     - Website: `https://luat.app/api-mcp`
     - Repository: `https://github.com/DOS/Luat`
     - License: `Apache-2.0`
  4. **Explicitly skip/decline** any "Set up protection", "Enable gateway", or "Proxy endpoint" step. Confirm the published connection URL remains `https://api.dos.ai/mcp/law`.

### 5. PulseMCP (`pulsemcp-listing.json`)

- **Metadata file:** [`pulsemcp-listing.json`](./pulsemcp-listing.json) (synced with [`server.json`](../../server.json) and all 22 tools in [`mcp/tools.json`](../../mcp/tools.json)).
- **Submission steps:**
  1. Open the PulseMCP submission form and provide `https://github.com/DOS/Luat` and `https://luat.app/api-mcp`.
  2. Copy the short description, long description, transport details (`https://api.dos.ai/mcp/law` + `@dos.ai/law` stdio bridge), and 20-tool catalog directly from [`pulsemcp-listing.json`](./pulsemcp-listing.json).
  3. Verify the published listing displays `Apache-2.0`, `MCP 2025-03-26`, and direct endpoint `https://api.dos.ai/mcp/law`.

### 6. Awesome MCP (`awesome-mcp-entry.md`)

- **Copy-paste snippets:** [`awesome-mcp-entry.md`](./awesome-mcp-entry.md).
- **Submission steps:**
  1. Fork the target community directory repository (e.g., `punkpeye/awesome-mcp-servers`, `wong2/awesome-mcp-servers`, `appcypher/awesome-mcp-servers`).
  2. Insert the one-line entry from [`awesome-mcp-entry.md`](./awesome-mcp-entry.md) in alphabetical order under the Legal / Research / Knowledge category.
  3. Open a clean PR referencing `https://github.com/DOS/Luat`, `https://luat.app/api-mcp`, and Official MCP Registry ID `ai.dos/law`.

---

## Pre-Submission Verification Checklist

Before submitting or updating any directory listing, run the local validation suite:

```bash
node scripts/validate-specs.mjs
node scripts/validate-package-manifests.mjs
node --test tests/*.test.mjs
```

Confirm:
- `glama.json` and `connectors/directories/pulsemcp-listing.json` parse as valid JSON.
- `smithery.yaml` parses as valid YAML and its `commandFunction` evaluates cleanly.
- All 16 tool names in `pulsemcp-listing.json` match `mcp/tools.json` 1:1.
- Zero hardcoded `dos_sk_` keys and zero third-party proxy URLs appear anywhere.
