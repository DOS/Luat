# DOS.AI Vietnamese Law & Precedents — VS Code & Cursor Extension

> **Zero-dependency** VS Code / Cursor / Windsurf extension (`v0.55.0`, Apache-2.0) with full **22-tool MCP 2025-03-26** (`https://api.dos.ai/mcp/law`) and **37-operation REST v1** (`https://api.dos.ai/v1/law`) parity, Supreme People's Court Precedents (**Án lệ TANDTC**), canonical `#545` DVCQG Administrative Procedures (**TTHC**), **21-regime Vietnam HS/FTA** tariff lookup, Canonical ELI/AKN URI hover previews, and inline Vietnam 4-vertical compliance diagnostics & Quick Fixes.

Vietnamese guide: [README.vi.md](./README.vi.md)

> **Important Disclaimer (EN):** Not legal advice, not medical advice, not tax advice, and not professional advice. Automated DOS.AI Vietnamese law diagnostics, HS/FTA tariff previews, DVCQG administrative procedure (TTHC) drift alerts, and Vietnam vertical compliance checks (Real Estate, FinTech/AML, Healthcare/Cosmetics/Supplements, E-Commerce Tax) are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary statutory texts on [https://luat.app/](https://luat.app/) and [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/), and consult licensed Vietnamese legal, medical, regulatory, or tax professionals before acting.
>
> **Lưu ý miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý, không phải tư vấn y tế, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Các kết quả kiểm tra tự động chỉ mang tính tham khảo; Văn bản hợp nhất (VBHN) chỉ là tài liệu biên tập tham khảo, không có hiệu lực thi hành độc lập.

## Features

### 1. Full 22-Tool MCP 2025-03-26 & 37-Op REST v1 Parity

- **MCP Streamable HTTP Endpoint:** `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`)
- **REST API v1 Endpoint:** `https://api.dos.ai/v1/law` (all 37 operations from `docs/openapi-v1.yaml` exposed on `createDosLawClient()`)
- **Bundled IDE MCP Config Templates & Helper:**
  - VS Code: [`mcp/vscode.mcp.json`](./mcp/vscode.mcp.json) (copy to `.vscode/mcp.json`)
  - Cursor: [`mcp/cursor.mcp.json`](./mcp/cursor.mcp.json) (copy to `.cursor/mcp.json`)
  - Programmatic/runtime generator & validator: `dosLaw.configureMcp` & `dosLaw.invokeMcpTool`
- **All 22 Canonical MCP Tools:**
  - Core Statutory & Bitemporal Search: `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`
  - Citation Verification, Obligations & Regulatory Impact: `verify_citation`, `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`
  - Supreme Court Precedents & Legal Templates: `search_precedents`, `get_precedent`, `search_templates`, `get_template`
  - Business Risk & E-Invoice Vendor Risk: `check_business_risk`, `check_invoice_vendor_risk`
  - Vietnam HS Nomenclature & 21-Regime FTA Tariffs: `search_hs_codes`, `get_hs_tariff`
  - DVCQG Administrative Procedures (TTHC): `search_procedures`, `get_procedure`
  - 2026–2027 Deterministic Tax & VAT Cutover Screeners: `screen_decree_141`, `screen_decree_441`, `check_vat_2027`, `check_pit_bhxh_2026`

### 2. Command Palette & Runtime Commands

**Manifested Command Palette Commands (`package.json` `contributes.commands`):**

- `dosLaw.searchLaws` — Hybrid bitemporal Vietnamese law search (`POST /v1/law/search`) with operative vs. consolidated **VBHN** (`consolidated_source_doc_*`) separation and fail-closed `insufficient_evidence` handling.
- `dosLaw.searchPrecedents` — Search & inspect official Supreme People's Court Precedents (`GET /v1/law/case-law`, `GET /v1/law/case-law/{slug}`) with strict `https://anle.toaan.gov.vn/` source URL validation.
- `dosLaw.verifySelection` — Verify selected legal claims/citations (`POST /v1/law/citations/verify`) and publish per-range inline diagnostics for `expired`, `contradicted`, `not_found`, `partially_supported`, or `insufficient_evidence` verdicts.
- `dosLaw.checkEffectiveness` — Deterministic point-in-time legal effectiveness check (`POST /v1/law/effectiveness`).
- `dosLaw.lookupHsTariff` — 21-regime Vietnam HS Code & FTA Tariff lookup/calculator (`MFN`, `NORMAL`, `EXPORT`, `VAT`, `SCT`, `ATIGA`, `ACFTA`, `AJCEP`, `VJEPA`, `AKFTA`, `AANZFTA`, `AIFTA`, `VKFTA`, `VCFTA`, `VN_EAEU`, `CPTPP`, `EVFTA`, `UKVFTA`, `RCEP`, `AHKFTA`, `VIFTA`).
- `dosLaw.lookupProcedure` — DVCQG Administrative Procedure (**TTHC**) lookup & legal-basis drift detection with strict `https://dichvucong.gov.vn/` URL allowlisting.

**Programmatic Runtime Commands (registered on activation for keybindings / API callers):** `dosLaw.configureMcp`, `dosLaw.invokeMcpTool`, and `dosLaw.auditVerticalCompliance`.

### 3. Canonical `#545` DVCQG TTHC & Hover Previews

Hover any Canonical ELI/AKN URI, 8-digit HS code, DVCQG TTHC code, or superseded statute in `markdown`, `plaintext`, `typescript`, `javascript`, `json`, or `yaml` files:

| Canonical DVCQG Code | Official Vietnamese Procedure Title | #545 Drift Note |
| --- | --- | --- |
| `2.002043` | Đăng ký thành lập công ty cổ phần | Flags expired Decree `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (`2025-07-01`) |
| `1.001193` | Đăng ký khai sinh | Official MOJ/DVCQG Birth Registration |
| `1.004602` | Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế | Official International Travel Business Licensing |

### 4. Offline Superseded Statutes, VBHN & 4 Vietnam Enterprise Vertical Diagnostics + Quick Fixes

All findings publish inline editor diagnostics (`dos-law`) with VS Code `CodeActionKind.QuickFix` suggestions:

- **Superseded Statutes (point-in-time `as_of_date` aware):**
  - `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (effective `2025-07-01`, `#545`)
  - `45/2013/QH13` -> `31/2024/QH15` (Land Law, `2024-08-01`)
  - `65/2014/QH13` -> `27/2023/QH15` (Housing Law, `2024-08-01`)
  - `66/2014/QH13` -> `29/2023/QH15` (Real Estate Business Law, `2024-08-01`)
  - `101/2012/NĐ-CP` -> `52/2024/NĐ-CP` (Cashless Payments, `2024-07-01`)
  - `58/2014/QH13` -> `41/2024/QH15` (Social Insurance Law, `2025-07-01`)
  - `38/2019/QH14` -> `108/2025/QH15` (Tax Administration Law, on/after `2026-07-01`)
  - `117/2025/NĐ-CP`, `126/2020/NĐ-CP`, `91/2022/NĐ-CP` -> `252/2026/NĐ-CP` (Tax Administration & E-Commerce Tax Decree, Art. 74(3), on/after `2026-07-01`; notes Art. 44(2)(b) highest-rate fallback for unclassified e-commerce transactions & Art. 24(2) provisional CIT due date `07-31`/`10-31`/`01-31`)
  - `52/2013/NĐ-CP`, `85/2021/NĐ-CP` -> `122/2025/QH15` & `248/2026/NĐ-CP` (E-Commerce Law & Decree, on/after `2026-07-01`, except Art. 53 transition for pre-`2026-07-01` confirmed/registered platforms through `2027-06-30`; pre-`2026-07-01` dates preserve `117/2025`, `126/2020`, `91/2022`, `52/2013`, `85/2021` as operative)
- **VBHN Non-Operative Warning:** Flags both `vn/vbhn/...` URIs and `XX/VBHN-...` text citations as non-operative editorial consolidations.
- **Vertical 1 — Real Estate (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15`):** Flags off-plan deposits exceeding `5%` (Art. 23(5) Law `29/2023/QH15`) and real-estate enterprise cash payments (Art. 48 Law `29/2023/QH15`).
- **Vertical 2 — FinTech / AML (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN`, `17/2024/TT-NHNN`, `50/2024/TT-NHNN`):** Flags outdated `300,000,000 VND` / missing `400,000,000 VND` LVR/STR thresholds and missing `> 10,000,000 VND` single / `> 20,000,000 VND` daily biometric authentication gates.
- **Vertical 3 — Healthcare / Cosmetics / Health Supplements (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `16/2012/QH13`, `98/2021/NĐ-CP`):** Flags prohibited curative/drug-replacement claims and missing mandatory Art. 27 health supplement disclaimer (`"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"`).
- **Vertical 4 — E-Commerce Tax & VAT (`252/2026/NĐ-CP`, `248/2026/NĐ-CP`, `122/2025/QH15` on/after `2026-07-01`; `117/2025/NĐ-CP` pre-`2026-07-01`; `48/2024/QH15`, `181/2025/NĐ-CP`):** Flags payment-enabled platform VAT/PIT withholding omissions (excluding explicit non-payment platforms; goods `1%` VAT + `0.5%/1%` PIT; services `5%` VAT + `2%/5%` PIT; transport/attached `3%` VAT + `1.5%/2%` PIT; Art. 44(2)(b) highest-rate fallback for unclassified transactions under `252/2026/NĐ-CP`), Art. 24(2) provisional CIT last-day-of-month (`07-31`/`10-31`/`01-31`), and outdated `20,000,000 VND` cashless VAT thresholds (now `5,000,000 VND`).

## Security & Secret Hygiene

- **SecretStorage Only:** Your DOS.AI API key is stored exclusively in VS Code `SecretStorage` (`dosLaw.apiKey`) via a password-masked prompt — never in `settings.json`.
- **Strict SSRF & Workspace Isolation Guard:** Both `dosLaw.baseUrl` (`https://api.dos.ai/v1/law`) and `dosLaw.mcpUrl` (`https://api.dos.ai/mcp/law`) are application-scoped (`"scope": "application"`), ignore untrusted `.vscode/settings.json` workspace overrides, pin HTTPS hosts to `api.dos.ai` / `beta-api.dos.ai` (or loopback `127.0.0.1` / `localhost` / `[::1]`), reject embedded credentials / query / hash, and enforce `redirect: "error"`.
- **Automatic Secret Redaction & Fail-Closed Guards:** All errors, diagnostics, and Output Channel logs pass through `redactSecrets()`. Invalid HTTP 401 keys are cleared automatically. Server-bound tenant parameters are rejected client-side.
- **Zero Runtime Dependencies:** Pure Node.js 20+ ESM with zero third-party `node_modules`.

## Configuration

| Setting | Default | Scope | Description |
| --- | --- | --- | --- |
| `dosLaw.baseUrl` | `https://api.dos.ai/v1/law` | `application` | Base URL for DOS Legal Public API v1 (HTTPS allowlist or loopback only). |
| `dosLaw.mcpUrl` | `https://api.dos.ai/mcp/law` | `application` | Streamable HTTP endpoint for DOS Legal MCP 2025-03-26 (22 tools). |
| `dosLaw.enableVerticalDiagnostics` | `true` | `resource` | Enable offline superseded-statute, VBHN, and 4-vertical Vietnam compliance diagnostics & Quick Fixes. |

## Running the Offline Test Suite

```bash
node --test examples/vscode-extension/test/extension.test.mjs
node --test tests/vscode-extension-parity.test.mjs
```

The test suite uses a lightweight mock VS Code host and a local loopback HTTP mock server (`127.0.0.1`) — zero external network calls required.
