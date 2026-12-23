import { CLASSES } from './data/classes';
import { CONSUMABLES, CONSUMABLE_IDS, GEAR, MAX_ITEMS, RARITY_PRICE, RELICS, type Rarity } from './data/items';
import { stream, type Rng } from './rng';
import { DIFFICULTIES, partyMods } from './scaling';
import type { NodeType, PlayerState, RunResult, RunState, ShopEntry, UpgradeOption } from './types';
import { log, tag } from './util';

// ---------------------------------------------------------------- equipment

export function applyGear(p: PlayerState, id: string): void {
  const g = GEAR[id];
  if (!g) return;
  p.gear.push(id);
  if (g.hp) {
    p.maxHp += g.hp;
    p.hp = Math.max(1, p.hp + g.hp);
  }
  if (g.atk) p.atk += g.atk;
  if (g.def) p.def += g.def;
  if (g.spd) p.spd += g.spd;
  if (g.mpRegen) p.mpRegen += g.mpRegen;
  if (g.crit) p.crit += g.crit;
}

export function applyRelic(p: PlayerState, id: string): void {
  const r = RELICS[id];
  if (!r) return;
  p.relics.push(id);
  if (r.hp) {
    p.maxHp = Math.max(10, p.maxHp + r.hp);
    p.hp = Math.min(p.maxHp, Math.max(1, p.hp + r.hp));
  }
  if (r.mpRegen) p.mpRegen += r.mpRegen;
  if (r.crit) p.crit += r.crit;
}

export function addItem(p: PlayerState, id: string): boolean {
  if (p.items.length >= MAX_ITEMS) return false;
  p.items.push(id);
  return true;
}

function rollRarity(rng: Rng, min: Rarity): Rarity {
  const r = rng.next();
  const base: Rarity = r < 0.05 ? 'legendary' : r < 0.3 ? 'rare' : 'common';
  const rank = { common: 0, rare: 1, legendary: 2 };
  return rank[base] >= rank[min] ? base : min;
}

export function pickEquipment(rng: Rng, p: PlayerState, kind: 'gear' | 'relic', rarity: Rarity, exclude: string[]): string | null {
  const table = kind === 'gear' ? GEAR : RELICS;
  const owned = kind === 'gear' ? p.gear : p.relics;
  for (const r of [rarity, 'rare', 'common'] as Rarity[]) {
    const ids = Object.values(table)
      .filter((x) => x.rarity === r && !owned.includes(x.id) && !exclude.includes(x.id))
      .map((x) => x.id);
    if (ids.length) return rng.pick(ids);
  }
  return null;
}

function equipOption(kind: 'gear' | 'relic', id: string): UpgradeOption {
  const d = kind === 'gear' ? GEAR[id] : RELICS[id];
  return { kind, id, rarity: d.rarity, name: d.name, desc: d.desc };
}

export function generateUpgrades(s: RunState, p: PlayerState, nodeType: NodeType, salt: number): UpgradeOption[] {
  const rng = stream(s.seed, 'upgrade', p.id, s.nodeId ?? '', salt);
  const min: Rarity = nodeType === 'elite' || nodeType === 'boss' ? 'rare' : 'common';
  const opts: UpgradeOption[] = [];
  const used: string[] = [];
  let guard = 0;
  while (opts.length < 3 && guard++ < 30) {
    const kind = rng.weighted(['gear', 'relic', 'skill', 'potion'] as const, (k) => ({ gear: 35, relic: 25, skill: 30, potion: 10 })[k])!;
    let rarity = rollRarity(rng, min);
    if (nodeType === 'boss' && opts.length === 0) rarity = 'legendary';
    if (kind === 'gear' || kind === 'relic') {
      const id = pickEquipment(rng, p, kind, rarity, used);
      if (!id) continue;
      used.push(id);
      opts.push(equipOption(kind, id));
    } else if (kind === 'skill') {
      const slot = rng.int(1, 4);
      const key = `skill${slot}`;
      if (used.includes(key)) continue;
      used.push(key);
      const sk = CLASSES[p.cls].skills[slot - 1];
      const lv = p.skillLv[slot - 1];
      const what = sk.upgrade === 'power' ? '+25% power' : sk.upgrade === 'cooldown' ? '-1 cooldown' : '-1 MP cost';
      opts.push({ kind: 'skill', id: String(slot), rarity: 'common', name: `${sk.name} +${lv + 1}`, desc: `s${slot}: ${what}` });
    } else {
      if (used.includes('potion')) continue;
      used.push('potion');
      const a = rng.pick(CONSUMABLE_IDS);
      const b = rng.pick(CONSUMABLE_IDS);
      opts.push({ kind: 'potion', id: `${a},${b}`, rarity: 'common', name: 'Potion Pack', desc: `${CONSUMABLES[a].name} + ${CONSUMABLES[b].name}` });
    }
  }
  return opts;
}

export function applyUpgrade(s: RunState, p: PlayerState, o: UpgradeOption): void {
  if (o.kind === 'gear') applyGear(p, o.id);
  else if (o.kind === 'relic') applyRelic(p, o.id);
  else if (o.kind === 'skill') {
    const slot = Number(o.id);
    const sk = CLASSES[p.cls].skills[slot - 1];
    const lv = p.skillLv[slot - 1];
    if (sk.upgrade === 'cooldown' && sk.cd - lv <= 0) {
      // Fully upgraded cooldown: give power instead.
      p.atk += 1;
    }
    if (sk.upgrade === 'mp' && sk.mp - lv <= 0) p.atk += 1;
    p.skillLv[slot - 1] += 1;
  } else {
    for (const id of o.id.split(',')) {
      if (!addItem(p, id)) log(s, 'INFO', `${tag(p)} bag is full: ${CONSUMABLES[id].name} discarded`);
    }
  }
  log(s, 'OK', `${tag(p)} acquired [${o.name}] (${o.desc})`);
}

// ---------------------------------------------------------------- shop

export function shopPrice(s: RunState, kind: ShopEntry['kind'], id: string): number {
  const d = DIFFICULTIES[s.settings.difficulty];
  let price = kind === 'item' ? CONSUMABLES[id].price : RARITY_PRICE[(kind === 'gear' ? GEAR[id] : RELICS[id]).rarity];
  if (kind === 'item' && id === 'health_potion' && partyMods(s.players.filter((p) => !p.left).map((p) => p.cls)).noHealer) price *= 0.7;
  return Math.round(price * d.shopMul);
}

export function generateShop(s: RunState, p: PlayerState): ShopEntry[] {
  const rng = stream(s.seed, 'shop', s.nodeId ?? '', p.id);
  const items = rng.shuffle([...CONSUMABLE_IDS]).slice(0, 3);
  const out: ShopEntry[] = items.map((id) => ({ kind: 'item', id, name: CONSUMABLES[id].name, desc: CONSUMABLES[id].desc, price: shopPrice(s, 'item', id) }));
  const used: string[] = [];
  for (let i = 0; i < 2; i++) {
    const kind = rng.chance(0.5) ? 'gear' : 'relic';
    const rarity: Rarity = rng.chance(0.25) ? 'rare' : 'common';
    const id = pickEquipment(rng, p, kind, rarity, used);
    if (!id) continue;
    used.push(id);
    const d = kind === 'gear' ? GEAR[id] : RELICS[id];
    out.push({ kind, id, name: d.name, desc: d.desc, price: shopPrice(s, kind, id) });
  }
  return out;
}

// ---------------------------------------------------------------- fight rewards (contribution based)

export function contribution(s: RunState, pid: string): number {
  const c = s.combatStats[pid];
  return c ? c.dmg + c.tank + c.sup : 0;
}

export function rankContribution(s: RunState): string[] {
  const rng = stream(s.seed, 'loot-tie', s.nodeId ?? '');
  const rolls = new Map(s.players.map((p) => [p.id, rng.int(1, 100)]));
  return s.players
    .filter((p) => !p.left)
    .sort((a, b) => contribution(s, b.id) - contribution(s, a.id) || rolls.get(b.id)! - rolls.get(a.id)!)
    .map((p) => p.id);
}

export const RANK_BONUS = [0.3, 0.15, 0.05, 0];

export function distributeFightRewards(s: RunState, nodeType: NodeType): void {
  const rng = stream(s.seed, 'loot', s.nodeId ?? '');
  const ranking = rankContribution(s);
  const base = nodeType === 'boss' ? 150 : nodeType === 'elite' ? rng.int(60, 80) : rng.int(25, 35);
  const gold: Record<string, number> = {};
  const parts: string[] = [];
  ranking.forEach((pid, i) => {
    const p = s.players.find((x) => x.id === pid)!;
    let g = base * (1 + RANK_BONUS[i]);
    if (p.relics.includes('golden_idol')) g *= 1.25;
    gold[pid] = Math.round(g);
    p.gold += gold[pid];
    parts.push(`#${i + 1} ${tag(p)} (${contribution(s, pid)})`);
  });
  const multi = s.players.filter((p) => !p.left).length > 1;
  if (multi) log(s, 'OK', `Fight contribution: ${parts.join(' / ')}`);
  log(s, 'OK', `Gold: ${ranking.map((pid) => `${tag(s.players.find((x) => x.id === pid)!)} +${gold[pid]}G`).join('  ')}`);

  // Elite/boss loot goes to the top contributors.
  const drops: Rarity[] = nodeType === 'boss' ? ['legendary', 'rare'] : nodeType === 'elite' ? ['rare'] : [];
  drops.forEach((rarity, i) => {
    const pid = ranking[i];
    if (!pid) return;
    if (i > 0 && !multi) return;
    const p = s.players.find((x) => x.id === pid)!;
    const kind = rng.chance(0.5) ? 'gear' : 'relic';
    const id = pickEquipment(rng, p, kind, rarity, []);
    if (!id) return;
    if (kind === 'gear') applyGear(p, id);
    else applyRelic(p, id);
    const d = kind === 'gear' ? GEAR[id] : RELICS[id];
    log(s, 'OK', `Loot [${d.name}] (${d.rarity}) -> ${tag(p)}${multi ? ` (contribution #${i + 1})` : ''}: ${d.desc}`, { fx: 'victory' });
  });
  s.lastFight = { gold, ranking };
}

// ---------------------------------------------------------------- end of run titles

export function computeTitles(s: RunState): RunResult['titles'] {
  const ps = s.players;
  const st = s.stats;
  const surv = (id: string) => st[id].turnsAlive * 5 - st[id].deaths * 50;
  const best = (f: (id: string) => number) => [...ps].sort((a, b) => f(b.id) - f(a.id) || a.slot - b.slot)[0].id;
  const norm = (f: (id: string) => number) => {
    const max = Math.max(1, ...ps.map((p) => f(p.id)));
    return (id: string) => f(id) / max;
  };
  const nd = norm((id) => st[id].dmg);
  const nt = norm((id) => st[id].tank);
  const ns = norm((id) => st[id].sup);
  const nv = norm((id) => Math.max(0, surv(id)));
  const titles: RunResult['titles'] = [
    { title: 'MVP - Hero of the Dungeon', playerId: best((id) => nd(id) + nt(id) + ns(id) + nv(id)) },
    { title: 'Top Damage', playerId: best((id) => st[id].dmg) },
    { title: 'Iron Guardian', playerId: best((id) => st[id].tank) },
    { title: 'Life Saver', playerId: best((id) => st[id].sup) },
    { title: 'Last One Standing', playerId: best(surv) },
  ];
  if (ps.length > 1) {
    const avg = (id: string) => (st[id].respCount ? st[id].respMs / st[id].respCount : 0);
    titles.push({ title: 'Slowpoke', playerId: best(avg) });
  }
  return titles;
}
