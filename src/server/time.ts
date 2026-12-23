import { TIMEOUT_POLICIES, type TimeoutPolicy } from '../shared/api';

export const TIMEOUT_MS: Record<TimeoutPolicy, number | null> = {
  '1m': 60_000,
  '3m': 3 * 60_000,
  '5m': 5 * 60_000,
  '10m': 10 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000,
  none: null,
};

/** Map any stored/requested value (including legacy ones like '4h') to a supported policy. */
export function normalizeTimeout(v: unknown): TimeoutPolicy {
  if (typeof v === 'string' && (TIMEOUT_POLICIES as string[]).includes(v)) return v as TimeoutPolicy;
  // Legacy policies longer than an hour fall back to the longest supported timer.
  if (typeof v === 'string' && /^\d+h$/.test(v)) return '1h';
  return '1h';
}

/** Business hours: Mon-Fri 09:00-12:00 and 13:00-18:00 (server local time). */
const WINDOWS: [number, number][] = [
  [9 * 60, 12 * 60],
  [13 * 60, 18 * 60],
];

function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 + d.getMilliseconds() / 60000;
}
function isWeekday(d: Date): boolean {
  const day = d.getDay();
  return day >= 1 && day <= 5;
}
function atMinute(d: Date, minute: number): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  return new Date(r.getTime() + minute * 60_000);
}
function nextDayStart(d: Date): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  r.setDate(r.getDate() + 1);
  return r;
}

/** Add `ms` of business time to `start`, skipping nights, lunch and weekends. */
export function addBusinessTime(start: number, ms: number): number {
  let cur = new Date(start);
  let left = ms;
  for (let guard = 0; guard < 2000; guard++) {
    if (!isWeekday(cur)) {
      cur = nextDayStart(cur);
      continue;
    }
    const m = minutesOfDay(cur);
    const win = WINDOWS.find(([a, b]) => m < b && m >= a) ?? null;
    if (!win) {
      const nextWin = WINDOWS.find(([a]) => m < a);
      cur = nextWin ? atMinute(cur, nextWin[0]) : nextDayStart(cur);
      continue;
    }
    const end = atMinute(cur, win[1]).getTime();
    const avail = end - cur.getTime();
    if (left <= avail) return cur.getTime() + left;
    left -= avail;
    cur = new Date(end);
  }
  return start + ms;
}

export function computeDeadline(now: number, policy: TimeoutPolicy | string, businessHours: boolean): number | null {
  const ms = TIMEOUT_MS[normalizeTimeout(policy)];
  if (ms === null) return null;
  return businessHours ? addBusinessTime(now, ms) : now + ms;
}
