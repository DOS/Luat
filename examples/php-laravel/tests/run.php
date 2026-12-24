<?php

declare(strict_types=1);

/**
 * Zero-dependency offline unit + loopback HTTP test suite for the
 * DOS Legal PHP 8.2+ Laravel 11 / Symfony 7 enterprise starter.
 *
 * Run: php examples/php-laravel/tests/run.php
 */

error_reporting(E_ALL);
set_error_handler(static function (int $severity, string $message, string $file, int $line): bool {
    if ((error_reporting() & $severity) === 0) {
        return false;
    }
    throw new \ErrorException($message, 0, $severity, $file, $line);
});

require_once __DIR__ . '/../../../sdks/php/src/Autoload.php';
require_once __DIR__ . '/../src/DeliveryIdStore.php';
require_once __DIR__ . '/../src/DosLawWebhookMiddleware.php';
require_once __DIR__ . '/../src/LegalComplianceGuard.php';

use Dos\Law\Constants;
use Dos\Law\DosLawClient;
use Dos\Law\Examples\Laravel\DeliveryIdStore;
use Dos\Law\Examples\Laravel\DosLawWebhookMiddleware;
use Dos\Law\Examples\Laravel\LegalComplianceGuard;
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
// 1. SDK Version Parity & DeliveryIdStore Tests
// =========================================================================
runTest('DeliveryIdStore enforces TTL eviction, case-insensitive dedup, and bounded capacity', static function (): void {
    assertSame('0.44.0', Version::SDK_VERSION, 'SDK version matches 0.44.0');

    assertThrows(\InvalidArgumentException::class, static fn () => new DeliveryIdStore(0, 10), 'ttlSeconds < 1 rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => new DeliveryIdStore(60, 0), 'maxEntries < 1 rejected');

    $now = 1_700_000_000;
    $store = new DeliveryIdStore(ttlSeconds: 300, maxEntries: 3, clock: static function () use (&$now): int {
        return $now;
    });

    assertThrows(\InvalidArgumentException::class, static fn () => $store->remember('   '), 'blank deliveryId rejected');

    $id1 = '01950000-0000-7000-8000-000000000001';
    assertSame(true, $store->remember($id1), 'first remember returns true');
    assertSame(false, $store->remember($id1), 'duplicate remember returns false');
    assertSame(false, $store->remember(strtoupper($id1)), 'uppercase UUID variant treated as duplicate');
    assertSame(true, $store->isDuplicate($id1), 'isDuplicate returns true');
    assertSame(1, $store->count(), 'count is 1');

    // Fill to capacity (maxEntries=3), then insert 4th -> evicts oldest ($id1)
    $id2 = '01950000-0000-7000-8000-000000000002';
    $id3 = '01950000-0000-7000-8000-000000000003';
    $id4 = '01950000-0000-7000-8000-000000000004';
    assertSame(true, $store->remember($id2), 'insert id2');
    assertSame(true, $store->remember($id3), 'insert id3');
    assertSame(3, $store->count(), 'count at capacity');
    assertSame(true, $store->remember($id4), 'insert id4 evicts oldest');
    assertSame(3, $store->count(), 'count stays bounded at maxEntries=3');
    assertSame(false, $store->isDuplicate($id1), 'oldest id1 evicted');
    assertSame(true, $store->isDuplicate($id2), 'id2 retained');
    assertSame(true, $store->isDuplicate($id4), 'id4 retained');

    // forget() removes an entry immediately
    $store->forget($id2);
    assertSame(false, $store->isDuplicate($id2), 'id2 forgotten');
    assertSame(2, $store->count(), 'count is 2 after forget');

    // Advance clock past TTL -> all remaining entries expire and prune
    $now += 300;
    assertSame(2, $store->prune(), 'prune evicts 2 expired entries');
    assertSame(0, $store->count(), 'count is 0 after TTL expiry');
    assertSame(true, $store->remember($id4), 'expired id4 can be remembered again');
});

// =========================================================================
// 2. DosLawWebhookMiddleware Security, Replay, Payload Cap & All Event Types
// =========================================================================
runTest('DosLawWebhookMiddleware verifies golden HMAC vectors, all event types, and fail-closed rejections', static function (): void {
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawWebhookMiddleware('short'), 'short secret rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawWebhookMiddleware('whsec_valid_secret_123456', toleranceSeconds: -1), 'negative tolerance rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawWebhookMiddleware('whsec_valid_secret_123456', maxPayloadBytes: 0), 'zero maxPayloadBytes rejected');
    assertThrows(\InvalidArgumentException::class, static fn () => new DosLawWebhookMiddleware('whsec_valid_secret_123456', new DeliveryIdStore(ttlSeconds: 300), toleranceSeconds: 300), 'TTL < 2*tolerance rejected');

    $secret = 'whsec_enterprise_laravel_secret_2026';
    $store = new DeliveryIdStore(ttlSeconds: 600, maxEntries: 100);
    $handled = [];
    $middleware = new DosLawWebhookMiddleware($secret, $store, 300, 4096);
    $middleware->on('*', static function (array $event, array $meta) use (&$handled): array {
        $handled[] = [$event['event_type'], $meta['deliveryId']];
        return ['queued' => true, 'event_type' => $event['event_type']];
    });

    // __debugInfo redacts secret
    $debugDump = print_r($middleware, true);
    assertTrue(!str_contains($debugDump, $secret), '__debugInfo must redact webhookSecret');

    // Verify golden HMAC conformance vectors
    $goldenVectors = json_decode(
        (string) file_get_contents(__DIR__ . '/../../../tests/conformance/fixtures/hmac-vectors.json'),
        true,
        512,
        JSON_THROW_ON_ERROR
    );
    assertTrue(count($goldenVectors) >= 1, 'at least 1 golden HMAC vector');
    foreach ($goldenVectors as $vec) {
        $vecMiddleware = new DosLawWebhookMiddleware($vec['secret'], new DeliveryIdStore(600, 10));
        $vecHeaders = [
            Webhooks::HEADER_TIMESTAMP => (string) $vec['timestampSec'],
            Webhooks::HEADER_DELIVERY_ID => $vec['deliveryId'],
            Webhooks::HEADER_SIGNATURE => $vec['expectedSignature'],
        ];
        $vecRes = $vecMiddleware->handle($vec['rawBody'], $vecHeaders, $vec['timestampSec'] + 1);
        assertSame(200, $vecRes['status'], 'golden vector accepted by middleware');
    }

    // Exercise all 5 canonical Legal Watch fixture events (includes all 4 core types + legal.obligation.impacted)
    $fixtureEvents = json_decode(
        (string) file_get_contents(__DIR__ . '/../../../tests/conformance/fixtures/webhook-events.valid.json'),
        true,
        512,
        JSON_THROW_ON_ERROR
    );
    // Plus both Business Risk webhook events
    $fixtureEvents[] = [
        'event_type' => 'business.risk.detected',
        'delivery_id' => '01950000-0000-7000-8000-000000000201',
        'occurred_at' => '2026-12-10T03:00:00Z',
        'tax_code' => '0101234567',
        'notice_type' => 'tax_invoice_suspension',
    ];
    $fixtureEvents[] = [
        'event_type' => 'business.status.changed',
        'delivery_id' => '01950000-0000-7000-8000-000000000202',
        'occurred_at' => '2026-12-10T03:05:00Z',
        'tax_code' => '0101234567',
        'tax_status_code' => '03',
    ];

    $now = 1_765_332_000;
    foreach ($fixtureEvents as $idx => $ev) {
        $rawBody = json_encode($ev, JSON_THROW_ON_ERROR);
        $signed = Webhooks::signWebhookPayload($secret, $rawBody, $now, $ev['delivery_id']);

        // Use Laravel/Symfony array header format with mixed case
        $laravelHeaders = [
            'x-dos-legal-timestamp' => [(string) $signed['timestampSec']],
            'X-DOS-LEGAL-DELIVERY-ID' => [$signed['deliveryId']],
            'x-dos-legal-signature' => [$signed['signature']],
        ];

        $res = $middleware->handle($rawBody, $laravelHeaders, $now + 5);
        assertSame(200, $res['status'], 'valid event #' . $idx . ' returns 200');
        assertSame(true, $res['body']['ok'], 'valid event ok=true');
        assertSame($ev['event_type'], $res['body']['event_type'], 'event_type echoed');
        assertSame($ev['delivery_id'], $res['body']['delivery_id'], 'delivery_id echoed');
        assertSame(true, $res['body']['handler_result']['queued'] ?? false, 'handler invoked');
    }
    assertSame(7, count($handled), 'all 7 canonical event types dispatched');

    // Replay of already-processed delivery_id returns 409 DUPLICATE_DELIVERY
    $replayBody = json_encode($fixtureEvents[0], JSON_THROW_ON_ERROR);
    $replaySigned = Webhooks::signWebhookPayload($secret, $replayBody, $now, $fixtureEvents[0]['delivery_id']);
    $replayRes = $middleware->handle($replayBody, $replaySigned['headers'], $now + 10);
    assertSame(409, $replayRes['status'], 'duplicate delivery_id returns 409');
    assertSame('DUPLICATE_DELIVERY', $replayRes['body']['error']['code'] ?? '', 'duplicate code');

    // Tampered body returns 401 WEBHOOK_SIGNATURE_INVALID
    $freshEvent = $fixtureEvents[0];
    $freshEvent['delivery_id'] = '01950000-0000-7000-8000-000000000301';
    $freshBody = json_encode($freshEvent, JSON_THROW_ON_ERROR);
    $freshSigned = Webhooks::signWebhookPayload($secret, $freshBody, $now, $freshEvent['delivery_id']);
    $tamperedRes = $middleware->handle($freshBody . ' ', $freshSigned['headers'], $now + 1);
    assertSame(401, $tamperedRes['status'], 'tampered body returns 401');
    assertSame(Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID, $tamperedRes['body']['error']['code'] ?? '', 'tampered code');

    // Stale timestamp (+301s) and future timestamp (-301s) return 401 WEBHOOK_REPLAY_EXPIRED
    foreach ([$now + 301, $now - 301] as $checkNow) {
        $staleRes = $middleware->handle($freshBody, $freshSigned['headers'], $checkNow);
        assertSame(401, $staleRes['status'], 'stale/future timestamp returns 401');
        assertSame(Constants::ERR_CODE_WEBHOOK_REPLAY_EXPIRED, $staleRes['body']['error']['code'] ?? '', 'replay expired code');
    }

    // Header delivery_id != body delivery_id returns 401 delivery_id_mismatch
    $mismatchHeadersSigned = Webhooks::signWebhookPayload(
        $secret,
        $freshBody,
        $now,
        '01950000-0000-7000-8000-000000000999'
    );
    $mismatchRes = $middleware->handle($freshBody, $mismatchHeadersSigned['headers'], $now + 1);
    assertSame(401, $mismatchRes['status'], 'delivery_id mismatch returns 401');
    assertSame('delivery_id_mismatch', $mismatchRes['body']['error']['details']['reason'] ?? '', 'mismatch reason');

    // Oversized payload returns 413 PAYLOAD_TOO_LARGE
    $hugeBody = str_repeat('a', 4097);
    $hugeRes = $middleware->handle($hugeBody, [], $now);
    assertSame(413, $hugeRes['status'], 'oversized payload returns 413');
    assertSame('PAYLOAD_TOO_LARGE', $hugeRes['body']['error']['code'] ?? '', '413 error code');

    // Malformed JSON (valid signature) returns 400 INVALID_WEBHOOK_PAYLOAD
    $badJson = '{not-json';
    $badJsonSigned = Webhooks::signWebhookPayload($secret, $badJson, $now, '01950000-0000-7000-8000-000000000302');
    $badJsonRes = $middleware->handle($badJson, $badJsonSigned['headers'], $now);
    assertSame(400, $badJsonRes['status'], 'malformed JSON returns 400');
    assertSame('INVALID_WEBHOOK_PAYLOAD', $badJsonRes['body']['error']['code'] ?? '', '400 payload code');

    // Unsupported event_type returns 400 UNSUPPORTED_EVENT_TYPE
    $unknownEventBody = json_encode([
        'event_type' => 'legal.unknown.event',
        'delivery_id' => '01950000-0000-7000-8000-000000000303',
        'occurred_at' => '2026-12-10T03:10:00Z',
    ], JSON_THROW_ON_ERROR);
    $unknownSigned = Webhooks::signWebhookPayload($secret, $unknownEventBody, $now, '01950000-0000-7000-8000-000000000303');
    $unknownRes = $middleware->handle($unknownEventBody, $unknownSigned['headers'], $now);
    assertSame(400, $unknownRes['status'], 'unsupported event_type returns 400');
    assertSame('UNSUPPORTED_EVENT_TYPE', $unknownRes['body']['error']['code'] ?? '', 'unsupported event code');

    // Handler failure returns 500, scrubs secrets, and forgets delivery_id so retry succeeds
    $retryDeliveryId = '01950000-0000-7000-8000-000000000304';
    $retryEventBody = json_encode([
        'event_type' => 'legal.document.amended',
        'delivery_id' => $retryDeliveryId,
        'occurred_at' => '2026-12-10T03:15:00Z',
        'doc_uri' => 'vn/nd/2020/123-nd-cp',
    ], JSON_THROW_ON_ERROR);
    $retrySigned = Webhooks::signWebhookPayload($secret, $retryEventBody, $now, $retryDeliveryId);

    $attempt = 0;
    $retryMiddleware = new DosLawWebhookMiddleware($secret, new DeliveryIdStore(600, 100));
    $retryMiddleware->on('legal.document.amended', static function () use (&$attempt, $secret): array {
        $attempt++;
        if ($attempt === 1) {
            throw new \RuntimeException("DB down while using {$secret} and dos_sk_secret_token_9999");
        }
        return ['recovered' => true];
    });

    $failRes = $retryMiddleware->handle($retryEventBody, $retrySigned['headers'], $now);
    assertSame(500, $failRes['status'], 'handler throw returns 500');
    $failMsg = (string) ($failRes['body']['error']['message'] ?? '');
    assertSame('Internal webhook handler failure.', $failMsg, '500 response returns generic message');
    assertTrue(!str_contains($failMsg, $secret), '500 response must not leak webhook secret');
    assertTrue(!str_contains($failMsg, 'dos_sk_secret_token_9999'), '500 response must not leak dos_sk_ tokens');

    $recoverRes = $retryMiddleware->handle($retryEventBody, $retrySigned['headers'], $now + 5);
    assertSame(200, $recoverRes['status'], 'retry after 500 succeeds because delivery_id was forgotten');
    assertSame(true, $recoverRes['body']['handler_result']['recovered'] ?? false, 'handler recovered on retry');
});

// =========================================================================
// 3. LegalComplianceGuard: Citation/VBHN, Vendor Risk Hold, and impact_basis
// =========================================================================
runTest('LegalComplianceGuard enforces VBHN separation, EXECUTION_GATE_BLOCKED hold, and impact_basis audit', static function (): void {
    $httpCalls = 0;
    $mockTransport = static function (string $method, string $url, array $headers, ?string $body) use (&$httpCalls): array {
        $httpCalls++;
        $req = $body !== null ? json_decode($body, true) : [];

        if (str_ends_with($url, '/citations/verify')) {
            $docNum = (string) ($req['cited_doc_number'] ?? '');
            if (str_contains($docNum, 'VBHN')) {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'verdict' => 'supported',
                        'citation_exists' => true,
                        'effective_on_date' => true,
                        'evidence_pack' => [
                            'evidence' => [
                                ['doc_uri' => 'vn/vbhn/2025/01-vbhn-btc', 'doc_number' => '01/VBHN-BTC'],
                            ],
                        ],
                    ]),
                ];
            }
            if ($docNum === 'EXPIRED/2010/ND-CP') {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'verdict' => 'expired',
                        'citation_exists' => true,
                        'effective_on_date' => false,
                        'evidence_pack' => ['evidence' => []],
                    ]),
                ];
            }

            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'verdict' => 'supported',
                    'citation_exists' => true,
                    'effective_on_date' => true,
                    'evidence_pack' => [
                        'evidence' => [
                            ['doc_uri' => 'vn/nd/2020/123-nd-cp', 'doc_number' => '123/2020/NĐ-CP'],
                            ['doc_uri' => 'vn/vbhn/2025/01-vbhn-btc', 'doc_number' => '01/VBHN-BTC'],
                        ],
                    ],
                ]),
            ];
        }

        if (str_ends_with($url, '/risk/invoice-check')) {
            $taxCode = (string) ($req['tax_code'] ?? '');
            if ($taxCode === '0109999999') {
                return [
                    'status' => 403,
                    'headers' => ['content-type' => 'application/json', 'x-request-id' => 'req-gate-403'],
                    'body' => json_encode([
                        'error' => [
                            'code' => Constants::ERR_CODE_EXECUTION_GATE_BLOCKED,
                            'message' => 'Execution gate blocked: unapproved tax rule requires human review.',
                            'request_id' => 'req-gate-403',
                        ],
                    ]),
                ];
            }
            if ($taxCode === '0108888888') {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'tax_code' => $taxCode,
                        'invoice_date' => $req['invoice_date'] ?? '',
                        'temporal_verdict' => 'issued_during_adverse_notice_window',
                        'cashless_proof_requirement' => 'mandatory',
                        'triggering_notices' => [
                            ['notice_type' => 'tax_invoice_suspension', 'effective_date' => '2026-01-01'],
                        ],
                    ]),
                ];
            }

            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'tax_code' => $taxCode,
                    'invoice_date' => $req['invoice_date'] ?? '',
                    'temporal_verdict' => 'no_notice_recorded_verify_directly',
                    'cashless_proof_requirement' => 'mandatory',
                    'triggering_notices' => [],
                ]),
            ];
        }

        if (str_ends_with($url, '/compliance/impact')) {
            $nodeUri = (string) ($req['node_uri'] ?? $req['doc_uri'] ?? '');
            if (str_ends_with($nodeUri, '/art-99')) {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'target_uri' => $nodeUri,
                        'impact_level' => 'medium',
                        'impact_basis' => 'unmapped_text_change',
                        'affected_rule_codes' => [],
                        'action_items' => ['Manual legal review required for unmapped clause text delta.'],
                        'diff_summary' => ['changed' => true, 'operative_amending_acts' => []],
                        'human_review_required' => true,
                    ]),
                ];
            }
            if (str_ends_with($nodeUri, '/art-1')) {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'target_uri' => $nodeUri,
                        'impact_level' => 'none',
                        'impact_basis' => 'no_change',
                        'affected_rule_codes' => [],
                        'action_items' => [],
                        'diff_summary' => ['changed' => false, 'operative_amending_acts' => []],
                        'human_review_required' => false,
                    ]),
                ];
            }
            if (str_ends_with($nodeUri, '/art-98')) {
                return [
                    'status' => 200,
                    'headers' => ['content-type' => 'application/json'],
                    'body' => json_encode([
                        'target_uri' => $nodeUri,
                        'impact_level' => 'low',
                        'impact_basis' => 'future_unknown_basis',
                        'human_review_required' => false,
                    ]),
                ];
            }

            return [
                'status' => 200,
                'headers' => ['content-type' => 'application/json'],
                'body' => json_encode([
                    'target_uri' => $nodeUri,
                    'impact_level' => 'high',
                    'impact_basis' => 'mapped_obligations',
                    'affected_rule_codes' => ['EINVOICE_POS_2025'],
                    'action_items' => ['Update POS e-invoice pipeline before 2025-06-01.'],
                    'diff_summary' => [
                        'changed' => true,
                        'operative_amending_acts' => [
                            ['doc_uri' => 'vn/nd/2025/70-2025-nd-cp', 'doc_number' => '70/2025/NĐ-CP'],
                        ],
                        'consolidated_source_doc_number' => '01/VBHN-BTC',
                        'consolidated_source_doc_uri' => 'vn/vbhn/2025/01-vbhn-btc',
                        'consolidated_source_effective_date' => '2025-06-15',
                    ],
                    'human_review_required' => true,
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/4.000000')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '4.000000',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000000',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 0,
                    'linked_legal_basis_count' => 0,
                    'legal_bases' => [],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/4.000001')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '4.000001',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000001',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 2,
                    'linked_legal_basis_count' => 2,
                    'legal_bases' => [
                        [
                            'doc_number' => '10/2023/ND-CP',
                            'doc_uri' => 'vn/nd/2023/10-2023-nd-cp',
                            'effectiveness_status' => 'effective',
                            'drift_alert' => false,
                        ],
                    ],
                ]),
            ];
        }

        return ['status' => 404, 'headers' => [], 'body' => '{"error":{"code":"NOT_FOUND","message":"Not found"}}'];
    };

    $client = new DosLawClient('dos_sk_test_guard', 'https://api.dos.ai/v1/law', maxRetries: 0, transport: $mockTransport);
    $guard = new LegalComplianceGuard($client);

    // 3a. Primary citation supported + separates VBHN from primary evidence
    $primaryAudit = $guard->auditCitation('Electronic invoices must include tax authority code.', '123/2020/NĐ-CP', 'Điều 10', '2025-12-31');
    assertSame(true, $primaryAudit['allowed_for_binding_decision'], 'primary citation allowed');
    assertSame('primary_operative_law', $primaryAudit['binding_authority'], 'primary authority');
    assertSame(1, count($primaryAudit['primary_citations']), '1 primary citation separated');
    assertSame(1, count($primaryAudit['consolidated_vbhn_citations']), '1 VBHN citation separated');

    // 3b. Direct VBHN citation fails closed for binding decisions
    $vbhnAudit = $guard->auditCitation('Consolidated tax guidance.', '01/VBHN-BTC', null, '2025-12-31', 'vn/vbhn/2025/01-vbhn-btc');
    assertSame(false, $vbhnAudit['allowed_for_binding_decision'], 'VBHN cannot be binding decision authority');
    assertSame(true, $vbhnAudit['is_consolidated_vbhn'], 'VBHN detected');
    assertSame('reference_only_vbhn', $vbhnAudit['binding_authority'], 'VBHN marked reference_only_vbhn');

    // 3c. Expired citation fails closed
    $expiredAudit = $guard->auditCitation('Old rule.', 'EXPIRED/2010/ND-CP');
    assertSame(false, $expiredAudit['allowed_for_binding_decision'], 'expired citation blocked');
    assertSame(true, $expiredAudit['fail_closed'], 'expired citation fail_closed');

    // 3d. Invalid MST fails closed before any HTTP call
    $callsBefore = $httpCalls;
    $badTaxRes = $guard->guardInvoiceVendorPayment('not-a-mst', '2026-01-15');
    assertSame('HOLD_PAYMENT', $badTaxRes['decision'], 'invalid MST holds payment');
    assertSame('INVALID_TAX_CODE', $badTaxRes['reason'], 'invalid MST reason');
    assertSame($callsBefore, $httpCalls, 'zero HTTP calls on invalid MST');

    // 3e. EXECUTION_GATE_BLOCKED triggers fail-closed HOLD_PAYMENT
    $gateBlocked = $guard->guardInvoiceVendorPayment('0109999999', '2026-01-15', 50_000_000, 'vat_einvoice');
    assertSame('HOLD_PAYMENT', $gateBlocked['decision'], 'EXECUTION_GATE_BLOCKED holds payment');
    assertSame(true, $gateBlocked['fail_closed'], 'fail_closed=true');
    assertSame(true, $gateBlocked['execution_gate_blocked'], 'execution_gate_blocked=true');
    assertSame(Constants::ERR_CODE_EXECUTION_GATE_BLOCKED, $gateBlocked['reason'], 'EXECUTION_GATE_BLOCKED reason');
    assertSame('req-gate-403', $gateBlocked['request_id'], 'request_id preserved');

    // 3f. Adverse temporal verdict triggers fail-closed HOLD_PAYMENT
    $adverseHold = $guard->guardInvoiceVendorPayment('0108888888', '2026-01-15', 25_000_000, 'vat_einvoice');
    assertSame('HOLD_PAYMENT', $adverseHold['decision'], 'adverse verdict holds payment');
    assertSame('issued_during_adverse_notice_window', $adverseHold['temporal_verdict'], 'adverse temporal_verdict');
    assertSame(1, count($adverseHold['triggering_notices']), 'triggering notices captured');

    // 3g. Clean verdict permits conditional AP continuation with verification
    $cleanVendor = $guard->guardInvoiceVendorPayment('0101234567', '2026-01-15', 25_000_000, 'vat_einvoice');
    assertSame('ALLOW_WITH_VERIFICATION', $cleanVendor['decision'], 'clean verdict allows with verification');
    assertSame(false, $cleanVendor['fail_closed'], 'clean verdict fail_closed=false');
    assertSame('mandatory', $cleanVendor['cashless_proof_requirement'], 'cashless proof surfaced');

    // 3h. Regulatory impact audit: mapped_obligations separates operative amending acts from VBHN
    $mappedImpact = $guard->auditRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10/cl-2',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme', 'tax_method' => 'deduction'],
    ]);
    assertSame('MAPPED_OBLIGATION_REVIEW_REQUIRED', $mappedImpact['audit_status'], 'mapped_obligations status');
    assertSame('mapped_obligations', $mappedImpact['impact_basis'], 'mapped_obligations basis');
    assertSame(true, $mappedImpact['human_review_required'], 'human review required');
    assertSame(1, count($mappedImpact['operative_amending_acts']), '1 operative amending act');
    assertSame('01/VBHN-BTC', $mappedImpact['consolidated_vbhn_reference']['doc_number'] ?? '', 'VBHN separated');

    // 3i. Regulatory impact audit: unmapped_text_change requires manual audit
    $unmappedImpact = $guard->auditRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-99',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]);
    assertSame('UNMAPPED_TEXT_CHANGE_MANUAL_AUDIT_REQUIRED', $unmappedImpact['audit_status'], 'unmapped status');
    assertSame(true, $unmappedImpact['human_review_required'], 'unmapped forces human review');

    // 3j. Regulatory impact audit: no_change
    $noChangeImpact = $guard->auditRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-1',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]);
    assertSame('NO_CHANGE', $noChangeImpact['audit_status'], 'no_change status');
    assertSame(false, $noChangeImpact['human_review_required'], 'no_change human_review_required=false');

    // 3k. Regulatory impact audit: unknown impact_basis fails closed
    $unknownBasisImpact = $guard->auditRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-98',
        'date_a' => '2025-01-01',
        'date_b' => '2026-07-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]);
    assertSame('FAIL_CLOSED_UNKNOWN_BASIS', $unknownBasisImpact['audit_status'], 'unknown basis fails closed');
    assertSame(true, $unknownBasisImpact['human_review_required'], 'unknown basis forces human review');

    // 3l. Invalid parameters fail closed consistently across auditCitation and auditRegulatoryImpact
    $invalidCitation = $guard->auditCitation('   ', '123/2020/NĐ-CP');
    assertSame(false, $invalidCitation['allowed_for_binding_decision'], 'blank claim fails closed');
    assertSame('INVALID_CITATION_PARAMETERS', $invalidCitation['error']['code'] ?? '', 'invalid citation code');

    $invalidImpact = $guard->auditRegulatoryImpact([
        'node_uri' => 'vn/nd/2020/123-nd-cp/art-10',
        'date_a' => '2026-07-01',
        'date_b' => '2025-01-01',
        'entity_profile' => ['entity_type' => 'sme'],
    ]);
    assertSame('FAIL_CLOSED_INVALID_PARAMETERS', $invalidImpact['audit_status'], 'invalid date range fails closed');
    assertSame(true, $invalidImpact['human_review_required'], 'invalid date range forces human review');
});

// =========================================================================
// 3b. HS/FTA & TTHC Legal-Basis Drift Guard Tests
// =========================================================================
runTest('LegalComplianceGuard enforces HS/FTA pre-HTTP validation, DVCQG allowlist, and TTHC drift fail-closed', static function (): void {
    $httpCalls = 0;

    $mockTransport = static function (string $method, string $url, array $headers, ?string $body, float $timeout) use (&$httpCalls): array {
        $httpCalls++;
        $path = parse_url($url, PHP_URL_PATH) ?: '';

        if ($method === 'GET' && str_ends_with($path, '/hs-codes')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'total' => 2,
                    'items' => [
                        ['code' => '85171300', 'best_fta_regime' => 'EVFTA', 'source_url' => 'https://customs.gov.vn/hs/85171300'],
                        ['code' => '09012110', 'best_fta_regime' => 'ATIGA', 'source_url' => 'http://evil.example/hs/09012110'],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/hs-codes/85171300')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'code' => '85171300',
                    'best_fta_regime' => 'EVFTA',
                    'best_fta_co_form' => 'EUR.1',
                    'source_doc_uri' => 'vn/nd/2023/26-2023-nd-cp',
                    'source_url' => 'https://customs.gov.vn/hs/85171300',
                    'rates' => [
                        ['regime' => 'EVFTA', 'rate_pct' => 0, 'co_form' => 'EUR.1'],
                        ['regime' => 'ATIGA', 'rate_pct' => 0, 'co_form' => 'Form D'],
                        ['regime' => 'MFN', 'rate_pct' => 10],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/hs-codes/09012110')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'code' => '09012110',
                    'source_doc_uri' => 'vn/vbhn/2024/01-vbhn-btc',
                    'source_url' => 'javascript:alert(1)',
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/hs-codes/84713020')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'code' => '84713020',
                    'best_fta_regime' => 'EVFTA',
                    'best_fta_co_form' => 'EUR.1',
                    'source_url' => 'https://customs.gov.vn/hs/84713020',
                    'rates' => [['regime' => 'MFN', 'rate_pct' => 0]],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/hs-codes/84713090')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'code' => '84713090',
                    'source_url' => 'https://customs.gov.vn/hs/84713090',
                    'rates' => [],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'items' => [
                        [
                            'procedure_code' => '1.002044',
                            'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044',
                            'has_drift_alert' => false,
                        ],
                        [
                            'procedure_code' => '2.002043',
                            'source_url' => 'https://dichvucong.gov.vn.evil.com/phish',
                            'has_drift_alert' => true,
                        ],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/4.000002')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '4.000002',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000002',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 1,
                    'linked_legal_basis_count' => 1,
                    'legal_bases' => [
                        ['doc_number' => '10/2023/ND-CP', 'doc_uri' => 'vn/nd/2023/10-2023-nd-cp', 'effectiveness_status' => 'amended', 'drift_alert' => false],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/4.000003')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '4.000003',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000003',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 1,
                    'linked_legal_basis_count' => 1,
                    'legal_bases' => [
                        ['doc_number' => '10/2023/ND-CP', 'doc_uri' => 'vn/nd/2023/10-2023-nd-cp', 'effectiveness_status' => 'future_unknown_status', 'drift_alert' => false],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/4.000004')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '4.000004',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000004',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 1,
                    'linked_legal_basis_count' => 1,
                    'legal_bases' => [
                        ['doc_number' => '01/VBHN-BTC', 'doc_uri' => 'vn/vbhn/2024/01-vbhn-btc', 'effectiveness_status' => 'effective', 'drift_alert' => false],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/1.002044')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '1.002044',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=1.002044',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 1,
                    'linked_legal_basis_count' => 1,
                    'legal_bases' => [
                        [
                            'doc_number' => '01/2021/ND-CP',
                            'doc_uri' => 'vn/nd/2021/01-2021-nd-cp',
                            'title' => 'Nghi dinh dang ky doanh nghiep',
                            'effectiveness_status' => 'effective',
                            'drift_alert' => false,
                        ],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/2.002043')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '2.002043',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=2.002043',
                    'has_drift_alert' => true,
                    'legal_basis_count' => 1,
                    'linked_legal_basis_count' => 1,
                    'legal_bases' => [
                        [
                            'doc_number' => '78/2015/ND-CP',
                            'doc_uri' => 'vn/nd/2015/78-2015-nd-cp',
                            'title' => 'Nghi dinh da het hieu luc',
                            'effectiveness_status' => 'expired',
                            'drift_alert' => true,
                            'drift_severity' => 'expired',
                            'drift_message' => 'Expired on 2021-01-04',
                        ],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/3.000100')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '3.000100',
                    'source_url' => 'http://dichvucong.gov.vn/insecure',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 1,
                    'linked_legal_basis_count' => 1,
                    'legal_bases' => [
                        [
                            'doc_number' => '10/2023/ND-CP',
                            'doc_uri' => 'vn/nd/2023/10-2023-nd-cp',
                            'effectiveness_status' => 'effective',
                            'drift_alert' => false,
                        ],
                    ],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/4.000000')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '4.000000',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000000',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 0,
                    'linked_legal_basis_count' => 0,
                    'legal_bases' => [],
                ]),
            ];
        }

        if ($method === 'GET' && str_ends_with($path, '/procedures/4.000001')) {
            return [
                'status' => 200,
                'headers' => [],
                'body' => json_encode([
                    'procedure_code' => '4.000001',
                    'source_url' => 'https://dichvucong.gov.vn/p/home/dvc-chi-tiet-thu-tuc-hanh-chinh.html?ma_thu_tuc=4.000001',
                    'has_drift_alert' => false,
                    'legal_basis_count' => 2,
                    'linked_legal_basis_count' => 2,
                    'legal_bases' => [
                        [
                            'doc_number' => '10/2023/ND-CP',
                            'doc_uri' => 'vn/nd/2023/10-2023-nd-cp',
                            'effectiveness_status' => 'effective',
                            'drift_alert' => false,
                        ],
                    ],
                ]),
            ];
        }

        return ['status' => 404, 'headers' => [], 'body' => '{"error":{"code":"NOT_FOUND","message":"Not found"}}'];
    };

    $client = new DosLawClient('dos_sk_test_hs_tthc', 'https://api.dos.ai/v1/law', maxRetries: 0, transport: $mockTransport);
    $guard = new LegalComplianceGuard($client);

    // Pre-HTTP rejections must issue ZERO HTTP requests
    $badCode = $guard->auditHsTariff('../85171300', 'EVFTA');
    assertSame(false, $badCode['allowed'], 'traversal HS code rejected');
    assertSame('INVALID_HS_CODE', $badCode['error']['code'] ?? '', 'INVALID_HS_CODE');

    $badRegime = $guard->auditHsTariff('8517.13.00', 'FAKE_FTA');
    assertSame(false, $badRegime['allowed'], 'unknown regime rejected');
    assertSame('INVALID_HS_REGIME', $badRegime['error']['code'] ?? '', 'INVALID_HS_REGIME');

    $badProc = $guard->auditProcedureLegalBasisDrift('../1.002044');
    assertSame(false, $badProc['allowed'], 'traversal ProcedureCodeOrSlug rejected');
    assertSame('INVALID_PROCEDURE_CODE_OR_SLUG', $badProc['error']['code'] ?? '', 'INVALID_PROCEDURE_CODE_OR_SLUG');

    $badLevel = $guard->searchProcedures(['level' => 'galaxy']);
    assertSame(false, $badLevel['allowed'], 'invalid procedure level rejected');
    assertSame('INVALID_PROCEDURE_LEVEL', $badLevel['error']['code'] ?? '', 'INVALID_PROCEDURE_LEVEL');

    assertSame(0, $httpCalls, 'zero HTTP calls on pre-HTTP rejections');

    // Valid HS + EVFTA lookup
    $okHs = $guard->auditHsTariff('8517.13.00', 'evfta', '2026-12-20');
    assertSame(true, $okHs['allowed'], 'valid HS + EVFTA allowed');
    assertSame('85171300', $okHs['normalized_hs_code'], 'normalized HS code');
    assertSame(true, $okHs['is_fta_regime'], 'EVFTA recognized as FTA');
    assertSame(true, $okHs['fta_co_verification_required'], 'FTA C/O verification required');
    assertSame('EUR.1', $okHs['co_form'], 'EUR.1 co_form');
    assertSame(true, $okHs['source_url_verified'], 'HTTPS source_url verified');

    // Requested ATIGA resolves Form D (not best_fta_co_form EUR.1) & MFN returns null co_form
    $atigaHs = $guard->auditHsTariff('8517.13.00', 'ATIGA', '2026-12-20');
    assertSame(true, $atigaHs['allowed'], 'ATIGA allowed');
    assertSame('Form D', $atigaHs['co_form'], 'ATIGA uses Form D from rates[]');

    $mfnHs = $guard->auditHsTariff('8517.13.00', 'MFN', '2026-12-20');
    assertSame(true, $mfnHs['allowed'], 'MFN allowed');
    assertSame(false, $mfnHs['is_fta_regime'], 'MFN is not FTA');
    assertSame(null, $mfnHs['co_form'], 'MFN returns null co_form');

    // Requested FTA regime missing from rates[] (MFN-only or empty) fails closed
    $mfnOnlyHs = $guard->auditHsTariff('84713020', 'EVFTA');
    assertSame(false, $mfnOnlyHs['allowed'], 'EVFTA with MFN-only rates fails closed');
    assertSame('HS_REGIME_RATE_NOT_FOUND', $mfnOnlyHs['error']['code'] ?? '', 'HS_REGIME_RATE_NOT_FOUND');

    $omittedRegimeMismatch = $guard->auditHsTariff('84713020');
    assertSame(false, $omittedRegimeMismatch['allowed'], 'omitted regime with unmatched best_fta_regime fails closed');
    assertSame('HS_REGIME_RATE_NOT_FOUND', $omittedRegimeMismatch['error']['code'] ?? '', 'HS_REGIME_RATE_NOT_FOUND');

    $emptyRatesHs = $guard->auditHsTariff('84713090', 'EVFTA');
    assertSame(false, $emptyRatesHs['allowed'], 'EVFTA with empty rates fails closed');
    assertSame('HS_REGIME_RATE_NOT_FOUND', $emptyRatesHs['error']['code'] ?? '', 'HS_REGIME_RATE_NOT_FOUND');

    $emptyNoRegimeHs = $guard->auditHsTariff('84713090');
    assertSame(false, $emptyNoRegimeHs['allowed'], 'empty rates without explicit regime fails closed');
    assertSame('HS_RATES_NOT_FOUND', $emptyNoRegimeHs['error']['code'] ?? '', 'HS_RATES_NOT_FOUND');

    // Unsafe HS source_url fails closed
    $unsafeHs = $guard->auditHsTariff('09012110');
    assertSame(false, $unsafeHs['allowed'], 'unsafe HS source_url fails closed');
    assertSame('UNSAFE_HS_SOURCE_URL', $unsafeHs['error']['code'] ?? '', 'UNSAFE_HS_SOURCE_URL');
    assertSame(null, $unsafeHs['source_url'], 'unsafe URL stripped');

    // HS search strips unsafe URL
    $hsSearch = $guard->searchHsCodes(['q' => 'phone', 'regime' => 'EVFTA']);
    assertSame(true, $hsSearch['allowed'], 'HS search allowed');
    assertSame(1, $hsSearch['unverified_source_url_count'], '1 unsafe URL stripped');
    assertSame(null, $hsSearch['items'][1]['source_url'], 'unsafe item URL nulled');

    // Clean TTHC procedure passes
    $cleanProc = $guard->auditProcedureLegalBasisDrift('1.002044', '2026-12-23');
    assertSame(true, $cleanProc['allowed'], 'clean TTHC procedure allowed');
    assertSame('ALLOW_WITH_PORTAL_VERIFICATION', $cleanProc['decision'], 'ALLOW_WITH_PORTAL_VERIFICATION');
    assertSame(true, $cleanProc['source_url_verified'], 'DVCQG URL verified');

    // Expired legal basis triggers fail-closed drift hold
    $driftedProc = $guard->auditProcedureLegalBasisDrift('2.002043', '2026-12-23');
    assertSame(false, $driftedProc['allowed'], 'drifted TTHC procedure held');
    assertSame('HOLD_DRIFT_DETECTED', $driftedProc['decision'], 'HOLD_DRIFT_DETECTED');
    assertSame(true, $driftedProc['has_drift_alert'], 'has_drift_alert=true');
    assertSame(true, $driftedProc['human_review_required'], 'human_review_required=true');
    assertSame(1, count($driftedProc['drift_alerts']), '1 drift alert extracted');
    assertSame('expired', $driftedProc['drift_alerts'][0]['drift_severity'], 'expired severity');

    // Non-HTTPS dichvucong.gov.vn URL fails closed
    $insecureProc = $guard->auditProcedureLegalBasisDrift('3.000100');
    assertSame(false, $insecureProc['allowed'], 'http:// DVCQG URL fails closed');
    assertSame('HOLD_UNVERIFIED_SOURCE', $insecureProc['decision'], 'HOLD_UNVERIFIED_SOURCE');
    assertSame(null, $insecureProc['source_url'], 'insecure URL stripped');

    // Empty legal_bases and mismatched legal_basis_count fail closed
    $emptyProc = $guard->auditProcedureLegalBasisDrift('4.000000');
    assertSame(false, $emptyProc['allowed'], 'empty legal_bases fails closed');
    assertSame('HOLD_NO_LEGAL_BASIS', $emptyProc['decision'], 'HOLD_NO_LEGAL_BASIS');

    $mismatchedProc = $guard->auditProcedureLegalBasisDrift('4.000001');
    assertSame(false, $mismatchedProc['allowed'], 'mismatched legal_basis_count fails closed');
    assertSame('HOLD_UNLINKED_LEGAL_BASIS', $mismatchedProc['decision'], 'HOLD_UNLINKED_LEGAL_BASIS');
    assertSame(1, $mismatchedProc['unlinked_legal_basis_count'], '1 missing legal basis');

    // Non-effective statuses ("amended" or unknown) fail closed even when drift_alert=false
    $amendedProc = $guard->auditProcedureLegalBasisDrift('4.000002');
    assertSame(false, $amendedProc['allowed'], 'amended status fails closed');
    assertSame('HOLD_DRIFT_DETECTED', $amendedProc['decision'], 'HOLD_DRIFT_DETECTED for amended');

    $unknownStatusProc = $guard->auditProcedureLegalBasisDrift('4.000003');
    assertSame(false, $unknownStatusProc['allowed'], 'unknown status fails closed');
    assertSame('HOLD_DRIFT_DETECTED', $unknownStatusProc['decision'], 'HOLD_DRIFT_DETECTED for unknown status');

    $vbhnOnlyProc = $guard->auditProcedureLegalBasisDrift('4.000004');
    assertSame(false, $vbhnOnlyProc['allowed'], 'VBHN-only TTHC fails closed');
    assertSame('HOLD_CONSOLIDATED_BASIS_ONLY', $vbhnOnlyProc['decision'], 'HOLD_CONSOLIDATED_BASIS_ONLY');
    assertSame('TTHC_CONSOLIDATED_VBHN_ONLY', $vbhnOnlyProc['error']['code'] ?? '', 'TTHC_CONSOLIDATED_VBHN_ONLY');

    // TTHC search blocks spoofed host & aggregates drift
    $procSearch = $guard->searchProcedures(['q' => 'doanh nghiep', 'level' => 'ministry']);
    assertSame(true, $procSearch['allowed'], 'TTHC search allowed');
    assertSame(true, $procSearch['has_any_drift_alert'], 'has_any_drift_alert=true');
    assertSame(1, $procSearch['unverified_source_url_count'], 'spoofed DVCQG host blocked');
    assertSame(null, $procSearch['items'][1]['source_url'], 'spoofed URL nulled');
});

// =========================================================================
// 4. Loopback HTTP Server Integration Test (Real Socket over 127.0.0.1)
// =========================================================================
runTest('LegalComplianceGuard works end-to-end against a real local php -S loopback server', static function (): void {
    $sock = @stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
    assertTrue($sock !== false, "Failed to allocate loopback port: {$errstr}");
    $addr = stream_socket_get_name($sock, false);
    assertTrue(is_string($addr), 'Failed to inspect socket address');
    $parts = explode(':', $addr);
    $port = (int) end($parts);
    fclose($sock);

    $routerFile = sys_get_temp_dir() . '/dos_law_laravel_loopback_' . getmypid() . '_' . bin2hex(random_bytes(4)) . '.php';
    $routerCode = <<<'PHP'
<?php
declare(strict_types=1);
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$raw = file_get_contents('php://input') ?: '';
$body = $raw !== '' ? json_decode($raw, true) : [];
header('Content-Type: application/json');
header('X-Request-Id: req-laravel-loopback');
if ($method === 'POST' && $path === '/v1/law/risk/invoice-check') {
    http_response_code(403);
    echo json_encode([
        'error' => [
            'code' => 'EXECUTION_GATE_BLOCKED',
            'message' => 'Blocked pending approved tax compliance rule.',
            'request_id' => 'req-laravel-loopback',
        ],
    ]);
    exit;
}
http_response_code(404);
echo json_encode(['error' => ['code' => 'NOT_FOUND', 'message' => 'Unknown route']]);
PHP;
    file_put_contents($routerFile, $routerCode);

    $proc = proc_open(
        [PHP_BINARY, '-S', "127.0.0.1:{$port}", $routerFile],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $pipes
    );
    assertTrue(is_resource($proc), 'Failed to start php -S loopback server');

    try {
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

        $client = new DosLawClient('dos_sk_loopback_test', "http://127.0.0.1:{$port}/v1/law", maxRetries: 0);
        $guard = new LegalComplianceGuard($client);
        $res = $guard->guardInvoiceVendorPayment('0101234567', '2026-01-15', 30_000_000, 'vat_einvoice');
        assertSame('HOLD_PAYMENT', $res['decision'], 'loopback EXECUTION_GATE_BLOCKED holds payment');
        assertSame(true, $res['execution_gate_blocked'], 'loopback execution_gate_blocked=true');
        assertSame('req-laravel-loopback', $res['request_id'], 'loopback request_id captured');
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

echo sprintf("\nSummary: %d passed, %d failed\n", $passed, $failed);
exit($failed === 0 ? 0 : 1);
