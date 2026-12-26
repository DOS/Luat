# DOS.AI Luật Việt Nam — Starter Kiểm tra Tuân thủ Y tế, Mỹ phẩm, Thực phẩm bảo vệ sức khỏe, Dược & Trang thiết bị y tế DVCQG

> **CLI & HTTP Server Node.js 20+ ESM không phụ thuộc ngoài (zero-dependency)** giúp doanh nghiệp và đội ngũ pháp chế tại Việt Nam kiểm tra hồ sơ sản phẩm (`.csv`, `.json`) và nội dung nhãn/quảng cáo (`.md`, `.txt`) cho **mỹ phẩm**, **thực phẩm bảo vệ sức khỏe / thực phẩm thường**, **trang thiết bị y tế (Loại A/B so với C/D)** và **dược phẩm** theo quy định Bộ Y tế & DVCQG qua **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

English guide: [README.md](./README.md)

## Tính năng chính

- **Động cơ kiểm tra theo mốc thời gian `as_of_date` (`src/auditor.mjs`)** (mặc định ngày hiện tại theo múi giờ `Asia/Ho_Chi_Minh`, UTC+7):
  - **Mỹ phẩm (`cosmetics` — Thông tư `06/2011/TT-BYT`, Thông tư `09/2015/TT-BYT`):** kiểm tra Số tiếp nhận **Phiếu công bố sản phẩm mỹ phẩm**, loại hồ sơ hợp lệ, thời hạn hiệu lực và **Giấy xác nhận nội dung quảng cáo** khi có hoạt động quảng cáo.
  - **Thực phẩm bảo vệ sức khỏe & Thực phẩm thường (`health_supplement` / `ordinary_food` — Nghị định `15/2018/NĐ-CP`):**
    - Bắt buộc **Giấy tiếp nhận đăng ký bản công bố sản phẩm** cho thực phẩm bảo vệ sức khỏe (chặn `HOLD` nếu dùng sai hồ sơ Tự công bố).
    - Kiểm tra nguyên văn khuyến cáo bắt buộc `"Thực phẩm này không phải là thuốc và không có tác dụng thay thế thuốc chữa bệnh"` (Khoản 2 Điều 27 NĐ `15/2018/NĐ-CP`) và **Giấy xác nhận nội dung quảng cáo** (Điều 26–27).
    - Kiểm tra hồ sơ **Tự công bố sản phẩm** (Điều 4–5 NĐ `15/2018/NĐ-CP`) đối với thực phẩm thường bao gói sẵn.
  - **Trang thiết bị y tế (`medical_device` — Nghị định `98/2021/NĐ-CP` sửa đổi bởi `07/2023/NĐ-CP`):**
    - Bắt buộc phân loại mức độ rủi ro (`A`, `B`, `C`, `D`): Loại A/B yêu cầu **Số công bố tiêu chuẩn áp dụng**; Loại C/D bắt buộc **Số đăng ký lưu hành** của Bộ Y tế (chặn `HOLD` nếu dùng công bố tiêu chuẩn áp dụng cho loại C/D).
  - **Dược phẩm (`pharmacy` — Luật Dược `105/2016/QH13` sửa đổi bởi Luật `44/2024/QH15`, hiệu lực `2025-07-01`):**
    - Kiểm tra **Giấy đăng ký lưu hành thuốc**.
    - Kiểm soát thương mại điện tử dược phẩm theo Luật `44/2024/QH15`: chặn `HOLD` đối với bán lẻ trực tuyến thuốc kê đơn từ `2025-07-01` (cảnh báo chuyển tiếp `WARN` trước mốc hiệu lực) và nhắc nghĩa vụ tư vấn dược sĩ / thông báo cơ quan y tế cho thuốc không kê đơn (OTC).
  - **Bộ quét tuyên bố chữa bệnh bị cấm (Nghị định `15/2018/NĐ-CP` & Luật Quảng cáo `16/2012/QH13`):**
    - Phát hiện các cụm từ bị cấm trên mỹ phẩm và thực phẩm chức năng (`chữa bệnh`, `điều trị dứt điểm`, `trị khỏi`, `thay thế thuốc chữa bệnh`, `bác sĩ khuyên dùng`, `cures disease`, `treats cancer`, `replaces medicine`) đồng thời loại trừ chính xác câu khuyến cáo bắt buộc phủ định để không báo nhầm.
- **Kết nối DOS Legal Core REST v1 chuẩn + Chế độ ngoại tuyến `--offline`:**
  - `GET /v1/law/procedures/{code}` — tra cứu TTHC DVCQG & phát hiện thay đổi căn cứ pháp lý (bảo toàn chính xác các mã chuẩn `#545` không hoán đổi tên: `2.002043` = Đăng ký thành lập công ty cổ phần với chuyển đổi Nghị định `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` từ `2025-07-01`, `1.001193` = Đăng ký khai sinh, `1.004602` = Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế).
  - `GET /v1/law/hs-codes/{code}` — tra cứu mã HS và biểu thuế FTA (`3304.99.30`, `2106.90.72`, `2106.90.99`, `9018.90.90`, `3004.90.99`).
  - `POST /v1/law/citations/verify` & `POST /v1/law/effectiveness` — xác minh hiệu lực văn bản theo thời điểm và tách biệt rõ **Văn bản hợp nhất (VBHN)** (ví dụ `07/VBHN-BYT`, `04/VBHN-BYT`) khỏi văn bản quy phạm pháp luật gốc.
- **4 định dạng báo cáo & Cổng CI/CD (`src/reporters.mjs`, `src/cli.mjs`):**
  - **JSON**, **Markdown**, **SARIF 2.1.0**, và **CSV an toàn chống tiêm công thức (formula-safe RFC 4180)** (`--format summary|markdown|json|csv|sarif`).
  - `--fail-on-severity critical|high|medium|low|none` và `--fail-on-hold` (trả về mã thoát `2` khi vượt ngưỡng).
- **HTTP Server bảo mật chạy cục bộ (`src/server.mjs`):**
  - Mặc định `127.0.0.1`, đọc stream an toàn chuẩn Node `>=20.0.0`, giới hạn dung lượng `413 PAYLOAD_TOO_LARGE`, chống SSRF/redirect, ẩn bí mật sâu, tùy chọn xác thực HMAC-SHA256.

## Hướng dẫn nhanh

### 1. Chạy bản mẫu ngoại tuyến (Không cần mạng / Không cần API key)

```bash
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs --offline --as-of 2026-07-01
```

### 2. Rà soát danh sách hồ sơ sản phẩm (CSV hoặc JSON)

```bash
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs \
  examples/vn-healthcare-cosmetics-dvcqg-compliance/samples/product-dossiers-batch.csv \
  --offline \
  --as-of 2026-07-01 \
  --format markdown \
  --fail-on-severity high
```

### 3. Rà soát nội dung nhãn / quảng cáo (`.md` / `.txt`) & xuất SARIF 2.1.0

```bash
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs \
  examples/vn-healthcare-cosmetics-dvcqg-compliance/samples/ad-copy-violations.md \
  --offline \
  --advertising \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity critical \
  --out healthcare-compliance.sarif
```

Truyền thêm cờ `--advertising` để bắt buộc kiểm tra số Giấy xác nhận nội dung quảng cáo (`XNQC`) / công khai quảng cáo Bộ Y tế trên tệp `.md`/`.txt`.

### 4. Khởi động HTTP Server kiểm tra tuân thủ

```bash
node examples/vn-healthcare-cosmetics-dvcqg-compliance/src/cli.mjs --serve --offline --host 127.0.0.1 --port 8790
```

Các endpoint:
- `GET /healthz`
- `POST /v1/healthcare/audit/dossiers`
- `POST /v1/healthcare/audit/copy`
- `GET /v1/healthcare/procedures/:code`
- `GET /v1/healthcare/hs-codes/:code`
- `POST /v1/healthcare/citations/verify`
- `POST /v1/healthcare/effectiveness`

## Kiểm thử

```bash
node --test examples/vn-healthcare-cosmetics-dvcqg-compliance/test/*.test.mjs tests/vn-healthcare-cosmetics-dvcqg-compliance.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm pháp lý, y tế & thuế / Legal, Medical & Tax Advice Disclaimer

> **VI:** Không phải tư vấn pháp lý, không phải tư vấn y tế và không phải tư vấn thuế. Kết quả rà soát tự động quy định Bộ Y tế (BYT), Thủ tục hành chính DVCQG (TTHC), mỹ phẩm (`06/2011/TT-BYT`), thực phẩm & thực phẩm bảo vệ sức khỏe (`15/2018/NĐ-CP`), trang thiết bị y tế (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), dược (`105/2016/QH13` & `44/2024/QH15`) và quảng cáo (`16/2012/QH13`) chỉ mang tính tham khảo. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/), [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/) và [https://moh.gov.vn/](https://moh.gov.vn/), đồng thời tham vấn luật sư, chuyên gia pháp chế y tế, bác sĩ/dược sĩ hoặc chuyên gia thuế có thẩm quyền trước khi nộp hồ sơ hoặc phát hành nhãn/quảng cáo.
>
> **EN:** Not legal advice, not medical advice, and not tax advice. Automated Vietnam Ministry of Health (MOH), DVCQG Administrative Procedure (TTHC), cosmetics (`06/2011/TT-BYT`), food & health supplements (`15/2018/NĐ-CP`), medical devices (`98/2021/NĐ-CP` & `07/2023/NĐ-CP`), pharmacy (`105/2016/QH13` & `44/2024/QH15`), and advertising (`16/2012/QH13`) compliance checks are informational references only. Consolidated texts (**VBHN / Văn bản hợp nhất**) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on [https://luat.app/](https://luat.app/), [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/), and [https://moh.gov.vn/](https://moh.gov.vn/), and consult licensed Vietnamese legal, regulatory, medical, or tax professionals before filing dossiers or publishing labeling/advertising.
