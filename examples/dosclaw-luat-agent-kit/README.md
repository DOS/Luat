# DOS Claw / OpenClaw Legal Assistant & Multi-Channel Release Broadcaster Blueprint (`examples/dosclaw-luat-agent-kit`)

> **Languages:** **English** | [Tiếng Việt](./README.vi.md)

A **zero-dependency** Node.js 20+ ESM blueprint kit for deploying your own **Vietnamese Legal Assistant & Multi-Channel Release Broadcaster** on **DOS Claw / OpenClaw**, strictly aligned with the DOS Legal Core MCP Server (`https://api.dos.ai/mcp/law`, protocol `2025-03-26`, 22 tools) and the DOS Claw Direct Agent Chat API (`https://api.dos.ai/v1/agent/:id/sessions` + `messages`).

## What Is Included

| File | Purpose |
| --- | --- |
| [`SOUL.md`](./SOUL.md) | Ready-to-import agent persona, epistemic discipline, `#545` temporal rigor (`01/2021/NĐ-CP` → `168/2025/NĐ-CP` effective `2025-07-01`), DVCQG provenance, and mandatory EN/VI disclaimers. |
| [`AGENTS.md`](./AGENTS.md) | Operational playbook with the full **22-MCP tool routing matrix**, fail-closed legal decision gates, `auto` vs `draft` (1-tap approval) release broadcaster rules, and secret hygiene. |
| [`config/dosclaw.json`](./config/dosclaw.json) | Ready-to-import DOS Claw / OpenClaw MCP client config targeting `https://api.dos.ai/mcp/law` (`streamable-http`, `protocolVersion: "2025-03-26"`, `Authorization: Bearer ${DOS_API_KEY}`). |
| [`config/mcp-tool-guardrails.json`](./config/mcp-tool-guardrails.json) | Machine-readable policy matrix for all **22** canonical tools in `mcp/tools.json` (read-only vs mutating `subscribe_changes`, required inputs, URL allowlists, `#545` parity). |
| [`templates/`](./templates/telegram.md) | Channel-native formatting templates for **Telegram** (`<= 4096`), **Discord** (`<= 2000`), **Zalo** (`<= 2000`, plain text only), and **Facebook** (`<= 5000`, plain text + hashtags). |
| [`src/security.mjs`](./src/security.mjs) | Strict origin pinning (`https://api.dos.ai`, `https://dichvucong.gov.vn/`, `https://anle.toaan.gov.vn/`), UUID / `dos_ag_*` / `ses_*` / `Idempotency-Key` validators, SSRF webhook blocking, and secret redaction. |
| [`src/mcp-guardrails.mjs`](./src/mcp-guardrails.mjs) | Pre-call validator for all 22 MCP tools + fail-closed decision gates (`evaluateProcedureDriftGate`, `evaluateCitationGate`, `evaluateConsolidatedViewGate`, `evaluateRegulatoryImpactGate`). |
| [`src/channels.mjs`](./src/channels.mjs) | Offline formatters for release broadcasts (enforcing all 5 official links) and grounded legal briefs (enforcing strict DVCQG provenance and EN/VI disclaimers). |
| [`src/agent-chat-harness.mjs`](./src/agent-chat-harness.mjs) | Direct Agent Chat API client (`POST /v1/agent/:id/sessions` + `/messages`, `stream: false`, `Idempotency-Key`), ephemeral `127.0.0.1` loopback mock server, and blueprint kit validator. |
| [`src/cli.mjs`](./src/cli.mjs) | Zero-dependency CLI (`validate`, `harness`, `render-broadcast`, `send`). |

## Quick Start (100% Offline, Zero `npm install`)

```bash
cd examples/dosclaw-luat-agent-kit

# 1. Validate SOUL.md, AGENTS.md, config/dosclaw.json, 22-MCP guardrails, and templates
node src/cli.mjs validate

# 2. Run the offline ephemeral loopback Direct Agent Chat API harness (auto + draft + replay + legal Q&A)
node src/cli.mjs harness

# 3. Preview multi-channel release announcements (Telegram, Discord, Zalo, Facebook)
node src/cli.mjs render-broadcast --tag v0.44.0 --mode draft

# 4. Inspect a fully redacted dry-run Direct Agent Chat API request payload (zero HTTP calls)
node src/cli.mjs send --tag v0.44.0 --mode draft --dry-run

# 5. Run the unit & loopback test suite
node --test test/*.test.mjs
```

## Importing into DOS Claw / OpenClaw

1. **Persona & Playbook:** Copy [`SOUL.md`](./SOUL.md) and [`AGENTS.md`](./AGENTS.md) into your DOS Claw / OpenClaw agent workspace.
2. **MCP Server Wiring:** Import [`config/dosclaw.json`](./config/dosclaw.json) and set `DOS_API_KEY` (`dos_sk_*`) in your runtime secrets store (never hardcode keys in git).
3. **Channel Templates:** Attach [`templates/telegram.md`](./templates/telegram.md), [`templates/discord.md`](./templates/discord.md), [`templates/zalo.md`](./templates/zalo.md), and [`templates/facebook.md`](./templates/facebook.md) to your connected DOS Claw channels.
4. **Release Automation:** Configure `DOSCLAW_LUAT_AGENT_ID` (strict 36-char lowercase UUID) and `DOSCLAW_LUAT_API_KEY` (per-agent `dos_ag_*` Bearer key) to invoke the Direct Agent Chat API (`https://api.dos.ai/v1/agent/:id/sessions` + `/messages` with `Idempotency-Key` and `stream: false`) directly or via the repository's `scripts/announce-dosclaw-release.mjs`.

## Security, Provenance & `#545` Reference Parity

- **Strict URL Allowlists:** Direct Agent Chat API and MCP calls are strictly pinned to `https://api.dos.ai` (`https://api.dos.ai/mcp/law` for MCP); Administrative Procedure (TTHC) links are strictly allowlisted to `https://dichvucong.gov.vn/`; Supreme People's Court precedents are pinned to `https://anle.toaan.gov.vn/`. HTTP downgrades, custom ports, embedded credentials, and redirects are rejected fail-closed.
- **Zero Secret Leakage:** `dos_ag_*`, `dos_sk_*`, `ses_*`, `Bearer` headers, `Authorization` fields, and sensitive query parameters are automatically redacted in stdout, stderr, dry-run previews, and HTTP error snippets.
- **`#545` Temporal & DVCQG Parity:**
  - **Decree `01/2021/NĐ-CP`** (`vn/nd/2021/01-nd-cp`) expired on **`2025-07-01`** and was replaced by **Decree `168/2025/NĐ-CP`** (`vn/nd/2025/168-nd-cp`).
  - Official DVCQG procedures verified in offline fixtures include `1.001193` (*Đăng ký khai sinh*), `1.004602` (*Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế*), and `2.002043` (*Đăng ký thành lập công ty cổ phần* — triggers `HOLD_FOR_LEGAL_REVIEW` when its linked legal basis still references expired `01/2021/NĐ-CP`).
- **22-MCP Tool Guardrails:** Blocks unknown tools, rejects server-bound tenant overrides, validates all 21 HS tariff regimes (`MFN`..`VIFTA`) and 3 procedure levels (`ministry`, `province`, `ward`), enforces HTTPS-only SSRF-safe `webhook_url`, and requires explicit owner confirmation before mutating `subscribe_changes`.

## Mandatory Disclaimers

- **English:** Not legal advice, not tax advice, and not professional advice. Verify statutory effectiveness, Administrative Procedures (TTHC) on https://dichvucong.gov.vn/, and customs/tax obligations with competent authorities or a licensed professional before acting.
- **Tiếng Việt:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu hiệu lực văn bản quy phạm pháp luật, Thủ tục hành chính (TTHC) tại https://dichvucong.gov.vn/ và nghĩa vụ thuế/hải quan với cơ quan có thẩm quyền hoặc chuyên gia có giấy phép trước khi áp dụng.
