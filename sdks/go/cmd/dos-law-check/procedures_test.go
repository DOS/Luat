package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func runProceduresCLI(args []string, env map[string]string) (int, string, string) {
	var stdout, stderr bytes.Buffer
	code := run(context.Background(), args, cliIO{
		env: func(k string) string {
			if env == nil {
				return ""
			}
			return env[k]
		},
		stdout: &stdout,
		stderr: &stderr,
	})
	return code, stdout.String(), stderr.String()
}

func TestProceduresHelpAndDispatch(t *testing.T) {
	code, out, errOut := runProceduresCLI([]string{"--help"}, nil)
	if code != 0 || !strings.Contains(out, "procedures") {
		t.Fatalf("top-level help missing procedures: code=%d out=%q err=%q", code, out, errOut)
	}

	code, out, errOut = runProceduresCLI([]string{"procedures"}, nil)
	if code != 0 || !strings.Contains(out, "--validate-code") || !strings.Contains(out, "procedures search") {
		t.Fatalf("procedures help unexpected: code=%d out=%q err=%q", code, out, errOut)
	}

	code, _, errOut = runProceduresCLI([]string{"procedures", "bogus"}, nil)
	if code == 0 || !strings.Contains(errOut, "unknown procedures subcommand") {
		t.Fatalf("expected unknown subcommand error: code=%d err=%q", code, errOut)
	}
}

func TestProceduresValidateCodeOffline(t *testing.T) {
	code, out, errOut := runProceduresCLI([]string{"procedures", "--validate-code", "2.002043"}, nil)
	if code != 0 || strings.TrimSpace(out) != "2.002043" || errOut != "" {
		t.Fatalf("valid code text failed: code=%d out=%q err=%q", code, out, errOut)
	}

	code, out, errOut = runProceduresCLI([]string{"procedures", "--validate-code", "2-002043-dang-ky-thanh-lap-cong-ty-co-phan", "--json"}, nil)
	if code != 0 || errOut != "" {
		t.Fatalf("valid slug json failed: code=%d out=%q err=%q", code, out, errOut)
	}
	var validPayload procedureValidateValidOutput
	if err := json.Unmarshal([]byte(out), &validPayload); err != nil {
		t.Fatalf("decode valid json: %v (out=%q)", err, out)
	}
	if !validPayload.Valid || validPayload.Normalized != "2-002043-dang-ky-thanh-lap-cong-ty-co-phan" {
		t.Fatalf("unexpected valid payload: %+v", validPayload)
	}

	code, out, errOut = runProceduresCLI([]string{"procedures", "--validate-code", "../etc/passwd", "--json"}, nil)
	if code != 1 || errOut != "" {
		t.Fatalf("invalid traversal json expected exit 1: code=%d out=%q err=%q", code, out, errOut)
	}
	var invalidPayload procedureValidateInvalidOutput
	if err := json.Unmarshal([]byte(out), &invalidPayload); err != nil {
		t.Fatalf("decode invalid json: %v (out=%q)", err, out)
	}
	if invalidPayload.Valid || invalidPayload.Normalized != nil || invalidPayload.Reason == "" {
		t.Fatalf("unexpected invalid payload: %+v", invalidPayload)
	}

	code, _, errOut = runProceduresCLI([]string{"procedures", "--validate-code", "2.002043", "search"}, nil)
	if code == 0 || !strings.Contains(errOut, "cannot be combined") {
		t.Fatalf("expected combine error: code=%d err=%q", code, errOut)
	}
}

func TestProceduresSearchMockAndValidation(t *testing.T) {
	code, out, errOut := runProceduresCLI([]string{"procedures", "search", "công ty", "--level", "province", "--full-process", "--mock", "--json"}, nil)
	if code != 0 || errOut != "" {
		t.Fatalf("mock search json failed: code=%d out=%q err=%q", code, out, errOut)
	}
	var res doslaw.ProcedureSearchResponse
	if err := json.Unmarshal([]byte(out), &res); err != nil {
		t.Fatalf("decode mock search json: %v", err)
	}
	if len(res.Items) != 1 || res.Items[0].ProcedureCode != "2.002043" || !res.Items[0].HasDriftAlert {
		t.Fatalf("unexpected mock search items: %+v", res.Items)
	}
	if res.Filters.Level == nil || *res.Filters.Level != doslaw.ProcedureLevelProvince || res.Filters.FullProcess == nil || !*res.Filters.FullProcess {
		t.Fatalf("unexpected mock search filters: %+v", res.Filters)
	}

	code, out, errOut = runProceduresCLI([]string{"procedures", "search", "--full-process=false", "--mock"}, nil)
	if code != 0 || errOut != "" || !strings.Contains(out, "1.007410") || strings.Contains(out, "2.002043") {
		t.Fatalf("mock search text full-process=false failed: code=%d out=%q err=%q", code, out, errOut)
	}

	code, _, errOut = runProceduresCLI([]string{"procedures", "search", "--level", "invalid", "--mock"}, nil)
	if code == 0 || !strings.Contains(errOut, "--level") {
		t.Fatalf("expected invalid level error: code=%d err=%q", code, errOut)
	}

	code, _, errOut = runProceduresCLI([]string{"procedures", "search", "--page-size", "51", "--mock"}, nil)
	if code == 0 || !strings.Contains(errOut, "--page-size") {
		t.Fatalf("expected invalid page-size error: code=%d err=%q", code, errOut)
	}
}

func TestProceduresDetailMockAndValidation(t *testing.T) {
	code, out, errOut := runProceduresCLI([]string{"procedures", "detail", "2.002043", "--as-of", "2026-06-01", "--mock", "--json"}, nil)
	if code != 0 || errOut != "" {
		t.Fatalf("mock detail json failed: code=%d out=%q err=%q", code, out, errOut)
	}
	var detail doslaw.ProcedureDetail
	if err := json.Unmarshal([]byte(out), &detail); err != nil {
		t.Fatalf("decode mock detail json: %v", err)
	}
	if detail.ProcedureCode != "2.002043" || detail.AsOfDate != "2026-06-01" || len(detail.LegalBases) != 2 {
		t.Fatalf("unexpected mock detail: %+v", detail)
	}

	code, out, errOut = runProceduresCLI([]string{"procedures", "detail", "1.004912", "--mock"}, nil)
	if code != 0 || errOut != "" || !strings.Contains(out, "1.004912") || !strings.Contains(out, "Legal Bases:") {
		t.Fatalf("mock detail text failed: code=%d out=%q err=%q", code, out, errOut)
	}

	code, _, errOut = runProceduresCLI([]string{"procedures", "detail", "../bad", "--mock"}, nil)
	if code == 0 || !strings.Contains(errOut, "invalid procedure code") {
		t.Fatalf("expected invalid code error: code=%d err=%q", code, errOut)
	}

	code, _, errOut = runProceduresCLI([]string{"procedures", "detail", "2.002043", "--as-of", "2026-02-30", "--mock"}, nil)
	if code == 0 || !strings.Contains(errOut, "--as-of") {
		t.Fatalf("expected invalid as-of error: code=%d err=%q", code, errOut)
	}
}

func TestProceduresLiveLoopbackAndSecretRedaction(t *testing.T) {
	const secretKey = "dos_sk_live_procedures_secret_987654"
	var gotAuth, gotPath, gotQuery string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotPath = r.URL.Path
		gotQuery = r.URL.RawQuery
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/procedures":
			_, _ = io.WriteString(w, `{"items":[{"id":"id1","dvcqg_id":"id1","procedure_code":"2.002043","slug":"2-002043-test","name":"Đăng ký doanh nghiệp","formality_type":"STANDARD","state":"UPDATED","decision_number":null,"decision_date":null,"publication_date":null,"promulgating_agency_code":"G12","promulgating_agency_name":"Bộ Tài chính","executing_agencies":null,"is_ministry":false,"is_province":true,"is_ward":false,"is_other_agency":false,"is_full_process":true,"is_non_territorial":false,"is_offline_only":false,"categories":["Doanh nghiệp"],"source_url":"https://dichvucong.gov.vn/p/home/test","source_updated_at":null,"legal_basis_count":1,"linked_legal_basis_count":1,"has_drift_alert":false}],"pagination":{"page":1,"page_size":10,"total_items":1,"total_pages":1},"filters":{"q":"doanh nghiệp","level":"province","agency_code":"G12","category":null,"full_process":true}}`)
		case "/procedures/2.002043":
			_, _ = io.WriteString(w, `{"id":"id1","dvcqg_id":"id1","procedure_code":"2.002043","slug":"2-002043-test","name":"Đăng ký doanh nghiệp","formality_type":"STANDARD","state":"UPDATED","decision_number":null,"decision_date":null,"publication_date":null,"promulgating_agency_code":"G12","promulgating_agency_name":"Bộ Tài chính","executing_agencies":null,"is_ministry":false,"is_province":true,"is_ward":false,"is_other_agency":false,"is_full_process":true,"is_non_territorial":false,"is_offline_only":false,"categories":["Doanh nghiệp"],"source_url":"https://dichvucong.gov.vn/p/home/test","source_updated_at":null,"legal_basis_count":1,"linked_legal_basis_count":1,"has_drift_alert":true,"executing_agencies_details":[],"categories_details":[],"subject_types":[],"results":[],"execution_methods":[],"execution_steps":[],"execution_cases":[],"requirements_and_conditions":null,"legal_bases":[],"attachments":[],"as_of_date":"2026-07-01","content_sha256":"abc"}`)
		default:
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = io.WriteString(w, `{"error":{"code":"UNAUTHORIZED","message":"Bad key `+secretKey+`"}}`)
		}
	}))
	defer srv.Close()

	code, out, errOut := runProceduresCLI([]string{
		"procedures", "search", "doanh nghiệp",
		"--level", "province",
		"--agency-code", "G12",
		"--full-process",
		"--page-size", "10",
		"--base-url", srv.URL,
		"--json",
	}, map[string]string{"DOS_API_KEY": secretKey})
	if code != 0 || errOut != "" {
		t.Fatalf("live search failed: code=%d out=%q err=%q", code, out, errOut)
	}
	if gotAuth != "Bearer "+secretKey || gotPath != "/procedures" || !strings.Contains(gotQuery, "agency_code=G12") {
		t.Fatalf("unexpected live search request: auth=%q path=%q query=%q", gotAuth, gotPath, gotQuery)
	}

	code, out, errOut = runProceduresCLI([]string{
		"procedures", "detail", "2.002043",
		"--as-of", "2026-07-01",
		"--endpoint", srv.URL,
		"--json",
	}, map[string]string{"DOS_API_KEY": secretKey})
	if code != 0 || errOut != "" || !strings.Contains(out, `"as_of_date": "2026-07-01"`) {
		t.Fatalf("live detail failed: code=%d out=%q err=%q", code, out, errOut)
	}
	if gotPath != "/procedures/2.002043" || !strings.Contains(gotQuery, "as_of_date=2026-07-01") {
		t.Fatalf("unexpected live detail request: path=%q query=%q", gotPath, gotQuery)
	}

	// Secret redaction on error response
	code, _, errOut = runProceduresCLI([]string{
		"procedures", "detail", "9.999999",
		"--base-url", srv.URL,
		"--api-key", secretKey,
	}, nil)
	if code != 1 {
		t.Fatalf("expected 401 error exit 1, got %d", code)
	}
	if strings.Contains(errOut, secretKey) || !strings.Contains(errOut, "dos_sk_[REDACTED]") {
		t.Fatalf("secret was not redacted in stderr: %q", errOut)
	}

	// Non-loopback http:// rejected
	code, _, errOut = runProceduresCLI([]string{
		"procedures", "search",
		"--base-url", "http://api.example.com/v1/law",
		"--api-key", secretKey,
	}, nil)
	if code == 0 || !strings.Contains(errOut, "https://") {
		t.Fatalf("expected non-loopback http error: code=%d err=%q", code, errOut)
	}
}
