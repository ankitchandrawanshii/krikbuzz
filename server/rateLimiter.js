/**
 * Sliding-window in-memory rate limiter (5 messages per 10 seconds per user by default).
 * Cleanly bounded with periodic cleanup so memory never grows unbounded.
 */
export function createRateLimiter({ maxRequests = 5, windowMs = 10_000 } = {}) {
  const hits = new Map(); // key -> number[] timestamps

  function check(key) {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = hits.get(key) || [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= maxRequests) {
      const oldest = active[0];
      const retryAfterMs = Math.max(200, oldest + windowMs - now);
      hits.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        limit: maxRequests,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000)
      };
    }

    active.push(now);
    hits.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length),
      limit: maxRequests,
      retryAfterSeconds: 0
    };
  }

  function reset() {
    hits.clear();
  }

  const cleanup = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [k, arr] of hits.entries()) {
      const filtered = arr.filter((ts) => ts > cutoff);
      if (filtered.length === 0) hits.delete(k);
      else hits.set(k, filtered);
    }
  }, windowMs * 3);
  cleanup.unref?.();

  return { check, reset, stop: () => clearInterval(cleanup) };
}
