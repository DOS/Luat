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
	// DvcqgSourceURLPrefix is the canonical origin prefix for official Vietnam National
	// Public Service Portal (DVCQG) administrative procedures (TTHC).
	DvcqgSourceURLPrefix = "https://dichvucong.gov.vn/"

	maxProcedureCodeOrSlugBytes = 200
	maxProcedureQueryRunes      = 200
	maxProcedureAgencyCodeRunes = 64
	maxProcedureCategoryRunes   = 200
	minProcedurePage            = 1
	maxProcedurePage            = 1000
	minProcedurePageSize        = 1
	maxProcedurePageSize        = 50
	maxProcedureSourceURLBytes  = 2048
)

// ProcedureLevel classifies the administrative execution level of a Vietnam DVCQG procedure (TTHC).
type ProcedureLevel string

const (
	ProcedureLevelMinistry ProcedureLevel = "ministry"
	ProcedureLevelProvince ProcedureLevel = "province"
	ProcedureLevelWard     ProcedureLevel = "ward"
)

// ProcedureLevels lists all 3 canonical DVCQG administrative procedure levels in schema order.
var ProcedureLevels = []ProcedureLevel{
	ProcedureLevelMinistry,
	ProcedureLevelProvince,
	ProcedureLevelWard,
}

// ProcedureDriftSeverity classifies the legal-basis drift alert severity on a procedure.
type ProcedureDriftSeverity string

const (
	ProcedureDriftSeverityExpired           ProcedureDriftSeverity = "expired"
	ProcedureDriftSeverityPartiallyRepealed ProcedureDriftSeverity = "partially_repealed"
	ProcedureDriftSeverityAmended           ProcedureDriftSeverity = "amended"
	ProcedureDriftSeverityNotYetEffective   ProcedureDriftSeverity = "not_yet_effective"
)

// ProcedureDriftSeverities lists all 4 canonical legal-basis drift severity levels in schema order.
var ProcedureDriftSeverities = []ProcedureDriftSeverity{
	ProcedureDriftSeverityExpired,
	ProcedureDriftSeverityPartiallyRepealed,
	ProcedureDriftSeverityAmended,
	ProcedureDriftSeverityNotYetEffective,
}

// ProcedureMCPToolNames lists the 2 canonical Administrative Procedures (TTHC) MCP tool names.
var ProcedureMCPToolNames = []string{
	"search_procedures",
	"get_procedure",
}

var (
	procedureCodeOrSlugPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$`)

	procedureLevelSet = map[ProcedureLevel]struct{}{
		ProcedureLevelMinistry: {},
		ProcedureLevelProvince: {},
		ProcedureLevelWard:     {},
	}
)

// IsValidProcedureCodeOrSlug reports whether raw is a valid DVCQG procedure_code or slug
// (trimmed, 1..200 ASCII chars matching ^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$, rejecting "..").
func IsValidProcedureCodeOrSlug(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) < 1 || len(trimmed) > maxProcedureCodeOrSlugBytes {
		return false
	}
	if strings.Contains(trimmed, "..") {
		return false
	}
	return procedureCodeOrSlugPattern.MatchString(trimmed)
}

func validateProcedureCodeOrSlug(raw, method string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if !IsValidProcedureCodeOrSlug(trimmed) {
		return "", fmt.Errorf("doslaw: %s requires a valid procedure_code or slug (1..%d ASCII alphanumeric/dot/underscore/hyphen chars, no '..'), got %q", method, maxProcedureCodeOrSlugBytes, raw)
	}
	return trimmed, nil
}

// IsValidDvcqgSourceURL reports whether raw is a strict canonical DVCQG source URL
// starting with https://dichvucong.gov.vn/ (max 2048 bytes, no ASCII control characters
// or whitespace, no embedded credentials/userinfo, and exact canonical host).
func IsValidDvcqgSourceURL(raw string) bool {
	if raw == "" || len(raw) > maxProcedureSourceURLBytes {
		return false
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] < 0x20 || raw[i] == 0x7f {
			return false
		}
	}
	for _, r := range raw {
		if unicode.IsSpace(r) {
			return false
		}
	}
	if !strings.HasPrefix(raw, DvcqgSourceURLPrefix) {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u == nil {
		return false
	}
	if u.Scheme != "https" || u.User != nil || u.Host != "dichvucong.gov.vn" {
		return false
	}
	return true
}

// ProcedureNamedRef represents a named reference (agency, category, subject type, or result)
// on an official DVCQG administrative procedure.
type ProcedureNamedRef struct {
	ID   *string `json:"id,omitempty"`
	Code *string `json:"code,omitempty"`
	Name string  `json:"name"`
}

// ProcedureFee represents a statutory fee or charge item for a procedure execution method.
type ProcedureFee struct {
	Type         *string  `json:"type,omitempty"`
	Value        *float64 `json:"value,omitempty"`
	CurrencyName *string  `json:"currency_name,omitempty"`
	Description  *string  `json:"description,omitempty"`
}

// ProcedureExecutionMethod represents a submission channel and processing time/fees for a procedure.
type ProcedureExecutionMethod struct {
	SubmissionMethod   string         `json:"submission_method"`
	ProcessingTime     *float64       `json:"processing_time,omitempty"`
	ProcessingTimeUnit *string        `json:"processing_time_unit,omitempty"`
	Description        *string        `json:"description,omitempty"`
	Fees               []ProcedureFee `json:"fees"`
}

// ProcedureExecutionStep represents a single step in executing an administrative procedure.
type ProcedureExecutionStep struct {
	StepOrder   int     `json:"step_order"`
	Name        *string `json:"name,omitempty"`
	Description string  `json:"description"`
}

// ProcedureProfileAttachmentRef links a dossier component to an official downloadable attachment.
type ProcedureProfileAttachmentRef struct {
	ID       string `json:"id"`
	FileName string `json:"file_name"`
}

// ProcedureProfileComponent represents a required or optional document in a procedure dossier.
type ProcedureProfileComponent struct {
	ProfileComponentID *string                         `json:"profile_component_id,omitempty"`
	Code               *string                         `json:"code,omitempty"`
	Name               string                          `json:"name"`
	OriginalQty        *int                            `json:"original_qty,omitempty"`
	CopyQty            *int                            `json:"copy_qty,omitempty"`
	Required           bool                            `json:"required"`
	Attachments        []ProcedureProfileAttachmentRef `json:"attachments"`
}

// ProcedureExecutionCase groups dossier components for a specific execution scenario/case.
type ProcedureExecutionCase struct {
	Name              string                      `json:"name"`
	ProfileComponents []ProcedureProfileComponent `json:"profile_components"`
}

// ProcedureAttachment represents an official DVCQG form or template file attached to a procedure.
type ProcedureAttachment struct {
	ID            string  `json:"id"`
	DvcqgFileID   string  `json:"dvcqg_file_id"`
	FileName      string  `json:"file_name"`
	ComponentName *string `json:"component_name"`
	CaseName      *string `json:"case_name"`
	StorageURI    *string `json:"storage_uri"`
	MimeType      *string `json:"mime_type"`
	ByteSize      *int    `json:"byte_size"`
	Ordinal       int     `json:"ordinal"`
}

// ProcedureLegalBasis represents a statutory legal document cited by an administrative procedure
// together with its point-in-time effectiveness status and legal-basis drift alert.
type ProcedureLegalBasis struct {
	ID                  string                  `json:"id"`
	RawCode             string                  `json:"raw_code"`
	DocNumber           string                  `json:"doc_number"`
	Title               string                  `json:"title"`
	Ordinal             int                     `json:"ordinal"`
	DocURI              *string                 `json:"doc_uri"`
	LinkedDocTitle      *string                 `json:"linked_doc_title,omitempty"`
	EffectivenessStatus *EffectivenessStatus    `json:"effectiveness_status"`
	IsPartiallyRepealed bool                    `json:"is_partially_repealed"`
	DriftAlert          bool                    `json:"drift_alert"`
	DriftSeverity       *ProcedureDriftSeverity `json:"drift_severity,omitempty"`
	DriftMessage        *string                 `json:"drift_message,omitempty"`
}

// ProcedureSummary represents a summary record of an official DVCQG administrative procedure (TTHC).
type ProcedureSummary struct {
	ID                     string   `json:"id"`
	DvcqgID                string   `json:"dvcqg_id"`
	ProcedureCode          string   `json:"procedure_code"`
	Slug                   string   `json:"slug"`
	Name                   string   `json:"name"`
	FormalityType          string   `json:"formality_type"`
	State                  string   `json:"state"`
	DecisionNumber         *string  `json:"decision_number"`
	DecisionDate           *string  `json:"decision_date"`
	PublicationDate        *string  `json:"publication_date"`
	PromulgatingAgencyCode *string  `json:"promulgating_agency_code"`
	PromulgatingAgencyName *string  `json:"promulgating_agency_name"`
	ExecutingAgencies      *string  `json:"executing_agencies"`
	IsMinistry             bool     `json:"is_ministry"`
	IsProvince             bool     `json:"is_province"`
	IsWard                 bool     `json:"is_ward"`
	IsOtherAgency          bool     `json:"is_other_agency"`
	IsFullProcess          bool     `json:"is_full_process"`
	IsNonTerritorial       bool     `json:"is_non_territorial"`
	IsOfflineOnly          bool     `json:"is_offline_only"`
	Categories             []string `json:"categories"`
	SourceURL              string   `json:"source_url"`
	SourceUpdatedAt        *string  `json:"source_updated_at"`
	LegalBasisCount        int      `json:"legal_basis_count"`
	LinkedLegalBasisCount  int      `json:"linked_legal_basis_count"`
	HasDriftAlert          bool     `json:"has_drift_alert"`
}

// ProcedureDetail represents the full details of an official DVCQG administrative procedure (TTHC),
// including execution steps, dossier components, attachments, and point-in-time legal-basis drift alerts.
type ProcedureDetail struct {
	ProcedureSummary
	ExecutingAgenciesDetails  []ProcedureNamedRef        `json:"executing_agencies_details"`
	CategoriesDetails         []ProcedureNamedRef        `json:"categories_details"`
	SubjectTypes              []ProcedureNamedRef        `json:"subject_types"`
	Results                   []ProcedureNamedRef        `json:"results"`
	ExecutionMethods          []ProcedureExecutionMethod `json:"execution_methods"`
	ExecutionSteps            []ProcedureExecutionStep   `json:"execution_steps"`
	ExecutionCases            []ProcedureExecutionCase   `json:"execution_cases"`
	RequirementsAndConditions *string                    `json:"requirements_and_conditions"`
	LegalBases                []ProcedureLegalBasis      `json:"legal_bases"`
	Attachments               []ProcedureAttachment      `json:"attachments"`
	AsOfDate                  string                     `json:"as_of_date"`
	ContentSHA256             string                     `json:"content_sha256"`
}

// ProcedurePagination describes pagination metadata returned by GET /procedures and search_procedures.
type ProcedurePagination struct {
	Page       int `json:"page"`
	PageSize   int `json:"page_size"`
	TotalItems int `json:"total_items"`
	TotalPages int `json:"total_pages"`
}

// ProcedureSearchFilters echoes the applied filters from a procedures search response.
type ProcedureSearchFilters struct {
	Q           *string         `json:"q"`
	Level       *ProcedureLevel `json:"level"`
	AgencyCode  *string         `json:"agency_code"`
	Category    *string         `json:"category"`
	FullProcess *bool           `json:"full_process"`
}

// ProcedureSearchResponse is the paginated response returned by GET /procedures
// and the search_procedures MCP tool.
type ProcedureSearchResponse struct {
	Items      []ProcedureSummary     `json:"items"`
	Pagination ProcedurePagination    `json:"pagination"`
	Filters    ProcedureSearchFilters `json:"filters"`
}

// ProcedureSearchParams specifies filter and pagination parameters for GET /procedures
// and the search_procedures MCP tool.
type ProcedureSearchParams struct {
	Q           string         `json:"q,omitempty"`
	Level       ProcedureLevel `json:"level,omitempty"`
	AgencyCode  string         `json:"agency_code,omitempty"`
	Category    string         `json:"category,omitempty"`
	FullProcess *bool          `json:"full_process,omitempty"`
	Page        int            `json:"page,omitempty"`
	PageSize    int            `json:"page_size,omitempty"`
}

// GetProcedureOptions specifies optional query parameters for GET /procedures/{codeOrSlug}.
type GetProcedureOptions struct {
	AsOfDate string `json:"as_of_date,omitempty"`
}

// GetProcedureMCPInput specifies parameters for the get_procedure MCP tool.
type GetProcedureMCPInput struct {
	CodeOrSlug string `json:"code_or_slug"`
	AsOfDate   string `json:"as_of_date,omitempty"`
}

func validateProcedureLevel(raw ProcedureLevel, fieldName string) (ProcedureLevel, error) {
	clean := ProcedureLevel(strings.TrimSpace(string(raw)))
	if _, ok := procedureLevelSet[clean]; !ok {
		return "", fmt.Errorf("doslaw: invalid %s %q (must be ministry, province, or ward)", fieldName, raw)
	}
	return clean, nil
}

func buildProcedureSearchPayload(params *ProcedureSearchParams) (*ProcedureSearchParams, error) {
	if params == nil {
		return &ProcedureSearchParams{}, nil
	}

	out := &ProcedureSearchParams{}

	if params.Q != "" {
		cleanQ := strings.TrimSpace(params.Q)
		if cleanQ == "" {
			return nil, errors.New("doslaw: ProcedureSearchParams.Q must not be whitespace-only")
		}
		if utf8.RuneCountInString(cleanQ) > maxProcedureQueryRunes {
			return nil, fmt.Errorf("doslaw: ProcedureSearchParams.Q exceeds maximum length of %d characters", maxProcedureQueryRunes)
		}
		out.Q = cleanQ
	}

	if params.Level != "" {
		cleanLevel, err := validateProcedureLevel(params.Level, "ProcedureSearchParams.Level")
		if err != nil {
			return nil, err
		}
		out.Level = cleanLevel
	}

	if params.AgencyCode != "" {
		cleanAgency := strings.TrimSpace(params.AgencyCode)
		if cleanAgency == "" {
			return nil, errors.New("doslaw: ProcedureSearchParams.AgencyCode must not be whitespace-only")
		}
		if utf8.RuneCountInString(cleanAgency) > maxProcedureAgencyCodeRunes {
			return nil, fmt.Errorf("doslaw: ProcedureSearchParams.AgencyCode exceeds maximum length of %d characters", maxProcedureAgencyCodeRunes)
		}
		out.AgencyCode = cleanAgency
	}

	if params.Category != "" {
		cleanCategory := strings.TrimSpace(params.Category)
		if cleanCategory == "" {
			return nil, errors.New("doslaw: ProcedureSearchParams.Category must not be whitespace-only")
		}
		if utf8.RuneCountInString(cleanCategory) > maxProcedureCategoryRunes {
			return nil, fmt.Errorf("doslaw: ProcedureSearchParams.Category exceeds maximum length of %d characters", maxProcedureCategoryRunes)
		}
		out.Category = cleanCategory
	}

	if params.FullProcess != nil {
		v := *params.FullProcess
		out.FullProcess = &v
	}

	if params.Page != 0 {
		if params.Page < minProcedurePage || params.Page > maxProcedurePage {
			return nil, fmt.Errorf("doslaw: ProcedureSearchParams.Page must be between %d and %d, got %d", minProcedurePage, maxProcedurePage, params.Page)
		}
		out.Page = params.Page
	}

	if params.PageSize != 0 {
		if params.PageSize < minProcedurePageSize || params.PageSize > maxProcedurePageSize {
			return nil, fmt.Errorf("doslaw: ProcedureSearchParams.PageSize must be between %d and %d, got %d", minProcedurePageSize, maxProcedurePageSize, params.PageSize)
		}
		out.PageSize = params.PageSize
	}

	return out, nil
}

func buildProcedureSearchQuery(params *ProcedureSearchParams) (url.Values, error) {
	clean, err := buildProcedureSearchPayload(params)
	if err != nil {
		return nil, err
	}

	q := make(url.Values)
	if clean.Q != "" {
		q.Set("q", clean.Q)
	}
	if clean.Level != "" {
		q.Set("level", string(clean.Level))
	}
	if clean.AgencyCode != "" {
		q.Set("agency_code", clean.AgencyCode)
	}
	if clean.Category != "" {
		q.Set("category", clean.Category)
	}
	if clean.FullProcess != nil {
		q.Set("full_process", strconv.FormatBool(*clean.FullProcess))
	}
	if clean.Page != 0 {
		q.Set("page", strconv.Itoa(clean.Page))
	}
	if clean.PageSize != 0 {
		q.Set("page_size", strconv.Itoa(clean.PageSize))
	}
	return q, nil
}

func buildGetProcedureMCPPayload(input *GetProcedureMCPInput) (*GetProcedureMCPInput, error) {
	if input == nil {
		return nil, errors.New("doslaw: MCP GetProcedure requires a non-nil input")
	}

	cleanCode, err := validateProcedureCodeOrSlug(input.CodeOrSlug, "MCP GetProcedure")
	if err != nil {
		return nil, err
	}

	out := &GetProcedureMCPInput{
		CodeOrSlug: cleanCode,
	}

	if input.AsOfDate != "" {
		cleanDate, dErr := validateISODate(input.AsOfDate, "GetProcedureMCPInput.AsOfDate")
		if dErr != nil {
			return nil, dErr
		}
		out.AsOfDate = cleanDate
	}

	return out, nil
}

// SearchProcedures calls GET /procedures to search official Vietnam National Public Service Portal
// (DVCQG) administrative procedures (TTHC) with optional level, agency, category, and full-process filters.
func (c *Client) SearchProcedures(ctx context.Context, params *ProcedureSearchParams) (*ProcedureSearchResponse, error) {
	q, err := buildProcedureSearchQuery(params)
	if err != nil {
		return nil, err
	}
	var out ProcedureSearchResponse
	if err := c.doRequest(ctx, http.MethodGet, "/procedures", q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetProcedure calls GET /procedures/{codeOrSlug} to fetch full details of an official DVCQG
// administrative procedure (TTHC) including execution steps, dossier components, attachments,
// and point-in-time legal-basis drift alerts.
func (c *Client) GetProcedure(ctx context.Context, codeOrSlug string, opts *GetProcedureOptions) (*ProcedureDetail, error) {
	cleanCode, err := validateProcedureCodeOrSlug(codeOrSlug, "GetProcedure")
	if err != nil {
		return nil, err
	}
	q := make(url.Values)
	if opts != nil && opts.AsOfDate != "" {
		cleanDate, dErr := validateISODate(opts.AsOfDate, "GetProcedureOptions.AsOfDate")
		if dErr != nil {
			return nil, dErr
		}
		q.Set("as_of_date", cleanDate)
	}
	var out ProcedureDetail
	if err := c.doRequest(ctx, http.MethodGet, "/procedures/"+cleanCode, q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}
