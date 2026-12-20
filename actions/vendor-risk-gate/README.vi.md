# GitHub Action Cổng Kiểm soát Rủi ro Nhà cung cấp & Hóa đơn (`actions/vendor-risk-gate`)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](./README.md) · [Tài liệu chính](../../README.vi.md)

Composite GitHub Action tái sử dụng không phụ thuộc gói bên thứ ba, giúp tự động **kiểm tra rủi ro Mã số thuế (MST) nhà cung cấp và hóa đơn điện tử Việt Nam** trong CI/CD thông qua DOS Legal Core REST API v1 (`POST /risk/lookup` và `POST /risk/invoice-check`).

---

## Chế độ hoạt động

- **Kiểm chứng rủi ro trực tiếp (khi cung cấp `api-key`):**
  - Gọi `POST https://api.dos.ai/v1/law/risk/lookup` cho các bản ghi nhà cung cấp (`tax_code`).
  - Gọi `POST https://api.dos.ai/v1/law/risk/invoice-check` cho các bản ghi hóa đơn (khi có `invoice_date` / `invoice_number` / `invoice_symbol`).
  - Phân loại mức độ rủi ro `low`, `medium`, `high` hoặc `critical`, ghi bảng tổng hợp tuân thủ Markdown vào `$GITHUB_STEP_SUMMARY`, và đóng cổng an toàn (fail closed, mã thoát `1`) nếu có bản ghi đạt hoặc vượt ngưỡng `fail-on-level` hoặc khi API trả về lỗi non-2xx.
- **Kiểm tra cú pháp MST ngoại tuyến (khi bỏ trống `api-key`, `require-live: false`):**
  - Kiểm tra cú pháp MST Việt Nam (`^(?:\d{10}|\d{10}-\d{3}|\d{12})$`, hỗ trợ MST doanh nghiệp 10 số, chi nhánh 10-3 và mã số thuế hộ kinh doanh/CCCD 12 số) và định dạng trường hóa đơn hoàn toàn cục bộ, không gọi mạng — an toàn cho PR từ fork công khai mà không lộ secret.
  - Từ chối chạy (fail closed) nếu phát hiện MST sai định dạng, tệp manifest rỗng hoặc tham số không hợp lệ.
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
      - uses: actions/checkout@v4

      - name: Kiểm tra rủi ro MST Nhà cung cấp & Hóa đơn
        id: vendor_gate
        uses: DOS/Luat/actions/vendor-risk-gate@v0.18.0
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
      - uses: DOS/Luat/actions/vendor-risk-gate@v0.18.0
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
| `fail-on-level` | Không | `"high"` | Ngưỡng mức độ rủi ro tối thiểu làm fail bước CI: `"medium"`, `"high"` hoặc `"critical"`. |
| `api-key` | Không | `""` | API key thống nhất của DOS.AI (`dos_sk_...` tại [app.dos.ai](https://app.dos.ai); xem [luat.app/api-mcp](https://luat.app/api-mcp)). Bỏ trống để kiểm tra cú pháp MST ngoại tuyến. |
| `base-url` | Không | `https://api.dos.ai/v1/law` | URL gốc REST API v1 của DOS Legal Core (chỉ chấp nhận `https://` hoặc loopback cục bộ). |
| `summary` | Không | `"true"` | Ghi bảng tổng hợp tuân thủ Markdown vào `$GITHUB_STEP_SUMMARY`. |
| `require-live` | Không | `"false"` | Bắt buộc fail closed nếu thiếu `api-key` thay vì hạ xuống chế độ ngoại tuyến. |

\* Bắt buộc cung cấp ít nhất một trong hai tham số `manifest-path` hoặc `tax-ids`.

---

## Giá trị đầu ra (Outputs)

Đầu ra luôn được ghi (kể cả khi gặp lỗi) để các bước `if: always()` nhận được giá trị xác định:

| Đầu ra | Mô tả |
| --- | --- |
| `checked` | Tổng số bản ghi nhà cung cấp và hóa đơn đã kiểm tra. |
| `flagged` | Số bản ghi có rủi ro từ `medium`, `high` đến `critical` (hoặc MST sai định dạng). |
| `high-risk` | Số bản ghi có rủi ro `high` hoặc `critical` (hoặc MST sai định dạng). |
| `passed` | `"true"` nếu cổng kiểm soát đạt (`exitCode === 0`), `"false"` nếu không đạt. |

---

## Bảo mật & Đảm bảo kỹ thuật

- **Không phụ thuộc thư viện bên thứ ba:** Chỉ sử dụng các module có sẵn của Node 22+ (`node:fs`, `node:path`, `node:url`, `fetch` toàn cục).
- **Chống SSRF nghiêm ngặt:** `base-url` bắt buộc dùng `https://` hoặc loopback cục bộ (`http://127.0.0.1`, `http://localhost`, `http://[::1]`), không cho phép thông tin đăng nhập trong URL và chặn chuyển hướng HTTP (`redirect: "error"`).
- **Giới hạn truy cập tệp trong workspace:** Chặn path traversal `..`, đường dẫn tuyệt đối ngoài workspace, symlink trỏ ra ngoài `GITHUB_WORKSPACE` và tệp vượt quá 2 MiB.
- **Chỉ gửi POST JSON:** Mã số thuế luôn được gửi trong body JSON của yêu cầu POST (không bao giờ nằm trên URL query string).
- **Che bí mật & escape an toàn:** Tự động che `Bearer`, `dos_sk_...`, `whsec_...` và giá trị secret khỏi log, annotation và `$GITHUB_STEP_SUMMARY`.
