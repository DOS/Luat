import json
import unittest
from typing import Any, Mapping

from dos_law_sdk import DosLawApiError, DosLawClient, HttpResponse


class DosLawClientTests(unittest.TestCase):
    def test_search_laws_sends_bearer_and_json_body(self) -> None:
        captured: dict[str, Any] = {}

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            captured["method"] = method
            captured["url"] = url
            captured["headers"] = dict(headers)
            captured["body"] = json.loads(body.decode("utf-8")) if body else None
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {
                        "query_as_of_date": "2025-12-31",
                        "answer_mode": "knowledge",
                        "confidence": "high",
                        "evidence": [],
                        "wiki_context": [],
                        "warnings": [],
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        pack = client.search_laws(
            query="hóa đơn điện tử", domains=["tax"], as_of_date="2025-12-31"
        )
        self.assertEqual(pack["confidence"], "high")
        self.assertEqual(captured["url"], "https://law.dos.ai/v1/laws/search")
        self.assertEqual(
            captured["headers"]["Authorization"], "Bearer dos_sk_test_key"
        )

    def test_canonical_post_effectiveness_and_compliance_obligations(self) -> None:
        calls: list[dict[str, Any]] = []

        def transport(
            method: str,
            url: str,
            headers: Mapping[str, str],
            body: bytes | None,
            timeout: float,
        ) -> HttpResponse:
            calls.append(
                {
                    "method": method,
                    "url": url,
                    "body": json.loads(body.decode("utf-8")) if body else None,
                }
            )
            if url.endswith("/v1/laws/effectiveness"):
                return HttpResponse(
                    status=200,
                    headers={"content-type": "application/json"},
                    body=json.dumps(
                        {
                            "uri": "vn/nd/2020/123-nd-cp/art-10/cl-2",
                            "as_of_date": "2025-12-31",
                            "effectiveness_status": "effective",
                            "valid_range": ["2022-07-01", "2026-07-01"],
                            "modifying_edges": [],
                            "warnings": [],
                        }
                    ).encode("utf-8"),
                )
            return HttpResponse(
                status=200,
                headers={"content-type": "application/json"},
                body=json.dumps(
                    {"period_ym": "2026-07", "obligations": [], "warnings": []}
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        eff = client.check_effectiveness(
            doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
            as_of_date="2025-12-31",
        )
        self.assertEqual(eff["effectiveness_status"], "effective")

        ob = client.check_obligations(
            entity_profile={"entity_type": "sme", "tax_method": "deduction"},
            period_ym="2026-07",
        )
        self.assertEqual(ob["period_ym"], "2026-07")
        self.assertEqual(calls[0]["url"], "https://law.dos.ai/v1/laws/effectiveness")
        self.assertEqual(calls[0]["method"], "POST")
        self.assertEqual(
            calls[1]["url"], "https://law.dos.ai/v1/compliance/obligations"
        )
        self.assertEqual(calls[1]["method"], "POST")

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


if __name__ == "__main__":
    unittest.main()
