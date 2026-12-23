import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Difficulty } from '../engine/types';
import { TIMEOUT_POLICIES, type RoomListItem, type TimeoutPolicy } from '../shared/api';
import { allTokens, api, store } from './api';
import { hasChosenLang, tr, ui, type Lang, type UiKey } from './i18n';
import { BOSS_PRESETS, type BossPreset } from './boss';
import { HallPanel, ht, type HallKey } from './hall';

const DIFFS: Difficulty[] = ['EASY', 'NORMAL', 'HARD', 'NIGHTMARE'];
const REFRESH_MS = 5000;

export interface CreateForm {
  nickname: string;
  name: string;
  players: number;
  difficulty: Difficulty;
  timeout: TimeoutPolicy;
  businessHours: boolean;
}

export function timeoutLabel(t: TimeoutPolicy): string {
  return ui(`t.${t}` as UiKey);
}

/** Start screen: create a room, browse open rooms, resume or join with one click. */
export function HomeScreen(props: {
  lang: Lang;
  urlCode: string | null;
  onLang: (l: Lang) => void;
  onCreate: (f: CreateForm) => Promise<void>;
  onJoin: (code: string, nickname: string) => Promise<void>;
  onResume: (code: string, token: string) => void;
  bossPreset: BossPreset;
  onBossPreset: (p: BossPreset) => void;
  /** admin only: present when this browser holds a verified admin key */
  admin?: {
    onWatch: (code: string) => void;
    onDelete: (code: string) => Promise<void>;
    onBroadcast: (message: string) => Promise<void>;
  };
}) {
  const [nick, setNick] = useState(store('cmd.nick') ?? '');
  const [name, setName] = useState('');
  const [players, setPlayers] = useState(Number(store('cmd.form.players') ?? 1) || 1);
  const [difficulty, setDifficulty] = useState<Difficulty>((store('cmd.form.diff') as Difficulty) || 'NORMAL');
  const [timeout, setTimeoutPolicy] = useState<TimeoutPolicy>(() => {
    const t = store('cmd.form.timeout') as TimeoutPolicy | null;
    return t && TIMEOUT_POLICIES.includes(t) ? t : '1h';
  });
  const [biz, setBiz] = useState(store('cmd.form.biz') !== 'off');
  const [rooms, setRooms] = useState<RoomListItem[] | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(props.urlCode ?? '');
  const nickRef = useRef<HTMLInputElement>(null);
  const [delAsk, setDelAsk] = useState<string | null>(null);
  const [bcText, setBcText] = useState('');
  const [tab, setTab] = useState<'rooms' | 'hall'>(() => (store('cmd.homeTab') === 'hall' ? 'hall' : 'rooms'));
  const pickTab = (t: 'rooms' | 'hall') => {
    setTab(t);
    store('cmd.homeTab', t === 'hall' ? 'hall' : null);
  };
  const tokens = allTokens();

  const refresh = useCallback(async () => {
    try {
      setRooms(await api.rooms());
    } catch (e) {
      setNotice((e as Error).message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, REFRESH_MS);
    return () => clearInterval(t);
  }, [refresh]);

  const saveNick = (v: string) => {
    setNick(v);
    store('cmd.nick', v.trim() || null);
  };
  const needNick = (): boolean => {
    if (nick.trim()) return false;
    setNotice(ui('needNick'));
    nickRef.current?.focus();
    return true;
  };
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setNotice('');
    try {
      await f();
    } catch (e) {
      setNotice(tr((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const create = () => {
    if (needNick()) return;
    store('cmd.form.players', String(players));
    store('cmd.form.diff', difficulty);
    store('cmd.form.timeout', timeout);
    store('cmd.form.biz', biz ? 'on' : 'off');
    run(() => props.onCreate({ nickname: nick.trim(), name: name.trim(), players, difficulty, timeout, businessHours: biz }));
  };
  const join = (c: string) => {
    if (needNick()) return;
    run(() => props.onJoin(c.toUpperCase(), nick.trim()));
  };

  return (
    <div class="home">
      <div class="home-top">
        <span class="home-title">Dungeon of CMD</span>
        <span class="dim"> {tr('async co-op dungeon crawler for 1-4 players. Everything is a command.')}</span>
        <span class="langpick">
          <span class={hasChosenLang() ? 'dim' : 'yellow'}>Language / 언어: </span>
          <button class={`act ${props.lang === 'en' ? 'armed' : ''}`} onClick={() => props.onLang('en')}>
            English
          </button>
          <button class={`act ${props.lang === 'ko' ? 'armed' : ''}`} onClick={() => props.onLang('ko')}>
            한국어
          </button>
        </span>
      </div>
      <div class="home-grid">
        <section class="box create">
          <div class="box-h">{ui('create')}</div>
          <label class="row">
            <span class="lbl">{ui('nickname')}</span>
            <input ref={nickRef} class="field" value={nick} maxLength={12} placeholder={ui('nickPh')} onInput={(e) => saveNick((e.target as HTMLInputElement).value)} />
          </label>
          <label class="row">
            <span class="lbl">{ui('roomName')}</span>
            <input class="field" value={name} maxLength={40} placeholder={ui('roomNamePh')} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          </label>
          <div class="row">
            <span class="lbl">{ui('players')}</span>
            <span class="seg">
              {[1, 2, 3, 4].map((n) => (
                <button class={`act ${players === n ? 'armed' : ''}`} onClick={() => setPlayers(n)}>
                  {n === 1 ? ui('solo') : `${n}P`}
                </button>
              ))}
            </span>
          </div>
          <div class="row">
            <span class="lbl">{ui('difficulty')}</span>
            <span class="seg">
              {DIFFS.map((d) => (
                <button class={`act ${difficulty === d ? 'armed' : ''}`} onClick={() => setDifficulty(d)}>
                  {d}
                </button>
              ))}
            </span>
          </div>
          <div class="row desc dim">{ui(`diff.${difficulty}` as UiKey)}</div>
          {players > 1 ? (
            <>
              <div class="row">
                <span class="lbl">{ui('timeout')}</span>
                <span class="seg">
                  {TIMEOUT_POLICIES.map((t) => (
                    <button class={`act ${timeout === t ? 'armed' : ''}`} onClick={() => setTimeoutPolicy(t)}>
                      {timeoutLabel(t)}
                    </button>
                  ))}
                </span>
              </div>
              <label class="row check">
                <span class="lbl" />
                <input type="checkbox" checked={biz} onChange={(e) => setBiz((e.target as HTMLInputElement).checked)} />
                <span>{ui('bizOnly')}</span>
              </label>
            </>
          ) : (
            <div class="row desc dim">{ui('soloNoTimer')}</div>
          )}
          <div class="row">
            <span class="lbl" />
            <button class="act primary" disabled={busy} onClick={create}>
              [ {ui('createBtn')} ]
            </button>
          </div>
          <div class="row joincode">
            <span class="lbl">{ui('joinCode')}</span>
            <input class="field code" value={code} maxLength={8} placeholder={ui('codePh')} onInput={(e) => setCode((e.target as HTMLInputElement).value.toUpperCase())} />
            <button class="act" disabled={busy || code.trim().length < 4} onClick={() => join(code.trim())}>
              {ui('join')}
            </button>
          </div>
          {notice && <div class="row notice">{notice}</div>}
        </section>
        <section class="box rooms">
          <div class="box-h home-tabs">
            <button class={`act tab ${tab === 'rooms' ? 'armed' : ''}`} onClick={() => pickTab('rooms')}>
              {ui('openRooms')}
            </button>
            <button class={`act tab hall-tab ${tab === 'hall' ? 'armed' : ''}`} onClick={() => pickTab('hall')}>
              [{ht('title')}]
            </button>
            {tab === 'rooms' && (
              <>
                <span class="dim"> ({ui('autoRefresh')})</span>
                <button class="act small" onClick={refresh}>
                  {ui('refresh')}
                </button>
              </>
            )}
          </div>
          {tab === 'hall' && <HallPanel />}
          {tab === 'rooms' && props.admin && (
            <div class="admin-bar">
              <span class="admin-tag">ADMIN</span>
              <input
                class="field ann-input"
                value={bcText}
                maxLength={200}
                placeholder={ui('bcPh')}
                onInput={(e) => setBcText((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && bcText.trim()) {
                    e.stopPropagation();
                    run(async () => {
                      await props.admin!.onBroadcast(bcText.trim());
                      setBcText('');
                    });
                  }
                }}
              />
              <button
                class="act"
                disabled={busy || !bcText.trim()}
                onClick={() =>
                  run(async () => {
                    await props.admin!.onBroadcast(bcText.trim());
                    setBcText('');
                  })
                }
              >
                {ui('bcBtn')}
              </button>
            </div>
          )}
          {tab === 'rooms' && rooms && rooms.length === 0 && <div class="dim pad">{ui('noRooms')}</div>}
          {tab === 'rooms' && rooms && rooms.length > 0 && (
            <table class="rlist">
              <thead>
                <tr>
                  <th>{ui('colName')}</th>
                  <th>{ui('colCode')}</th>
                  <th>{ui('colDiff')}</th>
                  <th>{ui('colPlayers')}</th>
                  <th>{ui('colTimeout')}</th>
                  <th>{ui('colStatus')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rooms.map((r) => {
                  const tok = tokens[r.code];
                  const open = r.status === 'lobby' && !r.solo && r.activePlayers < r.maxPlayers;
                  return (
                    <tr key={r.code} class={tok ? 'mine' : ''}>
                      <td class="nm" title={`${ui('host')}: ${r.hostNickname}`}>
                        {r.name}
                        {r.solo && <span class="dim"> ({ui('soloTag')})</span>}
                      </td>
                      <td class="mono">{r.code}</td>
                      <td>{r.difficulty}</td>
                      <td>
                        {r.activePlayers}/{r.maxPlayers}
                      </td>
                      <td>
                        {r.solo ? '-' : timeoutLabel(r.timeoutPolicy)}
                        {!r.solo && r.timeoutPolicy !== 'none' && r.businessHoursOnly && <span class="dim"> {ui('bizShort')}</span>}
                      </td>
                      <td class={r.status === 'lobby' ? 'yellow' : 'dim'}>{r.status === 'lobby' ? ui('stLobby') : ui('stRunning', { n: r.floor ?? 1 })}</td>
                      <td class="actions">
                        {tok ? (
                          <button class="act armed" onClick={() => props.onResume(r.code, tok)}>
                            {ui('resume')}
                          </button>
                        ) : open ? (
                          <button class="act" disabled={busy} onClick={() => join(r.code)}>
                            {ui('join')}
                          </button>
                        ) : (
                          <span class="dim">{r.status === 'lobby' ? ui('full') : ui('inProgress')}</span>
                        )}
                        {props.admin && (
                          <span class="admin-acts">
                            <button class="act" onClick={() => props.admin!.onWatch(r.code)}>
                              {ui('watch')}
                            </button>
                            {delAsk === r.code ? (
                              <>
                                <button
                                  class="act danger"
                                  disabled={busy}
                                  onClick={() =>
                                    run(async () => {
                                      await props.admin!.onDelete(r.code);
                                      setDelAsk(null);
                                      await refresh();
                                    })
                                  }
                                >
                                  {ui('delYes')}
                                </button>
                                <button class="act" onClick={() => setDelAsk(null)}>
                                  {ui('cancel')}
                                </button>
                              </>
                            ) : (
                              <button class="act" onClick={() => setDelAsk(r.code)}>
                                {ui('delete')}
                              </button>
                            )}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </div>
      <div class="dim pad boss-pick">
        {ht('bossKey')}:{' '}
        {BOSS_PRESETS.map((p) => (
          <button class={`act small ${props.bossPreset === p ? 'armed' : ''}`} onClick={() => props.onBossPreset(p)}>
            {ht(`preset.${p}` as HallKey)}
          </button>
        ))}{' '}
        <span class="dim">{ht('bossHint')}</span>
      </div>
      <div class="dim pad">{ui('cliTip')}</div>
    </div>
  );
}
