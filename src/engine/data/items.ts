export type Rarity = 'common' | 'rare' | 'legendary';

export interface ConsumableDef {
  id: string;
  name: string;
  price: number;
  target: 'self' | 'ally';
  priority: boolean;
  desc: string;
}

export const CONSUMABLES: Record<string, ConsumableDef> = {
  health_potion: { id: 'health_potion', name: 'Health Potion', price: 40, target: 'ally', priority: false, desc: 'Restore 30 HP.' },
  mana_potion: { id: 'mana_potion', name: 'Mana Potion', price: 50, target: 'self', priority: false, desc: 'Restore 6 MP.' },
  antidote: { id: 'antidote', name: 'Antidote', price: 60, target: 'ally', priority: false, desc: 'Remove all harmful statuses.' },
  cloak: { id: 'cloak', name: 'Invisibility Cloak', price: 70, target: 'self', priority: true, desc: 'Take no damage this turn.' },
  hourglass: { id: 'hourglass', name: 'Hourglass', price: 90, target: 'self', priority: false, desc: 'Reset all your skill cooldowns.' },
};
export const CONSUMABLE_IDS = Object.keys(CONSUMABLES);
export const MAX_ITEMS = 3;

export interface GearDef {
  id: string;
  name: string;
  rarity: Rarity;
  desc: string;
  hp?: number;
  atk?: number;
  def?: number;
  spd?: number;
  mpRegen?: number;
  crit?: number;
}

export const GEAR: Record<string, GearDef> = {
  steel_sword: { id: 'steel_sword', name: 'Steel Sword', rarity: 'common', desc: 'ATK +3', atk: 3 },
  swift_boots: { id: 'swift_boots', name: 'Swift Boots', rarity: 'common', desc: 'SPD +2, MP regen +1', spd: 2, mpRegen: 1 },
  mithril_shield: { id: 'mithril_shield', name: 'Mithril Shield', rarity: 'common', desc: 'DEF +6', def: 6 },
  iron_helm: { id: 'iron_helm', name: 'Iron Helm', rarity: 'common', desc: 'Max HP +15', hp: 15 },
  leather_gloves: { id: 'leather_gloves', name: 'Leather Gloves', rarity: 'common', desc: 'ATK +2, crit +5%', atk: 2, crit: 0.05 },
  flame_blade: { id: 'flame_blade', name: 'Flame Blade', rarity: 'rare', desc: 'ATK +6', atk: 6 },
  dragon_scale: { id: 'dragon_scale', name: 'Dragon Scale Mail', rarity: 'rare', desc: 'DEF +10, Max HP +10', def: 10, hp: 10 },
  elven_cloak: { id: 'elven_cloak', name: 'Elven Cloak', rarity: 'rare', desc: 'SPD +4, crit +10%', spd: 4, crit: 0.1 },
  sunforged_blade: { id: 'sunforged_blade', name: 'Sunforged Blade', rarity: 'legendary', desc: 'ATK +10, crit +10%', atk: 10, crit: 0.1 },
  titan_plate: { id: 'titan_plate', name: 'Titan Plate', rarity: 'legendary', desc: 'DEF +18, Max HP +30, SPD -2', def: 18, hp: 30, spd: -2 },
};

export interface RelicDef {
  id: string;
  name: string;
  rarity: Rarity;
  desc: string;
  hp?: number;
  mpRegen?: number;
  crit?: number;
}

export const RELICS: Record<string, RelicDef> = {
  ring_regen: { id: 'ring_regen', name: 'Ring of Regeneration', rarity: 'common', desc: 'Restore 3 HP at the end of each turn.' },
  vampire_fang: { id: 'vampire_fang', name: 'Vampire Fang', rarity: 'common', desc: 'Heal 10% of the damage you deal.' },
  lucky_clover: { id: 'lucky_clover', name: 'Lucky Clover', rarity: 'common', desc: 'Crit chance +10%.', crit: 0.1 },
  mana_crystal: { id: 'mana_crystal', name: 'Mana Crystal', rarity: 'common', desc: 'MP regen +1.', mpRegen: 1 },
  spiked_shield: { id: 'spiked_shield', name: 'Spiked Shield', rarity: 'rare', desc: 'Start each fight with THORNS for 2 turns.' },
  guardian_amulet: { id: 'guardian_amulet', name: 'Guardian Amulet', rarity: 'rare', desc: '10% of damage you take is moved to the healthiest ally.' },
  golden_idol: { id: 'golden_idol', name: 'Golden Idol', rarity: 'rare', desc: '+25% Gold from fights.' },
  berserker_axe: { id: 'berserker_axe', name: 'Berserker Axe', rarity: 'legendary', desc: 'All skills +40% power. Max HP -20.', hp: -20 },
  phoenix_feather: { id: 'phoenix_feather', name: 'Phoenix Feather', rarity: 'legendary', desc: 'Once per run, revive at 50% HP when you fall.' },
};

export const RARITY_PRICE: Record<Rarity, number> = { common: 80, rare: 140, legendary: 220 };
