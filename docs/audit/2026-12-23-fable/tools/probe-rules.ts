// Зонд бізнес-правил для аудиту Fable 2026-12-23: кожен блок перевіряє одну гіпотезу на базі в пам'яті.
// Нічого не змінює в проєкті. Запуск з кореня репозиторію:
//   node --no-warnings docs/audit/2026-12-23-fable/tools/probe-rules.ts
import { Db } from '../../../../server/src/db/db.ts';
import { seedReference } from '../../../../server/src/demo/reference.ts';
import { buildActor } from '../../../../server/src/domain/access.ts';
import {
  approveBooking, cancelBooking, createBooking, decideChange, getBooking, getSlots, holdBooking, requestChange, submitBooking, updateBooking,
} from '../../../../server/src/domain/bookings.ts';
import { tick } from '../../../../server/src/domain/jobs.ts';
import { applyPlacement } from '../../../../server/src/domain/placement.ts';
import { Rules } from '../../../../server/src/domain/rules.ts';
import { atKyiv, clock, kyiv, WorkCalendar } from '../../../../server/src/domain/time.ts';
import { bookingDetail } from '../../../../server/src/domain/views.ts';

const MONDAY = '2027-01-11';
function fresh(now = atKyiv(MONDAY, '09:00')) {
  clock.set(now);
  const db = new Db(':memory:');
  db.raw.exec('PRAGMA foreign_keys = OFF'); seedReference(db); db.raw.exec('PRAGMA foreign_keys = ON');
  return db;
}
const A = (db: Db) => buildActor(db, 'u-admin', 'admin');
const C = (db: Db, id = 'u-hr-trading') => buildActor(db, id, 'customer');
const slot = (room: string | null, d: string, f: string, t: string, participants?: number) => ({ room_id: room, start_at: atKyiv(d, f), end_at: atKyiv(d, t), ...(participants ? { participants } : {}) });
const out: Record<string, unknown> = {};
const tryIt = (fn: () => unknown) => { try { return fn(); } catch (e: any) { return `ПОМИЛКА ${e.status ?? ''} ${e.code ?? ''}: ${e.message}${e.details?.violations ? ' | ' + e.details.violations.map((v: any) => `${v.level}:${v.code}`).join(',') : ''}`; } };
const D = '2027-01-20';

// A. Час подачі кави з часовим зсувом (+02:00) замість UTC: чи ловиться перетин у зоні харчування
{
  const db = fresh();
  const coffee = db.get<any>(`SELECT id, duration_min FROM service_items WHERE meal_kind = 'coffee' LIMIT 1`);
  const zone = db.get<any>('SELECT id, name FROM catering_zones ORDER BY capacity LIMIT 1');
  const mk = (room: string, serve: string, who = C(db)) => {
    const id = createBooking(db, who, { title: 'Група', event_format: 'Тренінг', participants: 10, slots: [slot(room, D, '10:00', '13:00')], items: [{ service_item_id: coffee.id, serve_at: serve, zone_id: zone.id }] });
    return tryIt(() => submitBooking(db, who, id, {}));
  };
  out.A1_first_utc = mk('room-unity', atKyiv(D, '11:00'));
  out.A2_second_same_time_utc = mk('room-218', atKyiv(D, '11:00'), C(db, 'u-hr-energo-2'));
  out.A3_third_same_time_offset = mk('room-excellence', `${D}T11:00:00+02:00`, C(db, 'u-hr-service'));
  out.A4_third_same_time_no_ms = mk('room-coworking', atKyiv(D, '11:00').replace('.000Z', 'Z'), C(db, 'u-hr-grids'));
}

// B. Автопогодження за правилом попри попередження (ніч суботи, удесятеро більше людей, ніж місць)
{
  const db = fresh();
  const cap = db.get<any>(`SELECT capacity FROM rooms WHERE id = 'room-professionalism'`).capacity;
  const id = createBooking(db, C(db), { title: 'Нічний захід', event_format: 'Інше', participants: cap * 10, slots: [slot('room-professionalism', '2027-01-23', '22:00', '23:30')] });
  out.B1_without_ack = tryIt(() => submitBooking(db, C(db), id, {}));
  out.B2_with_ack = tryIt(() => submitBooking(db, C(db), id, { acknowledge_warnings: true }));
  const b = getBooking(db, id)!;
  out.B3_state = { status: b.status, after_hours: b.after_hours, approved_by: b.approved_by, rule: b.approval_rule_id, room_capacity: cap, participants: b.participants };
  out.B4_requests = db.all<any>(`SELECT t.code FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b`, { b: id }).map((r) => r.code);
}

// C. Дзен-сад: ліміт 3 паралельних заходів і кілька одночасних слотів однієї заявки
{
  const db = fresh();
  const zen = db.get<any>(`SELECT capacity, max_parallel FROM rooms WHERE id = 'room-zen'`);
  const id = createBooking(db, A(db), { title: 'П’ять у саду', event_format: 'Нетворкінг', participants: 10, company_id: 'co-trading', slots: [1, 2, 3, 4, 5].map(() => slot('room-zen', D, '10:00', '12:00')) });
  out.C1_five_slots_one_booking = tryIt(() => submitBooking(db, A(db), id, { acknowledge_warnings: true }));
  const id2 = createBooking(db, A(db), { title: 'Ще один', event_format: 'Нетворкінг', participants: 10, company_id: 'co-energo', slots: [slot('room-zen', D, '10:00', '12:00')] });
  out.C2_next_booking = tryIt(() => submitBooking(db, A(db), id2, { acknowledge_warnings: true }));
  out.C3_zen = zen;
}

// D. Зал закрили на обслуговування, а в ньому вже є погоджений захід
{
  const db = fresh();
  const id = createBooking(db, A(db), { title: 'Погоджений', event_format: 'Тренінг', participants: 10, company_id: 'co-trading', slots: [slot('room-unity', D, '10:00', '12:00')] });
  submitBooking(db, A(db), id, { acknowledge_warnings: true });
  const before = db.get<any>('SELECT COUNT(*) n FROM notifications').n;
  db.update('rooms', 'room-unity', { status: 'maintenance', maintenance_from: atKyiv('2027-01-18', '00:00'), maintenance_to: atKyiv('2027-01-25', '00:00'), maintenance_note: 'Ремонт' });
  tick(db);
  const b = getBooking(db, id)!;
  out.D1_after_maintenance = { status: b.status, needs_review: b.needs_review, new_notifications: db.get<any>('SELECT COUNT(*) n FROM notifications').n - before };
  out.D2_card_violations = bookingDetail(db, A(db), id).violations.map((v: any) => `${v.level}:${v.code}`);
}

// E. Резерв сплив: чи звільняється зал
{
  const db = fresh();
  const id = createBooking(db, C(db), { title: 'Резерв', event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', '2027-02-10', '10:00', '12:00')] });
  submitBooking(db, C(db), id, {});
  holdBooking(db, A(db), id, atKyiv('2027-01-13', '18:00'));
  clock.set(atKyiv('2027-01-25', '09:00'));
  out.E1_tick = tick(db);
  const b = getBooking(db, id)!;
  out.E2_hold_state = { status: b.status, hold_until: kyiv(b.hold_until).toFormat('dd.MM HH:mm'), needs_review: b.needs_review, days_after_expiry: 12 };
  out.E3_room_free_for_others = new Rules(db).isFree('room-unity', atKyiv('2027-02-10', '10:00'), atKyiv('2027-02-10', '12:00'), 10);
  out.E4_hold_in_past_accepted = tryIt(() => { const i2 = createBooking(db, C(db), { title: 'Р2', event_format: 'Тренінг', participants: 5, slots: [slot('room-218', '2027-02-11', '10:00', '12:00')] }); submitBooking(db, C(db), i2, {}); holdBooking(db, A(db), i2, atKyiv('2027-01-01', '18:00')); return getBooking(db, i2)!.status + ' до ' + getBooking(db, i2)!.hold_until; });
}

// F. Перехід на літній (28.03.2027) і зимовий (31.10.2027) час
{
  const db = fresh(atKyiv('2027-03-22', '09:00'));
  out.F1_nonexistent_0330 = { asked: '2027-03-28 03:30', got_utc: atKyiv('2027-03-28', '03:30'), shown: kyiv(atKyiv('2027-03-28', '03:30')).toFormat('HH:mm') };
  out.F2_ambiguous_0330 = { asked: '2027-10-31 03:30', got_utc: atKyiv('2027-10-31', '03:30'), offset: kyiv(atKyiv('2027-10-31', '03:30')).toFormat('ZZ') };
  const s = slot('room-unity', '2027-03-28', '02:00', '05:00');
  out.F3_slot_0200_0500_real_hours = (new Date(s.end_at).getTime() - new Date(s.start_at).getTime()) / 3600000;
  const cal = new WorkCalendar(db);
  out.F4_add_8_working_hours_fri_1600_before_dst = kyiv(cal.addWorkingHours(atKyiv('2027-03-26', '16:00'), 8)).toFormat('ccc dd.MM HH:mm');
  out.F5_add_8_working_hours_fri_1600_before_winter = kyiv(new WorkCalendar(db).addWorkingHours(atKyiv('2027-10-29', '16:00'), 8)).toFormat('ccc dd.MM HH:mm');
  // буфер через перехід: захід 28.03 04:00–06:00, буфер «до» 30 хв → 02:30 за старим часом
  const r = new Rules(db).computeSlot(slot('room-unity', '2027-03-28', '04:00', '06:00'));
  out.F6_buffer_before_across_gap = kyiv(r.blocked_from).toFormat('dd.MM HH:mm ZZ');
  // перенесення заходу розміщенням дня на день переходу
  const id = createBooking(db, A(db), { title: 'Ранковий', event_format: 'Тренінг', participants: 10, company_id: 'co-trading', slots: [slot('room-unity', '2027-03-26', '09:00', '11:00')] });
  submitBooking(db, A(db), id, { acknowledge_warnings: true });
  const sl = getSlots(db, id)[0];
  out.F7_move_to_dst_sunday = tryIt(() => { applyPlacement(db, A(db), [{ slot_id: sl.id, room_id: 'room-unity', date: '2027-03-28' }]); const x = getSlots(db, id)[0]; return `${kyiv(x.start_at).toFormat('dd.MM HH:mm')}–${kyiv(x.end_at).toFormat('HH:mm')}`; });
}

// G. Двоє адміністраторів: другий зберігає застарілу форму цілком і мовчки скасовує перенесення першого
{
  const db = fresh();
  const id = createBooking(db, A(db), { title: 'Спільний', event_format: 'Тренінг', participants: 10, company_id: 'co-trading', slots: [slot('room-unity', D, '10:00', '12:00')] });
  submitBooking(db, A(db), id, { acknowledge_warnings: true });
  const stale = { title: 'Спільний (уточнено)', event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', D, '10:00', '12:00')] }; // форма, відкрита до перенесення
  updateBooking(db, A(db), id, { slots: [slot('room-218', D, '14:00', '16:00')], acknowledge_warnings: true } as any); // перший переніс
  const moved = getSlots(db, id)[0];
  out.G1_after_first = `${moved.room_id} ${kyiv(moved.start_at).toFormat('HH:mm')}`;
  out.G2_second_saves_stale = tryIt(() => { updateBooking(db, buildActor(db, 'u-admin', 'admin'), id, { ...stale, acknowledge_warnings: true } as any); const x = getSlots(db, id)[0]; return `${x.room_id} ${kyiv(x.start_at).toFormat('HH:mm')} — перенесення першого втрачено без попередження`; });
}

// H. Заявка на погодженні, час якої минув
{
  const db = fresh();
  const id = createBooking(db, C(db), { title: 'Забута', event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', '2027-01-13', '10:00', '12:00')] });
  submitBooking(db, C(db), id, {});
  clock.set(atKyiv('2027-02-15', '09:00'));
  tick(db); tick(db);
  out.H1_status_month_later = getBooking(db, id)!.status;
  out.H2_approve = tryIt(() => approveBooking(db, A(db), id, { acknowledge_warnings: true }));
}

// I. Скасування замовником під час заходу; межа «пізнього» скасування
{
  const db = fresh();
  const mk = (d: string) => { const id = createBooking(db, C(db), { title: 'Захід ' + d, event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', d, '10:00', '12:00')] }); submitBooking(db, C(db), id, {}); approveBooking(db, A(db), id, { acknowledge_warnings: true }); return id; };
  const reason = db.get<any>('SELECT id FROM cancellation_reasons LIMIT 1').id;
  const wed = mk('2027-01-13'), thu = mk('2027-01-14');
  out.I1_cancel_mon_0900_for_wed_1000 = tryIt(() => cancelBooking(db, C(db), wed, reason)); // 49 годин, два робочі дні за календарем
  out.I2_cancel_mon_0900_for_thu_1000 = tryIt(() => cancelBooking(db, C(db), thu, reason));
  const run = mk('2027-01-15');
  clock.set(atKyiv('2027-01-15', '11:00'));
  out.I3_cancel_during_event = tryIt(() => cancelBooking(db, C(db), run, reason));
}

// J. Сервер простояв три доби: що піде службам після запуску
{
  const db = fresh();
  const id = createBooking(db, C(db), { title: 'Під час простою', event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', '2027-01-27', '10:00', '12:00')] });
  submitBooking(db, C(db), id, {}); approveBooking(db, A(db), id, { acknowledge_warnings: true });
  out.J0_planned = db.all<any>(`SELECT t.code, r.status, r.scheduled_send_at FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE booking_id = $b`, { b: id }).map((r) => `${r.code}:${r.status}:${kyiv(r.scheduled_send_at).toFormat('dd.MM HH:mm')}`);
  clock.set(atKyiv('2027-01-28', '09:00')); // захід минув учора, сервер не працював з 25.01
  out.J1_first_tick = tick(db);
  out.J2_requests_after = db.all<any>(`SELECT t.code, r.status FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE booking_id = $b`, { b: id }).map((r) => `${r.code}:${r.status}`);
  out.J3_letters_to_services = db.all<any>(`SELECT subject FROM notifications WHERE template = 'service_request_new'`).map((n) => n.subject);
  out.J4_booking = getBooking(db, id)!.status;
}

// K. Номер заявки після 9999 за рік
{
  const db = fresh();
  const id = createBooking(db, C(db), { title: 'X', event_format: 'Тренінг', participants: 1, slots: [] });
  db.run(`UPDATE bookings SET number = 'AB-2027-9999' WHERE id = $id`, { id });
  out.K1_10000 = tryIt(() => getBooking(db, createBooking(db, C(db), { title: 'Y', event_format: 'Тренінг', participants: 1, slots: [] }))!.number);
  out.K2_10001 = tryIt(() => getBooking(db, createBooking(db, C(db), { title: 'Z', event_format: 'Тренінг', participants: 1, slots: [] }))!.number);
}

// P. Запит на зміну з порожньою відповідальною особою: кого запише погодження адміністратора
{
  const db = fresh();
  const id = createBooking(db, C(db), { title: 'Контакт', event_format: 'Тренінг', participants: 10, slots: [slot('room-unity', D, '10:00', '12:00')] });
  submitBooking(db, C(db), id, {}); approveBooking(db, A(db), id, { acknowledge_warnings: true });
  out.P0_before = getBooking(db, id)!.responsible_name;
  const cr = requestChange(db, C(db), id, { responsible: null, participants: 12 } as any, null);
  decideChange(db, A(db), cr, true, null, true);
  out.P1_after_admin_approved = getBooking(db, id)!.responsible_name;
}

// R. Тераса без Дзен-саду після зміни: адміністратор переносить сад окремо
{
  const db = fresh();
  const id = createBooking(db, A(db), { title: 'Сад і тераса', event_format: 'Нетворкінг', participants: 20, company_id: 'co-trading', slots: [slot('room-zen', D, '15:00', '18:00'), slot('room-terrace', D, '15:00', '18:00')] });
  out.R1_submit = tryIt(() => submitBooking(db, A(db), id, { acknowledge_warnings: true }));
  out.R2_drop_zen = tryIt(() => updateBooking(db, A(db), id, { slots: [slot('room-terrace', D, '15:00', '18:00')], acknowledge_warnings: true } as any));
  out.R3_terrace_alone_customer = tryIt(() => { const i = createBooking(db, C(db), { title: 'Лише тераса', event_format: 'Нетворкінг', participants: 10, slots: [slot('room-terrace', D, '10:00', '12:00')] }); return submitBooking(db, C(db), i, { acknowledge_warnings: true }); });
}

clock.set(null);
console.log(JSON.stringify(out, null, 1));
