import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      host_id TEXT NOT NULL,
      solo INTEGER NOT NULL,
      max_players INTEGER NOT NULL,
      difficulty TEXT NOT NULL,
      timeout TEXT NOT NULL,
      business_hours INTEGER NOT NULL,
      status TEXT NOT NULL,
      seed INTEGER NOT NULL,
      run_no INTEGER NOT NULL,
      state_json TEXT,
      version INTEGER NOT NULL DEFAULT 0,
      phase_started_at INTEGER,
      deadline_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      room_code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      cls TEXT,
      slot INTEGER NOT NULL,
      ready INTEGER NOT NULL DEFAULT 0,
      idle TEXT NOT NULL DEFAULT 'def',
      joined_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS players_room ON players(room_code);
    CREATE TABLE IF NOT EXISTS submissions (
      room_code TEXT NOT NULL,
      player_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      action_json TEXT NOT NULL,
      submitted_at INTEGER NOT NULL,
      PRIMARY KEY (room_code, player_id)
    );
    CREATE TABLE IF NOT EXISTS turn_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_code TEXT NOT NULL,
      version INTEGER NOT NULL,
      phase TEXT NOT NULL,
      submissions_json TEXT NOT NULL,
      from_seq INTEGER NOT NULL,
      to_seq INTEGER NOT NULL,
      resolved_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS turn_log_room ON turn_log(room_code, version);
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hall_of_fame (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_code TEXT NOT NULL,
      seed INTEGER NOT NULL,
      difficulty TEXT NOT NULL,
      party_json TEXT NOT NULL,
      victory INTEGER NOT NULL,
      zone INTEGER NOT NULL,
      turns INTEGER NOT NULL,
      titles_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  // v1.0: private rooms and passcodes (added to older databases in place)
  const cols = new Set((db.prepare('PRAGMA table_info(rooms)').all() as { name: string }[]).map((c) => c.name));
  if (!cols.has('is_private')) db.exec('ALTER TABLE rooms ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('passcode_hash')) db.exec('ALTER TABLE rooms ADD COLUMN passcode_hash TEXT');
  return db;
}
