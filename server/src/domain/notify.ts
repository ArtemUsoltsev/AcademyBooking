// Сповіщення: стрічка в інтерфейсі + «Скринька демо» + (за потреби) справжній лист у черзі.
// Таблиця подій і одержувачів — docs/11-lifecycle.md, розділ 8.
import { newId, type Db } from '../db/db.ts';
import { activeDelegation, type Actor } from './access.ts';
import { nowIso } from './time.ts';

export interface Message {
  template: string;
  subject: string;
  lines: string[];
  button?: { label: string; path: string; kind?: 'app' | 'invite' | 'provider' };
  entity?: { type: string; id: string };
}

/** Чи надсилати справжні листи (перемикач демо-стенду). */
export const realMailEnabled = (db: Db) => db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'real_mail'")?.value === '1';

const PEOPLE_SESSIONS = ['invite', 'email_link', 'dev'];

/**
 * Чи може ця дія викликати справжній лист. Стенд відкритий, тож текст від гостя (заявка, коментар з табло) не має йти
 * на робочі пошти: листи — лише за дією учасника, що увійшов за особистим посиланням. Фонові правила надсилають,
 * якщо останнім заявку змінював учасник, а не гість; повідомлення без заявки (запрошення на стенд) — завжди.
 */
export function mayMail(db: Db, by: Actor, entity?: Message['entity']) {
  if (by.via !== 'system') return PEOPLE_SESSIONS.includes(by.sessionVia ?? '');
  if (!entity) return true;
  const booking = entity.type === 'booking' ? entity.id
    : entity.type === 'service_request' ? db.get<{ b: string }>('SELECT booking_id AS b FROM service_requests WHERE id = $id', { id: entity.id })?.b : null;
  if (!booking) return false;
  const last = db.get<{ kind: string }>(
    `SELECT u.kind FROM audit a JOIN users u ON u.id = a.actor_id
     WHERE (a.entity_type = 'booking' AND a.entity_id = $b)
        OR (a.entity_type = 'service_request' AND a.entity_id IN (SELECT id FROM service_requests WHERE booking_id = $b))
     ORDER BY a.at DESC, a.id DESC LIMIT 1`, { b: booking });
  return last?.kind === 'participant';
}

/** `by` — хто спричинив сповіщення: від цього залежить, чи піде справжній лист. У стрічку й «Скриньку демо» воно потрапляє завжди. */
export function notifyUsers(db: Db, by: Actor, userIds: Iterable<string>, m: Message) {
  const real = realMailEnabled(db) && mayMail(db, by, m.entity);
  const seen = new Set<string>();
  for (const uid of userIds) {
    if (!uid || seen.has(uid) || uid === 'system') continue;
    seen.add(uid);
    const u = db.get<{ email: string; kind: string; is_active: number }>('SELECT email, kind, is_active FROM users WHERE id = $id', { id: uid });
    if (!u || !u.is_active) continue;
    const queued = real && u.kind === 'participant' && !!u.email;
    db.insert('notifications', {
      id: newId(),
      user_id: uid,
      to_email: u.email,
      template: m.template,
      subject: m.subject,
      body_text: m.lines.join('\n'),
      link_path: m.button?.path ?? null,
      link_kind: m.button?.kind ?? 'app',
      button_label: m.button?.label ?? null,
      entity_type: m.entity?.type ?? null,
      entity_id: m.entity?.id ?? null,
      created_at: nowIso(),
      mail_status: queued ? 'queued' : 'none',
      mail_next_at: queued ? nowIso() : null,
    });
  }
}

/** Адміністратори і заступники з чинним делегуванням. */
export function adminIds(db: Db): string[] {
  const admins = db.all<{ user_id: string }>(
    `SELECT ur.user_id FROM user_roles ur JOIN users u ON u.id = ur.user_id WHERE ur.role = 'admin' AND u.is_active = 1`,
  ).map((r) => r.user_id);
  const deputies = db.all<{ user_id: string }>(
    `SELECT ur.user_id FROM user_roles ur JOIN users u ON u.id = ur.user_id WHERE ur.role = 'admin_deputy' AND u.is_active = 1`,
  ).map((r) => r.user_id).filter((id) => activeDelegation(db, id));
  return [...admins, ...deputies];
}

/** Виконавці служби за кодом (tech, catering…). */
export function providerIds(db: Db, serviceCode: string): string[] {
  return db.all<{ id: string; service_type_codes_json: string }>(
    `SELECT u.id, u.service_type_codes_json FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.role = 'provider' WHERE u.is_active = 1`,
  ).filter((u) => (JSON.parse(u.service_type_codes_json) as string[]).includes(serviceCode)).map((u) => u.id);
}

/** Замовник: автор заявки і відповідальна особа, якщо вона користувач системи. */
export function customerIds(db: Db, bookingId: string): string[] {
  const b = db.get<{ created_by: string; responsible_user_id: string }>('SELECT created_by, responsible_user_id FROM bookings WHERE id = $id', { id: bookingId });
  return b ? [b.created_by, b.responsible_user_id].filter(Boolean) : [];
}
