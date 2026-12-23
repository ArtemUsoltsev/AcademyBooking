// Зонд статистики (аудит Fable 2026-12-23). База в пам'яті.
//   node --no-warnings docs/audit/2026-12-23-fable/tools/probe-stats.ts
import { Db } from '../../../../server/src/db/db.ts';
import { seedReference } from '../../../../server/src/demo/reference.ts';
import { buildActor } from '../../../../server/src/domain/access.ts';
import { approveBooking, createBooking, submitBooking } from '../../../../server/src/domain/bookings.ts';
import { dashboard } from '../../../../server/src/domain/stats.ts';
import { atKyiv, clock } from '../../../../server/src/domain/time.ts';

clock.set(atKyiv('2027-01-11', '09:00'));
const db = new Db(':memory:');
db.raw.exec('PRAGMA foreign_keys = OFF'); seedReference(db); db.raw.exec('PRAGMA foreign_keys = ON');
const A = buildActor(db, 'u-admin', 'admin');
const C = buildActor(db, 'u-hr-trading', 'customer');
const slot = (room: string, d: string, f: string, t: string) => ({ room_id: room, start_at: atKyiv(d, f), end_at: atKyiv(d, t) });
const out: Record<string, unknown> = {};

// 1. Триденний захід на межі місяців: 29.01, 01.02, 02.02 по 8 годин у Unity
const multi = createBooking(db, A, { title: 'Триденна школа', event_format: 'Тренінг', participants: 20, company_id: 'co-trading',
  slots: [slot('room-unity', '2027-01-29', '09:00', '17:00'), slot('room-unity', '2027-02-01', '09:00', '17:00'), slot('room-unity', '2027-02-02', '09:00', '17:00')] });
submitBooking(db, A, multi, { acknowledge_warnings: true });
const u = (from: string, to: string) => { const d = dashboard(db, { from, to, room_id: 'room-unity' }); return { booked_hours: d.utilization[0].booked_hours, events: d.utilization[0].events, working_days: d.working_days }; };
out.january_unity = u('2027-01-01', '2027-01-31');   // насправді в січні 8 годин
out.february_unity = u('2027-02-01', '2027-02-28');  // насправді в лютому 16 годин

// 2. Час відповіді адміністратора: подано в п'ятницю о 16:50, погоджено в понеділок о 09:10 (20 робочих хвилин)
clock.set(atKyiv('2027-01-15', '16:50'));
const b = createBooking(db, C, { title: 'П’ятнична заявка', event_format: 'Тренінг', participants: 10, slots: [slot('room-218', '2027-03-10', '10:00', '12:00')] });
submitBooking(db, C, b, {});
clock.set(atKyiv('2027-01-18', '09:10'));
approveBooking(db, A, b, { acknowledge_warnings: true });
const d = dashboard(db, { from: '2027-03-01', to: '2027-03-31' });
out.response = { avg_admin_response_hours: d.process.avg_admin_response_hours, norm_working_hours: d.admin_response_working_hours };
clock.set(null);
console.log(JSON.stringify(out, null, 1));
