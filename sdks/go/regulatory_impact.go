package doslaw

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"unicode/utf8"
)

const (
	minLegalURIRunes           = 8
	maxLegalURIRunes           = 256
	maxRegulatoryImpactDomains = 20
)

// RegulatoryImpactLevel classifies the overall before-vs-after regulatory impact severity.
type RegulatoryImpactLevel string

const (
	RegulatoryImpactLevelNone     RegulatoryImpactLevel = "none"
	RegulatoryImpactLevelLow      RegulatoryImpactLevel = "low"
	RegulatoryImpactLevelMedium   RegulatoryImpactLevel = "medium"
	RegulatoryImpactLevelHigh     RegulatoryImpactLevel = "high"
	RegulatoryImpactLevelCritical RegulatoryImpactLevel = "critical"
)

// RegulatoryImpactLevels lists all 5 canonical RegulatoryImpactLevel values.
var RegulatoryImpactLevels = []RegulatoryImpactLevel{
	RegulatoryImpactLevelNone,
	RegulatoryImpactLevelLow,
	RegulatoryImpactLevelMedium,
	RegulatoryImpactLevelHigh,
	RegulatoryImpactLevelCritical,
}

// RegulatoryImpactBasis explains what drove the regulatory impact assessment result.
type RegulatoryImpactBasis string

const (
	RegulatoryImpactBasisMappedObligations  RegulatoryImpactBasis = "mapped_obligations"
	RegulatoryImpactBasisUnmappedTextChange RegulatoryImpactBasis = "unmapped_text_change"
	RegulatoryImpactBasisNoChange           RegulatoryImpactBasis = "no_change"
)

// RegulatoryImpactBases lists all 3 canonical RegulatoryImpactBasis values.
var RegulatoryImpactBases = []RegulatoryImpactBasis{
	RegulatoryImpactBasisMappedObligations,
	RegulatoryImpactBasisUnmappedTextChange,
	RegulatoryImpactBasisNoChange,
}

// OperativeAmendingAct identifies an underlying operative amending act that modified
// provisions between date_a and date_b (particularly when comparing consolidated VBHN texts).
type OperativeAmendingAct struct {
	DocURI           string   `json:"doc_uri"`
	DocNumber        *string  `json:"doc_number,omitempty"`
	EffectiveDate    *string  `json:"effective_date,omitempty"`
	RelationType     string   `json:"relation_type"`
	AffectedNodeURIs []string `json:"affected_node_uris"`
}

var (
	entityTypeSet = map[EntityType]struct{}{
		EntityTypeSME:        {},
		EntityTypeHKD:        {},
		EntityTypeLLC:        {},
		EntityTypeJSC:        {},
		EntityTypeFDI:        {},
		EntityTypeIndividual: {},
		EntityTypeOther:      {},
	}

	taxMethodSet = map[TaxMethod]struct{}{
		TaxMethodDeduction:   {},
		TaxMethodDirect:      {},
		TaxMethodPresumptive: {},
	}
)

// ObligationSnapshot represents a point-in-time human-approved compliance obligation snapshot.
type ObligationSnapshot = ComplianceObligation

// ModifiedObligationDelta captures a compliance obligation whose terms changed between date_a and date_b.
type ModifiedObligationDelta struct {
	RuleCode      string             `json:"rule_code"`
	Domain        string             `json:"domain"`
	Title         string             `json:"title"`
	Before        ObligationSnapshot `json:"before"`
	After         ObligationSnapshot `json:"after"`
	ChangedFields []string           `json:"changed_fields"`
	ChangeSummary string             `json:"change_summary"`
}

// RegulatoryImpactDiffSummary summarizes the clause-level legal text diff between date_a and date_b.
type RegulatoryImpactDiffSummary struct {
	NodeURI                         string                 `json:"node_uri"`
	VersionAID                      *string                `json:"version_a_id"`
	VersionBID                      *string                `json:"version_b_id"`
	Changed                         bool                   `json:"changed"`
	AddedHunks                      int                    `json:"added_hunks"`
	DeletedHunks                    int                    `json:"deleted_hunks"`
	ReplacedHunks                   int                    `json:"replaced_hunks"`
	AmendingDocNumber               *string                `json:"amending_doc_number,omitempty"`
	AmendingDocURI                  *string                `json:"amending_doc_uri,omitempty"`
	AmendmentEffectiveDate          *string                `json:"amendment_effective_date,omitempty"`
	OperativeAmendingActs           []OperativeAmendingAct `json:"operative_amending_acts,omitempty"`
	ConsolidatedSourceDocNumber     *string                `json:"consolidated_source_doc_number,omitempty"`
	ConsolidatedSourceDocURI        *string                `json:"consolidated_source_doc_uri,omitempty"`
	ConsolidatedSourceEffectiveDate *string                `json:"consolidated_source_effective_date,omitempty"`
}

// AssessRegulatoryImpactRequest specifies parameters for POST /compliance/impact
// and the assess_regulatory_impact MCP tool.
type AssessRegulatoryImpactRequest struct {
	NodeURI         string         `json:"node_uri,omitempty"`
	DocURI          string         `json:"doc_uri,omitempty"`
	DateA           string         `json:"date_a"`
	DateB           string         `json:"date_b"`
	EntityProfile   *EntityProfile `json:"entity_profile,omitempty"`
	EntityProfileID string         `json:"entity_profile_id,omitempty"`
	ProjectID       string         `json:"project_id,omitempty"`
	Domains         []string       `json:"domains,omitempty"`
}

// AssessRegulatoryImpactResponse is the deterministic before-vs-after regulatory impact delta
// returned by POST /compliance/impact and the assess_regulatory_impact MCP tool.
type AssessRegulatoryImpactResponse struct {
	TargetURI           string                      `json:"target_uri"`
	DateA               string                      `json:"date_a"`
	DateB               string                      `json:"date_b"`
	ImpactLevel         RegulatoryImpactLevel       `json:"impact_level"`
	ImpactBasis         RegulatoryImpactBasis       `json:"impact_basis,omitempty"`
	AddedObligations    []ObligationSnapshot        `json:"added_obligations"`
	ModifiedObligations []ModifiedObligationDelta   `json:"modified_obligations"`
	RemovedObligations  []ObligationSnapshot        `json:"removed_obligations"`
	AffectedRuleCodes   []string                    `json:"affected_rule_codes"`
	ActionItems         []string                    `json:"action_items"`
	TransitionNotes     []string                    `json:"transition_notes"`
	DiffSummary         RegulatoryImpactDiffSummary `json:"diff_summary"`
	SourceVersionIDs    []string                    `json:"source_version_ids"`
	HumanReviewRequired bool                        `json:"human_review_required"`
	Warnings            []string                    `json:"warnings"`
}

func buildAssessRegulatoryImpactPayload(req *AssessRegulatoryImpactRequest) (*AssessRegulatoryImpactRequest, error) {
	if req == nil {
		return nil, errors.New("doslaw: AssessRegulatoryImpact requires a non-nil request")
	}

	cleanNodeURI := strings.TrimSpace(req.NodeURI)
	cleanDocURI := strings.TrimSpace(req.DocURI)
	if cleanNodeURI == "" && cleanDocURI == "" {
		return nil, errors.New("doslaw: AssessRegulatoryImpact requires either NodeURI or DocURI")
	}
	if cleanNodeURI != "" {
		if n := utf8.RuneCountInString(cleanNodeURI); n < minLegalURIRunes || n > maxLegalURIRunes {
			return nil, fmt.Errorf("doslaw: NodeURI must be between %d and %d characters", minLegalURIRunes, maxLegalURIRunes)
		}
	}
	if cleanDocURI != "" {
		if n := utf8.RuneCountInString(cleanDocURI); n < minLegalURIRunes || n > maxLegalURIRunes {
			return nil, fmt.Errorf("doslaw: DocURI must be between %d and %d characters", minLegalURIRunes, maxLegalURIRunes)
		}
	}

	dateA, err := validateISODate(req.DateA, "DateA")
	if err != nil {
		return nil, err
	}
	dateB, err := validateISODate(req.DateB, "DateB")
	if err != nil {
		return nil, err
	}
	if dateA > dateB {
		return nil, fmt.Errorf("doslaw: DateA (%s) must be less than or equal to DateB (%s)", dateA, dateB)
	}

	cleanEntityProfileID := strings.TrimSpace(req.EntityProfileID)
	cleanProjectID := strings.TrimSpace(req.ProjectID)
	if req.EntityProfile == nil && cleanEntityProfileID == "" && cleanProjectID == "" {
		return nil, errors.New("doslaw: AssessRegulatoryImpact requires EntityProfile, EntityProfileID, or ProjectID")
	}
	if cleanEntityProfileID != "" && !webhookUUIDPattern.MatchString(cleanEntityProfileID) {
		return nil, fmt.Errorf("doslaw: EntityProfileID must be a valid UUID, got %q", req.EntityProfileID)
	}
	if cleanProjectID != "" && !webhookUUIDPattern.MatchString(cleanProjectID) {
		return nil, fmt.Errorf("doslaw: ProjectID must be a valid UUID, got %q", req.ProjectID)
	}

	var cleanProfile *EntityProfile
	if req.EntityProfile != nil {
		cleanEntityType := EntityType(strings.TrimSpace(string(req.EntityProfile.EntityType)))
		if _, ok := entityTypeSet[cleanEntityType]; !ok {
			return nil, fmt.Errorf("doslaw: invalid entity_type %q", req.EntityProfile.EntityType)
		}
		cleanTaxMethod := TaxMethod(strings.TrimSpace(string(req.EntityProfile.TaxMethod)))
		if cleanTaxMethod != "" {
			if _, ok := taxMethodSet[cleanTaxMethod]; !ok {
				return nil, fmt.Errorf("doslaw: invalid tax_method %q", req.EntityProfile.TaxMethod)
			}
		}
		if req.EntityProfile.AnnualRevenueVND != nil && *req.EntityProfile.AnnualRevenueVND < 0 {
			return nil, errors.New("doslaw: EntityProfile.AnnualRevenueVND must be non-negative")
		}
		if req.EntityProfile.EmployeeCount != nil && *req.EntityProfile.EmployeeCount < 0 {
			return nil, errors.New("doslaw: EntityProfile.EmployeeCount must be non-negative")
		}
		cleanProfile = &EntityProfile{
			EntityType:       cleanEntityType,
			IndustryCode:     strings.TrimSpace(req.EntityProfile.IndustryCode),
			AnnualRevenueVND: req.EntityProfile.AnnualRevenueVND,
			EmployeeCount:    req.EntityProfile.EmployeeCount,
			RegionCode:       strings.TrimSpace(req.EntityProfile.RegionCode),
			TaxMethod:        cleanTaxMethod,
		}
	}

	var cleanDomains []string
	if len(req.Domains) > 0 {
		if len(req.Domains) > maxRegulatoryImpactDomains {
			return nil, fmt.Errorf("doslaw: Domains accepts at most %d items", maxRegulatoryImpactDomains)
		}
		cleanDomains = make([]string, len(req.Domains))
		for i, d := range req.Domains {
			trimmed := strings.TrimSpace(d)
			if trimmed == "" {
				return nil, fmt.Errorf("doslaw: Domains[%d] must not be empty", i)
			}
			cleanDomains[i] = trimmed
		}
	}

	return &AssessRegulatoryImpactRequest{
		NodeURI:         cleanNodeURI,
		DocURI:          cleanDocURI,
		DateA:           dateA,
		DateB:           dateB,
		EntityProfile:   cleanProfile,
		EntityProfileID: cleanEntityProfileID,
		ProjectID:       cleanProjectID,
		Domains:         cleanDomains,
	}, nil
}

// AssessRegulatoryImpact calls POST /compliance/impact to run a deterministic before-vs-after
// regulatory impact assessment correlating legal diffs with human-approved compliance obligations.
func (c *Client) AssessRegulatoryImpact(ctx context.Context, req *AssessRegulatoryImpactRequest) (*AssessRegulatoryImpactResponse, error) {
	payload, err := buildAssessRegulatoryImpactPayload(req)
	if err != nil {
		return nil, err
	}
	var out AssessRegulatoryImpactResponse
	if err := c.doRequest(ctx, http.MethodPost, "/compliance/impact", nil, payload, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}
