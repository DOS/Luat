"""Offline unittest suite for the zero-dependency Python OpenTelemetry starter.

Runs against TWO real loopback HTTP servers (stdlib http.server.ThreadingHTTPServer):
1. Mock DOS Legal REST v1 + MCP server
2. Mock OTLP/HTTP JSON Collector (/v1/traces and /v1/metrics)
"""

from __future__ import annotations

import ast
import http.server
import json
import pathlib
import re
import sys
import threading
import unittest
from typing import Any

_THIS_DIR = pathlib.Path(__file__).resolve().parent
if str(_THIS_DIR) not in sys.path:
    sys.path.insert(0, str(_THIS_DIR))

from otel_law_wrapper import (  # noqa: E402
    REDACTED,
    STATUS_CODE_ERROR,
    DosLawHttpError,
    OtelDosLawWrapper,
    OtlpHttpJsonExporter,
    SsrfGuardError,
    _infer_operation,
    create_child_trace_context,
    parse_traceparent,
    redact_headers,
    redact_text,
    redact_value,
    validate_endpoint_url,
)

TRACEPARENT_PATTERN = re.compile(r"^00-[0-9a-f]{32}-[0-9a-f]{16}-01$")

# Constructed dynamically so static secret scanners never flag a literal token
FAKE_API_KEY = "dos_sk_" + "unit_test_" + "0123456789abcdef"
FAKE_WEBHOOK_SECRET = "whsec_" + "unit_test_" + "fedcba9876543210"
FAKE_TAXPAYER_MST = "0101234567"
FAKE_TAXPAYER_BRANCH_MST = "0101234567-001"
FAKE_TAXPAYER_EMAIL = "ketoan@congty-abc.vn"
FAKE_TAXPAYER_PHONE = "0912345678"


class _MockDosApiState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.requests: list[dict[str, Any]] = []

    def record(self, item: dict[str, Any]) -> None:
        with self.lock:
            self.requests.append(item)

    def clear(self) -> None:
        with self.lock:
            self.requests.clear()


class _MockOtlpState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.traces_payloads: list[dict[str, Any]] = []
        self.metrics_payloads: list[dict[str, Any]] = []
        self.fail_next_traces = False

    def clear(self) -> None:
        with self.lock:
            self.traces_payloads.clear()
            self.metrics_payloads.clear()
            self.fail_next_traces = False


def _make_mock_dos_handler(state: _MockDosApiState) -> type[http.server.BaseHTTPRequestHandler]:
    class MockDosHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(self, status: int, payload: dict[str, Any]) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b""
            return json.loads(raw.decode("utf-8")) if raw else {}

        def _record_request(self, method: str, body: Any = None) -> None:
            state.record(
                {
                    "method": method,
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "body": body,
                }
            )

        def do_GET(self) -> None:  # noqa: N802
            self._record_request("GET")
            if self.path.startswith("/v1/law/article"):
                self._send_json(
                    200,
                    {
                        "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                        "effectiveness_status": "effective",
                        "confidence": "high",
                    },
                )
                return
            if self.path.startswith("/v1/law/case-law/an-le-01-2016-al"):
                self._send_json(
                    200,
                    {
                        "doc_uri": "vn/al/2016/01-2016-al",
                        "verdict": "effective",
                        "confidence": "high",
                    },
                )
                return
            if self.path.startswith("/v1/law/case-law"):
                self._send_json(
                    200,
                    {
                        "items": [{"slug": "an-le-01-2016-al"}],
                        "confidence": "high",
                    },
                )
                return
            if self.path.startswith("/v1/law/templates/proc:12345"):
                self._send_json(
                    200,
                    {
                        "id": "proc:12345",
                        "form_code": "M-01",
                        "source_type": "procedure_attachment",
                        "effectiveness_status": "valid",
                        "file_type": "docx",
                        "template_body": "Confidential filled party name Nguyen Van A",
                    },
                )
                return
            if self.path.startswith("/v1/law/templates"):
                # Authentic TemplateItem shape includes nullable procedure_code (must NOT trigger procedure drift_alert)
                self._send_json(
                    200,
                    {
                        "items": [
                            {
                                "id": "curated:hdld-01",
                                "procedure_code": None,
                                "source_type": "curated_contract",
                                "effectiveness_status": "valid",
                                "file_type": "docx",
                            }
                        ],
                        "total": 1,
                    },
                )
                return
            if self.path.startswith("/v1/law/hs-codes/09011110"):
                # Authentic HsCodeDetail OpenAPI shape (code, level, rates[])
                self._send_json(
                    200,
                    {
                        "code": "09011110",
                        "code_formatted": "0901.11.10",
                        "level": 8,
                        "rates": [
                            {"regime": "MFN", "rate_pct": 15.0, "co_form": None},
                            {"regime": "EVFTA", "rate_pct": 0.0, "co_form": "EUR.1"},
                        ],
                    },
                )
                return
            if self.path.startswith("/v1/law/hs-codes"):
                # Authentic HsCodeSearchResponse OpenAPI shape (items[].code)
                self._send_json(
                    200,
                    {
                        "items": [{"code": "09011110", "level": 8}],
                        "total": 1,
                    },
                )
                return
            if self.path.startswith("/v1/law/procedures/1.001234"):
                # Mixed-severity legal_bases: amended comes first, expired must win!
                self._send_json(
                    200,
                    {
                        "procedure_code": "1.001234",
                        "is_ministry": True,
                        "is_full_process": True,
                        "has_drift_alert": True,
                        "applicant_name": "Nguyen Van A",
                        "legal_bases": [
                            {"drift_severity": "amended"},
                            {"drift_severity": "expired"},
                        ],
                    },
                )
                return
            if self.path.startswith("/v1/law/procedures"):
                self._send_json(
                    200,
                    {
                        "items": [{"procedure_code": "1.001234", "has_drift_alert": True}],
                        "total": 1,
                    },
                )
                return
            if self.path == "/v1/law/redirect-ssrf":
                self.send_response(302)
                self.send_header("Location", "http://169.254.169.254/latest/meta-data/")
                self.end_headers()
                return
            self._send_json(404, {"error": {"message": "Not found"}})

        def do_POST(self) -> None:  # noqa: N802
            body = self._read_json()
            self._record_request("POST", body)

            if self.path == "/v1/law/search":
                query = str(body.get("query", ""))
                if "unknown-provision" in query:
                    self._send_json(
                        200,
                        {
                            "query_as_of_date": "2025-12-31",
                            "answer_mode": "insufficient_evidence",
                            "confidence": "low",
                            "evidence": [],
                            "wiki_context": [],
                            "warnings": ["No verified evidence found"],
                        },
                    )
                    return
                self._send_json(
                    200,
                    {
                        "query_as_of_date": "2025-12-31",
                        "answer_mode": "grounded",
                        "confidence": "high",
                        "evidence": [
                            {
                                "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                                "doc_number": "123/2020/ND-CP",
                                "quality_tier": "gold",
                                "effectiveness_at_date": "effective",
                            }
                        ],
                        "wiki_context": [],
                        "warnings": [],
                    },
                )
                return

            if self.path == "/v1/law/effectiveness":
                self._send_json(
                    200,
                    {
                        "doc_uri": body.get("doc_uri_or_node_uri"),
                        "effectiveness_status": "effective",
                        "confidence": "high",
                    },
                )
                return

            if self.path == "/v1/law/citations/verify":
                self._send_json(
                    200,
                    {
                        "doc_uri": "vn/nd/2020/123-nd-cp/art-10",
                        "verdict": "supported",
                        "confidence": "high",
                        "citation_exists": True,
                        "effective_on_date": True,
                    },
                )
                return

            if self.path == "/v1/law/hs-codes/calculate":
                # Authentic HsTariffCalculateResponse OpenAPI shape (no top-level level)
                self._send_json(
                    200,
                    {
                        "hs_code": body.get("hs_code", "09011110"),
                        "code_formatted": "0901.11.10",
                        "regime": body.get("regime", "EVFTA"),
                        "co_form": "EUR.1",
                        "cif_value": body.get("cif_value", 250_000_000),
                        "cif_value_vnd": 250_000_000,
                        "landed_cost_vnd": 275_000_000,
                        "source_doc_uri": "vn/nd/2023/26-2023-nd-cp",
                    },
                )
                return

            if self.path == "/v1/law/risk/invoice-check":
                # Enforce OpenAPI CheckInvoiceVendorRiskRequest contract
                if "tax_code" not in body or "invoice_date" not in body:
                    self._send_json(400, {"error": {"message": "tax_code and invoice_date required"}})
                    return
                self._send_json(
                    200,
                    {
                        "tax_code": body["tax_code"],
                        "invoice_date": body["invoice_date"],
                        "doc_uri": "vn/nd/2020/123-nd-cp",
                        "temporal_verdict": "issued_during_adverse_notice_window",
                        "business_risk_summary": {"risk_level": "high"},
                        "confidence": "high",
                    },
                )
                return

            if self.path == "/v1/law/error-leak":
                self._send_json(
                    500,
                    {
                        "error": {
                            "message": (
                                f"Upstream failed with Authorization: Bearer {FAKE_API_KEY}, "
                                f"webhook={FAKE_WEBHOOK_SECRET}, mst={FAKE_TAXPAYER_MST}, "
                                f"branch={FAKE_TAXPAYER_BRANCH_MST}, email={FAKE_TAXPAYER_EMAIL}, "
                                f"phone={FAKE_TAXPAYER_PHONE}"
                            ),
                            "buyer_name": "Công ty TNHH Kế Toán XYZ",
                            "address": "123 Đường Lê Lợi, Quận 1, TP.HCM",
                            "secret": "raw-unprefixed-secret-value",
                        }
                    },
                )
                return

            if self.path == "/mcp/law":
                params = body.get("params", {})
                tool_name = params.get("name")
                if tool_name == "failing_tool":
                    self._send_json(
                        200,
                        {
                            "jsonrpc": "2.0",
                            "id": body.get("id"),
                            "error": {
                                "code": -32000,
                                "message": f"Tool failed for key {FAKE_API_KEY}",
                                "buyer_name": "Công ty TNHH Kế Toán XYZ",
                            },
                        },
                    )
                    return
                if tool_name == "html_502_tool":
                    html = b"<html><body>502 Bad Gateway</body></html>"
                    self.send_response(502)
                    self.send_header("Content-Type", "text/html")
                    self.send_header("Content-Length", str(len(html)))
                    self.end_headers()
                    self.wfile.write(html)
                    return
                if tool_name == "sse_tool":
                    sse_payload = json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": body.get("id"),
                            "result": {
                                "structuredContent": {
                                    "doc_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                                    "verdict": "effective",
                                    "confidence": "high",
                                    "risk_level": "low",
                                }
                            },
                        }
                    )
                    raw_sse = f"event: message\ndata: {sse_payload}\n\n".encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Content-Length", str(len(raw_sse)))
                    self.end_headers()
                    self.wfile.write(raw_sse)
                    return
                if tool_name == "is_error_tool":
                    self._send_json(
                        200,
                        {
                            "jsonrpc": "2.0",
                            "id": body.get("id"),
                            "result": {
                                "isError": True,
                                "content": [
                                    {"type": "text", "text": "Validation error in tool arguments"}
                                ],
                            },
                        },
                    )
                    return
                self._send_json(
                    200,
                    {
                        "jsonrpc": "2.0",
                        "id": body.get("id"),
                        "result": {
                            "structuredContent": {
                                "doc_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                                "verdict": "effective",
                                "confidence": "high",
                                "risk_level": "low",
                            }
                        },
                    },
                )
                return

            self._send_json(404, {"error": {"message": "Unknown path"}})

    return MockDosHandler


def _make_mock_otlp_handler(state: _MockOtlpState) -> type[http.server.BaseHTTPRequestHandler]:
    class MockOtlpHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            payload = json.loads(raw.decode("utf-8"))

            with state.lock:
                if self.path == "/v1/traces":
                    if state.fail_next_traces:
                        state.fail_next_traces = False
                        self.send_response(503)
                        self.end_headers()
                        self.wfile.write(b'{"error":"collector busy"}')
                        return
                    state.traces_payloads.append(payload)
                elif self.path == "/v1/metrics":
                    state.metrics_payloads.append(payload)
                else:
                    self.send_response(404)
                    self.end_headers()
                    return

            resp = b"{}"
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)

    return MockOtlpHandler


def _otlp_attrs_to_dict(span_dict: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for entry in span_dict.get("attributes", []):
        key = entry["key"]
        val_obj = entry["value"]
        if "stringValue" in val_obj:
            out[key] = val_obj["stringValue"]
        elif "intValue" in val_obj:
            out[key] = int(val_obj["intValue"])
        elif "doubleValue" in val_obj:
            out[key] = float(val_obj["doubleValue"])
        elif "boolValue" in val_obj:
            out[key] = bool(val_obj["boolValue"])
    return out


class TestOtelPythonStarter(unittest.TestCase):
    dos_server: http.server.ThreadingHTTPServer
    otlp_server: http.server.ThreadingHTTPServer
    dos_state: _MockDosApiState
    otlp_state: _MockOtlpState
    dos_base_url: str
    mcp_url: str
    otlp_url: str

    @classmethod
    def setUpClass(cls) -> None:
        cls.dos_state = _MockDosApiState()
        cls.otlp_state = _MockOtlpState()

        cls.dos_server = http.server.ThreadingHTTPServer(
            ("127.0.0.1", 0), _make_mock_dos_handler(cls.dos_state)
        )
        cls.otlp_server = http.server.ThreadingHTTPServer(
            ("127.0.0.1", 0), _make_mock_otlp_handler(cls.otlp_state)
        )

        cls._dos_thread = threading.Thread(
            target=cls.dos_server.serve_forever, daemon=True
        )
        cls._otlp_thread = threading.Thread(
            target=cls.otlp_server.serve_forever, daemon=True
        )
        cls._dos_thread.start()
        cls._otlp_thread.start()

        dos_port = cls.dos_server.server_address[1]
        otlp_port = cls.otlp_server.server_address[1]
        cls.dos_base_url = f"http://127.0.0.1:{dos_port}/v1/law"
        cls.mcp_url = f"http://127.0.0.1:{dos_port}/mcp/law"
        cls.otlp_url = f"http://127.0.0.1:{otlp_port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.dos_server.shutdown()
        cls.dos_server.server_close()
        cls.otlp_server.shutdown()
        cls.otlp_server.server_close()

    def setUp(self) -> None:
        self.dos_state.clear()
        self.otlp_state.clear()
        self.wrapper = OtelDosLawWrapper(
            api_key=FAKE_API_KEY,
            rest_base_url=self.dos_base_url,
            mcp_endpoint=self.mcp_url,
            otlp_endpoint=self.otlp_url,
            service_name="dos-law-test-svc",
        )

    def test_w3c_traceparent_generation_and_parent_propagation(self) -> None:
        root_ctx = create_child_trace_context()
        self.assertRegex(root_ctx.traceparent, TRACEPARENT_PATTERN)
        self.assertIsNone(root_ctx.parent_span_id)

        parent_tp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        child_ctx = create_child_trace_context(parent_tp, tracestate="dos=v1")
        self.assertEqual(child_ctx.trace_id, "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(child_ctx.parent_span_id, "00f067aa0ba902b7")
        self.assertNotEqual(child_ctx.span_id, "00f067aa0ba902b7")
        self.assertRegex(child_ctx.traceparent, TRACEPARENT_PATTERN)
        self.assertEqual(child_ctx.tracestate, "dos=v1")

        # Invalid parent traceparent falls back cleanly to a fresh trace_id
        self.assertIsNone(parse_traceparent("00-" + "0" * 32 + "-" + "1" * 16 + "-01"))
        self.assertIsNone(parse_traceparent("ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"))
        fallback = create_child_trace_context("not-a-traceparent")
        self.assertRegex(fallback.traceparent, TRACEPARENT_PATTERN)
        self.assertIsNone(fallback.parent_span_id)

    def test_rest_and_mcp_propagation_attributes_and_otlp_export(self) -> None:
        incoming_tp = "00-11112222333344445555666677778888-9999aaaabbbbcccc-01"

        search_res = self.wrapper.search_laws(
            query="hóa đơn điện tử",
            as_of_date="2025-12-31",
            parent_traceparent=incoming_tp,
        )
        self.assertEqual(search_res["confidence"], "high")

        eff_res = self.wrapper.check_effectiveness(
            doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
            as_of_date="2025-12-31",
        )
        self.assertEqual(eff_res["effectiveness_status"], "effective")

        cite_res = self.wrapper.verify_citation(
            claim_text="Hóa đơn điện tử cần chữ ký số",
            cited_doc_number="123/2020/ND-CP",
            cited_article="Điều 10",
            as_of_date="2025-12-31",
        )
        self.assertEqual(cite_res["verdict"], "supported")

        article_res = self.wrapper.get_article(
            node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
            as_of_date="2025-12-31",
        )
        self.assertEqual(article_res["effectiveness_status"], "effective")

        prec_res = self.wrapper.get_precedent(slug="an-le-01-2016-al")
        self.assertEqual(prec_res["doc_uri"], "vn/al/2016/01-2016-al")

        mcp_res = self.wrapper.call_mcp_tool(
            "check_effectiveness",
            {
                "doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                "as_of_date": "2025-12-31",
            },
            parent_traceparent=incoming_tp,
        )
        self.assertEqual(mcp_res["verdict"], "effective")

        # Verify outbound headers captured by mock DOS server
        self.assertEqual(len(self.dos_state.requests), 6)
        first_req = self.dos_state.requests[0]
        self.assertRegex(first_req["headers"]["traceparent"], TRACEPARENT_PATTERN)
        self.assertTrue(
            first_req["headers"]["traceparent"].startswith(
                "00-11112222333344445555666677778888-"
            )
        )
        mcp_req = self.dos_state.requests[-1]
        self.assertEqual(mcp_req["headers"]["mcp-protocol-version"], "2025-03-26")
        self.assertRegex(mcp_req["headers"]["traceparent"], TRACEPARENT_PATTERN)

        # Flush to mock OTLP collector
        traces_status, metrics_status = self.wrapper.flush()
        self.assertEqual(traces_status, 200)
        self.assertEqual(metrics_status, 200)
        self.assertEqual(len(self.otlp_state.traces_payloads), 1)
        self.assertEqual(len(self.otlp_state.metrics_payloads), 1)

        exported_spans = (
            self.otlp_state.traces_payloads[0]["resourceSpans"][0]["scopeSpans"][0]["spans"]
        )
        self.assertEqual(len(exported_spans), 6)

        search_span = exported_spans[0]
        self.assertEqual(search_span["traceId"], "11112222333344445555666677778888")
        self.assertEqual(search_span["parentSpanId"], "9999aaaabbbbcccc")
        search_attrs = _otlp_attrs_to_dict(search_span)
        self.assertEqual(search_attrs["dos.law.operation"], "search_laws")
        self.assertEqual(search_attrs["dos.law.transport"], "rest")
        self.assertEqual(search_attrs["dos.law.doc_uri"], "vn/nd/2020/123-nd-cp/art-10/cl-2")
        self.assertEqual(search_attrs["dos.law.verdict"], "grounded")
        self.assertEqual(search_attrs["dos.law.confidence"], "high")
        self.assertEqual(search_attrs["http.response.status_code"], 200)

        mcp_span = exported_spans[-1]
        mcp_attrs = _otlp_attrs_to_dict(mcp_span)
        self.assertEqual(mcp_attrs["dos.law.operation"], "check_effectiveness")
        self.assertEqual(mcp_attrs["dos.law.transport"], "mcp")
        self.assertEqual(mcp_attrs["dos.law.risk_level"], "low")
        self.assertEqual(mcp_attrs["http.response.status_code"], 200)

    def test_mcp_sse_html_502_and_is_error_handling(self) -> None:
        # 1. Streamable HTTP text/event-stream (SSE) response succeeds
        sse_res = self.wrapper.call_mcp_tool("sse_tool", {})
        self.assertEqual(sse_res["verdict"], "effective")

        # 2. Non-JSON 502 HTML gateway error raises DosLawHttpError with status_code=502
        with self.assertRaises(DosLawHttpError) as ctx_502:
            self.wrapper.call_mcp_tool("html_502_tool", {})
        self.assertEqual(ctx_502.exception.status_code, 502)

        # 3. MCP result.isError: true is recorded as an error span & metric
        err_tool_res = self.wrapper.call_mcp_tool("is_error_tool", {})
        self.assertIn("text", err_tool_res)

        spans = self.wrapper.get_recorded_spans()
        self.assertEqual(len(spans), 3)
        self.assertEqual(spans[0].attributes["dos.law.verdict"], "effective")
        self.assertEqual(spans[1].status_code, STATUS_CODE_ERROR)
        self.assertEqual(spans[1].attributes["http.response.status_code"], 502)
        self.assertEqual(spans[2].status_code, STATUS_CODE_ERROR)

        snap = self.wrapper.metrics.snapshot()
        self.assertEqual(snap.calls, 3)
        self.assertEqual(snap.errors, 2)

    def test_metrics_aggregation_insufficient_evidence_risk_hold_and_errors(self) -> None:
        # 1. Normal call
        self.wrapper.search_laws(query="hóa đơn điện tử")
        # 2. insufficient_evidence call
        self.wrapper.search_laws(query="unknown-provision")
        # 3. risk_hold call using canonical CheckInvoiceVendorRiskRequest schema
        risk_res = self.wrapper.check_invoice_vendor_risk(
            tax_code=FAKE_TAXPAYER_MST,
            invoice_date="2025-12-31",
            invoice_amount_vnd=50_000_000,
        )
        self.assertEqual(
            risk_res["temporal_verdict"], "issued_during_adverse_notice_window"
        )
        # 4. REST 500 error call
        with self.assertRaises(DosLawHttpError) as ctx:
            self.wrapper.request_rest("error_leak", "POST", "/error-leak", body={})
        self.assertEqual(ctx.exception.status_code, 500)
        # 5. MCP JSON-RPC error call
        with self.assertRaises(DosLawHttpError):
            self.wrapper.call_mcp_tool("failing_tool", {})

        snap = self.wrapper.metrics.snapshot()
        self.assertEqual(snap.calls, 5)
        self.assertEqual(snap.errors, 2)
        self.assertEqual(snap.insufficient_evidence, 1)
        self.assertEqual(snap.risk_hold, 1)
        self.assertGreaterEqual(snap.p50_ms, 0.0)
        self.assertGreaterEqual(snap.p95_ms, snap.p50_ms)

        self.wrapper.flush()
        metrics_list = (
            self.otlp_state.metrics_payloads[0]["resourceMetrics"][0]["scopeMetrics"][0]["metrics"]
        )
        by_name = {m["name"]: m for m in metrics_list}
        self.assertEqual(
            int(by_name["dos.law.calls"]["sum"]["dataPoints"][0]["asInt"]), 5
        )
        self.assertEqual(
            int(by_name["dos.law.errors"]["sum"]["dataPoints"][0]["asInt"]), 2
        )
        self.assertEqual(
            int(by_name["dos.law.insufficient_evidence"]["sum"]["dataPoints"][0]["asInt"]), 1
        )
        self.assertEqual(
            int(by_name["dos.law.risk_hold"]["sum"]["dataPoints"][0]["asInt"]), 1
        )
        self.assertIn("asDouble", by_name["dos.law.latency.p50"]["gauge"]["dataPoints"][0])
        self.assertIn("asDouble", by_name["dos.law.latency.p95"]["gauge"]["dataPoints"][0])

    def test_strict_redaction_of_secrets_and_taxpayer_pii(self) -> None:
        # Trigger error response containing API key, webhook secret, MST, email, phone,
        # AND non-regex sensitive JSON keys (buyer_name, address, secret)
        with self.assertRaises(DosLawHttpError) as err_ctx:
            self.wrapper.request_rest(
                "error_leak",
                "POST",
                "/error-leak",
                body={"tax_code": FAKE_TAXPAYER_MST},
                extra_attributes={
                    "Authorization": f"Bearer {FAKE_API_KEY}",
                    "x-dos-webhook-secret": FAKE_WEBHOOK_SECRET,
                    "tax_code": FAKE_TAXPAYER_MST,
                    "buyer_name": "Công ty TNHH Kế Toán ABC",
                    "custom_note": f"Contact {FAKE_TAXPAYER_EMAIL} or {FAKE_TAXPAYER_PHONE}",
                },
            )

        # Error message itself must be key- and pattern-redacted
        err_msg = str(err_ctx.exception)
        for sensitive in (
            FAKE_API_KEY,
            FAKE_WEBHOOK_SECRET,
            FAKE_TAXPAYER_MST,
            FAKE_TAXPAYER_BRANCH_MST,
            FAKE_TAXPAYER_EMAIL,
            FAKE_TAXPAYER_PHONE,
            "Công ty TNHH Kế Toán XYZ",
            "123 Đường Lê Lợi",
            "raw-unprefixed-secret-value",
        ):
            self.assertNotIn(sensitive, err_msg)

        self.wrapper.flush()
        raw_traces_json = json.dumps(self.otlp_state.traces_payloads)
        raw_metrics_json = json.dumps(self.otlp_state.metrics_payloads)
        for sensitive in (
            FAKE_API_KEY,
            FAKE_WEBHOOK_SECRET,
            FAKE_TAXPAYER_MST,
            FAKE_TAXPAYER_BRANCH_MST,
            FAKE_TAXPAYER_EMAIL,
            FAKE_TAXPAYER_PHONE,
            "Công ty TNHH Kế Toán ABC",
            "Công ty TNHH Kế Toán XYZ",
            "123 Đường Lê Lợi",
            "raw-unprefixed-secret-value",
        ):
            self.assertNotIn(sensitive, raw_traces_json)
            self.assertNotIn(sensitive, raw_metrics_json)

        # Direct helper checks
        redacted_hdrs = redact_headers(
            {
                "Authorization": f"Bearer {FAKE_API_KEY}",
                "X-Dos-Signature": FAKE_WEBHOOK_SECRET,
                "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
            }
        )
        self.assertEqual(redacted_hdrs["Authorization"], REDACTED)
        self.assertEqual(redacted_hdrs["X-Dos-Signature"], REDACTED)
        self.assertTrue(redacted_hdrs["traceparent"].startswith("00-4bf92f35"))

        # Canonical doc_uri & ISO date must NOT be corrupted by redaction
        self.assertEqual(
            redact_text("vn/nd/2020/123-nd-cp/art-10/cl-2 as_of=2025-12-31"),
            "vn/nd/2020/123-nd-cp/art-10/cl-2 as_of=2025-12-31",
        )
        redacted_dict = redact_value({"tax_code": FAKE_TAXPAYER_MST, "doc_uri": "vn/nd/2020/123-nd-cp"})
        self.assertEqual(redacted_dict["tax_code"], REDACTED)
        self.assertEqual(redacted_dict["doc_uri"], "vn/nd/2020/123-nd-cp")

    def test_ssrf_guard_blocks_unsafe_endpoints_and_redirects(self) -> None:
        # Allowed URLs
        self.assertEqual(
            validate_endpoint_url("https://api.dos.ai/v1/law"),
            "https://api.dos.ai/v1/law",
        )
        self.assertEqual(
            validate_endpoint_url("http://127.0.0.1:4318/v1/traces"),
            "http://127.0.0.1:4318/v1/traces",
        )
        self.assertEqual(
            validate_endpoint_url("http://localhost:4318"),
            "http://localhost:4318",
        )
        self.assertEqual(
            validate_endpoint_url("http://[::1]:4318"),
            "http://[::1]:4318",
        )

        # Blocked URLs (including CGNAT/Alibaba metadata & non-canonical inet_aton IPv4)
        unsafe_urls = [
            "http://example.com/v1/traces",
            "http://api.dos.ai/v1/law",
            "http://169.254.169.254/latest/meta-data/",
            "https://169.254.169.254/latest/meta-data/",
            "https://100.100.100.200/latest/meta-data/",
            "https://metadata.google.internal/computeMetadata/v1/",
            "https://2852039166/",
            "https://0x7f000001/",
            "https://0251.0376.0251.0376/",
            "http://10.0.0.1:4318",
            "https://10.0.0.1:4318",
            "http://192.168.1.10:4318",
            "http://0.0.0.0:4318",
            "http://[::ffff:127.0.0.1]:4318",
            "file:///etc/passwd",
            "ftp://api.dos.ai/v1/law",
            "https://user:pass@api.dos.ai/v1/law",
        ]
        for bad_url in unsafe_urls:
            with self.subTest(url=bad_url):
                with self.assertRaises(SsrfGuardError):
                    validate_endpoint_url(bad_url)

        # HTTP 302 redirect to metadata IP must be blocked
        with self.assertRaises(SsrfGuardError):
            self.wrapper.request_rest("redirect_test", "GET", "/redirect-ssrf")

    def test_otlp_exporter_url_normalization_and_bounded_span_buffer(self) -> None:
        exp = OtlpHttpJsonExporter("http://127.0.0.1:4318/v1/traces")
        self.assertEqual(exp.traces_url, "http://127.0.0.1:4318/v1/traces")
        self.assertEqual(exp.metrics_url, "http://127.0.0.1:4318/v1/metrics")

        capped = OtelDosLawWrapper(
            api_key=FAKE_API_KEY,
            rest_base_url=self.dos_base_url,
            mcp_endpoint=self.mcp_url,
            otlp_endpoint=self.otlp_url,
            max_buffered_spans=2,
        )
        for _ in range(3):
            capped.search_laws(query="hóa đơn điện tử")
        self.assertEqual(len(capped.get_recorded_spans()), 2)

    def test_otlp_flush_preserves_spans_on_collector_failure(self) -> None:
        self.wrapper.search_laws(query="hóa đơn điện tử")
        self.assertEqual(len(self.wrapper.get_recorded_spans()), 1)

        self.otlp_state.fail_next_traces = True
        with self.assertRaises(RuntimeError):
            self.wrapper.flush()

        # Span must remain buffered for retry
        self.assertEqual(len(self.wrapper.get_recorded_spans()), 1)
        traces_status, metrics_status = self.wrapper.flush()
        self.assertEqual(traces_status, 200)
        self.assertEqual(metrics_status, 200)
        self.assertEqual(len(self.wrapper.get_recorded_spans()), 0)

    def test_make_sdk_transport_adapter_rest_and_mcp_operations(self) -> None:
        rest_transport = self.wrapper.make_sdk_transport(transport_kind="rest")
        resp_risk = rest_transport(
            "POST",
            f"{self.dos_base_url}/risk/invoice-check",
            {"Authorization": f"Bearer {FAKE_API_KEY}", "Content-Type": "application/json"},
            json.dumps(
                {"tax_code": FAKE_TAXPAYER_MST, "invoice_date": "2025-12-31"}
            ).encode("utf-8"),
            5.0,
        )
        self.assertEqual(resp_risk.status, 200)

        resp_prec = rest_transport(
            "GET",
            f"{self.dos_base_url}/case-law/an-le-01-2016-al",
            {"Authorization": f"Bearer {FAKE_API_KEY}"},
            None,
            5.0,
        )
        self.assertEqual(resp_prec.status, 200)

        mcp_transport = self.wrapper.make_sdk_transport(transport_kind="mcp")
        resp_mcp = mcp_transport(
            "POST",
            self.mcp_url,
            {"Authorization": f"Bearer {FAKE_API_KEY}", "Content-Type": "application/json"},
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": "check_effectiveness", "arguments": {}},
                }
            ).encode("utf-8"),
            5.0,
        )
        self.assertEqual(resp_mcp.status, 200)

        resp_mcp_err = mcp_transport(
            "POST",
            self.mcp_url,
            {"Authorization": f"Bearer {FAKE_API_KEY}", "Content-Type": "application/json"},
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {"name": "failing_tool", "arguments": {}},
                }
            ).encode("utf-8"),
            5.0,
        )
        self.assertEqual(resp_mcp_err.status, 200)

        spans = self.wrapper.get_recorded_spans()
        self.assertEqual(len(spans), 4)
        self.assertEqual(spans[0].attributes["dos.law.operation"], "check_invoice_vendor_risk")
        self.assertEqual(spans[1].attributes["dos.law.operation"], "get_precedent")
        self.assertEqual(spans[2].attributes["dos.law.operation"], "check_effectiveness")
        self.assertEqual(spans[2].attributes["dos.law.verdict"], "effective")
        self.assertEqual(spans[3].attributes["dos.law.operation"], "failing_tool")
        self.assertEqual(spans[3].status_code, STATUS_CODE_ERROR)
        self.assertEqual(self.wrapper.metrics.snapshot().errors, 1)

    def test_otel_sdk_adapter_example_is_valid_python(self) -> None:
        example_path = _THIS_DIR / "otel_sdk_adapter.py.example"
        source = example_path.read_text(encoding="utf-8")
        tree = ast.parse(source, filename=str(example_path))
        self.assertIsInstance(tree, ast.Module)

    def test_hs_procedure_template_semantics_37_rest_routes_and_redaction(self) -> None:
        # 1. Verify all 8 newly added REST routes (total 37 REST ops) infer canonical operation names
        for method, path, expected in [
            ("GET", "/v1/law/templates", "list_templates"),
            ("GET", "/v1/law/templates/proc:12345", "get_template_by_id"),
            ("GET", "/v1/law/templates/curated:hdld-01/docx", "download_template_docx"),
            ("GET", "/v1/law/hs-codes", "search_hs_codes"),
            ("GET", "/v1/law/hs-codes/09011110", "get_hs_code_detail"),
            ("POST", "/v1/law/hs-codes/calculate", "calculate_hs_tariff"),
            ("GET", "/v1/law/procedures", "search_procedures"),
            ("GET", "/v1/law/procedures/1.001234", "get_procedure"),
            ("POST", "/v1/law/wiki/topics", "get_wiki_topic"),
        ]:
            self.assertEqual(_infer_operation(method, path, "rest"), expected)

        # 2. Execute HS tariff (including dotted code & search), TTHC procedure, and Template calls
        self.wrapper.get_hs_code_detail(code="0901.11.10", regime="EVFTA", as_of="2026-07-01")
        self.wrapper.calculate_hs_tariff(
            hs_code="09011110", cif_value=250_000_000, currency="VND", regime="EVFTA"
        )
        self.wrapper.get_procedure(code_or_slug="1.001234", as_of_date="2026-07-01")
        self.wrapper.get_template_by_id(template_id="proc:12345", as_of_date="2026-07-01")
        self.wrapper.list_templates(q="hop dong")
        self.wrapper.search_hs_codes(q="ca phe", level=8, regime="EVFTA")
        self.wrapper.call_mcp_tool("get_hs_tariff", {"hs_code": "09011110", "regime": "EVFTA"})
        self.wrapper.call_mcp_tool("get_procedure", {"code_or_slug": "1.001234"})
        self.wrapper.call_mcp_tool("get_template", {"id": "proc:12345"})

        snap = self.wrapper.metrics.snapshot()
        self.assertEqual(snap.calls, 9)
        self.assertEqual(snap.procedure_drift_alerts, 1)

        self.wrapper.flush()
        exported_spans = (
            self.otlp_state.traces_payloads[0]["resourceSpans"][0]["scopeSpans"][0]["spans"]
        )
        # Span 0: get_hs_code_detail (HsCodeDetail: code + rates[])
        detail_attrs = _otlp_attrs_to_dict(exported_spans[0])
        self.assertEqual(detail_attrs["dos.law.hs.code"], "09011110")
        self.assertEqual(detail_attrs["dos.law.hs.level"], 8)
        self.assertEqual(detail_attrs["dos.law.hs.regime"], "EVFTA")
        self.assertEqual(detail_attrs["dos.law.hs.co_form"], "EUR.1")

        # Span 1: calculate_hs_tariff (HsTariffCalculateResponse: level derived from hs_code length)
        hs_attrs = _otlp_attrs_to_dict(exported_spans[1])
        self.assertEqual(hs_attrs["dos.law.hs.code"], "09011110")
        self.assertEqual(hs_attrs["dos.law.hs.level"], 8)
        self.assertEqual(hs_attrs["dos.law.hs.regime"], "EVFTA")
        self.assertEqual(hs_attrs["dos.law.hs.co_form"], "EUR.1")

        proc_attrs = _otlp_attrs_to_dict(exported_spans[2])
        self.assertEqual(proc_attrs["dos.law.procedure.code"], "1.001234")
        self.assertEqual(proc_attrs["dos.law.procedure.level"], "ministry")
        self.assertEqual(proc_attrs["dos.law.procedure.full_process"], True)
        self.assertEqual(proc_attrs["dos.law.procedure.drift_alert"], True)
        self.assertEqual(proc_attrs["dos.law.procedure.drift_severity"], "expired")

        tmpl_attrs = _otlp_attrs_to_dict(exported_spans[3])
        self.assertEqual(tmpl_attrs["dos.law.template.source_type"], "procedure_attachment")
        self.assertEqual(tmpl_attrs["dos.law.template.effectiveness_status"], "valid")
        self.assertEqual(tmpl_attrs["dos.law.template.file_type"], "docx")

        # Span 4: list_templates with procedure_code: null must NOT emit dos.law.procedure.drift_alert
        tmpl_list_attrs = _otlp_attrs_to_dict(exported_spans[4])
        self.assertNotIn("dos.law.procedure.drift_alert", tmpl_list_attrs)

        # Span 5: search_hs_codes preserves validated request regime & level
        hs_search_attrs = _otlp_attrs_to_dict(exported_spans[5])
        self.assertEqual(hs_search_attrs["dos.law.hs.regime"], "EVFTA")
        self.assertEqual(hs_search_attrs["dos.law.hs.level"], 8)

        # Verify OTLP metrics include dos.law.procedure.drift_alerts
        metrics_list = (
            self.otlp_state.metrics_payloads[0]["resourceMetrics"][0]["scopeMetrics"][0]["metrics"]
        )
        by_name = {m["name"]: m for m in metrics_list}
        self.assertEqual(
            int(by_name["dos.law.procedure.drift_alerts"]["sum"]["dataPoints"][0]["asInt"]), 1
        )

        # Verify zero leakage of CIF values, applicant names, or filled template bodies
        raw_traces = json.dumps(self.otlp_state.traces_payloads)
        for forbidden in ("250000000", "275000000", "Nguyen Van A", "Confidential filled party"):
            self.assertNotIn(forbidden, raw_traces)

        redacted_domain = redact_value(
            {
                "cif_value_vnd": 250_000_000,
                "landed_cost_vnd": 275_000_000,
                "applicant_name": "Nguyen Van A",
                "dossier_payload": "raw-bytes",
                "template_body": "filled-contract",
            }
        )
        for k in ("cif_value_vnd", "landed_cost_vnd", "applicant_name", "dossier_payload", "template_body"):
            self.assertEqual(redacted_domain[k], REDACTED)


if __name__ == "__main__":
    unittest.main()
