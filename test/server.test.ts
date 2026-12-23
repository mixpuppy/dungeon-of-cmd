import { describe, expect, it } from 'vitest';
import { openDb } from '../src/server/db';
import { HttpError, RoomService } from '../src/server/rooms';
import { addBusinessTime, computeDeadline } from '../src/server/time';

function service(start = new Date(2026, 11, 14, 10, 0, 0).getTime()) {
  let now = start; // Monday 10:00 local time
  const notified: string[] = [];
  const svc = new RoomService(openDb(':memory:'), (c) => notified.push(c), () => now);
  return { svc, notified, advance: (ms: number) => (now += ms), now: () => now };
}

describe('business hours timeout', () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m, 0).getTime(); // Dec 2026: 14 = Monday

  it('adds plain time inside a window', () => {
    expect(addBusinessTime(at(14, 10), 60 * 60_000)).toBe(at(14, 11));
  });
  it('skips the lunch break', () => {
    expect(addBusinessTime(at(14, 11, 30), 60 * 60_000)).toBe(at(14, 13, 30));
  });
  it('skips the night', () => {
    expect(addBusinessTime(at(14, 17, 30), 60 * 60_000)).toBe(at(15, 9, 30));
  });
  it('skips the weekend', () => {
    expect(addBusinessTime(at(18, 17, 30), 60 * 60_000)).toBe(at(21, 9, 30)); // Fri -> Mon
    expect(addBusinessTime(at(19, 12, 0), 30 * 60_000)).toBe(at(21, 9, 30)); // Sat
  });
  it('none means no deadline, 24h mode ignores business hours', () => {
    expect(computeDeadline(at(14, 22), 'none', true)).toBeNull();
    expect(computeDeadline(at(14, 22), '30m', false)).toBe(at(14, 22, 30));
  });
});

describe('RoomService', () => {
  it('solo: create -> class -> run starts and actions resolve instantly', () => {
    const { svc } = service();
    const { code, token } = svc.createRoom({ nickname: 'kim', solo: true });
    svc.lobby(code, token, { cls: 'dealer', ready: true });
    let v = svc.view(code, token);
    expect(v.room.status).toBe('running');
    expect(v.deadline).toBeNull();
    expect(v.state!.phase).toBe('vote');
    const r = svc.act(code, token, { type: 'vote', choice: 1 });
    expect(r.resolved).toBe(true);
    v = svc.view(code, token);
    expect(v.state!.phase).not.toBe('vote');
  });

  it('rejects bad tokens, bad names, full rooms and invalid actions', () => {
    const { svc } = service();
    expect(() => svc.createRoom({ nickname: '!!!', solo: true })).toThrow(HttpError);
    const host = svc.createRoom({ nickname: 'lee', solo: false, maxPlayers: 2 });
    expect(() => svc.view(host.code, 'nope')).toThrow(/token/);
    svc.joinRoom(host.code, 'park');
    expect(() => svc.joinRoom(host.code, 'choi')).toThrow(/full/);
    expect(() => svc.act(host.code, host.token, { type: 'def' })).toThrow(/not started/);
  });

  it('co-op: waits for everyone, hides choices, then resolves', () => {
    const { svc, notified } = service();
    const a = svc.createRoom({ nickname: 'lee', solo: false, maxPlayers: 2, timeout: '1h' });
    const b = svc.joinRoom(a.code, 'park');
    svc.lobby(a.code, a.token, { cls: 'tank', ready: true });
    expect(svc.view(a.code, a.token).room.status).toBe('lobby');
    svc.lobby(b.code, b.token, { cls: 'healer', ready: true });
    expect(svc.view(a.code, a.token).room.status).toBe('running');
    expect(svc.act(a.code, a.token, { type: 'vote', choice: 1 }).resolved).toBe(false);
    const vb = svc.view(b.code, b.token);
    expect(vb.submitted).toEqual([a.playerId]);
    expect(vb.mySubmission).toBeNull();
    // Path votes are public so the map can show name chips.
    expect(vb.votes).toEqual({ [a.playerId]: 1 });
    expect(svc.act(b.code, b.token, { type: 'vote', choice: 1 }).resolved).toBe(true);
    expect(svc.view(a.code, a.token).votes).toEqual({});
    expect(notified.length).toBeGreaterThan(3);
  });

  it('undo removes a pending submission', () => {
    const { svc } = service();
    const a = svc.createRoom({ nickname: 'lee', solo: false, maxPlayers: 2 });
    const b = svc.joinRoom(a.code, 'park');
    svc.lobby(a.code, a.token, { cls: 'tank', ready: true });
    svc.lobby(b.code, b.token, { cls: 'healer', ready: true });
    svc.act(a.code, a.token, { type: 'vote', choice: 1 });
    svc.undo(a.code, a.token);
    expect(svc.view(a.code, a.token).submitted).toEqual([]);
  });

  it('timeout scheduler fills missing actions and resolves', () => {
    const { svc, advance } = service();
    const a = svc.createRoom({ nickname: 'lee', solo: false, maxPlayers: 2, timeout: '30m', businessHours: false });
    const b = svc.joinRoom(a.code, 'park');
    svc.lobby(a.code, a.token, { cls: 'tank', ready: true });
    svc.lobby(b.code, b.token, { cls: 'healer', ready: true });
    svc.act(a.code, a.token, { type: 'vote', choice: 2 });
    const v1 = svc.view(a.code, a.token).state!.version;
    expect(svc.tick()).toBe(0);
    advance(31 * 60_000);
    expect(svc.tick()).toBe(1);
    const v2 = svc.view(a.code, a.token).state!;
    expect(v2.version).toBeGreaterThan(v1);
    expect(v2.phase).not.toBe('vote');
  });

  it('host can start a co-op room before it is full', () => {
    const { svc } = service();
    const a = svc.createRoom({ nickname: 'lee', solo: false, maxPlayers: 4 });
    const b = svc.joinRoom(a.code, 'park');
    svc.lobby(a.code, a.token, { cls: 'tank', ready: true });
    svc.lobby(b.code, b.token, { cls: 'dealer', ready: true });
    expect(svc.view(a.code, a.token).room.status).toBe('lobby');
    expect(() => svc.lobby(b.code, b.token, { start: true })).toThrow(/host/);
    svc.lobby(a.code, a.token, { start: true });
    expect(svc.view(a.code, a.token).room.status).toBe('running');
  });

  it('a finished run is stored in the Hall of Fame', () => {
    const { svc } = service();
    const { code, token } = svc.createRoom({ nickname: 'kim', solo: true, difficulty: 'NIGHTMARE' });
    svc.lobby(code, token, { cls: 'healer', ready: true });
    for (let i = 0; i < 3000; i++) {
      const v = svc.view(code, token);
      if (v.room.status === 'finished') break;
      const s = v.state!;
      const act =
        s.phase === 'vote'
          ? { type: 'vote' as const, choice: 1 }
          : s.phase === 'combat'
            ? { type: 'def' as const }
            : s.phase === 'reward'
              ? { type: 'skip' as const }
              : s.phase === 'shop'
                ? { type: 'leave' as const }
                : s.phase === 'event'
                  ? { type: 'choose' as const, choice: 1 }
                  : { type: 'rest' as const };
      svc.act(code, token, act);
    }
    expect(svc.view(code, token).room.status).toBe('finished');
    const hall = svc.hall();
    expect(hall.length).toBe(1);
    expect(hall[0].party[0].name).toBe('kim');
  });
});
