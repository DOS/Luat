package doslaw

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestConstantsAndParityLists(t *testing.T) {
	if DefaultBaseURL != "https://api.dos.ai/v1/law" {
		t.Errorf("DefaultBaseURL = %q", DefaultBaseURL)
	}
	if DefaultMCPURL != "https://api.dos.ai/mcp/law" {
		t.Errorf("DefaultMCPURL = %q", DefaultMCPURL)
	}
	if SDKVersion != "0.47.0" {
		t.Errorf("SDKVersion = %q", SDKVersion)
	}
	if len(LawErrorCodes) != 13 {
		t.Fatalf("expected 13 LawErrorCodes, got %d", len(LawErrorCodes))
	}
	hasAIDisabled := false
	for _, c := range LawErrorCodes {
		if c == ErrCodeAIDisabled {
			hasAIDisabled = true
		}
	}
	if !hasAIDisabled {
		t.Fatal("LawErrorCodes missing AI_DISABLED")
	}

	expected64 := []VietnamProvinceCode{
		"ha-noi", "ho-chi-minh", "hai-phong", "da-nang", "can-tho", "thua-thien-hue",
		"an-giang", "ba-ria-vung-tau", "bac-giang", "bac-kan", "bac-lieu", "bac-ninh",
		"ben-tre", "binh-dinh", "binh-duong", "binh-phuoc", "binh-thuan", "ca-mau",
		"cao-bang", "dak-lak", "dak-nong", "dien-bien", "dong-nai", "dong-thap",
		"gia-lai", "ha-giang", "ha-nam", "ha-tinh", "hai-duong", "hau-giang",
		"hoa-binh", "hung-yen", "khanh-hoa", "kien-giang", "kon-tum", "lai-chau",
		"lam-dong", "lang-son", "lao-cai", "long-an", "nam-dinh", "nghe-an",
		"ninh-binh", "ninh-thuan", "phu-tho", "phu-yen", "quang-binh", "quang-nam",
		"quang-ngai", "quang-ninh", "quang-tri", "soc-trang", "son-la", "tay-ninh",
		"thai-binh", "thai-nguyen", "thanh-hoa", "tien-giang", "tra-vinh",
		"tuyen-quang", "vinh-long", "vinh-phuc", "yen-bai", "ha-tay",
	}
	if len(VietnamProvinceCodes) != 64 {
		t.Fatalf("expected 64 VietnamProvinceCodes, got %d", len(VietnamProvinceCodes))
	}
	seen := make(map[VietnamProvinceCode]bool, 64)
	for _, code := range VietnamProvinceCodes {
		seen[code] = true
	}
	if len(seen) != 64 {
		t.Fatalf("expected 64 unique VietnamProvinceCodes, got %d", len(seen))
	}
	if !reflect.DeepEqual(VietnamProvinceCodes, expected64) {
		t.Fatalf("VietnamProvinceCodes mismatch with canonical TS/Python list")
	}

	expectedImpactBases := []RegulatoryImpactBasis{
		RegulatoryImpactBasisMappedObligations,
		RegulatoryImpactBasisUnmappedTextChange,
		RegulatoryImpactBasisNoChange,
	}
	if !reflect.DeepEqual(RegulatoryImpactBases, expectedImpactBases) {
		t.Fatalf("RegulatoryImpactBases = %v, want %v", RegulatoryImpactBases, expectedImpactBases)
	}
}

func TestNewClientValidationAndBaseURLJoining(t *testing.T) {
	if _, err := NewClient(""); err == nil {
		t.Fatal("expected error for empty apiKey")
	}
	if _, err := NewClient("dos_sk_test", WithMaxRetries(-1)); err == nil {
		t.Fatal("expected error for negative maxRetries")
	}
	if _, err := NewClient("dos_sk_test", WithMaxRetries(6)); err == nil {
		t.Fatal("expected error for maxRetries > 5")
	}
	if _, err := NewClient("dos_sk_test", WithTimeout(0)); err == nil {
		t.Fatal("expected error for zero timeout")
	}

	rejectedURLs := []string{
		"",
		"http://api.dos.ai/v1/law",
		"http://example.com/v1/law",
		"http://10.0.0.1:8080/v1/law",
		"https://user:pass@api.dos.ai/v1/law",
		"https://api.dos.ai/v1/law?foo=bar",
		"ftp://api.dos.ai/v1/law",
	}
	for _, bad := range rejectedURLs {
		if _, err := NewClient("dos_sk_test", WithBaseURL(bad)); err == nil {
			t.Errorf("expected BaseURL %q to be rejected", bad)
		}
	}

	allowedLoopback := []string{
		"http://127.0.0.1:8080/v1/law",
		"http://localhost:8080/v1/law/",
		"http://[::1]:8080/v1/law",
	}
	for _, okURL := range allowedLoopback {
		if _, err := NewClient("dos_sk_test", WithBaseURL(okURL)); err != nil {
			t.Errorf("expected loopback BaseURL %q to be allowed, got %v", okURL, err)
		}
	}

	var seenURLs []string
	var seenUserAgent string
	mockClient := &http.Client{
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			seenURLs = append(seenURLs, r.URL.String())
			seenUserAgent = r.Header.Get("User-Agent")
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": {"application/json"}},
				Body:       io.NopCloser(strings.NewReader(`{"openapi":"3.1.0"}`)),
			}, nil
		}),
	}

	c1, err := NewClient(
		"dos_sk_test",
		WithBaseURL("https://api.dos.ai/v1/law/"),
		WithHTTPClient(mockClient),
		WithUserAgent("erp-sync/1.2.3"),
	)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c1.SearchLaws(context.Background(), &SearchLawsRequest{Query: "thuế"}); err != nil {
		t.Fatal(err)
	}
	if _, err := c1.GetOpenAPISpec(context.Background()); err != nil {
		t.Fatal(err)
	}

	c2, err := NewClient(
		"dos_sk_test",
		WithBaseURL("https://beta-api.dos.ai/v1/law///"),
		WithHTTPClient(mockClient),
	)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c2.BrowseCatalog(context.Background(), &BrowseCatalogRequest{Domain: "tax"}); err != nil {
		t.Fatal(err)
	}

	wantURLs := []string{
		"https://api.dos.ai/v1/law/search",
		"https://api.dos.ai/v1/law/openapi.json",
		"https://beta-api.dos.ai/v1/law/catalog?domain=tax",
	}
	if !reflect.DeepEqual(seenURLs, wantURLs) {
		t.Fatalf("seenURLs = %#v, want %#v", seenURLs, wantURLs)
	}
	if seenUserAgent != "dos-law-go/"+SDKVersion {
		t.Errorf("default User-Agent = %q, want %q", seenUserAgent, "dos-law-go/"+SDKVersion)
	}
}

func TestAll20RESTEndpoints(t *testing.T) {
	type capturedCall struct {
		Method string
		Path   string
		Query  url.Values
		Body   map[string]any
		Auth   string
	}
	var calls []capturedCall

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var bodyMap map[string]any
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &bodyMap)
		}
		calls = append(calls, capturedCall{
			Method: r.Method,
			Path:   r.URL.Path,
			Query:  r.URL.Query(),
			Body:   bodyMap,
			Auth:   r.Header.Get("Authorization"),
		})

		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/annotations":
			_, _ = io.WriteString(w, `[{"id":"01950000-0000-7000-8000-000000000020","kind":"bookmark","nodeUri":"vn/nd/2020/123-nd-cp/art-10","title":"Bookmark","updatedAt":"2026-12-10T02:00:00Z"}]`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/annotations":
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{"id":"01950000-0000-7000-8000-000000000020","kind":"bookmark","nodeUri":"vn/nd/2020/123-nd-cp/art-10","title":"E-invoice","updatedAt":"2026-12-10T02:00:00Z"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/feedback":
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{"ticketId":"01950000-0000-7000-8000-000000000030","status":"queued_for_review","submittedAt":"2026-12-10T02:00:00Z","category":"text_error","sanitizedTarget":"vn/nd/2020/123-nd-cp/art-10/cl-2","previewMode":false}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/watch/subscriptions":
			w.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(w, `{"subscription_id":"01950000-0000-7000-8000-000000000010","domains":["tax"],"doc_uris":[],"entity_profile_id":null,"webhook_url_host":"example.com","signing_secret_once":"whsec_generated_123456789012345678901234","created_at":"2026-12-10T02:00:00Z"}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/watch/subscriptions":
			_, _ = io.WriteString(w, `{"subscriptions":[{"subscription_id":"01950000-0000-7000-8000-000000000010","domains":["tax"],"doc_uris":[],"entity_profile_id":null,"webhook_url_host":"example.com","active":true,"created_at":"2026-12-10T02:00:00Z"}]}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/citations/verify":
			_, _ = io.WriteString(w, `{"verdict":"supported","citation_exists":true,"effective_on_date":true,"evidence_pack":{"query_as_of_date":"2026-12-12","answer_mode":"knowledge","confidence":"high","evidence":[],"wiki_context":[],"warnings":[]}}`)
		default:
			_, _ = io.WriteString(w, `{"ok":true,"deleted":true,"verdict":"supported"}`)
		}
	}))
	defer srv.Close()

	client, err := NewClient(
		"dos_sk_test_key",
		WithBaseURL(srv.URL+"/v1/law"),
		WithHTTPClient(srv.Client()),
	)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	if _, err := client.BrowseCatalog(ctx, &BrowseCatalogRequest{
		Domain:   "tax",
		DocType:  CatalogDocTypeNghiDinh,
		AsOfDate: "2026-12-12",
		Status:   EffectivenessStatusEffective,
		Issuer:   "Bộ Tài chính & Thuế",
		Year:     2020,
		Sort:     BrowseCatalogSortEffectiveDesc,
		Page:     2,
		Limit:    50,
		Scope:    JurisdictionScopeProvincial,
		Province: "ho-chi-minh",
	}); err != nil {
		t.Fatalf("BrowseCatalog: %v", err)
	}

	if _, err := client.SearchLaws(ctx, &SearchLawsRequest{
		Query:    "hóa đơn điện tử",
		Domains:  []string{"tax"},
		AsOfDate: "2026-01-01",
		MinTier:  QualityTierGold,
		Limit:    10,
		Scope:    JurisdictionScopeAll,
		Province: "ha-noi",
		DocType:  CatalogDocTypeND,
		Status:   EffectivenessStatusAmended,
		Issuer:   "  Chính phủ  ",
		Year:     2020,
		SearchIn: SearchInScopeContent,
	}); err != nil {
		t.Fatalf("SearchLaws: %v", err)
	}

	if _, err := client.GetArticle(ctx, &GetArticleRequest{NodeURI: "vn/nd/2020/123-nd-cp/art-10", AsOfDate: "2025-12-31"}); err != nil {
		t.Fatalf("GetArticle: %v", err)
	}
	if _, err := client.GetLawAsOf(ctx, &GetLawAsOfRequest{DocURI: "vn/nd/2020/123-nd-cp", AsOfDate: "2025-12-31", Locale: LegalLocaleEN}); err != nil {
		t.Fatalf("GetLawAsOf: %v", err)
	}
	if _, err := client.CheckEffectiveness(ctx, &CheckEffectivenessRequest{DocURIOrNodeURI: "vn/nd/2020/123-nd-cp", AsOfDate: "2025-12-31"}); err != nil {
		t.Fatalf("CheckEffectiveness: %v", err)
	}
	if _, err := client.CompareVersions(ctx, &CompareVersionsRequest{NodeURI: "vn/nd/2020/123-nd-cp/art-10", DateA: "2025-01-01", DateB: "2026-07-01"}); err != nil {
		t.Fatalf("CompareVersions: %v", err)
	}
	if _, err := client.GetRelatedLaws(ctx, &GetRelatedLawsRequest{DocURI: "vn/nd/2020/123-nd-cp", Depth: 2}); err != nil {
		t.Fatalf("GetRelatedLaws: %v", err)
	}
	if _, err := client.GetRecentChanges(ctx, &GetRecentChangesRequest{SinceDate: "2026-01-01", Domains: []string{"tax"}}); err != nil {
		t.Fatalf("GetRecentChanges: %v", err)
	}
	if _, err := client.GetWikiTopic(ctx, &GetWikiTopicRequest{SlugOrQuery: "hoa-don-dien-tu"}); err != nil {
		t.Fatalf("GetWikiTopic: %v", err)
	}
	if _, err := client.GetWikiTopicBySlug(ctx, "hoa-don-dien-tu", &GetWikiTopicBySlugOptions{IncludeStale: true}); err != nil {
		t.Fatalf("GetWikiTopicBySlug: %v", err)
	}
	verRes, err := client.VerifyCitation(ctx, &VerifyCitationRequest{ClaimText: "claim", CitedDocNumber: "123/2020/ND-CP"})
	if err != nil || verRes.Verdict != CitationVerdictSupported {
		t.Fatalf("VerifyCitation: res=%+v err=%v", verRes, err)
	}
	if _, err := client.CheckObligations(ctx, &CheckObligationsRequest{EntityProfile: &EntityProfile{EntityType: EntityTypeSME}, PeriodYM: "2026-07"}); err != nil {
		t.Fatalf("CheckObligations: %v", err)
	}
	subs, err := client.ListWatchSubscriptions(ctx)
	if err != nil || len(subs.Subscriptions) != 1 {
		t.Fatalf("ListWatchSubscriptions: %+v err=%v", subs, err)
	}
	hookURL := "https://example.com/hook"
	sub, err := client.SubscribeChanges(ctx, &SubscribeChangesRequest{Domains: []string{"tax"}, WebhookURL: &hookURL})
	if err != nil || sub.WebhookURLHost == nil || *sub.WebhookURLHost != "example.com" {
		t.Fatalf("SubscribeChanges: %+v err=%v", sub, err)
	}
	if _, err := client.DeleteWatchSubscription(ctx, "01950000-0000-7000-8000-000000000010"); err != nil {
		t.Fatalf("DeleteWatchSubscription: %v", err)
	}
	receipt, err := client.SubmitFeedback(ctx, &SubmitFeedbackRequest{
		Category:         FeedbackCategoryTextError,
		Summary:          "Clause 2 wording differs from official gazette PDF.",
		NodeURI:          "vn/nd/2020/123-nd-cp/art-10/cl-2",
		PractitionerRole: PractitionerAccountant,
	})
	if err != nil || receipt.TicketID == "" || receipt.PreviewMode {
		t.Fatalf("SubmitFeedback: %+v err=%v", receipt, err)
	}
	anns, err := client.ListAnnotations(ctx)
	if err != nil || len(anns) != 1 || anns[0].NodeURI != "vn/nd/2020/123-nd-cp/art-10" {
		t.Fatalf("ListAnnotations: %+v err=%v", anns, err)
	}
	ann, err := client.CreateAnnotation(ctx, &CreateAnnotationRequest{
		Kind:    AnnotationKindBookmark,
		NodeURI: "vn/nd/2020/123-nd-cp/art-10",
		Title:   "E-invoice",
	})
	if err != nil || ann.ID == "" {
		t.Fatalf("CreateAnnotation: %+v err=%v", ann, err)
	}
	if _, err := client.DeleteAnnotation(ctx, "01950000-0000-7000-8000-000000000020"); err != nil {
		t.Fatalf("DeleteAnnotation: %v", err)
	}
	if _, err := client.GetOpenAPISpec(ctx); err != nil {
		t.Fatalf("GetOpenAPISpec: %v", err)
	}

	wantRoutes := []string{
		"GET /v1/law/catalog",
		"POST /v1/law/search",
		"GET /v1/law/article",
		"GET /v1/law/as-of",
		"POST /v1/law/effectiveness",
		"POST /v1/law/compare",
		"POST /v1/law/related",
		"POST /v1/law/recent-changes",
		"POST /v1/law/wiki/topics",
		"GET /v1/law/wiki/topics/hoa-don-dien-tu",
		"POST /v1/law/citations/verify",
		"POST /v1/law/compliance/obligations",
		"GET /v1/law/watch/subscriptions",
		"POST /v1/law/watch/subscriptions",
		"DELETE /v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010",
		"POST /v1/law/feedback",
		"GET /v1/law/annotations",
		"POST /v1/law/annotations",
		"DELETE /v1/law/annotations/01950000-0000-7000-8000-000000000020",
		"GET /v1/law/openapi.json",
	}
	if len(calls) != len(wantRoutes) {
		t.Fatalf("called %d routes, want %d", len(calls), len(wantRoutes))
	}
	for i, want := range wantRoutes {
		got := calls[i].Method + " " + calls[i].Path
		if got != want {
			t.Errorf("route[%d] = %q, want %q", i, got, want)
		}
		if calls[i].Auth != "Bearer dos_sk_test_key" {
			t.Errorf("route[%d] Auth = %q", i, calls[i].Auth)
		}
	}

	// Verify key query & payload details
	if calls[0].Query.Get("issuer") != "Bộ Tài chính & Thuế" || calls[0].Query.Get("province") != "ho-chi-minh" {
		t.Errorf("catalog query mismatch: %v", calls[0].Query)
	}
	if calls[1].Body["issuer"] != "Chính phủ" || calls[1].Body["search_in"] != "content" {
		t.Errorf("search body mismatch: %v", calls[1].Body)
	}
	if calls[3].Query.Get("locale") != "en" {
		t.Errorf("as-of locale mismatch: %v", calls[3].Query)
	}
	if calls[9].Query.Get("include_stale") != "true" {
		t.Errorf("wiki slug query mismatch: %v", calls[9].Query)
	}
	if _, hasTenant := calls[13].Body["tenant_org_id"]; hasTenant {
		t.Fatal("SubscribeChanges MUST NEVER send tenant_org_id")
	}
}

func TestValidationRejectsConflictsBeforeHTTP(t *testing.T) {
	var httpCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		httpCalls.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_test", WithBaseURL(srv.URL+"/v1/law"), WithHTTPClient(srv.Client()))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	// Scope=central + province conflicts
	if _, err := client.SearchLaws(ctx, &SearchLawsRequest{
		Query:    "thuế",
		Scope:    JurisdictionScopeCentral,
		Province: "ha-noi",
	}); err == nil {
		t.Error("expected SearchLaws scope=central + province error")
	}
	if _, err := client.BrowseCatalog(ctx, &BrowseCatalogRequest{
		Scope:    JurisdictionScopeCentral,
		Province: "Thành phố Hà Nội",
	}); err == nil {
		t.Error("expected BrowseCatalog scope=central + province error")
	}

	// Advanced search filters validation
	invalidSearches := []*SearchLawsRequest{
		nil,
		{Query: "   "},
		{Query: "thuế", DocType: "invalid_type"},
		{Query: "thuế", Status: "unknown_status"},
		{Query: "thuế", Issuer: strings.Repeat("a", 121)},
		{Query: "thuế", Year: 1900},
		{Query: "thuế", Year: 2101},
		{Query: "thuế", SearchIn: "body"},
		{Query: "thuế", Limit: -1},
	}
	for i, req := range invalidSearches {
		if _, err := client.SearchLaws(ctx, req); err == nil {
			t.Errorf("invalidSearches[%d] expected error, got nil", i)
		}
	}

	if _, err := client.CheckObligations(ctx, &CheckObligationsRequest{PeriodYM: "2026-07"}); err == nil {
		t.Error("expected CheckObligations error when both EntityProfile and EntityProfileID are missing")
	}

	if httpCalls.Load() != 0 {
		t.Fatalf("expected 0 HTTP calls on validation errors, got %d", httpCalls.Load())
	}
}

func TestRetries429And503AndRespectsContextCancellation(t *testing.T) {
	var attempt atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := attempt.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if n == 1 {
			w.Header().Set("Retry-After", "0")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"error":{"type":"rate_limit_error","code":"rate_limit_exceeded","message":"Slow down"}}`)
			return
		}
		if n == 2 {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = io.WriteString(w, `{"error":{"type":"server_error","code":"INTERNAL_ERROR","message":"Temporary outage"}}`)
			return
		}
		_, _ = io.WriteString(w, `{"query_as_of_date":"2026-12-12","answer_mode":"knowledge","confidence":"high","evidence":[],"wiki_context":[],"warnings":[]}`)
	}))
	defer srv.Close()

	client, err := NewClient(
		"dos_sk_retry",
		WithBaseURL(srv.URL+"/v1/law"),
		WithHTTPClient(srv.Client()),
		WithMaxRetries(2),
		WithRetryDelays(time.Millisecond, 50*time.Millisecond),
	)
	if err != nil {
		t.Fatal(err)
	}

	pack, err := client.SearchLaws(context.Background(), &SearchLawsRequest{Query: "thuế"})
	if err != nil {
		t.Fatalf("SearchLaws failed after retries: %v", err)
	}
	if pack.Confidence != ConfidenceHigh || attempt.Load() != 3 {
		t.Fatalf("unexpected retry outcome: pack=%+v attempts=%d", pack, attempt.Load())
	}

	// Fails immediately when Retry-After exceeds retryMaxDelay (e.g., 3600s daily cap)
	var capCalls atomic.Int32
	capSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		capCalls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", "3600")
		w.Header().Set("X-Request-Id", "req-gw-429")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = io.WriteString(w, `{"error":{"type":"rate_limit_error","code":"free_daily_limit_exceeded","message":"Daily cap exceeded"}}`)
	}))
	defer capSrv.Close()

	capClient, err := NewClient(
		"dos_sk_cap",
		WithBaseURL(capSrv.URL+"/v1/law"),
		WithHTTPClient(capSrv.Client()),
		WithMaxRetries(2),
		WithRetryDelays(time.Millisecond, 10*time.Second),
	)
	if err != nil {
		t.Fatal(err)
	}

	_, err = capClient.SearchLaws(context.Background(), &SearchLawsRequest{Query: "thuế"})
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.StatusCode != 429 || apiErr.RetryAfter != 3600*time.Second || apiErr.RequestID != "req-gw-429" {
		t.Fatalf("expected 429 APIError with 3600s RetryAfter, got %#v", err)
	}
	if capCalls.Load() != 1 {
		t.Fatalf("expected 1 call when Retry-After > retryMaxDelay, got %d", capCalls.Load())
	}

	// Never retries mutating routes on 503
	var writeCalls atomic.Int32
	writeSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeCalls.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = io.WriteString(w, `{"error":{"code":"INTERNAL_ERROR","message":"Busy"}}`)
	}))
	defer writeSrv.Close()

	writeClient, err := NewClient(
		"dos_sk_write",
		WithBaseURL(writeSrv.URL+"/v1/law"),
		WithHTTPClient(writeSrv.Client()),
		WithMaxRetries(3),
		WithRetryDelays(time.Millisecond, 50*time.Millisecond),
	)
	if err != nil {
		t.Fatal(err)
	}

	writeHookURL := "https://example.com/hook"
	if _, err := writeClient.SubscribeChanges(context.Background(), &SubscribeChangesRequest{Domains: []string{"tax"}, WebhookURL: &writeHookURL}); err == nil {
		t.Fatal("expected SubscribeChanges error")
	}
	if _, err := writeClient.SubmitFeedback(context.Background(), &SubmitFeedbackRequest{Category: FeedbackCategoryTextError, Summary: "Test feedback summary."}); err == nil {
		t.Fatal("expected SubmitFeedback error")
	}
	if _, err := writeClient.CreateAnnotation(context.Background(), &CreateAnnotationRequest{Kind: AnnotationKindBookmark, NodeURI: "vn/nd/2020/123-nd-cp/art-10", Title: "BM"}); err == nil {
		t.Fatal("expected CreateAnnotation error")
	}
	if writeCalls.Load() != 3 {
		t.Fatalf("expected exactly 3 non-retried calls, got %d", writeCalls.Load())
	}

	// Context cancellation aborts retry sleep promptly
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	slowRetryClient, err := NewClient(
		"dos_sk_ctx",
		WithBaseURL(writeSrv.URL+"/v1/law"),
		WithHTTPClient(writeSrv.Client()),
		WithMaxRetries(3),
		WithRetryDelays(2*time.Second, 5*time.Second),
	)
	if err != nil {
		t.Fatal(err)
	}
	_, err = slowRetryClient.BrowseCatalog(ctx, nil)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected context.DeadlineExceeded during backoff, got %v", err)
	}
}

func TestErrorMapping402AndAIDisabledAndFixtures(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1/law/annotations":
			w.Header().Set("X-Request-Id", "req-gw-402")
			w.WriteHeader(http.StatusPaymentRequired)
			_, _ = io.WriteString(w, `{"error":{"type":"insufficient_quota","code":"tier_entitlement_required","message":"Requires Usage-Based Cloud or Enterprise."}}`)
		case "/v1/law/as-of":
			w.WriteHeader(http.StatusForbidden)
			_, _ = io.WriteString(w, `{"error":{"type":"permission_error","code":"AI_DISABLED","message":"AI synthesis disabled for tenant.","request_id":"req_ai_disabled"}}`)
		case "/v1/law/search":
			data, _ := os.ReadFile(filepath.Join("..", "..", "tests", "conformance", "fixtures", "evidence-pack.enriched.valid.json"))
			_, _ = w.Write(data)
		case "/v1/law/catalog":
			data, _ := os.ReadFile(filepath.Join("..", "..", "tests", "conformance", "fixtures", "browse-catalog.valid.json"))
			_, _ = w.Write(data)
		}
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_test", WithBaseURL(srv.URL+"/v1/law"), WithHTTPClient(srv.Client()), WithMaxRetries(0))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	_, err = client.ListAnnotations(ctx)
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.StatusCode != 402 || apiErr.Type != "insufficient_quota" || apiErr.Code != "tier_entitlement_required" || apiErr.RequestID != "req-gw-402" {
		t.Fatalf("unexpected 402 error: %#v", err)
	}

	_, err = client.GetLawAsOf(ctx, &GetLawAsOfRequest{DocURI: "vn/nd/2020/123-nd-cp", AsOfDate: "2025-12-31", Locale: LegalLocaleEN})
	if !errors.As(err, &apiErr) || apiErr.StatusCode != 403 || apiErr.Code != ErrCodeAIDisabled || apiErr.RequestID != "req_ai_disabled" {
		t.Fatalf("unexpected 403 AI_DISABLED error: %#v", err)
	}

	pack, err := client.SearchLaws(ctx, &SearchLawsRequest{Query: "hóa đơn"})
	if err != nil || len(pack.Evidence) != 3 {
		t.Fatalf("enriched EvidencePack unmarshal failed: pack=%+v err=%v", pack, err)
	}
	if len(pack.Evidence[0].Highlights) != 2 || pack.Evidence[0].Highlights[0].Start != 0 || pack.Evidence[0].Highlights[0].End != 23 {
		t.Errorf("unexpected highlights: %+v", pack.Evidence[0].Highlights)
	}
	if pack.Evidence[2].JurisdictionScope != DocumentJurisdictionScopeProvincial || pack.Evidence[2].ProvinceCode == nil || *pack.Evidence[2].ProvinceCode != "ha-noi" {
		t.Errorf("unexpected provincial evidence item: %+v", pack.Evidence[2])
	}

	cat, err := client.BrowseCatalog(ctx, nil)
	if err != nil || len(cat.Items) != 3 || cat.Facets.TotalDocuments != 3 {
		t.Fatalf("browse-catalog fixture unmarshal failed: cat=%+v err=%v", cat, err)
	}
	if len(cat.Facets.CountsByScope) != 2 || len(cat.Facets.CountsByProvince) != 1 {
		t.Errorf("unexpected catalog facets: %+v", cat.Facets)
	}
}

func TestBrowseCatalogQueryAndDegradedFlag(t *testing.T) {
	if CatalogQueryMaxLength != 160 {
		t.Fatalf("CatalogQueryMaxLength = %d, want 160", CatalogQueryMaxLength)
	}

	var seenQueries []url.Values
	var respIdx atomic.Int32
	responses := []string{
		`{"items":[],"pagination":{"page":1,"limit":20,"total_items":0,"total_pages":0},"facets":{"total_documents":0,"counts_by_domain":[],"counts_by_doc_type":[]},"as_of_date":"2026-12-20"}`,
		`{"items":[],"pagination":{"page":1,"limit":20,"total_items":0,"total_pages":0},"facets":{"total_documents":0,"counts_by_domain":[],"counts_by_doc_type":[]},"as_of_date":"2026-12-20","degraded":false}`,
		`{"items":[],"pagination":{"page":1,"limit":20,"total_items":0,"total_pages":0},"facets":{"total_documents":0,"counts_by_domain":[],"counts_by_doc_type":[]},"as_of_date":"2026-12-20","degraded":true}`,
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenQueries = append(seenQueries, r.URL.Query())
		idx := int(respIdx.Add(1)) - 1
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, responses[idx])
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_test", WithBaseURL(srv.URL+"/v1/law"), WithHTTPClient(srv.Client()), WithMaxRetries(0))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()

	// 1. Trimmed q sent; omitted degraded unmarshals as nil
	cat1, err := client.BrowseCatalog(ctx, &BrowseCatalogRequest{Q: "  hóa đơn điện tử  ", Domain: "tax"})
	if err != nil {
		t.Fatalf("BrowseCatalog trimmed q failed: %v", err)
	}
	if cat1.Degraded != nil {
		t.Errorf("expected nil Degraded when omitted, got %v", *cat1.Degraded)
	}
	if seenQueries[0].Get("q") != "hóa đơn điện tử" || seenQueries[0].Get("domain") != "tax" {
		t.Errorf("unexpected query[0]: %v", seenQueries[0])
	}

	// 2. Whitespace-only q cleanly omitted; degraded=false unmarshals as *false
	cat2, err := client.BrowseCatalog(ctx, &BrowseCatalogRequest{Q: "   \t\n  ", Domain: "tax"})
	if err != nil {
		t.Fatalf("BrowseCatalog whitespace q failed: %v", err)
	}
	if cat2.Degraded == nil || *cat2.Degraded != false {
		t.Errorf("expected Degraded=*false, got %v", cat2.Degraded)
	}
	if seenQueries[1].Has("q") {
		t.Errorf("expected whitespace-only q to be omitted, got %q", seenQueries[1].Get("q"))
	}

	// 3. Exact 160-rune Unicode string passes (even with surrounding whitespace); degraded=true unmarshals as *true
	exact160 := strings.Repeat("đ", CatalogQueryMaxLength)
	cat3, err := client.BrowseCatalog(ctx, &BrowseCatalogRequest{Q: "  " + exact160 + "  "})
	if err != nil {
		t.Fatalf("BrowseCatalog 160-rune q failed: %v", err)
	}
	if cat3.Degraded == nil || *cat3.Degraded != true {
		t.Errorf("expected Degraded=*true, got %v", cat3.Degraded)
	}
	if seenQueries[2].Get("q") != exact160 {
		t.Errorf("expected 160-rune trimmed q, got len=%d", len(seenQueries[2].Get("q")))
	}

	// 4. 161-rune Unicode and ASCII strings rejected before HTTP
	for _, over := range []string{strings.Repeat("đ", CatalogQueryMaxLength+1), strings.Repeat("a", CatalogQueryMaxLength+1)} {
		if _, err := client.BrowseCatalog(ctx, &BrowseCatalogRequest{Q: over}); err == nil {
			t.Errorf("expected error for 161-rune q, got nil")
		}
	}
	if len(seenQueries) != 3 {
		t.Fatalf("expected 0 HTTP calls for over-length q, got total %d calls", len(seenQueries))
	}
}
