import { useState } from 'preact/hooks';
import type { PlayerState, RunState, ShopEntry, UpgradeOption } from '../engine/types';
import type { RoomView } from '../shared/api';
import { tr, ui, type UiKey } from './i18n';

/** How a reward/shop screen is drawn: painted cards, dark HUD cards or ASCII boxes. */
export type PanelMode = 'art' | 'hud' | 'cli';

type CardKind = UpgradeOption['kind'] | ShopEntry['kind'];

/** Card illustration for a reward or shop entry (shop consumables use the potion card). */
export function rewardArt(kind: CardKind): string {
  const k = kind === 'item' ? 'potion' : kind;
  return `/art/card_${k}.jpg`;
}

export const REWARD_ART_FILES = ['card_gear.jpg', 'card_relic.jpg', 'card_skill.jpg', 'card_potion.jpg'];
export const SHOPKEEPER_ART = '/art/shopkeeper.jpg';
export const GREETINGS = 4;

/** Which shopkeeper line greets this visit: stable for one shop, different between shops. */
export function greetIndex(seed: number, nodeId: string, zone: number): number {
  let h = (seed ^ (zone * 2654435761)) >>> 0;
  for (const ch of nodeId) h = (Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0) ^ (h >>> 13);
  return (h >>> 0) % GREETINGS;
}

// ---------------------------------------------------------------- text width helpers (CLI boxes)

function cw(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) ? 2 : 1;
}

/** Display width of a string (Hangul/CJK count as two columns). */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += cw(ch);
  return w;
}

/** Pad (or cut) a string to exactly `w` display columns. */
export function padTo(s: string, w: number): string {
  let out = '';
  let used = 0;
  for (const ch of s) {
    const c = cw(ch);
    if (used + c > w) break;
    out += ch;
    used += c;
  }
  return out + ' '.repeat(w - used);
}

/** Word-wrap to `w` display columns (long words are split). */
export function wrapTo(s: string, w: number, maxLines = 4): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (textWidth(next) <= w) {
      cur = next;
      continue;
    }
    if (cur) lines.push(cur);
    cur = word;
    while (textWidth(cur) > w) {
      let head = '';
      for (const ch of cur) {
        if (textWidth(head + ch) > w) break;
        head += ch;
      }
      lines.push(head);
      cur = cur.slice(head.length);
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    cut[maxLines - 1] = padTo(cut[maxLines - 1], w - 2).trimEnd() + '..';
    return cut;
  }
  return lines;
}

/** Lines of one ASCII card box: `+--- [1] RARE ---+` header, kind, title and wrapped description. */
export function asciiCardParts(n: number, rarity: string, kind: string, title: string, desc: string, w = 28): { top: string; rows: string[]; bottom: string } {
  const head = `--- [${n}] ${rarity} `;
  const top = '+' + head + '-'.repeat(Math.max(0, w - textWidth(head))) + '+';
  const rows = [`[${kind}]`, title, '', ...wrapTo(desc, w - 2, 4)];
  while (rows.length < 7) rows.push('');
  return { top, rows, bottom: '+' + '-'.repeat(w) + '+' };
}

/** The same box as one string (columns padded by display width). */
export function asciiCard(n: number, rarity: string, kind: string, title: string, desc: string, w = 28): string {
  const p = asciiCardParts(n, rarity, kind, title, desc, w);
  return [p.top, ...p.rows.map((r) => `| ${padTo(r, w - 2)} |`), p.bottom].join('\n');
}

/**
 * Draw box rows with the side borders in their own cells, so the right edge stays straight
 * even when a Korean font is not exactly two columns wide.
 */
export function AsciiBox(props: { top: string; rows: preact.ComponentChildren[]; bottom: string; w: number }) {
  return (
    <div class="abox" style={{ width: `${props.w + 2}ch` }}>
      <div>{props.top}</div>
      {props.rows.map((r) => (
        <div class="arow">
          <span>|</span>
          <span class="acell">{r}</span>
          <span>|</span>
        </div>
      ))}
      {props.bottom && <div>{props.bottom}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- icons (HUD)

const ICON_PATHS: Record<string, string> = {
  gear: 'M5 19 L15 9 M13 5 L19 11 M15 9 L17 7 M6 14 L10 18 M4 20 L7 17',
  relic: 'M12 3 L18 9 L12 21 L6 9 Z M6 9 H18 M9 9 L12 21 L15 9',
  skill: 'M13 3 L6 13 H11 L10 21 L18 10 H13 Z',
  potion: 'M10 3 H14 M10 3 V8 L6 15 A4 4 0 0 0 10 20 H14 A4 4 0 0 0 18 15 L14 8 V3 M8 13 H16',
  item: 'M10 3 H14 M10 3 V8 L6 15 A4 4 0 0 0 10 20 H14 A4 4 0 0 0 18 15 L14 8 V3 M8 13 H16',
};

export function KindIcon(props: { kind: CardKind; size?: number }) {
  const s = props.size ?? 28;
  return (
    <svg class={`kicon k-${props.kind}`} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={ICON_PATHS[props.kind] ?? ICON_PATHS.relic} />
    </svg>
  );
}

const kindLabel = (k: CardKind) => ui(`kind.${k}` as UiKey);
const rarLabel = (r: UpgradeOption['rarity']) => ui(`rar.${r}` as UiKey);

// ---------------------------------------------------------------- reward: pick one of three

interface PickProps {
  view: RoomView;
  s: RunState;
  mode: PanelMode;
  onPick: (text: string) => void;
  /** admin spectator: show the cards, no buttons and no clicks */
  readOnly?: boolean;
}

export function RewardCards(props: PickProps) {
  const { view, s, mode, onPick, readOnly } = props;
  const me = s.players.find((p) => p.id === view.me.id);
  const opts = s.rewards[view.me.id] ?? [];
  const cmd = (c: string) => !readOnly && onPick(`!${c}`);
  const canReroll = (s.rerolls[view.me.id] ?? 0) < 1 && (me?.gold ?? 0) >= 30;
  const rerolled = (s.rerolls[view.me.id] ?? 0) >= 1;

  if (opts.length === 0) {
    return (
      <div class={`reward reward-${mode}`}>
        <div class="ph">
          [ {tr('REWARD')} ] <span class="dim">{ui('rewardWait')}</span>
        </div>
      </div>
    );
  }

  const footer = readOnly ? null : (
    <div class="card-actions">
      <span class={`cbtn ${canReroll ? 'click' : 'off'}`} onClick={() => canReroll && cmd('reroll')}>
        {rerolled ? ui('rerolled') : ui('reroll')}
      </span>
      <span class="cbtn click" onClick={() => cmd('skip')}>
        {ui('skip')}
      </span>
      <span class="dim small">
        {ui('gold')}: {me?.gold ?? 0}G
      </span>
    </div>
  );

  if (mode === 'cli') {
    return (
      <div class="reward reward-cli">
        <div class="ph">
          [ {tr('REWARD')} ] <span class="dim">{readOnly ? ui('readOnly') : ui('pickHint')}</span>
        </div>
        <div class="ascii-cards">
          {opts.map((o, i) => (
            <div class={`ascii-card ${readOnly ? '' : 'click'} r-${o.rarity}`} onClick={() => cmd(`pick ${i + 1}`)}>
              <AsciiBox w={28} {...asciiCardParts(i + 1, rarLabel(o.rarity).toUpperCase(), kindLabel(o.kind), tr(o.name), tr(o.desc))} />
            </div>
          ))}
        </div>
        {!readOnly && (
          <div class="opt">
            <span class={`click cyan optbtn ${canReroll ? '' : 'off'}`} onClick={() => canReroll && cmd('reroll')}>
              [reroll]
            </span>
            <span class="dim"> {ui('reroll')}</span>
            {'   '}
            <span class="click cyan optbtn" onClick={() => cmd('skip')}>
              [skip]
            </span>
            <span class="dim"> {ui('skip')}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div class={`reward reward-${mode}`}>
      <div class="ph">
        [ {tr('REWARD')} ] <span class="dim">{readOnly ? ui('readOnly') : ui('rewardTitle')}</span>
      </div>
      <div class="cards3">
        {opts.map((o, i) => (
          <div class={`rcard r-${o.rarity} ${readOnly ? 'ro' : ''}`} key={`${o.kind}:${o.id}:${i}`} onClick={() => cmd(`pick ${i + 1}`)} role="button" tabIndex={0}>
            <div class="rnum">[{i + 1}]</div>
            {mode === 'art' ? (
              <div class="rimg">
                <img src={rewardArt(o.kind)} alt="" draggable={false} />
              </div>
            ) : (
              <div class="ricon">
                <KindIcon kind={o.kind} size={34} />
              </div>
            )}
            <div class="rmeta">
              <span class={`rbadge r-${o.rarity}`}>{rarLabel(o.rarity)}</span>
              <span class="rkind">{kindLabel(o.kind)}</span>
            </div>
            <div class="rtitle">{tr(o.name)}</div>
            <div class="rdesc">{tr(o.desc)}</div>
          </div>
        ))}
      </div>
      {footer}
    </div>
  );
}

// ---------------------------------------------------------------- shop: shopkeeper and stall

/** Stock as it was when this shop opened, so bought entries can stay on the cloth as SOLD. */
const stallSnapshots = new Map<string, ShopEntry[]>();

interface StallSlot {
  e: ShopEntry;
  /** 1-based index into the live stock, or 0 when already bought */
  idx: number;
}

/** Match the opening stock against the live stock: entries missing from the live stock are SOLD. */
export function stallSlots(opening: ShopEntry[], live: ShopEntry[]): StallSlot[] {
  const used = new Set<number>();
  return opening.map((e) => {
    const i = live.findIndex((x, j) => !used.has(j) && x.kind === e.kind && x.id === e.id && x.price === e.price);
    if (i < 0) return { e, idx: 0 };
    used.add(i);
    return { e, idx: i + 1 };
  });
}

function blocked(e: ShopEntry, me: PlayerState | undefined, rested: boolean): string | null {
  if (rested) return ui('shopRested');
  if (!me) return null;
  if (me.gold < e.price) return ui('noGold');
  if (e.kind === 'item' && me.items.length >= 3) return ui('bagFull');
  return null;
}

export function ShopStall(props: PickProps) {
  const { view, s, mode, onPick, readOnly } = props;
  const me = s.players.find((p) => p.id === view.me.id);
  const live = s.shop[view.me.id] ?? [];
  const key = `${view.room.code}:${view.me.id}:${s.zone}:${s.nodeId}`;
  let opening = stallSnapshots.get(key);
  if (!opening || live.some((x) => !opening!.some((o) => o.kind === x.kind && o.id === x.id))) {
    opening = live.slice();
    stallSnapshots.set(key, opening);
  }
  const slots = stallSlots(opening, live);
  const rested = s.shopRested.includes(view.me.id);
  const greet = ui(`greet.${greetIndex(s.seed, s.nodeId ?? '', s.zone)}` as UiKey);
  const cmd = (c: string) => !readOnly && onPick(`!${c}`);
  const status = `${ui('gold')}: ${me?.gold ?? 0}G  ${ui('bag')}: ${me?.items.length ?? 0}/3`;

  if (mode === 'cli') {
    const W = 52;
    const line = '+' + '-'.repeat(W) + '+';
    const top = '+--- SHOP STALL ' + '-'.repeat(W - 15) + '+';
    return (
      <div class="shop shop-cli">
        <div class="ph">
          [ {tr('SHOP')} ] <span class="dim">{status}</span>
        </div>
        <div class="greet-cli">&gt; "{greet}"</div>
        <div class="ascii-table">
          <AsciiBox
            w={W}
            top={top}
            bottom={line}
            rows={slots.flatMap(({ e, idx }, i) => {
              const why = idx ? blocked(e, me, rested) : null;
              const price = idx ? `${e.price}G` : ui('sold');
              const cls = `trow ${idx && !why && !readOnly ? 'click' : 'off'} ${idx ? '' : 'sold'}`;
              const buy = () => idx && !why && cmd(`buy ${idx}`);
              return [
                <span class={cls} onClick={buy} title={why ?? ''}>
                  <span class="tc n">{i + 1}</span>
                  <span class="tc name">{tr(e.name)}</span>
                  <span class="tc kind">{kindLabel(e.kind)}</span>
                  <span class={`tc price ${idx && !why ? 'yellow' : idx ? 'red' : ''}`}>{price}</span>
                </span>,
                <span class={`${cls} dim`} onClick={buy}>
                  {'   '}
                  {tr(e.desc)}
                  {why ? ` (${why})` : ''}
                </span>,
              ];
            })}
          />
        </div>
        {!readOnly && (
          <div class="opt">
            <span class={`click cyan optbtn ${rested ? 'off' : ''}`} onClick={() => !rested && cmd('rest')}>
              [rest]
            </span>
            <span class="dim"> {ui('shopRest')}</span>
            {'   '}
            <span class="click cyan optbtn" onClick={() => cmd('leave')}>
              [leave]
            </span>
            <span class="dim"> {ui('shopLeave')}</span>
          </div>
        )}
        {!readOnly && <div class="dim small">{ui('buyHint')}</div>}
      </div>
    );
  }

  return (
    <div class={`shop shop-${mode}`}>
      {mode === 'art' ? (
        <div class="shop-banner">
          <img src={SHOPKEEPER_ART} alt="" draggable={false} />
          <div class="shop-vignette" />
          <div class="shop-greet">
            <span class="who">{tr('SHOP')}</span>
            <span class="say">"{greet}"</span>
          </div>
        </div>
      ) : (
        <div class="shop-greet-hud">
          <KindIcon kind="relic" size={22} />
          <span class="say">"{greet}"</span>
        </div>
      )}
      <div class="ph">
        [ {ui('shopTitle')} ] <span class="dim">{status}</span>
      </div>
      <div class="stall">
        {slots.map(({ e, idx }, i) => {
          const why = idx ? blocked(e, me, rested) : null;
          return (
            <div class={`scard ${idx ? '' : 'sold'} ${why ? 'off' : ''} ${readOnly ? 'ro' : ''}`} key={`${e.kind}:${e.id}:${i}`} title={why ?? ''} onClick={() => idx && !why && cmd(`buy ${idx}`)} role="button">
              {mode === 'art' ? (
                <div class="simg">
                  <img src={rewardArt(e.kind)} alt="" draggable={false} />
                </div>
              ) : (
                <div class="ricon">
                  <KindIcon kind={e.kind} size={28} />
                </div>
              )}
              <div class="sbody">
                <div class="stitle">
                  {tr(e.name)} <span class="rkind">{kindLabel(e.kind)}</span>
                </div>
                <div class="rdesc">{tr(e.desc)}</div>
              </div>
              <div class="sprice">{idx ? <span class={why ? 'red' : 'gold'}>{e.price}G</span> : <span class="soldtag">{ui('sold')}</span>}</div>
              {idx > 0 && why && <div class="swhy">{why}</div>}
            </div>
          );
        })}
      </div>
      {!readOnly && (
        <div class="card-actions">
          <span class={`cbtn ${rested ? 'off' : 'click'}`} onClick={() => !rested && cmd('rest')}>
            {ui('shopRest')}
          </span>
          <span class="cbtn click" onClick={() => cmd('leave')}>
            {ui('shopLeave')}
          </span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- admin spectator: every hero's rewards / shop

const SHOP_OPEN_RE = /^A traveling merchant sets up shop\./;
const BOUGHT_RE = /^@(.+) bought \[(.+)\] for (\d+)G$/;

/** What `name` bought at the current shop, read from the log (oldest first). */
export function shopPurchases(s: RunState, name: string): { name: string; price: number }[] {
  let start = -1;
  for (let i = s.log.length - 1; i >= 0; i--) {
    if (SHOP_OPEN_RE.test(s.log[i].text)) {
      start = i;
      break;
    }
  }
  if (start < 0) return [];
  const out: { name: string; price: number }[] = [];
  for (const e of s.log.slice(start + 1)) {
    const m = BOUGHT_RE.exec(e.text);
    if (m && m[1] === name) out.push({ name: m[2], price: Number(m[3]) });
  }
  return out;
}

/** Per-hero status on the reward / shop screen: still choosing or done. */
export function spectatorStatus(view: RoomView, s: RunState, pid: string): 'waiting' | 'done' {
  if (view.submitted.includes(pid)) return 'done';
  if (s.phase === 'reward' && (s.rewards[pid] ?? []).length === 0) return 'done';
  return view.pending.includes(pid) ? 'waiting' : 'done';
}

/** Admin spectator: tabs per hero showing their reward cards or shop stock, read only. */
export function SpectatorPhase(props: { view: RoomView; s: RunState; mode: PanelMode }) {
  const { view, s, mode } = props;
  const heroes = s.players.filter((p) => !p.left);
  const [sel, setSel] = useState<string | null>(null);
  const cur = heroes.find((p) => p.id === sel) ?? heroes[0];
  if (!cur) return null;
  const as: RoomView = { ...view, me: { ...view.me, id: cur.id } };
  const st = spectatorStatus(view, s, cur.id);
  const bought = s.phase === 'shop' ? shopPurchases(s, cur.name) : [];
  return (
    <div class="spec-phase">
      <div class="spec-tabs">
        {heroes.map((p) => {
          const ps = spectatorStatus(view, s, p.id);
          return (
            <span key={p.id} class={`tb spec-tab ${p.id === cur.id ? 'on' : ''}`} onClick={() => setSel(p.id)}>
              @{p.name} <span class={ps === 'done' ? 'green' : 'yellow'}>[{ui(ps === 'done' ? 'specDone' : 'specWaiting')}]</span>
              {s.phase === 'shop' && <span class="dim"> {p.gold}G</span>}
            </span>
          );
        })}
        <span class="dim small"> {ui('readOnly')}</span>
      </div>
      {s.phase === 'reward' ? (
        <>
          {st === 'done' && (
            <div class="ph">
              [ {tr('REWARD')} ] <span class="green">@{cur.name}: {ui('specPicked')}</span>
            </div>
          )}
          {(s.rewards[cur.id] ?? []).length > 0 && <RewardCards view={as} s={s} mode={mode} onPick={() => {}} readOnly />}
        </>
      ) : (
        <>
          <ShopStall view={as} s={s} mode={mode} onPick={() => {}} readOnly />
          <div class="spec-bought">
            <span class="dim">{ui('specBought', { name: '@' + cur.name })}: </span>
            {bought.length ? bought.map((b) => `${tr(b.name)} (${b.price}G)`).join(', ') : <span class="dim">{ui('specNone')}</span>}
            {s.shopRested.includes(cur.id) && <span class="green"> [{ui('specRested')}]</span>}
            {st === 'done' && <span class="green"> [{ui('specLeft')}]</span>}
          </div>
        </>
      )}
    </div>
  );
}
