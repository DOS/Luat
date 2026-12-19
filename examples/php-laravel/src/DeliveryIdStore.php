<?php

declare(strict_types=1);

namespace Dos\Law\Examples\Laravel;

/**
 * Bounded in-memory webhook `delivery_id` deduplication store with TTL eviction.
 *
 * Designed for single-process testing, CLI workers, and local verification with
 * zero third-party dependencies. For multi-worker PHP-FPM, Swoole, or Laravel
 * Octane deployments, replace or back this store with an atomic Redis `SET NX EX`
 * or database unique-index table keyed by lowercase `delivery_id`.
 */
final class DeliveryIdStore
{
    public const DEFAULT_TTL_SECONDS = 600;
    public const DEFAULT_MAX_ENTRIES = 10_000;

    private int $ttlSeconds;
    private int $maxEntries;

    /** @var callable(): int */
    private $clock;

    /**
     * Map of normalized lowercase `delivery_id` => expiration Unix timestamp (inclusive).
     * Insertion order is preserved by PHP arrays for O(1) FIFO eviction at capacity.
     *
     * @var array<string, int>
     */
    private array $entries = [];

    /**
     * @param ?callable(): int $clock Optional wall-clock provider returning Unix epoch seconds.
     */
    public function __construct(
        int $ttlSeconds = self::DEFAULT_TTL_SECONDS,
        int $maxEntries = self::DEFAULT_MAX_ENTRIES,
        ?callable $clock = null,
    ) {
        if ($ttlSeconds < 1) {
            throw new \InvalidArgumentException(
                sprintf('DeliveryIdStore ttlSeconds must be at least 1, got %d', $ttlSeconds)
            );
        }
        if ($maxEntries < 1) {
            throw new \InvalidArgumentException(
                sprintf('DeliveryIdStore maxEntries must be at least 1, got %d', $maxEntries)
            );
        }

        $this->ttlSeconds = $ttlSeconds;
        $this->maxEntries = $maxEntries;
        $this->clock = $clock ?? static fn (): int => time();
    }

    /**
     * Return the configured TTL window in seconds.
     */
    public function ttlSeconds(): int
    {
        return $this->ttlSeconds;
    }

    /**
     * Return true if `$deliveryId` is currently active (unexpired) in the store.
     */
    public function isDuplicate(string $deliveryId, ?int $nowSeconds = null): bool
    {
        $key = self::normalizeId($deliveryId);
        $now = $nowSeconds ?? ($this->clock)();
        $this->prune($now);

        return isset($this->entries[$key]);
    }

    /**
     * Atomically check and record `$deliveryId`.
     *
     * Returns `true` when `$deliveryId` is new and has been stored, or `false`
     * when it is already active within its TTL window (replay / duplicate).
     */
    public function remember(string $deliveryId, ?int $nowSeconds = null): bool
    {
        $key = self::normalizeId($deliveryId);
        $now = $nowSeconds ?? ($this->clock)();
        $this->prune($now);

        if (isset($this->entries[$key])) {
            return false;
        }

        while (count($this->entries) >= $this->maxEntries) {
            $oldestKey = array_key_first($this->entries);
            if ($oldestKey === null) {
                break;
            }
            unset($this->entries[$oldestKey]);
        }

        $this->entries[$key] = $now + $this->ttlSeconds;

        return true;
    }

    /**
     * Remove a recorded `$deliveryId` (for example, when downstream handling fails
     * and upstream webhook retry should be permitted).
     */
    public function forget(string $deliveryId): void
    {
        $key = self::normalizeId($deliveryId);
        unset($this->entries[$key]);
    }

    /**
     * Evict all expired entries as of `$nowSeconds` and return the count evicted.
     */
    public function prune(?int $nowSeconds = null): int
    {
        $now = $nowSeconds ?? ($this->clock)();
        $evicted = 0;

        foreach ($this->entries as $key => $expiresAt) {
            if ($expiresAt <= $now) {
                unset($this->entries[$key]);
                $evicted++;
            }
        }

        return $evicted;
    }

    /**
     * Return the number of active (unexpired) entries currently stored.
     */
    public function count(?int $nowSeconds = null): int
    {
        $this->prune($nowSeconds);

        return count($this->entries);
    }

    private static function normalizeId(string $deliveryId): string
    {
        $normalized = strtolower(trim($deliveryId));
        if ($normalized === '') {
            throw new \InvalidArgumentException('DeliveryIdStore requires a non-empty deliveryId.');
        }

        return $normalized;
    }
}
