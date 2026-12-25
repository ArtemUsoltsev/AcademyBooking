// Час: годинник (підмінюється в тестах і генераторі демо-даних), київський час, робочі дні й години.
import { DateTime, IANAZone } from 'luxon';
import type { Db } from '../db/db.ts';
import { ApiError } from './errors.ts';

export const ZONE = 'Europe/Kyiv';
/** Зсув Києва рахує Intl, і це найдорожче в сервісі. Він сталий у межах чверті години, тож пам'ятаємо вже пораховане. */
class KyivZone extends IANAZone {
  private seen = new Map<number, number>();
  override offset(ts: number) {
    const k = Math.floor(ts / 900000);
    let v = this.seen.get(k);
    if (v === undefined) {
      v = super.offset(ts);
      if (this.seen.size > 50000) this.seen.clear();
      this.seen.set(k, v);
    }
    return v;
  }
}
const kyivZone = new KyivZone(ZONE);

let fixedNow: Date | null = null;
export const clock = {
  now: (): Date => (fixedNow ? new Date(fixedNow) : new Date()),
  set: (d: Date | string | null) => {
    fixedNow = d == null ? null : new Date(d);
  },
};
export const nowIso = () => clock.now().toISOString();

export const kyiv = (iso: string | Date) =>
  (typeof iso === 'string' ? DateTime.fromISO(iso, { zone: 'utc' }) : DateTime.fromJSDate(iso)).setZone(kyivZone);

/** Київська дата 'YYYY-MM-DD' для моменту. */
export const kyivDate = (iso: string | Date) => kyiv(iso).toISODate()!;

/** Момент UTC з київської дати й часу 'HH:mm'. */
export function atKyiv(date: string, time: string): string {
  // пояс рахує Intl, а це дорого: звіти й генератор питають ті самі дні тисячі разів
  const key = `${date}T${time}`;
  let v = moments.get(key);
  if (v === undefined) {
    v = DateTime.fromISO(key, { zone: kyivZone }).toUTC().toISO()!;
    if (moments.size > 20000) moments.clear();
    moments.set(key, v);
  }
  return v;
}
const moments = new Map<string, string>();
/** Календарні дати рахуємо як UTC-північ: пояс тут ні до чого. */
const nextDate = (date: string, n = 1) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);

/** Той самий час за Києвом на `days` календарних днів пізніше: через переведення годинника добу не можна рахувати як 24 години. */
export const shiftDays = (iso: string, days: number) => kyiv(iso).plus({ days }).toUTC().toISO()!;
export const daysBetween = (fromDate: string, toDate: string) => Math.round((Date.parse(toDate) - Date.parse(fromDate)) / 86400000);
export const addMinutes = (iso: string, min: number) => new Date(new Date(iso).getTime() + min * 60000).toISOString();
export const hoursBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 3600000;
export const overlaps = (aFrom: string, aTo: string, bFrom: string, bTo: string) => aFrom < bTo && bFrom < aTo;

/** Найбільший зсув у робочих днях: налаштування дозволяють до 60, решта — помилка у даних. */
const MAX_SHIFT_DAYS = 1000;

/** Робочий календар: будні + винятки з таблиці work_calendar (свята, перенесені робочі дні). */
export class WorkCalendar {
  private overrides = new Map<string, boolean>();
  /** Робочий день офісу для строків — з налаштувань. */
  private open = 9;
  private close = 17;
  constructor(db?: Db) {
    if (db) for (const r of db.all<{ key: string; value_json: string }>(`SELECT key, value_json FROM settings WHERE key IN ('office_hours_from', 'office_hours_to')`)) {
      const v = Number(r.value_json);
      if (Number.isInteger(v)) this[r.key === 'office_hours_from' ? 'open' : 'close'] = v;
    }
    if (db) for (const r of db.all<{ date: string; is_working: number }>('SELECT date, is_working FROM work_calendar'))
      this.overrides.set(r.date, !!r.is_working);
  }

  isWorkingDay(date: string): boolean {
    const o = this.overrides.get(date);
    if (o !== undefined) return o;
    const wd = new Date(Date.parse(date)).getUTCDay(); // 0 = нд
    return wd >= 1 && wd <= 5;
  }

  /** Зсув на n робочих днів від дати (n < 0 — назад). */
  shiftWorkingDays(date: string, n: number): string {
    if (!(Math.abs(n) <= MAX_SHIFT_DAYS)) throw new ApiError(400, 'range_too_long', 'Завеликий строк у робочих днях: перевірте налаштування');
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) throw new ApiError(400, 'bad_date', 'Такої дати немає');
    let d = date;
    const step = n < 0 ? -1 : 1;
    let left = Math.abs(n);
    while (left > 0) {
      d = nextDate(d, step);
      if (this.isWorkingDay(d)) left--;
    }
    return d;
  }

  /** Кількість робочих днів, що повністю лежать між моментами (для «за скільки робочих днів до початку»); понад MAX_SHIFT_DAYS не рахуємо. */
  workingDaysBefore(fromIso: string, startIso: string): number {
    const b = kyivDate(startIso);
    let n = 0;
    for (let d = nextDate(kyivDate(fromIso)); d < b && n < MAX_SHIFT_DAYS; d = nextDate(d)) if (this.isWorkingDay(d)) n++;
    return n;
  }

  /**
   * Додає робочі години в межах робочого дня офісу (за замовчуванням 09:00–17:00, 8 год = 1 робочий день).
   * Використовується для строку відповіді адміна і строку прийняття запиту службою.
   */
  addWorkingHours(fromIso: string, hours: number, dayStart = this.open, dayEnd = this.close): string {
    let t = kyiv(fromIso);
    let left = hours * 60;
    for (let guard = 0; guard < 400 && left > 0; guard++) {
      const date = t.toISODate()!;
      const open = t.set({ hour: dayStart, minute: 0, second: 0, millisecond: 0 });
      const close = t.set({ hour: dayEnd, minute: 0, second: 0, millisecond: 0 });
      if (!this.isWorkingDay(date) || t >= close) {
        t = t.plus({ days: 1 }).set({ hour: dayStart, minute: 0, second: 0, millisecond: 0 });
        continue;
      }
      if (t < open) t = open;
      const avail = close.diff(t, 'minutes').minutes;
      if (left <= avail) return t.plus({ minutes: left }).toUTC().toISO()!;
      left -= avail;
      t = t.plus({ days: 1 }).set({ hour: dayStart, minute: 0, second: 0, millisecond: 0 });
    }
    return t.toUTC().toISO()!;
  }

  /** Скільки робочих годин офісу минуло між моментами: ночі, вихідні й свята не рахуємо. */
  workingHoursBetween(fromIso: string, toIso: string, dayStart = this.open, dayEnd = this.close): number {
    const from = kyiv(fromIso);
    const to = kyiv(toIso);
    let min = 0;
    for (let d = from.startOf('day'), n = 0; d <= to && n < MAX_SHIFT_DAYS; d = d.plus({ days: 1 }), n++) {
      if (!this.isWorkingDay(d.toISODate()!)) continue;
      const open = Math.max(from.toMillis(), d.set({ hour: dayStart }).toMillis());
      const close = Math.min(to.toMillis(), d.set({ hour: dayEnd }).toMillis());
      if (close > open) min += (close - open) / 60000;
    }
    return min / 60;
  }

  /** Робочі дні в діапазоні дат включно. */
  workingDaysIn(from: string, to: string): string[] {
    const out: string[] = [];
    // порівнюємо моменти, а не рядки: після 9999 року дата в рядку починається з «+» і цикл не мав би кінця
    const n = daysBetween(from, to);
    for (let i = 0, d = from; i <= n; i++, d = nextDate(d)) if (this.isWorkingDay(d)) out.push(d);
    return out;
  }
}
