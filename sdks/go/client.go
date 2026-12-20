package doslaw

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
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	defaultMaxRetries     = 2
	maxAllowedRetries     = 5
	defaultTimeout        = 30 * time.Second
	defaultRetryBaseDelay = 250 * time.Millisecond
	defaultRetryMaxDelay  = 10 * time.Second
	defaultUserAgent      = "dos-law-go/" + SDKVersion
	maxIssuerRunes        = 120
	minLegalYear          = 1945
	maxLegalYear          = 2100
)

var (
	catalogDocTypeSet = func() map[CatalogDocTypeInput]struct{} {
		m := make(map[CatalogDocTypeInput]struct{}, len(CatalogDocTypeInputValues))
		for _, v := range CatalogDocTypeInputValues {
			m[v] = struct{}{}
		}
		return m
	}()

	effectivenessStatusSet = map[EffectivenessStatus]struct{}{
		EffectivenessStatusEffective:       {},
		EffectivenessStatusAmended:         {},
		EffectivenessStatusExpired:         {},
		EffectivenessStatusNotYetEffective: {},
	}

	searchInScopeSet = map[SearchInScope]struct{}{
		SearchInScopeAll:     {},
		SearchInScopeNumber:  {},
		SearchInScopeTitle:   {},
		SearchInScopeContent: {},
	}

	jurisdictionScopeSet = map[JurisdictionScope]struct{}{
		JurisdictionScopeCentral:    {},
		JurisdictionScopeProvincial: {},
		JurisdictionScopeAll:        {},
	}

	catalogSortSet = map[BrowseCatalogSort]struct{}{
		BrowseCatalogSortIssuedDesc:    {},
		BrowseCatalogSortEffectiveDesc: {},
		BrowseCatalogSortDocNumberAsc:  {},
	}

	legalLocaleSet = map[LegalLocale]struct{}{
		LegalLocaleVI: {},
		LegalLocaleEN: {},
	}

	watchSubscriptionScopeSet = map[WatchSubscriptionScope]struct{}{
		WatchSubscriptionScopeLegal:           {},
		WatchSubscriptionScopeBusinessRiskMST: {},
		WatchSubscriptionScopeBoth:            {},
	}

	watchDeliveryModeSet = map[WatchDeliveryMode]struct{}{
		WatchDeliveryModeInAppOnly: {},
		WatchDeliveryModeWebhook:   {},
	}
)

// Client is a zero-dependency REST v1 client for the DOS Legal Core API.
type Client struct {
	apiKey         string
	baseURL        string
	httpClient     *http.Client
	timeout        time.Duration
	maxRetries     int
	retryBaseDelay time.Duration
	retryMaxDelay  time.Duration
	userAgent      string
	configErr      error
}

// ClientOption configures a Client created by NewClient.
type ClientOption func(*Client)

// WithBaseURL overrides DefaultBaseURL. Non-loopback endpoints must use https://.
func WithBaseURL(baseURL string) ClientOption {
	return func(c *Client) {
		c.baseURL = baseURL
	}
}

// WithHTTPClient provides a custom *http.Client used for outbound REST requests.
func WithHTTPClient(hc *http.Client) ClientOption {
	return func(c *Client) {
		if hc != nil {
			c.httpClient = hc
		}
	}
}

// WithTimeout sets the per-attempt HTTP timeout (default 30s).
func WithTimeout(timeout time.Duration) ClientOption {
	return func(c *Client) {
		if timeout <= 0 {
			c.configErr = fmt.Errorf("doslaw: timeout must be positive, got %v", timeout)
			return
		}
		c.timeout = timeout
	}
}

// WithMaxRetries sets the maximum retry attempts for 429/503 responses on safe routes (0..5, default 2).
func WithMaxRetries(maxRetries int) ClientOption {
	return func(c *Client) {
		c.maxRetries = maxRetries
	}
}

// WithUserAgent sets the User-Agent header sent on REST requests.
func WithUserAgent(userAgent string) ClientOption {
	return func(c *Client) {
		trimmed := strings.TrimSpace(userAgent)
		if trimmed != "" {
			c.userAgent = trimmed
		}
	}
}

// WithRetryDelays configures the base and maximum backoff delays for automatic retries.
func WithRetryDelays(baseDelay, maxDelay time.Duration) ClientOption {
	return func(c *Client) {
		c.retryBaseDelay = baseDelay
		c.retryMaxDelay = maxDelay
	}
}

// NewClient creates a new DOS Legal REST v1 API client.
func NewClient(apiKey string, opts ...ClientOption) (*Client, error) {
	if strings.TrimSpace(apiKey) == "" {
		return nil, errors.New("doslaw: NewClient requires a non-empty apiKey (dos_sk_...)")
	}

	c := &Client{
		apiKey:         apiKey,
		baseURL:        DefaultBaseURL,
		httpClient:     &http.Client{},
		timeout:        defaultTimeout,
		maxRetries:     defaultMaxRetries,
		retryBaseDelay: defaultRetryBaseDelay,
		retryMaxDelay:  defaultRetryMaxDelay,
		userAgent:      defaultUserAgent,
	}

	for _, opt := range opts {
		if opt != nil {
			opt(c)
		}
	}
	if c.configErr != nil {
		return nil, c.configErr
	}

	normalizedBaseURL, err := validateEndpointURL(c.baseURL, "BaseURL")
	if err != nil {
		return nil, err
	}
	c.baseURL = normalizedBaseURL

	if err := validateRetryConfig(c.maxRetries, c.retryBaseDelay, c.retryMaxDelay); err != nil {
		return nil, err
	}

	return c, nil
}

func validateEndpointURL(rawURL, fieldName string) (string, error) {
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return "", fmt.Errorf("doslaw: %s must not be empty", fieldName)
	}
	if strings.ContainsAny(trimmed, " \t\r\n") {
		return "", fmt.Errorf("doslaw: %s must not contain whitespace", fieldName)
	}

	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("doslaw: invalid %s: %w", fieldName, err)
	}
	if parsed.User != nil {
		return "", fmt.Errorf("doslaw: %s must not include embedded credentials", fieldName)
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", fmt.Errorf("doslaw: %s must not include query parameters or fragments", fieldName)
	}

	host := parsed.Hostname()
	if host == "" {
		return "", fmt.Errorf("doslaw: %s must include a host", fieldName)
	}
	if portStr := parsed.Port(); portStr != "" {
		port, err := strconv.Atoi(portStr)
		if err != nil || port < 1 || port > 65535 {
			return "", fmt.Errorf("doslaw: invalid port in %s", fieldName)
		}
	}

	scheme := strings.ToLower(parsed.Scheme)
	switch scheme {
	case "https":
		// Always allowed.
	case "http":
		if !isLoopbackHost(host) {
			return "", fmt.Errorf("doslaw: %s must use https:// for non-loopback hosts (got %s)", fieldName, parsed.Host)
		}
	default:
		return "", fmt.Errorf("doslaw: %s must use https:// (got scheme %q)", fieldName, parsed.Scheme)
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

func validateRetryConfig(maxRetries int, baseDelay, maxDelay time.Duration) error {
	if maxRetries < 0 || maxRetries > maxAllowedRetries {
		return fmt.Errorf("doslaw: maxRetries must be between 0 and %d", maxAllowedRetries)
	}
	if baseDelay < 0 {
		return errors.New("doslaw: retryBaseDelay must be non-negative")
	}
	if maxDelay < 0 {
		return errors.New("doslaw: retryMaxDelay must be non-negative")
	}
	return nil
}

func computeRetryDelay(attempt int, retryAfter time.Duration, hasRetryAfter bool, baseDelay, maxDelay time.Duration) (time.Duration, bool) {
	if hasRetryAfter {
		if retryAfter > maxDelay {
			return 0, false
		}
		return retryAfter, true
	}
	delay := baseDelay
	for i := 0; i < attempt; i++ {
		if delay >= maxDelay {
			return maxDelay, true
		}
		if delay > maxDelay/2 {
			delay = maxDelay
		} else {
			delay *= 2
		}
	}
	if delay > maxDelay {
		delay = maxDelay
	}
	return delay, true
}

func sleepWithContext(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func validateJurisdictionFilter(scope JurisdictionScope, province string) (JurisdictionScope, string, error) {
	cleanScope := JurisdictionScope(strings.TrimSpace(string(scope)))
	cleanProvince := strings.TrimSpace(province)

	if cleanScope != "" {
		if _, ok := jurisdictionScopeSet[cleanScope]; !ok {
			return "", "", fmt.Errorf("doslaw: invalid jurisdiction scope %q (must be central, provincial, or all)", cleanScope)
		}
	}
	if cleanScope == JurisdictionScopeCentral && cleanProvince != "" {
		return "", "", errors.New(`doslaw: invalid jurisdiction filter: scope "central" cannot be combined with a province filter`)
	}
	return cleanScope, cleanProvince, nil
}

func validateAdvancedFilters(
	docType CatalogDocTypeInput,
	status EffectivenessStatus,
	issuer string,
	year int,
	searchIn SearchInScope,
) (CatalogDocTypeInput, EffectivenessStatus, string, int, SearchInScope, error) {
	cleanDocType := CatalogDocTypeInput(strings.TrimSpace(string(docType)))
	if cleanDocType != "" {
		if _, ok := catalogDocTypeSet[cleanDocType]; !ok {
			return "", "", "", 0, "", fmt.Errorf("doslaw: invalid doc_type %q", cleanDocType)
		}
	}

	cleanStatus := EffectivenessStatus(strings.TrimSpace(string(status)))
	if cleanStatus != "" {
		if _, ok := effectivenessStatusSet[cleanStatus]; !ok {
			return "", "", "", 0, "", fmt.Errorf("doslaw: invalid status %q", cleanStatus)
		}
	}

	cleanIssuer := strings.TrimSpace(issuer)
	if utf8.RuneCountInString(cleanIssuer) > maxIssuerRunes {
		return "", "", "", 0, "", fmt.Errorf("doslaw: issuer must be at most %d characters", maxIssuerRunes)
	}

	if year != 0 && (year < minLegalYear || year > maxLegalYear) {
		return "", "", "", 0, "", fmt.Errorf("doslaw: year must be between %d and %d", minLegalYear, maxLegalYear)
	}

	cleanSearchIn := SearchInScope(strings.TrimSpace(string(searchIn)))
	if cleanSearchIn != "" {
		if _, ok := searchInScopeSet[cleanSearchIn]; !ok {
			return "", "", "", 0, "", fmt.Errorf("doslaw: invalid search_in %q (must be all, number, title, or content)", cleanSearchIn)
		}
	}

	return cleanDocType, cleanStatus, cleanIssuer, year, cleanSearchIn, nil
}

func buildSearchLawsPayload(req *SearchLawsRequest) (*SearchLawsRequest, error) {
	if req == nil || strings.TrimSpace(req.Query) == "" {
		return nil, errors.New("doslaw: SearchLaws requires a non-empty Query")
	}
	scope, province, err := validateJurisdictionFilter(req.Scope, req.Province)
	if err != nil {
		return nil, err
	}
	docType, status, issuer, year, searchIn, err := validateAdvancedFilters(
		req.DocType,
		req.Status,
		req.Issuer,
		req.Year,
		req.SearchIn,
	)
	if err != nil {
		return nil, err
	}

	if req.Limit < 0 {
		return nil, errors.New("doslaw: Limit must be non-negative")
	}

	payload := &SearchLawsRequest{
		Query:    req.Query,
		Domains:  req.Domains,
		AsOfDate: strings.TrimSpace(req.AsOfDate),
		MinTier:  QualityTier(strings.TrimSpace(string(req.MinTier))),
		Limit:    req.Limit,
		Scope:    scope,
		Province: province,
		DocType:  docType,
		Status:   status,
		Issuer:   issuer,
		Year:     year,
		SearchIn: searchIn,
	}
	return payload, nil
}

func buildBrowseCatalogQuery(req *BrowseCatalogRequest) (url.Values, error) {
	q := make(url.Values)
	if req == nil {
		return q, nil
	}

	scope, province, err := validateJurisdictionFilter(req.Scope, req.Province)
	if err != nil {
		return nil, err
	}
	docType, status, issuer, year, _, err := validateAdvancedFilters(
		req.DocType,
		req.Status,
		req.Issuer,
		req.Year,
		"",
	)
	if err != nil {
		return nil, err
	}

	cleanSort := BrowseCatalogSort(strings.TrimSpace(string(req.Sort)))
	if cleanSort != "" {
		if _, ok := catalogSortSet[cleanSort]; !ok {
			return nil, fmt.Errorf("doslaw: invalid sort %q", cleanSort)
		}
	}

	if trimmedQ := strings.TrimSpace(req.Q); trimmedQ != "" {
		if utf8.RuneCountInString(trimmedQ) > CatalogQueryMaxLength {
			return nil, fmt.Errorf("doslaw: catalog query q must be at most %d characters", CatalogQueryMaxLength)
		}
		q.Set("q", trimmedQ)
	}
	if domain := strings.TrimSpace(req.Domain); domain != "" {
		q.Set("domain", domain)
	}
	if docType != "" {
		q.Set("doc_type", string(docType))
	}
	if asOf := strings.TrimSpace(req.AsOfDate); asOf != "" {
		q.Set("as_of_date", asOf)
	}
	if status != "" {
		q.Set("status", string(status))
	}
	if issuer != "" {
		q.Set("issuer", issuer)
	}
	if year != 0 {
		q.Set("year", strconv.Itoa(year))
	}
	if cleanSort != "" {
		q.Set("sort", string(cleanSort))
	}
	if req.Page < 0 {
		return nil, errors.New("doslaw: Page must be non-negative")
	}
	if req.Limit < 0 {
		return nil, errors.New("doslaw: Limit must be non-negative")
	}
	if req.Page > 0 {
		q.Set("page", strconv.Itoa(req.Page))
	}
	if req.Limit > 0 {
		q.Set("limit", strconv.Itoa(req.Limit))
	}
	if scope != "" {
		q.Set("scope", string(scope))
	}
	if province != "" {
		q.Set("province", province)
	}
	return q, nil
}

func parseRetryAfterHeader(h http.Header) (time.Duration, bool) {
	raw := strings.TrimSpace(h.Get("Retry-After"))
	if raw == "" {
		return 0, false
	}
	secs, err := strconv.Atoi(raw)
	if err != nil || secs < 0 {
		return 0, false
	}
	return time.Duration(secs) * time.Second, true
}

func (c *Client) doRequest(
	ctx context.Context,
	method string,
	path string,
	query url.Values,
	reqBody any,
	retryable bool,
	out any,
) error {
	if ctx == nil {
		return errors.New("doslaw: context must not be nil")
	}

	targetURL := c.baseURL + path
	if len(query) > 0 {
		targetURL += "?" + query.Encode()
	}

	var payload []byte
	if reqBody != nil {
		var err error
		payload, err = json.Marshal(reqBody)
		if err != nil {
			return fmt.Errorf("doslaw: marshal request body: %w", err)
		}
	}

	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}

		statusCode, headers, rawBody, err := c.doAttempt(ctx, method, targetURL, "application/json", payload)
		if err != nil {
			return err
		}

		if statusCode >= 200 && statusCode < 300 {
			if out != nil && len(rawBody) > 0 {
				if err := json.Unmarshal(rawBody, out); err != nil {
					return fmt.Errorf("doslaw: decode response from %s: %w", path, err)
				}
			}
			return nil
		}

		retryAfter, hasRetryAfter := parseRetryAfterHeader(headers)
		if retryable && (statusCode == http.StatusTooManyRequests || statusCode == http.StatusServiceUnavailable) && attempt < c.maxRetries {
			if delay, shouldRetry := computeRetryDelay(attempt, retryAfter, hasRetryAfter, c.retryBaseDelay, c.retryMaxDelay); shouldRetry {
				if err := sleepWithContext(ctx, delay); err != nil {
					return err
				}
				continue
			}
		}

		return parseAPIError(statusCode, path, headers, rawBody, retryAfter)
	}
}

func (c *Client) doBinaryRequest(
	ctx context.Context,
	method string,
	path string,
	query url.Values,
	accept string,
	retryable bool,
) (http.Header, []byte, error) {
	if ctx == nil {
		return nil, nil, errors.New("doslaw: context must not be nil")
	}

	targetURL := c.baseURL + path
	if len(query) > 0 {
		targetURL += "?" + query.Encode()
	}

	for attempt := 0; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}

		statusCode, headers, rawBody, err := c.doAttempt(ctx, method, targetURL, accept, nil)
		if err != nil {
			return nil, nil, err
		}

		if statusCode >= 200 && statusCode < 300 {
			return headers, rawBody, nil
		}

		retryAfter, hasRetryAfter := parseRetryAfterHeader(headers)
		if retryable && (statusCode == http.StatusTooManyRequests || statusCode == http.StatusServiceUnavailable) && attempt < c.maxRetries {
			if delay, shouldRetry := computeRetryDelay(attempt, retryAfter, hasRetryAfter, c.retryBaseDelay, c.retryMaxDelay); shouldRetry {
				if err := sleepWithContext(ctx, delay); err != nil {
					return nil, nil, err
				}
				continue
			}
		}

		return nil, nil, parseAPIError(statusCode, path, headers, rawBody, retryAfter)
	}
}

func parseAPIError(statusCode int, path string, headers http.Header, rawBody []byte, retryAfter time.Duration) *APIError {
	apiErr := &APIError{
		StatusCode: statusCode,
		Message:    fmt.Sprintf("HTTP %d from %s", statusCode, path),
		RequestID:  strings.TrimSpace(headers.Get("X-Request-Id")),
		RetryAfter: retryAfter,
		RawBody:    rawBody,
	}

	var env apiErrorEnvelope
	if len(rawBody) > 0 && json.Unmarshal(rawBody, &env) == nil && env.Error != nil {
		apiErr.Type = env.Error.Type
		apiErr.Code = env.Error.Code
		if env.Error.Message != "" {
			apiErr.Message = env.Error.Message
		}
		if env.Error.RequestID != "" {
			apiErr.RequestID = env.Error.RequestID
		}
	}

	return apiErr
}

func (c *Client) doAttempt(
	ctx context.Context,
	method string,
	targetURL string,
	accept string,
	payload []byte,
) (int, http.Header, []byte, error) {
	attemptCtx := ctx
	var cancel context.CancelFunc
	if c.timeout > 0 {
		attemptCtx, cancel = context.WithTimeout(ctx, c.timeout)
		defer cancel()
	}

	var bodyReader io.Reader
	if payload != nil {
		bodyReader = bytes.NewReader(payload)
	}

	req, err := http.NewRequestWithContext(attemptCtx, method, targetURL, bodyReader)
	if err != nil {
		return 0, nil, nil, fmt.Errorf("doslaw: build request: %w", err)
	}

	req.Header.Set("Authorization", "Bearer "+c.apiKey)
	if accept != "" {
		req.Header.Set("Accept", accept)
	} else {
		req.Header.Set("Accept", "application/json")
	}
	req.Header.Set("User-Agent", c.userAgent)
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, nil, nil, err
	}
	defer resp.Body.Close()

	rawBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return resp.StatusCode, resp.Header, nil, fmt.Errorf("doslaw: read response body: %w", err)
	}
	return resp.StatusCode, resp.Header, rawBody, nil
}

// BrowseCatalog calls GET /catalog with optional domain, doc_type, temporal, jurisdiction, and pagination filters.
func (c *Client) BrowseCatalog(ctx context.Context, req *BrowseCatalogRequest) (*CatalogResponse, error) {
	q, err := buildBrowseCatalogQuery(req)
	if err != nil {
		return nil, err
	}
	var out CatalogResponse
	if err := c.doRequest(ctx, http.MethodGet, "/catalog", q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// SearchLaws calls POST /search for hybrid bitemporal Vietnamese legal search.
func (c *Client) SearchLaws(ctx context.Context, req *SearchLawsRequest) (*EvidencePack, error) {
	payload, err := buildSearchLawsPayload(req)
	if err != nil {
		return nil, err
	}
	var out EvidencePack
	if err := c.doRequest(ctx, http.MethodPost, "/search", nil, payload, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetArticle calls GET /article to fetch an exact clause/article by Canonical URI.
func (c *Client) GetArticle(ctx context.Context, req *GetArticleRequest) (*GetArticleResponse, error) {
	if req == nil || strings.TrimSpace(req.NodeURI) == "" {
		return nil, errors.New("doslaw: GetArticle requires a non-empty NodeURI")
	}
	q := make(url.Values)
	q.Set("node_uri", req.NodeURI)
	if asOf := strings.TrimSpace(req.AsOfDate); asOf != "" {
		q.Set("as_of_date", asOf)
	}
	var out GetArticleResponse
	if err := c.doRequest(ctx, http.MethodGet, "/article", q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetLawAsOf calls GET /as-of to reconstruct a point-in-time consolidated document view.
func (c *Client) GetLawAsOf(ctx context.Context, req *GetLawAsOfRequest) (*LawAsOfResponse, error) {
	if req == nil || strings.TrimSpace(req.DocURI) == "" || strings.TrimSpace(req.AsOfDate) == "" {
		return nil, errors.New("doslaw: GetLawAsOf requires non-empty DocURI and AsOfDate")
	}
	q := make(url.Values)
	q.Set("doc_uri", req.DocURI)
	q.Set("as_of_date", req.AsOfDate)
	if locale := LegalLocale(strings.TrimSpace(string(req.Locale))); locale != "" {
		if _, ok := legalLocaleSet[locale]; !ok {
			return nil, fmt.Errorf("doslaw: invalid locale %q (must be vi or en)", locale)
		}
		q.Set("locale", string(locale))
	}
	var out LawAsOfResponse
	if err := c.doRequest(ctx, http.MethodGet, "/as-of", q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CheckEffectiveness calls POST /effectiveness for deterministic point-in-time effectiveness verification.
func (c *Client) CheckEffectiveness(ctx context.Context, req *CheckEffectivenessRequest) (*CheckEffectivenessResponse, error) {
	if req == nil || strings.TrimSpace(req.DocURIOrNodeURI) == "" || strings.TrimSpace(req.AsOfDate) == "" {
		return nil, errors.New("doslaw: CheckEffectiveness requires non-empty DocURIOrNodeURI and AsOfDate")
	}
	var out CheckEffectivenessResponse
	if err := c.doRequest(ctx, http.MethodPost, "/effectiveness", nil, req, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CompareVersions calls POST /compare for a clause-level diff between two legal dates.
func (c *Client) CompareVersions(ctx context.Context, req *CompareVersionsRequest) (*CompareVersionsResponse, error) {
	if req == nil || strings.TrimSpace(req.NodeURI) == "" || strings.TrimSpace(req.DateA) == "" || strings.TrimSpace(req.DateB) == "" {
		return nil, errors.New("doslaw: CompareVersions requires non-empty NodeURI, DateA, and DateB")
	}
	var out CompareVersionsResponse
	if err := c.doRequest(ctx, http.MethodPost, "/compare", nil, req, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetRelatedLaws calls POST /related for recursive temporal knowledge graph traversal.
func (c *Client) GetRelatedLaws(ctx context.Context, req *GetRelatedLawsRequest) (*GetRelatedLawsResponse, error) {
	if req == nil || strings.TrimSpace(req.DocURI) == "" {
		return nil, errors.New("doslaw: GetRelatedLaws requires a non-empty DocURI")
	}
	var out GetRelatedLawsResponse
	if err := c.doRequest(ctx, http.MethodPost, "/related", nil, req, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetRecentChanges calls POST /recent-changes to list newly published, amended, repealed, or upcoming changes.
func (c *Client) GetRecentChanges(ctx context.Context, req *GetRecentChangesRequest) (*GetRecentChangesResponse, error) {
	if req == nil || strings.TrimSpace(req.SinceDate) == "" {
		return nil, errors.New("doslaw: GetRecentChanges requires a non-empty SinceDate")
	}
	var out GetRecentChangesResponse
	if err := c.doRequest(ctx, http.MethodPost, "/recent-changes", nil, req, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetWikiTopic calls POST /wiki/topics to fetch a derived Legal Wiki synthesis by slug or query.
func (c *Client) GetWikiTopic(ctx context.Context, req *GetWikiTopicRequest) (*GetWikiTopicResponse, error) {
	if req == nil || strings.TrimSpace(req.SlugOrQuery) == "" {
		return nil, errors.New("doslaw: GetWikiTopic requires a non-empty SlugOrQuery")
	}
	var out GetWikiTopicResponse
	if err := c.doRequest(ctx, http.MethodPost, "/wiki/topics", nil, req, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetWikiTopicBySlug calls GET /wiki/topics/{slug} to fetch a derived Legal Wiki synthesis by exact slug.
func (c *Client) GetWikiTopicBySlug(ctx context.Context, slug string, opts *GetWikiTopicBySlugOptions) (*GetWikiTopicResponse, error) {
	cleanSlug := strings.TrimSpace(slug)
	if cleanSlug == "" {
		return nil, errors.New("doslaw: GetWikiTopicBySlug requires a non-empty slug")
	}
	q := make(url.Values)
	if opts != nil {
		q.Set("include_stale", strconv.FormatBool(opts.IncludeStale))
	}
	var out GetWikiTopicResponse
	if err := c.doRequest(ctx, http.MethodGet, "/wiki/topics/"+url.PathEscape(cleanSlug), q, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// VerifyCitation calls POST /citations/verify for anti-hallucination citation verification.
func (c *Client) VerifyCitation(ctx context.Context, req *VerifyCitationRequest) (*VerifyCitationResponse, error) {
	if req == nil || strings.TrimSpace(req.ClaimText) == "" || strings.TrimSpace(req.CitedDocNumber) == "" {
		return nil, errors.New("doslaw: VerifyCitation requires non-empty ClaimText and CitedDocNumber")
	}
	var out VerifyCitationResponse
	if err := c.doRequest(ctx, http.MethodPost, "/citations/verify", nil, req, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// CheckObligations calls POST /compliance/obligations to query human-approved statutory compliance rules.
func (c *Client) CheckObligations(ctx context.Context, req *CheckObligationsRequest) (*CheckObligationsResponse, error) {
	if req == nil || (req.EntityProfile == nil && strings.TrimSpace(req.EntityProfileID) == "") {
		return nil, errors.New("doslaw: CheckObligations requires either EntityProfile or EntityProfileID")
	}
	if strings.TrimSpace(req.PeriodYM) == "" {
		return nil, errors.New("doslaw: CheckObligations requires a non-empty PeriodYM")
	}
	var out CheckObligationsResponse
	if err := c.doRequest(ctx, http.MethodPost, "/compliance/obligations", nil, req, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ListWatchSubscriptions calls GET /watch/subscriptions to list active Legal Watch subscriptions.
func (c *Client) ListWatchSubscriptions(ctx context.Context) (*ListWatchSubscriptionsResponse, error) {
	var out ListWatchSubscriptionsResponse
	if err := c.doRequest(ctx, http.MethodGet, "/watch/subscriptions", nil, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func buildSubscribeChangesPayload(req *SubscribeChangesRequest) (*SubscribeChangesRequest, error) {
	if req == nil {
		return nil, errors.New("doslaw: SubscribeChanges requires a non-nil request")
	}

	cleanScope := WatchSubscriptionScope(strings.TrimSpace(string(req.SubscriptionScope)))
	if cleanScope != "" {
		if _, ok := watchSubscriptionScopeSet[cleanScope]; !ok {
			return nil, fmt.Errorf("doslaw: invalid subscription_scope %q (must be legal, business_risk_mst, or both)", cleanScope)
		}
	}

	cleanDeliveryMode := WatchDeliveryMode(strings.TrimSpace(string(req.DeliveryMode)))
	if cleanDeliveryMode != "" {
		if _, ok := watchDeliveryModeSet[cleanDeliveryMode]; !ok {
			return nil, fmt.Errorf("doslaw: invalid delivery_mode %q (must be in_app_only or webhook)", cleanDeliveryMode)
		}
	}

	if cleanScope != WatchSubscriptionScopeBusinessRiskMST && len(req.Domains) == 0 && len(req.DocURIs) == 0 {
		return nil, errors.New("doslaw: SubscribeChanges requires at least one domain or doc_uri (unless subscription_scope is business_risk_mst)")
	}

	var cleanWebhookURL *string
	if req.WebhookURL != nil {
		trimmed := strings.TrimSpace(*req.WebhookURL)
		if trimmed == "" {
			return nil, errors.New("doslaw: WebhookURL must not be blank when provided (pass nil to omit)")
		}
		cleanWebhookURL = &trimmed
	}

	if cleanDeliveryMode == WatchDeliveryModeWebhook && cleanWebhookURL == nil {
		return nil, errors.New("doslaw: WebhookURL is required when delivery_mode is webhook")
	}
	if cleanDeliveryMode == WatchDeliveryModeInAppOnly && cleanWebhookURL != nil {
		return nil, errors.New("doslaw: WebhookURL must be nil when delivery_mode is in_app_only")
	}

	return &SubscribeChangesRequest{
		Domains:           req.Domains,
		DocURIs:           req.DocURIs,
		EntityProfileID:   strings.TrimSpace(req.EntityProfileID),
		WebhookURL:        cleanWebhookURL,
		SubscriptionScope: cleanScope,
		DeliveryMode:      cleanDeliveryMode,
	}, nil
}

// SubscribeChanges calls POST /watch/subscriptions to create a Legal Watch in-app or HMAC webhook subscription.
// Note: tenant_org_id is bound exclusively server-side and is never sent by this SDK.
// This mutating endpoint is never automatically retried.
func (c *Client) SubscribeChanges(ctx context.Context, req *SubscribeChangesRequest) (*SubscribeChangesResponse, error) {
	payload, err := buildSubscribeChangesPayload(req)
	if err != nil {
		return nil, err
	}
	var out SubscribeChangesResponse
	if err := c.doRequest(ctx, http.MethodPost, "/watch/subscriptions", nil, payload, false, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// DeleteWatchSubscription calls DELETE /watch/subscriptions/{id}.
func (c *Client) DeleteWatchSubscription(ctx context.Context, subscriptionID string) (*DeleteWatchSubscriptionResponse, error) {
	cleanID := strings.TrimSpace(subscriptionID)
	if cleanID == "" {
		return nil, errors.New("doslaw: DeleteWatchSubscription requires a non-empty subscriptionID")
	}
	var out DeleteWatchSubscriptionResponse
	if err := c.doRequest(ctx, http.MethodDelete, "/watch/subscriptions/"+url.PathEscape(cleanID), nil, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// SubmitFeedback calls POST /feedback to submit practitioner legal feedback (non-retryable).
func (c *Client) SubmitFeedback(ctx context.Context, req *SubmitFeedbackRequest) (*FeedbackSubmissionReceipt, error) {
	if req == nil || strings.TrimSpace(string(req.Category)) == "" || strings.TrimSpace(req.Summary) == "" {
		return nil, errors.New("doslaw: SubmitFeedback requires non-empty Category and Summary")
	}
	var out FeedbackSubmissionReceipt
	if err := c.doRequest(ctx, http.MethodPost, "/feedback", nil, req, false, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// ListAnnotations calls GET /annotations to list tenant-isolated legal bookmarks, notes, and watchlists.
func (c *Client) ListAnnotations(ctx context.Context) ([]TenantAnnotation, error) {
	var out []TenantAnnotation
	if err := c.doRequest(ctx, http.MethodGet, "/annotations", nil, nil, true, &out); err != nil {
		return nil, err
	}
	return out, nil
}

// CreateAnnotation calls POST /annotations to create a tenant-isolated annotation (non-retryable).
func (c *Client) CreateAnnotation(ctx context.Context, req *CreateAnnotationRequest) (*TenantAnnotation, error) {
	if req == nil || strings.TrimSpace(string(req.Kind)) == "" || strings.TrimSpace(req.NodeURI) == "" || strings.TrimSpace(req.Title) == "" {
		return nil, errors.New("doslaw: CreateAnnotation requires non-empty Kind, NodeURI, and Title")
	}
	var out TenantAnnotation
	if err := c.doRequest(ctx, http.MethodPost, "/annotations", nil, req, false, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// DeleteAnnotation calls DELETE /annotations/{id}.
func (c *Client) DeleteAnnotation(ctx context.Context, annotationID string) (*DeleteAnnotationResponse, error) {
	cleanID := strings.TrimSpace(annotationID)
	if cleanID == "" {
		return nil, errors.New("doslaw: DeleteAnnotation requires a non-empty annotationID")
	}
	var out DeleteAnnotationResponse
	if err := c.doRequest(ctx, http.MethodDelete, "/annotations/"+url.PathEscape(cleanID), nil, nil, true, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// GetOpenAPISpec calls GET /openapi.json to fetch the live OpenAPI 3.1 document.
func (c *Client) GetOpenAPISpec(ctx context.Context) (map[string]any, error) {
	var out map[string]any
	if err := c.doRequest(ctx, http.MethodGet, "/openapi.json", nil, nil, true, &out); err != nil {
		return nil, err
	}
	return out, nil
}
