"""Offline unittest suite for the zero-dependency Odoo 17/18 l10n_vn DOS Legal bridge.

Runs 100% offline against a real loopback ThreadingHTTPServer mock DOS Legal Core API:
    python3 -B -W error -m unittest discover -s examples/erp-odoo-vn -v
"""

from __future__ import annotations

import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import time
import unittest
import urllib.parse
import uuid

from odoo_dos_law_bridge import (
    ANLE_PORTAL_PREFIX,
    CATALOG_DEGRADED_WARNING,
    CATALOG_QUERY_MAX_LENGTH,
    DVCQG_PORTAL_PREFIX,
    HS_NON_ADVICE_DISCLAIMER_EN,
    HS_NON_ADVICE_DISCLAIMER_VI,
    PROCEDURE_NON_ADVICE_DISCLAIMER_EN,
    PROCEDURE_NON_ADVICE_DISCLAIMER_VI,
    DosLawApiError,
    InvalidTaxCodeError,
    OdooDosLawBridge,
    REDACTED,
    SsrfGuardError,
    WebhookReplayCache,
    WebhookVerificationError,
    classify_vn_tax_code,
    extract_procedure_drift_alerts,
    format_catalog_chatter_html,
    format_hs_duty_chatter_html,
    format_procedure_detail_chatter_html,
    format_procedure_search_chatter_html,
    normalize_hs_code,
    normalize_vn_tax_code,
    redact_secrets,
    redact_text,
    sanitize_dvcqg_source_url,
    validate_base_url,
    validate_hs_regime,
    validate_procedure_code_or_slug,
    validate_procedure_level,
    verify_legal_watch_webhook,
)


def _sign_webhook(secret: str, timestamp: int, raw_body: bytes) -> str:
    digest = hmac.new(
        secret.encode("utf-8"),
        f"{timestamp}.".encode("utf-8") + raw_body,
        hashlib.sha256,
    ).hexdigest()
    return f"v1={digest}"


class _MockDosLawHandler(BaseHTTPRequestHandler):
    """Loopback mock DOS Legal Core REST v1 server."""

    recorded_requests: list[dict] = []

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        # Silence HTTP request logging during unittest output
        return

    def _send_json(self, status: int, body: dict) -> None:
        encoded = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(parsed.query)
        self.__class__.recorded_requests.append(
            {
                "method": "GET",
                "path": parsed.path,
                "query": query,
                "authorization": self.headers.get("Authorization"),
                "user_agent": self.headers.get("User-Agent"),
            }
        )

        if parsed.path == "/v1/law/case-law":
            doc_uri = (query.get("doc_uri") or [""])[0]
            if doc_uri == "vn/nd/2020/503-error":
                self._send_json(503, {"error": "service_unavailable"})
                return
            self._send_json(
                200,
                {
                    "items": [
                        {
                            "id": "01950000-0000-7000-8000-000000000101",
                            "slug": "an-le-so-01-2016-al",
                            "precedent_number": "Án lệ số 01/2016/AL",
                            "title": "Về hợp đồng mua bán & hóa đơn GTGT <script>alert(1)</script>",
                            "decision_number": "04/2016/QĐ-CA",
                            "promulgated_date": "2016-04-06",
                            "effective_date": "2016-06-01",
                            "status": "active",
                            "domain_slug": "tax",
                            "legal_issue": "Invoice validity",
                            "situation_summary": "Summary",
                            "legal_solution": "Solution",
                            "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0101",
                            "updated_at": "2026-01-01T00:00:00Z",
                            "legal_basis_count": 2,
                            "linked_legal_basis_count": 2,
                        },
                        {
                            "id": "01950000-0000-7000-8000-000000000102",
                            "slug": "an-le-so-09-2016-al",
                            "precedent_number": "Án lệ số 09/2016/AL",
                            "title": "Án lệ đã bị thay thế",
                            "decision_number": "220/2016/QĐ-CA",
                            "promulgated_date": "2016-10-17",
                            "effective_date": "2016-11-01",
                            "status": "superseded",
                            "domain_slug": "commercial",
                            "legal_issue": "Commercial penalty",
                            "situation_summary": "Summary",
                            "legal_solution": "Solution",
                            "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND0109",
                            "updated_at": "2026-01-01T00:00:00Z",
                            "legal_basis_count": 1,
                            "linked_legal_basis_count": 1,
                        },
                        {
                            # Spoofed non-anle.toaan.gov.vn URL MUST be filtered out
                            "id": "01950000-0000-7000-8000-000000000103",
                            "slug": "an-le-spoofed",
                            "precedent_number": "Án lệ giả",
                            "title": "Spoofed Portal",
                            "decision_number": None,
                            "promulgated_date": None,
                            "effective_date": None,
                            "status": "active",
                            "domain_slug": "tax",
                            "legal_issue": "",
                            "situation_summary": "",
                            "legal_solution": "",
                            "source_url": "https://evil.example.com/anle",
                            "updated_at": "2026-01-01T00:00:00Z",
                            "legal_basis_count": 0,
                            "linked_legal_basis_count": 0,
                        },
                    ],
                    "total": 3,
                    "page": 1,
                    "limit": 5,
                    "facets": {"domains": [], "statuses": [], "years": []},
                },
            )
            return

        if parsed.path == "/v1/law/catalog":
            q_val = (query.get("q") or [""])[0]
            is_degraded = q_val == "degraded-trigger" or (query.get("domain") or [""])[0] == "degraded"
            self._send_json(
                200,
                {
                    "items": [
                        {
                            "doc_uri": "vn/nd/2025/70-2025-nd-cp",
                            "doc_number": "70/2025/NĐ-CP",
                            "title": "Nghị định về hóa đơn <script>alert(1)</script>",
                            "doc_type": "decree",
                            "doc_type_label": "Nghị định",
                            "issuer": "Chính phủ",
                            "issued_date": "2025-03-20",
                            "effective_date": "2025-06-01",
                            "domains": ["tax", "einvoice"],
                            "effectiveness_status": "effective",
                            "official_url": "https://vanban.chinhphu.vn/",
                            "quality_tier": "gold",
                        },
                        {
                            "doc_uri": "vn/vbhn/2025/05-vbhn-btc",
                            "doc_number": "05/VBHN-BTC",
                            "title": "Văn bản hợp nhất Nghị định về hóa đơn, chứng từ",
                            "doc_type": "vbhn",
                            "doc_type_label": "Văn bản hợp nhất",
                            "issuer": "Bộ Tài chính",
                            "issued_date": "2025-07-10",
                            "effective_date": None,
                            "domains": ["tax", "einvoice"],
                            "effectiveness_status": "effective",
                            "official_url": "https://mof.gov.vn/",
                            "quality_tier": "silver",
                        },
                    ],
                    "pagination": {
                        "page": int((query.get("page") or ["1"])[0]),
                        "limit": int((query.get("limit") or ["20"])[0]),
                        "total_items": 2,
                        "total_pages": 1,
                    },
                    "facets": {
                        "total_documents": 2,
                        "counts_by_domain": [{"key": "tax", "label": "Thuế", "count": 2}],
                        "counts_by_doc_type": [
                            {"key": "decree", "label": "Nghị định", "count": 1},
                            {"key": "vbhn", "label": "Văn bản hợp nhất", "count": 1},
                        ],
                    },
                    "as_of_date": "2026-12-20",
                    "degraded": is_degraded,
                },
            )
            return

        if parsed.path == "/v1/law/procedures":
            self._send_json(
                200,
                {
                    "items": [
                        {
                            "id": "11111111-1111-4111-8111-111111111111",
                            "dvcqg_id": "348011",
                            "procedure_code": "1.001532",
                            "slug": "dang-ky-thanh-lap-doanh-nghiep",
                            "name": "Đăng ký thành lập doanh nghiệp <script>alert(1)</script>",
                            "formality_type": "TTHC",
                            "state": "active",
                            "decision_number": "1234/QĐ-BTC",
                            "decision_date": "2025-05-01",
                            "publication_date": "2025-05-05",
                            "promulgating_agency_code": "G12",
                            "promulgating_agency_name": "Bộ Tài chính",
                            "executing_agencies": "Sở Tài chính",
                            "is_ministry": False,
                            "is_province": True,
                            "is_ward": False,
                            "is_other_agency": False,
                            "is_full_process": True,
                            "is_non_territorial": False,
                            "is_offline_only": False,
                            "categories": ["Doanh nghiệp"],
                            "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001532",
                            "source_updated_at": "2026-06-01T00:00:00Z",
                            "legal_basis_count": 2,
                            "linked_legal_basis_count": 2,
                            "has_drift_alert": True,
                        },
                        {
                            "id": "22222222-2222-4222-8222-222222222222",
                            "dvcqg_id": "348012",
                            "procedure_code": "2.002043.H26",
                            "slug": "spoofed-url-slug",
                            "name": "Thủ tục nguồn URL giả mạo",
                            "formality_type": "TTHC",
                            "state": "active",
                            "decision_number": None,
                            "decision_date": None,
                            "publication_date": None,
                            "promulgating_agency_code": "G12",
                            "promulgating_agency_name": "Bộ Tài chính",
                            "executing_agencies": None,
                            "is_ministry": True,
                            "is_province": False,
                            "is_ward": False,
                            "is_other_agency": False,
                            "is_full_process": False,
                            "is_non_territorial": False,
                            "is_offline_only": True,
                            "categories": ["Thuế"],
                            "source_url": "https://dichvucong.gov.vn.evil.example/phish",
                            "source_updated_at": None,
                            "legal_basis_count": 1,
                            "linked_legal_basis_count": 0,
                            "has_drift_alert": False,
                        },
                    ],
                    "pagination": {
                        "page": int((query.get("page") or ["1"])[0]),
                        "page_size": int((query.get("page_size") or ["20"])[0]),
                        "total_items": 2,
                        "total_pages": 1,
                    },
                    "filters": {
                        "q": (query.get("q") or [None])[0],
                        "level": (query.get("level") or [None])[0],
                        "agency_code": (query.get("agency_code") or [None])[0],
                        "category": (query.get("category") or [None])[0],
                        "full_process": (
                            None
                            if "full_process" not in query
                            else query["full_process"][0] == "true"
                        ),
                    },
                },
            )
            return

        if parsed.path.startswith("/v1/law/procedures/"):
            code_or_slug = urllib.parse.unquote(parsed.path[len("/v1/law/procedures/"):])
            if code_or_slug == "9.999999":
                self._send_json(404, {"code": "NOT_FOUND", "message": "Procedure not found."})
                return
            spoofed = code_or_slug == "spoofed-url-slug"
            unlinked_only = code_or_slug == "unlinked-bases-slug"
            self._send_json(
                200,
                {
                    "id": "11111111-1111-4111-8111-111111111111",
                    "dvcqg_id": "348011",
                    "procedure_code": "2.002043.H26" if spoofed else code_or_slug,
                    "slug": (
                        "spoofed-url-slug"
                        if spoofed
                        else "unlinked-bases-slug"
                        if unlinked_only
                        else "dang-ky-thanh-lap-doanh-nghiep"
                    ),
                    "name": "Đăng ký thành lập doanh nghiệp <script>alert(1)</script>",
                    "formality_type": "TTHC",
                    "state": "active",
                    "decision_number": "1234/QĐ-BTC",
                    "decision_date": "2025-05-01",
                    "publication_date": "2025-05-05",
                    "promulgating_agency_code": "G12",
                    "promulgating_agency_name": "Bộ Tài chính",
                    "executing_agencies": "Sở Tài chính",
                    "is_ministry": False,
                    "is_province": True,
                    "is_ward": False,
                    "is_other_agency": False,
                    "is_full_process": True,
                    "is_non_territorial": False,
                    "is_offline_only": False,
                    "categories": ["Doanh nghiệp"],
                    "source_url": (
                        "http://dichvucong.gov.vn/insecure"
                        if spoofed
                        else "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001532"
                    ),
                    "source_updated_at": "2026-06-01T00:00:00Z",
                    "legal_basis_count": 2,
                    "linked_legal_basis_count": 1 if unlinked_only else 2,
                    "has_drift_alert": not unlinked_only,
                    "executing_agencies_details": [{"id": "1", "code": "STC", "name": "Sở Tài chính"}],
                    "categories_details": [{"id": "2", "code": "DN", "name": "Doanh nghiệp"}],
                    "subject_types": [{"id": "3", "code": "DN", "name": "Doanh nghiệp"}],
                    "results": [{"id": "4", "code": "GCN", "name": "Giấy chứng nhận ĐKDN"}],
                    "execution_methods": [],
                    "execution_steps": [],
                    "execution_cases": [],
                    "requirements_and_conditions": None,
                    "legal_bases": (
                        [
                            {
                                "id": "55555555-5555-4555-8555-555555555555",
                                "raw_code": "99/2024/TT-BTC",
                                "doc_number": "99/2024/TT-BTC",
                                "title": "Thông tư chưa liên kết VBQPPL",
                                "ordinal": 1,
                                "doc_uri": None,
                                "linked_doc_title": None,
                                "effectiveness_status": None,
                                "is_partially_repealed": False,
                                "drift_alert": False,
                                "drift_severity": None,
                                "drift_message": None,
                            },
                            {
                                "id": "44444444-4444-4444-8444-444444444444",
                                "raw_code": "59/2020/QH14",
                                "doc_number": "59/2020/QH14",
                                "title": "Luật Doanh nghiệp 2020",
                                "ordinal": 2,
                                "doc_uri": "vn/luat/2020/59-2020-qh14",
                                "linked_doc_title": "Luật Doanh nghiệp 2020",
                                "effectiveness_status": "effective",
                                "is_partially_repealed": False,
                                "drift_alert": False,
                                "drift_severity": None,
                                "drift_message": None,
                            },
                        ]
                        if unlinked_only
                        else [
                            {
                                "id": "33333333-3333-4333-8333-333333333333",
                                "raw_code": "01/2021/NĐ-CP",
                                "doc_number": "01/2021/NĐ-CP",
                                "title": "Nghị định về đăng ký doanh nghiệp",
                                "ordinal": 1,
                                "doc_uri": "vn/nd/2021/01-2021-nd-cp",
                                "linked_doc_title": "Nghị định 01/2021/NĐ-CP <img src=x onerror=alert(1)>",
                                "effectiveness_status": "expired",
                                "is_partially_repealed": False,
                                "drift_alert": True,
                                "drift_severity": "expired",
                                "drift_message": "Văn bản căn cứ đã hết hiệu lực và được thay thế bởi Nghị định 168/2025/NĐ-CP.",
                            },
                            {
                                "id": "44444444-4444-4444-8444-444444444444",
                                "raw_code": "59/2020/QH14",
                                "doc_number": "59/2020/QH14",
                                "title": "Luật Doanh nghiệp 2020",
                                "ordinal": 2,
                                "doc_uri": "vn/luat/2020/59-2020-qh14",
                                "linked_doc_title": "Luật Doanh nghiệp 2020",
                                "effectiveness_status": "effective",
                                "is_partially_repealed": False,
                                "drift_alert": False,
                                "drift_severity": None,
                                "drift_message": None,
                            },
                        ]
                    ),
                    "attachments": [],
                    "as_of_date": (query.get("as_of_date") or ["2026-07-01"])[0],
                    "content_sha256": "a" * 64,
                },
            )
            return

        if parsed.path == "/v1/law/hs-codes":
            self._send_json(
                200,
                {
                    "items": [
                        {
                            "code": "09012110",
                            "code_formatted": "0901.21.10",
                            "parent_code": "090121",
                            "level": 8,
                            "chapter": "09",
                            "description_vi": "Cà phê đã rang, chưa khử chất cafein, chưa xay",
                            "description_en": "Roasted coffee, not decaffeinated, unground",
                            "unit_vi": "kg",
                            "unit_en": "kg",
                            "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
                            "source_url": "https://vanban.chinhphu.vn/",
                            "valid_range": ["2023-07-15", None],
                            "mfn_rate_pct": 15,
                            "mfn_rate_text": "15%",
                            "best_fta_regime": "EVFTA",
                            "best_fta_rate_pct": 0,
                            "best_fta_rate_text": "0%",
                            "best_fta_co_form": "EUR.1 / REX",
                            "updated_at": "2026-12-01T00:00:00Z",
                        }
                    ],
                    "total": 1,
                    "page": int((query.get("page") or ["1"])[0]),
                    "limit": int((query.get("limit") or ["20"])[0]),
                    "as_of": (query.get("as_of") or ["2026-12-20"])[0],
                },
            )
            return

        if parsed.path == "/v1/law/hs-codes/09012110":
            self._send_json(
                200,
                {
                    "code": "09012110",
                    "code_formatted": "0901.21.10",
                    "parent_code": "090121",
                    "level": 8,
                    "chapter": "09",
                    "description_vi": "Cà phê đã rang, chưa khử chất cafein, chưa xay",
                    "description_en": "Roasted coffee, not decaffeinated, unground",
                    "unit_vi": "kg",
                    "unit_en": "kg",
                    "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
                    "source_url": "https://vanban.chinhphu.vn/",
                    "valid_range": ["2023-07-15", None],
                    "as_of": (query.get("as_of") or ["2026-12-20"])[0],
                    "breadcrumb": [],
                    "children": [],
                    "rates": [
                        {
                            "id": "rate-evfta-1",
                            "hs_code": "09012110",
                            "regime": "EVFTA",
                            "rate_pct": 0,
                            "rate_text": "0%",
                            "in_quota_rate_pct": None,
                            "out_quota_rate_pct": None,
                            "co_form": "EUR.1 / REX",
                            "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
                            "source_url": "https://vanban.chinhphu.vn/",
                            "notes": None,
                            "effective_year": 2026,
                            "valid_range": ["2023-01-01", "2027-12-31"],
                            "updated_at": "2026-12-01T00:00:00Z",
                        }
                    ],
                    "updated_at": "2026-12-01T00:00:00Z",
                },
            )
            return

        self._send_json(404, {"error": "not_found"})

    def do_POST(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlsplit(self.path)
        content_length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(content_length) if content_length > 0 else b"{}"
        body = json.loads(raw_body.decode("utf-8"))

        self.__class__.recorded_requests.append(
            {
                "method": "POST",
                "path": parsed.path,
                "body": body,
                "authorization": self.headers.get("Authorization"),
                "user_agent": self.headers.get("User-Agent"),
            }
        )

        if parsed.path == "/v1/law/hs-codes/calculate":
            currency = body.get("currency") or "VND"
            cif_value = float(body["cif_value"])
            fx = float(body["exchange_rate_vnd"]) if body.get("exchange_rate_vnd") else None
            cif_vnd = cif_value * fx if currency == "USD" and fx else cif_value
            regime = body.get("regime") or "MFN"
            duty_rate = 0.0 if regime == "EVFTA" else 15.0
            import_duty = round(cif_vnd * duty_rate / 100.0)
            sct_rate = float(body.get("sct_rate_pct") or 0.0)
            sct_vnd = round((cif_vnd + import_duty) * sct_rate / 100.0)
            vat_rate = float(body["vat_rate_pct"]) if body.get("vat_rate_pct") is not None else 10.0
            vat_vnd = round((cif_vnd + import_duty + sct_vnd) * vat_rate / 100.0)
            total_tax = import_duty + sct_vnd + vat_vnd
            self._send_json(
                200,
                {
                    "hs_code": body["hs_code"],
                    "code_formatted": "0901.21.10",
                    "description_vi": "Cà phê đã rang <script>alert(1)</script>",
                    "regime": regime,
                    "co_form": "EUR.1 / REX" if regime == "EVFTA" else None,
                    "as_of": body.get("as_of") or "2026-12-20",
                    "cif_value": cif_value,
                    "currency": currency,
                    "exchange_rate_vnd": fx,
                    "cif_value_vnd": cif_vnd,
                    "import_duty_rate_pct": duty_rate,
                    "import_duty_rate_text": f"{int(duty_rate)}%",
                    "import_duty_vnd": import_duty,
                    "sct_rate_pct": sct_rate,
                    "sct_vnd": sct_vnd,
                    "vat_rate_pct": vat_rate,
                    "vat_rate_text": f"{int(vat_rate)}%",
                    "vat_vnd": vat_vnd,
                    "total_tax_vnd": total_tax,
                    "landed_cost_vnd": cif_vnd + total_tax,
                    "source_doc_uri": "vn/nd/2022/116-2022-nd-cp",
                    "notes": None,
                },
            )
            return

        if parsed.path == "/v1/law/risk/lookup":
            tax_code = body.get("tax_code")
            if tax_code == "0100109106":
                self._send_json(
                    200,
                    {
                        "tax_code": tax_code,
                        "evaluated_at": "2026-12-20T05:00:00Z",
                        "entity_profile": {
                            "entity_kind": "enterprise",
                            "official_name": "CÔNG TY TNHH MẪU SẠCH",
                            "official_address": "Hà Nội",
                            "tax_department": "Cục Thuế TP Hà Nội",
                            "tax_status_code": "00",
                            "tax_status_verbatim": "NNT đang hoạt động",
                            "primary_industry": None,
                            "industries": [],
                            "provider": "gdt",
                            "degraded": False,
                            "fetched_at": "2026-12-20T05:00:00Z",
                        },
                        "overall_status": "no_adverse_record",
                        "confirmed_signals": [],
                        "upcoming_notices": [],
                        "fuzzy_candidates": [],
                        "official_deep_links": {
                            "gdt_taxpayer_lookup": "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
                            "gdt_invoice_risk_lookup": "https://hoadondientu.gdt.gov.vn/",
                            "gdt_public_disclosure": "https://www.gdt.gov.vn/",
                            "moj_secured_transactions": "https://dktructuyen.moj.gov.vn/",
                            "procurement_violators": "https://muasamcong.mpi.gov.vn/",
                            "court_judgments_search": "https://congbobanan.toaan.gov.vn/",
                        },
                        "coverage_disclaimers": [
                            "Verify directly on official GDT portals before final filing."
                        ],
                    },
                )
                return

            if tax_code == "0312345678-001":
                self._send_json(
                    200,
                    {
                        "tax_code": tax_code,
                        "evaluated_at": "2026-12-20T05:00:00Z",
                        "entity_profile": {
                            "entity_kind": "branch",
                            "official_name": "CHI NHÁNH RỦI RO CAO",
                            "official_address": "TP.HCM",
                            "tax_department": "Cục Thuế TP.HCM",
                            "tax_status_code": "06",
                            "tax_status_verbatim": "NNT không hoạt động tại địa chỉ đã đăng ký",
                            "primary_industry": None,
                            "industries": [],
                            "provider": "gdt",
                            "degraded": False,
                            "fetched_at": "2026-12-20T05:00:00Z",
                        },
                        "overall_status": "adverse_bulletin_recorded",
                        "confirmed_signals": [
                            {
                                "record_id": "01950000-0000-7000-8000-000000000201",
                                "notice_type": "tax_abandoned_address",
                                "source_name": "GDT",
                                "notice_number": "TB-999/2026",
                                "issuing_authority": "Cục Thuế TP.HCM",
                                "notice_date": "2026-08-01",
                                "effective_from": "2026-08-01",
                                "effective_to": None,
                                "status_summary_verbatim": "Bỏ địa chỉ kinh doanh",
                                "amount_vnd": None,
                                "source_url": "https://tracuunnt.gdt.gov.vn/",
                                "synced_at": "2026-12-20T05:00:00Z",
                                "match_confidence": "exact_mst",
                                "is_active": True,
                            }
                        ],
                        "upcoming_notices": [],
                        "fuzzy_candidates": [],
                        "official_deep_links": {
                            "gdt_taxpayer_lookup": "https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
                            "gdt_invoice_risk_lookup": "https://hoadondientu.gdt.gov.vn/",
                            "gdt_public_disclosure": "https://www.gdt.gov.vn/",
                            "moj_secured_transactions": "https://dktructuyen.moj.gov.vn/",
                            "procurement_violators": "https://muasamcong.mpi.gov.vn/",
                            "court_judgments_search": "https://congbobanan.toaan.gov.vn/",
                        },
                        "coverage_disclaimers": ["Official GDT bulletin recorded."],
                    },
                )
                return

            if tax_code == "001089012345":
                self._send_json(503, {"error": "upstream_gdt_unavailable"})
                return

        if parsed.path == "/v1/law/risk/invoice-check":
            tax_code = body.get("tax_code")
            invoice_date = body.get("invoice_date")

            if tax_code == "9999999999":
                # Simulate HTTP 302 redirect to test SSRF redirect blocking
                self.send_response(302)
                self.send_header("Location", "http://169.254.169.254/latest/meta-data/")
                self.end_headers()
                return

            if tax_code == "8888888888":
                # Simulate abrupt connection drop (RemoteDisconnected / IncompleteRead)
                self.close_connection = True
                return

            if tax_code == "5005005005":
                self._send_json(503, {"error": "service_unavailable"})
                return

            if tax_code == "0100109106":
                self._send_json(
                    200,
                    {
                        "tax_code": tax_code,
                        "invoice_date": invoice_date,
                        "temporal_verdict": "no_notice_recorded_verify_directly",
                        "applicable_regime": {
                            "regime_label": "Post-2025-07-01 VAT Law 48/2024/QH15",
                            "gate4_approved": True,
                            "cashless_threshold_vnd": 5_000_000,
                            "cashless_proof_required": "mandatory",
                        },
                        "earliest_subsequent_adverse_notice_date": None,
                        "triggering_notices": [],
                        "statutory_citations": [
                            {
                                "node_uri": "vn/luat/2024/48-2024-qh15/art-14",
                                "doc_number": "48/2024/QH15",
                                "heading": "Điều 14. Khấu trừ thuế GTGT đầu vào",
                            }
                        ],
                        "explanatory_dossier_checklist": [],
                        "warnings": [],
                        "business_risk_summary": {"overall_status": "no_adverse_record"},
                    },
                )
                return

            if tax_code == "0312345678" and invoice_date == "2026-06-15":
                self._send_json(
                    200,
                    {
                        "tax_code": tax_code,
                        "invoice_date": invoice_date,
                        "temporal_verdict": "issued_before_notice",
                        "applicable_regime": {
                            "regime_label": "Post-2025-07-01 VAT Law 48/2024/QH15",
                            "gate4_approved": True,
                            "cashless_threshold_vnd": 5_000_000,
                            "cashless_proof_required": "mandatory",
                        },
                        "earliest_subsequent_adverse_notice_date": "2026-08-01",
                        "triggering_notices": [],
                        "statutory_citations": [
                            {
                                "node_uri": "vn/nd/2020/123-nd-cp/art-10",
                                "doc_number": "123/2020/ND-CP",
                                "heading": "Điều 10. Nội dung của hóa đơn",
                            }
                        ],
                        "explanatory_dossier_checklist": [
                            {
                                "item_code": "BANK_TRANSFER_PROOF",
                                "title_vi": "Chứng từ thanh toán không dùng tiền mặt",
                                "required_level": "mandatory",
                                "notes_vi": "Lưu ủy nhiệm chi khớp số tiền hóa đơn.",
                            },
                            {
                                "item_code": "DELIVERY_ACCEPTANCE",
                                "title_vi": "Biên bản giao nhận / nghiệm thu hàng hóa",
                                "required_level": "mandatory",
                                "notes_vi": "Chứng minh giao dịch thực tế trước ngày thông báo.",
                            },
                        ],
                        "warnings": [
                            "Seller received an adverse tax notice after invoice_date (2026-08-01)."
                        ],
                        "business_risk_summary": {"overall_status": "adverse_bulletin_recorded"},
                    },
                )
                return

            if tax_code == "0312345678" and invoice_date == "2026-09-10":
                self._send_json(
                    200,
                    {
                        "tax_code": tax_code,
                        "invoice_date": invoice_date,
                        "temporal_verdict": "issued_during_adverse_notice_window",
                        "applicable_regime": {
                            "regime_label": "Post-2025-07-01 VAT Law 48/2024/QH15",
                            "gate4_approved": True,
                            "cashless_threshold_vnd": 5_000_000,
                            "cashless_proof_required": "mandatory",
                        },
                        "earliest_subsequent_adverse_notice_date": None,
                        "triggering_notices": [
                            {
                                "record_id": "01950000-0000-7000-8000-000000000201",
                                "notice_type": "tax_abandoned_address",
                                "notice_number": "TB-999/2026",
                                "notice_date": "2026-08-01",
                            }
                        ],
                        "statutory_citations": [],
                        "explanatory_dossier_checklist": [],
                        "warnings": ["Invoice falls inside active adverse notice window."],
                        "business_risk_summary": {"overall_status": "adverse_bulletin_recorded"},
                    },
                )
                return

            if tax_code == "0400000001":
                self._send_json(
                    200,
                    {
                        "tax_code": tax_code,
                        "invoice_date": invoice_date,
                        "temporal_verdict": "seller_status_abnormal_date_unknown",
                        "applicable_regime": {
                            "regime_label": "Pre-2025-07-01 Regime",
                            "gate4_approved": True,
                            "cashless_threshold_vnd": 20_000_000,
                            "cashless_proof_required": "conditional_on_same_day_total",
                        },
                        "earliest_subsequent_adverse_notice_date": None,
                        "triggering_notices": [],
                        "statutory_citations": [],
                        "explanatory_dossier_checklist": [],
                        "warnings": ["Abnormal status date unknown."],
                        "business_risk_summary": {"overall_status": "tax_status_abnormal"},
                    },
                )
                return

            if tax_code == "0400000002":
                self._send_json(
                    200,
                    {
                        "tax_code": tax_code,
                        "invoice_date": invoice_date,
                        "temporal_verdict": "no_notice_recorded_verify_directly",
                        "applicable_regime": {
                            "regime_label": "Unapproved draft regime",
                            "gate4_approved": False,
                            "cashless_threshold_vnd": None,
                            "cashless_proof_required": None,
                        },
                        "earliest_subsequent_adverse_notice_date": None,
                        "triggering_notices": [],
                        "statutory_citations": [],
                        "explanatory_dossier_checklist": [],
                        "warnings": ["Rule not yet Gate-4 approved."],
                        "business_risk_summary": {"overall_status": "no_adverse_record"},
                    },
                )
                return

        if parsed.path == "/v1/law/compliance/impact":
            ep = body.get("entity_profile")
            valid_types = {"sme", "hkd", "llc", "jsc", "fdi", "individual", "other"}
            if isinstance(ep, dict) and ep.get("entity_type") not in valid_types:
                self._send_json(
                    400,
                    {"error": "invalid_entity_profile", "message": "entity_type is required"},
                )
                return
            self._send_json(
                200,
                {
                    "target_uri": body.get("doc_uri") or body.get("node_uri"),
                    "date_a": body["date_a"],
                    "date_b": body["date_b"],
                    "impact_level": "high",
                    "added_obligations": [],
                    "modified_obligations": [],
                    "removed_obligations": [],
                    "affected_rule_codes": ["VN-VAT-EINVOICE-01"],
                    "action_items": ["Update Odoo l10n_vn VAT journal cashless threshold check."],
                    "transition_notes": ["Effective 2026-07-01."],
                    "diff_summary": {
                        "node_uri": "vn/nd/2020/123-nd-cp/art-10",
                        "version_a_id": "01950000-0000-7000-8000-000000000301",
                        "version_b_id": "01950000-0000-7000-8000-000000000302",
                        "changed": True,
                        "added_hunks": 1,
                        "deleted_hunks": 0,
                        "replaced_hunks": 2,
                        "amending_doc_number": "70/2025/ND-CP",
                        "amending_doc_uri": "vn/nd/2025/70-nd-cp",
                        "amendment_effective_date": "2025-06-01",
                        "operative_amending_acts": [
                            {
                                "doc_uri": "vn/nd/2025/70-nd-cp",
                                "doc_number": "70/2025/ND-CP",
                                "effective_date": "2025-06-01",
                                "relation_type": "amends",
                                "affected_node_uris": ["vn/nd/2020/123-nd-cp/art-10"],
                            }
                        ],
                        "consolidated_source_doc_number": "04/VBHN-BTC",
                        "consolidated_source_doc_uri": "vn/vbhn/2025/04-vbhn-btc",
                        "consolidated_source_effective_date": "2025-06-15",
                    },
                    "source_version_ids": ["01950000-0000-7000-8000-000000000302"],
                    "human_review_required": True,
                    "warnings": [],
                },
            )
            return

        self._send_json(404, {"error": "not_found"})


class TestOdooDosLawBridge(unittest.TestCase):
    server: ThreadingHTTPServer
    thread: threading.Thread
    base_url: str

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _MockDosLawHandler)
        port = cls.server.server_address[1]
        cls.base_url = f"http://127.0.0.1:{port}/v1/law"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)

    def setUp(self) -> None:
        _MockDosLawHandler.recorded_requests.clear()
        self.test_api_key = "dos_sk_" + "unit_test_01"
        self.bridge = OdooDosLawBridge(api_key=self.test_api_key, base_url=self.base_url)

    # ------------------------------------------------------------------
    # MST / CCCD Validation Tests
    # ------------------------------------------------------------------

    def test_tax_code_validation_and_classification(self) -> None:
        self.assertEqual(normalize_vn_tax_code("0100109106"), "0100109106")
        self.assertEqual(normalize_vn_tax_code("  VN0100109106  "), "0100109106")
        self.assertEqual(normalize_vn_tax_code("vn0312345678-001"), "0312345678-001")
        self.assertEqual(normalize_vn_tax_code("001089012345"), "001089012345")

        self.assertEqual(classify_vn_tax_code("0100109106"), "enterprise_mst")
        self.assertEqual(classify_vn_tax_code("0312345678-001"), "branch_mst")
        self.assertEqual(classify_vn_tax_code("001089012345"), "hkd_cccd")

        for bad in (
            "",
            None,
            "12345",
            "0100109106-01",
            "0100109106001",
            "ABC0100109106",
            "０１００１０９１０６",  # non-ASCII fullwidth digits must be rejected
        ):
            with self.assertRaises(InvalidTaxCodeError):
                normalize_vn_tax_code(bad)  # type: ignore[arg-type]

    # ------------------------------------------------------------------
    # res.partner Vendor Screening Tests
    # ------------------------------------------------------------------

    def test_screen_partner_vendor_clean_and_adverse_and_fail_closed(self) -> None:
        clean = self.bridge.screen_partner_vendor({"vat": "VN0100109106", "name": "Clean Co"})
        self.assertEqual(clean.risk_level, "LOW")
        self.assertFalse(clean.requires_review)
        self.assertEqual(clean.overall_status, "no_adverse_record")
        self.assertEqual(clean.tax_status_code, "00")
        self.assertIn("tracuunnt.gdt.gov.vn", clean.chatter_markdown)

        # Verify POST JSON only (tax_code in body, not URL)
        last_req = _MockDosLawHandler.recorded_requests[-1]
        self.assertEqual(last_req["method"], "POST")
        self.assertEqual(last_req["path"], "/v1/law/risk/lookup")
        self.assertEqual(last_req["body"]["tax_code"], "0100109106")

        adverse = self.bridge.screen_partner_vendor({"vat": "0312345678-001"})
        self.assertEqual(adverse.risk_level, "CRITICAL")
        self.assertTrue(adverse.requires_review)
        self.assertEqual(adverse.confirmed_signal_count, 1)

        unverified = self.bridge.screen_partner_vendor({"vat": "001089012345"})
        self.assertEqual(unverified.risk_level, "UNVERIFIED")
        self.assertTrue(unverified.requires_review)
        self.assertIsNotNone(unverified.error)

    # ------------------------------------------------------------------
    # account.move Vendor Bill Pre-Posting Gate Tests
    # ------------------------------------------------------------------

    def test_vendor_bill_gate_allow_and_issued_before_notice(self) -> None:
        allow = self.bridge.evaluate_vendor_bill(
            {
                "partner_vat": "VN0100109106",
                "invoice_date": "2026-07-15",
                "invoice_amount_vnd": 12_500_000,
                "same_day_total_vnd": 12_500_000,
                "invoice_type": "vat_einvoice",
            }
        )
        self.assertEqual(allow.decision, "ALLOW")
        self.assertFalse(allow.block_posting)
        self.assertFalse(allow.issued_before_notice)
        self.assertEqual(allow.cashless_threshold_vnd, 5_000_000.0)
        self.assertEqual(allow.cashless_proof_required, "mandatory")

        before = self.bridge.evaluate_vendor_bill(
            {
                "partner": {"vat": "0312345678"},
                "invoice_date": "2026-06-15",
                "invoice_amount_vnd": 8_000_000,
                "invoice_type": "vat_einvoice",
            }
        )
        self.assertEqual(before.decision, "ALLOW_WITH_DOSSIER")
        self.assertFalse(before.block_posting)
        self.assertEqual(before.temporal_verdict, "issued_before_notice")
        self.assertTrue(before.issued_before_notice)
        self.assertEqual(before.earliest_subsequent_adverse_notice_date, "2026-08-01")
        self.assertEqual(len(before.explanatory_dossier_checklist), 2)
        self.assertIn("BANK_TRANSFER_PROOF", before.chatter_markdown)

    def test_vendor_bill_gate_fail_closed_on_high_critical_unverified_non_2xx_and_redirect(
        self,
    ) -> None:
        # CRITICAL: issued_during_adverse_notice_window
        critical = self.bridge.evaluate_vendor_bill(
            {"partner_vat": "0312345678", "invoice_date": "2026-09-10"}
        )
        self.assertEqual(critical.decision, "HOLD")
        self.assertTrue(critical.block_posting)
        self.assertEqual(critical.risk_level, "CRITICAL")
        self.assertFalse(critical.issued_before_notice)

        # HIGH: seller_status_abnormal_date_unknown
        high = self.bridge.evaluate_vendor_bill(
            {"partner_vat": "0400000001", "invoice_date": "2025-05-01"}
        )
        self.assertEqual(high.decision, "HOLD")
        self.assertTrue(high.block_posting)
        self.assertEqual(high.risk_level, "HIGH")

        # Unapproved Gate-4 rule
        unapproved = self.bridge.evaluate_vendor_bill(
            {"partner_vat": "0400000002", "invoice_date": "2026-07-01"}
        )
        self.assertEqual(unapproved.decision, "HOLD")
        self.assertTrue(unapproved.block_posting)
        self.assertEqual(unapproved.risk_level, "UNVERIFIED")

        # Non-2xx (HTTP 503)
        non_2xx = self.bridge.evaluate_vendor_bill(
            {"partner_vat": "5005005005", "invoice_date": "2026-07-01"}
        )
        self.assertEqual(non_2xx.decision, "HOLD")
        self.assertTrue(non_2xx.block_posting)
        self.assertEqual(non_2xx.risk_level, "UNVERIFIED")

        # HTTP 302 redirect blocked by custom HTTPRedirectHandler
        redirected = self.bridge.evaluate_vendor_bill(
            {"partner_vat": "9999999999", "invoice_date": "2026-07-01"}
        )
        self.assertEqual(redirected.decision, "HOLD")
        self.assertTrue(redirected.block_posting)
        self.assertIn("redirect", (redirected.error or "").lower())

        # Abrupt connection drop (http.client.RemoteDisconnected / HTTPException) fails closed
        dropped = self.bridge.evaluate_vendor_bill(
            {"partner_vat": "8888888888", "invoice_date": "2026-07-01"}
        )
        self.assertEqual(dropped.decision, "HOLD")
        self.assertTrue(dropped.block_posting)
        self.assertEqual(dropped.risk_level, "UNVERIFIED")

        # NaN, Infinity, and bool amounts fail closed
        for bad_amount in (float("nan"), float("inf"), float("-inf"), True, -1):
            bad_amt = self.bridge.evaluate_vendor_bill(
                {
                    "partner_vat": "0100109106",
                    "invoice_date": "2026-07-01",
                    "invoice_amount_vnd": bad_amount,
                }
            )
            self.assertEqual(bad_amt.decision, "HOLD")
            self.assertTrue(bad_amt.block_posting)

        # Invalid VAT / invalid invoice_date
        bad_vat = self.bridge.evaluate_vendor_bill(
            {"partner_vat": "INVALID", "invoice_date": "2026-07-01"}
        )
        self.assertEqual(bad_vat.decision, "HOLD")
        self.assertTrue(bad_vat.block_posting)

        bad_date = self.bridge.evaluate_vendor_bill(
            {"partner_vat": "0100109106", "invoice_date": "01/07/2026"}
        )
        self.assertEqual(bad_date.decision, "HOLD")
        self.assertTrue(bad_date.block_posting)

    # ------------------------------------------------------------------
    # Legal Watch Webhook Verification & Chatter Enrichment Tests
    # ------------------------------------------------------------------

    def test_webhook_hmac_replay_dedup_and_enrichment(self) -> None:
        secret = "unit_test_webhook_secret_32chars_ok"
        cache = WebhookReplayCache(ttl_seconds=600, max_entries=100)
        delivery_id = str(uuid.uuid4())
        now_ts = int(time.time())

        payload = {
            "event_type": "legal.obligation.impacted",
            "delivery_id": delivery_id,
            "occurred_at": "2026-12-20T05:00:00Z",
            "doc_uri": "vn/nd/2020/123-nd-cp",
            "doc_number": "123/2020/ND-CP",
            "domains": ["tax", "e-invoices"],
            "effective_from": "2026-07-01",
            "affected_entity_profiles": ["sme"],
            "gold_verified": True,
        }
        raw_body = json.dumps(payload).encode("utf-8")
        sig = _sign_webhook(secret, now_ts, raw_body)
        headers = {
            "X-DOS-Legal-Timestamp": str(now_ts),
            "X-DOS-Legal-Delivery-Id": delivery_id,
            "X-DOS-Legal-Signature": sig,
        }

        # 1. Bad signature fails with 401 and does NOT pollute replay cache
        with self.assertRaises(WebhookVerificationError) as bad_ctx:
            verify_legal_watch_webhook(
                raw_body,
                {**headers, "X-DOS-Legal-Signature": "v1=" + ("0" * 64)},
                secret,
                replay_cache=cache,
                now_epoch=now_ts,
            )
        self.assertEqual(bad_ctx.exception.status_code, 401)
        self.assertEqual(bad_ctx.exception.code, "WEBHOOK_SIGNATURE_INVALID")
        self.assertEqual(len(cache), 0)

        # 2. Expired timestamp (> 300s) fails with 401 WEBHOOK_REPLAY_EXPIRED
        old_ts = now_ts - 301
        with self.assertRaises(WebhookVerificationError) as exp_ctx:
            verify_legal_watch_webhook(
                raw_body,
                {
                    "X-DOS-Legal-Timestamp": str(old_ts),
                    "X-DOS-Legal-Delivery-Id": delivery_id,
                    "X-DOS-Legal-Signature": _sign_webhook(secret, old_ts, raw_body),
                },
                secret,
                replay_cache=cache,
                now_epoch=now_ts,
            )
        self.assertEqual(exp_ctx.exception.status_code, 401)
        self.assertEqual(exp_ctx.exception.code, "WEBHOOK_REPLAY_EXPIRED")

        # 3. Duplicate header rejected with 400
        with self.assertRaises(WebhookVerificationError) as dup_hdr:
            verify_legal_watch_webhook(
                raw_body,
                [
                    ("X-DOS-Legal-Timestamp", str(now_ts)),
                    ("X-DOS-Legal-Timestamp", str(now_ts)),
                    ("X-DOS-Legal-Delivery-Id", delivery_id),
                    ("X-DOS-Legal-Signature", sig),
                ],
                secret,
                replay_cache=cache,
                now_epoch=now_ts,
            )
        self.assertEqual(dup_hdr.exception.status_code, 400)
        self.assertEqual(dup_hdr.exception.code, "WEBHOOK_DUPLICATE_HEADER")

        # 4. Valid delivery accepted
        verified = verify_legal_watch_webhook(
            raw_body,
            headers,
            secret,
            replay_cache=cache,
            now_epoch=now_ts,
        )
        self.assertEqual(verified.delivery_id, delivery_id)
        self.assertEqual(verified.event_type, "legal.obligation.impacted")

        # 5. Replay of same delivery_id rejected with 409
        with self.assertRaises(WebhookVerificationError) as dup_ctx:
            verify_legal_watch_webhook(
                raw_body,
                headers,
                secret,
                replay_cache=cache,
                now_epoch=now_ts,
            )
        self.assertEqual(dup_ctx.exception.status_code, 409)
        self.assertEqual(dup_ctx.exception.code, "WEBHOOK_DUPLICATE_DELIVERY")

        # 6. Enrich for Odoo Chatter -> VBHN separation + anle.toaan.gov.vn & status
        note = self.bridge.enrich_webhook_for_chatter(
            verified,
            entity_profile={"entity_type": "sme"},
            date_a="2025-05-01",
            date_b="2026-07-01",
        )
        self.assertTrue(note.human_review_required)
        self.assertEqual(note.impact_level, "high")

        # VBHN strictly separated from operative amending statutes
        self.assertEqual(len(note.operative_amending_acts), 1)
        self.assertEqual(note.operative_amending_acts[0]["doc_number"], "70/2025/ND-CP")
        self.assertIsNotNone(note.vbhn_consolidated_source)
        assert note.vbhn_consolidated_source is not None
        self.assertEqual(note.vbhn_consolidated_source["doc_number"], "04/VBHN-BTC")
        self.assertTrue(note.vbhn_consolidated_source["editorial_only"])
        self.assertIn("VBHN — editorial reference only, non-operative", note.body_markdown)
        self.assertIn("70/2025/ND-CP", note.body_markdown)

        # Case law: spoofed URL filtered out, active + superseded preserved with portal prefix
        self.assertEqual(len(note.case_law_precedents), 2)
        for prec in note.case_law_precedents:
            self.assertTrue(prec["source_url"].startswith(ANLE_PORTAL_PREFIX))
        statuses = {p["slug"]: p["status"] for p in note.case_law_precedents}
        self.assertEqual(statuses["an-le-so-01-2016-al"], "active")
        self.assertEqual(statuses["an-le-so-09-2016-al"], "superseded")
        self.assertIn("SUPERSEDED - DO NOT RELY AS ACTIVE PRECEDENT", note.body_markdown)

        # HTML escaping prevents XSS in Odoo Chatter
        self.assertNotIn("<script>", note.body_html)
        self.assertIn("&lt;script&gt;", note.body_html)

        # 7. Invalid calendar date in payload effective_from does NOT crash enrichment
        bad_date_payload = {**payload, "effective_from": "2026-13-45"}
        bad_date_event = verify_legal_watch_webhook(
            json.dumps(bad_date_payload).encode("utf-8"),
            {
                "X-DOS-Legal-Timestamp": str(now_ts),
                "X-DOS-Legal-Delivery-Id": delivery_id,
                "X-DOS-Legal-Signature": _sign_webhook(
                    secret, now_ts, json.dumps(bad_date_payload).encode("utf-8")
                ),
            },
            secret,
            now_epoch=now_ts,
        )
        fallback_note = self.bridge.enrich_webhook_for_chatter(
            bad_date_event,
            entity_profile={"entity_type": "sme"},
        )
        self.assertTrue(fallback_note.human_review_required)
        self.assertTrue(
            any("date_b" in w for w in fallback_note.enrichment_warnings),
            f"Expected date_b warning, got {fallback_note.enrichment_warnings}",
        )

    def test_business_risk_webhook_chatter_alert(self) -> None:
        secret = "unit_test_webhook_secret_32chars_ok"
        delivery_id = str(uuid.uuid4())
        now_ts = int(time.time())
        payload = {
            "event_type": "business.status.changed",
            "delivery_id": delivery_id,
            "occurred_at": "2026-12-20T05:00:00Z",
            "tax_code": "0312345678",
            "tax_status_code": "06",
            "previous_tax_status_code": "00",
            "summary": "Taxpayer abandoned registered address.",
        }
        raw_body = json.dumps(payload).encode("utf-8")
        verified = verify_legal_watch_webhook(
            raw_body,
            {
                "X-DOS-Legal-Timestamp": str(now_ts),
                "X-DOS-Legal-Delivery-Id": delivery_id,
                "X-DOS-Legal-Signature": _sign_webhook(secret, now_ts, raw_body),
            },
            secret,
            now_epoch=now_ts,
        )
        note = self.bridge.enrich_webhook_for_chatter(verified)
        self.assertEqual(note.target_model, "res.partner")
        self.assertIn("0312345678", note.body_markdown)
        self.assertIn("Previous status code: 00", note.body_markdown)

    # ------------------------------------------------------------------
    # SSRF Guard & Secret Redaction Tests
    # ------------------------------------------------------------------

    def test_ssrf_guard_blocks_unsafe_urls(self) -> None:
        self.assertEqual(
            validate_base_url("https://api.dos.ai/v1/law/"),
            "https://api.dos.ai/v1/law",
        )
        self.assertEqual(
            validate_base_url("http://127.0.0.1:8080/v1/law"),
            "http://127.0.0.1:8080/v1/law",
        )
        self.assertEqual(
            validate_base_url("http://localhost:8080/v1/law"),
            "http://localhost:8080/v1/law",
        )

        blocked_urls = [
            "http://api.dos.ai/v1/law",
            "http://169.254.169.254/latest/meta-data",
            "https://10.0.0.1/v1/law",
            "https://192.168.1.1/v1/law",
            "https://100.64.0.1/v1/law",
            "https://metadata.google.internal/computeMetadata/v1/",
            "https://user:pass@api.dos.ai/v1/law",
            "https://[::ffff:127.0.0.1]/v1/law",
            "https://2130706433/v1/law",
            "ftp://api.dos.ai/v1/law",
            "https://api.dos.ai/v1/law?foo=bar",
        ]
        for bad_url in blocked_urls:
            with self.assertRaises(SsrfGuardError, msg=f"Expected SSRF block for {bad_url}"):
                validate_base_url(bad_url)

    def test_redact_secrets(self) -> None:
        fake_key = "dos_sk_" + "demo_123456"
        fake_whsec = "whsec_" + "demo_987654"
        fake_sig = "v1=" + ("a" * 64)

        sample = f"Authorization: Bearer {fake_key} secret={fake_whsec} sig={fake_sig}"
        redacted = redact_text(sample)
        self.assertNotIn(fake_key, redacted)
        self.assertNotIn(fake_whsec, redacted)
        self.assertNotIn("a" * 64, redacted)
        self.assertIn(REDACTED, redacted)

        nested = redact_secrets(
            {
                "Authorization": f"Bearer {fake_key}",
                "api_key": fake_key,
                "nested": {"signing_secret": fake_whsec, "safe": "ok"},
            }
        )
        self.assertEqual(nested["Authorization"], REDACTED)
        self.assertEqual(nested["api_key"], REDACTED)
        self.assertEqual(nested["nested"]["signing_secret"], REDACTED)
        self.assertEqual(nested["nested"]["safe"], "ok")

    # ------------------------------------------------------------------
    # GET /v1/law/catalog Search Filter (q) & Degraded Warning Tests
    # ------------------------------------------------------------------

    def test_browse_catalog_q_validation_vbhn_and_degraded_chatter(self) -> None:
        self.assertEqual(CATALOG_QUERY_MAX_LENGTH, 160)
        self.assertIn("Cache-Control: no-store", CATALOG_DEGRADED_WARNING)

        # 1. Over-length q (> 160 chars after trim) raises ValueError BEFORE any HTTP request
        before_count = len(_MockDosLawHandler.recorded_requests)
        with self.assertRaises(ValueError):
            self.bridge.browse_catalog(q="  " + ("đ" * (CATALOG_QUERY_MAX_LENGTH + 1)) + "  ")
        self.assertEqual(len(_MockDosLawHandler.recorded_requests), before_count)

        # Non-string q or invalid year/page/limit also raises ValueError before HTTP
        with self.assertRaises(ValueError):
            self.bridge.browse_catalog(q=123)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            self.bridge.browse_catalog(year=True)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            self.bridge.browse_catalog(limit=0)
        self.assertEqual(len(_MockDosLawHandler.recorded_requests), before_count)

        # 2. Whitespace-only q is omitted from upstream query params
        ws_res = self.bridge.browse_catalog(q="   \t\n  ", domain="tax")
        last_req = _MockDosLawHandler.recorded_requests[-1]
        self.assertEqual(last_req["method"], "GET")
        self.assertEqual(last_req["path"], "/v1/law/catalog")
        self.assertNotIn("q", last_req["query"])
        self.assertEqual(last_req["query"]["domain"], ["tax"])
        self.assertFalse(ws_res["degraded"])
        self.assertIsNone(ws_res["degraded_warning"])
        self.assertIsNone(ws_res["cache_control"])

        # 3. Exact 160-char q with surrounding whitespace trimmed and forwarded; VBHN flagged
        exact_160 = "đ" * CATALOG_QUERY_MAX_LENGTH
        ok_res = self.bridge.browse_catalog(
            q=f"  {exact_160}  ",
            domain="tax",
            doc_type="decree",
            status="effective",
            year=2025,
            page=2,
            limit=10,
        )
        req_exact = _MockDosLawHandler.recorded_requests[-1]
        self.assertEqual(req_exact["query"]["q"], [exact_160])
        self.assertEqual(req_exact["query"]["doc_type"], ["decree"])
        self.assertEqual(req_exact["query"]["status"], ["effective"])
        self.assertEqual(req_exact["query"]["year"], ["2025"])
        self.assertEqual(req_exact["query"]["page"], ["2"])
        self.assertEqual(req_exact["query"]["limit"], ["10"])

        self.assertTrue(ok_res["has_vbhn_references"])
        self.assertFalse(ok_res["items"][0]["is_vbhn"])
        self.assertFalse(ok_res["items"][0]["is_reference_only"])
        self.assertIsNone(ok_res["items"][0]["vbhn_notice"])
        self.assertTrue(ok_res["items"][1]["is_vbhn"])
        self.assertTrue(ok_res["items"][1]["is_reference_only"])
        self.assertIn("non-operative", ok_res["items"][1]["vbhn_notice"])

        # Chatter HTML escapes XSS and flags VBHN without showing degraded banner on normal response
        self.assertNotIn("<script>", ok_res["chatter_html"])
        self.assertIn("&lt;script&gt;", ok_res["chatter_html"])
        self.assertIn("VBHN — editorial reference only, non-operative", ok_res["chatter_html"])
        self.assertNotIn("alert-warning", ok_res["chatter_html"])

        # 4. Degraded response propagates degraded=True, warning, cache_control=no-store, and Chatter banner
        deg_res = self.bridge.browse_catalog(q="degraded-trigger")
        self.assertTrue(deg_res["degraded"])
        self.assertEqual(deg_res["degraded_warning"], CATALOG_DEGRADED_WARNING)
        self.assertEqual(deg_res["cache_control"], "no-store")
        self.assertIn('class="alert alert-warning"', deg_res["chatter_html"])
        self.assertIn("Cache-Control: no-store", deg_res["chatter_html"])

        # Direct format_catalog_chatter_html XSS escaping check on query & custom warning
        custom_html = format_catalog_chatter_html(
            {"degraded": True, "degraded_warning": "<b>partial</b>", "items": []},
            query="<img src=x>",
        )
        self.assertNotIn("<img", custom_html)
        self.assertIn("&lt;img src=x&gt;", custom_html)
        self.assertIn("&lt;b&gt;partial&lt;/b&gt;", custom_html)
        self.assertIn("No matching legal documents found.", custom_html)

    # ------------------------------------------------------------------
    # HS Code & FTA Customs Duty Lookup Tests
    # ------------------------------------------------------------------

    def test_hs_code_lookup_and_fta_duty_calculation(self) -> None:
        self.assertEqual(normalize_hs_code("0901.21.10"), "09012110")
        self.assertEqual(validate_hs_regime("evfta"), "EVFTA")

        # 1. Pre-HTTP validation rejects bad HS code, path traversal, bogus regime,
        #    non-positive CIF, and USD without exchange_rate_vnd with ZERO upstream requests.
        before_count = len(_MockDosLawHandler.recorded_requests)
        with self.assertRaises(ValueError):
            self.bridge.get_hs_code_detail("../etc/passwd")
        with self.assertRaises(ValueError):
            self.bridge.search_hs_codes(regime="BOGUS_FTA")
        with self.assertRaises(ValueError):
            self.bridge.search_hs_codes(chapter="9")
        with self.assertRaises(ValueError):
            self.bridge.calculate_hs_tariff(hs_code="0901.21.10", cif_value=0)
        with self.assertRaises(ValueError):
            self.bridge.calculate_hs_tariff(
                hs_code="0901.21.10",
                cif_value=10_000,
                currency="USD",
                regime="EVFTA",
            )
        self.assertEqual(len(_MockDosLawHandler.recorded_requests), before_count)

        # 2. Search HS codes
        search_res = self.bridge.search_hs_codes(
            q="  cà phê rang  ",
            chapter="09",
            level=8,
            regime="evfta",
            as_of="2026-12-20",
            page=1,
            limit=10,
        )
        self.assertEqual(search_res["items"][0]["code"], "09012110")
        self.assertEqual(search_res["disclaimer"]["en"], HS_NON_ADVICE_DISCLAIMER_EN)
        self.assertEqual(search_res["disclaimer"]["vi"], HS_NON_ADVICE_DISCLAIMER_VI)
        req_search = _MockDosLawHandler.recorded_requests[-1]
        self.assertEqual(req_search["path"], "/v1/law/hs-codes")
        self.assertEqual(req_search["query"]["regime"], ["EVFTA"])

        # 3. Get HS code detail
        detail_res = self.bridge.get_hs_code_detail("0901.21.10", regime="EVFTA", as_of="2026-12-20")
        self.assertEqual(detail_res["code"], "09012110")
        self.assertEqual(detail_res["rates"][0]["co_form"], "EUR.1 / REX")
        self.assertEqual(detail_res["disclaimer"]["en"], HS_NON_ADVICE_DISCLAIMER_EN)

        # 4. Calculate FTA duty (USD -> VND) + XSS-safe Chatter HTML with bilingual disclaimers
        calc_res = self.bridge.calculate_hs_tariff(
            hs_code="0901.21.10",
            cif_value=10_000,
            currency="USD",
            exchange_rate_vnd=25_400,
            regime="EVFTA",
            as_of="2026-12-20",
        )
        self.assertEqual(calc_res["cif_value_vnd"], 254_000_000)
        self.assertEqual(calc_res["import_duty_vnd"], 0)
        self.assertEqual(calc_res["vat_vnd"], 25_400_000)
        self.assertEqual(calc_res["landed_cost_vnd"], 279_400_000)
        self.assertEqual(calc_res["disclaimer"]["en"], HS_NON_ADVICE_DISCLAIMER_EN)
        self.assertEqual(calc_res["disclaimer"]["vi"], HS_NON_ADVICE_DISCLAIMER_VI)
        self.assertNotIn("<script>", calc_res["chatter_html"])
        self.assertIn("&lt;script&gt;", calc_res["chatter_html"])
        self.assertIn("Not legal advice, not tax advice", calc_res["chatter_html"])
        self.assertIn("Không phải tư vấn pháp lý, tư vấn thuế", calc_res["chatter_html"])
        self.assertIn("EUR.1 / REX", format_hs_duty_chatter_html(calc_res))

    # ------------------------------------------------------------------
    # Administrative Procedures (TTHC) & Legal-Basis Drift Tests
    # ------------------------------------------------------------------

    def test_procedures_lookup_drift_alerts_dvcqg_allowlist_and_xss_chatter(self) -> None:
        self.assertEqual(DVCQG_PORTAL_PREFIX, "https://dichvucong.gov.vn/")
        self.assertEqual(validate_procedure_code_or_slug("1.001532"), "1.001532")
        self.assertEqual(validate_procedure_code_or_slug("2.002043.H26"), "2.002043.H26")
        self.assertEqual(validate_procedure_level("PROVINCE"), "province")

        self.assertEqual(
            sanitize_dvcqg_source_url(
                "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001532"
            ),
            "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001532",
        )
        for bad_url in (
            "http://dichvucong.gov.vn/p/home",
            "https://dichvucong.gov.vn.evil.com/p/home",
            "https://user:pass@dichvucong.gov.vn/p/home",
            "https://dichvucong.gov.vn:8443/p/home",
            "javascript:alert(1)",
            "https://dichvucong.gov.vn/p/home\r\n",
        ):
            self.assertIsNone(sanitize_dvcqg_source_url(bad_url))

        # 1. Pre-HTTP rejections must issue ZERO upstream HTTP requests
        before_count = len(_MockDosLawHandler.recorded_requests)
        for bad_code in ("../etc/passwd", "a/b", "a..b", "---", "a" * 201, "1.001532\n"):
            with self.assertRaises(ValueError):
                self.bridge.get_procedure_detail(bad_code)
        with self.assertRaises(ValueError):
            self.bridge.get_procedure_detail("1.001532", as_of_date="2026-02-30")
        with self.assertRaises(ValueError):
            self.bridge.search_procedures(level="district")
        with self.assertRaises(ValueError):
            self.bridge.search_procedures(q="a" * 201)
        with self.assertRaises(ValueError):
            self.bridge.search_procedures(full_process="yes")  # type: ignore[arg-type]
        self.assertEqual(len(_MockDosLawHandler.recorded_requests), before_count)

        # 2. Search procedures: valid DVCQG URL kept, spoofed URL stripped to None, XSS escaped
        search_res = self.bridge.search_procedures(
            q="  đăng ký doanh nghiệp  ",
            level="province",
            agency_code="G12",
            full_process=True,
            page=1,
            page_size=10,
        )
        req_search = _MockDosLawHandler.recorded_requests[-1]
        self.assertEqual(req_search["path"], "/v1/law/procedures")
        self.assertEqual(req_search["query"]["level"], ["province"])
        self.assertEqual(req_search["query"]["full_process"], ["true"])
        self.assertEqual(len(search_res["items"]), 2)
        self.assertTrue(search_res["items"][0]["source_url_verified"])
        self.assertTrue(search_res["items"][0]["source_url"].startswith(DVCQG_PORTAL_PREFIX))
        self.assertIsNone(search_res["items"][1]["source_url"])
        self.assertFalse(search_res["items"][1]["source_url_verified"])
        self.assertTrue(search_res["has_any_drift_alert"])
        self.assertEqual(search_res["disclaimer"]["en"], PROCEDURE_NON_ADVICE_DISCLAIMER_EN)
        self.assertEqual(search_res["disclaimer"]["vi"], PROCEDURE_NON_ADVICE_DISCLAIMER_VI)
        self.assertNotIn("<script>", search_res["chatter_html"])
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", search_res["chatter_html"])
        self.assertNotIn("evil.example", search_res["chatter_html"])
        self.assertIn("DRIFT ALERT", format_procedure_search_chatter_html(search_res))

        # 3. Procedure detail: legal-basis drift alerts + XSS-safe Chatter HTML + EN/VI disclaimers
        detail_res = self.bridge.get_procedure_detail("1.001532", as_of_date="2026-07-01")
        req_detail = _MockDosLawHandler.recorded_requests[-1]
        self.assertEqual(req_detail["path"], "/v1/law/procedures/1.001532")
        self.assertEqual(req_detail["query"]["as_of_date"], ["2026-07-01"])
        self.assertTrue(detail_res["source_url_verified"])
        self.assertTrue(detail_res["has_drift_alert"])
        self.assertEqual(detail_res["drift_alert_count"], 1)
        self.assertTrue(detail_res["human_review_required"])
        self.assertEqual(detail_res["drift_alerts"][0]["drift_severity"], "expired")
        self.assertEqual(len(extract_procedure_drift_alerts(detail_res)), 1)
        self.assertEqual(detail_res["disclaimer"]["en"], PROCEDURE_NON_ADVICE_DISCLAIMER_EN)
        self.assertEqual(detail_res["disclaimer"]["vi"], PROCEDURE_NON_ADVICE_DISCLAIMER_VI)

        chatter = detail_res["chatter_html"]
        self.assertNotIn("<script>", chatter)
        self.assertNotIn("<img ", chatter)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", chatter)
        self.assertIn("&lt;img src=x onerror=alert(1)&gt;", chatter)
        self.assertIn("LEGAL-BASIS DRIFT ALERT", chatter)
        self.assertIn("HẾT HIỆU LỰC (expired)", chatter)
        self.assertIn("Not legal advice and not professional advice", chatter)
        self.assertIn("Không phải tư vấn pháp lý hay tư vấn chuyên môn", chatter)

        # 4. Spoofed source_url on detail is stripped and never linked in Chatter HTML
        spoofed_res = self.bridge.get_procedure_detail("spoofed-url-slug")
        self.assertIsNone(spoofed_res["source_url"])
        self.assertFalse(spoofed_res["source_url_verified"])
        self.assertNotIn('href="http://dichvucong.gov.vn', format_procedure_detail_chatter_html(spoofed_res))

        # 5. Partially linked legal bases with no drift must FAIL CLOSED (human_review_required=True)
        #    and never report "No legal-basis drift detected"
        unlinked_res = self.bridge.get_procedure_detail("unlinked-bases-slug")
        self.assertFalse(unlinked_res["has_drift_alert"])
        self.assertEqual(unlinked_res["unlinked_legal_basis_count"], 1)
        self.assertTrue(unlinked_res["human_review_required"])
        self.assertNotIn("No legal-basis drift detected", unlinked_res["chatter_html"])
        self.assertIn("UNLINKED LEGAL BASES", unlinked_res["chatter_html"])
        self.assertIn("1 legal basis document(s) not linked", unlinked_res["chatter_html"])

        # 6. Upstream 404 raises DosLawApiError(status_code=404)
        with self.assertRaises(DosLawApiError) as ctx:
            self.bridge.get_procedure_detail("9.999999")
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
