// Battle motion for the ART stage: which log lines move whom, and how (melee dash or projectile).
import type { ClassId, LogEvent, RunState } from '../engine/types';

export type MotionKind = 'melee' | 'heal' | 'shield' | 'bless' | 'poison' | 'dark' | 'bolt' | 'cast';

export interface Motion {
  key: number;
  actor: string; // player id or enemy uid
  ally: boolean; // actor is a hero (moves right)
  targets: string[];
  kind: MotionKind;
  aoe: boolean;
}

/** Hand-to-hand actions: the attacker dashes to the target. */
const MELEE = new Set([
  'Counter',
  'Power Strike',
  'Whirlwind',
  'Execute',
  'Stun Strike',
  'Slash',
  'Heavy Blow',
  'Bone Slash',
  'Fangs',
  'Ambush',
  'Rock Smash',
  'Shockwave',
  'Claw',
  'Cross Dive',
  'Axe Chop',
  'Split Line',
  'Earth Cleave',
  'Berserk Strike',
  'Quake',
  'Rune Cleave',
  'Death Grip',
]);
/** Melee actions that sweep the whole enemy line. */
const AOE = new Set(['Whirlwind', 'Earth Cleave', 'Shockwave', 'Berserk Strike', 'Quake', 'Mass Heal', 'Poison Mist', 'Acid Spray', 'Toxic Pool', 'Curse Storm', 'Doom Ritual', 'Grave Nova']);
const RANGED: Record<string, MotionKind> = {
  Heal: 'heal',
  'Mass Heal': 'heal',
  Purify: 'heal',
  Bless: 'bless',
  Aegis: 'shield',
  'Poison Mist': 'poison',
  'Acid Spray': 'poison',
  'Toxic Pool': 'poison',
  'Dark Chain': 'dark',
  'Curse Storm': 'dark',
  'Soul Rot': 'dark',
  'Doom Ritual': 'dark',
  'Grave Nova': 'dark',
  'Cursed Execution': 'dark',
  'Soul Shield': 'shield',
  Mark: 'bolt',
  Scout: 'bolt',
  'Sand Throw': 'bolt',
  'Web Bind': 'bolt',
};

/** Classify an action label ("Power Strike +2" counts as Power Strike). */
export function motionKind(label: string, cls: ClassId | null): MotionKind {
  const name = label.replace(/\s\+\d+$/, '').trim();
  if (name === 'Attack') return cls === 'healer' ? 'bolt' : 'melee';
  if (MELEE.has(name)) return 'melee';
  return RANGED[name] ?? 'cast';
}

export function isAoe(label: string): boolean {
  return AOE.has(label.replace(/\s\+\d+$/, '').trim());
}

const LINE = /^(?:@(\S+)|(e\d+) .+?) >> \[([^\]]+)\]/;

/** "actor|label" for a line that shows someone acting, else null. Consecutive lines with the same signature form one motion. */
export function motionSig(text: string): string | null {
  const m = LINE.exec(text);
  if (!m || m[3] === 'Defend') return null;
  return `${m[1] ? '@' + m[1] : m[2]}|${m[3]}`;
}

function targetsIn(text: string, s: RunState): string[] {
  const byName = (n: string) => s.players.find((x) => x.name === n)?.id;
  const m = /──>>> (?:@(\S+)|(e\d+))/.exec(text);
  if (m) {
    const id = m[2] ?? byName(m[1]);
    return id ? [id] : [];
  }
  // "sweeps across @a, @b!" / "removes <WEAK> from @a": every hero named after the label.
  const rest = text.slice(text.indexOf(']') + 1);
  const out: string[] = [];
  for (const x of rest.matchAll(/@([^\s,()[\]<>!?:;'"]+)/g)) {
    const id = byName(x[1].replace(/[.,!]+$/, ''));
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * Build the motion for a log line, gathering the targets of the following lines of the same
 * action (an area attack logs one line per victim) so every projectile flies at once.
 */
export function motionFor(e: LogEvent, next: LogEvent[], s: RunState | null, key: number): Motion | null {
  if (!s) return null;
  const sig = motionSig(e.text);
  if (!sig) return null;
  const m = LINE.exec(e.text)!;
  const ally = !!m[1];
  const player = ally ? s.players.find((x) => x.name === m[1]) : null;
  const actor = ally ? player?.id : m[2];
  if (!actor) return null;
  const label = m[3];
  const kind = motionKind(label, player?.cls ?? null);
  const targets = targetsIn(e.text, s);
  for (const n of next) {
    if (n.text.startsWith('--- TURN')) break;
    const ns = motionSig(n.text);
    if (!ns) continue; // "[TERMINATED] e1" between the hits of one sweep
    if (ns !== sig) break;
    for (const t of targetsIn(n.text, s)) if (!targets.includes(t)) targets.push(t);
  }
  const aoe = isAoe(label) || targets.length > 1;
  if (targets.length === 0 && aoe) {
    // "holy light washes over the party" / "a toxic cloud spreads!": aim at the whole side.
    const friendly = kind === 'heal' || kind === 'shield' || kind === 'bless';
    const heroes = s.players.filter((p) => p.alive && !p.left).map((p) => p.id);
    const foes = s.enemies.filter((x) => x.alive).map((x) => x.uid);
    targets.push(...(friendly === ally ? heroes : foes));
  }
  return { key, actor, ally, targets: targets.filter((t) => t !== actor || kind !== 'melee'), kind, aoe };
}

/** When the hit lands after the line starts (ms), so damage numbers match the animation. */
export function impactDelay(m: Motion | null): number {
  if (!m || m.kind === 'cast' || m.targets.length === 0) return 0;
  return m.kind === 'melee' ? MELEE_IMPACT : CAST_LEAD + FLIGHT_MS;
}

export const MELEE_MS = 450;
export const MELEE_IMPACT = 180;
export const CAST_LEAD = 90;
export const FLIGHT_MS = 290;
export const ART_STEP_MS = 440;
export const FOLLOW_STEP_MS = 150;
