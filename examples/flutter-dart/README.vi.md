# Flutter / Dart 3 Mobile Starter — DOS Legal API

> **English:** Xem [README.md](./README.md)

Bộ khởi tạo ứng dụng di động **Flutter / Dart 3 (`>=3.3.0 <4.0.0`) không phụ thuộc gói bên thứ ba** tích hợp **DOS Legal API** (`https://api.dos.ai/v1/law`) an toàn trên iOS và Android.

## Mô hình Bảo mật Mobile BFF (Bắt buộc)

Tệp thực thi di động (APK/IPA) có thể bị dịch ngược hoặc trích xuất trên thiết bị người dùng. **TUYỆT ĐỐI KHÔNG nhúng khóa thương mại `dos_sk_...` vào mã nguồn Flutter, tệp `.env` hay cờ `--dart-define`.**

`DosLawMobileClient` cưỡng chế nguyên tắc fail-closed ngay trên thiết bị:

| Chế độ | URL đích | Header xác thực | Mục đích sử dụng |
| --- | --- | --- | --- |
| `LawClientMode.bff` *(Khuyến nghị)* | `https://your-app.example.com/api/law/*` | `Authorization: Bearer <user_session_token>` | Ứng dụng iOS/Android thực tế gọi tính năng trả phí của DOS Legal API thông qua máy chủ BFF của bạn (nơi `DOS_API_KEY` được giữ kín phía server) |
| `LawClientMode.directFree` | `https://api.dos.ai/v1/law/*` | *(Không có)* | Tra cứu tầng Miễn phí (Free-tier) không cần xác thực hoặc thử nghiệm nhanh |

Các lớp bảo vệ di động tích hợp sẵn:
1. **Chặn khóa thương mại `dos_sk_`:** Từ chối mọi khóa `dos_sk_...` cấu hình cứng trong `DosLawMobileClientConfig` (`apiKey`, `defaultHeaders`, `x-api-key`) và từ chối mọi `sessionTokenProvider` trả về chuỗi bắt đầu bằng `dos_sk_` **trước khi gửi bất kỳ yêu cầu HTTP nào**.
2. **Kiểm tra URL nghiêm ngặt (HTTPS hoặc loopback thuần túy):** Chỉ cho phép `https://` hoặc `http://` tới địa chỉ loopback chính xác (`127.0.0.1`, `localhost`, `[::1]`) **không tra cứu DNS** — chặn toàn bộ IP mạng LAN, `0.0.0.0`, và tên miền giả mạo như `localhost.evil.com`.
3. **Ẩn bí mật tự động:** `redactSecrets()` xóa sạch `dos_sk_*`, `Bearer` token, header `Authorization` / `X-API-Key` và token phiên khỏi mọi ngoại lệ và nhật ký.
4. **Danh sách trắng liên kết ngoài:**
   - Liên kết Án lệ TANDTC được lọc fail-closed theo tiền tố chính thức `https://anle.toaan.gov.vn/`.
   - Liên kết xuất biểu mẫu `.docx` được xác thực theo đường dẫn chuẩn `/v1/law/templates/curated:<slug>/docx` hoặc `/api/law/templates/curated:<slug>/docx`.

## 7 Tác vụ Pháp lý An toàn cho Di động

| Tác vụ | Phương thức | Điểm nổi bật |
| --- | --- | --- |
| 1. Tra cứu pháp lý (`EvidencePack`) | `searchLaws(...)` | Trả về trích dẫn kèm tự động gắn nhãn biên tập **VBHN** (`isConsolidatedLegalDocRef`) |
| 2. Duyệt danh mục văn bản | `browseCatalog(...)` | Kiểm tra `q` sau khi cắt khoảng trắng (`1..160` ký tự -> `ArgumentError` trước HTTP), truyền tiếp cờ `degraded` & cảnh báo, **không bao giờ lưu cache** khi `degraded == true` hoặc có `Cache-Control: no-store` |
| 3. Kiểm tra hiệu lực | `checkEffectiveness(...)` | Xác thực URI chuẩn ELI/AKN (`vn/<docType>/<year>/<number>`) trước HTTP + nhãn biên tập **VBHN** |
| 4. Tra cứu Án lệ TANDTC | `searchPrecedents(...)` | Án lệ Tòa án nhân dân tối cao kèm chốt chặn tên miền `https://anle.toaan.gov.vn/` |
| 5. Biểu mẫu pháp lý (`.docx`) | `listTemplates(...)` & `getTemplate(...)` | Xác thực mã biểu mẫu (`curated:*`, `proc:*`, `app:*`) và đường dẫn xuất `.docx` chuẩn |
| 6. Mã HS & Biểu thuế FTA | `searchHsCodes(...)`, `getHsCodeDetail(...)`, `calculateHsTariff(...)` | Kiểm tra mã HS/chương/hiệp định trước HTTP, ước tính thuế nhập khẩu/TTĐB/VAT (MFN & 16 FTA Việt Nam), bỏ qua cache khi `degraded` / `no-store` |
| 7. Thủ tục hành chính (TTHC) | `searchProcedures(...)` & `getProcedure(...)` | Kiểm tra mã/slug TTHC trước HTTP, chốt chặn tên miền `https://dichvucong.gov.vn/`, bỏ qua cache khi `degraded` / `no-store` |

> **Miễn trừ trách nhiệm (Không phải tư vấn chuyên môn):** Thông tin ước tính thuế suất HS/FTA và tóm tắt thủ tục hành chính (TTHC) chỉ mang tính tham khảo, không phải tư vấn pháp lý chính thức hay thông báo xác định trước mã số hải quan. Luôn đối chiếu Biểu thuế hiện hành, quy tắc xuất xứ C/O và thành phần hồ sơ TTHC mới nhất tại `https://dichvucong.gov.vn/` hoặc cơ quan nhà nước có thẩm quyền.

## Bộ nhớ đệm TTL giới hạn dung lượng

`BoundedTtlCache` giới hạn số mục (`maxEntries`, mặc định `64`) và thời gian sống (`ttl`, mặc định `5 phút`), đồng thời **tuyệt đối không lưu cache** đối với:
- Bất kỳ phản hồi nào có `degraded == true`
- Bất kỳ phản hồi HTTP nào chứa `Cache-Control: no-store`

Luôn gọi `client.close()` trong `State.dispose()` của Flutter để đóng `HttpClient` sạch sẽ.

## Cấu trúc Thư mục

```text
examples/flutter-dart/
├── pubspec.yaml                                  # Không phụ thuộc gói ngoài (chạy CI offline)
├── analysis_options.yaml                         # Quy tắc phân tích Dart 3 nghiêm ngặt
├── lib/
│   └── dos_law_mobile_client.dart                # Client thuần thư viện chuẩn Dart 3 (dart:io, dart:convert, dart:async)
├── adapters/
│   └── lib/
│       ├── main.dart.example                     # Điểm vào Flutter Material 3 sẵn dùng
│       └── screens/
│           └── legal_search_page.dart.example    # Màn hình Material 3 (nhãn VBHN, banner degraded, thẻ Án lệ & .docx)
└── test/
    └── law_mobile_client_test.dart               # Bộ kiểm thử loopback HttpServer độc lập (không cần package:test)
```

## Kiểm tra Offline (Không cần `dart pub get`)

```bash
dart analyze examples/flutter-dart
dart run examples/flutter-dart/test/law_mobile_client_test.dart
```

Cả hai lệnh chạy hoàn toàn offline, không sinh `.dart_tool/` hay `pubspec.lock`.

## Tích hợp nhanh vào dự án Flutter

1. Sao chép `lib/dos_law_mobile_client.dart` vào thư mục `lib/` của ứng dụng Flutter.
2. Sao chép `adapters/lib/main.dart.example` -> `lib/main.dart` và `adapters/lib/screens/legal_search_page.dart.example` -> `lib/screens/legal_search_page.dart`.
3. Bỏ chú thích `flutter` và `url_launcher` trong `pubspec.yaml`, nối `_readUserSessionToken()` với kho lưu trữ phiên bảo mật của bạn và truyền URL BFF HTTPS khi build:

```bash
flutter run --dart-define=LAW_BFF_BASE_URL=https://your-app.example.com/api/law
```
