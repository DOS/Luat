# FastAPI Full-Stack Web Starter (`dos-law` SDK)

Bộ khởi tạo ứng dụng web full-stack FastAPI chuẩn sản xuất, **không cần thư viện bên thứ ba để chạy core và bộ test**, tích hợp trực tiếp SDK Python chính thức `dos-law` (`DosLawClient` / `AsyncDosLawClient`) với DOS Legal Core REST v1 API (`https://api.dos.ai/v1/law`).

## Tính năng nổi bật

- **Bảo mật khóa API tuyệt đối ở phía server**: `DOS_API_KEY` và `DOS_LAW_WEBHOOK_SECRET` không bao giờ xuất hiện trong HTML/JS trình duyệt hay phản hồi lỗi (tự động ẩn bí mật cho `dos_sk_...`, `Bearer ...`, `Authorization`, `X-API-Key`).
- **Đầy đủ 6 route chuẩn phía server**:
  1. `GET /api/law/search?q=&domain=&as_of=` — Tra cứu pháp luật (`search_laws`) trả về `EvidencePack` và trích dẫn có gắn nhãn tham khảo VBHN.
  2. `GET /api/law/catalog?q=&domain=&limit=&offset=` — Duyệt danh mục văn bản (`browse_catalog`), chặn `q` sau khi cắt khoảng trắng dài hơn 160 ký tự với HTTP `400` **trước khi gọi HTTP upstream**, và tự động gắn `Cache-Control: no-store` cùng thông báo cảnh báo khi `degraded: true`.
  3. `GET /api/law/effectiveness?uri=&as_of=` — Kiểm tra hiệu lực tại thời điểm (`check_effectiveness`), xác thực URI chuẩn ELI/AKN và gắn nhãn biên tập VBHN (`is_consolidated_legal_doc_ref`).
  4. `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/<id>` (kèm `GET /api/law/templates/<id>/docx`) — Tra cứu biểu mẫu pháp lý (`list_templates` / `get_template`), cung cấp liên kết xuất `.docx` và lọc an toàn URL tải từ cổng chính thức.
  5. `POST /api/law/risk` — Kiểm tra rủi ro doanh nghiệp theo MST (`check_business_risk`) và rủi ro nhà cung cấp hóa đơn theo thời điểm (`check_invoice_vendor_risk`), xử lý sạch các mã lỗi `401`/`402`/`503` với `Cache-Control: no-store`.
  6. `POST /api/law/webhooks/legal-watch` — Xác thực chữ ký HMAC-SHA256 trên raw body bằng `verify_webhook_signature` (`401` khi chữ ký sai/hết hạn, `413` khi body > 1 MiB) kết hợp bộ nhớ đệm chống phát lại có giới hạn TTL theo `X-DOS-Legal-Delivery-Id` (trả về `200 {"ok": true, "duplicate": true, "processed": false}` khi trùng lặp).
- **Giao diện HTML server-rendered chống XSS (`GET /`)**: Escape toàn bộ dữ liệu động bằng `html.escape`, hiển thị nhãn VBHN và biểu ngữ cảnh báo chế độ suy giảm (`degraded`), gắn sẵn `X-Content-Type-Options: nosniff`, `Content-Security-Policy` và `Cache-Control: no-store`.
- **Bảo vệ chống SSRF**: `validate_base_url` chỉ cho phép `https://` cho máy chủ từ xa hoặc `http://` cho loopback chính xác (`127.0.0.1`, `localhost`, `::1`), chặn redirect, thông tin đăng nhập nhúng trong URL, IPv4 không chuẩn, IP nội bộ và host metadata đám mây.

## Cấu trúc thư mục

| Tệp | Mô tả |
| --- | --- |
| `app_core.py` | Bộ định tuyến thuần Python 3.11+ stdlib + `dos_law` (`handle_request`), bảo vệ SSRF, ẩn bí mật, cache chống replay TTL và bộ render HTML chống XSS. |
| `preview_server.py` | Máy chủ HTTP nội bộ không cần dependency bên thứ ba (`python3 -B examples/fastapi-app/preview_server.py`). |
| `adapters/main.py.example` | Adapter FastAPI chuẩn với `lifespan` quản lý `AsyncDosLawClient`, `APIRouter` và `await request.body()` cho webhook HMAC. |
| `test_fastapi_app.py` | Bộ kiểm thử tích hợp loopback mock DOS Legal API, kiểm thử bảo mật và xác thực cú pháp `ast.parse()` cho `adapters/main.py.example`. |
| `.env.example` | Mẫu biến môi trường. |
| `requirements.txt` | `dos-law>=0.48.0` kèm tùy chọn `# fastapi` / `# uvicorn`. |

## Khởi chạy nhanh

### 1. Chạy preview server không cần cài thư viện ngoài

```bash
cp examples/fastapi-app/.env.example examples/fastapi-app/.env
export DOS_API_KEY="dos_sk_replace_me"
export DOS_LAW_BASE_URL="https://api.dos.ai/v1/law"
export DOS_LAW_WEBHOOK_SECRET="replace_me_with_16_plus_chars"
export PORT=8000

python3 -B examples/fastapi-app/preview_server.py
```

### 2. Chạy adapter FastAPI với Uvicorn

```bash
cp examples/fastapi-app/adapters/main.py.example examples/fastapi-app/main.py
pip install "dos-law>=0.48.0" "fastapi>=0.115.0" "uvicorn[standard]>=0.34.0"
uvicorn main:app --app-dir examples/fastapi-app --host 127.0.0.1 --port 8000 --reload
```

### 3. Chạy bộ kiểm thử

```bash
PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/fastapi-app -v
```
