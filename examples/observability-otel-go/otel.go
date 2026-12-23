// Package observabilityotel provides a zero-dependency OpenTelemetry http.RoundTripper
// and OTLP/HTTP JSON exporter for the DOS Legal Core API (https://api.dos.ai/v1/law
// and https://api.dos.ai/mcp/law) and Legal Watch webhook receivers.
//
// It injects W3C traceparent headers, records dos.law.* spans and latency/error
// metrics with strict secret and PII redaction, enforces an HTTPS/loopback SSRF
// guard on the OTLP collector endpoint, and exports OTLP/HTTP JSON payloads to
// /v1/traces and /v1/metrics without any third-party Go modules.
package observabilityotel

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	doslaw "github.com/DOS/Luat/sdks/go"
)

const (
	// InstrumentationScopeName identifies this zero-dependency OTel instrumentation scope.
	InstrumentationScopeName = "github.com/DOS/Luat/examples/observability-otel-go"

	// DefaultServiceName is used when Config.ServiceName is left empty.
	DefaultServiceName = "dos-law-client"

	// DefaultMaxBufferedSpans caps in-memory spans to avoid unbounded growth.
	DefaultMaxBufferedSpans = 1024

	// DefaultExportTimeout is the HTTP timeout used when flushing OTLP/HTTP JSON payloads.
	DefaultExportTimeout = 5 * time.Second

	maxAttributeRunes = 256
)

var (
	// DefaultLatencyBucketsMs are standard OpenTelemetry millisecond histogram boundaries.
	DefaultLatencyBucketsMs = []float64{5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000}

	apiKeyPattern    = regexp.MustCompile(`dos_sk_[A-Za-z0-9_-]+`)
	bearerPattern    = regexp.MustCompile(`(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+`)
	signaturePattern = regexp.MustCompile(`(?i)\bv1=[0-9a-f]{64}\b`)
	taxCodePattern   = regexp.MustCompile(`\b\d{10}(?:-\d{3})?\b|\b\d{12}\b`)
	hsCodePattern    = regexp.MustCompile(`^(?:[0-9]{2}|[0-9]{4}|[0-9]{6}|[0-9]{8})$`)
	traceparentRegex = regexp.MustCompile(`^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$`)
	uuidPattern      = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	secretKeyNames   = map[string]struct{}{
		"authorization":                     {},
		"cookie":                            {},
		"set-cookie":                        {},
		"x-api-key":                         {},
		"url.query":                         {},
		"api_key":                           {},
		"dos_api_key":                       {},
		"dos.law.api_key":                   {},
		"webhook_secret":                    {},
		"dos_webhook_secret":                {},
		"signing_secret":                    {},
		"signing_secret_once":               {},
		"x-dos-legal-signature":             {},
		"http.request.header.authorization": {},
		"http.request.header.cookie":        {},
		"http.request.header.x-dos-legal-signature": {},
		"tax_code":                    {},
		"mst":                         {},
		"cccd":                        {},
		"claim_text":                  {},
		"contract_text":               {},
		"raw_body":                    {},
		"request_body":                {},
		"response_body":               {},
		"dos.law.tax_code":            {},
		"dos.law.claim_text":          {},
		"dos.law.contract_text":       {},
		"dos.law.raw_body":            {},
		"dos.law.webhook_secret":      {},
		"dos.law.signing_secret_once": {},
		"cif_value":                   {},
		"cif_value_vnd":               {},
		"landed_cost_vnd":             {},
		"applicant_name":              {},
		"dossier_payload":             {},
		"template_body":               {},
		"dos.law.cif_value":           {},
		"dos.law.cif_value_vnd":       {},
		"dos.law.landed_cost_vnd":     {},
		"dos.law.applicant_name":      {},
		"dos.law.dossier_payload":     {},
		"dos.law.template_body":       {},
	}

	blockedMetadataHosts = map[string]struct{}{
		"metadata.google.internal": {},
		"metadata.goog":            {},
		"metadata.azure.internal":  {},
		"instance-data":            {},
	}

	allowedAnswerModes = map[doslaw.AnswerMode]struct{}{
		doslaw.AnswerModeKnowledge: {},
		doslaw.AnswerModeExecution: {},
	}

	allowedConfidenceLevels = map[doslaw.ConfidenceLevel]struct{}{
		doslaw.ConfidenceHigh:                 {},
		doslaw.ConfidenceMedium:               {},
		doslaw.ConfidenceInsufficientEvidence: {},
	}

	allowedCitationVerdicts = map[doslaw.CitationVerdict]struct{}{
		doslaw.CitationVerdictSupported:          {},
		doslaw.CitationVerdictPartiallySupported: {},
		doslaw.CitationVerdictContradicted:       {},
		doslaw.CitationVerdictNotFound:           {},
		doslaw.CitationVerdictExpired:            {},
	}

	allowedWebhookOutcomes = map[string]struct{}{
		"accepted":          {},
		"signature_invalid": {},
		"replay_expired":    {},
		"replay_duplicate":  {},
		"payload_too_large": {},
	}

	allowedHsRegimes = map[string]struct{}{
		"MFN": {}, "NORMAL": {}, "EXPORT": {}, "VAT": {}, "SCT": {},
		"ATIGA": {}, "ACFTA": {}, "AJCEP": {}, "VJEPA": {}, "AKFTA": {},
		"AANZFTA": {}, "AIFTA": {}, "VKFTA": {}, "VCFTA": {}, "VN_EAEU": {},
		"CPTPP": {}, "EVFTA": {}, "UKVFTA": {}, "RCEP": {}, "AHKFTA": {}, "VIFTA": {},
	}

	allowedHsLevels = map[int]struct{}{
		2: {}, 4: {}, 6: {}, 8: {},
	}

	allowedProcedureLevels = map[string]struct{}{
		"ministry": {},
		"province": {},
		"ward":     {},
	}

	allowedProcedureDriftSeverities = map[string]struct{}{
		"expired":            {},
		"partially_repealed": {},
		"amended":            {},
		"not_yet_effective":  {},
	}

	allowedTemplateSourceTypes = map[string]struct{}{
		"procedure_attachment": {},
		"statutory_appendix":   {},
		"curated_contract":     {},
	}

	allowedTemplateEffectiveness = map[string]struct{}{
		"valid":             {},
		"amended":           {},
		"expired":           {},
		"not_yet_effective": {},
		"unknown":           {},
	}

	allowedTemplateFileTypes = map[string]struct{}{
		"docx": {},
		"doc":  {},
		"pdf":  {},
		"html": {},
	}

	mcpOperations = map[string]struct{}{
		"search_laws":               {},
		"get_article":               {},
		"get_law_as_of":             {},
		"check_effectiveness":       {},
		"compare_versions":          {},
		"get_related_laws":          {},
		"get_recent_changes":        {},
		"get_wiki_topic":            {},
		"verify_citation":           {},
		"check_obligations":         {},
		"subscribe_changes":         {},
		"assess_regulatory_impact":  {},
		"search_precedents":         {},
		"get_precedent":             {},
		"search_templates":          {},
		"get_template":              {},
		"check_business_risk":       {},
		"check_invoice_vendor_risk": {},
		"search_hs_codes":           {},
		"get_hs_tariff":             {},
		"search_procedures":         {},
		"get_procedure":             {},
	}

	allowedOperations = map[string]struct{}{
		// 37 canonical REST v1 operationIds
		"searchLaws":                   {},
		"getArticle":                   {},
		"getLawAsOf":                   {},
		"checkEffectiveness":           {},
		"compareVersions":              {},
		"getRelatedLaws":               {},
		"getRecentChanges":             {},
		"browseCatalog":                {},
		"getWikiTopic":                 {},
		"getWikiTopicBySlug":           {},
		"verifyCitation":               {},
		"checkObligations":             {},
		"assessRegulatoryImpact":       {},
		"subscribeChanges":             {},
		"listWatchSubscriptions":       {},
		"deleteWatchSubscription":      {},
		"submitFeedback":               {},
		"listAnnotations":              {},
		"createAnnotation":             {},
		"deleteAnnotation":             {},
		"getEntitlements":              {},
		"checkBusinessRisk":            {},
		"checkInvoiceVendorRisk":       {},
		"listMstWatchlist":             {},
		"addMstWatchlistItems":         {},
		"deleteMstWatchlistItem":       {},
		"createBusinessRiskCorrection": {},
		"searchCaseLawPrecedents":      {},
		"getCaseLawPrecedent":          {},
		"listTemplates":                {},
		"getTemplateById":              {},
		"downloadTemplateDocx":         {},
		"searchHsCodes":                {},
		"getHsCodeDetail":              {},
		"calculateHsTariff":            {},
		"searchProcedures":             {},
		"getProcedure":                 {},
		// 22 canonical MCP tool names
		"search_laws":               {},
		"get_article":               {},
		"get_law_as_of":             {},
		"check_effectiveness":       {},
		"compare_versions":          {},
		"get_related_laws":          {},
		"get_recent_changes":        {},
		"get_wiki_topic":            {},
		"verify_citation":           {},
		"check_obligations":         {},
		"subscribe_changes":         {},
		"assess_regulatory_impact":  {},
		"search_precedents":         {},
		"get_precedent":             {},
		"search_templates":          {},
		"get_template":              {},
		"check_business_risk":       {},
		"check_invoice_vendor_risk": {},
		"search_hs_codes":           {},
		"get_hs_tariff":             {},
		"search_procedures":         {},
		"get_procedure":             {},
	}
)

// TraceContext carries W3C Trace Context identifiers and an optional Legal Watch delivery ID.
type TraceContext struct {
	TraceID    string
	SpanID     string
	TraceFlags string
	DeliveryID string
}

type traceContextKey struct{}

// ContextWithTrace attaches a TraceContext to ctx so child spans inherit TraceID and ParentSpanID.
func ContextWithTrace(ctx context.Context, tc TraceContext) context.Context {
	return context.WithValue(ctx, traceContextKey{}, tc)
}

// TraceFromContext extracts a TraceContext previously attached via ContextWithTrace.
func TraceFromContext(ctx context.Context) (TraceContext, bool) {
	if ctx == nil {
		return TraceContext{}, false
	}
	tc, ok := ctx.Value(traceContextKey{}).(TraceContext)
	return tc, ok
}

// ParseTraceparent parses a W3C traceparent header value ("00-<32hex>-<16hex>-<2hex>").
func ParseTraceparent(header string) (TraceContext, bool) {
	clean := strings.ToLower(strings.TrimSpace(header))
	m := traceparentRegex.FindStringSubmatch(clean)
	if len(m) != 5 {
		return TraceContext{}, false
	}
	version, traceID, spanID, flags := m[1], m[2], m[3], m[4]
	if version == "ff" || isAllZeroHex(traceID) || isAllZeroHex(spanID) {
		return TraceContext{}, false
	}
	return TraceContext{
		TraceID:    traceID,
		SpanID:     spanID,
		TraceFlags: flags,
	}, true
}

// FormatTraceparent formats a W3C traceparent header value.
func FormatTraceparent(traceID, spanID, flags string) string {
	if flags == "" {
		flags = "01"
	}
	return fmt.Sprintf("00-%s-%s-%s", traceID, spanID, flags)
}

// ExtractWebhookTraceContext builds a TraceContext from incoming Legal Watch webhook headers.
// It validates X-DOS-Legal-Delivery-Id as a UUID and inherits an upstream traceparent if valid.
func ExtractWebhookTraceContext(headers http.Header) TraceContext {
	var tc TraceContext
	if headers != nil {
		if parsed, ok := ParseTraceparent(headers.Get("traceparent")); ok {
			tc = parsed
		}
		deliveryID := strings.TrimSpace(headers.Get(doslaw.HeaderWebhookDeliveryID))
		if uuidPattern.MatchString(deliveryID) {
			tc.DeliveryID = deliveryID
		}
	}
	if tc.TraceID == "" {
		tc.TraceID = newRandomHex(16)
	}
	if tc.TraceFlags == "" {
		tc.TraceFlags = "01"
	}
	return tc
}

// ValidateOTLPEndpoint enforces an SSRF guard on the OTLP/HTTP collector base URL.
// Rules:
//   - https:// is permitted for non-metadata hosts.
//   - http:// is permitted ONLY for loopback hosts (localhost, 127.0.0.0/8, ::1).
//   - Embedded credentials, query parameters, fragments, whitespace, and link-local/
//     cloud-metadata IP literals (e.g. 169.254.169.254, fe80::, 0.0.0.0, ::) are rejected.
func ValidateOTLPEndpoint(rawURL string) (string, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return "", errors.New("observabilityotel: OTLP endpoint must not be empty")
	}
	if strings.ContainsAny(trimmed, " \t\r\n") {
		return "", errors.New("observabilityotel: OTLP endpoint must not contain whitespace")
	}

	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("observabilityotel: invalid OTLP endpoint: %w", err)
	}
	if parsed.User != nil {
		return "", errors.New("observabilityotel: OTLP endpoint must not include embedded credentials")
	}
	if parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" || strings.ContainsAny(trimmed, "?#") {
		return "", errors.New("observabilityotel: OTLP endpoint must not include query parameters or fragments")
	}

	host := parsed.Hostname()
	if host == "" {
		return "", errors.New("observabilityotel: OTLP endpoint must include a host")
	}
	if portStr := parsed.Port(); portStr != "" {
		port, err := strconv.Atoi(portStr)
		if err != nil || port < 1 || port > 65535 {
			return "", errors.New("observabilityotel: invalid port in OTLP endpoint")
		}
	}

	lowerHost := strings.ToLower(strings.TrimSuffix(host, "."))
	if _, blocked := blockedMetadataHosts[lowerHost]; blocked {
		return "", fmt.Errorf("observabilityotel: blocked metadata OTLP host %q", host)
	}

	// Strip IPv6 zone identifier (e.g. fe80::1%eth0) before IP classification.
	ipCandidate := host
	if zoneIdx := strings.IndexByte(ipCandidate, '%'); zoneIdx >= 0 {
		ipCandidate = ipCandidate[:zoneIdx]
	}
	if ip := net.ParseIP(ipCandidate); ip != nil {
		if ip.IsUnspecified() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsMulticast() {
			return "", fmt.Errorf("observabilityotel: blocked unsafe OTLP IP host %q", host)
		}
	}

	scheme := strings.ToLower(parsed.Scheme)
	switch scheme {
	case "https":
		// Allowed for non-blocked hosts.
	case "http":
		if !isLoopbackHost(host) {
			return "", fmt.Errorf("observabilityotel: OTLP endpoint must use https:// for non-loopback hosts (got %s)", parsed.Host)
		}
	default:
		return "", fmt.Errorf("observabilityotel: OTLP endpoint must use https:// or loopback http:// (got scheme %q)", parsed.Scheme)
	}

	return strings.TrimRight(trimmed, "/"), nil
}

func isLoopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// Config configures an OTLPExporter and Transport.
type Config struct {
	// Endpoint is the OTLP/HTTP base URL (e.g. "http://127.0.0.1:4318" or "https://otel.example.com").
	// /v1/traces and /v1/metrics are appended automatically on Flush.
	Endpoint string

	// ServiceName is exported as the OpenTelemetry resource attribute service.name.
	ServiceName string

	// ServiceVersion is exported as service.version (defaults to doslaw.SDKVersion).
	ServiceVersion string

	// Environment is exported as deployment.environment.name (e.g. "production", "staging").
	Environment string

	// RedactSecrets lists exact sensitive strings (such as configured API keys or webhook secrets)
	// that must be scrubbed if they ever appear in an attribute or error string.
	RedactSecrets []string

	// ExportHeaders are optional HTTP headers sent to the OTLP collector (never logged or exported).
	ExportHeaders map[string]string

	// MaxBufferedSpans caps the number of in-memory spans before oldest spans are dropped.
	MaxBufferedSpans int

	// HTTPClient is an optional client used to POST OTLP/HTTP JSON payloads to the collector.
	HTTPClient *http.Client
}

// Exporter buffers redacted dos.law.* spans and metrics in memory and flushes them
// as OTLP/HTTP JSON payloads to <Endpoint>/v1/traces and <Endpoint>/v1/metrics.
type Exporter struct {
	endpoint         string
	serviceName      string
	serviceVersion   string
	environment      string
	redactSecrets    []string
	exportHeaders    map[string]string
	maxBufferedSpans int
	httpClient       *http.Client

	mu              sync.Mutex
	spans           []spanRecord
	requests        map[metricKey]int64
	errCounts       map[metricKey]int64
	durations       map[metricKey]*histogramState
	evidenceCounts  map[evidenceMetricKey]int64
	hsTariffCounts  map[hsMetricKey]int64
	procedureCounts map[procedureMetricKey]int64
	templateCounts  map[templateMetricKey]int64
	startUnix       uint64
}

type spanRecord struct {
	TraceID      string
	SpanID       string
	ParentSpanID string
	Name         string
	Kind         int // 3 = CLIENT, 2 = SERVER
	StartTimeNs  uint64
	EndTimeNs    uint64
	StatusCode   int // 0 = UNSET, 1 = OK, 2 = ERROR
	StatusMsg    string
	Attributes   map[string]any
}

type metricKey struct {
	Surface    string
	Operation  string
	StatusCode int
	Outcome    string
}

type evidenceMetricKey struct {
	Operation       string
	AnswerMode      string
	Confidence      string
	CitationVerdict string
}

type hsMetricKey struct {
	Operation string
	Regime    string
	Level     int
}

type procedureMetricKey struct {
	Operation     string
	Level         string
	FullProcess   bool
	DriftAlert    bool
	DriftSeverity string
}

type templateMetricKey struct {
	Operation           string
	SourceType          string
	EffectivenessStatus string
	FileType            string
}

type histogramState struct {
	Count        uint64
	Sum          float64
	Min          float64
	Max          float64
	BucketCounts []uint64
}

// NewExporter validates cfg.Endpoint with ValidateOTLPEndpoint and returns a ready Exporter.
func NewExporter(cfg Config) (*Exporter, error) {
	endpoint, err := ValidateOTLPEndpoint(cfg.Endpoint)
	if err != nil {
		return nil, err
	}

	serviceName := strings.TrimSpace(cfg.ServiceName)
	if serviceName == "" {
		serviceName = DefaultServiceName
	}
	serviceVersion := strings.TrimSpace(cfg.ServiceVersion)
	if serviceVersion == "" {
		serviceVersion = doslaw.SDKVersion
	}
	maxSpans := cfg.MaxBufferedSpans
	if maxSpans <= 0 {
		maxSpans = DefaultMaxBufferedSpans
	}

	var secrets []string
	for _, s := range cfg.RedactSecrets {
		if trimmed := strings.TrimSpace(s); trimmed != "" {
			secrets = append(secrets, trimmed)
		}
	}

	headers := make(map[string]string, len(cfg.ExportHeaders))
	for k, v := range cfg.ExportHeaders {
		if strings.TrimSpace(k) != "" {
			headers[k] = v
		}
	}

	hc := cfg.HTTPClient
	if hc == nil {
		hc = &http.Client{
			Timeout: DefaultExportTimeout,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}

	return &Exporter{
		endpoint:         endpoint,
		serviceName:      serviceName,
		serviceVersion:   serviceVersion,
		environment:      strings.TrimSpace(cfg.Environment),
		redactSecrets:    secrets,
		exportHeaders:    headers,
		maxBufferedSpans: maxSpans,
		httpClient:       hc,
		requests:         make(map[metricKey]int64),
		errCounts:        make(map[metricKey]int64),
		durations:        make(map[metricKey]*histogramState),
		evidenceCounts:   make(map[evidenceMetricKey]int64),
		hsTariffCounts:   make(map[hsMetricKey]int64),
		procedureCounts:  make(map[procedureMetricKey]int64),
		templateCounts:   make(map[templateMetricKey]int64),
		startUnix:        uint64(time.Now().UnixNano()),
	}, nil
}

// Transport is a zero-dependency http.RoundTripper that injects W3C traceparent
// headers and records dos.law.* spans and metrics into Exporter.
type Transport struct {
	Base     http.RoundTripper
	Exporter *Exporter
}

// NewTransport wraps base (defaulting to http.DefaultTransport) with OpenTelemetry instrumentation.
func NewTransport(base http.RoundTripper, exporter *Exporter) *Transport {
	if base == nil {
		base = http.DefaultTransport
	}
	return &Transport{
		Base:     base,
		Exporter: exporter,
	}
}

// RoundTrip implements http.RoundTripper without mutating the caller's request.
func (t *Transport) RoundTrip(req *http.Request) (*http.Response, error) {
	base := t.Base
	if base == nil {
		base = http.DefaultTransport
	}
	if t.Exporter == nil {
		return base.RoundTrip(req)
	}

	start := time.Now()
	parentTC, hasParent := TraceFromContext(req.Context())
	if !hasParent {
		if parsed, ok := ParseTraceparent(req.Header.Get("traceparent")); ok {
			parentTC = parsed
			hasParent = true
		}
	}

	traceID := parentTC.TraceID
	if traceID == "" {
		traceID = newRandomHex(16)
	}
	parentSpanID := parentTC.SpanID
	traceFlags := parentTC.TraceFlags
	if traceFlags == "" {
		traceFlags = "01"
	}
	spanID := newRandomHex(8)

	// Clone request per http.RoundTripper contract before adding traceparent.
	cloned := req.Clone(req.Context())
	cloned.Header.Set("traceparent", FormatTraceparent(traceID, spanID, traceFlags))

	surface, operation, route := ClassifyRequest(cloned.Method, cloned.URL.Path)

	resp, err := base.RoundTrip(cloned)
	end := time.Now()
	durationMs := float64(end.Sub(start).Microseconds()) / 1000.0

	attrs := map[string]any{
		"dos.law.surface":     surface,
		"dos.law.operation":   operation,
		"http.request.method": cloned.Method,
		"http.route":          route,
		"url.scheme":          cloned.URL.Scheme,
		"server.address":      cloned.URL.Hostname(),
	}
	if parentTC.DeliveryID != "" && uuidPattern.MatchString(parentTC.DeliveryID) {
		attrs["dos.law.delivery_id"] = parentTC.DeliveryID
	}

	statusCode := 0
	spanStatus := 1 // STATUS_CODE_OK
	statusMsg := ""
	outcome := "ok"

	if err != nil {
		spanStatus = 2 // STATUS_CODE_ERROR
		statusMsg = t.Exporter.RedactString(err.Error())
		outcome = "transport_error"
		attrs["dos.law.error.code"] = "transport_error"
	} else if resp != nil {
		statusCode = resp.StatusCode
		attrs["http.response.status_code"] = statusCode
		if reqID := strings.TrimSpace(resp.Header.Get("X-Request-Id")); reqID != "" {
			attrs["dos.law.request_id"] = reqID
		}
		if rem := strings.TrimSpace(resp.Header.Get("X-RateLimit-Remaining")); rem != "" {
			if parsedRem, convErr := strconv.Atoi(rem); convErr == nil {
				attrs["dos.law.ratelimit.remaining"] = parsedRem
			}
		}
		if statusCode >= 400 {
			spanStatus = 2 // STATUS_CODE_ERROR
			statusMsg = fmt.Sprintf("HTTP %d", statusCode)
			if statusCode >= 500 {
				outcome = "http_5xx"
			} else {
				outcome = "http_4xx"
			}
		}
	}

	spanName := fmt.Sprintf("dos.law.%s %s", surface, operation)
	t.Exporter.recordSpanAndMetrics(spanRecord{
		TraceID:      traceID,
		SpanID:       spanID,
		ParentSpanID: parentSpanID,
		Name:         spanName,
		Kind:         3, // SPAN_KIND_CLIENT
		StartTimeNs:  uint64(start.UnixNano()),
		EndTimeNs:    uint64(end.UnixNano()),
		StatusCode:   spanStatus,
		StatusMsg:    statusMsg,
		Attributes:   t.Exporter.SanitizeAttributes(attrs),
	}, metricKey{
		Surface:    surface,
		Operation:  operation,
		StatusCode: statusCode,
		Outcome:    outcome,
	}, durationMs, spanStatus == 2)

	return resp, err
}

// RecordWebhookDelivery records a redacted server span and metrics for an incoming
// Legal Watch webhook delivery correlated via X-DOS-Legal-Delivery-Id.
// Outcome should be a low-cardinality token such as "accepted", "signature_invalid",
// "replay_expired", "replay_duplicate", or "payload_too_large".
func (e *Exporter) RecordWebhookDelivery(
	ctx context.Context,
	deliveryID string,
	eventType string,
	outcome string,
	duration time.Duration,
) {
	if duration < 0 {
		duration = 0
	}
	now := time.Now()
	start := now.Add(-duration)
	parentTC, _ := TraceFromContext(ctx)

	traceID := parentTC.TraceID
	if traceID == "" {
		traceID = newRandomHex(16)
	}
	spanID := newRandomHex(8)

	cleanOutcome := strings.ToLower(strings.TrimSpace(outcome))
	if _, ok := allowedWebhookOutcomes[cleanOutcome]; !ok {
		cleanOutcome = "unknown"
	}
	cleanEvent := e.RedactString(strings.TrimSpace(eventType))
	if cleanEvent == "" {
		cleanEvent = "unknown"
	}

	attrs := map[string]any{
		"dos.law.surface":            "webhook",
		"dos.law.operation":          "webhookDelivery",
		"dos.law.webhook.event_type": cleanEvent,
		"dos.law.webhook.outcome":    cleanOutcome,
	}
	if uuidPattern.MatchString(strings.TrimSpace(deliveryID)) {
		attrs["dos.law.delivery_id"] = strings.TrimSpace(deliveryID)
	}

	isErr := cleanOutcome != "accepted"
	spanStatus := 1
	statusMsg := ""
	httpCode := http.StatusOK
	if isErr {
		spanStatus = 2
		statusMsg = cleanOutcome
		attrs["dos.law.error.code"] = cleanOutcome
		switch cleanOutcome {
		case "signature_invalid", "replay_expired":
			httpCode = http.StatusUnauthorized
		case "replay_duplicate":
			httpCode = http.StatusConflict
		case "payload_too_large":
			httpCode = http.StatusRequestEntityTooLarge
		default:
			httpCode = http.StatusBadRequest
		}
	}

	e.recordSpanAndMetrics(spanRecord{
		TraceID:      traceID,
		SpanID:       spanID,
		ParentSpanID: parentTC.SpanID,
		Name:         "dos.law.webhook " + cleanEvent,
		Kind:         2, // SPAN_KIND_SERVER
		StartTimeNs:  uint64(start.UnixNano()),
		EndTimeNs:    uint64(now.UnixNano()),
		StatusCode:   spanStatus,
		StatusMsg:    statusMsg,
		Attributes:   e.SanitizeAttributes(attrs),
	}, metricKey{
		Surface:    "webhook",
		Operation:  "webhookDelivery",
		StatusCode: httpCode,
		Outcome:    cleanOutcome,
	}, float64(duration.Microseconds())/1000.0, isErr)
}

// RecordEvidenceOutcome records low-cardinality legal evidence and citation verification
// outcomes (dos.law.answer_mode, dos.law.confidence, dos.law.citation.verdict) into a
// dedicated dos.law.client.evidence counter so Prometheus SLO alerts such as
// DosLawCitationVerifyFailClosedSpike and DosLawInsufficientEvidenceSpike fire accurately
// without double-counting dos.law.client.requests or skewing dos.law.client.duration.
func (e *Exporter) RecordEvidenceOutcome(
	ctx context.Context,
	operation string,
	answerMode doslaw.AnswerMode,
	confidence doslaw.ConfidenceLevel,
	citationVerdict doslaw.CitationVerdict,
) {
	now := time.Now()
	parentTC, _ := TraceFromContext(ctx)

	traceID := parentTC.TraceID
	if traceID == "" {
		traceID = newRandomHex(16)
	}
	spanID := newRandomHex(8)

	cleanOp := strings.TrimSpace(operation)
	if _, ok := allowedOperations[cleanOp]; !ok {
		cleanOp = "unknown"
	}

	cleanMode := ""
	if _, ok := allowedAnswerModes[answerMode]; ok {
		cleanMode = string(answerMode)
	}
	cleanConf := ""
	if _, ok := allowedConfidenceLevels[confidence]; ok {
		cleanConf = string(confidence)
	}
	cleanVerdict := ""
	if _, ok := allowedCitationVerdicts[citationVerdict]; ok {
		cleanVerdict = string(citationVerdict)
	}

	attrs := map[string]any{
		"dos.law.surface":   "rest",
		"dos.law.operation": cleanOp,
	}
	if cleanMode != "" {
		attrs["dos.law.answer_mode"] = cleanMode
	}
	if cleanConf != "" {
		attrs["dos.law.confidence"] = cleanConf
	}
	if cleanVerdict != "" {
		attrs["dos.law.citation.verdict"] = cleanVerdict
	}

	isAdverseVerdict := citationVerdict == doslaw.CitationVerdictContradicted ||
		citationVerdict == doslaw.CitationVerdictExpired ||
		citationVerdict == doslaw.CitationVerdictNotFound
	spanStatus := 1
	if isAdverseVerdict {
		spanStatus = 2
	}

	span := spanRecord{
		TraceID:      traceID,
		SpanID:       spanID,
		ParentSpanID: parentTC.SpanID,
		Name:         "dos.law.evidence " + cleanOp,
		Kind:         1, // SPAN_KIND_INTERNAL
		StartTimeNs:  uint64(now.UnixNano()),
		EndTimeNs:    uint64(now.UnixNano()),
		StatusCode:   spanStatus,
		Attributes:   e.SanitizeAttributes(attrs),
	}
	evKey := evidenceMetricKey{
		Operation:       cleanOp,
		AnswerMode:      cleanMode,
		Confidence:      cleanConf,
		CitationVerdict: cleanVerdict,
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	if len(e.spans) >= e.maxBufferedSpans {
		copy(e.spans, e.spans[1:])
		e.spans[len(e.spans)-1] = span
	} else {
		e.spans = append(e.spans, span)
	}
	e.evidenceCounts[evKey]++
}

// RecordHsTariffOutcome records bounded-cardinality HS Code / FTA tariff semantic
// attributes (dos.law.hs.*) and increments the dedicated dos.law.client.hs_tariff counter.
// High-cardinality dos.law.hs.code (validated 2/4/6/8 digits) and dos.law.hs.co_form are
// attached to spans only; Prometheus metric labels stay strictly bounded (operation, regime, level).
func (e *Exporter) RecordHsTariffOutcome(
	ctx context.Context,
	operation string,
	hsCode string,
	regime string,
	coForm string,
	level int,
) {
	now := time.Now()
	parentTC, _ := TraceFromContext(ctx)

	traceID := parentTC.TraceID
	if traceID == "" {
		traceID = newRandomHex(16)
	}
	spanID := newRandomHex(8)

	cleanOp := strings.TrimSpace(operation)
	if _, ok := allowedOperations[cleanOp]; !ok {
		cleanOp = "unknown"
	}
	cleanCode := strings.TrimSpace(hsCode)
	if !hsCodePattern.MatchString(cleanCode) {
		cleanCode = ""
	}
	cleanRegime := strings.ToUpper(strings.TrimSpace(regime))
	if _, ok := allowedHsRegimes[cleanRegime]; !ok {
		cleanRegime = ""
	}
	cleanLevel := 0
	if _, ok := allowedHsLevels[level]; ok {
		cleanLevel = level
	}
	cleanCoForm := e.RedactString(strings.TrimSpace(coForm))

	surface := "rest"
	if _, isMCP := mcpOperations[cleanOp]; isMCP {
		surface = "mcp"
	}

	attrs := map[string]any{
		"dos.law.surface":   surface,
		"dos.law.operation": cleanOp,
	}
	if cleanCode != "" {
		attrs["dos.law.hs.code"] = cleanCode
	}
	if cleanLevel > 0 {
		attrs["dos.law.hs.level"] = cleanLevel
	}
	if cleanRegime != "" {
		attrs["dos.law.hs.regime"] = cleanRegime
	}
	if cleanCoForm != "" {
		attrs["dos.law.hs.co_form"] = cleanCoForm
	}

	span := spanRecord{
		TraceID:      traceID,
		SpanID:       spanID,
		ParentSpanID: parentTC.SpanID,
		Name:         "dos.law.hs " + cleanOp,
		Kind:         1, // SPAN_KIND_INTERNAL
		StartTimeNs:  uint64(now.UnixNano()),
		EndTimeNs:    uint64(now.UnixNano()),
		StatusCode:   1,
		Attributes:   e.SanitizeAttributes(attrs),
	}
	key := hsMetricKey{
		Operation: cleanOp,
		Regime:    cleanRegime,
		Level:     cleanLevel,
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	if len(e.spans) >= e.maxBufferedSpans {
		copy(e.spans, e.spans[1:])
		e.spans[len(e.spans)-1] = span
	} else {
		e.spans = append(e.spans, span)
	}
	e.hsTariffCounts[key]++
}

// RecordProcedureOutcome records bounded-cardinality Administrative Procedure (TTHC)
// semantic attributes (dos.law.procedure.*) and increments dos.law.client.procedure.
// High-cardinality dos.law.procedure.code is placed on spans only.
func (e *Exporter) RecordProcedureOutcome(
	ctx context.Context,
	operation string,
	procedureCode string,
	level string,
	fullProcess bool,
	driftAlert bool,
	driftSeverity string,
) {
	now := time.Now()
	parentTC, _ := TraceFromContext(ctx)

	traceID := parentTC.TraceID
	if traceID == "" {
		traceID = newRandomHex(16)
	}
	spanID := newRandomHex(8)

	cleanOp := strings.TrimSpace(operation)
	if _, ok := allowedOperations[cleanOp]; !ok {
		cleanOp = "unknown"
	}
	cleanCode := e.RedactString(strings.TrimSpace(procedureCode))
	cleanLevel := strings.ToLower(strings.TrimSpace(level))
	if _, ok := allowedProcedureLevels[cleanLevel]; !ok {
		cleanLevel = ""
	}
	cleanSeverity := strings.ToLower(strings.TrimSpace(driftSeverity))
	if _, ok := allowedProcedureDriftSeverities[cleanSeverity]; !ok {
		cleanSeverity = ""
	}

	surface := "rest"
	if _, isMCP := mcpOperations[cleanOp]; isMCP {
		surface = "mcp"
	}

	attrs := map[string]any{
		"dos.law.surface":                surface,
		"dos.law.operation":              cleanOp,
		"dos.law.procedure.full_process": fullProcess,
		"dos.law.procedure.drift_alert":  driftAlert,
	}
	if cleanCode != "" {
		attrs["dos.law.procedure.code"] = cleanCode
	}
	if cleanLevel != "" {
		attrs["dos.law.procedure.level"] = cleanLevel
	}
	if cleanSeverity != "" {
		attrs["dos.law.procedure.drift_severity"] = cleanSeverity
	}

	spanStatus := 1
	if driftAlert && (cleanSeverity == "expired" || cleanSeverity == "partially_repealed") {
		spanStatus = 2
	}

	span := spanRecord{
		TraceID:      traceID,
		SpanID:       spanID,
		ParentSpanID: parentTC.SpanID,
		Name:         "dos.law.procedure " + cleanOp,
		Kind:         1, // SPAN_KIND_INTERNAL
		StartTimeNs:  uint64(now.UnixNano()),
		EndTimeNs:    uint64(now.UnixNano()),
		StatusCode:   spanStatus,
		Attributes:   e.SanitizeAttributes(attrs),
	}
	key := procedureMetricKey{
		Operation:     cleanOp,
		Level:         cleanLevel,
		FullProcess:   fullProcess,
		DriftAlert:    driftAlert,
		DriftSeverity: cleanSeverity,
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	if len(e.spans) >= e.maxBufferedSpans {
		copy(e.spans, e.spans[1:])
		e.spans[len(e.spans)-1] = span
	} else {
		e.spans = append(e.spans, span)
	}
	e.procedureCounts[key]++
}

// RecordTemplateOutcome records bounded-cardinality Legal Template & Curated Contract
// semantic attributes (dos.law.template.*) and increments dos.law.client.template.
func (e *Exporter) RecordTemplateOutcome(
	ctx context.Context,
	operation string,
	sourceType string,
	effectivenessStatus string,
	fileType string,
) {
	now := time.Now()
	parentTC, _ := TraceFromContext(ctx)

	traceID := parentTC.TraceID
	if traceID == "" {
		traceID = newRandomHex(16)
	}
	spanID := newRandomHex(8)

	cleanOp := strings.TrimSpace(operation)
	if _, ok := allowedOperations[cleanOp]; !ok {
		cleanOp = "unknown"
	}
	cleanSource := strings.ToLower(strings.TrimSpace(sourceType))
	if _, ok := allowedTemplateSourceTypes[cleanSource]; !ok {
		cleanSource = ""
	}
	cleanEff := strings.ToLower(strings.TrimSpace(effectivenessStatus))
	if _, ok := allowedTemplateEffectiveness[cleanEff]; !ok {
		cleanEff = ""
	}
	cleanFile := strings.ToLower(strings.TrimSpace(fileType))
	if _, ok := allowedTemplateFileTypes[cleanFile]; !ok {
		cleanFile = ""
	}

	surface := "rest"
	if _, isMCP := mcpOperations[cleanOp]; isMCP {
		surface = "mcp"
	}

	attrs := map[string]any{
		"dos.law.surface":   surface,
		"dos.law.operation": cleanOp,
	}
	if cleanSource != "" {
		attrs["dos.law.template.source_type"] = cleanSource
	}
	if cleanEff != "" {
		attrs["dos.law.template.effectiveness_status"] = cleanEff
	}
	if cleanFile != "" {
		attrs["dos.law.template.file_type"] = cleanFile
	}

	spanStatus := 1
	if cleanEff == "expired" {
		spanStatus = 2
	}

	span := spanRecord{
		TraceID:      traceID,
		SpanID:       spanID,
		ParentSpanID: parentTC.SpanID,
		Name:         "dos.law.template " + cleanOp,
		Kind:         1, // SPAN_KIND_INTERNAL
		StartTimeNs:  uint64(now.UnixNano()),
		EndTimeNs:    uint64(now.UnixNano()),
		StatusCode:   spanStatus,
		Attributes:   e.SanitizeAttributes(attrs),
	}
	key := templateMetricKey{
		Operation:           cleanOp,
		SourceType:          cleanSource,
		EffectivenessStatus: cleanEff,
		FileType:            cleanFile,
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	if len(e.spans) >= e.maxBufferedSpans {
		copy(e.spans, e.spans[1:])
		e.spans[len(e.spans)-1] = span
	} else {
		e.spans = append(e.spans, span)
	}
	e.templateCounts[key]++
}

func (e *Exporter) recordSpanAndMetrics(span spanRecord, key metricKey, durationMs float64, isErr bool) {
	e.mu.Lock()
	defer e.mu.Unlock()

	if len(e.spans) >= e.maxBufferedSpans {
		copy(e.spans, e.spans[1:])
		e.spans[len(e.spans)-1] = span
	} else {
		e.spans = append(e.spans, span)
	}

	e.requests[key]++
	if isErr {
		e.errCounts[key]++
	}

	hist, ok := e.durations[key]
	if !ok {
		hist = &histogramState{
			Min:          durationMs,
			Max:          durationMs,
			BucketCounts: make([]uint64, len(DefaultLatencyBucketsMs)+1),
		}
		e.durations[key] = hist
	}
	hist.Count++
	hist.Sum += durationMs
	if durationMs < hist.Min {
		hist.Min = durationMs
	}
	if durationMs > hist.Max {
		hist.Max = durationMs
	}
	bucketIdx := len(DefaultLatencyBucketsMs)
	for i, bound := range DefaultLatencyBucketsMs {
		if durationMs <= bound {
			bucketIdx = i
			break
		}
	}
	hist.BucketCounts[bucketIdx]++
}

// RedactString scrubs API keys, Bearer tokens, HMAC v1 signatures, configured secrets,
// and Vietnamese taxpayer identifiers (10-digit MST / 10-3 branch / 12-digit CCCD).
func (e *Exporter) RedactString(s string) string {
	out := s
	for _, secret := range e.redactSecrets {
		if secret != "" {
			out = strings.ReplaceAll(out, secret, "[REDACTED_SECRET]")
		}
	}
	if uuidPattern.MatchString(strings.TrimSpace(out)) {
		return strings.TrimSpace(out)
	}
	out = apiKeyPattern.ReplaceAllString(out, "[REDACTED_API_KEY]")
	out = bearerPattern.ReplaceAllString(out, "Bearer [REDACTED]")
	out = signaturePattern.ReplaceAllString(out, "v1=[REDACTED_SIGNATURE]")
	out = taxCodePattern.ReplaceAllString(out, "[REDACTED_TAX_CODE]")

	if utf8.RuneCountInString(out) > maxAttributeRunes {
		runes := []rune(out)
		out = string(runes[:maxAttributeRunes]) + "..."
	}
	return out
}

// SanitizeAttributes drops forbidden secret/PII keys and redacts string values.
func (e *Exporter) SanitizeAttributes(in map[string]any) map[string]any {
	out := make(map[string]any, len(in))
	for k, v := range in {
		lowerKey := strings.ToLower(strings.TrimSpace(k))
		if lowerKey == "" {
			continue
		}
		if _, blocked := secretKeyNames[lowerKey]; blocked {
			continue
		}
		if strings.Contains(lowerKey, "secret") || strings.Contains(lowerKey, "password") || strings.Contains(lowerKey, "token") {
			continue
		}
		switch typed := v.(type) {
		case string:
			out[k] = e.RedactString(typed)
		case int, int64, float64, bool:
			out[k] = typed
		default:
			out[k] = e.RedactString(fmt.Sprint(v))
		}
	}
	return out
}

// Flush exports all buffered spans to <Endpoint>/v1/traces and current metrics to <Endpoint>/v1/metrics
// using OTLP/HTTP JSON (application/json).
func (e *Exporter) Flush(ctx context.Context) error {
	e.mu.Lock()
	spans := make([]spanRecord, len(e.spans))
	copy(spans, e.spans)
	e.spans = e.spans[:0]

	reqSnap := make(map[metricKey]int64, len(e.requests))
	for k, v := range e.requests {
		reqSnap[k] = v
	}
	errSnap := make(map[metricKey]int64, len(e.errCounts))
	for k, v := range e.errCounts {
		errSnap[k] = v
	}
	durSnap := make(map[metricKey]histogramState, len(e.durations))
	for k, v := range e.durations {
		bc := make([]uint64, len(v.BucketCounts))
		copy(bc, v.BucketCounts)
		durSnap[k] = histogramState{
			Count:        v.Count,
			Sum:          v.Sum,
			Min:          v.Min,
			Max:          v.Max,
			BucketCounts: bc,
		}
	}
	evSnap := make(map[evidenceMetricKey]int64, len(e.evidenceCounts))
	for k, v := range e.evidenceCounts {
		evSnap[k] = v
	}
	hsSnap := make(map[hsMetricKey]int64, len(e.hsTariffCounts))
	for k, v := range e.hsTariffCounts {
		hsSnap[k] = v
	}
	procSnap := make(map[procedureMetricKey]int64, len(e.procedureCounts))
	for k, v := range e.procedureCounts {
		procSnap[k] = v
	}
	tmplSnap := make(map[templateMetricKey]int64, len(e.templateCounts))
	for k, v := range e.templateCounts {
		tmplSnap[k] = v
	}
	startUnix := e.startUnix
	e.mu.Unlock()

	var flushErrs []error
	if len(spans) > 0 {
		tracePayload := e.buildTracesPayload(spans)
		if err := e.postOTLP(ctx, "/v1/traces", tracePayload); err != nil {
			e.requeueSpans(spans)
			flushErrs = append(flushErrs, err)
		}
	}
	if len(reqSnap) > 0 || len(errSnap) > 0 || len(durSnap) > 0 || len(evSnap) > 0 || len(hsSnap) > 0 || len(procSnap) > 0 || len(tmplSnap) > 0 {
		metricsPayload := e.buildMetricsPayload(startUnix, uint64(time.Now().UnixNano()), reqSnap, errSnap, durSnap, evSnap, hsSnap, procSnap, tmplSnap)
		if err := e.postOTLP(ctx, "/v1/metrics", metricsPayload); err != nil {
			flushErrs = append(flushErrs, err)
		}
	}
	return errors.Join(flushErrs...)
}

func (e *Exporter) requeueSpans(failed []spanRecord) {
	if len(failed) == 0 {
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()

	combined := make([]spanRecord, 0, len(failed)+len(e.spans))
	combined = append(combined, failed...)
	combined = append(combined, e.spans...)
	if len(combined) > e.maxBufferedSpans {
		combined = combined[len(combined)-e.maxBufferedSpans:]
	}
	e.spans = combined
}

func (e *Exporter) postOTLP(ctx context.Context, path string, payload any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("observabilityotel: marshal OTLP payload for %s: %w", path, err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.endpoint+path, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("observabilityotel: build OTLP request for %s: %w", path, err)
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range e.exportHeaders {
		req.Header.Set(k, v)
	}

	resp, err := e.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("observabilityotel: POST %s failed: %w", path, err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("observabilityotel: OTLP collector %s returned HTTP %d", path, resp.StatusCode)
	}
	return nil
}

// ClassifyRequest maps a DOS Legal API HTTP method and path to (surface, dos.law.operation, parameterized http.route)
// covering all 37 canonical REST v1 operations and the MCP Streamable HTTP endpoint.
func ClassifyRequest(method, rawPath string) (surface, operation, route string) {
	m := strings.ToUpper(strings.TrimSpace(method))
	p := strings.TrimRight(strings.TrimSpace(rawPath), "/")
	if p == "" {
		p = "/"
	}

	if p == "/mcp/law" || strings.HasSuffix(p, "/mcp/law") {
		return "mcp", "mcpJsonRpc", "/mcp/law"
	}

	// Normalize optional /v1/law prefix so both full gateway URLs and base-path test URLs match.
	rel := p
	if idx := strings.Index(p, "/v1/law"); idx >= 0 {
		rel = p[idx+len("/v1/law"):]
		if rel == "" {
			rel = "/"
		}
	}

	switch {
	case m == http.MethodPost && rel == "/search":
		return "rest", "searchLaws", "/v1/law/search"
	case m == http.MethodGet && rel == "/article":
		return "rest", "getArticle", "/v1/law/article"
	case m == http.MethodGet && rel == "/as-of":
		return "rest", "getLawAsOf", "/v1/law/as-of"
	case m == http.MethodPost && rel == "/effectiveness":
		return "rest", "checkEffectiveness", "/v1/law/effectiveness"
	case m == http.MethodPost && rel == "/compare":
		return "rest", "compareVersions", "/v1/law/compare"
	case m == http.MethodPost && rel == "/related":
		return "rest", "getRelatedLaws", "/v1/law/related"
	case m == http.MethodPost && rel == "/recent-changes":
		return "rest", "getRecentChanges", "/v1/law/recent-changes"
	case m == http.MethodGet && rel == "/catalog":
		return "rest", "browseCatalog", "/v1/law/catalog"
	case m == http.MethodPost && rel == "/wiki/topics":
		return "rest", "getWikiTopic", "/v1/law/wiki/topics"
	case m == http.MethodGet && strings.HasPrefix(rel, "/wiki/topics/"):
		return "rest", "getWikiTopicBySlug", "/v1/law/wiki/topics/{slug}"
	case m == http.MethodPost && rel == "/citations/verify":
		return "rest", "verifyCitation", "/v1/law/citations/verify"
	case m == http.MethodPost && rel == "/compliance/obligations":
		return "rest", "checkObligations", "/v1/law/compliance/obligations"
	case m == http.MethodPost && rel == "/compliance/impact":
		return "rest", "assessRegulatoryImpact", "/v1/law/compliance/impact"
	case m == http.MethodPost && rel == "/watch/subscriptions":
		return "rest", "subscribeChanges", "/v1/law/watch/subscriptions"
	case m == http.MethodGet && rel == "/watch/subscriptions":
		return "rest", "listWatchSubscriptions", "/v1/law/watch/subscriptions"
	case m == http.MethodDelete && strings.HasPrefix(rel, "/watch/subscriptions/"):
		return "rest", "deleteWatchSubscription", "/v1/law/watch/subscriptions/{id}"
	case m == http.MethodPost && rel == "/feedback":
		return "rest", "submitFeedback", "/v1/law/feedback"
	case m == http.MethodGet && rel == "/annotations":
		return "rest", "listAnnotations", "/v1/law/annotations"
	case m == http.MethodPost && rel == "/annotations":
		return "rest", "createAnnotation", "/v1/law/annotations"
	case m == http.MethodDelete && strings.HasPrefix(rel, "/annotations/"):
		return "rest", "deleteAnnotation", "/v1/law/annotations/{id}"
	case m == http.MethodGet && rel == "/entitlements":
		return "rest", "getEntitlements", "/v1/law/entitlements"
	case m == http.MethodPost && rel == "/risk/lookup":
		return "rest", "checkBusinessRisk", "/v1/law/risk/lookup"
	case m == http.MethodPost && rel == "/risk/invoice-check":
		return "rest", "checkInvoiceVendorRisk", "/v1/law/risk/invoice-check"
	case m == http.MethodGet && rel == "/risk/watchlist":
		return "rest", "listMstWatchlist", "/v1/law/risk/watchlist"
	case m == http.MethodPost && rel == "/risk/watchlist":
		return "rest", "addMstWatchlistItems", "/v1/law/risk/watchlist"
	case m == http.MethodDelete && strings.HasPrefix(rel, "/risk/watchlist/"):
		return "rest", "deleteMstWatchlistItem", "/v1/law/risk/watchlist/{id}"
	case m == http.MethodPost && rel == "/risk/corrections":
		return "rest", "createBusinessRiskCorrection", "/v1/law/risk/corrections"
	case m == http.MethodGet && rel == "/case-law":
		return "rest", "searchCaseLawPrecedents", "/v1/law/case-law"
	case m == http.MethodGet && strings.HasPrefix(rel, "/case-law/"):
		return "rest", "getCaseLawPrecedent", "/v1/law/case-law/{slug}"
	case m == http.MethodGet && rel == "/templates":
		return "rest", "listTemplates", "/v1/law/templates"
	case m == http.MethodGet && strings.HasPrefix(rel, "/templates/") && strings.HasSuffix(rel, "/docx"):
		return "rest", "downloadTemplateDocx", "/v1/law/templates/{id}/docx"
	case m == http.MethodGet && strings.HasPrefix(rel, "/templates/"):
		return "rest", "getTemplateById", "/v1/law/templates/{id}"
	case m == http.MethodGet && rel == "/hs-codes":
		return "rest", "searchHsCodes", "/v1/law/hs-codes"
	case m == http.MethodPost && rel == "/hs-codes/calculate":
		return "rest", "calculateHsTariff", "/v1/law/hs-codes/calculate"
	case m == http.MethodGet && strings.HasPrefix(rel, "/hs-codes/"):
		return "rest", "getHsCodeDetail", "/v1/law/hs-codes/{code}"
	case m == http.MethodGet && rel == "/procedures":
		return "rest", "searchProcedures", "/v1/law/procedures"
	case m == http.MethodGet && strings.HasPrefix(rel, "/procedures/"):
		return "rest", "getProcedure", "/v1/law/procedures/{codeOrSlug}"
	default:
		return "rest", "unknown", "/v1/law/unknown"
	}
}

// --- OTLP/HTTP JSON v1 wire types ---

type otlpKeyValue struct {
	Key   string       `json:"key"`
	Value otlpAnyValue `json:"value"`
}

type otlpAnyValue struct {
	StringValue *string  `json:"stringValue,omitempty"`
	IntValue    *string  `json:"intValue,omitempty"`
	DoubleValue *float64 `json:"doubleValue,omitempty"`
	BoolValue   *bool    `json:"boolValue,omitempty"`
}

type otlpResource struct {
	Attributes []otlpKeyValue `json:"attributes"`
}

type otlpScope struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

type otlpTracesPayload struct {
	ResourceSpans []otlpResourceSpans `json:"resourceSpans"`
}

type otlpResourceSpans struct {
	Resource   otlpResource     `json:"resource"`
	ScopeSpans []otlpScopeSpans `json:"scopeSpans"`
}

type otlpScopeSpans struct {
	Scope otlpScope  `json:"scope"`
	Spans []otlpSpan `json:"spans"`
}

type otlpSpan struct {
	TraceID           string         `json:"traceId"`
	SpanID            string         `json:"spanId"`
	ParentSpanID      string         `json:"parentSpanId,omitempty"`
	Name              string         `json:"name"`
	Kind              int            `json:"kind"`
	StartTimeUnixNano string         `json:"startTimeUnixNano"`
	EndTimeUnixNano   string         `json:"endTimeUnixNano"`
	Attributes        []otlpKeyValue `json:"attributes,omitempty"`
	Status            otlpStatus     `json:"status"`
}

type otlpStatus struct {
	Code    int    `json:"code"`
	Message string `json:"message,omitempty"`
}

type otlpMetricsPayload struct {
	ResourceMetrics []otlpResourceMetrics `json:"resourceMetrics"`
}

type otlpResourceMetrics struct {
	Resource     otlpResource       `json:"resource"`
	ScopeMetrics []otlpScopeMetrics `json:"scopeMetrics"`
}

type otlpScopeMetrics struct {
	Scope   otlpScope    `json:"scope"`
	Metrics []otlpMetric `json:"metrics"`
}

type otlpMetric struct {
	Name        string         `json:"name"`
	Description string         `json:"description,omitempty"`
	Unit        string         `json:"unit,omitempty"`
	Sum         *otlpSum       `json:"sum,omitempty"`
	Histogram   *otlpHistogram `json:"histogram,omitempty"`
}

type otlpSum struct {
	DataPoints             []otlpNumberDataPoint `json:"dataPoints"`
	AggregationTemporality int                   `json:"aggregationTemporality"` // 2 = CUMULATIVE
	IsMonotonic            bool                  `json:"isMonotonic"`
}

type otlpNumberDataPoint struct {
	Attributes        []otlpKeyValue `json:"attributes,omitempty"`
	StartTimeUnixNano string         `json:"startTimeUnixNano"`
	TimeUnixNano      string         `json:"timeUnixNano"`
	AsInt             string         `json:"asInt"`
}

type otlpHistogram struct {
	DataPoints             []otlpHistogramDataPoint `json:"dataPoints"`
	AggregationTemporality int                      `json:"aggregationTemporality"` // 2 = CUMULATIVE
}

type otlpHistogramDataPoint struct {
	Attributes        []otlpKeyValue `json:"attributes,omitempty"`
	StartTimeUnixNano string         `json:"startTimeUnixNano"`
	TimeUnixNano      string         `json:"timeUnixNano"`
	Count             string         `json:"count"`
	Sum               float64        `json:"sum"`
	Min               float64        `json:"min"`
	Max               float64        `json:"max"`
	BucketCounts      []string       `json:"bucketCounts"`
	ExplicitBounds    []float64      `json:"explicitBounds"`
}

func (e *Exporter) resourceAttributes() []otlpKeyValue {
	attrs := map[string]any{
		"service.name":        e.serviceName,
		"service.version":     e.serviceVersion,
		"dos.law.sdk.name":    "doslaw-go",
		"dos.law.sdk.version": doslaw.SDKVersion,
	}
	if e.environment != "" {
		attrs["deployment.environment.name"] = e.environment
	}
	return toOTLPAttributes(attrs)
}

func (e *Exporter) buildTracesPayload(spans []spanRecord) otlpTracesPayload {
	outSpans := make([]otlpSpan, 0, len(spans))
	for _, s := range spans {
		outSpans = append(outSpans, otlpSpan{
			TraceID:           s.TraceID,
			SpanID:            s.SpanID,
			ParentSpanID:      s.ParentSpanID,
			Name:              s.Name,
			Kind:              s.Kind,
			StartTimeUnixNano: strconv.FormatUint(s.StartTimeNs, 10),
			EndTimeUnixNano:   strconv.FormatUint(s.EndTimeNs, 10),
			Attributes:        toOTLPAttributes(s.Attributes),
			Status: otlpStatus{
				Code:    s.StatusCode,
				Message: s.StatusMsg,
			},
		})
	}
	return otlpTracesPayload{
		ResourceSpans: []otlpResourceSpans{
			{
				Resource: otlpResource{Attributes: e.resourceAttributes()},
				ScopeSpans: []otlpScopeSpans{
					{
						Scope: otlpScope{
							Name:    InstrumentationScopeName,
							Version: doslaw.SDKVersion,
						},
						Spans: outSpans,
					},
				},
			},
		},
	}
}

func (e *Exporter) buildMetricsPayload(
	startUnix, nowUnix uint64,
	reqSnap, errSnap map[metricKey]int64,
	durSnap map[metricKey]histogramState,
	evSnap map[evidenceMetricKey]int64,
	hsSnap map[hsMetricKey]int64,
	procSnap map[procedureMetricKey]int64,
	tmplSnap map[templateMetricKey]int64,
) otlpMetricsPayload {
	startStr := strconv.FormatUint(startUnix, 10)
	nowStr := strconv.FormatUint(nowUnix, 10)

	var metrics []otlpMetric
	if len(reqSnap) > 0 {
		points := make([]otlpNumberDataPoint, 0, len(reqSnap))
		for k, v := range reqSnap {
			points = append(points, otlpNumberDataPoint{
				Attributes:        metricKeyAttrs(k),
				StartTimeUnixNano: startStr,
				TimeUnixNano:      nowStr,
				AsInt:             strconv.FormatInt(v, 10),
			})
		}
		metrics = append(metrics, otlpMetric{
			Name:        "dos.law.client.requests",
			Description: "Total DOS Legal API requests and webhook deliveries observed",
			Unit:        "{request}",
			Sum: &otlpSum{
				DataPoints:             points,
				AggregationTemporality: 2,
				IsMonotonic:            true,
			},
		})
	}
	if len(errSnap) > 0 {
		points := make([]otlpNumberDataPoint, 0, len(errSnap))
		for k, v := range errSnap {
			points = append(points, otlpNumberDataPoint{
				Attributes:        metricKeyAttrs(k),
				StartTimeUnixNano: startStr,
				TimeUnixNano:      nowStr,
				AsInt:             strconv.FormatInt(v, 10),
			})
		}
		metrics = append(metrics, otlpMetric{
			Name:        "dos.law.client.errors",
			Description: "Total failed DOS Legal API requests and rejected webhook deliveries",
			Unit:        "{error}",
			Sum: &otlpSum{
				DataPoints:             points,
				AggregationTemporality: 2,
				IsMonotonic:            true,
			},
		})
	}
	if len(durSnap) > 0 {
		points := make([]otlpHistogramDataPoint, 0, len(durSnap))
		for k, h := range durSnap {
			counts := make([]string, len(h.BucketCounts))
			for i, c := range h.BucketCounts {
				counts[i] = strconv.FormatUint(c, 10)
			}
			points = append(points, otlpHistogramDataPoint{
				Attributes:        metricKeyAttrs(k),
				StartTimeUnixNano: startStr,
				TimeUnixNano:      nowStr,
				Count:             strconv.FormatUint(h.Count, 10),
				Sum:               h.Sum,
				Min:               h.Min,
				Max:               h.Max,
				BucketCounts:      counts,
				ExplicitBounds:    DefaultLatencyBucketsMs,
			})
		}
		metrics = append(metrics, otlpMetric{
			Name:        "dos.law.client.duration",
			Description: "End-to-end latency of DOS Legal API calls and webhook processing",
			Unit:        "ms",
			Histogram: &otlpHistogram{
				DataPoints:             points,
				AggregationTemporality: 2,
			},
		})
	}

	if len(evSnap) > 0 {
		points := make([]otlpNumberDataPoint, 0, len(evSnap))
		for k, v := range evSnap {
			points = append(points, otlpNumberDataPoint{
				Attributes:        evidenceMetricKeyAttrs(k),
				StartTimeUnixNano: startStr,
				TimeUnixNano:      nowStr,
				AsInt:             strconv.FormatInt(v, 10),
			})
		}
		metrics = append(metrics, otlpMetric{
			Name:        "dos.law.client.evidence",
			Description: "Total DOS Legal EvidencePack confidence and citation verification outcomes",
			Unit:        "{outcome}",
			Sum: &otlpSum{
				DataPoints:             points,
				AggregationTemporality: 2,
				IsMonotonic:            true,
			},
		})
	}
	if len(hsSnap) > 0 {
		points := make([]otlpNumberDataPoint, 0, len(hsSnap))
		for k, v := range hsSnap {
			points = append(points, otlpNumberDataPoint{
				Attributes:        hsMetricKeyAttrs(k),
				StartTimeUnixNano: startStr,
				TimeUnixNano:      nowStr,
				AsInt:             strconv.FormatInt(v, 10),
			})
		}
		metrics = append(metrics, otlpMetric{
			Name:        "dos.law.client.hs_tariff",
			Description: "Total DOS Legal HS Code and FTA tariff lookups and calculations",
			Unit:        "{outcome}",
			Sum: &otlpSum{
				DataPoints:             points,
				AggregationTemporality: 2,
				IsMonotonic:            true,
			},
		})
	}
	if len(procSnap) > 0 {
		points := make([]otlpNumberDataPoint, 0, len(procSnap))
		for k, v := range procSnap {
			points = append(points, otlpNumberDataPoint{
				Attributes:        procedureMetricKeyAttrs(k),
				StartTimeUnixNano: startStr,
				TimeUnixNano:      nowStr,
				AsInt:             strconv.FormatInt(v, 10),
			})
		}
		metrics = append(metrics, otlpMetric{
			Name:        "dos.law.client.procedure",
			Description: "Total DOS Legal Administrative Procedure (TTHC) outcomes and legal-basis drift alerts",
			Unit:        "{outcome}",
			Sum: &otlpSum{
				DataPoints:             points,
				AggregationTemporality: 2,
				IsMonotonic:            true,
			},
		})
	}
	if len(tmplSnap) > 0 {
		points := make([]otlpNumberDataPoint, 0, len(tmplSnap))
		for k, v := range tmplSnap {
			points = append(points, otlpNumberDataPoint{
				Attributes:        templateMetricKeyAttrs(k),
				StartTimeUnixNano: startStr,
				TimeUnixNano:      nowStr,
				AsInt:             strconv.FormatInt(v, 10),
			})
		}
		metrics = append(metrics, otlpMetric{
			Name:        "dos.law.client.template",
			Description: "Total DOS Legal Template & Curated Contract lookup and download outcomes",
			Unit:        "{outcome}",
			Sum: &otlpSum{
				DataPoints:             points,
				AggregationTemporality: 2,
				IsMonotonic:            true,
			},
		})
	}

	return otlpMetricsPayload{
		ResourceMetrics: []otlpResourceMetrics{
			{
				Resource: otlpResource{Attributes: e.resourceAttributes()},
				ScopeMetrics: []otlpScopeMetrics{
					{
						Scope: otlpScope{
							Name:    InstrumentationScopeName,
							Version: doslaw.SDKVersion,
						},
						Metrics: metrics,
					},
				},
			},
		},
	}
}

func metricKeyAttrs(k metricKey) []otlpKeyValue {
	return toOTLPAttributes(map[string]any{
		"dos.law.surface":           k.Surface,
		"dos.law.operation":         k.Operation,
		"http.response.status_code": k.StatusCode,
		"dos.law.outcome":           k.Outcome,
	})
}

func evidenceMetricKeyAttrs(k evidenceMetricKey) []otlpKeyValue {
	attrs := map[string]any{
		"dos.law.operation": k.Operation,
	}
	if k.AnswerMode != "" {
		attrs["dos.law.answer_mode"] = k.AnswerMode
	}
	if k.Confidence != "" {
		attrs["dos.law.confidence"] = k.Confidence
	}
	if k.CitationVerdict != "" {
		attrs["dos.law.citation.verdict"] = k.CitationVerdict
	}
	return toOTLPAttributes(attrs)
}

func hsMetricKeyAttrs(k hsMetricKey) []otlpKeyValue {
	attrs := map[string]any{
		"dos.law.operation": k.Operation,
	}
	if k.Regime != "" {
		attrs["dos.law.hs.regime"] = k.Regime
	}
	if k.Level > 0 {
		attrs["dos.law.hs.level"] = k.Level
	}
	return toOTLPAttributes(attrs)
}

func procedureMetricKeyAttrs(k procedureMetricKey) []otlpKeyValue {
	attrs := map[string]any{
		"dos.law.operation":              k.Operation,
		"dos.law.procedure.full_process": k.FullProcess,
		"dos.law.procedure.drift_alert":  k.DriftAlert,
	}
	if k.Level != "" {
		attrs["dos.law.procedure.level"] = k.Level
	}
	if k.DriftSeverity != "" {
		attrs["dos.law.procedure.drift_severity"] = k.DriftSeverity
	}
	return toOTLPAttributes(attrs)
}

func templateMetricKeyAttrs(k templateMetricKey) []otlpKeyValue {
	attrs := map[string]any{
		"dos.law.operation": k.Operation,
	}
	if k.SourceType != "" {
		attrs["dos.law.template.source_type"] = k.SourceType
	}
	if k.EffectivenessStatus != "" {
		attrs["dos.law.template.effectiveness_status"] = k.EffectivenessStatus
	}
	if k.FileType != "" {
		attrs["dos.law.template.file_type"] = k.FileType
	}
	return toOTLPAttributes(attrs)
}

func toOTLPAttributes(attrs map[string]any) []otlpKeyValue {
	keys := make([]string, 0, len(attrs))
	for k := range attrs {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	out := make([]otlpKeyValue, 0, len(keys))
	for _, k := range keys {
		v := attrs[k]
		var av otlpAnyValue
		switch typed := v.(type) {
		case string:
			s := typed
			av.StringValue = &s
		case int:
			iv := strconv.Itoa(typed)
			av.IntValue = &iv
		case int64:
			iv := strconv.FormatInt(typed, 10)
			av.IntValue = &iv
		case float64:
			fv := typed
			av.DoubleValue = &fv
		case bool:
			bv := typed
			av.BoolValue = &bv
		default:
			s := fmt.Sprint(v)
			av.StringValue = &s
		}
		out = append(out, otlpKeyValue{Key: k, Value: av})
	}
	return out
}

func newRandomHex(numBytes int) string {
	b := make([]byte, numBytes)
	for {
		if _, err := rand.Read(b); err != nil {
			// Fallback should never happen on modern OS CSPRNGs; ensure non-zero.
			b[numBytes-1] = 1
			return hex.EncodeToString(b)
		}
		h := hex.EncodeToString(b)
		if !isAllZeroHex(h) {
			return h
		}
	}
}

func isAllZeroHex(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] != '0' {
			return false
		}
	}
	return true
}
