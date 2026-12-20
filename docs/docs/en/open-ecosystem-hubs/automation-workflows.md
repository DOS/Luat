# Automation & Workflows

Automate Vietnamese legal citation audits, Legal Watch webhook alerts, Supreme Court Precedent monitoring, and fail-closed e-invoice vendor risk gates across **4 No-Code platforms**, **AI workflow builders**, **3 reusable GitHub Actions**, and local **`pre-commit`** hooks.

***

## 1. No-Code & AI Workflow Templates (`workflows/`)

All importable blueprints live in [`workflows/` on GitHub](../../../../workflows) and connect directly to `https://api.dos.ai/v1/law` and `https://api.dos.ai/mcp/law` using your unified `dos_sk_...` API key:

| Platform           | Included Blueprints                                                                                                                              | Key Guardrails                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **n8n**            | `law-search-and-verify`, `legal-watch-webhook-alert`, `regulatory-impact-and-precedents-watch`, `invoice-vendor-risk-webhook`                    | `rawBody: true` constant-time `HMAC-SHA256` + ±300s replay guard, VBHN separation, fail-closed `HOLD` on invalid MST or HIGH/CRITICAL risk |
| **Make.com**       | `law-search-and-verify`, `legal-watch-webhook-alert`, `regulatory-impact-and-precedents-watch`, `invoice-vendor-risk-check`                      | `handleErrors: false`, `jsonPassThrough` raw-body HMAC verification, fail-closed `insufficient_evidence` & `HOLD` routing                  |
| **Zapier**         | `legal-watch-precedents-zap` + `invoice-vendor-risk-zap` + Code by Zapier scripts + Zapier CLI schema                                            | Catch Raw Hook HMAC-SHA256 verification, strict `POST /v1/law/risk/*` calls (never `GET`), `issued_before_notice` dossier handling         |
| **Dify & Flowise** | **Dify:** 10-op OpenAPI 3.0.3 tool + `vn-legal-assistant` Chatflow DSL · **Flowise:** `vn-legal-agentflow` (Agentflow V2 + MCP) + 4 Custom Tools | Pre-check `/v1/law/search` confidence gate with fail-closed `DirectReply` refusal when evidence is insufficient                            |

***

## 2. 3 Reusable Composite GitHub Actions (`actions/`)

Drop deterministic Vietnamese legal compliance checks directly into your CI/CD pipelines:

| Action                 | Path                                          | Purpose                                                                                                                                                                                 |
| ---------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Audit Citations**    | `DOS/Luat/actions/audit-citations@v0.18.0`    | Scans Markdown, legal policies, and code for Canonical ELI/AKN URIs and verifies syntax (offline) or live effectiveness & citations via `api.dos.ai/v1/law`                             |
| **Legal Watch Digest** | `DOS/Luat/actions/legal-watch-digest@v0.18.0` | Scheduled workflow monitoring watched Canonical URIs for effectiveness changes, regulatory impact (`VBHN`-separated), and _Án lệ TANDTC_, opening or updating a GitHub Issue on changes |
| **Vendor Risk Gate**   | `DOS/Luat/actions/vendor-risk-gate@v0.18.0`   | Pull-request compliance gate validating supplier MST manifests and e-invoice risk via `POST /v1/law/risk/invoice-check` / `lookup` with least-privilege `contents: read` permissions    |

Ready-to-copy workflow files (`weekly-legal-watch-digest.yml` and `pr-vendor-risk-and-citation-gate.yml`) are in [`workflows/github-actions/`](../../../../workflows/github-actions).

***

## 3. Local Pre-Commit Hook

Catch malformed Canonical URIs and expired legal references before code or compliance documents ever leave your workstation using `.pre-commit-hooks.yaml` (`dos-law-audit-citations` and `dos-law-audit-citations-strict`).

See the full setup guide in [Pre-Commit Citation Audit Hook](../ci-cd-observability-and-governance/pre-commit.md).
