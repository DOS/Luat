# `dos-law-sdk` (Python)

Thin, zero-runtime-dependency Python 3.11+ SDK (`Apache-2.0`) for **[law.dos.ai](https://law.dos.ai)**:

- `DosLawClient` — Typed REST API v1 client for all 11 Vietnamese legal intelligence endpoints.
- `DosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) client targeting `https://law.dos.ai/mcp`.
- `verify_webhook_signature` / `assert_valid_webhook_signature` — Constant-time HMAC-SHA256 webhook verification with ±5-minute replay protection.
- Canonical ELI/AKN URI parsers & builders (`parse_canonical_uri`, `is_valid_canonical_uri`, `build_document_uri`, `build_node_uri`).

## Usage

```python
import os
from dos_law_sdk import (
    DosLawClient,
    DosLawMcpClient,
    assert_valid_webhook_signature,
)

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
pack = client.search_laws(
    query="hóa đơn điện tử khởi tạo từ máy tính tiền",
    domains=["tax", "e-invoices"],
    as_of_date="2026-01-01",
)

mcp = DosLawMcpClient(api_key=os.environ["DOS_API_KEY"])
eff = mcp.check_effectiveness(
    doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
    as_of_date="2025-12-31",
)

# Inside your Legal Watch webhook handler:
result = assert_valid_webhook_signature(
    secret=os.environ["DOS_LEGAL_WEBHOOK_SECRET"],
    raw_body=raw_body_bytes,
    headers=request.headers,
)
```

## AI Agent Tool Adapters & Automatic Retries

- **Bounded automatic retries:** Read-only/idempotent REST and MCP calls automatically retry HTTP `429` (honoring `Retry-After` up to `retry_max_delay`) and `503` (exponential backoff, default `max_retries=2`). Mutating writes (`subscribe_changes`, `submit_feedback`, `create_annotation`) are never auto-retried.
- **Zero-dependency framework adapters:** Export `to_openai_tools`, `to_anthropic_tools`, `to_gemini_tools`, and `execute_law_tool` synced 1:1 with the 11 canonical `law.dos.ai` tools:

```python
from dos_law_sdk import (
    DosLawClient,
    execute_law_tool,
    to_anthropic_tools,
    to_gemini_tools,
    to_openai_tools,
)

client = DosLawClient(api_key=os.environ["DOS_API_KEY"], max_retries=2)
openai_tools = to_openai_tools(include_paid=False)      # 9 Free-tier tools
claude_tools = to_anthropic_tools(read_only_only=True)  # 10 read-only tools
gemini_tools = to_gemini_tools(include_paid=False)      # Google GenAI function_declarations
```

## Development & Tests

```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
```
