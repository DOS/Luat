# JetBrains IDEs MCP & External Citation Auditor Starter (`examples/jetbrains-mcp-kit/`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency starter kit (`Node.js >= 20`, v`0.56.0`) for **JetBrains IDEs (IntelliJ IDEA, WebStorm, PyCharm, GoLand, Rider, PhpStorm, CLion, RustRover)** that bundles:

1. **JetBrains AI Assistant / Junie MCP JSON config** ([`jetbrains/mcp.json`](./jetbrains/mcp.json)) pinned to `https://api.dos.ai/mcp/law` (`MCP-Protocol-Version: 2025-03-26`) exposing all **22 canonical Vietnamese legal MCP tools**.
2. **JetBrains External Tools XML** ([`jetbrains/external-tools/DOS_Law_Tools.xml`](./jetbrains/external-tools/DOS_Law_Tools.xml)) + **Node.js Citation/HS/TTHC File Auditor CLI** ([`src/audit-file.mjs`](./src/audit-file.mjs)) with clickable `$FILE_PATH$:$LINE$:$COLUMN$` Run console links.
3. **JetBrains Live Templates XML** ([`jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml`](./jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml)) for fast autocomplete of Canonical ELI/AKN URIs (`vn/...`), `https://luat.app/` links, DVCQG TTHC codes, HS tariff codes, and bilingual disclaimers.

Built strictly with Node.js built-ins (`fetch`, `node:fs`, `node:path`, `node:http`, `node:test`) — **zero third-party runtime dependencies**.

---

## 1. JetBrains AI Assistant / Junie MCP Setup (22 Canonical Tools)

Paste or merge [`jetbrains/mcp.json`](./jetbrains/mcp.json) under **Settings → Tools → AI Assistant → Model Context Protocol (MCP)** (or `~/.jetbrains/mcp/mcp.json`), and set `DOS_API_KEY` in your shell/IDE environment (never hardcode `dos_sk_...` into committed files):

```json
{
  "mcpServers": {
    "dos-law": {
      "url": "https://api.dos.ai/mcp/law",
      "headers": {
        "Authorization": "Bearer ${DOS_API_KEY}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

### All 22 Canonical MCP Tools (`https://api.dos.ai/mcp/law`)

| Category | MCP Tools |
| --- | --- |
| Core Statutory & Bitemporal Search (8) | `search_laws`, `get_article`, `get_law_as_of`, `check_effectiveness`, `compare_versions`, `get_related_laws`, `get_recent_changes`, `get_wiki_topic` |
| Verification, Obligations & Impact (4) | `verify_citation`, `check_obligations`, `subscribe_changes`, `assess_regulatory_impact` |
| Supreme Court Precedents & Templates (4) | `search_precedents`, `get_precedent`, `search_templates`, `get_template` |
| Business & E-Invoice Vendor Risk (2) | `check_business_risk`, `check_invoice_vendor_risk` |
| Vietnam HS Codes & FTA Tariffs (2) | `search_hs_codes`, `get_hs_tariff` |
| DVCQG Administrative Procedures / TTHC (2) | `search_procedures`, `get_procedure` |
| 2026–2027 Deterministic Tax & VAT Screeners (3) | `screen_decree_141`, `screen_decree_441`, `check_vat_2027`, `check_pit_bhxh_2026` |

---

## 2. JetBrains External Tools & Citation/HS/TTHC Auditor CLI

### Import External Tools XML

1. Configure one JetBrains **Path Variable** so the External Tools work in **any** project (not just inside `DOS/Luat`):
   - Open **Settings → Appearance & Behavior → Path Variables** → **+ Add**
   - Name: `DOS_LAW_KIT_DIR`
   - Value: absolute path to your local `examples/jetbrains-mcp-kit` directory (e.g. `/Users/you/Projects/Luat/examples/jetbrains-mcp-kit`).
2. Copy [`jetbrains/external-tools/DOS_Law_Tools.xml`](./jetbrains/external-tools/DOS_Law_Tools.xml) into your JetBrains IDE configuration directory and restart (or reload External Tools under **Settings → Tools → External Tools**):

- **macOS:** `~/Library/Application Support/JetBrains/<IDE><Version>/tools/DOS_Law_Tools.xml`
- **Linux:** `~/.config/JetBrains/<IDE><Version>/tools/DOS_Law_Tools.xml`
- **Windows:** `%APPDATA%\JetBrains\<IDE><Version>\tools\DOS_Law_Tools.xml`

Right-click any open Markdown, TypeScript, Java, Kotlin, Python, Go, YAML, or plaintext file → **External Tools → DOS.AI Vietnamese Law**:

- **`DOS Law: Audit Current File (Live)`** — verifies citations against `https://api.dos.ai/v1/law` using `DOS_API_KEY` from your environment.
- **`DOS Law: Audit Current File (Offline Dry-Run)`** — zero-network syntax and `#545` superseded-decree/TTHC/HS fixture check.
- **`DOS Law: Audit Current File (Point-in-Time)`** — prompts for an `YYYY-MM-DD` date (`$Prompt$`) to audit historical effectiveness.
- **`DOS Law: Audit Current File (JSON Report)`** — outputs structured JSON for scripting or inspection.

Every console line uses `<filePath>:<line>:<column> [SEVERITY] [STATUS] ...`, matched by the bundled `$FILE_PATH$:$LINE$:$COLUMN$` output filter so clicking any finding jumps directly to the exact line and column in the editor.

### Canonical REST Endpoints Used by `src/audit-file.mjs`

| Detected Item | DOS Legal Core REST v1 Endpoint | Audit Checks |
| --- | --- | --- |
| Canonical ELI/AKN URIs (`vn/...`) & `https://luat.app/` links | `POST /v1/law/effectiveness` | Point-in-time status (`effective`, `amended`, `expired`, `not_yet_effective`), superseded decree detection (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), VBHN consolidation notice, strict URI hierarchy & `https://luat.app/` origin checks. |
| DVCQG TTHC Procedure Codes (`1.001193`, `1.004602`, `2.002043`) | `GET /v1/law/procedures/{code}` | Pre-HTTP code validation, legal-basis drift alerts (`expired`, `amended`, etc.), and strict `https://dichvucong.gov.vn/` URL allowlist verification. |
| Vietnam HS Tariff Codes (labeled text & `Mã HS` / `HS Code` tables) | `GET /v1/law/hs-codes/{code}` | Normalized 2/4/6/8-digit HS validation, prose false-positive suppression (`HS 2022`, `mã HS 8 chữ số`), MFN & best FTA tariff summaries. |

### CLI Quickstart

```bash
cd examples/jetbrains-mcp-kit

# 1. Offline dry-run on bundled Markdown & TypeScript samples (zero API key / zero network)
node src/audit-file.mjs --offline --file samples/compliance-notes.md
node src/audit-file.mjs --offline --file samples/invoice-validator.ts

# 2. Emit structured JSON or fail with exit code 2 on superseded/drift/invalid citations
node src/audit-file.mjs --offline --file samples/compliance-notes.md --json
node src/audit-file.mjs --offline --file samples/compliance-notes.md --fail-on-issues

# 3. Validate bundled JetBrains MCP JSON, External Tools XML, and Live Templates XML
node src/audit-file.mjs --check-config

# 4. Live verification against https://api.dos.ai/v1/law
export DOS_API_KEY="dos_sk_..."
node src/audit-file.mjs --workspace /path/to/your-project --file /path/to/your-project/docs/compliance.md --as-of 2026-07-01
```

---

## 3. JetBrains Live Templates for Vietnamese Legal ELI/AKN URIs

Copy [`jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml`](./jetbrains/live-templates/DOS_Law_Vietnamese_ELI.xml) into your IDE `templates/` directory (e.g. `~/Library/Application Support/JetBrains/<IDE><Version>/templates/DOS_Law_Vietnamese_ELI.xml`), then type an abbreviation and press `Tab`:

| Abbreviation | Expansion Template | Purpose |
| --- | --- | --- |
| `vnlaw` | `vn/luat/$YEAR$/$NUMBER$-$YEAR$-qh$TERM$` | National Assembly Law (Luật Quốc hội, e.g. `vn/luat/2020/59-2020-qh14`) |
| `vnbl` | `vn/bl/$YEAR$/$NUMBER$-$YEAR$-qh$TERM$/art-$ARTICLE$` | Code Article (Điều khoản Bộ luật, e.g. `vn/bl/2019/45-2019-qh14/art-20`) |
| `vnnd` | `vn/nd/$YEAR$/$NUMBER$-nd-cp` | Government Decree (Nghị định, default `vn/nd/2025/168-nd-cp`) |
| `vnndart` | `vn/nd/$YEAR$/$NUMBER$-nd-cp/art-$ARTICLE$` | Government Decree Article |
| `vnndcl` | `vn/nd/$YEAR$/$NUMBER$-nd-cp/art-$ARTICLE$/cl-$CLAUSE$` | Government Decree Clause |
| `vntt` | `vn/tt/$YEAR$/$NUMBER$-$YEAR$-tt-$ISSUER$` | Ministerial Circular (Thông tư, e.g. `vn/tt/2021/78-2021-tt-btc`) |
| `vnqd` | `vn/qd/$YEAR$/$NUMBER$-$YEAR$-qd-$ISSUER$` | Decision (Quyết định, e.g. `vn/qd/2025/15-2025-qd-ubnd`) |
| `vnnq` | `vn/nq/$YEAR$/$NUMBER$-$YEAR$-$ISSUER$` | Resolution (Nghị quyết, e.g. `vn/nq/2025/198-2025-qh15` or `nq-hdnd`) |
| `vnvbhn` | `vn/vbhn/$YEAR$/$NUMBER$-vbhn-$ISSUER$` | Consolidated Text (Văn bản hợp nhất — reference only, e.g. `vn/vbhn/2026/03-vbhn-btc`) |
| `vnluaturl` | `https://luat.app/law/vn/$DOC_TYPE$/$YEAR$/$SLUG$` | Official Luat.app reference URL |
| `vntthc` | `Mã TTHC: $CODE$ (https://dichvucong.gov.vn/...?ma_thu_tuc=$CODE$)` | DVCQG TTHC citation (default `1.001193`) |
| `vnhs` | `HS Code: $HS_CODE$ ($REGIME$)` | Vietnam 8-digit HS tariff citation (default `8471.30.20`) |
| `vndisclaimer` | Bilingual EN/VI disclaimer | Non-legal/non-tax/non-professional advice disclaimer |

---

## 4. Security Controls

- **Strict URL Allowlists:** Pins DOS Legal Core strictly to `https://api.dos.ai` (optional `beta-api.dos.ai`) on port 443, Luat.app links to `https://luat.app/`, and DVCQG TTHC links strictly to `https://dichvucong.gov.vn/`.
- **SSRF & Redirect Guard:** Blocks RFC1918 private IPs, link-local (`169.254.169.254`), cloud metadata hosts, IPv6 ULA/v4-mapped literals, and obfuscated numeric IPs; sets `redirect: "manual"` and fails closed on every `3xx` / opaque redirect; enforces `15s` timeout and `2 MiB` bounded response reads.
- **CLI Path-Traversal & Symlink Escape Guards:** Confines `--file` strictly inside `--workspace` (default `cwd`), blocking `..`, NUL/control bytes, external absolute paths, external/dangling symlinks, non-UTF-8 binaries, and files > `2 MiB`.
- **Secret Redaction:** `redactSecrets()` strips `DOS_API_KEY`, `Bearer ...`, `dos_sk_...`, and `whsec_...` from all console outputs and errors.
- **Vietnam Timezone Default (`Asia/Ho_Chi_Minh`):** Defaults `--as-of` to today's calendar date in `Asia/Ho_Chi_Minh` (UTC+7).

---

## 5. Offline Verification

```bash
node --test test/*.test.mjs
```

---

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. Citation effectiveness, superseded-decree alerts, Administrative Procedures (TTHC), and HS/FTA tariff rates are informational only; always verify official Vietnamese statutory texts on `https://luat.app/`, `https://dichvucong.gov.vn/`, or with Vietnam Customs / a licensed lawyer or certified tax adviser before acting.
