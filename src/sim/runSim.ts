// Headless balance simulator: npm run sim -- [runs] [difficulty]
import { CLASS_IDS } from '../engine/data/classes';
import type { ClassId, Difficulty } from '../engine/types';
import { simulateRun } from './simulate';

const runs = Number(process.argv[2] ?? 100);
const difficulty = (process.argv[3] ?? 'NORMAL').toUpperCase() as Difficulty;

const combos: ClassId[][] = [
  ...CLASS_IDS.map((c) => [c]),
  ['tank', 'dealer'],
  ['tank', 'healer'],
  ['dealer', 'healer'],
  ['dealer', 'debuffer'],
  ['healer', 'debuffer'],
  ['tank', 'debuffer'],
  ['tank', 'dealer', 'healer'],
  ['tank', 'dealer', 'healer', 'debuffer'],
];

console.log(`difficulty=${difficulty} runs=${runs}`);
console.log('party                               clear  z1-pass  avgTurns');
for (const combo of combos) {
  let wins = 0;
  let z1 = 0;
  let turns = 0;
  for (let i = 0; i < runs; i++) {
    const r = simulateRun(1000 + i * 7919, combo, difficulty);
    if (r.victory) wins++;
    if (r.zone >= 2) z1++;
    turns += r.turns;
  }
  console.log(`${combo.join('+').padEnd(36)}${((wins / runs) * 100).toFixed(0).padStart(4)}%  ${((z1 / runs) * 100).toFixed(0).padStart(6)}%  ${(turns / runs).toFixed(0).padStart(8)}`);
}
