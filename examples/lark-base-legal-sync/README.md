# Lark Base (Bitable) Legal Register Sync (`examples/lark-base-legal-sync/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency **Node.js ESM** (`Node.js >= 20`) CLI and library starter that syncs watched **Vietnamese laws (`vn/...`)**, **DVCQG Administrative Procedures / TTHC (`1.001193`, `1.004602`, `2.002043`)**, and **HS/FTA tariff lines** from **DOS Legal Core (`https://api.dos.ai/v1/law`)** into a **Lark Base (Bitable)** compliance table (`https://open.larksuite.com/open-apis/bitable/v1/`) with idempotent `Sync Hash` change detection, legal-basis drift alerts, and bilingual disclaimers.

Built strictly with Node.js built-ins (`fetch`, `node:crypto`, `node:fs`, `node:test`) — **zero third-party runtime dependencies**.

---

## Features & Canonical Endpoints

| Watchlist Category | DOS Legal Core REST v1 Endpoint | What Gets Synced to Lark Base (Bitable) |
| --- | --- | --- |
| Watched Vietnamese Laws (`vn/...`) | `POST /v1/law/effectiveness` | Deterministic point-in-time status (`effective`, `amended`, `expired`, `not_yet_effective`), `valid_range`, modifying edges, and `Drift Alert` checkbox. |
| DVCQG TTHC Procedures (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{codeOrSlug}` | Procedure title, structured legal-basis drift alerts (`expired`, `partially_repealed`, `amended`, `not_yet_effective`, including expired Decree `01/2021/NĐ-CP` replaced by `168/2025/NĐ-CP`), unverified-basis escalation (`Action Required`), and strictly verified `https://dichvucong.gov.vn/` source URL. |
| Vietnam HS / FTA Tariff Lines | `GET /v1/law/hs-codes/{code}` | Normalized 2/4/6/8-digit HS code, MFN rate, requested/best FTA regime (21 canonical regimes such as `EVFTA`, `CPTPP`, `ATIGA`), C/O form, per-regime statutory Decree provenance, and missing-regime alerts. |

---

## Lark Base (Bitable) Table Schema

Create a Lark Base table (copy `app_token` and `table_id` from the Base URL `https://<tenant>.larksuite.com/base/<app_token>?table=<table_id>`) with the following fields, and grant your Lark internal app the `bitable:app` scope:

| Field Name | Lark Bitable Field Type | Payload Format / Purpose |
| --- | --- | --- |
| `Name` | Text (Primary) | Human-readable law, procedure, or HS item label |
| `External Key` | Text | Deterministic idempotent upsert key (`law:<uri>`, `tthc:<code>`, `hs:<code>:<regime>`) |
| `Item Type` | Single Select | `Law`, `TTHC Procedure`, `HS / FTA Tariff` |
| `Reference` | Text | Canonical URI, DVCQG code, or formatted HS code |
| `Owner` | Text | Responsible compliance team or owner |
| `Compliance Status` | Single Select | `Effective`, `Amended`, `Expired`, `Not Yet Effective`, `Drift Alert`, `Tariff Active`, `Action Required` |
| `Drift Alert` | Checkbox | Boolean checked automatically when a statute is modified/expired, a TTHC legal basis drifts, or a requested FTA regime has no active rate |
| `Drift Summary` | Text | Structured drift / modifying-edge details |
| `As Of Date` | Date | Unix epoch milliseconds (UTC midnight of `YYYY-MM-DD`, defaults to today in `Asia/Ho_Chi_Minh`) |
| `Valid Range` | Text | Statutory validity window (`start -> end`) |
| `Tariff Summary` | Text | MFN / FTA rates, C/O form, and Decree URI (for HS rows) |
| `Source URL` | URL | `{ text, link }` allowlisted official portal URL (`https://dichvucong.gov.vn/`, `*.gov.vn`, `vbpl.vn`, `quochoi.vn`, or `https://api.dos.ai`; omitted/`null` for `Law` rows when `POST /v1/law/effectiveness` does not return `source_url`) |
| `Sync Hash` | Text | Deterministic SHA-256 fingerprint over legal state (excluding `asOfDate`) — skips `batch_update` when unchanged |
| `Disclaimer` | Text | Bilingual EN/VI non-legal / non-tax / non-professional-advice disclaimer |

---

## Quickstart

### 1. Offline Dry-Run (No API Keys or Network Needed)

Preview the exact Lark Bitable `batch_create` payloads and `#545`-aligned drift alerts locally:

```bash
cd examples/lark-base-legal-sync
node src/cli.mjs --offline --watchlist watchlist.example.json
# Or inspect full JSON batch payloads:
node src/cli.mjs --offline --watchlist watchlist.example.json --json
```

### 2. Live Dry-Run (Fetch DOS Legal Core, Preview Lark Base Batches)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --watchlist watchlist.example.json --as-of 2026-07-01
```

### 3. Live Idempotent Batch Sync to Lark Base (Bitable)

```bash
export DOS_API_KEY="dos_sk_..."
export LARK_APP_ID="cli_xxxxxxxxxxxx"
export LARK_APP_SECRET="your_app_secret"
export LARK_BITABLE_APP_TOKEN="bascnXXXXXXXXXXXXXX"
export LARK_BITABLE_TABLE_ID="tblXXXXXXXXXXXXXX"
node src/cli.mjs --watchlist watchlist.example.json
```

- When `--as-of` and `watchlist.as_of_date` are omitted, evaluation defaults to today's calendar date in **`Asia/Ho_Chi_Minh` (UTC+7)**.
- Exchanges `LARK_APP_ID` + `LARK_APP_SECRET` via `POST https://open.larksuite.com/open-apis/auth/v3/tenant_access_token/internal` and caches `tenant_access_token` in memory for the sync run (with single-retry refresh on expired token codes `99991663`/`99991668`).
- `Sync Hash` strictly excludes `asOfDate` and volatile run dates: re-running on consecutive days with unchanged legal state reports `unchanged` and sends **0 `batch_update` calls**.
- Creates (`POST .../records/batch_create`) and updates (`POST .../records/batch_update`) are automatically chunked into batches of **up to 500 records per API call** per Lark Bitable v1 limits.

---

## Security Controls

- **Strict URL Allowlists:** Pins DOS Legal Core to `https://api.dos.ai/v1/law` (`beta-api.dos.ai` optional), Lark Open Platform to `https://open.larksuite.com/open-apis/`, and TTHC source links strictly to `https://dichvucong.gov.vn/`.
- **SSRF & Redirect Guard:** Rejects embedded credentials, query/fragment injection on base URLs, non-default ports, path traversal (`..`), non-allowlisted hosts, and fails closed on every HTTP `3xx` redirect (`redirect: "manual"`). Enforces request timeouts (`15s`) and bounded response sizes (`2 MiB`).
- **No Filter-Formula Injection:** Lists existing keys via paginated `GET /open-apis/bitable/v1/apps/{app_token}/tables/{table_id}/records` (`field_names=["External Key","Sync Hash"]`) rather than interpolating untrusted strings into Bitable `filter` expressions.
- **Secret Redaction:** `redactSecrets` strips `DOS_API_KEY`, `LARK_APP_ID`, `LARK_APP_SECRET`, `tenant_access_token` (`t-...`), `Bearer ...`, `dos_sk_...`, `cli_...`, and JSON secret fields from all logs and error outputs.
- **Pre-HTTP Input Validation:** Strictly validates Canonical ELI/AKN URIs, DVCQG TTHC codes/slugs, 2/4/6/8-digit HS codes, 21 canonical tariff regimes, real calendar ISO dates (`YYYY-MM-DD`), Lark App IDs (`cli_...`), Bitable `app_token`, `table_id` (`tbl...`), and `record_id` (`rec...`).

---

## Offline Verification

```bash
node --test test/*.test.mjs
```

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Verify statutory effectiveness, Administrative Procedures (TTHC) directly on `https://dichvucong.gov.vn/`, and HS/FTA tariff rulings with Vietnam Customs or a licensed professional before acting.
