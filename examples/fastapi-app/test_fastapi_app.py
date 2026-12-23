"""Loopback integration & security test suite for the FastAPI full-stack starter.

Run with zero third-party dependencies and strict warning checks:

    PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/fastapi-app -v
"""

from __future__ import annotations

import ast
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
import uuid

_THIS_DIR = Path(__file__).resolve().parent
if str(_THIS_DIR) not in sys.path:
    sys.path.insert(0, str(_THIS_DIR))

from app_core import (  # noqa: E402
    AppConfig,
    CATALOG_DEGRADED_WARNING,
    DEFAULT_MAX_WEBHOOK_BYTES,
    REDACTED,
    SsrfGuardError,
    VBHN_EDITORIAL_BADGE,
    WebhookReplayCache,
    handle_request,
    redact_secrets,
    redact_text,
    sanitize_docx_filename,
    validate_base_url,
)
from dos_law import sign_webhook_payload  # noqa: E402
from preview_server import create_server  # noqa: E402

TEST_API_KEY = "dos_sk_test_example_key_0123456789abcdef"
TEST_WEBHOOK_SECRET = "whsec_test_fastapi_starter_secret_0123456789"


class _MockDosLawApi:
    """Loopback mock DOS Legal Core REST v1 server on 127.0.0.1:0."""

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.catalog_degraded = False
        self.risk_status_override: int | None = None
        self.risk_error_body: dict | None = None
        self._lock = threading.Lock()
        self._server = self._build_server()
        self.port = self._server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}/v1/law"
        self._thread = threading.Thread(
            target=self._server.serve_forever, daemon=True
        )
        self._thread.start()

    def reset(self) -> None:
        with self._lock:
            self.requests.clear()
            self.catalog_degraded = False
            self.risk_status_override = None
            self.risk_error_body = None

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5.0)

    def _record(self, method: str, path: str, query: str, headers: dict, body: bytes) -> None:
        with self._lock:
            self.requests.append(
                {
                    "method": method,
                    "path": path,
                    "query": query,
                    "headers": headers,
                    "body": body,
                }
            )

    def _build_server(self) -> ThreadingHTTPServer:
        parent = self

        class _Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def _send_json(self, status: int, payload: dict, extra_headers: dict | None = None) -> None:
                data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("X-Request-Id", "req_mock_001")
                if extra_headers:
                    for k, v in extra_headers.items():
                        self.send_header(k, v)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _handle(self, method: str) -> None:
                parsed = urllib.parse.urlsplit(self.path)
                length = int(self.headers.get("Content-Length", "0"))
                raw_body = self.rfile.read(length) if length > 0 else b""
                headers_lower = {k.lower(): v for k, v in self.headers.items()}
                parent._record(method, parsed.path, parsed.query, headers_lower, raw_body)

                if parsed.path == "/v1/law/search" and method == "POST":
                    body_json = json.loads(raw_body.decode("utf-8"))
                    self._send_json(
                        200,
                        {
                            "query": body_json.get("query"),
                            "as_of_date": body_json.get("as_of_date") or "2026-01-01",
                            "items": [
                                {
                                    "node_uri": "vn/luat/2020/59-2020-qh14/art-17",
                                    "doc_uri": "vn/luat/2020/59-2020-qh14",
                                    "doc_number": "59/2020/QH14",
                                    "title": "Luật Doanh nghiệp 2020 — Điều 17",
                                    "excerpt": "Quyền thành lập, góp vốn, mua cổ phần...",
                                },
                                {
                                    "node_uri": "vn/vbhn/2023/01-vbhn-vpqh/art-17",
                                    "doc_uri": "vn/vbhn/2023/01-vbhn-vpqh",
                                    "doc_number": "01/VBHN-VPQH",
                                    "title": "Văn bản hợp nhất Luật Doanh nghiệp",
                                    "excerpt": "Bản hợp nhất tham khảo...",
                                },
                            ],
                        },
                    )
                    return

                if parsed.path == "/v1/law/catalog" and method == "GET":
                    qs = urllib.parse.parse_qs(parsed.query)
                    q_val = qs.get("q", [""])[0]
                    self._send_json(
                        200,
                        {
                            "degraded": parent.catalog_degraded,
                            "items": [
                                {
                                    "doc_uri": "vn/vbhn/2023/01-vbhn-vpqh",
                                    "doc_number": "01/VBHN-VPQH",
                                    "title": f'Văn bản hợp nhất <script>alert(1)</script> {q_val}',
                                    "effectiveness_status": "effective",
                                },
                                {
                                    "doc_uri": "vn/luat/2020/59-2020-qh14",
                                    "doc_number": "59/2020/QH14",
                                    "title": "Luật Doanh nghiệp 2020",
                                    "effectiveness_status": "effective",
                                },
                            ],
                            "pagination": {"page": 1, "limit": 20, "total": 2},
                            "facets": {"domains": [{"value": "enterprise", "count": 2}]},
                        },
                    )
                    return

                if parsed.path == "/v1/law/effectiveness" and method == "POST":
                    body_json = json.loads(raw_body.decode("utf-8"))
                    uri = body_json.get("doc_uri_or_node_uri", "")
                    is_vbhn_uri = uri.startswith("vn/vbhn/")
                    self._send_json(
                        200,
                        {
                            "doc_uri": uri,
                            "doc_number": "01/VBHN-VPQH" if is_vbhn_uri else "59/2020/QH14",
                            "status": "effective",
                            "as_of_date": body_json.get("as_of_date"),
                        },
                    )
                    return

                if parsed.path == "/v1/law/templates" and method == "GET":
                    self._send_json(
                        200,
                        {
                            "items": [
                                {
                                    "id": "curated:hdld-khong-xac-dinh-thoi-han",
                                    "title": "Hợp đồng lao động không xác định thời hạn",
                                    "source_type": "curated_contract",
                                    "docx_download_path": "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx",
                                    "official_download_url": "https://vbpl.vn/files/sample.docx",
                                },
                                {
                                    "id": "proc:1.002345",
                                    "title": "Mẫu tờ khai đăng ký doanh nghiệp",
                                    "source_type": "procedure",
                                    "official_download_url": "https://evil.example.com/phish.docx",
                                },
                            ],
                            "pagination": {"page": 1, "limit": 20, "total": 2},
                        },
                    )
                    return

                if parsed.path.startswith("/v1/law/templates/") and parsed.path.endswith("/docx") and method == "GET":
                    docx_bytes = b"PK\x03\x04mock-docx-content"
                    self.send_response(200)
                    self.send_header(
                        "Content-Type",
                        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    )
                    self.send_header(
                        "Content-Disposition",
                        'attachment; filename="hdld-khong-xac-dinh-thoi-han.docx"',
                    )
                    self.send_header("X-Request-Id", "req_mock_docx")
                    self.send_header("Content-Length", str(len(docx_bytes)))
                    self.end_headers()
                    self.wfile.write(docx_bytes)
                    return

                if parsed.path.startswith("/v1/law/templates/") and method == "GET":
                    encoded_id = parsed.path[len("/v1/law/templates/") :]
                    tpl_id = urllib.parse.unquote(encoded_id)
                    self._send_json(
                        200,
                        {
                            "id": tpl_id,
                            "title": "Hợp đồng lao động không xác định thời hạn",
                            "source_type": "curated",
                            "docx_download_path": f"/v1/law/templates/{tpl_id}/docx",
                        },
                    )
                    return

                if parsed.path in ("/v1/law/risk/lookup", "/v1/law/risk/invoice-check") and method == "POST":
                    if parent.risk_status_override is not None:
                        err_body = parent.risk_error_body or {
                            "error": {
                                "code": "UPSTREAM_ERR",
                                "message": f"Failed with Bearer {TEST_API_KEY} and {TEST_API_KEY}",
                                "request_id": "req_risk_err",
                            }
                        }
                        self._send_json(
                            parent.risk_status_override,
                            err_body,
                            extra_headers={"Retry-After": "30"}
                            if parent.risk_status_override == 503
                            else None,
                        )
                        return

                    body_json = json.loads(raw_body.decode("utf-8"))
                    if parsed.path.endswith("/invoice-check"):
                        self._send_json(
                            200,
                            {
                                "tax_code": body_json["tax_code"],
                                "invoice_date": body_json["invoice_date"],
                                "temporal_verdict": "clear",
                                "risk_level": "LOW",
                            },
                        )
                    else:
                        self._send_json(
                            200,
                            {
                                "tax_code": body_json["tax_code"],
                                "overall_status": "clean",
                                "risk_level": "LOW",
                            },
                        )
                    return

                if parsed.path == "/v1/law/hs-codes" and method == "GET":
                    self._send_json(
                        200,
                        {
                            "items": [
                                {
                                    "code": "84713020",
                                    "chapter": "84",
                                    "level": 8,
                                    "description_vi": "Máy tính xách tay",
                                    "description_en": "Laptops including notebooks",
                                    "mfn_rate_pct": 0,
                                    "best_fta_regime": "EVFTA",
                                    "best_fta_rate_pct": 0,
                                    "source_url": "https://customs.gov.vn/tariff/84713020",
                                }
                            ],
                            "total": 1,
                            "page": 1,
                            "limit": 20,
                        },
                    )
                    return

                if parsed.path == "/v1/law/hs-codes/calculate" and method == "POST":
                    if parent.risk_status_override is not None:
                        self._send_json(
                            parent.risk_status_override,
                            {
                                "error": {
                                    "code": "UPSTREAM_ERR",
                                    "message": f"Failed with Bearer {TEST_API_KEY} and {TEST_API_KEY}",
                                }
                            },
                        )
                        return
                    body_json = json.loads(raw_body.decode("utf-8"))
                    currency = body_json.get("currency", "VND")
                    cif_val = body_json["cif_value"]
                    cif_value_vnd = (
                        cif_val * body_json.get("exchange_rate_vnd", 25000)
                        if currency == "USD"
                        else cif_val
                    )
                    self._send_json(
                        200,
                        {
                            "hs_code": body_json["hs_code"],
                            "regime": body_json.get("regime", "MFN"),
                            "currency": currency,
                            "cif_value": cif_val,
                            "cif_value_vnd": cif_value_vnd,
                            "import_duty_rate_pct": 0 if body_json.get("regime") == "EVFTA" else 5,
                            "total_tax_vnd": int(cif_value_vnd * 0.1),
                        },
                    )
                    return

                if parsed.path == "/v1/law/procedures" and method == "GET":
                    self._send_json(
                        200,
                        {
                            "items": [
                                {
                                    "id": "proc-1",
                                    "dvcqg_id": "2002043",
                                    "procedure_code": "2.002043",
                                    "slug": "2-002043-dang-ky-thanh-lap-cong-ty-co-phan",
                                    "name": "Đăng ký thành lập công ty cổ phần",
                                    "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043",
                                },
                                {
                                    "id": "proc-2",
                                    "dvcqg_id": "2002044",
                                    "procedure_code": "2.002044",
                                    "slug": "2-002044-spoofed",
                                    "name": "Thủ tục URL giả mạo",
                                    "source_url": "https://evil.example/fake",
                                },
                            ],
                            "pagination": {"page": 1, "page_size": 20, "total_items": 2, "total_pages": 1},
                        },
                    )
                    return

                if parsed.path.startswith("/v1/law/procedures/") and method == "GET":
                    code_or_slug = urllib.parse.unquote(parsed.path[len("/v1/law/procedures/") :])
                    is_spoofed = code_or_slug == "2.002044"
                    self._send_json(
                        200,
                        {
                            "id": "proc-1",
                            "dvcqg_id": "2002043",
                            "procedure_code": "2.002044" if is_spoofed else "2.002043",
                            "slug": code_or_slug,
                            "name": "Đăng ký thành lập công ty cổ phần",
                            "source_url": (
                                "http://dichvucong.gov.vn/insecure"
                                if is_spoofed
                                else "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043"
                            ),
                        },
                    )
                    return

                self._send_json(404, {"error": {"code": "NOT_FOUND", "message": "Mock 404"}})

            def do_GET(self) -> None:  # noqa: N802
                self._handle("GET")

            def do_POST(self) -> None:  # noqa: N802
                self._handle("POST")

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                return None

        return ThreadingHTTPServer(("127.0.0.1", 0), _Handler)


class TestFastApiStarter(unittest.TestCase):
    mock_api: _MockDosLawApi

    @classmethod
    def setUpClass(cls) -> None:
        cls.mock_api = _MockDosLawApi()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.mock_api.close()

    def setUp(self) -> None:
        self.mock_api.reset()
        self.config = AppConfig(
            api_key=TEST_API_KEY,
            base_url=self.mock_api.base_url,
            webhook_secret=TEST_WEBHOOK_SECRET,
            replay_cache=WebhookReplayCache(ttl_seconds=300, max_entries=100),
        )

    # --- 1. GET /api/law/search ---
    def test_search_route_returns_evidence_pack_and_hides_api_key(self) -> None:
        resp = handle_request(
            "GET",
            "/api/law/search",
            "q=luat+doanh+nghiep&domain=enterprise&as_of=2026-01-15",
            {},
            b"",
            self.config,
        )
        self.assertEqual(resp.status, 200)
        self.assertEqual(resp.headers["X-Content-Type-Options"], "nosniff")
        body_text = resp.text_body()
        self.assertNotIn(TEST_API_KEY, body_text)

        data = resp.json_body()
        self.assertTrue(data["ok"])
        self.assertEqual(data["query"], "luat doanh nghiep")
        self.assertEqual(len(data["citations"]), 2)
        self.assertFalse(data["citations"][0]["is_vbhn"])
        self.assertTrue(data["citations"][1]["is_vbhn"])
        self.assertEqual(data["citations"][1]["editorial_badge"], VBHN_EDITORIAL_BADGE)

        self.assertEqual(len(self.mock_api.requests), 1)
        upstream = self.mock_api.requests[0]
        self.assertEqual(upstream["method"], "POST")
        self.assertEqual(upstream["path"], "/v1/law/search")
        self.assertEqual(upstream["headers"]["authorization"], f"Bearer {TEST_API_KEY}")

    def test_search_route_requires_q(self) -> None:
        resp = handle_request("GET", "/api/law/search", "q=   ", {}, b"", self.config)
        self.assertEqual(resp.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

    # --- 2. GET /api/law/catalog ---
    def test_catalog_rejects_q_over_160_chars_before_upstream_http_call(self) -> None:
        long_q = "a" * 161
        resp = handle_request(
            "GET",
            "/api/law/catalog",
            {"q": f"  {long_q}  "},
            {},
            b"",
            self.config,
        )
        self.assertEqual(resp.status, 400)
        self.assertEqual(resp.headers.get("Cache-Control"), "no-store")
        self.assertEqual(resp.json_body()["error"]["code"], "CATALOG_QUERY_TOO_LONG")
        self.assertEqual(len(self.mock_api.requests), 0)

    def test_catalog_accepts_trimmed_160_char_q_and_annotates_vbhn(self) -> None:
        exact_q = "x" * 160
        resp = handle_request(
            "GET",
            "/api/law/catalog",
            {"q": f"   {exact_q}   ", "limit": "10", "offset": "20"},
            {},
            b"",
            self.config,
        )
        self.assertEqual(resp.status, 200)
        data = resp.json_body()
        self.assertTrue(data["ok"])
        self.assertFalse(data["degraded"])
        self.assertTrue(data["items"][0]["is_vbhn"])
        self.assertEqual(data["items"][0]["editorial_badge"], VBHN_EDITORIAL_BADGE)
        self.assertFalse(data["items"][1]["is_vbhn"])
        self.assertIn("page=3", self.mock_api.requests[0]["query"])

    def test_catalog_degraded_sets_cache_control_no_store_and_warning(self) -> None:
        self.mock_api.catalog_degraded = True
        resp = handle_request(
            "GET",
            "/api/law/catalog",
            {"q": "thue"},
            {},
            b"",
            self.config,
        )
        self.assertEqual(resp.status, 200)
        self.assertEqual(resp.headers.get("Cache-Control"), "no-store")
        data = resp.json_body()
        self.assertTrue(data["degraded"])
        self.assertEqual(data["warning"], CATALOG_DEGRADED_WARNING)

    # --- 3. GET /api/law/effectiveness ---
    def test_effectiveness_rejects_invalid_uri_before_upstream_call(self) -> None:
        resp = handle_request(
            "GET",
            "/api/law/effectiveness",
            {"uri": "not-a-valid-uri", "as_of": "2026-01-01"},
            {},
            b"",
            self.config,
        )
        self.assertEqual(resp.status, 400)
        self.assertEqual(resp.json_body()["error"]["code"], "INVALID_CANONICAL_URI")
        self.assertEqual(len(self.mock_api.requests), 0)

    def test_effectiveness_returns_vbhn_editorial_badge(self) -> None:
        resp = handle_request(
            "GET",
            "/api/law/effectiveness",
            {"uri": "vn/vbhn/2023/01-vbhn-vpqh", "as_of": "2026-01-01"},
            {},
            b"",
            self.config,
        )
        self.assertEqual(resp.status, 200)
        data = resp.json_body()
        self.assertTrue(data["is_vbhn"])
        self.assertEqual(data["editorial_badge"], VBHN_EDITORIAL_BADGE)
        self.assertEqual(data["effectiveness"]["status"], "effective")

    # --- 4. GET /api/law/templates & /api/law/templates/<id> ---
    def test_templates_list_detail_and_docx_export(self) -> None:
        list_resp = handle_request(
            "GET",
            "/api/law/templates",
            {"q": "hop dong", "category": "labor", "docx": "true"},
            {},
            b"",
            self.config,
        )
        self.assertEqual(list_resp.status, 200)
        list_data = list_resp.json_body()
        self.assertEqual(len(list_data["items"]), 1)
        item = list_data["items"][0]
        self.assertEqual(
            item["docx_export_url"],
            "/api/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx",
        )
        self.assertEqual(item["official_download_url"], "https://vbpl.vn/files/sample.docx")

        detail_resp = handle_request(
            "GET",
            "/api/law/templates/curated:hdld-khong-xac-dinh-thoi-han",
            {},
            {},
            b"",
            self.config,
        )
        self.assertEqual(detail_resp.status, 200)
        self.assertEqual(
            detail_resp.json_body()["docx_export_url"],
            "/api/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx",
        )

        docx_resp = handle_request(
            "GET",
            "/api/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx",
            {},
            {},
            b"",
            self.config,
        )
        self.assertEqual(docx_resp.status, 200)
        self.assertEqual(docx_resp.headers["Cache-Control"], "no-store")
        self.assertIn("hdld-khong-xac-dinh-thoi-han.docx", docx_resp.headers["Content-Disposition"])
        self.assertTrue(docx_resp.body.startswith(b"PK\x03\x04"))

    # --- 5. POST /api/law/risk ---
    def test_risk_business_and_invoice_modes(self) -> None:
        biz_resp = handle_request(
            "POST",
            "/api/law/risk",
            {},
            {},
            json.dumps({"tax_code": "0101234567"}).encode("utf-8"),
            self.config,
        )
        self.assertEqual(biz_resp.status, 200)
        self.assertEqual(biz_resp.headers["Cache-Control"], "no-store")
        self.assertEqual(biz_resp.json_body()["mode"], "business_risk")

        inv_resp = handle_request(
            "POST",
            "/api/law/risk",
            {},
            {},
            json.dumps(
                {
                    "tax_code": "0101234567",
                    "invoice_date": "2026-01-10",
                    "invoice_amount_vnd": 25_000_000,
                    "invoice_type": "vat_einvoice",
                }
            ).encode("utf-8"),
            self.config,
        )
        self.assertEqual(inv_resp.status, 200)
        self.assertEqual(inv_resp.json_body()["mode"], "invoice_vendor_risk")

    def test_risk_clean_401_402_503_handling_without_secret_leaks(self) -> None:
        for status_code in (401, 402, 503):
            with self.subTest(status_code=status_code):
                self.mock_api.risk_status_override = status_code
                resp = handle_request(
                    "POST",
                    "/api/law/risk",
                    {},
                    {},
                    json.dumps({"tax_code": "0101234567"}).encode("utf-8"),
                    self.config,
                )
                self.assertEqual(resp.status, status_code)
                self.assertEqual(resp.headers.get("Cache-Control"), "no-store")
                raw_text = resp.text_body()
                self.assertNotIn(TEST_API_KEY, raw_text)
                self.assertFalse(resp.json_body()["ok"])
                if status_code == 503:
                    self.assertEqual(resp.headers.get("Retry-After"), "30")

    # --- 6. POST /api/law/webhooks/legal-watch ---
    def test_webhook_valid_replay_invalid_stale_and_oversized(self) -> None:
        delivery_id = str(uuid.uuid4())
        payload_bytes = json.dumps(
            {
                "delivery_id": delivery_id,
                "event_type": "legal.document.amended",
                "doc_uri": "vn/luat/2020/59-2020-qh14",
            }
        ).encode("utf-8")
        signed = sign_webhook_payload(
            TEST_WEBHOOK_SECRET,
            payload_bytes,
            delivery_id=delivery_id,
        )

        # Invalid signature -> 401 and must NOT pollute replay cache
        bad_headers = dict(signed.headers)
        bad_headers["X-DOS-Legal-Signature"] = "v1=" + ("0" * 64)
        bad_resp = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            {},
            bad_headers,
            payload_bytes,
            self.config,
        )
        self.assertEqual(bad_resp.status, 401)
        self.assertEqual(len(self.config.replay_cache), 0)

        # Valid first delivery -> 200 processed=True
        ok_resp = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            {},
            signed.headers,
            payload_bytes,
            self.config,
        )
        self.assertEqual(ok_resp.status, 200)
        self.assertEqual(ok_resp.headers["Cache-Control"], "no-store")
        ok_data = ok_resp.json_body()
        self.assertTrue(ok_data["ok"])
        self.assertFalse(ok_data["duplicate"])
        self.assertTrue(ok_data["processed"])

        # Replay -> idempotent 200 duplicate=True processed=False
        replay_resp = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            {},
            signed.headers,
            payload_bytes,
            self.config,
        )
        self.assertEqual(replay_resp.status, 200)
        replay_data = replay_resp.json_body()
        self.assertEqual(
            replay_data,
            {
                "ok": True,
                "duplicate": True,
                "processed": False,
                "delivery_id": delivery_id,
            },
        )

        # Stale timestamp (> 300s old) -> 401 WEBHOOK_REPLAY_EXPIRED
        stale_signed = sign_webhook_payload(
            TEST_WEBHOOK_SECRET,
            payload_bytes,
            timestamp_sec=int(time.time()) - 900,
        )
        stale_resp = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            {},
            stale_signed.headers,
            payload_bytes,
            self.config,
        )
        self.assertEqual(stale_resp.status, 401)
        self.assertEqual(stale_resp.json_body()["error"]["code"], "WEBHOOK_REPLAY_EXPIRED")

        # Oversized (> 1 MiB) -> 413
        oversized = b"x" * (DEFAULT_MAX_WEBHOOK_BYTES + 1)
        big_resp = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            {},
            signed.headers,
            oversized,
            self.config,
        )
        self.assertEqual(big_resp.status, 413)
        self.assertEqual(big_resp.json_body()["error"]["code"], "WEBHOOK_PAYLOAD_TOO_LARGE")

    # --- 7. HTML UI XSS escaping, VBHN badge, degraded banner, security headers ---
    def test_home_html_escapes_xss_and_renders_vbhn_and_degraded_banner(self) -> None:
        self.mock_api.catalog_degraded = True
        xss_probe = '"><script>alert(1)</script>'
        resp = handle_request(
            "GET",
            "/",
            {"q": xss_probe},
            {},
            b"",
            self.config,
        )
        self.assertEqual(resp.status, 200)
        self.assertEqual(resp.headers["X-Content-Type-Options"], "nosniff")
        self.assertIn("default-src 'none'", resp.headers["Content-Security-Policy"])
        self.assertEqual(resp.headers["Cache-Control"], "no-store")

        body = resp.text_body()
        self.assertNotIn("<script>alert(1)</script>", body)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", body)
        self.assertIn(VBHN_EDITORIAL_BADGE, body)
        self.assertIn("Degraded Mode:", body)
        self.assertNotIn(TEST_API_KEY, body)

    # --- 8. Base URL SSRF validation & Secret Redaction ---
    def test_validate_base_url_rejects_non_loopback_http_and_ssrf_bypasses(self) -> None:
        self.assertEqual(
            validate_base_url("https://api.dos.ai/v1/law/"),
            "https://api.dos.ai/v1/law",
        )
        self.assertEqual(
            validate_base_url("http://127.0.0.1:8000/v1/law"),
            "http://127.0.0.1:8000/v1/law",
        )
        self.assertEqual(
            validate_base_url("http://localhost:8000/v1/law"),
            "http://localhost:8000/v1/law",
        )
        self.assertEqual(
            validate_base_url("http://[::1]:8000/v1/law"),
            "http://[::1]:8000/v1/law",
        )

        invalid_urls = [
            "http://api.dos.ai/v1/law",
            "http://localhost.evil.com/v1/law",
            "http://127.0.0.2:8000/v1/law",
            "http://169.254.169.254/latest/meta-data",
            "https://metadata.google.internal/computeMetadata/v1",
            "http://2130706433/v1/law",
            "http://0x7f000001/v1/law",
            "http://[::ffff:127.0.0.1]:8000/v1/law",
            "https://10.0.0.1/v1/law",
            "https://user:pass@api.dos.ai/v1/law",
            "ftp://api.dos.ai/v1/law",
            "https://api.dos.ai/v1/law?foo=bar",
        ]
        for bad_url in invalid_urls:
            with self.subTest(bad_url=bad_url):
                with self.assertRaises(SsrfGuardError):
                    validate_base_url(bad_url)

    def test_secret_redaction(self) -> None:
        raw = f"Authorization: Bearer {TEST_API_KEY} raw={TEST_API_KEY}"
        redacted = redact_text(raw)
        self.assertNotIn(TEST_API_KEY, redacted)
        self.assertIn(REDACTED, redacted)

        nested = redact_secrets(
            {
                "Authorization": f"Bearer {TEST_API_KEY}",
                "X-API-Key": TEST_API_KEY,
                "nested": {"message": f"leaked {TEST_API_KEY}"},
            }
        )
        self.assertEqual(nested["Authorization"], REDACTED)
        self.assertEqual(nested["X-API-Key"], REDACTED)
        self.assertNotIn(TEST_API_KEY, nested["nested"]["message"])

    # --- 9. Preview HTTP Server smoke test ---
    def test_preview_server_end_to_end(self) -> None:
        srv = create_server(self.config, host="127.0.0.1", port=0, quiet=True)
        port = srv.server_address[1]
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(lambda: (srv.shutdown(), srv.server_close(), thread.join(timeout=5.0)))

        with urllib.request.urlopen(f"http://127.0.0.1:{port}/healthz", timeout=5.0) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers["X-Content-Type-Options"], "nosniff")
            self.assertTrue(json.loads(resp.read().decode("utf-8"))["ok"])

    # --- 10. Drop-in FastAPI adapter AST syntax & structure validation ---
    def test_fastapi_adapter_parses_cleanly_with_ast(self) -> None:
        adapter_path = _THIS_DIR / "adapters" / "main.py.example"
        self.assertTrue(adapter_path.is_file())
        source = adapter_path.read_text(encoding="utf-8")
        tree = ast.parse(source, filename=str(adapter_path))

        func_names = {
            node.name
            for node in ast.walk(tree)
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }
        expected_funcs = {
            "lifespan",
            "home",
            "search_laws",
            "browse_catalog",
            "check_effectiveness",
            "list_templates",
            "get_template",
            "download_template_docx",
            "check_risk",
            "search_hs_codes",
            "calculate_hs_tariff",
            "search_procedures",
            "get_procedure",
            "legal_watch_webhook",
        }
        self.assertTrue(expected_funcs.issubset(func_names))
        self.assertIn("AsyncDosLawClient", source)
        self.assertIn("transport=_safe_transport", source)
        self.assertIn("await request.body()", source)
        self.assertIn("APIRouter", source)

    def test_sanitize_docx_filename_blocks_header_parameter_injection(self) -> None:
        safe = sanitize_docx_filename(
            'evil"; filename="phish.exe', fallback_slug="hdld-mau"
        )
        self.assertNotIn('"', safe)
        self.assertNotIn(";", safe)
        self.assertTrue(safe.endswith(".docx"))

        non_ascii = sanitize_docx_filename("hợp đồng.docx", fallback_slug="hdld-mau")
        non_ascii.encode("ascii")
        self.assertTrue(non_ascii.endswith(".docx"))

    def test_hs_codes_search_and_calculate_pre_http_validation_and_disclaimers(self) -> None:
        bad_chapter = handle_request(
            "GET", "/api/law/hs-codes", {"chapter": "XX"}, {}, None, self.config
        )
        self.assertEqual(bad_chapter.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        bad_regime = handle_request(
            "GET", "/api/law/hs-codes", {"regime": "FAKEFTA"}, {}, None, self.config
        )
        self.assertEqual(bad_regime.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        bad_hs = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            {},
            {},
            json.dumps({"hs_code": "999", "cif_value": 1000000}),
            self.config,
        )
        self.assertEqual(bad_hs.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        bad_cif = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            {},
            {},
            json.dumps({"hs_code": "84713020", "cif_value": -10}),
            self.config,
        )
        self.assertEqual(bad_cif.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        missing_rate = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            {},
            {},
            json.dumps({"hs_code": "84713020", "cif_value": 1000, "currency": "USD"}),
            self.config,
        )
        self.assertEqual(missing_rate.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        # Unicode superscript digit '²' must return 400 (not 500)
        unicode_page = handle_request(
            "GET", "/api/law/hs-codes", {"page": "²"}, {}, None, self.config
        )
        self.assertEqual(unicode_page.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        # Huge JSON integer (10**400) and >4300-digit int must return 400 (not 500)
        huge_cif = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            {},
            {},
            '{"hs_code": "84713020", "cif_value": ' + ("1" + "0" * 400) + "}",
            self.config,
        )
        self.assertEqual(huge_cif.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        over_4300_cif = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            {},
            {},
            '{"hs_code": "84713020", "cif_value": ' + ("9" * 5000) + "}",
            self.config,
        )
        self.assertEqual(over_4300_cif.status, 400)
        self.assertEqual(over_4300_cif.json_body()["error"]["code"], "INVALID_JSON")
        self.assertEqual(len(self.mock_api.requests), 0)

        over_4300_page = handle_request(
            "GET", "/api/law/hs-codes", {"page": "9" * 5000}, {}, None, self.config
        )
        self.assertEqual(over_4300_page.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        # Non-string as_of must return 400 INVALID_DATE (not AttributeError 500)
        non_str_as_of = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            {},
            {},
            json.dumps({"hs_code": "84713020", "cif_value": 1000000, "as_of": 20260101}),
            self.config,
        )
        self.assertEqual(non_str_as_of.status, 400)
        self.assertEqual(non_str_as_of.json_body()["error"]["code"], "INVALID_DATE")
        self.assertEqual(len(self.mock_api.requests), 0)

        search_resp = handle_request(
            "GET",
            "/api/law/hs-codes",
            {"q": "laptop", "chapter": "84", "regime": "EVFTA"},
            {},
            None,
            self.config,
        )
        self.assertEqual(search_resp.status, 200)
        self.assertEqual(search_resp.headers.get("X-Content-Type-Options"), "nosniff")
        search_body = search_resp.json_body()
        self.assertEqual(search_body["items"][0]["code"], "84713020")
        self.assertIn("not constitute legal", search_body["disclaimer"]["en"].lower())
        self.assertIn("không phải tư vấn pháp lý", search_body["disclaimer"]["vi"].lower())

        calc_resp = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            {},
            {},
            json.dumps(
                {
                    "hs_code": "8471.30.20",
                    "cif_value": 1000,
                    "currency": "USD",
                    "exchange_rate_vnd": 25400,
                    "regime": "EVFTA",
                }
            ),
            self.config,
        )
        self.assertEqual(calc_resp.status, 200)
        self.assertEqual(calc_resp.headers.get("Cache-Control"), "no-store")
        calc_body = calc_resp.json_body()
        self.assertEqual(calc_body["hs_code"], "84713020")
        self.assertEqual(calc_body["cif_value_vnd"], 25400000)
        self.assertIn("professional advice", calc_body["disclaimer"]["en"].lower())
        self.assertIn("tư vấn chuyên môn", calc_body["disclaimer"]["vi"].lower())

        # Secret redaction on upstream 503
        self.mock_api.risk_status_override = 503
        err_resp = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            {},
            {},
            json.dumps({"hs_code": "84713020", "cif_value": 1000000}),
            self.config,
        )
        self.assertEqual(err_resp.status, 503)
        self.assertNotIn(TEST_API_KEY, err_resp.body.decode("utf-8"))

    def test_procedures_search_and_detail_dvcqg_allowlist_and_disclaimers(self) -> None:
        traversal = handle_request(
            "GET", "/api/law/procedures/..%2Fetc%2Fpasswd", {}, {}, None, self.config
        )
        self.assertEqual(traversal.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        bad_level = handle_request(
            "GET", "/api/law/procedures", {"level": "invalid"}, {}, None, self.config
        )
        self.assertEqual(bad_level.status, 400)
        self.assertEqual(len(self.mock_api.requests), 0)

        list_resp = handle_request(
            "GET",
            "/api/law/procedures",
            {"q": "cong ty", "level": "province", "full_process": "true"},
            {},
            None,
            self.config,
        )
        self.assertEqual(list_resp.status, 200)
        self.assertEqual(list_resp.headers.get("X-Content-Type-Options"), "nosniff")
        list_body = list_resp.json_body()
        self.assertTrue(list_body["items"][0]["source_url"].startswith("https://dichvucong.gov.vn/"))
        self.assertTrue(list_body["items"][0]["dvcqg_url_verified"])
        self.assertIsNone(list_body["items"][1]["source_url"])
        self.assertFalse(list_body["items"][1]["dvcqg_url_verified"])
        self.assertIn("https://dichvucong.gov.vn/", list_body["disclaimer"]["en"])
        self.assertIn("https://dichvucong.gov.vn/", list_body["disclaimer"]["vi"])

        detail_resp = handle_request(
            "GET", "/api/law/procedures/2.002043", {"as_of_date": "2026-01-15"}, {}, None, self.config
        )
        self.assertEqual(detail_resp.status, 200)
        detail_body = detail_resp.json_body()
        self.assertEqual(detail_body["procedure_code"], "2.002043")
        self.assertTrue(detail_body["dvcqg_url_verified"])

        spoofed_resp = handle_request(
            "GET", "/api/law/procedures/2.002044", {}, {}, None, self.config
        )
        self.assertEqual(spoofed_resp.status, 200)
        spoofed_body = spoofed_resp.json_body()
        self.assertIsNone(spoofed_body["source_url"])
        self.assertFalse(spoofed_body["dvcqg_url_verified"])


if __name__ == "__main__":
    unittest.main()
