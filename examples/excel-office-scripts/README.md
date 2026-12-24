# Microsoft Excel Office Scripts (`examples/excel-office-scripts/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Use **DOS Legal Core (`https://api.dos.ai/v1/law`)** directly inside **Microsoft Excel on the web** and **Microsoft 365 Desktop** via TypeScript Office Scripts (`.osts`) — zero local server, zero third-party packages, full **Vietnam HS/FTA Tariff (21 regimes)** & **DVCQG TTHC Legal-Basis Drift Audit**, and a Power Automate secure key flow.

---

## Included Files & Supported Workflows

| File / Workflow | Endpoint | What It Does |
|---|---|---|
| [`dos-law-excel.osts`](./dos-law-excel.osts) | `https://api.dos.ai/v1/law` | Ready-to-paste Excel Office Script exposing `main(workbook, apiKey, action, ...)` plus `traCuuLuat`, `kiemTraHieuLuc`, `xacMinhTrichDan`, `runActiveTableBatch`, `writePreFetchedTableResults`, `lookupTemplatesBatch`, `lookupCuratedContractBatch`, `traCuuBieuMau`, `traCuuHopDongMau`, `traCuuMaHs`, `chiTietMaHs`, `tinhThueNhapKhauHs`, `lookupHsTariffBatch`, `traCuuThuTucHanhChinh`, `chiTietThuTucHanhChinh`, and `lookupProceduresBatch`. |
| [`dos-law-excel-core.mjs`](./dos-law-excel-core.mjs) | `https://api.dos.ai/v1/law` | Zero-dependency Node.js mirror used for offline unit & loopback HTTP verification, including `summarizeHsTariffRegime`, `auditProcedureLegalBasisDrift`, `#545` offline parity fixtures, and `formatPreFetchedBatchRows`. |
| [`power-automate-hs-tthc-flow.example.json`](./power-automate-hs-tthc-flow.example.json) | `https://api.dos.ai/v1/law` | Reference Power Automate Cloud Flow calling `/hs-codes/{code}`, `/hs-codes/calculate`, and `/procedures/{codeOrSlug}` with **Secure Inputs** and writing results via `action="write_pre_fetched"`. |

### Actions in `dos-law-excel.osts`

| `action` value | Function | Endpoint Called | Output |
|---|---|---|---|
| `batch_table` *(default, Excel interactive)* | `runActiveTableBatch` | `/effectiveness` (+ `/citations/verify` fallback), `/citations/verify`, or `/search` per row | Auto-fills 5 Vietnamese columns on the active Excel Table (`Canonical URI`, `Trạng thái hiệu lực`, `Khoảng hiệu lực (valid_range)`, `Nguồn chính thức (official_url)`, `Ghi chú / Cảnh báo`). |
| `tra_cuu` *(Excel interactive)* | `traCuuLuat` | `POST /v1/law/search` | Hybrid legal search filtered by optional `domains`, `limit` (`1..50`), and `as_of_date` (`YYYY-MM-DD`). |
| `kiem_tra_hieu_luc` *(Excel interactive)* | `kiemTraHieuLuc` | `POST /v1/law/effectiveness` (with `POST /v1/law/citations/verify` fallback for non-URI citations) | Deterministic point-in-time status (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`) with `valid_range` and modifying edges. |
| `xac_minh_trich_dan` *(Excel interactive)* | `xacMinhTrichDan` | `POST /v1/law/citations/verify` | Anti-hallucination citation check returning verdict, existence, effectiveness on date, Canonical URI, and `official_url`. *(When passed a bare Canonical URI `vn/...`, checks URI existence & effectiveness and labels it `URI tồn tại`.)* |
| `write_pre_fetched` *(Power Automate flow)* | `writePreFetchedTableResults` | None *(uses JSON from Power Automate's HTTP action)* | Writes Power Automate **HTTP** responses (`/effectiveness`, `/citations/verify`, `/search`, `/hs-codes/{code}`, `/hs-codes/calculate`, or `/procedures/{codeOrSlug}`) directly into the 5 Vietnamese table columns without calling `fetch()` inside the script. Requires a JSON array matching the table rows 1:1 (`{}` or `null` for blank rows). |
| `templates_batch` *(Excel interactive)* | `lookupTemplatesBatch` | `GET /v1/law/templates` | Batch-searches official Vietnamese `.gov.vn`/`vbpl.vn`/`quochoi.vn` templates and curated `.docx` contracts per table row (`source_type`: `all`, `curated_contract`, `procedure`, `appendix`), sanitizing every download URL and neutralizing formula injection. |
| `curated_contract_batch` *(Excel interactive)* | `lookupCuratedContractBatch` | `GET /v1/law/templates/{id}` | Batch-fetches curated contract metadata (`curated:<slug>`, 9..128 chars), returning title, language, placeholders summary, compliance notes, and strictly validated `.docx` download URLs pinned to `https://api.dos.ai`. |
| `tra_cuu_bieu_mau` *(Excel interactive)* | `traCuuBieuMau` | `GET /v1/law/templates` | Single-item template lookup from `inputText` or the active cell. |
| `hop_dong_mau` *(Excel interactive)* | `traCuuHopDongMau` | `GET /v1/law/templates/{id}` | Single-item curated contract `.docx` lookup from `inputText` or the active cell (`curated:<slug>`). |
| `hs_search` *(Excel interactive)* | `traCuuMaHs` | `GET /v1/law/hs-codes` | Searches Vietnam 2/4/6/8-digit HS nomenclature codes with MFN and best preferential FTA tariff highlights. |
| `hs_detail` *(Excel interactive)* | `chiTietMaHs` | `GET /v1/law/hs-codes/{code}` | Fetches full HS code detail (`rates[]`), `co_form` (`EUR.1`, `Form D`, etc.), and MFN vs FTA rate comparison across all 21 regimes (defaults `as_of` to today in `Asia/Ho_Chi_Minh`). |
| `hs_calculate` *(Excel interactive)* | `tinhThueNhapKhauHs` | `POST /v1/law/hs-codes/calculate` | Deterministic import duty, SCT, VAT, total tax, and VND landed-cost estimator (strictly requires `exchange_rate_vnd > 0` when `currency="USD"`). |
| `hs_tariff_batch` *(Excel interactive)* | `lookupHsTariffBatch` | `/hs-codes`, `/hs-codes/{code}`, or `/hs-codes/calculate` per row | Batch HS lookup, MFN vs FTA + C/O comparison, and landed-cost calculator over the active Excel Table (auto-detects `Mã HS`, `Trị giá CIF`, `Tiền tệ`, `Tỷ giá`, `Biểu thuế`, `Ngày tra cứu`). |
| `procedures_search` *(Excel interactive)* | `traCuuThuTucHanhChinh` | `GET /v1/law/procedures` | Searches Vietnam Administrative Procedures (TTHC) from DVCQG (`https://dichvucong.gov.vn/`) with drift indicators. |
| `procedure_detail` *(Excel interactive)* | `chiTietThuTucHanhChinh` | `GET /v1/law/procedures/{codeOrSlug}` | Fetches full TTHC detail, dossier counts, and point-in-time legal-basis drift audit (`has_drift_alert`, e.g., Decree `01/2021/NĐ-CP` expired and replaced by Decree `168/2025/NĐ-CP`; defaults `as_of_date` to today in `Asia/Ho_Chi_Minh`). |
| `procedures_batch` *(Excel interactive)* | `lookupProceduresBatch` | `/procedures` or `/procedures/{codeOrSlug}` per row | Batch TTHC lookup & legal-basis drift audit over the active Excel Table (official codes `1.001193`, `1.004602`, `2.002043`) with strict `https://dichvucong.gov.vn/` URL allowlist. |

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. (*Không phải tư vấn pháp lý, không phải tư vấn thuế và không phải tư vấn chuyên môn.*) Always verify HS classification, C/O eligibility, customs declarations, and administrative procedure checklists directly on [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) or with a licensed lawyer, customs broker, or Vietnamese competent authority.

---

## HS/FTA Tariff & DVCQG TTHC Usage Examples

### 1. HS/FTA Tariff & Landed-Cost Table (`action: "hs_tariff_batch"`)

| Mã HS *(Text)* | Trị giá CIF | Tiền tệ | Tỷ giá | Biểu thuế | Ngày tra cứu *(Text)* |
|---|---:|---|---:|---|---|
| `0901.21.10` | `10000` | `USD` | `25500` | `EVFTA` | `2026-01-01` |
| `09012110` | *(blank — tariff detail)* | | | `ATIGA` | `2026-01-01` |
| `cà phê rang` | *(blank — HS search)* | | | `EVFTA` | `2026-01-01` |

- Row 1 calls `POST /v1/law/hs-codes/calculate` (EVFTA `0%`, `C/O EUR.1 / REX`, VND landed cost).
- Row 2 calls `GET /v1/law/hs-codes/09012110?regime=ATIGA&as_of=2026-01-01` and writes `MFN 30% | ATIGA: 5% (C/O Form D) (tiết kiệm 25%)`.

### 2. DVCQG TTHC Legal-Basis Drift Audit Table (`action: "procedures_batch"`)

| Mã TTHC *(Text)* | Ngày tra cứu *(Text)* | Expected Drift Audit Result |
|---|---|---|
| `1.001193` | `2026-01-01` | *Đăng ký khai sinh* — `Ổn định (Không có drift)` + verified `https://dichvucong.gov.vn/` link |
| `1.004602` | `2026-01-01` | *Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế* — `Ổn định (Không có drift)` |
| `2.002043` | `2026-01-01` | *Đăng ký thành lập công ty cổ phần* — `CẢNH BÁO BIẾN ĐỘNG` flagging expired Decree `01/2021/NĐ-CP` (replaced by Decree `168/2025/NĐ-CP` effective `2025-07-01`) |

---

## Non-Developer Setup Guide (5 Minutes)

### Option A — Interactive Run in Excel on the Web / M365 Desktop

1. **Get your API key:** Sign in at [`https://app.dos.ai`](https://app.dos.ai) (see [Luat.app API & MCP](https://luat.app/api-mcp)) and copy your `dos_sk_...` API key.
2. **Prepare your Excel worksheet table:**
   - Add column headers in Row 1 and press `Ctrl+T` (`Cmd+T` on Mac) to create an Excel Table (`Trích dẫn / URI`, `Mã HS`, or `Mã TTHC` depending on the action).
   - Format `Mã HS`, `Mã TTHC`, and `Ngày tra cứu` columns as **Text** (`@`) so Excel preserves leading/trailing zeros and `YYYY-MM-DD` dates.
3. **Create the Office Script:**
   - Open the workbook in **Excel on the web** (or Microsoft 365 Excel Desktop).
   - Go to **Automate → New Script → Create in Code Editor**.
   - Delete the starter code, paste the entire contents of [`dos-law-excel.osts`](./dos-law-excel.osts), rename it to `DOS Law Check`, and click **Save script**.
4. **Run with runtime `apiKey` (never hardcoded):**
   - Click inside your Excel Table and click **Run** in the **Code Editor** pane.
   - Paste your `dos_sk_...` key into the **`apiKey`** parameter box, pick your `action` (`batch_table`, `hs_tariff_batch`, `procedures_batch`, etc.), optionally set `asOfDate` (defaults to today in `Asia/Ho_Chi_Minh`), and click **Run**.
   - *(Security rule: never paste `dos_sk_...` inside `.osts` source code or worksheet cells!)*

### Option B — Power Automate Secure Key Flow (Recommended for Teams)

Microsoft Office Scripts blocks `fetch()` when executed via Power Automate's headless **Run script** runner (`External API call support in Office Scripts`). See [`power-automate-hs-tthc-flow.example.json`](./power-automate-hs-tthc-flow.example.json) for a full HS/FTA & TTHC template:

1. Store `DOS_API_KEY` in a Power Automate **Environment Variable (Secret / Azure Key Vault)**.
2. In your Cloud Flow, loop over table rows (**Excel Online (Business) → List rows present in a table**) and add an **HTTP** action calling `https://api.dos.ai/v1/law/effectiveness`, `/citations/verify`, `/search`, `/hs-codes/{code}`, `/hs-codes/calculate`, or `/procedures/{codeOrSlug}` with header `Authorization: Bearer <secret>`.
3. On that **HTTP** action, click `...` → **Settings** and turn **ON** **Secure Inputs** (and **Secure Outputs** if desired) so `dos_sk_...` is masked from run history.
4. Collect the HTTP response objects into an array matching the table rows 1:1 in order (insert `{}` or `null` for any blank/skipped table row) and pass `string(bodyArray)` to **Excel Online (Business) → Run script** (`DOS Law Check`) with:
   - `apiKey`: leave blank `""`
   - `action`: `write_pre_fetched`
   - `preFetchedJson`: the JSON array string from the HTTP action
5. Teammates trigger the flow without ever touching the API key, and the script writes the Vietnamese columns cleanly with zero `fetch()` calls. *(Note: if your flow calls `/effectiveness` alone without merging `official_url`/`doc_number` from `/article` or `/citations/verify`, `Nguồn chính thức (official_url)` remains blank unless those optional fields are included in each JSON item.)*

---

## Date Validation, Degraded Responses, Rate Limits & Troubleshooting

- **Vietnam timezone (`Asia/Ho_Chi_Minh`) & `YYYY-MM-DD` validation:** Omitted `asOfDate` defaults to today in `Asia/Ho_Chi_Minh`. Format date cells as **Text** (`YYYY-MM-DD`, e.g., `2026-07-01`) so Excel does not rewrite dates to `DD/MM/YYYY`. Invalid dates like `2026-02-30` or `01/07/2026` are rejected row-by-row without crashing the batch.
- **Degraded response warning (`Cache-Control: no-store`):** If the API returns `degraded: true` or `Cache-Control: no-store`, both `dos-law-excel-core.mjs` and `dos-law-excel.osts` flag a Vietnamese degraded warning in `Ghi chú / Cảnh báo` and advise against caching partial results.
- **`fetch is not defined` in Power Automate:** Do not call `batch_table` / `hs_tariff_batch` / `procedures_batch` directly from Power Automate; use **Option B** (`HTTP` action with **Secure Inputs** + `action: "write_pre_fetched"`).
- **`Lỗi 401 (UNAUTHORIZED)`:** Check the runtime `apiKey` parameter or Power Automate **Secure Inputs**; generate a fresh key at [`https://app.dos.ai`](https://app.dos.ai).
- **`Lỗi 402 (Payment Required)`:** Upgrade your plan or top up credits at [`https://app.dos.ai/billing`](https://app.dos.ai/billing).
- **`Lỗi 429 (Rate Limit)`:** Too many rows called at once; wait for the `Retry-After` interval shown in the message or split large tables into smaller batches.
- **Offline verification (for developers):** Run `node --test examples/excel-office-scripts/templates.test.mjs tests/excel-office-scripts-and-skills.test.mjs tests/sheets-excel-hs-tthc.test.mjs` from the repository root (zero external dependencies, loopback HTTP only).
