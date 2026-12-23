package doslawguard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	doslaw "github.com/DOS/Luat/sdks/go"
)

const (
	// ModernEInvoiceEffectiveDate is the statutory start date of Vietnam's modern
	// e-invoice regime (Decree 123/2020/ND-CP full rollout on 2022-07-01).
	ModernEInvoiceEffectiveDate = "2022-07-01"

	// DefaultMaxGuardBodyBytes limits JSON guard request payloads to 1 MiB.
	DefaultMaxGuardBodyBytes int64 = 1 << 20
)

// LegalGuardConfig configures LegalGuardHandler.
type LegalGuardConfig struct {
	// Client is the configured DOS Legal REST v1 SDK client (required).
	Client *doslaw.Client

	// WebhookSecret is the Legal Watch HMAC-SHA256 signing secret (minimum 16 chars).
	WebhookSecret string

	// WebhookMaxBodyBytes caps incoming webhook bodies (default 1 MiB).
	WebhookMaxBodyBytes int64

	// WebhookTolerance sets the replay tolerance window (default 300s).
	WebhookTolerance time.Duration

	// ReplayCache deduplicates verified webhook delivery_ids (default bounded 10m TTL).
	ReplayCache *ReplayCache

	// MaxRequestBodyBytes caps JSON bodies on /guard/* endpoints (default 1 MiB).
	MaxRequestBodyBytes int64

	// Now overrides time.Now() for deterministic webhook verification tests.
	Now func() time.Time

	// OnWebhook is an optional hook invoked after signature and replay verification succeed.
	OnWebhook func(ctx context.Context, event *doslaw.WebhookEvent) error
}

// WebhookAckResponse is returned by POST /webhooks/dos-law after verification.
type WebhookAckResponse struct {
	Status             string                  `json:"status"`
	DeliveryID         string                  `json:"delivery_id"`
	EventType          doslaw.WebhookEventType `json:"event_type"`
	DocURI             string                  `json:"doc_uri,omitempty"`
	DocNumber          string                  `json:"doc_number,omitempty"`
	TaxCode            string                  `json:"tax_code,omitempty"`
	IsConsolidatedVBHN bool                    `json:"is_consolidated_vbhn"`
}

// InvoiceRiskGuardDecision is the fail-closed response returned by POST /guard/invoice-risk.
type InvoiceRiskGuardDecision struct {
	Decision             string                                 `json:"decision"`
	ExecutionGateBlocked bool                                   `json:"execution_gate_blocked"`
	HumanReviewRequired  bool                                   `json:"human_review_required"`
	ErrorCode            doslaw.LawErrorCode                    `json:"error_code,omitempty"`
	Reasons              []string                               `json:"reasons"`
	InvoiceRisk          *doslaw.CheckInvoiceVendorRiskResponse `json:"invoice_risk,omitempty"`
	OfficialDeepLinks    *doslaw.OfficialDeepLinks              `json:"official_deep_links,omitempty"`
}

// ConsolidatedDocRef represents a Vietnamese consolidated legal document
// (Văn bản hợp nhất / VBHN) separated from operative amending acts.
type ConsolidatedDocRef struct {
	DocURI        string `json:"doc_uri,omitempty"`
	DocNumber     string `json:"doc_number,omitempty"`
	EffectiveDate string `json:"effective_date,omitempty"`
}

// CitationAuditRequest specifies parameters for POST /guard/citation-audit.
type CitationAuditRequest struct {
	ClaimText      string                                `json:"claim_text"`
	CitedDocNumber string                                `json:"cited_doc_number"`
	CitedDocURI    string                                `json:"cited_doc_uri,omitempty"`
	CitedArticle   string                                `json:"cited_article,omitempty"`
	AsOfDate       string                                `json:"as_of_date,omitempty"`
	Impact         *doslaw.AssessRegulatoryImpactRequest `json:"impact,omitempty"`
}

// RegulatoryImpactAuditSummary captures impact_basis and VBHN separation for an impact check.
type RegulatoryImpactAuditSummary struct {
	TargetURI               string                        `json:"target_uri"`
	ImpactLevel             doslaw.RegulatoryImpactLevel  `json:"impact_level"`
	ImpactBasis             doslaw.RegulatoryImpactBasis  `json:"impact_basis"`
	ImpactBasisRecognized   bool                          `json:"impact_basis_recognized"`
	HumanReviewRequired     bool                          `json:"human_review_required"`
	OperativeAmendingActs   []doslaw.OperativeAmendingAct `json:"operative_amending_acts"`
	ConsolidatedVBHNSources []ConsolidatedDocRef          `json:"consolidated_vbhn_sources"`
	AffectedRuleCodes       []string                      `json:"affected_rule_codes"`
	Warnings                []string                      `json:"warnings"`
}

// CitationAuditDecision is the fail-closed response returned by POST /guard/citation-audit.
type CitationAuditDecision struct {
	Decision                 string                        `json:"decision"`
	ExecutionGateBlocked     bool                          `json:"execution_gate_blocked"`
	HumanReviewRequired      bool                          `json:"human_review_required"`
	ErrorCode                doslaw.LawErrorCode           `json:"error_code,omitempty"`
	Reasons                  []string                      `json:"reasons"`
	CitedIsConsolidatedVBHN  bool                          `json:"cited_is_consolidated_vbhn"`
	Verdict                  doslaw.CitationVerdict        `json:"verdict,omitempty"`
	CitationExists           bool                          `json:"citation_exists"`
	EffectiveOnDate          *bool                         `json:"effective_on_date,omitempty"`
	OperativeEvidence        []doslaw.EvidenceItem         `json:"operative_evidence"`
	ConsolidatedVBHNEvidence []doslaw.EvidenceItem         `json:"consolidated_vbhn_evidence"`
	ImpactAudit              *RegulatoryImpactAuditSummary `json:"impact_audit,omitempty"`
}

// LegalGuardHandler serves DOS Legal Watch webhooks and fail-closed compliance
// guard endpoints on top of the standard Go net/http ServeMux.
type LegalGuardHandler struct {
	client       *doslaw.Client
	maxBodyBytes int64
	onWebhook    func(ctx context.Context, event *doslaw.WebhookEvent) error
	webhookMW    func(http.Handler) http.Handler
	mux          *http.ServeMux
}

// NewLegalGuardHandler constructs a LegalGuardHandler with validated configuration.
func NewLegalGuardHandler(cfg LegalGuardConfig) (*LegalGuardHandler, error) {
	if cfg.Client == nil {
		return nil, errors.New("doslawguard: Client is required")
	}
	if len(cfg.WebhookSecret) < doslaw.MinWebhookSecretLength {
		return nil, fmt.Errorf("doslawguard: WebhookSecret must be at least %d characters", doslaw.MinWebhookSecretLength)
	}

	maxBodyBytes := cfg.MaxRequestBodyBytes
	if maxBodyBytes <= 0 {
		maxBodyBytes = DefaultMaxGuardBodyBytes
	}

	webhookMW := DosLawWebhookMiddleware(WebhookMiddlewareConfig{
		Secret:       cfg.WebhookSecret,
		MaxBodyBytes: cfg.WebhookMaxBodyBytes,
		Tolerance:    cfg.WebhookTolerance,
		ReplayCache:  cfg.ReplayCache,
		Now:          cfg.Now,
	})

	h := &LegalGuardHandler{
		client:       cfg.Client,
		maxBodyBytes: maxBodyBytes,
		onWebhook:    cfg.OnWebhook,
		webhookMW:    webhookMW,
		mux:          http.NewServeMux(),
	}

	h.mux.HandleFunc("GET /healthz", h.handleHealthz)
	h.mux.Handle("POST /webhooks/dos-law", webhookMW(http.HandlerFunc(h.HandleWebhook)))
	h.mux.HandleFunc("POST /guard/invoice-risk", h.HandleInvoiceRisk)
	h.mux.HandleFunc("POST /guard/citation-audit", h.HandleCitationAudit)
	h.mux.HandleFunc("POST /guard/hs-search", h.HandleHsSearch)
	h.mux.HandleFunc("POST /guard/hs-lookup", h.HandleHsLookup)
	h.mux.HandleFunc("POST /guard/procedure-search", h.HandleProcedureSearch)
	h.mux.HandleFunc("POST /guard/procedure-drift", h.HandleProcedureDrift)

	return h, nil
}

// ServeHTTP dispatches requests to the registered routes.
func (h *LegalGuardHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.mux.ServeHTTP(w, r)
}

func (h *LegalGuardHandler) handleHealthz(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// HandleWebhook processes an already-verified Legal Watch webhook attached to
// the request context by DosLawWebhookMiddleware.
func (h *LegalGuardHandler) HandleWebhook(w http.ResponseWriter, r *http.Request) {
	verified, ok := VerifiedWebhookFromContext(r.Context())
	if !ok || verified.Event == nil {
		writeErrorJSON(w, http.StatusUnauthorized, string(doslaw.ErrCodeWebhookSignatureInvalid), "missing verified webhook context", "")
		return
	}

	if h.onWebhook != nil {
		if err := h.onWebhook(r.Context(), verified.Event); err != nil {
			writeErrorJSON(w, http.StatusInternalServerError, "WEBHOOK_HANDLER_ERROR", "failed to process verified webhook event", verified.Verification.DeliveryID)
			return
		}
	}

	ev := verified.Event
	writeJSON(w, http.StatusOK, WebhookAckResponse{
		Status:             "accepted",
		DeliveryID:         verified.Verification.DeliveryID,
		EventType:          ev.EventType,
		DocURI:             ev.DocURI,
		DocNumber:          ev.DocNumber,
		TaxCode:            ev.TaxCode,
		IsConsolidatedVBHN: doslaw.IsConsolidatedLegalDocRef(ev.DocURI, ev.DocNumber),
	})
}

func (h *LegalGuardHandler) readBoundedJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, h.maxBodyBytes)
	rawBody, err := io.ReadAll(r.Body)
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			writeErrorJSON(w, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "request payload exceeds maximum allowed size", "")
			return false
		}
		writeErrorJSON(w, http.StatusBadRequest, "INVALID_BODY", "failed to read request body", "")
		return false
	}
	if err := json.Unmarshal(rawBody, dst); err != nil {
		writeErrorJSON(w, http.StatusBadRequest, "INVALID_JSON", "request body must be valid JSON", "")
		return false
	}
	return true
}

// HandleInvoiceRisk calls DOS Legal POST /risk/invoice-check and enforces a
// fail-closed hold policy whenever EXECUTION_GATE_BLOCKED, unapproved rules,
// pre-2022-07-01 invoices, abnormal/unverified sellers, or adverse notices occur.
func (h *LegalGuardHandler) HandleInvoiceRisk(w http.ResponseWriter, r *http.Request) {
	var req doslaw.CheckInvoiceVendorRiskRequest
	if !h.readBoundedJSON(w, r, &req) {
		return
	}

	resp, err := h.client.CheckInvoiceVendorRisk(r.Context(), &req)
	if err != nil {
		var apiErr *doslaw.APIError
		if errors.As(err, &apiErr) {
			if apiErr.Code == doslaw.ErrCodeExecutionGateBlocked {
				writeJSON(w, http.StatusUnprocessableEntity, InvoiceRiskGuardDecision{
					Decision:             "hold",
					ExecutionGateBlocked: true,
					HumanReviewRequired:  true,
					ErrorCode:            apiErr.Code,
					Reasons: []string{
						"upstream_execution_gate_blocked",
						apiErr.Message,
					},
				})
				return
			}
			writeJSON(w, http.StatusBadGateway, InvoiceRiskGuardDecision{
				Decision:             "hold",
				ExecutionGateBlocked: false,
				HumanReviewRequired:  true,
				ErrorCode:            apiErr.Code,
				Reasons: []string{
					fmt.Sprintf("upstream_api_error_http_%d", apiErr.StatusCode),
				},
			})
			return
		}
		if strings.HasPrefix(err.Error(), "doslaw: ") {
			writeJSON(w, http.StatusBadRequest, InvoiceRiskGuardDecision{
				Decision:             "hold",
				ExecutionGateBlocked: false,
				HumanReviewRequired:  true,
				Reasons:              []string{"invalid_invoice_risk_request"},
			})
			return
		}
		writeJSON(w, http.StatusBadGateway, InvoiceRiskGuardDecision{
			Decision:             "hold",
			ExecutionGateBlocked: false,
			HumanReviewRequired:  true,
			Reasons:              []string{"upstream_transport_error"},
		})
		return
	}

	decision := EvaluateInvoiceRisk(resp)
	writeJSON(w, http.StatusOK, decision)
}

// EvaluateInvoiceRisk applies a fail-closed enterprise ERP hold policy to a
// CheckInvoiceVendorRiskResponse.
func EvaluateInvoiceRisk(resp *doslaw.CheckInvoiceVendorRiskResponse) InvoiceRiskGuardDecision {
	if resp == nil {
		return InvoiceRiskGuardDecision{
			Decision:             "hold",
			ExecutionGateBlocked: true,
			HumanReviewRequired:  true,
			ErrorCode:            doslaw.ErrCodeExecutionGateBlocked,
			Reasons:              []string{"nil_invoice_risk_response"},
		}
	}

	reasons := make([]string, 0)
	outOfModernWindow := resp.InvoiceDate < ModernEInvoiceEffectiveDate
	for _, w := range resp.Warnings {
		if strings.Contains(w, "OUT_OF_MODERN_EINVOICE_WINDOW") {
			outOfModernWindow = true
			break
		}
	}
	if outOfModernWindow {
		reasons = append(reasons, "out_of_modern_einvoice_window")
	}

	switch resp.TemporalVerdict {
	case doslaw.InvoiceVerdictNoNoticeRecordedVerifyDirectly, doslaw.InvoiceVerdictIssuedBeforeNotice:
		// Eligible for allow_with_verification only if Gate 4 regime is approved and no triggering notices exist.
	default:
		reasons = append(reasons, fmt.Sprintf("temporal_verdict_%s", resp.TemporalVerdict))
	}

	if resp.ApplicableRegime == nil || !resp.ApplicableRegime.Gate4Approved {
		reasons = append(reasons, "gate4_rule_unapproved_or_missing")
	}

	if len(resp.TriggeringNotices) > 0 {
		reasons = append(reasons, "adverse_triggering_notices_present")
	}

	deepLinks := resp.BusinessRiskSummary.OfficialDeepLinks
	if len(reasons) > 0 {
		return InvoiceRiskGuardDecision{
			Decision:             "hold",
			ExecutionGateBlocked: true,
			HumanReviewRequired:  true,
			ErrorCode:            doslaw.ErrCodeExecutionGateBlocked,
			Reasons:              reasons,
			InvoiceRisk:          resp,
			OfficialDeepLinks:    &deepLinks,
		}
	}

	return InvoiceRiskGuardDecision{
		Decision:             "allow_with_verification",
		ExecutionGateBlocked: false,
		HumanReviewRequired:  false,
		Reasons:              []string{},
		InvoiceRisk:          resp,
		OfficialDeepLinks:    &deepLinks,
	}
}

// HandleCitationAudit verifies a legal citation via POST /citations/verify and
// optionally runs POST /compliance/impact, enforcing VBHN separation via
// doslaw.IsConsolidatedLegalDocRef and fail-closed impact_basis checks.
func (h *LegalGuardHandler) HandleCitationAudit(w http.ResponseWriter, r *http.Request) {
	var req CitationAuditRequest
	if !h.readBoundedJSON(w, r, &req) {
		return
	}

	verifyResp, err := h.client.VerifyCitation(r.Context(), &doslaw.VerifyCitationRequest{
		ClaimText:      req.ClaimText,
		CitedDocNumber: req.CitedDocNumber,
		CitedArticle:   req.CitedArticle,
		AsOfDate:       req.AsOfDate,
	})
	if err != nil {
		h.writeCitationUpstreamError(w, err)
		return
	}

	var impactResp *doslaw.AssessRegulatoryImpactResponse
	if req.Impact != nil {
		impactResp, err = h.client.AssessRegulatoryImpact(r.Context(), req.Impact)
		if err != nil {
			h.writeCitationUpstreamError(w, err)
			return
		}
	}

	decision := EvaluateCitationAudit(req.CitedDocURI, req.CitedDocNumber, verifyResp, impactResp)
	writeJSON(w, http.StatusOK, decision)
}

func (h *LegalGuardHandler) writeCitationUpstreamError(w http.ResponseWriter, err error) {
	var apiErr *doslaw.APIError
	if errors.As(err, &apiErr) {
		if apiErr.Code == doslaw.ErrCodeExecutionGateBlocked {
			writeJSON(w, http.StatusUnprocessableEntity, CitationAuditDecision{
				Decision:                 "hold",
				ExecutionGateBlocked:     true,
				HumanReviewRequired:      true,
				ErrorCode:                apiErr.Code,
				Reasons:                  []string{"upstream_execution_gate_blocked", apiErr.Message},
				OperativeEvidence:        []doslaw.EvidenceItem{},
				ConsolidatedVBHNEvidence: []doslaw.EvidenceItem{},
			})
			return
		}
		writeJSON(w, http.StatusBadGateway, CitationAuditDecision{
			Decision:                 "hold",
			ExecutionGateBlocked:     false,
			HumanReviewRequired:      true,
			ErrorCode:                apiErr.Code,
			Reasons:                  []string{fmt.Sprintf("upstream_api_error_http_%d", apiErr.StatusCode)},
			OperativeEvidence:        []doslaw.EvidenceItem{},
			ConsolidatedVBHNEvidence: []doslaw.EvidenceItem{},
		})
		return
	}
	if strings.HasPrefix(err.Error(), "doslaw: ") {
		writeJSON(w, http.StatusBadRequest, CitationAuditDecision{
			Decision:                 "hold",
			ExecutionGateBlocked:     false,
			HumanReviewRequired:      true,
			Reasons:                  []string{"invalid_citation_audit_request"},
			OperativeEvidence:        []doslaw.EvidenceItem{},
			ConsolidatedVBHNEvidence: []doslaw.EvidenceItem{},
		})
		return
	}
	writeJSON(w, http.StatusBadGateway, CitationAuditDecision{
		Decision:                 "hold",
		ExecutionGateBlocked:     false,
		HumanReviewRequired:      true,
		Reasons:                  []string{"upstream_transport_error"},
		OperativeEvidence:        []doslaw.EvidenceItem{},
		ConsolidatedVBHNEvidence: []doslaw.EvidenceItem{},
	})
}

// SeparateOperativeFromConsolidated partitions diff_summary.operative_amending_acts
// and consolidated_source_doc_* so consolidated VBHN references are never
// misclassified as operative amending acts.
func SeparateOperativeFromConsolidated(diff doslaw.RegulatoryImpactDiffSummary) ([]doslaw.OperativeAmendingAct, []ConsolidatedDocRef) {
	operative := make([]doslaw.OperativeAmendingAct, 0, len(diff.OperativeAmendingActs))
	consolidated := make([]ConsolidatedDocRef, 0)
	seen := make(map[string]struct{})

	addConsolidated := func(docURI, docNumber, effectiveDate string) {
		uri := strings.TrimSpace(docURI)
		num := strings.TrimSpace(docNumber)
		eff := strings.TrimSpace(effectiveDate)
		if uri == "" && num == "" {
			return
		}
		key := strings.ToLower(uri) + "|" + strings.ToLower(num)
		if _, exists := seen[key]; exists {
			return
		}
		seen[key] = struct{}{}
		consolidated = append(consolidated, ConsolidatedDocRef{
			DocURI:        uri,
			DocNumber:     num,
			EffectiveDate: eff,
		})
	}

	for _, act := range diff.OperativeAmendingActs {
		docNum := ""
		if act.DocNumber != nil {
			docNum = *act.DocNumber
		}
		effDate := ""
		if act.EffectiveDate != nil {
			effDate = *act.EffectiveDate
		}
		if doslaw.IsConsolidatedLegalDocRef(act.DocURI, docNum) {
			// Fail closed: never present a VBHN as an operative amending act.
			addConsolidated(act.DocURI, docNum, effDate)
			continue
		}
		operative = append(operative, act)
	}

	var srcURI, srcNum, srcEff string
	if diff.ConsolidatedSourceDocURI != nil {
		srcURI = *diff.ConsolidatedSourceDocURI
	}
	if diff.ConsolidatedSourceDocNumber != nil {
		srcNum = *diff.ConsolidatedSourceDocNumber
	}
	if diff.ConsolidatedSourceEffectiveDate != nil {
		srcEff = *diff.ConsolidatedSourceEffectiveDate
	}
	addConsolidated(srcURI, srcNum, srcEff)

	return operative, consolidated
}

func isRecognizedImpactBasis(basis doslaw.RegulatoryImpactBasis) bool {
	for _, known := range doslaw.RegulatoryImpactBases {
		if basis == known {
			return true
		}
	}
	return false
}

// EvaluateCitationAudit evaluates citation verification and optional regulatory
// impact results with strict VBHN separation and fail-closed impact_basis checks.
func EvaluateCitationAudit(
	citedDocURI string,
	citedDocNumber string,
	verifyResp *doslaw.VerifyCitationResponse,
	impactResp *doslaw.AssessRegulatoryImpactResponse,
) CitationAuditDecision {
	if verifyResp == nil {
		return CitationAuditDecision{
			Decision:                 "hold",
			ExecutionGateBlocked:     true,
			HumanReviewRequired:      true,
			ErrorCode:                doslaw.ErrCodeExecutionGateBlocked,
			Reasons:                  []string{"nil_citation_verification_response"},
			OperativeEvidence:        []doslaw.EvidenceItem{},
			ConsolidatedVBHNEvidence: []doslaw.EvidenceItem{},
		}
	}

	citedIsVBHN := doslaw.IsConsolidatedLegalDocRef(citedDocURI, citedDocNumber)
	operativeEvidence := make([]doslaw.EvidenceItem, 0, len(verifyResp.EvidencePack.Evidence))
	vbhnEvidence := make([]doslaw.EvidenceItem, 0)
	for _, item := range verifyResp.EvidencePack.Evidence {
		if doslaw.IsConsolidatedLegalDocRef(item.NodeURI, item.DocNumber) {
			vbhnEvidence = append(vbhnEvidence, item)
		} else {
			operativeEvidence = append(operativeEvidence, item)
		}
	}

	reasons := make([]string, 0)
	if !verifyResp.CitationExists {
		reasons = append(reasons, "citation_not_found")
	}
	if verifyResp.Verdict != doslaw.CitationVerdictSupported {
		reasons = append(reasons, fmt.Sprintf("citation_verdict_%s", verifyResp.Verdict))
	}
	if verifyResp.EffectiveOnDate != nil && !*verifyResp.EffectiveOnDate {
		reasons = append(reasons, "citation_not_effective_on_date")
	}
	if citedIsVBHN && len(operativeEvidence) == 0 {
		reasons = append(reasons, "vbhn_consolidated_text_requires_operative_act")
	}

	var impactAudit *RegulatoryImpactAuditSummary
	if impactResp != nil {
		operativeActs, consolidatedSources := SeparateOperativeFromConsolidated(impactResp.DiffSummary)
		recognized := isRecognizedImpactBasis(impactResp.ImpactBasis)
		impactReview := impactResp.HumanReviewRequired

		switch impactResp.ImpactBasis {
		case doslaw.RegulatoryImpactBasisMappedObligations, doslaw.RegulatoryImpactBasisNoChange:
			// Recognized deterministic basis.
		case doslaw.RegulatoryImpactBasisUnmappedTextChange:
			// Fail closed: legal text changed without mapped obligations; never treat as no impact.
			impactReview = true
			reasons = append(reasons, "impact_basis_unmapped_text_change")
		default:
			impactReview = true
			reasons = append(reasons, "impact_basis_unrecognized")
		}

		if impactResp.HumanReviewRequired {
			reasons = append(reasons, "impact_human_review_required")
		}

		affected := impactResp.AffectedRuleCodes
		if affected == nil {
			affected = []string{}
		}
		warnings := impactResp.Warnings
		if warnings == nil {
			warnings = []string{}
		}

		impactAudit = &RegulatoryImpactAuditSummary{
			TargetURI:               impactResp.TargetURI,
			ImpactLevel:             impactResp.ImpactLevel,
			ImpactBasis:             impactResp.ImpactBasis,
			ImpactBasisRecognized:   recognized,
			HumanReviewRequired:     impactReview,
			OperativeAmendingActs:   operativeActs,
			ConsolidatedVBHNSources: consolidatedSources,
			AffectedRuleCodes:       affected,
			Warnings:                warnings,
		}
	}

	decision := "verified"
	humanReview := false
	if len(reasons) > 0 {
		decision = "hold"
		humanReview = true
	}

	return CitationAuditDecision{
		Decision:                 decision,
		ExecutionGateBlocked:     false,
		HumanReviewRequired:      humanReview,
		Reasons:                  reasons,
		CitedIsConsolidatedVBHN:  citedIsVBHN,
		Verdict:                  verifyResp.Verdict,
		CitationExists:           verifyResp.CitationExists,
		EffectiveOnDate:          verifyResp.EffectiveOnDate,
		OperativeEvidence:        operativeEvidence,
		ConsolidatedVBHNEvidence: vbhnEvidence,
		ImpactAudit:              impactAudit,
	}
}

// =========================================================================
// HS Code / FTA Tariff Lookup Guard
// =========================================================================

// HsLookupRequest specifies parameters for POST /guard/hs-lookup.
type HsLookupRequest struct {
	HsCode string                `json:"hs_code"`
	Regime doslaw.HSTariffRegime `json:"regime,omitempty"`
	AsOf   string                `json:"as_of,omitempty"`
}

// HsLookupDecision is the fail-closed response returned by POST /guard/hs-lookup.
type HsLookupDecision struct {
	Allowed                   bool                  `json:"allowed"`
	NormalizedHsCode          string                `json:"normalized_hs_code,omitempty"`
	Regime                    doslaw.HSTariffRegime `json:"regime,omitempty"`
	IsFTARegime               bool                  `json:"is_fta_regime"`
	FTACOVerificationRequired bool                  `json:"fta_co_verification_required"`
	COForm                    string                `json:"co_form,omitempty"`
	SourceURL                 string                `json:"source_url,omitempty"`
	SourceURLVerified         bool                  `json:"source_url_verified"`
	Warnings                  []string              `json:"warnings"`
	ErrorCode                 string                `json:"error_code,omitempty"`
}

// SanitizedHsSearchItem represents an HS search item after strict https:// URL sanitization.
type SanitizedHsSearchItem struct {
	Code              string                 `json:"code"`
	CodeFormatted     string                 `json:"code_formatted"`
	DescriptionVI     string                 `json:"description_vi"`
	BestFTARegime     *doslaw.HSTariffRegime `json:"best_fta_regime,omitempty"`
	SourceURL         string                 `json:"source_url,omitempty"`
	SourceURLVerified bool                   `json:"source_url_verified"`
}

// HsSearchDecision is the fail-closed response returned by POST /guard/hs-search.
type HsSearchDecision struct {
	Allowed                  bool                    `json:"allowed"`
	Items                    []SanitizedHsSearchItem `json:"items"`
	Total                    int                     `json:"total"`
	UnverifiedSourceURLCount int                     `json:"unverified_source_url_count"`
	Warnings                 []string                `json:"warnings"`
	ErrorCode                string                  `json:"error_code,omitempty"`
}

func isRecognizedHsTariffRegime(r doslaw.HSTariffRegime) bool {
	for _, known := range doslaw.HSTariffRegimes {
		if r == known {
			return true
		}
	}
	return false
}

func isDoslawClientValidationError(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	if !strings.HasPrefix(msg, "doslaw: ") {
		return false
	}
	return !strings.HasPrefix(msg, "doslaw: decode response") &&
		!strings.HasPrefix(msg, "doslaw: read response body")
}

// HandleHsSearch validates HS search parameters pre-HTTP, calls GET /hs-codes, and sanitizes source URLs.
func (h *LegalGuardHandler) HandleHsSearch(w http.ResponseWriter, r *http.Request) {
	var req doslaw.HsCodeSearchParams
	if !h.readBoundedJSON(w, r, &req) {
		return
	}

	if req.Chapter != "" && !doslaw.IsValidHsChapter(req.Chapter) {
		writeJSON(w, http.StatusBadRequest, HsSearchDecision{
			Allowed:   false,
			Items:     []SanitizedHsSearchItem{},
			Warnings:  []string{"Invalid HS chapter filter; must be 2 ASCII digits. Blocked pre-HTTP."},
			ErrorCode: "INVALID_HS_CHAPTER",
		})
		return
	}

	if req.Regime != "" {
		normalized := doslaw.HSTariffRegime(strings.ToUpper(strings.TrimSpace(string(req.Regime))))
		if !isRecognizedHsTariffRegime(normalized) {
			writeJSON(w, http.StatusBadRequest, HsSearchDecision{
				Allowed:   false,
				Items:     []SanitizedHsSearchItem{},
				Warnings:  []string{"Unrecognized HS tariff/FTA regime; blocked pre-HTTP."},
				ErrorCode: "INVALID_HS_REGIME",
			})
			return
		}
		req.Regime = normalized
	}

	resp, err := h.client.SearchHsCodes(r.Context(), &req)
	if err != nil {
		code := "UPSTREAM_ERROR"
		status := http.StatusBadGateway
		var apiErr *doslaw.APIError
		if errors.As(err, &apiErr) {
			if apiErr.Code != "" {
				code = string(apiErr.Code)
			}
		} else if isDoslawClientValidationError(err) {
			code = "INVALID_HS_SEARCH_PARAMS"
			status = http.StatusBadRequest
		}
		writeJSON(w, status, HsSearchDecision{
			Allowed:   false,
			Items:     []SanitizedHsSearchItem{},
			Warnings:  []string{"HS code search failed closed: " + err.Error()},
			ErrorCode: code,
		})
		return
	}

	writeJSON(w, http.StatusOK, EvaluateHsCodeSearch(resp))
}

// EvaluateHsCodeSearch sanitizes source URLs across an HsCodeSearchResponse.
func EvaluateHsCodeSearch(resp *doslaw.HsCodeSearchResponse) HsSearchDecision {
	if resp == nil {
		return HsSearchDecision{
			Allowed:   false,
			Items:     []SanitizedHsSearchItem{},
			Warnings:  []string{"nil_hs_search_response"},
			ErrorCode: "INVALID_RESPONSE",
		}
	}
	items := make([]SanitizedHsSearchItem, 0, len(resp.Items))
	warnings := make([]string, 0)
	unverifiedCount := 0
	for _, item := range resp.Items {
		rawURL := ""
		if item.SourceURL != nil {
			rawURL = *item.SourceURL
		}
		safe := rawURL != "" && doslaw.IsSafeHsSourceURL(rawURL)
		safeURL := ""
		if safe {
			safeURL = rawURL
		} else if strings.TrimSpace(rawURL) != "" {
			unverifiedCount++
			warnings = append(warnings, fmt.Sprintf("Stripped unsafe HS source_url for code %s.", item.Code))
		}
		items = append(items, SanitizedHsSearchItem{
			Code:              item.Code,
			CodeFormatted:     item.CodeFormatted,
			DescriptionVI:     item.DescriptionVI,
			BestFTARegime:     item.BestFTARegime,
			SourceURL:         safeURL,
			SourceURLVerified: safe,
		})
	}
	return HsSearchDecision{
		Allowed:                  true,
		Items:                    items,
		Total:                    resp.Total,
		UnverifiedSourceURLCount: unverifiedCount,
		Warnings:                 warnings,
	}
}

// HandleHsLookup validates HS code and FTA regime pre-HTTP, calls GET /hs-codes/{code},
// and enforces fail-closed C/O flagging and source_url sanitization.
func (h *LegalGuardHandler) HandleHsLookup(w http.ResponseWriter, r *http.Request) {
	var req HsLookupRequest
	if !h.readBoundedJSON(w, r, &req) {
		return
	}

	normalizedCode, err := doslaw.NormalizeHsCodeInput(req.HsCode)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, HsLookupDecision{
			Allowed:   false,
			Warnings:  []string{"Invalid HS code input; expected 2, 4, 6, or 8 ASCII digits. Blocked pre-HTTP."},
			ErrorCode: "INVALID_HS_CODE",
		})
		return
	}

	var normalizedRegime doslaw.HSTariffRegime
	if strings.TrimSpace(string(req.Regime)) != "" {
		normalizedRegime = doslaw.HSTariffRegime(strings.ToUpper(strings.TrimSpace(string(req.Regime))))
		if !isRecognizedHsTariffRegime(normalizedRegime) {
			writeJSON(w, http.StatusBadRequest, HsLookupDecision{
				Allowed:          false,
				NormalizedHsCode: normalizedCode,
				Warnings:         []string{"Unrecognized HS tariff/FTA regime; blocked pre-HTTP."},
				ErrorCode:        "INVALID_HS_REGIME",
			})
			return
		}
	}

	var opts *doslaw.HsCodeDetailOptions
	if normalizedRegime != "" || strings.TrimSpace(req.AsOf) != "" {
		opts = &doslaw.HsCodeDetailOptions{
			Regime: normalizedRegime,
			AsOf:   strings.TrimSpace(req.AsOf),
		}
	}

	detail, err := h.client.GetHsCodeDetail(r.Context(), normalizedCode, opts)
	if err != nil {
		code := "UPSTREAM_ERROR"
		status := http.StatusBadGateway
		var apiErr *doslaw.APIError
		if errors.As(err, &apiErr) {
			if apiErr.Code != "" {
				code = string(apiErr.Code)
			}
		} else if isDoslawClientValidationError(err) {
			code = "INVALID_HS_REQUEST"
			status = http.StatusBadRequest
		}
		writeJSON(w, status, HsLookupDecision{
			Allowed:          false,
			NormalizedHsCode: normalizedCode,
			Regime:           normalizedRegime,
			IsFTARegime:      doslaw.IsHsFtaRegime(normalizedRegime),
			Warnings:         []string{"HS tariff lookup failed closed: " + err.Error()},
			ErrorCode:        code,
		})
		return
	}

	writeJSON(w, http.StatusOK, EvaluateHsTariffLookup(normalizedCode, normalizedRegime, detail))
}

// EvaluateHsTariffLookup audits an HsCodeDetail response for FTA C/O requirements, VBHN doc_uri,
// and strict https:// source URL safety.
func EvaluateHsTariffLookup(
	normalizedCode string,
	requestedRegime doslaw.HSTariffRegime,
	detail *doslaw.HsCodeDetail,
) HsLookupDecision {
	if detail == nil {
		return HsLookupDecision{
			Allowed:          false,
			NormalizedHsCode: normalizedCode,
			Warnings:         []string{"nil_hs_detail_response"},
			ErrorCode:        "INVALID_RESPONSE",
		}
	}

	warnings := make([]string, 0)
	effectiveRegime := requestedRegime
	if effectiveRegime == "" && detail.BestFTARegime != nil {
		effectiveRegime = *detail.BestFTARegime
	}
	isFTA := doslaw.IsHsFtaRegime(effectiveRegime)
	effectiveRegimeMatched := effectiveRegime == ""
	rateCount := len(detail.Rates)

	coForm := ""
	for _, rate := range detail.Rates {
		if effectiveRegime != "" && strings.EqualFold(strings.TrimSpace(string(rate.Regime)), string(effectiveRegime)) {
			effectiveRegimeMatched = true
		}
		if isFTA && coForm == "" && rate.COForm != nil && strings.TrimSpace(*rate.COForm) != "" {
			if strings.EqualFold(strings.TrimSpace(string(rate.Regime)), string(effectiveRegime)) {
				coForm = strings.TrimSpace(*rate.COForm)
			}
		}
	}
	if isFTA && coForm == "" && detail.BestFTARegime != nil && detail.BestFTACOForm != nil {
		if strings.EqualFold(strings.TrimSpace(string(*detail.BestFTARegime)), string(effectiveRegime)) {
			coForm = strings.TrimSpace(*detail.BestFTACOForm)
		}
	}

	if !effectiveRegimeMatched {
		warnings = append(warnings, fmt.Sprintf("No statutory tariff rate row found for effective regime '%s'; fail-closed hold requires direct verification with Vietnam Customs.", effectiveRegime))
	} else if rateCount == 0 {
		warnings = append(warnings, "HS tariff response returned zero tariff rate rows; fail-closed hold requires direct verification with Vietnam Customs.")
	}

	if isFTA {
		coSuffix := ""
		if coForm != "" {
			coSuffix = " (" + coForm + ")"
		}
		warnings = append(warnings, fmt.Sprintf("Preferential FTA regime '%s' requires valid Certificate of Origin%s verification before customs declaration.", effectiveRegime, coSuffix))
	}

	rawURL := ""
	if detail.SourceURL != nil {
		rawURL = *detail.SourceURL
	}
	sourceVerified := rawURL != "" && doslaw.IsSafeHsSourceURL(rawURL)
	safeURL := ""
	if sourceVerified {
		safeURL = rawURL
	} else if strings.TrimSpace(rawURL) == "" {
		warnings = append(warnings, "HS tariff response omitted source_url; verify directly with Vietnam Customs.")
	} else {
		warnings = append(warnings, "Blocked unsafe or non-HTTPS HS tariff source_url; verify directly with Vietnam Customs.")
	}

	if detail.SourceDocURI != nil && doslaw.IsConsolidatedLegalDocRef(*detail.SourceDocURI, "") {
		warnings = append(warnings, "HS source_doc_uri references a consolidated text (VBHN); verify operative tariff decree.")
	}

	sourceURLOk := sourceVerified || strings.TrimSpace(rawURL) == ""
	allowed := sourceURLOk && effectiveRegimeMatched && rateCount > 0
	errCode := ""
	if !sourceURLOk {
		errCode = "UNSAFE_HS_SOURCE_URL"
	} else if !effectiveRegimeMatched {
		errCode = "HS_REGIME_RATE_NOT_FOUND"
	} else if rateCount == 0 {
		errCode = "HS_RATES_NOT_FOUND"
	}

	return HsLookupDecision{
		Allowed:                   allowed,
		NormalizedHsCode:          normalizedCode,
		Regime:                    effectiveRegime,
		IsFTARegime:               isFTA,
		FTACOVerificationRequired: isFTA,
		COForm:                    coForm,
		SourceURL:                 safeURL,
		SourceURLVerified:         sourceVerified,
		Warnings:                  warnings,
		ErrorCode:                 errCode,
	}
}

// =========================================================================
// Administrative Procedures (TTHC) Legal-Basis Drift Guard
// =========================================================================

// ProcedureDriftRequest specifies parameters for POST /guard/procedure-drift.
type ProcedureDriftRequest struct {
	CodeOrSlug string `json:"code_or_slug"`
	AsOfDate   string `json:"as_of_date,omitempty"`
}

// ProcedureDriftAlert captures a single flagged legal-basis drift item.
type ProcedureDriftAlert struct {
	DocNumber           string `json:"doc_number,omitempty"`
	DocURI              string `json:"doc_uri,omitempty"`
	Title               string `json:"title,omitempty"`
	EffectivenessStatus string `json:"effectiveness_status,omitempty"`
	DriftSeverity       string `json:"drift_severity"`
	DriftMessage        string `json:"drift_message,omitempty"`
	IsPartiallyRepealed bool   `json:"is_partially_repealed"`
}

// SanitizedProcedureSearchItem represents a TTHC search item after https://dichvucong.gov.vn/ allowlisting.
type SanitizedProcedureSearchItem struct {
	ProcedureCode     string `json:"procedure_code"`
	Slug              string `json:"slug"`
	Name              string `json:"name"`
	SourceURL         string `json:"source_url,omitempty"`
	SourceURLVerified bool   `json:"source_url_verified"`
	HasDriftAlert     bool   `json:"has_drift_alert"`
}

// ProcedureSearchDecision is the fail-closed response returned by POST /guard/procedure-search.
type ProcedureSearchDecision struct {
	Allowed                  bool                           `json:"allowed"`
	Items                    []SanitizedProcedureSearchItem `json:"items"`
	HasAnyDriftAlert         bool                           `json:"has_any_drift_alert"`
	UnverifiedSourceURLCount int                            `json:"unverified_source_url_count"`
	Warnings                 []string                       `json:"warnings"`
	ErrorCode                string                         `json:"error_code,omitempty"`
}

// ProcedureDriftDecision is the fail-closed response returned by POST /guard/procedure-drift.
type ProcedureDriftDecision struct {
	Allowed                 bool                  `json:"allowed"`
	Decision                string                `json:"decision"`
	ProcedureCode           string                `json:"procedure_code,omitempty"`
	SourceURL               string                `json:"source_url,omitempty"`
	SourceURLVerified       bool                  `json:"source_url_verified"`
	HasDriftAlert           bool                  `json:"has_drift_alert"`
	HumanReviewRequired     bool                  `json:"human_review_required"`
	UnlinkedLegalBasisCount int                   `json:"unlinked_legal_basis_count"`
	DriftAlerts             []ProcedureDriftAlert `json:"drift_alerts"`
	Warnings                []string              `json:"warnings"`
	ErrorCode               string                `json:"error_code,omitempty"`
}

func isRecognizedProcedureLevel(lvl doslaw.ProcedureLevel) bool {
	for _, known := range doslaw.ProcedureLevels {
		if lvl == known {
			return true
		}
	}
	return false
}

func isAdverseEffectivenessStatus(status string) bool {
	trimmed := strings.TrimSpace(status)
	if trimmed == "" {
		return false
	}
	return !strings.EqualFold(trimmed, "effective")
}

// HandleProcedureSearch validates TTHC search filters pre-HTTP, calls GET /procedures,
// and enforces the strict https://dichvucong.gov.vn/ URL allowlist on every item.
func (h *LegalGuardHandler) HandleProcedureSearch(w http.ResponseWriter, r *http.Request) {
	var req doslaw.ProcedureSearchParams
	if !h.readBoundedJSON(w, r, &req) {
		return
	}

	if req.Level != "" {
		normalized := doslaw.ProcedureLevel(strings.ToLower(strings.TrimSpace(string(req.Level))))
		if !isRecognizedProcedureLevel(normalized) {
			writeJSON(w, http.StatusBadRequest, ProcedureSearchDecision{
				Allowed:   false,
				Items:     []SanitizedProcedureSearchItem{},
				Warnings:  []string{"Invalid TTHC procedure level; expected ministry, province, or ward. Blocked pre-HTTP."},
				ErrorCode: "INVALID_PROCEDURE_LEVEL",
			})
			return
		}
		req.Level = normalized
	}

	resp, err := h.client.SearchProcedures(r.Context(), &req)
	if err != nil {
		code := "UPSTREAM_ERROR"
		status := http.StatusBadGateway
		var apiErr *doslaw.APIError
		if errors.As(err, &apiErr) {
			if apiErr.Code != "" {
				code = string(apiErr.Code)
			}
		} else if isDoslawClientValidationError(err) {
			code = "INVALID_PROCEDURE_SEARCH_PARAMS"
			status = http.StatusBadRequest
		}
		writeJSON(w, status, ProcedureSearchDecision{
			Allowed:   false,
			Items:     []SanitizedProcedureSearchItem{},
			Warnings:  []string{"TTHC procedure search failed closed: " + err.Error()},
			ErrorCode: code,
		})
		return
	}

	writeJSON(w, http.StatusOK, EvaluateProcedureSearch(resp))
}

// EvaluateProcedureSearch enforces the https://dichvucong.gov.vn/ URL allowlist on search items.
func EvaluateProcedureSearch(resp *doslaw.ProcedureSearchResponse) ProcedureSearchDecision {
	if resp == nil {
		return ProcedureSearchDecision{
			Allowed:   false,
			Items:     []SanitizedProcedureSearchItem{},
			Warnings:  []string{"nil_procedure_search_response"},
			ErrorCode: "INVALID_RESPONSE",
		}
	}
	items := make([]SanitizedProcedureSearchItem, 0, len(resp.Items))
	warnings := make([]string, 0)
	hasAnyDrift := false
	unverifiedCount := 0
	for _, item := range resp.Items {
		safe := doslaw.IsValidDvcqgSourceURL(item.SourceURL)
		safeURL := ""
		if safe {
			safeURL = item.SourceURL
		} else {
			unverifiedCount++
			warnings = append(warnings, fmt.Sprintf("Blocked non-DVCQG source_url (must match %s) for procedure %s.", doslaw.DvcqgSourceURLPrefix, item.ProcedureCode))
		}
		if item.HasDriftAlert {
			hasAnyDrift = true
		}
		items = append(items, SanitizedProcedureSearchItem{
			ProcedureCode:     item.ProcedureCode,
			Slug:              item.Slug,
			Name:              item.Name,
			SourceURL:         safeURL,
			SourceURLVerified: safe,
			HasDriftAlert:     item.HasDriftAlert,
		})
	}
	return ProcedureSearchDecision{
		Allowed:                  true,
		Items:                    items,
		HasAnyDriftAlert:         hasAnyDrift,
		UnverifiedSourceURLCount: unverifiedCount,
		Warnings:                 warnings,
	}
}

// HandleProcedureDrift validates ProcedureCodeOrSlug pre-HTTP, calls GET /procedures/{codeOrSlug},
// enforces https://dichvucong.gov.vn/ allowlisting, and fails closed on legal-basis drift or unlinked bases.
func (h *LegalGuardHandler) HandleProcedureDrift(w http.ResponseWriter, r *http.Request) {
	var req ProcedureDriftRequest
	if !h.readBoundedJSON(w, r, &req) {
		return
	}

	if !doslaw.IsValidProcedureCodeOrSlug(req.CodeOrSlug) {
		writeJSON(w, http.StatusBadRequest, ProcedureDriftDecision{
			Allowed:             false,
			Decision:            "HOLD_INVALID_INPUT",
			HumanReviewRequired: true,
			DriftAlerts:         []ProcedureDriftAlert{},
			Warnings:            []string{"Invalid ProcedureCodeOrSlug; must be 1..200 ASCII [A-Za-z0-9._-] without '..'. Blocked pre-HTTP."},
			ErrorCode:           "INVALID_PROCEDURE_CODE_OR_SLUG",
		})
		return
	}

	trimmedCode := strings.TrimSpace(req.CodeOrSlug)
	var opts *doslaw.GetProcedureOptions
	if strings.TrimSpace(req.AsOfDate) != "" {
		opts = &doslaw.GetProcedureOptions{AsOfDate: strings.TrimSpace(req.AsOfDate)}
	}

	detail, err := h.client.GetProcedure(r.Context(), trimmedCode, opts)
	if err != nil {
		code := "UPSTREAM_ERROR"
		status := http.StatusBadGateway
		decision := "HOLD_ERROR"
		var apiErr *doslaw.APIError
		if errors.As(err, &apiErr) {
			if apiErr.Code != "" {
				code = string(apiErr.Code)
			}
		} else if isDoslawClientValidationError(err) {
			code = "INVALID_PROCEDURE_REQUEST"
			status = http.StatusBadRequest
			decision = "HOLD_INVALID_INPUT"
		}
		writeJSON(w, status, ProcedureDriftDecision{
			Allowed:             false,
			Decision:            decision,
			ProcedureCode:       trimmedCode,
			HumanReviewRequired: true,
			DriftAlerts:         []ProcedureDriftAlert{},
			Warnings:            []string{"TTHC procedure lookup failed closed: " + err.Error()},
			ErrorCode:           code,
		})
		return
	}

	writeJSON(w, http.StatusOK, EvaluateProcedureDrift(trimmedCode, detail))
}

// EvaluateProcedureDrift audits a ProcedureDetail response for https://dichvucong.gov.vn/ URL safety,
// legal-basis drift alerts, VBHN citations, and unlinked legal bases.
func EvaluateProcedureDrift(requestedCode string, detail *doslaw.ProcedureDetail) ProcedureDriftDecision {
	if detail == nil {
		return ProcedureDriftDecision{
			Allowed:             false,
			Decision:            "HOLD_ERROR",
			ProcedureCode:       requestedCode,
			HumanReviewRequired: true,
			DriftAlerts:         []ProcedureDriftAlert{},
			Warnings:            []string{"nil_procedure_detail_response"},
			ErrorCode:           "INVALID_RESPONSE",
		}
	}

	warnings := make([]string, 0)
	procedureCode := strings.TrimSpace(detail.ProcedureCode)
	if procedureCode == "" {
		procedureCode = requestedCode
	}

	sourceVerified := doslaw.IsValidDvcqgSourceURL(detail.SourceURL)
	safeURL := ""
	if sourceVerified {
		safeURL = detail.SourceURL
	} else {
		warnings = append(warnings, fmt.Sprintf("Blocked non-DVCQG source_url; official TTHC source must start with %s", doslaw.DvcqgSourceURLPrefix))
	}

	driftAlerts := make([]ProcedureDriftAlert, 0)
	evaluatedBasisCount := len(detail.LegalBases)
	operativeBasisCount := 0
	unlinkedCount := 0

	for _, basis := range detail.LegalBases {
		docURI := ""
		if basis.DocURI != nil {
			docURI = strings.TrimSpace(*basis.DocURI)
		}
		effectiveness := ""
		if basis.EffectivenessStatus != nil {
			effectiveness = strings.TrimSpace(string(*basis.EffectivenessStatus))
		}
		severity := ""
		if basis.DriftSeverity != nil {
			severity = strings.TrimSpace(string(*basis.DriftSeverity))
		}
		driftMsg := ""
		if basis.DriftMessage != nil {
			driftMsg = strings.TrimSpace(*basis.DriftMessage)
		}

		if docURI == "" || effectiveness == "" {
			unlinkedCount++
		}

		if doslaw.IsConsolidatedLegalDocRef(docURI, basis.DocNumber) {
			label := basis.DocNumber
			if label == "" {
				label = docURI
			}
			warnings = append(warnings, fmt.Sprintf("TTHC legal basis '%s' references consolidated text (VBHN); cite operative statutory act.", label))
		} else {
			operativeBasisCount++
		}

		adverse := isAdverseEffectivenessStatus(effectiveness)
		if basis.DriftAlert || severity != "" || basis.IsPartiallyRepealed || adverse {
			resolvedSeverity := strings.ToLower(severity)
			if resolvedSeverity == "" {
				if basis.IsPartiallyRepealed {
					resolvedSeverity = string(doslaw.ProcedureDriftSeverityPartiallyRepealed)
				} else if adverse {
					resolvedSeverity = strings.ToLower(effectiveness)
				} else {
					resolvedSeverity = string(doslaw.ProcedureDriftSeverityAmended)
				}
			}
			driftAlerts = append(driftAlerts, ProcedureDriftAlert{
				DocNumber:           basis.DocNumber,
				DocURI:              docURI,
				Title:               basis.Title,
				EffectivenessStatus: effectiveness,
				DriftSeverity:       resolvedSeverity,
				DriftMessage:        driftMsg,
				IsPartiallyRepealed: basis.IsPartiallyRepealed,
			})
		}
	}

	if detail.LegalBasisCount > detail.LinkedLegalBasisCount {
		diff := detail.LegalBasisCount - detail.LinkedLegalBasisCount
		if diff > unlinkedCount {
			unlinkedCount = diff
		}
	}
	if detail.LegalBasisCount > evaluatedBasisCount {
		diff := detail.LegalBasisCount - evaluatedBasisCount
		if diff > unlinkedCount {
			unlinkedCount = diff
		}
	}

	noLegalBasesEvaluated := evaluatedBasisCount == 0
	consolidatedOnly := evaluatedBasisCount > 0 && operativeBasisCount == 0
	hasDrift := detail.HasDriftAlert || len(driftAlerts) > 0
	if hasDrift {
		warnings = append(warnings, fmt.Sprintf("TTHC legal-basis drift detected (%d flagged basis item(s)); fail-closed hold requires legal review before filing.", len(driftAlerts)))
	}
	if noLegalBasesEvaluated {
		warnings = append(warnings, "Procedure returned zero verifiable legal_bases entries; fail-closed hold requires manual legal verification.")
	}
	if consolidatedOnly {
		warnings = append(warnings, "Procedure legal_bases contain only consolidated VBHN references without an operative statutory act; fail-closed hold required.")
	}
	if unlinkedCount > 0 {
		warnings = append(warnings, fmt.Sprintf("Procedure has %d unlinked/unverified legal basis document(s); fail-closed human review required.", unlinkedCount))
	}

	humanReview := hasDrift || !sourceVerified || noLegalBasesEvaluated || consolidatedOnly || unlinkedCount > 0
	allowed := !humanReview

	decision := "ALLOW_WITH_PORTAL_VERIFICATION"
	errCode := ""
	switch {
	case hasDrift:
		decision = "HOLD_DRIFT_DETECTED"
		errCode = "TTHC_LEGAL_BASIS_DRIFT"
	case !sourceVerified:
		decision = "HOLD_UNVERIFIED_SOURCE"
		errCode = "UNVERIFIED_DVCQG_SOURCE_URL"
	case noLegalBasesEvaluated:
		decision = "HOLD_NO_LEGAL_BASIS"
		errCode = "NO_VERIFIED_TTHC_LEGAL_BASIS"
	case consolidatedOnly:
		decision = "HOLD_CONSOLIDATED_BASIS_ONLY"
		errCode = "TTHC_CONSOLIDATED_VBHN_ONLY"
	case unlinkedCount > 0:
		decision = "HOLD_UNLINKED_LEGAL_BASIS"
		errCode = "UNLINKED_TTHC_LEGAL_BASIS"
	}

	return ProcedureDriftDecision{
		Allowed:                 allowed,
		Decision:                decision,
		ProcedureCode:           procedureCode,
		SourceURL:               safeURL,
		SourceURLVerified:       sourceVerified,
		HasDriftAlert:           hasDrift,
		HumanReviewRequired:     humanReview,
		UnlinkedLegalBasisCount: unlinkedCount,
		DriftAlerts:             driftAlerts,
		Warnings:                warnings,
		ErrorCode:               errCode,
	}
}
