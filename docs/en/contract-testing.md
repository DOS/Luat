# Contract Testing, Schema Drift & CI Verification

DOS/Luat ships a **zero-dependency, automated contract verification suite** that continuously validates parity across the OpenAPI 3.1.0 specification (`docs/openapi-v1.yaml`), the MCP 2025-03-26 tool manifest (`mcp/tools.json`), JSON Schemas (`specs/`), all **7 Official SDKs & 7 `dos-law-check` CLIs**, and live DOS Gateway deployments (`https://api.dos.ai` and `https://beta-api.dos.ai`).

---

## 1. Contract & Live Smoke Matrix (`scripts/smoke-live-contract.mjs`)

`scripts/smoke-live-contract.mjs` verifies live REST OpenAPI and Streamable HTTP MCP contract parity against `docs/openapi-v1.yaml` (**32 REST operations across 29 paths**) and `mcp/tools.json` (**18 MCP tools**).

### Key Capabilities

- **Single-target & Multi-environment Matrix:** Probe one gateway (`--base-url` / `--mcp-url`), both canonical environments (`--env-matrix prod,beta`), or custom JSON targets (`--targets`).
- **Deep Read-Only REST Probes (`--deep`, on by default in matrix mode):**
  - Verifies `/catalog` `degraded: true` responses include `Cache-Control: no-store`.
  - Verifies oversized catalog `q` queries (> 160 characters) return clean `400` validation errors.
  - Verifies `/case-law` items anchor to `https://anle.toaan.gov.vn/`.
  - Verifies `/templates` `.docx` download paths and `EvidencePack` responses contain all 6 required fields (`query_as_of_date`, `answer_mode`, `confidence`, `evidence`, `wiki_context`, `warnings`).
- **Safe Read-Only MCP Probes (`--deep-mcp`, on by default in matrix mode):**
  - Executes up to **6 read-only MCP `tools/call` probes**: `search_laws`, `check_effectiveness`, `search_precedents`, `search_templates`, `get_wiki_topic`, and `get_recent_changes`.
  - **Hard Safety Guard:** Explicitly forbids calling mutating tools such as `subscribe_changes` even if injected into custom probe lists.
- **Secret Redaction & Reporting:** Automatically redacts `DOS_API_KEY`, `dos_sk_*` tokens, and `Bearer` headers across stdout, stderr, JSON (`--json`), Markdown (`--markdown`), and `GITHUB_STEP_SUMMARY`.

### Usage Examples

```bash
# Offline spec self-check (no network calls)
node scripts/smoke-live-contract.mjs --offline

# Probe Production gateway (single target, Markdown output)
DOS_API_KEY="dos_sk_..." node scripts/smoke-live-contract.mjs \
  --base-url https://api.dos.ai/v1/law \
  --mcp-url https://api.dos.ai/mcp/law \
  --deep --deep-mcp --markdown

# Probe Production + Beta matrix simultaneously
DOS_API_KEY="dos_sk_..." node scripts/smoke-live-contract.mjs \
  --env-matrix prod,beta \
  --markdown
```

---

## 2. Automated Schema Drift Detector (`scripts/detect-schema-drift.mjs`)

`scripts/detect-schema-drift.mjs` detects breaking and additive contract drift across three operating modes:

| Mode | CLI Flag | What It Checks |
|---|---|---|
| **Mode 1: 4-Way Internal Consistency** | `--internal` | Cross-checks `docs/openapi-v1.yaml` (29 paths / 32 operations), `mcp/tools.json` (18 tools), `specs/*.schema.json` (13 `LawErrorCode`s, 64 `VietnamProvinceCode`s, `CATALOG_QUERY_MAX_LENGTH = 160`, 6 `EvidencePack` required fields), and `scripts/build-docs-site.mjs`. |
| **Mode 2: Live Gateway Diff** | `--live-openapi <url>` & `--live-mcp <url>` | Diffs live OpenAPI JSON and live MCP `2025-03-26` `tools/list` against `docs/openapi-v1.yaml` and `mcp/tools.json`. Only allows `https://api.dos.ai`, `https://beta-api.dos.ai`, or loopback URLs. |
| **Mode 3: Upstream Go Policy Diff** | `--upstream-policy <path>` | Read-only diff of a local Go gateway `policy.go` file (e.g., from a sibling `DOS/DOS.AI` checkout) against `docs/openapi-v1.yaml` to catch undocumented or unrouted endpoints before deployment. |

### Exit Codes & Strictness Flags

- `--fail-on-drift`: Exit `1` on any breaking or additive drift (`0` if clean).
- `--strict-breaking`: Exit `1` on breaking drift, `3` on additive-only drift, `0` if clean.
- Exit `2`: Invalid CLI usage or unsafe endpoint URL.

### Usage Examples

```bash
# Mode 1: CI-safe offline 4-way internal consistency check
node scripts/detect-schema-drift.mjs --internal --fail-on-drift --markdown

# Mode 2: Live Beta gateway OpenAPI + MCP drift check
DOS_API_KEY="dos_sk_..." node scripts/detect-schema-drift.mjs \
  --live-openapi https://beta-api.dos.ai/v1/law/openapi.json \
  --live-mcp https://beta-api.dos.ai/mcp/law \
  --strict-breaking --markdown

# Mode 3: Read-only upstream Go policy diff (local sibling checkout)
node scripts/detect-schema-drift.mjs \
  --upstream-policy ../DOS.AI/apps/gateway/policy.go \
  --fail-on-drift --markdown
```

---

## 3. 7-SDK & 7-CLI Contract Matrix Auditor (`scripts/verify-sdk-contract-matrix.mjs`)

`scripts/verify-sdk-contract-matrix.mjs` audits all **7 Official Zero-Dependency SDKs** (TypeScript, Python, Go, PHP, .NET, Java/Kotlin, Rust) and all **7 `dos-law-check` CLIs** against `docs/openapi-v1.yaml` and `mcp/tools.json`.

### Audited Dimensions (7/7 SDKs & 7/7 CLIs)

1. **13 Canonical REST Endpoints:** `/search`, `/catalog`, `/as-of`, `/case-law`, `/templates`, `/compliance/impact`, `/risk/lookup`, `/risk/invoice-check`, `/risk/watchlist`, `/risk/corrections`, `/watch/subscriptions`, `/annotations`, `/entitlements`.
2. **18 Canonical MCP Tools:** Complete tool name parity with `mcp/tools.json`.
3. **Catalog Guard Parity:** `CATALOG_QUERY_MAX_LENGTH = 160` (or language-idiomatic constant) enforced across all 7 SDKs.
4. **VBHN Helper Parity:** Consolidated document (`VBHN`) reference helper exported across all 7 SDKs.
5. **Webhook Security Headers:** `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`.
6. **Canonical Base URLs & Host Hygiene:** Canonical `https://api.dos.ai/v1/law` and `https://api.dos.ai/mcp/law` defaults with zero retired host references.
7. **7/7 CLI Subcommands:** `doctor`, `mcp-test`, `templates`, `catalog`.

```bash
# Run full 7-SDK & 7-CLI contract matrix audit
node scripts/verify-sdk-contract-matrix.mjs --check --markdown
```

---

## 4. Hardened GitHub Actions Workflows

Two dedicated workflows automate daily and on-demand contract verification, alongside the PR `validate-specs` gate in `.github/workflows/ci.yml`:

| Workflow | Schedule | Manual Dispatch Inputs | Offline Checks (Always Run) | Live Checks |
|---|---|---|---|---|
| **`.github/workflows/contract-smoke.yml`** | Daily `02:00 UTC` | `base_url`, `mcp_url`, `env_matrix` (`single` \| `both`) | `smoke-live-contract.test.mjs`, `detect-schema-drift.mjs --internal`, `verify-sdk-contract-matrix.mjs --check` | `smoke-live-contract.mjs` (single target or `--env-matrix prod,beta`) |
| **`.github/workflows/schema-drift.yml`** | Daily `02:30 UTC` | `target_env` (`prod` \| `beta`) | `schema-drift-detector.test.mjs`, `detect-schema-drift.mjs --internal --markdown` | `detect-schema-drift.mjs --live-openapi ... --live-mcp ... --fail-on-drift` |

### Security Hardening Invariants (Tested by `tests/contract-workflows.test.mjs`)

- **Least Privilege:** `permissions: contents: read` at both top-level and job-level; no `id-token`, no `issues`, no `pull_request_target`.
- **Supply-Chain Pinning:** Every `uses:` action is pinned to a **40-character commit SHA**; `actions/checkout` enforces `persist-credentials: false`.
- **Zero Script Injection:** Zero `${{ ... }}` expressions inside any `run:` block; all inputs and secrets pass exclusively through `env:`.
- **Strict Host Allowlist:** Live steps only permit `https://api.dos.ai` and `https://beta-api.dos.ai` (no custom ports or credentials in URLs).
- **Gated Scheduled Live Runs:** Scheduled live Production checks remain safely gated until repository variable `ENABLE_LIVE_CONTRACT_SMOKE=true` is enabled; `DOS_SMOKE_API_KEY` is passed only via `env: DOS_API_KEY` and never printed.

---

## Related Guides

- [Production Observability & OpenTelemetry](observability.md)
- [Pre-Commit Citation Audit Hook](pre-commit.md)
- [Multi-Registry SDK Publishing](PUBLISHING.md)
