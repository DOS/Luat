# Hướng dẫn tích hợp PydanticAI (`dos-law` Async & MCP)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../integrations/pydantic-ai.md)

Tích hợp **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) vào **PydanticAI** bằng `AsyncDosLawClient`, `async_execute_law_tool`, `RunContext` dependency injection và dataclass kết quả có kiểm chứng trích dẫn fail-closed.

## 1. Template Async `RunContext`/`Tool` không phụ thuộc ngoài (`examples/python/integration_pydantic_ai.py`)

[`examples/python/integration_pydantic_ai.py`](../../examples/python/integration_pydantic_ai.py) chuyển đổi `dos_law.get_law_tool_definitions` và `dos_law.async_execute_law_tool` thành các wrapper tương thích `RunContext`/`Tool(..., takes_ctx=True)` của PydanticAI (`PydanticAiLawTool`, `PydanticAiLawToolset`) cùng dataclass đầu ra chuẩn hóa (`StructuredLegalAnswer`), tự động nâng cấp lên `pydantic_ai.Tool` khi bạn đã cài `pydantic-ai`.

Chạy thử ngay với cờ `--offline` (hoặc `DOS_OFFLINE=1`, không cần cài thư viện ngoài hay API key) hoặc chạy trực tiếp với `https://api.dos.ai/v1/law`:

```bash
# Chạy chế độ --offline (chỉ dùng Python 3.11+ stdlib + dos-law)
PYTHONPATH=sdks/python/src python3 examples/python/integration_pydantic_ai.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_pydantic_ai.py
```

## 2. `RunContext[DosLawDeps]` + Đầu ra có cấu trúc + Output Guard Fail-Closed

Truyền `AsyncDosLawClient` qua `RunContext[DosLawDeps]`, ràng buộc `output_type=StructuredLegalAnswer` và fail-closed trừ khi `verify_citation` xác nhận `verdict == "supported"`, `citation_exists is True` và `effective_on_date` không phải `False`:

```python
import os
from pydantic_ai import Agent, ModelRetry, RunContext
from dos_law import AsyncDosLawClient
from examples.python.integration_pydantic_ai import (
    DosLawDeps,
    StructuredLegalAnswer,
    assert_structured_answer_grounded,
    async_verify_citations_guard,
    build_pydantic_ai_law_tools,
    extract_cited_article,
)

law_tools, _ = build_pydantic_ai_law_tools(
    include_paid=False,
    read_only_only=True,
)

legal_agent = Agent(
    "google-gla:gemini-2.5-flash",
    deps_type=DosLawDeps,
    output_type=StructuredLegalAnswer,
    tools=law_tools,
    instructions=(
        "Luôn gọi search_laws, get_article, check_effectiveness và verify_citation. "
        "Đặt abstained=True ngay khi confidence == 'insufficient_evidence'."
    ),
)


@legal_agent.output_validator
async def verify_structured_citations(
    ctx: RunContext[DosLawDeps],
    output: StructuredLegalAnswer,
) -> StructuredLegalAnswer:
    try:
        assert_structured_answer_grounded(output)
        if output.abstained:
            return output

        by_name = {t.name: t for t in law_tools}
        for citation in output.citations:
            await async_verify_citations_guard(
                by_name,
                ctx,
                claim_text=citation.excerpt,
                cited_doc_number=citation.doc_number,
                cited_article=extract_cited_article(citation.node_uri),
                as_of_date=output.as_of_date or ctx.deps.as_of_date,
            )
    except RuntimeError as exc:
        raise ModelRetry(str(exc)) from exc
    return output


async def run_verified_qa() -> StructuredLegalAnswer:
    async with AsyncDosLawClient(
        api_key=os.environ["DOS_API_KEY"],
        base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
    ) as client:
        deps = DosLawDeps(client=client, as_of_date="2025-12-31")
        result = await legal_agent.run(
            "Quy định hóa đơn điện tử khởi tạo từ máy tính tiền ngày 2025-12-31?",
            deps=deps,
        )
        return result.output
```

Hoặc gọi trực tiếp `run_pydantic_ai_workflow(client, mode="live")` từ [`examples/python/integration_pydantic_ai.py`](../../examples/python/integration_pydantic_ai.py) để chạy `search_laws` rồi thực thi song song (`asyncio.gather`) `get_article`, `check_effectiveness` và `async_verify_citations_guard`. (Khi import `examples.python.integration_pydantic_ai`, cần đưa thư mục gốc repo vào `PYTHONPATH`, ví dụ `PYTHONPATH=.:sdks/python/src`, hoặc copy module vào ứng dụng của bạn.)

## 3. Kết nối trực tiếp qua Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)

Kết nối trực tiếp PydanticAI tới máy chủ Streamable HTTP MCP thống nhất (`MCP 2025-03-26`) tại `https://api.dos.ai/mcp/law` bằng `MCPServerStreamableHTTP` hoặc `AsyncDosLawMcpClient`:

```python
import os
from pydantic_ai import Agent
from pydantic_ai.mcp import MCPServerStreamableHTTP
from dos_law import AsyncDosLawMcpClient

mcp_server = MCPServerStreamableHTTP(
    "https://api.dos.ai/mcp/law",
    headers={
        "Authorization": f"Bearer {os.environ['DOS_API_KEY']}",
        "MCP-Protocol-Version": "2025-03-26",
    },
)

mcp_agent = Agent(
    "google-gla:gemini-2.5-flash",
    toolsets=[mcp_server],
)


async def list_mcp_tools() -> None:
    async with AsyncDosLawMcpClient(
        api_key=os.environ["DOS_API_KEY"],
        endpoint="https://api.dos.ai/mcp/law",
    ) as mcp:
        await mcp.initialize()
        print(await mcp.list_tools())
```

## 4. Nguyên tắc an toàn 2 chế độ (`knowledge` vs `execution`)

Luôn tách biệt chính sách công cụ và cơ chế hậu kiểm cho hai chế độ `knowledge` vs `execution`:

- **Chế độ `knowledge` (Hỏi đáp theo thời điểm, nghiên cứu pháp lý):**
  - Dùng `build_pydantic_ai_law_tools(include_paid=False, read_only_only=True)` để chỉ cấp 9 công cụ Free chỉ đọc.
  - Luôn truyền rõ `as_of_date` (`YYYY-MM-DD`), kiểm tra hiệu lực bằng `check_effectiveness` và khóa đầu ra qua `async_verify_citations_guard` + `assert_structured_answer_grounded`.
  - Mọi `VerifiedLegalCitation` phải ghi đủ `doc_number`, `node_uri`, `version_id`, `effectiveness_status`, `citation_verdict` và `official_url`.
  - **Từ chối an toàn (abstain)** ngay khi `confidence == "insufficient_evidence"` (`abstained=True, citations=()`) và **fail-closed** trừ khi `verify_citation` xác nhận `verdict == "supported"` (`citation_exists is True`, `effective_on_date` khác `False`).
- **Chế độ `execution` (Tính thuế, hạn kê khai, tác vụ tuân thủ):**
  - Chỉ tin cậy `check_obligations` (`include_paid=True`) với các quy tắc `status: "human_approved"` gắn tới `source_version_ids` chuẩn Gold.
  - Phải **fail-closed** và chuyển chuyên gia rà soát khi thiếu bằng chứng, dữ liệu cũ hoặc chỉ có nguồn Silver.
  - `tenant_org_id` luôn được gắn ở phía server từ `DOS_API_KEY`; `async_execute_law_tool` tự động loại bỏ `tenant_org_id` trên `subscribe_changes`.

## Tài liệu liên quan

- [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./integrations.md)
- [AI Agent & Framework Integration Guides (English)](../integrations/README.md)
- [Mẫu prompt chống bịa đặt trích dẫn](../integrations/citation-prompt-patterns.md)
- [Template PydanticAI chạy được (`examples/python/integration_pydantic_ai.py`)](../../examples/python/integration_pydantic_ai.py)
- [Tài liệu Python SDK (`sdks/python/README.md`)](../../sdks/python/README.md)
