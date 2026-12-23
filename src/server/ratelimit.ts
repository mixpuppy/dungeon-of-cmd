/** Tiny in-memory fixed-window rate limiter (per key, e.g. "create:<ip>"). */
export interface RateRule {
  /** requests allowed per window */
  max: number;
  /** window length in ms (default 60s) */
  windowMs?: number;
}

export const RATE_RULES = {
  create: { max: 10 },
  join: { max: 30 },
  chat: { max: 30 },
} satisfies Record<string, RateRule>;

export type RateBucket = keyof typeof RATE_RULES;

export class RateLimiter {
  private hits = new Map<string, { start: number; n: number }>();
  constructor(
    private rules: Record<string, RateRule> = RATE_RULES,
    private now: () => number = Date.now,
  ) {}

  /** Count one request. Returns seconds to wait when over the limit, else 0. */
  take(bucket: string, who: string): number {
    const rule = this.rules[bucket];
    if (!rule) return 0;
    const win = rule.windowMs ?? 60_000;
    const key = `${bucket}:${who}`;
    const t = this.now();
    let h = this.hits.get(key);
    if (!h || t - h.start >= win) {
      h = { start: t, n: 0 };
      this.hits.set(key, h);
    }
    h.n += 1;
    if (this.hits.size > 5000) this.sweep(t);
    return h.n > rule.max ? Math.max(1, Math.ceil((h.start + win - t) / 1000)) : 0;
  }

  private sweep(t: number): void {
    for (const [k, h] of this.hits) if (t - h.start >= 60_000) this.hits.delete(k);
  }
}
