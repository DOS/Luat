package doslaw

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestMCPCheckPitBhxh2026AndValidation(t *testing.T) {
	var capturedTool string
	var capturedArgs map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var rpcReq struct {
			ID     int64 `json:"id"`
			Params struct {
				Name      string         `json:"name"`
				Arguments map[string]any `json:"arguments"`
			} `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&rpcReq); err != nil {
			t.Fatalf("decode rpc request: %v", err)
		}
		capturedTool = rpcReq.Params.Name
		capturedArgs = rpcReq.Params.Arguments

		asOf, _ := rpcReq.Params.Arguments["as_of_date"].(string)
		gross, _ := rpcReq.Params.Arguments["gross_salary_vnd"].(float64)
		workerType, _ := rpcReq.Params.Arguments["worker_type"].(string)
		residency, _ := rpcReq.Params.Arguments["tax_residency"].(string)
		commitment, _ := rpcReq.Params.Arguments["has_valid_pit_commitment"].(bool)
		reqWithhold, _ := rpcReq.Params.Arguments["individual_withholding_request"].(bool)

		pitRegime := "law_109_2025_5_bracket"
		pitAmount := 635_000.0
		if residency == "non_resident" {
			pitRegime = "flat_20_non_resident"
			pitAmount = gross * 0.2
		} else if workerType == "short_term_service_under_1m" {
			pitRegime = "withholding_10_short_term"
			threshold := 2_000_000.0
			if asOf >= "2026-07-01" {
				threshold = 5_000_000.0
			}
			if (gross >= threshold && !commitment) || reqWithhold {
				pitAmount = gross * 0.1
			} else {
				pitAmount = 0
			}
		} else if asOf < "2026-01-01" {
			pitRegime = "legacy_2025_7_bracket"
		}

		resp := map[string]any{
			"jsonrpc": "2.0",
			"id":      rpcReq.ID,
			"result": map[string]any{
				"content": []map[string]any{{"type": "text", "text": "ok"}},
				"structuredContent": CheckPitBhxh2026Result{
					Status:           "calculated",
					AsOfDate:         asOf,
					RegimeBadge:      "2026 H2 · Base 2.53M & PIT 109/2025",
					Headline:         "Mock PIT & BHXH result",
					Summary:          "Mock summary",
					MatchedRuleCodes: []string{"PIT2026-5BRACKET"},
					Pit: &PitCalculationBreakdown{
						PitRegime:      pitRegime,
						GrossSalaryVND: gross,
						PitAmountVND:   pitAmount,
						Brackets:       []PitBracketLine{},
					},
					Reasons:                        []string{"Mock reason"},
					Warnings:                       []string{},
					ComplianceChecklist:            []string{"Verify monthly BHXH deadline."},
					Citations:                      []ComplianceScreenerCitation{{NodeURI: "vn/nd/2026/253-nd-cp", DocNumber: "253/2026/NĐ-CP", ArticleLabel: "Art. 50(2)", Summary: "Decree 253/2026", ReaderPath: "/van-ban/vn/nd/2026/253-nd-cp"}},
					RequiresAccountantVerification: true,
					Disclaimer:                     "Not tax advice.",
				},
				"isError": false,
			},
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer srv.Close()

	mcp, err := NewMCPClient("dos_sk_test_pit2026", WithMCPEndpoint(srv.URL))
	if err != nil {
		t.Fatalf("NewMCPClient: %v", err)
	}

	boolTrue := true
	boolFalse := false
	dep := 1
	pay := 1

	// 1. Legacy 2025
	res, err := mcp.CheckPitBhxh2026(context.Background(), &CheckPitBhxh2026Input{
		AsOfDate:        "2025-10-15",
		GrossSalaryVND:  30_000_000,
		DependentsCount: &dep,
	})
	if err != nil {
		t.Fatalf("CheckPitBhxh2026 2025: %v", err)
	}
	if capturedTool != "check_pit_bhxh_2026" {
		t.Fatalf("expected tool check_pit_bhxh_2026, got %q", capturedTool)
	}
	var decoded CheckPitBhxh2026Result
	if err := res.UnmarshalStructured(&decoded); err != nil {
		t.Fatalf("UnmarshalStructured: %v", err)
	}
	if decoded.Pit == nil || decoded.Pit.PitRegime != "legacy_2025_7_bracket" {
		t.Fatalf("expected legacy_2025_7_bracket, got %+v", decoded.Pit)
	}

	// 2. 2026 H1 short-term 4M (>= 2M -> 10% withheld)
	res, err = mcp.CheckPitBhxh2026(context.Background(), &CheckPitBhxh2026Input{
		AsOfDate:         "2026-06-15",
		WorkerType:       PitWorkerShortTermServiceUnder1m,
		GrossSalaryVND:   4_000_000,
		PaymentsPerMonth: &pay,
	})
	if err != nil {
		t.Fatalf("CheckPitBhxh2026 H1 short-term: %v", err)
	}
	_ = res.UnmarshalStructured(&decoded)
	if decoded.Pit.PitAmountVND != 400_000 {
		t.Fatalf("expected 400000 PIT in 2026 H1, got %v", decoded.Pit.PitAmountVND)
	}

	// 3. 2026 H2 Decree 253 short-term 4M (< 5M -> 0 PIT)
	res, err = mcp.CheckPitBhxh2026(context.Background(), &CheckPitBhxh2026Input{
		AsOfDate:                     "2026-07-01",
		WorkerType:                   PitWorkerShortTermServiceUnder1m,
		GrossSalaryVND:               4_000_000,
		HasValidPitCommitment:        &boolFalse,
		IndividualWithholdingRequest: &boolFalse,
	})
	if err != nil {
		t.Fatalf("CheckPitBhxh2026 H2 short-term: %v", err)
	}
	_ = res.UnmarshalStructured(&decoded)
	if decoded.Pit.PitAmountVND != 0 {
		t.Fatalf("expected 0 PIT below 5M in 2026 H2, got %v", decoded.Pit.PitAmountVND)
	}

	// 4. 2026 H2 individual_withholding_request=true -> 10% withheld
	res, err = mcp.CheckPitBhxh2026(context.Background(), &CheckPitBhxh2026Input{
		AsOfDate:                     "2026-07-15",
		WorkerType:                   PitWorkerShortTermServiceUnder1m,
		GrossSalaryVND:               4_000_000,
		IndividualWithholdingRequest: &boolTrue,
	})
	if err != nil {
		t.Fatalf("CheckPitBhxh2026 H2 request: %v", err)
	}
	_ = res.UnmarshalStructured(&decoded)
	if decoded.Pit.PitAmountVND != 400_000 || capturedArgs["individual_withholding_request"] != true {
		t.Fatalf("expected 400000 PIT with individual_withholding_request=true, got %+v", decoded.Pit)
	}

	// 5. 2026 H2 >= 5M with has_valid_pit_commitment=true -> 0 PIT
	res, err = mcp.CheckPitBhxh2026(context.Background(), &CheckPitBhxh2026Input{
		AsOfDate:              "2026-07-15",
		WorkerType:            PitWorkerShortTermServiceUnder1m,
		GrossSalaryVND:        6_000_000,
		HasValidPitCommitment: &boolTrue,
	})
	if err != nil {
		t.Fatalf("CheckPitBhxh2026 H2 commitment: %v", err)
	}
	_ = res.UnmarshalStructured(&decoded)
	if decoded.Pit.PitAmountVND != 0 || capturedArgs["has_valid_pit_commitment"] != true {
		t.Fatalf("expected 0 PIT with has_valid_pit_commitment=true, got %+v", decoded.Pit)
	}

	// 6. Non-resident flat 20%
	res, err = mcp.CheckPitBhxh2026(context.Background(), &CheckPitBhxh2026Input{
		AsOfDate:       "2026-08-01",
		TaxResidency:   PitTaxResidencyNonResident,
		GrossSalaryVND: 50_000_000,
		Locale:         LegalLocaleEN,
	})
	if err != nil {
		t.Fatalf("CheckPitBhxh2026 non-resident: %v", err)
	}
	_ = res.UnmarshalStructured(&decoded)
	if decoded.Pit.PitRegime != "flat_20_non_resident" || decoded.Pit.PitAmountVND != 10_000_000 {
		t.Fatalf("expected flat_20_non_resident 10M, got %+v", decoded.Pit)
	}

	// 7. Invalid input guards (NaN, Inf, negative, bad date, bad enums, out-of-range ints)
	nanVal := math.NaN()
	badDep := 21
	badPay := 0
	badInputs := []*CheckPitBhxh2026Input{
		nil,
		{AsOfDate: "not-a-date", GrossSalaryVND: 20_000_000},
		{AsOfDate: "2026-02-30", GrossSalaryVND: 20_000_000},
		{AsOfDate: "2026-07-01", GrossSalaryVND: math.NaN()},
		{AsOfDate: "2026-07-01", GrossSalaryVND: math.Inf(1)},
		{AsOfDate: "2026-07-01", GrossSalaryVND: -1},
		{AsOfDate: "2026-07-01", GrossSalaryVND: 20_000_000, InsuranceSalaryVND: &nanVal},
		{AsOfDate: "2026-07-01", GrossSalaryVND: 20_000_000, WorkerType: "invalid"},
		{AsOfDate: "2026-07-01", GrossSalaryVND: 20_000_000, TaxResidency: "invalid"},
		{AsOfDate: "2026-07-01", GrossSalaryVND: 20_000_000, Region: "V"},
		{AsOfDate: "2026-07-01", GrossSalaryVND: 20_000_000, DependentsCount: &badDep},
		{AsOfDate: "2026-07-01", GrossSalaryVND: 20_000_000, PaymentsPerMonth: &badPay},
		{AsOfDate: "2026-07-01", GrossSalaryVND: 20_000_000, Locale: "fr"},
	}
	for i, bad := range badInputs {
		if _, err := mcp.CheckPitBhxh2026(context.Background(), bad); err == nil {
			t.Fatalf("case %d: expected validation error for invalid input %+v", i, bad)
		}
	}
}
