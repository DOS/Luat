package doslaw

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	// AnleSourceURLPrefix is the canonical origin prefix for official Supreme People's Court
	// precedents (Án lệ TANDTC) published at https://anle.toaan.gov.vn/.
	AnleSourceURLPrefix = "https://anle.toaan.gov.vn/"

	maxCaseLawSlugBytes  = 160
	maxCaseLawQueryRunes = 300
	minCaseLawYear       = 2000
	maxCaseLawYear       = 2100
	minCaseLawPage       = 1
	maxCaseLawPage       = 200
	minCaseLawLimit      = 1
	maxCaseLawLimit      = 50
)

// CaseLawStatus classifies the legal effectiveness status of an official Supreme Court precedent.
type CaseLawStatus string

const (
	CaseLawStatusActive     CaseLawStatus = "active"
	CaseLawStatusSuperseded CaseLawStatus = "superseded"
	CaseLawStatusRevoked    CaseLawStatus = "revoked"
)

// CaseLawStatuses lists all 3 canonical CaseLawStatus values.
var CaseLawStatuses = []CaseLawStatus{
	CaseLawStatusActive,
	CaseLawStatusSuperseded,
	CaseLawStatusRevoked,
}

// CaseLawDomain classifies the legal domain of an official Supreme Court precedent (Án lệ).
type CaseLawDomain string

const (
	CaseLawDomainDanSu              CaseLawDomain = "dan-su"
	CaseLawDomainHinhSu             CaseLawDomain = "hinh-su"
	CaseLawDomainHanhChinh          CaseLawDomain = "hanh-chinh"
	CaseLawDomainKinhDoanhThuongMai CaseLawDomain = "kinh-doanh-thuong-mai"
	CaseLawDomainLaoDong            CaseLawDomain = "lao-dong"
	CaseLawDomainHonNhanGiaDinh     CaseLawDomain = "hon-nhan-gia-dinh"
	CaseLawDomainDatDai             CaseLawDomain = "dat-dai"
	CaseLawDomainThueTaiChinh       CaseLawDomain = "thue-tai-chinh"
	CaseLawDomainKhac               CaseLawDomain = "khac"
)

// CaseLawDomains lists all 9 canonical CaseLawDomain values.
var CaseLawDomains = []CaseLawDomain{
	CaseLawDomainDanSu,
	CaseLawDomainHinhSu,
	CaseLawDomainHanhChinh,
	CaseLawDomainKinhDoanhThuongMai,
	CaseLawDomainLaoDong,
	CaseLawDomainHonNhanGiaDinh,
	CaseLawDomainDatDai,
	CaseLawDomainThueTaiChinh,
	CaseLawDomainKhac,
}

var (
	caseLawSlugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

	caseLawStatusSet = map[CaseLawStatus]struct{}{
		CaseLawStatusActive:     {},
		CaseLawStatusSuperseded: {},
		CaseLawStatusRevoked:    {},
	}

	caseLawDomainSet = map[CaseLawDomain]struct{}{
		CaseLawDomainDanSu:              {},
		CaseLawDomainHinhSu:             {},
		CaseLawDomainHanhChinh:          {},
		CaseLawDomainKinhDoanhThuongMai: {},
		CaseLawDomainLaoDong:            {},
		CaseLawDomainHonNhanGiaDinh:     {},
		CaseLawDomainDatDai:             {},
		CaseLawDomainThueTaiChinh:       {},
		CaseLawDomainKhac:               {},
	}
)

// IsValidCaseLawSlug reports whether slug is a valid lowercase ASCII kebab-case precedent slug
// (trimmed, 1..160 characters matching ^[a-z0-9]+(?:-[a-z0-9]+)*$).
func IsValidCaseLawSlug(slug string) bool {
	trimmed := strings.TrimSpace(slug)
	if len(trimmed) < 1 || len(trimmed) > maxCaseLawSlugBytes {
		return false
	}
	return caseLawSlugPattern.MatchString(trimmed)
}

func validateCaseLawSlug(slug, method string) (string, error) {
	trimmed := strings.TrimSpace(slug)
	if !IsValidCaseLawSlug(trimmed) {
		return "", fmt.Errorf("doslaw: %s requires a valid lowercase kebab-case slug (1..%d ASCII chars), got %q", method, maxCaseLawSlugBytes, slug)
	}
	return trimmed, nil
}

// CaseLawLegalBasis represents a statutory provision cited by a Supreme Court precedent.
type CaseLawLegalBasis struct {
	ID             string  `json:"id"`
	CitationText   string  `json:"citation_text"`
	DocURI         *string `json:"doc_uri"`
	NodeURI        *string `json:"node_uri"`
	LinkedDocTitle *string `json:"linked_doc_title,omitempty"`
	Ordinal        int     `json:"ordinal"`
}

// CaseLawPrecedentSummary represents a summary record of an official Supreme Court precedent (Án lệ).
type CaseLawPrecedentSummary struct {
	ID                    string        `json:"id"`
	Slug                  string        `json:"slug"`
	PrecedentNumber       string        `json:"precedent_number"`
	Title                 string        `json:"title"`
	DecisionNumber        *string       `json:"decision_number"`
	PromulgatedDate       *string       `json:"promulgated_date"`
	EffectiveDate         *string       `json:"effective_date"`
	Status                CaseLawStatus `json:"status"`
	DomainSlug            CaseLawDomain `json:"domain_slug"`
	LegalIssue            string        `json:"legal_issue"`
	SituationSummary      string        `json:"situation_summary"`
	LegalSolution         string        `json:"legal_solution"`
	SourceURL             string        `json:"source_url"`
	UpdatedAt             string        `json:"updated_at"`
	LegalBasisCount       int           `json:"legal_basis_count"`
	LinkedLegalBasisCount int           `json:"linked_legal_basis_count"`
}

// CaseLawPrecedentDetail represents the full details of a Supreme Court precedent including
// full text and linked statutory legal bases.
type CaseLawPrecedentDetail struct {
	CaseLawPrecedentSummary
	FullText   string              `json:"full_text"`
	LegalBases []CaseLawLegalBasis `json:"legal_bases"`
}

// CaseLawSearchInput specifies filter and pagination parameters for GET /case-law
// and the search_precedents MCP tool.
type CaseLawSearchInput struct {
	Q      string        `json:"q,omitempty"`
	Domain CaseLawDomain `json:"domain,omitempty"`
	Status CaseLawStatus `json:"status,omitempty"`
	Year   int           `json:"year,omitempty"`
	DocURI string        `json:"doc_uri,omitempty"`
	Page   int           `json:"page,omitempty"`
	Limit  int           `json:"limit,omitempty"`
}

// CaseLawDomainFacet is a facet bucket counting precedents per domain.
type CaseLawDomainFacet struct {
	DomainSlug CaseLawDomain `json:"domain_slug"`
	Count      int           `json:"count"`
}

// CaseLawStatusFacet is a facet bucket counting precedents per status.
type CaseLawStatusFacet struct {
	Status CaseLawStatus `json:"status"`
	Count  int           `json:"count"`
}

// CaseLawYearFacet is a facet bucket counting precedents per promulgation year.
type CaseLawYearFacet struct {
	Year  int `json:"year"`
	Count int `json:"count"`
}

// CaseLawFacets aggregates domain, status, and year counts for a precedent search.
type CaseLawFacets struct {
	Domains  []CaseLawDomainFacet `json:"domains"`
	Statuses []CaseLawStatusFacet `json:"statuses"`
	Years    []CaseLawYearFacet   `json:"years"`
}

// CaseLawSearchOutput is the paginated response returned by GET /case-law
// and the search_precedents MCP tool.
type CaseLawSearchOutput struct {
	Items  []CaseLawPrecedentSummary `json:"items"`
	Total  int                       `json:"total"`
	Page   int                       `json:"page"`
	Limit  int                       `json:"limit"`
	Facets CaseLawFacets             `json:"facets"`
}

// GetCaseLawPrecedentInput specifies the precedent slug for the get_precedent MCP tool.
type GetCaseLawPrecedentInput struct {
	Slug string `json:"slug"`
}

func buildCaseLawSearchPayload(input *CaseLawSearchInput) (*CaseLawSearchInput, error) {
	if input == nil {
		return &CaseLawSearchInput{}, nil
	}

	out := &CaseLawSearchInput{}

	if input.Q != "" {
		cleanQ := strings.TrimSpace(input.Q)
		if cleanQ == "" {
			return nil, errors.New("doslaw: CaseLawSearchInput.Q must not be whitespace-only")
		}
		if utf8.RuneCountInString(cleanQ) > maxCaseLawQueryRunes {
			return nil, fmt.Errorf("doslaw: CaseLawSearchInput.Q exceeds maximum length of %d characters", maxCaseLawQueryRunes)
		}
		out.Q = cleanQ
	}

	if input.Domain != "" {
		cleanDomain := CaseLawDomain(strings.TrimSpace(string(input.Domain)))
		if _, ok := caseLawDomainSet[cleanDomain]; !ok {
			return nil, fmt.Errorf("doslaw: invalid case-law domain %q", input.Domain)
		}
		out.Domain = cleanDomain
	}

	if input.Status != "" {
		cleanStatus := CaseLawStatus(strings.TrimSpace(string(input.Status)))
		if _, ok := caseLawStatusSet[cleanStatus]; !ok {
			return nil, fmt.Errorf("doslaw: invalid case-law status %q", input.Status)
		}
		out.Status = cleanStatus
	}

	if input.Year != 0 {
		if input.Year < minCaseLawYear || input.Year > maxCaseLawYear {
			return nil, fmt.Errorf("doslaw: CaseLawSearchInput.Year must be between %d and %d, got %d", minCaseLawYear, maxCaseLawYear, input.Year)
		}
		out.Year = input.Year
	}

	if input.DocURI != "" {
		cleanDocURI := strings.TrimSpace(input.DocURI)
		if !IsValidDocumentURI(cleanDocURI) {
			return nil, fmt.Errorf("doslaw: CaseLawSearchInput.DocURI must be a valid canonical document URI, got %q", input.DocURI)
		}
		out.DocURI = cleanDocURI
	}

	if input.Page != 0 {
		if input.Page < minCaseLawPage || input.Page > maxCaseLawPage {
			return nil, fmt.Errorf("doslaw: CaseLawSearchInput.Page must be between %d and %d, got %d", minCaseLawPage, maxCaseLawPage, input.Page)
		}
		out.Page = input.Page
	}

	if input.Limit != 0 {
		if input.Limit < minCaseLawLimit || input.Limit > maxCaseLawLimit {
			return nil, fmt.Errorf("doslaw: CaseLawSearchInput.Limit must be between %d and %d, got %d", minCaseLawLimit, maxCaseLawLimit, input.Limit)
		}
		out.Limit = input.Limit
	}

	return out, nil
}

func buildCaseLawSearchQuery(input *CaseLawSearchInput) (url.Values, error) {
	clean, err := buildCaseLawSearchPayload(input)
	if err != nil {
		return nil, err
	}

	q := make(url.Values)
	if clean.Q != "" {
		q.Set("q", clean.Q)
	}
	if clean.Domain != "" {
		q.Set("domain", string(clean.Domain))
	}
	if clean.Status != "" {
		q.Set("status", string(clean.Status))
	}
	if clean.Year != 0 {
		q.Set("year", strconv.Itoa(clean.Year))
	}
	if clean.DocURI != "" {
		q.Set("doc_uri", clean.DocURI)
	}
	if clean.Page != 0 {
		q.Set("page", strconv.Itoa(clean.Page))
	}
	if clean.Limit != 0 {
		q.Set("limit", strconv.Itoa(clean.Limit))
	}
	return q, nil
}

// SearchCaseLawPrecedents calls GET /case-law to search official Vietnam Supreme People's Court
// precedents (Án lệ TANDTC) by keyword, domain, status, year, or cited statutory doc_uri with facets.
func (c *Client) SearchCaseLawPrecedents(ctx context.Context, input *CaseLawSearchInput) (*CaseLawSearchOutput, error) {
	q, err := buildCaseLawSearchQuery(input)
	if err != nil {
		return nil, err
	}
	var out CaseLawSearchOutput
	if err := c.doRequest(ctx, http.MethodGet, "/case-law", q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetCaseLawPrecedent calls GET /case-law/{slug} to fetch full details of an official Supreme
// People's Court precedent including situation summary, legal solution, full text, and linked legal bases.
func (c *Client) GetCaseLawPrecedent(ctx context.Context, slug string) (*CaseLawPrecedentDetail, error) {
	cleanSlug, err := validateCaseLawSlug(slug, "GetCaseLawPrecedent")
	if err != nil {
		return nil, err
	}
	var out CaseLawPrecedentDetail
	if err := c.doRequest(ctx, http.MethodGet, "/case-law/"+url.PathEscape(cleanSlug), nil, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}
