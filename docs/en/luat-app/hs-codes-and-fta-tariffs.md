# Vietnam HS Codes & FTA Tariff Schedules (*Mã HS & Biểu thuế XNK – FTA*)

Luat.app indexes Vietnam's official **Harmonized System (HS) nomenclature (2/4/6/8-digit codes)** and point-in-time **Import/Export & Preferential FTA Tariff Schedules** grounded in Circular 31/2022/TT-BTC, Decree 26/2023/NĐ-CP, and Vietnam's bilateral and multilateral FTA Decrees, so customs brokers, ERP systems, importers/exporters, and AI agents can verify MFN, VAT, SCT, and 16 preferential FTA duty rates deterministically.

---

## 1. 21 Canonical Tariff Regimes & Statutory Provenance

Every HS tariff rate returned by Luat.app and the DOS Legal Core API carries point-in-time validity (`valid_range`), C/O form metadata (`co_form`), and statutory Decree provenance (`source_doc_uri`, `source_url`):

- **5 Base & Domestic Tax Regimes:** `MFN` (Preferential Import Duty), `NORMAL` (Ordinary Import Duty), `EXPORT` (Export Duty), `VAT` (Value-Added Tax), and `SCT` (Special Consumption Tax).
- **16 Preferential FTA Regimes:** `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, and `VIFTA`.
- **Official Source URLs (`source_url`):** Strictly validated `https://` official government sources (`*.gov.vn`, `vbpl.vn`, or `quochoi.vn`).
- **4-Level Hierarchy (`level: 2 | 4 | 6 | 8`):** Full parent `breadcrumb[]` and child subheadings (`children[]`) from 2-digit chapter (`09`) down to 8-digit Vietnam national tariff line (`09012110` / `0901.21.10`).

---

## 2. Deterministic Import Duty, SCT & VAT Estimator

`POST https://api.dos.ai/v1/law/hs-codes/calculate` computes a deterministic landed-cost breakdown in VND from a verified HS code, CIF value (`VND` or `USD` with explicit `exchange_rate_vnd`), target tariff `regime`, and point-in-time `as_of` date (`YYYY-MM-DD`):

| Output Field | Description |
|---|---|
| `cif_value_vnd` | CIF customs value converted to VND |
| `import_duty_rate_pct` / `import_duty_vnd` | Statutory import duty rate (%) and calculated duty in VND |
| `sct_rate_pct` / `sct_vnd` | Special Consumption Tax rate (%) and amount in VND (if applicable) |
| `vat_rate_pct` / `vat_vnd` | VAT rate (%) and amount in VND |
| `total_tax_vnd` | Sum of import duty + SCT + VAT in VND |
| `landed_cost_vnd` | `cif_value_vnd + total_tax_vnd` |
| `co_form` & `source_doc_uri` | Required Certificate of Origin form (e.g., `EUR.1 / REX`, `Form D`) and promulgating Decree URI |

---

## 3. Programmatic & AI Access (Free-Read Tier)

Vietnam HS Code & FTA Tariff Lookup is available on the **Free-read tier (`AccessFreeRead`)** via both REST API v1 and Streamable HTTP MCP:

- **REST API v1 (`https://api.dos.ai/v1/law`):**
  - `GET /hs-codes` — Search by product description or HS code prefix (`q`), `chapter` (`00..99`), `level` (`2|4|6|8`), `regime` (21 enum), `as_of` / `as_of_date`, `page`, and `limit`.
  - `GET /hs-codes/{code}` — Fetch full HS hierarchy `breadcrumb[]`, `children[]`, and all active point-in-time `rates[]` plus `best_preferential_rate`.
  - `POST /hs-codes/calculate` — Deterministic import duty, SCT, VAT, total tax, and landed cost estimator in VND.
- **MCP 2025-03-26 Tools (`https://api.dos.ai/mcp/law`):**
  - `search_hs_codes` — Free-tier, read-only HS nomenclature & FTA highlight search.
  - `get_hs_tariff` — Free-tier, read-only full HS code hierarchy and point-in-time tariff schedule lookup.
- **8 Official Zero-Dependency SDKs:** Available in TypeScript (`@dos.ai/law`), Python (`dos-law` sync & async), Go, PHP, .NET, Java, Rust, and Ruby (`dos-law` gem, `v0.54.0`).
- **7/7 Official CLI Parity (`dos-law-check hs`):** Run `dos-law-check hs --normalize`, `dos-law-check hs search`, `dos-law-check hs detail`, and `dos-law-check hs calc` across all **7 Official CLIs** (TypeScript, Python, Go, Rust, .NET, PHP, and Java/Kotlin).
- **5 Chat Bots, 3 Extensions, 2 ERPs & 3 No-Code Workflow Suites:** Built-in HS Code & FTA Tariff lookup (`/hs` / `/luat hs`) with explicit non-legal/non-tax/non-professional-advice disclaimers across Zalo OA, Slack/Lark, Telegram, Discord, Microsoft Teams, Chrome/Edge, VS Code, Raycast, MISA/Bravo ERP, Odoo 17/18 VN, n8n, Make.com, and Zapier.
- **Docs Portal Offline HS/FTA Inspector (`site/#hs-fta-inspector`):** 100% client-side, zero-network HS Code normalizer (`8471.30.20` -> `84713020`), 21-regime FTA landed-cost calculator, and 1-click REST/CLI snippet generator.
- **Agent Skill (`vn-hs-tariff`):** Install `npx skills add DOS/Luat --skill vn-hs-tariff` to enforce strict `as_of` evaluation, C/O form reminders, 21 tariff regimes, and official Decree provenance checks.
- **Spreadsheets & End-to-End Pack:** Use Google Sheets custom functions (`=DOS_LAW_HS_SEARCH`, `=DOS_LAW_HS_DETAIL`, `=DOS_LAW_HS_CALCULATE`), Excel Office Scripts HS helpers, and Postman/Insomnia/Bruno **Scenario 6** (`HS Code & FTA Tariff Lookup`).

## Related Documentation

- [REST API v1 (37 Operations)](../ecosystem/rest-api-v1.md)
- [MCP Server Tool Reference (22 Tools)](../mcp-tools.md)
- [Zero-Dependency SDKs (8 Languages)](../ecosystem/sdks.md)
- [AI Connectors & 20 Agent Skills (`vn-hs-tariff`)](../ecosystem/ai-connectors-and-skills.md)
