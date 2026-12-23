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
];
