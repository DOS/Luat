# Kiểm thử Hợp đồng (Contract Testing), Phát hiện Trôi Schema & Tự động hóa CI

DOS/Luat cung cấp **bộ công cụ kiểm thử hợp đồng không phụ thuộc ngoài (zero-dependency)** giúp tự động xác minh sự đồng bộ giữa đặc tả OpenAPI 3.1.0 (`docs/openapi-v1.yaml`), manifest công cụ MCP 2025-03-26 (`mcp/tools.json`), bộ JSON Schema (`specs/`), **cả 7 SDK chính thức & 7 CLI `dos-law-check`**, và các môi trường DOS Gateway thực tế (`https://api.dos.ai` và `https://beta-api.dos.ai`).

---

## 1. Ma trận Kiểm thử Hợp đồng & Smoke Trực tiếp (`scripts/smoke-live-contract.mjs`)

`scripts/smoke-live-contract.mjs` kiểm tra trực tiếp sự khớp nối giữa REST OpenAPI (**32 thao tác trên 32 đường dẫn** trong `docs/openapi-v1.yaml`) và Streamable HTTP MCP (**20 công cụ** trong `mcp/tools.json`).

### Tính năng chính

- **Kiểm tra đơn mục tiêu & Ma trận đa môi trường:** Hỗ trợ kiểm tra một gateway (`--base-url` / `--mcp-url`), đồng thời cả Production và Beta (`--env-matrix prod,beta`), hoặc danh sách mục tiêu JSON tùy chỉnh (`--targets`).
- **Thăm dò REST chỉ đọc chuyên sâu (`--deep`, bật mặc định ở chế độ ma trận):**
  - Kiểm tra phản hồi `/catalog` khi `degraded: true` phải kèm header `Cache-Control: no-store`.
  - Kiểm tra truy vấn `q` vượt quá 160 ký tự trên `/catalog` trả về mã lỗi xác thực `400` hợp lệ.
  - Kiểm tra kết quả `/case-law` luôn dẫn nguồn chính thức `https://anle.toaan.gov.vn/`.
  - Kiểm tra đường dẫn tải `.docx` của `/templates` và xác thực `EvidencePack` có đủ 6 trường bắt buộc (`query_as_of_date`, `answer_mode`, `confidence`, `evidence`, `wiki_context`, `warnings`).
- **Thăm dò MCP chỉ đọc an toàn (`--deep-mcp`, bật mặc định ở chế độ ma trận):**
  - Chạy tối đa **6 lệnh `tools/call` chỉ đọc**: `search_laws`, `check_effectiveness`, `search_precedents`, `search_templates`, `get_wiki_topic` và `get_recent_changes`.
  - **Cơ chế chặn cứng an toàn:** Từ chối tuyệt đối mọi công cụ ghi/thay đổi trạng thái như `subscribe_changes`, kể cả khi bị chèn vào danh sách thăm dò.
- **Ẩn bí mật tự động & Xuất báo cáo:** Tự động che `DOS_API_KEY`, khóa `dos_sk_*` và header `Bearer` trên stdout, stderr, JSON (`--json`), Markdown (`--markdown`) và `GITHUB_STEP_SUMMARY`.

### Ví dụ sử dụng

```bash
# Tự kiểm tra đặc tả ngoại tuyến (không gọi mạng)
node scripts/smoke-live-contract.mjs --offline

# Kiểm tra Production gateway (đơn mục tiêu, xuất Markdown)
DOS_API_KEY="dos_sk_..." node scripts/smoke-live-contract.mjs \
  --base-url https://api.dos.ai/v1/law \
  --mcp-url https://api.dos.ai/mcp/law \
  --deep --deep-mcp --markdown

# Kiểm tra đồng thời ma trận Production + Beta
DOS_API_KEY="dos_sk_..." node scripts/smoke-live-contract.mjs \
  --env-matrix prod,beta \
  --markdown
```

---

## 2. Bộ Phát hiện Trôi Schema Tự động (`scripts/detect-schema-drift.mjs`)

`scripts/detect-schema-drift.mjs` phát hiện sai lệch phá vỡ (*breaking drift*) và sai lệch bổ sung (*additive drift*) theo 3 chế độ:

| Chế độ | Cờ CLI | Phạm vi kiểm tra |
|---|---|---|
| **Chế độ 1: Nhất quán nội bộ 4 chiều** | `--internal` | Đối chiếu chéo `docs/openapi-v1.yaml` (32 đường dẫn / 32 thao tác), `mcp/tools.json` (20 công cụ), `specs/*.schema.json` (13 mã lỗi `LawErrorCode`, 64 mã tỉnh `VietnamProvinceCode`, giới hạn `CATALOG_QUERY_MAX_LENGTH = 160`, 6 trường bắt buộc của `EvidencePack`) và `scripts/build-docs-site.mjs`. |
| **Chế độ 2: Đối chiếu Gateway trực tiếp** | `--live-openapi <url>` & `--live-mcp <url>` | So sánh OpenAPI JSON trực tiếp và danh sách MCP `2025-03-26` `tools/list` với `docs/openapi-v1.yaml` và `mcp/tools.json`. Chỉ cho phép `https://api.dos.ai`, `https://beta-api.dos.ai` hoặc địa chỉ loopback. |
| **Chế độ 3: Đối chiếu Go Policy thượng nguồn** | `--upstream-policy <path>` | Đọc chỉ đọc tệp `policy.go` của Go gateway cục bộ (ví dụ từ thư mục `DOS/DOS.AI` cùng cấp) để đối chiếu với `docs/openapi-v1.yaml` nhằm phát hiện sớm route thiếu tài liệu hoặc chưa định tuyến trước khi triển khai. |

### Mã thoát (Exit Codes) & Cờ nghiêm ngặt

- `--fail-on-drift`: Trả về `1` khi có bất kỳ drift nào (breaking hoặc additive), trả về `0` nếu sạch.
- `--strict-breaking`: Trả về `1` nếu có breaking drift, `3` nếu chỉ có additive drift, `0` nếu sạch.
- Mã thoát `2`: Tham số CLI không hợp lệ hoặc URL ngoài danh sách cho phép.

### Ví dụ sử dụng

```bash
# Chế độ 1: Kiểm tra nhất quán nội bộ 4 chiều ngoại tuyến (chạy trên CI)
node scripts/detect-schema-drift.mjs --internal --fail-on-drift --markdown

# Chế độ 2: Kiểm tra trôi schema trực tiếp trên Beta gateway
DOS_API_KEY="dos_sk_..." node scripts/detect-schema-drift.mjs \
  --live-openapi https://beta-api.dos.ai/v1/law/openapi.json \
  --live-mcp https://beta-api.dos.ai/mcp/law \
  --strict-breaking --markdown

# Chế độ 3: Đối chiếu chỉ đọc tệp policy.go thượng nguồn (kho DOS/DOS.AI cục bộ)
node scripts/detect-schema-drift.mjs \
  --upstream-policy ../DOS.AI/apps/gateway/policy.go \
  --fail-on-drift --markdown
```

---

## 3. Bộ Kiểm toán Ma trận Hợp đồng 7 SDK & 7 CLI (`scripts/verify-sdk-contract-matrix.mjs`)

`scripts/verify-sdk-contract-matrix.mjs` kiểm toán toàn bộ **7 SDK chính thức không phụ thuộc ngoài** (TypeScript, Python, Go, PHP, .NET, Java/Kotlin, Rust) cùng **7 CLI `dos-law-check`** theo `docs/openapi-v1.yaml` và `mcp/tools.json`.

### 7 hạng mục kiểm toán bắt buộc

1. **13 nhóm endpoint REST chuẩn:** `/search`, `/catalog`, `/as-of`, `/case-law`, `/templates`, `/compliance/impact`, `/risk/lookup`, `/risk/invoice-check`, `/risk/watchlist`, `/risk/corrections`, `/watch/subscriptions`, `/annotations`, `/entitlements`.
2. **Đủ 20 công cụ MCP:** Khớp 100% tên công cụ trong `mcp/tools.json`.
3. **Giới hạn truy vấn danh mục:** Hằng số `CATALOG_QUERY_MAX_LENGTH = 160` (hoặc tương đương theo ngôn ngữ) đồng nhất trên cả 7 SDK.
4. **Hàm nhận diện Văn bản hợp nhất (VBHN):** Xuất hàm trợ giúp phân biệt VBHN trên cả 7 SDK.
5. **3 Header bảo mật Webhook:** `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature`.
6. **URL gốc chuẩn & vệ sinh tên miền:** Mặc định `https://api.dos.ai/v1/law` và `https://api.dos.ai/mcp/law`, không còn tham chiếu tên miền cũ.
7. **Đủ 4 lệnh phụ CLI trên cả 7/7 SDK:** `doctor`, `mcp-test`, `templates`, `catalog`.

```bash
# Chạy kiểm toán ma trận hợp đồng 7 SDK & 7 CLI
node scripts/verify-sdk-contract-matrix.mjs --check --markdown
```

---

## 4. Workflow GitHub Actions được Gia cố Bảo mật

Hai workflow chuyên trách tự động hóa việc kiểm thử hằng ngày và theo yêu cầu, song song với cổng kiểm tra PR `validate-specs` trong `.github/workflows/ci.yml`:

| Workflow | Lịch chạy | Tham số `workflow_dispatch` | Bước ngoại tuyến (luôn chạy) | Bước trực tiếp (Live) |
|---|---|---|---|---|
| **`.github/workflows/contract-smoke.yml`** | Hằng ngày `02:00 UTC` | `base_url`, `mcp_url`, `env_matrix` (`single` \| `both`) | `smoke-live-contract.test.mjs`, `detect-schema-drift.mjs --internal`, `verify-sdk-contract-matrix.mjs --check` | `smoke-live-contract.mjs` (đơn mục tiêu hoặc `--env-matrix prod,beta`) |
| **`.github/workflows/schema-drift.yml`** | Hằng ngày `02:30 UTC` | `target_env` (`prod` \| `beta`) | `schema-drift-detector.test.mjs`, `detect-schema-drift.mjs --internal --markdown` | `detect-schema-drift.mjs --live-openapi ... --live-mcp ... --fail-on-drift` |

### Nguyên tắc gia cố bảo mật (được kiểm thử bởi `tests/contract-workflows.test.mjs`)

- **Quyền tối thiểu:** `permissions: contents: read` ở cả cấp workflow và cấp job; không cấp `id-token`, `issues` và cấm dùng `pull_request_target`.
- **Ghim chuỗi cung ứng bằng SHA 40 ký tự:** Mọi `uses:` đều ghim theo commit SHA 40 ký tự; `actions/checkout` bắt buộc `persist-credentials: false`.
- **Không nội suy `${{` trong `run:`:** Toàn bộ tham số đầu vào và secret chỉ truyền qua `env:`.
- **Danh sách tên miền nghiêm ngặt:** Chỉ chấp nhận `https://api.dos.ai` và `https://beta-api.dos.ai` (không cổng tùy chỉnh, không userinfo).
- **Cổng bảo vệ lịch chạy Production:** Các lượt kiểm tra Production theo lịch được chặn an toàn cho tới khi bật biến kho lưu trữ `ENABLE_LIVE_CONTRACT_SMOKE=true`; secret `DOS_SMOKE_API_KEY` chỉ truyền qua `env: DOS_API_KEY` và không bao giờ bị in ra log.

---

## Tài liệu liên quan

- [Giám sát Production, OpenTelemetry & SLO](observability.md)
- [Pre-commit Hook kiểm toán trích dẫn](pre-commit.md)
- [Hướng dẫn Phát hành Đa Registry](PUBLISHING.md)
