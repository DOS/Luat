package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func runTestCLI(t *testing.T, env map[string]string, args ...string) (int, string, string) {
	t.Helper()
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

func TestVersionAndHelp(t *testing.T) {
	code, out, errOut := runTestCLI(t, nil, "--version")
	if code != 0 {
		t.Fatalf("--version exit=%d stderr=%q", code, errOut)
	}
	if !strings.Contains(out, doslaw.SDKVersion) {
		t.Fatalf("--version output %q does not contain %q", out, doslaw.SDKVersion)
	}

	code, out, _ = runTestCLI(t, nil, "--help")
	if code != 0 || !strings.Contains(out, "doctor") || !strings.Contains(out, "mcp-test") || !strings.Contains(out, "templates") || !strings.Contains(out, "catalog") {
		t.Fatalf("--help unexpected: code=%d out=%q", code, out)
	}

	for _, sub := range []string{"doctor", "mcp-test", "templates", "catalog"} {
		code, out, _ = runTestCLI(t, nil, sub, "--help")
		if code != 0 || !strings.Contains(out, sub) {
			t.Fatalf("%s --help failed: code=%d out=%q", sub, code, out)
		}
	}

	code, _, errOut = runTestCLI(t, nil, "no-such-cmd")
	if code != 2 || !strings.Contains(errOut, "unknown subcommand") {
		t.Fatalf("unknown subcommand: code=%d stderr=%q", code, errOut)
	}
}

func TestURLValidation(t *testing.T) {
	valid := []string{
		"https://api.dos.ai/v1/law",
		"https://api.dos.ai/mcp/law/",
		"http://127.0.0.1:8080/v1/law",
		"http://localhost:3000/mcp/law",
		"http://[::1]:9000/v1/law",
	}
	for _, u := range valid {
		if _, err := validateEndpointURL(u, "--base-url"); err != nil {
			t.Errorf("expected valid URL %q, got error: %v", u, err)
		}
	}

	invalid := []string{
		"",
		"http://api.dos.ai/v1/law",
		"http://example.com/mcp",
		"javascript:alert(1)",
		"ftp://api.dos.ai/v1/law",
		"https://user:pass@api.dos.ai/v1/law",
		"https://@api.dos.ai/v1/law",
		"https://api.dos.ai/v1/law?x=1",
		"https://api.dos.ai/v1/law#frag",
		"https://api.dos.ai/v1/law\n",
	}
	for _, u := range invalid {
		if _, err := validateEndpointURL(u, "--base-url"); err == nil {
			t.Errorf("expected invalid URL %q to be rejected", u)
		}
	}
}

func TestDoctorMockAndOffline(t *testing.T) {
	secret := "dos_sk_live_supersecret_987654321"

	// 1. --mock --json
	code, out, errOut := runTestCLI(t, map[string]string{"DOS_API_KEY": secret}, "doctor", "--mock", "--json")
	if code != 0 {
		t.Fatalf("doctor --mock --json exit=%d stderr=%q out=%q", code, errOut, out)
	}
	if strings.Contains(out, secret) || strings.Contains(errOut, secret) {
		t.Fatalf("doctor leaked raw API key!")
	}
	var report doctorReport
	if err := json.Unmarshal([]byte(out), &report); err != nil {
		t.Fatalf("decode doctor JSON: %v\nraw=%s", err, out)
	}
	if !report.OK || report.Mode != "mock" || report.SDKVersion != doslaw.SDKVersion {
		t.Fatalf("unexpected doctor report: %+v", report)
	}
	var sawREST, sawMCP bool
	for _, c := range report.Checks {
		if c.Name == "rest_health" && c.OK && c.Status == "pass" {
			sawREST = true
		}
		if c.Name == "mcp_health" && c.OK && c.Status == "pass" && strings.Contains(c.Detail, "20/20") {
			sawMCP = true
		}
	}
	if !sawREST || !sawMCP {
		t.Fatalf("expected rest_health and mcp_health 20/20 pass, got checks=%+v", report.Checks)
	}

	// 2. --offline --json
	code, out, errOut = runTestCLI(t, nil, "doctor", "--offline", "--json")
	if code != 0 {
		t.Fatalf("doctor --offline --json exit=%d stderr=%q", code, errOut)
	}
	var offReport doctorReport
	if err := json.Unmarshal([]byte(out), &offReport); err != nil {
		t.Fatalf("decode offline doctor JSON: %v", err)
	}
	if !offReport.OK || offReport.Mode != "offline" {
		t.Fatalf("unexpected offline doctor report: %+v", offReport)
	}

	// 3. Insecure non-loopback HTTP fails url_safety
	code, out, _ = runTestCLI(t, nil, "doctor", "--offline", "--base-url", "http://api.dos.ai/v1/law", "--json")
	if code != 1 {
		t.Fatalf("expected exit 1 for insecure base-url in doctor, got %d (out=%q)", code, out)
	}

	// 4. --mock and --offline mutually exclusive
	code, _, errOut = runTestCLI(t, nil, "doctor", "--mock", "--offline")
	if code != 2 || !strings.Contains(errOut, "mutually exclusive") {
		t.Fatalf("expected exit 2 for --mock --offline, got code=%d stderr=%q", code, errOut)
	}
}

func TestMCPTestMockAll(t *testing.T) {
	code, out, errOut := runTestCLI(t, nil, "mcp-test", "--mock", "--all", "--json")
	if code != 0 {
		t.Fatalf("mcp-test --mock --all --json exit=%d stderr=%q out=%q", code, errOut, out)
	}
	var report mcpTestReport
	if err := json.Unmarshal([]byte(out), &report); err != nil {
		t.Fatalf("decode mcp-test JSON: %v\nraw=%s", err, out)
	}
	if !report.OK || report.Mode != "mock" {
		t.Fatalf("expected OK mock report, got %+v", report)
	}
	if report.ToolCount != 20 || report.ExpectedToolCount != 20 || len(report.MissingTools) != 0 {
		t.Fatalf("expected 20/20 tools with 0 missing, got %+v", report)
	}
	// initialize + tools/list + 6 safe read-only tools = 8 steps
	if len(report.Steps) != 8 {
		t.Fatalf("expected 8 steps, got %d: %+v", len(report.Steps), report.Steps)
	}
	for _, s := range report.Steps {
		if !s.OK {
			t.Fatalf("step %s failed: %+v", s.Name, s)
		}
		if strings.Contains(s.Name, "subscribe_changes") {
			t.Fatalf("mcp-test --all MUST NEVER call subscribe_changes")
		}
	}
}

func TestMCPTestLiveLoopbackAndErrors(t *testing.T) {
	// Loopback MCP server missing 17 tools -> fails tools/list
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		w.Header().Set("Content-Type", "application/json")
		switch req.Method {
		case "notifications/initialized":
			w.WriteHeader(http.StatusAccepted)
		case "initialize":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      req.ID,
				"result":  map[string]any{"protocolVersion": doslaw.MCPProtocolVersion},
			})
		case "tools/list":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      req.ID,
				"result": map[string]any{
					"tools": []map[string]any{{"name": "search_laws"}},
				},
			})
		case "tools/call":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      req.ID,
				"result": map[string]any{
					"content": []map[string]any{{"type": "text", "text": "{}"}},
					"isError": false,
				},
			})
		}
	}))
	defer srv.Close()

	secret := "dos_sk_mcp_secret_xyz"
	code, out, errOut := runTestCLI(t, map[string]string{"DOS_API_KEY": secret}, "mcp-test", "--endpoint", srv.URL, "--json")
	if code != 1 {
		t.Fatalf("expected exit 1 for incomplete tools/list, got %d out=%q stderr=%q", code, out, errOut)
	}
	if strings.Contains(out, secret) || strings.Contains(errOut, secret) {
		t.Fatalf("mcp-test leaked API key")
	}
	var report mcpTestReport
	if err := json.Unmarshal([]byte(out), &report); err != nil {
		t.Fatalf("decode JSON: %v", err)
	}
	if report.OK || len(report.MissingTools) != 19 {
		t.Fatalf("expected 19 missing tools, got %+v", report)
	}

	// Reject non-loopback http:// endpoint
	code, _, errOut = runTestCLI(t, map[string]string{"DOS_API_KEY": secret}, "mcp-test", "--endpoint", "http://api.dos.ai/mcp/law")
	if code != 2 || !strings.Contains(errOut, "https://") {
		t.Fatalf("expected exit 2 for insecure endpoint, got code=%d stderr=%q", code, errOut)
	}

	// Reject invalid --args JSON
	code, _, errOut = runTestCLI(t, nil, "mcp-test", "--mock", "--tool", "search_laws", "--args", "{bad")
	if code != 2 || !strings.Contains(errOut, "valid JSON object") {
		t.Fatalf("expected exit 2 for bad --args, got code=%d stderr=%q", code, errOut)
	}
}

func TestTemplatesOfflineValidators(t *testing.T) {
	// Valid IDs (zero network, no API key)
	validIDs := []string{
		"proc:1.002345",
		"app:ver-2026-01",
		"curated:hop-dong-lao-dong",
	}
	for _, id := range validIDs {
		code, out, errOut := runTestCLI(t, nil, "templates", "--validate-id", id, "--json")
		if code != 0 {
			t.Fatalf("--validate-id %q exit=%d stderr=%q out=%q", id, code, errOut, out)
		}
		var res map[string]any
		if err := json.Unmarshal([]byte(out), &res); err != nil || res["valid"] != true {
			t.Fatalf("--validate-id %q unexpected JSON: %s", id, out)
		}
	}

	// Invalid IDs
	for _, id := range []string{"bad", "proc:../etc", "curated:UPPER", "unknown:12345"} {
		code, out, _ := runTestCLI(t, nil, "templates", "--validate-id", id, "--json")
		if code != 1 {
			t.Fatalf("expected exit 1 for invalid id %q, got %d (out=%q)", id, code, out)
		}
	}

	// Valid official gov URLs
	validURLs := []string{
		"https://dichvucong.gov.vn/files/mau-01.docx",
		"https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
		"https://quochoi.vn/documents/bieu-mau.pdf",
	}
	for _, u := range validURLs {
		code, out, errOut := runTestCLI(t, nil, "templates", "--check-url", u, "--json")
		if code != 0 {
			t.Fatalf("--check-url %q exit=%d stderr=%q out=%q", u, code, errOut, out)
		}
		var res map[string]any
		if err := json.Unmarshal([]byte(out), &res); err != nil || res["valid"] != true || res["official"] != true {
			t.Fatalf("--check-url %q unexpected JSON: %s", u, out)
		}
	}

	// Rejected URLs
	rejectedURLs := []string{
		"http://dichvucong.gov.vn/files/mau-01.docx",
		"javascript:alert(1)",
		"https://user:pass@dichvucong.gov.vn/f.pdf",
		"https://evil.example.com/dichvucong.gov.vn/f.pdf",
		"https://dichvucong.gov.vn:8443/f.pdf",
	}
	for _, u := range rejectedURLs {
		code, out, _ := runTestCLI(t, nil, "templates", "--check-url", u, "--json")
		if code != 1 {
			t.Fatalf("expected exit 1 for rejected url %q, got %d (out=%q)", u, code, out)
		}
	}
}

func TestTemplatesRESTAndDocxDownload(t *testing.T) {
	validDocx := append([]byte{'P', 'K', 0x03, 0x04}, []byte("mock-ooxml-docx-content")...)

	var mode string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v1/law/templates" && r.Method == http.MethodGet:
			if r.URL.Query().Get("q") != "hợp đồng" {
				t.Errorf("expected q='hợp đồng', got %q", r.URL.Query().Get("q"))
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []map[string]any{
					{
						"id":                   "curated:hop-dong-lao-dong",
						"title":                "Hợp đồng lao động",
						"source_type":          "curated_contract",
						"effectiveness_status": "valid",
					},
				},
				"pagination":        map[string]any{"page": 1, "limit": 10, "total_items": 1, "total_pages": 1},
				"as_of_date":        "2026-01-01",
				"filters":           map[string]any{"source_type": "all", "status": "all"},
				"available_domains": []string{"labor"},
			})

		case strings.HasSuffix(r.URL.Path, "/docx") && r.Method == http.MethodGet:
			w.Header().Set("X-Request-Id", "req-docx-1")
			if mode == "bad-magic" {
				w.Header().Set("Content-Type", "application/octet-stream")
				_, _ = w.Write([]byte("not-a-zip"))
				return
			}
			w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
			if mode == "evil-filename" {
				w.Header().Set("Content-Disposition", `attachment; filename="../../etc/passwd"`)
			} else {
				w.Header().Set("Content-Disposition", `attachment; filename="hop-dong-lao-dong.docx"`)
			}
			_, _ = w.Write(validDocx)

		case strings.HasPrefix(r.URL.Path, "/v1/law/templates/") && r.Method == http.MethodGet:
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":                   "curated:hop-dong-lao-dong",
				"title":                "Hợp đồng lao động",
				"source_type":          "curated_contract",
				"effectiveness_status": "valid",
				"as_of_date":           "2026-01-01",
				"legal_bases":          []any{},
			})

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	env := map[string]string{"DOS_API_KEY": "dos_sk_test_templates_123"}
	baseURL := srv.URL + "/v1/law"

	// 1. REST list with positional query + flags AFTER positional
	code, out, errOut := runTestCLI(t, env, "templates", "hợp đồng", "--source-type", "curated_contract", "--limit", "10", "--base-url", baseURL, "--json")
	if code != 0 {
		t.Fatalf("templates list exit=%d stderr=%q", code, errOut)
	}
	if !strings.Contains(out, "curated:hop-dong-lao-dong") {
		t.Fatalf("templates list unexpected out=%q", out)
	}

	// 2. REST detail --id
	code, out, errOut = runTestCLI(t, env, "templates", "--id", "curated:hop-dong-lao-dong", "--base-url", baseURL)
	if code != 0 || !strings.Contains(out, "Hợp đồng lao động") {
		t.Fatalf("templates --id exit=%d stderr=%q out=%q", code, errOut, out)
	}

	// 3. Binary DOCX download with --out and overwrite guard
	tmpDir := t.TempDir()
	outPath := filepath.Join(tmpDir, "contract.docx")
	code, out, errOut = runTestCLI(t, env, "templates", "--docx", "curated:hop-dong-lao-dong", "--out", outPath, "--base-url", baseURL, "--json")
	if code != 0 {
		t.Fatalf("templates --docx exit=%d stderr=%q out=%q", code, errOut, out)
	}
	gotBytes, err := os.ReadFile(outPath)
	if err != nil || !bytes.Equal(gotBytes, validDocx) {
		t.Fatalf("downloaded docx mismatch: err=%v len=%d", err, len(gotBytes))
	}

	// Refuses to overwrite without --force
	code, _, errOut = runTestCLI(t, env, "templates", "--docx", "curated:hop-dong-lao-dong", "--out", outPath, "--base-url", baseURL)
	if code != 2 || !strings.Contains(errOut, "already exists") {
		t.Fatalf("expected overwrite refusal exit 2, got code=%d stderr=%q", code, errOut)
	}

	// Overwrites with --force
	code, _, errOut = runTestCLI(t, env, "templates", "--docx", "curated:hop-dong-lao-dong", "--out", outPath, "--force", "--base-url", baseURL)
	if code != 0 {
		t.Fatalf("expected --force overwrite success, got code=%d stderr=%q", code, errOut)
	}

	// Rejects symlink output path
	linkPath := filepath.Join(tmpDir, "link.docx")
	if err := os.Symlink(outPath, linkPath); err == nil {
		code, _, errOut = runTestCLI(t, env, "templates", "--docx", "curated:hop-dong-lao-dong", "--out", linkPath, "--force", "--base-url", baseURL)
		if code != 2 || !strings.Contains(errOut, "symbolic link") {
			t.Fatalf("expected symlink refusal, got code=%d stderr=%q", code, errOut)
		}
	}

	// Sanitizes malicious Content-Disposition filename
	mode = "evil-filename"
	code, out, errOut = runTestCLI(t, env, "templates", "--docx", "curated:hop-dong-lao-dong", "--base-url", baseURL, "--json")
	if code != 0 {
		t.Fatalf("evil-filename docx exit=%d stderr=%q", code, errOut)
	}
	var dlMeta map[string]any
	if err := json.Unmarshal([]byte(out), &dlMeta); err != nil {
		t.Fatalf("decode docx JSON: %v", err)
	}
	if dlMeta["filename"] != "hop-dong-lao-dong.docx" {
		t.Fatalf("expected sanitized fallback filename, got %v", dlMeta["filename"])
	}

	// Rejects non-PK\x03\x04 binary payload
	mode = "bad-magic"
	code, _, errOut = runTestCLI(t, env, "templates", "--docx", "curated:hop-dong-lao-dong", "--base-url", baseURL)
	if code != 1 || !strings.Contains(errOut, "PK\\x03\\x04") {
		t.Fatalf("expected bad-magic rejection exit 1, got code=%d stderr=%q", code, errOut)
	}
}

func TestCatalogQueryValidationAndDegradedWarning(t *testing.T) {
	var requestCount atomic.Int32
	var lastQ string
	degradedFlag := true

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestCount.Add(1)
		lastQ = r.URL.Query().Get("q")
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"items": []map[string]any{
				{
					"doc_uri":              "vn/nd/2020/123-nd-cp",
					"doc_number":           "123/2020/ND-CP",
					"title":                "Nghị định về hóa đơn, chứng từ",
					"doc_type":             "nd",
					"doc_type_label":       "Nghị định",
					"issuer":               "Chính phủ",
					"domains":              []string{"tax"},
					"effectiveness_status": "effective",
					"quality_tier":         "gold",
				},
			},
			"pagination": map[string]any{"page": 1, "limit": 10, "total_items": 1, "total_pages": 1},
			"facets":     map[string]any{"total_documents": 1, "counts_by_domain": []any{}, "counts_by_doc_type": []any{}},
			"as_of_date": "2026-01-01",
			"degraded":   degradedFlag,
		})
	}))
	defer srv.Close()

	env := map[string]string{"DOS_API_KEY": "dos_sk_catalog_secret_456"}
	baseURL := srv.URL + "/v1/law"

	// 1. Conflicting [query] and --q rejected BEFORE HTTP call with exit code 2
	code, _, errOut := runTestCLI(t, env, "catalog", "thuế", "--q", "hóa đơn", "--base-url", baseURL)
	if code != 2 || !strings.Contains(errOut, "conflicting catalog query") {
		t.Fatalf("expected exit 2 for conflicting query, got code=%d stderr=%q", code, errOut)
	}
	if requestCount.Load() != 0 {
		t.Fatalf("expected 0 HTTP requests on conflicting query, got %d", requestCount.Load())
	}

	// 2. >160 Unicode runes rejected BEFORE HTTP call with exit code 2
	tooLong := strings.Repeat("ế", 161)
	code, _, errOut = runTestCLI(t, env, "catalog", "--q", tooLong, "--base-url", baseURL)
	if code != 2 || !strings.Contains(errOut, "at most 160 characters") {
		t.Fatalf("expected exit 2 for >160 runes, got code=%d stderr=%q", code, errOut)
	}
	if requestCount.Load() != 0 {
		t.Fatalf("expected 0 HTTP requests on >160 runes, got %d", requestCount.Load())
	}

	// 3. --scope central + --province rejected BEFORE HTTP call
	code, _, errOut = runTestCLI(t, env, "catalog", "--scope", "central", "--province", "ha-noi", "--base-url", baseURL)
	if code != 2 || !strings.Contains(errOut, "cannot be combined") {
		t.Fatalf("expected exit 2 for central+province, got code=%d stderr=%q", code, errOut)
	}
	if requestCount.Load() != 0 {
		t.Fatalf("expected 0 HTTP requests on central+province, got %d", requestCount.Load())
	}

	// 4. Exact 160 Unicode runes succeeds & forwards trimmed q; human output includes exact degraded warning
	exact160 := "  " + strings.Repeat("ế", 160) + "  "
	code, out, errOut := runTestCLI(t, env, "catalog", "--q", exact160, "--base-url", baseURL)
	if code != 0 {
		t.Fatalf("expected exit 0 for 160 runes, got code=%d stderr=%q", code, errOut)
	}
	if lastQ != strings.Repeat("ế", 160) {
		t.Fatalf("expected trimmed 160-rune q forwarded, got len=%d", len([]rune(lastQ)))
	}
	if !strings.Contains(out, catalogDegradedWarning) {
		t.Fatalf("expected degraded warning in human output, got:\n%s", out)
	}

	// 5. --json output remains pure JSON without warning text when degraded=true
	code, out, errOut = runTestCLI(t, env, "catalog", "--query", "hóa đơn", "--base-url", baseURL, "--json")
	if code != 0 {
		t.Fatalf("catalog --json exit=%d stderr=%q", code, errOut)
	}
	if strings.Contains(out, "Warning:") {
		t.Fatalf("--json output must be pure JSON without Warning text, got:\n%s", out)
	}
	var parsed doslaw.CatalogResponse
	if err := json.Unmarshal([]byte(out), &parsed); err != nil {
		t.Fatalf("catalog --json not valid JSON: %v\nraw=%s", err, out)
	}
	if parsed.Degraded == nil || !*parsed.Degraded {
		t.Fatalf("expected degraded=true in JSON response, got %+v", parsed.Degraded)
	}
}

func TestSecretRedactionOnServerEchoError(t *testing.T) {
	secret := "dos_sk_never_print_this_secret_token"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": map[string]any{
				"code":    "unauthorized",
				"message": "Invalid credential Bearer " + secret + " and raw " + secret,
			},
		})
	}))
	defer srv.Close()

	code, out, errOut := runTestCLI(t, nil, "catalog", "--api-key", secret, "--base-url", srv.URL+"/v1/law")
	if code != 1 {
		t.Fatalf("expected exit 1 on 401, got %d", code)
	}
	if strings.Contains(out, secret) || strings.Contains(errOut, secret) {
		t.Fatalf("raw API key leaked in output! stdout=%q stderr=%q", out, errOut)
	}
	if !strings.Contains(errOut, "[REDACTED]") {
		t.Fatalf("expected [REDACTED] marker in stderr, got %q", errOut)
	}
}
