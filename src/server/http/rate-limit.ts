/** In-memory token bucket per key. Per-instance only; swap for Redis when running multiple replicas. */
export class TokenBucket {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    private capacity: number,
    private refillPerSecond: number,
  ) {}

  take(key: string): { ok: boolean; retryAfter: number } {
    const now = Date.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: now };
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.at) / 1000) * this.refillPerSecond);
    b.at = now;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.buckets.set(key, b);
    if (this.buckets.size > 10_000) this.buckets.delete(this.buckets.keys().next().value!);
    return { ok, retryAfter: ok ? 0 : Math.ceil((1 - b.tokens) / this.refillPerSecond) };
  }
}

export const apiKeyLimiter = new TokenBucket(600, 10);
export const webhookLimiter = new TokenBucket(1200, 20);
export const loginLimiter = new TokenBucket(10, 10 / 60);

/**
 * Client IP for rate limiting. Trust assumption: the app runs behind a platform or reverse proxy that
 * sets (overwrites) `x-vercel-forwarded-for` / `x-real-ip` itself, so clients can't choose the value.
 * `X-Forwarded-For` is never used: clients can append arbitrary entries to it. If the app is exposed
 * directly (no proxy), these headers are client-controlled too and the edge must strip them; when they
 * are absent every client shares the "unknown" IP, so the limit is effectively per email.
 */
export function clientIp(req: Request): string {
  return req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip")?.trim() || "unknown";
}
