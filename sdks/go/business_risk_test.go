package doslaw

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func strPtrTest(s string) *string { return &s }

func floatPtrTest(v float64) *float64 { return &v }

func TestIsValidTaxCodeAndClassifyTaxCodeKind(t *testing.T) {
	validCases := []struct {
		code string
		kind string
	}{
		{"0100109106", "enterprise"},
		{"0301234567", "enterprise"},
		{"0100109106-001", "branch"},
		{"0100109106-999", "branch"},
		{"001099012345", "household"},
		{"079088001234", "household"},
	}

	for _, tc := range validCases {
		if !IsValidTaxCode(tc.code) {
			t.Errorf("IsValidTaxCode(%q) = false, want true", tc.code)
		}
		got, err := ClassifyTaxCodeKind(tc.code)
		if err != nil {
			t.Errorf("ClassifyTaxCodeKind(%q) unexpected error: %v", tc.code, err)
		}
		if got != tc.kind {
			t.Errorf("ClassifyTaxCodeKind(%q) = %q, want %q", tc.code, got, tc.kind)
		}
	}

	invalidCases := []string{
		"",
		"   ",
		"010010910",        // 9 digits
		"01001091061",      // 11 digits
		"0100109106123",    // 13 digits
		"0100109106-01",    // 2-digit branch suffix
		"0100109106-0001",  // 4-digit branch suffix
		"0100109106-",      // trailing hyphen
		"-0100109106",      // leading hyphen
		"001099012345-001", // 12-3 not allowed
		" 0100109106",      // leading whitespace
		"0100109106 ",      // trailing whitespace
		"0100109106\n",     // trailing newline
		"010010910A",       // non-digit ASCII
		"０１００１０９１０６",       // fullwidth Unicode digits
		"٠١٠٠١٠٩١٠٦",       // Arabic-Indic Unicode digits
	}

	for _, bad := range invalidCases {
		if IsValidTaxCode(bad) {
			t.Errorf("IsValidTaxCode(%q) = true, want false", bad)
		}
		if got, err := ClassifyTaxCodeKind(bad); err == nil || got != "" {
			t.Errorf("ClassifyTaxCodeKind(%q) = (%q, %v), want (\"\", error)", bad, got, err)
		}
	}
}

func TestBusinessRisk7RESTEndpoints(t *testing.T) {
	type capturedCall struct {
		Method   string
		Path     string
		RawQuery string
		Query    url.Values
		Body     map[string]any
		Auth     string
	}
	var calls []capturedCall

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var bodyMap map[string]any
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &bodyMap)
		}
		calls = append(calls, capturedCall{
			Method:   r.Method,
			Path:     r.URL.Path,
			RawQuery: r.URL.RawQuery,
			Query:    r.URL.Query(),
			Body:     bodyMap,
			Auth:     r.Header.Get("Authorization"),
		})

		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/entitlements":
			_, _ = io.WriteString(w, `{"tier":"usage_based_cloud","watchlist_plan":"starter","watchlist_max_msts":50,"can_write":true}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/risk/lookup":
			_, _ = io.WriteString(w, `{
				"tax_code":"0100109106",
				"evaluated_at":"2026-12-17T08:00:00Z",
				"entity_profile":{
					"entity_kind":"enterprise",
					"official_name":"CONG TY TNHH TEST",
					"official_address":"Ha Noi",
					"tax_department":"Cuc Thue TP Ha Noi",
					"tax_status_code":"00",
					"tax_status_verbatim":"NNT dang hoat dong",
					"primary_industry":{"code":"6201","name":"Lap trinh may vi tinh"},
					"industries":[{"code":"6201","name":"Lap trinh may vi tinh"}],
					"provider":"casso_idkit",
					"degraded":false,
					"fetched_at":"2026-12-17T08:00:00Z"
				},
				"overall_status":"no_adverse_record",
				"confirmed_signals":[],
				"upcoming_notices":[],
				"fuzzy_candidates":[],
				"official_deep_links":{
					"gdt_taxpayer_lookup":"https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
					"gdt_invoice_risk_lookup":"https://tracuuhoadon.gdt.gov.vn/",
					"gdt_public_disclosure":"https://congkhaithongtin.gdt.gov.vn/",
					"moj_secured_transactions":"https://dktructuyen.moj.gov.vn/",
					"procurement_violators":"https://muasamcong.mof.gov.vn/",
					"court_judgments_search":"https://congbobanan.toaan.gov.vn/"
				},
				"coverage_disclaimers":["Du lieu tham khao tu nguon cong khai chinh thuc."]
			}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/risk/invoice-check":
			_, _ = io.WriteString(w, `{
				"tax_code":"0100109106",
				"invoice_date":"2026-07-01",
				"temporal_verdict":"no_notice_recorded_verify_directly",
				"applicable_regime":{
					"regime_label":"Law 48/2024/QH15 (>= 5M VND)",
					"gate4_approved":true,
					"cashless_threshold_vnd":5000000,
					"cashless_proof_required":"mandatory"
				},
				"earliest_subsequent_adverse_notice_date":null,
				"triggering_notices":[],
				"statutory_citations":[{"node_uri":"vn/luat/2024/48-2024-qh15/art-14","doc_number":"48/2024/QH15","heading":"Dieu 14"}],
				"explanatory_dossier_checklist":[{"item_code":"bank_transfer","title_vi":"Chung tu thanh toan khong dung tien mat","required_level":"mandatory","notes_vi":"Bat buoc tu 5 trieu VND."}],
				"warnings":[],
				"business_risk_summary":{
					"tax_code":"0100109106",
					"evaluated_at":"2026-12-17T08:00:00Z",
					"entity_profile":{
						"entity_kind":"enterprise",
						"official_name":"CONG TY TNHH TEST",
						"official_address":"Ha Noi",
						"tax_department":"Cuc Thue TP Ha Noi",
						"tax_status_code":"00",
						"tax_status_verbatim":"NNT dang hoat dong",
						"primary_industry":null,
						"industries":[],
						"provider":"casso_idkit",
						"degraded":false,
						"fetched_at":"2026-12-17T08:00:00Z"
					},
					"overall_status":"no_adverse_record",
					"confirmed_signals":[],
					"fuzzy_candidates":[],
					"official_deep_links":{
						"gdt_taxpayer_lookup":"https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp",
						"gdt_invoice_risk_lookup":"https://tracuuhoadon.gdt.gov.vn/",
						"gdt_public_disclosure":"https://congkhaithongtin.gdt.gov.vn/",
						"moj_secured_transactions":"https://dktructuyen.moj.gov.vn/",
						"procurement_violators":"https://muasamcong.mof.gov.vn/",
						"court_judgments_search":"https://congbobanan.toaan.gov.vn/"
					},
					"coverage_disclaimers":["Du lieu tham khao."]
				}
			}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/risk/watchlist":
			_, _ = io.WriteString(w, `{
				"subscription_id":"01950000-0000-7000-8000-000000000010",
				"items":[{
					"item_id":"01950000-0000-7000-8000-000000000030",
					"subscription_id":"01950000-0000-7000-8000-000000000010",
					"tax_code":"0100109106",
					"label":"Supplier A",
					"last_tax_status_code":"00",
					"last_active_risk_count":0,
					"last_risk_digest":null,
					"last_checked_at":"2026-12-17T08:00:00Z",
					"created_at":"2026-12-17T07:00:00Z",
					"updated_at":"2026-12-17T08:00:00Z"
				}],
				"total":1,
				"watchlist_plan":"starter",
				"watchlist_max_msts":50,
				"sweep_cadence":"daily"
			}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/risk/watchlist":
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{
				"subscription_id":"01950000-0000-7000-8000-000000000010",
				"added":[{
					"item_id":"01950000-0000-7000-8000-000000000030",
					"subscription_id":"01950000-0000-7000-8000-000000000010",
					"tax_code":"0100109106",
					"label":"Supplier A",
					"last_tax_status_code":null,
					"last_active_risk_count":0,
					"last_risk_digest":null,
					"last_checked_at":null,
					"created_at":"2026-12-17T07:00:00Z",
					"updated_at":"2026-12-17T07:00:00Z"
				}],
				"skipped_duplicates":[],
				"total_watched":1,
				"watchlist_max_msts":50
			}`)
		case r.Method == http.MethodDelete && r.URL.Path == "/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000030":
			_, _ = io.WriteString(w, `{"deleted":true,"item_id":"01950000-0000-7000-8000-000000000030","tax_code":"0100109106","total_watched":0}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/risk/corrections":
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{"request_id":"01950000-0000-7000-8000-000000000040","tax_code":"0100109106","status":"open","created_at":"2026-12-17T08:00:00Z"}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_risk_test", WithBaseURL(srv.URL+"/v1/law"), WithHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	ent, err := client.GetEntitlements(ctx)
	if err != nil || ent.Tier != LawCommercialTierUsageBasedCloud || ent.WatchlistPlan != WatchlistPlanStarter || ent.WatchlistMaxMSTs != 50 || !ent.CanWrite {
		t.Fatalf("GetEntitlements: res=%+v err=%v", ent, err)
	}

	risk, err := client.CheckBusinessRisk(ctx, &CheckBusinessRiskRequest{
		TaxCode:             " 0100109106 ",
		IncludeIndustries:   true,
		IncludeFuzzyMatches: true,
		ForceRefresh:        false,
	})
	if err != nil || risk.TaxCode != "0100109106" || risk.OverallStatus != BusinessRiskStatusNoAdverseRecord || risk.EntityProfile.EntityKind != BusinessEntityKindEnterprise {
		t.Fatalf("CheckBusinessRisk: res=%+v err=%v", risk, err)
	}

	inv, err := client.CheckInvoiceVendorRisk(ctx, &CheckInvoiceVendorRiskRequest{
		TaxCode:          "0100109106",
		InvoiceDate:      "2026-07-01",
		InvoiceAmountVND: floatPtrTest(12000000),
		SameDayTotalVND:  floatPtrTest(12000000),
		InvoiceType:      InvoiceTypeVATEInvoice,
	})
	if err != nil || inv.TemporalVerdict != InvoiceVerdictNoNoticeRecordedVerifyDirectly || inv.ApplicableRegime == nil || !inv.ApplicableRegime.Gate4Approved {
		t.Fatalf("CheckInvoiceVendorRisk: res=%+v err=%v", inv, err)
	}

	wl, err := client.ListMstWatchlist(ctx, &ListMstWatchlistQuery{Limit: 25, Offset: 10})
	if err != nil || wl.Total != 1 || wl.SweepCadence != WatchSweepCadenceDaily || len(wl.Items) != 1 {
		t.Fatalf("ListMstWatchlist: res=%+v err=%v", wl, err)
	}

	added, err := client.AddMstWatchlist(ctx, &AddMstWatchlistRequest{
		SubscriptionID: "01950000-0000-7000-8000-000000000010",
		Items: []AddMstWatchlistItemInput{
			{TaxCode: "0100109106", Label: strPtrTest("  Supplier A  ")},
		},
	})
	if err != nil || added.TotalWatched != 1 || len(added.Added) != 1 {
		t.Fatalf("AddMstWatchlist: res=%+v err=%v", added, err)
	}

	delRes, err := client.DeleteMstWatchlistItem(ctx, "01950000-0000-7000-8000-000000000030")
	if err != nil || !delRes.Deleted || delRes.TaxCode != "0100109106" || delRes.TotalWatched != 0 {
		t.Fatalf("DeleteMstWatchlistItem: res=%+v err=%v", delRes, err)
	}

	corr, err := client.CreateBusinessRiskCorrection(ctx, &CreateBusinessRiskCorrectionRequest{
		TaxCode:                   "0100109106",
		TargetRecordID:            strPtrTest("01950000-0000-7000-8000-000000000099"),
		ReinstatementNoticeNumber: strPtrTest("TB-123/CCT"),
		EvidenceNote:              "Official reinstatement notice attached.",
	})
	if err != nil || corr.Status != BusinessRiskCorrectionOpen || corr.RequestID == "" {
		t.Fatalf("CreateBusinessRiskCorrection: res=%+v err=%v", corr, err)
	}

	wantRoutes := []string{
		"GET /v1/law/entitlements",
		"POST /v1/law/risk/lookup",
		"POST /v1/law/risk/invoice-check",
		"GET /v1/law/risk/watchlist",
		"POST /v1/law/risk/watchlist",
		"DELETE /v1/law/risk/watchlist/01950000-0000-7000-8000-000000000030",
		"POST /v1/law/risk/corrections",
	}
	if len(calls) != len(wantRoutes) {
		t.Fatalf("called %d routes, want %d", len(calls), len(wantRoutes))
	}
	for i, want := range wantRoutes {
		got := calls[i].Method + " " + calls[i].Path
		if got != want {
			t.Errorf("route[%d] = %q, want %q", i, got, want)
		}
		if calls[i].Auth != "Bearer dos_sk_risk_test" {
			t.Errorf("route[%d] Auth = %q", i, calls[i].Auth)
		}
	}

	// Verify CheckBusinessRisk strictly uses JSON POST body with ZERO query parameters
	if calls[1].RawQuery != "" {
		t.Fatalf("CheckBusinessRisk MUST NOT send query params, got %q", calls[1].RawQuery)
	}
	if calls[1].Body["tax_code"] != "0100109106" || calls[1].Body["include_industries"] != true {
		t.Errorf("CheckBusinessRisk body mismatch: %#v", calls[1].Body)
	}
	if calls[3].Query.Get("limit") != "25" || calls[3].Query.Get("offset") != "10" {
		t.Errorf("ListMstWatchlist query mismatch: %v", calls[3].Query)
	}
}

func TestBusinessRiskValidationAndNonRetryableWrites(t *testing.T) {
	var httpCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		httpCalls.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = io.WriteString(w, `{"error":{"code":"INTERNAL_ERROR","message":"Busy"}}`)
	}))
	defer srv.Close()

	client, err := NewClient(
		"dos_sk_val",
		WithBaseURL(srv.URL+"/v1/law"),
		WithHTTPClient(srv.Client()),
		WithMaxRetries(3),
		WithRetryDelays(time.Millisecond, 10*time.Millisecond),
	)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	// Validation errors must fail BEFORE any HTTP call
	if _, err := client.CheckBusinessRisk(ctx, nil); err == nil {
		t.Error("expected error for nil CheckBusinessRiskRequest")
	}
	if _, err := client.CheckBusinessRisk(ctx, &CheckBusinessRiskRequest{TaxCode: "12345"}); err == nil {
		t.Error("expected error for invalid TaxCode")
	}
	if _, err := client.CheckBusinessRisk(ctx, &CheckBusinessRiskRequest{TaxCode: "０１００１０９１０６"}); err == nil {
		t.Error("expected error for non-ASCII fullwidth digits")
	}
	if _, err := client.CheckInvoiceVendorRisk(ctx, nil); err == nil {
		t.Error("expected error for nil CheckInvoiceVendorRiskRequest")
	}
	if _, err := client.CheckInvoiceVendorRisk(ctx, &CheckInvoiceVendorRiskRequest{TaxCode: "0100109106", InvoiceDate: "2026-13-40"}); err == nil {
		t.Error("expected error for invalid calendar date")
	}
	if _, err := client.CheckInvoiceVendorRisk(ctx, &CheckInvoiceVendorRiskRequest{TaxCode: "0100109106", InvoiceDate: "2026-07-01", InvoiceAmountVND: floatPtrTest(-1)}); err == nil {
		t.Error("expected error for negative InvoiceAmountVND")
	}
	if _, err := client.CheckInvoiceVendorRisk(ctx, &CheckInvoiceVendorRiskRequest{TaxCode: "0100109106", InvoiceDate: "2026-07-01", InvoiceType: "paper"}); err == nil {
		t.Error("expected error for invalid InvoiceType")
	}
	if _, err := client.ListMstWatchlist(ctx, &ListMstWatchlistQuery{Limit: 501}); err == nil {
		t.Error("expected error for Limit > 500")
	}
	if _, err := client.ListMstWatchlist(ctx, &ListMstWatchlistQuery{Offset: -1}); err == nil {
		t.Error("expected error for negative Offset")
	}
	if _, err := client.AddMstWatchlist(ctx, &AddMstWatchlistRequest{}); err == nil {
		t.Error("expected error for empty Items")
	}
	if _, err := client.AddMstWatchlist(ctx, &AddMstWatchlistRequest{SubscriptionID: "not-a-uuid", Items: []AddMstWatchlistItemInput{{TaxCode: "0100109106"}}}); err == nil {
		t.Error("expected error for non-UUID SubscriptionID")
	}
	if _, err := client.AddMstWatchlist(ctx, &AddMstWatchlistRequest{Items: []AddMstWatchlistItemInput{{TaxCode: "bad"}}}); err == nil {
		t.Error("expected error for invalid item TaxCode")
	}
	if _, err := client.AddMstWatchlist(ctx, &AddMstWatchlistRequest{Items: []AddMstWatchlistItemInput{{TaxCode: "0100109106", Label: strPtrTest("   ")}}}); err == nil {
		t.Error("expected error for blank label")
	}
	if _, err := client.DeleteMstWatchlistItem(ctx, "not-a-uuid"); err == nil {
		t.Error("expected error for non-UUID itemID")
	}
	if _, err := client.CreateBusinessRiskCorrection(ctx, &CreateBusinessRiskCorrectionRequest{TaxCode: "0100109106", EvidenceNote: "   "}); err == nil {
		t.Error("expected error for blank EvidenceNote")
	}
	if _, err := client.CreateBusinessRiskCorrection(ctx, &CreateBusinessRiskCorrectionRequest{TaxCode: "0100109106", TargetRecordID: strPtrTest("bad-uuid"), EvidenceNote: "note"}); err == nil {
		t.Error("expected error for non-UUID TargetRecordID")
	}

	if httpCalls.Load() != 0 {
		t.Fatalf("expected 0 HTTP calls on validation errors, got %d", httpCalls.Load())
	}

	// Mutating writes must NEVER auto-retry 503
	if _, err := client.AddMstWatchlist(ctx, &AddMstWatchlistRequest{
		Items: []AddMstWatchlistItemInput{{TaxCode: "0100109106"}},
	}); err == nil {
		t.Fatal("expected AddMstWatchlist 503 error")
	}
	if _, err := client.CreateBusinessRiskCorrection(ctx, &CreateBusinessRiskCorrectionRequest{
		TaxCode:      "0100109106",
		EvidenceNote: "Official notice verified.",
	}); err == nil {
		t.Fatal("expected CreateBusinessRiskCorrection 503 error")
	}
	if httpCalls.Load() != 2 {
		t.Fatalf("expected exactly 2 non-retried write calls, got %d", httpCalls.Load())
	}
}

func TestFlexibleSubscribeChangesAndCompareWordDiffAndBusinessWebhooks(t *testing.T) {
	var seenPayloads []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		seenPayloads = append(seenPayloads, body)

		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/law/watch/subscriptions":
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{
				"subscription_id":"01950000-0000-7000-8000-000000000011",
				"domains":[],
				"doc_uris":["vn/nd/2020/123-nd-cp"],
				"entity_profile_id":null,
				"webhook_url_host":null,
				"signing_secret_once":null,
				"subscription_scope":"business_risk_mst",
				"delivery_mode":"in_app_only",
				"created_at":"2026-12-17T08:00:00Z"
			}`)
		case "/v1/law/compare":
			_, _ = io.WriteString(w, `{
				"node_uri":"vn/nd/2020/123-nd-cp/art-10/cl-2",
				"date_a":"2025-01-01",
				"date_b":"2026-07-01",
				"version_a_id":"01950000-0000-7000-8000-000000000001",
				"version_b_id":"01950000-0000-7000-8000-000000000002",
				"changed":true,
				"diff_hunks":[{"op":"replace","text_a":"old","text_b":"new"}],
				"word_diff_ops":[{"type":"delete","text":"old"},{"type":"insert","text":"new"}],
				"amending_doc_number":"70/2025/ND-CP",
				"amending_doc_uri":"vn/nd/2025/70-2025-nd-cp",
				"amendment_effective_date":"2025-06-01",
				"prior_version_date":"2022-07-01"
			}`)
		}
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_flex", WithBaseURL(srv.URL+"/v1/law"), WithHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	// Invalid SubscribeChanges combinations rejected before HTTP
	if _, err := client.SubscribeChanges(ctx, &SubscribeChangesRequest{}); err == nil {
		t.Error("expected error when neither domains, doc_uris, nor business_risk_mst is provided")
	}
	if _, err := client.SubscribeChanges(ctx, &SubscribeChangesRequest{
		Domains:      []string{"tax"},
		DeliveryMode: WatchDeliveryModeWebhook,
	}); err == nil {
		t.Error("expected error when delivery_mode=webhook without webhook_url")
	}
	if _, err := client.SubscribeChanges(ctx, &SubscribeChangesRequest{
		Domains:      []string{"tax"},
		DeliveryMode: WatchDeliveryModeInAppOnly,
		WebhookURL:   strPtrTest("https://example.com/hook"),
	}); err == nil {
		t.Error("expected error when delivery_mode=in_app_only with non-nil webhook_url")
	}
	if _, err := client.SubscribeChanges(ctx, &SubscribeChangesRequest{
		Domains:           []string{"tax"},
		SubscriptionScope: "invalid_scope",
	}); err == nil {
		t.Error("expected error for invalid subscription_scope")
	}

	// Valid doc_uris-only + in_app_only
	sub1, err := client.SubscribeChanges(ctx, &SubscribeChangesRequest{
		DocURIs:      []string{"vn/nd/2020/123-nd-cp"},
		DeliveryMode: WatchDeliveryModeInAppOnly,
	})
	if err != nil || sub1.WebhookURLHost != nil || sub1.SigningSecretOnce != nil || sub1.DeliveryMode != WatchDeliveryModeInAppOnly {
		t.Fatalf("doc_uris-only in_app_only failed: sub=%+v err=%v", sub1, err)
	}

	// Valid business_risk_mst without domains or doc_uris
	sub2, err := client.SubscribeChanges(ctx, &SubscribeChangesRequest{
		SubscriptionScope: WatchSubscriptionScopeBusinessRiskMST,
		DeliveryMode:      WatchDeliveryModeInAppOnly,
	})
	if err != nil || sub2.SubscriptionScope != WatchSubscriptionScopeBusinessRiskMST {
		t.Fatalf("business_risk_mst subscribe failed: sub=%+v err=%v", sub2, err)
	}

	for i, p := range seenPayloads {
		if _, hasTenant := p["tenant_org_id"]; hasTenant {
			t.Fatalf("SubscribeChanges payload[%d] must never include tenant_org_id", i)
		}
	}

	// CompareVersionsResponse with Wave 2 word_diff_ops and amendment metadata
	cmp, err := client.CompareVersions(ctx, &CompareVersionsRequest{
		NodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
		DateA:   "2025-01-01",
		DateB:   "2026-07-01",
	})
	if err != nil {
		t.Fatalf("CompareVersions failed: %v", err)
	}
	if len(cmp.WordDiffOps) != 2 || cmp.WordDiffOps[0].Type != WordDiffOpDelete || cmp.WordDiffOps[1].Type != WordDiffOpInsert {
		t.Errorf("unexpected WordDiffOps: %+v", cmp.WordDiffOps)
	}
	if cmp.AmendingDocNumber == nil || *cmp.AmendingDocNumber != "70/2025/ND-CP" ||
		cmp.AmendingDocURI == nil || *cmp.AmendingDocURI != "vn/nd/2025/70-2025-nd-cp" ||
		cmp.AmendmentEffectiveDate == nil || *cmp.AmendmentEffectiveDate != "2025-06-01" ||
		cmp.PriorVersionDate == nil || *cmp.PriorVersionDate != "2022-07-01" {
		t.Errorf("unexpected CompareVersions amendment metadata: %+v", cmp)
	}

	// ParseWebhookEvent for business.risk.detected, business.status.changed, and optional node_uri
	riskDetectedJSON := []byte(`{
		"event_type":"business.risk.detected",
		"delivery_id":"01950000-0000-7000-8000-000000000101",
		"occurred_at":"2026-12-17T08:00:00Z",
		"node_uri":"vn/nd/2020/123-nd-cp/art-10",
		"tax_code":"0100109106",
		"tax_status_code":"06",
		"effective_from":"2026-12-15",
		"summary":"Taxpayer abandoned registered address.",
		"provenance":{
			"record_id":"01950000-0000-7000-8000-000000000201",
			"notice_type":"tax_abandoned_address",
			"source_name":"GDT Public Disclosure",
			"notice_number":"TB-999/CCT",
			"issuing_authority":"Chi cuc Thue Quan 1",
			"notice_date":"2026-12-15",
			"effective_from":"2026-12-15",
			"effective_to":null,
			"status_summary_verbatim":"NNT khong hoat dong tai dia chi da dang ky",
			"amount_vnd":null,
			"source_url":"https://congkhaithongtin.gdt.gov.vn/notice/999",
			"synced_at":"2026-12-17T07:55:00Z",
			"match_confidence":"exact_mst",
			"is_active":true
		}
	}`)
	ev1, err := ParseWebhookEvent(riskDetectedJSON)
	if err != nil {
		t.Fatalf("ParseWebhookEvent(business.risk.detected): %v", err)
	}
	if ev1.EventType != WebhookEventBusinessRiskDetected || ev1.TaxCode != "0100109106" || ev1.NodeURI != "vn/nd/2020/123-nd-cp/art-10" || ev1.Provenance == nil || ev1.Provenance.NoticeType != BusinessRiskNoticeTaxAbandonedAddress {
		t.Errorf("unexpected business.risk.detected event: %+v", ev1)
	}

	statusChangedJSON := []byte(`{
		"event_type":"business.status.changed",
		"delivery_id":"01950000-0000-7000-8000-000000000102",
		"occurred_at":"2026-12-17T09:00:00Z",
		"tax_code":"0100109106",
		"tax_status_code":"00",
		"previous_tax_status_code":"06",
		"summary":"Taxpayer reinstated to active status."
	}`)
	ev2, err := ParseWebhookEvent(statusChangedJSON)
	if err != nil {
		t.Fatalf("ParseWebhookEvent(business.status.changed): %v", err)
	}
	if ev2.EventType != WebhookEventBusinessStatusChanged || ev2.TaxStatusCode != TaxStatusActive || ev2.PreviousTaxStatusCode == nil || *ev2.PreviousTaxStatusCode != TaxStatusAbandonedAddress {
		t.Errorf("unexpected business.status.changed event: %+v", ev2)
	}
}

func TestMCPBusinessRiskToolsAndValidation(t *testing.T) {
	var seenMu sync.Mutex
	seenTools := make(map[string]map[string]any)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var env struct {
			ID     int64          `json:"id"`
			Method string         `json:"method"`
			Params map[string]any `json:"params"`
		}
		_ = json.Unmarshal(raw, &env)

		toolName, _ := env.Params["name"].(string)
		args, _ := env.Params["arguments"].(map[string]any)

		seenMu.Lock()
		seenTools[toolName] = args
		seenMu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      env.ID,
			"result": map[string]any{
				"content":           []map[string]any{{"type": "text", "text": "{}"}},
				"structuredContent": map[string]any{"ok": true, "tool": toolName},
				"isError":           false,
			},
		})
	}))
	defer srv.Close()

	mcp, err := NewMCPClient("dos_sk_mcp_risk", WithMCPEndpoint(srv.URL), WithMCPHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	// Validation errors fail before RPC
	if _, err := mcp.CheckBusinessRisk(ctx, &CheckBusinessRiskRequest{TaxCode: "bad"}); err == nil {
		t.Fatal("expected MCP CheckBusinessRisk invalid tax_code error")
	}
	if _, err := mcp.CheckInvoiceVendorRisk(ctx, &CheckInvoiceVendorRiskRequest{TaxCode: "0100109106", InvoiceDate: "not-a-date"}); err == nil {
		t.Fatal("expected MCP CheckInvoiceVendorRisk invalid date error")
	}
	if len(seenTools) != 0 {
		t.Fatalf("expected 0 RPC calls on validation failure, got %d", len(seenTools))
	}

	// Concurrent invocation of both Business Risk MCP tools under -race
	var wg sync.WaitGroup
	errCh := make(chan error, 2)
	wg.Add(2)
	go func() {
		defer wg.Done()
		_, e := mcp.CheckBusinessRisk(ctx, &CheckBusinessRiskRequest{
			TaxCode:           "0100109106-001",
			IncludeIndustries: true,
		})
		if e != nil {
			errCh <- e
		}
	}()
	go func() {
		defer wg.Done()
		_, e := mcp.CheckInvoiceVendorRisk(ctx, &CheckInvoiceVendorRiskRequest{
			TaxCode:     "001099012345",
			InvoiceDate: "2026-07-01",
			InvoiceType: InvoiceTypePOSCashRegister,
		})
		if e != nil {
			errCh <- e
		}
	}()
	wg.Wait()
	close(errCh)
	for e := range errCh {
		t.Fatalf("MCP business risk tool call failed: %v", e)
	}

	if seenTools["check_business_risk"]["tax_code"] != "0100109106-001" {
		t.Errorf("unexpected check_business_risk args: %#v", seenTools["check_business_risk"])
	}
	if seenTools["check_invoice_vendor_risk"]["tax_code"] != "001099012345" || seenTools["check_invoice_vendor_risk"]["invoice_type"] != "pos_cash_register" {
		t.Errorf("unexpected check_invoice_vendor_risk args: %#v", seenTools["check_invoice_vendor_risk"])
	}
}
