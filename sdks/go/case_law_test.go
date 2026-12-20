package doslaw

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestCaseLawConstants(t *testing.T) {
	wantStatuses := []CaseLawStatus{
		CaseLawStatusActive,
		CaseLawStatusSuperseded,
		CaseLawStatusRevoked,
	}
	if !reflect.DeepEqual(CaseLawStatuses, wantStatuses) {
		t.Fatalf("CaseLawStatuses = %v, want %v", CaseLawStatuses, wantStatuses)
	}

	wantDomains := []CaseLawDomain{
		CaseLawDomainDanSu,
		CaseLawDomainHinhSu,
		CaseLawDomainHanhChinh,
		CaseLawDomainKinhDoanhThuongMai,
		CaseLawDomainLaoDong,
		CaseLawDomainHonNhanGiaDinh,
		CaseLawDomainDatDai,
		CaseLawDomainThueTaiChinh,
		CaseLawDomainKhac,
	}
	if !reflect.DeepEqual(CaseLawDomains, wantDomains) {
		t.Fatalf("CaseLawDomains = %v, want %v", CaseLawDomains, wantDomains)
	}

	if AnleSourceURLPrefix != "https://anle.toaan.gov.vn/" {
		t.Fatalf("AnleSourceURLPrefix = %q, want https://anle.toaan.gov.vn/", AnleSourceURLPrefix)
	}
}

func TestIsValidCaseLawSlug(t *testing.T) {
	valid := []string{
		"an-le-so-01-2016-al",
		"  an-le-so-70-2023-al  ",
		"a",
		"0",
		strings.Repeat("a", 160),
	}
	for _, s := range valid {
		if !IsValidCaseLawSlug(s) {
			t.Errorf("IsValidCaseLawSlug(%q) = false, want true", s)
		}
	}

	invalid := []string{
		"",
		"   ",
		"An-Le-01",
		"an_le_01",
		"-an-le-01",
		"an-le-01-",
		"an-le--01",
		"an le 01",
		"án-lệ-01",
		"../an-le-01",
		"an-le-01/extra",
		strings.Repeat("a", 161),
	}
	for _, s := range invalid {
		if IsValidCaseLawSlug(s) {
			t.Errorf("IsValidCaseLawSlug(%q) = true, want false", s)
		}
	}
}

func TestClientSearchCaseLawPrecedentsAndGetDetail(t *testing.T) {
	var seenSearchQuery string
	var seenDetailPath string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/case-law":
			seenSearchQuery = r.URL.RawQuery
			_, _ = w.Write([]byte(`{
				"items": [{
					"id": "01950000-0000-7000-8000-000000000101",
					"slug": "an-le-so-01-2016-al",
					"precedent_number": "01/2016/AL",
					"title": "Án lệ số 01/2016/AL về vụ án giết người",
					"decision_number": "220/QĐ-CA",
					"promulgated_date": "2016-04-06",
					"effective_date": "2016-06-01",
					"status": "active",
					"domain_slug": "hinh-su",
					"legal_issue": "Định tội danh giết người trong trường hợp có đồng phạm",
					"situation_summary": "Tình huống án lệ mẫu",
					"legal_solution": "Giải pháp pháp lý mẫu",
					"source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chi-tiet-an-le?dDocName=TAND001",
					"updated_at": "2026-12-20T00:00:00Z",
					"legal_basis_count": 2,
					"linked_legal_basis_count": 1
				}],
				"total": 1,
				"page": 1,
				"limit": 10,
				"facets": {
					"domains": [{"domain_slug": "hinh-su", "count": 1}],
					"statuses": [{"status": "active", "count": 1}],
					"years": [{"year": 2016, "count": 1}]
				}
			}`))
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/case-law/an-le-so-01-2016-al":
			seenDetailPath = r.URL.Path
			_, _ = w.Write([]byte(`{
				"id": "01950000-0000-7000-8000-000000000101",
				"slug": "an-le-so-01-2016-al",
				"precedent_number": "01/2016/AL",
				"title": "Án lệ số 01/2016/AL về vụ án giết người",
				"decision_number": "220/QĐ-CA",
				"promulgated_date": "2016-04-06",
				"effective_date": "2016-06-01",
				"status": "active",
				"domain_slug": "hinh-su",
				"legal_issue": "Định tội danh giết người",
				"situation_summary": "Tình huống án lệ mẫu",
				"legal_solution": "Giải pháp pháp lý mẫu",
				"source_url": "https://anle.toaan.gov.vn/webcenter/portal/anle/chi-tiet-an-le?dDocName=TAND001",
				"updated_at": "2026-12-20T00:00:00Z",
				"legal_basis_count": 1,
				"linked_legal_basis_count": 1,
				"full_text": "Toàn văn Án lệ số 01/2016/AL",
				"legal_bases": [{
					"id": "01950000-0000-7000-8000-000000000201",
					"citation_text": "Điều 93 Bộ luật Hình sự năm 1999",
					"doc_uri": "vn/bl/1999/15-1999-qh10",
					"node_uri": "vn/bl/1999/15-1999-qh10/art-93",
					"linked_doc_title": "Bộ luật Hình sự 1999",
					"ordinal": 0
				}]
			}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"code":"NOT_FOUND","message":"not found"}}`))
		}
	}))
	defer srv.Close()

	client, err := NewClient("dos_live_test_key", WithBaseURL(srv.URL+"/v1/law"), WithMaxRetries(0))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	ctx := context.Background()

	// Empty / nil input works and sends no query params
	emptyRes, err := client.SearchCaseLawPrecedents(ctx, nil)
	if err != nil {
		t.Fatalf("SearchCaseLawPrecedents(nil): %v", err)
	}
	if seenSearchQuery != "" {
		t.Fatalf("expected empty query for nil input, got %q", seenSearchQuery)
	}
	if emptyRes.Total != 1 || len(emptyRes.Items) != 1 {
		t.Fatalf("unexpected emptyRes: %+v", emptyRes)
	}

	// Filtered search
	res, err := client.SearchCaseLawPrecedents(ctx, &CaseLawSearchInput{
		Q:      "  đồng phạm  ",
		Domain: CaseLawDomainHinhSu,
		Status: CaseLawStatusActive,
		Year:   2016,
		DocURI: "vn/bl/1999/15-1999-qh10",
		Page:   1,
		Limit:  10,
	})
	if err != nil {
		t.Fatalf("SearchCaseLawPrecedents: %v", err)
	}
	if !strings.Contains(seenSearchQuery, "domain=hinh-su") ||
		!strings.Contains(seenSearchQuery, "status=active") ||
		!strings.Contains(seenSearchQuery, "year=2016") ||
		!strings.Contains(seenSearchQuery, "doc_uri=vn%2Fbl%2F1999%2F15-1999-qh10") ||
		!strings.Contains(seenSearchQuery, "page=1") ||
		!strings.Contains(seenSearchQuery, "limit=10") {
		t.Fatalf("unexpected query string: %q", seenSearchQuery)
	}
	if len(res.Facets.Domains) != 1 || res.Facets.Domains[0].DomainSlug != CaseLawDomainHinhSu {
		t.Fatalf("unexpected facets: %+v", res.Facets)
	}

	// Get detail (with whitespace trimming)
	detail, err := client.GetCaseLawPrecedent(ctx, "  an-le-so-01-2016-al  ")
	if err != nil {
		t.Fatalf("GetCaseLawPrecedent: %v", err)
	}
	if seenDetailPath != "/v1/law/case-law/an-le-so-01-2016-al" {
		t.Fatalf("seenDetailPath = %q", seenDetailPath)
	}
	if detail.FullText == "" || len(detail.LegalBases) != 1 || detail.LegalBases[0].DocURI == nil || *detail.LegalBases[0].DocURI != "vn/bl/1999/15-1999-qh10" {
		t.Fatalf("unexpected detail: %+v", detail)
	}
}

func TestCaseLawClientValidation(t *testing.T) {
	client, err := NewClient("dos_live_test_key", WithBaseURL("http://127.0.0.1:1/v1/law"), WithMaxRetries(0))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	ctx := context.Background()

	badSearches := []struct {
		name  string
		input *CaseLawSearchInput
	}{
		{"whitespace-only q", &CaseLawSearchInput{Q: "   "}},
		{"q too long", &CaseLawSearchInput{Q: strings.Repeat("a", 301)}},
		{"invalid domain", &CaseLawSearchInput{Domain: CaseLawDomain("unknown")}},
		{"invalid status", &CaseLawSearchInput{Status: CaseLawStatus("draft")}},
		{"year too low", &CaseLawSearchInput{Year: 1999}},
		{"year too high", &CaseLawSearchInput{Year: 2101}},
		{"invalid doc_uri (node URI)", &CaseLawSearchInput{DocURI: "vn/nd/2020/123-nd-cp/art-10"}},
		{"invalid doc_uri (garbage)", &CaseLawSearchInput{DocURI: "not-a-uri"}},
		{"negative page", &CaseLawSearchInput{Page: -1}},
		{"page too high", &CaseLawSearchInput{Page: 201}},
		{"negative limit", &CaseLawSearchInput{Limit: -1}},
		{"limit too high", &CaseLawSearchInput{Limit: 51}},
	}
	for _, tc := range badSearches {
		if _, err := client.SearchCaseLawPrecedents(ctx, tc.input); err == nil {
			t.Errorf("SearchCaseLawPrecedents(%s): expected error, got nil", tc.name)
		}
	}

	badSlugs := []string{"", "   ", "Upper-Case", "../traversal", "an--le", strings.Repeat("a", 161)}
	for _, s := range badSlugs {
		if _, err := client.GetCaseLawPrecedent(ctx, s); err == nil {
			t.Errorf("GetCaseLawPrecedent(%q): expected error, got nil", s)
		}
	}
}

func TestMCPCaseLawTools(t *testing.T) {
	var seenTool string
	var seenArgs map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var rpcReq struct {
			ID     int64  `json:"id"`
			Method string `json:"method"`
			Params struct {
				Name      string         `json:"name"`
				Arguments map[string]any `json:"arguments"`
			} `json:"params"`
		}
		if err := json.NewDecoder(r.Body).Decode(&rpcReq); err != nil {
			t.Errorf("decode rpc request: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		seenTool = rpcReq.Params.Name
		seenArgs = rpcReq.Params.Arguments

		w.Header().Set("Content-Type", "application/json")
		resp := map[string]any{
			"jsonrpc": "2.0",
			"id":      rpcReq.ID,
			"result": map[string]any{
				"content": []map[string]any{{"type": "text", "text": "ok"}},
				"structuredContent": map[string]any{
					"ok":   true,
					"tool": seenTool,
				},
			},
		}
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer srv.Close()

	mcp, err := NewMCPClient("dos_live_test_key", WithMCPEndpoint(srv.URL), WithMCPMaxRetries(0))
	if err != nil {
		t.Fatalf("NewMCPClient: %v", err)
	}
	ctx := context.Background()

	// SearchPrecedents with nil input sends {}
	res, err := mcp.SearchPrecedents(ctx, nil)
	if err != nil || res == nil || seenTool != "search_precedents" {
		t.Fatalf("SearchPrecedents(nil) failed: tool=%q res=%+v err=%v", seenTool, res, err)
	}

	// SearchPrecedents with filters
	res, err = mcp.SearchPrecedents(ctx, &CaseLawSearchInput{
		Q:      "tranh chấp đất đai",
		Domain: CaseLawDomainDatDai,
		Status: CaseLawStatusActive,
		Year:   2023,
		Page:   2,
		Limit:  25,
	})
	if err != nil || res == nil || seenTool != "search_precedents" {
		t.Fatalf("SearchPrecedents filtered failed: tool=%q res=%+v err=%v", seenTool, res, err)
	}
	if seenArgs["domain"] != "dat-dai" || seenArgs["status"] != "active" {
		t.Fatalf("unexpected MCP search_precedents args: %+v", seenArgs)
	}

	// GetPrecedent valid
	res, err = mcp.GetPrecedent(ctx, &GetCaseLawPrecedentInput{Slug: "  an-le-so-70-2023-al  "})
	if err != nil || res == nil || seenTool != "get_precedent" || seenArgs["slug"] != "an-le-so-70-2023-al" {
		t.Fatalf("GetPrecedent failed: tool=%q args=%+v res=%+v err=%v", seenTool, seenArgs, res, err)
	}

	// Validation errors
	if _, err := mcp.SearchPrecedents(ctx, &CaseLawSearchInput{Limit: 51}); err == nil {
		t.Errorf("MCP SearchPrecedents(limit=51): expected error, got nil")
	}
	if _, err := mcp.GetPrecedent(ctx, nil); err == nil {
		t.Errorf("MCP GetPrecedent(nil): expected error, got nil")
	}
	if _, err := mcp.GetPrecedent(ctx, &GetCaseLawPrecedentInput{Slug: "Invalid_Slug"}); err == nil {
		t.Errorf("MCP GetPrecedent(invalid slug): expected error, got nil")
	}
}
