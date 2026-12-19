//! Bounded, thread-safe `delivery_id` deduplication cache with TTL eviction.
//!
//! Used by [`crate::webhook_guard::WebhookGuard`] to guarantee idempotent
//! processing of Legal Watch and Business Risk webhook deliveries without
//! unbounded memory growth.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

/// Default maximum number of distinct `delivery_id` entries retained in memory.
pub const DEFAULT_CACHE_MAX_ENTRIES: usize = 10_000;

/// Default TTL in seconds for retained `delivery_id` entries (10 minutes = 2x default 300s replay window).
pub const DEFAULT_CACHE_TTL_SECONDS: u64 = 600;

#[derive(Debug)]
struct ReplayCacheInner {
    entries: HashMap<String, i64>,
    order: VecDeque<(String, i64)>,
}

/// Thread-safe, bounded `delivery_id` replay deduplication cache with TTL eviction.
#[derive(Debug)]
pub struct ReplayCache {
    max_entries: usize,
    ttl_seconds: u64,
    inner: Mutex<ReplayCacheInner>,
}

impl ReplayCache {
    /// Creates a new bounded replay cache.
    ///
    /// Both `max_entries` and `ttl_seconds` are clamped to at least `1`.
    pub fn new(max_entries: usize, ttl_seconds: u64) -> Self {
        Self {
            max_entries: max_entries.max(1),
            ttl_seconds: ttl_seconds.max(1),
            inner: Mutex::new(ReplayCacheInner {
                entries: HashMap::new(),
                order: VecDeque::new(),
            }),
        }
    }

    /// Creates a cache with default capacity (`10_000`) and TTL (`600` seconds).
    pub fn with_defaults() -> Self {
        Self::new(DEFAULT_CACHE_MAX_ENTRIES, DEFAULT_CACHE_TTL_SECONDS)
    }

    /// Returns the configured maximum entry capacity.
    pub fn max_entries(&self) -> usize {
        self.max_entries
    }

    /// Returns the configured TTL in seconds.
    pub fn ttl_seconds(&self) -> u64 {
        self.ttl_seconds
    }

    /// Returns the current number of active entries (without running eviction).
    pub fn len(&self) -> usize {
        let guard = self.lock_inner();
        guard.entries.len()
    }

    /// Reports whether the cache currently has zero entries.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Atomically checks whether `delivery_id` has been seen within the TTL window,
    /// recording it if fresh.
    ///
    /// Returns `true` if `delivery_id` is **fresh** (newly recorded) and `false` if it
    /// is a **duplicate** within the active TTL window.
    pub fn check_and_record(&self, delivery_id: &str, now_sec: i64) -> bool {
        let normalized = delivery_id.trim().to_ascii_lowercase();
        let mut guard = self.lock_inner();

        self.evict_expired_locked(&mut guard, now_sec);

        if let Some(&seen_at) = guard.entries.get(&normalized) {
            if !self.is_expired(seen_at, now_sec) {
                return false;
            }
            guard.entries.remove(&normalized);
        }

        while guard.entries.len() >= self.max_entries {
            if let Some((oldest_id, oldest_ts)) = guard.order.pop_front() {
                if guard.entries.get(&oldest_id) == Some(&oldest_ts) {
                    guard.entries.remove(&oldest_id);
                }
            } else {
                guard.entries.clear();
                break;
            }
        }

        guard.entries.insert(normalized.clone(), now_sec);
        guard.order.push_back((normalized, now_sec));
        true
    }

    /// Convenience wrapper around [`Self::check_and_record`] using the current system clock.
    pub fn check_and_record_now(&self, delivery_id: &str) -> bool {
        self.check_and_record(delivery_id, current_unix_seconds())
    }

    /// Explicitly evicts all expired entries as of `now_sec` and returns how many were removed.
    pub fn prune(&self, now_sec: i64) -> usize {
        let mut guard = self.lock_inner();
        let before = guard.entries.len();
        self.evict_expired_locked(&mut guard, now_sec);
        before.saturating_sub(guard.entries.len())
    }

    fn is_expired(&self, seen_at: i64, now_sec: i64) -> bool {
        now_sec >= seen_at && now_sec.saturating_sub(seen_at) as u64 >= self.ttl_seconds
    }

    fn evict_expired_locked(&self, guard: &mut ReplayCacheInner, now_sec: i64) {
        while let Some((front_id, front_ts)) = guard.order.front() {
            if !self.is_expired(*front_ts, now_sec) {
                break;
            }
            let id = front_id.clone();
            let ts = *front_ts;
            guard.order.pop_front();
            if guard.entries.get(&id) == Some(&ts) {
                guard.entries.remove(&id);
            }
        }
    }

    fn lock_inner(&self) -> std::sync::MutexGuard<'_, ReplayCacheInner> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl Default for ReplayCache {
    fn default() -> Self {
        Self::with_defaults()
    }
}

pub(crate) fn current_unix_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
