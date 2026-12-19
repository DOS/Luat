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
