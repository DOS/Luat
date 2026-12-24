# Google Sheets Legal Formulas (`examples/google-sheets/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Use **DOS Legal Core (`https://api.dos.ai/v1/law`)** directly inside Google Sheets cells — no local server, terminal, or coding required. Includes full **Vietnam HS/FTA Tariff (21 regimes)** and **DVCQG Administrative Procedures (TTHC) + Legal-Basis Drift** formulas alongside legal search, effectiveness checks, citation verification, and official templates.

---

## Available Custom Formulas

| Formula | Parameters | What It Does |
|---|---|---|
| `=LUAT_TRA_CUU(query, domains, limit)` | `query` (required), `domains` (optional, comma-separated e.g. `"tax,einvoice"`), `limit` (optional `1..50`, default `3`) | Searches Vietnamese legal documents via `POST /v1/law/search` and returns top citations with effectiveness status, `valid_range`, Canonical URI, official URL, and excerpt. |
| `=LUAT_HIEU_LUC(uriOrCitation, asOfDate)` | `uriOrCitation` (Canonical URI like `"vn/nd/2020/123-nd-cp/art-10"` or citation like `"123/2020/NĐ-CP"`), `asOfDate` (optional `YYYY-MM-DD` or date cell, defaults to today in `Asia/Ho_Chi_Minh`) | Checks deterministic point-in-time status via `POST /v1/law/effectiveness` (auto-resolving non-URI citations through `/citations/verify` first) and returns `Còn hiệu lực` / `Hết hiệu lực` / `Sửa đổi một phần` / `Chưa có hiệu lực` with details. |
| `=LUAT_XAC_MINH(citation, asOfDate)` | `citation` (required, e.g. `"Điều 10 Nghị định 123/2020/NĐ-CP"` or Canonical URI), `asOfDate` (optional `YYYY-MM-DD`) | Anti-hallucination check via `POST /v1/law/citations/verify` returning verification verdict, existence, point-in-time validity, Canonical URI, and official source URL. |
| `=DOS_LAW_TEMPLATES(query, sourceType, domain, asOfDate)` | `query` (optional keyword/form code), `sourceType` (optional: `"all"`, `"curated_contract"`, `"procedure"`, `"appendix"`), `domain` (optional legal domain), `asOfDate` (optional `YYYY-MM-DD`) | Searches Vietnamese official `.gov.vn` templates and curated `.docx` contracts via `GET /v1/law/templates`, returning a formula-safe table (`id`, `title`, `form_code`, `source_type`, `effectiveness_status`, and strictly verified `.gov.vn`/`vbpl.vn`/`quochoi.vn` or pinned `api.dos.ai` `.docx` URL). |
| `=DOS_LAW_CONTRACT_DOCX(curatedId, asOfDate)` | `curatedId` (required `curated:<slug>`, 9..128 chars, e.g. `"curated:hdld-xac-dinh-thoi-han"`), `asOfDate` (optional `YYYY-MM-DD`) | Fetches curated contract metadata via `GET /v1/law/templates/{id}`, returning title, language (`vi`/`vi-en`), placeholders summary, compliance notes, and strictly validated `.docx` download URL pinned to `https://api.dos.ai`. |
| `=DOS_LAW_HS_TARIFF(hsCode, regime, asOfDate)` | `hsCode` (required 2/4/6/8-digit HS code, e.g. `"0901.21.10"`), `regime` (optional, 21 canonical regimes e.g. `"EVFTA"`, `"ATIGA"`, `"CPTPP"`), `asOfDate` (optional `YYYY-MM-DD`, defaults to today in `Asia/Ho_Chi_Minh`) | Looks up Vietnam HS/FTA tariff schedules via `GET /v1/law/hs-codes/{code}`, comparing MFN vs FTA rate, C/O form (`EUR.1`, `Form D`, etc.), full `rates[]` table, and statutory Decree provenance. |
| `=DOS_LAW_HS_SEARCH(query, limit)` *(or `(query, chapter, regime, asOfDate, limit)`)* | `query` (product description or HS prefix), `limit` (`1..50`, default `10`), or full 5-arg filter form with 2-digit `chapter`, 21-regime `regime`, and `asOfDate` | Searches Vietnam HS nomenclature via `GET /v1/law/hs-codes` and returns a formula-safe table with HS code, formatted code, description, unit, MFN rate, best FTA regime/rate, C/O form, and statutory provenance. |
| `=DOS_LAW_HS_DETAIL(hsCode, regime, asOfDate)` | `hsCode` (required 2/4/6/8-digit HS code, e.g. `"09012110"` or `"0901.21.10"`, validated via `normalizeHsCodeInput`), `regime` (optional filter), `asOfDate` (optional `YYYY-MM-DD`) | Fetches full HS code detail and active MFN/FTA/VAT/SCT tariff schedules via `GET /v1/law/hs-codes/{code}` with C/O form metadata and statutory Decree provenance. |
| `=DOS_LAW_HS_CALCULATE(hsCode, cifValue, currency, exchangeRateVnd, regime, asOfDate)` | `hsCode` (required 2/4/6/8-digit HS code), `cifValue` (required `> 0`), `currency` (`"VND"` default or `"USD"`), `exchangeRateVnd` (**required `> 0` when `currency="USD"`**), `regime` (default `"MFN"`, e.g. `"EVFTA"`, `"ATIGA"`), `asOfDate` (optional `YYYY-MM-DD`) | Deterministic Vietnam import duty, SCT, VAT, total tax, and VND landed-cost breakdown via `POST /v1/law/hs-codes/calculate`. |
| `=DOS_LAW_TTHC(codeOrSlug, asOfDate)` | `codeOrSlug` (required official DVCQG code e.g. `"1.001193"`, `"1.004602"`, `"2.002043"`, or slug), `asOfDate` (optional `YYYY-MM-DD`, defaults to today in `Asia/Ho_Chi_Minh`) | Fetches full DVCQG Administrative Procedure (TTHC) detail via `GET /v1/law/procedures/{codeOrSlug}` including execution methods, fees, dossier checklist, legal-basis drift alerts (e.g., Decree `01/2021/NĐ-CP` expired and replaced by Decree `168/2025/NĐ-CP`), and strictly verified `https://dichvucong.gov.vn/` URL. |
| `=DOS_LAW_TTHC_SEARCH(query, limit)` | `query` (keyword or DVCQG code, 1..200 chars), `limit` (optional `1..50`, default `10`) | Searches Vietnam Administrative Procedures (TTHC) via `GET /v1/law/procedures` and returns a formula-safe table with legal-basis drift indicators and strictly verified `https://dichvucong.gov.vn/` URLs. |
| `=DOS_LAW_PROCEDURES(query, level, agencyCode, category, fullProcess, limit)` | `query` (optional keyword/code, 1..200 chars), `level` (optional `"ministry"`, `"province"`, or `"ward"`), `agencyCode` (optional e.g. `"G12"`), `category` (optional), `fullProcess` (optional `TRUE`/`FALSE`), `limit` (optional `1..50`, default `10`) | Filtered TTHC search via `GET /v1/law/procedures` supporting administrative level, agency code, category, and full-process online filters. |
| `=DOS_LAW_PROCEDURE_DETAIL(codeOrSlug, asOfDate)` | `codeOrSlug` (required DVCQG code e.g. `"2.002043"` or slug, validated via `normalizeProcedureCodeOrSlug`), `asOfDate` (optional `YYYY-MM-DD`, defaults to today in `Asia/Ho_Chi_Minh`) | Backwards-compatible alias for `=DOS_LAW_TTHC(codeOrSlug, asOfDate)`. |

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. (*Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.*) Always verify HS classification, C/O eligibility, customs declarations, and administrative procedure checklists directly on [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) or with a licensed lawyer, customs broker, or Vietnamese competent authority.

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
   - Cell `A25`: `=DOS_LAW_HS_TARIFF("0901.21.10", "EVFTA", "2026-01-01")`
   - Cell `A38`: `=DOS_LAW_HS_SEARCH("cà phê", 10)`
   - Cell `A52`: `=DOS_LAW_HS_CALCULATE("09012110", 10000, "USD", 25500, "EVFTA", "2026-01-01")`
   - Cell `A66`: `=DOS_LAW_TTHC_SEARCH("đăng ký khai sinh", 10)` *(returns official MOJ/DVCQG code `1.001193`)*
   - Cell `A80`: `=DOS_LAW_TTHC("2.002043", "2026-01-01")` *(flags expired Decree `01/2021/NĐ-CP` replaced by Decree `168/2025/NĐ-CP`)*
   - Cell `A94`: `=DOS_LAW_TTHC("1.004602")` *(international travel license, defaults to today in `Asia/Ho_Chi_Minh`)*

---

## Caching, Security, Rate Limits & Offline Verification

- **10-minute automatic cache (`CacheService`) with degraded/error no-cache guard:** Healthy 2xx formula results are cached in `CacheService.getScriptCache()` for `600` seconds. Any HTTP/network error response OR degraded response (`degraded: true` or `Cache-Control: no-store`) is **never cached** so transient fallbacks cannot poison spreadsheet cells.
- **Vietnam timezone default (`Asia/Ho_Chi_Minh`):** Omitted `asOfDate` arguments automatically default to today in `Asia/Ho_Chi_Minh`, and invalid calendar dates (e.g., `2026-02-30`) are rejected before any HTTP call.
- **Strict URL sanitization & secret redaction:** Outbound API calls are pinned strictly to `https://api.dos.ai/v1/law`, DVCQG links are allowlisted strictly to `https://dichvucong.gov.vn/`, formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) are escaped, and `DOS_API_KEY` / `Bearer` tokens are masked from all error strings.
- **Offline verification (for developers):** Use [`sheets-core.mjs`](./sheets-core.mjs) and run `node --test tests/sheets-excel-hs-tthc.test.mjs` from the repository root (zero external dependencies).
- **`Lỗi cấu hình: Chưa thiết lập DOS_API_KEY...`:** Check **Project Settings → Script Properties** and ensure the property name is exact: `DOS_API_KEY`.
- **`Lỗi 401 (UNAUTHORIZED)`:** Your key is invalid or revoked; generate a fresh key at [`app.dos.ai`](https://app.dos.ai).
- **`Lỗi 402 (Payment Required)`:** Upgrade your plan or top up credits at [`https://app.dos.ai/billing`](https://app.dos.ai/billing).
- **`Lỗi 429 (Rate Limit)`:** Too many spreadsheet cells recalculated at once; wait for the `Retry-After` interval and let cached results settle.
