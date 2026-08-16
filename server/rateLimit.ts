import type { RequestHandler } from "express";

// Dependency-free fixed-window rate limiter for the Express layer.
//
// Keyed on req.ip, which only reflects X-Forwarded-For when "trust proxy" is
// set (see startServer: app.set("trust proxy", ENV.trustedProxyHops)), so the
// limiter cannot be bypassed by spoofing forwarded headers and still keys
// correctly behind a real proxy. Entries expire with their window and are
// swept once the map grows, so memory stays bounded without a timer.
//
// Window boundaries are per-key, not global: the first request from a key
// opens its window. Good enough for brute-force and abuse protection; a
// sliding window or shared store is only needed at multi-instance scale.

interface WindowEntry {
  count: number;
  windowStart: number;
}

const SWEEP_THRESHOLD = 10_000;

export function createRateLimiter(options: { windowMs: number; max: number; name?: string }): RequestHandler {
  const { windowMs, max, name = "requests" } = options;
  const windows = new Map<string, WindowEntry>();

  const sweep = (now: number) => {
    windows.forEach((entry, key) => {
      if (now - entry.windowStart >= windowMs) windows.delete(key);
    });
  };

  return (req, res, next) => {
    const now = Date.now();
    if (windows.size > SWEEP_THRESHOLD) sweep(now);
    const key = req.ip ?? req.socket.remoteAddress ?? "unknown";
    let entry = windows.get(key);
    if (!entry || now - entry.windowStart >= windowMs) {
      entry = { count: 0, windowStart: now };
      windows.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const retryAfterSeconds = Math.max(1, Math.ceil((entry.windowStart + windowMs - now) / 1000));
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(retryAfterSeconds));
    if (entry.count > max) {
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({ error: `Too many ${name}. Try again in ${retryAfterSeconds}s.` });
      return;
    }
    next();
  };
}
