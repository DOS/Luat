import asyncio
import http.server
import inspect
import json
import threading
import unittest
import urllib.parse
from typing import Any, Mapping, get_args

from dos_law import (
    CATALOG_QUERY_MAX_LENGTH,
    DEFAULT_BASE_URL,
    DEFAULT_MCP_ENDPOINT,
    DEFAULT_MCP_URL,
    MCP_PROTOCOL_VERSION,
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    BrowseCatalogInput,
    BrowseCatalogOutput,
    DosLawApiError,
    DosLawClient,
    DosLawMcpClient,
    DosLawMcpError,
    EvidenceItem,
    EvidencePack,
    ExcerptHighlight,
    HttpResponse,
    LawErrorCode,
    LegalLocale,
    async_execute_law_tool,
    execute_law_tool,
)


class AsyncDosLawClientTests(unittest.IsolatedAsyncioTestCase):
    def test_signature_parity_with_sync_clients(self) -> None:
        sync_rest_methods = {
            name
            for name, _ in inspect.getmembers(DosLawClient, predicate=inspect.isfunction)
            if not name.startswith("_")
        }
        async_rest_methods = {
            name
            for name, _ in inspect.getmembers(
                AsyncDosLawClient, predicate=inspect.isfunction
            )
            if not name.startswith("_") and name != "aclose"
        }
        self.assertEqual(sync_rest_methods, async_rest_methods)
        for name in sync_rest_methods:
            sync_params = list(
                inspect.signature(getattr(DosLawClient, name)).parameters.values()
            )
            async_params = list(
                inspect.signature(getattr(AsyncDosLawClient, name)).parameters.values()
            )
            self.assertEqual(
                [(p.name, p.kind, p.default) for p in sync_params],
                [(p.name, p.kind, p.default) for p in async_params],
                f"Signature mismatch for AsyncDosLawClient.{name}",
            )

        sync_mcp_methods = {
            name
            for name, _ in inspect.getmembers(
                DosLawMcpClient, predicate=inspect.isfunction
            )
            if not name.startswith("_")
        }
        async_mcp_methods = {
            name
            for name, _ in inspect.getmembers(
                AsyncDosLawMcpClient, predicate=inspect.isfunction
            )
            if not name.startswith("_") and name != "aclose"
        }
        self.assertEqual(sync_mcp_methods, async_mcp_methods)
        for name in sync_mcp_methods:
            sync_params = list(
                inspect.signature(getattr(DosLawMcpClient, name)).parameters.values()
            )
            async_params = list(
                inspect.signature(
                    getattr(AsyncDosLawMcpClient, name)
                ).parameters.values()
            )
            self.assertEqual(
                [(p.name, p.kind, p.default) for p in sync_params],
                [(p.name, p.kind, p.default) for p in async_params],
                f"Signature mismatch for AsyncDosLawMcpClient.{name}",
            )

        sync_exec_params = list(inspect.signature(execute_law_tool).parameters.values())
        async_exec_params = list(
            inspect.signature(async_execute_law_tool).parameters.values()
        )
        self.assertEqual(
            [(p.name, p.kind, p.default) for p in sync_exec_params],
            [(p.name, p.kind, p.default) for p in async_exec_params],
        )

    async def test_validates_init_arguments(self) -> None:
        with self.assertRaises(ValueError):
            AsyncDosLawClient("")
        with self.assertRaises(ValueError):
            AsyncDosLawMcpClient("")
        with self.assertRaises(ValueError):
            AsyncDosLawClient("dos_sk_test", max_retries=99)
        with self.assertRaises(ValueError):
            AsyncDosLawClient(
                "dos_sk_test",
                sleep=lambda _: None,
                async_sleep=asyncio.sleep,
            )
        with self.assertRaises(ValueError):
            AsyncDosLawMcpClient(
                "dos_sk_test",
                sleep=lambda _: None,
                async_sleep=asyncio.sleep,
            )

    async def test_maps_all_17_canonical_rest_routes_and_openapi(self) -> None:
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

        async with AsyncDosLawClient("dos_sk_test_key", transport=transport) as client:
            await client.search_laws(query="hóa đơn")
            await client.get_article(
                node_uri="vn/nd/2020/123-nd-cp/art-10", as_of_date="2025-12-31"
            )
            await client.get_law_as_of(
                doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31"
            )
            await client.check_effectiveness(
                doc_uri_or_node_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31"
            )
            await client.compare_versions(
                node_uri="vn/nd/2020/123-nd-cp/art-10",
                date_a="2025-01-01",
                date_b="2026-07-01",
            )
            await client.get_related_laws(doc_uri="vn/nd/2020/123-nd-cp", depth=2)
            await client.get_recent_changes(
                since_date="2026-01-01", domains=["tax"]
            )
            await client.get_wiki_topic(slug_or_query="hoa-don-dien-tu")
            await client.get_wiki_topic_by_slug(
                "hoa-don-dien-tu", include_stale=True
            )
            await client.verify_citation(
                claim_text="claim", cited_doc_number="123/2020/ND-CP"
            )
            await client.check_obligations(
                entity_profile={"entity_type": "sme"}, period_ym="2026-07"
            )
            await client.check_obligations(
                entity_profile_id="01950000-0000-7000-8000-000000000099",
                period_ym="2026-07",
            )
            await client.list_watch_subscriptions()
            await client.delete_watch_subscription(
                "01950000-0000-7000-8000-000000000010"
            )
            await client.submit_feedback(
                category="text_error",
                summary="Clause 2 wording differs from official gazette PDF.",
                node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
                practitioner_role="accountant",
            )
            await client.list_annotations()
            await client.create_annotation(
                kind="bookmark",
                node_uri="vn/nd/2020/123-nd-cp/art-10",
                title="E-invoice issuance rules",
            )
            await client.delete_annotation("01950000-0000-7000-8000-000000000020")
            await client.get_openapi_spec()

            with self.assertRaises(ValueError):
                await client.check_obligations(period_ym="2026-07")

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
                (
                    "DELETE",
                    "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010",
                ),
                ("POST", "/v1/law/feedback"),
                ("GET", "/v1/law/annotations"),
                ("POST", "/v1/law/annotations"),
                ("DELETE", "/v1/law/annotations/01950000-0000-7000-8000-000000000020"),
                ("GET", "/v1/law/openapi.json"),
            ],
        )

    async def test_subscribe_changes_and_gateway_errors(self) -> None:
        captured_body: dict[str, Any] = {}

        def transport_sub(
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
                        "webhook_url_host": "example.com",
                    }
                ).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_test", transport=transport_sub) as client:
            sub = await client.subscribe_changes(
                domains=["tax"], webhook_url="https://example.com/hook"
            )
        self.assertNotIn("tenant_org_id", captured_body)
        self.assertEqual(sub["webhook_url_host"], "example.com")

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
                    "X-Request-Id": "req-async-402",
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

        client_402 = AsyncDosLawClient("dos_sk_free", transport=transport_402)
        with self.assertRaises(DosLawApiError) as ctx402:
            await client_402.list_annotations()
        self.assertEqual(ctx402.exception.status, 402)
        self.assertEqual(ctx402.exception.error_type, "insufficient_quota")
        self.assertEqual(ctx402.exception.code, "tier_entitlement_required")
        self.assertEqual(ctx402.exception.request_id, "req-async-402")
        self.assertIsNone(ctx402.exception.retry_after_seconds)

    async def test_retries_429_and_503_on_safe_routes_only(self) -> None:
        sync_sleeps: list[float] = []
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
                        {
                            "error": {
                                "type": "server_error",
                                "code": "busy",
                                "message": "Retry",
                            }
                        }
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

        client = AsyncDosLawClient(
            "dos_sk_retry",
            max_retries=2,
            retry_base_delay=0.25,
            retry_max_delay=5.0,
            sleep=sync_sleeps.append,
            transport=transport,
        )
        pack = await client.search_laws(query="thuế GTGT")
        self.assertEqual(pack["confidence"], "high")
        self.assertEqual(attempts, 3)
        self.assertEqual(sync_sleeps, [1.0, 0.5])

        # Also verifies async_sleep hook works natively on the event loop
        async_sleeps: list[float] = []
        async_attempts = 0

        async def fake_async_sleep(delay: float) -> None:
            async_sleeps.append(delay)

        def retry_once_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal async_attempts
            async_attempts += 1
            if async_attempts == 1:
                return HttpResponse(
                    status=503,
                    headers={"content-type": "application/json"},
                    body=b"{}",
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        async_sleep_client = AsyncDosLawClient(
            "dos_sk_retry",
            max_retries=1,
            retry_base_delay=0.25,
            async_sleep=fake_async_sleep,
            transport=retry_once_transport,
        )
        res = await async_sleep_client.get_openapi_spec()
        self.assertEqual(res, {"ok": True})
        self.assertEqual(async_sleeps, [0.25])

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

        cap_client = AsyncDosLawClient(
            "dos_sk_retry",
            max_retries=2,
            retry_max_delay=10.0,
            sleep=cap_sleeps.append,
            transport=cap_transport,
        )
        with self.assertRaises(DosLawApiError) as cap_ctx:
            await cap_client.search_laws(query="thuế")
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
                body=json.dumps(
                    {"error": {"code": "INTERNAL_ERROR", "message": "Busy"}}
                ).encode("utf-8"),
            )

        write_client = AsyncDosLawClient(
            "dos_sk_retry",
            max_retries=3,
            sleep=write_sleeps.append,
            transport=write_transport,
        )
        with self.assertRaises(DosLawApiError):
            await write_client.subscribe_changes(
                domains=["tax"], webhook_url="https://example.com/hook"
            )
        with self.assertRaises(DosLawApiError):
            await write_client.submit_feedback(
                category="text_error",
                summary="Test feedback wording discrepancy.",
            )
        with self.assertRaises(DosLawApiError):
            await write_client.create_annotation(
                kind="bookmark",
                node_uri="vn/nd/2020/123-nd-cp/art-10",
                title="Bookmark",
            )
        self.assertEqual(write_calls, 3)
        self.assertEqual(write_sleeps, [])

    async def test_concurrent_gather_does_not_block_event_loop(self) -> None:
        # Barrier proves all 3 synchronous transport calls execute concurrently on worker threads
        barrier = threading.Barrier(3, timeout=2.0)
        ticks = 0

        def blocking_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            barrier.wait()
            parsed = urllib.parse.urlparse(url)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"path": parsed.path}).encode("utf-8"),
            )

        async def ticker() -> None:
            nonlocal ticks
            for _ in range(3):
                await asyncio.sleep(0.001)
                ticks += 1

        async with AsyncDosLawClient(
            "dos_sk_gather", transport=blocking_transport
        ) as client:
            r1, r2, r3, _ = await asyncio.gather(
                client.search_laws(query="thuế"),
                client.get_article(node_uri="vn/nd/2020/123-nd-cp/art-10"),
                client.get_openapi_spec(),
                ticker(),
            )
        self.assertEqual(r1["path"], "/v1/law/search")
        self.assertEqual(r2["path"], "/v1/law/article")
        self.assertEqual(r3["path"], "/v1/law/openapi.json")
        self.assertEqual(ticks, 3)

    async def test_browse_catalog_no_args_filters_url_encoding_and_enriched_evidence(
        self,
    ) -> None:
        captured_urls: list[str] = []
        catalog_payload: BrowseCatalogOutput = {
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
                    "doc_uri": "vn/tb/2026/12-tb",
                    "doc_number": "12/TB",
                    "title": "Thông báo triển khai",
                    "doc_type": "tb",
                    "doc_type_label": "Thông báo",
                    "issuer": "Tổng cục Thuế",
                    "issued_date": None,
                    "effective_date": None,
                    "domains": ["tax"],
                    "effectiveness_status": "effective",
                    "official_url": None,
                    "quality_tier": "bronze",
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
                "counts_by_domain": [{"key": "enterprise", "label": "Doanh nghiệp", "count": 1}],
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
            captured_urls.append(url)
            parsed = urllib.parse.urlparse(url)
            if parsed.path == "/v1/law/search":
                highlight: ExcerptHighlight = {"start": 3, "end": 15}
                item: EvidenceItem = {
                    "node_uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                    "version_id": "01950000-0000-7000-8000-000000000001",
                    "doc_number": "123/2020/ND-CP",
                    "quality_tier": "gold",
                    "effectiveness_at_date": "effective",
                    "valid_range": ["2022-07-01", None],
                    "excerpt": "Hóa đơn điện tử khởi tạo từ máy tính tiền.",
                    "official_url": "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=144510",
                    "related_modifications": [],
                    "title": "Nghị định 123/2020/NĐ-CP",
                    "doc_type": "nd",
                    "doc_type_label": "Nghị định",
                    "issuer": "Chính phủ",
                    "issued_date": None,
                    "effective_date": "2022-07-01",
                    "domains": ["tax", "einvoice"],
                    "breadcrumb": "Điều 10 > Khoản 2",
                    "highlights": [highlight],
                }
                pack: EvidencePack = {
                    "query_as_of_date": "2026-12-12",
                    "answer_mode": "knowledge",
                    "confidence": "high",
                    "evidence": [item],
                    "wiki_context": [],
                    "warnings": [],
                }
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(pack).encode("utf-8"),
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(catalog_payload).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_async", transport=transport) as client:
            no_args = await client.browse_catalog()
            self.assertEqual(captured_urls[0], "https://api.dos.ai/v1/law/catalog")
            self.assertIsNone(no_args["items"][1]["official_url"])

            params: BrowseCatalogInput = {
                "domain": "tax",
                "doc_type": "thong_tu_lien_tich",
                "as_of_date": "2026-12-12",
                "status": "amended",
                "issuer": "Bộ Tài chính & Ngân hàng Nhà nước",
                "year": 2021,
                "sort": "doc_number_asc",
                "page": 3,
                "limit": 10,
            }
            filtered_out = await client.browse_catalog(**params)
            self.assertEqual(filtered_out["facets"]["total_documents"], 2)

            parsed = urllib.parse.urlparse(captured_urls[1])
            self.assertEqual(parsed.path, "/v1/law/catalog")
            self.assertIn("%26", parsed.query)
            self.assertEqual(
                urllib.parse.parse_qs(parsed.query),
                {
                    "domain": ["tax"],
                    "doc_type": ["thong_tu_lien_tich"],
                    "as_of_date": ["2026-12-12"],
                    "status": ["amended"],
                    "issuer": ["Bộ Tài chính & Ngân hàng Nhà nước"],
                    "year": ["2021"],
                    "sort": ["doc_number_asc"],
                    "page": ["3"],
                    "limit": ["10"],
                },
            )

            pack = await client.search_laws(query="hóa đơn")
            self.assertEqual(pack["evidence"][0]["issuer"], "Chính phủ")
            self.assertIsNone(pack["evidence"][0]["issued_date"])
            self.assertEqual(pack["evidence"][0]["highlights"], [{"start": 3, "end": 15}])

    async def test_browse_catalog_query_q_validation_and_degraded_round_trip(
        self,
    ) -> None:
        captured_urls: list[str] = []

        async def transport(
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
                "degraded": True,
            }
            return HttpResponse(
                status=200,
                headers={
                    "content-type": "application/json",
                    "cache-control": "no-store",
                },
                body=json.dumps(payload).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_async_q", transport=transport) as client:
            res = await client.browse_catalog(q="  hóa đơn điện tử  ", domain="tax")
            self.assertIs(res.get("degraded"), True)
            self.assertEqual(
                urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[0]).query),
                {"q": ["hóa đơn điện tử"], "domain": ["tax"]},
            )

            await client.browse_catalog(q="   \t  ")
            self.assertEqual(captured_urls[1], "https://api.dos.ai/v1/law/catalog")

            q_160 = "b" * CATALOG_QUERY_MAX_LENGTH
            await client.browse_catalog(q=f" {q_160} ")
            self.assertEqual(
                urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[2]).query),
                {"q": [q_160]},
            )

            calls_before_errors = len(captured_urls)
            with self.assertRaisesRegex(ValueError, "160"):
                await client.browse_catalog(q="b" * (CATALOG_QUERY_MAX_LENGTH + 1))
            with self.assertRaisesRegex(ValueError, "string"):
                await client.browse_catalog(q=42)  # type: ignore[arg-type]
            self.assertEqual(len(captured_urls), calls_before_errors)

    async def test_browse_catalog_retries_429_503_and_handles_400(self) -> None:
        async_sleeps: list[float] = []
        attempts = 0

        async def fake_async_sleep(delay: float) -> None:
            async_sleeps.append(delay)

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

        async with AsyncDosLawClient(
            "dos_sk_async_retry",
            max_retries=2,
            retry_base_delay=0.25,
            retry_max_delay=5.0,
            async_sleep=fake_async_sleep,
            transport=retry_transport,
        ) as client:
            res = await client.browse_catalog(domain="tax")
        self.assertEqual(res["pagination"]["total_items"], 0)
        self.assertEqual(attempts, 3)
        self.assertEqual(async_sleeps, [1.0, 0.5])

        err_attempts = 0
        err_sleeps: list[float] = []

        async def fake_err_sleep(delay: float) -> None:
            err_sleeps.append(delay)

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
                headers={"content-type": "application/json", "X-Request-Id": "req-async-cat-400"},
                body=json.dumps(
                    {
                        "error": {
                            "type": "invalid_request_error",
                            "code": "INVALID_DATE_RANGE",
                            "message": "Invalid year query parameter",
                        }
                    }
                ).encode("utf-8"),
            )

        async with AsyncDosLawClient(
            "dos_sk_async_err",
            max_retries=2,
            async_sleep=fake_err_sleep,
            transport=err_400_transport,
        ) as err_client:
            with self.assertRaises(DosLawApiError) as ctx:
                await err_client.browse_catalog(year=1800)
        self.assertEqual(ctx.exception.status, 400)
        self.assertEqual(ctx.exception.code, "INVALID_DATE_RANGE")
        self.assertEqual(ctx.exception.error_type, "invalid_request_error")
        self.assertEqual(ctx.exception.request_id, "req-async-cat-400")
        self.assertEqual(err_attempts, 1)
        self.assertEqual(err_sleeps, [])

    async def test_ai_disabled_error_code_and_get_law_as_of_locale(self) -> None:
        self.assertIn("AI_DISABLED", get_args(LawErrorCode))
        self.assertEqual(get_args(LegalLocale), ("vi", "en"))

        def error_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=403,
                headers={"content-type": "application/json", "X-Request-Id": "req-async-ai-disabled"},
                body=json.dumps(
                    {
                        "error": {
                            "type": "permission_error",
                            "code": "AI_DISABLED",
                            "message": "AI locale rendering disabled.",
                        }
                    }
                ).encode("utf-8"),
            )

        async with AsyncDosLawClient(
            "dos_sk_async", max_retries=0, transport=error_transport
        ) as err_client:
            with self.assertRaises(DosLawApiError) as ctx:
                await err_client.get_law_as_of(
                    doc_uri="vn/nd/2020/123-nd-cp",
                    as_of_date="2025-12-31",
                    locale="en",
                )
        self.assertEqual(ctx.exception.status, 403)
        self.assertEqual(ctx.exception.code, "AI_DISABLED")
        self.assertEqual(ctx.exception.request_id, "req-async-ai-disabled")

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

        async with AsyncDosLawClient("dos_sk_async", transport=ok_transport) as client:
            await client.get_law_as_of(
                doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale="vi"
            )
            await client.get_law_as_of(
                doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale="en"
            )
            await client.get_law_as_of(
                doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31"
            )
            await client.get_law_as_of(
                doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale=None
            )

        self.assertEqual(
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[0]).query)["locale"],
            ["vi"],
        )
        self.assertEqual(
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[1]).query)["locale"],
            ["en"],
        )
        self.assertNotIn(
            "locale",
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[2]).query),
        )
        self.assertNotIn(
            "locale",
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[3]).query),
        )

    async def test_jurisdiction_filters_validation_and_responses(self) -> None:
        captured: list[tuple[str, str, dict[str, Any] | None]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            captured.append((method, url, parsed_body))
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
                            "excerpt": "Quy định tại Thành phố Hồ Chí Minh.",
                            "official_url": "https://vbpl.vn/hcm/Pages/vbpq-toanvan.aspx?ItemID=1",
                            "related_modifications": [],
                            "jurisdiction_scope": "provincial",
                            "province_code": "ho-chi-minh",
                            "province_name": "Thành phố Hồ Chí Minh",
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
                    "counts_by_scope": [
                        {"key": "provincial", "label": "Địa phương", "count": 0}
                    ],
                    "counts_by_province": [],
                },
                "as_of_date": "2026-12-13",
            }
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(catalog_res).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_async", transport=transport) as client:
            with self.assertRaisesRegex(
                ValueError, 'province filter cannot be combined with scope="central".'
            ):
                await client.search_laws(
                    query="thuế", scope="central", province="ho-chi-minh"
                )
            with self.assertRaisesRegex(
                ValueError, 'province filter cannot be combined with scope="central".'
            ):
                await client.browse_catalog(scope="central", province="ha-noi")
            self.assertEqual(captured, [])

            pack = await client.search_laws(
                query="phí", scope="provincial", province="ho-chi-minh"
            )
            self.assertEqual(
                captured[0][2],
                {"query": "phí", "scope": "provincial", "province": "ho-chi-minh"},
            )
            self.assertEqual(pack["evidence"][0]["province_code"], "ho-chi-minh")

            cat = await client.browse_catalog(scope="central", province="")
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(captured[1][1]).query)
            self.assertEqual(qs, {"scope": ["central"]})
            self.assertEqual(
                cat["facets"]["counts_by_scope"][0]["key"], "provincial"
            )

    async def test_search_laws_advanced_filters(self) -> None:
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

        async with AsyncDosLawClient("dos_sk_async", transport=transport) as client:
            with self.assertRaisesRegex(
                ValueError, 'province filter cannot be combined with scope="central".'
            ):
                await client.search_laws(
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

            await client.search_laws(
                query="hóa đơn",
                doc_type="nghi_dinh",
                status="effective",
                issuer="  Bộ Tài chính  ",
                year=2020,
                search_in="content",
            )
            await client.search_laws(
                query="hóa đơn",
                doc_type="",
                status="  ",
                issuer="   ",
                year=None,
                search_in=" ",
            )

        self.assertEqual(
            captured_bodies[0],
            {
                "query": "hóa đơn",
                "doc_type": "nghi_dinh",
                "status": "effective",
                "issuer": "Bộ Tài chính",
                "year": 2020,
                "search_in": "content",
            },
        )
        self.assertEqual(captured_bodies[1], {"query": "hóa đơn"})


class AsyncDosLawMcpClientTests(unittest.IsolatedAsyncioTestCase):
    async def test_handshake_all_11_wrappers_and_concurrent_gather(self) -> None:
        requests: list[dict[str, Any]] = []
        lock = threading.Lock()

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            with lock:
                requests.append({"headers": dict(headers), "body": payload})
            if payload["method"] == "initialize":
                return HttpResponse(
                    status=200,
                    headers={
                        "content-type": "application/json",
                        "mcp-session-id": "sess-async-001",
                    },
                    body=json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": payload["id"],
                            "result": {"protocolVersion": MCP_PROTOCOL_VERSION},
                        }
                    ).encode("utf-8"),
                )
            if payload["method"] == "notifications/initialized":
                return HttpResponse(status=202, headers={}, body=b"")
            if payload["method"] == "tools/list":
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": payload["id"],
                            "result": {"tools": [{"name": "search_laws"}]},
                        }
                    ).encode("utf-8"),
                )
            if payload["method"] == "tools/call":
                tool_name = payload["params"]["name"]
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": payload["id"],
                            "result": {"tool": tool_name},
                        }
                    ).encode("utf-8"),
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {}}
                ).encode("utf-8"),
            )

        async with AsyncDosLawMcpClient("dos_sk_mcp", transport=transport) as mcp:
            init = await mcp.initialize()
            self.assertEqual(init["protocolVersion"], MCP_PROTOCOL_VERSION)
            self.assertEqual(
                requests[0]["body"]["params"]["clientInfo"],
                {"name": "dos-law", "version": "0.56.0"},
            )
            pong, listed = await asyncio.gather(mcp.ping(), mcp.list_tools())
            self.assertEqual(pong, {})
            self.assertEqual(listed["tools"][0]["name"], "search_laws")

            results = await asyncio.gather(
                mcp.search_laws(query="hóa đơn", domains=["tax"], limit=5),
                mcp.get_article(node_uri="vn/nd/2020/123-nd-cp/art-10"),
                mcp.get_law_as_of(
                    doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31"
                ),
                mcp.check_effectiveness(
                    doc_uri_or_node_uri="vn/nd/2020/123-nd-cp",
                    as_of_date="2025-12-31",
                ),
                mcp.compare_versions(
                    node_uri="vn/nd/2020/123-nd-cp/art-10",
                    date_a="2025-01-01",
                    date_b="2026-07-01",
                ),
                mcp.get_related_laws(doc_uri="vn/nd/2020/123-nd-cp", depth=2),
                mcp.get_recent_changes(since_date="2026-01-01", domains=["tax"]),
                mcp.get_wiki_topic(slug_or_query="hoa-don-dien-tu"),
                mcp.verify_citation(
                    claim_text="claim", cited_doc_number="123/2020/ND-CP"
                ),
                mcp.check_obligations(
                    entity_profile={"entity_type": "sme"}, period_ym="2026-07"
                ),
                mcp.subscribe_changes(
                    domains=["tax"], webhook_url="https://example.com/hook"
                ),
            )

        self.assertEqual(
            [r["tool"] for r in results],
            [
                "search_laws",
                "get_article",
                "get_law_as_of",
                "check_effectiveness",
                "compare_versions",
                "get_related_laws",
                "get_recent_changes",
                "get_wiki_topic",
                "verify_citation",
                "check_obligations",
                "subscribe_changes",
            ],
        )
        # Verify notification + session propagation + unique JSON-RPC IDs across gather
        self.assertEqual(requests[1]["body"]["method"], "notifications/initialized")
        self.assertEqual(requests[1]["headers"]["Mcp-Session-Id"], "sess-async-001")
        rpc_ids = [r["body"]["id"] for r in requests if "id" in r["body"]]
        self.assertEqual(len(rpc_ids), len(set(rpc_ids)))
        self.assertEqual(len(rpc_ids), 14)

    async def test_sse_error_and_retry_semantics(self) -> None:
        sse = (
            "event: message\n"
            'data: {"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"search_laws"}]}}\n\n'
        ).encode("utf-8")

        def sse_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=200,
                headers={"content-type": "text/event-stream"},
                body=sse,
            )

        mcp_sse = AsyncDosLawMcpClient("dos_sk_sse", transport=sse_transport)
        res = await mcp_sse.list_tools()
        self.assertEqual(res["tools"][0]["name"], "search_laws")

        def err_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            return HttpResponse(
                status=400,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "error": {"code": -32602, "message": "Unknown MCP tool"},
                    }
                ).encode("utf-8"),
            )

        mcp_err = AsyncDosLawMcpClient("dos_sk_err", transport=err_transport)
        with self.assertRaises(DosLawMcpError) as ctx:
            await mcp_err.call_tool("unknown_tool", {})
        self.assertEqual(ctx.exception.code, -32602)

        sleeps: list[float] = []
        read_attempts = 0

        def read_retry_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal read_attempts
            read_attempts += 1
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            if read_attempts == 1:
                return HttpResponse(
                    status=503, headers={}, body=b"temporarily unavailable"
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": payload["id"],
                        "result": {"tools": [{"name": "search_laws"}]},
                    }
                ).encode("utf-8"),
            )

        mcp_read = AsyncDosLawMcpClient(
            "dos_sk_retry",
            max_retries=2,
            retry_base_delay=0.25,
            sleep=sleeps.append,
            transport=read_retry_transport,
        )
        retried = await mcp_read.list_tools()
        self.assertEqual(len(retried["tools"]), 1)
        self.assertEqual(read_attempts, 2)
        self.assertEqual(sleeps, [0.25])

        write_attempts = 0
        write_sleeps: list[float] = []

        def write_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal write_attempts
            write_attempts += 1
            return HttpResponse(
                status=503, headers={}, body=b"temporarily unavailable"
            )

        mcp_write = AsyncDosLawMcpClient(
            "dos_sk_retry",
            max_retries=2,
            sleep=write_sleeps.append,
            transport=write_transport,
        )
        with self.assertRaises(RuntimeError):
            await mcp_write.subscribe_changes(
                domains=["tax"], webhook_url="https://example.com/hook"
            )
        self.assertEqual(write_attempts, 1)
        self.assertEqual(write_sleeps, [])

    async def test_get_law_as_of_forwards_optional_locale(self) -> None:
        tool_args: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            tool_args.append(payload["params"]["arguments"])
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"content": []}}
                ).encode("utf-8"),
            )

        async with AsyncDosLawMcpClient("dos_sk_mcp", transport=transport) as mcp:
            await mcp.get_law_as_of(
                doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31", locale="en"
            )
            await mcp.get_law_as_of(
                doc_uri="vn/nd/2020/123-nd-cp", as_of_date="2025-12-31"
            )

        self.assertEqual(
            tool_args[0],
            {"doc_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31", "locale": "en"},
        )
        self.assertEqual(
            tool_args[1],
            {"doc_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31"},
        )
        self.assertNotIn("locale", tool_args[1])

    async def test_search_laws_forwards_and_validates_jurisdiction_filters(
        self,
    ) -> None:
        tool_args: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            tool_args.append(payload["params"]["arguments"])
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"content": []}}
                ).encode("utf-8"),
            )

        async with AsyncDosLawMcpClient("dos_sk_mcp", transport=transport) as mcp:
            with self.assertRaisesRegex(
                ValueError, 'province filter cannot be combined with scope="central".'
            ):
                await mcp.search_laws(
                    query="hóa đơn", scope="central", province="ha-noi"
                )
            self.assertEqual(tool_args, [])

            await mcp.search_laws(
                query="hóa đơn", scope="provincial", province="da-nang"
            )
            await mcp.search_laws(query="hóa đơn", scope="central", province="")

        self.assertEqual(
            tool_args[0],
            {"query": "hóa đơn", "scope": "provincial", "province": "da-nang"},
        )
        self.assertEqual(
            tool_args[1],
            {"query": "hóa đơn", "scope": "central"},
        )

    async def test_search_laws_forwards_advanced_filters_and_omits_empty(self) -> None:
        tool_args: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            tool_args.append(payload["params"]["arguments"])
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {"content": []}}
                ).encode("utf-8"),
            )

        async with AsyncDosLawMcpClient("dos_sk_mcp", transport=transport) as mcp:
            with self.assertRaisesRegex(
                ValueError, 'province filter cannot be combined with scope="central".'
            ):
                await mcp.search_laws(
                    query="thuế",
                    scope="central",
                    province="ha-noi",
                    doc_type="luat",
                    year=2019,
                )
            self.assertEqual(tool_args, [])

            await mcp.search_laws(
                query="thuế",
                doc_type="luat",
                status="amended",
                issuer="  Quốc hội ",
                year=2019,
                search_in="number",
            )
            await mcp.search_laws(
                query="thuế",
                doc_type="  ",
                status="",
                issuer="   ",
                year=None,
                search_in="",
            )

        self.assertEqual(
            tool_args[0],
            {
                "query": "thuế",
                "doc_type": "luat",
                "status": "amended",
                "issuer": "Quốc hội",
                "year": 2019,
                "search_in": "number",
            },
        )
        self.assertEqual(tool_args[1], {"query": "thuế"})

    async def test_resets_session_before_initialize_and_on_404_ignoring_stale_responses(
        self,
    ) -> None:
        seen_sessions: dict[int, str | None] = {}
        stale_started = asyncio.Event()
        release_stale = asyncio.Event()
        init_count = 0

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            nonlocal init_count
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            if payload["method"] == "notifications/initialized":
                return HttpResponse(status=202, headers={}, body=b"")
            req_id = payload["id"]
            seen_sessions[req_id] = headers.get("Mcp-Session-Id")
            response_headers = {"content-type": "application/json"}
            if payload["method"] == "initialize":
                init_count += 1
                response_headers["mcp-session-id"] = f"sess-{init_count}"
            elif req_id == 2:
                stale_started.set()
                await release_stale.wait()
                response_headers["mcp-session-id"] = "sess-1"
            elif req_id == 3:
                return HttpResponse(
                    status=404,
                    headers={"mcp-session-id": "sess-1"},
                    body=b"session expired",
                )
            return HttpResponse(
                status=200,
                headers=response_headers,
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req_id, "result": {}}
                ).encode("utf-8"),
            )

        mcp = AsyncDosLawMcpClient("dos_sk_test_key", transport=transport)
        await mcp.initialize()  # id: 1
        stale_task = asyncio.create_task(mcp.ping())  # id: 2
        await asyncio.wait_for(stale_started.wait(), timeout=2.0)
        with self.assertRaisesRegex(RuntimeError, "MCP HTTP 404"):
            await mcp.ping()  # id: 3 clears sess-1
        release_stale.set()
        await asyncio.wait_for(stale_task, timeout=2.0)

        await mcp.ping()  # id: 4 must not revive sess-1 from the stale response
        await mcp.initialize()  # id: 5 stores sess-2
        await mcp.ping()  # id: 6
        await mcp.initialize()  # id: 7 must not send sess-2

        self.assertEqual(
            seen_sessions,
            {1: None, 2: "sess-1", 3: "sess-1", 4: None, 5: None, 6: "sess-2", 7: None},
        )

    async def test_notification_404_resets_session(self) -> None:
        seen_sessions: list[tuple[str, str | None]] = []

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            seen_sessions.append((payload["method"], headers.get("Mcp-Session-Id")))
            if payload["method"] == "notifications/initialized":
                return HttpResponse(
                    status=404, headers={"mcp-session-id": "sess-1"}, body=b"expired"
                )
            response_headers = {"content-type": "application/json"}
            if payload["method"] == "initialize":
                response_headers["mcp-session-id"] = "sess-1"
            return HttpResponse(
                status=200,
                headers=response_headers,
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload["id"], "result": {}}
                ).encode("utf-8"),
            )

        mcp = AsyncDosLawMcpClient("dos_sk_test_key", transport=transport)
        with self.assertRaisesRegex(RuntimeError, "MCP notification HTTP 404"):
            await mcp.initialize()
        await mcp.ping()

        self.assertEqual(
            seen_sessions,
            [
                ("initialize", None),
                ("notifications/initialized", "sess-1"),
                ("ping", None),
            ],
        )

    async def test_older_initialize_retry_does_not_reset_newer_session(self) -> None:
        seen_sessions: list[tuple[int, str | None]] = []
        backoff_started = asyncio.Event()
        release_retry = asyncio.Event()

        async def async_sleep(_delay: float) -> None:
            backoff_started.set()
            await release_retry.wait()

        async def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            assert body is not None
            payload = json.loads(body.decode("utf-8"))
            if payload["method"] == "notifications/initialized":
                return HttpResponse(status=202, headers={}, body=b"")
            req_id = payload["id"]
            seen_sessions.append((req_id, headers.get("Mcp-Session-Id")))
            if req_id == 1:
                return HttpResponse(
                    status=503, headers={"mcp-session-id": "sess-A"}, body=b"busy"
                )
            return HttpResponse(
                status=200,
                headers={
                    "content-type": "application/json",
                    "mcp-session-id": "sess-B",
                },
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": req_id, "result": {}}
                ).encode("utf-8"),
            )

        mcp = AsyncDosLawMcpClient(
            "dos_sk_test_key",
            max_retries=1,
            async_sleep=async_sleep,
            transport=transport,
        )
        init_a = asyncio.create_task(mcp.initialize())  # id: 1
        await asyncio.wait_for(backoff_started.wait(), timeout=2.0)
        await mcp.initialize()  # id: 2 stores sess-B
        release_retry.set()
        with self.assertRaisesRegex(RuntimeError, "MCP HTTP 503"):
            await asyncio.wait_for(init_a, timeout=2.0)
        await mcp.ping()  # id: 3 must still carry sess-B

        self.assertEqual(
            seen_sessions, [(1, None), (2, None), (1, None), (3, "sess-B")]
        )


class AsyncExecuteLawToolTests(unittest.IsolatedAsyncioTestCase):
    async def test_executes_all_11_tools_filters_and_strips_tenant_org_id(self) -> None:
        calls: list[tuple[str, str, dict[str, Any] | None]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed_url = urllib.parse.urlparse(url)
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            calls.append((method, parsed_url.path, parsed_body))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        client = AsyncDosLawClient("dos_sk_agent", transport=transport)

        await async_execute_law_tool(client, "search_laws", {"query": "hóa đơn"})
        await async_execute_law_tool(
            client, "get_article", {"node_uri": "vn/nd/2020/123-nd-cp/art-10"}
        )
        await async_execute_law_tool(
            client,
            "get_law_as_of",
            {"doc_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31"},
        )
        await async_execute_law_tool(
            client,
            "check_effectiveness",
            {"doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31"},
        )
        await async_execute_law_tool(
            client,
            "compare_versions",
            {
                "node_uri": "vn/nd/2020/123-nd-cp/art-10",
                "date_a": "2025-01-01",
                "date_b": "2026-07-01",
            },
        )
        await async_execute_law_tool(
            client, "get_related_laws", {"doc_uri": "vn/nd/2020/123-nd-cp"}
        )
        await async_execute_law_tool(
            client, "get_recent_changes", {"since_date": "2026-01-01"}
        )
        await async_execute_law_tool(
            client, "get_wiki_topic", {"slug_or_query": "hoa-don-dien-tu"}
        )
        await async_execute_law_tool(
            client,
            "verify_citation",
            {"claim_text": "claim", "cited_doc_number": "123/2020/ND-CP"},
        )
        await async_execute_law_tool(
            client,
            "check_obligations",
            {"entity_profile": {"entity_type": "sme"}, "period_ym": "2026-07"},
        )
        await async_execute_law_tool(
            client,
            "subscribe_changes",
            {
                "domains": ["tax"],
                "webhook_url": "https://example.com/hook",
                "tenant_org_id": "must-be-stripped",
            },
        )

        self.assertEqual(len(calls), 11)
        self.assertNotIn("tenant_org_id", calls[10][2] or {})

        with self.assertRaises(ValueError):
            await async_execute_law_tool(
                client,
                "check_obligations",
                {"entity_profile": {"entity_type": "sme"}, "period_ym": "2026-07"},
                include_paid=False,
            )
        with self.assertRaises(ValueError):
            await async_execute_law_tool(
                client,
                "subscribe_changes",
                {"domains": ["tax"], "webhook_url": "https://example.com/hook"},
                read_only_only=True,
            )
        with self.assertRaises(ValueError):
            await async_execute_law_tool(
                client,
                "get_article",
                {"node_uri": "vn/nd/2020/123-nd-cp/art-10"},
                names=["search_laws"],
            )
        with self.assertRaises(ValueError):
            await async_execute_law_tool(client, "unknown_tool", {})

    async def test_async_execute_law_tool_get_law_as_of_locale(self) -> None:
        captured_urls: list[str] = []

        def transport(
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
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_agent", transport=transport) as client:
            await async_execute_law_tool(
                client,
                "get_law_as_of",
                {
                    "doc_uri": "vn/nd/2020/123-nd-cp",
                    "as_of_date": "2025-12-31",
                    "locale": "vi",
                },
            )
            await async_execute_law_tool(
                client,
                "get_law_as_of",
                {"doc_uri": "vn/nd/2020/123-nd-cp", "as_of_date": "2025-12-31"},
            )

        self.assertEqual(
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[0]).query)["locale"],
            ["vi"],
        )
        self.assertNotIn(
            "locale",
            urllib.parse.parse_qs(urllib.parse.urlparse(captured_urls[1]).query),
        )

    async def test_async_execute_law_tool_search_laws_jurisdiction_filters(
        self,
    ) -> None:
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
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_agent", transport=transport) as client:
            with self.assertRaisesRegex(
                ValueError, 'province filter cannot be combined with scope="central".'
            ):
                await async_execute_law_tool(
                    client,
                    "search_laws",
                    {"query": "thuế", "scope": "central", "province": "ha-noi"},
                )
            self.assertEqual(captured_bodies, [])

            await async_execute_law_tool(
                client,
                "search_laws",
                {"query": "thuế", "scope": "all", "province": "ha-tay"},
            )

        self.assertEqual(
            captured_bodies[0],
            {"query": "thuế", "scope": "all", "province": "ha-tay"},
        )

    async def test_async_execute_law_tool_search_laws_advanced_filters(self) -> None:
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
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_agent", transport=transport) as client:
            with self.assertRaisesRegex(
                ValueError, 'province filter cannot be combined with scope="central".'
            ):
                await async_execute_law_tool(
                    client,
                    "search_laws",
                    {
                        "query": "thuế",
                        "scope": "central",
                        "province": "ha-noi",
                        "doc_type": "nd",
                    },
                )
            self.assertEqual(captured_bodies, [])

            await async_execute_law_tool(
                client,
                "search_laws",
                {
                    "query": "thuế",
                    "doc_type": "thong_tu",
                    "status": "effective",
                    "issuer": "  Bộ Tài chính  ",
                    "year": 2021,
                    "search_in": "all",
                },
            )
            await async_execute_law_tool(
                client,
                "search_laws",
                {
                    "query": "thuế",
                    "doc_type": "",
                    "status": " ",
                    "issuer": "   ",
                    "year": None,
                    "search_in": "",
                },
            )

        self.assertEqual(
            captured_bodies[0],
            {
                "query": "thuế",
                "doc_type": "thong_tu",
                "status": "effective",
                "issuer": "Bộ Tài chính",
                "year": 2021,
                "search_in": "all",
            },
        )
        self.assertEqual(captured_bodies[1], {"query": "thuế"})

    async def test_unified_defaults_and_trailing_slash_base_url(self) -> None:
        self.assertEqual(DEFAULT_BASE_URL, "https://api.dos.ai/v1/law")
        self.assertEqual(DEFAULT_MCP_URL, "https://api.dos.ai/mcp/law")
        self.assertEqual(DEFAULT_MCP_ENDPOINT, "https://api.dos.ai/mcp/law")

        seen_rest_urls: list[str] = []
        seen_mcp_urls: list[str] = []

        def rest_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            seen_rest_urls.append(url)
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        def mcp_transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            seen_mcp_urls.append(url)
            payload = json.loads((body or b"{}").decode("utf-8"))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"jsonrpc": "2.0", "id": payload.get("id"), "result": {}}
                ).encode("utf-8"),
            )

        async with AsyncDosLawClient(
            "dos_sk_async",
            base_url="https://api.dos.ai/v1/law/",
            transport=rest_transport,
        ) as prod:
            await prod.search_laws(query="thuế")
            await prod.get_openapi_spec()

        async with AsyncDosLawClient(
            "dos_sk_async",
            base_url="https://beta-api.dos.ai/v1/law///",
            transport=rest_transport,
        ) as beta:
            await beta.browse_catalog(domain="tax")

        async with AsyncDosLawMcpClient("dos_sk_mcp", transport=mcp_transport) as mcp:
            await mcp.ping()

        self.assertEqual(
            seen_rest_urls,
            [
                "https://api.dos.ai/v1/law/search",
                "https://api.dos.ai/v1/law/openapi.json",
                "https://beta-api.dos.ai/v1/law/catalog?domain=tax",
            ],
        )
        self.assertEqual(seen_mcp_urls, ["https://api.dos.ai/mcp/law"])

    async def test_loopback_default_transport_rest_and_mcp(self) -> None:
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                return None

            def do_GET(self) -> None:
                if self.path == "/openapi.json":
                    body = json.dumps({"openapi": "3.1.0"}).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                self.send_response(404)
                self.end_headers()

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                if self.path == "/mcp" and payload.get("method") == "ping":
                    body = json.dumps(
                        {"jsonrpc": "2.0", "id": payload["id"], "result": {"ok": True}}
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                self.send_response(404)
                self.end_headers()

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = server.server_address[1]
        thread = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True
        )
        thread.start()
        try:
            async with (
                AsyncDosLawClient(
                    "dos_sk_loopback", base_url=f"http://127.0.0.1:{port}"
                ) as rest,
                AsyncDosLawMcpClient(
                    "dos_sk_loopback", endpoint=f"http://127.0.0.1:{port}/mcp"
                ) as mcp,
            ):
                spec, pong = await asyncio.gather(rest.get_openapi_spec(), mcp.ping())
            self.assertEqual(spec["openapi"], "3.1.0")
            self.assertEqual(pong, {"ok": True})
        finally:
            await asyncio.to_thread(server.shutdown)
            server.server_close()
            thread.join(timeout=2.0)

    async def test_async_execute_law_tool_templates_dispatch(self) -> None:
        seen_paths: list[tuple[str, str]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            parsed = urllib.parse.urlparse(url)
            seen_paths.append((method, parsed.path))
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps({"ok": True}).encode("utf-8"),
            )

        async with AsyncDosLawClient("dos_sk_async_tpl", transport=transport) as client:
            await async_execute_law_tool(
                client,
                "search_templates",
                {"q": "đăng ký doanh nghiệp", "source_type": "procedure", "limit": 5},
            )
            await async_execute_law_tool(
                client,
                "get_template",
                {"id": "proc:1.000123-mau-01", "as_of_date": "2026-07-01"},
            )

        self.assertEqual(
            seen_paths,
            [
                ("GET", "/v1/law/templates"),
                ("GET", "/v1/law/templates/proc%3A1.000123-mau-01"),
            ],
        )


if __name__ == "__main__":
    unittest.main()
