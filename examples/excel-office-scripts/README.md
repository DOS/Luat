# Microsoft Excel Office Scripts (`examples/excel-office-scripts/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Use **DOS Legal Core (`https://api.dos.ai/v1/law`)** directly inside **Microsoft Excel on the web** and **Microsoft 365 Desktop** via TypeScript Office Scripts (`.osts`) — zero local server, zero third-party packages, and a Power Automate secure key flow.

---

## Included Files & Supported Workflows

| File / Workflow | Endpoint | What It Does |
|---|---|---|
| [`dos-law-excel.osts`](./dos-law-excel.osts) | `https://api.dos.ai/v1/law` | Ready-to-paste Excel Office Script exposing `main(workbook, apiKey, action, ...)` plus `traCuuLuat`, `kiemTraHieuLuc`, `xacMinhTrichDan`, `runActiveTableBatch`, `writePreFetchedTableResults`, `lookupTemplatesBatch`, `lookupCuratedContractBatch`, `traCuuBieuMau`, `traCuuHopDongMau`, `traCuuMaHs`, `chiTietMaHs`, `tinhThueNhapKhauHs`, `lookupHsTariffBatch`, `traCuuThuTucHanhChinh`, `chiTietThuTucHanhChinh`, and `lookupProceduresBatch`. |
| [`dos-law-excel-core.mjs`](./dos-law-excel-core.mjs) | `https://api.dos.ai/v1/law` | Zero-dependency Node.js mirror used for offline unit & loopback HTTP verification (`node --test tests/excel-office-scripts-and-skills.test.mjs`). |

### Actions in `dos-law-excel.osts`

| `action` value | Function | Endpoint Called | Output |
|---|---|---|---|
| `batch_table` *(default, Excel interactive)* | `runActiveTableBatch` | `/effectiveness` (+ `/citations/verify` fallback), `/citations/verify`, or `/search` per row | Auto-fills 5 Vietnamese columns on the active Excel Table (`Canonical URI`, `Trạng thái hiệu lực`, `Khoảng hiệu lực (valid_range)`, `Nguồn chính thức (official_url)`, `Ghi chú / Cảnh báo`). |
| `tra_cuu` *(Excel interactive)* | `traCuuLuat` | `POST /v1/law/search` | Hybrid legal search filtered by optional `domains`, `limit` (`1..50`), and `as_of_date` (`YYYY-MM-DD`). |
| `kiem_tra_hieu_luc` *(Excel interactive)* | `kiemTraHieuLuc` | `POST /v1/law/effectiveness` (with `POST /v1/law/citations/verify` fallback for non-URI citations) | Deterministic point-in-time status (`Còn hiệu lực`, `Sửa đổi một phần`, `Hết hiệu lực`, `Chưa có hiệu lực`) with `valid_range` and modifying edges. |
| `xac_minh_trich_dan` *(Excel interactive)* | `xacMinhTrichDan` | `POST /v1/law/citations/verify` | Anti-hallucination citation check returning verdict, existence, effectiveness on date, Canonical URI, and `official_url`. *(When passed a bare Canonical URI `vn/...`, checks URI existence & effectiveness and labels it `URI tồn tại`.)* |
| `write_pre_fetched` *(Power Automate flow)* | `writePreFetchedTableResults` | None *(uses JSON from Power Automate's HTTP action)* | Writes Power Automate **HTTP** responses directly into the 5 Vietnamese table columns without calling `fetch()` inside the script. Requires a JSON array matching the table rows 1:1 (`{}` or `null` for blank rows). |
| `templates_batch` *(Excel interactive)* | `lookupTemplatesBatch` | `GET /v1/law/templates` | Batch-searches official Vietnamese `.gov.vn`/`vbpl.vn`/`quochoi.vn` templates and curated `.docx` contracts per table row (`source_type`: `all`, `curated_contract`, `procedure`, `appendix`), sanitizing every download URL and neutralizing formula injection. |
| `curated_contract_batch` *(Excel interactive)* | `lookupCuratedContractBatch` | `GET /v1/law/templates/{id}` | Batch-fetches curated contract metadata (`curated:<slug>`, 9..128 chars), returning title, language, placeholders summary, compliance notes, and strictly validated `.docx` download URLs pinned to `https://api.dos.ai`. |
| `tra_cuu_bieu_mau` *(Excel interactive)* | `traCuuBieuMau` | `GET /v1/law/templates` | Single-item template lookup from `inputText` or the active cell. |
| `hop_dong_mau` *(Excel interactive)* | `traCuuHopDongMau` | `GET /v1/law/templates/{id}` | Single-item curated contract `.docx` lookup from `inputText` or the active cell (`curated:<slug>`). |
| `hs_search` *(Excel interactive)* | `traCuuMaHs` | `GET /v1/law/hs-codes` | Searches Vietnam 2/4/6/8-digit HS nomenclature codes with MFN and best preferential FTA tariff highlights. |
| `hs_detail` *(Excel interactive)* | `chiTietMaHs` | `GET /v1/law/hs-codes/{code}` | Fetches full HS code detail and active MFN/FTA/VAT/SCT tariff rates with C/O form metadata (strictly validated via `normalizeHsCodeInput`). |
| `hs_calculate` *(Excel interactive)* | `tinhThueNhapKhauHs` | `POST /v1/law/hs-codes/calculate` | Deterministic import duty, SCT, VAT, total tax, and VND landed-cost estimator (strictly requires `exchange_rate_vnd > 0` when `currency="USD"`). |
| `hs_tariff_batch` *(Excel interactive)* | `lookupHsTariffBatch` | `/hs-codes`, `/hs-codes/{code}`, or `/hs-codes/calculate` per row | Batch HS lookup & landed-cost calculator over the active Excel Table (auto-detects `CIF`, `Currency`, `Exchange Rate`, `Regime` columns). |
| `procedures_search` *(Excel interactive)* | `traCuuThuTucHanhChinh` | `GET /v1/law/procedures` | Searches Vietnam Administrative Procedures (TTHC) from DVCQG (`https://dichvucong.gov.vn/`) with drift indicators. |
| `procedure_detail` *(Excel interactive)* | `chiTietThuTucHanhChinh` | `GET /v1/law/procedures/{codeOrSlug}` | Fetches full TTHC detail, dossier counts, and point-in-time legal-basis drift alerts (`as_of_date`). |
| `procedures_batch` *(Excel interactive)* | `lookupProceduresBatch` | `/procedures` or `/procedures/{codeOrSlug}` per row | Batch TTHC lookup & legal-basis drift audit over the active Excel Table with `https://dichvucong.gov.vn/` URL allowlist. |

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Always verify HS classification, C/O eligibility, and customs declarations with a licensed customs broker or Vietnamese customs authorities.

---

## Non-Developer Setup Guide (5 Minutes)

### Option A — Interactive Run in Excel on the Web / M365 Desktop

1. **Get your API key:** Sign in at [`https://app.dos.ai`](https://app.dos.ai) (see [Luat.app API & MCP](https://luat.app/api-mcp)) and copy your `dos_sk_...` API key.
2. **Prepare your Excel worksheet table:**
   - Add column headers in Row 1 and press `Ctrl+T` (`Cmd+T` on Mac) to create an Excel Table:
     - `Trích dẫn / URI` *(required — e.g., `vn/nd/2020/123-nd-cp/art-10` or `Điều 10 Nghị định 123/2020/NĐ-CP`)*
     - `Chế độ` *(optional — `hieu_luc`, `xac_minh`, or `tra_cuu`; defaults to `hieu_luc`)*
     - `Ngày tra cứu` *(optional — format column as **Text** using `YYYY-MM-DD`, e.g. `2026-07-01`)*
3. **Create the Office Script:**
   - Open the workbook in **Excel on the web** (or Microsoft 365 Excel Desktop).
   - Go to **Automate → New Script → Create in Code Editor**.
   - Delete the starter code, paste the entire contents of [`dos-law-excel.osts`](./dos-law-excel.osts), rename it to `DOS Law Check`, and click **Save script**.
4. **Run with runtime `apiKey` (never hardcoded):**
   - Click inside your Excel Table and click **Run** in the **Code Editor** pane.
   - Paste your `dos_sk_...` key into the **`apiKey`** parameter box, leave `action` as `batch_table`, optionally set `asOfDate` (e.g. `2026-07-01`), and click **Run**.
   - *(Security rule: never paste `dos_sk_...` inside `.osts` source code or worksheet cells!)*

### Option B — Power Automate Secure Key Flow (Recommended for Teams)

Microsoft Office Scripts blocks `fetch()` when executed via Power Automate's headless **Run script** runner (`External API call support in Office Scripts`). For team-shared workbooks where employees must never see the `dos_sk_...` key, let Power Automate make the HTTPS call and pass the JSON result into `dos-law-excel.osts`:

1. Store `DOS_API_KEY` in a Power Automate **Environment Variable (Secret / Azure Key Vault)**.
2. In your Cloud Flow, loop over table rows (**Excel Online (Business) → List rows present in a table**) and add an **HTTP** action calling `https://api.dos.ai/v1/law/effectiveness` (or `/citations/verify` / `/search`) with header `Authorization: Bearer <secret>`.
3. On that **HTTP** action, click `...` → **Settings** and turn **ON** **Secure Inputs** (and **Secure Outputs** if desired) so `dos_sk_...` is masked from run history.
4. Collect the HTTP response objects into an array matching the table rows 1:1 in order (insert `{}` or `null` for any blank/skipped table row) and pass `string(bodyArray)` to **Excel Online (Business) → Run script** (`DOS Law Check`) with:
   - `apiKey`: leave blank `""`
   - `action`: `write_pre_fetched`
   - `preFetchedJson`: the JSON array string from the HTTP action
5. Teammates trigger the flow without ever touching the API key, and the script writes the Vietnamese columns cleanly with zero `fetch()` calls. *(Note: if your flow calls `/effectiveness` alone without merging `official_url`/`doc_number` from `/article` or `/citations/verify`, `Nguồn chính thức (official_url)` remains blank unless those optional fields are included in each JSON item.)*

---

## Date Validation, Rate Limits & Troubleshooting

- **`YYYY-MM-DD` validation:** Format date cells as **Text** (`YYYY-MM-DD`, e.g., `2026-07-01`) so Excel does not rewrite dates to `DD/MM/YYYY`. Invalid dates like `2026-02-30` or `01/07/2026` are rejected row-by-row with a clear Vietnamese message without crashing the batch.
- **`fetch is not defined` in Power Automate:** Do not call `batch_table` from Power Automate; use **Option B** (`HTTP` action with **Secure Inputs** + `action: "write_pre_fetched"`).
- **`Lỗi 401 (UNAUTHORIZED)`:** Check the runtime `apiKey` parameter or Power Automate **Secure Inputs**; generate a fresh key at [`https://app.dos.ai`](https://app.dos.ai).
- **`Lỗi 402 (Payment Required)`:** Upgrade your plan or top up credits at [`https://app.dos.ai/billing`](https://app.dos.ai/billing).
- **`Lỗi 429 (Rate Limit)`:** Too many rows called at once; wait for the `Retry-After` interval shown in the message or split large tables into smaller batches.
- **Offline verification (for developers):** Run `node --test tests/excel-office-scripts-and-skills.test.mjs` from the repository root (zero external dependencies, loopback HTTP only).
