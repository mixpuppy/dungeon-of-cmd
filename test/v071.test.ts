import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BAG_SLOTS, bagData, bagTable, canUseItems } from '../src/client/bag';
import { UI } from '../src/client/i18n';
import { parseCommand } from '../src/client/parser';
import { textWidth } from '../src/client/stall';
import { createRun, startCombat } from '../src/engine';
import type { RoomView } from '../src/shared/api';

function view(): RoomView {
  const s = createRun(5, 'NORMAL', [
    { id: 'p1', name: 'kim', cls: 'dealer' },
    { id: 'p2', name: 'lee', cls: 'healer' },
  ]);
  s.nodeId = 'n';
  s.nodeType = 'combat';
  startCombat(s, 'combat', 'n');
  return {
    room: { code: 'ABC123', name: 'x', solo: false, maxPlayers: 2, difficulty: 'NORMAL', timeout: '1h', businessHours: false, status: 'running', runNo: 1, hostId: 'p1' },
    me: { id: 'p1', name: 'kim', cls: 'dealer', ready: true, idle: 'def' },
    lobby: [],
    state: s,
    submitted: [],
    pending: ['p1', 'p2'],
    mySubmission: null,
    votes: {},
    deadline: null,
    serverTime: 0,
  };
}

describe('v0.7.1 bag', () => {
  it('inv / bag / inventory are local commands everywhere in a run', () => {
    const v = view();
    for (const c of ['inv', 'bag', 'inventory', 'BAG']) expect(parseCommand(c, v, null)).toEqual({ kind: 'local', cmd: c.toLowerCase(), args: [] });
    v.state!.phase = 'shop';
    expect(parseCommand('bag', v, null)).toMatchObject({ kind: 'local', cmd: 'bag' });
  });

  it('bag data: three consumable slots, gear and relics with rarity, four skills', () => {
    const v = view();
    const p = v.state!.players[0];
    p.items = ['health_potion', 'cloak'];
    p.gear = ['flame_blade'];
    p.relics = ['phoenix_feather'];
    p.skillLv = [2, 0, 0, 1];
    p.cooldowns = [0, 2, 0, 0];
    const d = bagData(p);
    expect(d.items.length).toBe(BAG_SLOTS);
    expect(d.items[0]).toMatchObject({ slot: 1, name: 'Health Potion', target: 'ally' });
    expect(d.items[1]).toMatchObject({ slot: 2, name: 'Invisibility Cloak', target: 'self' });
    expect(d.items[2]).toBeNull();
    expect(d.equips).toEqual([
      expect.objectContaining({ kind: 'gear', name: 'Flame Blade', rarity: 'rare' }),
      expect.objectContaining({ kind: 'relic', name: 'Phoenix Feather', rarity: 'legendary' }),
    ]);
    expect(d.skills.map((s) => s.lv)).toEqual([2, 0, 0, 1]);
    expect(d.skills[1].left).toBe(2);
    // Execute is upgraded by MP: +1 costs one less
    expect(d.skills[3].mp).toBe(6);
  });

  it('CLI inventory table keeps a straight right edge', () => {
    const p = view().state!.players[0];
    p.items = ['antidote'];
    const lines = bagTable(p).split('\n');
    const w = textWidth(lines[0]);
    for (const l of lines) expect(textWidth(l), l).toBe(w);
    expect(lines[0].startsWith('+--- INVENTORY')).toBe(true);
  });

  it('items are usable only in combat before submitting', () => {
    const v = view();
    expect(canUseItems(v, v.state, false)).toBe(true);
    expect(canUseItems(v, v.state, true)).toBe(false);
    expect(canUseItems({ ...v, submitted: ['p1'] }, v.state, false)).toBe(false);
    v.state!.phase = 'shop';
    expect(canUseItems(v, v.state, false)).toBe(false);
  });

  it('new UI strings have English and Korean text', () => {
    const keys = ['bagBtn', 'bagTitle', 'close', 'shieldLbl', 'passive', 'consumables', 'empty', 'use', 'useWhen', 'gearRelics', 'noEquip', 'skillsUp', 'cdLeft', 'ready', 'noRun'];
    const dict = UI as Record<string, [string, string]>;
    for (const k of keys) {
      expect(dict[k], k).toBeDefined();
      expect(dict[k][0].trim().length, k).toBeGreaterThan(0);
      expect(/[가-힣]/.test(dict[k][1]), k).toBe(true);
    }
    expect(dict.empty).toEqual(['Empty', '비어 있음']);
  });

  it('header keeps its height: flex-shrink 0 and min-height 28px', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'client', 'style.css'), 'utf8');
    expect(css).toMatch(/\.header \{[^}]*flex-shrink: 0;[^}]*min-height: 28px;/);
    expect(css).toMatch(/\.actionbar,\s*\.hints,\s*\.prompt \{\s*flex-shrink: 0;/);
  });
});
