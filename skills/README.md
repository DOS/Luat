# DOS Legal Agent Skills (`DOS/Luat`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Reusable, open-source (`Apache-2.0`) **Agent Skills** (`SKILL.md`) designed around **DOS Legal Core** (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`, and [`@dos.ai/law@0.43.0`](../sdks/typescript/README.md)) for accurate Vietnamese legal research, Vietnamese Administrative Procedures (*Thủ tục hành chính — TTHC*) lookup, Vietnam HS Code & FTA Tariff lookup, Supreme Court Precedents (*Án lệ TANDTC*) research, Official Legal Templates & Forms (*Biểu mẫu pháp lý*) verification, anti-hallucination citation checks, contract review, tax deadline verification, labor/HR checks, e-invoice vendor risk audits, regulatory impact assessments, and enterprise compliance monitoring.

## Included Skills

| Skill | Directory | MCP Tools Used | Primary Workflow |
|---|---|---|---|
| **`vn-law-research`** | [`vn-law-research/SKILL.md`](./vn-law-research/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws` | Bitemporal Vietnamese legal search (central & 64 provinces, 5 advanced filters), point-in-time consolidation, clause diffs, and relation graphs |
| **`vn-citation-verify`** | [`vn-citation-verify/SKILL.md`](./vn-citation-verify/SKILL.md) | `verify_citation`, `check_effectiveness` | Strict anti-hallucination citation verification requiring Canonical URIs, immutable `version_id`s, and `as_of_date` effectiveness checks |
| **`vn-compliance-check`** | [`vn-compliance-check/SKILL.md`](./vn-compliance-check/SKILL.md) | `check_obligations`, `get_wiki_topic`, `get_recent_changes`, `subscribe_changes` | Fail-closed enterprise compliance obligations (`human_approved` rules), Legal Wiki discovery, change feeds, and HMAC-SHA256 webhooks |
| **`vn-contract-review`** | [`vn-contract-review/SKILL.md`](./vn-contract-review/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `verify_citation` | Contract clause review and statutory citation verification with strict fail-closed `insufficient_evidence` guardrails and dual `as_of_date` checks |
| **`vn-tax-deadline-check`** | [`vn-tax-deadline-check/SKILL.md`](./vn-tax-deadline-check/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `compare_versions`, `get_related_laws`, `check_effectiveness`, `verify_citation`, `get_wiki_topic`, `get_recent_changes`, `check_obligations`, `subscribe_changes` | Point-in-time VAT, e-invoice, and tax research (`as_of_date`, consolidated views, clause diffs, guiding circulars) paired with `human_approved` filing deadlines (`check_obligations`) |
| **`vn-labor-hr-check`** | [`vn-labor-hr-check/SKILL.md`](./vn-labor-hr-check/SKILL.md) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic`, `verify_citation`, `check_obligations`, `subscribe_changes` | Labor Code, BHXH/BHYT/BHTN social insurance, and regional minimum-wage checks enforcing valid `scope`/`province` combinations (never `province` with `scope: "central"`) |
| **`vn-invoice-vendor-risk-check`** | [`vn-invoice-vendor-risk-check/SKILL.md`](./vn-invoice-vendor-risk-check/SKILL.md) | `check_business_risk`, `check_invoice_vendor_risk`, `verify_citation`, `check_effectiveness` | Point-in-time Vietnamese e-invoice & vendor MST legal risk audit (Decree 125/2020/NĐ-CP, Law 48/2024/QH15 5M VND cashless threshold from `2025-07-01`, `EXECUTION_GATE_BLOCKED` fail-closed guards, 1-click official deep links) |
| **`vn-regulatory-impact`** | [`vn-regulatory-impact/SKILL.md`](./vn-regulatory-impact/SKILL.md) | `assess_regulatory_impact`, `compare_versions`, `get_law_as_of`, `check_obligations`, `verify_citation`, `check_effectiveness` | Deterministic before-vs-after regulatory impact assessment with `#11148` fail-closed `impact_basis` checks, strict `operative_amending_acts` vs `VBHN` (`consolidated_source_doc_*`) separation, immutable `version_id` citations, and `human_review_required: true` |
| **`vn-precedent-research`** | [`vn-precedent-research/SKILL.md`](./vn-precedent-research/SKILL.md) | `search_precedents`, `get_precedent`, `get_article`, `check_effectiveness`, `verify_citation` | Official Vietnamese Supreme People's Court Precedents (*Án lệ TANDTC*) research enforcing `status` (`active`/`superseded`/`revoked`), official `https://anle.toaan.gov.vn/` `source_url`, and statutory `legal_bases` verification via `verify_citation` + `version_id` |
| **`vn-legal-templates`** | [`vn-legal-templates/SKILL.md`](./vn-legal-templates/SKILL.md) | `search_templates`, `get_template`, `check_effectiveness`, `verify_citation` | Official Vietnamese Legal Templates & Forms (*Biểu mẫu pháp lý*) discovery and verification enforcing point-in-time `effectiveness_status` + `as_of_date`, strict `https://*.gov.vn` / `vbpl.vn` / `quochoi.vn` URL checks, and statutory `legal_bases` verification via `verify_citation` + `version_id` |
| **`vn-hs-tariff`** | [`vn-hs-tariff/SKILL.md`](./vn-hs-tariff/SKILL.md) | `search_hs_codes`, `get_hs_tariff`, `check_effectiveness`, `verify_citation` | Vietnam HS nomenclature (2/4/6/8-digit) & 21-regime FTA tariff lookup (MFN/VAT/SCT + 16 FTAs: ATIGA, EVFTA, CPTPP, RCEP, UKVFTA, ACFTA, AKFTA, etc.), C/O form reminders, `POST /hs-codes/calculate` landed-cost estimates, strict `as_of` date & Decree provenance verification |
| **`vn-admin-procedures`** | [`vn-admin-procedures/SKILL.md`](./vn-admin-procedures/SKILL.md) | `search_procedures`, `get_procedure`, `check_effectiveness`, `verify_citation` | Vietnam Administrative Procedures (*Thủ tục hành chính — TTHC*, 7,145 DVCQG procedures) lookup with dossier checklists, fees, timelines, `https://dichvucong.gov.vn/` provenance, and deterministic point-in-time legal-basis drift alerts |

---

## Quick Install (`npx skills`)

Install all 12 skills directly from `DOS/Luat`:

```bash
# List available skills in DOS/Luat
npx skills add DOS/Luat --list

# Install all skills interactively or specify individual skills
npx skills add DOS/Luat
npx skills add DOS/Luat --skill vn-law-research --skill vn-citation-verify --skill vn-compliance-check --skill vn-contract-review --skill vn-tax-deadline-check --skill vn-labor-hr-check --skill vn-invoice-vendor-risk-check --skill vn-regulatory-impact --skill vn-precedent-research --skill vn-legal-templates --skill vn-hs-tariff --skill vn-admin-procedures
```

---

## Prerequisite: Connect the DOS Legal MCP Server

These skills instruct your agent to call the **22 tools** exposed by `https://api.dos.ai/mcp/law` (see [`../mcp/README.md`](../mcp/README.md) and [`https://luat.app/api-mcp`](https://luat.app/api-mcp)):

- **Unified MCP endpoint:** `https://api.dos.ai/mcp/law` (`Authorization: Bearer ${DOS_API_KEY}`, get a key at [`https://app.dos.ai`](https://app.dos.ai))
- **Official MCP Registry name:** `ai.dos/law` (manifest in [`../server.json`](../server.json))
- **Stdio bridge (for stdio-only clients):** `npx -y --package @dos.ai/law dos-law-check mcp-proxy` with `DOS_API_KEY` set

---

## Install Manually by AI Coding Client

Copy the desired skill folders (`vn-law-research/`, `vn-citation-verify/`, `vn-compliance-check/`, `vn-contract-review/`, `vn-tax-deadline-check/`, `vn-labor-hr-check/`, `vn-invoice-vendor-risk-check/`, `vn-regulatory-impact/`, `vn-precedent-research/`, `vn-legal-templates/`, `vn-hs-tariff/`, `vn-admin-procedures/`) into your client's skills directory, and pair with the matching MCP config template from [`../mcp/configs/`](../mcp/configs/):

### Claude Code
- **Project scope:** `.claude/skills/<skill-name>/SKILL.md`
- **User scope:** `~/.claude/skills/<skill-name>/SKILL.md`
- **MCP setup:** `claude mcp add --transport http dos-law https://api.dos.ai/mcp/law` or copy [`../mcp/configs/claude-code.json`](../mcp/configs/claude-code.json) to `.mcp.json`.

### Cursor
- **Project scope:** `.cursor/skills/<skill-name>/SKILL.md`
- **User scope:** `~/.cursor/skills/<skill-name>/SKILL.md`
- **MCP setup:** copy [`../mcp/configs/cursor.json`](../mcp/configs/cursor.json) to `.cursor/mcp.json` or `~/.cursor/mcp.json`.

### Antigravity
- **Workspace scope:** `.agents/skills/<skill-name>/SKILL.md`
- **Install via CLI:** `npx skills add DOS/Luat`
- **MCP setup:** merge [`../mcp/configs/antigravity.json`](../mcp/configs/antigravity.json) into `mcp_config.json` (or run `npx --package @dos.ai/law dos-law-check init antigravity`).

### OpenAI Codex CLI
- **Workspace / User scope:** `.agents/skills/<skill-name>/SKILL.md` or `~/.codex/skills/<skill-name>/SKILL.md`
- **MCP setup:** copy [`../mcp/configs/codex-cli.toml`](../mcp/configs/codex-cli.toml) to `~/.codex/config.toml` with `DOS_API_KEY` exported in your shell.

### OpenClaw / DOSClaw
- **Workspace / User scope:** `skills/<skill-name>/SKILL.md` or `~/.openclaw/skills/<skill-name>/SKILL.md`
- **MCP setup:** merge [`../mcp/configs/dosclaw.json`](../mcp/configs/dosclaw.json) into `openclaw.json` (or run `npx --package @dos.ai/law dos-law-check init dosclaw`).

---

## License

All Agent Skills in `skills/` are released under the [Apache License, Version 2.0](../LICENSE).
