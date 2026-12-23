# Bộ Kịch Bản Demo Playwright & Trình Chạy Walkthrough Tất Định cho DOS/Luat

> **Ngôn ngữ:** [English](./README.md) | Tiếng Việt

Máy chủ demo cục bộ không phụ thuộc thư viện ngoài (*zero-dependency*), trình chạy kiểm thử walkthrough tất định ngoại tuyến và 5 kịch bản Playwright thả vào chạy ngay (*drop-in*) để quay video/trace cho hệ sinh thái mở **DOS/Luat** (`https://api.dos.ai/v1/law` và `https://api.dos.ai/mcp/law`).

## Kiến trúc

- **Không yêu cầu dependency runtime (`package.json` `"dependencies": {}`)**: Xây dựng 100% bằng thư viện chuẩn Node.js 22+ (`node:http`, `node:crypto`, `node:fs`, `node:test`) để CI và môi trường ngoại tuyến xác minh đủ 5 luồng walkthrough mà không cần tải trình duyệt Playwright.
- **`src/demo-server.mjs`**: Máy chủ cục bộ gắn cổng loopback (`127.0.0.1`) phục vụ bản xem trước `site/` (chống path-traversal nghiêm ngặt kèm các header bảo mật `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy`) cùng các route giả lập DOS Legal API tất định:
  - `GET/POST /api/law/search` — Trả về gói EvidencePack kèm canonical `vn/...` node URI
  - `GET /api/law/catalog` — Kiểm soát độ dài `q <= 160` (trả `400` khi vượt quá) và chế độ suy giảm (`degraded: true` + `Cache-Control: no-store`)
  - `GET /api/law/effectiveness` — Tra cứu hiệu lực kèm nhãn hợp nhất `VBHN` (*Văn bản hợp nhất*)
  - `GET /api/law/templates` & `GET /api/law/templates/:id/download` — Danh sách biểu mẫu pháp lý và tải file `.docx` chuẩn khung PKZIP
  - `POST /api/law/webhooks/legal-watch` — Xác minh chữ ký `HMAC-SHA256` (`v1=<hex>`) hằng thời gian trên raw body, cửa sổ phát lại ±5 phút, giới hạn body 1 MiB, từ chối header trùng lặp và bộ đệm TTL chống phát lại theo `X-DOS-Legal-Delivery-Id`
  - `GET /api/law/hs-codes`, `GET /api/law/hs-codes/:code`, `POST /api/law/hs-codes/calculate` — Tra cứu mã HS Việt Nam, so sánh biểu thuế MFN với ưu đãi FTA (EVFTA, C/O `EUR.1`) và tính thuế nhập khẩu dự kiến
  - `GET /api/law/procedures` & `GET /api/law/procedures/:codeOrSlug` — Tra cứu Thủ tục hành chính (TTHC) trên Cổng DVCQG (giới hạn `page_size <= 50`) và cảnh báo sai lệch căn cứ pháp lý tất định
- **`src/walkthrough-runner.mjs`**: Hỗ trợ gọi lập trình (`runWalkthroughScenarios()`) và CLI (`--markdown` / `--json`), tự động khởi động `demo-server.mjs` trên cổng tạm `127.0.0.1:0`, chạy đủ 5 kịch bản end-to-end, ẩn khóa bí mật và đóng máy chủ sạch sẽ trong `finally`.
- **`scenarios/*.spec.mjs.example`**: 5 kịch bản Playwright chuẩn để quay video Chromium, chụp ảnh màn hình và ghi trace cục bộ.

## 1. Chạy Walkthrough Tất Định Ngoại Tuyến (Không Cần Cài Gói)

```bash
cd examples/playwright-demos

# Chạy đủ 5 kịch bản và xuất báo cáo storyboard dạng Markdown
npm run walkthrough -- --markdown

# Hoặc xuất dữ liệu JSON có cấu trúc
npm run walkthrough -- --json

# Chạy bộ kiểm thử Node 22+ tích hợp sẵn
npm test
```

## 2. Quay Video & Trace Thực Tế Bằng Playwright (Tùy Chọn Cục Bộ)

Để quay video `.webm`, chụp ảnh và xem Playwright Trace trên máy cục bộ (không commit `node_modules/` hay `test-results/`):

```bash
cd examples/playwright-demos

# 1. Kích hoạt cấu hình Playwright và các file kịch bản cục bộ
cp playwright.config.mjs.example playwright.config.mjs
for f in scenarios/*.spec.mjs.example; do
  cp "$f" "${f%.example}"
done

# 2. Cài Playwright cục bộ mà không sửa package.json
npm install --no-save @playwright/test
npx playwright install chromium

# 3. Quay video và ghi trace với máy chủ demo cục bộ
npx playwright test --trace on
```

Nếu muốn trỏ các kịch bản Playwright vào một máy chủ đang chạy sẵn:

```bash
PORT=4173 npm run demo:server
DEMO_BASE_URL=http://127.0.0.1:4173 npx playwright test --trace on
```

## Danh Sách 5 Kịch Bản

| # | Tệp kịch bản | Nội dung xác minh |
| --- | --- | --- |
| 1 | `scenarios/01-docs-portal-explorer.spec.mjs.example` | Cổng Tài liệu song ngữ VI/EN (`site/`), chuyển giao diện sáng/tối, công cụ tương tác, header bảo mật |
| 2 | `scenarios/02-legal-search-and-catalog-degraded.spec.mjs.example` | Tìm kiếm EvidencePack, chặn `q > 160` (`400`) ở `/catalog`, chế độ suy giảm (`degraded: true` + `Cache-Control: no-store`) |
| 3 | `scenarios/03-templates-and-vbhn-badge.spec.mjs.example` | Nhãn Văn bản hợp nhất `VBHN` (`non_normative_notice: true`) và tải biểu mẫu `.docx` |
| 4 | `scenarios/04-legal-watch-webhook-replay.spec.mjs.example` | Xác minh chữ ký `HMAC-SHA256`, từ chối timestamp quá hạn và chống phát lại `X-DOS-Legal-Delivery-Id` |
| 5 | `scenarios/05-hs-and-tthc.spec.mjs.example` | Tra cứu mã HS/FTA (`09012110`, MFN so với EVFTA `EUR.1`), tính thuế nhập khẩu dự kiến, kiểm soát `page_size <= 50` cho TTHC DVCQG và cảnh báo sai lệch căn cứ pháp lý |

## Tuyên bố Miễn trừ Tư vấn Chuyên môn

> **Lưu ý:** Các kịch bản demo Playwright và dữ liệu giả lập ngoại tuyến chỉ phục vụ kiểm thử tích hợp và tham khảo thông tin — **không** phải tư vấn pháp lý, hải quan, thuế hay tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật gốc, biểu thuế hiện hành và thủ tục hành chính trên Cổng DVCQG với cơ quan có thẩm quyền hoặc luật sư hành nghề trước khi áp dụng.

## Bảo Mật & Vệ Sinh Mã Nguồn

- Toàn bộ khóa và bí mật webhook trong ví dụ đều là giá trị giả lập cục bộ; tuyệt đối không commit khóa `dos_sk_*` thật hoặc bí mật production.
- Máy chủ demo chỉ gắn địa chỉ loopback (`127.0.0.1`) và giới hạn truy cập tệp tĩnh trong thư mục `site/`.
- Báo cáo đầu ra tự động ẩn chuỗi `dos_sk_*`, chữ ký `v1=<64-hex>` và bearer token.

## Giấy phép

Apache-2.0 — xem tệp [LICENSE](../../LICENSE) tại thư mục gốc.
