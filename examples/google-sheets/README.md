# Google Sheets Legal Formulas (`examples/google-sheets/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Use **DOS Legal Core (`https://api.dos.ai/v1/law`)** directly inside Google Sheets cells — no local server, terminal, or coding required.

---

## Available Custom Formulas

| Formula | Parameters | What It Does |
|---|---|---|
| `=LUAT_TRA_CUU(query, domains, limit)` | `query` (required), `domains` (optional, comma-separated e.g. `"tax,einvoice"`), `limit` (optional `1..50`, default `3`) | Searches Vietnamese legal documents via `POST /v1/law/search` and returns top citations with effectiveness status, `valid_range`, Canonical URI, official URL, and excerpt. |
| `=LUAT_HIEU_LUC(uriOrCitation, asOfDate)` | `uriOrCitation` (Canonical URI like `"vn/nd/2020/123-nd-cp/art-10"` or citation like `"123/2020/NĐ-CP"`), `asOfDate` (optional `YYYY-MM-DD` or date cell, defaults to today) | Checks deterministic point-in-time status via `POST /v1/law/effectiveness` (auto-resolving non-URI citations through `/citations/verify` first) and returns `Còn hiệu lực` / `Hết hiệu lực` / `Sửa đổi một phần` / `Chưa có hiệu lực` with details. |
| `=LUAT_XAC_MINH(citation, asOfDate)` | `citation` (required, e.g. `"Điều 10 Nghị định 123/2020/NĐ-CP"` or Canonical URI), `asOfDate` (optional `YYYY-MM-DD`) | Anti-hallucination check via `POST /v1/law/citations/verify` returning verification verdict, existence, point-in-time validity, Canonical URI, and official source URL. |
| `=DOS_LAW_TEMPLATES(query, sourceType, domain, asOfDate)` | `query` (optional keyword/form code), `sourceType` (optional: `"all"`, `"curated_contract"`, `"procedure"`, `"appendix"`), `domain` (optional legal domain), `asOfDate` (optional `YYYY-MM-DD`) | Searches Vietnamese official `.gov.vn` templates and curated `.docx` contracts via `GET /v1/law/templates`, returning a formula-safe table (`id`, `title`, `form_code`, `source_type`, `effectiveness_status`, and strictly verified `.gov.vn`/`vbpl.vn`/`quochoi.vn` or pinned `api.dos.ai` `.docx` URL). |
| `=DOS_LAW_CONTRACT_DOCX(curatedId, asOfDate)` | `curatedId` (required `curated:<slug>`, 9..128 chars, e.g. `"curated:hdld-xac-dinh-thoi-han"`), `asOfDate` (optional `YYYY-MM-DD`) | Fetches curated contract metadata via `GET /v1/law/templates/{id}`, returning title, language (`vi`/`vi-en`), placeholders summary, compliance notes, and strictly validated `.docx` download URL pinned to `https://api.dos.ai`. |
| `=DOS_LAW_HS_SEARCH(query, chapter, regime, asOfDate, limit)` | `query` (optional product description or HS prefix), `chapter` (optional 2-digit chapter e.g. `"09"`), `regime` (optional 21 canonical regimes e.g. `"EVFTA"`), `asOfDate` (optional `YYYY-MM-DD`), `limit` (optional `1..50`, default `10`) | Searches Vietnam HS nomenclature via `GET /v1/law/hs-codes` and returns a formula-safe table with HS code, formatted code, description, unit, MFN rate, best FTA regime/rate, C/O form, and statutory provenance. |
| `=DOS_LAW_HS_DETAIL(hsCode, regime, asOfDate)` | `hsCode` (required 2/4/6/8-digit HS code, e.g. `"09012110"` or `"0901.21.10"`, validated via `normalizeHsCodeInput`), `regime` (optional filter), `asOfDate` (optional `YYYY-MM-DD`) | Fetches full HS code detail and active MFN/FTA/VAT/SCT tariff schedules via `GET /v1/law/hs-codes/{code}` with C/O form metadata and statutory Decree provenance. |
| `=DOS_LAW_HS_CALCULATE(hsCode, cifValue, currency, exchangeRateVnd, regime, asOfDate)` | `hsCode` (required 2/4/6/8-digit HS code), `cifValue` (required `> 0`), `currency` (`"VND"` default or `"USD"`), `exchangeRateVnd` (**required `> 0` when `currency="USD"`**), `regime` (default `"MFN"`, e.g. `"EVFTA"`, `"ATIGA"`), `asOfDate` (optional `YYYY-MM-DD`) | Deterministic Vietnam import duty, SCT, VAT, total tax, and VND landed-cost breakdown via `POST /v1/law/hs-codes/calculate`. |
| `=DOS_LAW_PROCEDURES(query, level, agencyCode, category, fullProcess, limit)` | `query` (optional keyword/code, 1..200 chars), `level` (optional `"ministry"`, `"province"`, or `"ward"`), `agencyCode` (optional e.g. `"G12"`), `category` (optional), `fullProcess` (optional `TRUE`/`FALSE`), `limit` (optional `1..50`, default `10`) | Searches Vietnam Administrative Procedures (TTHC) from DVCQG via `GET /v1/law/procedures` and returns a formula-safe table with legal-basis drift indicators and strictly verified `https://dichvucong.gov.vn/` URLs. |
| `=DOS_LAW_PROCEDURE_DETAIL(codeOrSlug, asOfDate)` | `codeOrSlug` (required DVCQG code e.g. `"1.000123"` or slug, validated via `normalizeProcedureCodeOrSlug`), `asOfDate` (optional `YYYY-MM-DD`) | Fetches full TTHC detail via `GET /v1/law/procedures/{codeOrSlug}` including execution methods, fees, dossier checklist, legal-basis drift alerts (`expired`, `partially_repealed`, `amended`, `not_yet_effective`), and verified `https://dichvucong.gov.vn/` URL. |

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Always verify HS classification, C/O eligibility, and customs declarations with a licensed customs broker or Vietnamese customs authorities.

---

## Non-Developer Setup Guide (5 Minutes)

1. **Get your API key:** Sign in at [`https://app.dos.ai`](https://app.dos.ai) (see [Luat.app API & MCP](https://luat.app/api-mcp)) and copy your `dos_sk_...` API key.
2. **Open Apps Script in Google Sheets:**
   - Open your spreadsheet in Google Sheets.
   - Click **Extensions → Apps Script** in the top menu.
3. **Paste [`Code.gs`](./Code.gs):**
   - Delete any starter `myFunction()` code in `Code.gs`.
   - Copy the entire contents of [`Code.gs`](./Code.gs), paste it into the editor, and click the **Save** icon (`Ctrl+S` / `Cmd+S`).
4. **Store your API key securely in Script Properties:**
   - In the left sidebar of Apps Script, click the gear icon (**Project Settings**).
   - Scroll down to **Script Properties → Add script property**.
   - Set **Property** to `DOS_API_KEY` and **Value** to your `dos_sk_...` key, then click **Save script properties**.
   - *(Never paste your API key directly into `Code.gs` or spreadsheet cells!)*
5. **Optional connection test (authorizes external API access):**
   - Return to **Editor (`Code.gs`)**, select `kiemTraKetNoiDosLaw` in the top function dropdown, and click **Run**.
   - Approve the Google authorization prompt when asked so Apps Script can call `https://api.dos.ai/v1/law`.
6. **Use formulas in your sheet:**
   - Cell `A2`: `hóa đơn điện tử khởi tạo từ máy tính tiền`
   - Cell `B2`: `=LUAT_TRA_CUU(A2, "tax,einvoice", 3)`
   - Cell `C2`: `=LUAT_HIEU_LUC("vn/nd/2020/123-nd-cp/art-10", "2026-07-01")`
   - Cell `D2`: `=LUAT_XAC_MINH("Điều 10 Nghị định 123/2020/NĐ-CP")`
   - Cell `A5`: `=DOS_LAW_TEMPLATES("hợp đồng lao động", "curated_contract", "labor", "2026-07-01")`
   - Cell `A15`: `=DOS_LAW_CONTRACT_DOCX("curated:hdld-xac-dinh-thoi-han", "2026-07-01")`
   - Cell `A25`: `=DOS_LAW_HS_SEARCH("cà phê", "09", "EVFTA", "2026-01-01", 10)`
   - Cell `A38`: `=DOS_LAW_HS_DETAIL("0901.21.10", "", "2026-01-01")`
   - Cell `A52`: `=DOS_LAW_HS_CALCULATE("09012110", 10000, "USD", 25500, "EVFTA", "2026-01-01")`
   - Cell `A66`: `=DOS_LAW_PROCEDURES("đăng ký doanh nghiệp", "province", "", "", TRUE, 10)`
   - Cell `A80`: `=DOS_LAW_PROCEDURE_DETAIL("1.000123", "2026-01-01")`

---

## Caching, Rate Limits & Troubleshooting

- **10-minute automatic cache:** Identical formula calls are cached in `CacheService.getScriptCache()` for 600 seconds so spreadsheet recalculations stay fast and save API quota.
- **`Lỗi cấu hình: Chưa thiết lập DOS_API_KEY...`:** Check **Project Settings → Script Properties** and ensure the property name is exact: `DOS_API_KEY`.
- **`Lỗi 401 (UNAUTHORIZED)`:** Your key is invalid or revoked; generate a fresh key at [`app.dos.ai`](https://app.dos.ai).
- **`Lỗi 402 (Payment Required)`:** Upgrade your plan or top up credits at [`https://app.dos.ai/billing`](https://app.dos.ai/billing).
- **`Lỗi 429 (Rate Limit)`:** Too many spreadsheet cells recalculated at once; wait for the `Retry-After` interval and let cached results settle.
