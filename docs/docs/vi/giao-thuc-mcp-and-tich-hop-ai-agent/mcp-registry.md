# Official MCP Registry & Xác minh Namespace

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../../../mcp-registry.md)

Tài liệu này hướng dẫn cách `DOS/Luat` kiểm tra [`server.json`](../../../../server.json) theo đặc tả **Official MCP Registry (`registry.modelcontextprotocol.io`)** phiên bản `2025-12-11`, cách cấu hình xác minh quyền sở hữu namespace (`ai.dos/law` qua DNS TXT hoặc `io.github.DOS/luat` qua GitHub OIDC), và cách chạy workflow ở chế độ dry-run so với publish thật qua GitHub Actions.

***

## 1. Manifest Registry (`server.json`) & Các bất biến hợp đồng

Tệp [`server.json`](../../../../server.json) ở thư mục gốc mô tả máy chủ **DOS Legal Core** cho cả kết nối Streamable HTTP từ xa lẫn cầu nối stdio cục bộ qua `@dos.ai/law`:

| Trường                                                         | Giá trị / Hợp đồng bắt buộc                                                                                                    | Ghi chú                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `$schema`                                                      | `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`                                                 | JSON Schema `2025-12-11` của Official MCP Registry                                                                      |
| `name`                                                         | `ai.dos/law` _(hoặc `io.github.DOS/luat` khi dùng GitHub OIDC không cần DNS)_                                                  | Định dạng reverse-DNS `<namespace>/<server>` có đúng 1 dấu `/`                                                          |
| `version` & `packages[0].version`                              | Khớp tuyệt đối với `sdks/typescript/package.json` & `sdks/python/pyproject.toml`                                               | Phải là SemVer cụ thể (không dùng `latest` hay dải phiên bản)                                                           |
| `repository`                                                   | `url`: `https://github.com/DOS/Luat`, `source`: `github`, `id`: `"1490171432"`                                                 | Mã định danh bất biến của GitHub repo                                                                                   |
| `remotes[0]`                                                   | `type`: `streamable-http`, `url`: `https://api.dos.ai/mcp/law`                                                                 | Header bắt buộc gồm `Authorization` dạng template bí mật (`Bearer {dos_api_key}`) và `MCP-Protocol-Version: 2025-03-26` |
| `packages[0]`                                                  | `registryType`: `npm`, `registryBaseUrl`: `https://registry.npmjs.org`, `identifier`: `@dos.ai/law`, `transport.type`: `stdio` | Dùng `DOS_API_KEY` (`isSecret: true`, placeholder `dos_sk_...`) và lệnh `dos-law-check mcp-proxy`                       |
| `_meta["io.modelcontextprotocol.registry/publisher-provided"]` | `protocolVersion: "2025-03-26"`, JSON rút gọn `<= 4096` byte                                                                   | Official Registry chỉ giữ lại duy nhất khóa `publisher-provided` trong `_meta`                                          |

***

## 2. Kiểm tra ngoại tuyến (Offline Validation) & Unit Test

Chạy bộ kiểm tra hợp đồng ngoại tuyến (Node.js 22+, 0 thư viện ngoài, 0 gọi mạng) và unit test cục bộ trước khi mở PR hoặc publish:

```bash
# 1. Kiểm tra ngoại tuyến dạng văn bản (hợp đồng chuẩn ai.dos/law)
node scripts/validate-mcp-registry.mjs

# 1b. Cho phép cả namespace GitHub OIDC không cần DNS (io.github.DOS/luat)
node scripts/validate-mcp-registry.mjs --allow-github-namespace

# 1c. Bắt buộc có "mcpName" trong sdks/typescript/package.json (được bật tự động khi live publish)
node scripts/validate-mcp-registry.mjs --allow-github-namespace --require-mcp-name

# 2. Xuất báo cáo JSON chuẩn hóa
node scripts/validate-mcp-registry.mjs --json

# 3. Chạy unit test ngoại tuyến (kiểm tra server.json & độ an toàn workflow YAML)
node --test tests/mcp-registry.test.mjs

# 4. Kiểm tra toàn bộ spec & ranh giới Closed-Core của repository
node scripts/validate-specs.mjs
node scripts/build-docs-site.mjs --check
```

### Mã thoát (Exit Codes) của `scripts/validate-mcp-registry.mjs`

| Mã thoát | Ý nghĩa                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------- |
| `0`      | Đạt toàn bộ kiểm tra schema `2025-12-11`, đồng bộ phiên bản đa SDK, giao thức và vệ sinh bí mật     |
| `1`      | Vi phạm hợp đồng manifest, lệch phiên bản, còn tên miền cũ, lộ bí mật hoặc vượt giới hạn kích thước |
| `2`      | Sai tham số dòng lệnh, thiếu tệp bắt buộc hoặc lỗi cú pháp JSON/TOML                                |

Khi cài đặt CLI `mcp-publisher` cục bộ, bạn cũng có thể kiểm tra trực tiếp với API `/v0/validate` của Official Registry mà không publish:

```bash
mcp-publisher validate server.json
```

***

## 3. Lựa chọn Namespace & Phương thức Xác minh

Official MCP Registry yêu cầu chứng minh quyền sở hữu namespace trước khi cho phép đăng ký server:

| Namespace                                           | Phương thức xác thực                      | Cần GitHub Secret?              | Cần bản ghi DNS?               | Phù hợp khi                                                |
| --------------------------------------------------- | ----------------------------------------- | ------------------------------- | ------------------------------ | ---------------------------------------------------------- |
| **`ai.dos/law`** _(cấu hình hiện tại)_              | `mcp-publisher login dns --domain dos.ai` | Có (`MCP_PRIVATE_KEY`)          | Có (DNS TXT tại apex `dos.ai`) | Dùng định danh thương hiệu chính thức `ai.dos/law`         |
| **`io.github.DOS/luat`** _(lựa chọn không cần DNS)_ | `mcp-publisher login github-oidc`         | **Không** (token OIDC ngắn hạn) | **Không**                      | Publish tự động không cần secret hay DNS từ GitHub Actions |

### Phương án A: `ai.dos/law` qua xác minh DNS TXT trên `dos.ai`

[`server.json`](../../../../server.json) hiện khai báo `"name": "ai.dos/law"`. Để publish dưới namespace `ai.dos/*`, bạn cần chứng minh quyền sở hữu tên miền `dos.ai`:

1.  **Tạo cặp khóa Ed25519** (yêu cầu OpenSSL 3.0+; trên macOS dùng OpenSSL cài qua Homebrew như `/opt/homebrew/opt/openssl@3/bin/openssl` thay cho LibreSSL mặc định):

    ```bash
    openssl genpkey -algorithm Ed25519 -out dos-mcp-key.pem
    PUBLIC_KEY="$(openssl pkey -in dos-mcp-key.pem -pubout -outform DER | tail -c 32 | base64)"
    echo "dos.ai. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
    ```
2. **Thêm bản ghi TXT tại tên miền gốc (apex) `dos.ai`:**
   * Đặt bản ghi `TXT` trực tiếp tại **apex** (`dos.ai` / `@`), **tuyệt đối không** đặt dưới selector như `_mcp-auth.dos.ai` hay `_mcp-registry.dos.ai`.
   * Giá trị bản ghi: `v=MCPv1; k=ed25519; p=<BASE64_PUBLIC_KEY>`.
   *   Kiểm tra DNS đã lan truyền:

       ```bash
       dig TXT dos.ai +short
       ```
3. **Lưu khóa bí mật dạng hex (64 ký tự) vào GitHub Actions Secret:**
   *   Trích xuất khóa bí mật hex (không bao giờ commit `dos-mcp-key.pem` hay chuỗi hex lên Git; xóa tệp khóa cục bộ sau khi lưu xong):

       ```bash
       openssl pkey -in dos-mcp-key.pem -noout -text | sed -n '/priv:/,/pub:/p' | sed '1d;$d' | tr -d ' :\n'
       ```
   * Vào **Settings -> Environments -> `mcp-registry-publish` -> Environment secrets** của repo `DOS/Luat`, tạo secret **`MCP_PRIVATE_KEY`** (giới hạn environment **`mcp-registry-publish`** chỉ cho nhánh `main` và bật yêu cầu người duyệt; job `publish` trong `.github/workflows/mcp-registry-publish.yml` gắn trực tiếp với `environment: mcp-registry-publish` và `github.ref == 'refs/heads/main'`).
   *   Khi chạy, workflow `.github/workflows/mcp-registry-publish.yml` truyền `MCP_PRIVATE_KEY` qua biến môi trường cho lệnh:

       ```bash
       mcp-publisher login dns --domain dos.ai
       ```

> **Phương án HTTP thay thế DNS:** Nếu không muốn dùng bản ghi DNS TXT, `mcp-publisher login http --domain dos.ai` sẽ đọc tệp văn bản thuần tại `https://dos.ai/.well-known/mcp-registry-auth` (`200 OK`, nội dung `v=MCPv1; k=ed25519; p=<BASE64_PUBLIC_KEY>`, không chuyển hướng 3xx, truy cập được từ Google Cloud).

### Phương án B: `io.github.DOS/luat` qua GitHub OIDC (Không cần DNS)

Nếu muốn **không cần cấu hình DNS và không cần lưu secret dài hạn**, hãy dùng namespace tổ chức GitHub **`io.github.DOS/luat`**:

1. **Cách OIDC hoạt động:** Với quyền `permissions: { id-token: write, contents: read }`, workflow `.github/workflows/mcp-registry-publish.yml` gọi `mcp-publisher login github-oidc` để đổi token OIDC ngắn hạn của GitHub Actions (`aud=https://registry.modelcontextprotocol.io`) gắn chặt với repo `DOS/Luat`.
2. **Lưu ý với CLI tương tác:** Lệnh `mcp-publisher login github` (device flow qua trình duyệt) hiện chỉ cấp quyền cho namespace cá nhân `io.github.<username>/*` và chưa đọc được quyền sở hữu tổ chức (issue `#1468` phía upstream). Với `io.github.DOS/*`, luôn dùng **`github-oidc`** trong GitHub Actions (hoặc PAT có quyền `read:org` qua `--token` khi chạy khẩn cấp bằng tay).
3. **Các bước cần đổi nếu chuyển từ `ai.dos/law` sang `io.github.DOS/luat`:**
   * Cập nhật `"name"` trong `server.json` (cùng `scripts/validate-specs.mjs` / tài liệu đang kỳ vọng `ai.dos/law`; riêng `scripts/validate-mcp-registry.mjs` chấp nhận `io.github.DOS/luat` khi truyền cờ `--allow-github-namespace` như trong `.github/workflows/mcp-registry-publish.yml`) thành `"io.github.DOS/luat"`.
   * Cập nhật `"mcpName"` trong `sdks/typescript/package.json` thành `"io.github.DOS/luat"` và publish gói `@dos.ai/law` lên npm trước khi chạy workflow.

***

## 4. Điều kiện tiên quyết: Xác minh quyền sở hữu gói npm (`@dos.ai/law`)

Vì `server.json` tham chiếu gói npm `@dos.ai/law`, Official MCP Registry sẽ kiểm tra trực tiếp trên `https://registry.npmjs.org` khi chạy `mcp-publisher publish`:

1. **Gói `@dos.ai/law` đã được publish trên npm** ở đúng phiên bản ghi trong `server.json` (`0.8.0`).
2.  **Tệp `package.json` của gói npm có trường `"mcpName"`** khớp chính xác với `"name"` trong `server.json`:

    ```json
    {
      "name": "@dos.ai/law",
      "version": "0.8.0",
      "mcpName": "ai.dos/law"
    }
    ```

> **Lưu ý:** [`sdks/typescript/package.json`](../../../../sdks/typescript/package.json) đã khai báo `"mcpName": "ai.dos/law"` (được kiểm tra bắt buộc trong CI qua `--require-mcp-name`). Hãy đảm bảo phiên bản `@dos.ai/law@0.8.0` (có `"mcpName"`) đã được publish lên npm trước khi chạy live publish để `.github/workflows/mcp-registry-publish.yml` không chặn sớm trước khi dùng token OIDC/registry.

***

## 5. Bật `ENABLE_MCP_REGISTRY_PUBLISH` & Chạy Dry-Run vs. Live Publish

Workflow [`.github/workflows/mcp-registry-publish.yml`](../../../../.github/workflows/mcp-registry-publish.yml) tuân thủ nguyên tắc **opt-in tuyệt đối**:

* **Kích hoạt:** Chỉ hỗ trợ `workflow_dispatch` thủ công (không bao giờ tự chạy trên `push` hay `pull_request`).
* **Mặc định an toàn:** Tham số `dry_run` mặc định là `true`.
* **Cổng khóa 2 lớp + nhánh `main` cho live publish:** Job `publish` gắn với environment `mcp-registry-publish` và chỉ chạy trên nhánh `main` khi **tất cả** điều kiện đúng: `inputs.dry_run == false && vars.ENABLE_MCP_REGISTRY_PUBLISH == 'true' && github.ref == 'refs/heads/main'`.
* **Xác thực chuỗi cung ứng:** Tải `mcp-publisher` phiên bản ghim cứng `v1.8.34` và kiểm tra mã băm SHA-256 bằng `sha256sum -c -` trước khi chạy.

### Bước 1: Chạy Dry-Run (An toàn mọi lúc)

Trên GitHub UI (**Actions -> Publish to Official MCP Registry -> Run workflow**, giữ nguyên `dry_run` được chọn) hoặc qua `gh` CLI:

```bash
gh workflow run mcp-registry-publish.yml --repo DOS/Luat --ref main -f dry_run=true
```

Bước này chạy `node scripts/validate-mcp-registry.mjs` và `node --test tests/mcp-registry.test.mjs` với quyền chỉ đọc (`contents: read`) và bỏ qua hoàn toàn job `publish`.

### Bước 2: Bật biến Repository & Cấu hình Xác thực

1. Vào **Settings -> Secrets and variables -> Actions -> Variables** trên `DOS/Luat` và tạo biến:
   * **`ENABLE_MCP_REGISTRY_PUBLISH`** = `true` _(Hoặc qua CLI: `gh variable set ENABLE_MCP_REGISTRY_PUBLISH --body "true" --repo DOS/Luat`)_
2. Đảm bảo phương thức xác thực khớp với `server.json`:
   * Với `ai.dos/law`: đã cấu hình bản ghi TXT trên apex `dos.ai` và lưu `MCP_PRIVATE_KEY` trong secret của GitHub Environment **`mcp-registry-publish`** (giới hạn nhánh `main`).
   * Với `io.github.DOS/luat`: không cần secret (`github-oidc` dùng `id-token: write` trong environment `mcp-registry-publish`).
3. Xác nhận phiên bản `@dos.ai/law` tương ứng đã được publish lên `https://registry.npmjs.org` kèm `"mcpName"` khớp với `server.json`.

### Bước 3: Kích hoạt Live Publish

Trên GitHub UI (bỏ chọn **`dry_run`**) hoặc qua `gh` CLI:

```bash
gh workflow run mcp-registry-publish.yml --repo DOS/Luat --ref main -f dry_run=false
```

### Bước 4: Xác minh bản ghi đã niêm yết trên Registry

Sau khi workflow hoàn tất, truy vấn Official MCP Registry API để kiểm tra:

```bash
curl -fsSL "https://registry.modelcontextprotocol.io/v0.1/servers/ai.dos%2Flaw/versions/latest"
# Hoặc tìm kiếm theo danh sách:
curl -fsSL "https://registry.modelcontextprotocol.io/v0.1/servers?search=ai.dos/law&version=latest"
```

Nếu quá trình phản hồi bị ngắt mạng sau khi registry đã ghi nhận phiên bản đó, có thể chạy lại `mcp-publisher publish --skip-existing server.json` với cùng payload; nếu thay đổi nội dung manifest, hãy tăng phiên bản đồng bộ ở SDK và `server.json` trước khi publish lại.
