// Зонд бізнес-правил 2 (аудит Fable 2026-12-23). База в пам'яті, у проєкті нічого не змінює.
//   node --no-warnings docs/audit/2026-12-23-fable/tools/probe-rules2.ts
import { Db } from '../../../../server/src/db/db.ts';
import { seedReference } from '../../../../server/src/demo/reference.ts';
import { buildActor } from '../../../../server/src/domain/access.ts';
import { approveBooking, createBooking, getBooking, getSlots, submitBooking, updateBooking } from '../../../../server/src/domain/bookings.ts';
import { tick } from '../../../../server/src/domain/jobs.ts';
import { applyPlacement } from '../../../../server/src/domain/placement.ts';
import { Rules } from '../../../../server/src/domain/rules.ts';
import { atKyiv, clock, kyiv } from '../../../../server/src/domain/time.ts';
import { bookingDetail } from '../../../../server/src/domain/views.ts';

function fresh(now = atKyiv('2027-01-11', '09:00')) {
  clock.set(now);
  const db = new Db(':memory:');
  db.raw.exec('PRAGMA foreign_keys = OFF'); seedReference(db); db.raw.exec('PRAGMA foreign_keys = ON');
  return db;
}
const A = (db: Db) => buildActor(db, 'u-admin', 'admin');
const C = (db: Db, id = 'u-hr-trading') => buildActor(db, id, 'customer');
const slot = (room: string | null, d: string, f: string, t: string) => ({ room_id: room, start_at: atKyiv(d, f), end_at: atKyiv(d, t) });
const out: Record<string, unknown> = {};
const tryIt = (fn: () => unknown) => { try { return fn(); } catch (e: any) { return `ПОМИЛКА ${e.status ?? ''} ${e.code ?? ''}: ${e.message}${e.details?.violations ? ' | ' + e.details.violations.map((v: any) => `${v.level}:${v.code}`).join(',') : ''}`; } };
const D = '2027-01-20';
const fmt = (iso: string) => kyiv(iso).toFormat('dd.MM HH:mm');

// L. Замовник просить подовжити буфер «до» на годину; адміністратор погоджує заявку
{
  const db = fresh();
  const id = createBooking(db, C(db), { title: 'Довгий монтаж', event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', D, '10:00', '12:00')], buffer_extension_min: 60, buffer_extension_reason: 'Монтаж сцени' });
  out.L1_submit = tryIt(() => submitBooking(db, C(db), id, { acknowledge_warnings: true }));
  out.L2_approve = tryIt(() => approveBooking(db, A(db), id, { acknowledge_warnings: true }));
  const b = getBooking(db, id)!; const s = getSlots(db, id)[0];
  out.L3_after_approve = { requested_min: b.buffer_extension_min, approved_flag: b.buffer_extension_approved, blocked_from: fmt(s.blocked_from), start: fmt(s.start_at) };
  out.L4_room_free_0900_0930 = new Rules(db).isFree('room-unity', atKyiv(D, '08:00'), atKyiv(D, '09:00'), 5);
}

// M. Розміщення дня переносить захід, що триває через північ
{
  const db = fresh();
  const id = createBooking(db, A(db), { title: 'Нічна зміна', event_format: 'Інше', participants: 10, company_id: 'co-trading', slots: [{ room_id: 'room-unity', start_at: atKyiv('2027-01-20', '22:00'), end_at: atKyiv('2027-01-21', '02:00') }] });
  out.M1_submit = tryIt(() => submitBooking(db, A(db), id, { acknowledge_warnings: true }));
  const s0 = getSlots(db, id)[0];
  out.M2_before = s0 ? `${fmt(s0.start_at)} – ${fmt(s0.end_at)}` : null;
  out.M3_move = tryIt(() => { applyPlacement(db, A(db), [{ slot_id: s0.id, room_id: 'room-218', date: '2027-01-22' }]); const x = getSlots(db, id)[0]; return `${x.room_id}: ${fmt(x.start_at)} – ${fmt(x.end_at)}`; });
}

// N. Один зіпсований рядок у фонових правилах: чи працюють решта
{
  const db = fresh();
  const ok = createBooking(db, C(db), { title: 'Резерв для перевірки', event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', '2027-02-10', '10:00', '12:00')] });
  submitBooking(db, C(db), ok, {});
  db.run(`UPDATE bookings SET status = 'tentative', hold_until = $h WHERE id = $id`, { h: atKyiv('2027-01-12', '18:00'), id: ok });
  // заявка, чиє поле з переліком зіпсоване (наприклад, після ручної правки бази чи імпорту)
  const bad = createBooking(db, C(db), { title: 'Зіпсована', event_format: 'Тренінг', participants: 10, slots: [slot('room-218', '2027-01-13', '10:00', '12:00')] });
  submitBooking(db, C(db), bad, {}); approveBooking(db, A(db), bad, { acknowledge_warnings: true });
  db.raw.exec('PRAGMA foreign_keys = OFF');
  db.run(`UPDATE service_requests SET service_type_id = 'нема-такого' WHERE booking_id = $b`, { b: bad });
  db.raw.exec('PRAGMA foreign_keys = ON');
  clock.set(atKyiv('2027-01-14', '09:00'));
  out.N1_tick = tryIt(() => tick(db));
  out.N2_hold_marked = getBooking(db, ok)!.needs_review;
  out.N3_tick_again = tryIt(() => tick(db));
}

// O. Підказка «буде підтверджено одразу» проти справжнього рішення: правило з датою початку в майбутньому, слот опівночі за Києвом
{
  const db = fresh();
  db.insert('approval_rules', { id: 'rule-x', room_id: 'room-218', valid_from: '2027-02-01', valid_to: '2027-02-28', comment: 'Лютий', created_by: 'u-admin', created_at: atKyiv('2027-01-11', '09:00') });
  const mk = (d: string, f: string, t: string) => { const id = createBooking(db, C(db), { title: 'Перевірка правила ' + d, event_format: 'Нарада', participants: 5, slots: [slot('room-218', d, f, t)] }); const hint = (bookingDetail(db, C(db), id) as any).has_auto_confirm_rule; const real = tryIt(() => submitBooking(db, C(db), id, { acknowledge_warnings: true })); return { hint, real }; };
  out.O1_january_before_rule = mk('2027-01-25', '10:00', '11:00');
  out.O2_february_in_rule = mk('2027-02-03', '10:00', '11:00');
  out.O3_first_day_0030 = mk('2027-02-01', '00:30', '01:30');
  out.O4_last_day_plus_0030 = mk('2027-03-01', '00:30', '01:30');
}
clock.set(null);
console.log(JSON.stringify(out, null, 1));
