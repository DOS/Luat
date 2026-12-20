# DOS Law Gemini CLI Extension & Vertex AI Agent Builder Pack (`dos-law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Official **Gemini CLI Extension pack** and **Vertex AI Agent Builder / Gemini tool template** (`Apache-2.0`, version `0.25.0`) for **Vietnamese bitemporal legal intelligence, Regulatory Impact Assessment, and Business Risk** powered by **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, 18 canonical tools) and OpenAPI v1 REST API (`https://api.dos.ai/v1/law`).

Includes:
- [`gemini-extension.json`](./gemini-extension.json) — Gemini CLI Extension manifest (`name: "dos-law"`, `version: "0.25.0"`, `contextFileName: "GEMINI.md"`, Streamable HTTP MCP server `https://api.dos.ai/mcp/law`)
- [`GEMINI.md`](./GEMINI.md) — Drop-in Vietnamese legal fail-closed context guardrails (Canonical ELI/AKN URIs + immutable `version_id`, `as_of_date`, `impact_basis`, VBHN `consolidated_source_doc_*` vs `operative_amending_acts` separation, and `EXECUTION_GATE_BLOCKED` fail-closed compliance & vendor risk gates)
- [`vertex-ai-tool.json`](./vertex-ai-tool.json) — Vertex AI Agent Builder / Gemini function-calling template referencing `https://api.dos.ai/v1/law`, `https://api.dos.ai/mcp/law`, and all 18 canonical tools from [`mcp/tools.json`](../../mcp/tools.json)

---

## 1. Prerequisites & API Key Hygiene

Obtain a unified `dos_sk_...` API key at [`https://app.dos.ai`](https://app.dos.ai) (see [`https://luat.app/api-mcp`](https://luat.app/api-mcp)):

```bash
export DOS_API_KEY="dos_sk_your_key_here"
```

> **Security Hygiene:** Never commit a real `dos_sk_...` key to Git. Both `gemini-extension.json` and `vertex-ai-tool.json` reference `${DOS_API_KEY}` from your environment at runtime. Tenant isolation is strictly server-bound on `api.dos.ai` — never pass tenant or organization IDs as tool parameters.

---

## 2. Install as a Gemini CLI Extension

### Option A — Link directly from a local `DOS/Luat` clone

```bash
git clone https://github.com/DOS/Luat.git
cd Luat
gemini extensions link ./connectors/gemini-extensions
```

### Option B — Copy into `~/.gemini/extensions/dos-law`

```bash
mkdir -p ~/.gemini/extensions/dos-law
cp ./connectors/gemini-extensions/gemini-extension.json ~/.gemini/extensions/dos-law/
cp ./connectors/gemini-extensions/GEMINI.md ~/.gemini/extensions/dos-law/
```

Once installed, Gemini CLI automatically loads `GEMINI.md` as context instructions and mounts the `dos-law` Streamable HTTP MCP server (`https://api.dos.ai/mcp/law`).

### Option C — Standalone `~/.gemini/settings.json` (without Extension pack)

Merge [`../../mcp/configs/gemini-cli.json`](../../mcp/configs/gemini-cli.json) into `~/.gemini/settings.json` (or `.gemini/settings.json` per workspace), or generate it automatically:

```bash
npx --package @dos.ai/law dos-law-check init gemini-cli --write ~/.gemini/settings.json
```

> **Beta Gateway Note:** To test against Beta while Production rollout is progressing, temporarily point `httpUrl` to `https://beta-api.dos.ai/mcp/law`.

---

## 3. Legacy `stdio` Proxy Fallback

If your Gemini CLI build or sandboxed environment only supports `stdio` MCP transports instead of direct Streamable HTTP (`2025-03-26`), bridge `stdin`/`stdout` to `https://api.dos.ai/mcp/law` using `@dos.ai/law`'s built-in `mcp-proxy`:

```json
{
  "mcpServers": {
    "dos-law": {
      "command": "npx",
      "args": ["-y", "--package", "@dos.ai/law", "dos-law-check", "mcp-proxy"],
      "env": {
        "DOS_API_KEY": "${DOS_API_KEY}"
      }
    }
  }
}
```

---

## 4. Vertex AI Agent Builder & Gemini Function Calling Setup

### Option A — Vertex AI Agent Builder (OpenAPI / MCP Tool Import)

1. In **Google Cloud Console → Vertex AI Agent Builder**, open your Agent and select **Tools → Create**.
2. Choose **MCP** (pointing to `https://api.dos.ai/mcp/law` with `Authorization: Bearer ${DOS_API_KEY}` and `MCP-Protocol-Version: 2025-03-26`) **or** **OpenAPI** using [`../../docs/openapi-v1.yaml`](../../docs/openapi-v1.yaml) targeting `https://api.dos.ai/v1/law` with Secret Manager-backed Bearer auth.
3. Paste the fail-closed rules from [`GEMINI.md`](./GEMINI.md) into your Agent's **System Instructions** so Vertex AI enforces Canonical ELI/AKN URIs, `as_of_date`, `impact_basis`, VBHN vs `operative_amending_acts` separation, and `EXECUTION_GATE_BLOCKED` vendor risk gates.
4. Use [`vertex-ai-tool.json`](./vertex-ai-tool.json) as the canonical Gemini-compatible `functionDeclarations` manifest (pre-sanitized without `additionalProperties`) and `restOperationMap` for custom webhook/Cloud Run tool executors.

### Option B — Programmatic Google GenAI / Vertex AI SDKs (`@dos.ai/law` & `dos-law`)

**TypeScript (`@google/genai` + `@dos.ai/law`):**

```ts
import { GoogleGenAI } from "@google/genai";
import { DosLawClient, createLawToolExecutor, toGeminiTools } from "@dos.ai/law";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const tools = toGeminiTools({ includePaid: true }); // All 18 canonical tools
const executeTool = createLawToolExecutor(law, { includePaid: true });

const response = await ai.models.generateContent({
  model: "gemini-2.5-pro",
  contents: "Kiểm tra hiệu lực Điều 10 Khoản 2 Nghị định 123/2020/NĐ-CP vào ngày 2025-12-31.",
  config: { tools },
});

// Dispatch returned functionCall via executeTool(call.name, call.args)
```

**Python (`google-genai` + `dos-law`):**

```python
import os
from dos_law import DosLawClient, execute_law_tool, to_gemini_tools

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
tools = to_gemini_tools(include_paid=True)  # All 18 canonical tools

# When Gemini returns a function_call(name, args):
result = execute_law_tool(client, call.name, dict(call.args), include_paid=True)
```

---

## 5. Exposed MCP & Vertex AI Tools (16 Canonical Tools Aligned with `mcp/tools.json`)

| # | Tool | Tier / Mode | REST Route (`https://api.dos.ai/v1/law`) | Purpose |
|---:|---|---|---|---|
| 1 | `search_laws` | Free (Knowledge) | `POST /search` | Hybrid bitemporal search (`as_of_date`, `scope`/`province`, `doc_type`, `status`, `issuer`, `year`, `search_in`) |
| 2 | `get_article` | Free (Knowledge) | `GET /article` | Exact article/clause text by `node_uri` with breadcrumbs and active amendments |
| 3 | `get_law_as_of` | Free (Knowledge) | `GET /as-of` | Point-in-time consolidated text (`synthesized` vs `official_consolidated`) |
| 4 | `check_effectiveness` | Free (Knowledge) | `POST /effectiveness` | Deterministic temporal validity check at `as_of_date` |
| 5 | `compare_versions` | Free (Knowledge) | `POST /compare` | Structured clause-level diff between `date_a` and `date_b` |
| 6 | `get_related_laws` | Free (Knowledge) | `POST /related` | Temporal knowledge graph traversal (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | Free (Knowledge) | `POST /recent-changes` | Newly published, amended, repealed, or upcoming provisions since `since_date` |
| 8 | `get_wiki_topic` | Free (Knowledge) | `POST /wiki/topics` | Derived Legal Wiki synthesis grounded to `source_version_ids` (discovery only) |
| 9 | `verify_citation` | Free (Knowledge) | `POST /citations/verify` | Anti-hallucination verifier checking existence, effectiveness, and claim support |
| 10 | `check_obligations` | Paid (Execution) | `POST /compliance/obligations` | Deterministic `human_approved` Compliance Rules backed by Gold `source_version_ids` |
| 11 | `subscribe_changes` | Paid (Watch) | `POST /watch/subscriptions` | Register in-app or HTTPS Legal Watch webhooks (`subscription_scope`, `delivery_mode`; SSRF-protected) |
| 12 | `assess_regulatory_impact` | Paid (Impact) | `POST /compliance/impact` | Before-vs-after regulatory impact assessment correlating clause diffs with `human_approved` obligation deltas (`impact_basis`, `human_review_required: true`) |
| 13 | `check_business_risk` | Paid (Risk) | `POST /risk/lookup` | Vietnamese taxpayer registration status (MST/HKD) & public risk bulletins (Tax, BHXH, Procurement) with official deep links |
| 14 | `check_invoice_vendor_risk` | Paid (Risk) | `POST /risk/invoice-check` | Point-in-time e-invoice vendor legal risk check against historical tax notice windows & Gate 4 cashless thresholds |

---

## Privacy & License

- **Privacy & Terms:** Managed under DOS Legal Gateway policies at [`https://luat.app/api-mcp`](https://luat.app/api-mcp) and [`https://app.dos.ai`](https://app.dos.ai).
- **License:** [Apache License 2.0](../../LICENSE).
