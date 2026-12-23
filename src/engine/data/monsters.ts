import type { StatusId } from '../types';

export type TargetRule = 'lowest_hp' | 'random' | 'highest_atk';

export interface MonsterAction {
  id: string;
  name: string;
  weight: number;
  kind:
    | 'attack'
    | 'aoe'
    | 'group'
    | 'quake'
    | 'summon'
    | 'heal'
    | 'buff'
    | 'evade'
    | 'lifeshare'
    | 'charge'
    | 'ritual'
    | 'drain'
    | 'chain'
    | 'ward';
  power?: number;
  target?: TargetRule;
  hits?: number;
  chance?: number;
  heavy?: boolean;
  status?: { id: StatusId; turns: number; stacks?: number; count?: number };
  summon?: string;
  maxField?: number;
  healPct?: number;
  heal?: number;
  cleanse?: boolean;
  atkUp?: number;
  atkCap?: number;
  defUp?: number;
  defCap?: number;
  noRepeat?: boolean;
  cooldown?: number;
  hpBelow?: number; // percent
  once?: boolean;
  /** attack: the enemy heals this fraction of the damage dealt */
  drainPct?: number;
  /** ward: shield of this fraction of max HP */
  shieldPct?: number;
  /** charge: the blow released when the charge completes */
  release?: ChargeRelease;
}

export interface ChargeRelease {
  id: string;
  name: string;
  power: number;
  /** one target (lowest HP) instead of the whole party */
  single?: boolean;
  /** interrupt threshold: party of 2 base (scaled by party size) and solo */
  need: number;
  needSolo: number;
}

export interface MonsterDef {
  id: string;
  name: string;
  cost: number;
  hp: number;
  atk: number;
  def: number;
  spd: number;
  zones: number[];
  tier: 'normal' | 'minion' | 'elite' | 'boss';
  sprite: string[];
  actions: MonsterAction[];
  secondary?: MonsterAction[];
  /** statuses that never stick (bosses already shrug off STUN) */
  immune?: StatusId[];
}

/** The Orc Warlord's charge (also the default for older saved charges). */
export const BERSERK_RELEASE: ChargeRelease = { id: 'BERSERK_STRIKE', name: 'Berserk Strike', power: 2.5, need: 60, needSolo: 35 };
/** The Death Knight's phase-2 charge. */
export const CURSED_RELEASE: ChargeRelease = { id: 'CURSED_EXECUTION_STRIKE', name: 'Cursed Execution', power: 3.0, single: true, need: 70, needSolo: 30 };

export const MONSTERS: Record<string, MonsterDef> = {
  goblin_raider: {
    id: 'goblin_raider',
    name: 'Goblin Raider',
    cost: 2,
    hp: 38,
    atk: 9,
    def: 5,
    spd: 9,
    zones: [1, 2],
    tier: 'normal',
    sprite: ['  ,   ,  ', ' (o\\_/o) ', ' /|=V=|\\ ', '  /   \\  '],
    actions: [
      { id: 'SLASH', name: 'Slash', weight: 50, kind: 'attack', power: 1.0, target: 'lowest_hp' },
      { id: 'HEAVY_BLOW', name: 'Heavy Blow', weight: 30, kind: 'attack', power: 1.8, target: 'random', noRepeat: true, heavy: true },
      { id: 'SAND_THROW', name: 'Sand Throw', weight: 20, kind: 'attack', power: 0.3, target: 'highest_atk', status: { id: 'WEAK', turns: 2 }, cooldown: 3 },
    ],
  },
  skeleton: {
    id: 'skeleton',
    name: 'Skeleton',
    cost: 2,
    hp: 30,
    atk: 7,
    def: 8,
    spd: 6,
    zones: [1, 2, 3],
    tier: 'normal',
    sprite: ['  .---.  ', ' ( x x ) ', '  |=+=|  ', '  /| |\\  '],
    actions: [
      { id: 'BONE_SLASH', name: 'Bone Slash', weight: 60, kind: 'attack', power: 1.0, target: 'lowest_hp' },
      { id: 'RAISE_DEAD', name: 'Raise Dead', weight: 25, kind: 'summon', summon: 'skeleton_minion', maxField: 4, cooldown: 3 },
      { id: 'REASSEMBLE', name: 'Reassemble', weight: 15, kind: 'heal', heal: 10 },
    ],
  },
  skeleton_minion: {
    id: 'skeleton_minion',
    name: 'Skeleton',
    cost: 1,
    hp: 15,
    atk: 6,
    def: 4,
    spd: 5,
    zones: [],
    tier: 'minion',
    sprite: ['         ', '  (x x)  ', '  /|=|\\  ', '   / \\   '],
    actions: [{ id: 'BONE_SLASH', name: 'Bone Slash', weight: 100, kind: 'attack', power: 1.0, target: 'random' }],
  },
  giant_spider: {
    id: 'giant_spider',
    name: 'Giant Spider',
    cost: 3,
    hp: 55,
    atk: 8,
    def: 12,
    spd: 5,
    zones: [1, 2],
    tier: 'normal',
    sprite: [' /\\(oo)/\\ ', '//\\(  )/\\\\', ' \\/ \\/ \\/ ', '         '],
    actions: [
      { id: 'WEB_BIND', name: 'Web Bind', weight: 30, kind: 'attack', power: 1.0, target: 'random', hits: 2, status: { id: 'STUN', turns: 1 }, cooldown: 3 },
      { id: 'FANGS', name: 'Fangs', weight: 70, kind: 'attack', power: 1.2, target: 'lowest_hp' },
    ],
  },
  shadow_bat: {
    id: 'shadow_bat',
    name: 'Shadow Bat',
    cost: 3,
    hp: 42,
    atk: 12,
    def: 6,
    spd: 15,
    zones: [2, 3],
    tier: 'normal',
    sprite: ['/\\     /\\', '\\ \\(oo)/ /', ' \\_/\\/\\_/ ', '         '],
    actions: [
      { id: 'AMBUSH', name: 'Ambush', weight: 60, kind: 'attack', power: 2.2, target: 'random', chance: 0.5, heavy: true },
      { id: 'SHADOW_VEIL', name: 'Shadow Veil', weight: 40, kind: 'evade', noRepeat: true },
    ],
  },
  venom_slime: {
    id: 'venom_slime',
    name: 'Venom Slime',
    cost: 4,
    hp: 48,
    atk: 10,
    def: 8,
    spd: 11,
    zones: [2, 3],
    tier: 'normal',
    sprite: ['   ___   ', ' _(o o)_ ', '(  ~~~  )', ' `-----\' '],
    actions: [
      { id: 'ACID_SPRAY', name: 'Acid Spray', weight: 50, kind: 'aoe', power: 0.6 },
      { id: 'TOXIC_POOL', name: 'Toxic Pool', weight: 30, kind: 'aoe', power: 0, status: { id: 'POISON', turns: 3, stacks: 1 }, cooldown: 2 },
      { id: 'SWELL', name: 'Swell', weight: 20, kind: 'buff', atkUp: 5, atkCap: 15, cleanse: true },
    ],
  },
  stone_golem: {
    id: 'stone_golem',
    name: 'Stone Golem',
    cost: 8,
    hp: 160,
    atk: 14,
    def: 25,
    spd: 4,
    zones: [1, 2],
    tier: 'elite',
    sprite: ['  [=====]  ', ' [| o o |] ', '[=|  ^  |=]', '  |_| |_|  '],
    actions: [
      { id: 'ROCK_SMASH', name: 'Rock Smash', weight: 35, kind: 'attack', power: 2.0, target: 'random', heavy: true },
      { id: 'QUAKE', name: 'Quake', weight: 20, kind: 'quake', cooldown: 3 },
      { id: 'STONE_SKIN', name: 'Stone Skin', weight: 20, kind: 'buff', defUp: 10, defCap: 3 },
      { id: 'SHOCKWAVE', name: 'Shockwave', weight: 25, kind: 'aoe', power: 1.0 },
    ],
  },
  gargoyle: {
    id: 'gargoyle',
    name: 'Gargoyle',
    cost: 5,
    hp: 75,
    atk: 13,
    def: 10,
    spd: 13,
    zones: [2, 3],
    tier: 'elite',
    sprite: [' /\\_  _/\\ ', ' \\(@  @)/ ', '  /|\\/|\\  ', '  ^^  ^^  '],
    actions: [
      { id: 'CLAW', name: 'Claw', weight: 50, kind: 'attack', power: 1.2, target: 'lowest_hp' },
      { id: 'CROSS_DIVE', name: 'Cross Dive', weight: 30, kind: 'attack', power: 0.9, target: 'random', hits: 2 },
      { id: 'LIFE_SHARE', name: 'Life Share', weight: 20, kind: 'lifeshare', cooldown: 3 },
    ],
  },
  orc_warlord: {
    id: 'orc_warlord',
    name: 'Orc Warlord',
    cost: 0,
    hp: 320,
    atk: 15,
    def: 15,
    spd: 10,
    zones: [],
    tier: 'boss',
    sprite: ['   _/^^\\_   ', '  ( O  O )  ', ' /|  \\/  |\\ ', '<=|======|=>', '   /    \\   '],
    actions: [
      { id: 'AXE_CHOP', name: 'Axe Chop', weight: 40, kind: 'attack', power: 1.4, target: 'random', status: { id: 'VULNERABLE', turns: 2 } },
      { id: 'SPLIT_LINE', name: 'Split Line', weight: 25, kind: 'group', power: 2.0, cooldown: 3, heavy: true },
      { id: 'WAR_CRY', name: 'War Cry', weight: 15, kind: 'heal', healPct: 0.08, cleanse: true, cooldown: 4 },
      { id: 'EARTH_CLEAVE', name: 'Earth Cleave', weight: 20, kind: 'aoe', power: 0.8 },
      { id: 'BERSERK_CHARGE', name: 'Berserk Strike (charge)', weight: 35, kind: 'charge', power: 2.5, hpBelow: 50, cooldown: 5, release: BERSERK_RELEASE },
    ],
  },
  death_knight: {
    id: 'death_knight',
    name: 'Death Knight',
    cost: 0,
    hp: 540,
    atk: 17,
    def: 16,
    spd: 11,
    zones: [],
    tier: 'boss',
    immune: ['STUN'],
    sprite: ['   _[##]_   ', '  /|o  o|\  ', ' <=|\__/|=> ', '  /|####|\  ', '   /_/\_\   '],
    actions: [
      { id: 'RUNE_CLEAVE', name: 'Rune Cleave', weight: 35, kind: 'attack', power: 1.5, target: 'random', status: { id: 'VULNERABLE', turns: 2 } },
      { id: 'SOUL_SHIELD', name: 'Soul Shield', weight: 20, kind: 'ward', shieldPct: 0.1, status: { id: 'THORNS', turns: 2 }, cooldown: 3 },
      { id: 'GRAVE_NOVA', name: 'Grave Nova', weight: 25, kind: 'aoe', power: 0.9, status: { id: 'WEAK', turns: 1 }, cooldown: 3 },
      { id: 'DEATH_GRIP', name: 'Death Grip', weight: 25, kind: 'attack', power: 1.7, target: 'lowest_hp', drainPct: 0.3, noRepeat: true },
      { id: 'CURSED_EXECUTION', name: 'Cursed Execution (charge)', weight: 40, kind: 'charge', power: 3.0, hpBelow: 50, cooldown: 4, release: CURSED_RELEASE },
    ],
  },
  ancient_lich: {
    id: 'ancient_lich',
    name: 'Ancient Lich',
    cost: 0,
    hp: 520,
    atk: 18,
    def: 20,
    spd: 12,
    zones: [],
    tier: 'boss',
    sprite: ['    _____    ', '   / x x \\   ', '  |  ___  |  ', ' /|\\_____/|\\ ', '/_|_|###|_|_\\'],
    actions: [
      { id: 'DARK_CHAIN', name: 'Dark Chain', weight: 35, kind: 'chain', power: 1.5, target: 'random' },
      { id: 'CURSE_STORM', name: 'Curse Storm', weight: 25, kind: 'aoe', power: 1.0, status: { id: 'WEAK', turns: 2, count: 2 }, cooldown: 2 },
      { id: 'SOUL_ROT', name: 'Soul Rot', weight: 20, kind: 'drain', status: { id: 'POISON', turns: 3, stacks: 2 }, cooldown: 3 },
      { id: 'DOOM_RITUAL', name: 'Doom Ritual', weight: 10000, kind: 'ritual', hpBelow: 30, once: true },
    ],
    secondary: [
      { id: 'ARCANE_SURGE', name: 'Arcane Surge', weight: 60, kind: 'buff', atkUp: 2, atkCap: 10 },
      { id: 'RAISE_DEAD', name: 'Raise Dead', weight: 40, kind: 'summon', summon: 'skeleton', maxField: 3 },
    ],
  },
};

export const ZONE_NAMES = ['', 'Goblin Den', 'Cursed Crypt', 'Lich Citadel'];

export function bossFor(zone: number): { kind: string; hpMul: number; atkMul: number; name?: string } {
  if (zone === 1) return { kind: 'orc_warlord', hpMul: 0.9, atkMul: 0.9 };
  if (zone === 2) return { kind: 'death_knight', hpMul: 1, atkMul: 1 };
  return { kind: 'ancient_lich', hpMul: 1.76, atkMul: 1.05 };
}
