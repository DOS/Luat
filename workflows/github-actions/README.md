# GitHub Actions Workflow Templates (`workflows/github-actions`)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](./README.vi.md) · [Workflows Index](../README.md) · [Main README](../../README.md)

Ready-to-copy GitHub Actions workflow templates combining DOS Legal Core reusable composite actions with least-privilege `permissions` blocks.

---

## Included Templates

| Template | Trigger | Permissions | Reusable Actions Used |
| --- | --- | --- | --- |
| [`weekly-legal-watch-digest.yml`](./weekly-legal-watch-digest.yml) | Weekly Monday cron (`0 1 * * 1`, 08:00 ICT) + `workflow_dispatch` | `contents: read`, `issues: write` | `DOS/Luat/actions/legal-watch-digest@v0.32.0` |
| [`pr-vendor-risk-and-citation-gate.yml`](./pr-vendor-risk-and-citation-gate.yml) | `pull_request` on contracts, policies, docs, and vendor/invoice manifests + `workflow_dispatch` | `contents: read` | `DOS/Luat/actions/audit-citations@v0.32.0`, `DOS/Luat/actions/vendor-risk-gate@v0.32.0` |

---

## Quick Setup

1. Copy the desired template into your repository's `.github/workflows/` directory:
   ```bash
   mkdir -p .github/workflows
   cp workflows/github-actions/weekly-legal-watch-digest.yml .github/workflows/
   cp workflows/github-actions/pr-vendor-risk-and-citation-gate.yml .github/workflows/
   ```
2. Add your unified DOS.AI API key (`dos_sk_...` from [app.dos.ai](https://app.dos.ai); see [luat.app/api-mcp](https://luat.app/api-mcp)) as a repository or environment secret named **`DOS_API_KEY`**.
3. Customize:
   - `doc-uris` in `weekly-legal-watch-digest.yml` with the Vietnamese Canonical ELI/AKN URIs your legal/compliance team tracks.
   - `paths` and `manifest-path` in `pr-vendor-risk-and-citation-gate.yml` to match your repository layout.
   - Flip `require-live: "true"` in `pr-vendor-risk-and-citation-gate.yml` for private/internal repositories where `DOS_API_KEY` is always available.

---

## Security Notes

- Both templates declare explicit top-level `permissions` following the principle of least privilege (`contents: read` for PR gates; `contents: read` + `issues: write` only for the scheduled issue digest).
- All outputs passed to shell commands or `actions/github-script@v7` are bound via `env:` variables (never interpolated inline via `${{ }}`) to prevent workflow script injection.
- API base URL defaults to `https://api.dos.ai/v1/law`.
