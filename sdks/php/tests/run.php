<?php

declare(strict_types=1);

/**
 * Zero-dependency unit + loopback HTTP test suite for the DOS Legal PHP SDK (dos-ai/law).
 * Run: php sdks/php/tests/run.php
 */

error_reporting(E_ALL);
set_error_handler(static function (int $severity, string $message, string $file, int $line): bool {
    if ((error_reporting() & $severity) === 0) {
        return false;
    }
    throw new \ErrorException($message, 0, $severity, $file, $line);
});

require_once __DIR__ . '/../src/Autoload.php';

use Dos\Law\Constants;
use Dos\Law\DosLawClient;
use Dos\Law\DosLawMcpClient;
use Dos\Law\LawApiException;
use Dos\Law\Uri;
use Dos\Law\Version;
use Dos\Law\Webhooks;

$passed = 0;
$failed = 0;

function assertTrue(bool $cond, string $message): void
{
    if (!$cond) {
        throw new \AssertionError($message);
    }
}

function assertSame(mixed $expected, mixed $actual, string $message): void
{
    if ($expected !== $actual) {
        throw new \AssertionError(sprintf(
            '%s (expected=%s, actual=%s)',
            $message,
            var_export($expected, true),
            var_export($actual, true)
        ));
    }
}

/**
 * @param class-string<\Throwable> $exceptionClass
 */
function assertThrows(string $exceptionClass, callable $fn, string $message): \Throwable
{
    try {
        $fn();
    } catch (\Throwable $e) {
        if ($e instanceof $exceptionClass) {
            return $e;
        }
        throw new \AssertionError(sprintf(
            '%s (expected %s, got %s: %s)',
            $message,
            $exceptionClass,
            get_class($e),
            $e->getMessage()
        ));
    }
    throw new \AssertionError(sprintf('%s (expected %s to be thrown)', $message, $exceptionClass));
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
        fwrite(STDERR, sprintf("[FAIL] %s: %s\n", $name, $e->getMessage()));
    }
}

// =========================================================================
// 1. Version & Constants Parity Tests
// =========================================================================
runTest('Version and Constants match evidence-pack schema and OpenAPI v1', static function (): void {
    assertSame('0.7.0', Version::SDK_VERSION, 'SDK_VERSION');
    assertSame('https://api.dos.ai/v1/law', Version::DEFAULT_BASE_URL, 'DEFAULT_BASE_URL');
    assertSame('https://api.dos.ai/mcp/law', Version::DEFAULT_MCP_URL, 'DEFAULT_MCP_URL');
    assertSame('2025-03-26', Version::MCP_PROTOCOL_VERSION, 'MCP_PROTOCOL_VERSION');

    // Namespace constants
    assertSame(Version::SDK_VERSION, \Dos\Law\SDK_VERSION, 'ns SDK_VERSION');
    assertSame(Version::DEFAULT_BASE_URL, \Dos\Law\DEFAULT_BASE_URL, 'ns DEFAULT_BASE_URL');
    assertSame(Version::DEFAULT_MCP_URL, \Dos\Law\DEFAULT_MCP_URL, 'ns DEFAULT_MCP_URL');
    assertSame(Version::MCP_PROTOCOL_VERSION, \Dos\Law\MCP_PROTOCOL_VERSION, 'ns MCP_PROTOCOL_VERSION');

    assertSame(13, count(Constants::LAW_ERROR_CODES), 'LAW_ERROR_CODES count');
    assertTrue(in_array('AI_DISABLED', Constants::LAW_ERROR_CODES, true), 'AI_DISABLED present');
    assertSame(15, count(Constants::DOC_TYPES), 'DOC_TYPES count');
    assertSame(28, count(Constants::CATALOG_DOC_TYPE_INPUTS), 'CATALOG_DOC_TYPE_INPUTS count');
    assertSame(['all', 'number', 'title', 'content'], Constants::SEARCH_IN_SCOPES, 'SEARCH_IN_SCOPES');
    assertSame(['central', 'provincial', 'all'], Constants::JURISDICTION_SCOPES, 'JURISDICTION_SCOPES');
    assertSame(64, count(Constants::VIETNAM_PROVINCE_CODES), 'VIETNAM_PROVINCE_CODES count');
    assertSame(64, count(array_unique(Constants::VIETNAM_PROVINCE_CODES)), 'VIETNAM_PROVINCE_CODES unique');

    // Cross-check directly against specs/evidence-pack.schema.json
    $schemaPath = __DIR__ . '/../../../specs/evidence-pack.schema.json';
    $schema = json_decode((string) file_get_contents($schemaPath), true, 512, JSON_THROW_ON_ERROR);
    assertSame($schema['$defs']['VietnamProvinceCode']['enum'], Constants::VIETNAM_PROVINCE_CODES, 'province codes parity');
    assertSame($schema['$defs']['LawErrorCode']['enum'], Constants::LAW_ERROR_CODES, 'error codes parity');
});

// =========================================================================
// 2. Canonical URI Tests (All 23 SHARED_URI_VECTORS + Builders/Normalizer)
// =========================================================================
runTest('Uri passes all 23 SHARED_URI_VECTORS and builders', static function (): void {
    $vectors = [
        ['uri' => 'vn/luat/2019/38-2019-qh14', 'vc' => true, 'vd' => true, 'dt' => 'luat', 'y' => 2019, 'num' => '38-2019-qh14', 'doc' => 'vn/luat/2019/38-2019-qh14', 'nt' => 'document', 'segs' => []],
        ['uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2/pt-a', 'vc' => true, 'vd' => false, 'dt' => 'nd', 'y' => 2020, 'num' => '123-nd-cp', 'doc' => 'vn/nd/2020/123-nd-cp', 'nt' => 'point', 'segs' => [['prefix' => 'art', 'id' => '10'], ['prefix' => 'cl', 'id' => '2'], ['prefix' => 'pt', 'id' => 'a']]],
        ['uri' => 'vn/nd/2020/123-nd-cp/part-1/ch-2/sec-1/art-15', 'vc' => true, 'vd' => false, 'dt' => 'nd', 'y' => 2020, 'num' => '123-nd-cp', 'doc' => 'vn/nd/2020/123-nd-cp', 'nt' => 'article', 'segs' => [['prefix' => 'part', 'id' => '1'], ['prefix' => 'ch', 'id' => '2'], ['prefix' => 'sec', 'id' => '1'], ['prefix' => 'art', 'id' => '15']]],
        ['uri' => 'vn/tt/2021/78-2021-tt-btc/app-1', 'vc' => true, 'vd' => false, 'dt' => 'tt', 'y' => 2021, 'num' => '78-2021-tt-btc', 'doc' => 'vn/tt/2021/78-2021-tt-btc', 'nt' => 'appendix', 'segs' => [['prefix' => 'app', 'id' => '1']]],
        ['uri' => 'vn/luat/2019/38-2019-qh14/art-10a/cl-2', 'vc' => true, 'vd' => false, 'dt' => 'luat', 'y' => 2019, 'num' => '38-2019-qh14', 'doc' => 'vn/luat/2019/38-2019-qh14', 'nt' => 'clause', 'segs' => [['prefix' => 'art', 'id' => '10a'], ['prefix' => 'cl', 'id' => '2']]],
        ['uri' => 'vn/nq/2025/01-2025-nq-hdnd', 'vc' => true, 'vd' => true, 'dt' => 'nq', 'y' => 2025, 'num' => '01-2025-nq-hdnd', 'doc' => 'vn/nq/2025/01-2025-nq-hdnd', 'nt' => 'document', 'segs' => []],
        ['uri' => 'vn/hp/2013/hien-phap-2013', 'vc' => true, 'vd' => true, 'dt' => 'hp', 'y' => 2013, 'num' => 'hien-phap-2013', 'doc' => 'vn/hp/2013/hien-phap-2013', 'nt' => 'document', 'segs' => []],
        ['uri' => '', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd', 'vc' => false, 'vd' => false],
        ['uri' => 'us/nd/2020/123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/unknown/2020/123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/1899/123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2200/123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/ND/2020/123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2020/123-nd-cp/cl-2/art-10', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2020/123-nd-cp/part-1/app-1', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2020/123-nd-cp/art-1/art-2', 'vc' => false, 'vd' => false],
        ['uri' => ' vn/nd/2020/123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2020/../123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2020//123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2020\\123-nd-cp', 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2020/' . str_repeat('a', 65), 'vc' => false, 'vd' => false],
        ['uri' => 'vn/nd/2020/123-nd-cp/art-' . str_repeat('a', 250), 'vc' => false, 'vd' => false],
    ];

    assertSame(23, count($vectors), 'all 23 SHARED_URI_VECTORS present');

    foreach ($vectors as $v) {
        assertSame($v['vc'], Uri::isValidCanonicalUri($v['uri']), 'isValidCanonicalUri: ' . $v['uri']);
        assertSame($v['vc'], \Dos\Law\isValidCanonicalUri($v['uri']), 'ns isValidCanonicalUri: ' . $v['uri']);
        assertSame($v['vd'], Uri::isValidDocumentUri($v['uri']), 'isValidDocumentUri: ' . $v['uri']);
        assertSame($v['vd'], \Dos\Law\isValidDocumentUri($v['uri']), 'ns isValidDocumentUri: ' . $v['uri']);

        $parsed = \Dos\Law\parseCanonicalUri($v['uri']);
        if (!$v['vc']) {
            assertSame(null, $parsed, 'expected null for invalid URI: ' . $v['uri']);
            continue;
        }
        assertTrue($parsed !== null, 'expected parsed array');
        assertSame($v['vd'], $parsed['isDocumentUri'], 'isDocumentUri');
        assertSame('vn', $parsed['country'], 'country');
        assertSame($v['dt'], $parsed['docType'], 'docType');
        assertSame($v['y'], $parsed['year'], 'year');
        assertSame($v['num'], $parsed['normalizedNumber'], 'normalizedNumber');
        assertSame($v['doc'], $parsed['docUri'], 'docUri');
        assertSame($v['nt'], $parsed['nodeType'], 'nodeType');
        assertSame($v['segs'], $parsed['segments'], 'segments');
        assertSame($v['doc'], Uri::extractDocumentUri($v['uri']), 'extractDocumentUri');
    }

    // Trailing newline injection rejected via \z
    assertSame(false, Uri::isValidCanonicalUri("vn/nd/2020/123-nd-cp\n"), 'trailing newline rejected');

    // Normalize + build helpers
    assertSame('123-2020-nd-cp', Uri::normalizeDocNumber('123/2020/NĐ-CP'), 'normalize NFC');
    assertSame('nghi-dinh-01-2025-nq-hdnd', Uri::normalizeDocNumber("Nghi\u{0323} đi\u{0323}nh 01/2025/NQ-HĐND"), 'normalize NFD');
    assertSame('vn/luat/2019/38-2019-qh14', Uri::buildDocumentUri('LUAT', 2019, '38-2019-QH14'), 'buildDocumentUri');
    assertSame(
        'vn/luat/2019/38-2019-qh14/art-10a/cl-2',
        Uri::buildNodeUri('vn/luat/2019/38-2019-qh14', [
            ['prefix' => 'art', 'id' => '10a'],
            ['prefix' => 'cl', 'id' => '2'],
        ]),
        'buildNodeUri'
    );
});

// =========================================================================
// 3. Webhooks HMAC-SHA256 Signing & Verification Tests
// =========================================================================
runTest('Webhooks pass golden HMAC vectors, case-insensitive headers, replay & error cases', static function (): void {
    $vectorsPath = __DIR__ . '/../../../tests/conformance/fixtures/hmac-vectors.json';
    $vectors = json_decode((string) file_get_contents($vectorsPath), true, 512, JSON_THROW_ON_ERROR);
    assertTrue(count($vectors) >= 1, 'at least 1 golden HMAC vector');

    foreach ($vectors as $vec) {
        $signed = \Dos\Law\signWebhookPayload(
            $vec['secret'],
            $vec['rawBody'],
            $vec['timestampSec'],
            $vec['deliveryId']
        );
        assertSame($vec['expectedSignature'], $signed['signature'], 'golden signature');

        $res = \Dos\Law\verifyWebhookSignature(
            $vec['secret'],
            $vec['rawBody'],
            $signed['headers'],
            300,
            $vec['timestampSec'] + 5
        );
        assertSame(true, $res['valid'], 'self verify');
        assertSame($vec['deliveryId'], $res['deliveryId'], 'deliveryId');
        assertSame($vec['timestampSec'], $res['timestamp'], 'timestamp');

        // Case-insensitive + array values (Laravel/Symfony/PSR-7 style)
        $ciHeaders = [
            'x-dos-legal-timestamp' => [(string) $vec['timestampSec']],
            'X-DOS-LEGAL-DELIVERY-ID' => $vec['deliveryId'],
            'x-dos-legal-signature' => [$signed['signature']],
        ];
        $verified = \Dos\Law\assertValidWebhookSignature(
            $vec['secret'],
            $vec['rawBody'],
            $ciHeaders,
            300,
            $vec['timestampSec'] + 10
        );
        assertSame($vec['deliveryId'], $verified['deliveryId'], 'CI header assertValid');
    }

    $secret = 'whsec_test_secret_high_entropy_123456';
    $body = '{"event_type":"legal.document.published","delivery_id":"01950000-0000-7000-8000-000000000101","occurred_at":"2026-12-10T02:00:00Z"}';
    $autoSigned = Webhooks::signWebhookPayload($secret, $body);
    $autoVerified = Webhooks::assertValidWebhookSignature($secret, $body, $autoSigned['headers']);
    assertSame($autoSigned['deliveryId'], $autoVerified['deliveryId'], 'auto-signed verification');

    $ts = $autoSigned['timestampSec'];

    // Replay expired (+301s and -301s)
    foreach ([$ts + 301, $ts - 301] as $now) {
        /** @var LawApiException $exc */
        $exc = assertThrows(
            LawApiException::class,
            static fn () => Webhooks::assertValidWebhookSignature($secret, $body, $autoSigned['headers'], 300, $now),
            'replay window rejection'
        );
        assertSame(Constants::ERR_CODE_WEBHOOK_REPLAY_EXPIRED, $exc->errorCode, 'replay errorCode');
        assertSame(401, $exc->httpStatus, 'replay httpStatus');
    }

    // Tampered body, wrong secret, invalid UUID, duplicate headers, short secret
    $tampered = Webhooks::verifyWebhookSignature($secret, $body . ' ', $autoSigned['headers'], 300, $ts);
    assertSame('signature_mismatch', $tampered['reason'] ?? '', 'tampered reason');

    $badUuid = $autoSigned['headers'];
    $badUuid[Webhooks::HEADER_DELIVERY_ID] = 'not-a-uuid';
    $badUuidRes = Webhooks::verifyWebhookSignature($secret, $body, $badUuid, 300, $ts);
    assertSame('invalid_delivery_id_uuid', $badUuidRes['reason'] ?? '', 'bad UUID reason');

    $dupComma = $autoSigned['headers'];
    $dupComma[Webhooks::HEADER_TIMESTAMP] = "{$ts},{$ts}";
    $dupRes = Webhooks::verifyWebhookSignature($secret, $body, $dupComma, 300, $ts);
    assertSame(Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID, $dupRes['code'] ?? '', 'comma dup rejected');

    $shortRes = Webhooks::verifyWebhookSignature('short', $body, $autoSigned['headers'], 300, $ts);
    assertSame('invalid_or_missing_secret', $shortRes['reason'] ?? '', 'short secret');

    // Explicit timestampSec=0 rejected; negative tolerance & bad signature prefix/hex rejected
    assertThrows(\InvalidArgumentException::class, static fn () => Webhooks::signWebhookPayload($secret, $body, 0), 'zero timestamp rejected');

    $negTol = Webhooks::verifyWebhookSignature($secret, $body, $autoSigned['headers'], -1, $ts);
    assertSame('invalid_tolerance_parameters', $negTol['reason'] ?? '', 'negative tolerance');

    $badPrefix = $autoSigned['headers'];
    $badPrefix[Webhooks::HEADER_SIGNATURE] = 'v2=' . str_repeat('a', 64);
    $badPrefixRes = Webhooks::verifyWebhookSignature($secret, $body, $badPrefix, 300, $ts);
    assertSame('invalid_signature_version', $badPrefixRes['reason'] ?? '', 'bad sig prefix');

    $badHex = $autoSigned['headers'];
    $badHex[Webhooks::HEADER_SIGNATURE] = 'v1=not-hex';
    $badHexRes = Webhooks::verifyWebhookSignature($secret, $body, $badHex, 300, $ts);
    assertSame('invalid_signature_format', $badHexRes['reason'] ?? '', 'bad sig hex');

    // Parse all 5 webhook event fixture types
    $eventsRaw = file_get_contents(__DIR__ . '/../../../tests/conformance/fixtures/webhook-events.valid.json');
    $events = json_decode((string) $eventsRaw, true, 512, JSON_THROW_ON_ERROR);
    assertSame(5, count($events), '5 webhook event types');
    foreach ($events as $ev) {
        $parsedEv = Webhooks::parseWebhookEvent(json_encode($ev, JSON_THROW_ON_ERROR));
        assertSame($ev['event_type'], $parsedEv['event_type'], 'parsed webhook event_type');
    }
});

// =========================================================================
// 4. Client Validation, Sanitization, Retries & All 19 REST Endpoints
// =========================================================================
runTest('DosLawClient rejects bad configs/filters, sanitizes secrets, retries 429/503, and covers all 19 REST routes', static function (): void {
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawClient(''), 'empty apiKey');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawClient('dos_sk_t', 'http://api.dos.ai/v1/law'), 'non-loopback http');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawClient('dos_sk_t', 'https://u:p@api.dos.ai/v1/law'), 'embedded creds');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawClient('dos_sk_t', 'https://api.dos.ai/v1/law?x=1'), 'query in baseUrl');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawClient('dos_sk_t', maxRetries: 6), 'maxRetries > 5');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawClient('dos_sk_t', timeoutSeconds: 0.0), 'zero timeout');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawClient("dos_sk_bad\r\nX-Injected: 1"), 'CRLF in apiKey');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawClient('dos_sk_t', userAgent: "bad\nua"), 'LF in userAgent');
    assertThrows(\InvalidArgumentException::class, static fn () => DosLawClient::sendWithStreams('GET', 'http://127.0.0.1:1', ['X-Bad' => "a\r\nb"], null, 1.0), 'CRLF in stream header');

    // Loopback IPv4, localhost, IPv6 accepted
    new DosLawClient('dos_sk_t', 'http://127.0.0.1:8080/v1/law');
    new DosLawClient('dos_sk_t', 'http://localhost:8080/v1/law/');
    new DosLawClient('dos_sk_t', 'http://[::1]:8080/v1/law');

    // __debugInfo redacts API key
    $testSecret = 'dos_sk_' . str_repeat('x', 24);
    $debugClient = new DosLawClient($testSecret);
    $debugStr = print_r($debugClient, true);
    assertTrue(!str_contains($debugStr, $testSecret), '__debugInfo must redact apiKey');

    // Validation before HTTP
    $calls = 0;
    $mockTransport = static function (string $method, string $url, array $headers, ?string $body) use (&$calls): array {
        $calls++;
        return ['status' => 200, 'headers' => ['content-type' => 'application/json'], 'body' => '{}'];
    };
    $vClient = new DosLawClient('dos_sk_val', 'http://127.0.0.1:9999/v1/law', transport: $mockTransport);
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->searchLaws(['query' => 'thuế', 'scope' => 'central', 'province' => 'ha-noi']), 'central+province search');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->browseCatalog(['scope' => 'central', 'province' => 'ha-noi']), 'central+province catalog');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->searchLaws(['query' => 'thuế', 'doc_type' => 'bad']), 'invalid doc_type');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->searchLaws(['query' => 'thuế', 'year' => 1900]), 'year < 1945');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->searchLaws(['query' => 'thuế', 'year' => 0]), 'year === 0 rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->searchLaws(['query' => 'thuế', 'limit' => 0]), 'limit === 0 rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->searchLaws(['query' => 'thuế', 'doc_type' => 123]), 'non-string doc_type rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->browseCatalog(['page' => 0]), 'page === 0 rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->getRelatedLaws(['doc_uri' => 'vn/nd/2020/123-nd-cp', 'depth' => 0]), 'depth === 0 rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->searchLaws(['query' => 'thuế', 'search_in' => 'body']), 'invalid search_in');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->checkObligations(['period_ym' => '2026-07']), 'missing entity profile');
    assertSame(0, $calls, 'zero HTTP calls on invalid inputs');

    // Non-0-indexed header array values normalize cleanly
    $norm = DosLawClient::normalizeHeaders(['X-Request-Id' => [2 => 'req-non-zero']]);
    assertSame('req-non-zero', $norm['x-request-id'] ?? '', 'normalizeHeaders non-0-indexed array');

    // Error mapping + zero API key leakage
    $leakTransport = static function () use ($testSecret): array {
        return [
            'status' => 403,
            'headers' => ['content-type' => 'application/json', 'x-request-id' => 'req-hdr-403'],
            'body' => json_encode([
                'error' => [
                    'type' => 'permission_error',
                    'code' => 'AI_DISABLED',
                    'message' => "AI synthesis disabled; echoed Bearer {$testSecret} and {$testSecret}",
                    'request_id' => 'req_ai_disabled',
                ],
            ]),
        ];
    };
    $leakClient = new DosLawClient($testSecret, 'https://api.dos.ai/v1/law', maxRetries: 0, transport: $leakTransport);
    /** @var LawApiException $apiExc */
    $apiExc = assertThrows(
        LawApiException::class,
        static fn () => $leakClient->getLawAsOf(['doc_uri' => 'vn/nd/2020/123-nd-cp', 'as_of_date' => '2025-12-31']),
        'AI_DISABLED mapping'
    );
    assertSame(403, $apiExc->httpStatus, 'httpStatus');
    assertSame('AI_DISABLED', $apiExc->errorCode, 'errorCode');
    assertSame('req_ai_disabled', $apiExc->requestId, 'requestId');
    assertTrue(!str_contains($apiExc->getMessage(), $testSecret), 'message must redact apiKey');
    assertTrue(!str_contains(json_encode($apiExc->details) ?: '', $testSecret), 'details must redact apiKey');

    // Bounded 429/503 retries + Retry-After honoring + non-retryable writes
    $attempt = 0;
    $slept = [];
    $retryTransport = static function () use (&$attempt): array {
        $attempt++;
        if ($attempt === 1) {
            return [
                'status' => 429,
                'headers' => ['content-type' => 'application/json', 'retry-after' => '1', 'x-request-id' => 'req-429'],
                'body' => '{"error":{"code":"RATE_LIMITED","message":"Slow down"}}',
            ];
        }
        if ($attempt === 2) {
            return [
                'status' => 503,
                'headers' => ['content-type' => 'application/json'],
                'body' => '{"error":{"code":"INTERNAL_ERROR","message":"Temp busy"}}',
            ];
        }
        return [
            'status' => 200,
            'headers' => ['content-type' => 'application/json'],
            'body' => '{"query_as_of_date":"2026-12-12","answer_mode":"knowledge","confidence":"high","evidence":[],"wiki_context":[],"warnings":[]}',
        ];
    };
    $retryClient = new DosLawClient(
        'dos_sk_retry',
        'https://api.dos.ai/v1/law',
        maxRetries: 2,
        retryBaseDelaySeconds: 0.1,
        retryMaxDelaySeconds: 5.0,
        transport: $retryTransport,
        sleep: static function (float $s) use (&$slept): void {
            $slept[] = $s;
        },
    );
    $resPack = $retryClient->searchLaws(['query' => 'thuế']);
    assertSame('high', $resPack['confidence'], 'retry succeeded');
    assertSame(3, $attempt, '3 attempts total');
    assertSame([1.0, 0.2], $slept, 'Retry-After=1s then attempt 1 exponential 0.2s');

    // Retry-After exceeding retryMaxDelaySeconds fails immediately
    $capCalls = 0;
    $capClient = new DosLawClient(
        'dos_sk_cap',
        'https://api.dos.ai/v1/law',
        maxRetries: 2,
        retryBaseDelaySeconds: 0.1,
        retryMaxDelaySeconds: 5.0,
        transport: static function () use (&$capCalls): array {
            $capCalls++;
            return [
                'status' => 429,
                'headers' => ['retry-after' => '3600', 'x-request-id' => 'req-cap-429'],
                'body' => '{"error":{"code":"RATE_LIMITED","message":"Daily limit"}}',
            ];
        },
    );
    /** @var LawApiException $capErr */
    $capErr = assertThrows(LawApiException::class, static fn () => $capClient->browseCatalog(), 'cap 429');
    assertSame(1, $capCalls, 'no retry when Retry-After > retryMaxDelay');
    assertSame(3600, $capErr->retryAfterSeconds, 'retryAfterSeconds');
    assertSame('req-cap-429', $capErr->requestId, 'header X-Request-Id captured');

    // Non-retryable mutating endpoints + tenant_org_id stripping on subscribeChanges
    $writeCalls = 0;
    $capturedBodies = [];
    $writeClient = new DosLawClient(
        'dos_sk_write',
        'https://api.dos.ai/v1/law',
        maxRetries: 3,
        transport: static function (string $method, string $url, array $headers, ?string $body) use (&$writeCalls, &$capturedBodies): array {
            $writeCalls++;
            $capturedBodies[] = $body;
            return ['status' => 503, 'headers' => [], 'body' => '{"error":{"code":"INTERNAL_ERROR","message":"Busy"}}'];
        },
        sleep: static function (): void {},
    );
    assertThrows(LawApiException::class, static fn () => $writeClient->subscribeChanges([
        'domains' => ['tax'],
        'webhook_url' => 'https://example.com/hook',
        'tenant_org_id' => 'evil_tenant',
    ]), 'subscribeChanges fails without retry');
    assertThrows(LawApiException::class, static fn () => $writeClient->submitFeedback(['category' => 'text_error', 'summary' => 'Clause 2 wording check']), 'submitFeedback fails without retry');
    assertThrows(LawApiException::class, static fn () => $writeClient->createAnnotation(['kind' => 'bookmark', 'node_uri' => 'vn/nd/2020/123-nd-cp/art-10', 'title' => 'BM']), 'createAnnotation fails without retry');
    assertSame(3, $writeCalls, 'mutating endpoints never retried');
    assertTrue(!str_contains((string) $capturedBodies[0], 'tenant_org_id'), 'tenant_org_id never transmitted');
});

// =========================================================================
// 5. Real Loopback HTTP Server E2E (All 19 REST + OpenAPI + 11 MCP Tools + SSE)
//    Verifies BOTH ext-curl AND stream_context_create fallback!
// =========================================================================
runTest('Loopback HTTP server E2E for REST (curl & streams) and MCP 2025-03-26 (JSON & SSE)', static function (): void {
    $sock = @stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
    assertTrue($sock !== false, "Could not bind ephemeral port: {$errstr}");
    $name = (string) stream_socket_get_name($sock, false);
    fclose($sock);
    $port = (int) substr($name, strrpos($name, ':') + 1);

    $routerFile = tempnam(sys_get_temp_dir(), 'doslaw_router_');
    assertTrue($routerFile !== false, 'tempnam failed');

    $routerCode = <<<'PHP'
<?php
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uri = $_SERVER['REQUEST_URI'] ?? '/';
$path = parse_url($uri, PHP_URL_PATH) ?: '/';
$raw = file_get_contents('php://input') ?: '';
$body = $raw !== '' ? json_decode($raw, true) : null;
$headers = [];
foreach ($_SERVER as $k => $v) {
    if (str_starts_with($k, 'HTTP_')) {
        $h = strtolower(str_replace('_', '-', substr($k, 5)));
        $headers[$h] = $v;
    }
}

if (($headers['authorization'] ?? '') !== 'Bearer dos_sk_loopback_key') {
    http_response_code(401);
    header('Content-Type: application/json');
    echo json_encode(['error' => ['code' => 'UNAUTHORIZED', 'message' => 'Unauthorized']]);
    exit;
}

if ($path === '/mcp/law') {
    header('Mcp-Session-Id: sess-php-2026');
    if (is_array($body) && !isset($body['id']) && ($body['method'] ?? '') === 'notifications/initialized') {
        http_response_code(202);
        exit;
    }
    $rpcMethod = $body['method'] ?? '';
    $rpcId = $body['id'] ?? 1;
    if ($rpcMethod === 'initialize') {
        header('Content-Type: application/json');
        echo json_encode([
            'jsonrpc' => '2.0',
            'id' => $rpcId,
            'result' => [
                'protocolVersion' => '2025-03-26',
                'capabilities' => ['tools' => ['listChanged' => false]],
                'serverInfo' => ['name' => 'dos-luat-php-loopback', 'version' => '1.0.0'],
            ],
        ]);
        exit;
    }
    if ($rpcMethod === 'ping') {
        header('Content-Type: application/json');
        echo json_encode(['jsonrpc' => '2.0', 'id' => $rpcId, 'result' => (object) []]);
        exit;
    }
    if ($rpcMethod === 'tools/list') {
        // Test SSE response format including >70KB payload!
        header('Content-Type: text/event-stream');
        $largeDesc = str_repeat('Điều 10 Hóa đơn điện tử ', 3200);
        echo "event: progress\n";
        echo 'data: ' . json_encode(['jsonrpc' => '2.0', 'id' => $rpcId, 'result' => ['tools' => [['name' => 'placeholder']]]]) . "\n\n";
        echo "event: message\n";
        echo 'data: ' . json_encode(['jsonrpc' => '2.0', 'id' => $rpcId, 'result' => ['tools' => [['name' => 'search_laws', 'description' => $largeDesc]]]]) . "\n\n";
        echo "data: [DONE]\n\n";
        exit;
    }
    if ($rpcMethod === 'tools/call') {
        $toolName = $body['params']['name'] ?? '';
        $args = $body['params']['arguments'] ?? [];
        if ($toolName === 'unknown_tool') {
            http_response_code(400);
            header('Content-Type: application/json');
            echo json_encode(['jsonrpc' => '2.0', 'id' => $rpcId, 'error' => ['code' => -32602, 'message' => 'Unknown tool']]);
            exit;
        }
        if ($toolName === 'subscribe_changes' && array_key_exists('tenant_org_id', (array) $args)) {
            http_response_code(400);
            header('Content-Type: application/json');
            echo json_encode(['jsonrpc' => '2.0', 'id' => $rpcId, 'error' => ['code' => -32602, 'message' => 'tenant_org_id forbidden']]);
            exit;
        }
        $seen = ($headers['mcp-session-id'] ?? '') === 'sess-php-2026' ? 'seen' : 'nosess';
        header('Content-Type: application/json');
        echo json_encode([
            'jsonrpc' => '2.0',
            'id' => $rpcId,
            'result' => [
                'content' => [['type' => 'text', 'text' => '{}']],
                'structuredContent' => ['ok' => true, 'tool' => $toolName, 'session' => $seen, 'args' => $args],
                'isError' => false,
            ],
        ]);
        exit;
    }
    http_response_code(404);
    exit;
}

header('Content-Type: application/json');
header('X-Request-Id: req-loopback-01');
$route = $method . ' ' . $path;
switch ($route) {
    case 'GET /v1/law/catalog':
        echo json_encode(['items' => [], 'pagination' => ['page' => 1, 'limit' => 20, 'total_items' => 0, 'total_pages' => 0], 'facets' => ['total_documents' => 0, 'counts_by_domain' => [], 'counts_by_doc_type' => []], 'as_of_date' => '2026-12-12', 'query' => $_GET]);
        break;
    case 'POST /v1/law/search':
        echo json_encode(['query_as_of_date' => '2026-12-12', 'answer_mode' => 'knowledge', 'confidence' => 'high', 'evidence' => [], 'wiki_context' => [], 'warnings' => []]);
        break;
    case 'GET /v1/law/article':
        echo json_encode(['breadcrumbs' => [], 'evidence_pack' => ['query_as_of_date' => '2025-12-31', 'answer_mode' => 'knowledge', 'confidence' => 'high', 'evidence' => [], 'wiki_context' => [], 'warnings' => []]]);
        break;
    case 'GET /v1/law/as-of':
        echo json_encode(['doc_uri' => $_GET['doc_uri'] ?? '', 'as_of_date' => $_GET['as_of_date'] ?? '', 'consolidation_type' => 'synthesized', 'official_source_disclaimer' => 'ok', 'evidence_pack' => ['query_as_of_date' => '2025-12-31', 'answer_mode' => 'knowledge', 'confidence' => 'high', 'evidence' => [], 'wiki_context' => [], 'warnings' => []]]);
        break;
    case 'POST /v1/law/effectiveness':
        echo json_encode(['uri' => $body['doc_uri_or_node_uri'], 'as_of_date' => $body['as_of_date'], 'effectiveness_status' => 'effective', 'valid_range' => ['2022-07-01', null], 'modifying_edges' => [], 'warnings' => []]);
        break;
    case 'POST /v1/law/compare':
        echo json_encode(['node_uri' => $body['node_uri'], 'date_a' => $body['date_a'], 'date_b' => $body['date_b'], 'version_a_id' => null, 'version_b_id' => null, 'changed' => true, 'diff_hunks' => []]);
        break;
    case 'POST /v1/law/related':
        echo json_encode(['root_doc_uri' => $body['doc_uri'], 'depth' => $body['depth'] ?? 1, 'edges' => []]);
        break;
    case 'POST /v1/law/recent-changes':
        echo json_encode(['since_date' => $body['since_date'], 'changes' => []]);
        break;
    case 'POST /v1/law/wiki/topics':
    case 'GET /v1/law/wiki/topics/hoa-don-dien-tu':
        echo json_encode(['page_id' => '01950000-0000-7000-8000-000000000099', 'slug' => 'hoa-don-dien-tu', 'category' => 'tax', 'title' => 'Hóa đơn điện tử', 'summary_md' => 'ok', 'as_of_date' => '2025-12-31', 'verification_status' => 'verified', 'staleness_reason' => null, 'source_version_ids' => ['01950000-0000-7000-8000-000000000001'], 'include_stale' => $_GET['include_stale'] ?? null]);
        break;
    case 'POST /v1/law/citations/verify':
        echo json_encode(['verdict' => 'supported', 'citation_exists' => true, 'effective_on_date' => true, 'evidence_pack' => ['query_as_of_date' => '2025-12-31', 'answer_mode' => 'knowledge', 'confidence' => 'high', 'evidence' => [], 'wiki_context' => [], 'warnings' => []]]);
        break;
    case 'POST /v1/law/compliance/obligations':
        echo json_encode(['period_ym' => $body['period_ym'], 'obligations' => [], 'warnings' => []]);
        break;
    case 'POST /v1/law/watch/subscriptions':
        http_response_code(201);
        echo json_encode(['subscription_id' => '01950000-0000-7000-8000-000000000010', 'domains' => $body['domains'], 'doc_uris' => $body['doc_uris'] ?? [], 'entity_profile_id' => null, 'webhook_url_host' => 'example.com', 'signing_secret_once' => 'whsec_test_123456789012345678901234', 'created_at' => '2026-12-10T02:00:00Z']);
        break;
    case 'GET /v1/law/watch/subscriptions':
        echo json_encode(['subscriptions' => []]);
        break;
    case 'DELETE /v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010':
        echo json_encode(['deleted' => true]);
        break;
    case 'POST /v1/law/feedback':
        http_response_code(201);
        echo json_encode(['ticketId' => '01950000-0000-7000-8000-000000000030', 'status' => 'queued_for_review', 'submittedAt' => '2026-12-10T02:00:00Z', 'category' => $body['category'], 'sanitizedTarget' => 'vn/nd/2020/123-nd-cp/art-10/cl-2', 'previewMode' => false]);
        break;
    case 'GET /v1/law/annotations':
        echo json_encode([['id' => '01950000-0000-7000-8000-000000000020', 'kind' => 'bookmark', 'nodeUri' => 'vn/nd/2020/123-nd-cp/art-10', 'title' => 'BM', 'updatedAt' => '2026-12-10T02:00:00Z']]);
        break;
    case 'POST /v1/law/annotations':
        http_response_code(201);
        echo json_encode(['id' => '01950000-0000-7000-8000-000000000020', 'kind' => $body['kind'], 'nodeUri' => $body['node_uri'], 'title' => $body['title'], 'updatedAt' => '2026-12-10T02:00:00Z']);
        break;
    case 'DELETE /v1/law/annotations/01950000-0000-7000-8000-000000000020':
        echo json_encode(['deleted' => true]);
        break;
    case 'GET /v1/law/openapi.json':
        echo json_encode(['openapi' => '3.1.0']);
        break;
    default:
        http_response_code(404);
        echo json_encode(['error' => ['code' => 'NOT_FOUND', 'message' => 'Unknown route: ' . $route]]);
}
PHP;
    file_put_contents($routerFile, $routerCode);

    $cmd = [PHP_BINARY, '-S', "127.0.0.1:{$port}", $routerFile];
    $proc = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    assertTrue(is_resource($proc), 'Failed to start php -S loopback server');

    try {
        // Wait briefly for loopback socket readiness
        $ready = false;
        for ($i = 0; $i < 50; $i++) {
            $fp = @stream_socket_client("tcp://127.0.0.1:{$port}", $e1, $e2, 0.1);
            if ($fp !== false) {
                fclose($fp);
                $ready = true;
                break;
            }
            usleep(20_000);
        }
        assertTrue($ready, 'Loopback server did not listen in time');

        $baseUrl = "http://127.0.0.1:{$port}/v1/law";
        $mcpUrl = "http://127.0.0.1:{$port}/mcp/law";
        $apiKey = 'dos_sk_loopback_key';

        // Test BOTH default transport (ext-curl) AND explicit stream_context_create fallback
        $transports = [
            'default_curl' => null,
            'streams_fallback' => static fn (string $m, string $u, array $h, ?string $b, float $t): array => DosLawClient::sendWithStreams($m, $u, $h, $b, $t, [$apiKey]),
        ];

        foreach ($transports as $modeName => $transportFn) {
            $client = new DosLawClient($apiKey, $baseUrl, maxRetries: 0, transport: $transportFn);

            $cat = $client->browseCatalog(['domain' => 'tax', 'doc_type' => 'nghi_dinh', 'scope' => 'all', 'province' => 'ho-chi-minh']);
            assertSame('nghi_dinh', $cat['query']['doc_type'] ?? '', "{$modeName} browseCatalog");

            $search = $client->searchLaws(['query' => 'hóa đơn điện tử', 'doc_type' => 'nd', 'search_in' => 'content']);
            assertSame('high', $search['confidence'], "{$modeName} searchLaws");

            $art = $client->getArticle(['node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2', 'as_of_date' => '2025-12-31']);
            assertTrue(isset($art['evidence_pack']), "{$modeName} getArticle");

            $asOf = $client->getLawAsOf(['doc_uri' => 'vn/nd/2020/123-nd-cp', 'as_of_date' => '2025-12-31', 'locale' => 'en']);
            assertSame('synthesized', $asOf['consolidation_type'], "{$modeName} getLawAsOf");

            $eff = $client->checkEffectiveness(['doc_uri_or_node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2', 'as_of_date' => '2025-12-31']);
            assertSame('effective', $eff['effectiveness_status'], "{$modeName} checkEffectiveness");

            $cmp = $client->compareVersions(['node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2', 'date_a' => '2025-01-01', 'date_b' => '2026-07-01']);
            assertSame(true, $cmp['changed'], "{$modeName} compareVersions");

            $rel = $client->getRelatedLaws(['doc_uri' => 'vn/nd/2020/123-nd-cp', 'depth' => 2]);
            assertSame(2, $rel['depth'], "{$modeName} getRelatedLaws");

            $chg = $client->getRecentChanges(['since_date' => '2026-01-01']);
            assertSame('2026-01-01', $chg['since_date'], "{$modeName} getRecentChanges");

            $wikiP = $client->getWikiTopic(['slug_or_query' => 'hoa-don-dien-tu']);
            assertSame('hoa-don-dien-tu', $wikiP['slug'], "{$modeName} getWikiTopic");

            $wikiG = $client->getWikiTopicBySlug('hoa-don-dien-tu', true);
            assertSame('true', $wikiG['include_stale'], "{$modeName} getWikiTopicBySlug");

            $ver = $client->verifyCitation(['claim_text' => 'claim', 'cited_doc_number' => '123/2020/ND-CP']);
            assertSame('supported', $ver['verdict'], "{$modeName} verifyCitation");

            $obl = $client->checkObligations(['entity_profile' => ['entity_type' => 'sme'], 'period_ym' => '2026-07']);
            assertSame('2026-07', $obl['period_ym'], "{$modeName} checkObligations");

            $sub = $client->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://example.com/hook']);
            assertSame('example.com', $sub['webhook_url_host'], "{$modeName} subscribeChanges");

            $subs = $client->listWatchSubscriptions();
            assertSame([], $subs['subscriptions'], "{$modeName} listWatchSubscriptions");

            $delSub = $client->deleteWatchSubscription('01950000-0000-7000-8000-000000000010');
            assertSame(true, $delSub['deleted'], "{$modeName} deleteWatchSubscription");

            $fb = $client->submitFeedback(['category' => 'text_error', 'summary' => 'Clause 2 wording differs from gazette']);
            assertSame('queued_for_review', $fb['status'], "{$modeName} submitFeedback");

            $anns = $client->listAnnotations();
            assertSame(1, count($anns), "{$modeName} listAnnotations");

            $ann = $client->createAnnotation(['kind' => 'bookmark', 'node_uri' => 'vn/nd/2020/123-nd-cp/art-10', 'title' => 'E-invoice']);
            assertSame('E-invoice', $ann['title'], "{$modeName} createAnnotation");

            $delAnn = $client->deleteAnnotation('01950000-0000-7000-8000-000000000020');
            assertSame(true, $delAnn['deleted'], "{$modeName} deleteAnnotation");

            $spec = $client->getOpenApiSpec();
            assertSame('3.1.0', $spec['openapi'], "{$modeName} getOpenApiSpec");

            // MCP Streamable HTTP 2025-03-26 (handshake + SSE >70KB + JSON-RPC error + all 11 tools)
            $mcp = new DosLawMcpClient($apiKey, $mcpUrl, maxRetries: 0, transport: $transportFn);
            $init = $mcp->initialize();
            assertSame('2025-03-26', $init['protocolVersion'], "{$modeName} MCP initialize");
            assertSame('sess-php-2026', $mcp->getSessionId(), "{$modeName} MCP sessionId");

            assertSame([], $mcp->ping(), "{$modeName} MCP ping");

            $listed = $mcp->listTools();
            assertSame('search_laws', $listed['tools'][0]['name'] ?? '', "{$modeName} MCP SSE tools/list");
            assertTrue(strlen($listed['tools'][0]['description'] ?? '') > 70_000, "{$modeName} MCP SSE large payload");

            /** @var LawApiException $rpcErr */
            $rpcErr = assertThrows(LawApiException::class, static fn () => $mcp->callTool('unknown_tool', []), "{$modeName} MCP JSON-RPC error");
            assertSame(-32602, $rpcErr->details['jsonRpcCode'] ?? null, "{$modeName} JSON-RPC error code");

            $mcpCalls = [
                ['search_laws', static fn (): array => $mcp->searchLaws(['query' => 'hóa đơn điện tử'])],
                ['get_article', static fn (): array => $mcp->getArticle(['node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2'])],
                ['get_law_as_of', static fn (): array => $mcp->getLawAsOf(['doc_uri' => 'vn/nd/2020/123-nd-cp', 'as_of_date' => '2025-12-31', 'locale' => 'en'])],
                ['check_effectiveness', static fn (): array => $mcp->checkEffectiveness(['doc_uri_or_node_uri' => 'vn/nd/2020/123-nd-cp', 'as_of_date' => '2025-12-31'])],
                ['compare_versions', static fn (): array => $mcp->compareVersions(['node_uri' => 'vn/nd/2020/123-nd-cp/art-10', 'date_a' => '2025-01-01', 'date_b' => '2026-07-01'])],
                ['get_related_laws', static fn (): array => $mcp->getRelatedLaws(['doc_uri' => 'vn/nd/2020/123-nd-cp', 'depth' => 2])],
                ['get_recent_changes', static fn (): array => $mcp->getRecentChanges(['since_date' => '2026-01-01'])],
                ['get_wiki_topic', static fn (): array => $mcp->getWikiTopic(['slug_or_query' => 'hoa-don-dien-tu'])],
                ['verify_citation', static fn (): array => $mcp->verifyCitation(['claim_text' => 'claim', 'cited_doc_number' => '123/2020/ND-CP'])],
                ['check_obligations', static fn (): array => $mcp->checkObligations(['entity_profile' => ['entity_type' => 'sme'], 'period_ym' => '2026-07'])],
                ['subscribe_changes', static fn (): array => $mcp->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://example.com/hook', 'tenant_org_id' => 'ignored'])],
            ];
            foreach ($mcpCalls as [$toolName, $fn]) {
                $sc = DosLawMcpClient::extractStructuredContent($fn());
                assertSame(true, $sc['ok'] ?? false, "{$modeName} MCP {$toolName} ok");
                assertSame($toolName, $sc['tool'] ?? '', "{$modeName} MCP {$toolName} name");
                assertSame('seen', $sc['session'] ?? '', "{$modeName} MCP {$toolName} session");
            }
        }
    } finally {
        foreach ($pipes as $pipe) {
            if (is_resource($pipe)) {
                fclose($pipe);
            }
        }
        proc_terminate($proc);
        proc_close($proc);
        @unlink($routerFile);
    }
});

// =========================================================================
// 6. MCP Client Retries, Gateway LawApiError, SSE ID Matching & Autoload Safety
// =========================================================================
runTest('DosLawMcpClient retries, gateway error codes, SSE ID matching, and autoload idempotency', static function (): void {
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawMcpClient(''), 'empty MCP apiKey');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawMcpClient('dos_sk_t', 'http://api.dos.ai/mcp/law'), 'non-loopback http MCP');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawMcpClient("dos_sk_bad\r\n"), 'CRLF in MCP apiKey');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawMcpClient('dos_sk_t', protocolVersion: "2025-03-26\n"), 'LF in MCP protocolVersion');

    $testSecret = 'dos_sk_' . str_repeat('m', 24);
    $debugMcp = new DosLawMcpClient($testSecret);
    assertTrue(!str_contains(print_r($debugMcp, true), $testSecret), 'MCP __debugInfo redacts apiKey');

    // Retry 429/503 on listTools, no retry on subscribeChanges, gateway string LawApiError mapping
    $listAttempts = 0;
    $subAttempts = 0;
    $slept = [];
    $mcpMock = new DosLawMcpClient(
        $testSecret,
        'https://api.dos.ai/mcp/law',
        maxRetries: 2,
        retryBaseDelaySeconds: 0.1,
        retryMaxDelaySeconds: 5.0,
        transport: static function (string $m, string $u, #[\SensitiveParameter] array $h, ?string $body) use (&$listAttempts, &$subAttempts): array {
            $req = json_decode((string) $body, true);
            $rpcMethod = $req['method'] ?? '';
            if ($rpcMethod === 'tools/list') {
                $listAttempts++;
                if ($listAttempts === 1) {
                    return ['status' => 429, 'headers' => ['retry-after' => '1'], 'body' => '{"error":{"code":"RATE_LIMITED","message":"Wait"}}'];
                }
                if ($listAttempts === 2) {
                    return ['status' => 503, 'headers' => [], 'body' => 'busy'];
                }
                return ['status' => 200, 'headers' => ['content-type' => 'application/json'], 'body' => json_encode(['jsonrpc' => '2.0', 'id' => $req['id'], 'result' => ['tools' => [['name' => 'search_laws']]]])];
            }
            if ($rpcMethod === 'tools/call' && ($req['params']['name'] ?? '') === 'subscribe_changes') {
                $subAttempts++;
                return ['status' => 503, 'headers' => [], 'body' => 'busy'];
            }
            if ($rpcMethod === 'ping') {
                return [
                    'status' => 401,
                    'headers' => ['content-type' => 'application/json', 'x-request-id' => 'req-hdr-401'],
                    'body' => json_encode([
                        'error' => [
                            'type' => 'permission_error',
                            'code' => 'UNAUTHORIZED',
                            'message' => 'Invalid API key',
                            'request_id' => 'req_gw_mcp_401',
                        ],
                    ]),
                ];
            }
            return ['status' => 200, 'headers' => ['content-type' => 'application/json'], 'body' => json_encode(['jsonrpc' => '2.0', 'id' => $req['id'] ?? 1, 'result' => ['negotiated' => true]])];
        },
        sleep: static function (float $s) use (&$slept): void {
            $slept[] = $s;
        },
    );

    $listed = $mcpMock->listTools();
    assertSame('search_laws', $listed['tools'][0]['name'] ?? '', 'MCP retry listTools succeeded');
    assertSame(3, $listAttempts, 'MCP listTools retried twice');
    assertSame([1.0, 0.2], $slept, 'MCP Retry-After then exponential backoff');

    assertThrows(LawApiException::class, static fn () => $mcpMock->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://example.com/hook']), 'MCP subscribeChanges no retry');
    assertSame(1, $subAttempts, 'MCP subscribeChanges must never retry');

    /** @var LawApiException $gwErr */
    $gwErr = assertThrows(LawApiException::class, static fn () => $mcpMock->ping(), 'MCP gateway string error code');
    assertSame(401, $gwErr->httpStatus, 'gateway httpStatus');
    assertSame('UNAUTHORIZED', $gwErr->errorCode, 'gateway string errorCode preserved');
    assertSame('req_gw_mcp_401', $gwErr->requestId, 'gateway request_id preserved');
    assertTrue(!str_contains($gwErr->getMessage(), 'MCP JSON-RPC error 0'), 'string code must not become JSON-RPC error 0');

    // SSE matching by request ID even when trailing server notification follows response
    $sseWithTrailingNotif = implode("\n", [
        'event: message',
        'data: {"jsonrpc":"2.0","id":42,"result":{"tools":[{"name":"search_laws"}]}}',
        '',
        'event: notification',
        'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":100}}',
        '',
    ]);
    $sseSelected = DosLawMcpClient::parseSseJsonRpc($sseWithTrailingNotif, 42);
    assertSame(42, $sseSelected['id'] ?? null, 'SSE prefers event matching request id');
    assertSame('search_laws', $sseSelected['result']['tools'][0]['name'] ?? '', 'SSE matched result preserved');

    // SSE rejects missing matching ID when expectedId is provided; non-SSE rejects mismatched ID; initialize adopts negotiated protocolVersion
    $sseMissingId = implode("\n", [
        'event: notification',
        'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":100}}',
        '',
    ]);
    assertThrows(LawApiException::class, static fn () => DosLawMcpClient::parseSseJsonRpc($sseMissingId, 42), 'SSE throws when expectedId is missing');

    $mismatchClient = new DosLawMcpClient(
        'dos_sk_mismatch',
        'https://api.dos.ai/mcp/law',
        maxRetries: 0,
        transport: static fn (): array => [
            'status' => 200,
            'headers' => ['content-type' => 'application/json'],
            'body' => '{"jsonrpc":"2.0","id":999,"result":{}}',
        ],
    );
    assertThrows(LawApiException::class, static fn () => $mismatchClient->ping(), 'non-SSE rejects mismatched JSON-RPC id');

    $seenProtoHeaders = [];
    $negClient = new DosLawMcpClient(
        'dos_sk_neg',
        'https://api.dos.ai/mcp/law',
        maxRetries: 0,
        transport: static function (string $m, string $u, #[\SensitiveParameter] array $h, ?string $b) use (&$seenProtoHeaders): array {
            $seenProtoHeaders[] = $h['MCP-Protocol-Version'] ?? '';
            $req = json_decode((string) $b, true);
            $method = $req['method'] ?? '';
            if ($method === 'notifications/initialized') {
                return ['status' => 202, 'headers' => [], 'body' => ''];
            }
            $res = $method === 'initialize' ? ['protocolVersion' => '2025-06-18'] : [];
            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode(['jsonrpc' => '2.0', 'id' => $req['id'], 'result' => $res]),
            ];
        },
    );
    $negClient->initialize();
    $negClient->ping();
    assertSame(['2025-03-26', '2025-06-18', '2025-06-18'], $seenProtoHeaders, 'initialize adopts negotiated protocolVersion');

    // getWikiTopicBySlug include_stale=false query serialization + requireNonEmptyString trims URI
    $capturedWikiUrl = '';
    $capturedArtUrl = '';
    $wikiClient = new DosLawClient(
        'dos_sk_wiki',
        'https://api.dos.ai/v1/law',
        transport: static function (string $m, string $u) use (&$capturedWikiUrl, &$capturedArtUrl): array {
            if (str_contains($u, '/wiki/topics/')) {
                $capturedWikiUrl = $u;
                return ['status' => 200, 'headers' => ['content-type' => 'application/json'], 'body' => '{"slug":"hoa-don-dien-tu"}'];
            }
            $capturedArtUrl = $u;
            return ['status' => 200, 'headers' => ['content-type' => 'application/json'], 'body' => '{"breadcrumbs":[]}'];
        },
    );
    $wikiClient->getWikiTopicBySlug('hoa-don-dien-tu', false);
    assertTrue(str_ends_with($capturedWikiUrl, '/wiki/topics/hoa-don-dien-tu?include_stale=false'), 'include_stale=false serialized');
    $wikiClient->getArticle(['node_uri' => '  vn/nd/2020/123-nd-cp/art-10  ']);
    assertTrue(str_contains($capturedArtUrl, 'node_uri=vn%2Fnd%2F2020%2F123-nd-cp%2Fart-10'), 'requireNonEmptyString trims node_uri');

    // Composer files (plain require) after Autoload.php (require_once) must not fatal
    foreach (['Version.php', 'Constants.php', 'Uri.php', 'Webhooks.php'] as $f) {
        require __DIR__ . '/../src/' . $f;
    }

    // #[\SensitiveParameter] hides secrets in stack traces even when zend.exception_ignore_args=0
    $autoloadAbs = realpath(__DIR__ . '/../src/Autoload.php');
    assertTrue($autoloadAbs !== false, 'resolve Autoload.php path');
    $probeHeader = 'require ' . var_export($autoloadAbs, true) . ";\n";
    $probeBody = <<<'PHP'
$secret = 'dos_sk_' . str_repeat('z', 24);
$assertNoSecretInTrace = static function (#[\SensitiveParameter] callable $fn, string $label) use ($secret): void {
    try {
        $fn();
        fwrite(STDERR, "EXPECTED THROW: {$label}\n");
        exit(4);
    } catch (\Throwable $e) {
        $dump = print_r($e->getTrace(), true);
        if (str_contains($dump, $secret)) {
            fwrite(STDERR, "LEAKED SECRET IN TRACE ({$label})\n");
            exit(2);
        }
    }
};
$assertNoSecretInTrace(static fn () => \Dos\Law\DosLawClient::sendWithStreams('GET', 'http://127.0.0.1:1', ['Authorization' => 'Bearer ' . $secret], null, 0.1, [$secret]), 'streams_connect');
$assertNoSecretInTrace(static fn () => \Dos\Law\DosLawClient::sendWithStreams('GET', 'http://127.0.0.1:1', ['Authorization' => 'Bearer ' . $secret . "\r\n"], null, 0.1, [$secret]), 'streams_crlf');
$assertNoSecretInTrace(static fn () => new \Dos\Law\DosLawClient($secret . "\r\n"), 'client_ctor_crlf');
$assertNoSecretInTrace(static fn () => (new \Dos\Law\DosLawClient($secret, 'http://127.0.0.1:1', 0.2, 0))->browseCatalog(), 'client_live_connect');
$assertNoSecretInTrace(static fn () => (new \Dos\Law\DosLawMcpClient($secret, 'http://127.0.0.1:1', timeoutSeconds: 0.2, maxRetries: 0))->ping(), 'mcp_live_connect');
$assertNoSecretInTrace(static fn () => \Dos\Law\Webhooks::signWebhookPayload($secret, '{}', 0), 'webhook_sign');
$mcpEcho = new \Dos\Law\DosLawMcpClient(
    $secret,
    'https://api.dos.ai/mcp/law',
    maxRetries: 0,
    transport: static fn (): array => [
        'status' => 401,
        'headers' => ['content-type' => 'application/json'],
        'body' => json_encode(['error' => ['code' => 'UNAUTHORIZED', 'message' => 'Bad key ' . $secret]]),
    ],
);
$assertNoSecretInTrace(static fn () => $mcpEcho->ping(), 'mcp_json_error');
PHP;
    $repoRoot = realpath(__DIR__ . '/../../..');
    $proc = proc_open(
        [PHP_BINARY, '-d', 'zend.exception_ignore_args=0', '-r', $probeHeader . $probeBody],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $p,
        $repoRoot !== false ? $repoRoot : null,
    );
    assertTrue(is_resource($proc), 'spawn trace probe');
    fclose($p[0]);
    $out = stream_get_contents($p[1]);
    $err = stream_get_contents($p[2]);
    fclose($p[1]);
    fclose($p[2]);
    $exit = proc_close($proc);
    assertSame(0, $exit, "SensitiveParameter trace probe failed ({$exit}): {$err} {$out}");
});

echo sprintf("\nSummary: %d passed, %d failed\n", $passed, $failed);
exit($failed === 0 ? 0 : 1);
