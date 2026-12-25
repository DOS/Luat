# Obsidian Legal Research Vault Citation Auditor (`examples/obsidian-legal-vault/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency Node.js ESM CLI auditor (`Node.js >= 20`) and **Obsidian Community Plugin** starter (`manifest.json` v`0.49.0`) that scans Markdown research vaults for **Vietnamese Canonical Legal URIs (`vn/...`)**, **superseded decrees (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`)**, **DVCQG Administrative Procedure / TTHC codes (`1.001193`, `1.004602`, `2.002043`)**, and **Vietnam HS/FTA tariff codes**, verifies them against **DOS Legal Core (`https://api.dos.ai/v1/law`)**, and writes safe, idempotent Obsidian callouts (`> [!danger]`, `> [!warning]`, `> [!success]`) and YAML frontmatter metadata.

Built strictly with Node.js built-ins (`fetch`, `node:crypto`, `node:fs`, `node:path`, `node:test`) — **zero third-party runtime dependencies**.

---

## Features & Canonical Endpoints

| Citation Type Detected in Obsidian Notes | DOS Legal Core REST v1 Endpoint | Audit Behavior & Output |
| --- | --- | --- |
| Canonical ELI/AKN URIs (`vn/...`) & `https://luat.app/` links | `POST /v1/law/effectiveness` | Point-in-time status (`effective`, `amended`, `expired`, `not_yet_effective`), superseded decree detection (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), hierarchy syntax validation, and allowlisted `https://luat.app/` links. |
| DVCQG TTHC Procedure Codes (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{code}` | Pre-HTTP format validation, legal-basis drift alerts (`expired`, `amended`, etc.), and strict `https://dichvucong.gov.vn/` source URL verification. |
| Vietnam HS Tariff Codes (labeled text & `Mã HS` / `HS Code` tables) | `GET /v1/law/hs-codes/{code}` | Normalized 2/4/6/8-digit HS validation, prose false-positive suppression (`HS 2022`, `mã HS 8 số`), MFN / Best FTA summary, and Decree provenance. |

---

## Quickstart (CLI Vault Auditor)

### 1. Offline Dry-Run (Zero API Keys or Network Needed)

Audit the included sample vault (`sample-vault/`) locally:

```bash
cd examples/obsidian-legal-vault
node src/cli.mjs --offline --vault sample-vault
# Or inspect full JSON output:
node src/cli.mjs --offline --vault sample-vault --json
# Fail with exit code 2 if superseded/drift/invalid citations exist (pre-commit / CI):
node src/cli.mjs --offline --vault sample-vault --fail-on-issues
```

### 2. Live Dry-Run (Verify Against DOS Legal Core Without Modifying Notes)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --vault /path/to/your-obsidian-vault --as-of 2026-07-01
```

### 3. Live Audit with Safe In-Place Obsidian Callouts, Frontmatter & Dashboard Report

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs \
  --vault /path/to/your-obsidian-vault \
  --write \
  --report Legal-Audit-Report.md
```

Re-running updates `dos_law_*` YAML frontmatter keys and the `<!-- dos-law-audit:start --> ... <!-- dos-law-audit:end -->` Obsidian callout block idempotently without re-parsing previously generated audit blocks.

---

## Obsidian Community Plugin Template

This starter ships standard Obsidian Community Plugin metadata (`manifest.json`, `versions.json`), a CommonJS `main.js` entrypoint extending Obsidian's `Plugin` class, and a zero-dependency, runtime-agnostic plugin controller (`src/obsidian-plugin.mjs` — zero `node:*` imports, Desktop & Mobile compatible) registering three commands:

> **Manual Installation Note:** To keep this starter 100% zero-dependency (no build/bundler step), `main.js` dynamically loads `./src/obsidian-plugin.mjs` at runtime. Copy the **entire** `examples/obsidian-legal-vault/` folder (including `main.js`, `manifest.json`, `versions.json`, and `src/`) into `<your-vault>/.obsidian/plugins/dos-law-citation-auditor/`. If publishing to Obsidian's Community Plugin directory (which downloads only `main.js`, `manifest.json`, and `styles.css`), bundle `main.js` and `src/` into a single `main.js` artifact first.

1. **`DOS Law: Audit active note citations`** — audits the open Markdown note and upserts safe YAML frontmatter & an Obsidian callout.
2. **`DOS Law: Audit all vault notes & update report`** — scans all Markdown notes in the vault and updates `Legal-Audit-Report.md` with Wikilinks (`[[...]]`).
3. **`DOS Law: Insert bilingual EN/VI disclaimer callout`** — inserts the bilingual non-professional-advice callout into the active note.

Configure live mode either via **Settings → Community Plugins → DOS Legal Citation Auditor** (`PluginSettingTab`) or directly in `.obsidian/plugins/dos-law-citation-auditor/data.json`:

```json
{
  "offlineMode": false,
  "dosApiKey": "dos_sk_REPLACE_ME",
  "dosBaseUrl": "https://api.dos.ai/v1/law",
  "reportPath": "Legal-Audit-Report.md",
  "writeNoteCallouts": true
}
```

All plugin output uses Markdown/Obsidian APIs with **zero raw HTML injection (`innerHTML` / `outerHTML` / `insertAdjacentHTML`)**.

---

## Security Controls

- **Strict URL Allowlists:** Pins DOS Legal Core strictly to `https://api.dos.ai/v1/law` (optional `beta-api.dos.ai`), Luat.app citations to `https://luat.app/`, and DVCQG TTHC links strictly to `https://dichvucong.gov.vn/` on default port 443 without credentials.
- **SSRF & Redirect Guard:** Blocks RFC1918/private, link-local (`169.254.169.254`), cloud metadata, and obfuscated IP literals; sets `redirect: "manual"` and fails closed on every `3xx` / opaque redirect; enforces timeouts (`15s`) and bounded response sizes (`2 MiB`).
- **Vault Path-Traversal & Symlink Escape Guards:** Rejects `..`, NUL/control bytes, absolute paths outside the vault root, symlink cycles, and symlinks pointing outside the vault root (including TOCTOU symlink re-checks right before writing).
- **Secret Redaction:** `redactSecrets` strips `DOS_API_KEY`, `Bearer ...`, `dos_sk_...`, and `whsec_...` from all logs, Obsidian notices, and error outputs.
- **Vietnam Calendar Default (`Asia/Ho_Chi_Minh`):** Defaults `as_of_date` to today's calendar date in `Asia/Ho_Chi_Minh` (UTC+7).
- **Safe Markdown & YAML Escaping:** Sanitizes remote API strings before writing YAML frontmatter or Obsidian callouts to prevent Markdown/HTML/YAML injection.

---

## Offline Verification

```bash
node --test test/*.test.mjs
```

---

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Citation effectiveness, superseded-decree alerts, Administrative Procedures (TTHC), and HS/FTA tariff rates are informational only; always verify official texts on `https://luat.app/`, `https://dichvucong.gov.vn/`, or with Vietnam Customs / a licensed legal or tax professional before acting.
