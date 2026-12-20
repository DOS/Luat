package doslaw

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
)

func TestTemplateConstants(t *testing.T) {
	wantSourceTypes := []TemplateSourceType{
		TemplateSourceProcedureAttachment,
		TemplateSourceStatutoryAppendix,
		TemplateSourceCuratedContract,
	}
	if !reflect.DeepEqual(TemplateSourceTypes, wantSourceTypes) {
		t.Fatalf("TemplateSourceTypes = %v, want %v", TemplateSourceTypes, wantSourceTypes)
	}

	wantSourceFilters := []TemplateSourceFilter{
		TemplateSourceFilterAll,
		TemplateSourceFilterCuratedContract,
		TemplateSourceFilterProcedure,
		TemplateSourceFilterAppendix,
	}
	if !reflect.DeepEqual(TemplateSourceFilters, wantSourceFilters) {
		t.Fatalf("TemplateSourceFilters = %v, want %v", TemplateSourceFilters, wantSourceFilters)
	}

	wantLanguages := []TemplateLanguage{
		TemplateLanguageVI,
		TemplateLanguageVIEN,
	}
	if !reflect.DeepEqual(TemplateLanguages, wantLanguages) {
		t.Fatalf("TemplateLanguages = %v, want %v", TemplateLanguages, wantLanguages)
	}

	wantCategories := []CuratedContractCategory{
		CuratedContractCategoryLaoDongNhanSu,
		CuratedContractCategoryThuongMaiDichVu,
		CuratedContractCategoryBatDongSanThue,
		CuratedContractCategoryDoanhNghiepDauTu,
		CuratedContractCategoryDanSu,
	}
	if !reflect.DeepEqual(CuratedContractCategories, wantCategories) {
		t.Fatalf("CuratedContractCategories = %v, want %v", CuratedContractCategories, wantCategories)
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
		"curated:a",
		"curated:hdld-khong-xac-dinh-thoi-han",
		"  curated:nda-bilingual-vi-en  ",
		"curated:" + strings.Repeat("a", 120),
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
		"curated:",
		"curated:HDLD",
		"curated:hdld--01",
		"curated:-leading",
		"curated:trailing-",
		"curated:has_underscore",
		"curated:has.dot",
		"curated:../traversal",
		"curated:" + strings.Repeat("a", 121),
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

func TestIsValidCuratedTemplateIDAndDocxPath(t *testing.T) {
	validCurated := []string{
		"curated:a",
		"curated:hdld-khong-xac-dinh-thoi-han",
		"  curated:hop-dong-dich-vu-2026  ",
		"curated:" + strings.Repeat("b", 120), // len = 128
	}
	for _, id := range validCurated {
		if !IsValidCuratedTemplateID(id) {
			t.Errorf("IsValidCuratedTemplateID(%q) = false, want true", id)
		}
	}

	invalidCurated := []string{
		"",
		"   ",
		"curated:",
		"proc:1.000123-mau-01",
		"app:vn_tt_2021_80_app-1",
		"curated:Uppercase",
		"curated:double--hyphen",
		"curated:-lead",
		"curated:trail-",
		"curated:under_score",
		"curated:has.dot",
		"curated:a/b",
		"curated:../etc",
		"curated:" + strings.Repeat("b", 121), // len = 129
	}
	for _, id := range invalidCurated {
		if IsValidCuratedTemplateID(id) {
			t.Errorf("IsValidCuratedTemplateID(%q) = true, want false", id)
		}
	}

	validPaths := []string{
		"/v1/law/templates/curated:a/docx",
		"/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx",
		"/v1/law/templates/curated:" + strings.Repeat("x", 129) + "/docx", // len = 160
	}
	for _, p := range validPaths {
		if !IsValidDocxDownloadPath(p) {
			t.Errorf("IsValidDocxDownloadPath(%q) = false, want true", p)
		}
	}

	invalidPaths := []string{
		"",
		" /v1/law/templates/curated:hdld/docx",
		"/v1/law/templates/curated:hdld/docx\n",
		"/v1/law/templates/proc:1.000123-mau-01/docx",
		"/v1/law/templates/app:123/docx",
		"/v1/law/templates/curated:hdld",
		"/v1/law/templates/curated:HDLD/docx",
		"/v1/law/templates/curated:hdld--01/docx",
		"/v1/templates/curated:hdld/docx",
		"https://api.dos.ai/v1/law/templates/curated:hdld/docx",
		"/v1/law/templates/curated:" + strings.Repeat("x", 130) + "/docx", // len = 161
	}
	for _, p := range invalidPaths {
		if IsValidDocxDownloadPath(p) {
			t.Errorf("IsValidDocxDownloadPath(%q) = true, want false", p)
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

func TestCuratedTemplatesAndDownloadDocx(t *testing.T) {
	// Raw binary bytes containing PKZIP header + NUL + invalid UTF-8 bytes (0x80, 0xFF, 0xFE)
	rawDocxBytes := []byte{'P', 'K', 0x03, 0x04, 0x14, 0x00, 0x00, 0x80, 0xFF, 0xFE, 0x00, 'd', 'o', 'c', 'x'}

	var seenRequestURI string
	var seenAccept string
	var retryHits atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"items": [{
					"id": "curated:hdld-khong-xac-dinh-thoi-han",
					"title": "Hợp đồng lao động không xác định thời hạn",
					"form_code": null,
					"source_type": "curated_contract",
					"domain": "lao-dong-nhan-su",
					"issuing_body": null,
					"legal_basis_doc_uri": "vn/bl/2019/45-2019-qh14",
					"legal_basis_doc_number": "45/2019/QH14",
					"effectiveness_status": "valid",
					"download_url": null,
					"file_type": "docx",
					"reader_node_uri": null,
					"procedure_code": null,
					"language": "vi",
					"category": "lao-dong-nhan-su",
					"summary": "Mẫu HĐLĐ chuẩn theo BLLĐ 2019",
					"placeholders": ["{{ten_cong_ty}}", "{{ho_ten_nld}}"],
					"sections": [{"heading": "Điều 1. Công việc", "clauses": ["Mô tả công việc {{cong_viec}}"]}],
					"curated_legal_bases": [{
						"doc_uri": "vn/bl/2019/45-2019-qh14",
						"doc_number": "45/2019/QH14",
						"title": "Bộ luật Lao động 2019",
						"articles": "Điều 13, 20, 21",
						"effective_from": "2021-01-01",
						"verified_in_corpus": true
					}],
					"compliance_notes": ["Kiểm tra mức lương tối thiểu vùng."],
					"docx_download_path": "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx",
					"updated_at": "2026-12-20T00:00:00Z"
				}],
				"pagination": {"page": 1, "limit": 20, "total_items": 1, "total_pages": 1},
				"as_of_date": "2026-12-20",
				"filters": {"q": null, "domain": null, "source_type": "curated_contract", "status": "valid"},
				"counts_by_source": {"all": 5, "curated_contract": 3, "procedure": 1, "appendix": 1},
				"available_domains": ["lao-dong-nhan-su"]
			}`))
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx":
			seenRequestURI = r.RequestURI
			seenAccept = r.Header.Get("Accept")
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Header().Set("Content-Disposition", `attachment; filename="hdld-khong-xac-dinh-thoi-han.docx"`)
			w.Header().Set("X-Request-Id", "req-docx-001")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(rawDocxBytes)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates/curated:bilingual-nda/docx":
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''nda-song-ngu%202026.docx")
			w.Header().Set("X-Request-Id", "req-docx-002")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(rawDocxBytes)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates/curated:retry-once/docx":
			if retryHits.Add(1) == 1 {
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("Retry-After", "0")
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"error":{"type":"rate_limit_error","code":"RATE_LIMITED","message":"slow down","request_id":"req-429"}}`))
				return
			}
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Header().Set("X-Request-Id", "req-retry-ok")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(rawDocxBytes)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates/curated:missing-template/docx":
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Request-Id", "req-hdr-404")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"type":"not_found_error","code":"NOT_FOUND","message":"Curated template not found","request_id":"req-body-404"}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client, err := NewClient("dos_live_test_key", WithBaseURL(srv.URL+"/v1/law"), WithMaxRetries(1), WithRetryDelays(0, 0))
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	ctx := context.Background()

	// ListTemplates with source_type=curated_contract parses all new structured fields
	listRes, err := client.ListTemplates(ctx, &ListTemplatesInput{
		SourceType: TemplateSourceFilterCuratedContract,
		Status:     TemplateStatusFilterValid,
	})
	if err != nil {
		t.Fatalf("ListTemplates curated_contract: %v", err)
	}
	if listRes.CountsBySource == nil || listRes.CountsBySource.CuratedContract != 3 || listRes.CountsBySource.All != 5 {
		t.Fatalf("unexpected counts_by_source: %+v", listRes.CountsBySource)
	}
	if len(listRes.Items) != 1 {
		t.Fatalf("expected 1 curated item, got %d", len(listRes.Items))
	}
	item := listRes.Items[0]
	if item.SourceType != TemplateSourceCuratedContract ||
		item.Language == nil || *item.Language != TemplateLanguageVI ||
		item.Category == nil || *item.Category != "lao-dong-nhan-su" ||
		item.Summary == nil || *item.Summary == "" ||
		len(item.Placeholders) != 2 ||
		len(item.Sections) != 1 || item.Sections[0].Heading != "Điều 1. Công việc" ||
		len(item.CuratedLegalBases) != 1 || item.CuratedLegalBases[0].VerifiedInCorpus == nil || !*item.CuratedLegalBases[0].VerifiedInCorpus ||
		len(item.ComplianceNotes) != 1 ||
		item.DocxDownloadPath == nil || !IsValidDocxDownloadPath(*item.DocxDownloadPath) {
		t.Fatalf("unexpected curated item fields: %+v", item)
	}

	// DownloadTemplateDocx preserves raw binary bytes and percent-encodes ':' -> '%3A'
	dl, err := client.DownloadTemplateDocx(ctx, "  curated:hdld-khong-xac-dinh-thoi-han  ")
	if err != nil {
		t.Fatalf("DownloadTemplateDocx: %v", err)
	}
	if seenRequestURI != "/v1/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx" {
		t.Fatalf("seenRequestURI = %q, want percent-encoded colon", seenRequestURI)
	}
	if !strings.Contains(seenAccept, "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
		t.Fatalf("Accept header = %q, want docx MIME type", seenAccept)
	}
	if !bytes.Equal(dl.Data, rawDocxBytes) {
		t.Fatalf("raw binary bytes corrupted: got %x, want %x", dl.Data, rawDocxBytes)
	}
	if dl.ContentType != "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
		dl.Filename != "hdld-khong-xac-dinh-thoi-han.docx" ||
		dl.RequestID != "req-docx-001" {
		t.Fatalf("unexpected docx metadata: %+v", dl)
	}

	// RFC 5987 filename* decoding
	dlStar, err := client.DownloadTemplateDocx(ctx, "curated:bilingual-nda")
	if err != nil {
		t.Fatalf("DownloadTemplateDocx RFC 5987: %v", err)
	}
	if dlStar.Filename != "nda-song-ngu 2026.docx" || dlStar.RequestID != "req-docx-002" {
		t.Fatalf("unexpected RFC 5987 filename/request_id: %+v", dlStar)
	}

	// Automatic retry on 429
	dlRetry, err := client.DownloadTemplateDocx(ctx, "curated:retry-once")
	if err != nil {
		t.Fatalf("DownloadTemplateDocx retry: %v", err)
	}
	if retryHits.Load() != 2 || !bytes.Equal(dlRetry.Data, rawDocxBytes) || dlRetry.RequestID != "req-retry-ok" {
		t.Fatalf("unexpected retry outcome: hits=%d dl=%+v", retryHits.Load(), dlRetry)
	}

	// JSON APIError parsing on 404
	_, err = client.DownloadTemplateDocx(ctx, "curated:missing-template")
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.StatusCode != http.StatusNotFound || apiErr.Code != ErrCodeNotFound || apiErr.RequestID != "req-body-404" {
		t.Fatalf("expected structured 404 APIError, got %T %+v", err, err)
	}

	// Client-side validation rejects non-curated IDs
	for _, badID := range []string{"", "proc:1.000123-mau-01", "app:vn_tt_2021_80_app-1", "curated:UPPER", "curated:../etc"} {
		if _, err := client.DownloadTemplateDocx(ctx, badID); err == nil {
			t.Errorf("DownloadTemplateDocx(%q): expected validation error, got nil", badID)
		}
	}
}

func TestParseContentDispositionFilenameSanitization(t *testing.T) {
	validCases := []struct {
		header string
		want   string
	}{
		{`attachment; filename="hdld-01.docx"`, "hdld-01.docx"},
		{`attachment; filename=hdld-01.docx`, "hdld-01.docx"},
		{`attachment; filename*=UTF-8''nda-song-ngu%202026.docx`, "nda-song-ngu 2026.docx"},
		{`attachment; filename*=UTF-8'vi'hdld-vi.docx`, "hdld-vi.docx"},
		{`attachment; xfilename="wrong.docx"; filename="right.docx"`, "right.docx"},
	}
	for _, tc := range validCases {
		if got := parseContentDispositionFilename(tc.header); got != tc.want {
			t.Errorf("parseContentDispositionFilename(%q) = %q, want %q", tc.header, got, tc.want)
		}
	}

	unsafeHeaders := []string{
		"",
		`attachment`,
		`attachment; filename="../../evil.docx"`,
		`attachment; filename="/etc/passwd"`,
		`attachment; filename="..\\evil.docx"`,
		`attachment; filename="."`,
		`attachment; filename=".."`,
		`attachment; filename*=UTF-8''..%2F..%2Fevil.docx`,
		`attachment; filename*=UTF-8''evil%00.docx`,
		"attachment; filename=\"a\r\nb.docx\"",
	}
	for _, h := range unsafeHeaders {
		if got := parseContentDispositionFilename(h); got != "" {
			t.Errorf("parseContentDispositionFilename(%q) = %q, want empty", h, got)
		}
	}
}
