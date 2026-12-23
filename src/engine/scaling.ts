import type { ClassId, Difficulty } from './types';

export interface DifficultyDef {
  hp: number;
  atk: number;
  heal: number;
  campfire: number;
  shopMul: number;
  eliteBonus: number;
  mutationChance: number;
  hiddenIntent: boolean;
  exactEstimate: boolean;
  retry: boolean;
  turnLimit: number | null;
  idle: 'def' | 'auto' | null; // forced idle action
}

export const DIFFICULTIES: Record<Difficulty, DifficultyDef> = {
  EASY: { hp: 0.75, atk: 0.8, heal: 1.25, campfire: 0.4, shopMul: 1, eliteBonus: 0, mutationChance: 0, hiddenIntent: false, exactEstimate: true, retry: true, turnLimit: null, idle: 'auto' },
  NORMAL: { hp: 1, atk: 1, heal: 1, campfire: 0.35, shopMul: 1, eliteBonus: 0, mutationChance: 0, hiddenIntent: false, exactEstimate: false, retry: false, turnLimit: null, idle: null },
  HARD: { hp: 1.05, atk: 1.03, heal: 0.95, campfire: 0.35, shopMul: 1, eliteBonus: 6, mutationChance: 0.15, hiddenIntent: false, exactEstimate: false, retry: false, turnLimit: null, idle: null },
  NIGHTMARE: { hp: 1.4, atk: 1.3, heal: 0.8, campfire: 0.25, shopMul: 1.25, eliteBonus: 10, mutationChance: 0.2, hiddenIntent: true, exactEstimate: false, retry: false, turnLimit: 120, idle: 'def' },
};

/** Enemy HP multiplier by party size (2 players = 1.00). */
export function hpScale(n: number): number {
  return n <= 1 ? 0.72 : 1 + 0.45 * (n - 2);
}
export function atkScale(n: number): number {
  return n <= 1 ? 0.92 : 1 + 0.08 * (n - 2);
}
export function budgetScale(n: number): number {
  return n <= 1 ? 0.78 : 1 + 0.3 * (n - 2);
}
export function aoeScale(n: number): number {
  return n <= 1 ? 1 : 1 - 0.05 * (n - 2);
}
/** Number of distinct targets for multi-target attacks. */
export function multiTargets(n: number, base: number): number {
  if (n <= 1) return 1;
  return Math.max(1, Math.min(n - 1, base + Math.floor((n - 2) / 2)));
}
/** Boss secondary action happens every k turns. */
export function bossSecondaryEvery(n: number): number {
  return n <= 1 ? 3 : n === 2 ? 2 : 1;
}

export interface PartyMods {
  noDealer: boolean;
  noHealer: boolean;
  noTank: boolean;
}
export function partyMods(classes: ClassId[]): PartyMods {
  return {
    noDealer: !classes.includes('dealer'),
    noHealer: !classes.includes('healer'),
    noTank: !classes.includes('tank'),
  };
}

/** No dealer and no debuffer: the party has little damage output. */
export function lowDamage(classes: ClassId[]): boolean {
  return !classes.includes('dealer') && !classes.includes('debuffer');
}

/**
 * v0.8.1 balance ("clearable, but hard"): enemy HP multiplier for each class present
 * in a party of 2+. Healer sustain made healer pairs near-automatic clears, so a healer
 * raises enemy HP the most; the debuffer's low burst gets a small discount.
 */
export const PARTY_CLASS_HP: Record<ClassId, number> = { tank: 1.1, dealer: 1.13, healer: 1.54, debuffer: 0.9 };
/** Enemy ATK multiplier for each class present in a party of 2+ (pressure on healer parties). */
export const PARTY_CLASS_ATK: Record<ClassId, number> = { tank: 1, dealer: 1, healer: 1.2, debuffer: 1 };
/** Enemy HP multiplier by the solo hero's class. */
export const SOLO_CLASS_HP: Record<ClassId, number> = { tank: 1, dealer: 1.08, healer: 0.85, debuffer: 0.8 };
/** Parties of 3 and 4 stack several class multipliers; this re-bases them. */
export const PARTY_SIZE_HP: Record<number, number> = { 3: 0.5, 4: 0.66 };
/** Enemy HP when nobody can deal damage (no dealer, no debuffer: e.g. tank+healer). */
export const LOW_DAMAGE_HP = 0.49;
/** Enemy HP when the party has no dealer. */
export const NO_DEALER_HP = 0.78;

export function enemyHpMul(n: number, diff: Difficulty, classes: ClassId[]): number {
  let m = hpScale(n) * DIFFICULTIES[diff].hp;
  if (partyMods(classes).noDealer) m *= NO_DEALER_HP;
  if (n >= 2 && lowDamage(classes)) m *= LOW_DAMAGE_HP;
  for (const c of new Set(classes)) m *= n <= 1 ? SOLO_CLASS_HP[c] : PARTY_CLASS_HP[c];
  m *= PARTY_SIZE_HP[Math.min(n, 4)] ?? 1;
  return m;
}
export function enemyAtkMul(n: number, diff: Difficulty, classes: ClassId[] = []): number {
  let m = atkScale(n) * DIFFICULTIES[diff].atk;
  if (n >= 2) for (const c of new Set(classes)) m *= PARTY_CLASS_ATK[c];
  return m;
}
export function zoneHpMul(zone: number): number {
  return 1 + 0.6 * (zone - 1);
}
export function zoneAtkMul(zone: number): number {
  return 1 + 0.4 * (zone - 1);
}
/** Extra boss HP multiplier in solo play (bosses are long fights for one hero). */
export const SOLO_BOSS_HP = 0.75;
/** Solo: HP restored after every won fight (fraction of max HP). */
export const SOLO_VICTORY_HEAL = 0.06;
/** Resting at a shop restores this fraction of max HP. */
export const SHOP_REST_HEAL = 0.25;
/** In-floor campfire room heals this fraction of the difficulty's campfire value. */
export const ROOM_CAMPFIRE_MUL = 0.75;
/** From this fight turn on, enemies grow stronger every turn (prevents endless stalls). */
export const FATIGUE_TURN = 18;
/** Solo heroes act once per turn, so their fights run longer before fatigue kicks in. */
export const FATIGUE_TURN_SOLO = 22;
export const FATIGUE_ATK = 0.1;
/** Low-damage parties (no dealer, no debuffer) get this many extra turns before fatigue. */
export const FATIGUE_LOW_DAMAGE_BONUS = 10;
