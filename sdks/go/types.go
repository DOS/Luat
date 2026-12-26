// Package doslaw provides the official zero-dependency Go client SDK,
// Canonical Legal URI parser, Streamable HTTP MCP 2025-03-26 client,
// and HMAC-SHA256 webhook signature verifier for the DOS Legal Core API
// (https://api.dos.ai/v1/law and https://api.dos.ai/mcp/law).
package doslaw

import (
	"fmt"
	"time"
)

const (
	// DefaultBaseURL is the production unified DOS Legal REST v1 gateway URL.
	DefaultBaseURL = "https://api.dos.ai/v1/law"

	// DefaultMCPURL is the production unified Streamable HTTP MCP 2025-03-26 endpoint.
	DefaultMCPURL = "https://api.dos.ai/mcp/law"

	// DefaultMCPEndpoint is an alias for DefaultMCPURL.
	DefaultMCPEndpoint = DefaultMCPURL

	// SDKVersion is the semantic version of this Go SDK matching @dos.ai/law and dos-law.
	SDKVersion = "0.55.0"
)

// DocType represents a canonical Vietnamese legal document type code (15 values).
type DocType string

// LegalDocType is an alias for DocType for cross-SDK naming parity.
type LegalDocType = DocType

const (
	DocTypeHP   DocType = "hp"   // Hiến pháp
	DocTypeBL   DocType = "bl"   // Bộ luật
	DocTypeLuat DocType = "luat" // Luật
	DocTypeNQ   DocType = "nq"   // Nghị quyết
	DocTypePL   DocType = "pl"   // Pháp lệnh
	DocTypeL    DocType = "l"    // Lệnh
	DocTypeND   DocType = "nd"   // Nghị định
	DocTypeQD   DocType = "qd"   // Quyết định
	DocTypeTT   DocType = "tt"   // Thông tư
	DocTypeTTLT DocType = "ttlt" // Thông tư liên tịch
	DocTypeCT   DocType = "ct"   // Chỉ thị
	DocTypeVBHN DocType = "vbhn" // Văn bản hợp nhất
	DocTypeCV   DocType = "cv"   // Công văn
	DocTypeTB   DocType = "tb"   // Thông báo
	DocTypeKhac DocType = "khac" // Khác
)

// LegalDocTypes lists all 15 canonical LegalDocType codes.
var LegalDocTypes = []DocType{
	DocTypeHP,
	DocTypeBL,
	DocTypeLuat,
	DocTypeNQ,
	DocTypePL,
	DocTypeL,
	DocTypeND,
	DocTypeQD,
	DocTypeTT,
	DocTypeTTLT,
	DocTypeCT,
	DocTypeVBHN,
	DocTypeCV,
	DocTypeTB,
	DocTypeKhac,
}

// CatalogDocTypeInput represents any of the 15 canonical DocType codes or 13 snake_case Vietnamese aliases.
type CatalogDocTypeInput string

const (
	CatalogDocTypeHP              CatalogDocTypeInput = "hp"
	CatalogDocTypeBL              CatalogDocTypeInput = "bl"
	CatalogDocTypeLuat            CatalogDocTypeInput = "luat"
	CatalogDocTypeNQ              CatalogDocTypeInput = "nq"
	CatalogDocTypePL              CatalogDocTypeInput = "pl"
	CatalogDocTypeL               CatalogDocTypeInput = "l"
	CatalogDocTypeND              CatalogDocTypeInput = "nd"
	CatalogDocTypeQD              CatalogDocTypeInput = "qd"
	CatalogDocTypeTT              CatalogDocTypeInput = "tt"
	CatalogDocTypeTTLT            CatalogDocTypeInput = "ttlt"
	CatalogDocTypeCT              CatalogDocTypeInput = "ct"
	CatalogDocTypeVBHN            CatalogDocTypeInput = "vbhn"
	CatalogDocTypeCV              CatalogDocTypeInput = "cv"
	CatalogDocTypeTB              CatalogDocTypeInput = "tb"
	CatalogDocTypeKhac            CatalogDocTypeInput = "khac"
	CatalogDocTypeHienPhap        CatalogDocTypeInput = "hien_phap"
	CatalogDocTypeBoLuat          CatalogDocTypeInput = "bo_luat"
	CatalogDocTypeNghiQuyet       CatalogDocTypeInput = "nghi_quyet"
	CatalogDocTypePhapLenh        CatalogDocTypeInput = "phap_lenh"
	CatalogDocTypeLenh            CatalogDocTypeInput = "lenh"
	CatalogDocTypeNghiDinh        CatalogDocTypeInput = "nghi_dinh"
	CatalogDocTypeQuyetDinh       CatalogDocTypeInput = "quyet_dinh"
	CatalogDocTypeThongTu         CatalogDocTypeInput = "thong_tu"
	CatalogDocTypeThongTuLienTich CatalogDocTypeInput = "thong_tu_lien_tich"
	CatalogDocTypeChiThi          CatalogDocTypeInput = "chi_thi"
	CatalogDocTypeVanBanHopNhat   CatalogDocTypeInput = "van_ban_hop_nhat"
	CatalogDocTypeCongVan         CatalogDocTypeInput = "cong_van"
	CatalogDocTypeThongBao        CatalogDocTypeInput = "thong_bao"
)

// CatalogDocTypeInputValues lists all 28 accepted document type filter values.
var CatalogDocTypeInputValues = []CatalogDocTypeInput{
	CatalogDocTypeHP,
	CatalogDocTypeBL,
	CatalogDocTypeLuat,
	CatalogDocTypeNQ,
	CatalogDocTypePL,
	CatalogDocTypeL,
	CatalogDocTypeND,
	CatalogDocTypeQD,
	CatalogDocTypeTT,
	CatalogDocTypeTTLT,
	CatalogDocTypeCT,
	CatalogDocTypeVBHN,
	CatalogDocTypeCV,
	CatalogDocTypeTB,
	CatalogDocTypeKhac,
	CatalogDocTypeHienPhap,
	CatalogDocTypeBoLuat,
	CatalogDocTypeNghiQuyet,
	CatalogDocTypePhapLenh,
	CatalogDocTypeLenh,
	CatalogDocTypeNghiDinh,
	CatalogDocTypeQuyetDinh,
	CatalogDocTypeThongTu,
	CatalogDocTypeThongTuLienTich,
	CatalogDocTypeChiThi,
	CatalogDocTypeVanBanHopNhat,
	CatalogDocTypeCongVan,
	CatalogDocTypeThongBao,
}

// QualityTier represents the data quality medallion tier.
type QualityTier string

const (
	QualityTierBronze QualityTier = "bronze"
	QualityTierSilver QualityTier = "silver"
	QualityTierGold   QualityTier = "gold"
)

// JurisdictionScope represents query-level territorial jurisdiction filtering.
type JurisdictionScope string

const (
	JurisdictionScopeCentral    JurisdictionScope = "central"
	JurisdictionScopeProvincial JurisdictionScope = "provincial"
	JurisdictionScopeAll        JurisdictionScope = "all"
)

// DocumentJurisdictionScope represents document-level territorial jurisdiction scope.
type DocumentJurisdictionScope string

const (
	DocumentJurisdictionScopeCentral    DocumentJurisdictionScope = "central"
	DocumentJurisdictionScopeProvincial DocumentJurisdictionScope = "provincial"
)

// VietnamProvinceCode is a canonical lowercase Vietnamese province or municipality slug.
type VietnamProvinceCode string

// VietnamProvinceCodes lists all 64 canonical Vietnamese province/municipality slugs
// (63 current provinces/municipalities plus historical "ha-tay") in exact schema order.
var VietnamProvinceCodes = []VietnamProvinceCode{
	"ha-noi",
	"ho-chi-minh",
	"hai-phong",
	"da-nang",
	"can-tho",
	"thua-thien-hue",
	"an-giang",
	"ba-ria-vung-tau",
	"bac-giang",
	"bac-kan",
	"bac-lieu",
	"bac-ninh",
	"ben-tre",
	"binh-dinh",
	"binh-duong",
	"binh-phuoc",
	"binh-thuan",
	"ca-mau",
	"cao-bang",
	"dak-lak",
	"dak-nong",
	"dien-bien",
	"dong-nai",
	"dong-thap",
	"gia-lai",
	"ha-giang",
	"ha-nam",
	"ha-tinh",
	"hai-duong",
	"hau-giang",
	"hoa-binh",
	"hung-yen",
	"khanh-hoa",
	"kien-giang",
	"kon-tum",
	"lai-chau",
	"lam-dong",
	"lang-son",
	"lao-cai",
	"long-an",
	"nam-dinh",
	"nghe-an",
	"ninh-binh",
	"ninh-thuan",
	"phu-tho",
	"phu-yen",
	"quang-binh",
	"quang-nam",
	"quang-ngai",
	"quang-ninh",
	"quang-tri",
	"soc-trang",
	"son-la",
	"tay-ninh",
	"thai-binh",
	"thai-nguyen",
	"thanh-hoa",
	"tien-giang",
	"tra-vinh",
	"tuyen-quang",
	"vinh-long",
	"vinh-phuc",
	"yen-bai",
	"ha-tay",
}

// AnswerMode represents the agent safety mode returned in an EvidencePack.
type AnswerMode string

const (
	AnswerModeKnowledge AnswerMode = "knowledge"
	AnswerModeExecution AnswerMode = "execution"
)

// ConfidenceLevel represents grounded evidence confidence.
type ConfidenceLevel string

const (
	ConfidenceHigh                 ConfidenceLevel = "high"
	ConfidenceMedium               ConfidenceLevel = "medium"
	ConfidenceInsufficientEvidence ConfidenceLevel = "insufficient_evidence"
)

// EffectivenessStatus represents point-in-time legal validity status.
type EffectivenessStatus string

const (
	EffectivenessStatusEffective       EffectivenessStatus = "effective"
	EffectivenessStatusAmended         EffectivenessStatus = "amended"
	EffectivenessStatusExpired         EffectivenessStatus = "expired"
	EffectivenessStatusNotYetEffective EffectivenessStatus = "not_yet_effective"
)

// EffectivenessStatuses lists all canonical EffectivenessStatus values.
var EffectivenessStatuses = []EffectivenessStatus{
	EffectivenessStatusEffective,
	EffectivenessStatusAmended,
	EffectivenessStatusExpired,
	EffectivenessStatusNotYetEffective,
}

// SearchInScope controls which target fields are searched in SearchLaws.
type SearchInScope string

const (
	SearchInScopeAll     SearchInScope = "all"
	SearchInScopeNumber  SearchInScope = "number"
	SearchInScopeTitle   SearchInScope = "title"
	SearchInScopeContent SearchInScope = "content"
)

// SearchInScopes lists all canonical SearchInScope values.
var SearchInScopes = []SearchInScope{
	SearchInScopeAll,
	SearchInScopeNumber,
	SearchInScopeTitle,
	SearchInScopeContent,
}

// NodeType identifies the structural unit of a Canonical Legal URI.
type NodeType string

const (
	NodeTypeDocument NodeType = "document"
	NodeTypeChapter  NodeType = "chapter"
	NodeTypeSection  NodeType = "section"
	NodeTypeArticle  NodeType = "article"
	NodeTypeClause   NodeType = "clause"
	NodeTypePoint    NodeType = "point"
	NodeTypeAppendix NodeType = "appendix"
)

// CoreRelationType represents directed temporal legal relationship types used for graph queries.
type CoreRelationType string

const (
	CoreRelationAmends           CoreRelationType = "amends"
	CoreRelationReplaces         CoreRelationType = "replaces"
	CoreRelationRepeals          CoreRelationType = "repeals"
	CoreRelationPartiallyRepeals CoreRelationType = "partially_repeals"
	CoreRelationGuides           CoreRelationType = "guides"
	CoreRelationImplements       CoreRelationType = "implements"
	CoreRelationCites            CoreRelationType = "cites"
	CoreRelationExceptionTo      CoreRelationType = "exception_to"
	CoreRelationSuspends         CoreRelationType = "suspends"
)

// RelationType represents bidirectional temporal legal relationship types returned in evidence.
type RelationType string

const (
	RelationAmends              RelationType = "amends"
	RelationAmendedBy           RelationType = "amended_by"
	RelationReplaces            RelationType = "replaces"
	RelationReplacedBy          RelationType = "replaced_by"
	RelationRepeals             RelationType = "repeals"
	RelationRepealedBy          RelationType = "repealed_by"
	RelationPartiallyRepeals    RelationType = "partially_repeals"
	RelationPartiallyRepealedBy RelationType = "partially_repealed_by"
	RelationGuides              RelationType = "guides"
	RelationGuidedBy            RelationType = "guided_by"
	RelationImplements          RelationType = "implements"
	RelationImplementedBy       RelationType = "implemented_by"
	RelationCites               RelationType = "cites"
	RelationExceptionTo         RelationType = "exception_to"
	RelationSuspends            RelationType = "suspends"
	RelationSuspendedBy         RelationType = "suspended_by"
)

// ImpactLevel classifies the significance of a legal change.
type ImpactLevel string

const (
	ImpactLevelLow      ImpactLevel = "low"
	ImpactLevelMedium   ImpactLevel = "medium"
	ImpactLevelHigh     ImpactLevel = "high"
	ImpactLevelCritical ImpactLevel = "critical"
)

// WikiVerificationStatus indicates Legal Wiki synthesis verification state.
type WikiVerificationStatus string

const (
	WikiStatusAutoGenerated WikiVerificationStatus = "auto_generated"
	WikiStatusStale         WikiVerificationStatus = "stale"
	WikiStatusVerified      WikiVerificationStatus = "verified"
)

// LawErrorCode enumerates all 13 canonical DOS Legal API error codes.
type LawErrorCode string

const (
	ErrCodeInvalidURI              LawErrorCode = "INVALID_URI"
	ErrCodeInvalidDateRange        LawErrorCode = "INVALID_DATE_RANGE"
	ErrCodeNotFound                LawErrorCode = "NOT_FOUND"
	ErrCodeInsufficientEvidence    LawErrorCode = "INSUFFICIENT_EVIDENCE"
	ErrCodeExecutionGateBlocked    LawErrorCode = "EXECUTION_GATE_BLOCKED"
	ErrCodeAIDisabled              LawErrorCode = "AI_DISABLED"
	ErrCodeUnauthorized            LawErrorCode = "UNAUTHORIZED"
	ErrCodeForbiddenReviewerRole   LawErrorCode = "FORBIDDEN_REVIEWER_ROLE"
	ErrCodeSSRFBlocked             LawErrorCode = "SSRF_BLOCKED"
	ErrCodeWebhookReplayExpired    LawErrorCode = "WEBHOOK_REPLAY_EXPIRED"
	ErrCodeWebhookSignatureInvalid LawErrorCode = "WEBHOOK_SIGNATURE_INVALID"
	ErrCodeRateLimited             LawErrorCode = "RATE_LIMITED"
	ErrCodeInternalError           LawErrorCode = "INTERNAL_ERROR"
)

// LawErrorCodes lists all 13 canonical LawErrorCode constants.
var LawErrorCodes = []LawErrorCode{
	ErrCodeInvalidURI,
	ErrCodeInvalidDateRange,
	ErrCodeNotFound,
	ErrCodeInsufficientEvidence,
	ErrCodeExecutionGateBlocked,
	ErrCodeAIDisabled,
	ErrCodeUnauthorized,
	ErrCodeForbiddenReviewerRole,
	ErrCodeSSRFBlocked,
	ErrCodeWebhookReplayExpired,
	ErrCodeWebhookSignatureInvalid,
	ErrCodeRateLimited,
	ErrCodeInternalError,
}

// GatewayErrorType represents commercial gateway error categories.
type GatewayErrorType string

const (
	GatewayErrorInvalidRequest    GatewayErrorType = "invalid_request_error"
	GatewayErrorPermission        GatewayErrorType = "permission_error"
	GatewayErrorInsufficientQuota GatewayErrorType = "insufficient_quota"
	GatewayErrorRateLimit         GatewayErrorType = "rate_limit_error"
	GatewayErrorServer            GatewayErrorType = "server_error"
)

// LegalLocale represents the localization preference for GetLawAsOf.
type LegalLocale string

const (
	LegalLocaleVI LegalLocale = "vi"
	LegalLocaleEN LegalLocale = "en"
)

// BrowseCatalogSort specifies the sort order for BrowseCatalog.
type BrowseCatalogSort string

const (
	BrowseCatalogSortIssuedDesc    BrowseCatalogSort = "issued_desc"
	BrowseCatalogSortEffectiveDesc BrowseCatalogSort = "effective_desc"
	BrowseCatalogSortDocNumberAsc  BrowseCatalogSort = "doc_number_asc"
)

// CitationVerdict represents the outcome of VerifyCitation.
type CitationVerdict string

const (
	CitationVerdictSupported          CitationVerdict = "supported"
	CitationVerdictPartiallySupported CitationVerdict = "partially_supported"
	CitationVerdictContradicted       CitationVerdict = "contradicted"
	CitationVerdictNotFound           CitationVerdict = "not_found"
	CitationVerdictExpired            CitationVerdict = "expired"
)

// EntityType represents the business/legal entity classification for compliance checks.
type EntityType string

const (
	EntityTypeSME        EntityType = "sme"
	EntityTypeHKD        EntityType = "hkd"
	EntityTypeLLC        EntityType = "llc"
	EntityTypeJSC        EntityType = "jsc"
	EntityTypeFDI        EntityType = "fdi"
	EntityTypeIndividual EntityType = "individual"
	EntityTypeOther      EntityType = "other"
)

// TaxMethod represents tax calculation method in EntityProfile.
type TaxMethod string

const (
	TaxMethodDeduction   TaxMethod = "deduction"
	TaxMethodDirect      TaxMethod = "direct"
	TaxMethodPresumptive TaxMethod = "presumptive"
)

// FeedbackCategory classifies practitioner legal feedback submissions.
type FeedbackCategory string

const (
	FeedbackCategoryTextError           FeedbackCategory = "text_error"
	FeedbackCategoryEffectivenessStatus FeedbackCategory = "effectiveness_status"
	FeedbackCategoryMissingDocument     FeedbackCategory = "missing_document"
	FeedbackCategoryLegalQACase         FeedbackCategory = "legal_qa_case"
)

// PractitionerRole identifies the role of a feedback submitter.
type PractitionerRole string

const (
	PractitionerAccountant    PractitionerRole = "accountant"
	PractitionerLawyer        PractitionerRole = "lawyer"
	PractitionerHRSpecialist  PractitionerRole = "hr_specialist"
	PractitionerBusinessOwner PractitionerRole = "business_owner"
	PractitionerResearcher    PractitionerRole = "researcher"
	PractitionerOther         PractitionerRole = "other"
)

// AnnotationKind classifies tenant annotations.
type AnnotationKind string

const (
	AnnotationKindBookmark  AnnotationKind = "bookmark"
	AnnotationKindNote      AnnotationKind = "note"
	AnnotationKindWatchlist AnnotationKind = "watchlist"
)

// ConsolidationType indicates how a point-in-time consolidated text was produced.
type ConsolidationType string

const (
	ConsolidationSynthesized          ConsolidationType = "synthesized"
	ConsolidationOfficialConsolidated ConsolidationType = "official_consolidated"
)

// DiffOp identifies the operation in a clause-level version diff hunk.
type DiffOp string

const (
	DiffOpEqual   DiffOp = "equal"
	DiffOpInsert  DiffOp = "insert"
	DiffOpDelete  DiffOp = "delete"
	DiffOpReplace DiffOp = "replace"
)

// RecentChangeType classifies an entry in the recent legal changes feed.
type RecentChangeType string

const (
	RecentChangePublished         RecentChangeType = "published"
	RecentChangeAmended           RecentChangeType = "amended"
	RecentChangeRepealed          RecentChangeType = "repealed"
	RecentChangeUpcomingEffective RecentChangeType = "upcoming_effective"
)

// WebhookEventType enumerates all 7 Legal Watch and Business Risk webhook event types.
type WebhookEventType string

const (
	WebhookEventDocumentPublished     WebhookEventType = "legal.document.published"
	WebhookEventDocumentAmended       WebhookEventType = "legal.document.amended"
	WebhookEventDocumentRepealed      WebhookEventType = "legal.document.repealed"
	WebhookEventWikiStale             WebhookEventType = "legal.wiki.stale"
	WebhookEventObligationImpacted    WebhookEventType = "legal.obligation.impacted"
	WebhookEventBusinessRiskDetected  WebhookEventType = "business.risk.detected"
	WebhookEventBusinessStatusChanged WebhookEventType = "business.status.changed"
)

// APIError represents an HTTP error returned by the DOS Legal REST API or Gateway.
type APIError struct {
	StatusCode int
	Code       LawErrorCode
	Type       string
	Message    string
	RequestID  string
	RetryAfter time.Duration
	RawBody    []byte
}

// DosLawAPIError is an alias for APIError.
type DosLawAPIError = APIError

func (e *APIError) Error() string {
	if e.Code != "" && e.RequestID != "" {
		return fmt.Sprintf("doslaw: HTTP %d (%s, request_id=%s): %s", e.StatusCode, e.Code, e.RequestID, e.Message)
	}
	if e.Code != "" {
		return fmt.Sprintf("doslaw: HTTP %d (%s): %s", e.StatusCode, e.Code, e.Message)
	}
	return fmt.Sprintf("doslaw: HTTP %d: %s", e.StatusCode, e.Message)
}

type apiErrorEnvelope struct {
	Error *struct {
		Type      string       `json:"type"`
		Code      LawErrorCode `json:"code"`
		Message   string       `json:"message"`
		RequestID string       `json:"request_id"`
	} `json:"error"`
}

// RelatedModification describes an active or historical temporal link on an EvidenceItem.
type RelatedModification struct {
	RelationType  RelationType `json:"relation_type"`
	TargetDoc     string       `json:"target_doc"`
	TargetURI     string       `json:"target_uri,omitempty"`
	EffectiveFrom string       `json:"effective_from"`
}

// ExcerptHighlight marks a matched character span [Start, End) within an EvidenceItem excerpt.
type ExcerptHighlight struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

// EvidenceItem represents a single grounded legal provision citation.
type EvidenceItem struct {
	NodeURI              string                    `json:"node_uri"`
	VersionID            string                    `json:"version_id"`
	DocNumber            string                    `json:"doc_number"`
	QualityTier          QualityTier               `json:"quality_tier"`
	EffectivenessAtDate  EffectivenessStatus       `json:"effectiveness_at_date"`
	ValidRange           []*string                 `json:"valid_range"`
	Excerpt              string                    `json:"excerpt"`
	OfficialURL          string                    `json:"official_url"`
	RelatedModifications []RelatedModification     `json:"related_modifications"`
	Title                string                    `json:"title,omitempty"`
	DocType              string                    `json:"doc_type,omitempty"`
	DocTypeLabel         string                    `json:"doc_type_label,omitempty"`
	Issuer               string                    `json:"issuer,omitempty"`
	IssuedDate           *string                   `json:"issued_date,omitempty"`
	EffectiveDate        *string                   `json:"effective_date,omitempty"`
	Domains              []string                  `json:"domains,omitempty"`
	Breadcrumb           string                    `json:"breadcrumb,omitempty"`
	Highlights           []ExcerptHighlight        `json:"highlights,omitempty"`
	JurisdictionScope    DocumentJurisdictionScope `json:"jurisdiction_scope,omitempty"`
	ProvinceCode         *VietnamProvinceCode      `json:"province_code,omitempty"`
	ProvinceName         *string                   `json:"province_name,omitempty"`
}

// WikiContextItem represents a grounded Legal Wiki summary attached to an EvidencePack.
type WikiContextItem struct {
	PageID             string                 `json:"page_id"`
	Slug               string                 `json:"slug"`
	Title              string                 `json:"title"`
	AsOfDate           string                 `json:"as_of_date"`
	VerificationStatus WikiVerificationStatus `json:"verification_status"`
	SummaryExcerpt     string                 `json:"summary_excerpt"`
	SourceVersionIDs   []string               `json:"source_version_ids"`
}

// EvidencePack is the canonical structured response for grounded legal queries.
type EvidencePack struct {
	QueryAsOfDate string            `json:"query_as_of_date"`
	AnswerMode    AnswerMode        `json:"answer_mode"`
	Confidence    ConfidenceLevel   `json:"confidence"`
	Evidence      []EvidenceItem    `json:"evidence"`
	WikiContext   []WikiContextItem `json:"wiki_context"`
	Warnings      []string          `json:"warnings"`
}

// EntityProfile describes an organization or individual for compliance lookup.
type EntityProfile struct {
	EntityType       EntityType `json:"entity_type"`
	IndustryCode     string     `json:"industry_code,omitempty"`
	AnnualRevenueVND *float64   `json:"annual_revenue_vnd,omitempty"`
	EmployeeCount    *int       `json:"employee_count,omitempty"`
	RegionCode       string     `json:"region_code,omitempty"`
	TaxMethod        TaxMethod  `json:"tax_method,omitempty"`
}

// SearchLawsRequest specifies parameters for POST /search.
type SearchLawsRequest struct {
	Query    string              `json:"query"`
	Domains  []string            `json:"domains,omitempty"`
	AsOfDate string              `json:"as_of_date,omitempty"`
	MinTier  QualityTier         `json:"min_tier,omitempty"`
	Limit    int                 `json:"limit,omitempty"`
	Scope    JurisdictionScope   `json:"scope,omitempty"`
	Province string              `json:"province,omitempty"`
	DocType  CatalogDocTypeInput `json:"doc_type,omitempty"`
	Status   EffectivenessStatus `json:"status,omitempty"`
	Issuer   string              `json:"issuer,omitempty"`
	Year     int                 `json:"year,omitempty"`
	SearchIn SearchInScope       `json:"search_in,omitempty"`
}

// GetArticleRequest specifies parameters for GET /article.
type GetArticleRequest struct {
	NodeURI  string `json:"node_uri"`
	AsOfDate string `json:"as_of_date,omitempty"`
}

// Breadcrumb represents an ancestor node in the legal document hierarchy.
type Breadcrumb struct {
	NodeURI string  `json:"node_uri"`
	Heading *string `json:"heading"`
}

// GetArticleResponse is the response from GET /article.
type GetArticleResponse struct {
	Breadcrumbs  []Breadcrumb `json:"breadcrumbs"`
	EvidencePack EvidencePack `json:"evidence_pack"`
}

// GetLawAsOfRequest specifies parameters for GET /as-of.
type GetLawAsOfRequest struct {
	DocURI   string      `json:"doc_uri"`
	AsOfDate string      `json:"as_of_date"`
	Locale   LegalLocale `json:"locale,omitempty"`
}

// LawAsOfResponse is the response from GET /as-of.
type LawAsOfResponse struct {
	DocURI                   string            `json:"doc_uri"`
	AsOfDate                 string            `json:"as_of_date"`
	ConsolidationType        ConsolidationType `json:"consolidation_type"`
	OfficialSourceDisclaimer string            `json:"official_source_disclaimer"`
	EvidencePack             EvidencePack      `json:"evidence_pack"`
}

// GetLawAsOfResponse is an alias for LawAsOfResponse.
type GetLawAsOfResponse = LawAsOfResponse

// CheckEffectivenessRequest specifies parameters for POST /effectiveness.
type CheckEffectivenessRequest struct {
	DocURIOrNodeURI string `json:"doc_uri_or_node_uri"`
	AsOfDate        string `json:"as_of_date"`
}

// ModifyingEdge describes a temporal graph edge modifying a provision's effectiveness.
type ModifyingEdge struct {
	EdgeID        string           `json:"edge_id"`
	RelationType  CoreRelationType `json:"relation_type"`
	SourceNodeURI string           `json:"source_node_uri"`
	EffectiveFrom string           `json:"effective_from"`
	// Notes holds statutory transitional exception text, present only on exception_to edges that carry one.
	Notes string `json:"notes,omitempty"`
}

// CheckEffectivenessResponse is the response from POST /effectiveness.
type CheckEffectivenessResponse struct {
	URI                 string              `json:"uri"`
	AsOfDate            string              `json:"as_of_date"`
	EffectivenessStatus EffectivenessStatus `json:"effectiveness_status"`
	ValidRange          []*string           `json:"valid_range"`
	ModifyingEdges      []ModifyingEdge     `json:"modifying_edges"`
	Warnings            []string            `json:"warnings"`
}

// CompareVersionsRequest specifies parameters for POST /compare.
type CompareVersionsRequest struct {
	NodeURI string `json:"node_uri"`
	DateA   string `json:"date_a"`
	DateB   string `json:"date_b"`
}

// DiffHunk represents a single segment in a version comparison diff.
type DiffHunk struct {
	Op    DiffOp `json:"op"`
	TextA string `json:"text_a,omitempty"`
	TextB string `json:"text_b,omitempty"`
}

// WordDiffOpType identifies an operation in a word-level version diff.
type WordDiffOpType string

const (
	WordDiffOpEqual  WordDiffOpType = "equal"
	WordDiffOpDelete WordDiffOpType = "delete"
	WordDiffOpInsert WordDiffOpType = "insert"
)

// WordDiffOp represents a single token operation in a word-level version diff.
type WordDiffOp struct {
	Type WordDiffOpType `json:"type"`
	Text string         `json:"text"`
}

// CompareVersionsResponse is the response from POST /compare.
type CompareVersionsResponse struct {
	NodeURI                string       `json:"node_uri"`
	DateA                  string       `json:"date_a"`
	DateB                  string       `json:"date_b"`
	VersionAID             *string      `json:"version_a_id"`
	VersionBID             *string      `json:"version_b_id"`
	Changed                bool         `json:"changed"`
	DiffHunks              []DiffHunk   `json:"diff_hunks"`
	WordDiffOps            []WordDiffOp `json:"word_diff_ops,omitempty"`
	AmendingDocNumber      *string      `json:"amending_doc_number,omitempty"`
	AmendingDocURI         *string      `json:"amending_doc_uri,omitempty"`
	AmendmentEffectiveDate *string      `json:"amendment_effective_date,omitempty"`
	PriorVersionDate       *string      `json:"prior_version_date,omitempty"`
}

// GetRelatedLawsRequest specifies parameters for POST /related.
type GetRelatedLawsRequest struct {
	DocURI        string             `json:"doc_uri"`
	RelationTypes []CoreRelationType `json:"relation_types,omitempty"`
	Depth         int                `json:"depth,omitempty"`
}

// RelatedLawEdge represents a directed temporal relationship edge between legal nodes.
type RelatedLawEdge struct {
	EdgeID        string           `json:"edge_id"`
	SourceNodeURI string           `json:"source_node_uri"`
	TargetNodeURI string           `json:"target_node_uri"`
	RelationType  CoreRelationType `json:"relation_type"`
	ValidRange    []*string        `json:"valid_range"`
	Confidence    float64          `json:"confidence"`
}

// GetRelatedLawsResponse is the response from POST /related.
type GetRelatedLawsResponse struct {
	RootDocURI string           `json:"root_doc_uri"`
	Depth      int              `json:"depth"`
	Edges      []RelatedLawEdge `json:"edges"`
}

// GetRecentChangesRequest specifies parameters for POST /recent-changes.
type GetRecentChangesRequest struct {
	SinceDate   string      `json:"since_date"`
	Domains     []string    `json:"domains,omitempty"`
	ImpactLevel ImpactLevel `json:"impact_level,omitempty"`
}

// RecentChange represents a newly published, amended, repealed, or upcoming change.
type RecentChange struct {
	DocURI        string           `json:"doc_uri"`
	DocNumber     string           `json:"doc_number"`
	Title         string           `json:"title"`
	ChangeType    RecentChangeType `json:"change_type"`
	EffectiveFrom string           `json:"effective_from"`
	ImpactLevel   ImpactLevel      `json:"impact_level"`
	Preliminary   bool             `json:"preliminary"`
	Domains       []string         `json:"domains"`
}

// GetRecentChangesResponse is the response from POST /recent-changes.
type GetRecentChangesResponse struct {
	SinceDate string         `json:"since_date"`
	Changes   []RecentChange `json:"changes"`
}

// CatalogQueryMaxLength is the maximum allowed Unicode character length for the GET /catalog q search parameter.
const CatalogQueryMaxLength = 160

// BrowseCatalogRequest specifies query parameters for GET /catalog.
type BrowseCatalogRequest struct {
	Q        string              `json:"q,omitempty"`
	Domain   string              `json:"domain,omitempty"`
	DocType  CatalogDocTypeInput `json:"doc_type,omitempty"`
	AsOfDate string              `json:"as_of_date,omitempty"`
	Status   EffectivenessStatus `json:"status,omitempty"`
	Issuer   string              `json:"issuer,omitempty"`
	Year     int                 `json:"year,omitempty"`
	Sort     BrowseCatalogSort   `json:"sort,omitempty"`
	Page     int                 `json:"page,omitempty"`
	Limit    int                 `json:"limit,omitempty"`
	Scope    JurisdictionScope   `json:"scope,omitempty"`
	Province string              `json:"province,omitempty"`
}

// BrowseCatalogInput is an alias for BrowseCatalogRequest.
type BrowseCatalogInput = BrowseCatalogRequest

// CatalogFacetBucket represents a single facet count entry in CatalogFacets.
type CatalogFacetBucket struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Count int    `json:"count"`
}

// CatalogPagination represents pagination metadata for BrowseCatalog.
type CatalogPagination struct {
	Page       int `json:"page"`
	Limit      int `json:"limit"`
	TotalItems int `json:"total_items"`
	TotalPages int `json:"total_pages"`
}

// CatalogFacets holds aggregate facet counts returned by GET /catalog.
type CatalogFacets struct {
	TotalDocuments   int                  `json:"total_documents"`
	CountsByDomain   []CatalogFacetBucket `json:"counts_by_domain"`
	CountsByDocType  []CatalogFacetBucket `json:"counts_by_doc_type"`
	CountsByScope    []CatalogFacetBucket `json:"counts_by_scope,omitempty"`
	CountsByProvince []CatalogFacetBucket `json:"counts_by_province,omitempty"`
}

// CatalogItem represents a legal document summary entry in CatalogResponse.
type CatalogItem struct {
	DocURI              string                    `json:"doc_uri"`
	DocNumber           string                    `json:"doc_number"`
	Title               string                    `json:"title"`
	DocType             DocType                   `json:"doc_type"`
	DocTypeLabel        string                    `json:"doc_type_label"`
	Issuer              string                    `json:"issuer"`
	IssuedDate          *string                   `json:"issued_date"`
	EffectiveDate       *string                   `json:"effective_date"`
	Domains             []string                  `json:"domains"`
	EffectivenessStatus EffectivenessStatus       `json:"effectiveness_status"`
	OfficialURL         *string                   `json:"official_url"`
	QualityTier         QualityTier               `json:"quality_tier"`
	JurisdictionScope   DocumentJurisdictionScope `json:"jurisdiction_scope,omitempty"`
	ProvinceCode        *VietnamProvinceCode      `json:"province_code,omitempty"`
	ProvinceName        *string                   `json:"province_name,omitempty"`
}

// BrowseCatalogItem is an alias for CatalogItem.
type BrowseCatalogItem = CatalogItem

// CatalogResponse is the response from GET /catalog.
type CatalogResponse struct {
	Items      []CatalogItem     `json:"items"`
	Pagination CatalogPagination `json:"pagination"`
	Facets     CatalogFacets     `json:"facets"`
	AsOfDate   string            `json:"as_of_date"`
	Degraded   *bool             `json:"degraded,omitempty"`
}

// BrowseCatalogOutput and BrowseCatalogResponse are aliases for CatalogResponse.
type BrowseCatalogOutput = CatalogResponse
type BrowseCatalogResponse = CatalogResponse

// GetWikiTopicRequest specifies parameters for POST /wiki/topics.
type GetWikiTopicRequest struct {
	SlugOrQuery  string `json:"slug_or_query"`
	IncludeStale bool   `json:"include_stale,omitempty"`
}

// GetWikiTopicBySlugOptions specifies optional query parameters for GET /wiki/topics/{slug}.
type GetWikiTopicBySlugOptions struct {
	IncludeStale bool
}

// GetWikiTopicResponse is the response from POST /wiki/topics and GET /wiki/topics/{slug}.
type GetWikiTopicResponse struct {
	PageID             string                 `json:"page_id"`
	Slug               string                 `json:"slug"`
	Category           string                 `json:"category"`
	Title              string                 `json:"title"`
	SummaryMD          string                 `json:"summary_md"`
	AsOfDate           string                 `json:"as_of_date"`
	VerificationStatus WikiVerificationStatus `json:"verification_status"`
	StalenessReason    *string                `json:"staleness_reason"`
	SourceVersionIDs   []string               `json:"source_version_ids"`
}

// VerifyCitationRequest specifies parameters for POST /citations/verify.
type VerifyCitationRequest struct {
	ClaimText      string `json:"claim_text"`
	CitedDocNumber string `json:"cited_doc_number"`
	CitedArticle   string `json:"cited_article,omitempty"`
	AsOfDate       string `json:"as_of_date,omitempty"`
}

// VerifyCitationResponse is the response from POST /citations/verify.
type VerifyCitationResponse struct {
	Verdict         CitationVerdict `json:"verdict"`
	CitationExists  bool            `json:"citation_exists"`
	EffectiveOnDate *bool           `json:"effective_on_date"`
	EvidencePack    EvidencePack    `json:"evidence_pack"`
}

// CheckObligationsRequest specifies parameters for POST /compliance/obligations.
// Supply either an inline EntityProfile or a saved tenant EntityProfileID (UUID).
type CheckObligationsRequest struct {
	EntityProfile   *EntityProfile `json:"entity_profile,omitempty"`
	EntityProfileID string         `json:"entity_profile_id,omitempty"`
	PeriodYM        string         `json:"period_ym"`
}

// ComplianceObligation represents a human-approved deterministic statutory obligation.
type ComplianceObligation struct {
	RuleID           string         `json:"rule_id"`
	RuleCode         string         `json:"rule_code"`
	Domain           string         `json:"domain"`
	Title            string         `json:"title"`
	DueDate          *string        `json:"due_date"`
	Status           string         `json:"status"`
	SourceVersionIDs []string       `json:"source_version_ids"`
	DetailsJSONB     map[string]any `json:"details_jsonb"`
}

// CheckObligationsResponse is the response from POST /compliance/obligations.
type CheckObligationsResponse struct {
	PeriodYM    string                 `json:"period_ym"`
	Obligations []ComplianceObligation `json:"obligations"`
	Warnings    []string               `json:"warnings"`
}

// WatchSubscriptionScope classifies what a Legal Watch subscription monitors.
type WatchSubscriptionScope string

const (
	WatchSubscriptionScopeLegal           WatchSubscriptionScope = "legal"
	WatchSubscriptionScopeBusinessRiskMST WatchSubscriptionScope = "business_risk_mst"
	WatchSubscriptionScopeBoth            WatchSubscriptionScope = "both"
)

// WatchDeliveryMode classifies how Legal Watch notifications are delivered.
type WatchDeliveryMode string

const (
	WatchDeliveryModeInAppOnly WatchDeliveryMode = "in_app_only"
	WatchDeliveryModeWebhook   WatchDeliveryMode = "webhook"
)

// SubscribeChangesRequest specifies parameters for POST /watch/subscriptions.
// Note: tenant_org_id is bound exclusively server-side from the verified gateway
// claim and is intentionally absent from this struct.
type SubscribeChangesRequest struct {
	Domains           []string               `json:"domains,omitempty"`
	DocURIs           []string               `json:"doc_uris,omitempty"`
	EntityProfileID   string                 `json:"entity_profile_id,omitempty"`
	WebhookURL        *string                `json:"webhook_url,omitempty"`
	SubscriptionScope WatchSubscriptionScope `json:"subscription_scope,omitempty"`
	DeliveryMode      WatchDeliveryMode      `json:"delivery_mode,omitempty"`
}

// SubscribeChangesResponse is the response from POST /watch/subscriptions.
type SubscribeChangesResponse struct {
	SubscriptionID    string                 `json:"subscription_id"`
	Domains           []string               `json:"domains"`
	DocURIs           []string               `json:"doc_uris"`
	EntityProfileID   *string                `json:"entity_profile_id"`
	WebhookURLHost    *string                `json:"webhook_url_host"`
	SigningSecretOnce *string                `json:"signing_secret_once"`
	SubscriptionScope WatchSubscriptionScope `json:"subscription_scope,omitempty"`
	DeliveryMode      WatchDeliveryMode      `json:"delivery_mode,omitempty"`
	CreatedAt         string                 `json:"created_at"`
}

// WatchSubscription represents an active Legal Watch subscription summary.
type WatchSubscription struct {
	SubscriptionID    string                 `json:"subscription_id"`
	Domains           []string               `json:"domains"`
	DocURIs           []string               `json:"doc_uris"`
	EntityProfileID   *string                `json:"entity_profile_id"`
	WebhookURLHost    *string                `json:"webhook_url_host"`
	SubscriptionScope WatchSubscriptionScope `json:"subscription_scope,omitempty"`
	DeliveryMode      WatchDeliveryMode      `json:"delivery_mode,omitempty"`
	Active            *bool                  `json:"active,omitempty"`
	CreatedAt         string                 `json:"created_at"`
}

// WatchSubscriptionSummary is an alias for WatchSubscription.
type WatchSubscriptionSummary = WatchSubscription

// ListWatchSubscriptionsResponse is the response from GET /watch/subscriptions.
type ListWatchSubscriptionsResponse struct {
	Subscriptions []WatchSubscription `json:"subscriptions"`
}

// DeleteWatchSubscriptionResponse is the response from DELETE /watch/subscriptions/{id}.
type DeleteWatchSubscriptionResponse struct {
	Deleted bool `json:"deleted"`
}

// SubmitFeedbackRequest specifies parameters for POST /feedback.
type SubmitFeedbackRequest struct {
	Category             FeedbackCategory `json:"category"`
	Summary              string           `json:"summary"`
	NodeURI              string           `json:"node_uri,omitempty"`
	DocNumber            string           `json:"doc_number,omitempty"`
	AsOfDate             string           `json:"as_of_date,omitempty"`
	OfficialReferenceURL string           `json:"official_reference_url,omitempty"`
	PractitionerRole     PractitionerRole `json:"practitioner_role,omitempty"`
}

// FeedbackSubmissionParams is an alias for SubmitFeedbackRequest.
type FeedbackSubmissionParams = SubmitFeedbackRequest

// FeedbackSubmissionReceipt is the response from POST /feedback.
type FeedbackSubmissionReceipt struct {
	TicketID        string           `json:"ticketId"`
	Status          string           `json:"status"`
	SubmittedAt     string           `json:"submittedAt"`
	Category        FeedbackCategory `json:"category"`
	SanitizedTarget string           `json:"sanitizedTarget"`
	PreviewMode     bool             `json:"previewMode"`
}

// CreateAnnotationRequest specifies parameters for POST /annotations.
type CreateAnnotationRequest struct {
	Kind     AnnotationKind `json:"kind"`
	NodeURI  string         `json:"node_uri"`
	Title    string         `json:"title"`
	NoteBody string         `json:"note_body,omitempty"`
}

// TenantAnnotation represents a tenant-isolated bookmark, note, or watchlist entry.
type TenantAnnotation struct {
	ID        string         `json:"id"`
	Kind      AnnotationKind `json:"kind"`
	NodeURI   string         `json:"nodeUri"`
	Title     string         `json:"title"`
	NoteBody  string         `json:"noteBody,omitempty"`
	UpdatedAt string         `json:"updatedAt"`
}

// DeleteAnnotationResponse is the response from DELETE /annotations/{id}.
type DeleteAnnotationResponse struct {
	Deleted bool `json:"deleted"`
}

// WebhookEvent represents a flat discriminated Legal Watch or Business Risk webhook event payload.
type WebhookEvent struct {
	EventType              WebhookEventType    `json:"event_type"`
	DeliveryID             string              `json:"delivery_id"`
	OccurredAt             string              `json:"occurred_at"`
	DocURI                 string              `json:"doc_uri,omitempty"`
	NodeURI                string              `json:"node_uri,omitempty"`
	DocNumber              string              `json:"doc_number,omitempty"`
	Domains                []string            `json:"domains,omitempty"`
	EffectiveFrom          string              `json:"effective_from,omitempty"`
	AffectedEntityProfiles []string            `json:"affected_entity_profiles,omitempty"`
	GoldVerified           *bool               `json:"gold_verified,omitempty"`
	Preliminary            *bool               `json:"preliminary,omitempty"`
	Summary                string              `json:"summary,omitempty"`
	TaxCode                string              `json:"tax_code,omitempty"`
	TaxStatusCode          TaxStatusCode       `json:"tax_status_code,omitempty"`
	PreviousTaxStatusCode  *TaxStatusCode      `json:"previous_tax_status_code,omitempty"`
	Provenance             *RiskEvidenceSignal `json:"provenance,omitempty"`
}

// VatCutoverCategory classifies goods/services for the check_vat_2027 MCP tool.
type VatCutoverCategory string

const (
	VatCategoryStandardGeneral                  VatCutoverCategory = "standard_general"
	VatCategoryCoalEligible8                    VatCutoverCategory = "coal_eligible_8"
	VatCategoryGasolineFuel                     VatCutoverCategory = "gasoline_fuel"
	VatCategoryExcludedTelecomFinanceRealEstate VatCutoverCategory = "excluded_telecom_finance_real_estate"
	VatCategoryExcludedMetalsMining             VatCutoverCategory = "excluded_metals_mining"
	VatCategoryExcludedSctGoods                 VatCutoverCategory = "excluded_sct_goods"
	VatCategoryRate5Percent                     VatCutoverCategory = "rate_5_percent"
	VatCategoryRate0Percent                     VatCutoverCategory = "rate_0_percent"
	VatCategoryVatExempt                        VatCutoverCategory = "vat_exempt"
	VatCategoryUncertainMixedBundle             VatCutoverCategory = "uncertain_mixed_bundle"
)

// VatTransactionType classifies transaction timing for the check_vat_2027 MCP tool.
type VatTransactionType string

const (
	VatTransactionGoodsSale               VatTransactionType = "goods_sale"
	VatTransactionServiceCompletion       VatTransactionType = "service_completion"
	VatTransactionConstructionHandover    VatTransactionType = "construction_handover"
	VatTransactionPeriodicReconciliation  VatTransactionType = "periodic_reconciliation"
	VatTransactionAdvancePayment          VatTransactionType = "advance_payment"
)

// VatTaxMethod identifies credit vs direct-revenue VAT calculation method.
type VatTaxMethod string

const (
	VatTaxMethodCredit        VatTaxMethod = "credit"
	VatTaxMethodDirectRevenue VatTaxMethod = "direct_revenue"
)

// CheckVat2027Input specifies arguments for the `check_vat_2027` MCP tool.
type CheckVat2027Input struct {
	Category        VatCutoverCategory `json:"category"`
	TransactionType VatTransactionType `json:"transaction_type,omitempty"`
	SupplyDate      string             `json:"supply_date"`
	InvoiceDate     string             `json:"invoice_date"`
	TaxMethod       VatTaxMethod       `json:"tax_method,omitempty"`
	NetAmountVND    *float64           `json:"net_amount_vnd,omitempty"`
	Locale          LegalLocale        `json:"locale,omitempty"`
}

// ComplianceScreenerCitation is a statutory citation returned by compliance screener MCP tools.
type ComplianceScreenerCitation struct {
	NodeURI      string `json:"node_uri"`
	DocNumber    string `json:"doc_number"`
	ArticleLabel string `json:"article_label"`
	Summary      string `json:"summary"`
	ReaderPath   string `json:"reader_path"`
}

// VatCutoverCalculation holds optional VND VAT amount calculations returned by check_vat_2027.
type VatCutoverCalculation struct {
	NetAmountVND           float64 `json:"net_amount_vnd"`
	VatRatePercent         float64 `json:"vat_rate_percent"`
	VatAmountVND           float64 `json:"vat_amount_vnd"`
	GrossAmountVND         float64 `json:"gross_amount_vnd"`
	Standard10VatAmountVND float64 `json:"standard_10_vat_amount_vnd"`
	VatSavingsVs10VND      float64 `json:"vat_savings_vs_10_vnd"`
}

// CheckVat2027Result is the structuredContent payload returned by the `check_vat_2027` MCP tool.
type CheckVat2027Result struct {
	Status                         string                       `json:"status"`
	Regime                         string                       `json:"regime"`
	ApplicableRatePercent          *float64                     `json:"applicable_rate_percent"`
	RateBadge                      string                       `json:"rate_badge"`
	DirectMethodNote               string                       `json:"direct_method_note,omitempty"`
	Headline                       string                       `json:"headline"`
	Summary                        string                       `json:"summary"`
	MatchedRuleCodes               []string                     `json:"matched_rule_codes"`
	Reasons                        []string                     `json:"reasons"`
	Warnings                       []string                     `json:"warnings"`
	InvoiceActionSteps             []string                     `json:"invoice_action_steps"`
	Citations                      []ComplianceScreenerCitation `json:"citations"`
	Calculation                    *VatCutoverCalculation       `json:"calculation,omitempty"`
	RequiresAccountantVerification bool                         `json:"requires_accountant_verification"`
	Disclaimer                     string                       `json:"disclaimer"`
}

// PitBhxhWorkerType classifies worker contract type for the check_pit_bhxh_2026 MCP tool.
type PitBhxhWorkerType string

const (
	PitWorkerVnContract3mPlus      PitBhxhWorkerType = "vn_employee_contract_3m_plus"
	PitWorkerVnContract1mTo3m      PitBhxhWorkerType = "vn_employee_contract_1m_to_3m"
	PitWorkerVnPartTime3mPlus      PitBhxhWorkerType = "vn_part_time_3m_plus"
	PitWorkerVnPartTime1mTo3m      PitBhxhWorkerType = "vn_part_time_1m_to_3m"
	PitWorkerForeignContract12m    PitBhxhWorkerType = "foreign_employee_contract_12m_plus"
	PitWorkerShortTermServiceUnder1m PitBhxhWorkerType = "short_term_service_under_1m"
)

// PitTaxResidency classifies PIT tax residency status for the check_pit_bhxh_2026 MCP tool.
type PitTaxResidency string

const (
	PitTaxResidencyResident    PitTaxResidency = "resident"
	PitTaxResidencyNonResident PitTaxResidency = "non_resident"
)

// PitBhxhRegion classifies Vietnam regional minimum wage region (I-IV).
type PitBhxhRegion string

const (
	PitBhxhRegionI   PitBhxhRegion = "I"
	PitBhxhRegionII  PitBhxhRegion = "II"
	PitBhxhRegionIII PitBhxhRegion = "III"
	PitBhxhRegionIV  PitBhxhRegion = "IV"
)

// CheckPitBhxh2026Input specifies arguments for the `check_pit_bhxh_2026` MCP tool.
type CheckPitBhxh2026Input struct {
	AsOfDate                     string            `json:"as_of_date"`
	WorkerType                   PitBhxhWorkerType `json:"worker_type,omitempty"`
	TaxResidency                 PitTaxResidency   `json:"tax_residency,omitempty"`
	Region                       PitBhxhRegion     `json:"region,omitempty"`
	GrossSalaryVND               float64           `json:"gross_salary_vnd"`
	InsuranceSalaryVND           *float64          `json:"insurance_salary_vnd,omitempty"`
	DependentsCount              *int              `json:"dependents_count,omitempty"`
	PaymentsPerMonth             *int              `json:"payments_per_month,omitempty"`
	HasValidPitCommitment        *bool             `json:"has_valid_pit_commitment,omitempty"`
	IndividualWithholdingRequest *bool             `json:"individual_withholding_request,omitempty"`
	Locale                       LegalLocale       `json:"locale,omitempty"`
}

// PitBracketLine represents a single progressive PIT bracket calculation line.
type PitBracketLine struct {
	Bracket           int      `json:"bracket"`
	FromVND           float64  `json:"from_vnd"`
	ToVND             *float64 `json:"to_vnd"`
	RatePercent       float64  `json:"rate_percent"`
	TaxablePortionVND float64  `json:"taxable_portion_vnd"`
	TaxAmountVND      float64  `json:"tax_amount_vnd"`
}

// InsuranceContributionBreakdown holds monthly employee and employer compulsory BHXH/BHYT/BHTN breakdown.
type InsuranceContributionBreakdown struct {
	CompulsoryBHXH             bool    `json:"compulsory_bhxh"`
	CompulsoryBHYT             bool    `json:"compulsory_bhyt"`
	CompulsoryBHTN             bool    `json:"compulsory_bhtn"`
	DeclaredInsuranceSalaryVND float64 `json:"declared_insurance_salary_vnd"`
	ReferenceLevelVND          float64 `json:"reference_level_vnd"`
	RegionalMinimumWageVND     float64 `json:"regional_minimum_wage_vnd"`
	BhxhBhytCapVND             float64 `json:"bhxh_bhyt_cap_vnd"`
	BhtnCapVND                 float64 `json:"bhtn_cap_vnd"`
	BhxhBhytBaseVND            float64 `json:"bhxh_bhyt_base_vnd"`
	BhtnBaseVND                float64 `json:"bhtn_base_vnd"`
	EmployeeBhxhRatePercent    float64 `json:"employee_bhxh_rate_percent"`
	EmployeeBhytRatePercent    float64 `json:"employee_bhyt_rate_percent"`
	EmployeeBhtnRatePercent    float64 `json:"employee_bhtn_rate_percent"`
	EmployeeTotalRatePercent   float64 `json:"employee_total_rate_percent"`
	EmployeeBhxhVND            float64 `json:"employee_bhxh_vnd"`
	EmployeeBhytVND            float64 `json:"employee_bhyt_vnd"`
	EmployeeBhtnVND            float64 `json:"employee_bhtn_vnd"`
	EmployeeTotalVND           float64 `json:"employee_total_vnd"`
	EmployerBhxhRatePercent    float64 `json:"employer_bhxh_rate_percent"`
	EmployerBhytRatePercent    float64 `json:"employer_bhyt_rate_percent"`
	EmployerBhtnRatePercent    float64 `json:"employer_bhtn_rate_percent"`
	EmployerTotalRatePercent   float64 `json:"employer_total_rate_percent"`
	EmployerBhxhVND            float64 `json:"employer_bhxh_vnd"`
	EmployerBhytVND            float64 `json:"employer_bhyt_vnd"`
	EmployerBhtnVND            float64 `json:"employer_bhtn_vnd"`
	EmployerTotalVND           float64 `json:"employer_total_vnd"`
}

// PitCalculationBreakdown holds monthly PIT calculation details returned by check_pit_bhxh_2026.
type PitCalculationBreakdown struct {
	PitRegime                      string           `json:"pit_regime"`
	GrossSalaryVND                 float64          `json:"gross_salary_vnd"`
	EmployeeInsuranceDeductionVND  float64          `json:"employee_insurance_deduction_vnd"`
	PersonalDeductionVND           float64          `json:"personal_deduction_vnd"`
	DependentDeductionPerPersonVND float64          `json:"dependent_deduction_per_person_vnd"`
	DependentsCount                int              `json:"dependents_count"`
	DependentDeductionTotalVND     float64          `json:"dependent_deduction_total_vnd"`
	TotalDeductionsVND             float64          `json:"total_deductions_vnd"`
	TaxableIncomeVND               float64          `json:"taxable_income_vnd"`
	PitAmountVND                   float64          `json:"pit_amount_vnd"`
	EffectivePitRatePercent        float64          `json:"effective_pit_rate_percent"`
	MarginalPitRatePercent         float64          `json:"marginal_pit_rate_percent"`
	Brackets                       []PitBracketLine `json:"brackets"`
}

// PayrollSummary holds end-to-end monthly payroll summary returned by check_pit_bhxh_2026.
type PayrollSummary struct {
	GrossSalaryVND       float64 `json:"gross_salary_vnd"`
	EmployeeInsuranceVND float64 `json:"employee_insurance_vnd"`
	PitVND               float64 `json:"pit_vnd"`
	NetTakeHomeVND       float64 `json:"net_take_home_vnd"`
	EmployerInsuranceVND float64 `json:"employer_insurance_vnd"`
	TotalEmployerCostVND float64 `json:"total_employer_cost_vnd"`
}

// CheckPitBhxh2026Result is the structuredContent payload returned by the `check_pit_bhxh_2026` MCP tool.
type CheckPitBhxh2026Result struct {
	Status                         string                          `json:"status"`
	AsOfDate                       string                          `json:"as_of_date"`
	RegimeBadge                    string                          `json:"regime_badge"`
	Headline                       string                          `json:"headline"`
	Summary                        string                          `json:"summary"`
	MatchedRuleCodes               []string                        `json:"matched_rule_codes"`
	Insurance                      *InsuranceContributionBreakdown `json:"insurance,omitempty"`
	Pit                            *PitCalculationBreakdown        `json:"pit,omitempty"`
	Payroll                        *PayrollSummary                 `json:"payroll,omitempty"`
	Reasons                        []string                        `json:"reasons"`
	Warnings                       []string                        `json:"warnings"`
	ComplianceChecklist            []string                        `json:"compliance_checklist"`
	Citations                      []ComplianceScreenerCitation    `json:"citations"`
	RequiresAccountantVerification bool                            `json:"requires_accountant_verification"`
	Disclaimer                     string                          `json:"disclaimer"`
}
