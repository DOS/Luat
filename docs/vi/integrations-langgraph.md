# Hướng dẫn tích hợp LangGraph (`dos-law` & 20 công cụ MCP)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../integrations/langgraph.md)

Xây dựng AI Agent pháp lý Việt Nam có trạng thái (*stateful*) và cơ chế phòng vệ fail-closed bằng **LangGraph** (`langgraph` + `langchain-mcp-adapters`) kết nối trực tiếp tới **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`).

---

## 1. Starter LangGraph 20 công cụ không phụ thuộc ngoài (`examples/python/integration_langgraph.py`)

[`examples/python/integration_langgraph.py`](../../examples/python/integration_langgraph.py) bọc trọn bộ **20 công cụ MCP chuẩn của DOS Law** (**15 công cụ Free chỉ đọc + 5 công cụ Paid**: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`; tổng **17 chỉ đọc + 1 ghi** `subscribe_changes`) thông qua `dos_law.get_law_tool_definitions` và `dos_law.execute_law_tool`:

- Tự động nâng cấp lên `langchain_core.tools.StructuredTool` và `langgraph.graph.StateGraph` khi đã cài thư viện, đồng thời chạy hoàn toàn độc lập trên Python 3.11+ stdlib + `dos-law` (`LocalStateGraph` / `LangGraphLawTool`).
- Triển khai **4 node đồ thị pháp lý có trạng thái** (`research_laws_node` → `vbhn_and_risk_guard_node` → `precedents_and_templates_node` → `verify_citations_node`) với nhánh dừng an toàn khi thiếu bằng chứng và cổng phê duyệt thủ công cho `subscribe_changes`.

Chạy thử ngay bằng cờ `--offline` (hoặc `DOS_OFFLINE=1`, không cần API key hay thư viện ngoài) hoặc chạy trực tiếp với `https://api.dos.ai/v1/law`:

```bash
# Chạy chế độ --offline (chỉ dùng Python 3.11+ stdlib + dos-law)
PYTHONPATH=sdks/python/src python3 examples/python/integration_langgraph.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_langgraph.py
```

---

## 2. Đồ thị 4 Node Pháp lý (`build_langgraph_workflow` & `LangGraphLegalState`)

Biên dịch đồ thị trạng thái `LangGraphLegalState` qua `build_langgraph_workflow` hoặc chạy luồng hoàn chỉnh qua `run_langgraph_legal_workflow`:

```python
import os
from dos_law import DosLawClient
from examples.python.integration_langgraph import (
    build_langgraph_law_tools,
    build_langgraph_workflow,
    run_langgraph_legal_workflow,
)

with DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
) as client:
    # 15 công cụ Free chỉ đọc (hoặc include_paid=True, read_only_only=True cho 19 công cụ chỉ đọc)
    tools, tool_backend = build_langgraph_law_tools(
        client,
        include_paid=False,
        read_only_only=True,
    )

    # Biên dịch StateGraph (tự nâng cấp sang langgraph.graph.StateGraph nếu đã cài)
    compiled_graph, meta = build_langgraph_workflow(
        client,
        include_paid=False,
        read_only_only=True,
    )

    # Chạy quy trình 4 node với cổng hậu kiểm verify_citations_node bắt buộc
    final_state = run_langgraph_legal_workflow(
        client,
        mode="live",
        include_paid=False,
        query="hóa đơn điện tử khởi tạo từ máy tính tiền",
        domains=("tax", "e-invoices"),
        as_of_date="2025-12-31",
    )
    print(final_state["confidence"], final_state["citation_verdict"], final_state["top_citation"])
```

> **Lưu ý:** Khi import `examples.python.integration_langgraph`, cần đưa thư mục gốc repository vào `PYTHONPATH` (ví dụ `PYTHONPATH=.:sdks/python/src`) hoặc sao chép module vào dự án của bạn.

### Các Node & Rào chắn An toàn Pháp lý

| Node | Vai trò & Quy tắc Fail-Closed |
|---|---|
| `research_laws_node` | Gọi `search_laws(as_of_date=...)`. Nếu `confidence == "insufficient_evidence"` hoặc không có bằng chứng, đặt `abstained=True` và kết thúc ngay tại `__end__`. |
| `vbhn_and_risk_guard_node` | Tách riêng Văn bản hợp nhất (`VBHN`) sang `consolidated_vbhn_references` (tuyệt đối không trích dẫn làm căn cứ thi hành), kiểm tra `check_effectiveness` và đánh giá rủi ro hóa đơn/MST qua `evaluate_vendor_risk_gate` (`ALLOW` / `HOLD` / `REFUSE` fail-closed). |
| `precedents_and_templates_node` | Bổ sung Án lệ TANDTC (`validate_precedent_record` chỉ chấp nhận `https://anle.toaan.gov.vn/`) và biểu mẫu/hợp đồng mẫu (`validate_template_record` chỉ chấp nhận `.gov.vn`/`vbpl.vn`/`quochoi.vn` hoặc `curated:<slug>` + `/v1/law/templates/curated:<slug>/docx`). |
| `verify_citations_node` | Cổng hậu kiểm bắt buộc trước khi trả lời bằng `verify_citation` + `validate_citation_verdict` (fail-closed trừ khi `verdict == "supported"`, `citation_exists is True` và `effective_on_date` không phải `False`). Chặn `subscribe_changes` nếu chưa có xác nhận phê duyệt từ con người. |

---

## 3. Kết nối Streamable HTTP MCP qua `langchain-mcp-adapters` (`https://api.dos.ai/mcp/law`)

Sử dụng tệp cấu hình [`connectors/agent-frameworks/langgraph-mcp.json`](../../connectors/agent-frameworks/langgraph-mcp.json) hoặc `build_langgraph_mcp_config()` để kết nối `MultiServerMCPClient` trực tiếp tới máy chủ MCP 20 công cụ (`MCP-Protocol-Version: 2025-03-26`):

```bash
pip install langgraph langchain-mcp-adapters
```

```python
import asyncio
from datetime import timedelta
import json
import os
from pathlib import Path
from langchain_mcp_adapters.client import MultiServerMCPClient

cfg = json.loads(
    Path("connectors/agent-frameworks/langgraph-mcp.json").read_text(encoding="utf-8")
)
server = dict(cfg["servers"]["dos_law"])
server["headers"] = {
    **server["headers"],
    "Authorization": f"Bearer {os.environ['DOS_API_KEY']}",
}
server["timeout"] = timedelta(seconds=server["timeout"])
server["sse_read_timeout"] = timedelta(seconds=server["sse_read_timeout"])
require_approval = set(cfg["approval_policy"]["require_approval_tools"])


async def main() -> None:
    client = MultiServerMCPClient({"dos_law": server})
    all_tools = await client.get_tools()
    # Mặc định fail-closed: mở 19 công cụ chỉ đọc; khóa `subscribe_changes` sau LangGraph interrupt()
    safe_tools = [t for t in all_tools if t.name not in require_approval]
    approval_gated = [t for t in all_tools if t.name in require_approval]
    print(f"Đã nạp {len(safe_tools)} công cụ chỉ đọc; {len(approval_gated)} công cụ cần interrupt() phê duyệt")


asyncio.run(main())
```

---

## 4. Phân tách 18 Công cụ & Chính sách Phê duyệt Con người

| Chế độ | Cấu hình | Số công cụ | Ranh giới an toàn |
|---|---|---|---|
| **Knowledge miễn phí (`knowledge`)** | `include_paid=False` | **15 công cụ Free chỉ đọc** | Tra cứu theo `as_of_date`, Án lệ (`anle.toaan.gov.vn`), biểu mẫu (`.gov.vn` / `curated:<slug>`), kiểm chứng trích dẫn; từ chối ngay khi `insufficient_evidence`. |
| **Tuân thủ chỉ đọc (`execution` read)** | `include_paid=True, read_only_only=True` | **19 công cụ chỉ đọc** (15 Free + 4 Paid) | Bổ sung `check_obligations`, `assess_regulatory_impact`, `check_business_risk` và `check_invoice_vendor_risk` (chặn `HOLD`/`REFUSE` fail-closed). |
| **Đầy đủ (`execution` + Legal Watch)** | `include_paid=True, read_only_only=False` | **20 công cụ đầy đủ** (17 chỉ đọc + `subscribe_changes`) | `subscribe_changes` LUÔN yêu cầu xác nhận phê duyệt từ con người (`approve_subscribe_changes=True`, `approval_callback` hoặc LangGraph `interrupt()`). Danh tính thuê bao được khóa hoàn toàn ở phía server từ `DOS_API_KEY`. |

---

## Tài liệu liên quan

- [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./integrations.md)
- [LangGraph Integration Guide (English)](../integrations/langgraph.md)
- [Bộ cấu hình MCP cho AI Agent Frameworks (`connectors/agent-frameworks/README.vi.md`)](../../connectors/agent-frameworks/README.vi.md)
- [Starter LangGraph chạy được (`examples/python/integration_langgraph.py`)](../../examples/python/integration_langgraph.py)
- [Mẫu prompt chống bịa đặt trích dẫn](../integrations/citation-prompt-patterns.md)
