import type { Action } from '../engine/types';
import type { ChatMsg, CreateRoomReq, JoinReq, HallEntry, JoinRes, LobbyReq, Notice, RoomListItem, RoomStatus, RoomView, SpectatorView } from '../shared/api';

async function call<T>(method: string, url: string, token?: string, body?: unknown, adminKey?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers['x-player-token'] = token;
  if (adminKey) headers['x-admin-key'] = adminKey;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  create: (req: CreateRoomReq) => call<JoinRes>('POST', '/api/rooms', undefined, req),
  join: (code: string, nickname: string, opts: Omit<JoinReq, 'nickname'> = {}) => call<JoinRes>('POST', `/api/rooms/${code}/join`, undefined, { nickname, ...opts }),
  state: (code: string, token: string) => call<RoomView>('GET', `/api/rooms/${code}/state`, token),
  lobby: (code: string, token: string, req: LobbyReq) => call<{ ok: true }>('POST', `/api/rooms/${code}/lobby`, token, req),
  act: (code: string, token: string, action: Action) => call<{ ok: true; resolved: boolean }>('POST', `/api/rooms/${code}/act`, token, { action }),
  undo: (code: string, token: string) => call<{ ok: true }>('POST', `/api/rooms/${code}/undo`, token, {}),
  hall: () => call<HallEntry[]>('GET', '/api/hall'),
  /** with an admin key, private rooms are listed too */
  rooms: (adminKey?: string | null) => call<RoomListItem[]>('GET', '/api/rooms', undefined, undefined, adminKey ?? undefined),
  chat: (code: string, token: string, text: string) => call<{ ok: true; chat: ChatMsg }>('POST', `/api/rooms/${code}/chat`, token, { text }),
  leave: (code: string, token: string) => call<{ ok: true; status: RoomStatus }>('POST', `/api/rooms/${code}/leave`, token, {}),
};

// ---------------------------------------------------------------- admin (X-Admin-Key)

export const SPECTATOR_ID = '';

/** Spectator view in the shape the game screens expect: `me` is an empty placeholder seat. */
export function asRoomView(v: SpectatorView): RoomView {
  return { ...v, me: { id: SPECTATOR_ID, name: '', cls: null, ready: false, idle: 'def' }, mySubmission: null, spectator: true };
}

export const adminApi = {
  verify: (key: string) => call<{ ok: true }>('GET', '/api/admin/verify', undefined, undefined, key),
  watch: async (key: string, code: string) => asRoomView(await call<SpectatorView>('GET', `/api/admin/rooms/${code}/watch`, undefined, undefined, key)),
  remove: (key: string, code: string) => call<{ ok: true }>('DELETE', `/api/admin/rooms/${code}`, undefined, undefined, key),
  forceTurn: (key: string, code: string) => call<{ ok: true; phase: string }>('POST', `/api/admin/rooms/${code}/force-turn`, undefined, {}, key),
  kick: (key: string, code: string, playerId: string) => call<{ ok: true; status: RoomStatus }>('POST', `/api/admin/rooms/${code}/kick`, undefined, { playerId }, key),
  announce: (key: string, code: string, message: string) => call<{ ok: true; notice: Notice }>('POST', `/api/admin/rooms/${code}/announce`, undefined, { message }, key),
  broadcast: (key: string, message: string) => call<{ ok: true; notice: Notice; rooms: number }>('POST', '/api/admin/broadcast', undefined, { message }, key),
  eventsUrl: (key: string, code: string) => `/api/admin/rooms/${code}/events?adminKey=${encodeURIComponent(key)}`,
};

// ---------------------------------------------------------------- local storage (never required)

export function store(key: string, value?: string | null): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
  return value ?? null;
}

// ---------------------------------------------------------------- player tokens (room code -> token)

const TOKENS_KEY = 'cmd.tokens';

export function allTokens(): Record<string, string> {
  let map: Record<string, string> = {};
  try {
    map = JSON.parse(store(TOKENS_KEY) ?? '{}') ?? {};
  } catch {
    map = {};
  }
  // Migrate tokens saved by older versions (cmd.tok.<CODE>).
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('cmd.tok.')) {
        const code = k.slice('cmd.tok.'.length).toUpperCase();
        const v = localStorage.getItem(k);
        if (v && !map[code]) map[code] = v;
      }
    }
  } catch {
    /* storage unavailable */
  }
  return map;
}

export function getToken(code: string): string | null {
  return allTokens()[code.toUpperCase()] ?? null;
}

export function setToken(code: string, token: string | null): void {
  const map = allTokens();
  const c = code.toUpperCase();
  if (token) map[c] = token;
  else delete map[c];
  store(TOKENS_KEY, JSON.stringify(map));
  store(`cmd.tok.${c}`, null);
}
