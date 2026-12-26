# Interactive Walkthroughs, Cloud Sandboxes & Playwright Demos

Explore, test, and record end-to-end **DOS Legal API (`https://api.dos.ai/v1/law`)** and **Remote MCP (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`)** integrations with zero local installation — across the bilingual **Docs Portal Interactive Walkthroughs (5 scenarios)**, **4 one-click StackBlitz & CodeSandbox templates**, and **5 Playwright demo & video recording scripts**.

Every template and demo runner in [`examples/` on GitHub](https://github.com/DOS/Luat/tree/main/examples) is `Apache-2.0` licensed, runs deterministically offline with **zero third-party runtime dependencies**, redacts all secrets automatically, and enforces strict URL and Vietnamese legal accuracy guardrails.

---

## 1. Docs Portal Interactive Walkthroughs & Cloud Sandbox Launcher (`site/`)

The static bilingual Docs Portal at **[https://dos.github.io/Luat/#interactive-walkthroughs](https://dos.github.io/Luat/#interactive-walkthroughs)** embeds a 100% client-side, zero-network **Interactive Walkthroughs & Cloud Sandbox Launcher** (`#interactive-walkthroughs`):

- **5 Guided Integration Scenarios:** Step through Legal Search & Catalog Degraded Guard, Legal Watch HMAC-SHA256 Webhook Signer & Replay Verifier, MCP `2025-03-26` Streamable HTTP Agent Inspector (22 tools), Curated Contract Templates (`.docx`), ELI/AKN URI & VBHN Guide, and **HS Tariff & TTHC Drift Walkthrough** (EVFTA `EUR.1`, `page_size <= 50` guard, DVCQG legal-basis drift alerts, and explicit non-legal/non-tax-advice disclaimers).
- **Deterministic Offline Dry-Run Simulator:** Execute every step directly in the browser with realistic `EvidencePack`, `Cache-Control: no-store`, `HMAC-SHA256`, and `VBHN` responses — zero paid live API calls and zero secret exposure.
- **1-Click Cloud & E2E Deep Links:** Launch the matching **StackBlitz WebContainers** project, **CodeSandbox** workspace, or **Playwright** scenario script from any walkthrough tab.
- **Full Accessibility & Bilingual VI/EN Parity:** Keyboard-navigable scenario tabs (`ArrowLeft`/`ArrowRight`/`Home`/`End`), copyable code/output panels, and instant Vietnamese/English switching.
- **Companion Client-Side Legal Inspectors (`site/`):** Alongside `#interactive-walkthroughs`, the Docs Portal includes offline `#hs-fta-inspector` (21-regime FTA tariff inspector), **`#hs-fta-calculator` (Interactive Vietnam HS/FTA Customs Duty & Tax Playground)** comparing MFN vs preferential FTAs (`EVFTA`, `ATIGA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, `UKVFTA`) across 5 trade presets with C/O badges, VND/USD CIF landed-cost duty/SCT/VAT breakdown, custom HS Apply rate sync, and shell-escaped REST/CLI snippets, **`#citation-eval-playground` (Interactive Legal AI Citation Faithfulness & Hallucination Checker)** scoring AI answers across 4 presets and 4 faithfulness pillars (0–100) for `#545` Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP` (`2025-07-01`, including URI-form replacement historical-context matching), VBHN primary-source caveats, DVCQG TTHC (`1.001193`/`1.004602`/`2.002043`) drift alerts, and EN/VI non-legal/non-tax advice disclaimers with copyable CLI/Eval/MCP/REST snippets, **`#einvoice-risk-playground` (Interactive E-Invoice & 5M VND Cashless Vendor Risk Playground)** featuring 4 presets, Vietnam MST check-digit validation, Law `48/2024/QH15` `5,000,000 VND` cashless rules, Decree `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP` timeline checks, and copyable REST/MCP/CLI/MISA-Base.vn snippets, **`#tthc-drift-explorer` (Interactive DVCQG TTHC & `#545` Legal Basis Drift Explorer)** with canonical DVCQG presets (`2.002043` Enterprise `#545`, `1.001193` Birth Registration, `1.004602` International Travel Licensing, Custom audit), `as_of_date` transitions, fail-closed `>25` citations guard, sanitized `dichvucong.gov.vn` deep-links, and copyable REST/MCP/CLI/Webhook snippets, **`#regulatory-impact-playground` (Interactive Regulatory Impact Diff Playground)** simulating `POST /v1/law/compliance/impact` & MCP `assess_regulatory_impact` across 4 canonical Vietnam statutory cutover presets (`enterprise_545`, `vat_cashless_5m`, `social_insurance_bhxh`, `einvoice_decree_254`) with strict `date_a <= date_b` validation, `#11148` `impact_basis`, operative amending acts vs non-operative `VBHN` separation, Before/After obligations diff, and copyable REST/MCP/CLI/TypeScript/Python snippets, **`#statutory-deadline-explorer` (Interactive Vietnam Statutory Legal, Tax & BHXH Deadline Calendar Explorer)** covering 2025–2027 schedules (Entity/Cadence & FYE selectors, Law `38/2019/QH14` -> `108/2025/QH15` & Decree `252/2026/NĐ-CP` Art. 24(2) month-end provisional CIT cutover (`2026-07-01`) + E-Commerce `122/2025/QH15` & `248/2026/NĐ-CP` Art. 53 (`2027-06-30`), Circular `80/2021/TT-BTC` Art. 86 holiday rollover badges, BHXH Law `41/2024/QH15` Art. 34(4), 90-day audited FS under Law `88/2015/QH13` Art. 29(3), live RFC 5545 `.ics` CRLF + 75-octet preview/copy/download, and CLI/REST/MCP snippets), **`#vn-industry-compliance-playground` (Interactive Vietnam Vertical Compliance Playground)** with 4 WAI-ARIA domain tabs covering Real Estate (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15` off-plan caps & non-cash gate), FinTech & AML (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN`, `27/2025/TT-NHNN` `400M` LVR/STR & `10M/20M` biometric gates), Healthcare/Cosmetics/Supplements (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, `16/2012/QH13` dossier selector & curative-claim scanner), and E-Commerce Platform Tax (`117/2025/NĐ-CP` `< 2026-07-01` -> `252/2026/NĐ-CP` Ch. III Art. 44(2)(b) highest-rate fallback & `122/2025/QH15` / `248/2026/NĐ-CP` Art. 53 `>= 2026-07-01` VAT+PIT withholding calculator with copyable CLI/REST/MCP snippets), `#tthc-inspector` (DVCQG procedure code & URL checker), `#contract-playbook-inspector` (Corporate Legal Playbook & Citation Checker), **`#bitemporal-timeline-inspector` (Interactive Bitemporal Point-in-Time Legal Timeline Visualizer)** scrubbing statutory amendment/replacement timelines across Enterprise Registration (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`, Law `90/2025/QH15`), PDPA (`13/2023/NĐ-CP` → `91/2025/QH15` + `356/2025/NĐ-CP`), and VAT/E-Invoice (`48/2024/QH15`, `70/2025/NĐ-CP`), **`#api-usage-estimator` (Interactive Free vs Paid 22-MCP Tool & API Usage Planner)** with exact 17 Free / 5 Paid `mcp/tools.json` parity, seat/environment/client configuration, zero invented prices, and shell-escaped REST/MCP setup snippets, and **`#webhook-simulator` (Interactive Legal Watch Webhook Simulator)** signing & verifying all 4 `WebhookEvent` payload branches client-side via Web Crypto (`crypto.subtle`) `HMAC-SHA256` with malformed JSON `400` / timestamp skew/replay checks and copyable Go/Node/Python verifier snippets.

---

## 2. One-Click Cloud Sandbox Templates (`examples/sandbox-templates/`, `v0.56.0`)

Four self-contained Node.js 22+ ESM templates (`@dos.ai/law` `^0.56.0`, zero third-party runtime dependencies, offline `--mock` loopback fallback) ready for 1-click browser execution:

| # | Template | Key Capabilities & Guardrails | StackBlitz | CodeSandbox |
|---|---|---|---|---|
| 01 | [`legal-search-ts`](https://github.com/DOS/Luat/tree/main/examples/sandbox-templates/legal-search-ts) | Grounded Vietnamese legal search (`EvidencePack`), pre-HTTP `GET /catalog` `q` (`1..160` trimmed chars) guard, and `degraded: true` + `Cache-Control: no-store` warning | [Open in StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/legal-search-ts) | [Open in CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/legal-search-ts/index.mjs) |
| 02 | [`webhook-verifier-ts`](https://github.com/DOS/Luat/tree/main/examples/sandbox-templates/webhook-verifier-ts) | `HMAC-SHA256` Legal Watch signer & constant-time verifier (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`) + bounded TTL replay guard (`200` valid, `409` replay, `401` tampered/expired) | [Open in StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/webhook-verifier-ts) | [Open in CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/webhook-verifier-ts/index.mjs) |
| 03 | [`mcp-agent-inspector`](https://github.com/DOS/Luat/tree/main/examples/sandbox-templates/mcp-agent-inspector) | `MCP 2025-03-26` Streamable HTTP inspector: `initialize`, 22-tool `tools/list`, and 10 safe read-only `tools/call` checks (incl. `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`) while explicitly refusing mutating `subscribe_changes` | [Open in StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/mcp-agent-inspector) | [Open in CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/mcp-agent-inspector/index.mjs) |
| 04 | [`templates-and-vbhn`](https://github.com/DOS/Luat/tree/main/examples/sandbox-templates/templates-and-vbhn) | Curated contract template ID & `.docx` (`PK\x03\x04`) download verification, Canonical ELI/AKN URI validator (`vn/...`), and `VBHN` (`isConsolidatedLegalDocRef`) editorial vs operative statute walkthrough | [Open in StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/templates-and-vbhn) | [Open in CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/templates-and-vbhn/index.mjs) |

### Run Offline Locally (Zero Installs)

```bash
node examples/sandbox-templates/legal-search-ts/index.mjs --mock
node examples/sandbox-templates/webhook-verifier-ts/index.mjs --mock
node examples/sandbox-templates/mcp-agent-inspector/index.mjs --mock
node examples/sandbox-templates/templates-and-vbhn/index.mjs --mock

# Verify all 4 templates end-to-end
node --test examples/sandbox-templates/tests/sandboxes.test.mjs
```

All four templates reject non-loopback `http://` URLs and embedded credentials before any network call, and redact `DOS_API_KEY`, Bearer tokens, and webhook secrets from both stdout and stderr.

---

## 3. Playwright Demo Scripts & Deterministic Walkthrough Runner (`examples/playwright-demos/`)

[`examples/playwright-demos`](https://github.com/DOS/Luat/tree/main/examples/playwright-demos) pairs a zero-dependency Node.js 22+ loopback demo server (`src/demo-server.mjs`) and offline walkthrough runner (`src/walkthrough-runner.mjs`) with **5 drop-in Playwright E2E and video/trace recording scripts**:

| # | Playwright Scenario Script | What It Verifies & Records |
|---|---|---|
| 01 | [`01-docs-portal-explorer.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/01-docs-portal-explorer.spec.mjs.example) | Bilingual VI/EN Docs Portal (`site/`), theme toggle, interactive tools, and security response headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`) |
| 02 | [`02-legal-search-and-catalog-degraded.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/02-legal-search-and-catalog-degraded.spec.mjs.example) | Grounded `EvidencePack` search, `/catalog` `q > 160` HTTP `400` pre-HTTP guardrail, and `degraded: true` + `Cache-Control: no-store` warning banner |
| 03 | [`03-templates-and-vbhn-badge.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/03-templates-and-vbhn-badge.spec.mjs.example) | `VBHN` (*Văn bản hợp nhất*) non-operative editorial badge (`non_normative_notice: true`) and PKZIP-framed `.docx` template download |
| 04 | [`04-legal-watch-webhook-replay.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/04-legal-watch-webhook-replay.spec.mjs.example) | Constant-time `HMAC-SHA256` (`v1=<hex>`) signature verification, expired timestamp rejection, duplicate header rejection, and bounded `X-DOS-Legal-Delivery-Id` replay cache |
| 05 | [`05-hs-and-tthc.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/05-hs-and-tthc.spec.mjs.example) | HS code search (`09012110`), EVFTA 0% (`C/O EUR.1`) vs MFN landed tariff calculation, `page_size <= 50` TTHC guardrail, deterministic legal-basis drift alerts (`1.000123`), and EN/VI non-advice disclaimers |

### Offline Verification vs Optional Local Video Recording

```bash
# 1. Offline deterministic verification (zero npm installs)
node examples/playwright-demos/src/walkthrough-runner.mjs --markdown
node --test examples/playwright-demos/tests/playwright-demos.test.mjs

# 2. Cross-artifact parity & link integrity verification
node --test tests/walkthroughs-and-sandboxes.test.mjs

# 3. Optional local Chromium video & trace recording (never commit node_modules/ or test-results/)
cd examples/playwright-demos
cp playwright.config.mjs.example playwright.config.mjs
for f in scenarios/*.spec.mjs.example; do cp "$f" "${f%.example}"; done
npm install --no-save @playwright/test && npx playwright install chromium
npx playwright test --trace on
```

---

## Related Documentation

- [Quickstart Guide](../quickstart.md)
- [Full-Stack Web App Starters (5 Frameworks)](./web-starters.md)
- [Mobile & Edge Runtime Starters (4 Platforms)](./mobile-and-edge.md)
- [Zero-Dependency SDKs (8 Languages)](./sdks.md)
- [Contract Testing, Schema Drift & CI Verification](../contract-testing.md)
