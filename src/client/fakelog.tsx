import { useEffect, useRef, useState } from 'preact/hooks';

// Boss-key screen: a plausible, endlessly scrolling build console.
// Nothing from the game is rendered while this component is mounted.

const PKGS = ['core-utils', 'auth-service', 'api-gateway', 'billing', 'report-engine', 'ui-kit', 'data-sync', 'scheduler', 'notification', 'search-index'];
const FILES = ['index', 'router', 'controller', 'service', 'repository', 'mapper', 'validator', 'client', 'config', 'handler', 'store', 'utils'];
const TESTS = ['should return 200 for valid request', 'handles empty payload', 'retries on timeout', 'maps entity to dto', 'rejects invalid token', 'paginates results', 'caches lookups', 'parses date ranges', 'renders table rows', 'sorts by created_at'];

function pick<T>(a: T[]): T {
  return a[Math.floor(Math.random() * a.length)];
}
function ms(): string {
  return `${Math.floor(20 + Math.random() * 900)}ms`;
}

function genLine(n: number): { text: string; cls: string } {
  const r = Math.random();
  const pkg = pick(PKGS);
  const file = pick(FILES);
  if (n % 37 === 0) return { text: `> ${pkg}@1.${Math.floor(Math.random() * 9)}.${Math.floor(Math.random() * 30)} build`, cls: 'dim' };
  if (r < 0.32) return { text: `  [${pkg}] compiling src/${file}.ts`, cls: '' };
  if (r < 0.55) return { text: `  PASS  src/${pkg}/${file}.spec.ts (${ms()})`, cls: 'ok' };
  if (r < 0.68) return { text: `    \u221A ${pick(TESTS)} (${ms()})`, cls: 'ok' };
  if (r < 0.76) return { text: `  [INFO] bundle ${pkg}.${Math.random().toString(16).slice(2, 10)}.js  ${Math.floor(20 + Math.random() * 400)} kB`, cls: '' };
  if (r < 0.82) return { text: `  [WARN] src/${pkg}/${file}.ts:${Math.floor(10 + Math.random() * 300)}  'any' type used, consider a stricter type`, cls: 'warn' };
  if (r < 0.9) return { text: `  [INFO] resolved ${Math.floor(200 + Math.random() * 1200)} modules in ${ms()}`, cls: '' };
  return { text: `  Tests: ${Math.floor(40 + Math.random() * 300)} passed, ${Math.floor(40 + Math.random() * 300)} total`, cls: 'ok' };
}

const HEAD = [
  { text: 'C:\\Users\\dev\\workspace\\platform> npm run build', cls: '' },
  { text: '', cls: '' },
];

export function FakeBuildLog() {
  const [lines, setLines] = useState(HEAD);
  const counter = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const step = () => {
      if (!alive) return;
      counter.current += 1;
      const burst = Math.random() < 0.2 ? 4 : 1;
      setLines((prev) => {
        const next = [...prev];
        for (let i = 0; i < burst; i++) next.push(genLine(counter.current + i));
        return next.length > 300 ? next.slice(next.length - 300) : next;
      });
      timer = window.setTimeout(step, 180 + Math.random() * 900);
    };
    timer = window.setTimeout(step, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [lines]);
  return (
    <div class="fake">
      {lines.map((l, i) => (
        <div key={i} class={`fl ${l.cls}`}>
          {l.text || '\u00A0'}
        </div>
      ))}
      <div ref={bottom} class="fl">
        <span class="cursor">_</span>
      </div>
    </div>
  );
}
