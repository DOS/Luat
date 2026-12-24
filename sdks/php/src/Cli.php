<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Zero-dependency PHP 8.2+ CLI (`dos-law-check`) for DOS Legal Core API
 * (https://api.dos.ai/v1/law) & Streamable HTTP MCP 2025-03-26
 * (https://api.dos.ai/mcp/law).
 */
final class Cli
{
    public const DEFAULT_API_KEY_ENV = 'DOS_API_KEY';
    public const DEFAULT_TIMEOUT_MS = 15_000;
    public const DEGRADED_WARNING_LINE =
        'Warning: catalog response is degraded (partial/fallback results; Cache-Control: no-store).';

    private const MOCK_DOCTOR_API_KEY = 'dos_sk_mock_loopback_doctor';
    private const MOCK_MCP_API_KEY = 'dos_sk_mock_loopback_mcptest';
    private const PKZIP_MAGIC = "PK\x03\x04";

    /**
     * All 20 canonical DOS Legal MCP tool names in schema order.
     *
     * @var list<string>
     */
    public const CANONICAL_MCP_TOOLS = [
        'search_laws',
        'get_article',
        'get_law_as_of',
        'check_effectiveness',
        'compare_versions',
        'get_related_laws',
        'get_recent_changes',
        'get_wiki_topic',
        'verify_citation',
        'check_obligations',
        'subscribe_changes',
        'check_business_risk',
        'check_invoice_vendor_risk',
        'search_hs_codes',
        'get_hs_tariff',
        'search_procedures',
        'get_procedure',
        'assess_regulatory_impact',
        'search_precedents',
        'get_precedent',
        'search_templates',
        'get_template',
    ];

    /**
     * 6 safe read-only smoke tools executed by `mcp-test --mock` / `--all`.
     * Mutating `subscribe_changes` is intentionally excluded.
     *
     * @return list<array{name: string, args: array<string, mixed>}>
     */
    public static function safeReadOnlySmokeTools(): array
    {
        return [
            [
                'name' => 'search_laws',
                'args' => [
                    'query' => 'hóa đơn điện tử',
                    'limit' => 1,
                ],
            ],
            [
                'name' => 'verify_citation',
                'args' => [
                    'claim_text' => 'Hóa đơn điện tử phải được lập khi bán hàng hóa, cung cấp dịch vụ.',
                    'cited_doc_number' => '123/2020/ND-CP',
                    'cited_article' => '10',
                    'as_of_date' => '2026-01-01',
                ],
            ],
            [
                'name' => 'check_effectiveness',
                'args' => [
                    'doc_uri_or_node_uri' => 'vn/nd/2020/123-nd-cp',
                    'as_of_date' => '2026-01-01',
                ],
            ],
            [
                'name' => 'assess_regulatory_impact',
                'args' => [
                    'node_uri' => 'vn/nd/2020/123-nd-cp/art-10',
                    'date_a' => '2024-01-01',
                    'date_b' => '2025-07-01',
                    'entity_profile' => ['entity_type' => 'sme'],
                    'domains' => ['tax', 'e-invoices'],
                ],
            ],
            [
                'name' => 'search_precedents',
                'args' => [
                    'domain' => 'dan-su',
                    'status' => 'active',
                    'limit' => 5,
                ],
            ],
            [
                'name' => 'search_templates',
                'args' => [
                    'q' => 'hợp đồng',
                    'status' => 'valid',
                    'limit' => 5,
                ],
            ],
        ];
    }

    /**
     * Top-level process entrypoint for `bin/dos-law-check`.
     *
     * @param list<string> $argv
     */
    public static function main(array $argv): int
    {
        return self::run(array_slice($argv, 1));
    }

    /**
     * Executes the CLI with the specified arguments (excluding script name),
     * optional output streams, and optional environment overrides.
     *
     * @param list<string> $args
     * @param resource|null $stdout
     * @param resource|null $stderr
     * @param array<string, ?string>|null $env
     */
    public static function run(
        array $args,
        mixed $stdout = null,
        mixed $stderr = null,
        ?array $env = null,
    ): int {
        $out = $stdout ?? (defined('STDOUT') ? STDOUT : fopen('php://stdout', 'wb'));
        $err = $stderr ?? (defined('STDERR') ? STDERR : fopen('php://stderr', 'wb'));

        $getEnv = static function (string $name) use ($env): ?string {
            if ($env !== null) {
                if (!array_key_exists($name, $env)) {
                    return null;
                }
                return $env[$name];
            }
            $val = getenv($name);
            return $val === false ? null : $val;
        };

        if ($args === [] || in_array($args[0], ['-h', '--help', 'help'], true)) {
            self::writeRaw($out, self::rootHelpText() . "\n");
            return 0;
        }

        if (in_array($args[0], ['-V', '-v', '--version', 'version'], true)) {
            self::writeRaw($out, sprintf("dos-law-check %s\n", Version::SDK_VERSION));
            return 0;
        }

        $command = $args[0];
        $rest = array_slice($args, 1);

        return match ($command) {
            'doctor' => self::runDoctor($rest, $out, $err, $getEnv),
            'mcp-test' => self::runMcpTest($rest, $out, $err, $getEnv),
            'templates' => self::runTemplates($rest, $out, $err, $getEnv),
            'catalog' => self::runCatalog($rest, $out, $err, $getEnv),
            'hs' => self::runHs($rest, $out, $err, $getEnv),
            'procedures' => self::runProcedures($rest, $out, $err, $getEnv),
            default => self::handleUnknownCommand($command, $err, $getEnv),
        };
    }

    public static function rootHelpText(): string
    {
        $ver = Version::SDK_VERSION;
        return <<<TEXT
dos-law-check {$ver} — Zero-dependency PHP 8.2+ CLI for DOS Legal Core API & MCP 2025-03-26

Usage:
  dos-law-check <command> [options]
  dos-law-check --version | -V
  dos-law-check --help | -h

Commands:
  doctor       Verify SDK version, PHP runtime, URL safety, API key (redacted), REST /health & MCP handshake
  mcp-test     Run Streamable HTTP MCP 2025-03-26 verification (initialize -> tools/list [20] -> 6 safe tools/call)
  templates    Offline-validate template IDs/gov URLs, search/inspect templates, and export curated .docx files
  catalog      Browse and search the Vietnamese Legal Catalog (/v1/law/catalog) with q validation & degraded warnings
  hs           Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)
  procedures   Search/inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts & offline code validation (/v1/law/procedures)

Examples:
  dos-law-check doctor --mock --json
  dos-law-check mcp-test --mock --all --json
  dos-law-check templates --validate-id curated:hd-dich-vu --json
  dos-law-check templates --check-url https://dichvucong.gov.vn/p/home/mau-01.docx
  dos-law-check catalog --q "hóa đơn điện tử" --limit 5
  dos-law-check hs --normalize 8471.30.20 --json
  dos-law-check hs search "máy tính xách tay" --mock --json
  dos-law-check hs calc 0901.21.10 --cif 10000 --currency USD --exchange-rate 25400 --regime EVFTA --mock --json

Run `dos-law-check <command> --help` for subcommand options.
TEXT;
    }

    /**
     * Redact raw API keys (`dos_sk_...`), Bearer tokens, Authorization/X-API-Key
     * headers, and explicitly supplied secrets from text.
     *
     * @param list<?string> $secrets
     */
    public static function redactSecrets(string $text, #[\SensitiveParameter] array $secrets = []): string
    {
        if ($text === '') {
            return '';
        }

        $literals = [];
        foreach ($secrets as $raw) {
            if (!is_string($raw) || $raw === '') {
                continue;
            }
            if (strlen($raw) >= 4) {
                $literals[$raw] = true;
            }
            $trimmed = trim($raw);
            if (strlen($trimmed) >= 4) {
                $literals[$trimmed] = true;
            }
        }

        $uniqueLiterals = array_keys($literals);
        usort($uniqueLiterals, static fn (string $a, string $b): int => strlen($b) <=> strlen($a));

        $result = preg_replace('/Bearer\s+[^\s"\',;}\]]+/i', 'Bearer [REDACTED]', $text) ?? $text;
        $result = preg_replace(
            '/((?:authorization|x-api-key)\s*[:=]\s*)(?:Bearer\s+)?[^\s"\',;}\]]+/i',
            '$1[REDACTED]',
            $result
        ) ?? $result;
        $result = preg_replace('/dos_sk_[A-Za-z0-9_.\-]+/', 'dos_sk_[REDACTED]', $result) ?? $result;

        foreach ($uniqueLiterals as $literal) {
            $result = str_replace($literal, '[REDACTED]', $result);
        }

        return $result;
    }

    /**
     * Validate an endpoint URL for CLI flags: allows https:// for any host,
     * or http:// strictly for loopback hosts (127.0.0.1, localhost, [::1]).
     *
     * @return array{ok: bool, url: string, error: string}
     */
    public static function validateEndpointUrl(string $rawUrl, string $flagName): array
    {
        $trimmed = trim($rawUrl);
        if ($trimmed === '') {
            return ['ok' => false, 'url' => '', 'error' => "{$flagName} must not be empty."];
        }

        if (preg_match('/[\x00-\x20\x7F\\\\]|\s/u', $trimmed) === 1) {
            return [
                'ok' => false,
                'url' => '',
                'error' => "{$flagName} must not contain whitespace, backslashes, or control characters.",
            ];
        }

        $schemePos = strpos($trimmed, '://');
        if ($schemePos === false) {
            return [
                'ok' => false,
                'url' => '',
                'error' => "{$flagName} must include a valid scheme and authority.",
            ];
        }

        $afterScheme = substr($trimmed, $schemePos + 3);
        $sepPos = strcspn($afterScheme, '/?#');
        $rawAuthority = substr($afterScheme, 0, $sepPos);
        if ($rawAuthority === '' || str_contains($rawAuthority, '@')) {
            return [
                'ok' => false,
                'url' => '',
                'error' => "{$flagName} must not include embedded credentials.",
            ];
        }

        if (str_contains($trimmed, '?') || str_contains($trimmed, '#')) {
            return [
                'ok' => false,
                'url' => '',
                'error' => "{$flagName} must not include query parameters or fragments.",
            ];
        }

        $parsed = parse_url($trimmed);
        if (!is_array($parsed)) {
            return ['ok' => false, 'url' => '', 'error' => "{$flagName} is not a valid absolute URL."];
        }

        if (isset($parsed['user']) || isset($parsed['pass'])) {
            return ['ok' => false, 'url' => '', 'error' => "{$flagName} must not include embedded credentials."];
        }

        if (isset($parsed['query']) || isset($parsed['fragment'])) {
            return ['ok' => false, 'url' => '', 'error' => "{$flagName} must not include query parameters or fragments."];
        }

        $host = (string) ($parsed['host'] ?? '');
        if ($host === '') {
            return ['ok' => false, 'url' => '', 'error' => "{$flagName} must include a host."];
        }

        if (isset($parsed['port'])) {
            $port = (int) $parsed['port'];
            if ($port < 1 || $port > 65535) {
                return ['ok' => false, 'url' => '', 'error' => "{$flagName} includes an invalid port."];
            }
        }

        $scheme = strtolower((string) ($parsed['scheme'] ?? ''));
        if ($scheme === 'https') {
            return ['ok' => true, 'url' => rtrim($trimmed, '/'), 'error' => ''];
        }

        if ($scheme === 'http') {
            if (DosLawClient::isLoopbackHost($host)) {
                return ['ok' => true, 'url' => rtrim($trimmed, '/'), 'error' => ''];
            }
            return [
                'ok' => false,
                'url' => '',
                'error' => "{$flagName} must use https:// for non-loopback hosts (loopback http://127.0.0.1, http://localhost, and http://[::1] are allowed for local/mock testing).",
            ];
        }

        return [
            'ok' => false,
            'url' => '',
            'error' => sprintf("%s must use https:// or local loopback http:// (got scheme '%s').", $flagName, $parsed['scheme'] ?? ''),
        ];
    }

    // =========================================================================
    // Subcommand: doctor
    // =========================================================================

    private static function doctorHelpText(): string
    {
        return <<<'TEXT'
dos-law-check doctor — Diagnose PHP SDK runtime, URL safety, API key, REST /health, and MCP 2025-03-26 connectivity

Usage:
  dos-law-check doctor [--base-url URL] [--mcp-url URL] [--api-key KEY] [--api-key-env VAR] [--mock|--offline] [--timeout-ms N] [--json]

Options:
  --base-url <url>      REST v1 gateway base URL (default: https://api.dos.ai/v1/law)
  --mcp-url <url>       MCP Streamable HTTP URL (default: https://api.dos.ai/mcp/law)
  --api-key <key>       Explicit API key (redacted; prefer DOS_API_KEY / --api-key-env)
  --api-key-env <var>   Env var holding API key (default: DOS_API_KEY)
  --mock                Start an ephemeral offline loopback server for REST /health & MCP checks
  --offline             Run local runtime, URL, and API key checks only (skip network probes)
  --timeout-ms <ms>     Per-request timeout in milliseconds (default: 15000)
  --json                Emit structured machine-readable JSON report
  --help, -h            Show this help message
TEXT;
    }

    /**
     * @param list<string> $args
     * @param resource $out
     * @param resource $err
     * @param callable(string): ?string $getEnv
     */
    private static function runDoctor(array $args, mixed $out, mixed $err, callable $getEnv): int
    {
        $boolFlags = ['mock', 'offline', 'json'];
        $allowedFlags = [
            'base-url',
            'mcp-url',
            'api-key',
            'api-key-env',
            'mock',
            'offline',
            'timeout-ms',
            'json',
        ];

        $parsed = self::parseArgs($args, $boolFlags);
        if ($parsed['help']) {
            self::writeRaw($out, self::doctorHelpText() . "\n");
            return 0;
        }

        $secrets = self::collectSecrets($parsed, $getEnv);
        $writeOut = static function (string $line) use ($out, $secrets): void {
            self::writeRaw($out, self::redactSecrets($line, $secrets) . "\n");
        };
        $writeErr = static function (string $line) use ($err, $secrets): void {
            self::writeRaw($err, self::redactSecrets($line, $secrets) . "\n");
        };

        if (!self::validateParsedFlags('doctor', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        if ($parsed['positional'] !== []) {
            $writeErr(sprintf('Error: unexpected argument "%s" for doctor.', $parsed['positional'][0]));
            return 2;
        }

        $isMock = self::hasBoolFlag($parsed, 'mock');
        $isOffline = self::hasBoolFlag($parsed, 'offline');
        $isJson = self::hasBoolFlag($parsed, 'json');

        if ($isMock && $isOffline) {
            $writeErr('Error: --mock and --offline are mutually exclusive.');
            return 2;
        }

        $timeoutMs = self::DEFAULT_TIMEOUT_MS;
        $rawTimeout = self::getFlag($parsed, 'timeout-ms');
        if ($rawTimeout !== null) {
            $parsedTimeout = self::parseIntInRange($rawTimeout, 500, 120_000);
            if ($parsedTimeout === null) {
                $writeErr('Error: --timeout-ms must be an integer between 500 and 120000.');
                return 2;
            }
            $timeoutMs = $parsedTimeout;
        }

        $rawEnvName = self::getFlag($parsed, 'api-key-env');
        if ($rawEnvName !== null && trim($rawEnvName) === '') {
            $writeErr('Error: --api-key-env requires a non-empty environment variable name.');
            return 2;
        }

        $apiKeyEnv = ($rawEnvName !== null && trim($rawEnvName) !== '')
            ? trim($rawEnvName)
            : self::DEFAULT_API_KEY_ENV;
        $explicitApiKey = self::getFlag($parsed, 'api-key');
        $rawApiKey = $explicitApiKey ?? $getEnv($apiKeyEnv);

        $rawBaseUrl = self::getFlag($parsed, 'base-url') ?? Version::DEFAULT_BASE_URL;
        $rawMcpUrl = self::getFlag($parsed, 'mcp-url') ?? Version::DEFAULT_MCP_URL;

        $checks = [];

        // 1. SDK version check
        $checks[] = [
            'name' => 'sdk_version',
            'status' => 'pass',
            'ok' => true,
            'message' => sprintf('dos-ai/law PHP SDK version %s.', Version::SDK_VERSION),
            'details' => ['sdk_version' => Version::SDK_VERSION],
        ];

        // 2. PHP runtime check
        $runtimeOk = PHP_VERSION_ID >= 80200;
        $checks[] = [
            'name' => 'php_runtime',
            'status' => $runtimeOk ? 'pass' : 'fail',
            'ok' => $runtimeOk,
            'message' => $runtimeOk
                ? sprintf('PHP %s satisfies >= 8.2 requirement.', PHP_VERSION)
                : sprintf('PHP %s does not satisfy >= 8.2 requirement.', PHP_VERSION),
            'details' => [
                'version' => PHP_VERSION,
                'major' => PHP_MAJOR_VERSION,
                'minor' => PHP_MINOR_VERSION,
                'ext_json' => extension_loaded('json'),
                'ext_hash' => extension_loaded('hash'),
                'ext_curl' => extension_loaded('curl'),
            ],
        ];

        // 3. URL safety check
        $baseCheck = self::validateEndpointUrl($rawBaseUrl, '--base-url');
        $mcpCheck = self::validateEndpointUrl($rawMcpUrl, '--mcp-url');

        if ($baseCheck['ok'] && $mcpCheck['ok']) {
            $checks[] = [
                'name' => 'url_safety',
                'status' => 'pass',
                'ok' => true,
                'message' => 'REST base URL and MCP endpoint satisfy strict HTTPS / loopback policy.',
                'details' => [
                    'base_url' => $baseCheck['url'],
                    'mcp_url' => $mcpCheck['url'],
                ],
            ];
        } else {
            $checks[] = [
                'name' => 'url_safety',
                'status' => 'fail',
                'ok' => false,
                'message' => !$baseCheck['ok'] ? $baseCheck['error'] : $mcpCheck['error'],
                'details' => [
                    'base_url_valid' => $baseCheck['ok'],
                    'mcp_url_valid' => $mcpCheck['ok'],
                ],
            ];
        }

        // 4. API key presence & prefix check (always redacted)
        $keySource = $explicitApiKey !== null ? 'flag:--api-key' : ('env:' . $apiKeyEnv);
        $checks[] = self::checkDoctorApiKey($apiKeyEnv, $keySource, $rawApiKey, $isMock);

        $effectiveBaseUrl = $baseCheck['ok'] ? $baseCheck['url'] : '<invalid>';
        $effectiveMcpUrl = $mcpCheck['ok'] ? $mcpCheck['url'] : '<invalid>';
        $effectiveApiKey = ($rawApiKey !== null && trim($rawApiKey) !== '') ? trim($rawApiKey) : null;

        $mockServer = null;
        try {
            if ($isMock && $baseCheck['ok'] && $mcpCheck['ok']) {
                $mockServer = self::startMockLoopbackServer();
                $effectiveBaseUrl = $mockServer['base_url'];
                $effectiveMcpUrl = $mockServer['mcp_url'];
                $effectiveApiKey ??= self::MOCK_DOCTOR_API_KEY;
            }

            if ($isOffline) {
                $checks[] = [
                    'name' => 'rest_health',
                    'status' => 'skip',
                    'ok' => true,
                    'message' => 'Skipped REST /health probe in --offline mode.',
                ];
                $checks[] = [
                    'name' => 'mcp_handshake',
                    'status' => 'skip',
                    'ok' => true,
                    'message' => 'Skipped MCP initialize/tools/list probe in --offline mode.',
                ];
            } elseif (!$baseCheck['ok'] || !$mcpCheck['ok']) {
                $checks[] = [
                    'name' => 'rest_health',
                    'status' => 'skip',
                    'ok' => true,
                    'message' => 'Skipped REST /health probe because endpoint URL validation failed.',
                ];
                $checks[] = [
                    'name' => 'mcp_handshake',
                    'status' => 'skip',
                    'ok' => true,
                    'message' => 'Skipped MCP handshake because endpoint URL validation failed.',
                ];
            } else {
                $checks[] = self::checkDoctorRestHealth($effectiveBaseUrl, $effectiveApiKey, $timeoutMs, $secrets);
                $checks[] = self::checkDoctorMcpHandshake($effectiveMcpUrl, $effectiveApiKey, $apiKeyEnv, $timeoutMs, $secrets);
            }
        } catch (\Throwable $e) {
            $checks[] = [
                'name' => 'mock_server',
                'status' => 'fail',
                'ok' => false,
                'message' => self::redactSecrets('Failed to start ephemeral loopback mock server: ' . $e->getMessage(), $secrets),
            ];
        } finally {
            if ($mockServer !== null) {
                self::stopMockLoopbackServer($mockServer);
            }
        }

        $pass = 0;
        $skip = 0;
        $warn = 0;
        $fail = 0;
        foreach ($checks as $c) {
            match ($c['status']) {
                'pass' => $pass++,
                'skip' => $skip++,
                'warn' => $warn++,
                'fail' => $fail++,
                default => null,
            };
        }

        $ok = $fail === 0;
        $mode = $isMock ? 'mock' : ($isOffline ? 'offline' : 'live');
        $report = [
            'ok' => $ok,
            'mode' => $mode,
            'version' => Version::SDK_VERSION,
            'sdk_version' => Version::SDK_VERSION,
            'php_version' => PHP_VERSION,
            'base_url' => $effectiveBaseUrl,
            'mcp_url' => $effectiveMcpUrl,
            'checks' => $checks,
            'summary' => [
                'pass' => $pass,
                'skip' => $skip,
                'warn' => $warn,
                'fail' => $fail,
            ],
        ];

        if ($isJson) {
            $writeOut(self::encodeJson($report));
        } else {
            $writeOut(sprintf('dos-law-check doctor (%s) — SDK %s / PHP %s', $mode, Version::SDK_VERSION, PHP_VERSION));
            $writeOut('  REST: ' . $effectiveBaseUrl);
            $writeOut('  MCP:  ' . $effectiveMcpUrl);
            $writeOut('');
            foreach ($checks as $c) {
                $writeOut(sprintf('  [%s] %s: %s', strtoupper($c['status']), $c['name'], $c['message']));
            }
            $writeOut('');
            $writeOut(sprintf(
                'Summary: %d pass, %d warn, %d skip, %d fail -> %s',
                $pass,
                $warn,
                $skip,
                $fail,
                $ok ? 'OK' : 'FAILED'
            ));
        }

        return $ok ? 0 : 1;
    }

    /**
     * @return array<string, mixed>
     */
    private static function checkDoctorApiKey(
        string $apiKeyEnv,
        string $source,
        #[\SensitiveParameter] ?string $rawApiKey,
        bool $isMock,
    ): array {
        if ($rawApiKey === null) {
            return [
                'name' => 'api_key',
                'status' => $isMock ? 'pass' : 'skip',
                'ok' => true,
                'message' => $isMock
                    ? 'Using ephemeral loopback mock credentials (no live API key required).'
                    : sprintf('Environment variable %s is not set; authenticated MCP checks will be skipped.', $apiKeyEnv),
                'details' => [
                    'source' => $source,
                    'present' => false,
                    'mock' => $isMock,
                ],
            ];
        }

        $trimmed = trim($rawApiKey);
        if ($trimmed === '') {
            return [
                'name' => 'api_key',
                'status' => 'fail',
                'ok' => false,
                'message' => sprintf('API key from %s is blank.', $source),
                'details' => [
                    'source' => $source,
                    'present' => true,
                    'blank' => true,
                ],
            ];
        }

        if (!str_starts_with($trimmed, 'dos_sk_')) {
            return [
                'name' => 'api_key',
                'status' => 'warn',
                'ok' => true,
                'message' => sprintf('API key from %s is present ([REDACTED]) but does not start with "dos_sk_".', $source),
                'details' => [
                    'source' => $source,
                    'present' => true,
                    'has_dos_sk_prefix' => false,
                ],
            ];
        }

        if (strlen($trimmed) <= strlen('dos_sk_')) {
            return [
                'name' => 'api_key',
                'status' => 'fail',
                'ok' => false,
                'message' => sprintf('API key from %s only contains the "dos_sk_" prefix without a key suffix.', $source),
                'details' => [
                    'source' => $source,
                    'present' => true,
                    'has_dos_sk_prefix' => true,
                ],
            ];
        }

        return [
            'name' => 'api_key',
            'status' => 'pass',
            'ok' => true,
            'message' => sprintf('API key from %s is present with expected "dos_sk_" prefix (dos_sk_[REDACTED]).', $source),
            'details' => [
                'source' => $source,
                'present' => true,
                'has_dos_sk_prefix' => true,
            ],
        ];
    }

    /**
     * @param list<?string> $secrets
     * @return array<string, mixed>
     */
    private static function checkDoctorRestHealth(
        string $baseUrl,
        #[\SensitiveParameter] ?string $apiKey,
        int $timeoutMs,
        #[\SensitiveParameter] array $secrets,
    ): array {
        $healthUrl = rtrim($baseUrl, '/') . '/health';
        $headers = [
            'Accept' => 'application/json',
            'User-Agent' => 'dos-law-php-cli/' . Version::SDK_VERSION,
        ];
        $redactList = [];
        foreach ($secrets as $s) {
            if (is_string($s) && $s !== '') {
                $redactList[] = $s;
            }
        }
        if ($apiKey !== null && $apiKey !== '') {
            $headers['Authorization'] = 'Bearer ' . $apiKey;
            $redactList[] = $apiKey;
        }

        try {
            $resp = DosLawClient::sendHttpRequest(
                'GET',
                $healthUrl,
                $headers,
                null,
                $timeoutMs / 1000.0,
                $redactList,
            );
            $status = (int) $resp['status'];
            if ($status < 200 || $status >= 300) {
                return [
                    'name' => 'rest_health',
                    'status' => 'fail',
                    'ok' => false,
                    'message' => self::redactSecrets(sprintf('GET %s returned HTTP %d.', $healthUrl, $status), $secrets),
                    'details' => ['url' => $healthUrl, 'status' => $status],
                ];
            }

            $body = trim((string) $resp['body']);
            $healthStatus = 'ok';
            if ($body !== '') {
                $decoded = json_decode($body, true);
                if (is_array($decoded) && isset($decoded['status']) && is_string($decoded['status'])) {
                    $healthStatus = $decoded['status'];
                }
            }

            return [
                'name' => 'rest_health',
                'status' => 'pass',
                'ok' => true,
                'message' => sprintf('GET %s succeeded (HTTP %d, status=%s).', $healthUrl, $status, $healthStatus),
                'details' => [
                    'url' => $healthUrl,
                    'status' => $status,
                    'health_status' => $healthStatus,
                ],
            ];
        } catch (\Throwable $e) {
            return [
                'name' => 'rest_health',
                'status' => 'fail',
                'ok' => false,
                'message' => self::redactSecrets(sprintf('GET %s failed: %s', $healthUrl, $e->getMessage()), $secrets),
                'details' => ['url' => $healthUrl],
            ];
        }
    }

    /**
     * @param list<?string> $secrets
     * @return array<string, mixed>
     */
    private static function checkDoctorMcpHandshake(
        string $mcpUrl,
        #[\SensitiveParameter] ?string $apiKey,
        string $apiKeyEnv,
        int $timeoutMs,
        #[\SensitiveParameter] array $secrets,
    ): array {
        if ($apiKey === null || $apiKey === '') {
            return [
                'name' => 'mcp_handshake',
                'status' => 'skip',
                'ok' => true,
                'message' => sprintf('Skipped MCP initialize/tools/list because %s is not set.', $apiKeyEnv),
                'details' => ['endpoint' => $mcpUrl],
            ];
        }

        try {
            $mcp = new DosLawMcpClient(
                apiKey: $apiKey,
                endpoint: $mcpUrl,
                timeoutSeconds: $timeoutMs / 1000.0,
                maxRetries: 0,
                userAgent: 'dos-law-php-cli/' . Version::SDK_VERSION,
            );
            $init = $mcp->initialize();
            $proto = is_string($init['protocolVersion'] ?? null) ? $init['protocolVersion'] : 'unknown';
            $list = $mcp->listTools();
            $tools = is_array($list['tools'] ?? null) ? $list['tools'] : [];

            $discovered = [];
            foreach ($tools as $tool) {
                if (is_array($tool) && is_string($tool['name'] ?? null)) {
                    $discovered[$tool['name']] = true;
                }
            }

            $missing = [];
            foreach (self::CANONICAL_MCP_TOOLS as $expected) {
                if (!isset($discovered[$expected])) {
                    $missing[] = $expected;
                }
            }

            $ok = $missing === [] && count($tools) >= count(self::CANONICAL_MCP_TOOLS);
            return [
                'name' => 'mcp_handshake',
                'status' => $ok ? 'pass' : 'fail',
                'ok' => $ok,
                'message' => $ok
                    ? sprintf(
                        'MCP %s handshake succeeded (%d tools; all %d canonical tools present).',
                        $proto,
                        count($tools),
                        count(self::CANONICAL_MCP_TOOLS)
                    )
                    : sprintf('MCP %s missing %d canonical tool(s): %s.', $proto, count($missing), implode(', ', $missing)),
                'details' => [
                    'endpoint' => $mcpUrl,
                    'protocol_version' => $proto,
                    'tool_count' => count($tools),
                    'expected_tool_count' => count(self::CANONICAL_MCP_TOOLS),
                    'missing_tools' => $missing,
                ],
            ];
        } catch (\Throwable $e) {
            return [
                'name' => 'mcp_handshake',
                'status' => 'fail',
                'ok' => false,
                'message' => self::redactSecrets(sprintf('MCP handshake against %s failed: %s', $mcpUrl, $e->getMessage()), $secrets),
                'details' => ['endpoint' => $mcpUrl],
            ];
        }
    }

    // =========================================================================
    // Subcommand: mcp-test
    // =========================================================================

    private static function mcpTestHelpText(): string
    {
        return <<<'TEXT'
dos-law-check mcp-test — Streamable HTTP MCP 2025-03-26 end-to-end tool verifier

Usage:
  dos-law-check mcp-test [--mock] [--all] [--mcp-url URL] [--endpoint URL] [--api-key KEY] [--api-key-env VAR] [--tool NAME] [--args JSON] [--timeout-ms N] [--json]

Options:
  --mock                Start an ephemeral offline loopback MCP 2025-03-26 server (zero network/key required)
  --all                 Run all 6 safe read-only smoke tools (NEVER calls subscribe_changes)
  --mcp-url <url>       MCP Streamable HTTP endpoint (default: https://api.dos.ai/mcp/law)
  --endpoint <url>      Alias for --mcp-url
  --api-key <key>       Explicit API key (redacted; prefer DOS_API_KEY / --api-key-env)
  --api-key-env <var>   Env var holding API key (default: DOS_API_KEY)
  --tool <name>         Run a single read-only MCP tool by name instead of the 6-tool smoke suite
  --args <json>         JSON object arguments for --tool
  --timeout-ms <ms>     Per-request timeout in milliseconds (default: 15000)
  --json                Output deterministic structured JSON report
  --help, -h            Show this help message
TEXT;
    }

    /**
     * @param list<string> $args
     * @param resource $out
     * @param resource $err
     * @param callable(string): ?string $getEnv
     */
    private static function runMcpTest(array $args, mixed $out, mixed $err, callable $getEnv): int
    {
        $boolFlags = ['mock', 'all', 'json'];
        $allowedFlags = [
            'mock',
            'all',
            'endpoint',
            'mcp-url',
            'api-key',
            'api-key-env',
            'tool',
            'args',
            'timeout-ms',
            'json',
        ];

        $parsed = self::parseArgs($args, $boolFlags);
        if ($parsed['help']) {
            self::writeRaw($out, self::mcpTestHelpText() . "\n");
            return 0;
        }

        $secrets = self::collectSecrets($parsed, $getEnv);
        $writeOut = static function (string $line) use ($out, $secrets): void {
            self::writeRaw($out, self::redactSecrets($line, $secrets) . "\n");
        };
        $writeErr = static function (string $line) use ($err, $secrets): void {
            self::writeRaw($err, self::redactSecrets($line, $secrets) . "\n");
        };

        if (!self::validateParsedFlags('mcp-test', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        if ($parsed['positional'] !== []) {
            $writeErr(sprintf('Error: unexpected argument "%s" for mcp-test.', $parsed['positional'][0]));
            return 2;
        }

        $isMock = self::hasBoolFlag($parsed, 'mock');
        $isAll = self::hasBoolFlag($parsed, 'all');
        $isJson = self::hasBoolFlag($parsed, 'json');
        $rawSingleTool = self::getFlag($parsed, 'tool');
        $singleTool = $rawSingleTool !== null ? trim($rawSingleTool) : null;
        $rawToolArgs = self::getFlag($parsed, 'args');

        if ($isAll && $singleTool !== null) {
            $writeErr('Error: --all and --tool are mutually exclusive.');
            return 2;
        }

        if ($singleTool !== null && $singleTool === '') {
            $writeErr('Error: --tool requires a non-empty tool name.');
            return 2;
        }

        if ($singleTool === 'subscribe_changes') {
            $writeErr("Error: mcp-test refuses to call mutating tool 'subscribe_changes'.");
            return 2;
        }

        if ($rawToolArgs !== null && $singleTool === null) {
            $writeErr('Error: --args can only be used with --tool.');
            return 2;
        }

        /** @var array<string, mixed>|null $customToolArgs */
        $customToolArgs = null;
        if ($rawToolArgs !== null) {
            try {
                $decodedObj = json_decode($rawToolArgs, false, 64, JSON_THROW_ON_ERROR);
                if (!($decodedObj instanceof \stdClass)) {
                    $writeErr('Error: --args must be a JSON object.');
                    return 2;
                }
                /** @var array<string, mixed> $decoded */
                $decoded = json_decode($rawToolArgs, true, 64, JSON_THROW_ON_ERROR);
                $customToolArgs = $decoded;
            } catch (\JsonException $e) {
                $writeErr('Error: invalid --args JSON: ' . $e->getMessage());
                return 2;
            }
        }

        $timeoutMs = self::DEFAULT_TIMEOUT_MS;
        $rawTimeout = self::getFlag($parsed, 'timeout-ms');
        if ($rawTimeout !== null) {
            $parsedTimeout = self::parseIntInRange($rawTimeout, 500, 120_000);
            if ($parsedTimeout === null) {
                $writeErr('Error: --timeout-ms must be an integer between 500 and 120000.');
                return 2;
            }
            $timeoutMs = $parsedTimeout;
        }

        $rawEndpoint = self::getFlag($parsed, 'endpoint');
        $rawMcpUrl = self::getFlag($parsed, 'mcp-url');
        if ($rawEndpoint !== null && $rawMcpUrl !== null && trim($rawEndpoint) !== trim($rawMcpUrl)) {
            $writeErr('Error: conflicting --endpoint and --mcp-url values supplied.');
            return 2;
        }
        $suppliedEndpoint = $rawMcpUrl ?? $rawEndpoint;
        $endpointFlagName = $rawMcpUrl !== null ? '--mcp-url' : '--endpoint';

        if ($isMock && $suppliedEndpoint !== null) {
            $writeErr("Error: --mock and {$endpointFlagName} are mutually exclusive.");
            return 2;
        }

        $endpoint = Version::DEFAULT_MCP_URL;
        if (!$isMock) {
            $candidate = $suppliedEndpoint ?? Version::DEFAULT_MCP_URL;
            $urlCheck = self::validateEndpointUrl($candidate, $endpointFlagName);
            if (!$urlCheck['ok']) {
                $writeErr('Error: ' . $urlCheck['error']);
                return 2;
            }
            $endpoint = $urlCheck['url'];
        }

        if ($isMock) {
            $apiKey = self::MOCK_MCP_API_KEY;
        } else {
            $resolvedKey = self::resolveApiKey($parsed, $getEnv);
            if (!$resolvedKey['ok']) {
                $writeErr($resolvedKey['error']);
                return 1;
            }
            $apiKey = $resolvedKey['api_key'];
        }

        $totalStart = hrtime(true);
        $steps = [];
        $protocolVersion = null;
        $toolCount = 0;
        $missingTools = [];

        $mockServer = null;
        try {
            if ($isMock) {
                $mockServer = self::startMockLoopbackServer();
                $endpoint = $mockServer['mcp_url'];
            }

            $mcp = new DosLawMcpClient(
                apiKey: $apiKey,
                endpoint: $endpoint,
                timeoutSeconds: $timeoutMs / 1000.0,
                maxRetries: 0,
                userAgent: 'dos-law-php-cli/' . Version::SDK_VERSION,
            );

            // Step 1: initialize
            $stepStart = hrtime(true);
            try {
                $init = $mcp->initialize();
                $elapsedMs = self::elapsedMs($stepStart);
                $protocolVersion = is_string($init['protocolVersion'] ?? null) ? $init['protocolVersion'] : null;
                $serverName = is_array($init['serverInfo'] ?? null) && is_string($init['serverInfo']['name'] ?? null)
                    ? $init['serverInfo']['name']
                    : 'unknown';
                $versionOk = $protocolVersion === Version::MCP_PROTOCOL_VERSION;
                $step = [
                    'name' => 'initialize',
                    'ok' => $versionOk,
                    'duration_ms' => $elapsedMs,
                    'detail' => sprintf('protocolVersion=%s, server=%s', $protocolVersion ?? 'null', $serverName),
                ];
                if (!$versionOk) {
                    $step['error'] = sprintf(
                        'Expected protocolVersion %s, got %s.',
                        Version::MCP_PROTOCOL_VERSION,
                        $protocolVersion ?? 'null'
                    );
                }
                $steps[] = $step;
            } catch (\Throwable $e) {
                $steps[] = [
                    'name' => 'initialize',
                    'ok' => false,
                    'duration_ms' => self::elapsedMs($stepStart),
                    'detail' => 'MCP initialize handshake failed.',
                    'error' => self::redactSecrets($e->getMessage(), $secrets),
                ];
            }

            // Step 2: tools/list
            if (self::allStepsOk($steps)) {
                $stepStart = hrtime(true);
                try {
                    $listResult = $mcp->listTools();
                    $elapsedMs = self::elapsedMs($stepStart);
                    $tools = is_array($listResult['tools'] ?? null) ? $listResult['tools'] : [];
                    $toolCount = count($tools);
                    $discovered = [];
                    foreach ($tools as $tool) {
                        if (is_array($tool) && is_string($tool['name'] ?? null)) {
                            $discovered[$tool['name']] = true;
                        }
                    }

                    $missingTools = [];
                    foreach (self::CANONICAL_MCP_TOOLS as $expected) {
                        if (!isset($discovered[$expected])) {
                            $missingTools[] = $expected;
                        }
                    }

                    $listOk = $missingTools === [] && $toolCount >= count(self::CANONICAL_MCP_TOOLS);
                    $step = [
                        'name' => 'tools/list',
                        'ok' => $listOk,
                        'duration_ms' => $elapsedMs,
                        'detail' => sprintf(
                            'discovered %d tool(s); expected %d canonical tools',
                            $toolCount,
                            count(self::CANONICAL_MCP_TOOLS)
                        ),
                    ];
                    if (!$listOk) {
                        $step['error'] = 'Missing canonical tool(s): ' . implode(', ', $missingTools);
                    }
                    $steps[] = $step;
                } catch (\Throwable $e) {
                    $steps[] = [
                        'name' => 'tools/list',
                        'ok' => false,
                        'duration_ms' => self::elapsedMs($stepStart),
                        'detail' => 'MCP tools/list failed.',
                        'error' => self::redactSecrets($e->getMessage(), $secrets),
                    ];
                }
            }

            // Step 3+: tools/call (6 safe read-only smoke tools or single --tool)
            if (self::allStepsOk($steps)) {
                $smokeTools = self::safeReadOnlySmokeTools();
                if ($singleTool !== null) {
                    $defaultArgs = [];
                    foreach ($smokeTools as $candidate) {
                        if ($candidate['name'] === $singleTool) {
                            $defaultArgs = $candidate['args'];
                            break;
                        }
                    }
                    $calls = [['name' => $singleTool, 'args' => $customToolArgs ?? $defaultArgs]];
                } else {
                    $calls = $smokeTools;
                }

                foreach ($calls as $call) {
                    $toolName = $call['name'];
                    $toolArgs = $call['args'];
                    $stepStart = hrtime(true);
                    try {
                        $callResult = $mcp->callTool($toolName, $toolArgs);
                        $elapsedMs = self::elapsedMs($stepStart);
                        $isError = ($callResult['isError'] ?? false) === true;
                        $hasStructured = array_key_exists('structuredContent', $callResult) && $callResult['structuredContent'] !== null;
                        $contentCount = is_array($callResult['content'] ?? null) ? count($callResult['content']) : 0;
                        $callOk = !$isError && ($hasStructured || $contentCount > 0);
                        $step = [
                            'name' => 'tools/call:' . $toolName,
                            'ok' => $callOk,
                            'duration_ms' => $elapsedMs,
                            'detail' => $callOk
                                ? sprintf('content=%d, structured=%s', $contentCount, $hasStructured ? 'true' : 'false')
                                : 'MCP tool returned error or empty payload.',
                        ];
                        if (!$callOk) {
                            $step['error'] = 'Tool returned isError=true or empty content.';
                        }
                        $steps[] = $step;
                    } catch (\Throwable $e) {
                        $steps[] = [
                            'name' => 'tools/call:' . $toolName,
                            'ok' => false,
                            'duration_ms' => self::elapsedMs($stepStart),
                            'detail' => sprintf("MCP tools/call '%s' failed.", $toolName),
                            'error' => self::redactSecrets($e->getMessage(), $secrets),
                        ];
                    }
                }
            }
        } catch (\Throwable $e) {
            $steps[] = [
                'name' => 'mock_server',
                'ok' => false,
                'duration_ms' => self::elapsedMs($totalStart),
                'detail' => 'Failed to start ephemeral loopback MCP mock server.',
                'error' => self::redactSecrets($e->getMessage(), $secrets),
            ];
        } finally {
            if ($mockServer !== null) {
                self::stopMockLoopbackServer($mockServer);
            }
        }

        $totalDurationMs = self::elapsedMs($totalStart);
        $overallOk = $steps !== [] && self::allStepsOk($steps) && $missingTools === [];
        $report = [
            'ok' => $overallOk,
            'mode' => $isMock ? 'mock' : 'live',
            'endpoint' => $endpoint,
            'protocol_version' => $protocolVersion,
            'tool_count' => $toolCount,
            'expected_tool_count' => count(self::CANONICAL_MCP_TOOLS),
            'missing_tools' => $missingTools,
            'steps' => $steps,
            'total_duration_ms' => $totalDurationMs,
        ];

        if ($isJson) {
            $writeOut(self::encodeJson($report));
        } else {
            $writeOut(sprintf('dos-law-check mcp-test (%s) -> %s', $report['mode'], $report['endpoint']));
            $writeOut(sprintf(
                '  Protocol: %s | Tools: %d/%d',
                $protocolVersion ?? 'n/a',
                $toolCount,
                count(self::CANONICAL_MCP_TOOLS)
            ));
            $writeOut('');
            $passedCount = 0;
            foreach ($steps as $step) {
                if ($step['ok']) {
                    $passedCount++;
                }
                $badge = $step['ok'] ? 'PASS' : 'FAIL';
                $writeOut(sprintf('  [%s] %s (%d ms) — %s', $badge, $step['name'], $step['duration_ms'], $step['detail']));
                if (isset($step['error']) && $step['error'] !== '') {
                    $writeOut('         Error: ' . $step['error']);
                }
            }
            $writeOut('');
            $writeOut(sprintf(
                'Result: %s (%d/%d steps passed in %d ms)',
                $overallOk ? 'PASS' : 'FAIL',
                $passedCount,
                count($steps),
                $totalDurationMs
            ));
        }

        return $overallOk ? 0 : 1;
    }

    // =========================================================================
    // Subcommand: templates
    // =========================================================================

    private static function templatesHelpText(): string
    {
        return <<<'TEXT'
dos-law-check templates — Search, inspect, export .docx, and offline-validate Vietnamese Official Legal & Curated Contract Templates

Usage:
  dos-law-check templates [query] [--query TEXT] [--source-type all|curated_contract|procedure|appendix] [--status all|valid|amended|expired] [--domain TEXT] [--as-of YYYY-MM-DD] [--page N] [--limit N] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
  dos-law-check templates --id <proc:...|app:...|curated:...> [--as-of YYYY-MM-DD] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
  dos-law-check templates --docx <curated:slug> [--out PATH] [--force] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]
  dos-law-check templates --validate-id <id> [--json]
  dos-law-check templates --check-url <url> [--json]

Offline Validators (zero network, no API key required):
  --validate-id <id>   Validate template ID (proc:..., app:..., curated:<slug>; exit 0 valid, 1 invalid)
  --check-url <url>    Verify HTTPS official Vietnamese gov URL (*.gov.vn, vbpl.vn, quochoi.vn; exit 0 safe, 1 rejected)

Security:
  --base-url enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
  --docx verifies PKZIP/OOXML magic bytes (PK\x03\x04), sanitizes server filenames, refuses symlinks/directories, and requires --force to overwrite existing files.
TEXT;
    }

    /**
     * @param list<string> $args
     * @param resource $out
     * @param resource $err
     * @param callable(string): ?string $getEnv
     */
    private static function runTemplates(array $args, mixed $out, mixed $err, callable $getEnv): int
    {
        $boolFlags = ['force', 'json'];
        $allowedFlags = [
            'query',
            'id',
            'docx',
            'out',
            'force',
            'source-type',
            'status',
            'domain',
            'as-of',
            'page',
            'limit',
            'validate-id',
            'check-url',
            'base-url',
            'api-key',
            'api-key-env',
            'json',
        ];

        $parsed = self::parseArgs($args, $boolFlags);
        if ($parsed['help']) {
            self::writeRaw($out, self::templatesHelpText() . "\n");
            return 0;
        }

        $secrets = self::collectSecrets($parsed, $getEnv);
        $writeOut = static function (string $line) use ($out, $secrets): void {
            self::writeRaw($out, self::redactSecrets($line, $secrets) . "\n");
        };
        $writeErr = static function (string $line) use ($err, $secrets): void {
            self::writeRaw($err, self::redactSecrets($line, $secrets) . "\n");
        };

        if (!self::validateParsedFlags('templates', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        $isJson = self::hasBoolFlag($parsed, 'json');
        $force = self::hasBoolFlag($parsed, 'force');

        $hasValidateId = array_key_exists('validate-id', $parsed['flags']);
        $hasCheckUrl = array_key_exists('check-url', $parsed['flags']);
        $hasId = array_key_exists('id', $parsed['flags']);
        $hasDocx = array_key_exists('docx', $parsed['flags']);

        $activeModes = [];
        if ($hasValidateId) {
            $activeModes[] = '--validate-id';
        }
        if ($hasCheckUrl) {
            $activeModes[] = '--check-url';
        }
        if ($hasId) {
            $activeModes[] = '--id';
        }
        if ($hasDocx) {
            $activeModes[] = '--docx';
        }

        if (count($activeModes) > 1) {
            $writeErr(sprintf('Error: %s are mutually exclusive; specify only one mode.', implode(' and ', $activeModes)));
            return 2;
        }

        // Offline validator: --validate-id
        if ($hasValidateId) {
            if ($parsed['positional'] !== []) {
                $writeErr(sprintf('Error: unexpected argument "%s" with --validate-id.', $parsed['positional'][0]));
                return 2;
            }
            foreach (array_keys($parsed['flags']) as $key) {
                if ($key !== 'validate-id' && $key !== 'json') {
                    $writeErr(sprintf('Error: --%s cannot be combined with --validate-id.', $key));
                    return 2;
                }
            }

            $rawId = $parsed['flags']['validate-id'];
            $valid = Uri::isValidTemplateId($rawId);
            $trimmed = trim($rawId);
            if ($valid) {
                $isCurated = Uri::isValidCuratedTemplateId($trimmed);
                $prefix = $isCurated ? 'curated' : (str_starts_with($trimmed, 'proc:') ? 'proc' : 'app');
                $sourceType = $isCurated
                    ? 'curated_contract'
                    : ($prefix === 'proc' ? 'procedure_attachment' : 'statutory_appendix');

                if ($isJson) {
                    $writeOut(self::encodeJson([
                        'valid' => true,
                        'id' => $trimmed,
                        'prefix' => $prefix,
                        'source_type' => $sourceType,
                        'is_curated' => $isCurated,
                    ]));
                } else {
                    $writeOut(sprintf('VALID template ID: %s (%s)', $trimmed, $sourceType));
                }
                return 0;
            }

            $reason = 'Template ID must match ^(?:(?:proc|app):[A-Za-z0-9][A-Za-z0-9._-]{0,190}|curated:[a-z0-9]+(?:-[a-z0-9]+)*)$ (length 5..200; curated: 9..128).';
            if ($isJson) {
                $writeOut(self::encodeJson([
                    'valid' => false,
                    'id' => $rawId,
                    'is_curated' => false,
                    'reason' => $reason,
                ]));
            } else {
                $writeOut(sprintf('INVALID template ID: "%s" — %s', $rawId, $reason));
            }
            return 1;
        }

        // Offline validator: --check-url
        if ($hasCheckUrl) {
            if ($parsed['positional'] !== []) {
                $writeErr(sprintf('Error: unexpected argument "%s" with --check-url.', $parsed['positional'][0]));
                return 2;
            }
            foreach (array_keys($parsed['flags']) as $key) {
                if ($key !== 'check-url' && $key !== 'json') {
                    $writeErr(sprintf('Error: --%s cannot be combined with --check-url.', $key));
                    return 2;
                }
            }

            $rawUrl = $parsed['flags']['check-url'];
            $normalized = Uri::sanitizeOfficialGovDownloadUrl($rawUrl);
            if ($normalized !== null) {
                $parsedUrl = parse_url($normalized);
                $host = is_array($parsedUrl) && isset($parsedUrl['host'])
                    ? strtolower((string) $parsedUrl['host'])
                    : '';
                if ($isJson) {
                    $writeOut(self::encodeJson([
                        'valid' => true,
                        'official' => true,
                        'url' => $rawUrl,
                        'normalized_url' => $normalized,
                        'hostname' => $host,
                    ]));
                } else {
                    $writeOut(sprintf('SAFE official government URL: %s (host: %s)', $normalized, $host));
                }
                return 0;
            }

            $urlReason = 'URL must use https:// with no embedded credentials, default port 443, no control chars/whitespace (<=2048 chars), and host matching *.gov.vn, vbpl.vn, or quochoi.vn.';
            if ($isJson) {
                $writeOut(self::encodeJson([
                    'valid' => false,
                    'official' => false,
                    'url' => $rawUrl,
                    'normalized_url' => null,
                    'reason' => $urlReason,
                ]));
            } else {
                $writeOut(sprintf('REJECTED URL: "%s" — %s', $rawUrl, $urlReason));
            }
            return 1;
        }

        // Binary DOCX export mode: --docx <curated:slug> [--out PATH] [--force]
        if ($hasDocx) {
            if ($parsed['positional'] !== []) {
                $writeErr(sprintf('Error: unexpected argument "%s" with --docx.', $parsed['positional'][0]));
                return 2;
            }
            foreach (['query', 'source-type', 'status', 'domain', 'as-of', 'page', 'limit'] as $disallowed) {
                if (array_key_exists($disallowed, $parsed['flags'])) {
                    $writeErr(sprintf('Error: --%s cannot be combined with --docx.', $disallowed));
                    return 2;
                }
            }

            $rawDocxId = $parsed['flags']['docx'];
            if (!Uri::isValidCuratedTemplateId($rawDocxId)) {
                $writeErr(sprintf(
                    'Error: invalid --docx "%s". Expected a curated template ID matching ^curated:[a-z0-9]+(?:-[a-z0-9]+)*$ (length 9..128).',
                    $rawDocxId
                ));
                return 2;
            }

            $cleanId = trim($rawDocxId);
            $outPath = self::getFlag($parsed, 'out');
            if ($outPath !== null) {
                $pathCheck = self::validateOutPath($outPath, $force);
                if (!$pathCheck['ok']) {
                    $writeErr($pathCheck['error']);
                    return 1;
                }
                $outPath = $pathCheck['path'];
            }

            $clientRes = self::createRestClient($parsed, $getEnv);
            if (!$clientRes['ok']) {
                $writeErr($clientRes['error']);
                return $clientRes['exit_code'];
            }

            try {
                /** @var DosLawClient $client */
                $client = $clientRes['client'];
                $download = $client->downloadTemplateDocx($cleanId);
                $data = (string) $download['data'];
                if (!str_starts_with($data, self::PKZIP_MAGIC)) {
                    $writeErr('Error: downloaded payload is not a valid OOXML .docx binary (missing PK\\x03\\x04 header).');
                    return 1;
                }

                $safeFilename = self::sanitizeDownloadFilename($download['filename'], $cleanId);
                $bytes = strlen($data);

                if ($outPath !== null) {
                    $writeCheck = self::writeBinaryFileSafely($outPath, $data, $force);
                    if (!$writeCheck['ok']) {
                        $writeErr($writeCheck['error']);
                        return 1;
                    }
                    if ($isJson) {
                        $payload = [
                            'ok' => true,
                            'id' => $cleanId,
                            'out' => $outPath,
                            'bytes' => $bytes,
                            'content_type' => $download['content_type'],
                            'content_disposition' => $download['content_disposition'],
                            'filename' => $safeFilename,
                        ];
                        if ($download['request_id'] !== null) {
                            $payload['request_id'] = $download['request_id'];
                        }
                        $writeOut(self::encodeJson($payload));
                    } else {
                        $writeOut(sprintf(
                            'Downloaded DOCX template %s -> %s (%d bytes, %s, filename=%s)',
                            $cleanId,
                            $outPath,
                            $bytes,
                            $download['content_type'],
                            $safeFilename
                        ));
                    }
                    return 0;
                }

                if ($isJson) {
                    $payload = [
                        'ok' => true,
                        'id' => $cleanId,
                        'bytes' => $bytes,
                        'content_type' => $download['content_type'],
                        'content_disposition' => $download['content_disposition'],
                        'filename' => $safeFilename,
                    ];
                    if ($download['request_id'] !== null) {
                        $payload['request_id'] = $download['request_id'];
                    }
                    $writeOut(self::encodeJson($payload));
                } else {
                    $writeOut(sprintf(
                        'Downloaded DOCX template %s: %d bytes | Content-Type: %s | Filename: %s',
                        $cleanId,
                        $bytes,
                        $download['content_type'],
                        $safeFilename
                    ));
                }
                return 0;
            } catch (\Throwable $e) {
                $writeErr(self::formatCommandError('templates', $e));
                return 1;
            }
        }

        // Shared --as-of validation
        $asOfDate = null;
        $rawAsOf = self::getFlag($parsed, 'as-of');
        if ($rawAsOf !== null) {
            if (!self::isValidIsoDate($rawAsOf)) {
                $writeErr(sprintf('Error: --as-of must be a valid YYYY-MM-DD date (got "%s").', $rawAsOf));
                return 2;
            }
            $asOfDate = $rawAsOf;
        }

        // Detail mode: --id
        if ($hasId) {
            if ($parsed['positional'] !== []) {
                $writeErr(sprintf('Error: unexpected argument "%s" with --id.', $parsed['positional'][0]));
                return 2;
            }
            foreach (['query', 'source-type', 'status', 'domain', 'page', 'limit', 'out', 'force'] as $disallowed) {
                if (array_key_exists($disallowed, $parsed['flags'])) {
                    $writeErr(sprintf('Error: --%s cannot be combined with --id.', $disallowed));
                    return 2;
                }
            }

            $rawId = $parsed['flags']['id'];
            if (!Uri::isValidTemplateId($rawId)) {
                $writeErr(sprintf('Error: invalid --id "%s".', $rawId));
                return 2;
            }

            $clientRes = self::createRestClient($parsed, $getEnv);
            if (!$clientRes['ok']) {
                $writeErr($clientRes['error']);
                return $clientRes['exit_code'];
            }

            try {
                /** @var DosLawClient $client */
                $client = $clientRes['client'];
                $options = $asOfDate !== null ? ['as_of_date' => $asOfDate] : [];
                $detail = $client->getTemplateById(trim($rawId), $options);
                if ($isJson) {
                    $writeOut(self::encodeJson($detail));
                } else {
                    $writeOut(self::formatTemplateDetail($detail));
                }
                return 0;
            } catch (\Throwable $e) {
                $writeErr(self::formatCommandError('templates', $e));
                return 1;
            }
        }

        if (array_key_exists('out', $parsed['flags'])) {
            $writeErr('Error: --out can only be used with --docx.');
            return 2;
        }
        if (array_key_exists('force', $parsed['flags'])) {
            $writeErr('Error: --force can only be used with --docx.');
            return 2;
        }

        // List/search mode
        if (count($parsed['positional']) > 1) {
            $writeErr(sprintf('Error: unexpected argument "%s" for templates.', $parsed['positional'][1]));
            return 2;
        }

        $posQuery = $parsed['positional'][0] ?? null;
        $flagQuery = self::getFlag($parsed, 'query');
        if ($posQuery !== null && $flagQuery !== null) {
            $writeErr('Error: pass the templates query either positionally or via --query, not both.');
            return 2;
        }

        $req = [];
        if ($asOfDate !== null) {
            $req['as_of_date'] = $asOfDate;
        }

        $combinedQuery = $posQuery ?? $flagQuery;
        if ($combinedQuery !== null) {
            $trimmedQuery = trim($combinedQuery);
            if ($trimmedQuery !== '') {
                if (self::utf8Length($trimmedQuery) > 200) {
                    $writeErr('Error: templates query must be at most 200 characters.');
                    return 2;
                }
                $req['q'] = $trimmedQuery;
            }
        }

        $rawSourceType = self::getFlag($parsed, 'source-type');
        if ($rawSourceType !== null) {
            if (!in_array($rawSourceType, Constants::TEMPLATE_SOURCE_FILTERS, true)) {
                $writeErr('Error: --source-type must be one of: ' . implode(', ', Constants::TEMPLATE_SOURCE_FILTERS) . '.');
                return 2;
            }
            $req['source_type'] = $rawSourceType;
        }

        $rawStatus = self::getFlag($parsed, 'status');
        if ($rawStatus !== null) {
            if (!in_array($rawStatus, Constants::TEMPLATE_STATUS_FILTERS, true)) {
                $writeErr('Error: --status must be one of: ' . implode(', ', Constants::TEMPLATE_STATUS_FILTERS) . '.');
                return 2;
            }
            $req['status'] = $rawStatus;
        }

        $rawDomain = self::getFlag($parsed, 'domain');
        if ($rawDomain !== null) {
            $cleanDomain = trim($rawDomain);
            $domainLen = self::utf8Length($cleanDomain);
            if ($domainLen === 0 || $domainLen > 160) {
                $writeErr('Error: --domain must be between 1 and 160 characters.');
                return 2;
            }
            $req['domain'] = $cleanDomain;
        }

        $rawPage = self::getFlag($parsed, 'page');
        if ($rawPage !== null) {
            $page = self::parseIntInRange($rawPage, 1, 1000);
            if ($page === null) {
                $writeErr('Error: --page must be an integer between 1 and 1000.');
                return 2;
            }
            $req['page'] = $page;
        }

        $rawLimit = self::getFlag($parsed, 'limit');
        if ($rawLimit !== null) {
            $limit = self::parseIntInRange($rawLimit, 1, 100);
            if ($limit === null) {
                $writeErr('Error: --limit must be an integer between 1 and 100.');
                return 2;
            }
            $req['limit'] = $limit;
        }

        $clientRes = self::createRestClient($parsed, $getEnv);
        if (!$clientRes['ok']) {
            $writeErr($clientRes['error']);
            return $clientRes['exit_code'];
        }

        try {
            /** @var DosLawClient $client */
            $client = $clientRes['client'];
            $list = $client->listTemplates($req);
            if ($isJson) {
                $writeOut(self::encodeJson($list));
            } else {
                $writeOut(self::formatTemplatesList($list));
            }
            return 0;
        } catch (\Throwable $e) {
            $writeErr(self::formatCommandError('templates', $e));
            return 1;
        }
    }

    // =========================================================================
    // Subcommand: catalog
    // =========================================================================

    private static function catalogHelpText(): string
    {
        $maxLen = Constants::CATALOG_QUERY_MAX_LENGTH;
        return <<<TEXT
dos-law-check catalog — Browse and search the Vietnamese Legal Catalog (/v1/law/catalog)

Usage:
  dos-law-check catalog [query] [--q TEXT] [--query TEXT] [--domain SLUG] [--doc-type TYPE] [--scope central|provincial|all] [--province CODE_OR_NAME] [--as-of YYYY-MM-DD] [--status effective|amended|expired|not_yet_effective] [--issuer TEXT] [--year YYYY] [--sort issued_desc|effective_desc|doc_number_asc] [--page N] [--offset N] [--limit N] [--base-url URL] [--api-key KEY] [--api-key-env VAR] [--json]

Notes:
  [query], --q, and --query are trimmed and capped at {$maxLen} characters.
  Conflicting query values or queries > {$maxLen} characters fail before any HTTP call with exit code 2.
  When the response has degraded=true, a warning is emitted to stderr (and shown in human output while --json stdout stays pure JSON).
TEXT;
    }

    /**
     * @param list<string> $args
     * @param resource $out
     * @param resource $err
     * @param callable(string): ?string $getEnv
     */
    private static function runCatalog(array $args, mixed $out, mixed $err, callable $getEnv): int
    {
        $boolFlags = ['json'];
        $allowedFlags = [
            'q',
            'query',
            'domain',
            'doc-type',
            'scope',
            'province',
            'as-of',
            'status',
            'issuer',
            'year',
            'sort',
            'page',
            'offset',
            'limit',
            'base-url',
            'api-key',
            'api-key-env',
            'json',
        ];

        $parsed = self::parseArgs($args, $boolFlags);
        if ($parsed['help']) {
            self::writeRaw($out, self::catalogHelpText() . "\n");
            return 0;
        }

        $secrets = self::collectSecrets($parsed, $getEnv);
        $writeOut = static function (string $line) use ($out, $secrets): void {
            self::writeRaw($out, self::redactSecrets($line, $secrets) . "\n");
        };
        $writeErr = static function (string $line) use ($err, $secrets): void {
            self::writeRaw($err, self::redactSecrets($line, $secrets) . "\n");
        };

        if (!self::validateParsedFlags('catalog', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        $isJson = self::hasBoolFlag($parsed, 'json');

        if (count($parsed['positional']) > 1) {
            $writeErr(sprintf(
                'Error: unexpected argument "%s" for catalog (quote multi-word queries, e.g. dos-law-check catalog "hóa đơn điện tử").',
                $parsed['positional'][1]
            ));
            return 2;
        }

        // Pre-HTTP q validation (exit code 2 on conflicting values or length > 160)
        $suppliedQueries = [];
        if (count($parsed['positional']) === 1) {
            $suppliedQueries[] = $parsed['positional'][0];
        }
        if (isset($parsed['flag_values']['q'])) {
            foreach ($parsed['flag_values']['q'] as $v) {
                $suppliedQueries[] = $v;
            }
        }
        if (isset($parsed['flag_values']['query'])) {
            foreach ($parsed['flag_values']['query'] as $v) {
                $suppliedQueries[] = $v;
            }
        }

        $req = [];
        if ($suppliedQueries !== []) {
            $distinct = [];
            foreach ($suppliedQueries as $qVal) {
                $distinct[trim($qVal)] = true;
            }
            if (count($distinct) > 1) {
                $writeErr('Error: conflicting catalog query values supplied; pass only one of [query], --q, or --query.');
                return 2;
            }

            $queryText = (string) array_key_first($distinct);
            $qLen = self::utf8Length($queryText);
            if ($qLen > Constants::CATALOG_QUERY_MAX_LENGTH) {
                $writeErr(sprintf(
                    'Error: catalog query must be at most %d characters (got %d).',
                    Constants::CATALOG_QUERY_MAX_LENGTH,
                    $qLen
                ));
                return 2;
            }
            if ($qLen > 0) {
                $req['q'] = $queryText;
            }
        }

        $rawDomain = self::getFlag($parsed, 'domain');
        if ($rawDomain !== null) {
            $trimmed = trim($rawDomain);
            if ($trimmed === '') {
                $writeErr('Error: --domain requires a non-empty value.');
                return 2;
            }
            $req['domain'] = $trimmed;
        }

        $rawDocType = self::getFlag($parsed, 'doc-type');
        if ($rawDocType !== null) {
            if (!in_array($rawDocType, Constants::CATALOG_DOC_TYPE_INPUTS, true)) {
                $writeErr(sprintf('Error: invalid --doc-type "%s".', $rawDocType));
                return 2;
            }
            $req['doc_type'] = $rawDocType;
        }

        $rawScope = self::getFlag($parsed, 'scope');
        if ($rawScope !== null) {
            if (!in_array($rawScope, Constants::JURISDICTION_SCOPES, true)) {
                $writeErr('Error: --scope must be one of: central, provincial, all.');
                return 2;
            }
            $req['scope'] = $rawScope;
        }

        $rawProvince = self::getFlag($parsed, 'province');
        if ($rawProvince !== null) {
            $trimmed = trim($rawProvince);
            $len = self::utf8Length($trimmed);
            if ($len === 0 || $len > 120) {
                $writeErr('Error: --province must be between 1 and 120 characters.');
                return 2;
            }
            $req['province'] = $trimmed;
        }

        if (($req['scope'] ?? null) === 'central' && isset($req['province'])) {
            $writeErr('Error: --scope central cannot be combined with --province.');
            return 2;
        }

        $rawAsOf = self::getFlag($parsed, 'as-of');
        if ($rawAsOf !== null) {
            if (!self::isValidIsoDate($rawAsOf)) {
                $writeErr(sprintf('Error: --as-of must be a valid YYYY-MM-DD date (got "%s").', $rawAsOf));
                return 2;
            }
            $req['as_of_date'] = $rawAsOf;
        }

        $rawStatus = self::getFlag($parsed, 'status');
        if ($rawStatus !== null) {
            if (!in_array($rawStatus, Constants::EFFECTIVENESS_STATUSES, true)) {
                $writeErr('Error: --status must be one of: effective, amended, expired, not_yet_effective.');
                return 2;
            }
            $req['status'] = $rawStatus;
        }

        $rawIssuer = self::getFlag($parsed, 'issuer');
        if ($rawIssuer !== null) {
            $trimmed = trim($rawIssuer);
            $len = self::utf8Length($trimmed);
            if ($len === 0 || $len > 120) {
                $writeErr('Error: --issuer must be between 1 and 120 characters.');
                return 2;
            }
            $req['issuer'] = $trimmed;
        }

        $rawYear = self::getFlag($parsed, 'year');
        if ($rawYear !== null) {
            $year = self::parseIntInRange($rawYear, 1945, 2100);
            if ($year === null) {
                $writeErr('Error: --year must be an integer between 1945 and 2100.');
                return 2;
            }
            $req['year'] = $year;
        }

        $rawSort = self::getFlag($parsed, 'sort');
        if ($rawSort !== null) {
            if (!in_array($rawSort, Constants::BROWSE_CATALOG_SORTS, true)) {
                $writeErr('Error: --sort must be one of: issued_desc, effective_desc, doc_number_asc.');
                return 2;
            }
            $req['sort'] = $rawSort;
        }

        $rawLimit = self::getFlag($parsed, 'limit');
        if ($rawLimit !== null) {
            $limit = self::parseIntInRange($rawLimit, 1, 50);
            if ($limit === null) {
                $writeErr('Error: --limit must be an integer between 1 and 50.');
                return 2;
            }
            $req['limit'] = $limit;
        }

        $rawPage = self::getFlag($parsed, 'page');
        $rawOffset = self::getFlag($parsed, 'offset');
        if ($rawPage !== null && $rawOffset !== null) {
            $writeErr('Error: --page and --offset are mutually exclusive.');
            return 2;
        }
        if ($rawPage !== null) {
            $page = self::parseIntInRange($rawPage, 1, 500);
            if ($page === null) {
                $writeErr('Error: --page must be an integer between 1 and 500.');
                return 2;
            }
            $req['page'] = $page;
        } elseif ($rawOffset !== null) {
            $offset = self::parseIntInRange($rawOffset, 0, 24_950);
            if ($offset === null) {
                $writeErr('Error: --offset must be an integer between 0 and 24950.');
                return 2;
            }
            $effectiveLimit = (int) ($req['limit'] ?? 20);
            $computedPage = intdiv($offset, $effectiveLimit) + 1;
            if ($computedPage > 500) {
                $writeErr('Error: --offset exceeds maximum supported page (500).');
                return 2;
            }
            $req['page'] = $computedPage;
        }

        $clientRes = self::createRestClient($parsed, $getEnv);
        if (!$clientRes['ok']) {
            $writeErr($clientRes['error']);
            return $clientRes['exit_code'];
        }

        try {
            /** @var DosLawClient $client */
            $client = $clientRes['client'];
            $result = $client->browseCatalog($req);
            $isDegraded = ($result['degraded'] ?? false) === true;
            if ($isDegraded) {
                $writeErr(self::DEGRADED_WARNING_LINE);
            }

            if ($isJson) {
                $writeOut(self::encodeJson($result));
            } else {
                $writeOut(self::formatCatalogSummary($result));
            }
            return 0;
        } catch (\Throwable $e) {
            $writeErr(self::formatCommandError('catalog', $e));
            return 1;
        }
    }

    // =========================================================================
    // Subcommand: hs
    // =========================================================================

    private const HS_MOCK_AS_OF = '2026-12-21';
    private const HS_MOCK_UPDATED_AT = '2026-12-20T00:00:00.000Z';

    private static function hsHelpText(): string
    {
        $regimes = implode(', ', Constants::HS_TARIFF_REGIMES);
        return <<<TEXT
dos-law-check hs — Search/inspect Vietnam HS codes & tariff rates, calculate landed tax, and normalize HS codes offline (/v1/law/hs-codes)

Usage:
  dos-law-check hs --normalize <raw_code> [--json]
  dos-law-check hs search [query] [--query <text>] [--chapter <01-97>] [--level <2|4|6|8>] [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--page <n>] [--limit <n>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check hs detail <code> [--regime <MFN|EVFTA|...>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]
  dos-law-check hs calc <code> --cif <amount> [--currency <VND|USD>] [--exchange-rate <vnd>] [--regime <MFN|EVFTA|...>] [--vat <pct>] [--sct <pct>] [--as-of <YYYY-MM-DD>] [--mock] [--base-url https://api.dos.ai/v1/law] [--api-key <key>] [--api-key-env DOS_API_KEY] [--json]

Offline Modes (zero network, no API key required):
  --normalize <raw_code>   Validate & normalize a raw HS code to canonical 2/4/6/8 ASCII digits (exit 0 valid, 1 invalid)
  --mock                   Return deterministic offline fixtures for search, detail, or calc

Regimes:
  {$regimes}

Security:
  --base-url enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).
TEXT;
    }

    public static function formatHsCodeDigits(string $code): string
    {
        $len = strlen($code);
        if ($len === 4) {
            return substr($code, 0, 2) . '.' . substr($code, 2, 2);
        }
        if ($len === 6) {
            return substr($code, 0, 4) . '.' . substr($code, 4, 2);
        }
        if ($len === 8) {
            return substr($code, 0, 4) . '.' . substr($code, 4, 2) . '.' . substr($code, 6, 2);
        }
        return $code;
    }

    /**
     * @param list<string> $args
     * @param resource $out
     * @param resource $err
     * @param callable(string): ?string $getEnv
     */
    private static function runHs(array $args, mixed $out, mixed $err, callable $getEnv): int
    {
        $boolFlags = ['json', 'mock'];
        $parsed = self::parseArgs($args, $boolFlags);

        if ($parsed['help']) {
            self::writeRaw($out, self::hsHelpText() . "\n");
            return 0;
        }

        $secrets = self::collectSecrets($parsed, $getEnv);
        $writeOut = static function (string $line) use ($out, $secrets): void {
            self::writeRaw($out, self::redactSecrets($line, $secrets) . "\n");
        };
        $writeErr = static function (string $line) use ($err, $secrets): void {
            self::writeRaw($err, self::redactSecrets($line, $secrets) . "\n");
        };

        // Offline --normalize mode
        $hasNormalize = array_key_exists('normalize', $parsed['flags'])
            || in_array('normalize', $parsed['missing_values'], true);
        if ($hasNormalize) {
            if ($parsed['positional'] !== []) {
                $writeErr(sprintf(
                    'Error: --normalize cannot be combined with subcommand "%s".',
                    $parsed['positional'][0]
                ));
                return 2;
            }
            if (!self::validateParsedFlags('hs --normalize', $parsed, ['normalize', 'json'], $writeErr)) {
                return 2;
            }
            $isJson = self::hasBoolFlag($parsed, 'json');
            $rawCode = (string) self::getFlag($parsed, 'normalize');
            $normalized = self::normalizeHsCodeStrict($rawCode);
            if ($normalized === null) {
                $reason = "HS code must contain 2, 4, 6, or 8 ASCII digits (optional '.' or ASCII space separators; no Unicode digits, letters, or '..').";
                if ($isJson) {
                    $writeOut(self::encodeJson([
                        'valid' => false,
                        'input' => $rawCode,
                        'code' => null,
                        'reason' => $reason,
                    ]));
                } else {
                    $writeErr(sprintf('Error: invalid HS code "%s". %s', $rawCode, $reason));
                }
                return 1;
            }

            if ($isJson) {
                $writeOut(self::encodeJson([
                    'valid' => true,
                    'input' => $rawCode,
                    'code' => $normalized,
                    'code_formatted' => self::formatHsCodeDigits($normalized),
                    'level' => strlen($normalized),
                    'chapter' => substr($normalized, 0, 2),
                ]));
            } else {
                $writeOut($normalized);
            }
            return 0;
        }

        if ($parsed['positional'] === []) {
            if (
                $parsed['flags'] !== []
                || $parsed['missing_values'] !== []
                || $parsed['invalid_booleans'] !== []
                || $parsed['unknown_short'] !== []
            ) {
                $writeErr('Error: hs requires a subcommand (search, detail, calc) or --normalize <raw_code>.');
                return 2;
            }
            self::writeRaw($out, self::hsHelpText() . "\n");
            return 0;
        }

        $subcommand = $parsed['positional'][0];

        if ($subcommand === 'search') {
            return self::runHsSearch($parsed, $writeOut, $writeErr, $getEnv);
        }
        if ($subcommand === 'detail') {
            return self::runHsDetail($parsed, $writeOut, $writeErr, $getEnv);
        }
        if ($subcommand === 'calc') {
            return self::runHsCalc($parsed, $writeOut, $writeErr, $getEnv);
        }

        $writeErr(sprintf(
            'Error: unknown hs subcommand "%s". Expected search, detail, calc, or --normalize <raw_code>.',
            $subcommand
        ));
        return 2;
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): void $writeOut
     * @param callable(string): void $writeErr
     * @param callable(string): ?string $getEnv
     */
    private static function runHsSearch(array $parsed, callable $writeOut, callable $writeErr, callable $getEnv): int
    {
        $allowedFlags = [
            'q',
            'query',
            'chapter',
            'level',
            'regime',
            'as-of',
            'page',
            'limit',
            'mock',
            'json',
            'base-url',
            'api-key',
            'api-key-env',
        ];
        if (!self::validateParsedFlags('hs search', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        $isJson = self::hasBoolFlag($parsed, 'json');
        $isMock = self::hasBoolFlag($parsed, 'mock');

        if (count($parsed['positional']) > 2) {
            $writeErr(sprintf('Error: unexpected argument "%s" for hs search.', $parsed['positional'][2]));
            return 2;
        }

        $posQuery = $parsed['positional'][1] ?? null;
        $flagQuery = self::getFlag($parsed, 'query');
        $flagQ = self::getFlag($parsed, 'q');
        $suppliedCount = ($posQuery !== null ? 1 : 0) + ($flagQuery !== null ? 1 : 0) + ($flagQ !== null ? 1 : 0);
        if ($suppliedCount > 1) {
            $writeErr('Error: specify search query either positionally or with --query/--q, not both.');
            return 2;
        }

        $params = [];
        $rawQuery = $posQuery ?? $flagQuery ?? $flagQ;
        if ($rawQuery !== null) {
            $trimmed = trim($rawQuery);
            $qLen = self::utf8Length($trimmed);
            if ($qLen < 1 || $qLen > 200) {
                $writeErr('Error: search query must be between 1 and 200 non-whitespace characters.');
                return 2;
            }
            $params['q'] = $trimmed;
        }

        $rawChapter = self::getFlag($parsed, 'chapter');
        if ($rawChapter !== null) {
            $trimmedChapter = trim($rawChapter);
            if (!Uri::isValidHsChapter($trimmedChapter)) {
                $writeErr('Error: --chapter must be a 2-digit ASCII HS chapter (00..99).');
                return 2;
            }
            $params['chapter'] = $trimmedChapter;
        }

        $rawLevel = self::getFlag($parsed, 'level');
        if ($rawLevel !== null) {
            $level = self::parseIntInRange($rawLevel, 2, 8);
            if ($level === null || !in_array($level, Constants::HS_CODE_LEVELS, true)) {
                $writeErr('Error: --level must be one of ' . implode(', ', Constants::HS_CODE_LEVELS) . '.');
                return 2;
            }
            $params['level'] = $level;
        }

        $rawRegime = self::getFlag($parsed, 'regime');
        if ($rawRegime !== null) {
            if (!in_array($rawRegime, Constants::HS_TARIFF_REGIMES, true)) {
                $writeErr(sprintf(
                    'Error: invalid --regime "%s". Expected one of: %s.',
                    $rawRegime,
                    implode(', ', Constants::HS_TARIFF_REGIMES)
                ));
                return 2;
            }
            $params['regime'] = $rawRegime;
        }

        $rawAsOf = self::getFlag($parsed, 'as-of');
        if ($rawAsOf !== null) {
            if (!self::isValidIsoDate($rawAsOf)) {
                $writeErr('Error: --as-of must be a valid ISO date (YYYY-MM-DD).');
                return 2;
            }
            $params['as_of'] = $rawAsOf;
        }

        $rawPage = self::getFlag($parsed, 'page');
        if ($rawPage !== null) {
            $page = self::parseIntInRange($rawPage, 1, 200);
            if ($page === null) {
                $writeErr('Error: --page must be an integer between 1 and 200.');
                return 2;
            }
            $params['page'] = $page;
        }

        $rawLimit = self::getFlag($parsed, 'limit');
        if ($rawLimit !== null) {
            $limit = self::parseIntInRange($rawLimit, 1, 50);
            if ($limit === null) {
                $writeErr('Error: --limit must be an integer between 1 and 50.');
                return 2;
            }
            $params['limit'] = $limit;
        }

        if ($isMock) {
            $mockResult = self::buildMockHsSearchResponse($params);
            $writeOut($isJson ? self::encodeJson($mockResult) : self::formatHsSearchSummary($mockResult));
            return 0;
        }

        $clientRes = self::createRestClient($parsed, $getEnv);
        if (!$clientRes['ok']) {
            $writeErr($clientRes['error']);
            return $clientRes['exit_code'];
        }

        try {
            /** @var DosLawClient $client */
            $client = $clientRes['client'];
            $result = $client->searchHsCodes($params);
            $writeOut($isJson ? self::encodeJson($result) : self::formatHsSearchSummary($result));
            return 0;
        } catch (\Throwable $e) {
            $writeErr(self::formatCommandError('hs search', $e));
            return 1;
        }
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): void $writeOut
     * @param callable(string): void $writeErr
     * @param callable(string): ?string $getEnv
     */
    private static function runHsDetail(array $parsed, callable $writeOut, callable $writeErr, callable $getEnv): int
    {
        $allowedFlags = [
            'regime',
            'as-of',
            'mock',
            'json',
            'base-url',
            'api-key',
            'api-key-env',
        ];
        if (!self::validateParsedFlags('hs detail', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        $isJson = self::hasBoolFlag($parsed, 'json');
        $isMock = self::hasBoolFlag($parsed, 'mock');

        $rawCode = $parsed['positional'][1] ?? null;
        if ($rawCode === null) {
            $writeErr('Error: hs detail requires a <code> argument (e.g., 8471.30.20).');
            return 2;
        }
        if (count($parsed['positional']) > 2) {
            $writeErr(sprintf('Error: unexpected argument "%s" for hs detail.', $parsed['positional'][2]));
            return 2;
        }

        $normalizedCode = self::normalizeHsCodeStrict($rawCode);
        if ($normalizedCode === null) {
            $writeErr(sprintf(
                'Error: invalid HS code "%s". Expected 2, 4, 6, or 8 ASCII digits (optional \'.\' or ASCII space separators).',
                $rawCode
            ));
            return 2;
        }

        $options = [];
        $rawRegime = self::getFlag($parsed, 'regime');
        if ($rawRegime !== null) {
            if (!in_array($rawRegime, Constants::HS_TARIFF_REGIMES, true)) {
                $writeErr(sprintf(
                    'Error: invalid --regime "%s". Expected one of: %s.',
                    $rawRegime,
                    implode(', ', Constants::HS_TARIFF_REGIMES)
                ));
                return 2;
            }
            $options['regime'] = $rawRegime;
        }

        $rawAsOf = self::getFlag($parsed, 'as-of');
        if ($rawAsOf !== null) {
            if (!self::isValidIsoDate($rawAsOf)) {
                $writeErr('Error: --as-of must be a valid ISO date (YYYY-MM-DD).');
                return 2;
            }
            $options['as_of'] = $rawAsOf;
        }

        if ($isMock) {
            $mockDetail = self::buildMockHsDetailResponse($normalizedCode, $options);
            $writeOut($isJson ? self::encodeJson($mockDetail) : self::formatHsDetailSummary($mockDetail));
            return 0;
        }

        $clientRes = self::createRestClient($parsed, $getEnv);
        if (!$clientRes['ok']) {
            $writeErr($clientRes['error']);
            return $clientRes['exit_code'];
        }

        try {
            /** @var DosLawClient $client */
            $client = $clientRes['client'];
            $detail = $client->getHsCodeDetail($normalizedCode, $options);
            $writeOut($isJson ? self::encodeJson($detail) : self::formatHsDetailSummary($detail));
            return 0;
        } catch (\Throwable $e) {
            $writeErr(self::formatCommandError('hs detail', $e));
            return 1;
        }
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): void $writeOut
     * @param callable(string): void $writeErr
     * @param callable(string): ?string $getEnv
     */
    private static function runHsCalc(array $parsed, callable $writeOut, callable $writeErr, callable $getEnv): int
    {
        $allowedFlags = [
            'cif',
            'currency',
            'exchange-rate',
            'regime',
            'vat',
            'sct',
            'as-of',
            'mock',
            'json',
            'base-url',
            'api-key',
            'api-key-env',
        ];
        if (!self::validateParsedFlags('hs calc', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        $isJson = self::hasBoolFlag($parsed, 'json');
        $isMock = self::hasBoolFlag($parsed, 'mock');

        $rawCode = $parsed['positional'][1] ?? null;
        if ($rawCode === null) {
            $writeErr('Error: hs calc requires a <code> argument (e.g., 8471.30.20).');
            return 2;
        }
        if (count($parsed['positional']) > 2) {
            $writeErr(sprintf('Error: unexpected argument "%s" for hs calc.', $parsed['positional'][2]));
            return 2;
        }

        $normalizedCode = self::normalizeHsCodeStrict($rawCode);
        if ($normalizedCode === null) {
            $writeErr(sprintf(
                'Error: invalid HS code "%s". Expected 2, 4, 6, or 8 ASCII digits (optional \'.\' or ASCII space separators).',
                $rawCode
            ));
            return 2;
        }

        $rawCif = self::getFlag($parsed, 'cif');
        if ($rawCif === null) {
            $writeErr('Error: hs calc requires --cif <amount>.');
            return 2;
        }
        $cifValue = self::parseFiniteNumber($rawCif);
        if ($cifValue === null || $cifValue <= 0.0 || $cifValue > 1e15) {
            $writeErr('Error: --cif must be a finite positive number less than or equal to 1e15.');
            return 2;
        }

        $currency = 'VND';
        $rawCurrency = self::getFlag($parsed, 'currency');
        if ($rawCurrency !== null) {
            if (!in_array($rawCurrency, Constants::HS_TARIFF_CURRENCIES, true)) {
                $writeErr(sprintf(
                    'Error: invalid --currency "%s". Expected one of: %s.',
                    $rawCurrency,
                    implode(', ', Constants::HS_TARIFF_CURRENCIES)
                ));
                return 2;
            }
            $currency = $rawCurrency;
        }

        $exchangeRateVnd = null;
        $rawRate = self::getFlag($parsed, 'exchange-rate');
        if ($rawRate !== null) {
            $parsedRate = self::parseFiniteNumber($rawRate);
            if ($parsedRate === null || $parsedRate <= 0.0 || $parsedRate > 1e9) {
                $writeErr('Error: --exchange-rate must be a finite positive number less than or equal to 1e9.');
                return 2;
            }
            $exchangeRateVnd = $parsedRate;
        }

        if ($currency === 'USD' && $exchangeRateVnd === null) {
            $writeErr("Error: --exchange-rate is required when --currency is 'USD'.");
            return 2;
        }

        $regime = 'MFN';
        $rawRegime = self::getFlag($parsed, 'regime');
        if ($rawRegime !== null) {
            if (!in_array($rawRegime, Constants::HS_TARIFF_REGIMES, true)) {
                $writeErr(sprintf(
                    'Error: invalid --regime "%s". Expected one of: %s.',
                    $rawRegime,
                    implode(', ', Constants::HS_TARIFF_REGIMES)
                ));
                return 2;
            }
            $regime = $rawRegime;
        }

        $vatRatePct = null;
        $rawVat = self::getFlag($parsed, 'vat');
        if ($rawVat !== null) {
            $parsedVat = self::parseFiniteNumber($rawVat);
            if ($parsedVat === null || $parsedVat < 0.0 || $parsedVat > 100.0) {
                $writeErr('Error: --vat must be a finite number between 0 and 100.');
                return 2;
            }
            $vatRatePct = $parsedVat;
        }

        $sctRatePct = null;
        $rawSct = self::getFlag($parsed, 'sct');
        if ($rawSct !== null) {
            $parsedSct = self::parseFiniteNumber($rawSct);
            if ($parsedSct === null || $parsedSct < 0.0 || $parsedSct > 500.0) {
                $writeErr('Error: --sct must be a finite number between 0 and 500.');
                return 2;
            }
            $sctRatePct = $parsedSct;
        }

        $asOf = null;
        $rawAsOf = self::getFlag($parsed, 'as-of');
        if ($rawAsOf !== null) {
            if (!self::isValidIsoDate($rawAsOf)) {
                $writeErr('Error: --as-of must be a valid ISO date (YYYY-MM-DD).');
                return 2;
            }
            $asOf = $rawAsOf;
        }

        $payload = [
            'hs_code' => $normalizedCode,
            'cif_value' => $cifValue,
            'currency' => $currency,
            'regime' => $regime,
        ];
        if ($exchangeRateVnd !== null) {
            $payload['exchange_rate_vnd'] = $exchangeRateVnd;
        }
        if ($vatRatePct !== null) {
            $payload['vat_rate_pct'] = $vatRatePct;
        }
        if ($sctRatePct !== null) {
            $payload['sct_rate_pct'] = $sctRatePct;
        }
        if ($asOf !== null) {
            $payload['as_of'] = $asOf;
        }

        if ($isMock) {
            $mockCalc = self::buildMockHsCalcResponse($payload);
            $writeOut($isJson ? self::encodeJson($mockCalc) : self::formatHsCalcSummary($mockCalc));
            return 0;
        }

        $clientRes = self::createRestClient($parsed, $getEnv);
        if (!$clientRes['ok']) {
            $writeErr($clientRes['error']);
            return $clientRes['exit_code'];
        }

        try {
            /** @var DosLawClient $client */
            $client = $clientRes['client'];
            $response = $client->calculateHsTariff($payload);
            $writeOut($isJson ? self::encodeJson($response) : self::formatHsCalcSummary($response));
            return 0;
        } catch (\Throwable $e) {
            $writeErr(self::formatCommandError('hs calc', $e));
            return 1;
        }
    }

    private static function normalizeHsCodeStrict(string $raw): ?string
    {
        if (preg_match('/[\x00-\x1F\x7F]/', $raw) === 1) {
            return null;
        }
        return Uri::normalizeHsCodeInput($raw);
    }

    private static function utf8Lower(string $text): string
    {
        return function_exists('mb_strtolower')
            ? mb_strtolower($text, 'UTF-8')
            : strtolower($text);
    }

    private static function roundSafeNumber(float $value): int|float
    {
        $rounded = round($value);
        if (is_finite($rounded) && $rounded >= -9007199254740992.0 && $rounded <= 9007199254740992.0) {
            return (int) $rounded;
        }
        return $rounded;
    }

    private static function parseFiniteNumber(string $raw): ?float
    {
        $trimmed = trim($raw);
        if ($trimmed === '' || preg_match('/\A[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?\z/', $trimmed) !== 1) {
            return null;
        }
        $val = (float) $trimmed;
        return is_finite($val) ? $val : null;
    }

    /**
     * @return list<array<string, mixed>>
     */
    private static function mockHsCatalog(): array
    {
        return [
            [
                'code' => '84713020',
                'code_formatted' => '8471.30.20',
                'parent_code' => '847130',
                'level' => 8,
                'chapter' => '84',
                'description_vi' => 'Máy tính xách tay kể cả notebook và subnotebook',
                'description_en' => 'Laptops including notebooks and subnotebooks',
                'unit_vi' => 'Cái/chiếc',
                'unit_en' => 'Unit',
                'source_doc_uri' => 'vn/nd/2023/26-2023-nd-cp',
                'source_url' => 'https://customs.gov.vn/index.jsp?pageId=5281',
                'valid_range' => ['2023-07-15', null],
                'mfn_rate_pct' => 0,
                'mfn_rate_text' => '0%',
                'best_fta_regime' => 'ATIGA',
                'best_fta_rate_pct' => 0,
                'best_fta_rate_text' => '0%',
                'best_fta_co_form' => 'Form D',
                'updated_at' => self::HS_MOCK_UPDATED_AT,
            ],
            [
                'code' => '09012110',
                'code_formatted' => '0901.21.10',
                'parent_code' => '090121',
                'level' => 8,
                'chapter' => '09',
                'description_vi' => 'Cà phê đã rang, chưa khử chất caffein, chưa xay',
                'description_en' => 'Coffee, roasted, not decaffeinated, unground',
                'unit_vi' => 'Kg',
                'unit_en' => 'Kg',
                'source_doc_uri' => 'vn/nd/2023/26-2023-nd-cp',
                'source_url' => 'https://customs.gov.vn/index.jsp?pageId=5281',
                'valid_range' => ['2023-07-15', null],
                'mfn_rate_pct' => 30,
                'mfn_rate_text' => '30%',
                'best_fta_regime' => 'EVFTA',
                'best_fta_rate_pct' => 0,
                'best_fta_rate_text' => '0%',
                'best_fta_co_form' => 'EUR.1 / REX',
                'updated_at' => self::HS_MOCK_UPDATED_AT,
            ],
            [
                'code' => '87032351',
                'code_formatted' => '8703.23.51',
                'parent_code' => '870323',
                'level' => 8,
                'chapter' => '87',
                'description_vi' => 'Xe ô tô chở người loại sedan, dung tích xi lanh trên 1.500 cc đến 2.000 cc',
                'description_en' => 'Motor cars (sedan), cylinder capacity > 1,500 cc to 2,000 cc',
                'unit_vi' => 'Chiếc',
                'unit_en' => 'Unit',
                'source_doc_uri' => 'vn/nd/2023/26-2023-nd-cp',
                'source_url' => 'https://customs.gov.vn/index.jsp?pageId=5281',
                'valid_range' => ['2023-07-15', null],
                'mfn_rate_pct' => 45,
                'mfn_rate_text' => '45%',
                'best_fta_regime' => 'ATIGA',
                'best_fta_rate_pct' => 0,
                'best_fta_rate_text' => '0%',
                'best_fta_co_form' => 'Form D',
                'updated_at' => self::HS_MOCK_UPDATED_AT,
            ],
        ];
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    private static function buildMockHsSearchResponse(array $params): array
    {
        $qLower = isset($params['q']) ? self::utf8Lower((string) $params['q']) : null;
        $qDigits = isset($params['q']) ? preg_replace('/[. ]+/', '', (string) $params['q']) : null;
        $chapter = isset($params['chapter']) ? (string) $params['chapter'] : null;
        $level = isset($params['level']) ? (int) $params['level'] : null;

        $filtered = [];
        foreach (self::mockHsCatalog() as $item) {
            if ($chapter !== null && $item['chapter'] !== $chapter) {
                continue;
            }
            if ($level !== null && $item['level'] !== $level) {
                continue;
            }
            if ($qLower !== null) {
                $hay = self::utf8Lower(
                    $item['code'] . ' ' . $item['code_formatted'] . ' ' . $item['description_vi'] . ' ' . $item['description_en']
                );
                $matchesText = str_contains($hay, $qLower);
                $matchesDigits = is_string($qDigits) && $qDigits !== '' && str_contains((string) $item['code'], $qDigits);
                if (!$matchesText && !$matchesDigits) {
                    continue;
                }
            }
            $filtered[] = $item;
        }

        $page = isset($params['page']) ? (int) $params['page'] : 1;
        $limit = isset($params['limit']) ? (int) $params['limit'] : 20;
        $start = ($page - 1) * $limit;
        $items = array_values(array_slice($filtered, $start, $limit));

        return [
            'items' => $items,
            'total' => count($filtered),
            'page' => $page,
            'limit' => $limit,
            'as_of' => isset($params['as_of']) ? (string) $params['as_of'] : self::HS_MOCK_AS_OF,
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private static function buildMockHsRates(string $code, float|int $mfnRatePct, ?string $regimeFilter): array
    {
        $allRates = [
            [
                'id' => "rate-{$code}-mfn",
                'hs_code' => $code,
                'regime' => 'MFN',
                'rate_pct' => $mfnRatePct,
                'rate_text' => "{$mfnRatePct}%",
                'in_quota_rate_pct' => null,
                'out_quota_rate_pct' => null,
                'co_form' => null,
                'source_doc_uri' => 'vn/nd/2023/26-2023-nd-cp',
                'source_url' => 'https://customs.gov.vn/index.jsp?pageId=5281',
                'notes' => 'Preferential import tariff (MFN).',
                'effective_year' => 2026,
                'is_overlay' => false,
                'valid_range' => ['2023-07-15', null],
                'updated_at' => self::HS_MOCK_UPDATED_AT,
            ],
            [
                'id' => "rate-{$code}-evfta",
                'hs_code' => $code,
                'regime' => 'EVFTA',
                'rate_pct' => 0,
                'rate_text' => '0%',
                'in_quota_rate_pct' => null,
                'out_quota_rate_pct' => null,
                'co_form' => 'EUR.1 / REX',
                'source_doc_uri' => 'vn/nd/2022/116-2022-nd-cp',
                'source_url' => 'https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=158612',
                'notes' => 'Requires valid EUR.1 or REX self-certification.',
                'effective_year' => 2026,
                'is_overlay' => false,
                'valid_range' => ['2026-01-01', '2026-12-31'],
                'updated_at' => self::HS_MOCK_UPDATED_AT,
            ],
            [
                'id' => "rate-{$code}-atiga",
                'hs_code' => $code,
                'regime' => 'ATIGA',
                'rate_pct' => 0,
                'rate_text' => '0%',
                'in_quota_rate_pct' => null,
                'out_quota_rate_pct' => null,
                'co_form' => 'Form D',
                'source_doc_uri' => 'vn/nd/2022/126-2022-nd-cp',
                'source_url' => 'https://customs.gov.vn/index.jsp?pageId=5281',
                'notes' => 'Requires valid ASEAN C/O Form D.',
                'effective_year' => 2026,
                'is_overlay' => false,
                'valid_range' => ['2026-01-01', '2026-12-31'],
                'updated_at' => self::HS_MOCK_UPDATED_AT,
            ],
        ];

        if ($regimeFilter === null) {
            return $allRates;
        }
        $matched = array_values(array_filter(
            $allRates,
            static fn (array $r): bool => $r['regime'] === $regimeFilter
        ));
        if ($matched !== []) {
            return $matched;
        }

        $ratePct = $regimeFilter === 'VAT'
            ? 10
            : ($regimeFilter === 'NORMAL' ? (int) round($mfnRatePct * 1.5) : 0);

        return [[
            'id' => 'rate-' . $code . '-' . strtolower($regimeFilter),
            'hs_code' => $code,
            'regime' => $regimeFilter,
            'rate_pct' => $ratePct,
            'rate_text' => "{$ratePct}%",
            'in_quota_rate_pct' => null,
            'out_quota_rate_pct' => null,
            'co_form' => Uri::isHsFtaRegime($regimeFilter) ? "C/O {$regimeFilter}" : null,
            'source_doc_uri' => 'vn/nd/2023/26-2023-nd-cp',
            'source_url' => 'https://customs.gov.vn/index.jsp?pageId=5281',
            'notes' => null,
            'effective_year' => 2026,
            'is_overlay' => false,
            'valid_range' => ['2026-01-01', '2026-12-31'],
            'updated_at' => self::HS_MOCK_UPDATED_AT,
        ]];
    }

    /**
     * @param array<string, mixed> $options
     * @return array<string, mixed>
     */
    private static function buildMockHsDetailResponse(string $normalizedCode, array $options): array
    {
        $existing = null;
        foreach (self::mockHsCatalog() as $item) {
            if ($item['code'] === $normalizedCode) {
                $existing = $item;
                break;
            }
        }

        $level = strlen($normalizedCode);
        $chapter = substr($normalizedCode, 0, 2);
        $formatted = self::formatHsCodeDigits($normalizedCode);
        $base = $existing ?? [
            'code' => $normalizedCode,
            'code_formatted' => $formatted,
            'parent_code' => $level > 2 ? substr($normalizedCode, 0, $level - 2) : null,
            'level' => $level,
            'chapter' => $chapter,
            'description_vi' => "Hàng hóa thuộc mã HS {$formatted} (mock fixture)",
            'description_en' => "Goods classified under HS {$formatted} (mock fixture)",
            'unit_vi' => 'Cái/chiếc',
            'unit_en' => 'Unit',
            'source_doc_uri' => 'vn/nd/2023/26-2023-nd-cp',
            'source_url' => 'https://customs.gov.vn/index.jsp?pageId=5281',
            'valid_range' => ['2023-07-15', null],
            'mfn_rate_pct' => 10,
            'mfn_rate_text' => '10%',
            'best_fta_regime' => 'EVFTA',
            'best_fta_rate_pct' => 0,
            'best_fta_rate_text' => '0%',
            'best_fta_co_form' => 'EUR.1 / REX',
            'updated_at' => self::HS_MOCK_UPDATED_AT,
        ];

        $mfnRatePct = is_numeric($base['mfn_rate_pct'] ?? null) ? (float) $base['mfn_rate_pct'] : 10;
        $regimeFilter = isset($options['regime']) ? (string) $options['regime'] : null;
        $rates = self::buildMockHsRates($normalizedCode, $mfnRatePct, $regimeFilter);

        $bestPreferential = null;
        foreach ($rates as $r) {
            if (Uri::isHsFtaRegime((string) $r['regime'])) {
                if ($r['regime'] === 'EVFTA') {
                    $bestPreferential = $r;
                    break;
                }
                $bestPreferential ??= $r;
            }
        }

        $breadcrumb = [[
            'code' => $chapter,
            'code_formatted' => $chapter,
            'level' => 2,
            'description_vi' => "Chương {$chapter}",
            'description_en' => "Chapter {$chapter}",
        ]];
        if ($level >= 4) {
            $code4 = substr($normalizedCode, 0, 4);
            $fmt4 = self::formatHsCodeDigits($code4);
            $breadcrumb[] = [
                'code' => $code4,
                'code_formatted' => $fmt4,
                'level' => 4,
                'description_vi' => "Nhóm {$fmt4}",
                'description_en' => "Heading {$fmt4}",
            ];
        }

        $detail = $base;
        $detail['as_of'] = isset($options['as_of']) ? (string) $options['as_of'] : self::HS_MOCK_AS_OF;
        $detail['breadcrumb'] = $breadcrumb;
        $detail['children'] = [];
        $detail['rates'] = $rates;
        $detail['best_preferential_rate'] = $bestPreferential;
        return $detail;
    }

    /**
     * @param array<string, mixed> $req
     * @return array<string, mixed>
     */
    private static function buildMockHsCalcResponse(array $req): array
    {
        $code = (string) $req['hs_code'];
        $existing = null;
        foreach (self::mockHsCatalog() as $item) {
            if ($item['code'] === $code) {
                $existing = $item;
                break;
            }
        }

        $cifValue = (float) $req['cif_value'];
        $currency = (string) ($req['currency'] ?? 'VND');
        $regime = (string) ($req['regime'] ?? 'MFN');
        $exchangeRateVnd = isset($req['exchange_rate_vnd']) ? (float) $req['exchange_rate_vnd'] : null;

        $cifValueVnd = ($currency === 'USD' && $exchangeRateVnd !== null)
            ? self::roundSafeNumber($cifValue * $exchangeRateVnd)
            : self::roundSafeNumber($cifValue);

        $baseMfnRate = ($existing !== null && is_numeric($existing['mfn_rate_pct'] ?? null))
            ? (float) $existing['mfn_rate_pct']
            : 10.0;
        $importDutyRatePct = $regime === 'MFN'
            ? $baseMfnRate
            : ($regime === 'NORMAL' ? round($baseMfnRate * 1.5) : 0.0);
        $importDutyVnd = self::roundSafeNumber(((float) $cifValueVnd * $importDutyRatePct) / 100.0);

        $sctRatePct = isset($req['sct_rate_pct']) ? (float) $req['sct_rate_pct'] : 0.0;
        $sctVnd = self::roundSafeNumber((((float) $cifValueVnd + (float) $importDutyVnd) * $sctRatePct) / 100.0);

        $vatRatePct = isset($req['vat_rate_pct']) ? (float) $req['vat_rate_pct'] : 10.0;
        $vatVnd = self::roundSafeNumber((((float) $cifValueVnd + (float) $importDutyVnd + (float) $sctVnd) * $vatRatePct) / 100.0);

        $totalTaxVnd = self::roundSafeNumber((float) $importDutyVnd + (float) $sctVnd + (float) $vatVnd);
        $landedCostVnd = self::roundSafeNumber((float) $cifValueVnd + (float) $totalTaxVnd);

        $coForm = match ($regime) {
            'EVFTA' => 'EUR.1 / REX',
            'ATIGA' => 'Form D',
            'MFN', 'NORMAL', 'EXPORT', 'VAT', 'SCT' => null,
            default => "C/O {$regime}",
        };

        $formatted = self::formatHsCodeDigits($code);

        return [
            'hs_code' => $code,
            'code_formatted' => $formatted,
            'description_vi' => $existing['description_vi'] ?? "Hàng hóa thuộc mã HS {$formatted} (mock fixture)",
            'regime' => $regime,
            'co_form' => $coForm,
            'as_of' => isset($req['as_of']) ? (string) $req['as_of'] : self::HS_MOCK_AS_OF,
            'cif_value' => $cifValue,
            'currency' => $currency,
            'exchange_rate_vnd' => $exchangeRateVnd,
            'cif_value_vnd' => $cifValueVnd,
            'import_duty_rate_pct' => $importDutyRatePct,
            'import_duty_rate_text' => "{$importDutyRatePct}%",
            'import_duty_vnd' => $importDutyVnd,
            'sct_rate_pct' => $sctRatePct,
            'sct_vnd' => $sctVnd,
            'vat_rate_pct' => $vatRatePct,
            'vat_rate_text' => "{$vatRatePct}%",
            'vat_vnd' => $vatVnd,
            'total_tax_vnd' => $totalTaxVnd,
            'landed_cost_vnd' => $landedCostVnd,
            'source_doc_uri' => $regime === 'EVFTA' ? 'vn/nd/2022/116-2022-nd-cp' : 'vn/nd/2023/26-2023-nd-cp',
            'notes' => $coForm !== null
                ? "Offline mock calculation. Preferential rate requires valid {$coForm}."
                : 'Offline mock calculation.',
        ];
    }

    /**
     * @param array<string, mixed> $output
     */
    private static function formatHsSearchSummary(array $output): string
    {
        $items = is_array($output['items'] ?? null) ? $output['items'] : [];
        $asOf = isset($output['as_of']) && is_string($output['as_of']) ? $output['as_of'] : 'latest';
        $total = is_numeric($output['total'] ?? null) ? (int) $output['total'] : count($items);
        $page = is_numeric($output['page'] ?? null) ? (int) $output['page'] : 1;
        $limit = is_numeric($output['limit'] ?? null) ? (int) $output['limit'] : 20;

        $lines = [
            sprintf('Vietnam HS Codes (as of %s) — %d matching item(s) (page %d, limit %d)', $asOf, $total, $page, $limit),
        ];
        if ($items === []) {
            $lines[] = '';
            $lines[] = 'No matching HS codes found.';
            return implode("\n", $lines);
        }

        $lines[] = '';
        $lines[] = 'Items:';
        foreach ($items as $idx => $item) {
            if (!is_array($item)) {
                continue;
            }
            $code = (string) ($item['code'] ?? '');
            $fmt = (string) ($item['code_formatted'] ?? self::formatHsCodeDigits($code));
            $level = (string) ($item['level'] ?? '');
            $chapter = (string) ($item['chapter'] ?? '');
            $desc = (string) ($item['description_vi'] ?? '');
            $mfn = isset($item['mfn_rate_text']) && is_string($item['mfn_rate_text'])
                ? $item['mfn_rate_text']
                : (isset($item['mfn_rate_pct']) && $item['mfn_rate_pct'] !== null ? $item['mfn_rate_pct'] . '%' : 'n/a');
            $bestRegime = $item['best_fta_regime'] ?? null;
            if (is_string($bestRegime) && $bestRegime !== '') {
                $ftaRate = isset($item['best_fta_rate_text']) && is_string($item['best_fta_rate_text'])
                    ? $item['best_fta_rate_text']
                    : (isset($item['best_fta_rate_pct']) && $item['best_fta_rate_pct'] !== null ? $item['best_fta_rate_pct'] . '%' : 'n/a');
                $co = isset($item['best_fta_co_form']) && is_string($item['best_fta_co_form']) && $item['best_fta_co_form'] !== ''
                    ? ' (' . $item['best_fta_co_form'] . ')'
                    : '';
                $fta = "{$bestRegime} {$ftaRate}{$co}";
            } else {
                $fta = 'none';
            }
            $lines[] = sprintf('  %d. %s (%s, level %s, ch.%s) — %s', $idx + 1, $fmt, $code, $level, $chapter, $desc);
            $lines[] = sprintf('     MFN: %s | Best FTA: %s', $mfn, $fta);
        }

        return implode("\n", $lines);
    }

    /**
     * @param array<string, mixed> $detail
     */
    private static function formatHsDetailSummary(array $detail): string
    {
        $code = (string) ($detail['code'] ?? '');
        $fmt = (string) ($detail['code_formatted'] ?? self::formatHsCodeDigits($code));
        $level = (string) ($detail['level'] ?? '');
        $chapter = (string) ($detail['chapter'] ?? '');
        $lines = [
            sprintf('HS Code: %s (%s) — Level %s, Chapter %s', $fmt, $code, $level, $chapter),
            'Description (VI): ' . (string) ($detail['description_vi'] ?? ''),
        ];
        if (isset($detail['description_en']) && is_string($detail['description_en']) && $detail['description_en'] !== '') {
            $lines[] = 'Description (EN): ' . $detail['description_en'];
        }
        if (isset($detail['as_of']) && is_string($detail['as_of']) && $detail['as_of'] !== '') {
            $lines[] = 'As of: ' . $detail['as_of'];
        }
        if (isset($detail['source_doc_uri']) && is_string($detail['source_doc_uri']) && $detail['source_doc_uri'] !== '') {
            $lines[] = 'Source URI: ' . $detail['source_doc_uri'];
        }
        if (is_array($detail['rates'] ?? null) && $detail['rates'] !== []) {
            $lines[] = '';
            $lines[] = 'Tariff Rates:';
            foreach ($detail['rates'] as $rate) {
                if (!is_array($rate)) {
                    continue;
                }
                $rLabel = isset($rate['rate_text']) && is_string($rate['rate_text'])
                    ? $rate['rate_text']
                    : (isset($rate['rate_pct']) && $rate['rate_pct'] !== null ? $rate['rate_pct'] . '%' : 'n/a');
                $co = isset($rate['co_form']) && is_string($rate['co_form']) && $rate['co_form'] !== ''
                    ? ' | C/O: ' . $rate['co_form']
                    : '';
                $lines[] = sprintf('  - %s: %s%s', (string) ($rate['regime'] ?? ''), $rLabel, $co);
            }
        }
        return implode("\n", $lines);
    }

    /**
     * @param array<string, mixed> $result
     */
    private static function formatHsCalcSummary(array $result): string
    {
        $code = (string) ($result['hs_code'] ?? '');
        $fmt = (string) ($result['code_formatted'] ?? self::formatHsCodeDigits($code));
        $dutyText = isset($result['import_duty_rate_text']) && is_string($result['import_duty_rate_text'])
            ? $result['import_duty_rate_text']
            : (($result['import_duty_rate_pct'] ?? 0) . '%');
        $sctText = isset($result['sct_rate_pct']) && $result['sct_rate_pct'] !== null
            ? ($result['sct_rate_pct'] . '%')
            : 'n/a';
        $vatText = isset($result['vat_rate_text']) && is_string($result['vat_rate_text'])
            ? $result['vat_rate_text']
            : (isset($result['vat_rate_pct']) && $result['vat_rate_pct'] !== null ? ($result['vat_rate_pct'] . '%') : 'n/a');

        $lines = [
            sprintf('HS Tariff Calculation: %s (%s) — Regime: %s', $fmt, $code, (string) ($result['regime'] ?? 'MFN')),
            'Description: ' . (string) ($result['description_vi'] ?? ''),
            sprintf('CIF: %s %s (%s VND)', (string) ($result['cif_value'] ?? 0), (string) ($result['currency'] ?? 'VND'), (string) ($result['cif_value_vnd'] ?? 0)),
            sprintf('Import Duty (%s): %s VND', $dutyText, (string) ($result['import_duty_vnd'] ?? 0)),
            sprintf('SCT (%s): %s VND', $sctText, (string) ($result['sct_vnd'] ?? 0)),
            sprintf('VAT (%s): %s VND', $vatText, (string) ($result['vat_vnd'] ?? 0)),
            sprintf('Total Tax: %s VND', (string) ($result['total_tax_vnd'] ?? 0)),
            sprintf('Landed Cost: %s VND', (string) ($result['landed_cost_vnd'] ?? 0)),
        ];
        if (isset($result['co_form']) && is_string($result['co_form']) && $result['co_form'] !== '') {
            $lines[] = 'C/O Form: ' . $result['co_form'];
        }
        if (isset($result['source_doc_uri']) && is_string($result['source_doc_uri']) && $result['source_doc_uri'] !== '') {
            $lines[] = 'Legal Basis: ' . $result['source_doc_uri'];
        }
        if (isset($result['notes']) && is_string($result['notes']) && $result['notes'] !== '') {
            $lines[] = 'Notes: ' . $result['notes'];
        }
        return implode("\n", $lines);
    }

    // =========================================================================
    // Ephemeral Loopback Mock Server (proc_open, zero ext-pcntl dependency)
    // =========================================================================

    /**
     * @return array{proc: resource, pipes: array<int, resource>, router: string, base_url: string, mcp_url: string}
     */
    private static function startMockLoopbackServer(): array
    {
        $lastError = 'unknown error';
        for ($attempt = 0; $attempt < 3; $attempt++) {
            $port = self::allocateEphemeralLoopbackPort();
            $router = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'dos_law_mock_' . bin2hex(random_bytes(8)) . '.php';
            $script = self::buildMockRouterScript();
            if (@file_put_contents($router, $script) === false) {
                throw new \RuntimeException('Unable to write temporary mock router script.');
            }

            $cmd = [PHP_BINARY, '-S', '127.0.0.1:' . $port, $router];
            $descriptors = [
                0 => ['pipe', 'r'],
                1 => ['pipe', 'w'],
                2 => ['pipe', 'w'],
            ];

            $pipes = [];
            $proc = @proc_open($cmd, $descriptors, $pipes);
            if (!is_resource($proc)) {
                @unlink($router);
                $lastError = 'proc_open failed to launch PHP built-in server.';
                continue;
            }

            if (isset($pipes[0]) && is_resource($pipes[0])) {
                fclose($pipes[0]);
                unset($pipes[0]);
            }
            if (isset($pipes[1]) && is_resource($pipes[1])) {
                stream_set_blocking($pipes[1], false);
            }
            if (isset($pipes[2]) && is_resource($pipes[2])) {
                stream_set_blocking($pipes[2], false);
            }

            $deadline = hrtime(true) + 3_000_000_000; // 3 seconds
            $ready = false;
            while (hrtime(true) < $deadline) {
                $status = proc_get_status($proc);
                if (!$status['running']) {
                    $stderrOut = isset($pipes[2]) && is_resource($pipes[2]) ? trim((string) stream_get_contents($pipes[2])) : '';
                    $lastError = $stderrOut !== '' ? $stderrOut : 'PHP built-in server exited prematurely.';
                    break;
                }

                $conn = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.1);
                if (is_resource($conn)) {
                    fclose($conn);
                    $ready = true;
                    break;
                }
                usleep(25_000);
            }

            if ($ready) {
                return [
                    'proc' => $proc,
                    'pipes' => $pipes,
                    'router' => $router,
                    'base_url' => sprintf('http://127.0.0.1:%d/v1/law', $port),
                    'mcp_url' => sprintf('http://127.0.0.1:%d/mcp/law', $port),
                ];
            }

            self::stopMockLoopbackServer([
                'proc' => $proc,
                'pipes' => $pipes,
                'router' => $router,
            ]);
        }

        throw new \RuntimeException($lastError);
    }

    /**
     * @param array{proc: resource, pipes: array<int, resource>, router: string} $server
     */
    private static function stopMockLoopbackServer(array $server): void
    {
        foreach ($server['pipes'] as $pipe) {
            if (is_resource($pipe)) {
                @fclose($pipe);
            }
        }

        $proc = $server['proc'];
        if (is_resource($proc)) {
            $status = @proc_get_status($proc);
            if (is_array($status) && ($status['running'] ?? false)) {
                @proc_terminate($proc);
                $deadline = hrtime(true) + 300_000_000; // 300ms graceful wait
                while (hrtime(true) < $deadline) {
                    $st = @proc_get_status($proc);
                    if (!is_array($st) || !($st['running'] ?? false)) {
                        break;
                    }
                    usleep(20_000);
                }
                $st = @proc_get_status($proc);
                if (is_array($st) && ($st['running'] ?? false)) {
                    @proc_terminate($proc, 9);
                }
            }
            @proc_close($proc);
        }

        if (is_file($server['router'])) {
            @unlink($server['router']);
        }
    }

    private static function allocateEphemeralLoopbackPort(): int
    {
        $sock = @stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
        if (!is_resource($sock)) {
            throw new \RuntimeException(sprintf('Failed to allocate loopback port (%d): %s', $errno, $errstr));
        }

        $name = stream_socket_get_name($sock, false);
        fclose($sock);

        if (!is_string($name)) {
            throw new \RuntimeException('Failed to read allocated loopback socket address.');
        }

        $colonPos = strrpos($name, ':');
        if ($colonPos === false) {
            throw new \RuntimeException('Unexpected socket address format: ' . $name);
        }

        $port = (int) substr($name, $colonPos + 1);
        if ($port < 1 || $port > 65535) {
            throw new \RuntimeException('Invalid allocated loopback port: ' . $port);
        }

        return $port;
    }

    private static function buildMockRouterScript(): string
    {
        $sdkVersion = var_export(Version::SDK_VERSION, true);
        $protoVersion = var_export(Version::MCP_PROTOCOL_VERSION, true);
        $toolsExport = var_export(self::CANONICAL_MCP_TOOLS, true);

        return <<<PHP
<?php
declare(strict_types=1);

\$sdkVersion = {$sdkVersion};
\$protoVersion = {$protoVersion};
\$canonicalTools = {$toolsExport};
\$sessionId = 'dos-law-mock-session-001';

\$method = strtoupper((string) (\$_SERVER['REQUEST_METHOD'] ?? 'GET'));
\$uri = (string) (\$_SERVER['REQUEST_URI'] ?? '/');
\$path = parse_url(\$uri, PHP_URL_PATH);
if (!is_string(\$path)) {
    \$path = '/';
}

header('Content-Type: application/json; charset=utf-8');
header('X-Request-Id: req_mock_loopback_001');

if (\$method === 'GET' && (\$path === '/health' || \$path === '/v1/law/health')) {
    http_response_code(200);
    echo json_encode([
        'status' => 'ok',
        'service' => 'dos-law-mock',
        'version' => \$sdkVersion,
        'mode' => 'mock',
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return true;
}

if (\$method === 'GET' && (\$path === '/openapi.json' || \$path === '/v1/law/openapi.json')) {
    http_response_code(200);
    echo json_encode([
        'openapi' => '3.1.0',
        'info' => ['title' => 'DOS Legal Core API (Mock)', 'version' => \$sdkVersion],
        'paths' => ['/health' => (object) [], '/catalog' => (object) [], '/templates' => (object) []],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return true;
}

if (\$method === 'GET' && (\$path === '/catalog' || \$path === '/v1/law/catalog')) {
    http_response_code(200);
    echo json_encode([
        'as_of_date' => '2026-01-01',
        'degraded' => false,
        'items' => [
            [
                'doc_uri' => 'vn/nd/2020/123-nd-cp',
                'doc_type' => 'nd',
                'doc_number' => '123/2020/NĐ-CP',
                'title' => 'Nghị định về hóa đơn, chứng từ',
                'issuer' => 'Chính phủ',
                'effectiveness_status' => 'effective',
                'quality_tier' => 'gold',
            ],
        ],
        'pagination' => ['page' => 1, 'limit' => 20, 'total_items' => 1, 'total_pages' => 1],
        'facets' => ['total_documents' => 1],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return true;
}

if (\$method === 'POST' && (\$path === '/mcp' || \$path === '/mcp/law')) {
    \$rawBody = file_get_contents('php://input');
    \$decoded = is_string(\$rawBody) ? json_decode(\$rawBody, true) : null;
    if (!is_array(\$decoded)) {
        http_response_code(400);
        echo json_encode([
            'jsonrpc' => '2.0',
            'id' => null,
            'error' => ['code' => -32700, 'message' => 'Parse error'],
        ]);
        return true;
    }

    header('Mcp-Session-Id: ' . \$sessionId);
    \$rpcMethod = is_string(\$decoded['method'] ?? null) ? \$decoded['method'] : '';
    \$hasId = array_key_exists('id', \$decoded) && \$decoded['id'] !== null;

    if (\$rpcMethod === 'notifications/initialized' || !\$hasId) {
        http_response_code(202);
        return true;
    }

    \$id = \$decoded['id'];

    if (\$rpcMethod === 'initialize') {
        http_response_code(200);
        echo json_encode([
            'jsonrpc' => '2.0',
            'id' => \$id,
            'result' => [
                'protocolVersion' => \$protoVersion,
                'capabilities' => ['tools' => ['listChanged' => false]],
                'serverInfo' => ['name' => 'dos-law-mock-mcp', 'version' => \$sdkVersion],
            ],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        return true;
    }

    if (\$rpcMethod === 'tools/list') {
        \$tools = [];
        foreach (\$canonicalTools as \$toolName) {
            \$tools[] = [
                'name' => \$toolName,
                'description' => "Mock canonical DOS Legal MCP tool '{\$toolName}'.",
                'inputSchema' => ['type' => 'object', 'properties' => (object) []],
            ];
        }
        http_response_code(200);
        echo json_encode([
            'jsonrpc' => '2.0',
            'id' => \$id,
            'result' => ['tools' => \$tools],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        return true;
    }

    if (\$rpcMethod === 'tools/call') {
        \$params = is_array(\$decoded['params'] ?? null) ? \$decoded['params'] : [];
        \$toolName = is_string(\$params['name'] ?? null) ? \$params['name'] : '';
        \$toolArgs = is_array(\$params['arguments'] ?? null) ? \$params['arguments'] : [];

        if (!in_array(\$toolName, \$canonicalTools, true)) {
            http_response_code(200);
            echo json_encode([
                'jsonrpc' => '2.0',
                'id' => \$id,
                'error' => ['code' => -32602, 'message' => 'Unknown tool: ' . \$toolName],
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            return true;
        }

        \$strArg = static function (string \$key, string \$fallback) use (\$toolArgs): string {
            return is_string(\$toolArgs[\$key] ?? null) && \$toolArgs[\$key] !== '' ? \$toolArgs[\$key] : \$fallback;
        };

        \$structured = match (\$toolName) {
            'search_laws' => [
                'query_as_of_date' => '2026-01-01',
                'answer_mode' => 'grounded',
                'confidence' => 'high',
                'evidence' => [
                    [
                        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10',
                        'version_id' => 'ver_mock_123_2020_art10',
                        'doc_number' => '123/2020/ND-CP',
                        'quality_tier' => 'gold',
                        'effectiveness_at_date' => 'effective',
                        'valid_range' => ['2022-07-01', null],
                        'excerpt' => 'Nội dung của hóa đơn điện tử theo Nghị định 123/2020/NĐ-CP.',
                        'official_url' => 'https://luat.app/vn/nd/2020/123-nd-cp/art-10',
                    ],
                ],
                'echo_query' => \$strArg('query', 'hóa đơn điện tử'),
            ],
            'verify_citation' => [
                'verdict' => 'supported',
                'confidence' => 'high',
                'cited_doc_number' => \$strArg('cited_doc_number', '123/2020/ND-CP'),
                'matched_node_uri' => 'vn/nd/2020/123-nd-cp/art-10',
                'as_of_date' => \$strArg('as_of_date', '2026-01-01'),
                'rationale' => 'Mock fixture: citation matches effective decree text.',
            ],
            'check_effectiveness' => [
                'uri' => \$strArg('doc_uri_or_node_uri', 'vn/nd/2020/123-nd-cp'),
                'as_of_date' => \$strArg('as_of_date', '2026-01-01'),
                'effectiveness_status' => 'effective',
                'valid_range' => ['2022-07-01', null],
                'modifying_edges' => [],
            ],
            'assess_regulatory_impact' => [
                'target_uri' => \$strArg('node_uri', 'vn/nd/2020/123-nd-cp/art-10'),
                'date_a' => \$strArg('date_a', '2024-01-01'),
                'date_b' => \$strArg('date_b', '2025-07-01'),
                'impact_level' => 'medium',
                'human_review_required' => true,
                'summary' => 'Mock fixture: regulatory impact assessment completed.',
            ],
            'search_precedents' => [
                'items' => [
                    [
                        'id' => '01960000-0000-7000-8000-000000000001',
                        'slug' => 'an-le-so-01-2016-al',
                        'precedent_number' => 'Án lệ số 01/2016/AL',
                        'title' => 'Về vụ án Giết người',
                        'status' => \$strArg('status', 'active'),
                        'domain_slug' => \$strArg('domain', 'dan-su'),
                        'source_url' => 'https://anle.toaan.gov.vn/webcenter/portal/anle/chitietanle?dDocName=TAND000001',
                    ],
                ],
                'total' => 1,
                'page' => 1,
                'limit' => 5,
            ],
            'search_templates' => [
                'items' => [
                    [
                        'id' => 'proc:1.000123-mau-01',
                        'title' => 'Đơn đề nghị cấp giấy chứng nhận đăng ký doanh nghiệp',
                        'form_code' => 'Mẫu số 01',
                        'source_type' => 'procedure_attachment',
                        'domain' => 'Doanh nghiệp',
                        'effectiveness_status' => 'valid',
                        'download_url' => 'https://dichvucong.gov.vn/p/home/dvc-tai-mau-01.docx',
                        'file_type' => 'docx',
                    ],
                ],
                'pagination' => ['page' => 1, 'limit' => 5, 'total_items' => 1, 'total_pages' => 1],
                'as_of_date' => '2026-01-01',
            ],
            default => [
                'ok' => true,
                'tool' => \$toolName,
                'mock' => true,
            ],
        };

        \$textSummary = json_encode(\$structured, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        http_response_code(200);
        echo json_encode([
            'jsonrpc' => '2.0',
            'id' => \$id,
            'result' => [
                'content' => [['type' => 'text', 'text' => \$textSummary]],
                'structuredContent' => \$structured,
                'isError' => false,
            ],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        return true;
    }

    http_response_code(200);
    echo json_encode([
        'jsonrpc' => '2.0',
        'id' => \$id,
        'error' => ['code' => -32601, 'message' => 'Method not found: ' . \$rpcMethod],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return true;
}

http_response_code(404);
echo json_encode([
    'error' => [
        'code' => 'NOT_FOUND',
        'type' => 'not_found',
        'message' => 'Mock route not found: ' . \$method . ' ' . \$path,
    ],
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
return true;
PHP;
    }

    // =========================================================================
    // Argument Parsing, Validation & Shared Helpers
    // =========================================================================

    /**
     * @param list<string> $args
     * @param list<string> $booleanFlags
     * @return array{
     *   positional: list<string>,
     *   flags: array<string, string>,
     *   flag_values: array<string, list<string>>,
     *   missing_values: list<string>,
     *   invalid_booleans: array<string, string>,
     *   unknown_short: list<string>,
     *   help: bool
     * }
     */
    private static function parseArgs(array $args, array $booleanFlags): array
    {
        $boolSet = array_flip($booleanFlags);
        $parsed = [
            'positional' => [],
            'flags' => [],
            'flag_values' => [],
            'missing_values' => [],
            'invalid_booleans' => [],
            'unknown_short' => [],
            'help' => false,
        ];

        $afterDoubleDash = false;
        $count = count($args);
        for ($i = 0; $i < $count; $i++) {
            $token = $args[$i];
            if ($afterDoubleDash) {
                $parsed['positional'][] = $token;
                continue;
            }
            if ($token === '--') {
                $afterDoubleDash = true;
                continue;
            }
            if ($token === '-h' || $token === '--help') {
                $parsed['help'] = true;
                continue;
            }
            if (str_starts_with($token, '--') && strlen($token) > 2) {
                $body = substr($token, 2);
                $eqPos = strpos($body, '=');
                if ($eqPos !== false) {
                    $key = substr($body, 0, $eqPos);
                    $val = substr($body, $eqPos + 1);
                    if (isset($boolSet[$key])) {
                        if ($val === 'true' || $val === 'false') {
                            self::recordFlag($parsed, $key, $val);
                        } else {
                            $parsed['invalid_booleans'][$key] = $val;
                        }
                    } else {
                        self::recordFlag($parsed, $key, $val);
                    }
                } else {
                    $key = $body;
                    if (isset($boolSet[$key])) {
                        self::recordFlag($parsed, $key, 'true');
                    } elseif ($i + 1 < $count && !self::looksLikeOption($args[$i + 1])) {
                        $i++;
                        self::recordFlag($parsed, $key, $args[$i]);
                    } else {
                        $parsed['missing_values'][] = $key;
                    }
                }
                continue;
            }
            if (str_starts_with($token, '-') && strlen($token) > 1) {
                $parsed['unknown_short'][] = $token;
                continue;
            }

            $parsed['positional'][] = $token;
        }

        return $parsed;
    }

    private static function looksLikeOption(string $token): bool
    {
        return $token === '--'
            || (str_starts_with($token, '--') && strlen($token) > 2)
            || $token === '-h'
            || $token === '-V'
            || $token === '-v';
    }

    /**
     * @param array<string, mixed> $parsed
     */
    private static function recordFlag(array &$parsed, string $key, string $value): void
    {
        $parsed['flags'][$key] = $value;
        $parsed['flag_values'][$key][] = $value;
    }

    /**
     * @param array<string, mixed> $parsed
     * @param list<string> $allowedFlags
     * @param callable(string): void $writeErr
     */
    private static function validateParsedFlags(
        string $commandName,
        array $parsed,
        array $allowedFlags,
        callable $writeErr,
    ): bool {
        $allowedSet = array_flip($allowedFlags);

        if ($parsed['unknown_short'] !== []) {
            $writeErr(sprintf('Error: unknown option %s for %s.', $parsed['unknown_short'][0], $commandName));
            return false;
        }

        foreach ($parsed['invalid_booleans'] as $key => $val) {
            $writeErr(sprintf('Error: --%s does not accept a value ("%s").', $key, $val));
            return false;
        }

        foreach ($parsed['missing_values'] as $missing) {
            if (!isset($allowedSet[$missing])) {
                $writeErr(sprintf('Error: unknown option --%s for %s.', $missing, $commandName));
                return false;
            }
            $writeErr(sprintf('Error: --%s requires a value.', $missing));
            return false;
        }

        foreach (array_keys($parsed['flags']) as $key) {
            if (!isset($allowedSet[$key])) {
                $writeErr(sprintf('Error: unknown option --%s for %s.', $key, $commandName));
                return false;
            }
        }

        return true;
    }

    /**
     * @param array<string, mixed> $parsed
     */
    private static function hasBoolFlag(array $parsed, string $name): bool
    {
        return ($parsed['flags'][$name] ?? null) === 'true';
    }

    /**
     * @param array<string, mixed> $parsed
     */
    private static function getFlag(array $parsed, string $name): ?string
    {
        return array_key_exists($name, $parsed['flags']) ? (string) $parsed['flags'][$name] : null;
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): ?string $getEnv
     * @return list<?string>
     */
    private static function collectSecrets(array $parsed, callable $getEnv): array
    {
        $secrets = [$getEnv(self::DEFAULT_API_KEY_ENV)];
        if (isset($parsed['flag_values']['api-key'])) {
            foreach ($parsed['flag_values']['api-key'] as $v) {
                $secrets[] = $v;
            }
        }
        $envName = self::getFlag($parsed, 'api-key-env');
        if ($envName !== null && trim($envName) !== '') {
            $secrets[] = $getEnv(trim($envName));
        }

        return $secrets;
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): ?string $getEnv
     * @return array{ok: bool, api_key: string, api_key_env: string, error: string}
     */
    private static function resolveApiKey(array $parsed, callable $getEnv): array
    {
        $rawEnvName = self::getFlag($parsed, 'api-key-env');
        if ($rawEnvName !== null && trim($rawEnvName) === '') {
            return [
                'ok' => false,
                'api_key' => '',
                'api_key_env' => self::DEFAULT_API_KEY_ENV,
                'error' => 'Error: --api-key-env requires a non-empty environment variable name.',
            ];
        }

        $apiKeyEnv = ($rawEnvName !== null && trim($rawEnvName) !== '')
            ? trim($rawEnvName)
            : self::DEFAULT_API_KEY_ENV;

        $rawFlagKey = self::getFlag($parsed, 'api-key');
        if ($rawFlagKey !== null) {
            if (trim($rawFlagKey) === '') {
                return [
                    'ok' => false,
                    'api_key' => '',
                    'api_key_env' => $apiKeyEnv,
                    'error' => 'Error: --api-key requires a non-empty API key.',
                ];
            }
            return [
                'ok' => true,
                'api_key' => trim($rawFlagKey),
                'api_key_env' => $apiKeyEnv,
                'error' => '',
            ];
        }

        $envVal = $getEnv($apiKeyEnv);
        if ($envVal === null || trim($envVal) === '') {
            return [
                'ok' => false,
                'api_key' => '',
                'api_key_env' => $apiKeyEnv,
                'error' => sprintf('Error: API key is required. Set %s or pass --api-key <key>.', $apiKeyEnv),
            ];
        }

        return [
            'ok' => true,
            'api_key' => trim($envVal),
            'api_key_env' => $apiKeyEnv,
            'error' => '',
        ];
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): ?string $getEnv
     * @return array{ok: bool, client: ?DosLawClient, error: string, exit_code: int}
     */
    private static function createRestClient(array $parsed, callable $getEnv): array
    {
        $rawBaseUrl = self::getFlag($parsed, 'base-url') ?? Version::DEFAULT_BASE_URL;
        $urlCheck = self::validateEndpointUrl($rawBaseUrl, '--base-url');
        if (!$urlCheck['ok']) {
            return [
                'ok' => false,
                'client' => null,
                'error' => 'Error: ' . $urlCheck['error'],
                'exit_code' => 2,
            ];
        }

        $keyRes = self::resolveApiKey($parsed, $getEnv);
        if (!$keyRes['ok']) {
            return [
                'ok' => false,
                'client' => null,
                'error' => $keyRes['error'],
                'exit_code' => 1,
            ];
        }

        $client = new DosLawClient(
            apiKey: $keyRes['api_key'],
            baseUrl: $urlCheck['url'],
            maxRetries: 0,
            userAgent: 'dos-law-php-cli/' . Version::SDK_VERSION,
        );

        return [
            'ok' => true,
            'client' => $client,
            'error' => '',
            'exit_code' => 0,
        ];
    }

    /**
     * @param resource $err
     * @param callable(string): ?string $getEnv
     */
    private static function handleUnknownCommand(string $command, mixed $err, callable $getEnv): int
    {
        $secrets = [$getEnv(self::DEFAULT_API_KEY_ENV)];
        $safeCmd = self::redactSecrets($command, $secrets);
        self::writeRaw($err, sprintf("Error: unknown command '%s'. Run `dos-law-check --help` for usage.\n", $safeCmd));
        return 2;
    }

    private static function parseIntInRange(string $raw, int $min, int $max): ?int
    {
        if ($raw === '' || preg_match('/\A[0-9]+\z/', $raw) !== 1) {
            return null;
        }
        $val = (int) $raw;
        if ((string) $val !== ltrim($raw, '0') && !($val === 0 && preg_match('/\A0+\z/', $raw) === 1)) {
            return null;
        }
        return ($val >= $min && $val <= $max) ? $val : null;
    }

    private static function isValidIsoDate(string $raw): bool
    {
        if (preg_match('/\A([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])\z/', $raw, $m) !== 1) {
            return false;
        }
        return checkdate((int) $m[2], (int) $m[3], (int) $m[1]);
    }

    private static function utf8Length(string $text): int
    {
        if (function_exists('mb_strlen')) {
            return mb_strlen($text, 'UTF-8');
        }
        $count = preg_match_all('/./us', $text);
        return $count === false ? strlen($text) : $count;
    }

    private static function elapsedMs(int $startNs): int
    {
        return (int) round((hrtime(true) - $startNs) / 1_000_000);
    }

    /**
     * @param list<array<string, mixed>> $steps
     */
    private static function allStepsOk(array $steps): bool
    {
        foreach ($steps as $step) {
            if (($step['ok'] ?? false) !== true) {
                return false;
            }
        }
        return true;
    }

    private static function encodeJson(mixed $data): string
    {
        return json_encode(
            $data,
            JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR
        );
    }

    /**
     * @param resource $stream
     */
    private static function writeRaw(mixed $stream, string $text): void
    {
        if (is_resource($stream)) {
            fwrite($stream, $text);
        }
    }

    private static function formatCommandError(string $command, \Throwable $e): string
    {
        if ($e instanceof LawApiException) {
            $meta = [];
            if ($e->httpStatus > 0) {
                $meta[] = 'HTTP ' . $e->httpStatus;
            }
            if ($e->errorCode !== null && $e->errorCode !== '') {
                $meta[] = $e->errorCode;
            }

            $suffix = [];
            if ($e->requestId !== null && $e->requestId !== '') {
                $suffix[] = 'request_id=' . $e->requestId;
            }
            if ($e->retryAfterSeconds !== null) {
                $suffix[] = 'retry_after=' . $e->retryAfterSeconds . 's';
            }

            $metaText = $meta !== [] ? ' (' . implode(', ', $meta) . ')' : '';
            $suffixText = $suffix !== [] ? ' [' . implode(', ', $suffix) . ']' : '';
            return sprintf('Error: %s failed%s: %s%s', $command, $metaText, $e->getMessage(), $suffixText);
        }

        return sprintf('Error: %s failed: %s', $command, $e->getMessage());
    }

    /**
     * @param array<string, mixed> $output
     */
    private static function formatCatalogSummary(array $output): string
    {
        $pagination = is_array($output['pagination'] ?? null) ? $output['pagination'] : [];
        $facets = is_array($output['facets'] ?? null) ? $output['facets'] : [];
        $totalDocs = (int) (($facets['total_documents'] ?? 0) > 0
            ? $facets['total_documents']
            : ($pagination['total_items'] ?? 0));
        $asOf = (string) ($output['as_of_date'] ?? 'n/a');
        $page = (int) ($pagination['page'] ?? 1);
        $totalPages = (int) ($pagination['total_pages'] ?? 1);
        $limit = (int) ($pagination['limit'] ?? 20);
        $totalItems = (int) ($pagination['total_items'] ?? 0);

        $lines = [
            sprintf(
                'Legal Catalog (as of %s) — %d total document(s) (page %d/%d, limit %d, matching %d)',
                $asOf,
                $totalDocs,
                $page,
                $totalPages,
                $limit,
                $totalItems
            ),
        ];

        if (($output['degraded'] ?? false) === true) {
            $lines[] = self::DEGRADED_WARNING_LINE;
        }

        $items = is_array($output['items'] ?? null) ? $output['items'] : [];
        if ($items === []) {
            $lines[] = '';
            $lines[] = 'No matching documents found.';
            return implode("\n", $lines);
        }

        $lines[] = '';
        $lines[] = 'Items:';
        foreach ($items as $idx => $item) {
            if (!is_array($item)) {
                continue;
            }
            $typeLabel = (string) (($item['doc_type_label'] ?? '') !== '' ? $item['doc_type_label'] : ($item['doc_type'] ?? 'doc'));
            $lines[] = sprintf(
                '  %d. [%s] %s | %s | %s',
                $idx + 1,
                $typeLabel,
                (string) ($item['doc_number'] ?? ''),
                (string) ($item['effectiveness_status'] ?? ''),
                (string) ($item['title'] ?? '')
            );
            $lines[] = sprintf(
                '     URI: %s | Issuer: %s | Tier: %s',
                (string) ($item['doc_uri'] ?? ''),
                (string) ($item['issuer'] ?? ''),
                (string) ($item['quality_tier'] ?? '')
            );
        }

        return implode("\n", $lines);
    }

    /**
     * @param array<string, mixed> $output
     */
    private static function formatTemplatesList(array $output): string
    {
        $pagination = is_array($output['pagination'] ?? null) ? $output['pagination'] : [];
        $lines = [
            sprintf(
                'Official Legal Templates (as of %s) — %d matching template(s) (page %d/%d, limit %d)',
                (string) ($output['as_of_date'] ?? 'n/a'),
                (int) ($pagination['total_items'] ?? 0),
                (int) ($pagination['page'] ?? 1),
                (int) ($pagination['total_pages'] ?? 1),
                (int) ($pagination['limit'] ?? 20)
            ),
        ];

        $items = is_array($output['items'] ?? null) ? $output['items'] : [];
        if ($items === []) {
            $lines[] = '';
            $lines[] = 'No matching templates found.';
            return implode("\n", $lines);
        }

        $lines[] = '';
        $lines[] = 'Items:';
        foreach ($items as $idx => $item) {
            if (!is_array($item)) {
                continue;
            }
            $lines[] = sprintf(
                '  %d. [%s] %s | %s | %s',
                $idx + 1,
                (string) ($item['source_type'] ?? ''),
                (string) ($item['id'] ?? ''),
                (string) ($item['effectiveness_status'] ?? ''),
                (string) ($item['title'] ?? '')
            );
        }

        return implode("\n", $lines);
    }

    /**
     * @param array<string, mixed> $detail
     */
    private static function formatTemplateDetail(array $detail): string
    {
        $lines = [
            sprintf('[%s] %s — %s', (string) ($detail['source_type'] ?? ''), (string) ($detail['id'] ?? ''), (string) ($detail['title'] ?? '')),
            sprintf('Status: %s (as of %s)', (string) ($detail['effectiveness_status'] ?? ''), (string) ($detail['as_of_date'] ?? 'n/a')),
        ];
        if (!empty($detail['domain'])) {
            $lines[] = 'Domain: ' . (string) $detail['domain'];
        }
        if (!empty($detail['form_code'])) {
            $lines[] = 'Form code: ' . (string) $detail['form_code'];
        }
        if (!empty($detail['issuing_body'])) {
            $lines[] = 'Issuing body: ' . (string) $detail['issuing_body'];
        }
        if (!empty($detail['download_url'])) {
            $lines[] = 'Download URL: ' . (string) $detail['download_url'];
        }
        if (!empty($detail['docx_download_path'])) {
            $lines[] = 'DOCX export path: ' . (string) $detail['docx_download_path'];
        }

        return implode("\n", $lines);
    }

    public static function sanitizeDownloadFilename(?string $rawFilename, string $curatedTemplateId): string
    {
        $slug = str_starts_with($curatedTemplateId, 'curated:')
            ? substr($curatedTemplateId, strlen('curated:'))
            : $curatedTemplateId;
        $fallback = $slug . '.docx';

        if ($rawFilename === null || trim($rawFilename) === '') {
            return $fallback;
        }

        $baseName = preg_replace('/^.*[\/\\\\]/', '', $rawFilename) ?? $rawFilename;
        $cleaned = preg_replace('/[\x00-\x1F\x7F]/', '', $baseName) ?? '';
        $cleaned = preg_replace('/[^A-Za-z0-9._-]/', '_', $cleaned) ?? '';
        $cleaned = trim($cleaned, '. ');

        if ($cleaned === '' || $cleaned === '.' || $cleaned === '..') {
            return $fallback;
        }
        if (!str_ends_with(strtolower($cleaned), '.docx')) {
            $cleaned .= '.docx';
        }

        return strlen($cleaned) > 128 ? $fallback : $cleaned;
    }

    /**
     * @return array{ok: bool, path: string, error: string}
     */
    private static function validateOutPath(string $rawOut, bool $force): array
    {
        if (preg_match('/[\x00-\x1F\x7F]/', $rawOut) === 1) {
            return ['ok' => false, 'path' => '', 'error' => 'Error: --out path must not contain control characters.'];
        }
        $trimmed = trim($rawOut);
        if ($trimmed === '') {
            return ['ok' => false, 'path' => '', 'error' => 'Error: --out requires a non-empty file path.'];
        }
        if (is_dir($trimmed)) {
            return ['ok' => false, 'path' => '', 'error' => sprintf('Error: output path is a directory: %s.', $trimmed)];
        }
        if (is_link($trimmed)) {
            return ['ok' => false, 'path' => '', 'error' => sprintf('Error: refusing to write through symbolic link: %s.', $trimmed)];
        }
        if (file_exists($trimmed) && !$force) {
            return ['ok' => false, 'path' => '', 'error' => sprintf('Error: output file already exists: %s. Re-run with --force to overwrite.', $trimmed)];
        }

        return ['ok' => true, 'path' => $trimmed, 'error' => ''];
    }

    /**
     * @return array{ok: bool, error: string}
     */
    private static function writeBinaryFileSafely(string $path, string $data, bool $force): array
    {
        $parent = dirname($path);
        if ($parent !== '' && $parent !== '.' && !is_dir($parent)) {
            if (!@mkdir($parent, 0755, true) && !is_dir($parent)) {
                return ['ok' => false, 'error' => sprintf('Error: failed to create output directory for %s.', $path)];
            }
        }
        clearstatcache(true, $path);
        if (is_dir($path)) {
            return ['ok' => false, 'error' => sprintf('Error: output path is a directory: %s.', $path)];
        }
        if (is_link($path)) {
            return ['ok' => false, 'error' => sprintf('Error: refusing to write through symbolic link: %s.', $path)];
        }

        if ($force) {
            $tmpDir = ($parent !== '' && $parent !== '.') ? $parent : '.';
            $tmpPath = @tempnam($tmpDir, '.dos_law_docx_');
            if (!is_string($tmpPath)) {
                return ['ok' => false, 'error' => sprintf('Error: failed to create temporary file for %s.', $path)];
            }
            @chmod($tmpPath, 0600);
            $fp = @fopen($tmpPath, 'wb');
            if (!is_resource($fp)) {
                @unlink($tmpPath);
                return ['ok' => false, 'error' => sprintf('Error: failed to open temporary file for %s.', $path)];
            }
            try {
                $written = fwrite($fp, $data);
                if ($written === false || $written !== strlen($data)) {
                    @unlink($tmpPath);
                    return ['ok' => false, 'error' => sprintf('Error: incomplete write to output file: %s.', $path)];
                }
            } finally {
                fclose($fp);
            }

            clearstatcache(true, $path);
            if (is_link($path)) {
                @unlink($tmpPath);
                return ['ok' => false, 'error' => sprintf('Error: refusing to write through symbolic link: %s.', $path)];
            }
            if (!@rename($tmpPath, $path)) {
                @unlink($tmpPath);
                return ['ok' => false, 'error' => sprintf('Error: failed to atomically replace output file: %s.', $path)];
            }

            return ['ok' => true, 'error' => ''];
        }

        $fp = @fopen($path, 'xb');
        if (!is_resource($fp)) {
            if (file_exists($path)) {
                return ['ok' => false, 'error' => sprintf('Error: output file already exists: %s. Re-run with --force to overwrite.', $path)];
            }
            return ['ok' => false, 'error' => sprintf('Error: failed to open output file for writing: %s.', $path)];
        }

        try {
            $written = fwrite($fp, $data);
            if ($written === false || $written !== strlen($data)) {
                return ['ok' => false, 'error' => sprintf('Error: incomplete write to output file: %s.', $path)];
            }
        } finally {
            fclose($fp);
        }

        return ['ok' => true, 'error' => ''];
    }

    // -----------------------------------------------------------------------
    // Subcommand: procedures
    // -----------------------------------------------------------------------

    private const PROCEDURES_MOCK_AS_OF = '2026-12-23';
    private const PROCEDURES_MOCK_UPDATED_AT = '2026-12-20T00:00:00.000Z';
    private const PROCEDURES_MOCK_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    private const PROCEDURE_INVALID_CODE_REASON =
        "Procedure code or slug must be 1..200 ASCII alphanumeric, '.', '_', or '-' characters (starting with an alphanumeric), rejecting '..' and slashes.";

    public static function proceduresHelpText(): string
    {
        return <<<TEXT
dos-law-check procedures — Search & inspect Vietnam Administrative Procedures (TTHC) with Legal-Basis Drift Alerts (/v1/law/procedures)

Usage:
  dos-law-check procedures --validate-code <code_or_slug> [--json]
  dos-law-check procedures search [query] [--query <text> | --q <text>] [--level <ministry|province|ward>] [--agency-code <code>] [--category <text>] [--full-process[=true|false]] [--page <n>] [--page-size <1..50>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--json]
  dos-law-check procedures detail <code_or_slug> [--as-of <YYYY-MM-DD>] [--mock] [--base-url <url> | --endpoint <url>] [--api-key <key>] [--api-key-env <var>] [--json]

Offline Modes (zero network, no API key required):
  --validate-code <val>    Validate a procedure code (e.g. 2.002043) or slug offline (exit 0 valid, 1 invalid)
  --mock                   Return deterministic offline TTHC fixtures for search or detail

Levels:
  ministry, province, ward

Security:
  --base-url / --endpoint enforces https:// or loopback http://127.0.0.1 / http://localhost / http://[::1].
  API keys are never printed (prefer DOS_API_KEY / --api-key-env over --api-key).
TEXT;
    }

    /**
     * @param list<string> $args
     * @param resource $out
     * @param resource $err
     * @param callable(string): ?string $getEnv
     */
    private static function runProcedures(array $args, mixed $out, mixed $err, callable $getEnv): int
    {
        $boolFlags = ['json', 'mock', 'full-process'];
        $parsed = self::parseArgs($args, $boolFlags);

        if ($parsed['help']) {
            self::writeRaw($out, self::proceduresHelpText() . "\n");
            return 0;
        }

        $secrets = self::collectSecrets($parsed, $getEnv);
        $writeOut = static function (string $line) use ($out, $secrets): void {
            self::writeRaw($out, self::redactSecrets($line, $secrets) . "\n");
        };
        $writeErr = static function (string $line) use ($err, $secrets): void {
            self::writeRaw($err, self::redactSecrets($line, $secrets) . "\n");
        };

        $hasValidate = array_key_exists('validate-code', $parsed['flags'])
            || in_array('validate-code', $parsed['missing_values'], true);
        if ($hasValidate) {
            if ($parsed['positional'] !== []) {
                $writeErr(sprintf(
                    'Error: --validate-code cannot be combined with subcommand "%s".',
                    $parsed['positional'][0]
                ));
                return 2;
            }
            if (!self::validateParsedFlags('procedures --validate-code', $parsed, ['validate-code', 'json'], $writeErr)) {
                return 2;
            }
            $isJson = self::hasBoolFlag($parsed, 'json');
            $rawCode = (string) self::getFlag($parsed, 'validate-code');
            if (!Uri::isValidProcedureCodeOrSlug($rawCode)) {
                if ($isJson) {
                    $writeOut(self::encodeJson([
                        'valid' => false,
                        'input' => $rawCode,
                        'normalized' => null,
                        'reason' => self::PROCEDURE_INVALID_CODE_REASON,
                    ]));
                } else {
                    $writeErr(sprintf(
                        'Error: invalid procedure code or slug "%s". %s',
                        $rawCode,
                        self::PROCEDURE_INVALID_CODE_REASON
                    ));
                }
                return 1;
            }

            $normalized = trim($rawCode);
            if ($isJson) {
                $writeOut(self::encodeJson([
                    'valid' => true,
                    'input' => $rawCode,
                    'normalized' => $normalized,
                ]));
            } else {
                $writeOut($normalized);
            }
            return 0;
        }

        if ($parsed['positional'] === []) {
            if (
                $parsed['flags'] !== []
                || $parsed['missing_values'] !== []
                || $parsed['invalid_booleans'] !== []
                || $parsed['unknown_short'] !== []
            ) {
                $writeErr('Error: procedures requires a subcommand (search, detail) or --validate-code <code_or_slug>.');
                return 2;
            }
            self::writeRaw($out, self::proceduresHelpText() . "\n");
            return 0;
        }

        $subcommand = $parsed['positional'][0];
        if ($subcommand === 'help') {
            self::writeRaw($out, self::proceduresHelpText() . "\n");
            return 0;
        }
        if ($subcommand === 'search') {
            return self::runProceduresSearch($parsed, $writeOut, $writeErr, $getEnv);
        }
        if ($subcommand === 'detail') {
            return self::runProceduresDetail($parsed, $writeOut, $writeErr, $getEnv);
        }

        $writeErr(sprintf(
            'Error: unknown procedures subcommand "%s". Expected search, detail, or --validate-code <code_or_slug>.',
            $subcommand
        ));
        return 2;
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): ?string $getEnv
     * @return array{ok: bool, client: ?DosLawClient, error: string, exit_code: int}
     */
    private static function createProceduresRestClient(array $parsed, callable $getEnv): array
    {
        $baseFlag = self::getFlag($parsed, 'base-url');
        $endpointFlag = self::getFlag($parsed, 'endpoint');
        if ($baseFlag !== null && $endpointFlag !== null && trim($baseFlag) !== trim($endpointFlag)) {
            return [
                'ok' => false,
                'client' => null,
                'error' => 'Error: conflicting --base-url and --endpoint values supplied; pass only one.',
                'exit_code' => 2,
            ];
        }
        $rawBaseUrl = $baseFlag ?? $endpointFlag ?? Version::DEFAULT_BASE_URL;
        $flagName = $baseFlag !== null ? '--base-url' : ($endpointFlag !== null ? '--endpoint' : '--base-url');
        $urlCheck = self::validateEndpointUrl($rawBaseUrl, $flagName);
        if (!$urlCheck['ok']) {
            return [
                'ok' => false,
                'client' => null,
                'error' => 'Error: ' . $urlCheck['error'],
                'exit_code' => 2,
            ];
        }

        $keyRes = self::resolveApiKey($parsed, $getEnv);
        if (!$keyRes['ok']) {
            return [
                'ok' => false,
                'client' => null,
                'error' => $keyRes['error'],
                'exit_code' => 1,
            ];
        }

        $client = new DosLawClient(
            apiKey: $keyRes['api_key'],
            baseUrl: $urlCheck['url'],
            maxRetries: 0,
        );
        return [
            'ok' => true,
            'client' => $client,
            'error' => '',
            'exit_code' => 0,
        ];
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): void $writeOut
     * @param callable(string): void $writeErr
     * @param callable(string): ?string $getEnv
     */
    private static function runProceduresSearch(array $parsed, callable $writeOut, callable $writeErr, callable $getEnv): int
    {
        $allowedFlags = [
            'q',
            'query',
            'level',
            'agency-code',
            'category',
            'full-process',
            'page',
            'page-size',
            'limit',
            'mock',
            'json',
            'base-url',
            'endpoint',
            'api-key',
            'api-key-env',
        ];
        if (!self::validateParsedFlags('procedures search', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        $isJson = self::hasBoolFlag($parsed, 'json');
        $isMock = self::hasBoolFlag($parsed, 'mock');

        if (count($parsed['positional']) > 2) {
            $writeErr(sprintf('Error: unexpected argument "%s" for procedures search.', $parsed['positional'][2]));
            return 2;
        }

        $posQuery = $parsed['positional'][1] ?? null;
        $flagQuery = self::getFlag($parsed, 'query');
        $flagQ = self::getFlag($parsed, 'q');
        if ($flagQuery !== null && $flagQ !== null) {
            $writeErr('Error: specify either --query or --q, not both.');
            return 2;
        }
        if ($posQuery !== null && ($flagQuery !== null || $flagQ !== null)) {
            $writeErr('Error: specify search query either positionally or via --query/--q, not both.');
            return 2;
        }

        $params = [];
        $rawQuery = $posQuery ?? $flagQuery ?? $flagQ;
        if ($rawQuery !== null) {
            $trimmed = trim($rawQuery);
            $len = self::utf8Length($trimmed);
            if ($len < 1 || $len > 200) {
                $writeErr('Error: query must be between 1 and 200 non-whitespace characters.');
                return 2;
            }
            $params['q'] = $trimmed;
        }

        $rawLevel = self::getFlag($parsed, 'level');
        if ($rawLevel !== null) {
            $normalized = strtolower(trim($rawLevel));
            if (!in_array($normalized, ['ministry', 'province', 'ward'], true)) {
                $writeErr('Error: --level must be one of ministry, province, ward.');
                return 2;
            }
            $params['level'] = $normalized;
        }

        $rawAgency = self::getFlag($parsed, 'agency-code');
        if ($rawAgency !== null) {
            $trimmed = trim($rawAgency);
            $len = self::utf8Length($trimmed);
            if ($len < 1 || $len > 64) {
                $writeErr('Error: --agency-code must be between 1 and 64 non-whitespace characters.');
                return 2;
            }
            $params['agency_code'] = $trimmed;
        }

        $rawCategory = self::getFlag($parsed, 'category');
        if ($rawCategory !== null) {
            $trimmed = trim($rawCategory);
            $len = self::utf8Length($trimmed);
            if ($len < 1 || $len > 200) {
                $writeErr('Error: --category must be between 1 and 200 non-whitespace characters.');
                return 2;
            }
            $params['category'] = $trimmed;
        }

        if (array_key_exists('full-process', $parsed['flags'])) {
            $params['full_process'] = $parsed['flags']['full-process'] === 'true';
        }

        $rawPage = self::getFlag($parsed, 'page');
        if ($rawPage !== null) {
            $page = self::parseIntInRange($rawPage, 1, 1000);
            if ($page === null) {
                $writeErr('Error: --page must be an integer between 1 and 1000.');
                return 2;
            }
            $params['page'] = $page;
        }

        $rawPageSize = self::getFlag($parsed, 'page-size');
        $rawLimit = self::getFlag($parsed, 'limit');
        if ($rawPageSize !== null && $rawLimit !== null) {
            $writeErr('Error: specify either --page-size or --limit, not both.');
            return 2;
        }
        $rawSize = $rawPageSize ?? $rawLimit;
        if ($rawSize !== null) {
            $flagName = $rawPageSize !== null ? '--page-size' : '--limit';
            $size = self::parseIntInRange($rawSize, 1, 50);
            if ($size === null) {
                $writeErr(sprintf('Error: %s must be an integer between 1 and 50.', $flagName));
                return 2;
            }
            $params['page_size'] = $size;
        }

        if ($isMock) {
            $mockResult = self::buildMockProceduresSearchResponse($params);
            $writeOut($isJson ? self::encodeJson($mockResult) : self::formatProceduresSearchSummary($mockResult));
            return 0;
        }

        $clientRes = self::createProceduresRestClient($parsed, $getEnv);
        if (!$clientRes['ok']) {
            $writeErr($clientRes['error']);
            return $clientRes['exit_code'];
        }

        try {
            /** @var DosLawClient $client */
            $client = $clientRes['client'];
            $result = $client->searchProcedures($params);
            $writeOut($isJson ? self::encodeJson($result) : self::formatProceduresSearchSummary($result));
            return 0;
        } catch (\Throwable $e) {
            $writeErr(self::formatCommandError('procedures search', $e));
            return 1;
        }
    }

    /**
     * @param array<string, mixed> $parsed
     * @param callable(string): void $writeOut
     * @param callable(string): void $writeErr
     * @param callable(string): ?string $getEnv
     */
    private static function runProceduresDetail(array $parsed, callable $writeOut, callable $writeErr, callable $getEnv): int
    {
        $allowedFlags = [
            'as-of',
            'as-of-date',
            'mock',
            'json',
            'base-url',
            'endpoint',
            'api-key',
            'api-key-env',
        ];
        if (!self::validateParsedFlags('procedures detail', $parsed, $allowedFlags, $writeErr)) {
            return 2;
        }

        $isJson = self::hasBoolFlag($parsed, 'json');
        $isMock = self::hasBoolFlag($parsed, 'mock');

        if (count($parsed['positional']) < 2) {
            $writeErr('Error: procedures detail requires a <code_or_slug> argument.');
            return 2;
        }
        if (count($parsed['positional']) > 2) {
            $writeErr(sprintf('Error: unexpected argument "%s" for procedures detail.', $parsed['positional'][2]));
            return 2;
        }

        $rawCode = $parsed['positional'][1];
        if (!Uri::isValidProcedureCodeOrSlug($rawCode)) {
            $writeErr(sprintf(
                'Error: invalid procedure code or slug "%s". %s',
                $rawCode,
                self::PROCEDURE_INVALID_CODE_REASON
            ));
            return 2;
        }
        $codeOrSlug = trim($rawCode);

        $flagAsOf = self::getFlag($parsed, 'as-of');
        $flagAsOfDate = self::getFlag($parsed, 'as-of-date');
        if ($flagAsOf !== null && $flagAsOfDate !== null) {
            $writeErr('Error: specify either --as-of or --as-of-date, not both.');
            return 2;
        }
        $asOfDate = null;
        $rawAsOf = $flagAsOf ?? $flagAsOfDate;
        if ($rawAsOf !== null) {
            if (!self::isValidIsoDate($rawAsOf)) {
                $writeErr('Error: --as-of must be a valid YYYY-MM-DD date.');
                return 2;
            }
            $asOfDate = trim($rawAsOf);
        }

        if ($isMock) {
            $mockDetail = self::buildMockProcedureDetailResponse($codeOrSlug, $asOfDate);
            $writeOut($isJson ? self::encodeJson($mockDetail) : self::formatProcedureDetailSummary($mockDetail));
            return 0;
        }

        $clientRes = self::createProceduresRestClient($parsed, $getEnv);
        if (!$clientRes['ok']) {
            $writeErr($clientRes['error']);
            return $clientRes['exit_code'];
        }

        try {
            /** @var DosLawClient $client */
            $client = $clientRes['client'];
            $options = $asOfDate !== null ? ['as_of_date' => $asOfDate] : [];
            $detail = $client->getProcedure($codeOrSlug, $options);
            $writeOut($isJson ? self::encodeJson($detail) : self::formatProcedureDetailSummary($detail));
            return 0;
        } catch (\Throwable $e) {
            $writeErr(self::formatCommandError('procedures detail', $e));
            return 1;
        }
    }

    /**
     * @return list<array<string, mixed>>
     */
    private static function mockProceduresCatalog(): array
    {
        return [
            [
                'id' => '019d2bfc-e1a1-723a-9dd8-0513fa05b150',
                'dvcqg_id' => '019d2bfc-e1a1-723a-9dd8-0513fa05b150',
                'procedure_code' => '2.002043',
                'slug' => '2-002043-dang-ky-thanh-lap-cong-ty-co-phan',
                'name' => 'Đăng ký thành lập công ty cổ phần',
                'formality_type' => 'STANDARD',
                'state' => 'UPDATED',
                'decision_number' => '2370/BTC-QĐ',
                'decision_date' => '2026-08-24',
                'publication_date' => '2026-08-27',
                'promulgating_agency_code' => 'G12',
                'promulgating_agency_name' => 'Bộ Tài chính',
                'executing_agencies' => 'Sở Tài chính các tỉnh, thành phố',
                'is_ministry' => false,
                'is_province' => true,
                'is_ward' => false,
                'is_other_agency' => false,
                'is_full_process' => true,
                'is_non_territorial' => false,
                'is_offline_only' => false,
                'categories' => ['Thành lập và hoạt động của doanh nghiệp'],
                'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043',
                'source_updated_at' => self::PROCEDURES_MOCK_UPDATED_AT,
                'legal_basis_count' => 2,
                'linked_legal_basis_count' => 2,
                'has_drift_alert' => true,
                'executing_agencies_details' => [
                    ['code' => 'G12.SO', 'name' => 'Cơ quan đăng ký kinh doanh cấp tỉnh (Sở Tài chính)'],
                ],
                'categories_details' => [
                    ['code' => 'DN-01', 'name' => 'Thành lập và hoạt động của doanh nghiệp'],
                ],
                'subject_types' => [
                    ['code' => 'DT1', 'name' => 'Công dân Việt Nam'],
                    ['code' => 'DT2', 'name' => 'Tổ chức, cá nhân trong nước và nước ngoài'],
                ],
                'results' => [
                    ['name' => 'Giấy chứng nhận đăng ký doanh nghiệp'],
                ],
                'execution_methods' => [
                    [
                        'submission_method' => 'ONLINE',
                        'processing_time' => 3,
                        'processing_time_unit' => 'WORKING_DAY',
                        'description' => 'Nộp hồ sơ qua Cổng Dịch vụ công quốc gia.',
                        'fees' => [
                            [
                                'type' => 'FEE',
                                'value' => 0,
                                'currency_name' => 'VNĐ',
                                'description' => 'Miễn lệ phí đăng ký doanh nghiệp qua mạng điện tử.',
                            ],
                        ],
                    ],
                ],
                'execution_steps' => [
                    [
                        'step_order' => 1,
                        'name' => 'Chuẩn bị và nộp hồ sơ đăng ký thành lập',
                        'description' => 'Chuẩn bị hồ sơ và nộp trực tuyến hoặc trực tiếp.',
                    ],
                    [
                        'step_order' => 2,
                        'name' => 'Tiếp nhận và trả kết quả',
                        'description' => 'Trong 03 ngày làm việc cấp Giấy chứng nhận đăng ký doanh nghiệp.',
                    ],
                ],
                'execution_cases' => [
                    [
                        'name' => 'Hồ sơ đăng ký thành lập mới',
                        'profile_components' => [
                            [
                                'profile_component_id' => '019fa6ef-0001-7000-8000-000000000001',
                                'code' => '000.00.00.G12-001',
                                'name' => 'Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.',
                                'original_qty' => 1,
                                'copy_qty' => 0,
                                'required' => true,
                                'attachments' => [
                                    [
                                        'id' => '019fa6f1-b43a-701e-8301-216a97fa1935',
                                        'file_name' => 'Mau-giay-de-nghi-DKDN.docx',
                                    ],
                                ],
                            ],
                        ],
                    ],
                ],
                'requirements_and_conditions' => 'Tên doanh nghiệp không trùng hoặc gây nhầm lẫn; ngành nghề không bị cấm.',
                'legal_bases' => [
                    [
                        'id' => '019fa6f0-0001-7000-8000-000000000001',
                        'raw_code' => '59/2020/QH14',
                        'doc_number' => '59/2020/QH14',
                        'title' => 'Luật Doanh nghiệp',
                        'ordinal' => 1,
                        'doc_uri' => 'vn/luat/2020/59-2020-qh14',
                        'linked_doc_title' => 'Luật Doanh nghiệp 2020',
                        'effectiveness_status' => 'amended',
                        'is_partially_repealed' => false,
                        'drift_alert' => true,
                        'drift_severity' => 'amended',
                        'drift_message' => 'Văn bản căn cứ pháp lý đã được sửa đổi, bổ sung.',
                    ],
                    [
                        'id' => '019fa6f0-0001-7000-8000-000000000002',
                        'raw_code' => '01/2021/NĐ-CP',
                        'doc_number' => '01/2021/NĐ-CP',
                        'title' => 'Nghị định về đăng ký doanh nghiệp',
                        'ordinal' => 2,
                        'doc_uri' => 'vn/nd/2021/01-2021-nd-cp',
                        'linked_doc_title' => 'Nghị định 01/2021/NĐ-CP về đăng ký doanh nghiệp',
                        'effectiveness_status' => 'expired',
                        'is_partially_repealed' => false,
                        'drift_alert' => true,
                        'drift_severity' => 'expired',
                        'drift_message' => 'Văn bản căn cứ pháp lý đã hết hiệu lực, được thay thế bởi Nghị định 168/2025/NĐ-CP từ ngày 2025-07-01.',
                    ],
                ],
                'attachments' => [
                    [
                        'id' => '019fa6f1-b43a-701e-8301-216a97fa1935',
                        'dvcqg_file_id' => 'file-2002043-01',
                        'file_name' => 'Mau-giay-de-nghi-DKDN.docx',
                        'component_name' => 'Giấy đề nghị đăng ký doanh nghiệp theo mẫu quy định.',
                        'case_name' => 'Hồ sơ đăng ký thành lập mới',
                        'storage_uri' => null,
                        'mime_type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                        'byte_size' => 48120,
                        'ordinal' => 1,
                    ],
                ],
                'as_of_date' => self::PROCEDURES_MOCK_AS_OF,
                'content_sha256' => self::PROCEDURES_MOCK_SHA256,
            ],
            [
                'id' => '019d2bfc-e1a1-723a-9dd8-0513fa05b151',
                'dvcqg_id' => '019d2bfc-e1a1-723a-9dd8-0513fa05b151',
                'procedure_code' => '1.004602',
                'slug' => '1-004602-cap-giay-phep-kinh-doanh-lu-hanh-quoc-te',
                'name' => 'Cấp Giấy phép kinh doanh dịch vụ lữ hành quốc tế',
                'formality_type' => 'STANDARD',
                'state' => 'PUBLISHED',
                'decision_number' => '1200/QĐ-BVHTTDL',
                'decision_date' => '2025-05-12',
                'publication_date' => '2025-05-15',
                'promulgating_agency_code' => 'G16',
                'promulgating_agency_name' => 'Bộ Văn hóa, Thể thao và Du lịch',
                'executing_agencies' => 'Cục Du lịch Quốc gia Việt Nam',
                'is_ministry' => true,
                'is_province' => false,
                'is_ward' => false,
                'is_other_agency' => false,
                'is_full_process' => true,
                'is_non_territorial' => false,
                'is_offline_only' => false,
                'categories' => ['Du lịch'],
                'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.004602',
                'source_updated_at' => self::PROCEDURES_MOCK_UPDATED_AT,
                'legal_basis_count' => 1,
                'linked_legal_basis_count' => 1,
                'has_drift_alert' => false,
                'executing_agencies_details' => [['code' => 'G16.CDL', 'name' => 'Cục Du lịch Quốc gia Việt Nam']],
                'categories_details' => [['code' => 'DL-01', 'name' => 'Du lịch']],
                'subject_types' => [['code' => 'DT2', 'name' => 'Doanh nghiệp']],
                'results' => [['name' => 'Giấy phép kinh doanh dịch vụ lữ hành quốc tế']],
                'execution_methods' => [
                    [
                        'submission_method' => 'ONLINE',
                        'processing_time' => 10,
                        'processing_time_unit' => 'WORKING_DAY',
                        'description' => 'Nộp trực tuyến qua Cổng Dịch vụ công quốc gia.',
                        'fees' => [
                            [
                                'type' => 'FEE',
                                'value' => 3000000,
                                'currency_name' => 'VNĐ',
                                'description' => 'Phí thẩm định cấp Giấy phép kinh doanh lữ hành quốc tế.',
                            ],
                        ],
                    ],
                ],
                'execution_steps' => [
                    [
                        'step_order' => 1,
                        'name' => 'Nộp hồ sơ đề nghị cấp phép',
                        'description' => 'Doanh nghiệp nộp hồ sơ đến Cục Du lịch Quốc gia Việt Nam.',
                    ],
                ],
                'execution_cases' => [],
                'requirements_and_conditions' => 'Ký quỹ kinh doanh dịch vụ lữ hành quốc tế tại ngân hàng theo quy định.',
                'legal_bases' => [
                    [
                        'id' => '019fa6f0-0002-7000-8000-000000000001',
                        'raw_code' => '09/2017/QH14',
                        'doc_number' => '09/2017/QH14',
                        'title' => 'Luật Du lịch',
                        'ordinal' => 1,
                        'doc_uri' => 'vn/luat/2017/09-2017-qh14',
                        'linked_doc_title' => 'Luật Du lịch 2017',
                        'effectiveness_status' => 'effective',
                        'is_partially_repealed' => false,
                        'drift_alert' => false,
                        'drift_severity' => null,
                        'drift_message' => null,
                    ],
                ],
                'attachments' => [],
                'as_of_date' => self::PROCEDURES_MOCK_AS_OF,
                'content_sha256' => self::PROCEDURES_MOCK_SHA256,
            ],
            [
                'id' => '019d2bfc-e1a1-723a-9dd8-0513fa05b152',
                'dvcqg_id' => '019d2bfc-e1a1-723a-9dd8-0513fa05b152',
                'procedure_code' => '1.001193',
                'slug' => '1-001193-dang-ky-khai-sinh',
                'name' => 'Đăng ký khai sinh',
                'formality_type' => 'STANDARD',
                'state' => 'PUBLISHED',
                'decision_number' => '1872/QĐ-BTP',
                'decision_date' => '2024-09-04',
                'publication_date' => '2024-09-05',
                'promulgating_agency_code' => 'G18',
                'promulgating_agency_name' => 'Bộ Tư pháp',
                'executing_agencies' => 'Ủy ban nhân dân cấp xã',
                'is_ministry' => false,
                'is_province' => false,
                'is_ward' => true,
                'is_other_agency' => false,
                'is_full_process' => false,
                'is_non_territorial' => false,
                'is_offline_only' => false,
                'categories' => ['Hộ tịch'],
                'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.001193',
                'source_updated_at' => self::PROCEDURES_MOCK_UPDATED_AT,
                'legal_basis_count' => 1,
                'linked_legal_basis_count' => 1,
                'has_drift_alert' => false,
                'executing_agencies_details' => [['code' => 'G18.XA', 'name' => 'Ủy ban nhân dân cấp xã']],
                'categories_details' => [['code' => 'HT-01', 'name' => 'Hộ tịch']],
                'subject_types' => [['code' => 'DT1', 'name' => 'Công dân Việt Nam']],
                'results' => [['name' => 'Giấy khai sinh']],
                'execution_methods' => [
                    [
                        'submission_method' => 'DIRECT',
                        'processing_time' => 1,
                        'processing_time_unit' => 'WORKING_DAY',
                        'description' => 'Nộp trực tiếp tại UBND cấp xã hoặc trực tuyến.',
                        'fees' => [
                            [
                                'type' => 'FEE',
                                'value' => 0,
                                'currency_name' => 'VNĐ',
                                'description' => 'Miễn lệ phí đăng ký khai sinh đúng hạn.',
                            ],
                        ],
                    ],
                ],
                'execution_steps' => [
                    [
                        'step_order' => 1,
                        'name' => 'Nộp tờ khai đăng ký khai sinh',
                        'description' => 'Người đi đăng ký nộp tờ khai và giấy chứng sinh.',
                    ],
                ],
                'execution_cases' => [],
                'requirements_and_conditions' => null,
                'legal_bases' => [
                    [
                        'id' => '019fa6f0-0003-7000-8000-000000000001',
                        'raw_code' => '60/2014/QH13',
                        'doc_number' => '60/2014/QH13',
                        'title' => 'Luật Hộ tịch',
                        'ordinal' => 1,
                        'doc_uri' => 'vn/luat/2014/60-2014-qh13',
                        'linked_doc_title' => 'Luật Hộ tịch 2014',
                        'effectiveness_status' => 'effective',
                        'is_partially_repealed' => false,
                        'drift_alert' => false,
                        'drift_severity' => null,
                        'drift_message' => null,
                    ],
                ],
                'attachments' => [],
                'as_of_date' => self::PROCEDURES_MOCK_AS_OF,
                'content_sha256' => self::PROCEDURES_MOCK_SHA256,
            ],
        ];
    }

    /**
     * @param array<string, mixed> $detail
     * @return array<string, mixed>
     */
    private static function procedureDetailToSummary(array $detail): array
    {
        $detailOnly = [
            'executing_agencies_details',
            'categories_details',
            'subject_types',
            'results',
            'execution_methods',
            'execution_steps',
            'execution_cases',
            'requirements_and_conditions',
            'legal_bases',
            'attachments',
            'as_of_date',
            'content_sha256',
        ];
        foreach ($detailOnly as $key) {
            unset($detail[$key]);
        }
        return $detail;
    }

    /**
     * @param array<string, mixed> $params
     * @return array<string, mixed>
     */
    private static function buildMockProceduresSearchResponse(array $params): array
    {
        $qLower = isset($params['q']) ? self::utf8Lower((string) $params['q']) : null;
        $level = $params['level'] ?? null;
        $agencyUpper = isset($params['agency_code']) ? strtoupper((string) $params['agency_code']) : null;
        $categoryLower = isset($params['category']) ? self::utf8Lower((string) $params['category']) : null;
        $fullProcess = array_key_exists('full_process', $params) ? (bool) $params['full_process'] : null;

        $filtered = [];
        foreach (self::mockProceduresCatalog() as $item) {
            if ($level === 'ministry' && !($item['is_ministry'] ?? false)) {
                continue;
            }
            if ($level === 'province' && !($item['is_province'] ?? false)) {
                continue;
            }
            if ($level === 'ward' && !($item['is_ward'] ?? false)) {
                continue;
            }
            if ($agencyUpper !== null && strtoupper((string) ($item['promulgating_agency_code'] ?? '')) !== $agencyUpper) {
                continue;
            }
            if ($categoryLower !== null) {
                $matched = false;
                foreach (($item['categories'] ?? []) as $cat) {
                    if (str_contains(self::utf8Lower((string) $cat), $categoryLower)) {
                        $matched = true;
                        break;
                    }
                }
                if (!$matched) {
                    continue;
                }
            }
            if ($fullProcess !== null && (bool) ($item['is_full_process'] ?? false) !== $fullProcess) {
                continue;
            }
            if ($qLower !== null) {
                $hayParts = array_merge(
                    [
                        (string) ($item['procedure_code'] ?? ''),
                        (string) ($item['slug'] ?? ''),
                        (string) ($item['name'] ?? ''),
                        (string) ($item['promulgating_agency_name'] ?? ''),
                    ],
                    $item['categories'] ?? []
                );
                $hay = self::utf8Lower(implode(' ', $hayParts));
                if (!str_contains($hay, $qLower)) {
                    continue;
                }
            }
            $filtered[] = self::procedureDetailToSummary($item);
        }

        $page = isset($params['page']) ? (int) $params['page'] : 1;
        $pageSize = isset($params['page_size']) ? (int) $params['page_size'] : 20;
        $totalItems = count($filtered);
        $totalPages = $totalItems === 0 ? 0 : (int) ceil($totalItems / $pageSize);
        $start = ($page - 1) * $pageSize;
        $items = array_slice($filtered, $start, $pageSize);

        return [
            'items' => array_values($items),
            'pagination' => [
                'page' => $page,
                'page_size' => $pageSize,
                'total_items' => $totalItems,
                'total_pages' => $totalPages,
            ],
            'filters' => [
                'q' => $params['q'] ?? null,
                'level' => $level,
                'agency_code' => $params['agency_code'] ?? null,
                'category' => $params['category'] ?? null,
                'full_process' => $fullProcess,
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function buildMockProcedureDetailResponse(string $codeOrSlug, ?string $asOfDate): array
    {
        $target = strtolower($codeOrSlug);
        $effectiveAsOf = $asOfDate ?? self::PROCEDURES_MOCK_AS_OF;
        $catalog = self::mockProceduresCatalog();
        foreach ($catalog as $item) {
            if (
                strtolower((string) $item['procedure_code']) === $target
                || strtolower((string) $item['slug']) === $target
            ) {
                $item['as_of_date'] = $effectiveAsOf;
                return $item;
            }
        }
        $fallback = $catalog[0];
        $fallback['procedure_code'] = $codeOrSlug;
        $fallback['slug'] = trim((string) preg_replace('/[^a-z0-9]+/', '-', $target), '-');
        $fallback['name'] = sprintf('Thủ tục hành chính %s (mock fixture)', $codeOrSlug);
        $fallback['source_url'] = 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=' . rawurlencode($codeOrSlug);
        $fallback['as_of_date'] = $effectiveAsOf;
        return $fallback;
    }

    /**
     * @param array<string, mixed> $output
     */
    private static function formatProceduresSearchSummary(array $output): string
    {
        $items = is_array($output['items'] ?? null) ? $output['items'] : [];
        $pagination = is_array($output['pagination'] ?? null) ? $output['pagination'] : [];
        $page = (int) ($pagination['page'] ?? 1);
        $pageSize = (int) ($pagination['page_size'] ?? 20);
        $totalItems = (int) ($pagination['total_items'] ?? count($items));
        $totalPages = max(1, (int) ($pagination['total_pages'] ?? 1));

        $lines = [
            sprintf(
                'Vietnam Administrative Procedures (TTHC) — %d matching item(s) (page %d/%d, page_size %d)',
                $totalItems,
                $page,
                $totalPages,
                $pageSize
            ),
        ];
        if ($items === []) {
            $lines[] = '';
            $lines[] = 'No matching administrative procedures found.';
            return implode("\n", $lines);
        }
        $lines[] = '';
        $lines[] = 'Items:';
        foreach ($items as $idx => $item) {
            $levels = [];
            if (!empty($item['is_ministry'])) {
                $levels[] = 'ministry';
            }
            if (!empty($item['is_province'])) {
                $levels[] = 'province';
            }
            if (!empty($item['is_ward'])) {
                $levels[] = 'ward';
            }
            $levelLabel = $levels !== [] ? implode('/', $levels) : 'other';
            $drift = !empty($item['has_drift_alert']) ? ' [DRIFT ALERT]' : '';
            $agency = !empty($item['promulgating_agency_name']) ? (string) $item['promulgating_agency_name'] : 'n/a';
            $fullProc = !empty($item['is_full_process']) ? 'yes' : 'no';
            $linked = (int) ($item['linked_legal_basis_count'] ?? 0);
            $total = (int) ($item['legal_basis_count'] ?? 0);
            $lines[] = sprintf('  %d. %s — %s%s', $idx + 1, (string) ($item['procedure_code'] ?? ''), (string) ($item['name'] ?? ''), $drift);
            $lines[] = sprintf(
                '     Agency: %s | Level: %s | Full-process: %s | Legal bases: %d/%d',
                $agency,
                $levelLabel,
                $fullProc,
                $linked,
                $total
            );
        }
        return implode("\n", $lines);
    }

    /**
     * @param array<string, mixed> $detail
     */
    private static function formatProcedureDetailSummary(array $detail): string
    {
        $agencyName = !empty($detail['promulgating_agency_name']) ? (string) $detail['promulgating_agency_name'] : 'n/a';
        $agencyCode = !empty($detail['promulgating_agency_code']) ? sprintf(' (%s)', (string) $detail['promulgating_agency_code']) : '';
        $fullProc = !empty($detail['is_full_process']) ? 'yes' : 'no';
        $driftAlert = !empty($detail['has_drift_alert']) ? 'YES' : 'no';
        $lines = [
            sprintf('Procedure: %s — %s', (string) ($detail['procedure_code'] ?? ''), (string) ($detail['name'] ?? '')),
            sprintf('Slug: %s', (string) ($detail['slug'] ?? '')),
            sprintf('Agency: %s%s', $agencyName, $agencyCode),
            sprintf('As of: %s', (string) ($detail['as_of_date'] ?? '')),
            sprintf('Full-process online: %s | Drift alert: %s', $fullProc, $driftAlert),
            sprintf('Source URL: %s', (string) ($detail['source_url'] ?? '')),
        ];
        $bases = is_array($detail['legal_bases'] ?? null) ? $detail['legal_bases'] : [];
        if ($bases !== []) {
            $lines[] = '';
            $lines[] = 'Legal Bases:';
            foreach ($bases as $basis) {
                $uri = !empty($basis['doc_uri']) ? sprintf(' (%s)', (string) $basis['doc_uri']) : '';
                $drift = !empty($basis['drift_alert'])
                    ? sprintf(' [DRIFT: %s]', (string) ($basis['drift_severity'] ?? 'alert'))
                    : '';
                $lines[] = sprintf(
                    '  - %s: %s%s%s',
                    (string) ($basis['doc_number'] ?? ''),
                    (string) ($basis['title'] ?? ''),
                    $uri,
                    $drift
                );
            }
        }
        $steps = is_array($detail['execution_steps'] ?? null) ? $detail['execution_steps'] : [];
        if ($steps !== []) {
            $lines[] = '';
            $lines[] = 'Execution Steps:';
            foreach ($steps as $step) {
                $title = !empty($step['name']) ? sprintf('%s: ', (string) $step['name']) : '';
                $lines[] = sprintf(
                    '  %d. %s%s',
                    (int) ($step['step_order'] ?? 0),
                    $title,
                    (string) ($step['description'] ?? '')
                );
            }
        }
        return implode("\n", $lines);
    }
}
