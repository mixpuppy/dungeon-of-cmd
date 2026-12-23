// HUD view: card-based arena, clickable action bar and the branching floor map.
import { CLASSES, CONSUMABLES, MONSTERS, skillMpCost, ZONE_NAMES, findNode, nodeLabel } from '../engine';
import type { EnemyState, Intent, MapNode, PlayerState, RunState } from '../engine/types';
import type { RoomView } from '../shared/api';
import { L, tr } from './i18n';
import { ClassIcon, IntentIcon, MonsterIcon, NodeIcon } from './icons';
import type { Flash, HpOverride } from './panels';

export interface FloatNum {
  key: number;
  id: string;
  text: string;
  cls: 'dmg' | 'crit' | 'heal' | 'block' | 'miss';
}

export type TargetMode = { base: string; kind: 'enemy' | 'ally' } | null;

const HARMFUL = new Set(['POISON', 'STUN', 'WEAK', 'VULNERABLE', 'DAZED']);

export function Bar(props: { cur: number; max: number; kind: 'hp' | 'shd' | 'mp'; label: string }) {
  const { cur, max, kind, label } = props;
  const pct = max > 0 ? Math.max(0, Math.min(100, (cur / max) * 100)) : 0;
  const low = kind === 'hp' && pct <= 25 ? 'low' : '';
  return (
    <div class={`bar ${kind} ${low}`}>
      <div class="fill" style={{ width: `${pct}%` }} />
      <span class="bl">{label}</span>
    </div>
  );
}

export function Tag(props: { text: string; bad?: boolean }) {
  return <span class={`tag ${props.bad ? 'bad' : 'good'}`}>&lt;{props.text}&gt;</span>;
}

export function Floats(props: { id: string; floats: FloatNum[] }) {
  const mine = props.floats.filter((f) => f.id === props.id);
  if (!mine.length) return null;
  return (
    <div class="floats">
      {mine.map((f, i) => (
        <span key={f.key} class={`float ${f.cls}`} style={{ left: `${44 + (i % 3) * 14}%` }}>
          {tr(f.text)}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- status tags

export function playerTags(p: PlayerState): { t: string; bad: boolean }[] {
  const tags: { t: string; bad: boolean }[] = [];
  if (p.flags.tauntTurns > 0) tags.push({ t: tr('TAUNT'), bad: false });
  if (p.flags.focus) tags.push({ t: tr('FOCUS'), bad: false });
  if (p.flags.guardTurns > 0) tags.push({ t: tr('GUARD'), bad: false });
  for (const st of p.statuses) {
    const id = st.id === 'STUN' && st.soft ? 'DAZED' : st.id;
    tags.push({ t: id === 'POISON' ? `${tr(id)} x${st.stacks}` : tr(id), bad: HARMFUL.has(id) });
  }
  return tags;
}

export function enemyTags(e: EnemyState): { t: string; bad: boolean }[] {
  const tags: { t: string; bad: boolean }[] = e.statuses.map((st) => ({ t: st.id === 'POISON' ? `${tr(st.id)} x${st.stacks}` : tr(st.id), bad: HARMFUL.has(st.id) }));
  if (e.evading > 0) tags.push({ t: tr('EVADE'), bad: false });
  if (e.scouted > 0) tags.push({ t: tr('SCOUTED'), bad: true });
  if (e.enraged) tags.push({ t: tr('ENRAGED'), bad: false });
  if ((e.shield ?? 0) > 0) tags.push({ t: `${tr('SHIELD')} ${e.shield}`, bad: false });
  return tags;
}

// ---------------------------------------------------------------- arena

interface ArenaProps {
  view: RoomView;
  s: RunState;
  over: HpOverride;
  flash: Flash;
  floats: FloatNum[];
  target: TargetMode;
  onCard: (id: string, enemy: boolean) => void;
}

export function HudArena(props: ArenaProps) {
  const { s } = props;
  return (
    <div class="hud-arena">
      <div class="side">
        <div class="side-h">{tr('PARTY')}</div>
        <div class="cards">
          {s.players.map((p) => (
            <PlayerCard key={p.id} p={p} {...props} />
          ))}
        </div>
      </div>
      <div class="side">
        <div class="side-h">{tr('MONSTERS')}</div>
        <div class="cards">
          {s.enemies.map((e) => (
            <EnemyCard key={e.uid} e={e} {...props} />
          ))}
        </div>
      </div>
    </div>
  );
}

function PlayerCard(props: ArenaProps & { p: PlayerState }) {
  const { p, view, over, flash, floats, target, onCard } = props;
  const hp = over[p.id]?.hp ?? p.hp;
  const shield = over[p.id]?.shield ?? p.shield;
  const dead = hp <= 0 || !p.alive;
  const me = p.id === view.me.id;
  const done = view.submitted.includes(p.id);
  const waiting = view.pending.includes(p.id) && !done;
  const pick = target?.kind === 'ally' && !dead;
  const tags = playerTags(p);
  return (
    <div class={`card unit ${me ? 'me' : ''} ${dead ? 'dead' : ''} ${pick ? 'pickable' : ''} ${flash[p.id] ? 'fx-' + flash[p.id] : ''}`} onClick={() => onCard(p.id, false)}>
      <div class="card-top">
        <span class="portrait">
          <ClassIcon cls={p.cls} />
        </span>
        <div class="who">
          <div class="nm">@{p.name}</div>
          <div class="sub">{tr(CLASSES[p.cls].name)}</div>
        </div>
        <div class="state">
          {p.left ? <span class="st bad">{tr('LEFT')}</span> : dead ? <span class="st bad">{tr('DOWN')}</span> : done ? <span class="st ok">{tr('READY')}</span> : waiting ? <span class="st wait">...</span> : null}
        </div>
      </div>
      <Bar kind="hp" cur={Math.max(0, hp)} max={p.maxHp} label={`HP ${Math.max(0, hp)}/${p.maxHp}`} />
      {shield > 0 && <Bar kind="shd" cur={shield} max={Math.max(shield, 30)} label={`SHD ${shield}`} />}
      <Bar kind="mp" cur={p.mp} max={10} label={`MP ${p.mp}/10`} />
      {tags.length > 0 && (
        <div class="tags">
          {tags.map((x) => (
            <Tag text={x.t} bad={x.bad} />
          ))}
        </div>
      )}
      <Floats id={p.id} floats={floats} />
    </div>
  );
}

function intentKind(e: EnemyState, it: Intent): string {
  if (it.hidden) return 'unknown';
  if (it.actionId === 'CHARGING' || it.actionId === 'BERSERK_STRIKE' || it.actionId === 'BERSERK_CHARGE') return 'charge';
  if (it.actionId.startsWith('DOOM')) return 'ritual';
  const def = MONSTERS[e.kind];
  const a = [...(def?.actions ?? []), ...(def?.secondary ?? [])].find((x) => x.id === it.actionId);
  if (!a) return 'attack';
  switch (a.kind) {
    case 'attack':
      return (a.hits ?? 1) > 1 ? 'multi' : 'attack';
    case 'chain':
      return 'multi';
    case 'aoe':
    case 'group':
    case 'quake':
      return 'aoe';
    case 'heal':
    case 'lifeshare':
      return 'heal';
    case 'drain':
      return 'debuff';
    default:
      return a.kind;
  }
}

export function IntentRow(props: { s: RunState; e: EnemyState; it: Intent; second?: boolean }) {
  const { s, e, it } = props;
  const alive = s.players.filter((p) => p.alive).length;
  const names = it.targets.map((id) => '@' + (s.players.find((p) => p.id === id)?.name ?? id));
  const tgt = names.length > 1 && names.length === alive ? tr('ALL') : names.join(', ');
  const est = it.est > 0 && !it.hidden ? (it.dampened ? Math.round(it.est / 2) : it.est) : 0;
  return (
    <div class={`intent ${props.second ? 'second' : ''}`}>
      <span class="ik">
        <IntentIcon kind={intentKind(e, it)} />
      </span>
      <span class="in">{it.hidden ? '???' : tr(it.name)}</span>
      {tgt && <span class="it">→ {tgt}</span>}
      {est > 0 && <span class="ie">{est >= 999 ? '!!!' : `~${est}`}</span>}
      {it.charge && <span class="ic">[{tr(it.charge)}]</span>}
    </div>
  );
}

function EnemyCard(props: ArenaProps & { e: EnemyState }) {
  const { e, s, over, flash, floats, target, onCard } = props;
  const hp = over[e.uid]?.hp ?? e.hp;
  const dead = hp <= 0 || !e.alive;
  const pick = target?.kind === 'enemy' && !dead;
  const tags = enemyTags(e);
  return (
    <div
      class={`card foe ${e.boss ? 'boss' : ''} ${e.elite ? 'elite' : ''} ${dead ? 'dead' : ''} ${pick ? 'pickable' : ''} ${flash[e.uid] ? 'fx-' + flash[e.uid] : ''}`}
      onClick={() => onCard(e.uid, true)}
    >
      <div class="card-top">
        <span class="portrait">
          <MonsterIcon kind={e.kind} size={e.boss ? 44 : 36} />
        </span>
        <div class="who">
          <div class="nm">
            <span class="uid">{e.uid}</span> {tr(e.name)}
          </div>
          <div class="sub">{e.boss ? tr('BOSS') : e.elite ? tr('ELITE') : ''}</div>
        </div>
      </div>
      <Bar kind="hp" cur={Math.max(0, hp)} max={e.maxHp} label={`HP ${Math.max(0, hp)}/${e.maxHp}`} />
      {tags.length > 0 && (
        <div class="tags">
          {tags.map((x) => (
            <Tag text={x.t} bad={x.bad} />
          ))}
        </div>
      )}
      {dead ? (
        <div class="defeated">{tr('DEFEATED')}</div>
      ) : (
        <>
          {e.intent ? <IntentRow s={s} e={e} it={e.intent} /> : <div class="intent dim">{tr('NEXT')}: --</div>}
          {e.secondary && <IntentRow s={s} e={e} it={e.secondary} second />}
        </>
      )}
      <Floats id={e.uid} floats={floats} />
    </div>
  );
}

// ---------------------------------------------------------------- action bar

export function ActionBar(props: {
  view: RoomView;
  s: RunState;
  target: TargetMode;
  itemsOpen: boolean;
  onToggleItems: () => void;
  onAct: (base: string, kind: 'enemy' | 'ally' | 'none') => void;
  onUndo: () => void;
  onCancel: () => void;
}) {
  const { view, s, target } = props;
  const me = s.players.find((p) => p.id === view.me.id);
  if (!me) return null;
  const submitted = view.submitted.includes(me.id);
  const canAct = view.pending.includes(me.id) && !submitted && me.alive;
  const cls = CLASSES[me.cls];
  const active = (base: string) => (target?.base === base ? 'armed' : '');
  return (
    <div class="actionbar">
      <button class={`act ${active('atk')}`} disabled={!canAct} onClick={() => props.onAct('atk', 'enemy')}>
        {tr('Attack')}
      </button>
      <button class="act" disabled={!canAct} onClick={() => props.onAct('def', 'none')}>
        {tr('Defend')}
      </button>
      {cls.skills.map((sk, i) => {
        const slot = i + 1;
        const cost = skillMpCost(me, slot);
        const cd = me.cooldowns[i];
        const off = !canAct || cd > 0 || me.mp < cost;
        return (
          <button class={`act skill ${active(`s${slot}`)}`} disabled={off} title={tr(sk.desc)} onClick={() => props.onAct(`s${slot}`, sk.target)}>
            <span class="k">S{slot}</span> {tr(sk.name)}
            <span class="cost">{cd > 0 ? `CD ${cd}` : `MP${cost}`}</span>
          </button>
        );
      })}
      <button class={`act ${props.itemsOpen ? 'armed' : ''}`} disabled={!canAct || me.items.length === 0} onClick={props.onToggleItems}>
        {tr('Items')} ({me.items.length})
      </button>
      {submitted && !view.room.solo && (
        <button class="act ghost" onClick={props.onUndo}>
          undo
        </button>
      )}
      {target && (
        <span class="pickhint">
          {tr('Pick a target')} ·{' '}
          <span class="click" onClick={props.onCancel}>
            {tr('cancel')}
          </span>
        </span>
      )}
      {props.itemsOpen && canAct && (
        <div class="items">
          {me.items.map((id, i) => {
            const it = CONSUMABLES[id];
            return (
              <button class={`act item ${active(`use ${i + 1}`)}`} title={tr(it.desc)} onClick={() => props.onAct(`use ${i + 1}`, it.target === 'ally' ? 'ally' : 'none')}>
                {i + 1}. {tr(it.name)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- floor map

const NODE_DESC: Record<string, string> = {
  combat: 'regular monsters',
  elite: 'a strong enemy, better loot',
  trap: 'a dangerous room, everyone decides alone',
  shop: 'buy potions and gear',
  event: 'something strange...',
  campfire: 'rest or train a skill',
  boss: 'the floor boss',
};

function titleCase(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function MapGraph(props: { view: RoomView; s: RunState; onGo?: (n: number) => void }) {
  const { view, s } = props;
  const map = s.map;
  const cols = map.depths.length + 1;
  const visited = s.visited ?? (s.nodeId ? [s.nodeId] : []);
  const voting = s.phase === 'vote';
  const choices = voting ? s.choices : [];

  // Nodes still reachable from where the party stands.
  const reach = new Set<string>();
  const startIds = s.nodeId ? findNode(map, s.nodeId)?.next ?? [] : map.depths[0].map((n) => n.id);
  const stack = [...startIds];
  while (stack.length) {
    const id = stack.pop()!;
    if (reach.has(id)) continue;
    reach.add(id);
    stack.push(...(findNode(map, id)?.next ?? []));
  }

  const pos = (n: MapNode) => {
    const row = n.type === 'boss' ? [n] : map.depths[n.depth];
    const x = ((n.depth + 0.5) / cols) * 100;
    const y = ((n.idx + 0.5) / row.length) * 100;
    return { x, y };
  };

  const walked = new Set<string>();
  for (let i = 0; i + 1 < visited.length; i++) walked.add(`${visited[i]}>${visited[i + 1]}`);

  const edges: { a: MapNode; b: MapNode; cls: string }[] = [];
  const all = [...map.depths.flat(), map.boss];
  for (const n of all)
    for (const id of n.next) {
      const m = findNode(map, id)!;
      let cls = 'future';
      if (walked.has(`${n.id}>${m.id}`)) cls = 'walked';
      else if (n.id === s.nodeId && choices.includes(m.id)) cls = 'open';
      else if (!reach.has(m.id) || (!reach.has(n.id) && n.id !== s.nodeId)) cls = 'gone';
      edges.push({ a: n, b: m, cls });
    }

  const voters: Record<string, string[]> = {};
  for (const [pid, choice] of Object.entries(view.votes ?? {})) {
    const id = choices[choice - 1];
    if (!id) continue;
    const name = s.players.find((p) => p.id === pid)?.name ?? pid;
    (voters[id] ??= []).push(name);
  }

  return (
    <div class="mapgraph">
      <div class="map-h">
        <span>
          {L(`FLOOR ${s.zone}`, `${s.zone}층`)}: {tr(ZONE_NAMES[s.zone])}
        </span>
        <span class="floors">
          {[1, 2, 3].map((z) => (
            <span class={`fl-dot ${z < s.zone ? 'past' : z === s.zone ? 'cur' : ''}`}>{z}</span>
          ))}
        </span>
        {voting && <span class="dim">{tr('click a highlighted room or type go <n>')}</span>}
      </div>
      <div class="map-canvas" style={{ height: `${Math.max(...map.depths.map((r) => r.length)) * 62 + 16}px` }}>
        <svg class="edges" viewBox="0 0 100 100" preserveAspectRatio="none">
          {edges.map(({ a, b, cls }) => {
            const p = pos(a);
            const q = pos(b);
            return <line class={`edge ${cls}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} vector-effect="non-scaling-stroke" />;
          })}
        </svg>
        {all.map((n) => {
          const { x, y } = pos(n);
          const ci = choices.indexOf(n.id);
          const here = n.id === s.nodeId;
          const was = visited.includes(n.id) && !here;
          const state = ci >= 0 ? 'choice' : here ? 'here' : was ? 'was' : reach.has(n.id) ? 'ahead' : 'gone';
          const label = tr(titleCase(n.type));
          return (
            <div
              class={`mnode ${state} t-${n.type}`}
              style={{ left: `${x}%`, top: `${y}%` }}
              title={`${label}: ${tr(NODE_DESC[n.type] ?? '')}`}
              onClick={() => ci >= 0 && props.onGo?.(ci + 1)}
            >
              {ci >= 0 && <span class="num">{ci + 1}</span>}
              <NodeIcon type={n.type} size={n.type === 'boss' ? 26 : 20} />
              <span class="ml">{label}</span>
              {voters[n.id] && (
                <span class="chips">
                  {voters[n.id].map((nm) => (
                    <span class="chip">@{nm}</span>
                  ))}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {voting && (
        <div class="map-legend dim">
          {choices.map((id, i) => {
            const n = findNode(map, id)!;
            return (
              <span class="click" onClick={() => props.onGo?.(i + 1)}>
                [{i + 1}] {tr(nodeLabel(n.type))} - {tr(NODE_DESC[n.type] ?? '')}
                {'   '}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
