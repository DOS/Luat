# DOS Legal Core Rust SDK (`dos-law`)

> **Ngôn ngữ / Language:** [English](./README.md) | Tiếng Việt

SDK Rust chính thức **không phụ thuộc thư viện ngoài (zero-dependency)** (`edition = "2021"`, MSRV `1.75+`, `#![forbid(unsafe_code)]`, `Apache-2.0`) cho DOS Legal Core REST v1 API (`https://api.dos.ai/v1/law`) và máy chủ Streamable HTTP MCP `2025-03-26` (`https://api.dos.ai/mcp/law`).

## Tính năng chính

- **Không phụ thuộc crates.io:** Thuần Rust standard library — biên dịch và chạy `cargo test` hoàn toàn offline.
- **Đầy đủ 27 thao tác REST v1:** Tra cứu danh mục văn bản, tìm kiếm lai theo thời điểm, lấy điều khoản theo Canonical URI, hợp nhất văn bản theo ngày hiệu lực, kiểm tra hiệu lực, so sánh phiên bản, đồ thị quan hệ pháp luật, Legal Wiki, kiểm chứng trích dẫn, kiểm tra nghĩa vụ tuân thủ, đánh giá tác động pháp lý, đăng ký Legal Watch, phản hồi chuyên gia, ghi chú riêng của tổ chức, kiểm tra gói dịch vụ và tra cứu rủi ro doanh nghiệp (MST/HKD).
- **Đầy đủ 14 công cụ Streamable HTTP MCP `2025-03-26`:** Bắt tay `initialize`, duy trì `Mcp-Session-Id`, hỗ trợ cả phản hồi JSON lẫn SSE (`text/event-stream`), kèm phương thức tiện ích cho toàn bộ 14 công cụ chuẩn.
- **Bảo mật & đặc tả thuần Rust:**
  - Bộ phân tích/xuất JSON chuẩn RFC 8259 hỗ trợ đầy đủ Unicode và surrogate pairs (`JsonValue`).
  - SHA-256 (FIPS 180-4), HMAC-SHA256 (RFC 2104) và so sánh thời gian hằng `ct_eq`.
  - Phân tích & kiểm tra Canonical ELI/AKN URI (`specs/canonical-uri.md`).
  - Kiểm tra mã số thuế Việt Nam (`TaxCode`: 10 số, 10-3 chi nhánh, 12 số CCCD hộ kinh doanh) chuẩn ASCII nghiêm ngặt.
  - Xác thực chữ ký webhook HMAC-SHA256 với cửa sổ chống phát lại `±300s` và từ chối header trùng lặp.
- **`HttpTransport` linh hoạt:** `StdHttpTransport` mặc định dùng `std::net::TcpStream` thuần Rust cho `http://` và `curl --config -` qua stdin cho `https://` (không bao giờ để lộ `Authorization: Bearer ...` trên dòng lệnh `argv`/`ps`), đồng thời cho phép cắm adapter `reqwest` hoặc `ureq` trong môi trường sản xuất.

## Cài đặt

Cài đặt từ [crates.io](https://crates.io/crates/dos-law):

```bash
cargo add dos-law
```

Hoặc thêm trực tiếp vào tệp `Cargo.toml`:

```toml
[dependencies]
dos-law = "0.11"
```

Bản đóng gói sẵn `.crate` (ví dụ `dos-law-<version>.crate`, không phụ thuộc thư viện ngoài) cũng được đính kèm trên [GitHub Releases](https://github.com/DOS/Luat/releases) để phục vụ môi trường nội bộ hoặc cài đặt offline.

## Khởi động nhanh

```rust
use std::collections::BTreeMap;
use dos_law::{DosLawClient, DosLawMcpClient, JsonValue, is_valid_canonical_uri};

fn main() -> dos_law::Result<()> {
    assert!(is_valid_canonical_uri("vn/nd/2020/123-nd-cp/art-10/cl-2"));

    let api_key = std::env::var("DOS_API_KEY").expect("Cần đặt biến DOS_API_KEY");
    let client = DosLawClient::new(&api_key)?;

    let mut params = BTreeMap::new();
    params.insert("query".to_string(), JsonValue::from("hóa đơn điện tử"));
    params.insert("as_of_date".to_string(), JsonValue::from("2025-12-31"));
    let evidence_pack = client.search_laws(&JsonValue::Object(params))?;
    println!("Độ tin cậy: {:?}", evidence_pack.get_str("confidence"));

    // Streamable HTTP MCP 2025-03-26
    let mcp = DosLawMcpClient::new(&api_key)?;
    let init = mcp.initialize()?;
    println!("Phiên bản MCP: {:?}", init.get_str("protocolVersion"));
    Ok(())
}
```

## Tùy biến `HttpTransport` với `reqwest` / `ureq`

Triển khai trait `dos_law::HttpTransport` và truyền qua `DosLawClientConfig::with_transport` (hoặc `DosLawMcpClientConfig::with_transport`) để sử dụng HTTP/TLS client nội bộ như `reqwest` hoặc `ureq` (xem ví dụ đầy đủ tại [README.md](./README.md#custom-httptransport-adapter-reqwest--ureq)).

## Công cụ dòng lệnh (`dos-law-check`)

Crate đi kèm công cụ CLI không phụ thuộc thư viện ngoài (`#![forbid(unsafe_code)]`) mang tên `dos-law-check` để chẩn đoán kết nối, kiểm thử MCP nội bộ, xác thực/tải biểu mẫu `.docx` và tra cứu danh mục văn bản:

```bash
# Kiểm tra phiên bản SDK, tính hợp lệ HTTPS, REST /health và đầy đủ 18 công cụ MCP
cargo run --bin dos-law-check -- doctor --mock --json

# Chạy kiểm thử MCP 2025-03-26 với máy chủ loopback giả lập (initialize -> tools/list -> 6 tools/call an toàn)
cargo run --bin dos-law-check -- mcp-test --mock --all --json

# Kiểm tra offline mã biểu mẫu và đường dẫn tải chính thức của cơ quan nhà nước (không cần mạng)
cargo run --bin dos-law-check -- templates --validate-id curated:hop-dong-lao-dong --json
cargo run --bin dos-law-check -- templates --check-url https://dichvucong.gov.vn/files/mau-01.docx --json

# Tải biểu mẫu hợp đồng định dạng .docx (kiểm tra header PK\x03\x04 và chống ghi đè ngoài ý muốn)
DOS_API_KEY="dos_sk_..." cargo run --bin dos-law-check -- templates --docx curated:hop-dong-lao-dong --out hop-dong.docx

# Tra cứu danh mục văn bản pháp luật (kiểm tra q <= 160 ký tự trước khi gọi HTTP & cảnh báo degraded)
DOS_API_KEY="dos_sk_..." cargo run --bin dos-law-check -- catalog --q "hóa đơn điện tử" --limit 5
```

## Kiểm thử cục bộ

```bash
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
cargo build --bin conformance
cargo build --bin dos-law-check
```

## Giấy phép

Apache-2.0
