# DOS.AI Pháp luật Việt Nam — Công cụ Kiểm toán Hàng loạt Thư mục Pháp lý Google Drive, SharePoint & Cục bộ

> **Bộ khởi tạo Node.js 20+ ESM không phụ thuộc thư viện bên thứ ba (zero-dependency)** giúp quét hàng loạt thư mục tài liệu đồng bộ cục bộ, **Google Drive API v3** và **Microsoft Graph SharePoint / OneDrive** (`.docx`, `.md`, `.txt`) để phát hiện trích dẫn văn bản quy phạm pháp luật Việt Nam đã hết hiệu lực/bị thay thế, cảnh báo **Văn bản hợp nhất (VBHN)**, sai lệch căn cứ pháp lý **TTHC DVCQG** và **mã HS** qua DOS Legal Public API v1 (`https://api.dos.ai/v1/law`).

English guide: [README.md](./README.md)

## Tính năng chính

- **Bộ đọc `.docx`, `.md`, `.txt` thuần `node:zlib` (`src/docx-reader.mjs`)**: Trích xuất trực tiếp `word/document.xml` từ tệp `.docx` bằng `node:zlib` (`inflateRawSync` có giới hạn cứng `maxOutputLength`) — không cần cài Microsoft Word, LibreOffice hay gói npm bên ngoài. Chống zip-bomb (giới hạn kích thước nén/giải nén, số mục ZIP, tỷ lệ nén 100:1), xác minh CRC-32, chặn đường dẫn ZIP leo thang (`../`), mục ZIP mã hóa và tấn công XXE (`<!DOCTYPE`/`<!ENTITY`).
- **3 Bộ kết nối nguồn tài liệu (`src/providers.mjs`)**:
  1. **Thư mục đồng bộ cục bộ (`--source local`)**: Quét thư mục cục bộ hoặc thư mục đồng bộ Google Drive / OneDrive / SharePoint trên máy trạm với cơ chế cô lập `realpath`/symlink chặt chẽ (chặn symlink thoát thư mục gốc, vòng lặp symlink, symlink hỏng) và đọc bằng `O_NOFOLLOW`.
  2. **Google Drive API v3 (`--source gdrive`)**: Duyệt đệ quy phân trang qua `files.list`, tải tệp `.docx`/`.md`/`.txt` qua `files.get?alt=media` và tự động xuất Google Docs (`application/vnd.google-apps.document`) sang `.docx`, ghim chặt tên miền `https://www.googleapis.com`.
  3. **Microsoft Graph SharePoint / OneDrive (`--source sharepoint`)**: Duyệt phân trang `drives/{driveId}/items/{itemId}/children` ghim chặt `https://graph.microsoft.com`, xác thực chặt `@microsoft.graph.downloadUrl` (bắt buộc HTTPS + chặn IP nội bộ/private IP) và **tuyệt đối không chuyển tiếp header `Authorization` qua chuyển hướng tải tệp khác nguồn (cross-origin redirect)**.
- **Kiểm toán trích dẫn pháp luật, VBHN, TTHC & mã HS (`src/auditor.mjs`)**:
  - Xác minh **Canonical ELI/AKN URI** (`vn/{doc_type}/{year}/{slug}`) qua `POST /v1/law/effectiveness`.
  - Xác minh **số hiệu văn bản QPPL** qua `POST /v1/law/citations/verify`, kèm dữ liệu kiểm thử `--offline` tất định cho các chuỗi thay thế trọng yếu:
    - Đăng ký doanh nghiệp (`#545`): Nghị định `01/2021/NĐ-CP` -> `168/2025/NĐ-CP` (hiệu lực `2025-07-01`)
    - Bảo hiểm xã hội: Luật `58/2014/QH13` -> `41/2024/QH15` (hiệu lực `2025-07-01`)
    - Thuế giá trị gia tăng: Luật `13/2008/QH12` -> `48/2024/QH15` (hiệu lực `2025-07-01`)
    - Hóa đơn điện tử: Nghị định `123/2020/NĐ-CP` -> `70/2025/NĐ-CP` (`2025-06-01`) -> `254/2026/NĐ-CP` (hiệu lực `2026-07-01`)
    - Dữ liệu cá nhân (PDPA): Nghị định `13/2023/NĐ-CP` -> Luật `91/2025/QH15` & Nghị định `356/2025/NĐ-CP` (`2026-01-01`)
  - Tách bạch và cảnh báo **Văn bản hợp nhất (VBHN)** không thay thế văn bản QPPL gốc đang thi hành.
  - Kiểm tra mã **TTHC DVCQG** (`2.002043`, `1.001193`, `1.004602`) qua `GET /v1/law/procedures/{code}` và **mã HS** qua `GET /v1/law/hs-codes/{code}`.
  - **Bộ đệm gia tăng theo mã băm SHA-256**: Khóa đệm kết hợp `(contentHash + as_of_date)` giúp bỏ qua tệp không đổi trong cùng ngày kiểm toán, đồng thời sinh `sync_hash` ổn định (loại trừ `as_of_date`) cho đồng bộ sổ đăng ký tuân thủ.
- **Báo cáo tất định & Cổng chặn CI (`src/reporters.mjs`, `src/cli.mjs`)**:
  - Hỗ trợ `--format markdown|json|sarif|csv` — chuẩn **SARIF 2.1.0** cho GitHub Code Scanning và **CSV an toàn chống tiêm công thức bảng tính** (vô hiệu hóa ký tự đầu `=`, `+`, `-`, `@`, `\t`, `\r`).
  - Hỗ trợ `--fail-on-severity critical|high|medium|low|none` (mã thoát `2` khi vượt ngưỡng).

## Hướng dẫn nhanh

### 1. Chạy thử offline trên thư mục mẫu (`.docx`, `.md`, `.txt`)

```bash
node examples/cloud-drive-legal-folder-auditor/src/cli.mjs \
  --source local \
  --folder examples/cloud-drive-legal-folder-auditor/samples \
  --offline \
  --as-of 2026-07-01
```

### 2. Xuất báo cáo CSV / SARIF kèm bộ đệm gia tăng & cổng chặn CI

```bash
node examples/cloud-drive-legal-folder-auditor/src/cli.mjs \
  --source local \
  --folder examples/cloud-drive-legal-folder-auditor/samples \
  --offline \
  --as-of 2026-07-01 \
  --cache .dos-audit-cache.json \
  --format csv \
  --fail-on-severity high \
  --out legal-folder-register.csv
```

### 3. Kiểm toán trực tiếp Google Drive

Lấy khóa API DOS Legal tại [https://luat.app/api-mcp](https://luat.app/api-mcp) và mã thông báo OAuth chỉ đọc (`drive.readonly`):

```bash
export DOS_API_KEY="your_dos_api_key"
export GOOGLE_DRIVE_ACCESS_TOKEN="your_google_oauth_access_token"
node examples/cloud-drive-legal-folder-auditor/src/cli.mjs \
  --source gdrive \
  --folder-id "1AbCdEfGhIjKlMnOpQrStUvWxYz" \
  --format sarif \
  --out gdrive-audit.sarif
```

### 4. Kiểm toán trực tiếp SharePoint / OneDrive

```bash
export DOS_API_KEY="your_dos_api_key"
export SHAREPOINT_ACCESS_TOKEN="your_microsoft_graph_access_token"
node examples/cloud-drive-legal-folder-auditor/src/cli.mjs \
  --source sharepoint \
  --drive-id "b!exampleDriveId" \
  --folder-id "root" \
  --format markdown
```

## Mô hình Bảo mật

- **Cô lập thông tin xác thực theo đích đến**: `GOOGLE_DRIVE_ACCESS_TOKEN` chỉ gửi tới `https://www.googleapis.com`; `SHAREPOINT_ACCESS_TOKEN` chỉ gửi tới `https://graph.microsoft.com` (không bao giờ chuyển tiếp sang `@microsoft.graph.downloadUrl` hoặc đích redirect khác nguồn); `DOS_API_KEY` chỉ gửi tới `https://api.dos.ai/v1/law` (hoặc `beta-api.dos.ai`).
- **Chống SSRF, chuyển hướng, giới hạn dung lượng & che bí mật sâu**: Chặn dải IP nội bộ/RFC1918/link-local/metadata, mặc định `redirect: "manual"`, giới hạn dung lượng phản hồi JSON/tải tệp và tự động che `dos_sk_*`, `ya29.*`, JWT, `Bearer` khỏi mọi báo cáo, lỗi và bộ đệm.
- **Liên kết nguồn chính thức**: Chỉ chấp nhận liên kết tới `https://luat.app/` và `https://dichvucong.gov.vn/`.

## Kiểm thử

```bash
node --test examples/cloud-drive-legal-folder-auditor/test/*.test.mjs tests/cloud-drive-legal-folder-auditor.test.mjs
```

## Tuyên bố miễn trừ trách nhiệm

> Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Kết quả kiểm toán hàng loạt thư mục tài liệu, xác minh trích dẫn pháp luật Việt Nam, kiểm tra sai lệch thủ tục hành chính (TTHC) DVCQG và tra cứu mã HS chỉ mang tính tham khảo tự động. Văn bản hợp nhất (**VBHN**) chỉ là tài liệu biên tập tham khảo, không thay thế văn bản quy phạm pháp luật gốc đang có hiệu lực. Luôn đối chiếu văn bản chính thức tại [https://luat.app/](https://luat.app/) và [https://dichvucong.gov.vn/](https://dichvucong.gov.vn/), đồng thời tham vấn luật sư, chuyên gia thuế hoặc hải quan có thẩm quyền trước khi áp dụng.
