import crypto from 'node:crypto';
import type { DB } from './db';

/** URL-safe 20 characters (15 random bytes in base64url). */
export function newAdminKey(): string {
  return crypto.randomBytes(15).toString('base64url');
}

/**
 * The admin key: ADMIN_KEY from the environment if set, otherwise a random key created on
 * first start and kept in the meta table so the admin browser stays logged in across restarts.
 */
export function resolveAdminKey(db: DB, envKey?: string | null): string {
  const env = (envKey ?? '').trim();
  if (env) return env;
  const row = db.prepare("SELECT value FROM meta WHERE key = 'admin_key'").get() as { value: string } | undefined;
  if (row?.value) return row.value;
  const key = newAdminKey();
  db.prepare("INSERT INTO meta (key, value) VALUES ('admin_key', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key);
  return key;
}

/** Constant-time comparison (hashing first so different lengths do not leak through timing). */
export function checkAdminKey(expected: string, given: string | undefined | null): boolean {
  if (!given || !expected) return false;
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(String(given)).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Notice text: one line, no control characters or markup, at most 200 characters. */
export function cleanNotice(text: unknown, max = 200): string {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Party chat: same cleaning as notices, at most CHAT_MAX characters. */
export const CHAT_MAX = 120;
export const cleanChat = (text: unknown): string => cleanNotice(text, CHAT_MAX);
