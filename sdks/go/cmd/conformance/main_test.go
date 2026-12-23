package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func TestVerifyBusinessRiskConformanceGuard(t *testing.T) {
	restSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/catalog":
			_, _ = io.WriteString(w, `{"items":[{},{},{}],"pagination":{"page":1,"limit":20,"total_items":3,"total_pages":1},"facets":{"total_documents":3,"counts_by_domain":[],"counts_by_doc_type":[],"counts_by_scope":[{"key":"central","label":"Central","count":2},{"key":"provincial","label":"Provincial","count":1}]},"as_of_date":"2026-12-12"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/search":
			_, _ = io.WriteString(w, `{"query_as_of_date":"2025-12-31","answer_mode":"knowledge","confidence":"high","evidence":[{"highlights":[{"start":0,"end":5},{"start":6,"end":10}]},{},{}],"wiki_context":[],"warnings":[]}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/article":
			_, _ = io.WriteString(w, `{"breadcrumbs":[{"node_uri":"vn/nd/2020/123-nd-cp/art-10","heading":"Dieu 10"}],"evidence_pack":{"evidence":[{}]}}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/as-of":
			_, _ = io.WriteString(w, `{"doc_uri":"vn/nd/2020/123-nd-cp","as_of_date":"2025-12-31","consolidation_type":"synthesized","official_source_disclaimer":"Ref","evidence_pack":{"evidence":[{}]}}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/effectiveness":
			_, _ = io.WriteString(w, `{"uri":"vn/nd/2020/123-nd-cp/art-10/cl-2","as_of_date":"2025-12-31","effectiveness_status":"effective","modifying_edges":[{"edge_id":"01950000-0000-7000-8000-000000000001","relation_type":"amends","source_node_uri":"vn/nd/2025/70-2025-nd-cp","effective_from":"2025-06-01"}],"warnings":[]}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/compare":
			_, _ = io.WriteString(w, `{"node_uri":"vn/nd/2020/123-nd-cp/art-10/cl-2","date_a":"2025-01-01","date_b":"2026-07-01","changed":true,"diff_hunks":[{"op":"replace","text_a":"a","text_b":"b"}]}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/related":
			_, _ = io.WriteString(w, `{"root_doc_uri":"vn/nd/2020/123-nd-cp","depth":2,"edges":[{"edge_id":"01950000-0000-7000-8000-000000000001"}]}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/recent-changes":
			_, _ = io.WriteString(w, `{"since_date":"2026-01-01","changes":[{"change_type":"amended"}]}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/wiki/topics":
			_, _ = io.WriteString(w, `{"page_id":"01950000-0000-7000-8000-000000000001","slug":"hoa-don-dien-tu","verification_status":"verified"}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/wiki/topics/hoa-don-dien-tu":
			_, _ = io.WriteString(w, `{"page_id":"01950000-0000-7000-8000-000000000001","slug":"hoa-don-dien-tu","verification_status":"verified"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/citations/verify":
			_, _ = io.WriteString(w, `{"verdict":"supported","citation_exists":true,"effective_on_date":true}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/compliance/obligations":
			_, _ = io.WriteString(w, `{"period_ym":"2026-07","obligations":[{"status":"human_approved"}]}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/watch/subscriptions":
			_, _ = io.WriteString(w, `{"subscription_id":"01950000-0000-7000-8000-000000000010","domains":["tax"],"doc_uris":["vn/nd/2020/123-nd-cp"],"webhook_url_host":"example.com","signing_secret_once":"whsec_12345678901234567890123456789012","created_at":"2026-12-17T08:00:00Z"}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/watch/subscriptions":
			_, _ = io.WriteString(w, `{"subscriptions":[{"subscription_id":"01950000-0000-7000-8000-000000000010","webhook_url_host":"example.com"}]}`)
		case r.Method == http.MethodDelete && r.URL.Path == "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010":
			_, _ = io.WriteString(w, `{"deleted":true}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/feedback":
			_, _ = io.WriteString(w, `{"ticketId":"01950000-0000-7000-8000-000000000030","status":"queued_for_review","previewMode":false}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/annotations":
			_, _ = io.WriteString(w, `[{"id":"01950000-0000-7000-8000-000000000020","kind":"bookmark","nodeUri":"vn/nd/2020/123-nd-cp/art-10","title":"E-invoice"}]`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/annotations":
			_, _ = io.WriteString(w, `{"id":"01950000-0000-7000-8000-000000000020","kind":"bookmark","nodeUri":"vn/nd/2020/123-nd-cp/art-10","title":"E-invoice","noteBody":"Key provision"}`)
		case r.Method == http.MethodDelete && r.URL.Path == "/v1/law/annotations/01950000-0000-7000-8000-000000000020":
			_, _ = io.WriteString(w, `{"deleted":true}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/entitlements":
			_, _ = io.WriteString(w, `{"tier":"usage_based_cloud","watchlist_plan":"starter","watchlist_max_msts":50,"can_write":true}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/risk/lookup":
			_, _ = io.WriteString(w, `{"tax_code":"0100109106","overall_status":"no_adverse_record"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/risk/invoice-check":
			_, _ = io.WriteString(w, `{"tax_code":"0100109106","temporal_verdict":"no_notice_recorded_verify_directly"}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/risk/watchlist":
			_, _ = io.WriteString(w, `{"items":[],"total":0,"watchlist_plan":"starter","watchlist_max_msts":50,"sweep_cadence":"daily"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/risk/watchlist":
			_, _ = io.WriteString(w, `{"subscription_id":"01950000-0000-7000-8000-000000000010","added":[],"skipped_duplicates":[],"total_watched":1,"watchlist_max_msts":50}`)
		case r.Method == http.MethodDelete && r.URL.Path == "/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000030":
			_, _ = io.WriteString(w, `{"deleted":true,"item_id":"01950000-0000-7000-8000-000000000030","tax_code":"0100109106","total_watched":0}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/risk/corrections":
			_, _ = io.WriteString(w, `{"request_id":"01950000-0000-7000-8000-000000000040","tax_code":"0100109106","status":"open","created_at":"2026-12-17T08:00:00Z"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/compliance/impact":
			_, _ = io.WriteString(w, `{"target_uri":"vn/nd/2020/123-nd-cp/art-10/cl-2","date_a":"2025-01-01","date_b":"2026-07-01","impact_level":"high","added_obligations":[],"modified_obligations":[],"removed_obligations":[],"affected_rule_codes":[],"action_items":[],"transition_notes":[],"diff_summary":{"node_uri":"vn/nd/2020/123-nd-cp/art-10/cl-2","version_a_id":null,"version_b_id":null,"changed":true,"added_hunks":1,"deleted_hunks":0,"replaced_hunks":0},"source_version_ids":[],"human_review_required":true,"warnings":[]}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/case-law":
			_, _ = io.WriteString(w, `{"items":[{"id":"01950000-0000-7000-8000-000000000101","slug":"an-le-so-01-2016-al","precedent_number":"01/2016/AL","title":"Án lệ 01/2016/AL","decision_number":"220/QĐ-CA","promulgated_date":"2016-04-06","effective_date":"2016-06-01","status":"active","domain_slug":"dan-su","legal_issue":"Issue","situation_summary":"Summary","legal_solution":"Solution","source_url":"https://anle.toaan.gov.vn/webcenter/portal/anle/chi-tiet-an-le?dDocName=TAND001","updated_at":"2026-12-20T00:00:00Z","legal_basis_count":1,"linked_legal_basis_count":1}],"total":1,"page":1,"limit":10,"facets":{"domains":[{"domain_slug":"dan-su","count":1}],"statuses":[{"status":"active","count":1}],"years":[{"year":2016,"count":1}]}}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/case-law/an-le-so-01-2016-al":
			_, _ = io.WriteString(w, `{"id":"01950000-0000-7000-8000-000000000101","slug":"an-le-so-01-2016-al","precedent_number":"01/2016/AL","title":"Án lệ 01/2016/AL","decision_number":"220/QĐ-CA","promulgated_date":"2016-04-06","effective_date":"2016-06-01","status":"active","domain_slug":"dan-su","legal_issue":"Issue","situation_summary":"Summary","legal_solution":"Solution","source_url":"https://anle.toaan.gov.vn/webcenter/portal/anle/chi-tiet-an-le?dDocName=TAND001","updated_at":"2026-12-20T00:00:00Z","legal_basis_count":1,"linked_legal_basis_count":1,"full_text":"Full text","legal_bases":[]}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates":
			_, _ = io.WriteString(w, `{"items":[{"id":"proc:1.000123-mau-01","title":"Mẫu 01","form_code":"I-1","source_type":"procedure_attachment","domain":"doanh-nghiep","issuing_body":"Bộ KHĐT","legal_basis_doc_uri":"vn/tt/2021/01-2021-tt-bkhdt","legal_basis_doc_number":"01/2021/TT-BKHĐT","effectiveness_status":"valid","download_url":"https://dichvucong.gov.vn/files/mau-01.docx","file_type":"docx","reader_node_uri":null,"procedure_code":"1.000123","updated_at":"2026-12-20T00:00:00Z"}],"pagination":{"page":1,"limit":10,"total_items":1,"total_pages":1},"as_of_date":"2026-12-20","filters":{"q":null,"domain":null,"source_type":"procedure","status":"valid"},"counts_by_source":{"all":1,"procedure":1,"appendix":0},"available_domains":["doanh-nghiep"]}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates/proc:1.000123-mau-01":
			_, _ = io.WriteString(w, `{"id":"proc:1.000123-mau-01","title":"Mẫu 01","form_code":"I-1","source_type":"procedure_attachment","domain":"doanh-nghiep","issuing_body":"Bộ KHĐT","legal_basis_doc_uri":"vn/tt/2021/01-2021-tt-bkhdt","legal_basis_doc_number":"01/2021/TT-BKHĐT","effectiveness_status":"valid","download_url":"https://dichvucong.gov.vn/files/mau-01.docx","file_type":"docx","reader_node_uri":null,"procedure_code":"1.000123","updated_at":"2026-12-20T00:00:00Z","as_of_date":"2026-12-20","file_name":"mau-01.docx","component_name":"Hồ sơ","preview_text":"Nội dung","legal_bases":[],"source_url":"https://dichvucong.gov.vn/p/home/dvc.html"}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx":
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			w.Header().Set("Content-Disposition", `attachment; filename="hdld-khong-xac-dinh-thoi-han.docx"`)
			w.Header().Set("X-Request-Id", "req-docx-conformance")
			_, _ = w.Write([]byte{'P', 'K', 0x03, 0x04, 0x14, 0x00, 0x00, 0x00})
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/hs-codes":
			_, _ = io.WriteString(w, `{"items":[{"code":"84713020","code_formatted":"8471.30.20","parent_code":"847130","level":8,"chapter":"84","description_vi":"Máy vi tính xách tay","description_en":"Laptops","unit_vi":"Chiếc","unit_en":"Unit","mfn_rate_pct":0,"mfn_rate_text":"0%","best_fta_regime":"EVFTA","best_fta_rate_pct":0,"best_fta_rate_text":"0%","best_fta_co_form":"EUR.1","source_doc_uri":"vn/nd/2023/26-2023-nd-cp","source_url":"https://customs.gov.vn/bieu-thue/2026","valid_range":["2026-01-01",null],"updated_at":"2026-12-21T00:00:00Z"}],"total":1,"page":1,"limit":10,"as_of":"2026-12-21"}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/hs-codes/84713020":
			_, _ = io.WriteString(w, `{"code":"84713020","code_formatted":"8471.30.20","parent_code":"847130","level":8,"chapter":"84","description_vi":"Máy vi tính xách tay","description_en":"Laptops","unit_vi":"Chiếc","unit_en":"Unit","mfn_rate_pct":0,"mfn_rate_text":"0%","best_fta_regime":"EVFTA","best_fta_rate_pct":0,"best_fta_rate_text":"0%","best_fta_co_form":"EUR.1","source_doc_uri":"vn/nd/2023/26-2023-nd-cp","source_url":"https://customs.gov.vn/bieu-thue/2026","valid_range":["2026-01-01",null],"updated_at":"2026-12-21T00:00:00Z","as_of":"2026-12-21","breadcrumb":[{"code":"84","code_formatted":"84","level":2,"description_vi":"Lò phản ứng hạt nhân, nồi hơi, máy móc","description_en":"Machinery"}],"children":[],"rates":[{"id":"01950000-0000-7000-8000-000000000201","hs_code":"84713020","regime":"EVFTA","rate_pct":0,"rate_text":"0%","in_quota_rate_pct":null,"out_quota_rate_pct":null,"co_form":"EUR.1","source_doc_uri":"vn/nd/2022/116-2022-nd-cp","source_url":"https://customs.gov.vn/bieu-thue/evfta","notes":null,"effective_year":2026,"is_overlay":false,"valid_range":["2026-01-01",null],"updated_at":"2026-12-21T00:00:00Z"}],"best_preferential_rate":null}`)
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/hs-codes/calculate":
			_, _ = io.WriteString(w, `{"hs_code":"84713020","code_formatted":"8471.30.20","description_vi":"Máy vi tính xách tay","regime":"EVFTA","co_form":"EUR.1","as_of":"2026-12-21","cif_value":10000,"currency":"USD","exchange_rate_vnd":25400,"cif_value_vnd":254000000,"import_duty_rate_pct":0,"import_duty_rate_text":"0%","import_duty_vnd":0,"sct_rate_pct":null,"sct_vnd":0,"vat_rate_pct":10,"vat_rate_text":"10%","vat_vnd":25400000,"total_tax_vnd":25400000,"landed_cost_vnd":279400000,"source_doc_uri":"vn/nd/2022/116-2022-nd-cp","notes":null}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/procedures":
			_, _ = io.WriteString(w, `{"items":[{"id":"019d2bfd-bd01-749e-9e73-0458916b13c2","dvcqg_id":"019d2bfd-bd01-749e-9e73-0458916b13c2","procedure_code":"1.002044","slug":"1-002044-dang-ky-su-dung-hoa-don-dien-tu","name":"Thủ tục đăng ký sử dụng hóa đơn điện tử","formality_type":"STANDARD","state":"UPDATED","decision_number":"2883/QĐ-BTC","decision_date":"2025-06-15","publication_date":"2025-06-20","promulgating_agency_code":"G12","promulgating_agency_name":"Bộ Tài chính","executing_agencies":"Cục Thuế","is_ministry":true,"is_province":false,"is_ward":false,"is_other_agency":false,"is_full_process":true,"is_non_territorial":false,"is_offline_only":false,"categories":["Thuế"],"source_url":"https://dichvucong.gov.vn/danh-sach-thu-tuc/019d2bfd-bd01-749e-9e73-0458916b13c2","source_updated_at":"2025-06-20T06:00:00.000Z","legal_basis_count":1,"linked_legal_basis_count":1,"has_drift_alert":false}],"pagination":{"page":1,"page_size":10,"total_items":1,"total_pages":1},"filters":{"q":"hóa đơn điện tử","level":"ministry","agency_code":"G12","category":null,"full_process":true}}`)
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/procedures/1.002044":
			_, _ = io.WriteString(w, `{"id":"019d2bfd-bd01-749e-9e73-0458916b13c2","dvcqg_id":"019d2bfd-bd01-749e-9e73-0458916b13c2","procedure_code":"1.002044","slug":"1-002044-dang-ky-su-dung-hoa-don-dien-tu","name":"Thủ tục đăng ký sử dụng hóa đơn điện tử","formality_type":"STANDARD","state":"UPDATED","decision_number":"2883/QĐ-BTC","decision_date":"2025-06-15","publication_date":"2025-06-20","promulgating_agency_code":"G12","promulgating_agency_name":"Bộ Tài chính","executing_agencies":"Cục Thuế","is_ministry":true,"is_province":false,"is_ward":false,"is_other_agency":false,"is_full_process":true,"is_non_territorial":false,"is_offline_only":false,"categories":["Thuế"],"source_url":"https://dichvucong.gov.vn/danh-sach-thu-tuc/019d2bfd-bd01-749e-9e73-0458916b13c2","source_updated_at":"2025-06-20T06:00:00.000Z","legal_basis_count":1,"linked_legal_basis_count":1,"has_drift_alert":false,"executing_agencies_details":[],"categories_details":[],"subject_types":[],"results":[],"execution_methods":[],"execution_steps":[],"execution_cases":[],"requirements_and_conditions":null,"legal_bases":[],"attachments":[],"as_of_date":"2025-07-01","content_sha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer restSrv.Close()

	// Stage A mode: 19 REST routes
	repA := &reporter{}
	routesA := verifyREST(repA, restSrv.URL+"/v1/law", "dos_sk_test", false, false, false, false, false, false, false, false)
	if len(repA.errors) != 0 || len(routesA) != 19 {
		t.Fatalf("Stage A verifyREST failed: len=%d errors=%v", len(routesA), repA.errors)
	}

	// Stage B1 mode: 26 REST routes + TaxCode checks
	repB := &reporter{}
	routesB := verifyREST(repB, restSrv.URL+"/v1/law", "dos_sk_test", true, false, false, false, false, false, false, false)
	if len(repB.errors) != 0 || len(routesB) != 26 {
		t.Fatalf("Stage B1 verifyREST failed: len=%d errors=%v", len(routesB), repB.errors)
	}

	// Stage B2 mode: 27 REST routes (+ Regulatory Impact Assessment)
	repB2 := &reporter{}
	routesB2 := verifyREST(repB2, restSrv.URL+"/v1/law", "dos_sk_test", true, true, false, false, false, false, false, false)
	if len(repB2.errors) != 0 || len(routesB2) != 27 {
		t.Fatalf("Stage B2 verifyREST failed: len=%d errors=%v", len(routesB2), repB2.errors)
	}

	// Stage B3 mode: 29 REST routes (+ Supreme Court Precedents / Case Law)
	repB3 := &reporter{}
	routesB3 := verifyREST(repB3, restSrv.URL+"/v1/law", "dos_sk_test", true, true, true, false, false, false, false, false)
	if len(repB3.errors) != 0 || len(routesB3) != 29 {
		t.Fatalf("Stage B3 verifyREST failed: len=%d errors=%v", len(routesB3), repB3.errors)
	}

	// Stage B4 mode: 31 REST routes (+ Official Legal Templates)
	repB4 := &reporter{}
	routesB4 := verifyREST(repB4, restSrv.URL+"/v1/law", "dos_sk_test", true, true, true, true, false, false, false, false)
	if len(repB4.errors) != 0 || len(routesB4) != 31 {
		t.Fatalf("Stage B4 verifyREST failed: len=%d errors=%v", len(routesB4), repB4.errors)
	}

	// Stage B5 mode: 32 REST routes (+ Curated Contract Templates .docx export)
	repB5 := &reporter{}
	routesB5 := verifyREST(repB5, restSrv.URL+"/v1/law", "dos_sk_test", true, true, true, true, true, false, false, false)
	if len(repB5.errors) != 0 || len(routesB5) != 32 {
		t.Fatalf("Stage B5 verifyREST failed: len=%d errors=%v", len(routesB5), repB5.errors)
	}

	// Stage B6 mode: 33 REST routes (+ GET /catalog q search param & degraded flag)
	repB6 := &reporter{}
	routesB6 := verifyREST(repB6, restSrv.URL+"/v1/law", "dos_sk_test", true, true, true, true, true, true, false, false)
	if len(repB6.errors) != 0 || len(routesB6) != 33 {
		t.Fatalf("Stage B6 verifyREST failed: len=%d errors=%v", len(routesB6), repB6.errors)
	}

	// Stage B7 mode: 36 REST routes (+ HS Code & FTA Tariff 3 routes)
	repB7 := &reporter{}
	routesB7 := verifyREST(repB7, restSrv.URL+"/v1/law", "dos_sk_test", true, true, true, true, true, true, true, false)
	if len(repB7.errors) != 0 || len(routesB7) != 36 {
		t.Fatalf("Stage B7 verifyREST failed: len=%d errors=%v", len(routesB7), repB7.errors)
	}

	// Stage B8 mode: 38 REST routes (+ Administrative Procedures TTHC 2 routes)
	repB8 := &reporter{}
	routesB8 := verifyREST(repB8, restSrv.URL+"/v1/law", "dos_sk_test", true, true, true, true, true, true, true, true)
	if len(repB8.errors) != 0 || len(routesB8) != 38 {
		t.Fatalf("Stage B8 verifyREST failed: len=%d errors=%v", len(routesB8), repB8.errors)
	}

	// MCP mock server parameterized by tool list (11 vs 13)
	newMCPServer := func(toolNames []string) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw, _ := io.ReadAll(r.Body)
			var body struct {
				ID     any            `json:"id"`
				Method string         `json:"method"`
				Params map[string]any `json:"params"`
			}
			_ = json.Unmarshal(raw, &body)
			w.Header().Set("Content-Type", "application/json")
			switch body.Method {
			case "initialize":
				w.Header().Set("Mcp-Session-Id", "mock-sess-2026")
				_ = json.NewEncoder(w).Encode(map[string]any{
					"jsonrpc": "2.0",
					"id":      body.ID,
					"result":  map[string]any{"protocolVersion": doslaw.MCPProtocolVersion},
				})
			case "notifications/initialized":
				w.WriteHeader(http.StatusAccepted)
			case "ping":
				_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": body.ID, "result": map[string]any{}})
			case "tools/list":
				tools := make([]map[string]any, len(toolNames))
				for i, n := range toolNames {
					tools[i] = map[string]any{"name": n}
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": body.ID, "result": map[string]any{"tools": tools}})
			case "tools/call":
				name, _ := body.Params["name"].(string)
				sess := "missing"
				if r.Header.Get("Mcp-Session-Id") == "mock-sess-2026" {
					sess = "seen"
				}
				_ = json.NewEncoder(w).Encode(map[string]any{
					"jsonrpc": "2.0",
					"id":      body.ID,
					"result": map[string]any{
						"content":           []map[string]any{{"type": "text", "text": "{}"}},
						"structuredContent": map[string]any{"ok": true, "tool": name, "session": sess},
						"isError":           false,
					},
				})
			}
		}))
	}

	tools11 := []string{
		"search_laws", "get_article", "get_law_as_of", "check_effectiveness",
		"compare_versions", "get_related_laws", "get_recent_changes",
		"get_wiki_topic", "verify_citation", "check_obligations", "subscribe_changes",
	}
	tools13 := append(append([]string(nil), tools11...), "check_business_risk", "check_invoice_vendor_risk")
	tools14 := append(append([]string(nil), tools13...), "assess_regulatory_impact")
	tools16 := append(append([]string(nil), tools14...), "search_precedents", "get_precedent")
	tools18 := append(append([]string(nil), tools16...), "search_templates", "get_template")
	tools20 := append(append([]string(nil), tools18...), "search_hs_codes", "get_hs_tariff")
	tools22 := append(append([]string(nil), tools20...), "search_procedures", "get_procedure")

	mcp11 := newMCPServer(tools11)
	defer mcp11.Close()
	repMCP11 := &reporter{}
	called11 := verifyMCP(repMCP11, mcp11.URL, "dos_sk_test", tools11, false, false, false, false, false, false)
	if len(repMCP11.errors) != 0 || len(called11) != 11 {
		t.Fatalf("Stage A verifyMCP (11 tools) failed: len=%d errors=%v", len(called11), repMCP11.errors)
	}

	mcp13 := newMCPServer(tools13)
	defer mcp13.Close()
	repMCP13 := &reporter{}
	called13 := verifyMCP(repMCP13, mcp13.URL, "dos_sk_test", tools13, true, false, false, false, false, false)
	if len(repMCP13.errors) != 0 || len(called13) != 13 {
		t.Fatalf("Stage B1 verifyMCP (13 tools) failed: len=%d errors=%v", len(called13), repMCP13.errors)
	}

	mcp14 := newMCPServer(tools14)
	defer mcp14.Close()
	repMCP14Auto := &reporter{}
	called14Auto := verifyMCP(repMCP14Auto, mcp14.URL, "dos_sk_test", tools14, true, false, false, false, false, false)
	if len(repMCP14Auto.errors) != 0 || len(called14Auto) != 14 {
		t.Fatalf("Stage B2 verifyMCP (14 tools auto-detected) failed: len=%d errors=%v", len(called14Auto), repMCP14Auto.errors)
	}

	repMCP14Explicit := &reporter{}
	called14Explicit := verifyMCP(repMCP14Explicit, mcp14.URL, "dos_sk_test", tools14, true, true, false, false, false, false)
	if len(repMCP14Explicit.errors) != 0 || len(called14Explicit) != 14 {
		t.Fatalf("Stage B2 verifyMCP (14 tools explicit) failed: len=%d errors=%v", len(called14Explicit), repMCP14Explicit.errors)
	}

	mcp16 := newMCPServer(tools16)
	defer mcp16.Close()
	repMCP16Auto := &reporter{}
	called16Auto := verifyMCP(repMCP16Auto, mcp16.URL, "dos_sk_test", tools16, true, true, false, false, false, false)
	if len(repMCP16Auto.errors) != 0 || len(called16Auto) != 16 {
		t.Fatalf("Stage B3 verifyMCP (16 tools auto-detected) failed: len=%d errors=%v", len(called16Auto), repMCP16Auto.errors)
	}

	repMCP16Explicit := &reporter{}
	called16Explicit := verifyMCP(repMCP16Explicit, mcp16.URL, "dos_sk_test", tools16, true, true, true, false, false, false)
	if len(repMCP16Explicit.errors) != 0 || len(called16Explicit) != 16 {
		t.Fatalf("Stage B3 verifyMCP (16 tools explicit) failed: len=%d errors=%v", len(called16Explicit), repMCP16Explicit.errors)
	}

	mcp18 := newMCPServer(tools18)
	defer mcp18.Close()
	repMCP18Auto := &reporter{}
	called18Auto := verifyMCP(repMCP18Auto, mcp18.URL, "dos_sk_test", tools18, true, true, true, false, false, false)
	if len(repMCP18Auto.errors) != 0 || len(called18Auto) != 18 {
		t.Fatalf("Stage B4 verifyMCP (18 tools auto-detected) failed: len=%d errors=%v", len(called18Auto), repMCP18Auto.errors)
	}

	repMCP18Explicit := &reporter{}
	called18Explicit := verifyMCP(repMCP18Explicit, mcp18.URL, "dos_sk_test", tools18, true, true, true, true, false, false)
	if len(repMCP18Explicit.errors) != 0 || len(called18Explicit) != 18 {
		t.Fatalf("Stage B4 verifyMCP (18 tools explicit) failed: len=%d errors=%v", len(called18Explicit), repMCP18Explicit.errors)
	}

	mcp20 := newMCPServer(tools20)
	defer mcp20.Close()
	repMCP20Auto := &reporter{}
	called20Auto := verifyMCP(repMCP20Auto, mcp20.URL, "dos_sk_test", tools20, true, true, true, true, false, false)
	if len(repMCP20Auto.errors) != 0 || len(called20Auto) != 20 {
		t.Fatalf("Stage B7 verifyMCP (20 tools auto-detected) failed: len=%d errors=%v", len(called20Auto), repMCP20Auto.errors)
	}

	repMCP20Explicit := &reporter{}
	called20Explicit := verifyMCP(repMCP20Explicit, mcp20.URL, "dos_sk_test", tools20, true, true, true, true, true, false)
	if len(repMCP20Explicit.errors) != 0 || len(called20Explicit) != 20 {
		t.Fatalf("Stage B7 verifyMCP (20 tools explicit) failed: len=%d errors=%v", len(called20Explicit), repMCP20Explicit.errors)
	}

	mcp22 := newMCPServer(tools22)
	defer mcp22.Close()
	repMCP22Auto := &reporter{}
	called22Auto := verifyMCP(repMCP22Auto, mcp22.URL, "dos_sk_test", tools22, true, true, true, true, true, false)
	if len(repMCP22Auto.errors) != 0 || len(called22Auto) != 22 {
		t.Fatalf("Stage B8 verifyMCP (22 tools auto-detected) failed: len=%d errors=%v", len(called22Auto), repMCP22Auto.errors)
	}

	repMCP22Explicit := &reporter{}
	called22Explicit := verifyMCP(repMCP22Explicit, mcp22.URL, "dos_sk_test", tools22, true, true, true, true, true, true)
	if len(repMCP22Explicit.errors) != 0 || len(called22Explicit) != 22 {
		t.Fatalf("Stage B8 verifyMCP (22 tools explicit) failed: len=%d errors=%v", len(called22Explicit), repMCP22Explicit.errors)
	}
}
