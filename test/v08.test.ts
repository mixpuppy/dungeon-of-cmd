import { afterEach, describe, expect, it } from 'vitest';
import { enemyHpMul, findNode, MONSTERS, partySize, zoneHpMul, type RunState } from '../src/engine';
import { checkAdminKey, cleanNotice, newAdminKey, resolveAdminKey } from '../src/server/admin';
import { buildApp } from '../src/server/app';
import { openDb } from '../src/server/db';
import { UI } from '../src/client/i18n';
import { asRoomView } from '../src/client/api';
import { parseCommand } from '../src/client/parser';

const KEY = 'test-admin-key-12345';
const apps: { close: () => Promise<unknown> }[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

async function setup() {
  const built = buildApp({ dbFile: ':memory:', adminKey: KEY, tickMs: 3_600_000 });
  apps.push(built.app);
  await built.app.ready();
  const { app } = built;
  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, opts: { token?: string; admin?: string | null; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.token) headers['x-player-token'] = opts.token;
    if (opts.admin !== null) headers['x-admin-key'] = opts.admin ?? KEY;
    const res = await app.inject({ method, url, headers, payload: opts.body as object | undefined });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  /** a running 3-player co-op room (everyone ready, run started) */
  const coop = async (n = 3) => {
    const host = (await call('POST', '/api/rooms', { admin: null, body: { nickname: 'host', solo: false, maxPlayers: n, timeout: '1h' } })).body;
    const players = [host];
    for (let i = 1; i < n; i++) players.push((await call('POST', `/api/rooms/${host.code}/join`, { admin: null, body: { nickname: `p${i}` } })).body);
    const classes = ['tank', 'healer', 'dealer', 'debuffer'];
    for (let i = 0; i < n; i++) await call('POST', `/api/rooms/${host.code}/lobby`, { admin: null, token: players[i].token, body: { cls: classes[i], ready: true } });
    return { code: host.code as string, players: players as { token: string; playerId: string }[] };
  };
  const state = async (code: string, token: string) => (await call('GET', `/api/rooms/${code}/state`, { admin: null, token })).body;
  return { ...built, call, coop, state };
}

describe('v0.8 admin key', () => {
  it('a generated key is URL-safe, 20 chars, and survives a restart (same DB)', () => {
    const db = openDb(':memory:');
    const k1 = resolveAdminKey(db, '');
    expect(k1).toMatch(/^[A-Za-z0-9_-]{20}$/);
    expect(resolveAdminKey(db, undefined)).toBe(k1);
    expect(resolveAdminKey(db, 'from-env')).toBe('from-env');
    expect(newAdminKey()).not.toBe(newAdminKey());
    expect(checkAdminKey(k1, k1)).toBe(true);
    expect(checkAdminKey(k1, k1 + 'x')).toBe(false);
    expect(checkAdminKey(k1, '')).toBe(false);
    expect(cleanNotice('  hi <b>there</b>\n ')).toBe('hi b there /b');
  });

  it('verify: right key 200, wrong or missing key 403 (every /api/admin route)', async () => {
    const { call } = await setup();
    expect((await call('GET', '/api/admin/verify')).status).toBe(200);
    expect((await call('GET', '/api/admin/verify', { admin: 'nope' })).status).toBe(403);
    expect((await call('GET', '/api/admin/verify', { admin: null })).status).toBe(403);
    expect((await call('POST', '/api/admin/broadcast', { admin: null, body: { message: 'x' } })).status).toBe(403);
    expect((await call('DELETE', '/api/admin/rooms/ABCDEF', { admin: 'nope' })).status).toBe(403);
    expect((await call('GET', '/api/admin/rooms/ABCDEF/events?adminKey=nope', { admin: null })).status).toBe(403);
  });
});

describe('v0.8 admin room tools', () => {
  it('delete removes lobby and running rooms from the list and the DB', async () => {
    const { call, coop, db } = await setup();
    const lobby = (await call('POST', '/api/rooms', { admin: null, body: { nickname: 'solo1', solo: false, maxPlayers: 4 } })).body;
    const { code, players } = await coop();
    expect((await call('GET', '/api/rooms', { admin: null })).body.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining([lobby.code, code]));
    expect((await call('DELETE', `/api/admin/rooms/${lobby.code}`)).status).toBe(200);
    expect((await call('DELETE', `/api/admin/rooms/${code}`)).status).toBe(200);
    expect((await call('GET', '/api/rooms', { admin: null })).body).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM players').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM rooms').get()).toEqual({ n: 0 });
    expect((await call('GET', `/api/rooms/${code}/state`, { admin: null, token: players[0].token })).status).toBe(404);
    expect((await call('DELETE', `/api/admin/rooms/${code}`)).status).toBe(404);
  });

  it('watch returns the whole state and does not change the party or submissions', async () => {
    const { call, coop, state } = await setup();
    const { code, players } = await coop();
    await call('POST', `/api/rooms/${code}/act`, { admin: null, token: players[0].token, body: { action: { type: 'vote', choice: 1 } } });
    const before = await state(code, players[1].token);
    const w = (await call('GET', `/api/admin/rooms/${code}/watch`)).body;
    expect(w.spectator).toBe(true);
    expect(w.me).toBeNull();
    expect(w.state.players.length).toBe(3);
    expect(w.state.players[1].items).toBeDefined();
    expect(w.submitted).toEqual([players[0].playerId]);
    expect(w.pending.length).toBe(3);
    const after = await state(code, players[1].token);
    expect(after.lobby.length).toBe(before.lobby.length);
    expect(after.submitted).toEqual(before.submitted);
    expect(after.state.version).toBe(before.state.version);
    expect(partySize(after.state as RunState)).toBe(3);
    // the client turns it into a seatless RoomView
    expect(asRoomView(w).me.id).toBe('');
  });

  it('force-turn resolves the phase with idle defaults and logs it', async () => {
    const { call, coop, state } = await setup();
    const { code, players } = await coop();
    const v0 = await state(code, players[0].token);
    expect(v0.state.phase).toBe('vote');
    expect((await call('POST', `/api/admin/rooms/${code}/force-turn`)).status).toBe(200);
    const v1 = await state(code, players[0].token);
    expect(v1.state.version).toBeGreaterThan(v0.state.version);
    expect(v1.state.phase).not.toBe('vote');
    expect(v1.state.log.some((e: { lv: string; text: string }) => e.lv === 'WARN' && e.text === 'Admin forced the turn forward.')).toBe(true);
    const lobby = (await call('POST', '/api/rooms', { admin: null, body: { nickname: 'x', solo: false } })).body;
    expect((await call('POST', `/api/admin/rooms/${lobby.code}/force-turn`)).status).toBe(409);
  });

  it('kick: the player leaves like v0.5 leave, the token dies and the next fight scales to the rest', async () => {
    const { call, coop, state } = await setup();
    let room = await coop();
    // make sure the first path offers a fight
    for (let i = 0; i < 10; i++) {
      const s = (await state(room.code, room.players[0].token)).state as RunState;
      if (s.choices.some((id) => ['combat', 'elite'].includes(findNode(s.map, id)!.type))) break;
      room = await coop();
    }
    const { code, players } = room;
    const kicked = players[2];
    const r = await call('POST', `/api/admin/rooms/${code}/kick`, { body: { playerId: kicked.playerId } });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('running');
    expect((await call('GET', `/api/rooms/${code}/state`, { admin: null, token: kicked.token })).status).toBe(401);
    let s = (await state(code, players[0].token)).state as RunState;
    expect(s.players.find((p) => p.id === kicked.playerId)!.left).toBe(true);
    expect(partySize(s)).toBe(2);
    expect(s.log.some((e) => e.text === '@p2 was removed by admin.')).toBe(true);
    // both remaining heroes vote for the fight -> it resolves without the kicked player
    const pickN = s.choices.findIndex((id) => ['combat', 'elite'].includes(findNode(s.map, id)!.type)) + 1;
    await call('POST', `/api/rooms/${code}/act`, { admin: null, token: players[0].token, body: { action: { type: 'vote', choice: pickN } } });
    await call('POST', `/api/rooms/${code}/act`, { admin: null, token: players[1].token, body: { action: { type: 'vote', choice: pickN } } });
    s = (await state(code, players[0].token)).state as RunState;
    expect(s.phase).toBe('combat');
    const classes = s.players.filter((p) => !p.left).map((p) => p.cls);
    for (const e of s.enemies) {
      const def = MONSTERS[e.kind];
      const two = Math.max(1, Math.round(def.hp * zoneHpMul(s.zone) * enemyHpMul(2, s.settings.difficulty, classes)));
      expect(e.maxHp, e.kind).toBe(two);
    }
    // kicking twice is refused, kicking everyone abandons the run
    expect((await call('POST', `/api/admin/rooms/${code}/kick`, { body: { playerId: kicked.playerId } })).status).toBe(409);
    await call('POST', `/api/admin/rooms/${code}/kick`, { body: { playerId: players[1].playerId } });
    const last = await call('POST', `/api/admin/rooms/${code}/kick`, { body: { playerId: players[0].playerId } });
    expect(last.body.status).toBe('abandoned');
  });

  it('announce goes to one room, broadcast to every open room (same id)', async () => {
    const { call, coop, state } = await setup();
    const a = await coop(2);
    const b = await coop(2);
    const ann = await call('POST', `/api/admin/rooms/${a.code}/announce`, { body: { message: '  점심 후 재개합니다 ' } });
    expect(ann.status).toBe(200);
    expect(ann.body.notice).toMatchObject({ text: '점심 후 재개합니다', all: false });
    expect((await state(a.code, a.players[1].token)).notices.map((n: { text: string }) => n.text)).toEqual(['점심 후 재개합니다']);
    expect((await state(b.code, b.players[0].token)).notices).toEqual([]);
    expect((await call('POST', `/api/admin/rooms/${a.code}/announce`, { body: { message: '   ' } })).status).toBe(400);
    const bc = await call('POST', '/api/admin/broadcast', { body: { message: 'Server restarts at 18:00' } });
    expect(bc.body.rooms).toBe(2);
    const na = (await state(a.code, a.players[0].token)).notices;
    const nb = (await state(b.code, b.players[0].token)).notices;
    expect(na.at(-1)).toMatchObject({ text: 'Server restarts at 18:00', all: true });
    expect(nb.at(-1).id).toBe(na.at(-1).id);
    // the spectator view carries them too
    expect((await call('GET', `/api/admin/rooms/${a.code}/watch`)).body.notices.length).toBe(2);
  });
});

describe('v0.8 client', () => {
  it('admin commands are local commands', () => {
    for (const c of ['admin off', 'ann hello there', 'bc hi', 'watch ABC123', 'force']) expect(parseCommand(c, null, null).kind, c).toBe('local');
    expect(parseCommand('ann hello there', null, null)).toMatchObject({ cmd: 'ann', args: ['hello', 'there'] });
  });

  it('new UI strings have English and Korean text', () => {
    const keys = ['adminOn', 'adminOff', 'adminBad', 'adminOffAsk', 'adminOffYes', 'watch', 'delete', 'delYes', 'delAsk', 'deleted', 'roomDeleted', 'bcPh', 'bcBtn', 'annBtn', 'annPh', 'annRoom', 'annAll', 'annSent', 'bcSent', 'watching', 'forceTurn', 'forced', 'delRoom', 'kick', 'kickAsk', 'kicked', 'spectatorNoAct', 'spectatorHint', 'needAdmin', 'noticeAll', 'readOnly'];
    const dict = UI as Record<string, [string, string]>;
    for (const k of keys) {
      expect(dict[k], k).toBeDefined();
      expect(dict[k][0].trim().length, k).toBeGreaterThan(0);
      expect(/[가-힣]/.test(dict[k][1]), k).toBe(true);
    }
    expect(dict.bcPh[1]).toBe('전체 방 공지 입력...');
    expect(dict.annRoom[1]).toBe('현재 방');
    expect(dict.annAll[1]).toBe('전체 방');
  });
});
