import type { EnemyState, LogEvent, LogLevel, PlayerState, RunState, Status, StatusId } from './types';

export const LOG_LIMIT = 400;
export const HARMFUL: StatusId[] = ['POISON', 'STUN', 'WEAK', 'VULNERABLE'];

export function log(s: RunState, lv: LogLevel, text: string, extra: Partial<Omit<LogEvent, 'seq' | 'lv' | 'text'>> = {}): void {
  s.seq += 1;
  s.log.push({ seq: s.seq, lv, text, ...extra });
  if (s.log.length > LOG_LIMIT) s.log.splice(0, s.log.length - LOG_LIMIT);
}

export function snapP(p: PlayerState) {
  return { id: p.id, hp: p.hp, shield: p.shield };
}
export function snapE(e: EnemyState) {
  return { id: e.uid, hp: e.hp };
}

export function tag(p: PlayerState): string {
  return `@${p.name}`;
}
export function etag(e: EnemyState): string {
  return `${e.uid} ${e.name}`;
}

export function hasStatus(list: Status[], id: StatusId): Status | undefined {
  return list.find((st) => st.id === id);
}

export function addStatus(
  s: RunState,
  list: Status[],
  id: StatusId,
  turns: number,
  opts: { stacks?: number; fresh?: boolean; soft?: boolean; src?: string } = {},
): Status {
  const cur = hasStatus(list, id);
  if (cur) {
    cur.turns = Math.max(cur.turns, turns);
    if (id === 'POISON') cur.stacks = Math.min(5, cur.stacks + (opts.stacks ?? 1));
    if (opts.fresh) cur.fresh = true;
    if (opts.src) cur.src = opts.src;
    if (opts.soft !== undefined) cur.soft = opts.soft;
    return cur;
  }
  s.statusOrder += 1;
  const st: Status = { id, turns, stacks: id === 'POISON' ? Math.min(5, opts.stacks ?? 1) : 1, order: s.statusOrder };
  if (opts.fresh) st.fresh = true;
  if (opts.soft) st.soft = true;
  if (opts.src) st.src = opts.src;
  list.push(st);
  return st;
}

export function removeStatus(list: Status[], id: StatusId): void {
  const i = list.findIndex((st) => st.id === id);
  if (i >= 0) list.splice(i, 1);
}

export function clearHarmful(list: Status[]): number {
  const before = list.length;
  for (let i = list.length - 1; i >= 0; i--) if (HARMFUL.includes(list[i].id)) list.splice(i, 1);
  return before - list.length;
}

export function statusBadge(st: Status): string {
  if (st.id === 'POISON') return `<POISON x${st.stacks}>`;
  if (st.id === 'STUN' && st.soft) return '<DAZED>';
  return `<${st.id}>`;
}

export function alivePlayers(s: RunState): PlayerState[] {
  return s.players.filter((p) => p.alive && !p.left);
}
/** Players still in the run (not left), alive or fallen. */
export function activePlayers(s: RunState): PlayerState[] {
  return s.players.filter((p) => !p.left);
}
export function aliveEnemies(s: RunState): EnemyState[] {
  return s.enemies.filter((e) => e.alive);
}
export function playerById(s: RunState, id: string): PlayerState | undefined {
  return s.players.find((p) => p.id === id);
}
export function enemyByUid(s: RunState, uid: string): EnemyState | undefined {
  return s.enemies.find((e) => e.uid === uid);
}

export function clone<T>(v: T): T {
  return structuredClone(v);
}
