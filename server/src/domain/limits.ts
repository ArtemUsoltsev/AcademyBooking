// Межі вхідних даних, які схема контракту перевірити не може: тривалість дня, горизонт дат, довжина звіту.
// Сервер однопотоковий: дата «через тисячу років» або звіт за століття зупинив би його для всіх.
import { ApiError } from './errors.ts';
import { clock } from './time.ts';

const DAY = 86400000;
export const MAX_SLOT_DAYS = 3;
export const HORIZON_DAYS = 2 * 366;
export const MAX_REPORT_DAYS = 366;
/** Звіт за минулі роки потрібен, а за межами десяти років даних бути не може. */
const REPORT_HORIZON_DAYS = 10 * 366;
const MAX_NUMBER = 1e9;
const MAX_TEXT = 10000;
const MAX_LIST = 1000;
const MAX_DEPTH = 12;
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
    if (new Date(s.end_at).getTime() <= new Date(s.start_at).getTime())
      throw new ApiError(400, 'end_before_start', `День ${i + 1}: кінець має бути пізніше за початок`);
    if (new Date(s.end_at).getTime() - new Date(s.start_at).getTime() > MAX_SLOT_DAYS * DAY)
      throw new ApiError(400, 'slot_too_long', `День ${i + 1}: одне бронювання — не довше трьох діб. Додайте окремі дні`);
  });
}

export const checkServeTimes = (items: { serve_at?: string | null }[] | undefined) => (items ?? []).forEach((i) => checkMoment(i.serve_at, 'Час подачі'));

/**
 * Запобіжник для всіх операцій, навіть якщо в контракті для нового поля забули межу. Число поза безпечним цілим SQLite
 * записав би, а прочитати вже не дав би; довгі переліки й тексти затримали б усіх, бо сервер однопотоковий.
 */
export function checkShape(v: unknown, path = '', depth = 0): void {
  const fail = (message: string) => { throw new ApiError(400, 'validation_error', `Некоректні дані запиту: ${message}`, { errors: [{ path: path || '/', message }] }); };
  if (depth > MAX_DEPTH) fail('завелика вкладеність');
  if (typeof v === 'number' && !(Math.abs(v) <= MAX_NUMBER)) fail('завелике число');
  else if (typeof v === 'string' && v.length > MAX_TEXT) fail('задовгий текст');
  else if (Array.isArray(v)) {
    if (v.length > MAX_LIST) fail('задовгий перелік');
    v.forEach((x, i) => checkShape(x, `${path}/${i}`, depth + 1));
  } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) checkShape(x, `${path}/${k}`, depth + 1);
}

/** Період звіту, дати YYYY-MM-DD включно. */
export function checkReportPeriod(from: string, to: string) {
  if (to < from) throw new ApiError(400, 'bad_range', 'Кінець періоду раніше за початок');
  if ((new Date(to).getTime() - new Date(from).getTime()) / DAY >= MAX_REPORT_DAYS) throw new ApiError(400, 'range_too_long', 'Звіт будується не більше ніж за рік. Оберіть коротший період');
  for (const d of [from, to])
    if (!(Math.abs(new Date(d).getTime() - clock.now().getTime()) <= REPORT_HORIZON_DAYS * DAY)) throw new ApiError(400, 'date_out_of_range', 'Період звіту має бути в межах десяти років від сьогодні');
}
