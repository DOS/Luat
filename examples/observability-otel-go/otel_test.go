package observabilityotel

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	doslaw "github.com/DOS/Luat/sdks/go"
)

func TestValidateOTLPEndpoint_SSRFGuard(t *testing.T) {
	allowed := []string{
		"https://otel.example.com:4318",
		"https://otlp.observability.internal/otlp/",
		"http://127.0.0.1:4318",
		"http://localhost:4318",
		"http://[::1]:4318",
	}
	for _, raw := range allowed {
		got, err := ValidateOTLPEndpoint(raw)
		if err != nil {
			t.Fatalf("expected endpoint %q to be allowed, got error: %v", raw, err)
		}
		if strings.HasSuffix(got, "/") {
			t.Fatalf("expected trailing slash trimmed for %q, got %q", raw, got)
		}
	}

	blocked := []string{
		"",
		"   ",
		"http://169.254.169.254/latest/meta-data",
		"https://169.254.169.254:4318",
		"http://10.0.0.12:4318",
		"http://collector.internal:4318",
		"https://0.0.0.0:4318",
		"https://[::]:4318",
		"https://[fe80::1]:4318",
		"https://[fe80::1%25eth0]:4318",
		"https://metadata.google.internal:4318",
		"https://metadata.goog:4318",
		"ftp://localhost:4318",
		"file:///etc/passwd",
		"https://user:pass@otel.example.com:4318",
		"https://otel.example.com:4318?token=secret",
		"https://otel.example.com:4318?",
		"https://otel.example.com:4318#frag",
		"https://otel.example.com:4318#",
		"https://otel.example.com:99999",
		"https://otel.example.com:4318/v1 traces",
	}
	for _, raw := range blocked {
		if _, err := ValidateOTLPEndpoint(raw); err == nil {
			t.Fatalf("expected endpoint %q to be rejected by SSRF guard", raw)
		}
	}
}

func TestRoundTripper_TraceparentPropagationAndOTLPExport(t *testing.T) {
	var (
		mu              sync.Mutex
		seenTraceparent []string
		tracePayloads   []string
		metricPayloads  []string
	)

	mockCollector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		mu.Lock()
		switch r.URL.Path {
		case "/v1/traces":
			tracePayloads = append(tracePayloads, string(body))
		case "/v1/metrics":
			metricPayloads = append(metricPayloads, string(body))
		default:
			mu.Unlock()
			w.WriteHeader(http.StatusNotFound)
			return
		}
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"partialSuccess":{}}`))
	}))
	defer mockCollector.Close()

	mockLawAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seenTraceparent = append(seenTraceparent, r.Header.Get("traceparent"))
		mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Request-Id", "req-0195-test-trace")
		w.Header().Set("X-RateLimit-Remaining", "42")

		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/v1/law/search":
			_, _ = w.Write([]byte(`{"query_as_of_date":"2026-07-01","answer_mode":"knowledge","confidence":"high","evidence":[],"wiki_context":[],"warnings":[]}`))
		case r.Method == http.MethodGet && r.URL.Path == "/v1/law/wiki/topics/hoa-don-dien-tu":
			_, _ = w.Write([]byte(`{"page_id":"p1","slug":"hoa-don-dien-tu","category":"tax","title":"E-Invoice","summary_md":"Summary","as_of_date":"2026-07-01","verification_status":"verified","source_version_ids":[]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"type":"not_found","code":"NOT_FOUND","message":"not found"}}`))
		}
	}))
	defer mockLawAPI.Close()

	exporter, err := NewExporter(Config{
		Endpoint:    mockCollector.URL,
		ServiceName: "legal-compliance-svc",
		Environment: "test",
	})
	if err != nil {
		t.Fatalf("NewExporter failed: %v", err)
	}

	hc := &http.Client{
		Transport: NewTransport(http.DefaultTransport, exporter),
	}
	client, err := doslaw.NewClient(
		"dos_sk_test_001",
		doslaw.WithBaseURL(mockLawAPI.URL+"/v1/law"),
		doslaw.WithHTTPClient(hc),
	)
	if err != nil {
		t.Fatalf("doslaw.NewClient failed: %v", err)
	}

	parentTraceID := "4bf92f3577b34da6a3ce929d0e0e4736"
	parentSpanID := "00f067aa0ba902b7"
	ctx := ContextWithTrace(context.Background(), TraceContext{
		TraceID:    parentTraceID,
		SpanID:     parentSpanID,
		TraceFlags: "01",
		DeliveryID: "01950000-0000-7000-8000-000000000002",
	})

	if _, err := client.SearchLaws(ctx, &doslaw.SearchLawsRequest{Query: "hóa đơn điện tử"}); err != nil {
		t.Fatalf("SearchLaws failed: %v", err)
	}
	if _, err := client.GetWikiTopicBySlug(ctx, "hoa-don-dien-tu", nil); err != nil {
		t.Fatalf("GetWikiTopicBySlug failed: %v", err)
	}

	if err := exporter.Flush(context.Background()); err != nil {
		t.Fatalf("Flush failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()

	if len(seenTraceparent) != 2 {
		t.Fatalf("expected 2 outbound requests, saw %d", len(seenTraceparent))
	}
	for i, tp := range seenTraceparent {
		parsed, ok := ParseTraceparent(tp)
		if !ok {
			t.Fatalf("request %d had invalid traceparent %q", i, tp)
		}
		if parsed.TraceID != parentTraceID {
			t.Fatalf("request %d expected inherited traceID %s, got %s", i, parentTraceID, parsed.TraceID)
		}
		if parsed.SpanID == parentSpanID {
			t.Fatalf("request %d expected new child spanID, got parent spanID %s", i, parentSpanID)
		}
	}

	if len(tracePayloads) != 1 || len(metricPayloads) != 1 {
		t.Fatalf("expected 1 trace export and 1 metric export, got traces=%d metrics=%d", len(tracePayloads), len(metricPayloads))
	}

	var tracesDoc map[string]any
	if err := json.Unmarshal([]byte(tracePayloads[0]), &tracesDoc); err != nil {
		t.Fatalf("invalid OTLP trace JSON: %v", err)
	}
	if !strings.Contains(tracePayloads[0], `"searchLaws"`) || !strings.Contains(tracePayloads[0], `"getWikiTopicBySlug"`) {
		t.Fatalf("expected canonical dos.law.operation values in trace payload: %s", tracePayloads[0])
	}
	if !strings.Contains(tracePayloads[0], `"/v1/law/wiki/topics/{slug}"`) {
		t.Fatalf("expected parameterized http.route in trace payload: %s", tracePayloads[0])
	}
	if strings.Contains(tracePayloads[0], "hoa-don-dien-tu") {
		t.Fatalf("raw slug should not leak into parameterized http.route: %s", tracePayloads[0])
	}
	if !strings.Contains(tracePayloads[0], `"req-0195-test-trace"`) {
		t.Fatalf("expected dos.law.request_id in trace payload: %s", tracePayloads[0])
	}
	if !strings.Contains(tracePayloads[0], `"01950000-0000-7000-8000-000000000002"`) {
		t.Fatalf("expected dos.law.delivery_id correlation in trace payload: %s", tracePayloads[0])
	}

	var metricsDoc map[string]any
	if err := json.Unmarshal([]byte(metricPayloads[0]), &metricsDoc); err != nil {
		t.Fatalf("invalid OTLP metrics JSON: %v", err)
	}
	if !strings.Contains(metricPayloads[0], `"dos.law.client.requests"`) || !strings.Contains(metricPayloads[0], `"dos.law.client.duration"`) {
		t.Fatalf("expected dos.law.client.requests and dos.law.client.duration in metrics payload: %s", metricPayloads[0])
	}
}

func TestSecretAndPIIRedaction(t *testing.T) {
	var (
		mu             sync.Mutex
		exportedBodies []string
	)
	mockCollector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		exportedBodies = append(exportedBodies, string(body))
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}))
	defer mockCollector.Close()

	// Construct synthetic test secrets (using underscores/short tokens to avoid real-key scanners).
	fakeAPIKey := "dos_sk_" + "test_secret_999"
	fakeWebhookSecret := "whsec_local_test_secret_value_01"
	fakeSig := "v1=" + strings.Repeat("ab", 32)
	fakeTaxCode := "0101234567"
	fakeCCCD := "001099012345"

	exporter, err := NewExporter(Config{
		Endpoint:      mockCollector.URL,
		ServiceName:   "redaction-test",
		RedactSecrets: []string{fakeWebhookSecret},
	})
	if err != nil {
		t.Fatalf("NewExporter failed: %v", err)
	}

	// Verify direct attribute sanitization drops forbidden keys and redacts values.
	sanitized := exporter.SanitizeAttributes(map[string]any{
		"authorization":        "Bearer " + fakeAPIKey,
		"signing_secret_once":  fakeWebhookSecret,
		"tax_code":             fakeTaxCode,
		"claim_text":           "Confidential contract clause with MST " + fakeTaxCode,
		"dos.law.custom_note":  "leak check " + fakeAPIKey + " " + fakeWebhookSecret + " " + fakeSig + " mst=" + fakeTaxCode + " cccd=" + fakeCCCD,
		"dos.law.operation":    "verifyCitation",
		"http.response.status": 200,
	})
	for _, forbiddenKey := range []string{"authorization", "signing_secret_once", "tax_code", "claim_text"} {
		if _, exists := sanitized[forbiddenKey]; exists {
			t.Fatalf("expected forbidden attribute key %q to be dropped", forbiddenKey)
		}
	}
	note, _ := sanitized["dos.law.custom_note"].(string)
	for _, secret := range []string{fakeAPIKey, fakeWebhookSecret, fakeSig, fakeTaxCode, fakeCCCD} {
		if strings.Contains(note, secret) {
			t.Fatalf("expected %q to be redacted from %q", secret, note)
		}
	}

	// Verify transport error / HTTP header path never leaks Authorization or query params.
	mockAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"type":"auth","code":"UNAUTHORIZED","message":"invalid key"}}`))
	}))
	defer mockAPI.Close()

	hc := &http.Client{Transport: NewTransport(http.DefaultTransport, exporter)}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, mockAPI.URL+"/v1/law/risk/lookup?tax_code="+fakeTaxCode, strings.NewReader(`{"tax_code":"`+fakeTaxCode+`"}`))
	if err != nil {
		t.Fatalf("NewRequest failed: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+fakeAPIKey)
	req.Header.Set(doslaw.HeaderWebhookSignature, fakeSig)

	resp, err := hc.Do(req)
	if err != nil {
		t.Fatalf("hc.Do failed: %v", err)
	}
	resp.Body.Close()

	if err := exporter.Flush(context.Background()); err != nil {
		t.Fatalf("Flush failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	joined := strings.Join(exportedBodies, "\n")
	for _, sensitive := range []string{fakeAPIKey, fakeWebhookSecret, fakeSig, fakeTaxCode, fakeCCCD} {
		if strings.Contains(joined, sensitive) {
			t.Fatalf("sensitive value %q leaked into exported OTLP JSON", sensitive)
		}
	}
}

func TestWebhookDeliveryCorrelation(t *testing.T) {
	var (
		mu        sync.Mutex
		traceBody string
	)
	mockCollector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if r.URL.Path == "/v1/traces" {
			mu.Lock()
			traceBody = string(body)
			mu.Unlock()
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer mockCollector.Close()

	exporter, err := NewExporter(Config{
		Endpoint:    mockCollector.URL,
		ServiceName: "webhook-receiver",
	})
	if err != nil {
		t.Fatalf("NewExporter failed: %v", err)
	}

	headers := http.Header{}
	headers.Set("traceparent", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")
	headers.Set(doslaw.HeaderWebhookDeliveryID, "01950000-0000-7000-8000-000000000099")

	tc := ExtractWebhookTraceContext(headers)
	if tc.TraceID != "4bf92f3577b34da6a3ce929d0e0e4736" || tc.DeliveryID != "01950000-0000-7000-8000-000000000099" {
		t.Fatalf("unexpected extracted TraceContext: %+v", tc)
	}

	ctx := ContextWithTrace(context.Background(), tc)
	exporter.RecordWebhookDelivery(ctx, tc.DeliveryID, "legal.obligation.impacted", "accepted", 12*time.Millisecond)
	exporter.RecordWebhookDelivery(ctx, tc.DeliveryID, "legal.obligation.impacted", "signature_invalid", 2*time.Millisecond)

	if err := exporter.Flush(context.Background()); err != nil {
		t.Fatalf("Flush failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if !strings.Contains(traceBody, `"01950000-0000-7000-8000-000000000099"`) ||
		!strings.Contains(traceBody, `"legal.obligation.impacted"`) ||
		!strings.Contains(traceBody, `"signature_invalid"`) {
		t.Fatalf("expected webhook correlation and outcome attributes in trace payload: %s", traceBody)
	}
}

func TestClassifyRequest_All37RESTOpsAndMCP(t *testing.T) {
	cases := []struct {
		method  string
		path    string
		surface string
		op      string
		route   string
	}{
		{"POST", "/v1/law/search", "rest", "searchLaws", "/v1/law/search"},
		{"GET", "/v1/law/article", "rest", "getArticle", "/v1/law/article"},
		{"GET", "/v1/law/as-of", "rest", "getLawAsOf", "/v1/law/as-of"},
		{"POST", "/v1/law/effectiveness", "rest", "checkEffectiveness", "/v1/law/effectiveness"},
		{"POST", "/v1/law/compare", "rest", "compareVersions", "/v1/law/compare"},
		{"POST", "/v1/law/related", "rest", "getRelatedLaws", "/v1/law/related"},
		{"POST", "/v1/law/recent-changes", "rest", "getRecentChanges", "/v1/law/recent-changes"},
		{"GET", "/v1/law/catalog", "rest", "browseCatalog", "/v1/law/catalog"},
		{"POST", "/v1/law/wiki/topics", "rest", "getWikiTopic", "/v1/law/wiki/topics"},
		{"GET", "/v1/law/wiki/topics/thue-gtgt", "rest", "getWikiTopicBySlug", "/v1/law/wiki/topics/{slug}"},
		{"POST", "/v1/law/citations/verify", "rest", "verifyCitation", "/v1/law/citations/verify"},
		{"POST", "/v1/law/compliance/obligations", "rest", "checkObligations", "/v1/law/compliance/obligations"},
		{"POST", "/v1/law/compliance/impact", "rest", "assessRegulatoryImpact", "/v1/law/compliance/impact"},
		{"POST", "/v1/law/watch/subscriptions", "rest", "subscribeChanges", "/v1/law/watch/subscriptions"},
		{"GET", "/v1/law/watch/subscriptions", "rest", "listWatchSubscriptions", "/v1/law/watch/subscriptions"},
		{"DELETE", "/v1/law/watch/subscriptions/sub-123", "rest", "deleteWatchSubscription", "/v1/law/watch/subscriptions/{id}"},
		{"POST", "/v1/law/feedback", "rest", "submitFeedback", "/v1/law/feedback"},
		{"GET", "/v1/law/annotations", "rest", "listAnnotations", "/v1/law/annotations"},
		{"POST", "/v1/law/annotations", "rest", "createAnnotation", "/v1/law/annotations"},
		{"DELETE", "/v1/law/annotations/ann-123", "rest", "deleteAnnotation", "/v1/law/annotations/{id}"},
		{"GET", "/v1/law/entitlements", "rest", "getEntitlements", "/v1/law/entitlements"},
		{"POST", "/v1/law/risk/lookup", "rest", "checkBusinessRisk", "/v1/law/risk/lookup"},
		{"POST", "/v1/law/risk/invoice-check", "rest", "checkInvoiceVendorRisk", "/v1/law/risk/invoice-check"},
		{"GET", "/v1/law/risk/watchlist", "rest", "listMstWatchlist", "/v1/law/risk/watchlist"},
		{"POST", "/v1/law/risk/watchlist", "rest", "addMstWatchlistItems", "/v1/law/risk/watchlist"},
		{"DELETE", "/v1/law/risk/watchlist/wl-123", "rest", "deleteMstWatchlistItem", "/v1/law/risk/watchlist/{id}"},
		{"POST", "/v1/law/risk/corrections", "rest", "createBusinessRiskCorrection", "/v1/law/risk/corrections"},
		{"GET", "/v1/law/case-law", "rest", "searchCaseLawPrecedents", "/v1/law/case-law"},
		{"GET", "/v1/law/case-law/an-le-so-01-2016-al", "rest", "getCaseLawPrecedent", "/v1/law/case-law/{slug}"},
		{"GET", "/v1/law/templates", "rest", "listTemplates", "/v1/law/templates"},
		{"GET", "/v1/law/templates/proc:12345", "rest", "getTemplateById", "/v1/law/templates/{id}"},
		{"GET", "/v1/law/templates/curated:hdld-01/docx", "rest", "downloadTemplateDocx", "/v1/law/templates/{id}/docx"},
		{"GET", "/v1/law/hs-codes", "rest", "searchHsCodes", "/v1/law/hs-codes"},
		{"GET", "/v1/law/hs-codes/09011110", "rest", "getHsCodeDetail", "/v1/law/hs-codes/{code}"},
		{"POST", "/v1/law/hs-codes/calculate", "rest", "calculateHsTariff", "/v1/law/hs-codes/calculate"},
		{"GET", "/v1/law/procedures", "rest", "searchProcedures", "/v1/law/procedures"},
		{"GET", "/v1/law/procedures/1.001234", "rest", "getProcedure", "/v1/law/procedures/{codeOrSlug}"},
		{"POST", "/mcp/law", "mcp", "mcpJsonRpc", "/mcp/law"},
	}

	for _, tc := range cases {
		surface, op, route := ClassifyRequest(tc.method, tc.path)
		if surface != tc.surface || op != tc.op || route != tc.route {
			t.Fatalf("ClassifyRequest(%s, %s) = (%q, %q, %q), want (%q, %q, %q)",
				tc.method, tc.path, surface, op, route, tc.surface, tc.op, tc.route)
		}
	}
}

func TestConcurrencyRaceSafety(t *testing.T) {
	mockCollector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer mockCollector.Close()

	mockAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Request-Id", "req-race-test")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer mockAPI.Close()

	exporter, err := NewExporter(Config{
		Endpoint:         mockCollector.URL,
		ServiceName:      "race-test-svc",
		MaxBufferedSpans: 64,
	})
	if err != nil {
		t.Fatalf("NewExporter failed: %v", err)
	}

	hc := &http.Client{Transport: NewTransport(http.DefaultTransport, exporter)}

	const workers = 16
	const iters = 10
	var wg sync.WaitGroup
	wg.Add(workers + 1)

	for i := 0; i < workers; i++ {
		go func() {
			defer wg.Done()
			for j := 0; j < iters; j++ {
				req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, mockAPI.URL+"/v1/law/entitlements", nil)
				if err != nil {
					t.Errorf("build request: %v", err)
					return
				}
				resp, err := hc.Do(req)
				if err != nil {
					t.Errorf("hc.Do: %v", err)
					return
				}
				_, _ = io.Copy(io.Discard, resp.Body)
				resp.Body.Close()
			}
		}()
	}

	go func() {
		defer wg.Done()
		for j := 0; j < 8; j++ {
			if err := exporter.Flush(context.Background()); err != nil {
				t.Errorf("Flush: %v", err)
			}
			time.Sleep(2 * time.Millisecond)
		}
	}()

	wg.Wait()
	if err := exporter.Flush(context.Background()); err != nil {
		t.Fatalf("final Flush failed: %v", err)
	}
}

func TestRecordEvidenceOutcomeAndFlushRetryPreservesSpans(t *testing.T) {
	var (
		mu             sync.Mutex
		failFirstTrace = true
		traceBody      string
		metricBody     string
	)
	mockCollector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		switch r.URL.Path {
		case "/v1/traces":
			if failFirstTrace {
				failFirstTrace = false
				w.WriteHeader(http.StatusServiceUnavailable)
				return
			}
			traceBody = string(body)
		case "/v1/metrics":
			metricBody = string(body)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer mockCollector.Close()

	exporter, err := NewExporter(Config{
		Endpoint:    mockCollector.URL,
		ServiceName: "evidence-slo-test",
	})
	if err != nil {
		t.Fatalf("NewExporter failed: %v", err)
	}

	exporter.RecordEvidenceOutcome(
		context.Background(),
		"verifyCitation",
		doslaw.AnswerModeKnowledge,
		doslaw.ConfidenceInsufficientEvidence,
		doslaw.CitationVerdictNotFound,
	)
	// Unknown operation must collapse to "unknown" to preserve bounded cardinality.
	exporter.RecordEvidenceOutcome(
		context.Background(),
		"unbounded-user-op-12345",
		doslaw.AnswerModeExecution,
		doslaw.ConfidenceHigh,
		doslaw.CitationVerdictSupported,
	)

	// First flush fails on /v1/traces -> spans must be requeued for next flush.
	if err := exporter.Flush(context.Background()); err == nil {
		t.Fatalf("expected first Flush to fail when /v1/traces returns 503")
	}

	// Second flush succeeds and exports the preserved span + dedicated evidence counter.
	if err := exporter.Flush(context.Background()); err != nil {
		t.Fatalf("second Flush failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if !strings.Contains(traceBody, `"insufficient_evidence"`) || !strings.Contains(traceBody, `"not_found"`) || !strings.Contains(traceBody, `"knowledge"`) {
		t.Fatalf("expected requeued evidence span in trace payload: %s", traceBody)
	}
	if strings.Contains(metricBody, "unbounded-user-op-12345") {
		t.Fatalf("unvalidated operation name leaked into metrics payload: %s", metricBody)
	}
	if !strings.Contains(metricBody, `"dos.law.client.evidence"`) ||
		!strings.Contains(metricBody, `"dos.law.answer_mode"`) ||
		!strings.Contains(metricBody, `"dos.law.confidence"`) ||
		!strings.Contains(metricBody, `"dos.law.citation.verdict"`) {
		t.Fatalf("expected dos.law.client.evidence with answer_mode, confidence, and citation.verdict in metrics payload: %s", metricBody)
	}
	if strings.Contains(metricBody, `"dos.law.client.requests"`) || strings.Contains(metricBody, `"dos.law.client.duration"`) {
		t.Fatalf("RecordEvidenceOutcome must not double-count dos.law.client.requests or pollute dos.law.client.duration: %s", metricBody)
	}
}

func TestHsProcedureTemplateOutcomesAndRedaction(t *testing.T) {
	var (
		mu         sync.Mutex
		traceBody  string
		metricBody string
	)
	mockCollector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		switch r.URL.Path {
		case "/v1/traces":
			traceBody = string(body)
		case "/v1/metrics":
			metricBody = string(body)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer mockCollector.Close()

	exporter, err := NewExporter(Config{
		Endpoint:    mockCollector.URL,
		ServiceName: "domain-outcomes-test",
	})
	if err != nil {
		t.Fatalf("NewExporter failed: %v", err)
	}

	// Verify HS/TTHC/Template PII keys are dropped by SanitizeAttributes.
	sanitized := exporter.SanitizeAttributes(map[string]any{
		"cif_value":               "250000000",
		"applicant_name":          "Nguyen Van A",
		"dossier_payload":         "raw-dossier-bytes",
		"template_body":           "filled-contract-body",
		"dos.law.cif_value":       "250000000",
		"dos.law.cif_value_vnd":   "250000000",
		"dos.law.landed_cost_vnd": "275000000",
		"dos.law.applicant_name":  "Nguyen Van A",
		"dos.law.hs.regime":       "EVFTA",
		"dos.law.procedure.level": "ministry",
	})
	for _, blocked := range []string{"cif_value", "applicant_name", "dossier_payload", "template_body", "dos.law.cif_value", "dos.law.cif_value_vnd", "dos.law.landed_cost_vnd", "dos.law.applicant_name"} {
		if _, exists := sanitized[blocked]; exists {
			t.Fatalf("expected forbidden domain PII attribute %q to be dropped", blocked)
		}
	}

	// Record HS, Procedure, and Template outcomes (including high-cardinality / invalid inputs).
	exporter.RecordHsTariffOutcome(context.Background(), "calculateHsTariff", "09011110", "EVFTA", "EUR.1", 8)
	exporter.RecordHsTariffOutcome(context.Background(), "get_hs_tariff", "0101234567", "INVALID_REGIME", "Form D mst=0101234567", 99)
	exporter.RecordProcedureOutcome(context.Background(), "getProcedure", "1.001234", "ministry", true, true, "expired")
	exporter.RecordProcedureOutcome(context.Background(), "search_procedures", "2.004567", "invalid-level", false, false, "bogus")
	exporter.RecordTemplateOutcome(context.Background(), "downloadTemplateDocx", "curated_contract", "valid", "docx")
	exporter.RecordTemplateOutcome(context.Background(), "get_template", "procedure_attachment", "expired", "pdf")

	if err := exporter.Flush(context.Background()); err != nil {
		t.Fatalf("Flush failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	for _, expected := range []string{
		`"dos.law.hs.code"`,
		`"09011110"`,
		`"dos.law.hs.regime"`,
		`"EVFTA"`,
		`"dos.law.hs.co_form"`,
		`"EUR.1"`,
		`"dos.law.procedure.code"`,
		`"1.001234"`,
		`"dos.law.procedure.level"`,
		`"ministry"`,
		`"dos.law.procedure.drift_alert"`,
		`"dos.law.procedure.drift_severity"`,
		`"expired"`,
		`"dos.law.template.source_type"`,
		`"curated_contract"`,
		`"dos.law.template.effectiveness_status"`,
		`"dos.law.template.file_type"`,
		`"docx"`,
		`"mcp"`,
	} {
		if !strings.Contains(traceBody, expected) {
			t.Fatalf("expected %s in trace payload: %s", expected, traceBody)
		}
	}
	for _, forbidden := range []string{"0101234567", "INVALID_REGIME", "invalid-level", "bogus"} {
		if strings.Contains(traceBody, forbidden) || strings.Contains(metricBody, forbidden) {
			t.Fatalf("unexpected unvalidated or PII value %q leaked into OTLP output", forbidden)
		}
	}
	for _, expectedMetric := range []string{
		`"dos.law.client.hs_tariff"`,
		`"dos.law.client.procedure"`,
		`"dos.law.client.template"`,
		`"dos.law.hs.regime"`,
		`"dos.law.procedure.drift_alert"`,
		`"dos.law.template.source_type"`,
	} {
		if !strings.Contains(metricBody, expectedMetric) {
			t.Fatalf("expected %s in metrics payload: %s", expectedMetric, metricBody)
		}
	}
	// High-cardinality dos.law.hs.code and dos.law.procedure.code must NOT appear in Prometheus metrics.
	for _, spanOnly := range []string{`"dos.law.hs.code"`, `"dos.law.procedure.code"`, `"09011110"`, `"1.001234"`} {
		if strings.Contains(metricBody, spanOnly) {
			t.Fatalf("high-cardinality span-only attribute %s leaked into metrics payload: %s", spanOnly, metricBody)
		}
	}
}
