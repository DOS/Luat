# DOS.AI Vietnamese Law — Bộ Khởi Tạo Tuân Thủ FinTech, Thanh Toán Không Dùng Tiền Mặt (52/2024/NĐ-CP) & Phòng Chống Rửa Tiền (14/2022/QH15)

> **CLI & HTTP Server loopback không phụ thuộc thư viện ngoài (Node.js 20+ ESM)** giúp doanh nghiệp FinTech, tổ chức trung gian thanh toán và phòng tài chính rà soát lô giao dịch/giải ngân (CSV RFC 4180 & JSON) và quy chế tuân thủ (`.md`, `.txt`) theo **Luật Phòng, chống rửa tiền `14/2022/QH15`**, **Quyết định `11/2023/QĐ-TTg`**, **Nghị định `52/2024/NĐ-CP`**, **Quyết định `2345/QĐ-NHNN` & Thông tư `17/2024/TT-NHNN`**, **Luật Thuế GTGT `48/2024/QH15`** và **Luật Bảo vệ dữ liệu cá nhân `91/2025/QH15`** thông qua **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

English guide: [README.md](./README.md)

## Tính năng chính

- **Bộ máy kiểm tra tuân thủ theo mốc thời gian `as_of_date` (`src/auditor.mjs`)** (mặc định ngày hiện tại theo múi giờ `Asia/Ho_Chi_Minh`, UTC+7):
  - **Báo cáo giao dịch giá trị lớn & phát hiện chia nhỏ giao dịch (AML `14/2022/QH15` Điều 25–26 & `11/2023/QĐ-TTg`):**
    - Cảnh báo `critical` (`HOLD`) đối với giao dịch `>= 400.000.000 VND` chưa đánh dấu báo cáo giao dịch lớn (`str_filed=false`).
    - Phát hiện hành vi chia nhỏ giao dịch (split-structuring) cùng khách hàng trong cùng ngày (nhiều giao dịch dưới `400.000.000 VND` cộng dồn `>= 400.000.000 VND`) ở mức `critical` (`HOLD`).
  - **Cổng xác thực sinh trắc học bắt buộc của NHNN (`2345/QĐ-NHNN` -> `50/2024/TT-NHNN`, sửa đổi bởi `77/2025/TT-NHNN` & `17/2024/TT-NHNN`, hiệu lực `2024-07-01`):**
    - Bắt buộc xác thực sinh trắc học (CCCD gắn chip / VNeID mức 2) cho giao dịch chuyển tiền điện tử **khách hàng cá nhân** `> 10.000.000 VND`/lần hoặc tổng cộng dồn trong ngày `> 20.000.000 VND`/khách hàng (`HOLD` từ `2024-07-01`; `WARN` tư vấn chuyển tiếp trước `2024-07-01`; chuyển căn cứ từ `2345/QĐ-NHNN` sang Thông tư `50/2024/TT-NHNN` từ `2025-01-01` và bổ sung Thông tư `77/2025/TT-NHNN` từ `2026-03-01`).
    - Hỗ trợ trường tùy chọn `customer_type` (`loai_khach_hang`) nhận giá trị `individual` (`ca_nhan`) hoặc `organization` (`to_chuc`, `doanh_nghiep`). Từ `2026-03-01`, nếu bỏ trống hoặc giá trị không hợp lệ thì giả định `individual` kèm ghi chú rõ; nếu là `organization` thì phát cảnh báo `WARN` rà soát thủ công theo lộ trình Điều 10 & Điều 12 của Thông tư `77/2025/TT-NHNN` (`2026-03-01` hiệu lực chung, `2026-07-01` đơn vị hỗn hợp, `2026-10-01` đơn vị chỉ phục vụ tổ chức) thay vì áp cổng chặn `HOLD` `10M`/`20M` của cá nhân.
  - **Phát hiện văn bản hết hiệu lực/bị thay thế & tách biệt VBHN:**
    - Nghị định `101/2012/NĐ-CP` -> **`52/2024/NĐ-CP`** (hiệu lực `2024-07-01`)
    - Luật PCRT `07/2012/QH13` -> **`14/2022/QH15`** (hiệu lực `2023-03-01`) & Quyết định `20/2013/QĐ-TTg` -> **`11/2023/QĐ-TTg`** (`2023-12-01`)
    - Luật Thuế GTGT **`48/2024/QH15`** & Nghị định **`181/2025/NĐ-CP`** (ngưỡng chứng từ thanh toán không dùng tiền mặt **`5.000.000 VND`** từ `2025-07-01`, giảm từ `20.000.000 VND`)
    - Nghị định `13/2023/NĐ-CP` -> Luật Bảo vệ dữ liệu cá nhân **`91/2025/QH15`** (hiệu lực `2026-01-01`)
    - Tách biệt rõ **Văn bản hợp nhất (VBHN)** (ví dụ `05/VBHN-NHNN`, `12/VBHN-NHNN`, `vn/vbhn/...`) khỏi văn bản quy phạm pháp luật gốc.
- **Tích hợp trực tuyến DOS Legal Core REST v1 + Chế độ ngoại tuyến `--offline` đồng nhất:**
  - Chế độ trực tuyến gọi đúng các endpoint chuẩn tại `https://api.dos.ai/v1/law`:
    - `POST /v1/law/citations/verify`
    - `POST /v1/law/effectiveness`
    - `POST /v1/law/risk/lookup` (chỉ dùng POST JSON — không truyền MST qua GET URL)
  - Cơ chế khóa an toàn (fail-closed) `HOLD` / `WARN` / `ALLOW` (mọi lỗi kết nối trực tuyến đều ép `HOLD`).
- **Xuất báo cáo & HTTP Server bảo mật (`src/reporters.mjs`, `src/server.mjs`, `src/cli.mjs`):**
  - Hỗ trợ **Markdown**, **JSON**, **SARIF 2.1.0**, và **CSV RFC 4180 chống chèn công thức (formula injection)** (`--format markdown|json|sarif|csv`).
  - Cổng CI `--fail-on-severity critical|high|medium|low|none` (thoát mã `2` khi vượt ngưỡng).
  - HTTP server lắng nghe trên loopback `127.0.0.1` (`--serve`, cổng mặc định `8790`).

## Bắt đầu nhanh

### 1. Chạy Demo ngoại tuyến (không cần mạng / API key)

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs --offline --as-of 2026-07-01
```

### 2. Rà soát lô giao dịch thanh toán (CSV / JSON) & xuất SARIF 2.1.0 / CSV an toàn

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs \
  examples/vn-fintech-aml-payments-compliance/samples/sample-payment-batch.csv \
  --offline \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity high \
  --out fintech-aml.sarif
```

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs \
  examples/vn-fintech-aml-payments-compliance/samples/sample-payment-batch.csv \
  --offline \
  --as-of 2026-07-01 \
  --format csv
```

### 3. Rà soát quy chế FinTech / AML / Bảo vệ dữ liệu (`.md` / `.txt`)

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs \
  examples/vn-fintech-aml-payments-compliance/samples/sample-fintech-policy-legacy.md \
  --offline \
  --as-of 2026-07-01
```

### 4. Khởi chạy HTTP Compliance Server (Loopback)

```bash
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs --serve --offline --host 127.0.0.1 --port 8790
```

Các endpoint hỗ trợ:
- `GET /healthz`
- `POST /v1/fintech/audit/batch`
- `POST /v1/fintech/audit/document`
- `POST /v1/fintech/citations/verify`
- `POST /v1/fintech/effectiveness`
- `POST /v1/fintech/risk/lookup`

### 5. Chạy chế độ trực tuyến với DOS Legal Core (`https://api.dos.ai/v1/law`)

Lấy API key tại [https://luat.app/api-mcp](https://luat.app/api-mcp):

```bash
export DOS_API_KEY="your_server_side_dos_api_key"
node examples/vn-fintech-aml-payments-compliance/src/cli.mjs \
  examples/vn-fintech-aml-payments-compliance/samples/sample-payment-batch.csv \
  --as-of 2026-07-01
```

## Mô hình bảo mật

- **Không phụ thuộc thư viện bên ngoài**: Chỉ sử dụng module chuẩn Node.js >= 20 ESM (`node:fs`, `node:http`, `node:path`, `node:crypto`, `fetch` gốc).
- **Chống SSRF & Chặn chuyển hướng (Redirect)**: Chỉ cho phép gọi tới `https://api.dos.ai/v1/law` và `https://beta-api.dos.ai/v1/law` (loopback HTTP chỉ bật qua `--allow-loopback` khi test), chặn IP nội bộ RFC1918/IPv6/cloud metadata và đặt `redirect: "manual"` để khóa an toàn mọi phản hồi 3xx.
- **Giới hạn kích thước body (`413`) & Chặn rò rỉ `dos_sk_` trước HTTP**: Từ chối mọi yêu cầu chứa `dos_sk_` (thô, percent-encoded hoặc unicode-escaped) trong URL, header hay body (`400 CLIENT_API_KEY_FORBIDDEN`) và giới hạn stream body an toàn trên Node >= 20 (`413 PAYLOAD_TOO_LARGE`).
- **Chống Prototype Pollution & Chống chèn công thức CSV**: Trình phân tích CSV/JSON dùng `Object.hasOwn`, map không prototype, giới hạn số dòng và vô hiệu hóa công thức bảng tính (`neutralizeCsvFormula`) khi xuất CSV.
- **Cách ly thư mục làm việc & Chặn Symlink**: Mọi đường dẫn đầu vào và `--out` bắt buộc nằm trong `--workspace` và không chấp nhận symlink.
- **Che giấu bí mật đa tầng**: Tự động che `dos_sk_*`, `whsec_*`, `Bearer`, `x-api-key` và chuỗi bí mật trong mọi log, lỗi và báo cáo JSON/Markdown/CSV/SARIF.

## Kiểm thử

```bash
node --test examples/vn-fintech-aml-payments-compliance/test/*.test.mjs tests/vn-fintech-aml-payments-compliance.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm pháp lý & thuế / Legal & Tax Advice Disclaimer

> **VI:** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế tư vấn tuân thủ ngân hàng, trung gian thanh toán hoặc phòng chống rửa tiền (AML) có thẩm quyền. Kết quả rà soát tự động theo Luật Phòng, chống rửa tiền (`14/2022/QH15`), Quyết định `11/2023/QĐ-TTg`, Nghị định `52/2024/NĐ-CP`, quy định xác thực sinh trắc học của NHNN (Quyết định `2345/QĐ-NHNN` & Thông tư `17/2024/TT-NHNN`), Luật Thuế GTGT (`48/2024/QH15`) và Luật Bảo vệ dữ liệu cá nhân (`91/2025/QH15`) chỉ mang tính tham khảo. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/) và cổng thông tin chính thức của Ngân hàng Nhà nước Việt Nam ([https://www.sbv.gov.vn/](https://www.sbv.gov.vn/)), đồng thời tham vấn luật sư, chuyên gia thuế hoặc bộ phận tuân thủ AML trước khi giải ngân, nộp báo cáo giao dịch lớn/đáng ngờ hoặc ban hành quy chế thanh toán.
>
> **EN:** Not legal advice, not tax advice, and not licensed banking, payment, or AML compliance advice. Automated checks against Vietnam AML Law (`14/2022/QH15`), Decision `11/2023/QĐ-TTg`, Decree `52/2024/NĐ-CP`, SBV biometric authentication rules (Decision `2345/QĐ-NHNN` & Circular `17/2024/TT-NHNN`), VAT Law (`48/2024/QH15`), and Personal Data Protection Law (`91/2025/QH15`) are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on [https://luat.app/](https://luat.app/) and official State Bank of Vietnam ([https://www.sbv.gov.vn/](https://www.sbv.gov.vn/)) or government portals, and consult licensed Vietnamese legal, tax, or AML compliance counsel before executing disbursements, filing STR/LVR reports, or publishing payment policies.
