# GitHub Action Kiểm toán Trích dẫn Pháp lý (`actions/audit-citations`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Tài liệu chính](../../README.vi.md)

Composite GitHub Action tái sử dụng đóng gói lệnh CLI `dos-law-check audit-citations` của [`@dos.ai/law`](../../sdks/typescript/README.md), giúp tự động quét hợp đồng, bản ghi nhớ pháp lý, tài liệu tuân thủ, SOP và Markdown để phát hiện **trích dẫn pháp luật Việt Nam** và **Canonical ELI/AKN URI** (`vn/{doc_type}/{year}/...`) trên mỗi Pull Request hoặc Push.

---

## Chế độ hoạt động

- **Kiểm chứng hiệu lực trực tiếp (khi cung cấp `api-key`):** Gọi `https://api.dos.ai/v1/law` (`POST /citations/verify` & `POST /effectiveness`) để xác định trạng thái hiệu lực theo thời điểm (`as-of-date`): `VALID`, `AMENDED`, `EXPIRED`, `NOT_YET_EFFECTIVE`, `REPEALED`, `REPLACED` hoặc `UNRESOLVED`.
- **Chế độ trích xuất cú pháp & Canonical URI ngoại tuyến (khi bỏ trống `api-key`, `require-live: false`):** Trích xuất trích dẫn pháp luật và kiểm tra cú pháp Canonical ELI/AKN URI (`vn/...`, gắn cờ `INVALID_URI` cho URI sai định dạng) hoàn toàn cục bộ, không gọi tới DOS APIs — an toàn cho PR từ fork công khai mà không cần secret.
- **Chế độ bắt buộc trực tuyến (`require-live: true`):** Từ chối chạy (fail closed) nếu thiếu `api-key`, không tự hạ xuống chế độ ngoại tuyến.
- **Chế độ kiểm toán Mã TTHC & Mã HS tùy chọn (`audit-procedures: true`, `audit-hs-codes: true`):** Quét tùy chọn các mã Thủ tục hành chính DVCQG (ví dụ `1.00xxxx`) & URL `https://dichvucong.gov.vn/` (`GET /procedures/{codeOrSlug}`) và mã thuế quan HS Việt Nam 2/4/6/8 chữ số (`GET /hs-codes/{code}`), sử dụng trình phân tích bảng GFM tuyến tính chống ReDoS, giới hạn kích thước fail-closed và khuyến cáo miễn trừ song ngữ.

---

## Mẫu Workflow Sao chép & Dùng ngay

### 1. Kiểm tra hiệu lực trích dẫn trực tiếp trên Push / PR nội bộ

```yaml
name: Legal Citation Audit

on:
  pull_request:
    paths:
      - "docs/**/*.md"
      - "contracts/**/*.md"
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  audit-citations:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7

      - name: Kiểm tra trích dẫn pháp luật Việt Nam
        id: legal_audit
        uses: DOS/Luat/actions/audit-citations@v0.56.0 # Nên ghim theo release tag hoặc commit SHA khi chạy production
        with:
          paths: |
            docs/**/*.md
            contracts/*.md
          as-of-date: "2026-12-24"
          api-key: ${{ secrets.DOS_API_KEY }}
          base-url: "https://api.dos.ai/v1/law"
          fail-on-error: "true"
          summary: "true"
          require-live: "true"
          audit-procedures: "true"
          audit-hs-codes: "true"

      - name: In kết quả kiểm toán
        if: always()
        run: |
          echo "Total: ${{ steps.legal_audit.outputs.total }}"
          echo "Verified: ${{ steps.legal_audit.outputs.verified }}"
          echo "Issues: ${{ steps.legal_audit.outputs.issues }}"
```

### 2. Chế độ ngoại tuyến không cần Secret (an toàn cho Fork PR)

```yaml
      - uses: actions/checkout@v7
      - uses: DOS/Luat/actions/audit-citations@v0.56.0 # Nên ghim theo release tag hoặc commit SHA khi chạy production
        with:
          paths: "README.md docs/*.md"
```

---

## Tham số đầu vào (Inputs)

| Tham số | Bắt buộc | Mặc định | Mô tả |
| --- | --- | --- | --- |
| `paths` | Có | — | Danh sách tệp hoặc glob trong workspace, phân tách bằng xuống dòng hoặc khoảng trắng (ví dụ `docs/**/*.md contracts/*.md`). Chặn `..` và symlink vượt ra ngoài workspace. |
| `as-of-date` | Không | `""` | Ngày mốc ISO-8601 (`YYYY-MM-DD`) để kiểm tra hiệu lực tại thời điểm (mặc định là ngày hiện tại UTC+7 ở chế độ live). |
| `api-key` | Không | `""` | API key thống nhất của DOS.AI (`dos_sk_...` tại [app.dos.ai](https://app.dos.ai); xem [luat.app/api-mcp](https://luat.app/api-mcp)). Bỏ trống để chạy ngoại tuyến & kiểm tra cú pháp URI. |
| `base-url` | Không | `https://api.dos.ai/v1/law` | URL gốc REST API v1 của DOS Legal Core (chỉ chấp nhận `https://` hoặc loopback cục bộ). |
| `fail-on-error` | Không | `"true"` | Trả về mã lỗi `1` và gắn `::error` khi phát hiện trích dẫn hết hiệu lực, bị bãi bỏ, bị thay thế, không phân giải được hoặc URI sai cú pháp (`"false"` hạ xuống `::warning` và thoát `0`). |
| `summary` | Không | `"true"` | Ghi bảng tổng hợp Markdown vào `$GITHUB_STEP_SUMMARY`. |
| `require-live` | Không | `"false"` | Bắt buộc fail closed nếu thiếu `api-key` thay vì chạy ngoại tuyến. |
| `audit-procedures` | Không | `"false"` | Kiểm toán tùy chọn mã Thủ tục hành chính DVCQG (vd `1.00xxxx`) và URL nguồn `https://dichvucong.gov.vn/`. |
| `audit-hs-codes` | Không | `"false"` | Kiểm toán tùy chọn mã thuế quan HS Việt Nam (2/4/6/8 chữ số) trong Markdown/tài liệu/playbook. |

---

## Giá trị đầu ra (Outputs)

Các đầu ra được khử trùng lặp theo mã trích dẫn trên toàn bộ các tệp đã quét (luôn được ghi kể cả khi gặp lỗi để các bước `if: always()` luôn nhận được số nguyên hợp lệ):

| Đầu ra | Mô tả |
| --- | --- |
| `total` | Tổng số trích dẫn pháp luật Việt Nam duy nhất (và URI sai cú pháp) phát hiện được trên tất cả các tệp đã quét. |
| `verified` | Số trích dẫn duy nhất được xác minh còn hiệu lực ở chế độ live (`0` ở chế độ ngoại tuyến). |
| `issues` | Số trích dẫn duy nhất không hợp lệ, hết hiệu lực, bị bãi bỏ/thay thế, không phân giải được hoặc URI sai cú pháp. |

---

## Bảo mật & Đảm bảo kỹ thuật

- **Wrapper Action không phụ thuộc gói npm ngoài:** `actions/audit-citations/run-action.mjs` chỉ dùng Node 22+ thuần. Ưu tiên chạy `sdks/typescript/dist/cli.js` tin cậy từ checkout của action khi có sẵn, hoặc fallback sang `npx --yes --package @dos.ai/law@<version> dos-law-check` (tuyệt đối không chạy `dist/cli.js` từ workspace PR không tin cậy). Lưu ý: trên runner bên ngoài không có bản build cục bộ hoặc cache npm, `npx` cần tải `@dos.ai/law` từ npm sau khi gói được phát hành (`ENABLE_REGISTRY_PUBLISH`).
- **Giới hạn nghiêm ngặt trong workspace:** Chặn path traversal `..`, đường dẫn tuyệt đối ngoài workspace và symlink trỏ ra ngoài `GITHUB_WORKSPACE` / `process.cwd()`.
- **Không nội suy shell:** Gọi Node / `npx-cli.js` hoàn toàn qua `execFileSync` với `shell: false`, dùng file descriptor tạm để tránh cắt cụt JSON lớn (> 64 KiB) và thu thập `stderr` của tiến trình con trước khi xuất log.
- **Bảo vệ bí mật:** Truyền `api-key` qua biến môi trường `DOS_API_KEY` của tiến trình con (không bao giờ truyền qua tham số CLI) và tự động che (`[REDACTED]`) khỏi annotation, log và `$GITHUB_STEP_SUMMARY`.
- **Escape workflow command đúng chuẩn:** Escape đầy đủ `%`, `\r`, `\n`, `:`, `,` cho các annotation `::error` và `::warning`.

---

## Chạy kiểm thử ngoại tuyến cục bộ

```bash
cd sdks/typescript && pnpm install && pnpm run build && cd ../..
node --test tests/audit-citations-action.test.mjs
```
