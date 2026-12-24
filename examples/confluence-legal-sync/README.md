# Confluence Legal Knowledge Base Sync (`examples/confluence-legal-sync/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency **Node.js ESM** (`Node.js >= 20`) CLI and library starter that syncs watched **Vietnamese laws (`vn/...`)**, **DVCQG Administrative Procedures / TTHC (`1.001193`, `1.004602`, `2.002043`)**, and **HS/FTA tariff lines** from **DOS Legal Core (`https://api.dos.ai/v1/law`)** into an **Atlassian Confluence Cloud** compliance knowledge base page (`https://<site>.atlassian.net/wiki/api/v2/pages`) with XML-escaped Storage Format XHTML macros, deterministic `Sync Hash` consecutive-date idempotency, legal-basis drift alerts, VBHN editorial separation, and bilingual disclaimers.

Built strictly with Node.js built-ins (`fetch`, `node:crypto`, `node:fs`, `node:test`) — **zero third-party runtime dependencies**.

---

## Features & Canonical Endpoints

| Watchlist Category | DOS Legal Core REST v1 Endpoint | What Gets Rendered in Confluence Storage Format XHTML |
| --- | --- | --- |
| Watched Vietnamese Laws (`vn/...`) | `POST /v1/law/effectiveness` | Point-in-time status lozenges (`Active`, `Amended`, `Expired`, `Not Yet Effective`), `valid_range`, modifying edges (e.g., Decree `01/2021/NĐ-CP` expired and replaced by Decree `168/2025/NĐ-CP` effective `2025-07-01`), VBHN editorial separation badge, and allowlisted `https://luat.app/` links. |
| DVCQG TTHC Procedures (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{codeOrSlug}` | Procedure title, `<ac:structured-macro ac:name="warning">` legal-basis drift alerts (`expired`, `partially_repealed`, `amended`, `not_yet_effective`, including expired Decree `01/2021/NĐ-CP` replaced by `168/2025/NĐ-CP`), unverified-basis escalation (`Action Required`), and strictly verified `https://dichvucong.gov.vn/` source links. |
| Vietnam HS / FTA Tariff Lines | `GET /v1/law/hs-codes/{code}` | Normalized 2/4/6/8-digit HS code, MFN rate, requested/best FTA regime (21 canonical regimes such as `EVFTA`, `CPTPP`, `ATIGA`), C/O form, per-regime statutory Decree provenance, and missing-regime alerts. |

---

## Confluence Storage Format XHTML & Idempotent Upsert

The renderer (`src/xhtml.mjs`) produces strictly XML-escaped Confluence Storage Format XHTML:

- **`<ac:structured-macro ac:name="info">` Banner:** Bilingual EN/VI non-legal / non-tax / non-professional advice disclaimer plus explicit separation between operative Vietnamese statutes (`vn/luat/...`, `vn/nd/...`, `vn/tt/...`) and non-operative editorial **VBHN (*Văn bản hợp nhất*, `vn/vbhn/...`)** consolidated texts.
- **`<ac:structured-macro ac:name="warning">` Drift Callout:** Automatically surfaced at the top of the page whenever any watched law is expired/amended, any TTHC legal basis drifts, or a requested FTA tariff schedule is missing.
- **`<ac:structured-macro ac:name="status">` Lozenges:** Colour-coded `Active` (Green), `Amended` / `Action Required` (Yellow), `Not Yet Effective` (Blue), and `Expired` / `Drift Alert` (Red).
- **Confluence Cloud REST API v2 (`https://<site>.atlassian.net/wiki/api/v2/pages`):**
  - Looks up the target page by `CONFLUENCE_PAGE_ID` (`GET /pages/{id}?body-format=storage`) or by `CONFLUENCE_SPACE_ID` + `CONFLUENCE_PAGE_TITLE` (`GET /pages?space-id=...&title=...&body-format=storage`).
  - Embeds `dos-law-sync-hash:<sha256>` in the page footer. `Sync Hash` strictly excludes `asOfDate` (which defaults to today in **`Asia/Ho_Chi_Minh`, UTC+7**), so re-running on consecutive days when legal state is unchanged skips `PUT /pages/{id}` (`action: "unchanged"`).
  - When legal state changes, increments `version.number` (`current + 1`) cleanly on `PUT /pages/{id}` — or creates the page via `POST /pages` when absent.
  - Fails closed if any DOS Legal Core API call fails during a live write, preserving the existing Confluence page instead of overwriting it with an incomplete snapshot.

---

## Quickstart

### 1. Offline Dry-Run (No API Keys or Network Needed)

Preview the rendered Confluence Storage Format XHTML, `Sync Hash`, and `#545`-aligned drift alerts locally:

```bash
cd examples/confluence-legal-sync
node src/cli.mjs --offline --watchlist watchlist.example.json
# Or inspect full JSON report + rendered XHTML:
node src/cli.mjs --offline --watchlist watchlist.example.json --json
```

### 2. Live Dry-Run (Fetch DOS Legal Core, Preview Confluence XHTML Without Writing)

```bash
export DOS_API_KEY="dos_sk_..."
node src/cli.mjs --dry-run --watchlist watchlist.example.json --as-of 2026-07-01
```

### 3. Live Idempotent Sync to Confluence Cloud

```bash
export DOS_API_KEY="dos_sk_..."
export CONFLUENCE_BASE_URL="https://your-site.atlassian.net/wiki/api/v2"
export CONFLUENCE_EMAIL="compliance-bot@example.com"
export CONFLUENCE_API_TOKEN="your-atlassian-api-token"
export CONFLUENCE_SPACE_ID="123456"
export CONFLUENCE_PAGE_TITLE="Vietnam Legal Knowledge Base — Compliance Watchlist"
node src/cli.mjs --watchlist watchlist.example.json
```

Or target an existing page directly with `--page-id <numeric-id>` (or `CONFLUENCE_PAGE_ID`).

---

## Security Controls

- **Strict HTTPS URL Allowlists:** Pins DOS Legal Core to `https://api.dos.ai/v1/law` (`beta-api.dos.ai` optional), Confluence Cloud REST API v2 strictly to `https://<site>.atlassian.net/wiki/api/v2`, Luat.app reference links to `https://luat.app/`, and TTHC portal links strictly to `https://dichvucong.gov.vn/`.
- **SSRF & Redirect Guard:** Rejects embedded credentials, query/fragment injection on base URLs, non-default ports, path traversal (`..`), multi-level or non-Atlassian hostnames, and fails closed on every HTTP `3xx` redirect (`redirect: "manual"`). Enforces request timeouts (`15s`) and bounded response sizes (`2 MiB`).
- **XSS & Macro-Injection Prevention:** Every dynamic value (titles, Canonical URIs, owners, drift summaries, tariff notes, and `href` attributes) is strictly XML-escaped (`&`, `<`, `>`, `"`, `'`) with illegal XML 1.0 control characters stripped; `javascript:`, `data:`, and non-allowlisted URLs are rejected before rendering.
- **Deep Secret Redaction:** `redactSecrets` strips `DOS_API_KEY`, `CONFLUENCE_API_TOKEN`, `Basic ...` Base64 headers, `Bearer ...` tokens, Atlassian token prefixes (`ATATT3x...`), and JSON secret fields from all logs and error messages.
- **Pre-HTTP Input Validation:** Strictly validates Canonical ELI/AKN URIs, DVCQG TTHC codes/slugs, 2/4/6/8-digit HS codes, 21 canonical tariff regimes, real calendar ISO dates (`YYYY-MM-DD`), Atlassian email format, and numeric Confluence v2 `pageId`/`spaceId`.

---

## Offline Verification

```bash
node --test test/*.test.mjs
```

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Verify statutory effectiveness, Administrative Procedures (TTHC) directly on `https://dichvucong.gov.vn/`, and HS/FTA tariff rulings with Vietnam Customs or a licensed professional before acting.
