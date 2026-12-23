// Стенд відкритий: гостем входить будь-хто за посиланням. Імена, пошти й телефони справжніх учасників гостю не показуємо.
// Заміна йде по всій відповіді, а не по окремих полях: контакти трапляються в заявках, журналі, листах, вивантаженні.
import { parse, type Db } from '../db/db.ts';
import { escapeHtml } from './text.ts';

const PERSON = 'Учасник стенду';
const CONTACT = 'приховано';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Апостроф набирають по-різному («'», «’», «ʼ», «`»): для маски це один знак. */
const APOSTROPHES = /['’ʼ`‘′ʹ]/g;
const key = (s: string) => s.trim().toLowerCase().replace(APOSTROPHES, "'");

interface Contact { name?: string | null; email?: string | null; phone?: string | null }

/**
 * Запам'ятати контакт справжньої людини назавжди (до очищення стенду). Поточних полів замало: замінений контакт лишається
 * в журналі, у старих листах і завданнях служб, а вписаний у запит на зміну ще не потрапив у заявку.
 */
export function rememberContact(db: Db, c: Contact) {
  for (const [v, kind] of [[c.name, 'name'], [c.email, 'contact'], [c.phone, 'contact']] as const)
    if (v && v.trim().length >= 3) db.run('INSERT INTO private_contacts(value, kind) VALUES ($v, $k) ON CONFLICT(value) DO NOTHING', { v: v.trim(), k: kind });
}

/** Контакт, який вписали в заявку: запам'ятовуємо, якщо його вписав учасник або це заявка учасника. Вигаданих персон не чіпаємо. */
export function rememberTyped(db: Db, people: (string | null | undefined)[], r: (Contact & { user_id?: string | null }) | null | undefined) {
  if (!r) return;
  const kind = (id: string | null | undefined) => (id ? db.get<{ kind: string }>('SELECT kind FROM users WHERE id = $id', { id })?.kind : undefined);
  if (!people.some((id) => kind(id) === 'participant')) return;
  rememberContact(db, r.user_id && kind(r.user_id) !== 'participant' ? { phone: r.phone } : r);
}

/** Під час запуску: контакти, вписані до появи private_contacts, — з журналу і запитів на зміну. Повторний запуск нічого не псує. */
export function collectPastContacts(db: Db) {
  const rows = db.all<{ actor_id: string | null; author: string | null; doc: string }>(
    `SELECT a.actor_id, b.created_by AS author, d.value AS doc FROM audit a JOIN bookings b ON b.id = a.entity_id, json_each(json_array(a.old_json, a.new_json)) d
     WHERE a.entity_type = 'booking' AND d.value LIKE '%responsible%'
     UNION ALL SELECT c.requested_by, b.created_by, c.changes_json FROM change_requests c JOIN bookings b ON b.id = c.booking_id WHERE c.changes_json LIKE '%responsible%'`);
  for (const r of rows) {
    const d = parse<Record<string, any>>(r.doc, {}) ?? {};
    if (d.responsible) rememberTyped(db, [r.actor_id, r.author], d.responsible);
    if (d.responsible_name) rememberTyped(db, [r.actor_id, r.author], { user_id: d.responsible_user_id, name: d.responsible_name, email: d.responsible_email, phone: d.responsible_phone });
  }
}

/** Харчові обмеження в завданнях не кейтерингу, створених раніше: службі вони не потрібні. */
export const dropDietaryNotes = (db: Db) =>
  db.run(`UPDATE service_requests SET payload_json = json_remove(payload_json, '$.dietary_notes')
          WHERE json_type(payload_json, '$.dietary_notes') IS NOT NULL AND service_type_id NOT IN (SELECT id FROM service_types WHERE code = 'catering')`);

/** Функція, що прибирає дані справжніх людей з будь-якого значення (рядок, масив, об'єкт). */
export function peopleMask(db: Db): <T>(value: T) => T {
  const people = db.all<{ name: string | null; email: string | null; phone: string | null }>(
    `SELECT full_name AS name, email, phone FROM users WHERE kind = 'participant'`);
  const past = db.all<{ value: string; kind: string }>('SELECT value, kind FROM private_contacts');
  if (!people.length && !past.length) return (v) => v;
  // у заявці контакти вписують і вручну: відповідальна особа без облікового запису в заявці учасника — теж справжня людина
  people.push(...db.all<{ name: string | null; email: string | null; phone: string | null }>(
    `SELECT DISTINCT b.responsible_name AS name, b.responsible_email AS email, b.responsible_phone AS phone FROM bookings b
       LEFT JOIN users r ON r.id = b.responsible_user_id LEFT JOIN users c ON c.id = b.created_by
     WHERE r.kind = 'participant' OR (b.responsible_user_id IS NULL AND c.kind = 'participant')`));
  const subst = new Map<string, string>();
  for (const p of people) {
    for (const [v, to] of [[p.name, PERSON], [p.email, CONTACT], [p.phone, CONTACT]] as const)
      if (v && v.trim().length >= 3) subst.set(key(v), to);
  }
  for (const p of past) if (!subst.has(key(p.value))) subst.set(key(p.value), p.kind === 'name' ? PERSON : CONTACT);
  if (!subst.size) return (v) => v;
  // Той самий контакт у відповіді буває вже перетвореним: у HTML листа апостроф стає «&#39;», у рядку з JSON лапка — «\"».
  // Маска має впізнати й такі записи, інакше ім'я з апострофом лишиться в листі неприхованим.
  for (const [k, to] of [...subst]) {
    for (const variant of [escapeHtml(k), JSON.stringify(k).slice(1, -1), escapeHtml(JSON.stringify(k).slice(1, -1))])
      if (!subst.has(variant.toLowerCase())) subst.set(variant.toLowerCase(), to);
  }
  const alt = [...subst.keys()].sort((a, b) => b.length - a.length).map((k) => esc(k).replace(/'/g, APOSTROPHES.source)).join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, 'giu');
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return v.replace(re, (m) => subst.get(key(m)) ?? CONTACT);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return <T>(v: T) => walk(v) as T;
}
