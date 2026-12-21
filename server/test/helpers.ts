import { Db } from '../src/db/db.ts';
import { buildActor, type Role } from '../src/domain/access.ts';
import { atKyiv, clock } from '../src/domain/time.ts';
import { seedReference } from '../src/demo/reference.ts';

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
