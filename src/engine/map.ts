import { stream } from './rng';
import type { MapNode, NodeType, ZoneMap } from './types';

type RoomType = Exclude<NodeType, 'boss'>;

const WEIGHTS: Record<number, Record<RoomType, number>> = {
  0: { combat: 70, elite: 0, trap: 10, shop: 0, event: 20, campfire: 0 },
  1: { combat: 45, elite: 12, trap: 15, shop: 10, event: 18, campfire: 0 },
  2: { combat: 38, elite: 22, trap: 10, shop: 10, event: 12, campfire: 8 },
  3: { combat: 36, elite: 20, trap: 10, shop: 12, event: 12, campfire: 10 },
};

export function generateZone(seed: number, zone: number, eliteBonus = 0): ZoneMap {
  const rng = stream(seed, 'map', zone);
  const depthCount = rng.int(4, 5);
  const depths: MapNode[][] = [];
  for (let d = 0; d < depthCount; d++) {
    // Mostly three rooms wide so the routes actually branch and cross.
    const width = d === 0 ? (rng.chance(0.5) ? 3 : 2) : rng.chance(0.65) ? 3 : 2;
    const w = WEIGHTS[Math.min(d, 3)];
    const row: MapNode[] = [];
    for (let i = 0; i < width; i++) {
      const types = Object.keys(w) as RoomType[];
      const type = rng.weighted(types, (t) => w[t] + (t === 'elite' && w[t] > 0 ? eliteBonus : 0))!;
      row.push({ id: `z${zone}d${d}n${i}`, depth: d, idx: i, type, next: [] });
    }
    depths.push(row);
  }

  // Constraint: no elites on two consecutive depths.
  for (let d = 1; d < depthCount; d++) {
    if (depths[d - 1].some((n) => n.type === 'elite')) {
      for (const n of depths[d]) if (n.type === 'elite') n.type = 'combat';
    }
  }
  // Constraint: at most one campfire room per floor.
  let fires = 0;
  for (const row of depths)
    for (const n of row) {
      if (n.type !== 'campfire') continue;
      fires += 1;
      if (fires > 1) n.type = 'combat';
    }
  // Constraint: at least one shop per zone (not on depth 0).
  if (!depths.some((row) => row.some((n) => n.type === 'shop'))) {
    const d = rng.int(1, depthCount - 1);
    const row = depths[d];
    const cand = row.find((n) => n.type !== 'elite' && n.type !== 'campfire') ?? row[0];
    cand.type = 'shop';
  }
  // Constraint: the depth before the boss offers a breather (shop, event or campfire).
  const last = depths[depthCount - 1];
  if (!last.some((n) => n.type === 'shop' || n.type === 'event' || n.type === 'campfire')) {
    last[last.length - 1].type = 'event';
  }
  // Constraint: depth 0 always has at least one plain combat.
  if (!depths[0].some((n) => n.type === 'combat')) depths[0][0].type = 'combat';

  // Edges: connect to "adjacent" nodes on the next depth, plus an occasional diagonal
  // so that two-wide rows do not turn into two parallel corridors.
  for (let d = 0; d < depthCount - 1; d++) {
    const a = depths[d];
    const b = depths[d + 1];
    for (const n of a) {
      const pa = a.length === 1 ? 0.5 : n.idx / (a.length - 1);
      const next = b.filter((m) => {
        const pb = b.length === 1 ? 0.5 : m.idx / (b.length - 1);
        return Math.abs(pa - pb) <= 0.5 + 1e-9;
      });
      if (next.length === 1 && rng.chance(0.5)) {
        const j = next[0].idx + (next[0].idx === 0 ? 1 : -1);
        if (b[j]) next.push(b[j]);
      }
      n.next = next.sort((x, y) => x.idx - y.idx).map((m) => m.id);
    }
  }
  const boss: MapNode = { id: `z${zone}boss`, depth: depthCount, idx: 0, type: 'boss', next: [] };
  for (const n of last) n.next = [boss.id];
  return { zone, depths, boss };
}

export function findNode(map: ZoneMap, id: string): MapNode | undefined {
  if (map.boss.id === id) return map.boss;
  for (const row of map.depths) for (const n of row) if (n.id === id) return n;
  return undefined;
}