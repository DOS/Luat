package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	doslaw "github.com/DOS/Luat/sdks/go"
)

const (
	cliName              = "dos-law-check"
	defaultAPIKeyEnv     = "DOS_API_KEY"
	defaultTimeoutMillis = 15000
	maxTimeoutMillis     = 120000
	minLegalYear         = 1945
	maxLegalYear         = 2100
	maxIssuerRunes       = 120
	maxProvinceRunes     = 120
	maxTemplateQuery     = 200
	maxTemplateDomain    = 160
	minTemplatePage      = 1
	maxTemplatePage      = 1000
	minTemplateLimit     = 1
	maxTemplateLimit     = 100
	maxCatalogLimit      = 100
)

var (
	dosSKPattern   = regexp.MustCompile(`dos_sk_[A-Za-z0-9_.-]+`)
	bearerPattern  = regexp.MustCompile(`(?i)Bearer\s+[^\s"',;}\]]+`)
	isoDatePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	docxMagicBytes = []byte{'P', 'K', 0x03, 0x04}

	canonicalMCPTools = []string{
		"search_laws",
		"get_article",
		"get_law_as_of",
		"check_effectiveness",
		"compare_versions",
		"get_related_laws",
		"get_recent_changes",
		"get_wiki_topic",
		"verify_citation",
		"check_obligations",
		"subscribe_changes",
		"check_business_risk",
		"check_invoice_vendor_risk",
		"search_hs_codes",
		"get_hs_tariff",
		"search_procedures",
		"get_procedure",
		"assess_regulatory_impact",
		"search_precedents",
		"get_precedent",
		"search_templates",
		"get_template",
	}

	safeSmokeMCPTools = []mcpToolSpec{
		{
			Name: "search_laws",
			Args: map[string]any{"query": "hóa đơn điện tử", "limit": 1},
		},
		{
			Name: "verify_citation",
			Args: map[string]any{
				"claim_text":       "Hóa đơn điện tử phải được lập khi bán hàng hóa, cung cấp dịch vụ.",
				"cited_doc_number": "123/2020/ND-CP",
				"cited_article":    "10",
				"as_of_date":       "2026-01-01",
			},
		},
		{
			Name: "check_effectiveness",
			Args: map[string]any{
				"doc_uri_or_node_uri": "vn/nd/2020/123-nd-cp",
				"as_of_date":          "2026-01-01",
			},
		},
		{
			Name: "assess_regulatory_impact",
			Args: map[string]any{
				"node_uri":       "vn/nd/2020/123-nd-cp/art-10",
				"date_a":         "2024-01-01",
				"date_b":         "2025-07-01",
				"entity_profile": map[string]any{"entity_type": "sme"},
				"domains":        []string{"tax", "e-invoices"},
			},
		},
		{
			Name: "search_precedents",
			Args: map[string]any{
				"domain": "dan-su",
				"status": "active",
				"limit":  5,
			},
		},
		{
			Name: "search_templates",
			Args: map[string]any{
				"q":      "hợp đồng",
				"status": "valid",
				"limit":  5,
			},
		},
	}

	validCatalogDocTypes = func() map[doslaw.CatalogDocTypeInput]struct{} {
		m := make(map[doslaw.CatalogDocTypeInput]struct{}, len(doslaw.CatalogDocTypeInputValues))
		for _, v := range doslaw.CatalogDocTypeInputValues {
			m[v] = struct{}{}
		}
		return m
	}()

	validEffectivenessStatuses = map[doslaw.EffectivenessStatus]struct{}{
		doslaw.EffectivenessStatusEffective:       {},
		doslaw.EffectivenessStatusAmended:         {},
		doslaw.EffectivenessStatusExpired:         {},
		doslaw.EffectivenessStatusNotYetEffective: {},
	}

	validJurisdictionScopes = map[doslaw.JurisdictionScope]struct{}{
		doslaw.JurisdictionScopeCentral:    {},
		doslaw.JurisdictionScopeProvincial: {},
		doslaw.JurisdictionScopeAll:        {},
	}

	validCatalogSorts = map[doslaw.BrowseCatalogSort]struct{}{
		doslaw.BrowseCatalogSortIssuedDesc:    {},
		doslaw.BrowseCatalogSortEffectiveDesc: {},
		doslaw.BrowseCatalogSortDocNumberAsc:  {},
	}

	validTemplateSourceFilters = map[doslaw.TemplateSourceFilter]struct{}{
		doslaw.TemplateSourceFilterAll:             {},
		doslaw.TemplateSourceFilterCuratedContract: {},
		doslaw.TemplateSourceFilterProcedure:       {},
		doslaw.TemplateSourceFilterAppendix:        {},
	}

	validTemplateStatusFilters = map[doslaw.TemplateStatusFilter]struct{}{
		doslaw.TemplateStatusFilterAll:     {},
		doslaw.TemplateStatusFilterValid:   {},
		doslaw.TemplateStatusFilterAmended: {},
		doslaw.TemplateStatusFilterExpired: {},
	}
)

type mcpToolSpec struct {
	Name string
	Args map[string]any
}

type envLookupFunc func(string) string

type cliIO struct {
	env    envLookupFunc
	stdout io.Writer
	stderr io.Writer
}

type redactor struct {
	literals []string
}

func newRedactor(secrets ...string) *redactor {
	seen := make(map[string]struct{}, len(secrets)*2)
	var list []string
	for _, s := range secrets {
		for _, candidate := range []string{s, strings.TrimSpace(s)} {
			if len(candidate) >= 4 {
				if _, ok := seen[candidate]; !ok {
					seen[candidate] = struct{}{}
					list = append(list, candidate)
				}
			}
		}
	}
	sort.Slice(list, func(i, j int) bool {
		return len(list[i]) > len(list[j])
	})
	return &redactor{literals: list}
}

func (r *redactor) Redact(text string) string {
	out := bearerPattern.ReplaceAllString(text, "Bearer [REDACTED]")
	out = dosSKPattern.ReplaceAllString(out, "dos_sk_[REDACTED]")
	for _, secret := range r.literals {
		out = strings.ReplaceAll(out, secret, "[REDACTED]")
	}
	return out
}

type redactingIO struct {
	stdout io.Writer
	stderr io.Writer
	redact *redactor
}

func (rio *redactingIO) Out(line string) {
	_, _ = fmt.Fprintln(rio.stdout, rio.redact.Redact(line))
}

func (rio *redactingIO) Err(line string) {
	_, _ = fmt.Fprintln(rio.stderr, rio.redact.Redact(line))
}

func (rio *redactingIO) OutJSON(v any) error {
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	rio.Out(string(data))
	return nil
}

type parsedArgs struct {
	positional []string
	flags      map[string]string
	flagValues map[string][]string
	boolFlags  map[string]bool
}

func parseCLIArgs(args []string, allowedValueFlags, allowedBoolFlags map[string]struct{}) (*parsedArgs, error) {
	out := &parsedArgs{
		flags:      make(map[string]string),
		flagValues: make(map[string][]string),
		boolFlags:  make(map[string]bool),
	}

	endOfFlags := false
	for i := 0; i < len(args); i++ {
		tok := args[i]
		if endOfFlags {
			out.positional = append(out.positional, tok)
			continue
		}
		if tok == "--" {
			endOfFlags = true
			continue
		}
		if tok == "-h" || tok == "--help" {
			out.boolFlags["help"] = true
			continue
		}
		if strings.HasPrefix(tok, "--") {
			raw := tok[2:]
			if raw == "" {
				return nil, errors.New("invalid empty flag '--'")
			}
			key := raw
			hasEq := false
			eqVal := ""
			if idx := strings.IndexByte(raw, '='); idx >= 0 {
				key = raw[:idx]
				eqVal = raw[idx+1:]
				hasEq = true
			}

			if _, isBool := allowedBoolFlags[key]; isBool {
				if hasEq {
					switch strings.ToLower(eqVal) {
					case "true":
						out.boolFlags[key] = true
					case "false":
						out.boolFlags[key] = false
					default:
						return nil, fmt.Errorf("--%s does not accept value %q", key, eqVal)
					}
				} else {
					out.boolFlags[key] = true
				}
				continue
			}

			if _, isVal := allowedValueFlags[key]; isVal {
				var val string
				if hasEq {
					val = eqVal
				} else {
					if i+1 >= len(args) {
						return nil, fmt.Errorf("--%s requires a value", key)
					}
					next := args[i+1]
					if strings.HasPrefix(next, "--") {
						return nil, fmt.Errorf("--%s requires a value", key)
					}
					val = next
					i++
				}
				out.flags[key] = val
				out.flagValues[key] = append(out.flagValues[key], val)
				continue
			}

			return nil, fmt.Errorf("unknown option --%s", key)
		}

		if strings.HasPrefix(tok, "-") && len(tok) > 1 {
			return nil, fmt.Errorf("unknown option %s", tok)
		}
		out.positional = append(out.positional, tok)
	}

	return out, nil
}

func makeRedactingIO(ioCtx cliIO, p *parsedArgs) *redactingIO {
	var secrets []string
	if p != nil {
		secrets = append(secrets, p.flagValues["api-key"]...)
		if envName := strings.TrimSpace(p.flags["api-key-env"]); envName != "" && ioCtx.env != nil {
			secrets = append(secrets, ioCtx.env(envName))
		}
	}
	if ioCtx.env != nil {
		secrets = append(secrets, ioCtx.env(defaultAPIKeyEnv))
	}
	return &redactingIO{
		stdout: ioCtx.stdout,
		stderr: ioCtx.stderr,
		redact: newRedactor(secrets...),
	}
}

func validateEndpointURL(rawURL, flagName string) (string, error) {
	for i := 0; i < len(rawURL); i++ {
		if rawURL[i] < 0x20 || rawURL[i] == 0x7f {
			return "", fmt.Errorf("%s must not contain control characters", flagName)
		}
	}
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return "", fmt.Errorf("%s must not be empty", flagName)
	}
	if strings.ContainsAny(trimmed, " \t\r\n") {
		return "", fmt.Errorf("%s must not contain whitespace", flagName)
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid %s: %w", flagName, err)
	}
	if u.User != nil {
		return "", fmt.Errorf("%s must not include embedded credentials", flagName)
	}
	if schemeIdx := strings.Index(trimmed, "://"); schemeIdx >= 0 {
		rest := trimmed[schemeIdx+3:]
		if sepIdx := strings.IndexAny(rest, "/?#"); sepIdx >= 0 {
			rest = rest[:sepIdx]
		}
		if strings.Contains(rest, "@") {
			return "", fmt.Errorf("%s must not include embedded credentials", flagName)
		}
	}
	if u.RawQuery != "" || u.Fragment != "" {
		return "", fmt.Errorf("%s must not include query parameters or fragments", flagName)
	}
	host := u.Hostname()
	if host == "" {
		return "", fmt.Errorf("%s must include a host", flagName)
	}
	if portStr := u.Port(); portStr != "" {
		port, convErr := strconv.Atoi(portStr)
		if convErr != nil || port < 1 || port > 65535 {
			return "", fmt.Errorf("invalid port in %s", flagName)
		}
	}
	scheme := strings.ToLower(u.Scheme)
	switch scheme {
	case "https":
		return strings.TrimRight(trimmed, "/"), nil
	case "http":
		if isLoopbackHost(host) {
			return strings.TrimRight(trimmed, "/"), nil
		}
		return "", fmt.Errorf("%s must use https:// for non-loopback hosts (got %s)", flagName, u.Host)
	default:
		return "", fmt.Errorf("%s must use https:// or loopback http:// (got scheme %q)", flagName, u.Scheme)
	}
}

func isLoopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func resolveAPIKey(p *parsedArgs, env envLookupFunc) (key string, source string, envVar string, err error) {
	envVar = defaultAPIKeyEnv
	if rawEnv, ok := p.flags["api-key-env"]; ok {
		trimmedEnv := strings.TrimSpace(rawEnv)
		if trimmedEnv == "" {
			return "", "", "", errors.New("--api-key-env requires a non-empty environment variable name")
		}
		envVar = trimmedEnv
	}
	if rawKey, ok := p.flags["api-key"]; ok {
		trimmedKey := strings.TrimSpace(rawKey)
		if trimmedKey == "" {
			return "", "", envVar, errors.New("--api-key requires a non-empty API key")
		}
		return trimmedKey, "flag:--api-key", envVar, nil
	}
	if env != nil {
		if envKey := strings.TrimSpace(env(envVar)); envKey != "" {
			return envKey, "env:" + envVar, envVar, nil
		}
	}
	return "", "none", envVar, nil
}

func parseTimeout(p *parsedArgs) (time.Duration, error) {
	raw, ok := p.flags["timeout-ms"]
	if !ok {
		return time.Duration(defaultTimeoutMillis) * time.Millisecond, nil
	}
	ms, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || ms < 100 || ms > maxTimeoutMillis {
		return 0, fmt.Errorf("--timeout-ms must be an integer between 100 and %d", maxTimeoutMillis)
	}
	return time.Duration(ms) * time.Millisecond, nil
}

func parseISODate(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if !isoDatePattern.MatchString(trimmed) {
		return "", fmt.Errorf("expected YYYY-MM-DD date, got %q", raw)
	}
	t, err := time.Parse("2006-01-02", trimmed)
	if err != nil || t.Format("2006-01-02") != trimmed {
		return "", fmt.Errorf("invalid calendar date %q", raw)
	}
	return trimmed, nil
}

func parseIntInRange(raw string, minVal, maxVal int) (int, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0, errors.New("empty integer value")
	}
	n, err := strconv.Atoi(trimmed)
	if err != nil || n < minVal || n > maxVal {
		return 0, fmt.Errorf("must be an integer between %d and %d", minVal, maxVal)
	}
	return n, nil
}

func formatAPIError(command string, err error) string {
	var apiErr *doslaw.APIError
	if errors.As(err, &apiErr) {
		meta := []string{fmt.Sprintf("HTTP %d", apiErr.StatusCode)}
		if apiErr.Code != "" {
			meta = append(meta, string(apiErr.Code))
		}
		if apiErr.Type != "" {
			meta = append(meta, apiErr.Type)
		}
		var suffix []string
		if apiErr.RequestID != "" {
			suffix = append(suffix, "request_id="+apiErr.RequestID)
		}
		if apiErr.RetryAfter > 0 {
			suffix = append(suffix, fmt.Sprintf("retry_after=%ds", int(apiErr.RetryAfter.Seconds())))
		}
		suffixText := ""
		if len(suffix) > 0 {
			suffixText = " [" + strings.Join(suffix, ", ") + "]"
		}
		return fmt.Sprintf("Error: %s failed (%s): %s%s", command, strings.Join(meta, ", "), apiErr.Message, suffixText)
	}
	return fmt.Sprintf("Error: %s failed: %v", command, err)
}

func topLevelHelp() string {
	return fmt.Sprintf(`%s %s — Zero-dependency Go CLI for DOS Legal Core API (api.dos.ai/v1/law & MCP 2025-03-26)

Usage:
  %s <subcommand> [options]
  %s --version
  %s --help

Subcommands:
  doctor      Verify SDK/Go runtime, URL safety, API key (redacted), REST /health, and MCP tools/list
  mcp-test    Run MCP 2025-03-26 initialize, tools/list (20 tools), and safe read-only tools/call (--mock supported)
  templates   Search, inspect, export .docx, and offline-validate Vietnamese legal templates (--validate-id, --check-url)
  catalog     Browse and filter the legal document catalog (/v1/law/catalog) with query validation and degraded warnings
  hs          Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)
  procedures  Search/inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts & offline code validation (/v1/law/procedures)

Security:
  API keys (dos_sk_...) and Bearer tokens are never printed. Prefer DOS_API_KEY / --api-key-env over --api-key.
  Non-loopback endpoints must use https:// (http:// is allowed only for 127.0.0.1, localhost, or [::1]).`,
		cliName, doslaw.SDKVersion, cliName, cliName, cliName)
}

func doctorHelp() string {
	return fmt.Sprintf(`%s doctor — Verify Go SDK runtime, URL safety, API key status, REST /health, and MCP 2025-03-26 connectivity

Usage:
  %s doctor [--base-url URL] [--mcp-url URL] [--api-key KEY] [--api-key-env VAR] [--mock | --offline] [--timeout-ms N] [--json]`,
		cliName, cliName)
}

func mcpTestHelp() string {
	return fmt.Sprintf(`%s mcp-test — End-to-end Streamable HTTP MCP 2025-03-26 verifier

Usage:
  %s mcp-test [--mock] [--all] [--tool NAME [--args JSON]] [--endpoint URL] [--api-key KEY] [--api-key-env VAR] [--timeout-ms N] [--json]

Options:
  --mock            Run against an ephemeral offline loopback MCP 2025-03-26 server (no network/API key required)
  --all             Execute all 6 safe read-only tools (search_laws, verify_citation, check_effectiveness, assess_regulatory_impact, search_precedents, search_templates; never subscribe_changes)
  --tool NAME       Execute a single named MCP tool (default: search_laws)
  --args JSON       JSON object arguments for --tool
  --endpoint URL    MCP endpoint URL (default: %s)
  --api-key KEY     Explicit API key (redacted; prefer DOS_API_KEY / --api-key-env)
  --api-key-env VAR Environment variable holding API key (default: %s)
  --timeout-ms N    Per-request timeout in milliseconds (default: %d)
  --json            Emit deterministic structured JSON report`,
		cliName, cliName, doslaw.DefaultMCPURL, defaultAPIKeyEnv, defaultTimeoutMillis)
}

func templatesHelp() string {
	return fmt.Sprintf(`%s templates — Search, inspect, export .docx, and offline-validate Vietnamese Legal Templates

Usage:
  %s templates [query] [--query TEXT] [--source-type all|curated_contract|procedure|appendix] [--status all|valid|amended|expired] [--domain TEXT] [--as-of YYYY-MM-DD] [--page N] [--limit N] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
  %s templates --id <proc:...|app:...|curated:...> [--as-of YYYY-MM-DD] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
  %s templates --docx <curated:slug> [--out PATH] [--force] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
  %s templates --validate-id <id> [--json]
  %s templates --check-url <url> [--json]

Offline Validators (zero network, no API key required):
  --validate-id <id>  Validate proc:/app:/curated: template ID (exit 0 valid, 1 invalid)
  --check-url <url>   Verify HTTPS official gov URL (*.gov.vn, vbpl.vn, quochoi.vn; exit 0 safe, 1 rejected)`,
		cliName, cliName, cliName, cliName, cliName, cliName)
}

func catalogHelp() string {
	return fmt.Sprintf(`%s catalog — Browse and filter the DOS Legal Document Catalog (/v1/law/catalog)

Usage:
  %s catalog [query] [--q TEXT] [--query TEXT] [--domain KEY] [--doc-type TYPE] [--scope central|provincial|all] [--province SLUG] [--as-of YYYY-MM-DD] [--status effective|amended|expired|not_yet_effective] [--issuer TEXT] [--year YYYY] [--sort issued_desc|effective_desc|doc_number_asc] [--page N] [--limit N] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]`,
		cliName, cliName)
}

// ============================================================================
// Self-contained Loopback Mock REST + MCP 2025-03-26 Server (--mock)
// ============================================================================

type mockServerHandle struct {
	baseURL  string
	mcpURL   string
	server   *http.Server
	listener net.Listener
}

func (h *mockServerHandle) Close() {
	if h == nil || h.server == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = h.server.Shutdown(ctx)
}

func startLoopbackMockServer() (*mockServerHandle, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("start loopback mock server: %w", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/v1/law/health", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status":  "ok",
			"service": "dos-law-mock",
			"version": doslaw.SDKVersion,
		})
	})

	mux.HandleFunc("/mcp/law", handleMockMCP)

	srv := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		_ = srv.Serve(ln)
	}()

	addr := ln.Addr().String()
	return &mockServerHandle{
		baseURL:  "http://" + addr + "/v1/law",
		mcpURL:   "http://" + addr + "/mcp/law",
		server:   srv,
		listener: ln,
	}, nil
}

func handleMockMCP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnauthorized)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      nil,
			"error": map[string]any{
				"code":    -32001,
				"message": "Missing Bearer API key",
			},
		})
		return
	}

	var req struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      json.RawMessage `json:"id"`
		Method  string          `json:"method"`
		Params  json.RawMessage `json:"params"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      nil,
			"error": map[string]any{
				"code":    -32700,
				"message": "Parse error",
			},
		})
		return
	}

	w.Header().Set("Mcp-Session-Id", "mock-session-go-cli")
	w.Header().Set("Content-Type", "application/json")

	switch req.Method {
	case "notifications/initialized":
		w.WriteHeader(http.StatusAccepted)
		return

	case "initialize":
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      req.ID,
			"result": map[string]any{
				"protocolVersion": doslaw.MCPProtocolVersion,
				"capabilities": map[string]any{
					"tools": map[string]any{"listChanged": false},
				},
				"serverInfo": map[string]any{
					"name":    "dos-law-mock-mcp",
					"version": doslaw.SDKVersion,
				},
			},
		})
		return

	case "ping":
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      req.ID,
			"result":  map[string]any{},
		})
		return

	case "tools/list":
		tools := make([]map[string]any, 0, len(canonicalMCPTools))
		for _, name := range canonicalMCPTools {
			tools = append(tools, map[string]any{
				"name":        name,
				"description": "Mock canonical DOS Law MCP tool: " + name,
				"inputSchema": map[string]any{"type": "object"},
			})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      req.ID,
			"result": map[string]any{
				"tools": tools,
			},
		})
		return

	case "tools/call":
		var callParams struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &callParams); err != nil {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      req.ID,
				"error": map[string]any{
					"code":    -32602,
					"message": "Invalid tools/call params",
				},
			})
			return
		}
		fixture := buildMockToolFixture(callParams.Name, callParams.Arguments)
		if fixture == nil {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"jsonrpc": "2.0",
				"id":      req.ID,
				"error": map[string]any{
					"code":    -32601,
					"message": "Unknown MCP tool: " + callParams.Name,
				},
			})
			return
		}
		textBytes, _ := json.Marshal(fixture)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      req.ID,
			"result": map[string]any{
				"content": []map[string]any{
					{"type": "text", "text": string(textBytes)},
				},
				"structuredContent": fixture,
				"isError":           false,
			},
		})
		return

	default:
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0",
			"id":      req.ID,
			"error": map[string]any{
				"code":    -32601,
				"message": "Method not found: " + req.Method,
			},
		})
	}
}

func buildMockToolFixture(toolName string, args map[string]any) map[string]any {
	found := false
	for _, n := range canonicalMCPTools {
		if n == toolName {
			found = true
			break
		}
	}
	if !found {
		return nil
	}

	switch toolName {
	case "search_laws":
		q, _ := args["query"].(string)
		return map[string]any{
			"query_as_of_date": "2026-01-01",
			"answer_mode":      "grounded",
			"confidence":       "high",
			"evidence": []map[string]any{
				{
					"node_uri":              "vn/nd/2020/123-nd-cp/art-10",
					"doc_number":            "123/2020/ND-CP",
					"quality_tier":          "gold",
					"effectiveness_at_date": "effective",
					"excerpt":               "Nội dung của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.",
				},
			},
			"echo_query": q,
		}
	case "verify_citation":
		return map[string]any{
			"verdict":          "supported",
			"confidence":       "high",
			"cited_doc_number": "123/2020/ND-CP",
			"matched_node_uri": "vn/nd/2020/123-nd-cp/art-10",
			"as_of_date":       "2026-01-01",
		}
	case "check_effectiveness":
		return map[string]any{
			"uri":                  "vn/nd/2020/123-nd-cp",
			"as_of_date":           "2026-01-01",
			"effectiveness_status": "effective",
		}
	case "assess_regulatory_impact":
		return map[string]any{
			"target_uri":            "vn/nd/2020/123-nd-cp/art-10",
			"date_a":                "2024-01-01",
			"date_b":                "2025-07-01",
			"impact_level":          "medium",
			"human_review_required": true,
		}
	case "search_precedents":
		return map[string]any{
			"items": []map[string]any{
				{
					"slug":             "an-le-so-01-2016-al",
					"precedent_number": "Án lệ số 01/2016/AL",
					"status":           "active",
					"domain_slug":      "dan-su",
				},
			},
			"total": 1,
		}
	case "search_templates":
		return map[string]any{
			"items": []map[string]any{
				{
					"id":                  "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
					"title":               "Hợp đồng lao động không xác định thời hạn",
					"source_type":         "curated_contract",
					"effectiveness_status": "valid",
				},
			},
			"pagination": map[string]any{"page": 1, "limit": 5, "total_items": 1, "total_pages": 1},
		}
	default:
		return map[string]any{
			"ok":   true,
			"tool": toolName,
			"mock": true,
		}
	}
}

// ============================================================================
// Subcommand 1: doctor
// ============================================================================

type doctorCheckResult struct {
	Name       string `json:"name"`
	Status     string `json:"status"` // "pass", "warn", "fail", "skipped"
	OK         bool   `json:"ok"`
	Detail     string `json:"detail"`
	DurationMS int64  `json:"duration_ms"`
}

type doctorReport struct {
	OK         bool                `json:"ok"`
	Mode       string              `json:"mode"`
	SDKVersion string              `json:"sdk_version"`
	GoVersion  string              `json:"go_version"`
	BaseURL    string              `json:"base_url"`
	MCPURL     string              `json:"mcp_url"`
	Checks     []doctorCheckResult `json:"checks"`
}

func runDoctor(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"base-url":     {},
		"mcp-url":      {},
		"mcp-endpoint": {},
		"api-key":      {},
		"api-key-env":  {},
		"timeout-ms":   {},
	}
	allowedBools := map[string]struct{}{
		"mock":    {},
		"offline": {},
		"json":    {},
	}

	p, err := parseCLIArgs(args, allowedVals, allowedBools)
	rio := makeRedactingIO(ioCtx, p)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}
	if p.boolFlags["help"] {
		rio.Out(doctorHelp())
		return 0
	}
	if len(p.positional) > 0 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for doctor.", p.positional[0]))
		return 2
	}
	if p.boolFlags["mock"] && p.boolFlags["offline"] {
		rio.Err("Error: --mock and --offline are mutually exclusive.")
		return 2
	}
	if _, hasMCPURL := p.flags["mcp-url"]; hasMCPURL {
		if _, hasMCPEndpoint := p.flags["mcp-endpoint"]; hasMCPEndpoint {
			rio.Err("Error: specify only one of --mcp-url or --mcp-endpoint.")
			return 2
		}
	}

	timeout, err := parseTimeout(p)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}

	rawBaseURL := doslaw.DefaultBaseURL
	if v, ok := p.flags["base-url"]; ok {
		rawBaseURL = v
	}
	rawMCPURL := doslaw.DefaultMCPURL
	if v, ok := p.flags["mcp-url"]; ok {
		rawMCPURL = v
	} else if v, ok := p.flags["mcp-endpoint"]; ok {
		rawMCPURL = v
	}

	apiKey, keySource, keyEnvVar, keyErr := resolveAPIKey(p, ioCtx.env)
	if keyErr != nil {
		rio.Err("Error: " + keyErr.Error())
		return 2
	}

	mode := "live"
	var mockSrv *mockServerHandle
	if p.boolFlags["offline"] {
		mode = "offline"
	} else if p.boolFlags["mock"] {
		mode = "mock"
		mockSrv, err = startLoopbackMockServer()
		if err != nil {
			rio.Err("Error: " + err.Error())
			return 1
		}
		defer mockSrv.Close()
		rawBaseURL = mockSrv.baseURL
		rawMCPURL = mockSrv.mcpURL
	}

	report := doctorReport{
		OK:         true,
		Mode:       mode,
		SDKVersion: doslaw.SDKVersion,
		GoVersion:  runtime.Version(),
		BaseURL:    strings.TrimSpace(rawBaseURL),
		MCPURL:     strings.TrimSpace(rawMCPURL),
	}

	// 1. Runtime & SDK version check
	report.Checks = append(report.Checks, doctorCheckResult{
		Name:   "runtime",
		Status: "pass",
		OK:     true,
		Detail: fmt.Sprintf("dos-law-go/%s (%s %s/%s)", doslaw.SDKVersion, runtime.Version(), runtime.GOOS, runtime.GOARCH),
	})

	// 2. URL safety check
	baseURL, baseErr := validateEndpointURL(rawBaseURL, "--base-url")
	mcpURL, mcpErr := validateEndpointURL(rawMCPURL, "--mcp-url")
	if baseErr != nil || mcpErr != nil {
		var errs []string
		if baseErr != nil {
			errs = append(errs, baseErr.Error())
		}
		if mcpErr != nil {
			errs = append(errs, mcpErr.Error())
		}
		report.OK = false
		report.Checks = append(report.Checks, doctorCheckResult{
			Name:   "url_safety",
			Status: "fail",
			OK:     false,
			Detail: strings.Join(errs, "; "),
		})
	} else {
		report.BaseURL = baseURL
		report.MCPURL = mcpURL
		report.Checks = append(report.Checks, doctorCheckResult{
			Name:   "url_safety",
			Status: "pass",
			OK:     true,
			Detail: fmt.Sprintf("base_url=%s mcp_url=%s", baseURL, mcpURL),
		})
	}

	// 3. API key presence & prefix check (strictly redacted)
	effectiveKey := apiKey
	if apiKey == "" {
		if mode == "mock" {
			effectiveKey = "dos_sk_mock_loopback_doctor"
			report.Checks = append(report.Checks, doctorCheckResult{
				Name:   "api_key",
				Status: "pass",
				OK:     true,
				Detail: "using ephemeral mock key for loopback checks",
			})
		} else {
			report.Checks = append(report.Checks, doctorCheckResult{
				Name:   "api_key",
				Status: "warn",
				OK:     true,
				Detail: fmt.Sprintf("not set (env %s empty; pass --api-key or set %s)", keyEnvVar, keyEnvVar),
			})
		}
	} else {
		hasPrefix := strings.HasPrefix(apiKey, "dos_sk_")
		if hasPrefix {
			report.Checks = append(report.Checks, doctorCheckResult{
				Name:   "api_key",
				Status: "pass",
				OK:     true,
				Detail: fmt.Sprintf("present (%s, prefix=dos_sk_***, valid prefix)", keySource),
			})
		} else {
			report.Checks = append(report.Checks, doctorCheckResult{
				Name:   "api_key",
				Status: "warn",
				OK:     true,
				Detail: fmt.Sprintf("present (%s, redacted; expected dos_sk_ prefix)", keySource),
			})
		}
	}

	// 4. REST /health check
	if mode == "offline" {
		report.Checks = append(report.Checks, doctorCheckResult{
			Name:   "rest_health",
			Status: "skipped",
			OK:     true,
			Detail: "skipped in --offline mode",
		})
	} else if baseErr != nil {
		report.Checks = append(report.Checks, doctorCheckResult{
			Name:   "rest_health",
			Status: "skipped",
			OK:     false,
			Detail: "skipped due to invalid --base-url",
		})
	} else {
		start := time.Now()
		reqCtx, cancel := context.WithTimeout(ctx, timeout)
		req, reqErr := http.NewRequestWithContext(reqCtx, http.MethodGet, baseURL+"/health", nil)
		if reqErr != nil {
			cancel()
			report.OK = false
			report.Checks = append(report.Checks, doctorCheckResult{
				Name:       "rest_health",
				Status:     "fail",
				OK:         false,
				Detail:     reqErr.Error(),
				DurationMS: time.Since(start).Milliseconds(),
			})
		} else {
			req.Header.Set("Accept", "application/json")
			req.Header.Set("User-Agent", "dos-law-go/"+doslaw.SDKVersion)
			if effectiveKey != "" {
				req.Header.Set("Authorization", "Bearer "+effectiveKey)
			}
			hc := &http.Client{Timeout: timeout}
			resp, doErr := hc.Do(req)
			cancel()
			if doErr != nil {
				report.OK = false
				report.Checks = append(report.Checks, doctorCheckResult{
					Name:       "rest_health",
					Status:     "fail",
					OK:         false,
					Detail:     doErr.Error(),
					DurationMS: time.Since(start).Milliseconds(),
				})
			} else {
				_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
				_ = resp.Body.Close()
				if resp.StatusCode >= 200 && resp.StatusCode < 300 {
					report.Checks = append(report.Checks, doctorCheckResult{
						Name:       "rest_health",
						Status:     "pass",
						OK:         true,
						Detail:     fmt.Sprintf("GET %s/health -> HTTP %d", baseURL, resp.StatusCode),
						DurationMS: time.Since(start).Milliseconds(),
					})
				} else {
					report.OK = false
					report.Checks = append(report.Checks, doctorCheckResult{
						Name:       "rest_health",
						Status:     "fail",
						OK:         false,
						Detail:     fmt.Sprintf("GET %s/health -> HTTP %d", baseURL, resp.StatusCode),
						DurationMS: time.Since(start).Milliseconds(),
					})
				}
			}
		}
	}

	// 5. MCP initialize + tools/list (20 tools) check
	if mode == "offline" {
		report.Checks = append(report.Checks, doctorCheckResult{
			Name:   "mcp_health",
			Status: "skipped",
			OK:     true,
			Detail: "skipped in --offline mode",
		})
	} else if mcpErr != nil {
		report.Checks = append(report.Checks, doctorCheckResult{
			Name:   "mcp_health",
			Status: "skipped",
			OK:     false,
			Detail: "skipped due to invalid --mcp-url",
		})
	} else if effectiveKey == "" {
		report.Checks = append(report.Checks, doctorCheckResult{
			Name:   "mcp_health",
			Status: "skipped",
			OK:     true,
			Detail: fmt.Sprintf("skipped (%s not set)", keyEnvVar),
		})
	} else {
		start := time.Now()
		mcpClient, mcErr := doslaw.NewMCPClient(
			effectiveKey,
			doslaw.WithMCPEndpoint(mcpURL),
			doslaw.WithMCPTimeout(timeout),
			doslaw.WithMCPMaxRetries(0),
		)
		if mcErr != nil {
			report.OK = false
			report.Checks = append(report.Checks, doctorCheckResult{
				Name:       "mcp_health",
				Status:     "fail",
				OK:         false,
				Detail:     mcErr.Error(),
				DurationMS: time.Since(start).Milliseconds(),
			})
		} else {
			initRes, initErr := mcpClient.Initialize(ctx)
			if initErr != nil {
				report.OK = false
				report.Checks = append(report.Checks, doctorCheckResult{
					Name:       "mcp_health",
					Status:     "fail",
					OK:         false,
					Detail:     "initialize failed: " + initErr.Error(),
					DurationMS: time.Since(start).Milliseconds(),
				})
			} else {
				listed, listErr := mcpClient.ListTools(ctx)
				if listErr != nil {
					report.OK = false
					report.Checks = append(report.Checks, doctorCheckResult{
						Name:       "mcp_health",
						Status:     "fail",
						OK:         false,
						Detail:     "tools/list failed: " + listErr.Error(),
						DurationMS: time.Since(start).Milliseconds(),
					})
				} else {
					missing := findMissingCanonicalTools(listed.Tools)
					if len(missing) > 0 {
						report.OK = false
						report.Checks = append(report.Checks, doctorCheckResult{
							Name:       "mcp_health",
							Status:     "fail",
							OK:         false,
							Detail:     fmt.Sprintf("protocol=%s tools=%d/%d missing=%s", initRes.ProtocolVersion, len(listed.Tools), len(canonicalMCPTools), strings.Join(missing, ",")),
							DurationMS: time.Since(start).Milliseconds(),
						})
					} else {
						report.Checks = append(report.Checks, doctorCheckResult{
							Name:       "mcp_health",
							Status:     "pass",
							OK:         true,
							Detail:     fmt.Sprintf("protocol=%s tools=%d/%d verified", initRes.ProtocolVersion, len(listed.Tools), len(canonicalMCPTools)),
							DurationMS: time.Since(start).Milliseconds(),
						})
					}
				}
			}
		}
	}

	if p.boolFlags["json"] {
		if err := rio.OutJSON(report); err != nil {
			rio.Err("Error: encode doctor JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(fmt.Sprintf("DOS Law Doctor (%s) — dos-law-go/%s (%s)", report.Mode, report.SDKVersion, report.GoVersion))
		for _, c := range report.Checks {
			tag := strings.ToUpper(c.Status)
			if c.DurationMS > 0 {
				rio.Out(fmt.Sprintf("  [%s] %s: %s (%dms)", tag, c.Name, c.Detail, c.DurationMS))
			} else {
				rio.Out(fmt.Sprintf("  [%s] %s: %s", tag, c.Name, c.Detail))
			}
		}
		if report.OK {
			rio.Out("Result: OK")
		} else {
			rio.Out("Result: FAILED")
		}
	}

	if !report.OK {
		return 1
	}
	return 0
}

func findMissingCanonicalTools(tools []doslaw.MCPToolDefinition) []string {
	present := make(map[string]struct{}, len(tools))
	for _, t := range tools {
		present[t.Name] = struct{}{}
	}
	var missing []string
	for _, name := range canonicalMCPTools {
		if _, ok := present[name]; !ok {
			missing = append(missing, name)
		}
	}
	return missing
}

// ============================================================================
// Subcommand 2: mcp-test
// ============================================================================

type mcpTestStepResult struct {
	Name       string `json:"name"`
	OK         bool   `json:"ok"`
	DurationMS int64  `json:"duration_ms"`
	Detail     string `json:"detail"`
	Error      string `json:"error,omitempty"`
}

type mcpTestReport struct {
	OK                bool                `json:"ok"`
	Mode              string              `json:"mode"`
	Endpoint          string              `json:"endpoint"`
	ProtocolVersion   string              `json:"protocol_version,omitempty"`
	ToolCount         int                 `json:"tool_count"`
	ExpectedToolCount int                 `json:"expected_tool_count"`
	MissingTools      []string            `json:"missing_tools"`
	Steps             []mcpTestStepResult `json:"steps"`
	TotalDurationMS   int64               `json:"total_duration_ms"`
}

func runMCPTest(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"endpoint":    {},
		"api-key":     {},
		"api-key-env": {},
		"tool":        {},
		"args":        {},
		"timeout-ms":  {},
	}
	allowedBools := map[string]struct{}{
		"mock": {},
		"all":  {},
		"json": {},
	}

	p, err := parseCLIArgs(args, allowedVals, allowedBools)
	rio := makeRedactingIO(ioCtx, p)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}
	if p.boolFlags["help"] {
		rio.Out(mcpTestHelp())
		return 0
	}
	if len(p.positional) > 0 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for mcp-test.", p.positional[0]))
		return 2
	}

	runAll := p.boolFlags["all"]
	rawTool, hasTool := p.flags["tool"]
	if runAll && hasTool {
		rio.Err("Error: --all and --tool are mutually exclusive.")
		return 2
	}

	var customArgs map[string]any
	if rawArgs, ok := p.flags["args"]; ok {
		if !hasTool {
			rio.Err("Error: --args can only be used with --tool.")
			return 2
		}
		if err := json.Unmarshal([]byte(rawArgs), &customArgs); err != nil || customArgs == nil {
			rio.Err("Error: --args must be a valid JSON object.")
			return 2
		}
	}

	timeout, err := parseTimeout(p)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}

	isMock := p.boolFlags["mock"]
	mode := "live"
	endpoint := doslaw.DefaultMCPURL
	if v, ok := p.flags["endpoint"]; ok {
		endpoint = v
	}

	var apiKey string
	if isMock {
		mode = "mock"
		mockSrv, srvErr := startLoopbackMockServer()
		if srvErr != nil {
			rio.Err("Error: " + srvErr.Error())
			return 1
		}
		defer mockSrv.Close()
		endpoint = mockSrv.mcpURL
		apiKey = "dos_sk_mock_loopback_mcp_test"
	} else {
		validEndpoint, epErr := validateEndpointURL(endpoint, "--endpoint")
		if epErr != nil {
			rio.Err("Error: " + epErr.Error())
			return 2
		}
		endpoint = validEndpoint

		key, _, envVar, keyErr := resolveAPIKey(p, ioCtx.env)
		if keyErr != nil {
			rio.Err("Error: " + keyErr.Error())
			return 2
		}
		if key == "" {
			rio.Err(fmt.Sprintf("Error: API key is required for live mcp-test. Set %s, pass --api-key, or use --mock.", envVar))
			return 2
		}
		apiKey = key
	}

	var toolCalls []mcpToolSpec
	if runAll {
		toolCalls = safeSmokeMCPTools
	} else if hasTool {
		cleanTool := strings.TrimSpace(rawTool)
		if cleanTool == "" {
			rio.Err("Error: --tool requires a non-empty tool name.")
			return 2
		}
		argsMap := customArgs
		if argsMap == nil {
			argsMap = map[string]any{}
		}
		toolCalls = []mcpToolSpec{{Name: cleanTool, Args: argsMap}}
	} else {
		toolCalls = []mcpToolSpec{safeSmokeMCPTools[0]}
	}

	totalStart := time.Now()
	report := mcpTestReport{
		OK:                true,
		Mode:              mode,
		Endpoint:          endpoint,
		ExpectedToolCount: len(canonicalMCPTools),
		MissingTools:      []string{},
	}

	client, err := doslaw.NewMCPClient(
		apiKey,
		doslaw.WithMCPEndpoint(endpoint),
		doslaw.WithMCPTimeout(timeout),
		doslaw.WithMCPMaxRetries(0),
	)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 1
	}

	// Step 1: initialize
	stepStart := time.Now()
	initRes, initErr := client.Initialize(ctx)
	if initErr != nil {
		report.OK = false
		report.Steps = append(report.Steps, mcpTestStepResult{
			Name:       "initialize",
			OK:         false,
			DurationMS: time.Since(stepStart).Milliseconds(),
			Detail:     "MCP initialize handshake failed",
			Error:      initErr.Error(),
		})
		report.TotalDurationMS = time.Since(totalStart).Milliseconds()
		return emitMCPTestReport(rio, p.boolFlags["json"], report)
	}
	report.ProtocolVersion = initRes.ProtocolVersion
	serverName := "unknown"
	if initRes.ServerInfo != nil && initRes.ServerInfo.Name != "" {
		serverName = initRes.ServerInfo.Name
	}
	report.Steps = append(report.Steps, mcpTestStepResult{
		Name:       "initialize",
		OK:         true,
		DurationMS: time.Since(stepStart).Milliseconds(),
		Detail:     fmt.Sprintf("protocol=%s server=%s", initRes.ProtocolVersion, serverName),
	})

	// Step 2: tools/list
	stepStart = time.Now()
	listed, listErr := client.ListTools(ctx)
	if listErr != nil {
		report.OK = false
		report.Steps = append(report.Steps, mcpTestStepResult{
			Name:       "tools/list",
			OK:         false,
			DurationMS: time.Since(stepStart).Milliseconds(),
			Detail:     "MCP tools/list failed",
			Error:      listErr.Error(),
		})
		report.TotalDurationMS = time.Since(totalStart).Milliseconds()
		return emitMCPTestReport(rio, p.boolFlags["json"], report)
	}
	report.ToolCount = len(listed.Tools)
	missing := findMissingCanonicalTools(listed.Tools)
	if len(missing) > 0 {
		report.MissingTools = missing
		report.OK = false
		report.Steps = append(report.Steps, mcpTestStepResult{
			Name:       "tools/list",
			OK:         false,
			DurationMS: time.Since(stepStart).Milliseconds(),
			Detail:     fmt.Sprintf("%d/%d canonical tools found; missing: %s", len(listed.Tools), len(canonicalMCPTools), strings.Join(missing, ", ")),
			Error:      "missing canonical MCP tools",
		})
	} else {
		report.Steps = append(report.Steps, mcpTestStepResult{
			Name:       "tools/list",
			OK:         true,
			DurationMS: time.Since(stepStart).Milliseconds(),
			Detail:     fmt.Sprintf("verified all %d canonical MCP tools", len(canonicalMCPTools)),
		})
	}

	// Step 3+: tools/call
	for _, spec := range toolCalls {
		stepStart = time.Now()
		res, callErr := client.CallTool(ctx, spec.Name, spec.Args)
		stepName := "tools/call:" + spec.Name
		if callErr != nil {
			report.OK = false
			report.Steps = append(report.Steps, mcpTestStepResult{
				Name:       stepName,
				OK:         false,
				DurationMS: time.Since(stepStart).Milliseconds(),
				Detail:     "tool call failed",
				Error:      callErr.Error(),
			})
			continue
		}
		if res.IsError {
			report.OK = false
			errDetail := "tool returned isError=true"
			if len(res.Content) > 0 && strings.TrimSpace(res.Content[0].Text) != "" {
				errDetail = res.Content[0].Text
			}
			report.Steps = append(report.Steps, mcpTestStepResult{
				Name:       stepName,
				OK:         false,
				DurationMS: time.Since(stepStart).Milliseconds(),
				Detail:     "tool reported error",
				Error:      errDetail,
			})
			continue
		}
		report.Steps = append(report.Steps, mcpTestStepResult{
			Name:       stepName,
			OK:         true,
			DurationMS: time.Since(stepStart).Milliseconds(),
			Detail:     fmt.Sprintf("ok (content_items=%d, structured=%t)", len(res.Content), len(res.StructuredContent) > 0),
		})
	}

	report.TotalDurationMS = time.Since(totalStart).Milliseconds()
	return emitMCPTestReport(rio, p.boolFlags["json"], report)
}

func emitMCPTestReport(rio *redactingIO, asJSON bool, report mcpTestReport) int {
	if asJSON {
		if err := rio.OutJSON(report); err != nil {
			rio.Err("Error: encode mcp-test JSON: " + err.Error())
			return 1
		}
	} else {
		rio.Out(fmt.Sprintf("MCP Test (%s) — %s (protocol=%s, tools=%d/%d)", report.Mode, report.Endpoint, report.ProtocolVersion, report.ToolCount, report.ExpectedToolCount))
		for _, s := range report.Steps {
			status := "PASS"
			if !s.OK {
				status = "FAIL"
			}
			if s.Error != "" {
				rio.Out(fmt.Sprintf("  [%s] %s: %s — %s (%dms)", status, s.Name, s.Detail, s.Error, s.DurationMS))
			} else {
				rio.Out(fmt.Sprintf("  [%s] %s: %s (%dms)", status, s.Name, s.Detail, s.DurationMS))
			}
		}
		if report.OK {
			rio.Out(fmt.Sprintf("Result: OK (%dms)", report.TotalDurationMS))
		} else {
			rio.Out(fmt.Sprintf("Result: FAILED (%dms)", report.TotalDurationMS))
		}
	}
	if !report.OK {
		return 1
	}
	return 0
}

// ============================================================================
// Subcommand 3: templates
// ============================================================================

func runTemplates(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"query":       {},
		"id":          {},
		"docx":        {},
		"out":         {},
		"source-type": {},
		"status":      {},
		"domain":      {},
		"as-of":       {},
		"page":        {},
		"limit":       {},
		"validate-id": {},
		"check-url":   {},
		"base-url":    {},
		"api-key":     {},
		"api-key-env": {},
		"timeout-ms":  {},
	}
	allowedBools := map[string]struct{}{
		"force": {},
		"json":  {},
	}

	p, err := parseCLIArgs(args, allowedVals, allowedBools)
	rio := makeRedactingIO(ioCtx, p)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}
	if p.boolFlags["help"] {
		rio.Out(templatesHelp())
		return 0
	}

	asJSON := p.boolFlags["json"]
	force := p.boolFlags["force"]

	_, hasValidateID := p.flags["validate-id"]
	_, hasCheckURL := p.flags["check-url"]
	_, hasID := p.flags["id"]
	_, hasDocx := p.flags["docx"]

	var activeModes []string
	if hasValidateID {
		activeModes = append(activeModes, "--validate-id")
	}
	if hasCheckURL {
		activeModes = append(activeModes, "--check-url")
	}
	if hasID {
		activeModes = append(activeModes, "--id")
	}
	if hasDocx {
		activeModes = append(activeModes, "--docx")
	}
	if len(activeModes) > 1 {
		rio.Err(fmt.Sprintf("Error: %s are mutually exclusive; specify only one mode.", strings.Join(activeModes, " and ")))
		return 2
	}

	// Offline mode 1: --validate-id
	if hasValidateID {
		if len(p.positional) > 0 {
			rio.Err(fmt.Sprintf("Error: unexpected argument %q with --validate-id.", p.positional[0]))
			return 2
		}
		for k := range p.flags {
			if k != "validate-id" {
				rio.Err(fmt.Sprintf("Error: --%s cannot be combined with --validate-id.", k))
				return 2
			}
		}
		if force {
			rio.Err("Error: --force cannot be combined with --validate-id.")
			return 2
		}
		rawID := p.flags["validate-id"]
		trimmed := strings.TrimSpace(rawID)
		if doslaw.IsValidTemplateID(trimmed) {
			isCurated := doslaw.IsValidCuratedTemplateID(trimmed)
			prefix := "app"
			sourceType := "statutory_appendix"
			if isCurated {
				prefix = "curated"
				sourceType = "curated_contract"
			} else if strings.HasPrefix(trimmed, "proc:") {
				prefix = "proc"
				sourceType = "procedure_attachment"
			}
			if asJSON {
				_ = rio.OutJSON(map[string]any{
					"valid":       true,
					"id":          trimmed,
					"prefix":      prefix,
					"source_type": sourceType,
					"is_curated":  isCurated,
				})
			} else {
				rio.Out(fmt.Sprintf("VALID template ID: %s (%s)", trimmed, sourceType))
			}
			return 0
		}
		reason := "Template ID must match proc:<id>, app:<id> (5..200 chars) or curated:<slug> (9..128 chars)."
		if asJSON {
			_ = rio.OutJSON(map[string]any{
				"valid":      false,
				"id":         rawID,
				"is_curated": false,
				"reason":     reason,
			})
		} else {
			rio.Out(fmt.Sprintf("INVALID template ID: %q — %s", rawID, reason))
		}
		return 1
	}

	// Offline mode 2: --check-url
	if hasCheckURL {
		if len(p.positional) > 0 {
			rio.Err(fmt.Sprintf("Error: unexpected argument %q with --check-url.", p.positional[0]))
			return 2
		}
		for k := range p.flags {
			if k != "check-url" {
				rio.Err(fmt.Sprintf("Error: --%s cannot be combined with --check-url.", k))
				return 2
			}
		}
		if force {
			rio.Err("Error: --force cannot be combined with --check-url.")
			return 2
		}
		rawURL := p.flags["check-url"]
		normalized := doslaw.SanitizeOfficialGovDownloadURL(rawURL)
		if normalized != "" {
			parsedURL, _ := url.Parse(normalized)
			host := ""
			if parsedURL != nil {
				host = strings.ToLower(parsedURL.Hostname())
			}
			if asJSON {
				_ = rio.OutJSON(map[string]any{
					"valid":          true,
					"official":       true,
					"url":            rawURL,
					"normalized_url": normalized,
					"hostname":       host,
				})
			} else {
				rio.Out(fmt.Sprintf("SAFE official government URL: %s (host: %s)", normalized, host))
			}
			return 0
		}
		reason := "URL must use https:// with no embedded credentials, default port 443, no control chars/whitespace (<=2048 chars), and host matching *.gov.vn, vbpl.vn, or quochoi.vn."
		if asJSON {
			_ = rio.OutJSON(map[string]any{
				"valid":          false,
				"official":       false,
				"url":            rawURL,
				"normalized_url": nil,
				"reason":         reason,
			})
		} else {
			rio.Out(fmt.Sprintf("REJECTED URL: %q — %s", rawURL, reason))
		}
		return 1
	}

	// Mode 3: --docx <curated:slug> [--out PATH] [--force]
	if hasDocx {
		if len(p.positional) > 0 {
			rio.Err(fmt.Sprintf("Error: unexpected argument %q with --docx.", p.positional[0]))
			return 2
		}
		for _, disallowed := range []string{"query", "source-type", "status", "domain", "as-of", "page", "limit"} {
			if _, ok := p.flags[disallowed]; ok {
				rio.Err(fmt.Sprintf("Error: --%s cannot be combined with --docx.", disallowed))
				return 2
			}
		}
		rawDocxID := strings.TrimSpace(p.flags["docx"])
		if !doslaw.IsValidCuratedTemplateID(rawDocxID) {
			rio.Err(fmt.Sprintf("Error: invalid --docx %q. Expected curated:<slug> (9..128 chars).", p.flags["docx"]))
			return 2
		}

		var outPath string
		if rawOut, hasOut := p.flags["out"]; hasOut {
			validatedOut, outErr := validateOutputFilePath(rawOut, force)
			if outErr != nil {
				rio.Err("Error: " + outErr.Error())
				return 2
			}
			outPath = validatedOut
		}

		client, code := buildRESTClient(p, ioCtx, rio)
		if code != 0 {
			return code
		}

		dl, dlErr := client.DownloadTemplateDocx(ctx, rawDocxID)
		if dlErr != nil {
			rio.Err(formatAPIError("templates", dlErr))
			return 1
		}
		if !bytes.HasPrefix(dl.Data, docxMagicBytes) {
			rio.Err("Error: downloaded payload is not a valid OOXML .docx binary archive (missing PK\\x03\\x04 header).")
			return 1
		}

		safeFilename := sanitizeDocxFilename(dl.Filename, rawDocxID)
		if outPath != "" {
			if err := writeBinaryFileSafe(outPath, dl.Data, force); err != nil {
				rio.Err("Error: " + err.Error())
				return 1
			}
		}

		if asJSON {
			payload := map[string]any{
				"ok":                  true,
				"id":                  rawDocxID,
				"bytes":               len(dl.Data),
				"content_type":        dl.ContentType,
				"content_disposition": dl.ContentDisposition,
				"filename":            safeFilename,
				"request_id":          dl.RequestID,
			}
			if outPath != "" {
				payload["out"] = outPath
			}
			_ = rio.OutJSON(payload)
		} else if outPath != "" {
			rio.Out(fmt.Sprintf("Downloaded DOCX template %s -> %s (%d bytes, filename=%s)", rawDocxID, outPath, len(dl.Data), safeFilename))
		} else {
			rio.Out(fmt.Sprintf("Downloaded DOCX template %s: %d bytes | Content-Type: %s | Filename: %s", rawDocxID, len(dl.Data), dl.ContentType, safeFilename))
		}
		return 0
	}

	if force {
		rio.Err("Error: --force can only be used with --docx --out.")
		return 2
	}
	if _, hasOut := p.flags["out"]; hasOut {
		rio.Err("Error: --out can only be used with --docx.")
		return 2
	}

	var asOfDate string
	if rawDate, ok := p.flags["as-of"]; ok {
		parsedDate, dateErr := parseISODate(rawDate)
		if dateErr != nil {
			rio.Err("Error: invalid --as-of: " + dateErr.Error())
			return 2
		}
		asOfDate = parsedDate
	}

	// Mode 4: --id <proc:...|app:...|curated:...>
	if hasID {
		if len(p.positional) > 0 {
			rio.Err(fmt.Sprintf("Error: unexpected argument %q with --id.", p.positional[0]))
			return 2
		}
		for _, disallowed := range []string{"query", "source-type", "status", "domain", "page", "limit"} {
			if _, ok := p.flags[disallowed]; ok {
				rio.Err(fmt.Sprintf("Error: --%s cannot be combined with --id.", disallowed))
				return 2
			}
		}
		rawID := strings.TrimSpace(p.flags["id"])
		if !doslaw.IsValidTemplateID(rawID) {
			rio.Err(fmt.Sprintf("Error: invalid --id %q.", p.flags["id"]))
			return 2
		}
		client, code := buildRESTClient(p, ioCtx, rio)
		if code != 0 {
			return code
		}
		var opts *doslaw.GetTemplateOptions
		if asOfDate != "" {
			opts = &doslaw.GetTemplateOptions{AsOfDate: asOfDate}
		}
		detail, getErr := client.GetTemplateByID(ctx, rawID, opts)
		if getErr != nil {
			rio.Err(formatAPIError("templates", getErr))
			return 1
		}
		if asJSON {
			_ = rio.OutJSON(detail)
		} else {
			rio.Out(formatTemplateDetail(detail))
		}
		return 0
	}

	// Mode 5: REST list/search templates
	if len(p.positional) > 1 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for templates (quote multi-word queries).", p.positional[1]))
		return 2
	}

	var suppliedQueries []string
	if len(p.positional) == 1 {
		suppliedQueries = append(suppliedQueries, p.positional[0])
	}
	suppliedQueries = append(suppliedQueries, p.flagValues["query"]...)
	queryText, qErr := resolveSingleQuery(suppliedQueries, maxTemplateQuery, "templates")
	if qErr != nil {
		rio.Err("Error: " + qErr.Error())
		return 2
	}

	input := &doslaw.ListTemplatesInput{
		Q:        queryText,
		AsOfDate: asOfDate,
	}

	if rawDomain, ok := p.flags["domain"]; ok {
		cleanDomain := strings.TrimSpace(rawDomain)
		if cleanDomain == "" || utf8.RuneCountInString(cleanDomain) > maxTemplateDomain {
			rio.Err(fmt.Sprintf("Error: --domain must be 1..%d characters.", maxTemplateDomain))
			return 2
		}
		input.Domain = cleanDomain
	}

	if rawSrc, ok := p.flags["source-type"]; ok {
		sf := doslaw.TemplateSourceFilter(strings.TrimSpace(rawSrc))
		if _, valid := validTemplateSourceFilters[sf]; !valid {
			rio.Err("Error: --source-type must be one of: all, curated_contract, procedure, appendix.")
			return 2
		}
		input.SourceType = sf
	}

	if rawStatus, ok := p.flags["status"]; ok {
		st := doslaw.TemplateStatusFilter(strings.TrimSpace(rawStatus))
		if _, valid := validTemplateStatusFilters[st]; !valid {
			rio.Err("Error: --status must be one of: all, valid, amended, expired.")
			return 2
		}
		input.Status = st
	}

	if rawPage, ok := p.flags["page"]; ok {
		page, pageErr := parseIntInRange(rawPage, minTemplatePage, maxTemplatePage)
		if pageErr != nil {
			rio.Err("Error: --page " + pageErr.Error())
			return 2
		}
		input.Page = page
	}

	if rawLimit, ok := p.flags["limit"]; ok {
		limit, limitErr := parseIntInRange(rawLimit, minTemplateLimit, maxTemplateLimit)
		if limitErr != nil {
			rio.Err("Error: --limit " + limitErr.Error())
			return 2
		}
		input.Limit = limit
	}

	client, code := buildRESTClient(p, ioCtx, rio)
	if code != 0 {
		return code
	}

	resp, listErr := client.ListTemplates(ctx, input)
	if listErr != nil {
		rio.Err(formatAPIError("templates", listErr))
		return 1
	}

	if asJSON {
		_ = rio.OutJSON(resp)
	} else {
		rio.Out(formatTemplatesList(resp))
	}
	return 0
}

func validateOutputFilePath(rawOut string, force bool) (string, error) {
	for i := 0; i < len(rawOut); i++ {
		if rawOut[i] < 0x20 || rawOut[i] == 0x7f {
			return "", errors.New("--out path must not contain control characters")
		}
	}
	trimmed := strings.TrimSpace(rawOut)
	if trimmed == "" {
		return "", errors.New("--out requires a non-empty file path")
	}
	info, err := os.Lstat(trimmed)
	if err == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return "", fmt.Errorf("refusing to write through symbolic link: %s", trimmed)
		}
		if info.IsDir() {
			return "", fmt.Errorf("output path is a directory: %s", trimmed)
		}
		if !force {
			return "", fmt.Errorf("output file already exists: %s (re-run with --force to overwrite)", trimmed)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", fmt.Errorf("cannot inspect output path %q: %w", trimmed, err)
	}
	return trimmed, nil
}

func writeBinaryFileSafe(outPath string, data []byte, force bool) error {
	parent := filepath.Dir(outPath)
	if parent != "" && parent != "." {
		if err := os.MkdirAll(parent, 0o755); err != nil {
			return fmt.Errorf("create output directory: %w", err)
		}
	}
	if info, err := os.Lstat(outPath); err == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("refusing to write through symbolic link: %s", outPath)
		}
		if info.IsDir() {
			return fmt.Errorf("output path is a directory: %s", outPath)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	flags := os.O_CREATE | os.O_WRONLY
	if force {
		flags |= os.O_TRUNC
	} else {
		flags |= os.O_EXCL
	}
	f, err := os.OpenFile(outPath, flags, 0o644)
	if err != nil {
		if errors.Is(err, os.ErrExist) {
			return fmt.Errorf("output file already exists: %s (re-run with --force to overwrite)", outPath)
		}
		return fmt.Errorf("open output file: %w", err)
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return fmt.Errorf("write output file: %w", err)
	}
	return f.Close()
}

func sanitizeDocxFilename(serverFilename, curatedID string) string {
	fallbackSlug := strings.TrimPrefix(strings.TrimSpace(curatedID), "curated:")
	if fallbackSlug == "" {
		fallbackSlug = "template"
	}
	fallback := fallbackSlug + ".docx"

	base := strings.TrimSpace(serverFilename)
	if base == "" || base == "." || base == ".." {
		return fallback
	}
	if strings.ContainsAny(base, `/\`) || strings.Contains(base, "..") {
		return fallback
	}
	for i := 0; i < len(base); i++ {
		if base[i] < 0x20 || base[i] == 0x7f {
			return fallback
		}
	}
	if !strings.HasSuffix(strings.ToLower(base), ".docx") {
		base += ".docx"
	}
	return base
}

func formatTemplatesList(resp *doslaw.TemplatesListResponse) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Official Legal Templates (as of %s) — %d matching template(s) (page %d/%d, limit %d)",
		resp.AsOfDate, resp.Pagination.TotalItems, resp.Pagination.Page, resp.Pagination.TotalPages, resp.Pagination.Limit)
	if len(resp.Items) == 0 {
		b.WriteString("\n\nNo matching templates found.")
		return b.String()
	}
	b.WriteString("\n\nItems:")
	for i, item := range resp.Items {
		fmt.Fprintf(&b, "\n  %d. [%s] %s | %s | %s", i+1, item.SourceType, item.ID, item.EffectivenessStatus, item.Title)
	}
	return b.String()
}

func formatTemplateDetail(detail *doslaw.TemplateDetail) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Template: %s (%s)\n", detail.Title, detail.ID)
	fmt.Fprintf(&b, "Source: %s | Status: %s | As of: %s", detail.SourceType, detail.EffectivenessStatus, detail.AsOfDate)
	if detail.DownloadURL != nil && *detail.DownloadURL != "" {
		fmt.Fprintf(&b, "\nDownload URL: %s", *detail.DownloadURL)
	}
	if detail.DocxDownloadPath != nil && *detail.DocxDownloadPath != "" {
		fmt.Fprintf(&b, "\nDOCX Path: %s", *detail.DocxDownloadPath)
	}
	return b.String()
}

// ============================================================================
// Subcommand 4: catalog
// ============================================================================

const catalogDegradedWarning = "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store)."

func runCatalog(ctx context.Context, args []string, ioCtx cliIO) int {
	allowedVals := map[string]struct{}{
		"q":           {},
		"query":       {},
		"domain":      {},
		"doc-type":    {},
		"scope":       {},
		"province":    {},
		"as-of":       {},
		"status":      {},
		"issuer":      {},
		"year":        {},
		"sort":        {},
		"page":        {},
		"limit":       {},
		"base-url":    {},
		"api-key":     {},
		"api-key-env": {},
		"timeout-ms":  {},
	}
	allowedBools := map[string]struct{}{
		"json": {},
	}

	p, err := parseCLIArgs(args, allowedVals, allowedBools)
	rio := makeRedactingIO(ioCtx, p)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return 2
	}
	if p.boolFlags["help"] {
		rio.Out(catalogHelp())
		return 0
	}
	if len(p.positional) > 1 {
		rio.Err(fmt.Sprintf("Error: unexpected argument %q for catalog (quote multi-word queries).", p.positional[1]))
		return 2
	}

	var suppliedQueries []string
	if len(p.positional) == 1 {
		suppliedQueries = append(suppliedQueries, p.positional[0])
	}
	suppliedQueries = append(suppliedQueries, p.flagValues["q"]...)
	suppliedQueries = append(suppliedQueries, p.flagValues["query"]...)

	queryText, qErr := resolveSingleQuery(suppliedQueries, doslaw.CatalogQueryMaxLength, "catalog")
	if qErr != nil {
		rio.Err("Error: " + qErr.Error())
		return 2
	}

	req := &doslaw.BrowseCatalogRequest{
		Q: queryText,
	}

	if rawDomain, ok := p.flags["domain"]; ok {
		clean := strings.TrimSpace(rawDomain)
		if clean == "" {
			rio.Err("Error: --domain requires a non-empty value.")
			return 2
		}
		req.Domain = clean
	}

	if rawDocType, ok := p.flags["doc-type"]; ok {
		dt := doslaw.CatalogDocTypeInput(strings.TrimSpace(rawDocType))
		if _, valid := validCatalogDocTypes[dt]; !valid {
			rio.Err(fmt.Sprintf("Error: invalid --doc-type %q.", rawDocType))
			return 2
		}
		req.DocType = dt
	}

	if rawScope, ok := p.flags["scope"]; ok {
		sc := doslaw.JurisdictionScope(strings.TrimSpace(rawScope))
		if _, valid := validJurisdictionScopes[sc]; !valid {
			rio.Err("Error: --scope must be one of: central, provincial, all.")
			return 2
		}
		req.Scope = sc
	}

	if rawProvince, ok := p.flags["province"]; ok {
		clean := strings.TrimSpace(rawProvince)
		if clean == "" || utf8.RuneCountInString(clean) > maxProvinceRunes {
			rio.Err(fmt.Sprintf("Error: --province must be 1..%d characters.", maxProvinceRunes))
			return 2
		}
		req.Province = clean
	}

	if req.Scope == doslaw.JurisdictionScopeCentral && req.Province != "" {
		rio.Err("Error: --scope central cannot be combined with --province.")
		return 2
	}

	if rawDate, ok := p.flags["as-of"]; ok {
		parsedDate, dateErr := parseISODate(rawDate)
		if dateErr != nil {
			rio.Err("Error: invalid --as-of: " + dateErr.Error())
			return 2
		}
		req.AsOfDate = parsedDate
	}

	if rawStatus, ok := p.flags["status"]; ok {
		st := doslaw.EffectivenessStatus(strings.TrimSpace(rawStatus))
		if _, valid := validEffectivenessStatuses[st]; !valid {
			rio.Err("Error: --status must be one of: effective, amended, expired, not_yet_effective.")
			return 2
		}
		req.Status = st
	}

	if rawIssuer, ok := p.flags["issuer"]; ok {
		clean := strings.TrimSpace(rawIssuer)
		if clean == "" || utf8.RuneCountInString(clean) > maxIssuerRunes {
			rio.Err(fmt.Sprintf("Error: --issuer must be 1..%d characters.", maxIssuerRunes))
			return 2
		}
		req.Issuer = clean
	}

	if rawYear, ok := p.flags["year"]; ok {
		year, yearErr := parseIntInRange(rawYear, minLegalYear, maxLegalYear)
		if yearErr != nil {
			rio.Err("Error: --year " + yearErr.Error())
			return 2
		}
		req.Year = year
	}

	if rawSort, ok := p.flags["sort"]; ok {
		s := doslaw.BrowseCatalogSort(strings.TrimSpace(rawSort))
		if _, valid := validCatalogSorts[s]; !valid {
			rio.Err("Error: --sort must be one of: issued_desc, effective_desc, doc_number_asc.")
			return 2
		}
		req.Sort = s
	}

	if rawPage, ok := p.flags["page"]; ok {
		page, pageErr := parseIntInRange(rawPage, 1, 100000)
		if pageErr != nil {
			rio.Err("Error: --page " + pageErr.Error())
			return 2
		}
		req.Page = page
	}

	if rawLimit, ok := p.flags["limit"]; ok {
		limit, limitErr := parseIntInRange(rawLimit, 1, maxCatalogLimit)
		if limitErr != nil {
			rio.Err("Error: --limit " + limitErr.Error())
			return 2
		}
		req.Limit = limit
	}

	client, code := buildRESTClient(p, ioCtx, rio)
	if code != 0 {
		return code
	}

	resp, err := client.BrowseCatalog(ctx, req)
	if err != nil {
		rio.Err(formatAPIError("catalog", err))
		return 1
	}

	if p.boolFlags["json"] {
		if err := rio.OutJSON(resp); err != nil {
			rio.Err("Error: encode catalog JSON: " + err.Error())
			return 1
		}
		return 0
	}

	rio.Out(formatCatalogSummary(resp))
	return 0
}

func formatCatalogSummary(resp *doslaw.CatalogResponse) string {
	var b strings.Builder
	totalDocs := resp.Facets.TotalDocuments
	if totalDocs == 0 {
		totalDocs = resp.Pagination.TotalItems
	}
	fmt.Fprintf(&b, "Legal Catalog (as of %s) — %d total document(s) (page %d/%d, limit %d, matching %d)",
		resp.AsOfDate, totalDocs, resp.Pagination.Page, resp.Pagination.TotalPages, resp.Pagination.Limit, resp.Pagination.TotalItems)
	if resp.Degraded != nil && *resp.Degraded {
		b.WriteString("\n" + catalogDegradedWarning)
	}
	if len(resp.Items) == 0 {
		b.WriteString("\n\nNo matching documents found.")
		return b.String()
	}
	b.WriteString("\n\nItems:")
	for i, item := range resp.Items {
		typeLabel := item.DocTypeLabel
		if typeLabel == "" {
			typeLabel = string(item.DocType)
		}
		fmt.Fprintf(&b, "\n  %d. [%s] %s | %s | %s", i+1, typeLabel, item.DocNumber, item.EffectivenessStatus, item.Title)
		fmt.Fprintf(&b, "\n     URI: %s | Issuer: %s | Tier: %s", item.DocURI, item.Issuer, item.QualityTier)
	}
	return b.String()
}

func resolveSingleQuery(supplied []string, maxRunes int, command string) (string, error) {
	if len(supplied) == 0 {
		return "", nil
	}
	first := strings.TrimSpace(supplied[0])
	for _, s := range supplied[1:] {
		if strings.TrimSpace(s) != first {
			if command == "catalog" {
				return "", errors.New("conflicting catalog query values supplied; pass only one of [query], --q, or --query")
			}
			return "", fmt.Errorf("conflicting %s query values supplied; pass only one of [query] or --query", command)
		}
	}
	if utf8.RuneCountInString(first) > maxRunes {
		return "", fmt.Errorf("%s query must be at most %d characters", command, maxRunes)
	}
	return first, nil
}

func buildRESTClient(p *parsedArgs, ioCtx cliIO, rio *redactingIO) (*doslaw.Client, int) {
	rawBaseURL := doslaw.DefaultBaseURL
	if v, ok := p.flags["base-url"]; ok {
		rawBaseURL = v
	}
	baseURL, err := validateEndpointURL(rawBaseURL, "--base-url")
	if err != nil {
		rio.Err("Error: " + err.Error())
		return nil, 2
	}

	timeout, err := parseTimeout(p)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return nil, 2
	}

	apiKey, _, envVar, err := resolveAPIKey(p, ioCtx.env)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return nil, 2
	}
	if apiKey == "" {
		rio.Err(fmt.Sprintf("Error: API key is required. Set %s or pass --api-key <key>.", envVar))
		return nil, 2
	}

	client, err := doslaw.NewClient(
		apiKey,
		doslaw.WithBaseURL(baseURL),
		doslaw.WithTimeout(timeout),
		doslaw.WithMaxRetries(0),
	)
	if err != nil {
		rio.Err("Error: " + err.Error())
		return nil, 2
	}
	return client, 0
}

// ============================================================================
// Entrypoint
// ============================================================================

func run(ctx context.Context, args []string, ioCtx cliIO) int {
	if ioCtx.stdout == nil {
		ioCtx.stdout = os.Stdout
	}
	if ioCtx.stderr == nil {
		ioCtx.stderr = os.Stderr
	}
	if ioCtx.env == nil {
		ioCtx.env = os.Getenv
	}

	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" || args[0] == "help" {
		_, _ = fmt.Fprintln(ioCtx.stdout, topLevelHelp())
		return 0
	}
	if args[0] == "--version" || args[0] == "-v" || args[0] == "version" {
		_, _ = fmt.Fprintf(ioCtx.stdout, "%s %s (dos-law-go/%s)\n", cliName, doslaw.SDKVersion, doslaw.SDKVersion)
		return 0
	}

	cmd := args[0]
	rest := args[1:]
	switch cmd {
	case "doctor":
		return runDoctor(ctx, rest, ioCtx)
	case "mcp-test":
		return runMCPTest(ctx, rest, ioCtx)
	case "templates":
		return runTemplates(ctx, rest, ioCtx)
	case "catalog":
		return runCatalog(ctx, rest, ioCtx)
	case "hs":
		return runHS(ctx, rest, ioCtx)
	case "procedures":
		return runProcedures(ctx, rest, ioCtx)
	default:
		rio := makeRedactingIO(ioCtx, nil)
		rio.Err(fmt.Sprintf("Error: unknown subcommand %q. Run '%s --help' for usage.", cmd, cliName))
		return 2
	}
}

func main() {
	os.Exit(run(context.Background(), os.Args[1:], cliIO{
		env:    os.Getenv,
		stdout: os.Stdout,
		stderr: os.Stderr,
	}))
}
