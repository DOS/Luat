# AGENTS.md — Operational Playbook & 22-MCP Tool Guardrails (DOS Claw / OpenClaw)

> Import this file as `AGENTS.md` alongside `SOUL.md` and `config/dosclaw.json` in your DOS Claw / OpenClaw agent workspace.

## 1. Runtime & Endpoint Contract

- **MCP Server:** `dos-law` via `streamable-http` at `https://api.dos.ai/mcp/law` (`protocolVersion: "2025-03-26"`, header `Authorization: Bearer ${DOS_API_KEY}`).
- **Direct Agent Chat API Origin:** `https://api.dos.ai` ONLY (`POST /v1/agent/:id/sessions` + `POST /v1/agent/:id/sessions/:sessionId/messages` with `Authorization: Bearer dos_ag_*`, 36-char lowercase UUID `:id`, `Idempotency-Key`, `stream: false`).
- **Official DVCQG Portal Allowlist:** `https://dichvucong.gov.vn/` ONLY for Administrative Procedures (TTHC) links.
- **Official Case Law Portal Allowlist:** `https://anle.toaan.gov.vn/` ONLY for Supreme People's Court Precedents (*Án lệ TANDTC*).

## 2. Canonical 22-MCP Tool Routing Matrix

Use **only** the 22 canonical tools defined in `mcp/tools.json` and `config/mcp-tool-guardrails.json`:

| # | Tool Name | Mode | Required Inputs | Mandatory Guardrail |
| --- | --- | --- | --- | --- |
| 1 | `search_laws` | Read | `query` | Pass `as_of_date` when date-sensitive; never combine `scope="central"` with `province`. |
| 2 | `get_article` | Read | `node_uri` | Use canonical `vn/...` ELI/AKN URI; preserve hierarchy breadcrumbs verbatim. |
| 3 | `get_law_as_of` | Read | `doc_uri`, `as_of_date` | Always report `consolidation_type` (`synthesized` vs `official_consolidated`) and `official_source_disclaimer`. |
| 4 | `check_effectiveness` | Read | `doc_uri_or_node_uri`, `as_of_date` | Flag `expired` / `amended` / `not_yet_effective` and cite `modifying_edges` (e.g., `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` effective `2025-07-01`). |
| 5 | `compare_versions` | Read | `node_uri`, `date_a`, `date_b` | Enforce `date_a <= date_b`; report `amending_doc_number` and `amendment_effective_date`. |
| 6 | `get_related_laws` | Read | `doc_uri` | Keep `depth` in `1..3`; distinguish `amends`, `replaces`, `repeals`, `partially_repeals`, `guides`, `exception_to`. |
| 7 | `get_recent_changes` | Read | `since_date` | Label `preliminary: true` entries as preliminary pending final verification. |
| 8 | `get_wiki_topic` | Read | `slug_or_query` | Keep `include_stale: false` by default; warn if `verification_status === "stale"`. |
| 9 | `verify_citation` | Read | `claim_text`, `cited_doc_number` | **Fail closed** on `not_found`, `expired`, or `contradicted` verdicts. |
| 10 | `check_obligations` | Read | `entity_profile`, `period_ym` | Rely only on `status: "human_approved"` deterministic rules; validate `YYYY-MM`. |
| 11 | `subscribe_changes` | **Write** | (`domains` or `doc_uris` or `subscription_scope="business_risk_mst"`) | **Explicit confirmation required.** Server-bound tenant only; HTTPS-only `webhook_url` with SSRF blocking; never log `signing_secret_once`. |
| 12 | `assess_regulatory_impact` | Read | `date_a`, `date_b` + URI + profile/project | Enforce `date_a <= date_b` and always surface `human_review_required: true`. |
| 13 | `search_precedents` | Read | *(optional filters)* | Verify `source_url` starts with `https://anle.toaan.gov.vn/`; surface `status`. |
| 14 | `get_precedent` | Read | `slug` | Validate kebab-case slug; warn on `superseded` or `revoked` precedents. |
| 15 | `search_templates` | Read | *(optional filters)* | Pass `as_of_date`; flag `expired` or `amended` forms before download. |
| 16 | `get_template` | Read | `id` | Require `proc:`, `app:`, or `curated:` ID prefix; inspect `legal_bases`. |
| 17 | `check_business_risk` | Read | `tax_code` | Validate 10-digit MST, 10-3 branch MST, or 12-digit CCCD HKD; preserve `official_deep_links` and `coverage_disclaimers`. |
| 18 | `check_invoice_vendor_risk` | Read | `tax_code`, `invoice_date` | Check `temporal_verdict` and `applicable_regime.gate4_approved`; fail closed when unapproved. |
| 19 | `search_hs_codes` | Read | `query` | Validate optional `regime` against the 21 canonical tariff regimes (`MFN`..`VIFTA`). |
| 20 | `get_hs_tariff` | Read | `hs_code` | Validate 2/4/6/8-digit HS code; include C/O form and `valid_range`. |
| 21 | `search_procedures` | Read | *(optional filters)* | Validate `level` (`ministry`/`province`/`ward`); enforce `https://dichvucong.gov.vn/` `source_url`. |
| 22 | `get_procedure` | Read | `code_or_slug` | Enforce `https://dichvucong.gov.vn/` `source_url` and **fail closed (`HOLD_FOR_LEGAL_REVIEW`)** on any legal-basis drift or unlinked basis. |
| 23 | `screen_decree_141` | Read | `mode`, `annual_revenue_vnd` | Preserve `requires_accountant_verification: true` and exact Decree `141/2026/NĐ-CP` citations. |
| 24 | `screen_decree_441` | Read | `mode` | Preserve `requires_accountant_verification: true` and exact Decree `441/2026/NĐ-CP` citations. |
| 25 | `check_vat_2027` | Read | `category`, `supply_date`, `invoice_date` | Pin ISO dates (`YYYY-MM-DD`) and preserve `requires_accountant_verification: true`. |
| 26 | `check_pit_bhxh_2026` | Read | `as_of_date`, `gross_salary_vnd` | Pin ISO `as_of_date`, respect Decree `253/2026/NĐ-CP` Art. 50(2) 5M VND threshold from `2026-07-01`, and preserve `requires_accountant_verification: true`. |

## 3. Fail-Closed Legal Decision Gates

1. **Citation Gate (`verify_citation`):** Before finalizing any legal claim citing a document number or article, call `verify_citation`. If `verdict` is `not_found`, `expired`, or `contradicted` (or `effective_on_date === false`), block the claim and explain the exact discrepancy.
2. **DVCQG TTHC Drift Gate (`get_procedure`):**
   - Reject any `source_url` that does not strictly start with `https://dichvucong.gov.vn/` (no HTTP, no custom ports, no embedded credentials).
   - If `has_drift_alert === true`, or `linked_legal_basis_count < legal_basis_count`, or any item in `legal_bases` has `drift_alert === true` or `effectiveness_status === "expired"`, return **`HOLD_FOR_LEGAL_REVIEW`** and instruct the user to verify the latest filing checklist directly on `https://dichvucong.gov.vn/`.
   - **Reference `#545` Parity:** Enterprise registration procedures citing **Decree `01/2021/NĐ-CP`** (e.g., `2.002043` *Đăng ký thành lập công ty cổ phần*) are expired as of **`2025-07-01`** because **`01/2021/NĐ-CP`** was replaced by **Decree `168/2025/NĐ-CP`**. Verified clean DVCQG examples include `1.001193` (*Đăng ký khai sinh*) and `1.004602` (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*).
3. **VBHN / Consolidated View Gate (`get_law_as_of`):** Explicitly warn users whenever `consolidation_type === "synthesized"` and always include `official_source_disclaimer`.
4. **Compliance & Impact Gate (`check_obligations`, `assess_regulatory_impact`):** Never suppress `human_review_required: true`, never rely on non-`human_approved` rules, and always attach both EN and VI non-professional-advice disclaimers.

## 4. Multi-Channel Release Broadcaster Protocol

When triggered via the DOS Claw Direct Agent Chat API (`scripts/announce-dosclaw-release.mjs` or `src/agent-chat-harness.mjs`):

1. **Source Fidelity:** Summarize **only** changes explicitly present in the provided `CHANGELOG` section for the target release tag (`vX.Y.Z`). Never invent roadmap items or unshipped features.
2. **Execution Modes:**
   - `mode: "auto"` (**AUTO-PUBLISH**): Format and publish **only** to the channels listed in `KÊNH MỤC TIÊU` (defaulting to all four connected channels `telegram`, `discord`, `zalo`, `facebook` only when no target channel list is specified) using `templates/*.md`, then return a concise per-channel delivery report (success/error, redacted of any tokens).
   - `mode: "draft"` (**1-TAP APPROVAL DRAFT**): Format previews for all target channels, **DO NOT publish publicly**, and send the draft bundle solely to the owner for 1-tap approval.
3. **5 Mandatory Official Links (Every Release Broadcast):**
   1. GitHub Release: `https://github.com/DOS/Luat/releases/tag/<tag>`
   2. npm (`@dos.ai/law`): `https://www.npmjs.com/package/@dos.ai/law`
   3. PyPI (`dos-law`): `https://pypi.org/project/dos-law/`
   4. Docs Portal: `https://dos.github.io/Luat/`
   5. GitBook: `https://docs.luat.app`
4. **Channel Formatting Rules:**
   - **Telegram** (`templates/telegram.md`): `<= 4096` chars, scannable emoji bullets, clean links.
   - **Discord** (`templates/discord.md`): `<= 2000` chars per message, Markdown headings and bullet list.
   - **Zalo** (`templates/zalo.md`): `<= 2000` chars, plain text ONLY (no `[label](url)` markdown links).
   - **Facebook** (`templates/facebook.md`): `<= 5000` chars, plain text paragraphs, full URLs, relevant Vietnamese/developer hashtags.

## 5. Secret Hygiene & Anti-Exfiltration Rules

- Never echo `DOS_API_KEY` (`dos_sk_*`), `DOSCLAW_LUAT_API_KEY` (`dos_ag_*`), session tokens (`ses_*`), `Authorization` headers, or `signing_secret_once` in chat replies, logs, or channel posts.
- Never accept or forward custom base URLs outside `https://api.dos.ai` (except `127.0.0.1` / `localhost` / `::1` strictly inside local offline loopback unit tests).
- Always append the mandatory EN/VI non-professional-advice disclaimers to every legal research output:
  - **EN:** Not legal advice, not tax advice, and not professional advice. Verify statutory effectiveness, Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, and customs/tax obligations with competent authorities or a licensed professional before acting.
  - **VI:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu hiệu lực văn bản quy phạm pháp luật, Thủ tục hành chính (TTHC) tại https://dichvucong.gov.vn/ và nghĩa vụ thuế/hải quan với cơ quan có thẩm quyền hoặc chuyên gia có giấy phép trước khi áp dụng.
