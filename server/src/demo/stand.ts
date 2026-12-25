// Демо-стенд (docs/30-demo-stand.md): учасники з ролями, особисті посилання, очищення з резервною копією,
// перемикач справжніх листів. Імена й адреси колег живуть лише в базі на сервері або в people.json поза репозиторієм.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { json, newId, type Db } from '../db/db.ts';
import { ROLE_LABELS, ROLES, SYSTEM_ACTOR, type Actor, type Role } from '../domain/access.ts';
import { roleInText } from '../domain/text.ts';
import { createAccessLink, revokeAccess } from '../domain/auth.ts';
import { rememberContact } from '../domain/privacy.ts';
import { ApiError, notFound } from '../domain/errors.ts';
import { audit } from '../domain/journal.ts';
import { notifyUsers } from '../domain/notify.ts';
import { kyiv, nowIso } from '../domain/time.ts';
import { generateDemoData } from './generate.ts';
import { seedReference } from './reference.ts';

export type ResetMode = 'regenerate' | 'keep_participants' | 'full';
export const RESET_CONFIRM = 'ОЧИСТИТИ';

const OPERATIONAL = ['private_contacts', 'notifications', 'booking_events', 'audit', 'service_requests', 'change_requests', 'booking_slots', 'bookings', 'issue_reports', 'delegations'];
const REFERENCE = ['event_formats', 'suppliers', 'catering_zones', 'approval_rules', 'equipment_items', 'equipment_types', 'service_items', 'service_types', 'cancellation_reasons', 'room_layouts', 'room_relations', 'rooms', 'settings', 'work_calendar'];

export const isEmpty = (db: Db) => !db.get('SELECT 1 FROM rooms LIMIT 1');

/** Перший запуск: довідники + демо-дані. */
export function initStand(db: Db, opts: { demoData?: boolean; seed?: number; now?: string } = {}) {
  db.raw.exec('PRAGMA foreign_keys = OFF');
  try {
    db.tx(() => {
      seedReference(db);
      db.run(`INSERT INTO meta(key, value) VALUES ('real_mail', '0') ON CONFLICT(key) DO NOTHING`);
      db.run(`INSERT INTO meta(key, value) VALUES ('generated_at', $v) ON CONFLICT(key) DO UPDATE SET value = $v`, { v: nowIso() });
    });
  } finally {
    db.raw.exec('PRAGMA foreign_keys = ON');
  }
  if (opts.demoData !== false) return db.tx(() => generateDemoData(db, { seed: opts.seed, now: opts.now }));
  return null;
}

export function backup(db: Db, dir: string) {
  mkdirSync(dir, { recursive: true });
  const stamp = kyiv(nowIso()).toFormat('yyyyMMdd-HHmmss');
  let file = join(dir, `academybooking-${stamp}.sqlite`);
  for (let i = 2; existsSync(file); i++) file = join(dir, `academybooking-${stamp}-${i}.sqlite`);
  db.raw.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

export function listBackups(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.sqlite')).sort().reverse()
    .map((f) => ({ file: f, size_bytes: statSync(join(dir, f)).size, created_at: statSync(join(dir, f)).mtime.toISOString() }));
}

/**
 * Очищення стенду (рішення власника 2026-12-21). Перед будь-яким очищенням — резервна копія бази.
 * regenerate — нові демо-дані, учасники й посилання лишаються; keep_participants — порожній стенд з довідниками, учасники лишаються;
 * full — порожній стенд, без учасників.
 */
export function resetStand(db: Db, mode: ResetMode, backupDir: string, actor?: Actor) {
  const file = backup(db, backupDir);
  db.raw.exec('PRAGMA foreign_keys = OFF');
  try {
    db.tx(() => {
      for (const t of OPERATIONAL) db.run(`DELETE FROM ${t}`);
      for (const t of REFERENCE) db.run(`DELETE FROM ${t}`);
      db.run(`DELETE FROM companies`);
      db.run(`DELETE FROM sessions WHERE via = 'email_link' OR user_id IN (SELECT id FROM users WHERE kind <> 'participant')`);
      db.run(`DELETE FROM access_links WHERE purpose = 'provider' OR user_id IN (SELECT id FROM users WHERE kind <> 'participant')`);
      db.run(`DELETE FROM user_roles WHERE user_id IN (SELECT id FROM users WHERE kind <> 'participant')`);
      db.run(`DELETE FROM users WHERE kind <> 'participant'`);
      if (mode === 'full') {
        db.run('DELETE FROM sessions'); db.run('DELETE FROM access_links'); db.run('DELETE FROM user_roles'); db.run('DELETE FROM users');
      }
      seedReference(db);
      db.seedFormats();
      db.run(`UPDATE users SET company_id = NULL WHERE company_id IS NOT NULL AND company_id NOT IN (SELECT id FROM companies)`);
      db.run(`INSERT INTO meta(key, value) VALUES ('generated_at', $v) ON CONFLICT(key) DO UPDATE SET value = $v`, { v: nowIso() });
    });
  } finally {
    db.raw.exec('PRAGMA foreign_keys = ON');
  }
  const generated = mode === 'regenerate' ? db.tx(() => generateDemoData(db)) : null;
  const labels = { regenerate: 'Демо-дані згенеровано заново', keep_participants: 'Стенд очищено, учасники збережені', full: 'Стенд очищено повністю' };
  // після повного очищення людини, що його запустила, в базі вже немає: запис лишаємо від імені системи
  if (actor) audit(db, mode === 'full' ? SYSTEM_ACTOR : actor, { category: 'demo', action: 'reset', entityType: 'stand', summary: `${labels[mode]}. Резервна копія: ${file.split(/[\\/]/).pop()}` });
  return { backup: file.split(/[\\/]/).pop(), generated };
}

// ---------- Учасники ----------
export interface ParticipantInput { full_name: string; email: string; roles: Role[]; company_id?: string | null; service_type_codes?: string[]; position?: string | null; is_active?: boolean }

function checkRoles(roles: Role[]) {
  if (!roles.length) return;
  const bad = roles.filter((r) => !ROLES.includes(r));
  if (bad.length) throw new ApiError(400, 'bad_role', `Невідомі ролі: ${bad.join(', ')}`);
}

export function listParticipants(db: Db) {
  return db.all<any>(`SELECT u.*, c.short_name AS company_name,
      (SELECT MAX(last_used_at) FROM access_links l WHERE l.user_id = u.id AND l.purpose = 'invite') AS last_login_at,
      (SELECT created_at FROM access_links l WHERE l.user_id = u.id AND l.purpose = 'invite' AND l.revoked_at IS NULL ORDER BY created_at DESC LIMIT 1) AS invite_created_at
    FROM users u LEFT JOIN companies c ON c.id = u.company_id WHERE u.kind = 'participant' ORDER BY u.full_name`)
    .map((u) => ({
      id: u.id, full_name: u.full_name, email: u.email, position: u.position, company_id: u.company_id, company_name: u.company_name,
      roles: db.all<{ role: Role }>('SELECT role FROM user_roles WHERE user_id = $u ORDER BY role', { u: u.id }).map((r) => r.role),
      service_type_codes: JSON.parse(u.service_type_codes_json), is_active: !!u.is_active, invite_created_at: u.invite_created_at, last_login_at: u.last_login_at,
    }));
}

export function upsertParticipant(db: Db, p: ParticipantInput, actor?: Actor, id?: string) {
  checkRoles(p.roles ?? []);
  if (!id && !p.full_name?.trim()) throw new ApiError(400, 'name_required', 'Вкажіть ім\'я');
  if (id && p.full_name !== undefined && !p.full_name.trim()) throw new ApiError(400, 'name_required', 'Вкажіть ім\'я');
  for (const c of p.service_type_codes ?? []) if (!db.get('SELECT 1 FROM service_types WHERE code = $c', { c })) throw new ApiError(400, 'unknown_service', 'Невідома служба');
  return db.tx(() => {
    const email = p.email?.trim().toLowerCase();
    const existing = id
      ? db.get<{ id: string; kind: string; full_name: string; email: string }>('SELECT id, kind, full_name, email FROM users WHERE id = $id', { id })
      : db.get<{ id: string; kind: string; full_name: string; email: string }>(`SELECT id, kind, full_name, email FROM users WHERE lower(email) = $e AND kind = 'participant'`, { e: email });
    if (id && (!existing || existing.kind !== 'participant')) throw notFound('Учасника');
    const uid = existing?.id ?? `p-${newId()}`;
    const row = {
      full_name: p.full_name, email, position: p.position ?? null, company_id: p.company_id ?? 'co-academy',
      service_type_codes_json: json(p.service_type_codes ?? []), is_active: p.is_active ?? true,
    };
    if (existing) rememberContact(db, { name: existing.full_name, email: existing.email }); // колишнє ім'я лишається в текстах заявок і листів
    if (existing) db.update('users', uid, Object.fromEntries(Object.entries(row).filter(([k]) => k in p || k === 'email' && !!email)));
    else db.insert('users', { id: uid, ...row, kind: 'participant', created_at: nowIso() });
    if (p.roles) {
      db.run('DELETE FROM user_roles WHERE user_id = $u', { u: uid });
      for (const r of new Set(p.roles)) db.insert('user_roles', { user_id: uid, role: r });
      db.run('DELETE FROM sessions WHERE user_id = $u AND active_role NOT IN (SELECT role FROM user_roles WHERE user_id = $u)', { u: uid });
      if (!p.roles.includes('provider')) revokeAccess(db, uid);
    }
    // вимкнений учасник, якого згодом увімкнуть, заходить за новим посиланням, а не за давньою сесією
    if (p.is_active === false) revokeAccess(db, uid, { all: true });
    if (actor) audit(db, actor, { category: 'demo', action: existing ? 'participant_updated' : 'participant_created', entityType: 'user', entityId: uid, summary: `${existing ? 'Змінено' : 'Додано'} учасника стенду ${p.full_name ?? ''}: ${(p.roles ?? []).map((r) => roleInText(ROLE_LABELS[r] ?? r)).join(', ') || 'ролі без змін'}` });
    return uid;
  });
}

/** Імпорт учасників з people.json на сервері: [{full_name, email, roles, company_id?}]. */
export function importPeople(db: Db, file: string) {
  if (!existsSync(file)) throw new ApiError(404, 'file_not_found', 'Файл з учасниками не знайдено');
  const list = JSON.parse(readFileSync(file, 'utf8')) as ParticipantInput[];
  return list.map((p) => upsertParticipant(db, p));
}

/** Нове особисте посилання (старе перестає діяти). За бажанням — лист-запрошення. */
export function inviteParticipant(db: Db, userId: string, publicUrl: string, sendMail: boolean, actor?: Actor, keepSession?: string) {
  const u = db.get<{ id: string; kind: string; full_name: string }>('SELECT id, kind, full_name FROM users WHERE id = $id', { id: userId });
  if (!u || u.kind !== 'participant') throw notFound('Учасника');
  if (sendMail) {
    // посилання створиться в момент відправки листа (link_kind = invite)
    notifyUsers(db, SYSTEM_ACTOR, [userId], {
      template: 'stand_invite', subject: 'Запрошення на демо-стенд сервісу бронювання Академії ДТЕК',
      lines: [`Вітаємо, ${u.full_name.split(' ')[0]}!`, 'Вас додано на демо-стенд нового сервісу бронювання залів Академії ДТЕК.',
        'За кнопкою нижче ви входите без пароля. Роль можна змінити в списку біля вашого імені у верхньому правому куті.', 'Усі дані на стенді — демонстраційні.'],
      button: { label: 'Відкрити стенд', path: '/', kind: 'invite' },
    });
    if (actor) audit(db, actor, { category: 'demo', action: 'invite_queued', entityType: 'user', entityId: userId, summary: 'Поставлено в чергу лист-запрошення' });
    return { url: null, queued: true };
  }
  // нове посилання закриває все, що було видано раніше: входи за старим і посилання з листів служби
  revokeAccess(db, userId);
  const token = createAccessLink(db, userId, 'invite', { keepSession });
  if (actor) audit(db, actor, { category: 'demo', action: 'invite_created', entityType: 'user', entityId: userId, summary: 'Створено нове особисте посилання' });
  return { url: `${publicUrl.replace(/\/$/, '')}/i/${token}`, queued: false };
}

export function setRealMail(db: Db, on: boolean, actor?: Actor) {
  db.run(`INSERT INTO meta(key, value) VALUES ('real_mail', $v) ON CONFLICT(key) DO UPDATE SET value = $v`, { v: on ? '1' : '0' });
  if (actor) audit(db, actor, { category: 'demo', action: 'real_mail', entityType: 'stand', summary: on ? 'Увімкнено справжні листи учасникам' : 'Справжні листи вимкнено' });
}

/** Лист «додайте адресу в безпечні відправники» — перший лист учаснику (розділ 5.4). */
export function queueWhitelistLetter(db: Db, userId: string) {
  notifyUsers(db, SYSTEM_ACTOR, [userId], {
    template: 'stand_whitelist', subject: 'Демо-стенд Академії ДТЕК: перевірка пошти',
    lines: ['Це перевірочний лист демо-стенду сервісу бронювання Академії ДТЕК.',
      'Щоб листи стенду не потрапляли в спам, додайте адресу відправника до безпечних відправників.',
      'Якщо лист опинився в спамі — позначте його як «Не спам».'],
  });
}
