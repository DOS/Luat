# Đặc tả Canonical URI Pháp luật Việt Nam (Lấy cảm hứng từ ELI / AKN)

> **Ngôn ngữ / Language:** Tiếng Việt | [English](../../specs/canonical-uri.md)

> **Trạng thái:** `v1.0.0` (Đồng bộ với `packages/luat-contracts`, `Apache-2.0`).

DOS Legal Core sử dụng định danh URI ổn định, dễ đọc cho con người lấy cảm hứng từ **ELI** (*European Legislation Identifier*) và **Akoma Ntoso (`AKN 3.1`)** để định địa chỉ cho các văn bản quy phạm pháp luật Việt Nam và từng nút cấu trúc bên trong văn bản.

**Bất biến cốt lõi:** Một Canonical URI (`doc_uri` hoặc `node_uri`) **không bao giờ thay đổi qua các lần sửa đổi hoặc các phiên bản theo thời gian**. Khả năng tái lập đúng tại một thời điểm (*point-in-time reproducibility*) đạt được bằng cách ghép một `node_uri` ổn định với `version_id` bất biến (`uuidv7`) hoặc tham số truy vấn `as_of_date` (`YYYY-MM-DD`).

---

## 1. Mẫu URI (URI Patterns)

### Document URI (`doc_uri`)

```text
vn/{doc_type}/{year}/{normalized_number}
```

Ví dụ:
- `vn/nd/2020/123-nd-cp` — Nghị định `123/2020/NĐ-CP`
- `vn/luat/2019/38-2019-qh14` — Luật Quản lý thuế `38/2019/QH14`
- `vn/tt/2021/78-2021-tt-btc` — Thông tư `78/2021/TT-BTC`
- `vn/bl/2019/45-2019-qh14` — Bộ luật Lao động `45/2019/QH14`

### Structural Node URI (`node_uri`)

```text
vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]
```

Ví dụ:
- `vn/nd/2020/123-nd-cp/art-10` — Điều 10, Nghị định `123/2020/NĐ-CP`
- `vn/nd/2020/123-nd-cp/art-10/cl-2` — Khoản 2, Điều 10, Nghị định `123/2020/NĐ-CP`
- `vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a` — Điểm a, Khoản 2, Điều 10, Nghị định `123/2020/NĐ-CP`
- `vn/nd/2020/123-nd-cp/ch-2/sec-1/art-15` — Chương II, Mục 1, Điều 15
- `vn/tt/2021/78-2021-tt-btc/app-1` — Phụ lục I

---

## 2. Quy tắc kiểm tra hợp lệ chính thức

1. **Độ dài & An toàn:** Tổng độ dài URI BẮT BUỘC trong khoảng `8..256` ký tự, đã cắt khoảng trắng đầu/cuối, không chứa `..`, `//`, hoặc `\`.
2. **Mã quốc gia (Jurisdiction):** Luôn là `vn`.
3. **Năm ban hành (`year`):** 4 chữ số trong khoảng `1900–2199` (`^(19\d{2}|20\d{2}|21\d{2})$`).
4. **Số hiệu chuẩn hóa (`normalized_number`, `1..64` ký tự):** `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` (chữ cái thường ASCII và chữ số, nối bằng dấu `-`).
5. **Thứ tự độ sâu phân cấp cấu trúc (Tăng nghiêm ngặt):**
   Mỗi đoạn cấu trúc có một độ sâu cố định và BẮT BUỘC xuất hiện theo thứ tự độ sâu **tăng nghiêm ngặt** (`depth_sau > depth_truoc`):

| Tiền tố | Đơn vị cấu trúc | Độ sâu | `node_type` tương ứng |
|---|---|---:|---|
| `part` | Phần | 1 | `chapter` |
| `app` | Phụ lục | 1 | `appendix` |
| `ch` | Chương | 2 | `chapter` |
| `sec` | Mục | 3 | `section` |
| `art` | Điều | 4 | `article` |
| `cl` | Khoản | 5 | `clause` |
| `pt` | Điểm | 6 | `point` |

*(Ví dụ: `art-10/cl-2/pt-a` có độ sâu `4 < 5 < 6` nên hợp lệ; `cl-2/art-10` hay `part-1/app-1` vi phạm thứ tự tăng nghiêm ngặt nên bị từ chối.)*

---

## 3. Quy tắc chuẩn hóa (`normalizeDocNumber` / `normalize_doc_number`)

1. **Chỉ dùng chữ thường ASCII:** Chuẩn hóa Unicode sang NFD, bỏ toàn bộ dấu thanh/dấu phụ tiếng Việt (`Đ`/`đ` -> `d`), rồi chuyển về chữ thường.
2. **Ký tự phân tách:** Thay mỗi chuỗi ký tự không phải chữ-số bằng một dấu `-`, gộp các dấu `-` liên tiếp thành một, và xóa `-` ở đầu/cuối.
3. **Điều khoản bổ sung:** Các điều, khoản được chèn thêm như `Điều 10a` hoặc `Khoản 2a` được chuẩn hóa thành `art-10a`, `cl-2a`.

---

## 4. 15 mã `doc_type` chuẩn

| Mã | Loại văn bản tiếng Việt | Tên tiếng Anh tương đương |
|---|---|---|
| `hp` | Hiến pháp | Constitution |
| `bl` | Bộ luật | Code |
| `luat` | Luật | Law |
| `nq` | Nghị quyết | Resolution |
| `pl` | Pháp lệnh | Ordinance |
| `l` | Lệnh | Order (Presidential Order) |
| `nd` | Nghị định | Decree |
| `qd` | Quyết định | Decision |
| `tt` | Thông tư | Circular |
| `ttlt` | Thông tư liên tịch | Joint Circular |
| `ct` | Chỉ thị | Directive |
| `vbhn` | Văn bản hợp nhất | Official Consolidated Text |
| `cv` | Công văn | Official Dispatch (guidance) |
| `tb` | Thông báo | Official Notice |
| `khac` | Khác | Other normative / administrative instrument |

*(Lưu ý: Riêng tham số query `doc_type` của endpoint `GET /v1/laws/catalog` còn hỗ trợ thêm 13 bí danh `snake_case` tiếng Việt như `nghi_dinh`, `thong_tu`, `bo_luat`, v.v. — tổng cộng 28 giá trị đầu vào trong `CatalogDocTypeInput` — nhưng Canonical URI luôn chỉ dùng đúng 15 mã chuẩn ở bảng trên.)*

---

## 5. Ngữ nghĩa `version_id` bất biến

Mỗi phiên bản hiệu lực cụ thể của một `node_uri` được gán một `version_id` chuẩn **`uuidv7`** duy nhất toàn cầu theo thứ tự thời gian, gắn với bộ ba `(node_uri, content_sha256, valid_from)`.

- Mọi trích dẫn trong phản hồi `EvidencePack` và trang `Legal Wiki` BẮT BUỘC tham chiếu đồng thời `node_uri` (địa chỉ logic ổn định) và `version_id` (bản chụp văn bản bất biến).
- Nếu một điều khoản được sửa đổi vào ngày `2026-07-01`, `node_uri` vẫn giữ nguyên là `vn/nd/2020/123-nd-cp/art-10/cl-2`, còn một `version_id` mới sẽ được tạo ra cho khoảng `valid_range` mới.

---

## 6. Ví dụ dùng Helper trong `@dos.ai/law` & `dos-law`

### TypeScript (`@dos.ai/law`)

```ts
import {
  buildDocumentUri,
  buildNodeUri,
  extractDocumentUri,
  isValidCanonicalUri,
  normalizeDocNumber,
  parseCanonicalUri,
} from "@dos.ai/law";

const slug = normalizeDocNumber("123/2020/NĐ-CP"); // "123-2020-nd-cp"
const docUri = buildDocumentUri("nd", 2020, "123-nd-cp"); // "vn/nd/2020/123-nd-cp"
const nodeUri = buildNodeUri(docUri, [
  { prefix: "art", id: "10" },
  { prefix: "cl", id: "2" },
]); // "vn/nd/2020/123-nd-cp/art-10/cl-2"

console.log(isValidCanonicalUri(nodeUri)); // true
console.log(extractDocumentUri(nodeUri)); // "vn/nd/2020/123-nd-cp"
console.log(parseCanonicalUri(nodeUri)?.nodeType); // "clause"
```

### Python (`dos-law` / `dos_law`)

```python
from dos_law import (
    StructuralSegment,
    build_document_uri,
    build_node_uri,
    extract_document_uri,
    is_valid_canonical_uri,
    normalize_doc_number,
    parse_canonical_uri,
)

slug = normalize_doc_number("123/2020/NĐ-CP")  # "123-2020-nd-cp"
doc_uri = build_document_uri("nd", 2020, "123-nd-cp")  # "vn/nd/2020/123-nd-cp"
node_uri = build_node_uri(
    doc_uri,
    [
        StructuralSegment(prefix="art", id="10"),
        StructuralSegment(prefix="cl", id="2"),
    ],
)  # "vn/nd/2020/123-nd-cp/art-10/cl-2"

assert is_valid_canonical_uri(node_uri)
assert extract_document_uri(node_uri) == doc_uri
parsed = parse_canonical_uri(node_uri)
print(parsed.node_type if parsed else None)  # "clause"
```

Hoặc kiểm tra nhanh qua CLI:

```bash
npx --package @dos.ai/law dos-law-check uri-check "vn/nd/2020/123-nd-cp/art-10/cl-2"
```
