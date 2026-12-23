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
  NORMAL: { hp: 1, atk: 1, heal: 1, campfire: 0.4, shopMul: 1, eliteBonus: 0, mutationChance: 0, hiddenIntent: false, exactEstimate: false, retry: false, turnLimit: null, idle: null },
  HARD: { hp: 1.2, atk: 1.15, heal: 0.9, campfire: 0.4, shopMul: 1, eliteBonus: 10, mutationChance: 0.2, hiddenIntent: false, exactEstimate: false, retry: false, turnLimit: null, idle: null },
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

export function enemyHpMul(n: number, diff: Difficulty, classes: ClassId[]): number {
  let m = hpScale(n) * DIFFICULTIES[diff].hp;
  if (partyMods(classes).noDealer) m *= 0.78;
  return m;
}
export function enemyAtkMul(n: number, diff: Difficulty): number {
  return atkScale(n) * DIFFICULTIES[diff].atk;
}
export function zoneHpMul(zone: number): number {
  return 1 + 0.45 * (zone - 1);
}
export function zoneAtkMul(zone: number): number {
  return 1 + 0.3 * (zone - 1);
}
/** Extra boss HP multiplier in solo play (bosses are long fights for one hero). */
export const SOLO_BOSS_HP = 0.75;
/** Solo: HP restored after every won fight (fraction of max HP). */
export const SOLO_VICTORY_HEAL = 0.08;
/** In-floor campfire room heals this fraction of the difficulty's campfire value. */
export const ROOM_CAMPFIRE_MUL = 0.75;
/** From this fight turn on, enemies grow stronger every turn (prevents endless stalls). */
export const FATIGUE_TURN = 18;
/** Solo heroes act once per turn, so their fights run longer before fatigue kicks in. */
export const FATIGUE_TURN_SOLO = 22;
export const FATIGUE_ATK = 0.1;
