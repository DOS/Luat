# Odoo 17/18 Bản địa hóa Việt Nam (`l10n_vn`) — Bộ khởi đầu Kiểm soát Rủi ro Pháp lý & Legal Watch (Python 3.11+)

[English (`README.md`)](./README.md)

Bộ khởi đầu **không phụ thuộc thư viện bên thứ ba** (Python 3.11+ standard library) kết nối **Odoo 17/18 Bản địa hóa Việt Nam (`l10n_vn`)** (`res.partner`, `account.move`, và Chatter `mail.message`) với **DOS Legal Core REST v1 API** chuẩn hóa (`https://api.dos.ai/v1/law`).

## Cấu trúc tệp

| Tệp | Mục đích |
| --- | --- |
| [`odoo_dos_law_bridge.py`](./odoo_dos_law_bridge.py) | Cầu nối HTTP thuần stdlib, chuẩn hóa & kiểm tra MST/CCCD Việt Nam (`10`, `10-3`, `12` chữ số CCCD), rà soát nhà cung cấp `res.partner` (`POST /v1/law/risk/lookup`), cổng chặn hóa đơn đầu vào `account.move` theo cơ chế fail-closed (`POST /v1/law/risk/invoice-check`), xác thực webhook Legal Watch HMAC-SHA256, làm giàu ghi chú Chatter (`POST /v1/law/compliance/impact` tách bạch VBHN + `GET /v1/law/case-law`), tra cứu danh mục pháp luật (`GET /v1/law/catalog` hỗ trợ `q` <= 160 ký tự & cảnh báo `degraded` trên Chatter), lớp bảo vệ SSRF HTTPS/loopback (chặn chuyển hướng HTTP), và `redact_secrets`. |
| [`odoo_addon_example/__manifest__.py.example`](./odoo_addon_example/__manifest__.py.example) | Mẫu manifest addon Odoo 17/18 phụ thuộc `account`, `l10n_vn`, và `mail`. |
| [`odoo_addon_example/models/account_move.py.example`](./odoo_addon_example/models/account_move.py.example) | Mẫu kế thừa model Odoo 17/18 (`res.partner`, `account.move.action_post`) và controller nhận webhook `/dos_law/webhook/legal_watch`. |
| [`test_odoo_bridge.py`](./test_odoo_bridge.py) | Bộ kiểm thử `unittest` chạy ngoại tuyến 100% với máy chủ giả lập DOS Legal Core trên loopback. |

## Các endpoint chuẩn hóa được sử dụng

| Quy trình trên Odoo | Endpoint DOS Legal Core REST v1 | Bảo đảm cốt lõi |
| --- | --- | --- |
| Rà soát mã số thuế `res.partner.vat` | `POST /v1/law/risk/lookup` | Kiểm tra MST doanh nghiệp 10 số, MST chi nhánh 10-3, hoặc CCCD 12 số của hộ kinh doanh (tự động lược tiền tố `VN` của `l10n_vn`). Chỉ dùng `POST` JSON (không dùng `GET`) để không lộ MST trong URL và nhật ký truy cập. |
| Cổng kiểm duyệt trước khi ghi sổ `account.move` | `POST /v1/law/risk/invoice-check` | Đối chiếu theo đúng thời điểm `invoice_date` với lịch sử thông báo rủi ro thuế và ngưỡng thanh toán không dùng tiền mặt đã duyệt Gate 4 (20 triệu VND trước `2025-07-01`; 5 triệu VND từ `2025-07-01`). Bảo toàn phán quyết `issued_before_notice` (`decision="ALLOW_WITH_DOSSIER"`) và tự động chặn an toàn (`decision="HOLD"`, `block_posting=True`) khi gặp `HIGH`, `CRITICAL`, `UNVERIFIED`, quy tắc chưa duyệt Gate 4, hoặc lỗi HTTP không phải 2xx / lỗi mạng / chuyển hướng. |
| Làm giàu tác động pháp lý trên Chatter | `POST /v1/law/compliance/impact` | Tách bạch rõ **văn bản sửa đổi, bổ sung có hiệu lực pháp lý** (`operative_amending_acts` / `amending_doc_number`) khỏi **Văn bản hợp nhất (VBHN)** (`consolidated_source_doc_number`, chỉ mang tính tham khảo biên tập, không làm phát sinh hiệu lực). Luôn giữ `human_review_required=True`. |
| Bổ sung Án lệ TANDTC trên Chatter | `GET /v1/law/case-law` | Chỉ chấp nhận đường dẫn cổng chính thức `https://anle.toaan.gov.vn/` và bảo toàn trạng thái hiệu lực `status` (`active`, `superseded`, `revoked`), cảnh báo rõ nếu án lệ đã bị thay thế hoặc bãi bỏ. |
| Tra cứu danh mục pháp luật (`q` + `degraded`) | `GET /v1/law/catalog` | Tự động cắt khoảng trắng `q`, bỏ qua chuỗi chỉ có khoảng trắng, ném `ValueError` trước khi gọi HTTP nếu `len(q) > 160` (`CATALOG_QUERY_MAX_LENGTH`), đánh dấu rõ VBHN chỉ mang tính tham khảo (`is_vbhn`, `is_reference_only`), và truyền `degraded: True` kèm `degraded_warning`, `Cache-Control: no-store`, cùng banner Chatter chống XSS (`format_catalog_chatter_html`). |
| Tra cứu mã HS & tính thuế XNK / FTA | `GET /v1/law/hs-codes`, `GET /v1/law/hs-codes/{code}`, `POST /v1/law/hs-codes/calculate` | Kiểm tra chặt trước khi gọi HTTP đối với mã HS 2/4/6/8 chữ số (`normalize_hs_code`), 21 biểu thuế/FTA chuẩn (`validate_hs_regime`), trị giá CIF dương (`<= 1e15`), và bắt buộc `exchange_rate_vnd` khi `USD`. Xuất HTML Chatter chống XSS (`format_hs_duty_chatter_html`) kèm lưu ý miễn trừ trách nhiệm song ngữ EN/VI. |
| Tra cứu Thủ tục hành chính (TTHC) & Cảnh báo lệch căn cứ pháp lý | `GET /v1/law/procedures`, `GET /v1/law/procedures/{codeOrSlug}` | Kiểm tra chặt trước khi gọi HTTP đối với `ProcedureCodeOrSlug` (`validate_procedure_code_or_slug`), chỉ chấp nhận URL cổng `https://dichvucong.gov.vn/` (`sanitize_dvcqg_source_url`), trích xuất cảnh báo lệch căn cứ pháp lý (`extract_procedure_drift_alerts`), xuất HTML Chatter chống XSS (`format_procedure_detail_chatter_html`, `format_procedure_search_chatter_html`) kèm miễn trừ trách nhiệm song ngữ EN/VI. |

## Khởi chạy nhanh (Python độc lập)

```python
import os
from odoo_dos_law_bridge import OdooDosLawBridge

bridge = OdooDosLawBridge(
    api_key=os.environ["DOS_API_KEY"],  # ví dụ: <YOUR_DOS_API_KEY>
    base_url="https://api.dos.ai/v1/law",
)

# 1. Rà soát mã số thuế nhà cung cấp từ res.partner
partner_check = bridge.screen_partner_vendor({"vat": "VN0100109106", "name": "Công ty TNHH ABC"})
print(partner_check.risk_level, partner_check.overall_status)

# 2. Kiểm duyệt hóa đơn đầu vào account.move trước khi chạy action_post()
decision = bridge.evaluate_vendor_bill(
    {
        "partner_vat": "VN0100109106",
        "invoice_date": "2026-07-15",
        "invoice_amount_vnd": 12_500_000,
        "same_day_total_vnd": 12_500_000,
        "invoice_type": "vat_einvoice",
    }
)
if decision.block_posting:
    raise RuntimeError(f"HOLD: {decision.reason}")

# 3. Tra cứu danh mục pháp luật với q (tối đa 160 ký tự) & cảnh báo chế độ suy giảm
catalog = bridge.browse_catalog(q="hóa đơn điện tử", domain="tax", year=2025, page=1, limit=20)
if catalog["degraded"]:
    print(catalog["degraded_warning"])  # Cache-Control: no-store

# 4. Tra cứu mã HS & tính thuế nhập khẩu FTA / TTĐB / GTGT
hs_matches = bridge.search_hs_codes(q="cà phê rang", chapter="09", regime="EVFTA")
hs_detail = bridge.get_hs_code_detail("0901.21.10", regime="EVFTA")
duty = bridge.calculate_hs_tariff(
    hs_code="0901.21.10",
    cif_value=10_000,
    currency="USD",
    exchange_rate_vnd=25_400,
    regime="EVFTA",
)
print(duty["landed_cost_vnd"], duty["disclaimer"]["vi"])

# 5. Tra cứu Thủ tục hành chính (TTHC) & cảnh báo lệch căn cứ pháp lý
tthc_matches = bridge.search_procedures(q="đăng ký doanh nghiệp", level="province", full_process=True)
tthc_detail = bridge.get_procedure_detail("1.001532", as_of_date="2026-07-01")
if tthc_detail["has_drift_alert"]:
    print(tthc_detail["drift_alerts"], tthc_detail["disclaimer"]["vi"])
```

> **Lưu ý miễn trừ trách nhiệm:** Không phải tư vấn pháp lý, tư vấn thuế hay tư vấn chuyên môn. Vui lòng đối chiếu phân loại mã HS, quy tắc xuất xứ FTA (C/O), trị giá hải quan và thông tin Thủ tục hành chính (TTHC) trực tiếp trên `https://dichvucong.gov.vn/`, với cơ quan Hải quan Việt Nam hoặc chuyên gia có giấy phép trước khi nộp hồ sơ.

## Cơ chế bảo mật

- **Chặn mặc định an toàn (Fail-closed):** Mọi trường hợp rủi ro `HIGH`, `CRITICAL`, `UNVERIFIED`, quy tắc chưa duyệt Gate 4, MST/ngày không hợp lệ, mã HTTP khác 2xx, hết thời gian chờ, hoặc chuyển hướng HTTP đều trả về `decision="HOLD"` và `block_posting=True`.
- **Xác thực Webhook Legal Watch bằng HMAC-SHA256:** Bắt buộc khóa bí mật `>= 16` ký tự, giới hạn kích thước payload (`1 MiB`), từ chối header `X-DOS-Legal-*` trùng lặp, khử trùng lặp UUID `X-DOS-Legal-Delivery-Id` (`WebhookReplayCache`, chỉ ghi nhận sau khi xác thực chữ ký thành công), cửa sổ chống phát lại `±300 giây` trên `X-DOS-Legal-Timestamp`, và so sánh chữ ký `X-DOS-Legal-Signature: v1=...` theo thời gian hằng (`hmac.compare_digest`).
- **Bảo vệ SSRF & Chặn Redirect:** Bắt buộc `https://` với IP công cộng cho máy chủ từ xa; chỉ cho phép `http://` với loopback (`localhost`, `127.0.0.1`, `::1`). Chặn thông tin đăng nhập nhúng trong URL, địa chỉ metadata đám mây, IPv4-mapped IPv6, IP dạng số không chuẩn, và toàn bộ chuyển hướng HTTP (`_NoRedirectHandler`).
- **Ẩn bí mật & chống XSS trên Chatter:** `redact_secrets` tự động che Bearer token, API key, khóa webhook và chữ ký HMAC; toàn bộ nội dung động hiển thị trên Chatter đều được mã hóa bằng `html.escape`.

## Kiểm thử ngoại tuyến

```bash
python3 -B -W error -m unittest discover -s examples/erp-odoo-vn -v
```
