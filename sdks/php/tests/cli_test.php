<?php

declare(strict_types=1);

require_once __DIR__ . '/../src/Autoload.php';

use Dos\Law\Cli;
use Dos\Law\Version;

$passed = 0;
$failed = 0;

function assertTrue(bool $cond, string $message): void
{
    if (!$cond) {
        throw new \RuntimeException('Assertion failed: ' . $message);
    }
}

function assertSame(mixed $expected, mixed $actual, string $message): void
{
    if ($expected !== $actual) {
        throw new \RuntimeException(sprintf(
            "Assertion failed: %s\n  Expected: %s\n  Actual:   %s",
            $message,
            var_export($expected, true),
            var_export($actual, true)
        ));
    }
}

function runTest(string $name, callable $fn): void
{
    global $passed, $failed;
    try {
        $fn();
        $passed++;
        echo "[PASS] {$name}\n";
    } catch (\Throwable $e) {
        $failed++;
        fwrite(STDERR, "[FAIL] {$name}: {$e->getMessage()}\n");
    }
}

/**
 * Execute `bin/dos-law-check` as a real subprocess.
 *
 * @param list<string> $args
 * @param array<string, ?string> $envOverrides
 * @return array{exit_code: int, stdout: string, stderr: string}
 */
function runCliSubprocess(array $args, array $envOverrides = []): array
{
    $bin = realpath(__DIR__ . '/../bin/dos-law-check');
    assertTrue(is_string($bin) && is_file($bin), 'bin/dos-law-check must exist');

    $env = getenv();
    if (!is_array($env)) {
        $env = [];
    }
    unset($env['DOS_API_KEY']);
    foreach ($envOverrides as $k => $v) {
        if ($v === null) {
            unset($env[$k]);
        } else {
            $env[$k] = $v;
        }
    }

    $cmd = array_merge([PHP_BINARY, $bin], $args);
    $descriptors = [
        0 => ['pipe', 'r'],
        1 => ['pipe', 'w'],
        2 => ['pipe', 'w'],
    ];
    $pipes = [];
    $proc = proc_open($cmd, $descriptors, $pipes, dirname(__DIR__), $env);
    assertTrue(is_resource($proc), 'proc_open must succeed for bin/dos-law-check');

    fclose($pipes[0]);
    $stdout = stream_get_contents($pipes[1]);
    $stderr = stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    $exitCode = proc_close($proc);

    return [
        'exit_code' => $exitCode,
        'stdout' => is_string($stdout) ? $stdout : '',
        'stderr' => is_string($stderr) ? $stderr : '',
    ];
}

/**
 * Start a custom ephemeral loopback PHP server for catalog/templates E2E tests.
 *
 * @return array{proc: resource, pipes: array<int, resource>, router: string, counter: string, base_url: string}
 */
function startCustomLoopbackServer(string $routerCode): array
{
    $sock = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
    assertTrue(is_resource($sock), "Failed to bind loopback socket: {$errstr}");
    $name = (string) stream_socket_get_name($sock, false);
    fclose($sock);
    $port = (int) substr($name, (int) strrpos($name, ':') + 1);

    $token = bin2hex(random_bytes(8));
    $router = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'dos_law_cli_test_router_' . $token . '.php';
    $counter = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'dos_law_cli_test_hits_' . $token . '.log';
    file_put_contents($counter, '');
    file_put_contents($router, str_replace('__COUNTER_FILE__', var_export($counter, true), $routerCode));

    $descriptors = [
        0 => ['pipe', 'r'],
        1 => ['pipe', 'w'],
        2 => ['pipe', 'w'],
    ];
    $pipes = [];
    $proc = proc_open([PHP_BINARY, '-S', "127.0.0.1:{$port}", $router], $descriptors, $pipes);
    assertTrue(is_resource($proc), 'Failed to start test loopback server');
    fclose($pipes[0]);
    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);

    $deadline = hrtime(true) + 3_000_000_000;
    $ready = false;
    while (hrtime(true) < $deadline) {
        $conn = @fsockopen('127.0.0.1', $port, $errno, $errstr, 0.1);
        if (is_resource($conn)) {
            fclose($conn);
            $ready = true;
            break;
        }
        usleep(20_000);
    }
    $srv = [
        'proc' => $proc,
        'pipes' => $pipes,
        'router' => $router,
        'counter' => $counter,
        'base_url' => "http://127.0.0.1:{$port}/v1/law",
    ];
    if (!$ready) {
        stopCustomLoopbackServer($srv);
    }
    assertTrue($ready, 'Custom loopback server did not become ready in time');

    return $srv;
}

/**
 * @param array{proc: resource, pipes: array<int, resource>, router: string, counter: string} $srv
 */
function stopCustomLoopbackServer(array $srv): void
{
    foreach ($srv['pipes'] as $p) {
        if (is_resource($p)) {
            @fclose($p);
        }
    }
    if (is_resource($srv['proc'])) {
        @proc_terminate($srv['proc']);
        usleep(50_000);
        $st = @proc_get_status($srv['proc']);
        if (is_array($st) && ($st['running'] ?? false)) {
            @proc_terminate($srv['proc'], 9);
        }
        @proc_close($srv['proc']);
    }
    @unlink($srv['router']);
    @unlink($srv['counter']);
}

const FAKE_SECRET = 'dos_sk_php_cli_test_secret_9876543210';

runTest('--version, -V, --help, -h, and unknown command handling', static function (): void {
    $v1 = runCliSubprocess(['--version']);
    assertSame(0, $v1['exit_code'], '--version exit code');
    assertSame('dos-law-check ' . Version::SDK_VERSION, trim($v1['stdout']), '--version output');

    $v2 = runCliSubprocess(['-V']);
    assertSame(0, $v2['exit_code'], '-V exit code');
    assertSame('dos-law-check ' . Version::SDK_VERSION, trim($v2['stdout']), '-V output');

    $h = runCliSubprocess(['--help']);
    assertSame(0, $h['exit_code'], '--help exit code');
    assertTrue(str_contains($h['stdout'], 'doctor'), '--help mentions doctor');
    assertTrue(str_contains($h['stdout'], 'mcp-test'), '--help mentions mcp-test');
    assertTrue(str_contains($h['stdout'], 'templates'), '--help mentions templates');
    assertTrue(str_contains($h['stdout'], 'catalog'), '--help mentions catalog');
    assertTrue(str_contains($h['stdout'], 'hs'), '--help mentions hs');

    $unk = runCliSubprocess(['unknown-' . FAKE_SECRET], ['DOS_API_KEY' => FAKE_SECRET]);
    assertSame(2, $unk['exit_code'], 'unknown command exit code');
    assertTrue(!str_contains($unk['stderr'], FAKE_SECRET), 'unknown command must redact secret');
    assertTrue(str_contains($unk['stderr'], 'dos_sk_[REDACTED]'), 'unknown command redacts dos_sk_ pattern');
});

runTest('doctor --mock --json passes all checks, reports version, and redacts secrets', static function (): void {
    $beforeRouters = glob(sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'dos_law_mock_*.php') ?: [];

    $res = runCliSubprocess(['doctor', '--mock', '--json'], ['DOS_API_KEY' => FAKE_SECRET]);
    assertSame(0, $res['exit_code'], 'doctor --mock --json exit code; stderr: ' . $res['stderr']);
    assertTrue(!str_contains($res['stdout'], FAKE_SECRET), 'doctor stdout must not leak DOS_API_KEY');
    assertTrue(!str_contains($res['stderr'], FAKE_SECRET), 'doctor stderr must not leak DOS_API_KEY');

    $report = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame(true, $report['ok'], 'doctor report.ok');
    assertSame('mock', $report['mode'], 'doctor report.mode');
    assertSame(Version::SDK_VERSION, $report['version'], 'doctor report.version');
    assertSame(Version::SDK_VERSION, $report['sdk_version'], 'doctor report.sdk_version');
    assertTrue(is_array($report['checks']) && count($report['checks']) >= 6, 'doctor report.checks');

    $byName = [];
    foreach ($report['checks'] as $c) {
        $byName[$c['name']] = $c;
    }
    assertSame('pass', $byName['rest_health']['status'] ?? null, 'rest_health must pass');
    assertSame('pass', $byName['mcp_handshake']['status'] ?? null, 'mcp_handshake must pass');
    assertSame(22, $byName['mcp_handshake']['details']['tool_count'] ?? null, 'mcp_handshake 22 tools');

    $afterRouters = glob(sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'dos_law_mock_*.php') ?: [];
    assertSame(count($beforeRouters), count($afterRouters), 'doctor --mock must unlink temporary router script');
});

runTest('doctor --offline --json skips network probes and enforces strict URL policy', static function (): void {
    $res = runCliSubprocess(['doctor', '--offline', '--json']);
    assertSame(0, $res['exit_code'], 'doctor --offline --json exit code');
    $report = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame(true, $report['ok'], 'doctor offline ok');
    assertSame('offline', $report['mode'], 'doctor offline mode');
    assertSame(Version::SDK_VERSION, $report['version'], 'doctor offline version');

    $byName = [];
    foreach ($report['checks'] as $c) {
        $byName[$c['name']] = $c;
    }
    assertSame('skip', $byName['rest_health']['status'] ?? null, 'rest_health skipped in offline');
    assertSame('skip', $byName['mcp_handshake']['status'] ?? null, 'mcp_handshake skipped in offline');

    $badUrl = runCliSubprocess(['doctor', '--offline', '--base-url', 'http://example.com/v1/law', '--json']);
    assertSame(1, $badUrl['exit_code'], 'doctor rejects cleartext non-loopback http://');
    $badReport = json_decode($badUrl['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame(false, $badReport['ok'], 'doctor bad url report.ok=false');

    $conflict = runCliSubprocess(['doctor', '--mock', '--offline']);
    assertSame(2, $conflict['exit_code'], 'doctor --mock --offline mutually exclusive');
});

runTest('mcp-test --mock --all --json verifies 20 canonical tools & 6 safe read-only calls', static function (): void {
    $beforeRouters = glob(sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'dos_law_mock_*.php') ?: [];

    $res = runCliSubprocess(['mcp-test', '--mock', '--all', '--json'], ['DOS_API_KEY' => FAKE_SECRET]);
    assertSame(0, $res['exit_code'], 'mcp-test --mock --all --json exit code; stderr: ' . $res['stderr']);
    assertTrue(!str_contains($res['stdout'], FAKE_SECRET), 'mcp-test stdout must not leak secret');
    assertTrue(!str_contains($res['stderr'], FAKE_SECRET), 'mcp-test stderr must not leak secret');

    $report = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame(true, $report['ok'], 'mcp-test report.ok');
    assertSame('mock', $report['mode'], 'mcp-test report.mode');
    assertSame(Version::MCP_PROTOCOL_VERSION, $report['protocol_version'], 'mcp-test protocol_version');
    assertSame(22, $report['tool_count'], 'mcp-test tool_count');
    assertSame(22, $report['expected_tool_count'], 'mcp-test expected_tool_count');
    assertSame([], $report['missing_tools'], 'mcp-test missing_tools');

    $expectedSteps = [
        'initialize',
        'tools/list',
        'tools/call:search_laws',
        'tools/call:verify_citation',
        'tools/call:check_effectiveness',
        'tools/call:assess_regulatory_impact',
        'tools/call:search_precedents',
        'tools/call:search_templates',
    ];
    $actualSteps = array_map(static fn (array $s): string => (string) $s['name'], $report['steps']);
    assertSame($expectedSteps, $actualSteps, 'mcp-test exact step list');
    foreach ($report['steps'] as $step) {
        assertSame(true, $step['ok'], 'mcp-test step ok: ' . $step['name']);
    }

    // Refuse mutating tool
    $mut = runCliSubprocess(['mcp-test', '--mock', '--tool', 'subscribe_changes']);
    assertSame(2, $mut['exit_code'], 'mcp-test refuses subscribe_changes');

    // Reject non-object JSON --args (including empty array [])
    $arrArgs = runCliSubprocess(['mcp-test', '--mock', '--tool', 'search_laws', '--args', '[]']);
    assertSame(2, $arrArgs['exit_code'], 'mcp-test rejects array JSON in --args');

    // Reject cleartext non-loopback http:// pre-HTTP
    $badUrl = runCliSubprocess(['mcp-test', '--mcp-url', 'http://example.com/mcp/law', '--api-key', FAKE_SECRET]);
    assertSame(2, $badUrl['exit_code'], 'mcp-test rejects non-loopback http://');
    assertTrue(!str_contains($badUrl['stderr'], FAKE_SECRET), 'mcp-test bad url redacts secret');

    $afterRouters = glob(sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'dos_law_mock_*.php') ?: [];
    assertSame(count($beforeRouters), count($afterRouters), 'mcp-test --mock must unlink temporary router script');
});

runTest('templates --validate-id and --check-url enforce strict offline rules', static function (): void {
    $validIds = ['proc:1.002345', 'app:ver-2026-01', 'curated:hop-dong-lao-dong'];
    foreach ($validIds as $id) {
        $res = runCliSubprocess(['templates', '--validate-id', $id, '--json']);
        assertSame(0, $res['exit_code'], "valid template ID {$id} must exit 0");
        $parsed = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame(true, $parsed['valid'], "valid=true for {$id}");
    }

    $invalidIds = ['bad', 'proc:../etc', 'curated:UPPER', 'unknown:12345'];
    foreach ($invalidIds as $id) {
        $res = runCliSubprocess(['templates', '--validate-id', $id, '--json']);
        assertSame(1, $res['exit_code'], "invalid template ID {$id} must exit 1");
        $parsed = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame(false, $parsed['valid'], "valid=false for {$id}");
    }

    $validUrls = [
        'https://dichvucong.gov.vn/files/mau-01.docx',
        'https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx',
        'https://quochoi.vn/documents/bieu-mau.pdf',
    ];
    foreach ($validUrls as $url) {
        $res = runCliSubprocess(['templates', '--check-url', $url, '--json']);
        assertSame(0, $res['exit_code'], "valid gov URL {$url} must exit 0");
        $parsed = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame(true, $parsed['valid'], "valid=true for {$url}");
    }

    $rejectedUrls = [
        'http://dichvucong.gov.vn/files/mau-01.docx',
        'javascript:alert(1)',
        'https://user:pass@dichvucong.gov.vn/f.pdf',
        'https://evil.example.com/dichvucong.gov.vn/f.pdf',
        'https://dichvucong.gov.vn:8443/f.pdf',
    ];
    foreach ($rejectedUrls as $url) {
        $res = runCliSubprocess(['templates', '--check-url', $url, '--json']);
        assertSame(1, $res['exit_code'], "rejected URL {$url} must exit 1");
        $parsed = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame(false, $parsed['valid'], "valid=false for {$url}");
    }
});

runTest('catalog enforces q > 160 pre-HTTP exit 2, degraded warning, and secret redaction', static function (): void {
    $routerCode = <<<'PHP'
<?php
declare(strict_types=1);
$counterFile = __COUNTER_FILE__;
$uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
file_put_contents($counterFile, $uri . "\n", FILE_APPEND);
$path = (string) parse_url($uri, PHP_URL_PATH);

if (str_ends_with($path, '/docx')) {
    header('Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    header('Content-Disposition: attachment; filename="../evil/hop-dong.docx"');
    header('X-Request-Id: req_docx_test_001');
    http_response_code(200);
    echo "PK\x03\x04mock-docx-binary-content";
    return true;
}

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
http_response_code(200);
echo json_encode([
    'as_of_date' => '2026-01-01',
    'degraded' => true,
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
    'pagination' => ['page' => 1, 'limit' => 10, 'total_items' => 1, 'total_pages' => 1],
    'facets' => ['total_documents' => 1],
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
return true;
PHP;

    $srv = startCustomLoopbackServer($routerCode);
    $tmpOut = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'dos_law_docx_' . bin2hex(random_bytes(6)) . '.docx';
    try {
        $baseUrl = $srv['base_url'];

        // 1. q > 160 ASCII chars rejected BEFORE HTTP call with exit code 2
        $over160 = str_repeat('a', 161);
        $longRes = runCliSubprocess(
            ['catalog', '--q', $over160, '--base-url', $baseUrl],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(2, $longRes['exit_code'], 'catalog q>160 must exit 2');
        assertSame('', trim((string) file_get_contents($srv['counter'])), 'catalog q>160 must make zero HTTP requests');
        assertTrue(!str_contains($longRes['stderr'], FAKE_SECRET), 'catalog q>160 must not leak secret');

        // 2. q > 160 multibyte Vietnamese chars rejected BEFORE HTTP call with exit code 2
        $over160Vi = str_repeat('đ', 161);
        $longViRes = runCliSubprocess(
            ['catalog', '--q', $over160Vi, '--base-url', $baseUrl],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(2, $longViRes['exit_code'], 'catalog multibyte q>160 must exit 2');
        assertSame('', trim((string) file_get_contents($srv['counter'])), 'catalog multibyte q>160 must make zero HTTP requests');

        // 3. Conflicting positional and --q rejected BEFORE HTTP call with exit code 2
        $conflictRes = runCliSubprocess(
            ['catalog', 'hóa đơn', '--q', 'thuế GTGT', '--base-url', $baseUrl],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(2, $conflictRes['exit_code'], 'catalog conflicting q must exit 2');
        assertSame('', trim((string) file_get_contents($srv['counter'])), 'catalog conflicting q must make zero HTTP requests');

        // 4. Non-loopback cleartext http:// rejected BEFORE HTTP call with exit code 2
        $badScheme = runCliSubprocess(
            ['catalog', '--q', 'thuế', '--base-url', 'http://api.example.com/v1/law'],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(2, $badScheme['exit_code'], 'catalog non-loopback http:// must exit 2');

        // 5. Human output forwards trimmed q and emits exact degraded warning
        $humanRes = runCliSubprocess(
            ['catalog', '--q', '  hóa đơn  ', '--limit', '10', '--offset', '0', '--base-url', $baseUrl],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $humanRes['exit_code'], 'catalog human exit 0; stderr: ' . $humanRes['stderr']);
        assertTrue(str_contains($humanRes['stdout'], Cli::DEGRADED_WARNING_LINE), 'catalog human stdout includes degraded warning');
        assertTrue(str_contains($humanRes['stderr'], Cli::DEGRADED_WARNING_LINE), 'catalog human stderr includes degraded warning');
        assertTrue(!str_contains($humanRes['stdout'], FAKE_SECRET), 'catalog human stdout redacts secret');
        assertTrue(!str_contains($humanRes['stderr'], FAKE_SECRET), 'catalog human stderr redacts secret');

        // 6. --json output keeps stdout pure JSON while emitting degraded warning to stderr
        $jsonRes = runCliSubprocess(
            ['catalog', '--q', 'hóa đơn', '--base-url', $baseUrl, '--json'],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $jsonRes['exit_code'], 'catalog --json exit 0');
        assertTrue(!str_contains($jsonRes['stdout'], Cli::DEGRADED_WARNING_LINE), 'catalog --json stdout must stay pure JSON');
        assertTrue(str_contains($jsonRes['stderr'], Cli::DEGRADED_WARNING_LINE), 'catalog --json stderr emits degraded warning');
        $parsed = json_decode($jsonRes['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame(true, $parsed['degraded'], 'catalog --json preserves degraded: true');

        // 7. templates --docx downloads PKZIP, sanitizes filename, and enforces --force
        $docxRes = runCliSubprocess(
            ['templates', '--docx', 'curated:hop-dong-dich-vu', '--out', $tmpOut, '--base-url', $baseUrl, '--json'],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $docxRes['exit_code'], 'templates --docx exit 0; stderr: ' . $docxRes['stderr']);
        $docxJson = json_decode($docxRes['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame(true, $docxJson['ok'], 'templates --docx ok');
        assertSame('hop-dong-dich-vu.docx', $docxJson['filename'], 'templates --docx falls back safely on traversal Content-Disposition');
        assertSame(
            'hop-dong.docx',
            Cli::sanitizeDownloadFilename('../evil/hop-dong.docx', 'curated:hop-dong-dich-vu'),
            'sanitizeDownloadFilename strips directory traversal segments'
        );
        assertTrue(is_file($tmpOut) && str_starts_with((string) file_get_contents($tmpOut), "PK\x03\x04"), 'written docx has PKZIP header');

        // Second write without --force must fail
        $noForce = runCliSubprocess(
            ['templates', '--docx', 'curated:hop-dong-dich-vu', '--out', $tmpOut, '--base-url', $baseUrl],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(1, $noForce['exit_code'], 'templates --docx refuses overwrite without --force');

        // With --force must succeed
        $withForce = runCliSubprocess(
            ['templates', '--docx', 'curated:hop-dong-dich-vu', '--out', $tmpOut, '--force', '--base-url', $baseUrl],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $withForce['exit_code'], 'templates --docx overwrites with --force');
    } finally {
        @unlink($tmpOut);
        stopCustomLoopbackServer($srv);
    }
});

runTest('secret redaction covers dos_sk_, Bearer, Authorization, X-API-Key, and zero retired host refs', static function (): void {
    $raw = 'Authorization: Bearer my_tok_123 X-API-Key: key_abc dos_sk_live_abc12345 custom_secret_999';
    $redacted = Cli::redactSecrets($raw, ['custom_secret_999']);
    assertTrue(!str_contains($redacted, 'my_tok_123'), 'redacts Bearer token');
    assertTrue(!str_contains($redacted, 'key_abc'), 'redacts X-API-Key');
    assertTrue(!str_contains($redacted, 'dos_sk_live_abc12345'), 'redacts dos_sk_ key');
    assertTrue(!str_contains($redacted, 'custom_secret_999'), 'redacts literal secret');

    $retiredHost = 'law' . '.dos.ai';
    $cliSrc = (string) file_get_contents(__DIR__ . '/../src/Cli.php');
    $binSrc = (string) file_get_contents(__DIR__ . '/../bin/dos-law-check');
    assertTrue(!str_contains($cliSrc, $retiredHost), 'Cli.php must have zero retired host references');
    assertTrue(!str_contains($binSrc, $retiredHost), 'bin/dos-law-check must have zero retired host references');
});

runTest('hs --help, --normalize offline validation, and --mock fixtures', static function (): void {
    $help = runCliSubprocess(['hs', '--help']);
    assertSame(0, $help['exit_code'], 'hs --help exit 0');
    assertTrue(str_contains($help['stdout'], '--normalize'), 'hs --help mentions --normalize');
    assertTrue(str_contains($help['stdout'], 'EVFTA'), 'hs --help lists regimes');

    // Valid --normalize inputs
    $validCases = [
        ['8471.30.20', '84713020', '8471.30.20', 8, '84'],
        [' 0901 21 10 ', '09012110', '0901.21.10', 8, '09'],
        ['8471.30', '847130', '8471.30', 6, '84'],
        ['84.71', '8471', '84.71', 4, '84'],
        ['84', '84', '84', 2, '84'],
    ];
    foreach ($validCases as [$raw, $expectedCode, $expectedFmt, $expectedLevel, $expectedChapter]) {
        $res = runCliSubprocess(['hs', '--normalize', $raw, '--json']);
        assertSame(0, $res['exit_code'], "hs --normalize {$raw} exit 0");
        $parsed = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame(true, $parsed['valid'], "valid=true for {$raw}");
        assertSame($raw, $parsed['input'], "input preserved for {$raw}");
        assertSame($expectedCode, $parsed['code'], "code for {$raw}");
        assertSame($expectedFmt, $parsed['code_formatted'], "code_formatted for {$raw}");
        assertSame($expectedLevel, $parsed['level'], "level for {$raw}");
        assertSame($expectedChapter, $parsed['chapter'], "chapter for {$raw}");

        $plain = runCliSubprocess(['hs', '--normalize', $raw]);
        assertSame(0, $plain['exit_code'], "hs --normalize plain {$raw} exit 0");
        assertSame($expectedCode, trim($plain['stdout']), "plain output for {$raw}");
    }

    // Invalid --normalize inputs (including tabs and invalid UTF-8 bytes)
    $invalidCodes = ['', '8471..30', "8471\t30", '847', '847130201', '8471a020', '８４７１', '../etc', "\xFF\xFE"];
    foreach ($invalidCodes as $bad) {
        $res = runCliSubprocess(['hs', '--normalize', $bad, '--json']);
        assertSame(1, $res['exit_code'], "hs --normalize invalid '{$bad}' exit 1");
        $parsed = json_decode($res['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame(false, $parsed['valid'], "valid=false for '{$bad}'");
        assertSame(null, $parsed['code'], "code=null for '{$bad}'");
        assertTrue(is_string($parsed['reason'] ?? null) && $parsed['reason'] !== '', "reason non-empty for '{$bad}'");
    }

    // Combining --normalize with subcommand rejected
    $combo = runCliSubprocess(['hs', '--normalize', '8471.30.20', 'search']);
    assertSame(2, $combo['exit_code'], 'hs --normalize combined with subcommand exits 2');

    // Offline --mock search, detail, calc
    $mockSearch = runCliSubprocess(['hs', 'search', 'máy tính', '--chapter', '84', '--mock', '--json']);
    assertSame(0, $mockSearch['exit_code'], 'hs search --mock exit 0: ' . $mockSearch['stderr']);
    $searchJson = json_decode($mockSearch['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame(1, $searchJson['total'], 'hs search --mock total=1');
    assertSame('84713020', $searchJson['items'][0]['code'] ?? null, 'hs search --mock laptop code');

    $mockDetail = runCliSubprocess(['hs', 'detail', '0901.21.10', '--regime', 'EVFTA', '--mock', '--json']);
    assertSame(0, $mockDetail['exit_code'], 'hs detail --mock exit 0: ' . $mockDetail['stderr']);
    $detailJson = json_decode($mockDetail['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame('09012110', $detailJson['code'], 'hs detail --mock code');
    assertSame('EVFTA', $detailJson['rates'][0]['regime'] ?? null, 'hs detail --mock filtered regime');

    $mockCalc = runCliSubprocess([
        'hs', 'calc', '0901.21.10',
        '--cif', '10000',
        '--currency', 'USD',
        '--exchange-rate', '25400',
        '--regime', 'EVFTA',
        '--mock', '--json',
    ]);
    assertSame(0, $mockCalc['exit_code'], 'hs calc --mock exit 0: ' . $mockCalc['stderr']);
    $calcJson = json_decode($mockCalc['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame('09012110', $calcJson['hs_code'], 'hs calc --mock hs_code');
    assertSame('EVFTA', $calcJson['regime'], 'hs calc --mock regime');
    assertSame(254000000, $calcJson['cif_value_vnd'], 'hs calc --mock cif_value_vnd');
    assertSame(0, $calcJson['import_duty_vnd'], 'hs calc --mock EVFTA 0% duty');
});

runTest('hs loopback REST integration, pre-HTTP validation (exit 2, 0 hits), and secret redaction', static function (): void {
    $routerCode = <<<'PHP'
<?php
declare(strict_types=1);
$counterFile = __COUNTER_FILE__;
$method = (string) ($_SERVER['REQUEST_METHOD'] ?? 'GET');
$uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
$rawBody = (string) file_get_contents('php://input');
file_put_contents($counterFile, json_encode(['method' => $method, 'uri' => $uri, 'body' => $rawBody]) . "\n", FILE_APPEND);
$path = (string) parse_url($uri, PHP_URL_PATH);

header('Content-Type: application/json; charset=utf-8');

if ($method === 'GET' && str_ends_with($path, '/hs-codes')) {
    http_response_code(200);
    echo json_encode([
        'items' => [[
            'code' => '84713020',
            'code_formatted' => '8471.30.20',
            'level' => 8,
            'chapter' => '84',
            'description_vi' => 'Máy tính xách tay',
            'mfn_rate_pct' => 0,
            'mfn_rate_text' => '0%',
            'best_fta_regime' => 'ATIGA',
            'best_fta_rate_pct' => 0,
            'best_fta_rate_text' => '0%',
            'best_fta_co_form' => 'Form D',
        ]],
        'total' => 1,
        'page' => 1,
        'limit' => 5,
        'as_of' => '2026-01-01',
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return true;
}

if ($method === 'GET' && str_ends_with($path, '/hs-codes/84713020')) {
    http_response_code(200);
    echo json_encode([
        'code' => '84713020',
        'code_formatted' => '8471.30.20',
        'level' => 8,
        'chapter' => '84',
        'description_vi' => 'Máy tính xách tay',
        'description_en' => 'Laptops',
        'as_of' => '2026-01-01',
        'source_doc_uri' => 'vn/nd/2023/26-2023-nd-cp',
        'breadcrumb' => [],
        'children' => [],
        'rates' => [[
            'regime' => 'EVFTA',
            'rate_pct' => 0,
            'rate_text' => '0%',
            'co_form' => 'EUR.1 / REX',
        ]],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return true;
}

if ($method === 'GET' && str_ends_with($path, '/hs-codes/99999999')) {
    // Intentionally echo Authorization header in error message to test strict redaction
    $auth = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? '');
    http_response_code(500);
    echo json_encode([
        'error' => [
            'code' => 'INTERNAL_ERROR',
            'message' => 'Upstream failed with auth ' . $auth,
            'request_id' => 'req_hs_err_01',
        ],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return true;
}

if ($method === 'POST' && str_ends_with($path, '/hs-codes/calculate')) {
    $decoded = json_decode($rawBody, true) ?: [];
    http_response_code(200);
    echo json_encode([
        'hs_code' => $decoded['hs_code'] ?? '',
        'code_formatted' => '0901.21.10',
        'description_vi' => 'Cà phê đã rang',
        'regime' => $decoded['regime'] ?? 'MFN',
        'co_form' => 'EUR.1 / REX',
        'as_of' => $decoded['as_of'] ?? '2026-01-01',
        'cif_value' => $decoded['cif_value'] ?? 0,
        'currency' => $decoded['currency'] ?? 'VND',
        'exchange_rate_vnd' => $decoded['exchange_rate_vnd'] ?? null,
        'cif_value_vnd' => 254000000,
        'import_duty_rate_pct' => 0,
        'import_duty_rate_text' => '0%',
        'import_duty_vnd' => 0,
        'sct_rate_pct' => 0,
        'sct_vnd' => 0,
        'vat_rate_pct' => 10,
        'vat_rate_text' => '10%',
        'vat_vnd' => 25400000,
        'total_tax_vnd' => 25400000,
        'landed_cost_vnd' => 279400000,
        'source_doc_uri' => 'vn/nd/2022/116-2022-nd-cp',
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return true;
}

http_response_code(404);
echo json_encode(['error' => ['code' => 'NOT_FOUND', 'message' => 'Not found']]);
return true;
PHP;

    $srv = startCustomLoopbackServer($routerCode);
    try {
        $baseUrl = $srv['base_url'];

        // Pre-HTTP validations: all must exit 2 and make ZERO HTTP requests
        $preHttpCases = [
            ['hs', 'detail', '8471..30', '--base-url', $baseUrl],
            ['hs', 'detail', '847', '--base-url', $baseUrl],
            ['hs', 'detail', '8471.30.20', '--regime', 'INVALID_FTA', '--base-url', $baseUrl],
            ['hs', 'search', 'laptop', '--regime', 'BAD_REGIME', '--base-url', $baseUrl],
            ['hs', 'search', 'laptop', '--chapter', '999', '--base-url', $baseUrl],
            ['hs', 'search', 'laptop', '--level', '3', '--base-url', $baseUrl],
            ['hs', 'calc', '0901.21.10', '--base-url', $baseUrl], // missing --cif
            ['hs', 'calc', '0901.21.10', '--cif', '-100', '--base-url', $baseUrl],
            ['hs', 'calc', '0901.21.10', '--cif', '100', '--currency', 'USD', '--base-url', $baseUrl], // missing --exchange-rate
            ['hs', 'calc', '0901.21.10', '--cif', '100', '--regime', 'NOT_A_REGIME', '--base-url', $baseUrl],
            ['hs', 'detail', '8471.30.20', '--base-url', 'http://api.example.com/v1/law'],
        ];
        foreach ($preHttpCases as $idx => $cmdArgs) {
            $res = runCliSubprocess($cmdArgs, ['DOS_API_KEY' => FAKE_SECRET]);
            assertSame(2, $res['exit_code'], "pre-HTTP case #{$idx} must exit 2; stderr: " . $res['stderr']);
            assertTrue(!str_contains($res['stderr'], FAKE_SECRET), "pre-HTTP case #{$idx} must redact secret");
        }
        assertSame('', trim((string) file_get_contents($srv['counter'])), 'pre-HTTP cases must make zero HTTP requests');

        // 1. Live loopback hs search
        $searchRes = runCliSubprocess(
            ['hs', 'search', 'máy tính', '--chapter', '84', '--level', '8', '--regime', 'EVFTA', '--as-of', '2026-01-01', '--limit', '5', '--base-url', $baseUrl, '--json'],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $searchRes['exit_code'], 'hs search loopback exit 0: ' . $searchRes['stderr']);
        assertTrue(!str_contains($searchRes['stdout'], FAKE_SECRET), 'hs search stdout redacts secret');
        $searchJson = json_decode($searchRes['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame('84713020', $searchJson['items'][0]['code'] ?? null, 'hs search loopback code');

        // 2. Live loopback hs detail (normalizes 8471.30.20 -> /hs-codes/84713020)
        $detailRes = runCliSubprocess(
            ['hs', 'detail', '8471.30.20', '--regime', 'EVFTA', '--as-of', '2026-01-01', '--base-url', $baseUrl, '--json'],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $detailRes['exit_code'], 'hs detail loopback exit 0: ' . $detailRes['stderr']);
        $detailJson = json_decode($detailRes['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame('84713020', $detailJson['code'] ?? null, 'hs detail loopback code');

        // 3. Live loopback hs calc
        $calcRes = runCliSubprocess(
            [
                'hs', 'calc', '0901.21.10',
                '--cif', '10000',
                '--currency', 'USD',
                '--exchange-rate', '25400',
                '--regime', 'EVFTA',
                '--vat', '10',
                '--sct', '0',
                '--as-of', '2026-01-01',
                '--base-url', $baseUrl,
                '--json',
            ],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $calcRes['exit_code'], 'hs calc loopback exit 0: ' . $calcRes['stderr']);
        $calcJson = json_decode($calcRes['stdout'], true, 64, JSON_THROW_ON_ERROR);
        assertSame('09012110', $calcJson['hs_code'] ?? null, 'hs calc loopback normalized hs_code');
        assertSame(279400000, $calcJson['landed_cost_vnd'] ?? null, 'hs calc loopback landed_cost_vnd');

        // 4. Secret redaction on upstream error echoing Bearer token
        $errRes = runCliSubprocess(
            ['hs', 'detail', '9999.99.99', '--base-url', $baseUrl],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(1, $errRes['exit_code'], 'hs detail upstream 500 exits 1');
        assertTrue(!str_contains($errRes['stderr'], FAKE_SECRET), 'hs detail error redacts raw secret');
        assertTrue(!str_contains($errRes['stdout'], FAKE_SECRET), 'hs detail stdout redacts raw secret');
    } finally {
        stopCustomLoopbackServer($srv);
    }
});

runTest('procedures: --validate-code, --mock search/detail, validation & live loopback with redaction', static function (): void {
    // 1. Help lists procedures
    $helpRes = runCliSubprocess(['--help']);
    assertSame(0, $helpRes['exit_code'], '--help exit 0');
    assertTrue(str_contains($helpRes['stdout'], 'procedures'), '--help lists procedures');

    $procHelp = runCliSubprocess(['procedures']);
    assertSame(0, $procHelp['exit_code'], 'procedures help exit 0');
    assertTrue(str_contains($procHelp['stdout'], '--validate-code'), 'procedures help lists --validate-code');

    // 2. Offline --validate-code valid & invalid
    $valOk = runCliSubprocess(['procedures', '--validate-code', '2.002043']);
    assertSame(0, $valOk['exit_code'], 'validate-code valid exit 0');
    assertSame('2.002043', trim($valOk['stdout']), 'validate-code text output');

    $valJson = runCliSubprocess(['procedures', '--validate-code', '2-002043-dang-ky-thanh-lap-cong-ty-co-phan', '--json']);
    assertSame(0, $valJson['exit_code'], 'validate-code json exit 0');
    $valData = json_decode($valJson['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame(true, $valData['valid'] ?? null, 'validate-code valid=true');
    assertSame('2-002043-dang-ky-thanh-lap-cong-ty-co-phan', $valData['normalized'] ?? null, 'validate-code normalized');

    $valBad = runCliSubprocess(['procedures', '--validate-code', '../etc/passwd', '--json']);
    assertSame(1, $valBad['exit_code'], 'validate-code invalid exit 1');
    $badData = json_decode($valBad['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame(false, $badData['valid'] ?? null, 'validate-code valid=false');
    assertTrue(array_key_exists('normalized', $badData) && $badData['normalized'] === null, 'validate-code normalized=null');

    // 3. Offline --mock search & detail
    $sMock = runCliSubprocess(['procedures', 'search', 'công ty', '--level', 'province', '--full-process', '--mock', '--json']);
    assertSame(0, $sMock['exit_code'], 'mock search exit 0: ' . $sMock['stderr']);
    $sData = json_decode($sMock['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame(1, count($sData['items'] ?? []), 'mock search 1 item');
    assertSame('2.002043', $sData['items'][0]['procedure_code'] ?? null, 'mock search code');

    $fpFalse = runCliSubprocess(['procedures', 'search', '--full-process=false', '--mock']);
    assertSame(0, $fpFalse['exit_code'], 'mock search full-process=false exit 0');
    assertTrue(str_contains($fpFalse['stdout'], '1.001193'), 'ward item present');
    assertTrue(!str_contains($fpFalse['stdout'], '2.002043'), 'full-process item filtered out');

    $dMock = runCliSubprocess(['procedures', 'detail', '2.002043', '--as-of', '2026-06-01', '--mock', '--json']);
    assertSame(0, $dMock['exit_code'], 'mock detail exit 0: ' . $dMock['stderr']);
    $dData = json_decode($dMock['stdout'], true, 64, JSON_THROW_ON_ERROR);
    assertSame('2.002043', $dData['procedure_code'] ?? null, 'mock detail code');
    assertSame('2026-06-01', $dData['as_of_date'] ?? null, 'mock detail as_of_date');

    // 4. Invalid args
    assertSame(2, runCliSubprocess(['procedures', 'search', '--level', 'nope', '--mock'])['exit_code'], 'invalid level exit 2');
    assertSame(2, runCliSubprocess(['procedures', 'detail', '2.002043', '--as-of', '2026-02-30', '--mock'])['exit_code'], 'invalid date exit 2');
    assertSame(2, runCliSubprocess(['procedures', 'search', '--base-url', 'http://api.example.com/v1/law', '--api-key', FAKE_SECRET])['exit_code'], 'non-loopback http exit 2');

    // 5. Live loopback search, detail & 401 secret redaction
    $routerCode = <<<'PHP'
<?php
$uri = $_SERVER['REQUEST_URI'] ?? '/';
$path = parse_url($uri, PHP_URL_PATH) ?: '/';
header('Content-Type: application/json');
if ($path === '/procedures' || str_ends_with($path, '/procedures')) {
    echo json_encode([
        'items' => [[
            'id' => 'id1',
            'dvcqg_id' => 'id1',
            'procedure_code' => '2.002043',
            'slug' => '2-002043-test',
            'name' => 'Đăng ký doanh nghiệp',
            'formality_type' => 'STANDARD',
            'state' => 'UPDATED',
            'decision_number' => null,
            'decision_date' => null,
            'publication_date' => null,
            'promulgating_agency_code' => 'G12',
            'promulgating_agency_name' => 'Bộ Tài chính',
            'executing_agencies' => null,
            'is_ministry' => false,
            'is_province' => true,
            'is_ward' => false,
            'is_other_agency' => false,
            'is_full_process' => true,
            'is_non_territorial' => false,
            'is_offline_only' => false,
            'categories' => ['Doanh nghiệp'],
            'source_url' => 'https://dichvucong.gov.vn/p/home/test',
            'source_updated_at' => null,
            'legal_basis_count' => 1,
            'linked_legal_basis_count' => 1,
            'has_drift_alert' => false,
        ]],
        'pagination' => ['page' => 1, 'page_size' => 10, 'total_items' => 1, 'total_pages' => 1],
        'filters' => ['q' => 'doanh nghiệp', 'level' => 'province', 'agency_code' => 'G12', 'category' => null, 'full_process' => true],
    ]);
    exit;
}
if ($path === '/procedures/2.002043' || str_ends_with($path, '/procedures/2.002043')) {
    echo json_encode([
        'id' => 'id1',
        'dvcqg_id' => 'id1',
        'procedure_code' => '2.002043',
        'slug' => '2-002043-test',
        'name' => 'Đăng ký doanh nghiệp',
        'formality_type' => 'STANDARD',
        'state' => 'UPDATED',
        'decision_number' => null,
        'decision_date' => null,
        'publication_date' => null,
        'promulgating_agency_code' => 'G12',
        'promulgating_agency_name' => 'Bộ Tài chính',
        'executing_agencies' => null,
        'is_ministry' => false,
        'is_province' => true,
        'is_ward' => false,
        'is_other_agency' => false,
        'is_full_process' => true,
        'is_non_territorial' => false,
        'is_offline_only' => false,
        'categories' => ['Doanh nghiệp'],
        'source_url' => 'https://dichvucong.gov.vn/p/home/test',
        'source_updated_at' => null,
        'legal_basis_count' => 1,
        'linked_legal_basis_count' => 1,
        'has_drift_alert' => true,
        'executing_agencies_details' => [],
        'categories_details' => [],
        'subject_types' => [],
        'results' => [],
        'execution_methods' => [],
        'execution_steps' => [],
        'execution_cases' => [],
        'requirements_and_conditions' => null,
        'legal_bases' => [],
        'attachments' => [],
        'as_of_date' => '2026-07-01',
        'content_sha256' => 'abc',
    ]);
    exit;
}
http_response_code(401);
$auth = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
echo json_encode(['error' => ['code' => 'UNAUTHORIZED', 'message' => 'Rejected ' . $auth]]);
PHP;
    $srv = startCustomLoopbackServer($routerCode);
    try {
        $baseUrl = $srv['base_url'] . '/v1/law';
        $ls = runCliSubprocess(
            ['procedures', 'search', 'doanh nghiệp', '--level', 'province', '--agency-code', 'G12', '--full-process', '--page-size', '10', '--base-url', $baseUrl, '--json'],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $ls['exit_code'], 'live search exit 0: ' . $ls['stderr']);
        assertTrue(str_contains($ls['stdout'], '2.002043'), 'live search contains 2.002043');

        $ld = runCliSubprocess(
            ['procedures', 'detail', '2.002043', '--as-of', '2026-07-01', '--endpoint', $baseUrl, '--json'],
            ['DOS_API_KEY' => FAKE_SECRET]
        );
        assertSame(0, $ld['exit_code'], 'live detail exit 0: ' . $ld['stderr']);
        assertTrue(str_contains($ld['stdout'], '2026-07-01'), 'live detail contains as_of_date');

        $le = runCliSubprocess(
            ['procedures', 'detail', '9.999999', '--base-url', $baseUrl, '--api-key', FAKE_SECRET],
            []
        );
        assertSame(1, $le['exit_code'], 'live 401 exit 1');
        assertTrue(!str_contains($le['stderr'], FAKE_SECRET), 'stderr redacts secret');
        assertTrue(!str_contains($le['stdout'], FAKE_SECRET), 'stdout redacts secret');
    } finally {
        stopCustomLoopbackServer($srv);
    }
});

echo sprintf("\nCLI Test Summary: %d passed, %d failed\n", $passed, $failed);
exit($failed === 0 ? 0 : 1);
