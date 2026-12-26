# GitLab CI Templates (`workflows/gitlab-ci`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Workflows Index](../README.md) · [Main README](../../README.md)

Zero-dependency **GitLab CI** (GitLab.com & Self-Hosted) reusable compliance gate templates and Node.js 20+ ESM runner (`scripts/gitlab-legal-gate.mjs`) powered by the canonical DOS Legal Core REST API ([`https://api.dos.ai/v1/law`](https://luat.app/api-mcp), pinned CLI reference `@dos.ai/law@0.52.0`, pinned runtime `node:22-alpine`).

---

## Included Templates & Files

| File | Mode / Purpose | Reports Emitted |
| --- | --- | --- |
| [`legal-citation-audit.yml`](./legal-citation-audit.yml) | Audits Vietnamese Canonical ELI/AKN URIs (`vn/...`), superseded decrees (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), DVCQG TTHC codes (`1.001193`, `1.004602`, `2.002043`), and HS/FTA tariff codes on Merge Requests. | `gl-code-quality-report.json` (`artifacts.reports.codequality`) + `legal-citation-summary.md` |
| [`vendor-risk-gate.yml`](./vendor-risk-gate.yml) | Fail-closed (`HOLD`/`WARN`/`PASS`) Vietnamese vendor & e-invoice MST risk gate via `POST /v1/law/risk/lookup` and `POST /v1/law/risk/invoice-check`, plus optional HS/TTHC checks. | `gl-vendor-risk-codequality.json` (`artifacts.reports.codequality`) + `vendor-risk-summary.md` |
| [`legal-watch-digest.yml`](./legal-watch-digest.yml) | Scheduled weekly Legal Watch digest tracking watched Canonical URIs and DVCQG TTHC legal-basis drift alerts. | `gl-legal-watch-codequality.json` + `legal-watch-digest.md` + `legal-watch-digest.json` |
| [`.gitlab-ci.example.yml`](./.gitlab-ci.example.yml) | Starter root `.gitlab-ci.yml` demonstrating `include:` of all three reusable templates. | All reports above |
| [`scripts/gitlab-legal-gate.mjs`](./scripts/gitlab-legal-gate.mjs) | Self-contained zero-dependency Node.js 20+ ESM runner (`--mode citation\|vendor-risk\|digest`, `--offline`, `--as-of`, `--fail-on-issues`, `--output-codequality`, `--output-summary`). | GitLab CodeQuality JSON + Markdown MR summary |

---

## Quick Setup

1. Copy `workflows/gitlab-ci/` into your GitLab repository and copy `.gitlab-ci.example.yml` to `.gitlab-ci.yml` (or use GitLab `include: project:` / `include: local:`).
2. Add your unified DOS.AI API key (`dos_sk_...` from [app.dos.ai](https://app.dos.ai)) in **Settings → CI/CD → Variables**:
   - **Key:** `DOS_API_KEY`
   - **Flags:** Enable **Masked** and **Protected** (never commit keys into `.gitlab-ci.yml` or echo `$DOS_API_KEY`).
3. Verify locally in deterministic offline mode (`#545` fixtures, zero network calls):
   ```bash
   node workflows/gitlab-ci/scripts/gitlab-legal-gate.mjs \
     --mode citation --offline \
     --paths workflows/gitlab-ci/samples/compliance-policy.md \
     --output-codequality gl-code-quality-report.json \
     --output-summary legal-citation-summary.md
   ```
4. For private production repositories, set `DOS_REQUIRE_LIVE: "true"` in `.gitlab-ci.yml` so pipelines fail closed if `DOS_API_KEY` is missing.
5. For weekly regulatory monitoring, add a **GitLab Pipeline Schedule** (e.g., `0 1 * * 1` UTC = Monday 08:00 `Asia/Ho_Chi_Minh`) to trigger `dos_legal_watch_digest`.

---

## Security & Hygiene Controls

- **Pinned runtime & version:** `node:22-alpine`, `@dos.ai/law@0.52.0`, and zero third-party npm dependencies (`dependencies: {}`).
- **Strict URL allowlists & fail-closed SSRF guard:** Only `https://api.dos.ai/v1/law` (and `https://beta-api.dos.ai/v1/law`) on default HTTPS port 443; DVCQG links strictly pinned to `https://dichvucong.gov.vn/`; portal links pinned to `https://luat.app/`; `redirect: "manual"` rejects all 3xx redirects; response bodies are capped at 2 MiB.
- **Workspace path-traversal & symlink-escape protection:** Input files, globs, and output artifact paths are validated segment-by-segment inside the workspace root.
- **Deep secret redaction:** `DOS_API_KEY`, `Bearer` tokens, `whsec_`, GitLab PATs (`glpat-`), and custom secret literals are redacted recursively from all reports, summaries, and error logs.
- **Vietnam timezone default:** `--as-of` defaults to today in `Asia/Ho_Chi_Minh` (UTC+7).

---

## Disclaimer / Lưu ý miễn trừ trách nhiệm

> **English:** Not legal advice, not tax advice, and not professional advice. Vietnamese legal citation effectiveness, superseded-decree alerts (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`), DVCQG Administrative Procedures (TTHC), HS/FTA tariff rates, and vendor/e-invoice MST risk bulletins are informational only; verify against official government sources ([`https://luat.app/`](https://luat.app/) and [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/)) and consult qualified legal/tax counsel before acting.
>
> **Tiếng Việt:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Kết quả rà soát hiệu lực trích dẫn, cảnh báo nghị định hết hiệu lực, Thủ tục hành chính (TTHC), mã HS/FTA và rủi ro MST nhà cung cấp chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp tại [`https://luat.app/`](https://luat.app/) và [`https://dichvucong.gov.vn/`](https://dichvucong.gov.vn/) cũng như tham vấn chuyên gia có thẩm quyền trước khi quyết định.
