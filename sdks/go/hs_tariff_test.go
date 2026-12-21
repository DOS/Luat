package doslaw

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHSTariffConstants(t *testing.T) {
	if len(HSTariffRegimes) != 21 {
		t.Fatalf("len(HSTariffRegimes) = %d, want 21", len(HSTariffRegimes))
	}
	if len(HSFTARegimes) != 16 {
		t.Fatalf("len(HSFTARegimes) = %d, want 16", len(HSFTARegimes))
	}
	if len(HSCodeLevels) != 4 || HSCodeLevels[0] != 2 || HSCodeLevels[1] != 4 || HSCodeLevels[2] != 6 || HSCodeLevels[3] != 8 {
		t.Fatalf("HSCodeLevels = %v, want [2 4 6 8]", HSCodeLevels)
	}
	if len(HSTariffCurrencies) != 2 || HSTariffCurrencies[0] != HSTariffCurrencyVND || HSTariffCurrencies[1] != HSTariffCurrencyUSD {
		t.Fatalf("HSTariffCurrencies = %v, want [VND USD]", HSTariffCurrencies)
	}
	if len(HSMCPToolNames) != 2 || HSMCPToolNames[0] != "search_hs_codes" || HSMCPToolNames[1] != "get_hs_tariff" {
		t.Fatalf("HSMCPToolNames = %v, want [search_hs_codes get_hs_tariff]", HSMCPToolNames)
	}

	nonFTA := map[HSTariffRegime]bool{
		HSTariffRegimeMFN:    true,
		HSTariffRegimeNORMAL: true,
		HSTariffRegimeEXPORT: true,
		HSTariffRegimeVAT:    true,
		HSTariffRegimeSCT:    true,
	}
	ftaCount := 0
	for _, r := range HSTariffRegimes {
		isFTA := IsHsFtaRegime(r)
		if nonFTA[r] && isFTA {
			t.Errorf("IsHsFtaRegime(%q) = true, want false", r)
		}
		if !nonFTA[r] && !isFTA {
			t.Errorf("IsHsFtaRegime(%q) = false, want true", r)
		}
		if isFTA {
			ftaCount++
		}
	}
	if ftaCount != 16 {
		t.Fatalf("ftaCount = %d, want 16", ftaCount)
	}
	if IsHsFtaRegime(HSTariffRegime("UNKNOWN")) {
		t.Errorf("IsHsFtaRegime(UNKNOWN) = true, want false")
	}
}

func TestNormalizeHsCodeInputAndValidators(t *testing.T) {
	validCases := []struct {
		raw  string
		want string
	}{
		{"01", "01"},
		{"0101", "0101"},
		{"0101.21", "010121"},
		{"8471.30.20", "84713020"},
		{" 8471 30 20 ", "84713020"},
		{"\t0101.21.00\t", "01012100"},
		{"01.01", "0101"},
	}
	for _, tc := range validCases {
		got, err := NormalizeHsCodeInput(tc.raw)
		if err != nil || got != tc.want {
			t.Errorf("NormalizeHsCodeInput(%q) = (%q, %v), want (%q, nil)", tc.raw, got, err, tc.want)
		}
		if !IsValidHsCode(got) {
			t.Errorf("IsValidHsCode(%q) = false, want true", got)
		}
	}

	invalidCases := []string{
		"",
		"   ",
		"...",
		"1",
		"123",
		"12345",
		"1234567",
		"123456789",
		"../8471",
		"84..71",
		"8471/3020",
		"8471\\3020",
		"8471-30-20",
		"8471A020",
		"８４７１３０２０", // fullwidth Unicode digits
		"٠١٠١",     // Arabic-Indic Unicode digits
		"8471\u00a03020", // NBSP
		"8471\n3020",
		"8471\r\n3020",
		"8471\x003020",
		"8471\x7f3020",
	}
	for _, bad := range invalidCases {
		if got, err := NormalizeHsCodeInput(bad); err == nil {
			t.Errorf("NormalizeHsCodeInput(%q) = %q, want error", bad, got)
		}
		if IsValidHsCode(bad) {
			t.Errorf("IsValidHsCode(%q) = true, want false", bad)
		}
	}
	if IsValidHsCode("8471.30.20") {
		t.Errorf("IsValidHsCode(8471.30.20) = true, want false (must be canonical digits)")
	}

	// Chapters
	if !IsValidHsChapter("01") || !IsValidHsChapter("84") || !IsValidHsChapter("99") {
		t.Errorf("IsValidHsChapter valid cases failed")
	}
	for _, badCh := range []string{"", "8", "847", "8a", " 84", "８４"} {
		if IsValidHsChapter(badCh) {
			t.Errorf("IsValidHsChapter(%q) = true, want false", badCh)
		}
	}

	// Safe source_url
	safeURLs := []string{
		"https://customs.gov.vn/bieu-thue/2026",
		"https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160000",
		"https://wtocenter.vn:443/chuyen-de/evfta",
		"HTTPS://EXAMPLE.COM/path",
	}
	for _, u := range safeURLs {
		if !IsSafeHsSourceURL(u) {
			t.Errorf("IsSafeHsSourceURL(%q) = false, want true", u)
		}
	}

	unsafeURLs := []string{
		"",
		"   ",
		"http://customs.gov.vn/bieu-thue/2026",
		"javascript:alert(1)",
		"data:text/html,<h1>x</h1>",
		"ftp://customs.gov.vn/file.pdf",
		"https://user:pass@customs.gov.vn/file",
		"https://user@customs.gov.vn/file",
		"https://@customs.gov.vn/file",
		"https:///only-path",
		"https://customs.gov.vn:/file",
		"https://customs.gov.vn/file with space",
		"https://customs.gov.vn/file\nheader:1",
		"https://customs.gov.vn/file\x00",
		"https://customs.gov.vn/" + strings.Repeat("a", 2048),
	}
	for _, u := range unsafeURLs {
		if IsSafeHsSourceURL(u) {
			t.Errorf("IsSafeHsSourceURL(%q) = true, want false", u)
		}
	}
}

func TestHsTariffRESTClientAndValidation(t *testing.T) {
	var lastMethod, lastPath, lastQuery string
	var lastBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lastMethod = r.Method
		lastPath = r.URL.Path
		lastQuery = r.URL.RawQuery
		lastBody = nil
		if r.Body != nil {
			raw, _ := io.ReadAll(r.Body)
			if len(raw) > 0 {
				_ = json.Unmarshal(raw, &lastBody)
			}
		}
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/hs-codes":
			_, _ = io.WriteString(w, `{"items":[{"code":"84713020","code_formatted":"8471.30.20","parent_code":"847130","level":8,"chapter":"84","description_vi":"Máy vi tính xách tay","description_en":"Laptops","unit_vi":"Chiếc","unit_en":"Unit","mfn_rate_pct":0,"mfn_rate_text":"0%","best_fta_regime":"EVFTA","best_fta_rate_pct":0,"best_fta_rate_text":"0%","best_fta_co_form":"EUR.1","source_doc_uri":"vn/nd/2023/26-2023-nd-cp","source_url":"https://customs.gov.vn/bieu-thue/2026","valid_range":["2026-01-01",null],"updated_at":"2026-12-21T00:00:00Z"}],"total":1,"page":1,"limit":10,"as_of":"2026-12-21"}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/hs-codes/84713020":
			_, _ = io.WriteString(w, `{"code":"84713020","code_formatted":"8471.30.20","parent_code":"847130","level":8,"chapter":"84","description_vi":"Máy vi tính xách tay","description_en":"Laptops","unit_vi":"Chiếc","unit_en":"Unit","mfn_rate_pct":0,"mfn_rate_text":"0%","best_fta_regime":"EVFTA","best_fta_rate_pct":0,"best_fta_rate_text":"0%","best_fta_co_form":"EUR.1","source_doc_uri":"vn/nd/2023/26-2023-nd-cp","source_url":"https://customs.gov.vn/bieu-thue/2026","valid_range":["2026-01-01",null],"updated_at":"2026-12-21T00:00:00Z","as_of":"2026-12-21","breadcrumb":[{"code":"84","code_formatted":"84","level":2,"description_vi":"Máy móc","description_en":"Machinery"}],"children":[],"rates":[{"id":"01950000-0000-7000-8000-000000000201","hs_code":"84713020","regime":"EVFTA","rate_pct":0,"rate_text":"0%","in_quota_rate_pct":null,"out_quota_rate_pct":null,"co_form":"EUR.1","source_doc_uri":"vn/nd/2022/116-2022-nd-cp","source_url":"https://customs.gov.vn/bieu-thue/evfta","notes":null,"effective_year":2026,"is_overlay":false,"valid_range":["2026-01-01",null],"updated_at":"2026-12-21T00:00:00Z"}],"best_preferential_rate":null}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/hs-codes/calculate":
			_, _ = io.WriteString(w, `{"hs_code":"84713020","code_formatted":"8471.30.20","description_vi":"Máy vi tính xách tay","regime":"EVFTA","co_form":"EUR.1","as_of":"2026-12-21","cif_value":10000,"currency":"USD","exchange_rate_vnd":25400,"cif_value_vnd":254000000,"import_duty_rate_pct":0,"import_duty_rate_text":"0%","import_duty_vnd":0,"sct_rate_pct":0,"sct_vnd":0,"vat_rate_pct":10,"vat_rate_text":"10%","vat_vnd":25400000,"total_tax_vnd":25400000,"landed_cost_vnd":279400000,"source_doc_uri":"vn/nd/2022/116-2022-nd-cp","notes":null}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_test", WithBaseURL(srv.URL+"/v1/law"), WithMaxRetries(0))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	ctx := context.Background()

	// 1. SearchHsCodes happy path
	searchRes, err := client.SearchHsCodes(ctx, &HsCodeSearchParams{
		Q:       "  máy vi tính  ",
		Chapter: "84",
		Level:   8,
		Regime:  HSTariffRegimeEVFTA,
		AsOf:    "2026-12-21",
		Page:    1,
		Limit:   10,
	})
	if err != nil {
		t.Fatalf("SearchHsCodes failed: %v", err)
	}
	if lastMethod != http.MethodGet || lastPath != "/v1/law/hs-codes" {
		t.Fatalf("unexpected request: %s %s", lastMethod, lastPath)
	}
	if !strings.Contains(lastQuery, "chapter=84") || !strings.Contains(lastQuery, "level=8") || !strings.Contains(lastQuery, "regime=EVFTA") || !strings.Contains(lastQuery, "as_of=2026-12-21") {
		t.Fatalf("unexpected query: %s", lastQuery)
	}
	if searchRes.Total != 1 || len(searchRes.Items) != 1 || searchRes.Items[0].Code != "84713020" {
		t.Fatalf("unexpected searchRes: %+v", searchRes)
	}

	// SearchHsCodes nil params allowed
	if _, err := client.SearchHsCodes(ctx, nil); err != nil {
		t.Fatalf("SearchHsCodes(nil) failed: %v", err)
	}

	// SearchHsCodes validation errors
	badSearchCases := []*HsCodeSearchParams{
		{Q: "   "},
		{Q: strings.Repeat("a", 201)},
		{Chapter: "8"},
		{Chapter: "847"},
		{Level: 3},
		{Regime: HSTariffRegime("BOGUS")},
		{AsOf: "2026-02-30"},
		{Page: -1},
		{Page: 201},
		{Limit: -1},
		{Limit: 51},
	}
	for i, bad := range badSearchCases {
		if _, err := client.SearchHsCodes(ctx, bad); err == nil {
			t.Errorf("SearchHsCodes bad case[%d] (%+v) expected error", i, bad)
		}
	}

	// 2. GetHsCodeDetail happy path (normalizes dots)
	detailRes, err := client.GetHsCodeDetail(ctx, " 8471.30.20 ", &HsCodeDetailOptions{
		Regime: HSTariffRegimeEVFTA,
		AsOf:   "2026-12-21",
	})
	if err != nil {
		t.Fatalf("GetHsCodeDetail failed: %v", err)
	}
	if lastMethod != http.MethodGet || lastPath != "/v1/law/hs-codes/84713020" {
		t.Fatalf("unexpected detail request: %s %s", lastMethod, lastPath)
	}
	if detailRes.Code != "84713020" || len(detailRes.Breadcrumb) != 1 || len(detailRes.Rates) != 1 {
		t.Fatalf("unexpected detailRes: %+v", detailRes)
	}

	// GetHsCodeDetail validation errors
	if _, err := client.GetHsCodeDetail(ctx, "../etc", nil); err == nil {
		t.Errorf("GetHsCodeDetail path traversal expected error")
	}
	if _, err := client.GetHsCodeDetail(ctx, "84713020", &HsCodeDetailOptions{Regime: "BAD"}); err == nil {
		t.Errorf("GetHsCodeDetail invalid regime expected error")
	}
	if _, err := client.GetHsCodeDetail(ctx, "84713020", &HsCodeDetailOptions{AsOf: "not-a-date"}); err == nil {
		t.Errorf("GetHsCodeDetail invalid as_of expected error")
	}

	// 3. CalculateHsTariff happy path (USD + explicit 0% VAT/SCT)
	exRate := 25400.0
	zero := 0.0
	ten := 10.0
	calcRes, err := client.CalculateHsTariff(ctx, &HsTariffCalculateRequest{
		HsCode:          "8471.30.20",
		CifValue:        10000,
		Currency:        HSTariffCurrencyUSD,
		ExchangeRateVND: &exRate,
		Regime:          HSTariffRegimeEVFTA,
		VATRatePct:      &ten,
		SCTRatePct:      &zero,
		AsOf:            "2026-12-21",
	})
	if err != nil {
		t.Fatalf("CalculateHsTariff failed: %v", err)
	}
	if lastMethod != http.MethodPost || lastPath != "/v1/law/hs-codes/calculate" {
		t.Fatalf("unexpected calculate request: %s %s", lastMethod, lastPath)
	}
	if lastBody["hs_code"] != "84713020" || lastBody["currency"] != "USD" || lastBody["regime"] != "EVFTA" {
		t.Fatalf("unexpected calculate body: %+v", lastBody)
	}
	if calcRes.LandedCostVND != 279400000 {
		t.Fatalf("unexpected landed_cost_vnd: %v", calcRes.LandedCostVND)
	}

	// CalculateHsTariff defaults (VND, MFN)
	if _, err := client.CalculateHsTariff(ctx, &HsTariffCalculateRequest{
		HsCode:   "84713020",
		CifValue: 50000000,
	}); err != nil {
		t.Fatalf("CalculateHsTariff VND defaults failed: %v", err)
	}
	if lastBody["currency"] != "VND" || lastBody["regime"] != "MFN" {
		t.Fatalf("expected default currency=VND & regime=MFN, got %+v", lastBody)
	}

	// CalculateHsTariff validation errors
	neg := -1.0
	tooHighEx := 1e9 + 1
	tooHighVAT := 100.1
	tooHighSCT := 500.1
	nanVal := math.NaN()
	infVal := math.Inf(1)
	badCalcCases := []*HsTariffCalculateRequest{
		nil,
		{HsCode: "bad", CifValue: 100},
		{HsCode: "84713020", CifValue: 0},
		{HsCode: "84713020", CifValue: -10},
		{HsCode: "84713020", CifValue: 1e15 + 1},
		{HsCode: "84713020", CifValue: nanVal},
		{HsCode: "84713020", CifValue: infVal},
		{HsCode: "84713020", CifValue: 100, Currency: "EUR"},
		{HsCode: "84713020", CifValue: 100, Currency: HSTariffCurrencyUSD}, // missing exchange_rate_vnd
		{HsCode: "84713020", CifValue: 100, Currency: HSTariffCurrencyUSD, ExchangeRateVND: &neg},
		{HsCode: "84713020", CifValue: 100, Currency: HSTariffCurrencyUSD, ExchangeRateVND: &tooHighEx},
		{HsCode: "84713020", CifValue: 100, Regime: "INVALID"},
		{HsCode: "84713020", CifValue: 100, VATRatePct: &neg},
		{HsCode: "84713020", CifValue: 100, VATRatePct: &tooHighVAT},
		{HsCode: "84713020", CifValue: 100, SCTRatePct: &neg},
		{HsCode: "84713020", CifValue: 100, SCTRatePct: &tooHighSCT},
		{HsCode: "84713020", CifValue: 100, AsOf: "2026-13-01"},
	}
	for i, bad := range badCalcCases {
		if _, err := client.CalculateHsTariff(ctx, bad); err == nil {
			t.Errorf("CalculateHsTariff bad case[%d] expected error", i)
		}
	}
}

func TestHsTariffMCPClient(t *testing.T) {
	var calledTools []string
	var lastArgs map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var req struct {
			ID     any            `json:"id"`
			Method string         `json:"method"`
			Params map[string]any `json:"params"`
		}
		_ = json.Unmarshal(raw, &req)
		w.Header().Set("Content-Type", "application/json")
		if req.Method == "tools/call" {
			name, _ := req.Params["name"].(string)
			args, _ := req.Params["arguments"].(map[string]any)
			calledTools = append(calledTools, name)
			lastArgs = args
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      req.ID,
				"result": map[string]any{
					"content":           []map[string]any{{"type": "text", "text": "{}"}},
					"structuredContent": map[string]any{"ok": true, "tool": name},
					"isError":           false,
				},
			})
		}
	}))
	defer srv.Close()

	mcp, err := NewMCPClient("dos_sk_test", WithMCPEndpoint(srv.URL), WithMCPMaxRetries(0))
	if err != nil {
		t.Fatalf("NewMCPClient: %v", err)
	}
	ctx := context.Background()

	res1, err := mcp.SearchHsCodes(ctx, &SearchHsCodesMCPInput{
		Q:       "laptop",
		Chapter: "84",
		Level:   8,
		Regime:  HSTariffRegimeCPTPP,
		AsOf:    "2026-12-21",
		Page:    1,
		Limit:   5,
	})
	if err != nil || res1.IsError {
		t.Fatalf("MCP SearchHsCodes failed: res=%+v err=%v", res1, err)
	}
	if lastArgs["chapter"] != "84" || lastArgs["regime"] != "CPTPP" {
		t.Fatalf("unexpected SearchHsCodes args: %+v", lastArgs)
	}

	cif := 5000.0
	ex := 25400.0
	res2, err := mcp.GetHsTariff(ctx, &GetHsTariffMCPInput{
		Code:            "8471.30.20",
		Regime:          HSTariffRegimeEVFTA,
		AsOf:            "2026-12-21",
		CifValue:        &cif,
		Currency:        HSTariffCurrencyUSD,
		ExchangeRateVND: &ex,
	})
	if err != nil || res2.IsError {
		t.Fatalf("MCP GetHsTariff failed: res=%+v err=%v", res2, err)
	}
	if lastArgs["code"] != "84713020" || lastArgs["regime"] != "EVFTA" || lastArgs["currency"] != "USD" {
		t.Fatalf("unexpected GetHsTariff args: %+v", lastArgs)
	}

	if len(calledTools) != 2 || calledTools[0] != "search_hs_codes" || calledTools[1] != "get_hs_tariff" {
		t.Fatalf("calledTools = %v, want [search_hs_codes get_hs_tariff]", calledTools)
	}

	// MCP validation checks
	if _, err := mcp.GetHsTariff(ctx, nil); err == nil {
		t.Errorf("MCP GetHsTariff(nil) expected error")
	}
	if _, err := mcp.GetHsTariff(ctx, &GetHsTariffMCPInput{Code: "../84"}); err == nil {
		t.Errorf("MCP GetHsTariff invalid code expected error")
	}
	if _, err := mcp.GetHsTariff(ctx, &GetHsTariffMCPInput{Code: "84713020", Currency: HSTariffCurrencyUSD}); err == nil {
		t.Errorf("MCP GetHsTariff USD without exchange_rate_vnd expected error")
	}
}
