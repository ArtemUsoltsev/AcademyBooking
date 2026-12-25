// Фонові правила, що спрацьовують з часом. tick() викликається щохвилини (і вручну в тестах з підміненим годинником).
// Кожен рядок — окрема транзакція: один зіпсований запис не зупиняє решту правил.
import type { Db } from '../db/db.ts';
import { SYSTEM_ACTOR } from './access.ts';
import { dropStaleSessions } from './auth.ts';
import { audit, bookingEvent } from './journal.ts';
import { adminIds, customerIds, notifyUsers } from './notify.ts';
import { cancelAllForBooking, sendRequest } from './services.ts';
import { getSettings } from './settings.ts';
import { quote } from './text.ts';
import { addMinutes, atKyiv, kyiv, kyivDate, nowIso, WorkCalendar } from './time.ts';

export const PAST_PENDING_REASON = 'Час заходу минув, а заявку не встигли розглянути. Подайте нову заявку на іншу дату';

export function tick(db: Db) {
  const now = nowIso();
  const s = getSettings(db);
  const out = {
    sent: 0, escalated: 0, holds_expired: 0, holds_reminded: 0, respond_overdue: 0, completed: 0, change_requests_closed: 0,
    past_closed: 0, not_done_reminded: 0, not_ready_reminded: 0, change_deadline_reminded: 0, delegations_reminded: 0, cleaned: 0, failed: 0,
  };
  const each = <T>(rule: string, rows: () => T[], fn: (row: T) => void) => {
    let list: T[] = [];
    try { list = rows(); } catch (e) { out.failed++; console.error(`Фонове правило «${rule}»:`, e); }
    for (const row of list) {
      try { db.tx(() => fn(row)); } catch (e) { out.failed++; console.error(`Фонове правило «${rule}», запис ${(row as any)?.id ?? ''}:`, e); }
    }
  };
  const openBooking = (b: { id: string }) => ({ button: { label: 'Відкрити заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id } });

  // 1. Захід минув → проведено. Спершу це: після простою сервера службам не треба надсилати запити на вчорашнє
  each('проведені заходи', () => db.all<{ id: string; last_end: string }>(
    `SELECT b.id, MAX(s.end_at) AS last_end FROM bookings b JOIN booking_slots s ON s.booking_id = b.id
     WHERE b.status = 'confirmed' GROUP BY b.id HAVING MAX(s.end_at) <= $now`, { now }), (b) => {
    db.update('bookings', b.id, { status: 'completed', updated_at: now });
    bookingEvent(db, SYSTEM_ACTOR, b.id, 'completed', { at: b.last_end });
    for (const r of db.all<{ id: string; name: string }>(`SELECT r.id, t.name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b AND r.status = 'planned'`, { b: b.id })) {
      db.update('service_requests', r.id, { status: 'cancelled', cancelled_at: now });
      audit(db, SYSTEM_ACTOR, { category: 'services', action: 'cancelled', entityType: 'service_request', entityId: r.id, summary: `Запит «${r.name}» не надіслано: захід уже минув` });
    }
    out.completed++;
  });

  // 2. Заявку чи резерв не вирішили до самого заходу → закрито: інакше вони тримали б чергу вічно [П-50]
  each('минулі заявки', () => db.all<{ id: string; status: string; title: string; number: string; created_by: string; responsible_user_id: string | null; last_end: string }>(
    `SELECT b.id, b.status, b.title, b.number, b.created_by, b.responsible_user_id, MAX(s.end_at) AS last_end, MIN(s.start_at) AS first_start
     FROM bookings b JOIN booking_slots s ON s.booking_id = b.id
     WHERE b.status IN ('pending','tentative') GROUP BY b.id HAVING (b.status = 'pending' AND MIN(s.start_at) <= $now) OR MAX(s.end_at) <= $now`, { now }), (b) => {
    const why = b.status === 'pending' ? PAST_PENDING_REASON : 'Резерв не погодили до кінця заходу';
    db.update('bookings', b.id, { status: 'rejected', needs_review: 0, reject_reason: why, updated_at: now });
    cancelAllForBooking(db, SYSTEM_ACTOR, b.id, why);
    bookingEvent(db, SYSTEM_ACTOR, b.id, 'rejected', { payload: { past: true } });
    audit(db, SYSTEM_ACTOR, { category: 'booking', action: 'expired', entityType: 'booking', entityId: b.id, summary: `Закрито автоматично: ${why.charAt(0).toLowerCase()}${why.slice(1)}` });
    notifyUsers(db, SYSTEM_ACTOR, [...customerIds(db, b.id), ...adminIds(db)], {
      template: 'booking_expired', subject: `Заявку закрито без рішення: ${b.title}`,
      lines: [`Заявка ${quote(b.title)} (${b.number}).`, `${why}.`], ...openBooking(b),
    });
    out.past_closed++;
  });

  // 3. Запити службам, яким настав час
  each('відправка запитів', () => db.all<{ id: string }>(
    `SELECT r.id FROM service_requests r JOIN bookings b ON b.id = r.booking_id
     WHERE r.status = 'planned' AND r.scheduled_send_at <= $now AND b.status = 'confirmed'`, { now }), (r) => {
    sendRequest(db, SYSTEM_ACTOR, r.id);
    out.sent++;
  });

  // 4. Служба чи постачальник не відповіли вчасно → сигнал адміністратору
  each('немає відповіді', () => db.all<any>(
    `SELECT r.id, r.booking_id, r.channel, t.name AS type_name, b.title, b.number, sp.name AS supplier, sp.phone AS supplier_phone FROM service_requests r
     JOIN service_types t ON t.id = r.service_type_id JOIN bookings b ON b.id = r.booking_id LEFT JOIN suppliers sp ON sp.id = r.supplier_id
     WHERE r.status = 'sent' AND r.accept_due_at <= $now AND r.escalated_at IS NULL AND b.status IN ('confirmed','tentative')`, { now }), (r) => {
    db.update('service_requests', r.id, { escalated_at: now });
    const sup = r.channel === 'supplier' && r.supplier;
    notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
      template: sup ? 'supplier_not_confirmed' : 'service_not_accepted',
      subject: sup ? `Постачальник не підтвердив: ${r.type_name} — ${r.title}` : `Служба не відповіла: ${r.type_name} — ${r.title}`,
      lines: sup
        ? [`Постачальник ${quote(sup)} ще не підтвердив замовлення для заходу ${quote(r.title)} (${r.number}).`, `Зв'яжіться з ним${r.supplier_phone ? `: ${r.supplier_phone}` : ''}. Коли він підтвердить, позначте запит прийнятим.`]
        : [`Служба «${r.type_name}» вчасно не прийняла запит для заходу ${quote(r.title)} (${r.number}).`, 'Зв\'яжіться зі службою або нагадайте їй із картки заявки.'],
      button: { label: 'Відкрити заявку', path: `/bookings/${r.booking_id}` }, entity: { type: 'booking', id: r.booking_id },
    });
    audit(db, SYSTEM_ACTOR, { category: 'services', action: 'escalated', entityType: 'service_request', entityId: r.id, summary: `Запит «${r.type_name}» не прийнято вчасно — повідомлено адміністратора` });
    out.escalated++;
  });

  // 5. Захід минув, а запит не закрито: служба прийняла і мовчить → один сигнал адміністратору [П-47]
  const overdue = addMinutes(now, -s.done_reminder_hours * 60);
  each('не позначено виконаним', () => db.all<{ id: string; title: string; number: string; names: string }>(
    `SELECT b.id, b.title, b.number, GROUP_CONCAT(t.name, ', ') AS names FROM service_requests r JOIN bookings b ON b.id = r.booking_id JOIN service_types t ON t.id = r.service_type_id
     WHERE b.status = 'completed' AND r.status IN ('sent','accepted','problem') AND r.done_escalated_at IS NULL
       AND (SELECT MAX(s.end_at) FROM booking_slots s WHERE s.booking_id = b.id) <= $t GROUP BY b.id`, { t: overdue }), (b) => {
    db.run(`UPDATE service_requests SET done_escalated_at = $now WHERE booking_id = $b AND status IN ('sent','accepted','problem') AND done_escalated_at IS NULL`, { now, b: b.id });
    notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
      template: 'service_not_done', subject: `Служби не позначили виконання: ${b.title}`,
      lines: [`Захід ${quote(b.title)} (${b.number}) завершився, а запити не закрито: ${b.names}.`, 'З\'ясуйте, чи все зроблено, і закрийте запити.'], ...openBooking(b),
    });
    out.not_done_reminded++;
  });

  // 5а. Напередодні: чи всі служби готові. Одним сигналом, поки ще є час додзвонитися [П-55]
  each('готовність напередодні', () => db.all<{ id: string; title: string; number: string; start: string }>(
    `SELECT b.id, b.title, b.number, MIN(s.start_at) AS start FROM bookings b JOIN booking_slots s ON s.booking_id = b.id
     WHERE b.status = 'confirmed' AND b.ready_checked_at IS NULL GROUP BY b.id HAVING MIN(s.start_at) > $now AND MIN(s.start_at) <= $soon`,
    { now, soon: addMinutes(now, s.ready_check_hours * 60) }), (b) => {
    db.update('bookings', b.id, { ready_checked_at: now });
    const open = db.all<{ name: string; status: string }>(`SELECT t.name, r.status FROM service_requests r JOIN service_types t ON t.id = r.service_type_id
      WHERE r.booking_id = $b AND r.status IN ('sent','problem') ORDER BY t.name`, { b: b.id });
    if (!open.length) return;
    notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
      template: 'service_not_ready', subject: `Не все готово: ${b.title}, ${kyiv(b.start).toFormat('dd.MM о HH:mm')}`,
      lines: [`Захід ${quote(b.title)} (${b.number}) починається ${kyiv(b.start).toFormat('dd.MM о HH:mm')}.`,
        ...open.map((r) => `${r.name}: ${r.status === 'problem' ? 'повідомили про проблему' : 'запит не прийнято'}.`), 'Зв\'яжіться зі службою, поки є час.'],
      ...openBooking(b),
    });
    out.not_ready_reminded++;
  });

  // 6. Резерв минув — «потребує перевірки» (сама система бронювання не знімає); спливає завтра — нагадати
  each('резерв сплив', () => db.all<any>(`SELECT id, title, number, hold_until FROM bookings WHERE status = 'tentative' AND needs_review = 0 AND hold_until <= $now`, { now }), (b) => {
    db.update('bookings', b.id, { needs_review: 1 });
    notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
      template: 'hold_expired', subject: `Резерв сплив: ${b.title}`,
      lines: [`Резерв заявки ${quote(b.title)} (${b.number}) сплив ${kyiv(b.hold_until).toFormat('dd.MM о HH:mm')}.`, 'Погодьте заявку, продовжте резерв або скасуйте його.'],
      button: { label: 'Відкрити резерв', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
    });
    audit(db, SYSTEM_ACTOR, { category: 'booking', action: 'hold_expired', entityType: 'booking', entityId: b.id, summary: 'Резерв сплив, чекає рішення адміністратора' });
    out.holds_expired++;
  });
  // рішення досі немає — нагадуємо щоробочого дня зранку: резерв тримає зал
  const cal = new WorkCalendar(db);
  const morning = atKyiv(kyivDate(now), '09:00');
  if (cal.isWorkingDay(kyivDate(now)) && now >= morning) each('резерв чекає рішення', () => db.all<any>(
    `SELECT id, title, number, hold_until FROM bookings WHERE status = 'tentative' AND needs_review = 1 AND hold_until < $day
     AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.entity_id = bookings.id AND n.template = 'hold_expired' AND n.created_at >= $day)`, { day: morning }), (b) => {
    notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
      template: 'hold_expired', subject: `Резерв досі чекає рішення: ${b.title}`,
      lines: [`Резерв заявки ${quote(b.title)} (${b.number}) сплив ${kyiv(b.hold_until).toFormat('dd.MM о HH:mm')}, а зал ще зайнято.`, 'Погодьте заявку, продовжте резерв або скасуйте його.'],
      button: { label: 'Відкрити резерв', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
    });
  });
  each('резерв спливає', () => db.all<any>(
    `SELECT id, title, number, hold_until FROM bookings WHERE status = 'tentative' AND needs_review = 0 AND hold_until > $now AND hold_until <= $soon
     AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.entity_id = bookings.id AND n.template = 'hold_expiring' AND n.created_at >= $since)`,
    { now, soon: atKyiv(cal.shiftWorkingDays(kyivDate(now), s.hold_reminder_days_before), '23:59'), since: addMinutes(now, -5 * 1440) }), (b) => {
    notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
      template: 'hold_expiring', subject: `Резерв спливає ${kyiv(b.hold_until).toFormat('dd.MM')}: ${b.title}`,
      lines: [`Резерв заявки ${quote(b.title)} (${b.number}) спливає ${kyiv(b.hold_until).toFormat('dd.MM о HH:mm')}.`, 'Погодьте заявку, продовжте резерв або скасуйте його.'],
      button: { label: 'Відкрити резерв', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
    });
    out.holds_reminded++;
  });

  // 7. Заявку не розглянуто до respond_by
  each('прострочена відповідь', () => db.all<any>(`SELECT id, title, number FROM bookings WHERE status = 'pending' AND respond_by <= $now AND respond_overdue_notified = 0 AND (question_at IS NULL OR answered_at IS NOT NULL)`, { now }), (b) => {
    db.update('bookings', b.id, { respond_overdue_notified: 1 });
    notifyUsers(db, SYSTEM_ACTOR, adminIds(db), {
      template: 'respond_overdue', subject: `Прострочено відповідь: ${b.title}`,
      lines: [`Заявка ${quote(b.title)} (${b.number}) чекає відповіді довше обіцяного строку.`],
      button: { label: 'Переглянути заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
    });
    out.respond_overdue++;
  });

  // 8. За добу до строку, після якого послуги вже не змінити, — нагадати замовнику (раз на заявку)
  each('строк змін', () => db.all<any>(
    `SELECT b.id, b.title, b.number, b.created_by, b.responsible_user_id, MIN(r.change_deadline) AS deadline FROM bookings b JOIN service_requests r ON r.booking_id = b.id
     WHERE b.status = 'confirmed' AND b.change_reminded_at IS NULL AND r.status NOT IN ('cancelled','done') AND r.change_deadline > $now AND r.change_deadline <= $soon GROUP BY b.id`,
    { now, soon: addMinutes(now, 1440) }), (b) => {
    db.update('bookings', b.id, { change_reminded_at: now });
    notifyUsers(db, SYSTEM_ACTOR, customerIds(db, b.id), {
      template: 'change_deadline', subject: `Останній день для змін у послугах: ${b.title}`,
      lines: [`Послуги для заходу ${quote(b.title)} (${b.number}) можна змінити до ${kyiv(b.deadline).toFormat('dd.MM о HH:mm')}.`, 'Перевірте кількість людей, харчування й техніку. Якщо щось змінилося, надішліть запит на зміну.'], ...openBooking(b),
    });
    out.change_deadline_reminded++;
  });

  // 9. Запит на зміну до заходу, який уже закрито, — знімається
  each('запити на зміну', () => db.all<{ id: string }>(
    `SELECT cr.id FROM change_requests cr JOIN bookings b ON b.id = cr.booking_id WHERE cr.status = 'pending' AND b.status NOT IN ('confirmed','tentative')`), (cr) => {
    db.update('change_requests', cr.id, { status: 'rejected', decided_at: now, decision_note: 'Захід уже відбувся або заявку закрито' });
    out.change_requests_closed++;
  });

  // 10. Доручення почало діяти або закінчується завтра — нагадати обом, раз на кожну подію
  each('доручення', () => db.all<any>(
    `SELECT d.*, f.full_name AS from_name, t.full_name AS to_name,
        CASE WHEN d.valid_from <= $now THEN 'ends' ELSE 'starts' END AS edge
     FROM delegations d JOIN users f ON f.id = d.from_user_id JOIN users t ON t.id = d.to_user_id
     WHERE d.revoked_at IS NULL AND ((d.valid_from > $now AND d.valid_from <= $soon AND d.created_at < $early) OR (d.valid_from <= $now AND d.valid_to > $now AND d.valid_to <= $soon AND d.created_at < $early))
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.entity_id = d.id AND n.template = 'delegation_' || CASE WHEN d.valid_from <= $now THEN 'ends' ELSE 'starts' END)`,
    { now, soon: addMinutes(now, 1440), early: addMinutes(now, -1440) }), (d) => {
    const when = kyiv(d.edge === 'ends' ? d.valid_to : d.valid_from).toFormat('dd.MM о HH:mm');
    notifyUsers(db, SYSTEM_ACTOR, [d.from_user_id, d.to_user_id], {
      template: `delegation_${d.edge}`, subject: d.edge === 'ends' ? `Доручення закінчується ${when}` : `Доручення починає діяти ${when}`,
      lines: [`${d.from_name} доручає права адміністратора: ${d.to_name}, ${d.edge === 'ends' ? 'діють до' : 'діють з'} ${when}.`],
      button: { label: 'Відкрити «Сьогодні»', path: '/today' }, entity: { type: 'delegation', id: d.id },
    });
    out.delegations_reminded++;
  });

  // 11. Сесії, що минули, і дані, строк зберігання яких вийшов
  each('прибирання', () => [{}], () => {
    dropStaleSessions(db);
    out.cleaned = dropOldData(db, s, now);
  });
  return out;
}

/** Строки зберігання [П-52]: сповіщення й журнал видаляються, у давно закритих заявках лишається статистика без контактів. 0 — не видаляти. */
export function dropOldData(db: Db, s: Pick<ReturnType<typeof getSettings>, 'keep_notifications_days' | 'keep_audit_days' | 'keep_personal_days'>, now = nowIso()) {
  const before = (days: number) => addMinutes(now, -days * 1440);
  let n = 0;
  if (s.keep_notifications_days) n += Number(db.run(`DELETE FROM notifications WHERE created_at < $t AND mail_status <> 'queued'`, { t: before(s.keep_notifications_days) }).changes);
  if (s.keep_audit_days) n += Number(db.run('DELETE FROM audit WHERE at < $t', { t: before(s.keep_audit_days) }).changes);
  if (s.keep_personal_days) {
    const t = before(s.keep_personal_days);
    const old = `SELECT b.id FROM bookings b WHERE b.status IN ('completed','cancelled','rejected') AND COALESCE((SELECT MAX(end_at) FROM booking_slots x WHERE x.booking_id = b.id), b.created_at) < $t`;
    n += Number(db.run(`UPDATE bookings SET responsible_name = 'Дані видалено', responsible_email = NULL, responsible_phone = NULL, dietary_notes = NULL, notes = NULL, question = NULL, answer = NULL
      WHERE id IN (${old}) AND responsible_name <> 'Дані видалено'`, { t }).changes);
    db.run(`UPDATE service_requests SET payload_json = json_remove(payload_json, '$.responsible', '$.dietary_notes', '$.notes') WHERE json_type(payload_json, '$.responsible') IS NOT NULL AND booking_id IN (${old})`, { t });
    db.run(`DELETE FROM change_requests WHERE booking_id IN (${old})`, { t });
  }
  return n;
}
