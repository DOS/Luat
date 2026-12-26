# DOS Law Gemini CLI Extension & Vertex AI Agent Builder Pack (`dos-law`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Official **Gemini CLI Extension pack** and **Vertex AI Agent Builder / Gemini tool template** (`Apache-2.0`, version `0.56.0`) for **Vietnamese bitemporal legal intelligence, Vietnam HS Code & FTA Tariffs (21 regimes), Administrative Procedures (TTHC via `https://dichvucong.gov.vn/`), Supreme Court Precedents (*Án lệ TANDTC*), Official Legal Templates & Forms, Regulatory Impact Assessment, and Business Risk** powered by **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, **22 canonical tools: 17 Free / 5 Paid, 21 Read-Only / 1 Write**) and OpenAPI v1 REST API (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

Includes:
- [`gemini-extension.json`](./gemini-extension.json) — Gemini CLI Extension manifest (`name: "dos-law"`, `version: "0.56.0"`, `contextFileName: "GEMINI.md"`, Streamable HTTP MCP server `https://api.dos.ai/mcp/law`)
- [`GEMINI.md`](./GEMINI.md) — Drop-in Vietnamese legal fail-closed context guardrails (Canonical ELI/AKN URIs + immutable `version_id`, `as_of_date`, `impact_basis`, VBHN primary-source check separating `consolidated_source_doc_*` vs `operative_amending_acts`, `https://dichvucong.gov.vn/` TTHC provenance + fail-closed `has_drift_alert` / `drift_alert` legal-basis drift warnings, HS/FTA grounding, and `EXECUTION_GATE_BLOCKED` compliance & vendor risk gates)
- [`vertex-ai-tool.json`](./vertex-ai-tool.json) — Vertex AI Agent Builder / Gemini function-calling template referencing `https://api.dos.ai/v1/law`, `https://api.dos.ai/mcp/law`, and all 22 canonical tools from [`mcp/tools.json`](../../mcp/tools.json)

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
3. Paste the fail-closed rules from [`GEMINI.md`](./GEMINI.md) into your Agent's **System Instructions** so Vertex AI enforces Canonical ELI/AKN URIs, `as_of_date`, `impact_basis`, VBHN primary-source separation, `https://dichvucong.gov.vn/` TTHC provenance with fail-closed `has_drift_alert` / `drift_alert` warnings, and `EXECUTION_GATE_BLOCKED` vendor risk gates.
4. Use [`vertex-ai-tool.json`](./vertex-ai-tool.json) as the canonical Gemini-compatible `functionDeclarations` manifest (pre-sanitized without `additionalProperties` or non-string `enum`s) and `restOperationMap` for custom webhook/Cloud Run tool executors.

### Option B — Programmatic Google GenAI / Vertex AI SDKs (`vertex-ai-tool.json` + `@dos.ai/law` / `dos-law`)

Load the pre-sanitized 22-tool `functionDeclarations` from [`vertex-ai-tool.json`](./vertex-ai-tool.json) (which omits `additionalProperties` and non-string `enum`s for strict Gemini Schema compatibility) and dispatch tool calls with `@dos.ai/law` or `dos-law`:

**TypeScript (`@google/genai` + `@dos.ai/law`):**

```ts
import { readFileSync } from "node:fs";
import { GoogleGenAI } from "@google/genai";
import { DosLawClient, createLawToolExecutor } from "@dos.ai/law";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const { tools, systemInstruction } = JSON.parse(
  readFileSync("./connectors/gemini-extensions/vertex-ai-tool.json", "utf8")
); // All 22 pre-sanitized canonical tools (17 Free + 5 Paid)
const executeTool = createLawToolExecutor(law, { includePaid: true });

const response = await ai.models.generateContent({
  model: "gemini-2.5-pro",
  contents:
    "Look up Vietnam HS code 09012110 EVFTA tariff rate as of 2026-01-01, and search DVCQG TTHC procedures for enterprise registration while checking has_drift_alert.",
  config: { systemInstruction, tools },
});

// Require explicit user confirmation before dispatching the only write tool (`subscribe_changes`)
// if (call.name === "subscribe_changes" && !userConfirmed) throw new Error("Confirmation required");
// const result = await executeTool(call.name, call.args);
```

**Python (`google-genai` + `dos-law`):**

```python
import json
import os
from pathlib import Path
from google import genai
from google.genai import types
from dos_law import DosLawClient, execute_law_tool

ai = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
vertex_pack = json.loads(
    Path("connectors/gemini-extensions/vertex-ai-tool.json").read_text(encoding="utf-8")
)

response = ai.models.generate_content(
    model="gemini-2.5-pro",
    contents="Look up Vietnam HS code 09012110 EVFTA tariff rate as of 2026-01-01 and check DVCQG TTHC has_drift_alert.",
    config=types.GenerateContentConfig(
        system_instruction=vertex_pack["systemInstruction"],
        tools=vertex_pack["tools"],  # All 22 pre-sanitized canonical tools (17 Free + 5 Paid)
    ),
)

# Require explicit user confirmation before dispatching the only write tool (`subscribe_changes`):
# if call.name == "subscribe_changes" and not user_confirmed:
#     raise RuntimeError("Confirmation required")
# result = execute_law_tool(client, call.name, dict(call.args), include_paid=True)
```

---

## 5. Exposed MCP & Vertex AI Tools (22 Canonical Tools: 17 Free / 5 Paid, 21 Read-Only / 1 Write)

Aligned 1:1 with [`mcp/tools.json`](../../mcp/tools.json) and [`vertex-ai-tool.json`](./vertex-ai-tool.json):

| # | Tool | Tier | Mode | REST Route (`https://api.dos.ai/v1/law`) | Purpose |
|---:|---|---|---|---|---|
| 1 | `search_laws` | Free | Read-Only | `POST /search` | Hybrid bitemporal search (`as_of_date`, `scope`/`province`, `doc_type`, `status`, `issuer`, `year`, `search_in`) |
| 2 | `get_article` | Free | Read-Only | `GET /article` | Exact article/clause text by `node_uri` with breadcrumbs and active amendments |
| 3 | `get_law_as_of` | Free | Read-Only | `GET /as-of` | Point-in-time consolidated text (`synthesized` vs `official_consolidated`) |
| 4 | `check_effectiveness` | Free | Read-Only | `POST /effectiveness` | Deterministic temporal validity check at `as_of_date` |
| 5 | `compare_versions` | Free | Read-Only | `POST /compare` | Structured clause-level diff between `date_a` and `date_b` |
| 6 | `get_related_laws` | Free | Read-Only | `POST /related` | Temporal knowledge graph traversal (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | Free | Read-Only | `POST /recent-changes` | Newly published, amended, repealed, or upcoming provisions since `since_date` |
| 8 | `get_wiki_topic` | Free | Read-Only | `POST /wiki/topics` | Derived Legal Wiki synthesis grounded to `source_version_ids` (discovery only) |
| 9 | `verify_citation` | Free | Read-Only | `POST /citations/verify` | Anti-hallucination verifier checking existence, effectiveness, and claim support |
| 10 | `check_obligations` | Paid | Read-Only | `POST /compliance/obligations` | Deterministic `human_approved` Compliance Rules backed by Gold `source_version_ids` |
| 11 | `subscribe_changes` | Paid | **Write** | `POST /watch/subscriptions` | Register in-app or HTTPS Legal Watch webhooks (`subscription_scope`, `delivery_mode`; SSRF-protected) |
| 12 | `assess_regulatory_impact` | Paid | Read-Only | `POST /compliance/impact` | Before-vs-after regulatory impact assessment correlating clause diffs with `human_approved` obligation deltas (`impact_basis`, `human_review_required: true`) |
| 13 | `search_precedents` | Free | Read-Only | `GET /case-law` | Search official Supreme People's Court Precedents (*Án lệ TANDTC*) by keyword, domain, status, year, or `doc_uri` |
| 14 | `get_precedent` | Free | Read-Only | `GET /case-law/{slug}` | Full Supreme People's Court Precedent text with `https://anle.toaan.gov.vn/` `source_url` and linked `legal_bases` |
| 15 | `search_templates` | Free | Read-Only | `GET /templates` | Search official Vietnamese Legal Templates, Forms & Curated Contracts (*Biểu mẫu pháp lý*) |
| 16 | `get_template` | Free | Read-Only | `GET /templates/{id}` | Fetch full template metadata, placeholders, clauses, `.docx` path/URL, and statutory `doc_uri` legal bases |
| 17 | `check_business_risk` | Paid | Read-Only | `POST /risk/lookup` | Vietnamese taxpayer registration status (MST/HKD) & public risk bulletins (Tax, BHXH, Procurement) with official deep links |
| 18 | `check_invoice_vendor_risk` | Paid | Read-Only | `POST /risk/invoice-check` | Point-in-time e-invoice vendor legal risk check against historical tax notice windows & Gate 4 cashless thresholds |
| 19 | `search_hs_codes` | Free | Read-Only | `GET /hs-codes` | Search Vietnam 2/4/6/8-digit HS nomenclature with point-in-time MFN and best preferential FTA tariff highlights across 21 regimes |
| 20 | `get_hs_tariff` | Free | Read-Only | `GET /hs-codes/{code}` | Full HS code hierarchy and point-in-time MFN/NORMAL/EXPORT/VAT/SCT + preferential FTA rates with `co_form` and Decree provenance |
| 21 | `search_procedures` | Free | Read-Only | `GET /procedures` | Search Vietnamese Administrative Procedures (TTHC) from DVCQG (`https://dichvucong.gov.vn/`) by keyword, `level`, `agency_code`, `category`, or `full_process` |
| 22 | `get_procedure` | Free | Read-Only | `GET /procedures/{codeOrSlug}` | Full TTHC detail by DVCQG code or slug with steps, fees, attachments, `https://dichvucong.gov.vn/` `source_url`, and deterministic legal-basis drift alerts (`has_drift_alert`) |
| 23 | `screen_decree_141` | Free | Read-Only | MCP `screen_decree_141` | Deterministic Decree 141/2026/NĐ-CP screener (HKD 1B VND e-invoice mandate & SME CIT exemption) |
| 24 | `screen_decree_441` | Free | Read-Only | MCP `screen_decree_441` | Deterministic Decree 441/2026/NĐ-CP screener (high-tech CIT incentives & 5M VND cash exceptions) |
| 25 | `check_vat_2027` | Free | Read-Only | MCP `check_vat_2027` | Deterministic Vietnam VAT 2027 cutover (`8% -> 10%` on `2027-01-01`) & Law 48/2024/QH15 rate checker |
| 26 | `check_pit_bhxh_2026` | Free | Read-Only | MCP `check_pit_bhxh_2026` | Deterministic Vietnam PIT (Law 109/2025/QH15 & Decree 253/2026/NĐ-CP Art. 50(2)) & compulsory BHXH/BHYT/BHTN checker |

---

## 6. Fail-Closed Legal Guardrails

- **DVCQG Provenance & Fail-Closed Legal-Basis Drift:** Every TTHC answer from `search_procedures` / `get_procedure` must cite the official `https://dichvucong.gov.vn/` `source_url` and `procedure_code`. Whenever `has_drift_alert === true` or any `legal_bases[].drift_alert === true`, fail closed with a clear legal-basis drift warning and verify affected `doc_uri` via `check_effectiveness` before advising any filing.
- **VBHN Primary-Source Check:** Never cite a Vietnamese consolidated document (*Văn bản hợp nhất*, `VBHN`, `vn/vbhn/...`, `consolidated_source_doc_*`) as an operative amending act; always verify primary statutory sources and cite `operative_amending_acts`.
- **HS Code & FTA Tariff Grounding:** Always pin `as_of` (`YYYY-MM-DD`) and cite `code`, `regime`, `co_form`, `source_doc_uri`, and `valid_range` without fabricating tariff rates.
- **Execution Gate (`EXECUTION_GATE_BLOCKED`):** Never derive binding tax rates, thresholds, penalties, or deadlines from `get_wiki_topic`, `get_recent_changes`, or `silver`-tier prose; require `check_obligations` (`status: "human_approved"` + Gold `source_version_ids`).

---

## Privacy & License

- **Privacy & Terms:** Managed under DOS Legal Gateway policies at [`https://luat.app/api-mcp`](https://luat.app/api-mcp) and [`https://app.dos.ai`](https://app.dos.ai).
- **License:** [Apache License 2.0](../../LICENSE).
