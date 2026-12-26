# Claude Connectors (`api.dos.ai` — 22 Canonical MCP Tools)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Connect **Claude.ai (Web & Mobile)**, **Claude Desktop**, **Claude Code (CLI)**, and the **Anthropic Claude API** to **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law`, Streamable HTTP, `MCP 2025-03-26`) with all **22 canonical MCP tools (`17 Free / 5 Paid`, `21 Read-Only / 1 Write`)** — including **Vietnam HS Code & FTA Tariffs (21 regimes)** and **DVCQG Administrative Procedures (TTHC, `https://dichvucong.gov.vn/`)**.

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

---

## 1. Claude.ai Web & Mobile (No GitHub Code Needed)

Mainstream users on **Claude.ai (Web / Mobile)** do **not** need to clone this repository or run any local code. Add a custom remote connector directly to:

- **Remote MCP Server URL:** `https://api.dos.ai/mcp/law` (Beta: `https://beta-api.dos.ai/mcp/law`)
- **Protocol:** Streamable HTTP (`MCP-Protocol-Version: 2025-03-26`)
- **Authentication:** Unified `DOS.AI` API key (`dos_sk_...` from [`https://app.dos.ai`](https://app.dos.ai)) or 1-click `DOS.Me` OAuth 2.1 when enabled on `api.dos.ai`.

---

## 2. Claude Code (CLI)

Register the hosted MCP server in one command (reads `DOS_API_KEY` from your shell environment):

```bash
export DOS_API_KEY="dos_sk_..."
claude mcp add --transport http dos-law https://api.dos.ai/mcp/law \
  --header "Authorization: Bearer ${DOS_API_KEY}" \
  --header "MCP-Protocol-Version: 2025-03-26"
```

Or drop [`../../mcp/configs/claude-code.json`](../../mcp/configs/claude-code.json) into your project's `.mcp.json`.

---

## 3. Claude Desktop

- **Recommended (Remote Streamable HTTP):** Add `https://api.dos.ai/mcp/law` directly in **Claude Desktop → Settings → Connectors** (OAuth 2.1 via `DOS.Me` or Bearer `dos_sk_...`).
- **Local `claude_desktop_config.json` (`stdio` proxy):** Because Claude Desktop's local config launches `command`-based `stdio` servers and passes `env` values literally (without `${VAR}` expansion), bridge to `https://api.dos.ai/mcp/law` using `@dos.ai/law`'s `mcp-proxy` and replace `"dos_sk_your_key_here"` **only inside your local, uncommitted config file**:

```json
{
  "mcpServers": {
    "dos-law": {
      "command": "npx",
      "args": ["-y", "--package", "@dos.ai/law", "dos-law-check", "mcp-proxy"],
      "env": {
        "DOS_API_KEY": "dos_sk_your_key_here"
      }
    }
  }
}
```

For HTTP-capable MCP hosts that support `${DOS_API_KEY}` environment expansion, [`./claude-desktop-config.json`](./claude-desktop-config.json) mirrors canonical [`../../mcp/configs/claude-desktop.json`](../../mcp/configs/claude-desktop.json).

---

## 4. Anthropic Claude API (`@dos.ai/law` & `dos-law`)

Use the zero-dependency `toAnthropicTools` / `to_anthropic_tools` helper to expose all **22 canonical tools** (`includePaid: true`) or the **17 Free-tier read-only tools** (`includePaid: false`):

**TypeScript (`@dos.ai/law`):**

```ts
import { DosLawClient, createLawToolExecutor, toAnthropicTools } from "@dos.ai/law";

const law = new DosLawClient({ apiKey: process.env.DOS_API_KEY! });
const tools = toAnthropicTools({ includePaid: false }); // 17 Free-tier read-only tools (set true for all 22)
const runTool = createLawToolExecutor(law, { includePaid: false });
```

**Python (`dos-law`):**

```python
import os
from dos_law import DosLawClient, execute_law_tool, to_anthropic_tools

client = DosLawClient(api_key=os.environ["DOS_API_KEY"])
tools = to_anthropic_tools(include_paid=True)  # All 22 canonical tools (17 Free + 5 Paid)
```

---

## 5. Exposed 22 Canonical MCP Tools (`17 Free / 5 Paid`, `21 Read-Only / 1 Write`)

Aligned 1:1 with [`mcp/tools.json`](../../mcp/tools.json):

| # | Tool | Tier | Mode | Purpose |
|---:|---|---|---|---|
| 1 | `search_laws` | Free | Read-Only | Hybrid Vietnamese bitemporal legal search (`as_of_date`, `scope`/`province`, `doc_type`, `status`, `issuer`, `year`) |
| 2 | `get_article` | Free | Read-Only | Fetch exact clause/article by Canonical ELI/AKN `node_uri` with breadcrumbs and active amendments |
| 3 | `get_law_as_of` | Free | Read-Only | Reconstruct point-in-time consolidated view (`synthesized` vs `official_consolidated`) |
| 4 | `check_effectiveness` | Free | Read-Only | Deterministic point-in-time effectiveness & amendment/repeal validity check |
| 5 | `compare_versions` | Free | Read-Only | Structured clause-level diff between `date_a` and `date_b` |
| 6 | `get_related_laws` | Free | Read-Only | Recursive temporal knowledge graph traversal (`amends`, `guides`, `repeals`, `exception_to`, ...) |
| 7 | `get_recent_changes` | Free | Read-Only | List newly published, amended, repealed, or upcoming provisions since `since_date` |
| 8 | `get_wiki_topic` | Free | Read-Only | Derived Legal Wiki synthesis grounded to immutable `source_version_ids` (discovery only) |
| 9 | `verify_citation` | Free | Read-Only | Anti-hallucination verifier checking existence, effectiveness, and claim support |
| 10 | `check_obligations` | Paid | Read-Only | Query `human_approved` deterministic Compliance Rules backed by Gold `source_version_ids` |
| 11 | `subscribe_changes` | Paid | **Write** | Register Legal Watch in-app or HTTPS webhooks (requires explicit confirmation; SSRF-protected) |
| 12 | `assess_regulatory_impact` | Paid | Read-Only | Deterministic before-vs-after regulatory impact assessment (`impact_basis`, `human_review_required: true`) |
| 13 | `search_precedents` | Free | Read-Only | Search official Supreme People's Court Precedents (*Án lệ TANDTC*) |
| 14 | `get_precedent` | Free | Read-Only | Fetch full Supreme People's Court Precedent with `https://anle.toaan.gov.vn/` `source_url` & `legal_bases` |
| 15 | `search_templates` | Free | Read-Only | Search official Vietnamese Legal Templates, Forms & Curated Contracts (*Biểu mẫu pháp lý*) |
| 16 | `get_template` | Free | Read-Only | Fetch full template metadata, placeholders, clauses, `.docx` download path/URL & statutory `doc_uri` |
| 17 | `check_business_risk` | Paid | Read-Only | Taxpayer registration status (MST/HKD) & public risk bulletins (Tax, BHXH, Procurement) with official deep links |
| 18 | `check_invoice_vendor_risk` | Paid | Read-Only | Point-in-time e-invoice vendor risk check against historical tax notice windows & Gate 4 cashless thresholds |
| 19 | `search_hs_codes` | Free | Read-Only | Search Vietnam 2/4/6/8-digit HS nomenclature with point-in-time MFN & best preferential FTA tariff highlights across 21 regimes |
| 20 | `get_hs_tariff` | Free | Read-Only | Full HS code hierarchy & point-in-time MFN/NORMAL/EXPORT/VAT/SCT + preferential FTA rates with `co_form` and Decree provenance |
| 21 | `search_procedures` | Free | Read-Only | Search Vietnamese Administrative Procedures (TTHC) from DVCQG (`https://dichvucong.gov.vn/`) |
| 22 | `get_procedure` | Free | Read-Only | Full DVCQG TTHC detail (steps, fees, attachments, `https://dichvucong.gov.vn/` `source_url`) & deterministic legal-basis drift alerts (`has_drift_alert`) |
| 23 | `screen_decree_141` | Free | Read-Only | Deterministic Decree 141/2026/NĐ-CP screener (HKD 1B VND e-invoice mandate & SME CIT exemption) |
| 24 | `screen_decree_441` | Free | Read-Only | Deterministic Decree 441/2026/NĐ-CP screener (high-tech CIT incentives & 5M VND cash exceptions) |
| 25 | `check_vat_2027` | Free | Read-Only | Deterministic Vietnam VAT 2027 cutover (`8% -> 10%` on `2027-01-01`) & Law 48/2024/QH15 rate checker |
| 26 | `check_pit_bhxh_2026` | Free | Read-Only | Deterministic Vietnam PIT (Law 109/2025/QH15 & Decree 253/2026/NĐ-CP Art. 50(2) 5M VND threshold) & compulsory BHXH/BHYT/BHTN checker |

---

## 6. Fail-Closed Legal Guardrails

- **DVCQG Provenance & Fail-Closed Legal-Basis Drift:** Always cite the official `https://dichvucong.gov.vn/` `source_url` and `procedure_code` for every TTHC response. Whenever `has_drift_alert === true` or any `legal_bases[].drift_alert === true`, fail closed with a prominent legal-basis drift warning and verify affected `doc_uri` via `check_effectiveness` / `get_related_laws` before advising any filing.
- **VBHN Primary-Source Check:** Never cite a Vietnamese consolidated text (*Văn bản hợp nhất*, `VBHN`, `vn/vbhn/...`, `consolidated_source_doc_*`) as an operative amending act; always verify underlying primary statutory instruments and cite `operative_amending_acts`.
- **HS Code & FTA Tariff Grounding:** Always pin `as_of` (`YYYY-MM-DD`) and report `code`, `regime` (21 canonical regimes), `co_form`, `source_doc_uri`, and `valid_range`; never fabricate tariff rates.
- **Canonical URI, `version_id` & Execution Gate (`EXECUTION_GATE_BLOCKED`):** Always bind `as_of_date`, cite Canonical ELI/AKN URIs + immutable `version_id`, require explicit confirmation before calling `subscribe_changes`, and never pass client-supplied tenant organization IDs.
