package ai.dos.law;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Function;
import java.util.regex.Pattern;

/**
 * Zero-dependency Java 17+ / Kotlin CLI ({@code dos-law-check}) for the DOS Legal Core REST v1 API
 * ({@code https://api.dos.ai/v1/law}) and Streamable HTTP MCP {@code 2025-03-26}
 * ({@code https://api.dos.ai/mcp/law}).
 *
 * <p>Provides full parity with the TypeScript, Python, Go, Rust, .NET, and PHP {@code dos-law-check}
 * CLIs across six subcommands: {@code doctor}, {@code mcp-test}, {@code templates},
 * {@code catalog}, {@code hs}, and {@code procedures}. All stdout and stderr output passes through secret redaction so API keys
 * ({@code dos_sk_...}), Bearer tokens, and {@code X-API-Key} headers are never leaked.
 */
public final class DosLawCheckCli {

    /** Canonical CLI executable display name. */
    public static final String CLI_NAME = "dos-law-check";

    /** Default environment variable consulted for the DOS Legal API key. */
    public static final String DEFAULT_API_KEY_ENV = "DOS_API_KEY";

    /** Exact warning line emitted in human output when {@code GET /catalog} returns {@code degraded: true}. */
    public static final String DEGRADED_WARNING_LINE =
        "Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store).";

    private static final int DEFAULT_TIMEOUT_MS = 15_000;
    private static final int MIN_TIMEOUT_MS = 100;
    private static final int MAX_TIMEOUT_MS = 120_000;
    private static final String MOCK_DOCTOR_API_KEY = "dos_sk_mock_loopback_doctor";
    private static final String MOCK_MCP_API_KEY = "dos_sk_mock_loopback_mcptest";
    private static final byte[] PKZIP_MAGIC = new byte[] { 0x50, 0x4B, 0x03, 0x04 };

    private static final Pattern DOS_SK_PATTERN = Pattern.compile("dos_sk_[A-Za-z0-9_.-]+");
    private static final Pattern BEARER_PATTERN = Pattern.compile("(?i)Bearer\\s+[^\\s\"',;}\\]]+");
    private static final Pattern X_API_KEY_PATTERN = Pattern.compile("(?i)(X-API-Key\"?\\s*[:=]\\s*\"?)[^\\s\"',;}\\]]+");
    private static final Pattern ISO_DATE_PATTERN = Pattern.compile("\\A\\d{4}-\\d{2}-\\d{2}\\z");
    private static final Pattern DECIMAL_NUMBER_PATTERN =
        Pattern.compile("\\A[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?\\z");
    private static final Pattern IPV4_LOOPBACK_PATTERN = Pattern.compile("\\A127\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\z");

    private record SmokeToolSpec(String name, Map<String, Object> args) {
    }

    private static final List<SmokeToolSpec> SAFE_READ_ONLY_SMOKE_TOOLS = List.of(
        new SmokeToolSpec("search_laws", orderedMap("query", "hóa đơn điện tử", "limit", 1)),
        new SmokeToolSpec("verify_citation", orderedMap(
            "claim_text", "Hóa đơn điện tử phải được lập khi bán hàng hóa, cung cấp dịch vụ.",
            "cited_doc_number", "123/2020/ND-CP",
            "cited_article", "10",
            "as_of_date", "2026-01-01"
        )),
        new SmokeToolSpec("check_effectiveness", orderedMap(
            "doc_uri_or_node_uri", "vn/nd/2020/123-nd-cp",
            "as_of_date", "2026-01-01"
        )),
        new SmokeToolSpec("assess_regulatory_impact", orderedMap(
            "node_uri", "vn/nd/2020/123-nd-cp/art-10",
            "date_a", "2024-01-01",
            "date_b", "2025-07-01",
            "entity_profile", orderedMap("entity_type", "sme"),
            "domains", List.of("tax", "e-invoices")
        )),
        new SmokeToolSpec("search_precedents", orderedMap(
            "domain", "dan-su",
            "status", "active",
            "limit", 5
        )),
        new SmokeToolSpec("search_templates", orderedMap(
            "q", "hợp đồng",
            "status", "valid",
            "limit", 5
        ))
    );

    private DosLawCheckCli() {
    }

    /**
     * CLI entrypoint for direct invocation via {@code java -cp ... ai.dos.law.DosLawCheckCli}.
     *
     * @param args command-line arguments
     */
    public static void main(String[] args) {
        int code = run(args, System.out, System.err);
        System.exit(code);
    }

    /**
     * Executes the CLI using {@link System#getenv(String)} for environment lookups and writes all
     * redacted output to the provided streams.
     *
     * @param args command-line arguments (may be {@code null} or empty)
     * @param out  standard output stream
     * @param err  standard error stream
     * @return POSIX exit code ({@code 0} on success, {@code 1} on check/API failure, {@code 2} on usage/validation error)
     */
    public static int run(String[] args, PrintStream out, PrintStream err) {
        return run(args, out, err, System::getenv);
    }

    /**
     * Executes the CLI with an injectable environment lookup function for deterministic testing.
     *
     * @param args      command-line arguments (may be {@code null} or empty)
     * @param out       standard output stream
     * @param err       standard error stream
     * @param envLookup environment variable resolver (may return {@code null} when unset)
     * @return POSIX exit code ({@code 0} on success, {@code 1} on check/API failure, {@code 2} on usage/validation error)
     */
    public static int run(String[] args, PrintStream out, PrintStream err, Function<String, String> envLookup) {
        Objects.requireNonNull(out, "out must not be null");
        Objects.requireNonNull(err, "err must not be null");
        Function<String, String> env = envLookup != null ? envLookup : System::getenv;
        String[] safeArgs = args != null ? args : new String[0];

        if (safeArgs.length == 0) {
            out.println(topLevelHelp());
            return 0;
        }

        String first = safeArgs[0];
        if ("--version".equals(first) || "-V".equals(first) || "-v".equals(first)) {
            out.println(CLI_NAME + " " + LawConstants.SDK_VERSION);
            return 0;
        }
        if ("--help".equals(first) || "-h".equals(first) || "help".equals(first)) {
            out.println(topLevelHelp());
            return 0;
        }

        String[] subArgs = new String[safeArgs.length - 1];
        System.arraycopy(safeArgs, 1, subArgs, 0, subArgs.length);

        return switch (first) {
            case "doctor" -> runDoctor(subArgs, out, err, env);
            case "mcp-test" -> runMcpTest(subArgs, out, err, env);
            case "templates" -> runTemplates(subArgs, out, err, env);
            case "catalog" -> runCatalog(subArgs, out, err, env);
            case "hs" -> runHs(subArgs, out, err, env);
            case "procedures" -> runProcedures(subArgs, out, err, env);
            default -> {
                List<String> baseSecrets = collectBaseSecrets(env, null);
                err.println(redactSecrets(
                    "Error: unknown subcommand \"" + first + "\". Run \"" + CLI_NAME + " --help\" for usage.",
                    baseSecrets
                ));
                yield 2;
            }
        };
    }

    /**
     * Redacts DOS API keys ({@code dos_sk_...}), {@code Authorization: Bearer} tokens,
     * {@code X-API-Key} headers, and any explicit secret literals from {@code text}.
     *
     * @param text            raw output string (may be {@code null})
     * @param explicitSecrets additional literal secrets to scrub (may be {@code null})
     * @return redacted string safe for stdout/stderr logging
     */
    public static String redactSecrets(String text, List<String> explicitSecrets) {
        if (text == null || text.isEmpty()) {
            return text == null ? "" : text;
        }
        String out = BEARER_PATTERN.matcher(text).replaceAll("Bearer [REDACTED]");
        out = X_API_KEY_PATTERN.matcher(out).replaceAll("$1[REDACTED]");
        out = DOS_SK_PATTERN.matcher(out).replaceAll("dos_sk_[REDACTED]");
        if (explicitSecrets != null && !explicitSecrets.isEmpty()) {
            List<String> candidates = new ArrayList<>();
            Set<String> seen = new LinkedHashSet<>();
            for (String s : explicitSecrets) {
                if (s == null) {
                    continue;
                }
                for (String variant : new String[] { s, s.trim() }) {
                    if (variant.length() >= 4 && seen.add(variant)) {
                        candidates.add(variant);
                    }
                }
            }
            candidates.sort(Comparator.comparingInt(String::length).reversed());
            for (String secret : candidates) {
                out = out.replace(secret, "[REDACTED]");
            }
        }
        return out;
    }

    /**
     * Validates an endpoint URL, allowing {@code https://} for any host or {@code http://} strictly
     * for loopback hosts ({@code localhost}, {@code 127.0.0.1}, {@code [::1]}).
     *
     * @param rawUrl   raw endpoint URL
     * @param flagName CLI flag name for error messages
     * @return normalized URL with trailing slashes removed
     * @throws IllegalArgumentException if the URL fails security or syntax validation
     */
    public static String validateEndpointUrl(String rawUrl, String flagName) {
        if (rawUrl == null) {
            throw new IllegalArgumentException(flagName + " must not be empty.");
        }
        for (int i = 0; i < rawUrl.length(); i++) {
            char c = rawUrl.charAt(i);
            if (c < 0x20 || c == 0x7F) {
                throw new IllegalArgumentException(flagName + " must not contain control characters.");
            }
        }
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) {
            throw new IllegalArgumentException(flagName + " must not be empty.");
        }
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
                throw new IllegalArgumentException(flagName + " must not contain whitespace.");
            }
        }
        URI parsed;
        try {
            parsed = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("invalid " + flagName + ": " + ex.getMessage(), ex);
        }
        if (parsed.getRawUserInfo() != null && !parsed.getRawUserInfo().isEmpty()) {
            throw new IllegalArgumentException(flagName + " must not include embedded credentials.");
        }
        String rawAuthority = parsed.getRawAuthority();
        if (rawAuthority != null && rawAuthority.indexOf('@') >= 0) {
            throw new IllegalArgumentException(flagName + " must not include embedded credentials.");
        }
        if (trimmed.indexOf('?') >= 0 || trimmed.indexOf('#') >= 0
            || parsed.getRawQuery() != null || parsed.getRawFragment() != null) {
            throw new IllegalArgumentException(flagName + " must not include query parameters or fragments.");
        }
        String host = parsed.getHost();
        if (host == null || host.isEmpty()) {
            throw new IllegalArgumentException(flagName + " must include a host.");
        }
        int port = parsed.getPort();
        if (port != -1 && (port < 1 || port > 65535)) {
            throw new IllegalArgumentException("invalid port in " + flagName + ".");
        }
        String scheme = parsed.getScheme() == null ? "" : parsed.getScheme().toLowerCase(Locale.ROOT);
        if ("https".equals(scheme)) {
            return stripTrailingSlashes(trimmed);
        }
        if ("http".equals(scheme)) {
            if (isLoopbackHost(host)) {
                return stripTrailingSlashes(trimmed);
            }
            throw new IllegalArgumentException(
                flagName + " must use https:// for non-loopback hosts (got " + host + ")."
            );
        }
        throw new IllegalArgumentException(
            flagName + " must use https:// or loopback http:// (got scheme '" + parsed.getScheme() + "')."
        );
    }

    // -------------------------------------------------------------------------
    // Subcommand 1: doctor
    // -------------------------------------------------------------------------

    private static int runDoctor(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "base-url", "mcp-url", "mcp-endpoint", "api-key", "api-key-env", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("mock", "offline", "json");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        if (parsed.boolFlag("help")) {
            writeRedacted(out, doctorHelp(), secrets);
            return 0;
        }
        if (!parsed.positional.isEmpty()) {
            writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(0) + "\" for doctor.", secrets);
            return 2;
        }

        boolean isMock = parsed.boolFlag("mock");
        boolean isOffline = parsed.boolFlag("offline");
        boolean isJson = parsed.boolFlag("json");
        if (isMock && isOffline) {
            writeRedacted(err, "Error: --mock and --offline are mutually exclusive.", secrets);
            return 2;
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        String rawEnvName = parsed.flag("api-key-env");
        if (rawEnvName != null && rawEnvName.trim().isEmpty()) {
            writeRedacted(err, "Error: --api-key-env requires a non-empty environment variable name.", secrets);
            return 2;
        }
        String apiKeyEnv = (rawEnvName == null || rawEnvName.trim().isEmpty()) ? DEFAULT_API_KEY_ENV : rawEnvName.trim();
        String explicitApiKey = parsed.flag("api-key");
        String rawApiKey = explicitApiKey != null ? explicitApiKey : env.apply(apiKeyEnv);
        String keySource = explicitApiKey != null ? "flag:--api-key" : "env:" + apiKeyEnv;

        String rawBaseUrl = parsed.flag("base-url") != null ? parsed.flag("base-url") : LawConstants.DEFAULT_BASE_URL;
        String rawMcpUrl = parsed.flag("mcp-url") != null
            ? parsed.flag("mcp-url")
            : (parsed.flag("mcp-endpoint") != null ? parsed.flag("mcp-endpoint") : LawConstants.DEFAULT_MCP_URL);

        List<Map<String, Object>> checks = new ArrayList<>();

        // 1. SDK version
        checks.add(makeDoctorCheck(
            "sdk_version",
            "pass",
            "ai.dos:dos-law Java/Kotlin SDK version " + LawConstants.SDK_VERSION + ".",
            0L,
            orderedMap("sdk_version", LawConstants.SDK_VERSION)
        ));

        // 2. Java runtime version (>= 17)
        int featureVersion = Runtime.version().feature();
        boolean javaOk = featureVersion >= 17;
        String javaVersion = System.getProperty("java.version", Runtime.version().toString());
        checks.add(makeDoctorCheck(
            "java_runtime",
            javaOk ? "pass" : "fail",
            javaOk
                ? "Java " + javaVersion + " satisfies >= JDK 17 requirement."
                : "Java " + javaVersion + " does not satisfy >= JDK 17 requirement.",
            0L,
            orderedMap("version", javaVersion, "feature", featureVersion, "required_feature", 17)
        ));

        // 3. URL safety (validate user-supplied URLs even in --offline/--mock)
        String normalizedBaseUrl = null;
        String baseUrlErr = null;
        try {
            normalizedBaseUrl = validateEndpointUrl(rawBaseUrl, "--base-url");
        } catch (IllegalArgumentException ex) {
            baseUrlErr = ex.getMessage();
        }
        String normalizedMcpUrl = null;
        String mcpUrlErr = null;
        try {
            normalizedMcpUrl = validateEndpointUrl(rawMcpUrl, "--mcp-url");
        } catch (IllegalArgumentException ex) {
            mcpUrlErr = ex.getMessage();
        }
        boolean urlsValid = baseUrlErr == null && mcpUrlErr == null;
        if (urlsValid) {
            checks.add(makeDoctorCheck(
                "url_safety",
                "pass",
                "REST base URL and MCP endpoint satisfy strict HTTPS / loopback policy.",
                0L,
                orderedMap("base_url", normalizedBaseUrl, "mcp_url", normalizedMcpUrl)
            ));
        } else {
            String errMsg = baseUrlErr != null ? baseUrlErr : mcpUrlErr;
            checks.add(makeDoctorCheck(
                "url_safety",
                "fail",
                errMsg,
                0L,
                orderedMap("base_url_valid", baseUrlErr == null, "mcp_url_valid", mcpUrlErr == null)
            ));
        }

        // 4. API key presence & prefix check (always redacted)
        checks.add(checkApiKeyStatus(apiKeyEnv, keySource, rawApiKey, isMock));

        String effectiveBaseUrl = urlsValid ? normalizedBaseUrl : "<invalid>";
        String effectiveMcpUrl = urlsValid ? normalizedMcpUrl : "<invalid>";
        String effectiveApiKey = (rawApiKey == null || rawApiKey.trim().isEmpty()) ? null : rawApiKey.trim();

        MockLoopbackServer mockServer = null;
        try {
            if (isMock && urlsValid) {
                mockServer = MockLoopbackServer.start();
                effectiveBaseUrl = mockServer.baseUrl;
                effectiveMcpUrl = mockServer.mcpUrl;
                if (effectiveApiKey == null) {
                    effectiveApiKey = MOCK_DOCTOR_API_KEY;
                }
            }

            if (isOffline) {
                checks.add(makeDoctorCheck(
                    "rest_health",
                    "skip",
                    "Skipped REST /health probe in --offline mode.",
                    0L,
                    null
                ));
                checks.add(makeDoctorCheck(
                    "mcp_handshake",
                    "skip",
                    "Skipped MCP initialize/tools/list probe in --offline mode.",
                    0L,
                    null
                ));
            } else if (!urlsValid) {
                checks.add(makeDoctorCheck(
                    "rest_health",
                    "skip",
                    "Skipped REST /health probe because endpoint URL validation failed.",
                    0L,
                    null
                ));
                checks.add(makeDoctorCheck(
                    "mcp_handshake",
                    "skip",
                    "Skipped MCP handshake because endpoint URL validation failed.",
                    0L,
                    null
                ));
            } else {
                checks.add(probeRestHealth(effectiveBaseUrl, effectiveApiKey, timeoutMs, secrets));
                checks.add(probeMcpHandshake(effectiveMcpUrl, effectiveApiKey, apiKeyEnv, timeoutMs, secrets));
            }
        } catch (IOException ex) {
            checks.add(makeDoctorCheck(
                "rest_health",
                "fail",
                redactSecrets("Failed to start mock loopback server: " + ex.getMessage(), secrets),
                0L,
                null
            ));
        } finally {
            if (mockServer != null) {
                mockServer.close();
            }
        }

        int pass = 0;
        int skip = 0;
        int warn = 0;
        int fail = 0;
        for (Map<String, Object> c : checks) {
            String status = String.valueOf(c.get("status"));
            switch (status) {
                case "pass" -> pass++;
                case "skip" -> skip++;
                case "warn" -> warn++;
                case "fail" -> fail++;
                default -> {
                    // ignore
                }
            }
        }
        boolean ok = fail == 0;
        String mode = isMock ? "mock" : (isOffline ? "offline" : "live");

        Map<String, Object> report = new LinkedHashMap<>();
        report.put("ok", ok);
        report.put("mode", mode);
        report.put("version", LawConstants.SDK_VERSION);
        report.put("sdk_version", LawConstants.SDK_VERSION);
        report.put("java_version", javaVersion);
        report.put("base_url", effectiveBaseUrl);
        report.put("mcp_url", effectiveMcpUrl);
        report.put("checks", checks);
        report.put("summary", orderedMap("pass", pass, "skip", skip, "warn", warn, "fail", fail));

        if (isJson) {
            writeRedacted(out, prettyJson(report), secrets);
        } else {
            StringBuilder sb = new StringBuilder();
            sb.append(CLI_NAME).append(" doctor (").append(mode).append(") — SDK ")
                .append(LawConstants.SDK_VERSION).append(" / Java ").append(javaVersion).append('\n');
            sb.append("  REST: ").append(effectiveBaseUrl).append('\n');
            sb.append("  MCP:  ").append(effectiveMcpUrl).append("\n\n");
            for (Map<String, Object> c : checks) {
                sb.append("  [").append(String.valueOf(c.get("status")).toUpperCase(Locale.ROOT)).append("] ")
                    .append(c.get("name")).append(": ").append(c.get("message")).append('\n');
            }
            sb.append('\n');
            sb.append("Summary: ").append(pass).append(" pass, ").append(warn).append(" warn, ")
                .append(skip).append(" skip, ").append(fail).append(" fail -> ").append(ok ? "OK" : "FAILED");
            writeRedacted(out, sb.toString(), secrets);
        }

        return ok ? 0 : 1;
    }

    private static Map<String, Object> makeDoctorCheck(
        String name,
        String status,
        String message,
        long durationMs,
        Map<String, Object> details
    ) {
        Map<String, Object> check = new LinkedHashMap<>();
        check.put("name", name);
        check.put("status", status);
        check.put("ok", !"fail".equals(status));
        check.put("message", message);
        check.put("detail", message);
        check.put("duration_ms", durationMs);
        if (details != null) {
            check.put("details", details);
        }
        return check;
    }

    private static Map<String, Object> checkApiKeyStatus(
        String apiKeyEnv,
        String source,
        String rawApiKey,
        boolean isMock
    ) {
        if (rawApiKey == null) {
            return makeDoctorCheck(
                "api_key",
                isMock ? "pass" : "skip",
                isMock
                    ? "Using ephemeral loopback mock credentials (no live API key required)."
                    : "Environment variable " + apiKeyEnv + " is not set; authenticated MCP checks will be skipped.",
                0L,
                orderedMap("source", source, "present", false, "mock", isMock)
            );
        }
        String trimmed = rawApiKey.trim();
        if (trimmed.isEmpty()) {
            return makeDoctorCheck(
                "api_key",
                "fail",
                "API key from " + source + " is blank.",
                0L,
                orderedMap("source", source, "present", true, "blank", true)
            );
        }
        if (!trimmed.startsWith("dos_sk_")) {
            return makeDoctorCheck(
                "api_key",
                "warn",
                "API key from " + source + " is present ([REDACTED]) but does not start with \"dos_sk_\".",
                0L,
                orderedMap("source", source, "present", true, "has_dos_sk_prefix", false)
            );
        }
        if (trimmed.length() <= "dos_sk_".length()) {
            return makeDoctorCheck(
                "api_key",
                "fail",
                "API key from " + source + " only contains the \"dos_sk_\" prefix without a key suffix.",
                0L,
                orderedMap("source", source, "present", true, "has_dos_sk_prefix", true)
            );
        }
        return makeDoctorCheck(
            "api_key",
            "pass",
            "API key from " + source + " is present with expected \"dos_sk_\" prefix (dos_sk_[REDACTED]).",
            0L,
            orderedMap("source", source, "present", true, "has_dos_sk_prefix", true)
        );
    }

    private static Map<String, Object> probeRestHealth(
        String baseUrl,
        String apiKey,
        int timeoutMs,
        List<String> secrets
    ) {
        String healthUrl = stripTrailingSlashes(baseUrl) + "/health";
        long startNanos = System.nanoTime();
        try {
            HttpClient http = HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(Duration.ofMillis(timeoutMs))
                .build();
            HttpRequest.Builder reqBuilder = HttpRequest.newBuilder(URI.create(healthUrl))
                .timeout(Duration.ofMillis(timeoutMs))
                .header("Accept", "application/json")
                .header("User-Agent", "dos-law-java-cli/" + LawConstants.SDK_VERSION)
                .GET();
            if (apiKey != null && !apiKey.isBlank()) {
                reqBuilder.header("Authorization", "Bearer " + apiKey);
            }
            HttpResponse<byte[]> resp = http.send(reqBuilder.build(), HttpResponse.BodyHandlers.ofByteArray());
            long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
            int status = resp.statusCode();
            String body = new String(resp.body(), StandardCharsets.UTF_8);
            if (status < 200 || status >= 300) {
                return makeDoctorCheck(
                    "rest_health",
                    "fail",
                    redactSecrets("GET " + healthUrl + " returned HTTP " + status + ".", secrets),
                    elapsedMs,
                    orderedMap("url", healthUrl, "status", status)
                );
            }
            String healthStatus = "ok";
            if (!body.isBlank()) {
                try {
                    Map<String, Object> obj = Json.parseObject(body);
                    Object s = obj.get("status");
                    if (s instanceof String str && !str.isBlank()) {
                        healthStatus = str;
                    }
                } catch (IllegalArgumentException ignored) {
                    // non-JSON 2xx health body still counts as reachable
                }
            }
            return makeDoctorCheck(
                "rest_health",
                "pass",
                "GET " + healthUrl + " succeeded (HTTP " + status + ", status=" + healthStatus + ").",
                elapsedMs,
                orderedMap("url", healthUrl, "status", status, "health_status", healthStatus)
            );
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
            return makeDoctorCheck(
                "rest_health",
                "fail",
                redactSecrets("GET " + healthUrl + " interrupted.", secrets),
                elapsedMs,
                orderedMap("url", healthUrl)
            );
        } catch (Exception ex) {
            long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
            return makeDoctorCheck(
                "rest_health",
                "fail",
                redactSecrets("GET " + healthUrl + " failed: " + ex.getMessage(), secrets),
                elapsedMs,
                orderedMap("url", healthUrl)
            );
        }
    }

    private static Map<String, Object> probeMcpHandshake(
        String mcpUrl,
        String apiKey,
        String apiKeyEnv,
        int timeoutMs,
        List<String> secrets
    ) {
        if (apiKey == null || apiKey.isBlank()) {
            return makeDoctorCheck(
                "mcp_handshake",
                "skip",
                "Skipped MCP initialize/tools/list because " + apiKeyEnv + " is not set.",
                0L,
                orderedMap("endpoint", mcpUrl)
            );
        }
        long startNanos = System.nanoTime();
        try {
            DosLawMcpClient mcp = DosLawMcpClient.builder(apiKey)
                .endpoint(mcpUrl)
                .timeout(Duration.ofMillis(timeoutMs))
                .maxRetries(0)
                .build();
            Map<String, Object> init = mcp.initialize();
            String proto = init.get("protocolVersion") instanceof String s ? s : "unknown";
            Map<String, Object> toolsResult = mcp.listTools();
            Set<String> discovered = extractToolNames(toolsResult);
            List<String> missing = findMissingCanonicalTools(discovered);
            long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
            boolean ok = missing.isEmpty() && discovered.size() >= LawConstants.CANONICAL_MCP_TOOLS.size();
            return makeDoctorCheck(
                "mcp_handshake",
                ok ? "pass" : "fail",
                ok
                    ? "MCP " + proto + " handshake succeeded (" + discovered.size() + " tools; all "
                        + LawConstants.CANONICAL_MCP_TOOLS.size() + " canonical tools present)."
                    : "MCP " + proto + " missing " + missing.size() + " canonical tool(s): " + String.join(", ", missing) + ".",
                elapsedMs,
                orderedMap(
                    "endpoint", mcpUrl,
                    "protocol_version", proto,
                    "tool_count", discovered.size(),
                    "expected_tool_count", LawConstants.CANONICAL_MCP_TOOLS.size(),
                    "missing_tools", missing
                )
            );
        } catch (Exception ex) {
            long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
            return makeDoctorCheck(
                "mcp_handshake",
                "fail",
                redactSecrets("MCP handshake against " + mcpUrl + " failed: " + ex.getMessage(), secrets),
                elapsedMs,
                orderedMap("endpoint", mcpUrl)
            );
        }
    }

    // -------------------------------------------------------------------------
    // Subcommand 2: mcp-test
    // -------------------------------------------------------------------------

    private static int runMcpTest(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "endpoint", "mcp-url", "api-key", "api-key-env", "tool", "args", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("mock", "all", "json");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        if (parsed.boolFlag("help")) {
            writeRedacted(out, mcpTestHelp(), secrets);
            return 0;
        }
        if (!parsed.positional.isEmpty()) {
            writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(0) + "\" for mcp-test.", secrets);
            return 2;
        }

        boolean isMock = parsed.boolFlag("mock");
        boolean isAll = parsed.boolFlag("all");
        boolean isJson = parsed.boolFlag("json");
        String singleTool = parsed.flag("tool") != null ? parsed.flag("tool").trim() : null;
        String rawToolArgs = parsed.flag("args");

        if (isAll && singleTool != null) {
            writeRedacted(err, "Error: --all and --tool are mutually exclusive.", secrets);
            return 2;
        }
        if (singleTool != null && singleTool.isEmpty()) {
            writeRedacted(err, "Error: --tool requires a non-empty tool name.", secrets);
            return 2;
        }
        if ("subscribe_changes".equals(singleTool)) {
            writeRedacted(err, "Error: mcp-test refuses to call mutating tool 'subscribe_changes'.", secrets);
            return 2;
        }
        if (rawToolArgs != null && singleTool == null) {
            writeRedacted(err, "Error: --args can only be used with --tool.", secrets);
            return 2;
        }

        Map<String, Object> customToolArgs = null;
        if (rawToolArgs != null) {
            try {
                customToolArgs = Json.parseObject(rawToolArgs);
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: invalid --args JSON object: " + ex.getMessage(), secrets);
                return 2;
            }
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        String rawEndpoint = parsed.flag("endpoint") != null ? parsed.flag("endpoint") : parsed.flag("mcp-url");
        if (isMock && rawEndpoint != null) {
            writeRedacted(err, "Error: --mock and --endpoint/--mcp-url are mutually exclusive.", secrets);
            return 2;
        }

        String endpoint = LawConstants.DEFAULT_MCP_URL;
        if (!isMock) {
            String candidate = rawEndpoint != null ? rawEndpoint : LawConstants.DEFAULT_MCP_URL;
            try {
                endpoint = validateEndpointUrl(candidate, "--mcp-url");
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }

        String apiKey;
        if (isMock) {
            apiKey = MOCK_MCP_API_KEY;
        } else {
            try {
                apiKey = resolveRequiredApiKey(parsed, env);
            } catch (ApiKeyResolutionException ex) {
                writeRedacted(err, ex.getMessage(), secrets);
                return ex.exitCode;
            }
        }

        long totalStart = System.nanoTime();
        List<Map<String, Object>> steps = new ArrayList<>();
        String protocolVersion = null;
        int toolCount = 0;
        List<String> missingTools = List.of();
        MockLoopbackServer mockServer = null;

        try {
            if (isMock) {
                mockServer = MockLoopbackServer.start();
                endpoint = mockServer.mcpUrl;
            }

            DosLawMcpClient mcp = DosLawMcpClient.builder(apiKey)
                .endpoint(endpoint)
                .timeout(Duration.ofMillis(timeoutMs))
                .maxRetries(0)
                .build();

            // Step 1: initialize
            long initStart = System.nanoTime();
            boolean initOk = false;
            try {
                Map<String, Object> initRes = mcp.initialize();
                long dur = (System.nanoTime() - initStart) / 1_000_000L;
                protocolVersion = initRes.get("protocolVersion") instanceof String s ? s : null;
                String serverName = "unknown";
                if (initRes.get("serverInfo") instanceof Map<?, ?> si && si.get("name") instanceof String n) {
                    serverName = n;
                }
                initOk = LawConstants.MCP_PROTOCOL_VERSION.equals(protocolVersion);
                steps.add(makeMcpStep(
                    "initialize",
                    initOk,
                    dur,
                    "protocolVersion=" + protocolVersion + ", server=" + serverName,
                    initOk ? null : "Expected protocolVersion " + LawConstants.MCP_PROTOCOL_VERSION + ", got " + protocolVersion + "."
                ));
            } catch (Exception ex) {
                long dur = (System.nanoTime() - initStart) / 1_000_000L;
                steps.add(makeMcpStep(
                    "initialize",
                    false,
                    dur,
                    "MCP initialize handshake failed.",
                    redactSecrets(ex.getMessage(), secrets)
                ));
            }

            // Step 2: tools/list
            boolean listOk = false;
            if (initOk) {
                long listStart = System.nanoTime();
                try {
                    Map<String, Object> listRes = mcp.listTools();
                    long dur = (System.nanoTime() - listStart) / 1_000_000L;
                    Set<String> discovered = extractToolNames(listRes);
                    toolCount = discovered.size();
                    missingTools = findMissingCanonicalTools(discovered);
                    listOk = missingTools.isEmpty() && toolCount >= LawConstants.CANONICAL_MCP_TOOLS.size();
                    steps.add(makeMcpStep(
                        "tools/list",
                        listOk,
                        dur,
                        "discovered " + toolCount + " tool(s); expected " + LawConstants.CANONICAL_MCP_TOOLS.size() + " canonical tools",
                        listOk ? null : "Missing canonical tool(s): " + String.join(", ", missingTools)
                    ));
                } catch (Exception ex) {
                    long dur = (System.nanoTime() - listStart) / 1_000_000L;
                    steps.add(makeMcpStep(
                        "tools/list",
                        false,
                        dur,
                        "MCP tools/list failed.",
                        redactSecrets(ex.getMessage(), secrets)
                    ));
                }
            }

            // Step 3+: tools/call (6 safe read-only smoke tools or single --tool)
            if (initOk && listOk) {
                List<SmokeToolSpec> calls = new ArrayList<>();
                if (singleTool != null) {
                    Map<String, Object> toolArgs = customToolArgs;
                    if (toolArgs == null) {
                        for (SmokeToolSpec spec : SAFE_READ_ONLY_SMOKE_TOOLS) {
                            if (spec.name().equals(singleTool)) {
                                toolArgs = spec.args();
                                break;
                            }
                        }
                    }
                    calls.add(new SmokeToolSpec(singleTool, toolArgs != null ? toolArgs : Map.of()));
                } else {
                    calls.addAll(SAFE_READ_ONLY_SMOKE_TOOLS);
                }

                for (SmokeToolSpec spec : calls) {
                    long callStart = System.nanoTime();
                    try {
                        DosLawMcpClient.ToolCallResult callRes = mcp.callTool(spec.name(), spec.args());
                        long dur = (System.nanoTime() - callStart) / 1_000_000L;
                        boolean hasStructured = callRes.structuredContent() != null && !callRes.structuredContent().isEmpty();
                        boolean hasContent = callRes.content() != null && !callRes.content().isEmpty();
                        boolean callOk = !callRes.isError() && (hasStructured || hasContent);
                        steps.add(makeMcpStep(
                            "tools/call:" + spec.name(),
                            callOk,
                            dur,
                            callOk
                                ? "content=" + (callRes.content() != null ? callRes.content().size() : 0) + ", structured=" + hasStructured
                                : "MCP tool returned error or empty payload.",
                            callOk ? null : "Tool returned isError=true or empty content."
                        ));
                    } catch (Exception ex) {
                        long dur = (System.nanoTime() - callStart) / 1_000_000L;
                        steps.add(makeMcpStep(
                            "tools/call:" + spec.name(),
                            false,
                            dur,
                            "MCP tools/call '" + spec.name() + "' failed.",
                            redactSecrets(ex.getMessage(), secrets)
                        ));
                    }
                }
            }
        } catch (IOException ex) {
            steps.add(makeMcpStep(
                "mock_server",
                false,
                0L,
                "Failed to start mock loopback server.",
                redactSecrets(ex.getMessage(), secrets)
            ));
        } finally {
            if (mockServer != null) {
                mockServer.close();
            }
        }

        long totalDurationMs = (System.nanoTime() - totalStart) / 1_000_000L;
        boolean overallOk = !steps.isEmpty() && missingTools.isEmpty();
        int passedSteps = 0;
        for (Map<String, Object> step : steps) {
            if (Boolean.TRUE.equals(step.get("ok"))) {
                passedSteps++;
            } else {
                overallOk = false;
            }
        }

        Map<String, Object> report = new LinkedHashMap<>();
        report.put("ok", overallOk);
        report.put("mode", isMock ? "mock" : "live");
        report.put("endpoint", endpoint);
        report.put("protocol_version", protocolVersion);
        report.put("tool_count", toolCount);
        report.put("expected_tool_count", LawConstants.CANONICAL_MCP_TOOLS.size());
        report.put("missing_tools", missingTools);
        report.put("steps", steps);
        report.put("total_duration_ms", totalDurationMs);

        if (isJson) {
            writeRedacted(out, prettyJson(report), secrets);
        } else {
            StringBuilder sb = new StringBuilder();
            sb.append(CLI_NAME).append(" mcp-test (").append(isMock ? "mock" : "live").append(") -> ")
                .append(endpoint).append('\n');
            sb.append("  Protocol: ").append(protocolVersion != null ? protocolVersion : "n/a")
                .append(" | Tools: ").append(toolCount).append('/').append(LawConstants.CANONICAL_MCP_TOOLS.size())
                .append("\n\n");
            for (Map<String, Object> step : steps) {
                boolean stepOk = Boolean.TRUE.equals(step.get("ok"));
                sb.append("  [").append(stepOk ? "PASS" : "FAIL").append("] ")
                    .append(step.get("name")).append(" (").append(step.get("duration_ms")).append(" ms) — ")
                    .append(step.get("detail")).append('\n');
                if (step.get("error") instanceof String e && !e.isEmpty()) {
                    sb.append("         Error: ").append(e).append('\n');
                }
            }
            sb.append('\n');
            sb.append("Result: ").append(overallOk ? "PASS" : "FAIL")
                .append(" (").append(passedSteps).append('/').append(steps.size())
                .append(" steps passed in ").append(totalDurationMs).append(" ms)");
            writeRedacted(out, sb.toString(), secrets);
        }

        return overallOk ? 0 : 1;
    }

    private static Map<String, Object> makeMcpStep(
        String name,
        boolean ok,
        long durationMs,
        String detail,
        String error
    ) {
        Map<String, Object> step = new LinkedHashMap<>();
        step.put("name", name);
        step.put("ok", ok);
        step.put("duration_ms", durationMs);
        step.put("detail", detail);
        step.put("error", error);
        return step;
    }

    // -------------------------------------------------------------------------
    // Subcommand 3: templates
    // -------------------------------------------------------------------------

    private static int runTemplates(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "query", "id", "docx", "out", "source-type", "status", "domain",
            "as-of", "page", "limit", "validate-id", "check-url",
            "base-url", "api-key", "api-key-env", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("force", "json");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        if (parsed.boolFlag("help")) {
            writeRedacted(out, templatesHelp(), secrets);
            return 0;
        }

        boolean isJson = parsed.boolFlag("json");
        boolean force = parsed.boolFlag("force");

        boolean hasValidateId = parsed.hasFlag("validate-id");
        boolean hasCheckUrl = parsed.hasFlag("check-url");
        boolean hasId = parsed.hasFlag("id");
        boolean hasDocx = parsed.hasFlag("docx");

        List<String> activeModes = new ArrayList<>();
        if (hasValidateId) activeModes.add("--validate-id");
        if (hasCheckUrl) activeModes.add("--check-url");
        if (hasId) activeModes.add("--id");
        if (hasDocx) activeModes.add("--docx");
        if (activeModes.size() > 1) {
            writeRedacted(
                err,
                "Error: " + String.join(" and ", activeModes) + " are mutually exclusive; specify only one mode.",
                secrets
            );
            return 2;
        }

        // Offline validator: --validate-id
        if (hasValidateId) {
            if (!parsed.positional.isEmpty()) {
                writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(0) + "\" with --validate-id.", secrets);
                return 2;
            }
            for (String key : parsed.allPresentFlagNames()) {
                if (!"validate-id".equals(key) && !"json".equals(key)) {
                    writeRedacted(err, "Error: --" + key + " cannot be combined with --validate-id.", secrets);
                    return 2;
                }
            }
            String rawId = parsed.flag("validate-id");
            boolean valid = CanonicalUri.isValidTemplateId(rawId);
            String trimmed = rawId.trim();
            if (valid) {
                boolean isCurated = CanonicalUri.isValidCuratedTemplateId(trimmed);
                String prefix = isCurated ? "curated" : (trimmed.startsWith("proc:") ? "proc" : "app");
                String sourceType = isCurated
                    ? "curated_contract"
                    : ("proc".equals(prefix) ? "procedure_attachment" : "statutory_appendix");
                if (isJson) {
                    writeRedacted(out, prettyJson(orderedMap(
                        "valid", true,
                        "id", trimmed,
                        "prefix", prefix,
                        "source_type", sourceType,
                        "is_curated", isCurated
                    )), secrets);
                } else {
                    writeRedacted(out, "VALID template ID: " + trimmed + " (" + sourceType + ")", secrets);
                }
                return 0;
            }
            String reason = "Template ID must match ^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$ (length 5..200; curated: 9..128).";
            if (isJson) {
                writeRedacted(out, prettyJson(orderedMap(
                    "valid", false,
                    "id", rawId,
                    "is_curated", false,
                    "reason", reason
                )), secrets);
            } else {
                writeRedacted(out, "INVALID template ID: \"" + rawId + "\" — " + reason, secrets);
            }
            return 1;
        }

        // Offline validator: --check-url
        if (hasCheckUrl) {
            if (!parsed.positional.isEmpty()) {
                writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(0) + "\" with --check-url.", secrets);
                return 2;
            }
            for (String key : parsed.allPresentFlagNames()) {
                if (!"check-url".equals(key) && !"json".equals(key)) {
                    writeRedacted(err, "Error: --" + key + " cannot be combined with --check-url.", secrets);
                    return 2;
                }
            }
            String rawUrl = parsed.flag("check-url");
            String normalized = CanonicalUri.sanitizeOfficialGovDownloadUrl(rawUrl);
            if (normalized != null) {
                String host = URI.create(normalized).getHost().toLowerCase(Locale.ROOT);
                if (isJson) {
                    writeRedacted(out, prettyJson(orderedMap(
                        "valid", true,
                        "official", true,
                        "url", rawUrl,
                        "normalized_url", normalized,
                        "hostname", host
                    )), secrets);
                } else {
                    writeRedacted(out, "SAFE official government URL: " + normalized + " (host: " + host + ")", secrets);
                }
                return 0;
            }
            String urlReason = "URL must use https:// with no embedded credentials, default port 443, no control chars/whitespace (<=2048 chars), and host matching *.gov.vn, vbpl.vn, or quochoi.vn.";
            if (isJson) {
                Map<String, Object> obj = new LinkedHashMap<>();
                obj.put("valid", false);
                obj.put("official", false);
                obj.put("url", rawUrl);
                obj.put("normalized_url", null);
                obj.put("reason", urlReason);
                writeRedacted(out, prettyJson(obj), secrets);
            } else {
                writeRedacted(out, "REJECTED URL: \"" + rawUrl + "\" — " + urlReason, secrets);
            }
            return 1;
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        // Binary DOCX download mode: --docx <curated:slug> [--out PATH] [--force]
        if (hasDocx) {
            if (!parsed.positional.isEmpty()) {
                writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(0) + "\" with --docx.", secrets);
                return 2;
            }
            for (String key : List.of("query", "source-type", "status", "domain", "as-of", "page", "limit")) {
                if (parsed.hasFlag(key)) {
                    writeRedacted(err, "Error: --" + key + " cannot be combined with --docx.", secrets);
                    return 2;
                }
            }
            String rawDocxId = parsed.flag("docx");
            if (!CanonicalUri.isValidCuratedTemplateId(rawDocxId)) {
                writeRedacted(
                    err,
                    "Error: invalid --docx \"" + rawDocxId + "\". Expected a curated template ID matching ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$ (length 9..128).",
                    secrets
                );
                return 2;
            }
            String cleanId = rawDocxId.trim();
            String rawOut = parsed.flag("out");
            Path resolvedOut = null;
            if (rawOut != null) {
                try {
                    resolvedOut = validateOutPath(rawOut, force);
                } catch (IllegalArgumentException ex) {
                    writeRedacted(err, ex.getMessage(), secrets);
                    return 1;
                }
            }

            DosLawClient client;
            try {
                client = createRestClient(parsed, env, timeoutMs);
            } catch (ClientSetupException ex) {
                writeRedacted(err, ex.getMessage(), secrets);
                return ex.exitCode;
            }

            try {
                TemplateDocxDownload download = client.downloadTemplateDocx(cleanId);
                byte[] data = download.data();
                if (!hasPkZipHeader(data)) {
                    writeRedacted(err, "Error: downloaded payload is not a valid OOXML .docx binary (missing PK\\x03\\x04 header).", secrets);
                    return 1;
                }
                String safeFilename = sanitizeDownloadFilename(download.filename(), cleanId);
                if (resolvedOut != null) {
                    writeBinaryFileSafely(resolvedOut, rawOut.trim(), data, force);
                    if (isJson) {
                        Map<String, Object> obj = new LinkedHashMap<>();
                        obj.put("ok", true);
                        obj.put("id", cleanId);
                        obj.put("out", rawOut.trim());
                        obj.put("bytes", data.length);
                        obj.put("content_type", download.contentType());
                        obj.put("content_disposition", download.contentDisposition());
                        obj.put("filename", safeFilename);
                        obj.put("request_id", download.requestId());
                        writeRedacted(out, prettyJson(obj), secrets);
                    } else {
                        writeRedacted(
                            out,
                            "Downloaded DOCX template " + cleanId + " -> " + rawOut.trim()
                                + " (" + data.length + " bytes, " + download.contentType() + ", filename=" + safeFilename + ")",
                            secrets
                        );
                    }
                    return 0;
                }
                if (isJson) {
                    Map<String, Object> obj = new LinkedHashMap<>();
                    obj.put("ok", true);
                    obj.put("id", cleanId);
                    obj.put("bytes", data.length);
                    obj.put("content_type", download.contentType());
                    obj.put("content_disposition", download.contentDisposition());
                    obj.put("filename", safeFilename);
                    obj.put("request_id", download.requestId());
                    writeRedacted(out, prettyJson(obj), secrets);
                } else {
                    writeRedacted(
                        out,
                        "Downloaded DOCX template " + cleanId + ": " + data.length + " bytes | Content-Type: "
                            + download.contentType() + " | Filename: " + safeFilename,
                        secrets
                    );
                }
                return 0;
            } catch (Exception ex) {
                writeRedacted(err, formatCommandError("templates", ex), secrets);
                return 1;
            }
        }

        // Shared --as-of
        String asOfDate = null;
        if (parsed.hasFlag("as-of")) {
            try {
                asOfDate = parseIsoDate(parsed.flag("as-of"), "--as-of");
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }

        // Detail mode: --id
        if (hasId) {
            if (!parsed.positional.isEmpty()) {
                writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(0) + "\" with --id.", secrets);
                return 2;
            }
            for (String key : List.of("query", "source-type", "status", "domain", "page", "limit", "out", "force")) {
                if (parsed.hasFlag(key)) {
                    writeRedacted(err, "Error: --" + key + " cannot be combined with --id.", secrets);
                    return 2;
                }
            }
            String rawId = parsed.flag("id");
            if (!CanonicalUri.isValidTemplateId(rawId)) {
                writeRedacted(err, "Error: invalid --id \"" + rawId + "\".", secrets);
                return 2;
            }
            DosLawClient client;
            try {
                client = createRestClient(parsed, env, timeoutMs);
            } catch (ClientSetupException ex) {
                writeRedacted(err, ex.getMessage(), secrets);
                return ex.exitCode;
            }
            try {
                Map<String, Object> detail = client.getTemplateById(rawId.trim(), asOfDate);
                if (isJson) {
                    writeRedacted(out, prettyJson(detail), secrets);
                } else {
                    writeRedacted(out, formatTemplateDetail(detail), secrets);
                }
                return 0;
            } catch (Exception ex) {
                writeRedacted(err, formatCommandError("templates", ex), secrets);
                return 1;
            }
        }

        if (parsed.hasFlag("out")) {
            writeRedacted(err, "Error: --out can only be used with --docx.", secrets);
            return 2;
        }
        if (parsed.hasFlag("force")) {
            writeRedacted(err, "Error: --force can only be used with --docx.", secrets);
            return 2;
        }

        // List/search mode
        if (parsed.positional.size() > 1) {
            writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(1) + "\" for templates.", secrets);
            return 2;
        }
        String posQuery = parsed.positional.size() == 1 ? parsed.positional.get(0) : null;
        String flagQuery = parsed.flag("query");
        if (posQuery != null && flagQuery != null) {
            writeRedacted(err, "Error: pass the templates query either positionally or via --query, not both.", secrets);
            return 2;
        }

        Map<String, Object> req = new LinkedHashMap<>();
        if (asOfDate != null) {
            req.put("as_of_date", asOfDate);
        }
        String combinedQuery = posQuery != null ? posQuery.trim() : (flagQuery != null ? flagQuery.trim() : null);
        if (combinedQuery != null && !combinedQuery.isEmpty()) {
            if (combinedQuery.length() > 200) {
                writeRedacted(err, "Error: templates query must be at most 200 characters.", secrets);
                return 2;
            }
            req.put("q", combinedQuery);
        }
        if (parsed.hasFlag("source-type")) {
            String st = parsed.flag("source-type");
            if (!LawConstants.TEMPLATE_SOURCE_FILTER_SET.contains(st)) {
                writeRedacted(err, "Error: --source-type must be one of: " + String.join(", ", LawConstants.TEMPLATE_SOURCE_FILTERS) + ".", secrets);
                return 2;
            }
            req.put("source_type", st);
        }
        if (parsed.hasFlag("status")) {
            String status = parsed.flag("status");
            if (!LawConstants.TEMPLATE_STATUS_FILTER_SET.contains(status)) {
                writeRedacted(err, "Error: --status must be one of: " + String.join(", ", LawConstants.TEMPLATE_STATUS_FILTERS) + ".", secrets);
                return 2;
            }
            req.put("status", status);
        }
        if (parsed.hasFlag("domain")) {
            String domain = parsed.flag("domain").trim();
            if (domain.isEmpty() || domain.length() > 160) {
                writeRedacted(err, "Error: --domain must be between 1 and 160 characters.", secrets);
                return 2;
            }
            req.put("domain", domain);
        }
        if (parsed.hasFlag("page")) {
            try {
                req.put("page", parseIntInRange(parsed.flag("page"), 1, 1000, "--page"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }
        if (parsed.hasFlag("limit")) {
            try {
                req.put("limit", parseIntInRange(parsed.flag("limit"), 1, 100, "--limit"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }

        DosLawClient client;
        try {
            client = createRestClient(parsed, env, timeoutMs);
        } catch (ClientSetupException ex) {
            writeRedacted(err, ex.getMessage(), secrets);
            return ex.exitCode;
        }
        try {
            Map<String, Object> list = client.listTemplates(req);
            if (isJson) {
                writeRedacted(out, prettyJson(list), secrets);
            } else {
                writeRedacted(out, formatTemplatesList(list), secrets);
            }
            return 0;
        } catch (Exception ex) {
            writeRedacted(err, formatCommandError("templates", ex), secrets);
            return 1;
        }
    }

    // -------------------------------------------------------------------------
    // Subcommand 4: catalog
    // -------------------------------------------------------------------------

    private static int runCatalog(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "q", "query", "domain", "doc-type", "scope", "province",
            "as-of", "status", "issuer", "year", "sort", "page", "limit", "offset",
            "base-url", "api-key", "api-key-env", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("json");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        if (parsed.boolFlag("help")) {
            writeRedacted(out, catalogHelp(), secrets);
            return 0;
        }

        boolean isJson = parsed.boolFlag("json");
        if (parsed.positional.size() > 1) {
            writeRedacted(
                err,
                "Error: unexpected argument \"" + parsed.positional.get(1)
                    + "\" for catalog (quote multi-word queries, e.g. " + CLI_NAME + " catalog \"hóa đơn điện tử\").",
                secrets
            );
            return 2;
        }

        // Pre-HTTP q validation (exit code 2 on conflicting values or length > 160)
        List<String> suppliedQueries = new ArrayList<>();
        if (parsed.positional.size() == 1) {
            suppliedQueries.add(parsed.positional.get(0));
        }
        suppliedQueries.addAll(parsed.flagValues("q"));
        suppliedQueries.addAll(parsed.flagValues("query"));

        Map<String, Object> req = new LinkedHashMap<>();
        if (!suppliedQueries.isEmpty()) {
            Set<String> distinctTrimmed = new LinkedHashSet<>();
            for (String s : suppliedQueries) {
                distinctTrimmed.add(s.trim());
            }
            if (distinctTrimmed.size() > 1) {
                writeRedacted(
                    err,
                    "Error: conflicting catalog query values supplied; pass only one of [query], --q, or --query.",
                    secrets
                );
                return 2;
            }
            String queryText = distinctTrimmed.iterator().next();
            if (queryText.length() > LawConstants.CATALOG_QUERY_MAX_LENGTH) {
                writeRedacted(
                    err,
                    "Error: catalog query must be at most " + LawConstants.CATALOG_QUERY_MAX_LENGTH
                        + " characters (got " + queryText.length() + ").",
                    secrets
                );
                return 2;
            }
            if (!queryText.isEmpty()) {
                req.put("q", queryText);
            }
        }

        if (parsed.hasFlag("domain")) {
            String domain = parsed.flag("domain").trim();
            if (domain.isEmpty()) {
                writeRedacted(err, "Error: --domain requires a non-empty value.", secrets);
                return 2;
            }
            req.put("domain", domain);
        }
        if (parsed.hasFlag("doc-type")) {
            String docType = parsed.flag("doc-type");
            if (!LawConstants.CATALOG_DOC_TYPE_SET.contains(docType)) {
                writeRedacted(err, "Error: invalid --doc-type \"" + docType + "\".", secrets);
                return 2;
            }
            req.put("doc_type", docType);
        }
        String scope = null;
        if (parsed.hasFlag("scope")) {
            scope = parsed.flag("scope");
            if (!LawConstants.JURISDICTION_SCOPE_SET.contains(scope)) {
                writeRedacted(err, "Error: --scope must be one of: central, provincial, all.", secrets);
                return 2;
            }
            req.put("scope", scope);
        }
        String province = null;
        if (parsed.hasFlag("province")) {
            province = parsed.flag("province").trim();
            if (province.isEmpty() || province.length() > 120) {
                writeRedacted(err, "Error: --province must be between 1 and 120 characters.", secrets);
                return 2;
            }
            req.put("province", province);
        }
        if ("central".equals(scope) && province != null) {
            writeRedacted(err, "Error: --scope central cannot be combined with --province.", secrets);
            return 2;
        }
        if (parsed.hasFlag("as-of")) {
            try {
                req.put("as_of_date", parseIsoDate(parsed.flag("as-of"), "--as-of"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }
        if (parsed.hasFlag("status")) {
            String status = parsed.flag("status");
            if (!LawConstants.EFFECTIVENESS_STATUS_SET.contains(status)) {
                writeRedacted(err, "Error: --status must be one of: effective, amended, expired, not_yet_effective.", secrets);
                return 2;
            }
            req.put("status", status);
        }
        if (parsed.hasFlag("issuer")) {
            String issuer = parsed.flag("issuer").trim();
            if (issuer.isEmpty() || issuer.length() > 120) {
                writeRedacted(err, "Error: --issuer must be between 1 and 120 characters.", secrets);
                return 2;
            }
            req.put("issuer", issuer);
        }
        if (parsed.hasFlag("year")) {
            try {
                req.put("year", parseIntInRange(parsed.flag("year"), 1945, 2100, "--year"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }
        if (parsed.hasFlag("sort")) {
            String sort = parsed.flag("sort");
            if (!LawConstants.BROWSE_CATALOG_SORT_SET.contains(sort)) {
                writeRedacted(err, "Error: --sort must be one of: issued_desc, effective_desc, doc_number_asc.", secrets);
                return 2;
            }
            req.put("sort", sort);
        }
        if (parsed.hasFlag("page")) {
            try {
                req.put("page", parseIntInRange(parsed.flag("page"), 1, 500, "--page"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }
        if (parsed.hasFlag("limit")) {
            try {
                req.put("limit", parseIntInRange(parsed.flag("limit"), 1, 100, "--limit"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }
        if (parsed.hasFlag("offset")) {
            try {
                req.put("offset", parseIntInRange(parsed.flag("offset"), 0, 100_000, "--offset"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        DosLawClient client;
        try {
            client = createRestClient(parsed, env, timeoutMs);
        } catch (ClientSetupException ex) {
            writeRedacted(err, ex.getMessage(), secrets);
            return ex.exitCode;
        }

        try {
            Map<String, Object> result = client.browseCatalog(req);
            if (Boolean.TRUE.equals(result.get("degraded"))) {
                writeRedacted(err, DEGRADED_WARNING_LINE, secrets);
            }
            if (isJson) {
                writeRedacted(out, prettyJson(result), secrets);
            } else {
                writeRedacted(out, formatCatalogSummary(result), secrets);
            }
            return 0;
        } catch (Exception ex) {
            writeRedacted(err, formatCommandError("catalog", ex), secrets);
            return 1;
        }
    }

    // -------------------------------------------------------------------------
    // Subcommand 5: hs
    // -------------------------------------------------------------------------

    private static final String HS_MOCK_AS_OF = "2026-12-21";
    private static final String HS_MOCK_UPDATED_AT = "2026-12-20T00:00:00.000Z";

    private static int runHs(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        if (args.length == 0) {
            out.println(hsHelp());
            return 0;
        }
        for (String tok : args) {
            if ("--".equals(tok)) {
                break;
            }
            if ("-h".equals(tok) || "--help".equals(tok)) {
                out.println(hsHelp());
                return 0;
            }
        }

        // Detect --normalize before subcommand dispatch
        boolean hasNormalize = false;
        for (String tok : args) {
            if ("--".equals(tok)) {
                break;
            }
            if ("--normalize".equals(tok) || tok.startsWith("--normalize=")) {
                hasNormalize = true;
                break;
            }
        }

        if (hasNormalize) {
            return runHsNormalize(args, out, err, env);
        }

        // Locate the first positional subcommand even if flags precede it (e.g. `hs --json search laptop --mock`)
        Set<String> hsBoolFlags = Set.of("json", "mock");
        int subIdx = -1;
        for (int i = 0; i < args.length; i++) {
            String tok = args[i];
            if ("--".equals(tok)) {
                if (i + 1 < args.length) {
                    subIdx = i + 1;
                }
                break;
            }
            if (tok.startsWith("--")) {
                String body = tok.substring(2);
                int eqIdx = body.indexOf('=');
                if (eqIdx >= 0) {
                    continue;
                }
                if (hsBoolFlags.contains(body)) {
                    continue;
                }
                // Value flag: skip its argument if present and not another option
                if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
                    i++;
                }
                continue;
            }
            if (tok.startsWith("-") && tok.length() > 1) {
                continue;
            }
            subIdx = i;
            break;
        }

        if (subIdx < 0) {
            writeRedacted(
                err,
                "Error: hs requires a subcommand (search, detail, calc) or --normalize <raw_code>.",
                collectBaseSecrets(env, null)
            );
            return 2;
        }

        String first = args[subIdx];
        String[] subArgs = new String[args.length - 1];
        System.arraycopy(args, 0, subArgs, 0, subIdx);
        System.arraycopy(args, subIdx + 1, subArgs, subIdx, args.length - subIdx - 1);

        return switch (first) {
            case "search" -> runHsSearch(subArgs, out, err, env);
            case "detail" -> runHsDetail(subArgs, out, err, env);
            case "calc" -> runHsCalc(subArgs, out, err, env);
            default -> {
                writeRedacted(
                    err,
                    "Error: unknown hs subcommand \"" + first
                        + "\". Expected search, detail, calc, or --normalize <raw_code>.",
                    collectBaseSecrets(env, null)
                );
                yield 2;
            }
        };
    }

    private static int runHsNormalize(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, Set.of("normalize"), Set.of("json"));
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        if (!parsed.positional.isEmpty()) {
            writeRedacted(
                err,
                "Error: --normalize cannot be combined with subcommand \"" + parsed.positional.get(0) + "\".",
                secrets
            );
            return 2;
        }

        boolean isJson = parsed.boolFlag("json");
        String rawCode = parsed.flag("normalize");
        String normalized = normalizeHsCodeStrict(rawCode);
        if (normalized == null) {
            String reason = "HS code must contain 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators; no Unicode digits, letters, or '..').";
            if (isJson) {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("valid", false);
                payload.put("input", rawCode);
                payload.put("code", null);
                payload.put("reason", reason);
                writeRedacted(out, prettyJson(payload), secrets);
            } else {
                writeRedacted(err, "Error: invalid HS code \"" + rawCode + "\". " + reason, secrets);
            }
            return 1;
        }

        if (isJson) {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("valid", true);
            payload.put("input", rawCode);
            payload.put("code", normalized);
            payload.put("code_formatted", formatHsCodeDigits(normalized));
            payload.put("level", normalized.length());
            payload.put("chapter", normalized.substring(0, 2));
            writeRedacted(out, prettyJson(payload), secrets);
        } else {
            writeRedacted(out, normalized, secrets);
        }
        return 0;
    }

    private static int runHsSearch(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "q", "query", "chapter", "level", "regime", "as-of", "page", "limit",
            "base-url", "api-key", "api-key-env", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("mock", "json");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        boolean isJson = parsed.boolFlag("json");
        boolean isMock = parsed.boolFlag("mock");

        if (parsed.positional.size() > 1) {
            writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(1) + "\" for hs search.", secrets);
            return 2;
        }

        String posQuery = parsed.positional.isEmpty() ? null : parsed.positional.get(0);
        String flagQuery = parsed.flag("query");
        String flagQ = parsed.flag("q");
        int suppliedCount = (posQuery != null ? 1 : 0) + (flagQuery != null ? 1 : 0) + (flagQ != null ? 1 : 0);
        if (suppliedCount > 1) {
            writeRedacted(err, "Error: specify search query either positionally or with --query/--q, not both.", secrets);
            return 2;
        }

        Map<String, Object> params = new LinkedHashMap<>();
        String rawQuery = posQuery != null ? posQuery : (flagQuery != null ? flagQuery : flagQ);
        if (rawQuery != null) {
            String trimmed = rawQuery.trim();
            if (trimmed.isEmpty() || trimmed.length() > 200) {
                writeRedacted(err, "Error: search query must be between 1 and 200 non-whitespace characters.", secrets);
                return 2;
            }
            params.put("q", trimmed);
        }

        if (parsed.hasFlag("chapter")) {
            String rawChapter = parsed.flag("chapter");
            if (!CanonicalUri.isValidHsChapter(rawChapter)) {
                writeRedacted(err, "Error: --chapter must be a 2-digit ASCII HS chapter (00..99).", secrets);
                return 2;
            }
            params.put("chapter", rawChapter.strip());
        }

        if (parsed.hasFlag("level")) {
            int level;
            try {
                level = parseIntInRange(parsed.flag("level"), 2, 8, "--level");
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: --level must be one of 2, 4, 6, 8.", secrets);
                return 2;
            }
            if (!LawConstants.HS_CODE_LEVEL_SET.contains(level)) {
                writeRedacted(err, "Error: --level must be one of 2, 4, 6, 8.", secrets);
                return 2;
            }
            params.put("level", level);
        }

        if (parsed.hasFlag("regime")) {
            String rawRegime = parsed.flag("regime");
            if (!LawConstants.HS_TARIFF_REGIME_SET.contains(rawRegime)) {
                writeRedacted(
                    err,
                    "Error: invalid --regime \"" + rawRegime + "\". Expected one of: "
                        + String.join(", ", LawConstants.HS_TARIFF_REGIMES) + ".",
                    secrets
                );
                return 2;
            }
            params.put("regime", rawRegime);
        }

        if (parsed.hasFlag("as-of")) {
            try {
                params.put("as_of", parseIsoDate(parsed.flag("as-of"), "--as-of"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: --as-of must be a valid ISO date (YYYY-MM-DD).", secrets);
                return 2;
            }
        }

        if (parsed.hasFlag("page")) {
            try {
                params.put("page", parseIntInRange(parsed.flag("page"), 1, 200, "--page"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }

        if (parsed.hasFlag("limit")) {
            try {
                params.put("limit", parseIntInRange(parsed.flag("limit"), 1, 50, "--limit"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + ex.getMessage(), secrets);
                return 2;
            }
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        if (isMock) {
            Map<String, Object> mockResult = buildMockHsSearchResponse(params);
            writeRedacted(out, isJson ? prettyJson(mockResult) : formatHsSearchSummary(mockResult), secrets);
            return 0;
        }

        DosLawClient client;
        try {
            client = createRestClient(parsed, env, timeoutMs);
        } catch (ClientSetupException ex) {
            writeRedacted(err, ex.getMessage(), secrets);
            return ex.exitCode;
        }

        try {
            Map<String, Object> result = client.searchHsCodes(params);
            writeRedacted(out, isJson ? prettyJson(result) : formatHsSearchSummary(result), secrets);
            return 0;
        } catch (Exception ex) {
            writeRedacted(err, formatCommandError("hs search", ex), secrets);
            return 1;
        }
    }

    private static int runHsDetail(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "regime", "as-of", "base-url", "api-key", "api-key-env", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("mock", "json");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        boolean isJson = parsed.boolFlag("json");
        boolean isMock = parsed.boolFlag("mock");

        if (parsed.positional.isEmpty()) {
            writeRedacted(err, "Error: hs detail requires a <code> argument (e.g., 8471.30.20).", secrets);
            return 2;
        }
        if (parsed.positional.size() > 1) {
            writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(1) + "\" for hs detail.", secrets);
            return 2;
        }

        String rawCode = parsed.positional.get(0);
        String normalizedCode = normalizeHsCodeStrict(rawCode);
        if (normalizedCode == null) {
            writeRedacted(
                err,
                "Error: invalid HS code \"" + rawCode
                    + "\". Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators).",
                secrets
            );
            return 2;
        }

        String regime = null;
        if (parsed.hasFlag("regime")) {
            regime = parsed.flag("regime");
            if (!LawConstants.HS_TARIFF_REGIME_SET.contains(regime)) {
                writeRedacted(
                    err,
                    "Error: invalid --regime \"" + regime + "\". Expected one of: "
                        + String.join(", ", LawConstants.HS_TARIFF_REGIMES) + ".",
                    secrets
                );
                return 2;
            }
        }

        String asOf = null;
        if (parsed.hasFlag("as-of")) {
            try {
                asOf = parseIsoDate(parsed.flag("as-of"), "--as-of");
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: --as-of must be a valid ISO date (YYYY-MM-DD).", secrets);
                return 2;
            }
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        if (isMock) {
            Map<String, Object> mockDetail = buildMockHsDetailResponse(normalizedCode, regime, asOf);
            writeRedacted(out, isJson ? prettyJson(mockDetail) : formatHsDetailSummary(mockDetail), secrets);
            return 0;
        }

        DosLawClient client;
        try {
            client = createRestClient(parsed, env, timeoutMs);
        } catch (ClientSetupException ex) {
            writeRedacted(err, ex.getMessage(), secrets);
            return ex.exitCode;
        }

        try {
            Map<String, Object> detail = client.getHsCodeDetail(normalizedCode, regime, asOf);
            writeRedacted(out, isJson ? prettyJson(detail) : formatHsDetailSummary(detail), secrets);
            return 0;
        } catch (Exception ex) {
            writeRedacted(err, formatCommandError("hs detail", ex), secrets);
            return 1;
        }
    }

    private static int runHsCalc(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "cif", "currency", "exchange-rate", "regime", "vat", "sct", "as-of",
            "base-url", "api-key", "api-key-env", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("mock", "json");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        boolean isJson = parsed.boolFlag("json");
        boolean isMock = parsed.boolFlag("mock");

        if (parsed.positional.isEmpty()) {
            writeRedacted(err, "Error: hs calc requires a <code> argument (e.g., 8471.30.20).", secrets);
            return 2;
        }
        if (parsed.positional.size() > 1) {
            writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(1) + "\" for hs calc.", secrets);
            return 2;
        }

        String rawCode = parsed.positional.get(0);
        String normalizedCode = normalizeHsCodeStrict(rawCode);
        if (normalizedCode == null) {
            writeRedacted(
                err,
                "Error: invalid HS code \"" + rawCode
                    + "\". Expected 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators).",
                secrets
            );
            return 2;
        }

        if (!parsed.hasFlag("cif")) {
            writeRedacted(err, "Error: hs calc requires --cif <amount>.", secrets);
            return 2;
        }
        Double cifValue = parseFiniteDouble(parsed.flag("cif"));
        if (cifValue == null || cifValue <= 0.0 || cifValue > 1e15) {
            writeRedacted(err, "Error: --cif must be a finite positive number less than or equal to 1e15.", secrets);
            return 2;
        }

        String currency = "VND";
        if (parsed.hasFlag("currency")) {
            currency = parsed.flag("currency");
            if (!LawConstants.HS_TARIFF_CURRENCY_SET.contains(currency)) {
                writeRedacted(
                    err,
                    "Error: invalid --currency \"" + currency + "\". Expected one of: "
                        + String.join(", ", LawConstants.HS_TARIFF_CURRENCIES) + ".",
                    secrets
                );
                return 2;
            }
        }

        Double exchangeRateVnd = null;
        if (parsed.hasFlag("exchange-rate")) {
            exchangeRateVnd = parseFiniteDouble(parsed.flag("exchange-rate"));
            if (exchangeRateVnd == null || exchangeRateVnd <= 0.0 || exchangeRateVnd > 1e9) {
                writeRedacted(
                    err,
                    "Error: --exchange-rate must be a finite positive number less than or equal to 1e9.",
                    secrets
                );
                return 2;
            }
        }
        if ("USD".equals(currency) && exchangeRateVnd == null) {
            writeRedacted(err, "Error: --exchange-rate is required when --currency is 'USD'.", secrets);
            return 2;
        }

        String regime = "MFN";
        if (parsed.hasFlag("regime")) {
            regime = parsed.flag("regime");
            if (!LawConstants.HS_TARIFF_REGIME_SET.contains(regime)) {
                writeRedacted(
                    err,
                    "Error: invalid --regime \"" + regime + "\". Expected one of: "
                        + String.join(", ", LawConstants.HS_TARIFF_REGIMES) + ".",
                    secrets
                );
                return 2;
            }
        }

        Double vatRatePct = null;
        if (parsed.hasFlag("vat")) {
            vatRatePct = parseFiniteDouble(parsed.flag("vat"));
            if (vatRatePct == null || vatRatePct < 0.0 || vatRatePct > 100.0) {
                writeRedacted(err, "Error: --vat must be a finite number between 0 and 100.", secrets);
                return 2;
            }
        }

        Double sctRatePct = null;
        if (parsed.hasFlag("sct")) {
            sctRatePct = parseFiniteDouble(parsed.flag("sct"));
            if (sctRatePct == null || sctRatePct < 0.0 || sctRatePct > 500.0) {
                writeRedacted(err, "Error: --sct must be a finite number between 0 and 500.", secrets);
                return 2;
            }
        }

        String asOf = null;
        if (parsed.hasFlag("as-of")) {
            try {
                asOf = parseIsoDate(parsed.flag("as-of"), "--as-of");
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: --as-of must be a valid ISO date (YYYY-MM-DD).", secrets);
                return 2;
            }
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("hs_code", normalizedCode);
        payload.put("cif_value", cifValue);
        payload.put("currency", currency);
        if (exchangeRateVnd != null) {
            payload.put("exchange_rate_vnd", exchangeRateVnd);
        }
        payload.put("regime", regime);
        if (vatRatePct != null) {
            payload.put("vat_rate_pct", vatRatePct);
        }
        if (sctRatePct != null) {
            payload.put("sct_rate_pct", sctRatePct);
        }
        if (asOf != null) {
            payload.put("as_of", asOf);
        }

        if (isMock) {
            Map<String, Object> mockCalc = buildMockHsCalcResponse(payload);
            writeRedacted(out, isJson ? prettyJson(mockCalc) : formatHsCalcSummary(mockCalc), secrets);
            return 0;
        }

        DosLawClient client;
        try {
            client = createRestClient(parsed, env, timeoutMs);
        } catch (ClientSetupException ex) {
            writeRedacted(err, ex.getMessage(), secrets);
            return ex.exitCode;
        }

        try {
            Map<String, Object> response = client.calculateHsTariff(payload);
            writeRedacted(out, isJson ? prettyJson(response) : formatHsCalcSummary(response), secrets);
            return 0;
        } catch (Exception ex) {
            writeRedacted(err, formatCommandError("hs calc", ex), secrets);
            return 1;
        }
    }

    private static String normalizeHsCodeStrict(String raw) {
        if (raw == null || raw.contains("..")) {
            return null;
        }
        return CanonicalUri.normalizeHsCodeInput(raw);
    }

    /**
     * Formats a normalized 2-, 4-, 6-, or 8-digit HS code with standard dots (e.g. {@code 8471.30.20}).
     *
     * @param code normalized ASCII HS digits
     * @return dotted display code
     */
    public static String formatHsCodeDigits(String code) {
        if (code == null) {
            return "";
        }
        return switch (code.length()) {
            case 4 -> code.substring(0, 2) + "." + code.substring(2, 4);
            case 6 -> code.substring(0, 4) + "." + code.substring(4, 6);
            case 8 -> code.substring(0, 4) + "." + code.substring(4, 6) + "." + code.substring(6, 8);
            default -> code;
        };
    }

    private static Double parseFiniteDouble(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || !DECIMAL_NUMBER_PATTERN.matcher(trimmed).matches()) {
            return null;
        }
        try {
            double v = Double.parseDouble(trimmed);
            return Double.isFinite(v) ? v : null;
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private static List<Map<String, Object>> mockHsCatalog() {
        List<Map<String, Object>> catalog = new ArrayList<>();

        Map<String, Object> laptop = new LinkedHashMap<>();
        laptop.put("code", "84713020");
        laptop.put("code_formatted", "8471.30.20");
        laptop.put("parent_code", "847130");
        laptop.put("level", 8);
        laptop.put("chapter", "84");
        laptop.put("description_vi", "Máy tính xách tay kể cả notebook và subnotebook");
        laptop.put("description_en", "Laptops including notebooks and subnotebooks");
        laptop.put("unit_vi", "Cái/chiếc");
        laptop.put("unit_en", "Unit");
        laptop.put("source_doc_uri", "vn/nd/2023/26-2023-nd-cp");
        laptop.put("source_url", "https://customs.gov.vn/index.jsp?pageId=5281");
        laptop.put("valid_range", nullableList("2023-07-15", null));
        laptop.put("mfn_rate_pct", 0);
        laptop.put("mfn_rate_text", "0%");
        laptop.put("best_fta_regime", "ATIGA");
        laptop.put("best_fta_rate_pct", 0);
        laptop.put("best_fta_rate_text", "0%");
        laptop.put("best_fta_co_form", "Form D");
        laptop.put("updated_at", HS_MOCK_UPDATED_AT);
        catalog.add(laptop);

        Map<String, Object> coffee = new LinkedHashMap<>();
        coffee.put("code", "09012110");
        coffee.put("code_formatted", "0901.21.10");
        coffee.put("parent_code", "090121");
        coffee.put("level", 8);
        coffee.put("chapter", "09");
        coffee.put("description_vi", "Cà phê đã rang, chưa khử chất caffein, chưa xay");
        coffee.put("description_en", "Coffee, roasted, not decaffeinated, unground");
        coffee.put("unit_vi", "Kg");
        coffee.put("unit_en", "Kg");
        coffee.put("source_doc_uri", "vn/nd/2023/26-2023-nd-cp");
        coffee.put("source_url", "https://customs.gov.vn/index.jsp?pageId=5281");
        coffee.put("valid_range", nullableList("2023-07-15", null));
        coffee.put("mfn_rate_pct", 30);
        coffee.put("mfn_rate_text", "30%");
        coffee.put("best_fta_regime", "EVFTA");
        coffee.put("best_fta_rate_pct", 0);
        coffee.put("best_fta_rate_text", "0%");
        coffee.put("best_fta_co_form", "EUR.1 / REX");
        coffee.put("updated_at", HS_MOCK_UPDATED_AT);
        catalog.add(coffee);

        Map<String, Object> sedan = new LinkedHashMap<>();
        sedan.put("code", "87032351");
        sedan.put("code_formatted", "8703.23.51");
        sedan.put("parent_code", "870323");
        sedan.put("level", 8);
        sedan.put("chapter", "87");
        sedan.put("description_vi", "Xe ô tô chở người loại sedan, dung tích xi lanh trên 1.500 cc đến 2.000 cc");
        sedan.put("description_en", "Motor cars (sedan), cylinder capacity > 1,500 cc to 2,000 cc");
        sedan.put("unit_vi", "Chiếc");
        sedan.put("unit_en", "Unit");
        sedan.put("source_doc_uri", "vn/nd/2023/26-2023-nd-cp");
        sedan.put("source_url", "https://customs.gov.vn/index.jsp?pageId=5281");
        sedan.put("valid_range", nullableList("2023-07-15", null));
        sedan.put("mfn_rate_pct", 45);
        sedan.put("mfn_rate_text", "45%");
        sedan.put("best_fta_regime", "ATIGA");
        sedan.put("best_fta_rate_pct", 0);
        sedan.put("best_fta_rate_text", "0%");
        sedan.put("best_fta_co_form", "Form D");
        sedan.put("updated_at", HS_MOCK_UPDATED_AT);
        catalog.add(sedan);

        return catalog;
    }

    private static List<Object> nullableList(Object... items) {
        List<Object> list = new ArrayList<>(items.length);
        for (Object item : items) {
            list.add(item);
        }
        return list;
    }

    private static Map<String, Object> buildMockHsSearchResponse(Map<String, Object> params) {
        String q = params.get("q") instanceof String s ? s : null;
        String qLower = q != null ? q.toLowerCase(Locale.ROOT) : null;
        String qDigits = q != null ? q.replace(".", "").replace(" ", "") : null;
        String chapter = params.get("chapter") instanceof String s ? s : null;
        Integer level = params.get("level") instanceof Number n ? n.intValue() : null;

        List<Map<String, Object>> filtered = new ArrayList<>();
        for (Map<String, Object> item : mockHsCatalog()) {
            if (chapter != null && !chapter.equals(item.get("chapter"))) {
                continue;
            }
            if (level != null && !level.equals(item.get("level"))) {
                continue;
            }
            if (qLower != null) {
                String hay = (stringOrDefault(item.get("code"), "") + " "
                    + stringOrDefault(item.get("code_formatted"), "") + " "
                    + stringOrDefault(item.get("description_vi"), "") + " "
                    + stringOrDefault(item.get("description_en"), "")).toLowerCase(Locale.ROOT);
                boolean matchesText = hay.contains(qLower);
                boolean matchesDigits = qDigits != null && !qDigits.isEmpty()
                    && stringOrDefault(item.get("code"), "").contains(qDigits);
                if (!matchesText && !matchesDigits) {
                    continue;
                }
            }
            filtered.add(item);
        }

        int page = params.get("page") instanceof Number n ? n.intValue() : 1;
        int limit = params.get("limit") instanceof Number n ? n.intValue() : 20;
        int start = Math.min(filtered.size(), Math.max(0, (page - 1) * limit));
        int end = Math.min(filtered.size(), start + limit);
        List<Map<String, Object>> pageItems = new ArrayList<>(filtered.subList(start, end));

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("items", pageItems);
        res.put("total", filtered.size());
        res.put("page", page);
        res.put("limit", limit);
        res.put("as_of", params.get("as_of") instanceof String s ? s : HS_MOCK_AS_OF);
        return res;
    }

    private static List<Map<String, Object>> buildMockHsRates(String code, int mfnRatePct, String regimeFilter) {
        List<Map<String, Object>> allRates = new ArrayList<>();

        Map<String, Object> mfn = new LinkedHashMap<>();
        mfn.put("id", "rate-" + code + "-mfn");
        mfn.put("hs_code", code);
        mfn.put("regime", "MFN");
        mfn.put("rate_pct", mfnRatePct);
        mfn.put("rate_text", mfnRatePct + "%");
        mfn.put("in_quota_rate_pct", null);
        mfn.put("out_quota_rate_pct", null);
        mfn.put("co_form", null);
        mfn.put("source_doc_uri", "vn/nd/2023/26-2023-nd-cp");
        mfn.put("source_url", "https://customs.gov.vn/index.jsp?pageId=5281");
        mfn.put("notes", "Preferential import tariff (MFN).");
        mfn.put("effective_year", 2026);
        mfn.put("is_overlay", false);
        mfn.put("valid_range", nullableList("2023-07-15", null));
        mfn.put("updated_at", HS_MOCK_UPDATED_AT);
        allRates.add(mfn);

        Map<String, Object> evfta = new LinkedHashMap<>();
        evfta.put("id", "rate-" + code + "-evfta");
        evfta.put("hs_code", code);
        evfta.put("regime", "EVFTA");
        evfta.put("rate_pct", 0);
        evfta.put("rate_text", "0%");
        evfta.put("in_quota_rate_pct", null);
        evfta.put("out_quota_rate_pct", null);
        evfta.put("co_form", "EUR.1 / REX");
        evfta.put("source_doc_uri", "vn/nd/2022/116-2022-nd-cp");
        evfta.put("source_url", "https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158612");
        evfta.put("notes", "Requires valid EUR.1 or REX self-certification.");
        evfta.put("effective_year", 2026);
        evfta.put("is_overlay", false);
        evfta.put("valid_range", List.of("2026-01-01", "2026-12-31"));
        evfta.put("updated_at", HS_MOCK_UPDATED_AT);
        allRates.add(evfta);

        Map<String, Object> atiga = new LinkedHashMap<>();
        atiga.put("id", "rate-" + code + "-atiga");
        atiga.put("hs_code", code);
        atiga.put("regime", "ATIGA");
        atiga.put("rate_pct", 0);
        atiga.put("rate_text", "0%");
        atiga.put("in_quota_rate_pct", null);
        atiga.put("out_quota_rate_pct", null);
        atiga.put("co_form", "Form D");
        atiga.put("source_doc_uri", "vn/nd/2022/126-2022-nd-cp");
        atiga.put("source_url", "https://customs.gov.vn/index.jsp?pageId=5281");
        atiga.put("notes", "Requires valid ASEAN C/O Form D.");
        atiga.put("effective_year", 2026);
        atiga.put("is_overlay", false);
        atiga.put("valid_range", List.of("2026-01-01", "2026-12-31"));
        atiga.put("updated_at", HS_MOCK_UPDATED_AT);
        allRates.add(atiga);

        if (regimeFilter == null) {
            return allRates;
        }
        List<Map<String, Object>> matched = new ArrayList<>();
        for (Map<String, Object> r : allRates) {
            if (regimeFilter.equals(r.get("regime"))) {
                matched.add(r);
            }
        }
        if (!matched.isEmpty()) {
            return matched;
        }

        int ratePct = "VAT".equals(regimeFilter)
            ? 10
            : ("NORMAL".equals(regimeFilter) ? (int) Math.round(mfnRatePct * 1.5) : 0);
        Map<String, Object> custom = new LinkedHashMap<>();
        custom.put("id", "rate-" + code + "-" + regimeFilter.toLowerCase(Locale.ROOT));
        custom.put("hs_code", code);
        custom.put("regime", regimeFilter);
        custom.put("rate_pct", ratePct);
        custom.put("rate_text", ratePct + "%");
        custom.put("in_quota_rate_pct", null);
        custom.put("out_quota_rate_pct", null);
        custom.put("co_form", CanonicalUri.isHsFtaRegime(regimeFilter) ? "C/O " + regimeFilter : null);
        custom.put("source_doc_uri", "vn/nd/2023/26-2023-nd-cp");
        custom.put("source_url", "https://customs.gov.vn/index.jsp?pageId=5281");
        custom.put("notes", null);
        custom.put("effective_year", 2026);
        custom.put("is_overlay", false);
        custom.put("valid_range", List.of("2026-01-01", "2026-12-31"));
        custom.put("updated_at", HS_MOCK_UPDATED_AT);
        return List.of(custom);
    }

    private static Map<String, Object> buildMockHsDetailResponse(String normalizedCode, String regime, String asOf) {
        Map<String, Object> base = null;
        for (Map<String, Object> item : mockHsCatalog()) {
            if (normalizedCode.equals(item.get("code"))) {
                base = new LinkedHashMap<>(item);
                break;
            }
        }

        int level = normalizedCode.length();
        String chapter = normalizedCode.substring(0, 2);
        String formatted = formatHsCodeDigits(normalizedCode);
        if (base == null) {
            base = new LinkedHashMap<>();
            base.put("code", normalizedCode);
            base.put("code_formatted", formatted);
            base.put("parent_code", level > 2 ? normalizedCode.substring(0, level - 2) : null);
            base.put("level", level);
            base.put("chapter", chapter);
            base.put("description_vi", "Hàng hóa thuộc mã HS " + formatted + " (mock fixture)");
            base.put("description_en", "Goods classified under HS " + formatted + " (mock fixture)");
            base.put("unit_vi", "Cái/chiếc");
            base.put("unit_en", "Unit");
            base.put("source_doc_uri", "vn/nd/2023/26-2023-nd-cp");
            base.put("source_url", "https://customs.gov.vn/index.jsp?pageId=5281");
            base.put("valid_range", nullableList("2023-07-15", null));
            base.put("mfn_rate_pct", 10);
            base.put("mfn_rate_text", "10%");
            base.put("best_fta_regime", "EVFTA");
            base.put("best_fta_rate_pct", 0);
            base.put("best_fta_rate_text", "0%");
            base.put("best_fta_co_form", "EUR.1 / REX");
            base.put("updated_at", HS_MOCK_UPDATED_AT);
        }

        int mfnRatePct = base.get("mfn_rate_pct") instanceof Number n ? n.intValue() : 10;
        List<Map<String, Object>> rates = buildMockHsRates(normalizedCode, mfnRatePct, regime);
        Map<String, Object> bestPreferential = null;
        for (Map<String, Object> r : rates) {
            String rName = stringOrDefault(r.get("regime"), "");
            if (CanonicalUri.isHsFtaRegime(rName)) {
                if ("EVFTA".equals(rName)) {
                    bestPreferential = r;
                    break;
                }
                if (bestPreferential == null) {
                    bestPreferential = r;
                }
            }
        }

        List<Map<String, Object>> breadcrumb = new ArrayList<>();
        breadcrumb.add(orderedMap(
            "code", chapter,
            "code_formatted", chapter,
            "level", 2,
            "description_vi", "Chương " + chapter,
            "description_en", "Chapter " + chapter
        ));
        if (level >= 4) {
            String code4 = normalizedCode.substring(0, 4);
            String fmt4 = formatHsCodeDigits(code4);
            breadcrumb.add(orderedMap(
                "code", code4,
                "code_formatted", fmt4,
                "level", 4,
                "description_vi", "Nhóm " + fmt4,
                "description_en", "Heading " + fmt4
            ));
        }

        base.put("as_of", asOf != null ? asOf : HS_MOCK_AS_OF);
        base.put("breadcrumb", breadcrumb);
        base.put("children", List.of());
        base.put("rates", rates);
        base.put("best_preferential_rate", bestPreferential);
        return base;
    }

    private static Map<String, Object> buildMockHsCalcResponse(Map<String, Object> req) {
        String code = stringOrDefault(req.get("hs_code"), "");
        Map<String, Object> existing = null;
        for (Map<String, Object> item : mockHsCatalog()) {
            if (code.equals(item.get("code"))) {
                existing = item;
                break;
            }
        }

        double cifValue = ((Number) req.get("cif_value")).doubleValue();
        String currency = stringOrDefault(req.get("currency"), "VND");
        String regime = stringOrDefault(req.get("regime"), "MFN");
        Double exchangeRateVnd = req.get("exchange_rate_vnd") instanceof Number n ? n.doubleValue() : null;

        BigDecimal cifBd = BigDecimal.valueOf(cifValue);
        BigDecimal cifVndBd = ("USD".equals(currency) && exchangeRateVnd != null)
            ? cifBd.multiply(BigDecimal.valueOf(exchangeRateVnd)).setScale(0, RoundingMode.HALF_UP)
            : cifBd.setScale(0, RoundingMode.HALF_UP);

        double baseMfnRate = (existing != null && existing.get("mfn_rate_pct") instanceof Number n)
            ? n.doubleValue()
            : 10.0;
        double importDutyRatePct = "MFN".equals(regime)
            ? baseMfnRate
            : ("NORMAL".equals(regime) ? Math.round(baseMfnRate * 1.5) : 0.0);
        BigDecimal hundred = BigDecimal.valueOf(100);
        BigDecimal importDutyBd = cifVndBd
            .multiply(BigDecimal.valueOf(importDutyRatePct))
            .divide(hundred, 0, RoundingMode.HALF_UP);

        double sctRatePct = req.get("sct_rate_pct") instanceof Number n ? n.doubleValue() : 0.0;
        BigDecimal sctBd = cifVndBd.add(importDutyBd)
            .multiply(BigDecimal.valueOf(sctRatePct))
            .divide(hundred, 0, RoundingMode.HALF_UP);

        double vatRatePct = req.get("vat_rate_pct") instanceof Number n ? n.doubleValue() : 10.0;
        BigDecimal vatBd = cifVndBd.add(importDutyBd).add(sctBd)
            .multiply(BigDecimal.valueOf(vatRatePct))
            .divide(hundred, 0, RoundingMode.HALF_UP);

        BigDecimal totalTaxBd = importDutyBd.add(sctBd).add(vatBd);
        BigDecimal landedCostBd = cifVndBd.add(totalTaxBd);

        Number cifValueVnd = toJsonNumber(cifVndBd);
        Number importDutyVnd = toJsonNumber(importDutyBd);
        Number sctVnd = toJsonNumber(sctBd);
        Number vatVnd = toJsonNumber(vatBd);
        Number totalTaxVnd = toJsonNumber(totalTaxBd);
        Number landedCostVnd = toJsonNumber(landedCostBd);

        String coForm = switch (regime) {
            case "EVFTA" -> "EUR.1 / REX";
            case "ATIGA" -> "Form D";
            case "MFN", "NORMAL", "EXPORT", "VAT", "SCT" -> null;
            default -> "C/O " + regime;
        };

        String formatted = formatHsCodeDigits(code);
        String descVi = existing != null
            ? stringOrDefault(existing.get("description_vi"), "")
            : "Hàng hóa thuộc mã HS " + formatted + " (mock fixture)";

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("hs_code", code);
        out.put("code_formatted", formatted);
        out.put("description_vi", descVi);
        out.put("regime", regime);
        out.put("co_form", coForm);
        out.put("as_of", req.get("as_of") instanceof String s ? s : HS_MOCK_AS_OF);
        out.put("cif_value", cifValue);
        out.put("currency", currency);
        out.put("exchange_rate_vnd", exchangeRateVnd);
        out.put("cif_value_vnd", cifValueVnd);
        out.put("import_duty_rate_pct", importDutyRatePct);
        out.put("import_duty_rate_text", formatPct(importDutyRatePct));
        out.put("import_duty_vnd", importDutyVnd);
        out.put("sct_rate_pct", sctRatePct);
        out.put("sct_vnd", sctVnd);
        out.put("vat_rate_pct", vatRatePct);
        out.put("vat_rate_text", formatPct(vatRatePct));
        out.put("vat_vnd", vatVnd);
        out.put("total_tax_vnd", totalTaxVnd);
        out.put("landed_cost_vnd", landedCostVnd);
        out.put("source_doc_uri", "EVFTA".equals(regime) ? "vn/nd/2022/116-2022-nd-cp" : "vn/nd/2023/26-2023-nd-cp");
        out.put("notes", coForm != null
            ? "Offline mock calculation. Preferential rate requires valid " + coForm + "."
            : "Offline mock calculation.");
        return out;
    }

    private static Number toJsonNumber(BigDecimal bd) {
        try {
            return bd.longValueExact();
        } catch (ArithmeticException ex) {
            return bd.doubleValue();
        }
    }

    private static String formatPlainNumber(Object value) {
        if (value == null) {
            return "0";
        }
        if (value instanceof Double d) {
            if (!Double.isFinite(d)) {
                return String.valueOf(d);
            }
            return BigDecimal.valueOf(d).stripTrailingZeros().toPlainString();
        }
        if (value instanceof Float f) {
            if (!Float.isFinite(f)) {
                return String.valueOf(f);
            }
            return BigDecimal.valueOf(f.doubleValue()).stripTrailingZeros().toPlainString();
        }
        return String.valueOf(value);
    }

    private static String formatPct(double pct) {
        if (pct == Math.rint(pct)) {
            return ((long) pct) + "%";
        }
        return BigDecimal.valueOf(pct).stripTrailingZeros().toPlainString() + "%";
    }

    private static String formatHsSearchSummary(Map<String, Object> output) {
        List<?> items = output.get("items") instanceof List<?> l ? l : List.of();
        String asOf = stringOrDefault(output.get("as_of"), "latest");
        long total = longOrDefault(output.get("total"), items.size());
        long page = longOrDefault(output.get("page"), 1);
        long limit = longOrDefault(output.get("limit"), 20);

        StringBuilder sb = new StringBuilder();
        sb.append("Vietnam HS Codes (as of ").append(asOf).append(") — ")
            .append(total).append(" matching item(s) (page ").append(page).append(", limit ").append(limit).append(")");
        if (items.isEmpty()) {
            sb.append("\n\nNo matching HS codes found.");
            return sb.toString();
        }
        sb.append("\n\nItems:");
        for (int i = 0; i < items.size(); i++) {
            Map<String, Object> item = asMap(items.get(i));
            String code = stringOrDefault(item.get("code"), "");
            String fmt = stringOrDefault(item.get("code_formatted"), formatHsCodeDigits(code));
            String level = String.valueOf(item.getOrDefault("level", ""));
            String chapter = stringOrDefault(item.get("chapter"), "");
            String desc = stringOrDefault(item.get("description_vi"), "");
            String mfn = item.get("mfn_rate_text") instanceof String s
                ? s
                : (item.get("mfn_rate_pct") != null ? item.get("mfn_rate_pct") + "%" : "n/a");
            String fta;
            String bestRegime = stringOrDefault(item.get("best_fta_regime"), "");
            if (!bestRegime.isEmpty()) {
                String ftaRate = item.get("best_fta_rate_text") instanceof String s
                    ? s
                    : (item.get("best_fta_rate_pct") != null ? item.get("best_fta_rate_pct") + "%" : "n/a");
                String co = stringOrDefault(item.get("best_fta_co_form"), "");
                fta = bestRegime + " " + ftaRate + (co.isEmpty() ? "" : " (" + co + ")");
            } else {
                fta = "none";
            }
            sb.append("\n  ").append(i + 1).append(". ").append(fmt)
                .append(" (").append(code).append(", level ").append(level).append(", ch.").append(chapter)
                .append(") — ").append(desc);
            sb.append("\n     MFN: ").append(mfn).append(" | Best FTA: ").append(fta);
        }
        return sb.toString();
    }

    private static String formatHsDetailSummary(Map<String, Object> detail) {
        String code = stringOrDefault(detail.get("code"), "");
        String fmt = stringOrDefault(detail.get("code_formatted"), formatHsCodeDigits(code));
        String level = String.valueOf(detail.getOrDefault("level", ""));
        String chapter = stringOrDefault(detail.get("chapter"), "");

        StringBuilder sb = new StringBuilder();
        sb.append("HS Code: ").append(fmt).append(" (").append(code).append(") — Level ")
            .append(level).append(", Chapter ").append(chapter);
        sb.append("\nDescription (VI): ").append(stringOrDefault(detail.get("description_vi"), ""));
        String descEn = stringOrDefault(detail.get("description_en"), "");
        if (!descEn.isEmpty()) {
            sb.append("\nDescription (EN): ").append(descEn);
        }
        String asOf = stringOrDefault(detail.get("as_of"), "");
        if (!asOf.isEmpty()) {
            sb.append("\nAs of: ").append(asOf);
        }
        String srcUri = stringOrDefault(detail.get("source_doc_uri"), "");
        if (!srcUri.isEmpty()) {
            sb.append("\nSource URI: ").append(srcUri);
        }
        if (detail.get("rates") instanceof List<?> rates && !rates.isEmpty()) {
            sb.append("\n\nTariff Rates:");
            for (Object rObj : rates) {
                Map<String, Object> rate = asMap(rObj);
                String rLabel = rate.get("rate_text") instanceof String s
                    ? s
                    : (rate.get("rate_pct") != null ? rate.get("rate_pct") + "%" : "n/a");
                String co = stringOrDefault(rate.get("co_form"), "");
                sb.append("\n  - ").append(stringOrDefault(rate.get("regime"), ""))
                    .append(": ").append(rLabel)
                    .append(co.isEmpty() ? "" : " | C/O: " + co);
            }
        }
        return sb.toString();
    }

    private static String formatHsCalcSummary(Map<String, Object> result) {
        String code = stringOrDefault(result.get("hs_code"), "");
        String fmt = stringOrDefault(result.get("code_formatted"), formatHsCodeDigits(code));
        String dutyText = result.get("import_duty_rate_text") instanceof String s
            ? s
            : (result.get("import_duty_rate_pct") instanceof Number n ? formatPct(n.doubleValue()) : "0%");
        String sctText = result.get("sct_rate_pct") instanceof Number n ? formatPct(n.doubleValue()) : "n/a";
        String vatText = result.get("vat_rate_text") instanceof String s
            ? s
            : (result.get("vat_rate_pct") instanceof Number n ? formatPct(n.doubleValue()) : "n/a");

        StringBuilder sb = new StringBuilder();
        sb.append("HS Tariff Calculation: ").append(fmt).append(" (").append(code)
            .append(") — Regime: ").append(stringOrDefault(result.get("regime"), "MFN"));
        sb.append("\nDescription: ").append(stringOrDefault(result.get("description_vi"), ""));
        sb.append("\nCIF: ").append(formatPlainNumber(result.get("cif_value"))).append(' ')
            .append(stringOrDefault(result.get("currency"), "VND"))
            .append(" (").append(formatPlainNumber(result.get("cif_value_vnd"))).append(" VND)");
        sb.append("\nImport Duty (").append(dutyText).append("): ").append(formatPlainNumber(result.get("import_duty_vnd"))).append(" VND");
        sb.append("\nSCT (").append(sctText).append("): ").append(formatPlainNumber(result.get("sct_vnd"))).append(" VND");
        sb.append("\nVAT (").append(vatText).append("): ").append(formatPlainNumber(result.get("vat_vnd"))).append(" VND");
        sb.append("\nTotal Tax: ").append(formatPlainNumber(result.get("total_tax_vnd"))).append(" VND");
        sb.append("\nLanded Cost: ").append(formatPlainNumber(result.get("landed_cost_vnd"))).append(" VND");
        String coForm = stringOrDefault(result.get("co_form"), "");
        if (!coForm.isEmpty()) {
            sb.append("\nC/O Form: ").append(coForm);
        }
        String srcUri = stringOrDefault(result.get("source_doc_uri"), "");
        if (!srcUri.isEmpty()) {
            sb.append("\nLegal Basis: ").append(srcUri);
        }
        String notes = stringOrDefault(result.get("notes"), "");
        if (!notes.isEmpty()) {
            sb.append("\nNotes: ").append(notes);
        }
        return sb.toString();
    }

    // -------------------------------------------------------------------------
    // Embedded Ephemeral Loopback Mock Server (--mock)
    // -------------------------------------------------------------------------

    private static final class MockLoopbackServer implements AutoCloseable {
        final String baseUrl;
        final String mcpUrl;
        private final HttpServer server;
        private final ExecutorService executor;

        private MockLoopbackServer(HttpServer server, ExecutorService executor, int port) {
            this.server = server;
            this.executor = executor;
            this.baseUrl = "http://127.0.0.1:" + port + "/v1/law";
            this.mcpUrl = "http://127.0.0.1:" + port + "/mcp/law";
        }

        static MockLoopbackServer start() throws IOException {
            HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            ExecutorService exec = Executors.newCachedThreadPool(r -> {
                Thread t = new Thread(r, "dos-law-cli-mock");
                t.setDaemon(true);
                return t;
            });
            srv.setExecutor(exec);
            srv.createContext("/v1/law/health", MockLoopbackServer::handleHealth);
            srv.createContext("/v1/law/catalog", MockLoopbackServer::handleCatalog);
            srv.createContext("/mcp/law", MockLoopbackServer::handleMcp);
            srv.start();
            return new MockLoopbackServer(srv, exec, srv.getAddress().getPort());
        }

        @Override
        public void close() {
            try {
                server.stop(0);
            } finally {
                executor.shutdownNow();
            }
        }

        private static void handleHealth(HttpExchange ex) throws IOException {
            try {
                if (!"GET".equalsIgnoreCase(ex.getRequestMethod())) {
                    sendJson(ex, 405, orderedMap("error", "Method Not Allowed"));
                    return;
                }
                sendJson(ex, 200, orderedMap(
                    "status", "ok",
                    "service", "dos-law-mock",
                    "version", LawConstants.SDK_VERSION
                ));
            } finally {
                ex.close();
            }
        }

        private static void handleCatalog(HttpExchange ex) throws IOException {
            try {
                if (!"GET".equalsIgnoreCase(ex.getRequestMethod())) {
                    sendJson(ex, 405, orderedMap("error", "Method Not Allowed"));
                    return;
                }
                sendJson(ex, 200, orderedMap(
                    "as_of_date", "2026-01-01",
                    "degraded", false,
                    "items", List.of(orderedMap(
                        "doc_uri", "vn/nd/2020/123-nd-cp",
                        "doc_type", "nd",
                        "doc_number", "123/2020/NĐ-CP",
                        "title", "Nghị định về hóa đơn, chứng từ",
                        "issuer", "Chính phủ",
                        "effectiveness_status", "effective",
                        "quality_tier", "gold"
                    )),
                    "pagination", orderedMap("page", 1, "limit", 10, "total_items", 1, "total_pages", 1),
                    "facets", orderedMap("total_documents", 1)
                ));
            } finally {
                ex.close();
            }
        }

        private static void handleMcp(HttpExchange ex) throws IOException {
            try {
                if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
                    sendJson(ex, 405, orderedMap("error", "Method Not Allowed"));
                    return;
                }
                String auth = ex.getRequestHeaders().getFirst("Authorization");
                if (auth == null || !auth.startsWith("Bearer ")) {
                    sendJson(ex, 401, orderedMap(
                        "jsonrpc", "2.0",
                        "id", null,
                        "error", orderedMap("code", -32001, "message", "Missing Bearer API key")
                    ));
                    return;
                }

                String rawBody;
                try (InputStream is = ex.getRequestBody()) {
                    rawBody = new String(is.readAllBytes(), StandardCharsets.UTF_8);
                }

                Map<String, Object> req;
                try {
                    req = Json.parseObject(rawBody);
                } catch (IllegalArgumentException parseErr) {
                    sendJson(ex, 400, orderedMap(
                        "jsonrpc", "2.0",
                        "id", null,
                        "error", orderedMap("code", -32700, "message", "Parse error")
                    ));
                    return;
                }

                ex.getResponseHeaders().set("Mcp-Session-Id", "mock-session-java-cli");
                Object reqId = req.get("id");
                String method = req.get("method") instanceof String s ? s : "";

                switch (method) {
                    case "notifications/initialized" -> {
                        ex.sendResponseHeaders(202, -1);
                    }
                    case "initialize" -> {
                        sendJson(ex, 200, orderedMap(
                            "jsonrpc", "2.0",
                            "id", reqId,
                            "result", orderedMap(
                                "protocolVersion", LawConstants.MCP_PROTOCOL_VERSION,
                                "capabilities", orderedMap("tools", orderedMap("listChanged", false)),
                                "serverInfo", orderedMap("name", "dos-law-mock-mcp", "version", LawConstants.SDK_VERSION)
                            )
                        ));
                    }
                    case "ping" -> {
                        sendJson(ex, 200, orderedMap("jsonrpc", "2.0", "id", reqId, "result", Map.of()));
                    }
                    case "tools/list" -> {
                        List<Map<String, Object>> tools = new ArrayList<>(LawConstants.CANONICAL_MCP_TOOLS.size());
                        for (String name : LawConstants.CANONICAL_MCP_TOOLS) {
                            tools.add(orderedMap(
                                "name", name,
                                "description", "Mock canonical DOS Law MCP tool: " + name,
                                "inputSchema", orderedMap("type", "object")
                            ));
                        }
                        sendJson(ex, 200, orderedMap(
                            "jsonrpc", "2.0",
                            "id", reqId,
                            "result", orderedMap("tools", tools)
                        ));
                    }
                    case "tools/call" -> {
                        Object paramsObj = req.get("params");
                        if (!(paramsObj instanceof Map<?, ?> paramsMap) || !(paramsMap.get("name") instanceof String toolName)) {
                            sendJson(ex, 200, orderedMap(
                                "jsonrpc", "2.0",
                                "id", reqId,
                                "error", orderedMap("code", -32602, "message", "Invalid tools/call params")
                            ));
                            return;
                        }
                        Map<String, Object> callArgs = paramsMap.get("arguments") instanceof Map<?, ?> m
                            ? toStringKeyMap(m)
                            : Map.of();
                        Map<String, Object> fixture = buildMockToolFixture(toolName, callArgs);
                        if (fixture == null) {
                            sendJson(ex, 200, orderedMap(
                                "jsonrpc", "2.0",
                                "id", reqId,
                                "error", orderedMap("code", -32601, "message", "Unknown MCP tool: " + toolName)
                            ));
                            return;
                        }
                        sendJson(ex, 200, orderedMap(
                            "jsonrpc", "2.0",
                            "id", reqId,
                            "result", orderedMap(
                                "content", List.of(orderedMap("type", "text", "text", Json.stringify(fixture))),
                                "structuredContent", fixture,
                                "isError", false
                            )
                        ));
                    }
                    default -> {
                        sendJson(ex, 200, orderedMap(
                            "jsonrpc", "2.0",
                            "id", reqId,
                            "error", orderedMap("code", -32601, "message", "Method not found: " + method)
                        ));
                    }
                }
            } finally {
                ex.close();
            }
        }

        private static Map<String, Object> buildMockToolFixture(String toolName, Map<String, Object> args) {
            if (!LawConstants.CANONICAL_MCP_TOOLS.contains(toolName)) {
                return null;
            }
            return switch (toolName) {
                case "search_laws" -> orderedMap(
                    "query_as_of_date", "2026-01-01",
                    "answer_mode", "grounded",
                    "confidence", "high",
                    "evidence", List.of(orderedMap(
                        "node_uri", "vn/nd/2020/123-nd-cp/art-10",
                        "doc_number", "123/2020/ND-CP",
                        "quality_tier", "gold",
                        "effectiveness_at_date", "effective",
                        "excerpt", "Nội dung của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP."
                    )),
                    "echo_query", args.getOrDefault("query", "")
                );
                case "verify_citation" -> orderedMap(
                    "verdict", "supported",
                    "confidence", "high",
                    "cited_doc_number", "123/2020/ND-CP",
                    "matched_node_uri", "vn/nd/2020/123-nd-cp/art-10",
                    "as_of_date", "2026-01-01"
                );
                case "check_effectiveness" -> orderedMap(
                    "uri", "vn/nd/2020/123-nd-cp",
                    "as_of_date", "2026-01-01",
                    "effectiveness_status", "effective"
                );
                case "assess_regulatory_impact" -> orderedMap(
                    "target_uri", "vn/nd/2020/123-nd-cp/art-10",
                    "date_a", "2024-01-01",
                    "date_b", "2025-07-01",
                    "impact_level", "medium",
                    "human_review_required", true
                );
                case "search_precedents" -> orderedMap(
                    "items", List.of(orderedMap(
                        "slug", "an-le-so-01-2016-al",
                        "precedent_number", "Án lệ số 01/2016/AL",
                        "status", "active",
                        "domain_slug", "dan-su"
                    )),
                    "total", 1
                );
                case "search_templates" -> orderedMap(
                    "items", List.of(orderedMap(
                        "id", "curated:hop-dong-lao-dong-khong-xac-dinh-thoi-han",
                        "title", "Hợp đồng lao động không xác định thời hạn",
                        "source_type", "curated_contract",
                        "effectiveness_status", "valid"
                    )),
                    "pagination", orderedMap("page", 1, "limit", 5, "total_items", 1, "total_pages", 1)
                );
                default -> orderedMap("ok", true, "tool", toolName, "mock", true);
            };
        }

        private static void sendJson(HttpExchange ex, int status, Object payload) throws IOException {
            byte[] bytes = Json.stringify(payload).getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
            ex.sendResponseHeaders(status, bytes.length);
            try (OutputStream os = ex.getResponseBody()) {
                os.write(bytes);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Formatting Helpers
    // -------------------------------------------------------------------------

    private static String formatCatalogSummary(Map<String, Object> output) {
        String asOf = stringOrDefault(output.get("as_of_date"), "n/a");
        Map<String, Object> pagination = asMap(output.get("pagination"));
        Map<String, Object> facets = asMap(output.get("facets"));
        long totalItems = longOrDefault(pagination.get("total_items"), 0L);
        long totalDocs = longOrDefault(facets.get("total_documents"), totalItems);
        long page = longOrDefault(pagination.get("page"), 1L);
        long totalPages = longOrDefault(pagination.get("total_pages"), 1L);
        long limit = longOrDefault(pagination.get("limit"), 10L);

        StringBuilder sb = new StringBuilder();
        sb.append("Legal Catalog (as of ").append(asOf).append(") — ")
            .append(totalDocs).append(" total document(s) (page ")
            .append(page).append('/').append(totalPages)
            .append(", limit ").append(limit)
            .append(", matching ").append(totalItems).append(')');

        if (Boolean.TRUE.equals(output.get("degraded"))) {
            sb.append('\n').append(DEGRADED_WARNING_LINE);
        }

        List<?> items = output.get("items") instanceof List<?> l ? l : List.of();
        if (items.isEmpty()) {
            sb.append("\n\nNo matching documents found.");
            return sb.toString();
        }

        sb.append("\n\nItems:");
        for (int i = 0; i < items.size(); i++) {
            Map<String, Object> item = asMap(items.get(i));
            String typeLabel = stringOrDefault(item.get("doc_type_label"), stringOrDefault(item.get("doc_type"), ""));
            sb.append("\n  ").append(i + 1).append(". [").append(typeLabel).append("] ")
                .append(stringOrDefault(item.get("doc_number"), ""))
                .append(" | ").append(stringOrDefault(item.get("effectiveness_status"), ""))
                .append(" | ").append(stringOrDefault(item.get("title"), ""));
            sb.append("\n     URI: ").append(stringOrDefault(item.get("doc_uri"), ""))
                .append(" | Issuer: ").append(stringOrDefault(item.get("issuer"), ""))
                .append(" | Tier: ").append(stringOrDefault(item.get("quality_tier"), ""));
        }
        return sb.toString();
    }

    private static String formatTemplatesList(Map<String, Object> output) {
        String asOf = stringOrDefault(output.get("as_of_date"), "n/a");
        Map<String, Object> pagination = asMap(output.get("pagination"));
        long totalItems = longOrDefault(pagination.get("total_items"), 0L);
        long page = longOrDefault(pagination.get("page"), 1L);
        long totalPages = longOrDefault(pagination.get("total_pages"), 1L);
        long limit = longOrDefault(pagination.get("limit"), 10L);

        StringBuilder sb = new StringBuilder();
        sb.append("Official Legal Templates (as of ").append(asOf).append(") — ")
            .append(totalItems).append(" matching template(s) (page ")
            .append(page).append('/').append(totalPages)
            .append(", limit ").append(limit).append(')');

        List<?> items = output.get("items") instanceof List<?> l ? l : List.of();
        if (items.isEmpty()) {
            sb.append("\n\nNo matching templates found.");
            return sb.toString();
        }
        sb.append("\n\nItems:");
        for (int i = 0; i < items.size(); i++) {
            Map<String, Object> item = asMap(items.get(i));
            sb.append("\n  ").append(i + 1).append(". [")
                .append(stringOrDefault(item.get("source_type"), "")).append("] ")
                .append(stringOrDefault(item.get("id"), ""))
                .append(" | ").append(stringOrDefault(item.get("effectiveness_status"), ""))
                .append(" | ").append(stringOrDefault(item.get("title"), ""));
        }
        return sb.toString();
    }

    private static String formatTemplateDetail(Map<String, Object> detail) {
        StringBuilder sb = new StringBuilder();
        sb.append('[').append(stringOrDefault(detail.get("source_type"), "")).append("] ")
            .append(stringOrDefault(detail.get("id"), "")).append(" — ")
            .append(stringOrDefault(detail.get("title"), ""));
        sb.append("\nStatus: ").append(stringOrDefault(detail.get("effectiveness_status"), ""))
            .append(" (as of ").append(stringOrDefault(detail.get("as_of_date"), "n/a")).append(')');
        appendIfPresent(sb, "Domain", detail.get("domain"));
        appendIfPresent(sb, "Form code", detail.get("form_code"));
        appendIfPresent(sb, "Issuing body", detail.get("issuing_body"));
        appendIfPresent(sb, "Download URL", detail.get("download_url"));
        appendIfPresent(sb, "DOCX export path", detail.get("docx_download_path"));
        return sb.toString();
    }

    private static void appendIfPresent(StringBuilder sb, String label, Object val) {
        if (val instanceof String s && !s.isBlank()) {
            sb.append('\n').append(label).append(": ").append(s);
        }
    }

    // -------------------------------------------------------------------------
    // Help Text
    // -------------------------------------------------------------------------

    private static String topLevelHelp() {
        return CLI_NAME + " " + LawConstants.SDK_VERSION
            + " — Zero-dependency Java/Kotlin CLI for DOS Legal Core API (api.dos.ai/v1/law & MCP 2025-03-26)\n\n"
            + "Usage:\n"
            + "  " + CLI_NAME + " <subcommand> [options]\n"
            + "  " + CLI_NAME + " --version\n"
            + "  " + CLI_NAME + " --help\n\n"
            + "Subcommands:\n"
            + "  doctor      Verify SDK/Java runtime, URL safety, API key (redacted), REST /health, and MCP tools/list\n"
            + "  mcp-test    Run MCP 2025-03-26 initialize, tools/list (20 tools), and safe read-only tools/call (--mock supported)\n"
            + "  templates   Search, inspect, export .docx, and offline-validate Vietnamese legal templates (--validate-id, --check-url)\n"
            + "  catalog     Browse and filter the legal document catalog (/v1/law/catalog) with query validation and degraded warnings\n"
            + "  hs          Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)\n"
            + "  procedures  Search/inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts & offline code validation (/v1/law/procedures)\n\n"
            + "Security:\n"
            + "  API keys (dos_sk_...), Bearer tokens, and X-API-Key headers are never printed. Prefer DOS_API_KEY / --api-key-env.\n"
            + "  Non-loopback endpoints must use https:// (http:// is allowed only for 127.0.0.1, localhost, or [::1]).";
    }

    private static String doctorHelp() {
        return CLI_NAME + " doctor — Verify Java SDK runtime, URL safety, API key status, REST /health, and MCP 2025-03-26 connectivity\n\n"
            + "Usage:\n"
            + "  " + CLI_NAME + " doctor [--base-url URL] [--mcp-url URL] [--api-key KEY] [--api-key-env VAR] [--mock | --offline] [--timeout-ms N] [--json]";
    }

    private static String mcpTestHelp() {
        return CLI_NAME + " mcp-test — End-to-end Streamable HTTP MCP 2025-03-26 verifier\n\n"
            + "Usage:\n"
            + "  " + CLI_NAME + " mcp-test [--mock] [--all] [--tool NAME [--args JSON]] [--mcp-url URL | --endpoint URL] [--api-key KEY] [--api-key-env VAR] [--timeout-ms N] [--json]\n\n"
            + "Options:\n"
            + "  --mock            Run against an ephemeral offline loopback MCP 2025-03-26 server (no network/API key required)\n"
            + "  --all             Execute all 6 safe read-only tools (never calls subscribe_changes)\n"
            + "  --tool NAME       Execute a single named read-only MCP tool\n"
            + "  --args JSON       JSON object arguments for --tool\n"
            + "  --mcp-url URL     MCP endpoint URL (default: " + LawConstants.DEFAULT_MCP_URL + ")\n"
            + "  --api-key KEY     Explicit API key (redacted; prefer DOS_API_KEY / --api-key-env)\n"
            + "  --api-key-env VAR Environment variable holding API key (default: " + DEFAULT_API_KEY_ENV + ")\n"
            + "  --timeout-ms N    Per-request timeout in milliseconds (default: " + DEFAULT_TIMEOUT_MS + ")\n"
            + "  --json            Emit deterministic structured JSON report";
    }

    private static String templatesHelp() {
        return CLI_NAME + " templates — Search, inspect, export .docx, and offline-validate Vietnamese Legal Templates\n\n"
            + "Usage:\n"
            + "  " + CLI_NAME + " templates [query] [--query TEXT] [--source-type all|curated_contract|procedure|appendix] [--status all|valid|amended|expired] [--domain TEXT] [--as-of YYYY-MM-DD] [--page N] [--limit N] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]\n"
            + "  " + CLI_NAME + " templates --id <proc:...|app:...|curated:...> [--as-of YYYY-MM-DD] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]\n"
            + "  " + CLI_NAME + " templates --docx <curated:slug> [--out PATH] [--force] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]\n"
            + "  " + CLI_NAME + " templates --validate-id <id> [--json]\n"
            + "  " + CLI_NAME + " templates --check-url <url> [--json]";
    }

    private static String hsHelp() {
        return CLI_NAME + " hs — Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)\n\n"
            + "Usage:\n"
            + "  " + CLI_NAME + " hs --normalize <raw_code> [--json]\n"
            + "  " + CLI_NAME + " hs search [query] [--query <text>] [--chapter <01-97>] [--level <2|4|6|8>] [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--mock] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]\n"
            + "  " + CLI_NAME + " hs detail <code> [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]\n"
            + "  " + CLI_NAME + " hs calc <code> --cif <amount> [--currency <VND|USD>] [--exchange-rate <vnd>] [--regime <MFN|EVFTA|...>] [--vat <pct>] [--sct <pct>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]\n\n"
            + "Offline Modes (zero network, no API key required):\n"
            + "  --normalize <raw_code>   Validate & normalize a raw HS code to canonical 2/4/6/8 ASCII digits (exit 0 valid, 1 invalid)\n"
            + "  --mock                   Return deterministic offline fixtures for search, detail, or calc\n\n"
            + "Regimes:\n"
            + "  " + String.join(", ", LawConstants.HS_TARIFF_REGIMES);
    }

    private static String catalogHelp() {
        return CLI_NAME + " catalog — Browse and filter the DOS Legal Document Catalog (/v1/law/catalog)\n\n"
            + "Usage:\n"
            + "  " + CLI_NAME + " catalog [query] [--q TEXT] [--query TEXT] [--domain KEY] [--doc-type TYPE] [--scope central|provincial|all] [--province SLUG] [--as-of YYYY-MM-DD] [--status effective|amended|expired|not_yet_effective] [--issuer TEXT] [--year YYYY] [--sort issued_desc|effective_desc|doc_number_asc] [--page N] [--limit N] [--offset N] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]";
    }

    // -------------------------------------------------------------------------
    // Argument Parsing & Shared Helpers
    // -------------------------------------------------------------------------

    private static final class ParsedArgs {
        final List<String> positional = new ArrayList<>();
        final Map<String, String> flags = new LinkedHashMap<>();
        final Map<String, List<String>> flagValues = new LinkedHashMap<>();
        final Map<String, Boolean> boolFlags = new LinkedHashMap<>();

        boolean boolFlag(String key) {
            return Boolean.TRUE.equals(boolFlags.get(key));
        }

        boolean hasFlag(String key) {
            return flags.containsKey(key) || boolFlags.containsKey(key);
        }

        String flag(String key) {
            return flags.get(key);
        }

        List<String> flagValues(String key) {
            return flagValues.getOrDefault(key, List.of());
        }

        Set<String> allPresentFlagNames() {
            Set<String> all = new LinkedHashSet<>(flags.keySet());
            all.addAll(boolFlags.keySet());
            return all;
        }
    }

    private static ParsedArgs parseArgs(String[] args, Set<String> allowedValueFlags, Set<String> allowedBoolFlags) {
        ParsedArgs out = new ParsedArgs();
        boolean endOfFlags = false;
        for (int i = 0; i < args.length; i++) {
            String tok = args[i];
            if (endOfFlags) {
                out.positional.add(tok);
                continue;
            }
            if ("--".equals(tok)) {
                endOfFlags = true;
                continue;
            }
            if ("-h".equals(tok) || "--help".equals(tok)) {
                out.boolFlags.put("help", true);
                continue;
            }
            if (tok.startsWith("--")) {
                String raw = tok.substring(2);
                if (raw.isEmpty()) {
                    throw new IllegalArgumentException("invalid empty flag '--'");
                }
                String key = raw;
                boolean hasEq = false;
                String eqVal = "";
                int eqIdx = raw.indexOf('=');
                if (eqIdx >= 0) {
                    key = raw.substring(0, eqIdx);
                    eqVal = raw.substring(eqIdx + 1);
                    hasEq = true;
                }
                if (allowedBoolFlags.contains(key)) {
                    if (hasEq) {
                        String lower = eqVal.toLowerCase(Locale.ROOT);
                        if ("true".equals(lower)) {
                            out.boolFlags.put(key, true);
                        } else if ("false".equals(lower)) {
                            out.boolFlags.put(key, false);
                        } else {
                            throw new IllegalArgumentException("--" + key + " does not accept value \"" + eqVal + "\"");
                        }
                    } else {
                        out.boolFlags.put(key, true);
                    }
                    continue;
                }
                if (allowedValueFlags.contains(key)) {
                    String val;
                    if (hasEq) {
                        val = eqVal;
                    } else {
                        if (i + 1 >= args.length) {
                            throw new IllegalArgumentException("--" + key + " requires a value");
                        }
                        String next = args[i + 1];
                        if (next.startsWith("--")) {
                            throw new IllegalArgumentException("--" + key + " requires a value");
                        }
                        val = next;
                        i++;
                    }
                    out.flags.put(key, val);
                    out.flagValues.computeIfAbsent(key, k -> new ArrayList<>()).add(val);
                    continue;
                }
                throw new IllegalArgumentException("unknown option --" + key);
            }
            if (tok.startsWith("-") && tok.length() > 1) {
                throw new IllegalArgumentException("unknown option " + tok);
            }
            out.positional.add(tok);
        }
        return out;
    }

    private static List<String> collectBaseSecrets(Function<String, String> env, ParsedArgs parsed) {
        List<String> secrets = new ArrayList<>();
        if (parsed != null) {
            secrets.addAll(parsed.flagValues("api-key"));
            String envName = parsed.flag("api-key-env");
            if (envName != null && !envName.trim().isEmpty()) {
                String v = env.apply(envName.trim());
                if (v != null && !v.isEmpty()) {
                    secrets.add(v);
                }
            }
        }
        String defaultVal = env.apply(DEFAULT_API_KEY_ENV);
        if (defaultVal != null && !defaultVal.isEmpty()) {
            secrets.add(defaultVal);
        }
        return secrets;
    }

    private static void writeRedacted(PrintStream stream, String text, List<String> secrets) {
        stream.println(redactSecrets(text, secrets));
    }

    private static int parseTimeoutMs(ParsedArgs parsed) {
        String raw = parsed.flag("timeout-ms");
        if (raw == null) {
            return DEFAULT_TIMEOUT_MS;
        }
        return parseIntInRange(raw, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, "--timeout-ms");
    }

    private static int parseIntInRange(String raw, int min, int max, String flagName) {
        String trimmed = raw == null ? "" : raw.trim();
        int value;
        try {
            value = Integer.parseInt(trimmed);
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException(flagName + " must be an integer between " + min + " and " + max + ".");
        }
        if (value < min || value > max) {
            throw new IllegalArgumentException(flagName + " must be an integer between " + min + " and " + max + ".");
        }
        return value;
    }

    private static String parseIsoDate(String raw, String flagName) {
        String trimmed = raw == null ? "" : raw.trim();
        if (!ISO_DATE_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException(flagName + " must be a valid YYYY-MM-DD date (got \"" + raw + "\").");
        }
        try {
            LocalDate parsed = LocalDate.parse(trimmed);
            if (!parsed.toString().equals(trimmed)) {
                throw new IllegalArgumentException(flagName + " must be a valid calendar date (got \"" + raw + "\").");
            }
        } catch (DateTimeParseException ex) {
            throw new IllegalArgumentException(flagName + " must be a valid calendar date (got \"" + raw + "\").", ex);
        }
        return trimmed;
    }

    private static final class ApiKeyResolutionException extends Exception {
        private static final long serialVersionUID = 1L;
        final int exitCode;

        ApiKeyResolutionException(String message, int exitCode) {
            super(message);
            this.exitCode = exitCode;
        }
    }

    private static String resolveRequiredApiKey(ParsedArgs parsed, Function<String, String> env)
        throws ApiKeyResolutionException {
        String envVar = DEFAULT_API_KEY_ENV;
        if (parsed.hasFlag("api-key-env")) {
            String trimmedEnv = parsed.flag("api-key-env").trim();
            if (trimmedEnv.isEmpty()) {
                throw new ApiKeyResolutionException("Error: --api-key-env requires a non-empty environment variable name.", 2);
            }
            envVar = trimmedEnv;
        }
        if (parsed.hasFlag("api-key")) {
            String trimmedKey = parsed.flag("api-key").trim();
            if (trimmedKey.isEmpty()) {
                throw new ApiKeyResolutionException("Error: --api-key requires a non-empty API key.", 2);
            }
            return trimmedKey;
        }
        String fromEnv = env.apply(envVar);
        if (fromEnv != null && !fromEnv.trim().isEmpty()) {
            return fromEnv.trim();
        }
        throw new ApiKeyResolutionException(
            "Error: missing API key. Set " + envVar + " (preferred) or pass --api-key <key>.",
            1
        );
    }

    private static final class ClientSetupException extends Exception {
        private static final long serialVersionUID = 1L;
        final int exitCode;

        ClientSetupException(String message, int exitCode) {
            super(message);
            this.exitCode = exitCode;
        }
    }

    private static DosLawClient createRestClient(ParsedArgs parsed, Function<String, String> env, int timeoutMs)
        throws ClientSetupException {
        String rawBaseUrl = parsed.flag("base-url") != null ? parsed.flag("base-url") : LawConstants.DEFAULT_BASE_URL;
        String baseUrl;
        try {
            baseUrl = validateEndpointUrl(rawBaseUrl, "--base-url");
        } catch (IllegalArgumentException ex) {
            throw new ClientSetupException("Error: " + ex.getMessage(), 2);
        }
        String apiKey;
        try {
            apiKey = resolveRequiredApiKey(parsed, env);
        } catch (ApiKeyResolutionException ex) {
            throw new ClientSetupException(ex.getMessage(), ex.exitCode);
        }
        return DosLawClient.builder(apiKey)
            .baseUrl(baseUrl)
            .timeout(Duration.ofMillis(timeoutMs))
            .maxRetries(0)
            .build();
    }

    private static String formatCommandError(String command, Exception ex) {
        if (ex instanceof DosLawException apiErr) {
            StringBuilder meta = new StringBuilder();
            if (apiErr.getStatusCode() > 0) {
                meta.append("HTTP ").append(apiErr.getStatusCode());
            }
            if (apiErr.getCode() != null && !apiErr.getCode().isBlank()) {
                if (meta.length() > 0) meta.append(", ");
                meta.append(apiErr.getCode());
            }
            String reqSuffix = (apiErr.getRequestId() != null && !apiErr.getRequestId().isBlank())
                ? " [request_id=" + apiErr.getRequestId() + "]"
                : "";
            return "Error: " + command + " failed"
                + (meta.length() > 0 ? " (" + meta + ")" : "")
                + ": " + apiErr.getMessage() + reqSuffix;
        }
        return "Error: " + command + " failed: " + ex.getMessage();
    }

    private static Set<String> extractToolNames(Map<String, Object> toolsResult) {
        Set<String> names = new LinkedHashSet<>();
        Object rawTools = toolsResult.get("tools");
        if (rawTools instanceof List<?> list) {
            for (Object item : list) {
                if (item instanceof Map<?, ?> map && map.get("name") instanceof String name) {
                    names.add(name);
                }
            }
        }
        return names;
    }

    private static List<String> findMissingCanonicalTools(Set<String> discovered) {
        List<String> missing = new ArrayList<>();
        for (String expected : LawConstants.CANONICAL_MCP_TOOLS) {
            if (!discovered.contains(expected)) {
                missing.add(expected);
            }
        }
        return missing;
    }

    private static boolean hasPkZipHeader(byte[] data) {
        if (data == null || data.length < PKZIP_MAGIC.length) {
            return false;
        }
        for (int i = 0; i < PKZIP_MAGIC.length; i++) {
            if (data[i] != PKZIP_MAGIC[i]) {
                return false;
            }
        }
        return true;
    }

    private static String sanitizeDownloadFilename(String rawFilename, String curatedTemplateId) {
        String slug = curatedTemplateId.startsWith("curated:")
            ? curatedTemplateId.substring("curated:".length())
            : curatedTemplateId;
        String fallback = slug + ".docx";
        if (rawFilename == null || rawFilename.isBlank()) {
            return fallback;
        }
        int lastSep = Math.max(rawFilename.lastIndexOf('/'), rawFilename.lastIndexOf('\\'));
        String base = lastSep >= 0 ? rawFilename.substring(lastSep + 1) : rawFilename;
        StringBuilder sb = new StringBuilder(base.length());
        for (int i = 0; i < base.length(); i++) {
            char ch = base.charAt(i);
            if (ch <= 0x1F || ch == 0x7F) {
                continue;
            }
            if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
                || (ch >= '0' && ch <= '9') || ch == '.' || ch == '-' || ch == '_') {
                sb.append(ch);
            } else {
                sb.append('_');
            }
        }
        String cleaned = sb.toString().trim();
        while (cleaned.startsWith(".")) {
            cleaned = cleaned.substring(1);
        }
        while (cleaned.endsWith(".")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            return fallback;
        }
        if (!cleaned.toLowerCase(Locale.ROOT).endsWith(".docx")) {
            cleaned = cleaned + ".docx";
        }
        return cleaned.length() > 128 ? fallback : cleaned;
    }

    private static Path validateOutPath(String rawOut, boolean force) {
        for (int i = 0; i < rawOut.length(); i++) {
            char ch = rawOut.charAt(i);
            if (ch <= 0x1F || ch == 0x7F) {
                throw new IllegalArgumentException("Error: --out path must not contain control characters.");
            }
        }
        String trimmed = rawOut.trim();
        if (trimmed.isEmpty()) {
            throw new IllegalArgumentException("Error: --out requires a non-empty file path.");
        }
        Path path = Path.of(trimmed).toAbsolutePath().normalize();
        if (Files.isSymbolicLink(path)) {
            throw new IllegalArgumentException("Error: refusing to write through symbolic link: " + trimmed + ".");
        }
        if (Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) {
            throw new IllegalArgumentException("Error: output path is a directory: " + trimmed + ".");
        }
        if (Files.exists(path, LinkOption.NOFOLLOW_LINKS) && !force) {
            throw new IllegalArgumentException(
                "Error: output file already exists: " + trimmed + ". Re-run with --force to overwrite."
            );
        }
        return path;
    }

    private static void writeBinaryFileSafely(Path path, String displayPath, byte[] data, boolean force)
        throws IOException {
        Path parent = path.getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        if (Files.isSymbolicLink(path)) {
            throw new IOException("refusing to write through symbolic link: " + displayPath);
        }
        if (Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException("output path is a directory: " + displayPath);
        }
        if (force) {
            Files.write(path, data, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
        } else {
            Files.write(path, data, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
        }
    }

    private static boolean isLoopbackHost(String host) {
        String lower = host.toLowerCase(Locale.ROOT);
        if ("localhost".equals(lower) || "127.0.0.1".equals(lower) || "::1".equals(lower) || "[::1]".equals(lower)) {
            return true;
        }
        var m = IPV4_LOOPBACK_PATTERN.matcher(lower);
        if (m.matches()) {
            for (int i = 1; i <= 3; i++) {
                int octet = Integer.parseInt(m.group(i));
                if (octet < 0 || octet > 255) {
                    return false;
                }
            }
            return true;
        }
        return false;
    }

    private static String stripTrailingSlashes(String s) {
        String out = s;
        while (out.endsWith("/")) {
            out = out.substring(0, out.length() - 1);
        }
        return out;
    }

    private static Map<String, Object> orderedMap(Object... kv) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            map.put((String) kv[i], kv[i + 1]);
        }
        return map;
    }

    private static Map<String, Object> toStringKeyMap(Map<?, ?> raw) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<?, ?> e : raw.entrySet()) {
            if (e.getKey() instanceof String k) {
                out.put(k, e.getValue());
            }
        }
        return out;
    }

    private static Map<String, Object> asMap(Object obj) {
        if (obj instanceof Map<?, ?> raw) {
            return toStringKeyMap(raw);
        }
        return Map.of();
    }

    private static String stringOrDefault(Object obj, String fallback) {
        return obj instanceof String s ? s : fallback;
    }

    private static long longOrDefault(Object obj, long fallback) {
        return obj instanceof Number n ? n.longValue() : fallback;
    }

    // -------------------------------------------------------------------------
    // Deterministic 2-Space Indented JSON Formatter
    // -------------------------------------------------------------------------

    private static String prettyJson(Object value) {
        StringBuilder sb = new StringBuilder();
        writePretty(sb, value, 0);
        return sb.toString();
    }

    private static void writePretty(StringBuilder sb, Object value, int indent) {
        if (value instanceof Map<?, ?> map) {
            if (map.isEmpty()) {
                sb.append("{}");
                return;
            }
            sb.append("{\n");
            int idx = 0;
            int size = map.size();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                appendIndent(sb, indent + 2);
                sb.append(Json.stringify(String.valueOf(entry.getKey()))).append(": ");
                writePretty(sb, entry.getValue(), indent + 2);
                if (++idx < size) {
                    sb.append(',');
                }
                sb.append('\n');
            }
            appendIndent(sb, indent);
            sb.append('}');
        } else if (value instanceof List<?> list) {
            if (list.isEmpty()) {
                sb.append("[]");
                return;
            }
            sb.append("[\n");
            for (int i = 0; i < list.size(); i++) {
                appendIndent(sb, indent + 2);
                writePretty(sb, list.get(i), indent + 2);
                if (i + 1 < list.size()) {
                    sb.append(',');
                }
                sb.append('\n');
            }
            appendIndent(sb, indent);
            sb.append(']');
        } else {
            sb.append(Json.stringify(value));
        }
    }

    private static void appendIndent(StringBuilder sb, int spaces) {
        for (int i = 0; i < spaces; i++) {
            sb.append(' ');
        }
    }

    // -----------------------------------------------------------------------
    // Subcommand: procedures
    // -----------------------------------------------------------------------

    private static final String PROCEDURES_MOCK_AS_OF = "2026-12-23";
    private static final String PROCEDURES_MOCK_UPDATED_AT = "2026-12-20T00:00:00.000Z";
    private static final String PROCEDURES_MOCK_SHA256 =
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    private static final String PROCEDURE_INVALID_CODE_REASON =
        "Procedure code or slug must be 1..200 ASCII alphanumeric, '.', '_', or '-' characters (starting with an alphanumeric), rejecting '..' and slashes.";
    private static final Set<String> VALID_PROCEDURE_LEVELS = Set.of("ministry", "province", "ward");

    private static boolean isValidProcedureCodeOrSlugCli(String raw) {
        if (!CanonicalUri.isValidProcedureCodeOrSlug(raw)) {
            return false;
        }
        String trimmed = raw.trim();
        char first = trimmed.charAt(0);
        return (first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z') || (first >= '0' && first <= '9');
    }

    private static String proceduresHelp() {
        return CLI_NAME + " procedures — Search & inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts (/v1/law/procedures)\n\n"
            + "Usage:\n"
            + "  " + CLI_NAME + " procedures --validate-code <code_or_slug> [--json]\n"
            + "  " + CLI_NAME + " procedures search [query] [--query <text> | --q <text>] [--level <ministry|province|ward>] [--agency-code <code>] [--category <text>] [--full-process[=true|false]] [--page <n>] [--page-size <1..50>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--timeout-ms <ms>] [--json]\n"
            + "  " + CLI_NAME + " procedures detail <code_or_slug> [--as-of <YYYY-MM-DD>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--timeout-ms <ms>] [--json]\n\n"
            + "Offline Modes (zero network, no API key required):\n"
            + "  --validate-code <val>    Validate a procedure code (e.g. 2.002043) or slug offline (exit 0 valid, 1 invalid)\n"
            + "  --mock                   Return deterministic offline TTHC fixtures for search or detail\n\n"
            + "Levels:\n"
            + "  ministry, province, ward\n\n"
            + "Security:\n"
            + "  --base-url / --endpoint enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].\n"
            + "  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).";
    }

    private static int runProcedures(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        if (args.length == 0 || "help".equals(args[0])) {
            out.println(proceduresHelp());
            return 0;
        }
        for (String tok : args) {
            if ("--".equals(tok)) {
                break;
            }
            if ("-h".equals(tok) || "--help".equals(tok)) {
                out.println(proceduresHelp());
                return 0;
            }
        }

        boolean hasValidate = false;
        for (String tok : args) {
            if ("--".equals(tok)) {
                break;
            }
            if ("--validate-code".equals(tok) || tok.startsWith("--validate-code=")) {
                hasValidate = true;
                break;
            }
        }
        if (hasValidate) {
            return runProceduresValidateCode(args, out, err, env);
        }

        Set<String> procBoolFlags = Set.of("json", "mock", "full-process");
        int subIdx = -1;
        for (int i = 0; i < args.length; i++) {
            String tok = args[i];
            if ("--".equals(tok)) {
                if (i + 1 < args.length) {
                    subIdx = i + 1;
                }
                break;
            }
            if (tok.startsWith("--")) {
                String body = tok.substring(2);
                if (body.indexOf('=') >= 0 || procBoolFlags.contains(body)) {
                    continue;
                }
                if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
                    i++;
                }
                continue;
            }
            if (tok.startsWith("-") && tok.length() > 1) {
                continue;
            }
            subIdx = i;
            break;
        }

        if (subIdx < 0) {
            writeRedacted(
                err,
                "Error: procedures requires a subcommand (search, detail) or --validate-code <code_or_slug>.",
                collectBaseSecrets(env, null)
            );
            return 2;
        }

        String first = args[subIdx];
        String[] subArgs = new String[args.length - 1];
        System.arraycopy(args, 0, subArgs, 0, subIdx);
        System.arraycopy(args, subIdx + 1, subArgs, subIdx, args.length - subIdx - 1);

        return switch (first) {
            case "search" -> runProceduresSearch(subArgs, out, err, env);
            case "detail" -> runProceduresDetail(subArgs, out, err, env);
            default -> {
                writeRedacted(
                    err,
                    "Error: unknown procedures subcommand \"" + first
                        + "\". Expected search, detail, or --validate-code <code_or_slug>.",
                    collectBaseSecrets(env, null)
                );
                yield 2;
            }
        };
    }

    private static int runProceduresValidateCode(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, Set.of("validate-code"), Set.of("json"));
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        if (!parsed.positional.isEmpty()) {
            writeRedacted(
                err,
                "Error: --validate-code cannot be combined with subcommand \"" + parsed.positional.get(0) + "\".",
                secrets
            );
            return 2;
        }

        boolean isJson = parsed.boolFlag("json");
        String rawCode = parsed.flag("validate-code");
        if (!isValidProcedureCodeOrSlugCli(rawCode)) {
            if (isJson) {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("valid", false);
                payload.put("input", rawCode);
                payload.put("normalized", null);
                payload.put("reason", PROCEDURE_INVALID_CODE_REASON);
                writeRedacted(out, prettyJson(payload), secrets);
            } else {
                writeRedacted(
                    err,
                    "Error: invalid procedure code or slug \"" + rawCode + "\". " + PROCEDURE_INVALID_CODE_REASON,
                    secrets
                );
            }
            return 1;
        }

        String normalized = rawCode.trim();
        if (isJson) {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("valid", true);
            payload.put("input", rawCode);
            payload.put("normalized", normalized);
            writeRedacted(out, prettyJson(payload), secrets);
        } else {
            writeRedacted(out, normalized, secrets);
        }
        return 0;
    }

    private static DosLawClient createProceduresRestClient(
        ParsedArgs parsed,
        Function<String, String> env,
        int timeoutMs
    ) throws ClientSetupException {
        String baseFlag = parsed.flag("base-url");
        String endpointFlag = parsed.flag("endpoint");
        if (baseFlag != null && endpointFlag != null && !baseFlag.trim().equals(endpointFlag.trim())) {
            throw new ClientSetupException(
                "Error: conflicting --base-url and --endpoint values supplied; pass only one.",
                2
            );
        }
        String rawBaseUrl = baseFlag != null ? baseFlag : (endpointFlag != null ? endpointFlag : LawConstants.DEFAULT_BASE_URL);
        String flagName = baseFlag != null ? "--base-url" : (endpointFlag != null ? "--endpoint" : "--base-url");
        String baseUrl;
        try {
            baseUrl = validateEndpointUrl(rawBaseUrl, flagName);
        } catch (IllegalArgumentException ex) {
            throw new ClientSetupException("Error: " + ex.getMessage(), 2);
        }

        String apiKeyEnv = DEFAULT_API_KEY_ENV;
        if (parsed.hasFlag("api-key-env")) {
            String rawEnv = parsed.flag("api-key-env").trim();
            if (rawEnv.isEmpty()) {
                throw new ClientSetupException("Error: --api-key-env requires a non-empty environment variable name.", 2);
            }
            apiKeyEnv = rawEnv;
        }

        String apiKey;
        if (parsed.hasFlag("api-key")) {
            String rawKey = parsed.flag("api-key").trim();
            if (rawKey.isEmpty()) {
                throw new ClientSetupException("Error: --api-key requires a non-empty API key.", 2);
            }
            apiKey = rawKey;
        } else {
            String envVal = env.apply(apiKeyEnv);
            apiKey = envVal != null ? envVal.trim() : "";
            if (apiKey.isEmpty()) {
                throw new ClientSetupException(
                    "Error: API key is required. Set " + apiKeyEnv + " or pass --api-key <key> (or pass --mock for offline fixtures).",
                    1
                );
            }
        }

        return DosLawClient.builder(apiKey)
            .baseUrl(baseUrl)
            .timeout(Duration.ofMillis(timeoutMs))
            .maxRetries(0)
            .build();
    }

    private static int runProceduresSearch(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "q", "query", "level", "agency-code", "category", "page", "page-size", "limit",
            "base-url", "endpoint", "api-key", "api-key-env", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("mock", "json", "full-process");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        boolean isJson = parsed.boolFlag("json");
        boolean isMock = parsed.boolFlag("mock");

        if (parsed.positional.size() > 1) {
            writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(1) + "\" for procedures search.", secrets);
            return 2;
        }

        String posQuery = parsed.positional.isEmpty() ? null : parsed.positional.get(0);
        String flagQuery = parsed.flag("query");
        String flagQ = parsed.flag("q");
        if (flagQuery != null && flagQ != null) {
            writeRedacted(err, "Error: specify either --query or --q, not both.", secrets);
            return 2;
        }
        if (posQuery != null && (flagQuery != null || flagQ != null)) {
            writeRedacted(err, "Error: specify search query either positionally or via --query/--q, not both.", secrets);
            return 2;
        }

        Map<String, Object> params = new LinkedHashMap<>();
        String rawQuery = posQuery != null ? posQuery : (flagQuery != null ? flagQuery : flagQ);
        if (rawQuery != null) {
            String trimmed = rawQuery.trim();
            if (trimmed.isEmpty() || trimmed.length() > 200) {
                writeRedacted(err, "Error: query must be between 1 and 200 non-whitespace characters.", secrets);
                return 2;
            }
            params.put("q", trimmed);
        }

        if (parsed.hasFlag("level")) {
            String normalized = parsed.flag("level").trim().toLowerCase(Locale.ROOT);
            if (!VALID_PROCEDURE_LEVELS.contains(normalized)) {
                writeRedacted(err, "Error: --level must be one of ministry, province, ward.", secrets);
                return 2;
            }
            params.put("level", normalized);
        }

        if (parsed.hasFlag("agency-code")) {
            String trimmed = parsed.flag("agency-code").trim();
            if (trimmed.isEmpty() || trimmed.length() > 64) {
                writeRedacted(err, "Error: --agency-code must be between 1 and 64 non-whitespace characters.", secrets);
                return 2;
            }
            params.put("agency_code", trimmed);
        }

        if (parsed.hasFlag("category")) {
            String trimmed = parsed.flag("category").trim();
            if (trimmed.isEmpty() || trimmed.length() > 200) {
                writeRedacted(err, "Error: --category must be between 1 and 200 non-whitespace characters.", secrets);
                return 2;
            }
            params.put("category", trimmed);
        }

        if (parsed.boolFlags.containsKey("full-process")) {
            params.put("full_process", parsed.boolFlags.get("full-process"));
        }

        if (parsed.hasFlag("page")) {
            try {
                params.put("page", parseIntInRange(parsed.flag("page"), 1, 1000, "--page"));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: --page must be an integer between 1 and 1000.", secrets);
                return 2;
            }
        }

        String rawPs = parsed.flag("page-size");
        String rawLim = parsed.flag("limit");
        if (rawPs != null && rawLim != null) {
            writeRedacted(err, "Error: specify either --page-size or --limit, not both.", secrets);
            return 2;
        }
        String rawSize = rawPs != null ? rawPs : rawLim;
        if (rawSize != null) {
            String flagName = rawPs != null ? "--page-size" : "--limit";
            try {
                params.put("page_size", parseIntInRange(rawSize, 1, 50, flagName));
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: " + flagName + " must be an integer between 1 and 50.", secrets);
                return 2;
            }
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        if (isMock) {
            Map<String, Object> mockResult = buildMockProceduresSearchResponse(params);
            writeRedacted(out, isJson ? prettyJson(mockResult) : formatProceduresSearchSummary(mockResult), secrets);
            return 0;
        }

        DosLawClient client;
        try {
            client = createProceduresRestClient(parsed, env, timeoutMs);
        } catch (ClientSetupException ex) {
            writeRedacted(err, ex.getMessage(), secrets);
            return ex.exitCode;
        }

        try {
            Map<String, Object> result = client.searchProcedures(params);
            writeRedacted(out, isJson ? prettyJson(result) : formatProceduresSearchSummary(result), secrets);
            return 0;
        } catch (Exception ex) {
            writeRedacted(err, formatCommandError("procedures search", ex), secrets);
            return 1;
        }
    }

    private static int runProceduresDetail(String[] args, PrintStream out, PrintStream err, Function<String, String> env) {
        Set<String> allowedValues = Set.of(
            "as-of", "as-of-date", "base-url", "endpoint", "api-key", "api-key-env", "timeout-ms"
        );
        Set<String> allowedBools = Set.of("mock", "json");

        ParsedArgs parsed;
        try {
            parsed = parseArgs(args, allowedValues, allowedBools);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), collectBaseSecrets(env, null));
            return 2;
        }

        List<String> secrets = collectBaseSecrets(env, parsed);
        boolean isJson = parsed.boolFlag("json");
        boolean isMock = parsed.boolFlag("mock");

        if (parsed.positional.isEmpty()) {
            writeRedacted(err, "Error: procedures detail requires a <code_or_slug> argument.", secrets);
            return 2;
        }
        if (parsed.positional.size() > 1) {
            writeRedacted(err, "Error: unexpected argument \"" + parsed.positional.get(1) + "\" for procedures detail.", secrets);
            return 2;
        }

        String rawCode = parsed.positional.get(0);
        if (!isValidProcedureCodeOrSlugCli(rawCode)) {
            writeRedacted(
                err,
                "Error: invalid procedure code or slug \"" + rawCode + "\". " + PROCEDURE_INVALID_CODE_REASON,
                secrets
            );
            return 2;
        }
        String codeOrSlug = rawCode.trim();

        String flagAsOf = parsed.flag("as-of");
        String flagAsOfDate = parsed.flag("as-of-date");
        if (flagAsOf != null && flagAsOfDate != null) {
            writeRedacted(err, "Error: specify either --as-of or --as-of-date, not both.", secrets);
            return 2;
        }
        String asOfDate = null;
        String rawAsOf = flagAsOf != null ? flagAsOf : flagAsOfDate;
        if (rawAsOf != null) {
            try {
                asOfDate = parseIsoDate(rawAsOf, "--as-of");
            } catch (IllegalArgumentException ex) {
                writeRedacted(err, "Error: --as-of must be a valid YYYY-MM-DD date.", secrets);
                return 2;
            }
        }

        int timeoutMs;
        try {
            timeoutMs = parseTimeoutMs(parsed);
        } catch (IllegalArgumentException ex) {
            writeRedacted(err, "Error: " + ex.getMessage(), secrets);
            return 2;
        }

        if (isMock) {
            Map<String, Object> mockDetail = buildMockProcedureDetailResponse(codeOrSlug, asOfDate);
            writeRedacted(out, isJson ? prettyJson(mockDetail) : formatProcedureDetailSummary(mockDetail), secrets);
            return 0;
        }

        DosLawClient client;
        try {
            client = createProceduresRestClient(parsed, env, timeoutMs);
        } catch (ClientSetupException ex) {
            writeRedacted(err, ex.getMessage(), secrets);
            return ex.exitCode;
        }

        try {
            Map<String, Object> detail = client.getProcedure(codeOrSlug, asOfDate);
            writeRedacted(out, isJson ? prettyJson(detail) : formatProcedureDetailSummary(detail), secrets);
            return 0;
        } catch (Exception ex) {
            writeRedacted(err, formatCommandError("procedures detail", ex), secrets);
            return 1;
        }
    }

    private static List<Map<String, Object>> mockProceduresCatalog() {
        List<Map<String, Object>> list = new ArrayList<>();

        Map<String, Object> p1 = new LinkedHashMap<>();
        p1.put("id", "019d2bfc-e1a1-723a-9dd8-0513fa05b150");
        p1.put("dvcqg_id", "019d2bfc-e1a1-723a-9dd8-0513fa05b150");
        p1.put("procedure_code", "2.002043");
        p1.put("slug", "2-002043-dang-ky-thanh-lap-cong-ty-co-phan");
        p1.put("name", "Đăng ký thành lập công ty cổ phần");
        p1.put("formality_type", "STANDARD");
        p1.put("state", "UPDATED");
        p1.put("decision_number", "2370/BTC-QĐ");
        p1.put("decision_date", "2026-08-24");
        p1.put("publication_date", "2026-08-27");
        p1.put("promulgating_agency_code", "G12");
        p1.put("promulgating_agency_name", "Bộ Tài chính");
        p1.put("executing_agencies", "Sở Tài chính các tỉnh, thành phố");
        p1.put("is_ministry", false);
        p1.put("is_province", true);
        p1.put("is_ward", false);
        p1.put("is_other_agency", false);
        p1.put("is_full_process", true);
        p1.put("is_non_territorial", false);
        p1.put("is_offline_only", false);
        p1.put("categories", List.of("Thành lập và hoạt động của doanh nghiệp"));
        p1.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043");
        p1.put("source_updated_at", PROCEDURES_MOCK_UPDATED_AT);
        p1.put("legal_basis_count", 2);
        p1.put("linked_legal_basis_count", 2);
        p1.put("has_drift_alert", true);
        p1.put("executing_agencies_details", List.of(orderedMap("code", "G12.SO", "name", "Cơ quan đăng ký kinh doanh cấp tỉnh (Sở Tài chính)")));
        p1.put("categories_details", List.of(orderedMap("code", "DN-01", "name", "Thành lập và hoạt động của doanh nghiệp")));
        p1.put("subject_types", List.of(
            orderedMap("code", "DT1", "name", "Công dân Việt Nam"),
            orderedMap("code", "DT2", "name", "Tổ chức, cá nhân trong nước và nước ngoài")
        ));
        p1.put("results", List.of(orderedMap("name", "Giấy chứng nhận đăng ký doanh nghiệp")));
        p1.put("execution_methods", List.of(orderedMap(
            "submission_method", "ONLINE",
            "processing_time", 3,
            "processing_time_unit", "WORKING_DAY",
            "description", "Nộp hồ sơ qua Cổng Dịch vụ công quốc gia.",
            "fees", List.of(orderedMap(
                "type", "FEE",
                "value", 0,
                "currency_name", "VNĐ",
                "description", "Miễn lệ phí đăng ký doanh nghiệp qua mạng điện tử."
            ))
        )));
        p1.put("execution_steps", List.of(
            orderedMap("step_order", 1, "name", "Chuẩn bị và nộp hồ sơ đăng ký thành lập", "description", "Chuẩn bị hồ sơ và nộp trực tuyến hoặc trực tiếp."),
            orderedMap("step_order", 2, "name", "Tiếp nhận và trả kết quả", "description", "Trong 03 ngày làm việc cấp Giấy chứng nhận đăng ký doanh nghiệp.")
        ));
        p1.put("execution_cases", List.of(orderedMap(
            "name", "Hồ sơ đăng ký thành lập mới",
            "profile_components", List.of(orderedMap(
                "profile_component_id", "019fa6ef-0001-7000-8000-000000000001",
                "code", "000.00.00.G12-001",
                "name", "Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.",
                "original_qty", 1,
                "copy_qty", 0,
                "required", true,
                "attachments", List.of(orderedMap("id", "019fa6f1-b43a-701e-8301-216a97fa1935", "file_name", "Mau-giay-de-nghi-DKDN.docx"))
            ))
        )));
        p1.put("requirements_and_conditions", "Tên doanh nghiệp không trùng hoặc gây nhầm lẫn; ngành nghề không bị cấm.");
        Map<String, Object> lb1 = new LinkedHashMap<>();
        lb1.put("id", "019fa6f0-0001-7000-8000-000000000001");
        lb1.put("raw_code", "59/2020/QH14");
        lb1.put("doc_number", "59/2020/QH14");
        lb1.put("title", "Luật Doanh nghiệp");
        lb1.put("ordinal", 1);
        lb1.put("doc_uri", "vn/luat/2020/59-2020-qh14");
        lb1.put("linked_doc_title", "Luật Doanh nghiệp 2020");
        lb1.put("effectiveness_status", "amended");
        lb1.put("is_partially_repealed", false);
        lb1.put("drift_alert", true);
        lb1.put("drift_severity", "amended");
        lb1.put("drift_message", "Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung.");
        Map<String, Object> lb2 = new LinkedHashMap<>();
        lb2.put("id", "019fa6f0-0001-7000-8000-000000000002");
        lb2.put("raw_code", "01/2021/NĐ-CP");
        lb2.put("doc_number", "01/2021/NĐ-CP");
        lb2.put("title", "Nghị định về đăng ký doanh nghiệp");
        lb2.put("ordinal", 2);
        lb2.put("doc_uri", "vn/nd/2021/01-2021-nd-cp");
        lb2.put("linked_doc_title", "Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp");
        lb2.put("effectiveness_status", "expired");
        lb2.put("is_partially_repealed", false);
        lb2.put("drift_alert", true);
        lb2.put("drift_severity", "expired");
        lb2.put("drift_message", "Văn bản căn cứ pháp lý đã hết hiệu lực, được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01.");
        p1.put("legal_bases", List.of(lb1, lb2));
        Map<String, Object> att1 = new LinkedHashMap<>();
        att1.put("id", "019fa6f1-b43a-701e-8301-216a97fa1935");
        att1.put("dvcqg_file_id", "file-2002043-01");
        att1.put("file_name", "Mau-giay-de-nghi-DKDN.docx");
        att1.put("component_name", "Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.");
        att1.put("case_name", "Hồ sơ đăng ký thành lập mới");
        att1.put("storage_uri", null);
        att1.put("mime_type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        att1.put("byte_size", 48120);
        att1.put("ordinal", 1);
        p1.put("attachments", List.of(att1));
        p1.put("as_of_date", PROCEDURES_MOCK_AS_OF);
        p1.put("content_sha256", PROCEDURES_MOCK_SHA256);
        list.add(p1);

        Map<String, Object> p2 = new LinkedHashMap<>();
        p2.put("id", "019d2bfc-e1a1-723a-9dd8-0513fa05b151");
        p2.put("dvcqg_id", "019d2bfc-e1a1-723a-9dd8-0513fa05b151");
        p2.put("procedure_code", "1.004602");
        p2.put("slug", "1-004602-cap-giay-phep-kinh-doanh-lu-hanh-quoc-te");
        p2.put("name", "Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế");
        p2.put("formality_type", "STANDARD");
        p2.put("state", "PUBLISHED");
        p2.put("decision_number", "1200/QĐ-BVHTTDL");
        p2.put("decision_date", "2025-05-12");
        p2.put("publication_date", "2025-05-15");
        p2.put("promulgating_agency_code", "G16");
        p2.put("promulgating_agency_name", "Bộ Văn hóa, Thể thao và Du lịch");
        p2.put("executing_agencies", "Cục Du lịch Quốc gia Việt Nam");
        p2.put("is_ministry", true);
        p2.put("is_province", false);
        p2.put("is_ward", false);
        p2.put("is_other_agency", false);
        p2.put("is_full_process", true);
        p2.put("is_non_territorial", false);
        p2.put("is_offline_only", false);
        p2.put("categories", List.of("Du lịch"));
        p2.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602");
        p2.put("source_updated_at", PROCEDURES_MOCK_UPDATED_AT);
        p2.put("legal_basis_count", 1);
        p2.put("linked_legal_basis_count", 1);
        p2.put("has_drift_alert", false);
        p2.put("executing_agencies_details", List.of(orderedMap("code", "G16.CDL", "name", "Cục Du lịch Quốc gia Việt Nam")));
        p2.put("categories_details", List.of(orderedMap("code", "DL-01", "name", "Du lịch")));
        p2.put("subject_types", List.of(orderedMap("code", "DT2", "name", "Doanh nghiệp")));
        p2.put("results", List.of(orderedMap("name", "Giấy phép kinh doanh dịch vụ lữ hành quốc tế")));
        p2.put("execution_methods", List.of(orderedMap(
            "submission_method", "ONLINE",
            "processing_time", 10,
            "processing_time_unit", "WORKING_DAY",
            "description", "Nộp trực tuyến qua Cổng Dịch vụ công quốc gia.",
            "fees", List.of(orderedMap("type", "FEE", "value", 3000000, "currency_name", "VNĐ", "description", "Phí thẩm định cấp Giấy phép kinh doanh lữ hành quốc tế."))
        )));
        p2.put("execution_steps", List.of(orderedMap("step_order", 1, "name", "Nộp hồ sơ đề nghị cấp phép", "description", "Doanh nghiệp nộp hồ sơ đến Cục Du lịch Quốc gia Việt Nam.")));
        p2.put("execution_cases", List.of());
        p2.put("requirements_and_conditions", "Ký quỹ kinh doanh dịch vụ lữ hành quốc tế tại ngân hàng theo quy định.");
        Map<String, Object> lb3 = new LinkedHashMap<>();
        lb3.put("id", "019fa6f0-0002-7000-8000-000000000001");
        lb3.put("raw_code", "09/2017/QH14");
        lb3.put("doc_number", "09/2017/QH14");
        lb3.put("title", "Luật Du lịch");
        lb3.put("ordinal", 1);
        lb3.put("doc_uri", "vn/luat/2017/09-2017-qh14");
        lb3.put("linked_doc_title", "Luật Du lịch 2017");
        lb3.put("effectiveness_status", "effective");
        lb3.put("is_partially_repealed", false);
        lb3.put("drift_alert", false);
        lb3.put("drift_severity", null);
        lb3.put("drift_message", null);
        p2.put("legal_bases", List.of(lb3));
        p2.put("attachments", List.of());
        p2.put("as_of_date", PROCEDURES_MOCK_AS_OF);
        p2.put("content_sha256", PROCEDURES_MOCK_SHA256);
        list.add(p2);

        Map<String, Object> p3 = new LinkedHashMap<>();
        p3.put("id", "019d2bfc-e1a1-723a-9dd8-0513fa05b152");
        p3.put("dvcqg_id", "019d2bfc-e1a1-723a-9dd8-0513fa05b152");
        p3.put("procedure_code", "1.001193");
        p3.put("slug", "1-001193-dang-ky-khai-sinh");
        p3.put("name", "Đăng ký khai sinh");
        p3.put("formality_type", "STANDARD");
        p3.put("state", "PUBLISHED");
        p3.put("decision_number", "1872/QĐ-BTP");
        p3.put("decision_date", "2024-09-04");
        p3.put("publication_date", "2024-09-05");
        p3.put("promulgating_agency_code", "G18");
        p3.put("promulgating_agency_name", "Bộ Tư pháp");
        p3.put("executing_agencies", "Ủy ban nhân dân cấp xã");
        p3.put("is_ministry", false);
        p3.put("is_province", false);
        p3.put("is_ward", true);
        p3.put("is_other_agency", false);
        p3.put("is_full_process", false);
        p3.put("is_non_territorial", false);
        p3.put("is_offline_only", false);
        p3.put("categories", List.of("Hộ tịch"));
        p3.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193");
        p3.put("source_updated_at", PROCEDURES_MOCK_UPDATED_AT);
        p3.put("legal_basis_count", 1);
        p3.put("linked_legal_basis_count", 1);
        p3.put("has_drift_alert", false);
        p3.put("executing_agencies_details", List.of(orderedMap("code", "G18.XA", "name", "Ủy ban nhân dân cấp xã")));
        p3.put("categories_details", List.of(orderedMap("code", "HT-01", "name", "Hộ tịch")));
        p3.put("subject_types", List.of(orderedMap("code", "DT1", "name", "Công dân Việt Nam")));
        p3.put("results", List.of(orderedMap("name", "Giấy khai sinh")));
        p3.put("execution_methods", List.of(orderedMap(
            "submission_method", "DIRECT",
            "processing_time", 1,
            "processing_time_unit", "WORKING_DAY",
            "description", "Nộp trực tiếp tại UBND cấp xã hoặc trực tuyến.",
            "fees", List.of(orderedMap("type", "FEE", "value", 0, "currency_name", "VNĐ", "description", "Miễn lệ phí đăng ký khai sinh đúng hạn."))
        )));
        p3.put("execution_steps", List.of(orderedMap("step_order", 1, "name", "Nộp tờ khai đăng ký khai sinh", "description", "Người đi đăng ký nộp tờ khai và giấy chứng sinh.")));
        p3.put("execution_cases", List.of());
        p3.put("requirements_and_conditions", null);
        Map<String, Object> lb4 = new LinkedHashMap<>();
        lb4.put("id", "019fa6f0-0003-7000-8000-000000000001");
        lb4.put("raw_code", "60/2014/QH13");
        lb4.put("doc_number", "60/2014/QH13");
        lb4.put("title", "Luật Hộ tịch");
        lb4.put("ordinal", 1);
        lb4.put("doc_uri", "vn/luat/2014/60-2014-qh13");
        lb4.put("linked_doc_title", "Luật Hộ tịch 2014");
        lb4.put("effectiveness_status", "effective");
        lb4.put("is_partially_repealed", false);
        lb4.put("drift_alert", false);
        lb4.put("drift_severity", null);
        lb4.put("drift_message", null);
        p3.put("legal_bases", List.of(lb4));
        p3.put("attachments", List.of());
        p3.put("as_of_date", PROCEDURES_MOCK_AS_OF);
        p3.put("content_sha256", PROCEDURES_MOCK_SHA256);
        list.add(p3);

        return list;
    }

    private static Map<String, Object> procedureDetailToSummary(Map<String, Object> detail) {
        Set<String> detailOnly = Set.of(
            "executing_agencies_details", "categories_details", "subject_types", "results",
            "execution_methods", "execution_steps", "execution_cases", "requirements_and_conditions",
            "legal_bases", "attachments", "as_of_date", "content_sha256"
        );
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : detail.entrySet()) {
            if (!detailOnly.contains(entry.getKey())) {
                out.put(entry.getKey(), entry.getValue());
            }
        }
        return out;
    }

    private static Map<String, Object> buildMockProceduresSearchResponse(Map<String, Object> params) {
        String qLower = params.get("q") != null ? String.valueOf(params.get("q")).toLowerCase(Locale.ROOT) : null;
        String level = params.get("level") != null ? String.valueOf(params.get("level")) : null;
        String agencyUpper = params.get("agency_code") != null ? String.valueOf(params.get("agency_code")).toUpperCase(Locale.ROOT) : null;
        String categoryLower = params.get("category") != null ? String.valueOf(params.get("category")).toLowerCase(Locale.ROOT) : null;
        Boolean fullProcess = params.get("full_process") instanceof Boolean b ? b : null;

        List<Map<String, Object>> filtered = new ArrayList<>();
        for (Map<String, Object> item : mockProceduresCatalog()) {
            if ("ministry".equals(level) && !Boolean.TRUE.equals(item.get("is_ministry"))) {
                continue;
            }
            if ("province".equals(level) && !Boolean.TRUE.equals(item.get("is_province"))) {
                continue;
            }
            if ("ward".equals(level) && !Boolean.TRUE.equals(item.get("is_ward"))) {
                continue;
            }
            if (agencyUpper != null) {
                String code = item.get("promulgating_agency_code") != null
                    ? String.valueOf(item.get("promulgating_agency_code")).toUpperCase(Locale.ROOT)
                    : "";
                if (!agencyUpper.equals(code)) {
                    continue;
                }
            }
            if (categoryLower != null) {
                boolean matched = false;
                if (item.get("categories") instanceof List<?> cats) {
                    for (Object c : cats) {
                        if (String.valueOf(c).toLowerCase(Locale.ROOT).contains(categoryLower)) {
                            matched = true;
                            break;
                        }
                    }
                }
                if (!matched) {
                    continue;
                }
            }
            if (fullProcess != null && !fullProcess.equals(item.get("is_full_process"))) {
                continue;
            }
            if (qLower != null) {
                StringBuilder hay = new StringBuilder();
                hay.append(item.getOrDefault("procedure_code", "")).append(' ');
                hay.append(item.getOrDefault("slug", "")).append(' ');
                hay.append(item.getOrDefault("name", "")).append(' ');
                hay.append(item.getOrDefault("promulgating_agency_name", "")).append(' ');
                if (item.get("categories") instanceof List<?> cats) {
                    for (Object c : cats) {
                        hay.append(c).append(' ');
                    }
                }
                if (!hay.toString().toLowerCase(Locale.ROOT).contains(qLower)) {
                    continue;
                }
            }
            filtered.add(procedureDetailToSummary(item));
        }

        int page = params.get("page") instanceof Number n ? n.intValue() : 1;
        int pageSize = params.get("page_size") instanceof Number n ? n.intValue() : 20;
        int totalItems = filtered.size();
        int totalPages = totalItems == 0 ? 0 : (totalItems + pageSize - 1) / pageSize;
        int start = (page - 1) * pageSize;
        List<Map<String, Object>> pageItems = start < totalItems
            ? new ArrayList<>(filtered.subList(start, Math.min(start + pageSize, totalItems)))
            : List.of();

        Map<String, Object> pagination = new LinkedHashMap<>();
        pagination.put("page", page);
        pagination.put("page_size", pageSize);
        pagination.put("total_items", totalItems);
        pagination.put("total_pages", totalPages);

        Map<String, Object> filters = new LinkedHashMap<>();
        filters.put("q", params.get("q"));
        filters.put("level", level);
        filters.put("agency_code", params.get("agency_code"));
        filters.put("category", params.get("category"));
        filters.put("full_process", fullProcess);

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("items", pageItems);
        response.put("pagination", pagination);
        response.put("filters", filters);
        return response;
    }

    private static Map<String, Object> buildMockProcedureDetailResponse(String codeOrSlug, String asOfDate) {
        String target = codeOrSlug.toLowerCase(Locale.ROOT);
        String effectiveAsOf = asOfDate != null ? asOfDate : PROCEDURES_MOCK_AS_OF;
        List<Map<String, Object>> catalog = mockProceduresCatalog();
        for (Map<String, Object> item : catalog) {
            String code = String.valueOf(item.getOrDefault("procedure_code", "")).toLowerCase(Locale.ROOT);
            String slug = String.valueOf(item.getOrDefault("slug", "")).toLowerCase(Locale.ROOT);
            if (target.equals(code) || target.equals(slug)) {
                item.put("as_of_date", effectiveAsOf);
                return item;
            }
        }
        Map<String, Object> fallback = catalog.get(0);
        fallback.put("procedure_code", codeOrSlug);
        fallback.put("slug", target.replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", ""));
        fallback.put("name", "Thủ tục hành chính " + codeOrSlug + " (mock fixture)");
        fallback.put("source_url", "https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=" + codeOrSlug);
        fallback.put("as_of_date", effectiveAsOf);
        return fallback;
    }

    private static String formatProceduresSearchSummary(Map<String, Object> output) {
        List<?> items = output.get("items") instanceof List<?> l ? l : List.of();
        Map<?, ?> pagination = output.get("pagination") instanceof Map<?, ?> m ? m : Map.of();
        long page = pagination.get("page") instanceof Number n ? n.longValue() : 1L;
        long pageSize = pagination.get("page_size") instanceof Number n ? n.longValue() : 20L;
        long totalItems = pagination.get("total_items") instanceof Number n ? n.longValue() : items.size();
        long totalPages = Math.max(1L, pagination.get("total_pages") instanceof Number n ? n.longValue() : 1L);

        List<String> lines = new ArrayList<>();
        lines.add("Vietnam Administrative Procedures (TTHC) — " + totalItems + " matching item(s) (page "
            + page + "/" + totalPages + ", page_size " + pageSize + ")");
        if (items.isEmpty()) {
            lines.add("");
            lines.add("No matching administrative procedures found.");
            return String.join("\n", lines);
        }
        lines.add("");
        lines.add("Items:");
        for (int i = 0; i < items.size(); i++) {
            if (!(items.get(i) instanceof Map<?, ?> item)) {
                continue;
            }
            List<String> levels = new ArrayList<>();
            if (Boolean.TRUE.equals(item.get("is_ministry"))) {
                levels.add("ministry");
            }
            if (Boolean.TRUE.equals(item.get("is_province"))) {
                levels.add("province");
            }
            if (Boolean.TRUE.equals(item.get("is_ward"))) {
                levels.add("ward");
            }
            String levelLabel = levels.isEmpty() ? "other" : String.join("/", levels);
            String drift = Boolean.TRUE.equals(item.get("has_drift_alert")) ? " [DRIFT ALERT]" : "";
            String agency = item.get("promulgating_agency_name") != null
                ? String.valueOf(item.get("promulgating_agency_name"))
                : "n/a";
            String fullProc = Boolean.TRUE.equals(item.get("is_full_process")) ? "yes" : "no";
            long linked = item.get("linked_legal_basis_count") instanceof Number n ? n.longValue() : 0L;
            long total = item.get("legal_basis_count") instanceof Number n ? n.longValue() : 0L;
            lines.add("  " + (i + 1) + ". " + item.get("procedure_code") + " — " + item.get("name") + drift);
            lines.add("     Agency: " + agency + " | Level: " + levelLabel + " | Full-process: " + fullProc
                + " | Legal bases: " + linked + "/" + total);
        }
        return String.join("\n", lines);
    }

    private static String formatProcedureDetailSummary(Map<String, Object> detail) {
        String agencyName = detail.get("promulgating_agency_name") != null
            ? String.valueOf(detail.get("promulgating_agency_name"))
            : "n/a";
        String agencyCode = detail.get("promulgating_agency_code") != null
            ? " (" + detail.get("promulgating_agency_code") + ")"
            : "";
        String fullProc = Boolean.TRUE.equals(detail.get("is_full_process")) ? "yes" : "no";
        String driftAlert = Boolean.TRUE.equals(detail.get("has_drift_alert")) ? "YES" : "no";
        List<String> lines = new ArrayList<>();
        lines.add("Procedure: " + detail.get("procedure_code") + " — " + detail.get("name"));
        lines.add("Slug: " + detail.get("slug"));
        lines.add("Agency: " + agencyName + agencyCode);
        lines.add("As of: " + detail.get("as_of_date"));
        lines.add("Full-process online: " + fullProc + " | Drift alert: " + driftAlert);
        lines.add("Source URL: " + detail.get("source_url"));
        if (detail.get("legal_bases") instanceof List<?> bases && !bases.isEmpty()) {
            lines.add("");
            lines.add("Legal Bases:");
            for (Object obj : bases) {
                if (!(obj instanceof Map<?, ?> basis)) {
                    continue;
                }
                String uri = basis.get("doc_uri") != null ? " (" + basis.get("doc_uri") + ")" : "";
                String drift = Boolean.TRUE.equals(basis.get("drift_alert"))
                    ? " [DRIFT: " + (basis.get("drift_severity") != null ? basis.get("drift_severity") : "alert") + "]"
                    : "";
                lines.add("  - " + basis.get("doc_number") + ": " + basis.get("title") + uri + drift);
            }
        }
        if (detail.get("execution_steps") instanceof List<?> steps && !steps.isEmpty()) {
            lines.add("");
            lines.add("Execution Steps:");
            for (Object obj : steps) {
                if (!(obj instanceof Map<?, ?> step)) {
                    continue;
                }
                String title = step.get("name") != null ? step.get("name") + ": " : "";
                lines.add("  " + step.get("step_order") + ". " + title + step.get("description"));
            }
        }
        return String.join("\n", lines);
    }
}
