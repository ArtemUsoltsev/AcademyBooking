// EXPLAIN QUERY PLAN для головних запитів на копії бази (лише читання).
// Запуск: node --no-warnings deploy-explain.mjs <копія.sqlite>
import { DatabaseSync } from 'node:sqlite';
const c = new DatabaseSync(process.argv[2], { readOnly: true });
const Q = {
  'календар (views.calendar)': `SELECT s.*, b.status FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE s.blocked_from < '2027-01-01' AND s.blocked_to > '2026-12-01' AND b.status IN ('pending','tentative','confirmed','completed') ORDER BY s.start_at`,
  'перевірка зайнятості (rules.existingSlots)': `SELECT s.* FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE s.blocked_from < '2026-12-24T12:00' AND s.blocked_to > '2026-12-24T08:00' AND b.status IN ('pending','tentative','confirmed') AND s.room_id IN ('a','b','c') AND ('x' IS NULL OR b.id <> 'x')`,
  'список заявок (queryBookings), рахунок': `SELECT COUNT(*) n FROM (SELECT b.*, (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id) AS fs FROM bookings b) b WHERE (b.submitted_at IS NOT NULL OR b.status NOT IN ('draft','cancelled') OR b.created_by = 'me')`,
  'список заявок (queryBookings), сторінка': `SELECT b.* FROM (SELECT b.*, (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id) AS fs FROM bookings b) b WHERE (b.submitted_at IS NOT NULL OR b.status NOT IN ('draft','cancelled') OR b.created_by = 'me') ORDER BY fs DESC LIMIT 100 OFFSET 0`,
  'сьогодні: заходи дня (queryBookings from/to)': `SELECT b.* FROM (SELECT b.*, (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id AND s.end_at > '2026-12-23' AND s.start_at < '2026-12-24') AS fs FROM bookings b) b WHERE fs IS NOT NULL AND b.status IN ('confirmed','tentative') ORDER BY fs IS NULL, fs LIMIT 200`,
  'звіт: заявки періоду (stats.periodBookings)': `SELECT b.id FROM bookings b JOIN companies c ON c.id = b.company_id LEFT JOIN users u ON u.id = b.created_by WHERE b.status <> 'draft' AND (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id) >= '2026-12-01' AND (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id) < '2027-01-01' ORDER BY 1`,
  'звіт: усі слоти (stats.dashboard)': `SELECT s.*, b.status FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE b.status <> 'draft'`,
  'звіт: події за видом (stats.dashboard)': `SELECT * FROM booking_events WHERE kind = 'cancelled'`,
  'звіт: усі запити службам (stats.dashboard)': `SELECT r.*, t.name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id`,
  'журнал (listAudit) рахунок за період': `SELECT COUNT(*) n FROM audit a WHERE (0 = 0 OR a.category NOT IN ('demo','access')) AND (NULL IS NULL OR a.entity_type = NULL) AND ('2026-12-01' IS NULL OR a.at >= '2026-12-01')`,
  'журнал (listAudit) сторінка': `SELECT a.* FROM audit a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.at DESC, a.id DESC LIMIT 100 OFFSET 0`,
  'історія заявки (bookingDetail)': `SELECT a.* FROM audit a WHERE (a.entity_type = 'booking' AND a.entity_id = 'x') OR (a.entity_type = 'service_request' AND a.entity_id IN (SELECT id FROM service_requests WHERE booking_id = 'x')) ORDER BY a.at DESC, a.id DESC`,
  'нагадування про резерв (jobs.tick)': `SELECT id FROM bookings WHERE status = 'tentative' AND needs_review = 0 AND hold_until > 'a' AND hold_until <= 'b' AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.entity_id = bookings.id AND n.template = 'hold_expiring' AND n.created_at >= 'c')`,
  'проведені заходи (jobs.tick)': `SELECT b.id, MAX(s.end_at) FROM bookings b JOIN booking_slots s ON s.booking_id = b.id WHERE b.status = 'confirmed' GROUP BY b.id HAVING MAX(s.end_at) <= 'now'`,
  'ескалації (jobs.tick)': `SELECT r.id FROM service_requests r JOIN service_types t ON t.id = r.service_type_id JOIN bookings b ON b.id = r.booking_id WHERE r.status = 'sent' AND r.accept_due_at <= 'now' AND r.escalated_at IS NULL`,
  'сесія за cookie (actorFromSession)': `SELECT * FROM sessions WHERE token_hash = 'h'`,
  'прибирання сесій (jobs.tick)': `DELETE FROM sessions WHERE expires_at <= 'n' OR (via = 'guest' AND COALESCE(last_seen_at, created_at) <= 'w')`,
  'черга листів (mail.drain)': `SELECT * FROM notifications WHERE mail_status = 'queued' AND mail_next_at <= 'now' ORDER BY created_at LIMIT 20`,
  'надіслано сьогодні (mail.drain)': `SELECT COUNT(*) n FROM notifications WHERE mail_status = 'sent' AND mail_sent_at >= 'd'`,
  'стрічка (listNotifications)': `SELECT * FROM notifications WHERE user_id = 'u' AND (0 = 0 OR read_at IS NULL) ORDER BY created_at DESC LIMIT 50`,
  'скринька демо (listOutbox, адміністратор стенду)': `SELECT n.* FROM notifications n LEFT JOIN users u ON u.id = n.user_id WHERE 1 = 1 AND (1 = 1 OR n.user_id = 'me') ORDER BY n.created_at DESC LIMIT 50`,
  'завдання служб (listTasks)': `SELECT r.*, t.code FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE 1=1 ORDER BY r.sent_at`,
  'номер заявки (nextNumber)': `SELECT number FROM bookings WHERE number LIKE 'AB-2026-%' ORDER BY number DESC LIMIT 1`,
  'чи слати лист (notify.mayMail)': `SELECT u.kind FROM audit a JOIN users u ON u.id = a.actor_id WHERE (a.entity_type = 'booking' AND a.entity_id = 'b') OR (a.entity_type = 'service_request' AND a.entity_id IN (SELECT id FROM service_requests WHERE booking_id = 'b')) ORDER BY a.at DESC, a.id DESC LIMIT 1`,
  'перехоплення (stats.dashboard, на кожен скасований слот)': `SELECT b2.id FROM booking_slots s2 JOIN bookings b2 ON b2.id = s2.booking_id JOIN companies c ON c.id = b2.company_id WHERE s2.room_id = 'r' AND s2.start_at < 'e' AND s2.end_at > 's' AND b2.company_id <> 'c' AND b2.created_at >= 'x' AND b2.created_at <= 'y' AND b2.status IN ('pending','tentative','confirmed','completed') LIMIT 1`,
};
for (const [name, sql] of Object.entries(Q)) {
  const plan = c.prepare('EXPLAIN QUERY PLAN ' + sql).all().map((r) => r.detail);
  const scan = plan.filter((d) => /^SCAN /.test(d) && !/USING (COVERING )?INDEX/.test(d));
  console.log(`\n${name}${scan.length ? '   <-- повний перебір: ' + scan.join('; ') : ''}`);
  for (const d of plan) console.log('   ' + d);
}
console.log('\nІндекси:', c.prepare("SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").all().map((r) => `${r.tbl_name}.${r.name}`).join(', '));
c.close();
