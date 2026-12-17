package doslaw

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// BusinessEntityKind classifies a Vietnamese taxpayer registration entity.
type BusinessEntityKind string

const (
	BusinessEntityKindEnterprise BusinessEntityKind = "enterprise"
	BusinessEntityKindBranch     BusinessEntityKind = "branch"
	BusinessEntityKindHousehold  BusinessEntityKind = "household"
	BusinessEntityKindNotFound   BusinessEntityKind = "not_found"
)

// TaxStatusCode represents an official Vietnamese tax registration status code.
type TaxStatusCode string

const (
	TaxStatusActive             TaxStatusCode = "00"
	TaxStatusCeasedClosed       TaxStatusCode = "01"
	TaxStatusCeasedNotClosed    TaxStatusCode = "03"
	TaxStatusOperatingUnreg     TaxStatusCode = "04"
	TaxStatusTemporarilyPaused  TaxStatusCode = "05"
	TaxStatusAbandonedAddress   TaxStatusCode = "06"
	TaxStatusUnknown            TaxStatusCode = "unknown"
)

// TaxpayerLookupProvider identifies the upstream source used to resolve a taxpayer profile.
type TaxpayerLookupProvider string

const (
	TaxpayerLookupProviderCassoIDKit     TaxpayerLookupProvider = "casso_idkit"
	TaxpayerLookupProviderVietQRFallback TaxpayerLookupProvider = "vietqr_fallback"
	TaxpayerLookupProviderCacheOnly      TaxpayerLookupProvider = "cache_only"
)

// BusinessRiskNoticeType enumerates public risk bulletin categories.
type BusinessRiskNoticeType string

const (
	BusinessRiskNoticeTaxHighRiskInvoice         BusinessRiskNoticeType = "tax_high_risk_invoice"
	BusinessRiskNoticeTaxAbandonedAddress        BusinessRiskNoticeType = "tax_abandoned_address"
	BusinessRiskNoticeTaxStatus03Ceased          BusinessRiskNoticeType = "tax_status_03_ceased"
	BusinessRiskNoticeTaxInvoiceSuspension       BusinessRiskNoticeType = "tax_invoice_suspension"
	BusinessRiskNoticeTaxInvoiceSuspensionLifted BusinessRiskNoticeType = "tax_invoice_suspension_lifted"
	BusinessRiskNoticeTaxDebtPublic              BusinessRiskNoticeType = "tax_debt_public"
	BusinessRiskNoticeTaxExitBan                 BusinessRiskNoticeType = "tax_exit_ban"
	BusinessRiskNoticeBHXHDelinquent             BusinessRiskNoticeType = "bhxh_delinquent"
	BusinessRiskNoticeProcurementBan             BusinessRiskNoticeType = "procurement_ban"
	BusinessRiskNoticeFoodSafetyViolation        BusinessRiskNoticeType = "food_safety_violation"
	BusinessRiskNoticeSecuritiesSanction         BusinessRiskNoticeType = "securities_sanction"
	BusinessRiskNoticeEcommerceViolation         BusinessRiskNoticeType = "ecommerce_violation"
)

// BusinessRiskMatchConfidence indicates how a risk notice was matched to a taxpayer.
type BusinessRiskMatchConfidence string

const (
	BusinessRiskMatchExactMST              BusinessRiskMatchConfidence = "exact_mst"
	BusinessRiskMatchExactOrgCode          BusinessRiskMatchConfidence = "exact_org_code"
	BusinessRiskMatchNormalizedNameAddress BusinessRiskMatchConfidence = "normalized_name_address"
)

// LawCommercialTier identifies the commercial gateway tier of the authenticated API key.
type LawCommercialTier string

const (
	LawCommercialTierFree              LawCommercialTier = "free"
	LawCommercialTierUsageBasedCloud   LawCommercialTier = "usage_based_cloud"
	LawCommercialTierEnterprise        LawCommercialTier = "enterprise"
	LawCommercialTierPrivateDeployment LawCommercialTier = "private_deployment"
)

// WatchlistPlan identifies the orthogonal MST Watchlist plan cap tier.
type WatchlistPlan string

const (
	WatchlistPlanFree       WatchlistPlan = "free"
	WatchlistPlanStarter    WatchlistPlan = "starter"
	WatchlistPlanBusiness   WatchlistPlan = "business"
	WatchlistPlanEnterprise WatchlistPlan = "enterprise"
)

// WatchSweepCadence indicates how frequently an MST watchlist is swept.
type WatchSweepCadence string

const (
	WatchSweepCadenceWeekly WatchSweepCadence = "weekly"
	WatchSweepCadenceDaily  WatchSweepCadence = "daily"
)

// BusinessRiskOverallStatus summarizes the deterministic risk verdict for a taxpayer lookup.
type BusinessRiskOverallStatus string

const (
	BusinessRiskStatusNoAdverseRecord         BusinessRiskOverallStatus = "no_adverse_record"
	BusinessRiskStatusTaxStatusAbnormal       BusinessRiskOverallStatus = "tax_status_abnormal"
	BusinessRiskStatusStatusUnverified        BusinessRiskOverallStatus = "status_unverified"
	BusinessRiskStatusAdverseBulletinRecorded BusinessRiskOverallStatus = "adverse_bulletin_recorded"
	BusinessRiskStatusNotFound                BusinessRiskOverallStatus = "not_found"
)

// InvoiceType classifies the Vietnamese e-invoice type for vendor risk checks.
type InvoiceType string

const (
	InvoiceTypeVATEInvoice     InvoiceType = "vat_einvoice"
	InvoiceTypeSalesEInvoice   InvoiceType = "sales_einvoice"
	InvoiceTypePOSCashRegister InvoiceType = "pos_cash_register"
)

// InvoiceTemporalVerdict classifies the point-in-time legal risk verdict for an e-invoice.
type InvoiceTemporalVerdict string

const (
	InvoiceVerdictNoNoticeRecordedVerifyDirectly    InvoiceTemporalVerdict = "no_notice_recorded_verify_directly"
	InvoiceVerdictIssuedBeforeNotice                InvoiceTemporalVerdict = "issued_before_notice"
	InvoiceVerdictIssuedDuringAdverseNoticeWindow   InvoiceTemporalVerdict = "issued_during_adverse_notice_window"
	InvoiceVerdictSellerStatusAbnormalDateUnknown   InvoiceTemporalVerdict = "seller_status_abnormal_date_unknown"
	InvoiceVerdictSellerStatusUnverified            InvoiceTemporalVerdict = "seller_status_unverified"
	InvoiceVerdictSellerNotFound                    InvoiceTemporalVerdict = "seller_not_found"
	InvoiceVerdictVerificationRequiredUnapproved    InvoiceTemporalVerdict = "verification_required_unapproved_rule"
)

// CashlessProofRequirement indicates whether non-cash payment proof is required.
type CashlessProofRequirement string

const (
	CashlessProofMandatory                CashlessProofRequirement = "mandatory"
	CashlessProofConditionalOnSameDayTotal CashlessProofRequirement = "conditional_on_same_day_total"
	CashlessProofRecommended              CashlessProofRequirement = "recommended"
	CashlessProofUnknownAmount            CashlessProofRequirement = "unknown_amount"
)

// ChecklistRequiredLevel classifies the requirement level of an explanatory dossier item.
type ChecklistRequiredLevel string

const (
	ChecklistRequiredMandatory   ChecklistRequiredLevel = "mandatory"
	ChecklistRequiredConditional ChecklistRequiredLevel = "conditional"
	ChecklistRequiredRecommended ChecklistRequiredLevel = "recommended"
)

// BusinessRiskCorrectionStatus indicates the lifecycle state of a right-of-correction request.
type BusinessRiskCorrectionStatus string

const (
	BusinessRiskCorrectionOpen     BusinessRiskCorrectionStatus = "open"
	BusinessRiskCorrectionInReview BusinessRiskCorrectionStatus = "in_review"
	BusinessRiskCorrectionApproved BusinessRiskCorrectionStatus = "approved"
	BusinessRiskCorrectionRejected BusinessRiskCorrectionStatus = "rejected"
)

const (
	maxWatchlistLimit            = 500
	maxWatchlistOffset           = 10000
	maxWatchlistItemsPerRequest  = 500
	maxWatchlistLabelRunes       = 120
	maxReinstatementNoticeRunes  = 128
	maxCorrectionEvidenceRunes   = 4000
)

var invoiceTypeSet = map[InvoiceType]struct{}{
	InvoiceTypeVATEInvoice:     {},
	InvoiceTypeSalesEInvoice:   {},
	InvoiceTypePOSCashRegister: {},
}

// LawEntitlementsResponse is the response from GET /entitlements.
type LawEntitlementsResponse struct {
	Tier             LawCommercialTier `json:"tier"`
	WatchlistPlan    WatchlistPlan     `json:"watchlist_plan"`
	WatchlistMaxMSTs int               `json:"watchlist_max_msts"`
	CanWrite         bool              `json:"can_write"`
}

// RiskEvidenceSignal is the uniform evidence provenance envelope shared across
// confirmed_signals, upcoming_notices, fuzzy_candidates, triggering_notices, and webhooks.
type RiskEvidenceSignal struct {
	RecordID              string                      `json:"record_id"`
	NoticeType            BusinessRiskNoticeType      `json:"notice_type"`
	SourceName            string                      `json:"source_name"`
	NoticeNumber          string                      `json:"notice_number"`
	IssuingAuthority      string                      `json:"issuing_authority"`
	NoticeDate            string                      `json:"notice_date"`
	EffectiveFrom         *string                     `json:"effective_from"`
	EffectiveTo           *string                     `json:"effective_to"`
	StatusSummaryVerbatim string                      `json:"status_summary_verbatim"`
	AmountVND             *float64                    `json:"amount_vnd"`
	SourceURL             string                      `json:"source_url"`
	SyncedAt              string                      `json:"synced_at"`
	MatchConfidence       BusinessRiskMatchConfidence `json:"match_confidence"`
	IsActive              bool                        `json:"is_active"`
}

// BusinessIndustryItem represents a registered VSIC business industry code and name.
type BusinessIndustryItem struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

// BusinessEntityProfile holds official Vietnamese taxpayer registration metadata.
type BusinessEntityProfile struct {
	EntityKind        BusinessEntityKind     `json:"entity_kind"`
	OfficialName      *string                `json:"official_name"`
	OfficialAddress   *string                `json:"official_address"`
	TaxDepartment     *string                `json:"tax_department"`
	TaxStatusCode     TaxStatusCode          `json:"tax_status_code"`
	TaxStatusVerbatim *string                `json:"tax_status_verbatim"`
	PrimaryIndustry   *BusinessIndustryItem  `json:"primary_industry"`
	Industries        []BusinessIndustryItem `json:"industries"`
	Provider          TaxpayerLookupProvider `json:"provider"`
	Degraded          bool                   `json:"degraded"`
	FetchedAt         string                 `json:"fetched_at"`
}

// OfficialDeepLinks provides 1-click official Vietnamese government verification portal URLs.
type OfficialDeepLinks struct {
	GDTTaxpayerLookup      string `json:"gdt_taxpayer_lookup"`
	GDTInvoiceRiskLookup   string `json:"gdt_invoice_risk_lookup"`
	GDTPublicDisclosure    string `json:"gdt_public_disclosure"`
	MOJSecuredTransactions string `json:"moj_secured_transactions"`
	ProcurementViolators   string `json:"procurement_violators"`
	CourtJudgmentsSearch   string `json:"court_judgments_search"`
}

// CheckBusinessRiskRequest specifies parameters for POST /risk/lookup and MCP check_business_risk.
type CheckBusinessRiskRequest struct {
	TaxCode             string `json:"tax_code"`
	IncludeIndustries   bool   `json:"include_industries,omitempty"`
	IncludeFuzzyMatches bool   `json:"include_fuzzy_matches,omitempty"`
	ForceRefresh        bool   `json:"force_refresh,omitempty"`
}

// CheckBusinessRiskResponse is the response from POST /risk/lookup and MCP check_business_risk.
type CheckBusinessRiskResponse struct {
	TaxCode             string                    `json:"tax_code"`
	EvaluatedAt         string                    `json:"evaluated_at"`
	EntityProfile       BusinessEntityProfile     `json:"entity_profile"`
	OverallStatus       BusinessRiskOverallStatus `json:"overall_status"`
	ConfirmedSignals    []RiskEvidenceSignal      `json:"confirmed_signals"`
	UpcomingNotices     []RiskEvidenceSignal      `json:"upcoming_notices,omitempty"`
	FuzzyCandidates     []RiskEvidenceSignal      `json:"fuzzy_candidates"`
	OfficialDeepLinks   OfficialDeepLinks         `json:"official_deep_links"`
	CoverageDisclaimers []string                  `json:"coverage_disclaimers"`
}

// CheckInvoiceVendorRiskRequest specifies parameters for POST /risk/invoice-check and MCP check_invoice_vendor_risk.
type CheckInvoiceVendorRiskRequest struct {
	TaxCode          string      `json:"tax_code"`
	InvoiceDate      string      `json:"invoice_date"`
	InvoiceAmountVND *float64    `json:"invoice_amount_vnd,omitempty"`
	SameDayTotalVND  *float64    `json:"same_day_total_vnd,omitempty"`
	InvoiceType      InvoiceType `json:"invoice_type,omitempty"`
}

// ApplicableInvoiceRegime describes the statutory cashless-payment threshold regime for an invoice date.
type ApplicableInvoiceRegime struct {
	RegimeLabel           string                    `json:"regime_label"`
	Gate4Approved         bool                      `json:"gate4_approved"`
	CashlessThresholdVND  *float64                  `json:"cashless_threshold_vnd"`
	CashlessProofRequired *CashlessProofRequirement `json:"cashless_proof_required"`
}

// StatutoryCitationItem references a grounded statutory provision backing an invoice risk evaluation.
type StatutoryCitationItem struct {
	NodeURI   string `json:"node_uri"`
	DocNumber string `json:"doc_number"`
	Heading   string `json:"heading"`
}

// ExplanatoryDossierChecklistItem describes a recommended or mandatory supporting document for tax explanation.
type ExplanatoryDossierChecklistItem struct {
	ItemCode      string                 `json:"item_code"`
	TitleVI       string                 `json:"title_vi"`
	RequiredLevel ChecklistRequiredLevel `json:"required_level"`
	NotesVI       string                 `json:"notes_vi"`
}

// CheckInvoiceVendorRiskResponse is the response from POST /risk/invoice-check and MCP check_invoice_vendor_risk.
type CheckInvoiceVendorRiskResponse struct {
	TaxCode                             string                            `json:"tax_code"`
	InvoiceDate                         string                            `json:"invoice_date"`
	TemporalVerdict                     InvoiceTemporalVerdict            `json:"temporal_verdict"`
	ApplicableRegime                    *ApplicableInvoiceRegime          `json:"applicable_regime"`
	EarliestSubsequentAdverseNoticeDate *string                           `json:"earliest_subsequent_adverse_notice_date"`
	TriggeringNotices                   []RiskEvidenceSignal              `json:"triggering_notices"`
	StatutoryCitations                  []StatutoryCitationItem           `json:"statutory_citations"`
	ExplanatoryDossierChecklist         []ExplanatoryDossierChecklistItem `json:"explanatory_dossier_checklist"`
	Warnings                            []string                          `json:"warnings"`
	BusinessRiskSummary                 CheckBusinessRiskResponse         `json:"business_risk_summary"`
}

// MstWatchlistItem represents a single watched Vietnamese tax code entry.
type MstWatchlistItem struct {
	ItemID              string         `json:"item_id"`
	SubscriptionID      string         `json:"subscription_id"`
	TaxCode             string         `json:"tax_code"`
	Label               *string        `json:"label"`
	LastTaxStatusCode   *TaxStatusCode `json:"last_tax_status_code"`
	LastActiveRiskCount int            `json:"last_active_risk_count"`
	LastRiskDigest      *string        `json:"last_risk_digest"`
	LastCheckedAt       *string        `json:"last_checked_at"`
	CreatedAt           string         `json:"created_at"`
	UpdatedAt           string         `json:"updated_at"`
}

// ListMstWatchlistQuery specifies pagination query parameters for GET /risk/watchlist.
type ListMstWatchlistQuery struct {
	Limit  int `json:"limit,omitempty"`
	Offset int `json:"offset,omitempty"`
}

// ListMstWatchlistResponse is the response from GET /risk/watchlist.
type ListMstWatchlistResponse struct {
	SubscriptionID   *string            `json:"subscription_id"`
	Items            []MstWatchlistItem `json:"items"`
	Total            int                `json:"total"`
	WatchlistPlan    WatchlistPlan      `json:"watchlist_plan"`
	WatchlistMaxMSTs int                `json:"watchlist_max_msts"`
	SweepCadence     WatchSweepCadence  `json:"sweep_cadence"`
}

// AddMstWatchlistItemInput specifies a single tax code to add to the tenant's MST watchlist.
type AddMstWatchlistItemInput struct {
	TaxCode string  `json:"tax_code"`
	Label   *string `json:"label,omitempty"`
}

// AddMstWatchlistRequest specifies parameters for POST /risk/watchlist.
type AddMstWatchlistRequest struct {
	SubscriptionID string                     `json:"subscription_id,omitempty"`
	Items          []AddMstWatchlistItemInput `json:"items"`
}

// AddMstWatchlistResponse is the response from POST /risk/watchlist.
type AddMstWatchlistResponse struct {
	SubscriptionID    string             `json:"subscription_id"`
	Added             []MstWatchlistItem `json:"added"`
	SkippedDuplicates []string           `json:"skipped_duplicates"`
	TotalWatched      int                `json:"total_watched"`
	WatchlistMaxMSTs  int                `json:"watchlist_max_msts"`
}

// DeleteMstWatchlistItemResponse is the response from DELETE /risk/watchlist/{id}.
type DeleteMstWatchlistItemResponse struct {
	Deleted      bool   `json:"deleted"`
	ItemID       string `json:"item_id"`
	TaxCode      string `json:"tax_code"`
	TotalWatched int    `json:"total_watched"`
}

// CreateBusinessRiskCorrectionRequest specifies parameters for POST /risk/corrections.
type CreateBusinessRiskCorrectionRequest struct {
	TaxCode                   string  `json:"tax_code"`
	TargetRecordID            *string `json:"target_record_id,omitempty"`
	ReinstatementNoticeNumber *string `json:"reinstatement_notice_number,omitempty"`
	EvidenceNote              string  `json:"evidence_note"`
}

// CreateBusinessRiskCorrectionResponse is the response from POST /risk/corrections.
type CreateBusinessRiskCorrectionResponse struct {
	RequestID string                       `json:"request_id"`
	TaxCode   string                       `json:"tax_code"`
	Status    BusinessRiskCorrectionStatus `json:"status"`
	CreatedAt string                       `json:"created_at"`
}

func validateISODate(raw, fieldName string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if !isoDatePattern.MatchString(trimmed) {
		return "", fmt.Errorf("doslaw: %s must be a valid YYYY-MM-DD date, got %q", fieldName, raw)
	}
	if _, err := time.Parse("2006-01-02", trimmed); err != nil {
		return "", fmt.Errorf("doslaw: %s is not a valid calendar date: %q", fieldName, raw)
	}
	return trimmed, nil
}

func buildCheckBusinessRiskPayload(req *CheckBusinessRiskRequest) (*CheckBusinessRiskRequest, error) {
	if req == nil {
		return nil, errors.New("doslaw: CheckBusinessRisk requires a non-nil request")
	}
	taxCode, err := normalizeTaxCode(req.TaxCode)
	if err != nil {
		return nil, err
	}
	return &CheckBusinessRiskRequest{
		TaxCode:             taxCode,
		IncludeIndustries:   req.IncludeIndustries,
		IncludeFuzzyMatches: req.IncludeFuzzyMatches,
		ForceRefresh:        req.ForceRefresh,
	}, nil
}

func buildCheckInvoiceVendorRiskPayload(req *CheckInvoiceVendorRiskRequest) (*CheckInvoiceVendorRiskRequest, error) {
	if req == nil {
		return nil, errors.New("doslaw: CheckInvoiceVendorRisk requires a non-nil request")
	}
	taxCode, err := normalizeTaxCode(req.TaxCode)
	if err != nil {
		return nil, err
	}
	invoiceDate, err := validateISODate(req.InvoiceDate, "InvoiceDate")
	if err != nil {
		return nil, err
	}
	if req.InvoiceAmountVND != nil && *req.InvoiceAmountVND < 0 {
		return nil, errors.New("doslaw: InvoiceAmountVND must be non-negative")
	}
	if req.SameDayTotalVND != nil && *req.SameDayTotalVND < 0 {
		return nil, errors.New("doslaw: SameDayTotalVND must be non-negative")
	}
	cleanInvoiceType := InvoiceType(strings.TrimSpace(string(req.InvoiceType)))
	if cleanInvoiceType != "" {
		if _, ok := invoiceTypeSet[cleanInvoiceType]; !ok {
			return nil, fmt.Errorf("doslaw: invalid invoice_type %q (must be vat_einvoice, sales_einvoice, or pos_cash_register)", cleanInvoiceType)
		}
	}
	return &CheckInvoiceVendorRiskRequest{
		TaxCode:          taxCode,
		InvoiceDate:      invoiceDate,
		InvoiceAmountVND: req.InvoiceAmountVND,
		SameDayTotalVND:  req.SameDayTotalVND,
		InvoiceType:      cleanInvoiceType,
	}, nil
}

// GetEntitlements calls GET /entitlements to inspect the authenticated key's commercial tier,
// MST watchlist plan cap, and write permissions.
func (c *Client) GetEntitlements(ctx context.Context) (*LawEntitlementsResponse, error) {
	var out LawEntitlementsResponse
	if err := c.doRequest(ctx, http.MethodGet, "/entitlements", nil, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CheckBusinessRisk calls POST /risk/lookup with a JSON body (never a query string)
// to look up official Vietnamese taxpayer registration status and public risk bulletins.
func (c *Client) CheckBusinessRisk(ctx context.Context, req *CheckBusinessRiskRequest) (*CheckBusinessRiskResponse, error) {
	payload, err := buildCheckBusinessRiskPayload(req)
	if err != nil {
		return nil, err
	}
	var out CheckBusinessRiskResponse
	if err := c.doRequest(ctx, http.MethodPost, "/risk/lookup", nil, payload, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CheckInvoiceVendorRisk calls POST /risk/invoice-check to evaluate point-in-time Vietnamese
// e-invoice vendor legal risk against historical tax notice windows and statutory thresholds.
func (c *Client) CheckInvoiceVendorRisk(ctx context.Context, req *CheckInvoiceVendorRiskRequest) (*CheckInvoiceVendorRiskResponse, error) {
	payload, err := buildCheckInvoiceVendorRiskPayload(req)
	if err != nil {
		return nil, err
	}
	var out CheckInvoiceVendorRiskResponse
	if err := c.doRequest(ctx, http.MethodPost, "/risk/invoice-check", nil, payload, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ListMstWatchlist calls GET /risk/watchlist to list watched Vietnamese tax codes and plan caps.
func (c *Client) ListMstWatchlist(ctx context.Context, query *ListMstWatchlistQuery) (*ListMstWatchlistResponse, error) {
	q := make(url.Values)
	if query != nil {
		if query.Limit < 0 || query.Limit > maxWatchlistLimit {
			return nil, fmt.Errorf("doslaw: ListMstWatchlist Limit must be between 0 and %d", maxWatchlistLimit)
		}
		if query.Offset < 0 || query.Offset > maxWatchlistOffset {
			return nil, fmt.Errorf("doslaw: ListMstWatchlist Offset must be between 0 and %d", maxWatchlistOffset)
		}
		if query.Limit > 0 {
			q.Set("limit", strconv.Itoa(query.Limit))
		}
		if query.Offset > 0 {
			q.Set("offset", strconv.Itoa(query.Offset))
		}
	}
	var out ListMstWatchlistResponse
	if err := c.doRequest(ctx, http.MethodGet, "/risk/watchlist", q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// AddMstWatchlist calls POST /risk/watchlist to add one or more Vietnamese tax codes to the tenant's watchlist.
// This mutating endpoint is never automatically retried.
func (c *Client) AddMstWatchlist(ctx context.Context, req *AddMstWatchlistRequest) (*AddMstWatchlistResponse, error) {
	if req == nil || len(req.Items) == 0 {
		return nil, errors.New("doslaw: AddMstWatchlist requires at least 1 item")
	}
	if len(req.Items) > maxWatchlistItemsPerRequest {
		return nil, fmt.Errorf("doslaw: AddMstWatchlist accepts at most %d items per request", maxWatchlistItemsPerRequest)
	}

	cleanSubID := strings.TrimSpace(req.SubscriptionID)
	if cleanSubID != "" && !webhookUUIDPattern.MatchString(cleanSubID) {
		return nil, fmt.Errorf("doslaw: AddMstWatchlist SubscriptionID must be a valid UUID, got %q", req.SubscriptionID)
	}

	cleanItems := make([]AddMstWatchlistItemInput, len(req.Items))
	for i, item := range req.Items {
		taxCode, err := normalizeTaxCode(item.TaxCode)
		if err != nil {
			return nil, fmt.Errorf("doslaw: AddMstWatchlist items[%d]: %w", i, err)
		}
		var cleanLabel *string
		if item.Label != nil {
			trimmed := strings.TrimSpace(*item.Label)
			if trimmed == "" || utf8.RuneCountInString(trimmed) > maxWatchlistLabelRunes {
				return nil, fmt.Errorf("doslaw: AddMstWatchlist items[%d] label must be 1..%d characters when provided", i, maxWatchlistLabelRunes)
			}
			cleanLabel = &trimmed
		}
		cleanItems[i] = AddMstWatchlistItemInput{
			TaxCode: taxCode,
			Label:   cleanLabel,
		}
	}

	payload := &AddMstWatchlistRequest{
		SubscriptionID: cleanSubID,
		Items:          cleanItems,
	}
	var out AddMstWatchlistResponse
	if err := c.doRequest(ctx, http.MethodPost, "/risk/watchlist", nil, payload, false, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// DeleteMstWatchlistItem calls DELETE /risk/watchlist/{id} after validating that itemID is a valid UUID.
func (c *Client) DeleteMstWatchlistItem(ctx context.Context, itemID string) (*DeleteMstWatchlistItemResponse, error) {
	cleanID := strings.TrimSpace(itemID)
	if !webhookUUIDPattern.MatchString(cleanID) {
		return nil, fmt.Errorf("doslaw: DeleteMstWatchlistItem requires a valid UUID itemID, got %q", itemID)
	}
	var out DeleteMstWatchlistItemResponse
	if err := c.doRequest(ctx, http.MethodDelete, "/risk/watchlist/"+url.PathEscape(cleanID), nil, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CreateBusinessRiskCorrection calls POST /risk/corrections to submit a right-of-correction request
// for a business risk record. This mutating endpoint is never automatically retried.
func (c *Client) CreateBusinessRiskCorrection(ctx context.Context, req *CreateBusinessRiskCorrectionRequest) (*CreateBusinessRiskCorrectionResponse, error) {
	if req == nil {
		return nil, errors.New("doslaw: CreateBusinessRiskCorrection requires a non-nil request")
	}
	taxCode, err := normalizeTaxCode(req.TaxCode)
	if err != nil {
		return nil, err
	}
	var cleanTargetID *string
	if req.TargetRecordID != nil {
		trimmed := strings.TrimSpace(*req.TargetRecordID)
		if !webhookUUIDPattern.MatchString(trimmed) {
			return nil, fmt.Errorf("doslaw: CreateBusinessRiskCorrection TargetRecordID must be a valid UUID, got %q", *req.TargetRecordID)
		}
		cleanTargetID = &trimmed
	}
	var cleanNoticeNum *string
	if req.ReinstatementNoticeNumber != nil {
		trimmed := strings.TrimSpace(*req.ReinstatementNoticeNumber)
		if trimmed == "" || utf8.RuneCountInString(trimmed) > maxReinstatementNoticeRunes {
			return nil, fmt.Errorf("doslaw: CreateBusinessRiskCorrection ReinstatementNoticeNumber must be 1..%d characters when provided", maxReinstatementNoticeRunes)
		}
		cleanNoticeNum = &trimmed
	}
	cleanNote := strings.TrimSpace(req.EvidenceNote)
	if cleanNote == "" || utf8.RuneCountInString(cleanNote) > maxCorrectionEvidenceRunes {
		return nil, fmt.Errorf("doslaw: CreateBusinessRiskCorrection EvidenceNote must be 1..%d characters", maxCorrectionEvidenceRunes)
	}

	payload := &CreateBusinessRiskCorrectionRequest{
		TaxCode:                   taxCode,
		TargetRecordID:            cleanTargetID,
		ReinstatementNoticeNumber: cleanNoticeNum,
		EvidenceNote:              cleanNote,
	}
	var out CreateBusinessRiskCorrectionResponse
	if err := c.doRequest(ctx, http.MethodPost, "/risk/corrections", nil, payload, false, &out); err != nil {
		return nil, err
	}
	return &out, nil
}
