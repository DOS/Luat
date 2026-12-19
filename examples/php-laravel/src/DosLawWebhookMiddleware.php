<?php

declare(strict_types=1);

namespace Dos\Law\Examples\Laravel;

use Dos\Law\Constants;
use Dos\Law\LawApiException;
use Dos\Law\Webhooks;

/**
 * Framework-agnostic enterprise webhook middleware for DOS Legal Watch & Business Risk.
 *
 * Security invariants (fail-closed):
 * 1. Enforces strict maximum raw body size (default 1 MiB) before HMAC or JSON parsing (413).
 * 2. Verifies `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, and
 *    `X-DOS-Legal-Signature: v1=...` in constant time via `Dos\Law\Webhooks` with
 *    ±300s replay tolerance (401).
 * 3. Binds the verified `X-DOS-Legal-Delivery-Id` header to the JSON payload's
 *    `delivery_id` field (case-insensitive UUID match) to prevent header/body desync (401).
 * 4. Enforces bounded TTL idempotency via `DeliveryIdStore` (409 on duplicate delivery).
 * 5. Dispatches all canonical `WebhookEvent` types (including the 4 core Legal Watch events,
 *    `legal.obligation.impacted`, and Business Risk events) and forgets the delivery ID
 *    if a downstream handler throws so legitimate retries can recover (500).
 */
final class DosLawWebhookMiddleware
{
    public const DEFAULT_MAX_PAYLOAD_BYTES = 1_048_576; // 1 MiB

    /**
     * Canonical enterprise action classification for every supported webhook event type.
     *
     * @var array<string, string>
     */
    private const EVENT_ACTIONS = [
        'legal.document.published' => 'index_new_legal_document',
        'legal.document.amended' => 'invalidate_law_cache_and_recheck',
        'legal.document.repealed' => 'flag_repealed_citations',
        'legal.wiki.stale' => 'refresh_legal_wiki_cache',
        'legal.obligation.impacted' => 'reassess_compliance_obligations',
        'business.risk.detected' => 'hold_vendor_payments_for_review',
        'business.status.changed' => 'audit_vendor_tax_status',
    ];

    private string $webhookSecret;
    private int $toleranceSeconds;
    private int $maxPayloadBytes;
    private DeliveryIdStore $deliveryIdStore;

    /** @var array<string, callable(array<string, mixed>, array{deliveryId: string, timestamp: int}): mixed> */
    private array $handlers;

    /** @var list<string> */
    private array $allowedEventTypes;

    /**
     * @param array<string, callable(array<string, mixed>, array{deliveryId: string, timestamp: int}): mixed> $handlers
     *        Optional map of `event_type` (or `'*'` wildcard) => handler callable.
     * @param ?list<string> $allowedEventTypes
     *        Optional subset of allowed event types (defaults to all `Constants::WEBHOOK_EVENT_TYPES`).
     */
    public function __construct(
        #[\SensitiveParameter] string $webhookSecret,
        ?DeliveryIdStore $deliveryIdStore = null,
        int $toleranceSeconds = Webhooks::DEFAULT_TOLERANCE_SECONDS,
        int $maxPayloadBytes = self::DEFAULT_MAX_PAYLOAD_BYTES,
        array $handlers = [],
        ?array $allowedEventTypes = null,
    ) {
        if (strlen($webhookSecret) < Webhooks::MIN_WEBHOOK_SECRET_LENGTH) {
            throw new \InvalidArgumentException(
                sprintf(
                    'DosLawWebhookMiddleware requires a webhookSecret of at least %d characters.',
                    Webhooks::MIN_WEBHOOK_SECRET_LENGTH
                )
            );
        }
        if ($toleranceSeconds < 0) {
            throw new \InvalidArgumentException(
                sprintf('DosLawWebhookMiddleware toleranceSeconds must be >= 0, got %d', $toleranceSeconds)
            );
        }
        if ($maxPayloadBytes < 1) {
            throw new \InvalidArgumentException(
                sprintf('DosLawWebhookMiddleware maxPayloadBytes must be >= 1, got %d', $maxPayloadBytes)
            );
        }

        $this->webhookSecret = $webhookSecret;
        $this->toleranceSeconds = $toleranceSeconds;
        $this->maxPayloadBytes = $maxPayloadBytes;
        $minRequiredTtl = max(1, $toleranceSeconds * 2);
        $this->deliveryIdStore = $deliveryIdStore ?? new DeliveryIdStore(
            max(DeliveryIdStore::DEFAULT_TTL_SECONDS, $minRequiredTtl)
        );
        if ($toleranceSeconds > 0 && $this->deliveryIdStore->ttlSeconds() < $minRequiredTtl) {
            throw new \InvalidArgumentException(
                sprintf(
                    'DeliveryIdStore ttlSeconds (%d) must be at least 2 * toleranceSeconds (%d) to prevent replay.',
                    $this->deliveryIdStore->ttlSeconds(),
                    $minRequiredTtl
                )
            );
        }
        $this->handlers = $handlers;
        $this->allowedEventTypes = $allowedEventTypes !== null
            ? array_values($allowedEventTypes)
            : Constants::WEBHOOK_EVENT_TYPES;
    }

    /**
     * Redact webhook signing secret from debug dumps and stack inspection.
     *
     * @return array<string, mixed>
     */
    public function __debugInfo(): array
    {
        return [
            'webhookSecret' => '[REDACTED]',
            'toleranceSeconds' => $this->toleranceSeconds,
            'maxPayloadBytes' => $this->maxPayloadBytes,
            'allowedEventTypes' => $this->allowedEventTypes,
            'registeredHandlers' => array_keys($this->handlers),
        ];
    }

    /**
     * Register or replace a handler for a specific canonical `event_type` (or `'*'` wildcard).
     *
     * @param callable(array<string, mixed>, array{deliveryId: string, timestamp: int}): mixed $handler
     */
    public function on(string $eventType, callable $handler): self
    {
        $cleanType = trim($eventType);
        if ($cleanType === '') {
            throw new \InvalidArgumentException('Webhook handler eventType must be non-empty.');
        }
        if ($cleanType !== '*' && !in_array($cleanType, Constants::WEBHOOK_EVENT_TYPES, true)) {
            throw new \InvalidArgumentException(sprintf('Unknown DOS Legal webhook event_type: %s', $cleanType));
        }

        $this->handlers[$cleanType] = $handler;

        return $this;
    }

    /**
     * Verify, deduplicate, and dispatch an incoming webhook HTTP request.
     *
     * @param array<string, string|list<string|null>|null> $headers Request headers (case-insensitive).
     * @return array{
     *     status: int,
     *     headers: array<string, string>,
     *     body: array<string, mixed>,
     *     event?: array<string, mixed>,
     *     meta?: array{deliveryId: string, timestamp: int}
     * }
     */
    public function handle(string $rawBody, array $headers, ?int $nowSeconds = null): array
    {
        // 1. Enforce payload byte ceiling before HMAC or JSON decoding.
        $bodyBytes = strlen($rawBody);
        if ($bodyBytes > $this->maxPayloadBytes) {
            return self::errorResponse(
                413,
                'PAYLOAD_TOO_LARGE',
                sprintf('Webhook payload exceeds maximum allowed size of %d bytes.', $this->maxPayloadBytes),
                ['max_payload_bytes' => $this->maxPayloadBytes, 'received_bytes' => $bodyBytes]
            );
        }

        // 2. Verify HMAC-SHA256 signature & replay window via Dos\Law\Webhooks.
        $verification = Webhooks::verifyWebhookSignature(
            $this->webhookSecret,
            $rawBody,
            $headers,
            $this->toleranceSeconds,
            $nowSeconds
        );

        if (
            !$verification['valid'] ||
            !isset($verification['deliveryId']) ||
            !isset($verification['timestamp'])
        ) {
            $code = $verification['code'] ?? Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID;
            $reason = $verification['reason'] ?? 'invalid_signature';

            return self::errorResponse(
                401,
                $code,
                'Webhook signature or replay timestamp verification failed.',
                ['reason' => $reason]
            );
        }

        $verifiedDeliveryId = $verification['deliveryId'];
        $verifiedTimestamp = $verification['timestamp'];

        // 3. Parse and validate webhook JSON event envelope.
        try {
            $event = Webhooks::parseWebhookEvent($rawBody);
        } catch (\InvalidArgumentException $e) {
            return self::errorResponse(
                400,
                'INVALID_WEBHOOK_PAYLOAD',
                LawApiException::sanitizeString($e->getMessage(), [$this->webhookSecret])
            );
        }

        // 4. Bind verified X-DOS-Legal-Delivery-Id header to JSON body delivery_id.
        $bodyDeliveryId = is_string($event['delivery_id'] ?? null) ? trim($event['delivery_id']) : '';
        if (strtolower($bodyDeliveryId) !== strtolower($verifiedDeliveryId)) {
            return self::errorResponse(
                401,
                Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'Webhook delivery_id header does not match payload delivery_id.',
                ['reason' => 'delivery_id_mismatch']
            );
        }

        // 5. Enforce allowed event_type list.
        $eventType = (string) $event['event_type'];
        if (!in_array($eventType, $this->allowedEventTypes, true)) {
            return self::errorResponse(
                400,
                'UNSUPPORTED_EVENT_TYPE',
                sprintf('Unsupported webhook event_type: %s', $eventType),
                ['event_type' => $eventType]
            );
        }

        // 6. Enforce bounded TTL idempotency (409 on replay/duplicate delivery_id).
        if (!$this->deliveryIdStore->remember($verifiedDeliveryId, $nowSeconds)) {
            return self::errorResponse(
                409,
                'DUPLICATE_DELIVERY',
                'Webhook delivery_id has already been processed.',
                ['delivery_id' => $verifiedDeliveryId, 'duplicate' => true]
            );
        }

        // 7. Dispatch to matching handler (or wildcard), rolling back idempotency on failure.
        $meta = [
            'deliveryId' => $verifiedDeliveryId,
            'timestamp' => $verifiedTimestamp,
        ];
        $action = self::EVENT_ACTIONS[$eventType] ?? 'process_legal_watch_event';
        $handler = $this->handlers[$eventType] ?? $this->handlers['*'] ?? null;
        $handlerResult = null;

        if ($handler !== null) {
            try {
                $handlerResult = $handler($event, $meta);
            } catch (\Throwable) {
                $this->deliveryIdStore->forget($verifiedDeliveryId);

                return self::errorResponse(
                    500,
                    'WEBHOOK_HANDLER_ERROR',
                    'Internal webhook handler failure.',
                    ['delivery_id' => $verifiedDeliveryId, 'event_type' => $eventType]
                );
            }
        }

        return [
            'status' => 200,
            'headers' => self::jsonHeaders(),
            'body' => [
                'ok' => true,
                'delivery_id' => $verifiedDeliveryId,
                'event_type' => $eventType,
                'action' => $action,
                'doc_uri' => is_string($event['doc_uri'] ?? null) ? $event['doc_uri'] : null,
                'preliminary' => is_bool($event['preliminary'] ?? null) ? $event['preliminary'] : null,
                'handler_result' => $handlerResult,
            ],
            'event' => $event,
            'meta' => $meta,
        ];
    }

    /**
     * @param array<string, mixed> $details
     * @return array{status: int, headers: array<string, string>, body: array<string, mixed>}
     */
    private static function errorResponse(int $status, string $code, string $message, array $details = []): array
    {
        $error = [
            'code' => $code,
            'message' => $message,
        ];
        if ($details !== []) {
            $error['details'] = $details;
        }

        return [
            'status' => $status,
            'headers' => self::jsonHeaders(),
            'body' => [
                'ok' => false,
                'error' => $error,
            ],
        ];
    }

    /**
     * @return array<string, string>
     */
    private static function jsonHeaders(): array
    {
        return [
            'Content-Type' => 'application/json; charset=utf-8',
            'Cache-Control' => 'no-store',
        ];
    }
}
