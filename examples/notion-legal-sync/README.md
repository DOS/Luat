# Notion Legal Register & Compliance Tracker Sync (`examples/notion-legal-sync/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency Node.js ESM starter (`Node.js >= 20`) that syncs watched **Vietnamese laws (`vn/...`)**, **DVCQG Administrative Procedures / TTHC (`1.00xxxx`)**, and **HS/FTA tariff lines** from **DOS Legal Core (`https://api.dos.ai/v1/law`)** into a **Notion Legal Register** database (`https://api.notion.com/v1/`) with automated legal-basis drift alerts and bilingual disclaimers.

Built strictly with Node.js built-ins (`fetch`, `node:crypto`, `node:fs`, `node:test`) — **zero third-party runtime dependencies**.

---

## Features & Canonical Endpoints

| Watchlist Category | DOS Legal Core REST v1 Endpoint | What Gets Synced to Notion |
| --- | --- | --- |
| Watched Vietnamese Laws (`vn/...`) | `POST /v1/law/effectiveness` | Deterministic point-in-time status (`effective`, `amended`, `expired`, `not_yet_effective`), `valid_range`, modifying edges, and drift alert checkbox. |
| DVCQG TTHC Procedures (`1.00xxxx`) | `GET /v1/law/procedures/{codeOrSlug}` | Procedure title, structured legal-basis drift alerts (`expired`, `partially_repealed`, `amended`, `not_yet_effective`), unverified-basis escalation (`Action Required`), and strictly verified `https://dichvucong.gov.vn/` source URL. |
| Vietnam HS / FTA Tariff Lines | `GET /v1/law/hs-codes/{code}` | Normalized 2/4/6/8-digit HS code, MFN rate, requested/best FTA regime (21 canonical regimes such as `EVFTA`, `CPTPP`, `ATIGA`), C/O form, statutory Decree provenance, and missing-regime alerts. |

---

## Notion Legal Register Database Schema

Create a Notion database with the following properties and share it with your Notion Internal Integration:

| Property Name | Notion Type | Purpose |
| --- | --- | --- |
| `Name` | Title | Human-readable law, procedure, or HS item label |
| `External Key` | Text (`rich_text`) | Deterministic idempotent upsert key (`law:<uri>`, `tthc:<code>`, `hs:<code>:<regime>`) |
| `Item Type` | Select | `Law`, `TTHC Procedure`, `HS / FTA Tariff` |
| `Reference` | Text (`rich_text`) | Canonical URI, DVCQG code, or formatted HS code |
| `Owner` | Text (`rich_text`) | Responsible compliance team or owner |
| `Compliance Status` | Select | `Effective`, `Amended`, `Expired`, `Not Yet Effective`, `Drift Alert`, `Tariff Active`, `Action Required` |
| `Drift Alert` | Checkbox | Checked automatically when a statute is modified/expired, a TTHC legal basis drifts, or a requested FTA regime has no active rate |
| `Drift Summary` | Text (`rich_text`) | Structured drift / modifying-edge details |
| `As Of Date` | Date | Point-in-time ISO date (`YYYY-MM-DD`) used for evaluation |
| `Valid Range` | Text (`rich_text`) | Statutory validity window (`start -> end`) |
| `Tariff Summary` | Text (`rich_text`) | MFN / FTA rates, C/O form, and Decree URI (for HS rows) |
| `Source URL` | URL | Allowlisted official portal URL (`https://dichvucong.gov.vn/`, `*.gov.vn`, `vbpl.vn`, `quochoi.vn`, or `https://api.dos.ai`) |
| `Sync Hash` | Text (`rich_text`) | Deterministic SHA-256 fingerprint — skips `PATCH` when unchanged |
| `Disclaimer` | Text (`rich_text`) | Bilingual EN/VI non-legal / non-tax / non-professional-advice disclaimer |

---

## Quickstart

### 1. Offline Dry-Run (No API Keys or Network Needed)

Preview the exact Notion upsert payloads and drift alerts locally:

```bash
cd examples/notion-legal-sync
node src/cli.mjs --offline --watchlist watchlist.example.json
# Or inspect full JSON payloads:
node src/cli.mjs --offline --watchlist watchlist.example.json --json
```

### 2. Live Dry-Run (Fetch DOS Legal Core, Preview Notion Payloads)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --watchlist watchlist.example.json --as-of 2026-07-01
```

### 3. Live Idempotent Sync to Notion

```bash
export DOS_API_KEY="dos_sk_..."
export NOTION_TOKEN="ntn_..."
export NOTION_DATABASE_ID="00000000-0000-0000-0000-000000000000"
node src/cli.mjs --watchlist watchlist.example.json --as-of 2026-07-01
```

Re-running with unchanged legal state computes the identical SHA-256 `Sync Hash` and skips redundant `PATCH /v1/pages/{page_id}` writes (`action: "unchanged"`).

---

## Security Controls

- **Strict URL Allowlists:** Pins DOS Legal Core to `https://api.dos.ai/v1/law` (`beta-api.dos.ai` optional), Notion API to `https://api.notion.com/v1`, and TTHC source links strictly to `https://dichvucong.gov.vn/`.
- **SSRF & Redirect Guard:** Rejects embedded credentials, query/fragment injection on base URLs, path traversal (`..`), non-allowlisted hosts, and fails closed on every HTTP `3xx` redirect (`redirect: "manual"`). Enforces request timeouts and bounded response sizes (`2 MiB`).
- **Secret Redaction:** `redactSecrets` strips `DOS_API_KEY`, `NOTION_TOKEN`, `Bearer ...`, `dos_sk_...`, `ntn_...`, and `secret_...` from all logs and error outputs.
- **Pre-HTTP Input Validation:** Strictly validates Canonical ELI/AKN URIs, DVCQG TTHC codes/slugs, 2/4/6/8-digit HS codes, 21 canonical tariff regimes, real calendar ISO dates (`YYYY-MM-DD`), and Notion database UUIDs before any network request.

---

## Offline Verification

```bash
node --test test/*.test.mjs
```

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Verify statutory effectiveness, Administrative Procedures (TTHC) directly on `https://dichvucong.gov.vn/`, and HS/FTA tariff rulings with Vietnam Customs or a licensed professional before acting.
