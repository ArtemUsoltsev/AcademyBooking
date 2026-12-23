// Фонові правила, що спрацьовують з часом. tick() викликається щохвилини (і вручну в тестах з підміненим годинником).
import type { Db } from '../db/db.ts';
import { SYSTEM_ACTOR } from './access.ts';
import { dropStaleSessions } from './auth.ts';
import { audit, bookingEvent } from './journal.ts';
import { adminIds, notifyUsers } from './notify.ts';
import { sendRequest } from './services.ts';
import { getSettings } from './settings.ts';
import { quote } from './text.ts';
import { kyiv, nowIso } from './time.ts';

export function tick(db: Db) {
  const now = nowIso();
  const s = getSettings(db);
  const out = { sent: 0, escalated: 0, holds_expired: 0, holds_reminded: 0, respond_overdue: 0, completed: 0, change_requests_closed: 0 };

  db.tx(() => {
    // 1. Запити службам, яким настав час
    for (const r of db.all<{ id: string }>(
      `SELECT r.id FROM service_requests r JOIN bookings b ON b.id = r.booking_id
       WHERE r.status = 'planned' AND r.scheduled_send_at <= $now AND b.status = 'confirmed'`, { now })) {
      sendRequest(db, SYSTEM_ACTOR, r.id);
      out.sent++;
    }

    // 2. Служба не прийняла вчасно → ескалація адміну
    for (const r of db.all<any>(
      `SELECT r.id, r.booking_id, t.name AS type_name, b.title, b.number FROM service_requests r
       JOIN service_types t ON t.id = r.service_type_id JOIN bookings b ON b.id = r.booking_id
       WHERE r.status = 'sent' AND r.accept_due_at <= $now AND r.escalated_at IS NULL`, { now })) {
      db.update('service_requests', r.id, { escalated_at: now });
      notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
        template: 'service_not_accepted', subject: `Служба не відповіла: ${r.type_name} — ${r.title}`,
        lines: [`Служба «${r.type_name}» вчасно не прийняла запит для заходу ${quote(r.title)} (${r.number}).`, 'Зв\'яжіться зі службою або надішліть запит повторно.'],
        button: { label: 'Відкрити заявку', path: `/bookings/${r.booking_id}` }, entity: { type: 'booking', id: r.booking_id },
      });
      audit(db, SYSTEM_ACTOR, { category: 'services', action: 'escalated', entityType: 'service_request', entityId: r.id, summary: `Запит «${r.type_name}» не прийнято вчасно — повідомлено адміністратора` });
      out.escalated++;
    }

    // 3. Резерв спливає завтра — нагадати; минув — позначити «потребує перевірки» (сама система не скасовує)
    for (const b of db.all<any>(`SELECT id, title, number, hold_until FROM bookings WHERE status = 'tentative' AND needs_review = 0 AND hold_until <= $now`, { now })) {
      db.update('bookings', b.id, { needs_review: 1 });
      notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
        template: 'hold_expired', subject: `Резерв сплив: ${b.title}`,
        lines: [`Резерв заявки ${quote(b.title)} (${b.number}) сплив ${kyiv(b.hold_until).toFormat('dd.MM о HH:mm')}.`, 'Підтвердіть бронювання, продовжте резерв або скасуйте його.'],
        button: { label: 'Відкрити резерв', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
      });
      audit(db, SYSTEM_ACTOR, { category: 'booking', action: 'hold_expired', entityType: 'booking', entityId: b.id, summary: 'Резерв сплив, чекає рішення адміністратора' });
      out.holds_expired++;
    }
    const remindBefore = new Date(new Date(now).getTime() + s.hold_reminder_days_before * 86400000).toISOString();
    for (const b of db.all<any>(
      `SELECT id, title, number, hold_until FROM bookings WHERE status = 'tentative' AND needs_review = 0 AND hold_until > $now AND hold_until <= $soon
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.entity_id = bookings.id AND n.template = 'hold_expiring' AND n.created_at >= $since)`,
      { now, soon: remindBefore, since: new Date(new Date(now).getTime() - 2 * 86400000).toISOString() })) {
      notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
        template: 'hold_expiring', subject: `Резерв спливає ${kyiv(b.hold_until).toFormat('dd.MM')}: ${b.title}`,
        lines: [`Резерв заявки ${quote(b.title)} (${b.number}) спливає ${kyiv(b.hold_until).toFormat('dd.MM о HH:mm')}.`, 'Підтвердіть бронювання, продовжте резерв або скасуйте його.'],
        button: { label: 'Відкрити резерв', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
      });
      out.holds_reminded++;
    }

    // 4. Заявку не розглянуто до respond_by
    for (const b of db.all<any>(`SELECT id, title, number FROM bookings WHERE status = 'pending' AND respond_by <= $now AND respond_overdue_notified = 0`, { now })) {
      db.update('bookings', b.id, { respond_overdue_notified: 1 });
      notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
        template: 'respond_overdue', subject: `Прострочено відповідь: ${b.title}`,
        lines: [`Заявка ${quote(b.title)} (${b.number}) чекає відповіді довше обіцяного строку.`],
        button: { label: 'Переглянути заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
      });
      out.respond_overdue++;
    }

    // 5. Захід минув → проведено
    for (const b of db.all<{ id: string; last_end: string }>(
      `SELECT b.id, MAX(s.end_at) AS last_end FROM bookings b JOIN booking_slots s ON s.booking_id = b.id
       WHERE b.status = 'confirmed' GROUP BY b.id HAVING MAX(s.end_at) <= $now`, { now })) {
      db.update('bookings', b.id, { status: 'completed', updated_at: now });
      bookingEvent(db, SYSTEM_ACTOR, b.id, 'completed', { at: b.last_end });
      out.completed++;
    }

    // 6. Запит на зміну до заходу, який уже закрито, — знімається
    for (const cr of db.all<{ id: string; booking_id: string }>(
      `SELECT cr.id, cr.booking_id FROM change_requests cr JOIN bookings b ON b.id = cr.booking_id WHERE cr.status = 'pending' AND b.status NOT IN ('confirmed','tentative')`)) {
      db.update('change_requests', cr.id, { status: 'rejected', decided_at: now, decision_note: 'Захід уже відбувся або заявку закрито' });
      out.change_requests_closed++;
    }

    // 7. Сесії, що минули
    dropStaleSessions(db);
  });
  return out;
}
