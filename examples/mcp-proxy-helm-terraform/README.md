# Enterprise MCP Gateway Production Blueprint (`Helm Chart` + `Terraform Module`)

> [Tiếng Việt](./README.vi.md)

Production-hardened Kubernetes **Helm Chart** and **Terraform Module** blueprint for deploying the self-hosted **Enterprise MCP Gateway** ([`examples/mcp-proxy-docker/`](../mcp-proxy-docker/)) on **GKE**, **EKS**, or **AKS**. It proxies internal AI agents and developer IDEs to the hosted **DOS Legal Core MCP** endpoint (`https://api.dos.ai/mcp/law`, **Streamable HTTP MCP `2025-03-26`**, **22 MCP tools**) with Restricted Pod Security Standards, centralized `DOS_API_KEY` secret management via Kubernetes Secrets or **ExternalSecrets**, egress-restricted `NetworkPolicy`, autoscaling, TLS `Ingress`, and **OpenTelemetry** (`W3C traceparent` + OTLP/HTTP JSON) observability.

> **Closed-Core Boundary:** This blueprint (`Apache-2.0`) deploys only the open-source customer-side thin-edge MCP gateway (`hashicorp/kubernetes` + `hashicorp/helm`). It contains zero proprietary backend services, zero database schemas, and zero third-party runtime dependencies.

## 1:1 Alignment with `examples/mcp-proxy-docker`

| Setting | Docker Starter (`examples/mcp-proxy-docker`) | Helm Chart & Terraform Blueprint |
| --- | --- | --- |
| Upstream MCP URL | `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`, 22 MCP tools) | Pinned via `values.schema.json`, `_helpers.tpl`, and Terraform `validation` |
| Container User / Group | `USER 10001:10001` (`node:22-alpine`) | `runAsNonRoot: true`, `runAsUser: 10001`, `runAsGroup: 10001`, `fsGroup: 10001` |
| Filesystem & Capabilities | `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true` | `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `drop: [ALL]`, `seccompProfile: RuntimeDefault`, `/tmp` bounded `emptyDir` (`16Mi`) |
| Service Account | `automountServiceAccountToken: false` | Enforced in both `ServiceAccount` and `Deployment` |
| Health Probes & Port | HTTP `8080`, `/healthz` (liveness) & `/readyz` (readiness) | Aligned 1:1 in `values.yaml`, `values.schema.json`, and `deployment.yaml` |
| Secret Isolation | `DOS_API_KEY` & optional `MCP_GATEWAY_AUTH_TOKEN` via `secretKeyRef` | Strictly `existingSecret` or `ExternalSecret` — never in `ConfigMap`, `values.yaml`, or Terraform state |
| OpenTelemetry | W3C `traceparent` + optional `OTEL_EXPORTER_OTLP_ENDPOINT` | ConfigMap + optional `NetworkPolicy` TCP `4318` egress to `observability` collector |

## Directory Layout

| Path | Purpose |
| --- | --- |
| [`charts/dos-law-mcp-gateway/Chart.yaml`](./charts/dos-law-mcp-gateway/Chart.yaml) | Helm v2 chart manifest (`version: 0.48.0`, `appVersion: "0.48.0"`, `Apache-2.0`) |
| [`charts/dos-law-mcp-gateway/values.yaml`](./charts/dos-law-mcp-gateway/values.yaml) | Hardened production defaults (non-root `10001`, HPA, PDB, NetworkPolicy, TLS Ingress, ExternalSecrets) |
| [`charts/dos-law-mcp-gateway/values.schema.json`](./charts/dos-law-mcp-gateway/values.schema.json) | JSON Schema Draft-07 (compatible with Helm v3.0+ & `hashicorp/helm ~> 2.14`) enforcing security invariants, `^https://api\.dos\.ai/mcp/law$`, HPA & resource bounds |
| [`charts/dos-law-mcp-gateway/templates/`](./charts/dos-law-mcp-gateway/templates/) | 11 templates: `_helpers.tpl`, `deployment.yaml`, `service.yaml`, `serviceaccount.yaml`, `configmap.yaml`, `hpa.yaml`, `pdb.yaml`, `ingress.yaml`, `networkpolicy.yaml`, `externalsecret.yaml`, `NOTES.txt` |
| [`terraform/versions.tf`](./terraform/versions.tf) | Pinned Terraform `>= 1.6.0, < 2.0.0`, `hashicorp/kubernetes ~> 2.30`, `hashicorp/helm ~> 2.14` |
| [`terraform/variables.tf`](./terraform/variables.tf) | Typed variables with `validation` blocks, non-sensitive Kubernetes resource-name references (keeping `terraform plan` diffs visible), customizable Ingress controller selector labels, zero raw API key variables |
| [`terraform/main.tf`](./terraform/main.tf) | Restricted Pod Security Standard namespace (`pod-security.kubernetes.io/enforce: restricted`) + atomic `helm_release` |
| [`terraform/outputs.tf`](./terraform/outputs.tf) | Cluster MCP endpoint, `/healthz`, `/readyz`, namespace, and PSS outputs |
| [`terraform/examples/production.tfvars.example`](./terraform/examples/production.tfvars.example) | Ready-to-copy production tfvars template (zero real keys) |
| [`src/validate-infra.mjs`](./src/validate-infra.mjs) | Zero-dependency Node.js >= 20 static Helm & Terraform security validator |
| [`test/mcp-proxy-helm-terraform.test.mjs`](./test/mcp-proxy-helm-terraform.test.mjs) | Offline `node:test` positive & negative security regression suite |

## Quickstart

### 1. Build & Push the Hardened Gateway Image

Build from [`examples/mcp-proxy-docker/Dockerfile`](../mcp-proxy-docker/Dockerfile) and push to your approved internal registry (Artifact Registry on GKE, ECR on EKS, or ACR on AKS), then record its immutable `sha256:...` digest:

```bash
docker build -t ghcr.io/your-org/dos-law-mcp-gateway:0.48.0 examples/mcp-proxy-docker
docker push ghcr.io/your-org/dos-law-mcp-gateway:0.48.0
```

### 2. Deploy with Helm (GKE / EKS / AKS)

```bash
# 1. Create a Restricted Pod Security Standard namespace
kubectl create namespace dos-law-gateway
kubectl label namespace dos-law-gateway \
  pod-security.kubernetes.io/enforce=restricted \
  pod-security.kubernetes.io/audit=restricted \
  pod-security.kubernetes.io/warn=restricted

# 2. Provision DOS_API_KEY via Kubernetes Secret (or enable ExternalSecrets below)
kubectl -n dos-law-gateway create secret generic dos-law-mcp-secrets \
  --from-literal=DOS_API_KEY="<YOUR_DOS_API_KEY>"

# 3. Validate & install the Helm chart
helm lint examples/mcp-proxy-helm-terraform/charts/dos-law-mcp-gateway
helm upgrade --install dos-law-mcp-gateway \
  examples/mcp-proxy-helm-terraform/charts/dos-law-mcp-gateway \
  --namespace dos-law-gateway \
  --set image.repository=ghcr.io/your-org/dos-law-mcp-gateway \
  --set image.tag=0.48.0 \
  --atomic --wait
```

### 3. Deploy with Terraform

```bash
cd examples/mcp-proxy-helm-terraform/terraform
cp examples/production.tfvars.example production.tfvars
# Edit production.tfvars with your internal registry, SecretStore, and TLS secret name
terraform init
terraform plan -var-file=production.tfvars
terraform apply -var-file=production.tfvars
```

> **Terraform State Hygiene:** `DOS_API_KEY` is intentionally excluded from `variables.tf` so raw API keys never enter `terraform.tfstate`. Always provision `DOS_API_KEY` via **ExternalSecrets** or out-of-band KMS/Vault secret sync.

## Cloud-Specific Notes (GKE, EKS, AKS) & ExternalSecrets Guide

1. **Install External Secrets Operator (ESO)** in your cluster and configure a `ClusterSecretStore` backed by your cloud secret manager using workload identity (zero static cloud keys):
   - **GKE (Google Kubernetes Engine):** Bind ESO to GCP Secret Manager via **GKE Workload Identity Federation** (`iam.gke.io/gcp-service-account`). Ensure your VPC egress/Cloud NAT permits TCP `443` to `api.dos.ai`. On GKE Dataplane V2 (Cilium), optionally pair `NetworkPolicy` with a `CiliumNetworkPolicy` `toFQDNs: [{ matchName: "api.dos.ai" }]`.
   - **EKS (Amazon EKS):** Bind ESO to AWS Secrets Manager via **EKS Pod Identity** or **IRSA**. Ensure your private subnet NAT Gateway allows TCP `443` outbound; the chart's `NetworkPolicy` blocks IMDS (`169.254.0.0/16`) from gateway pods.
   - **AKS (Azure Kubernetes Service):** Bind ESO to Azure Key Vault via **Azure Workload Identity** (`azure.workload.identity/client-id`). Enable Azure CNI Network Policy (Cilium or Calico) so the chart's `NetworkPolicy` is actively enforced.
2. **Store the secret JSON** at path `dos-law/prod/mcp-gateway` with properties `DOS_API_KEY` (and optionally `MCP_GATEWAY_AUTH_TOKEN`).
3. **Enable ExternalSecrets** in Helm (`--set secrets.externalSecret.enabled=true`) or Terraform (`enable_external_secret = true`). The chart renders `templates/externalsecret.yaml` (`external-secrets.io/v1beta1`), syncing the secret into `dos-law-mcp-secrets` every `1h` with `deletionPolicy: Retain`.

## OpenTelemetry (`W3C traceparent` + OTLP)

The gateway propagates W3C `traceparent` / `tracestate` headers automatically. To export OTLP/HTTP JSON spans (`POST /v1/traces`):

- **External HTTPS Collector:** Set `otel.endpoint: "https://otel.internal.example.com"` (or `otel_exporter_otlp_endpoint` in Terraform) with `allowInsecureClusterHttp: false`.
- **In-Cluster Collector (`observability` namespace):** Set `otel.endpoint: "http://otel-collector.observability.svc.cluster.local:4318"` and `otel.allowInsecureClusterHttp: true`. `networkpolicy.yaml` permits TCP `4318` egress strictly to `app.kubernetes.io/name: otel-collector` in the configured `otel.collectorNamespace`.

## Zero-Dependency Static Validation & Offline Tests

Run the built-in Node.js >= 20 static validator and regression test suite without `npm install`, `helm`, or `terraform`:

```bash
cd examples/mcp-proxy-helm-terraform
node src/validate-infra.mjs
node --test test/*.test.mjs
```

## Disclaimer

Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.
