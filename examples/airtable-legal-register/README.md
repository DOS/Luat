# Airtable Legal Register & Compliance Automation (`examples/airtable-legal-register/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency **Node.js ESM** (`Node.js >= 20`) CLI/library and **Airtable Scripting Extension / Automation** starter that syncs watched **Vietnamese laws (`vn/...`)**, **DVCQG Administrative Procedures / TTHC (`1.001193`, `1.004602`, `2.002043`)**, and **HS/FTA tariff lines** from **DOS Legal Core (`https://api.dos.ai/v1/law`)** into an **Airtable Legal Register** base (`https://api.airtable.com/v0/`) with idempotent batch upserts, legal-basis drift alerts, and bilingual disclaimers.

Built strictly with Node.js built-ins (`fetch`, `node:crypto`, `node:fs`, `node:test`) — **zero third-party runtime dependencies**.

---

## Features & Canonical Endpoints

| Watchlist Category | DOS Legal Core REST v1 Endpoint | What Gets Synced to Airtable |
| --- | --- | --- |
| Watched Vietnamese Laws (`vn/...`) | `POST /v1/law/effectiveness` | Deterministic point-in-time status (`effective`, `amended`, `expired`, `not_yet_effective`), `valid_range`, modifying edges, and `Drift Alert` checkbox. |
| DVCQG TTHC Procedures (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{codeOrSlug}` | Procedure title, structured legal-basis drift alerts (`expired`, `partially_repealed`, `amended`, `not_yet_effective`, including expired Decree `01/2021/NĐ-CP` replaced by `168/2025/NĐ-CP`), unverified-basis escalation (`Action Required`), and strictly verified `https://dichvucong.gov.vn/` source URL. |
| Vietnam HS / FTA Tariff Lines | `GET /v1/law/hs-codes/{code}` | Normalized 2/4/6/8-digit HS code, MFN rate, requested/best FTA regime (21 canonical regimes such as `EVFTA`, `CPTPP`, `ATIGA`), C/O form, per-regime statutory Decree provenance, and missing-regime alerts. |

---

## Airtable Legal Register Table Schema

Create a table named `Legal Register` (or pass `--table` / `AIRTABLE_TABLE_NAME`) with the following fields:

| Field Name | Airtable Field Type | Purpose |
| --- | --- | --- |
| `Name` | Single line text (Primary) | Human-readable law, procedure, or HS item label |
| `External Key` | Single line text | Deterministic idempotent upsert key (`law:<uri>`, `tthc:<code>`, `hs:<code>:<regime>`) |
| `Item Type` | Single select | `Law`, `TTHC Procedure`, `HS / FTA Tariff` |
| `Reference` | Single line text | Canonical URI, DVCQG code, or formatted HS code |
| `Owner` | Single line text | Responsible compliance team or owner |
| `Compliance Status` | Single select | `Effective`, `Amended`, `Expired`, `Not Yet Effective`, `Drift Alert`, `Tariff Active`, `Action Required` |
| `Drift Alert` | Checkbox | Checked automatically when a statute is modified/expired, a TTHC legal basis drifts, or a requested FTA regime has no active rate |
| `Drift Summary` | Long text | Structured drift / modifying-edge details |
| `As Of Date` | Date | Point-in-time ISO date (`YYYY-MM-DD`, defaults to today in `Asia/Ho_Chi_Minh`) |
| `Valid Range` | Single line text | Statutory validity window (`start -> end`) |
| `Tariff Summary` | Long text | MFN / FTA rates, C/O form, and Decree URI (for HS rows) |
| `Source URL` | URL | Allowlisted official portal URL (`https://dichvucong.gov.vn/`, `*.gov.vn`, `vbpl.vn`, `quochoi.vn`, or `https://api.dos.ai`) |
| `Sync Hash` | Single line text | Deterministic SHA-256 fingerprint over legal state (excluding `asOfDate`) — skips `PATCH` when unchanged |
| `Disclaimer` | Long text | Bilingual EN/VI non-legal / non-tax / non-professional-advice disclaimer |

---

## Quickstart

### 1. Offline Dry-Run (No API Keys or Network Needed)

Preview the exact Airtable batch upsert payloads and `#545`-aligned drift alerts locally:

```bash
cd examples/airtable-legal-register
node src/cli.mjs --offline --watchlist watchlist.example.json
# Or inspect full JSON batch payloads:
node src/cli.mjs --offline --watchlist watchlist.example.json --json
```

### 2. Live Dry-Run (Fetch DOS Legal Core, Preview Airtable Batches)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --watchlist watchlist.example.json --as-of 2026-07-01
```

### 3. Live Idempotent Batch Sync to Airtable

```bash
export DOS_API_KEY="dos_sk_..."
export AIRTABLE_PAT="pat..."
export AIRTABLE_BASE_ID="appXXXXXXXXXXXXXX"
export AIRTABLE_TABLE_NAME="Legal Register"
node src/cli.mjs --watchlist watchlist.example.json
```

- When `--as-of` and `watchlist.as_of_date` are omitted, evaluation defaults to today's calendar date in **`Asia/Ho_Chi_Minh` (UTC+7)**.
- `Sync Hash` strictly excludes `asOfDate` and volatile run dates: re-running on consecutive days with unchanged legal state reports `unchanged` and sends **0 `PATCH` calls**.
- Creates (`POST /v0/{baseId}/{table}`) and updates (`PATCH /v0/{baseId}/{table}`) are automatically chunked into batches of **up to 10 records per API call** per Airtable's REST API limit.

### 4. Airtable Scripting Extension & Automations

Copy `scripts/airtable-scripting-extension.js` into an **Airtable Scripting Extension** or an **Airtable Automation -> Run a script** action:

1. In Airtable Automations, add a **Secret** named `DOS_API_KEY` (never hardcode API keys in scripts).
2. Configure the target table (`Legal Register`) with the schema above.
3. Run on a daily schedule (e.g. `08:00 Asia/Ho_Chi_Minh`) to refresh existing rows idempotently and trigger Airtable views/notifications whenever `Drift Alert` flips to checked.
4. **Airtable Automation limits:** Airtable limits Automation script runs to ~30 seconds and 50 external `fetch` calls per run. The script flushes updates incrementally (every 10 changed rows) and throws an error (after logging redacted diagnostics) if any row fails so failed Automation runs never silently pass. For bases with >45 watched rows, use the Node.js CLI (`src/cli.mjs`) via cron / GitHub Actions or shard by view.

---

## Security Controls

- **Strict URL Allowlists:** Pins DOS Legal Core to `https://api.dos.ai/v1/law` (`beta-api.dos.ai` optional), Airtable REST API to `https://api.airtable.com/v0/`, and TTHC source links strictly to `https://dichvucong.gov.vn/`.
- **SSRF & Redirect Guard:** Rejects embedded credentials, query/fragment injection on base URLs, non-default ports, path traversal (`..`), non-allowlisted hosts, and fails closed on every HTTP `3xx` redirect (`redirect: "manual"`). Enforces request timeouts and bounded response sizes (`2 MiB`).
- **No Formula Injection:** Lists existing keys via paginated `GET /v0/{baseId}/{table}` (`fields[]=External Key`, `fields[]=Sync Hash`) rather than interpolating untrusted strings into `filterByFormula`.
- **Secret Redaction:** `redactSecrets` strips `DOS_API_KEY`, `AIRTABLE_PAT`, `Bearer ...`, `dos_sk_...`, `pat...`, and `secret_...` from all logs and error outputs.
- **Pre-HTTP Input Validation:** Strictly validates Canonical ELI/AKN URIs, DVCQG TTHC codes/slugs, 2/4/6/8-digit HS codes, 21 canonical tariff regimes, real calendar ISO dates (`YYYY-MM-DD`), Airtable Base IDs (`app...`), Table IDs/names, and Record IDs (`rec...`).

---

## Offline Verification

```bash
node --test test/*.test.mjs
```

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Verify statutory effectiveness, Administrative Procedures (TTHC) directly on `https://dichvucong.gov.vn/`, and HS/FTA tariff rulings with Vietnam Customs or a licensed professional before acting.
