# Multi-Registry Publishing Guide

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./vi/PUBLISHING.md)

This guide documents the one-time setup, OIDC / secret configuration, GitHub Environments, opt-in repository variables, and release procedure for all **9 publication channels** of `DOS/Luat` (**8 SDK package registries + the Official MCP Registry**).

All automated publishing jobs in [`.github/workflows/release.yml`](../.github/workflows/release.yml) and [`.github/workflows/mcp-registry-publish.yml`](../.github/workflows/mcp-registry-publish.yml) are **strictly opt-in** (disabled by default) and prefer **keyless OIDC Trusted Publishing** wherever the target registry supports it.

> **Rollout Status Note:** All 9 channels are wired in workflows today: Channels 1–2 (`npm`, `PyPI`) and Channels 4–8 (`NuGet.org`, `crates.io`, `Maven Central Portal`, `Packagist`, `RubyGems.org`) are wired as strictly opt-in jobs in `.github/workflows/release.yml`, Channel 3 (`Go Module Proxy`) is tag-driven (`sdks/go/v<ver>`), and Channel 9 (`Official MCP Registry`) is wired in `.github/workflows/mcp-registry-publish.yml`. Note that `publish-npm` and `publish-pypi` in `release.yml` do not yet declare `environment:` (see §3.1–3.2 before registering Trusted Publishers with an environment name), whereas `publish-nuget`, `publish-crates`, `publish-maven`, `publish-packagist`, and `publish-rubygems` bind directly to their dedicated GitHub Environments.

---

## 1. Publication Channels Matrix

| # | Channel | Package / Identifier | Source Directory | Status | Auth Method | Target GitHub Environment | Opt-In Repo Variable | Secrets / Extra Variables |
|---|---|---|---|---|---|---|---|---|
| 1 | **npm** | `@dos.ai/law` | `sdks/typescript` | Wired in `release.yml` *(env pending)* | Keyless OIDC Trusted Publishing (`npm >= 11.5.1`) | `npm-publish` | `ENABLE_REGISTRY_PUBLISH=true` | None (keyless OIDC) |
| 2 | **PyPI** | `dos-law` | `sdks/python` | Wired in `release.yml` *(env pending)* | Keyless OIDC Trusted Publishing (`pypa/gh-action-pypi-publish@release/v1`) | `pypi-publish` | `ENABLE_REGISTRY_PUBLISH=true` | None (keyless OIDC) |
| 3 | **Go Module Proxy** | `github.com/DOS/Luat/sdks/go` | `sdks/go` | Active (tag-driven) | Git tag `sdks/go/v<ver>` (public VCS) | None | None (tag-driven) | None |
| 4 | **NuGet.org** | `Dos.Law` | `sdks/dotnet` | Wired in `release.yml` | Keyless OIDC (`NuGet/login@v1`) or API key fallback | `nuget-publish` | `ENABLE_NUGET_PUBLISH=true` | `NUGET_USER` (var, for OIDC) or `NUGET_API_KEY` (secret fallback) |
| 5 | **crates.io** | `dos-law` | `sdks/rust` | Wired in `release.yml` | Keyless OIDC (`rust-lang/crates-io-auth-action@v1`) or token fallback | `crates-publish` | `ENABLE_CRATES_PUBLISH=true` | None for OIDC, or `CARGO_REGISTRY_TOKEN` (secret fallback) |
| 6 | **Maven Central Portal** | `ai.dos:dos-law` | `sdks/java` | Wired in `release.yml` | Central Portal User Token + GPG signing | `maven-central-publish` | `ENABLE_MAVEN_PUBLISH=true` | `MAVEN_CENTRAL_USERNAME`, `MAVEN_CENTRAL_PASSWORD`, `MAVEN_GPG_PRIVATE_KEY`, `MAVEN_GPG_PASSPHRASE` |
| 7 | **Packagist** | `dos-ai/law` | `sdks/php` | Wired in `release.yml` | `git subtree split --prefix=sdks/php` to mirror repo + webhook | `packagist-publish` | `ENABLE_PACKAGIST_PUBLISH=true` | `PACKAGIST_SPLIT_REPO` (var), `PACKAGIST_MIRROR_TOKEN` (secret), optional `PACKAGIST_USERNAME`/`PACKAGIST_API_TOKEN` |
| 8 | **RubyGems.org** | `dos-law` | `sdks/ruby` | Wired in `release.yml` | Keyless OIDC (`rubygems/configure-rubygems-credentials@v1`) or API key fallback | `rubygems-publish` | `ENABLE_RUBYGEMS_PUBLISH=true` | None for OIDC, or `RUBYGEMS_API_KEY` (secret fallback) |
| 9 | **Official MCP Registry** | `ai.dos/law` | `server.json` | Wired in `mcp-registry-publish.yml` | Apex `dos.ai` DNS Ed25519 TXT + `mcp-registry-publish.yml` | `mcp-registry-publish` | `ENABLE_MCP_REGISTRY_PUBLISH=true` | `MCP_PRIVATE_KEY` (secret; none if using `io.github.DOS/luat` OIDC) |

---

## 2. GitHub Environments & Security Baseline

Create dedicated GitHub Environments under **`DOS/Luat` -> Settings -> Environments** matching the target workflow contract:

- `npm-publish`
- `pypi-publish`
- `nuget-publish`
- `crates-publish`
- `maven-central-publish`
- `packagist-publish`
- `rubygems-publish`
- `mcp-registry-publish` *(currently bound in `.github/workflows/mcp-registry-publish.yml`)*

Recommended protection rules for every publish environment:

1. **Deployment branches and tags:**
   - For tag-triggered SDK releases (`release.yml`): allow only release tag pattern `v*`.
   - For `mcp-registry-publish` (`mcp-registry-publish.yml`): allow only the `main` branch (`refs/heads/main`).
2. **Required reviewers:** Add at least one repository maintainer so production registry publishes require explicit approval (or keep automatic only on protected release tags).
3. **Least-privilege permissions:** Every job declares minimal `permissions` (`contents: read`, plus `id-token: write` only on OIDC jobs). Never share long-lived secrets across environments.

> **Important OIDC Environment Alignment:** OIDC Trusted Publishers strictly match the `environment` claim in the GitHub Actions JWT. Only set an **Environment name** in a registry's Trusted Publisher policy **after** the corresponding job in `.github/workflows/release.yml` declares `environment: <name>`; otherwise leave the registry's Environment field blank so OIDC authentication succeeds.

---

## 3. Channel-by-Channel Setup

### 3.1 npm (`@dos.ai/law`)

- **Manifest:** [`sdks/typescript/package.json`](../sdks/typescript/package.json) (`"name": "@dos.ai/law"`, `"mcpName": "ai.dos/law"`, `"publishConfig": { "access": "public" }`).
- **Workflow job:** `publish-npm` in [`.github/workflows/release.yml`](../.github/workflows/release.yml) *(wired today)*.
- **Auth:** Keyless OIDC Trusted Publishing (`permissions: { id-token: write, contents: read }`, `NODE_AUTH_TOKEN: ""`, `npm >= 11.5.1`, `npm publish --provenance --access public`).
- **Target environment:** `npm-publish` *(leave blank in npm Trusted Publisher until `environment: npm-publish` is added to `publish-npm` in `release.yml`)*
- **Opt-in variable:** `ENABLE_REGISTRY_PUBLISH=true`

**One-time setup:**

1. Ensure the `@dos.ai` scope exists on [npmjs.com](https://www.npmjs.com/) and publish the initial package version (or reserve `@dos.ai/law` if creating the Trusted Publisher for the first time).
2. In npm package **Settings -> Publishing access / Trusted Publisher**, add a GitHub Actions publisher:
   - **Organization / Owner:** `DOS`
   - **Repository:** `Luat`
   - **Workflow filename:** `release.yml`
   - **Environment name:** *(leave blank for current `release.yml`; set to `npm-publish` once `environment: npm-publish` is declared on `publish-npm`)*
3. Set repository variable:
   ```bash
   gh variable set ENABLE_REGISTRY_PUBLISH --body "true" --repo DOS/Luat
   ```

> **Note:** `@dos.ai/law` must be live on `https://registry.npmjs.org` with `"mcpName": "ai.dos/law"` **before** publishing to the Official MCP Registry (Channel 9).

---

### 3.2 PyPI (`dos-law`)

- **Manifest:** [`sdks/python/pyproject.toml`](../sdks/python/pyproject.toml) (`name = "dos-law"`, zero runtime dependencies, `requires-python = ">=3.11"`).
- **Workflow job:** `publish-pypi` in [`.github/workflows/release.yml`](../.github/workflows/release.yml) using `pypa/gh-action-pypi-publish@release/v1` *(wired today)*.
- **Auth:** Keyless OIDC Trusted Publishing (`permissions: { id-token: write, contents: read }`).
- **Target environment:** `pypi-publish` *(leave blank in PyPI Trusted Publisher until `environment: pypi-publish` is added to `publish-pypi` in `release.yml`)*
- **Opt-in variable:** `ENABLE_REGISTRY_PUBLISH=true`

**One-time setup:**

1. Sign in to [pypi.org](https://pypi.org/) -> **Your account -> Publishing -> Add a new pending publisher** (or **Manage -> Publishing** on existing `dos-law`):
   - **PyPI Project Name:** `dos-law`
   - **Owner:** `DOS`
   - **Repository name:** `Luat`
   - **Workflow name:** `release.yml`
   - **Environment name:** *(leave blank for current `release.yml`; set to `pypi-publish` once `environment: pypi-publish` is declared on `publish-pypi`)*
2. Ensure repository variable `ENABLE_REGISTRY_PUBLISH=true` is set (shared with npm).

---

### 3.3 Go Module Proxy (`github.com/DOS/Luat/sdks/go`)

- **Manifest:** [`sdks/go/go.mod`](../sdks/go/go.mod) (`module github.com/DOS/Luat/sdks/go`, `go 1.22`, zero external dependencies).
- **Auth:** None (public Git repository + SemVer subdirectory tag).
- **Environment / Opt-in variable:** None required.

**Release tagging & proxy indexing:**

Go modules living in a monorepo subdirectory require a path-prefixed SemVer tag `sdks/go/v<ver>` alongside the root release tag `v<ver>`:

```bash
git tag -a sdks/go/v0.56.0 -m "Release Go SDK v0.56.0"
git push origin sdks/go/v0.56.0
```

Warm the official Go Module Proxy (`proxy.golang.org`) and `pkg.go.dev` immediately after pushing the tag:

```bash
GOPROXY=https://proxy.golang.org go list -m github.com/DOS/Luat/sdks/go@v0.56.0
# Or via HTTP (note Go module path case-encoding: uppercase letters become !<lower>):
curl -fsSL "https://proxy.golang.org/github.com/!d!o!s/!luat/sdks/go/@v/v0.56.0.info"
```

---

### 3.4 NuGet.org (`Dos.Law`)

- **Manifest:** [`sdks/dotnet/src/Dos.Law/Dos.Law.csproj`](../sdks/dotnet/src/Dos.Law/Dos.Law.csproj) (`PackageId: Dos.Law`, `TargetFramework: net8.0`, `PackageLicenseExpression: Apache-2.0`, zero third-party dependencies).
- **Status:** Wired in `.github/workflows/release.yml` (`publish-nuget`).
- **Auth:** Keyless OIDC via `NuGet/login@v1` (recommended) or `NUGET_API_KEY` secret fallback.
- **Target environment:** `nuget-publish`
- **Target opt-in variable:** `ENABLE_NUGET_PUBLISH=true`

**One-time setup (Keyless OIDC — Recommended):**

1. Sign in to [nuget.org](https://www.nuget.org/) -> **Account -> Trusted Publishing -> Add Policy**:
   - **Repository Owner:** `DOS`
   - **Repository:** `Luat`
   - **Workflow File:** `release.yml`
   - **Environment:** `nuget-publish`
2. Store your NuGet.org profile username in the `nuget-publish` environment variable `NUGET_USER` (used by `NuGet/login@v1` with `user: ${{ vars.NUGET_USER }}` to mint a short-lived push API key via OIDC).
3. **Optional API Key fallback:** If Trusted Publishing is not yet enabled on the NuGet account, generate a push-only API key scoped strictly to `Dos.Law` (`Push new packages and package versions`) and save it as `NUGET_API_KEY` in the `nuget-publish` environment secrets.
4. Once the `publish-nuget` job is wired in `release.yml`, enable the opt-in variable:
   ```bash
   gh variable set ENABLE_NUGET_PUBLISH --body "true" --repo DOS/Luat
   ```

**Pack and push command (used for manual publishing and the target `publish-nuget` job):**

```bash
dotnet pack sdks/dotnet/src/Dos.Law/Dos.Law.csproj -c Release -o release-artifacts/nuget
dotnet nuget push "release-artifacts/nuget/*.nupkg" \
  --source https://api.nuget.org/v3/index.json \
  --api-key "${NUGET_API_KEY}" \
  --skip-duplicate
```

---

### 3.5 crates.io (`dos-law`)

- **Manifest:** [`sdks/rust/Cargo.toml`](../sdks/rust/Cargo.toml) (`name = "dos-law"`, `rust-version = "1.75"`, `license = "Apache-2.0"`, zero external dependencies).
- **Status:** Wired in `.github/workflows/release.yml` (`publish-crates`).
- **Auth:** Keyless OIDC via `rust-lang/crates-io-auth-action@v1` (recommended) or `CARGO_REGISTRY_TOKEN` secret fallback.
- **Target environment:** `crates-publish`
- **Target opt-in variable:** `ENABLE_CRATES_PUBLISH=true`

**One-time setup (Keyless OIDC — Recommended):**

1. Sign in to [crates.io](https://crates.io/) with GitHub. For the very first release (if `dos-law` does not yet exist on crates.io), either configure a pending Trusted Publishing policy or perform the initial `cargo publish` with a short-lived scoped token (`publish-new` + `publish-update`).
2. In **crate Settings -> Trusted Publishing -> Add**, configure:
   - **Publisher:** GitHub
   - **Repository Owner:** `DOS`
   - **Repository Name:** `Luat`
   - **Workflow Filename:** `release.yml`
   - **Environment:** `crates-publish`
3. In the target `publish-crates` job, `rust-lang/crates-io-auth-action@v1` exchanges the GitHub OIDC token (`permissions: { id-token: write, contents: read }`) for a temporary `CARGO_REGISTRY_TOKEN` and revokes it automatically after the job finishes.
4. **Optional token fallback:** If using a scoped API token instead of OIDC, create a `publish-update` token scoped to `dos-law` and save it as `CARGO_REGISTRY_TOKEN` in the `crates-publish` environment secrets.
5. Once the `publish-crates` job is wired in `release.yml`, enable the opt-in variable:
   ```bash
   gh variable set ENABLE_CRATES_PUBLISH --body "true" --repo DOS/Luat
   ```

---

### 3.6 Maven Central Portal (`ai.dos:dos-law`)

- **Manifest:** [`sdks/java/pom.xml`](../sdks/java/pom.xml) (`groupId: ai.dos`, `artifactId: dos-law`, Java 17+, `Apache-2.0`, zero third-party dependencies).
- **Status:** Wired in `.github/workflows/release.yml` (`publish-maven`).
- **Auth:** Sonatype Central Portal User Token + GPG artifact signing (`central.sonatype.com`).
- **Target environment:** `maven-central-publish`
- **Target opt-in variable:** `ENABLE_MAVEN_PUBLISH=true`

**One-time setup:**

1. **Verify the `ai.dos` namespace on Central Portal:**
   - Sign in to [central.sonatype.com](https://central.sonatype.com/) -> **Namespaces -> Add Namespace** -> enter `ai.dos`.
   - Add the verification `TXT` record issued by Central Portal to the `dos.ai` DNS zone and click **Verify Namespace**.
2. **Generate a Central Portal User Token:**
   - Go to **Account -> View Account -> Generate User Token**.
   - Store the generated credentials in the `maven-central-publish` environment secrets:
     - `MAVEN_CENTRAL_USERNAME`
     - `MAVEN_CENTRAL_PASSWORD`
3. **Create and publish a GPG signing key:**
   - Generate a dedicated release RSA 4096 / Ed25519 GPG keypair and upload the **public** key to `keys.openpgp.org`, `keyserver.ubuntu.com`, and `pgp.mit.edu`.
   - Export the ASCII-armored private key (`gpg --armor --export-secret-keys <KEY_ID>`) and store in the `maven-central-publish` environment secrets:
     - `MAVEN_GPG_PRIVATE_KEY`
     - `MAVEN_GPG_PASSPHRASE`
4. **Maven Central requirements:** Every deployment bundle must include `.jar`, `-sources.jar`, `-javadoc.jar`, `.pom`, GPG `.asc` signatures, and `.md5`/`.sha1` checksums (handled offline via `node scripts/pack-java-bundle.mjs --sign --portal-zip ...` in `publish-maven`).
5. Once the `publish-maven` job is wired in `release.yml`, enable the opt-in variable:
   ```bash
   gh variable set ENABLE_MAVEN_PUBLISH --body "true" --repo DOS/Luat
   ```

---

### 3.7 Packagist (`dos-ai/law`)

- **Manifest:** [`sdks/php/composer.json`](../sdks/php/composer.json) (`"name": "dos-ai/law"`, `"license": "Apache-2.0"`, PHP `>= 8.2`, `"bin": ["bin/dos-law-check"]`, zero third-party runtime dependencies).
- **Status:** Wired in `.github/workflows/release.yml` (`publish-packagist`).
- **Why subtree-split mirror:** Packagist requires `composer.json` at the **repository root**, whereas `DOS/Luat` hosts the PHP SDK at `sdks/php/`. Note that `sdks/php/composer.json` intentionally **omits `"version"`** (Packagist derives SemVer versions from Git tags) and sets `"archive": { "exclude": ["/tests", "/bin/conformance.php"] }` so Composer dist archives stay minimal. Keep `sdks/php/src/Version.php` (`SDK_VERSION`) aligned with the Git tag on every release.
- **Auth:** `git subtree split --prefix=sdks/php` pushed to a read-only mirror repository + Packagist GitHub App / webhook.
- **Target environment:** `packagist-publish`
- **Target opt-in variable:** `ENABLE_PACKAGIST_PUBLISH=true`
- **Repository variable:** `PACKAGIST_SPLIT_REPO` (for example, `DOS/luat-php`)

**One-time setup:**

1. **Create the public read-only mirror repository** under the `DOS` organization (e.g., `DOS/luat-php`) with a short README pointing contributors to `https://github.com/DOS/Luat` for issues and PRs.
2. **Configure push credentials** in the `packagist-publish` GitHub Environment:
   - **Option A (SSH Deploy Key — recommended):** Add a dedicated SSH Deploy Key with write access to `DOS/luat-php` only, and store the private key as `PACKAGIST_DEPLOY_KEY`.
   - **Option B (Fine-grained PAT):** Create a fine-grained PAT scoped strictly to `Contents: Read and write` on `DOS/luat-php`, and store it as `PACKAGIST_MIRROR_TOKEN`.
3. **Register `dos-ai/law` on Packagist:**
   - Sign in to [packagist.org](https://packagist.org/) -> **Submit** -> enter `https://github.com/DOS/luat-php`.
   - Install the official **Packagist GitHub App** (or configure the Packagist webhook) on `DOS/luat-php` so every pushed tag `v<ver>` automatically triggers a Packagist metadata refresh.
4. Once the `publish-packagist` job is wired in `release.yml`, set the repository variables:
   ```bash
   gh variable set PACKAGIST_SPLIT_REPO --body "DOS/luat-php" --repo DOS/Luat
   gh variable set ENABLE_PACKAGIST_PUBLISH --body "true" --repo DOS/Luat
   ```

**Safe subtree-split push procedure (keeps tokens off URLs and avoids force-overwriting existing tags):**

```bash
TAG="${GITHUB_REF_NAME}" # e.g. v0.56.0
SPLIT_SHA="$(git subtree split --prefix=sdks/php HEAD)"

# Option A: SSH Deploy Key (PACKAGIST_DEPLOY_KEY written to a 0600 temp file)
MIRROR_URL="git@github.com:${PACKAGIST_SPLIT_REPO}.git"
GIT_SSH_COMMAND="ssh -i ${DEPLOY_KEY_PATH} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" \
  git push "${MIRROR_URL}" "${SPLIT_SHA}:refs/heads/main"
if ! GIT_SSH_COMMAND="ssh -i ${DEPLOY_KEY_PATH} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" \
  git ls-remote --exit-code --tags "${MIRROR_URL}" "refs/tags/${TAG}" >/dev/null 2>&1; then
  GIT_SSH_COMMAND="ssh -i ${DEPLOY_KEY_PATH} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" \
    git push "${MIRROR_URL}" "${SPLIT_SHA}:refs/tags/${TAG}"
fi

# Option B: Fine-grained PAT via HTTP Authorization header (never embedded in remote URL)
# AUTH_HEADER="AUTHORIZATION: basic $(printf 'x-access-token:%s' "${PACKAGIST_MIRROR_TOKEN}" | base64 | tr -d '\n')"
# git -c "http.https://github.com/.extraheader=${AUTH_HEADER}" push "https://github.com/${PACKAGIST_SPLIT_REPO}.git" "${SPLIT_SHA}:refs/heads/main"
# git -c "http.https://github.com/.extraheader=${AUTH_HEADER}" ls-remote --exit-code --tags "https://github.com/${PACKAGIST_SPLIT_REPO}.git" "refs/tags/${TAG}" >/dev/null 2>&1 \
#   || git -c "http.https://github.com/.extraheader=${AUTH_HEADER}" push "https://github.com/${PACKAGIST_SPLIT_REPO}.git" "${SPLIT_SHA}:refs/tags/${TAG}"
```

---

### 3.8 RubyGems.org (`dos-law`)

- **Manifest:** [`sdks/ruby/dos-law.gemspec`](../sdks/ruby/dos-law.gemspec) & [`sdks/ruby/lib/dos_law/version.rb`](../sdks/ruby/lib/dos_law/version.rb) (`name = "dos-law"`, `required_ruby_version = ">= 3.2.0"`, `license = "Apache-2.0"`, zero runtime dependencies, `rubygems_mfa_required = "true"`).
- **Status:** Wired in `.github/workflows/release.yml` (`publish-rubygems`; gem artifact `dos-law-<ver>.gem` attached to GitHub Release).
- **Auth:** Keyless OIDC via `rubygems/configure-rubygems-credentials@v1` (recommended) or `RUBYGEMS_API_KEY` secret fallback.
- **Target environment:** `rubygems-publish`
- **Target opt-in variable:** `ENABLE_RUBYGEMS_PUBLISH=true`

**One-time setup (Keyless OIDC — Recommended):**

1. Sign in to [rubygems.org](https://rubygems.org/) -> **Trusted Publishing** -> add a GitHub Actions publisher for `dos-law`:
   - **Repository Owner:** `DOS`
   - **Repository Name:** `Luat`
   - **Workflow Filename:** `release.yml`
   - **Environment:** `rubygems-publish`
2. **Optional API key fallback:** Generate a scoped `push_rubygem` API key on RubyGems.org and store it as `RUBYGEMS_API_KEY` in the `rubygems-publish` environment secrets.
3. Enable the opt-in variable:
   ```bash
   gh variable set ENABLE_RUBYGEMS_PUBLISH --body "true" --repo DOS/Luat
   ```

**Build and push command (used for manual publishing and the `publish-rubygems` job):**

```bash
(cd sdks/ruby && gem build dos-law.gemspec -o "../../release-artifacts/ruby/dos-law-0.56.0.gem")
gem push release-artifacts/ruby/dos-law-0.56.0.gem
```

---

### 3.9 Official MCP Registry (`ai.dos/law`)

- **Manifest:** [`server.json`](../server.json) (`"name": "ai.dos/law"`, Official MCP Registry `2025-12-11` schema).
- **Workflow:** [`.github/workflows/mcp-registry-publish.yml`](../.github/workflows/mcp-registry-publish.yml) (`workflow_dispatch` only; `dry_run` defaults to `true`, *wired today*).
- **Auth:** Apex `dos.ai` DNS Ed25519 `TXT` record + `MCP_PRIVATE_KEY` secret (or zero-DNS GitHub OIDC if switching to `io.github.DOS/luat`).
- **Environment:** `mcp-registry-publish` (restricted to `refs/heads/main`).
- **Opt-in variable:** `ENABLE_MCP_REGISTRY_PUBLISH=true`

**One-time setup (summary — see [`docs/mcp-registry.md`](./mcp-registry.md) for full details):**

1. Generate an Ed25519 keypair (OpenSSL 3.0+) and publish the apex DNS `TXT` record on `dos.ai`:
   ```text
   dos.ai. IN TXT "v=MCPv1; k=ed25519; p=<BASE64_PUBLIC_KEY>"
   ```
2. Store the 64-character hex private key as `MCP_PRIVATE_KEY` in **Settings -> Environments -> `mcp-registry-publish` -> Environment secrets**.
3. Enable the opt-in variable:
   ```bash
   gh variable set ENABLE_MCP_REGISTRY_PUBLISH --body "true" --repo DOS/Luat
   ```
4. Verify `@dos.ai/law` at the exact version in `server.json` is already live on `https://registry.npmjs.org` with `"mcpName": "ai.dos/law"`.
5. Run a safe dry-run first, then trigger live publish from `main`:
   ```bash
   gh workflow run mcp-registry-publish.yml --repo DOS/Luat --ref main -f dry_run=true
   gh workflow run mcp-registry-publish.yml --repo DOS/Luat --ref main -f dry_run=false
   ```

---

### 3.10 Post-Release DOS Claw Auto-Announcer (Opt-In)

- **Script & Workflows:** [`scripts/announce-dosclaw-release.mjs`](../scripts/announce-dosclaw-release.mjs), `announce-dosclaw` job in [`.github/workflows/release.yml`](../.github/workflows/release.yml) (`continue-on-error: true`, runs after `github-release` and `publish-npm`/`publish-pypi` succeed or skip), and standalone manual workflow [`.github/workflows/announce-dosclaw-release.yml`](../.github/workflows/announce-dosclaw-release.yml) (`dry_run: true` default).
- **Companion Agent Blueprint:** [`examples/dosclaw-luat-agent-kit/`](../examples/dosclaw-luat-agent-kit/README.md) (Telegram, Zalo, Facebook & Discord release templates + 22-tool MCP legal assistant guardrails).
- **Auth & Opt-In Variables:**
  - Repository variable `ENABLE_DOSCLAW_RELEASE_ANNOUNCE=true` (strictly opt-in; disabled by default).
  - Repository variable or secret `DOSCLAW_LUAT_AGENT_ID` (target DOS Claw agent UUID).
  - Repository secret `DOSCLAW_LUAT_API_KEY` (per-agent `dos_ag_*` Bearer key — `dos_sk_*` keys are rejected — used for the 2-step Direct Agent Chat API: `POST https://api.dos.ai/v1/agent/{agentId}/sessions`, then `POST https://api.dos.ai/v1/agent/{agentId}/sessions/{sessionId}/messages`).
  - Optional repository variable `DOSCLAW_ANNOUNCE_MODE` (`auto` default or `draft` for 1-tap owner approval).
- **Safety Guarantees:** Extracts only the exact `## [<ver>]` section from `CHANGELOG.md`, attaches a deterministic mode-scoped `Idempotency-Key` (`dos-luat-release-v<ver>` for `auto`, `dos-luat-release-draft-v<ver>` for `draft`, overridable via `--idempotency-key` / `DOSCLAW_IDEMPOTENCY_KEY`) so `draft` runs never block subsequent `auto` runs (the key only deduplicates within one DOS Claw session; every run opens a new session, so check all channels before re-sending a failed announcement), enforces a `300s` default per-request timeout (`MAX_TIMEOUT_MS = 600s`, workflow `timeout-minutes: 12`), redacts all secrets/tokens before logging, and never blocks a GitHub release if DOS Claw is unreachable (`continue-on-error: true`).
- **Failure Alerts:** Because the Release run stays green, `--github-alerts` adds an `::error::` annotation and a job summary with the redacted error, and the `announce-dosclaw` job opens (or comments on) an issue titled `DOS Claw release announcement failed: <tag>`. Close it once the release is confirmed announced or deliberately skipped.

**Safe dry-run and manual dispatch:**

```bash
# Local zero-network dry-run
node scripts/announce-dosclaw-release.mjs --tag v0.56.0 --dry-run

# Manual GitHub Actions dispatch (dry_run defaults to true)
gh workflow run announce-dosclaw-release.yml --repo DOS/Luat --ref main -f tag=v0.56.0 -f mode=draft -f dry_run=true
```

---

## 4. End-to-End Release Checklist

1. **Version parity:** Bump all 8 SDK manifests (`sdks/typescript/package.json`, `sdks/python/pyproject.toml`, `sdks/go/types.go`, `sdks/dotnet/src/Dos.Law/Dos.Law.csproj`, `sdks/rust/Cargo.toml`, `sdks/java/pom.xml`, `sdks/php/src/Version.php`, `sdks/ruby/lib/dos_law/version.rb`) and `server.json` together in a single release PR on `main`.
2. **Local & CI pre-flight:** Confirm all local validators (matching `release.yml`) and GitHub Actions CI checks pass on `main`:
   ```bash
   node scripts/validate-specs.mjs
   node scripts/validate-package-manifests.mjs
   node scripts/validate-mcp-registry.mjs --require-mcp-name
   node scripts/render-scoreboard.mjs --check
   node scripts/build-docs-site.mjs --check
   node --experimental-strip-types scripts/run-conformance.mjs
   ```
3. **Tag and push:**
   ```bash
   git checkout main && git pull --ff-only origin main
   git tag -a v0.56.0 -m "Release v0.56.0"
   git tag -a sdks/go/v0.56.0 -m "Release Go SDK v0.56.0"
   git push origin v0.56.0
   git push origin sdks/go/v0.56.0
   ```
4. **Monitor `release.yml`:** Verify `verify-and-build`, `github-release`, all wired opt-in publish jobs, and (when `ENABLE_DOSCLAW_RELEASE_ANNOUNCE=true`) `announce-dosclaw` succeed (approve any protected environment gates). For any channel not yet wired in `release.yml`, run its manual publish command from §3.4–3.8.
5. **Dispatch Official MCP Registry publish:** After `@dos.ai/law@<ver>` is live on npm, dispatch `mcp-registry-publish.yml` on `main` with `dry_run=false`.
6. **Post-publish smoke verification:**
   - npm: `npm view @dos.ai/law version mcpName`
   - PyPI: `curl -fsSL https://pypi.org/pypi/dos-law/json | jq -r '.info.version'`
   - Go Proxy: `GOPROXY=https://proxy.golang.org go list -m github.com/DOS/Luat/sdks/go@v<ver>`
   - NuGet: `curl -fsSL https://api.nuget.org/v3-flatcontainer/dos.law/index.json`
   - crates.io: `curl -fsSL https://crates.io/api/v1/crates/dos-law | jq -r '.crate.max_version'`
   - Maven Central: check `https://central.sonatype.com/artifact/ai.dos/dos-law`
   - Packagist: `curl -fsSL https://repo.packagist.org/p2/dos-ai/law.json | jq -r '.packages["dos-ai/law"][0].version'`
   - RubyGems: `curl -fsSL https://rubygems.org/api/v1/gems/dos-law.json | jq -r '.version'`
   - MCP Registry: `curl -fsSL "https://registry.modelcontextprotocol.io/v0.1/servers/ai.dos%2Flaw/versions/latest"`
