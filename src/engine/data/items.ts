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
  // v0.9
  assassin_dagger: { id: 'assassin_dagger', name: 'Assassin Dagger', rarity: 'common', desc: 'ATK +1, crit +12%', atk: 1, crit: 0.12 },
  bone_buckler: { id: 'bone_buckler', name: 'Bone Buckler', rarity: 'common', desc: 'DEF +4, Max HP +8', def: 4, hp: 8 },
  sage_robe: { id: 'sage_robe', name: 'Sage Robe', rarity: 'common', desc: 'MP regen +1, Max HP +5', mpRegen: 1, hp: 5 },
  war_gauntlets: { id: 'war_gauntlets', name: 'War Gauntlets', rarity: 'rare', desc: 'ATK +4, DEF +3', atk: 4, def: 3 },
  shadow_boots: { id: 'shadow_boots', name: 'Shadow Boots', rarity: 'rare', desc: 'SPD +5, crit +5%', spd: 5, crit: 0.05 },
  runed_helm: { id: 'runed_helm', name: 'Runed Helm', rarity: 'rare', desc: 'Max HP +20, MP regen +1', hp: 20, mpRegen: 1 },
  reaper_scythe: { id: 'reaper_scythe', name: 'Reaper Scythe', rarity: 'legendary', desc: 'ATK +14, Max HP -15', atk: 14, hp: -15 },
  archmage_staff: { id: 'archmage_staff', name: 'Archmage Staff', rarity: 'legendary', desc: 'ATK +4, MP regen +2', atk: 4, mpRegen: 2 },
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
  // v0.9 (effects live in combat.ts)
  assassin_mark: { id: 'assassin_mark', name: "Assassin's Mark", rarity: 'common', desc: 'Crit chance +5%. Crits deal x1.75 instead of x1.5.', crit: 0.05 },
  warding_charm: { id: 'warding_charm', name: 'Warding Charm', rarity: 'common', desc: 'Start each fight with 15 shield.' },
  venom_vial: { id: 'venom_vial', name: 'Venom Vial', rarity: 'common', desc: 'Your basic Attack poisons the target.' },
  soul_harvester: { id: 'soul_harvester', name: 'Soul Harvester', rarity: 'common', desc: 'Restore 6 HP whenever you kill an enemy.' },
  mana_lens: { id: 'mana_lens', name: 'Mana Lens', rarity: 'rare', desc: 'Skills cost 1 less MP.' },
  iron_will: { id: 'iron_will', name: 'Iron Will', rarity: 'rare', desc: 'Take 10% less damage.' },
  thorn_crown: { id: 'thorn_crown', name: 'Crown of Thorns', rarity: 'rare', desc: 'Start each fight with THORNS for 1 turn. Your THORNS reflect 8 instead of 4.' },
  glass_cannon: { id: 'glass_cannon', name: 'Glass Cannon', rarity: 'legendary', desc: 'Deal 30% more damage. Take 20% more damage.' },
  blood_chalice: { id: 'blood_chalice', name: 'Blood Chalice', rarity: 'legendary', desc: 'Heal 20% of the damage you deal. Max HP -25.', hp: -25 },
};

export const RARITY_PRICE: Record<Rarity, number> = { common: 80, rare: 140, legendary: 220 };
