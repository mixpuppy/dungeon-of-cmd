import { afterEach, describe, expect, it } from 'vitest';
import type { RunState } from '../src/engine';
import { buildApp } from '../src/server/app';
import { CHAT_MAX, cleanChat } from '../src/server/admin';
import { openDb } from '../src/server/db';
import { RoomService } from '../src/server/rooms';
import { UI, getLang, setLang, ui, tr } from '../src/client/i18n';
import { CHAT_MAX as CLIENT_CHAT_MAX, chatLine, chatText } from '../src/client/chat';
import { shopPurchases, spectatorStatus } from '../src/client/stall';
import { asRoomView } from '../src/client/api';
import type { RoomView } from '../src/shared/api';

const KEY = 'test-admin-key-v081';
const apps: { close: () => Promise<unknown> }[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

async function setup() {
  const built = buildApp({ dbFile: ':memory:', adminKey: KEY, tickMs: 3_600_000 });
  apps.push(built.app);
  await built.app.ready();
  const { app } = built;
  const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, opts: { token?: string; admin?: boolean; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.token) headers['x-player-token'] = opts.token;
    if (opts.admin) headers['x-admin-key'] = KEY;
    const res = await app.inject({ method, url, headers, payload: opts.body as object | undefined });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  const coop = async (n = 3) => {
    const host = (await call('POST', '/api/rooms', { body: { nickname: 'host', solo: false, maxPlayers: n, timeout: '1h' } })).body;
    const players = [host];
    for (let i = 1; i < n; i++) players.push((await call('POST', `/api/rooms/${host.code}/join`, { body: { nickname: `p${i}` } })).body);
    const classes = ['tank', 'healer', 'dealer', 'debuffer'];
    for (let i = 0; i < n; i++) await call('POST', `/api/rooms/${host.code}/lobby`, { token: players[i].token, body: { cls: classes[i], ready: true } });
    return { code: host.code as string, players: players as { token: string; playerId: string }[] };
  };
  return { ...built, call, coop };
}

/** Read an SSE response until `until` shows up (or the time runs out). */
async function readSse(res: Response, until: RegExp, ms = 3000): Promise<string> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let text = '';
  const end = Date.now() + ms;
  while (!until.test(text) && Date.now() < end) {
    const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((ok) => setTimeout(() => ok({ done: true, value: undefined }), end - Date.now()))]);
    if (r.done) break;
    text += dec.decode(r.value);
  }
  await reader.cancel().catch(() => {});
  return text;
}

describe('v0.8.1 kicked event', () => {
  it('the kicked player gets a `kicked` event before the update that revokes the token', async () => {
    const built = await setup();
    const { code, players } = await built.coop();
    await built.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (built.app.server.address() as { port: number }).port;
    const victim = players[2];
    const stream = await fetch(`http://127.0.0.1:${port}/api/rooms/${code}/events?token=${encodeURIComponent(victim.token)}`);
    const reading = readSse(stream, /event: kicked[\s\S]*event: update/);
    await new Promise((r) => setTimeout(r, 50));
    const r = await built.call('POST', `/api/admin/rooms/${code}/kick`, { admin: true, body: { playerId: victim.playerId } });
    expect(r.status).toBe(200);
    const text = await reading;
    const kickAt = text.indexOf('event: kicked');
    expect(kickAt).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('event: update', kickAt)).toBeGreaterThan(kickAt);
    const data = JSON.parse(/event: kicked\ndata: (.*)\n/.exec(text)![1]);
    expect(data).toEqual({ type: 'kicked', playerId: victim.playerId });
    // and the token is dead afterwards
    expect((await built.call('GET', `/api/rooms/${code}/state`, { token: victim.token })).status).toBe(401);
  });

  it('a failed kick (unknown player) sends no event', () => {
    const db = openDb(':memory:');
    const rooms = new RoomService(db);
    const room = rooms.createRoom({ nickname: 'a', solo: false, maxPlayers: 2 } as never);
    const sent: string[] = [];
    expect(() => rooms.kick(room.code, 'nobody', (_c, id) => sent.push(id))).toThrow(/No such player/);
    expect(sent).toEqual([]);
    rooms.kick(room.code, room.playerId, (_c, id) => sent.push(id));
    expect(sent).toEqual([room.playerId]);
    db.close();
  });
});

describe('v0.8.1 spectator rewards / shop', () => {
  it('watch carries every hero\'s reward cards and shop stock; a player only sees their own', async () => {
    const built = await setup();
    const { code, players } = await built.coop(2);
    const row = built.db.prepare('SELECT state_json FROM rooms WHERE code = ?').get(code) as { state_json: string };
    const s = JSON.parse(row.state_json) as RunState;
    const card = (id: string) => ({ kind: 'relic', id, name: id, desc: 'x', rarity: 'common' });
    s.phase = 'reward';
    s.rewards = { [players[0].playerId]: [card('a'), card('b'), card('c')], [players[1].playerId]: [card('d'), card('e'), card('f')] } as never;
    s.shop = { [players[0].playerId]: [{ kind: 'item', id: 'potion', name: 'Potion', desc: 'x', price: 20 }], [players[1].playerId]: [] } as never;
    built.db.prepare('UPDATE rooms SET state_json = ? WHERE code = ?').run(JSON.stringify(s), code);

    const w = await built.call('GET', `/api/admin/rooms/${code}/watch`, { admin: true });
    expect(w.body.spectator).toBe(true);
    expect(Object.keys(w.body.state.rewards).sort()).toEqual([players[0].playerId, players[1].playerId].sort());
    expect(w.body.state.rewards[players[1].playerId]).toHaveLength(3);
    expect(w.body.state.shop[players[0].playerId]).toHaveLength(1);
    const mine = await built.call('GET', `/api/rooms/${code}/state`, { token: players[0].token });
    expect(Object.keys(mine.body.state.rewards)).toEqual([players[0].playerId]);

    // status per hero: still choosing until submitted / cards gone
    const v = asRoomView(w.body) as RoomView;
    v.pending = [players[0].playerId, players[1].playerId];
    v.submitted = [players[1].playerId];
    expect(spectatorStatus(v, w.body.state, players[0].playerId)).toBe('waiting');
    expect(spectatorStatus(v, w.body.state, players[1].playerId)).toBe('done');
  });

  it('shop purchases are read from the log since the merchant arrived', () => {
    const line = (text: string, seq: number) => ({ seq, lv: 'OK', text, ts: '' });
    const s = {
      log: [
        line('A traveling merchant sets up shop. (buy <n> / rest / leave)', 1),
        line('@old bought [Bomb] for 10G', 2),
        line('The party leaves the shop.', 3),
        line('A traveling merchant sets up shop. (buy <n> / rest / leave)', 4),
        line('@ann bought [Health Potion] for 20G', 5),
        line('@bob bought [Iron Ring] for 55G', 6),
        line('@ann bought [Bomb] for 15G', 7),
      ],
    } as unknown as RunState;
    expect(shopPurchases(s, 'ann')).toEqual([
      { name: 'Health Potion', price: 20 },
      { name: 'Bomb', price: 15 },
    ]);
    expect(shopPurchases(s, 'old')).toEqual([]);
    expect(shopPurchases({ log: [] } as unknown as RunState, 'ann')).toEqual([]);
  });
});

describe('v0.8.1 party chat', () => {
  it('POST /chat: token required, cleaned, max 120, kept in the view (players and spectators)', async () => {
    const built = await setup();
    const { code, players } = await built.coop(2);
    expect((await built.call('POST', `/api/rooms/${code}/chat`, { body: { text: 'hi' } })).status).toBe(401);
    expect((await built.call('POST', `/api/rooms/${code}/chat`, { token: players[0].token, body: { text: '   ' } })).status).toBe(400);
    expect((await built.call('POST', `/api/rooms/${code}/chat`, { token: players[0].token, body: { text: '<\u0007>' } })).status).toBe(400);

    const raw = '  Attack e1 first!  <b>ok</b>\n 탱커 앞으로 ';
    const r = await built.call('POST', `/api/rooms/${code}/chat`, { token: players[0].token, body: { text: raw } });
    expect(r.status).toBe(200);
    expect(r.body.chat.text).toBe('Attack e1 first! b ok /b 탱커 앞으로');
    expect(r.body.chat.name).toBe('host');
    expect(r.body.chat.playerId).toBe(players[0].playerId);

    const long = await built.call('POST', `/api/rooms/${code}/chat`, { token: players[1].token, body: { text: 'x'.repeat(500) } });
    expect(long.body.chat.text).toHaveLength(120);

    const seen = await built.call('GET', `/api/rooms/${code}/state`, { token: players[1].token });
    expect(seen.body.chats.map((c: { name: string }) => c.name)).toEqual(['host', 'p1']);
    const watched = await built.call('GET', `/api/admin/rooms/${code}/watch`, { admin: true });
    expect(watched.body.chats).toHaveLength(2);
  });

  it('keeps the latest 30 lines and is sent live as an SSE `chat` event', async () => {
    const built = await setup();
    const { code, players } = await built.coop(2);
    for (let i = 0; i < 35; i++) await built.call('POST', `/api/rooms/${code}/chat`, { token: players[i % 2].token, body: { text: `m${i}` } });
    const v = await built.call('GET', `/api/rooms/${code}/state`, { token: players[0].token });
    expect(v.body.chats).toHaveLength(30);
    expect(v.body.chats[0].text).toBe('m5');
    expect(v.body.chats[29].text).toBe('m34');

    await built.app.listen({ port: 0, host: '127.0.0.1' });
    const port = (built.app.server.address() as { port: number }).port;
    const stream = await fetch(`http://127.0.0.1:${port}/api/admin/rooms/${code}/events?adminKey=${KEY}`);
    const reading = readSse(stream, /event: chat/);
    await new Promise((r) => setTimeout(r, 50));
    await built.call('POST', `/api/rooms/${code}/chat`, { token: players[1].token, body: { text: 'live!' } });
    const text = await reading;
    const data = JSON.parse(/event: chat\ndata: (.*)\n/.exec(text)![1]);
    expect(data.text).toBe('live!');
    expect(data.name).toBe('p1');
  });

  it('server and client agree on the limit; cleanChat strips control chars and <>', () => {
    expect(CHAT_MAX).toBe(120);
    expect(CLIENT_CHAT_MAX).toBe(CHAT_MAX);
    expect(cleanChat('a\u0000b<c>')).toBe('a b c');
    expect(cleanChat(undefined)).toBe('');
  });

  it('say / c commands: c <number> stays "choose"', () => {
    expect(chatText('say hello team')).toBe('hello team');
    expect(chatText('SAY  Hi')).toBe('Hi');
    expect(chatText('c 힐 부탁')).toBe('힐 부탁');
    expect(chatText('c 2')).toBeNull();
    expect(chatText('c')).toBeNull();
    expect(chatText('say')).toBe('');
    expect(chatText('scout e1')).toBeNull();
    expect(chatText('choose 1')).toBeNull();
  });

  it('chat lines are printed as typed, never translated', () => {
    const c = { id: 'c1', playerId: 'p', name: 'ann', text: 'Attack', at: 0 };
    expect(chatLine(c)).toBe('@ann: Attack');
    const before = getLang();
    setLang('ko');
    // the log shows CHAT lines raw; tr() would turn known words into Korean
    expect(chatLine(c)).toBe('@ann: Attack');
    setLang(before);
  });
});

describe('v0.8.1 UI strings', () => {
  const keys = ['kickedMe', 'specDone', 'specWaiting', 'specPicked', 'specBought', 'specNone', 'specRested', 'specLeft', 'chatBtn', 'chatPh', 'chatSend', 'chatUsage', 'chatNoRoom', 'chatSpectator'] as const;
  it('every new string has English and Korean', () => {
    for (const k of keys) {
      const [en, ko] = UI[k];
      expect(en.trim(), k).not.toBe('');
      expect(/[가-힣]/.test(ko), k).toBe(true);
    }
  });
  it('kicked message in both languages, empty-chat error translated', () => {
    const before = getLang();
    setLang('ko');
    expect(ui('kickedMe')).toBe('관리자에 의해 퇴장되었습니다.');
    expect(tr('Message is empty.')).toBe('메시지가 비어 있습니다.');
    setLang('en');
    expect(ui('kickedMe')).toBe('You were removed by the admin.');
    setLang(before);
  });
});
