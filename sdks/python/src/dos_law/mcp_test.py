from __future__ import annotations

import json
import math
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable, Literal, Mapping, TypedDict

from .agent_tools import get_law_tool_definitions
from .client import HttpResponse, HttpTransport
from .mcp import DEFAULT_MCP_URL, MCP_PROTOCOL_VERSION, DosLawMcpClient
from .mcp_proxy import (
    _LOOPBACK_HOSTS,
    _SafeRedirectHandler,
    create_redactor,
    is_allowed_endpoint_url,
    redact_obj,
)

DEFAULT_MCP_TEST_TIMEOUT_MS = 15_000.0
DEFAULT_MCP_TEST_ENDPOINT = DEFAULT_MCP_URL
_MOCK_SERVER_VERSION = "0.36.0"
_MOCK_INTERNAL_TOKEN = "mock-offline-token"

_ALL_LAW_TOOL_DEFINITIONS = get_law_tool_definitions()

EXPECTED_MCP_TOOL_NAMES: tuple[str, ...] = tuple(
    defn["name"] for defn in _ALL_LAW_TOOL_DEFINITIONS
)

DEFAULT_SMOKE_TOOL_CALL: tuple[str, dict[str, Any]] = (
    "search_laws",
    {"query": "hóa đơn điện tử", "limit": 1},
)

# Safe read-only smoke subset executed by `--all` (never invokes mutating `subscribe_changes`).
SAFE_SMOKE_TOOL_CALLS: tuple[tuple[str, dict[str, Any]], ...] = (
    ("search_laws", {"query": "hóa đơn điện tử", "limit": 1}),
    (
        "verify_citation",
        {
            "claim_text": "Hóa đơn điện tử phải có mã của cơ quan thuế theo Nghị định 123/2020/ND-CP.",
            "cited_doc_number": "123/2020/ND-CP",
            "cited_article": "Điều 10",
        },
    ),
    (
        "check_effectiveness",
        {
            "doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp/art-10",
            "as_of_date": "2026-01-01",
        },
    ),
    (
        "assess_regulatory_impact",
        {
            "node_uri": "vn/nd/2020/123-nd-cp/art-10",
            "date_a": "2025-01-01",
            "date_b": "2026-07-01",
        },
    ),
    (
        "search_precedents",
        {
            "domain": "dan-su",
            "status": "active",
            "limit": 5,
        },
    ),
    (
        "search_templates",
        {
            "q": "hợp đồng",
            "status": "valid",
            "limit": 5,
        },
    ),
)


class _McpTestStepResultRequired(TypedDict):
    name: str
    ok: bool
    duration_ms: float
    detail: str


class McpTestStepResult(_McpTestStepResultRequired, total=False):
    error: str


class McpTestReport(TypedDict):
    ok: bool
    mode: Literal["mock", "live"]
    endpoint: str
    protocol_version: str | None
    tool_count: int
    expected_tool_count: int
    missing_tools: list[str]
    steps: list[McpTestStepResult]
    total_duration_ms: float


def _round_ms(elapsed_seconds: float) -> float:
    return round(max(0.0, elapsed_seconds) * 1000.0, 2)


def _safe_mcp_transport(
    method: str,
    url: str,
    headers: Mapping[str, str],
    body: bytes | None,
    timeout: float,
) -> HttpResponse:
    """Transport that enforces safe redirects, bypasses proxies on loopback, and closes HTTPError cleanly."""
    req = urllib.request.Request(url, data=body, headers=dict(headers), method=method)
    parsed_host = (urllib.parse.urlparse(url).hostname or "").lower()
    handlers: list[Any] = [_SafeRedirectHandler()]
    if parsed_host in _LOOPBACK_HOSTS:
        handlers.insert(0, urllib.request.ProxyHandler({}))
    opener = urllib.request.build_opener(*handlers)
    try:
        with opener.open(req, timeout=timeout) as resp:
            return HttpResponse(
                status=resp.status,
                headers={k.lower(): v for k, v in resp.headers.items()},
                body=resp.read(),
            )
    except urllib.error.HTTPError as exc:
        try:
            resp_body = exc.read()
            resp_headers = {k.lower(): v for k, v in exc.headers.items()}
            status = exc.code
        finally:
            exc.close()
        return HttpResponse(status=status, headers=resp_headers, body=resp_body)


def _build_mock_tool_fixture(name: str, arguments: Mapping[str, Any]) -> dict[str, Any]:
    """Return realistic offline fixtures for all 16 canonical DOS Legal Core MCP tools."""
    if name == "search_laws":
        query = str(arguments.get("query") or "hóa đơn điện tử")
        return {
            "query": query,
            "query_as_of_date": str(arguments.get("as_of_date") or "2026-01-01"),
            "answer_mode": "evidence_only",
            "confidence": "high",
            "evidence": [
                {
                    "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                    "doc_number": "123/2020/ND-CP",
                    "title": "Nghị định quy định về hóa đơn, chứng từ",
                    "quality_tier": "gold",
                    "effectiveness_at_date": "effective",
                    "excerpt": "Quy định về nội dung của hóa đơn điện tử khởi tạo từ máy tính tiền.",
                }
            ],
        }
    if name == "verify_citation":
        return {
            "verdict": "supported",
            "confidence": "high",
            "cited_doc_number": str(arguments.get("cited_doc_number") or "123/2020/ND-CP"),
            "cited_article": str(arguments.get("cited_article") or "Điều 10"),
            "node_uri": "vn/nd/2020/123-nd-cp/art-10",
            "effectiveness_at_date": "effective",
        }
    if name == "check_effectiveness":
        return {
            "target_uri": str(
                arguments.get("doc_uri_or_node_uri") or "vn/nd/2020/123-nd-cp/art-10"
            ),
            "as_of_date": str(arguments.get("as_of_date") or "2026-01-01"),
            "status": "effective",
            "valid_from": "2022-07-01",
            "valid_to": None,
        }
    if name == "assess_regulatory_impact":
        return {
            "target_uri": str(
                arguments.get("node_uri")
                or arguments.get("doc_uri")
                or "vn/nd/2020/123-nd-cp/art-10"
            ),
            "date_a": str(arguments.get("date_a") or "2025-01-01"),
            "date_b": str(arguments.get("date_b") or "2026-07-01"),
            "impact_level": "medium",
            "human_review_required": True,
            "modified_obligations": [],
        }
    if name == "search_precedents":
        domain = str(arguments.get("domain") or "dan-su")
        status = str(arguments.get("status") or "active")
        return {
            "items": [
                {
                    "id": "01960000-0000-7000-8000-000000000001",
                    "slug": "an-le-so-01-2016-al",
                    "precedent_number": "Án lệ số 01/2016/AL",
                    "title": "Về vụ án Giết người",
                    "decision_number": "220/QĐ-CA",
                    "promulgated_date": "2016-04-06",
                    "effective_date": "2016-06-01",
                    "status": status,
                    "domain_slug": domain,
                    "legal_issue": "Mock fixture: Supreme Court precedent legal issue.",
                    "situation_summary": "Mock fixture: situation summary.",
                    "legal_solution": "Mock fixture: legal solution.",
                    "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
                    "updated_at": "2026-01-01T00:00:00Z",
                    "legal_basis_count": 1,
                    "linked_legal_basis_count": 1,
                }
            ],
            "total": 1,
            "page": int(arguments.get("page") or 1),
            "limit": int(arguments.get("limit") or 20),
            "facets": {
                "domains": [{"domain_slug": domain, "count": 1}],
                "statuses": [{"status": status, "count": 1}],
                "years": [{"year": 2016, "count": 1}],
            },
        }
    if name == "get_precedent":
        slug = str(arguments.get("slug") or "an-le-so-01-2016-al")
        return {
            "id": "01960000-0000-7000-8000-000000000001",
            "slug": slug,
            "precedent_number": "Án lệ số 01/2016/AL",
            "title": "Về vụ án Giết người",
            "decision_number": "220/QĐ-CA",
            "promulgated_date": "2016-04-06",
            "effective_date": "2016-06-01",
            "status": "active",
            "domain_slug": "hinh-su",
            "legal_issue": "Mock fixture: Supreme Court precedent legal issue.",
            "situation_summary": "Mock fixture: situation summary.",
            "legal_solution": "Mock fixture: legal solution.",
            "source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001",
            "updated_at": "2026-01-01T00:00:00Z",
            "legal_basis_count": 1,
            "linked_legal_basis_count": 1,
            "full_text": "Mock fixture: full text of Supreme Court precedent.",
            "legal_bases": [
                {
                    "id": "01960000-0000-7000-8000-000000000010",
                    "citation_text": "Điều 93 Bộ luật Hình sự năm 1999",
                    "doc_uri": "vn/bl/2015/100-2015-qh13",
                    "node_uri": "vn/bl/2015/100-2015-qh13/art-123",
                    "linked_doc_title": "Bộ luật Hình sự",
                    "ordinal": 0,
                }
            ],
        }
    if name == "search_templates":
        return {
            "items": [
                {
                    "id": "proc:1.000123-mau-01",
                    "title": "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
                    "form_code": "Mẫu số 01",
                    "source_type": "procedure_attachment",
                    "domain": "Doanh nghiệp",
                    "issuing_body": "Bộ Kế hoạch và Đầu tư",
                    "legal_basis_doc_uri": "vn/nd/2021/01-2021-nd-cp",
                    "legal_basis_doc_number": "01/2021/NĐ-CP",
                    "effectiveness_status": "valid",
                    "download_url": "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
                    "file_type": "docx",
                    "reader_node_uri": "vn/nd/2021/01-2021-nd-cp/app-1",
                    "procedure_code": "1.000123",
                    "procedure_slug": "dang-ky-doanh-nghiep",
                    "procedure_name": "Đăng ký thành lập doanh nghiệp",
                    "updated_at": "2026-01-01T00:00:00Z",
                }
            ],
            "pagination": {
                "page": int(arguments.get("page") or 1),
                "limit": int(arguments.get("limit") or 20),
                "total_items": 1,
                "total_pages": 1,
            },
            "as_of_date": str(arguments.get("as_of_date") or "2026-01-01"),
            "filters": {
                "q": arguments.get("q"),
                "domain": arguments.get("domain"),
                "source_type": str(arguments.get("source_type") or "all"),
                "status": str(arguments.get("status") or "all"),
            },
            "counts_by_source": {"all": 1, "procedure": 1, "appendix": 0},
            "available_domains": ["Doanh nghiệp"],
        }
    if name == "get_template":
        return {
            "id": str(arguments.get("id") or "proc:1.000123-mau-01"),
            "title": "Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp",
            "form_code": "Mẫu số 01",
            "source_type": "procedure_attachment",
            "domain": "Doanh nghiệp",
            "issuing_body": "Bộ Kế hoạch và Đầu tư",
            "legal_basis_doc_uri": "vn/nd/2021/01-2021-nd-cp",
            "legal_basis_doc_number": "01/2021/NĐ-CP",
            "effectiveness_status": "valid",
            "download_url": "https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx",
            "file_type": "docx",
            "reader_node_uri": "vn/nd/2021/01-2021-nd-cp/app-1",
            "procedure_code": "1.000123",
            "procedure_slug": "dang-ky-doanh-nghiep",
            "procedure_name": "Đăng ký thành lập doanh nghiệp",
            "updated_at": "2026-01-01T00:00:00Z",
            "as_of_date": str(arguments.get("as_of_date") or "2026-01-01"),
            "file_name": "mau-01.docx",
            "component_name": "Hồ sơ đăng ký doanh nghiệp",
            "preview_text": "Mock fixture: preview text of official legal template.",
            "legal_bases": [
                {
                    "doc_uri": "vn/nd/2021/01-2021-nd-cp",
                    "doc_number": "01/2021/NĐ-CP",
                    "doc_title": "Nghị định về đăng ký doanh nghiệp",
                    "effectiveness_status": "valid",
                }
            ],
            "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123",
        }
    if name == "get_article":
        return {
            "node_uri": str(arguments.get("node_uri") or "vn/nd/2020/123-nd-cp/art-10"),
            "doc_number": "123/2020/ND-CP",
            "heading": "Điều 10. Nội dung của hóa đơn",
            "effectiveness_at_date": "effective",
            "text": "Hóa đơn phải có đầy đủ các nội dung theo quy định của Nghị định 123/2020/ND-CP.",
        }
    if name == "get_law_as_of":
        return {
            "doc_uri": str(arguments.get("doc_uri") or "vn/nd/2020/123-nd-cp"),
            "as_of_date": str(arguments.get("as_of_date") or "2026-01-01"),
            "status": "effective",
            "article_count": 61,
        }
    if name == "compare_versions":
        return {
            "node_uri": str(arguments.get("node_uri") or "vn/nd/2020/123-nd-cp/art-10"),
            "date_a": str(arguments.get("date_a") or "2025-01-01"),
            "date_b": str(arguments.get("date_b") or "2026-07-01"),
            "changed": True,
            "hunks": [],
        }
    if name == "get_related_laws":
        return {
            "doc_uri": str(arguments.get("doc_uri") or "vn/nd/2020/123-nd-cp"),
            "relations": [
                {
                    "relation_type": "implements",
                    "target_doc_uri": "vn/luat/2019/38-2019-qh14",
                }
            ],
        }
    if name == "get_recent_changes":
        return {
            "since_date": str(arguments.get("since_date") or "2026-01-01"),
            "changes": [
                {
                    "doc_uri": "vn/nd/2025/70-nd-cp",
                    "impact_level": "high",
                    "summary": "Sửa đổi, bổ sung một số điều của Nghị định 123/2020/ND-CP.",
                }
            ],
        }
    if name == "get_wiki_topic":
        return {
            "slug": str(arguments.get("slug_or_query") or "hoa-don-dien-tu"),
            "title": "Hóa đơn điện tử tại Việt Nam",
            "stale": False,
        }
    if name == "check_obligations":
        return {
            "period_ym": str(arguments.get("period_ym") or "2026-01"),
            "obligations": [],
        }
    if name == "subscribe_changes":
        return {
            "subscription_id": "sub_mock_001",
            "status": "active",
            "mock": True,
        }
    if name == "check_business_risk":
        return {
            "tax_code": str(arguments.get("tax_code") or "0101234567"),
            "overall_status": "normal",
            "signals": [],
        }
    if name == "check_invoice_vendor_risk":
        return {
            "tax_code": str(arguments.get("tax_code") or "0101234567"),
            "invoice_date": str(arguments.get("invoice_date") or "2026-03-15"),
            "temporal_verdict": "clear",
            "signals": [],
        }
    if name == "search_hs_codes":
        return {
            "items": [
                {
                    "code": "09012110",
                    "code_formatted": "0901.21.10",
                    "level": 8,
                    "chapter": "09",
                    "description_vi": "Cà phê đã rang, chưa khử chất cafein, chưa xay",
                    "mfn_rate_pct": 15,
                    "best_fta_regime": "EVFTA",
                    "best_fta_rate_pct": 0,
                }
            ],
            "total": 1,
            "as_of": str(arguments.get("as_of") or "2026-12-21"),
        }
    if name == "get_hs_tariff":
        return {
            "code": str(arguments.get("hs_code") or "09012110"),
            "code_formatted": "0901.21.10",
            "level": 8,
            "chapter": "09",
            "description_vi": "Cà phê đã rang, chưa khử chất cafein, chưa xay",
            "rates": [],
            "as_of": str(arguments.get("as_of") or "2026-12-21"),
        }
    if name == "search_procedures":
        return {
            "items": [
                {
                    "id": "01960000-0000-7000-8000-000000000101",
                    "dvcqg_id": "2002043",
                    "procedure_code": "2.002043.H26",
                    "slug": "dang-ky-thanh-lap-doanh-nghiep",
                    "name": "Đăng ký thành lập doanh nghiệp",
                    "formality_type": "TTHC",
                    "state": "active",
                    "decision_number": "1234/QĐ-BTC",
                    "decision_date": "2025-06-01",
                    "publication_date": "2025-06-15",
                    "promulgating_agency_code": "G12",
                    "promulgating_agency_name": "Bộ Tài chính",
                    "executing_agencies": "Sở Tài chính",
                    "is_ministry": True,
                    "is_province": True,
                    "is_ward": False,
                    "is_other_agency": False,
                    "is_full_process": True,
                    "is_non_territorial": False,
                    "is_offline_only": False,
                    "categories": ["Đăng ký doanh nghiệp"],
                    "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043.H26",
                    "source_updated_at": "2026-01-10T00:00:00Z",
                    "legal_basis_count": 1,
                    "linked_legal_basis_count": 1,
                    "has_drift_alert": False,
                }
            ],
            "pagination": {
                "page": int(arguments.get("page") or 1),
                "page_size": int(arguments.get("page_size") or 20),
                "total_items": 1,
                "total_pages": 1,
            },
            "filters": {
                "q": arguments.get("q"),
                "level": arguments.get("level"),
                "agency_code": arguments.get("agency_code"),
                "category": arguments.get("category"),
                "full_process": arguments.get("full_process"),
            },
        }
    if name == "get_procedure":
        code_or_slug = str(arguments.get("code_or_slug") or "2.002043.H26")
        return {
            "id": "01960000-0000-7000-8000-000000000101",
            "dvcqg_id": "2002043",
            "procedure_code": code_or_slug,
            "slug": "dang-ky-thanh-lap-doanh-nghiep",
            "name": "Đăng ký thành lập doanh nghiệp",
            "formality_type": "TTHC",
            "state": "active",
            "decision_number": "1234/QĐ-BTC",
            "decision_date": "2025-06-01",
            "publication_date": "2025-06-15",
            "promulgating_agency_code": "G12",
            "promulgating_agency_name": "Bộ Tài chính",
            "executing_agencies": "Sở Tài chính",
            "is_ministry": True,
            "is_province": True,
            "is_ward": False,
            "is_other_agency": False,
            "is_full_process": True,
            "is_non_territorial": False,
            "is_offline_only": False,
            "categories": ["Đăng ký doanh nghiệp"],
            "source_url": f"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc={code_or_slug}",
            "source_updated_at": "2026-01-10T00:00:00Z",
            "legal_basis_count": 1,
            "linked_legal_basis_count": 1,
            "has_drift_alert": False,
            "executing_agencies_details": [{"code": "STC", "name": "Sở Tài chính"}],
            "categories_details": [{"name": "Đăng ký doanh nghiệp"}],
            "subject_types": [{"name": "Doanh nghiệp"}],
            "results": [{"name": "Giấy chứng nhận đăng ký doanh nghiệp"}],
            "execution_methods": [],
            "execution_steps": [],
            "execution_cases": [],
            "requirements_and_conditions": None,
            "legal_bases": [],
            "attachments": [],
            "as_of_date": str(arguments.get("as_of_date") or "2026-12-23"),
            "content_sha256": "a" * 64,
        }
    return {"tool": name, "ok": True}


class _DaemonThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class MockMcpServer:
    """Ephemeral loopback Streamable HTTP MCP 2025-03-26 mock server for offline `--mock` testing."""

    def __init__(self, *, enable_procedures: bool = False) -> None:
        self._server: _DaemonThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None
        self.called_tools: list[tuple[str, dict[str, Any]]] = []
        self._lock = threading.Lock()
        self._enable_procedures = bool(enable_procedures)

    @property
    def endpoint(self) -> str:
        if self._server is None:
            raise RuntimeError("MockMcpServer is not running.")
        port = self._server.server_address[1]
        return f"http://127.0.0.1:{port}/mcp/law"

    def start(self) -> str:
        if self._server is not None:
            return self.endpoint

        parent = self
        active_defs = get_law_tool_definitions(
            include_procedures=self._enable_procedures
        )
        canonical_set = frozenset(defn["name"] for defn in active_defs)
        mcp_tools_payload = [
            {
                "name": defn["name"],
                "description": defn["description"],
                "inputSchema": defn["input_schema"],
            }
            for defn in active_defs
        ]

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                return

            def _send_json(
                self,
                status: int,
                payload: Any,
                extra_headers: Mapping[str, str] | None = None,
            ) -> None:
                raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Mcp-Session-Id", "mock-session-001")
                if extra_headers:
                    for key, value in extra_headers.items():
                        self.send_header(key, value)
                self.end_headers()
                self.wfile.write(raw)

            def do_POST(self) -> None:  # noqa: N802
                length_header = self.headers.get("Content-Length", "0")
                try:
                    length = int(length_header)
                except ValueError:
                    length = 0
                raw_body = self.rfile.read(length) if length > 0 else b""
                try:
                    body = json.loads(raw_body.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    self._send_json(
                        400,
                        {
                            "jsonrpc": "2.0",
                            "id": None,
                            "error": {"code": -32700, "message": "Parse error"},
                        },
                    )
                    return

                if not isinstance(body, dict):
                    self._send_json(
                        400,
                        {
                            "jsonrpc": "2.0",
                            "id": None,
                            "error": {"code": -32600, "message": "Invalid Request"},
                        },
                    )
                    return

                req_id = body.get("id")
                method = body.get("method")
                params = body.get("params") if isinstance(body.get("params"), dict) else {}

                if method == "notifications/initialized" or (
                    isinstance(method, str) and method.startswith("notifications/")
                ):
                    self.send_response(202)
                    self.send_header("Mcp-Session-Id", "mock-session-001")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return

                if method == "initialize":
                    self._send_json(
                        200,
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {
                                "protocolVersion": MCP_PROTOCOL_VERSION,
                                "capabilities": {"tools": {}},
                                "serverInfo": {
                                    "name": "dos-law-mock-mcp",
                                    "version": _MOCK_SERVER_VERSION,
                                },
                            },
                        },
                    )
                    return

                if method == "ping":
                    self._send_json(
                        200, {"jsonrpc": "2.0", "id": req_id, "result": {}}
                    )
                    return

                if method == "tools/list":
                    self._send_json(
                        200,
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {"tools": mcp_tools_payload},
                        },
                    )
                    return

                if method == "tools/call":
                    tool_name = params.get("name")
                    tool_args = (
                        params.get("arguments")
                        if isinstance(params.get("arguments"), dict)
                        else {}
                    )
                    if not isinstance(tool_name, str) or tool_name not in canonical_set:
                        self._send_json(
                            200,
                            {
                                "jsonrpc": "2.0",
                                "id": req_id,
                                "error": {
                                    "code": -32602,
                                    "message": f"Unknown tool: {tool_name}",
                                },
                            },
                        )
                        return

                    with parent._lock:
                        parent.called_tools.append((tool_name, dict(tool_args)))

                    fixture = _build_mock_tool_fixture(tool_name, tool_args)
                    self._send_json(
                        200,
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {
                                "content": [
                                    {
                                        "type": "text",
                                        "text": json.dumps(fixture, ensure_ascii=False),
                                    }
                                ],
                                "structuredContent": fixture,
                                "isError": False,
                            },
                        },
                    )
                    return

                self._send_json(
                    200,
                    {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "error": {
                            "code": -32601,
                            "message": f"Method not found: {method}",
                        },
                    },
                )

        server = _DaemonThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(
            target=server.serve_forever,
            kwargs={"poll_interval": 0.05},
            name="dos-law-mock-mcp",
            daemon=True,
        )
        try:
            thread.start()
        except BaseException:
            server.server_close()
            raise
        self._server = server
        self._thread = thread
        return self.endpoint

    def stop(self) -> None:
        server = self._server
        thread = self._thread
        self._server = None
        self._thread = None
        if server is not None:
            try:
                if thread is not None and thread.is_alive():
                    server.shutdown()
            finally:
                server.server_close()
        if thread is not None and thread.is_alive():
            thread.join(timeout=5.0)

    def __enter__(self) -> MockMcpServer:
        self.start()
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.stop()


def _extract_mcp_tool_error(result: Any) -> str:
    if isinstance(result, dict):
        content = result.get("content")
        if isinstance(content, list):
            texts = [
                str(block.get("text", "")).strip()
                for block in content
                if isinstance(block, dict) and block.get("text")
            ]
            if texts:
                return "; ".join(texts)
    return "MCP tool returned isError=true"


def _summarize_tool_result(result: Any) -> str:
    if isinstance(result, dict):
        content = result.get("content")
        if isinstance(content, list):
            return f"{len(content)} content block(s) returned"
        return f"object returned ({len(result)} key(s))"
    if isinstance(result, list):
        return f"list returned ({len(result)} item(s))"
    return "ok"


def _select_tool_calls(
    *,
    tool: str | None,
    tool_args: Mapping[str, Any] | None,
    run_all: bool,
) -> list[tuple[str, dict[str, Any]]]:
    if tool is not None:
        return [(tool, dict(tool_args or {}))]
    if run_all:
        return [(name, dict(args)) for name, args in SAFE_SMOKE_TOOL_CALLS]
    default_name, default_args = DEFAULT_SMOKE_TOOL_CALL
    return [(default_name, dict(default_args))]


def run_mcp_test(
    *,
    api_key: str | None = None,
    endpoint: str = DEFAULT_MCP_TEST_ENDPOINT,
    tool: str | None = None,
    tool_args: Mapping[str, Any] | None = None,
    run_all: bool = False,
    mock: bool = False,
    enable_procedures: bool = False,
    timeout_ms: float = DEFAULT_MCP_TEST_TIMEOUT_MS,
    transport: HttpTransport | None = None,
    extra_secrets: tuple[str | None, ...] = (),
) -> McpTestReport:
    """Run end-to-end MCP 2025-03-26 verification (`initialize`, `tools/list`, `tools/call`)."""
    if (
        isinstance(timeout_ms, bool)
        or not isinstance(timeout_ms, (int, float))
        or not math.isfinite(timeout_ms)
        or timeout_ms <= 0
    ):
        raise ValueError("timeout_ms must be a positive finite number.")

    if not mock:
        if not is_allowed_endpoint_url(endpoint):
            raise ValueError(
                "Endpoint must use https:// or local loopback http://127.0.0.1 / http://localhost / http://[::1]."
            )
        if not isinstance(api_key, str) or not api_key.strip():
            raise ValueError("Live mcp-test requires a non-empty API key.")

    if tool is not None and (not isinstance(tool, str) or not tool.strip()):
        raise ValueError("tool must be a non-empty string.")
    if tool_args is not None and not isinstance(tool_args, Mapping):
        raise ValueError("tool_args must be a JSON object.")

    redact = create_redactor(api_key, *extra_secrets)
    timeout_s = float(timeout_ms) / 1000.0
    mode: Literal["mock", "live"] = "mock" if mock else "live"

    expected_tool_names: tuple[str, ...] = (
        tuple(
            defn["name"]
            for defn in get_law_tool_definitions(include_procedures=True)
        )
        if enable_procedures
        else EXPECTED_MCP_TOOL_NAMES
    )
    total_start = time.perf_counter()
    steps: list[McpTestStepResult] = []
    protocol_version: str | None = None
    tool_count = 0
    missing_tools: list[str] = list(expected_tool_names)

    mock_server: MockMcpServer | None = None
    target_endpoint = endpoint
    effective_api_key = _MOCK_INTERNAL_TOKEN if mock else str(api_key)
    effective_transport = transport or _safe_mcp_transport

    try:
        if mock:
            mock_server = MockMcpServer(enable_procedures=enable_procedures)
            target_endpoint = mock_server.start()

        client = DosLawMcpClient(
            api_key=effective_api_key,
            endpoint=target_endpoint,
            timeout=timeout_s,
            max_retries=0,
            transport=effective_transport,
        )

        # Step 1: initialize handshake
        t0 = time.perf_counter()
        try:
            init_result = client.initialize()
            elapsed = _round_ms(time.perf_counter() - t0)
            server_desc = ""
            if isinstance(init_result, dict):
                raw_proto = init_result.get("protocolVersion")
                if isinstance(raw_proto, str) and raw_proto.strip():
                    protocol_version = raw_proto.strip()
                server_info = init_result.get("serverInfo")
                if isinstance(server_info, dict):
                    raw_name = server_info.get("name")
                    raw_ver = server_info.get("version")
                    s_name = raw_name.strip() if isinstance(raw_name, str) else ""
                    s_ver = raw_ver.strip() if isinstance(raw_ver, str) else ""
                    if s_name and s_ver:
                        server_desc = f"{s_name}/{s_ver}"
                    elif s_name:
                        server_desc = s_name
            detail_parts = [f"protocolVersion={protocol_version or 'unknown'}"]
            if server_desc:
                detail_parts.append(f"server={server_desc}")
            steps.append(
                {
                    "name": "initialize",
                    "ok": True,
                    "duration_ms": elapsed,
                    "detail": redact(", ".join(detail_parts)),
                }
            )
        except Exception as exc:
            elapsed = _round_ms(time.perf_counter() - t0)
            err_msg = redact(str(exc))
            steps.append(
                {
                    "name": "initialize",
                    "ok": False,
                    "duration_ms": elapsed,
                    "detail": "MCP initialize handshake failed",
                    "error": err_msg,
                }
            )
            return _finalize_report(
                mode=mode,
                endpoint=target_endpoint,
                protocol_version=protocol_version,
                tool_count=tool_count,
                expected_tool_count=len(expected_tool_names),
                missing_tools=missing_tools,
                steps=steps,
                total_start=total_start,
                redact=redact,
            )

        # Step 2: tools/list
        t1 = time.perf_counter()
        try:
            listed = client.list_tools()
            elapsed = _round_ms(time.perf_counter() - t1)
            raw_tools = listed.get("tools") if isinstance(listed, dict) else None
            tools_list = raw_tools if isinstance(raw_tools, list) else []
            discovered_names = [
                item["name"].strip()
                for item in tools_list
                if isinstance(item, dict)
                and isinstance(item.get("name"), str)
                and item["name"].strip()
            ]
            discovered_set = set(discovered_names)
            tool_count = len(discovered_names)
            missing_tools = [
                name for name in expected_tool_names if name not in discovered_set
            ]
            extra_tools = [
                name for name in discovered_names if name not in expected_tool_names
            ]

            expected_count = len(expected_tool_names)
            detail_parts = [f"{tool_count}/{expected_count} canonical tools found"]
            if extra_tools:
                detail_parts.append(f"extra={','.join(extra_tools)}")
            if missing_tools:
                detail_parts.append(f"missing={','.join(missing_tools)}")
                steps.append(
                    {
                        "name": "tools/list",
                        "ok": False,
                        "duration_ms": elapsed,
                        "detail": redact("; ".join(detail_parts)),
                        "error": redact(
                            f"Missing canonical MCP tools: {', '.join(missing_tools)}"
                        ),
                    }
                )
            else:
                steps.append(
                    {
                        "name": "tools/list",
                        "ok": True,
                        "duration_ms": elapsed,
                        "detail": redact("; ".join(detail_parts)),
                    }
                )
        except Exception as exc:
            elapsed = _round_ms(time.perf_counter() - t1)
            err_msg = redact(str(exc))
            steps.append(
                {
                    "name": "tools/list",
                    "ok": False,
                    "duration_ms": elapsed,
                    "detail": "MCP tools/list failed",
                    "error": err_msg,
                }
            )
            return _finalize_report(
                mode=mode,
                endpoint=target_endpoint,
                protocol_version=protocol_version,
                tool_count=tool_count,
                expected_tool_count=len(expected_tool_names),
                missing_tools=missing_tools,
                steps=steps,
                total_start=total_start,
                redact=redact,
            )

        # Step 3: tools/call execution
        planned_calls = _select_tool_calls(
            tool=tool.strip() if isinstance(tool, str) else None,
            tool_args=tool_args,
            run_all=run_all,
        )
        for tool_name, call_args in planned_calls:
            step_name = f"tools/call:{tool_name}"
            t_call = time.perf_counter()
            try:
                call_result = client.call_tool(tool_name, call_args)
                elapsed = _round_ms(time.perf_counter() - t_call)
                if isinstance(call_result, dict) and call_result.get("isError") is True:
                    err_msg = redact(_extract_mcp_tool_error(call_result))
                    steps.append(
                        {
                            "name": step_name,
                            "ok": False,
                            "duration_ms": elapsed,
                            "detail": redact(f"{tool_name} returned isError=true"),
                            "error": err_msg,
                        }
                    )
                else:
                    steps.append(
                        {
                            "name": step_name,
                            "ok": True,
                            "duration_ms": elapsed,
                            "detail": redact(_summarize_tool_result(call_result)),
                        }
                    )
            except Exception as exc:
                elapsed = _round_ms(time.perf_counter() - t_call)
                err_msg = redact(str(exc))
                steps.append(
                    {
                        "name": step_name,
                        "ok": False,
                        "duration_ms": elapsed,
                        "detail": redact(f"{tool_name} call failed"),
                        "error": err_msg,
                    }
                )

        return _finalize_report(
            mode=mode,
            endpoint=target_endpoint,
            protocol_version=protocol_version,
            tool_count=tool_count,
            expected_tool_count=len(expected_tool_names),
            missing_tools=missing_tools,
            steps=steps,
            total_start=total_start,
            redact=redact,
        )
    finally:
        if mock_server is not None:
            mock_server.stop()


def _finalize_report(
    *,
    mode: Literal["mock", "live"],
    endpoint: str,
    protocol_version: str | None,
    tool_count: int,
    expected_tool_count: int = len(EXPECTED_MCP_TOOL_NAMES),
    missing_tools: list[str],
    steps: list[McpTestStepResult],
    total_start: float,
    redact: Callable[[str], str],
) -> McpTestReport:
    overall_ok = (
        len(steps) > 0
        and all(step["ok"] for step in steps)
        and len(missing_tools) == 0
    )
    report: McpTestReport = {
        "ok": overall_ok,
        "mode": mode,
        "endpoint": redact(endpoint),
        "protocol_version": redact(protocol_version) if protocol_version else None,
        "tool_count": tool_count,
        "expected_tool_count": expected_tool_count,
        "missing_tools": list(missing_tools),
        "steps": steps,
        "total_duration_ms": _round_ms(time.perf_counter() - total_start),
    }
    return redact_obj(report, redact)


def format_mcp_test_report(
    report: McpTestReport,
    *,
    redact: Callable[[str], str] | None = None,
) -> str:
    """Format an McpTestReport into a concise human-readable multi-line string."""
    transform = redact if redact is not None else (lambda text: text)
    lines: list[str] = [
        transform(
            f"DOS/Luat MCP Test ({report['mode']}) — endpoint: {report['endpoint']}"
        )
    ]
    passed = 0
    for step in report["steps"]:
        status_tag = "PASS" if step["ok"] else "FAIL"
        if step["ok"]:
            passed += 1
        detail = step["detail"]
        error = step.get("error")
        body = f"{detail} ({error})" if error else detail
        lines.append(
            transform(
                f"[{status_tag}] {step['name']} ({step['duration_ms']:.2f}ms): {body}"
            )
        )
    overall_tag = "PASS" if report["ok"] else "FAIL"
    lines.append(
        transform(
            f"Result: {overall_tag} ({passed}/{len(report['steps'])} steps passed in {report['total_duration_ms']:.2f}ms)"
        )
    )
    return "\n".join(lines)
