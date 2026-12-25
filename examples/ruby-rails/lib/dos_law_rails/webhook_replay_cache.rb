# frozen_string_literal: true

# Apache-2.0 — Thread-Safe Bounded TTL Replay Cache with In-Flight Locking

module DosLawRails
  # Thread-safe, bounded-capacity TTL cache for webhook `X-DOS-Legal-Delivery-Id`
  # deduplication with atomic in-flight processing locks so concurrent duplicate
  # deliveries cannot race through downstream handlers.
  #
  # Production Note (Multi-Process Puma / Unicorn / Sidekiq):
  # This in-process cache protects a single Ruby process (including multi-threaded
  # Puma workers). For multi-process or multi-node deployments, back deduplication
  # with an atomic Redis `SET NX EX` lock (`dos_law:delivery:<lowercase_uuid>`)
  # or a PostgreSQL table with `UNIQUE(delivery_id)`.
  class WebhookReplayCache
    DEFAULT_TTL_SECONDS = 600 # 10 minutes (2x default 300s replay window)
    DEFAULT_MAX_ENTRIES = 10_000

    Entry = Struct.new(:state, :expires_at, :owner, keyword_init: true)

    attr_reader :ttl_seconds, :max_entries

    def initialize(ttl_seconds: DEFAULT_TTL_SECONDS, max_entries: DEFAULT_MAX_ENTRIES, clock: nil)
      unless ttl_seconds.is_a?(Integer) && ttl_seconds >= 1
        raise ArgumentError, "WebhookReplayCache ttl_seconds must be an Integer >= 1, got #{ttl_seconds.inspect}"
      end
      unless max_entries.is_a?(Integer) && max_entries >= 1
        raise ArgumentError, "WebhookReplayCache max_entries must be an Integer >= 1, got #{max_entries.inspect}"
      end

      @ttl_seconds = ttl_seconds
      @max_entries = max_entries
      @clock = clock || -> { Time.now.to_i }
      @mutex = Mutex.new
      # Ruby Hash preserves insertion order, enabling O(1) amortized FIFO eviction.
      @entries = {}
    end

    # Atomically claim `delivery_id` as `:in_flight` before running downstream handlers.
    #
    # Returns one of:
    # - `:acquired`            — new delivery claimed; caller MUST call `mark_done` or `release`
    # - `:duplicate_in_flight` — another thread is currently processing this delivery_id
    # - `:duplicate_done`      — already processed within TTL window
    # - `:capacity_exhausted`  — all `max_entries` slots are actively `:in_flight` (fail-closed)
    def acquire(delivery_id, now: nil, owner: nil)
      key = normalize_id(delivery_id)
      @mutex.synchronize do
        current_time = resolve_now(now)
        evict_expired_locked(current_time)

        existing = @entries[key]
        if existing
          return existing.state == :in_flight ? :duplicate_in_flight : :duplicate_done
        end

        if @entries.size >= @max_entries
          return :capacity_exhausted unless evict_oldest_done_locked
        end

        @entries[key] = Entry.new(state: :in_flight, expires_at: current_time + @ttl_seconds, owner: owner)
        :acquired
      end
    end

    # Transition an in-flight `delivery_id` to `:done` (retaining TTL protection).
    # When `owner` is supplied, only the lock owner may transition the entry.
    def mark_done(delivery_id, now: nil, owner: nil)
      key = normalize_id(delivery_id)
      @mutex.synchronize do
        current_time = resolve_now(now)
        evict_expired_locked(current_time)

        existing = @entries[key]
        if existing
          return false if !owner.nil? && existing.owner != owner

          @entries.delete(key)
        elsif @entries.size >= @max_entries
          return false unless evict_oldest_done_locked
        end

        @entries[key] = Entry.new(state: :done, expires_at: current_time + @ttl_seconds, owner: nil)
        true
      end
    end

    # Release / forget `delivery_id` when a downstream handler raises or returns non-2xx.
    # When `owner` is supplied, only the lock owner can release an active `:in_flight` lock.
    def release(delivery_id, owner: nil)
      key = normalize_id(delivery_id)
      @mutex.synchronize do
        existing = @entries[key]
        return false unless existing
        return false if !owner.nil? && existing.owner != owner

        !@entries.delete(key).nil?
      end
    end
    alias forget release

    # Convenience atomic check-and-mark (`:done`) returning true if newly recorded, false if duplicate.
    def remember(delivery_id, now: nil)
      status = acquire(delivery_id, now: now)
      return false unless status == :acquired

      mark_done(delivery_id, now: now)
    end

    # Return current state (`:in_flight`, `:done`, or `nil` if absent/expired).
    def state_of(delivery_id, now: nil)
      key = normalize_id(delivery_id)
      @mutex.synchronize do
        current_time = resolve_now(now)
        evict_expired_locked(current_time)
        @entries[key]&.state
      end
    end

    def duplicate?(delivery_id, now: nil)
      !state_of(delivery_id, now: now).nil?
    end

    def size(now: nil)
      @mutex.synchronize do
        evict_expired_locked(resolve_now(now))
        @entries.size
      end
    end

    def prune(now: nil)
      @mutex.synchronize do
        evict_expired_locked(resolve_now(now))
      end
    end

    private

    def resolve_now(now)
      val = now.nil? ? @clock.call : now
      val.is_a?(Time) ? val.to_i : Integer(val)
    end

    def normalize_id(delivery_id)
      raise ArgumentError, "WebhookReplayCache requires a String delivery_id." unless delivery_id.is_a?(String)

      normalized = delivery_id.strip.downcase
      raise ArgumentError, "WebhookReplayCache requires a non-empty delivery_id." if normalized.empty?

      normalized
    end

    # Inclusive TTL boundary (`<` rather than `<=`) ensures a delivery processed at
    # `t=0` remains deduplicated at `t = ttl_seconds` (matching verifier's `<= tolerance`).
    # Active `:in_flight` locks are never expired by normal TTL so slow handlers cannot
    # be raced or have another owner's lock released out from under them.
    def evict_expired_locked(current_time)
      evicted = 0
      @entries.delete_if do |_k, entry|
        if entry.state != :in_flight && entry.expires_at < current_time
          evicted += 1
          true
        else
          false
        end
      end
      evicted
    end

    # Never evict an active `:in_flight` lock; evict only the oldest `:done` entry.
    def evict_oldest_done_locked
      @entries.each do |k, entry|
        next if entry.state == :in_flight

        @entries.delete(k)
        return true
      end
      false
    end
  end
end
