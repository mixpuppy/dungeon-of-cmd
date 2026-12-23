import { describe, expect, it } from 'vitest';
import {
  createRun,
  hpScale,
  atkScale,
  budgetScale,
  multiTargets,
  pendingPlayers,
  resolvePhase,
  stream,
  Rng,
  hashParts,
  generateZone,
  startCombat,
  rollIntents,
  resolveCombatTurn,
  distributeFightRewards,
  type ClassId,
  type RunState,
  type Submission,
  type Action,
} from '../src/engine';
import { simulateRun } from '../src/sim/simulate';
import { enemyHpMul } from '../src/engine/scaling';

function run(classes: ClassId[], seed = 42, diff: 'EASY' | 'NORMAL' | 'HARD' | 'NIGHTMARE' = 'NORMAL'): RunState {
  return createRun(seed, diff, classes.map((cls, i) => ({ id: `p${i + 1}`, name: `hero${i + 1}`, cls })));
}

/** Put a fresh run straight into a fight of the given node type. */
function fight(classes: ClassId[], type: 'combat' | 'elite' | 'boss' = 'combat', zone = 1, seed = 7): RunState {
  const s = run(classes, seed);
  s.zone = zone;
  s.nodeId = `test-${type}-${zone}`;
  s.nodeType = type;
  startCombat(s, type, s.nodeId);
  return s;
}

function subs(entries: Record<string, Action>): Record<string, Submission> {
  const out: Record<string, Submission> = {};
  for (const [pid, action] of Object.entries(entries)) out[pid] = { playerId: pid, action };
  return out;
}

describe('deterministic PRNG', () => {
  it('produces the same sequence for the same seed', () => {
    const a = new Rng(123);
    const b = new Rng(123);
    const xs = Array.from({ length: 20 }, () => a.next());
    const ys = Array.from({ length: 20 }, () => b.next());
    expect(xs).toEqual(ys);
    expect(new Set(xs).size).toBe(20);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it('separates streams so one purpose never shifts another', () => {
    const a1 = stream(99, 'map', 1);
    const a2 = stream(99, 'map', 1);
    stream(99, 'combat', 'n1', 1).next(); // consuming another stream changes nothing
    expect(a1.next()).toBe(a2.next());
    expect(hashParts(99, 'map', 1)).not.toBe(hashParts(99, 'map', 2));
    expect(hashParts(99, 'map', 1)).not.toBe(hashParts(100, 'map', 1));
  });

  it('weighted pick respects zero weights', () => {
    const r = new Rng(5);
    for (let i = 0; i < 200; i++) expect(r.weighted(['a', 'b', 'c'], (x) => (x === 'b' ? 0 : 1))).not.toBe('b');
  });
});

describe('run reproducibility', () => {
  it('same seed + same inputs gives an identical run', () => {
    const a = simulateRun(2024, ['tank', 'healer']);
    const b = simulateRun(2024, ['tank', 'healer']);
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
  });

  it('generates the same map for the same seed and different maps for different seeds', () => {
    expect(generateZone(1, 1)).toEqual(generateZone(1, 1));
    const m = generateZone(1, 1);
    expect(m.depths.length).toBeGreaterThanOrEqual(4);
    expect(m.depths.length).toBeLessThanOrEqual(5);
    expect(m.depths.flat().some((n) => n.type === 'shop')).toBe(true);
    const last = m.depths[m.depths.length - 1];
    expect(last.some((n) => n.type === 'shop' || n.type === 'event')).toBe(true);
    for (const row of m.depths.slice(0, -1)) for (const n of row) expect(n.next.length).toBeGreaterThan(0);
  });

  it('resolvePhase does not mutate its input', () => {
    const s = run(['dealer']);
    const before = JSON.stringify(s);
    resolvePhase(s, subs({ p1: { type: 'vote', choice: 1 } }));
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('party size scaling (1-4 players)', () => {
  it('matches the design table', () => {
    expect(hpScale(1)).toBe(0.72);
    expect(hpScale(2)).toBe(1);
    expect(hpScale(3)).toBeCloseTo(1.45);
    expect(hpScale(4)).toBeCloseTo(1.9);
    expect(atkScale(1)).toBe(0.92);
    expect(atkScale(4)).toBeCloseTo(1.16);
    expect(budgetScale(1)).toBe(0.78);
    expect(budgetScale(4)).toBeCloseTo(1.6);
    expect(multiTargets(1, 2)).toBe(1);
    expect(multiTargets(4, 2)).toBe(3);
  });
});

describe('goblin stats', () => {
  const goblin = (classes: ClassId[]) => {
    for (let seed = 1; seed < 300; seed++) {
      const t = fight(classes, 'combat', 1, seed);
      const g = t.enemies.find((e) => e.kind === 'goblin_raider' && !e.mutation);
      if (g) return g;
    }
    throw new Error('no goblin');
  };
  // v0.8.1 balance: HP = 38 x size x composition multipliers (see src/engine/scaling.ts).
  it('solo dealer: HP 30 / ATK 8', () => {
    const g = goblin(['dealer']);
    expect(g.maxHp).toBe(30); // 38 x 0.72 (solo) x 1.08 (solo dealer)
    expect(g.atk).toBe(8);
  });
  it('4 players: HP 82 / ATK 13', () => {
    const g = goblin(['tank', 'dealer', 'healer', 'debuffer']);
    expect(g.maxHp).toBe(82);
    expect(g.atk).toBe(13); // 9 x 1.16 (4 players) x 1.2 (healer pressure)
  });
  it('a party without damage dealers faces much less enemy HP', () => {
    const th = goblin(['tank', 'healer']);
    expect(th.maxHp).toBe(Math.round(38 * enemyHpMul(2, 'NORMAL', ['tank', 'healer'])));
    expect(th.maxHp).toBeLessThan(goblin(['tank', 'dealer']).maxHp);
    expect(goblin(['tank', 'debuffer']).maxHp).toBeLessThan(goblin(['tank', 'dealer']).maxHp);
  });
});

describe('combat resolution', () => {
  it('a fight starts with intents announced and resolves a turn', () => {
    const s = fight(['dealer', 'healer']);
    expect(s.phase).toBe('combat');
    expect(s.enemies.every((e) => e.intent !== null)).toBe(true);
    const target = s.enemies[0].uid;
    const hpBefore = s.enemies[0].hp;
    const next = resolvePhase(s, subs({ p1: { type: 'atk', target }, p2: { type: 'def' } }));
    const e = next.enemies.find((x) => x.uid === target)!;
    expect(e.hp).toBeLessThan(hpBefore);
    expect(next.log.some((l) => l.text.includes('[Attack]'))).toBe(true);
  });

  it('priority actions (defend) resolve before faster attackers', () => {
    const s = fight(['tank', 'debuffer']);
    const next = resolvePhase(s, subs({ p1: { type: 'def' }, p2: { type: 'atk', target: s.enemies[0].uid } }));
    const texts = next.log.map((l) => l.text);
    const defIdx = texts.findIndex((t) => t.includes('[Defend]'));
    const atkIdx = texts.findIndex((t) => t.includes('[Attack]'));
    expect(defIdx).toBeGreaterThanOrEqual(0);
    expect(defIdx).toBeLessThan(atkIdx);
  });

  it('taunt redirects single-target attacks to the tank', () => {
    const s = fight(['tank', 'dealer']);
    for (const e of s.enemies) e.intent = { actionId: 'SLASH', name: 'Slash', targets: ['p2'], est: 5 };
    for (const e of s.enemies) e.kind = 'goblin_raider';
    const out = resolveCombatTurn(s, { p1: { type: 'skill', slot: 1 }, p2: { type: 'def' } });
    expect(out.ended).toBe(false);
    expect(s.log.some((l) => l.text.includes('drawn to @hero1'))).toBe(true);
    expect(s.log.some((l) => l.text.includes('[Slash]') && l.text.includes('@hero2'))).toBe(false);
  });

  it('skills spend MP and go on cooldown; validation rejects reuse', async () => {
    const { validateAction } = await import('../src/engine');
    const s = fight(['dealer', 'healer']);
    const target = s.enemies[0].uid;
    const next = resolvePhase(s, subs({ p1: { type: 'skill', slot: 2 }, p2: { type: 'def' } }));
    const p = next.players[0];
    expect(p.cooldowns[1]).toBeGreaterThan(0);
    if (next.phase === 'combat') expect(validateAction(next, 'p1', { type: 'skill', slot: 2 })).toMatch(/cooldown/);
    expect(validateAction(s, 'p1', { type: 'skill', slot: 4, target })).toMatch(/MP/);
  });
});

describe('status effects', () => {
  it('POISON deals 3 x stacks at end of turn and grows', () => {
    const s = fight(['tank', 'healer']);
    for (const e of s.enemies) e.intent = null;
    const p = s.players[1];
    p.statuses.push({ id: 'POISON', turns: 3, stacks: 2, order: 1 });
    const hp = p.hp;
    resolveCombatTurn(s, { p1: { type: 'def' }, p2: { type: 'def' } });
    expect(p.hp).toBe(hp - 6);
    expect(p.statuses.find((x) => x.id === 'POISON')?.stacks).toBe(3);
  });

  it('WEAK reduces damage dealt and VULNERABLE increases damage taken', () => {
    const base = fight(['dealer', 'healer'], 'combat', 1, 11);
    for (const e of base.enemies) e.intent = null;
    const mk = () => JSON.parse(JSON.stringify(base)) as RunState;
    const target = base.enemies[0].uid;
    const dmg = (s: RunState) => {
      const before = s.enemies[0].hp;
      s.players[0].crit = -1; // never crit
      resolveCombatTurn(s, { p1: { type: 'atk', target }, p2: { type: 'def' } });
      return before - s.enemies[0].hp;
    };
    const normal = dmg(mk());
    const weak = mk();
    weak.players[0].statuses.push({ id: 'WEAK', turns: 2, stacks: 1, order: 1 });
    const vuln = mk();
    vuln.enemies[0].statuses.push({ id: 'VULNERABLE', turns: 2, stacks: 1, order: 1 });
    expect(dmg(weak)).toBeLessThan(normal);
    expect(dmg(vuln)).toBeGreaterThan(normal);
  });

  it('STUN skips a turn in multiplayer but only dazes in solo', () => {
    const multi = fight(['tank', 'dealer']);
    multi.players[1].statuses.push({ id: 'STUN', turns: 1, stacks: 1, order: 1 });
    expect(pendingPlayers(multi)).toEqual(['p1']);
    const solo = fight(['dealer']);
    solo.players[0].statuses.push({ id: 'STUN', turns: 1, stacks: 1, soft: true, order: 1 });
    expect(pendingPlayers(solo)).toEqual(['p1']);
  });
});

describe('enemy intent constraints', () => {
  it('Heavy Blow is never used twice in a row and cooldowns are respected', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const s = fight(['tank', 'healer'], 'combat', 1, seed);
      let prev: Record<string, string> = {};
      const used: Record<string, number[]> = {};
      for (let t = 0; t < 12 && s.phase === 'combat'; t++) {
        for (const e of s.enemies.filter((x) => x.alive && x.intent)) {
          const id = e.intent!.actionId;
          if (id === 'HEAVY_BLOW') expect(prev[e.uid]).not.toBe('HEAVY_BLOW');
          if (id === 'SAND_THROW') {
            const last = used[e.uid]?.at(-1);
            if (last !== undefined) expect(s.turn - last).toBeGreaterThan(3);
            (used[e.uid] ??= []).push(s.turn);
          }
        }
        prev = Object.fromEntries(s.enemies.map((e) => [e.uid, e.intent?.actionId ?? '']));
        for (const p of s.players) p.hp = p.maxHp; // keep the party alive
        for (const e of s.enemies) e.hp = e.maxHp;
        resolveCombatTurn(s, { p1: { type: 'def' }, p2: { type: 'def' } });
      }
    }
  });

  it('hp_below and once: the Orc charges only below 50%, the Lich ritual only once', () => {
    const s = fight(['tank', 'dealer'], 'boss', 1);
    const orc = s.enemies[0];
    for (let t = 0; t < 30; t++) {
      expect(orc.intent?.actionId).not.toBe('BERSERK_CHARGE');
      for (const p of s.players) p.hp = p.maxHp;
      orc.hp = orc.maxHp;
      resolveCombatTurn(s, { p1: { type: 'def' }, p2: { type: 'def' } });
    }
    const l = fight(['tank', 'dealer'], 'boss', 3);
    const lich = l.enemies[0];
    lich.hp = Math.round(lich.maxHp * 0.25);
    rollIntents(l);
    expect(lich.intent?.actionId).toBe('DOOM_RITUAL');
    resolveCombatTurn(l, { p1: { type: 'def' }, p2: { type: 'def' } });
    expect(lich.ritual).not.toBeNull();
    expect(lich.used).toContain('DOOM_RITUAL');
  });

  it('the Doom Ritual breaks when every hero uses a skill', () => {
    const l = fight(['tank', 'dealer'], 'boss', 3);
    const lich = l.enemies[0];
    lich.ritual = { turns: 3, need: 2, users: [], uses: 0 };
    rollIntents(l);
    resolveCombatTurn(l, { p1: { type: 'skill', slot: 1 }, p2: { type: 'skill', slot: 1, target: lich.uid } });
    expect(lich.ritual).toBeNull();
  });
});

describe('contribution based loot', () => {
  it('top contributor gets the elite drop and +30% gold, 2nd +15%', () => {
    const s = fight(['tank', 'dealer', 'healer'], 'elite');
    s.combatStats = { p1: { dmg: 10, tank: 50, sup: 0 }, p2: { dmg: 200, tank: 10, sup: 0 }, p3: { dmg: 5, tank: 5, sup: 20 } };
    const before = s.players.map((p) => ({ gold: p.gold, eq: p.gear.length + p.relics.length }));
    distributeFightRewards(s, 'elite');
    expect(s.lastFight!.ranking).toEqual(['p2', 'p1', 'p3']);
    const g = s.lastFight!.gold;
    // 1st +30%, 2nd +15%, 3rd +5% over the same base amount
    expect(g.p2 / g.p3).toBeCloseTo(1.3 / 1.05, 1);
    expect(g.p1 / g.p3).toBeCloseTo(1.15 / 1.05, 1);
    expect(s.players[1].gear.length + s.players[1].relics.length).toBe(before[1].eq + 1);
    expect(s.players[0].gear.length + s.players[0].relics.length).toBe(before[0].eq);
  });

  it('solo players always receive the drop', () => {
    const s = fight(['healer'], 'elite');
    s.combatStats = { p1: { dmg: 0, tank: 0, sup: 0 } };
    distributeFightRewards(s, 'elite');
    expect(s.players[0].gear.length + s.players[0].relics.length).toBe(1);
  });
});

describe('full runs end to end (bot players)', () => {
  const combos: ClassId[][] = [['tank'], ['dealer'], ['healer'], ['debuffer'], ['tank', 'healer'], ['tank', 'dealer', 'healer', 'debuffer']];
  for (const combo of combos) {
    it(`${combo.join('+')} reaches a result`, () => {
      for (const seed of [1, 2, 3]) {
        const r = simulateRun(seed, combo);
        expect(r.state.phase).toBe('result');
        expect(r.state.result).not.toBeNull();
        expect(r.state.result!.titles.length).toBeGreaterThanOrEqual(5);
      }
    });
  }

  it('every solo class can clear the dungeon on some seed', () => {
    for (const cls of ['tank', 'dealer', 'healer', 'debuffer'] as ClassId[]) {
      let cleared = false;
      for (let seed = 1; seed <= 40 && !cleared; seed++) cleared = simulateRun(seed * 31, [cls]).victory;
      expect(cleared, `${cls} solo never cleared`).toBe(true);
    }
  });

  it('NIGHTMARE hides enemy action names', () => {
    const s = createRun(5, 'NIGHTMARE', [{ id: 'p1', name: 'a', cls: 'dealer' }]);
    s.nodeId = 'x';
    s.nodeType = 'combat';
    startCombat(s, 'combat', 'x');
    expect(s.enemies[0].intent?.hidden).toBe(true);
  });
});
