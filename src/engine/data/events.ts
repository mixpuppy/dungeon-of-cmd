// Personal-choice events. Each outcome is resolved by the engine (game.ts) by id.

export interface EventDef {
  id: string;
  trap: boolean;
  title: string;
  text: string;
  options: { label: string; desc: string }[];
}

export const EVENTS: EventDef[] = [
  {
    id: 'altar',
    trap: false,
    title: 'Strange Altar',
    text: 'A cracked altar hums with old magic. A bowl of coins rests before it.',
    options: [
      { label: 'Pray', desc: 'Sacrifice 10 HP. Gain +2 ATK.' },
      { label: 'Take the coins', desc: 'Gain 40 Gold. 50%: become POISONED.' },
      { label: 'Walk away', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'merchant',
    trap: false,
    title: 'Wandering Merchant',
    text: 'A hooded merchant offers a sealed bottle for a fair price.',
    options: [
      { label: 'Buy (30 Gold)', desc: 'Get a random potion.' },
      { label: 'Haggle', desc: '50%: free potion. 50%: lose 10 Gold.' },
      { label: 'Decline', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'fountain',
    trap: false,
    title: 'Old Fountain',
    text: 'Clear water bubbles from a moss-covered fountain.',
    options: [
      { label: 'Drink', desc: 'Restore 25% max HP.' },
      { label: 'Toss a coin', desc: 'Pay 15 Gold. Gain +6 max HP.' },
    ],
  },
  {
    id: 'chest',
    trap: false,
    title: 'Dusty Chest',
    text: 'A heavy chest sits in the corner. The lock looks rusty.',
    options: [
      { label: 'Force it open', desc: '70%: 60 Gold. 30%: take 15 damage.' },
      { label: 'Leave it', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'shrine',
    trap: false,
    title: 'Forgotten Shrine',
    text: 'A small shrine to a forgotten war god. Its candles still burn.',
    options: [
      { label: 'Meditate', desc: 'Gain +1 MP regen. Restore 10 HP.' },
      { label: 'Loot the offerings', desc: 'Gain 25 Gold. Lose 5 max HP.' },
    ],
  },
  {
    id: 'spike_pit',
    trap: true,
    title: 'TRAP: Spike Pit',
    text: 'The floor gives way above a pit of rusty spikes!',
    options: [
      { label: 'Jump across', desc: '60%: safe. 40%: take 18 damage.' },
      { label: 'Climb down carefully', desc: 'Take 8 damage.' },
    ],
  },
  {
    id: 'poison_darts',
    trap: true,
    title: 'TRAP: Poison Darts',
    text: 'Tiny holes line the walls. You hear a click.',
    options: [
      { label: 'Dodge', desc: '50%: safe. 50%: POISON (2 stacks).' },
      { label: 'Raise your guard', desc: 'Take 6 damage.' },
    ],
  },
  {
    id: 'collapsing_hall',
    trap: true,
    title: 'TRAP: Collapsing Hall',
    text: 'Stones rain from the ceiling. Something glitters in the rubble.',
    options: [
      { label: 'Grab the loot and run', desc: 'Take 12 damage. Gain 35 Gold.' },
      { label: 'Run', desc: 'Take 4 damage.' },
    ],
  },
  // ---------------------------------------------------------------- v0.9
  {
    id: 'bargain_altar',
    trap: false,
    title: 'Altar of Bargains',
    text: 'A black altar whispers: everything has a price, and everything can be bought.',
    options: [
      { label: 'Offer gold (50 Gold)', desc: 'Gain a random common relic.' },
      { label: 'Offer blood', desc: 'Lose 15 max HP. Gain a random rare relic.' },
      { label: 'Walk away', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'cursed_chest',
    trap: false,
    title: 'Cursed Chest',
    text: 'A chest wrapped in chains and purple runes. It hums when you come close.',
    options: [
      { label: 'Break the seal', desc: 'Gain a random rare gear. Lose 8 max HP.' },
      { label: 'Pry it open', desc: '60%: 45 Gold. 40%: take 14 damage.' },
      { label: 'Leave it', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'blacksmith',
    trap: false,
    title: 'Wandering Blacksmith',
    text: 'A dwarf with a portable anvil offers to work on your equipment.',
    options: [
      { label: 'Sharpen weapon (45 Gold)', desc: 'ATK +3.' },
      { label: 'Reinforce armor (45 Gold)', desc: 'DEF +4.' },
      { label: 'Decline', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'library',
    trap: false,
    title: 'Forgotten Library',
    text: 'Dusty shelves of battle manuals. Some pages are written in blood.',
    options: [
      { label: 'Study all night', desc: 'Take 10 damage. A random skill +1.' },
      { label: 'Skim the tactics', desc: 'Crit chance +4%.' },
    ],
  },
  {
    id: 'blood_pact',
    trap: false,
    title: 'Blood Pact',
    text: 'A crimson contract floats in the air, a quill already dipped in blood.',
    options: [
      { label: 'Sign in blood', desc: 'Lose 12 max HP. Gain +4 ATK.' },
      { label: 'Burn the contract', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'crypt_ghost',
    trap: false,
    title: 'Crypt Ghost',
    text: 'A pale knight drifts between the tombs, asking for someone to hear its story.',
    options: [
      { label: 'Listen to its tale', desc: 'Restore 15 HP. Gain 15 Gold.' },
      { label: 'Banish it', desc: '50%: MP regen +1. 50%: take 12 damage.' },
      { label: 'Ignore it', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'gambler',
    trap: false,
    title: 'Goblin Gambler',
    text: 'A grinning goblin shakes a cup of loaded dice. "Double or nothing?"',
    options: [
      { label: 'Bet 30 Gold', desc: '45%: win 75 Gold. 55%: lose the bet.' },
      { label: 'Walk away', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'mushrooms',
    trap: false,
    title: 'Glowing Mushrooms',
    text: 'Blue mushrooms glow softly in a damp corner. They smell sweet.',
    options: [
      { label: 'Eat one', desc: '60%: restore 30% max HP. 40%: take 10 damage.' },
      { label: 'Pick them to sell', desc: 'Gain 20 Gold.' },
    ],
  },
  {
    id: 'trapped_adventurer',
    trap: false,
    title: 'Trapped Adventurer',
    text: 'Someone is pinned under a fallen pillar, calling for help.',
    options: [
      { label: 'Lift the pillar', desc: 'Take 10 damage. Get a random potion and 25 Gold.' },
      { label: 'Leave them', desc: 'Nothing happens.' },
    ],
  },
  {
    id: 'flame_jets',
    trap: true,
    title: 'TRAP: Flame Jets',
    text: 'Vents in the floor hiss. The air suddenly smells of oil.',
    options: [
      { label: 'Sprint through', desc: '50%: safe. 50%: take 16 damage.' },
      { label: 'Wait for the rhythm', desc: 'Take 7 damage.' },
    ],
  },
  {
    id: 'falling_cage',
    trap: true,
    title: 'TRAP: Falling Cage',
    text: 'Iron bars crash down around you. The lock is old.',
    options: [
      { label: 'Bend the bars', desc: 'Take 10 damage.' },
      { label: 'Pick the lock', desc: '50%: free. 50%: lose 20 Gold and take 4 damage.' },
    ],
  },
  {
    id: 'cursed_mirror',
    trap: true,
    title: 'TRAP: Cursed Mirror',
    text: 'Your reflection grins back at you, and reaches out of the glass.',
    options: [
      { label: 'Shatter it', desc: 'Take 12 damage. Gain +1 ATK.' },
      { label: 'Look away', desc: 'Take 5 damage.' },
    ],
  },
];
