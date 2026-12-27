# Hướng dẫn Phát hành Đa Registry (Multi-Registry Publishing Guide)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../PUBLISHING.md)

Tài liệu này hướng dẫn chi tiết các bước thiết lập một lần, cấu hình OIDC / secret, GitHub Environment, biến bật tùy chọn (opt-in repository variables) và quy trình phát hành cho toàn bộ **9 kênh phân phối** của `DOS/Luat` (**8 registry gói SDK + Official MCP Registry**).

Mọi job phát hành tự động trong [`.github/workflows/release.yml`](../../.github/workflows/release.yml) và [`.github/workflows/mcp-registry-publish.yml`](../../.github/workflows/mcp-registry-publish.yml) đều **tắt theo mặc định (strictly opt-in)** và ưu tiên **OIDC Trusted Publishing không cần secret dài hạn** ở mọi registry có hỗ trợ.

> **Ghi chú trạng thái triển khai:** Cả 9 kênh đều đã được nối vào workflow: Kênh 1–2 (`npm`, `PyPI`) và Kênh 4–8 (`NuGet.org`, `crates.io`, `Maven Central Portal`, `Packagist`, `RubyGems.org`) là các job opt-in trong `.github/workflows/release.yml`, Kênh 3 (`Go Module Proxy`) chạy theo tag (`sdks/go/v<ver>`) và Kênh 9 (`Official MCP Registry`) nằm trong `.github/workflows/mcp-registry-publish.yml`. Lưu ý `publish-npm` và `publish-pypi` trong `release.yml` hiện chưa khai báo `environment:` (xem mục §3.1–3.2 trước khi điền tên environment vào Trusted Publisher), trong khi `publish-nuget`, `publish-crates`, `publish-maven`, `publish-packagist` và `publish-rubygems` đã gắn trực tiếp vào GitHub Environment riêng.

---

## 1. Bảng tổng hợp 9 kênh phát hành

| # | Kênh | Gói / Định danh | Thư mục nguồn | Trạng thái | Phương thức xác thực | GitHub Environment mục tiêu | Biến repo opt-in | Secret / Biến bổ sung |
|---|---|---|---|---|---|---|---|---|
| 1 | **npm** | `@dos.ai/law` | `sdks/typescript` | Đã nối `release.yml` *(chờ gắn env)* | OIDC Trusted Publishing không cần token (`npm >= 11.5.1`) | `npm-publish` | `ENABLE_REGISTRY_PUBLISH=true` | Không cần (OIDC) |
| 2 | **PyPI** | `dos-law` | `sdks/python` | Đã nối `release.yml` *(chờ gắn env)* | OIDC Trusted Publishing không cần token (`pypa/gh-action-pypi-publish@release/v1`) | `pypi-publish` | `ENABLE_REGISTRY_PUBLISH=true` | Không cần (OIDC) |
| 3 | **Go Module Proxy** | `github.com/DOS/Luat/sdks/go` | `sdks/go` | Hoạt động (theo tag) | Git tag `sdks/go/v<ver>` (VCS công khai) | Không cần | Không cần (theo tag) | Không cần |
| 4 | **NuGet.org** | `Dos.Law` | `sdks/dotnet` | Đã nối `release.yml` | OIDC không cần token (`NuGet/login@v1`) hoặc API key dự phòng | `nuget-publish` | `ENABLE_NUGET_PUBLISH=true` | `NUGET_USER` (biến, cho OIDC) hoặc `NUGET_API_KEY` (secret dự phòng) |
| 5 | **crates.io** | `dos-law` | `sdks/rust` | Đã nối `release.yml` | OIDC không cần token (`rust-lang/crates-io-auth-action@v1`) hoặc token dự phòng | `crates-publish` | `ENABLE_CRATES_PUBLISH=true` | Không cần cho OIDC, hoặc `CARGO_REGISTRY_TOKEN` (secret dự phòng) |
| 6 | **Maven Central Portal** | `ai.dos:dos-law` | `sdks/java` | Đã nối `release.yml` | Central Portal User Token + ký GPG | `maven-central-publish` | `ENABLE_MAVEN_PUBLISH=true` | `MAVEN_CENTRAL_USERNAME`, `MAVEN_CENTRAL_PASSWORD`, `MAVEN_GPG_PRIVATE_KEY`, `MAVEN_GPG_PASSPHRASE` |
| 7 | **Packagist** | `dos-ai/law` | `sdks/php` | Đã nối `release.yml` | `git subtree split --prefix=sdks/php` sang repo mirror + webhook | `packagist-publish` | `ENABLE_PACKAGIST_PUBLISH=true` | `PACKAGIST_SPLIT_REPO` (biến), `PACKAGIST_MIRROR_TOKEN` (secret), tùy chọn `PACKAGIST_USERNAME`/`PACKAGIST_API_TOKEN` |
| 8 | **RubyGems.org** | `dos-law` | `sdks/ruby` | Đã nối `release.yml` | OIDC không cần token (`rubygems/configure-rubygems-credentials@v1`) hoặc API key dự phòng | `rubygems-publish` | `ENABLE_RUBYGEMS_PUBLISH=true` | Không cần cho OIDC, hoặc `RUBYGEMS_API_KEY` (secret dự phòng) |
| 9 | **Official MCP Registry** | `ai.dos/law` | `server.json` | Đã nối `mcp-registry-publish.yml` | DNS Ed25519 TXT tại apex `dos.ai` + `mcp-registry-publish.yml` | `mcp-registry-publish` | `ENABLE_MCP_REGISTRY_PUBLISH=true` | `MCP_PRIVATE_KEY` (secret; không cần nếu dùng OIDC `io.github.DOS/luat`) |

---

## 2. GitHub Environments & Nguyên tắc bảo mật cơ sở

Tạo sẵn các GitHub Environment tách biệt tại **`DOS/Luat` -> Settings -> Environments** khớp với hợp đồng workflow mục tiêu:

- `npm-publish`
- `pypi-publish`
- `nuget-publish`
- `crates-publish`
- `maven-central-publish`
- `packagist-publish`
- `rubygems-publish`
- `mcp-registry-publish` *(đã được gắn trực tiếp trong `.github/workflows/mcp-registry-publish.yml`)*

Quy tắc bảo vệ khuyến nghị cho từng environment:

1. **Giới hạn nhánh và tag triển khai (Deployment branches and tags):**
   - Với các job phát hành SDK theo tag (`release.yml`): chỉ cho phép mẫu tag `v*`.
   - Với `mcp-registry-publish` (`mcp-registry-publish.yml`): chỉ cho phép nhánh `main` (`refs/heads/main`).
2. **Người duyệt bắt buộc (Required reviewers):** Thêm tối thiểu một người duy trì repository để mọi lượt phát hành thật lên registry đều được phê duyệt rõ ràng (hoặc chỉ chạy tự động trên tag đã bảo vệ).
3. **Quyền tối thiểu (Least privilege):** Mỗi job chỉ khai báo `permissions` tối thiểu (`contents: read`, chỉ thêm `id-token: write` ở các job dùng OIDC). Không dùng chung secret dài hạn giữa các environment khác nhau.

> **Lưu ý quan trọng về đồng bộ Environment OIDC:** Trusted Publisher đối chiếu nghiêm ngặt trường `environment` trong JWT của GitHub Actions. Chỉ điền **Environment name** trên trang cấu hình Trusted Publisher của registry **sau khi** job tương ứng trong `.github/workflows/release.yml` đã khai báo `environment: <tên>`; nếu chưa khai báo thì để trống trường Environment để xác thực OIDC thành công.

---

## 3. Hướng dẫn thiết lập từng kênh

### 3.1 npm (`@dos.ai/law`)

- **Manifest:** [`sdks/typescript/package.json`](../../sdks/typescript/package.json) (`"name": "@dos.ai/law"`, `"mcpName": "ai.dos/law"`, `"publishConfig": { "access": "public" }`).
- **Job workflow:** `publish-npm` trong [`.github/workflows/release.yml`](../../.github/workflows/release.yml) *(đã nối sẵn)*.
- **Xác thực:** OIDC Trusted Publishing không cần token (`permissions: { id-token: write, contents: read }`, `NODE_AUTH_TOKEN: ""`, `npm >= 11.5.1`, `npm publish --provenance --access public`).
- **Environment mục tiêu:** `npm-publish` *(để trống trên npm Trusted Publisher cho đến khi `environment: npm-publish` được thêm vào `publish-npm` trong `release.yml`)*
- **Biến opt-in:** `ENABLE_REGISTRY_PUBLISH=true`

**Thiết lập một lần:**

1. Đảm bảo scope `@dos.ai` đã tồn tại trên [npmjs.com](https://www.npmjs.com/) và đã khởi tạo gói `@dos.ai/law` (nếu cấu hình Trusted Publisher lần đầu).
2. Vào **Settings -> Publishing access / Trusted Publisher** của gói trên npm, thêm GitHub Actions publisher:
   - **Organization / Owner:** `DOS`
   - **Repository:** `Luat`
   - **Workflow filename:** `release.yml`
   - **Environment name:** *(để trống với `release.yml` hiện tại; điền `npm-publish` sau khi `publish-npm` khai báo `environment: npm-publish`)*
3. Bật biến repository:
   ```bash
   gh variable set ENABLE_REGISTRY_PUBLISH --body "true" --repo DOS/Luat
   ```

> **Lưu ý:** Gói `@dos.ai/law` phải xuất hiện trên `https://registry.npmjs.org` kèm trường `"mcpName": "ai.dos/law"` **trước khi** phát hành lên Official MCP Registry (Kênh 9).

---

### 3.2 PyPI (`dos-law`)

- **Manifest:** [`sdks/python/pyproject.toml`](../../sdks/python/pyproject.toml) (`name = "dos-law"`, không phụ thuộc thư viện ngoài, `requires-python = ">=3.11"`).
- **Job workflow:** `publish-pypi` trong [`.github/workflows/release.yml`](../../.github/workflows/release.yml) dùng `pypa/gh-action-pypi-publish@release/v1` *(đã nối sẵn)*.
- **Xác thực:** OIDC Trusted Publishing không cần token (`permissions: { id-token: write, contents: read }`).
- **Environment mục tiêu:** `pypi-publish` *(để trống trên PyPI Trusted Publisher cho đến khi `environment: pypi-publish` được thêm vào `publish-pypi` trong `release.yml`)*
- **Biến opt-in:** `ENABLE_REGISTRY_PUBLISH=true`

**Thiết lập một lần:**

1. Đăng nhập [pypi.org](https://pypi.org/) -> **Your account -> Publishing -> Add a new pending publisher** (hoặc **Manage -> Publishing** nếu gói `dos-law` đã tồn tại):
   - **PyPI Project Name:** `dos-law`
   - **Owner:** `DOS`
   - **Repository name:** `Luat`
   - **Workflow name:** `release.yml`
   - **Environment name:** *(để trống với `release.yml` hiện tại; điền `pypi-publish` sau khi `publish-pypi` khai báo `environment: pypi-publish`)*
2. Đảm bảo đã bật biến repository `ENABLE_REGISTRY_PUBLISH=true` (dùng chung với npm).

---

### 3.3 Go Module Proxy (`github.com/DOS/Luat/sdks/go`)

- **Manifest:** [`sdks/go/go.mod`](../../sdks/go/go.mod) (`module github.com/DOS/Luat/sdks/go`, `go 1.22`, không phụ thuộc thư viện ngoài).
- **Xác thực:** Không cần (repository Git công khai + tag SemVer theo thư mục con).
- **Environment / Biến opt-in:** Không cần.

**Gắn tag phát hành & kích hoạt lập chỉ mục proxy:**

Go module nằm trong thư mục con của monorepo cần tag SemVer có tiền tố đường dẫn `sdks/go/v<ver>` song song với tag gốc `v<ver>`:

```bash
git tag -a sdks/go/v0.56.0 -m "Release Go SDK v0.56.0"
git push origin sdks/go/v0.56.0
```

Kích hoạt Go Module Proxy (`proxy.golang.org`) và `pkg.go.dev` lập chỉ mục ngay sau khi đẩy tag:

```bash
GOPROXY=https://proxy.golang.org go list -m github.com/DOS/Luat/sdks/go@v0.56.0
# Hoặc gọi trực tiếp qua HTTP (lưu ý quy tắc mã hóa chữ hoa của Go proxy: chữ hoa thành !<chữ thường>):
curl -fsSL "https://proxy.golang.org/github.com/!d!o!s/!luat/sdks/go/@v/v0.56.0.info"
```

---

### 3.4 NuGet.org (`Dos.Law`)

- **Manifest:** [`sdks/dotnet/src/Dos.Law/Dos.Law.csproj`](../../sdks/dotnet/src/Dos.Law/Dos.Law.csproj) (`PackageId: Dos.Law`, `TargetFramework: net8.0`, `PackageLicenseExpression: Apache-2.0`, không phụ thuộc thư viện bên thứ ba).
- **Trạng thái:** Hợp đồng workflow `release.yml` mục tiêu (có thể phát hành thủ công ngay).
- **Xác thực:** OIDC không cần token qua `NuGet/login@v1` (khuyến nghị) hoặc secret `NUGET_API_KEY` dự phòng.
- **Environment mục tiêu:** `nuget-publish`
- **Biến opt-in mục tiêu:** `ENABLE_NUGET_PUBLISH=true`

**Thiết lập một lần (OIDC không cần token — Khuyến nghị):**

1. Đăng nhập [nuget.org](https://www.nuget.org/) -> **Account -> Trusted Publishing -> Add Policy**:
   - **Repository Owner:** `DOS`
   - **Repository:** `Luat`
   - **Workflow File:** `release.yml`
   - **Environment:** `nuget-publish`
2. Lưu tên người dùng NuGet.org vào biến environment `NUGET_USER` trong `nuget-publish` (được `NuGet/login@v1` dùng qua `user: ${{ vars.NUGET_USER }}` để cấp API key ngắn hạn qua OIDC).
3. **Phương án API Key dự phòng:** Nếu tài khoản NuGet chưa bật Trusted Publishing, tạo API key chỉ có quyền đẩy gói cho riêng `Dos.Law` (`Push new packages and package versions`) và lưu vào secret `NUGET_API_KEY` của environment `nuget-publish`.
4. Sau khi job `publish-nuget` được nối vào `release.yml`, bật biến opt-in:
   ```bash
   gh variable set ENABLE_NUGET_PUBLISH --body "true" --repo DOS/Luat
   ```

**Lệnh đóng gói và đẩy (dùng cho phát hành thủ công và job `publish-nuget` mục tiêu):**

```bash
dotnet pack sdks/dotnet/src/Dos.Law/Dos.Law.csproj -c Release -o release-artifacts/nuget
dotnet nuget push "release-artifacts/nuget/*.nupkg" \
  --source https://api.nuget.org/v3/index.json \
  --api-key "${NUGET_API_KEY}" \
  --skip-duplicate
```

---

### 3.5 crates.io (`dos-law`)

- **Manifest:** [`sdks/rust/Cargo.toml`](../../sdks/rust/Cargo.toml) (`name = "dos-law"`, `rust-version = "1.75"`, `license = "Apache-2.0"`, không phụ thuộc crate ngoài).
- **Trạng thái:** Hợp đồng workflow `release.yml` mục tiêu (có thể chạy `cargo publish` thủ công ngay).
- **Xác thực:** OIDC không cần token qua `rust-lang/crates-io-auth-action@v1` (khuyến nghị) hoặc secret `CARGO_REGISTRY_TOKEN` dự phòng.
- **Environment mục tiêu:** `crates-publish`
- **Biến opt-in mục tiêu:** `ENABLE_CRATES_PUBLISH=true`

**Thiết lập một lần (OIDC không cần token — Khuyến nghị):**

1. Đăng nhập [crates.io](https://crates.io/) bằng GitHub. Với bản phát hành đầu tiên (khi `dos-law` chưa tồn tại trên crates.io), cấu hình pending Trusted Publishing policy hoặc thực hiện lượt `cargo publish` đầu tiên bằng token ngắn hạn có quyền `publish-new` + `publish-update`.
2. Vào **crate Settings -> Trusted Publishing -> Add**, khai báo:
   - **Publisher:** GitHub
   - **Repository Owner:** `DOS`
   - **Repository Name:** `Luat`
   - **Workflow Filename:** `release.yml`
   - **Environment:** `crates-publish`
3. Trong job `publish-crates` mục tiêu, `rust-lang/crates-io-auth-action@v1` đổi GitHub OIDC token (`permissions: { id-token: write, contents: read }`) lấy `CARGO_REGISTRY_TOKEN` tạm thời và tự động thu hồi sau khi job kết thúc.
4. **Phương án token dự phòng:** Nếu dùng API token thay cho OIDC, tạo token giới hạn quyền `publish-update` cho riêng crate `dos-law` và lưu vào secret `CARGO_REGISTRY_TOKEN` của environment `crates-publish`.
5. Sau khi job `publish-crates` được nối vào `release.yml`, bật biến opt-in:
   ```bash
   gh variable set ENABLE_CRATES_PUBLISH --body "true" --repo DOS/Luat
   ```

---

### 3.6 Maven Central Portal (`ai.dos:dos-law`)

- **Manifest:** [`sdks/java/pom.xml`](../../sdks/java/pom.xml) (`groupId: ai.dos`, `artifactId: dos-law`, Java 17+, `Apache-2.0`, không phụ thuộc thư viện bên thứ ba).
- **Trạng thái:** Hợp đồng workflow `release.yml` mục tiêu (có thể deploy Maven thủ công ngay).
- **Xác thực:** Sonatype Central Portal User Token + chữ ký GPG (`central.sonatype.com`).
- **Environment mục tiêu:** `maven-central-publish`
- **Biến opt-in mục tiêu:** `ENABLE_MAVEN_PUBLISH=true`

**Thiết lập một lần:**

1. **Xác minh namespace `ai.dos` trên Central Portal:**
   - Đăng nhập [central.sonatype.com](https://central.sonatype.com/) -> **Namespaces -> Add Namespace** -> nhập `ai.dos`.
   - Thêm bản ghi DNS `TXT` xác minh do Central Portal cấp vào vùng DNS `dos.ai` rồi bấm **Verify Namespace**.
2. **Tạo Central Portal User Token:**
   - Vào **Account -> View Account -> Generate User Token**.
   - Lưu thông tin đăng nhập vào secret của environment `maven-central-publish`:
     - `MAVEN_CENTRAL_USERNAME`
     - `MAVEN_CENTRAL_PASSWORD`
3. **Tạo và công bố khóa ký GPG:**
   - Tạo cặp khóa GPG dành riêng cho phát hành (RSA 4096 hoặc Ed25519) và tải **khóa công khai** lên `keys.openpgp.org`, `keyserver.ubuntu.com` và `pgp.mit.edu`.
   - Xuất khóa bí mật dạng ASCII-armored (`gpg --armor --export-secret-keys <KEY_ID>`) và lưu vào secret của environment `maven-central-publish`:
     - `MAVEN_GPG_PRIVATE_KEY`
     - `MAVEN_GPG_PASSPHRASE`
4. **Yêu cầu gói tải lên Maven Central:** Mỗi bundle phát hành phải có đủ `.jar`, `-sources.jar`, `-javadoc.jar`, `.pom`, chữ ký GPG `.asc` và checksum `.md5`/`.sha1` (thực hiện qua các plugin Maven / `central-publishing-maven-plugin`).
5. Sau khi job `publish-maven` được nối vào `release.yml`, bật biến opt-in:
   ```bash
   gh variable set ENABLE_MAVEN_PUBLISH --body "true" --repo DOS/Luat
   ```

---

### 3.7 Packagist (`dos-ai/law`)

- **Manifest:** [`sdks/php/composer.json`](../../sdks/php/composer.json) (`"name": "dos-ai/law"`, `"license": "Apache-2.0"`, PHP `>= 8.2`, `"bin": ["bin/dos-law-check"]`, không phụ thuộc thư viện Composer bên thứ ba).
- **Trạng thái:** Hợp đồng workflow `release.yml` mục tiêu (có thể chạy subtree-split thủ công ngay).
- **Lý do dùng mirror subtree-split:** Packagist yêu cầu tệp `composer.json` nằm ngay tại **thư mục gốc repository**, trong khi `DOS/Luat` đặt PHP SDK tại `sdks/php/`. Lưu ý rằng `sdks/php/composer.json` **chủ động không khai báo trường `"version"`** (Packagist tự đọc phiên bản SemVer từ Git tag) và cấu hình `"archive": { "exclude": ["/tests", "/bin/conformance.php"] }` để bản nén dist gọn nhẹ. Luôn giữ `sdks/php/src/Version.php` (`SDK_VERSION`) khớp với Git tag ở mỗi bản phát hành.
- **Xác thực:** `git subtree split --prefix=sdks/php` đẩy lên repository mirror chỉ đọc + Packagist GitHub App / webhook.
- **Environment mục tiêu:** `packagist-publish`
- **Biến opt-in mục tiêu:** `ENABLE_PACKAGIST_PUBLISH=true`
- **Biến repository:** `PACKAGIST_SPLIT_REPO` (ví dụ: `DOS/luat-php`)

**Thiết lập một lần:**

1. **Tạo repository mirror công khai chỉ đọc** trong tổ chức `DOS` (ví dụ `DOS/luat-php`) kèm README ngắn dẫn mọi issue và PR về `https://github.com/DOS/Luat`.
2. **Cấu hình quyền đẩy sang mirror** trong GitHub Environment `packagist-publish`:
   - **Phương án A (SSH Deploy Key — khuyến nghị):** Thêm SSH Deploy Key riêng chỉ có quyền ghi vào `DOS/luat-php`, lưu khóa bí mật dưới tên `PACKAGIST_DEPLOY_KEY`.
   - **Phương án B (Fine-grained PAT):** Tạo fine-grained PAT giới hạn đúng quyền `Contents: Read and write` cho `DOS/luat-php`, lưu dưới tên `PACKAGIST_MIRROR_TOKEN`.
3. **Đăng ký `dos-ai/law` trên Packagist:**
   - Đăng nhập [packagist.org](https://packagist.org/) -> **Submit** -> nhập `https://github.com/DOS/luat-php`.
   - Cài đặt **Packagist GitHub App** chính thức (hoặc cấu hình webhook Packagist) trên `DOS/luat-php` để mỗi tag `v<ver>` đẩy sang sẽ tự động đồng bộ lên Packagist.
4. Sau khi job `publish-packagist` được nối vào `release.yml`, thiết lập các biến repository:
   ```bash
   gh variable set PACKAGIST_SPLIT_REPO --body "DOS/luat-php" --repo DOS/Luat
   gh variable set ENABLE_PACKAGIST_PUBLISH --body "true" --repo DOS/Luat
   ```

**Quy trình đẩy subtree-split an toàn (không nhúng token vào URL và không ghi đè tag đã tồn tại):**

```bash
TAG="${GITHUB_REF_NAME}" # ví dụ: v0.56.0
SPLIT_SHA="$(git subtree split --prefix=sdks/php HEAD)"

# Phương án A: SSH Deploy Key (PACKAGIST_DEPLOY_KEY lưu vào tệp tạm quyền 0600)
MIRROR_URL="git@github.com:${PACKAGIST_SPLIT_REPO}.git"
GIT_SSH_COMMAND="ssh -i ${DEPLOY_KEY_PATH} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" \
  git push "${MIRROR_URL}" "${SPLIT_SHA}:refs/heads/main"
if ! GIT_SSH_COMMAND="ssh -i ${DEPLOY_KEY_PATH} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" \
  git ls-remote --exit-code --tags "${MIRROR_URL}" "refs/tags/${TAG}" >/dev/null 2>&1; then
  GIT_SSH_COMMAND="ssh -i ${DEPLOY_KEY_PATH} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new" \
    git push "${MIRROR_URL}" "${SPLIT_SHA}:refs/tags/${TAG}"
fi

# Phương án B: Fine-grained PAT qua HTTP Authorization header (không nhúng vào remote URL)
# AUTH_HEADER="AUTHORIZATION: basic $(printf 'x-access-token:%s' "${PACKAGIST_MIRROR_TOKEN}" | base64 | tr -d '\n')"
# git -c "http.https://github.com/.extraheader=${AUTH_HEADER}" push "https://github.com/${PACKAGIST_SPLIT_REPO}.git" "${SPLIT_SHA}:refs/heads/main"
# git -c "http.https://github.com/.extraheader=${AUTH_HEADER}" ls-remote --exit-code --tags "https://github.com/${PACKAGIST_SPLIT_REPO}.git" "refs/tags/${TAG}" >/dev/null 2>&1 \
#   || git -c "http.https://github.com/.extraheader=${AUTH_HEADER}" push "https://github.com/${PACKAGIST_SPLIT_REPO}.git" "${SPLIT_SHA}:refs/tags/${TAG}"
```

---

### 3.8 RubyGems.org (`dos-law`)

- **Manifest:** [`sdks/ruby/dos-law.gemspec`](../../sdks/ruby/dos-law.gemspec) & [`sdks/ruby/lib/dos_law/version.rb`](../../sdks/ruby/lib/dos_law/version.rb) (`name = "dos-law"`, `required_ruby_version = ">= 3.2.0"`, `license = "Apache-2.0"`, 0 thư viện phụ thuộc runtime, `rubygems_mfa_required = "true"`).
- **Trạng thái:** Đã nối `.github/workflows/release.yml` (`publish-rubygems`; đính kèm gói `dos-law-<ver>.gem` lên GitHub Release).
- **Xác thực:** OIDC không cần token qua `rubygems/configure-rubygems-credentials@v1` (khuyến nghị) hoặc secret `RUBYGEMS_API_KEY` dự phòng.
- **Environment mục tiêu:** `rubygems-publish`
- **Biến opt-in mục tiêu:** `ENABLE_RUBYGEMS_PUBLISH=true`

**Thiết lập một lần (OIDC không cần token — Khuyến nghị):**

1. Đăng nhập [rubygems.org](https://rubygems.org/) -> **Trusted Publishing** -> thêm GitHub Actions publisher cho `dos-law`:
   - **Repository Owner:** `DOS`
   - **Repository Name:** `Luat`
   - **Workflow Filename:** `release.yml`
   - **Environment:** `rubygems-publish`
2. **Phương án API key dự phòng:** Tạo API key giới hạn quyền `push_rubygem` trên RubyGems.org và lưu vào secret `RUBYGEMS_API_KEY` của environment `rubygems-publish`.
3. Bật biến opt-in:
   ```bash
   gh variable set ENABLE_RUBYGEMS_PUBLISH --body "true" --repo DOS/Luat
   ```

**Lệnh đóng gói và đẩy (dùng cho phát hành thủ công và job `publish-rubygems`):**

```bash
(cd sdks/ruby && gem build dos-law.gemspec -o "../../release-artifacts/ruby/dos-law-0.56.0.gem")
gem push release-artifacts/ruby/dos-law-0.56.0.gem
```

---

### 3.9 Official MCP Registry (`ai.dos/law`)

- **Manifest:** [`server.json`](../../server.json) (`"name": "ai.dos/law"`, lược đồ Official MCP Registry `2025-12-11`).
- **Workflow:** [`.github/workflows/mcp-registry-publish.yml`](../../.github/workflows/mcp-registry-publish.yml) (chỉ chạy thủ công qua `workflow_dispatch`; `dry_run` mặc định là `true`, *đã nối sẵn*).
- **Xác thực:** Bản ghi DNS `TXT` Ed25519 tại apex `dos.ai` + secret `MCP_PRIVATE_KEY` (hoặc GitHub OIDC không cần DNS nếu chuyển sang `io.github.DOS/luat`).
- **Environment:** `mcp-registry-publish` (giới hạn cho `refs/heads/main`).
- **Biến opt-in:** `ENABLE_MCP_REGISTRY_PUBLISH=true`

**Tóm tắt thiết lập một lần (xem chi tiết đầy đủ tại [`docs/vi/mcp-registry.md`](./mcp-registry.md)):**

1. Tạo cặp khóa Ed25519 (OpenSSL 3.0+) và công bố bản ghi DNS `TXT` tại apex `dos.ai`:
   ```text
   dos.ai. IN TXT "v=MCPv1; k=ed25519; p=<BASE64_PUBLIC_KEY>"
   ```
2. Lưu khóa bí mật dạng hex (64 ký tự) vào **Settings -> Environments -> `mcp-registry-publish` -> Environment secrets** với tên `MCP_PRIVATE_KEY`.
3. Bật biến opt-in:
   ```bash
   gh variable set ENABLE_MCP_REGISTRY_PUBLISH --body "true" --repo DOS/Luat
   ```
4. Đảm bảo gói `@dos.ai/law` đúng phiên bản khai báo trong `server.json` đã có mặt trên `https://registry.npmjs.org` kèm `"mcpName": "ai.dos/law"`.
5. Chạy kiểm thử `dry_run=true` trước, sau đó mới phát hành thật từ `main`:
   ```bash
   gh workflow run mcp-registry-publish.yml --repo DOS/Luat --ref main -f dry_run=true
   gh workflow run mcp-registry-publish.yml --repo DOS/Luat --ref main -f dry_run=false
   ```

---

### 3.10 Tự động Công bố Phát hành qua DOS Claw (Opt-In)

- **Script & Workflow:** [`scripts/announce-dosclaw-release.mjs`](../../scripts/announce-dosclaw-release.mjs), job `announce-dosclaw` trong [`.github/workflows/release.yml`](../../.github/workflows/release.yml) (`continue-on-error: true`, chạy sau khi `github-release` và `publish-npm`/`publish-pypi` thành công hoặc bỏ qua), và workflow chạy tay [`.github/workflows/announce-dosclaw-release.yml`](../../.github/workflows/announce-dosclaw-release.yml) (`dry_run: true` mặc định).
- **Bộ Blueprint đi kèm:** [`examples/dosclaw-luat-agent-kit/`](../../examples/dosclaw-luat-agent-kit/README.vi.md) (mẫu bài đăng Telegram, Zalo, Facebook, Discord & rào chắn trợ lý pháp lý 22 công cụ MCP).
- **Biến cấu hình & Xác thực:**
  - Biến repository `ENABLE_DOSCLAW_RELEASE_ANNOUNCE=true` (tắt theo mặc định — strictly opt-in).
  - Biến hoặc secret `DOSCLAW_LUAT_AGENT_ID` (UUID của DOS Claw agent nhận bản tin).
  - Secret `DOSCLAW_LUAT_API_KEY` (khóa Bearer `dos_ag_*` riêng cho từng agent — hệ thống từ chối khóa `dos_sk_*` — dùng cho API Direct Agent Chat 2 bước: `POST https://api.dos.ai/v1/agent/{agentId}/sessions`, sau đó `POST https://api.dos.ai/v1/agent/{agentId}/sessions/{sessionId}/messages`).
  - Biến tùy chọn `DOSCLAW_ANNOUNCE_MODE` (`auto` mặc định hoặc `draft` để chủ sở hữu duyệt 1 chạm).
- **Đảm bảo an toàn:** Chỉ trích đúng mục `## [<ver>]` từ `CHANGELOG.md`, đính kèm `Idempotency-Key` xác định theo chế độ (`dos-luat-release-v<ver>` cho `auto`, `dos-luat-release-draft-v<ver>` cho `draft`, có thể ghi đè qua `--idempotency-key` / `DOSCLAW_IDEMPOTENCY_KEY`) để lần chạy `draft` không chặn lần chạy `auto` kế tiếp (khóa chỉ chống trùng trong cùng một phiên DOS Claw; mỗi lần chạy mở một phiên mới nên phải kiểm tra tất cả các kênh trước khi gửi lại bản tin bị lỗi), áp dụng thời gian chờ mặc định `300s` mỗi yêu cầu (`MAX_TIMEOUT_MS = 600s`, workflow `timeout-minutes: 12`), tự động ẩn toàn bộ bí mật/token trong log và không bao giờ làm hỏng bản phát hành GitHub nếu DOS Claw gặp sự cố (`continue-on-error: true`).
- **Cảnh báo khi lỗi:** Vì lần chạy Release vẫn xanh, cờ `--github-alerts` ghi thêm chú thích `::error::` và phần tóm tắt job kèm lỗi đã ẩn bí mật, đồng thời job `announce-dosclaw` tự mở (hoặc bình luận vào) issue `DOS Claw release announcement failed: <tag>`. Đóng issue khi đã xác nhận bản tin được đăng hoặc chủ động bỏ qua.

**Chạy thử không gọi mạng và kích hoạt thủ công:**

```bash
# Chạy thử dry-run cục bộ (0 gọi mạng)
node scripts/announce-dosclaw-release.mjs --tag v0.56.0 --dry-run

# Kích hoạt thủ công trên GitHub Actions (dry_run mặc định là true)
gh workflow run announce-dosclaw-release.yml --repo DOS/Luat --ref main -f tag=v0.56.0 -f mode=draft -f dry_run=true
```

---

## 4. Danh mục kiểm tra phát hành đầu-cuối (Release Checklist)

1. **Đồng bộ phiên bản:** Tăng phiên bản đồng nhất trên toàn bộ 8 SDK (`sdks/typescript/package.json`, `sdks/python/pyproject.toml`, `sdks/go/types.go`, `sdks/dotnet/src/Dos.Law/Dos.Law.csproj`, `sdks/rust/Cargo.toml`, `sdks/java/pom.xml`, `sdks/php/src/Version.php`, `sdks/ruby/lib/dos_law/version.rb`) và `server.json` trong cùng một PR rồi merge vào `main`.
2. **Kiểm tra trước khi gắn tag:** Đảm bảo mọi kiểm tra cục bộ (khớp `release.yml`) và toàn bộ CI GitHub Actions trên `main` đều xanh:
   ```bash
   node scripts/validate-specs.mjs
   node scripts/validate-package-manifests.mjs
   node scripts/validate-mcp-registry.mjs --require-mcp-name
   node scripts/render-scoreboard.mjs --check
   node scripts/build-docs-site.mjs --check
   node --experimental-strip-types scripts/run-conformance.mjs
   ```
3. **Gắn tag và đẩy lên origin:**
   ```bash
   git checkout main && git pull --ff-only origin main
   git tag -a v0.56.0 -m "Release v0.56.0"
   git tag -a sdks/go/v0.56.0 -m "Release Go SDK v0.56.0"
   git push origin v0.56.0
   git push origin sdks/go/v0.56.0
   ```
4. **Theo dõi `release.yml`:** Xác nhận `verify-and-build`, `github-release`, mọi job publish đã bật opt-in và (khi bật `ENABLE_DOSCLAW_RELEASE_ANNOUNCE=true`) `announce-dosclaw` đều thành công (phê duyệt cổng bảo vệ environment nếu có). Với các kênh chưa nối vào `release.yml`, chạy lệnh phát hành thủ công ở mục §3.4–3.8.
5. **Kích hoạt Official MCP Registry:** Sau khi `@dos.ai/law@<ver>` đã lên npm, chạy `mcp-registry-publish.yml` trên nhánh `main` với `dry_run=false`.
6. **Kiểm chứng sau phát hành (Smoke checks):**
   - npm: `npm view @dos.ai/law version mcpName`
   - PyPI: `curl -fsSL https://pypi.org/pypi/dos-law/json | jq -r '.info.version'`
   - Go Proxy: `GOPROXY=https://proxy.golang.org go list -m github.com/DOS/Luat/sdks/go@v<ver>`
   - NuGet: `curl -fsSL https://api.nuget.org/v3-flatcontainer/dos.law/index.json`
   - crates.io: `curl -fsSL https://crates.io/api/v1/crates/dos-law | jq -r '.crate.max_version'`
   - Maven Central: kiểm tra tại `https://central.sonatype.com/artifact/ai.dos/dos-law`
   - Packagist: `curl -fsSL https://repo.packagist.org/p2/dos-ai/law.json | jq -r '.packages["dos-ai/law"][0].version'`
   - RubyGems: `curl -fsSL https://rubygems.org/api/v1/gems/dos-law.json | jq -r '.version'`
   - MCP Registry: `curl -fsSL "https://registry.modelcontextprotocol.io/v0.1/servers/ai.dos%2Flaw/versions/latest"`
