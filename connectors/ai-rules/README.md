# DOS Law AI Coding Rules (`connectors/ai-rules/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Drop-in, copy-paste **AI coding rule packs** (`Apache-2.0`) for **Cursor**, **Windsurf**, **GitHub Copilot**, and **Claude Code / OpenAI Codex CLI / Cline / Roo Code (`CLAUDE.md` / `AGENTS.md` / `.clinerules`)**. Every pack enforces:

- Official **[Luat.app API & MCP](https://luat.app/api-mcp)** endpoints (`https://api.dos.ai/mcp/law` and `https://api.dos.ai/v1/law`)
- Environment-variable authentication (`${DOS_API_KEY}` — never hardcode `dos_sk_...` keys) and zero client-side `tenant_org_id` parameters
- Mandatory point-in-time `as_of_date` (`YYYY-MM-DD`), `date_a <= date_b` diff ordering, Canonical ELI/AKN URIs (`vn/{doc_type}/{year}/{normalized_number}...`), and **VBHN primary-source verification**
- Strict alignment with all **22 MCP tools (`17 Free / 5 Paid`, `21 Read-Only / 1 Write`)** in [`../../mcp/tools.json`](../../mcp/tools.json) (including `search_hs_codes`, `get_hs_tariff`, `search_procedures`, and `get_procedure`), **20 Agent Skills** (`npx skills add DOS/Luat`), and **11 Claude Code slash commands**
- Pre-HTTP HS/FTA (`2/4/6/8`-digit codes, 21 canonical tariff regimes, `co_form`) and TTHC (`code_or_slug`, `https://dichvucong.gov.vn/` provenance, non-swapped `#545` DVCQG codes `2.002043` / `1.001193` / `1.004602`, `legal_bases[].drift_alert`) guardrails
- **4 Vietnam Enterprise Vertical guardrails:** Real Estate (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15` off-plan caps & Art. 48 non-cash), FinTech/AML (`52/2024/NĐ-CP`, `14/2022/QH15` `400M VND`, `2345/QĐ-NHNN` `10M/20M`, `27/2025/TT-NHNN` `500M VND`/`USD 1,000`, `91/2025/QH15`), Healthcare/Cosmetics/Devices/Pharmacy (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, `44/2024/QH15`, `16/2012/QH13`), and E-Commerce Platform Tax (`< 2026-07-01`: `117/2025/NĐ-CP`, `52/2013` & `85/2021`; `>= 2026-07-01`: `252/2026/NĐ-CP` Art. 24(2)/Art. 44(2)(b)/Art. 74(3), `122/2025/QH15` & `248/2026/NĐ-CP` + Art. 53 to `2027-06-30`; `19/2023/QH15`, `70/2025`/`254/2026`)
- Fail-closed citation verification (`check_effectiveness` + `verify_citation`), Knowledge-vs-Execution separation (`check_obligations` `human_approved` + Gold `source_version_ids`), and bilingual EN/VI non-legal, non-medical, and non-tax advice disclaimers

> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions. Strictly not medical advice — always consult a licensed medical, pharmacist, or regulatory professional for healthcare, cosmetic, supplement, medical device, or pharmacy compliance.
>
> **Tuyên bố miễn trừ trách nhiệm (VI):** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định. Đồng thời không phải tư vấn y tế — luôn tham vấn bác sĩ, dược sĩ hoặc chuyên gia pháp chế y tế đối với lĩnh vực y tế, mỹ phẩm, thực phẩm bảo vệ sức khỏe, trang thiết bị y tế và dược.

---

## Included Rule Packs

| Assistant / IDE | Rule File | Target Path in Your Repo | Pair with MCP Config |
|---|---|---|---|
| **Cursor** | [`cursor/dos-law.mdc`](./cursor/dos-law.mdc) | `.cursor/rules/dos-law.mdc` | [`../../mcp/configs/cursor.json`](../../mcp/configs/cursor.json) |
| **Windsurf** | [`windsurf/dos-law.md`](./windsurf/dos-law.md) | `.windsurf/rules/dos-law.md` | [`../../mcp/configs/windsurf.json`](../../mcp/configs/windsurf.json) |
| **GitHub Copilot** | [`copilot/copilot-instructions.md`](./copilot/copilot-instructions.md) | `.github/copilot-instructions.md` | [`../../mcp/configs/vscode.json`](../../mcp/configs/vscode.json) |
| **Claude Code / Codex / Cline / Roo** | [`CLAUDE.md`](./CLAUDE.md) | `CLAUDE.md`, `AGENTS.md`, `.clinerules/dos-law.md`, or `.roo/rules/dos-law.md` | [`../../mcp/configs/claude-code.json`](../../mcp/configs/claude-code.json) / [`codex-cli.toml`](../../mcp/configs/codex-cli.toml) / [`cline.json`](../../mcp/configs/cline.json) |

> **Using Claude Code?** You can also load the full **Claude Code Plugin** (`.mcp.json` + **11 bilingual slash commands**: `/dos-law:luat-search`, `/dos-law:luat-verify`, `/dos-law:luat-audit`, `/dos-law:luat-check`, `/dos-law:luat-hs`, `/dos-law:luat-thutuc`, `/dos-law:luat-contract`, `/dos-law:luat-bds`, `/dos-law:luat-fintech`, `/dos-law:luat-yte`, `/dos-law:luat-tmdt`) from [`../claude-code-plugin/README.md`](../claude-code-plugin/README.md).

---

## Copy-Paste Install Commands

Set your unified `DOS.AI` API key from [`https://app.dos.ai`](https://app.dos.ai) once in your shell:

```bash
export DOS_API_KEY="dos_sk_your_key_here"
```

### 1. Cursor (`.cursor/rules/dos-law.mdc` + MCP)

```bash
mkdir -p .cursor/rules
curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/cursor/dos-law.mdc \
  -o .cursor/rules/dos-law.mdc
npx --package @dos.ai/law dos-law-check init cursor --write .cursor/mcp.json
# If .cursor/mcp.json already exists, pass --force to merge dos-law non-destructively
```

*(If installing from a local `DOS/Luat` clone: `cp connectors/ai-rules/cursor/dos-law.mdc /path/to/your-repo/.cursor/rules/dos-law.mdc`.)*

### 2. Windsurf (`.windsurf/rules/dos-law.md` + MCP)

```bash
mkdir -p .windsurf/rules
curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/windsurf/dos-law.md \
  -o .windsurf/rules/dos-law.md
npx --package @dos.ai/law dos-law-check init windsurf --write ~/.codeium/windsurf/mcp_config.json
# If mcp_config.json already exists, pass --force to merge dos-law non-destructively
```

*(Defaults to `trigger: model_decision`; change frontmatter to `trigger: always_on` if your entire workspace handles Vietnamese law.)*

### 3. GitHub Copilot (`.github/copilot-instructions.md` + VS Code MCP)

```bash
mkdir -p .github
curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/copilot/copilot-instructions.md \
  -o .github/copilot-instructions.md
npx --package @dos.ai/law dos-law-check init vscode --write .vscode/mcp.json
# If .vscode/mcp.json already exists, pass --force to merge dos-law non-destructively
```

*(If `.github/copilot-instructions.md` already exists in your repository, append the snippet rather than overwriting existing instructions.)*

### 4. Claude Code / Codex CLI / Cline / Roo Code (`CLAUDE.md` / `AGENTS.md` / `.clinerules`)

```bash
# Append to CLAUDE.md (or AGENTS.md) once (idempotent guard avoids duplicating rules)
touch CLAUDE.md
grep -q "https://api.dos.ai/mcp/law" CLAUDE.md || \
  curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/CLAUDE.md >> CLAUDE.md

# Or install as a project rule for Cline / Roo Code:
mkdir -p .clinerules
curl -fsSL https://raw.githubusercontent.com/DOS/Luat/main/connectors/ai-rules/CLAUDE.md \
  -o .clinerules/dos-law.md

# Register Streamable HTTP MCP for Claude Code, Codex CLI, or Cline / Roo Code
npx --package @dos.ai/law dos-law-check init claude-code --write .mcp.json
# (Pass --force to merge dos-law into an existing .mcp.json)
# For Cline (cline_mcp_settings.json) or Roo Code (.roo/mcp.json):
npx --package @dos.ai/law dos-law-check init cline --write .roo/mcp.json
# Or for Codex CLI (note: --force overwrites TOML rather than merging; back up existing config.toml first):
npx --package @dos.ai/law dos-law-check init codex-cli --write ~/.codex/config.toml
```

---

## Security Reminder

- Never commit a literal `dos_sk_...` API key or `whsec_...` webhook secret in `.cursor/mcp.json`, `mcp_config.json`, `.vscode/mcp.json`, `.mcp.json`, or rule files — always reference `${DOS_API_KEY}`, `${env:DOS_API_KEY}`, or `${input:dos_api_key}`.
- Pair these rules with **20 Agent Skills** in [`../../skills/`](../../skills/README.md) (`npx skills add DOS/Luat`) and the [`pre-commit` citation audit hook](../../docs/pre-commit.md) for defense-in-depth.
