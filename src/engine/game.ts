import { CLASSES } from './data/classes';
import { EVENTS } from './data/events';
import { CONSUMABLES, CONSUMABLE_IDS, GEAR, RELICS, type Rarity } from './data/items';
import { ZONE_NAMES } from './data/monsters';
import { findNode, generateZone } from './map';
import { stream } from './rng';
import { DIFFICULTIES, ROOM_CAMPFIRE_MUL, SHOP_REST_HEAL, SOLO_VICTORY_HEAL } from './scaling';
import { freshFlags, resolveCombatTurn, skillMpCost, startCombat } from './combat';
import { addItem, applyGear, applyRelic, applyUpgrade, computeTitles, distributeFightRewards, generateShop, generateUpgrades, pickEquipment } from './rewards';
import type { Action, ClassId, CombatAction, Difficulty, PlayerState, RunState, Submission } from './types';
import { activePlayers, addStatus, aliveEnemies, alivePlayers, clearHarmful, clone, enemyByUid, hasStatus, log, playerById, snapP, tag } from './util';

export interface NewPlayer {
  id: string;
  name: string;
  cls: ClassId;
}

export function createPlayer(np: NewPlayer, slot: number): PlayerState {
  const c = CLASSES[np.cls];
  return {
    id: np.id,
    name: np.name,
    cls: np.cls,
    slot,
    hp: c.hp,
    maxHp: c.hp,
    atk: c.atk,
    def: c.def,
    spd: c.spd,
    mp: 5,
    mpRegen: c.mpRegen,
    crit: 0,
    shield: 0,
    statuses: [],
    cooldowns: [0, 0, 0, 0],
    skillLv: [0, 0, 0, 0],
    items: ['health_potion'],
    relics: [],
    gear: [],
    gold: 50,
    alive: true,
    afk: 0,
    flags: freshFlags(),
  };
}

export function createRun(seed: number, difficulty: Difficulty, players: NewPlayer[]): RunState {
  const s: RunState = {
    version: 1,
    seed: seed >>> 0,
    settings: { difficulty, solo: players.length === 1 },
    phase: 'vote',
    zone: 1,
    depth: -1,
    map: generateZone(seed, 1, DIFFICULTIES[difficulty].eliteBonus),
    nodeId: null,
    nodeType: null,
    choices: [],
    players: players.map((p, i) => createPlayer(p, i)),
    enemies: [],
    enemySeq: 0,
    turn: 0,
    totalTurns: 0,
    combatStats: {},
    stats: {},
    rewards: {},
    rerolls: {},
    shop: {},
    shopRested: [],
    event: null,
    log: [],
    seq: 0,
    statusOrder: 0,
    retryUsed: false,
    checkpoint: null,
    result: null,
    lastFight: null,
  };
  if (s.settings.solo) s.players[0].items.push('health_potion');
  for (const p of s.players) s.stats[p.id] ={ dmg: 0, tank: 0, sup: 0, turnsAlive: 0, deaths: 0, respMs: 0, respCount: 0, kills: 0 };
  log(s, 'INFO', `C:\\dungeon> run --seed=0x${s.seed.toString(16).toUpperCase().padStart(8, '0')} --difficulty=${difficulty} --party=${players.length}`);
  log(s, 'INFO', `Party: ${s.players.map((p) => `${tag(p)} (${CLASSES[p.cls].name})`).join(', ')}`);
  enterZone(s, 1);
  return s;
}

function enterZone(s: RunState, zone: number): void {
  s.zone = zone;
  s.depth = -1;
  s.visited = [];
  s.map = generateZone(s.seed, zone, DIFFICULTIES[s.settings.difficulty].eliteBonus);
  log(s, 'OK', `=== FLOOR ${zone}: ${ZONE_NAMES[zone]} (${s.map.depths.length} rooms + boss) ===`, { fx: 'boss' });
  openVote(s);
}

function openVote(s: RunState): void {
  s.phase = 'vote';
  s.enemies = [];
  if (s.depth < 0) s.choices = s.map.depths[0].map((n) => n.id);
  else {
    const cur = s.nodeId ? findNode(s.map, s.nodeId) : undefined;
    s.choices = cur ? cur.next : [s.map.boss.id];
  }
  const text = s.choices
    .map((id, i) => {
      const n = findNode(s.map, id)!;
      return `[${i + 1}] ${nodeLabel(n.type)}`;
    })
    .join('   ');
  log(s, 'INFO', `Paths ahead: ${text}`);
}

export function nodeLabel(t: string): string {
  return { combat: 'COMBAT', elite: 'ELITE', trap: 'TRAP', shop: 'SHOP', event: 'EVENT', campfire: 'CAMPFIRE', boss: 'BOSS' }[t] ?? t.toUpperCase();
}

// ---------------------------------------------------------------- who must act

export function pendingPlayers(s: RunState): string[] {
  switch (s.phase) {
    case 'combat':
      return alivePlayers(s)
        .filter((p) => {
          const st = hasStatus(p.statuses, 'STUN');
          return !(st && !st.soft);
        })
        .map((p) => p.id);
    case 'result':
      return [];
    case 'reward':
      return activePlayers(s).filter((p) => (s.rewards[p.id]?.length ?? 0) > 0).map((p) => p.id);
    default:
      return activePlayers(s).map((p) => p.id);
  }
}

// ---------------------------------------------------------------- validation

const INSTANT = new Set(['plan', 'reroll', 'buy', 'rest']);

export function isInstant(s: RunState, a: Action): boolean {
  if (a.type === 'rest') return s.phase === 'shop';
  return INSTANT.has(a.type);
}

export function validateAction(s: RunState, pid: string, a: Action): string | null {
  const p = playerById(s, pid);
  if (!p) return 'Unknown player.';
  if (p.left) return 'You left this run.';
  if (a.type === 'plan') return a.text.trim() ? null : 'Usage: plan <message>';
  if (s.phase === 'result') return 'The run is over.';
  switch (s.phase) {
    case 'vote':
      if (a.type !== 'vote') return 'Choose a path: go <n>';
      if (a.choice < 1 || a.choice > s.choices.length) return `Pick a path between 1 and ${s.choices.length}.`;
      return null;
    case 'combat':
      return validateCombat(s, p, a);
    case 'reward':
      if (a.type === 'reroll') {
        if ((s.rerolls[pid] ?? 0) >= 1) return 'You already rerolled this reward.';
        if (p.gold < 30) return 'Reroll costs 30 Gold.';
        if (!s.rewards[pid]?.length) return 'Nothing to reroll.';
        return null;
      }
      if (a.type === 'skip') return null;
      if (a.type !== 'pick') return 'Choose a reward: pick <n> (or reroll / skip)';
      if (!s.rewards[pid]?.length) return 'You already chose. Waiting for others.';
      if (a.choice < 1 || a.choice > s.rewards[pid].length) return 'Invalid reward number.';
      return null;
    case 'shop': {
      if (a.type === 'leave') return null;
      if (a.type === 'rest') {
        if (s.shopRested.includes(pid)) return 'You already rested here.';
        return null;
      }
      if (a.type !== 'buy') return 'Shop: buy <n> / rest / leave';
      if (s.shopRested.includes(pid)) return 'You chose to rest. No more shopping here.';
      const stock = s.shop[pid] ?? [];
      const e = stock[a.choice - 1];
      if (!e) return 'Invalid item number.';
      if (p.gold < e.price) return `Not enough Gold (${p.gold}/${e.price}).`;
      if (e.kind === 'item' && p.items.length >= 3) return 'Your bag is full (max 3 items).';
      return null;
    }
    case 'event':
      if (a.type !== 'choose') return 'Choose an option: choose <n>';
      if (!s.event || a.choice < 1 || a.choice > s.event.options.length) return 'Invalid option.';
      return null;
    case 'campfire':
      if (a.type === 'rest') return null;
      if (a.type === 'train') return a.slot >= 1 && a.slot <= 4 ? null : 'Usage: train <1-4>';
      return 'Campfire: rest / train <skill 1-4>';
  }
  return 'Invalid action.';
}

function validateCombat(s: RunState, p: PlayerState, a: Action): string | null {
  if (!p.alive) return 'You have fallen. Wait for the fight to end.';
  const st = hasStatus(p.statuses, 'STUN');
  if (st && !st.soft) return 'You are STUNNED this turn.';
  const enemyOk = (t?: string) => {
    if (!t) return aliveEnemies(s).length > 0 ? null : 'No enemies left.';
    const e = enemyByUid(s, t);
    return e && e.alive ? null : `Target ${t} not found. Use e1, e2 ...`;
  };
  const allyOk = (t?: string) => {
    if (!t) return null;
    const q = playerById(s, t);
    return q && q.alive ? null : 'Ally not found or fallen.';
  };
  switch (a.type) {
    case 'atk':
      if (!a.target && aliveEnemies(s).length > 1) return 'Pick a target: atk e1';
      return enemyOk(a.target);
    case 'def':
      return null;
    case 'skill': {
      const sk = CLASSES[p.cls].skills[a.slot - 1];
      if (!sk) return 'Skills are s1-s4.';
      if (p.cooldowns[a.slot - 1] > 0) return `${sk.name} is on cooldown (${p.cooldowns[a.slot - 1]} turn(s)).`;
      const cost = skillMpCost(p, a.slot);
      if (p.mp < cost) return `Not enough MP for ${sk.name} (${p.mp}/${cost}).`;
      if (sk.target === 'enemy') {
        if (!a.target && aliveEnemies(s).length > 1) return `Pick a target: s${a.slot} e1`;
        return enemyOk(a.target);
      }
      if (sk.target === 'ally') return allyOk(a.target);
      return null;
    }
    case 'use': {
      const id = p.items[a.item - 1];
      if (!id) return `No item in slot ${a.item}. You have ${p.items.length} item(s).`;
      if (CONSUMABLES[id].target === 'ally') return allyOk(a.target);
      return null;
    }
    default:
      return 'Combat: atk / def / s1-s4 / use <n>';
  }
}

// ---------------------------------------------------------------- instant actions

export function applyInstant(state: RunState, pid: string, a: Action): RunState {
  const s = clone(state);
  const p = playerById(s, pid)!;
  switch (a.type) {
    case 'plan':
      log(s, 'INFO', `${tag(p)} note: "${a.text.trim().slice(0, 60)}"`);
      break;
    case 'reroll':
      p.gold -= 30;
      s.rerolls[pid] = (s.rerolls[pid] ?? 0) + 1;
      s.rewards[pid] = generateUpgrades(s, p, s.nodeType ?? 'combat', s.rerolls[pid]);
      log(s, 'INFO', `${tag(p)} rerolled the reward (-30G)`);
      break;
    case 'buy': {
      const e = s.shop[pid][a.choice - 1];
      p.gold -= e.price;
      s.shop[pid].splice(a.choice - 1, 1);
      if (e.kind === 'item') addItem(p, e.id);
      else applyUpgrade(s, p, { kind: e.kind, id: e.id, rarity: 'common', name: e.name, desc: e.desc });
      log(s, 'OK', `${tag(p)} bought [${e.name}] for ${e.price}G`);
      break;
    }
    case 'rest': {
      s.shopRested.push(pid);
      const amt = Math.round(p.maxHp * SHOP_REST_HEAL * DIFFICULTIES[s.settings.difficulty].heal);
      const before = p.hp;
      p.hp = Math.min(p.maxHp, p.hp + amt);
      log(s, 'OK', `${tag(p)} rests at the shop. HP ${before} -> ${p.hp}`, { fx: 'heal', target: p.id, hp: [snapP(p)] });
      break;
    }
  }
  s.version += 1;
  return s;
}

// ---------------------------------------------------------------- default / auto actions

export function autoCombatAction(s: RunState, p: PlayerState): CombatAction {
  const enemies = [...aliveEnemies(s)].sort((a, b) => a.hp - b.hp);
  const target = enemies[0]?.uid;
  const can = (slot: number) => p.cooldowns[slot - 1] === 0 && p.mp >= skillMpCost(p, slot);
  const allies = alivePlayers(s);
  const hurt = [...allies].sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
  if (p.hp < p.maxHp * 0.3 && p.items.includes('health_potion')) {
    return { type: 'use', item: p.items.indexOf('health_potion') + 1, target: p.id };
  }
  switch (p.cls) {
    case 'tank':
      if (can(1) && p.flags.tauntTurns === 0 && allies.length > 1) return { type: 'skill', slot: 1 };
      if (can(2) && hurt && hurt.hp < hurt.maxHp * 0.6) return { type: 'skill', slot: 2, target: hurt.id };
      if (can(4) && p.flags.dmgTakenLastTurn > 10) return { type: 'skill', slot: 4, target };
      break;
    case 'dealer':
      if (enemies.length >= 3 && can(2)) return { type: 'skill', slot: 2 };
      if (can(4)) return { type: 'skill', slot: 4, target };
      if (can(1)) return { type: 'skill', slot: 1, target };
      break;
    case 'healer':
      if (hurt && hurt.hp < hurt.maxHp * 0.6) {
        if (allies.filter((a) => a.hp < a.maxHp * 0.7).length >= 2 && can(2)) return { type: 'skill', slot: 2 };
        if (can(1)) return { type: 'skill', slot: 1, target: hurt.id };
      }
      break;
    case 'debuffer': {
      const boss = enemies.find((e) => e.boss);
      if (boss && (boss.charge || boss.ritual) && can(3)) return { type: 'skill', slot: 3, target: boss.uid };
      if (enemies.length >= 2 && can(2)) return { type: 'skill', slot: 2 };
      const unmarked = enemies.find((e) => !hasStatus(e.statuses, 'VULNERABLE'));
      if (unmarked && can(1)) return { type: 'skill', slot: 1, target: unmarked.uid };
      break;
    }
  }
  // During a ritual every skill counts: use any available skill.
  if (aliveEnemies(s).some((e) => e.ritual)) {
    for (const slot of [1, 2, 3, 4]) {
      if (!can(slot)) continue;
      const sk = CLASSES[p.cls].skills[slot - 1];
      return { type: 'skill', slot, target: sk.target === 'enemy' ? target : sk.target === 'ally' ? p.id : undefined };
    }
  }
  return { type: 'atk', target };
}

export function defaultAction(s: RunState, pid: string, idle: 'def' | 'auto'): Action {
  const p = playerById(s, pid)!;
  const forced = DIFFICULTIES[s.settings.difficulty].idle;
  const policy = forced ?? idle;
  const rng = stream(s.seed, 'default', s.version, pid);
  switch (s.phase) {
    case 'combat':
      return policy === 'auto' ? autoCombatAction(s, p) : { type: 'def' };
    case 'vote':
      return { type: 'vote', choice: rng.int(1, s.choices.length) };
    case 'reward':
      return s.rewards[pid]?.length ? { type: 'pick', choice: rng.int(1, s.rewards[pid].length) } : { type: 'skip' };
    case 'shop':
      return { type: 'leave' };
    case 'event':
      return { type: 'choose', choice: s.event ? s.event.options.length : 1 };
    case 'campfire':
      return { type: 'rest' };
    default:
      return { type: 'skip' };
  }
}

// ---------------------------------------------------------------- phase resolution

/**
 * Resolve the current phase with everyone's submissions. Missing submissions must
 * already be filled with default actions by the caller (see fillDefaults).
 */
export function resolvePhase(state: RunState, subs: Record<string, Submission>): RunState {
  const s = clone(state);
  for (const sub of Object.values(subs)) {
    const st = s.stats[sub.playerId];
    if (st && sub.ms !== undefined && !sub.auto) {
      st.respMs += sub.ms;
      st.respCount += 1;
    }
    const p = playerById(s, sub.playerId);
    if (p) p.afk = sub.auto ? p.afk + 1 : 0;
    if (p && sub.auto && p.afk === 3 && activePlayers(s).length > 1) log(s, 'WARN', `${tag(p)} idle (AFK)`);
  }
  switch (s.phase) {
    case 'vote':
      resolveVote(s, subs);
      break;
    case 'combat': {
      const acts: Record<string, CombatAction> = {};
      for (const [pid, sub] of Object.entries(subs)) acts[pid] = sub.action as CombatAction;
      const out = resolveCombatTurn(s, acts);
      if (out.ended) {
        if (out.victory) onVictory(s);
        else onWipe(s, 'The party was wiped out.');
      } else checkTurnLimit(s);
      break;
    }
    case 'reward':
      for (const [pid, sub] of Object.entries(subs)) {
        const p = playerById(s, pid)!;
        const opts = s.rewards[pid];
        if (sub.action.type === 'pick' && opts?.[sub.action.choice - 1]) applyUpgrade(s, p, opts[sub.action.choice - 1]);
        else if (opts?.length) log(s, 'INFO', `${tag(p)} skipped the reward`);
        s.rewards[pid] = [];
      }
      afterNode(s);
      break;
    case 'shop':
      log(s, 'INFO', 'The party leaves the shop.');
      afterNode(s);
      break;
    case 'event':
      for (const [pid, sub] of Object.entries(subs)) {
        if (sub.action.type === 'choose') resolveEvent(s, playerById(s, pid)!, sub.action.choice);
      }
      s.event = null;
      afterNode(s);
      break;
    case 'campfire': {
      const inRoom = s.nodeType === 'campfire';
      const pct = DIFFICULTIES[s.settings.difficulty].campfire * (inRoom ? ROOM_CAMPFIRE_MUL : 1);
      for (const [pid, sub] of Object.entries(subs)) {
        const p = playerById(s, pid)!;
        if (sub.action.type === 'train') {
          const slot = sub.action.slot;
          p.skillLv[slot - 1] += 1;
          log(s, 'OK', `${tag(p)} trains ${CLASSES[p.cls].skills[slot - 1].name} -> +${p.skillLv[slot - 1]}`);
        } else {
          const before = p.hp;
          p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * pct));
          log(s, 'OK', `${tag(p)} rests by the fire. HP ${before} -> ${p.hp}`, { fx: 'heal', target: p.id, hp: [snapP(p)] });
        }
      }
      if (inRoom) afterNode(s);
      else enterZone(s, s.zone + 1);
      break;
    }
    default:
      break;
  }
  s.version += 1;
  return s;
}

function resolveVote(s: RunState, subs: Record<string, Submission>): void {
  const counts = new Array(s.choices.length).fill(0);
  for (const sub of Object.values(subs)) if (sub.action.type === 'vote') counts[sub.action.choice - 1] += 1;
  const max = Math.max(...counts);
  const tied = counts.map((c, i) => (c === max ? i : -1)).filter((i) => i >= 0);
  const idx = tied.length === 1 ? tied[0] : stream(s.seed, 'vote', s.version).pick(tied);
  const node = findNode(s.map, s.choices[idx])!;
  if (DIFFICULTIES[s.settings.difficulty].retry && !s.retryUsed) {
    const snap = clone(s);
    snap.checkpoint = null;
    s.checkpoint = JSON.stringify(snap);
  }
  s.nodeId = node.id;
  s.nodeType = node.type;
  s.depth = node.depth;
  s.visited = [...(s.visited ?? []), node.id];
  s.choices = [];
  const total = s.map.depths.length;
  log(s, 'INFO', `>> Entering room ${Math.min(node.depth + 1, total + 1)}/${total + 1}: [${nodeLabel(node.type)}]${counts.length > 1 && activePlayers(s).length > 1 ? ` (votes ${counts.join(':')})` : ''}`);
  switch (node.type) {
    case 'combat':
    case 'elite':
    case 'boss':
      startCombat(s, node.type, node.id);
      break;
    case 'shop':
      s.phase = 'shop';
      s.shop = {};
      s.shopRested = [];
      for (const p of s.players) s.shop[p.id] = generateShop(s, p);
      log(s, 'INFO', 'A traveling merchant sets up shop. (buy <n> / rest / leave)');
      break;
    case 'campfire':
      s.phase = 'campfire';
      log(s, 'OK', `A quiet campfire. (rest: +${Math.round(DIFFICULTIES[s.settings.difficulty].campfire * ROOM_CAMPFIRE_MUL * 100)}% HP / train <1-4>)`);
      break;
    case 'trap':
    case 'event': {
      const pool = EVENTS.filter((e) => e.trap === (node.type === 'trap'));
      const ev = stream(s.seed, 'evpick', node.id).pick(pool);
      s.phase = 'event';
      s.event = { id: ev.id, title: ev.title, text: ev.text, options: ev.options };
      log(s, node.type === 'trap' ? 'WARN' : 'INFO', `${ev.title}: ${ev.text}`);
      break;
    }
  }
}

function onVictory(s: RunState): void {
  const type = s.nodeType ?? 'combat';
  log(s, 'OK', `>>> VICTORY! All enemies terminated. <<<`, { fx: 'victory' });
  s.enemies = [];
  const solo = activePlayers(s).length === 1;
  for (const p of activePlayers(s)) {
    p.shield = 0;
    p.statuses = [];
    if (!p.alive && type !== 'boss') {
      p.alive = true;
      p.hp = 1;
      log(s, 'INFO', `${tag(p)} gets back up (HP 1)`, { target: p.id, hp: [snapP(p)] });
    }
    if (p.alive && solo) {
      const amt = Math.round(p.maxHp * SOLO_VICTORY_HEAL * DIFFICULTIES[s.settings.difficulty].heal);
      p.hp = Math.min(p.maxHp, p.hp + amt);
      log(s, 'OK', `${tag(p)} catches a breath (+${amt} HP)`, { fx: 'heal', target: p.id, hp: [snapP(p)] });
    }
  }
  distributeFightRewards(s, type);
  if (type === 'boss' && s.zone >= 3) {
    finishRun(s, true, 'The Ancient Lich is destroyed. The dungeon falls silent.');
    return;
  }
  s.phase = 'reward';
  s.rerolls = {};
  for (const p of activePlayers(s)) s.rewards[p.id] = generateUpgrades(s, p, type, 0);
  log(s, 'INFO', 'Choose your reward: pick <1-3> (reroll: 30G)');
}

function onWipe(s: RunState, reason: string): void {
  if (s.checkpoint && DIFFICULTIES[s.settings.difficulty].retry && !s.retryUsed) {
    const keepLog = s.log;
    const keepSeq = s.seq;
    const restored = JSON.parse(s.checkpoint) as RunState;
    Object.assign(s, restored);
    s.log = keepLog;
    s.seq = keepSeq;
    s.retryUsed = true;
    s.checkpoint = null;
    log(s, 'WARN', '>>> [EASY] The party wakes up before the last room. One retry used. <<<', { fx: 'defeat' });
    openVoteAgain(s);
    return;
  }
  finishRun(s, false, reason);
}

function openVoteAgain(s: RunState): void {
  // The checkpoint was taken during the vote phase, before choices were cleared.
  s.phase = 'vote';
  const text = s.choices.map((id, i) => `[${i + 1}] ${nodeLabel(findNode(s.map, id)!.type)}`).join('   ');
  log(s, 'INFO', `Paths ahead: ${text}`);
}

function checkTurnLimit(s: RunState): void {
  const lim = DIFFICULTIES[s.settings.difficulty].turnLimit;
  if (lim !== null && s.totalTurns > lim) finishRun(s, false, `Turn limit exceeded (${lim}).`);
}

function afterNode(s: RunState): void {
  if (s.result) return;
  if (s.nodeType === 'boss') {
    s.phase = 'campfire';
    for (const p of activePlayers(s)) {
      if (!p.alive) {
        p.alive = true;
        p.hp = 1;
      }
    }
    log(s, 'OK', `=== CAMPFIRE === The party rests before floor ${s.zone + 1}. (rest: +${Math.round(DIFFICULTIES[s.settings.difficulty].campfire * 100)}% HP / train <1-4>)`);
    return;
  }
  openVote(s);
}

function finishRun(s: RunState, victory: boolean, reason: string): void {
  s.phase = 'result';
  s.enemies = s.enemies.filter((e) => e.alive);
  s.result = {
    victory,
    reason,
    zone: s.zone,
    turns: s.totalTurns,
    titles: computeTitles(s),
    stats: clone(s.stats),
  };
  log(s, victory ? 'OK' : 'ERROR', victory ? `>>> BUILD SUCCESSFUL. ${reason} <<<` : `>>> BUILD FAILED. ${reason} <<<`, { fx: victory ? 'victory' : 'defeat' });
}

// ---------------------------------------------------------------- events

function resolveEvent(s: RunState, p: PlayerState, choice: number): void {
  const ev = s.event!;
  const rng = stream(s.seed, 'event', s.nodeId ?? '', p.id);
  const hurt = (n: number) => {
    const before = p.hp;
    p.hp = Math.max(1, p.hp - n);
    log(s, 'ERROR', `${tag(p)} takes ${before - p.hp} damage (HP ${p.hp}/${p.maxHp})`, { fx: 'hit', target: p.id, hp: [snapP(p)] });
  };
  const heal = (n: number) => {
    const before = p.hp;
    p.hp = Math.min(p.maxHp, p.hp + Math.round(n));
    log(s, 'OK', `${tag(p)} recovers ${p.hp - before} HP`, { fx: 'heal', target: p.id, hp: [snapP(p)] });
  };
  const gold = (n: number) => {
    p.gold = Math.max(0, p.gold + n);
    log(s, n >= 0 ? 'OK' : 'WARN', `${tag(p)} ${n >= 0 ? 'gains' : 'loses'} ${Math.abs(n)} Gold`);
  };
  const potion = () => {
    const id = rng.pick(CONSUMABLE_IDS);
    if (addItem(p, id)) log(s, 'OK', `${tag(p)} gets a ${CONSUMABLES[id].name}`);
    else log(s, 'INFO', `${tag(p)} bag is full. The ${CONSUMABLES[id].name} is lost.`);
  };
  const maxHpDown = (n: number) => {
    p.maxHp = Math.max(10, p.maxHp - n);
    p.hp = Math.min(p.hp, p.maxHp);
    log(s, 'WARN', `${tag(p)} Max HP -${n}`);
  };
  const pay = (n: number): boolean => {
    if (p.gold < n) {
      log(s, 'INFO', `${tag(p)} cannot afford it.`);
      return false;
    }
    gold(-n);
    return true;
  };
  const equip = (kind: 'gear' | 'relic', rarity: Rarity) => {
    const id = pickEquipment(rng, p, kind, rarity, []);
    if (!id) {
      log(s, 'INFO', `${tag(p)} finds nothing of use.`);
      return;
    }
    if (kind === 'gear') applyGear(p, id);
    else applyRelic(p, id);
    const d = kind === 'gear' ? GEAR[id] : RELICS[id];
    log(s, 'OK', `${tag(p)} acquired [${d.name}] (${d.desc})`);
  };
  log(s, 'INFO', `${tag(p)} chooses: ${ev.options[choice - 1]?.label}`);
  switch (`${ev.id}:${choice}`) {
    case 'altar:1':
      hurt(10);
      p.atk += 2;
      log(s, 'OK', `${tag(p)} feels stronger. ATK +2`);
      break;
    case 'altar:2':
      gold(40);
      if (rng.chance(0.5)) {
        addStatus(s, p.statuses, 'POISON', 3, { stacks: 1 });
        hurt(6);
      }
      break;
    case 'merchant:1':
      if (p.gold >= 30) {
        gold(-30);
        potion();
      } else log(s, 'INFO', `${tag(p)} cannot afford it.`);
      break;
    case 'merchant:2':
      if (rng.chance(0.5)) potion();
      else gold(-10);
      break;
    case 'fountain:1':
      heal(p.maxHp * 0.25);
      break;
    case 'fountain:2':
      if (p.gold >= 15) {
        gold(-15);
        p.maxHp += 6;
        p.hp += 6;
        log(s, 'OK', `${tag(p)} Max HP +6`);
      } else log(s, 'INFO', `${tag(p)} has no coins to toss.`);
      break;
    case 'chest:1':
      if (rng.chance(0.7)) gold(60);
      else hurt(15);
      break;
    case 'shrine:1':
      p.mpRegen += 1;
      heal(10);
      log(s, 'OK', `${tag(p)} MP regen +1`);
      break;
    case 'shrine:2':
      gold(25);
      p.maxHp = Math.max(10, p.maxHp - 5);
      p.hp = Math.min(p.hp, p.maxHp);
      log(s, 'WARN', `${tag(p)} Max HP -5`);
      break;
    case 'spike_pit:1':
      if (rng.chance(0.4)) hurt(18);
      else log(s, 'OK', `${tag(p)} lands safely!`);
      break;
    case 'spike_pit:2':
      hurt(8);
      break;
    case 'poison_darts:1':
      if (rng.chance(0.5)) {
        log(s, 'ERROR', `${tag(p)} is hit by a dart! <POISON x2>`);
        hurt(8);
      } else log(s, 'OK', `${tag(p)} dodges every dart!`);
      break;
    case 'poison_darts:2':
      hurt(6);
      break;
    case 'collapsing_hall:1':
      hurt(12);
      gold(35);
      break;
    case 'collapsing_hall:2':
      hurt(4);
      break;
    // ---------------------------------------------------------------- v0.9
    case 'bargain_altar:1':
      if (pay(50)) equip('relic', 'common');
      break;
    case 'bargain_altar:2':
      maxHpDown(15);
      equip('relic', 'rare');
      break;
    case 'cursed_chest:1':
      equip('gear', 'rare');
      maxHpDown(8);
      break;
    case 'cursed_chest:2':
      if (rng.chance(0.6)) gold(45);
      else hurt(14);
      break;
    case 'blacksmith:1':
      if (pay(45)) {
        p.atk += 3;
        log(s, 'OK', `${tag(p)} ATK +3`);
      }
      break;
    case 'blacksmith:2':
      if (pay(45)) {
        p.def += 4;
        log(s, 'OK', `${tag(p)} DEF +4`);
      }
      break;
    case 'library:1': {
      hurt(10);
      const slot = rng.int(1, 4);
      p.skillLv[slot - 1] += 1;
      log(s, 'OK', `${tag(p)} trains ${CLASSES[p.cls].skills[slot - 1].name} -> +${p.skillLv[slot - 1]}`);
      break;
    }
    case 'library:2':
      p.crit += 0.04;
      log(s, 'OK', `${tag(p)} crit +4%`);
      break;
    case 'blood_pact:1':
      maxHpDown(12);
      p.atk += 4;
      log(s, 'OK', `${tag(p)} ATK +4`);
      break;
    case 'crypt_ghost:1':
      heal(15);
      gold(15);
      break;
    case 'crypt_ghost:2':
      if (rng.chance(0.5)) {
        p.mpRegen += 1;
        log(s, 'OK', `${tag(p)} MP regen +1`);
      } else hurt(12);
      break;
    case 'gambler:1':
      if (pay(30)) {
        if (rng.chance(0.45)) gold(75);
        else log(s, 'WARN', `${tag(p)} loses the bet.`);
      }
      break;
    case 'mushrooms:1':
      if (rng.chance(0.6)) heal(p.maxHp * 0.3);
      else hurt(10);
      break;
    case 'mushrooms:2':
      gold(20);
      break;
    case 'trapped_adventurer:1':
      hurt(10);
      potion();
      gold(25);
      break;
    case 'flame_jets:1':
      if (rng.chance(0.5)) hurt(16);
      else log(s, 'OK', `${tag(p)} lands safely!`);
      break;
    case 'flame_jets:2':
      hurt(7);
      break;
    case 'falling_cage:1':
      hurt(10);
      break;
    case 'falling_cage:2':
      if (rng.chance(0.5)) log(s, 'OK', `${tag(p)} slips free!`);
      else {
        gold(-20);
        hurt(4);
      }
      break;
    case 'cursed_mirror:1':
      hurt(12);
      p.atk += 1;
      log(s, 'OK', `${tag(p)} ATK +1`);
      break;
    case 'cursed_mirror:2':
      hurt(5);
      break;
    default:
      log(s, 'INFO', `${tag(p)} moves on.`);
  }
  clearHarmful(p.statuses);
}

// ---------------------------------------------------------------- helpers for the server

/** Fill missing submissions with default actions (timeouts, stunned players). */
export function fillDefaults(s: RunState, subs: Record<string, Submission>, idle: Record<string, 'def' | 'auto'>): Record<string, Submission> {
  const out = { ...subs };
  for (const pid of pendingPlayers(s)) {
    if (!out[pid]) out[pid] = { playerId: pid, action: defaultAction(s, pid, idle[pid] ?? 'def'), auto: true };
  }
  return out;
}

export function allSubmitted(s: RunState, subs: Record<string, Submission>): boolean {
  const need = pendingPlayers(s);
  return need.every((pid) => !!subs[pid]);
}

// ---------------------------------------------------------------- leaving a run

/**
 * A player leaves the run for good. They stop counting for turns, votes, rewards and
 * scaling; the next fight is balanced for the remaining party. When one hero is left,
 * solo rules apply from now on. Returns a new state (version unchanged unless the
 * phase had to end because nobody able to act was left).
 */
/** The seat a newcomer takes over: the hero who left first (null when nobody left). */
export function shiftSeat(s: RunState): PlayerState | null {
  const gone = s.players.filter((p) => p.left);
  if (!gone.length) return null;
  return gone.slice().sort((a, b) => (a.leftAt ?? Infinity) - (b.leftAt ?? Infinity) || a.slot - b.slot)[0];
}

/** Class for a brand-new hero: the requested one, else the first class the active party lacks. */
export function pickShiftClass(s: RunState, want?: ClassId | null): ClassId {
  if (want && CLASSES[want]) return want;
  const have = new Set(activePlayers(s).map((p) => p.cls));
  return (['tank', 'healer', 'dealer', 'debuffer'] as ClassId[]).find((c) => !have.has(c)) ?? 'dealer';
}

/**
 * Shift change: someone joins a running multiplayer run.
 * - If a hero left, the earliest leaver's seat is handed over (`takeover` = that hero's id):
 *   class, gear, relics, skill levels and gold stay; HP is lifted to at least half.
 * - Otherwise a new hero is added with `np.cls`; enemies scale to the new party from the next fight.
 */
export function joinRun(state: RunState, np: NewPlayer, takeover?: string): RunState {
  const s = clone(state);
  if (s.phase === 'result') return s;
  if (takeover) {
    const p = playerById(s, takeover);
    if (!p || !p.left) return s;
    const old = p.name;
    p.name = np.name;
    p.left = false;
    delete p.leftAt;
    p.alive = true;
    p.afk = 0;
    p.hp = Math.max(p.hp, Math.ceil(p.maxHp * 0.5));
    p.statuses = [];
    p.shield = 0;
    if (s.phase === 'shop' && !s.shop[p.id]) s.shop[p.id] = [];
    log(s, 'INFO', `@${np.name} took over the shift for @${old}!`, { target: p.id });
  } else {
    const p = createPlayer(np, s.players.length);
    s.players.push(p);
    s.stats[p.id] = { dmg: 0, tank: 0, sup: 0, turnsAlive: 0, deaths: 0, respMs: 0, respCount: 0, kills: 0 };
    if (s.phase === 'combat') s.combatStats[p.id] = { dmg: 0, tank: 0, sup: 0 };
    if (s.phase === 'reward') s.rewards[p.id] = [];
    if (s.phase === 'shop') s.shop[p.id] = [];
    log(s, 'INFO', `@${np.name} joined the shift as ${CLASSES[np.cls].name}!`, { target: p.id });
  }
  if (activePlayers(s).length > 1) s.settings.solo = false;
  // version stays: submissions already made this turn remain valid
  return s;
}

export function leaveRun(state: RunState, pid: string): RunState {
  const s = clone(state);
  const p = playerById(s, pid);
  if (!p || p.left || s.phase === 'result') return s;
  p.left = true;
  p.leftAt = s.seq;
  p.alive = false;
  p.shield = 0;
  p.statuses = [];
  s.rewards[pid] = [];
  delete s.shop[pid];
  log(s, 'WARN', `${tag(p)} left the dungeon.`, { target: p.id });
  // Announced enemy actions aimed at the leaver move to someone still fighting.
  for (const e of s.enemies) {
    for (const it of [e.intent, e.secondary]) {
      if (!it || !it.targets.includes(pid)) continue;
      const spare = alivePlayers(s).filter((q) => !it.targets.includes(q.id));
      it.targets = it.targets.map((t) => (t === pid ? spare.shift()?.id ?? '' : t)).filter(Boolean);
    }
  }
  const active = activePlayers(s);
  if (active.length === 1) {
    s.settings.solo = true;
    log(s, 'INFO', `${tag(active[0])} carries on alone. Solo rules apply.`);
  }
  if (active.length > 0 && s.phase === 'combat' && alivePlayers(s).length === 0) {
    onWipe(s, 'The party was wiped out.');
    s.version += 1;
  }
  return s;
}
