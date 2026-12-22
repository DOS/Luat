# OpenAI Apps SDK, Responses API Remote MCP & ChatGPT Connector (`api.dos.ai`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Drop-in templates (`Apache-2.0`, `v0.35.0`) for connecting **OpenAI Responses API**, **ChatGPT Remote MCP Connectors**, and **OpenAI Apps SDK** directly to **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, Streamable HTTP, `MCP 2025-03-26`) across all **20 canonical tools** with fail-closed Vietnamese legal guardrails.

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

| File | Purpose |
|---|---|
| [`responses-mcp.json`](./responses-mcp.json) | Ready-to-use OpenAI Responses API `type: "mcp"` tool object (`server_label: "dos_law"`, all 20 tools, `require_approval`: `never` for 19 read-only tools, `always` for `subscribe_changes`). |
| [`chatgpt-connector.json`](./chatgpt-connector.json) | ChatGPT Remote MCP Connector metadata (OAuth 2.1 PKCE `S256` via `DOS.Me` or Bearer `dos_sk_...`) + fail-closed Vietnamese legal system instructions. |
| [`apps-sdk-manifest.json`](./apps-sdk-manifest.json) | OpenAI Apps SDK manifest & 20-tool MCP annotation map (`readOnlyHint`, `idempotentHint`, `destructiveHint`, `openWorldHint`) aligned 1:1 with [`mcp/tools.json`](../../mcp/tools.json). |

> **Gateway Endpoints:** Production `https://api.dos.ai/mcp/law` · Beta `https://beta-api.dos.ai/mcp/law`. Obtain your unified `dos_sk_...` key at [https://app.dos.ai](https://app.dos.ai). Never hardcode or commit real `dos_sk_...` keys.

---

## 1. OpenAI Responses API Remote MCP (`curl`, Node.js, Python)

Set both `OPENAI_API_KEY` and `DOS_API_KEY` in your shell environment first:

```bash
export OPENAI_API_KEY="sk-..."
export DOS_API_KEY="dos_sk_..."
```

### `curl`

```bash
curl -sS https://api.openai.com/v1/responses \
  -H "Authorization: Bearer ${OPENAI_API_KEY}" \
  -H "Content-Type: application/json" \
  -d "{
    \"model\": \"gpt-5\",
    \"input\": \"Check Decree 123/2020/ND-CP Article 10 effectiveness as of 2026-01-01 and verify the citation.\",
    \"tools\": [
      {
        \"type\": \"mcp\",
        \"server_label\": \"dos_law\",
        \"server_url\": \"https://api.dos.ai/mcp/law\",
        \"headers\": {
          \"Authorization\": \"Bearer ${DOS_API_KEY}\",
          \"MCP-Protocol-Version\": \"2025-03-26\"
        },
        \"allowed_tools\": [
          \"search_laws\",
          \"get_article\",
          \"get_law_as_of\",
          \"check_effectiveness\",
          \"compare_versions\",
          \"get_related_laws\",
          \"get_recent_changes\",
          \"get_wiki_topic\",
          \"verify_citation\",
          \"check_obligations\",
          \"subscribe_changes\",
          \"assess_regulatory_impact\",
          \"check_business_risk\",
          \"check_invoice_vendor_risk\"
        ],
        \"require_approval\": {
          \"never\": {
            \"tool_names\": [
              \"search_laws\",
              \"get_article\",
              \"get_law_as_of\",
              \"check_effectiveness\",
              \"compare_versions\",
              \"get_related_laws\",
              \"get_recent_changes\",
              \"get_wiki_topic\",
              \"verify_citation\",
              \"check_obligations\",
              \"assess_regulatory_impact\",
              \"check_business_risk\",
              \"check_invoice_vendor_risk\"
            ]
          },
          \"always\": {
            \"tool_names\": [\"subscribe_changes\"]
          }
        }
      }
    ]
  }"
```

### Node.js (`openai` SDK)

```js
import { readFileSync } from "node:fs";
import OpenAI from "openai";

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const mcpTool = JSON.parse(
  readFileSync("./connectors/openai-apps/responses-mcp.json", "utf8")
);
mcpTool.headers.Authorization = `Bearer ${process.env.DOS_API_KEY}`;

const connector = JSON.parse(
  readFileSync("./connectors/openai-apps/chatgpt-connector.json", "utf8")
);

const response = await client.responses.create({
  model: "gpt-5",
  instructions: connector.system_instructions,
  input:
    "Compare vn/nd/2020/123-nd-cp/art-10/cl-2 between 2024-01-01 and 2026-01-01 for an SME on deduction VAT.",
  tools: [mcpTool],
});

console.log(response.output_text);
```

### Python (`openai` SDK)

```python
import json
import os
from pathlib import Path
from openai import OpenAI

client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])

mcp_tool = json.loads(Path("connectors/openai-apps/responses-mcp.json").read_text(encoding="utf-8"))
mcp_tool["headers"]["Authorization"] = f"Bearer {os.environ['DOS_API_KEY']}"

connector = json.loads(Path("connectors/openai-apps/chatgpt-connector.json").read_text(encoding="utf-8"))

response = client.responses.create(
    model="gpt-5",
    instructions=connector["system_instructions"],
    input="Check e-invoice vendor risk for tax code 0100109106 on invoice date 2026-01-15.",
    tools=[mcp_tool],
)

print(response.output_text)
```

---

## 2. ChatGPT Remote MCP Connector Setup

1. Open **ChatGPT → Settings → Connectors (or Apps / Developer Mode) → Create / Add Remote MCP Server**.
2. Set **MCP Server URL** to `https://api.dos.ai/mcp/law` (Streamable HTTP, `MCP 2025-03-26`).
3. Choose **Authentication**:
   - **OAuth 2.1 (PKCE `S256` via `DOS.Me`):** auto-discovered via RFC 9728 Protected Resource Metadata (`law:read`, `law:risk:read`, `law:watch:write`).
   - **Bearer API Key:** `Authorization: Bearer dos_sk_...` from [https://app.dos.ai](https://app.dos.ai).
4. Copy `system_instructions` from [`chatgpt-connector.json`](./chatgpt-connector.json) into your workspace/project instructions so every response enforces Canonical URI + `version_id`, `impact_basis`, VBHN separation, and `EXECUTION_GATE_BLOCKED`.
5. Keep user confirmation enabled for `subscribe_changes` (the only write tool).

---

## 3. OpenAI Apps SDK 16-Tool Annotation Map

Aligned 1:1 with [`mcp/tools.json`](../../mcp/tools.json) and [`apps-sdk-manifest.json`](./apps-sdk-manifest.json):

| # | Tool Name | Tier | Approval | `readOnlyHint` | `idempotentHint` | `destructiveHint` | `openWorldHint` |
|---:|---|---|---|---|---|---|---|
| 1 | `search_laws` | Free | `never` | `true` | `true` | `false` | `false` |
| 2 | `get_article` | Free | `never` | `true` | `true` | `false` | `false` |
| 3 | `get_law_as_of` | Free | `never` | `true` | `true` | `false` | `false` |
| 4 | `check_effectiveness` | Free | `never` | `true` | `true` | `false` | `false` |
| 5 | `compare_versions` | Free | `never` | `true` | `true` | `false` | `false` |
| 6 | `get_related_laws` | Free | `never` | `true` | `true` | `false` | `false` |
| 7 | `get_recent_changes` | Free | `never` | `true` | `true` | `false` | `false` |
| 8 | `get_wiki_topic` | Free | `never` | `true` | `true` | `false` | `false` |
| 9 | `verify_citation` | Free | `never` | `true` | `true` | `false` | `false` |
| 10 | `check_obligations` | Paid | `never` | `true` | `true` | `false` | `false` |
| 11 | `subscribe_changes` | Paid | `always` | `false` | `false` | `false` | `true` |
| 12 | `assess_regulatory_impact` | Paid | `never` | `true` | `true` | `false` | `false` |
| 13 | `check_business_risk` | Paid | `never` | `true` | `true` | `false` | `true` |
| 14 | `check_invoice_vendor_risk` | Paid | `never` | `true` | `true` | `false` | `true` |

---

## 4. Fail-Closed Legal Guardrails & Security

- **Canonical URI + Immutable `version_id`:** Every citation must include `doc_number`, Canonical ELI/AKN URI (`vn/...`), immutable `uuidv7` `version_id`, `as_of_date`, effectiveness `valid_range`, and `official_url`.
- **`impact_basis` Discipline:** Always read `impact_basis` (`mapped_obligations`, `unmapped_text_change`, `no_change`) from `assess_regulatory_impact`. Never fabricate a `low` severity label on `unmapped_text_change`; always preserve `human_review_required: true`.
- **VBHN Separation:** Never cite a Vietnamese consolidated text (*Văn bản hợp nhất*, `VBHN`, `vn/vbhn/...`, `consolidated_source_doc_*`) as an operative amending act; always separate `operative_amending_acts` from consolidated reference metadata.
- **Execution Gate (`EXECUTION_GATE_BLOCKED`):** Never derive binding tax rates, thresholds, penalties, or deadlines from `get_wiki_topic`, `get_recent_changes`, or `silver`-tier prose. Require `check_obligations` (`status: "human_approved"` + Gold `source_version_ids`) and escalate to human review on `402` or `EXECUTION_GATE_BLOCKED`.
- **Server-Bound Tenant Isolation:** Tenant scope is resolved strictly server-side from the authenticated credential—never pass client-supplied tenant organization IDs.
- **License:** [Apache License 2.0](../../LICENSE).
