# Canonical Vietnamese Legal URI Specification (ELI / AKN-Inspired)

> **Language / Ngôn ngữ:** English | [Tiếng Việt](../docs/vi/canonical-uri.md)

> **Status:** `v1.0.0` (Synced with `packages/luat-contracts`, `Apache-2.0`).

DOS Legal Core uses stable, human-readable, ELI (European Legislation Identifier) and Akoma Ntoso (`AKN 3.1`) inspired URIs to address Vietnamese normative legal documents and their structural nodes.

**Core Invariant:** A Canonical URI (`doc_uri` or `node_uri`) **never changes across amendments or temporal versions**. Point-in-time reproducibility is achieved by pairing a stable `node_uri` with an immutable `version_id` (`uuidv7`) or a query `as_of_date` (`YYYY-MM-DD`).

---

## 1. URI Patterns

### Document URI (`doc_uri`)

```text
vn/{doc_type}/{year}/{normalized_number}
```

Examples:
- `vn/nd/2020/123-nd-cp` — Nghị định `123/2020/NĐ-CP`
- `vn/luat/2019/38-2019-qh14` — Luật Quản lý thuế `38/2019/QH14`
- `vn/tt/2021/78-2021-tt-btc` — Thông tư `78/2021/TT-BTC`
- `vn/bl/2019/45-2019-qh14` — Bộ luật Lao động `45/2019/QH14`

### Structural Node URI (`node_uri`)

```text
vn/{doc_type}/{year}/{normalized_number}[/part-{id}][/ch-{id}][/sec-{id}][/art-{id}][/cl-{id}][/pt-{id}][/app-{id}]
```

Examples:
- `vn/nd/2020/123-nd-cp/art-10` — Điều 10, Nghị định `123/2020/NĐ-CP`
- `vn/nd/2020/123-nd-cp/art-10/cl-2` — Khoản 2, Điều 10, Nghị định `123/2020/NĐ-CP`
- `vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a` — Điểm a, Khoản 2, Điều 10, Nghị định `123/2020/NĐ-CP`
- `vn/nd/2020/123-nd-cp/ch-2/sec-1/art-15` — Chương II, Mục 1, Điều 15
- `vn/tt/2021/78-2021-tt-btc/app-1` — Phụ lục I

---

## 2. Formal Validation Rules

1. **Length & Safety:** Total URI length MUST be `8..256` characters, trimmed, with no `..`, `//`, or `\`.
2. **Jurisdiction:** Always `vn`.
3. **Year:** Four digits in `1900–2199` (`^(19\d{2}|20\d{2}|21\d{2})$`).
4. **Normalized Number (`1..64` chars):** `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` (lowercase ASCII alphanumeric slug).
5. **Structural Hierarchy Depth Ordering (Strictly Increasing):**
   Each structural segment has a fixed depth and MUST appear in strictly increasing depth order:

| Prefix | Structural Unit | Depth | Mapped `node_type` |
|---|---|---:|---|
| `part` | Phần | 1 | `chapter` |
| `app` | Phụ lục | 1 | `appendix` |
| `ch` | Chương | 2 | `chapter` |
| `sec` | Mục | 3 | `section` |
| `art` | Điều | 4 | `article` |
| `cl` | Khoản | 5 | `clause` |
| `pt` | Điểm | 6 | `point` |

*(For example, `art-10/cl-2/pt-a` has depths `4 < 5 < 6` and is valid; `cl-2/art-10` or `part-1/app-1` violates strictly increasing depth and is rejected.)*

---

## 3. Normalization Rules

1. **Lowercase ASCII Only:** Normalize to NFD, strip Vietnamese diacritics (`Đ`/`đ` -> `d`), and convert to lowercase.
2. **Separators:** Replace non-alphanumeric runs with a single `-`, collapse consecutive hyphens, and trim leading/trailing hyphens.
3. **Inserted Provisions:** Inserted Vietnamese provisions such as `Điều 10a` or `Khoản 2a` normalize to `art-10a`, `cl-2a`.

---

## 4. Canonical `doc_type` Codes (15 Values)

| Code | Vietnamese Document Type | English Equivalent |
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

---

## 5. Immutable `version_id` Semantics

Every concrete temporal version of a `node_uri` is assigned a globally unique, time-ordered **`uuidv7`** `version_id` bound to `(node_uri, content_sha256, valid_from)`.

- Citations in `EvidencePack` responses and `Legal Wiki` pages MUST reference both `node_uri` (stable logical address) and `version_id` (immutable text snapshot).
- If an article is amended on `2026-07-01`, `node_uri` stays `vn/nd/2020/123-nd-cp/art-10/cl-2`, while a new `version_id` is created for the new `valid_range`.

---

## 6. Official Consolidated Texts (`vbhn` — Văn bản hợp nhất) vs Operative Amending Acts

Under Vietnamese legislative consolidation practice, an **Official Consolidated Text** (*Văn bản hợp nhất*, `doc_type = vbhn`, e.g. `03/VBHN-BTC` -> `vn/vbhn/2026/03-vbhn-btc`) is an editorial restatement combining a base normative document with its amendments for reference. A `vbhn` does **not** itself enact new legal amendments — legal force comes from the underlying **operative amending acts** (e.g. `144/2026/NĐ-CP` -> `vn/nd/2026/144-nd-cp`, `421/2026/NĐ-CP` -> `vn/nd/2026/421-nd-cp`).

### `isConsolidatedLegalDocRef(docUri, docNumber)` Detection Rules

Clients and impact-assessment engines classify a document reference as an official consolidated text (`true`) if **either** condition holds:

1. **Canonical URI check (`docUri`):** After trimming whitespace, `docUri` starts with `vn/vbhn/` (case-insensitive, `/^vn\/vbhn\//i`), or parses via `parseLegalUri(docUri)` with `docType === "vbhn"`. Malformed `docUri` strings MUST NOT throw — ignore the parse error and fall back to the `docNumber` check.
2. **Document number check (`docNumber`):** After trimming whitespace, `docNumber` contains `vbhn` as a case-insensitive standalone token bounded by start/end, `/`, whitespace, or `-`: `/(?:^|[\/\s-])vbhn(?:[\/\s-]|$)/i` (matches `03/VBHN-BTC`, `12/VBHN-VPQH`, `VBHN 05/2026`; does not match arbitrary substrings).
3. Otherwise return `false` (operative amending or base normative act).

### Provenance Attribution in Regulatory Impact Summaries

When `assess_regulatory_impact` (`POST /v1/law/compliance/impact`) derives a clause diff from a `vbhn` snapshot:

- The consolidated text reference MUST be recorded in `diff_summary.consolidated_source_doc_number`, `diff_summary.consolidated_source_doc_uri`, and `diff_summary.consolidated_source_effective_date` — never misattributed as `amending_doc_*` or inside `operative_amending_acts`.
- The underlying amending decrees, laws, or circulars that actually enacted the change are listed in `diff_summary.operative_amending_acts` (`OperativeAmendingAct[]`, each carrying `doc_uri` and optional `doc_number`, `effective_date`, `relation_type`, and `affected_node_uris`).
