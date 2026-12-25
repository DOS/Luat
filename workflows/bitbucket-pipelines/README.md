# Bitbucket Pipelines Templates (`workflows/bitbucket-pipelines`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Workflows Index](../README.md) · [Main README](../../README.md)

Zero-dependency **Bitbucket Pipelines** compliance gate templates and Node.js 20+ ESM runner (`scripts/bitbucket-legal-gate.mjs`) emitting **Bitbucket Code Insights** JSON (`report` + `annotations`), powered by the canonical DOS Legal Core REST API ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp), pinned CLI reference `@dos.ai/law@0.49.0`, pinned runtime `node:22-alpine`).

---

## Included Templates & Files

| File | Pipeline / Purpose | Reports Emitted |
| --- | --- | --- |
| [`bitbucket-pipelines.yml`](./bitbucket-pipelines.yml) | Pull Request parallel gates (`legal-citation-audit` + `vendor-risk-gate`), `main` branch citation check, and `custom` pipelines including `legal-watch-digest` for Bitbucket Pipeline Schedules. | `bb-code-insights-*.json` + Markdown summaries |
| [`scripts/bitbucket-legal-gate.mjs`](./scripts/bitbucket-legal-gate.mjs) | Self-contained zero-dependency Node.js 20+ ESM runner supporting `--mode citation\|vendor-risk\|digest`, `--offline`, `--as-of`, `--fail-on-issues`, `--output-insights`, `--output-summary`. | Bitbucket Code Insights JSON (`report` + `annotations`) + Markdown summary |
| [`samples/compliance-policy.md`](./samples/compliance-policy.md) | Offline test fixture containing Canonical ELI/AKN URIs (`vn/...`), `#545` Decree `01/2021/NĐ-CP` → `168/2025/NĐ-CP`, DVCQG TTHC codes (`1.001193`, `1.004602`, `2.002043`), and HS tariff codes. | Used for `--offline` verification |
| [`samples/vendors.csv`](./samples/vendors.csv) | Offline vendor/e-invoice MST fixture demonstrating `PASS`, `WARN`, and fail-closed `HOLD` decisions. | Used for `--offline` verification |

---

## Quick Setup

1. Copy `workflows/bitbucket-pipelines/` into your Bitbucket repository and copy `workflows/bitbucket-pipelines/bitbucket-pipelines.yml` to the repository root.
2. Add your unified DOS.AI API key (`dos_sk_...` from [app.dos.ai](https://app.dos.ai)) in **Repository settings → Pipelines → Repository variables**:
   - **Name:** `DOS_API_KEY`
   - **Secured:** **ON** (never commit keys into `bitbucket-pipelines.yml` or print `$DOS_API_KEY`).
3. Verify locally in deterministic offline mode (`#545` fixtures, zero network calls):
   ```bash
   node workflows/bitbucket-pipelines/scripts/bitbucket-legal-gate.mjs \
     --mode citation --offline \
     --paths workflows/bitbucket-pipelines/samples/compliance-policy.md \
     --output-insights bb-code-insights-citation.json \
     --output-summary legal-citation-summary.md
   ```
4. For private production repositories, set repository variable `DOS_REQUIRE_LIVE=true` so pipelines fail closed if `DOS_API_KEY` is missing.
5. For weekly regulatory monitoring, attach a **Bitbucket Pipeline Schedule** (e.g., every Monday at `01:00 UTC` / `08:00 Asia/Ho_Chi_Minh`) to the `custom: legal-watch-digest` pipeline.
6. Optionally publish the generated `report` and `annotations` payloads to the official Bitbucket Cloud Code Insights REST API (`https://api.bitbucket.org/2.0/repositories/{workspace}/{repo_slug}/commit/{commit}/reports/{reportId}`).

---

## Security & Hygiene Controls

- **Pinned runtime & version:** `node:22-alpine`, `@dos.ai/law@0.49.0`, and zero third-party npm dependencies (`dependencies: {}`).
- **Strict URL allowlists & fail-closed SSRF guard:** Only `https://api.dos.ai/v1/law` (and `https://beta-api.dos.ai/v1/law`) on default HTTPS port 443; DVCQG links strictly pinned to `https://dichvucong.gov.vn/`; portal links pinned to `https://luat.app/`; `redirect: "manual"` rejects all 3xx redirects; response bodies are capped at 2 MiB.
- **Workspace path-traversal & symlink-escape protection:** Input files, globs, and output artifact paths are validated segment-by-segment inside the workspace root.
- **Deep secret redaction:** `DOS_API_KEY`, `Bearer` tokens, `whsec_`, Bitbucket/Atlassian tokens (`ATBB...`, `x-token-auth:...`), and custom secret literals are redacted recursively from all reports, annotations, summaries, and errors.
- **Vietnam timezone default:** `--as-of` defaults to today in `Asia/Ho_Chi_Minh` (UTC+7).

---

## Disclaimer / Lưu ý miễn trừ trách nhiệm

> **English:** Not legal advice, not tax advice, and not professional advice. Vietnamese legal citation effectiveness, superseded-decree alerts (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), DVCQG Administrative Procedures (TTHC), HS/FTA tariff rates, and vendor/e-invoice MST risk bulletins are informational only; verify against official government sources ([`https://luat.app/`](https://luat.app/) and [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/)) and consult qualified legal/tax counsel before acting.
>
> **Tiếng Việt:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Kết quả rà soát hiệu lực trích dẫn, cảnh báo nghị định hết hiệu lực, Thủ tục hành chính (TTHC), mã HS/FTA và rủi ro MST nhà cung cấp chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp tại [`https://luat.app/`](https://luat.app/) và [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) cũng như tham vấn chuyên gia có thẩm quyền trước khi quyết định.
