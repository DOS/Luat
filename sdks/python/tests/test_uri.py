import unittest

from dos_law import (
    LEGAL_DOC_TYPES,
    StructuralSegment,
    build_document_uri,
    build_node_uri,
    extract_document_uri,
    is_consolidated_legal_doc_ref,
    is_valid_canonical_uri,
    is_valid_document_uri,
    normalize_doc_number,
    parse_canonical_uri,
)


class CanonicalUriTests(unittest.TestCase):
    def test_parses_valid_node_uri_and_doc_types(self) -> None:
        self.assertEqual(len(LEGAL_DOC_TYPES), 15)
        self.assertTrue(is_valid_document_uri("vn/luat/2019/38-2019-qh14"))

        parsed = parse_canonical_uri("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a")
        self.assertIsNotNone(parsed)
        assert parsed is not None
        self.assertEqual(parsed.doc_type, "nd")
        self.assertEqual(parsed.year, 2020)
        self.assertEqual(parsed.normalized_number, "123-nd-cp")
        self.assertEqual(parsed.doc_uri, "vn/nd/2020/123-nd-cp")
        self.assertEqual(parsed.node_type, "point")
        self.assertFalse(parsed.is_document_uri)
        self.assertEqual(extract_document_uri(parsed.raw), "vn/nd/2020/123-nd-cp")
        self.assertEqual(
            parsed.segments,
            (
                StructuralSegment("art", "10"),
                StructuralSegment("cl", "2"),
                StructuralSegment("pt", "a"),
            ),
        )

    def test_normalizes_builds_and_validates(self) -> None:
        self.assertEqual(normalize_doc_number("123/2020/NĐ-CP"), "123-2020-nd-cp")
        doc_uri = build_document_uri("LUAT", 2019, "38-2019-QH14")
        self.assertEqual(doc_uri, "vn/luat/2019/38-2019-qh14")
        node_uri = build_node_uri(
            doc_uri, [StructuralSegment("art", "10a"), StructuralSegment("cl", "2")]
        )
        self.assertEqual(node_uri, "vn/luat/2019/38-2019-qh14/art-10a/cl-2")
        self.assertTrue(is_valid_canonical_uri(node_uri))

    def test_rejects_unknown_doc_type_bad_order_and_malformed_uris(self) -> None:
        self.assertFalse(is_valid_canonical_uri(""))
        self.assertFalse(is_valid_canonical_uri("us/nd/2020/123"))
        self.assertFalse(is_valid_canonical_uri("vn/unknown/2020/123"))
        self.assertFalse(is_valid_canonical_uri("vn/nd/1899/123-nd-cp"))
        self.assertFalse(is_valid_canonical_uri("vn/nd/2020/123-nd-cp/cl-2/art-10"))
        self.assertFalse(is_valid_canonical_uri("vn/nd/2020/123-nd-cp/part-1/app-1"))
        self.assertFalse(is_valid_canonical_uri("vn/ND/2020/123-nd-cp"))

    def test_is_consolidated_legal_doc_ref(self) -> None:
        self.assertTrue(is_consolidated_legal_doc_ref("vn/vbhn/2025/01-vbhn-btc"))
        self.assertTrue(
            is_consolidated_legal_doc_ref("  VN/VBHN/2025/01-VBHN-BTC  ")
        )
        self.assertTrue(
            is_consolidated_legal_doc_ref("vn/vbhn/2025/01-vbhn-btc/art-10")
        )
        self.assertTrue(is_consolidated_legal_doc_ref(None, "01/VBHN-VPQH"))
        self.assertTrue(is_consolidated_legal_doc_ref(doc_number="VBHN 02/2025"))
        self.assertTrue(is_consolidated_legal_doc_ref("", "2025-vbhn-btc"))
        self.assertTrue(is_consolidated_legal_doc_ref("   ", "  vbhn  "))
        # Falls through to doc_number when doc_uri is non-VBHN or unparseable
        self.assertTrue(
            is_consolidated_legal_doc_ref("vn/nd/2025/70-nd-cp", "01/VBHN-VPQH")
        )
        self.assertTrue(
            is_consolidated_legal_doc_ref("not-a-canonical-uri", "VBHN 02/2025")
        )

        # Non-VBHN documents, substring false positives, and empty/None inputs
        self.assertFalse(is_consolidated_legal_doc_ref("vn/nd/2025/70-nd-cp"))
        self.assertFalse(
            is_consolidated_legal_doc_ref("vn/nd/2025/70-nd-cp", "70/2025/NĐ-CP")
        )
        self.assertFalse(is_consolidated_legal_doc_ref(None, "70/2025/NĐ-CP"))
        self.assertFalse(is_consolidated_legal_doc_ref(None, "abcVBHNdef"))
        self.assertFalse(is_consolidated_legal_doc_ref(None, "VBHN123"))
        self.assertFalse(is_consolidated_legal_doc_ref(None, "123VBHN"))
        self.assertFalse(is_consolidated_legal_doc_ref("", ""))
        self.assertFalse(is_consolidated_legal_doc_ref("   ", "   "))
        self.assertFalse(is_consolidated_legal_doc_ref(None, None))
        self.assertFalse(is_consolidated_legal_doc_ref())


if __name__ == "__main__":
    unittest.main()
