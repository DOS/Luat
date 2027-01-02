import http.client
import http.server
import json
import threading
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

from dos_law import (
    BrowseCatalogInput,
    BrowseCatalogItem,
    BrowseCatalogOutput,
    BrowseCatalogSort,
    CATALOG_QUERY_MAX_LENGTH,
    CatalogDocTypeInput,
    CatalogFacetBucket,
    CatalogFacets,
    CatalogPagination,
    DEFAULT_BASE_URL,
    DEFAULT_MCP_ENDPOINT,
    DEFAULT_MCP_URL,
    DocumentJurisdictionScope,
    DosLawApiError,
    DosLawClient,
    DosLawMcpClient,
    EvidenceItem,
    EvidencePack,
    ExcerptHighlight,
    HttpResponse,
    JurisdictionScope,
    LawErrorCode,
    LegalLocale,
    SearchInScope,
    VIETNAM_PROVINCE_CODES,
    VietnamProvinceCode,
)
import dos_law


class DosLawClientTests(unittest.TestCase):
    def test_maps_all_17_canonical_rest_routes_and_openapi(self) -> None:
        calls: list[tuple[str, str]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            calls.append((method, parsed.path))
            payload: Any = (
                []
                if method == "GET" and parsed.path == "/v1/law/annotations"
                else {"ok": True, "subscriptions": [], "deleted": True}
            )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(payload).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        client.search_laws(query="hóa đơn")
        client.get_article(node_uri="vn/nd/2020/123-nd-cp/art-10", as_of_date="2025-12-31")
        client.get_law_as_of(doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31")
        client.check_effectiveness(doc_uri_or_node_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31")
        client.compare_versions(node_uri="vn/nd/2020/123-nd-cp/art-10", date_a="2025-01-01", date_b="2026-07-01")
        client.get_related_laws(doc_uri="vn/nd/2020/123-nd-cp", depth=2)
        client.get_recent_changes(since_date="2026-01-01", domains=["tax"])
        client.get_wiki_topic(slug_or_query="hoa-don-dien-tu")
        client.get_wiki_topic_by_slug("hoa-don-dien-tu", include_stale=True)
        client.verify_citation(claim_text="claim", cited_doc_number="123/2020/ND-CP")
        client.check_obligations(entity_profile={"entity_type": "sme"}, period_ym="2026-07")
        client.check_obligations(
            entity_profile_id="01950000-0000-7000-8000-000000000099",
            period_ym="2026-07",
        )
        client.list_watch_subscriptions()
        client.delete_watch_subscription("01950000-0000-7000-8000-000000000010")
        client.submit_feedback(
            category="text_error",
            summary="Clause 2 wording differs from official gazette PDF.",
            node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
            practitioner_role="accountant",
        )
        client.list_annotations()
        client.create_annotation(
            kind="bookmark",
            node_uri="vn/nd/2020/123-nd-cp/art-10",
            title="E-invoice issuance rules",
        )
        client.delete_annotation("01950000-0000-7000-8000-000000000020")
        client.get_openapi_spec()

        self.assertEqual(
            calls,
            [
                ("POST", "/v1/law/search"),
                ("GET", "/v1/law/article"),
                ("GET", "/v1/law/as-of"),
                ("POST", "/v1/law/effectiveness"),
                ("POST", "/v1/law/compare"),
                ("POST", "/v1/law/related"),
                ("POST", "/v1/law/recent-changes"),
                ("POST", "/v1/law/wiki/topics"),
                ("GET", "/v1/law/wiki/topics/hoa-don-dien-tu"),
                ("POST", "/v1/law/citations/verify"),
                ("POST", "/v1/law/compliance/obligations"),
                ("POST", "/v1/law/compliance/obligations"),
                ("GET", "/v1/law/watch/subscriptions"),
                ("DELETE", "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010"),
                ("POST", "/v1/law/feedback"),
                ("GET", "/v1/law/annotations"),
                ("POST", "/v1/law/annotations"),
                ("DELETE", "/v1/law/annotations/01950000-0000-7000-8000-000000000020"),
                ("GET", "/v1/law/openapi.json"),
            ],
        )

        with self.assertRaises(ValueError):
            client.check_obligations(period_ym="2026-07")

    def test_subscribe_changes_excludes_tenant_org_id(self) -> None:
        captured_body: dict[str, Any] = {}

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            captured_body.update(json.loads(body.decode("utf-8")))
            return HttpResponse(
                status=201,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "subscription_id": "01950000-0000-7000-8000-000000000010",
                        "domains": ["tax"],
                        "doc_uris": [],
                        "entity_profile_id": None,
                        "webhook_url_host": "example.com",
                        "signing_secret_once": "whsec_generated_123456789012345678901234",
                        "created_at": "2026-12-10T02:00:00Z",
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        sub = client.subscribe_changes(
            domains=["tax"], webhook_url="https://example.com/hook"
        )
        self.assertNotIn("tenant_org_id", captured_body)
        self.assertEqual(sub["webhook_url_host"], "example.com")

    def test_raises_api_error_on_non_2xx(self) -> None:
        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=401,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "error": {
                            "code": "UNAUTHORIZED",
                            "message": "Invalid key",
                            "request_id": "req_1",
                        }
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_bad", transport=transport)
        with self.assertRaises(DosLawApiError) as ctx:
            client.check_effectiveness(
                doc_uri_or_node_uri="vn/nd/2020/123-nd-cp",
                as_of_date="2025-12-31",
            )
        self.assertEqual(ctx.exception.status, 401)
        self.assertEqual(ctx.exception.code, "UNAUTHORIZED")

    def test_parses_gateway_402_and_429_error_headers(self) -> None:
        def transport_402(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=402,
                headers={
                    "content-type": "application/json",
                    "X-Request-Id": "req-gw-402",
                },
                body=json.dumps(
                    {
                        "error": {
                            "type": "insufficient_quota",
                            "code": "tier_entitlement_required",
                            "message": "Requires Usage-Based Cloud entitlement.",
                        }
                    }
                ).encode("utf-8"),
            )

        client_402 = DosLawClient("dos_sk_free", transport=transport_402)
        with self.assertRaises(DosLawApiError) as ctx402:
            client_402.list_annotations()
        self.assertEqual(ctx402.exception.status, 402)
        self.assertEqual(ctx402.exception.error_type, "insufficient_quota")
        self.assertEqual(ctx402.exception.code, "tier_entitlement_required")
        self.assertEqual(ctx402.exception.request_id, "req-gw-402")
        self.assertIsNone(ctx402.exception.retry_after_seconds)

        def transport_429(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=429,
                headers={
                    "content-type": "application/json",
                    "Retry-After": "60",
                    "X-Request-Id": "req-gw-429",
                },
                body=json.dumps(
                    {
                        "error": {
                            "type": "rate_limit_error",
                            "code": "rate_limit_exceeded",
                            "message": "Rate limit exceeded.",
                        }
                    }
                ).encode("utf-8"),
            )

        client_429 = DosLawClient("dos_sk_free", transport=transport_429)
        with self.assertRaises(DosLawApiError) as ctx429:
            client_429.search_laws(query="thuế GTGT")
        self.assertEqual(ctx429.exception.status, 429)
        self.assertEqual(ctx429.exception.error_type, "rate_limit_error")
        self.assertEqual(ctx429.exception.code, "rate_limit_exceeded")
        self.assertEqual(ctx429.exception.request_id, "req-gw-429")
        self.assertEqual(ctx429.exception.retry_after_seconds, 60)

    def test_retries_429_and_503_on_safe_routes_only(self) -> None:
        sleeps: list[float] = []
        attempts = 0

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                return HttpResponse(
                    status=429,
                    headers={"content-type": "application/json", "Retry-After": "1"},
                    body=json.dumps(
                        {
                            "error": {
                                "type": "rate_limit_error",
                                "code": "rate_limit_exceeded",
                                "message": "Slow down",
                            }
                        }
                    ).encode("utf-8"),
                )
            if attempts == 2:
                return HttpResponse(
                    status=503,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"error": {"type": "server_error", "code": "busy", "message": "Retry"}}
                    ).encode("utf-8"),
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "query_as_of_date": "2026-12-11",
                        "answer_mode": "knowledge",
                        "confidence": "high",
                        "evidence": [],
                        "wiki_context": [],
                        "warnings": [],
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient(
            "dos_sk_retry",
            max_retries=2,
            retry_base_delay=0.25,
            retry_max_delay=5.0,
            sleep=sleeps.append,
            transport=transport,
        )
        pack = client.search_laws(query="thuế GTGT")
        self.assertEqual(pack["confidence"], "high")
        self.assertEqual(attempts, 3)
        self.assertEqual(sleeps, [1.0, 0.5])

        # Fails immediately when Retry-After exceeds retry_max_delay
        cap_sleeps: list[float] = []
        cap_calls = 0

        def cap_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal cap_calls
            cap_calls += 1
            return HttpResponse(
                status=429,
                headers={"content-type": "application/json", "Retry-After": "3600"},
                body=json.dumps(
                    {
                        "error": {
                            "type": "rate_limit_error",
                            "code": "free_daily_limit_exceeded",
                            "message": "Daily cap exceeded",
                        }
                    }
                ).encode("utf-8"),
            )

        cap_client = DosLawClient(
            "dos_sk_retry",
            max_retries=2,
            retry_max_delay=10.0,
            sleep=cap_sleeps.append,
            transport=cap_transport,
        )
        with self.assertRaises(DosLawApiError) as cap_ctx:
            cap_client.search_laws(query="thuế")
        self.assertEqual(cap_ctx.exception.status, 429)
        self.assertEqual(cap_ctx.exception.retry_after_seconds, 3600)
        self.assertEqual(cap_calls, 1)
        self.assertEqual(cap_sleeps, [])

        # Never auto-retries mutating POST endpoints
        write_calls = 0
        write_sleeps: list[float] = []

        def write_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal write_calls
            write_calls += 1
            return HttpResponse(
                status=503,
                headers={"content-type": "application/json"},
                body=json.dumps({"error": {"code": "INTERNAL_ERROR", "message": "Busy"}}).encode("utf-8"),
            )

        write_client = DosLawClient(
            "dos_sk_retry",
            max_retries=3,
            sleep=write_sleeps.append,
            transport=write_transport,
        )
        with self.assertRaises(DosLawApiError):
            write_client.subscribe_changes(domains=["tax"], webhook_url="https://example.com/hook")
        with self.assertRaises(DosLawApiError):
            write_client.submit_feedback(
                category="text_error",
                summary="Test feedback wording discrepancy.",
            )
        with self.assertRaises(DosLawApiError):
            write_client.create_annotation(
                kind="bookmark",
                node_uri="vn/nd/2020/123-nd-cp/art-10",
                title="Bookmark",
            )
        self.assertEqual(write_calls, 3)
        self.assertEqual(write_sleeps, [])

    def test_browse_catalog_no_args_filters_and_url_encoding(self) -> None:
        captured: list[tuple[str, str, Mapping[str, str], bytes | None]] = []
        sample_response: BrowseCatalogOutput = {
            "items": [
                {
                    "doc_uri": "vn/luat/2020/59-2020-qh14",
                    "doc_number": "59/2020/QH14",
                    "title": "Luật Doanh nghiệp",
                    "doc_type": "luat",
                    "doc_type_label": "Luật",
                    "issuer": "Quốc hội",
                    "issued_date": "2020-06-17",
                    "effective_date": "2021-01-01",
                    "domains": ["enterprise"],
                    "effectiveness_status": "effective",
                    "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=143118",
                    "quality_tier": "gold",
                },
                {
                    "doc_uri": "vn/cv/2025/1234-btc-cst",
                    "doc_number": "1234/BTC-CST",
                    "title": "Công văn hướng dẫn chính sách thuế",
                    "doc_type": "cv",
                    "doc_type_label": "Công văn",
                    "issuer": "Bộ Tài chính",
                    "issued_date": None,
                    "effective_date": None,
                    "domains": ["tax"],
                    "effectiveness_status": "not_yet_effective",
                    "official_url": None,
                    "quality_tier": "silver",
                },
            ],
            "pagination": {
                "page": 1,
                "limit": 20,
                "total_items": 2,
                "total_pages": 1,
            },
            "facets": {
                "total_documents": 2,
                "counts_by_domain": [{"key": "tax", "label": "Thuế", "count": 1}],
                "counts_by_doc_type": [{"key": "luat", "label": "Luật", "count": 1}],
            },
            "as_of_date": "2026-12-12",
        }

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured.append((method, url, headers, body))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(sample_response).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_catalog", transport=transport)

        # 1. No arguments -> clean path without trailing '?'
        res_empty = client.browse_catalog()
        self.assertEqual(res_empty["as_of_date"], "2026-12-12")
        self.assertEqual(len(res_empty["items"]), 2)
        self.assertIsNone(res_empty["items"][1]["issued_date"])
        self.assertIsNone(res_empty["items"][1]["effective_date"])
        self.assertIsNone(res_empty["items"][1]["official_url"])
        self.assertEqual(captured[0][0], "GET")
        self.assertEqual(captured[0][1], "https://api.dos.ai/v1/law/catalog")
        self.assertEqual(captured[0][2]["Authorization"], "Bearer dos_sk_catalog")
        self.assertIsNone(captured[0][3])

        # 2. All 9 filters + BrowseCatalogInput typing compatibility
        catalog_input: BrowseCatalogInput = {
            "domain": "tax",
            "doc_type": "nghi_dinh",
            "as_of_date": "2026-12-12",
            "status": "effective",
            "issuer": "Bộ Tài chính & Kho bạc = 100%",
            "year": 2020,
            "sort": "effective_desc",
            "page": 2,
            "limit": 50,
        }
        res_all = client.browse_catalog(**catalog_input)
        self.assertEqual(res_all["facets"]["total_documents"], 2)
        full_url = captured[1][1]
        parsed = urllib.parse.urlparse(full_url)
        self.assertEqual(parsed.path, "/v1/law/catalog")
        self.assertNotIn(" ", parsed.query)
        self.assertIn("%26", parsed.query)
        self.assertIn("%3D", parsed.query)
        self.assertIn("%25", parsed.query)
        self.assertEqual(
            urllib.parse.parse_qs(parsed.query),
            {
                "domain": ["tax"],
                "doc_type": ["nghi_dinh"],
                "as_of_date": ["2026-12-12"],
                "status": ["effective"],
                "issuer": ["Bộ Tài chính & Kho bạc = 100%"],
                "year": ["2020"],
                "sort": ["effective_desc"],
                "page": ["2"],
                "limit": ["50"],
            },
        )

        # 3. Partial filters omit None values
        client.browse_catalog(domain="enterprise", year=2020)
        partial_qs = urllib.parse.parse_qs(urllib.parse.urlparse(captured[2][1]).query)
        self.assertEqual(partial_qs, {"domain": ["enterprise"], "year": ["2020"]})

    def test_browse_catalog_query_q_validation_and_degraded_round_trip(self) -> None:
        self.assertEqual(CATALOG_QUERY_MAX_LENGTH, 160)
        self.assertIn("CATALOG_QUERY_MAX_LENGTH", dos_law.__all__)
        self.assertIn("q", BrowseCatalogInput.__annotations__)
        self.assertIn("degraded", BrowseCatalogOutput.__annotations__)

        captured_urls: list[str] = []
        degraded_flag: list[bool | None] = [True]

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured_urls.append(url)
            payload: BrowseCatalogOutput = {
                "items": [],
                "pagination": {
                    "page": 1,
                    "limit": 20,
                    "total_items": 0,
                    "total_pages": 0,
                },
                "facets": {
                    "total_documents": 0,
                    "counts_by_domain": [],
                    "counts_by_doc_type": [],
                },
                "as_of_date": "2026-12-20",
            }
            if degraded_flag[0] is not None:
                payload["degraded"] = degraded_flag[0]
            headers_out = {"content-type": "application/json"}
            if degraded_flag[0] is True:
                headers_out["cache-control"] = "no-store"
            return HttpResponse(
                status=200,
                headers=headers_out,
                body=json.dumps(payload).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_catalog_q", transport=transport)

        # 1. Trimmed q forwarded with URL encoding + degraded=True round-trip
        q_input: BrowseCatalogInput = {
            "q": "  Nghị định 123/2020 & Luật = 100%  ",
            "domain": "tax",
        }
        res_degraded = client.browse_catalog(**q_input)
        self.assertIs(res_degraded.get("degraded"), True)
        parsed = urllib.parse.urlparse(captured_urls[0])
        self.assertEqual(
            urllib.parse.parse_qs(parsed.query),
            {"q": ["Nghị định 123/2020 & Luật = 100%"], "domain": ["tax"]},
        )

        # 2. Whitespace-only or empty q cleanly omitted (does NOT raise)
        degraded_flag[0] = False
        res_blank = client.browse_catalog(q="   \t\n  ")
        self.assertIs(res_blank.get("degraded"), False)
        self.assertEqual(captured_urls[1], "https://api.dos.ai/v1/law/catalog")

        degraded_flag[0] = None
        res_empty = client.browse_catalog(q="", domain="tax")
        self.assertNotIn("degraded", res_empty)
        self.assertEqual(
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[2]).query),
            {"domain": ["tax"]},
        )

        # 3. Exact 160-char trimmed boundary passes
        q_160 = "a" * CATALOG_QUERY_MAX_LENGTH
        client.browse_catalog(q=f"  {q_160}  ")
        self.assertEqual(
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[3]).query),
            {"q": [q_160]},
        )

        # 4. 161-char trimmed query or non-string raises ValueError with zero HTTP calls
        calls_before_errors = len(captured_urls)
        with self.assertRaisesRegex(ValueError, "160"):
            client.browse_catalog(q="a" * (CATALOG_QUERY_MAX_LENGTH + 1))
        for invalid_q in (123, True, ["thuế"], {"q": "thuế"}):
            with self.assertRaisesRegex(ValueError, "string"):
                client.browse_catalog(q=invalid_q)  # type: ignore[arg-type]
        self.assertEqual(len(captured_urls), calls_before_errors)

    def test_browse_catalog_retries_429_503_and_handles_400(self) -> None:
        sleeps: list[float] = []
        attempts = 0

        def retry_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                return HttpResponse(
                    status=429,
                    headers={"content-type": "application/json", "Retry-After": "1"},
                    body=json.dumps(
                        {"error": {"type": "rate_limit_error", "code": "RATE_LIMITED", "message": "Slow down"}}
                    ).encode("utf-8"),
                )
            if attempts == 2:
                return HttpResponse(
                    status=503,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {"error": {"type": "server_error", "code": "INTERNAL_ERROR", "message": "Busy"}}
                    ).encode("utf-8"),
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "items": [],
                        "pagination": {"page": 1, "limit": 20, "total_items": 0, "total_pages": 0},
                        "facets": {
                            "total_documents": 0,
                            "counts_by_domain": [],
                            "counts_by_doc_type": [],
                        },
                        "as_of_date": "2026-12-12",
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient(
            "dos_sk_retry",
            max_retries=2,
            retry_base_delay=0.25,
            retry_max_delay=5.0,
            sleep=sleeps.append,
            transport=retry_transport,
        )
        out = client.browse_catalog(domain="tax", page=1)
        self.assertEqual(out["items"], [])
        self.assertEqual(attempts, 3)
        self.assertEqual(sleeps, [1.0, 0.5])

        # 400 validation error must fail immediately without retries
        err_attempts = 0
        err_sleeps: list[float] = []

        def err_400_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal err_attempts
            err_attempts += 1
            return HttpResponse(
                status=400,
                headers={"content-type": "application/json", "X-Request-Id": "req-cat-400"},
                body=json.dumps(
                    {
                        "error": {
                            "type": "invalid_request_error",
                            "code": "INVALID_DATE_RANGE",
                            "message": "Invalid as_of_date query parameter",
                        }
                    }
                ).encode("utf-8"),
            )

        err_client = DosLawClient(
            "dos_sk_err",
            max_retries=2,
            sleep=err_sleeps.append,
            transport=err_400_transport,
        )
        with self.assertRaises(DosLawApiError) as ctx:
            err_client.browse_catalog(as_of_date="not-a-date")
        self.assertEqual(ctx.exception.status, 400)
        self.assertEqual(ctx.exception.code, "INVALID_DATE_RANGE")
        self.assertEqual(ctx.exception.error_type, "invalid_request_error")
        self.assertEqual(ctx.exception.request_id, "req-cat-400")
        self.assertEqual(err_attempts, 1)
        self.assertEqual(err_sleeps, [])

    def test_enriched_evidence_item_payload_and_exports(self) -> None:
        expected_exports = {
            "BrowseCatalogInput",
            "BrowseCatalogItem",
            "BrowseCatalogOutput",
            "BrowseCatalogSort",
            "CatalogDocTypeInput",
            "CatalogFacetBucket",
            "CatalogFacets",
            "CatalogPagination",
            "ExcerptHighlight",
        }
        self.assertTrue(expected_exports.issubset(set(dos_law.__all__)))

        highlight: ExcerptHighlight = {"start": 0, "end": 16}
        enriched_item: EvidenceItem = {
            "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
            "version_id": "01950000-0000-7000-8000-000000000001",
            "doc_number": "123/2020/ND-CP",
            "quality_tier": "gold",
            "effectiveness_at_date": "effective",
            "valid_range": ["2022-07-01", None],
            "excerpt": "Hóa đơn điện tử khởi tạo từ máy tính tiền...",
            "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
            "related_modifications": [],
            "title": "Nghị định quy định về hóa đơn, chứng từ",
            "doc_type": "nd",
            "doc_type_label": "Nghị định",
            "issuer": "Chính phủ",
            "issued_date": "2020-10-19",
            "effective_date": "2022-07-01",
            "domains": ["tax", "einvoice"],
            "breadcrumb": "Chương II > Điều 10 > Khoản 2",
            "highlights": [highlight],
        }
        minimal_item: EvidenceItem = {
            "node_uri": "vn/luat/2020/59-2020-qh14/art-1",
            "version_id": "01950000-0000-7000-8000-000000000002",
            "doc_number": "59/2020/QH14",
            "quality_tier": "gold",
            "effectiveness_at_date": "effective",
            "valid_range": ["2021-01-01", None],
            "excerpt": "Luật này quy định về việc thành lập, tổ chức quản lý...",
            "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=143118",
            "related_modifications": [],
        }
        pack_payload: EvidencePack = {
            "query_as_of_date": "2026-12-12",
            "answer_mode": "knowledge",
            "confidence": "high",
            "evidence": [enriched_item, minimal_item],
            "wiki_context": [],
            "warnings": [],
        }

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(pack_payload).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test", transport=transport)
        pack = client.search_laws(query="hóa đơn điện tử")
        first = pack["evidence"][0]
        self.assertEqual(first["title"], "Nghị định quy định về hóa đơn, chứng từ")
        self.assertEqual(first["doc_type"], "nd")
        self.assertEqual(first["doc_type_label"], "Nghị định")
        self.assertEqual(first["issuer"], "Chính phủ")
        self.assertEqual(first["issued_date"], "2020-10-19")
        self.assertEqual(first["effective_date"], "2022-07-01")
        self.assertEqual(first["domains"], ["tax", "einvoice"])
        self.assertEqual(first["breadcrumb"], "Chương II > Điều 10 > Khoản 2")
        self.assertEqual(first["highlights"], [{"start": 0, "end": 16}])
        self.assertNotIn("highlights", pack["evidence"][1])

    def test_ai_disabled_error_code_and_get_law_as_of_locale(self) -> None:
        self.assertIn("AI_DISABLED", get_args(LawErrorCode))
        self.assertEqual(get_args(LegalLocale), ("vi", "en"))
        self.assertIn("LegalLocale", dos_law.__all__)
        self.assertIn("LawErrorCode", dos_law.__all__)

        def error_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=403,
                headers={"content-type": "application/json", "X-Request-Id": "req-ai-disabled"},
                body=json.dumps(
                    {
                        "error": {
                            "type": "permission_error",
                            "code": "AI_DISABLED",
                            "message": "AI locale rendering is disabled for this tenant.",
                        }
                    }
                ).encode("utf-8"),
            )

        err_client = DosLawClient("dos_sk_test", max_retries=0, transport=error_transport)
        with self.assertRaises(DosLawApiError) as ctx:
            err_client.get_law_as_of(
                doc_uri="vn/nd/2020/123-nd-cp",
                as_of_date="2025-12-31",
                locale="en",
            )
        self.assertEqual(ctx.exception.status, 403)
        self.assertEqual(ctx.exception.code, "AI_DISABLED")
        self.assertEqual(ctx.exception.error_type, "permission_error")
        self.assertEqual(ctx.exception.request_id, "req-ai-disabled")

        captured_urls: list[str] = []

        def ok_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured_urls.append(url)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"doc_uri": "vn/nd/2020/123-nd-cp"}).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test", transport=ok_transport)
        client.get_law_as_of(
            doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale="vi"
        )
        client.get_law_as_of(
            doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale="en"
        )
        client.get_law_as_of(doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31")
        client.get_law_as_of(
            doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale=None
        )

        vi_qs = urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[0]).query)
        en_qs = urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[1]).query)
        omitted_qs = urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[2]).query)
        none_qs = urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[3]).query)

        self.assertEqual(
            vi_qs,
            {
                "doc_uri": ["vn/nd/2020/123-nd-cp"],
                "as_of_date": ["2025-12-31"],
                "locale": ["vi"],
            },
        )
        self.assertEqual(en_qs["locale"], ["en"])
        self.assertNotIn("locale", omitted_qs)
        self.assertNotIn("locale", none_qs)

    def test_jurisdiction_types_and_64_province_codes(self) -> None:
        expected_exports = {
            "DocumentJurisdictionScope",
            "JurisdictionScope",
            "VIETNAM_PROVINCE_CODES",
            "VietnamProvinceCode",
        }
        self.assertTrue(expected_exports.issubset(set(dos_law.__all__)))
        self.assertEqual(get_args(JurisdictionScope), ("central", "provincial", "all"))
        self.assertEqual(get_args(DocumentJurisdictionScope), ("central", "provincial"))
        expected_64 = (
            "ha-noi",
            "ho-chi-minh",
            "hai-phong",
            "da-nang",
            "can-tho",
            "thua-thien-hue",
            "an-giang",
            "ba-ria-vung-tau",
            "bac-giang",
            "bac-kan",
            "bac-lieu",
            "bac-ninh",
            "ben-tre",
            "binh-dinh",
            "binh-duong",
            "binh-phuoc",
            "binh-thuan",
            "ca-mau",
            "cao-bang",
            "dak-lak",
            "dak-nong",
            "dien-bien",
            "dong-nai",
            "dong-thap",
            "gia-lai",
            "ha-giang",
            "ha-nam",
            "ha-tinh",
            "hai-duong",
            "hau-giang",
            "hoa-binh",
            "hung-yen",
            "khanh-hoa",
            "kien-giang",
            "kon-tum",
            "lai-chau",
            "lam-dong",
            "lang-son",
            "lao-cai",
            "long-an",
            "nam-dinh",
            "nghe-an",
            "ninh-binh",
            "ninh-thuan",
            "phu-tho",
            "phu-yen",
            "quang-binh",
            "quang-nam",
            "quang-ngai",
            "quang-ninh",
            "quang-tri",
            "soc-trang",
            "son-la",
            "tay-ninh",
            "thai-binh",
            "thai-nguyen",
            "thanh-hoa",
            "tien-giang",
            "tra-vinh",
            "tuyen-quang",
            "vinh-long",
            "vinh-phuc",
            "yen-bai",
            "ha-tay",
        )
        self.assertIsInstance(VIETNAM_PROVINCE_CODES, tuple)
        self.assertEqual(len(VIETNAM_PROVINCE_CODES), 64)
        self.assertEqual(len(set(VIETNAM_PROVINCE_CODES)), 64)
        self.assertEqual(VIETNAM_PROVINCE_CODES, expected_64)
        self.assertEqual(get_args(VietnamProvinceCode), expected_64)

    def test_search_laws_and_browse_catalog_jurisdiction_filters_and_responses(
        self,
    ) -> None:
        captured_calls: list[tuple[str, str, dict[str, Any] | None]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            captured_calls.append((method, url, parsed_body))
            if parsed.path == "/v1/law/search":
                pack: EvidencePack = {
                    "query_as_of_date": "2026-12-13",
                    "answer_mode": "knowledge",
                    "confidence": "high",
                    "evidence": [
                        {
                            "node_uri": "vn/nq/2024/10-2024-nq-hdnd/art-1",
                            "version_id": "01950000-0000-7000-8000-000000000301",
                            "doc_number": "10/2024/NQ-HĐND",
                            "quality_tier": "gold",
                            "effectiveness_at_date": "effective",
                            "valid_range": ["2024-08-01", None],
                            "excerpt": "Quy định mức thu phí trên địa bàn Hà Nội.",
                            "official_url": "https://vbpl.vn/hanoi/Pages/vbpq-toanvan.aspx?ItemID=1",
                            "related_modifications": [],
                            "jurisdiction_scope": "provincial",
                            "province_code": "ha-noi",
                            "province_name": "Thành phố Hà Nội",
                        }
                    ],
                    "wiki_context": [],
                    "warnings": [],
                }
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(pack).encode("utf-8"),
                )

            catalog_res: BrowseCatalogOutput = {
                "items": [
                    {
                        "doc_uri": "vn/nq/2024/10-2024-nq-hdnd",
                        "doc_number": "10/2024/NQ-HĐND",
                        "title": "Nghị quyết quy định về phí tại Hà Nội",
                        "doc_type": "nq",
                        "doc_type_label": "Nghị quyết",
                        "issuer": "HĐND Thành phố Hà Nội",
                        "issued_date": "2024-07-01",
                        "effective_date": "2024-08-01",
                        "domains": ["tax"],
                        "effectiveness_status": "effective",
                        "official_url": "https://vbpl.vn/hanoi/Pages/vbpq-toanvan.aspx?ItemID=1",
                        "quality_tier": "gold",
                        "jurisdiction_scope": "provincial",
                        "province_code": "ha-noi",
                        "province_name": "Thành phố Hà Nội",
                    },
                    {
                        "doc_uri": "vn/nd/2020/123-nd-cp",
                        "doc_number": "123/2020/ND-CP",
                        "title": "Nghị định về hóa đơn, chứng từ",
                        "doc_type": "nd",
                        "doc_type_label": "Nghị định",
                        "issuer": "Chính phủ",
                        "issued_date": "2020-10-19",
                        "effective_date": "2022-07-01",
                        "domains": ["tax"],
                        "effectiveness_status": "effective",
                        "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                        "quality_tier": "gold",
                        "jurisdiction_scope": "central",
                        "province_code": None,
                        "province_name": None,
                    },
                ],
                "pagination": {
                    "page": 1,
                    "limit": 20,
                    "total_items": 2,
                    "total_pages": 1,
                },
                "facets": {
                    "total_documents": 2,
                    "counts_by_domain": [{"key": "tax", "label": "Thuế", "count": 2}],
                    "counts_by_doc_type": [{"key": "nq", "label": "Nghị quyết", "count": 1}],
                    "counts_by_scope": [
                        {"key": "central", "label": "Trung ương", "count": 1},
                        {"key": "provincial", "label": "Địa phương", "count": 1},
                    ],
                    "counts_by_province": [
                        {"key": "ha-noi", "label": "Thành phố Hà Nội", "count": 1}
                    ],
                },
                "as_of_date": "2026-12-13",
            }
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(catalog_res).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test", transport=transport)

        # Validation invariant: scope="central" + non-empty province raises without HTTP call
        with self.assertRaisesRegex(
            ValueError, 'province filter cannot be combined with scope="central".'
        ):
            client.search_laws(query="thuế", scope="central", province="ha-noi")
        with self.assertRaisesRegex(
            ValueError, 'province filter cannot be combined with scope="central".'
        ):
            client.browse_catalog(scope="central", province="Thành phố Hà Nội")
        self.assertEqual(captured_calls, [])

        # Blank province is ignored cleanly even with scope="central"
        client.search_laws(query="thuế", scope="central", province="   ")
        self.assertEqual(
            captured_calls[0][2], {"query": "thuế", "scope": "central"}
        )

        # Valid scope + province on search_laws
        pack = client.search_laws(
            query="phí", scope="provincial", province="ha-noi"
        )
        self.assertEqual(
            captured_calls[1][2],
            {"query": "phí", "scope": "provincial", "province": "ha-noi"},
        )
        self.assertEqual(pack["evidence"][0]["jurisdiction_scope"], "provincial")
        self.assertEqual(pack["evidence"][0]["province_code"], "ha-noi")
        self.assertEqual(pack["evidence"][0]["province_name"], "Thành phố Hà Nội")

        # Valid scope + province via BrowseCatalogInput on browse_catalog
        cat_input: BrowseCatalogInput = {
            "scope": "all",
            "province": "Thành phố Hồ Chí Minh",
        }
        cat = client.browse_catalog(**cat_input)
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(captured_calls[2][1]).query)
        self.assertEqual(
            qs, {"scope": ["all"], "province": ["Thành phố Hồ Chí Minh"]}
        )
        self.assertEqual(cat["items"][0]["province_code"], "ha-noi")
        self.assertIsNone(cat["items"][1]["province_code"])
        self.assertEqual(
            cat["facets"]["counts_by_scope"][1]["key"], "provincial"
        )
        self.assertEqual(
            cat["facets"]["counts_by_province"][0]["key"], "ha-noi"
        )

    def test_search_laws_advanced_filters_and_search_in_scope_export(self) -> None:
        self.assertIn("SearchInScope", dos_law.__all__)
        self.assertEqual(
            get_args(SearchInScope), ("all", "number", "title", "content")
        )

        captured_bodies: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            captured_bodies.append(json.loads(body.decode("utf-8")))
            pack: EvidencePack = {
                "query_as_of_date": "2026-12-14",
                "answer_mode": "knowledge",
                "confidence": "high",
                "evidence": [],
                "wiki_context": [],
                "warnings": [],
            }
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(pack).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test", transport=transport)

        # Scope/province validation remains enforced alongside new filters
        with self.assertRaisesRegex(
            ValueError, 'province filter cannot be combined with scope="central".'
        ):
            client.search_laws(
                query="thuế",
                scope="central",
                province="ha-noi",
                doc_type="nghi_dinh",
                status="effective",
                issuer="Chính phủ",
                year=2020,
                search_in="title",
            )
        self.assertEqual(captured_bodies, [])

        # All 5 filters forwarded cleanly; issuer trimmed
        client.search_laws(
            query="hóa đơn điện tử",
            domains=["tax"],
            as_of_date="2026-01-01",
            min_tier="gold",
            limit=5,
            scope="central",
            doc_type="nghi_dinh",
            status="effective",
            issuer="  Chính phủ  ",
            year=2020,
            search_in="title",
        )
        self.assertEqual(
            captured_bodies[0],
            {
                "query": "hóa đơn điện tử",
                "domains": ["tax"],
                "as_of_date": "2026-01-01",
                "min_tier": "gold",
                "limit": 5,
                "scope": "central",
                "doc_type": "nghi_dinh",
                "status": "effective",
                "issuer": "Chính phủ",
                "year": 2020,
                "search_in": "title",
            },
        )

        # Canonical doc_type + remaining search_in scopes + None/empty fields omitted
        client.search_laws(
            query="luật thuế",
            doc_type="luat",
            status="  ",
            issuer="   ",
            year=None,
            search_in="number",
            province="  ",
        )
        self.assertEqual(
            captured_bodies[1],
            {
                "query": "luật thuế",
                "doc_type": "luat",
                "search_in": "number",
            },
        )

        client.search_laws(
            query="bảo hiểm xã hội",
            doc_type="",
            status="amended",
            issuer="Quốc hội",
            year=2024,
            search_in="content",
        )
        self.assertEqual(
            captured_bodies[2],
            {
                "query": "bảo hiểm xã hội",
                "status": "amended",
                "issuer": "Quốc hội",
                "year": 2024,
                "search_in": "content",
            },
        )

    def test_unified_defaults_and_trailing_slash_base_url(self) -> None:
        self.assertEqual(DEFAULT_BASE_URL, "https://api.dos.ai/v1/law")
        self.assertEqual(DEFAULT_MCP_URL, "https://api.dos.ai/mcp/law")
        self.assertEqual(DEFAULT_MCP_ENDPOINT, "https://api.dos.ai/mcp/law")

        seen_urls: list[str] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            seen_urls.append(url)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        prod = DosLawClient(
            "dos_sk_test",
            base_url="https://api.dos.ai/v1/law/",
            transport=transport,
        )
        prod.search_laws(query="thuế")
        prod.get_openapi_spec()

        beta = DosLawClient(
            "dos_sk_test",
            base_url="https://beta-api.dos.ai/v1/law///",
            transport=transport,
        )
        beta.browse_catalog(domain="tax")

        self.assertEqual(
            seen_urls,
            [
                "https://api.dos.ai/v1/law/search",
                "https://api.dos.ai/v1/law/openapi.json",
                "https://beta-api.dos.ai/v1/law/catalog?domain=tax",
            ],
        )


class DefaultTransportErrorBodyTests(unittest.TestCase):
    def setUp(self) -> None:
        seen_sessions: list[str | None] = []

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                return None

            def _truncated(self, status: int) -> None:
                # Promise more bytes than are sent so reading the body fails.
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", "100")
                self.end_headers()
                self.wfile.write(b'{"error"')

            def do_GET(self) -> None:
                self._truncated(500 if "status500" in self.path else 404)

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                if payload["method"] == "notifications/initialized":
                    self.send_response(202)
                    self.end_headers()
                    return
                seen_sessions.append(self.headers.get("Mcp-Session-Id"))
                if payload["method"] == "ping":
                    self._truncated(404)
                    return
                body = json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {}}
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Mcp-Session-Id", "sess-1")
                self.end_headers()
                self.wfile.write(body)

        self.seen_sessions = seen_sessions
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        )
        thread.start()
        self.addCleanup(thread.join, 2.0)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base_url = f"http://127.0.0.1:{server.server_address[1]}"

    def test_404_with_unreadable_body_resets_mcp_session(self) -> None:
        mcp = DosLawMcpClient("dos_sk_test_key", endpoint=f"{self.base_url}/mcp")
        mcp.initialize()
        for _ in range(2):
            with self.assertRaisesRegex(RuntimeError, "MCP HTTP 404"):
                mcp.ping()
        self.assertEqual(self.seen_sessions, [None, "sess-1", None])

    def test_404_with_unreadable_body_raises_rest_api_error(self) -> None:
        client = DosLawClient("dos_sk_test_key", base_url=self.base_url)
        with self.assertRaises(DosLawApiError) as ctx:
            client.get_openapi_spec()
        self.assertEqual(ctx.exception.status, 404)

    def test_other_statuses_still_raise_body_read_errors(self) -> None:
        client = DosLawClient(
            "dos_sk_test_key", base_url=f"{self.base_url}/status500"
        )
        with self.assertRaises(http.client.IncompleteRead):
            client.get_openapi_spec()


if __name__ == "__main__":
    unittest.main()
