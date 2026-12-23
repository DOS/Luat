# DOS Legal Quick Lookup — Raycast Desktop Extension Starter

> [Tiếng Việt (README.vi.md)](./README.vi.md)

Instant macOS & Windows desktop lookup for Vietnamese laws, Supreme People's Court Precedents (*Án lệ TANDTC*), anti-hallucination citation verification, and Vietnamese MST/CCCD vendor & e-invoice risk checks powered by the canonical DOS Legal REST v1 API (`https://api.dos.ai/v1/law`).

## Commands Included

| Raycast Command | Canonical REST v1 Endpoint(s) | Purpose |
| --- | --- | --- |
| `search-laws` | `POST /v1/law/search` | Hybrid bitemporal Vietnamese legal search with `EvidencePack` grounding and fail-closed `insufficient_evidence` refusal |
| `search-precedents` | `GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}` | Search & read official Supreme People's Court Precedents (*Án lệ TANDTC*) with verified `https://anle.toaan.gov.vn/` links |
| `check-vendor-risk` | `POST /v1/law/risk/lookup`, `POST /v1/law/risk/invoice-check` | Verify Vietnamese MST (`10`, `10-3`) or `12`-digit CCCD taxpayer status & point-in-time e-invoice risk with fail-closed `HOLD` on `HIGH`/`CRITICAL` risk |
| `verify-citation` | `POST /v1/law/citations/verify` | Anti-hallucination verification of legal claims against primary statutory text and effectiveness status |
| `lookup-hs-tariff` | `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate` | Detect 8-digit Vietnam HS codes, inspect MFN/FTA/VAT/SCT tariff rates, and estimate landed import duties with bilingual non-tax/non-legal disclaimers |
| `lookup-procedure` | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Detect DVCQG procedure codes (e.g. `2.002057`, `1.004628`), inspect TTHC dossier checklists, fees, steps, legal-basis drift alerts, and verified `https://dichvucong.gov.vn/` links |

## Security & Fail-Closed Design

- **Zero runtime dependencies in `src/core.mjs`**: Runs natively on Node.js 22+ (`fetch`, `URL`, `AbortController`). Do not commit `node_modules/`.
- **Encrypted Raycast Preferences**: `dosApiKey` uses `type: "password"` in `package.json`; never hardcode real API keys in source files.
- **Strict SSRF Guard**: `assertAllowedBaseUrl` allows only public `https:` URLs (blocking private RFC1918, link-local, `.local`, `.internal`, and cloud metadata hosts) or loopback `http:` (`127.0.0.1`, `localhost`, `::1`) for local offline testing, with `redirect: "error"`.
- **POST-only Tax IDs**: Vietnamese MST/CCCD values are strictly validated (`10`-digit, `10-3` branch, or `12`-digit CCCD) and sent exclusively in JSON POST bodies (never in URL query strings).
- **Secret Redaction**: `redactSecrets()` strips `Bearer` tokens, `dos_sk_` keys, and authorization headers from all error messages and Raycast Markdown output.
- **Official Precedent URL Check**: Precedent links are rendered only when verified against `https://anle.toaan.gov.vn/`.
- **Fail-Closed Decisions**:
  - `check-vendor-risk` returns `decision: "HOLD"` on any `HIGH`/`CRITICAL` risk signal, degraded/unverified status, unapproved Gate-4 regime, or non-2xx HTTP/network error.
  - `search-laws` and `verify-citation` refuse (`decision: "REFUSE"`) when the API returns `confidence: "insufficient_evidence"`.

## Run Offline Tests (Zero Dependencies)

```bash
node --test examples/raycast-extension/test/raycast.test.mjs
```

The test suite spins up an ephemeral loopback HTTP mock server (`127.0.0.1`) and exercises all 6 commands, MST/CCCD, 8-digit HS code & DVCQG procedure code validation, fail-closed `HOLD` & `insufficient_evidence` refusal, SSRF & redirect protection, official `anle.toaan.gov.vn` & `dichvucong.gov.vn` URL filtering, and secret redaction.

## Run in Raycast (`ray develop`)

1. Copy `examples/raycast-extension/` into your local Raycast extensions workspace.
2. Install `@raycast/api` locally (do **not** commit `node_modules/` to this repository):
   ```bash
   npm install @raycast/api
   ```
3. Add a 512×512 PNG extension icon at `assets/command-icon.png` (required by Raycast's manifest `"icon": "command-icon.png"`).
4. Rename `src/commands.tsx.example` to `src/commands.tsx` and add six 1-line command entrypoints matching `package.json`:
   - `src/search-laws.tsx` → `export { SearchLawsCommand as default } from "./commands";`
   - `src/search-precedents.tsx` → `export { SearchPrecedentsCommand as default } from "./commands";`
   - `src/check-vendor-risk.tsx` → `export { CheckVendorRiskCommand as default } from "./commands";`
   - `src/verify-citation.tsx` → `export { VerifyCitationCommand as default } from "./commands";`
   - `src/lookup-hs-tariff.tsx` → `export { LookupHsTariffCommand as default } from "./commands";`
   - `src/lookup-procedure.tsx` → `export { LookupProcedureCommand as default } from "./commands";`
4. Start Raycast dev mode:
   ```bash
   npx ray develop
   ```
5. Open Raycast Preferences for **DOS Legal Quick Lookup (Luat.app)** and enter your API key from [https://luat.app/api-mcp](https://luat.app/api-mcp) (default Base URL: `https://api.dos.ai/v1/law`).

## License

Apache-2.0
