import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const pad = (n: number) => String(n).padStart(2, '0');

/** dungeon-YYYYMMDD-HHMMSS.db in local time. */
export function backupName(d: Date): string {
  return `dungeon-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.db`;
}

const BACKUP_RE = /^dungeon-\d{8}-\d{6}(-\d+)?\.db$/;

/** Backup files in `dir`, oldest first. */
export function listBackups(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => BACKUP_RE.test(f))
    .sort();
}

/** Keep the newest `keep` backups and delete the rest. Returns the deleted file names. */
export function pruneBackups(dir: string, keep: number): string[] {
  const all = listBackups(dir);
  const drop = keep > 0 ? all.slice(0, Math.max(0, all.length - keep)) : [];
  for (const f of drop) fs.rmSync(path.join(dir, f), { force: true });
  return drop;
}

export type BackupResult = { ok: true; file: string; removed: string[] } | { ok: false; reason: 'no-db'; dbFile: string };

/**
 * Copy the live database with SQLite's online backup API (safe while the server is
 * running in WAL mode), then keep only the newest `keep` copies.
 */
export async function backupDb(dbFile: string, dir: string, keep = 10, now = new Date()): Promise<BackupResult> {
  if (!fs.existsSync(dbFile)) return { ok: false, reason: 'no-db', dbFile };
  fs.mkdirSync(dir, { recursive: true });
  let name = backupName(now);
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = backupName(now).replace(/\.db$/, `-${i}.db`);
  const file = path.join(dir, name);
  const db = new Database(dbFile, { fileMustExist: true });
  try {
    await db.backup(file);
  } finally {
    db.close();
  }
  return { ok: true, file, removed: pruneBackups(dir, keep) };
}
