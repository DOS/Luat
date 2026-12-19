// Package doslawguard provides zero-dependency Go net/http middleware and
// fail-closed HTTP handlers for DOS Legal Watch HMAC-SHA256 webhooks,
// Vietnamese e-invoice vendor risk checks, and legal citation / regulatory
// impact audits.
package doslawguard

import (
	"container/list"
	"strings"
	"sync"
	"time"
)

const (
	// DefaultReplayCacheTTL retains seen delivery IDs for 10 minutes (2x the
	// default 5-minute webhook replay tolerance window).
	DefaultReplayCacheTTL = 10 * time.Minute

	// DefaultReplayCacheMaxEntries caps memory growth under high webhook volume.
	DefaultReplayCacheMaxEntries = 10_000
)

type replayEntry struct {
	key       string
	expiresAt time.Time
}

// ReplayCache is a concurrency-safe, bounded TTL cache used to deduplicate
// X-DOS-Legal-Delivery-Id values and prevent replay attacks within the
// accepted webhook timestamp window.
type ReplayCache struct {
	mu         sync.Mutex
	ttl        time.Duration
	maxEntries int
	now        func() time.Time
	entries    map[string]*list.Element
	order      *list.List
}

// NewReplayCache creates a bounded TTL deduplication cache.
// Non-positive ttl or maxEntries fall back to safe defaults.
func NewReplayCache(ttl time.Duration, maxEntries int, nowFn func() time.Time) *ReplayCache {
	if ttl <= 0 {
		ttl = DefaultReplayCacheTTL
	}
	if maxEntries <= 0 {
		maxEntries = DefaultReplayCacheMaxEntries
	}
	if nowFn == nil {
		nowFn = time.Now
	}
	return &ReplayCache{
		ttl:        ttl,
		maxEntries: maxEntries,
		now:        nowFn,
		entries:    make(map[string]*list.Element),
		order:      list.New(),
	}
}

func normalizeDeliveryKey(deliveryID string) string {
	return strings.ToLower(strings.TrimSpace(deliveryID))
}

// MarkSeen atomically checks whether deliveryID has already been recorded
// within its TTL. It returns true if deliveryID is a duplicate (already seen),
// or false if it was newly recorded.
func (c *ReplayCache) MarkSeen(deliveryID string) bool {
	key := normalizeDeliveryKey(deliveryID)
	if key == "" {
		return false
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.now()
	c.evictExpiredLocked(now)

	if elem, exists := c.entries[key]; exists {
		entry := elem.Value.(*replayEntry)
		if now.Before(entry.expiresAt) {
			return true
		}
		c.order.Remove(elem)
		delete(c.entries, key)
	}

	for len(c.entries) >= c.maxEntries {
		oldest := c.order.Front()
		if oldest == nil {
			break
		}
		c.order.Remove(oldest)
		delete(c.entries, oldest.Value.(*replayEntry).key)
	}

	elem := c.order.PushBack(&replayEntry{
		key:       key,
		expiresAt: now.Add(c.ttl),
	})
	c.entries[key] = elem
	return false
}

// Forget removes deliveryID from the cache. Middleware calls Forget when a
// downstream webhook handler fails with a 5xx status so upstream retries are
// not rejected with 409 Conflict.
func (c *ReplayCache) Forget(deliveryID string) {
	key := normalizeDeliveryKey(deliveryID)
	if key == "" {
		return
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if elem, exists := c.entries[key]; exists {
		c.order.Remove(elem)
		delete(c.entries, key)
	}
}

// Contains reports whether deliveryID is currently present and unexpired in the cache.
func (c *ReplayCache) Contains(deliveryID string) bool {
	key := normalizeDeliveryKey(deliveryID)
	if key == "" {
		return false
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	now := c.now()
	elem, exists := c.entries[key]
	if !exists {
		return false
	}
	entry := elem.Value.(*replayEntry)
	if !now.Before(entry.expiresAt) {
		c.order.Remove(elem)
		delete(c.entries, key)
		return false
	}
	return true
}

// Len returns the number of unexpired entries currently stored in the cache.
func (c *ReplayCache) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.evictExpiredLocked(c.now())
	return len(c.entries)
}

func (c *ReplayCache) evictExpiredLocked(now time.Time) {
	for {
		front := c.order.Front()
		if front == nil {
			return
		}
		entry := front.Value.(*replayEntry)
		if now.Before(entry.expiresAt) {
			return
		}
		c.order.Remove(front)
		delete(c.entries, entry.key)
	}
}
