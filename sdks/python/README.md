# `dos-law` (Python)

Thin, zero-runtime-dependency Python 3.11+ SDK (`Apache-2.0`) for **DOS Legal Core API (`https://api.dos.ai/v1/law` / [Luat.app](https://luat.app))**:

- `DosLawClient` / `AsyncDosLawClient` — Typed sync and async REST API v1 clients for all Vietnamese legal intelligence, Business Risk & Invoice Vendor Risk, MST Watchlist, Entitlements, and Legal Watch endpoints (base URL `https://api.dos.ai/v1/law`).
- `DosLawMcpClient` / `AsyncDosLawMcpClient` — Streamable HTTP JSON-RPC 2.0 (`MCP 2025-03-26`) sync and async clients targeting `https://api.dos.ai/mcp/law`.
- `is_valid_tax_code` / `classify_tax_code_kind` — Strict ASCII Vietnamese tax code (`MST` 10-digit enterprise, 10-3 branch, 12-digit CCCD HKD) validators and classifiers.
- `verify_webhook_signature` / `assert_valid_webhook_signature` — Constant-time HMAC-SHA256 webhook verification with ±5-minute replay protection (supporting both legal and `business.risk.detected` / `business.status.changed` events).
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

## Business Risk, Invoice Vendor Check & MST Watchlist

`DosLawClient` and `AsyncDosLawClient` expose all Business Risk & Entitlements REST v1 routes (`get_entitlements`, `check_business_risk`, `check_invoice_vendor_risk`, `list_mst_watchlist`, `add_mst_watchlist`, `delete_mst_watchlist_item`, `create_business_risk_correction`), and `DosLawMcpClient` / `AsyncDosLawMcpClient` expose `check_business_risk` and `check_invoice_vendor_risk`:

```python
from dos_law import DosLawClient, classify_tax_code_kind, is_valid_tax_code

assert is_valid_tax_code("0101234567")
assert classify_tax_code_kind("0101234567-001") == "branch"

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
entitlements = client.get_entitlements()
risk = client.check_business_risk(tax_code="0101234567", include_industries=True)
invoice = client.check_invoice_vendor_risk(
    tax_code="0101234567",
    invoice_date="2026-03-15",
    invoice_amount_vnd=12_000_000,
    invoice_type="vat_einvoice",
)
```

> All 14 canonical tools (11 core legal tools + `assess_regulatory_impact` at #12 + `check_business_risk` and `check_invoice_vendor_risk`) are included by default in `get_law_tool_definitions`, `to_openai_tools`, `to_anthropic_tools`, `to_gemini_tools`, `execute_law_tool`, and `async_execute_law_tool` (pass `include_regulatory_impact=False` or `include_business_risk=False` to opt out).

## Regulatory Impact Assessment (`POST /v1/law/compliance/impact`)

`DosLawClient`, `AsyncDosLawClient`, `DosLawMcpClient`, and `AsyncDosLawMcpClient` expose `assess_regulatory_impact(...)` for deterministic before-vs-after legal diff + `human_approved` compliance obligation delta analysis (`human_review_required: True`):

```python
from dos_law import DosLawClient

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
impact = client.assess_regulatory_impact(
    node_uri="vn/nd/2020/123-nd-cp/art-10",
    date_a="2025-01-01",
    date_b="2026-07-01",
    entity_profile={"entity_type": "sme", "tax_method": "deduction"},
    domains=["tax", "e-invoices"],
)
assert impact["human_review_required"] is True
```

## AI Agent Tool Adapters & Automatic Retries

- **Bounded automatic retries:** Read-only/idempotent REST and MCP calls automatically retry HTTP `429` (honoring `Retry-After` up to `retry_max_delay`) and `503` (exponential backoff, default `max_retries=2`). Mutating writes (`subscribe_changes`, `add_mst_watchlist`, `create_business_risk_correction`, `submit_feedback`, `create_annotation`) are never auto-retried.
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

# List or print/write/merge a local MCP client config (17 clients, never embeds a real API key)
# Clients: claude-desktop, claude-code, gemini-cli, codex-cli, vscode, cursor, antigravity, dosclaw, windsurf, zed, cline, jetbrains, cherry-studio, opencode, goose, continue, amazon-q
dos-law-check init --list
dos-law-check init claude-code
dos-law-check init opencode --write opencode.json --dry-run
dos-law-check init gemini-cli --write ~/.gemini/settings.json --force

# Bridge stdio-only MCP clients to Streamable HTTP (https://api.dos.ai/mcp/law)
DOS_API_KEY="dos_sk_..." dos-law-check mcp-proxy [--endpoint https://api.dos.ai/mcp/law] [--api-key-env DOS_API_KEY] [--timeout-ms 30000]

# End-to-end MCP 2025-03-26 tool tester (handshake, 14-tool discovery, and safe smoke calls)
# Works completely offline with --mock (ephemeral loopback server, no API key required)
dos-law-check mcp-test --mock --all --json
DOS_API_KEY="dos_sk_..." dos-law-check mcp-test --tool check_effectiveness --args '{"doc_uri_or_node_uri":"vn/nd/2020/123-nd-cp/art-10","as_of_date":"2026-01-01"}' --json

# Check REST OpenAPI discovery + authenticated search
dos-law-check rest-check --query "hóa đơn điện tử" --json

# Browse legal catalog or run bitemporal search
dos-law-check catalog --domain tax --doc-type nd --limit 5
dos-law-check search "hóa đơn điện tử" --as-of 2026-01-01 --domain tax --json

# Search/fetch Official Legal Templates or run zero-network offline ID/URL validators
dos-law-check templates "đăng ký doanh nghiệp" --source-type procedure --status valid --limit 10
dos-law-check templates --id proc:1.002345_form-01 --as-of 2026-03-15 --json
dos-law-check templates --validate-id proc:1.002345_form-01 --json
dos-law-check templates --check-url https://dichvucong.gov.vn/p/home/dvc-download.docx --json

# Search/fetch Supreme Court Precedents (Án lệ) or run zero-network offline slug validation
dos-law-check precedents "thừa kế" --domain dan-su --status active --limit 10
dos-law-check precedents --slug an-le-so-01-2016-al --json
dos-law-check precedents --validate-slug an-le-so-01-2016-al --json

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

`init <client>` prints the template to stdout by default (`--list` lists all 17 clients; `--format json` emits structured metadata; `--dry-run` previews changes without writing to disk); `--write <path>` refuses to overwrite existing files unless `--force` is passed (merging the `dos-law` entry into existing JSON configs without clobbering other servers, and overwriting TOML/YAML configs like `codex-cli`, `goose`, or `continue` only with `--force`).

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
