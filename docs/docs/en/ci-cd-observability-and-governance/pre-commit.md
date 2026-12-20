# Pre-Commit Citation Audit Hook

> **Language / Ngôn ngữ:** English | [Tiếng Việt](/broken/pages/KxgTWSMxnjlMt1PbURul)

Catch stale, repealed, replaced, or malformed **Vietnamese legal citations** and **Canonical ELI/AKN URIs** (`vn/{doc_type}/{year}/...`) locally before `git commit` using standard [`pre-commit`](https://pre-commit.com/) hooks defined in [`.pre-commit-hooks.yaml`](../../../../.pre-commit-hooks.yaml) and [`scripts/precommit-audit-citations.mjs`](../../../../scripts/precommit-audit-citations.mjs).

***

## Available Hooks

| Hook ID                          | Default Behavior                                                                                                                                                                                                        | When It Fails Commit                                                                                                                           |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `dos-law-audit-citations`        | **Offline** Canonical URI syntax & Vietnamese citation extraction by default; automatically upgrades to **live** verification against `https://api.dos.ai/v1/law` if `DOS_API_KEY` is exported (or `--live` is passed). | Malformed Canonical URIs (`INVALID_URI`), or (in live mode) `EXPIRED`, `NOT_YET_EFFECTIVE`, `REPEALED`, `REPLACED`, or `UNRESOLVED` citations. |
| `dos-law-audit-citations-strict` | Passes `--strict`: **fail-closed** live verification (`DOS_API_KEY` required).                                                                                                                                          | Missing `DOS_API_KEY`, invalid/expired/repealed/replaced/unresolved citations, `contradicted` verdicts, or unverified (`EXTRACTED`) citations. |

By default, both hooks target Markdown and plain-text legal files matching `\.(?:md|markdown|mdx|txt)$`.

***

## Quick Setup (`.pre-commit-config.yaml`)

> **Important (Pre-publish Note):** Remote `pre-commit` checkouts (`repo: https://github.com/DOS/Luat`) do not contain built `sdks/typescript/dist/cli.js` and fall back to `npx --package @dos.ai/law@0.8.0 dos-law-check`. Until `@dos.ai/law` is published to npm (`ENABLE_REGISTRY_PUBLISH`), use the **Local Repository Hook** (`repo: local`) below inside a built `DOS/Luat` checkout so the hook runs directly from `sdks/typescript/dist/cli.js`.

### 1. Standard Hook (Offline Syntax Check by Default, Live with `DOS_API_KEY`)

Add to your repository's `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/DOS/Luat
    rev: main  # Pin to a commit SHA or release tag >= v0.7.0 containing .pre-commit-hooks.yaml
    hooks:
      - id: dos-law-audit-citations
        # Optional: override files pattern, e.g. only contracts and legal docs
        files: ^(docs|contracts)/.*\.(md|txt)$
```

> **Note:** Pin `rev:` to a commit SHA or release tag that includes `.pre-commit-hooks.yaml` (such as `main` or `v0.7.0`+).

Install and run locally:

```bash
pre-commit install

# Offline syntax & Canonical URI audit (zero API key required)
pre-commit run dos-law-audit-citations --all-files

# Live effectiveness verification against https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." pre-commit run dos-law-audit-citations --all-files
```

### 2. Strict Fail-Closed Hook (Compliance & Contract Repositories)

```yaml
repos:
  - repo: https://github.com/DOS/Luat
    rev: main  # Pin to a commit SHA or release tag >= v0.7.0 containing .pre-commit-hooks.yaml
    hooks:
      - id: dos-law-audit-citations-strict
        args: ["--as-of", "2026-12-16"]
```

Under `dos-law-audit-citations-strict`, commits are blocked unless `DOS_API_KEY` is set and every detected citation verifies without expiration, repeal, replacement, or unresolved/unverified status.

### 3. Local Repository Hook (Inside `DOS/Luat` or Built Checkout)

```yaml
repos:
  - repo: local
    hooks:
      - id: dos-law-audit-citations-local
        name: Audit Vietnamese legal citations (local)
        entry: node scripts/precommit-audit-citations.mjs
        language: system
        files: \.(?:md|markdown|mdx|txt)$
```

***

## CLI Options (`scripts/precommit-audit-citations.mjs`)

You can pass extra options via `args:` in `.pre-commit-config.yaml` or run the script directly with Node 22+:

```bash
node scripts/precommit-audit-citations.mjs [--live | --offline] [--strict] [--as-of YYYY-MM-DD] [--base-url URL] [--api-key-env VAR] [--json] [--] <file>...
```

| Flag                   | Description                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `--live`               | Force live verification against `https://api.dos.ai/v1/law` (fails closed if `DOS_API_KEY` is unset).                                 |
| `--offline`            | Force offline Canonical URI & citation extraction even if `DOS_API_KEY` is exported (cannot be combined with `--strict` or `--live`). |
| `--strict`             | Fail closed on missing `DOS_API_KEY` or any invalid, expired, repealed, replaced, unresolved, or unverified citation.                 |
| `--as-of <YYYY-MM-DD>` | Point-in-time legal evaluation date for live checks (default: today UTC+7).                                                           |
| `--base-url <url>`     | Override REST v1 base URL (restricted to `https://` or local loopback `127.0.0.1` / `localhost` without embedded credentials).        |
| `--api-key-env <var>`  | Environment variable name holding the DOS API key (default: `DOS_API_KEY`).                                                           |
| `--json`               | Emit machine-readable JSON audit results to `stdout`.                                                                                 |

***

## Security & Runtime Guarantees

* **Node 22+, zero external dependencies:** `scripts/precommit-audit-citations.mjs` uses only Node built-in modules (`node:child_process`, `node:fs`, `node:path`, `node:os`, `node:url`).
* **Trusted CLI resolution:** Uses the local `sdks/typescript/dist/cli.js` strictly from the trusted hook repository checkout when built, or falls back in an isolated empty directory to pinned `npx --yes --package @dos.ai/law@0.8.0 dos-law-check` (never executing untrusted `dist/cli.js` or `.npmrc` from consumer repositories). Note: "offline" means zero calls to `api.dos.ai`; external `pre-commit` checkouts without a local `dist/` build require npm network access (or a populated npx cache) to fetch `@dos.ai/law@0.8.0` from npm once published (`ENABLE_REGISTRY_PUBLISH`).
* **No shell interpolation:** Invokes Node / `npx-cli.js` via `execFileSync` with `shell: false` and a temporary stdout file descriptor so special filenames (spaces, `&`, `(`, `)`) and >64 KiB JSON outputs never break or truncate.
* **Repository-bounded path validation:** Rejects `..` path traversal segments, out-of-repo absolute paths, `-`, null bytes, and symlinks pointing outside the repository root.
* **Secret redaction:** Passes `DOS_API_KEY` exclusively through child environment variables (never CLI flags) and redacts `dos_sk_...`, `whsec_...`, and `Bearer` tokens from logs and JSON errors.

***

## Local Offline Tests

```bash
cd sdks/typescript && pnpm install && pnpm run build && cd ../..
node --test tests/claude-agent-and-precommit.test.mjs
```

## Related Resources

* [Reusable GitHub Action (`actions/audit-citations`)](../../../../actions/audit-citations/)
* [Canonical ELI/AKN URI Grammar](../../../../specs/canonical-uri.md)
* [Claude Agent SDK TypeScript Integration](../ai-agent-and-framework-integrations/claude-agent-sdk.md)
* [TypeScript SDK Reference (`sdks/typescript/README.md`)](../../../../sdks/typescript/)
* [Hướng dẫn Pre-commit Hook (Tiếng Việt)](/broken/pages/KxgTWSMxnjlMt1PbURul)
