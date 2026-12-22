// Стенд відкритий: гостем входить будь-хто за посиланням. Імена, пошти й телефони справжніх учасників гостю не показуємо.
// Заміна йде по всій відповіді, а не по окремих полях: контакти трапляються в заявках, журналі, листах, вивантаженні.
import type { Db } from '../db/db.ts';

const PERSON = 'Учасник стенду';
const CONTACT = 'приховано';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Функція, що прибирає дані справжніх людей з будь-якого значення (рядок, масив, об'єкт). */
export function peopleMask(db: Db): <T>(value: T) => T {
  const people = db.all<{ name: string | null; email: string | null; phone: string | null }>(
    `SELECT full_name AS name, email, phone FROM users WHERE kind = 'participant'`);
  if (!people.length) return (v) => v;
  // у заявці контакти вписують і вручну: відповідальна особа без облікового запису в заявці учасника — теж справжня людина
  people.push(...db.all<{ name: string | null; email: string | null; phone: string | null }>(
    `SELECT DISTINCT b.responsible_name AS name, b.responsible_email AS email, b.responsible_phone AS phone FROM bookings b
       LEFT JOIN users r ON r.id = b.responsible_user_id LEFT JOIN users c ON c.id = b.created_by
     WHERE r.kind = 'participant' OR (b.responsible_user_id IS NULL AND c.kind = 'participant')`));
  const subst = new Map<string, string>();
  for (const p of people) {
    for (const [v, to] of [[p.name, PERSON], [p.email, CONTACT], [p.phone, CONTACT]] as const)
      if (v && v.trim().length >= 3) subst.set(v.trim().toLowerCase(), to);
  }
  if (!subst.size) return (v) => v;
  const alt = [...subst.keys()].sort((a, b) => b.length - a.length).map(esc).join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alt})(?![\\p{L}\\p{N}])`, 'giu');
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return v.replace(re, (m) => subst.get(m.toLowerCase()) ?? CONTACT);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return <T>(v: T) => walk(v) as T;
}
