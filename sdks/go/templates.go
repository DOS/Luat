package doslaw

import (
	"context"
	"errors"
	"fmt"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	minTemplateIDBytes        = 5
	maxTemplateIDBytes        = 200
	minCuratedTemplateIDBytes = 9
	maxCuratedTemplateIDBytes = 128
	maxDocxDownloadPathBytes  = 160
	maxTemplateQueryRunes     = 200
	maxTemplateDomainRunes    = 160
	minTemplatePage           = 1
	maxTemplatePage           = 1000
	minTemplateLimit          = 1
	maxTemplateLimit          = 100
	maxTemplateDownloadBytes  = 2048
	docxAcceptHeader          = "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json"
)

// TemplateSourceType identifies where an official legal template originates.
type TemplateSourceType string

const (
	TemplateSourceProcedureAttachment TemplateSourceType = "procedure_attachment"
	TemplateSourceStatutoryAppendix   TemplateSourceType = "statutory_appendix"
	TemplateSourceCuratedContract     TemplateSourceType = "curated_contract"
)

// TemplateSourceTypes lists all 3 canonical TemplateSourceType values.
var TemplateSourceTypes = []TemplateSourceType{
	TemplateSourceProcedureAttachment,
	TemplateSourceStatutoryAppendix,
	TemplateSourceCuratedContract,
}

// TemplateSourceFilter selects the template source category when searching templates.
type TemplateSourceFilter string

const (
	TemplateSourceFilterAll             TemplateSourceFilter = "all"
	TemplateSourceFilterCuratedContract TemplateSourceFilter = "curated_contract"
	TemplateSourceFilterProcedure       TemplateSourceFilter = "procedure"
	TemplateSourceFilterAppendix        TemplateSourceFilter = "appendix"
)

// TemplateSourceFilters lists all 4 canonical TemplateSourceFilter values.
var TemplateSourceFilters = []TemplateSourceFilter{
	TemplateSourceFilterAll,
	TemplateSourceFilterCuratedContract,
	TemplateSourceFilterProcedure,
	TemplateSourceFilterAppendix,
}

// TemplateLanguage identifies the language edition of a curated contract template.
type TemplateLanguage string

const (
	TemplateLanguageVI   TemplateLanguage = "vi"
	TemplateLanguageVIEN TemplateLanguage = "vi-en"
)

// TemplateLanguages lists all 2 canonical TemplateLanguage values.
var TemplateLanguages = []TemplateLanguage{
	TemplateLanguageVI,
	TemplateLanguageVIEN,
}

// CuratedContractCategory classifies the legal practice category of a curated contract template.
type CuratedContractCategory string

const (
	CuratedContractCategoryLaoDongNhanSu    CuratedContractCategory = "lao-dong-nhan-su"
	CuratedContractCategoryThuongMaiDichVu  CuratedContractCategory = "thuong-mai-dich-vu"
	CuratedContractCategoryBatDongSanThue   CuratedContractCategory = "bat-dong-san-thue"
	CuratedContractCategoryDoanhNghiepDauTu CuratedContractCategory = "doanh-nghiep-dau-tu"
	CuratedContractCategoryDanSu            CuratedContractCategory = "dan-su"
)

// CuratedContractCategories lists all 5 canonical CuratedContractCategory values.
var CuratedContractCategories = []CuratedContractCategory{
	CuratedContractCategoryLaoDongNhanSu,
	CuratedContractCategoryThuongMaiDichVu,
	CuratedContractCategoryBatDongSanThue,
	CuratedContractCategoryDoanhNghiepDauTu,
	CuratedContractCategoryDanSu,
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
	templateIDPattern        = regexp.MustCompile(`^(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}$`)
	curatedTemplateIDPattern = regexp.MustCompile(`^curated:[a-z0-9]+(?:-[a-z0-9]+)*$`)
	docxDownloadPathPattern  = regexp.MustCompile(`^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$`)
	dnsLabelPattern          = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)

	templateSourceFilterSet = map[TemplateSourceFilter]struct{}{
		TemplateSourceFilterAll:             {},
		TemplateSourceFilterCuratedContract: {},
		TemplateSourceFilterProcedure:       {},
		TemplateSourceFilterAppendix:        {},
	}

	templateStatusFilterSet = map[TemplateStatusFilter]struct{}{
		TemplateStatusFilterAll:     {},
		TemplateStatusFilterValid:   {},
		TemplateStatusFilterAmended: {},
		TemplateStatusFilterExpired: {},
	}
)

// IsValidCuratedTemplateID reports whether id is a valid curated contract template ID
// (trimmed, length 9..128, matching ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$).
func IsValidCuratedTemplateID(id string) bool {
	trimmed := strings.TrimSpace(id)
	if len(trimmed) < minCuratedTemplateIDBytes || len(trimmed) > maxCuratedTemplateIDBytes {
		return false
	}
	return curatedTemplateIDPattern.MatchString(trimmed)
}

// IsValidTemplateID reports whether id is a valid official or curated legal template ID:
// proc:<id>, app:<version_id> (trimmed, length 5..200) OR curated:<slug> (trimmed, length 9..128).
func IsValidTemplateID(id string) bool {
	trimmed := strings.TrimSpace(id)
	if IsValidCuratedTemplateID(trimmed) {
		return true
	}
	if len(trimmed) < minTemplateIDBytes || len(trimmed) > maxTemplateIDBytes {
		return false
	}
	return templateIDPattern.MatchString(trimmed)
}

// IsValidDocxDownloadPath reports whether path is a valid curated template .docx download path
// (length <= 160, matching ^/v1/law/templates/curated:[a-z0-9]+(?:-[a-z0-9]+)*/docx$).
func IsValidDocxDownloadPath(path string) bool {
	if len(path) == 0 || len(path) > maxDocxDownloadPathBytes {
		return false
	}
	return docxDownloadPathPattern.MatchString(path)
}

func validateTemplateID(id, method string) (string, error) {
	trimmed := strings.TrimSpace(id)
	if !IsValidTemplateID(trimmed) {
		return "", fmt.Errorf("doslaw: %s requires a valid template id (proc:..., app:..., or curated:...), got %q", method, id)
	}
	return trimmed, nil
}

func validateCuratedTemplateID(id, method string) (string, error) {
	trimmed := strings.TrimSpace(id)
	if !IsValidCuratedTemplateID(trimmed) {
		return "", fmt.Errorf("doslaw: %s requires a valid curated template id (curated:<slug>, %d..%d chars), got %q", method, minCuratedTemplateIDBytes, maxCuratedTemplateIDBytes, id)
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
	All             int `json:"all"`
	CuratedContract int `json:"curated_contract,omitempty"`
	Procedure       int `json:"procedure"`
	Appendix        int `json:"appendix"`
}

// CuratedLegalBasis represents a statutory legal basis reference attached to a curated contract template.
type CuratedLegalBasis struct {
	DocURI           string  `json:"doc_uri"`
	DocNumber        string  `json:"doc_number"`
	Title            string  `json:"title"`
	Articles         *string `json:"articles,omitempty"`
	EffectiveFrom    *string `json:"effective_from,omitempty"`
	VerifiedInCorpus *bool   `json:"verified_in_corpus,omitempty"`
}

// CuratedContractSection represents a structured heading and clause list within a curated contract template.
type CuratedContractSection struct {
	Heading string   `json:"heading"`
	Clauses []string `json:"clauses"`
}

// TemplateDocxDownload holds the raw OOXML .docx binary payload and response metadata
// returned by GET /templates/{id}/docx.
type TemplateDocxDownload struct {
	Data               []byte
	ContentType        string
	ContentDisposition string
	Filename           string
	RequestID          string
}

// TemplateItem represents a single official legal template, administrative form, or curated contract summary.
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
	Language            *TemplateLanguage           `json:"language,omitempty"`
	Category            *string                     `json:"category,omitempty"`
	Summary             *string                     `json:"summary,omitempty"`
	Placeholders        []string                    `json:"placeholders,omitempty"`
	Sections            []CuratedContractSection    `json:"sections,omitempty"`
	CuratedLegalBases   []CuratedLegalBasis         `json:"curated_legal_bases,omitempty"`
	ComplianceNotes     []string                    `json:"compliance_notes,omitempty"`
	DocxDownloadPath    *string                     `json:"docx_download_path,omitempty"`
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

func sanitizeContentDispositionFilename(name string) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || trimmed == "." || trimmed == ".." {
		return ""
	}
	for i := 0; i < len(trimmed); i++ {
		b := trimmed[i]
		if b < 0x20 || b == 0x7f || b == '/' || b == '\\' {
			return ""
		}
	}
	return trimmed
}

func parseContentDispositionFilename(headerValue string) string {
	trimmed := strings.TrimSpace(headerValue)
	if trimmed == "" {
		return ""
	}
	_, params, err := mime.ParseMediaType(trimmed)
	if err == nil {
		return sanitizeContentDispositionFilename(params["filename"])
	}
	return ""
}

// DownloadTemplateDocx calls GET /templates/{id}/docx to download a curated contract template
// as a raw OOXML .docx binary archive. Strictly validates id as curated:<slug>, percent-encodes
// id on the wire (curated%3A...), preserves raw binary bytes without UTF-8 decoding, and parses
// JSON APIError envelopes on non-2xx responses.
func (c *Client) DownloadTemplateDocx(ctx context.Context, id string) (*TemplateDocxDownload, error) {
	cleanID, err := validateCuratedTemplateID(id, "DownloadTemplateDocx")
	if err != nil {
		return nil, err
	}
	path := "/templates/" + encodeTemplatePathID(cleanID) + "/docx"
	headers, rawBody, err := c.doBinaryRequest(ctx, http.MethodGet, path, nil, docxAcceptHeader, true)
	if err != nil {
		return nil, err
	}
	contentDisposition := strings.TrimSpace(headers.Get("Content-Disposition"))
	return &TemplateDocxDownload{
		Data:               rawBody,
		ContentType:        strings.TrimSpace(headers.Get("Content-Type")),
		ContentDisposition: contentDisposition,
		Filename:           parseContentDispositionFilename(contentDisposition),
		RequestID:          strings.TrimSpace(headers.Get("X-Request-Id")),
	}, nil
}
