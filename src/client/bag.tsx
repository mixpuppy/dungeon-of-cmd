// Bag: inventory and character sheet (consumables, gear, relics, skill upgrades).
import { CLASSES, CONSUMABLES, GEAR, RELICS, skillCooldown, skillMpCost } from '../engine';
import type { PlayerState, RunState } from '../engine/types';
import type { RoomView } from '../shared/api';
import { tr, ui, type UiKey } from './i18n';
import { ClassIcon } from './icons';
import { AsciiBox, KindIcon, padTo, wrapTo, type PanelMode } from './stall';

export const BAG_SLOTS = 3;

/** Can I use an item right now (combat, my action not yet submitted, alive, playback finished)? */
export function canUseItems(view: RoomView | null, s: RunState | null, playing: boolean): boolean {
  if (!view || !s || s.phase !== 'combat' || playing) return false;
  const me = s.players.find((p) => p.id === view.me.id);
  return !!me && me.alive && !me.left && view.pending.includes(me.id) && !view.submitted.includes(me.id);
}

export interface BagItem {
  slot: number; // 1-based
  id: string;
  name: string;
  desc: string;
  target: 'self' | 'ally';
}

export interface BagSkill {
  slot: number;
  name: string;
  lv: number;
  mp: number;
  cd: number;
  left: number; // turns until ready
  desc: string;
}

export interface BagEquip {
  kind: 'gear' | 'relic';
  id: string;
  name: string;
  rarity: 'common' | 'rare' | 'legendary';
  desc: string;
}

/** Everything the bag shows, independent of how it is drawn. */
export function bagData(p: PlayerState) {
  const c = CLASSES[p.cls];
  const items: (BagItem | null)[] = [];
  for (let i = 0; i < BAG_SLOTS; i++) {
    const id = p.items[i];
    const d = id ? CONSUMABLES[id] : null;
    items.push(d ? { slot: i + 1, id, name: d.name, desc: d.desc, target: d.target } : null);
  }
  const equips: BagEquip[] = [
    ...p.gear.filter((g) => GEAR[g]).map((g) => ({ kind: 'gear' as const, id: g, name: GEAR[g].name, rarity: GEAR[g].rarity, desc: GEAR[g].desc })),
    ...p.relics.filter((r) => RELICS[r]).map((r) => ({ kind: 'relic' as const, id: r, name: RELICS[r].name, rarity: RELICS[r].rarity, desc: RELICS[r].desc })),
  ];
  const skills: BagSkill[] = c.skills.map((sk, i) => ({
    slot: i + 1,
    name: sk.name,
    lv: p.skillLv[i] ?? 0,
    mp: skillMpCost(p, i + 1),
    cd: skillCooldown(sk, p.skillLv[i] ?? 0),
    left: p.cooldowns[i] ?? 0,
    desc: sk.desc,
  }));
  return { cls: c, items, equips, skills };
}

/** Inventory table rows for the CLI view: section headers (`+--- ITEMS ---+`) and content rows. */
export function bagRows(p: PlayerState, W = 60): { head: string; rows: string[] }[] {
  const { cls, items, equips, skills } = bagData(p);
  const head = (t: string) => '+--- ' + t + ' ' + '-'.repeat(Math.max(0, W - 5 - t.length)) + '+';
  return [
    {
      head: head('INVENTORY'),
      rows: [
        `@${p.name}  ${tr(cls.name)}  ${ui('gold')} ${p.gold}G`,
        `HP ${p.hp}/${p.maxHp}  SHD ${p.shield}  MP ${p.mp}/10 (+${p.mpRegen})  ATK ${p.atk}  DEF ${p.def}  SPD ${p.spd}`,
        `${ui('passive')}: ${tr(cls.passive.name)}`,
        ...wrapTo(tr(cls.passive.desc), W - 6, 3).map((l) => `  ${l}`),
      ],
    },
    { head: head('ITEMS'), rows: items.map((it, i) => (it ? `[${i + 1}] ${tr(it.name)} - ${tr(it.desc)}` : `[${i + 1}] (${ui('empty')})`)) },
    {
      head: head('GEAR / RELICS'),
      rows: equips.length ? equips.map((e) => `${ui(`kind.${e.kind}` as UiKey)} ${tr(e.name)} [${ui(`rar.${e.rarity}` as UiKey)}] ${tr(e.desc)}`) : [ui('noEquip')],
    },
    { head: head('SKILLS'), rows: skills.map((sk) => `s${sk.slot} ${tr(sk.name)}${sk.lv ? ` +${sk.lv}` : ''}  MP ${sk.mp}  CD ${sk.cd}${sk.left ? ` (${ui('cdLeft', { n: sk.left })})` : ''}`) },
  ];
}

/** Plain-text inventory table (columns padded by display width). */
export function bagTable(p: PlayerState, W = 60): string {
  const out: string[] = [];
  for (const s of bagRows(p, W)) out.push(s.head, ...s.rows.map((r) => `| ${padTo(r, W - 2)} |`));
  out.push('+' + '-'.repeat(W) + '+');
  return out.join('\n');
}

interface BagProps {
  view: RoomView;
  s: RunState;
  mode: PanelMode;
  canUse: boolean;
  onUse: (slot: number, target: 'self' | 'ally') => void;
  onClose: () => void;
  /** whose bag to show (admin spectator); default: mine */
  playerId?: string;
  /** extra controls in the title row (admin kick) */
  extra?: preact.ComponentChildren;
}

export function BagPanel(props: BagProps) {
  const { view, s, mode, canUse, onUse, onClose } = props;
  const p = s.players.find((x) => x.id === (props.playerId ?? view.me.id));
  if (!p) return null;
  const { cls, items, equips, skills } = bagData(p);
  const close = (
    <span class="bag-tools">
      {props.playerId && props.playerId !== view.me.id && <span class="dim small">@{p.name} ({ui('readOnly')})</span>}
      {props.extra}
      <span class="tb bag-close click" onClick={onClose}>
        {ui('close')}
      </span>
    </span>
  );

  if (mode === 'cli') {
    return (
      <div class="bag bag-cli">
        <div class="ph">
          [ {ui('bagTitle')} ] {close}
        </div>
        <div class="bag-table">
          {bagRows(p).map((sec, i, all) => (
            <AsciiBox w={60} top={sec.head} rows={sec.rows} bottom={i === all.length - 1 ? '+' + '-'.repeat(60) + '+' : ''} />
          ))}
        </div>
        {canUse && (
          <div class="opt">
            {items.map((it) =>
              it ? (
                <span>
                  <span class="click cyan optbtn" onClick={() => onUse(it.slot, it.target)}>
                    [use {it.slot}]
                  </span>{' '}
                </span>
              ) : null,
            )}
          </div>
        )}
      </div>
    );
  }

  const stat = (k: string, v: string | number, c = '') => (
    <div class={`bstat ${c}`}>
      <span class="k">{k}</span>
      <span class="v">{v}</span>
    </div>
  );
  return (
    <div class={`bag bag-${mode}`}>
      <div class="ph">
        [ {ui('bagTitle')} ] {close}
      </div>
      <div class="bag-grid">
        <section class="bag-sheet">
          <div class="bag-who">
            {mode === 'art' ? <img class="bag-portrait" src={`/art/${p.cls}.png`} alt="" draggable={false} /> : <ClassIcon cls={p.cls} size={40} />}
            <div>
              <div class="bag-name">@{p.name}</div>
              <div class="dim">{tr(cls.name)}</div>
            </div>
          </div>
          <div class="bag-stats">
            {stat('HP', `${p.hp}/${p.maxHp}`, 'hp')}
            {stat(ui('shieldLbl'), p.shield, 'shd')}
            {stat('MP', `${p.mp}/10 (+${p.mpRegen})`, 'mp')}
            {stat('ATK', p.atk)}
            {stat('DEF', p.def)}
            {stat('SPD', p.spd)}
            {stat(ui('gold'), `${p.gold}G`, 'gold')}
          </div>
          <div class="bag-passive">
            <span class="yellow">{ui('passive')}</span> {tr(cls.passive.name)}
            <div class="dim small">{tr(cls.passive.desc)}</div>
          </div>
        </section>
        <section>
          <div class="bag-h">
            {ui('consumables')} <span class="dim">({p.items.length}/{BAG_SLOTS})</span>
          </div>
          <div class="bag-slots">
            {items.map((it, i) =>
              it ? (
                <div class="bslot">
                  <KindIcon kind="item" size={22} />
                  <div class="bslot-body">
                    <div class="stitle">
                      [{i + 1}] {tr(it.name)}
                    </div>
                    <div class="rdesc">{tr(it.desc)}</div>
                  </div>
                  <span class={`cbtn ${canUse ? 'click' : 'off'}`} title={canUse ? '' : ui('useWhen')} onClick={() => canUse && onUse(it.slot, it.target)}>
                    {ui('use')}
                  </span>
                </div>
              ) : (
                <div class="bslot empty">
                  <span class="dim">
                    [{i + 1}] {ui('empty')}
                  </span>
                </div>
              ),
            )}
          </div>
          {!canUse && !props.playerId && p.items.length > 0 && <div class="dim small">{ui('useWhen')}</div>}
          <div class="bag-h">{ui('gearRelics')}</div>
          {equips.length === 0 && <div class="dim small">{ui('noEquip')}</div>}
          <div class="bag-equips">
            {equips.map((e) => (
              <div class={`bequip r-${e.rarity}`}>
                <KindIcon kind={e.kind} size={20} />
                <span class={`rbadge r-${e.rarity}`}>{ui(`rar.${e.rarity}` as UiKey)}</span>
                <span class="stitle">{tr(e.name)}</span>
                <span class="rkind">{ui(`kind.${e.kind}` as UiKey)}</span>
                <span class="rdesc">{tr(e.desc)}</span>
              </div>
            ))}
          </div>
        </section>
        <section>
          <div class="bag-h">{ui('skillsUp')}</div>
          <div class="bag-skills">
            {skills.map((sk) => (
              <div class="bskill">
                <div>
                  <span class="cyan">S{sk.slot}</span> <span class="stitle">{tr(sk.name)}</span> {sk.lv > 0 && <span class="green">+{sk.lv}</span>}
                </div>
                <div class="small">
                  <span class="blue">MP {sk.mp}</span> <span class="dim">CD {sk.cd}</span> {sk.left > 0 ? <span class="yellow">{ui('cdLeft', { n: sk.left })}</span> : <span class="green">{ui('ready')}</span>}
                </div>
                <div class="rdesc">{tr(sk.desc)}</div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
