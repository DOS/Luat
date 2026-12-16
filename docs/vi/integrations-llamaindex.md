# Hướng dẫn tích hợp LlamaIndex (`dos-law` Async & MCP)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../integrations/llamaindex.md)

Tích hợp **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) vào **LlamaIndex** bằng `AsyncDosLawClient` và `async_execute_law_tool` của SDK Python `dos-law` cho luồng hỏi đáp pháp luật theo thời điểm (*point-in-time*) kết hợp kiểm chứng trích dẫn bất đồng bộ.

## 1. Template Async `FunctionTool` không phụ thuộc ngoài (`examples/python/integration_llamaindex.py`)

[`examples/python/integration_llamaindex.py`](../../examples/python/integration_llamaindex.py) chuyển đổi `dos_law.get_law_tool_definitions` và `dos_law.async_execute_law_tool` thành các công cụ bất đồng bộ tương thích `LlamaIndex FunctionTool` (`LlamaIndexLawTool`), tự động nâng cấp lên `llama_index.core.tools.FunctionTool` kèm `fn_schema` Pydantic khi bạn cài `llama-index-core`.

Chạy thử ngay với cờ `--offline` (hoặc `DOS_OFFLINE=1`, không cần cài thư viện ngoài hay API key) hoặc chạy trực tiếp với `https://api.dos.ai/v1/law`:

```bash
# Chạy chế độ --offline (chỉ dùng Python 3.11+ stdlib + dos-law)
PYTHONPATH=sdks/python/src python3 examples/python/integration_llamaindex.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_llamaindex.py
```

## 2. Luồng Hỏi đáp Point-in-Time + Kiểm chứng Trích dẫn Song song

Dùng `AsyncDosLawClient` và `async_execute_law_tool` trong các hàm async có khai báo kiểu tham số rõ ràng (để `FunctionTool.from_defaults` suy luận schema chính xác) nhằm truy vấn đúng mốc `as_of_date`, chủ động từ chối khi `insufficient_evidence`, và gọi song song `get_article`, `check_effectiveness` cùng `verify_citation` qua `asyncio.gather`:

```python
import asyncio
import json
import os
from llama_index.core.tools import FunctionTool
from dos_law import AsyncDosLawClient, async_execute_law_tool


def build_typed_tools(client: AsyncDosLawClient) -> list[FunctionTool]:
    async def search_laws(
        query: str,
        as_of_date: str | None = None,
        domains: list[str] | None = None,
        min_tier: str = "silver",
        limit: int = 3,
    ) -> str:
        """Tìm kiếm quy định pháp luật Việt Nam trả về EvidencePack."""
        pack = await async_execute_law_tool(
            client,
            "search_laws",
            {
                "query": query,
                "as_of_date": as_of_date,
                "domains": domains,
                "min_tier": min_tier,
                "limit": limit,
            },
            include_paid=False,
            read_only_only=True,
        )
        if pack.get("confidence") == "insufficient_evidence":
            return json.dumps(
                {
                    "abstain": True,
                    "confidence": "insufficient_evidence",
                    "warnings": pack.get("warnings", []),
                },
                ensure_ascii=False,
            )
        return json.dumps(pack, ensure_ascii=False)

    async def get_article(node_uri: str, as_of_date: str | None = None) -> str:
        """Lấy breadcrumbs và evidence_pack của điều khoản theo Canonical URI."""
        res = await async_execute_law_tool(
            client,
            "get_article",
            {"node_uri": node_uri, "as_of_date": as_of_date},
            include_paid=False,
            read_only_only=True,
        )
        return json.dumps(res, ensure_ascii=False)

    async def check_effectiveness(doc_uri_or_node_uri: str, as_of_date: str) -> str:
        """Kiểm tra hiệu lực tất định tại ngày as_of_date."""
        res = await async_execute_law_tool(
            client,
            "check_effectiveness",
            {"doc_uri_or_node_uri": doc_uri_or_node_uri, "as_of_date": as_of_date},
            include_paid=False,
            read_only_only=True,
        )
        return json.dumps(res, ensure_ascii=False)

    async def verify_citation(
        claim_text: str,
        cited_doc_number: str,
        cited_article: str | None = None,
        as_of_date: str | None = None,
    ) -> str:
        """Kiểm chứng sự tồn tại, hiệu lực và mức độ hậu thuẫn của trích dẫn."""
        res = await async_execute_law_tool(
            client,
            "verify_citation",
            {
                "claim_text": claim_text,
                "cited_doc_number": cited_doc_number,
                "cited_article": cited_article,
                "as_of_date": as_of_date,
            },
            include_paid=False,
            read_only_only=True,
        )
        return json.dumps(res, ensure_ascii=False)

    return [
        FunctionTool.from_defaults(async_fn=fn)
        for fn in (search_laws, get_article, check_effectiveness, verify_citation)
    ]


async def point_in_time_qa() -> None:
    async with AsyncDosLawClient(
        api_key=os.environ["DOS_API_KEY"],
        base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
    ) as client:
        tools = build_typed_tools(client)
        by_name = {t.metadata.name: t for t in tools}

        search_out = await by_name["search_laws"].acall(
            query="hóa đơn điện tử khởi tạo từ máy tính tiền",
            domains=["tax", "e-invoices"],
            as_of_date="2025-12-31",
            min_tier="silver",
            limit=3,
        )
        pack = json.loads(search_out.content)
        evidence = pack.get("evidence") or []
        if pack.get("abstain") or pack.get("confidence") == "insufficient_evidence" or not evidence:
            print("Từ chối trả lời: chưa đủ căn cứ pháp lý xác thực.")
            return

        top = evidence[0]
        article_out, eff_out, verify_out = await asyncio.gather(
            by_name["get_article"].acall(node_uri=top["node_uri"], as_of_date="2025-12-31"),
            by_name["check_effectiveness"].acall(
                doc_uri_or_node_uri=top["node_uri"], as_of_date="2025-12-31"
            ),
            by_name["verify_citation"].acall(
                claim_text=top["excerpt"],
                cited_doc_number=top["doc_number"],
                as_of_date="2025-12-31",
            ),
        )
        verify_data = json.loads(verify_out.content)
        if (
            verify_data.get("verdict") != "supported"
            or verify_data.get("citation_exists") is not True
            or verify_data.get("effective_on_date") is False
        ):
            raise RuntimeError(f"Kiểm chứng trích dẫn fail-closed: {verify_data.get('verdict')}")

        article_data = json.loads(article_out.content)
        article_items = (article_data.get("evidence_pack") or {}).get("evidence") or []
        excerpt = article_items[0]["excerpt"] if article_items else top["excerpt"]
        eff_data = json.loads(eff_out.content)
        print(eff_data.get("effectiveness_status"), verify_data["verdict"], excerpt)
```

Hoặc import trực tiếp `build_llamaindex_law_tools`, `async_verify_citations_guard` và `run_llamaindex_workflow` từ [`examples/python/integration_llamaindex.py`](../../examples/python/integration_llamaindex.py) để tự động sinh `fn_schema` Pydantic cho cả 9 công cụ Free chỉ đọc.

## 3. Kết nối trực tiếp qua Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)

Với các workflow LlamaIndex hỗ trợ MCP gốc, kết nối `AsyncDosLawMcpClient` (hoặc MCP client Streamable HTTP của LlamaIndex) tới `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`):

```python
import os
from dos_law import AsyncDosLawMcpClient


async def list_mcp_tools() -> None:
    async with AsyncDosLawMcpClient(
        api_key=os.environ["DOS_API_KEY"],
        endpoint="https://api.dos.ai/mcp/law",
    ) as mcp:
        await mcp.initialize()
        print(await mcp.list_tools())
```

## 4. Nguyên tắc an toàn 2 chế độ (`knowledge` vs `execution`)

Luôn tách biệt chính sách công cụ và kiểm chứng cho hai chế độ `knowledge` vs `execution`:

- **Chế độ `knowledge` (Hỏi đáp theo thời điểm, nghiên cứu pháp lý):**
  - Dùng `build_llamaindex_law_tools(client, include_paid=False, read_only_only=True)` để chỉ cấp 9 công cụ Free chỉ đọc.
  - Luôn truyền rõ `as_of_date` (`YYYY-MM-DD`), kiểm tra hiệu lực bằng `check_effectiveness` và chạy `verify_citation` (`validate_citation_verdict` / `async_verify_citations_guard`) trước khi trả lời.
  - Ghi đầy đủ `doc_number`, `node_uri`, `version_id`, `effectiveness_status` và `official_url`.
  - **Từ chối an toàn (abstain)** khi `confidence == "insufficient_evidence"` và **fail-closed** trừ khi `verify_citation` xác nhận `verdict == "supported"` (`citation_exists=True`, `effective_on_date` khác `False`).
- **Chế độ `execution` (Tính thuế, hạn kê khai, tác vụ tuân thủ):**
  - Chỉ tin cậy `check_obligations` (`include_paid=True`) với các quy tắc `status: "human_approved"` gắn tới `source_version_ids` chuẩn Gold.
  - Phải **fail-closed** và chuyển chuyên gia rà soát khi thiếu bằng chứng, dữ liệu cũ hoặc chỉ có nguồn Silver.
  - `tenant_org_id` luôn được gắn ở phía server từ `DOS_API_KEY`; `async_execute_law_tool` tự động loại bỏ `tenant_org_id` trên `subscribe_changes`.

## Tài liệu liên quan

- [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./integrations.md)
- [AI Agent & Framework Integration Guides (English)](../integrations/README.md)
- [Mẫu prompt chống bịa đặt trích dẫn](../integrations/citation-prompt-patterns.md)
- [Template LlamaIndex chạy được (`examples/python/integration_llamaindex.py`)](../../examples/python/integration_llamaindex.py)
- [Tài liệu Python SDK (`sdks/python/README.md`)](../../sdks/python/README.md)
