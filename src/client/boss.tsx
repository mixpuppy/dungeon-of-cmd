import { useEffect, useRef, useState } from 'preact/hooks';
import { store } from './api';
import { FakeBuildLog } from './fakelog';

// Boss-key screens. While one is mounted nothing from the game is rendered:
// no game DOM, no <img>. Each preset looks like ordinary work.

export const BOSS_PRESETS = ['ci', 'monitor', 'ide'] as const;
export type BossPreset = (typeof BOSS_PRESETS)[number];
const PRESET_KEY = 'cmd.bossPreset';

/** `bossmode <x>` argument -> preset (a few friendly aliases), or null when unknown. */
export function parseBossPreset(arg: string | undefined): BossPreset | null {
  const a = (arg ?? '').trim().toLowerCase();
  if (a === 'ci' || a === 'build' || a === 'log') return 'ci';
  if (a === 'monitor' || a === 'mon' || a === 'dash' || a === 'grafana') return 'monitor';
  if (a === 'ide' || a === 'code' || a === 'editor') return 'ide';
  return null;
}

export function getBossPreset(): BossPreset {
  return parseBossPreset(store(PRESET_KEY) ?? '') ?? 'ci';
}

export function setBossPreset(p: BossPreset): void {
  store(PRESET_KEY, p === 'ci' ? null : p);
}

export function BossScreen(props: { preset: BossPreset }) {
  if (props.preset === 'monitor') return <FakeMonitor />;
  if (props.preset === 'ide') return <FakeIde />;
  return <FakeBuildLog />;
}

// ---------------------------------------------------------------- shared

const SPARK = '▁▂▃▄▅▆▇█';

/** Values 0..100 -> block characters. */
export function sparkline(values: number[]): string {
  return values.map((v) => SPARK[Math.max(0, Math.min(7, Math.round((v / 100) * 7)))]).join('');
}

function useTick(ms: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setN((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
  return n;
}

function clock(): string {
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ---------------------------------------------------------------- monitor: infra dashboard

const METRICS: { id: string; label: string; base: number; swing: number; unit: string }[] = [
  { id: 'cpu', label: 'CPU', base: 38, swing: 22, unit: '%' },
  { id: 'mem', label: 'MEM', base: 61, swing: 6, unit: '%' },
  { id: 'disk', label: 'DISK IO', base: 24, swing: 18, unit: 'MB/s' },
  { id: 'net', label: 'NET', base: 45, swing: 25, unit: 'Mbps' },
];

const SERVICES = ['api-gateway', 'auth-service', 'billing', 'report-engine', 'notification', 'search-index', 'scheduler', 'postgres-primary', 'redis-cache'];

function nextVal(prev: number, base: number, swing: number): number {
  const v = prev + (Math.random() - 0.5) * swing * 0.6 + (base - prev) * 0.15;
  return Math.max(2, Math.min(98, v));
}

export function FakeMonitor() {
  const tick = useTick(1500);
  const series = useRef<Record<string, number[]>>({});
  const svc = useRef<Record<string, { ms: number; rps: number; warn: boolean }>>({});
  for (const m of METRICS) {
    const s = series.current[m.id] ?? Array.from({ length: 48 }, () => m.base + (Math.random() - 0.5) * m.swing);
    if (series.current[m.id]) s.push(nextVal(s[s.length - 1], m.base, m.swing));
    series.current[m.id] = s.slice(-48);
  }
  for (const name of SERVICES) {
    const prev = svc.current[name];
    const ms = Math.round(Math.max(3, (prev?.ms ?? 20 + Math.random() * 80) + (Math.random() - 0.5) * 12));
    svc.current[name] = { ms, rps: Math.round(40 + Math.random() * 900), warn: ms > 110 || (name === 'report-engine' && tick % 9 > 6) };
  }
  void tick;
  return (
    <div class="fake fake-monitor">
      <div class="fm-head">
        <span>Infrastructure Overview</span>
        <span class="fm-dim"> / prod-cluster-01 / last 15 minutes</span>
        <span class="fm-right">refresh 5s  {clock()}</span>
      </div>
      <div class="fm-grid">
        {METRICS.map((m) => {
          const s = series.current[m.id];
          const cur = s[s.length - 1];
          return (
            <div class="fm-card" key={m.id}>
              <div class="fm-title">
                {m.label}
                <span class={`fm-val ${cur > 85 ? 'warn' : ''}`}>
                  {cur.toFixed(1)} {m.unit}
                </span>
              </div>
              <div class="fm-spark">{sparkline(s)}</div>
              <div class="fm-dim small">
                avg {(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1)}  max {Math.max(...s).toFixed(1)}
              </div>
            </div>
          );
        })}
      </div>
      <table class="fm-table">
        <thead>
          <tr>
            <th>service</th>
            <th>status</th>
            <th>p95</th>
            <th>req/s</th>
            <th>replicas</th>
            <th>uptime</th>
          </tr>
        </thead>
        <tbody>
          {SERVICES.map((name, i) => {
            const v = svc.current[name];
            return (
              <tr key={name}>
                <td>{name}</td>
                <td class={v.warn ? 'warn' : 'ok'}>{v.warn ? 'DEGRADED' : 'HEALTHY'}</td>
                <td>{v.ms} ms</td>
                <td>{v.rps}</td>
                <td>{(i % 3) + 2}/{(i % 3) + 2}</td>
                <td>{12 + ((i * 7) % 30)}d {(i * 5) % 24}h</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div class="fm-alerts">
        <div class="fm-dim">recent alerts</div>
        <div>{clock()}  [resolved] billing: p95 latency back under 150ms</div>
        <div>{clock()}  [info] scheduler: nightly report job queued (42 tasks)</div>
        <div class="fm-dim">--  no firing alerts  --</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- ide: code editor

const TREE = [
  'v platform',
  '  > .github',
  '  v src',
  '    > api',
  '    v billing',
  '        invoice.mapper.ts',
  '      * invoice.service.ts',
  '        invoice.spec.ts',
  '        tax.ts',
  '    > common',
  '    > reports',
  '  > test',
  '    package.json',
  '    tsconfig.json',
  '    README.md',
];

export const IDE_CODE = [
  "import { Injectable } from '@nestjs/common';",
  "import { InvoiceRepository } from './invoice.repository';",
  "import { applyTax, type TaxRegion } from './tax';",
  '',
  'export interface InvoiceLine {',
  '  sku: string;',
  '  quantity: number;',
  '  unitPrice: number;',
  '}',
  '',
  '@Injectable()',
  'export class InvoiceService {',
  '  constructor(private readonly repo: InvoiceRepository) {}',
  '',
  '  /** Sum the lines, apply regional tax and round to cents. */',
  '  total(lines: InvoiceLine[], region: TaxRegion): number {',
  '    const net = lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0);',
  '    return Math.round(applyTax(net, region) * 100) / 100;',
  '  }',
  '',
  '  async issue(customerId: string, lines: InvoiceLine[], region: TaxRegion) {',
  '    if (lines.length === 0) throw new Error(\'Invoice needs at least one line\');',
  '    const amount = this.total(lines, region);',
  '    const invoice = await this.repo.create({ customerId, amount, lines });',
  '    // TODO: emit invoice.issued event after the outbox migration lands',
  '    return invoice;',
  '  }',
  '',
  '  async overdue(now = new Date()): Promise<string[]> {',
  '    const open = await this.repo.findOpen();',
  '    return open.filter((i) => i.dueAt < now).map((i) => i.id);',
  '  }',
  '}',
];

const KW = /\b(import|from|export|interface|class|constructor|private|readonly|return|const|async|await|if|throw|new|type|number|string|Promise)\b/g;

function codeSpans(line: string): preact.ComponentChildren {
  if (/^\s*(\/\/|\/\*\*)/.test(line)) return <span class="ic-cm">{line}</span>;
  const out: preact.ComponentChildren[] = [];
  let last = 0;
  const re = new RegExp(`${KW.source}|'[^']*'`, 'g');
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > last) out.push(line.slice(last, m.index));
    out.push(<span class={m[0].startsWith("'") ? 'ic-str' : 'ic-kw'}>{m[0]}</span>);
    last = m.index + m[0].length;
  }
  out.push(line.slice(last));
  return out;
}

const TERM = [
  '[tsc] Starting compilation in watch mode...',
  '[tsc] Found 0 errors. Watching for file changes.',
  ' PASS  src/billing/invoice.spec.ts (1.21 s)',
  '   √ totals lines with regional tax (4 ms)',
  '   √ rejects an empty invoice (2 ms)',
  '   √ lists overdue invoices (3 ms)',
  'Tests: 3 passed, 3 total',
  '[tsc] File change detected. Starting incremental compilation...',
  '[tsc] Found 0 errors. Watching for file changes.',
];

export function FakeIde() {
  const tick = useTick(2200);
  const term = TERM.slice(0, 3 + (tick % (TERM.length - 2)));
  const cursorLine = 24 + (tick % 3);
  return (
    <div class="fake fake-ide">
      <div class="fi-menu">File  Edit  Selection  View  Go  Run  Terminal  Help<span class="fm-right">invoice.service.ts - platform</span></div>
      <div class="fi-body">
        <div class="fi-tree">
          <div class="fi-h">EXPLORER</div>
          {TREE.map((t) => (
            <div class={`fi-node ${t.includes('*') ? 'on' : ''}`}>{t.replace('* ', '  ')}</div>
          ))}
        </div>
        <div class="fi-main">
          <div class="fi-tabs">
            <span class="fi-tab on">invoice.service.ts</span>
            <span class="fi-tab">tax.ts</span>
            <span class="fi-tab">invoice.spec.ts</span>
          </div>
          <div class="fi-code">
            {IDE_CODE.map((l, i) => (
              <div class={`fi-line ${i + 1 === cursorLine ? 'cur' : ''}`}>
                <span class="fi-ln">{i + 1}</span>
                <span class="fi-src">{codeSpans(l)}</span>
              </div>
            ))}
          </div>
          <div class="fi-term">
            <div class="fi-h">TERMINAL  -  npm run test:watch</div>
            {term.map((l) => (
              <div class={/PASS|√|passed|0 errors/.test(l) ? 'ok' : ''}>{l}</div>
            ))}
            <div>
              <span class="cursor">_</span>
            </div>
          </div>
        </div>
      </div>
      <div class="fi-status">
        main  0 problems   Ln {cursorLine}, Col 5   Spaces: 2   UTF-8   LF   TypeScript
      </div>
    </div>
  );
}

/** Tab title while hidden: matches the preset (no turn marker). */
export function bossTitle(p: BossPreset, ciTitle: string): string {
  if (p === 'monitor') return 'Infrastructure Overview - Dashboards';
  if (p === 'ide') return 'invoice.service.ts - platform';
  return ciTitle;
}
