// Після багаторазового запуску генератора в минулих «вікнах» лишаються заявки, що «чекають рішення» про давно минулі заходи.
// У справжній роботі їх давно закрили б, тож для чесного виміру закриваємо: минулі на погодженні — відхилено, резерви — скасовано,
// підтверджені — проведено, запити службам до минулих заходів — виконано. Поточне вікно (як на стенді) не чіпаємо.
// Запуск: node --no-warnings deploy-normalize.mjs <база.sqlite>
import { DatabaseSync } from 'node:sqlite';
const c = new DatabaseSync(process.argv[2]);
const cut = new Date(Date.now() - 86400000).toISOString();
const FIRST = '(SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = bookings.id)';
const LAST = '(SELECT MAX(end_at) FROM booking_slots s WHERE s.booking_id = bookings.id)';
const before = c.prepare('SELECT status, COUNT(*) n FROM bookings GROUP BY status').all();
c.exec('BEGIN');
const r1 = c.prepare(`UPDATE bookings SET status = 'rejected', reject_reason = 'Захід минув', rejected_at = created_at WHERE status = 'pending' AND ${FIRST} < ?`).run(cut).changes;
const r2 = c.prepare(`UPDATE bookings SET status = 'cancelled', cancelled_at = created_at, needs_review = 0 WHERE status = 'tentative' AND ${FIRST} < ?`).run(cut).changes;
const r3 = c.prepare(`UPDATE bookings SET status = 'completed' WHERE status = 'confirmed' AND ${LAST} < ?`).run(cut).changes;
const r4 = c.prepare(`DELETE FROM bookings WHERE status = 'draft' AND ${FIRST} < ?`).run(cut).changes;
const r5 = c.prepare(`UPDATE service_requests SET status = 'done', done_at = COALESCE(sent_at, created_at) WHERE status IN ('planned','sent','accepted') AND booking_id IN (SELECT id FROM bookings WHERE status IN ('completed','rejected','cancelled'))`).run().changes;
const r6 = c.prepare(`UPDATE change_requests SET status = 'rejected' WHERE status = 'pending' AND booking_id IN (SELECT id FROM bookings WHERE status NOT IN ('confirmed','tentative'))`).run().changes;
c.exec('COMMIT');
console.log(JSON.stringify({ rejected: r1, cancelled: r2, completed: r3, drafts_deleted: r4, requests_done: r5, change_requests_closed: r6 }));
console.log('було :', JSON.stringify(before));
console.log('стало:', JSON.stringify(c.prepare('SELECT status, COUNT(*) n FROM bookings GROUP BY status').all()));
console.log('запити службам:', JSON.stringify(c.prepare('SELECT status, COUNT(*) n FROM service_requests GROUP BY status').all()));
c.close();
