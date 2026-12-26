#!/usr/bin/env php
<?php

declare(strict_types=1);

/**
 * Stdin/stdout JSON conformance runner for the DOS Legal PHP SDK (dos-ai/law),
 * matching the sdks/go/cmd/conformance/main.go protocol across modes:
 * constants, uri, hmac, rest, mcp, or all.
 */

require_once __DIR__ . '/../src/Autoload.php';

use Dos\Law\Constants;
use Dos\Law\DosLawClient;
use Dos\Law\DosLawMcpClient;
use Dos\Law\LawApiException;
use Dos\Law\TaxCode;
use Dos\Law\Uri;
use Dos\Law\Version;
use Dos\Law\Webhooks;

/**
 * @param list<string> $argv
 * @return array{mode: string, input: string}
 */
function parseCliArgs(array $argv): array
{
    $mode = 'all';
    $input = '';
    $count = count($argv);

    for ($i = 1; $i < $count; $i++) {
        $arg = $argv[$i];
        if (str_starts_with($arg, '--mode=')) {
            $mode = substr($arg, 7);
        } elseif (str_starts_with($arg, '-mode=')) {
            $mode = substr($arg, 6);
        } elseif ($arg === '--mode' || $arg === '-mode') {
            if ($i + 1 >= $count) {
                throw new \InvalidArgumentException("Missing value for {$arg}");
            }
            $mode = $argv[++$i];
        } elseif (str_starts_with($arg, '--input=')) {
            $input = substr($arg, 8);
        } elseif (str_starts_with($arg, '-input=')) {
            $input = substr($arg, 7);
        } elseif ($arg === '--input' || $arg === '-input') {
            if ($i + 1 >= $count) {
                throw new \InvalidArgumentException("Missing value for {$arg}");
            }
            $input = $argv[++$i];
        } else {
            throw new \InvalidArgumentException("Unknown argument: {$arg}");
        }
    }

    return ['mode' => $mode, 'input' => $input];
}

/**
 * @return array<string, bool>
 */
function parseModes(string $raw): array
{
    $valid = [
        'all' => true,
        'constants' => true,
        'uri' => true,
        'hmac' => true,
        'rest' => true,
        'mcp' => true,
    ];
    $out = [];
    foreach (explode(',', $raw) as $part) {
        $clean = strtolower(trim($part));
        if ($clean === '') {
            continue;
        }
        if (!isset($valid[$clean])) {
            throw new \InvalidArgumentException(sprintf('Unknown conformance mode "%s"', $clean));
        }
        $out[$clean] = true;
    }
    if ($out === []) {
        throw new \InvalidArgumentException('conformance --mode must not be empty');
    }

    return $out;
}

/**
 * @return array<string, mixed>
 */
function readConformanceInput(string $inputPath): array
{
    if (trim($inputPath) !== '') {
        if (!is_file($inputPath)) {
            throw new \RuntimeException(sprintf('Input file not found: %s', $inputPath));
        }
        $raw = file_get_contents($inputPath);
    } else {
        $raw = stream_get_contents(STDIN);
    }
    if (!is_string($raw) || trim($raw) === '') {
        throw new \RuntimeException('Empty conformance input JSON');
    }
    $decoded = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($decoded)) {
        throw new \RuntimeException('Conformance input JSON must be an object');
    }

    return $decoded;
}

function requireLoopbackEndpoint(string $rawUrl, string $label): void
{
    $parsed = parse_url(trim($rawUrl));
    if (!is_array($parsed)) {
        throw new \InvalidArgumentException(sprintf('Invalid %s URL', $label));
    }
    $scheme = strtolower((string) ($parsed['scheme'] ?? ''));
    if ($scheme !== 'http' && $scheme !== 'https') {
        throw new \InvalidArgumentException(sprintf('%s URL must use http/https (got "%s")', $label, $scheme));
    }
    $host = (string) ($parsed['host'] ?? '');
    if (!DosLawClient::isLoopbackHost($host)) {
        throw new \InvalidArgumentException(sprintf('%s URL must target a loopback host (got "%s")', $label, $host));
    }
}

/**
 * @param list<string> $errors
 */
function checkCondition(array &$errors, bool $cond, string $message): void
{
    if (!$cond) {
        $errors[] = $message;
    }
}

/**
 * @param list<string> $errors
 * @param array<string, mixed> $want
 */
function verifyConstants(array &$errors, array $want): void
{
    if (isset($want['defaultBaseUrl'])) {
        checkCondition(
            $errors,
            Version::DEFAULT_BASE_URL === $want['defaultBaseUrl'],
            sprintf('DEFAULT_BASE_URL = %s, want %s', Version::DEFAULT_BASE_URL, (string) $want['defaultBaseUrl'])
        );
    }
    if (isset($want['defaultMcpUrl'])) {
        checkCondition(
            $errors,
            Version::DEFAULT_MCP_URL === $want['defaultMcpUrl'],
            sprintf('DEFAULT_MCP_URL = %s, want %s', Version::DEFAULT_MCP_URL, (string) $want['defaultMcpUrl'])
        );
    }
    if (isset($want['mcpProtocolVersion'])) {
        checkCondition(
            $errors,
            Version::MCP_PROTOCOL_VERSION === $want['mcpProtocolVersion'],
            sprintf('MCP_PROTOCOL_VERSION = %s, want %s', Version::MCP_PROTOCOL_VERSION, (string) $want['mcpProtocolVersion'])
        );
    }
    if (isset($want['vietnamProvinceCodes']) && is_array($want['vietnamProvinceCodes'])) {
        checkCondition(
            $errors,
            Constants::VIETNAM_PROVINCE_CODES === array_values($want['vietnamProvinceCodes']),
            sprintf(
                'VIETNAM_PROVINCE_CODES diverged (got %d, want %d)',
                count(Constants::VIETNAM_PROVINCE_CODES),
                count($want['vietnamProvinceCodes'])
            )
        );
    }
    if (isset($want['searchInScopes']) && is_array($want['searchInScopes'])) {
        checkCondition(
            $errors,
            Constants::SEARCH_IN_SCOPES === array_values($want['searchInScopes']),
            'SEARCH_IN_SCOPES diverged from expected list'
        );
    }
    if (isset($want['lawErrorCodes']) && is_array($want['lawErrorCodes']) && $want['lawErrorCodes'] !== []) {
        $gotSet = array_flip(Constants::LAW_ERROR_CODES);
        checkCondition(
            $errors,
            count(Constants::LAW_ERROR_CODES) === count($want['lawErrorCodes']),
            sprintf('LAW_ERROR_CODES len = %d, want %d', count(Constants::LAW_ERROR_CODES), count($want['lawErrorCodes']))
        );
        foreach ($want['lawErrorCodes'] as $code) {
            checkCondition($errors, isset($gotSet[(string) $code]), sprintf('LAW_ERROR_CODES missing "%s"', (string) $code));
        }
    }
    if (isset($want['regulatoryImpactBases']) && is_array($want['regulatoryImpactBases'])) {
        checkCondition(
            $errors,
            Constants::REGULATORY_IMPACT_BASES === array_values($want['regulatoryImpactBases']),
            'REGULATORY_IMPACT_BASES diverged from expected list'
        );
    }
    if (isset($want['caseLawStatuses']) && is_array($want['caseLawStatuses'])) {
        checkCondition(
            $errors,
            Constants::CASE_LAW_STATUSES === array_values($want['caseLawStatuses']),
            'CASE_LAW_STATUSES diverged from expected list'
        );
    }
    if (isset($want['caseLawDomains']) && is_array($want['caseLawDomains'])) {
        checkCondition(
            $errors,
            Constants::CASE_LAW_DOMAINS === array_values($want['caseLawDomains']),
            'CASE_LAW_DOMAINS diverged from expected list'
        );
    }
    if (isset($want['anleSourceUrlPrefix']) && is_string($want['anleSourceUrlPrefix']) && $want['anleSourceUrlPrefix'] !== '') {
        checkCondition(
            $errors,
            Constants::ANLE_SOURCE_URL_PREFIX === $want['anleSourceUrlPrefix'],
            sprintf('ANLE_SOURCE_URL_PREFIX = "%s", want "%s"', Constants::ANLE_SOURCE_URL_PREFIX, $want['anleSourceUrlPrefix'])
        );
    }
    if (isset($want['templateSourceTypes']) && is_array($want['templateSourceTypes'])) {
        checkCondition(
            $errors,
            Constants::TEMPLATE_SOURCE_TYPES === array_values($want['templateSourceTypes']),
            'TEMPLATE_SOURCE_TYPES diverged from expected list'
        );
    }
    if (isset($want['templateSourceFilters']) && is_array($want['templateSourceFilters'])) {
        checkCondition(
            $errors,
            Constants::TEMPLATE_SOURCE_FILTERS === array_values($want['templateSourceFilters']),
            'TEMPLATE_SOURCE_FILTERS diverged from expected list'
        );
    }
    if (isset($want['templateEffectivenessStatuses']) && is_array($want['templateEffectivenessStatuses'])) {
        checkCondition(
            $errors,
            Constants::TEMPLATE_EFFECTIVENESS_STATUSES === array_values($want['templateEffectivenessStatuses']),
            'TEMPLATE_EFFECTIVENESS_STATUSES diverged from expected list'
        );
    }
    if (isset($want['templateStatusFilters']) && is_array($want['templateStatusFilters'])) {
        checkCondition(
            $errors,
            Constants::TEMPLATE_STATUS_FILTERS === array_values($want['templateStatusFilters']),
            'TEMPLATE_STATUS_FILTERS diverged from expected list'
        );
    }
    if (isset($want['templateFileTypes']) && is_array($want['templateFileTypes'])) {
        checkCondition(
            $errors,
            Constants::TEMPLATE_FILE_TYPES === array_values($want['templateFileTypes']),
            'TEMPLATE_FILE_TYPES diverged from expected list'
        );
    }
    if (isset($want['templateLanguages']) && is_array($want['templateLanguages'])) {
        checkCondition(
            $errors,
            Constants::TEMPLATE_LANGUAGES === array_values($want['templateLanguages']),
            'TEMPLATE_LANGUAGES diverged from expected list'
        );
    }
    if (isset($want['curatedContractCategories']) && is_array($want['curatedContractCategories'])) {
        checkCondition(
            $errors,
            Constants::CURATED_CONTRACT_CATEGORIES === array_values($want['curatedContractCategories']),
            'CURATED_CONTRACT_CATEGORIES diverged from expected list'
        );
    }
    if (isset($want['catalogQueryMaxLength'])) {
        checkCondition(
            $errors,
            Constants::CATALOG_QUERY_MAX_LENGTH === (int) $want['catalogQueryMaxLength'],
            sprintf('CATALOG_QUERY_MAX_LENGTH = %d, want %d', Constants::CATALOG_QUERY_MAX_LENGTH, (int) $want['catalogQueryMaxLength'])
        );
    }
    if (isset($want['hsTariffRegimes']) && is_array($want['hsTariffRegimes'])) {
        checkCondition(
            $errors,
            Constants::HS_TARIFF_REGIMES === array_values($want['hsTariffRegimes']),
            'HS_TARIFF_REGIMES diverged from expected list'
        );
    }
    if (isset($want['hsFtaRegimes']) && is_array($want['hsFtaRegimes'])) {
        checkCondition(
            $errors,
            Constants::HS_FTA_REGIMES === array_values($want['hsFtaRegimes']),
            'HS_FTA_REGIMES diverged from expected list'
        );
    }
    if (isset($want['hsCodeLevels']) && is_array($want['hsCodeLevels'])) {
        checkCondition(
            $errors,
            Constants::HS_CODE_LEVELS === array_map('intval', array_values($want['hsCodeLevels'])),
            'HS_CODE_LEVELS diverged from expected list'
        );
    }
    if (isset($want['hsTariffCurrencies']) && is_array($want['hsTariffCurrencies'])) {
        checkCondition(
            $errors,
            Constants::HS_TARIFF_CURRENCIES === array_values($want['hsTariffCurrencies']),
            'HS_TARIFF_CURRENCIES diverged from expected list'
        );
    }
    if (isset($want['hsMcpToolNames']) && is_array($want['hsMcpToolNames'])) {
        checkCondition(
            $errors,
            Constants::HS_MCP_TOOL_NAMES === array_values($want['hsMcpToolNames']),
            'HS_MCP_TOOL_NAMES diverged from expected list'
        );
    }
    if (isset($want['procedureLevels']) && is_array($want['procedureLevels'])) {
        checkCondition(
            $errors,
            Constants::PROCEDURE_LEVELS === array_values($want['procedureLevels']),
            'PROCEDURE_LEVELS diverged from expected list'
        );
    }
    if (isset($want['procedureDriftSeverities']) && is_array($want['procedureDriftSeverities'])) {
        checkCondition(
            $errors,
            Constants::PROCEDURE_DRIFT_SEVERITIES === array_values($want['procedureDriftSeverities']),
            'PROCEDURE_DRIFT_SEVERITIES diverged from expected list'
        );
    }
    if (isset($want['dvcqgSourceUrlPrefix']) && is_string($want['dvcqgSourceUrlPrefix']) && $want['dvcqgSourceUrlPrefix'] !== '') {
        checkCondition(
            $errors,
            Constants::DVCQG_SOURCE_URL_PREFIX === $want['dvcqgSourceUrlPrefix'],
            sprintf('DVCQG_SOURCE_URL_PREFIX = "%s", want "%s"', Constants::DVCQG_SOURCE_URL_PREFIX, $want['dvcqgSourceUrlPrefix'])
        );
    }
    if (isset($want['procedureMcpToolNames']) && is_array($want['procedureMcpToolNames'])) {
        checkCondition(
            $errors,
            Constants::PROCEDURE_MCP_TOOL_NAMES === array_values($want['procedureMcpToolNames']),
            'PROCEDURE_MCP_TOOL_NAMES diverged from expected list'
        );
    }
}

/**
 * @param list<string> $errors
 * @param list<array<string, mixed>> $vectors
 */
function verifyUris(array &$errors, array $vectors): int
{
    $checked = 0;
    foreach ($vectors as $vec) {
        $checked++;
        $uri = (string) ($vec['uri'] ?? '');
        $wantCanonical = (bool) ($vec['validCanonical'] ?? false);
        $wantDocument = (bool) ($vec['validDocument'] ?? false);

        checkCondition(
            $errors,
            Uri::isValidCanonicalUri($uri) === $wantCanonical,
            sprintf('isValidCanonicalUri(%s) mismatch', json_encode($uri))
        );
        checkCondition(
            $errors,
            Uri::isValidDocumentUri($uri) === $wantDocument,
            sprintf('isValidDocumentUri(%s) mismatch', json_encode($uri))
        );

        $parsed = Uri::parseCanonicalUri($uri);
        if (!$wantCanonical) {
            checkCondition($errors, $parsed === null, sprintf('parseCanonicalUri(%s) expected null', json_encode($uri)));
            continue;
        }

        checkCondition($errors, $parsed !== null, sprintf('parseCanonicalUri(%s) returned null', json_encode($uri)));
        if ($parsed === null) {
            continue;
        }

        checkCondition(
            $errors,
            $parsed['isDocumentUri'] === $wantDocument,
            sprintf('parseCanonicalUri(%s).isDocumentUri mismatch', json_encode($uri))
        );
        if (!empty($vec['expectedCountry'])) {
            checkCondition($errors, $parsed['country'] === $vec['expectedCountry'], 'expectedCountry mismatch for ' . $uri);
        }
        if (!empty($vec['expectedDocType'])) {
            checkCondition($errors, $parsed['docType'] === $vec['expectedDocType'], 'expectedDocType mismatch for ' . $uri);
        }
        if (!empty($vec['expectedYear'])) {
            checkCondition($errors, $parsed['year'] === (int) $vec['expectedYear'], 'expectedYear mismatch for ' . $uri);
        }
        if (!empty($vec['expectedNormalizedNumber'])) {
            checkCondition($errors, $parsed['normalizedNumber'] === $vec['expectedNormalizedNumber'], 'expectedNormalizedNumber mismatch for ' . $uri);
        }
        if (!empty($vec['expectedDocURI'])) {
            checkCondition($errors, $parsed['docUri'] === $vec['expectedDocURI'], 'expectedDocURI mismatch for ' . $uri);
        }
        if (!empty($vec['expectedNodeType'])) {
            checkCondition($errors, $parsed['nodeType'] === $vec['expectedNodeType'], 'expectedNodeType mismatch for ' . $uri);
        }
        if (array_key_exists('expectedSegments', $vec) && is_array($vec['expectedSegments'])) {
            checkCondition(
                $errors,
                $parsed['segments'] === $vec['expectedSegments'],
                sprintf('expectedSegments mismatch for %s', $uri)
            );
        }

        $extracted = Uri::extractDocumentUri($parsed['raw']);
        checkCondition($errors, $extracted === $parsed['docUri'], 'extractDocumentUri mismatch for ' . $uri);
    }

    verifyConsolidatedDocRefs($errors);

    return $checked;
}

/**
 * @param list<string> $errors
 */
function verifyConsolidatedDocRefs(array &$errors): void
{
    $vectors = [
        ['vn/vbhn/2025/01-vbhn-vpqh', null, true],
        ['VN/VBHN/2025/01-vbhn-vpqh', null, true],
        ['vn/vbhn/2025/01-vbhn-vpqh/art-10/cl-2', '', true],
        [null, '01/VBHN-VPQH', true],
        ['', '12/vbhn-btc', true],
        [null, 'VBHN 05/2025', true],
        [null, '01/2025/VBHN', true],
        ['vn/nd/2020/123-nd-cp', '01/VBHN-BTC', true],
        [null, null, false],
        ['', '', false],
        ['vn/nd/2020/123-nd-cp', '123/2020/NĐ-CP', false],
        ['vn/luat/2019/38-2019-qh14', '38/2019/QH14', false],
        ['vn/nd/2020/123-nd-cp', '01/VBHNA-VPQH', false],
        ['vn/nd/2020/123-nd-cp', '01/XVBHN-VPQH', false],
        ['vn/nd/2020/123-nd-cp', '01/VBHN_VPQH', false],
    ];
    foreach ($vectors as [$docUri, $docNumber, $want]) {
        $got = Uri::isConsolidatedLegalDocRef($docUri, $docNumber);
        checkCondition(
            $errors,
            $got === $want,
            sprintf('isConsolidatedLegalDocRef(%s, %s) = %s, want %s', json_encode($docUri), json_encode($docNumber), $got ? 'true' : 'false', $want ? 'true' : 'false')
        );
    }
}

/**
 * @param list<string> $errors
 */
function verifyTaxCode(array &$errors): void
{
    checkCondition($errors, TaxCode::isValid('0101234567') === true, 'TaxCode::isValid enterprise failed');
    checkCondition($errors, TaxCode::classifyKind('0101234567') === 'enterprise', 'TaxCode::classifyKind enterprise failed');
    checkCondition($errors, TaxCode::isValid('0101234567-001') === true, 'TaxCode::isValid branch failed');
    checkCondition($errors, TaxCode::classifyKind('0101234567-001') === 'branch', 'TaxCode::classifyKind branch failed');
    checkCondition($errors, TaxCode::isValid('012345678901') === true, 'TaxCode::isValid household failed');
    checkCondition($errors, TaxCode::classifyKind('012345678901') === 'household', 'TaxCode::classifyKind household failed');

    foreach (['', '123456789', '0101234567-01', "0101234567\n", ' 0101234567', '0101234567 ', '٠١٠١٢٣٤٥٦٧', '０１０１２３４５６７'] as $bad) {
        checkCondition(
            $errors,
            TaxCode::isValid($bad) === false,
            sprintf('TaxCode::isValid expected false for %s', json_encode($bad))
        );
    }
}

/**
 * @param list<string> $errors
 * @param list<array<string, mixed>> $vectors
 * @param list<array<string, mixed>> $webhookEvents
 * @return list<array<string, mixed>>
 */
function verifyHmac(array &$errors, array $vectors, array $webhookEvents): array
{
    $results = [];

    foreach ($vectors as $vec) {
        $name = (string) ($vec['name'] ?? 'unnamed');
        $secret = (string) ($vec['secret'] ?? '');
        $timestampSec = (int) ($vec['timestampSec'] ?? 0);
        $deliveryId = (string) ($vec['deliveryId'] ?? '');
        $rawBody = (string) ($vec['rawBody'] ?? '');
        $expectedSignature = (string) ($vec['expectedSignature'] ?? '');

        try {
            $signed = Webhooks::signWebhookPayload($secret, $rawBody, $timestampSec, $deliveryId);
        } catch (\Throwable $e) {
            $errors[] = sprintf('signWebhookPayload(%s) failed: %s', $name, $e->getMessage());
            continue;
        }

        checkCondition(
            $errors,
            $signed['signature'] === $expectedSignature,
            sprintf('signWebhookPayload(%s) = %s, want %s', $name, $signed['signature'], $expectedSignature)
        );

        $selfRes = Webhooks::verifyWebhookSignature($secret, $rawBody, $signed['headers'], Webhooks::DEFAULT_TOLERANCE_SECONDS, $timestampSec + 5);
        checkCondition(
            $errors,
            ($selfRes['valid'] ?? false) === true &&
                ($selfRes['deliveryId'] ?? '') === $deliveryId &&
                ($selfRes['timestamp'] ?? 0) === $timestampSec,
            sprintf('PHP self-verify(%s) failed', $name)
        );

        foreach (['tsHeaders' => 'TS', 'pyHeaders' => 'Python', 'goHeaders' => 'Go'] as $key => $label) {
            if (!empty($vec[$key]) && is_array($vec[$key])) {
                $cross = Webhooks::verifyWebhookSignature($secret, $rawBody, $vec[$key], Webhooks::DEFAULT_TOLERANCE_SECONDS, $timestampSec + 5);
                checkCondition(
                    $errors,
                    ($cross['valid'] ?? false) === true && ($cross['deliveryId'] ?? '') === $deliveryId,
                    sprintf('%s->PHP cross-verify(%s) failed', $label, $name)
                );
            }
        }

        // Replay-window rejection (±300s)
        $past = Webhooks::verifyWebhookSignature($secret, $rawBody, $signed['headers'], Webhooks::DEFAULT_TOLERANCE_SECONDS, $timestampSec + 301);
        checkCondition(
            $errors,
            $past['valid'] === false && ($past['code'] ?? '') === Constants::ERR_CODE_WEBHOOK_REPLAY_EXPIRED,
            sprintf('replay past expired (%s) failed', $name)
        );

        $future = Webhooks::verifyWebhookSignature($secret, $rawBody, $signed['headers'], Webhooks::DEFAULT_TOLERANCE_SECONDS, $timestampSec - 301);
        checkCondition(
            $errors,
            $future['valid'] === false && ($future['code'] ?? '') === Constants::ERR_CODE_WEBHOOK_REPLAY_EXPIRED,
            sprintf('replay future expired (%s) failed', $name)
        );

        // Wrong secret
        $wrongSecret = Webhooks::verifyWebhookSignature($secret . '_wrong', $rawBody, $signed['headers'], Webhooks::DEFAULT_TOLERANCE_SECONDS, $timestampSec);
        checkCondition(
            $errors,
            $wrongSecret['valid'] === false && ($wrongSecret['code'] ?? '') === Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
            sprintf('wrong secret (%s) failed', $name)
        );

        // Tampered body
        $tampered = Webhooks::verifyWebhookSignature($secret, $rawBody . ' ', $signed['headers'], Webhooks::DEFAULT_TOLERANCE_SECONDS, $timestampSec);
        checkCondition(
            $errors,
            $tampered['valid'] === false && ($tampered['code'] ?? '') === Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
            sprintf('tampered body (%s) failed', $name)
        );

        // Duplicate header rejection
        $dupHeaders = $signed['headers'];
        $dupHeaders[Webhooks::HEADER_TIMESTAMP] = [(string) $timestampSec, (string) $timestampSec];
        $dup = Webhooks::verifyWebhookSignature($secret, $rawBody, $dupHeaders, Webhooks::DEFAULT_TOLERANCE_SECONDS, $timestampSec);
        checkCondition(
            $errors,
            $dup['valid'] === false && ($dup['code'] ?? '') === Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
            sprintf('duplicate header (%s) failed', $name)
        );

        $results[] = [
            'name' => $name,
            'signature' => $signed['signature'],
            'headers' => $signed['headers'],
        ];
    }

    foreach ($webhookEvents as $idx => $ev) {
        try {
            $rawEvent = is_string($ev) ? $ev : json_encode($ev, JSON_THROW_ON_ERROR);
            $parsedEv = Webhooks::parseWebhookEvent($rawEvent);
            checkCondition(
                $errors,
                !empty($parsedEv['event_type']) && !empty($parsedEv['delivery_id']),
                sprintf('parseWebhookEvent[%d] missing required fields', $idx)
            );
        } catch (\Throwable $e) {
            $errors[] = sprintf('parseWebhookEvent[%d] failed: %s', $idx, $e->getMessage());
        }
    }

    return $results;
}

/**
 * @param list<string> $errors
 * @return list<string>
 */
function verifyRest(
    array &$errors,
    string $baseUrl,
    string $apiKey,
    bool $enableBusinessRisk = false,
    bool $enableRegulatoryImpact = false,
    bool $enableCaseLaw = false,
    bool $enableTemplates = false,
    bool $enableCuratedDocx = false,
    bool $enableCatalogQuery = false,
    bool $enableHsTariff = false,
    bool $enableProcedures = false,
): array
{
    try {
        requireLoopbackEndpoint($baseUrl, 'REST');
    } catch (\Throwable $e) {
        $errors[] = $e->getMessage();
        return [];
    }

    $captured = [];
    $recordingTransport = static function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$captured, $apiKey): array {
        $parts = parse_url($url);
        $captured[] = [
            'method' => $method,
            'path' => (string) ($parts['path'] ?? '/'),
            'query' => (string) ($parts['query'] ?? ''),
            'headers' => DosLawClient::normalizeHeaders($headers),
        ];

        return DosLawClient::sendHttpRequest($method, $url, $headers, $body, $timeout, [$apiKey]);
    };

    try {
        $client = new DosLawClient(
            apiKey: $apiKey,
            baseUrl: $baseUrl,
            timeoutSeconds: 15.0,
            maxRetries: 0,
            transport: $recordingTransport,
        );

        // 1. browseCatalog
        $cat = $client->browseCatalog([
            'domain' => 'tax',
            'doc_type' => 'nghi_dinh',
            'as_of_date' => '2026-12-12',
            'status' => 'effective',
            'issuer' => 'Chính phủ',
            'year' => 2020,
            'sort' => 'effective_desc',
            'page' => 1,
            'limit' => 20,
            'scope' => 'all',
            'province' => 'ho-chi-minh',
        ]);
        checkCondition(
            $errors,
            count($cat['items'] ?? []) === 3 &&
                ($cat['facets']['total_documents'] ?? 0) === 3 &&
                count($cat['facets']['counts_by_scope'] ?? []) === 2,
            'browseCatalog assertion failed'
        );

        // 2. searchLaws
        $pack = $client->searchLaws([
            'query' => 'hóa đơn điện tử',
            'domains' => ['tax', 'einvoice'],
            'as_of_date' => '2025-12-31',
            'min_tier' => 'gold',
            'limit' => 10,
            'scope' => 'all',
            'province' => 'ha-noi',
            'doc_type' => 'nd',
            'status' => 'effective',
            'issuer' => 'Chính phủ',
            'year' => 2020,
            'search_in' => 'content',
        ]);
        checkCondition(
            $errors,
            ($pack['confidence'] ?? '') === 'high' &&
                count($pack['evidence'] ?? []) === 3 &&
                count($pack['evidence'][0]['highlights'] ?? []) === 2,
            'searchLaws assertion failed'
        );

        // 3. getArticle
        $art = $client->getArticle([
            'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
            'as_of_date' => '2025-12-31',
        ]);
        checkCondition(
            $errors,
            count($art['breadcrumbs'] ?? []) === 1 && count($art['evidence_pack']['evidence'] ?? []) === 1,
            'getArticle assertion failed'
        );

        // 4. getLawAsOf
        $asOf = $client->getLawAsOf([
            'doc_uri' => 'vn/nd/2020/123-nd-cp',
            'as_of_date' => '2025-12-31',
            'locale' => 'en',
        ]);
        checkCondition(
            $errors,
            ($asOf['doc_uri'] ?? '') === 'vn/nd/2020/123-nd-cp' &&
                ($asOf['consolidation_type'] ?? '') === 'synthesized' &&
                count($asOf['evidence_pack']['evidence'] ?? []) === 1,
            'getLawAsOf assertion failed'
        );

        // 5. checkEffectiveness
        $eff = $client->checkEffectiveness([
            'doc_uri_or_node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
            'as_of_date' => '2025-12-31',
        ]);
        checkCondition(
            $errors,
            ($eff['effectiveness_status'] ?? '') === 'effective' && count($eff['modifying_edges'] ?? []) === 1,
            'checkEffectiveness assertion failed'
        );

        // 6. compareVersions
        $cmp = $client->compareVersions([
            'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
            'date_a' => '2025-01-01',
            'date_b' => '2026-07-01',
        ]);
        checkCondition(
            $errors,
            ($cmp['changed'] ?? false) === true &&
                count($cmp['diff_hunks'] ?? []) === 1 &&
                ($cmp['diff_hunks'][0]['op'] ?? '') === 'replace',
            'compareVersions assertion failed'
        );

        // 7. getRelatedLaws
        $rel = $client->getRelatedLaws([
            'doc_uri' => 'vn/nd/2020/123-nd-cp',
            'relation_types' => ['guides', 'amends'],
            'depth' => 2,
        ]);
        checkCondition(
            $errors,
            ($rel['root_doc_uri'] ?? '') === 'vn/nd/2020/123-nd-cp' &&
                ($rel['depth'] ?? 0) === 2 &&
                count($rel['edges'] ?? []) === 1,
            'getRelatedLaws assertion failed'
        );

        // 8. getRecentChanges
        $chg = $client->getRecentChanges([
            'since_date' => '2026-01-01',
            'domains' => ['tax'],
            'impact_level' => 'high',
        ]);
        checkCondition(
            $errors,
            ($chg['since_date'] ?? '') === '2026-01-01' &&
                count($chg['changes'] ?? []) === 1 &&
                ($chg['changes'][0]['change_type'] ?? '') === 'amended',
            'getRecentChanges assertion failed'
        );

        // 9. getWikiTopic
        $wikiPost = $client->getWikiTopic(['slug_or_query' => 'hoa-don-dien-tu']);
        checkCondition(
            $errors,
            ($wikiPost['slug'] ?? '') === 'hoa-don-dien-tu' &&
                ($wikiPost['verification_status'] ?? '') === 'verified',
            'getWikiTopic assertion failed'
        );

        // 10. getWikiTopicBySlug
        $wikiGet = $client->getWikiTopicBySlug('hoa-don-dien-tu', ['include_stale' => true]);
        checkCondition(
            $errors,
            ($wikiGet['slug'] ?? '') === 'hoa-don-dien-tu' && !empty($wikiGet['page_id']),
            'getWikiTopicBySlug assertion failed'
        );

        // 11. verifyCitation
        $ver = $client->verifyCitation([
            'claim_text' => 'Hóa đơn điện tử từ máy tính tiền',
            'cited_doc_number' => '123/2020/ND-CP',
            'cited_article' => 'Điều 10',
            'as_of_date' => '2025-12-31',
        ]);
        checkCondition(
            $errors,
            ($ver['verdict'] ?? '') === 'supported' &&
                ($ver['citation_exists'] ?? false) === true &&
                ($ver['effective_on_date'] ?? false) === true,
            'verifyCitation assertion failed'
        );

        // 12. checkObligations
        $obl = $client->checkObligations([
            'entity_profile' => [
                'entity_type' => 'sme',
                'tax_method' => 'deduction',
            ],
            'period_ym' => '2026-07',
        ]);
        checkCondition(
            $errors,
            ($obl['period_ym'] ?? '') === '2026-07' &&
                count($obl['obligations'] ?? []) === 1 &&
                ($obl['obligations'][0]['status'] ?? '') === 'human_approved',
            'checkObligations assertion failed'
        );

        // 13. subscribeChanges
        $sub = $client->subscribeChanges([
            'domains' => ['tax'],
            'doc_uris' => ['vn/nd/2020/123-nd-cp'],
            'webhook_url' => 'https://example.com/hook',
        ]);
        checkCondition(
            $errors,
            !empty($sub['subscription_id']) &&
                ($sub['webhook_url_host'] ?? '') === 'example.com' &&
                !empty($sub['signing_secret_once']),
            'subscribeChanges assertion failed'
        );

        // 14. listWatchSubscriptions
        $subs = $client->listWatchSubscriptions();
        checkCondition(
            $errors,
            count($subs['subscriptions'] ?? []) === 1 &&
                ($subs['subscriptions'][0]['webhook_url_host'] ?? '') === 'example.com',
            'listWatchSubscriptions assertion failed'
        );

        // 15. deleteWatchSubscription
        $delSub = $client->deleteWatchSubscription('01950000-0000-7000-8000-000000000010');
        checkCondition($errors, ($delSub['deleted'] ?? false) === true, 'deleteWatchSubscription assertion failed');

        // 16. submitFeedback
        $fb = $client->submitFeedback([
            'category' => 'text_error',
            'summary' => 'Clause 2 wording differs from official gazette PDF.',
            'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
            'practitioner_role' => 'accountant',
        ]);
        checkCondition(
            $errors,
            !empty($fb['ticketId']) &&
                ($fb['status'] ?? '') === 'queued_for_review' &&
                ($fb['previewMode'] ?? true) === false,
            'submitFeedback assertion failed'
        );

        // 17. listAnnotations
        $anns = $client->listAnnotations();
        checkCondition(
            $errors,
            count($anns) === 1 &&
                ($anns[0]['kind'] ?? '') === 'bookmark' &&
                ($anns[0]['nodeUri'] ?? '') === 'vn/nd/2020/123-nd-cp/art-10',
            'listAnnotations assertion failed'
        );

        // 18. createAnnotation
        $ann = $client->createAnnotation([
            'kind' => 'bookmark',
            'node_uri' => 'vn/nd/2020/123-nd-cp/art-10',
            'title' => 'E-invoice',
            'note_body' => 'Key provision',
        ]);
        checkCondition(
            $errors,
            !empty($ann['id']) &&
                ($ann['title'] ?? '') === 'E-invoice' &&
                ($ann['noteBody'] ?? '') === 'Key provision',
            'createAnnotation assertion failed'
        );

        // 19. deleteAnnotation
        $delAnn = $client->deleteAnnotation('01950000-0000-7000-8000-000000000020');
        checkCondition($errors, ($delAnn['deleted'] ?? false) === true, 'deleteAnnotation assertion failed');

        if ($enableBusinessRisk) {
            verifyTaxCode($errors);

            // 20. getEntitlements
            $ent = $client->getEntitlements();
            checkCondition($errors, !empty($ent['tier']) && !empty($ent['watchlist_plan']), 'getEntitlements assertion failed');

            // 21. checkBusinessRisk (strictly POST JSON body, never query string)
            $risk = $client->checkBusinessRisk([
                'tax_code' => '0101234567',
                'include_industries' => true,
            ]);
            checkCondition($errors, ($risk['tax_code'] ?? '') === '0101234567' && !empty($risk['overall_status']), 'checkBusinessRisk assertion failed');

            // 22. checkInvoiceVendorRisk
            $inv = $client->checkInvoiceVendorRisk([
                'tax_code' => '0101234567',
                'invoice_date' => '2026-01-15',
                'invoice_amount_vnd' => 25_000_000,
                'invoice_type' => 'vat_einvoice',
            ]);
            checkCondition($errors, ($inv['tax_code'] ?? '') === '0101234567' && !empty($inv['temporal_verdict']), 'checkInvoiceVendorRisk assertion failed');

            // 23. listMstWatchlist
            $wl = $client->listMstWatchlist(['limit' => 20, 'offset' => 0]);
            checkCondition($errors, isset($wl['items']) && is_array($wl['items']), 'listMstWatchlist assertion failed');

            // 24. addMstWatchlist
            $wlAdd = $client->addMstWatchlist([
                'items' => [
                    ['tax_code' => '0101234567', 'label' => 'Vendor A'],
                ],
            ]);
            checkCondition($errors, !empty($wlAdd['subscription_id']) && isset($wlAdd['added']), 'addMstWatchlist assertion failed');

            // 25. deleteMstWatchlistItem
            $wlDel = $client->deleteMstWatchlistItem('01950000-0000-7000-8000-000000000040');
            checkCondition($errors, ($wlDel['deleted'] ?? false) === true, 'deleteMstWatchlistItem assertion failed');

            // 26. createBusinessRiskCorrection
            $corr = $client->createBusinessRiskCorrection([
                'tax_code' => '0101234567',
                'evidence_note' => 'Reinstated per official tax authority notice.',
            ]);
            checkCondition($errors, !empty($corr['request_id']) && !empty($corr['status']), 'createBusinessRiskCorrection assertion failed');
        }

        if ($enableRegulatoryImpact) {
            // 27. assessRegulatoryImpact
            $impact = $client->assessRegulatoryImpact([
                'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
                'date_a' => '2025-01-01',
                'date_b' => '2026-07-01',
                'entity_profile' => [
                    'entity_type' => 'sme',
                    'tax_method' => 'deduction',
                ],
                'domains' => ['tax', 'einvoice'],
            ]);
            checkCondition(
                $errors,
                ($impact['target_uri'] ?? '') === 'vn/nd/2020/123-nd-cp/art-10/cl-2' &&
                    ($impact['human_review_required'] ?? false) === true &&
                    in_array($impact['impact_level'] ?? '', Constants::REGULATORY_IMPACT_LEVELS, true),
                'assessRegulatoryImpact assertion failed'
            );
            if (array_key_exists('impact_basis', $impact) && $impact['impact_basis'] !== null) {
                checkCondition(
                    $errors,
                    is_string($impact['impact_basis']) && in_array($impact['impact_basis'], Constants::REGULATORY_IMPACT_BASES, true),
                    sprintf('assessRegulatoryImpact invalid impact_basis: %s', json_encode($impact['impact_basis']))
                );
            }
            $diffSummary = is_array($impact['diff_summary'] ?? null) ? $impact['diff_summary'] : [];
            if (array_key_exists('operative_amending_acts', $diffSummary) && $diffSummary['operative_amending_acts'] !== null) {
                checkCondition(
                    $errors,
                    is_array($diffSummary['operative_amending_acts']),
                    'assessRegulatoryImpact operative_amending_acts must be an array'
                );
                if (is_array($diffSummary['operative_amending_acts'])) {
                    foreach ($diffSummary['operative_amending_acts'] as $idx => $act) {
                        checkCondition(
                            $errors,
                            is_array($act) &&
                                is_string($act['doc_uri'] ?? null) && $act['doc_uri'] !== '' &&
                                is_string($act['relation_type'] ?? null) && $act['relation_type'] !== '' &&
                                is_array($act['affected_node_uris'] ?? null),
                            sprintf('assessRegulatoryImpact operative_amending_acts[%d] missing required fields', $idx)
                        );
                    }
                }
            }
            if (isset($diffSummary['consolidated_source_doc_uri']) && is_string($diffSummary['consolidated_source_doc_uri']) && $diffSummary['consolidated_source_doc_uri'] !== '') {
                checkCondition(
                    $errors,
                    Uri::isValidCanonicalUri($diffSummary['consolidated_source_doc_uri']),
                    sprintf('assessRegulatoryImpact invalid consolidated_source_doc_uri: %s', $diffSummary['consolidated_source_doc_uri'])
                );
            }
        }
        if ($enableCaseLaw) {
            checkCondition($errors, Uri::isValidCaseLawSlug('an-le-so-01-2016-al') === true, 'Uri::isValidCaseLawSlug valid slug failed');
            checkCondition($errors, Uri::isValidCaseLawSlug('Invalid_Slug') === false, 'Uri::isValidCaseLawSlug invalid slug should fail');

            $caseLawSearch = $client->searchCaseLawPrecedents([
                'domain' => 'dan-su',
                'status' => 'active',
                'year' => 2016,
                'page' => 1,
                'limit' => 10,
            ]);
            checkCondition(
                $errors,
                isset($caseLawSearch['items'], $caseLawSearch['total'], $caseLawSearch['page'], $caseLawSearch['limit']) &&
                    is_array($caseLawSearch['items']) &&
                    is_int($caseLawSearch['total']) && $caseLawSearch['total'] >= 0,
                'searchCaseLawPrecedents response shape mismatch'
            );
            foreach (($caseLawSearch['items'] ?? []) as $idx => $item) {
                if (is_array($item)) {
                    checkCondition(
                        $errors,
                        is_string($item['slug'] ?? null) && Uri::isValidCaseLawSlug($item['slug']),
                        sprintf('searchCaseLawPrecedents items[%d] invalid slug', $idx)
                    );
                    checkCondition(
                        $errors,
                        is_string($item['source_url'] ?? null) && str_starts_with($item['source_url'], Constants::ANLE_SOURCE_URL_PREFIX),
                        sprintf('searchCaseLawPrecedents items[%d] invalid source_url prefix', $idx)
                    );
                }
            }

            $caseLawDetail = $client->getCaseLawPrecedent('an-le-so-01-2016-al');
            checkCondition(
                $errors,
                is_string($caseLawDetail['slug'] ?? null) &&
                    Uri::isValidCaseLawSlug($caseLawDetail['slug']) &&
                    is_string($caseLawDetail['source_url'] ?? null) &&
                    str_starts_with($caseLawDetail['source_url'], Constants::ANLE_SOURCE_URL_PREFIX),
                'getCaseLawPrecedent response shape mismatch'
            );
        }
        if ($enableTemplates) {
            checkCondition($errors, Uri::isValidTemplateId('proc:1.000123-mau-01') === true, 'Uri::isValidTemplateId valid proc id failed');
            checkCondition($errors, Uri::isValidTemplateId('bad:123') === false, 'Uri::isValidTemplateId invalid id should fail');
            checkCondition($errors, Uri::sanitizeOfficialGovDownloadUrl('https://dichvucong.gov.vn/files/mau-01.docx') !== null, 'Uri::sanitizeOfficialGovDownloadUrl valid gov.vn failed');
            checkCondition($errors, Uri::sanitizeOfficialGovDownloadUrl('https://evil.com/files/mau-01.docx') === null, 'Uri::sanitizeOfficialGovDownloadUrl non-gov host should fail');

            $tplList = $client->listTemplates([
                'source_type' => 'procedure',
                'status' => 'valid',
                'page' => 1,
                'limit' => 10,
            ]);
            checkCondition(
                $errors,
                isset($tplList['items'], $tplList['pagination']) &&
                    is_array($tplList['items']) &&
                    is_array($tplList['pagination']),
                'listTemplates response shape mismatch'
            );
            foreach (($tplList['items'] ?? []) as $idx => $item) {
                if (is_array($item)) {
                    checkCondition(
                        $errors,
                        is_string($item['id'] ?? null) && Uri::isValidTemplateId($item['id']),
                        sprintf('listTemplates items[%d] invalid id', $idx)
                    );
                    if (isset($item['download_url']) && is_string($item['download_url']) && $item['download_url'] !== '') {
                        checkCondition(
                            $errors,
                            Uri::sanitizeOfficialGovDownloadUrl($item['download_url']) !== null,
                            sprintf('listTemplates items[%d] invalid download_url', $idx)
                        );
                    }
                }
            }

            $tplDetail = $client->getTemplateById('proc:1.000123-mau-01', ['as_of_date' => '2026-12-20']);
            checkCondition(
                $errors,
                is_string($tplDetail['id'] ?? null) && Uri::isValidTemplateId($tplDetail['id']),
                'getTemplateById response shape mismatch'
            );
        }
        if ($enableCuratedDocx) {
            checkCondition($errors, Uri::isValidCuratedTemplateId('curated:hdld-khong-xac-dinh-thoi-han') === true, 'Uri::isValidCuratedTemplateId valid id failed');
            checkCondition($errors, Uri::isValidCuratedTemplateId('proc:1.000123-mau-01') === false, 'Uri::isValidCuratedTemplateId proc id should fail');
            checkCondition($errors, Uri::isValidTemplateId('curated:hdld-khong-xac-dinh-thoi-han') === true, 'Uri::isValidTemplateId valid curated id failed');
            checkCondition($errors, Uri::isValidDocxDownloadPath('/v1/law/templates/curated:hdld-khong-xac-dinh-thoi-han/docx') === true, 'Uri::isValidDocxDownloadPath valid path failed');
            checkCondition($errors, Uri::isValidDocxDownloadPath('/v1/law/templates/proc:1.000123-mau-01/docx') === false, 'Uri::isValidDocxDownloadPath proc path should fail');

            $docx = $client->downloadTemplateDocx('curated:hdld-khong-xac-dinh-thoi-han');
            checkCondition(
                $errors,
                is_string($docx['data'] ?? null) &&
                    strlen($docx['data']) >= 4 &&
                    str_starts_with($docx['data'], "PK\x03\x04") &&
                    str_contains(strtolower((string) ($docx['content_type'] ?? '')), 'wordprocessingml.document'),
                'downloadTemplateDocx response shape or PKZIP signature mismatch'
            );
        }
        if ($enableCatalogQuery) {
            checkCondition($errors, Constants::CATALOG_QUERY_MAX_LENGTH === 160, 'CATALOG_QUERY_MAX_LENGTH must be 160');

            $rejectedOverLength = false;
            try {
                $client->browseCatalog(['q' => str_repeat('đ', Constants::CATALOG_QUERY_MAX_LENGTH + 1)]);
            } catch (\InvalidArgumentException) {
                $rejectedOverLength = true;
            }
            checkCondition($errors, $rejectedOverLength, 'browseCatalog expected InvalidArgumentException for q > 160 chars');

            $rejectedNonString = false;
            try {
                $client->browseCatalog(['q' => 123]);
            } catch (\InvalidArgumentException) {
                $rejectedNonString = true;
            }
            checkCondition($errors, $rejectedNonString, 'browseCatalog expected InvalidArgumentException for non-string q');

            $catQ = $client->browseCatalog([
                'q' => '  hóa đơn điện tử  ',
                'domain' => 'tax',
                'page' => 1,
                'limit' => 20,
            ]);
            checkCondition(
                $errors,
                isset($catQ['items']) && is_array($catQ['items']) &&
                    (!array_key_exists('degraded', $catQ) || is_bool($catQ['degraded'])),
                'browseCatalog(q) response shape mismatch'
            );
        }
        if ($enableHsTariff) {
            checkCondition($errors, Uri::normalizeHsCodeInput(' 8471.30.20 ') === '84713020', 'Uri::normalizeHsCodeInput valid failed');
            checkCondition($errors, Uri::normalizeHsCodeInput('../8471') === null, 'Uri::normalizeHsCodeInput traversal should fail');
            checkCondition($errors, Uri::isValidHsCode('84713020') === true, 'Uri::isValidHsCode valid failed');
            checkCondition($errors, Uri::isValidHsChapter('84') === true, 'Uri::isValidHsChapter valid failed');
            checkCondition($errors, Uri::isHsFtaRegime('EVFTA') === true, 'Uri::isHsFtaRegime(EVFTA) should be true');
            checkCondition($errors, Uri::isHsFtaRegime('MFN') === false, 'Uri::isHsFtaRegime(MFN) should be false');
            checkCondition($errors, Uri::isSafeHsSourceUrl('https://customs.gov.vn/bieu-thue/2026') === true, 'Uri::isSafeHsSourceUrl valid https failed');
            checkCondition($errors, Uri::isSafeHsSourceUrl('http://customs.gov.vn/bieu-thue/2026') === false, 'Uri::isSafeHsSourceUrl http should fail');
            checkCondition($errors, Uri::isSafeHsSourceUrl('javascript:alert(1)') === false, 'Uri::isSafeHsSourceUrl javascript should fail');
            checkCondition($errors, Uri::isSafeHsSourceUrl('https://user:pass@customs.gov.vn/') === false, 'Uri::isSafeHsSourceUrl credentials should fail');

            $hsSearch = $client->searchHsCodes([
                'q' => 'máy vi tính',
                'chapter' => '84',
                'level' => 8,
                'regime' => 'EVFTA',
                'as_of' => '2026-12-21',
                'page' => 1,
                'limit' => 10,
            ]);
            checkCondition(
                $errors,
                isset($hsSearch['items']) && is_array($hsSearch['items']) && isset($hsSearch['page'], $hsSearch['limit']),
                'searchHsCodes response shape mismatch'
            );

            $hsDetail = $client->getHsCodeDetail('8471.30.20', [
                'regime' => 'EVFTA',
                'as_of' => '2026-12-21',
            ]);
            checkCondition(
                $errors,
                is_string($hsDetail['code'] ?? null) && Uri::isValidHsCode($hsDetail['code']),
                'getHsCodeDetail response shape mismatch'
            );

            $hsCalc = $client->calculateHsTariff([
                'hs_code' => '8471.30.20',
                'cif_value' => 10000,
                'currency' => 'USD',
                'exchange_rate_vnd' => 25400,
                'regime' => 'EVFTA',
                'as_of' => '2026-12-21',
            ]);
            checkCondition(
                $errors,
                is_string($hsCalc['hs_code'] ?? null) && Uri::isValidHsCode($hsCalc['hs_code']) && isset($hsCalc['landed_cost_vnd']),
                'calculateHsTariff response shape mismatch'
            );
        }
        if ($enableProcedures) {
            checkCondition($errors, Uri::isValidProcedureCodeOrSlug('1.002044') === true, 'Uri::isValidProcedureCodeOrSlug valid code failed');
            checkCondition($errors, Uri::isValidProcedureCodeOrSlug('1-002044-dang-ky-su-dung-hoa-don-dien-tu') === true, 'Uri::isValidProcedureCodeOrSlug valid slug failed');
            checkCondition($errors, Uri::isValidProcedureCodeOrSlug('') === false, 'Uri::isValidProcedureCodeOrSlug empty should fail');
            checkCondition($errors, Uri::isValidProcedureCodeOrSlug('../admin') === false, 'Uri::isValidProcedureCodeOrSlug traversal should fail');
            checkCondition($errors, Uri::isValidProcedureCodeOrSlug('1..2') === false, 'Uri::isValidProcedureCodeOrSlug double dot should fail');
            checkCondition($errors, Uri::isValidProcedureCodeOrSlug('.leading') === false, 'Uri::isValidProcedureCodeOrSlug leading dot should fail');
            checkCondition($errors, Uri::isValidDvcqgSourceUrl('https://dichvucong.gov.vn/danh-sach-thu-tuc/123') === true, 'Uri::isValidDvcqgSourceUrl valid failed');
            checkCondition($errors, Uri::isValidDvcqgSourceUrl('http://dichvucong.gov.vn/danh-sach-thu-tuc/123') === false, 'Uri::isValidDvcqgSourceUrl http should fail');
            checkCondition($errors, Uri::isValidDvcqgSourceUrl('https://dichvucong.gov.vn.evil.com/123') === false, 'Uri::isValidDvcqgSourceUrl spoofed host should fail');

            $procSearch = $client->searchProcedures([
                'q' => 'hóa đơn điện tử',
                'level' => 'ministry',
                'agency_code' => 'G12',
                'full_process' => true,
                'page' => 1,
                'page_size' => 10,
            ]);
            checkCondition(
                $errors,
                isset($procSearch['items']) && is_array($procSearch['items']) &&
                    count($procSearch['items']) >= 1 &&
                    is_string($procSearch['items'][0]['procedure_code'] ?? null) &&
                    Uri::isValidProcedureCodeOrSlug($procSearch['items'][0]['procedure_code']) &&
                    Uri::isValidDvcqgSourceUrl($procSearch['items'][0]['source_url'] ?? null),
                'searchProcedures response shape mismatch'
            );

            $procDetail = $client->getProcedure('1.002044', [
                'as_of_date' => '2025-07-01',
            ]);
            checkCondition(
                $errors,
                ($procDetail['procedure_code'] ?? '') === '1.002044' &&
                    Uri::isValidDvcqgSourceUrl($procDetail['source_url'] ?? null),
                'getProcedure response shape mismatch'
            );
        }
    } catch (\Throwable $e) {
        $errors[] = 'REST conformance exception: ' . $e->getMessage();
        return [];
    }

    $expectedRoutes = [
        ['GET', '/v1/law/catalog', false],
        ['POST', '/v1/law/search', true],
        ['GET', '/v1/law/article', false],
        ['GET', '/v1/law/as-of', false],
        ['POST', '/v1/law/effectiveness', true],
        ['POST', '/v1/law/compare', true],
        ['POST', '/v1/law/related', true],
        ['POST', '/v1/law/recent-changes', true],
        ['POST', '/v1/law/wiki/topics', true],
        ['GET', '/v1/law/wiki/topics/hoa-don-dien-tu', false],
        ['POST', '/v1/law/citations/verify', true],
        ['POST', '/v1/law/compliance/obligations', true],
        ['POST', '/v1/law/watch/subscriptions', true],
        ['GET', '/v1/law/watch/subscriptions', false],
        ['DELETE', '/v1/law/watch/subscriptions/01950000-0000-7000-8000-000000000010', false],
        ['POST', '/v1/law/feedback', true],
        ['GET', '/v1/law/annotations', false],
        ['POST', '/v1/law/annotations', true],
        ['DELETE', '/v1/law/annotations/01950000-0000-7000-8000-000000000020', false],
    ];
    if ($enableBusinessRisk) {
        $expectedRoutes = array_merge($expectedRoutes, [
            ['GET', '/v1/law/entitlements', false],
            ['POST', '/v1/law/risk/lookup', true],
            ['POST', '/v1/law/risk/invoice-check', true],
            ['GET', '/v1/law/risk/watchlist', false],
            ['POST', '/v1/law/risk/watchlist', true],
            ['DELETE', '/v1/law/risk/watchlist/01950000-0000-7000-8000-000000000040', false],
            ['POST', '/v1/law/risk/corrections', true],
        ]);
    }
    if ($enableRegulatoryImpact) {
        $expectedRoutes[] = ['POST', '/v1/law/compliance/impact', true];
    }
    if ($enableCaseLaw) {
        $expectedRoutes[] = ['GET', '/v1/law/case-law', false];
        $expectedRoutes[] = ['GET', '/v1/law/case-law/an-le-so-01-2016-al', false];
    }
    if ($enableTemplates) {
        $expectedRoutes[] = ['GET', '/v1/law/templates', false];
        $expectedRoutes[] = ['GET', '/v1/law/templates/proc%3A1.000123-mau-01', false];
    }
    if ($enableCuratedDocx) {
        $expectedRoutes[] = ['GET', '/v1/law/templates/curated%3Ahdld-khong-xac-dinh-thoi-han/docx', false];
    }
    $catalogQueryIdx = -1;
    if ($enableCatalogQuery) {
        $catalogQueryIdx = count($expectedRoutes);
        $expectedRoutes[] = ['GET', '/v1/law/catalog', false];
    }
    if ($enableHsTariff) {
        $expectedRoutes[] = ['GET', '/v1/law/hs-codes', false];
        $expectedRoutes[] = ['GET', '/v1/law/hs-codes/84713020', false];
        $expectedRoutes[] = ['POST', '/v1/law/hs-codes/calculate', true];
    }
    if ($enableProcedures) {
        $expectedRoutes[] = ['GET', '/v1/law/procedures', false];
        $expectedRoutes[] = ['GET', '/v1/law/procedures/1.002044', false];
    }

    checkCondition(
        $errors,
        count($captured) === count($expectedRoutes),
        sprintf('Expected %d REST requests, captured %d', count($expectedRoutes), count($captured))
    );

    $routes = [];
    $wantAuth = 'Bearer ' . $apiKey;
    $wantUA = 'dos-law-php/' . Version::SDK_VERSION;

    foreach ($captured as $i => $req) {
        $route = $req['method'] . ' ' . $req['path'];
        $routes[] = $route;
        if (isset($expectedRoutes[$i])) {
            [$expMethod, $expPath, $hasBody] = $expectedRoutes[$i];
            checkCondition(
                $errors,
                $req['method'] === $expMethod && $req['path'] === $expPath,
                sprintf('REST route[%d] = "%s", want "%s %s"', $i, $route, $expMethod, $expPath)
            );
            if ($hasBody) {
                checkCondition(
                    $errors,
                    ($req['headers']['content-type'] ?? '') === 'application/json',
                    sprintf('REST route[%d] (%s) Content-Type mismatch', $i, $route)
                );
            }
        }
        checkCondition($errors, ($req['headers']['authorization'] ?? '') === $wantAuth, sprintf('REST route[%d] Authorization mismatch', $i));
        if (str_ends_with($req['path'], '/docx')) {
            checkCondition(
                $errors,
                str_contains($req['headers']['accept'] ?? '', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
                sprintf('REST route[%d] Accept mismatch for docx', $i)
            );
        } else {
            checkCondition($errors, ($req['headers']['accept'] ?? '') === 'application/json', sprintf('REST route[%d] Accept mismatch', $i));
        }
        checkCondition($errors, ($req['headers']['user-agent'] ?? '') === $wantUA, sprintf('REST route[%d] User-Agent mismatch', $i));
    }

    if (count($captured) >= 10) {
        parse_str($captured[0]['query'], $qCatalog);
        checkCondition(
            $errors,
            ($qCatalog['domain'] ?? '') === 'tax' &&
                ($qCatalog['doc_type'] ?? '') === 'nghi_dinh' &&
                ($qCatalog['province'] ?? '') === 'ho-chi-minh',
            'browseCatalog query mismatch'
        );

        parse_str($captured[2]['query'], $qArticle);
        checkCondition(
            $errors,
            ($qArticle['node_uri'] ?? '') === 'vn/nd/2020/123-nd-cp/art-10/cl-2' &&
                ($qArticle['as_of_date'] ?? '') === '2025-12-31',
            'getArticle query mismatch'
        );

        parse_str($captured[3]['query'], $qAsOf);
        checkCondition(
            $errors,
            ($qAsOf['doc_uri'] ?? '') === 'vn/nd/2020/123-nd-cp' &&
                ($qAsOf['as_of_date'] ?? '') === '2025-12-31' &&
                ($qAsOf['locale'] ?? '') === 'en',
            'getLawAsOf query mismatch'
        );

        parse_str($captured[9]['query'], $qWiki);
        checkCondition(
            $errors,
            ($qWiki['include_stale'] ?? '') === 'true',
            'getWikiTopicBySlug query mismatch'
        );
    }

    if ($enableBusinessRisk && count($captured) >= 26) {
        checkCondition(
            $errors,
            $captured[20]['query'] === '',
            'checkBusinessRisk must never send tax_code in query string'
        );
        parse_str($captured[22]['query'], $qWatchlist);
        checkCondition(
            $errors,
            ($qWatchlist['limit'] ?? '') === '20' && ($qWatchlist['offset'] ?? '') === '0',
            'listMstWatchlist query mismatch'
        );
    }

    if ($enableCatalogQuery && $catalogQueryIdx >= 0 && isset($captured[$catalogQueryIdx])) {
        parse_str($captured[$catalogQueryIdx]['query'], $qSearch);
        checkCondition(
            $errors,
            ($qSearch['q'] ?? '') === 'hóa đơn điện tử',
            'browseCatalog(q) query mismatch'
        );
    }

    return $routes;
}

/**
 * @param list<string> $errors
 * @param list<string> $expectedTools
 * @return list<string>
 */
function verifyMcp(
    array &$errors,
    string $endpoint,
    string $apiKey,
    array $expectedTools,
    bool $enableBusinessRisk = false,
    bool $enableRegulatoryImpact = false,
    bool $enableCaseLaw = false,
    bool $enableTemplates = false,
    bool $enableHsTariff = false,
    bool $enableProcedures = false,
): array
{
    try {
        requireLoopbackEndpoint($endpoint, 'MCP');
    } catch (\Throwable $e) {
        $errors[] = $e->getMessage();
        return [];
    }

    $captured = [];
    $recordingTransport = static function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$captured, $apiKey): array {
        $captured[] = [
            'method' => $method,
            'headers' => DosLawClient::normalizeHeaders($headers),
        ];

        return DosLawClient::sendHttpRequest($method, $url, $headers, $body, $timeout, [$apiKey]);
    };

    $called = [];
    try {
        $mcp = new DosLawMcpClient(
            apiKey: $apiKey,
            endpoint: $endpoint,
            timeoutSeconds: 15.0,
            maxRetries: 0,
            transport: $recordingTransport,
        );

        $initRes = $mcp->initialize();
        checkCondition(
            $errors,
            ($initRes['protocolVersion'] ?? '') === Version::MCP_PROTOCOL_VERSION,
            'MCP initialize protocolVersion mismatch'
        );
        checkCondition(
            $errors,
            $mcp->getSessionId() === 'mock-sess-2026',
            sprintf('MCP sessionId = "%s", want "mock-sess-2026"', (string) $mcp->getSessionId())
        );

        $mcp->ping();

        $toolsRes = $mcp->listTools();
        $tools = $toolsRes['tools'] ?? [];
        checkCondition(
            $errors,
            is_array($tools) && (count($tools) === 11 || count($tools) === 13 || count($tools) === 14 || count($tools) === 16 || count($tools) === 18 || count($tools) === 20 || count($tools) === 22 || count($tools) === 25 || count($tools) === 26),
            sprintf('MCP tools/list expected 11, 13, 14, 16, 18, 20, 22, 25, or 26 tools, got %d', is_array($tools) ? count($tools) : 0)
        );
        $gotNames = is_array($tools)
            ? array_map(static fn (array $t): string => (string) ($t['name'] ?? ''), $tools)
            : [];
        if ($expectedTools !== [] && is_array($tools)) {
            checkCondition($errors, $gotNames === array_values($expectedTools), 'MCP tools/list names diverged');
        }
        $hasBusinessRisk = $enableBusinessRisk || in_array('check_business_risk', $gotNames, true);
        $hasRegulatoryImpact = $enableRegulatoryImpact || in_array('assess_regulatory_impact', $gotNames, true);
        $hasCaseLaw = $enableCaseLaw || in_array('search_precedents', $gotNames, true);
        $hasTemplates = $enableTemplates || in_array('search_templates', $gotNames, true);
        $hasHsTariff = $enableHsTariff || in_array('search_hs_codes', $gotNames, true);
        $hasProcedures = $enableProcedures || in_array('search_procedures', $gotNames, true);
        if ($enableCaseLaw) {
            checkCondition(
                $errors,
                in_array('search_precedents', $gotNames, true) && in_array('get_precedent', $gotNames, true),
                'MCP tools/list missing Case Law tools when enableCaseLaw=true'
            );
        }
        if ($enableTemplates) {
            checkCondition(
                $errors,
                in_array('search_templates', $gotNames, true) && in_array('get_template', $gotNames, true),
                'MCP tools/list missing Templates tools when enableTemplates=true'
            );
        }
        if ($enableHsTariff) {
            checkCondition(
                $errors,
                in_array('search_hs_codes', $gotNames, true) && in_array('get_hs_tariff', $gotNames, true),
                'MCP tools/list missing HS Tariff tools when enableHsTariff=true'
            );
        }
        if ($enableProcedures) {
            checkCondition(
                $errors,
                in_array('search_procedures', $gotNames, true) && in_array('get_procedure', $gotNames, true),
                'MCP tools/list missing Procedures tools when enableProcedures=true'
            );
        }

        $assertToolResult = static function (string $label, string $expectedTool, array $res) use (&$errors): bool {
            $sc = $res['structuredContent'] ?? null;
            if (!is_array($sc)) {
                $errors[] = sprintf('MCP tool %s missing structuredContent', $label);
                return false;
            }
            $ok = !($res['isError'] ?? false) &&
                ($sc['ok'] ?? false) === true &&
                ($sc['tool'] ?? '') === $expectedTool &&
                ($sc['session'] ?? '') === 'seen';
            checkCondition($errors, $ok, sprintf('MCP tool %s unexpected structuredContent', $label));
            return $ok;
        };

        $rawRes = $mcp->callTool('search_laws', ['query' => 'hóa đơn điện tử']);
        $assertToolResult('callTool(search_laws)', 'search_laws', $rawRes);

        $toolCalls = [
            ['search_laws', fn (): array => $mcp->searchLaws(['query' => 'hóa đơn điện tử'])],
            ['get_article', fn (): array => $mcp->getArticle(['node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2'])],
            ['get_law_as_of', fn (): array => $mcp->getLawAsOf(['doc_uri' => 'vn/nd/2020/123-nd-cp', 'as_of_date' => '2025-12-31'])],
            ['check_effectiveness', fn (): array => $mcp->checkEffectiveness(['doc_uri_or_node_uri' => 'vn/nd/2020/123-nd-cp', 'as_of_date' => '2025-12-31'])],
            ['compare_versions', fn (): array => $mcp->compareVersions(['node_uri' => 'vn/nd/2020/123-nd-cp/art-10', 'date_a' => '2025-01-01', 'date_b' => '2026-07-01'])],
            ['get_related_laws', fn (): array => $mcp->getRelatedLaws(['doc_uri' => 'vn/nd/2020/123-nd-cp', 'depth' => 2])],
            ['get_recent_changes', fn (): array => $mcp->getRecentChanges(['since_date' => '2026-01-01'])],
            ['get_wiki_topic', fn (): array => $mcp->getWikiTopic(['slug_or_query' => 'hoa-don-dien-tu'])],
            ['verify_citation', fn (): array => $mcp->verifyCitation(['claim_text' => 'claim', 'cited_doc_number' => '123/2020/ND-CP'])],
            ['check_obligations', fn (): array => $mcp->checkObligations(['entity_profile' => ['entity_type' => 'sme'], 'period_ym' => '2026-07'])],
            ['subscribe_changes', fn (): array => $mcp->subscribeChanges(['domains' => ['tax'], 'webhook_url' => 'https://example.com/hook'])],
        ];
        if ($hasBusinessRisk) {
            verifyTaxCode($errors);
            $toolCalls[] = ['check_business_risk', fn (): array => $mcp->checkBusinessRisk(['tax_code' => '0101234567'])];
            $toolCalls[] = ['check_invoice_vendor_risk', fn (): array => $mcp->checkInvoiceVendorRisk(['tax_code' => '0101234567', 'invoice_date' => '2026-01-15'])];
        }
        if ($hasRegulatoryImpact) {
            $toolCalls[] = [
                'assess_regulatory_impact',
                fn (): array => $mcp->assessRegulatoryImpact([
                    'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
                    'date_a' => '2025-01-01',
                    'date_b' => '2026-07-01',
                    'entity_profile' => ['entity_type' => 'sme', 'tax_method' => 'deduction'],
                    'domains' => ['tax'],
                ]),
            ];
        }
        if ($hasCaseLaw) {
            $toolCalls[] = [
                'search_precedents',
                fn (): array => $mcp->searchPrecedents([
                    'domain' => 'dan-su',
                    'status' => 'active',
                    'year' => 2016,
                    'page' => 1,
                    'limit' => 10,
                ]),
            ];
            $toolCalls[] = [
                'get_precedent',
                fn (): array => $mcp->getPrecedent([
                    'slug' => 'an-le-so-01-2016-al',
                ]),
            ];
        }
        if ($hasTemplates) {
            $toolCalls[] = [
                'search_templates',
                fn (): array => $mcp->searchTemplates([
                    'source_type' => 'procedure',
                    'status' => 'valid',
                    'page' => 1,
                    'limit' => 10,
                ]),
            ];
            $toolCalls[] = [
                'get_template',
                fn (): array => $mcp->getTemplate([
                    'id' => 'proc:1.000123-mau-01',
                    'as_of_date' => '2026-12-20',
                ]),
            ];
        }
        if ($hasHsTariff) {
            $toolCalls[] = [
                'search_hs_codes',
                fn (): array => $mcp->searchHsCodes([
                    'q' => 'máy vi tính',
                    'chapter' => '84',
                    'level' => 8,
                    'regime' => 'EVFTA',
                    'as_of' => '2026-12-21',
                    'page' => 1,
                    'limit' => 10,
                ]),
            ];
            $toolCalls[] = [
                'get_hs_tariff',
                fn (): array => $mcp->getHsTariff([
                    'code' => '8471.30.20',
                    'regime' => 'EVFTA',
                    'as_of' => '2026-12-21',
                ]),
            ];
        }
        if ($hasProcedures) {
            $toolCalls[] = [
                'search_procedures',
                fn (): array => $mcp->searchProcedures([
                    'q' => 'hóa đơn điện tử',
                    'level' => 'ministry',
                    'agency_code' => 'G12',
                    'full_process' => true,
                    'page' => 1,
                    'page_size' => 10,
                ]),
            ];
            $toolCalls[] = [
                'get_procedure',
                fn (): array => $mcp->getProcedure([
                    'code_or_slug' => '1.002044',
                    'as_of_date' => '2025-07-01',
                ]),
            ];
        }

        foreach ($toolCalls as [$toolName, $fn]) {
            $res = $fn();
            if ($assertToolResult($toolName, $toolName, $res)) {
                $called[] = $toolName;
            }
        }
    } catch (\Throwable $e) {
        $errors[] = 'MCP conformance exception: ' . $e->getMessage();
        return [];
    }

    $expectedRequestCount = 5 + count($toolCalls);
    checkCondition(
        $errors,
        count($captured) === $expectedRequestCount,
        sprintf('Expected %d MCP HTTP requests, captured %d', $expectedRequestCount, count($captured))
    );
    $wantAuth = 'Bearer ' . $apiKey;
    $wantUA = 'dos-law-php/' . Version::SDK_VERSION;

    foreach ($captured as $i => $req) {
        checkCondition($errors, $req['method'] === 'POST', sprintf('MCP request[%d] method mismatch', $i));
        checkCondition($errors, ($req['headers']['authorization'] ?? '') === $wantAuth, sprintf('MCP request[%d] Authorization mismatch', $i));
        checkCondition($errors, ($req['headers']['accept'] ?? '') === 'application/json, text/event-stream', sprintf('MCP request[%d] Accept mismatch', $i));
        checkCondition($errors, ($req['headers']['content-type'] ?? '') === 'application/json', sprintf('MCP request[%d] Content-Type mismatch', $i));
        checkCondition($errors, ($req['headers']['user-agent'] ?? '') === $wantUA, sprintf('MCP request[%d] User-Agent mismatch', $i));
        checkCondition($errors, ($req['headers']['mcp-protocol-version'] ?? '') === Version::MCP_PROTOCOL_VERSION, sprintf('MCP request[%d] MCP-Protocol-Version mismatch', $i));
        if ($i > 0) {
            checkCondition(
                $errors,
                ($req['headers']['mcp-session-id'] ?? '') === 'mock-sess-2026',
                sprintf('MCP request[%d] missing Mcp-Session-Id=mock-sess-2026', $i)
            );
        }
    }

    return $called;
}

// Main execution
try {
    $cli = parseCliArgs($argv);
    $modes = parseModes($cli['mode']);
    $cfg = readConformanceInput($cli['input']);
} catch (\Throwable $e) {
    fwrite(STDOUT, json_encode([
        'ok' => false,
        'uriChecked' => 0,
        'errors' => [LawApiException::sanitizeString($e->getMessage())],
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");
    exit(1);
}

$errors = [];
$out = [
    'ok' => true,
    'uriChecked' => 0,
];
$executed = 0;
$enableBusinessRisk = !empty($cfg['enableBusinessRisk']);
$enableRegulatoryImpact = !empty($cfg['enableRegulatoryImpact']);
$enableCaseLaw = !empty($cfg['enableCaseLaw']);
$enableTemplates = !empty($cfg['enableTemplates']);
$enableCuratedDocx = !empty($cfg['enableCuratedDocx']);
$enableCatalogQuery = !empty($cfg['enableCatalogQuery']);
$enableHsTariff = !empty($cfg['enableHsTariff']);
$enableProcedures = !empty($cfg['enableProcedures']);

if (!empty($modes['all']) || !empty($modes['constants'])) {
    if (isset($cfg['constants']) && is_array($cfg['constants'])) {
        $executed++;
        verifyConstants($errors, $cfg['constants']);
        if ($enableBusinessRisk) {
            verifyTaxCode($errors);
        }
    } elseif (empty($modes['all'])) {
        $errors[] = 'constants mode requested without constants input';
    }
}

if (!empty($modes['all']) || !empty($modes['uri'])) {
    if (isset($cfg['uriVectors']) && is_array($cfg['uriVectors']) && $cfg['uriVectors'] !== []) {
        $executed++;
        $out['uriChecked'] = verifyUris($errors, $cfg['uriVectors']);
    } elseif (empty($modes['all'])) {
        $errors[] = 'uri mode requested without uriVectors input';
    }
}

if (!empty($modes['all']) || !empty($modes['hmac'])) {
    if (isset($cfg['hmacVectors']) && is_array($cfg['hmacVectors']) && $cfg['hmacVectors'] !== []) {
        $executed++;
        $webhookEvents = isset($cfg['webhookEvents']) && is_array($cfg['webhookEvents']) ? $cfg['webhookEvents'] : [];
        $out['hmacResults'] = verifyHmac($errors, $cfg['hmacVectors'], $webhookEvents);
    } elseif (empty($modes['all'])) {
        $errors[] = 'hmac mode requested without hmacVectors input';
    }
}

if (!empty($modes['all']) || !empty($modes['rest'])) {
    if (!empty($cfg['restBaseUrl'])) {
        $executed++;
        $out['restRoutes'] = verifyRest($errors, (string) $cfg['restBaseUrl'], (string) ($cfg['restApiKey'] ?? ''), $enableBusinessRisk, $enableRegulatoryImpact, $enableCaseLaw, $enableTemplates, $enableCuratedDocx, $enableCatalogQuery, $enableHsTariff, $enableProcedures);
    } elseif (empty($modes['all'])) {
        $errors[] = 'rest mode requested without restBaseUrl input';
    }
}

if (!empty($modes['all']) || !empty($modes['mcp'])) {
    if (!empty($cfg['mcpEndpoint'])) {
        $executed++;
        $expectedMcpTools = isset($cfg['expectedMcpTools']) && is_array($cfg['expectedMcpTools'])
            ? array_values($cfg['expectedMcpTools'])
            : [];
        $out['mcpTools'] = verifyMcp($errors, (string) $cfg['mcpEndpoint'], (string) ($cfg['mcpApiKey'] ?? ''), $expectedMcpTools, $enableBusinessRisk, $enableRegulatoryImpact, $enableCaseLaw, $enableTemplates, $enableHsTariff, $enableProcedures);
    } elseif (empty($modes['all'])) {
        $errors[] = 'mcp mode requested without mcpEndpoint input';
    }
}

if ($executed === 0) {
    $errors[] = 'no conformance suites executed (check --mode and JSON input)';
}

$out['ok'] = ($errors === []);
if ($errors !== []) {
    $out['errors'] = $errors;
}

fwrite(STDOUT, json_encode($out, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n");
exit($out['ok'] ? 0 : 1);
