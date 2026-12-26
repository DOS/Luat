# Bộ khởi tạo Enterprise MCP Gateway (`Docker` / `Docker Compose` / `Kubernetes`)

> [English](./README.md)

Bộ khởi tạo **Enterprise MCP Gateway** tự vận hành, tinh gọn và bảo mật cứng hóa dành cho đội ngũ CNTT và nền tảng doanh nghiệp muốn định tuyến nội bộ các AI agent và IDE tới endpoint **DOS Legal Core MCP** (`https://api.dos.ai/mcp/law`, chuẩn **Streamable HTTP MCP `2025-03-26`**, **22 công cụ MCP**) với quản lý bí mật `DOS_API_KEY` tập trung, kiểm soát egress nghiêm ngặt và móc xuất dữ liệu OpenTelemetry (**OTLP/HTTP JSON** + **W3C `traceparent`**).

> **Ranh giới Closed-Core:** Bộ khởi tạo này là gateway proxy tầng biên mã nguồn mở thuần túy (`Apache-2.0`) chỉ chuyển tiếp yêu cầu tới endpoint công khai `https://api.dos.ai/mcp/law`. Không chứa mã backend độc quyền, không chứa lược đồ cơ sở dữ liệu và không phụ thuộc thư viện bên thứ ba khi chạy.

## Tính năng & Lớp bảo mật cứng hóa

- **Không phụ thuộc thư viện bên thứ ba:** Chỉ dùng module tích hợp sẵn của Node.js 22+ (`node:http`, `node:crypto`, `node:fs`, `node:string_decoder`, `node:url`) — không cần `node_modules/`, giảm thiểu bề mặt tấn công chuỗi cung ứng.
- **Container Image cứng hóa (`Dockerfile`):**
  - Ảnh nền tối giản `node:22-alpine`, tệp mã nguồn thuộc sở hữu `root` chỉ đọc (`0444`/`0555`) để tiến trình không thể tự sửa mã khi chạy.
  - Chạy bằng tài khoản không có đặc quyền root (`USER 10001:10001`), không shell đăng nhập (`/sbin/nologin`).
  - Tích hợp `HEALTHCHECK` chạy `node /app/src/healthcheck.mjs` chỉ kiểm tra qua loopback (`127.0.0.1`).
- **`docker-compose.yml` & Kubernetes Manifests (`k8s/`) cứng hóa:**
  - `readOnlyRootFilesystem: true` (`read_only: true`), `allowPrivilegeEscalation: false` (`no-new-privileges:true`), `capabilities: { drop: ["ALL"] }`, `seccompProfile: RuntimeDefault`, `automountServiceAccountToken: false`.
  - `Service` dạng `ClusterIP` chỉ nội bộ và Docker Compose mặc định bind loopback máy chủ (`127.0.0.1:8080:8080`).
  - `NetworkPolicy` giới hạn ingress chỉ từ pod client được gắn nhãn `dos.ai/mcp-client: "allowed"` trong namespace được gắn nhãn `dos.ai/mcp-client-namespace: "allowed"`, và chặn egress tới dải mạng nội bộ RFC1918, CGNAT, loopback và địa chỉ metadata đám mây (`169.254.0.0/16`).
- **Lớp bảo vệ SSRF, Chống DNS Rebinding, Chuyển hướng & Giới hạn dung lượng (`src/gateway.mjs`):**
  - Ghim cứng URL đích outbound tới `https://api.dos.ai/mcp/law` (chặn HTTP từ xa, tên miền lạ, thông tin xác thực nhúng trong URL, query/fragment, path traversal và IP nội bộ/metadata).
  - Bảo vệ chống DNS rebinding & CSRF theo chuẩn MCP `2025-03-26`: chặn mọi header `Origin` không nằm trong `MCP_ALLOWED_ORIGINS` (`403`; đây là bộ lọc chấp nhận `Origin` — nếu cần CORS preflight cho trình duyệt hãy xử lý tại reverse proxy nội bộ), kiểm tra chính xác media type `application/json` (`415`) và hỗ trợ cả yêu cầu JSON-RPC 2.0 đơn lẫn batch.
  - Chặn chuyển hướng HTTP theo nguyên tắc đóng an toàn (`redirect: "manual"`, mọi mã 3xx trả về `502 Bad Gateway`) để `DOS_API_KEY` không bao giờ bị lộ sang máy chủ khác.
  - Giới hạn dung lượng yêu cầu đầu vào (`MCP_MAX_BODY_BYTES`, mặc định `1 MiB`) và phản hồi / luồng SSE từ upstream (`MCP_MAX_RESPONSE_BYTES`, mặc định `4 MiB`).
- **Quản lý bí mật tập trung & Che giấu dữ liệu nhạy cảm:**
  - Tự động gắn `Authorization: Bearer <DOS_API_KEY>` từ biến `DOS_API_KEY` hoặc tệp bí mật `DOS_API_KEY_FILE` (Docker Secrets / K8s secret volume) đồng thời xóa bỏ header `Authorization` và `Cookie` của client.
  - Tùy chọn xác thực nội bộ bằng `MCP_GATEWAY_AUTH_TOKEN` sử dụng so sánh thời gian hằng (`crypto.timingSafeEqual` trên băm SHA-256).
  - Các bí mật cấu hình (`DOS_API_KEY`, `MCP_GATEWAY_AUTH_TOKEN`, `dos_sk_*`) được xóa sạch trên mọi đầu ra (kể cả phản hồi JSON và luồng SSE thành công mà không làm biến dạng văn bản pháp lý hay giá trị số), đồng thời áp dụng che giấu đầy đủ bí mật + PII (Bearer token, email, số điện thoại, mã số thuế MST) trên log, thông báo lỗi, healthcheck và span OTLP.
- **Móc xuất OpenTelemetry (OTel):**
  - Lan truyền chuẩn W3C `traceparent` / `tracestate` và tùy chọn đẩy span OTLP/HTTP JSON (`POST /v1/traces`) chỉ chứa siêu dữ liệu trong danh sách cho phép (`mcp.method.name`, `mcp.tool.name`, `dos.law.transport`, `dos.law.latency_ms`, `http.response.status_code`) tới `OTEL_EXPORTER_OTLP_ENDPOINT` (chỉ đặt `OTEL_ALLOW_INSECURE_CLUSTER_HTTP=true` khi đẩy tới collector nội bộ Kubernetes `http://*.svc.cluster.local:4318`).

## Cấu trúc tệp

| Tệp | Vai trò |
| --- | --- |
| [`package.json`](./package.json) | Khai báo gói ESM không phụ thuộc bên thứ ba (`0.52.0`, `Apache-2.0`, `node >= 22.0.0`) |
| [`Dockerfile`](./Dockerfile) | Image `node:22-alpine` cứng hóa chạy user `10001:10001`, tương thích rootfs chỉ đọc |
| [`docker-compose.yml`](./docker-compose.yml) | Cấu hình Compose cứng hóa (`read_only`, `cap_drop: ALL`, `no-new-privileges`, bind loopback) |
| [`src/gateway.mjs`](./src/gateway.mjs) | Gateway Streamable HTTP MCP `2025-03-26`, lớp chống SSRF/redirect/giới hạn dung lượng, che giấu bí mật và móc OTLP |
| [`src/healthcheck.mjs`](./src/healthcheck.mjs) | Script kiểm tra `/readyz` qua loopback có giới hạn kích thước phản hồi và che giấu bí mật |
| [`k8s/deployment.yaml`](./k8s/deployment.yaml) | Kubernetes `Deployment` cứng hóa (`readOnlyRootFilesystem`, `drop: ["ALL"]`, probe, `secretKeyRef`) |
| [`k8s/service.yaml`](./k8s/service.yaml) | Kubernetes `Service` kiểu `ClusterIP` nội bộ trên cổng `8080` |
| [`k8s/networkpolicy.yaml`](./k8s/networkpolicy.yaml) | Kubernetes `NetworkPolicy` tối thiểu đặc quyền (ingress gắn nhãn + DNS + egress TCP `443` chặn metadata) |
| [`k8s/secret.example.yaml`](./k8s/secret.example.yaml) | Mẫu Kubernetes `Secret` (nên dùng External Secrets / Vault / KMS trên môi trường thực tế) |
| [`.env.example`](./.env.example) | Mẫu biến môi trường có chú thích, chỉ dùng giá trị giữ chỗ |
| [`test/gateway.test.mjs`](./test/gateway.test.mjs) | Bộ kiểm thử offline `node:test` cho bảo mật, SSRF, SSE, healthcheck và OTLP |

## Khởi chạy nhanh

### 1. Chạy cục bộ bằng Node.js 22+

```bash
cd examples/mcp-proxy-docker
export DOS_API_KEY="<KHOA_API_DOS_CUA_BAN>"
# Tùy chọn: yêu cầu client nội bộ gửi bearer token riêng khi gọi gateway
export MCP_GATEWAY_AUTH_TOKEN="<TOKEN_NOI_BO_TUY_CHON>"
node src/gateway.mjs
```

Kiểm tra trạng thái hoạt động:

```bash
curl -s http://127.0.0.1:8080/healthz
curl -s http://127.0.0.1:8080/readyz
```

### 2. Chạy bằng Docker Compose

```bash
cd examples/mcp-proxy-docker
export DOS_API_KEY="<KHOA_API_DOS_CUA_BAN>"
docker compose up -d --build
docker compose ps
```

> **Mẹo bảo mật doanh nghiệp:** Ưu tiên gắn tệp bí mật (`DOS_API_KEY_FILE=/run/secrets/dos_api_key`) qua Docker Secrets thay vì truyền biến môi trường trên máy chủ dùng chung.

### 3. Triển khai trên Kubernetes

```bash
kubectl create namespace dos-law-gateway
# Khởi tạo Secret qua hệ thống quản lý bí mật hoặc dòng lệnh (không bao giờ commit khóa thật lên Git)
kubectl -n dos-law-gateway create secret generic dos-law-mcp-secrets \
  --from-literal=DOS_API_KEY="<KHOA_API_DOS_CUA_BAN>"

kubectl apply -f examples/mcp-proxy-docker/k8s/deployment.yaml
kubectl apply -f examples/mcp-proxy-docker/k8s/service.yaml
kubectl apply -f examples/mcp-proxy-docker/k8s/networkpolicy.yaml
```

> **Ghim tên miền egress (FQDN):** `NetworkPolicy` chuẩn của Kubernetes hoạt động ở tầng L3/L4 (`k8s/networkpolicy.yaml` chặn RFC1918, CGNAT, loopback và metadata `169.254.0.0/16`, trong khi `src/gateway.mjs` ghim cứng `https://api.dos.ai/mcp/law` ở tầng ứng dụng). Trên cụm dùng Cilium hoặc Calico Enterprise, hãy bổ sung chính sách FQDN giới hạn đúng `api.dos.ai`.

### 4. Kết nối MCP Client nội bộ tới Gateway

Mọi MCP client chuẩn Streamable HTTP `2025-03-26` (Claude Code, Cursor, Windsurf, VS Code, Cline, Cherry Studio, Codex CLI hoặc AI agent nội bộ) đều kết nối tới gateway nội bộ mà không cần nắm giữ `DOS_API_KEY`. Ví dụ cho Claude Code / Cursor (`"type": "http"`; dùng `"type": "streamableHttp"` cho Cline / Roo Code / Cherry Studio, hoặc xem [`mcp/configs/`](../../mcp/configs/) cho định dạng riêng của từng IDE như khối `servers` của VS Code):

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

Bên trong Kubernetes, các pod được gắn nhãn `dos.ai/mcp-client: "allowed"` trong namespace gắn nhãn `dos.ai/mcp-client-namespace: "allowed"` kết nối qua `http://dos-law-mcp-gateway.dos-law-gateway.svc.cluster.local:8080/mcp` (hoặc qua service mesh mTLS nội bộ).

## Chạy kiểm thử offline

Chạy bộ kiểm thử đơn vị và bảo mật hoàn toàn offline (không kết nối mạng ngoài, không cần `npm install`):

```bash
node --test test/*.test.mjs
```

## Miễn trừ trách nhiệm

Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
