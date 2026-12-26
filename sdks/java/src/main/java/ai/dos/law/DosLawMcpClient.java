package ai.dos.law;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

/**
 * Zero-dependency Streamable HTTP MCP {@code 2025-03-26} JSON-RPC 2.0 client targeting
 * {@code https://api.dos.ai/mcp/law}, with convenience wrappers for all 16 canonical MCP tools.
 */
public final class DosLawMcpClient {

    /**
     * Structured result returned by {@link #callTool(String, Map)}.
     */
    public record ToolCallResult(
        List<Map<String, Object>> content,
        Map<String, Object> structuredContent,
        boolean isError,
        Map<String, Object> rawResult
    ) {
    }

    private final String apiKey;
    private final String endpoint;
    private final String protocolVersion;
    private final String clientName;
    private final String clientVersion;
    private final String userAgent;
    private final Duration timeout;
    private final int maxRetries;
    private final Duration retryBaseDelay;
    private final Duration retryMaxDelay;
    private final HttpClient httpClient;
    private final Consumer<DosLawClient.RecordedRequest> requestObserver;

    private final AtomicLong nextId = new AtomicLong(0);
    private volatile String sessionId;

    private DosLawMcpClient(Builder builder) {
        this.apiKey = DosLawClient.validateApiKey(builder.apiKey);
        this.endpoint = DosLawClient.validateEndpointUrl(builder.endpoint, "endpoint");
        DosLawClient.validateTimeoutAndRetry(
            builder.timeout,
            builder.maxRetries,
            builder.retryBaseDelay,
            builder.retryMaxDelay
        );
        this.protocolVersion = (builder.protocolVersion != null && !builder.protocolVersion.isBlank())
            ? builder.protocolVersion.trim()
            : LawConstants.MCP_PROTOCOL_VERSION;
        this.clientName = (builder.clientName != null && !builder.clientName.isBlank())
            ? builder.clientName.trim()
            : "dos-law-java";
        this.clientVersion = (builder.clientVersion != null && !builder.clientVersion.isBlank())
            ? builder.clientVersion.trim()
            : LawConstants.SDK_VERSION;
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

    /** Static factory for concise Java and Kotlin instantiation. */
    public static DosLawMcpClient create(String apiKey) {
        return builder(apiKey).build();
    }

    /** Creates a new {@link Builder} initialized with the required API key. */
    public static Builder builder(String apiKey) {
        return new Builder(apiKey);
    }

    /** Current {@code Mcp-Session-Id} negotiated with the MCP server, or {@code null}. */
    public String getSessionId() {
        return sessionId;
    }

    /** Configured Streamable HTTP MCP endpoint URL. */
    public String getEndpoint() {
        return endpoint;
    }

    // -------------------------------------------------------------------------
    // Core MCP 2025-03-26 JSON-RPC 2.0 Lifecycle Methods
    // -------------------------------------------------------------------------

    /**
     * Performs the MCP {@code 2025-03-26} initialization handshake: sends {@code initialize}
     * followed by the {@code notifications/initialized} notification.
     */
    public Map<String, Object> initialize() {
        Map<String, Object> clientInfo = new LinkedHashMap<>();
        clientInfo.put("name", clientName);
        clientInfo.put("version", clientVersion);

        Map<String, Object> params = new LinkedHashMap<>();
        params.put("protocolVersion", protocolVersion);
        params.put("capabilities", Map.of());
        params.put("clientInfo", clientInfo);

        Map<String, Object> result = rpc("initialize", params, true);
        notify("notifications/initialized", null);
        return result;
    }

    /** Sends an MCP JSON-RPC {@code ping} health check. */
    public void ping() {
        rpc("ping", null, true);
    }

    /** Calls {@code tools/list} and returns the raw MCP result object containing {@code tools}. */
    public Map<String, Object> listTools() {
        return rpc("tools/list", null, true);
    }

    /**
     * Invokes a named MCP tool via {@code tools/call}.
     * Mutating {@code subscribe_changes} calls are never automatically retried.
     */
    public ToolCallResult callTool(String name, Map<String, Object> arguments) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("doslaw: callTool requires a non-empty tool name.");
        }
        Map<String, Object> args = arguments != null ? arguments : Map.of();
        DosLawClient.rejectTenantOrgId(args);
        if ("subscribe_changes".equals(name)) {
            DosLawClient.validateWebhookUrlIfPresent(args.get("webhook_url"));
        }
        if ("check_business_risk".equals(name) || "check_invoice_vendor_risk".equals(name)) {
            TaxCode.validate(DosLawClient.asOptionalString(args.get("tax_code")));
        }
        if ("search_precedents".equals(name)) {
            args = DosLawClient.validateCaseLawSearchParams(args);
        }
        if ("get_precedent".equals(name)) {
            String cleanSlug = DosLawClient.validateCaseLawSlug(DosLawClient.asOptionalString(args.get("slug")));
            args = Map.of("slug", cleanSlug);
        }
        if ("search_templates".equals(name)) {
            args = DosLawClient.validateTemplatesSearchParams(args);
        }
        if ("get_template".equals(name)) {
            args = DosLawClient.validateGetTemplateParams(args);
        }
        if ("search_hs_codes".equals(name)) {
            args = DosLawClient.validateHsCodeSearchParams(args);
        }
        if ("get_hs_tariff".equals(name)) {
            args = DosLawClient.validateGetHsTariffParams(args);
        }
        if ("search_procedures".equals(name)) {
            args = DosLawClient.validateProcedureSearchParams(args);
        }
        if ("get_procedure".equals(name)) {
            args = DosLawClient.validateGetProcedureParams(args);
        }

        Map<String, Object> params = new LinkedHashMap<>();
        params.put("name", name);
        params.put("arguments", args);

        boolean retryable = !"subscribe_changes".equals(name);
        Map<String, Object> rawResult = rpc("tools/call", params, retryable);

        List<Map<String, Object>> content = new ArrayList<>();
        Object rawContent = rawResult.get("content");
        if (rawContent instanceof List<?> list) {
            for (Object item : list) {
                if (item instanceof Map<?, ?> m) {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> typed = (Map<String, Object>) m;
                    content.add(typed);
                }
            }
        }

        Map<String, Object> structured = null;
        if (rawResult.get("structuredContent") instanceof Map<?, ?> m) {
            @SuppressWarnings("unchecked")
            Map<String, Object> typed = (Map<String, Object>) m;
            structured = typed;
        }
        boolean isError = Boolean.TRUE.equals(rawResult.get("isError"));
        return new ToolCallResult(List.copyOf(content), structured, isError, rawResult);
    }

    // -------------------------------------------------------------------------
    // Convenience Wrappers for All 16 Canonical MCP Tools (mcp/tools.json order)
    // -------------------------------------------------------------------------

    /** 1. {@code search_laws} */
    public ToolCallResult searchLaws(Map<String, Object> arguments) {
        return callTool("search_laws", arguments);
    }

    /** 2. {@code get_article} */
    public ToolCallResult getArticle(Map<String, Object> arguments) {
        return callTool("get_article", arguments);
    }

    /** 3. {@code get_law_as_of} */
    public ToolCallResult getLawAsOf(Map<String, Object> arguments) {
        return callTool("get_law_as_of", arguments);
    }

    /** 4. {@code check_effectiveness} */
    public ToolCallResult checkEffectiveness(Map<String, Object> arguments) {
        return callTool("check_effectiveness", arguments);
    }

    /** 5. {@code compare_versions} */
    public ToolCallResult compareVersions(Map<String, Object> arguments) {
        return callTool("compare_versions", arguments);
    }

    /** 6. {@code get_related_laws} */
    public ToolCallResult getRelatedLaws(Map<String, Object> arguments) {
        return callTool("get_related_laws", arguments);
    }

    /** 7. {@code get_recent_changes} */
    public ToolCallResult getRecentChanges(Map<String, Object> arguments) {
        return callTool("get_recent_changes", arguments);
    }

    /** 8. {@code get_wiki_topic} */
    public ToolCallResult getWikiTopic(Map<String, Object> arguments) {
        return callTool("get_wiki_topic", arguments);
    }

    /** 9. {@code verify_citation} */
    public ToolCallResult verifyCitation(Map<String, Object> arguments) {
        return callTool("verify_citation", arguments);
    }

    /** 10. {@code check_obligations} */
    public ToolCallResult checkObligations(Map<String, Object> arguments) {
        return callTool("check_obligations", arguments);
    }

    /** 11. {@code subscribe_changes} */
    public ToolCallResult subscribeChanges(Map<String, Object> arguments) {
        return callTool("subscribe_changes", arguments);
    }

    /** 12. {@code assess_regulatory_impact} */
    public ToolCallResult assessRegulatoryImpact(Map<String, Object> arguments) {
        return callTool("assess_regulatory_impact", arguments);
    }

    /** 13. {@code search_precedents} (default filters). */
    public ToolCallResult searchPrecedents() {
        return searchPrecedents(Map.of());
    }

    /** 13. {@code search_precedents} */
    public ToolCallResult searchPrecedents(Map<String, Object> arguments) {
        return callTool("search_precedents", arguments);
    }

    /** 14. {@code get_precedent} */
    public ToolCallResult getPrecedent(Map<String, Object> arguments) {
        return callTool("get_precedent", arguments);
    }

    /** 14. {@code get_precedent} by canonical precedent slug. */
    public ToolCallResult getPrecedent(String slug) {
        return callTool("get_precedent", Map.of("slug", DosLawClient.validateCaseLawSlug(slug)));
    }

    /** 15. {@code check_business_risk} */
    public ToolCallResult checkBusinessRisk(Map<String, Object> arguments) {
        return callTool("check_business_risk", arguments);
    }

    /** 16. {@code check_invoice_vendor_risk} */
    public ToolCallResult checkInvoiceVendorRisk(Map<String, Object> arguments) {
        return callTool("check_invoice_vendor_risk", arguments);
    }

    /** {@code search_templates} (default filters). */
    public ToolCallResult searchTemplates() {
        return searchTemplates(Map.of());
    }

    /** {@code search_templates} */
    public ToolCallResult searchTemplates(Map<String, Object> arguments) {
        return callTool("search_templates", arguments);
    }

    /** {@code get_template} */
    public ToolCallResult getTemplate(Map<String, Object> arguments) {
        return callTool("get_template", arguments);
    }

    /** {@code get_template} by canonical template ID. */
    public ToolCallResult getTemplate(String id) {
        return getTemplate(id, null);
    }

    /** {@code get_template} by canonical template ID and optional {@code as_of_date} ({@code YYYY-MM-DD}). */
    public ToolCallResult getTemplate(String id, String asOfDate) {
        Map<String, Object> args = new LinkedHashMap<>();
        args.put("id", id);
        if (asOfDate != null && !asOfDate.isBlank()) {
            args.put("as_of_date", asOfDate);
        }
        return callTool("get_template", args);
    }

    /** {@code search_hs_codes} (default filters). */
    public ToolCallResult searchHsCodes() {
        return searchHsCodes(Map.of());
    }

    /** {@code search_hs_codes} */
    public ToolCallResult searchHsCodes(Map<String, Object> arguments) {
        return callTool("search_hs_codes", arguments);
    }

    /** {@code get_hs_tariff} */
    public ToolCallResult getHsTariff(Map<String, Object> arguments) {
        return callTool("get_hs_tariff", arguments);
    }

    /** {@code get_hs_tariff} by HS code. */
    public ToolCallResult getHsTariff(String hsCode) {
        return getHsTariff(hsCode, null, null);
    }

    /** {@code get_hs_tariff} by HS code with optional {@code regime} and {@code as_of} ({@code YYYY-MM-DD}). */
    public ToolCallResult getHsTariff(String hsCode, String regime, String asOf) {
        Map<String, Object> args = new LinkedHashMap<>();
        args.put("hs_code", hsCode);
        if (regime != null && !regime.isBlank()) {
            args.put("regime", regime);
        }
        if (asOf != null && !asOf.isBlank()) {
            args.put("as_of", asOf);
        }
        return callTool("get_hs_tariff", args);
    }

    /** {@code search_procedures} (default filters). */
    public ToolCallResult searchProcedures() {
        return searchProcedures(Map.of());
    }

    /** {@code search_procedures} */
    public ToolCallResult searchProcedures(Map<String, Object> arguments) {
        return callTool("search_procedures", arguments);
    }

    /** {@code get_procedure} */
    public ToolCallResult getProcedure(Map<String, Object> arguments) {
        return callTool("get_procedure", arguments);
    }

    /** {@code get_procedure} by official procedure code or canonical slug. */
    public ToolCallResult getProcedure(String codeOrSlug) {
        return getProcedure(codeOrSlug, null);
    }

    /** {@code get_procedure} by official procedure code or slug with optional {@code as_of_date} ({@code YYYY-MM-DD}). */
    public ToolCallResult getProcedure(String codeOrSlug, String asOfDate) {
        Map<String, Object> args = new LinkedHashMap<>();
        args.put("code_or_slug", codeOrSlug);
        if (asOfDate != null && !asOfDate.isBlank()) {
            args.put("as_of_date", asOfDate);
        }
        return callTool("get_procedure", args);
    }

    /** {@code screen_decree_141} */
    public ToolCallResult screenDecree141(Map<String, Object> arguments) {
        return callTool("screen_decree_141", arguments);
    }

    /** {@code screen_decree_441} */
    public ToolCallResult screenDecree441(Map<String, Object> arguments) {
        return callTool("screen_decree_441", arguments);
    }

    /** {@code check_vat_2027} */
    public ToolCallResult checkVat2027(Map<String, Object> arguments) {
        return callTool("check_vat_2027", arguments);
    }

    /** {@code check_pit_bhxh_2026} */
    public ToolCallResult checkPitBhxh2026(Map<String, Object> arguments) {
        return callTool("check_pit_bhxh_2026", arguments);
    }

    // -------------------------------------------------------------------------
    // JSON-RPC 2.0 & Streamable HTTP / SSE Transport
    // -------------------------------------------------------------------------

    private Map<String, Object> rpc(String method, Map<String, Object> params, boolean retryable) {
        long id = nextId.incrementAndGet();
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("jsonrpc", "2.0");
        envelope.put("id", id);
        envelope.put("method", method);
        if (params != null) {
            envelope.put("params", params);
        }

        HttpResponse<byte[]> response = sendJsonRpc(envelope, retryable);
        String rawBody = new String(response.body(), StandardCharsets.UTF_8);
        String contentType = response.headers().firstValue("Content-Type").orElse("").toLowerCase(Locale.ROOT);

        Map<String, Object> rpcResp;
        try {
            if (contentType.contains("text/event-stream")) {
                rpcResp = parseSseJsonRpcResponse(rawBody, id);
            } else {
                rpcResp = Json.parseObject(rawBody);
            }
        } catch (IllegalArgumentException ex) {
            String reqId = response.headers().firstValue("X-Request-Id").orElse(null);
            throw new DosLawException(response.statusCode(), LawConstants.ERR_INTERNAL_ERROR, "Invalid MCP JSON response: " + ex.getMessage(), reqId, null);
        }

        if (rpcResp.get("error") instanceof Map<?, ?> errMap) {
            int code = errMap.get("code") instanceof Number n ? n.intValue() : -32603;
            String message = errMap.get("message") instanceof String s ? s : "MCP JSON-RPC error";
            throw DosLawException.mcpRpcError(code, message, errMap.get("data"));
        }

        Object resultObj = rpcResp.get("result");
        if (resultObj == null) {
            return Map.of();
        }
        if (resultObj instanceof Map<?, ?> m) {
            @SuppressWarnings("unchecked")
            Map<String, Object> typed = (Map<String, Object>) m;
            return typed;
        }
        return Map.of("value", resultObj);
    }

    private void notify(String method, Map<String, Object> params) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("jsonrpc", "2.0");
        envelope.put("method", method);
        if (params != null) {
            envelope.put("params", params);
        }
        sendJsonRpc(envelope, false);
    }

    private HttpResponse<byte[]> sendJsonRpc(Map<String, Object> envelope, boolean retryable) {
        URI uri = URI.create(endpoint);
        byte[] bodyBytes = Json.stringify(envelope).getBytes(StandardCharsets.UTF_8);
        String authHeader = "Bearer " + apiKey;
        String acceptHeader = "application/json, text/event-stream";

        int maxAttempts = retryable ? (1 + maxRetries) : 1;
        for (int attempt = 0; attempt < maxAttempts; attempt++) {
            String currentSession = this.sessionId;
            HttpRequest.Builder reqBuilder = HttpRequest.newBuilder(uri)
                .timeout(timeout)
                .header("Authorization", authHeader)
                .header("Accept", acceptHeader)
                .header("Content-Type", "application/json")
                .header("User-Agent", userAgent)
                .header("MCP-Protocol-Version", protocolVersion)
                .POST(HttpRequest.BodyPublishers.ofByteArray(bodyBytes));

            if (currentSession != null && !currentSession.isEmpty()) {
                reqBuilder.header("Mcp-Session-Id", currentSession);
            }

            if (requestObserver != null) {
                requestObserver.accept(new DosLawClient.RecordedRequest(
                    "POST",
                    uri.getRawPath(),
                    uri.getRawQuery() != null ? uri.getRawQuery() : "",
                    authHeader,
                    acceptHeader,
                    "application/json",
                    userAgent,
                    currentSession != null ? currentSession : "",
                    protocolVersion
                ));
            }

            HttpResponse<byte[]> response;
            try {
                response = httpClient.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofByteArray());
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new DosLawException(LawConstants.ERR_INTERNAL_ERROR, "MCP HTTP request interrupted", ex);
            } catch (IOException ex) {
                throw new DosLawException(LawConstants.ERR_INTERNAL_ERROR, "MCP HTTP transport failure: " + ex.getMessage(), ex);
            }

            response.headers().firstValue("Mcp-Session-Id").ifPresent(s -> {
                String trimmed = s.trim();
                if (!trimmed.isEmpty()) {
                    this.sessionId = trimmed;
                }
            });

            int status = response.statusCode();
            if ((status == 429 || status == 503) && attempt + 1 < maxAttempts) {
                Duration delay = DosLawClient.computeRetryDelay(
                    attempt,
                    DosLawClient.parseRetryAfter(response.headers()),
                    retryBaseDelay,
                    retryMaxDelay
                );
                if (delay != null) {
                    DosLawClient.sleepQuietly(delay);
                    continue;
                }
            }

            if (status >= 200 && status < 300) {
                return response;
            }

            String rawBody = new String(response.body(), StandardCharsets.UTF_8);
            throw DosLawClient.buildApiException(status, response.headers(), rawBody);
        }

        throw new DosLawException(0, LawConstants.ERR_INTERNAL_ERROR, "Exhausted MCP HTTP attempts", null, null);
    }

    /**
     * Parses a Streamable HTTP SSE ({@code text/event-stream}) body and extracts the JSON-RPC
     * response matching {@code expectedId} (or the last JSON-RPC response event).
     */
    static Map<String, Object> parseSseJsonRpcResponse(String sseBody, long expectedId) {
        Objects.requireNonNull(sseBody, "sseBody must not be null");
        String[] lines = sseBody.split("\\r?\\n", -1);
        StringBuilder dataBuf = new StringBuilder();
        Map<String, Object> lastCandidate = null;

        for (String line : lines) {
            if (line.isEmpty()) {
                Map<String, Object> candidate = flushSseEvent(dataBuf);
                if (candidate != null) {
                    if (matchesRpcId(candidate, expectedId)) {
                        return candidate;
                    }
                    lastCandidate = candidate;
                }
            } else if (line.startsWith("data:")) {
                String payload = line.substring(5);
                if (payload.startsWith(" ")) {
                    payload = payload.substring(1);
                }
                if (dataBuf.length() > 0) {
                    dataBuf.append('\n');
                }
                dataBuf.append(payload);
            }
        }
        Map<String, Object> tail = flushSseEvent(dataBuf);
        if (tail != null) {
            if (matchesRpcId(tail, expectedId)) {
                return tail;
            }
            lastCandidate = tail;
        }
        if (lastCandidate != null) {
            return lastCandidate;
        }
        throw new DosLawException(0, LawConstants.ERR_INTERNAL_ERROR, "No JSON-RPC payload found in SSE stream", null, null);
    }

    private static Map<String, Object> flushSseEvent(StringBuilder dataBuf) {
        if (dataBuf.length() == 0) {
            return null;
        }
        String payload = dataBuf.toString().trim();
        dataBuf.setLength(0);
        if (payload.isEmpty() || "[DONE]".equals(payload)) {
            return null;
        }
        try {
            return Json.parseObject(payload);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private static boolean matchesRpcId(Map<String, Object> obj, long expectedId) {
        Object idObj = obj.get("id");
        return idObj instanceof Number n && n.longValue() == expectedId;
    }

    // -------------------------------------------------------------------------
    // Builder (Java & Kotlin ergonomic)
    // -------------------------------------------------------------------------

    public static final class Builder {
        private final String apiKey;
        private String endpoint = LawConstants.DEFAULT_MCP_URL;
        private String protocolVersion = LawConstants.MCP_PROTOCOL_VERSION;
        private String clientName = "dos-law-java";
        private String clientVersion = LawConstants.SDK_VERSION;
        private String userAgent = LawConstants.DEFAULT_USER_AGENT;
        private Duration timeout = Duration.ofSeconds(30);
        private int maxRetries = 2;
        private Duration retryBaseDelay = Duration.ofMillis(250);
        private Duration retryMaxDelay = Duration.ofSeconds(10);
        private HttpClient httpClient;
        private Consumer<DosLawClient.RecordedRequest> requestObserver;

        private Builder(String apiKey) {
            this.apiKey = apiKey;
        }

        public Builder endpoint(String endpoint) {
            this.endpoint = endpoint;
            return this;
        }

        public Builder protocolVersion(String protocolVersion) {
            this.protocolVersion = protocolVersion;
            return this;
        }

        public Builder clientName(String clientName) {
            this.clientName = clientName;
            return this;
        }

        public Builder clientVersion(String clientVersion) {
            this.clientVersion = clientVersion;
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

        public Builder requestObserver(Consumer<DosLawClient.RecordedRequest> requestObserver) {
            this.requestObserver = requestObserver;
            return this;
        }

        public DosLawMcpClient build() {
            return new DosLawMcpClient(this);
        }
    }
}
