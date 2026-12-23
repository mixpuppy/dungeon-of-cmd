import type { ClassId } from '../types';

export type TargetKind = 'enemy' | 'ally' | 'none';
export type SkillUpgrade = 'power' | 'cooldown' | 'mp';

export interface SkillDef {
  name: string;
  mp: number;
  cd: number;
  target: TargetKind;
  priority: boolean;
  power?: number;
  upgrade: SkillUpgrade;
  desc: string;
}

export interface ClassDef {
  id: ClassId;
  name: string;
  role: string;
  hp: number;
  atk: number;
  def: number;
  spd: number;
  mpRegen: number;
  passive: { name: string; desc: string };
  skills: SkillDef[];
}

export const CLASSES: Record<ClassId, ClassDef> = {
  tank: {
    id: 'tank',
    name: 'Tank',
    role: 'Guardian of the front line',
    hp: 110,
    atk: 17,
    def: 30,
    spd: 8,
    mpRegen: 3,
    passive: { name: 'Unbreakable', desc: 'First time HP drops to 50% or less each fight: gain 25 shield.' },
    skills: [
      { name: 'Taunt', mp: 3, cd: 2, target: 'none', priority: true, upgrade: 'mp', desc: 'Draw all single-target attacks this turn and next. DEF +20.' },
      { name: 'Aegis', mp: 4, cd: 3, target: 'ally', priority: true, upgrade: 'power', desc: 'Give an ally a 30 shield. Breaking it WEAKENS the attacker.' },
      { name: 'Iron Wall', mp: 5, cd: 4, target: 'none', priority: true, upgrade: 'cooldown', desc: 'Party takes -50% damage from area attacks this turn.' },
      { name: 'Counter', mp: 2, cd: 1, target: 'enemy', priority: false, power: 1.2, upgrade: 'power', desc: '1.2x hit + 30% of damage you took last turn.' },
    ],
  },
  dealer: {
    id: 'dealer',
    name: 'Dealer',
    role: 'Heavy hitter',
    hp: 75,
    atk: 18,
    def: 10,
    spd: 12,
    mpRegen: 3,
    passive: { name: 'Combo', desc: 'Hitting the same enemy on consecutive turns: +10% damage per hit (max +30%).' },
    skills: [
      { name: 'Power Strike', mp: 3, cd: 0, target: 'enemy', priority: false, power: 1.6, upgrade: 'power', desc: '1.6x single-target hit.' },
      { name: 'Whirlwind', mp: 5, cd: 2, target: 'none', priority: false, power: 0.9, upgrade: 'power', desc: '0.9x hit on all enemies.' },
      { name: 'Focus', mp: 2, cd: 3, target: 'none', priority: false, upgrade: 'cooldown', desc: 'Next skill: +60% power and -1 MP cost.' },
      { name: 'Execute', mp: 7, cd: 4, target: 'enemy', priority: false, power: 2.8, upgrade: 'mp', desc: '2.8x single-target hit. Your DEF -10 for 1 turn.' },
    ],
  },
  healer: {
    id: 'healer',
    name: 'Healer',
    role: 'Keeps the party alive',
    hp: 85,
    atk: 17,
    def: 15,
    spd: 10,
    mpRegen: 4,
    passive: { name: 'Miracle', desc: 'Once per fight, a fallen ally (or you) revives at 20% HP. Your MP drops to 0.' },
    skills: [
      { name: 'Heal', mp: 3, cd: 0, target: 'ally', priority: false, upgrade: 'power', desc: 'Restore 16 + 10% max HP.' },
      { name: 'Mass Heal', mp: 6, cd: 3, target: 'none', priority: false, upgrade: 'cooldown', desc: 'Party +12 HP and -15% damage taken for 2 turns.' },
      { name: 'Bless', mp: 3, cd: 2, target: 'ally', priority: false, upgrade: 'mp', desc: 'BLESSED: next action costs 0 MP and is 25% stronger.' },
      { name: 'Purify', mp: 2, cd: 2, target: 'ally', priority: false, upgrade: 'power', desc: 'Remove the oldest harmful status and restore 8 HP.' },
    ],
  },
  debuffer: {
    id: 'debuffer',
    name: 'Debuffer',
    role: 'Exploits every weakness',
    hp: 95,
    atk: 17,
    def: 14,
    spd: 14,
    mpRegen: 3,
    passive: { name: 'Weak Spot', desc: '+15% crit chance against enemies with any status.' },
    skills: [
      { name: 'Mark', mp: 2, cd: 0, target: 'enemy', priority: false, power: 1.2, upgrade: 'power', desc: '1.2x hit + VULNERABLE 2 turns (+25% damage taken).' },
      { name: 'Poison Mist', mp: 4, cd: 2, target: 'none', priority: false, power: 0.6, upgrade: 'power', desc: '0.6x hit on all enemies, 50% chance each of POISON or WEAK.' },
      { name: 'Stun Strike', mp: 5, cd: 4, target: 'enemy', priority: false, power: 0.6, upgrade: 'cooldown', desc: 'Cancel the target\'s next action and STUN it. Bosses: -50% damage instead.' },
      { name: 'Scout', mp: 3, cd: 3, target: 'enemy', priority: false, upgrade: 'mp', desc: 'Reveal the target\'s next 2 actions. +30% crit against it for 2 turns.' },
    ],
  },
};

export const CLASS_IDS: ClassId[] = ['tank', 'dealer', 'healer', 'debuffer'];

export function skillCost(base: SkillDef, lv: number): number {
  return Math.max(0, base.mp - (base.upgrade === 'mp' ? lv : 0));
}
export function skillCooldown(base: SkillDef, lv: number): number {
  return Math.max(0, base.cd - (base.upgrade === 'cooldown' ? lv : 0));
}
export function skillPowerMul(base: SkillDef, lv: number): number {
  return 1 + (base.upgrade === 'power' ? 0.25 * lv : 0);
}
