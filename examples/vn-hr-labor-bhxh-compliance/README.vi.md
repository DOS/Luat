# DOS.AI Luật Việt Nam — Starter Kiểm tra Tuân thủ Nhân sự, Hợp đồng Lao động & BHXH (Luật 41/2024/QH15)

> **CLI & HTTP Server Node.js 20+ ESM không phụ thuộc ngoài (zero-dependency)** giúp đội ngũ nhân sự (HR) tại Việt Nam rà soát mẫu hợp đồng lao động, nội quy nhân sự (`.md`, `.txt`) và danh sách nhân sự onboarding dạng JSON theo **Bộ luật Lao động `45/2019/QH14`**, **Nghị định `145/2020/NĐ-CP`** và lộ trình chuyển đổi **Luật Bảo hiểm xã hội (`58/2014/QH13` -> `41/2024/QH15`, hiệu lực từ `01/07/2025`)** kết nối **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

English guide: [README.md](./README.md)

## Tính năng chính

- **Động cơ kiểm tra theo mốc thời gian `as_of_date` (`src/auditor.mjs`)** (mặc định ngày hiện tại theo múi giờ `Asia/Ho_Chi_Minh`, UTC+7):
  - **Chuyển đổi Luật Bảo hiểm xã hội (`58/2014/QH13` -> `41/2024/QH15`, hiệu lực `2025-07-01`):**
    - Cảnh báo mức `critical` (`HOLD`) khi hợp đồng/hồ sơ từ ngày `2025-07-01` trở đi còn viện dẫn `58/2014/QH13` (`vn/luat/2014/58-2014-qh13`) và đề xuất thay bằng **`41/2024/QH15`** (`vn/luat/2024/41-2024-qh15`).
    - Kiểm tra diện đóng BHXH bắt buộc cho cả 4 nhóm `worker_type`:
      - `full_time` (HĐLĐ từ 01 tháng trở lên hoặc không xác định thời hạn)
      - `part_time` (lao động không trọn thời gian HĐLĐ >= 1 tháng có lương tháng >= mức tham chiếu: `2.340.000 đồng/tháng` trước `2026-07-01` theo Nghị định `73/2024/NĐ-CP`, `2.530.000 đồng/tháng` từ `2026-07-01` theo Điều 3.2 Nghị định `161/2026/NĐ-CP` [Điều 6.2 bãi bỏ `73/2024/NĐ-CP`], kết hợp Điểm l Khoản 1 Điều 2, Điều 7 & Điều 141 Luật `41/2024/QH15`; tự động chọn theo `as_of_date`, tùy chỉnh qua `--reference-level`)
      - `enterprise_manager_no_salary` (người quản lý doanh nghiệp, kiểm soát viên không hưởng tiền lương theo Điểm n Khoản 1 Điều 2 Luật `41/2024/QH15`)
      - `household_business_owner` (chủ hộ kinh doanh có đăng ký kinh doanh theo Điểm m Khoản 1 Điều 2 Luật `41/2024/QH15` & Nghị định `158/2025/NĐ-CP`)
    - Trước ngày `2025-07-01`, các nhóm mở rộng theo `41/2024/QH15` nhận cảnh báo chuyển tiếp `WARN` (không chặn `HOLD`).
  - **Bộ luật Lao động `45/2019/QH14` (`vn/bl/2019/45-2019-qh14`) & Nghị định `145/2020/NĐ-CP` (`vn/nd/2020/145-nd-cp`):**
    - **Trần thời gian thử việc (Điều 24.3 & Điều 25):** cấm thử việc với HĐLĐ `< 1 tháng`; giới hạn tối đa `180 ngày` (người quản lý doanh nghiệp), `60 ngày` (cao đẳng trở lên), `30 ngày` (trung cấp/công nhân kỹ thuật), và `6 ngày làm việc` (công việc khác).
    - **Trần làm thêm giờ (Điều 107, NĐ `145/2020/NĐ-CP` Điều 60–62 & Nghị quyết `17/2022/UBTVQH15`):** tiêu chuẩn `40 giờ/tháng` (`41–60 giờ/tháng` cảnh báo có điều kiện `WARN` khi `special_overtime_sector: true` theo NQ `17/2022/UBTVQH15`; `> 60 giờ/tháng` chặn `HOLD`), `200 giờ/năm` (`300 giờ/năm` chỉ với ngành nghề đặc biệt và phải thông báo cơ quan lao động cấp tỉnh).
    - **Đơn phương chấm dứt & thời hạn báo trước (Điều 35 & Điều 36):** phát hiện điều khoản sa thải/chấm dứt ngay không báo trước và thời hạn báo trước thấp hơn luật định (`45 ngày` HĐLĐ không xác định thời hạn, `30 ngày` HĐLĐ 12–36 tháng, `3 ngày làm việc` HĐLĐ `< 12 tháng`).
  - **Chuyển đổi Nghị định Đăng ký doanh nghiệp `#545` & Tách biệt VBHN:**
    - Phát hiện Nghị định `01/2021/NĐ-CP` (`vn/nd/2021/01-nd-cp`) hết hiệu lực từ `2025-07-01` -> thay thế bằng **`168/2025/NĐ-CP`** (`vn/nd/2025/168-nd-cp`).
    - Tách riêng **Văn bản hợp nhất (VBHN)** (ví dụ `19/VBHN-VPQH`, `vn/vbhn/...`) khỏi văn bản quy phạm pháp luật gốc đang có hiệu lực.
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
  - HTTP Server bảo mật chạy cục bộ (`--serve`, mặc định `127.0.0.1:8789`).

## Hướng dẫn nhanh

### 1. Chạy bản mẫu ngoại tuyến (Không cần mạng / Không cần API key)

```bash
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs --offline --as-of 2026-07-01
```

### 2. Rà soát hợp đồng lao động mẫu (`.md` / `.txt`) & xuất SARIF 2.1.0

```bash
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs \
  examples/vn-hr-labor-bhxh-compliance/samples/sample-labor-contract-legacy.md \
  --offline \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity high \
  --out hr-compliance.sarif
```

### 3. Rà soát danh sách nhân sự onboarding JSON

```bash
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs \
  examples/vn-hr-labor-bhxh-compliance/samples/sample-onboarding-batch.json \
  --offline \
  --as-of 2026-07-01 \
  --include-impact \
  --include-templates \
  --format json
```

### 4. Khởi động HTTP Server kiểm tra tuân thủ

```bash
node examples/vn-hr-labor-bhxh-compliance/src/cli.mjs --serve --offline --host 127.0.0.1 --port 8789
```

Các endpoint:
- `GET /healthz`
- `POST /v1/hr/audit/document`
- `POST /v1/hr/audit/onboarding`
- `POST /v1/hr/citations/verify`
- `POST /v1/hr/effectiveness`
- `POST /v1/hr/compliance/impact`
- `GET /v1/hr/templates`

## Mô hình bảo mật

- **Không phụ thuộc thư viện bên ngoài**: Chỉ dùng Node.js >= 20 ESM tích hợp sẵn (`node:fs`, `node:http`, `node:path`, `node:crypto`, `fetch`).
- **Chống SSRF & Chuyển hướng (Redirect)**: Chỉ cho phép gọi HTTPS tới `https://api.dos.ai/v1/law` và `https://beta-api.dos.ai/v1/law` (loopback HTTP chỉ bật qua `--allow-loopback` cho kiểm thử), chặn dải IP nội bộ/IPv6/cloud metadata và từ chối mọi phản hồi 3xx bằng `redirect: "manual"`.
- **Giới hạn kích thước gói tin (`413`) & Chặn rò rỉ `dos_sk_` trước HTTP**: Từ chối mọi yêu cầu chứa chuỗi `dos_sk_` (thô hoặc mã hóa `%`) trong URL, header hoặc body (`400 CLIENT_API_KEY_FORBIDDEN`) và giới hạn dung lượng body (`413 PAYLOAD_TOO_LARGE`).
- **Cô lập thư mục làm việc & Chặn Symlink**: Mọi tệp đầu vào và đường dẫn `--out` phải nằm trong `--workspace`, từ chối `..` và mọi symlink.
- **Ẩn bí mật sâu (Deep Secret Redaction)**: Tự động che giấu `dos_sk_*`, `whsec_*`, `Bearer`, `x-api-key` trong mọi log, lỗi và báo cáo.

## Kiểm thử

```bash
node --test examples/vn-hr-labor-bhxh-compliance/test/*.test.mjs tests/vn-hr-labor-bhxh-compliance.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm pháp lý & thuế / Legal & Tax Advice Disclaimer

> **VI:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn nhân sự/tiền lương. Kết quả rà soát tự động Bộ luật Lao động (`45/2019/QH14`), Luật Bảo hiểm xã hội (`41/2024/QH15`) và xác minh trích dẫn pháp luật Việt Nam chỉ mang tính tham khảo. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/) và cổng thông tin chính thức của cơ quan nhà nước, đồng thời tham vấn luật sư, chuyên gia thuế hoặc BHXH có thẩm quyền trước khi ký hợp đồng lao động hay kê khai BHXH/thuế.
>
> **EN:** Not legal advice, not tax advice, and not professional HR/payroll advice. Automated Vietnam Labor Code (`45/2019/QH14`), Social Insurance Law (`41/2024/QH15`), and statutory citation checks are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on [https://luat.app/](https://luat.app/) and official government portals, and consult licensed Vietnamese legal, tax, or social insurance counsel before signing employment contracts or filing BHXH/tax declarations.
