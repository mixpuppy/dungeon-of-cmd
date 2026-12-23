import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { render } from 'preact-render-to-string';
import { BOSS_PRESETS, BossScreen, bossTitle, IDE_CODE, parseBossPreset, sparkline } from '../src/client/boss';
import { HALL_TEXT, hallRow } from '../src/client/hall';
import { parseCommand } from '../src/client/parser';
import { buildApp } from '../src/server/app';
import { RoomService } from '../src/server/rooms';
import type { HallEntry } from '../src/shared/api';
import { getLang, setLang } from '../src/client/i18n';

describe('v0.9 boss key presets', () => {
  it('three presets; bossmode parses them (with aliases) and rejects junk', () => {
    expect([...BOSS_PRESETS]).toEqual(['ci', 'monitor', 'ide']);
    expect(parseBossPreset('ci')).toBe('ci');
    expect(parseBossPreset('MONITOR')).toBe('monitor');
    expect(parseBossPreset('code')).toBe('ide');
    expect(parseBossPreset('nope')).toBeNull();
    expect(parseBossPreset(undefined)).toBeNull();
    expect(parseCommand('bossmode ide', null, null)).toEqual({ kind: 'local', cmd: 'bossmode', args: ['ide'] });
  });

  it('every preset renders a work screen with no <img> and no game text', () => {
    for (const p of BOSS_PRESETS) {
      const html = render(h(BossScreen, { preset: p }));
      expect(html, p).toContain('class="fake');
      expect(html, p).not.toMatch(/<img/i);
      expect(html, p).not.toMatch(/dungeon|monster|goblin|@host|\[CHAT\]|HP \d+\/\d+/i);
    }
    expect(render(h(BossScreen, { preset: 'monitor' }))).toMatch(/fake-monitor[\s\S]*CPU[\s\S]*api-gateway[\s\S]*HEALTHY|DEGRADED/);
    const ide = render(h(BossScreen, { preset: 'ide' }));
    expect(ide).toContain('fake-ide');
    expect(ide).toContain('EXPLORER');
    expect(ide).toContain('TERMINAL');
    expect(ide).toContain('InvoiceService');
    expect(IDE_CODE.length).toBeGreaterThan(20);
  });

  it('sparkline maps 0..100 onto 8 levels; tab titles follow the preset', () => {
    expect(sparkline([0, 50, 100])).toBe('▁▅█');
    expect(bossTitle('ci', 'cmd -- build #3')).toBe('cmd -- build #3');
    expect(bossTitle('monitor', 'x')).not.toMatch(/cmd|build/);
    expect(bossTitle('ide', 'x')).toMatch(/\.ts/);
  });
});

describe('v0.9 hall of fame', () => {
  const entry: HallEntry = {
    id: 1,
    difficulty: 'NORMAL',
    party: [
      { name: 'ann', cls: 'tank' },
      { name: 'bob', cls: 'healer' },
    ],
    victory: true,
    zone: 3,
    turns: 88,
    titles: [{ title: 'MVP', name: 'ann' }],
    createdAt: new Date(2026, 11, 23, 9, 5).getTime(),
    seed: 0xbeef,
  };

  it('every string has English and Korean', () => {
    for (const [k, [en, ko]] of Object.entries(HALL_TEXT)) {
      expect(en.trim(), k).not.toBe('');
      expect(/[가-힣]/.test(ko) || ko === en, k).toBe(true);
    }
  });

  it('a row shows result, difficulty, party and class, turns, MVP, seed and date (KO / EN)', () => {
    const en = hallRow(entry, 'en');
    expect(en).toEqual({ result: 'CLEAR', difficulty: 'NORMAL', party: 'ann(Tank), bob(Healer)', floor: '3', turns: '88', mvp: 'MVP @ann', seed: '0xBEEF', date: '2026-12-23 09:05' });
    const before = getLang();
    setLang('ko');
    const ko = hallRow({ ...entry, victory: false });
    setLang(before);
    expect(ko.result).toBe('실패');
    expect(ko.party).toMatch(/ann\([가-힣]+\), bob\([가-힣]+\)/);
  });

  it('GET /api/hall returns finished runs newest first with seed; limit is clamped', async () => {
    const built = buildApp({ dbFile: ':memory:', adminKey: 'k', tickMs: 3_600_000 });
    await built.app.ready();
    const ins = built.db.prepare('INSERT INTO hall_of_fame (room_code, seed, difficulty, party_json, victory, zone, turns, titles_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (let i = 0; i < 3; i++) ins.run('R' + i, 100 + i, 'HARD', JSON.stringify([{ name: 'a', cls: 'dealer' }]), i % 2, 2, 50 + i, JSON.stringify([{ title: 'MVP', name: 'a' }]), 1000 + i);
    const res = await built.app.inject({ method: 'GET', url: '/api/hall' });
    const list = JSON.parse(res.body) as HallEntry[];
    expect(list.map((x) => x.seed)).toEqual([102, 101, 100]);
    expect(list[0]).toMatchObject({ difficulty: 'HARD', victory: false, zone: 2, turns: 52, party: [{ name: 'a', cls: 'dealer' }] });
    const one = JSON.parse((await built.app.inject({ method: 'GET', url: '/api/hall?limit=1' })).body);
    expect(one).toHaveLength(1);
    const junk = JSON.parse((await built.app.inject({ method: 'GET', url: '/api/hall?limit=abc' })).body);
    expect(junk).toHaveLength(3);
    expect(new RoomService(built.db).hall(100000)).toHaveLength(3);
    await built.app.close();
  });
});

// ---------------------------------------------------------------- engine content (death knight, events, upgrades)
import fs from 'node:fs';
import path from 'node:path';
import { EVENTS, GEAR, RELICS } from '../src/engine';
import { bossFor, CURSED_RELEASE, MONSTERS } from '../src/engine/data/monsters';
import { isAoe, motionKind } from '../src/client/motion';
import { ART_FILES, monsterArt } from '../src/client/art';
import { MonsterIcon } from '../src/client/icons';
import { KO_TERMS, tr } from '../src/client/i18n';

const hangul = (s: string) => /[가-힣]/.test(s);
/** stat-only text like "ATK +3, DEF +2" needs no translation */
const statOnly = (s: string) => /^[\sA-Z0-9+\-%,./x]+$/.test(s);
const inKo = <T,>(f: () => T): T => {
  const before = getLang();
  setLang('ko');
  try {
    return f();
  } finally {
    setLang(before);
  }
};

describe('v0.9 floor 2 boss: Death Knight', () => {
  it('art file exists and floor 2 uses it', () => {
    expect(fs.existsSync(path.resolve(__dirname, '../src/client/public/art/death_knight.png'))).toBe(true);
    expect(bossFor(2).kind).toBe('death_knight');
    expect(bossFor(1).kind).not.toBe('death_knight');
    expect(ART_FILES).toContain('death_knight');
    expect(monsterArt('death_knight')).toEqual({ src: '/art/death_knight.png', scale: 1.38, fly: false });
    expect(render(h(MonsterIcon, { kind: 'death_knight' }))).toContain('<svg');
  });

  it('stun immune, with the five signature patterns', () => {
    const dk = MONSTERS.death_knight;
    expect(dk.immune).toContain('STUN');
    const ids = dk.actions.map((a) => a.id);
    for (const id of ['RUNE_CLEAVE', 'SOUL_SHIELD', 'GRAVE_NOVA', 'DEATH_GRIP', 'CURSED_EXECUTION']) expect(ids).toContain(id);
    expect(CURSED_RELEASE.needSolo).toBeLessThan(CURSED_RELEASE.need);
  });

  it('motions: Rune Cleave / Death Grip melee, Grave Nova / Cursed Execution dark bolts (Grave Nova AoE)', () => {
    expect(motionKind('Rune Cleave', null)).toBe('melee');
    expect(motionKind('Death Grip', null)).toBe('melee');
    expect(motionKind('Grave Nova', null)).toBe('dark');
    expect(motionKind('Cursed Execution', null)).toBe('dark');
    expect(isAoe('Grave Nova')).toBe(true);
  });

  it('name and skills are translated', () => {
    expect(KO_TERMS['Death Knight']).toBe('죽음의 기사');
    inKo(() => {
      for (const n of ['Rune Cleave', 'Soul Shield', 'Grave Nova', 'Death Grip', 'Cursed Execution']) expect(hangul(tr(n)), n).toBe(true);
    });
  });
});

describe('v0.9 content size and translations', () => {
  it('20+ random events and 35+ gear + relics', () => {
    expect(EVENTS.length).toBeGreaterThanOrEqual(20);
    expect(new Set(EVENTS.map((e) => e.id)).size).toBe(EVENTS.length);
    expect(Object.keys(GEAR).length + Object.keys(RELICS).length).toBeGreaterThanOrEqual(35);
  });

  it('every event, gear and relic text has a Korean translation', () => {
    inKo(() => {
      for (const e of EVENTS) {
        expect(hangul(tr(e.title)), e.title).toBe(true);
        expect(hangul(tr(e.text)), e.text).toBe(true);
        for (const o of e.options) {
          expect(hangul(tr(o.label)), o.label).toBe(true);
          expect(hangul(tr(o.desc)) || statOnly(o.desc), o.desc).toBe(true);
        }
      }
      for (const g of [...Object.values(GEAR), ...Object.values(RELICS)]) {
        expect(hangul(tr(g.name)), g.name).toBe(true);
        expect(hangul(tr(g.desc)) || statOnly(g.desc), g.desc).toBe(true);
      }
    });
  });
});
