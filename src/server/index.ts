import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { retentionDays } from './rooms';

const here = path.dirname(fileURLToPath(import.meta.url));
// Works both from src/server (tsx) and from dist/server.js (bundled).
const root = path.basename(here) === 'server' ? path.resolve(here, '../..') : path.resolve(here, '..');

const PORT = Number(process.env.PORT ?? 8088);
const HOST = process.env.HOST ?? '0.0.0.0';
const DB_FILE = process.env.DB_FILE ?? path.join(root, 'data', 'dungeon.db');
const CLIENT_DIR = process.env.CLIENT_DIR ?? path.join(root, 'dist', 'client');

const { app, adminKey } = buildApp({ dbFile: DB_FILE, clientDir: CLIENT_DIR, logger: false });

app
  .listen({ port: PORT, host: HOST })
  .then(() => {
    const urls = [`http://localhost:${PORT}/`];
    for (const list of Object.values(os.networkInterfaces())) {
      for (const ni of list ?? []) if (ni.family === 'IPv4' && !ni.internal) urls.push(`http://${ni.address}:${PORT}/`);
    }
    console.log('Dungeon of CMD server is running.');
    for (const u of urls) console.log(`  -> ${u}`);
    console.log(`Admin key: ${adminKey}${process.env.ADMIN_KEY ? ' (from ADMIN_KEY)' : ''}`);
    for (const u of [...urls.slice(1), urls[0]]) console.log(`Admin URL: ${u}?admin=${encodeURIComponent(adminKey)}`);
    console.log('  Keep the admin key private: anyone with it can delete rooms and kick players.');
    console.log(`  db: ${DB_FILE}`);
    const keep = retentionDays();
    console.log(keep > 0 ? `  Rooms idle for ${keep} days are deleted (ROOM_RETENTION_DAYS).` : '  Old room cleanup is off (ROOM_RETENTION_DAYS <= 0).');
    console.log('  LAN only. Do not expose this server to the internet.');
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

const shutdown = () => {
  app.close().finally(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
