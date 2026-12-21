// Харчування груп: зони, час, розведення груп (docs/11-lifecycle.md, розділ «Харчування»).
import { afterEach, describe, expect, it } from 'vitest';
import { createBooking, submitBooking } from '../src/domain/bookings.ts';
import { mealSchedule } from '../src/domain/meals.ts';
import { Rules } from '../src/domain/rules.ts';
import { desiredRequests } from '../src/domain/services.ts';
import { clock } from '../src/domain/time.ts';
import { admin, at, freshDb, slot } from './helpers.ts';

const D = '2027-01-13'; // середа
afterEach(() => clock.set(null));

type Item = { service_item_id: string; quantity?: number; serve_at?: string | null; zone_id?: string | null };
function book(db: ReturnType<typeof freshDb>, room: string, people: number, items: Item[]) {
  const a = admin(db);
  const id = createBooking(db, a, { title: 'Захід', event_format: 'Тренінг', company_id: 'co-energo', participants: people, slots: [slot(room, D, '09:00', '17:00')], items });
  submitBooking(db, a, id, { acknowledge_warnings: true });
  return id;
}
const check = (db: ReturnType<typeof freshDb>, room: string, people: number, items: Item[]) =>
  new Rules(db).check({ slots: [slot(room, D, '09:00', '17:00')], participants: people, items });
const codes = (r: { violations: { code: string }[] }) => r.violations.map((v) => v.code);

describe('зони харчування', () => {
  it('мала група — кафетерій, велика — Дзен-сад; дві великі групи не обідають одночасно', () => {
    const db = freshDb();
    book(db, 'room-218', 60, [{ service_item_id: 'si-lunch', serve_at: at(D, '12:00') }]);
    // друга велика група на 12:30 — Дзен-сад зайнятий до 13:00 + 15 хв розриву
    const r = check(db, 'room-unity', 50, [{ service_item_id: 'si-lunch', serve_at: at(D, '12:30') }]);
    expect(r.ok).toBe(false);
    const c = r.violations.find((v) => v.code === 'MEAL_CONFLICT')!;
    expect(c.message).toContain('Дзен-сад');
    expect(c.alternatives!.times.map((t) => t.start_at)).toContain(at(D, '13:15'));
    // на 13:15 — вільно
    expect(codes(check(db, 'room-unity', 50, [{ service_item_id: 'si-lunch', serve_at: at(D, '13:15') }]))).not.toContain('MEAL_CONFLICT');
    // мала група о 12:00 — у кафетерії, Дзен-сад їй не заважає
    expect(codes(check(db, 'room-professionalism', 15, [{ service_item_id: 'si-lunch', serve_at: at(D, '12:00') }]))).not.toContain('MEAL_CONFLICT');
  });

  it('дві малі групи розводяться по кава-паузах у кафетерії, і пропонується Дзен-сад, якщо він вільний', () => {
    const db = freshDb();
    book(db, 'room-professionalism', 15, [{ service_item_id: 'si-coffee', serve_at: at(D, '11:00') }]);
    const r = check(db, 'room-openness', 12, [{ service_item_id: 'si-coffee', serve_at: at(D, '11:15') }]);
    const c = r.violations.find((v) => v.code === 'MEAL_CONFLICT')!;
    expect(c.level).toBe('block');
    expect(c.message).toContain('Кафетерій');
    expect(c.message).toContain('або Дзен-сад о 11:15');
    expect(c.alternatives!.times[0].start_at >= at(D, '11:45') || c.alternatives!.times[0].start_at <= at(D, '10:15')).toBe(true);
    // свідомо обраний Дзен-сад — без конфлікту
    expect(codes(check(db, 'room-openness', 12, [{ service_item_id: 'si-coffee', serve_at: at(D, '11:15'), zone_id: 'zone-zen' }]))).not.toContain('MEAL_CONFLICT');
  });

  it('без часу подачі кава-паузу не прийняти; велику групу не можна посадити в кафетерій', () => {
    const db = freshDb();
    expect(codes(check(db, 'room-unity', 40, [{ service_item_id: 'si-coffee' }]))).toContain('MEAL_TIME_REQUIRED');
    expect(codes(check(db, 'room-unity', 40, [{ service_item_id: 'si-coffee', serve_at: at(D, '11:00'), zone_id: 'zone-cafe' }]))).toContain('MEAL_ZONE_CAPACITY');
    // вода в залі — не прийом їжі, час не потрібен
    expect(codes(check(db, 'room-unity', 40, [{ service_item_id: 'si-water', quantity: 5 }]))).not.toContain('MEAL_TIME_REQUIRED');
  });

  it('скасована заявка звільняє зону; графік дня показує, хто де їсть; служба отримує місце й кінець', () => {
    const db = freshDb();
    const id = book(db, 'room-218', 60, [{ service_item_id: 'si-lunch', serve_at: at(D, '12:00') }, { service_item_id: 'si-coffee', serve_at: at(D, '10:30') }]);
    const day = mealSchedule(db, D);
    const zen = day.zones.find((z) => z.id === 'zone-zen')!;
    expect(zen.meals.map((m) => m.kind)).toEqual(['coffee', 'lunch']);
    const req = desiredRequests(db, db.get<any>('SELECT * FROM bookings WHERE id = $id', { id }), db.all<any>('SELECT * FROM booking_slots WHERE booking_id = $id', { id })).get('catering')!;
    expect(req.find((x) => x.service_item_id === 'si-lunch')).toMatchObject({ place: 'Дзен-сад', until: at(D, '13:00') });
    db.run(`UPDATE bookings SET status = 'cancelled' WHERE id = $id`, { id });
    expect(codes(check(db, 'room-unity', 50, [{ service_item_id: 'si-lunch', serve_at: at(D, '12:00') }]))).not.toContain('MEAL_CONFLICT');
  });
});
