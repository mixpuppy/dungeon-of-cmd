import { CLASSES, skillCooldown, skillCost, skillPowerMul } from './data/classes';
import { CONSUMABLES } from './data/items';
import { BERSERK_RELEASE, bossFor, MONSTERS, type ChargeRelease, type MonsterAction, type MonsterDef } from './data/monsters';
import { stream, type Rng } from './rng';
import {
  aoeScale,
  bossSecondaryEvery,
  DIFFICULTIES,
  enemyAtkMul,
  enemyHpMul,
  FATIGUE_ATK,
  FATIGUE_LOW_DAMAGE_BONUS,
  FATIGUE_TURN,
  FATIGUE_TURN_SOLO,
  SOLO_BOSS_HP,
  hpScale,
  multiTargets,
  lowDamage,
  partyMods,
  zoneAtkMul,
  zoneHpMul,
} from './scaling';
import type { CombatAction, EnemyState, Intent, NodeType, PlayerState, RunState } from './types';
import {
  addStatus,
  alivePlayers,
  aliveEnemies,
  clearHarmful,
  enemyByUid,
  etag,
  hasStatus,
  HARMFUL,
  log,
  playerById,
  removeStatus,
  snapE,
  snapP,
  tag,
  activePlayers,
} from './util';

const ZONE_BUDGET = [0, 6, 9, 12];

// ---------------------------------------------------------------- helpers

export function partySize(s: RunState): number {
  return activePlayers(s).length;
}
function isSolo(s: RunState): boolean {
  return partySize(s) <= 1;
}
function diff(s: RunState) {
  return DIFFICULTIES[s.settings.difficulty];
}
/** -25% passive strength when two or more players share a class (multiplayer only). */
function passiveMul(s: RunState, p: PlayerState): number {
  if (isSolo(s)) return 1;
  return activePlayers(s).filter((q) => q.cls === p.cls).length >= 2 ? 0.75 : 1;
}
function enemyAtk(s: RunState, e: EnemyState): number {
  let a = e.atk + e.buffs.atk;
  if (hasStatus(e.statuses, 'WEAK')) a *= 0.75;
  const ft = fatigueTurn(s);
  if (s.turn >= ft) a *= 1 + FATIGUE_ATK * (s.turn - ft + 1);
  return a;
}
function fatigueTurn(s: RunState): number {
  if (isSolo(s)) return FATIGUE_TURN_SOLO;
  return FATIGUE_TURN + (lowDamage(activePlayers(s).map((p) => p.cls)) ? FATIGUE_LOW_DAMAGE_BONUS : 0);
}
function enemyDef(e: EnemyState): number {
  return Math.max(0, e.def + e.buffs.def);
}
function playerDef(p: PlayerState): number {
  let d = p.def;
  if (p.flags.tauntTurns > 0) d += 20;
  if (p.flags.execDebuff > 0) d -= 10;
  return Math.max(0, d);
}
function reduction(def: number): number {
  return def / (def + 50);
}

/** v0.9 relic numbers */
export const WARDING_CHARM_SHIELD = 15;
export const SOUL_HARVEST_HEAL = 6;
export const BLOOD_CHALICE_LEECH = 0.2;
/** Enemy THORNS: the attacker takes this fraction of the damage they dealt. */
export const ENEMY_THORNS_PCT = 0.15;

/** The blow a charging enemy will release (old saves only had the Orc Warlord's). */
function chargeRelease(e: EnemyState): ChargeRelease {
  const act = MONSTERS[e.kind]?.actions.find((a) => a.kind === 'charge' && (e.charge?.act ? a.id === e.charge.act : true));
  return act?.release ?? BERSERK_RELEASE;
}

// ---------------------------------------------------------------- spawn

function spawn(s: RunState, kind: string, opts: { hpMul?: number; atkMul?: number; name?: string; rng?: Rng } = {}): EnemyState {
  const def = MONSTERS[kind];
  const classes = activePlayers(s).map((p) => p.cls);
  const n = partySize(s);
  const zoneM = def.tier === 'boss' ? 1 : zoneHpMul(s.zone);
  const zoneA = def.tier === 'boss' ? 1 : zoneAtkMul(s.zone);
  const hp = Math.max(1, Math.round(def.hp * zoneM * enemyHpMul(n, s.settings.difficulty, classes) * (opts.hpMul ?? 1)));
  const atk = Math.max(1, Math.round(def.atk * zoneA * enemyAtkMul(n, s.settings.difficulty, classes) * (opts.atkMul ?? 1)));
  s.enemySeq += 1;
  const e: EnemyState = {
    uid: `e${s.enemySeq}`,
    kind,
    name: opts.name ?? def.name,
    hp,
    maxHp: hp,
    atk,
    def: def.def,
    spd: def.spd,
    boss: def.tier === 'boss',
    elite: def.tier === 'elite',
    alive: true,
    statuses: [],
    intent: null,
    secondary: null,
    queued: null,
    lastAction: null,
    lastHeavy: false,
    cooldowns: {},
    used: [],
    buffs: { atk: 0, def: 0, defStacks: 0 },
    revived: false,
    evading: 0,
    enraged: false,
    charge: null,
    shield: 0,
    ritual: null,
    scouted: 0,
    deadAtTurn: null,
    twin: null,
    mutation: null,
  };
  const rng = opts.rng;
  if (rng && def.tier === 'normal' && diff(s).mutationChance > 0 && rng.chance(diff(s).mutationChance)) {
    const m = rng.pick(['Hardened', 'Giant', 'Swift', 'Volatile']);
    e.mutation = m;
    e.name = `${m} ${e.name}`;
    if (m === 'Hardened') e.def += 10;
    if (m === 'Giant') {
      e.maxHp = Math.round(e.maxHp * 1.3);
      e.hp = e.maxHp;
    }
    if (m === 'Swift') e.spd += 5;
  }
  s.enemies.push(e);
  return e;
}

export function startCombat(s: RunState, type: NodeType, nodeId: string): void {
  const rng = stream(s.seed, 'spawn', nodeId);
  s.enemies = [];
  s.enemySeq = 0;
  s.turn = 1;
  s.phase = 'combat';
  s.combatStats = {};
  for (const p of s.players) {
    s.combatStats[p.id] = { dmg: 0, tank: 0, sup: 0 };
    p.shield = 0;
    p.statuses = [];
    p.cooldowns = [0, 0, 0, 0];
    p.mp = Math.max(p.mp, 5);
    p.flags = freshFlags(p.flags);
    if (p.alive && p.relics.includes('spiked_shield')) addStatus(s, p.statuses, 'THORNS', 2, { fresh: true });
    if (p.alive && p.relics.includes('thorn_crown') && !hasStatus(p.statuses, 'THORNS')) addStatus(s, p.statuses, 'THORNS', 1, { fresh: true });
    if (p.alive && p.relics.includes('warding_charm')) p.shield += WARDING_CHARM_SHIELD;
  }
  const n = partySize(s);
  if (type === 'boss') {
    const b = bossFor(s.zone);
    const e = spawn(s, b.kind, { hpMul: b.hpMul * (n <= 1 ? SOLO_BOSS_HP : 1), atkMul: b.atkMul, name: b.name });
    log(s, 'ERROR', `!!! BOSS: ${e.name} blocks the way (HP ${e.maxHp}) !!!`, { fx: 'boss' });
  } else if (type === 'elite') {
    const useTwins = s.zone >= 3 || (s.zone === 2 && rng.chance(0.5));
    if (useTwins) {
      const a = spawn(s, 'gargoyle', { name: 'Gargoyle-A' });
      const b = spawn(s, 'gargoyle', { name: 'Gargoyle-B' });
      a.twin = b.uid;
      b.twin = a.uid;
      if (s.zone >= 3 && n >= 2) spawn(s, rng.pick(['skeleton', 'shadow_bat']), { rng });
      log(s, 'WARN', 'ELITE: Twin Gargoyles. Kill both within 2 turns or the fallen one rises again.');
    } else {
      spawn(s, 'stone_golem');
      log(s, 'WARN', 'ELITE: Stone Golem. Its armor cracks below 50% HP.');
    }
  } else {
    const pool = Object.values(MONSTERS).filter((m) => m.tier === 'normal' && m.zones.includes(s.zone));
    let budget = Math.round(ZONE_BUDGET[s.zone] * (n <= 1 ? 0.65 : 1 + 0.3 * (n - 2)));
    const maxCount = n <= 1 ? 2 : Math.min(4, n + 1);
    let count = 0;
    while (count < maxCount) {
      const affordable = pool.filter((m) => m.cost <= budget);
      if (affordable.length === 0) break;
      const m = rng.pick(affordable);
      spawn(s, m.id, { rng });
      budget -= m.cost;
      count++;
    }
    if (count === 0) spawn(s, pool[0].id, { rng });
  }
  const names = s.enemies.map((e) => `${e.uid} ${e.name}`).join(', ');
  log(s, 'INFO', `Encounter: ${names}`);
  rollIntents(s);
}

export function freshFlags(prev?: PlayerState['flags']): PlayerState['flags'] {
  return {
    tauntTurns: 0,
    ironWall: false,
    guardTurns: 0,
    defending: false,
    invulnerable: false,
    focus: false,
    lastTarget: null,
    comboStacks: 0,
    lastHitTurn: -10,
    acted: null,
    dmgTakenThisTurn: 0,
    dmgTakenLastTurn: 0,
    unbreakableUsed: false,
    miracleUsed: false,
    phoenixUsed: prev?.phoenixUsed ?? false,
    execDebuff: 0,
    aegisFrom: null,
    skillsUsedRitual: 0,
  };
}

// ---------------------------------------------------------------- intents

function actionAllowed(s: RunState, e: EnemyState, a: MonsterAction, last: string | null, lastHeavy: boolean): boolean {
  if (a.noRepeat && last === a.id) return false;
  if ((e.cooldowns[a.id] ?? 0) > 0) return false;
  if (a.hpBelow !== undefined && (e.hp / e.maxHp) * 100 > a.hpBelow) return false;
  if (a.once && e.used.includes(a.id)) return false;
  if (a.heavy && lastHeavy) return false;
  if (a.kind === 'summon' && aliveEnemies(s).length >= (a.maxField ?? 4)) return false;
  if (a.kind === 'lifeshare') {
    const t = e.twin ? enemyByUid(s, e.twin) : undefined;
    if (!t || !t.alive || t.hp === e.hp) return false;
  }
  if (a.kind === 'charge' && e.charge) return false;
  if (a.kind === 'buff' && a.defUp && e.buffs.defStacks >= (a.defCap ?? 3)) return false;
  if (a.kind === 'buff' && a.atkUp && e.buffs.atk >= (a.atkCap ?? 99)) return false;
  return true;
}

function chooseAction(s: RunState, e: EnemyState, def: MonsterDef, rng: Rng, last: string | null, lastHeavy: boolean, list = def.actions): MonsterAction {
  const allowed = list.filter((a) => actionAllowed(s, e, a, last, lastHeavy));
  if (e.queued) {
    const q = allowed.find((a) => a.id === e.queued);
    e.queued = null;
    if (q) return q;
  }
  if (allowed.length === 0) return list[0];
  return rng.weighted(allowed, (a) => a.weight)!;
}

function pickTargets(s: RunState, e: EnemyState, a: MonsterAction, rng: Rng): string[] {
  const alive = alivePlayers(s);
  if (alive.length === 0) return [];
  const n = partySize(s);
  switch (a.kind) {
    case 'aoe':
    case 'quake':
      return alive.map((p) => p.id);
    case 'group': {
      if (alive.length === 1) return [alive[0].id];
      const shuffled = rng.shuffle([...alive]);
      return shuffled.slice(0, Math.ceil(alive.length / 2)).map((p) => p.id);
    }
    case 'drain':
      return [rng.pick(alive).id];
    case 'attack':
    case 'chain': {
      const hits = multiTargets(n, a.hits ?? 1);
      if ((a.hits ?? 1) > 1 && hits > 1) {
        return rng.shuffle([...alive]).slice(0, Math.min(hits, alive.length)).map((p) => p.id);
      }
      let rule = a.target ?? 'random';
      if (rule === 'lowest_hp' && n >= 2 && partyMods(activePlayers(s).map((p) => p.cls)).noTank) rule = 'random';
      if (rule === 'lowest_hp') return [[...alive].sort((x, y) => x.hp - y.hp || x.slot - y.slot)[0].id];
      if (rule === 'highest_atk') return [[...alive].sort((x, y) => y.atk - x.atk || x.slot - y.slot)[0].id];
      return [rng.pick(alive).id];
    }
    default:
      return [];
  }
}

function estimate(s: RunState, e: EnemyState, a: MonsterAction, targets: string[]): number {
  if (!a.power || a.kind === 'charge') return 0;
  let raw = a.power * enemyAtk(s, e);
  if (a.kind === 'aoe' || a.kind === 'quake') raw *= aoeScale(partySize(s));
  if (diff(s).exactEstimate && targets.length > 0) {
    const p = playerById(s, targets[0]);
    if (p) raw *= 1 - reduction(playerDef(p));
  }
  return Math.max(a.power > 0 ? 1 : 0, Math.round(raw));
}

function makeIntent(s: RunState, e: EnemyState, a: MonsterAction, rng: Rng): Intent {
  const targets = pickTargets(s, e, a, rng);
  return {
    actionId: a.id,
    name: a.name,
    targets,
    est: estimate(s, e, a, targets),
    hidden: diff(s).hiddenIntent || undefined,
  };
}

export function rollIntents(s: RunState): void {
  const n = partySize(s);
  if (s.turn === fatigueTurn(s)) log(s, 'ERROR', `The fight drags on... enemies grow restless (ATK +${Math.round(FATIGUE_ATK * 100)}% every turn)`, { fx: 'boss' });
  for (const e of s.enemies) {
    e.intent = null;
    e.secondary = null;
    if (!e.alive) continue;
    const def = MONSTERS[e.kind];
    const rng = stream(s.seed, 'intent', s.nodeId ?? '', s.turn, e.uid);
    if (e.charge) {
      const rel = chargeRelease(e);
      if (e.charge.turns > 1) {
        e.intent = { actionId: 'CHARGING', name: `Charging ${rel.name}`, targets: [], est: 0, charge: `${e.charge.dmg}/${e.charge.need}` };
      } else {
        const alive = alivePlayers(s);
        const targets = rel.single ? [...alive].sort((a, b) => a.hp - b.hp || a.slot - b.slot).slice(0, 1).map((p) => p.id) : alive.map((p) => p.id);
        const est = estimate(s, e, { id: rel.id, name: rel.name, weight: 0, kind: rel.single ? 'attack' : 'aoe', power: rel.power }, targets);
        e.intent = { actionId: rel.id, name: rel.name, targets, est, charge: `${e.charge.dmg}/${e.charge.need}` };
      }
    } else if (e.ritual) {
      e.intent = {
        actionId: 'RITUAL_COUNTDOWN',
        name: `Doom Ritual (${e.ritual.turns} turn${e.ritual.turns > 1 ? 's' : ''} left)`,
        targets: alivePlayers(s).map((p) => p.id),
        est: 999,
        charge: ritualProgress(s, e),
      };
    } else {
      const a = chooseAction(s, e, def, rng, e.lastAction, e.lastHeavy);
      e.intent = makeIntent(s, e, a, rng);
    }
    if (def.secondary && s.turn % bossSecondaryEvery(n) === 0) {
      const a = chooseAction(s, e, def, rng, null, false, def.secondary);
      e.secondary = makeIntent(s, e, a, rng);
    }
  }
  const desc = s.enemies
    .filter((e) => e.alive && e.intent)
    .map((e) => `${e.uid}: ${intentText(s, e.intent!)}${e.secondary ? ` + ${intentText(s, e.secondary)}` : ''}`);
  if (desc.length) log(s, 'WARN', `--- TURN ${s.turn} --- NEXT: ${desc.join(' | ')}`);
}

export function intentText(s: RunState, it: Intent): string {
  const name = it.hidden ? '???' : it.name;
  const tg = it.targets.map((id) => '@' + (playerById(s, id)?.name ?? id));
  let t = name;
  if (tg.length) t += ` -> ${tg.length === s.players.filter((p) => p.alive).length && tg.length > 1 ? 'ALL' : tg.join(',')}`;
  if (it.est > 0 && !it.hidden) t += ` (${it.dampened ? Math.round(it.est / 2) : it.est})`;
  if (it.charge) t += ` [${it.charge}]`;
  return t;
}

function ritualProgress(s: RunState, e: EnemyState): string {
  const r = e.ritual!;
  if (isSolo(s)) return `skills ${Math.min(r.uses, r.need)}/${r.need}`;
  return `heroes ${r.users.length}/${r.need}`;
}

/** Preview the action an enemy would choose after its current intent (used by Scout). */
function previewNext(s: RunState, e: EnemyState): string | null {
  const def = MONSTERS[e.kind];
  if (!e.intent || e.charge || e.ritual) return null;
  const cur = def.actions.find((a) => a.id === e.intent!.actionId);
  const rng = stream(s.seed, 'scout', s.nodeId ?? '', s.turn, e.uid);
  const saved = { ...e.cooldowns };
  if (cur?.cooldown) e.cooldowns[cur.id] = cur.cooldown;
  const a = chooseAction(s, e, def, rng, e.intent.actionId, !!cur?.heavy);
  e.cooldowns = saved;
  return a.id;
}

// ---------------------------------------------------------------- damage & healing

function critRoll(s: RunState, p: PlayerState, e: EnemyState, rng: Rng): boolean {
  let c = 0.05 + p.crit;
  if (p.cls === 'debuffer' && e.statuses.length > 0) c += 0.15 * passiveMul(s, p);
  if (e.scouted > 0) c += 0.3;
  return rng.chance(c);
}

interface HitOpts {
  label: string;
  skill?: boolean;
  blessed?: boolean;
  focus?: boolean;
  flat?: number;
  single?: boolean;
  noCrit?: boolean;
}

function hitEnemy(s: RunState, p: PlayerState, e: EnemyState, power: number, rng: Rng, o: HitOpts): number {
  if (!e.alive) return 0;
  if (e.evading > 0 && rng.chance(0.5)) {
    log(s, 'INFO', `${tag(p)} >> [${o.label}] ──>>> ${etag(e)}  MISS (it dodges into the shadows)`, { fx: 'miss', target: e.uid });
    return 0;
  }
  let raw = power * p.atk;
  if (hasStatus(p.statuses, 'WEAK')) raw *= 0.75;
  const soft = hasStatus(p.statuses, 'STUN');
  if (soft?.soft) raw *= 0.65;
  if (o.blessed) raw *= 1.25;
  if (o.focus) raw *= 1.6;
  if (o.skill && p.relics.includes('berserker_axe')) raw *= 1.4;
  if (p.cls === 'dealer' && o.single) {
    if (p.flags.lastTarget === e.uid && p.flags.lastHitTurn === s.turn - 1) p.flags.comboStacks = Math.min(3, p.flags.comboStacks + 1);
    else if (p.flags.lastHitTurn !== s.turn) p.flags.comboStacks = 0;
    p.flags.lastTarget = e.uid;
    p.flags.lastHitTurn = s.turn;
    raw *= 1 + 0.1 * passiveMul(s, p) * p.flags.comboStacks;
  }
  if (p.relics.includes('glass_cannon')) raw *= 1.3;
  const crit = !o.noCrit && critRoll(s, p, e, rng);
  if (crit) raw *= p.relics.includes('assassin_mark') ? 1.75 : 1.5;
  raw *= 1 - reduction(enemyDef(e));
  const vuln = hasStatus(e.statuses, 'VULNERABLE');
  let vulnBonus = 0;
  if (vuln) {
    const before = raw;
    raw *= 1.25;
    vulnBonus = raw - before;
  }
  let dmg = Math.max(1, Math.round(raw + (o.flat ?? 0)));
  // Enemy shield (Soul Shield) soaks damage first.
  let soaked = 0;
  if ((e.shield ?? 0) > 0) {
    soaked = Math.min(e.shield!, dmg);
    e.shield! -= soaked;
  }
  const actual = Math.min(dmg - soaked, e.hp);
  e.hp -= actual;
  s.combatStats[p.id].dmg += actual;
  s.stats[p.id].dmg += actual;
  if (vuln?.src && s.combatStats[vuln.src]) {
    const b = Math.round(Math.min(vulnBonus, actual));
    s.combatStats[vuln.src].sup += b;
    s.stats[vuln.src].sup += b;
  }
  if (e.charge) e.charge.dmg += actual;
  const combo = p.cls === 'dealer' && o.single && p.flags.comboStacks > 0 ? ` (combo x${p.flags.comboStacks})` : '';
  const soakTxt = soaked > 0 ? `  [SHIELD -${soaked}]` : '';
  log(s, crit ? 'OK' : 'INFO', `${tag(p)} >> [${o.label}] ──>>> ${etag(e)}${soakTxt}  -${dmg - soaked} DMG${crit ? '  *CRIT!*' : ''}${combo}`, {
    fx: crit ? 'crit' : 'hit',
    target: e.uid,
    hp: [snapE(e)],
  });
  if (p.relics.includes('vampire_fang') && actual > 0) healPlayer(s, p, p, Math.max(1, Math.round(actual * 0.1)), 'Vampire Fang', true);
  if (p.relics.includes('blood_chalice') && actual > 0) healPlayer(s, p, p, Math.max(1, Math.round(actual * BLOOD_CHALICE_LEECH)), 'Blood Chalice', true);
  if (e.charge && e.charge.dmg >= e.charge.need && e.hp > 0) {
    const rel = chargeRelease(e);
    e.charge = null;
    e.intent = null;
    log(s, 'OK', `[INTERRUPTED] ${etag(e)} loses its focus. ${rel.name} canceled!`, { fx: 'victory', target: e.uid });
  }
  // Enemy THORNS (Soul Shield): the attacker is pricked for part of the blow.
  if (hasStatus(e.statuses, 'THORNS') && e.hp > 0 && p.alive && dmg > 0) {
    const r = Math.max(1, Math.round(dmg * ENEMY_THORNS_PCT));
    p.hp = Math.max(0, p.hp - r);
    log(s, 'WARN', `${tag(p)} is pricked by <THORNS> -${r} HP`, { fx: 'hit', target: p.id, hp: [snapP(p)] });
    checkPlayerHp(s, p);
  }
  if (e.hp <= 0) killEnemy(s, e, p, rng);
  dmg = actual;
  return dmg;
}

function killEnemy(s: RunState, e: EnemyState, killer: PlayerState | null, rng: Rng): void {
  if (e.kind === 'skeleton' && !e.revived && rng.chance(0.3)) {
    e.revived = true;
    e.hp = 1;
    log(s, 'WARN', `${etag(e)} rattles... and pulls itself back together! (HP 1)`, { target: e.uid, hp: [snapE(e)] });
    return;
  }
  e.alive = false;
  e.hp = 0;
  e.intent = null;
  e.secondary = null;
  e.deadAtTurn = s.turn;
  if (killer) s.stats[killer.id].kills += 1;
  log(s, 'OK', `[TERMINATED] ${etag(e)}`, { fx: 'kill', target: e.uid, hp: [snapE(e)] });
  if (killer && killer.alive && killer.relics.includes('soul_harvester')) healPlayer(s, killer, killer, SOUL_HARVEST_HEAL, 'Soul Harvester');
  if (e.mutation === 'Volatile') {
    log(s, 'WARN', `${etag(e)} explodes!`);
    for (const p of alivePlayers(s)) hitPlayer(s, e, p, 0.5, rng, { aoe: true, label: 'Explosion' });
  }
}

interface PHitOpts {
  aoe?: boolean;
  label: string;
  power?: number;
}

function hitPlayer(s: RunState, e: EnemyState, p: PlayerState, power: number, rng: Rng, o: PHitOpts): number {
  if (!p.alive) return 0;
  let raw = power * enemyAtk(s, e);
  if (o.aoe) raw *= aoeScale(partySize(s));
  if (e.intent?.dampened) raw *= 0.5;
  const pre = raw;
  if (p.flags.invulnerable) {
    log(s, 'OK', `${etag(e)} >> [${o.label}] ──>>> ${tag(p)}  [CLOAKED] no damage`, { fx: 'shield', target: p.id });
    s.combatStats[p.id].tank += Math.round(pre);
    s.stats[p.id].tank += Math.round(pre);
    return 0;
  }
  raw *= 1 - reduction(playerDef(p));
  if (hasStatus(p.statuses, 'VULNERABLE')) raw *= 1.25;
  if (p.relics.includes('iron_will')) raw *= 0.9;
  if (p.relics.includes('glass_cannon')) raw *= 1.2;
  const thorns = hasStatus(p.statuses, 'THORNS');
  if (thorns) raw *= 0.7;
  if (p.flags.defending) raw *= 0.6;
  if (p.flags.guardTurns > 0) raw *= 0.85;
  if (o.aoe && s.players.some((q) => q.alive && q.flags.ironWall)) raw *= 0.5;
  let dmg = Math.max(1, Math.round(raw));
  // Guardian Amulet: move 10% to the healthiest other ally.
  if (p.relics.includes('guardian_amulet')) {
    const other = alivePlayers(s).filter((q) => q.id !== p.id).sort((a, b) => b.hp - a.hp)[0];
    const moved = Math.floor(dmg * 0.1);
    if (other && moved > 0) {
      dmg -= moved;
      other.hp = Math.max(1, other.hp - moved);
    }
  }
  let absorbed = 0;
  if (p.shield > 0) {
    absorbed = Math.min(p.shield, dmg);
    p.shield -= absorbed;
    if (p.shield === 0 && p.flags.aegisFrom) {
      addStatus(s, e.statuses, 'WEAK', 1, { src: p.flags.aegisFrom });
      log(s, 'INFO', `[SHIELD BROKEN] Aegis shatters -> ${etag(e)} is WEAKENED`, { fx: 'status', target: e.uid });
      p.flags.aegisFrom = null;
    }
  }
  const hpLoss = dmg - absorbed;
  p.hp = Math.max(0, p.hp - hpLoss);
  p.flags.dmgTakenThisTurn += dmg;
  s.combatStats[p.id].tank += Math.round(Math.max(pre, dmg));
  s.stats[p.id].tank += Math.round(Math.max(pre, dmg));
  const shieldTxt = absorbed > 0 ? `  [SHIELD -${absorbed}]` : '';
  const defTxt = p.flags.defending ? ' (guarded)' : '';
  log(s, hpLoss > 0 && p.hp <= p.maxHp * 0.25 ? 'ERROR' : 'WARN', `${etag(e)} >> [${o.label}] ──>>> ${tag(p)}${shieldTxt}  -${hpLoss} HP${defTxt}`, {
    fx: absorbed > 0 && hpLoss === 0 ? 'shield' : 'hit',
    target: p.id,
    hp: [snapP(p)],
  });
  if (thorns && e.alive) {
    const r = Math.min(p.relics.includes('thorn_crown') ? 8 : 4, e.hp);
    e.hp -= r;
    s.combatStats[p.id].dmg += r;
    s.stats[p.id].dmg += r;
    log(s, 'INFO', `${tag(p)} <THORNS> reflects ${r} -> ${etag(e)}`, { target: e.uid, hp: [snapE(e)] });
    if (e.hp <= 0) killEnemy(s, e, p, rng);
  }
  checkPlayerHp(s, p);
  return dmg;
}

function checkPlayerHp(s: RunState, p: PlayerState): void {
  if (p.alive && p.hp > 0 && p.cls === 'tank' && !p.flags.unbreakableUsed && p.hp <= p.maxHp / 2) {
    p.flags.unbreakableUsed = true;
    const sh = Math.round(25 * passiveMul(s, p));
    p.shield += sh;
    log(s, 'OK', `${tag(p)} [Unbreakable] +${sh} SHIELD`, { fx: 'shield', target: p.id, hp: [snapP(p)] });
  }
  if (p.alive && p.hp <= 0) {
    if (p.relics.includes('phoenix_feather') && !p.flags.phoenixUsed) {
      p.flags.phoenixUsed = true;
      p.hp = Math.round(p.maxHp * 0.5);
      log(s, 'OK', `${tag(p)} bursts into flame and rises! [Phoenix Feather] HP ${p.hp}`, { fx: 'heal', target: p.id, hp: [snapP(p)] });
      return;
    }
    const healer = s.players.find((h) => h.cls === 'healer' && !h.left && !h.flags.miracleUsed && (h.alive || h.id === p.id));
    if (healer) {
      healer.flags.miracleUsed = true;
      healer.mp = 0;
      p.hp = Math.max(1, Math.round(p.maxHp * 0.2 * passiveMul(s, healer)));
      log(s, 'OK', `${tag(healer)} [Miracle] ${tag(p)} is revived! HP ${p.hp}`, { fx: 'heal', target: p.id, hp: [snapP(p)] });
      return;
    }
    p.alive = false;
    p.hp = 0;
    p.shield = 0;
    p.statuses = [];
    s.stats[p.id].deaths += 1;
    log(s, 'ERROR', `${tag(p)} has fallen!`, { fx: 'defeat', target: p.id, hp: [snapP(p)] });
  }
}

function healPlayer(s: RunState, src: PlayerState, p: PlayerState, amount: number, label: string, quiet = false): number {
  if (!p.alive) return 0;
  const amt = Math.round(amount);
  const before = p.hp;
  p.hp = Math.min(p.maxHp, p.hp + amt);
  const healed = p.hp - before;
  if (s.combatStats[src.id]) s.combatStats[src.id].sup += healed;
  s.stats[src.id].sup += healed;
  log(s, quiet ? 'DEBUG' : 'OK', `${tag(src)} >> [${label}] +${healed} HP ──>>> ${tag(p)} (${before} -> ${p.hp})`, { fx: 'heal', target: p.id, hp: [snapP(p)] });
  return healed;
}

// ---------------------------------------------------------------- player actions

export function isPriority(p: PlayerState, a: CombatAction): boolean {
  if (a.type === 'def') return true;
  if (a.type === 'skill') return CLASSES[p.cls].skills[a.slot - 1]?.priority ?? false;
  if (a.type === 'use') return CONSUMABLES[p.items[a.item - 1]]?.priority ?? false;
  return false;
}

export function skillMpCost(p: PlayerState, slot: number): number {
  const sk = CLASSES[p.cls].skills[slot - 1];
  let c = skillCost(sk, p.skillLv[slot - 1]);
  if (hasStatus(p.statuses, 'WEAK')) c += 2;
  if (p.flags.focus && !(p.cls === 'dealer' && slot === 3)) c = Math.max(0, c - 1);
  if (p.relics.includes('mana_lens')) c = Math.max(0, c - 1);
  if (hasStatus(p.statuses, 'BLESSED')) c = 0;
  return c;
}

function firstEnemy(s: RunState): EnemyState | undefined {
  return [...aliveEnemies(s)].sort((a, b) => a.hp - b.hp)[0];
}

function resolveEnemyTarget(s: RunState, uid?: string): EnemyState | undefined {
  const e = uid ? enemyByUid(s, uid) : undefined;
  if (e && e.alive) return e;
  return firstEnemy(s);
}
function resolveAllyTarget(s: RunState, p: PlayerState, id?: string): PlayerState {
  const t = id ? playerById(s, id) : undefined;
  return t && t.alive ? t : p;
}

function trackSkillForRitual(s: RunState, p: PlayerState): void {
  for (const e of aliveEnemies(s)) {
    if (!e.ritual) continue;
    e.ritual.uses += 1;
    if (!e.ritual.users.includes(p.id)) e.ritual.users.push(p.id);
    const done = isSolo(s) ? e.ritual.uses >= e.ritual.need : e.ritual.users.length >= e.ritual.need;
    log(s, 'INFO', `${tag(p)} disrupts the ritual! [${ritualProgress(s, e)}]`, { target: e.uid });
    if (done) {
      e.ritual = null;
      e.intent = null;
      const dmg = Math.round(e.maxHp * 0.08);
      e.hp = Math.max(1, e.hp - dmg);
      log(s, 'OK', `[RITUAL BROKEN] ${etag(e)} reels from the backlash! -${dmg} HP`, { fx: 'crit', target: e.uid, hp: [snapE(e)] });
    }
  }
}

function doPlayerAction(s: RunState, p: PlayerState, a: CombatAction, rng: Rng): void {
  if (!p.alive) return;
  const stun = hasStatus(p.statuses, 'STUN');
  if (stun && !stun.soft) {
    log(s, 'ERROR', `${tag(p)} is STUNNED and cannot act!`, { fx: 'status', target: p.id });
    p.flags.acted = 'other';
    return;
  }
  const blessedSt = hasStatus(p.statuses, 'BLESSED');
  const blessed = !!blessedSt;
  const heal = DIFFICULTIES[s.settings.difficulty].heal * (blessed ? 1.25 : 1);

  if (a.type === 'def') {
    p.flags.defending = true;
    p.flags.acted = 'def';
    log(s, 'INFO', `${tag(p)} >> [Defend] braces for impact (-40% damage)`, { fx: 'shield', target: p.id });
    if (blessed) removeStatus(p.statuses, 'BLESSED');
    return;
  }
  if (a.type === 'atk') {
    const e = resolveEnemyTarget(s, a.target);
    p.flags.acted = 'atk';
    if (blessed) removeStatus(p.statuses, 'BLESSED');
    if (!e) return;
    hitEnemy(s, p, e, 1.0, rng, { label: 'Attack', blessed, single: true });
    if (e.alive && p.relics.includes('venom_vial')) {
      addStatus(s, e.statuses, 'POISON', 3, { stacks: 1, src: p.id });
      log(s, 'INFO', `${etag(e)} is POISONED`, { fx: 'status', target: e.uid });
    }
    return;
  }
  if (a.type === 'use') {
    const id = p.items[a.item - 1];
    const it = id ? CONSUMABLES[id] : undefined;
    p.flags.acted = 'other';
    if (!it) {
      log(s, 'ERROR', `${tag(p)} fumbles in an empty bag.`);
      return;
    }
    p.items.splice(a.item - 1, 1);
    if (blessed) removeStatus(p.statuses, 'BLESSED');
    const t = it.target === 'ally' ? resolveAllyTarget(s, p, a.target) : p;
    switch (id) {
      case 'health_potion':
        healPlayer(s, p, t, 30 * heal, it.name);
        break;
      case 'mana_potion':
        p.mp = Math.min(10, p.mp + 6);
        log(s, 'OK', `${tag(p)} >> [${it.name}] +6 MP (MP ${p.mp}/10)`, { fx: 'heal', target: p.id });
        break;
      case 'antidote': {
        const n = clearHarmful(t.statuses);
        log(s, 'OK', `${tag(p)} >> [${it.name}] ${tag(t)} cleansed (${n} removed)`, { fx: 'heal', target: t.id });
        break;
      }
      case 'cloak':
        p.flags.invulnerable = true;
        log(s, 'OK', `${tag(p)} >> [${it.name}] vanishes from sight (no damage this turn)`, { fx: 'shield', target: p.id });
        break;
      case 'hourglass':
        p.cooldowns = [0, 0, 0, 0];
        log(s, 'OK', `${tag(p)} >> [${it.name}] all cooldowns reset`, { fx: 'heal', target: p.id });
        break;
    }
    return;
  }
  // skill
  const slot = a.slot;
  const sk = CLASSES[p.cls].skills[slot - 1];
  const lv = p.skillLv[slot - 1];
  const cost = skillMpCost(p, slot);
  if (p.cooldowns[slot - 1] > 0 || p.mp < cost) {
    // Fallback: plain attack when the skill became unusable before resolution.
    log(s, 'WARN', `${tag(p)} cannot use ${sk.name} (MP/cooldown). Falls back to Attack.`);
    doPlayerAction(s, p, { type: 'atk', target: a.target }, rng);
    return;
  }
  p.mp -= cost;
  const cd = skillCooldown(sk, lv);
  p.cooldowns[slot - 1] = cd > 0 ? cd + 1 : 0;
  p.flags.acted = 'other';
  if (blessed) removeStatus(p.statuses, 'BLESSED');
  const isFocusSkill = p.cls === 'dealer' && slot === 3;
  const focus = p.flags.focus && !isFocusSkill;
  if (focus) p.flags.focus = false;
  const pm = skillPowerMul(sk, lv) * (blessed ? 1.25 : 1) * (focus ? 1.6 : 1);
  const label = `${sk.name}${lv > 0 ? ` +${lv}` : ''}`;
  trackSkillForRitual(s, p);

  switch (`${p.cls}:${slot}`) {
    case 'tank:1':
      p.flags.tauntTurns = 2;
      log(s, 'INFO', `${tag(p)} >> [${label}] active! Drawing all single-target attacks (DEF +20, 2t)`, { fx: 'shield', target: p.id });
      break;
    case 'tank:2': {
      const t = resolveAllyTarget(s, p, a.target);
      const amt = Math.round(30 * pm);
      t.shield += amt;
      t.flags.aegisFrom = p.id;
      s.combatStats[p.id].sup += amt;
      s.stats[p.id].sup += amt;
      log(s, 'OK', `${tag(p)} >> [${label}] [SHIELD +${amt}] ──>>> ${tag(t)}`, { fx: 'shield', target: t.id, hp: [snapP(t)] });
      break;
    }
    case 'tank:3':
      p.flags.ironWall = true;
      log(s, 'INFO', `${tag(p)} >> [${label}] raised! Party takes -50% area damage this turn`, { fx: 'shield', target: p.id });
      break;
    case 'tank:4': {
      const e = resolveEnemyTarget(s, a.target);
      if (e) hitEnemy(s, p, e, 0.8 * pm, rng, { label, skill: true, flat: Math.round(p.flags.dmgTakenLastTurn * 0.3), single: true });
      break;
    }
    case 'dealer:1': {
      const e = resolveEnemyTarget(s, a.target);
      if (e) hitEnemy(s, p, e, 1.6 * pm, rng, { label, skill: true, single: true });
      break;
    }
    case 'dealer:2':
      log(s, 'INFO', `${tag(p)} >> [${label}] spins through the enemy line!`);
      for (const e of aliveEnemies(s)) hitEnemy(s, p, e, 0.9 * pm, rng, { label, skill: true });
      break;
    case 'dealer:3':
      p.flags.focus = true;
      log(s, 'INFO', `${tag(p)} >> [${label}] next skill +60% power, -1 MP`, { fx: 'status', target: p.id });
      break;
    case 'dealer:4': {
      const e = resolveEnemyTarget(s, a.target);
      if (e) hitEnemy(s, p, e, 2.8 * pm, rng, { label, skill: true, single: true });
      p.flags.execDebuff = 2;
      break;
    }
    case 'healer:1': {
      const t = resolveAllyTarget(s, p, a.target);
      healPlayer(s, p, t, (16 + t.maxHp * 0.1) * skillPowerMul(sk, lv) * heal, label);
      break;
    }
    case 'healer:2':
      log(s, 'OK', `${tag(p)} >> [${label}] holy light washes over the party (-15% damage, 2t)`, { fx: 'heal' });
      for (const t of alivePlayers(s)) {
        healPlayer(s, p, t, 12 * heal, label, true);
        t.flags.guardTurns = 2;
      }
      break;
    case 'healer:3': {
      const t = resolveAllyTarget(s, p, a.target);
      addStatus(s, t.statuses, 'BLESSED', 99);
      log(s, 'OK', `${tag(p)} >> [${label}] ──>>> ${tag(t)} is BLESSED (next action free, +25%)`, { fx: 'status', target: t.id });
      break;
    }
    case 'healer:4': {
      const t = resolveAllyTarget(s, p, a.target);
      const harmful = t.statuses.filter((st) => HARMFUL.includes(st.id)).sort((x, y) => x.order - y.order)[0];
      if (harmful) {
        removeStatus(t.statuses, harmful.id);
        log(s, 'OK', `${tag(p)} >> [${label}] removes <${harmful.id}> from ${tag(t)}`, { fx: 'status', target: t.id });
      }
      healPlayer(s, p, t, 8 * skillPowerMul(sk, lv) * heal, label);
      break;
    }
    case 'debuffer:1': {
      const e = resolveEnemyTarget(s, a.target);
      if (e) {
        hitEnemy(s, p, e, 1.0 * pm, rng, { label, skill: true, single: true });
        if (e.alive) {
          addStatus(s, e.statuses, 'VULNERABLE', 2, { src: p.id });
          log(s, 'INFO', `${etag(e)} is VULNERABLE (+25% damage taken, 2t)`, { fx: 'status', target: e.uid });
        }
      }
      break;
    }
    case 'debuffer:2':
      log(s, 'INFO', `${tag(p)} >> [${label}] a toxic cloud spreads!`);
      for (const e of aliveEnemies(s)) {
        hitEnemy(s, p, e, 0.5 * pm, rng, { label, skill: true });
        if (e.alive && rng.chance(0.5)) {
          if (rng.chance(0.5)) {
            addStatus(s, e.statuses, 'POISON', 3, { stacks: 1, src: p.id });
            log(s, 'INFO', `${etag(e)} is POISONED`, { fx: 'status', target: e.uid });
          } else {
            addStatus(s, e.statuses, 'WEAK', 2, { src: p.id });
            log(s, 'INFO', `${etag(e)} is WEAKENED`, { fx: 'status', target: e.uid });
          }
        }
      }
      break;
    case 'debuffer:3': {
      const e = resolveEnemyTarget(s, a.target);
      if (!e) break;
      hitEnemy(s, p, e, 0.6 * pm, rng, { label, skill: true, single: true });
      if (!e.alive) break;
      if (e.boss || MONSTERS[e.kind].immune?.includes('STUN')) {
        if (e.intent) e.intent.dampened = true;
        log(s, 'OK', `${etag(e)} resists the stun, but its next attack is weakened (-50%)`, { fx: 'status', target: e.uid });
      } else {
        addStatus(s, e.statuses, 'STUN', 1, { src: p.id });
        e.intent = null;
        e.secondary = null;
        log(s, 'OK', `${etag(e)} is STUNNED! Its action is canceled`, { fx: 'status', target: e.uid });
      }
      break;
    }
    case 'debuffer:4': {
      const e = resolveEnemyTarget(s, a.target);
      if (!e) break;
      e.scouted = 2;
      if (e.intent) e.intent.hidden = undefined;
      const nxt = previewNext(s, e);
      if (nxt) e.queued = nxt;
      const nm = nxt ? MONSTERS[e.kind].actions.find((x) => x.id === nxt)?.name : null;
      log(s, 'OK', `${tag(p)} >> [${label}] ${etag(e)} now: ${e.intent ? e.intent.name : '-'}${nm ? `, then: ${nm}` : ''}  (+30% crit vs target)`, {
        fx: 'status',
        target: e.uid,
      });
      break;
    }
  }
}

// ---------------------------------------------------------------- enemy actions

function retarget(s: RunState, ids: string[]): PlayerState[] {
  const alive = ids.map((id) => playerById(s, id)).filter((p): p is PlayerState => !!p && p.alive);
  if (alive.length > 0) return alive;
  const any = [...alivePlayers(s)].sort((a, b) => a.hp - b.hp)[0];
  return any ? [any] : [];
}

function taunter(s: RunState): PlayerState | undefined {
  return alivePlayers(s).find((p) => p.flags.tauntTurns > 0);
}

function applyEnemyStatus(s: RunState, p: PlayerState, id: 'POISON' | 'STUN' | 'WEAK' | 'VULNERABLE', turns: number, stacks = 1): void {
  if (!p.alive) return;
  if (id === 'STUN' && isSolo(s)) {
    addStatus(s, p.statuses, 'STUN', turns, { fresh: true, soft: true });
    log(s, 'ERROR', `${tag(p)} is DAZED (-35% damage, -1 MP regen next turn)`, { fx: 'status', target: p.id });
    return;
  }
  addStatus(s, p.statuses, id, turns, { fresh: true, stacks });
  const st = hasStatus(p.statuses, id)!;
  log(s, 'ERROR', `${tag(p)} <${id}${id === 'POISON' ? ` x${st.stacks}` : ''}>`, { fx: 'status', target: p.id });
}

function doEnemyAction(s: RunState, e: EnemyState, it: Intent, rng: Rng): void {
  if (!e.alive || alivePlayers(s).length === 0) return;
  const def = MONSTERS[e.kind];
  if (it.actionId === 'CHARGING') {
    e.charge!.turns -= 1;
    log(s, 'WARN', `${etag(e)} gathers rage... [${e.charge!.dmg}/${e.charge!.need} damage to interrupt]`, { target: e.uid });
    return;
  }
  if (e.charge && it.actionId === chargeRelease(e).id) {
    const rel = chargeRelease(e);
    e.charge = null;
    if (rel.single) {
      const [p] = retarget(s, it.targets);
      if (!p) return;
      log(s, 'ERROR', `>>> ${etag(e)} unleashes ${rel.name.toUpperCase()} on ${tag(p)}! <<<`, { fx: 'boss', target: e.uid });
      hitPlayer(s, e, p, rel.power, rng, { label: rel.name });
    } else {
      log(s, 'ERROR', `>>> ${etag(e)} unleashes ${rel.name.toUpperCase()}! <<<`, { fx: 'boss', target: e.uid });
      for (const p of alivePlayers(s)) hitPlayer(s, e, p, rel.power, rng, { aoe: true, label: rel.name });
    }
    return;
  }
  if (it.actionId === 'RITUAL_COUNTDOWN') {
    const r = e.ritual!;
    r.turns -= 1;
    if (r.turns <= 0) {
      e.ritual = null;
      log(s, 'ERROR', `>>> DOOM RITUAL COMPLETE. Darkness consumes everything. <<<`, { fx: 'boss' });
      for (const p of alivePlayers(s)) {
        p.flags.phoenixUsed = true;
        const healers = s.players.filter((h) => h.cls === 'healer');
        for (const h of healers) h.flags.miracleUsed = true;
        p.hp = 0;
        p.shield = 0;
        checkPlayerHp(s, p);
      }
    } else {
      log(s, 'ERROR', `Doom Ritual: ${r.turns} turn(s) left! [${ritualProgress(s, e)}] Use skills to break it!`, { fx: 'boss', target: e.uid });
    }
    return;
  }
  const a = [...def.actions, ...(def.secondary ?? [])].find((x) => x.id === it.actionId);
  if (!a) return;
  const name = a.name;
  switch (a.kind) {
    case 'attack':
    case 'chain': {
      let targets = retarget(s, it.targets);
      const single = (a.hits ?? 1) === 1;
      const tn = taunter(s);
      if (single && tn && targets[0]?.id !== tn.id) {
        log(s, 'INFO', `${etag(e)} is drawn to ${tag(tn)} (Taunt)`, { target: tn.id });
        targets = [tn];
      }
      for (const p of targets) {
        if (a.chance !== undefined && !rng.chance(a.chance)) {
          log(s, 'INFO', `${etag(e)} >> [${name}] ──>>> ${tag(p)}  MISS`, { fx: 'miss', target: p.id });
          continue;
        }
        const dealt = hitPlayer(s, e, p, a.power ?? 1, rng, { label: name });
        if (a.drainPct && dealt > 0 && e.alive) {
          const gain = Math.min(e.maxHp - e.hp, Math.max(1, Math.round(dealt * a.drainPct)));
          if (gain > 0) {
            e.hp += gain;
            log(s, 'WARN', `${etag(e)} drains ${gain} HP`, { fx: 'heal', target: e.uid, hp: [snapE(e)] });
          }
        }
        if (a.status && p.alive) applyEnemyStatus(s, p, a.status.id as 'WEAK', a.status.turns, a.status.stacks);
        if (a.kind === 'chain' && p.alive && p.hp <= p.maxHp / 2) {
          const next = alivePlayers(s).filter((q) => q.id !== p.id).sort((x, y) => Math.abs(x.slot - p.slot) - Math.abs(y.slot - p.slot))[0];
          if (next) {
            log(s, 'WARN', `The chain leaps to ${tag(next)}!`);
            hitPlayer(s, e, next, 0.8, rng, { label: name });
          }
        }
      }
      break;
    }
    case 'group': {
      const targets = retarget(s, it.targets);
      log(s, 'ERROR', `${etag(e)} >> [${name}] sweeps across ${targets.map(tag).join(', ')}!`, { fx: 'boss', target: e.uid });
      for (const p of targets) hitPlayer(s, e, p, a.power ?? 1, rng, { label: name });
      break;
    }
    case 'aoe': {
      log(s, 'WARN', `${etag(e)} >> [${name}] hits the whole party!`, { target: e.uid });
      for (const p of alivePlayers(s)) {
        if ((a.power ?? 0) > 0) hitPlayer(s, e, p, a.power!, rng, { aoe: true, label: name });
        if (a.status && !a.status.count && p.alive) applyEnemyStatus(s, p, a.status.id as 'POISON', a.status.turns, a.status.stacks);
      }
      if (a.status?.count) {
        const victims = rng.shuffle(alivePlayers(s)).slice(0, multiTargets(partySize(s), a.status.count));
        for (const p of victims) applyEnemyStatus(s, p, a.status.id as 'WEAK', a.status.turns);
      }
      break;
    }
    case 'quake': {
      log(s, 'WARN', `${etag(e)} >> [${name}] the ground shakes violently!`, { target: e.uid });
      const exposed = alivePlayers(s).filter((p) => !p.flags.defending && !p.flags.invulnerable);
      if (exposed.length === 0) {
        log(s, 'OK', 'Everyone braced in time. No one is stunned!');
        break;
      }
      for (const p of rng.shuffle([...exposed]).slice(0, 2)) applyEnemyStatus(s, p, 'STUN', 1);
      break;
    }
    case 'summon': {
      if (aliveEnemies(s).length >= (a.maxField ?? 4)) break;
      const m = spawn(s, a.summon!);
      log(s, 'WARN', `${etag(e)} >> [${name}] ${etag(m)} appears!`, { target: m.uid, hp: [snapE(m)] });
      break;
    }
    case 'heal': {
      const amt = Math.round(a.healPct ? e.maxHp * a.healPct : a.heal ?? 0);
      e.hp = Math.min(e.maxHp, e.hp + amt);
      if (a.cleanse) e.statuses = e.statuses.filter((st) => !['POISON', 'WEAK', 'VULNERABLE', 'STUN'].includes(st.id));
      log(s, 'WARN', `${etag(e)} >> [${name}] +${amt} HP${a.cleanse ? ' and shakes off debuffs' : ''}`, { fx: 'heal', target: e.uid, hp: [snapE(e)] });
      break;
    }
    case 'buff': {
      if (a.atkUp) e.buffs.atk = Math.min(a.atkCap ?? 99, e.buffs.atk + a.atkUp);
      if (a.defUp) {
        e.buffs.def += a.defUp;
        e.buffs.defStacks += 1;
      }
      if (a.cleanse) e.statuses = e.statuses.filter((st) => !['POISON', 'WEAK', 'VULNERABLE', 'STUN'].includes(st.id));
      log(s, 'WARN', `${etag(e)} >> [${name}] ${a.atkUp ? `ATK +${a.atkUp}` : ''}${a.defUp ? `DEF +${a.defUp}` : ''}${a.cleanse ? ' (cleansed)' : ''}`, {
        fx: 'status',
        target: e.uid,
      });
      break;
    }
    case 'evade':
      e.evading = 2;
      log(s, 'WARN', `${etag(e)} >> [${name}] melts into the shadows (50% dodge next turn)`, { fx: 'status', target: e.uid });
      break;
    case 'lifeshare': {
      const t = e.twin ? enemyByUid(s, e.twin) : undefined;
      if (t && t.alive) {
        const hp = Math.max(e.hp, t.hp);
        e.hp = Math.min(e.maxHp, hp);
        t.hp = Math.min(t.maxHp, hp);
        log(s, 'WARN', `${etag(e)} >> [${name}] both gargoyles now have ${hp} HP`, { fx: 'heal', target: e.uid, hp: [snapE(e), snapE(t)] });
      }
      break;
    }
    case 'ward': {
      const amt = Math.round(e.maxHp * (a.shieldPct ?? 0.1));
      e.shield = (e.shield ?? 0) + amt;
      if (a.status) addStatus(s, e.statuses, a.status.id, a.status.turns, { fresh: true });
      log(s, 'WARN', `${etag(e)} >> [${name}] [SHIELD +${amt}]${a.status ? ` and <${a.status.id}> (${a.status.turns}t)` : ''}`, { fx: 'shield', target: e.uid });
      break;
    }
    case 'charge': {
      const n = partySize(s);
      const rel = a.release ?? BERSERK_RELEASE;
      const need = n <= 1 ? rel.needSolo : Math.round(rel.need * hpScale(n));
      e.charge = { turns: 2, dmg: 0, need, act: a.id };
      log(s, 'ERROR', `${etag(e)} >> [${name}] starts charging! Deal ${need} damage in 2 turns to interrupt!`, { fx: 'boss', target: e.uid });
      break;
    }
    case 'ritual': {
      const need = isSolo(s) ? 2 : alivePlayers(s).length;
      e.ritual = { turns: 3, need, users: [], uses: 0 };
      log(s, 'ERROR', `>>> ${etag(e)} begins the DOOM RITUAL! 3 turns until total annihilation! <<<`, { fx: 'boss', target: e.uid });
      log(s, 'WARN', isSolo(s) ? 'Use 2 skills to break the ritual.' : `Every hero must use a skill once (0/${need}).`);
      break;
    }
    case 'drain': {
      const [p] = retarget(s, it.targets);
      if (!p) break;
      p.statuses = p.statuses.filter((st) => st.id !== 'THORNS' && st.id !== 'BLESSED');
      p.shield = 0;
      log(s, 'ERROR', `${etag(e)} >> [${name}] ──>>> ${tag(p)} buffs and shields are stripped!`, { fx: 'status', target: p.id, hp: [snapP(p)] });
      applyEnemyStatus(s, p, 'POISON', a.status?.turns ?? 3, a.status?.stacks ?? 2);
      break;
    }
  }
  setUsed(e, a);
}

function setUsed(e: EnemyState, a: MonsterAction): void {
  if (a.cooldown) e.cooldowns[a.id] = a.cooldown + 1;
  if (a.once) e.used.push(a.id);
}

// ---------------------------------------------------------------- turn resolution

export interface CombatOutcome {
  ended: boolean;
  victory: boolean;
}

export function resolveCombatTurn(s: RunState, actions: Record<string, CombatAction>): CombatOutcome {
  const rng = stream(s.seed, 'combat', s.nodeId ?? '', s.turn);
  for (const p of s.players) {
    p.flags.dmgTakenThisTurn = 0;
    p.flags.acted = null;
  }
  const order = alivePlayers(s)
    .map((p) => ({ p, a: actions[p.id] ?? ({ type: 'def' } as CombatAction) }))
    .sort((x, y) => {
      const px = isPriority(x.p, x.a) ? 1 : 0;
      const py = isPriority(y.p, y.a) ? 1 : 0;
      if (px !== py) return py - px;
      return y.p.spd - x.p.spd || x.p.slot - y.p.slot;
    });
  for (const { p, a } of order) {
    if (aliveEnemies(s).length === 0) break;
    doPlayerAction(s, p, a, rng);
  }
  if (aliveEnemies(s).length > 0) {
    const enemies = [...aliveEnemies(s)].sort((a, b) => b.spd - a.spd);
    for (const e of enemies) {
      if (!e.alive) continue;
      const st = hasStatus(e.statuses, 'STUN');
      if (st) {
        log(s, 'INFO', `${etag(e)} is stunned and does nothing.`, { target: e.uid });
        continue;
      }
      if (e.intent) doEnemyAction(s, e, e.intent, rng);
      if (e.secondary && e.alive) doEnemyAction(s, e, e.secondary, rng);
      if (alivePlayers(s).length === 0) break;
    }
  }
  endOfTurn(s, rng);
  const victory = aliveEnemies(s).length === 0;
  const wiped = alivePlayers(s).length === 0;
  if (victory || wiped) return { ended: true, victory };
  s.turn += 1;
  rollIntents(s);
  return { ended: false, victory: false };
}

function endOfTurn(s: RunState, rng: Rng): void {
  s.totalTurns += 1;
  for (const p of s.players) {
    if (!p.alive) continue;
    s.stats[p.id].turnsAlive += 1;
    const poison = hasStatus(p.statuses, 'POISON');
    if (poison && !poison.fresh) {
      const d = Math.min(p.hp, 3 * poison.stacks);
      p.hp -= d;
      log(s, 'ERROR', `${tag(p)} <POISON x${poison.stacks}> -${d} HP`, { fx: 'status', target: p.id, hp: [snapP(p)] });
      poison.stacks = Math.min(5, poison.stacks + 1);
      checkPlayerHp(s, p);
      if (!p.alive) continue;
    }
    if (p.relics.includes('ring_regen') && p.hp < p.maxHp) {
      p.hp = Math.min(p.maxHp, p.hp + 3);
    }
    const soft = hasStatus(p.statuses, 'STUN')?.soft;
    let regen = p.mpRegen + (p.flags.acted === 'atk' || p.flags.acted === 'def' ? 1 : 0) - (soft ? 1 : 0);
    if (p.flags.acted === null) regen = p.mpRegen;
    p.mp = Math.min(10, p.mp + Math.max(0, regen));
    p.cooldowns = p.cooldowns.map((c) => Math.max(0, c - 1));
    tickStatuses(p.statuses);
    if (p.flags.tauntTurns > 0) p.flags.tauntTurns -= 1;
    if (p.flags.guardTurns > 0) p.flags.guardTurns -= 1;
    if (p.flags.execDebuff > 0) p.flags.execDebuff -= 1;
    if (p.flags.lastHitTurn < s.turn) p.flags.comboStacks = 0;
    p.flags.ironWall = false;
    p.flags.defending = false;
    p.flags.invulnerable = false;
    p.flags.dmgTakenLastTurn = p.flags.dmgTakenThisTurn;
  }
  for (const e of s.enemies) {
    if (!e.alive) continue;
    const poison = hasStatus(e.statuses, 'POISON');
    if (poison) {
      const d = Math.min(e.hp, 3 * poison.stacks);
      e.hp -= d;
      if (poison.src && s.combatStats[poison.src]) {
        s.combatStats[poison.src].dmg += d;
        s.stats[poison.src].dmg += d;
      }
      log(s, 'INFO', `${etag(e)} <POISON x${poison.stacks}> -${d} HP`, { fx: 'status', target: e.uid, hp: [snapE(e)] });
      poison.stacks = Math.min(5, poison.stacks + 1);
      if (e.hp <= 0) {
        const killer = poison.src ? playerById(s, poison.src) ?? null : null;
        killEnemy(s, e, killer, rng);
        if (!e.alive) continue;
      }
    }
    for (const k of Object.keys(e.cooldowns)) e.cooldowns[k] = Math.max(0, e.cooldowns[k] - 1);
    tickStatuses(e.statuses);
    if (e.evading > 0) e.evading -= 1;
    if (e.scouted > 0) e.scouted -= 1;
    if (e.intent) {
      e.lastAction = e.intent.actionId;
      const a = MONSTERS[e.kind].actions.find((x) => x.id === e.intent!.actionId);
      e.lastHeavy = !!a?.heavy;
    }
    if (e.kind === 'death_knight' && !e.enraged && e.hp <= e.maxHp / 2) {
      e.enraged = true;
      log(s, 'ERROR', `${etag(e)} enters PHASE 2! Its runes burn black. [Cursed Execution unlocked]`, { fx: 'boss', target: e.uid });
    }
    if (e.kind === 'stone_golem' && !e.enraged && e.hp <= e.maxHp / 2) {
      e.enraged = true;
      e.def = 0;
      e.buffs.def = 0;
      e.atk += 6;
      log(s, 'ERROR', `${etag(e)} CRACKS OPEN! [Crumbling Rage] DEF 0, ATK +6`, { fx: 'boss', target: e.uid });
    }
  }
  // Gargoyle revival: a fallen twin rises if its partner survives the next turn.
  for (const e of s.enemies) {
    if (e.alive || !e.twin || e.revived || e.deadAtTurn === null) continue;
    const t = enemyByUid(s, e.twin);
    if (t && t.alive && s.turn >= e.deadAtTurn + 1) {
      e.alive = true;
      e.revived = true;
      e.hp = Math.round(e.maxHp * 0.5);
      e.deadAtTurn = null;
      log(s, 'ERROR', `${etag(e)} rises again at ${e.hp} HP!`, { fx: 'boss', target: e.uid, hp: [snapE(e)] });
    }
  }
}

function tickStatuses(list: PlayerState['statuses']): void {
  for (let i = list.length - 1; i >= 0; i--) {
    const st = list[i];
    if (st.fresh) {
      st.fresh = false;
      continue;
    }
    if (st.id === 'BLESSED') continue;
    st.turns -= 1;
    if (st.turns <= 0) list.splice(i, 1);
  }
}
