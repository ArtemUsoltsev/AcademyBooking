import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../src/db/db.ts';
import { buildActor, type Role } from '../src/domain/access.ts';
import { atKyiv, clock } from '../src/domain/time.ts';
import { seedReference } from '../src/demo/reference.ts';
import { ajvBody, contract } from '../src/http/contract.ts';

/** Понеділок 11.01.2027, 09:00 за Києвом — «зараз» для тестів. */
export const MONDAY = '2027-01-11';
export const NOW = atKyiv(MONDAY, '09:00');
export const at = (date: string, time: string) => atKyiv(date, time);

export function freshDb() {
  clock.set(NOW);
  const db = new Db(':memory:');
  db.raw.exec('PRAGMA foreign_keys = OFF');
  seedReference(db);
  db.raw.exec('PRAGMA foreign_keys = ON');
  return db;
}

export const actor = (db: Db, id: string, role: Role) => buildActor(db, id, role);
export const admin = (db: Db) => actor(db, 'u-admin', 'admin');
export const customer = (db: Db) => actor(db, 'u-hr-trading', 'customer'); // без правила «без погодження»
export const slot = (room: string, date: string, from: string, to: string) => ({ room_id: room, start_at: at(date, from), end_at: at(date, to) });

const spec = new Map<string, any>();
for (const item of Object.values<any>(contract.paths)) for (const op of Object.values<any>(item)) if (op?.operationId) spec.set(op.operationId, op);
const errorSchema = ajvBody.compile({ $ref: 'openapi#/components/schemas/Error' });

/** Що не так з відповіддю-помилкою проти контракту: форма, статус коду, чи описано код у цій операції. */
export function errorProblems(opId: string, status: number, data: any): string[] {
  const op = spec.get(opId);
  const known = contract.components.schemas.ErrorCode['x-codes'][data?.code];
  const out: string[] = [];
  if (!errorSchema(data)) out.push(`не за схемою Error: ${JSON.stringify(errorSchema.errors)}`);
  if (known?.status !== status) out.push(`код ${data?.code} описано не зі статусом ${status}`);
  if (!known?.on && !(op['x-error-codes'] ?? []).includes(data?.code)) out.push(`коду ${data?.code} немає в x-error-codes операції`);
  return out;
}

/** Тимчасова тека тесту; зникає разом із процесом. */
const temps: string[] = [];
process.on('exit', () => { for (const d of temps) try { rmSync(d, { recursive: true, force: true }); } catch { /* базу ще тримає Windows */ } });
export function tempDir(prefix: string) { const d = mkdtempSync(join(tmpdir(), prefix)); temps.push(d); return d; }
