// Вхід на демо-стенді (docs/30-demo-stand.md, розділи 2–4): особисте посилання учасника, гостьовий вхід за роллю,
// посилання з листа виконавця. Зберігається лише хеш токена. У продукті вхід замінить SSO ДТЕК.
import { createHash, randomBytes } from 'node:crypto';
import { newId, type Db } from '../db/db.ts';
import { buildActor, ROLES, type Actor, type Role } from './access.ts';
import { ApiError } from './errors.ts';
import { audit } from './journal.ts';
import { getSettings } from './settings.ts';
import { addMinutes, nowIso } from './time.ts';

export const SESSION_COOKIE = 'ab_session';
const SESSION_DAYS = 30;

export const newToken = () => randomBytes(24).toString('base64url');
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

function defaultRole(db: Db, userId: string): Role {
  const roles = db.all<{ role: Role }>('SELECT role FROM user_roles WHERE user_id = $u', { u: userId }).map((r) => r.role);
  const order: Role[] = ['admin', 'admin_deputy', 'academy_staff', 'customer', 'provider', 'viewer'];
  const r = order.find((x) => roles.includes(x));
  if (!r) throw new ApiError(403, 'no_roles', 'Вам ще не призначено жодної ролі. Зверніться до адміністратора стенду');
  return r;
}

/** `link` — посилання, за яким увійшли: сесія не живе довше за нього і закривається разом з ним. */
export function createSession(db: Db, userId: string, via: 'invite' | 'guest' | 'email_link' | 'dev', role?: Role, link?: { id: string; expires_at: string | null }) {
  const token = newToken();
  const now = nowIso();
  const until = addMinutes(now, SESSION_DAYS * 24 * 60);
  db.insert('sessions', {
    token_hash: hashToken(token), user_id: userId, active_role: role ?? defaultRole(db, userId), via, link_id: link?.id ?? null,
    created_at: now, expires_at: link?.expires_at && link.expires_at < until ? link.expires_at : until, last_seen_at: now,
  });
  return token;
}

/** Сесія за cookie → дійова особа. null, якщо сесії немає або вона минула. */
export function actorFromSession(db: Db, token: string | undefined): (Actor & { sessionVia: string }) | null {
  if (!token) return null;
  const s = db.get<{ token_hash: string; user_id: string; active_role: Role; via: string; expires_at: string; last_seen_at: string | null }>(
    'SELECT * FROM sessions WHERE token_hash = $h', { h: hashToken(token) });
  if (!s || s.expires_at <= nowIso()) return null;
  const now = nowIso();
  if (!s.last_seen_at || addMinutes(s.last_seen_at, 5) < now) db.run('UPDATE sessions SET last_seen_at = $n WHERE token_hash = $h', { n: now, h: s.token_hash });
  try {
    // лист службі пересилають колегам: вхід з нього — лише «Мої завдання», хоч би які ще ролі мала людина
    if (s.via === 'email_link') return { ...buildActor(db, s.user_id, 'provider', 'email_link'), roles: ['provider'], sessionVia: s.via };
    return { ...buildActor(db, s.user_id, s.active_role, 'ui'), sessionVia: s.via };
  } catch (e) {
    if (e instanceof ApiError && e.status === 403 && s.via !== 'email_link') {
      // роль відібрали — переходимо на іншу, яка лишилась
      const role = defaultRole(db, s.user_id);
      db.run('UPDATE sessions SET active_role = $r WHERE token_hash = $h', { r: role, h: s.token_hash });
      return { ...buildActor(db, s.user_id, role), sessionVia: s.via };
    }
    return null;
  }
}

export function switchRole(db: Db, token: string, role: Role) {
  if (!ROLES.includes(role)) throw new ApiError(400, 'bad_role', 'Невідома роль');
  const s = db.get<{ user_id: string; via: string }>('SELECT user_id, via FROM sessions WHERE token_hash = $h', { h: hashToken(token) });
  if (!s) throw new ApiError(401, 'unauthorized', 'Увійдіть знову');
  if (s.via === 'email_link' && role !== 'provider') throw new ApiError(403, 'link_role_only', 'Вхід з листа відкриває лише «Мої завдання». Для інших ролей увійдіть за особистим посиланням');
  buildActor(db, s.user_id, role); // перевіряє, що роль призначена
  db.run('UPDATE sessions SET active_role = $r WHERE token_hash = $h', { r: role, h: hashToken(token) });
}

export const logout = (db: Db, token: string) => db.run('DELETE FROM sessions WHERE token_hash = $h', { h: hashToken(token) });

/** Особисте посилання: учасник стенду (invite) або виконавець з листа (provider). */
export function revokeInvites(db: Db, userId: string, opts: { exceptToken?: string; keepSession?: string } = {}) {
  db.run(`UPDATE access_links SET revoked_at = $n WHERE user_id = $u AND purpose = 'invite' AND revoked_at IS NULL AND token_hash <> $h`,
    { n: nowIso(), u: userId, h: opts.exceptToken ? hashToken(opts.exceptToken) : '' });
  // посилання замінили — отже, старе могло потрапити не до тих рук: входи за ним теж закриваємо
  db.run(`DELETE FROM sessions WHERE user_id = $u AND via = 'invite' AND token_hash <> $keep
      AND (link_id IS NULL OR link_id IN (SELECT id FROM access_links WHERE revoked_at IS NOT NULL))`,
    { u: userId, keep: opts.keepSession ? hashToken(opts.keepSession) : '' });
}

/** Закрити всі входи людини: посилання з листів служби й сесії за ними, а з `all` — ще й особисті посилання та решту сесій. */
export function revokeAccess(db: Db, userId: string, opts: { all?: boolean } = {}) {
  db.run(`UPDATE access_links SET revoked_at = $n WHERE user_id = $u AND revoked_at IS NULL AND ($all = 1 OR purpose = 'provider')`, { n: nowIso(), u: userId, all: opts.all ? 1 : 0 });
  db.run(`DELETE FROM sessions WHERE user_id = $u AND ($all = 1 OR via = 'email_link')`, { u: userId, all: opts.all ? 1 : 0 });
}

/** Прибирання: минулі сесії та гостьові входи, якими тиждень не користувались. */
export const dropStaleSessions = (db: Db) =>
  Number(db.run(`DELETE FROM sessions WHERE expires_at <= $n OR (via = 'guest' AND COALESCE(last_seen_at, created_at) <= $week)`, { n: nowIso(), week: addMinutes(nowIso(), -7 * 24 * 60) }).changes);
export const dropAccessLink = (db: Db, token: string) => db.run('DELETE FROM access_links WHERE token_hash = $h', { h: hashToken(token) });

/** Нове запрошення скасовує попереднє; `keepOld` — для листа: старе діє, доки новий лист справді не пішов. */
export function createAccessLink(db: Db, userId: string, purpose: 'invite' | 'provider', opts: { keepOld?: boolean; keepSession?: string } = {}) {
  const token = newToken();
  const now = nowIso();
  const days = purpose === 'provider' ? getSettings(db).provider_link_days : null;
  if (purpose === 'invite' && !opts.keepOld) revokeInvites(db, userId, { keepSession: opts.keepSession });
  db.insert('access_links', {
    id: newId(), user_id: userId, purpose, token_hash: hashToken(token), created_at: now,
    expires_at: days ? addMinutes(now, days * 24 * 60) : null,
  });
  return token;
}

export function loginByLink(db: Db, token: string, purpose: 'invite' | 'provider') {
  const l = db.get<{ id: string; user_id: string; expires_at: string | null; revoked_at: string | null; purpose: string }>(
    'SELECT * FROM access_links WHERE token_hash = $h', { h: hashToken(token) });
  const now = nowIso();
  const provider = purpose === 'provider';
  if (!l || l.purpose !== purpose) throw new ApiError(401, 'link_invalid', provider
    ? 'Посилання з листа недійсне. Відкрийте найновіший лист від Академії або попросіть адміністратора надіслати запит ще раз'
    : 'Посилання недійсне. Попросіть нове в адміністратора стенду');
  if (l.revoked_at) throw new ApiError(401, 'link_revoked', provider
    ? 'Це посилання замінено новим. Відкрийте найновіший лист від Академії'
    : 'Посилання замінено новим. Відкрийте найновіший лист-запрошення або попросіть нове в адміністратора стенду');
  if (l.expires_at && l.expires_at <= now) throw new ApiError(401, 'link_expired',
    'Посилання з листа вже не діє. Відкрийте найновіший лист від Академії або попросіть адміністратора надіслати запит ще раз');
  const u = db.get<{ is_active: number }>('SELECT is_active FROM users WHERE id = $id', { id: l.user_id });
  if (!u?.is_active) throw new ApiError(403, 'user_disabled', 'Доступ вимкнено');
  db.run('UPDATE access_links SET last_used_at = $n WHERE id = $id', { n: now, id: l.id });
  const role: Role | undefined = purpose === 'provider' ? 'provider' : undefined;
  const sessionToken = createSession(db, l.user_id, purpose === 'invite' ? 'invite' : 'email_link', role, l);
  audit(db, buildActor(db, l.user_id, role ?? defaultRole(db, l.user_id)), {
    category: 'access', action: purpose === 'invite' ? 'login_invite' : 'login_link', entityType: 'user', entityId: l.user_id, summary: purpose === 'invite' ? 'Вхід за особистим посиланням' : 'Вхід з листа служби',
  });
  return sessionToken;
}

/** Гостьовий вхід: вигадана персона з потрібною роллю, без особистого посилання. */
export function loginGuest(db: Db, personaId: string) {
  const u = db.get<{ id: string; kind: string; is_active: number }>('SELECT id, kind, is_active FROM users WHERE id = $id', { id: personaId });
  if (!u || u.kind !== 'persona' || !u.is_active) throw new ApiError(404, 'not_found', 'Персону не знайдено');
  return createSession(db, u.id, 'guest');
}

/** Хто може керувати стендом: учасник, що увійшов за особистим посиланням, з роллю адміністратора. */
export function isStandAdmin(a: Actor & { sessionVia?: string }) {
  return a.roles.includes('admin') && (a.sessionVia === 'invite' || a.sessionVia === 'dev');
}
