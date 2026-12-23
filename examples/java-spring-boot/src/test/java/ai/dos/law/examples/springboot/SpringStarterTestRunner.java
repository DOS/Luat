package ai.dos.law.examples.springboot;

import ai.dos.law.DosLawClient;
import ai.dos.law.Json;
import ai.dos.law.LawConstants;
import ai.dos.law.WebhookVerifier;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;

/**
 * 100% offline JDK 17+ loopback test suite for {@code examples/java-spring-boot}.
 *
 * <p>Compiles directly against {@code sdks/java/src/main/java} with zero external dependencies
 * and verifies:
 * <ul>
 *   <li>Valid, tampered, stale, future-skewed, duplicate-header, mismatched-delivery-id,
 *       replayed (including UUID case-variant), and oversized (413) webhooks across all 4
 *       enterprise event kinds and canonical {@link LawConstants#WEBHOOK_EVENT_TYPES}.</li>
 *   <li>{@link WebhookReplayCache} bounded eviction, TTL expiration, and concurrent safety.</li>
 *   <li>{@link LegalComplianceGuard} fail-closed e-invoice vendor risk gate (ALLOW, REVIEW,
 *       HIGH/CRITICAL HOLD, {@code EXECUTION_GATE_BLOCKED}, upstream 500, missing risk_level).</li>
 *   <li>{@link LegalComplianceGuard} citation &amp; VBHN consolidated-text separation audit.</li>
 *   <li>{@link LegalComplianceGuard} regulatory impact basis check ({@code mapped_obligations},
 *       {@code no_change}, {@code unmapped_text_change}, missing {@code impact_basis}).</li>
 *   <li>End-to-end loopback {@link DemoHttpServer} HTTP routes.</li>
 * </ul>
 */
public final class SpringStarterTestRunner {

    private static final String TEST_SECRET = "whsec_offline_test_secret_at_least_32_chars";
    private static final String TEST_API_KEY = "dos_sk_test_offline_placeholder_key";

    private static int passed = 0;
    private static int failed = 0;

    public static void main(String[] args) throws Exception {
        System.out.println("=== DOS Legal Core Spring Boot Starter Offline Test Suite ===");

        runTest("WebhookReplayCache: TTL eviction and bounded capacity", SpringStarterTestRunner::testReplayCacheTtlAndCapacity);
        runTest("WebhookReplayCache: thread-safe concurrent deduplication", SpringStarterTestRunner::testReplayCacheConcurrency);
        runTest("Webhooks: valid deliveries for all 4 event kinds & canonical types (200 OK)", SpringStarterTestRunner::testValidWebhooksAllEventTypes);
        runTest("Webhooks: tampered body / invalid HMAC signature (401 Unauthorized)", SpringStarterTestRunner::testTamperedWebhookSignature);
        runTest("Webhooks: stale & future-skewed timestamps outside replay window (401)", SpringStarterTestRunner::testStaleAndFutureTimestamps);
        runTest("Webhooks: replayed delivery_id including uppercase UUID variant (409 Conflict)", SpringStarterTestRunner::testReplayedDeliveryId);
        runTest("Webhooks: oversized payload cap (413 Payload Too Large)", SpringStarterTestRunner::testOversizedWebhookPayload);
        runTest("Webhooks: duplicate signature header & delivery_id header/body mismatch (401)", SpringStarterTestRunner::testDuplicateHeaderAndDeliveryIdMismatch);
        runTest("Webhooks: handler failure releases delivery_id for retry (500 -> 200)", SpringStarterTestRunner::testHandlerFailureReleasesDeliveryId);
        runTest("Invoice Risk Guard: ALLOW, REVIEW, HIGH/CRITICAL HOLD, EXECUTION_GATE_BLOCKED & 500 fail-closed", SpringStarterTestRunner::testInvoiceVendorRiskGate);
        runTest("Citation & VBHN Audit: operative vs VBHN separation, VBHN-only warning & fail-closed invalid", SpringStarterTestRunner::testCitationAndVbhnAudit);
        runTest("Regulatory Impact Basis: mapped_obligations, no_change, unmapped_text_change & missing fail-closed", SpringStarterTestRunner::testRegulatoryImpactBasis);
        runTest("HS/FTA Guard: pre-HTTP code & regime validation, FTA C/O detection & unsafe URL stripping", SpringStarterTestRunner::testHsFtaLookupAndSearchGuard);
        runTest("TTHC Drift Guard: pre-HTTP code/slug validation, DVCQG allowlist & fail-closed drift handling", SpringStarterTestRunner::testProcedureLegalBasisDriftGuard);
        runTest("DemoHttpServer: /healthz (200) and method-not-allowed (405)", SpringStarterTestRunner::testHealthAndMethodNotAllowed);

        System.out.println("=============================================================");
        System.out.println("Results: " + passed + " passed, " + failed + " failed");
        if (failed > 0) {
            System.exit(1);
        }
    }

    // -------------------------------------------------------------------------
    // Tests
    // -------------------------------------------------------------------------

    private static void testReplayCacheTtlAndCapacity() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-19T10:00:00Z"));
        WebhookReplayCache cache = new WebhookReplayCache(2, Duration.ofSeconds(60), clock);

        String id1 = "11111111-1111-4111-8111-111111111111";
        String id2 = "22222222-2222-4222-8222-222222222222";
        String id3 = "33333333-3333-4333-8333-333333333333";

        assertTrue(cache.markIfNew(id1), "First insertion of id1 should succeed");
        assertFalse(cache.markIfNew(id1.toUpperCase()), "Uppercase variant of id1 should be detected as duplicate");
        assertTrue(cache.markIfNew(id2), "Insertion of id2 should succeed");
        assertEquals(2, cache.size(), "Cache size should be 2");

        // Adding id3 exceeds capacity=2 -> oldest (id1) is evicted.
        assertTrue(cache.markIfNew(id3), "Insertion of id3 should succeed and evict oldest");
        assertEquals(2, cache.size(), "Cache size must remain bounded at 2");
        assertFalse(cache.contains(id1), "Oldest entry id1 should have been evicted");
        assertTrue(cache.contains(id2), "id2 should still be cached");
        assertTrue(cache.contains(id3), "id3 should be cached");

        // Advance past TTL -> all entries expire.
        clock.advance(Duration.ofSeconds(61));
        assertEquals(0, cache.size(), "Expired entries should be evicted after TTL");
        assertTrue(cache.markIfNew(id2), "id2 should be accepted again after TTL expiration");
    }

    private static void testReplayCacheConcurrency() throws Exception {
        WebhookReplayCache cache = new WebhookReplayCache(100, Duration.ofMinutes(5));
        String sharedDeliveryId = UUID.randomUUID().toString();
        int threads = 16;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch startGate = new CountDownLatch(1);
        CountDownLatch doneGate = new CountDownLatch(threads);
        AtomicInteger acceptedCount = new AtomicInteger(0);

        try {
            for (int i = 0; i < threads; i++) {
                pool.submit(() -> {
                    try {
                        startGate.await();
                        if (cache.markIfNew(sharedDeliveryId)) {
                            acceptedCount.incrementAndGet();
                        }
                    } catch (InterruptedException ignored) {
                        Thread.currentThread().interrupt();
                    } finally {
                        doneGate.countDown();
                    }
                });
            }
            startGate.countDown();
            doneGate.await();
        } finally {
            pool.shutdownNow();
        }

        assertEquals(1, acceptedCount.get(), "Exactly one concurrent thread may accept a given delivery_id");
    }

    private static void testValidWebhooksAllEventTypes() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);
        List<DosLawWebhookVerifier.WebhookEvent> received = new CopyOnWriteArrayList<>();

        try (TestHarness harness = new TestHarness(clock, 4096, received::add, req -> MockResponse.json(200, Map.of()))) {
            List<Map.Entry<String, String>> cases = List.of(
                Map.entry("law.changed", "LAW_CHANGED"),
                Map.entry("compliance.rule.updated", "COMPLIANCE_RULE_UPDATED"),
                Map.entry("business.risk.detected", "BUSINESS_RISK_DETECTED"),
                Map.entry("business.status.changed", "BUSINESS_STATUS_CHANGED"),
                Map.entry("legal.document.amended", "LAW_CHANGED"),
                Map.entry("legal.obligation.impacted", "COMPLIANCE_RULE_UPDATED")
            );

            for (Map.Entry<String, String> tc : cases) {
                String deliveryId = UUID.randomUUID().toString();
                String payload = Json.stringify(Map.of(
                    "delivery_id", deliveryId,
                    "event_type", tc.getKey(),
                    "doc_uri", "vn/nd/2020/123-2020-nd-cp"
                ));
                WebhookVerifier.SignedPayload signed = WebhookVerifier.signPayload(
                    TEST_SECRET, payload, fixedNow.getEpochSecond(), deliveryId
                );

                HttpResponse<String> resp = harness.post("/webhooks/dos-law", payload, signed.headers());
                assertEquals(200, resp.statusCode(), "Expected 200 OK for event_type=" + tc.getKey());
                Map<String, Object> body = Json.parseObject(resp.body());
                assertEquals(Boolean.TRUE, body.get("ok"), "Expected ok=true");
                assertEquals(tc.getValue(), body.get("event_kind"), "Expected event_kind=" + tc.getValue());
            }

            assertEquals(cases.size(), received.size(), "All valid webhook events should be dispatched");
        }
    }

    private static void testTamperedWebhookSignature() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);
        List<DosLawWebhookVerifier.WebhookEvent> received = new CopyOnWriteArrayList<>();

        try (TestHarness harness = new TestHarness(clock, 4096, received::add, req -> MockResponse.json(200, Map.of()))) {
            String deliveryId = UUID.randomUUID().toString();
            String original = Json.stringify(Map.of("delivery_id", deliveryId, "event_type", "law.changed"));
            String tampered = Json.stringify(Map.of("delivery_id", deliveryId, "event_type", "business.risk.detected"));
            WebhookVerifier.SignedPayload signed = WebhookVerifier.signPayload(
                TEST_SECRET, original, fixedNow.getEpochSecond(), deliveryId
            );

            HttpResponse<String> resp = harness.post("/webhooks/dos-law", tampered, signed.headers());
            assertEquals(401, resp.statusCode(), "Tampered payload must return 401 Unauthorized");
            Map<String, Object> body = Json.parseObject(resp.body());
            assertEquals(LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID, body.get("code"), "Expected WEBHOOK_SIGNATURE_INVALID");
            assertEquals(0, received.size(), "Tampered event must not be dispatched");
        }
    }

    private static void testStaleAndFutureTimestamps() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);

        try (TestHarness harness = new TestHarness(clock, 4096, null, req -> MockResponse.json(200, Map.of()))) {
            // 301 seconds in the past (outside +/-300s tolerance)
            String staleId = UUID.randomUUID().toString();
            String stalePayload = Json.stringify(Map.of("delivery_id", staleId, "event_type", "law.changed"));
            WebhookVerifier.SignedPayload staleSigned = WebhookVerifier.signPayload(
                TEST_SECRET, stalePayload, fixedNow.getEpochSecond() - 301, staleId
            );
            HttpResponse<String> staleResp = harness.post("/webhooks/dos-law", stalePayload, staleSigned.headers());
            assertEquals(401, staleResp.statusCode(), "Stale webhook must return 401");
            assertEquals(LawConstants.ERR_WEBHOOK_REPLAY_EXPIRED, Json.parseObject(staleResp.body()).get("code"), "Expected WEBHOOK_REPLAY_EXPIRED");

            // 301 seconds in the future
            String futureId = UUID.randomUUID().toString();
            String futurePayload = Json.stringify(Map.of("delivery_id", futureId, "event_type", "law.changed"));
            WebhookVerifier.SignedPayload futureSigned = WebhookVerifier.signPayload(
                TEST_SECRET, futurePayload, fixedNow.getEpochSecond() + 301, futureId
            );
            HttpResponse<String> futureResp = harness.post("/webhooks/dos-law", futurePayload, futureSigned.headers());
            assertEquals(401, futureResp.statusCode(), "Future-skewed webhook must return 401");
            assertEquals(LawConstants.ERR_WEBHOOK_REPLAY_EXPIRED, Json.parseObject(futureResp.body()).get("code"), "Expected WEBHOOK_REPLAY_EXPIRED");
        }
    }

    private static void testReplayedDeliveryId() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);
        AtomicInteger dispatchCount = new AtomicInteger(0);

        try (TestHarness harness = new TestHarness(clock, 4096, e -> dispatchCount.incrementAndGet(), req -> MockResponse.json(200, Map.of()))) {
            String deliveryId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
            String payload = Json.stringify(Map.of("delivery_id", deliveryId, "event_type", "business.risk.detected"));
            WebhookVerifier.SignedPayload signed = WebhookVerifier.signPayload(
                TEST_SECRET, payload, fixedNow.getEpochSecond(), deliveryId
            );

            HttpResponse<String> first = harness.post("/webhooks/dos-law", payload, signed.headers());
            assertEquals(200, first.statusCode(), "First delivery should return 200 OK");

            HttpResponse<String> second = harness.post("/webhooks/dos-law", payload, signed.headers());
            assertEquals(409, second.statusCode(), "Replayed delivery must return 409 Conflict");
            Map<String, Object> secondBody = Json.parseObject(second.body());
            assertEquals(Boolean.TRUE, secondBody.get("duplicate"), "Expected duplicate=true");
            assertEquals("DUPLICATE_DELIVERY", secondBody.get("code"), "Expected DUPLICATE_DELIVERY");

            // Replay with uppercase UUID in header & body must still return 409.
            String upperId = deliveryId.toUpperCase();
            String upperPayload = Json.stringify(Map.of("delivery_id", upperId, "event_type", "business.risk.detected"));
            WebhookVerifier.SignedPayload upperSigned = WebhookVerifier.signPayload(
                TEST_SECRET, upperPayload, fixedNow.getEpochSecond(), upperId
            );
            HttpResponse<String> third = harness.post("/webhooks/dos-law", upperPayload, upperSigned.headers());
            assertEquals(409, third.statusCode(), "Uppercase UUID replay must return 409 Conflict");
            assertEquals(1, dispatchCount.get(), "Handler must execute exactly once for replayed delivery_id");
        }
    }

    private static void testOversizedWebhookPayload() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);

        try (TestHarness harness = new TestHarness(clock, 256, null, req -> MockResponse.json(200, Map.of()))) {
            String deliveryId = UUID.randomUUID().toString();
            String oversized = Json.stringify(Map.of(
                "delivery_id", deliveryId,
                "event_type", "law.changed",
                "padding", "x".repeat(400)
            ));
            WebhookVerifier.SignedPayload signed = WebhookVerifier.signPayload(
                TEST_SECRET, oversized, fixedNow.getEpochSecond(), deliveryId
            );

            HttpResponse<String> resp = harness.post("/webhooks/dos-law", oversized, signed.headers());
            assertEquals(413, resp.statusCode(), "Oversized body must return 413 Payload Too Large");
            assertEquals("PAYLOAD_TOO_LARGE", Json.parseObject(resp.body()).get("code"), "Expected PAYLOAD_TOO_LARGE");
        }
    }

    private static void testDuplicateHeaderAndDeliveryIdMismatch() {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);
        DosLawWebhookVerifier verifier = new DosLawWebhookVerifier(
            TEST_SECRET, new WebhookReplayCache(100, Duration.ofMinutes(5), clock),
            WebhookVerifier.DEFAULT_TOLERANCE, 4096, clock
        );

        String headerId = UUID.randomUUID().toString();
        String otherId = UUID.randomUUID().toString();
        String mismatchPayload = Json.stringify(Map.of("delivery_id", otherId, "event_type", "law.changed"));
        WebhookVerifier.SignedPayload signed = WebhookVerifier.signPayload(
            TEST_SECRET, mismatchPayload, fixedNow.getEpochSecond(), headerId
        );

        DosLawWebhookVerifier.VerificationDecision mismatch =
            verifier.verify(mismatchPayload.getBytes(StandardCharsets.UTF_8), signed.headers());
        assertEquals(401, mismatch.httpStatus(), "Mismatched header/body delivery_id must return 401");
        assertEquals("delivery_id_header_body_mismatch", mismatch.reason(), "Expected mismatch reason");

        // Duplicate signature header in multi-value map
        Map<String, List<String>> dupHeaders = new LinkedHashMap<>();
        dupHeaders.put(WebhookVerifier.HEADER_TIMESTAMP, List.of(Long.toString(fixedNow.getEpochSecond())));
        dupHeaders.put(WebhookVerifier.HEADER_DELIVERY_ID, List.of(headerId));
        dupHeaders.put(WebhookVerifier.HEADER_SIGNATURE, List.of(signed.signature(), signed.signature()));
        DosLawWebhookVerifier.VerificationDecision dup =
            verifier.verifyMultiValueHeaders(mismatchPayload.getBytes(StandardCharsets.UTF_8), dupHeaders);
        assertEquals(401, dup.httpStatus(), "Duplicate signature header must return 401");
    }

    private static void testHandlerFailureReleasesDeliveryId() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);
        AtomicInteger attempts = new AtomicInteger(0);

        DosLawWebhookVerifier.EventHandler flakyHandler = event -> {
            if (attempts.incrementAndGet() == 1) {
                throw new IllegalStateException("Transient downstream database failure");
            }
        };

        try (TestHarness harness = new TestHarness(clock, 4096, flakyHandler, req -> MockResponse.json(200, Map.of()))) {
            String deliveryId = UUID.randomUUID().toString();
            String payload = Json.stringify(Map.of("delivery_id", deliveryId, "event_type", "law.changed"));
            WebhookVerifier.SignedPayload signed = WebhookVerifier.signPayload(
                TEST_SECRET, payload, fixedNow.getEpochSecond(), deliveryId
            );

            HttpResponse<String> first = harness.post("/webhooks/dos-law", payload, signed.headers());
            assertEquals(500, first.statusCode(), "Failed handler should return 500");

            HttpResponse<String> retry = harness.post("/webhooks/dos-law", payload, signed.headers());
            assertEquals(200, retry.statusCode(), "Retry after handler failure must succeed instead of 409");
            assertEquals(2, attempts.get(), "Handler should have been invoked twice");
        }
    }

    private static void testInvoiceVendorRiskGate() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);

        Function<MockRequest, MockResponse> mockApi = req -> {
            if (!"/v1/law/risk/invoice-check".equals(req.path)) {
                return MockResponse.json(404, Map.of("code", LawConstants.ERR_NOT_FOUND));
            }
            Map<String, Object> body = Json.parseObject(req.body);
            String taxCode = String.valueOf(body.get("tax_code"));
            return switch (taxCode) {
                case "0100109106" -> MockResponse.json(200, Map.of("risk_level", "low", "tax_code", taxCode));
                case "0300588569" -> MockResponse.json(200, Map.of("risk_level", "medium", "tax_code", taxCode));
                case "0109999999" -> MockResponse.json(200, Map.of("risk_level", "high", "tax_code", taxCode));
                case "0108888888" -> MockResponse.json(422, Map.of(
                    "error", Map.of(
                        "code", LawConstants.ERR_EXECUTION_GATE_BLOCKED,
                        "message", "Vendor taxpayer status is suspended/absconded"
                    )
                ));
                case "0107777777" -> MockResponse.json(200, Map.of("tax_code", taxCode)); // missing risk_level
                default -> MockResponse.json(500, Map.of("error", Map.of("code", LawConstants.ERR_INTERNAL_ERROR, "message", "Upstream error")));
            };
        };

        try (TestHarness harness = new TestHarness(clock, 4096, null, mockApi)) {
            // 1. Low risk -> 200 ALLOW
            HttpResponse<String> lowResp = harness.post(
                "/guard/invoice-risk",
                Json.stringify(Map.of("tax_code", "0100109106", "invoice_date", "2026-12-19")),
                Map.of()
            );
            assertEquals(200, lowResp.statusCode(), "Low risk vendor should return 200");
            Map<String, Object> lowJson = Json.parseObject(lowResp.body());
            assertEquals(Boolean.TRUE, lowJson.get("allowed"), "Low risk must be allowed");
            assertEquals("ALLOW", lowJson.get("decision"), "Expected ALLOW");

            // 2. Medium risk -> 422 REVIEW
            HttpResponse<String> medResp = harness.post(
                "/guard/invoice-risk",
                Json.stringify(Map.of("tax_code", "0300588569", "invoice_date", "2026-12-19")),
                Map.of()
            );
            assertEquals(422, medResp.statusCode(), "Medium risk vendor should return 422");
            assertEquals("REVIEW", Json.parseObject(medResp.body()).get("decision"), "Expected REVIEW");

            // 3. High risk -> 422 HOLD
            HttpResponse<String> highResp = harness.post(
                "/guard/invoice-risk",
                Json.stringify(Map.of("tax_code", "0109999999", "invoice_date", "2026-12-19")),
                Map.of()
            );
            assertEquals(422, highResp.statusCode(), "High risk vendor must return 422 HOLD");
            Map<String, Object> highJson = Json.parseObject(highResp.body());
            assertEquals(Boolean.FALSE, highJson.get("allowed"), "High risk must fail closed");
            assertEquals("HOLD", highJson.get("decision"), "Expected HOLD");

            // 4. EXECUTION_GATE_BLOCKED -> 422 HOLD
            HttpResponse<String> gateResp = harness.post(
                "/guard/invoice-risk",
                Json.stringify(Map.of("tax_code", "0108888888", "invoice_date", "2026-12-19")),
                Map.of()
            );
            assertEquals(422, gateResp.statusCode(), "EXECUTION_GATE_BLOCKED must return 422 HOLD");
            Map<String, Object> gateJson = Json.parseObject(gateResp.body());
            assertEquals("HOLD", gateJson.get("decision"), "Expected HOLD on EXECUTION_GATE_BLOCKED");
            assertEquals(LawConstants.ERR_EXECUTION_GATE_BLOCKED, gateJson.get("error_code"), "Expected EXECUTION_GATE_BLOCKED code");

            // 5. Missing risk_level -> fail-closed 422 HOLD
            HttpResponse<String> missingResp = harness.post(
                "/guard/invoice-risk",
                Json.stringify(Map.of("tax_code", "0107777777", "invoice_date", "2026-12-19")),
                Map.of()
            );
            assertEquals(422, missingResp.statusCode(), "Missing risk_level must fail closed with 422 HOLD");
            assertEquals("HOLD", Json.parseObject(missingResp.body()).get("decision"), "Expected HOLD");

            // 6. Upstream 500 -> fail-closed 422 HOLD
            HttpResponse<String> errResp = harness.post(
                "/guard/invoice-risk",
                Json.stringify(Map.of("tax_code", "0106666666", "invoice_date", "2026-12-19")),
                Map.of()
            );
            assertEquals(422, errResp.statusCode(), "Upstream 500 must fail closed with 422 HOLD");
            assertEquals("HOLD", Json.parseObject(errResp.body()).get("decision"), "Expected HOLD");
        }
    }

    private static void testCitationAndVbhnAudit() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);

        Function<MockRequest, MockResponse> mockApi = req -> {
            if (!"/v1/law/citations/verify".equals(req.path)) {
                return MockResponse.json(404, Map.of("code", LawConstants.ERR_NOT_FOUND));
            }
            Map<String, Object> body = Json.parseObject(req.body);
            String citation = String.valueOf(body.get("citation"));
            if (citation.contains("123/2020/NĐ-CP")) {
                return MockResponse.json(200, Map.of(
                    "verdict", "supported",
                    "doc_uri", "vn/nd/2020/123-2020-nd-cp",
                    "doc_number", "123/2020/NĐ-CP",
                    "sources", List.of(
                        Map.of("doc_uri", "vn/nd/2020/123-2020-nd-cp", "doc_number", "123/2020/NĐ-CP")
                    )
                ));
            }
            if (citation.contains("12/VBHN-BTC-MIXED")) {
                return MockResponse.json(200, Map.of(
                    "verdict", "supported",
                    "sources", List.of(
                        Map.of("doc_uri", "vn/vbhn/2023/12-vbhn-btc", "doc_number", "12/VBHN-BTC"),
                        Map.of("doc_uri", "vn/nd/2020/123-2020-nd-cp", "doc_number", "123/2020/NĐ-CP")
                    )
                ));
            }
            if (citation.contains("Văn bản hợp nhất số 12/2023")) {
                return MockResponse.json(200, Map.of(
                    "verdict", "supported",
                    "doc_uri", "vn/vbhn/2023/12-vbhn-btc",
                    "doc_number", "12/VBHN-BTC"
                ));
            }
            return MockResponse.json(200, Map.of("verdict", "contradicted", "verified", false));
        };

        try (TestHarness harness = new TestHarness(clock, 4096, null, mockApi)) {
            // 1. Supported operative citation
            HttpResponse<String> okResp = harness.post(
                "/guard/citation-audit",
                Json.stringify(Map.of("citation", "Điều 10 Nghị định 123/2020/NĐ-CP")),
                Map.of()
            );
            assertEquals(200, okResp.statusCode(), "Valid operative citation should return 200");
            Map<String, Object> okJson = Json.parseObject(okResp.body());
            assertEquals(Boolean.TRUE, okJson.get("allowed"), "Operative citation should be allowed");
            assertEquals(Boolean.FALSE, okJson.get("has_consolidated_vbhn_source"), "No VBHN should be flagged");

            // 2. Mixed VBHN + operative act -> cleanly separated
            HttpResponse<String> mixedResp = harness.post(
                "/guard/citation-audit",
                Json.stringify(Map.of("citation", "12/VBHN-BTC-MIXED")),
                Map.of()
            );
            assertEquals(200, mixedResp.statusCode(), "Mixed supported citation should return 200");
            Map<String, Object> mixedJson = Json.parseObject(mixedResp.body());
            assertEquals(Boolean.TRUE, mixedJson.get("has_consolidated_vbhn_source"), "VBHN must be flagged");
            List<Object> operative = Json.asArray(mixedJson.get("operative_sources"));
            List<Object> vbhn = Json.asArray(mixedJson.get("consolidated_vbhn_sources"));
            assertTrue(operative.contains("vn/nd/2020/123-2020-nd-cp"), "Operative source must be isolated");
            assertTrue(vbhn.contains("vn/vbhn/2023/12-vbhn-btc"), "VBHN source must be isolated");

            // 3. VBHN-only citation (even when caller prose omits literal "VBHN") -> operative_sources stays empty & warning emitted
            HttpResponse<String> vbhnOnlyResp = harness.post(
                "/guard/citation-audit",
                Json.stringify(Map.of("citation", "Điều 10 Văn bản hợp nhất số 12/2023")),
                Map.of()
            );
            assertEquals(200, vbhnOnlyResp.statusCode(), "VBHN-only supported citation should return 200 with warning");
            Map<String, Object> vbhnOnlyJson = Json.parseObject(vbhnOnlyResp.body());
            assertEquals(Boolean.TRUE, vbhnOnlyJson.get("has_consolidated_vbhn_source"), "VBHN must be flagged");
            assertTrue(Json.asArray(vbhnOnlyJson.get("operative_sources")).isEmpty(), "Operative sources must stay empty");
            List<Object> vbhnWarnings = Json.asArray(vbhnOnlyJson.get("warnings"));
            assertFalse(vbhnWarnings.isEmpty(), "VBHN-only citation must emit warning");
            assertTrue(String.valueOf(vbhnWarnings.get(0)).contains("without an operative amending act"), "Must emit VBHN-only warning");

            // 4. Contradicted / invalid citation -> fail-closed 422 and zero operative_sources pollution
            HttpResponse<String> badResp = harness.post(
                "/guard/citation-audit",
                Json.stringify(Map.of("citation", "Điều 999 Luật Không Tồn Tại")),
                Map.of()
            );
            assertEquals(422, badResp.statusCode(), "Contradicted citation must fail closed with 422");
            Map<String, Object> badJson = Json.parseObject(badResp.body());
            assertEquals(Boolean.FALSE, badJson.get("allowed"), "allowed must be false");
            assertTrue(Json.asArray(badJson.get("operative_sources")).isEmpty(), "Contradicted citation must not populate operative_sources");
        }
    }

    private static void testRegulatoryImpactBasis() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);

        Function<MockRequest, MockResponse> mockApi = req -> {
            if (!"/v1/law/compliance/impact".equals(req.path)) {
                return MockResponse.json(404, Map.of("code", LawConstants.ERR_NOT_FOUND));
            }
            Map<String, Object> body = Json.parseObject(req.body);
            String docUri = String.valueOf(body.get("doc_uri"));
            return switch (docUri) {
                case "vn/nd/2020/123-2020-nd-cp" -> MockResponse.json(200, Map.of("impact_basis", "mapped_obligations"));
                case "vn/nd/2021/10-2021-nd-cp" -> MockResponse.json(200, Map.of("impact_basis", "no_change"));
                case "vn/nd/2025/70-2025-nd-cp" -> MockResponse.json(200, Map.of("impact_basis", "unmapped_text_change"));
                default -> MockResponse.json(200, Map.of("summary", "No impact_basis field returned"));
            };
        };

        try (TestHarness harness = new TestHarness(clock, 4096, null, mockApi)) {
            LegalComplianceGuard guard = harness.guard;

            LegalComplianceGuard.RegulatoryImpactResult mapped =
                guard.evaluateRegulatoryImpact(Map.of("doc_uri", "vn/nd/2020/123-2020-nd-cp"));
            assertFalse(mapped.requiresManualLegalReview(), "mapped_obligations should not require fail-closed warning");
            assertEquals("MAPPED", mapped.status(), "Expected MAPPED status");

            LegalComplianceGuard.RegulatoryImpactResult noChange =
                guard.evaluateRegulatoryImpact(Map.of("doc_uri", "vn/nd/2021/10-2021-nd-cp"));
            assertFalse(noChange.requiresManualLegalReview(), "no_change should not require manual review");
            assertEquals("NO_CHANGE", noChange.status(), "Expected NO_CHANGE status");

            LegalComplianceGuard.RegulatoryImpactResult unmapped =
                guard.evaluateRegulatoryImpact(Map.of("doc_uri", "vn/nd/2025/70-2025-nd-cp"));
            assertTrue(unmapped.requiresManualLegalReview(), "unmapped_text_change must fail closed with manual review");
            assertEquals("MANUAL_REVIEW_REQUIRED", unmapped.status(), "Expected MANUAL_REVIEW_REQUIRED");
            assertEquals("UNMAPPED_TEXT_CHANGE", unmapped.errorCode(), "Expected UNMAPPED_TEXT_CHANGE error code");
            assertFalse(unmapped.warnings().isEmpty(), "Must include fail-closed warning");

            LegalComplianceGuard.RegulatoryImpactResult missing =
                guard.evaluateRegulatoryImpact(Map.of("doc_uri", "vn/nd/2024/99-2024-nd-cp"));
            assertTrue(missing.requiresManualLegalReview(), "Missing impact_basis must fail closed");
            assertEquals("MISSING_IMPACT_BASIS", missing.errorCode(), "Expected MISSING_IMPACT_BASIS");
            assertFalse(missing.warnings().isEmpty(), "Must include fail-closed warning");
        }
    }

    private static void testHsFtaLookupAndSearchGuard() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);
        AtomicInteger httpHits = new AtomicInteger(0);

        Function<MockRequest, MockResponse> mockApi = req -> {
            httpHits.incrementAndGet();
            if ("GET".equals(req.method) && "/v1/law/hs-codes".equals(req.path)) {
                Map<String, Object> safeItem = new LinkedHashMap<>();
                safeItem.put("code", "85171300");
                safeItem.put("code_formatted", "8517.13.00");
                safeItem.put("best_fta_regime", "EVFTA");
                safeItem.put("source_url", "https://customs.gov.vn/hs/85171300");

                Map<String, Object> unsafeItem = new LinkedHashMap<>();
                unsafeItem.put("code", "09012110");
                unsafeItem.put("code_formatted", "0901.21.10");
                unsafeItem.put("best_fta_regime", "ATIGA");
                unsafeItem.put("source_url", "http://evil.example/hs/09012110");

                return MockResponse.json(200, Map.of("total", 2, "items", List.of(safeItem, unsafeItem)));
            }
            if ("GET".equals(req.method) && "/v1/law/hs-codes/85171300".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("code", "85171300");
                detail.put("code_formatted", "8517.13.00");
                detail.put("best_fta_regime", "EVFTA");
                detail.put("best_fta_co_form", "EUR.1");
                detail.put("source_doc_uri", "vn/nd/2023/26-2023-nd-cp");
                detail.put("source_url", "https://customs.gov.vn/hs/85171300");
                detail.put("rates", List.of(
                    Map.of("regime", "EVFTA", "rate_pct", 0, "co_form", "EUR.1"),
                    Map.of("regime", "ATIGA", "rate_pct", 0, "co_form", "Form D"),
                    Map.of("regime", "MFN", "rate_pct", 10)
                ));
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/hs-codes/09012110".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("code", "09012110");
                detail.put("source_url", "javascript:alert(1)");
                detail.put("source_doc_uri", "vn/vbhn/2024/01-vbhn-btc");
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/hs-codes/84713020".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("code", "84713020");
                detail.put("best_fta_regime", "EVFTA");
                detail.put("best_fta_co_form", "EUR.1");
                detail.put("source_url", "https://customs.gov.vn/hs/84713020");
                detail.put("rates", List.of(Map.of("regime", "MFN", "rate_pct", 0)));
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/hs-codes/84713090".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("code", "84713090");
                detail.put("source_url", "https://customs.gov.vn/hs/84713090");
                detail.put("rates", List.of());
                return MockResponse.json(200, detail);
            }
            return MockResponse.json(404, Map.of("code", LawConstants.ERR_NOT_FOUND));
        };

        try (TestHarness harness = new TestHarness(clock, 4096, null, mockApi)) {
            LegalComplianceGuard guard = harness.guard;

            // Pre-HTTP rejections must issue ZERO HTTP requests
            LegalComplianceGuard.HsTariffLookupResult badCode = guard.auditHsTariff("../etc/passwd", "EVFTA", null);
            assertFalse(badCode.allowed(), "Invalid HS code must fail closed pre-HTTP");
            assertEquals("INVALID_HS_CODE", badCode.errorCode(), "Expected INVALID_HS_CODE");

            LegalComplianceGuard.HsTariffLookupResult badLen = guard.auditHsTariff("12345", "EVFTA", null);
            assertFalse(badLen.allowed(), "5-digit HS code must fail closed pre-HTTP");
            assertEquals("INVALID_HS_CODE", badLen.errorCode(), "Expected INVALID_HS_CODE for 5 digits");

            LegalComplianceGuard.HsTariffLookupResult badRegime = guard.auditHsTariff("8517.13.00", "FAKE_FTA", null);
            assertFalse(badRegime.allowed(), "Unknown FTA regime must fail closed pre-HTTP");
            assertEquals("INVALID_HS_REGIME", badRegime.errorCode(), "Expected INVALID_HS_REGIME");

            LegalComplianceGuard.HsCodeSearchResult badChapter = guard.searchHsCodes(Map.of("chapter", "8"));
            assertFalse(badChapter.allowed(), "Invalid 1-digit chapter must fail closed pre-HTTP");
            assertEquals("INVALID_HS_CHAPTER", badChapter.errorCode(), "Expected INVALID_HS_CHAPTER");

            assertEquals(0, httpHits.get(), "Pre-HTTP HS/FTA rejections must not send any HTTP request");

            // Valid dotted HS code + EVFTA lookup
            LegalComplianceGuard.HsTariffLookupResult okDetail = guard.auditHsTariff("8517.13.00", "evfta", "2026-12-20");
            assertTrue(okDetail.allowed(), "Valid HS + EVFTA lookup should succeed");
            assertEquals("85171300", okDetail.normalizedHsCode(), "HS code should normalize to 8 ASCII digits");
            assertEquals("EVFTA", okDetail.regime(), "Regime should normalize to EVFTA");
            assertTrue(okDetail.isFtaRegime(), "EVFTA must be recognized as FTA regime");
            assertTrue(okDetail.ftaCoVerificationRequired(), "FTA lookup must flag C/O verification");
            assertEquals("EUR.1", okDetail.coForm(), "Expected EUR.1 co_form");
            assertTrue(okDetail.sourceUrlVerified(), "HTTPS customs.gov.vn URL should be verified");

            // Requested ATIGA regime must resolve Form D from rates[], not best_fta_co_form (EUR.1)
            LegalComplianceGuard.HsTariffLookupResult atigaDetail = guard.auditHsTariff("8517.13.00", "ATIGA", "2026-12-20");
            assertTrue(atigaDetail.allowed(), "Valid HS + ATIGA lookup should succeed");
            assertEquals("ATIGA", atigaDetail.regime(), "Regime should be ATIGA");
            assertTrue(atigaDetail.isFtaRegime(), "ATIGA must be recognized as FTA regime");
            assertEquals("Form D", atigaDetail.coForm(), "ATIGA must use Form D from rates[], not EUR.1");

            // Non-FTA MFN regime must not return an FTA co_form
            LegalComplianceGuard.HsTariffLookupResult mfnDetail = guard.auditHsTariff("8517.13.00", "MFN", "2026-12-20");
            assertTrue(mfnDetail.allowed(), "Valid HS + MFN lookup should succeed");
            assertFalse(mfnDetail.isFtaRegime(), "MFN must not be flagged as FTA");
            assertFalse(mfnDetail.ftaCoVerificationRequired(), "MFN must not require FTA C/O");
            assertEquals(null, mfnDetail.coForm(), "MFN must return null co_form");

            // Explicit requested FTA regime with MFN-only or empty rates must fail closed
            LegalComplianceGuard.HsTariffLookupResult mfnOnly = guard.auditHsTariff("84713020", "EVFTA", null);
            assertFalse(mfnOnly.allowed(), "Requested EVFTA with only MFN rates must fail closed");
            assertEquals("HS_REGIME_RATE_NOT_FOUND", mfnOnly.errorCode(), "Expected HS_REGIME_RATE_NOT_FOUND");

            // Omitted regime with best_fta_regime=EVFTA but only MFN rates[] must also fail closed
            LegalComplianceGuard.HsTariffLookupResult omittedRegimeMismatch = guard.auditHsTariff("84713020", null, null);
            assertFalse(omittedRegimeMismatch.allowed(), "Omitted regime with unmatched best_fta_regime must fail closed");
            assertEquals("HS_REGIME_RATE_NOT_FOUND", omittedRegimeMismatch.errorCode(), "Expected HS_REGIME_RATE_NOT_FOUND");

            LegalComplianceGuard.HsTariffLookupResult emptyRates = guard.auditHsTariff("84713090", "EVFTA", null);
            assertFalse(emptyRates.allowed(), "Requested EVFTA with empty rates[] must fail closed");
            assertEquals("HS_REGIME_RATE_NOT_FOUND", emptyRates.errorCode(), "Expected HS_REGIME_RATE_NOT_FOUND");

            LegalComplianceGuard.HsTariffLookupResult emptyNoRegime = guard.auditHsTariff("84713090", null, null);
            assertFalse(emptyNoRegime.allowed(), "Empty rates[] without explicit regime must fail closed");
            assertEquals("HS_RATES_NOT_FOUND", emptyNoRegime.errorCode(), "Expected HS_RATES_NOT_FOUND");

            // Unsafe source_url + VBHN doc_uri must fail closed
            LegalComplianceGuard.HsTariffLookupResult unsafeDetail = guard.auditHsTariff("09012110", null, null);
            assertFalse(unsafeDetail.allowed(), "Unsafe HS source_url must fail closed");
            assertEquals("UNSAFE_HS_SOURCE_URL", unsafeDetail.errorCode(), "Expected UNSAFE_HS_SOURCE_URL");
            assertFalse(unsafeDetail.sourceUrlVerified(), "javascript: URL must not be verified");
            assertEquals(null, unsafeDetail.sourceUrl(), "Unsafe source_url must be stripped to null");

            // Search sanitizes unsafe item URLs
            LegalComplianceGuard.HsCodeSearchResult search = guard.searchHsCodes(Map.of("q", "phone", "regime", "EVFTA"));
            assertTrue(search.allowed(), "Valid HS search should succeed");
            assertEquals(2, search.total(), "Expected 2 search items");
            assertEquals(1, search.unverifiedSourceUrlCount(), "Expected 1 stripped unsafe source_url");
            assertEquals(null, search.items().get(1).get("source_url"), "Unsafe item source_url must be nulled");
        }
    }

    private static void testProcedureLegalBasisDriftGuard() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);
        AtomicInteger httpHits = new AtomicInteger(0);

        Function<MockRequest, MockResponse> mockApi = req -> {
            httpHits.incrementAndGet();
            if ("GET".equals(req.method) && "/v1/law/procedures".equals(req.path)) {
                Map<String, Object> validProc = new LinkedHashMap<>();
                validProc.put("procedure_code", "1.002044");
                validProc.put("name", "Dang ky doanh nghiep");
                validProc.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044");
                validProc.put("has_drift_alert", false);

                Map<String, Object> spoofedProc = new LinkedHashMap<>();
                spoofedProc.put("procedure_code", "2.002043");
                spoofedProc.put("name", "Thu tuc canh bao");
                spoofedProc.put("source_url", "https://dichvucong.gov.vn.evil.com/phish");
                spoofedProc.put("has_drift_alert", true);

                return MockResponse.json(200, Map.of("items", List.of(validProc, spoofedProc)));
            }
            if ("GET".equals(req.method) && "/v1/law/procedures/1.002044".equals(req.path)) {
                Map<String, Object> basis = new LinkedHashMap<>();
                basis.put("doc_number", "01/2021/ND-CP");
                basis.put("doc_uri", "vn/nd/2021/01-2021-nd-cp");
                basis.put("title", "Nghi dinh dang ky doanh nghiep");
                basis.put("effectiveness_status", "effective");
                basis.put("drift_alert", false);
                basis.put("is_partially_repealed", false);

                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("procedure_code", "1.002044");
                detail.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044");
                detail.put("has_drift_alert", false);
                detail.put("legal_basis_count", 1);
                detail.put("linked_legal_basis_count", 1);
                detail.put("legal_bases", List.of(basis));
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/procedures/2.002043".equals(req.path)) {
                Map<String, Object> expiredBasis = new LinkedHashMap<>();
                expiredBasis.put("doc_number", "78/2015/ND-CP");
                expiredBasis.put("doc_uri", "vn/nd/2015/78-2015-nd-cp");
                expiredBasis.put("title", "Nghi dinh da het hieu luc");
                expiredBasis.put("effectiveness_status", "expired");
                expiredBasis.put("drift_alert", true);
                expiredBasis.put("drift_severity", "expired");
                expiredBasis.put("drift_message", "Legal basis expired on 2021-01-04");
                expiredBasis.put("is_partially_repealed", false);

                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("procedure_code", "2.002043");
                detail.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043");
                detail.put("has_drift_alert", true);
                detail.put("legal_basis_count", 1);
                detail.put("linked_legal_basis_count", 1);
                detail.put("legal_bases", List.of(expiredBasis));
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/procedures/3.000100".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("procedure_code", "3.000100");
                detail.put("source_url", "http://dichvucong.gov.vn/insecure");
                detail.put("has_drift_alert", false);
                detail.put("legal_basis_count", 1);
                detail.put("linked_legal_basis_count", 1);
                detail.put("legal_bases", List.of(Map.of(
                    "doc_number", "10/2023/ND-CP",
                    "doc_uri", "vn/nd/2023/10-2023-nd-cp",
                    "effectiveness_status", "effective",
                    "drift_alert", false
                )));
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/procedures/4.000000".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("procedure_code", "4.000000");
                detail.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000000");
                detail.put("has_drift_alert", false);
                detail.put("legal_basis_count", 0);
                detail.put("linked_legal_basis_count", 0);
                detail.put("legal_bases", List.of());
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/procedures/4.000001".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("procedure_code", "4.000001");
                detail.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000001");
                detail.put("has_drift_alert", false);
                detail.put("legal_basis_count", 2);
                detail.put("linked_legal_basis_count", 2);
                detail.put("legal_bases", List.of(Map.of(
                    "doc_number", "10/2023/ND-CP",
                    "doc_uri", "vn/nd/2023/10-2023-nd-cp",
                    "effectiveness_status", "effective",
                    "drift_alert", false
                )));
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/procedures/4.000002".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("procedure_code", "4.000002");
                detail.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000002");
                detail.put("has_drift_alert", false);
                detail.put("legal_basis_count", 1);
                detail.put("linked_legal_basis_count", 1);
                detail.put("legal_bases", List.of(Map.of(
                    "doc_number", "10/2023/ND-CP",
                    "doc_uri", "vn/nd/2023/10-2023-nd-cp",
                    "effectiveness_status", "amended",
                    "drift_alert", false
                )));
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/procedures/4.000003".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("procedure_code", "4.000003");
                detail.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000003");
                detail.put("has_drift_alert", false);
                detail.put("legal_basis_count", 1);
                detail.put("linked_legal_basis_count", 1);
                detail.put("legal_bases", List.of(Map.of(
                    "doc_number", "10/2023/ND-CP",
                    "doc_uri", "vn/nd/2023/10-2023-nd-cp",
                    "effectiveness_status", "future_unknown_status",
                    "drift_alert", false
                )));
                return MockResponse.json(200, detail);
            }
            if ("GET".equals(req.method) && "/v1/law/procedures/4.000004".equals(req.path)) {
                Map<String, Object> detail = new LinkedHashMap<>();
                detail.put("procedure_code", "4.000004");
                detail.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000004");
                detail.put("has_drift_alert", false);
                detail.put("legal_basis_count", 1);
                detail.put("linked_legal_basis_count", 1);
                detail.put("legal_bases", List.of(Map.of(
                    "doc_number", "01/VBHN-BTC",
                    "doc_uri", "vn/vbhn/2024/01-vbhn-btc",
                    "effectiveness_status", "effective",
                    "drift_alert", false
                )));
                return MockResponse.json(200, detail);
            }
            return MockResponse.json(404, Map.of("code", LawConstants.ERR_NOT_FOUND));
        };

        try (TestHarness harness = new TestHarness(clock, 4096, null, mockApi)) {
            LegalComplianceGuard guard = harness.guard;

            // Pre-HTTP ProcedureCodeOrSlug rejections must issue ZERO HTTP requests
            LegalComplianceGuard.ProcedureDriftAuditResult traversal = guard.auditProcedureLegalBasisDrift("../1.002044", null);
            assertFalse(traversal.allowed(), "Path traversal code must fail closed pre-HTTP");
            assertEquals("INVALID_PROCEDURE_CODE_OR_SLUG", traversal.errorCode(), "Expected INVALID_PROCEDURE_CODE_OR_SLUG");

            LegalComplianceGuard.ProcedureDriftAuditResult slash = guard.auditProcedureLegalBasisDrift("1.002044/extra", null);
            assertFalse(slash.allowed(), "Slash in procedure code must fail closed pre-HTTP");

            LegalComplianceGuard.ProcedureSearchResult badLevel = guard.searchProcedures(Map.of("level", "planet"));
            assertFalse(badLevel.allowed(), "Invalid procedure level must fail closed pre-HTTP");
            assertEquals("INVALID_PROCEDURE_LEVEL", badLevel.errorCode(), "Expected INVALID_PROCEDURE_LEVEL");

            assertEquals(0, httpHits.get(), "Pre-HTTP TTHC rejections must not send any HTTP request");

            // Clean procedure passes with verified DVCQG URL
            LegalComplianceGuard.ProcedureDriftAuditResult clean = guard.auditProcedureLegalBasisDrift("1.002044", "2026-12-23");
            assertTrue(clean.allowed(), "Clean procedure with verified DVCQG URL should pass");
            assertEquals("ALLOW_WITH_PORTAL_VERIFICATION", clean.decision(), "Expected ALLOW_WITH_PORTAL_VERIFICATION");
            assertTrue(clean.sourceUrlVerified(), "Canonical dichvucong.gov.vn URL must be verified");
            assertFalse(clean.hasDriftAlert(), "Clean procedure must not have drift alert");

            // Expired legal basis triggers fail-closed drift hold
            LegalComplianceGuard.ProcedureDriftAuditResult drifted = guard.auditProcedureLegalBasisDrift("2.002043", "2026-12-23");
            assertFalse(drifted.allowed(), "Drifted TTHC procedure must fail closed");
            assertEquals("HOLD_DRIFT_DETECTED", drifted.decision(), "Expected HOLD_DRIFT_DETECTED");
            assertEquals("TTHC_LEGAL_BASIS_DRIFT", drifted.errorCode(), "Expected TTHC_LEGAL_BASIS_DRIFT");
            assertTrue(drifted.hasDriftAlert(), "hasDriftAlert must be true");
            assertTrue(drifted.humanReviewRequired(), "humanReviewRequired must be true");
            assertEquals(1, drifted.driftAlerts().size(), "Expected 1 structured drift alert");
            assertEquals("expired", drifted.driftAlerts().get(0).driftSeverity(), "Expected expired drift severity");

            // Non-HTTPS dichvucong.gov.vn URL fails closed
            LegalComplianceGuard.ProcedureDriftAuditResult badUrl = guard.auditProcedureLegalBasisDrift("3.000100", null);
            assertFalse(badUrl.allowed(), "http:// dichvucong.gov.vn URL must fail closed");
            assertEquals("HOLD_UNVERIFIED_SOURCE", badUrl.decision(), "Expected HOLD_UNVERIFIED_SOURCE");
            assertFalse(badUrl.sourceUrlVerified(), "http:// URL must not be verified");
            assertEquals(null, badUrl.sourceUrl(), "Unverified URL must be stripped");

            // Empty legal_bases must fail closed (HOLD_NO_LEGAL_BASIS)
            LegalComplianceGuard.ProcedureDriftAuditResult emptyBases = guard.auditProcedureLegalBasisDrift("4.000000", null);
            assertFalse(emptyBases.allowed(), "Empty legal_bases must fail closed");
            assertEquals("HOLD_NO_LEGAL_BASIS", emptyBases.decision(), "Expected HOLD_NO_LEGAL_BASIS");
            assertTrue(emptyBases.humanReviewRequired(), "Empty legal_bases must require human review");

            // Fewer evaluated legal_bases than declared legal_basis_count must fail closed
            LegalComplianceGuard.ProcedureDriftAuditResult mismatchedCount = guard.auditProcedureLegalBasisDrift("4.000001", null);
            assertFalse(mismatchedCount.allowed(), "Mismatched legal_basis_count vs evaluated bases must fail closed");
            assertEquals("HOLD_UNLINKED_LEGAL_BASIS", mismatchedCount.decision(), "Expected HOLD_UNLINKED_LEGAL_BASIS");
            assertEquals(1, mismatchedCount.unlinkedLegalBasisCount(), "Expected 1 missing/unlinked legal basis");

            // Non-"effective" statuses ("amended" or unknown) fail closed even when drift_alert=false
            LegalComplianceGuard.ProcedureDriftAuditResult amendedBasis = guard.auditProcedureLegalBasisDrift("4.000002", null);
            assertFalse(amendedBasis.allowed(), "Amended legal basis must fail closed even when drift_alert=false");
            assertEquals("HOLD_DRIFT_DETECTED", amendedBasis.decision(), "Expected HOLD_DRIFT_DETECTED for amended status");

            LegalComplianceGuard.ProcedureDriftAuditResult unknownStatus = guard.auditProcedureLegalBasisDrift("4.000003", null);
            assertFalse(unknownStatus.allowed(), "Unrecognized effectiveness_status must fail closed");
            assertEquals("HOLD_DRIFT_DETECTED", unknownStatus.decision(), "Expected HOLD_DRIFT_DETECTED for unknown status");

            // VBHN-only legal_bases must fail closed (HOLD_CONSOLIDATED_BASIS_ONLY)
            LegalComplianceGuard.ProcedureDriftAuditResult vbhnOnly = guard.auditProcedureLegalBasisDrift("4.000004", null);
            assertFalse(vbhnOnly.allowed(), "VBHN-only TTHC legal_bases must fail closed");
            assertEquals("HOLD_CONSOLIDATED_BASIS_ONLY", vbhnOnly.decision(), "Expected HOLD_CONSOLIDATED_BASIS_ONLY");
            assertEquals("TTHC_CONSOLIDATED_VBHN_ONLY", vbhnOnly.errorCode(), "Expected TTHC_CONSOLIDATED_VBHN_ONLY");

            // Search sanitizes spoofed dichvucong.gov.vn.evil.com URL & aggregates drift
            LegalComplianceGuard.ProcedureSearchResult search = guard.searchProcedures(Map.of("q", "doanh nghiep", "level", "ministry"));
            assertTrue(search.allowed(), "Valid TTHC search should succeed");
            assertTrue(search.hasAnyDriftAlert(), "hasAnyDriftAlert must be true");
            assertEquals(1, search.unverifiedSourceUrlCount(), "Spoofed DVCQG domain must be blocked");
            assertEquals(null, search.items().get(1).get("source_url"), "Spoofed URL must be nulled");
        }
    }

    private static void testHealthAndMethodNotAllowed() throws Exception {
        Instant fixedNow = Instant.parse("2026-12-19T12:00:00Z");
        Clock clock = Clock.fixed(fixedNow, ZoneOffset.UTC);

        try (TestHarness harness = new TestHarness(clock, 4096, null, req -> MockResponse.json(200, Map.of()))) {
            HttpResponse<String> health = harness.get("/healthz");
            assertEquals(200, health.statusCode(), "GET /healthz should return 200");
            Map<String, Object> healthJson = Json.parseObject(health.body());
            assertEquals(Boolean.TRUE, healthJson.get("ok"), "healthz ok should be true");
            assertEquals(LawConstants.SDK_VERSION, healthJson.get("sdk_version"), "sdk_version should match LawConstants");

            HttpResponse<String> badMethod = harness.get("/webhooks/dos-law");
            assertEquals(405, badMethod.statusCode(), "GET /webhooks/dos-law must return 405");
        }
    }

    // -------------------------------------------------------------------------
    // Offline Loopback Harness & Assertions
    // -------------------------------------------------------------------------

    private record MockRequest(String method, String path, String body) {}

    private record MockResponse(int status, String body) {
        static MockResponse json(int status, Map<String, Object> payload) {
            return new MockResponse(status, Json.stringify(payload));
        }
    }

    private static final class TestHarness implements AutoCloseable {
        final HttpServer mockDosApi;
        final ExecutorService mockExecutor;
        final DemoHttpServer demoServer;
        final LegalComplianceGuard guard;
        final HttpClient httpClient;

        TestHarness(
            Clock clock,
            int maxBodyBytes,
            DosLawWebhookVerifier.EventHandler handler,
            Function<MockRequest, MockResponse> apiResponder
        ) throws IOException {
            this.mockDosApi = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            this.mockExecutor = Executors.newFixedThreadPool(2, r -> {
                Thread t = new Thread(r, "dos-law-mock-api");
                t.setDaemon(true);
                return t;
            });
            this.mockDosApi.setExecutor(this.mockExecutor);
            this.mockDosApi.createContext("/", exchange -> handleMockApi(exchange, apiResponder));
            this.mockDosApi.start();

            int mockPort = this.mockDosApi.getAddress().getPort();
            DosLawClient client = DosLawClient.builder(TEST_API_KEY)
                .baseUrl("http://127.0.0.1:" + mockPort + "/v1/law")
                .maxRetries(0)
                .timeout(Duration.ofSeconds(5))
                .build();

            WebhookReplayCache cache = new WebhookReplayCache(1000, Duration.ofMinutes(10), clock);
            DosLawWebhookVerifier verifier = new DosLawWebhookVerifier(
                TEST_SECRET, cache, WebhookVerifier.DEFAULT_TOLERANCE, maxBodyBytes, clock
            );
            this.guard = new LegalComplianceGuard(client);
            this.demoServer = new DemoHttpServer("127.0.0.1", 0, verifier, guard, handler);
            this.demoServer.start();
            this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        }

        HttpResponse<String> get(String path) throws Exception {
            HttpRequest req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + demoServer.getPort() + path))
                .GET()
                .timeout(Duration.ofSeconds(5))
                .build();
            return httpClient.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        HttpResponse<String> post(String path, String body, Map<String, String> headers) throws Exception {
            HttpRequest.Builder builder = HttpRequest.newBuilder(
                URI.create("http://127.0.0.1:" + demoServer.getPort() + path)
            )
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                .header("Content-Type", "application/json")
                .timeout(Duration.ofSeconds(5));
            for (Map.Entry<String, String> h : headers.entrySet()) {
                builder.header(h.getKey(), h.getValue());
            }
            return httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        private static void handleMockApi(
            HttpExchange exchange,
            Function<MockRequest, MockResponse> responder
        ) throws IOException {
            try {
                byte[] reqBytes = exchange.getRequestBody().readAllBytes();
                String reqBody = new String(reqBytes, StandardCharsets.UTF_8);
                MockResponse resp = responder.apply(
                    new MockRequest(exchange.getRequestMethod(), exchange.getRequestURI().getPath(), reqBody)
                );
                byte[] respBytes = resp.body().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
                exchange.sendResponseHeaders(resp.status(), respBytes.length);
                try (OutputStream os = exchange.getResponseBody()) {
                    os.write(respBytes);
                }
            } finally {
                exchange.close();
            }
        }

        @Override
        public void close() {
            demoServer.stop();
            mockDosApi.stop(0);
            mockExecutor.shutdownNow();
        }
    }

    private static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advance(Duration delta) {
            this.current = this.current.plus(delta);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }

    @FunctionalInterface
    private interface ThrowingRunnable {
        void run() throws Exception;
    }

    private static void runTest(String name, ThrowingRunnable test) {
        try {
            test.run();
            passed++;
            System.out.println("  [PASS] " + name);
        } catch (Throwable ex) {
            failed++;
            System.err.println("  [FAIL] " + name + " -> " + ex.getMessage());
            ex.printStackTrace(System.err);
        }
    }

    private static void assertTrue(boolean condition, String message) {
        if (!condition) {
            throw new AssertionError(message);
        }
    }

    private static void assertFalse(boolean condition, String message) {
        if (condition) {
            throw new AssertionError(message);
        }
    }

    private static void assertEquals(Object expected, Object actual, String message) {
        if ((expected == null && actual != null) || (expected != null && !expected.equals(actual))) {
            throw new AssertionError(message + " (expected=" + expected + ", actual=" + actual + ")");
        }
    }
}
