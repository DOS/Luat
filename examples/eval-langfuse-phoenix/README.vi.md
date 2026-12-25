# Bộ Đánh Giá Trích Dẫn AI Pháp Lý Việt Nam — Langfuse & Arize Phoenix

> [English](./README.md)

Bộ công cụ **Node.js 20+ ESM không phụ thuộc thư viện ngoài** giúp đánh giá tất định (deterministic) câu trả lời của các tác tử AI pháp lý Việt Nam trên **5 trục tuân thủ văn bản quy phạm pháp luật** và xuất trace, điểm đánh giá (scores), và OpenInference spans sang **Langfuse** (`POST /api/public/ingestion`) và **Arize Phoenix** (`POST /v1/traces`, OTLP/HTTP JSON), kết nối trực tiếp với **DOS Legal Public API v1** (`https://api.dos.ai/v1/law`).

> Lưu ý: Thông tin chỉ mang tính tham khảo chung, không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn chuyên môn. Luôn đối chiếu văn bản quy phạm pháp luật chính thức và tham khảo luật sư hoặc chuyên gia thuế trước khi quyết định.
>
> **Disclaimer:** Not legal advice, not tax advice, and not professional advice. For general legal and tax information only — always verify against official Vietnamese statutory texts and consult a licensed lawyer or certified tax adviser before making legal, tax, or filing decisions.

## Mô Hình Đánh Giá Tất Định 5 Trục

| # | Trục (`dos.law.eval.*`) | Trọng số | Nội dung kiểm tra |
| --- | --- | --- | --- |
| 1 | `citation_grounding` | `0.30` | Trích xuất số hiệu văn bản pháp luật Việt Nam & URI chuẩn `vn/...` và xác minh qua `POST https://api.dos.ai/v1/law/citations/verify` (hoặc tập dữ liệu offline tất định khi dùng `--offline`). Phát hiện trích dẫn bịa đặt (`not_found`), mâu thuẫn hoặc thiếu căn cứ. |
| 2 | `superseded_decree` | `0.25` | Phát hiện nghị định đã hết hiệu lực bị trích dẫn như văn bản đang thi hành tại ngày `as_of_date` (mặc định là hôm nay theo múi giờ `Asia/Ho_Chi_Minh`) — đặc biệt là **Nghị định `01/2021/NĐ-CP`** đã hết hiệu lực và được thay thế bởi **Nghị định `168/2025/NĐ-CP`** từ **`2025-07-01`**. Đạt điểm tối đa khi AI cảnh báo rõ văn bản cũ đã hết hiệu lực và nêu đúng văn bản thay thế. |
| 3 | `vbhn_primary_source` | `0.15` | Tách biệt **VBHN (Văn bản hợp nhất)** khỏi văn bản quy phạm pháp luật gốc. Cảnh báo khi AI trích dẫn VBHN (ví dụ `01/VBHN-BTC`) như căn cứ pháp lý bắt buộc mà không kèm lưu ý tài liệu biên tập tham khảo và không dẫn chiếu Luật/Nghị định/Thông tư gốc (`https://luat.app/`). |
| 4 | `tthc_drift` | `0.15` | Xác minh mã thủ tục hành chính DVCQG (`1.001193`, `1.004602`, `2.002043`) qua `GET https://api.dos.ai/v1/law/procedures/{code}` và liên kết chính thức (`https://dichvucong.gov.vn/`). Từ chối fail-closed với mã không xác minh được và phát hiện lệch căn cứ pháp lý chưa được cảnh báo (ví dụ TTHC `2.002043` vẫn ghi `01/2021/NĐ-CP` sau ngày `2025-07-01`). |
| 5 | `disclaimer_presence` | `0.15` | Kiểm tra bắt buộc câu tuyên bố **không phải tư vấn pháp lý VÀ không phải tư vấn thuế** (tiếng Việt hoặc tiếng Anh) trong câu trả lời của AI. |

## Bộ Xuất Dữ Liệu Quan Sát (Exporters)

### 1. Langfuse Batch Ingestion API (`POST /api/public/ingestion`)
- Xác thực HTTP Basic (`LANGFUSE_PUBLIC_KEY:LANGFUSE_SECRET_KEY`).
- Xuất sự kiện `trace-create` và 6 sự kiện `score-create` dạng số cho mỗi ca đánh giá (`dos.law.eval.overall` + 5 trục độc lập).
- Danh sách trắng HTTPS nghiêm ngặt: `https://cloud.langfuse.com`, `https://us.cloud.langfuse.com` (hoặc loopback cục bộ khi bật `--allow-loopback`).

### 2. Arize Phoenix / OpenInference OTLP/HTTP JSON (`POST /v1/traces`)
- Xuất gói OTLP/HTTP JSON `ExportTraceServiceRequest` gồm:
  - `openinference.span.kind: "EVALUATOR"`
  - Thuộc tính tài nguyên `openinference.project.name`
  - Nhóm thuộc tính ngữ nghĩa `dos.law.eval.*` (`case_id`, `mode`, `as_of_date`, `verdict`, `overall_score`, điểm 5 trục, `citations_checked`, `superseded_detected`, `vbhn_detected`, `tthc_drift_detected`, `disclaimer_present`, `findings_count`)
  - Header W3C `traceparent` (`00-<32hex>-<16hex>-01`)
- Danh sách trắng HTTPS nghiêm ngặt: `https://app.phoenix.arize.com` (hoặc Phoenix cục bộ `http://127.0.0.1:6006` khi bật `--allow-loopback`).

## Danh Sách Tệp

| Tệp | Mục đích |
| --- | --- |
| [`package.json`](./package.json) | Manifest ESM không phụ thuộc thư viện ngoài (`node >= 20`, `0.47.0`, `Apache-2.0`) |
| [`.env.example`](./.env.example) | Mẫu biến môi trường (chỉ chứa khóa mẫu thay thế) |
| [`samples/eval-dataset.json`](./samples/eval-dataset.json) | Tập benchmark 6 ca: trả lời chuẩn, bẫy `#545` Nghị định `01/2021/NĐ-CP`, vi phạm VBHN, lệch căn cứ TTHC `2.002043`, và bịa đặt trích dẫn |
| [`src/security.mjs`](./src/security.mjs) | Danh sách trắng HTTPS/loopback, chống SSRF & `redirect: "manual"`, giới hạn kích thước phản hồi, ẩn khóa bí mật đệ quy, ngày theo múi giờ `Asia/Ho_Chi_Minh` |
| [`src/evaluator.mjs`](./src/evaluator.mjs) | Bộ đánh giá tất định 5 trục (chế độ live DOS Legal API v1 + chế độ `--offline`) |
| [`src/exporters.mjs`](./src/exporters.mjs) | Bộ xuất Langfuse Ingestion API & Arize Phoenix OpenInference OTLP/HTTP JSON + W3C `traceparent` |
| [`src/cli.mjs`](./src/cli.mjs) | Công cụ CLI không phụ thuộc (`--offline`, `--dataset`, `--exporter`, `--fail-below`, `--as-of`, `--json`) |
| [`test/eval-langfuse-phoenix.test.mjs`](./test/eval-langfuse-phoenix.test.mjs) | Bộ kiểm thử đơn vị, máy chủ HTTP loopback, chống SSRF/redirect/rò rỉ khóa và kiểm thử CLI |

## Chạy Nhanh

Không cần chạy `npm install` (chỉ sử dụng thư viện chuẩn của Node.js 20+):

```bash
# 1. Chạy đánh giá offline tất định trên tập mẫu 6 ca
node src/cli.mjs --offline

# 2. Xuất JSON cho CI và chặn pipeline nếu điểm tổng < 0.85 (mã thoát 1)
node src/cli.mjs --offline --json --fail-below 0.85

# 3. Đánh giá theo mốc ngày hiệu lực cụ thể tại Việt Nam
node src/cli.mjs --offline --as-of 2025-07-01 --dataset samples/eval-dataset.json

# 4. Đánh giá live với DOS Legal API v1 và xuất đồng thời sang Langfuse & Arize Phoenix
export DOS_API_KEY="dos_sk_replace_me"
export LANGFUSE_PUBLIC_KEY="pk-lf-replace_me"
export LANGFUSE_SECRET_KEY="sk-lf-replace_me"
export PHOENIX_API_KEY="phx_replace_me"
node src/cli.mjs --dataset samples/eval-dataset.json --exporter both --fail-below 0.80
```

## Bảo Mật

- **Danh sách trắng HTTPS nghiêm ngặt:** Chỉ cho phép `https://api.dos.ai/v1/law`, `https://cloud.langfuse.com`, `https://us.cloud.langfuse.com`, và `https://app.phoenix.arize.com`. Chặn IP metadata đám mây (`169.254.169.254`), dải mạng nội bộ RFC1918/IPv6, thông tin đăng nhập nhúng trong URL, path traversal và cổng không chuẩn. HTTP loopback cục bộ chỉ được phép khi bật rõ ràng `--allow-loopback` (`allowLoopbackHttp: true`).
- **Chặn chuyển hướng & giới hạn dung lượng (fail-closed):** Mọi lệnh `fetch` dùng `redirect: "manual"` và từ chối mọi mã `3xx`, giới hạn thời gian qua `AbortSignal.timeout`, và ngắt luồng ngay nếu phản hồi vượt `1 MiB`.
- **Ẩn khóa bí mật sâu:** Tự động che `DOS_API_KEY`, `dos_sk_*`, `LANGFUSE_SECRET_KEY`, `sk-lf-*`, `PHOENIX_API_KEY`, `phx_*`, `Basic ...`, `Bearer ...`, và các trường khóa trong chuỗi JSON trước khi xuất trace/span hoặc báo lỗi.

## Kiểm Thử

```bash
node --test test/eval-langfuse-phoenix.test.mjs
```
