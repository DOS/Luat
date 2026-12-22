package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func TestHSHelpAndSubcommands(t *testing.T) {
	code, out, errOut := runTestCLI(t, nil, "hs", "--help")
	if code != 0 || errOut != "" || !strings.Contains(out, "--normalize") || !strings.Contains(out, "EVFTA") {
		t.Fatalf("hs --help unexpected: code=%d out=%q err=%q", code, out, errOut)
	}

	code, out, _ = runTestCLI(t, nil, "hs")
	if code != 0 || !strings.Contains(out, "dos-law-check hs") {
		t.Fatalf("hs bare unexpected: code=%d out=%q", code, out)
	}

	code, _, errOut = runTestCLI(t, nil, "hs", "bogus")
	if code != 2 || !strings.Contains(errOut, "unknown hs subcommand") {
		t.Fatalf("hs bogus unexpected: code=%d err=%q", code, errOut)
	}
}

func TestHSNormalizeOffline(t *testing.T) {
	// Valid text
	code, out, errOut := runTestCLI(t, nil, "hs", "--normalize", "8471.30.20")
	if code != 0 || strings.TrimSpace(out) != "84713020" || errOut != "" {
		t.Fatalf("normalize valid text: code=%d out=%q err=%q", code, out, errOut)
	}

	// Valid JSON
	code, out, errOut = runTestCLI(t, nil, "hs", "--normalize", " 0901 21 10 ", "--json")
	if code != 0 || errOut != "" {
		t.Fatalf("normalize valid json: code=%d out=%q err=%q", code, out, errOut)
	}
	var validPayload map[string]any
	if err := json.Unmarshal([]byte(out), &validPayload); err != nil {
		t.Fatalf("decode valid json: %v\nraw=%s", err, out)
	}
	if validPayload["valid"] != true || validPayload["code"] != "09012110" || validPayload["code_formatted"] != "0901.21.10" || validPayload["chapter"] != "09" {
		t.Fatalf("unexpected valid normalize JSON: %+v", validPayload)
	}

	// Invalid JSON (exit 1, code: null)
	code, out, errOut = runTestCLI(t, nil, "hs", "--normalize", "8471..20", "--json")
	if code != 1 || errOut != "" {
		t.Fatalf("normalize invalid json: code=%d out=%q err=%q", code, out, errOut)
	}
	var invalidPayload map[string]any
	if err := json.Unmarshal([]byte(out), &invalidPayload); err != nil {
		t.Fatalf("decode invalid json: %v\nraw=%s", err, out)
	}
	if invalidPayload["valid"] != false || invalidPayload["code"] != nil {
		t.Fatalf("unexpected invalid normalize JSON: %+v", invalidPayload)
	}

	// Invalid text (exit 1)
	code, _, errOut = runTestCLI(t, nil, "hs", "--normalize", "abc123")
	if code != 1 || !strings.Contains(errOut, "invalid HS code") {
		t.Fatalf("normalize invalid text: code=%d err=%q", code, errOut)
	}

	// Tab character rejected (exit 1, parity with TS/Rust/.NET)
	code, _, errOut = runTestCLI(t, nil, "hs", "--normalize", "8471\t30")
	if code != 1 || !strings.Contains(errOut, "invalid HS code") {
		t.Fatalf("normalize tab rejected: code=%d err=%q", code, errOut)
	}

	// Cannot combine with subcommand
	code, _, errOut = runTestCLI(t, nil, "hs", "search", "--normalize", "84713020")
	if code != 2 || !strings.Contains(errOut, "cannot be combined") {
		t.Fatalf("normalize+subcommand: code=%d err=%q", code, errOut)
	}
}

func TestHSMockMode(t *testing.T) {
	// hs search --mock --json
	code, out, errOut := runTestCLI(t, nil, "hs", "search", "laptop", "--mock", "--json")
	if code != 0 || errOut != "" {
		t.Fatalf("hs search --mock: code=%d err=%q", code, errOut)
	}
	var searchResp doslaw.HsCodeSearchResponse
	if err := json.Unmarshal([]byte(out), &searchResp); err != nil {
		t.Fatalf("decode mock search: %v", err)
	}
	if searchResp.Total != 1 || len(searchResp.Items) != 1 || searchResp.Items[0].Code != "84713020" {
		t.Fatalf("unexpected mock search: %+v", searchResp)
	}

	// hs detail --mock --json
	code, out, errOut = runTestCLI(t, nil, "hs", "detail", "0901.21.10", "--regime", "EVFTA", "--mock", "--json")
	if code != 0 || errOut != "" {
		t.Fatalf("hs detail --mock: code=%d err=%q", code, errOut)
	}
	var detailResp doslaw.HsCodeDetail
	if err := json.Unmarshal([]byte(out), &detailResp); err != nil {
		t.Fatalf("decode mock detail: %v", err)
	}
	if detailResp.Code != "09012110" || len(detailResp.Rates) != 1 || detailResp.Rates[0].Regime != doslaw.HSTariffRegimeEVFTA {
		t.Fatalf("unexpected mock detail: %+v", detailResp)
	}

	// hs calc --mock --json (USD + EVFTA)
	code, out, errOut = runTestCLI(t, nil, "hs", "calc", "0901.21.10", "--cif", "1000", "--currency", "USD", "--exchange-rate", "25000", "--regime", "EVFTA", "--mock", "--json")
	if code != 0 || errOut != "" {
		t.Fatalf("hs calc --mock: code=%d err=%q", code, errOut)
	}
	var calcResp doslaw.HsTariffCalculateResponse
	if err := json.Unmarshal([]byte(out), &calcResp); err != nil {
		t.Fatalf("decode mock calc: %v", err)
	}
	if calcResp.HsCode != "09012110" || calcResp.CifValueVND != 25000000 || calcResp.ImportDutyVND != 0 || calcResp.VATVND != 2500000 || calcResp.LandedCostVND != 27500000 {
		t.Fatalf("unexpected mock calc: %+v", calcResp)
	}
}

func TestHSPreHTTPValidationAndLoopback(t *testing.T) {
	secret := "dos_sk_hs_loopback_secret_123456"
	var hitCount atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hitCount.Add(1)
		w.Header().Set("Content-Type", "application/json")

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/hs-codes":
			if got := r.URL.Query().Get("q"); got != "laptop" {
				t.Errorf("expected q=laptop, got %q", got)
			}
			if got := r.URL.Query().Get("regime"); got != "EVFTA" {
				t.Errorf("expected regime=EVFTA, got %q", got)
			}
			if got := r.URL.Query().Get("limit"); got != "5" {
				t.Errorf("expected limit=5, got %q", got)
			}
			_ = json.NewEncoder(w).Encode(buildMockHSSearchResponse(&doslaw.HsCodeSearchParams{Q: "laptop", Limit: 5}))

		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/hs-codes/84713020":
			if got := r.URL.Query().Get("regime"); got != "ATIGA" {
				t.Errorf("expected regime=ATIGA, got %q", got)
			}
			_ = json.NewEncoder(w).Encode(buildMockHSDetailResponse("84713020", &doslaw.HsCodeDetailOptions{Regime: doslaw.HSTariffRegimeATIGA}))

		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/hs-codes/calculate":
			bodyBytes, _ := io.ReadAll(r.Body)
			var req doslaw.HsTariffCalculateRequest
			if err := json.Unmarshal(bodyBytes, &req); err != nil {
				t.Errorf("decode calc body: %v", err)
			}
			if req.HsCode != "87032351" || req.Regime != doslaw.HSTariffRegimeMFN || req.CifValue != 500000000 {
				t.Errorf("unexpected calc payload: %+v", req)
			}
			_ = json.NewEncoder(w).Encode(buildMockHSCalculateResponse(&req))

		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/hs-codes/99999999":
			w.WriteHeader(http.StatusUnauthorized)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error": map[string]any{
					"code":    "unauthorized",
					"message": "Invalid token Bearer " + secret + " (" + secret + ")",
				},
			})

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	baseURL := srv.URL + "/v1/law"
	env := map[string]string{"DOS_API_KEY": secret}

	// Pre-HTTP validation failures must NOT hit server
	preHTTPFailCases := [][]string{
		{"hs", "search", "--regime", "INVALID_REGIME", "--endpoint", baseURL},
		{"hs", "search", "--chapter", "8", "--endpoint", baseURL},
		{"hs", "search", "--level", "3", "--endpoint", baseURL},
		{"hs", "search", "--limit", "51", "--endpoint", baseURL},
		{"hs", "detail", "84..30", "--endpoint", baseURL},
		{"hs", "detail", "84713020", "--regime", "BOGUS", "--endpoint", baseURL},
		{"hs", "calc", "84713020", "--cif", "-10", "--endpoint", baseURL},
		{"hs", "calc", "84713020", "--cif", "100", "--currency", "USD", "--endpoint", baseURL},
		{"hs", "calc", "84713020", "--cif", "100", "--regime", "NOPE", "--endpoint", baseURL},
		{"hs", "search", "--endpoint", "http://example.com/v1/law"},
	}
	for _, tc := range preHTTPFailCases {
		code, _, errOut := runTestCLI(t, env, tc...)
		if code != 2 {
			t.Errorf("expected exit 2 for %v, got %d (stderr=%q)", tc, code, errOut)
		}
	}
	if hitCount.Load() != 0 {
		t.Fatalf("expected 0 HTTP requests on pre-HTTP validation errors, got %d", hitCount.Load())
	}

	// Loopback hs search with --endpoint
	code, out, errOut := runTestCLI(t, env, "hs", "search", "laptop", "--regime", "EVFTA", "--limit", "5", "--endpoint", baseURL, "--json")
	if code != 0 || errOut != "" || !strings.Contains(out, "84713020") {
		t.Fatalf("loopback hs search: code=%d out=%q err=%q", code, out, errOut)
	}

	// Loopback hs detail (text output)
	code, out, errOut = runTestCLI(t, env, "hs", "detail", "8471.30.20", "--regime", "ATIGA", "--base-url", baseURL)
	if code != 0 || errOut != "" || !strings.Contains(out, "8471.30.20") || !strings.Contains(out, "Form D") {
		t.Fatalf("loopback hs detail: code=%d out=%q err=%q", code, out, errOut)
	}

	// Loopback hs calc (text output)
	code, out, errOut = runTestCLI(t, env, "hs", "calc", "8703.23.51", "--cif", "500000000", "--regime", "MFN", "--base-url", baseURL)
	if code != 0 || errOut != "" || !strings.Contains(out, "Landed Cost:") {
		t.Fatalf("loopback hs calc: code=%d out=%q err=%q", code, out, errOut)
	}

	// Secret redaction on API error
	code, out, errOut = runTestCLI(t, env, "hs", "detail", "99999999", "--base-url", baseURL)
	if code != 1 {
		t.Fatalf("expected exit 1 on 401, got %d", code)
	}
	if strings.Contains(out, secret) || strings.Contains(errOut, secret) {
		t.Fatalf("leaked secret in output! stdout=%q stderr=%q", out, errOut)
	}
	if !strings.Contains(errOut, "[REDACTED]") {
		t.Fatalf("expected [REDACTED] in stderr, got %q", errOut)
	}

	// Verify all 21 canonical tariff regimes pass pre-HTTP validation in mock mode
	if len(doslaw.HSTariffRegimes) != 21 {
		t.Fatalf("expected 21 regimes, got %d", len(doslaw.HSTariffRegimes))
	}
	for _, r := range doslaw.HSTariffRegimes {
		c, _, e := runTestCLI(t, nil, "hs", "calc", "84713020", "--cif", "1000000", "--regime", string(r), "--mock", "--json")
		if c != 0 || e != "" {
			t.Fatalf("regime %s failed in mock calc: code=%d err=%q", r, c, e)
		}
	}
}
