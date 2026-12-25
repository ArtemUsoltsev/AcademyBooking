// Одночасні зміни: хто діє з застарілою заявкою, той спершу бачить нове, і нічиї правки не зникають.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../src/db/db.ts';
import { approveBooking, cancelBooking, createBooking, decideChange, extendHold, getBooking, holdBooking, rejectBooking, requestChange, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { ApiError } from '../src/domain/errors.ts';
import { applyPlacement } from '../src/domain/placement.ts';
import { tick } from '../src/domain/jobs.ts';
import { clock } from '../src/domain/time.ts';
import { rebase } from '../../web/src/lib/rebase.ts';
import { actor, at, freshDb } from './helpers.ts';

let db: Db;
beforeEach(() => { db = freshDb(); });
afterEach(() => { clock.set(null); });

const admin = () => actor(db, 'u-admin', 'admin');
const hr = () => actor(db, 'u-hr-grids', 'customer');
const ver = (id: string) => getBooking(db, id)!.version as number;
const slot = (room = 'room-unity') => ({ room_id: room, start_at: at('2027-01-20', '10:00'), end_at: at('2027-01-20', '12:00') });
const make = (submit = true) => {
  const id = createBooking(db, hr(), { title: 'Тренінг', event_format: 'Тренінг', participants: 10, slots: [slot()] });
  if (submit) submitBooking(db, hr(), id, { acknowledge_warnings: true });
  return id;
};
const code = (fn: () => unknown) => { try { fn(); return 'ок'; } catch (e) { return e instanceof ApiError ? `${e.status} ${e.code}` : String(e); } };
const STALE = '409 stale_version';

describe('версія заявки', () => {
  it('друга людина зі старою формою не затирає змін першої', () => {
    const id = make();
    const seen = ver(id);
    updateBooking(db, admin(), id, { participants: 14, notes: 'Потрібен фліпчарт', version: seen } as any);
    const old = { title: 'Тренінг, частина 1', participants: 10, notes: null, version: seen } as any;
    expect(code(() => updateBooking(db, hr(), id, old))).toBe(STALE);
    expect(getBooking(db, id)).toMatchObject({ title: 'Тренінг', participants: 14, notes: 'Потрібен фліпчарт' });
    updateBooking(db, hr(), id, { title: 'Тренінг, частина 1', version: ver(id) } as any);
    expect(getBooking(db, id)).toMatchObject({ title: 'Тренінг, частина 1', participants: 14 });
  });
  it('відмова називає нинішню версію', () => {
    const id = make();
    try { updateBooking(db, hr(), id, { title: 'x', version: 1 } as any); expect.unreachable(); } catch (e) { expect((e as ApiError).details).toEqual({ version: ver(id) }); }
  });
  it('рішення адміністратора — лише про те, що він бачив', () => {
    const id = make();
    const seen = ver(id);
    updateBooking(db, hr(), id, { participants: 12, version: seen } as any);
    expect(code(() => approveBooking(db, admin(), id, { acknowledge_warnings: true, version: seen }))).toBe(STALE);
    expect(code(() => rejectBooking(db, admin(), id, 'Зайнято', seen))).toBe(STALE);
    expect(code(() => holdBooking(db, admin(), id, null, seen))).toBe(STALE);
    expect(getBooking(db, id)!.status).toBe('pending');
    expect(db.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE entity_id = $id AND template IN ('booking_confirmed','booking_rejected','booking_held')`, { id })!.n).toBe(0);
    approveBooking(db, admin(), id, { acknowledge_warnings: true, version: ver(id) });
    expect(getBooking(db, id)!.status).toBe('confirmed');
  });
  it('запит на зміну і рішення щодо нього теж звіряють версію', () => {
    const id = make();
    approveBooking(db, admin(), id, { acknowledge_warnings: true });
    const seen = ver(id);
    updateBooking(db, admin(), id, { participants: 12 } as any);
    expect(code(() => requestChange(db, hr(), id, { participants: 15 } as any, null, seen))).toBe(STALE);
    const cr = requestChange(db, hr(), id, { participants: 15, version: 1 } as any, null, ver(id)); // версія всередині changes нічого не значить
    expect(ver(id)).toBe(seen + 1); // сам запит заявки не змінює
    const shown = ver(id);
    updateBooking(db, admin(), id, { notes: 'Нова примітка' } as any);
    expect(code(() => decideChange(db, admin(), cr, true, null, true, shown))).toBe(STALE);
    decideChange(db, admin(), cr, true, null, true, ver(id));
    expect(getBooking(db, id)).toMatchObject({ participants: 15, notes: 'Нова примітка' });
  });
  it('надіслати можна лише ту чернетку, яку видно', () => {
    const id = make(false);
    const seen = ver(id);
    updateBooking(db, hr(), id, { participants: 11 } as any);
    expect(code(() => submitBooking(db, hr(), id, { acknowledge_warnings: true, version: seen }))).toBe(STALE);
    expect(code(() => submitBooking(db, hr(), id, { acknowledge_warnings: true, version: ver(id) }))).toBe('ок');
  });
  it('форма, відкрита до погодження, дізнається про погодження, а не лише про заборону', () => {
    const id = make();
    const seen = ver(id);
    approveBooking(db, admin(), id, { acknowledge_warnings: true });
    expect(code(() => updateBooking(db, hr(), id, { participants: 12, version: seen } as any))).toBe(STALE);
    expect(code(() => updateBooking(db, hr(), id, { participants: 12, version: ver(id) } as any))).toBe('409 change_request_required');
  });
  it('росте з кожною дією, а нагадування й позначки її не чіпають', () => {
    const id = make();
    const grows = (fn: () => unknown) => { const v = ver(id); fn(); expect(ver(id)).toBeGreaterThan(v); };
    grows(() => holdBooking(db, admin(), id));
    grows(() => extendHold(db, admin(), id));
    grows(() => applyPlacement(db, admin(), [{ slot_id: db.get<{ id: string }>('SELECT id FROM booking_slots WHERE booking_id = $id', { id })!.id, room_id: 'room-excellence' }]));
    const v = ver(id);
    db.update('bookings', id, { hold_until: '2026-01-01T00:00:00.000Z' });
    expect(tick(db).holds_expired).toBe(1);
    expect(ver(id)).toBe(v);
    grows(() => cancelBooking(db, admin(), id, db.get<{ id: string }>('SELECT id FROM cancellation_reasons LIMIT 1')!.id));
  });
  it('стара база отримує версії під час запуску', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ab-ver-')), 'old.sqlite');
    new Db(file).close();
    const raw = new DatabaseSync(file);
    raw.exec('DROP TRIGGER bookings_version; ALTER TABLE bookings DROP COLUMN version;');
    raw.exec(`INSERT INTO companies (id, name, short_name, kind) VALUES ('c', 'Бізнес', 'Бізнес', 'internal');
      INSERT INTO bookings (id, number, title, event_kind, event_format, company_id, responsible_name, participants, status, created_at, updated_at) VALUES ('b', 'AB-1', 'Старий', 'internal', 'Нарада', 'c', 'Х', 5, 'pending', '2026', '2026')`);
    raw.close();
    for (const want of [2, 3]) { // друге відкриття не додає ще одного тригера
      const d = new Db(file);
      d.update('bookings', 'b', { updated_at: '2027' });
      expect(d.get<{ version: number }>(`SELECT version FROM bookings WHERE id = 'b'`)!.version).toBe(want);
      d.close();
    }
  });
});

describe('зведення форми', () => {
  const base = { title: 'А', people: 5, note: '', items: { a: 1, b: 2 }, slots: [{ d: '1' }] };
  it('чужі зміни підставлено, свої лишились, спільні — на розсуд людини', () => {
    const r = rebase(base, { ...base, title: 'Моя', note: 'я' }, { ...base, people: 9, note: 'він' });
    expect(r.form).toEqual({ ...base, title: 'Моя', people: 9, note: 'я' });
    expect(r).toMatchObject({ taken: ['people'], clash: ['note'] });
  });
  it('однакова зміна й інший порядок ключів — не розбіжність', () => {
    const r = rebase(base, { ...base, people: 9 }, { ...base, people: 9, items: { b: 2, a: 1 } });
    expect(r).toMatchObject({ taken: [], clash: [] });
  });
});
