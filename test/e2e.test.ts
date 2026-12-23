// End-to-end flows against the real Fastify app (inject; one test also opens a real port for SSE).
import { afterEach, describe, expect, it } from 'vitest';
import { findNode, type RunState } from '../src/engine';
import { buildApp, type AppOptions } from '../src/server/app';
import { getLang, setLang, tr, UI } from '../src/client/i18n';
import { parseCommand } from '../src/client/parser';
import type { HallEntry, JoinRes, RoomListItem } from '../src/shared/api';

const KEY = 'e2e-admin-key';
const apps: { close: () => Promise<unknown> }[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

type Who = { token?: string; admin?: boolean };
async function start(opts: Partial<AppOptions> = {}) {
  const built = buildApp({ dbFile: ':memory:', adminKey: KEY, tickMs: 3_600_000, ...opts });
  apps.push(built.app);
  await built.app.ready();
  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, body?: unknown, who: Who = {}) => {
    const headers: Record<string, string> = {};
    if (who.token) headers['x-player-token'] = who.token;
    if (who.admin) headers['x-admin-key'] = KEY;
    const res = await built.app.inject({ method, url, headers, payload: body as object | undefined });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  const create = async (body: Record<string, unknown>) => (await call('POST', '/api/rooms', body)).body as JoinRes;
  const join = (code: string, nickname: string, extra: Record<string, unknown> = {}) => call('POST', `/api/rooms/${code}/join`, { nickname, ...extra });
  const lobby = (code: string, token: string, body: Record<string, unknown>) => call('POST', `/api/rooms/${code}/lobby`, body, { token });
  const act = (code: string, token: string, action: unknown) => call('POST', `/api/rooms/${code}/act`, { action }, { token });
  const view = async (code: string, token: string) => (await call('GET', `/api/rooms/${code}/state`, undefined, { token })).body;
  const watch = async (code: string) => (await call('GET', `/api/admin/rooms/${code}/watch`, undefined, { admin: true })).body;
  const force = (code: string) => call('POST', `/api/admin/rooms/${code}/force-turn`, {}, { admin: true });
  const state = async (code: string) => (await watch(code)).state as RunState;
  /** Let the server play (idle auto) until `until` holds or the run ends. */
  const playUntil = async (code: string, until: (s: RunState) => boolean, max = 400) => {
    for (let i = 0; i < max; i++) {
      const s = await state(code);
      if (until(s) || s.phase === 'result') return s;
      await force(code);
    }
    return state(code);
  };
  return { ...built, call, create, join, lobby, act, view, watch, force, state, playUntil };
}

const codes = (list: RoomListItem[]) => list.map((r) => r.code);

describe('e2e 1: private rooms and passcodes', () => {
  it('private room is hidden from the public list, admins see it badged; a passcode is required to join', async () => {
    const t = await start();
    const pub = await t.create({ nickname: 'pub', solo: false, maxPlayers: 2 });
    const priv = await t.create({ nickname: 'host', solo: false, maxPlayers: 3, isPrivate: true, passcode: 'open sesame' });

    const list = (await t.call('GET', '/api/rooms')).body as RoomListItem[];
    expect(codes(list)).toContain(pub.code);
    expect(codes(list)).not.toContain(priv.code);
    const adminList = (await t.call('GET', '/api/rooms', undefined, { admin: true })).body as RoomListItem[];
    expect(adminList.find((r) => r.code === priv.code)).toMatchObject({ isPrivate: true, locked: true });
    expect(adminList.find((r) => r.code === pub.code)).toMatchObject({ isPrivate: false, locked: false });

    // stored hashed, never in plain text
    const row = t.db.prepare('SELECT is_private, passcode_hash FROM rooms WHERE code = ?').get(priv.code) as { is_private: number; passcode_hash: string };
    expect(row.is_private).toBe(1);
    expect(row.passcode_hash).not.toContain('open sesame');

    expect((await t.join(priv.code, 'bob')).status).toBe(403);
    expect((await t.join(priv.code, 'bob', { passcode: 'wrong' })).status).toBe(403);
    const ok = await t.join(priv.code, 'bob', { passcode: 'open sesame' });
    expect(ok.status).toBe(200);
    expect(ok.body.shift).toBeUndefined();

    // a locked but public room shows the lock to everyone
    const locked = await t.create({ nickname: 'lk', solo: false, maxPlayers: 2, passcode: 'x1' });
    const l2 = (await t.call('GET', '/api/rooms')).body as RoomListItem[];
    expect(l2.find((r) => r.code === locked.code)).toMatchObject({ locked: true, isPrivate: false });
    expect((await t.call('POST', '/api/rooms', { nickname: 'a', solo: true, passcode: 'x'.repeat(21) })).status).toBe(400);

    // CLI: join <CODE> <name> <passcode>
    expect(parseCommand(`join ${priv.code} kim open sesame`, null, null)).toEqual({ kind: 'join', code: priv.code, nickname: 'kim', passcode: 'open sesame' });
  });
});

describe('e2e 2: a run from fight to reward, shop and the map', () => {
  it('combat -> reward pick -> shop buy -> next room vote, then the run is recorded in the hall of fame', async () => {
    const t = await start();
    let shopSeen = false;
    let rewardSeen = false;
    let finished: string | null = null;
    // Seeds are random: try a few solo runs until one shows a reward and a shop.
    for (let attempt = 0; attempt < 8 && !(shopSeen && rewardSeen && finished); attempt++) {
      const r = await t.create({ nickname: 'solo', solo: true, difficulty: 'EASY' });
      await t.lobby(r.code, r.token, { cls: 'dealer', ready: true, idle: 'auto' });
      let s = await t.state(r.code);
      expect(s.phase).toBe('vote');

      // first room: vote a fight
      const fight = s.choices.findIndex((id) => ['combat', 'elite'].includes(findNode(s.map, id)!.type));
      if (fight >= 0) {
        expect((await t.act(r.code, r.token, { type: 'vote', choice: fight + 1 })).status).toBe(200);
        s = await t.state(r.code);
        expect(s.phase).toBe('combat');
        s = await t.playUntil(r.code, (x) => x.phase !== 'combat');
        if (s.phase === 'reward') {
          rewardSeen = true;
          expect(s.rewards[r.playerId]).toHaveLength(3);
          expect((await t.act(r.code, r.token, { type: 'pick', choice: 1 })).status).toBe(200);
          s = await t.state(r.code);
          expect(s.phase).not.toBe('reward');
        }
      }

      s = await t.playUntil(r.code, (x) => x.phase === 'shop');
      if (s.phase === 'shop') {
        shopSeen = true;
        const me = s.players[0];
        const stock = s.shop[me.id];
        const i = stock.findIndex((e) => e.price <= me.gold && (e.kind !== 'item' || me.items.length < 3));
        if (i >= 0) {
          const res = await t.act(r.code, r.token, { type: 'buy', choice: i + 1 });
          expect(res.status).toBe(200);
          const after = await t.state(r.code);
          expect(after.players[0].gold).toBe(me.gold - stock[i].price);
          expect(after.log.some((e) => e.text.includes(`bought [${stock[i].name}]`))).toBe(true);
        }
        expect((await t.act(r.code, r.token, { type: 'leave' })).status).toBe(200);
        s = await t.state(r.code);
        expect(['vote', 'combat', 'event', 'campfire', 'result']).toContain(s.phase);
        if (s.phase === 'vote') {
          // move on the map
          const before = s.depth;
          expect((await t.act(r.code, r.token, { type: 'vote', choice: 1 })).status).toBe(200);
          expect((await t.state(r.code)).depth).toBeGreaterThan(before);
        }
      }
      s = await t.playUntil(r.code, () => false, 1500);
      if (s.phase === 'result') finished = r.code;
    }
    expect(rewardSeen).toBe(true);
    expect(shopSeen).toBe(true);
    expect(finished).not.toBeNull();

    // e2e 5: hall of fame has the finished run
    const hall = (await t.call('GET', '/api/hall')).body as HallEntry[];
    expect(hall.length).toBeGreaterThan(0);
    expect(hall[0]).toMatchObject({ party: [{ name: 'solo', cls: 'dealer' }] });
    expect(typeof hall[0].seed).toBe('number');
  }, 120_000);
});

describe('e2e 3: leaving and shift change', () => {
  it('a newcomer takes over the seat of the hero who left first (class, gear, gold kept, HP >= 50%)', async () => {
    const t = await start();
    const host = await t.create({ nickname: 'host', solo: false, maxPlayers: 3, timeout: '1h' });
    const p1 = (await t.join(host.code, 'ann')).body as JoinRes;
    const p2 = (await t.join(host.code, 'bob')).body as JoinRes;
    await t.lobby(host.code, host.token, { cls: 'tank', ready: true });
    await t.lobby(host.code, p1.token, { cls: 'healer', ready: true });
    await t.lobby(host.code, p2.token, { cls: 'dealer', ready: true });
    expect((await t.state(host.code)).phase).toBe('vote');

    // the list offers no shift join while the party is full
    let list = (await t.call('GET', '/api/rooms')).body as RoomListItem[];
    expect(list.find((r) => r.code === host.code)!.joinable).toBe(false);
    expect((await t.join(host.code, 'late')).status).toBe(409);

    // bob leaves first, then ann; bob's seat is handed over first
    const raw = t.db.prepare('SELECT state_json FROM rooms WHERE code = ?').get(host.code) as { state_json: string };
    const st = JSON.parse(raw.state_json) as RunState;
    const bob = st.players.find((p) => p.id === p2.playerId)!;
    bob.gold = 123;
    bob.hp = 10;
    bob.relics = ['lucky_coin'];
    t.db.prepare('UPDATE rooms SET state_json = ? WHERE code = ?').run(JSON.stringify(st), host.code);
    expect((await t.call('POST', `/api/rooms/${host.code}/leave`, {}, { token: p2.token })).status).toBe(200);
    expect((await t.call('POST', `/api/rooms/${host.code}/leave`, {}, { token: p1.token })).status).toBe(200);

    list = (await t.call('GET', '/api/rooms')).body as RoomListItem[];
    expect(list.find((r) => r.code === host.code)).toMatchObject({ status: 'running', activePlayers: 1, joinable: true });

    const nw = await t.join(host.code, 'newbie');
    expect(nw.status).toBe(200);
    expect(nw.body).toMatchObject({ shift: 'takeover', playerId: p2.playerId });
    let s = await t.state(host.code);
    const seat = s.players.find((p) => p.id === p2.playerId)!;
    expect(seat).toMatchObject({ name: 'newbie', cls: 'dealer', gold: 123, left: false, alive: true, relics: ['lucky_coin'] });
    expect(seat.hp).toBe(Math.ceil(seat.maxHp * 0.5));
    expect(s.settings.solo).toBe(false);
    expect(s.log.some((e) => e.text === '@newbie took over the shift for @bob!')).toBe(true);
    // the old token stays dead, the new one works
    expect((await t.call('GET', `/api/rooms/${host.code}/state`, undefined, { token: p2.token })).status).toBe(401);
    const v = await t.view(host.code, nw.body.token);
    expect(v.me).toMatchObject({ id: p2.playerId, name: 'newbie' });
    expect(v.deadline).not.toBeNull();

    // next: ann's seat; then the party is full again
    const nw2 = await t.join(host.code, 'second');
    expect(nw2.body).toMatchObject({ shift: 'takeover', playerId: p1.playerId });
    expect((await t.state(host.code)).players.find((p) => p.id === p1.playerId)).toMatchObject({ name: 'second', cls: 'healer' });
    expect((await t.join(host.code, 'third')).status).toBe(409);

    // KO log line
    const before = getLang();
    setLang('ko');
    expect(tr('@newbie took over the shift for @bob!')).toBe('@newbie 님이 @bob 님의 자리를 이어받았다!');
    setLang(before);
  });

  it('with no seat to take over, a new hero joins (missing class first) and the next fight scales to the bigger party', async () => {
    const t = await start();
    const host = await t.create({ nickname: 'host', solo: false, maxPlayers: 3, timeout: '1h' });
    const p1 = (await t.join(host.code, 'ann')).body as JoinRes;
    await t.lobby(host.code, host.token, { cls: 'tank', ready: true });
    await t.lobby(host.code, p1.token, { cls: 'dealer', ready: true });
    await t.lobby(host.code, host.token, { start: true });
    let s = await t.state(host.code);
    expect(s.players).toHaveLength(2);

    const nw = await t.join(host.code, 'newbie');
    expect(nw.body.shift).toBe('new');
    s = await t.state(host.code);
    expect(s.players).toHaveLength(3);
    const hero = s.players.find((p) => p.id === nw.body.playerId)!;
    expect(hero.cls).toBe('healer'); // first class the party lacks
    expect(s.log.some((e) => e.text === '@newbie joined the shift as Healer!')).toBe(true);
    expect((await t.join(host.code, 'nope')).status).toBe(409);

    // everyone votes the same fight -> enemies are built for 3 heroes
    const fight = s.choices.findIndex((id) => ['combat', 'elite'].includes(findNode(s.map, id)!.type));
    if (fight >= 0) {
      for (const tok of [host.token, p1.token, nw.body.token]) await t.act(host.code, tok, { type: 'vote', choice: fight + 1 });
      s = await t.state(host.code);
      expect(s.phase).toBe('combat');
      expect(s.combatStats[hero.id]).toBeDefined();
    }

    // a requested class is honored
    const t2 = await start();
    const h2 = await t2.create({ nickname: 'h', solo: false, maxPlayers: 4 });
    const q = (await t2.join(h2.code, 'q')).body as JoinRes;
    await t2.lobby(h2.code, h2.token, { cls: 'tank', ready: true });
    await t2.lobby(h2.code, q.token, { cls: 'healer', ready: true });
    await t2.lobby(h2.code, h2.token, { start: true });
    expect((await t2.join(h2.code, 'z', { cls: 'tank' })).body.shift).toBe('new');
    expect((await t2.state(h2.code)).players.at(-1)!.cls).toBe('tank');
    expect((await t2.join(h2.code, 'y', { cls: 'wizard' })).status).toBe(400);
  });
});

describe('e2e 4: party chat and the admin toolbox', () => {
  it('chat, watch, force turn, announce, kick and delete', async () => {
    const t = await start();
    const host = await t.create({ nickname: 'host', solo: false, maxPlayers: 2, timeout: '1h' });
    const p1 = (await t.join(host.code, 'ann')).body as JoinRes;
    await t.lobby(host.code, host.token, { cls: 'tank', ready: true, idle: 'auto' });
    await t.lobby(host.code, p1.token, { cls: 'healer', ready: true, idle: 'auto' });

    expect((await t.call('POST', `/api/rooms/${host.code}/chat`, { text: 'go left' }, { token: host.token })).status).toBe(200);
    expect((await t.view(host.code, p1.token)).chats.map((c: { text: string }) => c.text)).toEqual(['go left']);

    const w = await t.watch(host.code);
    expect(w.spectator).toBe(true);
    expect(w.chats).toHaveLength(1);

    const v0 = (await t.state(host.code)).version;
    expect((await t.force(host.code)).status).toBe(200);
    const s1 = await t.state(host.code);
    expect(s1.version).toBeGreaterThan(v0);
    expect(s1.log.some((e) => e.text === 'Admin forced the turn forward.')).toBe(true);

    expect((await t.call('POST', `/api/admin/rooms/${host.code}/announce`, { message: 'lunch in 5' }, { admin: true })).status).toBe(200);
    expect((await t.view(host.code, host.token)).notices[0].text).toBe('lunch in 5');

    const k = await t.call('POST', `/api/admin/rooms/${host.code}/kick`, { playerId: p1.playerId }, { admin: true });
    expect(k.body.status).toBe('running');
    expect((await t.call('GET', `/api/rooms/${host.code}/state`, undefined, { token: p1.token })).status).toBe(401);
    expect((await t.state(host.code)).log.some((e) => e.text === '@ann was removed by admin.')).toBe(true);

    // the kicked seat can be taken over by someone new
    expect((await t.join(host.code, 'sub')).body.shift).toBe('takeover');

    expect((await t.call('DELETE', `/api/admin/rooms/${host.code}`, undefined, { admin: true })).status).toBe(200);
    expect((await t.call('GET', `/api/rooms/${host.code}/state`, undefined, { token: host.token })).status).toBe(404);
  });
});

describe('e2e: spam guards', () => {
  it('per-IP limits: 10 rooms a minute, 30 joins / chats a minute (429 after that)', async () => {
    let now = 1_000_000;
    const t = await start({ rateLimit: true });
    const { RateLimiter } = await import('../src/server/ratelimit');
    for (let i = 0; i < 10; i++) expect((await t.call('POST', '/api/rooms', { nickname: `n${i}`, solo: true })).status).toBe(200);
    const r = await t.call('POST', '/api/rooms', { nickname: 'n10', solo: true });
    expect(r.status).toBe(429);
    expect(r.body.error).toMatch(/Too many requests/);

    const host = (await t.call('GET', '/api/rooms')).body[0] as RoomListItem;
    for (let i = 0; i < 30; i++) await t.join(host.code, `j${i}`);
    expect((await t.join(host.code, 'j30')).status).toBe(429);

    // the window resets after a minute
    const lim = new RateLimiter({ x: { max: 2 } }, () => now);
    expect([lim.take('x', 'ip'), lim.take('x', 'ip'), lim.take('x', 'ip')]).toEqual([0, 0, 60]);
    expect(lim.take('x', 'other')).toBe(0);
    now += 60_000;
    expect(lim.take('x', 'ip')).toBe(0);
  });

  it('MAX_ACTIVE_ROOMS caps lobby + running rooms; limits are off by default under tests', async () => {
    const t = await start({ maxActiveRooms: 2 });
    expect((await t.call('POST', '/api/rooms', { nickname: 'a', solo: true })).status).toBe(200);
    expect((await t.call('POST', '/api/rooms', { nickname: 'b', solo: true })).status).toBe(200);
    const third = await t.call('POST', '/api/rooms', { nickname: 'c', solo: true });
    expect(third.status).toBe(429);
    expect(third.body.error).toMatch(/Too many active rooms/);
    const free = await start();
    for (let i = 0; i < 15; i++) expect((await free.call('POST', '/api/rooms', { nickname: `x${i}`, solo: true })).status).toBe(200);
  });
});

describe('e2e: v1.0 strings', () => {
  it('every new UI string has English and Korean, server errors read in Korean', () => {
    for (const k of ['shiftTakeover', 'shiftNew', 'joinShift', 'privateRoom', 'passcode', 'passcodePh', 'passcodeAsk', 'passcodeGo', 'privTag', 'lockTitle'] as const) {
      const [en, ko] = UI[k];
      expect(en.trim(), k).not.toBe('');
      expect(/[가-힣]/.test(ko), k).toBe(true);
    }
    const before = getLang();
    setLang('ko');
    for (const m of ['Wrong passcode for this room.', 'Too many active rooms right now. Try again later.', 'Too many requests. Try again in 12s.', 'Passcode must be at most 20 characters.', '@a joined the shift as Healer!']) {
      expect(/[가-힣]/.test(tr(m)), m).toBe(true);
    }
    setLang(before);
  });
});
