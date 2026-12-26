# Bộ Starter Tuân Thủ Thuế Sàn Thương Mại Điện Tử & Hộ Kinh Doanh Việt Nam (Nghị định 117/2025/NĐ-CP -> 252/2026/NĐ-CP & Luật 122/2025/QH15 / Nghị định 248/2026/NĐ-CP)

[English (README.md)](./README.md)

Bộ công cụ CLI & máy chủ HTTP nội bộ (`127.0.0.1`) **không phụ thuộc thư viện ngoài (zero-dependency Node.js >= 20 ESM)** giúp rà soát tệp đối soát người bán trên sàn thương mại điện tử (**Shopee, TikTok Shop, Lazada** — chuẩn RFC 4180 CSV & JSON) và quy chế sàn/chính sách người bán (`.md`, `.txt`) qua các mốc chuyển tiếp pháp luật **2025–2026** — từ **Nghị định `117/2025/NĐ-CP`** & **Nghị định `52/2013/NĐ-CP` / `85/2021/NĐ-CP`** (đến hết `2026-06-30`) sang **Nghị định `252/2026/NĐ-CP`** (hướng dẫn **Luật Quản lý thuế `108/2025/QH15`**) và **Luật Thương mại điện tử `122/2025/QH15`** + **Nghị định `248/2026/NĐ-CP`** (hiệu lực từ **`2026-07-01`**) qua **DOS Legal Core (`https://api.dos.ai/v1/law`)**.

> **Miễn trừ trách nhiệm (VI):** Không phải tư vấn pháp lý, không phải tư vấn thuế và không thay thế đại lý thuế hay dịch vụ kế toán có chứng chỉ hành nghề. Kết quả kiểm tra tự động về khấu trừ thuế GTGT/TNCN sàn thương mại điện tử (Nghị định 117/2025/NĐ-CP đến 30/06/2026; Nghị định 252/2026/NĐ-CP & Luật 108/2025/QH15 từ 01/07/2026), quản lý thương mại điện tử (Luật 122/2025/QH15 & Nghị định 248/2026/NĐ-CP từ 01/07/2026), hóa đơn điện tử, bảo vệ quyền lợi người tiêu dùng (Luật 19/2023/QH15) và xác minh trích dẫn pháp luật chỉ mang tính tham khảo. Văn bản hợp nhất (VBHN) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại https://luat.app/ và cổng chính thức của cơ quan Thuế/Bộ Công Thương (https://thuongmaidientu.gdt.gov.vn/, https://hoadondientu.gdt.gov.vn/, https://online.gov.vn/), đồng thời tham vấn luật sư hoặc chuyên gia thuế trước khi kê khai nộp thuế hay quyết toán cho người bán.
>
> **Disclaimer (EN):** Not legal advice, not tax advice, and not licensed tax-agent or accounting advice. Automated Vietnam e-commerce platform VAT/PIT withholding (Decree 117/2025/NĐ-CP through 2026-06-30; Decree 252/2026/NĐ-CP & Law 108/2025/QH15 from 2026-07-01), e-commerce governance (Law 122/2025/QH15 & Decree 248/2026/NĐ-CP from 2026-07-01), e-invoice, consumer protection (Law 19/2023/QH15), and statutory citation checks are informational references only. Consolidated texts (VBHN / Văn bản hợp nhất) are non-operative editorial references and do not replace official primary statutes. Always verify primary legal texts on https://luat.app/ and official tax/MOIT portals (https://thuongmaidientu.gdt.gov.vn/, https://hoadondientu.gdt.gov.vn/, https://online.gov.vn/), and consult a licensed Vietnamese lawyer or certified tax adviser before filing tax returns or settling seller payouts.

---

## Phạm Vi Pháp Luật Theo Thời Điểm (`as_of_date`, múi giờ `Asia/Ho_Chi_Minh`)

### 1. Động Cơ Tính & Đối Soát Khấu Trừ Thuế GTGT + TNCN (`117/2025/NĐ-CP` -> `252/2026/NĐ-CP`)

- **Từ `2025-07-01` đến `2026-06-30`:** Áp dụng **Nghị định `117/2025/NĐ-CP`** (Điều 5).
- **Từ `2026-07-01`:** Áp dụng **Nghị định `252/2026/NĐ-CP`** (ban hành `2026-06-30`, hiệu lực `2026-07-01`, hướng dẫn **Luật Quản lý thuế `108/2025/QH15`**):
  - **Điều 74 khoản 3 điểm a, b, d:** Thay thế các Nghị định `126/2020/NĐ-CP`, `91/2022/NĐ-CP` và `117/2025/NĐ-CP` từ `2026-07-01`.
  - **Chương III (Điều 43–46, đặc biệt Điều 44 khoản 1–2):** Sàn TMĐT có chức năng thanh toán (`platform_has_payment = true`) khấu trừ thuế GTGT & TNCN ngay khi giao dịch được xác nhận thành công và chấp nhận thanh toán đối với người bán là hộ kinh doanh (`household_business`) hoặc cá nhân (`individual`) theo tỷ lệ % hiện hành của pháp luật thuế GTGT/TNCN/TNDN:

| Nhóm hàng hóa / dịch vụ (`supply_category`) | Thuế suất GTGT | Thuế suất TNCN (`resident` — Cư trú) | Thuế suất TNCN (`non_resident` — Không cư trú) |
| --- | ---: | ---: | ---: |
| `goods` (Hàng hóa) | **1%** | **0,5%** | **1%** |
| `services` (Dịch vụ) | **5%** | **2%** | **5%** |
| `transport_or_attached_services` (Vận tải, dịch vụ gắn hàng hóa) | **3%** | **1,5%** | **2%** |
| `unclassified` (Không xác định được hàng hóa/dịch vụ — **Điều 44(2)(b)** từ `2026-07-01`) | **5%** | **2%** | **5%** |

- **Cơ chế mức cao nhất theo Điều 44 khoản 2 điểm b Nghị định `252/2026/NĐ-CP` (từ `2026-07-01`):** Khi sàn không xác định được giao dịch là hàng hóa hay dịch vụ (hoặc loại dịch vụ cụ thể), sàn **bắt buộc khấu trừ theo tỷ lệ % cao nhất** theo quy định pháp luật thuế (`5% GTGT + 2% TNCN cư trú / 5% TNCN không cư trú`). Quy chế áp dụng mức thấp nhất/mức hàng hóa hoặc bỏ sót cơ chế dự phòng Điều 44(2)(b) sẽ bị cảnh báo/chặn.
- **Người bán là doanh nghiệp (`corporate`):** Được loại trừ khỏi cơ chế khấu trừ thuế hộ/cá nhân (khấu trừ nhầm sẽ bị chặn `HOLD`). Thay vào đó, hệ thống kiểm tra chữ số kiểm tra MST doanh nghiệp 10/13 số, tra cứu cảnh báo rủi ro NNT (`POST /v1/law/risk/lookup`), tuân thủ hóa đơn điện tử (`123/2020/NĐ-CP` -> `70/2025/NĐ-CP` -> `254/2026/NĐ-CP`), và **ngưỡng thanh toán không dùng tiền mặt `5.000.000 VNĐ`** theo **Luật Thuế GTGT `48/2024/QH15`** (hiệu lực `2025-07-01`; trước đó là `20.000.000 VNĐ`).
- **Sàn không có chức năng thanh toán (`platform_has_payment = false`):** Không bắt buộc khấu trừ thay; cảnh báo `WARN` nhắc người bán tự kê khai trên `https://thuongmaidientu.gdt.gov.vn/`, đồng thời vẫn bắt buộc đầy đủ định danh MST/CCCD 12 số (`HOLD` nếu thiếu).
- **Mốc chuyển tiếp trước `2025-07-01`:** Đơn hàng quyết toán trước `2025-07-01` được đánh giá theo cơ chế người bán tự kê khai trước khi Nghị định 117 có hiệu lực.

### 2. Rà Soát Quy Chế Sàn TMĐT, Bảo Vệ Người Tiêu Dùng & Chuyển Đổi HKD

- **Quản lý Thương mại điện tử (Mốc `2026-07-01` & chuyển tiếp Điều 53):**
  - Đến hết `2026-06-30`: **Nghị định `52/2013/NĐ-CP`** (sửa đổi bởi **Nghị định `85/2021/NĐ-CP`**) về đăng ký Bộ Công Thương (`https://online.gov.vn/`) và xác thực người bán.
  - Từ `2026-07-01`: **Luật Thương mại điện tử `122/2025/QH15`** (thông qua `2025-12-10`, hiệu lực `2026-07-01`, `vn/luat/2025/122-2025-qh15`) và **Nghị định `248/2026/NĐ-CP`** (ban hành `2026-06-30`, hiệu lực `2026-07-01`, `vn/nd/2026/248-nd-cp`) bãi bỏ `52/2013/NĐ-CP` và `85/2021/NĐ-CP`.
  - **Chuyển tiếp Điều 53 (`2026-07-01` đến `2027-06-30`):** Nền tảng/website/ứng dụng đã được xác nhận hoặc đăng ký Bộ Công Thương trước `2026-07-01` được tiếp tục hoạt động theo xác nhận cũ đến hết **`2027-06-30`** trong khi nộp hồ sơ sửa đổi, bổ sung theo `248/2026/NĐ-CP`. Viện dẫn `52/2013/NĐ-CP` hoặc `85/2021/NĐ-CP` như văn bản hiện hành từ `2026-07-01` (hoặc sau mốc chuyển tiếp `2027-06-30`) sẽ bị chặn `HOLD`.
- **Bảo vệ người tiêu dùng:** Luật `19/2023/QH15` (hiệu lực `2024-07-01`, thay thế Luật `59/2010/QH12` đã hết hiệu lực) — Điều 39 minh bạch quảng cáo tài trợ/KOL, cơ chế đổi trả và tiếp nhận khiếu nại.
- **Quản lý thuế & chuyển đổi HKD:** Luật `108/2025/QH15` (hiệu lực chung từ `2026-07-01` thay thế Luật `38/2019/QH14`; riêng Điều 52 về chuyển đổi HKD từ thuế khoán sang kê khai & hóa đơn điện tử có hiệu lực sớm từ `2026-01-01`) kết hợp Nghị định `252/2026/NĐ-CP` (`2026-07-01`) và Nghị định hóa đơn `70/2025/NĐ-CP` -> `254/2026/NĐ-CP` (`2026-07-01`).
- **Đăng ký doanh nghiệp (`#545`):** Nghị định `168/2025/NĐ-CP` (hiệu lực `2025-07-01`, thay thế `01/2021/NĐ-CP`).
- **Tách bạch VBHN:** Tách riêng Văn bản hợp nhất (`15/VBHN-BTC`, `01/VBHN-BCT`) khỏi văn bản quy phạm pháp luật gốc đang có hiệu lực.

---

## Các Endpoint DOS Legal Core REST v1 Chính Thức

Chế độ trực tuyến gọi `https://api.dos.ai/v1/law` bằng `Authorization: Bearer $DOS_API_KEY` phía máy chủ:

- `POST /v1/law/citations/verify` — Xác minh trích dẫn văn bản chống ảo giác pháp lý
- `POST /v1/law/effectiveness` — Kiểm tra hiệu lực văn bản theo thời điểm (Canonical ELI/AKN URI)
- `POST /v1/law/risk/lookup` — Tra cứu tình trạng MST & thông báo rủi ro thuế doanh nghiệp (chỉ dùng POST JSON)
- `POST /v1/law/compliance/impact` — Đánh giá tác động quy phạm trước/sau mốc chuyển tiếp (`human_review_required: true`)

Chế độ ngoại tuyến (`--offline`) hoạt động tất định không cần mạng/API key, tuân thủ nguyên tắc an toàn đóng (`HOLD` / `WARN` / `ALLOW`).

---

## Khởi Chạy Nhanh

```bash
cd examples/vn-ecommerce-platform-tax-compliance

# 1. Chạy bản demo ngoại tuyến (tệp đối soát CSV + quy chế cũ)
node src/cli.mjs --offline --as-of 2026-07-15

# 2. Kiểm tra tệp CSV đối soát Shopee/TikTok Shop xuất Markdown, JSON, SARIF 2.1.0 hoặc CSV chống công thức
node src/cli.mjs samples/shopee-tiktok-settlement-batch.csv --offline --as-of 2026-07-15 --format markdown
node src/cli.mjs samples/shopee-tiktok-settlement-batch.csv --offline --as-of 2026-07-15 --format sarif
node src/cli.mjs samples/shopee-tiktok-settlement-batch.csv --offline --as-of 2026-07-15 --format csv

# 3. Cổng CI: trả mã thoát 2 khi có phát hiện đạt ngưỡng --fail-on-severity
node src/cli.mjs samples/platform-seller-policy-legacy.md --offline --as-of 2026-12-26 --fail-on-severity high
node src/cli.mjs samples/platform-seller-policy-compliant.md --offline --as-of 2026-12-26 --fail-on-severity medium

# 4. Khởi động máy chủ HTTP loopback an toàn (127.0.0.1:8791)
node src/cli.mjs --serve --offline
```

### Chế Độ Trực Tuyến (Live Mode)

```bash
cp .env.example .env
# Điền DOS_API_KEY=dos_sk_... (chỉ lưu phía máy chủ, không lộ ra trình duyệt/client)
node --env-file=.env src/cli.mjs samples/platform-seller-policy-compliant.md --as-of 2026-07-15 --include-impact
```

---

## Danh Sách Endpoint HTTP Nội Bộ (`127.0.0.1:8791`)

| Phương thức & Đường dẫn | Mô tả |
| --- | --- |
| `GET /healthz` | Kiểm tra tình trạng dịch vụ & phiên bản |
| `POST /v1/ecommerce-tax/audit/settlement` | Kiểm tra tệp đối soát CSV (`text/csv`) hoặc JSON (`application/json`) (`?format=json\|markdown\|sarif\|csv`) |
| `POST /v1/ecommerce-tax/audit/policy` | Rà soát nội dung quy chế sàn/người bán `.md`/`.txt` (`format`: `json\|markdown\|sarif\|csv`) |
| `POST /v1/ecommerce-tax/citations/verify` | Xác minh trích dẫn văn bản theo thời điểm |
| `POST /v1/ecommerce-tax/effectiveness` | Kiểm tra hiệu lực Canonical URI theo thời điểm |
| `POST /v1/ecommerce-tax/risk/lookup` | Tra cứu rủi ro MST/CCCD người bán (chỉ POST JSON) |
| `POST /v1/ecommerce-tax/compliance/impact` | Phân tích tác động pháp lý giai đoạn 2025–2026 (`117/2025` -> `252/2026`, `122/2025` / `248/2026`, `108/2025`, `254/2026`) |

---

## Bảo Mật & Kiểm Thử

- **Allowlist HTTPS & Chống SSRF:** Chỉ cho phép `https://api.dos.ai/v1/law` và `https://beta-api.dos.ai/v1/law`; chặn toàn bộ IPv4/IPv6 nội bộ, cloud metadata (`169.254.169.254`, `metadata.google.internal`) và mọi HTTP redirect (`redirect: "manual"`).
- **Chống rò rỉ `dos_sk_` & Ẩn bí mật sâu:** Chặn khóa `dos_sk_` ở URL/header/body đầu vào và đầu ra (cả dạng gốc, percent-encoded và unicode-escaped); ẩn bí mật trên mọi báo cáo JSON, Markdown, SARIF, CSV và thông báo lỗi.
- **Chống tiêm công thức CSV:** Tự động thêm dấu `'` trước ô bắt đầu bằng `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`.

```bash
node --test test/*.test.mjs
```
