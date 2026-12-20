# Pre-commit Hook kiểm toán trích dẫn

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../../../pre-commit.md)

Phát hiện sớm các **trích dẫn pháp luật Việt Nam** và **Canonical ELI/AKN URI** (`vn/{doc_type}/{year}/...`) bị hết hiệu lực, bị bãi bỏ, bị thay thế hoặc sai cú pháp ngay trên máy cục bộ trước khi `git commit` bằng [`pre-commit`](https://pre-commit.com/) thông qua [`.pre-commit-hooks.yaml`](../../../../.pre-commit-hooks.yaml) và [`scripts/precommit-audit-citations.mjs`](../../../../scripts/precommit-audit-citations.mjs).

***

## Danh sách Hook cung cấp

| Hook ID                          | Cơ chế mặc định                                                                                                                                                                                                                     | Điều kiện chặn commit                                                                                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dos-law-audit-citations`        | Chạy **ngoại tuyến (offline)** kiểm tra cú pháp Canonical URI & trích xuất trích dẫn theo mặc định; tự động chuyển sang xác minh **trực tuyến (live)** qua `https://api.dos.ai/v1/law` nếu có `DOS_API_KEY` (hoặc truyền `--live`). | Canonical URI sai cú pháp (`INVALID_URI`), hoặc (ở chế độ live) trích dẫn `EXPIRED`, `NOT_YET_EFFECTIVE`, `REPEALED`, `REPLACED` hay `UNRESOLVED`.                     |
| `dos-law-audit-citations-strict` | Truyền sẵn `--strict`: kiểm tra trực tuyến **fail-closed** (bắt buộc có `DOS_API_KEY`).                                                                                                                                             | Thiếu `DOS_API_KEY`, trích dẫn không hợp lệ/hết hiệu lực/bãi bỏ/thay thế/không phân giải được, kết quả `contradicted` hoặc trích dẫn chưa được xác minh (`EXTRACTED`). |

Mặc định cả hai hook quét các tệp văn bản và Markdown khớp biểu thức `\.(?:md|markdown|mdx|txt)$`.

***

## Cài đặt nhanh (`.pre-commit-config.yaml`)

> **Lưu ý quan trọng (Trước khi phát hành npm):** Khi dùng hook từ xa (`repo: https://github.com/DOS/Luat`), bản clone git chưa có `sdks/typescript/dist/cli.js` nên sẽ fallback về `npx --package @dos.ai/law@0.8.0 dos-law-check`. Trước khi `@dos.ai/law` được phát hành lên npm (`ENABLE_REGISTRY_PUBLISH`), hãy dùng **Chạy nội bộ trong repo (`repo: local`)** bên dưới trên bản checkout `DOS/Luat` đã build để chạy trực tiếp `sdks/typescript/dist/cli.js`.

### 1. Hook chuẩn (Mặc định ngoại tuyến, tự chạy live khi có `DOS_API_KEY`)

Thêm vào tệp `.pre-commit-config.yaml` trong dự án của bạn:

```yaml
repos:
  - repo: https://github.com/DOS/Luat
    rev: main  # Ghim commit SHA hoặc release tag >= v0.7.0 đã có .pre-commit-hooks.yaml
    hooks:
      - id: dos-law-audit-citations
        # Tùy chọn: giới hạn thư mục tài liệu pháp lý / hợp đồng
        files: ^(docs|contracts)/.*\.(md|txt)$
```

> **Lưu ý:** Ghim `rev:` tới commit SHA hoặc release tag đã chứa `.pre-commit-hooks.yaml` (ví dụ `main` hoặc từ `v0.7.0` trở lên).

Cài đặt và chạy kiểm tra cục bộ:

```bash
pre-commit install

# Kiểm tra cú pháp Canonical URI ngoại tuyến (không cần API key)
pre-commit run dos-law-audit-citations --all-files

# Kiểm chứng hiệu lực trực tiếp với https://api.dos.ai/v1/law
DOS_API_KEY="dos_sk_..." pre-commit run dos-law-audit-citations --all-files
```

### 2. Hook nghiêm ngặt Fail-Closed (Kho tài liệu tuân thủ & hợp đồng)

```yaml
repos:
  - repo: https://github.com/DOS/Luat
    rev: main  # Ghim commit SHA hoặc release tag >= v0.7.0 đã có .pre-commit-hooks.yaml
    hooks:
      - id: dos-law-audit-citations-strict
        args: ["--as-of", "2026-12-16"]
```

Với `dos-law-audit-citations-strict`, mọi commit sẽ bị chặn nếu chưa cấu hình `DOS_API_KEY` hoặc có bất kỳ trích dẫn nào hết hiệu lực, bị thay thế/bãi bỏ hoặc chưa xác thực được.

### 3. Chạy nội bộ trong repo (`repo: local`)

```yaml
repos:
  - repo: local
    hooks:
      - id: dos-law-audit-citations-local
        name: Kiểm toán trích dẫn pháp luật (cục bộ)
        entry: node scripts/precommit-audit-citations.mjs
        language: system
        files: \.(?:md|markdown|mdx|txt)$
```

***

## Tham số dòng lệnh (`scripts/precommit-audit-citations.mjs`)

Có thể truyền qua mục `args:` trong `.pre-commit-config.yaml` hoặc chạy trực tiếp với Node 22+:

```bash
node scripts/precommit-audit-citations.mjs [--live | --offline] [--strict] [--as-of YYYY-MM-DD] [--base-url URL] [--api-key-env VAR] [--json] [--] <file>...
```

| Cờ                     | Mô tả                                                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--live`               | Bắt buộc kiểm chứng trực tiếp qua `https://api.dos.ai/v1/law` (fail-closed nếu thiếu `DOS_API_KEY`).                                                  |
| `--offline`            | Ép chạy ngoại tuyến kiểm tra cú pháp Canonical URI dù đang export `DOS_API_KEY` (không dùng chung với `--strict` hoặc `--live`).                      |
| `--strict`             | Fail-closed khi thiếu `DOS_API_KEY` hoặc phát hiện trích dẫn không hợp lệ, hết hiệu lực, bị bãi bỏ/thay thế, không phân giải được hoặc chưa xác minh. |
| `--as-of <YYYY-MM-DD>` | Ngày mốc kiểm tra hiệu lực theo thời điểm ở chế độ live (mặc định hôm nay theo UTC+7).                                                                |
| `--base-url <url>`     | Đổi URL REST v1 (chỉ cho phép `https://` hoặc loopback `127.0.0.1` / `localhost`, không chứa thông tin đăng nhập).                                    |
| `--api-key-env <var>`  | Tên biến môi trường chứa API key DOS (mặc định: `DOS_API_KEY`).                                                                                       |
| `--json`               | Xuất kết quả JSON có cấu trúc ra `stdout`.                                                                                                            |

***

## Đảm bảo An toàn & Kỹ thuật

* **Node 22+, không phụ thuộc gói ngoài:** `scripts/precommit-audit-citations.mjs` chỉ sử dụng module chuẩn của Node (`node:child_process`, `node:fs`, `node:path`, `node:os`, `node:url`).
* **Định tuyến CLI tin cậy:** Chỉ dùng `sdks/typescript/dist/cli.js` từ bản checkout tin cậy của hook repo nếu đã build, hoặc fallback trong thư mục tạm cô lập sang `npx --yes --package @dos.ai/law@0.8.0 dos-law-check` đã ghim phiên bản (tuyệt đối không chạy `dist/cli.js` hay `.npmrc` từ workspace của người dùng). Lưu ý: "ngoại tuyến" nghĩa là không gọi tới `api.dos.ai`; các bản cài `pre-commit` từ repo ngoài chưa build sẵn `dist/` vẫn cần truy cập mạng npm (hoặc cache npx cục bộ) để tải `@dos.ai/law@0.8.0` sau khi gói được phát hành (`ENABLE_REGISTRY_PUBLISH`).
* **Không nội suy shell:** Gọi Node / `npx-cli.js` qua `execFileSync` với `shell: false` và file descriptor tạm cho `stdout`, giúp tên tệp chứa ký tự đặc biệt (khoảng trắng, `&`, `(`, `)`) và báo cáo JSON >64 KiB không bị lỗi hay cắt cụt.
* **Khóa phạm vi trong gốc repo:** Chặn mọi đoạn `..` traversal, đường dẫn tuyệt đối ngoài repo, `-`, null byte và symlink trỏ ra ngoài thư mục gốc repository.
* **Che giấu bí mật:** Truyền `DOS_API_KEY` hoàn toàn qua biến môi trường tiến trình con (không bao giờ qua tham số CLI) và tự động che `dos_sk_...`, `whsec_...`, `Bearer` khỏi log và thông báo lỗi.

***

## Chạy kiểm thử ngoại tuyến cục bộ

```bash
cd sdks/typescript && pnpm install && pnpm run build && cd ../..
node --test tests/claude-agent-and-precommit.test.mjs
```

## Tài liệu liên quan

* [GitHub Action kiểm toán trích dẫn (`actions/audit-citations`)](../../../../actions/audit-citations/README.vi.md)
* [Đặc tả Canonical ELI/AKN URI](canonical-uri.md)
* [Hướng dẫn tích hợp Claude Agent SDK](../giao-thuc-mcp-and-tich-hop-ai-agent/integrations/integrations-claude-agent-sdk.md)
* [Tài liệu TypeScript SDK (`sdks/typescript/README.md`)](../../../../sdks/typescript/)
* [Pre-commit Citation Audit Hook (English)](../../../pre-commit.md)
