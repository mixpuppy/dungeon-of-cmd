import { CLASSES } from '../engine/data/classes';
import type { Action, ClassId, Difficulty } from '../engine/types';
import { TIMEOUT_POLICIES, type LobbyReq, type RoomView, type TimeoutPolicy } from '../shared/api';

export type Parsed =
  | { kind: 'act'; action: Action }
  | { kind: 'lobby'; req: LobbyReq }
  | { kind: 'undo' }
  | { kind: 'create'; nickname: string; solo: boolean; maxPlayers: number; difficulty: Difficulty; timeout: TimeoutPolicy; businessHours: boolean }
  | { kind: 'join'; code: string; nickname: string; passcode?: string }
  | { kind: 'local'; cmd: string; args: string[] }
  | { kind: 'error'; msg: string }
  | { kind: 'none' };

const CLASS_ALIASES: Record<string, ClassId> = {
  tank: 'tank',
  t: 'tank',
  dealer: 'dealer',
  dps: 'dealer',
  d: 'dealer',
  healer: 'healer',
  heal: 'healer',
  h: 'healer',
  debuffer: 'debuffer',
  rogue: 'debuffer',
  db: 'debuffer',
};

const DIFF: Record<string, Difficulty> = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD', nightmare: 'NIGHTMARE' };
const LOCAL = new Set(['help', '?', 'clear', 'cls', 'notify', 'boss', 'hall', 'map', 'bag', 'inv', 'inventory', 'admin', 'ann', 'bc', 'watch', 'force', 'me', 'status', 'skills', 'leave', 'home', 'new', 'autohide', 'resume', 'lang', 'view', 'bossmode']);

export function parseCommand(raw: string, view: RoomView | null, urlCode: string | null): Parsed {
  const line = raw.trim();
  if (!line) return { kind: 'none' };
  const parts = line.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1);

  // Commands that work everywhere.
  if (cmd === 'idle') {
    const v = (args[0] ?? '').toLowerCase();
    if (v !== 'def' && v !== 'auto') return { kind: 'error', msg: 'Usage: idle def|auto' };
    if (!view) return { kind: 'error', msg: 'Join a room first.' };
    return { kind: 'lobby', req: { idle: v } };
  }
  if (cmd === 'plan' || cmd === 'p') {
    const text = line.slice(parts[0].length).trim();
    if (!text) return { kind: 'error', msg: 'Usage: plan <message>' };
    return { kind: 'act', action: { type: 'plan', text } };
  }
  if (cmd === 'shop' && view?.state?.phase === 'shop') return { kind: 'local', cmd: 'help', args: [] };
  if (LOCAL.has(cmd) && !(cmd === 'leave' && view?.state?.phase === 'shop' && args.length === 0)) return { kind: 'local', cmd, args };

  if (!view) return parseHome(cmd, args, urlCode);
  if (view.room.status === 'lobby') return parseLobby(cmd, args);
  const s = view.state;
  if (!s) return { kind: 'error', msg: 'Waiting for the run to start.' };
  if (cmd === 'undo') return { kind: 'undo' };

  const num = (i = 0) => {
    const n = Number(args[i]);
    return Number.isInteger(n) ? n : NaN;
  };

  switch (s.phase) {
    case 'vote':
      if (cmd === 'go' || cmd === 'g' || cmd === 'vote') return numbered('vote', num(), 'go <n>');
      if (/^\d+$/.test(cmd)) return numbered('vote', Number(cmd), 'go <n>');
      break;
    case 'combat':
      return parseCombat(cmd, args, view);
    case 'reward':
      if (cmd === 'pick' || cmd === 'take') return numbered('pick', num(), 'pick <n>');
      if (/^\d+$/.test(cmd)) return numbered('pick', Number(cmd), 'pick <n>');
      if (cmd === 'reroll') return { kind: 'act', action: { type: 'reroll' } };
      if (cmd === 'skip') return { kind: 'act', action: { type: 'skip' } };
      break;
    case 'shop':
      if (cmd === 'buy' || cmd === 'b') return numbered('buy', num(), 'buy <n>');
      if (cmd === 'rest') return { kind: 'act', action: { type: 'rest' } };
      if (cmd === 'leave' || cmd === 'exit' || cmd === 'done') return { kind: 'act', action: { type: 'leave' } };
      break;
    case 'event':
      if (cmd === 'choose' || cmd === 'c' || cmd === 'go') return numbered('choose', num(), 'choose <n>');
      if (/^\d+$/.test(cmd)) return numbered('choose', Number(cmd), 'choose <n>');
      break;
    case 'campfire':
      if (cmd === 'rest') return { kind: 'act', action: { type: 'rest' } };
      if (cmd === 'train') {
        const n = Number((args[0] ?? '').replace(/^s/i, ''));
        if (!Number.isInteger(n) || n < 1 || n > 4) return { kind: 'error', msg: 'Usage: train <1-4>' };
        return { kind: 'act', action: { type: 'train', slot: n } };
      }
      break;
    case 'result':
      return { kind: 'error', msg: 'The run is over. Type "new" to start another one or "hall" for records.' };
  }
  return { kind: 'error', msg: `Unknown command "${cmd}" here. Type help.` };
}

function numbered(type: 'vote' | 'pick' | 'buy' | 'choose', n: number, usage: string): Parsed {
  if (!Number.isInteger(n) || n < 1) return { kind: 'error', msg: `Usage: ${usage}` };
  return { kind: 'act', action: { type, choice: n } as Action };
}

function parseHome(cmd: string, args: string[], urlCode: string | null): Parsed {
  if (cmd === 'solo') {
    const nick = args[0];
    if (!nick) return { kind: 'error', msg: 'Usage: solo <name> [easy|normal|hard|nightmare]' };
    const d = DIFF[(args[1] ?? 'normal').toLowerCase()];
    if (!d) return { kind: 'error', msg: 'Difficulty: easy | normal | hard | nightmare' };
    return { kind: 'create', nickname: nick, solo: true, maxPlayers: 1, difficulty: d, timeout: 'none', businessHours: false };
  }
  if (cmd === 'host') {
    const nick = args[0];
    if (!nick) return { kind: 'error', msg: 'Usage: host <name> [2-4] [difficulty] [1m|3m|5m|10m|30m|1h|none] [24h]' };
    let max = 4;
    let d: Difficulty = 'NORMAL';
    let t: TimeoutPolicy = '1h';
    let biz = true;
    for (const a of args.slice(1).map((x) => x.toLowerCase())) {
      if (/^[2-4]$/.test(a)) max = Number(a);
      else if (DIFF[a]) d = DIFF[a];
      else if ((TIMEOUT_POLICIES as string[]).includes(a)) t = a as TimeoutPolicy;
      else if (a === '24h' || a === 'nobiz') biz = false;
      else return { kind: 'error', msg: `Unknown option "${a}". Usage: host <name> [2-4] [difficulty] [1m|3m|5m|10m|30m|1h|none] [24h]` };
    }
    return { kind: 'create', nickname: nick, solo: false, maxPlayers: max, difficulty: d, timeout: t, businessHours: biz };
  }
  if (cmd === 'join') {
    if (args.length >= 3) return { kind: 'join', code: args[0].toUpperCase(), nickname: args[1], passcode: args.slice(2).join(' ') };
    if (args.length === 2) return { kind: 'join', code: args[0].toUpperCase(), nickname: args[1] };
    if (args.length === 1 && urlCode) return { kind: 'join', code: urlCode, nickname: args[0] };
    return { kind: 'error', msg: 'Usage: join <CODE> <name> [passcode]' };
  }
  return { kind: 'error', msg: `Unknown command "${cmd}". Try: solo <name> | host <name> | join <CODE> <name> | help` };
}

function parseLobby(cmd: string, args: string[]): Parsed {
  if (cmd === 'class' || cmd === 'job') {
    const c = CLASS_ALIASES[(args[0] ?? '').toLowerCase()];
    if (!c) return { kind: 'error', msg: 'Usage: class tank|dealer|healer|debuffer' };
    return { kind: 'lobby', req: { cls: c } };
  }
  if (CLASS_ALIASES[cmd] && cmd.length > 2) return { kind: 'lobby', req: { cls: CLASS_ALIASES[cmd] } };
  if (cmd === 'ready' || cmd === 'r') return { kind: 'lobby', req: { ready: true } };
  if (cmd === 'unready') return { kind: 'lobby', req: { ready: false } };
  if (cmd === 'start') return { kind: 'lobby', req: { start: true } };
  return { kind: 'error', msg: `Unknown lobby command "${cmd}". Try: class <name> | ready | start | help` };
}

export function resolveAlly(view: RoomView, token: string | undefined): string | undefined | null {
  if (!token) return undefined;
  const name = token.replace(/^@/, '').toLowerCase();
  const p = view.state?.players.find((x) => x.name.toLowerCase() === name || x.id === token);
  if (p) return p.id;
  if (name === 'me' || name === 'self') return view.me.id;
  return null;
}

function parseCombat(cmd: string, args: string[], view: RoomView): Parsed {
  const s = view.state!;
  const enemyArg = (t: string | undefined): string | undefined | null => {
    if (!t) return undefined;
    const m = /^e?(\d+)$/i.exec(t);
    if (!m) return null;
    return `e${m[1]}`;
  };
  if (cmd === 'atk' || cmd === 'a' || cmd === 'attack') {
    const t = enemyArg(args[0]);
    if (t === null) return { kind: 'error', msg: 'Usage: atk e1' };
    return { kind: 'act', action: { type: 'atk', target: t } };
  }
  if (cmd === 'def' || cmd === 'd' || cmd === 'defend') return { kind: 'act', action: { type: 'def' } };
  const sm = /^s([1-4])$/i.exec(cmd);
  if (sm || cmd === 'skill') {
    const slot = sm ? Number(sm[1]) : Number(args.shift());
    if (!(slot >= 1 && slot <= 4)) return { kind: 'error', msg: 'Usage: s1 e1 | s2 | s3 @name' };
    const me = s.players.find((p) => p.id === view.me.id);
    const kind = me ? skillTargetKind(me.cls, slot) : 'none';
    if (kind === 'enemy') {
      const t = enemyArg(args[0]);
      if (t === null) return { kind: 'error', msg: `Usage: s${slot} e1` };
      return { kind: 'act', action: { type: 'skill', slot, target: t } };
    }
    if (kind === 'ally') {
      const t = resolveAlly(view, args[0]);
      if (t === null) return { kind: 'error', msg: `Ally "${args[0]}" not found. Usage: s${slot} @name` };
      return { kind: 'act', action: { type: 'skill', slot, target: t } };
    }
    return { kind: 'act', action: { type: 'skill', slot } };
  }
  if (cmd === 'use' || cmd === 'u') {
    const n = Number(args[0]);
    if (!Number.isInteger(n) || n < 1) return { kind: 'error', msg: 'Usage: use <n> [@name]' };
    const t = resolveAlly(view, args[1]);
    if (t === null) return { kind: 'error', msg: `Ally "${args[1]}" not found.` };
    return { kind: 'act', action: { type: 'use', item: n, target: t } };
  }
  return { kind: 'error', msg: `Unknown combat command "${cmd}". Try: atk e1 | def | s1 e1 | use 1 | help` };
}

export function skillTargetKind(cls: ClassId, slot: number) {
  return CLASSES[cls].skills[slot - 1]?.target ?? 'none';
}

export const HOME_HELP = [
  'Dungeon of CMD -- commands',
  '  solo <name> [easy|normal|hard|nightmare]    start a solo run right away',
  '  host <name> [2-4] [difficulty] [1m|3m|5m|10m|30m|1h|none] [24h]   host a co-op room',
  '  join <CODE> <name> [passcode]               join a co-op room (also joins a running run with a free seat)',
  '  resume                                      return to your last room',
  '  hall                                        show the Hall of Fame',
  '  (in a room) home = start screen, leave = leave the room for good',
  '  lang ko|en                                  display language (just for you)',
  '  view art|hud|cli                            screen mode (painted / HUD / text only)',
  '  notify on|off                               desktop alerts',
  '  autohide on|off                             hide the game when the window loses focus',
  '  bossmode ci|monitor|ide                     boss key screen (build log / monitoring / code editor)',
  '  boss  (or Esc Esc)                          boss key: switch to the chosen cover screen',
];
