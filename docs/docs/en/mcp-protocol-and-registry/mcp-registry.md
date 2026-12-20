# Official MCP Registry Guide

> **Language / Ngôn ngữ:** English | [Tiếng Việt](/broken/pages/M4jJIbIn3gWyV8GIrh7E)

This guide explains how `DOS/Luat` validates [`server.json`](../../../../server.json) against the **Official MCP Registry (`registry.modelcontextprotocol.io`)** `2025-12-11` specification, how to configure namespace ownership (`ai.dos/law` via DNS TXT or `io.github.DOS/luat` via GitHub OIDC), and how to run dry-run vs. live publishes safely via GitHub Actions.

***

## 1. Registry Manifest (`server.json`) & Contract Invariants

The root [`server.json`](../../../../server.json) describes DOS Legal Core for both remote Streamable HTTP clients and local `@dos.ai/law` stdio proxy users:

| Field                                                          | Required Value / Contract                                                                                                      | Notes                                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `$schema`                                                      | `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`                                                 | Official MCP Registry `2025-12-11` schema                                                                        |
| `name`                                                         | `ai.dos/law` _(or `io.github.DOS/luat` for zero-DNS GitHub OIDC)_                                                              | Reverse-DNS `<namespace>/<server>` with single `/`                                                               |
| `version` & `packages[0].version`                              | Exact parity with `sdks/typescript/package.json` & `sdks/python/pyproject.toml`                                                | Must be a specific SemVer (never `latest` or ranges)                                                             |
| `repository`                                                   | `url`: `https://github.com/DOS/Luat`, `source`: `github`, `id`: `"1490171432"`                                                 | Immutable GitHub repository ID for anti-resurrection verification                                                |
| `remotes[0]`                                                   | `type`: `streamable-http`, `url`: `https://api.dos.ai/mcp/law`                                                                 | Headers require templated secret `Authorization` (`Bearer {dos_api_key}`) and `MCP-Protocol-Version: 2025-03-26` |
| `packages[0]`                                                  | `registryType`: `npm`, `registryBaseUrl`: `https://registry.npmjs.org`, `identifier`: `@dos.ai/law`, `transport.type`: `stdio` | Uses `DOS_API_KEY` (`isSecret: true`, placeholder `dos_sk_...`) and `dos-law-check mcp-proxy`                    |
| `_meta["io.modelcontextprotocol.registry/publisher-provided"]` | `protocolVersion: "2025-03-26"`, compact JSON `<= 4096` bytes                                                                  | Only the `publisher-provided` extension key is preserved by the Official Registry                                |

***

## 2. Offline Validation & Unit Tests

Run the offline contract validator (Node.js 22+, zero external dependencies, zero network calls) and test suite locally before pushing or publishing:

```bash
# 1. Human-readable offline validation (canonical ai.dos/law contract)
node scripts/validate-mcp-registry.mjs

# 1b. Allow zero-DNS GitHub OIDC namespace (io.github.DOS/luat) as well
node scripts/validate-mcp-registry.mjs --allow-github-namespace

# 1c. Strictly require "mcpName" in sdks/typescript/package.json (enforced during live publish)
node scripts/validate-mcp-registry.mjs --allow-github-namespace --require-mcp-name

# 2. Machine-readable JSON output
node scripts/validate-mcp-registry.mjs --json

# 3. Offline unit tests (server.json contract + workflow safety checks)
node --test tests/mcp-registry.test.mjs

# 4. Repository-wide spec & Closed-Core boundary checks
node scripts/validate-specs.mjs
node scripts/build-docs-site.mjs --check
```

### Exit Codes (`scripts/validate-mcp-registry.mjs`)

| Exit Code | Meaning                                                                                |
| --------- | -------------------------------------------------------------------------------------- |
| `0`       | All `2025-12-11` schema, cross-SDK version parity, protocol, and hygiene checks passed |
| `1`       | Contract, version mismatch, retired host, secret hygiene, or size limit violation      |
| `2`       | CLI usage error, missing file, or invalid JSON/TOML syntax                             |

When installing the pinned `mcp-publisher` CLI locally, you can also run online schema/semantic validation against the Official Registry API without publishing:

```bash
mcp-publisher validate server.json
```

***

## 3. Choosing a Namespace & Verification Method

The Official MCP Registry enforces namespace ownership before accepting any publish:

| Namespace                                         | Auth Method                               | GitHub Secret Needed?                | DNS Change Needed?             | Best For                                                      |
| ------------------------------------------------- | ----------------------------------------- | ------------------------------------ | ------------------------------ | ------------------------------------------------------------- |
| **`ai.dos/law`** _(current `server.json`)_        | `mcp-publisher login dns --domain dos.ai` | Yes (`MCP_PRIVATE_KEY`)              | Yes (apex `dos.ai` TXT record) | Canonical DOS brand namespace (`ai.dos/law`)                  |
| **`io.github.DOS/luat`** _(zero-DNS alternative)_ | `mcp-publisher login github-oidc`         | **No** (short-lived GitHub OIDC JWT) | **No**                         | Zero-secret, zero-DNS publishing straight from GitHub Actions |

### Option A: `ai.dos/law` via DNS TXT Verification on `dos.ai`

[`server.json`](../../../../server.json) currently declares `"name": "ai.dos/law"`. Publishing under `ai.dos/*` requires cryptographic proof of ownership for `dos.ai`:

1.  **Generate an Ed25519 keypair** (requires OpenSSL 3.0+; on macOS use Homebrew OpenSSL `/opt/homebrew/opt/openssl@3/bin/openssl` instead of system LibreSSL):

    ```bash
    openssl genpkey -algorithm Ed25519 -out dos-mcp-key.pem
    PUBLIC_KEY="$(openssl pkey -in dos-mcp-key.pem -pubout -outform DER | tail -c 32 | base64)"
    echo "dos.ai. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
    ```
2. **Publish the TXT record on the apex domain `dos.ai`:**
   * Add the `TXT` record at the **apex** (`dos.ai` / `@`), **never** under a subdomain selector such as `_mcp-auth.dos.ai` or `_mcp-registry.dos.ai`.
   * Record value: `v=MCPv1; k=ed25519; p=<BASE64_PUBLIC_KEY>`.
   *   Verify DNS propagation:

       ```bash
       dig TXT dos.ai +short
       ```
3. **Store the 64-character hex private key as a GitHub Actions secret:**
   *   Extract the hex private key (do not commit `dos-mcp-key.pem` or the hex key to Git, and delete local key files once stored):

       ```bash
       openssl pkey -in dos-mcp-key.pem -noout -text | sed -n '/priv:/,/pub:/p' | sed '1d;$d' | tr -d ' :\n'
       ```
   * Save that 64-char hex key in GitHub repository **Settings -> Environments -> `mcp-registry-publish` -> Environment secrets** as **`MCP_PRIVATE_KEY`** (restrict the **`mcp-registry-publish`** environment to the `main` branch with required reviewers; `.github/workflows/mcp-registry-publish.yml` binds its `publish` job to `environment: mcp-registry-publish` and `github.ref == 'refs/heads/main'`).
   *   In GitHub Actions, `.github/workflows/mcp-registry-publish.yml` passes `MCP_PRIVATE_KEY` via environment variable to:

       ```bash
       mcp-publisher login dns --domain dos.ai
       ```

> **Alternative HTTP proof:** Instead of DNS TXT, `mcp-publisher login http --domain dos.ai` reads `https://dos.ai/.well-known/mcp-registry-auth` (`200 OK`, plain text `v=MCPv1; k=ed25519; p=<BASE64_PUBLIC_KEY>`, no redirects, reachable from Google Cloud).

### Option B: `io.github.DOS/luat` via GitHub OIDC (Zero-DNS Alternative)

If you prefer **zero DNS records and zero long-lived secrets**, publish under the GitHub organization namespace **`io.github.DOS/luat`**:

1. **Why OIDC works without secrets:** With `permissions: { id-token: write, contents: read }`, `.github/workflows/mcp-registry-publish.yml` calls `mcp-publisher login github-oidc`, which mints a short-lived GitHub Actions OIDC JWT (`aud=https://registry.modelcontextprotocol.io`) bound to `DOS/Luat`.
2. **Note on interactive CLI:** `mcp-publisher login github` (interactive device flow) currently grants personal `io.github.<username>/*` namespaces only and cannot verify organization ownership (upstream issue `#1468`). For `io.github.DOS/*`, always use GitHub Actions **`github-oidc`** (or a `read:org` PAT via `--token` for manual emergency runs).
3. **Changes required if switching from `ai.dos/law` to `io.github.DOS/luat`:**
   * Update `"name"` in `server.json` (and `scripts/validate-specs.mjs` / docs references expecting `ai.dos/law`; `scripts/validate-mcp-registry.mjs` accepts `io.github.DOS/luat` when invoked with `--allow-github-namespace`, as configured in `.github/workflows/mcp-registry-publish.yml`) to `"io.github.DOS/luat"`.
   * Update `"mcpName"` in `sdks/typescript/package.json` to `"io.github.DOS/luat"` and publish `@dos.ai/law` to npm before dispatching the registry workflow.

***

## 4. Prerequisite: npm Package Ownership Verification (`@dos.ai/law`)

Because `server.json` references npm package `@dos.ai/law`, the Official MCP Registry validates two live facts on `https://registry.npmjs.org` during `mcp-publisher publish`:

1. **`@dos.ai/law` is already published** at the exact version declared in `server.json` (`0.8.0`).
2.  **Its `package.json` declares `"mcpName"`** matching `server.json`'s `"name"`:

    ```json
    {
      "name": "@dos.ai/law",
      "version": "0.8.0",
      "mcpName": "ai.dos/law"
    }
    ```

> **Note:** [`sdks/typescript/package.json`](../../../../sdks/typescript/package.json) declares `"mcpName": "ai.dos/law"` (enforced in CI via `--require-mcp-name`). Ensure `@dos.ai/law@0.8.0` (with `"mcpName"`) is published on npm before running live publish so `.github/workflows/mcp-registry-publish.yml` does not block early before consuming an OIDC/registry token.

***

## 5. Enabling `ENABLE_MCP_REGISTRY_PUBLISH` & Triggering Dry-Run vs. Live Publish

[`.github/workflows/mcp-registry-publish.yml`](../../../../.github/workflows/mcp-registry-publish.yml) is **strictly opt-in**:

* **Trigger:** `workflow_dispatch` **only** (never runs on `push` or `pull_request`).
* **Default mode:** `dry_run` input defaults to `true`.
* **Two-key + branch live publish gate:** The `publish` job is bound to the `mcp-registry-publish` environment and only executes on `main` when **all** conditions hold: `inputs.dry_run == false && vars.ENABLE_MCP_REGISTRY_PUBLISH == 'true' && github.ref == 'refs/heads/main'`.
* **Supply-chain verification:** Downloads pinned `mcp-publisher` `v1.8.34` and checks its exact SHA-256 digest via `sha256sum -c -` before executing.

### Step 1: Run a Dry-Run (Safe Anytime)

Via GitHub UI (**Actions -> Publish to Official MCP Registry -> Run workflow**, keeping `dry_run` checked) or `gh` CLI:

```bash
gh workflow run mcp-registry-publish.yml --repo DOS/Luat --ref main -f dry_run=true
```

This runs `node scripts/validate-mcp-registry.mjs` and `node --test tests/mcp-registry.test.mjs` with read-only permissions (`contents: read`) and skips the `publish` job.

### Step 2: Enable the Repository Variable & Credentials

1. Open **Settings -> Secrets and variables -> Actions -> Variables** on `DOS/Luat` and create:
   * **`ENABLE_MCP_REGISTRY_PUBLISH`** = `true` _(Or via CLI: `gh variable set ENABLE_MCP_REGISTRY_PUBLISH --body "true" --repo DOS/Luat`)_
2. Ensure namespace credentials match `server.json`:
   * For `ai.dos/law`: verify apex TXT record on `dos.ai` and store `MCP_PRIVATE_KEY` in the **`mcp-registry-publish`** GitHub Environment secrets (restricted to `main`).
   * For `io.github.DOS/luat`: no secret needed (`github-oidc` uses `id-token: write` inside the `mcp-registry-publish` environment).
3. Confirm `@dos.ai/law` at the matching version is already published on `https://registry.npmjs.org` with `"mcpName"` matching `server.json`.

### Step 3: Trigger a Live Publish

Via GitHub UI (uncheck **`dry_run`**) or `gh` CLI:

```bash
gh workflow run mcp-registry-publish.yml --repo DOS/Luat --ref main -f dry_run=false
```

### Step 4: Verify the Live Registry Entry

Once the workflow completes, query the Official MCP Registry API:

```bash
curl -fsSL "https://registry.modelcontextprotocol.io/v0.1/servers/ai.dos%2Flaw/versions/latest"
# Or search listings:
curl -fsSL "https://registry.modelcontextprotocol.io/v0.1/servers?search=ai.dos/law&version=latest"
```

If a transient network error occurred after the registry accepted a write, rerun `mcp-publisher publish --skip-existing server.json` for an identical active version; for any changed payload, bump the SDK and `server.json` versions together first.
