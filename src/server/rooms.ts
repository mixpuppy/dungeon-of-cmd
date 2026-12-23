import crypto from 'node:crypto';
import {
  allSubmitted,
  applyInstant,
  CLASS_IDS,
  createRun,
  fillDefaults,
  isInstant,
  joinRun,
  leaveRun,
  pickShiftClass,
  shiftSeat,
  log,
  pendingPlayers,
  resolvePhase,
  validateAction,
  type Action,
  type ClassId,
  type Difficulty,
  type RunState,
  type Submission,
} from '../engine';
import type { ChatMsg, CreateRoomReq, HallEntry, IdlePolicy, JoinReq, JoinRes, LobbyReq, Notice, RoomListItem, RoomStatus, RoomView, SpectatorView, TimeoutPolicy } from '../shared/api';
import type { DB } from './db';
import { computeDeadline, normalizeTimeout } from './time';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface RoomRow {
  code: string;
  name: string;
  host_id: string;
  solo: number;
  max_players: number;
  difficulty: Difficulty;
  timeout: TimeoutPolicy;
  business_hours: number;
  status: RoomStatus;
  seed: number;
  run_no: number;
  state_json: string | null;
  version: number;
  phase_started_at: number | null;
  deadline_at: number | null;
  created_at: number;
  is_private?: number;
  passcode_hash?: string | null;
}
interface PlayerRow {
  id: string;
  room_code: string;
  token: string;
  name: string;
  cls: ClassId | null;
  slot: number;
  ready: number;
  idle: IdlePolicy;
}
interface SubRow {
  player_id: string;
  version: number;
  action_json: string;
  submitted_at: number;
}

const DIFFS: Difficulty[] = ['EASY', 'NORMAL', 'HARD', 'NIGHTMARE'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type Notify = (code: string) => void;

/** How long a notice stays in a room view (late joiners still see a fresh notice). */
export const NOTICE_TTL_MS = 30 * 60_000;
const NOTICE_KEEP = 10;
/** party chat lines kept per room (memory only) */
const CHAT_KEEP = 30;

/** Days to keep idle or finished rooms: ROOM_RETENTION_DAYS, default 7 (0 or less turns pruning off). */
export function retentionDays(env: string | undefined = process.env.ROOM_RETENTION_DAYS): number {
  if (env === undefined || env.trim() === '') return 7;
  const n = Number(env);
  return Number.isFinite(n) ? n : 7;
}

/** Max lobby + running rooms at once: MAX_ACTIVE_ROOMS, default 50. */
export function maxActiveRooms(env: string | undefined = process.env.MAX_ACTIVE_ROOMS): number {
  const n = Math.floor(Number(env));
  return Number.isFinite(n) && n > 0 ? n : 50;
}

export const PASSCODE_MAX = 20;

/** Room passcode -> "salt:scrypt-hash" (never stored in plain text). */
export function hashPasscode(code: string): string {
  const salt = crypto.randomBytes(12).toString('base64url');
  return `${salt}:${crypto.scryptSync(code, salt, 32).toString('base64url')}`;
}

export function checkPasscode(stored: string, given: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, 'base64url');
  const b = crypto.scryptSync(String(given ?? ''), salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class RoomService {
  /** creation refuses new rooms past this many lobby + running rooms */
  maxActiveRooms = maxActiveRooms();

  /** recent admin notices per room (memory only) */
  private notices = new Map<string, Notice[]>();
  private noticeSeq = 0;
  /** recent party chat per room (memory only) */
  private chats = new Map<string, ChatMsg[]>();
  private chatSeq = 0;

  constructor(
    private db: DB,
    private notify: Notify = () => {},
    private now: () => number = Date.now,
  ) {}

  // ------------------------------------------------------------ lookup

  private room(code: string): RoomRow {
    const r = this.db.prepare('SELECT * FROM rooms WHERE code = ?').get(code.toUpperCase()) as RoomRow | undefined;
    if (!r) throw new HttpError(404, `Room ${code} not found.`);
    return r;
  }
  private players(code: string): PlayerRow[] {
    return this.db.prepare('SELECT * FROM players WHERE room_code = ? ORDER BY slot').all(code) as PlayerRow[];
  }
  private auth(code: string, token: string | undefined): { room: RoomRow; me: PlayerRow } {
    const room = this.room(code);
    if (!token) throw new HttpError(401, 'Missing player token.');
    const me = this.db.prepare('SELECT * FROM players WHERE token = ? AND room_code = ?').get(token, room.code) as PlayerRow | undefined;
    if (!me) throw new HttpError(401, 'Invalid player token for this room.');
    this.db.prepare('UPDATE players SET last_seen_at = ? WHERE id = ?').run(this.now(), me.id);
    return { room, me };
  }

  private newCode(): string {
    for (;;) {
      let c = '';
      const bytes = crypto.randomBytes(6);
      for (let i = 0; i < 6; i++) c += CODE_CHARS[bytes[i] % CODE_CHARS.length];
      if (!this.db.prepare('SELECT 1 FROM rooms WHERE code = ?').get(c)) return c;
    }
  }

  private addPlayer(code: string, name: string, slot: number): JoinRes {
    const id = 'p' + crypto.randomBytes(4).toString('hex');
    const token = crypto.randomBytes(18).toString('base64url');
    const t = this.now();
    this.db
      .prepare('INSERT INTO players (id, room_code, token, name, cls, slot, ready, idle, joined_at, last_seen_at) VALUES (?, ?, ?, ?, NULL, ?, 0, ?, ?, ?)')
      .run(id, code, token, name, slot, 'def', t, t);
    return { code, token, playerId: id };
  }

  // ------------------------------------------------------------ rooms

  createRoom(req: CreateRoomReq): JoinRes {
    const name = cleanName(req.nickname);
    const solo = !!req.solo;
    const maxPlayers = solo ? 1 : clamp(Math.floor(req.maxPlayers ?? 4), 2, 4);
    const difficulty = DIFFS.includes(req.difficulty as Difficulty) ? (req.difficulty as Difficulty) : 'NORMAL';
    const timeout: TimeoutPolicy = normalizeTimeout(req.timeout);
    const roomName = cleanRoomName(req.name) || `${name}'s dungeon`;
    const passcode = String(req.passcode ?? '').trim();
    if (passcode.length > PASSCODE_MAX) throw new HttpError(400, `Passcode must be at most ${PASSCODE_MAX} characters.`);
    const open = (this.db.prepare("SELECT COUNT(*) AS n FROM rooms WHERE status IN ('lobby', 'running')").get() as { n: number }).n;
    if (open >= this.maxActiveRooms) throw new HttpError(429, 'Too many active rooms right now. Try again later.');
    const code = this.newCode();
    const seed = crypto.randomBytes(4).readUInt32BE(0);
    const t = this.now();
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO rooms (code, name, host_id, solo, max_players, difficulty, timeout, business_hours, status, seed, run_no, version, created_at, updated_at)
           VALUES (?, ?, '', ?, ?, ?, ?, ?, 'lobby', ?, ?, 0, ?, ?)`,
        )
        .run(code, roomName, solo ? 1 : 0, maxPlayers, difficulty, timeout, req.businessHours === false ? 0 : 1, seed, 1000 + (seed % 9000), t, t);
      if (req.isPrivate || passcode) {
        this.db.prepare('UPDATE rooms SET is_private = ?, passcode_hash = ? WHERE code = ?').run(req.isPrivate ? 1 : 0, passcode ? hashPasscode(passcode) : null, code);
      }
      const res = this.addPlayer(code, name, 0);
      this.db.prepare('UPDATE rooms SET host_id = ? WHERE code = ?').run(res.playerId, code);
      return res;
    });
    return tx();
  }

  joinRoom(code: string, nickname: string, opts: Omit<JoinReq, 'nickname'> = {}): JoinRes {
    const room = this.room(code);
    if (room.passcode_hash && !checkPasscode(room.passcode_hash, String(opts.passcode ?? ''))) throw new HttpError(403, 'Wrong passcode for this room.');
    if (room.status === 'running' && !room.solo) return this.joinShift(room, nickname, opts.cls);
    if (room.status !== 'lobby') throw new HttpError(409, 'This run has already started.');
    const ps = this.players(room.code);
    if (ps.length >= room.max_players) throw new HttpError(409, 'The room is full.');
    const name = cleanName(nickname);
    if (ps.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `The name "${name}" is taken in this room.`);
    const slot = [0, 1, 2, 3].find((i) => !ps.some((p) => p.slot === i))!;
    const res = this.addPlayer(room.code, name, slot);
    this.touch(room.code);
    return res;
  }

  /**
   * Shift change: join a running co-op run. Takes over the seat of the hero who left first,
   * or adds a new hero while the party is under its size.
   */
  private joinShift(room: RoomRow, nickname: string, want?: ClassId): JoinRes {
    const tx = this.db.transaction((): JoinRes => {
      const fresh = this.room(room.code);
      if (fresh.status !== 'running') throw new HttpError(409, 'This run is over.');
      const state = this.loadState(fresh);
      if (state.phase === 'result') throw new HttpError(409, 'This run is over.');
      const active = state.players.filter((p) => !p.left);
      if (active.length >= fresh.max_players) throw new HttpError(409, 'The room is full.');
      const name = cleanName(nickname);
      if (active.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `The name "${name}" is taken in this room.`);
      if (want !== undefined && !CLASS_IDS.includes(want)) throw new HttpError(400, 'Class must be tank, dealer, healer or debuffer.');
      const seat = shiftSeat(state);
      const token = crypto.randomBytes(18).toString('base64url');
      const t = this.now();
      let id: string;
      let next: RunState;
      if (seat) {
        id = seat.id;
        this.db.prepare('UPDATE players SET token = ?, name = ?, ready = 1, idle = ?, last_seen_at = ? WHERE id = ?').run(token, name, 'def', t, id);
        next = joinRun(state, { id, name, cls: seat.cls }, seat.id);
      } else {
        id = 'p' + crypto.randomBytes(4).toString('hex');
        const cls = pickShiftClass(state, want ?? null);
        const slot = Math.max(-1, ...this.players(fresh.code).map((p) => p.slot)) + 1;
        this.db
          .prepare('INSERT INTO players (id, room_code, token, name, cls, slot, ready, idle, joined_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)')
          .run(id, fresh.code, token, name, cls, slot, 'def', t, t);
        next = joinRun(state, { id, name, cls });
      }
      // Back to co-op rules: start a timer if the run had fallen back to solo rules.
      const deadline = fresh.deadline_at ?? (next.phase !== 'result' ? computeDeadline(t, fresh.timeout, !!fresh.business_hours) : null);
      this.db.prepare('UPDATE rooms SET state_json = ?, deadline_at = ?, updated_at = ? WHERE code = ?').run(JSON.stringify(next), deadline, t, fresh.code);
      return { code: fresh.code, token, playerId: id, shift: seat ? 'takeover' : 'new' };
    });
    const res = tx();
    this.notify(res.code);
    return res;
  }

  lobby(code: string, token: string | undefined, req: LobbyReq): void {
    const { room, me } = this.auth(code, token);
    if (req.idle) {
      if (req.idle !== 'def' && req.idle !== 'auto') throw new HttpError(400, 'idle must be def or auto.');
      this.db.prepare('UPDATE players SET idle = ? WHERE id = ?').run(req.idle, me.id);
    }
    if (room.status !== 'lobby') {
      if (req.cls || req.ready !== undefined || req.start) throw new HttpError(409, 'The run has already started.');
      this.touch(room.code);
      return;
    }
    if (req.cls) {
      if (!CLASS_IDS.includes(req.cls)) throw new HttpError(400, 'Class must be tank, dealer, healer or debuffer.');
      this.db.prepare('UPDATE players SET cls = ?, ready = 0 WHERE id = ?').run(req.cls, me.id);
    }
    if (req.ready !== undefined) {
      const cls = req.cls ?? me.cls;
      if (req.ready && !cls) throw new HttpError(400, 'Choose a class first: class <tank|dealer|healer|debuffer>');
      this.db.prepare('UPDATE players SET ready = ? WHERE id = ?').run(req.ready ? 1 : 0, me.id);
    }
    const ps = this.players(room.code);
    const allReady = ps.every((p) => p.ready && p.cls);
    if (req.start) {
      if (me.id !== room.host_id) throw new HttpError(403, 'Only the host can start the run.');
      if (!allReady) throw new HttpError(409, 'Everyone must pick a class and be ready.');
      if (!room.solo && ps.length < 2) throw new HttpError(409, 'Multiplayer needs at least 2 players. Use solo mode to play alone.');
    }
    const autoStart = allReady && (room.solo ? ps.length === 1 : ps.length >= room.max_players);
    if (autoStart || (req.start && allReady)) this.startRun(room, ps);
    else this.touch(room.code);
  }

  private startRun(room: RoomRow, ps: PlayerRow[]): void {
    const state = createRun(
      room.seed,
      room.difficulty,
      ps.map((p) => ({ id: p.id, name: p.name, cls: p.cls! })),
    );
    this.saveState(room, state, 'running');
  }

  private saveState(room: RoomRow, state: RunState, status: RoomRow['status']): void {
    const t = this.now();
    const multi = !room.solo && !state.settings.solo && state.phase !== 'result';
    const deadline = multi ? computeDeadline(t, room.timeout, !!room.business_hours) : null;
    this.db
      .prepare('UPDATE rooms SET state_json = ?, version = ?, status = ?, phase_started_at = ?, deadline_at = ?, updated_at = ? WHERE code = ?')
      .run(JSON.stringify(state), state.version, status, t, deadline, t, room.code);
    this.notify(room.code);
  }

  private touch(code: string): void {
    this.db.prepare('UPDATE rooms SET updated_at = ? WHERE code = ?').run(this.now(), code);
    this.notify(code);
  }

  private loadState(room: RoomRow): RunState {
    if (!room.state_json) throw new HttpError(409, 'The run has not started yet.');
    return JSON.parse(room.state_json) as RunState;
  }

  private subs(code: string): SubRow[] {
    return this.db.prepare('SELECT player_id, version, action_json, submitted_at FROM submissions WHERE room_code = ?').all(code) as SubRow[];
  }

  // ------------------------------------------------------------ actions

  act(code: string, token: string | undefined, action: Action): { ok: true; resolved: boolean } {
    if (!action || typeof action !== 'object' || typeof (action as { type?: unknown }).type !== 'string') throw new HttpError(400, 'Invalid action.');
    const tx = this.db.transaction(() => {
      const { room, me } = this.auth(code, token);
      if (room.status === 'lobby') throw new HttpError(409, 'The run has not started yet.');
      if (room.status === 'finished' || room.status === 'abandoned') throw new HttpError(409, 'The run is over.');
      const state = this.loadState(room);
      const err = validateAction(state, me.id, action);
      if (err) throw new HttpError(400, err);
      if (isInstant(state, action)) {
        const next = applyInstant(state, me.id, action);
        this.db.prepare('UPDATE rooms SET state_json = ?, version = ?, updated_at = ? WHERE code = ?').run(JSON.stringify(next), next.version, this.now(), room.code);
        this.notify(room.code);
        return { ok: true as const, resolved: false };
      }
      if (!pendingPlayers(state).includes(me.id)) throw new HttpError(409, 'Nothing to submit for you right now. Waiting for others.');
      const t = this.now();
      this.db
        .prepare(
          `INSERT INTO submissions (room_code, player_id, version, action_json, submitted_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(room_code, player_id) DO UPDATE SET version = excluded.version, action_json = excluded.action_json, submitted_at = excluded.submitted_at`,
        )
        .run(room.code, me.id, state.version, JSON.stringify(action), t);
      const subs = this.collect(room, state);
      if (room.solo || state.settings.solo || allSubmitted(state, subs)) {
        this.resolve(room, state, subs, 'all_submitted');
        return { ok: true as const, resolved: true };
      }
      this.touch(room.code);
      return { ok: true as const, resolved: false };
    });
    return tx();
  }

  undo(code: string, token: string | undefined): void {
    const { room, me } = this.auth(code, token);
    const r = this.db.prepare('DELETE FROM submissions WHERE room_code = ? AND player_id = ?').run(room.code, me.id);
    if (r.changes === 0) throw new HttpError(409, 'You have no pending submission.');
    this.touch(room.code);
  }

  private collect(room: RoomRow, state: RunState): Record<string, Submission> {
    const out: Record<string, Submission> = {};
    const started = room.phase_started_at ?? this.now();
    for (const r of this.subs(room.code)) {
      if (r.version !== state.version) continue;
      out[r.player_id] = { playerId: r.player_id, action: JSON.parse(r.action_json), ms: Math.max(0, r.submitted_at - started) };
    }
    return out;
  }

  private idleMap(code: string): Record<string, IdlePolicy> {
    const m: Record<string, IdlePolicy> = {};
    for (const p of this.players(code)) m[p.id] = p.idle;
    return m;
  }

  private resolve(room: RoomRow, state: RunState, subs: Record<string, Submission>, by: 'all_submitted' | 'timeout' | 'admin'): RunState {
    const idle = this.idleMap(room.code);
    let s = state;
    let input = fillDefaults(s, subs, idle);
    let reason: string = by;
    // Keep resolving while nobody needs to act (e.g. every survivor is stunned).
    for (let guard = 0; guard < 20; guard++) {
      const fromSeq = s.seq;
      const phase = s.phase;
      const next = resolvePhase(s, input);
      this.db
        .prepare('INSERT INTO turn_log (room_code, version, phase, submissions_json, from_seq, to_seq, resolved_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(room.code, s.version, phase, JSON.stringify(input), fromSeq + 1, next.seq, reason, this.now());
      s = next;
      if (s.phase === 'result' || pendingPlayers(s).length > 0) break;
      input = fillDefaults(s, {}, idle);
      reason = 'auto';
    }
    this.db.prepare('DELETE FROM submissions WHERE room_code = ?').run(room.code);
    const finished = s.phase === 'result';
    this.saveState(room, s, finished ? 'finished' : 'running');
    if (finished) this.recordHall(room, s);
    return s;
  }

  private recordHall(room: RoomRow, s: RunState): void {
    if (s.result) {
      this.db
        .prepare('INSERT INTO hall_of_fame (room_code, seed, difficulty, party_json, victory, zone, turns, titles_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(
          room.code,
          s.seed,
          s.settings.difficulty,
          JSON.stringify(s.players.map((p) => ({ name: p.name, cls: p.cls }))),
          s.result.victory ? 1 : 0,
          s.result.zone,
          s.result.turns,
          JSON.stringify(s.result.titles.map((t) => ({ title: t.title, name: s.players.find((p) => p.id === t.playerId)?.name ?? '?' }))),
          this.now(),
        );
    }
  }

  // ------------------------------------------------------------ leaving

  /**
   * Leave a room for good. Lobby: the seat is freed (host passes on). Running: the hero
   * leaves the dungeon, the token is revoked, and the current phase resolves right away
   * if everyone still in the run has already submitted. Nobody left -> abandoned.
   */
  leave(code: string, token: string | undefined): { ok: true; status: RoomStatus } {
    const tx = this.db.transaction(() => {
      const { room, me } = this.auth(code, token);
      return this.removePlayer(room, me, false);
    });
    return { ok: true, status: tx() };
  }

  /** Admin: remove a player exactly as if they had left (lobby seat freed / hero leaves the run). */
  kick(code: string, playerId: string, beforeRemove: (roomCode: string, playerId: string) => void = () => {}): { ok: true; status: RoomStatus } {
    const tx = this.db.transaction(() => {
      const room = this.room(code);
      const p = this.db.prepare('SELECT * FROM players WHERE id = ? AND room_code = ?').get(String(playerId ?? ''), room.code) as PlayerRow | undefined;
      if (!p) throw new HttpError(404, 'No such player in this room.');
      if (p.token.startsWith('left:')) throw new HttpError(409, 'That player has already left.');
      if (room.status !== 'lobby' && room.status !== 'running') throw new HttpError(409, 'The run is over.');
      // Tell the player first, so their client shows "removed by admin" instead of a token error.
      beforeRemove(room.code, p.id);
      return this.removePlayer(room, p, true);
    });
    return { ok: true, status: tx() };
  }

  private removePlayer(room: RoomRow, me: PlayerRow, byAdmin: boolean): RoomStatus {
    this.db.prepare('DELETE FROM submissions WHERE room_code = ? AND player_id = ?').run(room.code, me.id);
    if (room.status === 'lobby') {
      this.db.prepare('DELETE FROM players WHERE id = ?').run(me.id);
      const rest = this.players(room.code);
      if (rest.length === 0) {
        this.db.prepare("UPDATE rooms SET status = 'abandoned', updated_at = ? WHERE code = ?").run(this.now(), room.code);
        this.notify(room.code);
        return 'abandoned';
      }
      if (me.id === room.host_id) this.db.prepare('UPDATE rooms SET host_id = ? WHERE code = ?').run(rest[0].id, room.code);
      this.touch(room.code);
      return 'lobby';
    }
    this.revoke(me.id);
    if (room.status !== 'running') {
      this.touch(room.code);
      return room.status;
    }
    const next = leaveRun(this.loadState(room), me.id);
    if (byAdmin) log(next, 'WARN', `@${me.name} was removed by admin.`);
    const active = next.players.filter((p) => !p.left).length;
    if (active === 0) {
      const t = this.now();
      this.db
        .prepare("UPDATE rooms SET state_json = ?, status = 'abandoned', deadline_at = NULL, updated_at = ? WHERE code = ?")
        .run(JSON.stringify(next), t, room.code);
      this.db.prepare('DELETE FROM submissions WHERE room_code = ?').run(room.code);
      this.notify(room.code);
      return 'abandoned';
    }
    if (next.phase === 'result') {
      this.db.prepare('DELETE FROM submissions WHERE room_code = ?').run(room.code);
      this.saveState(room, next, 'finished');
      this.recordHall(room, next);
      return 'finished';
    }
    const subs = this.collect(room, next);
    if (allSubmitted(next, subs)) {
      const s = this.resolve(room, next, subs, 'all_submitted');
      return s.phase === 'result' ? 'finished' : 'running';
    }
    // Keep the current timer, unless the last hero now plays under solo rules (no timer).
    const deadline = next.settings.solo ? null : room.deadline_at;
    this.db
      .prepare('UPDATE rooms SET state_json = ?, version = ?, deadline_at = ?, updated_at = ? WHERE code = ?')
      .run(JSON.stringify(next), next.version, deadline, this.now(), room.code);
    this.notify(room.code);
    return 'running';
  }

  // ------------------------------------------------------------ admin

  /** Delete one room's rows (hall of fame and meta stay). Call inside a transaction. */
  private purgeRoom(code: string): void {
    this.db.prepare('DELETE FROM submissions WHERE room_code = ?').run(code);
    this.db.prepare('DELETE FROM turn_log WHERE room_code = ?').run(code);
    this.db.prepare('DELETE FROM players WHERE room_code = ?').run(code);
    this.db.prepare('DELETE FROM rooms WHERE code = ?').run(code);
  }

  /** Admin: delete a room and everything that belongs to it (hall of fame entries stay). */
  deleteRoom(code: string): { ok: true; code: string } {
    const room = this.room(code);
    this.db.transaction(() => this.purgeRoom(room.code))();
    this.notices.delete(room.code);
    this.chats.delete(room.code);
    return { ok: true, code: room.code };
  }

  /**
   * Delete rooms not updated for `days` days: finished, abandoned, and left-alone
   * lobby/running rooms alike. Hall of fame and meta (admin key) are never touched.
   * Returns the deleted room codes.
   */
  pruneOldRooms(days = retentionDays()): string[] {
    if (!(days > 0)) return [];
    const cutoff = this.now() - days * 24 * 60 * 60 * 1000;
    const codes = (this.db.prepare('SELECT code FROM rooms WHERE updated_at < ?').all(cutoff) as { code: string }[]).map((r) => r.code);
    if (!codes.length) return [];
    this.db.transaction(() => {
      for (const c of codes) this.purgeRoom(c);
    })();
    for (const c of codes) {
      this.notices.delete(c);
      this.chats.delete(c);
    }
    return codes;
  }

  /** Admin: resolve the current phase now, filling missing actions with each player's idle default. */
  forceTurn(code: string): { ok: true; phase: string; version: number } {
    const tx = this.db.transaction(() => {
      const room = this.room(code);
      if (room.status !== 'running') throw new HttpError(409, 'Only a running room can be forced forward.');
      const state = this.loadState(room);
      if (state.phase === 'result') throw new HttpError(409, 'The run is over.');
      const subs = this.collect(room, state);
      log(state, 'WARN', 'Admin forced the turn forward.');
      const s = this.resolve(room, state, subs, 'admin');
      return { ok: true as const, phase: s.phase, version: s.version };
    });
    return tx();
  }

  /** Admin spectator view: the whole state (every hero's bag, rewards and shop) without a seat. */
  watch(code: string): SpectatorView {
    const room = this.room(code);
    const ps = this.players(room.code);
    const raw = room.state_json ? (JSON.parse(room.state_json) as RunState) : null;
    const state = raw ? { ...raw, checkpoint: null } : null;
    const subs = state ? this.subs(room.code).filter((r) => r.version === state.version) : [];
    return {
      room: this.roomInfo(room),
      me: null,
      lobby: ps.filter((p) => !p.token.startsWith('left:')).map((p) => ({ id: p.id, name: p.name, cls: p.cls, ready: !!p.ready, slot: p.slot, host: p.id === room.host_id })),
      state,
      submitted: subs.map((r) => r.player_id),
      pending: raw ? pendingPlayers(raw) : [],
      mySubmission: null,
      votes: state?.phase === 'vote' ? votesOf(subs) : {},
      deadline: room.deadline_at,
      serverTime: this.now(),
      notices: this.recentNotices(room.code),
      chats: this.recentChats(room.code),
      spectator: true,
    };
  }

  /** Remember a notice for a room so its view carries it. */
  addNotice(code: string, text: string, all: boolean): Notice {
    const room = this.room(code);
    this.noticeSeq += 1;
    const n: Notice = { id: `n${this.now().toString(36)}${this.noticeSeq}`, text, all, at: this.now() };
    const list = [...(this.notices.get(room.code) ?? []), n].slice(-NOTICE_KEEP);
    this.notices.set(room.code, list);
    return n;
  }

  /** A notice meant for every open room (same id everywhere, so clients show it once). */
  broadcastNotice(text: string): { notice: Notice; codes: string[] } {
    this.noticeSeq += 1;
    const n: Notice = { id: `a${this.now().toString(36)}${this.noticeSeq}`, text, all: true, at: this.now() };
    const codes = this.openCodes();
    for (const c of codes) this.notices.set(c, [...(this.notices.get(c) ?? []), n].slice(-NOTICE_KEEP));
    return { notice: n, codes };
  }

  recentNotices(code: string): Notice[] {
    const t = this.now();
    return (this.notices.get(code.toUpperCase()) ?? []).filter((n) => t - n.at < NOTICE_TTL_MS);
  }

  /** Party chat: any seated player (lobby or run). `text` must already be cleaned. */
  addChat(code: string, token: string | undefined, text: string): ChatMsg {
    const { room, me } = this.auth(code, token);
    if (!text) throw new HttpError(400, 'Message is empty.');
    this.chatSeq += 1;
    const c: ChatMsg = { id: `c${this.now().toString(36)}${this.chatSeq}`, playerId: me.id, name: me.name, text, at: this.now() };
    this.chats.set(room.code, [...(this.chats.get(room.code) ?? []), c].slice(-CHAT_KEEP));
    return c;
  }

  recentChats(code: string): ChatMsg[] {
    return this.chats.get(code.toUpperCase()) ?? [];
  }

  /** Codes of every lobby / running room. */
  openCodes(): string[] {
    return (this.db.prepare("SELECT code FROM rooms WHERE status IN ('lobby', 'running')").all() as { code: string }[]).map((r) => r.code);
  }

  private revoke(playerId: string): void {
    this.db.prepare('UPDATE players SET token = ? WHERE id = ?').run('left:' + crypto.randomBytes(18).toString('base64url'), playerId);
  }

  // ------------------------------------------------------------ listing

  /** Open rooms (lobby + running), newest first. */
  /** Open rooms. Private rooms only show up for admins (`includePrivate`). */
  list(limit = 50, includePrivate = false): RoomListItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM rooms WHERE status IN ('lobby', 'running') ${includePrivate ? '' : 'AND is_private = 0'} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(limit) as RoomRow[];
    return rows.map((room) => {
      const ps = this.players(room.code);
      const state = room.state_json ? (JSON.parse(room.state_json) as RunState) : null;
      const active = state && room.status === 'running' ? state.players.filter((p) => !p.left).length : ps.length;
      const host = ps.find((p) => p.id === room.host_id)?.name ?? state?.players.find((p) => p.id === room.host_id)?.name ?? ps[0]?.name ?? '?';
      return {
        code: room.code,
        name: room.name,
        difficulty: room.difficulty,
        timeoutPolicy: normalizeTimeout(room.timeout),
        businessHoursOnly: !!room.business_hours,
        status: room.status,
        activePlayers: active,
        maxPlayers: room.max_players,
        hostNickname: host,
        floor: state && room.status === 'running' ? state.zone : null,
        createdAt: room.created_at,
        solo: !!room.solo,
        joinable: room.status === 'running' && !room.solo && !!state && state.phase !== 'result' && active < room.max_players,
        locked: !!room.passcode_hash,
        isPrivate: !!room.is_private,
      };
    });
  }

  /** Resolve every multiplayer room whose deadline has passed. Returns the number resolved. */
  tick(): number {
    const due = this.db
      .prepare("SELECT * FROM rooms WHERE status = 'running' AND deadline_at IS NOT NULL AND deadline_at <= ?")
      .all(this.now()) as RoomRow[];
    let n = 0;
    for (const room of due) {
      const tx = this.db.transaction(() => {
        const fresh = this.room(room.code);
        if (fresh.status !== 'running' || fresh.deadline_at === null || fresh.deadline_at > this.now()) return;
        const state = this.loadState(fresh);
        this.resolve(fresh, state, this.collect(fresh, state), 'timeout');
        n++;
      });
      tx();
    }
    return n;
  }

  // ------------------------------------------------------------ views

  view(code: string, token: string | undefined): RoomView {
    const { room, me } = this.auth(code, token);
    const ps = this.players(room.code);
    let state = room.state_json ? (JSON.parse(room.state_json) as RunState) : null;
    if (state) state = sanitize(state, me.id);
    const subs = state ? this.subs(room.code).filter((r) => r.version === state!.version) : [];
    const mine = subs.find((r) => r.player_id === me.id);
    return {
      room: this.roomInfo(room),
      me: { id: me.id, name: me.name, cls: me.cls, ready: !!me.ready, idle: me.idle },
      lobby: ps.map((p) => ({ id: p.id, name: p.name, cls: p.cls, ready: !!p.ready, slot: p.slot, host: p.id === room.host_id })),
      state,
      submitted: subs.map((r) => r.player_id),
      pending: state ? pendingPlayers(JSON.parse(room.state_json!) as RunState) : [],
      mySubmission: mine ? JSON.parse(mine.action_json) : null,
      votes: state?.phase === 'vote' ? votesOf(subs) : {},
      deadline: room.deadline_at,
      serverTime: this.now(),
      notices: this.recentNotices(room.code),
      chats: this.recentChats(room.code),
    };
  }

  private roomInfo(room: RoomRow): RoomView['room'] {
    return {
      code: room.code,
      name: room.name,
      solo: !!room.solo,
      maxPlayers: room.max_players,
      difficulty: room.difficulty,
      timeout: normalizeTimeout(room.timeout),
      businessHours: !!room.business_hours,
      status: room.status,
      runNo: room.run_no,
      hostId: room.host_id,
    };
  }

  hall(limit = 20): HallEntry[] {
    const n = Math.max(1, Math.min(100, Math.floor(Number(limit)) || 20));
    const rows = this.db.prepare('SELECT * FROM hall_of_fame ORDER BY id DESC LIMIT ?').all(n) as {
      id: number;
      seed: number;
      difficulty: Difficulty;
      party_json: string;
      victory: number;
      zone: number;
      turns: number;
      titles_json: string;
      created_at: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      difficulty: r.difficulty,
      party: JSON.parse(r.party_json),
      victory: !!r.victory,
      zone: r.zone,
      turns: r.turns,
      titles: JSON.parse(r.titles_json),
      createdAt: r.created_at,
      seed: r.seed,
    }));
  }

  roomExists(code: string, token: string | undefined): boolean {
    this.auth(code, token);
    return true;
  }

  /** Admin: the room exists (any status). */
  hasRoom(code: string): string {
    return this.room(code).code;
  }
}

/** Path votes are public to the party (shown as name chips on the map). */
function votesOf(subs: SubRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of subs) {
    const a = JSON.parse(r.action_json) as Action;
    if (a.type === 'vote') out[r.player_id] = a.choice;
  }
  return out;
}

/** Hide other players' private choices and internal data from a player's view. */
function sanitize(s: RunState, me: string): RunState {
  const out: RunState = { ...s, checkpoint: null };
  out.rewards = { [me]: s.rewards[me] ?? [] };
  out.shop = { [me]: s.shop[me] ?? [] };
  return out;
}

function cleanRoomName(n: string | undefined): string {
  return String(n ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 40);
}

function cleanName(n: string | undefined): string {
  const name = String(n ?? '')
    .trim()
    .replace(/[^A-Za-z0-9가-힣ㄱ-ㅎㅏ-ㅣ_\-.]/g, '')
    .slice(0, 12);
  if (!name) throw new HttpError(400, 'Nickname must use Korean/English letters, numbers, _ - . (max 12).');
  return name;
}
function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, Number.isFinite(v) ? v : b));
}
