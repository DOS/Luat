<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Legal Watch v1 HMAC-SHA256 webhook payload signer, constant-time verifier,
 * and event payload parser with ±300s replay protection.
 */
if (!class_exists(Webhooks::class, false)) {
    final class Webhooks
    {
    public const HEADER_TIMESTAMP = 'X-DOS-Legal-Timestamp';
    public const HEADER_DELIVERY_ID = 'X-DOS-Legal-Delivery-Id';
    public const HEADER_SIGNATURE = 'X-DOS-Legal-Signature';

    public const DEFAULT_TOLERANCE_SECONDS = 300;
    public const MIN_WEBHOOK_SECRET_LENGTH = 16;

    private const SIGNATURE_PREFIX = 'v1=';
    private const HEX_64_PATTERN = '/^[0-9a-f]{64}\z/';
    private const INTEGER_PATTERN = '/^[0-9]+\z/';
    private const UUID_PATTERN = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i';

    /**
     * Compute `v1=<hex(HMAC-SHA256(secret, "<timestamp>.<raw_body>"))>`.
     */
    public static function computeWebhookSignature(#[\SensitiveParameter] string $secret, int|string $timestampSec, string $rawBody): string
    {
        $payload = $timestampSec . '.' . $rawBody;

        return self::SIGNATURE_PREFIX . hash_hmac('sha256', $payload, $secret);
    }

    /**
     * Sign a raw Legal Watch JSON payload using HMAC-SHA256 v1.
     *
     * @return array{
     *     timestampSec: int,
     *     deliveryId: string,
     *     signature: string,
     *     headers: array{
     *         X-DOS-Legal-Timestamp: string,
     *         X-DOS-Legal-Delivery-Id: string,
     *         X-DOS-Legal-Signature: string
     *     }
     * }
     */
    public static function signWebhookPayload(
        #[\SensitiveParameter] string $secret,
        string $rawBody,
        ?int $timestampSec = null,
        ?string $deliveryId = null,
    ): array {
        if (strlen($secret) < self::MIN_WEBHOOK_SECRET_LENGTH) {
            throw new \InvalidArgumentException(
                sprintf('Webhook signing secret must be at least %d characters.', self::MIN_WEBHOOK_SECRET_LENGTH)
            );
        }

        $ts = $timestampSec ?? time();
        if ($ts <= 0) {
            throw new \InvalidArgumentException(sprintf('Invalid webhook timestamp: %d', $ts));
        }

        if ($deliveryId === null || $deliveryId === '') {
            $deliveryId = self::generateUuidV4();
        } elseif (preg_match(self::UUID_PATTERN, $deliveryId) !== 1) {
            throw new \InvalidArgumentException('Webhook deliveryId must be a valid UUID.');
        }

        $signature = self::computeWebhookSignature($secret, $ts, $rawBody);

        return [
            'timestampSec' => $ts,
            'deliveryId' => $deliveryId,
            'signature' => $signature,
            'headers' => [
                self::HEADER_TIMESTAMP => (string) $ts,
                self::HEADER_DELIVERY_ID => $deliveryId,
                self::HEADER_SIGNATURE => $signature,
            ],
        ];
    }

    /**
     * Verify `X-DOS-Legal-Timestamp`, `X-DOS-Legal-Delivery-Id`, and `X-DOS-Legal-Signature`
     * using constant-time `hash_equals` and configurable replay tolerance (default ±300s).
     *
     * @param array<string, string|list<string>|null> $headers
     * @return array{
     *     valid: bool,
     *     deliveryId?: string,
     *     timestamp?: int,
     *     code?: string,
     *     reason?: string
     * }
     */
    public static function verifyWebhookSignature(
        #[\SensitiveParameter] string $secret,
        string $rawBody,
        array $headers,
        int $toleranceSeconds = self::DEFAULT_TOLERANCE_SECONDS,
        ?int $nowSeconds = null,
    ): array {
        if (strlen($secret) < self::MIN_WEBHOOK_SECRET_LENGTH) {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'invalid_or_missing_secret',
            ];
        }

        [$tsOk, $rawTs, $tsErrReason] = self::getSingleHeaderCaseInsensitive($headers, self::HEADER_TIMESTAMP);
        if (!$tsOk) {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => $tsErrReason,
            ];
        }

        [$delivOk, $rawDeliveryId, $delivErrReason] = self::getSingleHeaderCaseInsensitive($headers, self::HEADER_DELIVERY_ID);
        if (!$delivOk) {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => $delivErrReason,
            ];
        }

        [$sigOk, $rawSig, $sigErrReason] = self::getSingleHeaderCaseInsensitive($headers, self::HEADER_SIGNATURE);
        if (!$sigOk) {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => $sigErrReason,
            ];
        }

        $tsStr = trim((string) ($rawTs ?? ''));
        $deliveryId = trim((string) ($rawDeliveryId ?? ''));
        $signature = trim((string) ($rawSig ?? ''));

        if ($tsStr === '') {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'missing_timestamp_header',
            ];
        }
        if ($deliveryId === '') {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'missing_delivery_id_header',
            ];
        }
        if (preg_match(self::UUID_PATTERN, $deliveryId) !== 1) {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'invalid_delivery_id_uuid',
            ];
        }
        if ($signature === '') {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'missing_signature_header',
            ];
        }

        if (preg_match(self::INTEGER_PATTERN, $tsStr) !== 1) {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'invalid_timestamp_format',
            ];
        }

        $parsedTs = filter_var($tsStr, FILTER_VALIDATE_INT);
        if ($parsedTs === false || $parsedTs <= 0) {
            return [
                'valid' => false,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'invalid_timestamp_value',
            ];
        }
        $timestamp = (int) $parsedTs;

        if ($toleranceSeconds < 0) {
            return [
                'valid' => false,
                'deliveryId' => $deliveryId,
                'timestamp' => $timestamp,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'invalid_tolerance_parameters',
            ];
        }

        $now = $nowSeconds ?? time();
        if (abs($now - $timestamp) > $toleranceSeconds) {
            return [
                'valid' => false,
                'deliveryId' => $deliveryId,
                'timestamp' => $timestamp,
                'code' => Constants::ERR_CODE_WEBHOOK_REPLAY_EXPIRED,
                'reason' => 'timestamp_outside_tolerance',
            ];
        }

        if (!str_starts_with($signature, self::SIGNATURE_PREFIX)) {
            return [
                'valid' => false,
                'deliveryId' => $deliveryId,
                'timestamp' => $timestamp,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'invalid_signature_version',
            ];
        }

        $providedHex = substr($signature, strlen(self::SIGNATURE_PREFIX));
        if (preg_match(self::HEX_64_PATTERN, $providedHex) !== 1) {
            return [
                'valid' => false,
                'deliveryId' => $deliveryId,
                'timestamp' => $timestamp,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'invalid_signature_format',
            ];
        }

        $expectedMac = hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret, true);
        $providedMac = hex2bin($providedHex);
        if ($providedMac === false || !hash_equals($expectedMac, $providedMac)) {
            return [
                'valid' => false,
                'deliveryId' => $deliveryId,
                'timestamp' => $timestamp,
                'code' => Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID,
                'reason' => 'signature_mismatch',
            ];
        }

        return [
            'valid' => true,
            'deliveryId' => $deliveryId,
            'timestamp' => $timestamp,
        ];
    }

    /**
     * Assert that a webhook delivery has a valid HMAC-SHA256 signature and timestamp,
     * returning `['deliveryId' => string, 'timestamp' => int]` or throwing `LawApiException`.
     *
     * @param array<string, string|list<string>|null> $headers
     * @return array{deliveryId: string, timestamp: int}
     */
    public static function assertValidWebhookSignature(
        #[\SensitiveParameter] string $secret,
        string $rawBody,
        array $headers,
        int $toleranceSeconds = self::DEFAULT_TOLERANCE_SECONDS,
        ?int $nowSeconds = null,
    ): array {
        $result = self::verifyWebhookSignature($secret, $rawBody, $headers, $toleranceSeconds, $nowSeconds);
        if (
            !$result['valid'] ||
            !isset($result['deliveryId']) ||
            !isset($result['timestamp'])
        ) {
            $code = $result['code'] ?? Constants::ERR_CODE_WEBHOOK_SIGNATURE_INVALID;
            $reason = $result['reason'] ?? 'invalid_signature';
            $details = ['reason' => $reason];
            if (isset($result['deliveryId'])) {
                $details['deliveryId'] = $result['deliveryId'];
            }
            if (isset($result['timestamp'])) {
                $details['timestamp'] = $result['timestamp'];
            }

            throw new LawApiException(
                sprintf('Webhook signature verification failed (%s): %s', $code, $reason),
                401,
                $code,
                null,
                null,
                $details,
            );
        }

        return [
            'deliveryId' => $result['deliveryId'],
            'timestamp' => $result['timestamp'],
        ];
    }

    /**
     * Decode and validate a Legal Watch webhook JSON payload.
     *
     * @return array<string, mixed>
     */
    public static function parseWebhookEvent(string $rawBody): array
    {
        try {
            $decoded = json_decode($rawBody, true, 512, JSON_THROW_ON_ERROR);
        } catch (\JsonException $e) {
            throw new \InvalidArgumentException('Invalid webhook event JSON: ' . $e->getMessage(), 0, $e);
        }

        if (!is_array($decoded) || array_is_list($decoded)) {
            throw new \InvalidArgumentException('Webhook event payload must be a JSON object.');
        }

        $eventType = $decoded['event_type'] ?? null;
        $deliveryId = $decoded['delivery_id'] ?? null;
        $occurredAt = $decoded['occurred_at'] ?? null;
        if (!is_string($eventType) || $eventType === '' || !is_string($deliveryId) || $deliveryId === '' || !is_string($occurredAt) || $occurredAt === '') {
            throw new \InvalidArgumentException('Webhook event missing required event_type, delivery_id, or occurred_at.');
        }

        return $decoded;
    }

    /**
     * @param array<string, mixed> $headers
     * @return array{0: bool, 1: ?string, 2: ?string}
     */
    private static function getSingleHeaderCaseInsensitive(array $headers, string $targetName): array
    {
        $lowerTarget = strtolower($targetName);
        $values = [];

        foreach ($headers as $key => $val) {
            if (strtolower((string) $key) !== $lowerTarget || $val === null) {
                continue;
            }
            if (is_array($val)) {
                foreach ($val as $item) {
                    if ($item !== null) {
                        $values[] = (string) $item;
                    }
                }
            } else {
                $values[] = (string) $val;
            }
        }

        if (count($values) > 1) {
            return [false, null, sprintf('duplicate_%s_header', $lowerTarget)];
        }
        if ($values === []) {
            return [true, null, null];
        }
        if (str_contains($values[0], ',')) {
            return [false, null, sprintf('duplicate_%s_header', $lowerTarget)];
        }

        return [true, $values[0], null];
    }

    private static function generateUuidV4(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);

        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }
    }
}

if (!function_exists('Dos\\Law\\signWebhookPayload')) {
    function computeWebhookSignature(#[\SensitiveParameter] string $secret, int|string $timestampSec, string $rawBody): string
    {
        return Webhooks::computeWebhookSignature($secret, $timestampSec, $rawBody);
    }

    /**
     * @return array{
     *     timestampSec: int,
     *     deliveryId: string,
     *     signature: string,
     *     headers: array{
     *         X-DOS-Legal-Timestamp: string,
     *         X-DOS-Legal-Delivery-Id: string,
     *         X-DOS-Legal-Signature: string
     *     }
     * }
     */
    function signWebhookPayload(
        #[\SensitiveParameter] string $secret,
        string $rawBody,
        ?int $timestampSec = null,
        ?string $deliveryId = null,
    ): array {
        return Webhooks::signWebhookPayload($secret, $rawBody, $timestampSec, $deliveryId);
    }

    /**
     * @param array<string, string|list<string>|null> $headers
     * @return array{
     *     valid: bool,
     *     deliveryId?: string,
     *     timestamp?: int,
     *     code?: string,
     *     reason?: string
     * }
     */
    function verifyWebhookSignature(
        #[\SensitiveParameter] string $secret,
        string $rawBody,
        array $headers,
        int $toleranceSeconds = Webhooks::DEFAULT_TOLERANCE_SECONDS,
        ?int $nowSeconds = null,
    ): array {
        return Webhooks::verifyWebhookSignature($secret, $rawBody, $headers, $toleranceSeconds, $nowSeconds);
    }

    /**
     * @param array<string, string|list<string>|null> $headers
     * @return array{deliveryId: string, timestamp: int}
     */
    function assertValidWebhookSignature(
        #[\SensitiveParameter] string $secret,
        string $rawBody,
        array $headers,
        int $toleranceSeconds = Webhooks::DEFAULT_TOLERANCE_SECONDS,
        ?int $nowSeconds = null,
    ): array {
        return Webhooks::assertValidWebhookSignature($secret, $rawBody, $headers, $toleranceSeconds, $nowSeconds);
    }

    /**
     * @return array<string, mixed>
     */
    function parseWebhookEvent(string $rawBody): array
    {
        return Webhooks::parseWebhookEvent($rawBody);
    }
}
