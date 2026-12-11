import json
import unittest
import urllib.parse
from typing import Any, Mapping

from dos_law_sdk import DosLawApiError, DosLawClient, HttpResponse


class DosLawClientTests(unittest.TestCase):
    def test_maps_all_17_canonical_rest_v1_routes_and_openapi(self) -> None:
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
                if method == "GET" and parsed.path == "/v1/annotations"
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
                ("POST", "/v1/laws/search"),
                ("GET", "/v1/laws/article"),
                ("GET", "/v1/laws/as-of"),
                ("POST", "/v1/laws/effectiveness"),
                ("POST", "/v1/laws/compare"),
                ("POST", "/v1/laws/related"),
                ("POST", "/v1/laws/recent-changes"),
                ("POST", "/v1/wiki/topics"),
                ("GET", "/v1/wiki/topics/hoa-don-dien-tu"),
                ("POST", "/v1/citations/verify"),
                ("POST", "/v1/compliance/obligations"),
                ("POST", "/v1/compliance/obligations"),
                ("GET", "/v1/watch/subscriptions"),
                ("DELETE", "/v1/watch/subscriptions/01950000-0000-7000-8000-000000000010"),
                ("POST", "/v1/feedback"),
                ("GET", "/v1/annotations"),
                ("POST", "/v1/annotations"),
                ("DELETE", "/v1/annotations/01950000-0000-7000-8000-000000000020"),
                ("GET", "/openapi.json"),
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


if __name__ == "__main__":
    unittest.main()
