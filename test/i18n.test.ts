import { afterEach, describe, expect, it } from 'vitest';
import { KO_TERMS, setLang, tr } from '../src/client/i18n';
import { CLASSES, CONSUMABLES, EVENTS, GEAR, MONSTERS, RELICS, ZONE_NAMES, createRun, nodeLabel, resolvePhase, startCombat } from '../src/engine';
import type { RunState, Submission } from '../src/engine/types';

const HANGUL = /[\uac00-\ud7a3]/;

afterEach(() => setLang('en'));

describe('per-user language', () => {
  it('English mode leaves every text untouched', () => {
    setLang('en');
    expect(tr('@kim >> [Power Strike] ──>>> e1 Goblin Raider  -24 DMG  *CRIT!*')).toBe('@kim >> [Power Strike] ──>>> e1 Goblin Raider  -24 DMG  *CRIT!*');
    expect(tr('PARTY')).toBe('PARTY');
  });

  it('every class, skill, monster, item, event and room has a Korean name', () => {
    const names: string[] = [];
    for (const c of Object.values(CLASSES)) {
      names.push(c.name, c.role, c.passive.name, c.passive.desc);
      for (const sk of c.skills) names.push(sk.name, sk.desc);
    }
    for (const m of Object.values(MONSTERS)) {
      names.push(m.name);
      for (const a of [...m.actions, ...(m.secondary ?? [])]) names.push(a.name);
    }
    for (const i of Object.values(CONSUMABLES)) names.push(i.name, i.desc);
    for (const g of Object.values(GEAR)) names.push(g.name);
    for (const r of Object.values(RELICS)) names.push(r.name, r.desc);
    for (const e of EVENTS) {
      names.push(e.title, e.text);
      for (const o of e.options) names.push(o.label, o.desc);
    }
    names.push(...ZONE_NAMES.filter(Boolean));
    for (const t of ['combat', 'elite', 'trap', 'shop', 'event', 'campfire', 'boss']) names.push(nodeLabel(t));
    const missing = names.filter((n) => KO_TERMS[n] === undefined);
    expect(missing).toEqual([]);
  });

  it('translates log lines but keeps player names and commands', () => {
    setLang('ko');
    const out = tr('@Mark >> [Power Strike] ──>>> e1 Goblin Raider  -24 DMG  *CRIT!*');
    expect(out).toBe('@Mark >> [강타] ──>>> e1 고블린 약탈자  -24 피해  *치명타!*');
    expect(tr('--- TURN 3 --- NEXT: e1 Slash -> @kim (12)')).toBe('--- 턴 3 --- 다음: e1 베기 -> @kim (12)');
    expect(tr('@kim <POISON x2> -6 HP')).toBe('@kim <중독 x2> -6 HP');
    expect(tr('=== FLOOR 2: Cursed Crypt (5 rooms + boss) ===')).toBe('=== 2층: 저주받은 지하묘지 (방 5개 + 보스) ===');
  });

  it('a full Korean fight log has no untranslated sentences left', () => {
    setLang('ko');
    let s: RunState = createRun(11, 'NORMAL', [
      { id: 'p1', name: 'kim', cls: 'dealer' },
      { id: 'p2', name: 'lee', cls: 'healer' },
    ]);
    s.nodeId = 'n';
    s.nodeType = 'combat';
    startCombat(s, 'combat', 'n');
    for (let t = 0; t < 6 && s.phase === 'combat'; t++) {
      const target = s.enemies.find((e) => e.alive)?.uid;
      const subs: Record<string, Submission> = {
        p1: { playerId: 'p1', action: { type: 'skill', slot: 1, target } },
        p2: { playerId: 'p2', action: { type: 'skill', slot: 1, target: 'p1' } },
      };
      s = resolvePhase(s, subs);
    }
    const lines = s.log.filter((e) => !e.text.startsWith('C:\\')).map((e) => tr(e.text));
    // Every line should contain Korean (or be purely numbers/symbols/names).
    const english = lines.filter((l) => !HANGUL.test(l) && /[a-z]{4,}/.test(l.replace(/@\S+/g, '')));
    expect(english).toEqual([]);
  });
});
