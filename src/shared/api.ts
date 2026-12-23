import type { Action, ClassId, Difficulty, RunState } from '../engine/types';

export type TimeoutPolicy = '1m' | '3m' | '5m' | '10m' | '30m' | '1h' | 'none';
export const TIMEOUT_POLICIES: TimeoutPolicy[] = ['1m', '3m', '5m', '10m', '30m', '1h', 'none'];
export type RoomStatus = 'lobby' | 'running' | 'finished' | 'abandoned';
export type IdlePolicy = 'def' | 'auto';

export interface CreateRoomReq {
  nickname: string;
  solo: boolean;
  maxPlayers?: number;
  difficulty?: Difficulty;
  timeout?: TimeoutPolicy;
  businessHours?: boolean;
  name?: string;
  /** hidden from the public room list (join by code) */
  isPrivate?: boolean;
  /** optional join password, max 20 chars (stored hashed) */
  passcode?: string;
}

/** POST /api/rooms/:code/join body */
export interface JoinReq {
  nickname: string;
  passcode?: string;
  /** shift join into a running run without a free seat to take over: wanted class */
  cls?: ClassId;
}
export interface JoinRes {
  code: string;
  token: string;
  playerId: string;
  /** running run joined mid-way: took over a seat, or added a new hero */
  shift?: 'takeover' | 'new';
}

export interface LobbyReq {
  cls?: ClassId;
  ready?: boolean;
  idle?: IdlePolicy;
  start?: boolean;
}

export interface ActReq {
  action: Action;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  cls: ClassId | null;
  ready: boolean;
  slot: number;
  host: boolean;
}

export interface RoomView {
  room: {
    code: string;
    name: string;
    solo: boolean;
    maxPlayers: number;
    difficulty: Difficulty;
    timeout: TimeoutPolicy;
    businessHours: boolean;
    status: RoomStatus;
    runNo: number;
    hostId: string;
  };
  me: { id: string; name: string; cls: ClassId | null; ready: boolean; idle: IdlePolicy };
  lobby: LobbyPlayer[];
  state: RunState | null;
  submitted: string[];
  pending: string[];
  mySubmission: Action | null;
  /** vote phase only: player id -> chosen option (1-based) */
  votes: Record<string, number>;
  deadline: number | null;
  serverTime: number;
  /** recent admin notices for this room (newest last) */
  notices?: Notice[];
  /** admin spectator view: no seat in the room (`me` is a placeholder on the client) */
  spectator?: boolean;
  /** recent party chat (newest last, memory only) */
  chats?: ChatMsg[];
}

/** Admin notice: to one room, or to every room (`all`). */
/** One party chat line. `text` is shown as typed (never translated). */
export interface ChatMsg {
  id: string;
  playerId: string;
  name: string;
  text: string;
  at: number;
}

/** SSE `kicked`: an admin removed this player (sent before the token is revoked). */
export interface KickedEvent {
  type: 'kicked';
  playerId: string;
}

export interface Notice {
  id: string;
  text: string;
  all: boolean;
  at: number;
}

/** What GET /api/admin/rooms/:code/watch returns: the full public state without a seat. */
export type SpectatorView = Omit<RoomView, 'me' | 'mySubmission'> & { me: null; mySubmission: null; spectator: true };

export interface RoomListItem {
  code: string;
  name: string;
  difficulty: Difficulty;
  timeoutPolicy: TimeoutPolicy;
  businessHoursOnly: boolean;
  status: RoomStatus;
  activePlayers: number;
  maxPlayers: number;
  hostNickname: string;
  /** current floor (zone) while running, null in the lobby */
  floor: number | null;
  createdAt: number;
  solo: boolean;
  /** a running co-op run with a free seat (shift join) */
  joinable: boolean;
  /** join needs a passcode */
  locked: boolean;
  /** hidden from the public list (only admins see it) */
  isPrivate: boolean;
}

export interface HallEntry {
  id: number;
  difficulty: Difficulty;
  party: { name: string; cls: ClassId }[];
  victory: boolean;
  zone: number;
  turns: number;
  titles: { title: string; name: string }[];
  createdAt: number;
  /** run seed (replay the same dungeon) */
  seed: number;
}
