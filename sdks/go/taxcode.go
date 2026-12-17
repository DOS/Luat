package doslaw

import (
	"fmt"
	"regexp"
	"strings"
)

var (
	// Strict ASCII Vietnamese tax code pattern:
	// - 10-digit enterprise MST (e.g. "0100109106")
	// - 10-3 branch MST (e.g. "0100109106-001")
	// - 12-digit CCCD household/individual HKD (e.g. "001099012345")
	vietnamTaxCodePattern = regexp.MustCompile(`^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$`)

	// Strict ASCII YYYY-MM-DD calendar date pattern.
	isoDatePattern = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}$`)
)

// IsValidTaxCode reports whether code is a syntactically valid strict-ASCII Vietnamese tax code
// matching ^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$ (10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD).
func IsValidTaxCode(code string) bool {
	return vietnamTaxCodePattern.MatchString(code)
}

// ClassifyTaxCodeKind classifies a strict-ASCII Vietnamese tax code into
// "enterprise" (10 digits), "branch" (10-3), or "household" (12-digit CCCD HKD).
// Returns an error if code does not match ^(?:[0-9]{10}(?:-[0-9]{3})?|[0-9]{12})$.
func ClassifyTaxCodeKind(code string) (string, error) {
	if !IsValidTaxCode(code) {
		return "", fmt.Errorf("doslaw: invalid Vietnamese tax code %q (expected 10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)", code)
	}
	if len(code) == 12 {
		return string(BusinessEntityKindHousehold), nil
	}
	if strings.Contains(code, "-") {
		return string(BusinessEntityKindBranch), nil
	}
	return string(BusinessEntityKindEnterprise), nil
}

func normalizeTaxCode(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if !IsValidTaxCode(trimmed) {
		return "", fmt.Errorf("doslaw: invalid Vietnamese tax code %q (expected 10-digit enterprise, 10-3 branch, or 12-digit CCCD HKD)", raw)
	}
	return trimmed, nil
}
