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
	"unicode"
	"unicode/utf8"
)

const (
	minTemplateIDBytes       = 5
	maxTemplateIDBytes       = 200
	maxTemplateQueryRunes    = 200
	maxTemplateDomainRunes   = 160
	minTemplatePage          = 1
	maxTemplatePage          = 1000
	minTemplateLimit         = 1
	maxTemplateLimit         = 100
	maxTemplateDownloadBytes = 2048
)

// TemplateSourceType identifies where an official legal template originates.
type TemplateSourceType string

const (
	TemplateSourceProcedureAttachment TemplateSourceType = "procedure_attachment"
	TemplateSourceStatutoryAppendix   TemplateSourceType = "statutory_appendix"
)

// TemplateSourceTypes lists all 2 canonical TemplateSourceType values.
var TemplateSourceTypes = []TemplateSourceType{
	TemplateSourceProcedureAttachment,
	TemplateSourceStatutoryAppendix,
}

// TemplateSourceFilter selects the template source category when searching templates.
type TemplateSourceFilter string

const (
	TemplateSourceFilterAll       TemplateSourceFilter = "all"
	TemplateSourceFilterProcedure TemplateSourceFilter = "procedure"
	TemplateSourceFilterAppendix  TemplateSourceFilter = "appendix"
)

// TemplateSourceFilters lists all 3 canonical TemplateSourceFilter values.
var TemplateSourceFilters = []TemplateSourceFilter{
	TemplateSourceFilterAll,
	TemplateSourceFilterProcedure,
	TemplateSourceFilterAppendix,
}

// TemplateEffectivenessStatus classifies the point-in-time legal effectiveness status of a template.
type TemplateEffectivenessStatus string

const (
	TemplateStatusValid           TemplateEffectivenessStatus = "valid"
	TemplateStatusAmended         TemplateEffectivenessStatus = "amended"
	TemplateStatusExpired         TemplateEffectivenessStatus = "expired"
	TemplateStatusNotYetEffective TemplateEffectivenessStatus = "not_yet_effective"
	TemplateStatusUnknown         TemplateEffectivenessStatus = "unknown"
)

// TemplateEffectivenessStatuses lists all 5 canonical TemplateEffectivenessStatus values.
var TemplateEffectivenessStatuses = []TemplateEffectivenessStatus{
	TemplateStatusValid,
	TemplateStatusAmended,
	TemplateStatusExpired,
	TemplateStatusNotYetEffective,
	TemplateStatusUnknown,
}

// TemplateStatusFilter filters templates by effectiveness status in search queries.
type TemplateStatusFilter string

const (
	TemplateStatusFilterAll     TemplateStatusFilter = "all"
	TemplateStatusFilterValid   TemplateStatusFilter = "valid"
	TemplateStatusFilterAmended TemplateStatusFilter = "amended"
	TemplateStatusFilterExpired TemplateStatusFilter = "expired"
)

// TemplateStatusFilters lists all 4 canonical TemplateStatusFilter values.
var TemplateStatusFilters = []TemplateStatusFilter{
	TemplateStatusFilterAll,
	TemplateStatusFilterValid,
	TemplateStatusFilterAmended,
	TemplateStatusFilterExpired,
}

// TemplateFileType classifies the file format of a downloadable official template.
type TemplateFileType string

const (
	TemplateFileTypeDOCX TemplateFileType = "docx"
	TemplateFileTypeDOC  TemplateFileType = "doc"
	TemplateFileTypePDF  TemplateFileType = "pdf"
	TemplateFileTypeHTML TemplateFileType = "html"
)

// TemplateFileTypes lists all 4 canonical TemplateFileType values.
var TemplateFileTypes = []TemplateFileType{
	TemplateFileTypeDOCX,
	TemplateFileTypeDOC,
	TemplateFileTypePDF,
	TemplateFileTypeHTML,
}

var (
	templateIDPattern = regexp.MustCompile(`^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$`)
	dnsLabelPattern   = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)

	templateSourceFilterSet = map[TemplateSourceFilter]struct{}{
		TemplateSourceFilterAll:       {},
		TemplateSourceFilterProcedure: {},
		TemplateSourceFilterAppendix:  {},
	}

	templateStatusFilterSet = map[TemplateStatusFilter]struct{}{
		TemplateStatusFilterAll:     {},
		TemplateStatusFilterValid:   {},
		TemplateStatusFilterAmended: {},
		TemplateStatusFilterExpired: {},
	}
)

// IsValidTemplateID reports whether id is a valid official legal template ID
// (trimmed, length 5..200, matching ^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$).
func IsValidTemplateID(id string) bool {
	trimmed := strings.TrimSpace(id)
	if len(trimmed) < minTemplateIDBytes || len(trimmed) > maxTemplateIDBytes {
		return false
	}
	return templateIDPattern.MatchString(trimmed)
}

func validateTemplateID(id, method string) (string, error) {
	trimmed := strings.TrimSpace(id)
	if !IsValidTemplateID(trimmed) {
		return "", fmt.Errorf("doslaw: %s requires a valid template id (proc:... or app:..., %d..%d chars), got %q", method, minTemplateIDBytes, maxTemplateIDBytes, id)
	}
	return trimmed, nil
}

func encodeTemplatePathID(cleanID string) string {
	return strings.ReplaceAll(url.PathEscape(cleanID), ":", "%3A")
}

func isAllowedOfficialGovHost(host string) bool {
	if host == "" || len(host) > 253 || strings.HasSuffix(host, ".") || strings.HasPrefix(host, ".") {
		return false
	}
	labels := strings.Split(host, ".")
	if len(labels) < 2 {
		return false
	}
	for _, label := range labels {
		if !dnsLabelPattern.MatchString(label) {
			return false
		}
	}
	if host == "vbpl.vn" || strings.HasSuffix(host, ".vbpl.vn") {
		return true
	}
	if host == "quochoi.vn" || strings.HasSuffix(host, ".quochoi.vn") {
		return true
	}
	if strings.HasSuffix(host, ".gov.vn") && len(host) > len(".gov.vn") {
		return true
	}
	return false
}

// SanitizeOfficialGovDownloadURL validates and normalizes an official Vietnamese government
// template download URL. It requires HTTPS, max 2048 chars, no ASCII control characters or
// whitespace, no embedded username/password, default port (empty or 443), and a hostname
// matching *.gov.vn, vbpl.vn, or quochoi.vn ONLY. Returns "" if invalid.
func SanitizeOfficialGovDownloadURL(raw string) string {
	for i := 0; i < len(raw); i++ {
		if raw[i] < 0x20 || raw[i] == 0x7f {
			return ""
		}
	}
	trimmed := strings.Trim(raw, " ")
	if trimmed == "" || len(trimmed) > maxTemplateDownloadBytes {
		return ""
	}
	for _, r := range trimmed {
		if unicode.IsSpace(r) {
			return ""
		}
	}

	u, err := url.Parse(trimmed)
	if err != nil || u == nil {
		return ""
	}
	if !strings.EqualFold(u.Scheme, "https") {
		return ""
	}
	if u.User != nil {
		return ""
	}
	// Guard against empty-userinfo authority like https://@dichvucong.gov.vn/
	if schemeIdx := strings.Index(trimmed, "://"); schemeIdx >= 0 {
		rest := trimmed[schemeIdx+3:]
		if sepIdx := strings.IndexAny(rest, "/?#"); sepIdx >= 0 {
			rest = rest[:sepIdx]
		}
		if strings.Contains(rest, "@") {
			return ""
		}
		// Reject trailing empty colon like https://vbpl.vn:/file.pdf
		if strings.HasSuffix(rest, ":") {
			return ""
		}
	}

	port := u.Port()
	if port != "" && port != "443" {
		return ""
	}

	host := strings.ToLower(u.Hostname())
	if !isAllowedOfficialGovHost(host) {
		return ""
	}

	u.Scheme = "https"
	u.Host = host
	out := u.String()
	if len(out) > maxTemplateDownloadBytes {
		return ""
	}
	return out
}

// TemplatePagination describes page-based pagination metadata for template listings.
type TemplatePagination struct {
	Page       int `json:"page"`
	Limit      int `json:"limit"`
	TotalItems int `json:"total_items"`
	TotalPages int `json:"total_pages"`
}

// TemplateFilters echoes the active filters applied to a template listing query.
type TemplateFilters struct {
	Q          *string              `json:"q"`
	Domain     *string              `json:"domain"`
	SourceType TemplateSourceFilter `json:"source_type"`
	Status     TemplateStatusFilter `json:"status"`
}

// TemplateCountsBySource aggregates template counts across source categories.
type TemplateCountsBySource struct {
	All       int `json:"all"`
	Procedure int `json:"procedure"`
	Appendix  int `json:"appendix"`
}

// TemplateItem represents a single official legal template or administrative form summary.
type TemplateItem struct {
	ID                  string                      `json:"id"`
	Title               string                      `json:"title"`
	FormCode            *string                     `json:"form_code"`
	SourceType          TemplateSourceType          `json:"source_type"`
	Domain              *string                     `json:"domain"`
	IssuingBody         *string                     `json:"issuing_body"`
	LegalBasisDocURI    *string                     `json:"legal_basis_doc_uri"`
	LegalBasisDocNumber *string                     `json:"legal_basis_doc_number"`
	EffectivenessStatus TemplateEffectivenessStatus `json:"effectiveness_status"`
	DownloadURL         *string                     `json:"download_url"`
	FileType            *TemplateFileType           `json:"file_type"`
	ReaderNodeURI       *string                     `json:"reader_node_uri"`
	ProcedureCode       *string                     `json:"procedure_code"`
	ProcedureSlug       *string                     `json:"procedure_slug,omitempty"`
	ProcedureName       *string                     `json:"procedure_name,omitempty"`
	UpdatedAt           *string                     `json:"updated_at"`
}

// TemplatesListResponse is the paginated response returned by GET /v1/law/templates
// and the search_templates MCP tool.
type TemplatesListResponse struct {
	Items            []TemplateItem          `json:"items"`
	Pagination       TemplatePagination      `json:"pagination"`
	AsOfDate         string                  `json:"as_of_date"`
	Filters          TemplateFilters         `json:"filters"`
	CountsBySource   *TemplateCountsBySource `json:"counts_by_source,omitempty"`
	AvailableDomains []string                `json:"available_domains"`
}

// TemplateLegalBasis represents a statutory legal document linked to a template.
type TemplateLegalBasis struct {
	DocURI              string                      `json:"doc_uri"`
	DocNumber           *string                     `json:"doc_number"`
	DocTitle            *string                     `json:"doc_title"`
	EffectivenessStatus TemplateEffectivenessStatus `json:"effectiveness_status"`
}

// TemplateDetail extends TemplateItem with full metadata, preview text, legal bases, and source URL.
type TemplateDetail struct {
	TemplateItem
	AsOfDate      string               `json:"as_of_date"`
	FileName      *string              `json:"file_name"`
	ComponentName *string              `json:"component_name"`
	PreviewText   *string              `json:"preview_text"`
	LegalBases    []TemplateLegalBasis `json:"legal_bases"`
	SourceURL     *string              `json:"source_url"`
}

// ListTemplatesInput specifies optional filter and pagination parameters for GET /v1/law/templates
// and the search_templates MCP tool.
type ListTemplatesInput struct {
	Q          string               `json:"q,omitempty"`
	Domain     string               `json:"domain,omitempty"`
	SourceType TemplateSourceFilter `json:"source_type,omitempty"`
	Status     TemplateStatusFilter `json:"status,omitempty"`
	AsOfDate   string               `json:"as_of_date,omitempty"`
	Page       int                  `json:"page,omitempty"`
	Limit      int                  `json:"limit,omitempty"`
}

// GetTemplateOptions specifies optional query parameters for GET /v1/law/templates/{id}.
type GetTemplateOptions struct {
	AsOfDate string `json:"as_of_date,omitempty"`
}

// GetTemplateInput specifies parameters for the get_template MCP tool.
type GetTemplateInput struct {
	ID       string `json:"id"`
	AsOfDate string `json:"as_of_date,omitempty"`
}

func buildListTemplatesPayload(input *ListTemplatesInput) (*ListTemplatesInput, error) {
	if input == nil {
		return &ListTemplatesInput{}, nil
	}

	out := &ListTemplatesInput{}

	if input.Q != "" {
		cleanQ := strings.TrimSpace(input.Q)
		if cleanQ == "" {
			return nil, errors.New("doslaw: ListTemplatesInput.Q must not be whitespace-only")
		}
		if utf8.RuneCountInString(cleanQ) > maxTemplateQueryRunes {
			return nil, fmt.Errorf("doslaw: ListTemplatesInput.Q exceeds maximum length of %d characters", maxTemplateQueryRunes)
		}
		out.Q = cleanQ
	}

	if input.Domain != "" {
		cleanDomain := strings.TrimSpace(input.Domain)
		if cleanDomain == "" {
			return nil, errors.New("doslaw: ListTemplatesInput.Domain must not be whitespace-only")
		}
		if utf8.RuneCountInString(cleanDomain) > maxTemplateDomainRunes {
			return nil, fmt.Errorf("doslaw: ListTemplatesInput.Domain exceeds maximum length of %d characters", maxTemplateDomainRunes)
		}
		out.Domain = cleanDomain
	}

	if input.SourceType != "" {
		cleanSource := TemplateSourceFilter(strings.TrimSpace(string(input.SourceType)))
		if _, ok := templateSourceFilterSet[cleanSource]; !ok {
			return nil, fmt.Errorf("doslaw: invalid template source_type %q", input.SourceType)
		}
		out.SourceType = cleanSource
	}

	if input.Status != "" {
		cleanStatus := TemplateStatusFilter(strings.TrimSpace(string(input.Status)))
		if _, ok := templateStatusFilterSet[cleanStatus]; !ok {
			return nil, fmt.Errorf("doslaw: invalid template status %q", input.Status)
		}
		out.Status = cleanStatus
	}

	if input.AsOfDate != "" {
		cleanDate, err := validateISODate(input.AsOfDate, "ListTemplatesInput.AsOfDate")
		if err != nil {
			return nil, err
		}
		out.AsOfDate = cleanDate
	}

	if input.Page != 0 {
		if input.Page < minTemplatePage || input.Page > maxTemplatePage {
			return nil, fmt.Errorf("doslaw: ListTemplatesInput.Page must be between %d and %d, got %d", minTemplatePage, maxTemplatePage, input.Page)
		}
		out.Page = input.Page
	}

	if input.Limit != 0 {
		if input.Limit < minTemplateLimit || input.Limit > maxTemplateLimit {
			return nil, fmt.Errorf("doslaw: ListTemplatesInput.Limit must be between %d and %d, got %d", minTemplateLimit, maxTemplateLimit, input.Limit)
		}
		out.Limit = input.Limit
	}

	return out, nil
}

func buildListTemplatesQuery(input *ListTemplatesInput) (url.Values, error) {
	clean, err := buildListTemplatesPayload(input)
	if err != nil {
		return nil, err
	}

	q := make(url.Values)
	if clean.Q != "" {
		q.Set("q", clean.Q)
	}
	if clean.Domain != "" {
		q.Set("domain", clean.Domain)
	}
	if clean.SourceType != "" {
		q.Set("source_type", string(clean.SourceType))
	}
	if clean.Status != "" {
		q.Set("status", string(clean.Status))
	}
	if clean.AsOfDate != "" {
		q.Set("as_of_date", clean.AsOfDate)
	}
	if clean.Page != 0 {
		q.Set("page", strconv.Itoa(clean.Page))
	}
	if clean.Limit != 0 {
		q.Set("limit", strconv.Itoa(clean.Limit))
	}
	return q, nil
}

// ListTemplates calls GET /templates to search official Vietnamese legal templates and
// administrative procedure forms by keyword, domain, source_type, effectiveness status, or as_of_date.
func (c *Client) ListTemplates(ctx context.Context, input *ListTemplatesInput) (*TemplatesListResponse, error) {
	q, err := buildListTemplatesQuery(input)
	if err != nil {
		return nil, err
	}
	var out TemplatesListResponse
	if err := c.doRequest(ctx, http.MethodGet, "/templates", q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetTemplateByID calls GET /templates/{id} to fetch full details of an official legal template
// including preview text, linked legal bases, and official government download/source URLs.
func (c *Client) GetTemplateByID(ctx context.Context, id string, opts *GetTemplateOptions) (*TemplateDetail, error) {
	cleanID, err := validateTemplateID(id, "GetTemplateByID")
	if err != nil {
		return nil, err
	}
	q := make(url.Values)
	if opts != nil && opts.AsOfDate != "" {
		cleanDate, dateErr := validateISODate(opts.AsOfDate, "GetTemplateOptions.AsOfDate")
		if dateErr != nil {
			return nil, dateErr
		}
		q.Set("as_of_date", cleanDate)
	}
	var out TemplateDetail
	if err := c.doRequest(ctx, http.MethodGet, "/templates/"+encodeTemplatePathID(cleanID), q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetTemplate is an alias for GetTemplateByID calling GET /templates/{id}.
func (c *Client) GetTemplate(ctx context.Context, id string, opts *GetTemplateOptions) (*TemplateDetail, error) {
	return c.GetTemplateByID(ctx, id, opts)
}
