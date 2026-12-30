package ai.dos.law.tests;

import ai.dos.law.CanonicalUri;
import ai.dos.law.DosLawClient;
import ai.dos.law.DosLawException;
import ai.dos.law.DosLawMcpClient;
import ai.dos.law.Json;
import ai.dos.law.LawConstants;
import ai.dos.law.TaxCode;
import ai.dos.law.WebhookVerifier;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Zero-Maven, zero-dependency test runner for {@code ai.dos:dos-law} using JDK 17's
 * {@link com.sun.net.httpserver.HttpServer} for loopback E2E tests of all 27 REST v1
 * operations, all 14 MCP tools, 23 Canonical URI vectors, TaxCode, Json, and HMAC-SHA256 webhooks.
 */
public final class TestRunner {

    private static int passed = 0;
    private static int failed = 0;
    private static final List<String> failures = new ArrayList<>();

    public static void main(String[] args) throws Exception {
        run("LawConstants", TestRunner::testConstants);
        run("Json RFC 8259", TestRunner::testJson);
        run("CanonicalUri 23 golden vectors", TestRunner::testCanonicalUri);
        run("TaxCode strict ASCII", TestRunner::testTaxCode);
        run("WebhookVerifier HMAC-SHA256", TestRunner::testWebhookVerifier);
        run("DosLawClient security guards", TestRunner::testClientGuards);
        run("DosLawClient 29 REST v1 ops E2E", TestRunner::testRestClientE2e);
        run("DosLawClient retry & error handling", TestRunner::testRestRetryAndErrors);
        run("DosLawMcpClient 16 MCP tools + SSE E2E", TestRunner::testMcpClientE2e);
        run("Official Legal Templates REST, MCP & validation", TestRunner::testTemplatesRestMcpAndValidation);
        run("Catalog q search param & degraded flag parity", TestRunner::testCatalogQueryAndDegradedFlag);
        run("HS Code & FTA Tariff REST, MCP & validation", TestRunner::testHsTariffRestMcpAndValidation);
        run("Administrative Procedures (TTHC) REST, MCP & validation", TestRunner::testProceduresRestMcpAndValidation);

        System.out.println("========================================");
        System.out.println("dos-law-java TestRunner: " + passed + " passed, " + failed + " failed");
        if (failed > 0) {
            for (String f : failures) {
                System.err.println("  FAIL: " + f);
            }
            System.exit(1);
        }
    }

    @FunctionalInterface
    private interface TestCase {
        void execute() throws Exception;
    }

    private static void run(String name, TestCase tc) {
        try {
            tc.execute();
            passed++;
            System.out.println("  PASS: " + name);
        } catch (Throwable t) {
            failed++;
            failures.add(name + " -> " + t.getClass().getSimpleName() + ": " + t.getMessage());
            t.printStackTrace(System.err);
        }
    }

    private static void assertTrue(boolean cond, String msg) {
        if (!cond) {
            throw new AssertionError(msg);
        }
    }

    private static void assertEquals(Object expected, Object actual, String msg) {
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(msg + " (expected=" + expected + ", actual=" + actual + ")");
        }
    }

    private static void assertThrows(Class<? extends Throwable> exType, Runnable r, String msg) {
        try {
            r.run();
        } catch (Throwable t) {
            if (exType.isInstance(t)) {
                return;
            }
            throw new AssertionError(msg + " (expected " + exType.getSimpleName() + ", got " + t + ")", t);
        }
        throw new AssertionError(msg + " (did not throw " + exType.getSimpleName() + ")");
    }

    // -------------------------------------------------------------------------
    // 1. LawConstants
    // -------------------------------------------------------------------------

    private static void testConstants() {
        assertEquals("0.56.0", LawConstants.SDK_VERSION, "SDK_VERSION");
        assertEquals("https://api.dos.ai/v1/law", LawConstants.DEFAULT_BASE_URL, "DEFAULT_BASE_URL");
        assertEquals("https://api.dos.ai/mcp/law", LawConstants.DEFAULT_MCP_URL, "DEFAULT_MCP_URL");
        assertEquals("2025-03-26", LawConstants.MCP_PROTOCOL_VERSION, "MCP_PROTOCOL_VERSION");
        assertEquals(64, LawConstants.VIETNAM_PROVINCE_CODES.size(), "64 canonical Vietnam province codes");
        assertEquals("ha-noi", LawConstants.VIETNAM_PROVINCE_CODES.get(0), "first province");
        assertEquals("ha-tay", LawConstants.VIETNAM_PROVINCE_CODES.get(63), "last province");
        assertEquals(13, LawConstants.LAW_ERROR_CODES.size(), "13 error codes");
        assertTrue(LawConstants.LAW_ERROR_CODES.contains("AI_DISABLED"), "AI_DISABLED included");
        assertEquals(15, LawConstants.DOC_TYPES.size(), "15 doc types");
        assertEquals(28, LawConstants.CATALOG_DOC_TYPE_INPUTS.size(), "28 catalog doc type inputs");
        assertEquals(160, LawConstants.CATALOG_QUERY_MAX_LENGTH, "CATALOG_QUERY_MAX_LENGTH");
        assertEquals(22, LawConstants.CANONICAL_MCP_TOOLS.size(), "22 MCP tools");
        assertEquals("search_laws", LawConstants.CANONICAL_MCP_TOOLS.get(0), "first MCP tool");
        assertEquals("search_precedents", LawConstants.CANONICAL_MCP_TOOLS.get(12), "13th MCP tool");
        assertEquals("get_precedent", LawConstants.CANONICAL_MCP_TOOLS.get(13), "14th MCP tool");
        assertEquals("search_templates", LawConstants.CANONICAL_MCP_TOOLS.get(14), "15th MCP tool");
        assertEquals("get_template", LawConstants.CANONICAL_MCP_TOOLS.get(15), "16th MCP tool");
        assertEquals("check_invoice_vendor_risk", LawConstants.CANONICAL_MCP_TOOLS.get(17), "18th MCP tool");
        assertEquals("search_hs_codes", LawConstants.CANONICAL_MCP_TOOLS.get(18), "19th MCP tool");
        assertEquals("get_hs_tariff", LawConstants.CANONICAL_MCP_TOOLS.get(19), "20th MCP tool");
        assertEquals("search_procedures", LawConstants.CANONICAL_MCP_TOOLS.get(20), "21st MCP tool");
        assertEquals("get_procedure", LawConstants.CANONICAL_MCP_TOOLS.get(21), "last MCP tool");
        assertEquals(
            List.of("mapped_obligations", "unmapped_text_change", "no_change"),
            LawConstants.REGULATORY_IMPACT_BASES,
            "REGULATORY_IMPACT_BASES"
        );
        assertEquals(3, LawConstants.REGULATORY_IMPACT_BASIS_SET.size(), "REGULATORY_IMPACT_BASIS_SET size");
        assertEquals("https://anle.toaan.gov.vn/", LawConstants.ANLE_SOURCE_URL_PREFIX, "ANLE_SOURCE_URL_PREFIX");
        assertEquals(
            List.of("active", "superseded", "revoked"),
            LawConstants.CASE_LAW_STATUSES,
            "CASE_LAW_STATUSES"
        );
        assertEquals(
            List.of(
                "dan-su",
                "hinh-su",
                "hanh-chinh",
                "kinh-doanh-thuong-mai",
                "lao-dong",
                "hon-nhan-gia-dinh",
                "dat-dai",
                "thue-tai-chinh",
                "khac"
            ),
            LawConstants.CASE_LAW_DOMAINS,
            "CASE_LAW_DOMAINS"
        );
        assertEquals(3, LawConstants.CASE_LAW_STATUS_SET.size(), "CASE_LAW_STATUS_SET size");
        assertEquals(9, LawConstants.CASE_LAW_DOMAIN_SET.size(), "CASE_LAW_DOMAIN_SET size");
    }

    // -------------------------------------------------------------------------
    // 2. Json RFC 8259
    // -------------------------------------------------------------------------

    private static void testJson() {
        String sample = "{\"vi\":\"H\\u00f3a \\u0111\\u01a1n \\u0111i\\u1ec7n t\\u1eed\","
            + "\"emoji\":\"\\uD83D\\uDE80\","
            + "\"int\":42,\"neg\":-100,\"float\":3.14e2,"
            + "\"ok\":true,\"no\":false,\"nil\":null,\"arr\":[1,\"a\",{\"k\":[]}]}";
        Map<String, Object> parsed = Json.parseObject(sample);
        assertEquals("H\u00f3a \u0111\u01a1n \u0111i\u1ec7n t\u1eed", parsed.get("vi"), "Vietnamese unicode escapes");
        assertEquals("\uD83D\uDE80", parsed.get("emoji"), "UTF-16 surrogate pair");
        assertEquals(42L, parsed.get("int"), "int");
        assertEquals(-100L, parsed.get("neg"), "neg");
        assertEquals(314.0, parsed.get("float"), "float");
        assertEquals(Boolean.TRUE, parsed.get("ok"), "true");
        assertEquals(Boolean.FALSE, parsed.get("no"), "false");
        assertEquals(null, parsed.get("nil"), "null");
        assertEquals(3, Json.asArray(parsed.get("arr")).size(), "array size");

        String roundTrip = Json.stringify(parsed);
        assertEquals(parsed, Json.parseObject(roundTrip), "JSON round-trip equality");

        // Strict RFC 8259 rejections
        assertThrows(IllegalArgumentException.class, () -> Json.parse("01"), "leading zero");
        assertThrows(IllegalArgumentException.class, () -> Json.parse("{\"a\":1} trailing"), "trailing garbage");
        assertThrows(IllegalArgumentException.class, () -> Json.parse("\"raw\nnewline\""), "unescaped newline");
        assertThrows(IllegalArgumentException.class, () -> Json.parse("\"\\uD83D\""), "unpaired high surrogate");
        assertThrows(IllegalArgumentException.class, () -> Json.stringify(Double.NaN), "NaN stringify");
    }

    // -------------------------------------------------------------------------
    // 3. CanonicalUri (all 23 golden vectors from scripts/run-conformance.mjs)
    // -------------------------------------------------------------------------

    private static void testCanonicalUri() {
        record Vec(String uri, boolean validCanonical, boolean validDoc, String nodeType) {
        }

        List<Vec> vectors = List.of(
            new Vec("vn/luat/2019/38-2019-qh14", true, true, "document"),
            new Vec("vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a", true, false, "point"),
            new Vec("vn/nd/2020/123-nd-cp/part-1/ch-2/sec-1/art-15", true, false, "article"),
            new Vec("vn/tt/2021/78-2021-tt-btc/app-1", true, false, "appendix"),
            new Vec("vn/luat/2019/38-2019-qh14/art-10a/cl-2", true, false, "clause"),
            new Vec("vn/nq/2025/01-2025-nq-hdnd", true, true, "document"),
            new Vec("vn/hp/2013/hien-phap-2013", true, true, "document"),
            new Vec("", false, false, null),
            new Vec("vn/nd", false, false, null),
            new Vec("us/nd/2020/123-nd-cp", false, false, null),
            new Vec("vn/unknown/2020/123-nd-cp", false, false, null),
            new Vec("vn/nd/1899/123-nd-cp", false, false, null),
            new Vec("vn/nd/2200/123-nd-cp", false, false, null),
            new Vec("vn/ND/2020/123-nd-cp", false, false, null),
            new Vec("vn/nd/2020/123-nd-cp/cl-2/art-10", false, false, null),
            new Vec("vn/nd/2020/123-nd-cp/part-1/app-1", false, false, null),
            new Vec("vn/nd/2020/123-nd-cp/art-1/art-2", false, false, null),
            new Vec(" vn/nd/2020/123-nd-cp", false, false, null),
            new Vec("vn/nd/2020/../123-nd-cp", false, false, null),
            new Vec("vn/nd/2020//123-nd-cp", false, false, null),
            new Vec("vn/nd/2020\\123-nd-cp", false, false, null),
            new Vec("vn/nd/2020/" + "a".repeat(65), false, false, null),
            new Vec("vn/nd/2020/123-nd-cp/art-" + "a".repeat(250), false, false, null)
        );
        assertEquals(23, vectors.size(), "must test all 23 golden vectors");

        for (Vec v : vectors) {
            assertEquals(v.validCanonical(), CanonicalUri.isValidCanonicalUri(v.uri()), "isValid: " + v.uri());
            assertEquals(v.validDoc(), CanonicalUri.isValidDocumentUri(v.uri()), "isValidDoc: " + v.uri());
            CanonicalUri.ParsedCanonicalUri p = CanonicalUri.parse(v.uri());
            if (v.validCanonical()) {
                assertTrue(p != null, "parsed non-null: " + v.uri());
                assertEquals(v.nodeType(), p.nodeType(), "nodeType: " + v.uri());
                assertEquals(p.docUri(), CanonicalUri.extractDocumentUri(v.uri()), "extractDocUri");
            } else {
                assertEquals(null, p, "parsed null: " + v.uri());
            }
        }

        assertEquals("123-2020-nd-cp", CanonicalUri.normalizeDocNumber("123/2020/N\u0110-CP"), "normalizeDocNumber");
        assertEquals("vn/nd/2020/123-nd-cp", CanonicalUri.buildDocumentUri("ND", 2020, "123-nd-cp"), "buildDocumentUri");
        assertEquals(
            "vn/nd/2020/123-nd-cp/art-10/cl-2",
            CanonicalUri.buildNodeUri("vn/nd/2020/123-nd-cp", List.of(
                new CanonicalUri.StructuralSegment("art", "10"),
                new CanonicalUri.StructuralSegment("cl", "2")
            )),
            "buildNodeUri"
        );

        // Golden VBHN consolidated legal document reference vectors (#11148)
        record VbhnVec(String docUri, String docNumber, boolean expected, String label) {
        }
        List<VbhnVec> vbhnVectors = List.of(
            new VbhnVec("vn/vbhn/2026/03-vbhn-btc", null, true, "canonical vbhn doc URI"),
            new VbhnVec("vn/vbhn/2026/03-vbhn-btc/art-4", null, true, "canonical vbhn node URI"),
            new VbhnVec("VN/VBHN/2026/03-VBHN-BTC", null, true, "uppercase vbhn URI prefix"),
            new VbhnVec("  vn/vbhn/2026/03-vbhn-btc  ", null, true, "trimmed vbhn URI"),
            new VbhnVec("vn/nd/2025/181-nd-cp", "03/VBHN-BTC", true, "non-vbhn URI with VBHN doc number"),
            new VbhnVec("not-a-uri", "03/VBHN-BTC", true, "malformed URI falls back to doc number"),
            new VbhnVec(null, "03/VBHN-BTC", true, "slash-hyphen VBHN doc number"),
            new VbhnVec(null, "VBHN", true, "bare uppercase VBHN"),
            new VbhnVec(null, "vbhn", true, "bare lowercase vbhn"),
            new VbhnVec(null, "03 VBHN BTC", true, "space-delimited VBHN"),
            new VbhnVec(null, "03\u00A0VBHN\u00A0BTC", true, "NBSP-delimited VBHN"),
            new VbhnVec(null, "12-vbhn-2026", true, "hyphen-delimited vbhn"),
            new VbhnVec(null, "VBHN/03", true, "leading VBHN slash"),
            new VbhnVec(null, "03/vbhn", true, "trailing vbhn slash"),
            new VbhnVec("vn/nd/2026/144-nd-cp", "144/2026/N\u0110-CP", false, "operative amending decree"),
            new VbhnVec("vn/nd/2026/144-nd-cp", null, false, "non-vbhn URI only"),
            new VbhnVec(null, "03/VBHN2026-BTC", false, "vbhn attached to digits"),
            new VbhnVec(null, "myvbhn", false, "vbhn substring inside word"),
            new VbhnVec(null, "03_VBHN_BTC", false, "underscore-delimited VBHN"),
            new VbhnVec(null, null, false, "both null"),
            new VbhnVec("   ", "   ", false, "both whitespace")
        );
        for (VbhnVec v : vbhnVectors) {
            assertEquals(
                v.expected(),
                CanonicalUri.isConsolidatedLegalDocRef(v.docUri(), v.docNumber()),
                "isConsolidatedLegalDocRef: " + v.label()
            );
        }

        // Golden Supreme Court Precedent (Án lệ) slug validator vectors (#11206)
        assertTrue(CanonicalUri.isValidCaseLawSlug("an-le-so-01-2016-al"), "valid slug");
        assertTrue(CanonicalUri.isValidCaseLawSlug("  an-le-so-01-2016-al  "), "trimmed valid slug");
        assertTrue(CanonicalUri.isValidCaseLawSlug("a"), "1-char slug");
        assertTrue(CanonicalUri.isValidCaseLawSlug("a".repeat(160)), "160-char slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug(null), "null slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug(""), "empty slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("   "), "blank slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("a".repeat(161)), "161-char slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("An-Le-01"), "uppercase slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("an_le_01"), "underscore slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("-an-le-01"), "leading hyphen slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("an-le-01-"), "trailing hyphen slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("an--le-01"), "double hyphen slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("an-le/01"), "slash in slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("\u00e1n-l\u1ec7-01"), "non-ASCII slug");
        assertTrue(!CanonicalUri.isValidCaseLawSlug("an-le\n01"), "newline in slug");
    }

    // -------------------------------------------------------------------------
    // 4. TaxCode strict ASCII
    // -------------------------------------------------------------------------

    private static void testTaxCode() {
        assertTrue(TaxCode.isValid("0101234567"), "10-digit MST");
        assertTrue(TaxCode.isValid("0101234567-001"), "10-3 branch MST");
        assertTrue(TaxCode.isValid("079090001234"), "12-digit CCCD HKD");
        assertEquals("enterprise", TaxCode.classifyKind("0101234567"), "enterprise");
        assertEquals("branch", TaxCode.classifyKind("0101234567-001"), "branch");
        assertEquals("household", TaxCode.classifyKind("079090001234"), "household");

        for (String bad : List.of(
            "",
            "010123456",
            "01012345678",
            "0101234567-01",
            "0101234567\n",
            " 0101234567",
            "01012345\u0666\u0667",
            "01012345\uff16\uff17",
            "010123456A"
        )) {
            assertTrue(!TaxCode.isValid(bad), "must reject: " + bad);
            assertThrows(IllegalArgumentException.class, () -> TaxCode.classifyKind(bad), "classifyKind rejects: " + bad);
        }
    }

    // -------------------------------------------------------------------------
    // 5. WebhookVerifier HMAC-SHA256
    // -------------------------------------------------------------------------

    private static void testWebhookVerifier() {
        String secret = "whsec_test_secret_1234567890";
        long ts = 1765500000L;
        String deliveryId = "01950000-0000-7000-8000-000000000099";
        byte[] body = "{\"event_type\":\"legal.document.amended\",\"delivery_id\":\"01950000-0000-7000-8000-000000000099\"}"
            .getBytes(StandardCharsets.UTF_8);

        WebhookVerifier.SignedPayload signed = WebhookVerifier.signPayload(secret, body, ts, deliveryId);
        assertTrue(signed.signature().startsWith("v1=") && signed.signature().length() == 67, "v1=<64-hex>");

        // Case-insensitive headers verification
        Map<String, String> lowerHeaders = new LinkedHashMap<>();
        for (Map.Entry<String, String> e : signed.headers().entrySet()) {
            lowerHeaders.put(e.getKey().toLowerCase(), e.getValue());
        }
        WebhookVerifier.VerificationResult ok = WebhookVerifier.verifySignature(
            secret, body, lowerHeaders, null, Instant.ofEpochSecond(ts + 10));
        assertTrue(ok.valid(), "case-insensitive verify must pass");
        assertEquals(deliveryId, ok.deliveryId(), "deliveryId");

        // Replay past & future
        WebhookVerifier.VerificationResult past = WebhookVerifier.verifySignature(
            secret, body, signed.headers(), null, Instant.ofEpochSecond(ts + 301));
        assertTrue(!past.valid() && LawConstants.ERR_WEBHOOK_REPLAY_EXPIRED.equals(past.code()), "past replay");

        WebhookVerifier.VerificationResult future = WebhookVerifier.verifySignature(
            secret, body, signed.headers(), null, Instant.ofEpochSecond(ts - 301));
        assertTrue(!future.valid() && LawConstants.ERR_WEBHOOK_REPLAY_EXPIRED.equals(future.code()), "future replay");

        // Wrong secret & tampered body
        WebhookVerifier.VerificationResult badSecret = WebhookVerifier.verifySignature(
            secret + "x", body, signed.headers(), null, Instant.ofEpochSecond(ts));
        assertTrue(!badSecret.valid() && LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID.equals(badSecret.code()), "bad secret");

        // Duplicate headers (entries & comma-concatenated)
        List<Map.Entry<String, String>> dup = new ArrayList<>(signed.headers().entrySet());
        dup.add(Map.entry("x-dos-legal-timestamp", Long.toString(ts)));
        WebhookVerifier.VerificationResult dupRes = WebhookVerifier.verifySignatureEntries(
            secret, body, dup, null, Instant.ofEpochSecond(ts));
        assertTrue(!dupRes.valid() && LawConstants.ERR_WEBHOOK_SIGNATURE_INVALID.equals(dupRes.code()), "duplicate header");

        Map<String, String> commaHeader = new LinkedHashMap<>(signed.headers());
        commaHeader.put(WebhookVerifier.HEADER_SIGNATURE, signed.signature() + ", " + signed.signature());
        WebhookVerifier.VerificationResult commaRes = WebhookVerifier.verifySignature(
            secret, body, commaHeader, null, Instant.ofEpochSecond(ts));
        assertTrue(!commaRes.valid(), "comma duplicate header rejected");

        // assertValidSignature throws DosLawException
        assertThrows(DosLawException.class, () ->
            WebhookVerifier.assertValidSignature(secret + "x", body, signed.headers(), null, Instant.ofEpochSecond(ts)),
            "assertValidSignature throws DosLawException");

        Map<String, Object> ev = WebhookVerifier.parseWebhookEvent(body);
        assertEquals("legal.document.amended", ev.get("event_type"), "parseWebhookEvent");
    }

    // -------------------------------------------------------------------------
    // 6. Client Security Guards
    // -------------------------------------------------------------------------

    private static void testClientGuards() {
        // Non-loopback HTTP rejected
        assertThrows(IllegalArgumentException.class, () ->
            DosLawClient.builder("dos_sk_test").baseUrl("http://api.dos.ai/v1/law").build(),
            "non-loopback http rejected");

        // Blank API key rejected
        assertThrows(IllegalArgumentException.class, () ->
            DosLawClient.builder("   ").build(),
            "blank apiKey rejected");

        DosLawClient client = DosLawClient.builder("dos_sk_test")
            .baseUrl("http://127.0.0.1:9999/v1/law")
            .build();

        // tenant_org_id rejected (top-level & nested)
        assertThrows(IllegalArgumentException.class, () ->
            client.searchLaws(Map.of("query", "tax", "tenant_org_id", "org-123")),
            "top-level tenant_org_id rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.checkObligations(Map.of("entity_profile", Map.of("entity_type", "sme", "tenant_org_id", "org-123"), "period_ym", "2026-07")),
            "nested tenant_org_id rejected");

        // non-HTTPS webhook_url rejected
        assertThrows(IllegalArgumentException.class, () ->
            client.subscribeChanges(Map.of("domains", List.of("tax"), "webhook_url", "http://example.com/hook")),
            "http webhook_url rejected");

        // scope=central + province rejected
        assertThrows(IllegalArgumentException.class, () ->
            client.browseCatalog(Map.of("scope", "central", "province", "ha-noi")),
            "scope=central + province rejected");

        // Invalid tax_code rejected before network
        assertThrows(IllegalArgumentException.class, () ->
            client.checkBusinessRisk("01012345\uff16\uff17"),
            "fullwidth tax_code rejected");

        // Case-law client-side validation guards
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("q", "a".repeat(301))),
            "case-law q > 300 rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("domain", "unknown-domain")),
            "case-law invalid domain rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("status", "archived")),
            "case-law invalid status rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("year", 1999)),
            "case-law year < 2000 rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("year", 2101)),
            "case-law year > 2100 rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("doc_uri", "vn/bl/2015/100-2015-qh13/art-123")),
            "case-law node URI rejected for doc_uri");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("page", 0)),
            "case-law page < 1 rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("page", 201)),
            "case-law page > 200 rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("limit", 0)),
            "case-law limit < 1 rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.searchCaseLawPrecedents(Map.of("limit", 51)),
            "case-law limit > 50 rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.getCaseLawPrecedent("Invalid_Slug!"),
            "case-law invalid slug rejected");
        assertThrows(IllegalArgumentException.class, () ->
            client.getCaseLawPrecedent(null),
            "case-law null slug rejected");
    }

    // -------------------------------------------------------------------------
    // 7. DosLawClient All 27 REST v1 Operations Loopback E2E
    // -------------------------------------------------------------------------

    private static void testRestClientE2e() throws Exception {
        List<String> serverSeen = Collections.synchronizedList(new ArrayList<>());
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/law", ex -> {
            String method = ex.getRequestMethod();
            String path = ex.getRequestURI().getPath();
            String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            serverSeen.add(method + " " + path);

            if ("/v1/law/risk/lookup".equals(path)) {
                if (!"POST".equals(method) || !body.contains("\"tax_code\"")) {
                    sendJson(ex, 400, "{\"error\":{\"code\":\"INVALID_REQUEST\",\"message\":\"must be POST JSON\"}}");
                    return;
                }
            }

            if ("GET".equals(method) && "/v1/law/annotations".equals(path)) {
                sendJson(ex, 200, "[{\"id\":\"ann-1\",\"kind\":\"bookmark\",\"node_uri\":\"vn/nd/2020/123-nd-cp/art-10\"}]");
                return;
            }
            if ("POST".equals(method) && "/v1/law/compliance/impact".equals(path)) {
                sendJson(ex, 200, "{\"ok\":true,\"target_uri\":\"vn/nd/2025/181-nd-cp\",\"impact_level\":\"low\","
                    + "\"impact_basis\":\"unmapped_text_change\",\"human_review_required\":true,"
                    + "\"diff_summary\":{\"node_uri\":\"vn/nd/2025/181-nd-cp\",\"changed\":true,"
                    + "\"operative_amending_acts\":[{\"doc_uri\":\"vn/nd/2026/144-nd-cp\",\"doc_number\":\"144/2026/N\\u0110-CP\","
                    + "\"effective_date\":\"2026-06-20\",\"relation_type\":\"amends\","
                    + "\"affected_node_uris\":[\"vn/nd/2025/181-nd-cp/art-4\"]}],"
                    + "\"consolidated_source_doc_number\":\"03/VBHN-BTC\","
                    + "\"consolidated_source_doc_uri\":\"vn/vbhn/2026/03-vbhn-btc\","
                    + "\"consolidated_source_effective_date\":\"2026-11-26\"}}");
                return;
            }
            sendJson(ex, 200, "{\"ok\":true,\"method\":\"" + method + "\",\"path\":\"" + path + "\",\"deleted\":true}");
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/law";
            DosLawClient c = DosLawClient.builder("dos_sk_e2e").baseUrl(baseUrl).maxRetries(0).build();

            c.browseCatalog(Map.of("domain", "tax", "province", "ho-chi-minh"));
            c.searchLaws(Map.of("query", "hoa don dien tu"));
            c.getArticle("vn/nd/2020/123-nd-cp/art-10/cl-2", "2025-12-31");
            c.getLawAsOf("vn/nd/2020/123-nd-cp", "2025-12-31", "vi");
            c.checkEffectiveness("vn/nd/2020/123-nd-cp/art-10", "2025-12-31");
            c.compareVersions("vn/nd/2020/123-nd-cp/art-10", "2025-01-01", "2026-07-01");
            c.getRelatedLaws(Map.of("doc_uri", "vn/nd/2020/123-nd-cp", "depth", 2));
            c.getRecentChanges(Map.of("since_date", "2026-01-01"));
            c.getWikiTopic(Map.of("slug_or_query", "hoa-don-dien-tu"));
            c.getWikiTopicBySlug("hoa-don-dien-tu", true);
            c.verifyCitation(Map.of("claim_text", "claim", "cited_doc_number", "123/2020/ND-CP"));
            c.checkObligations(Map.of("entity_profile", Map.of("entity_type", "sme"), "period_ym", "2026-07"));
            Map<String, Object> impact = c.assessRegulatoryImpact(Map.of("node_uri", "vn/nd/2020/123-nd-cp/art-10", "date_a", "2025-01-01", "date_b", "2026-07-01", "entity_profile", Map.of("entity_type", "sme")));
            assertEquals("unmapped_text_change", impact.get("impact_basis"), "assessRegulatoryImpact impact_basis");
            Map<String, Object> diffSummary = Json.asObject(impact.get("diff_summary"));
            assertTrue(diffSummary != null, "diff_summary present");
            assertEquals("03/VBHN-BTC", diffSummary.get("consolidated_source_doc_number"), "consolidated_source_doc_number");
            assertEquals("vn/vbhn/2026/03-vbhn-btc", diffSummary.get("consolidated_source_doc_uri"), "consolidated_source_doc_uri");
            assertEquals("2026-11-26", diffSummary.get("consolidated_source_effective_date"), "consolidated_source_effective_date");
            List<Object> acts = Json.asArray(diffSummary.get("operative_amending_acts"));
            assertEquals(1, acts.size(), "operative_amending_acts count");
            assertEquals("vn/nd/2026/144-nd-cp", Json.asObject(acts.get(0)).get("doc_uri"), "operative act doc_uri");
            c.subscribeChanges(Map.of("domains", List.of("tax"), "webhook_url", "https://example.com/hook"));
            c.listWatchSubscriptions();
            c.deleteWatchSubscription("01950000-0000-7000-8000-000000000010");
            c.getEntitlements();
            c.checkBusinessRisk("0101234567");
            c.checkInvoiceVendorRisk(Map.of("tax_code", "0101234567", "invoice_date", "2025-08-15"));
            c.listMstWatchlist(Map.of("limit", 10, "offset", 0));
            c.addMstWatchlist(Map.of("items", List.of(Map.of("tax_code", "0101234567"))));
            c.deleteMstWatchlistItem("01950000-0000-7000-8000-000000000030");
            c.createBusinessRiskCorrection(Map.of("tax_code", "0101234567", "evidence_note", "Restored"));
            c.submitFeedback(Map.of("category", "text_error", "summary", "Typo"));
            List<Object> anns = c.listAnnotations();
            assertEquals(1, anns.size(), "listAnnotations count");
            c.createAnnotation(Map.of("kind", "bookmark", "node_uri", "vn/nd/2020/123-nd-cp/art-10"));
            c.deleteAnnotation("01950000-0000-7000-8000-000000000020");
            c.searchCaseLawPrecedents(Map.of(
                "q", "  giết người  ",
                "domain", "hinh-su",
                "status", "active",
                "year", 2016,
                "doc_uri", "vn/bl/2015/100-2015-qh13",
                "page", 1,
                "limit", 20
            ));
            c.getCaseLawPrecedent("  an-le-so-01-2016-al  ");

            assertEquals(29, serverSeen.size(), "all 29 REST v1 routes hit");
            assertTrue(serverSeen.contains("POST /v1/law/risk/lookup"), "checkBusinessRisk used POST /risk/lookup");
            assertTrue(serverSeen.contains("GET /v1/law/case-law"), "searchCaseLawPrecedents used GET /case-law");
            assertTrue(serverSeen.contains("GET /v1/law/case-law/an-le-so-01-2016-al"), "getCaseLawPrecedent used GET /case-law/{slug}");
        } finally {
            server.stop(0);
        }
    }

    // -------------------------------------------------------------------------
    // 8. Retry & Structured Error Handling
    // -------------------------------------------------------------------------

    private static void testRestRetryAndErrors() throws Exception {
        AtomicInteger hits = new AtomicInteger(0);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/law/entitlements", ex -> {
            if (hits.incrementAndGet() == 1) {
                ex.getResponseHeaders().add("Retry-After", "0");
                sendJson(ex, 429, "{\"error\":{\"code\":\"RATE_LIMITED\",\"message\":\"slow down\"}}");
            } else {
                sendJson(ex, 200, "{\"tier\":\"pro\"}");
            }
        });
        server.createContext("/v1/law/feedback", ex -> {
            ex.getResponseHeaders().add("X-Request-Id", "req-err-123");
            sendJson(ex, 401, "{\"error\":{\"code\":\"UNAUTHORIZED\",\"message\":\"bad key\"}}");
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/law";
            DosLawClient c = DosLawClient.builder("dos_sk_e2e")
                .baseUrl(baseUrl)
                .maxRetries(2)
                .retryBaseDelay(Duration.ofMillis(1))
                .build();

            Map<String, Object> ent = c.getEntitlements();
            assertEquals("pro", ent.get("tier"), "retried GET succeeded");
            assertEquals(2, hits.get(), "exactly 2 attempts on 429 retry");

            try {
                c.submitFeedback(Map.of("category", "text_error", "summary", "x"));
                throw new AssertionError("expected DosLawException");
            } catch (DosLawException ex) {
                assertEquals(401, ex.getStatusCode(), "statusCode");
                assertEquals("UNAUTHORIZED", ex.getCode(), "error code");
                assertEquals("req-err-123", ex.getRequestId(), "requestId");
            }
        } finally {
            server.stop(0);
        }
    }

    // -------------------------------------------------------------------------
    // 9. DosLawMcpClient All 14 MCP Tools + SSE E2E
    // -------------------------------------------------------------------------

    private static void testMcpClientE2e() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/mcp/law", ex -> {
            String reqBody = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            Map<String, Object> rpc = Json.parseObject(reqBody);
            String method = Json.asString(rpc.get("method"));
            Object id = rpc.get("id");
            String sess = ex.getRequestHeaders().getFirst("Mcp-Session-Id");

            if ("initialize".equals(method)) {
                ex.getResponseHeaders().add("Mcp-Session-Id", "sess-java-2026");
                sendJson(ex, 200, Json.stringify(Map.of(
                    "jsonrpc", "2.0",
                    "id", id,
                    "result", Map.of("protocolVersion", "2025-03-26", "capabilities", Map.of())
                )));
                return;
            }
            if ("notifications/initialized".equals(method)) {
                ex.sendResponseHeaders(202, -1);
                ex.close();
                return;
            }
            if ("ping".equals(method)) {
                sendJson(ex, 200, Json.stringify(Map.of("jsonrpc", "2.0", "id", id, "result", Map.of())));
                return;
            }
            if ("tools/list".equals(method)) {
                List<Map<String, Object>> tools = new ArrayList<>();
                for (String t : LawConstants.CANONICAL_MCP_TOOLS) {
                    tools.add(Map.of("name", t));
                }
                sendJson(ex, 200, Json.stringify(Map.of(
                    "jsonrpc", "2.0",
                    "id", id,
                    "result", Map.of("tools", tools)
                )));
                return;
            }
            if ("tools/call".equals(method)) {
                Map<String, Object> params = Json.asObject(rpc.get("params"));
                String toolName = Json.asString(params.get("name"));
                Map<String, Object> resp = Map.of(
                    "jsonrpc", "2.0",
                    "id", id,
                    "result", Map.of(
                        "content", List.of(Map.of("type", "text", "text", "ok")),
                        "structuredContent", Map.of("ok", true, "tool", toolName, "session", "sess-java-2026".equals(sess) ? "seen" : "missing"),
                        "isError", false
                    )
                );
                // Return SSE for check_business_risk to exercise Streamable HTTP SSE parsing
                if ("check_business_risk".equals(toolName)) {
                    byte[] sse = ("event: message\ndata: " + Json.stringify(resp) + "\n\n").getBytes(StandardCharsets.UTF_8);
                    ex.getResponseHeaders().add("Content-Type", "text/event-stream");
                    ex.sendResponseHeaders(200, sse.length);
                    try (OutputStream os = ex.getResponseBody()) {
                        os.write(sse);
                    }
                    return;
                }
                sendJson(ex, 200, Json.stringify(resp));
                return;
            }
            sendJson(ex, 200, Json.stringify(Map.of(
                "jsonrpc", "2.0",
                "id", id,
                "error", Map.of("code", -32601, "message", "Method not found")
            )));
        });
        server.start();
        try {
            String endpoint = "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp/law";
            DosLawMcpClient mcp = DosLawMcpClient.builder("dos_sk_mcp")
                .endpoint(endpoint)
                .maxRetries(0)
                .build();

            Map<String, Object> init = mcp.initialize();
            assertEquals("2025-03-26", init.get("protocolVersion"), "MCP protocolVersion");
            assertEquals("sess-java-2026", mcp.getSessionId(), "Mcp-Session-Id captured");

            mcp.ping();

            List<Object> tools = Json.asArray(mcp.listTools().get("tools"));
            assertEquals(22, tools.size(), "22 MCP tools listed");

            List<DosLawMcpClient.ToolCallResult> results = List.of(
                mcp.searchLaws(Map.of("query", "hoa don")),
                mcp.getArticle(Map.of("node_uri", "vn/nd/2020/123-nd-cp/art-10")),
                mcp.getLawAsOf(Map.of("doc_uri", "vn/nd/2020/123-nd-cp", "as_of_date", "2025-12-31")),
                mcp.checkEffectiveness(Map.of("doc_uri_or_node_uri", "vn/nd/2020/123-nd-cp", "as_of_date", "2025-12-31")),
                mcp.compareVersions(Map.of("node_uri", "vn/nd/2020/123-nd-cp/art-10", "date_a", "2025-01-01", "date_b", "2026-07-01")),
                mcp.getRelatedLaws(Map.of("doc_uri", "vn/nd/2020/123-nd-cp")),
                mcp.getRecentChanges(Map.of("since_date", "2026-01-01")),
                mcp.getWikiTopic(Map.of("slug_or_query", "hoa-don-dien-tu")),
                mcp.verifyCitation(Map.of("claim_text", "x", "cited_doc_number", "123/2020/ND-CP")),
                mcp.checkObligations(Map.of("entity_profile", Map.of("entity_type", "sme"), "period_ym", "2026-07")),
                mcp.subscribeChanges(Map.of("domains", List.of("tax"), "webhook_url", "https://example.com/hook")),
                mcp.assessRegulatoryImpact(Map.of("node_uri", "vn/nd/2020/123-nd-cp/art-10", "date_a", "2025-01-01", "date_b", "2026-07-01", "entity_profile", Map.of("entity_type", "sme"))),
                mcp.searchPrecedents(Map.of("domain", "dan-su", "status", "active", "page", 1, "limit", 20)),
                mcp.getPrecedent("an-le-so-01-2016-al"),
                mcp.searchTemplates(Map.of("q", "hop dong", "source_type", "all", "status", "valid", "page", 1, "limit", 20)),
                mcp.getTemplate("proc:1.000123-mau-01"),
                mcp.checkBusinessRisk(Map.of("tax_code", "0101234567")),
                mcp.checkInvoiceVendorRisk(Map.of("tax_code", "0101234567", "invoice_date", "2025-08-15")),
                mcp.searchHsCodes(Map.of("query", "cà phê", "chapter", "09", "level", 8, "regime", "EVFTA", "limit", 10)),
                mcp.getHsTariff(Map.of("hs_code", "09012110", "regime", "EVFTA")),
                mcp.searchProcedures(Map.of("q", "đăng ký doanh nghiệp", "level", "province", "page", 1, "page_size", 20)),
                mcp.getProcedure("2.002043.H26", "2026-12-23")
            );
            assertEquals(22, results.size(), "all 22 canonical MCP tools called");
            for (int i = 0; i < 22; i++) {
                Map<String, Object> sc = results.get(i).structuredContent();
                assertEquals(LawConstants.CANONICAL_MCP_TOOLS.get(i), sc.get("tool"), "tool[" + i + "]");
                assertEquals("seen", sc.get("session"), "session propagated on tool[" + i + "]");
            }

            // MCP case-law validation guards
            assertThrows(IllegalArgumentException.class, () -> mcp.searchPrecedents(Map.of("domain", "bad")), "MCP search_precedents invalid domain");
            assertThrows(IllegalArgumentException.class, () -> mcp.getPrecedent(Map.of("slug", "../etc/passwd")), "MCP get_precedent invalid slug");
        } finally {
            server.stop(0);
        }
    }

    // -------------------------------------------------------------------------
    // 10. Official Legal Templates REST, MCP & Validation (#11333)
    // -------------------------------------------------------------------------

    private static void testTemplatesRestMcpAndValidation() throws Exception {
        // 1. Constants parity
        assertEquals(List.of("procedure_attachment", "statutory_appendix", "curated_contract"), LawConstants.TEMPLATE_SOURCE_TYPES, "TEMPLATE_SOURCE_TYPES");
        assertEquals(List.of("all", "curated_contract", "procedure", "appendix"), LawConstants.TEMPLATE_SOURCE_FILTERS, "TEMPLATE_SOURCE_FILTERS");
        assertEquals(List.of("vi", "vi-en"), LawConstants.TEMPLATE_LANGUAGES, "TEMPLATE_LANGUAGES");
        assertEquals(
            List.of("lao-dong-nhan-su", "thuong-mai-dich-vu", "bat-dong-san-thue", "doanh-nghiep-dau-tu", "dan-su"),
            LawConstants.CURATED_CONTRACT_CATEGORIES,
            "CURATED_CONTRACT_CATEGORIES"
        );
        assertEquals(List.of("valid", "amended", "expired", "not_yet_effective", "unknown"), LawConstants.TEMPLATE_EFFECTIVENESS_STATUSES, "TEMPLATE_EFFECTIVENESS_STATUSES");
        assertEquals(List.of("all", "valid", "amended", "expired"), LawConstants.TEMPLATE_STATUS_FILTERS, "TEMPLATE_STATUS_FILTERS");
        assertEquals(List.of("docx", "doc", "pdf", "html"), LawConstants.TEMPLATE_FILE_TYPES, "TEMPLATE_FILE_TYPES");

        // 2. Template ID, Curated Template ID & Docx Download Path validators
        assertTrue(CanonicalUri.isValidTemplateId("proc:1.000001_0"), "valid proc id");
        assertTrue(CanonicalUri.isValidTemplateId("  app:vn-tt-2021-80-app-1  "), "trimmed valid app id");
        assertTrue(CanonicalUri.isValidTemplateId("app:a"), "5-char min valid id");
        assertTrue(CanonicalUri.isValidTemplateId("proc:" + "a".repeat(191)), "196-char max valid id");
        assertTrue(CanonicalUri.isValidTemplateId("curated:hop-dong-lao-dong"), "valid curated id via isValidTemplateId");
        assertTrue(CanonicalUri.isValidCuratedTemplateId("curated:a"), "9-char min valid curated id");
        assertTrue(CanonicalUri.isValidCuratedTemplateId("  curated:hop-dong-lao-dong-2026  "), "trimmed valid curated id");
        assertTrue(CanonicalUri.isValidCuratedTemplateId("curated:" + "a".repeat(120)), "128-char max valid curated id");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("curated:" + "a".repeat(121)), "129-char curated id rejected");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("curated:"), "8-char curated id too short");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("proc:1.000001_0"), "proc id rejected by isValidCuratedTemplateId");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("app:vn-tt-2021-80-app-1"), "app id rejected by isValidCuratedTemplateId");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("curated:Hop-Dong"), "uppercase curated id rejected");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("curated:hop_dong"), "underscore curated id rejected");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("curated:-hop-dong"), "leading hyphen curated id rejected");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("curated:hop-dong-"), "trailing hyphen curated id rejected");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("curated:hop--dong"), "double hyphen curated id rejected");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId("curated:hop-dong\n"), "newline curated id rejected");
        assertTrue(!CanonicalUri.isValidCuratedTemplateId(null), "null curated id rejected");
        assertTrue(CanonicalUri.isValidDocxDownloadPath("/v1/law/templates/curated:hop-dong-lao-dong/docx"), "valid docx download path");
        assertTrue(CanonicalUri.isValidDocxDownloadPath("  /v1/law/templates/curated:a/docx  "), "trimmed valid docx download path");
        assertTrue(CanonicalUri.isValidDocxDownloadPath("/v1/law/templates/curated:" + "a".repeat(129) + "/docx"), "160-char docx path accepted");
        assertTrue(!CanonicalUri.isValidDocxDownloadPath("/v1/law/templates/curated:" + "a".repeat(130) + "/docx"), "161-char docx path rejected");
        assertTrue(!CanonicalUri.isValidDocxDownloadPath("/v1/law/templates/proc:1.000001_0/docx"), "proc docx path rejected");
        assertTrue(!CanonicalUri.isValidDocxDownloadPath("/v1/law/templates/curated:hop-dong/pdf"), "non-docx path rejected");
        assertTrue(!CanonicalUri.isValidDocxDownloadPath("https://api.dos.ai/v1/law/templates/curated:hop-dong/docx"), "absolute URL rejected");
        assertTrue(!CanonicalUri.isValidDocxDownloadPath("/v1/law/templates/curated:hop-dong/docx\n"), "newline docx path rejected");
        assertTrue(!CanonicalUri.isValidDocxDownloadPath(null), "null docx path rejected");
        assertTrue(!CanonicalUri.isValidTemplateId(null), "null id");
        assertTrue(!CanonicalUri.isValidTemplateId(""), "empty id");
        assertTrue(!CanonicalUri.isValidTemplateId("   "), "blank id");
        assertTrue(!CanonicalUri.isValidTemplateId("app:"), "4-char too short");
        assertTrue(!CanonicalUri.isValidTemplateId("proc:" + "a".repeat(192)), "exceeds regex suffix");
        assertTrue(!CanonicalUri.isValidTemplateId("other:12345"), "invalid prefix");
        assertTrue(!CanonicalUri.isValidTemplateId("PROC:12345"), "uppercase prefix");
        assertTrue(!CanonicalUri.isValidTemplateId("proc:-bad"), "leading hyphen");
        assertTrue(!CanonicalUri.isValidTemplateId("proc:.bad"), "leading dot");
        assertTrue(!CanonicalUri.isValidTemplateId("proc:_bad"), "leading underscore");
        assertTrue(!CanonicalUri.isValidTemplateId("proc:a/b"), "slash in id");
        assertTrue(!CanonicalUri.isValidTemplateId("proc:a\nb"), "newline in id");
        assertTrue(!CanonicalUri.isValidTemplateId("proc:1.0\n"), "trailing newline in id");

        // 3. Official gov download URL sanitizer
        assertEquals("https://dichvucong.gov.vn/files/mau-01.docx",
            CanonicalUri.sanitizeOfficialGovDownloadUrl("  https://dichvucong.gov.vn/files/mau-01.docx  "),
            "*.gov.vn HTTPS");
        assertEquals("https://csdl.dichvucong.gov.vn:443/forms/01.pdf?v=1",
            CanonicalUri.sanitizeOfficialGovDownloadUrl("https://csdl.dichvucong.gov.vn:443/forms/01.pdf?v=1"),
            "*.gov.vn explicit port 443");
        assertEquals("https://vbpl.vn/FileData/mau.doc",
            CanonicalUri.sanitizeOfficialGovDownloadUrl("https://vbpl.vn/FileData/mau.doc"),
            "vbpl.vn HTTPS");
        assertEquals("https://quochoi.vn/forms/mau.html",
            CanonicalUri.sanitizeOfficialGovDownloadUrl("https://quochoi.vn/forms/mau.html"),
            "quochoi.vn HTTPS");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl(null), "null URL");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl(""), "empty URL");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("http://dichvucong.gov.vn/mau.docx"), "HTTP rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("javascript:alert(1)"), "javascript rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://gov.vn/mau.docx"), "bare gov.vn rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://evil-gov.vn/mau.docx"), "evil-gov.vn rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn.evil.com/mau.docx"), "gov.vn suffix hijack rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://vbpl.vn.evil.com/mau.docx"), "vbpl.vn suffix hijack rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://www.vbpl.vn/FileData/mau.doc"), "vbpl.vn subdomain rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://sub.quochoi.vn/forms/mau.html"), "quochoi.vn subdomain rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://user:pass@dichvucong.gov.vn/mau.docx"), "credentials rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn:8443/mau.docx"), "non-443 port rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/mau 01.docx"), "whitespace rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/mau\t01.docx"), "control char rejected");
        assertEquals(null, CanonicalUri.sanitizeOfficialGovDownloadUrl("https://dichvucong.gov.vn/" + "a".repeat(2040)), ">2048 chars rejected");

        // 4. REST E2E (listTemplates & getTemplateById with %3A encoding + retry on 503)
        List<String> capturedPaths = Collections.synchronizedList(new ArrayList<>());
        List<String> capturedQueries = Collections.synchronizedList(new ArrayList<>());
        AtomicInteger listHits = new AtomicInteger();

        String listJson = """
            {"items":[{"id":"proc:1.000001_0","title":"To khai thue GTGT","form_code":"01/GTGT","source_type":"procedure_attachment","domain":"tax","issuing_body":"Bo Tai chinh","legal_basis_doc_uri":"vn/tt/2021/80-2021-tt-btc","legal_basis_doc_number":"80/2021/TT-BTC","effectiveness_status":"valid","download_url":"https://dichvucong.gov.vn/files/01-gtgt.docx","file_type":"docx","reader_node_uri":null,"procedure_code":"1.000001","procedure_slug":"khai-thue-gtgt","procedure_name":"Khai thue GTGT","updated_at":"2026-12-20T00:00:00Z"}],"pagination":{"page":1,"limit":20,"total_items":1,"total_pages":1},"as_of_date":"2026-12-20","filters":{"q":"GTGT","domain":"tax","source_type":"procedure","status":"valid"},"counts_by_source":{"all":1,"procedure":1,"appendix":0},"available_domains":["tax","enterprise"]}""";
        String detailJson = """
            {"id":"proc:1.000001_0","title":"To khai thue GTGT","form_code":"01/GTGT","source_type":"procedure_attachment","domain":"tax","issuing_body":"Bo Tai chinh","legal_basis_doc_uri":"vn/tt/2021/80-2021-tt-btc","legal_basis_doc_number":"80/2021/TT-BTC","effectiveness_status":"valid","download_url":"https://dichvucong.gov.vn/files/01-gtgt.docx","file_type":"docx","reader_node_uri":null,"procedure_code":"1.000001","procedure_slug":"khai-thue-gtgt","procedure_name":"Khai thue GTGT","updated_at":"2026-12-20T00:00:00Z","as_of_date":"2026-12-20","file_name":"01-gtgt.docx","component_name":"To khai","preview_text":"CONG HOA XA HOI...","legal_bases":[{"doc_uri":"vn/tt/2021/80-2021-tt-btc","doc_number":"80/2021/TT-BTC","doc_title":"Thong tu 80/2021/TT-BTC","effectiveness_status":"valid"}],"source_url":"https://dichvucong.gov.vn/p/home/dvc.html"}""";

        HttpServer restServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        restServer.createContext("/v1/law", ex -> {
            String rawPath = ex.getRequestURI().getRawPath();
            String rawQuery = ex.getRequestURI().getRawQuery();
            capturedPaths.add(rawPath);
            capturedQueries.add(rawQuery != null ? rawQuery : "");
            if ("/v1/law/templates".equals(rawPath)) {
                if (listHits.incrementAndGet() == 1) {
                    sendJson(ex, 503, "{\"error\":{\"code\":\"INTERNAL_ERROR\",\"message\":\"transient\"}}");
                    return;
                }
                sendJson(ex, 200, listJson);
                return;
            }
            if ("/v1/law/templates/proc%3A1.000001_0".equals(rawPath)) {
                sendJson(ex, 200, detailJson);
                return;
            }
            sendJson(ex, 404, "{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"not found\"}}");
        });
        restServer.start();
        try {
            String baseUrl = "http://127.0.0.1:" + restServer.getAddress().getPort() + "/v1/law";
            DosLawClient client = DosLawClient.builder("dos_sk_tpl")
                .baseUrl(baseUrl)
                .maxRetries(2)
                .retryBaseDelay(Duration.ofMillis(1))
                .build();

            Map<String, Object> listed = client.listTemplates(Map.of(
                "q", "GTGT",
                "domain", "tax",
                "source_type", "procedure",
                "status", "valid",
                "as_of_date", "2026-12-20",
                "page", 1,
                "limit", 20
            ));
            assertEquals(2, listHits.get(), "listTemplates retries on 503");
            assertEquals(1, Json.asArray(listed.get("items")).size(), "listed items size");

            Map<String, Object> detail = client.getTemplateById("  proc:1.000001_0  ", "2026-12-20");
            assertEquals("proc:1.000001_0", detail.get("id"), "detail id");
            assertEquals("01-gtgt.docx", detail.get("file_name"), "detail file_name");
            assertTrue(capturedPaths.contains("/v1/law/templates/proc%3A1.000001_0"), "colon encoded as %3A on wire");
            assertTrue(capturedQueries.stream().anyMatch(q -> q.contains("as_of_date=2026-12-20")), "as_of_date query param");

            // Strict REST validation guards
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("q", "a".repeat(201))), "q > 200");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("domain", "d".repeat(161))), "domain > 160");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("source_type", "invalid")), "invalid source_type");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("status", "not_yet_effective")), "invalid status filter");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("as_of_date", "2026-02-30")), "invalid iso date");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("page", 0)), "page < 1");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("page", 1001)), "page > 1000");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("limit", 0)), "limit < 1");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("limit", 101)), "limit > 100");
            assertThrows(IllegalArgumentException.class, () -> client.listTemplates(Map.of("tenant_org_id", "x")), "tenant_org_id rejected");
            assertThrows(IllegalArgumentException.class, () -> client.getTemplateById("bad:id"), "invalid template id");
            assertThrows(IllegalArgumentException.class, () -> client.getTemplateById("proc:1.000001_0", "bad-date"), "invalid detail as_of_date");
        } finally {
            restServer.stop(0);
        }

        // 5. MCP search_templates & get_template E2E + validation guards
        List<String> calledTools = Collections.synchronizedList(new ArrayList<>());
        HttpServer mcpServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        mcpServer.createContext("/mcp/law", ex -> {
            String reqBody = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            Map<String, Object> rpc = Json.parseObject(reqBody);
            String method = Json.asString(rpc.get("method"));
            Object id = rpc.get("id");
            if ("initialize".equals(method)) {
                ex.getResponseHeaders().add("Mcp-Session-Id", "sess-tpl-java");
                sendJson(ex, 200, Json.stringify(Map.of("jsonrpc", "2.0", "id", id, "result", Map.of("protocolVersion", "2025-03-26", "capabilities", Map.of()))));
                return;
            }
            if ("notifications/initialized".equals(method)) {
                ex.sendResponseHeaders(202, -1);
                ex.close();
                return;
            }
            if ("tools/call".equals(method)) {
                Map<String, Object> params = Json.asObject(rpc.get("params"));
                String toolName = Json.asString(params.get("name"));
                calledTools.add(toolName);
                String sc = "search_templates".equals(toolName) ? listJson : detailJson;
                sendJson(ex, 200, "{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"ok\"}],\"structuredContent\":" + sc + ",\"isError\":false}}");
                return;
            }
            sendJson(ex, 400, "{\"jsonrpc\":\"2.0\",\"id\":0,\"error\":{\"code\":-32601,\"message\":\"unknown\"}}");
        });
        mcpServer.start();
        try {
            String endpoint = "http://127.0.0.1:" + mcpServer.getAddress().getPort() + "/mcp/law";
            DosLawMcpClient mcp = DosLawMcpClient.builder("dos_sk_tpl")
                .endpoint(endpoint)
                .maxRetries(0)
                .build();
            mcp.initialize();

            DosLawMcpClient.ToolCallResult listRes = mcp.searchTemplates(Map.of(
                "q", "GTGT",
                "source_type", "procedure",
                "status", "valid"
            ));
            assertEquals(1, Json.asArray(listRes.structuredContent().get("items")).size(), "MCP search_templates items");

            DosLawMcpClient.ToolCallResult detailRes = mcp.getTemplate("proc:1.000001_0", "2026-12-20");
            assertEquals("proc:1.000001_0", detailRes.structuredContent().get("id"), "MCP get_template id");
            assertEquals(List.of("search_templates", "get_template"), calledTools, "MCP template tools called");

            assertThrows(IllegalArgumentException.class, () -> mcp.searchTemplates(Map.of("source_type", "bad")), "MCP search_templates invalid source_type");
            assertThrows(IllegalArgumentException.class, () -> mcp.getTemplate("../etc/passwd"), "MCP get_template invalid id");
            assertThrows(IllegalArgumentException.class, () -> mcp.getTemplate("proc:1.000001_0", "2026-02-30"), "MCP get_template invalid as_of_date");
        } finally {
            mcpServer.stop(0);
        }

        // 6. Curated Contract Templates & binary .docx export (#11357)
        byte[] fakeDocxBytes = new byte[] {
            0x50, 0x4B, 0x03, 0x04, 0x14, 0x00,
            (byte) 0xFF, (byte) 0xFE, 0x00, (byte) 0x80, (byte) 0x99, (byte) 0xAB
        };
        AtomicInteger docxHits = new AtomicInteger();
        List<String> docxPaths = Collections.synchronizedList(new ArrayList<>());

        String curatedListJson = """
            {"items":[{"id":"curated:hop-dong-lao-dong","title":"Hop dong lao dong","source_type":"curated_contract","domain":"labor","effectiveness_status":"valid","file_type":"docx","language":"vi-en","category":"lao-dong-nhan-su","summary":"Mau HDLD","placeholders":["{{employer_name}}"],"docx_download_path":"/v1/law/templates/curated:hop-dong-lao-dong/docx"}],"pagination":{"page":1,"limit":20,"total_items":1,"total_pages":1},"as_of_date":"2026-12-20","filters":{"q":null,"domain":null,"source_type":"curated_contract","status":"all"},"counts_by_source":{"all":10,"procedure":5,"appendix":3,"curated_contract":2},"available_domains":["labor"]}""";

        HttpServer curatedServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        curatedServer.createContext("/v1/law", ex -> {
            String rawPath = ex.getRequestURI().getRawPath();
            docxPaths.add(rawPath);
            if ("/v1/law/templates".equals(rawPath)) {
                sendJson(ex, 200, curatedListJson);
                return;
            }
            if ("/v1/law/templates/curated%3Ahop-dong-lao-dong/docx".equals(rawPath)) {
                if (docxHits.incrementAndGet() == 1) {
                    sendJson(ex, 503, "{\"error\":{\"code\":\"INTERNAL_ERROR\",\"message\":\"transient\"}}");
                    return;
                }
                ex.getResponseHeaders().add("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
                ex.getResponseHeaders().add("Content-Disposition", "attachment; filename=\"hop-dong-lao-dong.docx\"");
                ex.getResponseHeaders().add("X-Request-Id", "req-java-docx-1");
                ex.sendResponseHeaders(200, fakeDocxBytes.length);
                try (OutputStream os = ex.getResponseBody()) {
                    os.write(fakeDocxBytes);
                }
                return;
            }
            if ("/v1/law/templates/curated%3Aunicode-name/docx".equals(rawPath)) {
                ex.getResponseHeaders().add("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
                ex.getResponseHeaders().add("Content-Disposition", "attachment; filename*=UTF-8''hop-dong-2026.docx");
                ex.getResponseHeaders().add("X-Request-Id", "req-java-docx-2");
                ex.sendResponseHeaders(200, fakeDocxBytes.length);
                try (OutputStream os = ex.getResponseBody()) {
                    os.write(fakeDocxBytes);
                }
                return;
            }
            if ("/v1/law/templates/curated%3Amissing-tpl/docx".equals(rawPath)) {
                ex.getResponseHeaders().add("X-Request-Id", "req-java-docx-404");
                sendJson(ex, 404, "{\"error\":{\"type\":\"not_found\",\"code\":\"NOT_FOUND\",\"message\":\"Curated template not found\"}}");
                return;
            }
            sendJson(ex, 404, "{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"not found\"}}");
        });
        curatedServer.start();
        try {
            String baseUrl = "http://127.0.0.1:" + curatedServer.getAddress().getPort() + "/v1/law";
            DosLawClient curatedClient = DosLawClient.builder("dos_sk_curated")
                .baseUrl(baseUrl)
                .maxRetries(2)
                .retryBaseDelay(Duration.ofMillis(1))
                .build();

            Map<String, Object> curatedListed = curatedClient.listTemplates(Map.of("source_type", "curated_contract"));
            assertEquals(1, Json.asArray(curatedListed.get("items")).size(), "curated listTemplates size");
            Map<String, Object> counts = Json.asObject(curatedListed.get("counts_by_source"));
            assertEquals(2, Json.asInt(counts.get("curated_contract")), "counts_by_source.curated_contract");

            ai.dos.law.TemplateDocxDownload docx = curatedClient.downloadTemplateDocx("  curated:hop-dong-lao-dong  ");
            assertEquals(2, docxHits.get(), "downloadTemplateDocx retries on 503");
            assertTrue(java.util.Arrays.equals(fakeDocxBytes, docx.data()), "downloadTemplateDocx preserves raw binary bytes");
            assertEquals("application/vnd.openxmlformats-officedocument.wordprocessingml.document", docx.contentType(), "docx contentType");
            assertEquals("attachment; filename=\"hop-dong-lao-dong.docx\"", docx.contentDisposition(), "docx contentDisposition");
            assertEquals("hop-dong-lao-dong.docx", docx.filename(), "docx filename");
            assertEquals("req-java-docx-1", docx.requestId(), "docx requestId");
            assertTrue(docxPaths.contains("/v1/law/templates/curated%3Ahop-dong-lao-dong/docx"), "curated ID %3A encoded on wire");

            ai.dos.law.TemplateDocxDownload docxStar = curatedClient.downloadTemplateDocx("curated:unicode-name");
            assertEquals("hop-dong-2026.docx", docxStar.filename(), "RFC 5987 filename* parsed");

            boolean caught404 = false;
            try {
                curatedClient.downloadTemplateDocx("curated:missing-tpl");
            } catch (DosLawException ex) {
                caught404 = true;
                assertEquals(404, ex.getStatusCode(), "docx 404 status");
                assertEquals(LawConstants.ERR_NOT_FOUND, ex.getCode(), "docx 404 error code");
                assertEquals("req-java-docx-404", ex.getRequestId(), "docx 404 requestId");
            }
            assertTrue(caught404, "downloadTemplateDocx 404 throws DosLawException");

            assertThrows(IllegalArgumentException.class, () -> curatedClient.downloadTemplateDocx("proc:1.000001_0"), "rejects proc: id");
            assertThrows(IllegalArgumentException.class, () -> curatedClient.downloadTemplateDocx("app:vn-tt-2021-80-app-1"), "rejects app: id");
            assertThrows(IllegalArgumentException.class, () -> curatedClient.downloadTemplateDocx("curated:Bad_Slug"), "rejects invalid curated slug");
            assertThrows(IllegalArgumentException.class, () -> curatedClient.downloadTemplateDocx(""), "rejects empty id");
        } finally {
            curatedServer.stop(0);
        }
    }

    private static void testCatalogQueryAndDegradedFlag() throws Exception {
        assertEquals(160, LawConstants.CATALOG_QUERY_MAX_LENGTH, "CATALOG_QUERY_MAX_LENGTH");

        List<String> seenQueries = Collections.synchronizedList(new ArrayList<>());
        AtomicInteger hits = new AtomicInteger();
        String[] payloads = new String[] {
            "{\"items\":[],\"pagination\":{\"page\":1,\"limit\":20,\"total_items\":0,\"total_pages\":0},\"facets\":{\"total_documents\":0,\"counts_by_domain\":[],\"counts_by_doc_type\":[]},\"as_of_date\":\"2026-12-20\",\"degraded\":true}",
            "{\"items\":[],\"pagination\":{\"page\":1,\"limit\":20,\"total_items\":0,\"total_pages\":0},\"facets\":{\"total_documents\":0,\"counts_by_domain\":[],\"counts_by_doc_type\":[]},\"as_of_date\":\"2026-12-20\",\"degraded\":false}",
            "{\"items\":[],\"pagination\":{\"page\":1,\"limit\":20,\"total_items\":0,\"total_pages\":0},\"facets\":{\"total_documents\":0,\"counts_by_domain\":[],\"counts_by_doc_type\":[]},\"as_of_date\":\"2026-12-20\"}"
        };

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/law", ex -> {
            String rawQuery = ex.getRequestURI().getRawQuery();
            seenQueries.add(rawQuery != null ? rawQuery : "");
            int idx = hits.getAndIncrement();
            sendJson(ex, 200, payloads[Math.min(idx, payloads.length - 1)]);
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/law";
            DosLawClient client = DosLawClient.builder("dos_sk_catalog_q")
                .baseUrl(baseUrl)
                .maxRetries(0)
                .build();

            // 1. Trimmed q forwarded + degraded=true preserved
            Map<String, Object> res1 = client.browseCatalog(Map.of(
                "domain", "tax",
                "q", "  h\u00f3a \u0111\u01a1n \u0111i\u1ec7n t\u1eed  "
            ));
            assertEquals(Boolean.TRUE, res1.get("degraded"), "degraded=true preserved");
            String q1 = seenQueries.get(0);
            assertTrue(q1.contains("domain=tax") && q1.contains("q=h%C3%B3a+%C4%91%C6%A1n+%C4%91i%E1%BB%87n+t%E1%BB%AD"),
                "trimmed q must be forwarded, got: " + q1);

            // 2. Whitespace-only q cleanly omitted + degraded=false preserved
            Map<String, Object> res2 = client.browseCatalog(Map.of(
                "domain", "tax",
                "q", "   \t\n  "
            ));
            assertEquals(Boolean.FALSE, res2.get("degraded"), "degraded=false preserved");
            String q2 = seenQueries.get(1);
            assertTrue(!q2.contains("q="), "whitespace-only q must be omitted, got: " + q2);

            // 3. Exact 160-char trimmed q (with surrounding whitespace) succeeds + omitted degraded absent
            String exact160 = "a".repeat(LawConstants.CATALOG_QUERY_MAX_LENGTH);
            Map<String, Object> res3 = client.browseCatalog(Map.of("q", "  " + exact160 + "  "));
            assertTrue(!res3.containsKey("degraded"), "omitted degraded should not be present");
            assertEquals("q=" + exact160, seenQueries.get(2), "exact 160-char trimmed q forwarded");

            // 4. Client-side rejections before HTTP request (length > 160 & non-string)
            int hitsBefore = hits.get();
            assertThrows(IllegalArgumentException.class,
                () -> client.browseCatalog(Map.of("q", "a".repeat(LawConstants.CATALOG_QUERY_MAX_LENGTH + 1))),
                "q > 160 rejected");
            assertThrows(IllegalArgumentException.class,
                () -> client.browseCatalog(Map.of("q", 123)),
                "non-string integer q rejected");
            assertThrows(IllegalArgumentException.class,
                () -> client.browseCatalog(Map.of("q", Boolean.TRUE)),
                "non-string boolean q rejected");
            assertThrows(IllegalArgumentException.class,
                () -> client.browseCatalog(Map.of("q", List.of("tax"))),
                "non-string list q rejected");
            assertEquals(hitsBefore, hits.get(), "invalid q must execute 0 HTTP requests");
        } finally {
            server.stop(0);
        }
    }

    private static void testHsTariffRestMcpAndValidation() throws Exception {
        // 1. Constants parity (keep CANONICAL_MCP_TOOLS at 18 until Stage B)
        List<String> expected21Regimes = List.of(
            "MFN", "NORMAL", "EXPORT", "VAT", "SCT",
            "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA",
            "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA"
        );
        List<String> expected16Fta = List.of(
            "ATIGA", "ACFTA", "AJCEP", "VJEPA", "AKFTA", "AANZFTA", "AIFTA",
            "VKFTA", "VCFTA", "VN_EAEU", "CPTPP", "EVFTA", "UKVFTA", "RCEP", "AHKFTA", "VIFTA"
        );
        assertEquals(21, LawConstants.HS_TARIFF_REGIMES.size(), "HS_TARIFF_REGIMES size");
        assertEquals(expected21Regimes, LawConstants.HS_TARIFF_REGIMES, "HS_TARIFF_REGIMES order");
        assertEquals(16, LawConstants.HS_FTA_REGIMES.size(), "HS_FTA_REGIMES size");
        assertEquals(expected16Fta, LawConstants.HS_FTA_REGIMES, "HS_FTA_REGIMES order");
        assertEquals(List.of(2, 4, 6, 8), LawConstants.HS_CODE_LEVELS, "HS_CODE_LEVELS order");
        assertEquals(List.of("VND", "USD"), LawConstants.HS_TARIFF_CURRENCIES, "HS_TARIFF_CURRENCIES order");
        assertEquals(List.of("search_hs_codes", "get_hs_tariff"), LawConstants.HS_MCP_TOOL_NAMES, "HS_MCP_TOOL_NAMES order");
        assertEquals(22, LawConstants.CANONICAL_MCP_TOOLS.size(), "CANONICAL_MCP_TOOLS flipped to 22 in Stage B");

        // 2. Normalization & helper guards
        assertEquals("85", CanonicalUri.normalizeHsCodeInput("85"), "2-digit HS");
        assertEquals("8517", CanonicalUri.normalizeHsCodeInput("8517"), "4-digit HS");
        assertEquals("851713", CanonicalUri.normalizeHsCodeInput("8517.13"), "6-digit HS");
        assertEquals("85171300", CanonicalUri.normalizeHsCodeInput("  8517.13.00  "), "8-digit HS dotted trimmed");
        assertEquals("85171300", CanonicalUri.normalizeHsCodeInput("8517 13 00"), "8-digit HS spaced");
        assertTrue(CanonicalUri.normalizeHsCodeInput(null) == null, "null HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("") == null, "empty HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("   ") == null, "blank HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("...") == null, "dots-only HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("851") == null, "3-digit HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("85171") == null, "5-digit HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("851713009") == null, "9-digit HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("8517.13.00\n") == null, "newline HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("8517\t1300") == null, "tab HS rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("\uff18\uff15\uff11\uff17") == null, "fullwidth Unicode digits rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("\u0668\u0665\u0661\u0667") == null, "Arabic-Indic digits rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("8517A") == null, "letters rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("../8517") == null, "path traversal rejected");
        assertTrue(CanonicalUri.normalizeHsCodeInput("\u00A08517") == null, "NBSP rejected");
        assertTrue(CanonicalUri.isValidHsCode("8517.13.00"), "isValidHsCode valid");
        assertTrue(!CanonicalUri.isValidHsCode("8517-13"), "isValidHsCode rejects hyphen");

        for (String r : expected16Fta) {
            assertTrue(CanonicalUri.isHsFtaRegime(r), "isHsFtaRegime(" + r + ")");
        }
        for (String nonFta : List.of("MFN", "NORMAL", "EXPORT", "VAT", "SCT", "evfta", "EVFTA\n", "")) {
            assertTrue(!CanonicalUri.isHsFtaRegime(nonFta), "!isHsFtaRegime(" + nonFta + ")");
        }
        assertTrue(!CanonicalUri.isHsFtaRegime(null), "!isHsFtaRegime(null)");

        assertTrue(CanonicalUri.isValidHsChapter("01"), "isValidHsChapter 01");
        assertTrue(CanonicalUri.isValidHsChapter("  85  "), "isValidHsChapter trimmed");
        assertTrue(!CanonicalUri.isValidHsChapter("8"), "isValidHsChapter 1-digit");
        assertTrue(!CanonicalUri.isValidHsChapter("851"), "isValidHsChapter 3-digit");
        assertTrue(!CanonicalUri.isValidHsChapter("85\n"), "isValidHsChapter newline");
        assertTrue(!CanonicalUri.isValidHsChapter("\u00A085"), "isValidHsChapter NBSP");
        assertTrue(!CanonicalUri.isValidHsChapter("\uff18\uff15"), "isValidHsChapter fullwidth");
        assertTrue(!CanonicalUri.isValidHsChapter(null), "isValidHsChapter null");

        assertTrue(CanonicalUri.isSafeHsSourceUrl("https://customs.gov.vn/hs/85171300"), "isSafeHsSourceUrl https");
        assertTrue(CanonicalUri.isSafeHsSourceUrl("https://wtocenter.vn:443/fta?code=8517"), "isSafeHsSourceUrl https port");
        assertTrue(!CanonicalUri.isSafeHsSourceUrl("http://customs.gov.vn/hs/85171300"), "isSafeHsSourceUrl rejects http");
        assertTrue(!CanonicalUri.isSafeHsSourceUrl("javascript:alert(1)"), "isSafeHsSourceUrl rejects javascript:");
        assertTrue(!CanonicalUri.isSafeHsSourceUrl("https://user:pass@customs.gov.vn/hs"), "isSafeHsSourceUrl rejects userinfo");
        assertTrue(!CanonicalUri.isSafeHsSourceUrl("https://customs.gov.vn:/hs"), "isSafeHsSourceUrl rejects empty port");
        assertTrue(!CanonicalUri.isSafeHsSourceUrl("https://customs.gov.vn/hs 1"), "isSafeHsSourceUrl rejects whitespace");
        assertTrue(!CanonicalUri.isSafeHsSourceUrl("https://customs.gov.vn/hs\r\n"), "isSafeHsSourceUrl rejects trailing CRLF");
        assertTrue(!CanonicalUri.isSafeHsSourceUrl("\nhttps://customs.gov.vn/hs"), "isSafeHsSourceUrl rejects leading LF");
        assertTrue(!CanonicalUri.isSafeHsSourceUrl(null), "isSafeHsSourceUrl rejects null");

        String searchJson = """
            {"items":[{"code":"85171300","code_formatted":"8517.13.00","chapter":"85","level":8,"parent_code":"851713","description_vi":"Dien thoai thong minh","description_en":"Smartphones","unit_vi":"Chiec","unit_en":"Unit","mfn_rate_pct":0,"mfn_rate_text":"0%","best_fta_regime":"EVFTA","best_fta_rate_pct":0,"best_fta_rate_text":"0%","best_fta_co_form":"EUR.1","source_doc_uri":"vn/nd/2023/26-2023-nd-cp","source_url":"https://customs.gov.vn/hs/85171300","valid_range":["2023-07-15",null],"updated_at":"2026-12-20T00:00:00Z"}],"total":1,"page":1,"limit":20,"as_of":"2026-12-20"}""";
        String detailJson = """
            {"code":"85171300","code_formatted":"8517.13.00","chapter":"85","level":8,"parent_code":"851713","description_vi":"Dien thoai thong minh","description_en":"Smartphones","unit_vi":"Chiec","unit_en":"Unit","mfn_rate_pct":0,"mfn_rate_text":"0%","best_fta_regime":"EVFTA","best_fta_rate_pct":0,"best_fta_rate_text":"0%","best_fta_co_form":"EUR.1","source_doc_uri":"vn/nd/2023/26-2023-nd-cp","source_url":"https://customs.gov.vn/hs/85171300","valid_range":["2023-07-15",null],"updated_at":"2026-12-20T00:00:00Z","as_of":"2026-12-20","breadcrumb":[{"code":"85","code_formatted":"85","level":2,"description_vi":"May dien","description_en":"Electrical"}],"children":[],"rates":[{"id":"01950000-0000-7000-8000-000000000101","hs_code":"85171300","regime":"EVFTA","rate_pct":0,"rate_text":"0%","in_quota_rate_pct":null,"out_quota_rate_pct":null,"co_form":"EUR.1","source_doc_uri":"vn/nd/2022/116-2022-nd-cp","source_url":"https://customs.gov.vn/fta/evfta","notes":null,"effective_year":2026,"is_overlay":false,"valid_range":["2026-01-01","2026-12-31"],"updated_at":"2026-12-20T00:00:00Z"}],"best_preferential_rate":null}""";
        String calcJson = """
            {"hs_code":"85171300","code_formatted":"8517.13.00","description_vi":"Dien thoai thong minh","as_of":"2026-12-20","regime":"EVFTA","co_form":"EUR.1","currency":"USD","cif_value":10000,"exchange_rate_vnd":25000,"cif_value_vnd":250000000,"import_duty_rate_pct":0,"import_duty_rate_text":"0%","import_duty_vnd":0,"sct_rate_pct":null,"sct_vnd":0,"vat_rate_pct":10,"vat_rate_text":"10%","vat_vnd":25000000,"total_tax_vnd":25000000,"landed_cost_vnd":275000000,"source_doc_uri":"vn/nd/2022/116-2022-nd-cp","notes":null}""";

        // 3. Loopback REST tests
        AtomicInteger searchHits = new AtomicInteger();
        List<String> calcBodies = Collections.synchronizedList(new ArrayList<>());
        HttpServer restServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        restServer.createContext("/v1/law", ex -> {
            String rawPath = ex.getRequestURI().getRawPath();
            String method = ex.getRequestMethod();
            if ("GET".equals(method) && "/v1/law/hs-codes".equals(rawPath)) {
                if (searchHits.incrementAndGet() == 1) {
                    sendJson(ex, 503, "{\"error\":{\"code\":\"INTERNAL_ERROR\",\"message\":\"transient\"}}");
                    return;
                }
                sendJson(ex, 200, searchJson);
                return;
            }
            if ("GET".equals(method) && "/v1/law/hs-codes/85171300".equals(rawPath)) {
                sendJson(ex, 200, detailJson);
                return;
            }
            if ("POST".equals(method) && "/v1/law/hs-codes/calculate".equals(rawPath)) {
                calcBodies.add(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
                sendJson(ex, 200, calcJson);
                return;
            }
            sendJson(ex, 404, "{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"not found\"}}");
        });
        restServer.start();
        try {
            String baseUrl = "http://127.0.0.1:" + restServer.getAddress().getPort() + "/v1/law";
            DosLawClient client = DosLawClient.builder("dos_sk_hs")
                .baseUrl(baseUrl)
                .maxRetries(2)
                .retryBaseDelay(Duration.ofMillis(1))
                .build();

            Map<String, Object> searchRes = client.searchHsCodes(Map.of(
                "q", "dien thoai",
                "chapter", "85",
                "level", 8,
                "regime", "EVFTA",
                "as_of", "2026-12-20",
                "page", 1,
                "limit", 20
            ));
            assertEquals(2, searchHits.get(), "searchHsCodes retries on 503");
            assertEquals(1, Json.asInt(searchRes.get("total")), "searchHsCodes total");

            Map<String, Object> detailRes = client.getHsCodeDetail("  8517.13.00  ", "EVFTA", "2026-12-20");
            assertEquals("85171300", detailRes.get("code"), "getHsCodeDetail code");

            Map<String, Object> calcRes = client.calculateHsTariff(Map.of(
                "hs_code", "8517.13.00",
                "cif_value", 10_000,
                "currency", "USD",
                "exchange_rate_vnd", 25_000,
                "regime", "EVFTA",
                "vat_rate_pct", 10,
                "sct_rate_pct", 0,
                "as_of", "2026-12-20"
            ));
            assertEquals("85171300", calcRes.get("hs_code"), "calculateHsTariff hs_code");
            assertTrue(calcBodies.get(0).contains("\"hs_code\":\"85171300\""), "normalized hs_code sent in JSON body");

            // Validation guards
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("q", "a".repeat(201))), "q > 200");
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("chapter", "8")), "chapter invalid");
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("level", 3)), "level invalid");
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("regime", "BAD")), "regime invalid");
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("as_of", "2026-02-30")), "as_of invalid");
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("page", 0)), "page < 1");
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("page", 201)), "page > 200");
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("limit", 0)), "limit < 1");
            assertThrows(IllegalArgumentException.class, () -> client.searchHsCodes(Map.of("limit", 51)), "limit > 50");

            assertThrows(IllegalArgumentException.class, () -> client.getHsCodeDetail("../8517"), "detail bad code");
            assertThrows(IllegalArgumentException.class, () -> client.getHsCodeDetail("8517.13.00", "BAD", null), "detail bad regime");
            assertThrows(IllegalArgumentException.class, () -> client.getHsCodeDetail("8517.13.00", null, "bad-date"), "detail bad date");

            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "851", "cif_value", 100)), "calc bad hs_code");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 0)), "calc cif <= 0");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", Double.NaN)), "calc cif NaN");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 1e16)), "calc cif > 1e15");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "currency", "EUR")), "calc bad currency");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "currency", "USD")), "calc USD missing exchange_rate_vnd");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "currency", "USD", "exchange_rate_vnd", 0)), "calc bad exchange_rate_vnd");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "currency", "USD", "exchange_rate_vnd", 2e9)), "calc exchange_rate_vnd > 1e9");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "regime", "UNKNOWN")), "calc bad regime");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "vat_rate_pct", -1)), "calc vat < 0");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "vat_rate_pct", 101)), "calc vat > 100");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "sct_rate_pct", -1)), "calc sct < 0");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "sct_rate_pct", 501)), "calc sct > 500");
            assertThrows(IllegalArgumentException.class, () -> client.calculateHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "as_of", "2026-13-01")), "calc bad as_of");
        } finally {
            restServer.stop(0);
        }

        // 4. Loopback MCP tests
        List<String> calledTools = Collections.synchronizedList(new ArrayList<>());
        HttpServer mcpServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        mcpServer.createContext("/mcp/law", ex -> {
            String reqBody = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            Map<String, Object> rpc = Json.parseObject(reqBody);
            String method = Json.asString(rpc.get("method"));
            Object id = rpc.get("id");
            if ("initialize".equals(method)) {
                ex.getResponseHeaders().add("Mcp-Session-Id", "sess-hs-java");
                sendJson(ex, 200, Json.stringify(Map.of("jsonrpc", "2.0", "id", id, "result", Map.of("protocolVersion", "2025-03-26", "capabilities", Map.of()))));
                return;
            }
            if ("notifications/initialized".equals(method)) {
                ex.sendResponseHeaders(202, -1);
                ex.close();
                return;
            }
            if ("tools/call".equals(method)) {
                Map<String, Object> params = Json.asObject(rpc.get("params"));
                String toolName = Json.asString(params.get("name"));
                calledTools.add(toolName);
                String sc = "search_hs_codes".equals(toolName) ? searchJson : detailJson;
                sendJson(ex, 200, "{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"ok\"}],\"structuredContent\":" + sc + ",\"isError\":false}}");
                return;
            }
            sendJson(ex, 400, "{\"jsonrpc\":\"2.0\",\"id\":0,\"error\":{\"code\":-32601,\"message\":\"unknown\"}}");
        });
        mcpServer.start();
        try {
            String endpoint = "http://127.0.0.1:" + mcpServer.getAddress().getPort() + "/mcp/law";
            DosLawMcpClient mcp = DosLawMcpClient.builder("dos_sk_hs_mcp")
                .endpoint(endpoint)
                .maxRetries(0)
                .build();
            mcp.initialize();

            DosLawMcpClient.ToolCallResult mcpSearch = mcp.searchHsCodes(Map.of("q", "dien thoai", "chapter", "85", "level", 8));
            assertEquals(1, Json.asInt(mcpSearch.structuredContent().get("total")), "MCP search_hs_codes total");

            DosLawMcpClient.ToolCallResult mcpTariff = mcp.getHsTariff("8517.13.00", "EVFTA", "2026-12-20");
            assertEquals("85171300", mcpTariff.structuredContent().get("code"), "MCP get_hs_tariff code");
            assertEquals(List.of("search_hs_codes", "get_hs_tariff"), calledTools, "MCP HS tools called");

            assertThrows(IllegalArgumentException.class, () -> mcp.searchHsCodes(Map.of("chapter", "AB")), "MCP search_hs_codes bad chapter");
            assertThrows(IllegalArgumentException.class, () -> mcp.getHsTariff("../8517"), "MCP get_hs_tariff bad code");
            assertThrows(IllegalArgumentException.class, () -> mcp.getHsTariff(Map.of("hs_code", "8517", "cif_value", 100, "currency", "USD")), "MCP get_hs_tariff USD missing rate");
        } finally {
            mcpServer.stop(0);
        }
    }

    private static void testProceduresRestMcpAndValidation() throws Exception {
        // 1. Constants parity
        assertEquals("https://dichvucong.gov.vn/", LawConstants.DVCQG_SOURCE_URL_PREFIX, "DVCQG_SOURCE_URL_PREFIX");
        assertEquals(List.of("ministry", "province", "ward"), LawConstants.PROCEDURE_LEVELS, "PROCEDURE_LEVELS");
        assertEquals(
            List.of("expired", "partially_repealed", "amended", "not_yet_effective"),
            LawConstants.PROCEDURE_DRIFT_SEVERITIES,
            "PROCEDURE_DRIFT_SEVERITIES"
        );
        assertEquals(List.of("search_procedures", "get_procedure"), LawConstants.PROCEDURE_MCP_TOOL_NAMES, "PROCEDURE_MCP_TOOL_NAMES");
        assertEquals(22, LawConstants.CANONICAL_MCP_TOOLS.size(), "CANONICAL_MCP_TOOLS flipped to 22 in Stage B #477");

        // 2. Strict ProcedureCodeOrSlug validator
        assertTrue(CanonicalUri.isValidProcedureCodeOrSlug("1.002044"), "numeric dotted code");
        assertTrue(CanonicalUri.isValidProcedureCodeOrSlug("2.002043.H26"), "code with suffix");
        assertTrue(CanonicalUri.isValidProcedureCodeOrSlug("  2.002043.H26  "), "trimmed code");
        assertTrue(CanonicalUri.isValidProcedureCodeOrSlug("2-002043-dang-ky-thanh-lap-cong-ty-co-phan"), "canonical slug");
        assertTrue(CanonicalUri.isValidProcedureCodeOrSlug("a".repeat(200)), "200-char slug");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug(null), "null rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug(""), "empty rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("   "), "blank rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("."), "single dot rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug(".."), "double dot rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("..."), "triple dot rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("---"), "hyphens-only rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("___"), "underscores-only rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug(".leading"), "leading dot rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("_leading"), "leading underscore rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("-leading"), "leading hyphen rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("1..2"), "double dot rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("1..002044"), "embedded double dot rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("2.002043/extra"), "slash rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("2.002043\\extra"), "backslash rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("1.002044\n"), "newline rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("1.002044\t"), "tab rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("th\u1ee7-t\u1ee5c-01"), "non-ASCII rejected");
        assertTrue(!CanonicalUri.isValidProcedureCodeOrSlug("a".repeat(201)), "201-char slug rejected");

        // 3. Strict DVCQG source URL validator
        assertTrue(
            CanonicalUri.isValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044"),
            "valid DVCQG detail URL"
        );
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl(null), "null URL rejected");
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl(""), "empty URL rejected");
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl("http://dichvucong.gov.vn/p/home"), "HTTP rejected");
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl("https://dichvucong.gov.vn.evil.com/p/home"), "suffix hijack rejected");
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl("https://evil.com/https://dichvucong.gov.vn/"), "prefix hijack rejected");
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl("https://user:pass@dichvucong.gov.vn/p/home"), "userinfo rejected");
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl("https://dichvucong.gov.vn:8443/p/home"), "non-443 port rejected");
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home\n"), "newline rejected");
        assertTrue(!CanonicalUri.isValidDvcqgSourceUrl("https://dichvucong.gov.vn/p/home path"), "space rejected");

        String searchJson = """
            {
              "items": [
                {
                  "id": "01950000-0000-7000-8000-000000000601",
                  "dvcqg_id": "1002044",
                  "procedure_code": "1.002044",
                  "slug": "1-002044-dang-ky-thanh-lap-cong-ty-tnhh",
                  "name": "\u0110\u0103ng k\u00fd th\u00e0nh l\u1eadp c\u00f4ng ty tr\u00e1ch nhi\u1ec7m h\u1eefu h\u1ea1n",
                  "formality_type": "TTHC \u0111\u01b0\u1ee3c lu\u1eadt giao quy \u0111\u1ecbnh chi ti\u1ebft",
                  "state": "published",
                  "decision_number": "1322/Q\u0110-BKH\u0110T",
                  "decision_date": "2024-06-10",
                  "publication_date": "2024-06-12",
                  "promulgating_agency_code": "G12",
                  "promulgating_agency_name": "B\u1ed9 T\u00e0i ch\u00ednh",
                  "executing_agencies": "S\u1edf T\u00e0i ch\u00ednh",
                  "is_ministry": false,
                  "is_province": true,
                  "is_ward": false,
                  "is_other_agency": false,
                  "is_full_process": true,
                  "is_non_territorial": false,
                  "is_offline_only": false,
                  "categories": ["Th\u00e0nh l\u1eadp v\u00e0 ho\u1ea1t \u0111\u1ed9ng c\u1ee7a doanh nghi\u1ec7p"],
                  "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
                  "source_updated_at": "2026-12-20T08:00:00Z",
                  "legal_basis_count": 2,
                  "linked_legal_basis_count": 1,
                  "has_drift_alert": true
                }
              ],
              "pagination": { "page": 1, "page_size": 20, "total_items": 1, "total_pages": 1 },
              "filters": { "q": "\u0111\u0103ng k\u00fd doanh nghi\u1ec7p", "level": "province", "agency_code": "G12", "category": null, "full_process": true }
            }
            """;

        String detailJson = """
            {
              "id": "01950000-0000-7000-8000-000000000601",
              "dvcqg_id": "1002044",
              "procedure_code": "1.002044",
              "slug": "1-002044-dang-ky-thanh-lap-cong-ty-tnhh",
              "name": "\u0110\u0103ng k\u00fd th\u00e0nh l\u1eadp c\u00f4ng ty tr\u00e1ch nhi\u1ec7m h\u1eefu h\u1ea1n",
              "formality_type": "TTHC \u0111\u01b0\u1ee3c lu\u1eadt giao quy \u0111\u1ecbnh chi ti\u1ebft",
              "state": "published",
              "decision_number": "1322/Q\u0110-BKH\u0110T",
              "decision_date": "2024-06-10",
              "publication_date": "2024-06-12",
              "promulgating_agency_code": "G12",
              "promulgating_agency_name": "B\u1ed9 T\u00e0i ch\u00ednh",
              "executing_agencies": "S\u1edf T\u00e0i ch\u00ednh",
              "is_ministry": false,
              "is_province": true,
              "is_ward": false,
              "is_other_agency": false,
              "is_full_process": true,
              "is_non_territorial": false,
              "is_offline_only": false,
              "categories": ["Th\u00e0nh l\u1eadp v\u00e0 ho\u1ea1t \u0111\u1ed9ng c\u1ee7a doanh nghi\u1ec7p"],
              "source_url": "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044",
              "source_updated_at": "2026-12-20T08:00:00Z",
              "legal_basis_count": 1,
              "linked_legal_basis_count": 1,
              "has_drift_alert": true,
              "executing_agencies_details": [],
              "categories_details": [],
              "subject_types": [],
              "results": [],
              "execution_methods": [],
              "execution_steps": [],
              "execution_cases": [],
              "requirements_and_conditions": null,
              "legal_bases": [
                {
                  "id": "01950000-0000-7000-8000-000000000611",
                  "raw_code": "01/2021/N\u0110-CP",
                  "doc_number": "01/2021/N\u0110-CP",
                  "title": "Ngh\u1ecb \u0111\u1ecbnh v\u1ec1 \u0111\u0103ng k\u00fd doanh nghi\u1ec7p",
                  "ordinal": 0,
                  "doc_uri": "vn/nd/2021/01-2021-nd-cp",
                  "linked_doc_title": "Ngh\u1ecb \u0111\u1ecbnh 01/2021/N\u0110-CP",
                  "effectiveness_status": "amended",
                  "is_partially_repealed": false,
                  "drift_alert": true,
                  "drift_severity": "amended",
                  "drift_message": "V\u0103n b\u1ea3n c\u0103n c\u1ee9 ph\u00e1p l\u00fd \u0111\u00e3 \u0111\u01b0\u1ee3c s\u1eeda \u0111\u1ed5i, b\u1ed5 sung."
                }
              ],
              "attachments": [],
              "as_of_date": "2026-12-20",
              "content_sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
            }
            """;

        List<String> capturedPaths = Collections.synchronizedList(new ArrayList<>());
        List<String> capturedQueries = Collections.synchronizedList(new ArrayList<>());
        HttpServer restServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        restServer.createContext("/v1/law/", ex -> {
            String path = ex.getRequestURI().getRawPath();
            String query = ex.getRequestURI().getRawQuery();
            capturedPaths.add(ex.getRequestMethod() + " " + path);
            capturedQueries.add(query != null ? query : "");
            if ("GET".equals(ex.getRequestMethod()) && "/v1/law/procedures".equals(path)) {
                sendJson(ex, 200, searchJson);
                return;
            }
            if ("GET".equals(ex.getRequestMethod()) && "/v1/law/procedures/1.002044".equals(path)) {
                sendJson(ex, 200, detailJson);
                return;
            }
            sendJson(ex, 404, "{\"error\":{\"code\":\"NOT_FOUND\",\"message\":\"not found\"}}");
        });
        restServer.start();
        try {
            String baseUrl = "http://127.0.0.1:" + restServer.getAddress().getPort() + "/v1/law";
            DosLawClient client = DosLawClient.builder("dos_sk_proc_test")
                .baseUrl(baseUrl)
                .maxRetries(0)
                .build();

            Map<String, Object> searchRes = client.searchProcedures(Map.of(
                "q", "  \u0111\u0103ng k\u00fd doanh nghi\u1ec7p  ",
                "level", "PROVINCE",
                "agency_code", "G12",
                "full_process", true,
                "page", 1,
                "page_size", 20
            ));
            assertEquals(1, Json.asArray(searchRes.get("items")).size(), "searchProcedures items size");
            assertTrue(capturedQueries.get(0).contains("level=province"), "level normalized to lowercase");
            assertTrue(capturedQueries.get(0).contains("full_process=true"), "full_process encoded");
            assertTrue(capturedQueries.get(0).contains("page_size=20"), "page_size encoded");

            Map<String, Object> emptySearch = client.searchProcedures();
            assertEquals(1, Json.asArray(emptySearch.get("items")).size(), "empty searchProcedures");

            Map<String, Object> detail = client.getProcedure("  1.002044  ", "2026-12-20");
            assertEquals("1.002044", detail.get("procedure_code"), "getProcedure code");
            assertEquals("2026-12-20", detail.get("as_of_date"), "getProcedure as_of_date");

            Map<String, Object> detailNoDate = client.getProcedure("1.002044");
            assertEquals("1.002044", detailNoDate.get("procedure_code"), "getProcedure without date");

            // Client-side validation guards
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("q", "a".repeat(201))), "q > 200");
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("level", "district")), "invalid level");
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("agency_code", "A".repeat(65))), "agency_code > 64");
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("category", "c".repeat(201))), "category > 200");
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("full_process", "yes")), "non-boolean full_process");
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("page", 0)), "page < 1");
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("page", 1001)), "page > 1000");
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("page_size", 0)), "page_size < 1");
            assertThrows(IllegalArgumentException.class, () -> client.searchProcedures(Map.of("page_size", 51)), "page_size > 50");
            assertThrows(IllegalArgumentException.class, () -> client.getProcedure(".."), "dot-dot code");
            assertThrows(IllegalArgumentException.class, () -> client.getProcedure("2.002043/extra"), "slash code");
            assertThrows(IllegalArgumentException.class, () -> client.getProcedure("1.002044", "2026-13-01"), "invalid as_of_date");
        } finally {
            restServer.stop(0);
        }

        // 4. MCP search_procedures & get_procedure
        List<String> calledTools = Collections.synchronizedList(new ArrayList<>());
        HttpServer mcpServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        mcpServer.createContext("/mcp/law", ex -> {
            String reqBody = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            Map<String, Object> rpc = Json.parseObject(reqBody);
            String method = Json.asString(rpc.get("method"));
            Object id = rpc.get("id");
            if ("initialize".equals(method)) {
                ex.getResponseHeaders().add("Mcp-Session-Id", "sess-proc-java");
                sendJson(ex, 200, Json.stringify(Map.of("jsonrpc", "2.0", "id", id, "result", Map.of("protocolVersion", "2025-03-26", "capabilities", Map.of()))));
                return;
            }
            if ("notifications/initialized".equals(method)) {
                ex.sendResponseHeaders(202, -1);
                ex.close();
                return;
            }
            if ("tools/call".equals(method)) {
                Map<String, Object> params = Json.asObject(rpc.get("params"));
                String toolName = Json.asString(params.get("name"));
                calledTools.add(toolName);
                String sc = "search_procedures".equals(toolName) ? searchJson : detailJson;
                sendJson(ex, 200, "{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":{\"content\":[{\"type\":\"text\",\"text\":\"ok\"}],\"structuredContent\":" + sc + ",\"isError\":false}}");
                return;
            }
            sendJson(ex, 400, "{\"jsonrpc\":\"2.0\",\"id\":0,\"error\":{\"code\":-32601,\"message\":\"unknown\"}}");
        });
        mcpServer.start();
        try {
            String endpoint = "http://127.0.0.1:" + mcpServer.getAddress().getPort() + "/mcp/law";
            DosLawMcpClient mcp = DosLawMcpClient.builder("dos_sk_proc_mcp")
                .endpoint(endpoint)
                .maxRetries(0)
                .build();
            mcp.initialize();

            DosLawMcpClient.ToolCallResult mcpSearch = mcp.searchProcedures(Map.of("level", "province", "page", 1, "page_size", 20));
            assertEquals(1, Json.asArray(mcpSearch.structuredContent().get("items")).size(), "MCP search_procedures items");

            DosLawMcpClient.ToolCallResult mcpDetail = mcp.getProcedure("1.002044", "2026-12-20");
            assertEquals("1.002044", mcpDetail.structuredContent().get("procedure_code"), "MCP get_procedure code");
            assertEquals(List.of("search_procedures", "get_procedure"), calledTools, "MCP procedure tools called");

            assertThrows(IllegalArgumentException.class, () -> mcp.searchProcedures(Map.of("page_size", 51)), "MCP search_procedures page_size > 50");
            assertThrows(IllegalArgumentException.class, () -> mcp.getProcedure("..."), "MCP get_procedure invalid code");
            assertThrows(IllegalArgumentException.class, () -> mcp.getProcedure("1.002044", "bad-date"), "MCP get_procedure invalid date");
        } finally {
            mcpServer.stop(0);
        }
    }

    private static void sendJson(HttpExchange ex, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().add("Content-Type", "application/json");
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }
}
