// Minimal line icons (stroke = currentColor). Kept deliberately plain: no fills, no glow.
import type { ComponentChildren } from 'preact';

function Svg(props: { size?: number; children: ComponentChildren; cls?: string }) {
  const s = props.size ?? 36;
  return (
    <svg class={`ico ${props.cls ?? ''}`} width={s} height={s} viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {props.children}
    </svg>
  );
}

// ---------------------------------------------------------------- classes

const CLASS_PATHS: Record<string, ComponentChildren> = {
  tank: (
    <>
      <path d="M16 4l10 4v7c0 7-5 11-10 13C11 26 6 22 6 15V8z" />
      <path d="M16 9v14M11 14h10" />
    </>
  ),
  dealer: (
    <>
      <path d="M22 4l6 0 0 6-13 13-6-6z" />
      <path d="M9 17l-3 3 2 2-2 4 4-2 2 2 3-3" />
      <path d="M19 9l4 4" />
    </>
  ),
  healer: (
    <>
      <path d="M13 6h6v7h7v6h-7v7h-6v-7H6v-6h7z" />
    </>
  ),
  debuffer: (
    <>
      <path d="M4 16c3-5 7-8 12-8s9 3 12 8c-3 5-7 8-12 8s-9-3-12-8z" />
      <circle cx="16" cy="16" r="3.5" />
      <path d="M16 4v2M16 26v2" />
    </>
  ),
};

export function ClassIcon(props: { cls: string; size?: number }) {
  return <Svg size={props.size}>{CLASS_PATHS[props.cls] ?? <circle cx="16" cy="16" r="10" />}</Svg>;
}

// ---------------------------------------------------------------- monsters

const MONSTER_PATHS: Record<string, ComponentChildren> = {
  goblin_raider: (
    <>
      <path d="M9 13c0-4 3-7 7-7s7 3 7 7v4c0 4-3 7-7 7s-7-3-7-7z" />
      <path d="M9 13L3 9l5 8M23 13l6-4-5 8" />
      <path d="M13 14h.01M19 14h.01M13 20l3-1 3 1" />
    </>
  ),
  skeleton: (
    <>
      <path d="M8 14a8 8 0 0116 0v4l-2 2v4H10v-4l-2-2z" />
      <circle cx="12.5" cy="15" r="2" />
      <circle cx="19.5" cy="15" r="2" />
      <path d="M16 18v2M13 24v-2M16 24v-2M19 24v-2" />
    </>
  ),
  skeleton_minion: (
    <>
      <path d="M10 15a6 6 0 0112 0v3l-1.5 1.5V23h-9v-3.5L10 18z" />
      <circle cx="13.5" cy="15.5" r="1.4" />
      <circle cx="18.5" cy="15.5" r="1.4" />
    </>
  ),
  giant_spider: (
    <>
      <ellipse cx="16" cy="17" rx="5" ry="6" />
      <circle cx="16" cy="9" r="3" />
      <path d="M11 14L5 9M11 17H4M11 20l-6 5M21 14l6-5M21 17h7M21 20l6 5" />
    </>
  ),
  shadow_bat: (
    <>
      <path d="M16 12c-2 0-3 2-3 4s1 4 3 4 3-2 3-4-1-4-3-4z" />
      <path d="M13 15c-3-3-7-4-10-2 2 1 3 3 3 5 2-1 4-1 7 0M19 15c3-3 7-4 10-2-2 1-3 3-3 5-2-1-4-1-7 0" />
      <path d="M14 12l-1-3M18 12l1-3" />
    </>
  ),
  venom_slime: (
    <>
      <path d="M5 24c0-8 5-15 11-15s11 7 11 15z" />
      <path d="M12 17h.01M20 17h.01M9 24v2M16 24v3M23 24v2" />
    </>
  ),
  stone_golem: (
    <>
      <path d="M11 5h10v7H11z" />
      <path d="M7 12h18v10H7z" />
      <path d="M10 22v6M22 22v6M7 14H4v6M25 14h3v6" />
      <path d="M14 8h.01M18 8h.01" />
    </>
  ),
  gargoyle: (
    <>
      <path d="M12 11l-1-5 3 3h4l3-3-1 5" />
      <path d="M11 11h10v6l-5 4-5-4z" />
      <path d="M11 13L3 8l2 10 6 1M21 13l8-5-2 10-6 1" />
      <path d="M13 26l3-5 3 5" />
    </>
  ),
  orc_warlord: (
    <>
      <path d="M8 14c0-5 4-8 8-8s8 3 8 8v5c0 4-4 7-8 7s-8-3-8-7z" />
      <path d="M8 12L4 5l6 4M24 12l4-7-6 4" />
      <path d="M12 15l3 1M20 15l-3 1" />
      <path d="M12 21v-3M20 21v-3M12 22h8" />
    </>
  ),
  death_knight: (
    <>
      <path d="M10 13c0-5 3-8 6-8s6 3 6 8v4H10z" />
      <path d="M16 5V2M10 13h12M13 16h2M17 16h2" />
      <path d="M10 17l-2 9h16l-2-9" />
      <path d="M27 4v20M25 8h4" />
    </>
  ),
  ancient_lich: (
    <>
      <path d="M9 9l2-5 3 3 2-4 2 4 3-3 2 5" />
      <path d="M9 9h14v7c0 5-3 8-7 8s-7-3-7-8z" />
      <path d="M12 15l2 1M20 15l-2 1M14 21h4" />
      <path d="M6 28l4-4M26 28l-4-4" />
    </>
  ),
};

export function MonsterIcon(props: { kind: string; size?: number }) {
  return <Svg size={props.size}>{MONSTER_PATHS[props.kind] ?? <circle cx="16" cy="16" r="10" />}</Svg>;
}

// ---------------------------------------------------------------- rooms

const NODE_PATHS: Record<string, ComponentChildren> = {
  combat: (
    <>
      <path d="M6 6l14 14M26 6L12 20" />
      <path d="M17 23l6-6M9 17l6 6M5 27l4-4M27 27l-4-4" />
    </>
  ),
  elite: (
    <>
      <path d="M8 13a8 8 0 0116 0v4l-2 2v4H10v-4l-2-2z" />
      <path d="M8 11L5 5l6 3M24 11l3-6-6 3" />
      <path d="M13 15h.01M19 15h.01" />
    </>
  ),
  trap: (
    <>
      <path d="M4 26h24" />
      <path d="M6 26l3-10 3 10M13 26l3-14 3 14M20 26l3-10 3 10" />
    </>
  ),
  shop: (
    <>
      <path d="M9 11h14l-1 15H10z" />
      <path d="M12 11V9a4 4 0 018 0v2" />
      <path d="M14 18h4" />
    </>
  ),
  event: (
    <>
      <path d="M12 11a4 4 0 118 0c0 3-4 3-4 7" />
      <path d="M16 23h.01" />
      <circle cx="16" cy="16" r="12" />
    </>
  ),
  campfire: (
    <>
      <path d="M16 5c3 4 6 7 6 11a6 6 0 01-12 0c0-2 1-4 3-5 0 2 1 3 2 3 0-3 0-6 1-9z" />
      <path d="M7 27l18-4M25 27L7 23" />
    </>
  ),
  boss: (
    <>
      <path d="M5 23L4 10l7 5 5-8 5 8 7-5-1 13z" />
      <path d="M5 27h22" />
    </>
  ),
};

export function NodeIcon(props: { type: string; size?: number }) {
  return <Svg size={props.size ?? 22}>{NODE_PATHS[props.type] ?? <circle cx="16" cy="16" r="8" />}</Svg>;
}

// ---------------------------------------------------------------- intents

const INTENT_PATHS: Record<string, ComponentChildren> = {
  attack: <path d="M7 25L25 7M19 7h6v6M10 19l3 3" />,
  multi: (
    <>
      <path d="M5 22L19 8M15 8h4v4" />
      <path d="M13 26L27 12M23 12h4v4" />
    </>
  ),
  aoe: (
    <>
      <circle cx="16" cy="16" r="4" />
      <path d="M16 3v5M16 24v5M3 16h5M24 16h5M7 7l3 3M22 22l3 3M25 7l-3 3M10 22l-3 3" />
    </>
  ),
  debuff: <path d="M16 6v18M9 17l7 7 7-7" />,
  buff: <path d="M16 26V8M9 15l7-7 7 7" />,
  heal: <path d="M13 6h6v7h7v6h-7v7h-6v-7H6v-6h7z" />,
  summon: (
    <>
      <path d="M10 26V14a6 6 0 0112 0v12l-3-2-3 2-3-2z" />
      <path d="M14 15h.01M18 15h.01" />
    </>
  ),
  evade: <path d="M4 12h14M8 18h16M12 24h14" />,
  charge: <path d="M18 3L8 18h7l-2 11 11-16h-7z" />,
  ritual: (
    <>
      <circle cx="16" cy="16" r="11" />
      <path d="M16 5l6 18L7 12h18L10 23z" />
    </>
  ),
  unknown: (
    <>
      <path d="M12 11a4 4 0 118 0c0 3-4 3-4 7" />
      <path d="M16 23h.01" />
    </>
  ),
};

export function IntentIcon(props: { kind: string; size?: number }) {
  return <Svg size={props.size ?? 16}>{INTENT_PATHS[props.kind] ?? INTENT_PATHS.unknown}</Svg>;
}
