package doslaw

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// StructuralSegmentPrefix identifies a structural hierarchy unit in a Canonical Legal URI.
type StructuralSegmentPrefix string

const (
	SegmentPart     StructuralSegmentPrefix = "part"
	SegmentChapter  StructuralSegmentPrefix = "ch"
	SegmentSection  StructuralSegmentPrefix = "sec"
	SegmentArticle  StructuralSegmentPrefix = "art"
	SegmentClause   StructuralSegmentPrefix = "cl"
	SegmentPoint    StructuralSegmentPrefix = "pt"
	SegmentAppendix StructuralSegmentPrefix = "app"
)

var (
	legalDocTypeSet = map[DocType]struct{}{
		DocTypeHP:   {},
		DocTypeBL:   {},
		DocTypeLuat: {},
		DocTypeNQ:   {},
		DocTypePL:   {},
		DocTypeL:    {},
		DocTypeND:   {},
		DocTypeQD:   {},
		DocTypeTT:   {},
		DocTypeTTLT: {},
		DocTypeCT:   {},
		DocTypeVBHN: {},
		DocTypeCV:   {},
		DocTypeTB:   {},
		DocTypeKhac: {},
	}

	segmentToNodeType = map[StructuralSegmentPrefix]NodeType{
		SegmentPart:     NodeTypeChapter,
		SegmentChapter:  NodeTypeChapter,
		SegmentSection:  NodeTypeSection,
		SegmentArticle:  NodeTypeArticle,
		SegmentClause:   NodeTypeClause,
		SegmentPoint:    NodeTypePoint,
		SegmentAppendix: NodeTypeAppendix,
	}

	segmentDepth = map[StructuralSegmentPrefix]int{
		SegmentPart:     1,
		SegmentChapter:  2,
		SegmentSection:  3,
		SegmentArticle:  4,
		SegmentClause:   5,
		SegmentPoint:    6,
		SegmentAppendix: 1,
	}

	yearPattern          = regexp.MustCompile(`^(19\d{2}|20\d{2}|21\d{2})$`)
	docNumberSlugPattern = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$`)
	nodeSegmentPattern   = regexp.MustCompile(`^(part|ch|sec|art|cl|pt|app)-([a-z0-9]+(?:-[a-z0-9]+)*)$`)
	vbhnURIPrefixPattern = regexp.MustCompile(`(?i)^vn/vbhn/`)
	vbhnDocNumberPattern = regexp.MustCompile(`(?i)(?:^|[/\s\p{Z}-])vbhn(?:[/\s\p{Z}-]|$)`)
)

// StructuralSegment represents a single structural node component in a Canonical URI.
type StructuralSegment struct {
	Prefix StructuralSegmentPrefix `json:"prefix"`
	ID     string                  `json:"id"`
}

// CanonicalURI represents a parsed Canonical Vietnamese Legal URI (ELI / AKN-inspired).
type CanonicalURI struct {
	Raw              string
	Country          string
	DocType          DocType
	Year             int
	NormalizedNumber string
	DocURI           string
	Segments         []StructuralSegment
	NodeType         NodeType
	IsDocumentURI    bool
}

// ParsedCanonicalURI is an alias for CanonicalURI.
type ParsedCanonicalURI = CanonicalURI

// NormalizeDocNumber normalizes a raw Vietnamese legal document number (e.g. "123/2020/NĐ-CP")
// into a canonical lowercase ASCII hyphenated slug ("123-2020-nd-cp").
func NormalizeDocNumber(rawNumber string) string {
	var b strings.Builder
	b.Grow(len(rawNumber))
	lastHyphen := true // prevents leading hyphens

	writeHyphen := func() {
		if !lastHyphen {
			b.WriteByte('-')
			lastHyphen = true
		}
	}

	for _, r := range rawNumber {
		if unicode.Is(unicode.Mn, r) {
			continue
		}
		mapped := foldLatinRune(r)
		if (mapped >= 'a' && mapped <= 'z') || (mapped >= '0' && mapped <= '9') {
			b.WriteByte(byte(mapped))
			lastHyphen = false
		} else {
			writeHyphen()
		}
	}

	return strings.Trim(b.String(), "-")
}

func foldLatinRune(r rune) rune {
	if r >= 'A' && r <= 'Z' {
		return r + ('a' - 'A')
	}
	if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
		return r
	}
	switch r {
	case 'đ', 'Đ':
		return 'd'
	case 'á', 'à', 'ả', 'ã', 'ạ', 'ă', 'ắ', 'ằ', 'ẳ', 'ẵ', 'ặ', 'â', 'ấ', 'ầ', 'ẩ', 'ẫ', 'ậ', 'ä', 'å',
		'Á', 'À', 'Ả', 'Ã', 'Ạ', 'Ă', 'Ắ', 'Ằ', 'Ẳ', 'Ẵ', 'Ặ', 'Â', 'Ấ', 'Ầ', 'Ẩ', 'Ẫ', 'Ậ', 'Ä', 'Å':
		return 'a'
	case 'é', 'è', 'ẻ', 'ẽ', 'ẹ', 'ê', 'ế', 'ề', 'ể', 'ễ', 'ệ', 'ë',
		'É', 'È', 'Ẻ', 'Ẽ', 'Ẹ', 'Ê', 'Ế', 'Ề', 'Ể', 'Ễ', 'Ệ', 'Ë':
		return 'e'
	case 'í', 'ì', 'ỉ', 'ĩ', 'ị', 'î', 'ï',
		'Í', 'Ì', 'Ỉ', 'Ĩ', 'Ị', 'Î', 'Ï':
		return 'i'
	case 'ó', 'ò', 'ỏ', 'õ', 'ọ', 'ô', 'ố', 'ồ', 'ổ', 'ỗ', 'ộ', 'ơ', 'ớ', 'ờ', 'ở', 'ỡ', 'ợ', 'ö', 'ø',
		'Ó', 'Ò', 'Ỏ', 'Õ', 'Ọ', 'Ô', 'Ố', 'Ồ', 'Ổ', 'Ỗ', 'Ộ', 'Ơ', 'Ớ', 'Ờ', 'Ở', 'Ỡ', 'Ợ', 'Ö', 'Ø':
		return 'o'
	case 'ú', 'ù', 'ủ', 'ũ', 'ụ', 'ư', 'ứ', 'ừ', 'ử', 'ữ', 'ự', 'û', 'ü',
		'Ú', 'Ù', 'Ủ', 'Ũ', 'Ụ', 'Ư', 'Ứ', 'Ừ', 'Ử', 'Ữ', 'Ự', 'Û', 'Ü':
		return 'u'
	case 'ý', 'ỳ', 'ỷ', 'ỹ', 'ỵ', 'ÿ',
		'Ý', 'Ỳ', 'Ỷ', 'Ỹ', 'Ỵ', 'Ÿ':
		return 'y'
	case 'ç', 'Ç':
		return 'c'
	case 'ñ', 'Ñ':
		return 'n'
	default:
		return r
	}
}

// ParseCanonicalURI parses and validates a Canonical Vietnamese Legal URI
// matching specs/canonical-uri.md (vn/{doc_type}/{year}/{normalized_number}[/segments...]).
func ParseCanonicalURI(uri string) (*CanonicalURI, error) {
	if len(uri) < 8 || len(uri) > 256 {
		return nil, fmt.Errorf("invalid canonical URI length %d (must be 8..256)", len(uri))
	}
	if uri != strings.TrimSpace(uri) ||
		strings.Contains(uri, "..") ||
		strings.Contains(uri, "//") ||
		strings.Contains(uri, "\\") {
		return nil, errors.New("invalid canonical URI: unsafe whitespace, path traversal, or slashes")
	}

	parts := strings.Split(uri, "/")
	if len(parts) < 4 {
		return nil, errors.New("invalid canonical URI: expected at least 4 path segments")
	}

	country, rawDocType, rawYear, normalizedNumber := parts[0], parts[1], parts[2], parts[3]
	if country != "vn" {
		return nil, fmt.Errorf("invalid canonical URI jurisdiction %q (expected \"vn\")", country)
	}
	docType := DocType(rawDocType)
	if _, ok := legalDocTypeSet[docType]; !ok {
		return nil, fmt.Errorf("invalid canonical URI doc_type %q", rawDocType)
	}
	if !yearPattern.MatchString(rawYear) {
		return nil, fmt.Errorf("invalid canonical URI year %q", rawYear)
	}
	if !docNumberSlugPattern.MatchString(normalizedNumber) {
		return nil, fmt.Errorf("invalid canonical URI normalized_number %q", normalizedNumber)
	}

	var segments []StructuralSegment
	lastDepth := 0
	for _, rawSeg := range parts[4:] {
		matches := nodeSegmentPattern.FindStringSubmatch(rawSeg)
		if matches == nil {
			return nil, fmt.Errorf("invalid canonical URI structural segment %q", rawSeg)
		}
		prefix := StructuralSegmentPrefix(matches[1])
		id := matches[2]
		depth := segmentDepth[prefix]
		if depth <= lastDepth {
			return nil, fmt.Errorf("invalid canonical URI hierarchy order at segment %q", rawSeg)
		}
		lastDepth = depth
		segments = append(segments, StructuralSegment{Prefix: prefix, ID: id})
	}

	year, _ := strconv.Atoi(rawYear)
	docURI := fmt.Sprintf("vn/%s/%s/%s", docType, rawYear, normalizedNumber)
	nodeType := NodeTypeDocument
	if len(segments) > 0 {
		nodeType = segmentToNodeType[segments[len(segments)-1].Prefix]
	}

	return &CanonicalURI{
		Raw:              uri,
		Country:          "vn",
		DocType:          docType,
		Year:             year,
		NormalizedNumber: normalizedNumber,
		DocURI:           docURI,
		Segments:         segments,
		NodeType:         nodeType,
		IsDocumentURI:    len(segments) == 0,
	}, nil
}

// ValidateCanonicalURI returns an error if uri is not a valid Canonical Vietnamese Legal URI.
func ValidateCanonicalURI(uri string) error {
	_, err := ParseCanonicalURI(uri)
	return err
}

// IsValidCanonicalURI reports whether uri is a valid Canonical document or structural node URI.
func IsValidCanonicalURI(uri string) bool {
	return ValidateCanonicalURI(uri) == nil
}

// IsValidDocumentURI reports whether uri is a valid Canonical document URI (without structural segments).
func IsValidDocumentURI(uri string) bool {
	parsed, err := ParseCanonicalURI(uri)
	return err == nil && parsed.IsDocumentURI
}

// IsValidNodeURI reports whether uri is a valid Canonical node URI.
func IsValidNodeURI(uri string) bool {
	return IsValidCanonicalURI(uri)
}

// ExtractDocumentURI extracts the parent document URI (vn/{doc_type}/{year}/{normalized_number})
// from any valid document or structural node URI.
func ExtractDocumentURI(uri string) (string, error) {
	parsed, err := ParseCanonicalURI(uri)
	if err != nil {
		return "", err
	}
	return parsed.DocURI, nil
}

// BuildDocumentURI constructs and validates a Canonical document URI from its components.
func BuildDocumentURI(docType string, year int, normalizedNumber string) (string, error) {
	cleanType := strings.ToLower(strings.TrimSpace(docType))
	cleanYear := strconv.Itoa(year)
	cleanNumber := strings.ToLower(strings.TrimSpace(normalizedNumber))
	candidate := fmt.Sprintf("vn/%s/%s/%s", cleanType, cleanYear, cleanNumber)
	parsed, err := ParseCanonicalURI(candidate)
	if err != nil || !parsed.IsDocumentURI {
		return "", fmt.Errorf("invalid canonical document URI components: %s", candidate)
	}
	return parsed.DocURI, nil
}

// BuildNodeURI constructs and validates a structural node URI under a Canonical document URI.
func BuildNodeURI(docURI string, segments []StructuralSegment) (string, error) {
	parsedDoc, err := ParseCanonicalURI(docURI)
	if err != nil || !parsedDoc.IsDocumentURI {
		return "", fmt.Errorf("invalid canonical document URI: %s", docURI)
	}
	if len(segments) == 0 {
		return parsedDoc.DocURI, nil
	}
	parts := make([]string, 0, len(segments))
	for _, seg := range segments {
		parts = append(parts, fmt.Sprintf("%s-%s", seg.Prefix, strings.ToLower(strings.TrimSpace(seg.ID))))
	}
	candidate := parsedDoc.DocURI + "/" + strings.Join(parts, "/")
	parsed, err := ParseCanonicalURI(candidate)
	if err != nil {
		return "", err
	}
	return parsed.Raw, nil
}

// IsConsolidatedLegalDocRef reports whether docURI or docNumber refers to a
// Vietnamese consolidated legal document (Văn bản hợp nhất / VBHN).
func IsConsolidatedLegalDocRef(docURI, docNumber string) bool {
	trimmedURI := strings.TrimSpace(docURI)
	if trimmedURI != "" {
		if vbhnURIPrefixPattern.MatchString(trimmedURI) {
			return true
		}
		if parsed, err := ParseCanonicalURI(trimmedURI); err == nil && parsed.DocType == DocTypeVBHN {
			return true
		}
	}
	trimmedNumber := strings.TrimSpace(docNumber)
	if trimmedNumber != "" && vbhnDocNumberPattern.MatchString(trimmedNumber) {
		return true
	}
	return false
}
