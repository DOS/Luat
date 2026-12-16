# `dos-law` (Python)

Thin, zero-runtime-dependency Python 3.11+ SDK (`Apache-2.0`) for **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app))**:

- `DosLawClient` / `AsyncDosLawClient` — Typed sync and async REST API v1 clients for all Vietnamese legal intelligence endpoints (base URL `https://api.dos.ai/v1/law`).
- `DosLawMcpClient` / `AsyncDosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) sync and async clients targeting `https://api.dos.ai/mcp/law`.
- `verify_webhook_signature` / `assert_valid_webhook_signature` — Constant-time HMAC-SHA256 webhook verification with ±5-minute replay protection.
- Canonical ELI/AKN URI parsers & builders (`parse_canonical_uri`, `is_valid_canonical_uri`, `build_document_uri`, `build_node_uri`).

## Usage

```python
import os
from dos_law import (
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
- **Zero-dependency framework adapters:** Export `to_openai_tools`, `to_anthropic_tools`, `to_gemini_tools`, and `execute_law_tool` synced 1:1 with the 11 canonical DOS Legal Core tools (`api.dos.ai/mcp/law`):

```python
from dos_law import (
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

## Async Usage (`asyncio`, FastAPI, LangGraph, OpenAI Agents SDK)

Zero-dependency `async`/`await` parity is built into `dos-law` using `asyncio.to_thread` for stdlib `urllib` transport and non-blocking `asyncio.sleep` for bounded 429/503 retries:

```python
import asyncio
import os
from dos_law import (
    AsyncDosLawClient,
    AsyncDosLawMcpClient,
    async_execute_law_tool,
)

async def main() -> None:
    async with AsyncDosLawClient(api_key=os.environ["DOS_API_KEY"]) as client:
        pack, spec = await asyncio.gather(
            client.search_laws(query="hóa đơn điện tử", domains=["tax"]),
            client.get_openapi_spec(),
        )
        article = await async_execute_law_tool(
            client,
            "get_article",
            {"node_uri": "vn/nd/2020/123-nd-cp/art-10"},
            include_paid=False,
        )

    async with AsyncDosLawMcpClient(api_key=os.environ["DOS_API_KEY"]) as mcp:
        await mcp.initialize()
        eff = await mcp.check_effectiveness(
            doc_uri_or_node_uri="vn/nd/2020/123-nd-cp/art-10/cl-2",
            as_of_date="2025-12-31",
        )

asyncio.run(main())
```

## CLI (`dos-law-check` / `python -m dos_law`)

`dos-law` includes a zero-dependency CLI (`dos-law-check` or `python -m dos_law`) for diagnostics, MCP client config generation (`init`), stdio-to-Streamable-HTTP bridging (`mcp-proxy`), quick catalog/search queries, and offline webhook verification. All secrets (`DOS_API_KEY`, `DOS_LEGAL_WEBHOOK_SECRET`) are strictly redacted from output and error messages.

```bash
# Full diagnostics (Python >= 3.11, env hygiene, REST OpenAPI/search, MCP 2025-03-26, optional portal)
dos-law-check doctor --check-portal --json

# Print or non-destructively write/merge a local MCP client config (never embeds a real API key)
# Clients: claude-desktop, claude-code, gemini-cli, codex-cli, vscode, cursor, antigravity, dosclaw, windsurf, zed, cline, jetbrains, cherry-studio
dos-law-check init claude-code
dos-law-check init gemini-cli --write ~/.gemini/settings.json --force

# Bridge stdio-only MCP clients to Streamable HTTP (https://api.dos.ai/mcp/law)
DOS_API_KEY="dos_sk_..." dos-law-check mcp-proxy [--endpoint https://api.dos.ai/mcp/law] [--api-key-env DOS_API_KEY] [--timeout-ms 30000]

# Check REST OpenAPI discovery + authenticated search
dos-law-check rest-check --query "hóa đơn điện tử" --json

# Browse legal catalog or run bitemporal search
dos-law-check catalog --domain tax --doc-type nd --limit 5
dos-law-check search "hóa đơn điện tử" --as-of 2026-01-01 --domain tax --json

# Scan a Markdown/text contract or memo for Vietnamese legal citations (--offline or live effectiveness check)
dos-law-check audit-citations contract.md --offline
DOS_API_KEY="dos_sk_..." dos-law-check audit-citations contract.md --as-of 2026-12-16 --fail-on-invalid

# Verify X-DOS-Legal-Signature offline from DOS_LEGAL_WEBHOOK_SECRET
dos-law-check verify-webhook \
  --signature "$SIG" \
  --timestamp "$TS" \
  --body-file event.json \
  --json

# Or invoke as a Python module
python -m dos_law --help
```

`init <client>` prints the template to stdout by default; `--write <path>` refuses to overwrite existing files unless `--force` is passed (merging the `dos-law` entry into existing JSON configs without clobbering other servers, and overwriting `codex-cli` TOML only with `--force`).

For legacy MCP clients that only support local `stdio` transport (without native Streamable HTTP), configure the built-in zero-dependency `mcp-proxy` bridge:

```json
{
  "mcpServers": {
    "dos-law": {
      "command": "python3",
      "args": ["-m", "dos_law", "mcp-proxy"],
      "env": {
        "DOS_API_KEY": "${DOS_API_KEY}"
      }
    }
  }
}
```

## Development & Tests

```bash
PYTHONPATH=src python3 -m unittest discover -s tests -v
```
