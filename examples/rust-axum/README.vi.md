# DOS Legal Core — Mẫu khởi tạo doanh nghiệp Rust 1.75+ & Axum

[English](./README.md)

Mẫu khởi tạo doanh nghiệp Rust 1.75+ được xây dựng trên bộ SDK chính thức không phụ thuộc ngoài [`dos-law`](../../sdks/rust/README.vi.md) (`https://api.dos.ai/v1/law`), áp dụng `#![forbid(unsafe_code)]`, không dùng bất kỳ crate bên ngoài nào cho lõi thư viện và kiểm thử ngoại tuyến, kèm mẫu tích hợp **Axum 0.8** `Router` / `tower::Layer` sẵn sàng sao chép vào dịch vụ thực tế.

> **Bảo mật:** Không bao giờ ghi cứng khóa API `dos_sk_...` thật hoặc khóa bí mật ký webhook `whsec_...` trong mã nguồn. Luôn truyền qua biến môi trường (`DOS_API_KEY`, `DOS_LEGAL_WEBHOOK_SECRET`).

## Thành phần đi kèm

| Tệp | Mục đích |
|---|---|
| [`Cargo.toml`](./Cargo.toml) | Crate thuần thư viện chuẩn (`edition = "2021"`, `rust-version = "1.75"`, `Apache-2.0`, `publish = false`), chỉ phụ thuộc duy nhất vào `dos-law = { path = "../../sdks/rust" }` |
| [`src/replay_cache.rs`](./src/replay_cache.rs) | Bộ nhớ đệm chống trùng lặp `delivery_id` giới hạn dung lượng, an toàn đa luồng (`Mutex`) có tự động xóa theo TTL |
| [`src/webhook_guard.rs`](./src/webhook_guard.rs) | Bộ xác thực chữ ký HMAC-SHA256 thời gian hằng cho `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, `X-DOS-Legal-Signature: v1=...`; kiểm soát kích thước tối đa (`1 MiB`), cửa sổ chống phát lại (`±300 giây`), tính lũy đẳng (`Accepted`, `Duplicate`, `Unauthorized`, `PayloadTooLarge`) và phân loại đủ 4 nhánh sự kiện theo `specs/webhook-events.schema.json` |
| [`src/compliance_guard.rs`](./src/compliance_guard.rs) | Dịch vụ `LegalComplianceService` theo nguyên tắc đóng an toàn (fail-closed): kiểm toán trích dẫn & tách Văn bản hợp nhất (VBHN) qua `is_consolidated_legal_doc_ref`, tạm giữ thanh toán rủi ro nhà cung cấp hóa đơn điện tử (`EXECUTION_GATE_BLOCKED`, Gate 4, mốc `2022-07-01`), và kiểm toán `impact_basis` của `assess_regulatory_impact` |
| [`src/lib.rs`](./src/lib.rs) & [`src/main.rs`](./src/main.rs) | Giao diện thư viện (`#![forbid(unsafe_code)]`) và trình chạy CLI hỗ trợ chế độ ngoại tuyến `--mock` |
| [`adapters/axum_router.rs.example`](./adapters/axum_router.rs.example) | Mẫu tích hợp trực tiếp Axum 0.8 (`Router`, `State`, `HeaderMap`, `Bytes`) và lớp trung gian `tower::Layer` |
| [`tests/starter_tests.rs`](./tests/starter_tests.rs) | Bộ kiểm thử tích hợp ngoại tuyến 100% bằng `TcpListener` nội bộ: xác minh webhook hợp lệ/giả mạo/hết hạn/phát lại/vượt dung lượng, tạm giữ thanh toán fail-closed, tách VBHN và kiểm tra `impact_basis` |

## Chạy nhanh (100% ngoại tuyến)

Chạy bản minh họa ngoại tuyến (tự khởi tạo máy chủ giả lập cục bộ và chạy thử `WebhookGuard` cùng 3 luồng `LegalComplianceService`, không gọi mạng ra ngoài):

```bash
cd examples/rust-axum
cargo run --offline -- --mock
```

Kiểm tra định dạng mã, phân tích tĩnh và chạy toàn bộ kiểm thử ngoại tuyến:

```bash
cd examples/rust-axum
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --offline
```

## Chạy trực tiếp với `https://api.dos.ai/v1/law`

```bash
cd examples/rust-axum
DOS_API_KEY="dos_sk_..." \
DOS_TAX_CODE="0101234567" \
DOS_INVOICE_DATE="2026-03-15" \
cargo run
```

## Tích hợp vào dịch vụ Axum 0.8

Sao chép [`adapters/axum_router.rs.example`](./adapters/axum_router.rs.example) vào crate Axum của bạn và bổ sung `axum = "0.8"`, `bytes = "1"`, `tokio`, `tower = "0.5"` vào `Cargo.toml` của dịch vụ.

Các nguyên tắc bảo mật và tuân thủ trọng yếu trong mẫu:

1. **Giữ nguyên `Bytes` gốc và các header trùng tên** trước khi phân tích JSON để `dos_law::verify_webhook_signature` đối chiếu đúng từng byte gốc và từ chối header `X-DOS-Legal-*` trùng lặp không phân biệt chữ hoa/thường.
2. **Tách lời gọi đồng bộ của `DosLawClient`** sang `tokio::task::spawn_blocking` trong handler bất đồng bộ của Axum để không làm nghẽn luồng thực thi Tokio.
3. **Đóng an toàn (fail-closed) tại mọi cổng tuân thủ:**
   - Tạm giữ lệnh chi khi `check_invoice_vendor_risk` trả về `EXECUTION_GATE_BLOCKED`, `OUT_OF_MODERN_EINVOICE_WINDOW`, chế độ Gate 4 chưa được duyệt hoặc có thông báo rủi ro bất lợi.
   - Không trích dẫn Văn bản hợp nhất (VBHN) làm căn cứ pháp lý trực tiếp; luôn tách riêng VBHN khỏi văn bản sửa đổi, bổ sung có hiệu lực bằng `dos_law::is_consolidated_legal_doc_ref`.
   - Yêu cầu chuyên gia pháp chế rà soát thủ công khi `assess_regulatory_impact` trả về `impact_basis` là `unmapped_text_change`, giá trị chưa nhận diện hoặc `human_review_required = true`.

## Giấy phép

Apache-2.0 — xem [`LICENSE`](../../LICENSE).
