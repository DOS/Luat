# Bản thiết kế triển khai Enterprise MCP Gateway (`Helm Chart` + `Terraform Module`)

> [English](./README.md)

Bản thiết kế **Helm Chart** và **Terraform Module** cứng hóa bảo mật ở mức sản xuất để triển khai **Enterprise MCP Gateway** tự vận hành ([`examples/mcp-proxy-docker/`](../mcp-proxy-docker/)) trên **GKE**, **EKS**, hoặc **AKS**. Gateway định tuyến các AI agent và IDE nội bộ tới endpoint **DOS Legal Core MCP** (`https://api.dos.ai/mcp/law`, chuẩn **Streamable HTTP MCP `2025-03-26`**, **22 công cụ MCP**) với tiêu chuẩn bảo mật Pod mức `restricted`, quản lý bí mật `DOS_API_KEY` tập trung qua Kubernetes Secret hoặc **ExternalSecrets**, `NetworkPolicy` giới hạn egress nghiêm ngặt, tự động mở rộng (HPA/PDB), TLS `Ingress` và giám sát **OpenTelemetry** (`W3C traceparent` + OTLP/HTTP JSON).

> **Ranh giới Closed-Core:** Bản thiết kế này (`Apache-2.0`) chỉ triển khai gateway tầng biên mã nguồn mở phía khách hàng (`hashicorp/kubernetes` + `hashicorp/helm`). Không chứa dịch vụ backend độc quyền, không chứa lược đồ cơ sở dữ liệu và không phụ thuộc thư viện bên thứ ba.

## Tương thích 1:1 với `examples/mcp-proxy-docker`

| Cấu hình | Bộ khởi tạo Docker (`examples/mcp-proxy-docker`) | Helm Chart & Terraform Blueprint |
| --- | --- | --- |
| Endpoint MCP đích | `https://api.dos.ai/mcp/law` (`MCP 2025-03-26`, 22 công cụ MCP) | Ghim cứng trong `values.schema.json`, `_helpers.tpl` và khối `validation` Terraform |
| User / Group Container | `USER 10001:10001` (`node:22-alpine`) | `runAsNonRoot: true`, `runAsUser: 10001`, `runAsGroup: 10001`, `fsGroup: 10001` |
| Hệ thống tệp & Quyền hạn | `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true` | `readOnlyRootFilesystem: true`, `allowPrivilegeEscalation: false`, `drop: [ALL]`, `seccompProfile: RuntimeDefault`, `/tmp` `emptyDir` giới hạn `16Mi` |
| Service Account | `automountServiceAccountToken: false` | Cưỡng chế trên cả `ServiceAccount` và `Deployment` |
| Health Probes & Cổng | HTTP `8080`, `/healthz` (liveness) & `/readyz` (readiness) | Khớp 1:1 trong `values.yaml`, `values.schema.json` và `deployment.yaml` |
| Cô lập bí mật | `DOS_API_KEY` & tùy chọn `MCP_GATEWAY_AUTH_TOKEN` qua `secretKeyRef` | Chỉ lấy từ `existingSecret` hoặc `ExternalSecret` — không bao giờ đưa vào `ConfigMap`, `values.yaml` hay Terraform state |
| OpenTelemetry | W3C `traceparent` + tùy chọn `OTEL_EXPORTER_OTLP_ENDPOINT` | ConfigMap + tùy chọn egress TCP `4318` trong `NetworkPolicy` tới collector tại namespace `observability` |

## Cấu trúc thư mục

| Đường dẫn | Vai trò |
| --- | --- |
| [`charts/dos-law-mcp-gateway/Chart.yaml`](./charts/dos-law-mcp-gateway/Chart.yaml) | Khai báo Helm Chart v2 (`version: 0.56.0`, `appVersion: "0.56.0"`, `Apache-2.0`) |
| [`charts/dos-law-mcp-gateway/values.yaml`](./charts/dos-law-mcp-gateway/values.yaml) | Giá trị mặc định cứng hóa (non-root `10001`, HPA, PDB, NetworkPolicy, TLS Ingress, ExternalSecrets) |
| [`charts/dos-law-mcp-gateway/values.schema.json`](./charts/dos-law-mcp-gateway/values.schema.json) | JSON Schema Draft-07 (tương thích Helm v3.0+ & `hashicorp/helm ~> 2.14`) kiểm tra bảo mật, ghim `^https://api\.dos\.ai/mcp/law$`, giới hạn HPA & tài nguyên |
| [`charts/dos-law-mcp-gateway/templates/`](./charts/dos-law-mcp-gateway/templates/) | 11 template: `_helpers.tpl`, `deployment.yaml`, `service.yaml`, `serviceaccount.yaml`, `configmap.yaml`, `hpa.yaml`, `pdb.yaml`, `ingress.yaml`, `networkpolicy.yaml`, `externalsecret.yaml`, `NOTES.txt` |
| [`terraform/versions.tf`](./terraform/versions.tf) | Ghim phiên bản Terraform `>= 1.6.0, < 2.0.0`, `hashicorp/kubernetes ~> 2.30`, `hashicorp/helm ~> 2.14` |
| [`terraform/variables.tf`](./terraform/variables.tf) | Biến có khối `validation`, tham chiếu tên tài nguyên Kubernetes không gắn cờ sensitive (giữ rõ diff `terraform plan`), tùy biến nhãn Ingress controller, không nhận khóa API thô |
| [`terraform/main.tf`](./terraform/main.tf) | Khởi tạo namespace gắn nhãn Pod Security Standard `restricted` + `helm_release` dạng atomic |
| [`terraform/outputs.tf`](./terraform/outputs.tf) | Xuất endpoint MCP nội bộ cụm, `/healthz`, `/readyz`, namespace và mức PSS |
| [`terraform/examples/production.tfvars.example`](./terraform/examples/production.tfvars.example) | Mẫu biến triển khai thực tế (không chứa khóa thật) |
| [`src/validate-infra.mjs`](./src/validate-infra.mjs) | Bộ kiểm tra tĩnh Helm & Terraform bằng Node.js >= 20 không phụ thuộc bên thứ ba |
| [`test/mcp-proxy-helm-terraform.test.mjs`](./test/mcp-proxy-helm-terraform.test.mjs) | Bộ kiểm thử `node:test` offline gồm cả bài kiểm tra hồi quy bảo mật âm tính |

## Khởi chạy nhanh

### 1. Xây dựng & Đẩy Container Image cứng hóa

Xây dựng từ [`examples/mcp-proxy-docker/Dockerfile`](../mcp-proxy-docker/Dockerfile) và đẩy lên registry nội bộ được phê duyệt (Artifact Registry trên GKE, ECR trên EKS hoặc ACR trên AKS), sau đó ghim mã băm bất biến `sha256:...`:

```bash
docker build -t ghcr.io/your-org/dos-law-mcp-gateway:0.56.0 examples/mcp-proxy-docker
docker push ghcr.io/your-org/dos-law-mcp-gateway:0.56.0
```

### 2. Triển khai bằng Helm (GKE / EKS / AKS)

```bash
# 1. Tạo namespace áp dụng Pod Security Standard mức restricted
kubectl create namespace dos-law-gateway
kubectl label namespace dos-law-gateway \
  pod-security.kubernetes.io/enforce=restricted \
  pod-security.kubernetes.io/audit=restricted \
  pod-security.kubernetes.io/warn=restricted

# 2. Khởi tạo Secret chứa DOS_API_KEY (hoặc bật ExternalSecrets bên dưới)
kubectl -n dos-law-gateway create secret generic dos-law-mcp-secrets \
  --from-literal=DOS_API_KEY="<KHOA_API_DOS_CUA_BAN>"

# 3. Kiểm tra & cài đặt Helm chart
helm lint examples/mcp-proxy-helm-terraform/charts/dos-law-mcp-gateway
helm upgrade --install dos-law-mcp-gateway \
  examples/mcp-proxy-helm-terraform/charts/dos-law-mcp-gateway \
  --namespace dos-law-gateway \
  --set image.repository=ghcr.io/your-org/dos-law-mcp-gateway \
  --set image.tag=0.56.0 \
  --atomic --wait
```

### 3. Triển khai bằng Terraform

```bash
cd examples/mcp-proxy-helm-terraform/terraform
cp examples/production.tfvars.example production.tfvars
# Cập nhật registry nội bộ, SecretStore và tên TLS secret trong production.tfvars
terraform init
terraform plan -var-file=production.tfvars
terraform apply -var-file=production.tfvars
```

> **An toàn Terraform State:** `DOS_API_KEY` được loại bỏ có chủ đích khỏi `variables.tf` để khóa API thật không bao giờ bị lưu vào `terraform.tfstate`. Luôn cấp phát `DOS_API_KEY` qua **ExternalSecrets** hoặc đồng bộ ngoài luồng từ KMS/Vault.

## Hướng dẫn theo nền tảng (GKE, EKS, AKS) & ExternalSecrets

1. **Cài đặt External Secrets Operator (ESO)** trên cụm và cấu hình `ClusterSecretStore` kết nối tới kho bí mật đám mây bằng danh tính workload (không dùng khóa tĩnh):
   - **GKE (Google Kubernetes Engine):** Kết nối ESO với GCP Secret Manager qua **GKE Workload Identity Federation** (`iam.gke.io/gcp-service-account`). Đảm bảo Cloud NAT cho phép egress TCP `443` tới `api.dos.ai`. Trên GKE Dataplane V2 (Cilium), có thể bổ sung `CiliumNetworkPolicy` giới hạn `toFQDNs: [{ matchName: "api.dos.ai" }]`.
   - **EKS (Amazon EKS):** Kết nối ESO với AWS Secrets Manager qua **EKS Pod Identity** hoặc **IRSA**. `NetworkPolicy` mặc định đã chặn truy cập IMDS (`169.254.0.0/16`) từ các pod gateway.
   - **AKS (Azure Kubernetes Service):** Kết nối ESO với Azure Key Vault qua **Azure Workload Identity** (`azure.workload.identity/client-id`). Bật Azure CNI Network Policy (Cilium hoặc Calico) để cưỡng chế `NetworkPolicy`.
2. **Lưu bí mật JSON** tại đường dẫn `dos-law/prod/mcp-gateway` với thuộc tính `DOS_API_KEY` (và tùy chọn `MCP_GATEWAY_AUTH_TOKEN`).
3. **Bật ExternalSecrets** qua Helm (`--set secrets.externalSecret.enabled=true`) hoặc Terraform (`enable_external_secret = true`). Chart sẽ tạo tài nguyên `templates/externalsecret.yaml` (`external-secrets.io/v1beta1`), đồng bộ định kỳ `1h` vào `dos-law-mcp-secrets` với `deletionPolicy: Retain`.

## Giám sát OpenTelemetry (`W3C traceparent` + OTLP)

Gateway tự động lan truyền header W3C `traceparent` / `tracestate`. Để xuất span OTLP/HTTP JSON (`POST /v1/traces`):

- **Collector HTTPS bên ngoài:** Đặt `otel.endpoint: "https://otel.internal.example.com"` (hoặc `otel_exporter_otlp_endpoint` trong Terraform) với `allowInsecureClusterHttp: false`.
- **Collector nội bộ cụm (`observability`):** Đặt `otel.endpoint: "http://otel-collector.observability.svc.cluster.local:4318"` và `otel.allowInsecureClusterHttp: true`. `networkpolicy.yaml` chỉ mở egress TCP `4318` tới đúng pod `app.kubernetes.io/name: otel-collector` trong `otel.collectorNamespace`.

## Kiểm tra tĩnh không phụ thuộc & Kiểm thử offline

Chạy bộ kiểm tra tĩnh Node.js >= 20 và kiểm thử hồi quy bảo mật ngay mà không cần `npm install`, `helm` hay `terraform`:

```bash
cd examples/mcp-proxy-helm-terraform
node src/validate-infra.mjs
node --test test/*.test.mjs
```

## Miễn trừ trách nhiệm

Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
