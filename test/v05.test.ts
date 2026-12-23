import { afterEach, describe, expect, it } from 'vitest';
import { HOME_HELP } from '../src/client/parser';
import { HOME_HELP_KO, UI, setLang, tr } from '../src/client/i18n';
import { createRun, leaveRun, partySize, pendingPlayers, startCombat, type ClassId, type RunState } from '../src/engine';
import { TIMEOUT_POLICIES, type TimeoutPolicy } from '../src/shared/api';
import { openDb } from '../src/server/db';
import { RoomService } from '../src/server/rooms';
import { computeDeadline, normalizeTimeout } from '../src/server/time';

const HANGUL = /[가-힣]/;

function service(start = new Date(2026, 11, 14, 10, 0, 0).getTime()) {
  let now = start; // Monday 10:00 local time
  const db = openDb(':memory:');
  const svc = new RoomService(db, () => {}, () => now);
  return { svc, db, advance: (ms: number) => (now += ms) };
}

/** Create a co-op room, seat everyone with a class and start the run. */
function party(svc: RoomService, classes: ClassId[], opts: { timeout?: TimeoutPolicy; businessHours?: boolean } = {}) {
  const names = ['lee', 'park', 'choi', 'kang'];
  const host = svc.createRoom({ nickname: names[0], solo: false, maxPlayers: classes.length, timeout: opts.timeout ?? '1h', businessHours: opts.businessHours ?? false });
  const seats = [host, ...classes.slice(1).map((_, i) => svc.joinRoom(host.code, names[i + 1]))];
  seats.forEach((p, i) => svc.lobby(host.code, p.token, { cls: classes[i], ready: true }));
  return { code: host.code, seats };
}

afterEach(() => setLang('en'));

// ---------------------------------------------------------------- timeouts

describe('timeout policies', () => {
  const t0 = new Date(2026, 11, 14, 10, 0, 0).getTime();

  it('supports 1m / 3m / 5m / 10m / 30m / 1h / none', () => {
    const mins: Record<string, number> = { '1m': 1, '3m': 3, '5m': 5, '10m': 10, '30m': 30, '1h': 60 };
    for (const p of TIMEOUT_POLICIES) {
      const d = computeDeadline(t0, p, false);
      if (p === 'none') expect(d).toBeNull();
      else expect(d).toBe(t0 + mins[p] * 60_000);
    }
  });

  it('legacy or unknown values fall back safely', () => {
    expect(normalizeTimeout('4h')).toBe('1h');
    expect(normalizeTimeout('8h')).toBe('1h');
    expect(normalizeTimeout('bogus')).toBe('1h');
    expect(normalizeTimeout(undefined)).toBe('1h');
    expect(normalizeTimeout('3m')).toBe('3m');
    expect(computeDeadline(t0, '4h', false)).toBe(t0 + 60 * 60_000);
  });

  it('an old room stored with 4h still loads, lists and ticks', () => {
    const { svc, db, advance } = service();
    const { code, seats } = party(svc, ['tank', 'dealer']);
    db.prepare("UPDATE rooms SET timeout = '4h' WHERE code = ?").run(code);
    expect(svc.view(code, seats[0].token).room.timeout).toBe('1h');
    expect(svc.list().find((r) => r.code === code)!.timeoutPolicy).toBe('1h');
    svc.act(code, seats[0].token, { type: 'vote', choice: 1 });
    advance(61 * 60_000);
    expect(svc.tick()).toBe(1);
  });

  it('a 1-minute room resolves after one minute', () => {
    const { svc, advance } = service();
    const { code, seats } = party(svc, ['tank', 'healer'], { timeout: '1m' });
    const v = svc.view(code, seats[0].token);
    expect(v.deadline! - v.serverTime).toBe(60_000);
    advance(30_000);
    expect(svc.tick()).toBe(0);
    advance(31_000);
    expect(svc.tick()).toBe(1);
    expect(svc.view(code, seats[0].token).state!.phase).not.toBe('vote');
  });

  it('unknown timeout on create becomes 1h', () => {
    const { svc } = service();
    const r = svc.createRoom({ nickname: 'kim', solo: false, maxPlayers: 2, timeout: '4h' as never });
    expect(svc.view(r.code, r.token).room.timeout).toBe('1h');
  });
});

// ---------------------------------------------------------------- room list + names

describe('GET /api/rooms and room names', () => {
  it('stores the room name and shows it in the view', () => {
    const { svc } = service();
    const r = svc.createRoom({ nickname: 'kim', solo: false, maxPlayers: 3, name: '  Friday Raid  ' });
    expect(svc.view(r.code, r.token).room.name).toBe('Friday Raid');
    const d = svc.createRoom({ nickname: 'lee', solo: true });
    expect(svc.view(d.code, d.token).room.name).toBe("lee's dungeon");
  });

  it('lists lobby and running rooms newest first with all fields', () => {
    const { svc, advance } = service();
    const a = svc.createRoom({ nickname: 'kim', solo: false, maxPlayers: 3, difficulty: 'HARD', timeout: '5m', businessHours: true, name: 'Old room' });
    svc.joinRoom(a.code, 'park');
    advance(1000);
    const { code: runningCode } = party(svc, ['tank', 'dealer'], { timeout: '10m' });
    advance(1000);
    const done = svc.createRoom({ nickname: 'solo1', solo: true });
    svc.leave(done.code, done.token); // abandoned -> hidden

    const list = svc.list();
    expect(list.map((r) => r.code)).toEqual([runningCode, a.code]);
    expect(list[1]).toEqual({
      code: a.code,
      name: 'Old room',
      difficulty: 'HARD',
      timeoutPolicy: '5m',
      businessHoursOnly: true,
      status: 'lobby',
      activePlayers: 2,
      maxPlayers: 3,
      hostNickname: 'kim',
      floor: null,
      createdAt: expect.any(Number),
      solo: false,
      joinable: false,
      locked: false,
      isPrivate: false,
    });
    expect(list[0]).toMatchObject({ status: 'running', activePlayers: 2, maxPlayers: 2, hostNickname: 'lee', floor: 1, timeoutPolicy: '10m', businessHoursOnly: false });
  });
});

// ---------------------------------------------------------------- leaving

describe('leaving a room', () => {
  it('lobby: the seat is freed and the host passes to the next player', () => {
    const { svc } = service();
    const a = svc.createRoom({ nickname: 'kim', solo: false, maxPlayers: 3 });
    const b = svc.joinRoom(a.code, 'park');
    expect(svc.leave(a.code, a.token).status).toBe('lobby');
    const v = svc.view(b.code, b.token);
    expect(v.lobby.map((p) => p.name)).toEqual(['park']);
    expect(v.room.hostId).toBe(b.playerId);
    expect(() => svc.view(a.code, a.token)).toThrow(/token/);
    expect(svc.leave(b.code, b.token).status).toBe('abandoned');
    expect(svc.list().find((r) => r.code === a.code)).toBeUndefined();
  });

  it('(a) the phase resolves at once when everyone left has already submitted', () => {
    const { svc } = service();
    const { code, seats } = party(svc, ['tank', 'dealer', 'healer']);
    svc.act(code, seats[0].token, { type: 'vote', choice: 1 });
    svc.act(code, seats[1].token, { type: 'vote', choice: 1 });
    expect(svc.view(code, seats[0].token).state!.phase).toBe('vote');
    svc.leave(code, seats[2].token);
    const v = svc.view(code, seats[0].token);
    expect(v.state!.phase).not.toBe('vote');
    expect(v.state!.log.some((e) => e.lv === 'WARN' && e.text === '@choi left the dungeon.')).toBe(true);
    expect(v.state!.players.find((p) => p.name === 'choi')!.left).toBe(true);
    // Still a co-op run: the turn timer keeps running for the two that remain.
    expect(v.state!.settings.solo).toBe(false);
    expect(v.pending).not.toContain(seats[2].playerId);
    expect(svc.list().find((r) => r.code === code)!.activePlayers).toBe(2);
  });

  it('a left player is out of combat, votes and rewards', () => {
    let s = createRun(7, 'NORMAL', [
      { id: 'p1', name: 'kim', cls: 'tank' },
      { id: 'p2', name: 'lee', cls: 'dealer' },
      { id: 'p3', name: 'park', cls: 'healer' },
    ]);
    s = leaveRun(s, 'p3');
    expect(pendingPlayers(s)).toEqual(['p1', 'p2']);
    s.nodeId = 'n';
    s.nodeType = 'combat';
    startCombat(s, 'combat', 'n');
    expect(pendingPlayers(s)).toEqual(['p1', 'p2']);
    for (const e of s.enemies) expect(e.intent?.targets ?? []).not.toContain('p3');
    // Leaving mid-fight moves announced attacks to someone still fighting.
    const mid = leaveRun(s, 'p2');
    for (const e of mid.enemies) expect(e.intent?.targets ?? []).not.toContain('p2');
    expect(pendingPlayers(mid)).toEqual(['p1']);
  });

  it('(b) the next fight is scaled for the players still in the run', () => {
    const fight = (s: RunState) => {
      s.nodeId = 'z1-test';
      s.nodeType = 'combat';
      startCombat(s, 'combat', 'z1-test');
      return s.enemies.map((e) => [e.kind, e.maxHp, e.atk]);
    };
    const three = createRun(42, 'NORMAL', [
      { id: 'p1', name: 'kim', cls: 'tank' },
      { id: 'p2', name: 'lee', cls: 'dealer' },
      { id: 'p3', name: 'park', cls: 'healer' },
    ]);
    const two = createRun(42, 'NORMAL', [
      { id: 'p1', name: 'kim', cls: 'tank' },
      { id: 'p2', name: 'lee', cls: 'dealer' },
    ]);
    const before = fight(structuredClone(three));
    const after = fight(leaveRun(three, 'p3'));
    expect(after).toEqual(fight(two));
    expect(after).not.toEqual(before);
    expect(partySize(leaveRun(three, 'p3'))).toBe(2);
  });

  it('(c) 2 -> 1 switches the last hero to solo rules', () => {
    const { svc } = service();
    const { code, seats } = party(svc, ['tank', 'dealer'], { timeout: '1m' });
    expect(svc.view(code, seats[0].token).deadline).not.toBeNull();
    svc.leave(code, seats[0].token);
    let v = svc.view(code, seats[1].token);
    expect(v.state!.settings.solo).toBe(true);
    expect(v.deadline).toBeNull();
    expect(v.state!.log.some((e) => e.text === '@park carries on alone. Solo rules apply.')).toBe(true);
    // Instant resolve: one submission is enough.
    expect(svc.act(code, seats[1].token, { type: 'vote', choice: 1 }).resolved).toBe(true);
    v = svc.view(code, seats[1].token);
    expect(v.deadline).toBeNull();
    // Solo scaling and solo-only rules from here on.
    const s = leaveRun(
      createRun(42, 'NORMAL', [
        { id: 'p1', name: 'kim', cls: 'tank' },
        { id: 'p2', name: 'lee', cls: 'dealer' },
      ]),
      'p1',
    );
    s.nodeId = 'z1-test';
    s.nodeType = 'combat';
    startCombat(s, 'combat', 'z1-test');
    const solo = createRun(42, 'NORMAL', [{ id: 'p2', name: 'lee', cls: 'dealer' }]);
    solo.nodeId = 'z1-test';
    solo.nodeType = 'combat';
    startCombat(solo, 'combat', 'z1-test');
    expect(s.enemies.map((e) => [e.maxHp, e.atk])).toEqual(solo.enemies.map((e) => [e.maxHp, e.atk]));
  });

  it('(d) everyone leaving abandons the run', () => {
    const { svc } = service();
    const { code, seats } = party(svc, ['tank', 'dealer']);
    expect(svc.leave(code, seats[0].token).status).toBe('running');
    expect(svc.leave(code, seats[1].token).status).toBe('abandoned');
    expect(svc.list().find((r) => r.code === code)).toBeUndefined();
    expect(svc.tick()).toBe(0);
  });
});

// ---------------------------------------------------------------- translations

describe('v0.5 UI strings are translated', () => {
  it('every start screen / room control string has English and Korean', () => {
    const missing = Object.entries(UI).filter(([, [en, ko]]) => !en.trim() || !ko.trim() || !HANGUL.test(ko));
    expect(missing).toEqual([]);
    expect(HOME_HELP_KO.length).toBe(HOME_HELP.length);
  });

  it('leave log lines read in Korean', () => {
    setLang('ko');
    expect(tr('@lee left the dungeon.')).toBe('@lee 님이 던전을 떠났다.');
    expect(tr('@kim carries on alone. Solo rules apply.')).toBe('@kim 혼자 남았다. 지금부터 솔로 규칙이 적용된다.');
    expect(HANGUL.test(tr('You left this run.'))).toBe(true);
    expect(HANGUL.test(tr('LEFT'))).toBe(true);
  });
});
