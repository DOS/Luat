# Hướng dẫn tích hợp CrewAI (`dos-law` & MCP)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../integrations/crewai.md)

Tích hợp **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) vào **CrewAI** bằng SDK Python `dos-law` để xây dựng crew nghiên cứu pháp luật Việt Nam gồm 2 vai trò có kiểm tra hiệu lực theo thời điểm (*point-in-time*) và lớp kiểm chứng trích dẫn fail-closed chống bịa đặt.

## 1. Template không phụ thuộc ngoài (`examples/python/integration_crewai.py`)

[`examples/python/integration_crewai.py`](../../examples/python/integration_crewai.py) kết nối `dos_law.get_law_tool_definitions` và `dos_law.execute_law_tool` thành các công cụ tương thích `CrewAI BaseTool` (`CrewAiLawTool`), đồng thời tự động nâng cấp lên `crewai.tools.BaseTool` (kèm Pydantic `args_schema` tự sinh) khi bạn đã cài `crewai`.

Bạn có thể chạy ngay bằng chế độ `--offline` (hoặc `DOS_OFFLINE=1`, tự bật mock server loopback cục bộ, không cần cài thư viện ngoài hay API key) hoặc chạy trực tiếp với `https://api.dos.ai/v1/law`:

```bash
# Chạy chế độ --offline (chỉ dùng Python 3.11+ stdlib + dos-law)
PYTHONPATH=sdks/python/src python3 examples/python/integration_crewai.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_crewai.py
```

## 2. Mô hình Crew 2 vai trò (`Knowledge Researcher` + `Citation Verifier`)

Tách riêng vai trò tra cứu tri thức và vai trò hậu kiểm trích dẫn bằng `build_crewai_law_tools(...)` để mọi điều khoản đều được xác minh trước khi trả lời người dùng:

```python
import os
from crewai import Agent, Crew, Process, Task
from dos_law import DosLawClient
from examples.python.integration_crewai import (
    build_crewai_law_tools,
    verify_citations_guard,
)

client = DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
)

# Bộ công cụ Free chỉ đọc phân tách theo vai trò (tự nâng cấp lên crewai.tools.BaseTool)
researcher_tools, _ = build_crewai_law_tools(
    client,
    include_paid=False,
    read_only_only=True,
    names=("search_laws", "get_article", "check_effectiveness", "get_related_laws"),
)
verifier_tools, _ = build_crewai_law_tools(
    client,
    include_paid=False,
    read_only_only=True,
    names=("verify_citation", "check_effectiveness"),
)

researcher = Agent(
    role="Vietnamese Legal Knowledge Researcher",
    goal="Truy xuất bằng chứng pháp lý có căn cứ tại đúng as_of_date, không suy đoán.",
    backstory="Chuyên viên chế độ Knowledge dùng search_laws và check_effectiveness.",
    tools=researcher_tools,
)

verifier = Agent(
    role="Anti-Hallucination Citation Verifier",
    goal="Kiểm chứng mọi doc_number và điều khoản trước khi trả lời; từ chối khi insufficient_evidence.",
    backstory="Cổng kiểm chứng fail-closed bắt buộc dùng verify_citation.",
    tools=verifier_tools,
)

research_task = Task(
    description="Tra cứu quy định hóa đơn điện tử khởi tạo từ máy tính tiền tại ngày 2025-12-31.",
    expected_output="Trích dẫn JSON gồm doc_number, node_uri, version_id, effectiveness_status, official_url.",
    agent=researcher,
)
verify_task = Task(
    description="Kiểm chứng toàn bộ trích dẫn từ researcher; fail-closed nếu verdict != 'supported' hoặc từ chối khi insufficient_evidence.",
    expected_output="Câu trả lời đã xác minh hoặc thông báo từ chối rõ ràng.",
    agent=verifier,
    context=[research_task],
)

crew = Crew(
    agents=[researcher, verifier],
    tasks=[research_task, verify_task],
    process=Process.sequential,
)

# Lớp hậu kiểm tất định trong pipeline Python:
verifier_by_name = {t.name: t for t in verifier_tools}
verified = verify_citations_guard(
    verifier_by_name,
    claim_text="Hóa đơn điện tử khởi tạo từ máy tính tiền kết nối chuyển dữ liệu điện tử với cơ quan thuế.",
    cited_doc_number="123/2020/NĐ-CP",
    cited_article="Điều 11",
    as_of_date="2025-12-31",
)
```

> `validate_citation_verdict` / `verify_citations_guard` fail-closed trừ khi `verdict == "supported"` (hoặc `"partially_supported"` nếu bật rõ `allow_partial=True`), `citation_exists is True` và `effective_on_date` không phải `False`.

## 3. Kết nối trực tiếp qua Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)

Bạn cũng có thể kết nối trực tiếp tới máy chủ Streamable HTTP MCP thống nhất (`MCP 2025-03-26`) tại `https://api.dos.ai/mcp/law` bằng `DosLawMcpClient` hoặc adapter MCP của CrewAI:

```python
import os
from dos_law import DosLawMcpClient

mcp = DosLawMcpClient(
    api_key=os.environ["DOS_API_KEY"],
    endpoint="https://api.dos.ai/mcp/law",
)
mcp.initialize()
tools = mcp.list_tools()["tools"]  # 11 công cụ chuẩn MCP 2025-03-26
```

Sử dụng header `Authorization: Bearer ${DOS_API_KEY}` và `MCP-Protocol-Version: 2025-03-26`.

## 4. Nguyên tắc an toàn 2 chế độ (`knowledge` vs `execution`)

Luôn cấu hình quyền công cụ và luồng CrewAI tách biệt rõ hai chế độ:

- **Chế độ `knowledge` (Hỏi đáp, nghiên cứu pháp lý):**
  - Truyền `include_paid=False, read_only_only=True` vào `build_crewai_law_tools(...)` để giới hạn đúng 9 công cụ miễn phí chỉ đọc.
  - Bắt buộc đi qua chuỗi `search_laws` → `check_effectiveness` → `verify_citation`.
  - Mọi trích dẫn phải kèm `doc_number`, `node_uri`, `version_id`, `effectiveness_at_date` và `official_url`.
  - **Từ chối trả lời an toàn (abstain)** ngay khi `confidence == "insufficient_evidence"` và **fail-closed** trừ khi `verify_citation` xác nhận `verdict == "supported"` (`citation_exists=True`, `effective_on_date` khác `False`).
- **Chế độ `execution` (Tính thuế, hạn kê khai, tác vụ tuân thủ):**
  - Chỉ dùng `check_obligations` (`include_paid=True`) với các quy tắc có `status: "human_approved"` gắn tới `source_version_ids` chuẩn Gold.
  - Phải **fail-closed** và chuyển chuyên gia con người duyệt lại khi thiếu dữ liệu, dữ liệu cũ hoặc chỉ có nguồn Silver.
  - `tenant_org_id` luôn được gắn ở phía server từ `DOS_API_KEY`; `execute_law_tool` tự động loại bỏ `tenant_org_id` trên `subscribe_changes`.

## Tài liệu liên quan

- [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./integrations.md)
- [AI Agent & Framework Integration Guides (English)](../integrations/README.md)
- [Mẫu prompt chống bịa đặt trích dẫn](../integrations/citation-prompt-patterns.md)
- [Template CrewAI chạy được (`examples/python/integration_crewai.py`)](../../examples/python/integration_crewai.py)
- [Tài liệu Python SDK (`sdks/python/README.md`)](../../sdks/python/README.md)
