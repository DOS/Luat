# Canonical Vietnamese Legal URI Specification (ELI / AKN-Inspired)

> **Status:** `v0.1.0-draft` (Public Open Ecosystem Specification, `Apache-2.0`).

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
- `vn/l/2019/38-2019-qh14` — Luật Quản lý thuế `38/2019/QH14`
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

## 2. Formal ABNF Grammar

```abnf
canonical-uri     = doc-uri *( "/" node-segment )
doc-uri           = "vn/" doc-type "/" year "/" normalized-number

doc-type          = 1*8( ALPHA-LOWER / DIGIT )
year              = 4DIGIT
normalized-number = slug

node-segment      = node-prefix "-" slug
node-prefix       = "part" / "ch" / "sec" / "art" / "cl" / "pt" / "app"

slug              = alnum *( alnum / "-" )
alnum             = ALPHA-LOWER / DIGIT
ALPHA-LOWER       = %x61-7A ; a-z
DIGIT             = %x30-39 ; 0-9
```

Regular expression validation:
- **Document URI:** `^vn/[a-z0-9]{1,8}/[0-9]{4}/[a-z0-9]+(?:-[a-z0-9]+)*$`
- **Structural Node URI:** `^vn/[a-z0-9]{1,8}/[0-9]{4}/[a-z0-9]+(?:-[a-z0-9]+)*(?:/(?:part|ch|sec|art|cl|pt|app)-[a-z0-9]+(?:-[a-z0-9]+)*)*$`

---

## 3. Normalization Rules

1. **Lowercase ASCII Only:** Convert all characters to lowercase. Strip Vietnamese diacritics (`Đ`/`đ` -> `d`, `Ă`/`Â` -> `a`, `Ơ`/`Ô` -> `o`, `Ư` -> `u`, etc.).
2. **Separators:** Replace `/`, spaces, underscores, and punctuation with a single hyphen `-`. Collapse consecutive hyphens and trim leading/trailing hyphens.
3. **Document Number Preservation:** Preserve the official document number suffix (e.g., `123/2020/NĐ-CP` -> `123-nd-cp` or `123-2020-nd-cp`; the year segment is always canonical in `{year}`). Once assigned in the canonical registry, a `doc_uri` is immutable.
4. **Roman Numerals in Structural Segments:** Normalize Roman numerals in chapters/appendices to Arabic digits when unambiguous (`Chương II` -> `ch-2`, `Phụ lục I` -> `app-1`).
5. **Inserted Articles/Clauses:** Vietnamese amendments frequently insert numbered provisions such as `Điều 10a` or `Khoản 2a`; normalize these as `art-10a`, `cl-2a`.

---

## 4. Standard `doc_type` Codes

| Code | Vietnamese Document Type | English Equivalent |
|---|---|---|
| `hp` | Hiến pháp | Constitution |
| `bl` | Bộ luật | Code |
| `l` | Luật | Law |
| `pl` | Pháp lệnh | Ordinance |
| `nq` | Nghị quyết | Resolution |
| `nd` | Nghị định | Decree |
| `qd` | Quyết định | Decision |
| `tt` | Thông tư | Circular |
| `ttlt` | Thông tư liên tịch | Joint Circular |
| `ct` | Chỉ thị | Directive |
| `cv` | Công văn | Official Dispatch (guidance) |
| `vbhn` | Văn bản hợp nhất | Official Consolidated Text |

---

## 5. Immutable `version_id` Semantics

Every concrete temporal version of a `node_uri` is assigned a globally unique, time-ordered **`uuidv7`** `version_id` bound to `(node_uri, content_sha256, valid_from)`.

- Citations in `EvidencePack` responses and `Legal Wiki` pages MUST reference both `node_uri` (stable logical address) and `version_id` (immutable text snapshot).
- If an article is amended on `2026-07-01`, `node_uri` stays `vn/nd/2020/123-nd-cp/art-10/cl-2`, while a new `version_id` is created for the new `valid_range`.
