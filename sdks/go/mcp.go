package doslaw

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// MCPProtocolVersion is the Streamable HTTP MCP protocol version supported by api.dos.ai/mcp/law.
const MCPProtocolVersion = "2025-03-26"

// MCPError represents a JSON-RPC 2.0 error returned by the MCP server.
type MCPError struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data,omitempty"`
}

func (e *MCPError) Error() string {
	return fmt.Sprintf("MCP JSON-RPC error %d: %s", e.Code, e.Message)
}

// MCPImplementation identifies the MCP client or server implementation in Initialize handshakes.
type MCPImplementation struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

// MCPInitializeResult represents the result payload from MCP initialize.
type MCPInitializeResult struct {
	ProtocolVersion string             `json:"protocolVersion"`
	Capabilities    map[string]any     `json:"capabilities,omitempty"`
	ServerInfo      *MCPImplementation `json:"serverInfo,omitempty"`
	Instructions    string             `json:"instructions,omitempty"`
}

// MCPToolDefinition describes a single tool returned by tools/list.
type MCPToolDefinition struct {
	Name         string         `json:"name"`
	Description  string         `json:"description,omitempty"`
	InputSchema  map[string]any `json:"inputSchema,omitempty"`
	OutputSchema map[string]any `json:"outputSchema,omitempty"`
}

// MCPListToolsResult represents the result payload from tools/list.
type MCPListToolsResult struct {
	Tools []MCPToolDefinition `json:"tools"`
}

// MCPContentItem represents a single content entry returned by tools/call.
type MCPContentItem struct {
	Type string `json:"type"`
	Text string `json:"text,omitempty"`
}

// MCPToolCallResult represents the result payload from tools/call.
type MCPToolCallResult struct {
	Content           []MCPContentItem `json:"content"`
	StructuredContent json.RawMessage  `json:"structuredContent,omitempty"`
	IsError           bool             `json:"isError,omitempty"`
}

// UnmarshalStructured decodes StructuredContent into dst.
func (r *MCPToolCallResult) UnmarshalStructured(dst any) error {
	if len(r.StructuredContent) == 0 {
		return errors.New("doslaw: MCP tool result has no structuredContent")
	}
	return json.Unmarshal(r.StructuredContent, dst)
}

type jsonRPCRequest struct {
	JSONRPC string `json:"jsonrpc"`
	ID      *int64 `json:"id,omitempty"`
	Method  string `json:"method"`
	Params  any    `json:"params,omitempty"`
}

type jsonRPCResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *MCPError       `json:"error,omitempty"`
}

// MCPClient is a Streamable HTTP MCP 2025-03-26 JSON-RPC 2.0 client targeting https://api.dos.ai/mcp/law.
type MCPClient struct {
	apiKey          string
	endpoint        string
	protocolVersion string
	clientName      string
	clientVersion   string
	userAgent       string
	httpClient      *http.Client
	timeout         time.Duration
	maxRetries      int
	retryBaseDelay  time.Duration
	retryMaxDelay   time.Duration
	configErr       error

	nextID    atomic.Int64
	sessionMu sync.RWMutex
	sessionID string
}

// MCPOption configures an MCPClient created by NewMCPClient.
type MCPOption func(*MCPClient)

// WithMCPEndpoint overrides DefaultMCPURL. Non-loopback endpoints must use https://.
func WithMCPEndpoint(endpoint string) MCPOption {
	return func(m *MCPClient) {
		m.endpoint = endpoint
	}
}

// WithMCPHTTPClient provides a custom *http.Client for outbound MCP requests.
func WithMCPHTTPClient(hc *http.Client) MCPOption {
	return func(m *MCPClient) {
		if hc != nil {
			m.httpClient = hc
		}
	}
}

// WithMCPTimeout sets the per-attempt HTTP timeout (default 30s).
func WithMCPTimeout(timeout time.Duration) MCPOption {
	return func(m *MCPClient) {
		if timeout <= 0 {
			m.configErr = fmt.Errorf("doslaw: MCP timeout must be positive, got %v", timeout)
			return
		}
		m.timeout = timeout
	}
}

// WithMCPMaxRetries sets the maximum retry attempts for 429/503 on safe MCP calls (0..5, default 2).
func WithMCPMaxRetries(maxRetries int) MCPOption {
	return func(m *MCPClient) {
		m.maxRetries = maxRetries
	}
}

// WithMCPRetryDelays configures base and max retry backoff delays.
func WithMCPRetryDelays(baseDelay, maxDelay time.Duration) MCPOption {
	return func(m *MCPClient) {
		m.retryBaseDelay = baseDelay
		m.retryMaxDelay = maxDelay
	}
}

// WithMCPProtocolVersion overrides MCPProtocolVersion.
func WithMCPProtocolVersion(version string) MCPOption {
	return func(m *MCPClient) {
		trimmed := strings.TrimSpace(version)
		if trimmed != "" {
			m.protocolVersion = trimmed
		}
	}
}

// WithMCPClientInfo overrides the clientInfo name and version sent in Initialize.
func WithMCPClientInfo(name, version string) MCPOption {
	return func(m *MCPClient) {
		if n := strings.TrimSpace(name); n != "" {
			m.clientName = n
		}
		if v := strings.TrimSpace(version); v != "" {
			m.clientVersion = v
		}
	}
}

// WithMCPUserAgent overrides the User-Agent header on MCP requests.
func WithMCPUserAgent(userAgent string) MCPOption {
	return func(m *MCPClient) {
		if ua := strings.TrimSpace(userAgent); ua != "" {
			m.userAgent = ua
		}
	}
}

// NewMCPClient creates a new Streamable HTTP MCP 2025-03-26 JSON-RPC 2.0 client.
func NewMCPClient(apiKey string, opts ...MCPOption) (*MCPClient, error) {
	if strings.TrimSpace(apiKey) == "" {
		return nil, errors.New("doslaw: NewMCPClient requires a non-empty apiKey (dos_sk_...)")
	}

	m := &MCPClient{
		apiKey:          apiKey,
		endpoint:        DefaultMCPURL,
		protocolVersion: MCPProtocolVersion,
		clientName:      "dos-law-go",
		clientVersion:   SDKVersion,
		userAgent:       defaultUserAgent,
		httpClient:      &http.Client{},
		timeout:         defaultTimeout,
		maxRetries:      defaultMaxRetries,
		retryBaseDelay:  defaultRetryBaseDelay,
		retryMaxDelay:   defaultRetryMaxDelay,
	}

	for _, opt := range opts {
		if opt != nil {
			opt(m)
		}
	}
	if m.configErr != nil {
		return nil, m.configErr
	}

	normalizedEndpoint, err := validateEndpointURL(m.endpoint, "MCPEndpoint")
	if err != nil {
		return nil, err
	}
	m.endpoint = normalizedEndpoint

	if err := validateRetryConfig(m.maxRetries, m.retryBaseDelay, m.retryMaxDelay); err != nil {
		return nil, err
	}

	return m, nil
}

// SessionID returns the current Mcp-Session-Id negotiated with the MCP server, if any.
func (m *MCPClient) SessionID() string {
	m.sessionMu.RLock()
	defer m.sessionMu.RUnlock()
	return m.sessionID
}

func (m *MCPClient) setSessionID(id string) {
	trimmed := strings.TrimSpace(id)
	if trimmed == "" {
		return
	}
	m.sessionMu.Lock()
	m.sessionID = trimmed
	m.sessionMu.Unlock()
}

func (m *MCPClient) applyHeaders(req *http.Request) {
	req.Header.Set("Authorization", "Bearer "+m.apiKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("MCP-Protocol-Version", m.protocolVersion)
	req.Header.Set("User-Agent", m.userAgent)
	if sid := m.SessionID(); sid != "" {
		req.Header.Set("Mcp-Session-Id", sid)
	}
}

func parseSSEJSONRPC(rawSSE string) (*jsonRPCResponse, error) {
	lines := strings.Split(rawSSE, "\n")
	var dataLines []string
	var lastParsed *jsonRPCResponse

	flushEvent := func() error {
		if len(dataLines) == 0 {
			return nil
		}
		payload := strings.TrimSpace(strings.Join(dataLines, "\n"))
		dataLines = dataLines[:0]
		if payload == "" || payload == "[DONE]" {
			return nil
		}
		var env jsonRPCResponse
		if err := json.Unmarshal([]byte(payload), &env); err != nil {
			return fmt.Errorf("doslaw: decode MCP SSE payload: %w", err)
		}
		lastParsed = &env
		return nil
	}

	for _, rawLine := range lines {
		line := strings.TrimSuffix(rawLine, "\r")
		if strings.HasPrefix(line, "data:") {
			dataLines = append(dataLines, strings.TrimLeft(line[5:], " \t"))
		} else if strings.TrimSpace(line) == "" {
			if err := flushEvent(); err != nil {
				return nil, err
			}
		}
	}
	if err := flushEvent(); err != nil {
		return nil, err
	}

	if lastParsed == nil {
		return nil, errors.New("doslaw: MCP SSE stream ended without a JSON-RPC payload")
	}
	return lastParsed, nil
}

func (m *MCPClient) doAttempt(ctx context.Context, payload []byte) (int, http.Header, []byte, error) {
	attemptCtx := ctx
	var cancel context.CancelFunc
	if m.timeout > 0 {
		attemptCtx, cancel = context.WithTimeout(ctx, m.timeout)
		defer cancel()
	}

	req, err := http.NewRequestWithContext(attemptCtx, http.MethodPost, m.endpoint, bytes.NewReader(payload))
	if err != nil {
		return 0, nil, nil, fmt.Errorf("doslaw: build MCP request: %w", err)
	}
	m.applyHeaders(req)

	resp, err := m.httpClient.Do(req)
	if err != nil {
		return 0, nil, nil, err
	}
	defer resp.Body.Close()

	if sid := resp.Header.Get("Mcp-Session-Id"); sid != "" {
		m.setSessionID(sid)
	}

	rawBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return resp.StatusCode, resp.Header, nil, fmt.Errorf("doslaw: read MCP response: %w", err)
	}
	return resp.StatusCode, resp.Header, rawBody, nil
}

func (m *MCPClient) notify(ctx context.Context, method string, params any) error {
	if ctx == nil {
		return errors.New("doslaw: context must not be nil")
	}
	payload, err := json.Marshal(jsonRPCRequest{
		JSONRPC: "2.0",
		Method:  method,
		Params:  params,
	})
	if err != nil {
		return fmt.Errorf("doslaw: marshal MCP notification: %w", err)
	}

	statusCode, _, rawBody, err := m.doAttempt(ctx, payload)
	if err != nil {
		return err
	}
	if statusCode < 200 || statusCode >= 300 {
		return fmt.Errorf("doslaw: MCP notification HTTP %d: %s", statusCode, string(rawBody))
	}
	return nil
}

func (m *MCPClient) rpc(ctx context.Context, method string, params any, retryable bool, out any) error {
	if ctx == nil {
		return errors.New("doslaw: context must not be nil")
	}

	id := m.nextID.Add(1)
	payload, err := json.Marshal(jsonRPCRequest{
		JSONRPC: "2.0",
		ID:      &id,
		Method:  method,
		Params:  params,
	})
	if err != nil {
		return fmt.Errorf("doslaw: marshal MCP request: %w", err)
	}

	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}

		statusCode, headers, rawBody, err := m.doAttempt(ctx, payload)
		if err != nil {
			return err
		}

		contentType := strings.ToLower(headers.Get("Content-Type"))

		if statusCode < 200 || statusCode >= 300 {
			retryAfter, hasRetryAfter := parseRetryAfterHeader(headers)
			if retryable && (statusCode == http.StatusTooManyRequests || statusCode == http.StatusServiceUnavailable) && attempt < m.maxRetries {
				if delay, shouldRetry := computeRetryDelay(attempt, retryAfter, hasRetryAfter, m.retryBaseDelay, m.retryMaxDelay); shouldRetry {
					if err := sleepWithContext(ctx, delay); err != nil {
						return err
					}
					continue
				}
			}

			if len(bytes.TrimSpace(rawBody)) > 0 && strings.Contains(contentType, "application/json") {
				var errEnv jsonRPCResponse
				if json.Unmarshal(rawBody, &errEnv) == nil && errEnv.Error != nil {
					return errEnv.Error
				}
			}

			return &APIError{
				StatusCode: statusCode,
				Message:    fmt.Sprintf("MCP HTTP %d: %s", statusCode, string(rawBody)),
				RequestID:  strings.TrimSpace(headers.Get("X-Request-Id")),
				RetryAfter: retryAfter,
				RawBody:    rawBody,
			}
		}

		var env *jsonRPCResponse
		if strings.Contains(contentType, "text/event-stream") {
			env, err = parseSSEJSONRPC(string(rawBody))
			if err != nil {
				return err
			}
		} else {
			var parsed jsonRPCResponse
			if err := json.Unmarshal(rawBody, &parsed); err != nil {
				return fmt.Errorf("doslaw: decode MCP JSON-RPC response: %w", err)
			}
			env = &parsed
		}

		if env.Error != nil {
			return env.Error
		}

		if out != nil && len(env.Result) > 0 {
			if err := json.Unmarshal(env.Result, out); err != nil {
				return fmt.Errorf("doslaw: decode MCP result for %s: %w", method, err)
			}
		}
		return nil
	}
}

// Initialize performs the full MCP 2025-03-26 initialization handshake:
// sends `initialize` and follows with the `notifications/initialized` notification.
func (m *MCPClient) Initialize(ctx context.Context) (*MCPInitializeResult, error) {
	params := map[string]any{
		"protocolVersion": m.protocolVersion,
		"capabilities":    map[string]any{},
		"clientInfo": MCPImplementation{
			Name:    m.clientName,
			Version: m.clientVersion,
		},
	}
	var out MCPInitializeResult
	if err := m.rpc(ctx, "initialize", params, true, &out); err != nil {
		return nil, err
	}
	if err := m.notify(ctx, "notifications/initialized", nil); err != nil {
		return nil, err
	}
	return &out, nil
}

// Ping sends an MCP JSON-RPC `ping` health check.
func (m *MCPClient) Ping(ctx context.Context) error {
	return m.rpc(ctx, "ping", nil, true, nil)
}

// ListTools calls `tools/list` to discover available MCP tools.
func (m *MCPClient) ListTools(ctx context.Context) (*MCPListToolsResult, error) {
	var out MCPListToolsResult
	if err := m.rpc(ctx, "tools/list", nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CallTool invokes a named MCP tool via `tools/call`.
// Mutating `subscribe_changes` calls are never automatically retried.
func (m *MCPClient) CallTool(ctx context.Context, name string, args any) (*MCPToolCallResult, error) {
	if strings.TrimSpace(name) == "" {
		return nil, errors.New("doslaw: CallTool requires a non-empty tool name")
	}
	if args == nil {
		args = map[string]any{}
	}
	retryable := name != "subscribe_changes"
	var out MCPToolCallResult
	err := m.rpc(ctx, "tools/call", map[string]any{
		"name":      name,
		"arguments": args,
	}, retryable, &out)
	if err != nil {
		return nil, err
	}
	return &out, nil
}

// Typed convenience wrappers for all 14 canonical MCP tools:

// SearchLaws calls the `search_laws` MCP tool after validating jurisdiction and search filters.
func (m *MCPClient) SearchLaws(ctx context.Context, req *SearchLawsRequest) (*MCPToolCallResult, error) {
	payload, err := buildSearchLawsPayload(req)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "search_laws", payload)
}

// GetArticle calls the `get_article` MCP tool.
func (m *MCPClient) GetArticle(ctx context.Context, req *GetArticleRequest) (*MCPToolCallResult, error) {
	if req == nil || strings.TrimSpace(req.NodeURI) == "" {
		return nil, errors.New("doslaw: MCP GetArticle requires a non-empty NodeURI")
	}
	return m.CallTool(ctx, "get_article", req)
}

// GetLawAsOf calls the `get_law_as_of` MCP tool.
func (m *MCPClient) GetLawAsOf(ctx context.Context, req *GetLawAsOfRequest) (*MCPToolCallResult, error) {
	if req == nil || strings.TrimSpace(req.DocURI) == "" || strings.TrimSpace(req.AsOfDate) == "" {
		return nil, errors.New("doslaw: MCP GetLawAsOf requires non-empty DocURI and AsOfDate")
	}
	payload := &GetLawAsOfRequest{
		DocURI:   req.DocURI,
		AsOfDate: req.AsOfDate,
	}
	if locale := LegalLocale(strings.TrimSpace(string(req.Locale))); locale != "" {
		if _, ok := legalLocaleSet[locale]; !ok {
			return nil, fmt.Errorf("doslaw: invalid locale %q (must be vi or en)", locale)
		}
		payload.Locale = locale
	}
	return m.CallTool(ctx, "get_law_as_of", payload)
}

// CheckEffectiveness calls the `check_effectiveness` MCP tool.
func (m *MCPClient) CheckEffectiveness(ctx context.Context, req *CheckEffectivenessRequest) (*MCPToolCallResult, error) {
	if req == nil || strings.TrimSpace(req.DocURIOrNodeURI) == "" || strings.TrimSpace(req.AsOfDate) == "" {
		return nil, errors.New("doslaw: MCP CheckEffectiveness requires non-empty DocURIOrNodeURI and AsOfDate")
	}
	return m.CallTool(ctx, "check_effectiveness", req)
}

// CompareVersions calls the `compare_versions` MCP tool.
func (m *MCPClient) CompareVersions(ctx context.Context, req *CompareVersionsRequest) (*MCPToolCallResult, error) {
	if req == nil || strings.TrimSpace(req.NodeURI) == "" || strings.TrimSpace(req.DateA) == "" || strings.TrimSpace(req.DateB) == "" {
		return nil, errors.New("doslaw: MCP CompareVersions requires non-empty NodeURI, DateA, and DateB")
	}
	return m.CallTool(ctx, "compare_versions", req)
}

// GetRelatedLaws calls the `get_related_laws` MCP tool.
func (m *MCPClient) GetRelatedLaws(ctx context.Context, req *GetRelatedLawsRequest) (*MCPToolCallResult, error) {
	if req == nil || strings.TrimSpace(req.DocURI) == "" {
		return nil, errors.New("doslaw: MCP GetRelatedLaws requires a non-empty DocURI")
	}
	return m.CallTool(ctx, "get_related_laws", req)
}

// GetRecentChanges calls the `get_recent_changes` MCP tool.
func (m *MCPClient) GetRecentChanges(ctx context.Context, req *GetRecentChangesRequest) (*MCPToolCallResult, error) {
	if req == nil || strings.TrimSpace(req.SinceDate) == "" {
		return nil, errors.New("doslaw: MCP GetRecentChanges requires a non-empty SinceDate")
	}
	return m.CallTool(ctx, "get_recent_changes", req)
}

// GetWikiTopic calls the `get_wiki_topic` MCP tool.
func (m *MCPClient) GetWikiTopic(ctx context.Context, req *GetWikiTopicRequest) (*MCPToolCallResult, error) {
	if req == nil || strings.TrimSpace(req.SlugOrQuery) == "" {
		return nil, errors.New("doslaw: MCP GetWikiTopic requires a non-empty SlugOrQuery")
	}
	return m.CallTool(ctx, "get_wiki_topic", req)
}

// VerifyCitation calls the `verify_citation` MCP tool.
func (m *MCPClient) VerifyCitation(ctx context.Context, req *VerifyCitationRequest) (*MCPToolCallResult, error) {
	if req == nil || strings.TrimSpace(req.ClaimText) == "" || strings.TrimSpace(req.CitedDocNumber) == "" {
		return nil, errors.New("doslaw: MCP VerifyCitation requires non-empty ClaimText and CitedDocNumber")
	}
	return m.CallTool(ctx, "verify_citation", req)
}

// CheckObligations calls the `check_obligations` MCP tool.
func (m *MCPClient) CheckObligations(ctx context.Context, req *CheckObligationsRequest) (*MCPToolCallResult, error) {
	if req == nil || (req.EntityProfile == nil && strings.TrimSpace(req.EntityProfileID) == "") {
		return nil, errors.New("doslaw: MCP CheckObligations requires either EntityProfile or EntityProfileID")
	}
	if strings.TrimSpace(req.PeriodYM) == "" {
		return nil, errors.New("doslaw: MCP CheckObligations requires a non-empty PeriodYM")
	}
	return m.CallTool(ctx, "check_obligations", req)
}

// SubscribeChanges calls the `subscribe_changes` MCP tool (never sends tenant_org_id, never auto-retried).
func (m *MCPClient) SubscribeChanges(ctx context.Context, req *SubscribeChangesRequest) (*MCPToolCallResult, error) {
	payload, err := buildSubscribeChangesPayload(req)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "subscribe_changes", payload)
}

// CheckBusinessRisk calls the `check_business_risk` MCP tool.
func (m *MCPClient) CheckBusinessRisk(ctx context.Context, req *CheckBusinessRiskRequest) (*MCPToolCallResult, error) {
	payload, err := buildCheckBusinessRiskPayload(req)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "check_business_risk", payload)
}

// CheckInvoiceVendorRisk calls the `check_invoice_vendor_risk` MCP tool.
func (m *MCPClient) CheckInvoiceVendorRisk(ctx context.Context, req *CheckInvoiceVendorRiskRequest) (*MCPToolCallResult, error) {
	payload, err := buildCheckInvoiceVendorRiskPayload(req)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "check_invoice_vendor_risk", payload)
}

// AssessRegulatoryImpact calls the `assess_regulatory_impact` MCP tool.
func (m *MCPClient) AssessRegulatoryImpact(ctx context.Context, req *AssessRegulatoryImpactRequest) (*MCPToolCallResult, error) {
	payload, err := buildAssessRegulatoryImpactPayload(req)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "assess_regulatory_impact", payload)
}

// SearchPrecedents calls the `search_precedents` MCP tool to search official Vietnam
// Supreme People's Court precedents (Án lệ TANDTC) with filters and facet counts.
func (m *MCPClient) SearchPrecedents(ctx context.Context, input *CaseLawSearchInput) (*MCPToolCallResult, error) {
	payload, err := buildCaseLawSearchPayload(input)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "search_precedents", payload)
}

// GetPrecedent calls the `get_precedent` MCP tool to fetch full details of an official
// Supreme People's Court precedent (Án lệ) by slug.
func (m *MCPClient) GetPrecedent(ctx context.Context, input *GetCaseLawPrecedentInput) (*MCPToolCallResult, error) {
	if input == nil {
		return nil, errors.New("doslaw: MCP GetPrecedent requires a non-nil input")
	}
	cleanSlug, err := validateCaseLawSlug(input.Slug, "MCP GetPrecedent")
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "get_precedent", &GetCaseLawPrecedentInput{Slug: cleanSlug})
}

// SearchTemplates calls the `search_templates` MCP tool to search official Vietnamese
// legal templates and administrative forms with optional filters and pagination.
func (m *MCPClient) SearchTemplates(ctx context.Context, input *ListTemplatesInput) (*MCPToolCallResult, error) {
	payload, err := buildListTemplatesPayload(input)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "search_templates", payload)
}

// GetTemplate calls the `get_template` MCP tool to fetch full details of an official
// legal template by template ID (proc:... or app:...) and optional as_of_date.
func (m *MCPClient) GetTemplate(ctx context.Context, input *GetTemplateInput) (*MCPToolCallResult, error) {
	if input == nil {
		return nil, errors.New("doslaw: MCP GetTemplate requires a non-nil input")
	}
	cleanID, err := validateTemplateID(input.ID, "MCP GetTemplate")
	if err != nil {
		return nil, err
	}
	payload := &GetTemplateInput{ID: cleanID}
	if input.AsOfDate != "" {
		cleanDate, dateErr := validateISODate(input.AsOfDate, "GetTemplateInput.AsOfDate")
		if dateErr != nil {
			return nil, dateErr
		}
		payload.AsOfDate = cleanDate
	}
	return m.CallTool(ctx, "get_template", payload)
}

// SearchHsCodes calls the `search_hs_codes` MCP tool to search Vietnam HS nomenclature codes
// (2/4/6/8-digit) with MFN and best preferential FTA tariff summaries.
func (m *MCPClient) SearchHsCodes(ctx context.Context, input *SearchHsCodesMCPInput) (*MCPToolCallResult, error) {
	var params *HsCodeSearchParams
	if input != nil {
		params = &HsCodeSearchParams{
			Q:       input.Q,
			Chapter: input.Chapter,
			Level:   input.Level,
			Regime:  input.Regime,
			AsOf:    input.AsOf,
			Page:    input.Page,
			Limit:   input.Limit,
		}
	}
	clean, err := buildHsCodeSearchPayload(params)
	if err != nil {
		return nil, err
	}
	payload := &SearchHsCodesMCPInput{
		Q:       clean.Q,
		Chapter: clean.Chapter,
		Level:   clean.Level,
		Regime:  clean.Regime,
		AsOf:    clean.AsOf,
		Page:    clean.Page,
		Limit:   clean.Limit,
	}
	return m.CallTool(ctx, "search_hs_codes", payload)
}

// GetHsTariff calls the `get_hs_tariff` MCP tool to fetch point-in-time MFN/FTA/VAT/SCT
// tariff rates (and optional import duty calculation) for a Vietnam HS code.
func (m *MCPClient) GetHsTariff(ctx context.Context, input *GetHsTariffMCPInput) (*MCPToolCallResult, error) {
	payload, err := buildGetHsTariffMCPPayload(input)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "get_hs_tariff", payload)
}

// SearchProcedures calls the `search_procedures` MCP tool to search official Vietnam National
// Public Service Portal (DVCQG) administrative procedures (TTHC) with live legal-basis drift alerts.
func (m *MCPClient) SearchProcedures(ctx context.Context, input *ProcedureSearchParams) (*MCPToolCallResult, error) {
	payload, err := buildProcedureSearchPayload(input)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "search_procedures", payload)
}

// GetProcedure calls the `get_procedure` MCP tool to fetch full details of an official DVCQG
// administrative procedure (TTHC) by procedure_code or slug and optional as_of_date.
func (m *MCPClient) GetProcedure(ctx context.Context, input *GetProcedureMCPInput) (*MCPToolCallResult, error) {
	payload, err := buildGetProcedureMCPPayload(input)
	if err != nil {
		return nil, err
	}
	return m.CallTool(ctx, "get_procedure", payload)
}

var validVatCutoverCategories = map[VatCutoverCategory]bool{
	VatCategoryStandardGeneral:                  true,
	VatCategoryCoalEligible8:                    true,
	VatCategoryGasolineFuel:                     true,
	VatCategoryExcludedTelecomFinanceRealEstate: true,
	VatCategoryExcludedMetalsMining:             true,
	VatCategoryExcludedSctGoods:                 true,
	VatCategoryRate5Percent:                     true,
	VatCategoryRate0Percent:                     true,
	VatCategoryVatExempt:                        true,
	VatCategoryUncertainMixedBundle:             true,
}

// ScreenDecree141 calls the `screen_decree_141` MCP tool for Decree 141/2026/NĐ-CP compliance screening.
func (m *MCPClient) ScreenDecree141(ctx context.Context, args map[string]any) (*MCPToolCallResult, error) {
	if args == nil {
		return nil, errors.New("doslaw: MCP ScreenDecree141 requires non-nil args")
	}
	mode, _ := args["mode"].(string)
	if mode != "hkd_einvoice" && mode != "sme_cit_exemption" {
		return nil, errors.New("doslaw: MCP ScreenDecree141 requires mode 'hkd_einvoice' or 'sme_cit_exemption'")
	}
	return m.CallTool(ctx, "screen_decree_141", args)
}

// ScreenDecree441 calls the `screen_decree_441` MCP tool for Decree 441/2026/NĐ-CP compliance screening.
func (m *MCPClient) ScreenDecree441(ctx context.Context, args map[string]any) (*MCPToolCallResult, error) {
	if args == nil {
		return nil, errors.New("doslaw: MCP ScreenDecree441 requires non-nil args")
	}
	mode, _ := args["mode"].(string)
	if mode != "cit_incentive" && mode != "cash_exception" {
		return nil, errors.New("doslaw: MCP ScreenDecree441 requires mode 'cit_incentive' or 'cash_exception'")
	}
	return m.CallTool(ctx, "screen_decree_441", args)
}

// CheckVat2027 calls the `check_vat_2027` MCP tool for deterministic Vietnam VAT 2027 cutover
// (8% -> 10% on 2027-01-01) and Law 48/2024/QH15 rate screening.
func (m *MCPClient) CheckVat2027(ctx context.Context, input *CheckVat2027Input) (*MCPToolCallResult, error) {
	if input == nil {
		return nil, errors.New("doslaw: MCP CheckVat2027 requires a non-nil input")
	}
	if !validVatCutoverCategories[input.Category] {
		return nil, fmt.Errorf("doslaw: MCP CheckVat2027 invalid category %q", input.Category)
	}
	cleanSupply, err := validateISODate(input.SupplyDate, "CheckVat2027Input.SupplyDate")
	if err != nil {
		return nil, err
	}
	cleanInvoice, err := validateISODate(input.InvoiceDate, "CheckVat2027Input.InvoiceDate")
	if err != nil {
		return nil, err
	}
	if input.NetAmountVND != nil && (math.IsNaN(*input.NetAmountVND) || math.IsInf(*input.NetAmountVND, 0) || *input.NetAmountVND < 0 || *input.NetAmountVND > 1_000_000_000_000) {
		return nil, errors.New("doslaw: MCP CheckVat2027 NetAmountVND must be a finite number between 0 and 1,000,000,000,000")
	}
	payload := &CheckVat2027Input{
		Category:        input.Category,
		TransactionType: input.TransactionType,
		SupplyDate:      cleanSupply,
		InvoiceDate:     cleanInvoice,
		TaxMethod:       input.TaxMethod,
		NetAmountVND:    input.NetAmountVND,
		Locale:          input.Locale,
	}
	return m.CallTool(ctx, "check_vat_2027", payload)
}

var validPitWorkerTypes = map[PitBhxhWorkerType]bool{
	PitWorkerVnContract3mPlus:        true,
	PitWorkerVnContract1mTo3m:        true,
	PitWorkerVnPartTime3mPlus:        true,
	PitWorkerVnPartTime1mTo3m:        true,
	PitWorkerForeignContract12m:      true,
	PitWorkerShortTermServiceUnder1m: true,
}

var validPitTaxResidencies = map[PitTaxResidency]bool{
	PitTaxResidencyResident:    true,
	PitTaxResidencyNonResident: true,
}

var validPitBhxhRegions = map[PitBhxhRegion]bool{
	PitBhxhRegionI:   true,
	PitBhxhRegionII:  true,
	PitBhxhRegionIII: true,
	PitBhxhRegionIV:  true,
}

// CheckPitBhxh2026 calls the `check_pit_bhxh_2026` MCP tool for deterministic Vietnam PIT
// (Law 109/2025/QH15 & Decree 253/2026/NĐ-CP Art. 50(2)) and compulsory BHXH/BHYT/BHTN screening.
func (m *MCPClient) CheckPitBhxh2026(ctx context.Context, input *CheckPitBhxh2026Input) (*MCPToolCallResult, error) {
	if input == nil {
		return nil, errors.New("doslaw: MCP CheckPitBhxh2026 requires a non-nil input")
	}
	cleanAsOf, err := validateISODate(input.AsOfDate, "CheckPitBhxh2026Input.AsOfDate")
	if err != nil {
		return nil, err
	}
	if math.IsNaN(input.GrossSalaryVND) || math.IsInf(input.GrossSalaryVND, 0) || input.GrossSalaryVND < 0 || input.GrossSalaryVND > 10_000_000_000 {
		return nil, errors.New("doslaw: MCP CheckPitBhxh2026 GrossSalaryVND must be a finite number between 0 and 10,000,000,000")
	}
	if input.InsuranceSalaryVND != nil && (math.IsNaN(*input.InsuranceSalaryVND) || math.IsInf(*input.InsuranceSalaryVND, 0) || *input.InsuranceSalaryVND < 0 || *input.InsuranceSalaryVND > 10_000_000_000) {
		return nil, errors.New("doslaw: MCP CheckPitBhxh2026 InsuranceSalaryVND must be a finite number between 0 and 10,000,000,000")
	}
	if input.WorkerType != "" && !validPitWorkerTypes[input.WorkerType] {
		return nil, fmt.Errorf("doslaw: MCP CheckPitBhxh2026 invalid worker_type %q", input.WorkerType)
	}
	if input.TaxResidency != "" && !validPitTaxResidencies[input.TaxResidency] {
		return nil, fmt.Errorf("doslaw: MCP CheckPitBhxh2026 invalid tax_residency %q", input.TaxResidency)
	}
	if input.Region != "" && !validPitBhxhRegions[input.Region] {
		return nil, fmt.Errorf("doslaw: MCP CheckPitBhxh2026 invalid region %q", input.Region)
	}
	if input.DependentsCount != nil && (*input.DependentsCount < 0 || *input.DependentsCount > 20) {
		return nil, errors.New("doslaw: MCP CheckPitBhxh2026 DependentsCount must be between 0 and 20")
	}
	if input.PaymentsPerMonth != nil && (*input.PaymentsPerMonth < 1 || *input.PaymentsPerMonth > 31) {
		return nil, errors.New("doslaw: MCP CheckPitBhxh2026 PaymentsPerMonth must be between 1 and 31")
	}
	if input.Locale != "" && input.Locale != LegalLocaleVI && input.Locale != LegalLocaleEN {
		return nil, fmt.Errorf("doslaw: MCP CheckPitBhxh2026 invalid locale %q", input.Locale)
	}
	payload := &CheckPitBhxh2026Input{
		AsOfDate:                     cleanAsOf,
		WorkerType:                   input.WorkerType,
		TaxResidency:                 input.TaxResidency,
		Region:                       input.Region,
		GrossSalaryVND:               input.GrossSalaryVND,
		InsuranceSalaryVND:           input.InsuranceSalaryVND,
		DependentsCount:              input.DependentsCount,
		PaymentsPerMonth:             input.PaymentsPerMonth,
		HasValidPitCommitment:        input.HasValidPitCommitment,
		IndividualWithholdingRequest: input.IndividualWithholdingRequest,
		Locale:                       input.Locale,
	}
	return m.CallTool(ctx, "check_pit_bhxh_2026", payload)
}
