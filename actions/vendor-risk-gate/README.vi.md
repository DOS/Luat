# GitHub Action Cổng Kiểm soát Rủi ro Nhà cung cấp & Hóa đơn (`actions/vendor-risk-gate`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Tài liệu chính](../../README.vi.md)

Composite GitHub Action tái sử dụng không phụ thuộc gói bên thứ ba, giúp tự động **kiểm tra rủi ro Mã số thuế (MST) nhà cung cấp và hóa đơn điện tử Việt Nam**, đồng thời hỗ trợ tùy chọn **kiểm tra mã thuế quan HS/FTA (`hs-codes`) và thủ tục hành chính (TTHC) giấy phép con DVCQG (`procedure-codes`)** trong CI/CD thông qua DOS Legal Core REST API v1 (`POST /risk/lookup`, `POST /risk/invoice-check`, `GET /hs-codes/{code}` và `GET /procedures/{codeOrSlug}`).

> **Khuyến cáo (VI):** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Kết quả kiểm tra rủi ro MST nhà cung cấp, phân loại mã HS/FTA và thủ tục hành chính (TTHC) giấy phép con chỉ mang tính tham khảo; vui lòng đối chiếu trực tiếp trên Cổng Dịch vụ công Quốc gia (`https://dichvucong.gov.vn/`) hoặc cơ quan Hải quan / cơ quan thuế và tham vấn chuyên gia có thẩm quyền.
>
> **Disclaimer (EN):** Not legal advice, not tax advice, and not professional advice. Vendor MST risk bulletins, HS/FTA tariff classifications, and DVCQG administrative procedure (TTHC) sub-license checks are informational only; verify current filings directly on `https://dichvucong.gov.vn/` or with Vietnam Customs / tax authorities and consult qualified counsel.

---

## Chế độ hoạt động

- **Kiểm chứng rủi ro trực tiếp (khi cung cấp `api-key`):**
  - Gọi `POST https://api.dos.ai/v1/law/risk/lookup` cho các bản ghi nhà cung cấp (`tax_code`).
  - Gọi `POST https://api.dos.ai/v1/law/risk/invoice-check` cho các bản ghi hóa đơn (khi có `invoice_date` / `invoice_number` / `invoice_symbol`).
  - Khi cung cấp `hs-codes`, gọi `GET https://api.dos.ai/v1/law/hs-codes/{code}` (tùy chọn `?as_of=YYYY-MM-DD`) để xác minh mã thuế quan HS Việt Nam 2/4/6/8 chữ số, khoảng hiệu lực (`valid_range`) và mức thuế MFN/FTA ưu đãi nhất.
  - Khi cung cấp `procedure-codes`, gọi `GET https://api.dos.ai/v1/law/procedures/{codeOrSlug}` (tùy chọn `?as_of_date=YYYY-MM-DD`) để xác minh thủ tục giấy phép con TTHC trên DVCQG, kiểm tra danh sách cho phép URL `https://dichvucong.gov.vn/` và cảnh báo lệch căn cứ pháp lý.
  - Phân loại mức độ rủi ro `low`, `medium`, `high` hoặc `critical`, ghi bảng tổng hợp tuân thủ Markdown kèm khuyến cáo miễn trừ song ngữ vào `$GITHUB_STEP_SUMMARY`, và đóng cổng an toàn (fail closed, mã thoát `1`) nếu có bản ghi đạt hoặc vượt ngưỡng `fail-on-level` hoặc khi API trả về lỗi non-2xx.
- **Kiểm tra cú pháp ngoại tuyến & dữ liệu mẫu dry-run (khi bỏ trống `api-key`, `require-live: false`):**
  - Kiểm tra cú pháp MST Việt Nam (`^(?:\d{10}|\d{10}-\d{3}|\d{12})$`), mã HS 2/4/6/8 chữ số và mã/slug TTHC DVCQG hoàn toàn cục bộ kèm dữ liệu mẫu dry-run, không gọi mạng — an toàn cho PR từ fork công khai mà không lộ secret.
  - Từ chối chạy (fail closed) nếu phát hiện MST, mã HS hoặc mã TTHC sai định dạng, tệp manifest rỗng hoặc tham số không hợp lệ.
- **Chế độ bắt buộc trực tuyến (`require-live: true`):**
  - Trả về lỗi ngay lập tức nếu thiếu `api-key`, không tự hạ xuống chế độ kiểm tra ngoại tuyến.

---

## Mẫu Workflow Sao chép & Dùng ngay

### 1. Kiểm soát rủi ro danh sách Nhà cung cấp & Hóa đơn trực tiếp

```yaml
name: Vendor & Invoice Risk Gate

on:
  pull_request:
    paths:
      - "vendors/**/*.json"
      - "vendors/**/*.csv"
      - "invoices/**/*.csv"

permissions:
  contents: read

jobs:
  vendor-risk-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7

      - name: Kiểm tra rủi ro MST Nhà cung cấp & Hóa đơn
        id: vendor_gate
        uses: DOS/Luat/actions/vendor-risk-gate@v0.47.0
        with:
          manifest-path: "vendors/approved-vendors.csv"
          fail-on-level: "high"
          api-key: ${{ secrets.DOS_API_KEY }}
          base-url: "https://api.dos.ai/v1/law"
          summary: "true"
          require-live: "true"

      - name: In kết quả cổng kiểm soát
        if: always()
        env:
          CHECKED: ${{ steps.vendor_gate.outputs.checked }}
          FLAGGED: ${{ steps.vendor_gate.outputs.flagged }}
          HIGH_RISK: ${{ steps.vendor_gate.outputs.high-risk }}
          PASSED: ${{ steps.vendor_gate.outputs.passed }}
        run: |
          echo "Checked: ${CHECKED}, Flagged: ${FLAGGED}, High-Risk: ${HIGH_RISK}, Passed: ${PASSED}"
```

### 2. Kiểm tra danh sách MST nội tuyến (an toàn cho Fork PR)

```yaml
      - uses: DOS/Luat/actions/vendor-risk-gate@v0.47.0
        with:
          tax-ids: |
            0100109106
            0300588569-001
```

---

## Định dạng tệp Manifest

### Tệp JSON

Hỗ trợ mảng cấp cao nhất gồm chuỗi MST hoặc đối tượng, hoặc đối tượng chứa mảng `vendors`, `invoices`, `items` hoặc `records`:

```json
{
  "vendors": [
    { "tax_code": "0100109106", "name": "Công ty Cổ phần Ví dụ" }
  ],
  "invoices": [
    {
      "tax_code": "0300588569-001",
      "name": "Chi nhánh Nhà cung cấp TNHH",
      "invoice_date": "2026-06-15",
      "invoice_symbol": "1C26TAA",
      "invoice_number": "00001234",
      "invoice_amount_vnd": 12500000,
      "invoice_type": "vat_einvoice"
    }
  ]
}
```

### Tệp CSV

Dòng tiêu đề bắt buộc có cột `tax_code` (hoặc `mst` / `tax_id`). Các cột tùy chọn: `name` (`vendor_name` / `label`), `invoice_date`, `invoice_symbol`, `invoice_number`, `invoice_amount_vnd`, `same_day_total_vnd`, `invoice_type`.

```csv
tax_code,name,invoice_date,invoice_symbol,invoice_number,invoice_amount_vnd
0100109106,Công ty Cổ phần Ví dụ,,,,
0300588569-001,Chi nhánh Nhà cung cấp TNHH,2026-06-15,1C26TAA,00001234,12500000
```

---

## Tham số đầu vào (Inputs)

| Tham số | Bắt buộc | Mặc định | Mô tả |
| --- | --- | --- | --- |
| `manifest-path` | Không* | `""` | Đường dẫn tệp manifest JSON hoặc CSV trong workspace. Chặn `..` và symlink trỏ ra ngoài workspace. |
| `tax-ids` | Không* | `""` | Danh sách MST Việt Nam phân tách bằng xuống dòng, dấu phẩy hoặc chấm phẩy (`10` chữ số, dạng chi nhánh `10-3` hoặc CCCD `12` chữ số). |
| `hs-codes` | Không* | `""` | Tùy chọn danh sách mã HS Việt Nam (`2`/`4`/`6`/`8` chữ số, ví dụ `84713020`, `8471.30.20`) phân tách bằng xuống dòng, dấu phẩy hoặc chấm phẩy để xác minh qua `GET /hs-codes/{code}` (hoặc dữ liệu mẫu dry-run ngoại tuyến). |
| `procedure-codes` | Không* | `""` | Tùy chọn danh sách mã/slug TTHC giấy phép con DVCQG (ví dụ `1.004602`, `2.002043.H26`) xác minh qua `GET /procedures/{codeOrSlug}` kèm kiểm tra chặt chẽ URL `https://dichvucong.gov.vn/`. |
| `as-of-date` | Không | `""` | Tùy chọn ngày ISO-8601 (`YYYY-MM-DD`) để kiểm tra hiệu lực biểu thuế HS (`?as_of=`) và cảnh báo lệch căn cứ pháp lý TTHC (`?as_of_date=`) tại thời điểm xác định. |
| `fail-on-level` | Không | `"high"` | Ngưỡng mức độ rủi ro tối thiểu làm fail bước CI: `"medium"`, `"high"` hoặc `"critical"`. |
| `api-key` | Không | `""` | API key thống nhất của DOS.AI (`dos_sk_...` tại [app.dos.ai](https://app.dos.ai); xem [luat.app/api-mcp](https://luat.app/api-mcp)). Bỏ trống để kiểm tra cú pháp ngoại tuyến & dữ liệu mẫu dry-run. |
| `base-url` | Không | `https://api.dos.ai/v1/law` | URL gốc REST API v1 của DOS Legal Core (chỉ chấp nhận `https://` công khai hoặc loopback cục bộ `http://127.0.0.1` / `http://localhost` / `http://[::1]`; chặn IP nội bộ/metadata). |
| `summary` | Không | `"true"` | Ghi bảng tổng hợp tuân thủ Markdown (kèm khuyến cáo song ngữ) vào `$GITHUB_STEP_SUMMARY`. |
| `require-live` | Không | `"false"` | Bắt buộc fail closed nếu thiếu `api-key` thay vì hạ xuống chế độ ngoại tuyến. |

\* Bắt buộc cung cấp ít nhất một trong các tham số `manifest-path`, `tax-ids`, `hs-codes` hoặc `procedure-codes`.

---

## Giá trị đầu ra (Outputs)

Đầu ra luôn được ghi (kể cả khi gặp lỗi) để các bước `if: always()` nhận được giá trị xác định:

| Đầu ra | Mô tả |
| --- | --- |
| `checked` | Tổng số bản ghi nhà cung cấp và hóa đơn đã kiểm tra. |
| `flagged` | Số bản ghi nhà cung cấp/hóa đơn có rủi ro từ `medium`, `high` đến `critical` (hoặc MST sai định dạng). |
| `high-risk` | Số bản ghi nhà cung cấp/hóa đơn có rủi ro `high` hoặc `critical` (hoặc MST sai định dạng). |
| `hs-checked` | Tổng số mã thuế quan HS Việt Nam duy nhất đã kiểm tra (`0` nếu không truyền `hs-codes`). |
| `hs-flagged` | Số mã HS bị gắn cờ rủi ro từ `medium` trở lên (hoặc sai định dạng/không tìm thấy/hết hiệu lực). |
| `procedures-checked` | Tổng số mã/slug TTHC giấy phép con DVCQG duy nhất đã kiểm tra (`0` nếu không truyền `procedure-codes`). |
| `procedure-drifts` | Số thủ tục TTHC có cảnh báo lệch căn cứ pháp lý, trạng thái hết hiệu lực/bãi bỏ hoặc không tìm thấy/sai định dạng. |
| `passed` | `"true"` nếu cổng kiểm soát đạt (`exitCode === 0`) trên toàn bộ hạng mục bật, `"false"` nếu không đạt. |

---

## Bảo mật & Đảm bảo kỹ thuật

- **Không phụ thuộc thư viện bên thứ ba:** Chỉ sử dụng các module có sẵn của Node 22+ (`node:fs`, `node:path`, `node:url`, `fetch` toàn cục).
- **Chống SSRF nghiêm ngặt:** `base-url` bắt buộc dùng `https://` công khai (chặn IP nội bộ, link-local và cloud metadata) hoặc loopback cục bộ (`http://127.0.0.1`, `http://localhost`, `http://[::1]`), không cho phép thông tin đăng nhập/query/fragment trong URL và chặn chuyển hướng HTTP (`redirect: "error"`).
- **Giới hạn truy cập tệp trong workspace:** Chặn path traversal `..`, đường dẫn tuyệt đối ngoài workspace, symlink trỏ ra ngoài `GITHUB_WORKSPACE` và tệp vượt quá 2 MiB.
- **Kiểm tra regex trước HTTP & danh sách cho phép DVCQG:** Xác thực MST, mã HS (2/4/6/8 chữ số) và mã/slug TTHC trước khi gọi mạng; bắt buộc `source_url` của TTHC thuộc đúng `https://dichvucong.gov.vn/` (fail closed nếu phát hiện URL giả mạo).
- **POST JSON cho MST, GET mã hóa đường dẫn cho HS/TTHC:** Mã số thuế luôn được gửi trong body JSON của yêu cầu POST (không bao giờ nằm trên URL query string); mã HS và mã/slug TTHC được kiểm tra và mã hóa URI cho `GET /hs-codes/{code}` và `GET /procedures/{codeOrSlug}`.
- **Che bí mật & escape an toàn:** Tự động che `Bearer`, `dos_sk_...`, `whsec_...` và giá trị secret khỏi log, annotation và `$GITHUB_STEP_SUMMARY`.
