/**
 * Дати й час. API віддає UTC ISO, показуємо за київським часом у форматах з DESIGN.md:
 * `12.03`, `12–13.03`, `15:00, 11.03`, час 24-годинний.
 */
import { DateTime } from 'luxon';

export const ZONE = 'Europe/Kyiv';

export const kyiv = (iso: string) => DateTime.fromISO(iso, { zone: 'utc' }).setZone(ZONE);
export const nowKyiv = () => DateTime.now().setZone(ZONE);

/** Київські дата (YYYY-MM-DD) і час (HH:mm) → UTC ISO. */
export function toIso(date: string, time: string) {
  return DateTime.fromISO(`${date}T${time}`, { zone: ZONE }).toUTC().toISO({ suppressMilliseconds: true })!;
}
export const isoDate = (iso: string) => kyiv(iso).toISODate()!;
export const hm = (iso?: string | null) => (iso ? kyiv(iso).toFormat('HH:mm') : '');
export const dm = (iso?: string | null) => (iso ? kyiv(iso).toFormat('dd.MM') : '');
export const dmy = (iso?: string | null) => (iso ? kyiv(iso).toFormat('dd.MM.yyyy') : '');
/** `15:00, 11.03` */
export const at = (iso?: string | null) => (iso ? `${hm(iso)}, ${dm(iso)}` : '');
/** `пн 12.03` */
export const weekdayDm = (iso: string) => kyiv(iso).setLocale('uk').toFormat('ccc dd.MM');
/** `12.03 09:00–13:00` або через дні. */
export function range(from?: string | null, to?: string | null) {
  if (!from || !to) return '';
  const a = kyiv(from), b = kyiv(to);
  if (a.hasSame(b, 'day')) return `${a.toFormat('dd.MM')} ${a.toFormat('HH:mm')}–${b.toFormat('HH:mm')}`;
  return `${a.toFormat('dd.MM HH:mm')} – ${b.toFormat('dd.MM HH:mm')}`;
}
/** Діапазон дат слотів заявки: `12.03` або `12–13.03`. */
export function datesOf(slots: { start_at?: string }[]) {
  const ds = [...new Set(slots.map((s) => s.start_at && isoDate(s.start_at)).filter(Boolean) as string[])].sort();
  if (!ds.length) return '';
  const a = DateTime.fromISO(ds[0]), b = DateTime.fromISO(ds[ds.length - 1]);
  if (ds.length === 1) return a.toFormat('dd.MM');
  // дні не поспіль: перелік, бо «04–18.02» читається як два тижні
  if (b.diff(a, 'days').days !== ds.length - 1) return ds.length > 3 ? `${a.toFormat('dd.MM')}–${b.toFormat('dd.MM')}, днів: ${ds.length}` : ds.map((d) => DateTime.fromISO(d).toFormat('dd.MM')).join(', ');
  if (a.year !== b.year) return `${a.toFormat('dd.MM.yyyy')}–${b.toFormat('dd.MM.yyyy')}`;
  if (a.month === b.month) return `${a.toFormat('dd')}–${b.toFormat('dd.MM')}`;
  return `${a.toFormat('dd.MM')}–${b.toFormat('dd.MM')}`;
}
/** «через 2 дні», «сьогодні о 15:00», «прострочено на 3 год». */
export function relative(iso?: string | null) {
  if (!iso) return '';
  const t = kyiv(iso), now = nowKyiv();
  const days = Math.round(t.startOf('day').diff(now.startOf('day'), 'days').days);
  if (days === 0) return `сьогодні о ${t.toFormat('HH:mm')}`;
  if (days === 1) return `завтра о ${t.toFormat('HH:mm')}`;
  if (days === -1) return `учора о ${t.toFormat('HH:mm')}`;
  return at(iso);
}
/**
 * Строк «до»: «сьогодні до 15:00», «завтра до 17:00», «до 15:00, 22.12».
 * Для фраз на кшталт «Адміністратор відповість …», щоб не виходило «до сьогодні о 15:00».
 */
export function until(iso?: string | null) {
  if (!iso) return '';
  const t = kyiv(iso);
  const days = Math.round(t.startOf('day').diff(nowKyiv().startOf('day'), 'days').days);
  if (days === 0) return `сьогодні до ${t.toFormat('HH:mm')}`;
  if (days === 1) return `завтра до ${t.toFormat('HH:mm')}`;
  return `до ${at(iso)}`;
}
/**
 * Обслуговування залу: чи закритий він у цей проміжок. Без дат — закритий безстроково.
 * Зал зі статусом «обслуговування» з наступного тижня сьогодні ще можна бронювати.
 */
type Closable = { status?: string; maintenance?: { from?: string | null; to?: string | null } | null };
/** Коли відбувається захід, щоб знайти «сьогоднішній» день багатоденного. Час події — у годинах київської доби. */
export const dayHours = (iso: string) => { const t = kyiv(iso); return t.hour + t.minute / 60; };
/** Плавна прокрутка лише тим, хто не просив менше руху. */
export const smooth = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
/** Так сервер показує гостю стенда контакти справжніх людей; збереження їх не змінює. */
const HIDDEN = 'приховано';
/** Пошта й телефон: груба перевірка на описку. Порожнє — дозволено, поля необов'язкові. */
export const badEmail = (s: string) => !!s.trim() && s !== HIDDEN && !/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(s.trim());
export const badPhone = (s: string) => !!s.trim() && s !== HIDDEN && (s.replace(/\D/g, '').length < 7 || /[a-zа-яіїєґ]/i.test(s.replace(/(доб|вн|ext)\.?/gi, '')));
export function closedDuring(r: Closable, start: string, end: string) {
  if (r.status !== 'maintenance') return false;
  const { from, to } = r.maintenance ?? {};
  return (!from || new Date(from) < new Date(end)) && (!to || new Date(to) > new Date(start));
}
/** Для каталогу й картки: `now` — закритий зараз, `soon` — закриється пізніше, null — у роботі або обслуговування вже минуло. */
export function maintenanceState(r: Closable): 'now' | 'soon' | null {
  const now = new Date().toISOString();
  if (closedDuring(r, now, now)) return 'now';
  return r.status === 'maintenance' && r.maintenance?.from && r.maintenance.from > now ? 'soon' : null;
}
export const isPast = (iso?: string | null) => !!iso && kyiv(iso) < nowKyiv();

export function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
/** Число й одиниця через нерозривний пробіл, щоб не розривались між рядками. */
export const people = (n: number) => `${n}\u00A0${plural(n, 'учасник', 'учасники', 'учасників')}`;
export const num = (n: number | null | undefined, digits = 0) =>
  n == null ? '—' : n.toLocaleString('uk-UA', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
/** Назва в лапках: внутрішні «» стають „“ (як у листах сервера, server/src/domain/text.ts). */
export const quote = (s: string | null | undefined) => `«${String(s ?? '').replace(/«/g, '„').replace(/»/g, '“')}»`;
