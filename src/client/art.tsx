// ART view: a side-view 2D battle stage with painted sprites (party on the left, monsters on the right).
import { useLayoutEffect, useRef } from 'preact/hooks';
import { CLASSES } from '../engine';
import type { ClassId, EnemyState, PlayerState, RunState } from '../engine/types';
import type { RoomView } from '../shared/api';
import { Bar, Floats, IntentRow, Tag, enemyTags, playerTags, type FloatNum, type TargetMode } from './hud';
import { tr } from './i18n';
import { CAST_LEAD, FLIGHT_MS, MELEE_IMPACT, MELEE_MS, type Motion } from './motion';
import type { Flash, HpOverride } from './panels';

/** Sprite file and size class (relative to a hero) for every monster kind. */
const MONSTER_ART: Record<string, { src: string; scale: number; fly?: boolean }> = {
  goblin_raider: { src: 'goblin_raider', scale: 0.84 },
  skeleton_minion: { src: 'skeleton', scale: 0.78 },
  shadow_bat: { src: 'shadow_bat', scale: 0.82, fly: true },
  skeleton: { src: 'skeleton', scale: 0.96 },
  giant_spider: { src: 'giant_spider', scale: 0.98 },
  venom_slime: { src: 'venom_slime', scale: 0.94 },
  stone_golem: { src: 'stone_golem', scale: 1.2 },
  gargoyle: { src: 'gargoyle', scale: 1.16 },
  orc_warlord: { src: 'orc_warlord', scale: 1.36 },
  death_knight: { src: 'death_knight', scale: 1.38 },
  ancient_lich: { src: 'ancient_lich', scale: 1.4, fly: true },
};

export const ART_FILES = ['tank', 'dealer', 'healer', 'debuffer', 'goblin_raider', 'skeleton', 'giant_spider', 'shadow_bat', 'venom_slime', 'stone_golem', 'gargoyle', 'orc_warlord', 'death_knight', 'ancient_lich'];

export function classArt(cls: ClassId): string {
  return `/art/${cls}.png`;
}
export function monsterArt(kind: string): { src: string; scale: number; fly: boolean } {
  const m = MONSTER_ART[kind] ?? { src: 'goblin_raider', scale: 1 };
  return { src: `/art/${m.src}.png`, scale: m.scale, fly: !!m.fly };
}

/** Who acts in a log line ("@kim >> [...]" or "e2 Skeleton >> [...]"), for the lunge animation. */
export function actorOf(text: string, s: RunState | null): string | null {
  if (!s || /\[Defend\]/.test(text)) return null;
  const p = /^@(\S+) >> \[/.exec(text);
  if (p) return s.players.find((x) => x.name === p[1])?.id ?? null;
  const e = /^(e\d+) .+? >> \[/.exec(text);
  return e ? e[1] : null;
}

/** Base sprite height for a side with n units, so four heroes still fit next to a boss. */
function baseSize(n: number): number {
  return n <= 2 ? 132 : n === 3 ? 116 : 100;
}

interface StageProps {
  view: RoomView;
  s: RunState;
  over: HpOverride;
  flash: Flash;
  floats: FloatNum[];
  motions: Motion[];
  target: TargetMode;
  onCard: (id: string, enemy: boolean) => void;
}

function motionOf(fx: string | undefined): string {
  if (fx === 'hit' || fx === 'crit' || fx === 'kill') return 'm-hit';
  if (fx === 'heal') return 'm-heal';
  if (fx === 'shield') return 'm-shield';
  if (fx === 'status') return 'm-status';
  return '';
}

export function ArtStage(props: StageProps) {
  const { s, motions } = props;
  const pb = baseSize(s.players.length);
  const eb = baseSize(Math.max(2, s.enemies.length));
  const stage = useRef<HTMLDivElement>(null);
  const fxLayer = useRef<HTMLDivElement>(null);
  const played = useRef(motions.length ? motions[motions.length - 1].key : 0);
  useLayoutEffect(() => {
    for (const m of motions) {
      if (m.key <= played.current) continue;
      played.current = m.key;
      if (stage.current && fxLayer.current) playMotion(stage.current, fxLayer.current, m);
    }
  }, [motions]);
  return (
    <div class="art-stage" ref={stage}>
      <div class="art-floor" />
      <div class="fx-layer" ref={fxLayer} />
      <div class="art-side allies" style={{ '--n': Math.max(2, s.players.length) }}>
        {s.players.map((p, i) => (
          <AllyUnit key={p.id} p={p} i={i} base={pb} {...props} />
        ))}
      </div>
      <div class="art-side foes" style={{ '--n': Math.max(2, s.enemies.length) * 1.1 }}>
        {s.enemies.map((e, i) => (
          <FoeUnit key={e.uid} e={e} i={i} base={eb} {...props} />
        ))}
      </div>
    </div>
  );
}

function AllyUnit(props: StageProps & { p: PlayerState; i: number; base: number }) {
  const { p, i, base, view, over, flash, floats, target, onCard } = props;
  const hp = over[p.id]?.hp ?? p.hp;
  const shield = over[p.id]?.shield ?? p.shield;
  const dead = hp <= 0 || !p.alive;
  const me = p.id === view.me.id;
  const done = view.submitted.includes(p.id);
  const waiting = view.pending.includes(p.id) && !done;
  const pick = target?.kind === 'ally' && !dead;
  const size = base;
  const tags = playerTags(p);
  return (
    <div
      data-uid={p.id}
      class={`aunit ally ${me ? 'me' : ''} ${dead ? 'dead' : ''} ${p.left ? 'left' : ''} ${pick ? 'pickable' : ''}`}
      style={{ '--sz': `${size}px`, '--dl': `${(i * 0.37) % 1.6}s` }}
      onClick={() => onCard(p.id, false)}
    >
      <div class="anext">{p.left ? <span class="st bad">{tr('LEFT')}</span> : dead ? <span class="st bad">{tr('DOWN')}</span> : done ? <span class="st ok">{tr('READY')}</span> : waiting ? <span class="st wait">...</span> : null}</div>
      <div class={`abody ${motionOf(flash[p.id])}`}>
        <div class="ashadow" />
        <img class="asprite idle" src={classArt(p.cls)} alt="" draggable={false} />
      </div>
      <Floats id={p.id} floats={floats} />
      <div class="ainfo">
        <div class="anm">
          <span class={me ? 'me' : ''}>@{p.name}</span> <span class="dim">{tr(CLASSES[p.cls].name)}</span>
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
      </div>
    </div>
  );
}

function FoeUnit(props: StageProps & { e: EnemyState; i: number; base: number }) {
  const { e, s, i, base, over, flash, floats, target, onCard } = props;
  const hp = over[e.uid]?.hp ?? e.hp;
  const dead = hp <= 0 || !e.alive;
  const pick = target?.kind === 'enemy' && !dead;
  const art = monsterArt(e.kind);
  const size = Math.round(base * art.scale * (e.mutation === 'Giant' ? 1.08 : 1));
  const tags = enemyTags(e);
  return (
    <div
      data-uid={e.uid}
      class={`aunit foe ${e.boss ? 'boss' : ''} ${e.elite ? 'elite' : ''} ${dead ? 'dead' : ''} ${pick ? 'pickable' : ''}`}
      style={{ '--sz': `${size}px`, '--dl': `${(i * 0.53 + 0.2) % 1.7}s` }}
      onClick={() => onCard(e.uid, true)}
    >
      <div class="anext">
        {dead ? (
          <div class="defeated">{tr('DEFEATED')}</div>
        ) : (
          <>
            {e.intent ? <IntentRow s={s} e={e} it={e.intent} /> : <div class="intent dim">{tr('NEXT')}: --</div>}
            {e.secondary && <IntentRow s={s} e={e} it={e.secondary} second />}
          </>
        )}
      </div>
      <div class={`abody ${motionOf(flash[e.uid])}`}>
        <div class="ashadow" />
        <img class={`asprite ${art.fly ? 'fly' : 'idle'}`} src={art.src} alt="" draggable={false} />
      </div>
      <Floats id={e.uid} floats={floats} />
      <div class="ainfo">
        <div class="anm">
          <span class="uid">{e.uid}</span> {tr(e.name)}
          {(e.boss || e.elite) && <span class={e.boss ? 'red' : 'yellow'}> {e.boss ? tr('BOSS') : tr('ELITE')}</span>}
        </div>
        <Bar kind="hp" cur={Math.max(0, hp)} max={e.maxHp} label={`HP ${Math.max(0, hp)}/${e.maxHp}`} />
        {tags.length > 0 && (
          <div class="tags">
            {tags.map((x) => (
              <Tag text={x.t} bad={x.bad} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- motion player (imperative, runs inside the stage)

interface Pt {
  x: number;
  y: number;
  w: number;
  h: number;
}

function centerOf(stage: HTMLElement, id: string): Pt | null {
  const el = stage.querySelector(`[data-uid="${id}"] .abody`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const s = stage.getBoundingClientRect();
  return { x: r.left - s.left + r.width / 2, y: r.top - s.top + r.height / 2, w: r.width, h: r.height };
}

function bodyOf(stage: HTMLElement, id: string): HTMLElement | null {
  return stage.querySelector(`[data-uid="${id}"] .abody`);
}

function spawn(layer: HTMLElement, cls: string, at: Pt, html = ''): HTMLElement {
  const d = document.createElement('div');
  d.className = cls;
  d.style.left = `${at.x}px`;
  d.style.top = `${at.y}px`;
  d.innerHTML = html;
  layer.appendChild(d);
  return d;
}

const SLASH_SVG =
  '<svg viewBox="0 0 100 100" width="100%" height="100%"><path d="M12 84 L88 14" stroke="#f3e6c8" stroke-width="5" stroke-linecap="round"/><path d="M22 92 L92 30" stroke="#d27a74" stroke-width="2.5" stroke-linecap="round" opacity="0.8"/><path d="M8 70 L70 8" stroke="#ffffff" stroke-width="1.5" stroke-linecap="round" opacity="0.6"/></svg>';
const SHOCK_SVG = '<svg viewBox="0 0 100 100" width="100%" height="100%"><ellipse cx="50" cy="60" rx="46" ry="16" fill="none" stroke="#e0c08a" stroke-width="4"/><ellipse cx="50" cy="60" rx="30" ry="10" fill="none" stroke="#f3e6c8" stroke-width="2"/></svg>';

/** Melee: dash next to the target, strike, come back. Ranged: lean forward and launch projectiles. */
function playMotion(stage: HTMLElement, layer: HTMLElement, m: Motion): void {
  const from = centerOf(stage, m.actor);
  const body = bodyOf(stage, m.actor);
  if (!from || !body) return;
  const dir = m.ally ? 1 : -1;
  const pts = m.targets.map((t) => centerOf(stage, t)).filter((p): p is Pt => !!p);
  const side = body.closest('.art-side') as HTMLElement | null;
  const lift = () => {
    if (side) side.style.zIndex = '4';
    window.setTimeout(() => side && (side.style.zIndex = ''), MELEE_MS + 40);
  };
  if (m.kind === 'melee' && pts.length) {
    // Stop just in front of the target (or the middle of the enemy line for sweeps).
    const goal = m.aoe ? { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length } : pts[0];
    const gap = Math.max(50, Math.min(70, (pts[0].w + from.w) * 0.32));
    const dx = goal.x - from.x - dir * gap;
    const dy = (goal.y - from.y) * 0.6;
    lift();
    body.animate(
      [
        { transform: 'translate(0, 0)' },
        { transform: `translate(${dx}px, ${dy}px)`, offset: 0.4 },
        { transform: `translate(${dx + dir * 6}px, ${dy}px)`, offset: 0.55 },
        { transform: 'translate(0, 0)' },
      ],
      { duration: MELEE_MS, easing: 'cubic-bezier(.3,.7,.4,1)' },
    );
    window.setTimeout(() => {
      for (const p of pts) {
        const fx = spawn(layer, m.aoe ? 'fx-shock' : 'fx-slash', p, m.aoe ? SHOCK_SVG : SLASH_SVG);
        fx.style.setProperty('--fs', `${Math.max(70, p.w * 0.8)}px`);
        if (dir < 0) fx.classList.add('flip');
        window.setTimeout(() => fx.remove(), 360);
      }
    }, MELEE_IMPACT - 20);
    return;
  }
  // Ranged / support: a short cast, then projectiles from caster to each target.
  body.animate(
    [
      { transform: 'translate(0, 0)', filter: 'brightness(1)' },
      { transform: `translate(${dir * 8}px, -2px) rotate(${dir * 3}deg)`, filter: 'brightness(1.35)', offset: 0.35 },
      { transform: 'translate(0, 0)', filter: 'brightness(1)' },
    ],
    { duration: 320, easing: 'ease-out' },
  );
  if (!pts.length || m.kind === 'cast') return;
  window.setTimeout(() => {
    const start = { x: from.x + dir * from.w * 0.22, y: from.y - from.h * 0.08 };
    for (const p of pts) {
      const orb = spawn(layer, `fx-orb k-${m.kind}`, { ...start, w: 0, h: 0 });
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      const arc = -Math.min(60, Math.abs(dx) * 0.18);
      orb.animate(
        [
          { transform: 'translate(-50%, -50%) scale(0.6)', opacity: 0.4 },
          { transform: `translate(calc(-50% + ${dx / 2}px), calc(-50% + ${dy / 2 + arc}px)) scale(1)`, opacity: 1, offset: 0.5 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.9)`, opacity: 1 },
        ],
        { duration: FLIGHT_MS, easing: 'ease-in' },
      );
      window.setTimeout(() => {
        orb.remove();
        const burst = spawn(layer, `fx-burst k-${m.kind}`, p);
        window.setTimeout(() => burst.remove(), 380);
      }, FLIGHT_MS);
    }
  }, CAST_LEAD);
}
