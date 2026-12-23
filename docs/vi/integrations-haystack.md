# Hướng dẫn tích hợp deepset Haystack 2.x (`dos-law` & `MCPToolset`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../integrations/haystack.md)

Xây dựng pipeline GraphRAG pháp luật Việt Nam theo thời điểm (*point-in-time*) và AI Agent fail-closed bằng **deepset Haystack 2.x** (`haystack-ai` + `mcp-haystack`) kết nối trực tiếp tới **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/v1/law` & `https://api.dos.ai/mcp/law`, `MCP 2025-03-26`).

---

## 1. Starter Haystack 2.x 22 công cụ không phụ thuộc ngoài (`examples/python/integration_haystack.py`)

[`examples/python/integration_haystack.py`](../../examples/python/integration_haystack.py) kết nối `DosLawClient`, `get_law_tool_definitions` và `execute_law_tool` vào:

- **Wrapper `Tool` & `Toolset` chuẩn Haystack 2.x (`HaystackLawTool`, `HaystackLawToolset`):** Tự động nâng cấp lên `haystack.tools.Tool` khi cài `haystack-ai`, hỗ trợ trọn bộ **22 công cụ MCP chuẩn của DOS Law** (**17 công cụ Free chỉ đọc + 5 công cụ Paid**: `check_obligations`, `subscribe_changes`, `assess_regulatory_impact`, `check_business_risk`, `check_invoice_vendor_risk`; tổng **21 chỉ đọc + 1 ghi** `subscribe_changes`).
- **Cấu hình & Trình tạo `MCPToolset` Streamable HTTP (`build_haystack_mcp_toolset_config`, `build_haystack_mcp_toolset`):** Tự nâng cấp lên `haystack_integrations.tools.mcp.MCPToolset` + `StreamableHttpServerInfo` trỏ tới `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`).
- **3 Component GraphRAG Pháp lý tương thích `@component` (`HaystackLegalPipeline`):**
  1. `DosLawRetrieverComponent` — truy xuất `search_laws` theo `as_of_date`, trả về `HaystackLegalDocument` / `haystack.dataclasses.Document` và tách riêng Văn bản hợp nhất qua `partition_operative_and_vbhn_evidence`.
  2. `CitationVerificationGateComponent` — cổng hậu kiểm fail-closed gồm `check_effectiveness` + `verify_citation` (`validate_citation_verdict`), xác thực tên miền chính thức (`validate_official_legal_url`) và cổng rủi ro hóa đơn/MST `HOLD`/`REFUSE` (`evaluate_vendor_risk_gate`).
  3. `RegulatoryAndTemplateComponent` — đánh giá tác động quy định (`assess_regulatory_impact`), biểu mẫu & hợp đồng mẫu (`validate_template_reference`), Án lệ TANDTC (`validate_precedent_reference` trên `https://anle.toaan.gov.vn/`) và `subscribe_changes` khóa bằng phê duyệt ngoài luồng (*out-of-band*).

Chạy thử ngay với `--offline` (hoặc `DOS_OFFLINE=1`, không cần thư viện ngoài hay API key) hoặc chạy trực tiếp với `https://api.dos.ai/v1/law`:

```bash
# Chạy chế độ --offline (chỉ dùng Python 3.11+ stdlib + dos-law)
PYTHONPATH=sdks/python/src python3 examples/python/integration_haystack.py --offline

# Chạy trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." PYTHONPATH=sdks/python/src python3 examples/python/integration_haystack.py
```

---

## 2. Chạy Pipeline GraphRAG Pháp lý 3 Component (`HaystackLegalPipeline`)

Sử dụng `build_haystack_law_toolset` và `run_haystack_legal_pipeline` để chạy luồng truy xuất, kiểm chứng fail-closed và kiểm toán tuân thủ/biểu mẫu:

```python
import os
from dos_law import DosLawClient
from examples.python.integration_haystack import (
    HaystackLegalPipeline,
    build_haystack_law_toolset,
    run_haystack_legal_pipeline,
)

with DosLawClient(
    api_key=os.environ["DOS_API_KEY"],
    base_url=os.environ.get("DOS_LAW_BASE_URL", "https://api.dos.ai/v1/law"),
) as client:
    # 17 công cụ Free chỉ đọc (truyền include_paid=True, read_only_only=True cho 21 công cụ chỉ đọc)
    toolset = build_haystack_law_toolset(
        client,
        include_paid=False,
        read_only_only=True,
        approve_mutations=False,
    )

    # Hoặc chạy trọn pipeline GraphRAG 3 component:
    result = run_haystack_legal_pipeline(
        client,
        mode="live",
        include_paid=False,
        query="hóa đơn điện tử khởi tạo từ máy tính tiền",
        domains=["tax", "e-invoices"],
        as_of_date="2025-12-31",
    )
    print(result["confidence"], result["abstained"], result["citation_verdict"])
```

> **Lưu ý:** Khi import `examples.python.integration_haystack`, cần đưa thư mục gốc repository vào `PYTHONPATH` (ví dụ `PYTHONPATH=.:sdks/python/src`) hoặc sao chép module vào dự án của bạn.

---

## 3. Kết nối Streamable HTTP MCP qua `mcp-haystack` (`MCPToolset`)

Sử dụng [`connectors/agent-frameworks/haystack-mcp-toolset.json`](../../connectors/agent-frameworks/haystack-mcp-toolset.json) hoặc `build_haystack_mcp_toolset()` để kết nối Haystack 2.x trực tiếp tới `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`):

```bash
pip install haystack-ai mcp-haystack
```

```python
import json
import os
from pathlib import Path
from haystack_integrations.tools.mcp import MCPToolset, StreamableHttpServerInfo

cfg = json.loads(
    Path("connectors/agent-frameworks/haystack-mcp-toolset.json").read_text(encoding="utf-8")
)
info_cfg = cfg["toolset"]["server_info"]
info_cfg["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

server_info = StreamableHttpServerInfo(
    url=info_cfg["url"],
    headers=info_cfg["headers"],
    timeout=info_cfg["timeout"],
)

# Mặc định fail-closed: chỉ nạp 21 công cụ chỉ đọc tự động.
# Khi cần bật `subscribe_changes`, dùng `cfg["toolset"]["tool_names"]` và gắn
# Haystack ConfirmationStrategy (ví dụ BlockingConfirmationStrategy) để người dùng phê duyệt.
toolset = MCPToolset(
    server_info=server_info,
    tool_names=cfg["approval_policy"]["auto_approved_tools"],
    eager_connect=cfg["toolset"]["eager_connect"],
)
```

---

## 4. Phân tách Công cụ & Phê duyệt Ngoài luồng (*Out-of-Band*)

- **Phân tách 22 công cụ:** **17 công cụ Free chỉ đọc** (`include_paid=False`) · **21 công cụ chỉ đọc** (`include_paid=True, read_only_only=True`) · **22 công cụ đầy đủ** (`include_paid=True, read_only_only=False`).
- **Phê duyệt ngoài luồng cho `subscribe_changes`:** Tham số do LLM sinh ra không bao giờ được phép tự phê duyệt `subscribe_changes`. Mọi lệnh ghi đều bị chặn fail-closed trừ khi người vận hành truyền `approve_mutations=True` (hoặc gọi `execute_approved_mutation(..., approve_mutation=True)`) sau khi có xác nhận của con người. Phạm vi thuê bao được gắn chặt ở phía server từ `DOS_API_KEY`.
- **Kiểm chứng Fail-Closed & Tách biệt VBHN:** `DosLawRetrieverComponent` tách riêng Văn bản hợp nhất (`VBHN`); `CitationVerificationGateComponent` fail-closed trừ khi `verify_citation` xác nhận `verdict == "supported"`, `citation_exists is True` và `effective_on_date is True`; rủi ro hóa đơn/MST bất thường sẽ chuyển sang `HOLD` hoặc `REFUSE`.

---

## Tài liệu liên quan

- [Trung tâm Hướng dẫn Tích hợp AI (Tiếng Việt)](./integrations.md)
- [deepset Haystack 2.x Guide (English)](../integrations/haystack.md)
- [Bộ cấu hình MCP cho AI Agent Frameworks (`connectors/agent-frameworks/README.vi.md`)](../../connectors/agent-frameworks/README.vi.md)
- [Starter Haystack 2.x chạy được (`examples/python/integration_haystack.py`)](../../examples/python/integration_haystack.py)
- [Mẫu prompt chống bịa đặt trích dẫn](../integrations/citation-prompt-patterns.md)
