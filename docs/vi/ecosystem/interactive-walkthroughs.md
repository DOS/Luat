# Hướng dẫn Tương tác, Cloud Sandbox & Kịch bản Demo Playwright

Trải nghiệm, kiểm thử và quay video minh họa trọn vẹn quy trình tích hợp **DOS Legal API (`https://api.dos.ai/v1/law`)** và **Remote MCP (`https://api.dos.ai/mcp/law`, `MCP 2025-03-26`)** mà không cần cài đặt cục bộ — thông qua **Trình hướng dẫn Tương tác trên Cổng Tài liệu (`site/`, 5 kịch bản)**, **4 mẫu Cloud Sandbox 1-chạm (StackBlitz & CodeSandbox)** và **5 kịch bản Demo / Quay video Playwright**.

Mọi mẫu sandbox và trình chạy demo trong [`examples/` trên GitHub](https://github.com/DOS/Luat/tree/main/examples) đều cấp phép `Apache-2.0`, chạy xác định ngoại tuyến với **0 phụ thuộc runtime bên thứ ba**, tự động ẩn toàn bộ bí mật và tuân thủ nghiêm ngặt các quy tắc bảo mật URL cùng chuẩn xác pháp lý Việt Nam.

---

## 1. Hướng dẫn Tương tác & Khởi chạy Cloud Sandbox trên Cổng Tài liệu (`site/`)

Cổng tài liệu tĩnh song ngữ tại **[https://dos.github.io/Luat/#interactive-walkthroughs](https://dos.github.io/Luat/#interactive-walkthroughs)** tích hợp sẵn mục **Hướng dẫn Tương tác & Khởi chạy Cloud Sandbox** (`#interactive-walkthroughs`) chạy 100% phía trình duyệt (0 gọi mạng):

- **5 kịch bản tích hợp từng bước:** Tra cứu Pháp luật & Cảnh báo Catalog Degraded, Ký & Xác thực Webhook Legal Watch `HMAC-SHA256`, Trình kiểm tra MCP `2025-03-26` Streamable HTTP cho AI Agent (22 công cụ), Biểu mẫu Hợp đồng (`.docx`), ELI/AKN URI & Phân biệt VBHN, và **Tra cứu Biểu thuế HS/FTA & Cảnh báo Độ trễ TTHC** (EVFTA `EUR.1`, chặn `page_size > 50`, cảnh báo độ trễ căn cứ pháp lý DVCQG và khuyến cáo miễn trừ tư vấn pháp lý/thuế song ngữ).
- **Bộ mô phỏng Dry-Run ngoại tuyến xác định:** Chạy thử từng bước ngay trên trình duyệt với phản hồi `EvidencePack`, `Cache-Control: no-store`, `HMAC-SHA256` và nhãn `VBHN` thực tế — không tốn lượt gọi API thương mại và không bao giờ lộ bí mật.
- **Liên kết mở nhanh 1-chạm:** Mở trực tiếp dự án **StackBlitz WebContainers**, không gian **CodeSandbox** hoặc kịch bản **Playwright** tương ứng ngay từ từng thẻ kịch bản.
- **Hỗ trợ đầy đủ bàn phím & song ngữ VI/EN:** Điều hướng thẻ bằng phím (`ArrowLeft`/`ArrowRight`/`Home`/`End`), sao chép mã nguồn/kết quả chỉ bằng 1 bấm và chuyển đổi Tiếng Việt / English tức thì.
- **Các công cụ kiểm tra ngoại tuyến đi kèm trên Cổng Tài liệu (`site/`):** Song song với `#interactive-walkthroughs`, Cổng Tài liệu còn tích hợp `#hs-fta-inspector` (trình kiểm tra 21 biểu thuế FTA), **`#hs-fta-calculator` (Trình mô phỏng Thuế Hải quan & Biểu thuế HS/FTA Việt Nam)** so sánh thuế MFN với các FTA ưu đãi (`EVFTA`, `ATIGA`, `CPTPP`, `RCEP`, `ACFTA`, `AKFTA`, `UKVFTA`) kèm nhãn C/O, đồng bộ thuế suất Apply tùy chỉnh, bảng tính chi tiết thuế nhập khẩu/TTĐB/GTGT theo CIF VND/USD và lệnh REST/CLI an toàn shell, **`#citation-eval-playground` (Trình kiểm tra Độ tin cậy Trích dẫn AI Pháp lý & Phát hiện Bịa đặt)** chấm điểm 4 trụ cột (0–100) trên 4 kịch bản mẫu cho `#545` Nghị định `01/2021/NĐ-CP` → `168/2025/NĐ-CP` (`2025-07-01`, gồm đối chiếu ngữ cảnh lịch sử thay thế dạng URI), tách bạch nguồn VBHN, cảnh báo độ trễ TTHC DVCQG (`1.001193`/`1.004602`/`2.002043`) và khuyến cáo miễn trừ EN/VI kèm lệnh CLI/Eval/MCP/REST, **`#einvoice-risk-playground` (Trình mô phỏng Rủi ro Hóa đơn điện tử & Ngưỡng 5 Triệu VNĐ)** với 4 kịch bản mẫu, kiểm tra chữ số kiểm tra MST Việt Nam, quy tắc thanh toán không tiền mặt Luật `48/2024/QH15`, lộ trình Nghị định `123/2020/NĐ-CP` → `70/2025/NĐ-CP` → `254/2026/NĐ-CP` và snippet REST/MCP/CLI/MISA-Base.vn, **`#tthc-drift-explorer` (Trình Khám phá TTHC DVCQG & Độ trễ Căn cứ Pháp lý `#545`)** với các kịch bản DVCQG chuẩn (`2.002043` Đăng ký doanh nghiệp `#545`, `1.001193` Đăng ký khai sinh, `1.004602` Lữ hành quốc tế, kiểm toán tùy chỉnh), chuyển mốc `as_of_date`, rào chắn fail-closed `>25` trích dẫn, liên kết `dichvucong.gov.vn` đã lọc và snippet REST/MCP/CLI/Webhook, **`#regulatory-impact-playground` (Trình mô phỏng So sánh Tác động Quy định)** mô phỏng `POST /v1/law/compliance/impact` & MCP `assess_regulatory_impact` với 4 kịch bản chuyển đổi pháp lý Việt Nam chuẩn (`enterprise_545`, `vat_cashless_5m`, `social_insurance_bhxh`, `einvoice_decree_254`), kiểm tra nghiêm `date_a <= date_b`, `#11148` `impact_basis`, tách văn bản sửa đổi gốc với `VBHN`, đối chiếu nghĩa vụ Trước/Sau và snippet REST/MCP/CLI/TypeScript/Python, **`#statutory-deadline-explorer` (Trình Khám phá Lịch Hạn Pháp định, Thuế & BHXH Việt Nam `.ics`)** phủ giai đoạn 2025–2027 (chọn loại hình/kỳ kê khai & tháng kết thúc năm tài chính FYE, mốc `2026-07-01` Luật `38/2019/QH14` -> `108/2025/QH15` & Nghị định `252/2026/NĐ-CP` Điều 24(2) TNDN tạm nộp cuối tháng + TMĐT `122/2025/QH15` & `248/2026/NĐ-CP` Điều 53 (`2027-06-30`), chuyển ngày lễ Điều 86 TT `80/2021/TT-BTC`, BHXH Điều 34(4) Luật `41/2024/QH15`, BCTC kiểm toán 90 ngày Luật `88/2015/QH13` Điều 29(3), xem trước/tải tệp `.ics` RFC 5545 chuẩn `CRLF` gập dòng 75-octet và snippet CLI/REST/MCP), **`#vn-industry-compliance-playground` (Sân chơi Tuân thủ Chuyên ngành Việt Nam)** với 4 tab WAI-ARIA cho Bất động sản (`31/2024/QH15`, `27/2023/QH15`, `29/2023/QH15` trần đặt cọc/tiến độ & thanh toán không tiền mặt), FinTech & AML (`14/2022/QH15`, `11/2023/QĐ-TTg`, `52/2024/NĐ-CP`, `2345/QĐ-NHNN`, `27/2025/TT-NHNN` ngưỡng LVR/STR `400 triệu` & sinh trắc học `10M/20M`), Y tế/Mỹ phẩm/TPBVSK (`06/2011/TT-BYT`, `15/2018/NĐ-CP`, `98/2021/NĐ-CP`, `16/2012/QH13` chọn hồ sơ & quét quảng cáo chữa bệnh) và Thuế Sàn TMĐT (`117/2025/NĐ-CP` `< 2026-07-01` -> `252/2026/NĐ-CP` Chương III Điều 44(2)(b) mức cao nhất & `122/2025/QH15` / `248/2026/NĐ-CP` Điều 53 `>= 2026-07-01` tính khấu trừ GTGT+TNCN kèm snippet CLI/REST/MCP), `#tthc-inspector` (kiểm tra mã & URL DVCQG TTHC), `#contract-playbook-inspector` (Playbook Pháp chế & Kiểm tra Trích dẫn hợp đồng), **`#bitemporal-timeline-inspector` (Trình trực quan hóa Dòng thời gian Pháp lý Song thời)** cho phép kéo mốc `as_of_date` đối chiếu lịch sử sửa đổi/thay thế của Đăng ký doanh nghiệp (`01/2021/NĐ-CP` → `168/2025/NĐ-CP`, Luật `90/2025/QH15`), Bảo vệ dữ liệu cá nhân (`13/2023/NĐ-CP` → `91/2025/QH15` + `356/2025/NĐ-CP`) và Thuế GTGT/Hóa đơn điện tử (`48/2024/QH15`, `70/2025/NĐ-CP`), **`#api-usage-estimator` (Công cụ Lập kế hoạch Sử dụng 22-MCP Free vs Paid)** đồng bộ chính xác 17 công cụ Free / 5 công cụ Paid từ `mcp/tools.json`, không bịa bảng giá và sinh lệnh REST/MCP an toàn shell, và **`#webhook-simulator` (Bộ mô phỏng Webhook Legal Watch)** ký & xác minh đủ 4 nhánh sự kiện `WebhookEvent` trực tiếp trên trình duyệt bằng Web Crypto (`crypto.subtle`) `HMAC-SHA256` kèm kiểm tra JSON lỗi `400`, sai lệch thời gian/chống phát lại và snippet xác minh Go/Node/Python.

---

## 2. 4 Mẫu Cloud Sandbox 1-Chạm (`examples/sandbox-templates/`, `v0.56.0`)

Bốn mẫu Node.js 22+ ESM độc lập (`@dos.ai/law` `^0.56.0`, 0 thư viện runtime bên thứ ba, tự chuyển về chế độ loopback `--mock` khi chạy ngoại tuyến) sẵn sàng khởi chạy chỉ bằng 1 bấm:

| # | Mẫu Sandbox | Năng lực & Cơ chế bảo vệ nổi bật | StackBlitz | CodeSandbox |
|---|---|---|---|---|
| 01 | [`legal-search-ts`](https://github.com/DOS/Luat/tree/main/examples/sandbox-templates/legal-search-ts) | Tra cứu pháp luật Việt Nam có trích dẫn `EvidencePack`, kiểm tra tham số `GET /catalog` `q` (`1..160` ký tự sau trim) trước HTTP và cảnh báo `degraded: true` + `Cache-Control: no-store` | [Mở trên StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/legal-search-ts) | [Mở trên CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/legal-search-ts/index.mjs) |
| 02 | [`webhook-verifier-ts`](https://github.com/DOS/Luat/tree/main/examples/sandbox-templates/webhook-verifier-ts) | Ký & xác minh hằng thời gian webhook Legal Watch `HMAC-SHA256` (`X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`) + bộ chống phát lại TTL giới hạn (`200` hợp lệ, `409` phát lại, `401` bị sửa/hết hạn) | [Mở trên StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/webhook-verifier-ts) | [Mở trên CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/webhook-verifier-ts/index.mjs) |
| 03 | [`mcp-agent-inspector`](https://github.com/DOS/Luat/tree/main/examples/sandbox-templates/mcp-agent-inspector) | Trình kiểm tra `MCP 2025-03-26` Streamable HTTP: chạy `initialize`, liệt kê đủ 22 công cụ qua `tools/list` và chạy thử 10 lệnh `tools/call` chỉ đọc an toàn (gồm `search_hs_codes`, `get_hs_tariff`, `search_procedures`, `get_procedure`; chặn cứng không gọi `subscribe_changes`) | [Mở trên StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/mcp-agent-inspector) | [Mở trên CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/mcp-agent-inspector/index.mjs) |
| 04 | [`templates-and-vbhn`](https://github.com/DOS/Luat/tree/main/examples/sandbox-templates/templates-and-vbhn) | Kiểm tra mã biểu mẫu hợp đồng tuyển chọn & kiểm chứng tải `.docx` (`PK\x03\x04`), kiểm tra Canonical ELI/AKN URI (`vn/...`) và phân biệt `VBHN` (`isConsolidatedLegalDocRef`) với văn bản quy phạm pháp luật gốc | [Mở trên StackBlitz](https://stackblitz.com/github/DOS/Luat/tree/main/examples/sandbox-templates/templates-and-vbhn) | [Mở trên CodeSandbox](https://codesandbox.io/p/github/DOS/Luat/main?file=/examples/sandbox-templates/templates-and-vbhn/index.mjs) |

### Chạy ngoại tuyến tại máy (Không cần cài đặt)

```bash
node examples/sandbox-templates/legal-search-ts/index.mjs --mock
node examples/sandbox-templates/webhook-verifier-ts/index.mjs --mock
node examples/sandbox-templates/mcp-agent-inspector/index.mjs --mock
node examples/sandbox-templates/templates-and-vbhn/index.mjs --mock

# Kiểm thử tự động cả 4 mẫu sandbox
node --test examples/sandbox-templates/tests/sandboxes.test.mjs
```

Cả bốn mẫu đều chặn cứng URL `http://` không phải loopback và URL chứa thông tin đăng nhập trước khi gửi yêu cầu mạng, đồng thời tự động ẩn `DOS_API_KEY`, Bearer token và khóa bí mật webhook khỏi stdout/stderr.

---

## 3. 5 Kịch bản Demo & Quay Video Playwright (`examples/playwright-demos/`)

[`examples/playwright-demos`](https://github.com/DOS/Luat/tree/main/examples/playwright-demos) kết hợp máy chủ demo loopback Node.js 22+ không phụ thuộc ngoài (`src/demo-server.mjs`) và bộ chạy kiểm chứng ngoại tuyến (`src/walkthrough-runner.mjs`) cùng **5 kịch bản Playwright E2E / quay video & trace sẵn dùng**:

| # | Kịch bản Playwright | Nội dung kiểm chứng & quay minh họa |
|---|---|---|
| 01 | [`01-docs-portal-explorer.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/01-docs-portal-explorer.spec.mjs.example) | Cổng tài liệu song ngữ VI/EN (`site/`), chuyển đổi giao diện sáng/tối, công cụ tương tác và các header bảo mật (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`) |
| 02 | [`02-legal-search-and-catalog-degraded.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/02-legal-search-and-catalog-degraded.spec.mjs.example) | Tra cứu `EvidencePack`, lớp chặn HTTP `400` khi `/catalog` có `q > 160` và biểu ngữ cảnh báo `degraded: true` + `Cache-Control: no-store` |
| 03 | [`03-templates-and-vbhn-badge.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/03-templates-and-vbhn-badge.spec.mjs.example) | Nhãn cảnh báo Văn bản hợp nhất `VBHN` chỉ dùng tham khảo (`non_normative_notice: true`) và tải xuống tệp hợp đồng `.docx` chuẩn PKZIP |
| 04 | [`04-legal-watch-webhook-replay.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/04-legal-watch-webhook-replay.spec.mjs.example) | Xác minh chữ ký `HMAC-SHA256` (`v1=<hex>`) hằng thời gian, từ chối dấu thời gian hết hạn, chặn header trùng lặp và bộ chống phát lại `X-DOS-Legal-Delivery-Id` |
| 05 | [`05-hs-and-tthc.spec.mjs.example`](https://github.com/DOS/Luat/blob/main/examples/playwright-demos/scenarios/05-hs-and-tthc.spec.mjs.example) | Tra cứu mã HS (`09012110`), so sánh thuế MFN và EVFTA 0% (`C/O EUR.1`), lớp chặn `page_size <= 50` TTHC, cảnh báo độ trễ căn cứ pháp lý (`1.000123`) và khuyến cáo miễn trừ song ngữ |

### Kiểm thử ngoại tuyến & Quay video Chromium tùy chọn tại máy

```bash
# 1. Kiểm thử xác định ngoại tuyến (0 cài đặt npm)
node examples/playwright-demos/src/walkthrough-runner.mjs --markdown
node --test examples/playwright-demos/tests/playwright-demos.test.mjs

# 2. Kiểm thử toàn vẹn liên kết chéo & chuẩn vệ sinh Wave v0.56.0
node --test tests/walkthroughs-and-sandboxes.test.mjs

# 3. Tùy chọn quay video .webm & trace Chromium cục bộ (tuyệt đối không commit node_modules/ hay test-results/)
cd examples/playwright-demos
cp playwright.config.mjs.example playwright.config.mjs
for f in scenarios/*.spec.mjs.example; do cp "$f" "${f%.example}"; done
npm install --no-save @playwright/test && npx playwright install chromium
npx playwright test --trace on
```

---

## Tài liệu liên quan

- [Bắt đầu nhanh (Quickstart)](../quickstart.md)
- [5 Bộ khởi tạo Web Full-Stack (Next.js, Nuxt, SvelteKit, FastAPI, Django)](./web-starters.md)
- [4 Bộ khởi tạo Di động & Edge (React Native/Expo, Flutter, Cloudflare Workers, Deno Deploy)](./mobile-and-edge.md)
- [8 SDK chính thức & CLI `dos-law-check`](./sdks.md)
- [Kiểm thử Hợp đồng, Phát hiện Trôi Schema & CI](../contract-testing.md)
