import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ART_FILES, actorOf, classArt, monsterArt } from '../src/client/art';
import { UI } from '../src/client/i18n';
import { CLASS_IDS, MONSTERS, createRun } from '../src/engine';

const ART_DIR = path.join(__dirname, '..', 'src', 'client', 'public', 'art');

describe('ART mode sprites', () => {
  it('all 14 sprite files exist (13 + death_knight in v0.9)', () => {
    for (const f of ART_FILES) expect(fs.existsSync(path.join(ART_DIR, `${f}.png`)), f).toBe(true);
    expect(ART_FILES.length).toBe(14);
  });

  it('every class and monster maps to an existing sprite', () => {
    const urls = [...CLASS_IDS.map(classArt), ...Object.keys(MONSTERS).map((k) => monsterArt(k).src)];
    for (const u of urls) expect(fs.existsSync(path.join(ART_DIR, path.basename(u))), u).toBe(true);
  });

  it('size classes: minions < regulars < elites < bosses', () => {
    const sc = (k: string) => monsterArt(k).scale;
    for (const k of ['goblin_raider', 'skeleton_minion', 'shadow_bat']) expect(sc(k)).toBeGreaterThanOrEqual(0.78), expect(sc(k)).toBeLessThanOrEqual(0.85);
    for (const k of ['skeleton', 'giant_spider', 'venom_slime']) expect(sc(k)).toBeGreaterThanOrEqual(0.92), expect(sc(k)).toBeLessThanOrEqual(1);
    for (const k of ['stone_golem', 'gargoyle']) expect(sc(k)).toBeGreaterThanOrEqual(1.15), expect(sc(k)).toBeLessThanOrEqual(1.22);
    for (const k of ['orc_warlord', 'ancient_lich']) expect(sc(k)).toBeGreaterThanOrEqual(1.32), expect(sc(k)).toBeLessThanOrEqual(1.42);
    expect(monsterArt('skeleton_minion').src).toBe('/art/skeleton.png');
    expect(monsterArt('shadow_bat').fly && monsterArt('ancient_lich').fly).toBe(true);
  });

  it('finds who acts in a log line (for the lunge animation)', () => {
    const s = createRun(1, 'NORMAL', [
      { id: 'p1', name: 'kim', cls: 'dealer' },
      { id: 'p2', name: 'lee', cls: 'tank' },
    ]);
    expect(actorOf('@kim >> [Power Strike] ──>>> e1 Goblin Raider  -24 DMG', s)).toBe('p1');
    expect(actorOf('e2 Skeleton >> [Bone Slash] ──>>> @lee  -6 HP', s)).toBe('e2');
    expect(actorOf('@lee >> [Defend] braces for impact (-40% damage)', s)).toBeNull();
    expect(actorOf('--- TURN 2 --- NEXT: e1 Slash -> @kim (12)', s)).toBeNull();
  });

  it('the ART label is translated', () => {
    expect(UI.art).toEqual(['ART', '그림']);
  });
});
