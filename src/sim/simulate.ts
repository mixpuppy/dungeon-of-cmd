import { autoCombatAction, createRun, defaultAction, pendingPlayers, resolvePhase } from '../engine/game';
import { CLASSES } from '../engine/data/classes';
import type { Action, ClassId, Difficulty, RunState, Submission } from '../engine/types';
import { playerById } from '../engine/util';

/** Simple bot: auto combat, buys potions, picks first reward, rests at campfire. */
function botAction(s: RunState, pid: string): Action {
  const p = playerById(s, pid)!;
  switch (s.phase) {
    case 'combat':
      return autoCombatAction(s, p);
    case 'reward':
      return { type: 'pick', choice: 1 };
    case 'event':
      return { type: 'choose', choice: s.event!.options.length };
    case 'campfire':
      return p.hp < p.maxHp * 0.7 ? { type: 'rest' } : { type: 'train', slot: CLASSES[p.cls].skills.findIndex((k) => k.upgrade === 'power') + 1 };
    default:
      return defaultAction(s, pid, 'auto');
  }
}

export interface SimResult {
  victory: boolean;
  zone: number;
  turns: number;
  steps: number;
  state: RunState;
}

export function simulateRun(seed: number, classes: ClassId[], difficulty: Difficulty = 'NORMAL', maxSteps = 5000): SimResult {
  let s = createRun(
    seed,
    difficulty,
    classes.map((cls, i) => ({ id: `p${i + 1}`, name: `bot${i + 1}`, cls })),
  );
  let steps = 0;
  while (s.phase !== 'result' && steps < maxSteps) {
    steps++;
    const subs: Record<string, Submission> = {};
    for (const pid of pendingPlayers(s)) subs[pid] = { playerId: pid, action: botAction(s, pid) };
    s = resolvePhase(s, subs);
  }
  return { victory: !!s.result?.victory, zone: s.zone, turns: s.totalTurns, steps, state: s };
}
