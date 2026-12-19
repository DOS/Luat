package ai.dos.law.examples.springboot;

import ai.dos.law.DosLawClient;
import ai.dos.law.Json;
import ai.dos.law.LawConstants;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Runnable zero-dependency JDK 17+ HTTP server exposing the DOS Legal Core enterprise starter
 * routes using {@link com.sun.net.httpserver.HttpServer}:
 * <ul>
 *   <li>{@code GET  /healthz} — liveness probe</li>
 *   <li>{@code POST /webhooks/dos-law} — constant-time HMAC-SHA256 Legal Watch webhook receiver</li>
 *   <li>{@code POST /guard/invoice-risk} — fail-closed e-invoice vendor risk payment gate</li>
 *   <li>{@code POST /guard/citation-audit} — fail-closed legal citation &amp; VBHN audit gate</li>
 *   <li>{@code POST /guard/regulatory-impact} — fail-closed regulatory impact basis check</li>
 * </ul>
 */
public final class DemoHttpServer implements AutoCloseable {

    private final HttpServer server;
    private final ExecutorService executor;
    private final DosLawWebhookVerifier webhookVerifier;
    private final LegalComplianceGuard complianceGuard;
    private final DosLawWebhookVerifier.EventHandler eventHandler;
    private final int maxBodyBytes;

    public DemoHttpServer(
        String host,
        int port,
        DosLawWebhookVerifier webhookVerifier,
        LegalComplianceGuard complianceGuard,
        DosLawWebhookVerifier.EventHandler eventHandler
    ) throws IOException {
        this.webhookVerifier = Objects.requireNonNull(webhookVerifier, "webhookVerifier must not be null");
        this.complianceGuard = Objects.requireNonNull(complianceGuard, "complianceGuard must not be null");
        this.eventHandler = eventHandler != null ? eventHandler : event -> {
            // Default no-op handler; Spring Boot / Kotlin applications inject their own event bus.
        };
        this.maxBodyBytes = webhookVerifier.getMaxBodyBytes();

        String bindHost = (host == null || host.isBlank()) ? "127.0.0.1" : host.trim();
        this.server = HttpServer.create(new InetSocketAddress(bindHost, port), 0);
        this.executor = Executors.newFixedThreadPool(4, runnable -> {
            Thread t = new Thread(runnable, "dos-law-demo-http");
            t.setDaemon(true);
            return t;
        });
        this.server.setExecutor(this.executor);

        this.server.createContext("/healthz", this::handleHealth);
        this.server.createContext("/webhooks/dos-law", this::handleWebhook);
        this.server.createContext("/guard/invoice-risk", this::handleInvoiceRisk);
        this.server.createContext("/guard/citation-audit", this::handleCitationAudit);
        this.server.createContext("/guard/regulatory-impact", this::handleRegulatoryImpact);
    }

    /** Starts listening for HTTP requests. */
    public void start() {
        server.start();
    }

    /** Returns the bound TCP port (useful when initialized with port {@code 0}). */
    public int getPort() {
        return server.getAddress().getPort();
    }

    /** Stops the server cleanly and releases worker threads. */
    public void stop() {
        server.stop(0);
        executor.shutdownNow();
    }

    @Override
    public void close() {
        stop();
    }

    /**
     * Standalone entrypoint configured via environment variables:
     * {@code DOS_API_KEY}, {@code DOS_LAW_BASE_URL}, {@code DOS_LEGAL_WEBHOOK_SECRET},
     * {@code HOST} (default {@code 127.0.0.1}), and {@code PORT} (default {@code 8080}).
     */
    public static void main(String[] args) throws IOException {
        String apiKey = System.getenv("DOS_API_KEY");
        String baseUrl = System.getenv("DOS_LAW_BASE_URL");
        String webhookSecret = System.getenv("DOS_LEGAL_WEBHOOK_SECRET");
        String host = System.getenv("HOST");
        String portEnv = System.getenv("PORT");

        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalStateException("Missing required environment variable: DOS_API_KEY");
        }
        if (webhookSecret == null || webhookSecret.length() < LawConstants.MIN_WEBHOOK_SECRET_LENGTH) {
            throw new IllegalStateException(
                "Missing or short environment variable: DOS_LEGAL_WEBHOOK_SECRET (minimum "
                    + LawConstants.MIN_WEBHOOK_SECRET_LENGTH + " chars)"
            );
        }

        int port = (portEnv != null && !portEnv.isBlank()) ? Integer.parseInt(portEnv.trim()) : 8080;
        DosLawClient.Builder clientBuilder = DosLawClient.builder(apiKey);
        if (baseUrl != null && !baseUrl.isBlank()) {
            clientBuilder.baseUrl(baseUrl);
        }
        DosLawClient client = clientBuilder.build();
        DosLawWebhookVerifier verifier = new DosLawWebhookVerifier(webhookSecret);
        LegalComplianceGuard guard = new LegalComplianceGuard(client);

        DemoHttpServer app = new DemoHttpServer(host, port, verifier, guard, event ->
            System.out.println(
                "[dos-law-webhook] verified event_type=" + event.eventType()
                    + " kind=" + event.kind()
                    + " delivery_id=" + event.deliveryId()
            )
        );
        app.start();
        System.out.println(
            "DOS Legal Core Java starter listening on http://"
                + (host == null || host.isBlank() ? "127.0.0.1" : host)
                + ":" + app.getPort()
        );
    }

    // -------------------------------------------------------------------------
    // Route Handlers
    // -------------------------------------------------------------------------

    private void handleHealth(HttpExchange exchange) throws IOException {
        try {
            if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
                writeJson(exchange, 405, Map.of("ok", false, "code", "METHOD_NOT_ALLOWED"));
                return;
            }
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("ok", true);
            resp.put("service", "dos-law-spring-boot-starter");
            resp.put("sdk_version", LawConstants.SDK_VERSION);
            writeJson(exchange, 200, resp);
        } finally {
            exchange.close();
        }
    }

    private void handleWebhook(HttpExchange exchange) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
                writeJson(exchange, 405, Map.of("ok", false, "code", "METHOD_NOT_ALLOWED"));
                return;
            }
            byte[] rawBody = readBoundedBody(exchange.getRequestBody(), maxBodyBytes);
            if (rawBody == null) {
                writeJson(exchange, 413, Map.of(
                    "ok", false,
                    "status", 413,
                    "code", "PAYLOAD_TOO_LARGE",
                    "reason", "Webhook body exceeds maxBodyBytes (" + maxBodyBytes + ")"
                ));
                return;
            }

            try {
                DosLawWebhookVerifier.VerificationDecision decision =
                    webhookVerifier.verifyAndDispatch(rawBody, exchange.getRequestHeaders(), eventHandler);
                writeJson(exchange, decision.httpStatus(), decision.toResponseMap());
            } catch (RuntimeException ex) {
                writeJson(exchange, 500, Map.of(
                    "ok", false,
                    "status", 500,
                    "code", LawConstants.ERR_INTERNAL_ERROR,
                    "reason", "Webhook handler failed; delivery_id released for retry"
                ));
            }
        } finally {
            exchange.close();
        }
    }

    private void handleInvoiceRisk(HttpExchange exchange) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
                writeJson(exchange, 405, Map.of("ok", false, "code", "METHOD_NOT_ALLOWED"));
                return;
            }
            Map<String, Object> body = readJsonObjectBody(exchange);
            if (body == null) {
                return;
            }

            String taxCode = body.get("tax_code") instanceof String s ? s : null;
            String invoiceDate = body.get("invoice_date") instanceof String s ? s : null;
            Map<String, Object> extras = new LinkedHashMap<>(body);
            extras.remove("tax_code");
            extras.remove("invoice_date");

            LegalComplianceGuard.InvoiceRiskDecision decision =
                complianceGuard.evaluateInvoiceVendorRisk(taxCode, invoiceDate, extras);
            int status = decision.allowed() ? 200 : 422;
            writeJson(exchange, status, decision.toResponseMap());
        } finally {
            exchange.close();
        }
    }

    private void handleCitationAudit(HttpExchange exchange) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
                writeJson(exchange, 405, Map.of("ok", false, "code", "METHOD_NOT_ALLOWED"));
                return;
            }
            Map<String, Object> body = readJsonObjectBody(exchange);
            if (body == null) {
                return;
            }

            LegalComplianceGuard.CitationAuditResult result = complianceGuard.auditCitation(body);
            int status = result.allowed() ? 200 : 422;
            writeJson(exchange, status, result.toResponseMap());
        } finally {
            exchange.close();
        }
    }

    private void handleRegulatoryImpact(HttpExchange exchange) throws IOException {
        try {
            if (!"POST".equalsIgnoreCase(exchange.getRequestMethod())) {
                writeJson(exchange, 405, Map.of("ok", false, "code", "METHOD_NOT_ALLOWED"));
                return;
            }
            Map<String, Object> body = readJsonObjectBody(exchange);
            if (body == null) {
                return;
            }

            LegalComplianceGuard.RegulatoryImpactResult result = complianceGuard.evaluateRegulatoryImpact(body);
            int status = result.requiresManualLegalReview() ? 422 : 200;
            writeJson(exchange, status, result.toResponseMap());
        } finally {
            exchange.close();
        }
    }

    // -------------------------------------------------------------------------
    // HTTP / I/O Helpers
    // -------------------------------------------------------------------------

    private Map<String, Object> readJsonObjectBody(HttpExchange exchange) throws IOException {
        byte[] rawBody = readBoundedBody(exchange.getRequestBody(), maxBodyBytes);
        if (rawBody == null) {
            writeJson(exchange, 413, Map.of(
                "ok", false,
                "code", "PAYLOAD_TOO_LARGE",
                "reason", "Request body exceeds maxBodyBytes (" + maxBodyBytes + ")"
            ));
            return null;
        }
        try {
            return Json.parseObject(new String(rawBody, StandardCharsets.UTF_8));
        } catch (IllegalArgumentException ex) {
            writeJson(exchange, 400, Map.of(
                "ok", false,
                "code", "INVALID_JSON",
                "reason", ex.getMessage()
            ));
            return null;
        }
    }

    /**
     * Reads at most {@code limit} bytes from {@code in}; returns {@code null} if the stream exceeds
     * {@code limit} bytes so oversized payloads cannot exhaust heap memory.
     */
    static byte[] readBoundedBody(InputStream in, int limit) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0;
        int read;
        while ((read = in.read(buf)) != -1) {
            total += read;
            if (total > limit) {
                return null;
            }
            out.write(buf, 0, read);
        }
        return out.toByteArray();
    }

    private static void writeJson(HttpExchange exchange, int status, Map<String, Object> payload) throws IOException {
        byte[] bytes = Json.stringify(payload).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }
}
