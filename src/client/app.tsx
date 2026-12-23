import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { CLASSES, CONSUMABLES, GEAR, RELICS, ZONE_NAMES, nodeLabel, findNode } from '../engine';
import type { LogEvent, RunState } from '../engine/types';
import type { ChatMsg, JoinRes, KickedEvent, RoomView, Notice } from '../shared/api';
import { api, getToken, setToken, store, adminApi } from './api';
import { BOSS_PRESETS, BossScreen, bossTitle, getBossPreset, parseBossPreset, setBossPreset, type BossPreset } from './boss';
import { hintsFor } from './hints';
import { ActionBar, HudArena, MapGraph, type FloatNum, type TargetMode } from './hud';
import { AnnounceBar, KickButton, SpectatorBar } from './adminui';
import { ChatBar, chatLine, chatText } from './chat';
import { BagPanel, canUseItems } from './bag';
import { ArtStage } from './art';
import { ART_STEP_MS, FOLLOW_STEP_MS, impactDelay, motionFor, motionSig, type Motion } from './motion';
import { HomeScreen, type CreateForm } from './home';
import { getLang, L, setLang, tr, ui, type Lang } from './i18n';
import { Arena, HallView, LobbyPanel, MapView, PhasePanel, type Flash, type HpOverride } from './panels';
import { HOME_HELP, parseCommand } from './parser';
import { HOME_HELP_KO } from './i18n';

interface Line {
  key: string;
  lv: string;
  text: string;
  node?: preact.ComponentChildren;
  ts: string;
}

const STEP_MS = 200;
const FLOAT_MS = 1100;

type ViewMode = 'art' | 'hud' | 'cli';
const FIRST_LOAD_LINES = 40;

function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function codeFromUrl(): string | null {
  const m = /^\/job\/cmd\/([A-Za-z0-9]{4,8})\/console\/?$/.exec(location.pathname);
  return m ? m[1].toUpperCase() : null;
}

let localKey = 0;
function localLine(lv: string, text: string, node?: preact.ComponentChildren): Line {
  localKey += 1;
  return { key: `l${localKey}`, lv, text, node, ts: timeTag() };
}
function serverLine(e: LogEvent): Line {
  return { key: `s${e.seq}`, lv: e.lv, text: e.text, ts: timeTag() };
}

function timeTag(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

function hpSnapshot(s: RunState | null): Record<string, { hp: number; shield: number }> {
  const out: Record<string, { hp: number; shield: number }> = {};
  if (!s) return out;
  for (const p of s.players) out[p.id] = { hp: p.hp, shield: p.shield };
  for (const e of s.enemies) out[e.uid] = { hp: e.hp, shield: 0 };
  return out;
}

// ---------------------------------------------------------------- desktop notifications

function notifyEnabled(): boolean {
  return store('cmd.notify') !== 'off';
}
function sendNotification(title: string, body: string): void {
  if (!notifyEnabled() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, tag: 'cmd-build', silent: false });
  } catch {
    /* ignore */
  }
}

function setFavicon(active: boolean): void {
  const dot = active ? '<circle cx="25" cy="7" r="6" fill="#3b8eea"/>' : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="1" y="4" width="30" height="24" rx="3" fill="#2b2b2b" stroke="#888" stroke-width="2"/><path d="M7 12l5 4-5 4" stroke="#ccc" stroke-width="2" fill="none"/><path d="M14 21h9" stroke="#ccc" stroke-width="2"/>${dot}</svg>`;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
}

// ---------------------------------------------------------------- app

export function App() {
  const [urlCode, setUrlCode] = useState<string | null>(codeFromUrl());
  const [session, setSession] = useState<{ code: string; token: string; watch?: boolean } | null>(() => {
    const c = codeFromUrl();
    const t = c ? getToken(c) : null;
    return c && t ? { code: c, token: t } : null;
  });
  const [view, setView] = useState<RoomView | null>(null);
  const [shown, setShownState] = useState<RunState | null>(null);
  const [over, setOver] = useState<HpOverride>({});
  const [flash, setFlash] = useState<Flash>({});
  const [lines, setLines] = useState<Line[]>(() => [
    localLine('INFO', 'C:\\dungeon> cmd --version'),
    localLine('INFO', 'Dungeon of CMD 1.0.0'),
    localLine('DIM', 'Type help for commands. Esc Esc hides everything instantly.'),
  ]);
  const [input, setInput] = useState('');
  const [disguised, setDisguised] = useState(false);
  const [bossPreset, setBossPresetState] = useState<BossPreset>(() => getBossPreset());
  const [playing, setPlaying] = useState(false);
  const [lang, setLangState] = useState<Lang>(getLang());
  const [mode, setMode] = useState<ViewMode>(() => {
    const v = store('cmd.view');
    return v === 'cli' || v === 'hud' || v === 'art' ? v : 'art';
  });
  const hud = mode !== 'cli';
  const art = mode === 'art';
  const [motions, setMotions] = useState<Motion[]>([]);
  const artRef = useRef(false);
  artRef.current = art;
  const [showMap, setShowMap] = useState(false);
  const [showBag, setShowBag] = useState(false);
  const [floats, setFloats] = useState<FloatNum[]>([]);
  const [target, setTarget] = useState<TargetMode>(null);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [bagFor, setBagFor] = useState<string | null>(null);
  const [adminKey, setAdminKey] = useState<string | null>(() => store('cmd.adminKey'));
  const adminRef = useRef<string | null>(adminKey);
  adminRef.current = adminKey;
  const [annOpen, setAnnOpen] = useState(false);
  const [banner, setBanner] = useState<{ text: string; all: boolean; key: string } | null>(null);
  const bannerTimer = useRef(0);
  const seenNotices = useRef(new Set<string>());
  const seenChats = useRef(new Set<string>());
  const [chatOpen, setChatOpen] = useState(false);

  const viewRef = useRef<RoomView | null>(null);
  const shownRef = useRef<RunState | null>(null);
  const disp = useRef<Record<string, { hp: number; shield: number }>>({});
  const floatKey = useRef(0);
  const motionKey = useRef(0);
  const lastSig = useRef<string | null>(null);
  const playId = useRef(0);
  const lastSeq = useRef(-1);
  const queue = useRef<LogEvent[]>([]);
  const timer = useRef<number>(0);
  const history = useRef<string[]>([]);
  const histIdx = useRef(-1);
  const lastEsc = useRef(0);
  const logEnd = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const prevTurn = useRef<{ myTurn: boolean; phase: string | null; boss: boolean }>({ myTurn: false, phase: null, boss: false });

  const setShown = useCallback((s: RunState | null) => {
    shownRef.current = s;
    setShownState(s);
  }, []);

  const print = useCallback((lv: string, text: string, node?: preact.ComponentChildren) => {
    setLines((prev) => {
      const next = [...prev, localLine(lv, text, node)];
      return next.length > 600 ? next.slice(next.length - 600) : next;
    });
  }, []);

  /** An admin notice: once per id, into the log and a banner for 6 seconds. Old ones are only marked as seen. */
  const showNotice = useCallback(
    (n: Notice, serverTime = Date.now()) => {
      if (seenNotices.current.has(n.id)) return;
      seenNotices.current.add(n.id);
      if (serverTime - n.at > 60_000) return;
      print('NOTICE', `${n.all ? `[${ui('noticeAll')}] ` : ''}${n.text}`);
      setBanner({ text: n.text, all: n.all, key: n.id });
      clearTimeout(bannerTimer.current);
      bannerTimer.current = window.setTimeout(() => setBanner(null), 6000);
    },
    [print],
  );

  /** A party chat line: once per id, printed as typed (no translation). */
  const showChat = useCallback(
    (c: ChatMsg) => {
      if (seenChats.current.has(c.id)) return;
      seenChats.current.add(c.id);
      print('CHAT', chatLine(c));
    },
    [print],
  );

  // Admin login: /?admin=<key> (removed from the address bar right away) or a key saved earlier.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('admin');
    if (fromUrl !== null) {
      params.delete('admin');
      const q = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : '') + window.location.hash);
    }
    const key = fromUrl || store('cmd.adminKey');
    if (!key) return;
    adminApi
      .verify(key)
      .then(() => {
        store('cmd.adminKey', key);
        setAdminKey(key);
        if (fromUrl) print('OK', ui('adminOn'));
      })
      .catch((e: Error) => {
        if (fromUrl) print('ERROR', ui('adminBad'));
        if (/forbidden|403/i.test(e.message)) {
          store('cmd.adminKey', null);
          setAdminKey(null);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeLang = useCallback(
    (l: Lang, announce = true) => {
      setLang(l);
      setLangState(l);
      if (announce) print('OK', l === 'ko' ? 'Language: Korean' : 'Language: English');
    },
    [print],
  );

  const changeBossPreset = useCallback(
    (p: BossPreset) => {
      setBossPreset(p);
      setBossPresetState(p);
      print('OK', L(`Boss key screen: ${p}. Press Esc Esc to try it.`, `보스 키 화면: ${p}. Esc 두 번으로 확인해 보세요.`));
    },
    [print],
  );

  const changeView = useCallback(
    (m: ViewMode) => {
      store('cmd.view', m);
      setMode(m);
      print('OK', m === 'art' ? ui('viewArt') : m === 'hud' ? 'View: HUD' : 'View: CLI (text only)');
    },
    [print],
  );

  // ---------------------------------------------------------------- animation player

  const pushFloat = useCallback((id: string, text: string, cls: FloatNum['cls']) => {
    floatKey.current += 1;
    const key = floatKey.current;
    setFloats((f) => [...f.slice(-12), { key, id, text, cls }]);
    window.setTimeout(() => setFloats((f) => f.filter((x) => x.key !== key)), FLOAT_MS);
  }, []);

  const finishPlayback = useCallback(() => {
    playId.current += 1;
    lastSig.current = null;
    clearTimeout(timer.current);
    timer.current = 0;
    setPlaying(false);
    setOver({});
    setShown(viewRef.current?.state ?? null);
  }, [setShown]);

  const step = useCallback(() => {
    const e = queue.current.shift();
    if (!e) {
      finishPlayback();
      return;
    }
    setLines((prev) => {
      const next = [...prev, serverLine(e)];
      return next.length > 600 ? next.slice(next.length - 600) : next;
    });
    // ART mode: melee dashes and projectiles; damage numbers wait for the hit to land.
    const animate = artRef.current && !reducedMotion();
    let impact = 0;
    let wait = e.text.startsWith('--- TURN') || e.lv === 'DEBUG' ? 60 : STEP_MS;
    if (animate) {
      const sig = motionSig(e.text);
      if (e.text.startsWith('--- TURN')) lastSig.current = null;
      if (!sig) {
        // kill notices and the like sit between the lines of one sweep: keep the current motion
        if (wait === STEP_MS) wait = 260;
      } else if (sig === lastSig.current) wait = FOLLOW_STEP_MS;
      else {
        lastSig.current = sig;
        motionKey.current += 1;
        const m = motionFor(e, queue.current, shownRef.current, motionKey.current);
        if (m) {
          setMotions((list) => [...list.slice(-8), m]);
          impact = impactDelay(m);
          wait = ART_STEP_MS;
        }
      }
    }
    const fire: (() => void)[] = [];
    if (e.hp) {
      const snap = e.hp;
      for (const h of snap) {
        const prev = disp.current[h.id];
        const shield = h.shield ?? prev?.shield ?? 0;
        if (prev) {
          // Prefer the number printed in the log line (passives can move HP between snapshots).
          const printed = e.target === h.id ? /-(\d+) (?:DMG|HP)\b/.exec(e.text) : null;
          const dh = printed && h.hp < prev.hp ? -Number(printed[1]) : h.hp - prev.hp;
          const ds = shield - prev.shield;
          if (dh < 0) fire.push(() => pushFloat(h.id, e.fx === 'crit' && e.target === h.id ? `${dh} CRIT!` : `${dh}`, e.fx === 'crit' && e.target === h.id ? 'crit' : 'dmg'));
          else if (dh > 0) fire.push(() => pushFloat(h.id, `+${dh}`, 'heal'));
          else if (ds < 0 && e.target === h.id) fire.push(() => pushFloat(h.id, 'BLOCKED', 'block'));
          else if (ds > 0 && e.target === h.id) fire.push(() => pushFloat(h.id, `+${ds} SHD`, 'block'));
        }
        disp.current[h.id] = { hp: h.hp, shield };
      }
      fire.push(() =>
        setOver((o) => {
          const n = { ...o };
          for (const h of snap) n[h.id] = { hp: h.hp, shield: h.shield };
          return n;
        }),
      );
    }
    if (e.fx === 'miss' && e.target) {
      const t = e.target;
      fire.push(() => pushFloat(t, 'MISS', 'miss'));
    }
    if (e.target && e.fx) {
      const t = e.target;
      const fx = e.fx;
      fire.push(() => {
        setFlash((f) => ({ ...f, [t]: fx }));
        window.setTimeout(
          () =>
            setFlash((f) => {
              const n = { ...f };
              if (n[t] === fx) delete n[t];
              return n;
            }),
          animate ? 300 : STEP_MS + 60,
        );
      });
    }
    if (impact > 0) {
      const id = playId.current;
      window.setTimeout(() => {
        if (id === playId.current) fire.forEach((f) => f());
      }, impact);
    } else fire.forEach((f) => f());
    timer.current = window.setTimeout(step, wait);
  }, [finishPlayback, pushFloat]);

  const skip = useCallback(() => {
    if (!timer.current && queue.current.length === 0) return;
    const rest = queue.current.splice(0);
    setLines((prev) => [...prev, ...rest.map(serverLine)].slice(-600));
    setFloats([]);
    finishPlayback();
  }, [finishPlayback]);

  // ---------------------------------------------------------------- loading state

  const leaving = useRef<string | null>(null);
  const load = useCallback(async () => {
    if (!session) return;
    try {
      const v = session.watch ? await adminApi.watch(adminRef.current ?? '', session.code) : await api.state(session.code, session.token);
      viewRef.current = v;
      setView(v);
      for (const n of v.notices ?? []) showNotice(n, v.serverTime);
      for (const c of v.chats ?? []) showChat(c);
      const s = v.state;
      if (!s) {
        setShown(null);
        return;
      }
      const fresh = s.log.filter((e) => e.seq > lastSeq.current);
      if (lastSeq.current < 0) {
        setLines((prev) => [...prev, ...fresh.slice(-FIRST_LOAD_LINES).map(serverLine)]);
        lastSeq.current = s.seq;
        setShown(s);
        return;
      }
      lastSeq.current = Math.max(lastSeq.current, s.seq);
      if (fresh.length === 0) {
        if (!timer.current) setShown(s);
        return;
      }
      queue.current.push(...fresh.filter((e) => e.lv !== 'DEBUG'));
      if (!timer.current) {
        setPlaying(true);
        if (!shownRef.current) setShown(s);
        disp.current = hpSnapshot(shownRef.current);
        timer.current = window.setTimeout(step, 30);
      }
    } catch (err) {
      // The seat was just given up on purpose: late updates for it are expected to fail.
      if (leaving.current === session.code) return;
      const msg = (err as Error).message;
      print('ERROR', msg);
      if (/token|not found|forbidden/i.test(msg)) {
        if (!session.watch) setToken(session.code, null);
        setSession(null);
        setView(null);
      }
    }
  }, [session, step, print, setShown, showNotice, showChat]);

  // Reset when the session changes.
  useEffect(() => {
    lastSeq.current = -1;
    queue.current = [];
    clearTimeout(timer.current);
    timer.current = 0;
    setOver({});
    setShown(null);
    setView(null);
    viewRef.current = null;
    if (!session) return;
    load();
    let es: EventSource | null = null;
    let poll = 0;
    try {
      const url = session.watch ? adminApi.eventsUrl(adminRef.current ?? '', session.code) : `/api/rooms/${session.code}/events?token=${encodeURIComponent(session.token)}`;
      es = new EventSource(url);
      es.addEventListener('update', () => loadRef.current());
      es.addEventListener('notice', (ev) => {
        try {
          showNoticeRef.current(JSON.parse((ev as MessageEvent).data) as Notice);
        } catch {
          /* ignore a malformed notice */
        }
      });
      es.addEventListener('chat', (ev) => {
        try {
          showChatRef.current(JSON.parse((ev as MessageEvent).data) as ChatMsg);
        } catch {
          /* ignore a malformed chat line */
        }
      });
      es.addEventListener('kicked', (ev) => {
        try {
          const k = JSON.parse((ev as MessageEvent).data) as KickedEvent;
          if (session.watch || k.playerId !== viewRef.current?.me.id) return;
          es?.close();
          kickedRef.current(session.code);
        } catch {
          /* ignore */
        }
      });
      es.addEventListener('room_deleted', () => {
        es?.close();
        roomDeletedRef.current(session.code, !!session.watch);
      });
      es.onerror = () => {
        if (!poll) poll = window.setInterval(() => loadRef.current(), 15000);
      };
    } catch {
      poll = window.setInterval(() => loadRef.current(), 15000);
    }
    return () => {
      es?.close();
      clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const loadRef = useRef(load);
  loadRef.current = load;
  const showNoticeRef = useRef(showNotice);
  showNoticeRef.current = showNotice;
  const roomDeletedRef = useRef((_code: string, _watch: boolean) => {});
  const showChatRef = useRef(showChat);
  showChatRef.current = showChat;
  const kickedRef = useRef((_code: string) => {});

  // Start screen: listen for notices sent to every room.
  useEffect(() => {
    if (session) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/events');
      es.addEventListener('notice', (ev) => {
        try {
          showNoticeRef.current(JSON.parse((ev as MessageEvent).data) as Notice);
        } catch {
          /* ignore */
        }
      });
    } catch {
      /* no live notices on the start screen */
    }
    return () => es?.close();
  }, [session]);

  // Any state change cancels a half-finished click action.
  const version = view?.state?.version ?? -1;
  useEffect(() => {
    setTarget(null);
    setItemsOpen(false);
  }, [version]);

  // ---------------------------------------------------------------- title, favicon, notifications

  const myTurn = !!view && view.room.status === 'running' && view.pending.includes(view.me.id) && !view.submitted.includes(view.me.id);
  useEffect(() => {
    const base = view ? `cmd -- build #${view.room.runNo}` : 'cmd -- build';
    document.title = disguised ? bossTitle(bossPreset, base) : myTurn ? `(1) ${base}` : base;
    setFavicon(myTurn && !disguised);
  }, [myTurn, view, disguised, bossPreset]);

  useEffect(() => {
    if (!view?.state) return;
    const s = view.state;
    const prev = prevTurn.current;
    const boss = s.phase === 'combat' && s.nodeType === 'boss';
    const away = document.hidden || disguised || !document.hasFocus();
    const title = `CMD Build #${view.room.runNo} -- `;
    const stage = `Stage ${s.zone}-${Math.max(1, s.depth + 1)}`;
    if (away && !view.room.solo) {
      if (boss && !prev.boss) sendNotification(title + 'Deploy stage started', `${stage}: production deploy requires review`);
      else if (myTurn && !prev.myTurn) sendNotification(title + 'Action required', `${stage} ready`);
      if (prev.phase === 'combat' && s.phase !== 'combat') sendNotification(title + (s.phase === 'result' && !s.result?.victory ? 'Failed' : 'Stage passed'), `${stage} finished`);
    }
    prevTurn.current = { myTurn, phase: s.phase, boss };
  }, [view, myTurn, disguised]);

  // ---------------------------------------------------------------- boss key

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      setTarget(null);
      setItemsOpen(false);
      const t = Date.now();
      if (t - lastEsc.current < 400) {
        lastEsc.current = 0;
        setDisguised((d) => !d);
        ev.preventDefault();
      } else lastEsc.current = t;
    };
    const onBlur = () => {
      if (store('cmd.autohide') === 'on') setDisguised(true);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => {
    if (!disguised) inputRef.current?.focus();
  }, [disguised]);

  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'end' });
  }, [lines]);

  // ---------------------------------------------------------------- commands

  const goHome = useCallback((replace = false) => {
    setSession(null);
    setView(null);
    viewRef.current = null;
    setUrlCode(null);
    setChatOpen(false);
    history.current = history.current.slice(-50);
    if (replace) window.history.replaceState(null, '', '/');
    else window.history.pushState(null, '', '/');
  }, []);

  roomDeletedRef.current = (code: string, watch: boolean) => {
    leaving.current = code;
    if (!watch) {
      setToken(code, null);
      if (store('cmd.last') === code) store('cmd.last', null);
    }
    goHome();
    print('WARN', ui('roomDeleted'));
  };

  /** An admin removed this player: a clear message instead of a token error, and back to "/". */
  kickedRef.current = (code: string) => {
    leaving.current = code;
    setToken(code, null);
    if (store('cmd.last') === code) store('cmd.last', null);
    goHome(true);
    const msg = ui('kickedMe');
    print('WARN', msg);
    setBanner({ text: msg, all: false, key: `kicked-${code}-${Date.now()}` });
    clearTimeout(bannerTimer.current);
    bannerTimer.current = window.setTimeout(() => setBanner(null), 6000);
  };

  /** Party chat: send one line (false when it could not be sent). */
  const sendChat = useCallback(
    async (text: string): Promise<boolean> => {
      if (!session) {
        print('ERROR', ui('chatNoRoom'));
        return false;
      }
      if (session.watch) {
        print('ERROR', ui('chatSpectator'));
        return false;
      }
      try {
        const r = await api.chat(session.code, session.token, text);
        showChat(r.chat);
        return true;
      } catch (e) {
        print('ERROR', tr((e as Error).message));
        return false;
      }
    },
    [session, print, showChat],
  );

  /** Admin: watch a room without a seat. */
  const watchRoom = useCallback(
    (code: string) => {
      if (!adminRef.current) return print('ERROR', ui('needAdmin'));
      setShowBag(false);
      setBagFor(null);
      setSession({ code: code.toUpperCase(), token: '', watch: true });
      print('INFO', `${ui('watching')}: ${code.toUpperCase()}`);
    },
    [print],
  );

  const adminCall = useCallback(
    async (f: (key: string) => Promise<unknown>, okMsg?: string) => {
      const key = adminRef.current;
      if (!key) return print('ERROR', ui('needAdmin'));
      try {
        await f(key);
        if (okMsg) print('OK', okMsg);
      } catch (e) {
        print('ERROR', tr((e as Error).message));
      }
    },
    [print],
  );

  const announce = useCallback(
    async (message: string, all: boolean) => {
      const key = adminRef.current;
      if (!key) return print('ERROR', ui('needAdmin'));
      const code = session?.code;
      if (all || !code) {
        const r = await adminApi.broadcast(key, message);
        print('OK', ui('bcSent', { n: r.rooms }));
        showNotice(r.notice);
      } else {
        const r = await adminApi.announce(key, code, message);
        print('OK', ui('annSent'));
        showNotice(r.notice);
      }
    },
    [print, session, showNotice],
  );

  const enterRoom = useCallback((code: string, token: string) => {
    setToken(code, token);
    store('cmd.last', code);
    window.history.pushState(null, '', `/job/cmd/${code}/console`);
    setUrlCode(code);
    setSession({ code, token });
  }, []);

  const leaveAsked = useRef(0);
  /** Leave the current room for good: the server frees the seat / marks the hero as gone. */
  const leaveRoom = useCallback(async () => {
    if (!session) return;
    if (session.watch) return goHome();
    const { code, token } = session;
    leaving.current = code;
    try {
      await api.leave(code, token);
    } catch (err) {
      if (!/token|not found/i.test((err as Error).message)) {
        leaving.current = null;
        print('ERROR', tr((err as Error).message));
        return;
      }
    }
    setToken(code, null);
    if (store('cmd.last') === code) store('cmd.last', null);
    goHome();
    print('OK', ui('leftRoom'));
  }, [session, goHome, print]);

  const createFromForm = useCallback(
    async (f: CreateForm) => {
      const solo = f.players === 1;
      const res = await api.create({
        nickname: f.nickname,
        name: f.name || undefined,
        solo,
        maxPlayers: f.players,
        difficulty: f.difficulty,
        timeout: solo ? 'none' : f.timeout,
        businessHours: solo ? false : f.businessHours,
        isPrivate: f.isPrivate || undefined,
        passcode: f.passcode || undefined,
      });
      print('OK', solo ? `Solo room ${res.code} created. Pick a class: class tank|dealer|healer|debuffer` : `Room ${res.code} created. Share the code, pick a class, then ready.`);
      enterRoom(res.code, res.token);
    },
    [print, enterRoom],
  );

  /** After a join: shift joins land straight in the running run. */
  const joined = useCallback(
    (res: JoinRes) => {
      if (res.shift === 'takeover') print('OK', ui('shiftTakeover', { code: res.code }));
      else if (res.shift === 'new') print('OK', ui('shiftNew', { code: res.code }));
      else print('OK', `Joined room ${res.code}. Pick a class, then ready.`);
      enterRoom(res.code, res.token);
    },
    [print, enterRoom],
  );

  const joinFromHome = useCallback(
    async (code: string, nickname: string, passcode?: string) => {
      joined(await api.join(code, nickname, { passcode: passcode || undefined }));
    },
    [joined],
  );

  const runLocal = useCallback(
    async (cmd: string, args: string[]) => {
      const v = viewRef.current;
      switch (cmd) {
        case 'help':
        case '?':
          for (const l of helpLines(v, !!adminRef.current)) print('DIM', l);
          break;
        case 'admin': {
          const a = args[0] ?? '';
          if (!a) return print(adminRef.current ? 'OK' : 'ERROR', adminRef.current ? ui('adminOn') : 'Usage: admin <key> | admin off');
          if (a.toLowerCase() === 'off') {
            store('cmd.adminKey', null);
            setAdminKey(null);
            setAnnOpen(false);
            if (session?.watch) goHome();
            return print('OK', ui('adminOff'));
          }
          try {
            await adminApi.verify(a);
            store('cmd.adminKey', a);
            setAdminKey(a);
            print('OK', ui('adminOn'));
          } catch {
            print('ERROR', ui('adminBad'));
          }
          break;
        }
        case 'ann':
        case 'bc': {
          if (!adminRef.current) return print('ERROR', ui('needAdmin'));
          const msg = args.join(' ').trim();
          if (!msg) return print('ERROR', `Usage: ${cmd} <message>`);
          if (cmd === 'ann' && !session) return print('ERROR', 'ann works inside a room. Use bc for every room.');
          try {
            await announce(msg, cmd === 'bc');
          } catch (e) {
            print('ERROR', tr((e as Error).message));
          }
          break;
        }
        case 'watch': {
          if (!adminRef.current) return print('ERROR', ui('needAdmin'));
          if (!args[0]) return print('ERROR', 'Usage: watch <CODE>');
          watchRoom(args[0]);
          break;
        }
        case 'force': {
          if (!adminRef.current || !session) return print('ERROR', ui('needAdmin'));
          await adminCall((k) => adminApi.forceTurn(k, session.code), ui('forced'));
          break;
        }
        case 'clear':
        case 'cls':
          setLines([]);
          break;
        case 'boss':
          setDisguised(true);
          break;
        case 'bossmode': {
          if (!args[0]) {
            print('INFO', L(`Boss key screen: ${bossPreset} (choose: ${BOSS_PRESETS.join(' | ')})`, `보스 키 화면: ${bossPreset} (선택: ${BOSS_PRESETS.join(' | ')})`));
            break;
          }
          const p = parseBossPreset(args[0]);
          if (!p) return print('ERROR', L(`Usage: bossmode ${BOSS_PRESETS.join(' | ')}`, `사용법: bossmode ${BOSS_PRESETS.join(' | ')}`));
          changeBossPreset(p);
          break;
        }
        case 'lang': {
          const a = (args[0] ?? '').toLowerCase();
          const l: Lang = a === 'ko' || a === 'kr' || a === 'korean' ? 'ko' : a === 'en' || a === 'english' ? 'en' : getLang() === 'en' ? 'ko' : 'en';
          changeLang(l);
          break;
        }
        case 'view': {
          const a = (args[0] ?? '').toLowerCase();
          const order: ViewMode[] = ['art', 'hud', 'cli'];
          const pickMode: ViewMode = a === 'cli' || a === 'text' ? 'cli' : a === 'hud' ? 'hud' : a === 'art' || a === 'gfx' ? 'art' : order[(order.indexOf(mode) + 1) % 3];
          changeView(pickMode);
          break;
        }
        case 'notify': {
          const on = (args[0] ?? 'on').toLowerCase() !== 'off';
          store('cmd.notify', on ? 'on' : 'off');
          if (on && typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
            const p = await Notification.requestPermission();
            print(p === 'granted' ? 'OK' : 'WARN', p === 'granted' ? 'Desktop alerts enabled.' : 'The browser blocked desktop alerts.');
          } else print('OK', `Desktop alerts ${on ? 'enabled' : 'disabled'}.`);
          break;
        }
        case 'autohide': {
          const on = (args[0] ?? 'on').toLowerCase() !== 'off';
          store('cmd.autohide', on ? 'on' : 'off');
          print('OK', `Auto boss key on focus loss ${on ? 'enabled' : 'disabled'}.`);
          break;
        }
        case 'hall': {
          const h = await api.hall();
          print('INFO', 'Hall of Fame (latest runs)', <HallView entries={h} />);
          break;
        }
        case 'map': {
          const s = v?.state;
          if (!s) return print('ERROR', 'No active run.');
          if (hud) {
            setShowBag(false);
            setShowMap((m) => !m);
            break;
          }
          print('INFO', `FLOOR ${s.zone}: ${ZONE_NAMES[s.zone]}`);
          s.map.depths.forEach((row, d) => print('DIM', `  room ${d + 1}: ${row.map((n) => (n.id === s.nodeId ? `(${nodeLabel(n.type)})` : nodeLabel(n.type))).join(' | ')}`));
          print('DIM', `  room ${s.map.depths.length + 1}: BOSS`);
          break;
        }
        case 'inv':
        case 'inventory':
        case 'bag': {
          if (!v?.state || v.room.status === 'lobby') return print('ERROR', ui('noRun'));
          setShowMap(false);
          setShowBag((b) => !b);
          break;
        }
        case 'me':
        case 'status':
        case 'skills': {
          const s = v?.state;
          const me = s?.players.find((p) => p.id === v?.me.id);
          if (!s || !me) return print('ERROR', 'No active run.');
          const c = CLASSES[me.cls];
          print('INFO', `@${me.name} ${c.name}  HP ${me.hp}/${me.maxHp}  ATK ${me.atk}  DEF ${me.def}  SPD ${me.spd}  MP ${me.mp}/10 (+${me.mpRegen}/turn)  Gold ${me.gold}`);
          c.skills.forEach((sk, i) => print('DIM', `  s${i + 1} ${sk.name}${me.skillLv[i] ? ` +${me.skillLv[i]}` : ''}  MP ${sk.mp} CD ${sk.cd}  ${sk.desc}`));
          print('DIM', `  passive ${c.passive.name}: ${c.passive.desc}`);
          if (me.items.length) print('DIM', `  items: ${me.items.map((id, i) => `${i + 1}) ${CONSUMABLES[id].name}`).join('  ')}`);
          if (me.gear.length) print('DIM', `  gear: ${me.gear.map((g) => GEAR[g].name).join(', ')}`);
          if (me.relics.length) print('DIM', `  relics: ${me.relics.map((r) => RELICS[r].name).join(', ')}`);
          break;
        }
        case 'resume': {
          const last = store('cmd.last');
          const tok = last ? getToken(last) : null;
          if (last && tok) enterRoom(last, tok);
          else print('ERROR', 'No previous room on this browser.');
          break;
        }
        case 'home':
        case 'new':
          goHome();
          print('INFO', ui('backHome'));
          break;
        case 'leave':
        case 'exit': {
          if (!session) return print('ERROR', L('You are not in a room.', '방에 들어가 있지 않습니다.'));
          if (session.watch) {
            goHome();
            break;
          }
          const sure = ['-y', 'yes', 'confirm'].includes((args[0] ?? '').toLowerCase()) || Date.now() - leaveAsked.current < 10_000;
          if (!sure) {
            leaveAsked.current = Date.now();
            print('WARN', ui('leaveTwice'));
            break;
          }
          leaveAsked.current = 0;
          await leaveRoom();
          break;
        }
      }
    },
    [print, goHome, enterRoom, changeLang, changeView, hud, mode, session, leaveRoom, announce, watchRoom, adminCall, bossPreset, changeBossPreset],
  );

  const submit = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text) {
        skip();
        return;
      }
      const secret = /^admin\s+(?!off\b)\S/i.test(text);
      if (!secret) history.current.push(text);
      histIdx.current = -1;
      print('CMD', secret ? '$ admin ********' : `$ ${text}`);
      setTarget(null);
      setItemsOpen(false);
      const v = viewRef.current;
      const said = chatText(text);
      if (said !== null) {
        if (!said) return print('ERROR', ui('chatUsage'));
        await sendChat(said);
        return;
      }
      const parsed = parseCommand(text, v, urlCode);
      if (session?.watch && (parsed.kind === 'act' || parsed.kind === 'lobby' || parsed.kind === 'undo')) {
        print('ERROR', ui('spectatorNoAct'));
        return;
      }
      try {
        switch (parsed.kind) {
          case 'none':
            return;
          case 'error':
            print('ERROR', parsed.msg);
            return;
          case 'local':
            await runLocal(parsed.cmd, parsed.args);
            return;
          case 'create': {
            const res = await api.create({
              nickname: parsed.nickname,
              solo: parsed.solo,
              maxPlayers: parsed.maxPlayers,
              difficulty: parsed.difficulty,
              timeout: parsed.timeout,
              businessHours: parsed.businessHours,
            });
            print('OK', parsed.solo ? `Solo room ${res.code} created. Pick a class: class tank|dealer|healer|debuffer` : `Room ${res.code} created. Share the code, pick a class, then ready.`);
            enterRoom(res.code, res.token);
            return;
          }
          case 'join': {
            joined(await api.join(parsed.code, parsed.nickname, { passcode: parsed.passcode }));
            return;
          }
          case 'lobby': {
            if (!session) return print('ERROR', 'Join a room first.');
            const req = { ...parsed.req };
            if (v?.room.solo && req.cls) req.ready = true;
            await api.lobby(session.code, session.token, req);
            if (req.idle) print('OK', `Idle action set to ${req.idle === 'def' ? 'defend' : 'auto-play'}.`);
            else if (req.cls) print('OK', `Class: ${CLASSES[req.cls].name}${v?.room.solo ? '. Starting the run...' : '. Type ready when set.'}`);
            await load();
            return;
          }
          case 'undo':
            if (!session) return;
            await api.undo(session.code, session.token);
            print('OK', 'Submission canceled.');
            await load();
            return;
          case 'act': {
            if (!session) return print('ERROR', 'Join a room first.');
            const res = await api.act(session.code, session.token, parsed.action);
            if (!res.resolved && parsed.action.type !== 'plan' && v && !v.room.solo && !['reroll', 'buy', 'rest'].includes(parsed.action.type)) {
              const waiting = v.pending.filter((id) => id !== v.me.id && !v.submitted.includes(id));
              const names = waiting.map((id) => '@' + (v.lobby.find((p) => p.id === id)?.name ?? id)).join(', ');
              print('INFO', `Submitted. Waiting for ${names || 'the party'}... (undo to change)`);
            }
            await load();
            return;
          }
        }
      } catch (err) {
        print('ERROR', (err as Error).message);
      }
    },
    [print, runLocal, enterRoom, load, session, urlCode, skip, sendChat, joined],
  );

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const t = input;
      setInput('');
      submit(t);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      const h = history.current;
      if (!h.length) return;
      histIdx.current = histIdx.current < 0 ? h.length - 1 : Math.max(0, histIdx.current - 1);
      setInput(h[histIdx.current]);
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      const h = history.current;
      if (histIdx.current < 0) return;
      histIdx.current += 1;
      if (histIdx.current >= h.length) {
        histIdx.current = -1;
        setInput('');
      } else setInput(h[histIdx.current]);
    } else if (ev.key === 'Tab') {
      ev.preventDefault();
      const done = complete(input, viewRef.current, urlCode);
      if (done.text !== input) setInput(done.text);
      else if (done.options.length > 1) print('DIM', done.options.join('   '));
    }
  };

  /** Fill the prompt with a clicked example, or run it right away when prefixed with "!". */
  const pick = useCallback(
    (text: string) => {
      if (viewRef.current?.spectator) {
        const hero = text.startsWith('@') ? viewRef.current.state?.players.find((p) => '@' + p.name === text.trim()) : null;
        if (hero) {
          setShowMap(false);
          setBagFor(hero.id);
          setShowBag(true);
        }
        return;
      }
      if (text.startsWith('!')) {
        submit(text.slice(1));
        inputRef.current?.focus();
        return;
      }
      setInput((cur) => {
        if (/^(e\d+|@\S+)$/.test(text)) {
          // Clicking a target: append to the current command (or start an attack / heal).
          const base = cur.trim();
          if (!base) return text.startsWith('e') ? `atk ${text}` : `s1 ${text}`;
          const parts = base.split(/\s+/);
          if (parts.length >= 2 && /^(e\d+|@\S+)$/.test(parts[parts.length - 1])) parts.pop();
          return `${parts.join(' ')} ${text}`;
        }
        return text;
      });
      inputRef.current?.focus();
    },
    [submit],
  );

  /** Action bar button: run now, or wait for a target card click. */
  const onAct = useCallback(
    (base: string, kind: 'enemy' | 'ally' | 'none') => {
      const v = viewRef.current;
      const s = v?.state;
      const me = s?.players.find((p) => p.id === v?.me.id);
      if (!v || !s || !me) return;
      if (target?.base === base) {
        setTarget(null);
        return;
      }
      if (kind === 'none') return void submit(base);
      if (kind === 'enemy') {
        const alive = s.enemies.filter((e) => e.alive);
        if (alive.length === 1) return void submit(`${base} ${alive[0].uid}`);
        setTarget({ base, kind });
        return;
      }
      const allies = s.players.filter((p) => p.alive);
      if (v.room.solo || allies.length <= 1) return void submit(`${base} @${me.name}`);
      setTarget({ base, kind });
    },
    [submit, target],
  );

  const onCard = useCallback(
    (id: string, enemy: boolean) => {
      const s = viewRef.current?.state;
      const name = enemy ? id : '@' + (s?.players.find((p) => p.id === id)?.name ?? id);
      if (viewRef.current?.spectator) {
        if (!enemy) pick(name);
        return;
      }
      if (target && target.kind === (enemy ? 'enemy' : 'ally')) {
        submit(`${target.base} ${name}`);
        return;
      }
      pick(name);
    },
    [target, submit, pick],
  );

  if (disguised) return <BossScreen preset={bossPreset} />;

  const s = shown ?? view?.state ?? null;
  const hints = hintsFor(view, urlCode);
  const running = !!view && !!s && view.room.status !== 'lobby';
  const spectating = !!session?.watch && !!view?.spectator;
  const bagOpen = running && showBag && (!spectating || !!bagFor);
  const mapOverlay = running && showMap && !bagOpen && !(hud && s!.phase === 'vote');
  const useItem = (slot: number, kind: 'self' | 'ally') => {
    setShowBag(false);
    const me = s?.players.find((p) => p.id === view?.me.id);
    const allies = s?.players.filter((p) => p.alive && !p.left) ?? [];
    if (kind === 'ally' && !hud && me && allies.length > 1) return pick(`use ${slot} `);
    onAct(`use ${slot}`, kind === 'ally' ? 'ally' : 'none');
  };
  return (
    <div
      class={`term ${hud ? 'hud' : 'cli'} ${art ? 'art' : ''} lang-${lang}`}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('.log') && playing) skip();
      }}
    >
      <Header
        view={view}
        s={s}
        mode={mode}
        lang={lang}
        showMap={showMap}
        showBag={showBag}
        onMode={changeView}
        onLang={changeLang}
        onMap={() => {
          setShowBag(false);
          setShowMap((m) => !m);
        }}
        onBag={() => {
          setShowMap(false);
          setShowBag((b) => !b);
        }}
        onHome={() => runLocal('home', [])}
        onLeave={leaveRoom}
        admin={!!adminKey}
        spectator={spectating}
        annOpen={annOpen}
        onAnn={() => setAnnOpen((o) => !o)}
        onAdminOff={() => runLocal('admin', ['off'])}
        chatOpen={chatOpen}
        onChat={() => setChatOpen((o) => !o)}
      />
      {banner && (
        <div class="notice-banner" key={banner.key} onClick={() => setBanner(null)} title={ui('close')}>
          <span class="nb-tag">[NOTICE]{banner.all ? ` [${ui('noticeAll')}]` : ''}</span> {banner.text}
        </div>
      )}
      {session && !spectating && chatOpen && <ChatBar onSend={sendChat} onClose={() => setChatOpen(false)} />}
      {adminKey && annOpen && <AnnounceBar inRoom={!!session} onSend={announce} onClose={() => setAnnOpen(false)} />}
      <div class={`main ${!session ? 'at-home' : ''}`}>
        {bagOpen && (
          <BagPanel
            view={view!}
            s={s!}
            mode={mode}
            canUse={!spectating && canUseItems(view, s, playing)}
            onUse={useItem}
            onClose={() => {
              setShowBag(false);
              setBagFor(null);
            }}
            playerId={spectating ? (bagFor ?? undefined) : undefined}
            extra={
              spectating && bagFor && s?.players.find((p) => p.id === bagFor && !p.left) ? (
                <KickButton
                  name={s.players.find((p) => p.id === bagFor)!.name}
                  onKick={() => {
                    const name = s.players.find((p) => p.id === bagFor)!.name;
                    adminCall((k) => adminApi.kick(k, session!.code, bagFor), ui('kicked', { name })).then(() => {
                      setShowBag(false);
                      setBagFor(null);
                    });
                  }}
                />
              ) : null
            }
          />
        )}
        {mapOverlay && <div class="map-overlay">{hud ? <MapGraph view={view!} s={s!} /> : <MapView s={s!} />}</div>}
        {!bagOpen && view && view.room.status === 'lobby' && <LobbyPanel view={view} onPick={pick} art={art} />}
        {!bagOpen && view && s && s.phase === 'combat' && (art ? <ArtStage view={view} s={s} over={over} flash={flash} floats={floats} motions={motions} target={target} onCard={onCard} /> : hud ? <HudArena view={view} s={s} over={over} flash={flash} floats={floats} target={target} onCard={onCard} /> : <Arena view={view} s={s} over={over} flash={flash} onPick={pick} />)}
        {!bagOpen && view && s && s.phase !== 'combat' && view.room.status !== 'lobby' && <PhasePanel view={view} s={s} onPick={pick} mode={mode} />}
        {!session && <HomeScreen
            lang={lang}
            urlCode={urlCode}
            onLang={(l) => changeLang(l)}
            onCreate={createFromForm}
            onJoin={joinFromHome}
            onResume={enterRoom}
            adminKey={adminKey}
            bossPreset={bossPreset}
            onBossPreset={changeBossPreset}
            admin={
              adminKey
                ? {
                    onWatch: watchRoom,
                    onDelete: async (code) => {
                      await adminApi.remove(adminKey, code);
                      print('OK', ui('deleted', { code }));
                    },
                    onBroadcast: (m) => announce(m, true),
                  }
                : undefined
            }
          />}
      </div>
      {spectating && session && (
        <SpectatorBar
          code={session.code}
          onForce={() => adminCall((k) => adminApi.forceTurn(k, session.code), ui('forced'))}
          onAnnounce={() => setAnnOpen((o) => !o)}
          onDelete={() =>
            adminCall((k) => adminApi.remove(k, session.code)).then(() => {
              goHome();
              print('OK', ui('deleted', { code: session.code }));
            })
          }
          onHome={() => goHome()}
        />
      )}
      {!spectating && hud && view && s && s.phase === 'combat' && !playing && (
        <ActionBar
          view={view}
          s={s}
          target={target}
          itemsOpen={itemsOpen}
          onToggleItems={() => setItemsOpen((o) => !o)}
          onAct={onAct}
          onUndo={() => submit('undo')}
          onCancel={() => setTarget(null)}
        />
      )}
      <div class="log">
        <div class="lh">
          [ {tr('COMBAT LOG')} ]{playing && <span class="dim">  {tr('(Enter / click to skip)')}</span>}
        </div>
        {lines.map((l) => (
          <div key={l.key} class={`ll lv-${l.lv}`}>
            {l.lv !== 'CMD' && l.lv !== 'DIM' && <span class="lvl">[{l.lv}]</span>}
            {l.lv !== 'CMD' && l.lv !== 'DIM' && <span class="ts"> {l.ts} </span>}
            {l.lv === 'CMD' || l.lv === 'NOTICE' || l.lv === 'CHAT' ? l.text : tr(l.text)}
            {l.node}
          </div>
        ))}
        <div ref={logEnd} />
      </div>
      <div class="hints">
        <span class="dim">{tr('Hints:')} </span>
        {hints.map((h, i) => (
          <span key={i}>
            {i > 0 && <span class="dim"> | </span>}
            <span class={`click hint ${h.off ? 'off' : ''}`} onClick={() => pick(h.cmd)}>
              {h.label}
            </span>
          </span>
        ))}
      </div>
      <div class="prompt">
        <span class="ps">{myTurn ? <span class="yellow">$</span> : '$'} </span>
        <input
          ref={inputRef}
          value={input}
          onInput={(e) => setInput((e.target as HTMLInputElement).value)}
          onKeyDown={onKeyDown}
          spellcheck={false}
          autocomplete="off"
          autoFocus
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

function Header(props: {
  view: RoomView | null;
  s: RunState | null;
  mode: ViewMode;
  lang: Lang;
  showMap: boolean;
  showBag: boolean;
  onMode: (m: ViewMode) => void;
  onBag: () => void;
  admin: boolean;
  spectator: boolean;
  annOpen: boolean;
  onAnn: () => void;
  onAdminOff: () => void;
  chatOpen: boolean;
  onChat: () => void;
  onLang: (l: Lang) => void;
  onMap: () => void;
  onHome: () => void;
  onLeave: () => void;
}) {
  const { view, s } = props;
  const [, tick] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [adminAsk, setAdminAsk] = useState(false);
  const hasTimer = !!view?.deadline && view.room.status === 'running';
  useEffect(() => {
    if (!hasTimer) return;
    const t = window.setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [hasTimer]);
  useEffect(() => setConfirm(false), [view?.room.code]);
  let text = ' C:\\dungeon>';
  if (view && s) {
    const node = s.nodeId ? findNode(s.map, s.nodeId) : null;
    const room = node ? `${tr('room')} ${node.depth + 1}/${s.map.depths.length + 1}` : tr('entrance');
    const phase = s.phase === 'combat' ? `[${tr(nodeLabel(s.nodeType ?? 'combat'))}]  ${tr('TURN')} ${s.turn}` : `[${tr(s.phase.toUpperCase())}]`;
    text += ` ${L(`floor ${s.zone}`, `${s.zone}층`)} -- ${tr(ZONE_NAMES[s.zone])} -- ${room} ${phase}`;
  } else if (view) text += ` ${tr('room')} ${view.room.code} [${tr('LOBBY')}]`;
  let right = '';
  if (view) {
    right = `build #${view.room.runNo}  ${view.room.difficulty}`;
  }
  // Server time offset keeps the countdown honest when the local clock is off.
  const remaining = hasTimer ? formatRemaining(view!.deadline! - (Date.now() + clockSkew(view!))) : '';
  const running = !!view && !!s && view.room.status !== 'lobby';
  const bagCount = s?.players.find((p) => p.id === view?.me.id)?.items.length ?? 0;
  return (
    <div class="header">
      <span class="htext">
        {view && <span class="rname">{view.room.name}</span>}
        {text}
      </span>
      <span class="hright">
        <span class="dim">{right}</span>
        {remaining && (
          <span class="timer" title={ui('remaining')}>
            {remaining}
          </span>
        )}
        {props.admin &&
          (adminAsk ? (
            <span class="confirm">
              <span class="yellow">{ui('adminOffAsk')}</span>
              <span
                class="tb danger"
                onClick={() => {
                  setAdminAsk(false);
                  props.onAdminOff();
                }}
              >
                {ui('adminOffYes')}
              </span>
              <span class="tb" onClick={() => setAdminAsk(false)}>
                {ui('cancel')}
              </span>
            </span>
          ) : (
            <span class="tb admin-badge" title="admin" onClick={() => setAdminAsk(true)}>
              [ADMIN]
            </span>
          ))}
        {props.admin && (
          <span class={`tb solo ann-btn ${props.annOpen ? 'on' : ''}`} onClick={props.onAnn}>
            {ui('annBtn')}
          </span>
        )}
        {view && props.spectator && (
          <span class="tb spec-badge" onClick={props.onHome}>
            {ui('watching')}
          </span>
        )}
        {view &&
          !props.spectator &&
          (confirm ? (
            <span class="confirm">
              <span class="yellow">{ui('leaveConfirm')}</span>
              <span class="tb danger" onClick={() => props.onLeave()}>
                {ui('leaveYes')}
              </span>
              <span class="tb" onClick={() => setConfirm(false)}>
                {ui('cancel')}
              </span>
            </span>
          ) : (
            <span class="tgl">
              <span class="tb" onClick={props.onHome}>
                {ui('home')}
              </span>
              <span class="tb" onClick={() => setConfirm(true)}>
                {ui('leave')}
              </span>
            </span>
          ))}
        <span class="tgl">
          <span class={`tb ${props.mode === 'art' ? 'on' : ''}`} onClick={() => props.onMode('art')}>
            {ui('art')}
          </span>
          <span class={`tb ${props.mode === 'hud' ? 'on' : ''}`} onClick={() => props.onMode('hud')}>
            HUD
          </span>
          <span class={`tb ${props.mode === 'cli' ? 'on' : ''}`} onClick={() => props.onMode('cli')}>
            CLI
          </span>
        </span>
        {running && (
          <span class={`tb solo ${props.showMap ? 'on' : ''}`} onClick={props.onMap}>
            {tr('MAP')}
          </span>
        )}
        {view && !props.spectator && (
          <span class={`tb solo chat-btn ${props.chatOpen ? 'on' : ''}`} onClick={props.onChat}>
            {ui('chatBtn')}
          </span>
        )}
        {running && !props.spectator && (
          <span class={`tb solo bag-btn ${props.showBag ? 'on' : ''}`} onClick={props.onBag}>
            {ui('bagBtn')}
            {bagCount > 0 ? `(${bagCount})` : ''}
          </span>
        )}
        <span class="tgl">
          <span class={`tb ${props.lang === 'en' ? 'on' : ''}`} onClick={() => props.onLang('en')}>
            EN
          </span>
          <span class={`tb ${props.lang === 'ko' ? 'on' : ''}`} onClick={() => props.onLang('ko')}>
            KO
          </span>
        </span>
      </span>
    </div>
  );
}

const skewByRoom = new Map<string, number>();
/** serverTime - local time when the view arrived (ms). */
function clockSkew(v: RoomView): number {
  const key = `${v.room.code}:${v.serverTime}`;
  if (!skewByRoom.has(key)) {
    skewByRoom.clear();
    skewByRoom.set(key, v.serverTime - Date.now());
  }
  return skewByRoom.get(key)!;
}

/** 00:54 under an hour, 1h05m above. */
export function formatRemaining(ms: number): string {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  if (sec >= 3600) return `${Math.floor(sec / 3600)}h${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}m`;
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

function helpLines(v: RoomView | null, admin = false): string[] {
  const base = baseHelp(v);
  if (!admin) return base;
  return [
    ...base,
    L('Admin commands', '관리자 명령어'),
    L('  ann <message>   notice to this room', '  ann <메시지>    현재 방 공지'),
    L('  bc <message>    notice to every room', '  bc <메시지>     전체 방 공지'),
    L('  watch <CODE>    watch a room (read only)', '  watch <코드>    방 관전 (읽기 전용)'),
    L('  force           (watching) force the turn forward', '  force           (관전 중) 턴 강제 진행'),
    L('  admin off       leave admin mode', '  admin off       관리자 모드 해제'),
  ];
}

function baseHelp(v: RoomView | null): string[] {
  const ko = getLang() === 'ko';
  if (!v) return ko ? HOME_HELP_KO : HOME_HELP;
  if (v.room.status === 'lobby')
    return [
      L('Lobby commands', '로비 명령어'),
      L('  class tank|dealer|healer|debuffer   pick your class', '  class tank|dealer|healer|debuffer   직업 선택'),
      '  ready / unready',
      L('  start                               (host) start with the current players', '  start                               (방장) 현재 인원으로 시작'),
      L('  idle def|auto                       what to do when you miss a turn', '  idle def|auto                       자리를 비웠을 때 행동'),
      L('  home                                back to the start screen (seat kept)', '  home                                시작 화면으로 (자리 유지)'),
      L('  leave                               leave the room for good', '  leave                               방에서 완전히 나가기'),
    ];
  const common = [
    L('  plan <msg>      share a note with the party', '  plan <메모>     파티에 메모 공유'),
    L('  me | skills     your stats, skills and items', '  me | skills     내 능력치, 스킬, 아이템'),
    L('  map             floor map', '  map             층 지도 열기/닫기'),
    L('  bag | inv       bag: items, gear, relics, skills', '  bag | inv       가방: 소모품, 장비, 유물, 스킬 강화'),
    L('  lang ko|en      display language', '  lang ko|en      표시 언어'),
    L('  view art|hud|cli  painted stage, HUD cards or text only', '  view art|hud|cli  그림 / HUD / 텍스트 화면 전환'),
    L('  notify on|off   desktop alerts', '  notify on|off   데스크톱 알림'),
    L('  boss / Esc Esc  boss key', '  boss / Esc Esc  보스 키'),
    L('  say <text>      party chat (also: c <text>)', '  say <메시지>     파티 채팅 (c <메시지>도 가능)'),
    L('  bossmode ci|monitor|ide  boss key screen', '  bossmode ci|monitor|ide  보스 키 화면 종류'),
    L('  home            back to the start screen (the room stays)', '  home            시작 화면으로 (방은 유지)'),
    L('  leave -y        leave the run for good', '  leave -y        게임에서 완전히 나가기 (상점에선 leave = 상점 나가기)'),
  ];
  switch (v.state?.phase) {
    case 'combat':
      return [
        L('Combat commands', '전투 명령어'),
        L('  atk e1 | a e1   basic attack (+1 MP)', '  atk e1 | a e1   기본 공격 (MP +1)'),
        L('  def | d         defend: -40% damage (+1 MP)', '  def | d         방어: 받는 피해 -40% (MP +1)'),
        L('  s1..s4 [target] use a skill: s1 e2 | s2 | s3 @name', '  s1..s4 [대상]   스킬 사용: s1 e2 | s2 | s3 @이름'),
        L('  use <n> [@name] use an item from your bag', '  use <n> [@이름] 가방의 아이템 사용'),
        L('  undo            change your action before the turn resolves', '  undo            턴이 처리되기 전에 행동 변경'),
        L('  (or click the action bar, then a target card)', '  (또는 액션 바를 누른 뒤 대상 카드를 클릭)'),
        ...common,
      ];
    case 'vote':
      return [L('Path vote', '길 투표'), L('  go <n>          vote for the next room (or click it on the map)', '  go <n>          다음 방 투표 (지도에서 클릭해도 됨)'), ...common];
    case 'reward':
      return [L('Reward', '보상'), '  pick <n> | reroll (30G) | skip', ...common];
    case 'shop':
      return [L('Shop', '상점'), '  buy <n> | rest | leave', ...common];
    case 'event':
      return [L('Event', '이벤트'), '  choose <n>', ...common];
    case 'campfire':
      return [L('Campfire', '모닥불'), '  rest | train <1-4>', ...common];
    default:
      return [L('Run finished', '게임 종료'), L('  new   start screen', '  new   시작 화면'), L('  hall  Hall of Fame', '  hall  명예의 전당')];
  }
}

function complete(input: string, v: RoomView | null, urlCode: string | null): { text: string; options: string[] } {
  const parts = input.split(' ');
  const last = parts[parts.length - 1].toLowerCase();
  const pool = new Set<string>();
  for (const h of hintsFor(v, urlCode)) pool.add(h.cmd.split(' ')[0]);
  ['help', 'plan', 'map', 'bag', 'inv', 'me', 'notify', 'boss', 'undo', 'idle', 'lang', 'view', 'say', 'bossmode'].forEach((c) => pool.add(c));
  if (parts.length > 1) {
    pool.clear();
    v?.state?.enemies.filter((e) => e.alive).forEach((e) => pool.add(e.uid));
    v?.state?.players.forEach((p) => pool.add('@' + p.name));
    ['tank', 'dealer', 'healer', 'debuffer', 'def', 'auto', 'on', 'off', 'easy', 'normal', 'hard', 'nightmare', 'ko', 'en', 'art', 'hud', 'cli'].forEach((c) => pool.add(c));
  }
  const opts = [...pool].filter((c) => c.toLowerCase().startsWith(last));
  if (opts.length === 1) {
    parts[parts.length - 1] = opts[0];
    return { text: parts.join(' ') + ' ', options: opts };
  }
  if (opts.length > 1) {
    let pre = opts[0];
    for (const o of opts) while (!o.toLowerCase().startsWith(pre.toLowerCase())) pre = pre.slice(0, -1);
    if (pre.length > last.length) {
      parts[parts.length - 1] = pre;
      return { text: parts.join(' '), options: opts };
    }
  }
  return { text: input, options: opts };
}
