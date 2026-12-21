# Hướng dẫn tích hợp Microsoft AutoGen v0.4+ (`dos-law` Async & `McpWorkbench`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../integrations/autogen.md)

Điều phối đội ngũ đa tác tử (*multi-agent*) tra cứu pháp luật Việt Nam, kiểm chứng trích dẫn và kiểm toán rủi ro bằng **Microsoft AutoGen v0.4+** (`autogen-agentchat` + `autogen-ext[mcp]`) kết nối trực tiếp tới **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`).

---

## 1. Starter Đa Tác Tử AutoGen v0.4+ 20 công cụ (`examples/python/integration_autogen.py`)

[`examples/python/integration_autogen.py`](../../examples/python/integration_autogen.py) kết nối `AsyncDosLawClient`, `get_law_tool_definitions` và `async_execute_law_tool` thành các wrapper bất đồng bộ tương thích `FunctionTool` của AutoGen v0.4+ (`AutoGenLawTool` / `AutoGenLawToolkit`, tự nâng cấp lên `autogen_core.tools.FunctionTool` khi đã cài `autogen-core`) và xây dựng **đội 3 vai trò pháp lý** (`AutoGenLegalTeam`):

1. **`ResearcherAgent` (`RESEARCHER_TOOLS`):** Gọi `search_laws`, `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `search_precedents`, `get_precedent` — tự động tách Văn bản hợp nhất qua `separate_vbhn_references` và xác thực nguồn Án lệ qua `validate_precedent_source_url` (`https://anle.toaan.gov.vn/`).
2. **`CitationVerifierAgent` (`CITATION_VERIFIER_TOOLS`):** Chạy song song `check_effectiveness` + `verify_citation` qua `validate_citation_verdict` và lọc máy chủ chính thức (`validate_official_legal_url` trên `.gov.vn`, `vbpl.vn`, `quochoi.vn`).
3. **`RiskAndTemplateAuditorAgent` (`RISK_AND_TEMPLATE_AUDITOR_TOOLS`):** Kiểm toán biểu mẫu chính thức & hợp đồng mẫu (`validate_template_reference` cho `proc:`, `app:`, `curated:<slug>`), các công cụ Paid (`check_obligations`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`) và cổng phê duyệt thủ công cho `subscribe_changes`.

Hợp của 3 vai trò phủ trọn **20 công cụ MCP chuẩn** (**15 công cụ Free chỉ đọc + 5 công cụ Paid**: `17` chỉ đọc + `1` ghi `subscribe_changes`).

Chạy thử ngay với `--offline` (hoặc `DOS_OFFLINE=1`, không cần thư viện ngoài hay API key) hoặc chạy trực tiếp với `https://api.dos.ai/v1/law`:

```bash
# Chạy chế độ --offline (chỉ dùng Python 3.11+ stdlib + dos-law)
PYTHONPATH=sdks/python/src python3 examples/python/integration_autogen.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_autogen.py
```

---

## 2. Khởi tạo Đội 3 Vai trò `AutoGenLegalTeam` (`AutoGenLawToolkit`)

Sử dụng `build_autogen_law_toolkit` và `run_autogen_legal_team` (kèm tín hiệu kết thúc fail-closed `APPROVE`, `HOLD`, `REFUSE` được kiểm tra bởi `assert_team_result_safe`):

```python
import asyncio
import os
from dos_law import AsyncDosLawClient
from examples.python.integration_autogen import (
    AutoGenLegalTeam,
    assert_team_result_safe,
    build_autogen_law_toolkit,
    run_autogen_legal_team,
)


async def main() -> None:
    async with AsyncDosLawClient(
        api_key=os.environ["DOS_API_KEY"],
        base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
    ) as client:
        # 15 công cụ Free chỉ đọc (truyền include_paid=True, read_only_only=True cho 19 công cụ chỉ đọc)
        toolkit = build_autogen_law_toolkit(
            client,
            include_paid=False,
            read_only_only=True,
            allow_subscribe_changes=False,
        )
        team = AutoGenLegalTeam(toolkit)

        # Hoặc chạy trọn luồng bàn giao 3 tác tử:
        result = await run_autogen_legal_team(
            client,
            mode="live",
            include_paid=False,
            query="hóa đơn điện tử khởi tạo từ máy tính tiền",
            as_of_date="2025-12-31",
        )
        assert_team_result_safe(result)
        print(result.termination_signal, result.confidence, len(result.citations))


asyncio.run(main())
```

> **Lưu ý:** Khi import `examples.python.integration_autogen`, cần đưa thư mục gốc repository vào `PYTHONPATH` (ví dụ `PYTHONPATH=.:sdks/python/src`) hoặc sao chép module vào dự án của bạn.

---

## 3. Kết nối Streamable HTTP MCP qua `McpWorkbench` (`autogen-ext[mcp]`)

Sử dụng [`connectors/agent-frameworks/autogen-mcp-workbench.json`](../../connectors/agent-frameworks/autogen-mcp-workbench.json) hoặc `build_autogen_mcp_workbench_config()` để kết nối AutoGen v0.4+ `McpWorkbench` (`StreamableHttpServerParams`) trực tiếp tới `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`):

```bash
pip install "autogen-agentchat>=0.4" "autogen-ext[mcp]>=0.4"
```

```python
import asyncio
import json
import os
from pathlib import Path
from autogen_ext.tools.mcp import McpWorkbench, StreamableHttpServerParams

cfg = json.loads(
    Path("connectors/agent-frameworks/autogen-mcp-workbench.json").read_text(encoding="utf-8")
)
params_cfg = cfg["workbench"]["server_params"]
params_cfg["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

server_params = StreamableHttpServerParams(
    url=params_cfg["url"],
    headers=params_cfg["headers"],
    timeout=params_cfg["timeout"],
    sse_read_timeout=params_cfg["sse_read_timeout"],
    terminate_on_close=params_cfg["terminate_on_close"],
)


async def main() -> None:
    require_approval = set(cfg["approval_policy"]["require_approval_tools"])
    async with McpWorkbench(server_params) as workbench:
        tools = await workbench.list_tools()
        # Mặc định fail-closed: mở 19 công cụ chỉ đọc; khóa `subscribe_changes` sau xác nhận của con người
        safe_tools = [t for t in tools if t["name"] not in require_approval]
        print(f"Đã nạp {len(safe_tools)} công cụ tự động; khóa {len(tools) - len(safe_tools)} công cụ ghi")


asyncio.run(main())
```

---

## 4. Phân tách Công cụ & Tín hiệu Kết thúc An toàn

- **Phân tách 20 công cụ:** **15 công cụ Free chỉ đọc** (`include_paid=False`) · **19 công cụ chỉ đọc** (`include_paid=True, read_only_only=True`) · **20 công cụ đầy đủ** (`include_paid=True, read_only_only=False`).
- **Tín hiệu kết thúc Fail-Closed:** `AutoGenTeamResult.termination_signal` trả về `APPROVE`, `HOLD` hoặc `REFUSE`. Mọi trường hợp `insufficient_evidence`, lỗi kiểm chứng `verify_citation` hoặc cảnh báo rủi ro hóa đơn/MST đều chuyển sang `HOLD`/`REFUSE` và không phát sinh trích dẫn chưa kiểm chứng.
- **Tách biệt VBHN & Miền chính thức:** Văn bản hợp nhất (`VBHN`) luôn được tách khỏi danh sách căn cứ thi hành; Án lệ bắt buộc thuộc `https://anle.toaan.gov.vn/`, văn bản và biểu mẫu chính thức thuộc `.gov.vn`, `vbpl.vn` hoặc `quochoi.vn` (hoặc hợp đồng mẫu `curated:<slug>`).
- **Phê duyệt con người cho `subscribe_changes`:** Luôn yêu cầu `approval_callback` trả về `True` hoặc `allow_subscribe_changes=True` sau khi chủ sở hữu xác nhận. Phạm vi thuê bao được gắn chặt ở phía server từ `DOS_API_KEY`.

---

## Tài liệu liên quan

- [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./integrations.md)
- [Microsoft AutoGen v0.4+ Guide (English)](../integrations/autogen.md)
- [Bộ cấu hình MCP cho AI Agent Frameworks (`connectors/agent-frameworks/README.vi.md`)](../../connectors/agent-frameworks/README.vi.md)
- [Starter AutoGen v0.4+ chạy được (`examples/python/integration_autogen.py`)](../../examples/python/integration_autogen.py)
- [Mẫu prompt chống bịa đặt trích dẫn](../integrations/citation-prompt-patterns.md)
