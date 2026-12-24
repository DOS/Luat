# Enterprise MCP Gateway Starter (`Docker` / `Docker Compose` / `Kubernetes`)

> [Tiếng Việt](./README.vi.md)

Hardened, zero-bloat self-hosted **Enterprise MCP Gateway** starter for enterprise IT and platform teams who want to proxy internal AI agents and IDE clients to the hosted **DOS Legal Core MCP** endpoint (`https://api.dos.ai/mcp/law`, **Streamable HTTP MCP `2025-03-26`**, **22 MCP tools**) with centralized `DOS_API_KEY` secret management, strict egress controls, and OpenTelemetry (**OTLP/HTTP JSON** + **W3C `traceparent`**) export hooks.

> **Closed-Core Boundary:** This starter is a strictly open-source (`Apache-2.0`) thin-edge HTTP/MCP proxy forwarding requests to the public DOS Legal Core MCP endpoint (`https://api.dos.ai/mcp/law`). It contains zero proprietary backend services, zero database schemas, and zero third-party runtime dependencies.

## Features & Security Hardening

- **Zero External Runtime Dependencies:** Runs on Node.js 22+ built-ins only (`node:http`, `node:crypto`, `node:fs`, `node:string_decoder`, `node:url`) — zero `node_modules/`, minimal supply-chain surface.
- **Hardened Container Image (`Dockerfile`):**
  - Minimal `node:22-alpine` runtime image with immutable root-owned (`0444`/`0555`) application files.
  - Non-root execution (`USER 10001:10001`) with no login shell (`/sbin/nologin`) and no writable home directory.
  - Built-in `HEALTHCHECK` running `node /app/src/healthcheck.mjs` strictly over loopback (`127.0.0.1`).
- **Hardened `docker-compose.yml` & Kubernetes Manifests (`k8s/`):**
  - `readOnlyRootFilesystem: true` (`read_only: true`), `allowPrivilegeEscalation: false` (`no-new-privileges:true`), `capabilities: { drop: ["ALL"] }`, `seccompProfile: RuntimeDefault`, `automountServiceAccountToken: false`.
  - Internal-only `ClusterIP` `Service` and host loopback binding (`127.0.0.1:8080:8080`).
  - Kubernetes `NetworkPolicy` restricting ingress to labeled internal MCP clients (`dos.ai/mcp-client: "allowed"`) in explicitly labeled client namespaces (`dos.ai/mcp-client-namespace: "allowed"`), and restricting TCP `443` egress by blocking RFC1918 private subnets, CGNAT, loopback, and cloud metadata (`169.254.0.0/16`).
- **Application-Layer SSRF, DNS-Rebinding, Redirect & Size Guards (`src/gateway.mjs`):**
  - Upstream URL strictly pinned to `https://api.dos.ai/mcp/law` (rejects non-HTTPS, arbitrary hosts, embedded credentials, query/fragment injection, path traversal, and private/metadata IPs).
  - MCP `2025-03-26` DNS-rebinding & CSRF protection: rejects any unexpected `Origin` header (`403`) unless explicitly listed in `MCP_ALLOWED_ORIGINS` (Origin admission filter; terminate browser CORS preflight at an internal reverse proxy if needed), enforces exact `application/json` media type (`415`), and supports JSON-RPC 2.0 single & batch requests.
  - HTTP redirects rejected fail-closed (`redirect: "manual"`, 3xx -> `502 Bad Gateway`) so `DOS_API_KEY` is never forwarded off-origin.
  - Bounded inbound request size (`MCP_MAX_BODY_BYTES`, default `1 MiB`) and upstream response/SSE stream cap (`MCP_MAX_RESPONSE_BYTES`, default `4 MiB`).
- **Centralized Secret Management & Redaction:**
  - Injects `Authorization: Bearer <DOS_API_KEY>` centrally from `DOS_API_KEY` or `DOS_API_KEY_FILE` (Docker Secrets / K8s secret volume) while stripping client `Authorization` and `Cookie` headers.
  - Optional constant-time inbound client authentication via `MCP_GATEWAY_AUTH_TOKEN` (`crypto.timingSafeEqual` over SHA-256 digests).
  - Configured secrets (`DOS_API_KEY`, `MCP_GATEWAY_AUTH_TOKEN`, `dos_sk_*`) are scrubbed across all outputs (including successful JSON and SSE responses without altering legal text or numeric fields), while full secret + PII redaction (Bearer tokens, emails, phone numbers, Vietnamese taxpayer MST codes) is enforced on logs, error payloads, healthchecks, and OTLP spans.
- **OpenTelemetry Export Hook:**
  - Propagates W3C `traceparent` / `tracestate` headers end-to-end and optionally exports OTLP/HTTP JSON spans (`POST /v1/traces`) with allowlisted metadata (`mcp.method.name`, `mcp.tool.name`, `dos.law.transport`, `dos.law.latency_ms`, `http.response.status_code`) to `OTEL_EXPORTER_OTLP_ENDPOINT` (set `OTEL_ALLOW_INSECURE_CLUSTER_HTTP=true` only when targeting an in-cluster `http://*.svc.cluster.local:4318` collector).

## Files

| File | Purpose |
| --- | --- |
| [`package.json`](./package.json) | Zero-dependency ESM manifest (`0.46.0`, `Apache-2.0`, `node >= 22.0.0`) |
| [`Dockerfile`](./Dockerfile) | Hardened non-root (`10001:10001`), read-only compatible `node:22-alpine` image |
| [`docker-compose.yml`](./docker-compose.yml) | Hardened Compose starter (`read_only`, `cap_drop: ALL`, `no-new-privileges`, loopback bind) |
| [`src/gateway.mjs`](./src/gateway.mjs) | Zero-dependency Streamable HTTP MCP `2025-03-26` gateway, SSRF/redirect/size guards, secret redaction, and OTLP trace hook |
| [`src/healthcheck.mjs`](./src/healthcheck.mjs) | Loopback `/readyz` probe script with bounded body read and secret redaction |
| [`k8s/deployment.yaml`](./k8s/deployment.yaml) | Hardened Kubernetes `Deployment` (`readOnlyRootFilesystem`, `drop: ["ALL"]`, probes, `secretKeyRef`) |
| [`k8s/service.yaml`](./k8s/service.yaml) | Internal-only `ClusterIP` Kubernetes `Service` on port `8080` |
| [`k8s/networkpolicy.yaml`](./k8s/networkpolicy.yaml) | Least-privilege Kubernetes `NetworkPolicy` (labeled ingress + DNS + metadata-blocked TCP `443` egress) |
| [`k8s/secret.example.yaml`](./k8s/secret.example.yaml) | Example Kubernetes `Secret` template (use External Secrets / Vault / KMS in production) |
| [`.env.example`](./.env.example) | Documented environment variable template with placeholder values only |
| [`test/gateway.test.mjs`](./test/gateway.test.mjs) | Offline `node:test` unit, security, SSE, healthcheck, and OTLP export test suite |

## Quickstart

### 1. Run Locally with Node.js 22+

```bash
cd examples/mcp-proxy-docker
export DOS_API_KEY="<YOUR_DOS_API_KEY>"
# Optional: require internal clients to send a separate bearer token
export MCP_GATEWAY_AUTH_TOKEN="<OPTIONAL_INTERNAL_TOKEN>"
node src/gateway.mjs
```

Verify liveness and readiness:

```bash
curl -s http://127.0.0.1:8080/healthz
curl -s http://127.0.0.1:8080/readyz
```

### 2. Run with Docker Compose

```bash
cd examples/mcp-proxy-docker
export DOS_API_KEY="<YOUR_DOS_API_KEY>"
docker compose up -d --build
docker compose ps
```

> **Enterprise Secret Tip:** Prefer mounting a secret file (`DOS_API_KEY_FILE=/run/secrets/dos_api_key`) via Docker Secrets instead of environment variables in shared Docker hosts.

### 3. Deploy on Kubernetes

```bash
kubectl create namespace dos-law-gateway
# Provision the secret via your secret manager or imperatively (never commit real keys to Git)
kubectl -n dos-law-gateway create secret generic dos-law-mcp-secrets \
  --from-literal=DOS_API_KEY="<YOUR_DOS_API_KEY>"

kubectl apply -f examples/mcp-proxy-docker/k8s/deployment.yaml
kubectl apply -f examples/mcp-proxy-docker/k8s/service.yaml
kubectl apply -f examples/mcp-proxy-docker/k8s/networkpolicy.yaml
```

> **FQDN Egress Pinning:** Standard Kubernetes `NetworkPolicy` operates at L3/L4 (`k8s/networkpolicy.yaml` blocks RFC1918, CGNAT, loopback, and cloud metadata `169.254.0.0/16` while `src/gateway.mjs` pins `https://api.dos.ai/mcp/law` at the application layer). On clusters running Cilium or Calico Enterprise, add an FQDN policy restricted to `api.dos.ai`.

### 4. Point Internal MCP Clients to the Gateway

Any Streamable HTTP MCP `2025-03-26` client (Claude Code, Cursor, Windsurf, VS Code, Cline, Cherry Studio, Codex CLI, or internal AI agents) can target the internal gateway URL without ever holding `DOS_API_KEY`. Example for Claude Code / Cursor (`"type": "http"`; use `"type": "streamableHttp"` for Cline / Roo Code / Cherry Studio, or see [`mcp/configs/`](../../mcp/configs/) for IDE-specific schemas such as VS Code's `servers` block):

```json
{
  "mcpServers": {
    "dos-law-enterprise": {
      "type": "http",
      "url": "http://127.0.0.1:8080/mcp",
      "headers": {
        "Authorization": "Bearer ${MCP_GATEWAY_AUTH_TOKEN}",
        "MCP-Protocol-Version": "2025-03-26"
      }
    }
  }
}
```

Inside Kubernetes, internal pods labeled `dos.ai/mcp-client: "allowed"` inside namespaces labeled `dos.ai/mcp-client-namespace: "allowed"` connect to `http://dos-law-mcp-gateway.dos-law-gateway.svc.cluster.local:8080/mcp` (or through your internal mTLS service mesh).

## Offline Tests

Run the self-contained offline unit and security test suite (zero external network calls, zero `npm install`):

```bash
node --test test/*.test.mjs
```

## Disclaimer

Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
