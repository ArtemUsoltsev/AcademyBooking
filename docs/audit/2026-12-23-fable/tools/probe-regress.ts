// Зонд: чи справді виправлено № 2, 6, 7 з першої черги аудиту 2026-12-23 (оголошено виправленими в d9314c9).
//   node --no-warnings docs/audit/2026-12-23-fable/tools/probe-regress.ts
import { Db } from '../../../../server/src/db/db.ts';
import { seedReference } from '../../../../server/src/demo/reference.ts';
import { buildActor } from '../../../../server/src/domain/access.ts';
import { approveBooking, cancelBooking, createBooking, decideChange, getBooking, requestChange, submitBooking, updateBooking } from '../../../../server/src/domain/bookings.ts';
import { createManualRequest } from '../../../../server/src/domain/services.ts';
import { applyPlacement } from '../../../../server/src/domain/placement.ts';
import { dashboard } from '../../../../server/src/domain/stats.ts';
import { atKyiv, clock, kyiv } from '../../../../server/src/domain/time.ts';
import { getSlots } from '../../../../server/src/domain/bookings.ts';

clock.set(atKyiv('2027-01-11', '09:00'));
const db = new Db(':memory:');
db.raw.exec('PRAGMA foreign_keys = OFF'); seedReference(db); db.raw.exec('PRAGMA foreign_keys = ON');
const A = buildActor(db, 'u-admin', 'admin');
const C = buildActor(db, 'u-hr-trading', 'customer');
const slot = (room: string, d: string, f: string, t: string) => ({ room_id: room, start_at: atKyiv(d, f), end_at: atKyiv(d, t) });
const tryIt = (fn: () => unknown) => { try { return fn(); } catch (e: any) { return `ПОМИЛКА ${e.status ?? ''} ${e.code ?? ''}: ${e.message}`; } };
const out: Record<string, unknown> = {};
const D = '2027-01-20';
const stat = () => { const d = dashboard(db, { from: '2027-01-01', to: '2027-01-31' }); const me = d.reliability.people.find((p: any) => p.user_id === 'u-hr-trading'); return { bookings: d.totals.bookings, cancelled: d.cancellations.total, my_submitted: me?.submitted ?? 0, my_cancelled: me?.cancelled ?? 0 }; };

// № 2. Видалена чернетка: звичайна; чернетка зі слотом; заявка на погодженні, яку замовник сам забрав
out.n2_before = stat();
const d1 = createBooking(db, C, { title: 'Чернетка', event_format: 'Тренінг', participants: 5, slots: [slot('room-unity', D, '10:00', '12:00')] });
cancelBooking(db, C, d1);
out.n2_after_draft_deleted = stat();
const p1 = createBooking(db, C, { title: 'Подана й забрана', event_format: 'Тренінг', participants: 5, slots: [slot('room-unity', D, '10:00', '12:00')] });
submitBooking(db, C, p1, {});
cancelBooking(db, C, p1, db.get<any>('SELECT id FROM cancellation_reasons LIMIT 1').id);
out.n2_after_pending_withdrawn = stat();

// № 7. Погодити зміну з попередженнями без підтвердження
const b = createBooking(db, C, { title: 'Зі зміною', event_format: 'Тренінг', participants: 20, slots: [slot('room-218', D, '10:00', '12:00')] });
submitBooking(db, C, b, {}); approveBooking(db, A, b, { acknowledge_warnings: true });
const cr = requestChange(db, C, b, { participants: 900 } as any, 'Більше людей');
out.n7_approve_without_ack = tryIt(() => decideChange(db, A, cr, true, null, false));
out.n7_participants_after = getBooking(db, b)!.participants;

// № 6. Ручний запит іде за заходом: перенесення формою і «Розміщенням дня»
const m = createBooking(db, C, { title: 'З ручним запитом', event_format: 'Тренінг', participants: 10, slots: [slot('room-excellence', D, '10:00', '12:00')] });
submitBooking(db, C, m, {}); approveBooking(db, A, m, { acknowledge_warnings: true });
const rq = createManualRequest(db, A, m, 'after_hours', [{ name: 'Черговий технік', quantity: 1 }] as any, false);
const view = () => { const r = db.get<any>('SELECT payload_json, scheduled_send_at, status FROM service_requests WHERE id = $id', { id: rq }); const p = JSON.parse(r.payload_json); return { status: r.status, send: kyiv(r.scheduled_send_at).toFormat('dd.MM HH:mm'), slots: (p.slots ?? []).map((s: any) => `${s.room ?? s.room_name ?? s.room_id} ${kyiv(s.start_at).toFormat('dd.MM HH:mm')}`) }; };
out.n6_before = view();
updateBooking(db, A, m, { slots: [slot('room-excellence', '2027-01-22', '14:00', '16:00')], acknowledge_warnings: true } as any);
out.n6_after_form_move = view();
const s0 = getSlots(db, m)[0];
out.n6_placement = tryIt(() => { applyPlacement(db, A, [{ slot_id: s0.id, room_id: 'room-cinema', date: '2027-01-22' }]); return view(); });
clock.set(null);
console.log(JSON.stringify(out, null, 1));
