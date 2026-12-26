package doslaw

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestMCPCheckVat2027AndValidation(t *testing.T) {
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

		rate := 10.0
		resp := map[string]any{
			"jsonrpc": "2.0",
			"id":      rpcReq.ID,
			"result": map[string]any{
				"content": []map[string]any{{"type": "text", "text": "10%"}},
				"structuredContent": CheckVat2027Result{
					Status:                         "determined",
					Regime:                         "reverted_10_post_cutover",
					ApplicableRatePercent:          &rate,
					RateBadge:                      "10%",
					Headline:                       "10% VAT post-cutover",
					Summary:                        "NQ 204/2025/QH15 ends 2026-12-31.",
					MatchedRuleCodes:               []string{"VAT2027-REVERT-10"},
					Reasons:                        []string{"Supply and invoice on/after 2027-01-01."},
					Warnings:                       []string{},
					InvoiceActionSteps:             []string{"Issue 10% VAT e-invoice."},
					Citations:                      []ComplianceScreenerCitation{{NodeURI: "vn/luat/2024/48-qh15", DocNumber: "48/2024/QH15", ArticleLabel: "Law 48/2024/QH15", Summary: "VAT Law", ReaderPath: "/van-ban/vn/luat/2024/48-qh15"}},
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

	mcp, err := NewMCPClient("dos_sk_test_vat2027", WithMCPEndpoint(srv.URL))
	if err != nil {
		t.Fatalf("NewMCPClient: %v", err)
	}

	netAmt := 100_000_000.0
	res, err := mcp.CheckVat2027(context.Background(), &CheckVat2027Input{
		Category:     VatCategoryStandardGeneral,
		SupplyDate:   "2027-01-05",
		InvoiceDate:  "2027-01-05",
		NetAmountVND: &netAmt,
		Locale:       LegalLocaleVI,
	})
	if err != nil {
		t.Fatalf("CheckVat2027: %v", err)
	}
	if capturedTool != "check_vat_2027" {
		t.Fatalf("expected tool check_vat_2027, got %q", capturedTool)
	}
	if capturedArgs["supply_date"] != "2027-01-05" {
		t.Fatalf("unexpected supply_date: %v", capturedArgs["supply_date"])
	}

	var decoded CheckVat2027Result
	if err := res.UnmarshalStructured(&decoded); err != nil {
		t.Fatalf("UnmarshalStructured: %v", err)
	}
	if decoded.ApplicableRatePercent == nil || *decoded.ApplicableRatePercent != 10 {
		t.Fatalf("expected 10%% rate, got %v", decoded.ApplicableRatePercent)
	}

	if _, err := mcp.CheckVat2027(context.Background(), &CheckVat2027Input{
		Category:    "invalid",
		SupplyDate:  "2027-01-05",
		InvoiceDate: "2027-01-05",
	}); err == nil {
		t.Fatal("expected error for invalid category")
	}
}

func TestModifyingEdgeNotesJSON(t *testing.T) {
	raw := `{"uri":"vn/luat/2025/108-qh15","as_of_date":"2026-07-01","effectiveness_status":"effective","valid_range":["2026-07-01",null],"modifying_edges":[{"edge_id":"01950000-0000-7000-8000-000000000099","relation_type":"exception_to","source_node_uri":"vn/nd/2026/254-nd-cp","effective_from":"2026-07-01","notes":"Statutory transition note"}],"warnings":[]}`
	var out CheckEffectivenessResponse
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		t.Fatalf("unmarshal CheckEffectivenessResponse: %v", err)
	}
	if len(out.ModifyingEdges) != 1 || out.ModifyingEdges[0].Notes != "Statutory transition note" {
		t.Fatalf("expected ModifyingEdge.Notes to decode, got %+v", out.ModifyingEdges)
	}
}
