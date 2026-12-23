// Межі вхідних даних, які схема контракту перевірити не може: тривалість дня, горизонт дат, довжина звіту.
// Сервер однопотоковий: дата «через тисячу років» або звіт за століття зупинив би його для всіх.
import { ApiError } from './errors.ts';
import { clock } from './time.ts';

const DAY = 86400000;
export const MAX_SLOT_DAYS = 3;
export const HORIZON_DAYS = 2 * 366;
export const MAX_REPORT_DAYS = 366;
/** Найбільше тіло запиту: заявка з усіма днями й послугами — близько 15 КБ. */
export const MAX_BODY_BYTES = 128 * 1024;

/** Момент у межах двох років від сьогодні; `what` — для повідомлення: «Початок дня 2». */
export function checkMoment(v: string | null | undefined, what: string) {
  if (v == null) return;
  const t = new Date(v).getTime();
  if (Number.isNaN(t)) throw new ApiError(400, 'bad_date', `${what}: такої дати немає`);
  if (Math.abs(t - clock.now().getTime()) > HORIZON_DAYS * DAY) throw new ApiError(400, 'date_out_of_range', `${what}: вкажіть дату в межах двох років від сьогодні`);
}

export function checkSlots(slots: { start_at: string; end_at: string }[] | undefined) {
  (slots ?? []).forEach((s, i) => {
    checkMoment(s.start_at, `Початок дня ${i + 1}`);
    checkMoment(s.end_at, `Кінець дня ${i + 1}`);
    if (new Date(s.end_at).getTime() - new Date(s.start_at).getTime() > MAX_SLOT_DAYS * DAY)
      throw new ApiError(400, 'slot_too_long', `День ${i + 1}: одне бронювання — не довше трьох діб. Додайте окремі дні`);
  });
}

export const checkServeTimes = (items: { serve_at?: string | null }[] | undefined) => (items ?? []).forEach((i) => checkMoment(i.serve_at, 'Час подачі'));

/** Період звіту, дати YYYY-MM-DD включно. */
export function checkReportPeriod(from: string, to: string) {
  if (to < from) throw new ApiError(400, 'bad_range', 'Кінець періоду раніше за початок');
  if ((new Date(to).getTime() - new Date(from).getTime()) / DAY >= MAX_REPORT_DAYS) throw new ApiError(400, 'range_too_long', 'Звіт будується не більше ніж за рік. Оберіть коротший період');
}
