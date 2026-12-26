# DOS Legal — Bộ khởi tạo Django 5 Full-Stack (`dos-law` SDK v0.54.0)

> Bản tiếng Anh: [README.md](./README.md)

Bộ khởi tạo web full-stack Django 5 chuẩn production, không phụ thuộc gói bên thứ ba ở lõi chạy được, tích hợp SDK Python chính thức [`dos-law`](../../sdks/python) (`DosLawClient`, `verify_webhook_signature`, `is_consolidated_legal_doc_ref`) với API chuẩn DOS Legal Core REST v1 (`https://api.dos.ai/v1/law`).

## Điểm nổi bật

- **Bí mật hoàn toàn phía server**: `DOS_API_KEY` và `DOS_LAW_WEBHOOK_SECRET` chỉ lưu ở phía server (Django `settings` / biến môi trường), không bao giờ lộ ra HTML, JS trình duyệt hay thông báo lỗi.
- **Không cần phụ thuộc bên thứ ba ở lõi**: `law_portal_core.py` và `preview_server.py` chạy trực tiếp bằng Python 3.11+ stdlib + `dos-law` (tự động fallback về `../../sdks/python/src` trong monorepo).
- **Bảo vệ SSRF và ẩn bí mật nghiêm ngặt**: Chỉ cho phép `https://` với host từ xa và `http://` duy nhất cho loopback tường minh (`127.0.0.1`, `localhost`, `::1`), chặn HTTP redirect, và tự động ẩn `dos_sk_...`, `Authorization`, `X-API-Key`, webhook secret khỏi mọi phản hồi lỗi.
- **Đầy đủ 6 route phía server + giao diện HTML chống XSS**:
  - `GET /` — Giao diện HTML render phía server (`html.escape`, nhãn tham khảo VBHN, cảnh báo `degraded`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy`, `Cache-Control: no-store`).
  - `GET /api/law/search?q=&domain=&as_of=` — Gọi `search_laws` trả về `EvidencePack` kèm trích dẫn.
  - `GET /api/law/catalog?q=&domain=&limit=&offset=` — Gọi `browse_catalog`; từ chối `q` sau khi trim > 160 ký tự với mã HTTP `400` **trước** khi gọi upstream; tự đặt `Cache-Control: no-store` và cảnh báo rõ khi `degraded` là `true`.
  - `GET /api/law/effectiveness?uri=&as_of=` — Gọi `check_effectiveness`, kiểm tra URI ELI/AKN chuẩn và gắn nhãn biên tập VBHN (*Văn bản hợp nhất — chỉ tham khảo, không thay thế văn bản gốc*).
  - `GET /api/law/templates?q=&category=&docx=` & `GET /api/law/templates/<id>` — Gọi `list_templates`, `get_template` và xuất tệp `.docx` (`?docx=1` hoặc `/docx`).
  - `POST /api/law/risk` — Gọi `check_business_risk` / `check_invoice_vendor_risk` với xử lý sạch lỗi `401` / `402` / `503`, không rò rỉ khóa bí mật.
  - `POST /api/law/webhooks/legal-watch` — Xác thực chữ ký HMAC-SHA256 trên raw body bằng `verify_webhook_signature`, giới hạn thân yêu cầu 1 MiB (`413`), từ chối chữ ký sai hoặc quá hạn (`401`), và bộ nhớ đệm chống replay có TTL giới hạn theo `X-DOS-Legal-Delivery-Id` (`200 {"ok": true, "duplicate": true, "processed": false}` khi gửi lặp).

## Chạy nhanh (Server xem trước không cần Django)

```bash
cp examples/django-app/.env.example examples/django-app/.env
DOS_API_KEY=dos_sk_replace_me \
DOS_LAW_BASE_URL=https://api.dos.ai/v1/law \
DOS_LAW_WEBHOOK_SECRET=replace_me_min_16_chars \
python3 -B examples/django-app/preview_server.py
```

Mở `http://127.0.0.1:8000/` trên trình duyệt.

## Chạy bộ kiểm thử tự động

```bash
PYTHONPATH=sdks/python/src python3 -B -W error -m unittest discover -s examples/django-app -v
```

Bộ kiểm thử mock loopback xác minh toàn bộ 6 route API, chặn `q > 160` trước HTTP (`400`), `degraded: true` + `Cache-Control: no-store`, nhãn VBHN, webhook hợp lệ/sai chữ ký/quá hạn/trùng lặp/quá 1 MiB, chống XSS, ẩn khóa bí mật, chặn URL `http://` không phải loopback và kiểm tra cú pháp `ast.parse()` cho toàn bộ `adapters/*.py.example`.

## Tích hợp vào dự án Django 5

1. Cài đặt gói cần thiết:
   ```bash
   pip install -r examples/django-app/requirements.txt
   pip install "Django>=5.1,<6.0"
   ```
2. Sao chép `law_portal_core.py` vào ứng dụng Django của bạn (ví dụ `law_portal/`).
3. Sao chép các tệp adapter Django 5 trong `examples/django-app/adapters/`:
   - `adapters/settings_snippet.py.example` -> gộp vào `settings.py`
   - `adapters/views.py.example` -> `law_portal/views.py`
   - `adapters/urls.py.example` -> `law_portal/urls.py`
   - `adapters/templates/law/index.html.example` -> `law_portal/templates/law/index.html`
4. Gắn `law_portal.urls` vào `urls.py` gốc. Trước khi mở công khai `/api/law/*`, hãy thêm lớp xác thực (ví dụ `@login_required`) và giới hạn tốc độ (rate limiting) để tránh người dùng ẩn danh tiêu tốn hạn mức `DOS_API_KEY` phía server. Lưu ý `POST /api/law/risk` giữ nguyên bảo vệ CSRF của Django, còn `POST /api/law/webhooks/legal-watch` dùng `@csrf_exempt` và xác thực bằng HMAC-SHA256 trên raw body. Với môi trường production nhiều worker, hãy thay bộ nhớ đệm chống replay bằng Redis/Django cache dùng chung.
