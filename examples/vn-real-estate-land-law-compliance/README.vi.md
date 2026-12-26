# DOS.AI Luật Việt Nam — Starter Kiểm tra Tuân thủ Bất động sản, Luật Đất đai (31/2024/QH15), Luật Nhà ở & Kinh doanh Bất động sản

> **CLI & HTTP Server Node.js 20+ ESM không phụ thuộc ngoài (zero-dependency)** giúp chủ đầu tư, sàn giao dịch, proptech và pháp chế tại Việt Nam rà soát hợp đồng đặt cọc, mua bán, thuê mua, cho thuê và chuyển nhượng quyền sử dụng đất (`.md`, `.txt`) cùng danh sách dự án/giao dịch JSON theo **mốc chuyển đổi bộ ba luật ngày `01/08/2024`** (**Luật Đất đai `31/2024/QH15`**, **Luật Nhà ở `27/2023/QH15`**, **Luật Kinh doanh bất động sản `29/2023/QH15`**) và ngưỡng không dùng tiền mặt **Luật Thuế GTGT `48/2024/QH15`** kết nối **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

English guide: [README.md](./README.md)

## Tính năng chính

- **Động cơ kiểm tra theo mốc thời gian `as_of_date` (`src/auditor.mjs`)** (mặc định ngày hiện tại theo múi giờ `Asia/Ho_Chi_Minh`, UTC+7):
  - **Phát hiện văn bản hết hiệu lực theo mốc chuyển đổi bộ ba luật `2024-08-01`** (Luật `43/2024/QH15`):
    - **Luật Đất đai**: cảnh báo `critical` (`HOLD`) khi viện dẫn `45/2013/QH13` (`vn/luat/2013/45-2013-qh13`) từ `2024-08-01` -> thay bằng **`31/2024/QH15`** (`vn/luat/2024/31-2024-qh15`).
    - **Luật Nhà ở**: cảnh báo `critical` (`HOLD`) khi viện dẫn `65/2014/QH13` (`vn/luat/2014/65-2014-qh13`) từ `2024-08-01` -> thay bằng **`27/2023/QH15`** (`vn/luat/2023/27-2023-qh15`).
    - **Luật Kinh doanh bất động sản**: cảnh báo `critical` (`HOLD`) khi viện dẫn `66/2014/QH13` (`vn/luat/2014/66-2014-qh13`) từ `2024-08-01` -> thay bằng **`29/2023/QH15`** (`vn/luat/2023/29-2023-qh15`).
  - **Trần tiến độ thanh toán nhà ở hình thành trong tương lai (Luật `29/2023/QH15`, hiệu lực `2024-08-01`):**
    - **Trần đặt cọc (Khoản 5 Điều 23):** tối đa **`<= 5%`** giá bán/cho thuê mua và chỉ được thu sau khi nhà ở đáp ứng đủ điều kiện đưa vào kinh doanh theo Điều 24.
    - **Trần thanh toán lần đầu (Khoản 1 Điều 25):** tối đa **`<= 30%`** giá trị hợp đồng, **đã bao gồm cả tiền đặt cọc**.
    - **Trần lũy kế trước bàn giao (Khoản 1–2 Điều 25):** tối đa **`<= 70%`** với chủ đầu tư trong nước, tối đa **`<= 50%`** với tổ chức kinh tế có vốn đầu tư nước ngoài (**FDI**) và hợp đồng thuê mua.
    - **Trần trước khi cấp sổ hồng / Giấy chứng nhận (Khoản 3 Điều 25):** tối đa **`<= 95%`** giá trị hợp đồng trước khi bên mua được cấp Giấy chứng nhận quyền sử dụng đất, quyền sở hữu tài sản gắn liền với đất.
    - **Kiểm tra điều kiện mở bán, bảo lãnh ngân hàng & hợp đồng hai giá (Điều 24, 26, 47):** phát hiện thiếu thông báo đủ điều kiện của Sở Xây dựng, thu cọc trước khi đủ điều kiện, miễn trừ trái luật nghĩa vụ bảo lãnh ngân hàng và điều khoản hợp đồng hai giá.
  - **Bắt buộc thanh toán qua ngân hàng & Ngưỡng GTGT `5.000.000 đồng`:**
    - **Điều 48 Luật `29/2023/QH15`:** chủ đầu tư dự án, doanh nghiệp kinh doanh BĐS và doanh nghiệp kinh doanh dịch vụ BĐS bắt buộc nhận thanh toán qua tài khoản ngân hàng hợp pháp tại Việt Nam (từ `2024-08-01`).
    - **Luật Thuế GTGT `48/2024/QH15` & Nghị định `181/2025/NĐ-CP` (hiệu lực `2025-07-01`):** bắt buộc chứng từ thanh toán không dùng tiền mặt đối với giao dịch **`>= 5.000.000 đồng`** để được khấu trừ thuế GTGT đầu vào (hạ từ mức `20.000.000 đồng` của Luật `13/2008/QH12`).
  - **Chuyển đổi Nghị định Đăng ký doanh nghiệp `#545` & Tách biệt VBHN:**
    - Phát hiện Nghị định `01/2021/NĐ-CP` (`vn/nd/2021/01-nd-cp`) hết hiệu lực từ `2025-07-01` -> thay thế bằng **`168/2025/NĐ-CP`** (`vn/nd/2025/168-nd-cp`).
    - Tách riêng **Văn bản hợp nhất (VBHN)** (ví dụ `04/VBHN-VPQH`, `vn/vbhn/...`) khỏi văn bản quy phạm pháp luật gốc đang có hiệu lực.
- **Kết nối DOS Legal Core REST v1 + Chế độ ngoại tuyến `--offline`:**
  - Chế độ trực tuyến gọi các tuyến chuẩn REST v1 tại `https://api.dos.ai/v1/law`:
    - `POST /v1/law/citations/verify`
    - `POST /v1/law/effectiveness`
    - `POST /v1/law/compliance/impact` (danh tính tenant gắn ở phía máy chủ qua Bearer token)
    - `GET /v1/law/templates` (lọc URL tải chính thức theo danh sách cho phép)
  - Quyết định **fail-closed** `HOLD` / `WARN` / `ALLOW` (mọi lỗi xác minh trực tuyến đều chuyển sang `HOLD`).
- **Sẵn sàng cho CI/CD & HTTP Server (`src/cli.mjs`, `src/server.mjs`, `src/reporters.mjs`):**
  - Xuất báo cáo **Markdown**, **JSON** và **SARIF 2.1.0** (`--format markdown|json|sarif`).
  - Cổng kiểm soát CI (`--fail-on-severity critical|high|medium|low|none`, trả về mã thoát `2` khi vượt ngưỡng).
  - HTTP Server bảo mật chạy cục bộ (`--serve`, mặc định `127.0.0.1:8791`).

## Hướng dẫn nhanh

### 1. Chạy bản mẫu ngoại tuyến (Không cần mạng / Không cần API key)

```bash
node examples/vn-real-estate-land-law-compliance/src/cli.mjs --offline --as-of 2026-07-01
```

### 2. Rà soát hợp đồng mua bán nhà ở hình thành trong tương lai & xuất SARIF 2.1.0

```bash
node examples/vn-real-estate-land-law-compliance/src/cli.mjs \
  examples/vn-real-estate-land-law-compliance/samples/sample-offplan-sale-contract-legacy.md \
  --offline \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity high \
  --out real-estate-compliance.sarif
```

### 3. Rà soát danh sách dự án / giao dịch JSON

```bash
node examples/vn-real-estate-land-law-compliance/src/cli.mjs \
  examples/vn-real-estate-land-law-compliance/samples/sample-project-batch-legacy.json \
  --offline \
  --as-of 2026-07-01 \
  --include-impact \
  --include-templates \
  --format json
```

### 4. Khởi động HTTP Server kiểm tra tuân thủ

```bash
node examples/vn-real-estate-land-law-compliance/src/cli.mjs --serve --offline --host 127.0.0.1 --port 8791
```

Các endpoint:
- `GET /healthz`
- `POST /v1/real-estate/audit/document`
- `POST /v1/real-estate/audit/batch`
- `POST /v1/real-estate/citations/verify`
- `POST /v1/real-estate/effectiveness`
- `POST /v1/real-estate/compliance/impact`
- `GET /v1/real-estate/templates`

## Mô hình bảo mật

- **Không phụ thuộc thư viện bên ngoài**: Chỉ dùng Node.js >= 20 ESM tích hợp sẵn (`node:fs`, `node:http`, `node:path`, `node:crypto`, `fetch`).
- **Chống SSRF & Chuyển hướng (Redirect)**: Chỉ cho phép gọi HTTPS tới `https://api.dos.ai/v1/law` và `https://beta-api.dos.ai/v1/law` (loopback HTTP chỉ bật qua `--allow-loopback` cho kiểm thử), chặn dải IP nội bộ/IPv6/cloud metadata và từ chối mọi phản hồi 3xx bằng `redirect: "manual"`.
- **Giới hạn gói tin (`413`), kiểm soát Host/Content-Type & Chặn rò rỉ `dos_sk_` trước HTTP**: Từ chối header `Host` ngoài loopback (`403 FORBIDDEN_HOST`, có thể cấu hình qua `--allowed-hosts` / `RE_COMPLIANCE_ALLOWED_HOSTS` khi đặt sau cổng TLS nội bộ), yêu cầu `Content-Type: application/json` cho `POST` (`415`), từ chối mọi yêu cầu chứa chuỗi `dos_sk_` (thô hoặc mã hóa `%`) trong URL, header hoặc body (`400 CLIENT_API_KEY_FORBIDDEN`), giới hạn dung lượng body an toàn trên Node >=20 (`413 PAYLOAD_TOO_LARGE`) và đóng luồng dư sạch sẽ (`req.destroy()`).
- **Cô lập thư mục làm việc & Chặn Symlink**: Mọi tệp đầu vào và đường dẫn `--out` phải nằm trong `--workspace`, từ chối `..` và mọi symlink.
- **Ẩn bí mật sâu (Deep Secret Redaction)**: Tự động che giấu `dos_sk_*`, `whsec_*`, `Bearer`, `x-api-key` trong mọi log, lỗi và báo cáo.

## Kiểm thử

```bash
node --test examples/vn-real-estate-land-law-compliance/test/*.test.mjs tests/vn-real-estate-land-law-compliance.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm pháp lý & thuế / Legal & Tax Advice Disclaimer

> **VI:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn môi giới/công chứng bất động sản. Kết quả rà soát tự động Luật Đất đai (`31/2024/QH15`), Luật Nhà ở (`27/2023/QH15`), Luật Kinh doanh bất động sản (`29/2023/QH15`), Luật Thuế GTGT (`48/2024/QH15`) và xác minh trích dẫn pháp luật Việt Nam chỉ mang tính tham khảo. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/) và cổng thông tin chính thức của cơ quan nhà nước, đồng thời tham vấn luật sư, chuyên gia thuế hoặc công chứng viên có thẩm quyền trước khi ký kết hợp đồng đặt cọc, mua bán, cho thuê hay chuyển nhượng quyền sử dụng đất.
>
> **EN:** Not legal advice, not tax advice, and not real estate brokerage or notarization counsel. Automated Vietnam Land Law (`31/2024/QH15`), Housing Law (`27/2023/QH15`), Real Estate Business Law (`29/2023/QH15`), VAT Law (`48/2024/QH15`), and statutory citation checks are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on [https://luat.app/](https://luat.app/) and official government portals, and consult licensed Vietnamese legal, tax, or notary professionals before executing property deposit, sale, lease, or land-use-right transfer transactions.
