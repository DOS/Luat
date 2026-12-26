# Product Owner config: DOS/Luat

Repository-specific values for the `product-owner` and `task-claim` skills of
the `cc-po` plugin (`JOY/CC-PO`). Sessions read this file at run time and it
carries JOY's authority, so review any change to it as a change to agent
instructions rather than routine documentation.

## Owner and reporting

- owner_name: JOY
- owner_profile: the repository owner, a non-coder who does not code, run
  commands or read diffs. Agents own technical decisions and bring JOY only
  material product, business, risk and Production decisions, explained in
  plain words.
- report_language: Vietnamese with full diacritics, in plain words; explain
  a technical term in Vietnamese the first time it is used, and give every
  issue or PR number with its short name. Code, comments, commits, PRs,
  issues and messages to other agents stay in English.
- agent_account: every runtime posts as the JOY GitHub account, so
  Assignees stay empty.

## Board

- project_url: https://github.com/orgs/DOS/projects/6
- project_owner: DOS
- project_number: 6
- project_id: PVT_kwDOA388Vc4BaUdw
- product_line_field: PVTSSF_lADOA388Vc4BaUdwzhnScKw (options in Lines)
- priority_field: `PVTSSF_lADOA388Vc4BaUdwzhlkXT0`; Urgent `dd5d6b9f`, High
  `c073f5b2`, Normal `42380cd9`, Low `5495adef`
- sprint_field: `PVTIF_lADOA388Vc4BaUdwzhnqbts`; Sprint, 7 days
- bot_owned_fields: none

## Lines

| Line | Label | Product Line option id | PO session |
| --- | --- | --- | --- |
| Law Ecosystem (`DOS/Luat`: public SDKs, MCP connectors, OpenAPI/specs, benchmarks) | `line:law` | `none` | `Law Product Owner` |

Note: JOY approved unifying `Law Product Owner` (`DOS/DOS.AI` `line:law`) and
`DOS/Luat` (`line:law`) into a single PO session (`heartbeatIdleMinutes: 720`
on `dos-luat-acc2-agy-gatekeeper.json`), sharing GitHub Project #6
(`DOS.AI Backlog`) under `line:law` while strictly preserving the public
`Apache-2.0` vs private closed-core repository boundary (worktrees and
subagents remain strictly scoped per repository). Fill in the `Product Line`
option id once `DOS/DOS.AI#9831` adds the `Law` option to Project #6.

## Issue fields

- issue_types: Task `IT_kwDOA388Vc4As2J7`, Bug `IT_kwDOA388Vc4As2J9`,
  Feature `IT_kwDOA388Vc4As2KA`
- org_priority_field: `IFSS_kgDOAOxu8w`; Urgent `IFSSO_kgDOAZ2tDA`, High
  `IFSSO_kgDOAZ2tDQ`, Medium `IFSSO_kgDOAZ2tDg`, Low `IFSSO_kgDOAZ2tDw`
- org_effort_field: `IFSS_kgDOAOxu9g`; High `IFSSO_kgDOAZ2tEA`, Medium
  `IFSSO_kgDOAZ2tEQ`, Low `IFSSO_kgDOAZ2tEg`
- issue_notes: none

## Rule documents

- agent_instructions: none
- review_rules: `CONTRIBUTING.md`

## Branches, environments and gates

- integration_branch: main
- integration_merge: squash
- default_branch: main
- draft_pr_first: no
- production_branch: none
- production_effect: merges to `main` update the public `Apache-2.0` Open
  Ecosystem repository immediately; package publishing (npm, PyPI, NuGet,
  Maven Central, crates.io, Packagist, Go module proxy, and MCP Registry) is
  triggered via live OIDC workflows only when owner-approved release tags
  (`v<semver>` and `sdks/go/v<semver>`) are pushed after explicit owner Release
  Gate approval.

## Cross-repo DOS/DOS.Me DB migration boundary (`DOS/Luat#321`)

- **Closed-Core zero-DB boundary in `DOS/Luat`:** `DOS/Luat` is a strictly
  public Open Ecosystem repository (SDKs, MCP connectors, OpenAPI specs, docs,
  and benchmarks) and **NEVER** commits database, Supabase, or `law.*` schema
  migrations. Any `law.*` database migration work is owned by `DOS/DOS.AI`
  (`line:law`) and submitted into `DOS/DOS.Me` under the workflow below.
- **Self-Serve PR Gatekeeper workflow (`DOS/DOS.Me#3084`):** Instead of waiting
  in `DOS/DOS.Me`'s core build queue (`DOS.Me` reserves >= 2/5 core slots for
  its own roadmap), `line:law` agents from `DOS/DOS.AI` may author and open
  product-scoped `law.*` schema migration PRs directly into `DOS/DOS.Me` `dev`
  provided every requirement is met:
  - Claimed tracking issue in `DOS/DOS.Me`.
  - Strictly monotonic migration timestamp/slot `> origin/dev` max.
  - Idempotent DDL (`IF NOT EXISTS` / `CREATE OR REPLACE` / safe guards).
  - Pre-PR D-041 critical review (`claude-review --critical` + parallel
    reviewers).
  - Green `Protect dev` CI + `dos[bot]` review.
- **Zero shared workflow edits (`DOS/DOS.Me#3083`):** Add a
  `-- replay-migration: <filename>.sql` header in
  `supabase/tests/database/<name>.test.sql` so
  `scripts/ci/replay-autodiscovery.mjs` automatically discovers and runs the
  pgTAP test suite without modifying
  `.github/workflows/supabase-migration-replay.yml`.
- **Mandatory Gatekeeper merge boundary:** External self-serve authors must
  **NEVER** run `gh pr merge` or enable `--auto` on `DOS/DOS.Me` PRs.
  `DOS.Me Product Owner` is the sole DB & Security Gatekeeper and merger via
  SHA-bound `PO acceptance` (validated end-to-end by `DOS/DOS.Me#3100`).

## Checks and review

- required_checks: `Validate Specs, MCP & Boundary Hygiene`,
  `TypeScript SDK (@dos.ai/law)`, `Python SDK (dos-law) (3.11)`,
  `Python SDK (dos-law) (3.12)`, `Go SDK (sdks/go)`, `PHP SDK (sdks/php)`,
  `.NET SDK (sdks/dotnet)`, `Java / Kotlin SDK (sdks/java)`,
  `Rust SDK (sdks/rust)`, `Cross-SDK Conformance & Examples` (enforced by
  active GitHub Ruleset `#30191680` `Protect main (PR + 10 CI checks)` on
  `main`: PR required, 0 required approvals, force-push and branch deletion
  blocked; GitHub Actions, app id 15368)
- local_reviews: under D-041 (updated 2026-12-16): launch `claude-review`
  concurrently in parallel with fresh-context subagent review (never
  sequential): normal/`standard` PRs run `claude-review --base origin/main`
  (Sonnet) + fresh-context subagent (skip `codex review`); high-risk/`critical`
  PRs run `claude-review --critical --base origin/main` (Opus) +
  `codex review -c model_reasoning_effort=high --base origin/main` (`gpt-6.3-astra`)
  + fresh-context subagent in parallel; ultra-sensitive auth/security/release
  changes use `-c model_reasoning_effort=xhigh` (single pre-PR pass; skip
  post-PR re-runs unless high-risk scope changes; fall back on quota).

## Sessions

- po_wake: gatekeeper
- po_check_in_dir: `~/.claude/po-state`
