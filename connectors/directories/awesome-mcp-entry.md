# Awesome MCP & Community Directory Entries (`ai.dos/law`)

Copy-paste snippets for submitting **DOS Legal Core (Vietnamese Law MCP)** to community MCP directories (such as `punkpeye/awesome-mcp-servers`, `wong2/awesome-mcp-servers`, `appcypher/awesome-mcp-servers`, and curated legal-AI lists).

- **Official MCP Registry ID:** `ai.dos/law` (`v0.47.0`)
- **Direct Streamable HTTP Endpoint:** `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`)
- **REST API Base URL:** `https://api.dos.ai/v1/law` (**37 OpenAPI 3.1.0 routes**)
- **Landing & Docs:** [https://luat.app/api-mcp](https://luat.app/api-mcp)
- **Open Ecosystem Thin Edge:** [https://github.com/DOS/Luat](https://github.com/DOS/Luat) (`Apache-2.0`, zero runtime dependencies)

---

## 1. One-Line Awesome-List Entry (Standard Markdown)

```markdown
- [DOS/Luat (`ai.dos/law`)](https://github.com/DOS/Luat) ☁️ 📇 🏠 - Vietnamese bitemporal legal intelligence MCP server ([`https://api.dos.ai/mcp/law`](https://luat.app/api-mcp)) with 22 structured MCP tools (backed by 37 OpenAPI v1 REST routes) for hybrid legal search, Vietnamese Administrative Procedures (TTHC — 7,145 DVCQG procedures with legal-basis drift alerts), Vietnam HS Code & FTA Tariffs, Supreme Court Precedents (Án lệ TANDTC), Official Legal Templates & Curated `.docx` Contracts (Biểu mẫu pháp lý & Hợp đồng mẫu), point-in-time consolidation, clause diffs, citation verification, compliance obligations, regulatory impact assessment, Legal Watch webhooks, and taxpayer/e-invoice vendor risk checks (`Apache-2.0` thin edge; `DOS.Me` OAuth 2.1 & `dos_sk_...` API key).
```

## 2. Short Directory Card Description (≤ 240 chars)

```text
Vietnamese bitemporal legal intelligence MCP (https://api.dos.ai/mcp/law): 22 MCP tools & 37 REST routes for hybrid search, TTHC procedures, HS/FTA tariffs, Án lệ precedents, official templates & curated .docx contracts, consolidation, citations & compliance. Apache-2.0.
```

## 3. Detailed Directory Listing Block

```markdown
### DOS Legal Core — Vietnamese Law MCP (`ai.dos/law`)

- **Website:** https://luat.app/api-mcp
- **Repository:** https://github.com/DOS/Luat (`Apache-2.0` thin edge — zero-dependency SDKs, specs, and MCP connectors)
- **Remote MCP (Streamable HTTP `2025-03-26`):** `https://api.dos.ai/mcp/law`
- **Stdio Bridge (npm):** `npx -y --package @dos.ai/law dos-law-check mcp-proxy`
- **Authentication:** 1-click `DOS.Me` OAuth 2.1 (PKCE `S256`) or unified `dos_sk_...` Bearer API key (`DOS_API_KEY`)
- **Surface:** **22 structured MCP tools** + **37 OpenAPI 3.1.0 REST routes** (`https://api.dos.ai/v1/law`)

#### 22 MCP Tools

| # | Tool | Purpose |
|---|---|---|
| 1 | `search_laws` | Hybrid Vietnamese legal search (exact + FTS + vector + graph rerank) filtered by temporal validity |
| 2 | `get_article` | Fetch an exact legal clause/article by canonical ELI/AKN URI with breadcrumbs and active amendments |
| 3 | `get_law_as_of` | Reconstruct a point-in-time consolidated legal document (`synthesized` vs `official_consolidated`) |
| 4 | `check_effectiveness` | Deterministic point-in-time effectiveness and amendment/repeal validity check |
| 5 | `compare_versions` | Structured clause-level diff between two legal dates for a canonical node URI |
| 6 | `get_related_laws` | Recursive temporal knowledge graph traversal (`amends`, `guides`, `repeals`, `exceptions`) |
| 7 | `get_recent_changes` | List newly published, amended, repealed, or upcoming legal provisions |
| 8 | `get_wiki_topic` | Fetch a derived Legal Wiki synthesis with grounded immutable `version_id` citations |
| 9 | `verify_citation` | Anti-hallucination citation verifier checking existence, effectiveness, and claim support |
| 10 | `check_obligations` | Query `human_approved` deterministic compliance rules for deadlines and statutory obligations |
| 11 | `subscribe_changes` | Register Legal Watch in-app and optional HTTPS webhook notifications (SSRF-protected) |
| 12 | `assess_regulatory_impact` | Before-vs-after regulatory impact assessment correlating legal diffs with compliance obligation deltas |
| 13 | `search_precedents` | Search official Supreme People's Court Precedents (*Án lệ TANDTC*) by keyword, domain, status, year, or `doc_uri` |
| 14 | `get_precedent` | Fetch full Supreme People's Court Precedent detail with official `anle.toaan.gov.vn` URL and linked `legal_bases` |
| 15 | `search_templates` | Search official Vietnamese Legal Templates & Forms (*Biểu mẫu pháp lý*) by keyword, domain, source type, status, and `as_of_date` |
| 16 | `get_template` | Fetch full Official Legal Template detail with official `*.gov.vn`/`vbpl.vn`/`quochoi.vn` URLs and linked `legal_bases` |
| 17 | `check_business_risk` | Official Vietnamese taxpayer registration (MST/HKD) and public risk bulletin lookup |
| 18 | `check_invoice_vendor_risk` | Point-in-time Vietnamese e-invoice vendor legal risk check against tax notice windows and thresholds |
| 19 | `search_hs_codes` | Search Vietnam 2/4/6/8-digit HS nomenclature codes with point-in-time MFN and best FTA tariff highlights |
| 20 | `get_hs_tariff` | Fetch full Vietnam HS code hierarchy, child subheadings, and point-in-time MFN/FTA/VAT/SCT tariff rates with Decree provenance |
| 21 | `search_procedures` | Search 7,145 Vietnamese Administrative Procedures (TTHC) from DVCQG by keyword, level, agency, category, or online full-process availability |
| 22 | `get_procedure` | Fetch full Vietnamese Administrative Procedure (TTHC) dossier checklist, fees, steps, attachments, and point-in-time legal-basis drift alerts |
```

## 4. Quick-Connect Snippets for Directory Pages

### Direct Streamable HTTP (Recommended)

```json
{
  "mcpServers": {
    "dos-law": {
      "type": "http",
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

### Legacy `stdio` Bridge (`@dos.ai/law`)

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
