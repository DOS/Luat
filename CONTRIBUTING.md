# Contributing to `DOS/Luat`

Thank you for your interest in contributing to the **DOS Legal Open Ecosystem** (`DOS/Luat`, licensed under `Apache-2.0`).

## Repository Scope: Closed Core + Open Ecosystem

`DOS/Luat` is strictly the **thin public Open Ecosystem repository** fronting:

- **Luat.app** (`https://luat.app`) — Free Vietnamese legal search portal (*Powered by DOS*).
- **api.dos.ai Legal Gateway** ([Luat.app API & MCP](https://luat.app/api-mcp)) — Unified commercial REST API (`https://api.dos.ai/v1/law`) & Streamable HTTP MCP (`https://api.dos.ai/mcp/law`, `2025-03-26`) platform using 1 unified `dos_sk_...` API key across the DOS ecosystem (replaces the retired `law.dos.ai` subdomain).

### What Belongs in `DOS/Luat`
- Thin TypeScript (`sdks/typescript`, `@dos.ai/law`) and Python (`sdks/python`, `dos-law`) client SDKs and HMAC-SHA256 webhook verification helpers.
- MCP client connectors & ready-to-use config templates (`mcp/`).
- Public OpenAPI v1 & MCP documentation (`docs/`).
- Selective public specifications: Canonical ELI/AKN URI grammar, `EvidencePack` JSON Schema, Legal Ontology overview, and webhook event schemas (`specs/`).
- Public Vietnamese Legal AI Benchmark methodology & published scoreboards (`benchmarks/`).

### Hard Boundaries (Out of Scope)
Pull requests containing any of the following will be rejected automatically by CI and maintainers:
- Core engine code (crawlers, parsers, database/Drizzle migrations, bitemporal graph engine, RAG/retrieval engine, Legal Wiki engine, compliance rules engine, proprietary rule packs, or `luat.app` frontend code).
- Raw or curated legal corpus dumps (`*.parquet`, `*.sql`, HTML/PDF archives).
- Cloud infrastructure configs (Terraform, GCP/Cloud Run/Supabase manifests) or any secrets/real `dos_sk_...` API keys.
- Any source code copied from `AGPL-3.0-only` repositories (including `DOS/Ludy`).

## Local Verification Before Opening a PR

Run all three checks locally:

```bash
# 1. Validate JSON schemas, MCP manifest/configs, OpenAPI spec, and repo boundary hygiene
node scripts/validate-specs.mjs

# 2. TypeScript SDK typecheck, build, and tests
cd sdks/typescript
pnpm install
pnpm run typecheck
pnpm run build
pnpm test

# 3. Python SDK tests (Python 3.11+)
cd ../python
PYTHONPATH=src python3 -m unittest discover -s tests -v
```

## 4-Gate Real-World QA Workflow

For DOS ecosystem releases and UI or integration changes, automated CI checks are paired with four real-world QA gates (owner decision 2026-12-25) without weakening security or boundary checks:

- **Gate 1 (Real-Browser Dogfooding):** After a `beta` deploy and before declaring any Production release green or complete, verify core live user journeys in a real browser using a dedicated test account (credentials kept outside the public repository): login/logout without redirect loops, a live AI/API round-trip, OAuth/external provider flows, and layout sanity with screenshot evidence.
- **Gate 2 (Live Preflight Healthcheck):** Run a read-only live preflight check before and after deploy against real `.env` settings and live external integrations (not mocks), verifying deploy tokens, gateway/auth handshakes, OAuth provider consistency, and callback/post-logout URLs without printing secrets.
- **Gate 3 (Visual UX Gate for UI PRs):** Before accepting any customer-facing UI PR, inspect rendered Desktop (`1440px`) and Mobile (`375px`) screenshots for spacing, hierarchy, truncation, and natural copy (no blind CSS-diff-only acceptance).
- **Gate 4 (De-duplicated Static Diff Reviews):** Reserve full dual static review (local `codex review` + fresh-context reviewer + independent security review) for high-risk/protected paths, promotions, and production/security/billing/release specs or runbooks; normal non-protected PRs use one focused fresh-context review + Visual UX check (if UI) + CI/bots.

## Licensing

By contributing to `DOS/Luat`, you agree that your contributions will be licensed under the [Apache License, Version 2.0](./LICENSE).
