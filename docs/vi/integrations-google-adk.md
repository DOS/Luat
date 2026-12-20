# Hướng dẫn tích hợp Google ADK (`dos-law` & MCP)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../integrations/google-adk.md)

Tích hợp **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`) vào **Google Agent Development Kit (`google-adk`)** bằng SDK Python `dos-law` để xây dựng pipeline nghiên cứu pháp luật Việt Nam có kiểm tra hiệu lực theo thời điểm (*point-in-time*) và lớp hậu kiểm trích dẫn fail-closed chống bịa đặt.

## 1. Template `FunctionTool` không phụ thuộc ngoài (`examples/python/integration_google_adk.py`)

[`examples/python/integration_google_adk.py`](../../examples/python/integration_google_adk.py) chuyển đổi `dos_law.get_law_tool_definitions` và `dos_law.execute_law_tool` thành các wrapper tương thích Google ADK `FunctionTool` và `BaseToolset` (`GoogleAdkLawTool`, `GoogleAdkLawToolset`), đồng thời tự động nâng cấp lên `google.adk.tools.FunctionTool` (kèm `inspect.Signature` và docstring `Args:` chuẩn cho Gemini) khi đã cài `google-adk`.

Chạy thử ngay với `--offline` (hoặc `DOS_OFFLINE=1`, không cần cài thư viện ngoài hay API key) hoặc chạy trực tiếp với `https://api.dos.ai/v1/law`:

```bash
# Chạy chế độ --offline (chỉ dùng Python 3.11+ stdlib + dos-law)
PYTHONPATH=sdks/python/src python3 examples/python/integration_google_adk.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_google_adk.py
```

## 2. Mô hình 2 Agent Google ADK (`LlmAgent` + `SequentialAgent` + Citation Guard)

Tách riêng agent tra cứu (`knowledge_researcher`) và agent hậu kiểm trích dẫn (`citation_verifier`) trong `SequentialAgent` với `build_google_adk_law_tools(...)` và lớp chặn `verify_citations_guard`:

```python
import os
from google.adk.agents import LlmAgent, SequentialAgent
from dos_law import DosLawClient
from examples.python.integration_google_adk import (
    build_google_adk_law_tools,
    verify_citations_guard,
)

client = DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
)

# Bộ công cụ Free chỉ đọc phân tách theo vai trò (tự nâng cấp lên google.adk.tools.FunctionTool)
researcher_tools, _ = build_google_adk_law_tools(
    client,
    include_paid=False,
    read_only_only=True,
    names=("search_laws", "get_article", "check_effectiveness", "get_related_laws"),
)
verifier_tools, _ = build_google_adk_law_tools(
    client,
    include_paid=False,
    read_only_only=True,
    names=("verify_citation", "check_effectiveness"),
)

researcher_agent = LlmAgent(
    name="knowledge_researcher",
    model="gemini-2.5-flash",
    instruction=(
        "Truy xuất quy định pháp luật Việt Nam có căn cứ tại đúng mốc as_of_date "
        "bằng search_laws, get_article và check_effectiveness; từ chối khi insufficient_evidence."
    ),
    tools=researcher_tools,
)

verifier_agent = LlmAgent(
    name="citation_verifier",
    model="gemini-2.5-flash",
    instruction=(
        "Kiểm chứng mọi doc_number và điều khoản bằng verify_citation trước khi trả lời; "
        "fail-closed trừ khi verdict == 'supported'."
    ),
    tools=verifier_tools,
)

legal_pipeline = SequentialAgent(
    name="vn_legal_research_pipeline",
    sub_agents=[researcher_agent, verifier_agent],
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
> Lưu ý: Để import trực tiếp `examples.python.integration_google_adk`, cần đưa thư mục gốc repo vào `PYTHONPATH` (ví dụ `PYTHONPATH=.:sdks/python/src`), hoặc copy file template vào gói mã nguồn ứng dụng của bạn.

## 3. Kết nối trực tiếp qua Streamable HTTP MCP (`https://api.dos.ai/mcp/law`)

Agent Google ADK có thể kết nối trực tiếp tới máy chủ Streamable HTTP MCP thống nhất (`MCP 2025-03-26`) tại `https://api.dos.ai/mcp/law` bằng `McpToolset` (`StreamableHTTPConnectionParams`) hoặc `DosLawMcpClient`:

```python
import os
from google.adk.agents import LlmAgent
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams
from dos_law import DosLawMcpClient

adk_mcp_toolset = McpToolset(
    connection_params=StreamableHTTPConnectionParams(
        url="https://api.dos.ai/mcp/law",
        headers={
            "Authorization": f"Bearer {os.environ['DOS_API_KEY']}",
            "MCP-Protocol-Version": "2025-03-26",
        },
    ),
    tool_filter=["search_laws", "get_article", "check_effectiveness", "verify_citation"],
)

mcp_agent = LlmAgent(
    name="vn_legal_mcp_agent",
    model="gemini-2.5-flash",
    tools=[adk_mcp_toolset],
)

# Hoặc gọi trực tiếp 16 công cụ chuẩn MCP qua dos-law:
mcp = DosLawMcpClient(
    api_key=os.environ["DOS_API_KEY"],
    endpoint="https://api.dos.ai/mcp/law",
)
mcp.initialize()
tools = mcp.list_tools()["tools"]
```

## 4. Nguyên tắc an toàn 2 chế độ (`knowledge` vs `execution`)

Luôn cấu hình quyền công cụ và luồng Google ADK tách biệt rõ hai chế độ:

- **Chế độ `knowledge` (Hỏi đáp, nghiên cứu pháp lý):**
  - Truyền `include_paid=False, read_only_only=True` vào `build_google_adk_law_tools(...)` (hoặc `build_google_adk_law_toolset(...)` truyền dưới dạng `[toolset]` / `list(toolset)`) để giới hạn đúng 9 công cụ miễn phí chỉ đọc.
  - Bắt buộc đi qua chuỗi `search_laws` → `get_article` → `check_effectiveness` → `verify_citation`.
  - Mọi trích dẫn phải kèm `doc_number`, `node_uri`, `version_id`, `effectiveness_status` và `official_url`.
  - **Từ chối trả lời an toàn (abstain)** ngay khi `confidence == "insufficient_evidence"` và **fail-closed** trừ khi `verify_citation` xác nhận `verdict == "supported"` (`citation_exists is True`, `effective_on_date` khác `False`).
- **Chế độ `execution` (Tính thuế, hạn kê khai, tác vụ tuân thủ):**
  - Chỉ dùng `check_obligations` (`include_paid=True`) với các quy tắc có `status: "human_approved"` gắn tới `source_version_ids` chuẩn Gold.
  - Phải **fail-closed** và chuyển chuyên gia rà soát khi thiếu dữ liệu, dữ liệu cũ hoặc chỉ có nguồn Silver.
  - `tenant_org_id` luôn được gắn ở phía server từ `DOS_API_KEY`; `execute_law_tool` tự động loại bỏ `tenant_org_id` trên `subscribe_changes`.

## Tài liệu liên quan

- [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./integrations.md)
- [AI Agent & Framework Integration Guides (English)](../integrations/README.md)
- [Mẫu prompt chống bịa đặt trích dẫn](../integrations/citation-prompt-patterns.md)
- [Template Google ADK chạy được (`examples/python/integration_google_adk.py`)](../../examples/python/integration_google_adk.py)
- [Tài liệu Python SDK (`sdks/python/README.md`)](../../sdks/python/README.md)
