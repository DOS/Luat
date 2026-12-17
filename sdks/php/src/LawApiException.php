<?php

declare(strict_types=1);

namespace Dos\Law;

/**
 * Exception thrown by DOS Legal REST v1, Streamable HTTP MCP 2025-03-26,
 * and Webhook signature assertion helpers, with automatic API key sanitization.
 */
class LawApiException extends \RuntimeException
{
    public readonly int $httpStatus;
    public readonly ?string $errorCode;
    public readonly ?string $requestId;
    public readonly ?int $retryAfterSeconds;

    /** @var array<string, mixed> */
    public readonly array $details;

    /**
     * @param array<string, mixed> $details
     * @param list<string> $redactSecrets
     */
    public function __construct(
        string $message,
        int $httpStatus = 0,
        ?string $errorCode = null,
        ?string $requestId = null,
        ?int $retryAfterSeconds = null,
        array $details = [],
        ?\Throwable $previous = null,
        #[\SensitiveParameter] array $redactSecrets = [],
    ) {
        $safeMessage = self::sanitizeString($message, $redactSecrets);
        /** @var array<string, mixed> $safeDetails */
        $safeDetails = self::sanitizeValue($details, $redactSecrets);

        parent::__construct($safeMessage, $httpStatus, $previous);

        $this->httpStatus = $httpStatus;
        $this->errorCode = $errorCode !== null && $errorCode !== ''
            ? self::sanitizeString($errorCode, $redactSecrets)
            : null;
        $this->requestId = $requestId !== null && trim($requestId) !== ''
            ? self::sanitizeString(trim($requestId), $redactSecrets)
            : null;
        $this->retryAfterSeconds = $retryAfterSeconds;
        $this->details = $safeDetails;
    }

    /**
     * Scrub API keys, Bearer tokens, and explicit secrets from error strings.
     *
     * @param list<string> $extraSecrets
     */
    public static function sanitizeString(string $value, #[\SensitiveParameter] array $extraSecrets = []): string
    {
        $sanitized = $value;
        foreach ($extraSecrets as $secret) {
            if ($secret !== '' && str_contains($sanitized, $secret)) {
                $sanitized = str_replace($secret, '[REDACTED]', $sanitized);
            }
        }

        $sanitized = preg_replace('/(Bearer\s+)[A-Za-z0-9._-]+/i', '$1[REDACTED]', $sanitized) ?? $sanitized;
        $sanitized = preg_replace('/dos_sk_[A-Za-z0-9_-]{4,}/', 'dos_sk_[REDACTED]', $sanitized) ?? $sanitized;
        $sanitized = preg_replace(
            '/((?:authorization|x-api-key)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+/i',
            '$1[REDACTED]',
            $sanitized
        ) ?? $sanitized;

        return $sanitized;
    }

    /**
     * Recursively scrub secrets from structured error details.
     *
     * @param list<string> $extraSecrets
     */
    public static function sanitizeValue(mixed $value, #[\SensitiveParameter] array $extraSecrets = []): mixed
    {
        if (is_string($value)) {
            return self::sanitizeString($value, $extraSecrets);
        }
        if (is_array($value)) {
            $out = [];
            foreach ($value as $k => $v) {
                $safeKey = is_string($k) ? self::sanitizeString($k, $extraSecrets) : $k;
                $out[$safeKey] = self::sanitizeValue($v, $extraSecrets);
            }
            return $out;
        }
        return $value;
    }
}
