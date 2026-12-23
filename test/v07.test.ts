import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { impactDelay, motionFor, motionKind, motionSig } from '../src/client/motion';
import { GREETINGS, REWARD_ART_FILES, asciiCard, greetIndex, rewardArt, stallSlots, textWidth } from '../src/client/stall';
import { UI } from '../src/client/i18n';
import { createRun, defaultAction, resolvePhase, type LogEvent, type ShopEntry, type Submission } from '../src/engine';

const ART_DIR = path.join(__dirname, '..', 'src', 'client', 'public', 'art');
const ev = (text: string, seq = 0): LogEvent => ({ seq, lv: 'INFO', text });

function party() {
  return createRun(7, 'NORMAL', [
    { id: 'p1', name: 'tk', cls: 'tank' },
    { id: 'p2', name: 'dl', cls: 'dealer' },
    { id: 'p3', name: 'hl', cls: 'healer' },
    { id: 'p4', name: 'db', cls: 'debuffer' },
  ] as never);
}

describe('v0.7 assets', () => {
  it('shopkeeper banner and the four reward card images exist (JPEG)', () => {
    for (const f of ['shopkeeper.jpg', ...REWARD_ART_FILES]) {
      const file = path.join(ART_DIR, f);
      expect(fs.existsSync(file), f).toBe(true);
      const head = fs.readFileSync(file).subarray(0, 3);
      expect([...head], f).toEqual([0xff, 0xd8, 0xff]);
    }
    expect(REWARD_ART_FILES.length).toBe(4);
  });

  it('reward and shop kinds map to their card image', () => {
    expect(rewardArt('gear')).toBe('/art/card_gear.jpg');
    expect(rewardArt('relic')).toBe('/art/card_relic.jpg');
    expect(rewardArt('skill')).toBe('/art/card_skill.jpg');
    expect(rewardArt('potion')).toBe('/art/card_potion.jpg');
    expect(rewardArt('item')).toBe('/art/card_potion.jpg');
    for (const k of ['gear', 'relic', 'skill', 'potion', 'item'] as const) expect(fs.existsSync(path.join(ART_DIR, path.basename(rewardArt(k))))).toBe(true);
  });
});

describe('v0.7 battle motion', () => {
  it('melee skills dash, ranged skills fire projectiles', () => {
    for (const l of ['Counter', 'Power Strike', 'Whirlwind', 'Execute', 'Stun Strike +1', 'Slash', 'Heavy Blow', 'Bone Slash', 'Fangs', 'Ambush', 'Rock Smash', 'Shockwave', 'Claw', 'Cross Dive', 'Axe Chop', 'Split Line', 'Earth Cleave', 'Berserk Strike'])
      expect(motionKind(l, null), l).toBe('melee');
    for (const c of ['tank', 'dealer', 'debuffer'] as const) expect(motionKind('Attack', c)).toBe('melee');
    expect(motionKind('Attack', 'healer')).toBe('bolt');
    const ranged: Record<string, string> = { Heal: 'heal', 'Mass Heal': 'heal', Purify: 'heal', Bless: 'bless', Aegis: 'shield', 'Poison Mist': 'poison', 'Acid Spray': 'poison', 'Toxic Pool': 'poison', 'Dark Chain': 'dark', 'Curse Storm': 'dark', 'Soul Rot': 'dark', 'Doom Ritual': 'dark', Mark: 'bolt', Scout: 'bolt', 'Sand Throw': 'bolt', 'Web Bind': 'bolt' };
    for (const [l, k] of Object.entries(ranged)) expect(motionKind(l, null), l).toBe(k);
    expect(motionKind('Taunt', 'tank')).toBe('cast');
    expect(motionSig('@tk >> [Defend] braces')).toBeNull();
  });

  it('builds targets: single hit, area sweeps and "sweeps across" lines', () => {
    const s = party();
    s.enemies = [{ uid: 'e1', alive: true } as never, { uid: 'e2', alive: true } as never];
    const one = motionFor(ev('@dl >> [Power Strike +2] ──>>> e2 Skeleton  -31 DMG'), [], s, 1)!;
    expect(one).toMatchObject({ actor: 'p2', ally: true, kind: 'melee', aoe: false, targets: ['e2'] });
    expect(impactDelay(one)).toBeGreaterThan(0);
    const ww = motionFor(ev('@dl >> [Whirlwind] spins through the enemy line!'), [ev('@dl >> [Whirlwind] ──>>> e1 A  -5 DMG'), ev('[TERMINATED] e1 A'), ev('@dl >> [Whirlwind] ──>>> e2 B  -5 DMG'), ev('--- TURN 2 ---'), ev('@dl >> [Whirlwind] ──>>> e3 C  -5 DMG')], s, 2)!;
    expect(ww).toMatchObject({ kind: 'melee', aoe: true, targets: ['e1', 'e2'] });
    const quake = motionFor(ev('e1 Stone Golem >> [Earth Cleave] hits the whole party!'), [], s, 3)!;
    expect(quake.ally).toBe(false);
    expect(quake.targets).toEqual(['p1', 'p2', 'p3', 'p4']);
    const mass = motionFor(ev('@hl >> [Mass Heal] holy light washes over the party'), [], s, 4)!;
    expect(mass).toMatchObject({ kind: 'heal', aoe: true, targets: ['p1', 'p2', 'p3', 'p4'] });
    const mist = motionFor(ev('@db >> [Poison Mist] a toxic cloud spreads!'), [], s, 5)!;
    expect(mist).toMatchObject({ kind: 'poison', targets: ['e1', 'e2'] });
    const split = motionFor(ev('e1 Orc Warlord >> [Split Line] sweeps across @db, @tk!'), [], s, 6)!;
    expect(split).toMatchObject({ kind: 'melee', aoe: true, targets: ['p4', 'p1'] });
    const heal = motionFor(ev('@hl >> [Heal] +27 HP ──>>> @tk (60 -> 87)'), [], s, 7)!;
    expect(heal).toMatchObject({ kind: 'heal', targets: ['p1'] });
  });

  it('every attack in real runs is classified as melee or a projectile', () => {
    for (let seed = 1; seed <= 4; seed++) {
      let s = createRun(seed, 'NORMAL', [
        { id: 'p1', name: 'tk', cls: 'tank' },
        { id: 'p2', name: 'dl', cls: 'dealer' },
        { id: 'p3', name: 'hl', cls: 'healer' },
        { id: 'p4', name: 'db', cls: 'debuffer' },
      ] as never);
      for (let i = 0; i < 160 && s.phase !== 'result'; i++) {
        const subs: Record<string, Submission> = {};
        for (const p of s.players) subs[p.id] = { playerId: p.id, action: defaultAction(s, p.id, 'auto') };
        const seen = s.log.length ? s.log[s.log.length - 1].seq : -1;
        s = resolvePhase(s, subs);
        for (const e of s.log.filter((x) => x.seq > seen)) {
          // a damaging line from someone to someone else must animate as a dash or a projectile
          if (!/──>>> (e\d+|@\S+)\s+-\d+ (DMG|HP)/.test(e.text) || !motionSig(e.text)) continue;
          const m = motionFor(e, [], s, 0)!;
          expect(m.kind, e.text).not.toBe('cast');
          expect(m.targets.length, e.text).toBeGreaterThan(0);
        }
      }
    }
  }, 20000);
});

describe('v0.7 reward cards and shop', () => {
  it('CLI cards are fixed-width ASCII boxes even with Korean text', () => {
    const box = asciiCard(1, '희귀', '장비', '강철 대검', '공격력 +6. 치명타 확률이 조금 오른다. 아주 긴 설명이 들어가도 상자가 깨지지 않는다.');
    const lines = box.split('\n');
    expect(lines[0].startsWith('+--- [1] 희귀 ')).toBe(true);
    const w = textWidth(lines[0]);
    for (const l of lines) expect(textWidth(l), l).toBe(w);
  });

  it('bought entries stay on the stall as SOLD and buy indexes follow the live stock', () => {
    const a: ShopEntry = { kind: 'item', id: 'hp', name: 'Health Potion', desc: '', price: 25 };
    const b: ShopEntry = { kind: 'gear', id: 'sword', name: 'Sword', desc: '', price: 80 };
    const c: ShopEntry = { kind: 'item', id: 'hp', name: 'Health Potion', desc: '', price: 25 };
    const slots = stallSlots([a, b, c], [b, c]);
    // identical potions: the first one takes the remaining potion (live #2), the second shows SOLD
    expect(slots.map((x) => x.idx)).toEqual([2, 1, 0]);
    expect(slots.filter((x) => x.idx === 0).length).toBe(1);
    expect(slots.find((x) => x.e === b)!.idx).toBe(1);
  });

  it('shopkeeper greeting is stable per shop and varies between shops', () => {
    const g = new Set<number>();
    for (let i = 0; i < 40; i++) {
      const v = greetIndex(1234, `n${i}`, 1 + (i % 3));
      expect(v).toBe(greetIndex(1234, `n${i}`, 1 + (i % 3)));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(GREETINGS);
      g.add(v);
    }
    expect(g.size).toBe(GREETINGS);
  });

  it('every new UI string has English and Korean text', () => {
    const keys = ['kind.gear', 'kind.relic', 'kind.skill', 'kind.potion', 'kind.item', 'rar.common', 'rar.rare', 'rar.legendary', 'rewardTitle', 'rewardWait', 'reroll', 'skip', 'shopTitle', 'shopRest', 'shopLeave', 'shopRested', 'sold', 'noGold', 'bagFull', 'pickHint', 'buyHint'];
    for (let i = 0; i < GREETINGS; i++) keys.push(`greet.${i}`);
    const dict = UI as Record<string, [string, string]>;
    for (const k of keys) {
      expect(dict[k], k).toBeDefined();
      expect(dict[k][0].trim().length, k).toBeGreaterThan(0);
      expect(/[가-힣]/.test(dict[k][1]), k).toBe(true);
    }
    expect(dict['rar.common'][1]).toBe('일반');
    expect(dict['rar.rare'][1]).toBe('희귀');
    expect(dict['rar.legendary'][1]).toBe('전설');
  });
});
