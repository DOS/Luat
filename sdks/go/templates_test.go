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

func TestTemplateConstants(t *testing.T) {
	wantSourceTypes := []TemplateSourceType{
		TemplateSourceProcedureAttachment,
		TemplateSourceStatutoryAppendix,
	}
	if !reflect.DeepEqual(TemplateSourceTypes, wantSourceTypes) {
		t.Fatalf("TemplateSourceTypes = %v, want %v", TemplateSourceTypes, wantSourceTypes)
	}

	wantSourceFilters := []TemplateSourceFilter{
		TemplateSourceFilterAll,
		TemplateSourceFilterProcedure,
		TemplateSourceFilterAppendix,
	}
	if !reflect.DeepEqual(TemplateSourceFilters, wantSourceFilters) {
		t.Fatalf("TemplateSourceFilters = %v, want %v", TemplateSourceFilters, wantSourceFilters)
	}

	wantStatuses := []TemplateEffectivenessStatus{
		TemplateStatusValid,
		TemplateStatusAmended,
		TemplateStatusExpired,
		TemplateStatusNotYetEffective,
		TemplateStatusUnknown,
	}
	if !reflect.DeepEqual(TemplateEffectivenessStatuses, wantStatuses) {
		t.Fatalf("TemplateEffectivenessStatuses = %v, want %v", TemplateEffectivenessStatuses, wantStatuses)
	}

	wantStatusFilters := []TemplateStatusFilter{
		TemplateStatusFilterAll,
		TemplateStatusFilterValid,
		TemplateStatusFilterAmended,
		TemplateStatusFilterExpired,
	}
	if !reflect.DeepEqual(TemplateStatusFilters, wantStatusFilters) {
		t.Fatalf("TemplateStatusFilters = %v, want %v", TemplateStatusFilters, wantStatusFilters)
	}

	wantFileTypes := []TemplateFileType{
		TemplateFileTypeDOCX,
		TemplateFileTypeDOC,
		TemplateFileTypePDF,
		TemplateFileTypeHTML,
	}
	if !reflect.DeepEqual(TemplateFileTypes, wantFileTypes) {
		t.Fatalf("TemplateFileTypes = %v, want %v", TemplateFileTypes, wantFileTypes)
	}
}

func TestIsValidTemplateID(t *testing.T) {
	valid := []string{
		"proc:1.000123-mau-01",
		"app:vn_nd_2020_123.app-1",
		"  proc:A0_b.c-9  ",
		"app:1",
		"proc:" + strings.Repeat("a", 191),
	}
	for _, id := range valid {
		if !IsValidTemplateID(id) {
			t.Errorf("IsValidTemplateID(%q) = false, want true", id)
		}
	}

	invalid := []string{
		"",
		"   ",
		"app:",
		"proc:",
		"other:12345",
		"proc:-leading-hyphen",
		"app:.leading-dot",
		"proc:_leading-underscore",
		"proc:has space",
		"proc:../traversal",
		"proc:a/b",
		"PROC:123",
		"proc:" + strings.Repeat("a", 192),
	}
	for _, id := range invalid {
		if IsValidTemplateID(id) {
			t.Errorf("IsValidTemplateID(%q) = true, want false", id)
		}
	}
}

func TestSanitizeOfficialGovDownloadURL(t *testing.T) {
	validCases := []struct {
		raw  string
		want string
	}{
		{
			"https://dichvucong.gov.vn/files/mau-01.docx",
			"https://dichvucong.gov.vn/files/mau-01.docx",
		},
		{
			"  HTTPS://CSDL.DICHVUCONG.GOV.VN:443/mau-02.pdf?ver=1  ",
			"https://csdl.dichvucong.gov.vn/mau-02.pdf?ver=1",
		},
		{
			"https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=123",
			"https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=123",
		},
		{
			"https://www.vbpl.vn/files/phu-luc.doc",
			"https://www.vbpl.vn/files/phu-luc.doc",
		},
		{
			"https://quochoi.vn/content/vbpq/Lists/Documents/Attachments/1/mau.pdf",
			"https://quochoi.vn/content/vbpq/Lists/Documents/Attachments/1/mau.pdf",
		},
		{
			"https://duthaoonline.quochoi.vn/file.html",
			"https://duthaoonline.quochoi.vn/file.html",
		},
	}
	for _, tc := range validCases {
		got := SanitizeOfficialGovDownloadURL(tc.raw)
		if got != tc.want {
			t.Errorf("SanitizeOfficialGovDownloadURL(%q) = %q, want %q", tc.raw, got, tc.want)
		}
	}

	invalidCases := []string{
		"",
		"   ",
		"http://dichvucong.gov.vn/mau.docx",
		"javascript:alert(1)",
		"data:text/html,hi",
		"ftp://dichvucong.gov.vn/mau.docx",
		"https://gov.vn/mau.docx",
		"https://.gov.vn/mau.docx",
		"https://evilgov.vn/mau.docx",
		"https://gov.vn.evil.com/mau.docx",
		"https://evilvbpl.vn/mau.docx",
		"https://vbpl.vn.evil.com/mau.docx",
		"https://evilquochoi.vn/mau.docx",
		"https://example.com/mau.docx",
		"https://dichvucong.gov.vn:8443/mau.docx",
		"https://dichvucong.gov.vn:0443/mau.docx",
		"https://dichvucong.gov.vn:/mau.docx",
		"https://user:pass@dichvucong.gov.vn/mau.docx",
		"https://@dichvucong.gov.vn/mau.docx",
		"https://dichvucong.gov.vn/mau 01.docx",
		"https://dichvucong.gov.vn/mau.docx\n",
		"https://dichvucong.gov.vn/mau\x00.docx",
		"https://dichvucong.gov.vn./mau.docx",
		"https://dichvucong.gov.vn/" + strings.Repeat("a", 2048),
	}
	for _, raw := range invalidCases {
		if got := SanitizeOfficialGovDownloadURL(raw); got != "" {
			t.Errorf("SanitizeOfficialGovDownloadURL(%q) = %q, want empty", raw, got)
		}
	}
}

func TestClientListTemplatesAndGetDetail(t *testing.T) {
	var seenListQuery string
	var seenDetailRequestURI string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates":
			seenListQuery = r.URL.RawQuery
			_, _ = w.Write([]byte(`{
				"items": [{
					"id": "proc:1.000123-mau-01",
					"title": "Mẫu tờ khai đăng ký doanh nghiệp",
					"form_code": "Phụ lục I-2",
					"source_type": "procedure_attachment",
					"domain": "doanh-nghiep",
					"issuing_body": "Bộ Kế hoạch và Đầu tư",
					"legal_basis_doc_uri": "vn/tt/2021/01-2021-tt-bkhdt",
					"legal_basis_doc_number": "01/2021/TT-BKHĐT",
					"effectiveness_status": "valid",
					"download_url": "https://dichvucong.gov.vn/files/mau-i-2.docx",
					"file_type": "docx",
					"reader_node_uri": "vn/tt/2021/01-2021-tt-bkhdt/app-1",
					"procedure_code": "1.000123",
					"procedure_slug": "dang-ky-thanh-lap-cong-ty-tnhh",
					"procedure_name": "Đăng ký thành lập công ty TNHH",
					"updated_at": "2026-12-20T00:00:00Z"
				}],
				"pagination": {
					"page": 1,
					"limit": 20,
					"total_items": 1,
					"total_pages": 1
				},
				"as_of_date": "2026-12-20",
				"filters": {
					"q": "đăng ký doanh nghiệp",
					"domain": "doanh-nghiep",
					"source_type": "procedure",
					"status": "valid"
				},
				"counts_by_source": {
					"all": 1,
					"procedure": 1,
					"appendix": 0
				},
				"available_domains": ["doanh-nghiep", "thue"]
			}`))
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates/proc:1.000123-mau-01":
			seenDetailRequestURI = r.RequestURI
			_, _ = w.Write([]byte(`{
				"id": "proc:1.000123-mau-01",
				"title": "Mẫu tờ khai đăng ký doanh nghiệp",
				"form_code": "Phụ lục I-2",
				"source_type": "procedure_attachment",
				"domain": "doanh-nghiep",
				"issuing_body": "Bộ Kế hoạch và Đầu tư",
				"legal_basis_doc_uri": "vn/tt/2021/01-2021-tt-bkhdt",
				"legal_basis_doc_number": "01/2021/TT-BKHĐT",
				"effectiveness_status": "valid",
				"download_url": "https://dichvucong.gov.vn/files/mau-i-2.docx",
				"file_type": "docx",
				"reader_node_uri": "vn/tt/2021/01-2021-tt-bkhdt/app-1",
				"procedure_code": "1.000123",
				"updated_at": "2026-12-20T00:00:00Z",
				"as_of_date": "2026-12-20",
				"file_name": "mau-i-2.docx",
				"component_name": "Giấy đề nghị đăng ký doanh nghiệp",
				"preview_text": "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM...",
				"legal_bases": [{
					"doc_uri": "vn/tt/2021/01-2021-tt-bkhdt",
					"doc_number": "01/2021/TT-BKHĐT",
					"doc_title": "Thông tư 01/2021/TT-BKHĐT",
					"effectiveness_status": "valid"
				}],
				"source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.000123"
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

	// Empty / nil input
	emptyRes, err := client.ListTemplates(ctx, nil)
	if err != nil {
		t.Fatalf("ListTemplates(nil): %v", err)
	}
	if seenListQuery != "" {
		t.Fatalf("expected empty query for nil input, got %q", seenListQuery)
	}
	if len(emptyRes.Items) != 1 || emptyRes.Pagination.TotalItems != 1 || emptyRes.CountsBySource == nil || emptyRes.CountsBySource.Procedure != 1 {
		t.Fatalf("unexpected emptyRes: %+v", emptyRes)
	}

	// Filtered list
	res, err := client.ListTemplates(ctx, &ListTemplatesInput{
		Q:          "  đăng ký doanh nghiệp  ",
		Domain:     "doanh-nghiep",
		SourceType: TemplateSourceFilterProcedure,
		Status:     TemplateStatusFilterValid,
		AsOfDate:   "2026-12-20",
		Page:       1,
		Limit:      20,
	})
	if err != nil {
		t.Fatalf("ListTemplates filtered: %v", err)
	}
	if !strings.Contains(seenListQuery, "domain=doanh-nghiep") ||
		!strings.Contains(seenListQuery, "source_type=procedure") ||
		!strings.Contains(seenListQuery, "status=valid") ||
		!strings.Contains(seenListQuery, "as_of_date=2026-12-20") ||
		!strings.Contains(seenListQuery, "page=1") ||
		!strings.Contains(seenListQuery, "limit=20") {
		t.Fatalf("unexpected list query: %q", seenListQuery)
	}
	if len(res.AvailableDomains) != 2 {
		t.Fatalf("unexpected available_domains: %+v", res.AvailableDomains)
	}

	// GetTemplateByID encodes ':' as '%3A' on wire and passes as_of_date
	detail, err := client.GetTemplateByID(ctx, "  proc:1.000123-mau-01  ", &GetTemplateOptions{AsOfDate: "2026-12-20"})
	if err != nil {
		t.Fatalf("GetTemplateByID: %v", err)
	}
	if seenDetailRequestURI != "/v1/law/templates/proc%3A1.000123-mau-01?as_of_date=2026-12-20" {
		t.Fatalf("seenDetailRequestURI = %q, want percent-encoded colon and as_of_date", seenDetailRequestURI)
	}
	if detail.ID != "proc:1.000123-mau-01" || len(detail.LegalBases) != 1 || detail.FileName == nil || *detail.FileName != "mau-i-2.docx" {
		t.Fatalf("unexpected detail: %+v", detail)
	}

	// GetTemplate alias works identically
	detailAlias, err := client.GetTemplate(ctx, "proc:1.000123-mau-01", nil)
	if err != nil {
		t.Fatalf("GetTemplate alias: %v", err)
	}
	if seenDetailRequestURI != "/v1/law/templates/proc%3A1.000123-mau-01" || detailAlias.ID != "proc:1.000123-mau-01" {
		t.Fatalf("unexpected GetTemplate alias result: uri=%q detail=%+v", seenDetailRequestURI, detailAlias)
	}
}

func TestTemplatesClientValidation(t *testing.T) {
	client, err := NewClient("dos_live_test_key", WithBaseURL("http://127.0.0.1:1/v1/law"), WithMaxRetries(0))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	ctx := context.Background()

	badLists := []struct {
		name  string
		input *ListTemplatesInput
	}{
		{"whitespace-only q", &ListTemplatesInput{Q: "   "}},
		{"q too long", &ListTemplatesInput{Q: strings.Repeat("a", 201)}},
		{"whitespace-only domain", &ListTemplatesInput{Domain: "   "}},
		{"domain too long", &ListTemplatesInput{Domain: strings.Repeat("d", 161)}},
		{"invalid source_type", &ListTemplatesInput{SourceType: TemplateSourceFilter("invalid")}},
		{"invalid status", &ListTemplatesInput{Status: TemplateStatusFilter("unknown")}},
		{"invalid as_of_date format", &ListTemplatesInput{AsOfDate: "20-12-2026"}},
		{"invalid calendar date", &ListTemplatesInput{AsOfDate: "2026-02-30"}},
		{"negative page", &ListTemplatesInput{Page: -1}},
		{"page too high", &ListTemplatesInput{Page: 1001}},
		{"negative limit", &ListTemplatesInput{Limit: -1}},
		{"limit too high", &ListTemplatesInput{Limit: 101}},
	}
	for _, tc := range badLists {
		if _, err := client.ListTemplates(ctx, tc.input); err == nil {
			t.Errorf("ListTemplates(%s): expected error, got nil", tc.name)
		}
	}

	badIDs := []string{"", "   ", "bad:123", "proc:../etc", "app:", "proc:-bad"}
	for _, id := range badIDs {
		if _, err := client.GetTemplateByID(ctx, id, nil); err == nil {
			t.Errorf("GetTemplateByID(%q): expected error, got nil", id)
		}
	}
	if _, err := client.GetTemplateByID(ctx, "proc:1.000123-mau-01", &GetTemplateOptions{AsOfDate: "2026-99-99"}); err == nil {
		t.Errorf("GetTemplateByID invalid as_of_date: expected error, got nil")
	}
}

func TestMCPTemplateTools(t *testing.T) {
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
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      rpcReq.ID,
			"result": map[string]any{
				"content": []map[string]any{{"type": "text", "text": "ok"}},
				"structuredContent": map[string]any{
					"ok":   true,
					"tool": seenTool,
				},
			},
		})
	}))
	defer srv.Close()

	mcp, err := NewMCPClient("dos_live_test_key", WithMCPEndpoint(srv.URL), WithMCPMaxRetries(0))
	if err != nil {
		t.Fatalf("NewMCPClient: %v", err)
	}
	ctx := context.Background()

	// SearchTemplates nil
	res, err := mcp.SearchTemplates(ctx, nil)
	if err != nil || res == nil || seenTool != "search_templates" {
		t.Fatalf("SearchTemplates(nil) failed: tool=%q res=%+v err=%v", seenTool, res, err)
	}

	// SearchTemplates filtered
	res, err = mcp.SearchTemplates(ctx, &ListTemplatesInput{
		Q:          "tờ khai thuế",
		SourceType: TemplateSourceFilterAppendix,
		Status:     TemplateStatusFilterValid,
		AsOfDate:   "2026-12-20",
		Page:       2,
		Limit:      25,
	})
	if err != nil || res == nil || seenTool != "search_templates" {
		t.Fatalf("SearchTemplates filtered failed: tool=%q res=%+v err=%v", seenTool, res, err)
	}
	if seenArgs["source_type"] != "appendix" || seenArgs["status"] != "valid" || seenArgs["as_of_date"] != "2026-12-20" {
		t.Fatalf("unexpected MCP search_templates args: %+v", seenArgs)
	}

	// GetTemplate valid
	res, err = mcp.GetTemplate(ctx, &GetTemplateInput{ID: "  app:vn_tt_2021_80_app-1  ", AsOfDate: "2026-12-20"})
	if err != nil || res == nil || seenTool != "get_template" || seenArgs["id"] != "app:vn_tt_2021_80_app-1" || seenArgs["as_of_date"] != "2026-12-20" {
		t.Fatalf("GetTemplate failed: tool=%q args=%+v res=%+v err=%v", seenTool, seenArgs, res, err)
	}

	// Validation errors
	if _, err := mcp.SearchTemplates(ctx, &ListTemplatesInput{Limit: 101}); err == nil {
		t.Errorf("MCP SearchTemplates(limit=101): expected error, got nil")
	}
	if _, err := mcp.GetTemplate(ctx, nil); err == nil {
		t.Errorf("MCP GetTemplate(nil): expected error, got nil")
	}
	if _, err := mcp.GetTemplate(ctx, &GetTemplateInput{ID: "bad:123"}); err == nil {
		t.Errorf("MCP GetTemplate(invalid id): expected error, got nil")
	}
	if _, err := mcp.GetTemplate(ctx, &GetTemplateInput{ID: "proc:123", AsOfDate: "invalid"}); err == nil {
		t.Errorf("MCP GetTemplate(invalid as_of_date): expected error, got nil")
	}
}
