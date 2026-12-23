"""Comprehensive loopback test suite for the DOS Legal Django 5 starter.

Run with zero third-party dependencies and warnings treated as errors::

    PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/django-app -v
"""

from __future__ import annotations

import ast
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
import uuid

_THIS_DIR = Path(__file__).resolve().parent
if str(_THIS_DIR) not in sys.path:
    sys.path.insert(0, str(_THIS_DIR))

from law_portal_core import (  # noqa: E402
    CATALOG_DEGRADED_WARNING,
    REDACTED,
    SsrfGuardError,
    VBHN_EDITORIAL_BADGE,
    LawPortalConfig,
    WebhookReplayCache,
    handle_request,
    redact_secrets,
    redact_text,
    validate_base_url,
)
from preview_server import create_preview_server  # noqa: E402
from dos_law import sign_webhook_payload  # noqa: E402

TEST_API_KEY = "dos_sk_test_fake_key_9876543210"
TEST_WEBHOOK_SECRET = "whsec_test_fake_secret_0123456789abcdef"


class _MockDosLawState:
    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []
        self.catalog_degraded: bool = False
        self.catalog_items_override: list[dict[str, object]] | None = None
        self.risk_status_override: int | None = None
        self.risk_error_body: dict[str, object] | None = None
        self.docx_content_disposition_override: str | None = None

    def reset(self) -> None:
        self.calls.clear()
        self.catalog_degraded = False
        self.catalog_items_override = None
        self.risk_status_override = None
        self.risk_error_body = None
        self.docx_content_disposition_override = None


def _start_mock_upstream() -> tuple[ThreadingHTTPServer, threading.Thread, _MockDosLawState]:
    state = _MockDosLawState()

    class _Handler(BaseHTTPRequestHandler):
        def _send_json(
            self, status: int, payload: object, extra_headers: dict[str, str] | None = None
        ) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _record(self, method: str, body: bytes = b"") -> urllib.parse.SplitResult:
            parsed = urllib.parse.urlsplit(self.path)
            state.calls.append(
                {
                    "method": method,
                    "path": parsed.path,
                    "query": urllib.parse.parse_qs(parsed.query),
                    "auth": self.headers.get("Authorization", ""),
                    "body": body.decode("utf-8", errors="replace"),
                }
            )
            return parsed

        def do_GET(self) -> None:  # noqa: N802
            parsed = self._record("GET")
            if parsed.path == "/v1/law/catalog":
                items = state.catalog_items_override or [
                    {
                        "doc_uri": "vn/luat/2020/59-2020-qh14",
                        "doc_number": "59/2020/QH14",
                        "title": "Luật Doanh nghiệp",
                        "effectiveness_status": "in_force",
                    },
                    {
                        "doc_uri": "vn/vbhn/2023/12-vbhn-vpqh",
                        "doc_number": "12/VBHN-VPQH",
                        "title": "Văn bản hợp nhất Luật Doanh nghiệp",
                        "effectiveness_status": "in_force",
                    },
                ]
                self._send_json(
                    200,
                    {
                        "items": items,
                        "degraded": state.catalog_degraded,
                        "pagination": {"page": 1, "limit": 20, "total": len(items)},
                    },
                )
                return

            if parsed.path == "/v1/law/templates":
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "id": "curated:labor-contract-indefinite",
                                "title": "Hợp đồng lao động không xác định thời hạn",
                                "source_type": "curated_contract",
                            }
                        ],
                        "pagination": {"page": 1, "limit": 20, "total": 1},
                    },
                )
                return

            if parsed.path == "/v1/law/templates/curated%3Alabor-contract-indefinite":
                self._send_json(
                    200,
                    {
                        "id": "curated:labor-contract-indefinite",
                        "title": "Hợp đồng lao động không xác định thời hạn",
                        "docx_download_path": "/v1/law/templates/curated:labor-contract-indefinite/docx",
                    },
                )
                return

            if parsed.path == "/v1/law/templates/curated%3Alabor-contract-indefinite/docx":
                fake_docx = b"PK\x03\x04mock-docx-binary-content"
                self.send_response(200)
                self.send_header(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                )
                self.send_header(
                    "Content-Disposition",
                    state.docx_content_disposition_override
                    or 'attachment; filename="labor-contract.docx"',
                )
                self.send_header("Content-Length", str(len(fake_docx)))
                self.end_headers()
                self.wfile.write(fake_docx)
                return

            if parsed.path == "/v1/law/hs-codes":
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

            if parsed.path == "/v1/law/procedures":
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

            if parsed.path.startswith("/v1/law/procedures/"):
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

            self._send_json(404, {"error": {"code": "NOT_FOUND", "message": "Unknown mock path"}})

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b""
            parsed = self._record("POST", raw)
            payload = json.loads(raw.decode("utf-8")) if raw else {}

            if parsed.path == "/v1/law/search":
                self._send_json(
                    200,
                    {
                        "answer_mode": "evidence_pack",
                        "query": payload.get("query"),
                        "citations": [
                            {
                                "doc_uri": "vn/luat/2020/59-2020-qh14/art-12",
                                "doc_number": "59/2020/QH14",
                                "excerpt": "Người đại diện theo pháp luật của doanh nghiệp",
                            }
                        ],
                    },
                )
                return

            if parsed.path == "/v1/law/effectiveness":
                uri = payload.get("doc_uri_or_node_uri", "")
                is_vbhn = str(uri).startswith("vn/vbhn/")
                self._send_json(
                    200,
                    {
                        "doc_uri": uri,
                        "doc_number": "12/VBHN-VPQH" if is_vbhn else "59/2020/QH14",
                        "status": "in_force",
                        "as_of_date": payload.get("as_of_date"),
                    },
                )
                return

            if parsed.path in ("/v1/law/risk/lookup", "/v1/law/risk/invoice-check"):
                if state.risk_status_override is not None:
                    self._send_json(
                        state.risk_status_override,
                        state.risk_error_body
                        or {
                            "error": {
                                "code": f"ERR_{state.risk_status_override}",
                                "message": f"Upstream failed with Bearer {TEST_API_KEY}",
                            }
                        },
                    )
                    return
                self._send_json(
                    200,
                    {
                        "tax_code": payload.get("tax_code"),
                        "overall_status": "clear",
                        "endpoint": parsed.path,
                    },
                )
                return

            if parsed.path == "/v1/law/hs-codes/calculate":
                if state.risk_status_override is not None:
                    self._send_json(
                        state.risk_status_override,
                        {
                            "error": {
                                "code": f"ERR_{state.risk_status_override}",
                                "message": f"Upstream failed with Bearer {TEST_API_KEY}",
                            }
                        },
                    )
                    return
                currency = payload.get("currency", "VND")
                cif_val = payload["cif_value"]
                cif_value_vnd = (
                    cif_val * payload.get("exchange_rate_vnd", 25000)
                    if currency == "USD"
                    else cif_val
                )
                self._send_json(
                    200,
                    {
                        "hs_code": payload["hs_code"],
                        "regime": payload.get("regime", "MFN"),
                        "currency": currency,
                        "cif_value": cif_val,
                        "cif_value_vnd": cif_value_vnd,
                        "import_duty_rate_pct": 0 if payload.get("regime") == "EVFTA" else 5,
                        "total_tax_vnd": int(cif_value_vnd * 0.1),
                    },
                )
                return

            self._send_json(404, {"error": {"code": "NOT_FOUND", "message": "Unknown mock POST"}})

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            return

    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread, state


class DjangoStarterTests(unittest.TestCase):
    upstream_server: ThreadingHTTPServer
    upstream_thread: threading.Thread
    upstream_state: _MockDosLawState
    base_url: str

    @classmethod
    def setUpClass(cls) -> None:
        cls.upstream_server, cls.upstream_thread, cls.upstream_state = _start_mock_upstream()
        port = cls.upstream_server.server_address[1]
        cls.base_url = f"http://127.0.0.1:{port}/v1/law"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.upstream_server.shutdown()
        cls.upstream_server.server_close()
        cls.upstream_thread.join(timeout=5)

    def setUp(self) -> None:
        self.upstream_state.reset()
        self.now_ts = 1_760_000_000.0
        self.config = LawPortalConfig(
            api_key=TEST_API_KEY,
            base_url=self.base_url,
            webhook_secret=TEST_WEBHOOK_SECRET,
            replay_cache=WebhookReplayCache(ttl_seconds=600, max_entries=100),
            now_fn=lambda: self.now_ts,
        )

    # 1. Search route
    def test_search_route_returns_evidence_pack(self) -> None:
        resp = handle_request(
            "GET",
            "/api/law/search",
            query={"q": "người đại diện theo pháp luật", "domain": "enterprise", "as_of": "2026-01-01"},
            config=self.config,
        )
        self.assertEqual(resp.status, 200)
        self.assertEqual(resp.headers.get("X-Content-Type-Options"), "nosniff")
        body = resp.json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["evidence_pack"]["answer_mode"], "evidence_pack")
        self.assertEqual(len(body["evidence_pack"]["citations"]), 1)
        self.assertNotIn(TEST_API_KEY, resp.text())

    # 2. Catalog route: q > 160 pre-HTTP 400 & degraded Cache-Control: no-store
    def test_catalog_rejects_q_over_160_before_upstream_http(self) -> None:
        too_long_q = "  " + ("a" * 161) + "  "
        resp = handle_request(
            "GET",
            "/api/law/catalog",
            query={"q": too_long_q},
            config=self.config,
        )
        self.assertEqual(resp.status, 400)
        self.assertEqual(resp.json()["error"]["code"], "CATALOG_QUERY_TOO_LONG")
        self.assertEqual(len(self.upstream_state.calls), 0)

    def test_catalog_accepts_q_exactly_160_and_handles_degraded_no_store(self) -> None:
        self.upstream_state.catalog_degraded = True
        exact_q = "a" * 160
        resp = handle_request(
            "GET",
            "/api/law/catalog",
            query={"q": exact_q, "domain": "enterprise", "limit": "10", "offset": "20"},
            config=self.config,
        )
        self.assertEqual(resp.status, 200)
        self.assertEqual(len(self.upstream_state.calls), 1)
        self.assertEqual(resp.headers.get("Cache-Control"), "no-store")
        data = resp.json()
        self.assertTrue(data["degraded"])
        self.assertEqual(data["warning"], CATALOG_DEGRADED_WARNING)
        items = data["catalog"]["items"]
        self.assertFalse(items[0]["is_vbhn"])
        self.assertTrue(items[1]["is_vbhn"])
        self.assertEqual(items[1]["editorial_badge"], VBHN_EDITORIAL_BADGE)

    # 3. Effectiveness route: canonical URI validation + VBHN badge
    def test_effectiveness_validates_uri_and_marks_vbhn_badge(self) -> None:
        bad = handle_request(
            "GET",
            "/api/law/effectiveness",
            query={"uri": "../etc/passwd"},
            config=self.config,
        )
        self.assertEqual(bad.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        vbhn = handle_request(
            "GET",
            "/api/law/effectiveness",
            query={"uri": "vn/vbhn/2023/12-vbhn-vpqh", "as_of": "2026-06-01"},
            config=self.config,
        )
        self.assertEqual(vbhn.status, 200)
        data = vbhn.json()
        self.assertTrue(data["is_vbhn"])
        self.assertEqual(data["editorial_badge"], VBHN_EDITORIAL_BADGE)
        self.assertEqual(data["effectiveness"]["status"], "in_force")

    # 4. Templates list, detail, and .docx export
    def test_templates_list_detail_and_docx_export(self) -> None:
        listing = handle_request(
            "GET",
            "/api/law/templates",
            query={"q": "lao động", "category": "labor", "docx": "true"},
            config=self.config,
        )
        self.assertEqual(listing.status, 200)
        items = listing.json()["templates"]["items"]
        self.assertEqual(len(items), 1)
        self.assertIn("docx=1", items[0]["docx_export_url"])

        detail = handle_request(
            "GET",
            "/api/law/templates/curated:labor-contract-indefinite",
            config=self.config,
        )
        self.assertEqual(detail.status, 200)
        self.assertIn("docx=1", detail.json()["docx_export_url"])

        docx = handle_request(
            "GET",
            "/api/law/templates/curated:labor-contract-indefinite",
            query={"docx": "1"},
            config=self.config,
        )
        self.assertEqual(docx.status, 200)
        self.assertEqual(docx.headers.get("Cache-Control"), "no-store")
        self.assertIn("wordprocessingml.document", docx.headers.get("Content-Type", ""))
        self.assertTrue(docx.body.startswith(b"PK\x03\x04"))

        # Verify unsafe/non-ASCII Content-Disposition filenames fall back to safe ASCII
        for unsafe_cd in (
            'attachment; filename="a\\"b;evil=1.docx"',
            "attachment; filename*=UTF-8''h%E1%BB%A3p-%C4%91%E1%BB%93ng.docx",
        ):
            self.upstream_state.docx_content_disposition_override = unsafe_cd
            sanitized = handle_request(
                "GET",
                "/api/law/templates/curated:labor-contract-indefinite/docx",
                config=self.config,
            )
            self.assertEqual(sanitized.status, 200)
            cd_val = sanitized.headers["Content-Disposition"]
            self.assertEqual(
                cd_val,
                'attachment; filename="curated-labor-contract-indefinite.docx"',
            )
            cd_val.encode("latin-1")

    def test_catalog_rejects_misaligned_offset_before_upstream_http(self) -> None:
        resp = handle_request(
            "GET",
            "/api/law/catalog",
            query={"limit": "10", "offset": "15"},
            config=self.config,
        )
        self.assertEqual(resp.status, 400)
        self.assertEqual(resp.json()["error"]["code"], "INVALID_OFFSET")
        self.assertEqual(len(self.upstream_state.calls), 0)

    # 5. Risk route + clean 401/402/503 without secret leakage
    def test_risk_lookup_invoice_and_error_handling_without_secret_leak(self) -> None:
        ok_lookup = handle_request(
            "POST",
            "/api/law/risk",
            body=json.dumps({"tax_code": "0100109106"}).encode("utf-8"),
            config=self.config,
        )
        self.assertEqual(ok_lookup.status, 200)
        self.assertEqual(ok_lookup.headers.get("Cache-Control"), "no-store")
        self.assertEqual(ok_lookup.json()["mode"], "business_risk")

        ok_invoice = handle_request(
            "POST",
            "/api/law/risk",
            body=json.dumps(
                {"tax_code": "0100109106", "invoice_date": "2026-03-15", "invoice_amount_vnd": 25_000_000}
            ).encode("utf-8"),
            config=self.config,
        )
        self.assertEqual(ok_invoice.status, 200)
        self.assertEqual(ok_invoice.json()["mode"], "invoice_vendor_risk")

        for status_code in (401, 402, 503):
            self.upstream_state.risk_status_override = status_code
            err_resp = handle_request(
                "POST",
                "/api/law/risk",
                body=json.dumps({"tax_code": "0100109106"}).encode("utf-8"),
                config=self.config,
            )
            self.assertEqual(err_resp.status, status_code)
            self.assertEqual(err_resp.headers.get("Cache-Control"), "no-store")
            self.assertNotIn(TEST_API_KEY, err_resp.text())
            self.assertFalse(err_resp.json()["ok"])

    # 6. Webhook HMAC-SHA256 verification, replay cache, stale timestamp, and 1 MiB limit
    def test_webhook_valid_replay_invalid_stale_and_oversized(self) -> None:
        delivery_id = str(uuid.uuid4())
        raw_body = json.dumps(
            {"event_type": "legal.document.amended", "delivery_id": delivery_id}
        ).encode("utf-8")
        signed = sign_webhook_payload(
            TEST_WEBHOOK_SECRET,
            raw_body,
            timestamp_sec=int(self.now_ts),
            delivery_id=delivery_id,
        )

        # Valid first delivery
        first = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            headers=signed.headers,
            body=raw_body,
            config=self.config,
        )
        self.assertEqual(first.status, 200)
        self.assertEqual(first.headers.get("Cache-Control"), "no-store")
        self.assertEqual(
            first.json(),
            {
                "ok": True,
                "duplicate": False,
                "processed": True,
                "delivery_id": delivery_id,
                "event_type": "legal.document.amended",
            },
        )

        # Replayed delivery -> idempotent 200 duplicate:true processed:false
        replay = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            headers=signed.headers,
            body=raw_body,
            config=self.config,
        )
        self.assertEqual(replay.status, 200)
        self.assertEqual(
            replay.json(),
            {
                "ok": True,
                "duplicate": True,
                "processed": False,
                "delivery_id": delivery_id,
            },
        )

        # Invalid signature -> 401
        bad_headers = dict(signed.headers)
        bad_headers["X-DOS-Legal-Signature"] = "v1=" + ("0" * 64)
        bad_sig = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            headers=bad_headers,
            body=raw_body,
            config=self.config,
        )
        self.assertEqual(bad_sig.status, 401)
        self.assertNotIn(TEST_WEBHOOK_SECRET, bad_sig.text())

        # Stale timestamp (> 300s) -> 401
        stale_id = str(uuid.uuid4())
        stale_signed = sign_webhook_payload(
            TEST_WEBHOOK_SECRET,
            raw_body,
            timestamp_sec=int(self.now_ts) - 600,
            delivery_id=stale_id,
        )
        stale_resp = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            headers=stale_signed.headers,
            body=raw_body,
            config=self.config,
        )
        self.assertEqual(stale_resp.status, 401)

        # Oversized body (> 1 MiB) -> 413
        oversized = b"{" + (b"x" * (1024 * 1024 + 16)) + b"}"
        too_big = handle_request(
            "POST",
            "/api/law/webhooks/legal-watch",
            headers=signed.headers,
            body=oversized,
            config=self.config,
        )
        self.assertEqual(too_big.status, 413)

    # 7. HTML UI: XSS escaping, VBHN badge, degraded banner, security headers
    def test_html_ui_xss_escaping_vbhn_badge_degraded_banner_and_headers(self) -> None:
        self.upstream_state.catalog_degraded = True
        self.upstream_state.catalog_items_override = [
            {
                "doc_uri": "vn/vbhn/2023/12-vbhn-vpqh",
                "doc_number": "12/VBHN-VPQH",
                "title": '<script>alert("xss")</script> Luật hợp nhất',
                "effectiveness_status": "in_force",
            }
        ]
        resp = handle_request(
            "GET",
            "/",
            query={"q": '"><img src=x onerror=alert(1)>'},
            config=self.config,
        )
        self.assertEqual(resp.status, 200)
        self.assertEqual(resp.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertIn("script-src 'none'", resp.headers.get("Content-Security-Policy", ""))
        self.assertEqual(resp.headers.get("Cache-Control"), "no-store")
        html_text = resp.text()
        self.assertNotIn("<script>alert", html_text)
        self.assertNotIn("<img src=x", html_text)
        self.assertIn("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;", html_text)
        self.assertIn(VBHN_EDITORIAL_BADGE, html_text)
        self.assertIn("Degraded Mode Warning:", html_text)
        self.assertNotIn(TEST_API_KEY, html_text)

    # 8. Secret redaction
    def test_secret_redaction(self) -> None:
        leaked = f"Authorization: Bearer {TEST_API_KEY} and {TEST_WEBHOOK_SECRET}"
        cleaned = redact_text(leaked)
        self.assertNotIn(TEST_API_KEY, cleaned)
        self.assertNotIn(TEST_WEBHOOK_SECRET, cleaned)
        self.assertIn(REDACTED, cleaned)

        nested = redact_secrets(
            {
                "Authorization": f"Bearer {TEST_API_KEY}",
                "X-API-Key": TEST_API_KEY,
                "nested": {"note": f"key={TEST_API_KEY}"},
            }
        )
        self.assertEqual(nested["Authorization"], REDACTED)
        self.assertEqual(nested["X-API-Key"], REDACTED)
        self.assertNotIn(TEST_API_KEY, nested["nested"]["note"])

    # 9. Strict HTTPS / loopback-only base URL validation
    def test_base_url_validation_rejects_non_loopback_http_and_ssrf_bypasses(self) -> None:
        self.assertEqual(
            validate_base_url("https://api.dos.ai/v1/law/"), "https://api.dos.ai/v1/law"
        )
        self.assertEqual(
            validate_base_url("http://127.0.0.1:8080/v1/law"), "http://127.0.0.1:8080/v1/law"
        )
        self.assertEqual(
            validate_base_url("http://localhost:8080/v1/law"), "http://localhost:8080/v1/law"
        )
        self.assertEqual(
            validate_base_url("http://[::1]:8080/v1/law"), "http://[::1]:8080/v1/law"
        )

        invalid_urls = [
            "http://api.dos.ai/v1/law",
            "http://127.0.0.1.nip.io/v1/law",
            "http://localhost.evil.test/v1/law",
            "http://169.254.169.254/latest/meta-data",
            "https://10.0.0.1/v1/law",
            "https://user:pass@api.dos.ai/v1/law",
            "http://2130706433/v1/law",
            "file:///etc/passwd",
        ]
        for bad_url in invalid_urls:
            with self.assertRaises(SsrfGuardError, msg=f"Expected rejection for {bad_url}"):
                validate_base_url(bad_url)

    # 10. Runnable preview_server.py loopback HTTP test
    def test_preview_server_serves_over_loopback(self) -> None:
        preview = create_preview_server(self.config, host="127.0.0.1", port=0)
        port = preview.server_address[1]
        thread = threading.Thread(target=preview.serve_forever, daemon=True)
        thread.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("X-Content-Type-Options"), "nosniff")
                body = resp.read().decode("utf-8")
                self.assertIn("DOS Legal Portal", body)
                self.assertNotIn(TEST_API_KEY, body)
        finally:
            preview.shutdown()
            preview.server_close()
            thread.join(timeout=5)

    # 11. ast.parse() syntax validation for all adapters/*.py.example + hygiene checks
    def test_django_adapters_pass_ast_parse_and_hygiene_checks(self) -> None:
        adapters_dir = _THIS_DIR / "adapters"
        py_examples = sorted(adapters_dir.glob("*.py.example"))
        self.assertEqual(
            [p.name for p in py_examples],
            [
                "settings_snippet.py.example",
                "urls.py.example",
                "views.py.example",
            ],
        )
        for path in py_examples:
            source = path.read_text(encoding="utf-8")
            tree = ast.parse(source, filename=str(path))
            self.assertIsInstance(tree, ast.Module)

        views_src = (adapters_dir / "views.py.example").read_text(encoding="utf-8")
        self.assertIn("from .law_portal_core import", views_src)

        # Ensure zero forbidden strings across examples/django-app/
        forbidden_host = "law." + "dos.ai"
        forbidden_field = "tenant_" + "org_id"
        for file_path in _THIS_DIR.rglob("*"):
            if not file_path.is_file() or file_path.name == "test_django_app.py":
                continue
            content = file_path.read_text(encoding="utf-8")
            self.assertNotIn(forbidden_host, content, msg=f"Forbidden host in {file_path}")
            self.assertNotIn(forbidden_field, content, msg=f"Forbidden field in {file_path}")

    # 12. HS Code search & tariff calculation routes
    def test_hs_codes_search_and_calculate_pre_http_validation_and_disclaimers(self) -> None:
        bad_chapter = handle_request(
            "GET", "/api/law/hs-codes", query={"chapter": "AB"}, config=self.config
        )
        self.assertEqual(bad_chapter.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        bad_regime = handle_request(
            "GET", "/api/law/hs-codes", query={"regime": "INVALID"}, config=self.config
        )
        self.assertEqual(bad_regime.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        bad_hs = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            body=json.dumps({"hs_code": "123", "cif_value": 1000000}),
            config=self.config,
        )
        self.assertEqual(bad_hs.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        bad_cif = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            body=json.dumps({"hs_code": "84713020", "cif_value": 0}),
            config=self.config,
        )
        self.assertEqual(bad_cif.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        missing_rate = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            body=json.dumps({"hs_code": "84713020", "cif_value": 500, "currency": "USD"}),
            config=self.config,
        )
        self.assertEqual(missing_rate.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        # Unicode superscript digit '²' must return 400 (not 500)
        unicode_page = handle_request(
            "GET", "/api/law/hs-codes", query={"page": "²"}, config=self.config
        )
        self.assertEqual(unicode_page.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        # Huge JSON integer (10**400) and >4300-digit int must return 400 (not 500)
        huge_cif = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            body='{"hs_code": "84713020", "cif_value": ' + ("1" + "0" * 400) + "}",
            config=self.config,
        )
        self.assertEqual(huge_cif.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        over_4300_cif = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            body='{"hs_code": "84713020", "cif_value": ' + ("9" * 5000) + "}",
            config=self.config,
        )
        self.assertEqual(over_4300_cif.status, 400)
        self.assertEqual(over_4300_cif.json()["error"]["code"], "INVALID_JSON")
        self.assertEqual(len(self.upstream_state.calls), 0)

        over_4300_page = handle_request(
            "GET", "/api/law/hs-codes", query={"page": "9" * 5000}, config=self.config
        )
        self.assertEqual(over_4300_page.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        # Non-string as_of must return 400 INVALID_DATE (not silently dropped)
        non_str_as_of = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            body=json.dumps({"hs_code": "84713020", "cif_value": 1000000, "as_of": 20260101}),
            config=self.config,
        )
        self.assertEqual(non_str_as_of.status, 400)
        self.assertEqual(non_str_as_of.json()["error"]["code"], "INVALID_DATE")
        self.assertEqual(len(self.upstream_state.calls), 0)

        # Missing DOS_API_KEY must return 500 SERVER_CONFIG_ERROR (not 400)
        missing_key_cfg = LawPortalConfig(
            api_key="",
            base_url=self.base_url,
            webhook_secret=TEST_WEBHOOK_SECRET,
        )
        no_key_resp = handle_request(
            "GET", "/api/law/hs-codes", query={"q": "laptop"}, config=missing_key_cfg
        )
        self.assertEqual(no_key_resp.status, 500)
        self.assertEqual(no_key_resp.json()["error"]["code"], "SERVER_CONFIG_ERROR")

        search_resp = handle_request(
            "GET",
            "/api/law/hs-codes",
            query={"q": "laptop", "chapter": "84", "regime": "EVFTA"},
            config=self.config,
        )
        self.assertEqual(search_resp.status, 200)
        self.assertEqual(search_resp.headers.get("X-Content-Type-Options"), "nosniff")
        search_body = search_resp.json()
        self.assertEqual(search_body["items"][0]["code"], "84713020")
        self.assertIn("not constitute legal", search_body["disclaimer"]["en"].lower())
        self.assertIn("không phải tư vấn pháp lý", search_body["disclaimer"]["vi"].lower())

        calc_resp = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            body=json.dumps(
                {
                    "hs_code": "8471.30.20",
                    "cif_value": 1000,
                    "currency": "USD",
                    "exchange_rate_vnd": 25400,
                    "regime": "EVFTA",
                }
            ),
            config=self.config,
        )
        self.assertEqual(calc_resp.status, 200)
        self.assertEqual(calc_resp.headers.get("Cache-Control"), "no-store")
        calc_body = calc_resp.json()
        self.assertEqual(calc_body["hs_code"], "84713020")
        self.assertEqual(calc_body["cif_value_vnd"], 25400000)
        self.assertIn("professional advice", calc_body["disclaimer"]["en"].lower())
        self.assertIn("tư vấn chuyên môn", calc_body["disclaimer"]["vi"].lower())

        self.upstream_state.risk_status_override = 503
        err_resp = handle_request(
            "POST",
            "/api/law/hs-codes/calculate",
            body=json.dumps({"hs_code": "84713020", "cif_value": 1000000}),
            config=self.config,
        )
        self.assertEqual(err_resp.status, 503)
        self.assertNotIn(TEST_API_KEY, err_resp.text())

    # 13. TTHC Administrative Procedures search & detail routes
    def test_procedures_search_and_detail_dvcqg_allowlist_and_disclaimers(self) -> None:
        traversal = handle_request(
            "GET", "/api/law/procedures/..%2Fetc%2Fpasswd", config=self.config
        )
        self.assertEqual(traversal.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        bad_level = handle_request(
            "GET", "/api/law/procedures", query={"level": "invalid"}, config=self.config
        )
        self.assertEqual(bad_level.status, 400)
        self.assertEqual(len(self.upstream_state.calls), 0)

        list_resp = handle_request(
            "GET",
            "/api/law/procedures",
            query={"q": "cong ty", "level": "province", "full_process": "true"},
            config=self.config,
        )
        self.assertEqual(list_resp.status, 200)
        self.assertEqual(list_resp.headers.get("X-Content-Type-Options"), "nosniff")
        list_body = list_resp.json()
        self.assertTrue(list_body["items"][0]["source_url"].startswith("https://dichvucong.gov.vn/"))
        self.assertTrue(list_body["items"][0]["dvcqg_url_verified"])
        self.assertIsNone(list_body["items"][1]["source_url"])
        self.assertFalse(list_body["items"][1]["dvcqg_url_verified"])
        self.assertIn("https://dichvucong.gov.vn/", list_body["disclaimer"]["en"])
        self.assertIn("https://dichvucong.gov.vn/", list_body["disclaimer"]["vi"])

        detail_resp = handle_request(
            "GET",
            "/api/law/procedures/2.002043",
            query={"as_of_date": "2026-01-15"},
            config=self.config,
        )
        self.assertEqual(detail_resp.status, 200)
        detail_body = detail_resp.json()
        self.assertEqual(detail_body["procedure_code"], "2.002043")
        self.assertTrue(detail_body["dvcqg_url_verified"])

        spoofed_resp = handle_request(
            "GET", "/api/law/procedures/2.002044", config=self.config
        )
        self.assertEqual(spoofed_resp.status, 200)
        spoofed_body = spoofed_resp.json()
        self.assertIsNone(spoofed_body["source_url"])
        self.assertFalse(spoofed_body["dvcqg_url_verified"])


if __name__ == "__main__":
    unittest.main()
