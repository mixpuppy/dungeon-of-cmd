import { describe, expect, it } from 'vitest';
import { parseCommand } from '../src/client/parser';
import { createRun, startCombat } from '../src/engine';
import type { RoomView } from '../src/shared/api';

function combatView(): RoomView {
  const s = createRun(3, 'NORMAL', [
    { id: 'p1', name: 'kim', cls: 'healer' },
    { id: 'p2', name: 'lee', cls: 'dealer' },
  ]);
  s.nodeId = 'n';
  s.nodeType = 'combat';
  startCombat(s, 'combat', 'n');
  return {
    room: { code: 'ABC123', name: 'x', solo: false, maxPlayers: 2, difficulty: 'NORMAL', timeout: '1h', businessHours: true, status: 'running', runNo: 1234, hostId: 'p1' },
    me: { id: 'p1', name: 'kim', cls: 'healer', ready: true, idle: 'def' },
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

describe('command parser', () => {
  it('home commands', () => {
    expect(parseCommand('solo kim hard', null, null)).toMatchObject({ kind: 'create', solo: true, difficulty: 'HARD' });
    expect(parseCommand('host lee 3 nightmare 5m 24h', null, null)).toMatchObject({ kind: 'create', solo: false, maxPlayers: 3, difficulty: 'NIGHTMARE', timeout: '5m', businessHours: false });
    expect(parseCommand('host lee 4h', null, null).kind).toBe('error');
    expect(parseCommand('join abc123 park', null, null)).toMatchObject({ kind: 'join', code: 'ABC123', nickname: 'park' });
    expect(parseCommand('join park', null, 'XYZ789')).toMatchObject({ kind: 'join', code: 'XYZ789' });
    expect(parseCommand('dance', null, null).kind).toBe('error');
  });

  it('short combat commands', () => {
    const v = combatView();
    expect(parseCommand('atk e1', v, null)).toEqual({ kind: 'act', action: { type: 'atk', target: 'e1' } });
    expect(parseCommand('a 2', v, null)).toEqual({ kind: 'act', action: { type: 'atk', target: 'e2' } });
    expect(parseCommand('d', v, null)).toEqual({ kind: 'act', action: { type: 'def' } });
    expect(parseCommand('s1 @lee', v, null)).toEqual({ kind: 'act', action: { type: 'skill', slot: 1, target: 'p2' } });
    expect(parseCommand('s2', v, null)).toEqual({ kind: 'act', action: { type: 'skill', slot: 2 } });
    expect(parseCommand('use 1 lee', v, null)).toEqual({ kind: 'act', action: { type: 'use', item: 1, target: 'p2' } });
    expect(parseCommand('plan focus e1 please', v, null)).toEqual({ kind: 'act', action: { type: 'plan', text: 'focus e1 please' } });
    expect(parseCommand('s1 @nobody', v, null).kind).toBe('error');
    expect(parseCommand('undo', v, null).kind).toBe('undo');
    expect(parseCommand('help', v, null)).toMatchObject({ kind: 'local', cmd: 'help' });
  });

  it('phase commands', () => {
    const v = combatView();
    v.state!.phase = 'vote';
    expect(parseCommand('go 2', v, null)).toEqual({ kind: 'act', action: { type: 'vote', choice: 2 } });
    v.state!.phase = 'shop';
    expect(parseCommand('buy 1', v, null)).toEqual({ kind: 'act', action: { type: 'buy', choice: 1 } });
    expect(parseCommand('leave', v, null)).toEqual({ kind: 'act', action: { type: 'leave' } });
    expect(parseCommand('leave -y', v, null)).toEqual({ kind: 'local', cmd: 'leave', args: ['-y'] });
    expect(parseCommand('home', v, null)).toEqual({ kind: 'local', cmd: 'home', args: [] });
    v.state!.phase = 'campfire';
    expect(parseCommand('train 3', v, null)).toEqual({ kind: 'act', action: { type: 'train', slot: 3 } });
    v.state!.phase = 'reward';
    expect(parseCommand('pick 2', v, null)).toEqual({ kind: 'act', action: { type: 'pick', choice: 2 } });
  });
});
