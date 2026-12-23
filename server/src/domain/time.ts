// Час: годинник (підмінюється в тестах і генераторі демо-даних), київський час, робочі дні й години.
import { DateTime } from 'luxon';
import type { Db } from '../db/db.ts';
import { ApiError } from './errors.ts';

export const ZONE = 'Europe/Kyiv';
/** Запобіжник для циклів по днях: довшого діапазону сервер не перебирає за жодних вхідних даних. */
const MAX_DAYS_IN_RANGE = 5 * 366;

let fixedNow: Date | null = null;
export const clock = {
  now: (): Date => (fixedNow ? new Date(fixedNow) : new Date()),
  set: (d: Date | string | null) => {
    fixedNow = d == null ? null : new Date(d);
  },
};
export const nowIso = () => clock.now().toISOString();

export const kyiv = (iso: string | Date) =>
  (typeof iso === 'string' ? DateTime.fromISO(iso, { zone: 'utc' }) : DateTime.fromJSDate(iso)).setZone(ZONE);

/** Київська дата 'YYYY-MM-DD' для моменту. */
export const kyivDate = (iso: string | Date) => kyiv(iso).toISODate()!;

/** Момент UTC з київської дати й часу 'HH:mm'. */
export function atKyiv(date: string, time: string): string {
  return DateTime.fromISO(`${date}T${time}`, { zone: ZONE }).toUTC().toISO()!;
}

export const addMinutes = (iso: string, min: number) => new Date(new Date(iso).getTime() + min * 60000).toISOString();
export const hoursBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 3600000;
export const overlaps = (aFrom: string, aTo: string, bFrom: string, bTo: string) => aFrom < bTo && bFrom < aTo;

/** Найбільший зсув у робочих днях: налаштування дозволяють до 60, решта — помилка у даних. */
const MAX_SHIFT_DAYS = 1000;

/** Робочий календар: будні + винятки з таблиці work_calendar (свята, перенесені робочі дні). */
export class WorkCalendar {
  private overrides = new Map<string, boolean>();
  constructor(db?: Db) {
    if (db) for (const r of db.all<{ date: string; is_working: number }>('SELECT date, is_working FROM work_calendar'))
      this.overrides.set(r.date, !!r.is_working);
  }

  isWorkingDay(date: string): boolean {
    const o = this.overrides.get(date);
    if (o !== undefined) return o;
    const wd = DateTime.fromISO(date, { zone: ZONE }).weekday; // 1 = пн
    return wd <= 5;
  }

  /** Зсув на n робочих днів від дати (n < 0 — назад). */
  shiftWorkingDays(date: string, n: number): string {
    if (!(Math.abs(n) <= MAX_SHIFT_DAYS)) throw new ApiError(400, 'range_too_long', 'Завеликий строк у робочих днях: перевірте налаштування');
    let d = DateTime.fromISO(date, { zone: ZONE });
    const step = n < 0 ? -1 : 1;
    let left = Math.abs(n);
    while (left > 0) {
      d = d.plus({ days: step });
      if (this.isWorkingDay(d.toISODate()!)) left--;
    }
    return d.toISODate()!;
  }

  /** Кількість робочих днів, що повністю лежать між моментами (для «за скільки робочих днів до початку»); понад MAX_SHIFT_DAYS не рахуємо. */
  workingDaysBefore(fromIso: string, startIso: string): number {
    const a = kyiv(fromIso).startOf('day');
    const b = kyiv(startIso).startOf('day');
    let n = 0;
    for (let d = a.plus({ days: 1 }); d < b && n < MAX_SHIFT_DAYS; d = d.plus({ days: 1 })) if (this.isWorkingDay(d.toISODate()!)) n++;
    return n;
  }

  /**
   * Додає робочі години в межах робочого дня офісу (за замовчуванням 09:00–17:00, 8 год = 1 робочий день).
   * Використовується для строку відповіді адміна і строку прийняття запиту службою.
   */
  addWorkingHours(fromIso: string, hours: number, dayStart = 9, dayEnd = 17): string {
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

  /** Робочі дні в діапазоні дат включно. */
  workingDaysIn(from: string, to: string): string[] {
    const out: string[] = [];
    // межу порівнюємо як дату, а не як рядок: після 9999 року рядок дати стає «меншим» за будь-який інший
    const end = DateTime.fromISO(to, { zone: ZONE });
    let d = DateTime.fromISO(from, { zone: ZONE });
    if (!d.isValid || !end.isValid) return out;
    for (let i = 0; d <= end && i < MAX_DAYS_IN_RANGE; i++, d = d.plus({ days: 1 }))
      if (this.isWorkingDay(d.toISODate()!)) out.push(d.toISODate()!);
    return out;
  }
}
