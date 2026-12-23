// npm run backup: copy data/dungeon.db into data/backups/ and keep the newest BACKUP_KEEP copies.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupDb } from '../src/server/backup';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = process.env.DB_FILE ?? path.join(root, 'data', 'dungeon.db');
const dir = process.env.BACKUP_DIR ?? path.join(root, 'data', 'backups');
const keepRaw = Number(process.env.BACKUP_KEEP ?? 10);
const keep = Number.isFinite(keepRaw) && keepRaw > 0 ? Math.floor(keepRaw) : 10;

const r = await backupDb(dbFile, dir, keep);
if (!r.ok) {
  console.log(`백업할 DB가 아직 없습니다: ${r.dbFile}`);
  console.log('서버를 한 번 실행하면 DB가 만들어집니다. 백업 없이 종료합니다.');
  process.exit(0);
}
console.log(`백업 완료: ${r.file}`);
console.log(`보관 개수: 최근 ${keep}개${r.removed.length ? `, 오래된 백업 ${r.removed.length}개 삭제` : ''}`);
