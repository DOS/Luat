# DOS/Luat Playwright Demo Scripts & Deterministic Walkthrough Runner

> **Language:** English | [Tiếng Việt](./README.vi.md)

Zero-dependency local demo server, deterministic offline walkthrough runner, and drop-in Playwright E2E/video recording scripts for the **DOS/Luat** open ecosystem (`https://api.dos.ai/v1/law` and `https://api.dos.ai/mcp/law`).

## Architecture

- **Zero mandatory runtime dependencies (`package.json` `"dependencies": {}`)**: Built 100% on Node.js 22+ standard library (`node:http`, `node:crypto`, `node:fs`, `node:test`), so CI and offline environments can verify all 5 walkthrough flows without installing Playwright browsers.
- **`src/demo-server.mjs`**: Loopback (`127.0.0.1`) preview server serving `site/` (with strict path-traversal confinement and `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy` headers) alongside deterministic mock DOS Legal API endpoints:
  - `GET/POST /api/law/search` — EvidencePack response with canonical `vn/...` node URIs
  - `GET /api/law/catalog` — Enforces `q <= 160` (`400` on overflow) and degraded mode (`degraded: true` + `Cache-Control: no-store`)
  - `GET /api/law/effectiveness` — Effectiveness lookup with `VBHN` (*Văn bản hợp nhất*) consolidation badge
  - `GET /api/law/templates` & `GET /api/law/templates/:id/download` — Legal templates list and PKZIP-framed `.docx` download
  - `POST /api/law/webhooks/legal-watch` — Raw-body `HMAC-SHA256` (`v1=<hex>`) constant-time verification, ±5-minute replay window, 1 MiB body cap, duplicate header rejection, and bounded TTL `X-DOS-Legal-Delivery-Id` replay cache
  - `GET /api/law/hs-codes`, `GET /api/law/hs-codes/:code`, `POST /api/law/hs-codes/calculate` — Vietnam HS nomenclature search, MFN vs EVFTA tariff schedule with C/O provenance, and landed tariff calculation
  - `GET /api/law/procedures` & `GET /api/law/procedures/:codeOrSlug` — DVCQG administrative procedures (TTHC) search (`page_size <= 50` guardrail) and deterministic legal-basis drift alerts
- **`src/walkthrough-runner.mjs`**: Programmatic (`runWalkthroughScenarios()`) and CLI (`--markdown` / `--json`) verifier that boots `demo-server.mjs` on `127.0.0.1:0`, executes all 5 scenarios end-to-end, redacts secrets, and closes cleanly in `finally`.
- **`scenarios/*.spec.mjs.example`**: 5 drop-in Playwright scripts for recording real Chromium videos, traces, and screenshots locally.

## 1. Run Offline Deterministic Walkthrough (Zero Installs)

```bash
cd examples/playwright-demos

# Run all 5 scenarios and print a Markdown storyboard report
npm run walkthrough -- --markdown

# Or emit machine-readable JSON
npm run walkthrough -- --json

# Run the built-in Node 22+ test suite
npm test
```

## 2. Record Real Browser Videos & Traces with Playwright (Optional Local Setup)

To record `.webm` walkthrough videos, screenshots, and interactive Playwright traces locally (without committing `node_modules/` or `test-results/`):

```bash
cd examples/playwright-demos

# 1. Activate local Playwright config and scenario specs
cp playwright.config.mjs.example playwright.config.mjs
for f in scenarios/*.spec.mjs.example; do
  cp "$f" "${f%.example}"
done

# 2. Install Playwright locally without modifying package.json
npm install --no-save @playwright/test
npx playwright install chromium

# 3. Record videos + traces against the local demo server
npx playwright test --trace on
```

To point the Playwright scenarios at an already-running local server:

```bash
PORT=4173 npm run demo:server
DEMO_BASE_URL=http://127.0.0.1:4173 npx playwright test --trace on
```

## Scenarios Included

| # | Script | What It Verifies |
| --- | --- | --- |
| 1 | `scenarios/01-docs-portal-explorer.spec.mjs.example` | Bilingual VI/EN Docs Portal (`site/`), theme toggle, interactive tools, security headers |
| 2 | `scenarios/02-legal-search-and-catalog-degraded.spec.mjs.example` | EvidencePack search, `/catalog` `q > 160` (`400`) guardrail, degraded mode (`degraded: true` + `Cache-Control: no-store`) |
| 3 | `scenarios/03-templates-and-vbhn-badge.spec.mjs.example` | `VBHN` consolidated text badge (`non_normative_notice: true`) and `.docx` template download |
| 4 | `scenarios/04-legal-watch-webhook-replay.spec.mjs.example` | `HMAC-SHA256` signature checks, expired timestamp rejection, and `X-DOS-Legal-Delivery-Id` replay cache |
| 5 | `scenarios/05-hs-and-tthc.spec.mjs.example` | Vietnam HS/FTA tariff lookup (`09012110`, MFN vs EVFTA `EUR.1`), landed tariff calculator, DVCQG TTHC `page_size <= 50` guardrail, and legal-basis drift alerts |

## Non-Professional-Advice Disclaimer

> **Notice:** These Playwright demo scenarios and mock/offline outputs are for developer verification and informational reference only — they do **not** constitute legal, customs, tax, or professional advice. Always verify official Vietnamese legal texts, tariff schedules, and DVCQG administrative procedures with competent authorities or licensed counsel before acting.

## Security & Hygiene

- All API and webhook credentials are local demo placeholders only; never commit real `dos_sk_*` keys or production webhook secrets.
- The demo server binds strictly to loopback (`127.0.0.1`) and confines static file reads inside `site/`.
- Report output automatically redacts `dos_sk_*` tokens, `v1=<64-hex>` HMAC signatures, and bearer tokens.

## License

Apache-2.0 — see root [LICENSE](../../LICENSE).
