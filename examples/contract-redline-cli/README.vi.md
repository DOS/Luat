# DOS.AI Pháp luật Việt Nam — CLI Rà soát Hợp đồng & Playbook Pháp chế Doanh nghiệp Độc lập

> **Bộ khởi tạo CLI Node.js 20+ ESM không phụ thuộc thư viện bên thứ ba (zero-dependency)** giúp rà soát hợp đồng `.docx`, `.md` và `.txt` trên Linux, macOS, Windows và đường ống CI/CD **không cần cài Microsoft Word**, kết hợp bộ quy tắc Corporate Legal Playbook JSON tất định và xác minh trích dẫn pháp luật Việt Nam (live/offline) qua DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

English guide: [README.md](./README.md)

## Tính năng chính

- **Bộ đọc `.docx`, `.md`, `.txt` thuần Node.js (`src/docx-reader.mjs`)**: Tự giải nén tệp `.docx` bằng `node:zlib` (`inflateRawSync` có giới hạn cứng `maxOutputLength`) và trình đọc ZIP EOCD / Central Directory / Local File Header trích xuất `word/document.xml` — không phụ thuộc gói bên thứ ba, không cần Microsoft Word hay LibreOffice.
- **Playbook Pháp chế Doanh nghiệp tất định (`playbooks/vn-corporate-playbook.json`)**: Thuật toán khớp cụm từ tuyến tính an toàn chống ReDoS, sinh gợi ý redline song ngữ Việt-Anh cho **8 nhóm điều khoản trọng yếu**:
  - **Thương mại (`commercial`)**: Trần phạt vi phạm 8% (`Điều 301 Luật Thương mại 36/2005/QH11`), rủi ro chọn tòa án nước ngoài thay trọng tài VIAC/SIAC (`Luật 54/2010/QH12`, `BLDS 91/2015/QH13 Điều 664`).
  - **SaaS (`saas`)**: Trách nhiệm bồi thường không giới hạn (`Điều 302 Luật Thương mại`), sửa đổi giá/điều khoản đơn phương, thiếu quyền trích xuất dữ liệu khi chấm dứt.
  - **Bảo vệ dữ liệu cá nhân PDPA (`pdpa`)**: Luật Bảo vệ dữ liệu cá nhân `91/2025/QH15` & Nghị định `356/2025/NĐ-CP` (hiệu lực từ `01/01/2026`, thay thế Nghị định `13/2023/NĐ-CP`), Hồ sơ đánh giá tác động chuyển dữ liệu ra nước ngoài (TIA) và nghĩa vụ thông báo sự cố trong 24–72 giờ.
  - **Cấp phép Game & Công nghệ (`game_tech_licensing`)**: Giấy phép G1/G2/G3/G4 theo Nghị định `147/2024/NĐ-CP`, cấp phép lại không giới hạn lãnh thổ/thời hạn.
  - **Bảo mật NDA (`nda`)**: Nghĩa vụ hoàn trả/tiêu hủy thông tin mật (`Điều 387 BLDS 2015`).
  - **Lao động (`labor`)**: Trần thời gian thử việc (`Điều 25 Bộ luật Lao động 45/2019/QH14`).
  - **Thuế nhà thầu FCT (`fct_tax`)**: Điều khoản net-of-tax / gross-up đẩy toàn bộ FCT sang doanh nghiệp Việt Nam (`Thông tư 103/2014/TT-BTC`).
  - **Sở hữu trí tuệ (`ip_ownership`)**: Từ bỏ quyền nhân thân vô hiệu (`Điều 19 & 45 Luật SHTT 50/2005/QH11`) và tách bạch Background IP / Foreground IP.
- **Xác minh trích dẫn pháp luật & Tách bạch VBHN (`src/dos-client.mjs`)**:
  - Trích xuất số hiệu văn bản QPPL (`01/2021/NĐ-CP`, `36/2005/QH11`, `91/2025/QH15`, `11/VBHN-VPQH`...) và Canonical URI chuẩn ELI/AKN (`vn/{doc_type}/{year}/{slug}`).
  - Chế độ live gọi **`POST /v1/law/citations/verify`** và **`POST /v1/law/effectiveness`** tại `https://api.dos.ai/v1/law` (khớp chuẩn `docs/openapi-v1.yaml`).
  - Chế độ `--offline` tích hợp sẵn bộ dữ liệu tất định gồm **`01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (hiệu lực từ `2025-07-01`)**, **`13/2023/NĐ-CP` -> `91/2025/QH15` & `356/2025/NĐ-CP` (hiệu lực từ `2026-01-01`)**, và tách riêng văn bản gốc đang thi hành với **Văn bản hợp nhất (VBHN)** chỉ mang tính tham khảo biên tập.
- **Sẵn sàng cho CI/CD & GitHub Code Scanning**:
  - Hỗ trợ `--format markdown|json|sarif` (chuẩn **SARIF 2.1.0** có đủ `runs[].tool.driver.rules` và `results[]` kèm số dòng).
  - Hỗ trợ `--as-of YYYY-MM-DD` (mặc định ngày hiện tại theo múi giờ `Asia/Ho_Chi_Minh`, UTC+7).
  - Hỗ trợ `--fail-on-severity critical|high|medium|low|none` (trả mã thoát `2` khi vượt ngưỡng rủi ro).

## Hướng dẫn nhanh

### 1. Chạy kiểm thử offline trên hợp đồng mẫu (không cần mạng / API key)

```bash
node examples/contract-redline-cli/src/cli.mjs \
  examples/contract-redline-cli/samples/sample-saas-contract.md \
  --offline \
  --as-of 2026-07-01
```

### 2. Xuất báo cáo SARIF 2.1.0 & chặn CI khi có lỗi mức độ cao

```bash
node examples/contract-redline-cli/src/cli.mjs \
  examples/contract-redline-cli/samples/sample-saas-contract.md \
  --offline \
  --as-of 2026-07-01 \
  --format sarif \
  --fail-on-severity high \
  --out contract-redline.sarif
```

### 3. Xác minh trích dẫn trực tiếp qua DOS Legal Public API v1

Lấy khóa API tại [https://luat.app/api-mcp](https://luat.app/api-mcp):

```bash
export DOS_API_KEY="your_dos_api_key"
node examples/contract-redline-cli/src/cli.mjs \
  path/to/contract.docx \
  --format markdown \
  --as-of 2026-07-01
```

## Mô hình Bảo mật

- **Không phụ thuộc thư viện bên thứ ba**: Thuần Node.js >= 20 ESM (`node:fs`, `node:path`, `node:zlib`, `fetch` chuẩn).
- **Chống zip-bomb & XXE cho `.docx`**: Giới hạn kích thước nén (`5 MiB`), số mục ZIP (`256`), dung lượng giải nén `word/document.xml` (`2 MiB` qua `inflateRawSync(..., { maxOutputLength })`), tổng dung lượng giải nén (`10 MiB`) và tỷ lệ nén (`100:1`); kiểm tra CRC-32; chặn đường dẫn ZIP leo thang (`../`), mục ZIP mã hóa và khai báo XML `<!DOCTYPE`/`<!ENTITY`.
- **Chống leo thang thư mục & symlink**: Mọi tệp hợp đồng, playbook tùy chỉnh và tệp báo cáo `--out` bắt buộc nằm gọn trong `--workspace` và chặn tuyệt đối symlink.
- **Chống SSRF, chặn chuyển hướng & che bí mật sâu**: Chỉ cho phép HTTPS tới `https://api.dos.ai/v1/law` và `https://beta-api.dos.ai/v1/law` (loopback HTTP chỉ bật khi truyền `--allow-loopback`), luôn đặt `redirect: "manual"` (từ chối mọi 3xx fail-closed), giới hạn thời gian chờ/dung lượng phản hồi và tự động che mọi chuỗi `dos_sk_*`, `Bearer`, `whsec_*`, `x-api-key` khỏi lỗi và báo cáo.

## Kiểm thử

```bash
node --test examples/contract-redline-cli/test/*.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm

> Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Kết quả rà soát hợp đồng theo playbook, gợi ý redline và xác minh trích dẫn pháp luật Việt Nam chỉ mang tính tham khảo tự động. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản gốc tại [https://luat.app/](https://luat.app/) và tham vấn luật sư, chuyên gia thuế có thẩm quyền trước khi ký kết hợp đồng.
