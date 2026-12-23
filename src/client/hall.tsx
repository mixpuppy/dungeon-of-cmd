// Start screen: Hall of Fame panel (latest finished runs from GET /api/hall).
import { useEffect, useState } from 'preact/hooks';
import { CLASSES } from '../engine';
import type { HallEntry } from '../shared/api';
import { api } from './api';
import { getLang, tr } from './i18n';

/** Hall of Fame strings: [English, Korean]. */
export const HALL_TEXT = {
  title: ['Hall of Fame', '명예의 전당'],
  rooms: ['Open rooms', '열린 방'],
  empty: ['No finished runs yet. Clear (or fail) a run to get on the board.', '아직 끝난 게임이 없습니다. 한 판을 끝내면 여기에 기록됩니다.'],
  result: ['Result', '결과'],
  win: ['CLEAR', '클리어'],
  lose: ['FAILED', '실패'],
  diff: ['Difficulty', '난이도'],
  party: ['Party', '파티'],
  floor: ['Floor', '층'],
  turns: ['Turns', '턴'],
  mvp: ['MVP', 'MVP'],
  seed: ['Seed', '시드'],
  date: ['Date', '날짜'],
  loading: ['Loading...', '불러오는 중...'],
  failed: ['Could not load the hall of fame.', '명예의 전당을 불러오지 못했습니다.'],
  bossKey: ['Boss key screen', '보스 키 화면'],
  bossHint: ['Esc Esc hides the game behind this screen.', 'Esc 두 번이면 이 화면으로 게임을 숨깁니다.'],
  'preset.ci': ['build log', '빌드 로그'],
  'preset.monitor': ['monitoring', '모니터링'],
  'preset.ide': ['code editor', '코드 편집기'],
} satisfies Record<string, [string, string]>;

export type HallKey = keyof typeof HALL_TEXT;
export const ht = (k: HallKey): string => HALL_TEXT[k][getLang() === 'ko' ? 1 : 0];

/** One row of the board, as plain strings (also used by tests). */
export function hallRow(h: HallEntry, lang = getLang()) {
  const ko = lang === 'ko';
  const pick = (k: HallKey) => HALL_TEXT[k][ko ? 1 : 0];
  const d = new Date(h.createdAt);
  const p = (x: number) => String(x).padStart(2, '0');
  return {
    result: h.victory ? pick('win') : pick('lose'),
    difficulty: h.difficulty,
    party: h.party.map((m) => `${m.name}(${ko ? tr(CLASSES[m.cls]?.name ?? m.cls) : (CLASSES[m.cls]?.name ?? m.cls)})`).join(', '),
    floor: `${h.zone}`,
    turns: `${h.turns}`,
    mvp: h.titles[0] ? `${ko ? tr(h.titles[0].title) : h.titles[0].title} @${h.titles[0].name}` : '-',
    seed: `0x${(h.seed >>> 0).toString(16).toUpperCase()}`,
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`,
  };
}

export function HallPanel() {
  const [list, setList] = useState<HallEntry[] | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    api
      .hall()
      .then((h) => alive && setList(h))
      .catch(() => alive && setErr(true));
    return () => {
      alive = false;
    };
  }, []);
  if (err) return <div class="dim pad">{ht('failed')}</div>;
  if (!list) return <div class="dim pad">{ht('loading')}</div>;
  if (list.length === 0) return <div class="dim pad hall-empty">{ht('empty')}</div>;
  return (
    <table class="rlist hall">
      <thead>
        <tr>
          <th>{ht('result')}</th>
          <th>{ht('diff')}</th>
          <th>{ht('party')}</th>
          <th>{ht('floor')}</th>
          <th>{ht('turns')}</th>
          <th>{ht('mvp')}</th>
          <th>{ht('seed')}</th>
          <th>{ht('date')}</th>
        </tr>
      </thead>
      <tbody>
        {list.map((h) => {
          const r = hallRow(h);
          return (
            <tr key={h.id} class={h.victory ? 'win' : 'lose'}>
              <td class={h.victory ? 'green' : 'red'}>{r.result}</td>
              <td>{r.difficulty}</td>
              <td class="nm">{r.party}</td>
              <td>{r.floor}</td>
              <td>{r.turns}</td>
              <td class="yellow">{r.mvp}</td>
              <td class="mono dim">{r.seed}</td>
              <td class="dim">{r.date}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
