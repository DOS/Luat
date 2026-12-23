# DOS Legal Core — GitHub Copilot Instructions

Follow these repository rules whenever generating, reviewing, or explaining Vietnamese legal code, compliance workflows, or legal citations backed by **[Luat.app API & MCP](https://luat.app/api-mcp)** (`https://api.dos.ai/mcp/law` and `https://api.dos.ai/v1/law`).

## Security & Endpoint Rules

- **Official Endpoints:** Point Streamable HTTP MCP clients (`MCP 2025-03-26`) to `https://api.dos.ai/mcp/law` and REST OpenAPI v1 clients to `https://api.dos.ai/v1/law` (Beta: `https://beta-api.dos.ai/...`).
- **No Hardcoded Credentials:** Never commit real `dos_sk_...` API keys or `whsec_...` webhook secrets. Reference `${DOS_API_KEY}` from environment variables or VS Code secret inputs (`${input:dos_api_key}` in `.vscode/mcp.json`).
- **Server-Bound Tenant Context:** `tenant_org_id` is bound strictly server-side from the authenticated `DOS_API_KEY` on `api.dos.ai` and must never be accepted or passed as a tool parameter.

## Grounding & Canonical ELI/AKN URI Standards

1. **Zero Memory Citations:** Never invent or recall Vietnamese `doc_number`s, article/clause/point numbers, or effective dates from memory. Retrieve and verify via DOS Legal Core tools.
2. **Pin `as_of_date` (`YYYY-MM-DD`):** Evaluate every query, consolidated view, and citation verification at an explicit `as_of_date`.
3. **Canonical URI Grammar (`8..256` chars, lowercase ASCII):**
   - Document URI: `vn/{doc_type}/{year}/{normalized_number}` (e.g., `vn/nd/2020/123-nd-cp`, `vn/luat/2019/38-2019-qh14`).
   - Node URI: `vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]` (e.g., `vn/nd/2020/123-nd-cp/art-10/cl-2`).
   - 15 canonical `doc_type` codes: `hp`, `bl`, `luat`, `nq`, `pl`, `l`, `nd`, `qd`, `tt`, `ttlt`, `ct`, `vbhn`, `cv`, `tb`, `khac`.
   - Strictly increasing depth order: `part`/`app` (1) < `ch` (2) < `sec` (3) < `art` (4) < `cl` (5) < `pt` (6).
4. **Required Attribution Metadata:** Include `doc_number`, `node_uri`, immutable `version_id` (`uuidv7`), `effectiveness_at_date` + `valid_range`, and `official_url`.

## Exact 22 MCP Tools (`mcp/tools.json`)

- **Knowledge / Read-Only (15 free tools):**
  - `search_laws` — hybrid bitemporal search (never combine `province` with `scope: "central"`).
  - `get_article` — exact clause/article with hierarchy breadcrumbs and active amendments.
  - `get_law_as_of` — point-in-time consolidated text (always display `consolidation_type` and `official_source_disclaimer`).
  - `check_effectiveness` — deterministic validity & modifying edges at `as_of_date`.
  - `compare_versions` — structured clause-level diff between `date_a` and `date_b`.
  - `get_related_laws` — temporal knowledge graph traversal (`amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `implements`, `cites`, `exception_to`, `suspends`).
  - `get_recent_changes` — newly published/amended/repealed/upcoming provisions since `since_date` (surface `preliminary` flag).
  - `get_wiki_topic` — Legal Wiki discovery synthesis (check `verification_status` / `staleness_reason`; never treat as binding law).
  - `verify_citation` — anti-hallucination verifier checking existence, effectiveness on `as_of_date`, and claim support.
  - `search_precedents` — Free-read search across official Supreme People's Court Precedents (*Án lệ TANDTC*; `GET /v1/law/case-law`).
  - `get_precedent` — Free-read full Supreme People's Court Precedent detail by kebab-case `slug` with official `https://anle.toaan.gov.vn/` `source_url` and linked statutory `legal_bases` (`GET /v1/law/case-law/{slug}`).
  - `search_templates` — Free-read search across official Vietnamese Legal Templates & Forms (*Biểu mẫu pháp lý*; `GET /v1/law/templates`).
  - `get_template` — Free-read full Official Legal Template detail by canonical ID (`proc:<slug>` or `app:<slug>`) with official `*.gov.vn`/`vbpl.vn`/`quochoi.vn` `download_url`/`source_url` and linked statutory `legal_bases` (`GET /v1/law/templates/{id}`).
  - `search_hs_codes` — Free-read search across Vietnam 2/4/6/8-digit HS nomenclature codes with point-in-time MFN and best FTA tariff highlights (`GET /v1/law/hs-codes`).
  - `get_hs_tariff` — Free-read full Vietnam HS code hierarchy, child subheadings, and point-in-time MFN/FTA/VAT/SCT tariff rates with C/O forms and Decree provenance (`GET /v1/law/hs-codes/{code}`).
  - `search_procedures` — Free-read search across 7,145 Vietnamese Administrative Procedures (TTHC) from DVCQG (`GET /v1/law/procedures`).
  - `get_procedure` — Free-read full Vietnamese Administrative Procedure (TTHC) dossier checklist, fees, steps, attachments, `https://dichvucong.gov.vn/` provenance, and point-in-time legal-basis drift alerts (`GET /v1/law/procedures/{codeOrSlug}`).
- **Execution, Watch, Regulatory Impact & Business Risk (5 paid tools):**
  - `check_obligations` — deterministic `human_approved` Compliance Rules backed by Gold `source_version_ids`.
  - `subscribe_changes` — Legal Watch in-app or HTTPS webhook subscription (`subscription_scope`, `delivery_mode`, public `https://` SSRF-safe `webhook_url`, one-time `signing_secret_once`, verify incoming `HMAC-SHA256` signatures over raw unparsed request body bytes).
  - `assess_regulatory_impact` — Paid deterministic before-vs-after regulatory impact assessment correlating legal diffs (`date_a <= date_b`) with `human_approved` compliance obligation deltas (always `human_review_required: true`; `POST /v1/law/compliance/impact`).
  - `check_business_risk` — Vietnamese taxpayer registration status (MST/HKD) & public risk bulletins (REST is strictly `POST /v1/law/risk/lookup` JSON body, never GET).
  - `check_invoice_vendor_risk` — point-in-time e-invoice vendor risk evaluation against historical tax notice windows and Gate 4 human-approved cashless thresholds.

## Fail-Closed Verification Policy

- **Citation Gate:** Accept a citation as binding ONLY when `check_effectiveness` confirms validity on `as_of_date` AND `verify_citation` returns `verdict === "supported"`, `citation_exists === true`, and `effective_on_date === true` (with `evidence_pack.confidence !== "insufficient_evidence"`). Otherwise abstain, downgrade, or mark expired.
- **Execution Gate:** Production compliance workflows must rely exclusively on `check_obligations` rules with `status === "human_approved"` and valid Gold `source_version_ids`; halt and escalate to human review if missing, stale, or blocked (`402` / `EXECUTION_GATE_BLOCKED`).
- **SDKs & CI:** Use `@dos.ai/law` (TypeScript), `dos-law` (Python), or `sdks/go` (Go); validate URIs and citations locally with `dos-law-check uri-check`, `dos-law-check audit-citations <file> --fail-on-invalid`, or the `dos-law-audit-citations-strict` `pre-commit` hook.
