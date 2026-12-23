export type ClassId = 'tank' | 'dealer' | 'healer' | 'debuffer';
export type Difficulty = 'EASY' | 'NORMAL' | 'HARD' | 'NIGHTMARE';
export type StatusId = 'POISON' | 'STUN' | 'WEAK' | 'VULNERABLE' | 'THORNS' | 'BLESSED';
export type NodeType = 'combat' | 'elite' | 'trap' | 'shop' | 'event' | 'campfire' | 'boss';
export type Phase = 'vote' | 'combat' | 'reward' | 'shop' | 'event' | 'campfire' | 'result';

export interface Status {
  id: StatusId;
  turns: number;
  stacks: number;
  /** applied during the enemy phase: skip the next end-of-turn tick */
  fresh?: boolean;
  /** solo-mode STUN: no turn skip, -35% damage and -1 MP regen instead */
  soft?: boolean;
  /** player id who applied it (support credit) */
  src?: string;
  order: number;
}

export interface PlayerFlags {
  tauntTurns: number;
  ironWall: boolean;
  guardTurns: number; // Mass Heal damage reduction
  defending: boolean;
  invulnerable: boolean;
  focus: boolean;
  lastTarget: string | null;
  comboStacks: number;
  lastHitTurn: number;
  acted: 'atk' | 'def' | 'other' | null;
  dmgTakenThisTurn: number;
  dmgTakenLastTurn: number;
  unbreakableUsed: boolean;
  miracleUsed: boolean;
  phoenixUsed: boolean;
  execDebuff: number; // turns of DEF -10 after Execute
  aegisFrom: string | null; // player id who gave current Aegis shield
  skillsUsedRitual: number;
}

export interface PlayerState {
  id: string;
  name: string;
  cls: ClassId;
  slot: number;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  spd: number;
  mp: number;
  mpRegen: number;
  crit: number; // bonus crit chance (0..1)
  shield: number;
  statuses: Status[];
  cooldowns: number[]; // 4 skills
  skillLv: number[]; // +N upgrades per skill
  items: string[]; // consumable ids (max 3)
  relics: string[];
  gear: string[];
  gold: number;
  alive: boolean;
  /** left the run for good (multiplayer): excluded from combat, votes and rewards */
  left?: boolean;
  /** log seq when the hero left (earliest leaver is handed over first) */
  leftAt?: number;
  afk: number;
  flags: PlayerFlags;
}

export interface Intent {
  actionId: string;
  name: string;
  targets: string[]; // player ids
  est: number; // estimated damage per target (0 if none)
  hidden?: boolean; // NIGHTMARE: action name hidden
  dampened?: boolean; // Stun Strike on a boss: -50% damage
  charge?: string; // charging text
}

export interface EnemyState {
  uid: string; // e1, e2 ...
  kind: string;
  name: string;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  spd: number;
  boss: boolean;
  elite: boolean;
  alive: boolean;
  statuses: Status[];
  intent: Intent | null;
  secondary: Intent | null; // boss secondary action
  queued: string | null; // action id locked by Scout
  lastAction: string | null;
  lastHeavy: boolean;
  cooldowns: Record<string, number>;
  used: string[]; // once-actions used
  buffs: { atk: number; def: number; defStacks: number };
  revived: boolean;
  evading: number;
  enraged: boolean;
  /** `act`: id of the charge action (default BERSERK_CHARGE, the Orc Warlord's) */
  charge: { turns: number; dmg: number; need: number; act?: string } | null;
  /** damage absorbed before HP (Death Knight's Soul Shield); missing in old saves = 0 */
  shield?: number;
  ritual: { turns: number; need: number; users: string[]; uses: number } | null;
  scouted: number; // turns of +30% crit taken
  deadAtTurn: number | null;
  twin: string | null; // partner uid (gargoyles)
  mutation: string | null;
}

export interface MapNode {
  id: string;
  depth: number;
  idx: number;
  type: NodeType;
  next: string[];
}

export interface ZoneMap {
  zone: number;
  depths: MapNode[][];
  boss: MapNode;
}

export type CombatAction =
  | { type: 'atk'; target?: string }
  | { type: 'def' }
  | { type: 'skill'; slot: number; target?: string }
  | { type: 'use'; item: number; target?: string };

export type Action =
  | CombatAction
  | { type: 'vote'; choice: number }
  | { type: 'pick'; choice: number }
  | { type: 'reroll' }
  | { type: 'buy'; choice: number }
  | { type: 'rest' }
  | { type: 'leave' }
  | { type: 'choose'; choice: number }
  | { type: 'train'; slot: number }
  | { type: 'plan'; text: string }
  | { type: 'skip' };

export interface Submission {
  playerId: string;
  action: Action;
  /** ms from phase start to submission (for RESP stats) */
  ms?: number;
  auto?: boolean;
}

export interface UpgradeOption {
  kind: 'gear' | 'relic' | 'skill' | 'potion';
  id: string; // gear/relic id, skill slot as string, or potion pack id
  rarity: 'common' | 'rare' | 'legendary';
  name: string;
  desc: string;
}

export interface ShopEntry {
  kind: 'item' | 'gear' | 'relic';
  id: string;
  name: string;
  desc: string;
  price: number;
}

export interface EventState {
  id: string;
  title: string;
  text: string;
  options: { label: string; desc: string }[];
}

export interface CombatStats {
  dmg: number;
  tank: number;
  sup: number;
}

export interface RunStats extends CombatStats {
  turnsAlive: number;
  deaths: number;
  respMs: number;
  respCount: number;
  kills: number;
}

export type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'OK' | 'DEBUG' | 'NOTICE';

export interface LogEvent {
  seq: number;
  lv: LogLevel;
  text: string;
  /** optional visual cues for the client animator */
  fx?: 'hit' | 'crit' | 'kill' | 'heal' | 'shield' | 'miss' | 'status' | 'victory' | 'defeat' | 'boss';
  target?: string; // uid or player id that should flash
  hp?: { id: string; hp: number; shield?: number }[]; // display HP snapshot after this line
}

export interface Settings {
  difficulty: Difficulty;
  solo: boolean;
}

export interface RunState {
  version: number;
  seed: number;
  settings: Settings;
  phase: Phase;
  zone: number;
  depth: number; // index of the last entered depth (-1 before first node)
  map: ZoneMap;
  nodeId: string | null;
  nodeType: NodeType | null;
  choices: string[]; // node ids for the vote phase
  visited?: string[]; // node ids entered on the current floor, in order
  players: PlayerState[];
  enemies: EnemyState[];
  enemySeq: number;
  turn: number; // combat turn within the current fight
  totalTurns: number;
  combatStats: Record<string, CombatStats>;
  stats: Record<string, RunStats>;
  rewards: Record<string, UpgradeOption[]>;
  rerolls: Record<string, number>;
  shop: Record<string, ShopEntry[]>; // per-player stock (bought entries removed)
  shopRested: string[];
  event: EventState | null;
  log: LogEvent[];
  seq: number;
  statusOrder: number;
  retryUsed: boolean;
  checkpoint: string | null; // JSON snapshot for EASY retry
  result: RunResult | null;
  lastFight: { gold: Record<string, number>; ranking: string[] } | null;
}

export interface RunResult {
  victory: boolean;
  reason: string;
  zone: number;
  turns: number;
  titles: { title: string; playerId: string }[];
  stats: Record<string, RunStats>;
}
