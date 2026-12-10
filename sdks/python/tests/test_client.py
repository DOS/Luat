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
                        "signing_secret": "whsec_generated",
                        "domains": ["tax"],
                        "webhook_url": "https://example.com/hook",
                        "status": "active",
                    }
                ).encode("utf-8"),
            )

        client = DosLawClient("dos_sk_test_key", transport=transport)
        client.subscribe_changes(
            domains=["tax"], webhook_url="https://example.com/hook"
        )
        self.assertNotIn("tenant_org_id", captured_body)
        self.assertEqual(captured_body["domains"], ["tax"])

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
