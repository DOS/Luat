// Command conformance runs the Go SDK cross-SDK conformance suite against
// shared URI/HMAC vectors and loopback REST v1 / MCP 2025-03-26 servers.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"time"

	doslaw "github.com/DOS/Luat/sdks/go"
)

type uriVector struct {
	URI                      string                     `json:"uri"`
	ValidCanonical           bool                       `json:"validCanonical"`
	ValidDocument            bool                       `json:"validDocument"`
	ExpectedCountry          string                     `json:"expectedCountry,omitempty"`
	ExpectedDocType          string                     `json:"expectedDocType,omitempty"`
	ExpectedYear             int                        `json:"expectedYear,omitempty"`
	ExpectedNormalizedNumber string                     `json:"expectedNormalizedNumber,omitempty"`
	ExpectedDocURI           string                     `json:"expectedDocURI,omitempty"`
	ExpectedNodeType         string                     `json:"expectedNodeType,omitempty"`
	ExpectedSegments         []doslaw.StructuralSegment `json:"expectedSegments,omitempty"`
}

type hmacVectorInput struct {
	Name              string            `json:"name"`
	Secret            string            `json:"secret"`
	TimestampSec      int64             `json:"timestampSec"`
	DeliveryID        string            `json:"deliveryId"`
	RawBody           string            `json:"rawBody"`
	ExpectedSignature string            `json:"expectedSignature"`
	TSHeaders         map[string]string `json:"tsHeaders,omitempty"`
	PYHeaders         map[string]string `json:"pyHeaders,omitempty"`
}

type constantsExpectation struct {
	DefaultBaseURL                string   `json:"defaultBaseUrl"`
	DefaultMCPURL                 string   `json:"defaultMcpUrl"`
	MCPProtocolVersion            string   `json:"mcpProtocolVersion"`
	VietnamProvinceCodes          []string `json:"vietnamProvinceCodes"`
	SearchInScopes                []string `json:"searchInScopes"`
	LawErrorCodes                 []string `json:"lawErrorCodes"`
	RegulatoryImpactBases         []string `json:"regulatoryImpactBases,omitempty"`
	CaseLawStatuses               []string `json:"caseLawStatuses,omitempty"`
	CaseLawDomains                []string `json:"caseLawDomains,omitempty"`
	AnleSourceURLPrefix           string   `json:"anleSourceUrlPrefix,omitempty"`
	TemplateSourceTypes           []string `json:"templateSourceTypes,omitempty"`
	TemplateSourceFilters         []string `json:"templateSourceFilters,omitempty"`
	TemplateEffectivenessStatuses []string `json:"templateEffectivenessStatuses,omitempty"`
	TemplateStatusFilters         []string `json:"templateStatusFilters,omitempty"`
	TemplateFileTypes             []string `json:"templateFileTypes,omitempty"`
	TemplateLanguages             []string `json:"templateLanguages,omitempty"`
	CuratedContractCategories     []string `json:"curatedContractCategories,omitempty"`
	CatalogQueryMaxLength         int      `json:"catalogQueryMaxLength,omitempty"`
	HSTariffRegimes               []string `json:"hsTariffRegimes,omitempty"`
	HSFTARegimes                  []string `json:"hsFtaRegimes,omitempty"`
	HSCodeLevels                  []int    `json:"hsCodeLevels,omitempty"`
	HSTariffCurrencies            []string `json:"hsTariffCurrencies,omitempty"`
	HSMCPToolNames                []string `json:"hsMcpToolNames,omitempty"`
	ProcedureLevels               []string `json:"procedureLevels,omitempty"`
	ProcedureDriftSeverities      []string `json:"procedureDriftSeverities,omitempty"`
	DvcqgSourceURLPrefix          string   `json:"dvcqgSourceUrlPrefix,omitempty"`
	ProcedureMCPToolNames         []string `json:"procedureMcpToolNames,omitempty"`
}

type conformanceInput struct {
	Constants              *constantsExpectation `json:"constants,omitempty"`
	URIVectors             []uriVector           `json:"uriVectors,omitempty"`
	HMACVectors            []hmacVectorInput     `json:"hmacVectors,omitempty"`
	WebhookEvents          []json.RawMessage     `json:"webhookEvents,omitempty"`
	RESTBaseURL            string                `json:"restBaseUrl,omitempty"`
	RESTAPIKey             string                `json:"restApiKey,omitempty"`
	MCPEndpoint            string                `json:"mcpEndpoint,omitempty"`
	MCPAPIKey              string                `json:"mcpApiKey,omitempty"`
	ExpectedMCPTools       []string              `json:"expectedMcpTools,omitempty"`
	EnableBusinessRisk     bool                  `json:"enableBusinessRisk,omitempty"`
	EnableRegulatoryImpact bool                  `json:"enableRegulatoryImpact,omitempty"`
	EnableCaseLaw          bool                  `json:"enableCaseLaw,omitempty"`
	EnableTemplates        bool                  `json:"enableTemplates,omitempty"`
	EnableCuratedDocx      bool                  `json:"enableCuratedDocx,omitempty"`
	EnableCatalogQuery     bool                  `json:"enableCatalogQuery,omitempty"`
	EnableHsTariff         bool                  `json:"enableHsTariff,omitempty"`
	EnableProcedures       bool                  `json:"enableProcedures,omitempty"`
}

type hmacVectorOutput struct {
	Name      string            `json:"name"`
	Signature string            `json:"signature"`
	Headers   map[string]string `json:"headers"`
}

type conformanceOutput struct {
	OK          bool               `json:"ok"`
	URIChecked  int                `json:"uriChecked"`
	HMACResults []hmacVectorOutput `json:"hmacResults,omitempty"`
	RESTRoutes  []string           `json:"restRoutes,omitempty"`
	MCPTools    []string           `json:"mcpTools,omitempty"`
	Errors      []string           `json:"errors,omitempty"`
}

type capturedHTTPRequest struct {
	Method        string
	Path          string
	RawQuery      string
	Authorization string
	Accept        string
	ContentType   string
	UserAgent     string
	MCPSession    string
	MCPVersion    string
}

type recordingTransport struct {
	base http.RoundTripper
	mu   sync.Mutex
	reqs []capturedHTTPRequest
}

func (t *recordingTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	rec := capturedHTTPRequest{
		Method:        req.Method,
		Path:          req.URL.Path,
		RawQuery:      req.URL.RawQuery,
		Authorization: req.Header.Get("Authorization"),
		Accept:        req.Header.Get("Accept"),
		ContentType:   req.Header.Get("Content-Type"),
		UserAgent:     req.Header.Get("User-Agent"),
		MCPSession:    req.Header.Get("Mcp-Session-Id"),
		MCPVersion:    req.Header.Get("MCP-Protocol-Version"),
	}
	t.mu.Lock()
	t.reqs = append(t.reqs, rec)
	t.mu.Unlock()
	return t.base.RoundTrip(req)
}

func (t *recordingTransport) snapshot() []capturedHTTPRequest {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]capturedHTTPRequest, len(t.reqs))
	copy(out, t.reqs)
	return out
}

type reporter struct {
	errors []string
}

func (r *reporter) check(cond bool, format string, args ...any) {
	if !cond {
		r.errors = append(r.errors, fmt.Sprintf(format, args...))
	}
}

func main() {
	mode := flag.String("mode", "all", "Conformance suites to run (comma-separated: constants,uri,hmac,rest,mcp, or all)")
	inputPath := flag.String("input", "", "Optional path to JSON input (defaults to stdin)")
	flag.Parse()

	cfg, err := readInput(*inputPath)
	if err != nil {
		writeFailure(conformanceOutput{OK: false, Errors: []string{err.Error()}})
		os.Exit(1)
	}

	modes, err := parseModes(*mode)
	if err != nil {
		writeFailure(conformanceOutput{OK: false, Errors: []string{err.Error()}})
		os.Exit(1)
	}

	rep := &reporter{}
	out := conformanceOutput{}
	executed := 0

	if modes["all"] || modes["constants"] {
		if cfg.Constants != nil {
			executed++
			verifyConstants(rep, cfg.Constants)
		} else if !modes["all"] {
			rep.check(false, "constants mode requested without constants input")
		}
	}

	if modes["all"] || modes["uri"] {
		if len(cfg.URIVectors) > 0 {
			executed++
			out.URIChecked = verifyURIs(rep, cfg.URIVectors)
		} else if !modes["all"] {
			rep.check(false, "uri mode requested without uriVectors input")
		}
	}

	if modes["all"] || modes["hmac"] {
		if len(cfg.HMACVectors) > 0 {
			executed++
			out.HMACResults = verifyHMAC(rep, cfg.HMACVectors, cfg.WebhookEvents)
		} else if !modes["all"] {
			rep.check(false, "hmac mode requested without hmacVectors input")
		}
	}

	if modes["all"] || modes["rest"] {
		if cfg.RESTBaseURL != "" {
			executed++
			out.RESTRoutes = verifyREST(rep, cfg.RESTBaseURL, cfg.RESTAPIKey, cfg.EnableBusinessRisk, cfg.EnableRegulatoryImpact, cfg.EnableCaseLaw, cfg.EnableTemplates, cfg.EnableCuratedDocx, cfg.EnableCatalogQuery, cfg.EnableHsTariff, cfg.EnableProcedures)
		} else if !modes["all"] {
			rep.check(false, "rest mode requested without restBaseUrl input")
		}
	}

	if modes["all"] || modes["mcp"] {
		if cfg.MCPEndpoint != "" {
			executed++
			out.MCPTools = verifyMCP(rep, cfg.MCPEndpoint, cfg.MCPAPIKey, cfg.ExpectedMCPTools, cfg.EnableBusinessRisk, cfg.EnableRegulatoryImpact, cfg.EnableCaseLaw, cfg.EnableTemplates, cfg.EnableHsTariff, cfg.EnableProcedures)
		} else if !modes["all"] {
			rep.check(false, "mcp mode requested without mcpEndpoint input")
		}
	}

	if executed == 0 {
		rep.check(false, "no conformance suites executed (check -mode and JSON input)")
	}

	out.Errors = rep.errors
	out.OK = len(rep.errors) == 0

	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(out); err != nil {
		fmt.Fprintf(os.Stderr, "encode conformance output: %v\n", err)
		os.Exit(1)
	}
	if !out.OK {
		os.Exit(1)
	}
}

func readInput(inputPath string) (*conformanceInput, error) {
	var raw []byte
	var err error
	if strings.TrimSpace(inputPath) != "" {
		raw, err = os.ReadFile(inputPath)
	} else {
		raw, err = io.ReadAll(os.Stdin)
	}
	if err != nil {
		return nil, fmt.Errorf("read conformance input: %w", err)
	}
	var cfg conformanceInput
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, fmt.Errorf("decode conformance input JSON: %w", err)
	}
	return &cfg, nil
}

func parseModes(raw string) (map[string]bool, error) {
	validModes := map[string]bool{
		"all":       true,
		"constants": true,
		"uri":       true,
		"hmac":      true,
		"rest":      true,
		"mcp":       true,
	}
	out := make(map[string]bool)
	for _, part := range strings.Split(raw, ",") {
		clean := strings.TrimSpace(strings.ToLower(part))
		if clean == "" {
			continue
		}
		if !validModes[clean] {
			return nil, fmt.Errorf("unknown conformance mode %q", clean)
		}
		out[clean] = true
	}
	if len(out) == 0 {
		return nil, errors.New("conformance -mode must not be empty")
	}
	return out, nil
}

func requireLoopbackEndpoint(rawURL, label string) error {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return fmt.Errorf("invalid %s URL: %w", label, err)
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return fmt.Errorf("%s URL must use http/https (got %q)", label, parsed.Scheme)
	}
	host := parsed.Hostname()
	if strings.EqualFold(host, "localhost") {
		return nil
	}
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return fmt.Errorf("%s URL must target a loopback host (got %q)", label, host)
	}
	return nil
}

func newLoopbackHTTPClient(transport http.RoundTripper) *http.Client {
	return &http.Client{
		Transport: transport,
		CheckRedirect: func(req *http.Request, _ []*http.Request) error {
			return fmt.Errorf("conformance runner disallows redirects (attempted %s)", req.URL.String())
		},
	}
}

func writeFailure(out conformanceOutput) {
	enc := json.NewEncoder(os.Stdout)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(out)
}

func verifyConstants(rep *reporter, want *constantsExpectation) {
	rep.check(doslaw.DefaultBaseURL == want.DefaultBaseURL, "DefaultBaseURL = %q, want %q", doslaw.DefaultBaseURL, want.DefaultBaseURL)
	rep.check(doslaw.DefaultMCPURL == want.DefaultMCPURL, "DefaultMCPURL = %q, want %q", doslaw.DefaultMCPURL, want.DefaultMCPURL)
	rep.check(doslaw.MCPProtocolVersion == want.MCPProtocolVersion, "MCPProtocolVersion = %q, want %q", doslaw.MCPProtocolVersion, want.MCPProtocolVersion)

	gotProvinces := make([]string, len(doslaw.VietnamProvinceCodes))
	for i, p := range doslaw.VietnamProvinceCodes {
		gotProvinces[i] = string(p)
	}
	rep.check(reflect.DeepEqual(gotProvinces, want.VietnamProvinceCodes), "VietnamProvinceCodes diverged from canonical list (got %d, want %d)", len(gotProvinces), len(want.VietnamProvinceCodes))

	gotSearchIn := make([]string, len(doslaw.SearchInScopes))
	for i, s := range doslaw.SearchInScopes {
		gotSearchIn[i] = string(s)
	}
	rep.check(reflect.DeepEqual(gotSearchIn, want.SearchInScopes), "SearchInScopes diverged: got %v, want %v", gotSearchIn, want.SearchInScopes)

	if len(want.LawErrorCodes) > 0 {
		gotCodes := make(map[string]bool, len(doslaw.LawErrorCodes))
		for _, c := range doslaw.LawErrorCodes {
			gotCodes[string(c)] = true
		}
		rep.check(len(doslaw.LawErrorCodes) == len(want.LawErrorCodes), "LawErrorCodes len = %d, want %d", len(doslaw.LawErrorCodes), len(want.LawErrorCodes))
		for _, c := range want.LawErrorCodes {
			rep.check(gotCodes[c], "LawErrorCodes missing %q", c)
		}
	}

	if len(want.RegulatoryImpactBases) > 0 {
		gotBases := make([]string, len(doslaw.RegulatoryImpactBases))
		for i, b := range doslaw.RegulatoryImpactBases {
			gotBases[i] = string(b)
		}
		rep.check(reflect.DeepEqual(gotBases, want.RegulatoryImpactBases), "RegulatoryImpactBases diverged: got %v, want %v", gotBases, want.RegulatoryImpactBases)
	}

	if len(want.CaseLawStatuses) > 0 {
		gotStatuses := make([]string, len(doslaw.CaseLawStatuses))
		for i, s := range doslaw.CaseLawStatuses {
			gotStatuses[i] = string(s)
		}
		rep.check(reflect.DeepEqual(gotStatuses, want.CaseLawStatuses), "CaseLawStatuses diverged: got %v, want %v", gotStatuses, want.CaseLawStatuses)
	}

	if len(want.CaseLawDomains) > 0 {
		gotDomains := make([]string, len(doslaw.CaseLawDomains))
		for i, d := range doslaw.CaseLawDomains {
			gotDomains[i] = string(d)
		}
		rep.check(reflect.DeepEqual(gotDomains, want.CaseLawDomains), "CaseLawDomains diverged: got %v, want %v", gotDomains, want.CaseLawDomains)
	}

	if want.AnleSourceURLPrefix != "" {
		rep.check(doslaw.AnleSourceURLPrefix == want.AnleSourceURLPrefix, "AnleSourceURLPrefix = %q, want %q", doslaw.AnleSourceURLPrefix, want.AnleSourceURLPrefix)
	}

	if len(want.TemplateSourceTypes) > 0 {
		got := make([]string, len(doslaw.TemplateSourceTypes))
		for i, v := range doslaw.TemplateSourceTypes {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.TemplateSourceTypes), "TemplateSourceTypes diverged: got %v, want %v", got, want.TemplateSourceTypes)
	}

	if len(want.TemplateSourceFilters) > 0 {
		got := make([]string, len(doslaw.TemplateSourceFilters))
		for i, v := range doslaw.TemplateSourceFilters {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.TemplateSourceFilters), "TemplateSourceFilters diverged: got %v, want %v", got, want.TemplateSourceFilters)
	}

	if len(want.TemplateEffectivenessStatuses) > 0 {
		got := make([]string, len(doslaw.TemplateEffectivenessStatuses))
		for i, v := range doslaw.TemplateEffectivenessStatuses {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.TemplateEffectivenessStatuses), "TemplateEffectivenessStatuses diverged: got %v, want %v", got, want.TemplateEffectivenessStatuses)
	}

	if len(want.TemplateStatusFilters) > 0 {
		got := make([]string, len(doslaw.TemplateStatusFilters))
		for i, v := range doslaw.TemplateStatusFilters {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.TemplateStatusFilters), "TemplateStatusFilters diverged: got %v, want %v", got, want.TemplateStatusFilters)
	}

	if len(want.TemplateFileTypes) > 0 {
		got := make([]string, len(doslaw.TemplateFileTypes))
		for i, v := range doslaw.TemplateFileTypes {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.TemplateFileTypes), "TemplateFileTypes diverged: got %v, want %v", got, want.TemplateFileTypes)
	}

	if len(want.TemplateLanguages) > 0 {
		got := make([]string, len(doslaw.TemplateLanguages))
		for i, v := range doslaw.TemplateLanguages {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.TemplateLanguages), "TemplateLanguages diverged: got %v, want %v", got, want.TemplateLanguages)
	}

	if len(want.CuratedContractCategories) > 0 {
		got := make([]string, len(doslaw.CuratedContractCategories))
		for i, v := range doslaw.CuratedContractCategories {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.CuratedContractCategories), "CuratedContractCategories diverged: got %v, want %v", got, want.CuratedContractCategories)
	}

	if want.CatalogQueryMaxLength > 0 {
		rep.check(doslaw.CatalogQueryMaxLength == want.CatalogQueryMaxLength, "CatalogQueryMaxLength = %d, want %d", doslaw.CatalogQueryMaxLength, want.CatalogQueryMaxLength)
	}

	if len(want.HSTariffRegimes) > 0 {
		got := make([]string, len(doslaw.HSTariffRegimes))
		for i, v := range doslaw.HSTariffRegimes {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.HSTariffRegimes), "HSTariffRegimes diverged: got %v, want %v", got, want.HSTariffRegimes)
	}

	if len(want.HSFTARegimes) > 0 {
		got := make([]string, len(doslaw.HSFTARegimes))
		for i, v := range doslaw.HSFTARegimes {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.HSFTARegimes), "HSFTARegimes diverged: got %v, want %v", got, want.HSFTARegimes)
	}

	if len(want.HSCodeLevels) > 0 {
		rep.check(reflect.DeepEqual(doslaw.HSCodeLevels, want.HSCodeLevels), "HSCodeLevels diverged: got %v, want %v", doslaw.HSCodeLevels, want.HSCodeLevels)
	}

	if len(want.HSTariffCurrencies) > 0 {
		got := make([]string, len(doslaw.HSTariffCurrencies))
		for i, v := range doslaw.HSTariffCurrencies {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.HSTariffCurrencies), "HSTariffCurrencies diverged: got %v, want %v", got, want.HSTariffCurrencies)
	}

	if len(want.HSMCPToolNames) > 0 {
		rep.check(reflect.DeepEqual(doslaw.HSMCPToolNames, want.HSMCPToolNames), "HSMCPToolNames diverged: got %v, want %v", doslaw.HSMCPToolNames, want.HSMCPToolNames)
	}

	if len(want.ProcedureLevels) > 0 {
		got := make([]string, len(doslaw.ProcedureLevels))
		for i, v := range doslaw.ProcedureLevels {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.ProcedureLevels), "ProcedureLevels diverged: got %v, want %v", got, want.ProcedureLevels)
	}

	if len(want.ProcedureDriftSeverities) > 0 {
		got := make([]string, len(doslaw.ProcedureDriftSeverities))
		for i, v := range doslaw.ProcedureDriftSeverities {
			got[i] = string(v)
		}
		rep.check(reflect.DeepEqual(got, want.ProcedureDriftSeverities), "ProcedureDriftSeverities diverged: got %v, want %v", got, want.ProcedureDriftSeverities)
	}

	if want.DvcqgSourceURLPrefix != "" {
		rep.check(doslaw.DvcqgSourceURLPrefix == want.DvcqgSourceURLPrefix, "DvcqgSourceURLPrefix = %q, want %q", doslaw.DvcqgSourceURLPrefix, want.DvcqgSourceURLPrefix)
	}

	if len(want.ProcedureMCPToolNames) > 0 {
		rep.check(reflect.DeepEqual(doslaw.ProcedureMCPToolNames, want.ProcedureMCPToolNames), "ProcedureMCPToolNames diverged: got %v, want %v", doslaw.ProcedureMCPToolNames, want.ProcedureMCPToolNames)
	}
}

func verifyURIs(rep *reporter, vectors []uriVector) int {
	checked := 0
	for _, vec := range vectors {
		checked++
		gotCanonical := doslaw.IsValidCanonicalURI(vec.URI)
		rep.check(gotCanonical == vec.ValidCanonical, "IsValidCanonicalURI(%q) = %v, want %v", vec.URI, gotCanonical, vec.ValidCanonical)

		gotDocument := doslaw.IsValidDocumentURI(vec.URI)
		rep.check(gotDocument == vec.ValidDocument, "IsValidDocumentURI(%q) = %v, want %v", vec.URI, gotDocument, vec.ValidDocument)

		parsed, err := doslaw.ParseCanonicalURI(vec.URI)
		if !vec.ValidCanonical {
			rep.check(err != nil && parsed == nil, "ParseCanonicalURI(%q) expected error, got parsed=%+v err=%v", vec.URI, parsed, err)
			continue
		}

		rep.check(err == nil && parsed != nil, "ParseCanonicalURI(%q) unexpected error: %v", vec.URI, err)
		if parsed == nil {
			continue
		}

		rep.check(parsed.IsDocumentURI == vec.ValidDocument, "ParseCanonicalURI(%q).IsDocumentURI = %v, want %v", vec.URI, parsed.IsDocumentURI, vec.ValidDocument)
		if vec.ExpectedCountry != "" {
			rep.check(parsed.Country == vec.ExpectedCountry, "ParseCanonicalURI(%q).Country = %q, want %q", vec.URI, parsed.Country, vec.ExpectedCountry)
		}
		if vec.ExpectedDocType != "" {
			rep.check(string(parsed.DocType) == vec.ExpectedDocType, "ParseCanonicalURI(%q).DocType = %q, want %q", vec.URI, parsed.DocType, vec.ExpectedDocType)
		}
		if vec.ExpectedYear != 0 {
			rep.check(parsed.Year == vec.ExpectedYear, "ParseCanonicalURI(%q).Year = %d, want %d", vec.URI, parsed.Year, vec.ExpectedYear)
		}
		if vec.ExpectedNormalizedNumber != "" {
			rep.check(parsed.NormalizedNumber == vec.ExpectedNormalizedNumber, "ParseCanonicalURI(%q).NormalizedNumber = %q, want %q", vec.URI, parsed.NormalizedNumber, vec.ExpectedNormalizedNumber)
		}
		if vec.ExpectedDocURI != "" {
			rep.check(parsed.DocURI == vec.ExpectedDocURI, "ParseCanonicalURI(%q).DocURI = %q, want %q", vec.URI, parsed.DocURI, vec.ExpectedDocURI)
		}
		if vec.ExpectedNodeType != "" {
			rep.check(string(parsed.NodeType) == vec.ExpectedNodeType, "ParseCanonicalURI(%q).NodeType = %q, want %q", vec.URI, parsed.NodeType, vec.ExpectedNodeType)
		}
		if vec.ExpectedSegments != nil {
			if len(vec.ExpectedSegments) == 0 {
				rep.check(len(parsed.Segments) == 0, "ParseCanonicalURI(%q).Segments expected empty, got %+v", vec.URI, parsed.Segments)
			} else {
				rep.check(reflect.DeepEqual(parsed.Segments, vec.ExpectedSegments), "ParseCanonicalURI(%q).Segments = %+v, want %+v", vec.URI, parsed.Segments, vec.ExpectedSegments)
			}
		}

		extractedDocURI, extractErr := doslaw.ExtractDocumentURI(parsed.Raw)
		rep.check(extractErr == nil && extractedDocURI == parsed.DocURI, "ExtractDocumentURI(%q) = (%q, %v), want (%q, nil)", parsed.Raw, extractedDocURI, extractErr, parsed.DocURI)
	}
	verifyConsolidatedDocRefs(rep)
	return checked
}

func verifyConsolidatedDocRefs(rep *reporter) {
	vbhnVectors := []struct {
		docURI    string
		docNumber string
		want      bool
	}{
		{"vn/vbhn/2025/01-vbhn-vpqh", "", true},
		{"VN/VBHN/2025/01-vbhn-vpqh", "", true},
		{"vn/vbhn/2025/01-vbhn-vpqh/art-10/cl-2", "", true},
		{"", "01/VBHN-VPQH", true},
		{"", "12/vbhn-btc", true},
		{"", "VBHN 05/2025", true},
		{"", "01/2025/VBHN", true},
		{"vn/nd/2020/123-nd-cp", "01/VBHN-BTC", true},
		{"", "", false},
		{"vn/nd/2020/123-nd-cp", "123/2020/NĐ-CP", false},
		{"vn/luat/2019/38-2019-qh14", "38/2019/QH14", false},
		{"vn/nd/2020/123-nd-cp", "01/VBHNA-VPQH", false},
		{"vn/nd/2020/123-nd-cp", "01/XVBHN-VPQH", false},
		{"vn/nd/2020/123-nd-cp", "01/VBHN_VPQH", false},
	}
	for _, vec := range vbhnVectors {
		got := doslaw.IsConsolidatedLegalDocRef(vec.docURI, vec.docNumber)
		rep.check(got == vec.want, "IsConsolidatedLegalDocRef(%q, %q) = %v, want %v", vec.docURI, vec.docNumber, got, vec.want)
	}
}

func toHTTPHeader(m map[string]string) http.Header {
	h := make(http.Header, len(m))
	for k, v := range m {
		h.Set(k, v)
	}
	return h
}

func flattenHeaders(h http.Header) map[string]string {
	out := make(map[string]string, len(h))
	for k, vals := range h {
		if len(vals) > 0 {
			out[k] = vals[0]
		}
	}
	return out
}

func assertWebhookErrorCode(rep *reporter, err error, wantCode doslaw.LawErrorCode, contextLabel string) {
	var verErr *doslaw.WebhookVerificationError
	ok := errors.As(err, &verErr)
	rep.check(ok && verErr != nil && verErr.Code == wantCode, "%s: expected WebhookVerificationError code=%s, got err=%v", contextLabel, wantCode, err)
}

func verifyHMAC(rep *reporter, vectors []hmacVectorInput, webhookEvents []json.RawMessage) []hmacVectorOutput {
	results := make([]hmacVectorOutput, 0, len(vectors))

	for _, vec := range vectors {
		rawBody := []byte(vec.RawBody)
		signed, err := doslaw.SignWebhookPayload(vec.Secret, rawBody, doslaw.SignWebhookOptions{
			TimestampSec: vec.TimestampSec,
			DeliveryID:   vec.DeliveryID,
		})
		rep.check(err == nil && signed != nil, "SignWebhookPayload(%s) failed: %v", vec.Name, err)
		if signed == nil {
			continue
		}

		rep.check(signed.Signature == vec.ExpectedSignature, "SignWebhookPayload(%s) signature = %s, want %s", vec.Name, signed.Signature, vec.ExpectedSignature)

		withinWindow := doslaw.VerifyWebhookOptions{Now: time.Unix(vec.TimestampSec+5, 0)}

		selfRes, err := doslaw.VerifyWebhookSignature(vec.Secret, rawBody, signed.Headers, withinWindow)
		rep.check(err == nil && selfRes != nil && selfRes.Valid && selfRes.DeliveryID == vec.DeliveryID && selfRes.Timestamp == vec.TimestampSec, "Go self-verify(%s) failed: res=%+v err=%v", vec.Name, selfRes, err)

		if len(vec.TSHeaders) > 0 {
			tsRes, err := doslaw.VerifyWebhookSignature(vec.Secret, rawBody, toHTTPHeader(vec.TSHeaders), withinWindow)
			rep.check(err == nil && tsRes != nil && tsRes.Valid && tsRes.DeliveryID == vec.DeliveryID, "TS->Go verify(%s) failed: res=%+v err=%v", vec.Name, tsRes, err)
		}
		if len(vec.PYHeaders) > 0 {
			pyRes, err := doslaw.VerifyWebhookSignature(vec.Secret, rawBody, toHTTPHeader(vec.PYHeaders), withinWindow)
			rep.check(err == nil && pyRes != nil && pyRes.Valid && pyRes.DeliveryID == vec.DeliveryID, "Py->Go verify(%s) failed: res=%+v err=%v", vec.Name, pyRes, err)
		}

		// Replay-window rejection (both past and future outside ±300s tolerance)
		_, pastErr := doslaw.VerifyWebhookSignature(vec.Secret, rawBody, signed.Headers, doslaw.VerifyWebhookOptions{
			Now: time.Unix(vec.TimestampSec+301, 0),
		})
		assertWebhookErrorCode(rep, pastErr, doslaw.ErrCodeWebhookReplayExpired, fmt.Sprintf("replay past expired (%s)", vec.Name))

		_, futureErr := doslaw.VerifyWebhookSignature(vec.Secret, rawBody, signed.Headers, doslaw.VerifyWebhookOptions{
			Now: time.Unix(vec.TimestampSec-301, 0),
		})
		assertWebhookErrorCode(rep, futureErr, doslaw.ErrCodeWebhookReplayExpired, fmt.Sprintf("replay future expired (%s)", vec.Name))

		// Wrong secret rejection
		_, wrongSecretErr := doslaw.VerifyWebhookSignature(vec.Secret+"_wrong", rawBody, signed.Headers, doslaw.VerifyWebhookOptions{
			Now: time.Unix(vec.TimestampSec, 0),
		})
		assertWebhookErrorCode(rep, wrongSecretErr, doslaw.ErrCodeWebhookSignatureInvalid, fmt.Sprintf("wrong secret (%s)", vec.Name))

		// Tampered body rejection
		tamperedBody := append(append([]byte(nil), rawBody...), ' ')
		_, tamperedErr := doslaw.VerifyWebhookSignature(vec.Secret, tamperedBody, signed.Headers, doslaw.VerifyWebhookOptions{
			Now: time.Unix(vec.TimestampSec, 0),
		})
		assertWebhookErrorCode(rep, tamperedErr, doslaw.ErrCodeWebhookSignatureInvalid, fmt.Sprintf("tampered body (%s)", vec.Name))

		// Duplicate header rejection
		dupHeaders := signed.Headers.Clone()
		dupHeaders.Add(doslaw.HeaderWebhookTimestamp, strconv.FormatInt(vec.TimestampSec, 10))
		_, dupErr := doslaw.VerifyWebhookSignature(vec.Secret, rawBody, dupHeaders, doslaw.VerifyWebhookOptions{
			Now: time.Unix(vec.TimestampSec, 0),
		})
		assertWebhookErrorCode(rep, dupErr, doslaw.ErrCodeWebhookSignatureInvalid, fmt.Sprintf("duplicate header (%s)", vec.Name))

		results = append(results, hmacVectorOutput{
			Name:      vec.Name,
			Signature: signed.Signature,
			Headers:   flattenHeaders(signed.Headers),
		})
	}

	for i, raw := range webhookEvents {
		ev, err := doslaw.ParseWebhookEvent(raw)
		rep.check(err == nil && ev != nil && ev.EventType != "" && ev.DeliveryID != "", "ParseWebhookEvent[%d] failed: ev=%+v err=%v", i, ev, err)
	}

	return results
}

func strPtr(s string) *string {
	return &s
}

func verifyTaxCodes(rep *reporter) {
	validCases := []struct {
		code string
		kind string
	}{
		{"0100109106", "enterprise"},
		{"0100109106-001", "branch"},
		{"001099012345", "household"},
	}
	for _, tc := range validCases {
		rep.check(doslaw.IsValidTaxCode(tc.code), "IsValidTaxCode(%q) = false, want true", tc.code)
		gotKind, err := doslaw.ClassifyTaxCodeKind(tc.code)
		rep.check(err == nil && gotKind == tc.kind, "ClassifyTaxCodeKind(%q) = (%q, %v), want (%q, nil)", tc.code, gotKind, err, tc.kind)
	}
	invalidCases := []string{
		"",
		"010010910",
		"01001091061",
		"0100109106-01",
		" 0100109106 ",
		"０１００１０９１０６",
		"010010910A",
	}
	for _, bad := range invalidCases {
		rep.check(!doslaw.IsValidTaxCode(bad), "IsValidTaxCode(%q) = true, want false", bad)
		_, err := doslaw.ClassifyTaxCodeKind(bad)
		rep.check(err != nil, "ClassifyTaxCodeKind(%q) expected error, got nil", bad)
	}
}

func verifyREST(rep *reporter, baseURL, apiKey string, enableBusinessRisk, enableRegulatoryImpact, enableCaseLaw, enableTemplates, enableCuratedDocx, enableCatalogQuery, enableHsTariff, enableProcedures bool) []string {
	if err := requireLoopbackEndpoint(baseURL, "REST"); err != nil {
		rep.check(false, "%v", err)
		return nil
	}
	transport := &recordingTransport{base: http.DefaultTransport}
	client, err := doslaw.NewClient(
		apiKey,
		doslaw.WithBaseURL(baseURL),
		doslaw.WithHTTPClient(newLoopbackHTTPClient(transport)),
		doslaw.WithMaxRetries(0),
	)
	rep.check(err == nil && client != nil, "doslaw.NewClient failed: %v", err)
	if client == nil {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	// 1. BrowseCatalog -> GET /catalog
	cat, err := client.BrowseCatalog(ctx, &doslaw.BrowseCatalogRequest{
		Domain:   "tax",
		DocType:  doslaw.CatalogDocTypeNghiDinh,
		AsOfDate: "2026-12-12",
		Status:   doslaw.EffectivenessStatusEffective,
		Issuer:   "Chính phủ",
		Year:     2020,
		Sort:     doslaw.BrowseCatalogSortEffectiveDesc,
		Page:     1,
		Limit:    20,
		Scope:    doslaw.JurisdictionScopeAll,
		Province: "ho-chi-minh",
	})
	rep.check(err == nil && cat != nil && len(cat.Items) == 3 && cat.Facets.TotalDocuments == 3 && len(cat.Facets.CountsByScope) == 2, "BrowseCatalog failed: cat=%+v err=%v", cat, err)

	// 2. SearchLaws -> POST /search
	pack, err := client.SearchLaws(ctx, &doslaw.SearchLawsRequest{
		Query:    "hóa đơn điện tử",
		Domains:  []string{"tax", "einvoice"},
		AsOfDate: "2025-12-31",
		MinTier:  doslaw.QualityTierGold,
		Limit:    10,
		Scope:    doslaw.JurisdictionScopeAll,
		Province: "ha-noi",
		DocType:  doslaw.CatalogDocTypeND,
		Status:   doslaw.EffectivenessStatusEffective,
		Issuer:   "Chính phủ",
		Year:     2020,
		SearchIn: doslaw.SearchInScopeContent,
	})
	rep.check(err == nil && pack != nil && pack.Confidence == doslaw.ConfidenceHigh && len(pack.Evidence) == 3 && len(pack.Evidence[0].Highlights) == 2, "SearchLaws failed: pack=%+v err=%v", pack, err)

	// 3. GetArticle -> GET /article
	art, err := client.GetArticle(ctx, &doslaw.GetArticleRequest{
		NodeURI:  "vn/nd/2020/123-nd-cp/art-10/cl-2",
		AsOfDate: "2025-12-31",
	})
	rep.check(err == nil && art != nil && len(art.Breadcrumbs) == 1 && len(art.EvidencePack.Evidence) == 1, "GetArticle failed: art=%+v err=%v", art, err)

	// 4. GetLawAsOf -> GET /as-of
	asOf, err := client.GetLawAsOf(ctx, &doslaw.GetLawAsOfRequest{
		DocURI:   "vn/nd/2020/123-nd-cp",
		AsOfDate: "2025-12-31",
		Locale:   doslaw.LegalLocaleEN,
	})
	rep.check(err == nil && asOf != nil && asOf.DocURI == "vn/nd/2020/123-nd-cp" && asOf.ConsolidationType == doslaw.ConsolidationSynthesized && len(asOf.EvidencePack.Evidence) == 1, "GetLawAsOf failed: asOf=%+v err=%v", asOf, err)

	// 5. CheckEffectiveness -> POST /effectiveness
	eff, err := client.CheckEffectiveness(ctx, &doslaw.CheckEffectivenessRequest{
		DocURIOrNodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
		AsOfDate:        "2025-12-31",
	})
	rep.check(err == nil && eff != nil && eff.EffectivenessStatus == doslaw.EffectivenessStatusEffective && len(eff.ModifyingEdges) == 1, "CheckEffectiveness failed: eff=%+v err=%v", eff, err)

	// 6. CompareVersions -> POST /compare
	cmp, err := client.CompareVersions(ctx, &doslaw.CompareVersionsRequest{
		NodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
		DateA:   "2025-01-01",
		DateB:   "2026-07-01",
	})
	rep.check(err == nil && cmp != nil && cmp.Changed && len(cmp.DiffHunks) == 1 && cmp.DiffHunks[0].Op == doslaw.DiffOpReplace, "CompareVersions failed: cmp=%+v err=%v", cmp, err)

	// 7. GetRelatedLaws -> POST /related
	rel, err := client.GetRelatedLaws(ctx, &doslaw.GetRelatedLawsRequest{
		DocURI:        "vn/nd/2020/123-nd-cp",
		RelationTypes: []doslaw.CoreRelationType{doslaw.CoreRelationGuides, doslaw.CoreRelationAmends},
		Depth:         2,
	})
	rep.check(err == nil && rel != nil && rel.RootDocURI == "vn/nd/2020/123-nd-cp" && rel.Depth == 2 && len(rel.Edges) == 1, "GetRelatedLaws failed: rel=%+v err=%v", rel, err)

	// 8. GetRecentChanges -> POST /recent-changes
	chg, err := client.GetRecentChanges(ctx, &doslaw.GetRecentChangesRequest{
		SinceDate:   "2026-01-01",
		Domains:     []string{"tax"},
		ImpactLevel: doslaw.ImpactLevelHigh,
	})
	rep.check(err == nil && chg != nil && chg.SinceDate == "2026-01-01" && len(chg.Changes) == 1 && chg.Changes[0].ChangeType == doslaw.RecentChangeAmended, "GetRecentChanges failed: chg=%+v err=%v", chg, err)

	// 9. GetWikiTopic -> POST /wiki/topics
	wikiPost, err := client.GetWikiTopic(ctx, &doslaw.GetWikiTopicRequest{
		SlugOrQuery: "hoa-don-dien-tu",
	})
	rep.check(err == nil && wikiPost != nil && wikiPost.Slug == "hoa-don-dien-tu" && wikiPost.VerificationStatus == doslaw.WikiStatusVerified, "GetWikiTopic failed: wiki=%+v err=%v", wikiPost, err)

	// 10. GetWikiTopicBySlug -> GET /wiki/topics/{slug}
	wikiGet, err := client.GetWikiTopicBySlug(ctx, "hoa-don-dien-tu", &doslaw.GetWikiTopicBySlugOptions{
		IncludeStale: true,
	})
	rep.check(err == nil && wikiGet != nil && wikiGet.Slug == "hoa-don-dien-tu" && wikiGet.PageID != "", "GetWikiTopicBySlug failed: wiki=%+v err=%v", wikiGet, err)

	// 11. VerifyCitation -> POST /citations/verify
	ver, err := client.VerifyCitation(ctx, &doslaw.VerifyCitationRequest{
		ClaimText:      "Hóa đơn điện tử từ máy tính tiền",
		CitedDocNumber: "123/2020/ND-CP",
		CitedArticle:   "Điều 10",
		AsOfDate:       "2025-12-31",
	})
	rep.check(err == nil && ver != nil && ver.Verdict == doslaw.CitationVerdictSupported && ver.CitationExists && ver.EffectiveOnDate != nil && *ver.EffectiveOnDate, "VerifyCitation failed: ver=%+v err=%v", ver, err)

	// 12. CheckObligations -> POST /compliance/obligations
	obl, err := client.CheckObligations(ctx, &doslaw.CheckObligationsRequest{
		EntityProfile: &doslaw.EntityProfile{
			EntityType: doslaw.EntityTypeSME,
			TaxMethod:  doslaw.TaxMethodDeduction,
		},
		PeriodYM: "2026-07",
	})
	rep.check(err == nil && obl != nil && obl.PeriodYM == "2026-07" && len(obl.Obligations) == 1 && obl.Obligations[0].Status == "human_approved", "CheckObligations failed: obl=%+v err=%v", obl, err)

	// 13. SubscribeChanges -> POST /watch/subscriptions
	sub, err := client.SubscribeChanges(ctx, &doslaw.SubscribeChangesRequest{
		Domains:    []string{"tax"},
		DocURIs:    []string{"vn/nd/2020/123-nd-cp"},
		WebhookURL: strPtr("https://example.com/hook"),
	})
	rep.check(err == nil && sub != nil && sub.SubscriptionID != "" && sub.WebhookURLHost != nil && *sub.WebhookURLHost == "example.com" && sub.SigningSecretOnce != nil && *sub.SigningSecretOnce != "", "SubscribeChanges failed: sub=%+v err=%v", sub, err)

	// 14. ListWatchSubscriptions -> GET /watch/subscriptions
	subs, err := client.ListWatchSubscriptions(ctx)
	rep.check(err == nil && subs != nil && len(subs.Subscriptions) == 1 && subs.Subscriptions[0].WebhookURLHost != nil && *subs.Subscriptions[0].WebhookURLHost == "example.com", "ListWatchSubscriptions failed: subs=%+v err=%v", subs, err)

	// 15. DeleteWatchSubscription -> DELETE /watch/subscriptions/{id}
	delSub, err := client.DeleteWatchSubscription(ctx, "01950000-0000-7000-8000-000000000010")
	rep.check(err == nil && delSub != nil && delSub.Deleted, "DeleteWatchSubscription failed: del=%+v err=%v", delSub, err)

	// 16. SubmitFeedback -> POST /feedback
	fb, err := client.SubmitFeedback(ctx, &doslaw.SubmitFeedbackRequest{
		Category:         doslaw.FeedbackCategoryTextError,
		Summary:          "Clause 2 wording differs from official gazette PDF.",
		NodeURI:          "vn/nd/2020/123-nd-cp/art-10/cl-2",
		PractitionerRole: doslaw.PractitionerAccountant,
	})
	rep.check(err == nil && fb != nil && fb.TicketID != "" && fb.Status == "queued_for_review" && !fb.PreviewMode, "SubmitFeedback failed: fb=%+v err=%v", fb, err)

	// 17. ListAnnotations -> GET /annotations
	anns, err := client.ListAnnotations(ctx)
	rep.check(err == nil && len(anns) == 1 && anns[0].Kind == doslaw.AnnotationKindBookmark && anns[0].NodeURI == "vn/nd/2020/123-nd-cp/art-10", "ListAnnotations failed: anns=%+v err=%v", anns, err)

	// 18. CreateAnnotation -> POST /annotations
	ann, err := client.CreateAnnotation(ctx, &doslaw.CreateAnnotationRequest{
		Kind:     doslaw.AnnotationKindBookmark,
		NodeURI:  "vn/nd/2020/123-nd-cp/art-10",
		Title:    "E-invoice",
		NoteBody: "Key provision",
	})
	rep.check(err == nil && ann != nil && ann.ID != "" && ann.Title == "E-invoice" && ann.NoteBody == "Key provision", "CreateAnnotation failed: ann=%+v err=%v", ann, err)

	// 19. DeleteAnnotation -> DELETE /annotations/{id}
	delAnn, err := client.DeleteAnnotation(ctx, "01950000-0000-7000-8000-000000000020")
	rep.check(err == nil && delAnn != nil && delAnn.Deleted, "DeleteAnnotation failed: del=%+v err=%v", delAnn, err)

	expectedRoutes := []struct {
		method  string
		path    string
		hasBody bool
	}{
		{http.MethodGet, "/v1/law/catalog", false},
		{http.MethodPost, "/v1/law/search", true},
		{http.MethodGet, "/v1/law/article", false},
		{http.MethodGet, "/v1/law/as-of", false},
		{http.MethodPost, "/v1/law/effectiveness", true},
		{http.MethodPost, "/v1/law/compare", true},
		{http.MethodPost, "/v1/law/related", true},
		{http.MethodPost, "/v1/law/recent-changes", true},
		{http.MethodPost, "/v1/law/wiki/topics", true},
		{http.MethodGet, "/v1/law/wiki/topics/hoa-don-dien-tu", false},
		{http.MethodPost, "/v1/law/citations/verify", true},
		{http.MethodPost, "/v1/law/compliance/obligations", true},
		{http.MethodPost, "/v1/law/watch/subscriptions", true},
		{http.MethodGet, "/v1/law/watch/subscriptions", false},
		{http.MethodDelete, "/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010", false},
		{http.MethodPost, "/v1/law/feedback", true},
		{http.MethodGet, "/v1/law/annotations", false},
		{http.MethodPost, "/v1/law/annotations", true},
		{http.MethodDelete, "/v1/law/annotations/01950000-0000-7000-8000-000000000020", false},
	}

	if enableBusinessRisk {
		verifyTaxCodes(rep)

		// 20. GetEntitlements -> GET /entitlements
		ent, err := client.GetEntitlements(ctx)
		rep.check(err == nil && ent != nil && ent.Tier != "" && ent.WatchlistMaxMSTs >= 5, "GetEntitlements failed: ent=%+v err=%v", ent, err)

		// 21. CheckBusinessRisk -> POST /risk/lookup (JSON body, never query string)
		risk, err := client.CheckBusinessRisk(ctx, &doslaw.CheckBusinessRiskRequest{
			TaxCode:           "0100109106",
			IncludeIndustries: true,
		})
		rep.check(err == nil && risk != nil && risk.TaxCode == "0100109106" && risk.OverallStatus != "", "CheckBusinessRisk failed: risk=%+v err=%v", risk, err)

		// 22. CheckInvoiceVendorRisk -> POST /risk/invoice-check
		inv, err := client.CheckInvoiceVendorRisk(ctx, &doslaw.CheckInvoiceVendorRiskRequest{
			TaxCode:     "0100109106",
			InvoiceDate: "2026-07-01",
		})
		rep.check(err == nil && inv != nil && inv.TaxCode == "0100109106" && inv.TemporalVerdict != "", "CheckInvoiceVendorRisk failed: inv=%+v err=%v", inv, err)

		// 23. ListMstWatchlist -> GET /risk/watchlist
		wl, err := client.ListMstWatchlist(ctx, &doslaw.ListMstWatchlistQuery{Limit: 50, Offset: 0})
		rep.check(err == nil && wl != nil && wl.WatchlistMaxMSTs >= 5, "ListMstWatchlist failed: wl=%+v err=%v", wl, err)

		// 24. AddMstWatchlist -> POST /risk/watchlist
		added, err := client.AddMstWatchlist(ctx, &doslaw.AddMstWatchlistRequest{
			Items: []doslaw.AddMstWatchlistItemInput{
				{TaxCode: "0100109106", Label: strPtr("Supplier A")},
			},
		})
		rep.check(err == nil && added != nil && added.SubscriptionID != "", "AddMstWatchlist failed: added=%+v err=%v", added, err)

		// 25. DeleteMstWatchlistItem -> DELETE /risk/watchlist/{id}
		delWL, err := client.DeleteMstWatchlistItem(ctx, "01950000-0000-7000-8000-000000000030")
		rep.check(err == nil && delWL != nil && delWL.Deleted, "DeleteMstWatchlistItem failed: del=%+v err=%v", delWL, err)

		// 26. CreateBusinessRiskCorrection -> POST /risk/corrections
		corr, err := client.CreateBusinessRiskCorrection(ctx, &doslaw.CreateBusinessRiskCorrectionRequest{
			TaxCode:      "0100109106",
			EvidenceNote: "Official reinstatement notice verified.",
		})
		rep.check(err == nil && corr != nil && corr.RequestID != "" && corr.TaxCode == "0100109106", "CreateBusinessRiskCorrection failed: corr=%+v err=%v", corr, err)

		expectedRoutes = append(expectedRoutes,
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/entitlements", false},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodPost, "/v1/law/risk/lookup", true},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodPost, "/v1/law/risk/invoice-check", true},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/risk/watchlist", false},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodPost, "/v1/law/risk/watchlist", true},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodDelete, "/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000030", false},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodPost, "/v1/law/risk/corrections", true},
		)
	}

	if enableRegulatoryImpact {
		impact, err := client.AssessRegulatoryImpact(ctx, &doslaw.AssessRegulatoryImpactRequest{
			NodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
			DateA:   "2025-01-01",
			DateB:   "2026-07-01",
			EntityProfile: &doslaw.EntityProfile{
				EntityType: doslaw.EntityTypeSME,
				TaxMethod:  doslaw.TaxMethodDeduction,
			},
			Domains: []string{"tax"},
		})
		rep.check(err == nil && impact != nil && impact.TargetURI != "" && impact.ImpactLevel != "" && impact.HumanReviewRequired, "AssessRegulatoryImpact failed: impact=%+v err=%v", impact, err)
		if impact != nil {
			if impact.ImpactBasis != "" {
				validBasis := impact.ImpactBasis == doslaw.RegulatoryImpactBasisMappedObligations ||
					impact.ImpactBasis == doslaw.RegulatoryImpactBasisUnmappedTextChange ||
					impact.ImpactBasis == doslaw.RegulatoryImpactBasisNoChange
				rep.check(validBasis, "AssessRegulatoryImpact invalid impact_basis=%q", impact.ImpactBasis)
			}
			for idx, act := range impact.DiffSummary.OperativeAmendingActs {
				rep.check(act.DocURI != "" && act.RelationType != "", "AssessRegulatoryImpact operative_amending_acts[%d] missing required fields: %+v", idx, act)
			}
			if impact.DiffSummary.ConsolidatedSourceDocURI != nil && *impact.DiffSummary.ConsolidatedSourceDocURI != "" {
				rep.check(doslaw.IsValidCanonicalURI(*impact.DiffSummary.ConsolidatedSourceDocURI), "AssessRegulatoryImpact invalid consolidated_source_doc_uri=%q", *impact.DiffSummary.ConsolidatedSourceDocURI)
			}
		}

		expectedRoutes = append(expectedRoutes, struct {
			method  string
			path    string
			hasBody bool
		}{http.MethodPost, "/v1/law/compliance/impact", true})
	}

	if enableCaseLaw {
		verifyCaseLawSlugs(rep)

		caseLawSearch, err := client.SearchCaseLawPrecedents(ctx, &doslaw.CaseLawSearchInput{
			Domain: doslaw.CaseLawDomainDanSu,
			Status: doslaw.CaseLawStatusActive,
			Year:   2016,
			Page:   1,
			Limit:  10,
		})
		rep.check(err == nil && caseLawSearch != nil && caseLawSearch.Total >= 0 && caseLawSearch.Page >= 1 && caseLawSearch.Limit >= 1, "SearchCaseLawPrecedents failed: res=%+v err=%v", caseLawSearch, err)
		if caseLawSearch != nil {
			for idx, item := range caseLawSearch.Items {
				rep.check(doslaw.IsValidCaseLawSlug(item.Slug), "SearchCaseLawPrecedents items[%d] invalid slug=%q", idx, item.Slug)
				rep.check(strings.HasPrefix(item.SourceURL, doslaw.AnleSourceURLPrefix), "SearchCaseLawPrecedents items[%d] source_url=%q missing prefix %q", idx, item.SourceURL, doslaw.AnleSourceURLPrefix)
			}
		}

		caseLawDetail, err := client.GetCaseLawPrecedent(ctx, "an-le-so-01-2016-al")
		rep.check(err == nil && caseLawDetail != nil && doslaw.IsValidCaseLawSlug(caseLawDetail.Slug) && strings.HasPrefix(caseLawDetail.SourceURL, doslaw.AnleSourceURLPrefix), "GetCaseLawPrecedent failed: detail=%+v err=%v", caseLawDetail, err)

		expectedRoutes = append(expectedRoutes,
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/case-law", false},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/case-law/an-le-so-01-2016-al", false},
		)
	}

	if enableTemplates {
		verifyTemplateHelpers(rep)

		tplList, err := client.ListTemplates(ctx, &doslaw.ListTemplatesInput{
			SourceType: doslaw.TemplateSourceFilterProcedure,
			Status:     doslaw.TemplateStatusFilterValid,
			Page:       1,
			Limit:      10,
		})
		rep.check(err == nil && tplList != nil && tplList.Pagination.Page >= 1 && tplList.Pagination.Limit >= 1, "ListTemplates failed: res=%+v err=%v", tplList, err)
		if tplList != nil {
			for idx, item := range tplList.Items {
				rep.check(doslaw.IsValidTemplateID(item.ID), "ListTemplates items[%d] invalid id=%q", idx, item.ID)
				if item.DownloadURL != nil && *item.DownloadURL != "" {
					rep.check(doslaw.SanitizeOfficialGovDownloadURL(*item.DownloadURL) != "", "ListTemplates items[%d] invalid download_url=%q", idx, *item.DownloadURL)
				}
			}
		}

		tplDetail, err := client.GetTemplateByID(ctx, "proc:1.000123-mau-01", &doslaw.GetTemplateOptions{AsOfDate: "2026-12-20"})
		rep.check(err == nil && tplDetail != nil && doslaw.IsValidTemplateID(tplDetail.ID), "GetTemplateByID failed: detail=%+v err=%v", tplDetail, err)
		if tplDetail != nil && tplDetail.DownloadURL != nil && *tplDetail.DownloadURL != "" {
			rep.check(doslaw.SanitizeOfficialGovDownloadURL(*tplDetail.DownloadURL) != "", "GetTemplateByID invalid download_url=%q", *tplDetail.DownloadURL)
		}

		expectedRoutes = append(expectedRoutes,
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/templates", false},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/templates/proc:1.000123-mau-01", false},
		)
	}

	if enableCuratedDocx {
		verifyCuratedTemplateHelpers(rep)

		docx, err := client.DownloadTemplateDocx(ctx, "curated:hdld-khong-xac-dinh-thoi-han")
		rep.check(
			err == nil &&
				docx != nil &&
				len(docx.Data) >= 4 &&
				bytes.HasPrefix(docx.Data, []byte{'P', 'K', 0x03, 0x04}) &&
				strings.Contains(strings.ToLower(docx.ContentType), "wordprocessingml.document"),
			"DownloadTemplateDocx failed: docx=%+v err=%v", docx, err,
		)

		expectedRoutes = append(expectedRoutes, struct {
			method  string
			path    string
			hasBody bool
		}{http.MethodGet, "/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx", false})
	}

	catalogQueryIdx := -1
	if enableCatalogQuery {
		rep.check(doslaw.CatalogQueryMaxLength == 160, "CatalogQueryMaxLength = %d, want 160", doslaw.CatalogQueryMaxLength)
		_, overErr := client.BrowseCatalog(ctx, &doslaw.BrowseCatalogRequest{Q: strings.Repeat("đ", doslaw.CatalogQueryMaxLength+1)})
		rep.check(overErr != nil, "BrowseCatalog expected client-side error for q > %d runes", doslaw.CatalogQueryMaxLength)

		catalogQueryIdx = len(expectedRoutes)
		catQ, err := client.BrowseCatalog(ctx, &doslaw.BrowseCatalogRequest{
			Q:      "  hóa đơn điện tử  ",
			Domain: "tax",
			Page:   1,
			Limit:  20,
		})
		rep.check(err == nil && catQ != nil, "BrowseCatalog(q) failed: cat=%+v err=%v", catQ, err)

		expectedRoutes = append(expectedRoutes, struct {
			method  string
			path    string
			hasBody bool
		}{http.MethodGet, "/v1/law/catalog", false})
	}

	if enableHsTariff {
		verifyHsTariffHelpers(rep)

		hsSearch, err := client.SearchHsCodes(ctx, &doslaw.HsCodeSearchParams{
			Q:       "máy vi tính",
			Chapter: "84",
			Level:   8,
			Regime:  doslaw.HSTariffRegimeEVFTA,
			AsOf:    "2026-12-21",
			Page:    1,
			Limit:   10,
		})
		rep.check(err == nil && hsSearch != nil && hsSearch.Page >= 1 && hsSearch.Limit >= 1, "SearchHsCodes failed: res=%+v err=%v", hsSearch, err)
		if hsSearch != nil {
			for idx, item := range hsSearch.Items {
				rep.check(doslaw.IsValidHsCode(item.Code), "SearchHsCodes items[%d] invalid code=%q", idx, item.Code)
				rep.check(doslaw.IsValidHsChapter(item.Chapter), "SearchHsCodes items[%d] invalid chapter=%q", idx, item.Chapter)
				if item.SourceURL != nil && *item.SourceURL != "" {
					rep.check(doslaw.IsSafeHsSourceURL(*item.SourceURL), "SearchHsCodes items[%d] unsafe source_url=%q", idx, *item.SourceURL)
				}
			}
		}

		hsDetail, err := client.GetHsCodeDetail(ctx, "8471.30.20", &doslaw.HsCodeDetailOptions{
			Regime: doslaw.HSTariffRegimeEVFTA,
			AsOf:   "2026-12-21",
		})
		rep.check(err == nil && hsDetail != nil && doslaw.IsValidHsCode(hsDetail.Code), "GetHsCodeDetail failed: detail=%+v err=%v", hsDetail, err)
		if hsDetail != nil && hsDetail.SourceURL != nil && *hsDetail.SourceURL != "" {
			rep.check(doslaw.IsSafeHsSourceURL(*hsDetail.SourceURL), "GetHsCodeDetail unsafe source_url=%q", *hsDetail.SourceURL)
		}

		exRate := 25400.0
		hsCalc, err := client.CalculateHsTariff(ctx, &doslaw.HsTariffCalculateRequest{
			HsCode:          "8471.30.20",
			CifValue:        10000,
			Currency:        doslaw.HSTariffCurrencyUSD,
			ExchangeRateVND: &exRate,
			Regime:          doslaw.HSTariffRegimeEVFTA,
			AsOf:            "2026-12-21",
		})
		rep.check(err == nil && hsCalc != nil && doslaw.IsValidHsCode(hsCalc.HsCode) && hsCalc.LandedCostVND >= 0, "CalculateHsTariff failed: res=%+v err=%v", hsCalc, err)

		expectedRoutes = append(expectedRoutes,
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/hs-codes", false},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/hs-codes/84713020", false},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodPost, "/v1/law/hs-codes/calculate", true},
		)
	}

	if enableProcedures {
		verifyProcedureHelpers(rep)

		fullProc := true
		procSearch, err := client.SearchProcedures(ctx, &doslaw.ProcedureSearchParams{
			Q:           "hóa đơn điện tử",
			Level:       doslaw.ProcedureLevelMinistry,
			AgencyCode:  "G12",
			FullProcess: &fullProc,
			Page:        1,
			PageSize:    10,
		})
		rep.check(err == nil && procSearch != nil && len(procSearch.Items) >= 1 && doslaw.IsValidProcedureCodeOrSlug(procSearch.Items[0].ProcedureCode), "SearchProcedures failed: res=%+v err=%v", procSearch, err)
		if procSearch != nil && len(procSearch.Items) >= 1 {
			rep.check(doslaw.IsValidDvcqgSourceURL(procSearch.Items[0].SourceURL), "SearchProcedures invalid source_url=%q", procSearch.Items[0].SourceURL)
		}

		procDetail, err := client.GetProcedure(ctx, "1.002044", &doslaw.GetProcedureOptions{
			AsOfDate: "2025-07-01",
		})
		rep.check(err == nil && procDetail != nil && procDetail.ProcedureCode == "1.002044" && doslaw.IsValidDvcqgSourceURL(procDetail.SourceURL), "GetProcedure failed: detail=%+v err=%v", procDetail, err)

		expectedRoutes = append(expectedRoutes,
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/procedures", false},
			struct {
				method  string
				path    string
				hasBody bool
			}{http.MethodGet, "/v1/law/procedures/1.002044", false},
		)
	}

	captured := transport.snapshot()
	rep.check(len(captured) == len(expectedRoutes), "expected %d REST requests, captured %d", len(expectedRoutes), len(captured))
	if enableBusinessRisk && len(captured) >= 21 {
		rep.check(captured[20].RawQuery == "", "CheckBusinessRisk MUST NOT send query parameters (got %q)", captured[20].RawQuery)
	}

	routes := make([]string, 0, len(captured))
	wantAuth := "Bearer " + apiKey
	wantUA := "dos-law-go/" + doslaw.SDKVersion
	for i, req := range captured {
		route := req.Method + " " + req.Path
		routes = append(routes, route)
		if i < len(expectedRoutes) {
			exp := expectedRoutes[i]
			rep.check(req.Method == exp.method && req.Path == exp.path, "REST route[%d] = %q, want %q %s", i, route, exp.method, exp.path)
			if exp.hasBody {
				rep.check(req.ContentType == "application/json", "REST route[%d] (%s) Content-Type = %q, want application/json", i, route, req.ContentType)
			}
		}
		rep.check(req.Authorization == wantAuth, "REST route[%d] (%s) Authorization mismatch", i, route)
		if strings.HasSuffix(req.Path, "/docx") {
			rep.check(strings.Contains(req.Accept, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), "REST route[%d] (%s) Accept = %q, want docx MIME type", i, route, req.Accept)
		} else {
			rep.check(req.Accept == "application/json", "REST route[%d] (%s) Accept = %q, want application/json", i, route, req.Accept)
		}
		rep.check(req.UserAgent == wantUA, "REST route[%d] (%s) User-Agent = %q, want %q", i, route, req.UserAgent, wantUA)
	}

	if len(captured) >= 10 {
		qCatalog, qErr := url.ParseQuery(captured[0].RawQuery)
		rep.check(qErr == nil && qCatalog.Get("domain") == "tax" && qCatalog.Get("doc_type") == "nghi_dinh" && qCatalog.Get("province") == "ho-chi-minh", "BrowseCatalog query = %q, err=%v", captured[0].RawQuery, qErr)

		qArticle, qErr := url.ParseQuery(captured[2].RawQuery)
		rep.check(qErr == nil && qArticle.Get("node_uri") == "vn/nd/2020/123-nd-cp/art-10/cl-2" && qArticle.Get("as_of_date") == "2025-12-31", "GetArticle query = %q, err=%v", captured[2].RawQuery, qErr)

		qAsOf, qErr := url.ParseQuery(captured[3].RawQuery)
		rep.check(qErr == nil && qAsOf.Get("doc_uri") == "vn/nd/2020/123-nd-cp" && qAsOf.Get("as_of_date") == "2025-12-31" && qAsOf.Get("locale") == "en", "GetLawAsOf query = %q, err=%v", captured[3].RawQuery, qErr)

		qWiki, qErr := url.ParseQuery(captured[9].RawQuery)
		rep.check(qErr == nil && qWiki.Get("include_stale") == "true", "GetWikiTopicBySlug query = %q, err=%v", captured[9].RawQuery, qErr)
	}

	if enableCatalogQuery && catalogQueryIdx >= 0 && catalogQueryIdx < len(captured) {
		qSearch, qErr := url.ParseQuery(captured[catalogQueryIdx].RawQuery)
		rep.check(qErr == nil && qSearch.Get("q") == "hóa đơn điện tử", "BrowseCatalog(q) query = %q, err=%v", captured[catalogQueryIdx].RawQuery, qErr)
	}

	return routes
}

func verifyCaseLawSlugs(rep *reporter) {
	rep.check(doslaw.IsValidCaseLawSlug("an-le-so-01-2016-al"), "IsValidCaseLawSlug valid slug failed")
	rep.check(doslaw.IsValidCaseLawSlug("  an-le-so-70-2023-al  "), "IsValidCaseLawSlug trimmed valid slug failed")
	rep.check(!doslaw.IsValidCaseLawSlug(""), "IsValidCaseLawSlug empty slug should fail")
	rep.check(!doslaw.IsValidCaseLawSlug("An-Le-01"), "IsValidCaseLawSlug uppercase slug should fail")
	rep.check(!doslaw.IsValidCaseLawSlug("an-le--01"), "IsValidCaseLawSlug double hyphen should fail")
	rep.check(!doslaw.IsValidCaseLawSlug("../an-le-01"), "IsValidCaseLawSlug path traversal should fail")
}

func verifyTemplateHelpers(rep *reporter) {
	rep.check(doslaw.IsValidTemplateID("proc:1.000123-mau-01"), "IsValidTemplateID valid proc id failed")
	rep.check(doslaw.IsValidTemplateID("app:vn_tt_2021_80_app-1"), "IsValidTemplateID valid app id failed")
	rep.check(!doslaw.IsValidTemplateID(""), "IsValidTemplateID empty id should fail")
	rep.check(!doslaw.IsValidTemplateID("bad:12345"), "IsValidTemplateID invalid prefix should fail")
	rep.check(!doslaw.IsValidTemplateID("proc:../etc"), "IsValidTemplateID path traversal should fail")
	rep.check(doslaw.SanitizeOfficialGovDownloadURL("https://dichvucong.gov.vn/files/mau-01.docx") != "", "SanitizeOfficialGovDownloadURL valid gov.vn failed")
	rep.check(doslaw.SanitizeOfficialGovDownloadURL("https://vbpl.vn/files/mau.pdf") != "", "SanitizeOfficialGovDownloadURL valid vbpl.vn failed")
	rep.check(doslaw.SanitizeOfficialGovDownloadURL("https://quochoi.vn/files/mau.pdf") != "", "SanitizeOfficialGovDownloadURL valid quochoi.vn failed")
	rep.check(doslaw.SanitizeOfficialGovDownloadURL("http://dichvucong.gov.vn/files/mau.docx") == "", "SanitizeOfficialGovDownloadURL http should fail")
	rep.check(doslaw.SanitizeOfficialGovDownloadURL("https://evil.com/files/mau.docx") == "", "SanitizeOfficialGovDownloadURL non-gov host should fail")
}

func verifyCuratedTemplateHelpers(rep *reporter) {
	rep.check(doslaw.IsValidCuratedTemplateID("curated:hdld-khong-xac-dinh-thoi-han"), "IsValidCuratedTemplateID valid id failed")
	rep.check(!doslaw.IsValidCuratedTemplateID("proc:1.000123-mau-01"), "IsValidCuratedTemplateID proc id should fail")
	rep.check(doslaw.IsValidTemplateID("curated:hdld-khong-xac-dinh-thoi-han"), "IsValidTemplateID valid curated id failed")
	rep.check(doslaw.IsValidDocxDownloadPath("/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx"), "IsValidDocxDownloadPath valid path failed")
	rep.check(!doslaw.IsValidDocxDownloadPath("/v1/law/templates/proc:1.000123-mau-01/docx"), "IsValidDocxDownloadPath proc path should fail")
}

func verifyHsTariffHelpers(rep *reporter) {
	norm, err := doslaw.NormalizeHsCodeInput(" 8471.30.20 ")
	rep.check(err == nil && norm == "84713020", "NormalizeHsCodeInput valid failed: norm=%q err=%v", norm, err)
	_, err = doslaw.NormalizeHsCodeInput("../8471")
	rep.check(err != nil, "NormalizeHsCodeInput path traversal should fail")
	rep.check(doslaw.IsValidHsCode("84713020"), "IsValidHsCode valid failed")
	rep.check(!doslaw.IsValidHsCode("8471.30.20"), "IsValidHsCode unnormalized should fail")
	rep.check(doslaw.IsValidHsChapter("84"), "IsValidHsChapter valid failed")
	rep.check(!doslaw.IsValidHsChapter("847"), "IsValidHsChapter 3-digit should fail")
	rep.check(doslaw.IsHsFtaRegime(doslaw.HSTariffRegimeEVFTA), "IsHsFtaRegime(EVFTA) should be true")
	rep.check(!doslaw.IsHsFtaRegime(doslaw.HSTariffRegimeMFN), "IsHsFtaRegime(MFN) should be false")
	rep.check(doslaw.IsSafeHsSourceURL("https://customs.gov.vn/bieu-thue/2026"), "IsSafeHsSourceURL valid https failed")
	rep.check(!doslaw.IsSafeHsSourceURL("http://customs.gov.vn/bieu-thue/2026"), "IsSafeHsSourceURL http should fail")
	rep.check(!doslaw.IsSafeHsSourceURL("javascript:alert(1)"), "IsSafeHsSourceURL javascript should fail")
	rep.check(!doslaw.IsSafeHsSourceURL("https://user:pass@customs.gov.vn/"), "IsSafeHsSourceURL credentials should fail")
}

func verifyProcedureHelpers(rep *reporter) {
	rep.check(doslaw.IsValidProcedureCodeOrSlug("1.002044"), "IsValidProcedureCodeOrSlug valid code failed")
	rep.check(doslaw.IsValidProcedureCodeOrSlug("1-002044-dang-ky-su-dung-hoa-don-dien-tu"), "IsValidProcedureCodeOrSlug valid slug failed")
	rep.check(!doslaw.IsValidProcedureCodeOrSlug(""), "IsValidProcedureCodeOrSlug empty should fail")
	rep.check(!doslaw.IsValidProcedureCodeOrSlug("../admin"), "IsValidProcedureCodeOrSlug path traversal should fail")
	rep.check(!doslaw.IsValidProcedureCodeOrSlug("1..2"), "IsValidProcedureCodeOrSlug double dot should fail")
	rep.check(!doslaw.IsValidProcedureCodeOrSlug(".leading"), "IsValidProcedureCodeOrSlug leading dot should fail")
	rep.check(!doslaw.IsValidProcedureCodeOrSlug("a/b"), "IsValidProcedureCodeOrSlug slash should fail")
	rep.check(doslaw.IsValidDvcqgSourceURL("https://dichvucong.gov.vn/danh-sach-thu-tuc/123"), "IsValidDvcqgSourceURL valid failed")
	rep.check(!doslaw.IsValidDvcqgSourceURL("http://dichvucong.gov.vn/danh-sach-thu-tuc/123"), "IsValidDvcqgSourceURL http should fail")
	rep.check(!doslaw.IsValidDvcqgSourceURL("https://dichvucong.gov.vn.evil.com/123"), "IsValidDvcqgSourceURL spoofed host should fail")
}

func verifyMCP(rep *reporter, endpoint, apiKey string, expectedTools []string, enableBusinessRisk, enableRegulatoryImpact, enableCaseLaw, enableTemplates, enableHsTariff, enableProcedures bool) []string {
	if err := requireLoopbackEndpoint(endpoint, "MCP"); err != nil {
		rep.check(false, "%v", err)
		return nil
	}
	transport := &recordingTransport{base: http.DefaultTransport}
	mcp, err := doslaw.NewMCPClient(
		apiKey,
		doslaw.WithMCPEndpoint(endpoint),
		doslaw.WithMCPHTTPClient(newLoopbackHTTPClient(transport)),
		doslaw.WithMCPMaxRetries(0),
	)
	rep.check(err == nil && mcp != nil, "doslaw.NewMCPClient failed: %v", err)
	if mcp == nil {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	initRes, err := mcp.Initialize(ctx)
	rep.check(err == nil && initRes != nil && initRes.ProtocolVersion == doslaw.MCPProtocolVersion, "MCP Initialize failed: res=%+v err=%v", initRes, err)
	rep.check(mcp.SessionID() == "mock-sess-2026", "MCP SessionID = %q, want mock-sess-2026", mcp.SessionID())

	err = mcp.Ping(ctx)
	rep.check(err == nil, "MCP Ping failed: %v", err)

	toolsRes, err := mcp.ListTools(ctx)
	if enableProcedures {
		rep.check(err == nil && toolsRes != nil && (len(toolsRes.Tools) == 22 || len(toolsRes.Tools) == 25 || len(toolsRes.Tools) == 26), "MCP ListTools with enableProcedures=true failed: res=%+v err=%v", toolsRes, err)
	} else if enableHsTariff {
		rep.check(err == nil && toolsRes != nil && (len(toolsRes.Tools) == 20 || len(toolsRes.Tools) == 22 || len(toolsRes.Tools) == 25 || len(toolsRes.Tools) == 26), "MCP ListTools with enableHsTariff=true failed: res=%+v err=%v", toolsRes, err)
	} else if enableTemplates {
		rep.check(err == nil && toolsRes != nil && (len(toolsRes.Tools) == 18 || len(toolsRes.Tools) == 20 || len(toolsRes.Tools) == 22 || len(toolsRes.Tools) == 25 || len(toolsRes.Tools) == 26), "MCP ListTools with enableTemplates=true failed: res=%+v err=%v", toolsRes, err)
	} else if enableCaseLaw {
		rep.check(err == nil && toolsRes != nil && (len(toolsRes.Tools) == 16 || len(toolsRes.Tools) == 18 || len(toolsRes.Tools) == 20 || len(toolsRes.Tools) == 22 || len(toolsRes.Tools) == 25 || len(toolsRes.Tools) == 26), "MCP ListTools with enableCaseLaw=true failed: res=%+v err=%v", toolsRes, err)
	} else if enableBusinessRisk {
		rep.check(err == nil && toolsRes != nil && (len(toolsRes.Tools) == 13 || len(toolsRes.Tools) == 14 || len(toolsRes.Tools) == 16 || len(toolsRes.Tools) == 18 || len(toolsRes.Tools) == 20 || len(toolsRes.Tools) == 22 || len(toolsRes.Tools) == 25 || len(toolsRes.Tools) == 26), "MCP ListTools with enableBusinessRisk=true failed: res=%+v err=%v", toolsRes, err)
	} else {
		rep.check(err == nil && toolsRes != nil && (len(toolsRes.Tools) == 11 || len(toolsRes.Tools) == 13 || len(toolsRes.Tools) == 14 || len(toolsRes.Tools) == 16 || len(toolsRes.Tools) == 18 || len(toolsRes.Tools) == 20 || len(toolsRes.Tools) == 22 || len(toolsRes.Tools) == 25 || len(toolsRes.Tools) == 26), "MCP ListTools failed: res=%+v err=%v", toolsRes, err)
	}
	hasBusinessRisk := enableBusinessRisk
	hasCheckRisk := false
	hasInvoiceRisk := false
	hasRegulatoryImpact := enableRegulatoryImpact
	hasAssessImpactTool := false
	hasCaseLaw := enableCaseLaw
	hasSearchPrecedents := false
	hasGetPrecedent := false
	hasTemplates := enableTemplates
	hasSearchTemplates := false
	hasGetTemplate := false
	hasHsTariff := enableHsTariff
	hasSearchHsCodes := false
	hasGetHsTariff := false
	hasProcedures := enableProcedures
	hasSearchProcedures := false
	hasGetProcedure := false
	if toolsRes != nil {
		gotNames := make([]string, len(toolsRes.Tools))
		for i, t := range toolsRes.Tools {
			gotNames[i] = t.Name
			if t.Name == "check_business_risk" {
				hasBusinessRisk = true
				hasCheckRisk = true
			}
			if t.Name == "check_invoice_vendor_risk" {
				hasInvoiceRisk = true
			}
			if t.Name == "assess_regulatory_impact" {
				hasRegulatoryImpact = true
				hasAssessImpactTool = true
			}
			if t.Name == "search_precedents" {
				hasCaseLaw = true
				hasSearchPrecedents = true
			}
			if t.Name == "get_precedent" {
				hasGetPrecedent = true
			}
			if t.Name == "search_templates" {
				hasTemplates = true
				hasSearchTemplates = true
			}
			if t.Name == "get_template" {
				hasGetTemplate = true
			}
			if t.Name == "search_hs_codes" {
				hasHsTariff = true
				hasSearchHsCodes = true
			}
			if t.Name == "get_hs_tariff" {
				hasGetHsTariff = true
			}
			if t.Name == "search_procedures" {
				hasProcedures = true
				hasSearchProcedures = true
			}
			if t.Name == "get_procedure" {
				hasGetProcedure = true
			}
		}
		if enableBusinessRisk {
			rep.check(hasCheckRisk && hasInvoiceRisk, "MCP ListTools missing Business Risk tools when enableBusinessRisk=true (got %v)", gotNames)
		}
		if enableRegulatoryImpact {
			rep.check(hasAssessImpactTool, "MCP ListTools missing assess_regulatory_impact when enableRegulatoryImpact=true (got %v)", gotNames)
		}
		if enableCaseLaw {
			rep.check(hasSearchPrecedents && hasGetPrecedent, "MCP ListTools missing Case Law tools when enableCaseLaw=true (got %v)", gotNames)
		}
		if enableTemplates {
			rep.check(hasSearchTemplates && hasGetTemplate, "MCP ListTools missing Templates tools when enableTemplates=true (got %v)", gotNames)
		}
		if enableHsTariff {
			rep.check(hasSearchHsCodes && hasGetHsTariff, "MCP ListTools missing HS Tariff tools when enableHsTariff=true (got %v)", gotNames)
		}
		if enableProcedures {
			rep.check(hasSearchProcedures && hasGetProcedure, "MCP ListTools missing Procedures tools when enableProcedures=true (got %v)", gotNames)
		}
		if len(expectedTools) > 0 {
			rep.check(reflect.DeepEqual(gotNames, expectedTools), "MCP tools/list diverged: got %v, want %v", gotNames, expectedTools)
		}
	}

	// Direct CallTool smoke check + all 11 typed convenience wrappers
	rawRes, err := mcp.CallTool(ctx, "search_laws", map[string]any{"query": "hóa đơn điện tử"})
	assertMCPToolResult(rep, "CallTool(search_laws)", "search_laws", rawRes, err)

	toolCalls := []struct {
		name string
		fn   func() (*doslaw.MCPToolCallResult, error)
	}{
		{"search_laws", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.SearchLaws(ctx, &doslaw.SearchLawsRequest{Query: "hóa đơn điện tử"})
		}},
		{"get_article", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.GetArticle(ctx, &doslaw.GetArticleRequest{NodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2"})
		}},
		{"get_law_as_of", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.GetLawAsOf(ctx, &doslaw.GetLawAsOfRequest{DocURI: "vn/nd/2020/123-nd-cp", AsOfDate: "2025-12-31"})
		}},
		{"check_effectiveness", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.CheckEffectiveness(ctx, &doslaw.CheckEffectivenessRequest{DocURIOrNodeURI: "vn/nd/2020/123-nd-cp", AsOfDate: "2025-12-31"})
		}},
		{"compare_versions", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.CompareVersions(ctx, &doslaw.CompareVersionsRequest{NodeURI: "vn/nd/2020/123-nd-cp/art-10", DateA: "2025-01-01", DateB: "2026-07-01"})
		}},
		{"get_related_laws", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.GetRelatedLaws(ctx, &doslaw.GetRelatedLawsRequest{DocURI: "vn/nd/2020/123-nd-cp", Depth: 2})
		}},
		{"get_recent_changes", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.GetRecentChanges(ctx, &doslaw.GetRecentChangesRequest{SinceDate: "2026-01-01"})
		}},
		{"get_wiki_topic", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.GetWikiTopic(ctx, &doslaw.GetWikiTopicRequest{SlugOrQuery: "hoa-don-dien-tu"})
		}},
		{"verify_citation", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.VerifyCitation(ctx, &doslaw.VerifyCitationRequest{ClaimText: "claim", CitedDocNumber: "123/2020/ND-CP"})
		}},
		{"check_obligations", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.CheckObligations(ctx, &doslaw.CheckObligationsRequest{EntityProfile: &doslaw.EntityProfile{EntityType: doslaw.EntityTypeSME}, PeriodYM: "2026-07"})
		}},
		{"subscribe_changes", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.SubscribeChanges(ctx, &doslaw.SubscribeChangesRequest{Domains: []string{"tax"}, WebhookURL: strPtr("https://example.com/hook")})
		}},
	}
	if hasBusinessRisk {
		verifyTaxCodes(rep)
		toolCalls = append(toolCalls,
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"check_business_risk", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.CheckBusinessRisk(ctx, &doslaw.CheckBusinessRiskRequest{TaxCode: "0100109106"})
			}},
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"check_invoice_vendor_risk", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.CheckInvoiceVendorRisk(ctx, &doslaw.CheckInvoiceVendorRiskRequest{TaxCode: "0100109106", InvoiceDate: "2026-07-01"})
			}},
		)
	}

	if hasRegulatoryImpact {
		toolCalls = append(toolCalls, struct {
			name string
			fn   func() (*doslaw.MCPToolCallResult, error)
		}{"assess_regulatory_impact", func() (*doslaw.MCPToolCallResult, error) {
			return mcp.AssessRegulatoryImpact(ctx, &doslaw.AssessRegulatoryImpactRequest{
				NodeURI: "vn/nd/2020/123-nd-cp/art-10/cl-2",
				DateA:   "2025-01-01",
				DateB:   "2026-07-01",
				EntityProfile: &doslaw.EntityProfile{
					EntityType: doslaw.EntityTypeSME,
					TaxMethod:  doslaw.TaxMethodDeduction,
				},
				Domains: []string{"tax"},
			})
		}})
	}

	if hasCaseLaw {
		toolCalls = append(toolCalls,
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"search_precedents", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.SearchPrecedents(ctx, &doslaw.CaseLawSearchInput{
					Domain: doslaw.CaseLawDomainDanSu,
					Status: doslaw.CaseLawStatusActive,
					Year:   2016,
					Page:   1,
					Limit:  10,
				})
			}},
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"get_precedent", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.GetPrecedent(ctx, &doslaw.GetCaseLawPrecedentInput{
					Slug: "an-le-so-01-2016-al",
				})
			}},
		)
	}

	if hasTemplates {
		toolCalls = append(toolCalls,
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"search_templates", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.SearchTemplates(ctx, &doslaw.ListTemplatesInput{
					SourceType: doslaw.TemplateSourceFilterProcedure,
					Status:     doslaw.TemplateStatusFilterValid,
					Page:       1,
					Limit:      10,
				})
			}},
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"get_template", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.GetTemplate(ctx, &doslaw.GetTemplateInput{
					ID:       "proc:1.000123-mau-01",
					AsOfDate: "2026-12-20",
				})
			}},
		)
	}

	if hasHsTariff {
		toolCalls = append(toolCalls,
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"search_hs_codes", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.SearchHsCodes(ctx, &doslaw.SearchHsCodesMCPInput{
					Q:       "máy vi tính",
					Chapter: "84",
					Level:   8,
					Regime:  doslaw.HSTariffRegimeEVFTA,
					AsOf:    "2026-12-21",
					Page:    1,
					Limit:   10,
				})
			}},
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"get_hs_tariff", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.GetHsTariff(ctx, &doslaw.GetHsTariffMCPInput{
					Code:   "8471.30.20",
					Regime: doslaw.HSTariffRegimeEVFTA,
					AsOf:   "2026-12-21",
				})
			}},
		)
	}

	if hasProcedures {
		fullProc := true
		toolCalls = append(toolCalls,
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"search_procedures", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.SearchProcedures(ctx, &doslaw.ProcedureSearchParams{
					Q:           "hóa đơn điện tử",
					Level:       doslaw.ProcedureLevelMinistry,
					AgencyCode:  "G12",
					FullProcess: &fullProc,
					Page:        1,
					PageSize:    10,
				})
			}},
			struct {
				name string
				fn   func() (*doslaw.MCPToolCallResult, error)
			}{"get_procedure", func() (*doslaw.MCPToolCallResult, error) {
				return mcp.GetProcedure(ctx, &doslaw.GetProcedureMCPInput{
					CodeOrSlug: "1.002044",
					AsOfDate:   "2025-07-01",
				})
			}},
		)
	}

	called := make([]string, 0, len(toolCalls))
	for _, tc := range toolCalls {
		res, callErr := tc.fn()
		if assertMCPToolResult(rep, tc.name, tc.name, res, callErr) {
			called = append(called, tc.name)
		}
	}

	captured := transport.snapshot()
	expectedReqCount := 16
	if hasBusinessRisk {
		expectedReqCount += 2
	}
	if hasRegulatoryImpact {
		expectedReqCount++
	}
	if hasCaseLaw {
		expectedReqCount += 2
	}
	if hasTemplates {
		expectedReqCount += 2
	}
	if hasHsTariff {
		expectedReqCount += 2
	}
	if hasProcedures {
		expectedReqCount += 2
	}
	rep.check(len(captured) == expectedReqCount, "expected %d MCP HTTP requests, captured %d", expectedReqCount, len(captured))
	wantAuth := "Bearer " + apiKey
	wantUA := "dos-law-go/" + doslaw.SDKVersion
	for i, req := range captured {
		rep.check(req.Method == http.MethodPost, "MCP request[%d] method = %s, want POST", i, req.Method)
		rep.check(req.Authorization == wantAuth, "MCP request[%d] Authorization mismatch", i)
		rep.check(req.Accept == "application/json, text/event-stream", "MCP request[%d] Accept = %q", i, req.Accept)
		rep.check(req.ContentType == "application/json", "MCP request[%d] Content-Type = %q", i, req.ContentType)
		rep.check(req.UserAgent == wantUA, "MCP request[%d] User-Agent = %q, want %q", i, req.UserAgent, wantUA)
		rep.check(req.MCPVersion == doslaw.MCPProtocolVersion, "MCP request[%d] MCP-Protocol-Version = %q", i, req.MCPVersion)
		if i > 0 {
			rep.check(req.MCPSession == "mock-sess-2026", "MCP request[%d] missing Mcp-Session-Id=mock-sess-2026 (got %q)", i, req.MCPSession)
		}
	}

	return called
}

func assertMCPToolResult(rep *reporter, label, expectedTool string, res *doslaw.MCPToolCallResult, err error) bool {
	if err != nil || res == nil {
		rep.check(false, "MCP tool %s failed: res=%+v err=%v", label, res, err)
		return false
	}
	var payload struct {
		OK      bool   `json:"ok"`
		Tool    string `json:"tool"`
		Session string `json:"session"`
	}
	if uErr := res.UnmarshalStructured(&payload); uErr != nil {
		rep.check(false, "MCP tool %s UnmarshalStructured failed: %v", label, uErr)
		return false
	}
	ok := !res.IsError && payload.OK && payload.Tool == expectedTool && payload.Session == "seen"
	rep.check(ok, "MCP tool %s unexpected result: isError=%v payload=%+v", label, res.IsError, payload)
	return ok
}
