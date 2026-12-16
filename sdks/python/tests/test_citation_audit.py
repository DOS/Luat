from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import dos_law
from dos_law import (
    MAX_AUDIT_FILE_BYTES,
    DosLawClient,
    HttpResponse,
    audit_citations_text,
    extract_citations_from_text,
)
from dos_law.cli import run_cli


def _run_captured(
    argv: list[str],
    *,
    env: dict[str, str] | None = None,
    stdin: io.StringIO | io.BytesIO | None = None,
) -> tuple[int, str, str]:
    out = io.StringIO()
    err = io.StringIO()
    code = run_cli(
        argv,
        env=env if env is not None else {},
        stdin=stdin,
        stdout=out,
        stderr=err,
    )
    return code, out.getvalue(), err.getvalue()


class _AuditMockState:
    def __init__(self, expected_api_key: str) -> None:
        self.expected_api_key = expected_api_key
        self.verify_calls: list[dict[str, Any]] = []
        self.effectiveness_calls: list[dict[str, Any]] = []


def _start_audit_mock_server(
    expected_api_key: str,
) -> tuple[ThreadingHTTPServer, _AuditMockState, str]:
    state = _AuditMockState(expected_api_key)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(
            self,
            status: int,
            payload: Any,
            extra_headers: dict[str, str] | None = None,
        ) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(raw)

        def _read_body_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8"))

        def do_POST(self) -> None:
            auth = self.headers.get("Authorization", "")
            if auth != f"Bearer {state.expected_api_key}":
                self._send_json(
                    401,
                    {
                        "error": {
                            "type": "permission_error",
                            "code": "UNAUTHORIZED",
                            "message": f"Invalid credentials {auth} ({state.expected_api_key})",
                        }
                    },
                    extra_headers={"X-Request-Id": f"req-auth-{state.expected_api_key}"},
                )
                return

            parsed = urllib.parse.urlparse(self.path)
            body = self._read_body_json()

            if parsed.path == "/effectiveness":
                state.effectiveness_calls.append(body)
                uri = str(body.get("doc_uri_or_node_uri", ""))
                as_of = str(body.get("as_of_date", "2026-12-16"))

                if uri == "vn/nd/2020/123-nd-cp/art-10":
                    self._send_json(
                        200,
                        {
                            "uri": uri,
                            "as_of_date": as_of,
                            "effectiveness_status": "effective",
                            "valid_range": ["2022-07-01", None],
                            "modifying_edges": [],
                            "warnings": [],
                        },
                    )
                    return

                if uri == "vn/tt/2014/39-2014-tt-btc":
                    self._send_json(
                        200,
                        {
                            "uri": uri,
                            "as_of_date": as_of,
                            "effectiveness_status": "expired",
                            "valid_range": ["2014-06-01", "2022-07-01"],
                            "modifying_edges": [
                                {
                                    "edge_id": "01950000-0000-7000-8000-000000000001",
                                    "relation_type": "repeals",
                                    "source_node_uri": "vn/tt/2021/78-2021-tt-btc",
                                    "effective_from": "2022-07-01",
                                }
                            ],
                            "warnings": [
                                f"Replaced by 78/2021/TT-BTC (token {state.expected_api_key})"
                            ],
                        },
                    )
                    return

                if uri == "vn/nd/2018/119-nd-cp":
                    self._send_json(
                        200,
                        {
                            "uri": uri,
                            "as_of_date": as_of,
                            "effectiveness_status": "amended",
                            "valid_range": ["2018-11-01", "2022-07-01"],
                            "modifying_edges": [
                                {
                                    "edge_id": "01950000-0000-7000-8000-000000000002",
                                    "relation_type": "replaces",
                                    "source_node_uri": "vn/nd/2020/123-nd-cp",
                                    "effective_from": "2022-07-01",
                                }
                            ],
                            "warnings": ["Amended and replaced by 123/2020/NĐ-CP"],
                        },
                    )
                    return

                if uri == "vn/luat/2027/01-2027-qh16":
                    self._send_json(
                        200,
                        {
                            "uri": uri,
                            "as_of_date": as_of,
                            "effectiveness_status": "not_yet_effective",
                            "valid_range": ["2027-07-01", None],
                            "modifying_edges": [],
                            "warnings": ["Takes effect on 2027-07-01."],
                        },
                    )
                    return

                self._send_json(
                    404,
                    {"error": {"code": "NOT_FOUND", "message": f"Unknown URI {uri}"}},
                )
                return

            if parsed.path == "/citations/verify":
                state.verify_calls.append(body)
                cited_doc = str(body.get("cited_doc_number", ""))
                as_of = str(body.get("as_of_date", "2026-12-16"))

                if cited_doc == "38/2019/QH14":
                    self._send_json(
                        200,
                        {
                            "verdict": "supported",
                            "citation_exists": True,
                            "effective_on_date": True,
                            "evidence_pack": {
                                "query_as_of_date": as_of,
                                "answer_mode": "knowledge",
                                "confidence": "high",
                                "evidence": [
                                    {
                                        "node_uri": "vn/luat/2019/38-2019-qh14",
                                        "version_id": "01950000-0000-7000-8000-000000000038",
                                        "doc_number": "38/2019/QH14",
                                        "quality_tier": "gold",
                                        "effectiveness_at_date": "amended",
                                        "valid_range": ["2020-07-01", None],
                                        "excerpt": "Luật Quản lý thuế",
                                        "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=136723",
                                        "related_modifications": [
                                            {
                                                "relation_type": "amended_by",
                                                "target_doc": "56/2024/QH15",
                                                "target_uri": "vn/luat/2024/56-2024-qh15",
                                                "effective_from": "2025-01-01",
                                            }
                                        ],
                                    }
                                ],
                                "wiki_context": [],
                                "warnings": [],
                            },
                        },
                    )
                    return

                if cited_doc == "39/2014/TT-BTC":
                    self._send_json(
                        200,
                        {
                            "verdict": "supported",
                            "citation_exists": True,
                            "effective_on_date": None,
                            "evidence_pack": {
                                "query_as_of_date": as_of,
                                "answer_mode": "knowledge",
                                "confidence": "medium",
                                "evidence": [
                                    {
                                        "node_uri": "vn/tt/2014/39-2014-tt-btc",
                                        "version_id": "01950000-0000-7000-8000-000000000039",
                                        "doc_number": "39/2014/TT-BTC",
                                        "quality_tier": "gold",
                                        "valid_range": ["2014-06-01", "2022-07-01"],
                                        "excerpt": "Thông tư 39/2014/TT-BTC",
                                        "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=34000",
                                        "related_modifications": [],
                                    }
                                ],
                                "wiki_context": [],
                                "warnings": [],
                            },
                        },
                    )
                    return

                if cited_doc == "119/2018/NĐ-CP":
                    self._send_json(
                        200,
                        {
                            "verdict": "supported",
                            "citation_exists": True,
                            "effective_on_date": None,
                            "evidence_pack": {
                                "query_as_of_date": as_of,
                                "answer_mode": "knowledge",
                                "confidence": "medium",
                                "evidence": [
                                    {
                                        "node_uri": "vn/nd/2018/119-nd-cp",
                                        "version_id": "01950000-0000-7000-8000-000000000119",
                                        "doc_number": "119/2018/ND-CP",
                                        "quality_tier": "gold",
                                        "valid_range": ["2018-11-01", "2022-07-01"],
                                        "excerpt": "Nghị định 119/2018/NĐ-CP",
                                        "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=131000",
                                        "related_modifications": [],
                                    }
                                ],
                                "wiki_context": [],
                                "warnings": [],
                            },
                        },
                    )
                    return

                self._send_json(
                    200,
                    {
                        "verdict": "not_found",
                        "citation_exists": False,
                        "effective_on_date": None,
                        "evidence_pack": {
                            "query_as_of_date": as_of,
                            "answer_mode": "knowledge",
                            "confidence": "insufficient_evidence",
                            "evidence": [],
                            "wiki_context": [],
                            "warnings": [],
                        },
                    },
                )
                return

            self._send_json(404, {"error": "not_found"})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    import threading

    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    port = server.server_address[1]
    return server, state, f"http://127.0.0.1:{port}"


class CitationAuditTests(unittest.TestCase):
    def test_exports_and_extracts_vietnamese_citations_and_canonical_uris(self) -> None:
        self.assertIn("extract_citations_from_text", dos_law.__all__)
        self.assertIn("audit_citations_text", dos_law.__all__)
        self.assertIn("MAX_AUDIT_FILE_BYTES", dos_law.__all__)

        sample_doc = "\n".join(
            [
                "# Hợp đồng dịch vụ tư vấn thuế",
                "1. Căn cứ Luật Quản lý thuế số 38/2019/QH14 và Bộ luật Lao động số 45/2019/QH14.",
                "2. Hóa đơn điện tử thực hiện theo Nghị định số 123/2020/NĐ-CP và Thông tư 78/2021/TT-BTC.",
                "3. Tham chiếu bổ sung Nghị định 123/2020/ND-CP và bare 123/2020/NĐ-CP.",
                "4. Áp dụng Thông tư liên tịch số 01/2016/TTLT-TANDTC-VKSNDTC-BTP.",
                "5. Theo Quyết định số 15/2020/QĐ-TTg, Quyết định 1389/QĐ-TCT, Nghị quyết 43/2022/QH15 và Nghị quyết số 02/2024/NQ-CP.",
                "6. Công văn số 1234/TCT-CS hướng dẫn thực hiện (lưu ý không khớp công văn 12/tháng 5).",
                "7. Theo Bộ luật Dân sự và Luật Thương mại số 36/2005/QH11.",
                "8. Tham chiếu URI: vn/nd/2020/123-nd-cp/art-10/cl-2 và vn/luat/2019/38-2019-qh14#dieu_15.",
                "9. Lặp lại vn/nd/2020/123-nd-cp/art-10/cl-2 ở dòng 9.",
                "10. Bỏ qua URI sai vn/unknown/2020/123-nd-cp, vn/nd/2020/123-nd-cp/cl-2/art-10, và https://luat.app/vn/nd/2020/123-nd-cp.",
            ]
        )

        citations = extract_citations_from_text(sample_doc)
        by_matched = {c.matched_text: c for c in citations}
        self.assertEqual(len(citations), 13)

        tax_law = by_matched["Luật Quản lý thuế số 38/2019/QH14"]
        self.assertEqual(tax_law.doc_type, "luat")
        self.assertEqual(tax_law.doc_number, "38/2019/QH14")
        self.assertEqual(tax_law.lines, (2,))

        labor_code = by_matched["Bộ luật Lao động số 45/2019/QH14"]
        self.assertEqual(labor_code.doc_type, "bl")
        self.assertEqual(labor_code.doc_number, "45/2019/QH14")

        decree_123 = by_matched["Nghị định số 123/2020/NĐ-CP"]
        self.assertEqual(decree_123.doc_type, "nd")
        self.assertEqual(decree_123.doc_number, "123/2020/NĐ-CP")
        self.assertEqual(decree_123.lines, (3, 4))
        self.assertEqual(
            [(o.matched_text, o.line) for o in decree_123.occurrences],
            [
                ("Nghị định số 123/2020/NĐ-CP", 3),
                ("Nghị định 123/2020/ND-CP", 4),
                ("123/2020/NĐ-CP", 4),
            ],
        )

        self.assertEqual(by_matched["Thông tư 78/2021/TT-BTC"].doc_type, "tt")
        self.assertEqual(
            by_matched["Thông tư liên tịch số 01/2016/TTLT-TANDTC-VKSNDTC-BTP"].doc_type,
            "ttlt",
        )
        self.assertEqual(by_matched["Quyết định số 15/2020/QĐ-TTg"].doc_type, "qd")
        self.assertEqual(by_matched["Quyết định 1389/QĐ-TCT"].doc_type, "qd")
        self.assertEqual(by_matched["Nghị quyết 43/2022/QH15"].doc_type, "nq")
        self.assertEqual(by_matched["Nghị quyết số 02/2024/NQ-CP"].doc_type, "nq")
        self.assertEqual(by_matched["Công văn số 1234/TCT-CS"].doc_type, "cv")
        self.assertEqual(by_matched["Luật Thương mại số 36/2005/QH11"].doc_type, "luat")

        uri_art = by_matched["vn/nd/2020/123-nd-cp/art-10/cl-2"]
        self.assertEqual(uri_art.kind, "canonical_uri")
        self.assertEqual(uri_art.canonical_uri, "vn/nd/2020/123-nd-cp/art-10/cl-2")
        self.assertEqual(uri_art.lines, (9, 10))

        uri_frag = by_matched["vn/luat/2019/38-2019-qh14#dieu_15"]
        self.assertEqual(uri_frag.kind, "canonical_uri")
        self.assertEqual(uri_frag.canonical_uri, "vn/luat/2019/38-2019-qh14/art-15")
        self.assertEqual(uri_frag.fragment, "dieu_15")
        self.assertEqual(uri_frag.article, "Điều 15")

        multi_frag = extract_citations_from_text(
            "Xem vn/nd/2020/123-nd-cp#dieu_10_khoan_2 và vn/nd/2020/123-nd-cp/art-10#khoan_2."
        )
        self.assertEqual(len(multi_frag), 1)
        self.assertEqual(multi_frag[0].canonical_uri, "vn/nd/2020/123-nd-cp/art-10/cl-2")
        self.assertEqual(len(multi_frag[0].occurrences), 2)

        import time

        dense_input = "\n".join(
            f"Dòng {i + 1}: vn/nd/2020/123-nd-cp và Nghị định số 123/2020/NĐ-CP."
            for i in range(5000)
        )
        t0 = time.perf_counter()
        dense_res = extract_citations_from_text(dense_input)
        elapsed = time.perf_counter() - t0
        self.assertEqual(len(dense_res), 2)
        self.assertEqual(len(dense_res[0].occurrences), 5000)
        self.assertEqual(len(dense_res[1].occurrences), 5000)
        self.assertLess(elapsed, 2.0)

    def test_offline_extract_only_and_stdin_with_no_network_calls(self) -> None:
        code_help, out_help, _ = _run_captured(["audit-citations", "--help"])
        self.assertEqual(code_help, 0)
        self.assertIn("--offline", out_help)
        self.assertIn("--extract-only", out_help)
        self.assertIn("--fail-on-invalid", out_help)

        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "contract.md"
            doc_path.write_text(
                "\n".join(
                    [
                        "Theo Nghị định số 123/2020/NĐ-CP và Thông tư 78/2021/TT-BTC.",
                        "Lặp lại Nghị định 123/2020/NĐ-CP.",
                        "URI: vn/luat/2019/38-2019-qh14#dieu_10",
                    ]
                ),
                encoding="utf-8",
            )

            code1, out1, err1 = _run_captured(
                ["audit-citations", str(doc_path), "--offline"]
            )
            self.assertEqual(code1, 0, err1)
            self.assertEqual(err1, "")
            self.assertIn("Citation Audit (offline)", out1)
            self.assertIn("[EXTRACTED] Nghị định số 123/2020/NĐ-CP | lines: 1, 2", out1)
            self.assertIn("3 unique citation(s) extracted across 4 occurrence(s)", out1)

            # --extract-only via stdin '-' with --json
            code2, out2, err2 = _run_captured(
                ["audit-citations", "-", "--extract-only", "--json"],
                stdin=io.StringIO("Căn cứ Luật số 59/2020/QH14.\n"),
            )
            self.assertEqual(code2, 0, err2)
            payload = json.loads(out2)
            self.assertEqual(payload["mode"], "offline")
            self.assertEqual(payload["source"], "<stdin>")
            self.assertEqual(payload["unique_citations"], 1)
            self.assertEqual(payload["citations"][0]["status"], "EXTRACTED")
            self.assertEqual(payload["citations"][0]["doc_number"], "59/2020/QH14")

            # Empty file succeeds cleanly
            empty_path = Path(tmp) / "empty.txt"
            empty_path.write_text("Không có trích dẫn nào.\n", encoding="utf-8")
            code3, out3, _ = _run_captured(
                ["audit-citations", str(empty_path), "--offline"]
            )
            self.assertEqual(code3, 0)
            self.assertIn("No Vietnamese legal citations found.", out3)

    def test_live_verification_fail_on_invalid_and_secret_redaction(self) -> None:
        api_key = "dos_sk_" + "audit_live_secret_01"
        server, state, base_url = _start_audit_mock_server(api_key)
        try:
            with tempfile.TemporaryDirectory() as tmp:
                # 1. Valid + non-replaced AMENDED passes --fail-on-invalid (exit 0)
                valid_path = Path(tmp) / "valid.md"
                valid_path.write_text(
                    "\n".join(
                        [
                            "Áp dụng vn/nd/2020/123-nd-cp/art-10.",
                            "Kê khai theo Luật Quản lý thuế số 38/2019/QH14.",
                        ]
                    ),
                    encoding="utf-8",
                )

                code_ok, out_ok, err_ok = _run_captured(
                    [
                        "audit-citations",
                        str(valid_path),
                        "--as-of",
                        "2026-12-16",
                        "--base-url",
                        base_url,
                        "--fail-on-invalid",
                    ],
                    env={"DOS_API_KEY": api_key},
                )
                self.assertEqual(code_ok, 0, err_ok)
                self.assertIn("[VALID] vn/nd/2020/123-nd-cp/art-10", out_ok)
                self.assertIn("[AMENDED] Luật Quản lý thuế số 38/2019/QH14", out_ok)
                self.assertIn("1 valid, 1 amended, 0 expired, 0 unresolved", out_ok)
                self.assertNotIn(api_key, out_ok + err_ok)
                self.assertEqual(
                    [c["doc_uri_or_node_uri"] for c in state.effectiveness_calls],
                    ["vn/nd/2020/123-nd-cp/art-10"],
                )
                self.assertEqual(
                    [c["cited_doc_number"] for c in state.verify_calls],
                    ["38/2019/QH14"],
                )

                # 2. Mixed doc with EXPIRED, amended-replaced, NOT_YET_EFFECTIVE, and UNRESOLVED
                mixed_path = Path(tmp) / "mixed.md"
                mixed_path.write_text(
                    "\n".join(
                        [
                            "1. vn/nd/2020/123-nd-cp/art-10",
                            "2. Thông tư số 39/2014/TT-BTC",
                            "3. Nghị định số 119/2018/NĐ-CP",
                            "4. vn/luat/2027/01-2027-qh16",
                            "5. Quyết định số 999/2099/QĐ-BTC",
                        ]
                    ),
                    encoding="utf-8",
                )

                code_fail, out_fail, err_fail = _run_captured(
                    [
                        "audit-citations",
                        str(mixed_path),
                        "--as-of",
                        "2026-12-16",
                        "--base-url",
                        base_url,
                        "--api-key",
                        api_key,
                        "--json",
                        "--fail-on-invalid",
                    ]
                )
                self.assertEqual(code_fail, 1)
                self.assertEqual(err_fail, "")
                self.assertNotIn(api_key, out_fail)
                self.assertIn("[REDACTED]", out_fail)

                report = json.loads(out_fail)
                self.assertFalse(report["ok"])
                self.assertEqual(report["mode"], "live")
                self.assertEqual(report["as_of_date"], "2026-12-16")
                self.assertEqual(
                    report["summary"],
                    {
                        "valid": 1,
                        "amended": 1,
                        "expired": 1,
                        "not_yet_effective": 1,
                        "unresolved": 1,
                        "invalid": 4,
                    },
                )
                # Verify individual statuses: VALID, EXPIRED, AMENDED(replaced), NOT_YET_EFFECTIVE, UNRESOLVED
                statuses = [c["status"] for c in report["citations"]]
                self.assertEqual(
                    statuses,
                    ["VALID", "EXPIRED", "AMENDED", "NOT_YET_EFFECTIVE", "UNRESOLVED"],
                )
                self.assertTrue(report["citations"][1]["repealed"])
                self.assertTrue(report["citations"][2]["replaced"])
                self.assertTrue(report["citations"][2]["invalid"])
        finally:
            server.shutdown()
            server.server_close()

    def test_amended_summary_count_and_404_and_bitemporal_future_edge(self) -> None:
        api_key = "dos_sk_" + "audit_bitemporal_01"
        server, _, base_url = _start_audit_mock_server(api_key)
        try:
            with tempfile.TemporaryDirectory() as tmp:
                mixed_path = Path(tmp) / "mixed2.md"
                mixed_path.write_text(
                    "\n".join(
                        [
                            "1. vn/nd/2020/123-nd-cp/art-10",
                            "2. Thông tư số 39/2014/TT-BTC",
                            "3. Nghị định số 119/2018/NĐ-CP",
                            "4. Quyết định số 999/2099/QĐ-BTC",
                        ]
                    ),
                    encoding="utf-8",
                )
                code_fail, out_fail, _ = _run_captured(
                    [
                        "audit-citations",
                        str(mixed_path),
                        "--as-of",
                        "2026-12-16",
                        "--base-url",
                        base_url,
                        "--json",
                        "--fail-on-invalid",
                    ],
                    env={"DOS_API_KEY": api_key},
                )
                self.assertEqual(code_fail, 1)
                report = json.loads(out_fail)
                self.assertEqual(
                    report["summary"],
                    {
                        "valid": 1,
                        "amended": 1,
                        "expired": 1,
                        "not_yet_effective": 0,
                        "unresolved": 1,
                        "invalid": 3,
                    },
                )

                # 401 auth failure redacts secret in both plain and --json stderr
                bad_secret = "dos_sk_" + "wrong_audit_99"
                code_401, out_401, err_401 = _run_captured(
                    [
                        "audit-citations",
                        str(mixed_path),
                        "--base-url",
                        base_url,
                        "--api-key",
                        bad_secret,
                    ]
                )
                self.assertEqual(code_401, 1)
                self.assertEqual(out_401, "")
                self.assertIn("HTTP 401", err_401)
                self.assertNotIn(bad_secret, err_401)
                self.assertNotIn(api_key, err_401)

                # 404 from /effectiveness -> UNRESOLVED per citation
                def transport_404(
                    method: str,
                    url: str,
                    headers: Any,
                    body: bytes | None,
                    timeout: float,
                ) -> HttpResponse:
                    return HttpResponse(
                        status=404,
                        headers={"content-type": "application/json"},
                        body=json.dumps(
                            {"error": {"code": "NOT_FOUND", "message": "Missing URI"}}
                        ).encode("utf-8"),
                    )

                client_404 = DosLawClient(api_key, transport=transport_404)
                res_404 = audit_citations_text(
                    "Xem vn/nd/2020/999-nd-cp.",
                    as_of_date="2026-12-16",
                    client=client_404,
                )
                self.assertEqual(res_404.citations[0].status, "UNRESOLVED")
                self.assertEqual(res_404.summary.invalid, 1)

                # Future replacement edge (effective_from > as_of_date) must NOT mark invalid
                def transport_future_replace(
                    method: str,
                    url: str,
                    headers: Any,
                    body: bytes | None,
                    timeout: float,
                ) -> HttpResponse:
                    return HttpResponse(
                        status=200,
                        headers={"content-type": "application/json"},
                        body=json.dumps(
                            {
                                "uri": "vn/nd/2020/123-nd-cp",
                                "as_of_date": "2026-01-01",
                                "effectiveness_status": "amended",
                                "valid_range": ["2022-07-01", "2027-01-01"],
                                "modifying_edges": [
                                    {
                                        "edge_id": "01950000-0000-7000-8000-000000000003",
                                        "relation_type": "replaces",
                                        "source_node_uri": "vn/nd/2026/254-nd-cp",
                                        "effective_from": "2027-01-01",
                                    }
                                ],
                                "warnings": ["Upcoming replacement on 2027-01-01"],
                            }
                        ).encode("utf-8"),
                    )

                client_future = DosLawClient(api_key, transport=transport_future_replace)
                res_future = audit_citations_text(
                    "Xem vn/nd/2020/123-nd-cp.",
                    as_of_date="2026-01-01",
                    client=client_future,
                )
                self.assertEqual(res_future.citations[0].status, "AMENDED")
                self.assertFalse(res_future.citations[0].invalid)
                self.assertFalse(res_future.citations[0].replaced)

                # Outgoing `repeals` in related_modifications (this law repealed an older one)
                # must NOT mark an effective law invalid, and `#dieu_10` must check `/art-10`.
                eff_checked_uris: list[str] = []

                def transport_direction(
                    method: str,
                    url: str,
                    headers: Any,
                    body: bytes | None,
                    timeout: float,
                ) -> HttpResponse:
                    payload = json.loads((body or b"{}").decode("utf-8"))
                    if url.endswith("/citations/verify"):
                        return HttpResponse(
                            status=200,
                            headers={"content-type": "application/json"},
                            body=json.dumps(
                                {
                                    "verdict": "supported",
                                    "citation_exists": True,
                                    "effective_on_date": True,
                                    "evidence_pack": {
                                        "query_as_of_date": "2026-12-16",
                                        "answer_mode": "knowledge",
                                        "confidence": "high",
                                        "evidence": [
                                            {
                                                "node_uri": "vn/nd/2020/123-nd-cp",
                                                "version_id": "01950000-0000-7000-8000-000000000123",
                                                "doc_number": "123/2020/ND-CP",
                                                "quality_tier": "gold",
                                                "effectiveness_at_date": "effective",
                                                "valid_range": ["2022-07-01", None],
                                                "excerpt": "Nghị định 123/2020/NĐ-CP",
                                                "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                                                "related_modifications": [
                                                    {
                                                        "relation_type": "repeals",
                                                        "target_doc": "51/2010/NĐ-CP",
                                                        "target_uri": "vn/nd/2010/51-nd-cp",
                                                        "effective_from": "2022-07-01",
                                                    }
                                                ],
                                            }
                                        ],
                                        "wiki_context": [],
                                        "warnings": [],
                                    },
                                }
                            ).encode("utf-8"),
                        )
                    eff_checked_uris.append(payload["doc_uri_or_node_uri"])
                    return HttpResponse(
                        status=200,
                        headers={"content-type": "application/json"},
                        body=json.dumps(
                            {
                                "uri": payload["doc_uri_or_node_uri"],
                                "as_of_date": "2026-12-16",
                                "effectiveness_status": "expired",
                                "valid_range": ["2022-07-01", "2025-06-01"],
                                "modifying_edges": [
                                    {
                                        "edge_id": "01950000-0000-7000-8000-000000000070",
                                        "relation_type": "repeals",
                                        "source_node_uri": "vn/nd/2025/70-nd-cp",
                                        "effective_from": "2025-06-01",
                                    }
                                ],
                                "warnings": [],
                            }
                        ).encode("utf-8"),
                    )

                client_dir = DosLawClient(api_key, transport=transport_direction)
                res_dir = audit_citations_text(
                    "Tuân thủ Nghị định số 123/2020/NĐ-CP và vn/nd/2020/123-nd-cp#dieu_10.",
                    as_of_date="2026-12-16",
                    client=client_dir,
                )
                self.assertEqual(res_dir.citations[0].status, "VALID")
                self.assertFalse(res_dir.citations[0].invalid)
                self.assertEqual(eff_checked_uris, ["vn/nd/2020/123-nd-cp/art-10"])
                self.assertEqual(res_dir.citations[1].status, "EXPIRED")
                self.assertTrue(res_dir.citations[1].invalid)
        finally:
            server.shutdown()
            server.server_close()

    def test_validation_url_guard_file_bounds_and_subprocess_e2e(self) -> None:
        api_key = "dos_sk_" + "audit_guard_secret_01"
        with tempfile.TemporaryDirectory() as tmp:
            sample_path = Path(tmp) / "sample.txt"
            sample_path.write_text("Nghị định số 123/2020/NĐ-CP\n", encoding="utf-8")

            big_path = Path(tmp) / "huge.txt"
            big_path.write_bytes(b"a" * (MAX_AUDIT_FILE_BYTES + 1))

            bad_utf8_path = Path(tmp) / "binary.bin"
            bad_utf8_path.write_bytes(b"\xff\xfe\x00\x80")

            invalid_cases: list[tuple[list[str], dict[str, str], io.BytesIO | None, str]] = [
                (["audit-citations"], {"DOS_API_KEY": api_key}, None, "requires a <file>"),
                (
                    ["audit-citations", str(sample_path), "--as-of", "2026-02-29", "--offline"],
                    {},
                    None,
                    "valid YYYY-MM-DD",
                ),
                (
                    ["audit-citations", str(sample_path), "--base-url", "http://example.com/v1/law"],
                    {"DOS_API_KEY": api_key},
                    None,
                    "https:// or local loopback",
                ),
                (
                    ["audit-citations", str(sample_path), "--base-url", "ftp://api.dos.ai/v1/law"],
                    {"DOS_API_KEY": api_key},
                    None,
                    "https:// or local loopback",
                ),
                (
                    ["audit-citations", str(sample_path), "--api-key", ""],
                    {},
                    None,
                    "must not be blank",
                ),
                (
                    ["audit-citations", str(sample_path), "--api-key-env", ""],
                    {},
                    None,
                    "non-empty environment variable",
                ),
                (
                    ["audit-citations", str(sample_path)],
                    {},
                    None,
                    "API key is required",
                ),
                (
                    ["audit-citations", str(Path(tmp) / "missing.md"), "--offline"],
                    {},
                    None,
                    "unable to access file",
                ),
                (
                    ["audit-citations", tmp, "--offline"],
                    {},
                    None,
                    "is a directory",
                ),
                (
                    ["audit-citations", str(big_path), "--offline"],
                    {},
                    None,
                    "exceeds maximum allowed size of 2 MiB",
                ),
                (
                    ["audit-citations", str(bad_utf8_path), "--offline"],
                    {},
                    None,
                    "not valid UTF-8",
                ),
                (
                    ["audit-citations", "-", "--offline"],
                    {},
                    io.BytesIO(b"a" * (MAX_AUDIT_FILE_BYTES + 10)),
                    "stdin exceeds maximum allowed size of 2 MiB",
                ),
            ]

            for argv, env, stdin_stream, expected_msg in invalid_cases:
                code, _, err = _run_captured(argv, env=env, stdin=stdin_stream)
                self.assertEqual(code, 1, f"Expected exit 1 for {argv}, got stderr={err}")
                self.assertIn(expected_msg, err)
                self.assertNotIn(api_key, err)

        # Subprocess E2E via python -m dos_law audit-citations - --offline --json
        sdk_root = Path(__file__).resolve().parents[1]
        proc = subprocess.run(
            [sys.executable, "-m", "dos_law", "audit-citations", "-", "--offline", "--json"],
            input="Căn cứ Nghị định số 123/2020/NĐ-CP và vn/nd/2020/123-nd-cp.\n",
            cwd=str(sdk_root),
            env={**os.environ, "PYTHONPATH": str(sdk_root / "src")},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        out_payload = json.loads(proc.stdout)
        self.assertEqual(out_payload["source"], "<stdin>")
        self.assertEqual(out_payload["unique_citations"], 2)


if __name__ == "__main__":
    unittest.main()
