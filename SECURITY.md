# Security Policy

## Scope

This security policy covers the public **DOS Legal Open Ecosystem** repository (`DOS/Luat`):
- TypeScript SDK (`@dos.ai/law` in `sdks/typescript/`)
- Python SDK (`dos-law` in `sdks/python/`)
- MCP client connectors & config templates (`mcp/`)
- Runnable webhook receiver examples (`examples/`)
- Public specifications & validation scripts (`specs/`, `docs/`, `scripts/`)

## Security Invariants

1. **Constant-Time Webhook Signature Verification:** Both `@dos.ai/law` and `dos-law` verify `X-DOS-Legal-Signature` (`v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>`) using constant-time byte comparison (`crypto.timingSafeEqual` / `hmac.compare_digest`), enforce a ±5-minute (`300s`) replay window (`WEBHOOK_REPLAY_EXPIRED`), validate `X-DOS-Legal-Delivery-Id` as a UUID, require `secret.length >= 16`, and reject duplicate `X-DOS-Legal-*` headers.
2. **Server-Bound Tenant Isolation:** `subscribe_changes` never accepts caller-supplied `tenant_org_id` — tenant identity is bound exclusively server-side from the verified `api.dos.ai` gateway claim, and `webhook_url` enforces HTTPS-only + SSRF egress blocking.
3. **Secret Hygiene:** Never commit or include real `dos_sk_...` API keys, webhook signing secrets, or credentials in issues, PRs, logs, or config files.

## Reporting a Vulnerability

If you discover a security vulnerability in `DOS/Luat`, `@dos.ai/law`, `dos-law`, or the `api.dos.ai` Legal Gateway:

- **Email:** [security@dos.ai](mailto:security@dos.ai)
- **GitHub Security Advisories:** Use the private **Report a vulnerability** button on the `DOS/Luat` Security tab.
- **Do NOT** open a public GitHub issue for undisclosed vulnerabilities.

Please include reproduction steps, affected SDK version or commit SHA, and impact assessment. We acknowledge reports within 48 hours and coordinate disclosure once a fix is released.
