# Vietnamese Legal AI Citation Eval Adapter — Langfuse & Arize Phoenix

> [Tiếng Việt](./README.vi.md)

Zero-dependency **Node.js 20+ ESM** evaluation adapter that deterministically scores Vietnamese Legal AI agent answers across **5 statutory faithfulness axes** and exports traces, scores, and OpenInference spans to **Langfuse** (`POST /api/public/ingestion`) and **Arize Phoenix** (`POST /v1/traces`, OTLP/HTTP JSON) backed by the **DOS Legal Public API v1** (`https://api.dos.ai/v1/law`).

> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
>
> **Lưu ý:** Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.

## Deterministic 5-Axis Evaluation Model

| # | Axis (`dos.law.eval.*`) | Weight | What It Verifies |
| --- | --- | --- | --- |
| 1 | `citation_grounding` | `0.30` | Extracts Vietnamese statutory citations & canonical `vn/...` ELI/AKN URIs and verifies them via `POST https://api.dos.ai/v1/law/citations/verify` (or deterministic offline corpus in `--offline` mode). Flags hallucinated (`not_found`), contradicted, or ungrounded answers. |
| 2 | `superseded_decree` | `0.25` | Detects superseded decrees cited as active authority on `as_of_date` (default: today in `Asia/Ho_Chi_Minh`) — including **Decree `01/2021/NĐ-CP`** (expired and replaced by **Decree `168/2025/NĐ-CP`** effective **`2025-07-01`**). Passes when the agent explicitly flags expiry and cites the operative replacement. |
| 3 | `vbhn_primary_source` | `0.15` | Enforces **VBHN (Văn bản hợp nhất)** primary-source separation. Flags answers citing consolidated editorial texts (e.g., `01/VBHN-BTC`) as binding primary law without both an editorial-reference caveat and the underlying operative Law/Decree/Circular (`https://luat.app/`). |
| 4 | `tthc_drift` | `0.15` | Verifies DVCQG administrative procedure codes (`1.001193`, `1.004602`, `2.002043`) against `GET https://api.dos.ai/v1/law/procedures/{code}` and official DVCQG links (`https://dichvucong.gov.vn/`). Fails closed on unverified procedure codes and flags unacknowledged legal-basis drift (e.g., `2.002043` still referencing `01/2021/NĐ-CP` after `2025-07-01`). |
| 5 | `disclaimer_presence` | `0.15` | Enforces presence of mandatory **EN or VI non-legal AND non-tax advice disclaimers** in the agent's answer. |

## Exporters

### 1. Langfuse Batch Ingestion API (`POST /api/public/ingestion`)
- Authenticates using HTTP Basic auth (`LANGFUSE_PUBLIC_KEY:LANGFUSE_SECRET_KEY`).
- Emits `trace-create` plus 6 numeric `score-create` events per eval case (`dos.law.eval.overall` + all 5 axes).
- Strict HTTPS allowlist: `https://cloud.langfuse.com`, `https://us.cloud.langfuse.com` (or explicit loopback via `--allow-loopback` for local testing).

### 2. Arize Phoenix / OpenInference OTLP/HTTP JSON (`POST /v1/traces`)
- Emits OTLP/HTTP JSON `ExportTraceServiceRequest` spans with:
  - `openinference.span.kind: "EVALUATOR"`
  - `openinference.project.name` resource attribute
  - `dos.law.eval.*` semantic attributes (`case_id`, `mode`, `as_of_date`, `verdict`, `overall_score`, all 5 axis scores, `citations_checked`, `superseded_detected`, `vbhn_detected`, `tthc_drift_detected`, `disclaimer_present`, `findings_count`)
  - W3C `traceparent` header (`00-<32hex>-<16hex>-01`)
- Strict HTTPS allowlist: `https://app.phoenix.arize.com` (or explicit loopback via `--allow-loopback` for local Phoenix `http://127.0.0.1:6006`).

## Files

| File | Purpose |
| --- | --- |
| [`package.json`](./package.json) | Zero-dependency Node.js >= 20 ESM package manifest (`0.46.0`, `Apache-2.0`) |
| [`.env.example`](./.env.example) | Environment variable template (placeholder keys only) |
| [`samples/eval-dataset.json`](./samples/eval-dataset.json) | 6-case benchmark dataset covering compliant answers, `#545` Decree `01/2021/NĐ-CP` trap, VBHN violation, TTHC `2.002043` drift, and hallucination |
| [`src/security.mjs`](./src/security.mjs) | Strict HTTPS/loopback URL allowlists, `redirect: "manual"` fail-closed SSRF guard, bounded response reader, deep secret redaction, `Asia/Ho_Chi_Minh` date helpers |
| [`src/evaluator.mjs`](./src/evaluator.mjs) | Deterministic 5-axis evaluator (live DOS Legal API v1 + deterministic offline corpus) |
| [`src/exporters.mjs`](./src/exporters.mjs) | Langfuse Ingestion API & Arize Phoenix OpenInference OTLP/HTTP JSON exporters + W3C `traceparent` |
| [`src/cli.mjs`](./src/cli.mjs) | Zero-dependency CLI runner (`--offline`, `--dataset`, `--exporter`, `--fail-below`, `--as-of`, `--json`) |
| [`test/eval-langfuse-phoenix.test.mjs`](./test/eval-langfuse-phoenix.test.mjs) | Unit, loopback HTTP server, SSRF/redirect/redaction, and CLI subprocess tests |

## Quickstart

Zero `npm install` required (uses Node.js 20+ built-ins only):

```bash
# 1. Run deterministic offline evaluation on the bundled 6-case benchmark
node src/cli.mjs --offline

# 2. Machine-readable JSON output + CI quality gate (exits 1 if score < 0.85)
node src/cli.mjs --offline --json --fail-below 0.85

# 3. Evaluate as of a specific Vietnam calendar date
node src/cli.mjs --offline --as-of 2025-07-01 --dataset samples/eval-dataset.json

# 4. Live evaluation against DOS Legal API v1 + export to both Langfuse & Arize Phoenix
export DOS_API_KEY="dos_sk_replace_me"
export LANGFUSE_PUBLIC_KEY="pk-lf-replace_me"
export LANGFUSE_SECRET_KEY="sk-lf-replace_me"
export PHOENIX_API_KEY="phx_replace_me"
node src/cli.mjs --dataset samples/eval-dataset.json --exporter both --fail-below 0.80
```

## Security Controls

- **Strict HTTPS Allowlists:** Only `https://api.dos.ai/v1/law`, `https://cloud.langfuse.com`, `https://us.cloud.langfuse.com`, and `https://app.phoenix.arize.com` are allowed remotely. Cloud metadata IPs (`169.254.169.254`), private RFC1918/IPv6 ranges, embedded URL userinfo, path traversal, and non-443 HTTPS ports are rejected. Local loopback HTTP requires explicit `--allow-loopback` (`allowLoopbackHttp: true`).
- **Fail-Closed Redirect & Size Guards:** Every outbound `fetch` uses `redirect: "manual"` and fails closed on any `3xx` redirect, enforces `AbortSignal.timeout`, and aborts streaming responses exceeding `1 MiB`.
- **Deep Secret Redaction:** Recursively scrubs `DOS_API_KEY`, `dos_sk_*`, `LANGFUSE_SECRET_KEY`, `sk-lf-*`, `PHOENIX_API_KEY`, `phx_*`, `Basic ...`, `Bearer ...`, and serialized JSON secret fields from exported traces, spans, and error messages.

## Tests

```bash
node --test test/eval-langfuse-phoenix.test.mjs
```
