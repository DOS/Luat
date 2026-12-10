import unittest

from dos_law_sdk import (
    StructuralSegment,
    build_document_uri,
    build_node_uri,
    is_valid_canonical_uri,
    parse_canonical_uri,
)


class CanonicalUriTests(unittest.TestCase):
    def test_parses_valid_node_uri(self) -> None:
        parsed = parse_canonical_uri("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a")
        self.assertIsNotNone(parsed)
        assert parsed is not None
        self.assertEqual(parsed.doc_type, "nd")
        self.assertEqual(parsed.year, 2020)
        self.assertEqual(parsed.normalized_number, "123-nd-cp")
        self.assertEqual(parsed.doc_uri, "vn/nd/2020/123-nd-cp")
        self.assertEqual(
            parsed.segments,
            (
                StructuralSegment("art", "10"),
                StructuralSegment("cl", "2"),
                StructuralSegment("pt", "a"),
            ),
        )

    def test_builds_and_validates(self) -> None:
        doc_uri = build_document_uri("ND", 2020, "123-ND-CP")
        self.assertEqual(doc_uri, "vn/nd/2020/123-nd-cp")
        node_uri = build_node_uri(
            doc_uri, [StructuralSegment("art", "10a"), StructuralSegment("cl", "2")]
        )
        self.assertEqual(node_uri, "vn/nd/2020/123-nd-cp/art-10a/cl-2")
        self.assertTrue(is_valid_canonical_uri(node_uri))

    def test_rejects_malformed_uris(self) -> None:
        self.assertFalse(is_valid_canonical_uri(""))
        self.assertFalse(is_valid_canonical_uri("us/nd/2020/123"))
        self.assertFalse(is_valid_canonical_uri("vn/nd/2020/123-nd-cp/bad-1"))
        self.assertFalse(is_valid_canonical_uri("vn/ND/2020/123-nd-cp"))


if __name__ == "__main__":
    unittest.main()
