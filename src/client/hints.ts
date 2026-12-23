import { CLASSES, skillMpCost, CONSUMABLES } from '../engine';
import type { RoomView } from '../shared/api';
import { L, tr } from './i18n';

export interface Hint {
  cmd: string; // text inserted into the prompt
  label: string;
  off?: boolean; // shown dimmed (not usable right now)
}

export function hintsFor(view: RoomView | null, urlCode: string | null): Hint[] {
  if (!view) {
    return [
      { cmd: 'solo ', label: L('solo <name> (play alone)', 'solo <이름> (혼자 하기)') },
      { cmd: 'host ', label: L('host <name> 4 normal 1h (co-op)', 'host <이름> 4 normal 1h (협동)') },
      { cmd: 'join ', label: urlCode ? L(`join <name> (room ${urlCode})`, `join <이름> (방 ${urlCode})`) : L('join <CODE> <name>', 'join <코드> <이름>') },
      { cmd: 'hall', label: 'hall' },
      { cmd: 'lang ', label: 'lang ko|en' },
      { cmd: 'help', label: 'help' },
    ];
  }
  if (view.room.status === 'lobby') {
    const h: Hint[] = (['tank', 'dealer', 'healer', 'debuffer'] as const).map((c) => ({ cmd: `class ${c}`, label: `class ${c}${L('', ` (${tr(CLASSES[c].name)})`)}` }));
    h.push({ cmd: 'ready', label: 'ready' });
    if (!view.room.solo && view.me.id === view.room.hostId) h.push({ cmd: 'start', label: L('start (host)', 'start (방장)') });
    return h;
  }
  const s = view.state;
  if (!s) return [];
  const me = s.players.find((p) => p.id === view.me.id);
  switch (s.phase) {
    case 'vote':
      return [...s.choices.map((_, i) => ({ cmd: `go ${i + 1}`, label: `go ${i + 1}` })), { cmd: 'map', label: 'map' }, { cmd: 'plan ', label: L('plan <msg>', 'plan <메모>') }];
    case 'combat': {
      if (!me) return [];
      const enemies = s.enemies.filter((e) => e.alive);
      const tgt = enemies.length === 1 ? '' : ` ${enemies[0]?.uid ?? 'e1'}`;
      const h: Hint[] = [
        { cmd: `atk${tgt}`, label: `atk${tgt} (${tr('Attack')})` },
        { cmd: 'def', label: `def (${tr('Defend')})` },
      ];
      CLASSES[me.cls].skills.forEach((sk, i) => {
        const slot = i + 1;
        const cost = skillMpCost(me, slot);
        const cd = me.cooldowns[i];
        const t = sk.target === 'enemy' ? tgt : sk.target === 'ally' ? ` @${me.name}` : '';
        h.push({
          cmd: `s${slot}${t}`,
          label: `s${slot}${t} (${tr(sk.name)}, MP ${cost}${cd > 0 ? `, CD ${cd}` : ''})`,
          off: cd > 0 || me.mp < cost,
        });
      });
      me.items.forEach((id, i) => h.push({ cmd: `use ${i + 1}`, label: `use ${i + 1} (${tr(CONSUMABLES[id].name)})` }));
      return h;
    }
    case 'reward': {
      const opts = s.rewards[view.me.id] ?? [];
      if (!opts.length) return [{ cmd: 'plan ', label: L('waiting for others... plan <msg>', '다른 사람 기다리는 중... plan <메모>') }];
      return [...opts.map((o, i) => ({ cmd: `pick ${i + 1}`, label: `pick ${i + 1} (${tr(o.name)})` })), { cmd: 'reroll', label: 'reroll (30G)' }, { cmd: 'skip', label: 'skip' }];
    }
    case 'shop': {
      const stock = s.shop[view.me.id] ?? [];
      return [
        ...stock.map((e, i) => ({ cmd: `buy ${i + 1}`, label: `buy ${i + 1} (${tr(e.name)} ${e.price}G)`, off: (me?.gold ?? 0) < e.price })),
        { cmd: 'rest', label: L('rest (+30% HP)', 'rest (HP +30%)') },
        { cmd: 'leave', label: 'leave' },
      ];
    }
    case 'event':
      return (s.event?.options ?? []).map((o, i) => ({ cmd: `choose ${i + 1}`, label: `choose ${i + 1} (${tr(o.label)})` }));
    case 'campfire':
      return [{ cmd: 'rest', label: L('rest (heal)', 'rest (회복)') }, ...[1, 2, 3, 4].map((n) => ({ cmd: `train ${n}`, label: `train ${n} (${me ? tr(CLASSES[me.cls].skills[n - 1].name) : ''})` }))];
    case 'result':
      return [
        { cmd: 'new', label: L('new (back to start)', 'new (처음으로)') },
        { cmd: 'hall', label: 'hall' },
      ];
  }
  return [];
}
