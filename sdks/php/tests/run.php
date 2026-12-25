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
use Dos\Law\TaxCode;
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
    assertSame('0.49.0', Version::SDK_VERSION, 'SDK_VERSION');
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

    // Business Risk & Watch constants
    assertSame(5, count(Constants::LEGAL_WEBHOOK_EVENT_TYPES), 'LEGAL_WEBHOOK_EVENT_TYPES count');
    assertSame(2, count(Constants::BUSINESS_RISK_WEBHOOK_EVENT_TYPES), 'BUSINESS_RISK_WEBHOOK_EVENT_TYPES count');
    assertSame(7, count(Constants::WEBHOOK_EVENT_TYPES), 'WEBHOOK_EVENT_TYPES count');
    assertSame(['legal', 'business_risk_mst', 'both'], Constants::WATCH_SUBSCRIPTION_SCOPES, 'WATCH_SUBSCRIPTION_SCOPES');
    assertSame(['in_app_only', 'webhook'], Constants::WATCH_DELIVERY_MODES, 'WATCH_DELIVERY_MODES');
    assertSame(['vat_einvoice', 'sales_einvoice', 'pos_cash_register'], Constants::INVOICE_TYPES, 'INVOICE_TYPES');
    assertSame(['equal', 'delete', 'insert'], Constants::WORD_DIFF_OPS, 'WORD_DIFF_OPS');
    assertSame(['none', 'low', 'medium', 'high', 'critical'], Constants::REGULATORY_IMPACT_LEVELS, 'REGULATORY_IMPACT_LEVELS');
    assertSame(Constants::REGULATORY_IMPACT_LEVELS, \Dos\Law\REGULATORY_IMPACT_LEVELS, 'ns REGULATORY_IMPACT_LEVELS');
    assertSame(['mapped_obligations', 'unmapped_text_change', 'no_change'], Constants::REGULATORY_IMPACT_BASES, 'REGULATORY_IMPACT_BASES');
    assertSame(Constants::REGULATORY_IMPACT_BASES, \Dos\Law\REGULATORY_IMPACT_BASES, 'ns REGULATORY_IMPACT_BASES');
    assertSame(['sme', 'hkd', 'llc', 'jsc', 'fdi', 'individual', 'other'], Constants::ENTITY_TYPES, 'ENTITY_TYPES');
    assertSame(Constants::ENTITY_TYPES, \Dos\Law\ENTITY_TYPES, 'ns ENTITY_TYPES');
    assertSame(['deduction', 'direct', 'presumptive'], Constants::TAX_METHODS, 'TAX_METHODS');
    assertSame(Constants::TAX_METHODS, \Dos\Law\TAX_METHODS, 'ns TAX_METHODS');
    assertSame(12, count(Constants::BUSINESS_RISK_NOTICE_TYPES), 'BUSINESS_RISK_NOTICE_TYPES count');
    assertSame(7, count(Constants::INVOICE_TEMPORAL_VERDICTS), 'INVOICE_TEMPORAL_VERDICTS count');
    assertSame(160, Constants::CATALOG_QUERY_MAX_LENGTH, 'CATALOG_QUERY_MAX_LENGTH');
    assertSame(Constants::CATALOG_QUERY_MAX_LENGTH, \Dos\Law\CATALOG_QUERY_MAX_LENGTH, 'ns CATALOG_QUERY_MAX_LENGTH');
});

// =========================================================================
// 1b. Strict ASCII TaxCode Tests
// =========================================================================
runTest('TaxCode validates and classifies strict ASCII Vietnamese MST/CCCD codes', static function (): void {
    assertSame(true, TaxCode::isValid('0101234567'), '10-digit enterprise valid');
    assertSame(true, \Dos\Law\isValidTaxCode('0101234567'), 'ns isValidTaxCode enterprise');
    assertSame('enterprise', TaxCode::classifyKind('0101234567'), 'enterprise kind');
    assertSame('enterprise', \Dos\Law\classifyTaxCodeKind('0101234567'), 'ns classifyTaxCodeKind enterprise');

    assertSame(true, TaxCode::isValid('0101234567-001'), '10-3 branch valid');
    assertSame('branch', TaxCode::classifyKind('0101234567-001'), 'branch kind');

    assertSame(true, TaxCode::isValid('012345678901'), '12-digit household CCCD valid');
    assertSame('household', TaxCode::classifyKind('012345678901'), 'household kind');

    $invalidCodes = [
        '',
        '123456789',
        '12345678901',
        '1234567890123',
        '0101234567-01',
        '0101234567-0001',
        '0101234567_001',
        '010123456a',
        "0101234567\n",
        "\n0101234567",
        ' 0101234567',
        '0101234567 ',
        '٠١٠١٢٣٤٥٦٧', // Arabic-Indic digits
        '０１０１２３４５６７', // Fullwidth digits
    ];
    foreach ($invalidCodes as $bad) {
        assertSame(false, TaxCode::isValid($bad), 'invalid tax code rejected: ' . json_encode($bad));
        assertThrows(\InvalidArgumentException::class, static fn () => TaxCode::classifyKind($bad), 'classifyKind throws on invalid: ' . json_encode($bad));
    }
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

    // Consolidated legal document (VBHN) detection (#11148)
    $vbhnCases = [
        ['vn/vbhn/2025/01-vbhn-vpqh', null, true],
        ['vn/vbhn/2025/01-vbhn-vpqh/art-10/cl-2', '', true],
        ['VN/VBHN/2025/01-vbhn-vpqh', null, true],
        ['  vn/vbhn/2025/01-vbhn-vpqh  ', null, true],
        [null, '01/VBHN-VPQH', true],
        ['', '12/vbhn-btc', true],
        [null, 'VBHN 05/2025', true],
        [null, '01/2025/VBHN', true],
        [null, 'VBHN', true],
        [null, '01-vbhn-2025', true],
        [null, "01/VBHN\tVPQH", true],
        [null, "01/VBHN\u{00A0}VPQH", true],
        ['vn/nd/2020/123-nd-cp', '01/VBHN-BTC', true],
        [null, null, false],
        ['', '', false],
        ['   ', '   ', false],
        ['vn/nd/2020/123-nd-cp', '123/2020/NĐ-CP', false],
        ['vn/luat/2019/38-2019-qh14', '38/2019/QH14', false],
        ['vn/nd/2020/123-nd-cp', '01/VBHNA-VPQH', false],
        ['vn/nd/2020/123-nd-cp', '01/XVBHN-VPQH', false],
        ['vn/nd/2020/123-nd-cp', '01/VBHN_VPQH', false],
        ['vn/nd/2020/01-vbhn-vpqh', '', false],
    ];
    foreach ($vbhnCases as [$docUri, $docNumber, $want]) {
        $label = sprintf('isConsolidatedLegalDocRef(%s, %s)', json_encode($docUri), json_encode($docNumber));
        assertSame($want, Uri::isConsolidatedLegalDocRef($docUri, $docNumber), $label);
        assertSame($want, \Dos\Law\isConsolidatedLegalDocRef($docUri, $docNumber), 'ns ' . $label);
    }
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

    // Business Risk & Watch validation before HTTP
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->checkBusinessRisk(['tax_code' => '12345']), 'invalid tax_code in checkBusinessRisk');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->checkBusinessRisk(['tax_code' => "0101234567\n"]), 'newline tax_code rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->checkBusinessRisk(['tax_code' => '٠١٠١٢٣٤٥٦٧']), 'non-ASCII tax_code rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->checkBusinessRisk(['tax_code' => '0101234567', 'include_industries' => 'yes']), 'non-bool include_industries');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->checkInvoiceVendorRisk(['tax_code' => '0101234567', 'invoice_date' => '2026-02-31']), 'invalid calendar invoice_date');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->checkInvoiceVendorRisk(['tax_code' => '0101234567', 'invoice_date' => '2026-01-15', 'invoice_amount_vnd' => -1]), 'negative invoice_amount_vnd');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->checkInvoiceVendorRisk(['tax_code' => '0101234567', 'invoice_date' => '2026-01-15', 'invoice_type' => 'paper']), 'invalid invoice_type');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->listMstWatchlist(['limit' => 0]), 'watchlist limit=0');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->listMstWatchlist(['limit' => 501]), 'watchlist limit=501');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->listMstWatchlist(['offset' => -1]), 'watchlist offset=-1');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->listMstWatchlist(['offset' => 10_001]), 'watchlist offset=10001');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->addMstWatchlist(['items' => []]), 'empty watchlist items');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->addMstWatchlist(['items' => [['tax_code' => 'bad']]]), 'invalid watchlist tax_code');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->addMstWatchlist(['subscription_id' => 'not-a-uuid', 'items' => [['tax_code' => '0101234567']]]), 'invalid subscription_id UUID');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->deleteMstWatchlistItem('not-a-uuid'), 'deleteMstWatchlistItem rejects non-UUID');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->createBusinessRiskCorrection(['tax_code' => '0101234567', 'evidence_note' => '   ']), 'blank evidence_note rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->createBusinessRiskCorrection(['tax_code' => '0101234567', 'target_record_id' => 'bad-uuid', 'evidence_note' => 'ok']), 'bad target_record_id UUID');

    // Flexible subscribeChanges validation (rejects tenant_org_id & non-HTTPS webhook_url)
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://example.com/hook', 'tenant_org_id' => 'evil_tenant']), 'tenant_org_id rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'http://example.com/hook']), 'http webhook_url rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'http://127.0.0.1:8080/hook']), 'loopback http webhook_url rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://user:pass@example.com/hook']), 'embedded creds webhook_url rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['domains' => ['tax'], 'delivery_mode' => 'webhook']), 'webhook delivery_mode requires webhook_url');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['domains' => ['tax'], 'delivery_mode' => 'webhook', 'webhook_url' => null]), 'webhook delivery_mode rejects null webhook_url');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['domains' => ['tax'], 'delivery_mode' => 'in_app_only', 'webhook_url' => 'https://example.com/hook']), 'in_app_only rejects webhook_url');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['subscription_scope' => 'invalid_scope', 'domains' => ['tax']]), 'invalid subscription_scope');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['delivery_mode' => 'sms', 'domains' => ['tax']]), 'invalid delivery_mode');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->subscribeChanges(['subscription_scope' => 'legal']), 'legal scope requires domains or doc_uris');

    // Regulatory Impact Assessment validation before HTTP
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
        'tenant_org_id' => 'evil_tenant',
    ]), 'assessRegulatoryImpact rejects tenant_org_id');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme', 'tenant_org_id' => 'evil_tenant'],
    ]), 'assessRegulatoryImpact rejects nested tenant_org_id in entity_profile');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]), 'assessRegulatoryImpact requires node_uri or doc_uri');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'invalid-uri',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]), 'assessRegulatoryImpact rejects invalid node_uri');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'doc_uri' => 'vn/nd/2020/123-nd-cp/art-10',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]), 'assessRegulatoryImpact rejects node URI passed as doc_uri');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
    ]), 'assessRegulatoryImpact requires entity_profile, entity_profile_id, or project_id');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2026-07-01',
        'date_b' => '2025-01-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]), 'assessRegulatoryImpact rejects date_a > date_b');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2026-02-31',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]), 'assessRegulatoryImpact rejects invalid calendar date_a');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'unknown_type'],
    ]), 'assessRegulatoryImpact rejects invalid entity_type');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme', 'tax_method' => 'flat'],
    ]), 'assessRegulatoryImpact rejects invalid tax_method');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme', 'annual_revenue_vnd' => -1],
    ]), 'assessRegulatoryImpact rejects negative annual_revenue_vnd');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme', 'employee_count' => -5],
    ]), 'assessRegulatoryImpact rejects negative employee_count');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile_id' => 'not-a-uuid',
    ]), 'assessRegulatoryImpact rejects invalid entity_profile_id UUID');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'project_id' => 'not-a-uuid',
    ]), 'assessRegulatoryImpact rejects invalid project_id UUID');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
        'domains' => array_fill(0, 21, 'tax'),
    ]), 'assessRegulatoryImpact rejects >20 domains');
    assertThrows(\InvalidArgumentException::class, static fn () => $vClient->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
        'domains' => ['tax', '   '],
    ]), 'assessRegulatoryImpact rejects blank domain item');

    assertSame(0, $calls, 'zero HTTP calls on invalid inputs');

    // Valid payload builder variants (same-day date_a === date_b, doc_uri + entity_profile_id, node_uri + project_id)
    $builtDoc = DosLawClient::buildAssessRegulatoryImpactPayload([
        'doc_uri' => '  vn/nd/2020/123-nd-cp  ',
        'date_a' => '2026-07-01',
        'date_b' => '2026-07-01',
        'entity_profile_id' => '01950000-0000-7000-8000-000000000060',
        'domains' => [' tax ', 'einvoice'],
    ]);
    assertSame('vn/nd/2020/123-nd-cp', $builtDoc['doc_uri'], 'buildAssessRegulatoryImpactPayload trims doc_uri');
    assertSame(['tax', 'einvoice'], $builtDoc['domains'], 'buildAssessRegulatoryImpactPayload trims domains');

    $builtProj = DosLawClient::buildAssessRegulatoryImpactPayload([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'project_id' => '01950000-0000-7000-8000-000000000061',
    ]);
    assertSame('01950000-0000-7000-8000-000000000061', $builtProj['project_id'], 'buildAssessRegulatoryImpactPayload accepts project_id');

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

    // Non-retryable mutating endpoints (subscribeChanges, submitFeedback, createAnnotation, addMstWatchlist, createBusinessRiskCorrection)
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
    ]), 'subscribeChanges fails without retry');
    assertThrows(LawApiException::class, static fn () => $writeClient->submitFeedback(['category' => 'text_error', 'summary' => 'Clause 2 wording check']), 'submitFeedback fails without retry');
    assertThrows(LawApiException::class, static fn () => $writeClient->createAnnotation(['kind' => 'bookmark', 'node_uri' => 'vn/nd/2020/123-nd-cp/art-10', 'title' => 'BM']), 'createAnnotation fails without retry');
    assertThrows(LawApiException::class, static fn () => $writeClient->addMstWatchlist(['items' => [['tax_code' => '0101234567']]]), 'addMstWatchlist fails without retry');
    assertThrows(LawApiException::class, static fn () => $writeClient->createBusinessRiskCorrection(['tax_code' => '0101234567', 'evidence_note' => 'Correction note']), 'createBusinessRiskCorrection fails without retry');
    assertSame(5, $writeCalls, 'mutating endpoints never retried');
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
        echo json_encode([
            'node_uri' => $body['node_uri'],
            'date_a' => $body['date_a'],
            'date_b' => $body['date_b'],
            'version_a_id' => null,
            'version_b_id' => null,
            'changed' => true,
            'diff_hunks' => [],
            'word_diff_ops' => [
                ['type' => 'equal', 'text' => 'Mức phạt '],
                ['type' => 'delete', 'text' => '20 triệu'],
                ['type' => 'insert', 'text' => '5 triệu'],
            ],
            'amending_doc_number' => '70/2025/NĐ-CP',
            'amending_doc_uri' => 'vn/nd/2025/70-2025-nd-cp',
            'amendment_effective_date' => '2025-07-01',
            'prior_version_date' => '2025-01-01',
        ]);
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
    case 'POST /v1/law/compliance/impact':
        $targetUri = $body['node_uri'] ?? $body['doc_uri'] ?? '';
        echo json_encode([
            'target_uri' => $targetUri,
            'date_a' => $body['date_a'] ?? '',
            'date_b' => $body['date_b'] ?? '',
            'impact_level' => 'high',
            'impact_basis' => 'mapped_obligations',
            'added_obligations' => [],
            'modified_obligations' => [],
            'removed_obligations' => [],
            'affected_rule_codes' => ['EINVOICE_POS_2025'],
            'action_items' => ['Review POS e-invoice threshold under 70/2025/ND-CP.'],
            'transition_notes' => ['Effective from 2025-06-01.'],
            'diff_summary' => [
                'node_uri' => $targetUri,
                'version_a_id' => '01950000-0000-7000-8000-000000000071',
                'version_b_id' => '01950000-0000-7000-8000-000000000072',
                'changed' => true,
                'added_hunks' => 1,
                'deleted_hunks' => 0,
                'replaced_hunks' => 1,
                'amending_doc_number' => '70/2025/NĐ-CP',
                'amending_doc_uri' => 'vn/nd/2025/70-2025-nd-cp',
                'amendment_effective_date' => '2025-06-01',
                'operative_amending_acts' => [
                    [
                        'doc_uri' => 'vn/nd/2025/70-2025-nd-cp',
                        'doc_number' => '70/2025/NĐ-CP',
                        'effective_date' => '2025-06-01',
                        'relation_type' => 'amends',
                        'affected_node_uris' => [$targetUri],
                    ],
                ],
                'consolidated_source_doc_number' => '01/VBHN-BTC',
                'consolidated_source_doc_uri' => 'vn/vbhn/2025/01-vbhn-btc',
                'consolidated_source_effective_date' => '2025-06-15',
            ],
            'source_version_ids' => ['01950000-0000-7000-8000-000000000072'],
            'human_review_required' => true,
            'warnings' => [],
        ]);
        break;
    case 'POST /v1/law/watch/subscriptions':
        http_response_code(201);
        $hasWebhook = isset($body['webhook_url']) && is_string($body['webhook_url']);
        echo json_encode([
            'subscription_id' => '01950000-0000-7000-8000-000000000010',
            'domains' => $body['domains'] ?? [],
            'doc_uris' => $body['doc_uris'] ?? [],
            'entity_profile_id' => $body['entity_profile_id'] ?? null,
            'webhook_url_host' => $hasWebhook ? (parse_url($body['webhook_url'], PHP_URL_HOST) ?: 'example.com') : null,
            'signing_secret_once' => $hasWebhook ? 'whsec_test_123456789012345678901234' : null,
            'subscription_scope' => $body['subscription_scope'] ?? 'legal',
            'delivery_mode' => $body['delivery_mode'] ?? ($hasWebhook ? 'webhook' : 'in_app_only'),
            'created_at' => '2026-12-10T02:00:00Z',
        ]);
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
    case 'GET /v1/law/entitlements':
        echo json_encode(['tier' => 'usage_based_cloud', 'watchlist_plan' => 'starter', 'watchlist_max_msts' => 50, 'can_write' => true]);
        break;
    case 'POST /v1/law/risk/lookup':
        echo json_encode(['tax_code' => $body['tax_code'] ?? '', 'query_empty' => ($_SERVER['QUERY_STRING'] ?? '') === '', 'overall_status' => 'no_adverse_record', 'confirmed_signals' => [], 'fuzzy_candidates' => []]);
        break;
    case 'POST /v1/law/risk/invoice-check':
        echo json_encode(['tax_code' => $body['tax_code'] ?? '', 'invoice_date' => $body['invoice_date'] ?? '', 'temporal_verdict' => 'no_notice_recorded_verify_directly', 'triggering_notices' => []]);
        break;
    case 'GET /v1/law/risk/watchlist':
        echo json_encode(['subscription_id' => '01950000-0000-7000-8000-000000000010', 'items' => [], 'total' => 0, 'watchlist_plan' => 'starter', 'watchlist_max_msts' => 50, 'sweep_cadence' => 'daily', 'query' => $_GET]);
        break;
    case 'POST /v1/law/risk/watchlist':
        http_response_code(201);
        echo json_encode(['subscription_id' => '01950000-0000-7000-8000-000000000010', 'added' => [['item_id' => '01950000-0000-7000-8000-000000000040', 'tax_code' => $body['items'][0]['tax_code'] ?? '']], 'skipped_duplicates' => [], 'total_watched' => 1, 'watchlist_max_msts' => 50]);
        break;
    case 'DELETE /v1/law/risk/watchlist/01950000-0000-7000-8000-000000000040':
        echo json_encode(['deleted' => true, 'item_id' => '01950000-0000-7000-8000-000000000040', 'tax_code' => '0101234567', 'total_watched' => 0]);
        break;
    case 'POST /v1/law/risk/corrections':
        http_response_code(201);
        echo json_encode(['request_id' => '01950000-0000-7000-8000-000000000050', 'tax_code' => $body['tax_code'] ?? '', 'status' => 'open', 'created_at' => '2026-12-10T02:00:00Z']);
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
            assertSame(3, count($cmp['word_diff_ops'] ?? []), "{$modeName} compareVersions word_diff_ops");
            assertSame('70/2025/NĐ-CP', $cmp['amending_doc_number'] ?? '', "{$modeName} compareVersions amending_doc_number");
            assertSame('vn/nd/2025/70-2025-nd-cp', $cmp['amending_doc_uri'] ?? '', "{$modeName} compareVersions amending_doc_uri");
            assertSame('2025-07-01', $cmp['amendment_effective_date'] ?? '', "{$modeName} compareVersions amendment_effective_date");
            assertSame('2025-01-01', $cmp['prior_version_date'] ?? '', "{$modeName} compareVersions prior_version_date");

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

            $impact = $client->assessRegulatoryImpact([
                'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
                'date_a' => '2025-01-01',
                'date_b' => '2026-07-01',
                'entity_profile' => [
                    'entity_type' => 'sme',
                    'tax_method' => 'deduction',
                    'annual_revenue_vnd' => 5_000_000_000,
                    'employee_count' => 25,
                    'industry_code' => 'G47',
                    'region_code' => 'ha-noi',
                ],
                'domains' => ['tax', 'einvoice'],
            ]);
            assertSame('vn/nd/2020/123-nd-cp/art-10/cl-2', $impact['target_uri'], "{$modeName} assessRegulatoryImpact target_uri");
            assertSame('high', $impact['impact_level'], "{$modeName} assessRegulatoryImpact impact_level");
            assertSame('mapped_obligations', $impact['impact_basis'] ?? '', "{$modeName} assessRegulatoryImpact impact_basis");
            assertSame(true, $impact['human_review_required'], "{$modeName} assessRegulatoryImpact human_review_required");
            assertSame(true, $impact['diff_summary']['changed'] ?? false, "{$modeName} assessRegulatoryImpact diff_summary.changed");
            assertSame(1, count($impact['diff_summary']['operative_amending_acts'] ?? []), "{$modeName} assessRegulatoryImpact operative_amending_acts");
            assertSame('vn/nd/2025/70-2025-nd-cp', $impact['diff_summary']['operative_amending_acts'][0]['doc_uri'] ?? '', "{$modeName} assessRegulatoryImpact operative_amending_acts[0].doc_uri");
            assertSame('01/VBHN-BTC', $impact['diff_summary']['consolidated_source_doc_number'] ?? '', "{$modeName} assessRegulatoryImpact consolidated_source_doc_number");
            assertSame('vn/vbhn/2025/01-vbhn-btc', $impact['diff_summary']['consolidated_source_doc_uri'] ?? '', "{$modeName} assessRegulatoryImpact consolidated_source_doc_uri");
            assertSame('2025-06-15', $impact['diff_summary']['consolidated_source_effective_date'] ?? '', "{$modeName} assessRegulatoryImpact consolidated_source_effective_date");

            $sub = $client->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://example.com/hook']);
            assertSame('example.com', $sub['webhook_url_host'], "{$modeName} subscribeChanges");

            $subDocOnly = $client->subscribeChanges(['doc_uris' => ['vn/nd/2020/123-nd-cp'], 'delivery_mode' => 'in_app_only', 'webhook_url' => null]);
            assertSame('in_app_only', $subDocOnly['delivery_mode'], "{$modeName} subscribeChanges doc_uris-only in_app_only");
            assertSame(null, $subDocOnly['webhook_url_host'], "{$modeName} subscribeChanges in_app_only null host");

            $subMstOnly = $client->subscribeChanges(['subscription_scope' => 'business_risk_mst', 'delivery_mode' => 'in_app_only']);
            assertSame('business_risk_mst', $subMstOnly['subscription_scope'], "{$modeName} subscribeChanges business_risk_mst");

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

            // 7 Business Risk & Entitlements REST routes
            $ent = $client->getEntitlements();
            assertSame('starter', $ent['watchlist_plan'], "{$modeName} getEntitlements");

            $risk = $client->checkBusinessRisk(['tax_code' => '0101234567', 'include_industries' => true]);
            assertSame('0101234567', $risk['tax_code'], "{$modeName} checkBusinessRisk tax_code");
            assertSame(true, $risk['query_empty'], "{$modeName} checkBusinessRisk never sends query string");

            $inv = $client->checkInvoiceVendorRisk(['tax_code' => '0101234567-001', 'invoice_date' => '2026-01-15', 'invoice_amount_vnd' => 25_000_000, 'invoice_type' => 'vat_einvoice']);
            assertSame('0101234567-001', $inv['tax_code'], "{$modeName} checkInvoiceVendorRisk");

            $wl = $client->listMstWatchlist(['limit' => 25, 'offset' => 5]);
            assertSame('25', $wl['query']['limit'] ?? '', "{$modeName} listMstWatchlist limit");
            assertSame('5', $wl['query']['offset'] ?? '', "{$modeName} listMstWatchlist offset");

            $wlAdd = $client->addMstWatchlist(['items' => [['tax_code' => '012345678901', 'label' => 'HKD A']]]);
            assertSame('012345678901', $wlAdd['added'][0]['tax_code'] ?? '', "{$modeName} addMstWatchlist");

            $wlDel = $client->deleteMstWatchlistItem('01950000-0000-7000-8000-000000000040');
            assertSame(true, $wlDel['deleted'], "{$modeName} deleteMstWatchlistItem");

            $corr = $client->createBusinessRiskCorrection(['tax_code' => '0101234567', 'evidence_note' => 'Reinstated per official notice.']);
            assertSame('open', $corr['status'], "{$modeName} createBusinessRiskCorrection");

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
                ['assess_regulatory_impact', static fn (): array => $mcp->assessRegulatoryImpact(['node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2', 'date_a' => '2025-01-01', 'date_b' => '2026-07-01', 'entity_profile' => ['entity_type' => 'sme', 'tax_method' => 'deduction'], 'domains' => ['tax']])],
                ['subscribe_changes', static fn (): array => $mcp->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://example.com/hook'])],
                ['check_business_risk', static fn (): array => $mcp->checkBusinessRisk(['tax_code' => '0101234567', 'include_industries' => true])],
                ['check_invoice_vendor_risk', static fn (): array => $mcp->checkInvoiceVendorRisk(['tax_code' => '0101234567', 'invoice_date' => '2026-01-15', 'invoice_type' => 'vat_einvoice'])],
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
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpMock->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://example.com/hook', 'tenant_org_id' => 'evil']), 'MCP subscribeChanges rejects tenant_org_id');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpMock->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'http://example.com/hook']), 'MCP subscribeChanges rejects http webhook_url');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpMock->checkBusinessRisk(['tax_code' => 'invalid']), 'MCP checkBusinessRisk validates tax_code');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpMock->checkInvoiceVendorRisk(['tax_code' => '0101234567', 'invoice_date' => 'bad-date']), 'MCP checkInvoiceVendorRisk validates invoice_date');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpMock->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
        'tenant_org_id' => 'evil',
    ]), 'MCP assessRegulatoryImpact rejects tenant_org_id');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpMock->assessRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2026-07-01',
        'date_b' => '2025-01-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]), 'MCP assessRegulatoryImpact rejects date_a > date_b');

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
    foreach (['Version.php', 'Constants.php', 'TaxCode.php', 'Uri.php', 'Webhooks.php'] as $f) {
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

runTest('Supreme Court Precedents (Case Law) constants, slug validation, REST & MCP methods', static function (): void {
    assertSame(['active', 'superseded', 'revoked'], Constants::CASE_LAW_STATUSES, 'CASE_LAW_STATUSES');
    assertSame(
        [
            'dan-su',
            'hinh-su',
            'hanh-chinh',
            'kinh-doanh-thuong-mai',
            'lao-dong',
            'hon-nhan-gia-dinh',
            'dat-dai',
            'thue-tai-chinh',
            'khac',
        ],
        Constants::CASE_LAW_DOMAINS,
        'CASE_LAW_DOMAINS'
    );
    assertSame('https://anle.toaan.gov.vn/', Constants::ANLE_SOURCE_URL_PREFIX, 'ANLE_SOURCE_URL_PREFIX');
    assertSame(Constants::CASE_LAW_STATUSES, \Dos\Law\CASE_LAW_STATUSES, 'namespaced CASE_LAW_STATUSES');
    assertSame(Constants::CASE_LAW_DOMAINS, \Dos\Law\CASE_LAW_DOMAINS, 'namespaced CASE_LAW_DOMAINS');
    assertSame(Constants::ANLE_SOURCE_URL_PREFIX, \Dos\Law\ANLE_SOURCE_URL_PREFIX, 'namespaced ANLE_SOURCE_URL_PREFIX');

    // Slug validation
    assertTrue(Uri::isValidCaseLawSlug('an-le-so-01-2016-al'), 'valid slug');
    assertTrue(Uri::isValidCaseLawSlug('  an-le-so-70-2023-al  '), 'valid trimmed slug');
    assertTrue(\Dos\Law\isValidCaseLawSlug('a'), 'namespaced valid single-char slug');
    assertTrue(Uri::isValidCaseLawSlug(str_repeat('a', 160)), 'valid 160-char slug');

    foreach (['', '   ', 'An-Le-01', 'an_le_01', '-an-le', 'an-le-', 'an--le', 'an le', 'án-lệ-01', '../an-le', 'an-le/extra', str_repeat('a', 161)] as $badSlug) {
        assertTrue(!Uri::isValidCaseLawSlug($badSlug), 'reject bad slug: ' . json_encode($badSlug));
    }

    // REST client tests
    $capturedUrls = [];
    $capturedMethods = [];
    $restClient = new DosLawClient(
        apiKey: 'dos_sk_case_law_test',
        baseUrl: 'https://api.dos.ai/v1/law',
        maxRetries: 0,
        transport: static function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$capturedUrls, &$capturedMethods): array {
            $capturedMethods[] = $method;
            $capturedUrls[] = $url;
            if (str_contains($url, '/case-law/an-le-so-01-2016-al')) {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'id' => '01950000-0000-7000-8000-000000000101',
                        'slug' => 'an-le-so-01-2016-al',
                        'precedent_number' => '01/2016/AL',
                        'title' => 'Án lệ số 01/2016/AL',
                        'status' => 'active',
                        'domain_slug' => 'hinh-su',
                        'source_url' => 'https://anle.toaan.gov.vn/webcenter/portal/anle/chi-tiet-an-le?dDocName=TAND001',
                        'full_text' => 'Toàn văn án lệ',
                        'legal_bases' => [],
                    ]),
                ];
            }

            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'items' => [[
                        'id' => '01950000-0000-7000-8000-000000000101',
                        'slug' => 'an-le-so-01-2016-al',
                        'precedent_number' => '01/2016/AL',
                        'status' => 'active',
                        'domain_slug' => 'hinh-su',
                        'source_url' => 'https://anle.toaan.gov.vn/webcenter/portal/anle/chi-tiet-an-le?dDocName=TAND001',
                    ]],
                    'total' => 1,
                    'page' => 1,
                    'limit' => 10,
                    'facets' => ['domains' => [], 'statuses' => [], 'years' => []],
                ]),
            ];
        },
    );

    $emptySearch = $restClient->searchCaseLawPrecedents();
    assertSame(1, $emptySearch['total'], 'empty search total');
    assertSame('GET', $capturedMethods[0], 'search HTTP method');
    assertSame('https://api.dos.ai/v1/law/case-law', $capturedUrls[0], 'empty search URL');

    $filteredSearch = $restClient->searchCaseLawPrecedents([
        'q' => '  giết người  ',
        'domain' => 'hinh-su',
        'status' => 'active',
        'year' => 2016,
        'doc_uri' => 'vn/bl/1999/15-1999-qh10',
        'page' => 1,
        'limit' => 10,
    ]);
    assertSame(1, $filteredSearch['total'], 'filtered search total');
    assertTrue(str_contains($capturedUrls[1], 'domain=hinh-su'), 'query has domain');
    assertTrue(str_contains($capturedUrls[1], 'status=active'), 'query has status');
    assertTrue(str_contains($capturedUrls[1], 'year=2016'), 'query has year');
    assertTrue(str_contains($capturedUrls[1], 'doc_uri=vn%2Fbl%2F1999%2F15-1999-qh10'), 'query has doc_uri');
    assertTrue(str_contains($capturedUrls[1], 'page=1'), 'query has page');
    assertTrue(str_contains($capturedUrls[1], 'limit=10'), 'query has limit');

    $detail = $restClient->getCaseLawPrecedent('  an-le-so-01-2016-al  ');
    assertSame('an-le-so-01-2016-al', $detail['slug'], 'detail slug');
    assertSame('https://api.dos.ai/v1/law/case-law/an-le-so-01-2016-al', $capturedUrls[2], 'detail URL');

    // Client-side validation errors
    $badSearchInputs = [
        ['q' => ''],
        ['q' => '   '],
        ['q' => str_repeat('a', 301)],
        ['q' => 123],
        ['domain' => 'unknown'],
        ['status' => 'draft'],
        ['year' => 1999],
        ['year' => 2101],
        ['year' => '2016'],
        ['doc_uri' => 'vn/nd/2020/123-nd-cp/art-10'],
        ['doc_uri' => 'invalid-uri'],
        ['page' => 0],
        ['page' => 201],
        ['limit' => 0],
        ['limit' => 51],
    ];
    foreach ($badSearchInputs as $badInput) {
        assertThrows(
            \InvalidArgumentException::class,
            static fn () => $restClient->searchCaseLawPrecedents($badInput),
            'reject bad search input: ' . json_encode($badInput)
        );
    }
    assertThrows(\InvalidArgumentException::class, static fn () => $restClient->getCaseLawPrecedent('Invalid_Slug'), 'reject bad REST slug');
    assertThrows(\InvalidArgumentException::class, static fn () => $restClient->getCaseLawPrecedent('../etc/passwd'), 'reject traversal REST slug');

    // MCP client tests
    $capturedMcpCalls = [];
    $mcpClient = new DosLawMcpClient(
        apiKey: 'dos_sk_case_law_test',
        endpoint: 'https://api.dos.ai/mcp/law',
        maxRetries: 0,
        transport: static function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$capturedMcpCalls): array {
            $decoded = json_decode((string) $body, true);
            $capturedMcpCalls[] = $decoded;
            $toolName = $decoded['params']['name'] ?? '';

            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'jsonrpc' => '2.0',
                    'id' => $decoded['id'],
                    'result' => [
                        'content' => [['type' => 'text', 'text' => '{}']],
                        'structuredContent' => ['ok' => true, 'tool' => $toolName],
                    ],
                ]),
            ];
        },
    );

    $mcpSearchEmpty = $mcpClient->searchPrecedents();
    assertSame('search_precedents', $mcpSearchEmpty['structuredContent']['tool'], 'MCP search_precedents empty');
    assertSame('search_precedents', $capturedMcpCalls[0]['params']['name'], 'MCP tool name search_precedents');

    $mcpSearchFiltered = $mcpClient->searchPrecedents([
        'q' => 'đất đai',
        'domain' => 'dat-dai',
        'status' => 'active',
        'year' => 2023,
        'page' => 2,
        'limit' => 20,
    ]);
    assertSame('search_precedents', $mcpSearchFiltered['structuredContent']['tool'], 'MCP search_precedents filtered');
    assertSame('dat-dai', $capturedMcpCalls[1]['params']['arguments']['domain'], 'MCP search_precedents domain arg');
    assertSame(2023, $capturedMcpCalls[1]['params']['arguments']['year'], 'MCP search_precedents year arg');

    $mcpDetail = $mcpClient->getPrecedent(['slug' => '  an-le-so-70-2023-al  ']);
    assertSame('get_precedent', $mcpDetail['structuredContent']['tool'], 'MCP get_precedent');
    assertSame('an-le-so-70-2023-al', $capturedMcpCalls[2]['params']['arguments']['slug'], 'MCP get_precedent trimmed slug');

    assertThrows(\InvalidArgumentException::class, static fn () => $mcpClient->searchPrecedents(['limit' => 51]), 'reject MCP limit > 50');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpClient->getPrecedent([]), 'reject MCP missing slug');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpClient->getPrecedent(['slug' => 'Bad_Slug']), 'reject MCP invalid slug');
});

runTest('Official Legal Templates constants, ID/URL validators, REST & MCP methods', static function (): void {
    assertSame(['procedure_attachment', 'statutory_appendix', 'curated_contract'], Constants::TEMPLATE_SOURCE_TYPES, 'TEMPLATE_SOURCE_TYPES');
    assertSame(['all', 'curated_contract', 'procedure', 'appendix'], Constants::TEMPLATE_SOURCE_FILTERS, 'TEMPLATE_SOURCE_FILTERS');
    assertSame(['vi', 'vi-en'], Constants::TEMPLATE_LANGUAGES, 'TEMPLATE_LANGUAGES');
    assertSame(
        ['lao-dong-nhan-su', 'thuong-mai-dich-vu', 'bat-dong-san-thue', 'doanh-nghiep-dau-tu', 'dan-su'],
        Constants::CURATED_CONTRACT_CATEGORIES,
        'CURATED_CONTRACT_CATEGORIES'
    );
    assertSame(['valid', 'amended', 'expired', 'not_yet_effective', 'unknown'], Constants::TEMPLATE_EFFECTIVENESS_STATUSES, 'TEMPLATE_EFFECTIVENESS_STATUSES');
    assertSame(['all', 'valid', 'amended', 'expired'], Constants::TEMPLATE_STATUS_FILTERS, 'TEMPLATE_STATUS_FILTERS');
    assertSame(['docx', 'doc', 'pdf', 'html'], Constants::TEMPLATE_FILE_TYPES, 'TEMPLATE_FILE_TYPES');

    assertSame(Constants::TEMPLATE_SOURCE_TYPES, \Dos\Law\TEMPLATE_SOURCE_TYPES, 'namespaced TEMPLATE_SOURCE_TYPES');
    assertSame(Constants::TEMPLATE_SOURCE_FILTERS, \Dos\Law\TEMPLATE_SOURCE_FILTERS, 'namespaced TEMPLATE_SOURCE_FILTERS');
    assertSame(Constants::TEMPLATE_LANGUAGES, \Dos\Law\TEMPLATE_LANGUAGES, 'namespaced TEMPLATE_LANGUAGES');
    assertSame(Constants::CURATED_CONTRACT_CATEGORIES, \Dos\Law\CURATED_CONTRACT_CATEGORIES, 'namespaced CURATED_CONTRACT_CATEGORIES');
    assertSame(Constants::TEMPLATE_EFFECTIVENESS_STATUSES, \Dos\Law\TEMPLATE_EFFECTIVENESS_STATUSES, 'namespaced TEMPLATE_EFFECTIVENESS_STATUSES');
    assertSame(Constants::TEMPLATE_STATUS_FILTERS, \Dos\Law\TEMPLATE_STATUS_FILTERS, 'namespaced TEMPLATE_STATUS_FILTERS');
    assertSame(Constants::TEMPLATE_FILE_TYPES, \Dos\Law\TEMPLATE_FILE_TYPES, 'namespaced TEMPLATE_FILE_TYPES');

    // Template ID validation (proc:, app:, curated:)
    assertTrue(Uri::isValidTemplateId('proc:1.000123-mau-01'), 'valid proc template ID');
    assertTrue(Uri::isValidTemplateId('app:vn_nd_2020_123.app-1'), 'valid app template ID');
    assertTrue(Uri::isValidTemplateId('  proc:A0_b.c-9  '), 'valid trimmed template ID');
    assertTrue(\Dos\Law\isValidTemplateId('app:1'), 'namespaced valid 5-char template ID');
    assertTrue(Uri::isValidTemplateId('proc:' . str_repeat('a', 191)), 'valid max-length template ID');
    assertTrue(Uri::isValidTemplateId('curated:a'), 'valid min-length curated template ID');
    assertTrue(Uri::isValidTemplateId('curated:hdld-khong-xac-dinh-thoi-han'), 'valid curated template ID');
    assertTrue(Uri::isValidTemplateId('  curated:nda-bilingual-vi-en  '), 'valid trimmed curated template ID');
    assertTrue(Uri::isValidTemplateId('curated:' . str_repeat('a', 120)), 'valid max-length curated template ID');

    foreach (['', '   ', 'app:', 'proc:', 'curated:', 'curated:HDLD', 'curated:hdld--01', 'curated:-lead', 'curated:trail-', 'curated:has_under', 'curated:has.dot', 'curated:../etc', 'curated:' . str_repeat('a', 121), 'other:12345', 'proc:-leading', 'app:.leading', 'proc:_leading', 'proc:has space', 'proc:../etc', 'proc:a/b', 'PROC:123', 'proc:' . str_repeat('a', 192)] as $badId) {
        assertTrue(!Uri::isValidTemplateId($badId), 'reject bad template ID: ' . json_encode($badId));
    }

    // Curated template ID validator
    assertTrue(Uri::isValidCuratedTemplateId('curated:a'), 'valid 9-char curated ID');
    assertTrue(\Dos\Law\isValidCuratedTemplateId('  curated:hop-dong-dich-vu-2026  '), 'namespaced valid trimmed curated ID');
    assertTrue(Uri::isValidCuratedTemplateId('curated:' . str_repeat('b', 120)), 'valid 128-char curated ID');
    foreach (['', '   ', 'curated:', 'proc:1.000123-mau-01', 'app:123', 'curated:Upper', 'curated:a--b', 'curated:-a', 'curated:a-', 'curated:a_b', 'curated:a.b', "curated:a\nb", 'curated:' . str_repeat('b', 121)] as $badCurated) {
        assertTrue(!Uri::isValidCuratedTemplateId($badCurated), 'reject bad curated ID: ' . json_encode($badCurated));
    }

    // .docx download path validator
    assertTrue(Uri::isValidDocxDownloadPath('/v1/law/templates/curated:a/docx'), 'valid short docx path');
    assertTrue(\Dos\Law\isValidDocxDownloadPath('/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx'), 'namespaced valid docx path');
    assertTrue(Uri::isValidDocxDownloadPath('/v1/law/templates/curated:' . str_repeat('x', 129) . '/docx'), 'valid 160-char docx path');
    foreach (['', ' /v1/law/templates/curated:a/docx', "/v1/law/templates/curated:a/docx\n", '/v1/law/templates/proc:1.000123-mau-01/docx', '/v1/law/templates/curated:a', '/v1/law/templates/curated:A/docx', '/v1/law/templates/curated:a--b/docx', '/v1/templates/curated:a/docx', 'https://api.dos.ai/v1/law/templates/curated:a/docx', '/v1/law/templates/curated:' . str_repeat('x', 130) . '/docx'] as $badPath) {
        assertTrue(!Uri::isValidDocxDownloadPath($badPath), 'reject bad docx path: ' . json_encode($badPath));
    }

    // Official gov download URL sanitizer
    assertSame(
        'https://dichvucong.gov.vn/files/mau-01.docx',
        Uri::sanitizeOfficialGovDownloadUrl('https://dichvucong.gov.vn/files/mau-01.docx'),
        'valid gov.vn URL'
    );
    assertSame(
        'https://csdl.dichvucong.gov.vn/mau-02.pdf?ver=1',
        Uri::sanitizeOfficialGovDownloadUrl('  HTTPS://CSDL.DICHVUCONG.GOV.VN:443/mau-02.pdf?ver=1  '),
        'normalize uppercase + :443 gov.vn URL'
    );
    assertSame(
        'https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=123',
        \Dos\Law\sanitizeOfficialGovDownloadUrl('https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=123'),
        'valid vbpl.vn URL'
    );
    assertSame(
        'https://www.vbpl.vn/files/phu-luc.doc',
        Uri::sanitizeOfficialGovDownloadUrl('https://www.vbpl.vn/files/phu-luc.doc'),
        'valid www.vbpl.vn URL'
    );
    assertSame(
        'https://quochoi.vn/content/vbpq/mau.pdf',
        Uri::sanitizeOfficialGovDownloadUrl('https://quochoi.vn/content/vbpq/mau.pdf'),
        'valid quochoi.vn URL'
    );
    assertSame(null, Uri::sanitizeOfficialGovDownloadUrl(null), 'reject null URL');

    $badUrls = [
        '',
        '   ',
        'http://dichvucong.gov.vn/mau.docx',
        'javascript:alert(1)',
        'data:text/html,hi',
        'ftp://dichvucong.gov.vn/mau.docx',
        'https://gov.vn/mau.docx',
        'https://.gov.vn/mau.docx',
        'https://evilgov.vn/mau.docx',
        'https://gov.vn.evil.com/mau.docx',
        'https://evilvbpl.vn/mau.docx',
        'https://vbpl.vn.evil.com/mau.docx',
        'https://evilquochoi.vn/mau.docx',
        'https://example.com/mau.docx',
        'https://dichvucong.gov.vn:8443/mau.docx',
        'https://dichvucong.gov.vn:0443/mau.docx',
        'https://dichvucong.gov.vn:/mau.docx',
        'https://user:pass@dichvucong.gov.vn/mau.docx',
        'https://@dichvucong.gov.vn/mau.docx',
        'https://dichvucong.gov.vn/mau 01.docx',
        "https://vbpl.vn/file name \xFF.pdf",
        "https://dichvucong.gov.vn/mau.docx\n",
        "https://dichvucong.gov.vn/mau\x00.docx",
        'https://dichvucong.gov.vn./mau.docx',
        'https://dichvucong.gov.vn/' . str_repeat('a', 2048),
    ];
    foreach ($badUrls as $badUrl) {
        assertSame(null, Uri::sanitizeOfficialGovDownloadUrl($badUrl), 'reject bad download URL: ' . json_encode($badUrl));
    }

    // REST client tests
    $capturedUrls = [];
    $capturedMethods = [];
    $restClient = new DosLawClient(
        apiKey: 'dos_sk_templates_test',
        baseUrl: 'https://api.dos.ai/v1/law',
        maxRetries: 0,
        transport: static function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$capturedUrls, &$capturedMethods): array {
            $capturedMethods[] = $method;
            $capturedUrls[] = $url;
            if (str_contains($url, '/templates/proc%3A1.000123-mau-01')) {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'id' => 'proc:1.000123-mau-01',
                        'title' => 'Mẫu tờ khai đăng ký doanh nghiệp',
                        'source_type' => 'procedure_attachment',
                        'effectiveness_status' => 'valid',
                        'download_url' => 'https://dichvucong.gov.vn/files/mau-i-2.docx',
                        'file_type' => 'docx',
                        'as_of_date' => '2026-12-20',
                        'file_name' => 'mau-i-2.docx',
                        'legal_bases' => [],
                        'source_url' => 'https://dichvucong.gov.vn/p/home/dvc.html',
                    ]),
                ];
            }

            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'items' => [[
                        'id' => 'proc:1.000123-mau-01',
                        'title' => 'Mẫu tờ khai đăng ký doanh nghiệp',
                        'source_type' => 'procedure_attachment',
                        'effectiveness_status' => 'valid',
                        'download_url' => 'https://dichvucong.gov.vn/files/mau-i-2.docx',
                        'file_type' => 'docx',
                    ]],
                    'pagination' => ['page' => 1, 'limit' => 20, 'total_items' => 1, 'total_pages' => 1],
                    'as_of_date' => '2026-12-20',
                    'filters' => ['q' => null, 'domain' => null, 'source_type' => 'all', 'status' => 'all'],
                    'counts_by_source' => ['all' => 1, 'procedure' => 1, 'appendix' => 0],
                    'available_domains' => ['doanh-nghiep'],
                ]),
            ];
        },
    );

    $emptyList = $restClient->listTemplates();
    assertSame(1, $emptyList['pagination']['total_items'], 'empty list total_items');
    assertSame('GET', $capturedMethods[0], 'listTemplates HTTP method');
    assertSame('https://api.dos.ai/v1/law/templates', $capturedUrls[0], 'empty listTemplates URL');

    $filteredList = $restClient->listTemplates([
        'q' => '  đăng ký doanh nghiệp  ',
        'domain' => 'doanh-nghiep',
        'source_type' => 'procedure',
        'status' => 'valid',
        'as_of_date' => '2026-12-20',
        'page' => 1,
        'limit' => 20,
    ]);
    assertSame(1, $filteredList['pagination']['total_items'], 'filtered list total_items');
    assertTrue(str_contains($capturedUrls[1], 'domain=doanh-nghiep'), 'query has domain');
    assertTrue(str_contains($capturedUrls[1], 'source_type=procedure'), 'query has source_type');
    assertTrue(str_contains($capturedUrls[1], 'status=valid'), 'query has status');
    assertTrue(str_contains($capturedUrls[1], 'as_of_date=2026-12-20'), 'query has as_of_date');
    assertTrue(str_contains($capturedUrls[1], 'page=1'), 'query has page');
    assertTrue(str_contains($capturedUrls[1], 'limit=20'), 'query has limit');

    $detail = $restClient->getTemplateById('  proc:1.000123-mau-01  ', ['as_of_date' => '2026-12-20']);
    assertSame('proc:1.000123-mau-01', $detail['id'], 'detail id');
    assertSame('https://api.dos.ai/v1/law/templates/proc%3A1.000123-mau-01?as_of_date=2026-12-20', $capturedUrls[2], 'detail URL encodes colon as %3A');

    $detailAlias = $restClient->getTemplate('proc:1.000123-mau-01');
    assertSame('proc:1.000123-mau-01', $detailAlias['id'], 'getTemplate alias id');
    assertSame('https://api.dos.ai/v1/law/templates/proc%3A1.000123-mau-01', $capturedUrls[3], 'getTemplate alias URL');

    // Client-side validation errors
    $badListInputs = [
        ['q' => ''],
        ['q' => '   '],
        ['q' => str_repeat('a', 201)],
        ['q' => 123],
        ['domain' => ''],
        ['domain' => str_repeat('d', 161)],
        ['source_type' => 'invalid'],
        ['status' => 'unknown'],
        ['as_of_date' => '20-12-2026'],
        ['as_of_date' => '2026-02-30'],
        ['page' => 0],
        ['page' => 1001],
        ['limit' => 0],
        ['limit' => 101],
    ];
    foreach ($badListInputs as $badInput) {
        assertThrows(
            \InvalidArgumentException::class,
            static fn () => $restClient->listTemplates($badInput),
            'reject bad listTemplates input: ' . json_encode($badInput)
        );
    }
    assertThrows(\InvalidArgumentException::class, static fn () => $restClient->getTemplateById('bad:123'), 'reject bad template ID');
    assertThrows(\InvalidArgumentException::class, static fn () => $restClient->getTemplateById('proc:../etc'), 'reject traversal template ID');
    assertThrows(\InvalidArgumentException::class, static fn () => $restClient->getTemplateById('proc:1.000123-mau-01', ['as_of_date' => '2026-99-99']), 'reject bad as_of_date');

    // MCP client tests
    $capturedMcpCalls = [];
    $mcpClient = new DosLawMcpClient(
        apiKey: 'dos_sk_templates_test',
        endpoint: 'https://api.dos.ai/mcp/law',
        maxRetries: 0,
        transport: static function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$capturedMcpCalls): array {
            $decoded = json_decode((string) $body, true);
            $capturedMcpCalls[] = $decoded;
            $toolName = $decoded['params']['name'] ?? '';

            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'jsonrpc' => '2.0',
                    'id' => $decoded['id'],
                    'result' => [
                        'content' => [['type' => 'text', 'text' => '{}']],
                        'structuredContent' => ['ok' => true, 'tool' => $toolName],
                    ],
                ]),
            ];
        },
    );

    $mcpSearchEmpty = $mcpClient->searchTemplates();
    assertSame('search_templates', $mcpSearchEmpty['structuredContent']['tool'], 'MCP search_templates empty');
    assertSame('search_templates', $capturedMcpCalls[0]['params']['name'], 'MCP tool name search_templates');

    $mcpSearchFiltered = $mcpClient->searchTemplates([
        'q' => 'tờ khai thuế',
        'source_type' => 'appendix',
        'status' => 'valid',
        'as_of_date' => '2026-12-20',
        'page' => 2,
        'limit' => 25,
    ]);
    assertSame('search_templates', $mcpSearchFiltered['structuredContent']['tool'], 'MCP search_templates filtered');
    assertSame('appendix', $capturedMcpCalls[1]['params']['arguments']['source_type'], 'MCP search_templates source_type arg');
    assertSame('2026-12-20', $capturedMcpCalls[1]['params']['arguments']['as_of_date'], 'MCP search_templates as_of_date arg');

    $mcpDetail = $mcpClient->getTemplate(['id' => '  app:vn_tt_2021_80_app-1  ', 'as_of_date' => '2026-12-20']);
    assertSame('get_template', $mcpDetail['structuredContent']['tool'], 'MCP get_template');
    assertSame('app:vn_tt_2021_80_app-1', $capturedMcpCalls[2]['params']['arguments']['id'], 'MCP get_template trimmed id');
    assertSame('2026-12-20', $capturedMcpCalls[2]['params']['arguments']['as_of_date'], 'MCP get_template as_of_date');

    assertThrows(\InvalidArgumentException::class, static fn () => $mcpClient->searchTemplates(['limit' => 101]), 'reject MCP limit > 100');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpClient->getTemplate([]), 'reject MCP missing id');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpClient->getTemplate(['id' => 'bad:123']), 'reject MCP invalid id');
    assertThrows(\InvalidArgumentException::class, static fn () => $mcpClient->getTemplate(['id' => 'proc:123', 'as_of_date' => 'bad']), 'reject MCP invalid as_of_date');
});

runTest('Curated Contract Templates & binary .docx download', static function (): void {
    // Raw binary bytes including PKZIP magic header, NUL bytes, and invalid UTF-8 sequences
    $rawDocxBytes = "PK\x03\x04\x14\x00\x00\x80\xFF\xFE\x00docx";
    $capturedUrls = [];
    $capturedHeaders = [];
    $retryHits = 0;

    $client = new DosLawClient(
        apiKey: 'dos_sk_curated_docx_test',
        baseUrl: 'https://api.dos.ai/v1/law',
        maxRetries: 1,
        retryBaseDelaySeconds: 0.0,
        retryMaxDelaySeconds: 0.0,
        transport: static function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$capturedUrls, &$capturedHeaders, &$retryHits, $rawDocxBytes): array {
            $capturedUrls[] = $url;
            $capturedHeaders[] = $headers;

            if (str_contains($url, '/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx')) {
                return [
                    'status' => 200,
                    'headers' => [
                        'Content-Type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                        'Content-Disposition' => 'attachment; filename="hdld-khong-xac-dinh-thoi-han.docx"',
                        'X-Request-Id' => 'req-php-docx-001',
                    ],
                    'body' => $rawDocxBytes,
                ];
            }

            if (str_contains($url, '/templates/curated%3Abilingual-nda/docx')) {
                return [
                    'status' => 200,
                    'headers' => [
                        'content-type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                        'content-disposition' => "attachment; filename*=UTF-8''nda-song-ngu%202026.docx",
                        'x-request-id' => 'req-php-docx-002',
                    ],
                    'body' => $rawDocxBytes,
                ];
            }

            if (str_contains($url, '/templates/curated%3Aretry-once/docx')) {
                $retryHits++;
                if ($retryHits === 1) {
                    return [
                        'status' => 429,
                        'headers' => ['content-type' => 'application/json', 'retry-after' => '0'],
                        'body' => json_encode(['error' => ['type' => 'rate_limit_error', 'code' => 'RATE_LIMITED', 'message' => 'slow down']]),
                    ];
                }
                return [
                    'status' => 200,
                    'headers' => [
                        'content-type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                        'x-request-id' => 'req-php-retry-ok',
                    ],
                    'body' => $rawDocxBytes,
                ];
            }

            if (str_contains($url, '/templates/curated%3Amissing-template/docx')) {
                return [
                    'status' => 404,
                    'headers' => ['content-type' => 'application/json', 'x-request-id' => 'req-hdr-404'],
                    'body' => json_encode([
                        'error' => [
                            'type' => 'not_found_error',
                            'code' => 'NOT_FOUND',
                            'message' => 'Curated template not found',
                            'request_id' => 'req-body-404',
                        ],
                    ]),
                ];
            }

            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'items' => [[
                        'id' => 'curated:hdld-khong-xac-dinh-thoi-han',
                        'title' => 'Hợp đồng lao động không xác định thời hạn',
                        'source_type' => 'curated_contract',
                        'effectiveness_status' => 'valid',
                        'language' => 'vi',
                        'category' => 'lao-dong-nhan-su',
                        'docx_download_path' => '/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx',
                    ]],
                    'pagination' => ['page' => 1, 'limit' => 20, 'total_items' => 1, 'total_pages' => 1],
                    'counts_by_source' => ['all' => 5, 'curated_contract' => 3, 'procedure' => 1, 'appendix' => 1],
                ]),
            ];
        },
        sleep: static function (float $seconds): void {},
    );

    // listTemplates accepts source_type=curated_contract
    $curatedList = $client->listTemplates(['source_type' => 'curated_contract', 'status' => 'valid']);
    assertSame(3, $curatedList['counts_by_source']['curated_contract'], 'counts_by_source.curated_contract');
    assertTrue(str_contains($capturedUrls[0], 'source_type=curated_contract'), 'listTemplates sends source_type=curated_contract');

    // downloadTemplateDocx preserves raw binary bytes and percent-encodes ':' -> '%3A'
    $dl = $client->downloadTemplateDocx('  curated:hdld-khong-xac-dinh-thoi-han  ');
    assertSame('https://api.dos.ai/v1/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx', $capturedUrls[1], 'docx URL percent-encodes colon');
    assertTrue(str_contains($capturedHeaders[1]['Accept'] ?? '', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), 'docx Accept header');
    assertSame($rawDocxBytes, $dl['data'], 'raw binary bytes preserved byte-for-byte');
    assertSame(strlen($rawDocxBytes), strlen($dl['data']), 'raw binary byte length preserved');
    assertSame('application/vnd.openxmlformats-officedocument.wordprocessingml.document', $dl['content_type'], 'docx content_type');
    assertSame('attachment; filename="hdld-khong-xac-dinh-thoi-han.docx"', $dl['content_disposition'], 'docx content_disposition');
    assertSame('hdld-khong-xac-dinh-thoi-han.docx', $dl['filename'], 'docx parsed filename');
    assertSame('req-php-docx-001', $dl['request_id'], 'docx request_id');

    // RFC 5987 filename* decoding
    $dlStar = $client->downloadTemplateDocx('curated:bilingual-nda');
    assertSame('nda-song-ngu 2026.docx', $dlStar['filename'], 'RFC 5987 decoded filename');
    assertSame('req-php-docx-002', $dlStar['request_id'], 'RFC 5987 request_id');

    // 429 retry
    $dlRetry = $client->downloadTemplateDocx('curated:retry-once');
    assertSame(2, $retryHits, '429 retry hit count');
    assertSame($rawDocxBytes, $dlRetry['data'], '429 retry binary bytes');
    assertSame('req-php-retry-ok', $dlRetry['request_id'], '429 retry request_id');

    // 404 JSON LawApiException parsing
    try {
        $client->downloadTemplateDocx('curated:missing-template');
        assertTrue(false, 'expected LawApiException on 404');
    } catch (LawApiException $e) {
        assertSame(404, $e->httpStatus, '404 status');
        assertSame('NOT_FOUND', $e->errorCode, '404 errorCode');
        assertSame('Curated template not found', $e->getMessage(), '404 message');
        assertSame('req-body-404', $e->requestId, '404 request_id from JSON error envelope');
    }

    // Client-side validation rejects non-curated IDs
    foreach (['', 'proc:1.000123-mau-01', 'app:vn_tt_2021_80_app-1', 'curated:UPPER', 'curated:../etc'] as $badId) {
        assertThrows(
            \InvalidArgumentException::class,
            static fn () => $client->downloadTemplateDocx($badId),
            'reject non-curated ID in downloadTemplateDocx: ' . json_encode($badId)
        );
    }

    // Content-Disposition filename sanitization (RFC 5987 language tag, param boundary, traversal/control-char rejection)
    $cdCases = [
        ['attachment; filename*=UTF-8\'vi\'hdld-vi.docx', 'hdld-vi.docx'],
        ['attachment; xfilename="wrong.docx"; filename="right.docx"', 'right.docx'],
        ['attachment; filename="../../evil.docx"', null],
        ['attachment; filename="/etc/passwd"', null],
        ['attachment; filename="..\\evil.docx"', null],
        ['attachment; filename="."', null],
        ['attachment; filename=".."', null],
        ["attachment; filename*=UTF-8''..%2F..%2Fevil.docx", null],
        ["attachment; filename*=UTF-8''evil%00.docx", null],
        ["attachment; filename=\"a\r\nb.docx\"", null],
    ];
    foreach ($cdCases as $idx => [$cdHeader, $expectedFn]) {
        $cdClient = new DosLawClient(
            apiKey: 'dos_sk_cd_test',
            baseUrl: 'https://api.dos.ai/v1/law',
            maxRetries: 0,
            transport: static fn (): array => [
                'status' => 200,
                'headers' => [
                    'content-type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    'content-disposition' => $cdHeader,
                ],
                'body' => $rawDocxBytes,
            ],
        );
        $cdRes = $cdClient->downloadTemplateDocx('curated:hdld-test');
        assertSame($expectedFn, $cdRes['filename'], sprintf('Content-Disposition case[%d] (%s)', $idx, $cdHeader));
    }
});

// =========================================================================
// 10. BrowseCatalog q Search Param & degraded Flag Parity (DOS.AI#11405)
// =========================================================================
runTest('DosLawClient::browseCatalog supports q search param trimming/validation and degraded flag', static function (): void {
    $capturedUrls = [];
    $respIdx = 0;
    $responses = [
        json_encode(['items' => [], 'pagination' => ['page' => 1, 'limit' => 20, 'total_items' => 0, 'total_pages' => 0], 'facets' => ['total_documents' => 0, 'counts_by_domain' => [], 'counts_by_doc_type' => []], 'as_of_date' => '2026-12-20']),
        json_encode(['items' => [], 'pagination' => ['page' => 1, 'limit' => 20, 'total_items' => 0, 'total_pages' => 0], 'facets' => ['total_documents' => 0, 'counts_by_domain' => [], 'counts_by_doc_type' => []], 'as_of_date' => '2026-12-20', 'degraded' => false]),
        json_encode(['items' => [], 'pagination' => ['page' => 1, 'limit' => 20, 'total_items' => 0, 'total_pages' => 0], 'facets' => ['total_documents' => 0, 'counts_by_domain' => [], 'counts_by_doc_type' => []], 'as_of_date' => '2026-12-20', 'degraded' => true]),
        json_encode(['items' => [], 'pagination' => ['page' => 1, 'limit' => 20, 'total_items' => 0, 'total_pages' => 0], 'facets' => ['total_documents' => 0, 'counts_by_domain' => [], 'counts_by_doc_type' => []], 'as_of_date' => '2026-12-20']),
    ];

    $client = new DosLawClient(
        apiKey: 'dos_sk_catalog_q',
        baseUrl: 'https://api.dos.ai/v1/law',
        maxRetries: 0,
        transport: static function (string $method, string $url) use (&$capturedUrls, &$respIdx, $responses): array {
            $capturedUrls[] = $url;
            $body = $responses[$respIdx++];
            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => is_string($body) ? $body : '{}',
            ];
        },
    );

    // 1. Trimmed q sent; omitted degraded remains absent
    $r1 = $client->browseCatalog(['q' => '  hóa đơn điện tử  ', 'domain' => 'tax']);
    assertSame(false, array_key_exists('degraded', $r1), 'degraded omitted when absent');
    parse_str((string) parse_url($capturedUrls[0], PHP_URL_QUERY), $q1);
    assertSame('hóa đơn điện tử', $q1['q'] ?? '', 'trimmed q transmitted');
    assertSame('tax', $q1['domain'] ?? '', 'domain preserved alongside q');

    // 2. Whitespace-only q cleanly omitted; degraded=false preserved
    $r2 = $client->browseCatalog(['q' => "   \t\n  ", 'domain' => 'tax']);
    assertSame(false, $r2['degraded'] ?? null, 'degraded=false preserved');
    parse_str((string) parse_url($capturedUrls[1], PHP_URL_QUERY), $q2);
    assertSame(false, array_key_exists('q', $q2), 'whitespace-only q omitted');

    // 3. Exact 160-char Unicode string passes (with surrounding whitespace); degraded=true preserved
    $exact160 = str_repeat('đ', Constants::CATALOG_QUERY_MAX_LENGTH);
    $r3 = $client->browseCatalog(['q' => '  ' . $exact160 . '  ']);
    assertSame(true, $r3['degraded'] ?? null, 'degraded=true preserved');
    parse_str((string) parse_url($capturedUrls[2], PHP_URL_QUERY), $q3);
    assertSame($exact160, $q3['q'] ?? '', '160-char Unicode trimmed q transmitted');

    // 4. Null and empty string q cleanly omitted
    $client->browseCatalog(['q' => null]);
    parse_str((string) parse_url($capturedUrls[3], PHP_URL_QUERY), $q4);
    assertSame(false, array_key_exists('q', $q4), 'null q omitted');

    // 5. Over-length (> 160 chars) and non-string q rejected before HTTP
    $invalidQs = [
        str_repeat('đ', Constants::CATALOG_QUERY_MAX_LENGTH + 1),
        str_repeat('a', Constants::CATALOG_QUERY_MAX_LENGTH + 1),
        123,
        true,
        ['tax'],
    ];
    foreach ($invalidQs as $badQ) {
        assertThrows(
            \InvalidArgumentException::class,
            static fn () => $client->browseCatalog(['q' => $badQ]),
            'reject invalid catalog q: ' . json_encode($badQ)
        );
    }
    assertSame(4, count($capturedUrls), 'zero HTTP calls on invalid catalog q');
});

// =========================================================================
// 11. HS Code & FTA Tariff Constants, Helpers, REST & MCP (DOS.AI#11576)
// =========================================================================
runTest('HS Tariff constants and Uri helpers validate regimes, codes, chapters, and source_url', static function (): void {
    assertSame(21, count(Constants::HS_TARIFF_REGIMES), '21 canonical HS tariff regimes');
    assertSame(16, count(Constants::HS_FTA_REGIMES), '16 canonical preferential FTA regimes');
    assertSame([2, 4, 6, 8], Constants::HS_CODE_LEVELS, 'HS code levels');
    assertSame(['VND', 'USD'], Constants::HS_TARIFF_CURRENCIES, 'HS tariff currencies');
    assertSame(['search_hs_codes', 'get_hs_tariff'], Constants::HS_MCP_TOOL_NAMES, 'HS MCP tool names');

    $nonFta = ['MFN', 'NORMAL', 'EXPORT', 'VAT', 'SCT'];
    $ftaCount = 0;
    foreach (Constants::HS_TARIFF_REGIMES as $regime) {
        $isFta = Uri::isHsFtaRegime($regime);
        if (in_array($regime, $nonFta, true)) {
            assertSame(false, $isFta, "non-FTA regime {$regime}");
        } else {
            assertSame(true, $isFta, "FTA regime {$regime}");
            $ftaCount++;
        }
    }
    assertSame(16, $ftaCount, '16 FTA regimes recognized');
    assertSame(false, Uri::isHsFtaRegime('UNKNOWN'), 'unknown regime not FTA');

    $validCodes = [
        '01' => '01',
        '0101' => '0101',
        '0101.21' => '010121',
        '8471.30.20' => '84713020',
        ' 8471 30 20 ' => '84713020',
        "\t0101.21.00\t" => '01012100',
    ];
    foreach ($validCodes as $raw => $expected) {
        assertSame($expected, Uri::normalizeHsCodeInput($raw), "normalize {$raw}");
        assertSame(true, Uri::isValidHsCode($expected), "valid canonical {$expected}");
    }

    $invalidCodes = [
        '',
        '   ',
        '...',
        '1',
        '123',
        '12345',
        '1234567',
        '123456789',
        '../8471',
        '84..71',
        '8471/3020',
        '8471\\3020',
        '8471-30-20',
        '8471A020',
        '８４７１３０２０',
        '٠١٠١',
        "8471\u{00a0}3020",
        "8471\n3020",
        "8471\r\n3020",
        "8471\x003020",
        "8471\x7f3020",
    ];
    foreach ($invalidCodes as $bad) {
        assertSame(null, Uri::normalizeHsCodeInput($bad), 'reject invalid HS code: ' . json_encode($bad));
        assertSame(false, Uri::isValidHsCode($bad), 'isValidHsCode false: ' . json_encode($bad));
    }
    assertSame(false, Uri::isValidHsCode('8471.30.20'), 'unnormalized code fails isValidHsCode');

    assertSame(true, Uri::isValidHsChapter('01'), 'valid chapter 01');
    assertSame(true, Uri::isValidHsChapter('84'), 'valid chapter 84');
    foreach (['', '8', '847', '8a', ' 84', '８４'] as $badCh) {
        assertSame(false, Uri::isValidHsChapter($badCh), 'invalid chapter: ' . $badCh);
    }

    foreach ([
        'https://customs.gov.vn/bieu-thue/2026',
        'https://vbpl.vn/TW/Pages/vbpq-toanvan.aspx?ItemID=160000',
        'https://wtocenter.vn:443/chuyen-de/evfta',
        'HTTPS://EXAMPLE.COM/path',
    ] as $safeUrl) {
        assertSame(true, Uri::isSafeHsSourceUrl($safeUrl), "safe source_url {$safeUrl}");
    }

    foreach ([
        null,
        '',
        '   ',
        'http://customs.gov.vn/bieu-thue/2026',
        'javascript:alert(1)',
        'data:text/html,<h1>x</h1>',
        'ftp://customs.gov.vn/file.pdf',
        'https://user:pass@customs.gov.vn/file',
        'https://user@customs.gov.vn/file',
        'https://@customs.gov.vn/file',
        'https:///only-path',
        'https://customs.gov.vn:/file',
        'https://customs.gov.vn/file with space',
        "https://customs.gov.vn/file\nheader:1",
        "https://customs.gov.vn/file\x00",
        'https://customs.gov.vn/' . str_repeat('a', 2048),
    ] as $unsafeUrl) {
        assertSame(false, Uri::isSafeHsSourceUrl($unsafeUrl), 'unsafe source_url: ' . json_encode($unsafeUrl));
    }
});

runTest('DosLawClient HS Tariff REST methods and strict validation', static function (): void {
    $captured = [];
    $client = new DosLawClient(
        apiKey: 'dos_sk_hs_test',
        baseUrl: 'https://api.dos.ai/v1/law',
        maxRetries: 0,
        transport: static function (string $method, string $url, array $headers, ?string $body) use (&$captured): array {
            $captured[] = ['method' => $method, 'url' => $url, 'body' => $body];
            $path = (string) parse_url($url, PHP_URL_PATH);
            if ($method === 'GET' && $path === '/v1/law/hs-codes') {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode(['items' => [['code' => '84713020', 'chapter' => '84']], 'total' => 1, 'page' => 1, 'limit' => 10, 'as_of' => '2026-12-21']),
                ];
            }
            if ($method === 'GET' && $path === '/v1/law/hs-codes/84713020') {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode(['code' => '84713020', 'code_formatted' => '8471.30.20', 'chapter' => '84', 'breadcrumb' => [], 'children' => [], 'rates' => []]),
                ];
            }
            if ($method === 'POST' && $path === '/v1/law/hs-codes/calculate') {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode(['hs_code' => '84713020', 'regime' => 'EVFTA', 'landed_cost_vnd' => 279400000]),
                ];
            }
            return ['status' => 404, 'headers' => ['content-type' => 'application/json'], 'body' => '{}'];
        },
    );

    // 1. searchHsCodes
    $s = $client->searchHsCodes([
        'q' => '  máy vi tính  ',
        'chapter' => '84',
        'level' => 8,
        'regime' => 'EVFTA',
        'as_of' => '2026-12-21',
        'page' => 1,
        'limit' => 10,
    ]);
    assertSame(1, $s['total'], 'searchHsCodes total');
    parse_str((string) parse_url($captured[0]['url'], PHP_URL_QUERY), $q);
    assertSame('máy vi tính', $q['q'] ?? '', 'trimmed q');
    assertSame('84', $q['chapter'] ?? '', 'chapter query');
    assertSame('8', $q['level'] ?? '', 'level query');
    assertSame('EVFTA', $q['regime'] ?? '', 'regime query');
    assertSame('2026-12-21', $q['as_of'] ?? '', 'as_of query');

    // 2. getHsCodeDetail normalizes code in path
    $d = $client->getHsCodeDetail(' 8471.30.20 ', ['regime' => 'EVFTA', 'as_of' => '2026-12-21']);
    assertSame('84713020', $d['code'], 'getHsCodeDetail code');
    assertSame('/v1/law/hs-codes/84713020', parse_url($captured[1]['url'], PHP_URL_PATH), 'normalized path');

    // 3. calculateHsTariff USD + explicit 0% SCT
    $c = $client->calculateHsTariff([
        'hs_code' => '8471.30.20',
        'cif_value' => 10000,
        'currency' => 'USD',
        'exchange_rate_vnd' => 25400,
        'regime' => 'EVFTA',
        'vat_rate_pct' => 10,
        'sct_rate_pct' => 0,
        'as_of' => '2026-12-21',
    ]);
    assertSame(279400000, $c['landed_cost_vnd'], 'calculateHsTariff landed_cost_vnd');
    $sentCalc = json_decode((string) $captured[2]['body'], true);
    assertSame('84713020', $sentCalc['hs_code'], 'normalized hs_code in body');
    assertSame('USD', $sentCalc['currency'], 'USD currency');
    assertSame(0, $sentCalc['sct_rate_pct'], '0% SCT preserved');

    // 4. calculateHsTariff defaults (VND, MFN)
    $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => 50000000]);
    $sentDefault = json_decode((string) $captured[3]['body'], true);
    assertSame('VND', $sentDefault['currency'], 'default VND currency');
    assertSame('MFN', $sentDefault['regime'], 'default MFN regime');

    $countBeforeErrors = count($captured);

    // Validation errors (zero HTTP requests)
    foreach ([
        static fn () => $client->searchHsCodes(['q' => '   ']),
        static fn () => $client->searchHsCodes(['q' => str_repeat('a', 201)]),
        static fn () => $client->searchHsCodes(['chapter' => '8']),
        static fn () => $client->searchHsCodes(['level' => 3]),
        static fn () => $client->searchHsCodes(['regime' => 'BOGUS']),
        static fn () => $client->searchHsCodes(['as_of' => '2026-02-30']),
        static fn () => $client->searchHsCodes(['page' => 201]),
        static fn () => $client->searchHsCodes(['limit' => 51]),
        static fn () => $client->getHsCodeDetail('../8471'),
        static fn () => $client->getHsCodeDetail('84713020', ['regime' => 'BAD']),
        static fn () => $client->calculateHsTariff(['hs_code' => 'bad', 'cif_value' => 100]),
        static fn () => $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => 0]),
        static fn () => $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => 1e15 + 1]),
        static fn () => $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => NAN]),
        static fn () => $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => INF]),
        static fn () => $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => 100, 'currency' => 'USD']),
        static fn () => $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => 100, 'currency' => 'EUR']),
        static fn () => $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => 100, 'vat_rate_pct' => 101]),
        static fn () => $client->calculateHsTariff(['hs_code' => '84713020', 'cif_value' => 100, 'sct_rate_pct' => 501]),
    ] as $idx => $fn) {
        assertThrows(\InvalidArgumentException::class, $fn, "HS REST validation case {$idx}");
    }
    assertSame($countBeforeErrors, count($captured), 'zero HTTP calls on HS validation errors');
});

runTest('DosLawMcpClient searchHsCodes and getHsTariff wrappers', static function (): void {
    $calls = [];
    $mcp = new DosLawMcpClient(
        apiKey: 'dos_sk_hs_mcp',
        endpoint: 'https://api.dos.ai/mcp/law',
        maxRetries: 0,
        transport: static function (string $method, string $url, array $headers, ?string $body) use (&$calls): array {
            $req = json_decode((string) $body, true);
            $calls[] = $req;
            $name = $req['params']['name'] ?? '';
            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'jsonrpc' => '2.0',
                    'id' => $req['id'],
                    'result' => [
                        'content' => [['type' => 'text', 'text' => '{}']],
                        'structuredContent' => ['ok' => true, 'tool' => $name],
                        'isError' => false,
                    ],
                ]),
            ];
        },
    );

    $r1 = $mcp->searchHsCodes(['q' => 'laptop', 'chapter' => '84', 'level' => 8, 'regime' => 'CPTPP']);
    assertSame('search_hs_codes', $r1['structuredContent']['tool'] ?? '', 'search_hs_codes called');
    assertSame('CPTPP', $calls[0]['params']['arguments']['regime'] ?? '', 'search_hs_codes regime');

    $r2 = $mcp->getHsTariff([
        'code' => '8471.30.20',
        'regime' => 'EVFTA',
        'as_of' => '2026-12-21',
        'cif_value' => 5000,
        'currency' => 'USD',
        'exchange_rate_vnd' => 25400,
    ]);
    assertSame('get_hs_tariff', $r2['structuredContent']['tool'] ?? '', 'get_hs_tariff called');
    assertSame('84713020', $calls[1]['params']['arguments']['code'] ?? '', 'get_hs_tariff normalized code');

    assertThrows(
        \InvalidArgumentException::class,
        static fn () => $mcp->getHsTariff(['code' => '../84']),
        'reject invalid code in MCP getHsTariff'
    );
    assertThrows(
        \InvalidArgumentException::class,
        static fn () => $mcp->getHsTariff(['code' => '84713020', 'currency' => 'USD']),
        'reject USD without exchange_rate_vnd in MCP getHsTariff'
    );
    assertSame(2, count($calls), 'zero extra MCP calls on invalid inputs');
});

// =========================================================================
// 12. Administrative Procedures (TTHC) Constants, Helpers, REST & MCP (DOS.AI#11643)
// =========================================================================
runTest('Procedures constants and Uri helpers validate levels, codes/slugs, and DVCQG source_url', static function (): void {
    assertSame(['ministry', 'province', 'ward'], Constants::PROCEDURE_LEVELS, 'canonical procedure levels');
    assertSame(
        ['expired', 'partially_repealed', 'amended', 'not_yet_effective'],
        Constants::PROCEDURE_DRIFT_SEVERITIES,
        'canonical procedure drift severities'
    );
    assertSame('https://dichvucong.gov.vn/', Constants::DVCQG_SOURCE_URL_PREFIX, 'canonical DVCQG prefix');
    assertSame(['search_procedures', 'get_procedure'], Constants::PROCEDURE_MCP_TOOL_NAMES, 'procedures MCP tool names');

    foreach ([
        '1.002044',
        ' 1.002044 ',
        '1.002044.000.00.00.G16',
        '1-002044-thu-tuc-cap-giay-phep-g1',
        'A_B-1.2',
        str_repeat('a', 200),
    ] as $validCode) {
        assertSame(true, Uri::isValidProcedureCodeOrSlug($validCode), "valid code/slug {$validCode}");
    }

    foreach ([
        '',
        '   ',
        '../admin',
        '1..2',
        '.leading-dot',
        '-leading-hyphen',
        '_leading-underscore',
        'a/b',
        'a\\b',
        'code with space',
        '1.002044?foo=bar',
        '1.002044#frag',
        'thủ-tục',
        str_repeat('a', 201),
    ] as $badCode) {
        assertSame(false, Uri::isValidProcedureCodeOrSlug($badCode), 'invalid code/slug: ' . json_encode($badCode));
    }

    foreach ([
        'https://dichvucong.gov.vn/',
        'https://dichvucong.gov.vn/danh-sach-thu-tuc/019d2bfd-bd01-749e-9e73-0458916b13c2',
        'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044',
    ] as $validUrl) {
        assertSame(true, Uri::isValidDvcqgSourceUrl($validUrl), "valid DVCQG url {$validUrl}");
    }

    foreach ([
        null,
        '',
        '   ',
        'https://dichvucong.gov.vn',
        'http://dichvucong.gov.vn/danh-sach-thu-tuc/1',
        'HTTPS://dichvucong.gov.vn/danh-sach-thu-tuc/1',
        'https://dichvucong.gov.vn.evil.com/danh-sach-thu-tuc/1',
        'https://dichvucong.gov.vn@evil.com/danh-sach-thu-tuc/1',
        'https://user:pass@dichvucong.gov.vn/danh-sach-thu-tuc/1',
        'https://dichvucong.gov.vn:443/danh-sach-thu-tuc/1',
        'https://evil.com/danh-sach-thu-tuc/1',
        'javascript:alert(1)',
        'https://dichvucong.gov.vn/path with space',
        "https://dichvucong.gov.vn/path\nheader:1",
        "https://dichvucong.gov.vn/path\x00",
        'https://dichvucong.gov.vn/' . str_repeat('a', 2048),
    ] as $badUrl) {
        assertSame(false, Uri::isValidDvcqgSourceUrl($badUrl), 'invalid DVCQG url: ' . json_encode($badUrl));
    }
});

runTest('DosLawClient Procedures REST methods and strict validation', static function (): void {
    $captured = [];
    $client = new DosLawClient(
        apiKey: 'dos_sk_proc_test',
        baseUrl: 'https://api.dos.ai/v1/law',
        maxRetries: 0,
        transport: static function (string $method, string $url, array $headers, ?string $body) use (&$captured): array {
            $captured[] = ['method' => $method, 'url' => $url, 'body' => $body];
            $path = (string) parse_url($url, PHP_URL_PATH);
            if ($method === 'GET' && $path === '/v1/law/procedures') {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'items' => [[
                            'procedure_code' => '1.002044',
                            'slug' => '1-002044-dang-ky-su-dung-hoa-don-dien-tu',
                            'source_url' => 'https://dichvucong.gov.vn/danh-sach-thu-tuc/019d2bfd-bd01-749e-9e73-0458916b13c2',
                            'has_drift_alert' => false,
                        ]],
                        'pagination' => ['page' => 1, 'page_size' => 10, 'total_items' => 1, 'total_pages' => 1],
                        'filters' => ['q' => 'hóa đơn điện tử', 'level' => 'ministry', 'agency_code' => 'G12', 'category' => 'Thuế', 'full_process' => true],
                    ]),
                ];
            }
            if ($method === 'GET' && $path === '/v1/law/procedures/1.002044') {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'procedure_code' => '1.002044',
                        'slug' => '1-002044-dang-ky-su-dung-hoa-don-dien-tu',
                        'source_url' => 'https://dichvucong.gov.vn/danh-sach-thu-tuc/019d2bfd-bd01-749e-9e73-0458916b13c2',
                        'as_of_date' => '2025-07-01',
                        'legal_bases' => [],
                        'attachments' => [],
                    ]),
                ];
            }
            return ['status' => 404, 'headers' => ['content-type' => 'application/json'], 'body' => '{}'];
        },
    );

    // 1. searchProcedures with full filters
    $s = $client->searchProcedures([
        'q' => '  hóa đơn điện tử  ',
        'level' => 'ministry',
        'agency_code' => ' G12 ',
        'category' => ' Thuế ',
        'full_process' => true,
        'page' => 1,
        'page_size' => 10,
    ]);
    assertSame(1, $s['pagination']['total_items'], 'searchProcedures total_items');
    parse_str((string) parse_url($captured[0]['url'], PHP_URL_QUERY), $q);
    assertSame('hóa đơn điện tử', $q['q'] ?? '', 'trimmed q');
    assertSame('ministry', $q['level'] ?? '', 'level query');
    assertSame('G12', $q['agency_code'] ?? '', 'agency_code query');
    assertSame('Thuế', $q['category'] ?? '', 'category query');
    assertSame('true', $q['full_process'] ?? '', 'full_process=true query');
    assertSame('10', $q['page_size'] ?? '', 'page_size query');

    // 2. searchProcedures with explicit full_process=false
    $client->searchProcedures(['full_process' => false]);
    parse_str((string) parse_url($captured[1]['url'], PHP_URL_QUERY), $q2);
    assertSame('false', $q2['full_process'] ?? '', 'full_process=false serialized as false');

    // 3. getProcedure trims codeOrSlug and forwards as_of_date
    $d = $client->getProcedure(' 1.002044 ', ['as_of_date' => '2025-07-01']);
    assertSame('1.002044', $d['procedure_code'], 'getProcedure code');
    assertSame('/v1/law/procedures/1.002044', parse_url($captured[2]['url'], PHP_URL_PATH), 'trimmed path');
    parse_str((string) parse_url($captured[2]['url'], PHP_URL_QUERY), $q3);
    assertSame('2025-07-01', $q3['as_of_date'] ?? '', 'as_of_date query');

    $countBeforeErrors = count($captured);

    foreach ([
        static fn () => $client->searchProcedures(['q' => '   ']),
        static fn () => $client->searchProcedures(['q' => str_repeat('a', 201)]),
        static fn () => $client->searchProcedures(['level' => 'district']),
        static fn () => $client->searchProcedures(['agency_code' => '   ']),
        static fn () => $client->searchProcedures(['agency_code' => str_repeat('A', 65)]),
        static fn () => $client->searchProcedures(['category' => '   ']),
        static fn () => $client->searchProcedures(['category' => str_repeat('c', 201)]),
        static fn () => $client->searchProcedures(['full_process' => 'true']),
        static fn () => $client->searchProcedures(['page' => 0]),
        static fn () => $client->searchProcedures(['page' => 1001]),
        static fn () => $client->searchProcedures(['page_size' => 0]),
        static fn () => $client->searchProcedures(['page_size' => 51]),
        static fn () => $client->getProcedure('../admin'),
        static fn () => $client->getProcedure('1..2'),
        static fn () => $client->getProcedure('1.002044', ['as_of_date' => '2026-13-40']),
    ] as $idx => $fn) {
        assertThrows(\InvalidArgumentException::class, $fn, "Procedures REST validation case {$idx}");
    }
    assertSame($countBeforeErrors, count($captured), 'zero HTTP calls on Procedures validation errors');
});

runTest('DosLawMcpClient searchProcedures and getProcedure wrappers', static function (): void {
    $calls = [];
    $mcp = new DosLawMcpClient(
        apiKey: 'dos_sk_proc_mcp',
        endpoint: 'https://api.dos.ai/mcp/law',
        maxRetries: 0,
        transport: static function (string $method, string $url, array $headers, ?string $body) use (&$calls): array {
            $req = json_decode((string) $body, true);
            $calls[] = $req;
            $name = $req['params']['name'] ?? '';
            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'jsonrpc' => '2.0',
                    'id' => $req['id'],
                    'result' => [
                        'content' => [['type' => 'text', 'text' => '{}']],
                        'structuredContent' => ['ok' => true, 'tool' => $name],
                        'isError' => false,
                    ],
                ]),
            ];
        },
    );

    $r1 = $mcp->searchProcedures(['q' => '  hóa đơn điện tử  ', 'level' => 'ministry', 'full_process' => true, 'page_size' => 10]);
    assertSame('search_procedures', $r1['structuredContent']['tool'] ?? '', 'search_procedures called');
    assertSame('hóa đơn điện tử', $calls[0]['params']['arguments']['q'] ?? '', 'search_procedures trimmed q');
    assertSame(true, $calls[0]['params']['arguments']['full_process'] ?? null, 'search_procedures full_process bool');

    $r2 = $mcp->getProcedure(['code_or_slug' => ' 1.002044 ', 'as_of_date' => '2025-07-01']);
    assertSame('get_procedure', $r2['structuredContent']['tool'] ?? '', 'get_procedure called');
    assertSame('1.002044', $calls[1]['params']['arguments']['code_or_slug'] ?? '', 'get_procedure trimmed code_or_slug');
    assertSame('2025-07-01', $calls[1]['params']['arguments']['as_of_date'] ?? '', 'get_procedure as_of_date');

    assertThrows(
        \InvalidArgumentException::class,
        static fn () => $mcp->searchProcedures(['page_size' => 51]),
        'reject page_size=51 in MCP searchProcedures'
    );
    assertThrows(
        \InvalidArgumentException::class,
        static fn () => $mcp->getProcedure(['code_or_slug' => '../admin']),
        'reject traversal in MCP getProcedure'
    );
    assertThrows(
        \InvalidArgumentException::class,
        static fn () => $mcp->getProcedure(['code_or_slug' => '1.002044', 'as_of_date' => '2026-13-40']),
        'reject invalid date in MCP getProcedure'
    );
    assertSame(2, count($calls), 'zero extra MCP calls on invalid inputs');
});

echo sprintf("\nSummary: %d passed, %d failed\n", $passed, $failed);
exit($failed === 0 ? 0 : 1);
