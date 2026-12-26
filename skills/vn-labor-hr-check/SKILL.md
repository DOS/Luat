---
name: vn-labor-hr-check
description: Perform Vietnamese Labor Code, social insurance (BHXH), employment HR, and regional minimum-wage compliance checks using DOS Legal Core MCP tools (`search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `check_obligations`, `subscribe_changes`) with explicit `scope`/`province` jurisdiction rules. Use for labor contracts, overtime, termination, BHXH/BHYT/BHTN, and provincial minimum-wage checks.
---

# Vietnamese Labor, BHXH & Regional Minimum-Wage HR Check (`api.dos.ai/mcp/law`)

Audit Vietnamese employment rules, social/health/unemployment insurance (BHXH/BHYT/BHTN), and regional minimum-wage compliance using `https://api.dos.ai/mcp/law` (or `dos-law-check mcp-proxy` from `@dos.ai/law@0.53.0` with `DOS_API_KEY`).

## Mandatory Jurisdiction & Safety Rules

1. **NEVER combine `province` with `scope: "central"` in `search_laws`:**
   - Passing both `province` and `scope: "central"` is invalid and **returns HTTP `400`**.
   - Use `scope: "central"` **without** `province` when searching national statutes (Labor Code, Law on Social Insurance, national minimum-wage decrees).
   - Use `scope: "provincial"` (or omit `scope` / use `scope: "all"`) **with** `province` when checking provincial/municipal People's Committee or People's Council labor, safety, or minimum-wage zone guidance.
   - `province` accepts any of the 64 canonical `VietnamProvinceCode` slugs (e.g., `ha-noi`, `ho-chi-minh`, `hai-phong`, `da-nang`, `can-tho`, `thua-thien-hue`, `binh-duong`, `dong-nai`, including historical `ha-tay`) or Vietnamese province names/aliases resolved server-side.
2. **Pin `as_of_date` (`YYYY-MM-DD`) and `period_ym` (`YYYY-MM`):** Regional minimum wages, statutory base salary / reference levels, retirement ages, and BHXH contribution rules change over time; always anchor the payroll month or employment event date.
3. **Fail closed (`knowledge` vs `execution`):**
   - Use `get_wiki_topic` and `get_recent_changes` strictly for orientation/discovery — never compute payroll thresholds, severance, overtime caps, or BHXH deadlines from Wiki prose or `preliminary: true` alerts.
   - Deterministic HR compliance checks MUST rely on `check_obligations` rules with `status: "human_approved"` and Gold `source_version_ids`. On `insufficient_evidence`, `402 Payment Required`, or `EXECUTION_GATE_BLOCKED`, stop automated execution and escalate to HR/legal counsel with `official_url` links.

## Labor & HR Compliance Workflow

### 1. Discover National Labor/BHXH Rules vs Provincial Instruments — `search_laws`

- **National Labor Code / BHXH / Minimum Wage Decrees:**
  - `query`: e.g., `"mức lương tối thiểu vùng"` or `"thời giờ làm việc làm thêm giờ"`
  - `domains`: `["labor", "social_insurance"]`
  - `scope`: `"central"` *(do NOT set `province`)*
  - `as_of_date`: `"YYYY-MM-DD"`, `min_tier`: `"silver"` or `"gold"`
- **Provincial / Municipal HR & Zone Classification Rules:**
  - `query`: e.g., `"địa bàn áp dụng mức lương tối thiểu vùng"` or `"chính sách lao động địa phương"`
  - `scope`: `"provincial"` (or `"all"`)
  - `province`: canonical slug (e.g., `"ho-chi-minh"`, `"ha-noi"`, `"binh-duong"`) or Vietnamese province name
  - `as_of_date`: `"YYYY-MM-DD"`

### 2. Inspect Clauses, Consolidated Views & Wage/Rule Diffs — `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws`

- Call `get_article(node_uri, as_of_date)` to inspect exact Labor Code or decree provisions (probation limits, overtime caps, unilateral termination notice, severance allowance, BHXH contribution bases) and verify `jurisdiction_scope`, `province_code`, and `province_name` when present.
- Call `get_law_as_of(doc_uri, as_of_date, locale)` for consolidated text as of `as_of_date`, always surfacing `consolidation_type` (`"synthesized" | "official_consolidated"`) and `official_source_disclaimer`.
- Call `compare_versions(node_uri, date_a, date_b)` to inspect exact text changes across effective dates (e.g., Social Insurance Law or minimum-wage updates).
- Call `get_related_laws(doc_uri, relation_types: ["amends", "replaces", "repeals", "partially_repeals", "guides", "implements", "exception_to", "suspends"], depth: 2)` to find implementing decrees and MOLISA/MOH circulars.

### 3. Deterministic HR & BHXH Obligations — `check_obligations` (Paid Tier)

Query human-approved compliance rules for the target payroll period (`period_ym` = `"YYYY-MM"`):

- **Required:**
  - `entity_profile`:
    - `entity_type` (required): `"sme" | "hkd" | "llc" | "jsc" | "fdi" | "individual" | "other"`
    - `employee_count` (integer `>= 0`)
    - `region_code` (optional region/province code for regional minimum wage or local rules)
    - `industry_code`, `annual_revenue_vnd`, `tax_method` (optional)
  - `period_ym` (required): `"YYYY-MM"` (e.g., `"2026-07"`)
- **Output:** `{ period_ym, obligations[], warnings[] }` with `rule_id`, `rule_code`, `domain`, `title`, `due_date`, `status: "human_approved"`, Gold `source_version_ids`, and `details_jsonb`.

### 4. Monitor Changes, Verify Citations & Optional Webhooks — `get_wiki_topic`, `get_recent_changes`, `check_effectiveness`, `verify_citation`, `subscribe_changes`

- Use `get_wiki_topic` and `get_recent_changes(since_date, domains: ["labor", "social_insurance"])` for situational awareness (flag `preliminary: true` and `verification_status: "stale"`).
- Always run `check_effectiveness(doc_uri_or_node_uri, as_of_date)` and `verify_citation(claim_text, cited_doc_number, cited_article, as_of_date)` before certifying any HR policy, employment contract template, or payroll threshold.
- Optionally register regulatory alerts via `subscribe_changes(domains: ["labor", "social_insurance"], doc_uris, webhook_url)` (never pass `tenant_org_id`, require public `https://`, store `signing_secret_once` once, and validate `X-DOS-Legal-Signature` HMAC-SHA256).

## Mandatory Output Elements

Every HR/labor compliance finding MUST report:
1. **Instrument & Provision:** `doc_number`, Điều / Khoản / Điểm, and jurisdiction (`central` vs `provincial` + `province_code`)
2. **Canonical URI & Version:** `node_uri` and immutable `version_id` (`uuidv7`) — or `rule_code` + Gold `source_version_ids` from `check_obligations`
3. **Temporal Status:** `effectiveness_status` / `effectiveness_at_date` at `as_of_date` and `valid_range`
4. **Official Source & Caveats:** `official_url`, `silver`-tier cross-check notices, and any `warnings`
