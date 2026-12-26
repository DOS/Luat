# Vietnam Statutory Legal, Tax & BHXH Deadline Calendar (`.ics` RFC 5545) Generator

> **Language:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency Node.js 20+ ESM starter generating **RFC 5545 iCalendar (`.ics`)** feeds, JSON/Markdown schedules, a hardened local `.ics` subscription HTTP server, and Slack/Teams/generic webhook reminders for Vietnamese enterprise tax, BHXH, e-invoice, and corporate statutory deadlines — optionally enriched via **DOS Legal Core** (`https://api.dos.ai/v1/law`).

> **Disclaimer (EN):** Not legal or tax advice. For general Vietnamese statutory compliance calendar reference only — deadlines, holiday extensions, and enterprise-specific obligations may change by official Government/Ministry notices. Always verify against official statutory texts on `https://luat.app/`, `https://thuedientu.gdt.gov.vn/`, `https://dichvucong.baohiemxahoi.gov.vn/`, and `https://dichvucong.gov.vn/`, and consult a licensed lawyer or certified tax adviser before filing.
>
> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý hoặc thuế. Lịch nghĩa vụ chỉ mang tính tham khảo chung theo quy định pháp luật Việt Nam — thời hạn kê khai, lịch nghỉ lễ/bù và nghĩa vụ cụ thể của doanh nghiệp có thể thay đổi theo thông báo chính thức của cơ quan nhà nước. Luôn đối chiếu văn bản quy phạm pháp luật chính thức trên `https://luat.app/`, `https://thuedientu.gdt.gov.vn/`, `https://dichvucong.baohiemxahoi.gov.vn/` và `https://dichvucong.gov.vn/`, đồng thời tham khảo luật sư hoặc chuyên gia thuế trước khi kê khai, nộp thuế hoặc đóng BHXH.

## Statutory Deadlines & Regulatory Cutovers Covered (`2025`–`2027`)

| Domain | Legal Basis (Canonical URI) | Statutory Rule & Rollover Behavior |
| --- | --- | --- |
| **Monthly VAT & PIT Filing** | Pre-`2026-07-01`: `vn/luat/2019/38-2019-qh14#dieu_44`, `vn/nd/2020/126-nd-cp` (Law `38/2019/QH14`, Decree `126/2020/NĐ-CP`); From `2026-07-01`: `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp` (Law `108/2025/QH15`, Decree `252/2026/NĐ-CP` Art. 10) | 20th day of the following month (`--cadence monthly`). Rolls forward to the next business day on Sat/Sun or Vietnam public holidays (Art. 86 Circular `80/2021/TT-BTC`). |
| **Quarterly VAT & PIT Filing** | Pre-`2026-07-01`: `vn/luat/2019/38-2019-qh14#dieu_44`, `vn/nd/2020/126-nd-cp`; From `2026-07-01`: `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp` (Art. 10) | Last day of the 1st month of the next quarter (`--cadence quarterly`, e.g., `01-31`, `04-30`, `07-31`, `10-31`). Rolls forward past weekends & holidays (e.g., `2026-04-30` Reunification Day + `05-01` Labor Day + weekend -> `2026-05-04`). |
| **Quarterly Provisional CIT** | Pre-`2026-07-01`: `vn/luat/2019/38-2019-qh14#dieu_55`, `vn/nd/2020/126-nd-cp`, `vn/nd/2022/91-nd-cp`; From `2026-07-01`: `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp` (Art. 24(2) & Art. 24(3)(a)) | Corporate entities only: 30th day of the 1st month of the next quarter before `2026-07-01`, switching to the **last day of the 1st month of the next quarter** from `2026-07-01` (`2026-07-31`, `2026-10-31`, `2027-01-31`, etc.) per Decree `252/2026/NĐ-CP` Art. 24(2), while retaining the Fiscal Q4 `>= 80%` cumulative annual CIT floor (Art. 24(3)(a)) aligned to `fiscal_year_end_month`. Rolls forward on weekends/holidays. |
| **Annual PIT, CIT Finalization & Audited Financial Statements** | `vn/luat/2019/38-2019-qh14#dieu_44`, `vn/nd/2020/126-nd-cp` (pre-`2026-07-01`); `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp` (from `2026-07-01`); `vn/luat/2015/88-2015-qh13#dieu_29`, `vn/luat/2011/67-2011-qh12` | Calendar-year **Annual PIT Finalization** always stays anchored to `03-31` (employers/organizations) or `04-30` (`individual` self-finalization); corporate **Annual CIT Finalization** is due on the last day of the 3rd month post-FYE; **Annual Financial Statements & Statutory Audit** are due strictly **90 days** after FYE (Art. 29(3) Law `88/2015/QH13`, e.g., Jun 29 for Mar 31 FYE, Sep 28 for Jun 30 FYE, Dec 29 for Sep 30 FYE). |
| **Monthly BHXH / BHYT / BHTN Contributions** | `vn/luat/2024/41-2024-qh15#dieu_34` (Law `41/2024/QH15`, effective `2025-07-01`, superseding `58/2014/QH13` / `vn/luat/2014/58-2014-qh13`) | Pre-`2025-07`: last working day of the same month (`58/2014/QH13`). From `2025-07` onward (Art. 34(4) `41/2024/QH15`): statutory deadline is the **last working day of the following month** (adjusting backward within that month on weekends/public holidays). |
| **Major Regulatory Cutovers** | `vn/nd/2025/70-nd-cp`, `vn/luat/2024/48-2024-qh15`, `vn/nd/2025/168-nd-cp`, `vn/luat/2024/41-2024-qh15`, `vn/luat/2025/76-2025-qh15`, `vn/luat/2025/108-2025-qh15`, `vn/nd/2026/252-nd-cp`, `vn/nd/2026/254-nd-cp` | `2025-06-01` Decree `70/2025/NĐ-CP`; `2025-07-01` Law `48/2024/QH15` (`5,000,000 VND` cashless VAT), Decree `168/2025/NĐ-CP` (`#545` replacing `01/2021/NĐ-CP`), Law `41/2024/QH15` BHXH, Law `76/2025/QH15` Beneficial Ownership; `2026-07-01` Tax Administration Law `108/2025/QH15` (superseding `38/2019/QH14`), Decree `252/2026/NĐ-CP` tax administration guidance (Art. 74(3)(a)–(b) replacing `126/2020/NĐ-CP` & `91/2022/NĐ-CP`, Art. 24(2) month-end provisional CIT) & Decree `254/2026/NĐ-CP` e-invoice cutover replacing `123/2020/NĐ-CP` & `70/2025/NĐ-CP`. |

Every generated event records both **`nominal_date`** and **`effective_due_date`** (plus `rollover_applied`, `rollover_days`, and `skipped_days`) so accountants and auditors can trace exact Circular `80/2021/TT-BTC` holiday rollovers — including Tet (`2026-02-20` -> `2026-02-23`), Reunification/Labor Day (`2026-04-30` -> `2026-05-04`), Hung Kings' Day, National Day, and user-supplied `--holiday YYYY-MM-DD` overrides.

## RFC 5545 iCalendar (`.ics`) Compliance

- Strict **`CRLF` (`\r\n`)** line endings across the entire file.
- **75-octet UTF-8 line folding** (RFC 5545 §3.1) iterating strictly by Unicode code points — multi-byte Vietnamese diacritics (`Nghị định`, `Quyết toán thuế`, `Chủ sở hữu hưởng lợi`) are never split mid-UTF-8 sequence.
- Full **`TEXT` escaping** (`\\`, `\;`, `\,`, `\n`) and ASCII control-character stripping.
- Deterministic **`UID`** (`<slug>@luat.app`), **`DTSTAMP`**, **`VALUE=DATE`** all-day `DTSTART`/`DTEND` (exclusive next-day end date), **`VTIMEZONE`** (`Asia/Ho_Chi_Minh`, `+0700` `ICT`), **`VALARM`** advance reminders (`-P7D`, `-P1D`), and plain EN/VI disclaimers in both `X-WR-CALDESC` and every `VEVENT` `DESCRIPTION`.

## Live DOS Legal Core Enrichment (Optional)

In `--live` mode (with server-side `DOS_API_KEY`), the engine enriches the deterministic statutory schedule against `https://api.dos.ai/v1/law`:
- **`POST /v1/law/compliance/obligations`**: Queries tenant-scoped compliance rules across all 12 months of the target year by default (or explicit `--enrich-periods`, surfacing uncovered periods as `partial` warnings) using `entity_profile` (or saved `entity_profile_id`). Never sends client-side tenant organization identifiers (always server-bound via `DOS_API_KEY`). Enforces **Gate 4 fail-closed**: only rules with `status === "human_approved"` and non-empty `source_version_ids` are added to the calendar (rules with `due_date: null` are explicitly logged in `warnings`).
- **`POST /v1/law/recent-changes`**: Appends newly published or upcoming regulatory changes effective in the target year, tagging `preliminary: true` alerts with `[PRELIMINARY]` and `STATUS:TENTATIVE` until verified.

## Security Hardening

- **Zero external runtime npm dependencies** — pure Node.js >= 20 ESM built-ins (`node:http`, `node:crypto`, `node:dns`, `node:net`, `node:fs`).
- **SSRF & DNS-pinned rebinding protection** — `DOS_LAW_BASE_URL` allowlists only `https://api.dos.ai/v1/law` (and `beta-api.dos.ai`); outbound webhook emitter requires public `https://` FQDNs, resolves DNS A/AAAA records, blocks loopback, RFC 1918, CGNAT (`100.64.0.0/10`), link-local/cloud metadata (`169.254.169.254`), and private IPv6 ranges, and pins the TCP connection to the verified IP with TLS SNI preserved; HTTP redirects are strictly disabled (`redirect: "error"` + explicit 3xx rejection).
- **Local server hardening** — binds `127.0.0.1` by default, enforces strict HTTP `Host` header allowlist (`403 FORBIDDEN_HOST`), caps request bodies at `64 KiB` (`413 PAYLOAD_TOO_LARGE` + `Connection: close`), blocks inbound `dos_sk_` keys (`400 CLIENT_API_KEY_FORBIDDEN`), and deeply redacts API keys, webhook paths, and secrets across logs and error responses.

## Quickstart

```bash
cd examples/vn-statutory-deadline-calendar

# 1. Generate deterministic 2026 quarterly .ics calendar (offline)
node src/cli.mjs generate --year 2026 --cadence quarterly --format ics --offline --output vn-deadlines-2026.ics

# 2. Generate 2025 monthly JSON or Markdown schedule (includes 2025-07-01 statutory cutovers)
node src/cli.mjs generate --year 2025 --cadence monthly --format json --offline
node src/cli.mjs generate --year 2026 --cadence quarterly --format markdown --offline

# 3. Start local RFC 5545 .ics subscription server (subscribe from local desktop Apple Calendar / Outlook;
#    for Google Calendar, import the generated .ics file or expose behind an authenticated public HTTPS gateway)
node src/cli.mjs serve --offline --host 127.0.0.1 --port 8789
#   GET http://127.0.0.1:8789/calendar.ics?year=2026&cadence=quarterly
#   GET http://127.0.0.1:8789/calendar.json?year=2026&cadence=monthly
#   GET http://127.0.0.1:8789/healthz

# 4. Preview upcoming 14-day Slack/Teams/generic webhook reminder digest (dry-run)
node src/cli.mjs remind --year 2026 --cadence quarterly --from 2026-04-25 --window-days 14 --webhook-format slack --dry-run --offline

# 5. Run full unit, RFC 5545 UTF-8 folding, holiday rollover & HTTP loopback test suite
node --test test/*.test.mjs
```

To enable live DOS Legal Core enrichment or outbound webhook pushes, copy `.env.example` to `.env`, set `DOS_API_KEY` (and a strong random `>= 32`-byte `CALENDAR_WEBHOOK_SECRET` if signing webhook deliveries), and run with `node --env-file=.env src/cli.mjs generate --live` or `npm run serve:env`.
