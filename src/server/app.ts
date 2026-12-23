import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { ActReq, CreateRoomReq, JoinReq, LobbyReq } from '../shared/api';
import { RateLimiter, type RateBucket } from './ratelimit';
import type { Notice } from '../shared/api';
import { checkAdminKey, cleanChat, cleanNotice, resolveAdminKey } from './admin';
import { openDb } from './db';
import { HttpError, retentionDays, RoomService } from './rooms';
import { PRUNE_MS, startPruner, startScheduler, TICK_MS } from './scheduler';

export interface AppOptions {
  dbFile: string;
  clientDir?: string;
  logger?: boolean;
  tickMs?: number;
  /** admin key override (default: ADMIN_KEY env, else the key stored in the DB) */
  adminKey?: string;
  /** days to keep idle or finished rooms (default: ROOM_RETENTION_DAYS env, else 7) */
  retentionDays?: number;
  /** how often to prune old rooms (default 1 hour) */
  pruneMs?: number;
  /** per-IP request limits (default on; off under Vitest, or with RATE_LIMIT=off) */
  rateLimit?: boolean;
  /** max lobby + running rooms (default MAX_ACTIVE_ROOMS env, else 50) */
  maxActiveRooms?: number;
}

export function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: opts.logger ?? false });
  const db = openDb(opts.dbFile);
  const streams = new Map<string, Set<ServerResponse>>();
  /** clients outside any room (start screen) listening for broadcast notices */
  const lobbyStreams = new Set<ServerResponse>();
  const adminKey = resolveAdminKey(db, opts.adminKey ?? process.env.ADMIN_KEY);

  const send = (code: string, event: string, data: unknown) => {
    const set = streams.get(code);
    if (!set) return;
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) res.write(line);
  };
  const notify = (code: string) => send(code, 'update', { t: Date.now() });
  const rooms = new RoomService(db, notify);
  if (opts.maxActiveRooms) rooms.maxActiveRooms = opts.maxActiveRooms;
  const limitOn = opts.rateLimit ?? (!process.env.VITEST && process.env.RATE_LIMIT !== 'off');
  const limiter = new RateLimiter();
  /** Throws 429 when this IP went over the bucket's per-minute limit. */
  const limit = (req: FastifyRequest, bucket: RateBucket) => {
    if (!limitOn) return;
    const wait = limiter.take(bucket, req.ip);
    if (wait) throw new HttpError(429, `Too many requests. Try again in ${wait}s.`);
  };

  const openStream = (req: FastifyRequest, reply: FastifyReply, set: Set<ServerResponse>, onClose: () => void) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    res.write(`event: update\ndata: {"t":${Date.now()}}\n\n`);
    set.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.raw.on('close', () => {
      clearInterval(ping);
      set.delete(res);
      onClose();
    });
  };
  const roomStream = (code: string, req: FastifyRequest, reply: FastifyReply) => {
    let set = streams.get(code);
    if (!set) streams.set(code, (set = new Set()));
    const s = set;
    openStream(req, reply, s, () => {
      if (s.size === 0 && streams.get(code) === s) streams.delete(code);
    });
  };

  const token = (req: FastifyRequest) => {
    const h = req.headers['x-player-token'];
    if (typeof h === 'string' && h) return h;
    const q = (req.query as Record<string, string | undefined>)?.token;
    return q;
  };

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) app.log.error(err);
    return reply.status(status).send({ error: status === 500 ? 'Internal error.' : err.message });
  });

  // ---------------------------------------------------------------- admin
  const adminKeyOf = (req: FastifyRequest) => {
    const h = req.headers['x-admin-key'];
    if (typeof h === 'string' && h) return h;
    return (req.query as Record<string, string | undefined>)?.adminKey;
  };
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/admin')) return;
    if (!checkAdminKey(adminKey, adminKeyOf(req))) return reply.status(403).send({ error: 'Forbidden' });
  });
  const codeOf = (req: FastifyRequest) => (req.params as { code: string }).code.toUpperCase();
  const pushNotice = (code: string, n: Notice) => {
    send(code, 'notice', n);
    notify(code);
  };

  app.get('/api/admin/verify', async () => ({ ok: true }));
  app.delete('/api/admin/rooms/:code', async (req) => {
    const code = rooms.hasRoom(codeOf(req));
    // Tell everyone in the room first, then close their streams and drop the data.
    send(code, 'room_deleted', { code });
    for (const res of streams.get(code) ?? []) res.end();
    streams.delete(code);
    return rooms.deleteRoom(code);
  });
  app.get('/api/admin/rooms/:code/watch', async (req) => rooms.watch(codeOf(req)));
  app.get('/api/admin/rooms/:code/events', (req: FastifyRequest, reply: FastifyReply) => {
    const code = rooms.hasRoom(codeOf(req));
    roomStream(code, req, reply);
  });
  app.post('/api/admin/rooms/:code/force-turn', async (req) => rooms.forceTurn(codeOf(req)));
  app.post('/api/admin/rooms/:code/kick', async (req) =>
    rooms.kick(codeOf(req), String(((req.body ?? {}) as { playerId?: string }).playerId ?? ''), (code, playerId) =>
      send(code, 'kicked', { type: 'kicked', playerId }),
    ),
  );
  app.post('/api/admin/rooms/:code/announce', async (req, reply) => {
    const text = cleanNotice(((req.body ?? {}) as { message?: string }).message);
    if (!text) return reply.status(400).send({ error: 'Message is empty.' });
    const n = rooms.addNotice(codeOf(req), text, false);
    pushNotice(rooms.hasRoom(codeOf(req)), n);
    return { ok: true, notice: n };
  });
  app.post('/api/admin/broadcast', async (req, reply) => {
    const text = cleanNotice(((req.body ?? {}) as { message?: string }).message);
    if (!text) return reply.status(400).send({ error: 'Message is empty.' });
    const { notice, codes } = rooms.broadcastNotice(text);
    for (const c of codes) pushNotice(c, notice);
    // Also rooms that are no longer open but still have someone watching, and the start screen.
    for (const c of streams.keys()) if (!codes.includes(c)) send(c, 'notice', notice);
    const line = `event: notice\ndata: ${JSON.stringify(notice)}\n\n`;
    for (const res of lobbyStreams) res.write(line);
    return { ok: true, notice, rooms: codes.length };
  });

  // ---------------------------------------------------------------- public
  /** Start-screen stream: only broadcast notices go through here. */
  app.get('/api/events', (req: FastifyRequest, reply: FastifyReply) => openStream(req, reply, lobbyStreams, () => {}));

  // Admins (valid key) also see private rooms, marked isPrivate.
  app.get('/api/rooms', async (req) => rooms.list(50, checkAdminKey(adminKey, adminKeyOf(req))));
  app.post('/api/rooms', async (req) => {
    limit(req, 'create');
    return rooms.createRoom((req.body ?? {}) as CreateRoomReq);
  });
  app.post('/api/rooms/:code/join', async (req) => {
    limit(req, 'join');
    const { code } = req.params as { code: string };
    const b = (req.body ?? {}) as Partial<JoinReq>;
    return rooms.joinRoom(code, b.nickname ?? '', { passcode: b.passcode, cls: b.cls });
  });
  app.get('/api/rooms/:code/state', async (req) => rooms.view((req.params as { code: string }).code, token(req)));
  app.post('/api/rooms/:code/lobby', async (req) => {
    rooms.lobby((req.params as { code: string }).code, token(req), (req.body ?? {}) as LobbyReq);
    return { ok: true };
  });
  app.post('/api/rooms/:code/act', async (req) => rooms.act((req.params as { code: string }).code, token(req), ((req.body ?? {}) as ActReq).action));
  app.post('/api/rooms/:code/undo', async (req) => {
    rooms.undo((req.params as { code: string }).code, token(req));
    return { ok: true };
  });
  app.post('/api/rooms/:code/chat', async (req) => {
    limit(req, 'chat');
    const code = (req.params as { code: string }).code;
    const c = rooms.addChat(code, token(req), cleanChat(((req.body ?? {}) as { text?: string }).text));
    send(code.toUpperCase(), 'chat', c);
    return { ok: true, chat: c };
  });
  app.post('/api/rooms/:code/leave', async (req) => rooms.leave((req.params as { code: string }).code, token(req)));
  app.get('/api/hall', async (req) => rooms.hall(Number((req.query as { limit?: string }).limit ?? 20)));
  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/rooms/:code/events', (req: FastifyRequest, reply: FastifyReply) => {
    const code = (req.params as { code: string }).code.toUpperCase();
    rooms.roomExists(code, token(req));
    roomStream(code, req, reply);
  });

  const clientDir = opts.clientDir;
  if (clientDir && fs.existsSync(path.join(clientDir, 'index.html'))) {
    app.register(fastifyStatic, { root: clientDir, prefix: '/', wildcard: false, index: false });
    const sendIndex = (_req: FastifyRequest, reply: FastifyReply) => reply.type('text/html').sendFile('index.html');
    app.get('/', sendIndex);
    app.get('/job/cmd/:code/console', sendIndex);
    app.get('/job/cmd/:code/console/', sendIndex);
  } else {
    app.get('/', async (_req, reply) => reply.type('text/plain').send('Client not built. Run: npm run build'));
  }

  const stopScheduler = startScheduler(rooms, (e) => app.log.error(e), opts.tickMs ?? TICK_MS);
  const keepDays = opts.retentionDays ?? retentionDays();
  const prune = () => {
    for (const code of rooms.pruneOldRooms(keepDays)) {
      // Anyone still watching a pruned room is sent home like an admin delete.
      send(code, 'room_deleted', { code });
      for (const res of streams.get(code) ?? []) res.end();
      streams.delete(code);
    }
  };
  const stopPruner = startPruner(prune, (e) => app.log.error(e), opts.pruneMs ?? PRUNE_MS);
  app.addHook('onClose', async () => {
    stopScheduler();
    stopPruner();
    for (const set of streams.values()) for (const res of set) res.end();
    for (const res of lobbyStreams) res.end();
    db.close();
  });
  app.addHook('onReady', async () => {
    prune();
    rooms.tick();
  });

  return { app, rooms, db, adminKey };
}
