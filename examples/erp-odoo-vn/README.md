# Odoo 17/18 Vietnam Localization (`l10n_vn`) — DOS Legal Risk & Watch Starter (Python 3.11+)

[Tiếng Việt (`README.vi.md`)](./README.vi.md)

Zero-dependency Python 3.11+ starter connecting **Odoo 17/18 Vietnam Localization (`l10n_vn`)** (`res.partner`, `account.move`, and Chatter `mail.message`) to the canonical **DOS Legal Core REST v1 API** (`https://api.dos.ai/v1/law`).

Built strictly with the **Python standard library** — no third-party runtime packages required.

## Files

| File | Purpose |
| --- | --- |
| [`odoo_dos_law_bridge.py`](./odoo_dos_law_bridge.py) | Zero-dependency HTTP bridge, Vietnamese MST/CCCD validator (`10`, `10-3`, `12`-digit CCCD), `res.partner` screening (`POST /v1/law/risk/lookup`), fail-closed `account.move` vendor bill gate (`POST /v1/law/risk/invoice-check`), HMAC-SHA256 Legal Watch webhook verifier, Chatter enrichment (`POST /v1/law/compliance/impact` with VBHN separation + `GET /v1/law/case-law`), legal catalog search (`GET /v1/law/catalog` with `q` <= 160 chars & `degraded` Chatter banner), strict HTTPS/loopback SSRF guard (redirects disabled), and `redact_secrets`. |
| [`odoo_addon_example/__manifest__.py.example`](./odoo_addon_example/__manifest__.py.example) | Drop-in Odoo 17/18 addon manifest depending on `account`, `l10n_vn`, and `mail`. |
| [`odoo_addon_example/models/account_move.py.example`](./odoo_addon_example/models/account_move.py.example) | Drop-in Odoo 17/18 model inheritance (`res.partner`, `account.move.action_post`) and `/dos_law/webhook/legal_watch` HTTP controller. |
| [`test_odoo_bridge.py`](./test_odoo_bridge.py) | 100% offline `unittest` suite running against a loopback mock DOS Legal Core HTTP server. |

## Canonical Endpoints Used

| Odoo Workflow | DOS Legal Core REST v1 Endpoint | Key Guarantees |
| --- | --- | --- |
| `res.partner` vendor `vat` screening | `POST /v1/law/risk/lookup` | Validates Vietnamese 10-digit MST, 10-3 branch MST, or 12-digit CCCD (strips optional `VN` prefix). Strictly `POST` JSON (never `GET`) so tax codes stay out of URLs and access logs. |
| `account.move` vendor bill pre-posting gate | `POST /v1/law/risk/invoice-check` | Evaluates point-in-time `invoice_date` against historical tax notice windows and Gate-4 statutory cashless thresholds (20M VND before `2025-07-01`, 5M VND on/after `2025-07-01`). Preserves `issued_before_notice` (`decision="ALLOW_WITH_DOSSIER"`) and fails closed (`decision="HOLD"`, `block_posting=True`) on `HIGH`, `CRITICAL`, `UNVERIFIED`, unapproved Gate-4 rules, or any non-2xx/network/redirect error. |
| Legal Watch Chatter impact enrichment | `POST /v1/law/compliance/impact` | Strictly separates **operative amending statutes** (`operative_amending_acts` / `amending_doc_number`) from editorial **VBHN (Văn bản hợp nhất)** consolidated texts (`consolidated_source_doc_number`, marked non-operative). Always preserves `human_review_required=True`. |
| Supreme Court Precedents enrichment | `GET /v1/law/case-law` | Filters to verified `https://anle.toaan.gov.vn/` portal URLs and preserves precedent `status` (`active`, `superseded`, `revoked`), flagging non-active precedents in Chatter. |
| Legal catalog search (`q` + `degraded`) | `GET /v1/law/catalog` | Trims `q`, omits whitespace-only values, raises `ValueError` before HTTP if `len(q) > 160` (`CATALOG_QUERY_MAX_LENGTH`), flags VBHN texts as editorial references (`is_vbhn`, `is_reference_only`), and propagates `degraded: True` with `degraded_warning`, `Cache-Control: no-store`, and XSS-safe Chatter banner (`format_catalog_chatter_html`). |
| HS Code & FTA customs duty lookup | `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate` | Pre-HTTP validation of 2/4/6/8-digit HS codes (`normalize_hs_code`), 21 canonical tariff/FTA regimes (`validate_hs_regime`), positive CIF (`<= 1e15`), and required `exchange_rate_vnd` for `USD`. Renders XSS-safe Chatter HTML (`format_hs_duty_chatter_html`) with explicit bilingual EN/VI non-legal/non-tax/non-professional-advice disclaimers. |
| Administrative Procedures (TTHC) & Legal-Basis Drift | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Strict pre-HTTP `ProcedureCodeOrSlug` validation (`validate_procedure_code_or_slug`), `https://dichvucong.gov.vn/` URL allowlist (`sanitize_dvcqg_source_url`), structured drift alert extraction (`extract_procedure_drift_alerts`), XSS-safe Chatter HTML (`format_procedure_detail_chatter_html`, `format_procedure_search_chatter_html`), and bilingual EN/VI non-professional-advice disclaimers. |

## Quickstart (Standalone Python)

```python
import os
from odoo_dos_law_bridge import OdooDosLawBridge

bridge = OdooDosLawBridge(
    api_key=os.environ["DOS_API_KEY"],  # e.g., <YOUR_DOS_API_KEY>
    base_url="https://api.dos.ai/v1/law",
)

# 1. Screen an Odoo res.partner vendor tax ID
partner_check = bridge.screen_partner_vendor({"vat": "VN0100109106", "name": "ABC Co., Ltd"})
print(partner_check.risk_level, partner_check.overall_status)

# 2. Evaluate an Odoo account.move vendor bill before action_post()
decision = bridge.evaluate_vendor_bill(
    {
        "partner_vat": "VN0100109106",
        "invoice_date": "2026-07-15",
        "invoice_amount_vnd": 12_500_000,
        "same_day_total_vnd": 12_500_000,
        "invoice_type": "vat_einvoice",
    }
)
if decision.block_posting:
    raise RuntimeError(f"HOLD: {decision.reason}")

# 3. Search legal catalog with q (max 160 chars) & degraded warning banner
catalog = bridge.browse_catalog(q="hóa đơn điện tử", domain="tax", year=2025, page=1, limit=20)
if catalog["degraded"]:
    print(catalog["degraded_warning"])  # Cache-Control: no-store

# 4. Lookup Vietnam HS code & calculate FTA customs duty / landed cost
hs_matches = bridge.search_hs_codes(q="cà phê rang", chapter="09", regime="EVFTA")
hs_detail = bridge.get_hs_code_detail("0901.21.10", regime="EVFTA")
duty = bridge.calculate_hs_tariff(
    hs_code="0901.21.10",
    cif_value=10_000,
    currency="USD",
    exchange_rate_vnd=25_400,
    regime="EVFTA",
)
print(duty["landed_cost_vnd"], duty["disclaimer"]["en"])

# 5. Search Administrative Procedures (TTHC) & check legal-basis drift alerts
tthc_matches = bridge.search_procedures(q="đăng ký doanh nghiệp", level="province", full_process=True)
tthc_detail = bridge.get_procedure_detail("1.001532", as_of_date="2026-07-01")
if tthc_detail["has_drift_alert"]:
    print(tthc_detail["drift_alerts"], tthc_detail["disclaimer"]["en"])
```

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Verify HS classification, FTA Rules of Origin (C/O), customs valuation, and Administrative Procedures (TTHC) directly on `https://dichvucong.gov.vn/`, with Vietnam Customs, or with a licensed professional before filing.

## Security Controls

- **Fail-closed pre-posting gate:** Any `HIGH`, `CRITICAL`, `UNVERIFIED`, unapproved rule, invalid MST/date, non-2xx HTTP status, timeout, or redirect returns `decision="HOLD"` and `block_posting=True`.
- **Legal Watch HMAC-SHA256 verification:** Enforces secret length `>= 16`, bounded payload size (`1 MiB`), single-valued `X-DOS-Legal-*` headers, UUID `X-DOS-Legal-Delivery-Id` deduplication (`WebhookReplayCache`, recorded only *after* signature succeeds to prevent cache pollution), `±300s` replay window on `X-DOS-Legal-Timestamp`, and constant-time `hmac.compare_digest` on `X-DOS-Legal-Signature: v1=...`.
- **SSRF & Redirect Guard:** Remote endpoints must use `https://` with global IPs; plain `http://` is permitted only for loopback (`localhost`, `127.0.0.1`, `::1`). Embedded credentials, cloud metadata hosts, IPv4-mapped IPv6, non-canonical `inet_aton` literals, and all HTTP redirects (`_NoRedirectHandler`) are blocked.
- **Secret Redaction & XSS-safe Chatter HTML:** `redact_secrets` strips Bearer tokens, API keys, webhook secrets, and HMAC signatures from logs/errors, and all dynamic Chatter text is escaped via `html.escape`.

## Offline Verification

```bash
python3 -B -W error -m unittest discover -s examples/erp-odoo-vn -v
```
