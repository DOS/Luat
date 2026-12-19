package doslaw

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func sampleAssessRegulatoryImpactResponse() map[string]any {
	return map[string]any{
		"target_uri":   "vn/nd/2020/123-nd-cp/art-10/cl-2",
		"date_a":       "2025-01-01",
		"date_b":       "2026-07-01",
		"impact_level": "high",
		"added_obligations": []map[string]any{
			{
				"rule_id":            "01950000-0000-7000-8000-000000000101",
				"rule_code":          "EINVOICE_POS_2026",
				"domain":             "tax",
				"title":              "POS e-invoice mandatory registration",
				"due_date":           "2026-07-31",
				"status":             "human_approved",
				"source_version_ids": []string{"01950000-0000-7000-8000-000000000201"},
				"details_jsonb":      map[string]any{"threshold_vnd": 1000000000},
			},
		},
		"modified_obligations": []map[string]any{
			{
				"rule_code": "VAT_FILING_MONTHLY",
				"domain":    "tax",
				"title":     "Monthly VAT declaration deadline",
				"before": map[string]any{
					"rule_id":            "01950000-0000-7000-8000-000000000102",
					"rule_code":          "VAT_FILING_MONTHLY",
					"domain":             "tax",
					"title":              "Monthly VAT declaration deadline",
					"due_date":           "2025-02-20",
					"status":             "human_approved",
					"source_version_ids": []string{"01950000-0000-7000-8000-000000000202"},
					"details_jsonb":      map[string]any{"day_of_month": 20},
				},
				"after": map[string]any{
					"rule_id":            "01950000-0000-7000-8000-000000000103",
					"rule_code":          "VAT_FILING_MONTHLY",
					"domain":             "tax",
					"title":              "Monthly VAT declaration deadline",
					"due_date":           "2026-07-15",
					"status":             "human_approved",
					"source_version_ids": []string{"01950000-0000-7000-8000-000000000203"},
					"details_jsonb":      map[string]any{"day_of_month": 15},
				},
				"changed_fields": []string{"due_date", "details_jsonb.day_of_month"},
				"change_summary": "Filing deadline moved from day 20 to day 15 of the following month.",
			},
		},
		"removed_obligations": []map[string]any{
			{
				"rule_id":            "01950000-0000-7000-8000-000000000104",
				"rule_code":          "PAPER_INVOICE_LEGACY",
				"domain":             "tax",
				"title":              "Legacy paper invoice quarterly report",
				"due_date":           nil,
				"status":             "human_approved",
				"source_version_ids": []string{"01950000-0000-7000-8000-000000000204"},
				"details_jsonb":      map[string]any{"repealed": true},
			},
		},
		"affected_rule_codes": []string{"EINVOICE_POS_2026", "VAT_FILING_MONTHLY", "PAPER_INVOICE_LEGACY"},
		"action_items":        []string{"Register POS cash register e-invoice connection before 2026-07-31."},
		"transition_notes":    []string{"Grace period applies to legacy paper invoices issued prior to 2026-07-01."},
		"diff_summary": map[string]any{
			"node_uri":                 "vn/nd/2020/123-nd-cp/art-10/cl-2",
			"version_a_id":             "01950000-0000-7000-8000-000000000202",
			"version_b_id":             "01950000-0000-7000-8000-000000000203",
			"changed":                  true,
			"added_hunks":              1,
			"deleted_hunks":            0,
			"replaced_hunks":           2,
			"amending_doc_number":      "70/2025/ND-CP",
			"amending_doc_uri":         "vn/nd/2025/70-nd-cp",
			"amendment_effective_date": "2026-07-01",
		},
		"source_version_ids": []string{
			"01950000-0000-7000-8000-000000000201",
			"01950000-0000-7000-8000-000000000202",
			"01950000-0000-7000-8000-000000000203",
		},
		"human_review_required": true,
		"warnings":              []string{},
	}
}

func TestRegulatoryImpactLevels(t *testing.T) {
	want := []RegulatoryImpactLevel{
		RegulatoryImpactLevelNone,
		RegulatoryImpactLevelLow,
		RegulatoryImpactLevelMedium,
		RegulatoryImpactLevelHigh,
		RegulatoryImpactLevelCritical,
	}
	if len(RegulatoryImpactLevels) != len(want) {
		t.Fatalf("len(RegulatoryImpactLevels) = %d, want %d", len(RegulatoryImpactLevels), len(want))
	}
	for i, w := range want {
		if RegulatoryImpactLevels[i] != w {
			t.Errorf("RegulatoryImpactLevels[%d] = %q, want %q", i, RegulatoryImpactLevels[i], w)
		}
	}
}

func TestRegulatoryImpactBases(t *testing.T) {
	want := []RegulatoryImpactBasis{
		RegulatoryImpactBasisMappedObligations,
		RegulatoryImpactBasisUnmappedTextChange,
		RegulatoryImpactBasisNoChange,
	}
	if len(RegulatoryImpactBases) != len(want) {
		t.Fatalf("len(RegulatoryImpactBases) = %d, want %d", len(RegulatoryImpactBases), len(want))
	}
	for i, w := range want {
		if RegulatoryImpactBases[i] != w {
			t.Errorf("RegulatoryImpactBases[%d] = %q, want %q", i, RegulatoryImpactBases[i], w)
		}
	}
}

func TestAssessRegulatoryImpactWith11148Fields(t *testing.T) {
	payload := sampleAssessRegulatoryImpactResponse()
	payload["impact_basis"] = "unmapped_text_change"
	diffSummary := payload["diff_summary"].(map[string]any)
	diffSummary["operative_amending_acts"] = []map[string]any{
		{
			"doc_uri":            "vn/nd/2025/70-2025-nd-cp",
			"doc_number":         "70/2025/NĐ-CP",
			"effective_date":     "2025-06-01",
			"relation_type":      "amends",
			"affected_node_uris": []string{"vn/nd/2020/123-nd-cp/art-10/cl-2"},
		},
		{
			"doc_uri":            "vn/luat/2024/56-2024-qh15",
			"doc_number":         nil,
			"effective_date":     nil,
			"relation_type":      "partially_repeals",
			"affected_node_uris": []string{},
		},
	}
	diffSummary["consolidated_source_doc_number"] = "01/VBHN-BTC"
	diffSummary["consolidated_source_doc_uri"] = "vn/vbhn/2025/01-vbhn-btc"
	diffSummary["consolidated_source_effective_date"] = "2025-06-15"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(payload)
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_test", WithBaseURL(srv.URL+"/v1/law"), WithHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}

	res, err := client.AssessRegulatoryImpact(context.Background(), &AssessRegulatoryImpactRequest{
		NodeURI:       "vn/nd/2020/123-nd-cp/art-10/cl-2",
		DateA:         "2025-01-01",
		DateB:         "2026-07-01",
		EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
	})
	if err != nil {
		t.Fatalf("AssessRegulatoryImpact failed: %v", err)
	}

	if res.ImpactBasis != RegulatoryImpactBasisUnmappedTextChange {
		t.Errorf("ImpactBasis = %q, want unmapped_text_change", res.ImpactBasis)
	}
	if len(res.DiffSummary.OperativeAmendingActs) != 2 {
		t.Fatalf("len(OperativeAmendingActs) = %d, want 2", len(res.DiffSummary.OperativeAmendingActs))
	}
	first := res.DiffSummary.OperativeAmendingActs[0]
	if first.DocURI != "vn/nd/2025/70-2025-nd-cp" ||
		first.DocNumber == nil || *first.DocNumber != "70/2025/NĐ-CP" ||
		first.EffectiveDate == nil || *first.EffectiveDate != "2025-06-01" ||
		first.RelationType != "amends" ||
		len(first.AffectedNodeURIs) != 1 || first.AffectedNodeURIs[0] != "vn/nd/2020/123-nd-cp/art-10/cl-2" {
		t.Errorf("unexpected OperativeAmendingActs[0]: %+v", first)
	}
	second := res.DiffSummary.OperativeAmendingActs[1]
	if second.DocURI != "vn/luat/2024/56-2024-qh15" || second.DocNumber != nil || second.EffectiveDate != nil || second.RelationType != "partially_repeals" {
		t.Errorf("unexpected OperativeAmendingActs[1]: %+v", second)
	}
	if res.DiffSummary.ConsolidatedSourceDocNumber == nil || *res.DiffSummary.ConsolidatedSourceDocNumber != "01/VBHN-BTC" {
		t.Errorf("unexpected ConsolidatedSourceDocNumber: %+v", res.DiffSummary.ConsolidatedSourceDocNumber)
	}
	if res.DiffSummary.ConsolidatedSourceDocURI == nil || *res.DiffSummary.ConsolidatedSourceDocURI != "vn/vbhn/2025/01-vbhn-btc" {
		t.Errorf("unexpected ConsolidatedSourceDocURI: %+v", res.DiffSummary.ConsolidatedSourceDocURI)
	}
	if res.DiffSummary.ConsolidatedSourceEffectiveDate == nil || *res.DiffSummary.ConsolidatedSourceEffectiveDate != "2025-06-15" {
		t.Errorf("unexpected ConsolidatedSourceEffectiveDate: %+v", res.DiffSummary.ConsolidatedSourceEffectiveDate)
	}
}

func TestAssessRegulatoryImpactREST(t *testing.T) {
	var capturedPath string
	var capturedMethod string
	var capturedBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capturedPath = r.URL.Path
		capturedMethod = r.Method
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &capturedBody)

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(sampleAssessRegulatoryImpactResponse())
	}))
	defer srv.Close()

	client, err := NewClient(
		"dos_sk_test",
		WithBaseURL(srv.URL+"/v1/law"),
		WithHTTPClient(srv.Client()),
	)
	if err != nil {
		t.Fatal(err)
	}

	rev := 5000000000.0
	emps := 25
	res, err := client.AssessRegulatoryImpact(context.Background(), &AssessRegulatoryImpactRequest{
		NodeURI: "  vn/nd/2020/123-nd-cp/art-10/cl-2  ",
		DateA:   "2025-01-01",
		DateB:   "2026-07-01",
		EntityProfile: &EntityProfile{
			EntityType:       EntityTypeSME,
			IndustryCode:     " 6201 ",
			AnnualRevenueVND: &rev,
			EmployeeCount:    &emps,
			RegionCode:       " ha-noi ",
			TaxMethod:        TaxMethodDeduction,
		},
		Domains: []string{" tax ", "einvoice"},
	})
	if err != nil {
		t.Fatalf("AssessRegulatoryImpact failed: %v", err)
	}

	if capturedMethod != http.MethodPost {
		t.Errorf("method = %s, want POST", capturedMethod)
	}
	if capturedPath != "/v1/law/compliance/impact" {
		t.Errorf("path = %s, want /v1/law/compliance/impact", capturedPath)
	}
	if capturedBody["node_uri"] != "vn/nd/2020/123-nd-cp/art-10/cl-2" {
		t.Errorf("node_uri = %v, want trimmed canonical URI", capturedBody["node_uri"])
	}
	if _, hasDocURI := capturedBody["doc_uri"]; hasDocURI {
		t.Errorf("doc_uri should be omitted when empty")
	}

	if res.ImpactLevel != RegulatoryImpactLevelHigh {
		t.Errorf("ImpactLevel = %q, want high", res.ImpactLevel)
	}
	if !res.HumanReviewRequired {
		t.Errorf("HumanReviewRequired = false, want true")
	}
	if len(res.AddedObligations) != 1 || res.AddedObligations[0].RuleCode != "EINVOICE_POS_2026" {
		t.Errorf("unexpected AddedObligations: %+v", res.AddedObligations)
	}
	if len(res.ModifiedObligations) != 1 || res.ModifiedObligations[0].Before.RuleCode != "VAT_FILING_MONTHLY" {
		t.Errorf("unexpected ModifiedObligations: %+v", res.ModifiedObligations)
	}
	if len(res.RemovedObligations) != 1 || res.RemovedObligations[0].DueDate != nil {
		t.Errorf("unexpected RemovedObligations: %+v", res.RemovedObligations)
	}
	if !res.DiffSummary.Changed || res.DiffSummary.ReplacedHunks != 2 {
		t.Errorf("unexpected DiffSummary: %+v", res.DiffSummary)
	}
	if res.DiffSummary.AmendingDocNumber == nil || *res.DiffSummary.AmendingDocNumber != "70/2025/ND-CP" {
		t.Errorf("unexpected AmendingDocNumber: %+v", res.DiffSummary.AmendingDocNumber)
	}
}

func TestAssessRegulatoryImpactRESTWithDocURIAndProjectIDAndEqualDates(t *testing.T) {
	var capturedBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &capturedBody)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(sampleAssessRegulatoryImpactResponse())
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_test", WithBaseURL(srv.URL+"/v1/law"), WithHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}

	_, err = client.AssessRegulatoryImpact(context.Background(), &AssessRegulatoryImpactRequest{
		DocURI:    "vn/nd/2020/123-nd-cp",
		DateA:     "2026-07-01",
		DateB:     "2026-07-01",
		ProjectID: "01950000-0000-7000-8000-000000000999",
	})
	if err != nil {
		t.Fatalf("expected equal dates + DocURI + ProjectID to succeed, got %v", err)
	}
	if capturedBody["doc_uri"] != "vn/nd/2020/123-nd-cp" {
		t.Errorf("doc_uri = %v", capturedBody["doc_uri"])
	}
	if capturedBody["project_id"] != "01950000-0000-7000-8000-000000000999" {
		t.Errorf("project_id = %v", capturedBody["project_id"])
	}
}

func TestAssessRegulatoryImpactRetryableOn503(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(sampleAssessRegulatoryImpactResponse())
	}))
	defer srv.Close()

	client, err := NewClient(
		"dos_sk_test",
		WithBaseURL(srv.URL+"/v1/law"),
		WithHTTPClient(srv.Client()),
		WithMaxRetries(1),
		WithRetryDelays(time.Millisecond, 5*time.Millisecond),
	)
	if err != nil {
		t.Fatal(err)
	}

	res, err := client.AssessRegulatoryImpact(context.Background(), &AssessRegulatoryImpactRequest{
		DocURI:          "vn/nd/2020/123-nd-cp",
		DateA:           "2025-01-01",
		DateB:           "2026-07-01",
		EntityProfileID: "01950000-0000-7000-8000-000000000888",
	})
	if err != nil {
		t.Fatalf("expected retry to succeed, got %v", err)
	}
	if calls.Load() != 2 {
		t.Errorf("calls = %d, want 2", calls.Load())
	}
	if res.ImpactLevel != RegulatoryImpactLevelHigh {
		t.Errorf("ImpactLevel = %q, want high", res.ImpactLevel)
	}
}

func TestAssessRegulatoryImpactMCP(t *testing.T) {
	var capturedTool string
	var capturedArgs map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		params, _ := body["params"].(map[string]any)
		capturedTool, _ = params["name"].(string)
		capturedArgs, _ = params["arguments"].(map[string]any)

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      body["id"],
			"result": map[string]any{
				"content":           []map[string]any{{"type": "text", "text": "ok"}},
				"structuredContent": sampleAssessRegulatoryImpactResponse(),
				"isError":           false,
			},
		})
	}))
	defer srv.Close()

	mcp, err := NewMCPClient("dos_sk_test", WithMCPEndpoint(srv.URL), WithMCPHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}

	res, err := mcp.AssessRegulatoryImpact(context.Background(), &AssessRegulatoryImpactRequest{
		NodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
		DateA:   "2025-01-01",
		DateB:   "2026-07-01",
		EntityProfile: &EntityProfile{
			EntityType: EntityTypeSME,
		},
	})
	if err != nil {
		t.Fatalf("MCP AssessRegulatoryImpact failed: %v", err)
	}
	if capturedTool != "assess_regulatory_impact" {
		t.Errorf("tool = %q, want assess_regulatory_impact", capturedTool)
	}
	if capturedArgs["date_a"] != "2025-01-01" || capturedArgs["date_b"] != "2026-07-01" {
		t.Errorf("unexpected args: %+v", capturedArgs)
	}

	var decoded AssessRegulatoryImpactResponse
	if err := res.UnmarshalStructured(&decoded); err != nil {
		t.Fatalf("UnmarshalStructured failed: %v", err)
	}
	if decoded.ImpactLevel != RegulatoryImpactLevelHigh || !decoded.HumanReviewRequired {
		t.Errorf("unexpected decoded response: %+v", decoded)
	}
}

func TestAssessRegulatoryImpactValidation(t *testing.T) {
	negRev := -1.0
	negEmp := -5
	tooManyDomains := make([]string, 21)
	for i := range tooManyDomains {
		tooManyDomains[i] = "tax"
	}

	cases := []struct {
		name string
		req  *AssessRegulatoryImpactRequest
	}{
		{
			name: "nil request",
			req:  nil,
		},
		{
			name: "missing node_uri and doc_uri",
			req: &AssessRegulatoryImpactRequest{
				DateA:         "2025-01-01",
				DateB:         "2026-07-01",
				EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
			},
		},
		{
			name: "node_uri too short",
			req: &AssessRegulatoryImpactRequest{
				NodeURI:       "vn/nd/1",
				DateA:         "2025-01-01",
				DateB:         "2026-07-01",
				EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
			},
		},
		{
			name: "doc_uri too long",
			req: &AssessRegulatoryImpactRequest{
				DocURI:        "vn/nd/2020/" + strings.Repeat("a", 250),
				DateA:         "2025-01-01",
				DateB:         "2026-07-01",
				EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
			},
		},
		{
			name: "invalid date_a format",
			req: &AssessRegulatoryImpactRequest{
				DocURI:        "vn/nd/2020/123-nd-cp",
				DateA:         "2025/01/01",
				DateB:         "2026-07-01",
				EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
			},
		},
		{
			name: "invalid calendar date_b",
			req: &AssessRegulatoryImpactRequest{
				DocURI:        "vn/nd/2020/123-nd-cp",
				DateA:         "2025-01-01",
				DateB:         "2026-02-30",
				EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
			},
		},
		{
			name: "date_a greater than date_b",
			req: &AssessRegulatoryImpactRequest{
				DocURI:        "vn/nd/2020/123-nd-cp",
				DateA:         "2026-07-02",
				DateB:         "2026-07-01",
				EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
			},
		},
		{
			name: "missing entity_profile, entity_profile_id, and project_id",
			req: &AssessRegulatoryImpactRequest{
				DocURI: "vn/nd/2020/123-nd-cp",
				DateA:  "2025-01-01",
				DateB:  "2026-07-01",
			},
		},
		{
			name: "invalid entity_profile_id uuid",
			req: &AssessRegulatoryImpactRequest{
				DocURI:          "vn/nd/2020/123-nd-cp",
				DateA:           "2025-01-01",
				DateB:           "2026-07-01",
				EntityProfileID: "not-a-uuid",
			},
		},
		{
			name: "invalid project_id uuid",
			req: &AssessRegulatoryImpactRequest{
				DocURI:    "vn/nd/2020/123-nd-cp",
				DateA:     "2025-01-01",
				DateB:     "2026-07-01",
				ProjectID: "12345",
			},
		},
		{
			name: "invalid entity_type",
			req: &AssessRegulatoryImpactRequest{
				DocURI:        "vn/nd/2020/123-nd-cp",
				DateA:         "2025-01-01",
				DateB:         "2026-07-01",
				EntityProfile: &EntityProfile{EntityType: EntityType("unknown")},
			},
		},
		{
			name: "invalid tax_method",
			req: &AssessRegulatoryImpactRequest{
				DocURI: "vn/nd/2020/123-nd-cp",
				DateA:  "2025-01-01",
				DateB:  "2026-07-01",
				EntityProfile: &EntityProfile{
					EntityType: EntityTypeSME,
					TaxMethod:  TaxMethod("invalid"),
				},
			},
		},
		{
			name: "negative annual_revenue_vnd",
			req: &AssessRegulatoryImpactRequest{
				DocURI: "vn/nd/2020/123-nd-cp",
				DateA:  "2025-01-01",
				DateB:  "2026-07-01",
				EntityProfile: &EntityProfile{
					EntityType:       EntityTypeSME,
					AnnualRevenueVND: &negRev,
				},
			},
		},
		{
			name: "negative employee_count",
			req: &AssessRegulatoryImpactRequest{
				DocURI: "vn/nd/2020/123-nd-cp",
				DateA:  "2025-01-01",
				DateB:  "2026-07-01",
				EntityProfile: &EntityProfile{
					EntityType:    EntityTypeSME,
					EmployeeCount: &negEmp,
				},
			},
		},
		{
			name: "too many domains",
			req: &AssessRegulatoryImpactRequest{
				DocURI:        "vn/nd/2020/123-nd-cp",
				DateA:         "2025-01-01",
				DateB:         "2026-07-01",
				EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
				Domains:       tooManyDomains,
			},
		},
		{
			name: "blank domain entry",
			req: &AssessRegulatoryImpactRequest{
				DocURI:        "vn/nd/2020/123-nd-cp",
				DateA:         "2025-01-01",
				DateB:         "2026-07-01",
				EntityProfile: &EntityProfile{EntityType: EntityTypeSME},
				Domains:       []string{"tax", "   "},
			},
		},
	}

	var networkHits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		networkHits.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_test", WithBaseURL(srv.URL+"/v1/law"), WithHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}
	mcp, err := NewMCPClient("dos_sk_test", WithMCPEndpoint(srv.URL), WithMCPHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := client.AssessRegulatoryImpact(context.Background(), tc.req); err == nil {
				t.Errorf("REST AssessRegulatoryImpact(%s): expected error, got nil", tc.name)
			}
			if _, err := mcp.AssessRegulatoryImpact(context.Background(), tc.req); err == nil {
				t.Errorf("MCP AssessRegulatoryImpact(%s): expected error, got nil", tc.name)
			}
		})
	}
	if networkHits.Load() != 0 {
		t.Errorf("expected 0 HTTP requests on validation failures, got %d", networkHits.Load())
	}
}
