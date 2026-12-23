import { ui, type UiKey } from './i18n';
import { CLASSES, intentText, MONSTERS, nodeLabel, ZONE_NAMES, findNode } from '../engine';
import type { EnemyState, PlayerState, RunState } from '../engine/types';
import type { HallEntry, RoomView } from '../shared/api';
import { MapGraph } from './hud';
import { tr } from './i18n';
import { ClassIcon } from './icons';
import { RewardCards, ShopStall, SpectatorPhase, type PanelMode } from './stall';

export type Flash = Record<string, string>;
export type HpOverride = Record<string, { hp: number; shield?: number }>;

export function bar(cur: number, max: number, width = 10): string {
  const r = max > 0 ? Math.max(0, Math.min(1, cur / max)) : 0;
  const full = Math.round(r * width);
  return '[' + '█'.repeat(full) + '░'.repeat(width - full) + ']';
}

function hpClass(cur: number, max: number): string {
  const r = cur / Math.max(1, max);
  return r <= 0.25 ? 'red' : r <= 0.5 ? 'yellow' : 'green';
}

interface ClickProps {
  onPick: (text: string) => void;
}

function badge(id: string, stacks?: number): string {
  return id === 'POISON' ? `<${tr(id)} x${stacks}>` : `<${tr(id)}>`;
}

// ---------------------------------------------------------------- combat arena (CLI view)

export function Arena(props: { view: RoomView; s: RunState; over: HpOverride; flash: Flash } & ClickProps) {
  const { view, s, over, flash, onPick } = props;
  return (
    <div class="arena">
      <div class="party">
        <div class="ph">[ {tr('PARTY')} ]</div>
        {s.players.map((p) => (
          <PartyRow key={p.id} p={p} view={view} over={over} flash={flash} onPick={onPick} />
        ))}
      </div>
      <div class="divider" />
      <div class="monsters">
        <div class="ph">[ {tr('MONSTERS')} ]</div>
        <div class="mgrid">
          {s.enemies.map((e) => (
            <MonsterCard key={e.uid} e={e} s={s} over={over} flash={flash} onPick={onPick} />
          ))}
        </div>
      </div>
    </div>
  );
}

function PartyRow(props: { p: PlayerState; view: RoomView; over: HpOverride; flash: Flash } & ClickProps) {
  const { p, view, over, flash, onPick } = props;
  const hp = over[p.id]?.hp ?? p.hp;
  const shield = over[p.id]?.shield ?? p.shield;
  const dead = hp <= 0 || !p.alive;
  const isMe = p.id === view.me.id;
  const done = view.submitted.includes(p.id);
  const waiting = view.pending.includes(p.id) && !done;
  const fx = flash[p.id];
  const badges: { t: string; bad: boolean }[] = [];
  if (p.flags.tauntTurns > 0) badges.push({ t: badge('TAUNT'), bad: false });
  if (p.flags.focus) badges.push({ t: badge('FOCUS'), bad: false });
  if (p.flags.guardTurns > 0) badges.push({ t: badge('GUARD'), bad: false });
  for (const st of p.statuses) {
    const id = st.id === 'STUN' && st.soft ? 'DAZED' : st.id;
    badges.push({ t: badge(id, st.stacks), bad: ['POISON', 'STUN', 'WEAK', 'VULNERABLE', 'DAZED'].includes(id) });
  }
  return (
    <div class={`prow ${dead ? 'dead' : ''} ${fx ? 'fx-' + fx : ''}`}>
      <div>
        <span class={`click name ${isMe ? 'me' : ''}`} onClick={() => onPick(`@${p.name}`)}>
          @{p.name}
        </span>
        <span class="dim"> ({tr(CLASSES[p.cls].name)})</span>
        {p.left && <span class="red"> [{tr('LEFT')}]</span>}
        {'  '}
        <span class={hpClass(hp, p.maxHp)}>{bar(hp, p.maxHp)}</span> {hp}/{p.maxHp}
      </div>
      <div class="sub">
        {shield > 0 && <span class="cyan">SHD:{shield} </span>}
        <span class="blue">MP:{p.mp}/10</span> <span class="dim">G:{p.gold}</span> {dead && <span class="red">[{tr('DOWN')}] </span>}
        {badges.map((b) => (
          <span class={b.bad ? 'red' : 'cyan'}>{b.t} </span>
        ))}
        {view.state?.phase === 'combat' && !dead && (done ? <span class="green">[{tr('READY')}]</span> : waiting ? <span class="yellow">[ ... ]</span> : null)}
      </div>
    </div>
  );
}

function MonsterCard(props: { e: EnemyState; s: RunState; over: HpOverride; flash: Flash } & ClickProps) {
  const { e, s, over, flash, onPick } = props;
  const hp = over[e.uid]?.hp ?? e.hp;
  const dead = hp <= 0 || !e.alive;
  const fx = flash[e.uid];
  let sprite = MONSTERS[e.kind]?.sprite ?? ['  ???  '];
  if (fx === 'hit' || fx === 'crit') sprite = sprite.map((l) => l.replace(/[oO@]/g, '*'));
  if (dead) sprite = sprite.map((l) => l.replace(/[oO@*]/g, 'x'));
  const badges = e.statuses.map((st) => badge(st.id, st.stacks));
  if (e.evading > 0) badges.push(badge('EVADE'));
  if (e.scouted > 0) badges.push(badge('SCOUTED'));
  if (e.enraged) badges.push(badge('ENRAGED'));
  if ((e.shield ?? 0) > 0) badges.push(`<${tr('SHIELD')} ${e.shield}>`);
  return (
    <div class={`mcard ${dead ? 'dead' : ''} ${fx ? 'fx-' + fx : ''} ${e.boss ? 'boss' : ''}`}>
      <pre class="sprite">{sprite.join('\n')}</pre>
      <div>
        <span class="click name" onClick={() => onPick(e.uid)}>
          {e.uid}
        </span>{' '}
        {tr(e.name)}
      </div>
      <div>
        <span class={hpClass(hp, e.maxHp)}>{bar(hp, e.maxHp)}</span> {Math.max(0, hp)}/{e.maxHp}
      </div>
      {badges.length > 0 && <div class="red small">{badges.join(' ')}</div>}
      {dead ? (
        <div class="dim">[{tr('DEFEATED')}]</div>
      ) : (
        <>
          {e.intent && (
            <div class="yellow small">
              {tr('NEXT')}: {tr(intentText(s, e.intent))}
            </div>
          )}
          {e.secondary && <div class="yellow small">  +  {tr(intentText(s, e.secondary))}</div>}
          {!e.intent && <div class="dim small">{tr('NEXT')}: --</div>}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- non-combat panels

export function PhasePanel(props: { view: RoomView; s: RunState; mode: PanelMode } & ClickProps) {
  const { view, s, onPick, mode } = props;
  const hud = mode !== 'cli';
  const me = s.players.find((p) => p.id === view.me.id);
  const opt = (cmd: string, label: string, desc?: string, off?: boolean) => (
    <div class={`opt ${off ? 'off' : ''}`}>
      <span class="click cyan optbtn" onClick={() => onPick(hud ? `!${cmd}` : cmd)}>
        {label}
      </span>
      {desc && <span class="dim">  {desc}</span>}
    </div>
  );
  let body: preact.ComponentChildren = null;
  switch (s.phase) {
    case 'vote':
      body = hud ? (
        <>
          <div class="ph">
            [ {tr('CHOOSE NEXT ROOM')} ] {s.players.length > 1 && <span class="dim">{tr('party vote: majority wins')}</span>}
          </div>
          <MapGraph view={view} s={s} onGo={(n) => onPick(`!go ${n}`)} />
        </>
      ) : (
        <>
          <div class="ph">
            [ {tr('CHOOSE NEXT ROOM')} ] {s.players.length > 1 && <span class="dim">{tr('party vote: majority wins')}</span>}
          </div>
          {s.choices.map((id, i) => {
            const n = findNode(s.map, id)!;
            return opt(`go ${i + 1}`, `[${i + 1}] ${tr(nodeLabel(n.type))}`, tr(NODE_DESC[n.type]));
          })}
          <MapView s={s} />
        </>
      );
      break;
    case 'reward':
      body = (
        <>
          {view.spectator ? <SpectatorPhase view={view} s={s} mode={mode} /> : <RewardCards view={view} s={s} mode={mode} onPick={onPick} />}
          <LastFight s={s} />
        </>
      );
      break;
    case 'shop':
      body = view.spectator ? <SpectatorPhase view={view} s={s} mode={mode} /> : <ShopStall view={view} s={s} mode={mode} onPick={onPick} />;
      break;
    case 'event':
      body = (
        <>
          <div class="ph">[ {tr(s.event?.title ?? '')} ]</div>
          <div>{tr(s.event?.text ?? '')}</div>
          {(s.event?.options ?? []).map((o, i) => opt(`choose ${i + 1}`, `[${i + 1}] ${tr(o.label)}`, tr(o.desc)))}
        </>
      );
      break;
    case 'campfire':
      body = (
        <>
          <div class="ph">
            [ {tr('CAMPFIRE')} ] {tr(s.nodeType === 'campfire' ? 'a quiet campfire in the middle of the floor' : 'the party rests before going deeper')}
          </div>
          {opt('rest', '[rest]', tr('restore HP'))}
          {me && CLASSES[me.cls].skills.map((sk, i) => opt(`train ${i + 1}`, `[train ${i + 1}] ${tr(sk.name)} +${me.skillLv[i] + 1}`, tr(sk.desc)))}
        </>
      );
      break;
    case 'result':
      body = <ResultView s={s} />;
      break;
  }
  return (
    <div class={`panel ${(hud && s.phase === 'vote') || s.phase === 'reward' || s.phase === 'shop' ? 'wide' : ''} phase-${s.phase}`}>
      <div class="panel-body">{body}</div>
      <PartyMini view={view} s={s} onPick={onPick} hud={hud} />
    </div>
  );
}

export const NODE_DESC: Record<string, string> = {
  combat: 'regular monsters',
  elite: 'a strong enemy, better loot',
  trap: 'a dangerous room, everyone decides alone',
  shop: 'buy potions and gear',
  event: 'something strange...',
  campfire: 'rest or train a skill',
  boss: 'the floor boss',
};

function LastFight(props: { s: RunState }) {
  const lf = props.s.lastFight;
  if (!lf || props.s.players.length < 2) return null;
  return (
    <div class="dim small" style={{ marginTop: '6px' }}>
      {tr('contribution')}: {lf.ranking.map((id, i) => `#${i + 1} @${props.s.players.find((p) => p.id === id)?.name} +${lf.gold[id]}G`).join('  ')}
    </div>
  );
}

function PartyMini(props: { view: RoomView; s: RunState; hud: boolean } & ClickProps) {
  const { view, s, hud } = props;
  return (
    <div class="mini">
      <div class="ph">[ {tr('PARTY')} ]</div>
      {s.players.map((p) => {
        const done = view.submitted.includes(p.id);
        const waiting = view.pending.includes(p.id) && !done;
        return (
          <div key={p.id} class="mini-row">
            {hud && <ClassIcon cls={p.cls} size={18} />}
            {view.spectator ? (
              <span class="click name" onClick={() => props.onPick(`@${p.name}`)}>
                @{p.name}
              </span>
            ) : (
              <span class={p.id === view.me.id ? 'me' : ''}>@{p.name}</span>
            )}{' '}
            <span class="dim">{tr(CLASSES[p.cls].name)}</span>{' '}
            <span class={hpClass(p.hp, p.maxHp)}>{bar(p.hp, p.maxHp, 8)}</span> {p.hp}/{p.maxHp} <span class="dim">{p.gold}G</span>{' '}
            {s.phase !== 'result' && (done ? <span class="green">[OK]</span> : waiting ? <span class="yellow">[..]</span> : null)}
          </div>
        );
      })}
    </div>
  );
}

export function MapView(props: { s: RunState }) {
  const { s } = props;
  const rows = s.map.depths.map((row, d) => {
    const cells = row.map((n) => {
      const here = n.id === s.nodeId;
      const next = s.choices.includes(n.id);
      const label = tr(nodeLabel(n.type));
      return here ? `(${label})` : next ? `[${s.choices.indexOf(n.id) + 1}:${label}]` : ` ${label.toLowerCase()} `;
    });
    return `  ${String(d + 1).padStart(2)}  ${cells.join('  ')}`;
  });
  const bossNext = s.choices.includes(s.map.boss.id);
  const boss = tr('BOSS');
  rows.push(`  ${String(s.map.depths.length + 1).padStart(2)}  ${s.nodeId === s.map.boss.id ? `(${boss})` : bossNext ? `[1:${boss}]` : ` ${boss.toLowerCase()} `}`);
  return (
    <pre class="map dim">
      {`  ${tr('FLOOR')} ${s.zone}: ${tr(ZONE_NAMES[s.zone])}\n`}
      {rows.join('\n')}
    </pre>
  );
}

function ResultView(props: { s: RunState }) {
  const { s } = props;
  const r = s.result;
  if (!r) return null;
  const name = (id: string) => '@' + (s.players.find((p) => p.id === id)?.name ?? id);
  return (
    <>
      <div class={`ph ${r.victory ? 'green' : 'red'}`}>{r.victory ? `[ ${tr('BUILD SUCCESSFUL')} ]  ${tr('The dungeon is cleared!')}` : `[ ${tr('BUILD FAILED')} ]  ${tr(r.reason)}`}</div>
      <div class="dim">
        {tr('floor')} {r.zone} / turns {r.turns} / {tr('difficulty')} {s.settings.difficulty} / seed 0x{s.seed.toString(16).toUpperCase()}
      </div>
      <pre class="report">
        {'  player        DMG    TANK   SUP    KILLS  DEATHS\n'}
        {s.players
          .map((p) => {
            const st = r.stats[p.id];
            return `  ${('@' + p.name).padEnd(12)}  ${String(st.dmg).padEnd(6)} ${String(st.tank).padEnd(6)} ${String(st.sup).padEnd(6)} ${String(st.kills).padEnd(6)} ${st.deaths}`;
          })
          .join('\n')}
      </pre>
      {r.titles.map((t) => (
        <div>
          <span class="yellow">{tr(t.title)}</span>: {name(t.playerId)}
        </div>
      ))}
    </>
  );
}

export function LobbyPanel(props: { view: RoomView; art?: boolean } & ClickProps) {
  const { view, onPick } = props;
  const r = view.room;
  return (
    <div class="panel">
      <div class="panel-body">
        <div class="ph">
          [ {tr('LOBBY')} ] {tr('room')} <span class="cyan">{r.code}</span> {r.solo ? tr('SOLO') : `${tr('CO-OP')} ${view.lobby.length}/${r.maxPlayers}`} {tr('difficulty')} {r.difficulty}
          {!r.solo && `  ${tr('timeout')} ${ui(`t.${r.timeout}` as UiKey)}${r.businessHours ? ' ' + tr('(business hours)') : ''}`}
        </div>
        {!r.solo && (
          <div class="dim">
            {tr('invite: share the code')} <span class="cyan">{r.code}</span> {tr('or the URL')} {location.origin}/job/cmd/{r.code}/console
          </div>
        )}
        <div class="classpick" style={{ marginTop: '6px' }}>
          {(['tank', 'dealer', 'healer', 'debuffer'] as const).map((c) => {
            const d = CLASSES[c];
            return (
              <div class={`opt classopt click ${props.art ? 'artpick' : ''} ${view.me.cls === c ? 'chosen' : ''}`} onClick={() => onPick(`!class ${c}`)}>
                {props.art ? <img class="cthumb" src={`/art/${c}.png`} alt="" draggable={false} /> : <ClassIcon cls={c} size={22} />}
                <span class="cyan">[{tr(d.name)}]</span>
                <span class="dim">
                  {'  '}HP {d.hp} ATK {d.atk} DEF {d.def} SPD {d.spd} - {tr(d.role)}. {tr('Passive')}: {tr(d.passive.name)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <div class="mini">
        <div class="ph">[ {tr('PLAYERS')} ]</div>
        {view.lobby.map((p) => (
          <div>
            <span class={p.id === view.me.id ? 'me' : ''}>@{p.name}</span>
            {p.host && <span class="dim"> {tr('(host)')}</span>} <span class="dim">{p.cls ? tr(CLASSES[p.cls].name) : tr('no class')}</span>{' '}
            {p.ready ? <span class="green">[{tr('READY')}]</span> : <span class="yellow">[ .. ]</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function HallView(props: { entries: HallEntry[] }) {
  if (props.entries.length === 0) return <div class="dim">  {tr('(no runs recorded yet)')}</div>;
  return (
    <pre class="report">
      {props.entries
        .map((h) => {
          const party = h.party.map((p) => `${p.name}(${tr(CLASSES[p.cls]?.name ?? p.cls)})`).join(' ');
          const mvp = h.titles[0]?.name ?? '-';
          return `  #${String(h.id).padEnd(4)} ${h.victory ? 'CLEAR ' : 'FAILED'} ${h.difficulty.padEnd(9)} floor ${h.zone}  turns ${String(h.turns).padEnd(4)} MVP @${mvp.padEnd(12)} ${party}`;
        })
        .join('\n')}
    </pre>
  );
}
