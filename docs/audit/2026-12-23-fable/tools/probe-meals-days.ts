// Зонд: харчування на дводенному заході (аудит Fable 2026-12-23, знахідка R-2). База в пам'яті.
//   node --no-warnings docs/audit/2026-12-23-fable/tools/probe-meals-days.ts
import { Db } from '../../../../server/src/db/db.ts';
import { seedReference } from '../../../../server/src/demo/reference.ts';
import { buildActor } from '../../../../server/src/domain/access.ts';
import { approveBooking, createBooking, submitBooking } from '../../../../server/src/domain/bookings.ts';
import { tick } from '../../../../server/src/domain/jobs.ts';
import { atKyiv, clock, kyiv } from '../../../../server/src/domain/time.ts';

clock.set(atKyiv('2027-01-11', '09:00'));
const db = new Db(':memory:');
db.raw.exec('PRAGMA foreign_keys = OFF'); seedReference(db); db.raw.exec('PRAGMA foreign_keys = ON');
const A = buildActor(db, 'u-admin', 'admin');
const C = buildActor(db, 'u-hr-trading', 'customer');
const coffee = db.get<any>(`SELECT id, name FROM service_items WHERE meal_kind = 'coffee' LIMIT 1`);
const slot = (d: string) => ({ room_id: 'room-unity', start_at: atKyiv(d, '10:00'), end_at: atKyiv(d, '17:00') });
// Через API напряму: дводенний тренінг, кава об 11:30 і 15:30 кожного дня — чотири рядки однієї позиції
const id = createBooking(db, C, { title: 'Дводенний тренінг', event_format: 'Тренінг', participants: 20, slots: [slot('2027-01-26'), slot('2027-01-27')],
  items: ['2027-01-26', '2027-01-27'].flatMap((d) => ['11:30', '15:30'].map((t) => ({ service_item_id: coffee.id, quantity: 20, serve_at: atKyiv(d, t) }))) });
submitBooking(db, C, id, { acknowledge_warnings: true }); approveBooking(db, A, id, { acknowledge_warnings: true });
clock.set(atKyiv('2027-01-25', '09:00')); tick(db);
const req = db.get<any>(`SELECT r.items_json FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b AND t.code = 'catering'`, { b: id });
const items = JSON.parse(req?.items_json ?? '[]');
console.log(JSON.stringify({
  asked_rows: 4, catering_request_rows: items.length,
  rows: items.map((i: any) => ({ name: i.name, quantity: i.quantity, serve_at: i.serve_at ? kyiv(i.serve_at).toFormat('dd.MM HH:mm') : i.time ?? i.note ?? null, raw_keys: Object.keys(i) })),
  letter: db.all<any>(`SELECT body_text FROM notifications WHERE template = 'service_request_new' AND body_text LIKE '%Кава%' OR body_text LIKE '%кава%'`).map((n) => n.body_text.split('\n').filter((l: string) => /кава|Кава|11:30|15:30/.test(l)).join(' / ')).slice(0, 2),
}, null, 1));
clock.set(null);
