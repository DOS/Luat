# DOS.AI Vietnamese Law & Precedents — VS Code Extension Starter

> **Zero-dependency** VS Code / Cursor / Windsurf extension starter for Vietnamese legal search, Supreme People's Court Precedents (**Án lệ TANDTC**), Canonical ELI/AKN URI hover previews, and Markdown/contract citation diagnostics via the DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

Vietnamese guide: [README.vi.md](./README.vi.md)

## Features

- **4 Command Palette Commands**:
  - `dosLaw.searchLaws` — Hybrid bitemporal Vietnamese law search (`POST /v1/law/search`) with operative vs. consolidated **VBHN** (`consolidated_source_doc_*`) separation and fail-closed `insufficient_evidence` handling.
  - `dosLaw.searchPrecedents` — Search & inspect official Supreme People's Court Precedents (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`) with strict `https://anle.toaan.gov.vn/` source URL validation.
  - `dosLaw.verifySelection` — Verify selected legal claims/citations (`POST /v1/law/citations/verify`) and publish inline editor diagnostics for `expired`, `contradicted`, `not_found`, `partially_supported`, or `insufficient_evidence` verdicts.
  - `dosLaw.checkEffectiveness` — Deterministic point-in-time legal effectiveness check (`POST /v1/law/effectiveness`).
- **Canonical ELI/AKN URI Hover Provider**: Hover any `vn/{doc_type}/{year}/{normalized_number}...` URI in Markdown or plaintext files to preview syntax, VBHN notices, and live point-in-time effectiveness.
- **Citation Diagnostics**: Automatically flags malformed Canonical URIs offline and highlights expired, amended, or not-yet-effective citations when an API key is configured.

## Security & Secret Hygiene

- **SecretStorage Only**: Your DOS.AI API key is stored exclusively in VS Code `SecretStorage` (`dosLaw.apiKey`) via a password-masked prompt. Never store API keys in `settings.json`.
- **SSRF & Workspace Isolation Guard**: `dosLaw.baseUrl` is application-scoped (`"scope": "application"`), defaults to `https://api.dos.ai/v1/law`, ignores untrusted `.vscode/settings.json` workspace overrides, pins HTTPS hosts to `api.dos.ai` / `beta-api.dos.ai` (or local loopback `127.0.0.1` / `localhost` / `[::1]`), rejects embedded credentials / query / hash, and sets `redirect: "error"`.
- **Automatic Secret Redaction**: All errors, diagnostics, and Output Channel logs pass through `redactSecrets()` before display.
- **Zero Runtime Dependencies**: Pure Node.js 20+ ESM (`src/client.mjs`, `src/extension.mjs`) with zero third-party `node_modules`.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `dosLaw.baseUrl` | `https://api.dos.ai/v1/law` | Base URL for DOS Legal Public API v1 (HTTPS or loopback only). |

## Running the Offline Test Suite

```bash
node --test examples/vscode-extension/test/extension.test.mjs
```

The test suite uses a lightweight mock VS Code host and a local loopback HTTP mock server (`127.0.0.1`) — zero external network calls required.
