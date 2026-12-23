import { describe, expect, it } from 'vitest';
import { createRun, findNode, generateZone, resolvePhase } from '../src/engine';
import type { Submission } from '../src/engine/types';

describe('branching floor map', () => {
  it('every floor has 4-5 depths of 2-3 rooms, one boss, and every room is reachable', () => {
    for (let seed = 1; seed <= 60; seed++) {
      for (const zone of [1, 2, 3]) {
        const m = generateZone(seed, zone);
        expect(m.depths.length).toBeGreaterThanOrEqual(4);
        expect(m.depths.length).toBeLessThanOrEqual(5);
        for (const row of m.depths) {
          expect(row.length).toBeGreaterThanOrEqual(2);
          expect(row.length).toBeLessThanOrEqual(3);
        }
        const seen = new Set(m.depths[0].map((n) => n.id));
        for (const row of m.depths) for (const n of row) if (seen.has(n.id)) n.next.forEach((id) => seen.add(id));
        for (const row of m.depths) for (const n of row) expect(seen.has(n.id)).toBe(true);
        expect(seen.has(m.boss.id)).toBe(true);
        expect(m.depths.flat().filter((n) => n.type === 'campfire').length).toBeLessThanOrEqual(1);
        expect(m.depths.flat().some((n) => n.type === 'shop')).toBe(true);
      }
    }
  });

  it('routes really branch: most nodes offer two or more next rooms', () => {
    let multi = 0;
    let total = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const m = generateZone(seed, 2);
      for (const row of m.depths.slice(0, -1))
        for (const n of row) {
          total++;
          if (n.next.length >= 2) multi++;
        }
    }
    expect(multi / total).toBeGreaterThan(0.6);
  });

  it('campfire rooms appear and resting in one continues on the same floor', () => {
    let found: { seed: number } | null = null;
    for (let seed = 1; seed < 400 && !found; seed++) if (generateZone(seed, 1).depths.flat().some((n) => n.type === 'campfire')) found = { seed };
    expect(found).not.toBeNull();
    const s = createRun(found!.seed, 'NORMAL', [{ id: 'p1', name: 'kim', cls: 'tank' }]);
    const fire = s.map.depths.flat().find((n) => n.type === 'campfire')!;
    s.choices = [fire.id];
    s.players[0].hp = 20;
    let next = resolvePhase(s, { p1: { playerId: 'p1', action: { type: 'vote', choice: 1 } } as Submission });
    expect(next.phase).toBe('campfire');
    expect(next.visited).toEqual([fire.id]);
    next = resolvePhase(next, { p1: { playerId: 'p1', action: { type: 'rest' } } as Submission });
    expect(next.zone).toBe(1);
    expect(next.phase).toBe('vote');
    expect(next.players[0].hp).toBeGreaterThan(20);
    expect(next.choices).toEqual(findNode(next.map, fire.id)!.next);
  });
});
