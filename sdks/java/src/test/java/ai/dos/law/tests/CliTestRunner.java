package ai.dos.law.tests;

import ai.dos.law.DosLawCheckCli;
import ai.dos.law.Json;
import ai.dos.law.LawConstants;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;

/**
 * Standalone zero-dependency test runner for {@link DosLawCheckCli}.
 */
public final class CliTestRunner {

    private static final String FAKE_SECRET = "dos_sk_java_cli_test_secret_9876543210";
    private static final List<String> EXPECTED_MCP_STEPS = List.of(
        "initialize",
        "tools/list",
        "tools/call:search_laws",
        "tools/call:verify_citation",
        "tools/call:check_effectiveness",
        "tools/call:assess_regulatory_impact",
        "tools/call:search_precedents",
        "tools/call:search_templates"
    );

    private static int passed = 0;
    private static int failed = 0;
    private static final List<String> failures = new ArrayList<>();

    private record CliResult(int exitCode, String stdout, String stderr) {
    }

    /**
     * Runs all {@link DosLawCheckCli} unit and loopback integration tests.
     *
     * @param args unused CLI arguments
     */
    public static void main(String[] args) {
        run("version and help flags", CliTestRunner::testVersionAndHelp);
        run("secret redaction helper", CliTestRunner::testSecretRedaction);
        run("doctor --mock --json & --offline --json", CliTestRunner::testDoctor);
        run("mcp-test --mock --all --json & subscribe_changes guard", CliTestRunner::testMcpTest);
        run("templates --validate-id & --check-url offline parity", CliTestRunner::testTemplatesOffline);
        run("templates --docx loopback export & overwrite guard", CliTestRunner::testTemplatesDocxLoopback);
        run("catalog pre-HTTP validation, degraded warning & JSON purity", CliTestRunner::testCatalog);

        System.out.println("========================================");
        System.out.println("dos-law-java CliTestRunner: " + passed + " passed, " + failed + " failed");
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

    private static CliResult invoke(List<String> args, Map<String, String> envMap) {
        ByteArrayOutputStream outBuf = new ByteArrayOutputStream();
        ByteArrayOutputStream errBuf = new ByteArrayOutputStream();
        PrintStream outPs = new PrintStream(outBuf, true, StandardCharsets.UTF_8);
        PrintStream errPs = new PrintStream(errBuf, true, StandardCharsets.UTF_8);
        Function<String, String> env = k -> envMap == null ? null : envMap.get(k);
        int code = DosLawCheckCli.run(args.toArray(new String[0]), outPs, errPs, env);
        return new CliResult(
            code,
            outBuf.toString(StandardCharsets.UTF_8),
            errBuf.toString(StandardCharsets.UTF_8)
        );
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

    private static void assertNoSecretLeak(CliResult res, String label) {
        assertTrue(!res.stdout().contains(FAKE_SECRET), label + " leaked raw secret on stdout");
        assertTrue(!res.stderr().contains(FAKE_SECRET), label + " leaked raw secret on stderr");
    }

    // -------------------------------------------------------------------------
    // 1. --version & --help
    // -------------------------------------------------------------------------

    private static void testVersionAndHelp() {
        CliResult v1 = invoke(List.of("--version"), Map.of());
        assertEquals(0, v1.exitCode(), "--version exit code");
        assertEquals("dos-law-check " + LawConstants.SDK_VERSION, v1.stdout().trim(), "--version output");

        CliResult v2 = invoke(List.of("-V"), Map.of());
        assertEquals(0, v2.exitCode(), "-V exit code");
        assertEquals("dos-law-check " + LawConstants.SDK_VERSION, v2.stdout().trim(), "-V output");

        CliResult h = invoke(List.of("--help"), Map.of());
        assertEquals(0, h.exitCode(), "--help exit code");
        assertTrue(h.stdout().contains("doctor"), "--help mentions doctor");
        assertTrue(h.stdout().contains("mcp-test"), "--help mentions mcp-test");
        assertTrue(h.stdout().contains("templates"), "--help mentions templates");
        assertTrue(h.stdout().contains("catalog"), "--help mentions catalog");
        assertTrue(h.stdout().contains("api.dos.ai/v1/law"), "--help mentions canonical REST host");
        assertTrue(!h.stdout().contains("law." + "dos.ai"), "--help must not mention retired host");

        CliResult unknown = invoke(List.of("nonexistent-cmd"), Map.of("DOS_API_KEY", FAKE_SECRET));
        assertEquals(2, unknown.exitCode(), "unknown subcommand exit 2");
        assertNoSecretLeak(unknown, "unknown subcommand");
    }

    // -------------------------------------------------------------------------
    // 2. Secret redaction
    // -------------------------------------------------------------------------

    private static void testSecretRedaction() {
        String raw = "Authorization: Bearer super_secret_tok X-API-Key: my_custom_secret \"X-API-Key\": \"json_key_val\" key=" + FAKE_SECRET;
        String redacted = DosLawCheckCli.redactSecrets(raw, List.of("my_custom_secret", FAKE_SECRET));
        assertTrue(!redacted.contains("super_secret_tok"), "Bearer token redacted");
        assertTrue(!redacted.contains("my_custom_secret"), "X-API-Key redacted");
        assertTrue(!redacted.contains("json_key_val"), "JSON X-API-Key redacted");
        assertTrue(!redacted.contains(FAKE_SECRET), "dos_sk_ secret redacted");
        assertTrue(redacted.contains("Bearer [REDACTED]"), "Bearer placeholder present");
        assertTrue(redacted.contains("X-API-Key: [REDACTED]"), "X-API-Key placeholder present");
        assertTrue(redacted.contains("dos_sk_[REDACTED]"), "dos_sk_ placeholder present");

        // Verify --api-key flag value is redacted in CLI output
        CliResult flagRes = invoke(
            List.of("doctor", "--offline", "--api-key", FAKE_SECRET, "--json"),
            Map.of()
        );
        assertEquals(0, flagRes.exitCode(), "doctor --offline --api-key exit 0");
        assertNoSecretLeak(flagRes, "doctor --offline --api-key");
    }

    // -------------------------------------------------------------------------
    // 3. doctor
    // -------------------------------------------------------------------------

    private static void testDoctor() {
        CliResult mockRes = invoke(List.of("doctor", "--mock", "--json"), Map.of("DOS_API_KEY", FAKE_SECRET));
        assertEquals(0, mockRes.exitCode(), "doctor --mock --json exit 0: " + mockRes.stderr());
        assertNoSecretLeak(mockRes, "doctor --mock --json");
        Map<String, Object> mockReport = Json.parseObject(mockRes.stdout());
        assertEquals(Boolean.TRUE, mockReport.get("ok"), "doctor mock ok");
        assertEquals("mock", mockReport.get("mode"), "doctor mock mode");
        assertEquals(LawConstants.SDK_VERSION, mockReport.get("version"), "doctor mock version");
        assertEquals(LawConstants.SDK_VERSION, mockReport.get("sdk_version"), "doctor mock sdk_version");
        List<Object> checks = Json.asArray(mockReport.get("checks"));
        assertTrue(checks.size() >= 6, "doctor mock checks count");
        boolean foundRestHealth = false;
        boolean foundMcp = false;
        for (Object obj : checks) {
            Map<String, Object> c = Json.asObject(obj);
            if ("rest_health".equals(c.get("name")) && "pass".equals(c.get("status"))) {
                foundRestHealth = true;
            }
            if ("mcp_handshake".equals(c.get("name")) && "pass".equals(c.get("status"))) {
                foundMcp = true;
            }
        }
        assertTrue(foundRestHealth, "doctor mock rest_health passed");
        assertTrue(foundMcp, "doctor mock mcp_handshake passed");

        CliResult offlineRes = invoke(List.of("doctor", "--offline", "--json"), Map.of("DOS_API_KEY", FAKE_SECRET));
        assertEquals(0, offlineRes.exitCode(), "doctor --offline --json exit 0");
        assertNoSecretLeak(offlineRes, "doctor --offline --json");
        Map<String, Object> offlineReport = Json.parseObject(offlineRes.stdout());
        assertEquals(Boolean.TRUE, offlineReport.get("ok"), "doctor offline ok");
        assertEquals("offline", offlineReport.get("mode"), "doctor offline mode");

        // Cleartext non-loopback http:// rejected
        CliResult badUrlRes = invoke(
            List.of("doctor", "--offline", "--base-url", "http://api.example.com/v1/law", "--json"),
            Map.of()
        );
        assertEquals(1, badUrlRes.exitCode(), "doctor non-loopback http:// must fail");
        Map<String, Object> badUrlReport = Json.parseObject(badUrlRes.stdout());
        assertEquals(Boolean.FALSE, badUrlReport.get("ok"), "doctor bad URL ok=false");

        // Mutually exclusive --mock & --offline
        CliResult conflict = invoke(List.of("doctor", "--mock", "--offline"), Map.of());
        assertEquals(2, conflict.exitCode(), "doctor --mock --offline exit 2");
    }

    // -------------------------------------------------------------------------
    // 4. mcp-test
    // -------------------------------------------------------------------------

    private static void testMcpTest() {
        CliResult res = invoke(List.of("mcp-test", "--mock", "--all", "--json"), Map.of("DOS_API_KEY", FAKE_SECRET));
        assertEquals(0, res.exitCode(), "mcp-test --mock --all --json exit 0: " + res.stderr());
        assertNoSecretLeak(res, "mcp-test --mock --all --json");

        Map<String, Object> report = Json.parseObject(res.stdout());
        assertEquals(Boolean.TRUE, report.get("ok"), "mcp-test ok");
        assertEquals("mock", report.get("mode"), "mcp-test mode");
        assertEquals("2025-03-26", report.get("protocol_version"), "mcp-test protocol_version");
        assertEquals(18L, Json.asLong(report.get("tool_count")), "mcp-test tool_count == 18");
        assertEquals(18L, Json.asLong(report.get("expected_tool_count")), "mcp-test expected_tool_count == 18");
        assertEquals(0, Json.asArray(report.get("missing_tools")).size(), "mcp-test missing_tools empty");

        List<Object> steps = Json.asArray(report.get("steps"));
        List<String> stepNames = new ArrayList<>();
        for (Object item : steps) {
            Map<String, Object> s = Json.asObject(item);
            assertEquals(Boolean.TRUE, s.get("ok"), "mcp-test step ok: " + s.get("name"));
            stepNames.add(Json.asString(s.get("name")));
        }
        assertEquals(EXPECTED_MCP_STEPS, stepNames, "mcp-test exact 8 step names");
        assertTrue(!stepNames.contains("tools/call:subscribe_changes"), "mcp-test never calls subscribe_changes");

        // Guard against calling mutating subscribe_changes explicitly
        CliResult subRes = invoke(List.of("mcp-test", "--mock", "--tool", "subscribe_changes"), Map.of());
        assertEquals(2, subRes.exitCode(), "mcp-test refuses subscribe_changes with exit 2");

        // Single --tool with custom --args JSON
        CliResult singleRes = invoke(
            List.of("mcp-test", "--mock", "--tool", "search_laws", "--args", "{\"query\":\"thuế GTGT\"}", "--json"),
            Map.of()
        );
        assertEquals(0, singleRes.exitCode(), "mcp-test --mock --tool search_laws --args exit 0");
        Map<String, Object> singleReport = Json.parseObject(singleRes.stdout());
        assertEquals(Boolean.TRUE, singleReport.get("ok"), "single tool report ok");
    }

    // -------------------------------------------------------------------------
    // 5. templates offline validators
    // -------------------------------------------------------------------------

    private static void testTemplatesOffline() {
        List<String> validIds = List.of("proc:1.002345", "app:ver-2026-01", "curated:hop-dong-lao-dong");
        List<String> invalidIds = List.of("bad", "proc:../etc", "curated:UPPER", "unknown:12345");

        for (String id : validIds) {
            CliResult res = invoke(List.of("templates", "--validate-id", id, "--json"), Map.of());
            assertEquals(0, res.exitCode(), "valid template ID " + id);
            assertEquals(Boolean.TRUE, Json.parseObject(res.stdout()).get("valid"), "valid=true for " + id);
        }
        for (String id : invalidIds) {
            CliResult res = invoke(List.of("templates", "--validate-id", id, "--json"), Map.of());
            assertEquals(1, res.exitCode(), "invalid template ID " + id);
            assertEquals(Boolean.FALSE, Json.parseObject(res.stdout()).get("valid"), "valid=false for " + id);
        }

        List<String> validUrls = List.of(
            "https://dichvucong.gov.vn/files/mau-01.docx",
            "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx",
            "https://quochoi.vn/documents/bieu-mau.pdf"
        );
        List<String> rejectedUrls = List.of(
            "http://dichvucong.gov.vn/files/mau-01.docx",
            "javascript:alert(1)",
            "https://user:pass@dichvucong.gov.vn/f.pdf",
            "https://evil.example.com/dichvucong.gov.vn/f.pdf",
            "https://dichvucong.gov.vn:8443/f.pdf"
        );

        for (String url : validUrls) {
            CliResult res = invoke(List.of("templates", "--check-url", url, "--json"), Map.of());
            assertEquals(0, res.exitCode(), "valid gov URL " + url);
            assertEquals(Boolean.TRUE, Json.parseObject(res.stdout()).get("valid"), "valid=true for " + url);
        }
        for (String url : rejectedUrls) {
            CliResult res = invoke(List.of("templates", "--check-url", url, "--json"), Map.of());
            assertEquals(1, res.exitCode(), "rejected URL " + url);
            assertEquals(Boolean.FALSE, Json.parseObject(res.stdout()).get("valid"), "valid=false for " + url);
        }
    }

    // -------------------------------------------------------------------------
    // 6. templates --docx loopback export
    // -------------------------------------------------------------------------

    private static void testTemplatesDocxLoopback() throws Exception {
        byte[] fakeDocx = new byte[] { 0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00 };
        AtomicReference<byte[]> payloadRef = new AtomicReference<>(fakeDocx);
        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        srv.createContext("/v1/law/templates/", ex -> {
            try {
                byte[] body = payloadRef.get();
                ex.getResponseHeaders().set(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                );
                ex.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"../../mau-hdld.docx\"");
                ex.sendResponseHeaders(200, body.length);
                try (OutputStream os = ex.getResponseBody()) {
                    os.write(body);
                }
            } finally {
                ex.close();
            }
        });
        srv.start();
        Path tmpDir = Files.createTempDirectory("dos-law-cli-docx-");
        try {
            String baseUrl = "http://127.0.0.1:" + srv.getAddress().getPort() + "/v1/law";
            Path outFile = tmpDir.resolve("contract.docx");

            CliResult dl = invoke(
                List.of("templates", "--docx", "curated:hop-dong-lao-dong", "--out", outFile.toString(), "--base-url", baseUrl, "--json"),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(0, dl.exitCode(), "templates --docx download exit 0: " + dl.stderr());
            assertNoSecretLeak(dl, "templates --docx");
            Map<String, Object> parsed = Json.parseObject(dl.stdout());
            assertEquals(Boolean.TRUE, parsed.get("ok"), "docx ok");
            assertEquals("mau-hdld.docx", parsed.get("filename"), "sanitized filename");
            assertEquals(fakeDocx.length, Files.readAllBytes(outFile).length, "written file length");

            // Refuses overwrite without --force
            CliResult noForce = invoke(
                List.of("templates", "--docx", "curated:hop-dong-lao-dong", "--out", outFile.toString(), "--base-url", baseUrl),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(1, noForce.exitCode(), "templates --docx refuses overwrite without --force");

            // Overwrites with --force
            CliResult withForce = invoke(
                List.of("templates", "--docx", "curated:hop-dong-lao-dong", "--out", outFile.toString(), "--force", "--base-url", baseUrl),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(0, withForce.exitCode(), "templates --docx overwrites with --force");

            // Refuses directory output path
            CliResult dirOut = invoke(
                List.of("templates", "--docx", "curated:hop-dong-lao-dong", "--out", tmpDir.toString(), "--force", "--base-url", baseUrl),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(1, dirOut.exitCode(), "templates --docx refuses directory --out");

            // Refuses symlink output path
            Path symlinkPath = tmpDir.resolve("link.docx");
            Files.createSymbolicLink(symlinkPath, outFile);
            CliResult symOut = invoke(
                List.of("templates", "--docx", "curated:hop-dong-lao-dong", "--out", symlinkPath.toString(), "--force", "--base-url", baseUrl),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(1, symOut.exitCode(), "templates --docx refuses symlink --out");

            // Rejects non-PKZIP binary payload
            payloadRef.set("not-a-zip-file".getBytes(StandardCharsets.UTF_8));
            CliResult badPk = invoke(
                List.of("templates", "--docx", "curated:hop-dong-lao-dong", "--base-url", baseUrl),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(1, badPk.exitCode(), "templates --docx rejects non-PKZIP payload");
        } finally {
            srv.stop(0);
            try (var walk = Files.walk(tmpDir)) {
                walk.sorted((a, b) -> b.compareTo(a))
                    .forEach(p -> {
                        try {
                            Files.deleteIfExists(p);
                        } catch (Exception ignored) {
                            // cleanup best effort
                        }
                    });
            }
        }
    }

    // -------------------------------------------------------------------------
    // 7. catalog pre-HTTP validation, degraded warning & JSON purity
    // -------------------------------------------------------------------------

    private static void testCatalog() throws Exception {
        AtomicInteger hits = new AtomicInteger(0);
        AtomicReference<String> lastQuery = new AtomicReference<>("");

        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        srv.createContext("/v1/law/catalog", ex -> {
            try {
                hits.incrementAndGet();
                lastQuery.set(ex.getRequestURI().getRawQuery() == null ? "" : ex.getRequestURI().getRawQuery());
                String payload = """
                    {
                      "as_of_date": "2026-01-01",
                      "degraded": true,
                      "items": [
                        {
                          "doc_uri": "vn/nd/2020/123-nd-cp",
                          "doc_type": "nd",
                          "doc_number": "123/2020/NĐ-CP",
                          "title": "Nghị định về hóa đơn, chứng từ",
                          "issuer": "Chính phủ",
                          "effectiveness_status": "effective",
                          "quality_tier": "gold"
                        }
                      ],
                      "pagination": { "page": 1, "limit": 10, "total_items": 1, "total_pages": 1 },
                      "facets": { "total_documents": 1 }
                    }
                    """;
                byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
                ex.getResponseHeaders().set("Cache-Control", "no-store");
                ex.sendResponseHeaders(200, bytes.length);
                try (OutputStream os = ex.getResponseBody()) {
                    os.write(bytes);
                }
            } finally {
                ex.close();
            }
        });
        srv.start();
        try {
            String baseUrl = "http://127.0.0.1:" + srv.getAddress().getPort() + "/v1/law";
            String over160 = "a".repeat(161);

            // 1. q > 160 rejected BEFORE HTTP call with exit code 2
            CliResult longRes = invoke(
                List.of("catalog", "--q", over160, "--base-url", baseUrl),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(2, longRes.exitCode(), "catalog q>160 exit 2");
            assertEquals(0, hits.get(), "catalog q>160 must NOT call HTTP");
            assertNoSecretLeak(longRes, "catalog q>160");

            // 2. Conflicting positional & --q rejected BEFORE HTTP call with exit code 2
            CliResult conflictRes = invoke(
                List.of("catalog", "hóa đơn", "--q", "thuế GTGT", "--base-url", baseUrl),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(2, conflictRes.exitCode(), "catalog conflicting query exit 2");
            assertEquals(0, hits.get(), "catalog conflicting query must NOT call HTTP");

            // 3. Cleartext non-loopback http:// (including DNS-rebinding 127.0.0.1.nip.io) rejected BEFORE HTTP call with exit code 2
            CliResult badUrlRes = invoke(
                List.of("catalog", "--q", "hóa đơn", "--base-url", "http://api.example.com/v1/law"),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(2, badUrlRes.exitCode(), "catalog non-loopback http:// exit 2");
            assertEquals(0, hits.get(), "catalog non-loopback http:// must NOT call HTTP");

            CliResult dnsRebindRes = invoke(
                List.of("catalog", "--q", "hóa đơn", "--base-url", "http://127.0.0.1.nip.io/v1/law"),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(2, dnsRebindRes.exitCode(), "catalog 127.0.0.1.nip.io http:// exit 2 (zero DNS lookup)");
            assertEquals(0, hits.get(), "catalog 127.0.0.1.nip.io must NOT call HTTP");

            // 4. Human mode forwards trimmed q and prints exact degraded warning line
            CliResult humanRes = invoke(
                List.of("catalog", "--q", "  hóa đơn  ", "--base-url", baseUrl),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(0, humanRes.exitCode(), "catalog human mode exit 0: " + humanRes.stderr());
            assertEquals(1, hits.get(), "catalog human mode 1 HTTP hit");
            assertTrue(lastQuery.get().contains("q="), "catalog forwarded q param");
            assertTrue(
                humanRes.stdout().contains(DosLawCheckCli.DEGRADED_WARNING_LINE),
                "catalog human mode prints exact degraded warning line"
            );
            assertNoSecretLeak(humanRes, "catalog human mode");

            // 5. --json mode stays pure valid JSON with degraded: true
            CliResult jsonRes = invoke(
                List.of("catalog", "--q", "hóa đơn", "--base-url", baseUrl, "--json"),
                Map.of("DOS_API_KEY", FAKE_SECRET)
            );
            assertEquals(0, jsonRes.exitCode(), "catalog --json exit 0: " + jsonRes.stderr());
            assertTrue(
                !jsonRes.stdout().contains(DosLawCheckCli.DEGRADED_WARNING_LINE),
                "catalog --json stdout must not include warning banner"
            );
            Map<String, Object> parsed = Json.parseObject(jsonRes.stdout());
            assertEquals(Boolean.TRUE, parsed.get("degraded"), "catalog --json preserves degraded=true");
            assertNoSecretLeak(jsonRes, "catalog --json");
        } finally {
            srv.stop(0);
        }
    }
}
