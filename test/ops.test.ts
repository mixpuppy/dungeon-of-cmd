import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { backupDb, backupName, listBackups, pruneBackups } from '../src/server/backup';
import { buildApp } from '../src/server/app';
import { openDb } from '../src/server/db';
import { resolveAdminKey } from '../src/server/admin';
import { retentionDays, RoomService } from '../src/server/rooms';

const DAY = 24 * 60 * 60 * 1000;
const tmpDirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-ops-'));
  tmpDirs.push(d);
  return d;
};
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
});

const count = (db: Database.Database, table: string, code?: string) =>
  (
    db.prepare(`SELECT COUNT(*) AS n FROM ${table}${code ? (table === 'rooms' ? ' WHERE code = ?' : ' WHERE room_code = ?') : ''}`).get(...(code ? [code] : [])) as {
      n: number;
    }
  ).n;

describe('stage 1: old room cleanup', () => {
  it('ROOM_RETENTION_DAYS: default 7, numbers pass through, junk falls back to 7', () => {
    expect(retentionDays(undefined)).toBe(7);
    expect(retentionDays('')).toBe(7);
    expect(retentionDays('3')).toBe(3);
    expect(retentionDays('0')).toBe(0);
    expect(retentionDays('abc')).toBe(7);
  });

  it('deletes rooms idle past the limit (any status) and keeps hall of fame, meta, and fresh rooms', () => {
    const db = openDb(':memory:');
    let t = Date.UTC(2026, 0, 1);
    const rooms = new RoomService(db, () => {}, () => t);
    const key = resolveAdminKey(db, '');

    const old1 = rooms.createRoom({ nickname: 'a', solo: true } as never);
    const old2 = rooms.createRoom({ nickname: 'b', solo: false, maxPlayers: 2 } as never);
    rooms.joinRoom(old2.code, 'c');
    db.prepare("UPDATE rooms SET status = 'finished' WHERE code = ?").run(old1.code);
    db.prepare("INSERT INTO submissions VALUES (?, 'p', 1, '{}', ?)").run(old1.code, t);
    db.prepare("INSERT INTO turn_log (room_code, version, phase, submissions_json, from_seq, to_seq, resolved_by, created_at) VALUES (?, 1, 'x', '{}', 0, 1, 'all', ?)").run(old1.code, t);
    db.prepare("INSERT INTO hall_of_fame (room_code, seed, difficulty, party_json, victory, zone, turns, titles_json, created_at) VALUES (?, 1, 'NORMAL', '[]', 1, 3, 10, '[]', ?)").run(old1.code, t);

    t += 6 * DAY;
    const fresh = rooms.createRoom({ nickname: 'd', solo: true } as never);

    t += 1.5 * DAY; // old rooms are 7.5 days idle, the fresh one 1.5 days
    expect(rooms.pruneOldRooms(0)).toEqual([]); // 0 turns pruning off
    const gone = rooms.pruneOldRooms(7);
    expect(gone.sort()).toEqual([old1.code, old2.code].sort());

    for (const c of gone) {
      expect(count(db, 'rooms', c)).toBe(0);
      expect(count(db, 'players', c)).toBe(0);
      expect(count(db, 'submissions', c)).toBe(0);
      expect(count(db, 'turn_log', c)).toBe(0);
    }
    expect(count(db, 'rooms', fresh.code)).toBe(1);
    expect(count(db, 'players', fresh.code)).toBe(1);
    expect(count(db, 'hall_of_fame')).toBe(1);
    expect(resolveAdminKey(db, '')).toBe(key);
    expect(rooms.pruneOldRooms(7)).toEqual([]);
    db.close();
  });

  it('the server prunes once on start (retentionDays option)', async () => {
    const dir = tmp();
    const file = path.join(dir, 'd.db');
    const db = openDb(file);
    const r = new RoomService(db, () => {}, () => Date.now() - 30 * DAY).createRoom({ nickname: 'old', solo: true } as never);
    db.close();

    const built = buildApp({ dbFile: file, adminKey: 'k', tickMs: 3_600_000, retentionDays: 7 });
    await built.app.ready();
    expect(count(built.db, 'rooms', r.code)).toBe(0);
    await built.app.close();
  });
});

describe('stage 1: DB backup', () => {
  it('names backups dungeon-YYYYMMDD-HHMMSS.db (local time)', () => {
    expect(backupName(new Date(2026, 11, 3, 4, 5, 6))).toBe('dungeon-20261203-040506.db');
  });

  it('copies a live WAL database and the copy opens with the same rows', async () => {
    const dir = tmp();
    const file = path.join(dir, 'live.db');
    const db = openDb(file);
    const rooms = new RoomService(db);
    const r = rooms.createRoom({ nickname: 'x', solo: true } as never);
    // the server keeps its connection open while backing up
    const res = await backupDb(file, path.join(dir, 'backups'), 10, new Date(2026, 0, 2, 3, 4, 5));
    db.close();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(path.basename(res.file)).toBe('dungeon-20260102-030405.db');
    const copy = new Database(res.file, { readonly: true });
    expect(count(copy, 'rooms', r.code)).toBe(1);
    copy.close();
  });

  it('keeps only the newest BACKUP_KEEP files and never clobbers a same-second backup', async () => {
    const dir = tmp();
    const file = path.join(dir, 'live.db');
    openDb(file).close();
    const out = path.join(dir, 'backups');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'notes.txt'), 'keep me');
    for (let i = 1; i <= 4; i++) {
      const r = await backupDb(file, out, 3, new Date(2026, 0, i, 12, 0, 0));
      expect(r.ok).toBe(true);
    }
    expect(listBackups(out)).toEqual(['dungeon-20260102-120000.db', 'dungeon-20260103-120000.db', 'dungeon-20260104-120000.db']);
    const same = await backupDb(file, out, 10, new Date(2026, 0, 4, 12, 0, 0));
    expect(same.ok && path.basename(same.file)).toBe('dungeon-20260104-120000-2.db');
    expect(pruneBackups(out, 2)).toHaveLength(2);
    expect(fs.existsSync(path.join(out, 'notes.txt'))).toBe(true);
  });

  it('no DB yet: reports it and creates nothing', async () => {
    const dir = tmp();
    const r = await backupDb(path.join(dir, 'missing.db'), path.join(dir, 'backups'));
    expect(r).toEqual({ ok: false, reason: 'no-db', dbFile: path.join(dir, 'missing.db') });
    expect(fs.existsSync(path.join(dir, 'missing.db'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'backups'))).toBe(false);
  });
});
