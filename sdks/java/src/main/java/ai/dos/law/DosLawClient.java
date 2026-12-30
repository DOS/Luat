package ai.dos.law;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * Zero-dependency Java 17+ / Kotlin client for all 29 DOS Legal Core REST v1 operations.
 *
 * <p>Uses {@link java.net.http.HttpClient} with redirects disabled, enforces HTTPS on all
 * non-loopback endpoints, rejects client-supplied {@code tenant_org_id} and non-HTTPS
 * {@code webhook_url} values, and always sends {@code checkBusinessRisk} over
 * {@code POST /risk/lookup} with a JSON body (never a GET query string).
 */
public final class DosLawClient {

    public static final int MAX_ALLOWED_RETRIES = 5;

    private static final Pattern SAFE_PATH_SEGMENT = Pattern.compile("\\A[A-Za-z0-9._-]+\\z");

    /**
     * Immutable snapshot of an outbound HTTP request (for diagnostics and conformance testing).
     */
    public record RecordedRequest(
        String method,
        String path,
        String rawQuery,
        String authorization,
        String accept,
        String contentType,
        String userAgent,
        String mcpSessionId,
        String mcpProtocolVersion
    ) {
    }

    private final String apiKey;
    private final String baseUrl;
    private final String userAgent;
    private final Duration timeout;
    private final int maxRetries;
    private final Duration retryBaseDelay;
    private final Duration retryMaxDelay;
    private final HttpClient httpClient;
    private final Consumer<RecordedRequest> requestObserver;

    private DosLawClient(Builder builder) {
        this.apiKey = validateApiKey(builder.apiKey);
        this.baseUrl = validateEndpointUrl(builder.baseUrl, "baseUrl");
        validateTimeoutAndRetry(builder.timeout, builder.maxRetries, builder.retryBaseDelay, builder.retryMaxDelay);
        this.userAgent = (builder.userAgent != null && !builder.userAgent.isBlank())
            ? builder.userAgent.trim()
            : LawConstants.DEFAULT_USER_AGENT;
        this.timeout = builder.timeout;
        this.maxRetries = builder.maxRetries;
        this.retryBaseDelay = builder.retryBaseDelay;
        this.retryMaxDelay = builder.retryMaxDelay;
        this.httpClient = builder.httpClient != null
            ? builder.httpClient
            : HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(builder.timeout)
                .build();
        this.requestObserver = builder.requestObserver;
    }

    /**
     * Static factory for concise Java and Kotlin instantiation with default production settings.
     */
    public static DosLawClient create(String apiKey) {
        return builder(apiKey).build();
    }

    /**
     * Creates a new {@link Builder} initialized with the required API key.
     */
    public static Builder builder(String apiKey) {
        return new Builder(apiKey);
    }

    /** Returns the normalized REST v1 base URL configured on this client. */
    public String getBaseUrl() {
        return baseUrl;
    }

    // -------------------------------------------------------------------------
    // 29 DOS Legal Core REST v1 Operations
    // -------------------------------------------------------------------------

    /** 1. {@code GET /catalog} — Browse and filter the Vietnamese legal catalog with facets. */
    public Map<String, Object> browseCatalog(Map<String, Object> query) {
        Map<String, Object> q = query != null ? query : Map.of();
        rejectTenantOrgId(q);
        validateJurisdictionFilter(asOptionalString(q.get("scope")), asOptionalString(q.get("province")));
        Map<String, Object> normalized = new LinkedHashMap<>(q);
        if (q.containsKey("q")) {
            Object rawQ = q.get("q");
            if (rawQ == null) {
                normalized.remove("q");
            } else if (!(rawQ instanceof String qStr)) {
                throw new IllegalArgumentException("doslaw: q must be a string.");
            } else {
                String cleanQ = qStr.strip();
                if (cleanQ.isEmpty()) {
                    normalized.remove("q");
                } else if (cleanQ.length() > LawConstants.CATALOG_QUERY_MAX_LENGTH) {
                    throw new IllegalArgumentException(
                        "doslaw: q must be at most " + LawConstants.CATALOG_QUERY_MAX_LENGTH + " characters."
                    );
                } else {
                    normalized.put("q", cleanQ);
                }
            }
        }
        return getObject("/catalog", normalized);
    }

    /** 2. {@code POST /search} — Hybrid Vietnamese legal search returning an EvidencePack. */
    public Map<String, Object> searchLaws(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        String q = asOptionalString(body.get("query"));
        if (q == null || q.isBlank()) {
            throw new IllegalArgumentException("searchLaws requires a non-empty query");
        }
        validateJurisdictionFilter(asOptionalString(body.get("scope")), asOptionalString(body.get("province")));
        return postObject("/search", body, true);
    }

    /** 3. {@code GET /article} — Fetch an exact legal article/clause by canonical URI. */
    public Map<String, Object> getArticle(String nodeUri, String asOfDate) {
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("node_uri", nodeUri);
        if (asOfDate != null && !asOfDate.isBlank()) {
            q.put("as_of_date", asOfDate);
        }
        return getArticle(q);
    }

    /** 3. {@code GET /article} — Fetch an exact legal article/clause by query map. */
    public Map<String, Object> getArticle(Map<String, Object> query) {
        Objects.requireNonNull(query, "query must not be null");
        rejectTenantOrgId(query);
        CanonicalUri.validate(asOptionalString(query.get("node_uri")));
        return getObject("/article", query);
    }

    /** 4. {@code GET /as-of} — Point-in-time consolidated document view. */
    public Map<String, Object> getLawAsOf(String docUri, String asOfDate, String locale) {
        Map<String, Object> q = new LinkedHashMap<>();
        q.put("doc_uri", docUri);
        q.put("as_of_date", asOfDate);
        if (locale != null && !locale.isBlank()) {
            q.put("locale", locale);
        }
        return getLawAsOf(q);
    }

    /** 4. {@code GET /as-of} — Point-in-time consolidated document view by query map. */
    public Map<String, Object> getLawAsOf(Map<String, Object> query) {
        Objects.requireNonNull(query, "query must not be null");
        rejectTenantOrgId(query);
        String docUri = asOptionalString(query.get("doc_uri"));
        if (!CanonicalUri.isValidDocumentUri(docUri)) {
            throw new IllegalArgumentException("getLawAsOf requires a valid canonical document URI: " + docUri);
        }
        String asOfDate = asOptionalString(query.get("as_of_date"));
        if (asOfDate == null || asOfDate.isBlank()) {
            throw new IllegalArgumentException("getLawAsOf requires as_of_date (YYYY-MM-DD)");
        }
        return getObject("/as-of", query);
    }

    /** 5. {@code POST /effectiveness} — Deterministic point-in-time effectiveness check. */
    public Map<String, Object> checkEffectiveness(String docUriOrNodeUri, String asOfDate) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("doc_uri_or_node_uri", docUriOrNodeUri);
        body.put("as_of_date", asOfDate);
        return checkEffectiveness(body);
    }

    /** 5. {@code POST /effectiveness} — Deterministic point-in-time effectiveness check. */
    public Map<String, Object> checkEffectiveness(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        CanonicalUri.validate(asOptionalString(body.get("doc_uri_or_node_uri")));
        return postObject("/effectiveness", body, true);
    }

    /** 6. {@code POST /compare} — Structured clause-level diff between two legal dates. */
    public Map<String, Object> compareVersions(String nodeUri, String dateA, String dateB) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("node_uri", nodeUri);
        body.put("date_a", dateA);
        body.put("date_b", dateB);
        return compareVersions(body);
    }

    /** 6. {@code POST /compare} — Structured clause-level diff between two legal dates. */
    public Map<String, Object> compareVersions(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        CanonicalUri.validate(asOptionalString(body.get("node_uri")));
        return postObject("/compare", body, true);
    }

    /** 7. {@code POST /related} — Recursive temporal knowledge graph traversal. */
    public Map<String, Object> getRelatedLaws(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        String docUri = asOptionalString(body.get("doc_uri"));
        if (!CanonicalUri.isValidDocumentUri(docUri)) {
            throw new IllegalArgumentException("getRelatedLaws requires a valid canonical document URI: " + docUri);
        }
        return postObject("/related", body, true);
    }

    /** 8. {@code POST /recent-changes} — Recently published, amended, or repealed legal provisions. */
    public Map<String, Object> getRecentChanges(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        return postObject("/recent-changes", body, true);
    }

    /** 9. {@code POST /wiki/topics} — Fetch/query a derived Legal Wiki synthesis. */
    public Map<String, Object> getWikiTopic(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        return postObject("/wiki/topics", body, true);
    }

    /** Alias for {@link #getWikiTopic(Map)} ({@code POST /wiki/topics}). */
    public Map<String, Object> createWikiTopic(Map<String, Object> body) {
        return getWikiTopic(body);
    }

    /** 10. {@code GET /wiki/topics/{slug}} — Fetch a Legal Wiki topic by slug. */
    public Map<String, Object> getWikiTopicBySlug(String slug, boolean includeStale) {
        String safeSlug = validatePathSegment(slug, "slug");
        Map<String, Object> q = includeStale ? Map.of("include_stale", true) : Map.of();
        return getObject("/wiki/topics/" + encodePathSegment(safeSlug), q);
    }

    /** 11. {@code POST /citations/verify} — Anti-hallucination citation verifier. */
    public Map<String, Object> verifyCitation(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        return postObject("/citations/verify", body, true);
    }

    /** 12. {@code POST /compliance/obligations} — Query human-approved deterministic Compliance Rules. */
    public Map<String, Object> checkObligations(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        return postObject("/compliance/obligations", body, true);
    }

    /** 13. {@code POST /compliance/impact} — Before-vs-after regulatory impact assessment. */
    public Map<String, Object> assessRegulatoryImpact(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        String nodeUri = asOptionalString(body.get("node_uri"));
        String docUri = asOptionalString(body.get("doc_uri"));
        if (nodeUri != null) {
            CanonicalUri.validate(nodeUri);
        }
        if (docUri != null && !CanonicalUri.isValidDocumentUri(docUri)) {
            throw new IllegalArgumentException("assessRegulatoryImpact doc_uri must be a valid canonical document URI");
        }
        if (nodeUri == null && docUri == null) {
            throw new IllegalArgumentException("assessRegulatoryImpact requires node_uri or doc_uri");
        }
        return postObject("/compliance/impact", body, true);
    }

    /** 14. {@code POST /watch/subscriptions} — Register Legal Watch / Business Risk notifications. */
    public Map<String, Object> subscribeChanges(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        validateWebhookUrlIfPresent(body.get("webhook_url"));
        return postObject("/watch/subscriptions", body, false);
    }

    /** 15. {@code GET /watch/subscriptions} — List active Legal Watch subscriptions. */
    public Map<String, Object> listWatchSubscriptions() {
        return getObject("/watch/subscriptions", Map.of());
    }

    /** 16. {@code DELETE /watch/subscriptions/{id}} — Delete a Legal Watch subscription. */
    public Map<String, Object> deleteWatchSubscription(String subscriptionId) {
        String safeId = validatePathSegment(subscriptionId, "subscriptionId");
        return deleteObject("/watch/subscriptions/" + encodePathSegment(safeId));
    }

    /** 17. {@code POST /feedback} — Submit practitioner feedback on a legal document or clause. */
    public Map<String, Object> submitFeedback(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        return postObject("/feedback", body, false);
    }

    /** 18. {@code GET /annotations} — List user bookmarks and annotations. */
    public List<Object> listAnnotations() {
        return listAnnotations(Map.of());
    }

    /** 18. {@code GET /annotations} — List user bookmarks and annotations with optional filters. */
    public List<Object> listAnnotations(Map<String, Object> query) {
        Map<String, Object> q = query != null ? query : Map.of();
        rejectTenantOrgId(q);
        Object parsed = requestJson("GET", "/annotations", q, null, true);
        if (parsed instanceof List<?> list) {
            @SuppressWarnings("unchecked")
            List<Object> typed = (List<Object>) list;
            return typed;
        }
        if (parsed instanceof Map<?, ?> map && map.get("annotations") instanceof List<?> list) {
            @SuppressWarnings("unchecked")
            List<Object> typed = (List<Object>) list;
            return typed;
        }
        throw new DosLawException(0, LawConstants.ERR_INTERNAL_ERROR, "Expected JSON array from GET /annotations", null, parsed);
    }

    /** 19. {@code POST /annotations} — Create a bookmark or note on a legal node. */
    public Map<String, Object> createAnnotation(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        CanonicalUri.validate(asOptionalString(body.get("node_uri")));
        return postObject("/annotations", body, false);
    }

    /** 20. {@code DELETE /annotations/{id}} — Delete a bookmark or annotation. */
    public Map<String, Object> deleteAnnotation(String annotationId) {
        String safeId = validatePathSegment(annotationId, "annotationId");
        return deleteObject("/annotations/" + encodePathSegment(safeId));
    }

    /** 21. {@code GET /entitlements} — Fetch authenticated tenant tier and Business Risk quotas. */
    public Map<String, Object> getEntitlements() {
        return getObject("/entitlements", Map.of());
    }

    /** 22. {@code POST /risk/lookup} — Check Vietnamese taxpayer registration &amp; public risk bulletins (POST JSON body only). */
    public Map<String, Object> checkBusinessRisk(String taxCode) {
        TaxCode.validate(taxCode);
        return checkBusinessRisk(Map.of("tax_code", taxCode));
    }

    /** 22. {@code POST /risk/lookup} — Check Vietnamese taxpayer registration &amp; public risk bulletins (strictly POST JSON body, never GET). */
    public Map<String, Object> checkBusinessRisk(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        TaxCode.validate(asOptionalString(body.get("tax_code")));
        return postObject("/risk/lookup", body, true);
    }

    /** 23. {@code POST /risk/invoice-check} — Evaluate point-in-time e-invoice vendor legal risk. */
    public Map<String, Object> checkInvoiceVendorRisk(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        TaxCode.validate(asOptionalString(body.get("tax_code")));
        String invoiceDate = asOptionalString(body.get("invoice_date"));
        if (invoiceDate == null || invoiceDate.isBlank()) {
            throw new IllegalArgumentException("checkInvoiceVendorRisk requires invoice_date (YYYY-MM-DD)");
        }
        return postObject("/risk/invoice-check", body, true);
    }

    /** 24. {@code GET /risk/watchlist} — List monitored Vietnamese MSTs on the tenant watchlist. */
    public Map<String, Object> listMstWatchlist() {
        return listMstWatchlist(Map.of());
    }

    /** 24. {@code GET /risk/watchlist} — List monitored Vietnamese MSTs with pagination query. */
    public Map<String, Object> listMstWatchlist(Map<String, Object> query) {
        Map<String, Object> q = query != null ? query : Map.of();
        rejectTenantOrgId(q);
        return getObject("/risk/watchlist", q);
    }

    /** 25. {@code POST /risk/watchlist} — Add one or more Vietnamese MSTs to the watchlist. */
    public Map<String, Object> addMstWatchlist(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        Object itemsObj = body.get("items");
        if (itemsObj instanceof Collection<?> items) {
            for (Object item : items) {
                if (item instanceof Map<?, ?> itemMap) {
                    TaxCode.validate(asOptionalString(itemMap.get("tax_code")));
                }
            }
        }
        return postObject("/risk/watchlist", body, false);
    }

    /** 26. {@code DELETE /risk/watchlist/{id}} — Remove a monitored MST from the watchlist. */
    public Map<String, Object> deleteMstWatchlistItem(String itemId) {
        String safeId = validatePathSegment(itemId, "itemId");
        return deleteObject("/risk/watchlist/" + encodePathSegment(safeId));
    }

    /** 27. {@code POST /risk/corrections} — Submit a Business Risk correction/reinstatement request. */
    public Map<String, Object> createBusinessRiskCorrection(Map<String, Object> body) {
        Objects.requireNonNull(body, "body must not be null");
        rejectTenantOrgId(body);
        TaxCode.validate(asOptionalString(body.get("tax_code")));
        return postObject("/risk/corrections", body, false);
    }

    /** 28. {@code GET /case-law} — Search official Supreme People's Court precedents (Án lệ) with default filters. */
    public Map<String, Object> searchCaseLawPrecedents() {
        return searchCaseLawPrecedents(Map.of());
    }

    /**
     * 28. {@code GET /case-law} — Search official Supreme People's Court precedents (Án lệ)
     * by keyword, domain, status, year, cited statutory {@code doc_uri}, and pagination.
     *
     * @param query optional filter map ({@code q}, {@code domain}, {@code status}, {@code year},
     *              {@code doc_uri}, {@code page}, {@code limit})
     * @return paginated precedent summaries with facet counts
     */
    public Map<String, Object> searchCaseLawPrecedents(Map<String, Object> query) {
        Map<String, Object> validated = validateCaseLawSearchParams(query);
        return getObject("/case-law", validated);
    }

    /**
     * 29. {@code GET /case-law/{slug}} — Fetch full details of an official Supreme People's Court
     * precedent (Án lệ) including full text and linked statutory legal bases.
     *
     * @param slug canonical lowercase ASCII kebab-case precedent slug (1..160 characters)
     * @return full precedent detail object
     */
    public Map<String, Object> getCaseLawPrecedent(String slug) {
        String cleanSlug = validateCaseLawSlug(slug);
        return getObject("/case-law/" + encodePathSegment(cleanSlug), Map.of());
    }

    /** 30. {@code GET /templates} — Search Official Vietnamese Legal Templates with default filters. */
    public Map<String, Object> listTemplates() {
        return listTemplates(Map.of());
    }

    /**
     * 30. {@code GET /templates} — Search Official Vietnamese Legal Templates and Administrative Forms
     * by keyword, domain, source type, effectiveness status, point-in-time date, and pagination.
     *
     * @param query optional filter map ({@code q}, {@code domain}, {@code source_type}, {@code status},
     *              {@code as_of_date}, {@code page}, {@code limit})
     * @return paginated template summaries with filters, source counts, and available domains
     */
    public Map<String, Object> listTemplates(Map<String, Object> query) {
        Map<String, Object> validated = validateTemplatesSearchParams(query);
        return getObject("/templates", validated);
    }

    /**
     * 31. {@code GET /templates/{id}} — Fetch full details of an Official Legal Template by canonical ID.
     *
     * @param id canonical template identifier ({@code proc:...} or {@code app:...})
     * @return full template detail object
     */
    public Map<String, Object> getTemplateById(String id) {
        return getTemplateById(id, null);
    }

    /**
     * 31. {@code GET /templates/{id}} — Fetch full details of an Official Legal Template by canonical ID
     * with an optional point-in-time {@code as_of_date} ({@code YYYY-MM-DD}).
     *
     * @param id canonical template identifier ({@code proc:...} or {@code app:...})
     * @param asOfDate optional ISO evaluation date ({@code YYYY-MM-DD})
     * @return full template detail object
     */
    public Map<String, Object> getTemplateById(String id, String asOfDate) {
        String cleanId = validateTemplateId(id);
        Map<String, Object> query = new LinkedHashMap<>();
        if (asOfDate != null && !asOfDate.isBlank()) {
            query.put("as_of_date", validateIsoDate(asOfDate.strip(), "as_of_date"));
        }
        return getObject("/templates/" + encodePathSegment(cleanId), query);
    }

    /**
     * 32. {@code GET /templates/{id}/docx} — Download a Curated Contract Template as raw binary
     * OOXML ({@code .docx}) bytes.
     *
     * <p>Strictly validates {@code id} with {@link CanonicalUri#isValidCuratedTemplateId(String)},
     * percent-encodes {@code :} as {@code %3A}, preserves raw binary bytes using
     * {@link HttpResponse.BodyHandlers#ofByteArray()}, and parses JSON error envelopes into
     * {@link DosLawException} on 4xx/5xx responses.
     *
     * @param id canonical curated template identifier ({@code curated:<slug>})
     * @return binary {@link TemplateDocxDownload} payload with metadata headers
     */
    public TemplateDocxDownload downloadTemplateDocx(String id) {
        String cleanId = validateCuratedTemplateId(id);
        String path = "/templates/" + encodePathSegment(cleanId) + "/docx";
        URI uri = URI.create(baseUrl + path);
        String authHeader = "Bearer " + apiKey;
        String acceptHeader = "application/vnd.openxmlformats-officedocument.wordprocessingml.document, application/json";

        int maxAttempts = 1 + maxRetries;
        for (int attempt = 0; attempt < maxAttempts; attempt++) {
            HttpRequest request = HttpRequest.newBuilder(uri)
                .timeout(timeout)
                .header("Authorization", authHeader)
                .header("Accept", acceptHeader)
                .header("User-Agent", userAgent)
                .GET()
                .build();

            if (requestObserver != null) {
                requestObserver.accept(new RecordedRequest(
                    "GET",
                    uri.getRawPath(),
                    "",
                    authHeader,
                    acceptHeader,
                    "",
                    userAgent,
                    "",
                    ""
                ));
            }

            HttpResponse<byte[]> response;
            try {
                response = httpClient.send(request, HttpResponse.BodyHandlers.ofByteArray());
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new DosLawException(LawConstants.ERR_INTERNAL_ERROR, "HTTP request interrupted", ex);
            } catch (IOException ex) {
                throw new DosLawException(LawConstants.ERR_INTERNAL_ERROR, "HTTP transport failure: " + ex.getMessage(), ex);
            }

            int status = response.statusCode();
            if ((status == 429 || status == 503) && attempt + 1 < maxAttempts) {
                Duration delay = computeRetryDelay(attempt, parseRetryAfter(response.headers()), retryBaseDelay, retryMaxDelay);
                if (delay != null) {
                    sleepQuietly(delay);
                    continue;
                }
            }

            byte[] rawBytes = response.body();
            if (status >= 200 && status < 300) {
                String reqId = response.headers().firstValue("X-Request-Id").orElse(null);
                if (rawBytes == null || rawBytes.length == 0) {
                    throw new DosLawException(
                        status,
                        LawConstants.ERR_INTERNAL_ERROR,
                        "Unexpected empty 2xx binary response body from " + path,
                        reqId,
                        null
                    );
                }
                String contentType = response.headers()
                    .firstValue("Content-Type")
                    .filter(s -> !s.isBlank())
                    .orElse("application/octet-stream");
                String contentDisposition = response.headers()
                    .firstValue("Content-Disposition")
                    .filter(s -> !s.isBlank())
                    .orElse(null);
                String filename = extractFilenameFromContentDisposition(contentDisposition);
                return new TemplateDocxDownload(rawBytes, contentType, contentDisposition, filename, reqId);
            }

            String rawBody = rawBytes != null ? new String(rawBytes, StandardCharsets.UTF_8) : "";
            throw buildApiException(status, response.headers(), rawBody);
        }

        throw new DosLawException(0, LawConstants.ERR_INTERNAL_ERROR, "Exhausted HTTP attempts", null, null);
    }

    /** 33. {@code GET /hs-codes} — Search Vietnam HS nomenclature codes with default filters. */
    public Map<String, Object> searchHsCodes() {
        return searchHsCodes(Map.of());
    }

    /**
     * 33. {@code GET /hs-codes} — Search Vietnam HS nomenclature codes (2/4/6/8 digits)
     * with MFN and best preferential FTA tariff highlights.
     *
     * @param query optional filter map ({@code q}, {@code chapter}, {@code level}, {@code regime},
     *              {@code as_of}, {@code page}, {@code limit})
     * @return paginated HS code summaries
     */
    public Map<String, Object> searchHsCodes(Map<String, Object> query) {
        Map<String, Object> validated = validateHsCodeSearchParams(query);
        return getObject("/hs-codes", validated);
    }

    /**
     * 34. {@code GET /hs-codes/{code}} — Fetch full nomenclature breadcrumb, child subheadings,
     * and statutory tariff rates for a 2-, 4-, 6-, or 8-digit HS code.
     */
    public Map<String, Object> getHsCodeDetail(String code) {
        return getHsCodeDetail(code, null, null);
    }

    /**
     * 34. {@code GET /hs-codes/{code}} — Fetch full HS code detail with optional {@code regime}
     * and point-in-time {@code as_of} ({@code YYYY-MM-DD}) filters.
     */
    public Map<String, Object> getHsCodeDetail(String code, String regime, String asOf) {
        String normalizedCode = validateHsCode(code);
        Map<String, Object> query = new LinkedHashMap<>();
        if (regime != null && !regime.isBlank()) {
            query.put("regime", validateHsRegime(regime));
        }
        if (asOf != null && !asOf.isBlank()) {
            query.put("as_of", validateIsoDate(asOf.strip(), "as_of"));
        }
        return getObject("/hs-codes/" + encodePathSegment(normalizedCode), query);
    }

    /**
     * 35. {@code POST /hs-codes/calculate} — Deterministic Vietnam import duty, SCT, VAT,
     * and landed cost estimator under MFN or preferential FTA tariff regimes.
     *
     * @param request request payload ({@code hs_code}, {@code cif_value}, optional {@code currency},
     *                {@code exchange_rate_vnd}, {@code regime}, {@code vat_rate_pct}, {@code sct_rate_pct}, {@code as_of})
     * @return deterministic landed cost and tax breakdown
     */
    public Map<String, Object> calculateHsTariff(Map<String, Object> request) {
        Map<String, Object> validated = validateHsTariffCalculateParams(request);
        return postObject("/hs-codes/calculate", validated, true);
    }

    /** 36. {@code GET /procedures} — Search Vietnamese Administrative Procedures (TTHC) with default filters. */
    public Map<String, Object> searchProcedures() {
        return searchProcedures(Map.of());
    }

    /**
     * 36. {@code GET /procedures} — Search Vietnamese Administrative Procedures (TTHC)
     * with optional keyword, level, promulgating agency code, category, full-process, and pagination filters.
     *
     * @param query optional filter map ({@code q}, {@code level}, {@code agency_code}, {@code category},
     *              {@code full_process}, {@code page}, {@code page_size} &lt;= 50)
     * @return paginated Administrative Procedure summaries
     */
    public Map<String, Object> searchProcedures(Map<String, Object> query) {
        Map<String, Object> validated = validateProcedureSearchParams(query);
        return getObject("/procedures", validated);
    }

    /**
     * 37. {@code GET /procedures/{codeOrSlug}} — Fetch full details of a Vietnamese Administrative Procedure (TTHC)
     * including execution steps, dossier components, official form attachments, and live Legal-Basis Drift Alerts.
     *
     * @param codeOrSlug official procedure code (e.g., {@code "1.002044"}) or canonical slug
     * @return full procedure detail object
     */
    public Map<String, Object> getProcedure(String codeOrSlug) {
        return getProcedure(codeOrSlug, null);
    }

    /**
     * 37. {@code GET /procedures/{codeOrSlug}} — Fetch full Administrative Procedure detail with an optional
     * point-in-time {@code as_of_date} ({@code YYYY-MM-DD}) for Legal-Basis Drift Alert evaluation.
     *
     * @param codeOrSlug official procedure code (e.g., {@code "1.002044"}) or canonical slug
     * @param asOfDate optional ISO-8601 date ({@code YYYY-MM-DD})
     * @return full procedure detail object
     */
    public Map<String, Object> getProcedure(String codeOrSlug, String asOfDate) {
        String cleanCode = validateProcedureCodeOrSlug(codeOrSlug);
        Map<String, Object> query = new LinkedHashMap<>();
        if (asOfDate != null && !asOfDate.isBlank()) {
            query.put("as_of_date", validateIsoDate(asOfDate.strip(), "as_of_date"));
        }
        return getObject("/procedures/" + encodePathSegment(cleanCode), query);
    }

    // -------------------------------------------------------------------------
    // HTTP execution & validation helpers (package-private for DosLawMcpClient)
    // -------------------------------------------------------------------------

    private Map<String, Object> getObject(String path, Map<String, Object> query) {
        Object parsed = requestJson("GET", path, query, null, true);
        return requireObjectResponse(parsed, "GET " + path);
    }

    private Map<String, Object> postObject(String path, Map<String, Object> body, boolean retryable) {
        Object parsed = requestJson("POST", path, Map.of(), body, retryable);
        return requireObjectResponse(parsed, "POST " + path);
    }

    private Map<String, Object> deleteObject(String path) {
        Object parsed = requestJson("DELETE", path, Map.of(), null, false);
        return requireObjectResponse(parsed, "DELETE " + path);
    }

    private static Map<String, Object> requireObjectResponse(Object parsed, String route) {
        if (parsed instanceof Map<?, ?>) {
            @SuppressWarnings("unchecked")
            Map<String, Object> map = (Map<String, Object>) parsed;
            return map;
        }
        throw new DosLawException(0, LawConstants.ERR_INTERNAL_ERROR, "Expected JSON object from " + route, null, parsed);
    }

    private Object requestJson(
        String method,
        String path,
        Map<String, Object> query,
        Map<String, Object> body,
        boolean retryable
    ) {
        String queryString = buildQueryString(query);
        URI uri = URI.create(baseUrl + path + (queryString.isEmpty() ? "" : "?" + queryString));
        byte[] bodyBytes = body != null ? Json.stringify(body).getBytes(StandardCharsets.UTF_8) : null;
        String authHeader = "Bearer " + apiKey;

        int maxAttempts = retryable ? (1 + maxRetries) : 1;
        for (int attempt = 0; attempt < maxAttempts; attempt++) {
            HttpRequest.Builder reqBuilder = HttpRequest.newBuilder(uri)
                .timeout(timeout)
                .header("Authorization", authHeader)
                .header("Accept", "application/json")
                .header("User-Agent", userAgent);

            String contentType = "";
            if (bodyBytes != null) {
                contentType = "application/json";
                reqBuilder.header("Content-Type", contentType);
                reqBuilder.method(method, HttpRequest.BodyPublishers.ofByteArray(bodyBytes));
            } else {
                reqBuilder.method(method, HttpRequest.BodyPublishers.noBody());
            }

            if (requestObserver != null) {
                requestObserver.accept(new RecordedRequest(
                    method,
                    uri.getRawPath(),
                    uri.getRawQuery() != null ? uri.getRawQuery() : "",
                    authHeader,
                    "application/json",
                    contentType,
                    userAgent,
                    "",
                    ""
                ));
            }

            HttpResponse<byte[]> response;
            try {
                response = httpClient.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofByteArray());
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new DosLawException(LawConstants.ERR_INTERNAL_ERROR, "HTTP request interrupted", ex);
            } catch (IOException ex) {
                throw new DosLawException(LawConstants.ERR_INTERNAL_ERROR, "HTTP transport failure: " + ex.getMessage(), ex);
            }

            int status = response.statusCode();
            if ((status == 429 || status == 503) && attempt + 1 < maxAttempts) {
                Duration delay = computeRetryDelay(attempt, parseRetryAfter(response.headers()), retryBaseDelay, retryMaxDelay);
                if (delay != null) {
                    sleepQuietly(delay);
                    continue;
                }
            }

            String rawBody = new String(response.body(), StandardCharsets.UTF_8);
            if (status >= 200 && status < 300) {
                if (rawBody.isBlank()) {
                    return Map.of();
                }
                try {
                    return Json.parse(rawBody);
                } catch (IllegalArgumentException ex) {
                    String reqId = response.headers().firstValue("X-Request-Id").orElse(null);
                    throw new DosLawException(status, LawConstants.ERR_INTERNAL_ERROR, "Invalid JSON response: " + ex.getMessage(), reqId, null);
                }
            }

            throw buildApiException(status, response.headers(), rawBody);
        }

        throw new DosLawException(0, LawConstants.ERR_INTERNAL_ERROR, "Exhausted HTTP attempts", null, null);
    }

    static DosLawException buildApiException(int status, HttpHeaders headers, String rawBody) {
        String requestId = headers.firstValue("X-Request-Id").orElse(null);
        String code = defaultErrorCodeForStatus(status);
        String message = "HTTP " + status;
        Object details = null;

        if (rawBody != null && !rawBody.isBlank()) {
            try {
                Object parsed = Json.parse(rawBody);
                if (parsed instanceof Map<?, ?> map) {
                    Object errObj = map.get("error") instanceof Map<?, ?> nested ? nested : map;
                    if (errObj instanceof Map<?, ?> errMap) {
                        String parsedCode = asOptionalString(errMap.get("code"));
                        String parsedMsg = asOptionalString(errMap.get("message"));
                        if (parsedCode != null && !parsedCode.isBlank()) {
                            code = parsedCode;
                        }
                        if (parsedMsg != null && !parsedMsg.isBlank()) {
                            message = parsedMsg;
                        }
                        details = errMap.get("details");
                    }
                }
            } catch (IllegalArgumentException ignored) {
                message = rawBody.length() > 300 ? rawBody.substring(0, 300) : rawBody;
            }
        }
        return new DosLawException(status, code, message, requestId, details);
    }

    private static String defaultErrorCodeForStatus(int status) {
        return switch (status) {
            case 401 -> LawConstants.ERR_UNAUTHORIZED;
            case 403 -> LawConstants.ERR_FORBIDDEN_REVIEWER_ROLE;
            case 404 -> LawConstants.ERR_NOT_FOUND;
            case 429 -> LawConstants.ERR_RATE_LIMITED;
            default -> LawConstants.ERR_INTERNAL_ERROR;
        };
    }

    static String validateApiKey(String apiKey) {
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalArgumentException("A non-empty apiKey (dos_sk_...) is required.");
        }
        return apiKey.trim();
    }

    static String validateEndpointUrl(String rawUrl, String fieldName) {
        String trimmed = rawUrl == null ? "" : rawUrl.trim();
        if (trimmed.isEmpty()) {
            throw new IllegalArgumentException("doslaw: " + fieldName + " must not be empty.");
        }
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
                throw new IllegalArgumentException("doslaw: " + fieldName + " must not contain whitespace.");
            }
        }
        URI parsed;
        try {
            parsed = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("doslaw: invalid " + fieldName + ": '" + trimmed + "'.", ex);
        }
        if (parsed.getRawUserInfo() != null && !parsed.getRawUserInfo().isEmpty()) {
            throw new IllegalArgumentException("doslaw: " + fieldName + " must not include embedded credentials.");
        }
        if (trimmed.indexOf('?') >= 0 || trimmed.indexOf('#') >= 0
            || parsed.getRawQuery() != null || parsed.getRawFragment() != null) {
            throw new IllegalArgumentException("doslaw: " + fieldName + " must not include query parameters or fragments.");
        }
        String host = parsed.getHost();
        if (host == null || host.isEmpty()) {
            throw new IllegalArgumentException("doslaw: " + fieldName + " must include a host.");
        }
        String scheme = parsed.getScheme() == null ? "" : parsed.getScheme().toLowerCase(Locale.ROOT);
        if ("https".equals(scheme)) {
            // always allowed
        } else if ("http".equals(scheme)) {
            if (!isLoopbackHost(host)) {
                throw new IllegalArgumentException(
                    "doslaw: " + fieldName + " must use https:// for non-loopback hosts (got " + host + ")."
                );
            }
        } else {
            throw new IllegalArgumentException(
                "doslaw: " + fieldName + " must use https:// (got scheme '" + parsed.getScheme() + "')."
            );
        }
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed;
    }

    static boolean isLoopbackHost(String host) {
        if (host == null || host.isEmpty()) {
            return false;
        }
        if ("localhost".equalsIgnoreCase(host)) {
            return true;
        }
        String unbracketed = host;
        if (unbracketed.startsWith("[") && unbracketed.endsWith("]")) {
            unbracketed = unbracketed.substring(1, unbracketed.length() - 1);
        }
        if ("127.0.0.1".equals(unbracketed) || "::1".equals(unbracketed)) {
            return true;
        }
        // Only parse numeric IP literals (avoid DNS lookups on arbitrary hostnames)
        if (isIpLiteral(unbracketed)) {
            try {
                return InetAddress.getByName(unbracketed).isLoopbackAddress();
            } catch (IOException ignored) {
                return false;
            }
        }
        return false;
    }

    private static boolean isIpLiteral(String host) {
        boolean hasColon = host.indexOf(':') >= 0;
        if (hasColon) {
            for (int i = 0; i < host.length(); i++) {
                char c = host.charAt(i);
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') || c == ':' || c == '.')) {
                    return false;
                }
            }
            return true;
        }
        for (int i = 0; i < host.length(); i++) {
            char c = host.charAt(i);
            if (!((c >= '0' && c <= '9') || c == '.')) {
                return false;
            }
        }
        return host.indexOf('.') >= 0;
    }

    static void validateTimeoutAndRetry(
        Duration timeout,
        int maxRetries,
        Duration retryBaseDelay,
        Duration retryMaxDelay
    ) {
        if (timeout == null || timeout.isZero() || timeout.isNegative()) {
            throw new IllegalArgumentException("doslaw: timeout must be positive.");
        }
        if (maxRetries < 0 || maxRetries > MAX_ALLOWED_RETRIES) {
            throw new IllegalArgumentException("doslaw: maxRetries must be between 0 and " + MAX_ALLOWED_RETRIES + ".");
        }
        if (retryBaseDelay == null || retryBaseDelay.isNegative()) {
            throw new IllegalArgumentException("doslaw: retryBaseDelay must be non-negative.");
        }
        if (retryMaxDelay == null || retryMaxDelay.isNegative()) {
            throw new IllegalArgumentException("doslaw: retryMaxDelay must be non-negative.");
        }
    }

    /**
     * Strictly rejects any client-supplied {@code tenant_org_id} key anywhere in a payload.
     */
    static void rejectTenantOrgId(Object value) {
        if (value instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() instanceof String key && "tenant_org_id".equals(key)) {
                    throw new IllegalArgumentException(
                        "doslaw: tenant_org_id is strictly server-bound and must not be supplied by clients."
                    );
                }
                rejectTenantOrgId(entry.getValue());
            }
        } else if (value instanceof Iterable<?> iterable) {
            for (Object item : iterable) {
                rejectTenantOrgId(item);
            }
        } else if (value instanceof Object[] array) {
            for (Object item : array) {
                rejectTenantOrgId(item);
            }
        }
    }

    /**
     * Strictly rejects non-HTTPS {@code webhook_url} values (null is permitted for in_app_only).
     */
    static void validateWebhookUrlIfPresent(Object rawWebhookUrl) {
        if (rawWebhookUrl == null) {
            return;
        }
        if (!(rawWebhookUrl instanceof String url)) {
            throw new IllegalArgumentException("doslaw: webhook_url must be an https:// string or null.");
        }
        String trimmed = url.trim();
        if (trimmed.isEmpty()) {
            throw new IllegalArgumentException("doslaw: webhook_url must not be empty (use null for in_app_only).");
        }
        URI parsed;
        try {
            parsed = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("doslaw: invalid webhook_url: " + trimmed, ex);
        }
        if (!"https".equalsIgnoreCase(parsed.getScheme())) {
            throw new IllegalArgumentException(
                "doslaw: webhook_url must strictly use https:// (got '" + parsed.getScheme() + "')."
            );
        }
        if (parsed.getHost() == null || parsed.getHost().isBlank()) {
            throw new IllegalArgumentException("doslaw: webhook_url must include a valid host.");
        }
        if (parsed.getRawUserInfo() != null && !parsed.getRawUserInfo().isEmpty()) {
            throw new IllegalArgumentException("doslaw: webhook_url must not include embedded credentials.");
        }
    }

    static void validateJurisdictionFilter(String scope, String province) {
        String cleanScope = scope != null && !scope.isBlank() ? scope.trim() : null;
        String cleanProvince = province != null && !province.isBlank() ? province.trim() : null;
        if (cleanScope != null && !LawConstants.JURISDICTION_SCOPE_SET.contains(cleanScope)) {
            throw new IllegalArgumentException(
                "doslaw: invalid jurisdiction scope '" + cleanScope + "' (must be central, provincial, or all)."
            );
        }
        if ("central".equals(cleanScope) && cleanProvince != null) {
            throw new IllegalArgumentException(
                "doslaw: province cannot be combined with scope='central'."
            );
        }
    }

    static String validateCaseLawSlug(String slug) {
        if (!CanonicalUri.isValidCaseLawSlug(slug)) {
            throw new IllegalArgumentException(
                "doslaw: invalid Supreme Court precedent slug (must be 1..160 lowercase ASCII kebab-case characters)."
            );
        }
        return slug.strip();
    }

    static Map<String, Object> validateCaseLawSearchParams(Map<String, Object> raw) {
        if (raw == null || raw.isEmpty()) {
            return Map.of();
        }
        rejectTenantOrgId(raw);
        Map<String, Object> out = new LinkedHashMap<>();

        Object rawQ = raw.get("q");
        if (rawQ != null) {
            if (!(rawQ instanceof String qStr)) {
                throw new IllegalArgumentException("doslaw: q must be a string.");
            }
            String cleanQ = qStr.strip();
            if (!cleanQ.isEmpty()) {
                if (cleanQ.length() > 300) {
                    throw new IllegalArgumentException("doslaw: q must be at most 300 characters.");
                }
                out.put("q", cleanQ);
            }
        }

        Object rawDomain = raw.get("domain");
        if (rawDomain != null) {
            if (!(rawDomain instanceof String domainStr)) {
                throw new IllegalArgumentException("doslaw: domain must be a string.");
            }
            String cleanDomain = domainStr.strip();
            if (!cleanDomain.isEmpty()) {
                if (!LawConstants.CASE_LAW_DOMAIN_SET.contains(cleanDomain)) {
                    throw new IllegalArgumentException("doslaw: invalid case-law domain '" + cleanDomain + "'.");
                }
                out.put("domain", cleanDomain);
            }
        }

        Object rawStatus = raw.get("status");
        if (rawStatus != null) {
            if (!(rawStatus instanceof String statusStr)) {
                throw new IllegalArgumentException("doslaw: status must be a string.");
            }
            String cleanStatus = statusStr.strip();
            if (!cleanStatus.isEmpty()) {
                if (!LawConstants.CASE_LAW_STATUS_SET.contains(cleanStatus)) {
                    throw new IllegalArgumentException(
                        "doslaw: invalid case-law status '" + cleanStatus + "' (must be active, superseded, or revoked)."
                    );
                }
                out.put("status", cleanStatus);
            }
        }

        Object rawYear = raw.get("year");
        if (rawYear != null) {
            int year = requireIntInRange(rawYear, "year", 2000, 2100);
            out.put("year", year);
        }

        Object rawDocUri = raw.get("doc_uri");
        if (rawDocUri != null) {
            if (!(rawDocUri instanceof String docUriStr)) {
                throw new IllegalArgumentException("doslaw: doc_uri must be a string.");
            }
            String cleanDocUri = docUriStr.strip();
            if (!cleanDocUri.isEmpty()) {
                if (!CanonicalUri.isValidDocumentUri(cleanDocUri)) {
                    throw new IllegalArgumentException(
                        "doslaw: invalid doc_uri '" + cleanDocUri + "' (must be a canonical Vietnamese legal document URI)."
                    );
                }
                out.put("doc_uri", cleanDocUri);
            }
        }

        Object rawPage = raw.get("page");
        if (rawPage != null) {
            int page = requireIntInRange(rawPage, "page", 1, 200);
            out.put("page", page);
        }

        Object rawLimit = raw.get("limit");
        if (rawLimit != null) {
            int limit = requireIntInRange(rawLimit, "limit", 1, 50);
            out.put("limit", limit);
        }

        return out;
    }

    static String validateTemplateId(String id) {
        if (!CanonicalUri.isValidTemplateId(id)) {
            throw new IllegalArgumentException(
                "doslaw: invalid template id (must be proc:<id>, app:<version_id> [5..200], or curated:<slug> [9..128])."
            );
        }
        return id.strip();
    }

    static String validateCuratedTemplateId(String id) {
        if (!CanonicalUri.isValidCuratedTemplateId(id)) {
            throw new IllegalArgumentException(
                "doslaw: invalid curated template id (must match ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$, length 9..128)."
            );
        }
        return id.strip();
    }

    static String extractFilenameFromContentDisposition(String contentDisposition) {
        if (contentDisposition == null || contentDisposition.isBlank()) {
            return null;
        }
        String[] parts = contentDisposition.split(";");
        for (String rawPart : parts) {
            String part = rawPart.strip();
            if (part.regionMatches(true, 0, "filename*=", 0, "filename*=".length())) {
                String value = stripSurroundingQuotes(part.substring("filename*=".length()).strip());
                int extIdx = value.indexOf("''");
                String encoded = extIdx >= 0 ? value.substring(extIdx + 2) : value;
                try {
                    String decoded = URLDecoder.decode(encoded.replace("+", "%2B"), StandardCharsets.UTF_8).strip();
                    if (!decoded.isEmpty()) {
                        return decoded;
                    }
                } catch (IllegalArgumentException ignored) {
                    // Fall through to filename= if percent-encoding is malformed.
                }
            }
        }
        for (String rawPart : parts) {
            String part = rawPart.strip();
            if (part.regionMatches(true, 0, "filename=", 0, "filename=".length())) {
                String value = stripSurroundingQuotes(part.substring("filename=".length()).strip()).strip();
                if (!value.isEmpty()) {
                    return value;
                }
            }
        }
        return null;
    }

    private static String stripSurroundingQuotes(String value) {
        if (value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
            return value.substring(1, value.length() - 1);
        }
        return value;
    }

    static String validateIsoDate(String value, String field) {
        if (value == null || !value.matches("\\A[0-9]{4}-[0-9]{2}-[0-9]{2}\\z")) {
            throw new IllegalArgumentException("doslaw: " + field + " must be a valid ISO date (YYYY-MM-DD).");
        }
        try {
            LocalDate.parse(value);
        } catch (DateTimeParseException ex) {
            throw new IllegalArgumentException("doslaw: " + field + " must be a valid ISO date (YYYY-MM-DD).", ex);
        }
        return value;
    }

    static Map<String, Object> validateTemplatesSearchParams(Map<String, Object> raw) {
        if (raw == null || raw.isEmpty()) {
            return Map.of();
        }
        rejectTenantOrgId(raw);
        Map<String, Object> out = new LinkedHashMap<>();

        Object rawQ = raw.get("q");
        if (rawQ != null) {
            if (!(rawQ instanceof String qStr)) {
                throw new IllegalArgumentException("doslaw: q must be a string.");
            }
            String cleanQ = qStr.strip();
            if (!cleanQ.isEmpty()) {
                if (cleanQ.length() > 200) {
                    throw new IllegalArgumentException("doslaw: q must be at most 200 characters.");
                }
                out.put("q", cleanQ);
            }
        }

        Object rawDomain = raw.get("domain");
        if (rawDomain != null) {
            if (!(rawDomain instanceof String domainStr)) {
                throw new IllegalArgumentException("doslaw: domain must be a string.");
            }
            String cleanDomain = domainStr.strip();
            if (!cleanDomain.isEmpty()) {
                if (cleanDomain.length() > 160) {
                    throw new IllegalArgumentException("doslaw: domain must be at most 160 characters.");
                }
                out.put("domain", cleanDomain);
            }
        }

        Object rawSourceType = raw.get("source_type");
        if (rawSourceType != null) {
            if (!(rawSourceType instanceof String sourceTypeStr)) {
                throw new IllegalArgumentException("doslaw: source_type must be a string.");
            }
            String cleanSourceType = sourceTypeStr.strip();
            if (!cleanSourceType.isEmpty()) {
                if (!LawConstants.TEMPLATE_SOURCE_FILTER_SET.contains(cleanSourceType)) {
                    throw new IllegalArgumentException(
                        "doslaw: invalid source_type '" + cleanSourceType + "' (must be all, curated_contract, procedure, or appendix)."
                    );
                }
                out.put("source_type", cleanSourceType);
            }
        }

        Object rawStatus = raw.get("status");
        if (rawStatus != null) {
            if (!(rawStatus instanceof String statusStr)) {
                throw new IllegalArgumentException("doslaw: status must be a string.");
            }
            String cleanStatus = statusStr.strip();
            if (!cleanStatus.isEmpty()) {
                if (!LawConstants.TEMPLATE_STATUS_FILTER_SET.contains(cleanStatus)) {
                    throw new IllegalArgumentException(
                        "doslaw: invalid status '" + cleanStatus + "' (must be all, valid, amended, or expired)."
                    );
                }
                out.put("status", cleanStatus);
            }
        }

        Object rawAsOfDate = raw.get("as_of_date");
        if (rawAsOfDate != null) {
            if (!(rawAsOfDate instanceof String dateStr)) {
                throw new IllegalArgumentException("doslaw: as_of_date must be a string.");
            }
            String cleanDate = dateStr.strip();
            if (!cleanDate.isEmpty()) {
                out.put("as_of_date", validateIsoDate(cleanDate, "as_of_date"));
            }
        }

        Object rawPage = raw.get("page");
        if (rawPage != null) {
            int page = requireIntInRange(rawPage, "page", 1, 1000);
            out.put("page", page);
        }

        Object rawLimit = raw.get("limit");
        if (rawLimit != null) {
            int limit = requireIntInRange(rawLimit, "limit", 1, 100);
            out.put("limit", limit);
        }

        return out;
    }

    static Map<String, Object> validateGetTemplateParams(Map<String, Object> raw) {
        Objects.requireNonNull(raw, "arguments must not be null");
        rejectTenantOrgId(raw);
        String cleanId = validateTemplateId(asOptionalString(raw.get("id")));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", cleanId);
        Object rawAsOfDate = raw.get("as_of_date");
        if (rawAsOfDate != null) {
            if (!(rawAsOfDate instanceof String dateStr)) {
                throw new IllegalArgumentException("doslaw: as_of_date must be a string.");
            }
            String cleanDate = dateStr.strip();
            if (!cleanDate.isEmpty()) {
                out.put("as_of_date", validateIsoDate(cleanDate, "as_of_date"));
            }
        }
        return out;
    }

    static String validateHsCode(String raw) {
        String normalized = CanonicalUri.normalizeHsCodeInput(raw);
        if (normalized == null) {
            throw new IllegalArgumentException(
                "doslaw: invalid HS code (must normalize to 2, 4, 6, or 8 ASCII digits; only digits, dots, and ASCII spaces allowed)."
            );
        }
        return normalized;
    }

    static String validateHsChapter(String chapter) {
        if (!CanonicalUri.isValidHsChapter(chapter)) {
            throw new IllegalArgumentException(
                "doslaw: invalid HS chapter (must be exactly 2 ASCII digits matching ^[0-9]{2}$)."
            );
        }
        return chapter.strip();
    }

    static int validateHsLevel(Object raw) {
        int level = requireIntInRange(raw, "level", 2, 8);
        if (!LawConstants.HS_CODE_LEVEL_SET.contains(level)) {
            throw new IllegalArgumentException("doslaw: invalid HS level '" + level + "' (must be 2, 4, 6, or 8).");
        }
        return level;
    }

    static String validateHsRegime(String regime) {
        String clean = regime == null ? "" : regime.strip();
        if (clean.isEmpty() || !LawConstants.HS_TARIFF_REGIME_SET.contains(clean)) {
            throw new IllegalArgumentException("doslaw: invalid HS tariff regime '" + regime + "'.");
        }
        return clean;
    }

    static String validateHsCurrency(String currency) {
        String clean = currency == null ? "" : currency.strip();
        if (clean.isEmpty() || !LawConstants.HS_TARIFF_CURRENCY_SET.contains(clean)) {
            throw new IllegalArgumentException("doslaw: invalid HS tariff currency '" + currency + "' (must be VND or USD).");
        }
        return clean;
    }

    private static double requireFiniteNumber(Object raw, String field, double min, boolean minExclusive, double max) {
        if (!(raw instanceof Number num)) {
            throw new IllegalArgumentException("doslaw: " + field + " must be a finite number.");
        }
        double val = num.doubleValue();
        if (!Double.isFinite(val)) {
            throw new IllegalArgumentException("doslaw: " + field + " must be a finite number.");
        }
        if (minExclusive ? val <= min : val < min) {
            throw new IllegalArgumentException(
                "doslaw: " + field + " must be " + (minExclusive ? "> " : ">= ") + min + " and <= " + max + "."
            );
        }
        if (val > max) {
            throw new IllegalArgumentException(
                "doslaw: " + field + " must be " + (minExclusive ? "> " : ">= ") + min + " and <= " + max + "."
            );
        }
        return val;
    }

    static Map<String, Object> validateHsCodeSearchParams(Map<String, Object> raw) {
        if (raw == null || raw.isEmpty()) {
            return Map.of();
        }
        rejectTenantOrgId(raw);
        Map<String, Object> out = new LinkedHashMap<>();

        Object rawQ = raw.get("q");
        if (rawQ != null) {
            if (!(rawQ instanceof String qStr)) {
                throw new IllegalArgumentException("doslaw: q must be a string.");
            }
            String cleanQ = qStr.strip();
            if (!cleanQ.isEmpty()) {
                if (cleanQ.length() > 200) {
                    throw new IllegalArgumentException("doslaw: q must be at most 200 characters.");
                }
                out.put("q", cleanQ);
            }
        }

        Object rawChapter = raw.get("chapter");
        if (rawChapter != null) {
            if (!(rawChapter instanceof String chapterStr)) {
                throw new IllegalArgumentException("doslaw: chapter must be a string.");
            }
            String cleanChapter = chapterStr.strip();
            if (!cleanChapter.isEmpty()) {
                out.put("chapter", validateHsChapter(chapterStr));
            }
        }

        Object rawLevel = raw.get("level");
        if (rawLevel != null) {
            out.put("level", validateHsLevel(rawLevel));
        }

        Object rawRegime = raw.get("regime");
        if (rawRegime != null) {
            if (!(rawRegime instanceof String regimeStr)) {
                throw new IllegalArgumentException("doslaw: regime must be a string.");
            }
            if (!regimeStr.isBlank()) {
                out.put("regime", validateHsRegime(regimeStr));
            }
        }

        Object rawAsOf = raw.get("as_of");
        if (rawAsOf != null) {
            if (!(rawAsOf instanceof String asOfStr)) {
                throw new IllegalArgumentException("doslaw: as_of must be a string.");
            }
            String cleanAsOf = asOfStr.strip();
            if (!cleanAsOf.isEmpty()) {
                out.put("as_of", validateIsoDate(cleanAsOf, "as_of"));
            }
        }

        Object rawPage = raw.get("page");
        if (rawPage != null) {
            out.put("page", requireIntInRange(rawPage, "page", 1, 200));
        }

        Object rawLimit = raw.get("limit");
        if (rawLimit != null) {
            out.put("limit", requireIntInRange(rawLimit, "limit", 1, 50));
        }

        return out;
    }

    static Map<String, Object> validateHsTariffCalculateParams(Map<String, Object> raw) {
        Objects.requireNonNull(raw, "request must not be null");
        rejectTenantOrgId(raw);
        Map<String, Object> out = new LinkedHashMap<>();

        Object rawCode = raw.get("hs_code");
        if (!(rawCode instanceof String codeStr)) {
            throw new IllegalArgumentException("doslaw: hs_code must be a non-empty string.");
        }
        out.put("hs_code", validateHsCode(codeStr));

        Object rawCif = raw.get("cif_value");
        if (rawCif == null) {
            throw new IllegalArgumentException("doslaw: cif_value is required.");
        }
        out.put("cif_value", requireFiniteNumber(rawCif, "cif_value", 0.0, true, 1e15));

        String currency = "VND";
        Object rawCurrency = raw.get("currency");
        if (rawCurrency != null) {
            if (!(rawCurrency instanceof String currencyStr)) {
                throw new IllegalArgumentException("doslaw: currency must be a string.");
            }
            if (!currencyStr.isBlank()) {
                currency = validateHsCurrency(currencyStr);
            }
        }
        out.put("currency", currency);

        Object rawRate = raw.get("exchange_rate_vnd");
        if (rawRate != null) {
            out.put("exchange_rate_vnd", requireFiniteNumber(rawRate, "exchange_rate_vnd", 0.0, true, 1e9));
        } else if ("USD".equals(currency)) {
            throw new IllegalArgumentException("doslaw: exchange_rate_vnd is required when currency is 'USD'.");
        }

        String regime = "MFN";
        Object rawRegime = raw.get("regime");
        if (rawRegime != null) {
            if (!(rawRegime instanceof String regimeStr)) {
                throw new IllegalArgumentException("doslaw: regime must be a string.");
            }
            if (!regimeStr.isBlank()) {
                regime = validateHsRegime(regimeStr);
            }
        }
        out.put("regime", regime);

        Object rawVat = raw.get("vat_rate_pct");
        if (rawVat != null) {
            out.put("vat_rate_pct", requireFiniteNumber(rawVat, "vat_rate_pct", 0.0, false, 100.0));
        }

        Object rawSct = raw.get("sct_rate_pct");
        if (rawSct != null) {
            out.put("sct_rate_pct", requireFiniteNumber(rawSct, "sct_rate_pct", 0.0, false, 500.0));
        }

        Object rawAsOf = raw.get("as_of");
        if (rawAsOf != null) {
            if (!(rawAsOf instanceof String asOfStr)) {
                throw new IllegalArgumentException("doslaw: as_of must be a string.");
            }
            String cleanAsOf = asOfStr.strip();
            if (!cleanAsOf.isEmpty()) {
                out.put("as_of", validateIsoDate(cleanAsOf, "as_of"));
            }
        }

        return out;
    }

    static Map<String, Object> validateGetHsTariffParams(Map<String, Object> raw) {
        Objects.requireNonNull(raw, "arguments must not be null");
        rejectTenantOrgId(raw);
        Map<String, Object> out = new LinkedHashMap<>();

        Object rawCode = raw.get("hs_code");
        if (!(rawCode instanceof String codeStr)) {
            throw new IllegalArgumentException("doslaw: hs_code must be a non-empty string.");
        }
        out.put("hs_code", validateHsCode(codeStr));

        Object rawRegime = raw.get("regime");
        if (rawRegime != null) {
            if (!(rawRegime instanceof String regimeStr)) {
                throw new IllegalArgumentException("doslaw: regime must be a string.");
            }
            if (!regimeStr.isBlank()) {
                out.put("regime", validateHsRegime(regimeStr));
            }
        }

        Object rawAsOf = raw.get("as_of");
        if (rawAsOf != null) {
            if (!(rawAsOf instanceof String asOfStr)) {
                throw new IllegalArgumentException("doslaw: as_of must be a string.");
            }
            String cleanAsOf = asOfStr.strip();
            if (!cleanAsOf.isEmpty()) {
                out.put("as_of", validateIsoDate(cleanAsOf, "as_of"));
            }
        }

        boolean hasCif = false;
        Object rawCif = raw.get("cif_value");
        if (rawCif != null) {
            out.put("cif_value", requireFiniteNumber(rawCif, "cif_value", 0.0, true, 1e15));
            hasCif = true;
        }

        String currency = null;
        Object rawCurrency = raw.get("currency");
        if (rawCurrency != null) {
            if (!(rawCurrency instanceof String currencyStr)) {
                throw new IllegalArgumentException("doslaw: currency must be a string.");
            }
            if (!currencyStr.isBlank()) {
                currency = validateHsCurrency(currencyStr);
                out.put("currency", currency);
            }
        }

        Object rawRate = raw.get("exchange_rate_vnd");
        if (rawRate != null) {
            out.put("exchange_rate_vnd", requireFiniteNumber(rawRate, "exchange_rate_vnd", 0.0, true, 1e9));
        } else if (hasCif && "USD".equals(currency)) {
            throw new IllegalArgumentException("doslaw: exchange_rate_vnd is required when currency is 'USD'.");
        }

        Object rawVat = raw.get("vat_rate_pct");
        if (rawVat != null) {
            out.put("vat_rate_pct", requireFiniteNumber(rawVat, "vat_rate_pct", 0.0, false, 100.0));
        }

        Object rawSct = raw.get("sct_rate_pct");
        if (rawSct != null) {
            out.put("sct_rate_pct", requireFiniteNumber(rawSct, "sct_rate_pct", 0.0, false, 500.0));
        }

        return out;
    }

    static String validateProcedureCodeOrSlug(String raw) {
        if (!CanonicalUri.isValidProcedureCodeOrSlug(raw)) {
            throw new IllegalArgumentException(
                "doslaw: invalid procedure code or slug (must be 1..200 ASCII matching [A-Za-z0-9][A-Za-z0-9._-]{0,199}, starting with an ASCII letter or digit and with no '..')."
            );
        }
        return raw.strip();
    }

    static Map<String, Object> validateProcedureSearchParams(Map<String, Object> raw) {
        if (raw == null || raw.isEmpty()) {
            return Map.of();
        }
        rejectTenantOrgId(raw);
        Map<String, Object> out = new LinkedHashMap<>();

        Object rawQ = raw.get("q");
        if (rawQ != null) {
            if (!(rawQ instanceof String qStr)) {
                throw new IllegalArgumentException("doslaw: q must be a string.");
            }
            String cleanQ = qStr.strip();
            if (!cleanQ.isEmpty()) {
                if (cleanQ.length() > 200) {
                    throw new IllegalArgumentException("doslaw: q must be at most 200 characters.");
                }
                out.put("q", cleanQ);
            }
        }

        Object rawLevel = raw.get("level");
        if (rawLevel != null) {
            if (!(rawLevel instanceof String levelStr)) {
                throw new IllegalArgumentException("doslaw: level must be a string.");
            }
            String cleanLevel = levelStr.strip().toLowerCase(Locale.ROOT);
            if (!cleanLevel.isEmpty()) {
                if (!LawConstants.PROCEDURE_LEVEL_SET.contains(cleanLevel)) {
                    throw new IllegalArgumentException(
                        "doslaw: invalid procedure level '" + levelStr + "' (must be ministry, province, or ward)."
                    );
                }
                out.put("level", cleanLevel);
            }
        }

        Object rawAgency = raw.get("agency_code");
        if (rawAgency != null) {
            if (!(rawAgency instanceof String agencyStr)) {
                throw new IllegalArgumentException("doslaw: agency_code must be a string.");
            }
            String cleanAgency = agencyStr.strip();
            if (!cleanAgency.isEmpty()) {
                if (cleanAgency.length() > 64) {
                    throw new IllegalArgumentException("doslaw: agency_code must be at most 64 characters.");
                }
                out.put("agency_code", cleanAgency);
            }
        }

        Object rawCategory = raw.get("category");
        if (rawCategory != null) {
            if (!(rawCategory instanceof String catStr)) {
                throw new IllegalArgumentException("doslaw: category must be a string.");
            }
            String cleanCat = catStr.strip();
            if (!cleanCat.isEmpty()) {
                if (cleanCat.length() > 200) {
                    throw new IllegalArgumentException("doslaw: category must be at most 200 characters.");
                }
                out.put("category", cleanCat);
            }
        }

        Object rawFullProcess = raw.get("full_process");
        if (rawFullProcess != null) {
            if (!(rawFullProcess instanceof Boolean fpBool)) {
                throw new IllegalArgumentException("doslaw: full_process must be a boolean.");
            }
            out.put("full_process", fpBool);
        }

        Object rawPage = raw.get("page");
        if (rawPage != null) {
            out.put("page", requireIntInRange(rawPage, "page", 1, 1000));
        }

        Object rawPageSize = raw.get("page_size");
        if (rawPageSize != null) {
            out.put("page_size", requireIntInRange(rawPageSize, "page_size", 1, 50));
        }

        return out;
    }

    static Map<String, Object> validateGetProcedureParams(Map<String, Object> raw) {
        Objects.requireNonNull(raw, "arguments must not be null");
        rejectTenantOrgId(raw);
        String cleanCode = validateProcedureCodeOrSlug(asOptionalString(raw.get("code_or_slug")));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code_or_slug", cleanCode);
        Object rawAsOfDate = raw.get("as_of_date");
        if (rawAsOfDate != null) {
            if (!(rawAsOfDate instanceof String dateStr)) {
                throw new IllegalArgumentException("doslaw: as_of_date must be a string.");
            }
            String cleanDate = dateStr.strip();
            if (!cleanDate.isEmpty()) {
                out.put("as_of_date", validateIsoDate(cleanDate, "as_of_date"));
            }
        }
        return out;
    }

    private static int requireIntInRange(Object raw, String field, int min, int max) {
        long val;
        if (raw instanceof Integer i) {
            val = i;
        } else if (raw instanceof Long l) {
            val = l;
        } else {
            throw new IllegalArgumentException("doslaw: " + field + " must be an integer.");
        }
        if (val < min || val > max) {
            throw new IllegalArgumentException("doslaw: " + field + " must be between " + min + " and " + max + ".");
        }
        return (int) val;
    }

    private static String validatePathSegment(String value, String fieldName) {
        if (value == null || value.isBlank() || !SAFE_PATH_SEGMENT.matcher(value).matches() || value.contains("..")) {
            throw new IllegalArgumentException("doslaw: invalid path segment for " + fieldName + ": " + value);
        }
        return value;
    }

    private static String encodePathSegment(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static String buildQueryString(Map<String, Object> query) {
        if (query == null || query.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, Object> entry : query.entrySet()) {
            Object val = entry.getValue();
            if (val == null) {
                continue;
            }
            if (sb.length() > 0) {
                sb.append('&');
            }
            sb.append(URLEncoder.encode(entry.getKey(), StandardCharsets.UTF_8));
            sb.append('=');
            sb.append(URLEncoder.encode(String.valueOf(val), StandardCharsets.UTF_8));
        }
        return sb.toString();
    }

    static Duration parseRetryAfter(HttpHeaders headers) {
        Optional<String> raw = headers.firstValue("Retry-After");
        if (raw.isPresent()) {
            String trimmed = raw.get().trim();
            try {
                long secs = Long.parseLong(trimmed);
                if (secs >= 0) {
                    return Duration.ofSeconds(secs);
                }
            } catch (NumberFormatException ignored) {
                // ignore HTTP-date format fallback
            }
        }
        return null;
    }

    static Duration computeRetryDelay(int attempt, Duration retryAfter, Duration baseDelay, Duration maxDelay) {
        if (retryAfter != null) {
            return retryAfter.compareTo(maxDelay) > 0 ? null : retryAfter;
        }
        long delayMs = baseDelay.toMillis();
        long maxMs = maxDelay.toMillis();
        for (int i = 0; i < attempt; i++) {
            if (delayMs >= maxMs) {
                return maxDelay;
            }
            delayMs = delayMs > (maxMs / 2) ? maxMs : delayMs * 2;
        }
        return Duration.ofMillis(Math.min(delayMs, maxMs));
    }

    static void sleepQuietly(Duration delay) {
        long ms = delay.toMillis();
        if (ms <= 0) {
            return;
        }
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new DosLawException(LawConstants.ERR_INTERNAL_ERROR, "Retry backoff interrupted", ex);
        }
    }

    static String asOptionalString(Object value) {
        return value instanceof String s ? s : null;
    }

    // -------------------------------------------------------------------------
    // Builder (Java & Kotlin ergonomic)
    // -------------------------------------------------------------------------

    public static final class Builder {
        private final String apiKey;
        private String baseUrl = LawConstants.DEFAULT_BASE_URL;
        private String userAgent = LawConstants.DEFAULT_USER_AGENT;
        private Duration timeout = Duration.ofSeconds(30);
        private int maxRetries = 2;
        private Duration retryBaseDelay = Duration.ofMillis(250);
        private Duration retryMaxDelay = Duration.ofSeconds(10);
        private HttpClient httpClient;
        private Consumer<RecordedRequest> requestObserver;

        private Builder(String apiKey) {
            this.apiKey = apiKey;
        }

        public Builder baseUrl(String baseUrl) {
            this.baseUrl = baseUrl;
            return this;
        }

        public Builder userAgent(String userAgent) {
            this.userAgent = userAgent;
            return this;
        }

        public Builder timeout(Duration timeout) {
            this.timeout = timeout;
            return this;
        }

        public Builder maxRetries(int maxRetries) {
            this.maxRetries = maxRetries;
            return this;
        }

        public Builder retryBaseDelay(Duration retryBaseDelay) {
            this.retryBaseDelay = retryBaseDelay;
            return this;
        }

        public Builder retryMaxDelay(Duration retryMaxDelay) {
            this.retryMaxDelay = retryMaxDelay;
            return this;
        }

        public Builder httpClient(HttpClient httpClient) {
            this.httpClient = httpClient;
            return this;
        }

        public Builder requestObserver(Consumer<RecordedRequest> requestObserver) {
            this.requestObserver = requestObserver;
            return this;
        }

        public DosLawClient build() {
            return new DosLawClient(this);
        }
    }
}
