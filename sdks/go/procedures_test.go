package doslaw

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func boolPtr(b bool) *bool { return &b }

func TestProcedureConstantsAndValidators(t *testing.T) {
	if len(ProcedureLevels) != 3 {
		t.Fatalf("ProcedureLevels len = %d, want 3", len(ProcedureLevels))
	}
	wantLevels := []ProcedureLevel{ProcedureLevelMinistry, ProcedureLevelProvince, ProcedureLevelWard}
	for i, w := range wantLevels {
		if ProcedureLevels[i] != w {
			t.Fatalf("ProcedureLevels[%d] = %q, want %q", i, ProcedureLevels[i], w)
		}
	}
	if len(ProcedureDriftSeverities) != 4 {
		t.Fatalf("ProcedureDriftSeverities len = %d, want 4", len(ProcedureDriftSeverities))
	}
	if DvcqgSourceURLPrefix != "https://dichvucong.gov.vn/" {
		t.Fatalf("DvcqgSourceURLPrefix = %q, want https://dichvucong.gov.vn/", DvcqgSourceURLPrefix)
	}
	if len(ProcedureMCPToolNames) != 2 || ProcedureMCPToolNames[0] != "search_procedures" || ProcedureMCPToolNames[1] != "get_procedure" {
		t.Fatalf("ProcedureMCPToolNames = %v, want [search_procedures get_procedure]", ProcedureMCPToolNames)
	}

	validCodes := []string{
		"1.002044",
		" 1.002044 ",
		"1.002044.000.00.00.G16",
		"1-002044-thu-tuc-cap-giay-phep-g1",
		"A_B-1.2",
		strings.Repeat("a", 200),
	}
	for _, code := range validCodes {
		if !IsValidProcedureCodeOrSlug(code) {
			t.Fatalf("IsValidProcedureCodeOrSlug(%q) = false, want true", code)
		}
	}

	invalidCodes := []string{
		"",
		"   ",
		"../admin",
		"1..2",
		".leading-dot",
		"-leading-hyphen",
		"_leading-underscore",
		"a/b",
		`a\b`,
		"code with space",
		"1.002044?foo=bar",
		"1.002044#frag",
		"thủ-tục",
		strings.Repeat("a", 201),
	}
	for _, bad := range invalidCodes {
		if IsValidProcedureCodeOrSlug(bad) {
			t.Fatalf("IsValidProcedureCodeOrSlug(%q) = true, want false", bad)
		}
	}

	validURLs := []string{
		"https://dichvucong.gov.vn/",
		"https://dichvucong.gov.vn/danh-sach-thu-tuc/019d2bfd-bd01-749e-9e73-0458916b13c2",
		"https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
	}
	for _, u := range validURLs {
		if !IsValidDvcqgSourceURL(u) {
			t.Fatalf("IsValidDvcqgSourceURL(%q) = false, want true", u)
		}
	}

	invalidURLs := []string{
		"",
		"   ",
		"https://dichvucong.gov.vn",
		"http://dichvucong.gov.vn/danh-sach-thu-tuc/1",
		"HTTPS://dichvucong.gov.vn/danh-sach-thu-tuc/1",
		"https://dichvucong.gov.vn.evil.com/danh-sach-thu-tuc/1",
		"https://dichvucong.gov.vn@evil.com/danh-sach-thu-tuc/1",
		"https://user:pass@dichvucong.gov.vn/danh-sach-thu-tuc/1",
		"https://dichvucong.gov.vn:443/danh-sach-thu-tuc/1",
		"https://evil.com/danh-sach-thu-tuc/1",
		"javascript:alert(1)",
		"https://dichvucong.gov.vn/path with space",
		"https://dichvucong.gov.vn/path\nheader:1",
		"https://dichvucong.gov.vn/path\x00",
		"https://dichvucong.gov.vn/" + strings.Repeat("a", 2048),
	}
	for _, bad := range invalidURLs {
		if IsValidDvcqgSourceURL(bad) {
			t.Fatalf("IsValidDvcqgSourceURL(%q) = true, want false", bad)
		}
	}
}

func TestProceduresRESTClientAndValidation(t *testing.T) {
	var requests []struct {
		method string
		path   string
		query  string
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests = append(requests, struct {
			method string
			path   string
			query  string
		}{r.Method, r.URL.Path, r.URL.RawQuery})
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/procedures":
			_, _ = io.WriteString(w, `{
				"items": [{
					"id": "019d2bfd-bd01-749e-9e73-0458916b13c2",
					"dvcqg_id": "019d2bfd-bd01-749e-9e73-0458916b13c2",
					"procedure_code": "1.002044",
					"slug": "1-002044-dang-ky-su-dung-hoa-don-dien-tu",
					"name": "Thủ tục đăng ký sử dụng hóa đơn điện tử",
					"formality_type": "STANDARD",
					"state": "UPDATED",
					"decision_number": "2883/QĐ-BTC",
					"decision_date": "2025-06-15",
					"publication_date": "2025-06-20",
					"promulgating_agency_code": "G12",
					"promulgating_agency_name": "Bộ Tài chính",
					"executing_agencies": "Cục Thuế",
					"is_ministry": true,
					"is_province": false,
					"is_ward": false,
					"is_other_agency": false,
					"is_full_process": true,
					"is_non_territorial": false,
					"is_offline_only": false,
					"categories": ["Thuế"],
					"source_url": "https://dichvucong.gov.vn/danh-sach-thu-tuc/019d2bfd-bd01-749e-9e73-0458916b13c2",
					"source_updated_at": "2025-06-20T06:00:00.000Z",
					"legal_basis_count": 1,
					"linked_legal_basis_count": 1,
					"has_drift_alert": false
				}],
				"pagination": {"page": 1, "page_size": 10, "total_items": 1, "total_pages": 1},
				"filters": {"q": "hóa đơn điện tử", "level": "ministry", "agency_code": "G12", "category": "Thuế", "full_process": true}
			}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/procedures/1.002044":
			_, _ = io.WriteString(w, `{
				"id": "019d2bfd-bd01-749e-9e73-0458916b13c2",
				"dvcqg_id": "019d2bfd-bd01-749e-9e73-0458916b13c2",
				"procedure_code": "1.002044",
				"slug": "1-002044-dang-ky-su-dung-hoa-don-dien-tu",
				"name": "Thủ tục đăng ký sử dụng hóa đơn điện tử",
				"formality_type": "STANDARD",
				"state": "UPDATED",
				"decision_number": "2883/QĐ-BTC",
				"decision_date": "2025-06-15",
				"publication_date": "2025-06-20",
				"promulgating_agency_code": "G12",
				"promulgating_agency_name": "Bộ Tài chính",
				"executing_agencies": "Cục Thuế",
				"is_ministry": true,
				"is_province": false,
				"is_ward": false,
				"is_other_agency": false,
				"is_full_process": true,
				"is_non_territorial": false,
				"is_offline_only": false,
				"categories": ["Thuế"],
				"source_url": "https://dichvucong.gov.vn/danh-sach-thu-tuc/019d2bfd-bd01-749e-9e73-0458916b13c2",
				"source_updated_at": "2025-06-20T06:00:00.000Z",
				"legal_basis_count": 1,
				"linked_legal_basis_count": 1,
				"has_drift_alert": true,
				"executing_agencies_details": [{"name": "Cục Thuế"}],
				"categories_details": [{"name": "Thuế"}],
				"subject_types": [{"name": "Doanh nghiệp"}],
				"results": [{"name": "Thông báo chấp nhận"}],
				"execution_methods": [{"submission_method": "Trực tuyến", "processing_time": 1, "processing_time_unit": "ngày làm việc", "fees": [{"type": "Lệ phí", "value": 0, "currency_name": "VND"}]}],
				"execution_steps": [{"step_order": 1, "name": "Nộp tờ khai", "description": "Gửi mẫu 01/ĐKTĐ-HĐĐT"}],
				"execution_cases": [{"name": "Đăng ký mới", "profile_components": [{"name": "Tờ khai 01/ĐKTĐ-HĐĐT", "original_qty": 1, "copy_qty": 0, "required": true, "attachments": [{"id": "att-1", "file_name": "01-dktd.docx"}]}]}],
				"requirements_and_conditions": "Doanh nghiệp có mã số thuế đang hoạt động.",
				"legal_bases": [{
					"id": "019d2bfd-0001-7000-8000-000000000001",
					"raw_code": "123/2020/NĐ-CP",
					"doc_number": "123/2020/NĐ-CP",
					"title": "Nghị định quy định về hóa đơn, chứng từ",
					"ordinal": 0,
					"doc_uri": "vn/nd/2020/123-nd-cp",
					"effectiveness_status": "amended",
					"is_partially_repealed": false,
					"drift_alert": true,
					"drift_severity": "amended",
					"drift_message": "Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung."
				}],
				"attachments": [{
					"id": "019d2bfd-0002-7000-8000-000000000002",
					"dvcqg_file_id": "file-123",
					"file_name": "01-dktd.docx",
					"component_name": "Tờ khai",
					"case_name": "Đăng ký mới",
					"storage_uri": null,
					"mime_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
					"byte_size": 12345,
					"ordinal": 0
				}],
				"as_of_date": "2025-07-01",
				"content_sha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
			}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client, err := NewClient("dos_sk_proc_test", WithBaseURL(srv.URL+"/v1/law"), WithMaxRetries(0))
	if err != nil {
		t.Fatalf("NewClient failed: %v", err)
	}

	ctx := context.Background()

	// 1. SearchProcedures with full filters (including full_process=true)
	res, err := client.SearchProcedures(ctx, &ProcedureSearchParams{
		Q:           "  hóa đơn điện tử  ",
		Level:       ProcedureLevelMinistry,
		AgencyCode:  " G12 ",
		Category:    " Thuế ",
		FullProcess: boolPtr(true),
		Page:        1,
		PageSize:    10,
	})
	if err != nil {
		t.Fatalf("SearchProcedures failed: %v", err)
	}
	if len(res.Items) != 1 || res.Items[0].ProcedureCode != "1.002044" || !IsValidDvcqgSourceURL(res.Items[0].SourceURL) {
		t.Fatalf("unexpected SearchProcedures response: %+v", res)
	}
	if res.Pagination.TotalItems != 1 || res.Filters.Level == nil || *res.Filters.Level != ProcedureLevelMinistry {
		t.Fatalf("unexpected SearchProcedures pagination/filters: %+v", res)
	}

	// 2. SearchProcedures with full_process=false and nil params
	if _, err := client.SearchProcedures(ctx, &ProcedureSearchParams{FullProcess: boolPtr(false)}); err != nil {
		t.Fatalf("SearchProcedures(full_process=false) failed: %v", err)
	}
	if !strings.Contains(requests[1].query, "full_process=false") {
		t.Fatalf("expected full_process=false in query, got %q", requests[1].query)
	}
	if _, err := client.SearchProcedures(ctx, nil); err != nil {
		t.Fatalf("SearchProcedures(nil) failed: %v", err)
	}

	// 3. GetProcedure trims codeOrSlug and passes as_of_date
	detail, err := client.GetProcedure(ctx, " 1.002044 ", &GetProcedureOptions{AsOfDate: "2025-07-01"})
	if err != nil {
		t.Fatalf("GetProcedure failed: %v", err)
	}
	if detail.ProcedureCode != "1.002044" || detail.AsOfDate != "2025-07-01" || len(detail.LegalBases) != 1 || !detail.LegalBases[0].DriftAlert {
		t.Fatalf("unexpected GetProcedure detail: %+v", detail)
	}
	if detail.LegalBases[0].DriftSeverity == nil || *detail.LegalBases[0].DriftSeverity != ProcedureDriftSeverityAmended {
		t.Fatalf("unexpected drift_severity: %+v", detail.LegalBases[0].DriftSeverity)
	}
	if requests[3].path != "/v1/law/procedures/1.002044" || requests[3].query != "as_of_date=2025-07-01" {
		t.Fatalf("unexpected GetProcedure request: %+v", requests[3])
	}

	countBeforeErrors := len(requests)

	// Validation errors must fail before any HTTP call
	badSearchCases := []*ProcedureSearchParams{
		{Q: "   "},
		{Q: strings.Repeat("a", 201)},
		{Level: ProcedureLevel("district")},
		{AgencyCode: "   "},
		{AgencyCode: strings.Repeat("A", 65)},
		{Category: "   "},
		{Category: strings.Repeat("c", 201)},
		{Page: -1},
		{Page: 1001},
		{PageSize: -1},
		{PageSize: 51},
	}
	for i, tc := range badSearchCases {
		if _, err := client.SearchProcedures(ctx, tc); err == nil {
			t.Fatalf("badSearchCases[%d] (%+v) expected error, got nil", i, tc)
		}
	}

	if _, err := client.GetProcedure(ctx, "../admin", nil); err == nil {
		t.Fatal("GetProcedure path traversal expected error")
	}
	if _, err := client.GetProcedure(ctx, "1..2", nil); err == nil {
		t.Fatal("GetProcedure double dot expected error")
	}
	if _, err := client.GetProcedure(ctx, "1.002044", &GetProcedureOptions{AsOfDate: "2026-13-40"}); err == nil {
		t.Fatal("GetProcedure invalid date expected error")
	}

	if len(requests) != countBeforeErrors {
		t.Fatalf("expected zero HTTP requests for invalid inputs, got %d extra", len(requests)-countBeforeErrors)
	}
}

func TestProceduresMCPClientAndValidation(t *testing.T) {
	var calls []struct {
		name string
		args map[string]any
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body struct {
			ID     any            `json:"id"`
			Method string         `json:"method"`
			Params map[string]any `json:"params"`
		}
		_ = json.Unmarshal(raw, &body)
		w.Header().Set("Content-Type", "application/json")
		if body.Method == "tools/call" {
			name, _ := body.Params["name"].(string)
			args, _ := body.Params["arguments"].(map[string]any)
			calls = append(calls, struct {
				name string
				args map[string]any
			}{name, args})
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      body.ID,
				"result": map[string]any{
					"content":           []map[string]any{{"type": "text", "text": "{}"}},
					"structuredContent": map[string]any{"ok": true, "tool": name},
					"isError":           false,
				},
			})
			return
		}
		w.WriteHeader(http.StatusBadRequest)
	}))
	defer srv.Close()

	mcp, err := NewMCPClient("dos_sk_mcp_proc", WithMCPEndpoint(srv.URL), WithMCPMaxRetries(0))
	if err != nil {
		t.Fatalf("NewMCPClient failed: %v", err)
	}
	ctx := context.Background()

	// 1. SearchProcedures
	if _, err := mcp.SearchProcedures(ctx, &ProcedureSearchParams{
		Q:           "  hóa đơn điện tử  ",
		Level:       ProcedureLevelMinistry,
		FullProcess: boolPtr(true),
		Page:        1,
		PageSize:    10,
	}); err != nil {
		t.Fatalf("MCP SearchProcedures failed: %v", err)
	}
	if len(calls) != 1 || calls[0].name != "search_procedures" || calls[0].args["q"] != "hóa đơn điện tử" || calls[0].args["full_process"] != true {
		t.Fatalf("unexpected search_procedures MCP call: %+v", calls)
	}

	// 2. GetProcedure
	if _, err := mcp.GetProcedure(ctx, &GetProcedureMCPInput{
		CodeOrSlug: " 1.002044 ",
		AsOfDate:   "2025-07-01",
	}); err != nil {
		t.Fatalf("MCP GetProcedure failed: %v", err)
	}
	if len(calls) != 2 || calls[1].name != "get_procedure" || calls[1].args["code_or_slug"] != "1.002044" || calls[1].args["as_of_date"] != "2025-07-01" {
		t.Fatalf("unexpected get_procedure MCP call: %+v", calls)
	}

	// Validation errors must not hit network
	if _, err := mcp.SearchProcedures(ctx, &ProcedureSearchParams{PageSize: 51}); err == nil {
		t.Fatal("MCP SearchProcedures page_size=51 expected error")
	}
	if _, err := mcp.GetProcedure(ctx, nil); err == nil {
		t.Fatal("MCP GetProcedure nil input expected error")
	}
	if _, err := mcp.GetProcedure(ctx, &GetProcedureMCPInput{CodeOrSlug: "../admin"}); err == nil {
		t.Fatal("MCP GetProcedure traversal expected error")
	}
	if _, err := mcp.GetProcedure(ctx, &GetProcedureMCPInput{CodeOrSlug: "1.002044", AsOfDate: "2026-13-40"}); err == nil {
		t.Fatal("MCP GetProcedure invalid date expected error")
	}
	if len(calls) != 2 {
		t.Fatalf("expected 2 MCP calls total, got %d", len(calls))
	}
}
