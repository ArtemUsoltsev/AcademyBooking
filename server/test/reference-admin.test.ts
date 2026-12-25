// Довідники адміністратора й вади, знайдені рецензією перед викладкою 2026-12-25.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { Db } from '../src/db/db.ts';
import { resetStand } from '../src/demo/stand.ts';
import { createEquipment, createRoom, nameList, saveNameList, saveZone, zoneList } from '../src/domain/admin.ts';
import { approveBooking, createBooking, getBooking, getSlots, requestChange, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { tick } from '../src/domain/jobs.ts';
import { applyPlacement } from '../src/domain/placement.ts';
import { Rules } from '../src/domain/rules.ts';
import { clock } from '../src/domain/time.ts';
import { bookingDetail } from '../src/domain/views.ts';
import { mailConfigFromEnv } from '../src/mail/queue.ts';
import { admin, at, customer, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const D = '2027-01-20', D2 = '2027-01-21', D3 = '2027-01-22';
const dir = mkdtempSync(join(tmpdir(), 'ab-ref-'));
afterEach(() => clock.set(null));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return 'гаразд'; };
function pending(db: TestDb, extra: Record<string, any> = {}) {
  const id = createBooking(db, customer(db), { title: 'Тренінг', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', D, '10:00', '16:00')], ...extra });
  submitBooking(db, customer(db), id, { acknowledge_warnings: true });
  return id;
}

describe('довідники', () => {
  it('причини скасування: перелік замінюється, відсутня вимикається, остання лишається', () => {
    const db = freshDb();
    const was = nameList(db, 'cancellation_reasons', true);
    const next = saveNameList(db, admin(db), 'cancellation_reasons', [{ id: was[1].id, name: 'Інша назва' }, { name: 'Нова причина' }]);
    expect(next.filter((x) => x.is_active).map((x) => x.name)).toEqual(['Інша назва', 'Нова причина']);
    expect(next).toHaveLength(was.length + 1);
    expect(code(() => saveNameList(db, admin(db), 'cancellation_reasons', [{ id: was[0].id, name: 'x', is_active: false }]))).toBe('name_required');
    expect(code(() => saveNameList(db, customer(db), 'cancellation_reasons', [{ name: 'x' }]))).toBe('forbidden');
  });
  it('зони харчування: нова одразу в підборі, останню не вимкнути', () => {
    const db = freshDb();
    const z = saveZone(db, admin(db), { name: 'Фойє', capacity: 40, floor: 1 }, null);
    expect(z).toMatchObject({ name: 'Фойє', capacity: 40, is_active: true });
    expect(code(() => saveZone(db, admin(db), { name: 'фойє', capacity: 5 }, null))).toBe('name_repeated');
    for (const x of zoneList(db)) if (x.id !== z.id) saveZone(db, admin(db), { is_active: false }, x.id);
    expect(code(() => saveZone(db, admin(db), { is_active: false }, z.id))).toBe('invalid_state');
    expect(saveZone(db, admin(db), { note: ' біля вікна ' }, z.id)).toMatchObject({ note: 'біля вікна', capacity: 40 });
  });
  it('новий зал можна забронювати, техніка нового виду заводиться разом з одиницею', () => {
    const db = freshDb();
    const room = createRoom(db, admin(db), { name: 'Нова', capacity: 25 });
    expect(code(() => createRoom(db, admin(db), { name: 'нова', capacity: 5 }))).toBe('name_repeated');
    const id = pending(db, { slots: [slot(room, D, '10:00', '12:00')] });
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    expect(getBooking(db, id)!.status).toBe('confirmed');
    createEquipment(db, admin(db), { type_name: 'Дрон', room_id: room });
    createEquipment(db, admin(db), { type_name: 'дрон', room_id: room });
    expect(db.all(`SELECT 1 FROM equipment_types WHERE name = 'Дрон'`)).toHaveLength(1);
    expect(db.all('SELECT 1 FROM equipment_items WHERE room_id = $r', { r: room })).toHaveLength(2);
    expect(code(() => createEquipment(db, admin(db), { room_id: room }))).toBe('name_required');
    expect(code(() => createRoom(db, customer(db), { name: 'Моя', capacity: 5 }))).toBe('forbidden');
  });
});

describe('рецензія перед викладкою', () => {
  it('гість відкритого стенду не змінює людей і ролей', async () => {
    const db = freshDb();
    const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir: dir, secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
    const call = (path: string, method: string, body: unknown, cookie = '') => app.request(`/booking/api${path}`, { method, headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    const cookie = (await call('/auth/guest', 'POST', { persona_id: 'u-admin' })).headers.get('set-cookie')!.split(';')[0];
    expect((await call('/users', 'POST', { full_name: 'Хтось Інший', email: 'x@example.com', roles: ['admin'] }, cookie)).status).toBe(403);
    expect((await call('/users/u-hr-trading', 'PATCH', { is_active: false }, cookie)).status).toBe(403);
    expect(db.get<any>(`SELECT is_active FROM users WHERE id = 'u-hr-trading'`)!.is_active).toBe(1);
  });
  it('перший день переїхав за другий: кава їде зі своїм днем', () => {
    const db = freshDb();
    const id = pending(db, { slots: [slot('room-unity', D, '10:00', '16:00'), slot('room-unity', D2, '10:00', '16:00')], items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }] });
    const first = getSlots(db, id)[0];
    applyPlacement(db, admin(db), [{ slot_id: first.id, room_id: 'room-unity', date: D3 }]);
    expect(getSlots(db, id).map((s) => s.start_at)).toEqual([at(D2, '10:00'), at(D3, '10:00')]);
    expect(JSON.parse(getBooking(db, id)!.items_json)[0].serve_at).toBe(at(D3, '11:00'));
  });
  it('картка показує конфлікт через довшу підготовку до того, як погодження відмовить', () => {
    const db = freshDb();
    const a = pending(db, { slots: [slot('room-unity', D, '08:00', '10:00')] });
    approveBooking(db, admin(db), a, { acknowledge_warnings: true });
    const b = pending(db, { slots: [slot('room-unity', D, '11:00', '13:00')], buffer_extension_min: 60, buffer_extension_reason: 'сцена' });
    const refused = code(() => approveBooking(db, admin(db), b, { acknowledge_warnings: true }));
    const seen = bookingDetail(db, admin(db), b).violations.some((v) => v.level === 'block');
    expect([refused, seen]).toEqual(['conflict', true]);
  });
  it('чужа заявка на той самий час не заважає погодженому заходу змінити кількість учасників', () => {
    const db = freshDb();
    const mine = pending(db);
    approveBooking(db, admin(db), mine, { acknowledge_warnings: true });
    pending(db);
    updateBooking(db, admin(db), mine, { participants: 22, acknowledge_warnings: true } as any);
    expect(getBooking(db, mine)!.participants).toBe(22);
    requestChange(db, customer(db), mine, { participants: 24 } as any);
    // а перенести на зайнятий час не можна й далі
    const other = pending(db, { slots: [slot('room-unity', D2, '10:00', '16:00')] });
    approveBooking(db, admin(db), other, { acknowledge_warnings: true });
    expect(code(() => updateBooking(db, admin(db), mine, { slots: [slot('room-unity', D2, '12:00', '15:00')], acknowledge_warnings: true } as any))).toBe('conflict');
  });
  it('форма без змін не відв\'язує обліковий запис і не погоджує довшу підготовку', () => {
    const db = freshDb();
    const id = pending(db, { buffer_extension_min: 60, buffer_extension_reason: 'сцена' });
    const b = getBooking(db, id)!;
    updateBooking(db, admin(db), id, { title: 'Нова назва', buffer_extension_min: 60, responsible: { name: b.responsible_name, email: b.responsible_email, phone: null }, acknowledge_warnings: true } as any);
    expect(getBooking(db, id)).toMatchObject({ responsible_user_id: b.responsible_user_id, buffer_extension_approved: 0, title: 'Нова назва' });
    expect(b.responsible_user_id).toBeTruthy();
    updateBooking(db, admin(db), id, { responsible: { name: 'Інша Людина', email: 'x@example.com' }, acknowledge_warnings: true } as any);
    expect(getBooking(db, id)!.responsible_user_id).toBeNull();
    expect(db.all(`SELECT 1 FROM booking_events WHERE booking_id = $b AND kind = 'responsible_changed'`, { b: id })).toHaveLength(1);
  });
  it('техніка в залі зламана — пропонуємо зали, де така сама справна', () => {
    const db = freshDb();
    const unit = db.get<any>(`SELECT i.id, i.type_id FROM equipment_items i JOIN equipment_types t ON t.id = i.type_id WHERE i.room_id = 'room-unity' AND t.is_critical = 1 LIMIT 1`)!;
    db.run(`UPDATE equipment_items SET status = 'repair' WHERE id = $i`, { i: unit.id });
    const res = new Rules(db).check({ slots: [slot('room-unity', D, '10:00', '12:00')], participants: 5 });
    const alt = res.violations.find((v) => v.code === 'ALTERNATIVES')!.alternatives!;
    expect(alt.rooms.length).toBeGreaterThan(0);
    for (const r of alt.rooms) expect(db.get(`SELECT 1 FROM equipment_items WHERE room_id = $r AND type_id = $t AND status = 'working'`, { r: r.room_id, t: unit.type_id })).toBeTruthy();
  });
  it('очищення стенду повертає формати заходів', () => {
    const db = freshDb();
    const was = nameList(db, 'event_formats', true).map((f) => f.name);
    saveNameList(db, admin(db), 'event_formats', [{ name: 'Будь-що' }]);
    resetStand(db, 'keep_participants', dir);
    expect(nameList(db, 'event_formats', true).map((f) => f.name)).toEqual(was);
  });
  it('стара база: про давні незакриті запити адміністратора не засипає', () => {
    const file = join(dir, 'old.sqlite');
    const db = new Db(file);
    const src = freshDb();
    db.raw.close();
    // база «попередньої версії»: та сама схема без нового стовпця
    src.raw.exec(`VACUUM INTO '${file.replace(/\\/g, '/').replace('old.sqlite', 'old2.sqlite')}'`);
    const f2 = join(dir, 'old2.sqlite');
    const d1 = new Db(f2) as TestDb;
    const id = pending(d1, { items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }] });
    approveBooking(d1, admin(d1), id, { acknowledge_warnings: true } as any);
    d1.run(`UPDATE service_requests SET status = 'accepted' WHERE booking_id = $b`, { b: id });
    d1.run(`UPDATE bookings SET status = 'completed' WHERE id = $b`, { b: id });
    d1.raw.close();
    const raw = new DatabaseSync(f2); raw.exec('ALTER TABLE service_requests DROP COLUMN done_escalated_at'); raw.close();
    const d2 = new Db(f2) as TestDb;
    clock.set(at('2027-02-01', '12:00'));
    expect(tick(d2).not_done_reminded).toBe(0);
    d2.raw.close();
  });
});
