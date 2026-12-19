namespace Dos.Law.AspNetCore;

/// <summary>
/// Thread-safe, memory-bounded <c>delivery_id</c> deduplication cache with TTL eviction
/// for DOS Legal Watch webhook idempotency.
/// </summary>
public sealed class WebhookReplayCache
{
    private readonly TimeSpan _ttl;
    private readonly int _maxEntries;
    private readonly TimeProvider _timeProvider;
    private readonly object _gate = new();
    private readonly Dictionary<string, LinkedListNode<CacheEntry>> _entries = new(StringComparer.OrdinalIgnoreCase);
    private readonly LinkedList<CacheEntry> _insertionOrder = new();

    private readonly record struct CacheEntry(string DeliveryId, DateTimeOffset ExpiresAt);

    /// <summary>
    /// Initializes a new <see cref="WebhookReplayCache"/>.
    /// </summary>
    /// <param name="ttl">Duration for which a seen <c>delivery_id</c> is rejected as a replay.</param>
    /// <param name="maxEntries">Maximum number of delivery IDs retained in memory (must be &gt; 0).</param>
    /// <param name="timeProvider">Optional clock abstraction for deterministic testing.</param>
    public WebhookReplayCache(
        TimeSpan? ttl = null,
        int maxEntries = 10_000,
        TimeProvider? timeProvider = null)
    {
        var resolvedTtl = ttl ?? TimeSpan.FromMinutes(10);
        if (resolvedTtl <= TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(ttl), "Replay cache TTL must be positive.");
        }

        if (maxEntries <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(maxEntries), "Replay cache maxEntries must be greater than zero.");
        }

        _ttl = resolvedTtl;
        _maxEntries = maxEntries;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    /// <summary>
    /// Current number of cached delivery identifiers (excluding expired entries purged on access).
    /// </summary>
    public int Count
    {
        get
        {
            lock (_gate)
            {
                EvictExpiredLocked(_timeProvider.GetUtcNow());
                return _entries.Count;
            }
        }
    }

    /// <summary>
    /// Maximum configured entry capacity.
    /// </summary>
    public int MaxEntries => _maxEntries;

    /// <summary>
    /// Attempts to claim a <c>delivery_id</c> for first-time processing.
    /// Returns <see langword="true"/> if newly claimed; <see langword="false"/> if blank or already seen within TTL.
    /// </summary>
    public bool TryClaim(string? deliveryId)
    {
        if (string.IsNullOrWhiteSpace(deliveryId))
        {
            return false;
        }

        var normalized = deliveryId.Trim();
        var now = _timeProvider.GetUtcNow();

        lock (_gate)
        {
            EvictExpiredLocked(now);

            if (_entries.TryGetValue(normalized, out var existing))
            {
                if (existing.Value.ExpiresAt > now)
                {
                    return false;
                }

                _insertionOrder.Remove(existing);
                _entries.Remove(normalized);
            }

            while (_entries.Count >= _maxEntries && _insertionOrder.First is { } oldest)
            {
                _insertionOrder.RemoveFirst();
                _entries.Remove(oldest.Value.DeliveryId);
            }

            var node = _insertionOrder.AddLast(new CacheEntry(normalized, now + _ttl));
            _entries[normalized] = node;
            return true;
        }
    }

    private void EvictExpiredLocked(DateTimeOffset now)
    {
        // Entries are inserted with a constant TTL, so insertion order is monotonically non-decreasing in ExpiresAt.
        while (_insertionOrder.First is { } head && head.Value.ExpiresAt <= now)
        {
            _insertionOrder.RemoveFirst();
            _entries.Remove(head.Value.DeliveryId);
        }
    }
}
