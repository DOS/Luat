# Khởi tạo Ứng dụng Di động React Native / Expo (`@dos.ai/law`)

Bộ khung khởi tạo **React Native / Expo** không dùng phụ thuộc runtime bên thứ ba để tích hợp **DOS Legal API** (`https://api.dos.ai/v1/law`), sử dụng lõi Web `fetch` thuần, cơ chế chặn rò rỉ khóa bí mật trên di động, bộ nhớ đệm TTL LRU có giới hạn và các adapter mẫu cho Expo.

> Tài liệu tiếng Anh: [README.md](./README.md)

## Kiến trúc Bảo mật: Mô hình Mobile BFF

Gói cài đặt di động (`.ipa` trên iOS / `.apk` trên Android) và biến môi trường `EXPO_PUBLIC_*` đều có thể bị trích xuất công khai. Do đó:

- **TUYỆT ĐỐI KHÔNG nhúng `DOS_API_KEY` (`dos_sk_...`)** vào `EXPO_PUBLIC_*`, `app.json` hay mã nguồn TypeScript phía ứng dụng di động.
- **Ứng dụng thương mại / có xác thực (`mode: "bff"`):** Điều hướng mọi yêu cầu qua máy chủ **Backend-For-Frontend (BFF)** của bạn (ví dụ [`examples/nextjs-app`](../nextjs-app)) — nơi lưu trữ `DOS_API_KEY` an toàn ở server và xác thực người dùng di động bằng phiên đăng nhập ngắn hạn (`getSessionToken()`).
- **Ứng dụng Free-tier không cần xác thực (`mode: "direct-free"`):** Gọi trực tiếp các endpoint công khai tại `https://api.dos.ai/v1/law` mà không nhúng API key.
- **Lớp bảo vệ runtime:** `MobileDosLawClient` tự động từ chối mọi khóa `dos_sk_...` truyền qua cấu hình, `defaultHeaders`, `baseUrl` hoặc giá trị trả về từ `getSessionToken()` (ném `MobileSecurityError` trước khi gửi HTTP).

## Tính năng chính

- **Lõi Web `fetch` thuần (`src/`)**: Không dùng `node:*` — chạy đồng nhất trên React Native (Hermes), Expo, trình duyệt và Node.js 22+.
- **Kiểm soát URL & Che giấu Bí mật**:
  - Chỉ chấp nhận `https://` cho máy chủ từ xa và loopback chính xác `http://127.0.0.1`, `http://localhost`, `http://[::1]` cho phát triển cục bộ (chặn `http://` không phải loopback, chặn tên miền giả mạo như `localhost.evil.com` và URL nhúng thông tin đăng nhập).
  - Tự động che giấu (`redact`) các chuỗi nhạy cảm (`dos_sk_...`, `Authorization`, `X-API-Key`, `Bearer`, và session token) trong toàn bộ thông báo lỗi.
- **7 Thao tác Pháp lý An toàn cho Di động**:
  1. `searchLaws` — Tra cứu pháp luật Việt Nam trả về `EvidencePack` có trích dẫn.
  2. `browseCatalog` — Duyệt danh mục văn bản với kiểm tra `q.trim()` từ `1..160` ký tự trước khi gọi HTTP và truyền trạng thái `degraded` + cảnh báo.
  3. `checkEffectiveness` — Kiểm tra hiệu lực văn bản theo URI chuẩn ELI/AKN và gắn nhãn **VBHN** (`isConsolidatedLegalDocRef`) cho văn bản hợp nhất.
  4. `searchPrecedents` — Tra cứu Án lệ TANDTC với bộ lọc tên miền cổng chính thức `https://anle.toaan.gov.vn/`.
  5. `listTemplates` & `getTemplate` — Tra cứu biểu mẫu & hợp đồng mẫu kèm xác thực đường dẫn xuất `.docx`.
  6. `searchHsCodes`, `getHsCodeDetail` & `calculateHsTariff` — Tra cứu mã HS, thuế suất MFN/FTA và ước tính thuế nhập khẩu/VAT/TTĐB có kiểm tra mã HS trước HTTP và bỏ qua cache khi `degraded` / `no-store`.
  7. `searchProcedures` & `getProcedure` — Tra cứu Thủ tục hành chính (TTHC) kèm chốt chặn tên miền `https://dichvucong.gov.vn/` và bỏ qua cache khi `degraded` / `no-store`.
- **Bộ nhớ đệm TTL LRU có giới hạn**: Hỗ trợ `maxEntries` & `ttlMs`, **không bao giờ lưu cache** khi phản hồi có `degraded === true` hoặc header `Cache-Control` chứa `no-store`.
- **Hỗ trợ hủy bằng `AbortSignal`**: Hủy request đang chạy khi người dùng gõ tìm kiếm mới hoặc chuyển màn hình.
- **Bộ chuyển đổi View-Model (`src/view-models.ts`)**: `formatEvidenceCard`, `formatDegradedBanner`, `formatVbhnBadge`, `formatPrecedentCard`, `formatTemplateCard`, `formatHsCodeCard`, `formatHsTariffCalculation`, `formatProcedureCard`, và `isSafeExternalLegalUrl`.

> **Miễn trừ trách nhiệm (Không phải tư vấn chuyên môn):** Thông tin ước tính thuế suất HS/FTA và tóm tắt thủ tục hành chính (TTHC) chỉ mang tính tham khảo, không phải tư vấn pháp lý chính thức hay thông báo xác định trước mã số hải quan. Luôn đối chiếu Biểu thuế hiện hành, quy tắc xuất xứ C/O và thành phần hồ sơ TTHC mới nhất tại `https://dichvucong.gov.vn/` hoặc cơ quan nhà nước có thẩm quyền.

## Tích hợp nhanh vào Dự án Expo / React Native

Sao chép thư mục `src/` vào dự án Expo của bạn (ví dụ `src/lib/dos-law/`) và sử dụng các tệp mẫu trong `adapters/`:

1. `adapters/app.json.example` -> `app.json` (cấu hình `extra.lawBffBaseUrl`, không chứa `DOS_API_KEY`).
2. `adapters/src/hooks/useDosLawSearch.ts.example` -> `src/hooks/useDosLawSearch.ts` (React hook có debounce, `AbortController` và trạng thái cảnh báo `degraded`).
3. `adapters/src/screens/LegalSearchScreen.tsx.example` -> `src/screens/LegalSearchScreen.tsx` (màn hình `FlatList`, huy hiệu VBHN, thẻ Án lệ và nút tải `.docx` được bảo vệ bởi `isSafeExternalLegalUrl`).

## Biến Môi trường

Sao chép `.env.example` sang `.env`:

| Biến | Bắt buộc | Mặc định | Ghi chú |
| --- | --- | --- | --- |
| `EXPO_PUBLIC_LAW_BFF_URL` | Có (`mode: "bff"`) | — | URL HTTPS tới BFF của bạn (ví dụ `https://your-bff.example/api/law`). Chỉ cho phép `http://` loopback khi phát triển cục bộ. |
| `EXPO_PUBLIC_LAW_MODE` | Không | `bff` | `"bff"` (khuyến nghị) hoặc `"direct-free"` (`https://api.dos.ai/v1/law`). |

## Kiểm thử & Kiểm tra Kiểu (Typecheck)

Yêu cầu **Node.js >= 22.7.0**. Từ thư mục gốc của repository (sau khi build `sdks/typescript`):

```bash
pnpm --dir sdks/typescript exec tsc --noEmit -p ../../examples/react-native-expo/tsconfig.json
node --experimental-strip-types --test examples/react-native-expo/tests/*.test.ts
```
