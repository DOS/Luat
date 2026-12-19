package doslaw

import (
	"reflect"
	"strings"
	"testing"
)

func TestParseAndValidateCanonicalURI(t *testing.T) {
	if len(LegalDocTypes) != 15 {
		t.Fatalf("expected 15 canonical LegalDocTypes, got %d", len(LegalDocTypes))
	}

	for _, dt := range LegalDocTypes {
		uri := "vn/" + string(dt) + "/2020/123-nd-cp"
		if !IsValidDocumentURI(uri) {
			t.Fatalf("expected valid document URI for doc_type %q: %s", dt, uri)
		}
		if err := ValidateCanonicalURI(uri); err != nil {
			t.Fatalf("ValidateCanonicalURI(%q) unexpected error: %v", uri, err)
		}
	}

	parsed, err := ParseCanonicalURI("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a")
	if err != nil {
		t.Fatalf("ParseCanonicalURI unexpected error: %v", err)
	}
	if parsed.Country != "vn" {
		t.Errorf("Country = %q, want vn", parsed.Country)
	}
	if parsed.DocType != DocTypeND {
		t.Errorf("DocType = %q, want nd", parsed.DocType)
	}
	if parsed.Year != 2020 {
		t.Errorf("Year = %d, want 2020", parsed.Year)
	}
	if parsed.NormalizedNumber != "123-nd-cp" {
		t.Errorf("NormalizedNumber = %q, want 123-nd-cp", parsed.NormalizedNumber)
	}
	if parsed.DocURI != "vn/nd/2020/123-nd-cp" {
		t.Errorf("DocURI = %q, want vn/nd/2020/123-nd-cp", parsed.DocURI)
	}
	if parsed.NodeType != NodeTypePoint {
		t.Errorf("NodeType = %q, want point", parsed.NodeType)
	}
	if parsed.IsDocumentURI {
		t.Errorf("IsDocumentURI = true, want false")
	}
	wantSegs := []StructuralSegment{
		{Prefix: SegmentArticle, ID: "10"},
		{Prefix: SegmentClause, ID: "2"},
		{Prefix: SegmentPoint, ID: "a"},
	}
	if !reflect.DeepEqual(parsed.Segments, wantSegs) {
		t.Errorf("Segments = %#v, want %#v", parsed.Segments, wantSegs)
	}

	docURI, err := ExtractDocumentURI(parsed.Raw)
	if err != nil || docURI != "vn/nd/2020/123-nd-cp" {
		t.Errorf("ExtractDocumentURI = (%q, %v), want (vn/nd/2020/123-nd-cp, nil)", docURI, err)
	}

	// Verify appendix & part/ch/sec depth mapping
	app, err := ParseCanonicalURI("vn/tt/2021/78-2021-tt-btc/app-1")
	if err != nil || app.NodeType != NodeTypeAppendix {
		t.Fatalf("appendix parse failed: parsed=%+v err=%v", app, err)
	}
	sec, err := ParseCanonicalURI("vn/nd/2020/123-nd-cp/part-1/ch-2/sec-1/art-15")
	if err != nil || sec.NodeType != NodeTypeArticle || len(sec.Segments) != 4 {
		t.Fatalf("full hierarchy parse failed: parsed=%+v err=%v", sec, err)
	}
}

func TestNormalizeAndBuildURIs(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"123/2020/NĐ-CP", "123-2020-nd-cp"},
		{"38/2019/QH14", "38-2019-qh14"},
		{"Nghị định 123/2020/NĐ-CP", "nghi-dinh-123-2020-nd-cp"},
		{"Nghi\u0323 đi\u0323nh 01/2025/NQ-HĐND", "nghi-dinh-01-2025-nq-hdnd"},
		{"  --A//B--  ", "a-b"},
	}
	for _, tc := range cases {
		if got := NormalizeDocNumber(tc.in); got != tc.want {
			t.Errorf("NormalizeDocNumber(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}

	docURI, err := BuildDocumentURI("LUAT", 2019, "38-2019-QH14")
	if err != nil || docURI != "vn/luat/2019/38-2019-qh14" {
		t.Fatalf("BuildDocumentURI = (%q, %v)", docURI, err)
	}
	nodeURI, err := BuildNodeURI(docURI, []StructuralSegment{
		{Prefix: SegmentArticle, ID: "10a"},
		{Prefix: SegmentClause, ID: "2"},
	})
	if err != nil || nodeURI != "vn/luat/2019/38-2019-qh14/art-10a/cl-2" {
		t.Fatalf("BuildNodeURI = (%q, %v)", nodeURI, err)
	}
	if !IsValidCanonicalURI(nodeURI) || !IsValidNodeURI(nodeURI) {
		t.Fatalf("expected valid canonical/node URI: %s", nodeURI)
	}
	if IsValidDocumentURI(nodeURI) {
		t.Fatalf("node URI should not pass IsValidDocumentURI: %s", nodeURI)
	}
}

func TestRejectsMalformedURIs(t *testing.T) {
	invalid := []string{
		"",
		"vn/nd",
		"us/nd/2020/123-nd-cp",
		"vn/unknown/2020/123-nd-cp",
		"vn/nd/1899/123-nd-cp",
		"vn/nd/2200/123-nd-cp",
		"vn/ND/2020/123-nd-cp",
		"vn/nd/2020/123-nd-cp/cl-2/art-10",
		"vn/nd/2020/123-nd-cp/part-1/app-1",
		"vn/nd/2020/123-nd-cp/art-1/art-2",
		" vn/nd/2020/123-nd-cp",
		"vn/nd/2020/../123-nd-cp",
		"vn/nd/2020//123-nd-cp",
		`vn/nd/2020\123-nd-cp`,
		"vn/nd/2020/" + strings.Repeat("a", 65),
		"vn/nd/2020/123-nd-cp/art-" + strings.Repeat("a", 250),
	}
	for _, uri := range invalid {
		if IsValidCanonicalURI(uri) {
			t.Errorf("expected IsValidCanonicalURI(%q) == false", uri)
		}
		if err := ValidateCanonicalURI(uri); err == nil {
			t.Errorf("expected ValidateCanonicalURI(%q) error", uri)
		}
	}
}

func TestIsConsolidatedLegalDocRef(t *testing.T) {
	cases := []struct {
		name      string
		docURI    string
		docNumber string
		want      bool
	}{
		{"canonical vbhn doc URI", "vn/vbhn/2025/01-vbhn-vpqh", "", true},
		{"canonical vbhn node URI", "vn/vbhn/2025/01-vbhn-vpqh/art-10/cl-2", "", true},
		{"uppercase vbhn URI prefix", "VN/VBHN/2025/01-vbhn-vpqh", "", true},
		{"trimmed vbhn URI", "  vn/vbhn/2025/01-vbhn-vpqh  ", "", true},
		{"docNumber slash hyphen", "", "01/VBHN-VPQH", true},
		{"docNumber lowercase", "", "12/vbhn-btc", true},
		{"docNumber leading VBHN space", "", "VBHN 05/2025", true},
		{"docNumber trailing VBHN", "", "01/2025/VBHN", true},
		{"docNumber exact VBHN", "", "VBHN", true},
		{"docNumber hyphen surrounded", "", "01-vbhn-2025", true},
		{"docNumber tab separator", "", "01/VBHN\tVPQH", true},
		{"docNumber NBSP separator", "", "01/VBHN\u00a0VPQH", true},
		{"non-vbhn URI with vbhn docNumber", "vn/nd/2020/123-nd-cp", "01/VBHN-BTC", true},
		{"empty both", "", "", false},
		{"whitespace both", "   ", "   ", false},
		{"standard nd", "vn/nd/2020/123-nd-cp", "123/2020/NĐ-CP", false},
		{"standard luat", "vn/luat/2019/38-2019-qh14", "38/2019/QH14", false},
		{"substring VBHNA rejected", "vn/nd/2020/123-nd-cp", "01/VBHNA-VPQH", false},
		{"substring XVBHN rejected", "vn/nd/2020/123-nd-cp", "01/XVBHN-VPQH", false},
		{"underscore boundary rejected", "vn/nd/2020/123-nd-cp", "01/VBHN_VPQH", false},
		{"nd URI with vbhn in slug only", "vn/nd/2020/01-vbhn-vpqh", "", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := IsConsolidatedLegalDocRef(tc.docURI, tc.docNumber); got != tc.want {
				t.Errorf("IsConsolidatedLegalDocRef(%q, %q) = %v, want %v", tc.docURI, tc.docNumber, got, tc.want)
			}
		})
	}
}
