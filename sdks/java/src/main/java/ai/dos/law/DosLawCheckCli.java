package ai.dos.law;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintStream;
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
 * <p>Provides full parity with the TypeScript, Python, Go, Rust, and .NET {@code dos-law-check}
 * CLIs across four subcommands: {@code doctor}, {@code mcp-test}, {@code templates}, and
 * {@code catalog}. All stdout and stderr output passes through secret redaction so API keys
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
            + "  mcp-test    Run MCP 2025-03-26 initialize, tools/list (18 tools), and safe read-only tools/call (--mock supported)\n"
            + "  templates   Search, inspect, export .docx, and offline-validate Vietnamese legal templates (--validate-id, --check-url)\n"
            + "  catalog     Browse and filter the legal document catalog (/v1/law/catalog) with query validation and degraded warnings\n\n"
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
}
