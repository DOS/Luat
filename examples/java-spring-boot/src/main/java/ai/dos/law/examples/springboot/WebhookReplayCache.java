package ai.dos.law.examples.springboot;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/**
 * Thread-safe, bounded in-memory deduplication cache for Legal Watch {@code delivery_id} values
 * with deterministic TTL eviction.
 *
 * <p>Protects webhook handlers from replay and duplicate delivery storms without unbounded heap
 * growth. UUID identifiers are normalized to lowercase so case variants cannot bypass replay
 * detection.
 */
public final class WebhookReplayCache {

    /** Default maximum number of tracked delivery IDs in memory. */
    public static final int DEFAULT_MAX_ENTRIES = 10_000;

    /** Default TTL matching a 10-minute deduplication window (2x the +/-5m signature tolerance). */
    public static final Duration DEFAULT_TTL = Duration.ofMinutes(10);

    private final int maxEntries;
    private final Duration ttl;
    private final Clock clock;
    private final LinkedHashMap<String, Instant> seenDeliveries;

    /**
     * Creates a replay cache with default bounds (10,000 entries, 10-minute TTL, UTC system clock).
     */
    public WebhookReplayCache() {
        this(DEFAULT_MAX_ENTRIES, DEFAULT_TTL, Clock.systemUTC());
    }

    /**
     * Creates a replay cache with custom capacity and TTL using the UTC system clock.
     *
     * @param maxEntries maximum number of cached delivery IDs (must be &gt; 0)
     * @param ttl        time-to-live for each delivery ID (must be positive)
     */
    public WebhookReplayCache(int maxEntries, Duration ttl) {
        this(maxEntries, ttl, Clock.systemUTC());
    }

    /**
     * Creates a replay cache with custom capacity, TTL, and clock (for deterministic testing).
     *
     * @param maxEntries maximum number of cached delivery IDs (must be &gt; 0)
     * @param ttl        time-to-live for each delivery ID (must be positive)
     * @param clock      time source used for TTL expiration
     */
    public WebhookReplayCache(int maxEntries, Duration ttl, Clock clock) {
        if (maxEntries <= 0) {
            throw new IllegalArgumentException("maxEntries must be positive (got " + maxEntries + ")");
        }
        Objects.requireNonNull(ttl, "ttl must not be null");
        if (ttl.isZero() || ttl.isNegative()) {
            throw new IllegalArgumentException("ttl must be positive");
        }
        this.maxEntries = maxEntries;
        this.ttl = ttl;
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.seenDeliveries = new LinkedHashMap<>(Math.min(maxEntries, 256), 0.75f, false);
    }

    /**
     * Atomically checks whether {@code deliveryId} has already been processed within the active
     * TTL window and records it if new.
     *
     * @param deliveryId unique {@code X-DOS-Legal-Delivery-Id} value
     * @return {@code true} if {@code deliveryId} is new and has been recorded;
     *         {@code false} if it is a duplicate within the TTL window
     */
    public synchronized boolean markIfNew(String deliveryId) {
        String key = normalizeKey(deliveryId);
        Instant now = clock.instant();
        evictExpiredLocked(now);

        Instant expiresAt = seenDeliveries.get(key);
        if (expiresAt != null && expiresAt.isAfter(now)) {
            return false;
        }

        if (seenDeliveries.size() >= maxEntries) {
            Iterator<Map.Entry<String, Instant>> oldest = seenDeliveries.entrySet().iterator();
            if (oldest.hasNext()) {
                oldest.next();
                oldest.remove();
            }
        }

        seenDeliveries.put(key, now.plus(ttl));
        return true;
    }

    /**
     * Reports whether {@code deliveryId} is currently present and unexpired in the cache.
     */
    public synchronized boolean contains(String deliveryId) {
        String key = normalizeKey(deliveryId);
        Instant now = clock.instant();
        evictExpiredLocked(now);
        Instant expiresAt = seenDeliveries.get(key);
        return expiresAt != null && expiresAt.isAfter(now);
    }

    /**
     * Returns the current number of unexpired entries in the cache.
     */
    public synchronized int size() {
        evictExpiredLocked(clock.instant());
        return seenDeliveries.size();
    }

    /**
     * Returns the configured maximum entry bound.
     */
    public int getMaxEntries() {
        return maxEntries;
    }

    /**
     * Returns the configured TTL duration.
     */
    public Duration getTtl() {
        return ttl;
    }

    /**
     * Removes {@code deliveryId} from the cache so a failed downstream handler can allow a retry.
     */
    public synchronized void forget(String deliveryId) {
        if (deliveryId == null || deliveryId.isBlank()) {
            return;
        }
        seenDeliveries.remove(normalizeKey(deliveryId));
    }

    /**
     * Clears all entries from the cache.
     */
    public synchronized void clear() {
        seenDeliveries.clear();
    }

    private void evictExpiredLocked(Instant now) {
        // Entries are stored in insertion order with a uniform TTL, so expiration timestamps
        // are monotonically non-decreasing; stop scanning at the first unexpired entry.
        Iterator<Map.Entry<String, Instant>> it = seenDeliveries.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Instant> entry = it.next();
            if (!entry.getValue().isAfter(now)) {
                it.remove();
            } else {
                break;
            }
        }
    }

    private static String normalizeKey(String deliveryId) {
        if (deliveryId == null || deliveryId.isBlank()) {
            throw new IllegalArgumentException("deliveryId must not be null or blank");
        }
        return deliveryId.trim().toLowerCase(Locale.ROOT);
    }
}
