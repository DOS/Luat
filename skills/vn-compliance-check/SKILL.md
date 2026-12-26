---
name: vn-compliance-check
description: Run Vietnamese enterprise compliance obligation checks, Legal Wiki discovery, regulatory change monitoring, and HMAC-SHA256 Legal Watch webhook subscriptions via DOS Legal Core MCP tools (`check_obligations`, `get_wiki_topic`, `get_recent_changes`, `subscribe_changes`). Use for tax filing deadlines, statutory thresholds, regulatory updates, or Legal Watch webhook setup.
---

# Vietnamese Enterprise Compliance Check & Regulatory Watch

Execute deterministic compliance checks and monitor Vietnamese regulatory changes via `https://api.dos.ai/mcp/law` (or `@dos.ai/law@0.53.0` `dos-law-check mcp-proxy` with `DOS_API_KEY`).

## Execution Safety Split (`knowledge` vs `execution`)

1. **Discovery vs Execution:** `get_wiki_topic` and `get_recent_changes` are **discovery-only** (`knowledge`) tools. Never compute statutory tax rates, thresholds, penalties, or filing deadlines from Legal Wiki prose or `silver`-tier snippets.
2. **Fail-Closed Execution Gate:** High-stakes compliance calculations and filing workflows MUST rely exclusively on `check_obligations` rules with `status: "human_approved"` backed by `gold` `source_version_ids`.
3. **Stop on Uncertainty:** If `check_obligations` returns no `human_approved` rule, if `warnings` indicate an unverified amendment or stale dependency, or if the API returns `402 Payment Required` / `EXECUTION_GATE_BLOCKED`, **halt automated execution** and escalate to a qualified human specialist with retrieved `official_url` links.

## Tool Workflow

### 1. Topic Discovery Only — `get_wiki_topic`

Orient yourself on a compliance topic before querying deterministic rules or primary articles:

- **Required:** `slug_or_query` (`1..500` chars, e.g., `"hoa-don-dien-tu-may-tinh-tien"`)
- **Optional:** `include_stale` (boolean, default `false`)
- **Returns:** `{ page_id, slug, category, title, summary_md, as_of_date, verification_status, staleness_reason, source_version_ids }`
- **Guardrails:**
  - `verification_status` is `"verified" | "auto_generated" | "stale"`.
  - If `verification_status === "stale"`, surface `staleness_reason` and verify primary provisions with `get_article` / `check_effectiveness`.

### 2. Deterministic Enterprise Obligations — `check_obligations` (Paid Tier)

Query human-approved Compliance Rules for statutory filing deadlines, thresholds, and obligations:

- **Required parameters:**
  - `entity_profile`:
    - `entity_type` (required): `"sme" | "hkd" | "llc" | "jsc" | "fdi" | "individual" | "other"`
    - `industry_code` (optional string)
    - `annual_revenue_vnd` (optional number `>= 0`)
    - `employee_count` (optional integer `>= 0`)
    - `region_code` (optional string)
    - `tax_method` (optional): `"deduction" | "direct" | "presumptive"`
  - `period_ym` (required string, regex `^[0-9]{4}-(0[1-9]|1[0-2])$`, e.g., `"2026-07"`).
- **Returns:** `{ period_ym, obligations[], warnings[] }` where each obligation carries `rule_id`, `rule_code`, `domain`, `title`, `due_date`, `status: "human_approved"`, `source_version_ids` (Gold `uuidv7`s), and `details_jsonb`.
- **Guardrail:** Always report `rule_code`, `due_date`, `source_version_ids`, and all `warnings`. Never extrapolate missing periods or unapproved rules.

### 3. Monitor Recent & Upcoming Changes — `get_recent_changes`

Track newly published, amended, repealed, or upcoming provisions since a given date:

- **Required:** `since_date` (`YYYY-MM-DD`)
- **Optional:**
  - `domains` (up to 20 strings, e.g., `["tax", "e-invoices"]`)
  - `impact_level`: `"low" | "medium" | "high" | "critical"`
- **Returns:** `{ since_date, changes[] }` with `doc_uri`, `doc_number`, `title`, `change_type` (`"published" | "amended" | "repealed" | "upcoming_effective"`), `effective_from`, `impact_level`, `preliminary` (boolean), and `domains`.
- **Guardrail:** Items with `preliminary: true` are awaiting human review queue confirmation; flag them as preliminary and verify via `check_effectiveness` before changing operational workflows.

### 4. Subscribe to Legal Watch Webhooks — `subscribe_changes` (Paid Tier, Non-Viewer Role)

Register HTTPS webhooks for regulatory change notifications:

- **Required:**
  - `domains` (`1..20` strings)
  - `webhook_url` (`https://...` — **public HTTPS only**)
- **Optional:**
  - `doc_uris` (up to 100 Canonical document URIs `vn/{doc_type}/{year}/{normalized_number}`)
  - `entity_profile_id` (UUID)
- **Returns:** `{ subscription_id, domains, doc_uris, entity_profile_id, webhook_url_host, signing_secret_once, created_at }`

#### Mandatory Security & Webhook Verification Rules

1. **`tenant_org_id` is strictly server-bound:** NEVER include or pass `tenant_org_id` in `subscribe_changes` arguments (rejected by schema and derived exclusively server-side from the authenticated `api.dos.ai` API key / `DOS.Me` gateway claim).
2. **SSRF & HTTPS enforcement:** `webhook_url` must be public `https://` — loopback, RFC 1918 private networks, link-local, and cloud metadata IPs are blocked (`SSRF_BLOCKED`).
3. **One-time secret handling:** `signing_secret_once` (`>= 32` chars) is returned once at creation. Store it in a secret manager (`DOS_LEGAL_WEBHOOK_SECRET`) and **never** log, echo, or commit it.
4. **Verify every incoming webhook with HMAC-SHA256 (`@dos.ai/law` or `dos-law`):**
   - Reject duplicate `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, or `X-DOS-Legal-Signature` headers.
   - Validate `X-DOS-Legal-Delivery-Id` is a UUID and deduplicate deliveries on it.
   - Reject timestamps outside the ±5-minute (`300s`) replay window (`WEBHOOK_REPLAY_EXPIRED`).
   - Compute `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_request_body>"))>` over the **exact unparsed raw request body bytes** and compare in constant time (`assertValidWebhookSignature` in TypeScript `@dos.ai/law` or `assert_valid_webhook_signature` in Python `dos-law`).
   - Supported `event_type` values (`specs/webhook-events.schema.json`): `legal.document.published`, `legal.document.amended`, `legal.document.repealed`, `legal.wiki.stale`, `legal.obligation.impacted`.
