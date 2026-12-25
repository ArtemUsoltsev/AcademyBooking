// Людські тексти сервера: числа з правильними відмінками, лапки, підписи кодів для журналу й листів.
// Одна мапа «код → підпис» на сервері, щоб у журналі, історії заявки й листах не з'являлись сирі коди.

/** Українська множина: 1 учасник, 2 учасники, 5 учасників (11–14 — як 5). */
export function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (!Number.isInteger(n)) return few; // 1,5 години
  if (a >= 11 && a <= 14) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}
export const count = (n: number, one: string, few: string, many: string) => `${n} ${plural(n, one, few, many)}`;

export const participantsText = (n: number) => count(n, 'учасник', 'учасники', 'учасників');
export const personsText = (n: number) => count(n, 'особа', 'особи', 'осіб');
export const eventsText = (n: number) => count(n, 'захід', 'заходи', 'заходів');
export const workDaysText = (n: number) => count(n, 'робочий день', 'робочі дні', 'робочих днів');
export const workHoursText = (n: number) => count(n, 'робоча година', 'робочі години', 'робочих годин');
export const minutesText = (n: number) => `${n} хв`;
/** Після «на»: «на 21 особу», «на 40 осіб». */
export const seatsText = (n: number) => count(n, 'особу', 'особи', 'осіб');
/** Після «до»: «до 21 особи», «до 40 осіб». */
export const upToPersonsText = (n: number) => count(n, 'особи', 'осіб', 'осіб');

/** Назва в лапках «…»; внутрішні «» стають „“, щоб не було «Тренінг «Безпека»». */
export const quote = (s: string | null | undefined) => `«${String(s ?? '').replace(/«/g, '„').replace(/»/g, '“')}»`;

/** «Зал «Unity»» — назви залів мають різний рід, тому слово «зал» попереду. */
export const hall = (name: string) => `зал ${quote(name)}`;
export const Hall = (name: string) => `Зал ${quote(name)}`;

/** Кількість позиції послуги словами: «53 порції», «2 шт.», «3 год». */
export function quantityText(unit: string | null | undefined, n: number) {
  if (unit === 'per_person') return count(n, 'порція', 'порції', 'порцій');
  if (unit === 'per_hour') return count(n, 'година', 'години', 'годин');
  if (unit === 'fixed') return n === 1 ? '' : `${n} шт.`;
  return `${n} шт.`;
}

// ---------- Підписи кодів ----------
export const BOOKING_STATUS: Record<string, string> = {
  draft: 'Чернетка', pending: 'На погодженні', tentative: 'Резерв', confirmed: 'Погоджено',
  completed: 'Проведено', rejected: 'Відхилено', cancelled: 'Скасовано',
};
export const REQUEST_STATUS: Record<string, string> = {
  planned: 'Заплановано', sent: 'Надіслано', accepted: 'Прийнято', problem: 'Проблема', done: 'Виконано', cancelled: 'Скасовано',
};
/** Чому дія виконавця недоступна — за станом запиту. */
export const REQUEST_STATE_WHY: Record<string, string> = {
  planned: 'Запит ще не надіслано службі',
  sent: 'Запит ще не прийнято',
  accepted: 'Запит уже прийнято',
  problem: 'Про проблему вже повідомлено',
  done: 'Запит уже виконано',
  cancelled: 'Запит скасовано',
};
export const EQUIPMENT_STATUS: Record<string, string> = {
  working: 'Працює', reported: 'Повідомили про несправність', repair: 'У ремонті', awaiting_parts: 'Чекає запчастин', written_off: 'Списано',
};
export const ISSUE_RESOLUTION: Record<string, string> = {
  confirmed: 'підтверджено, техніку передано в ремонт', rejected: 'відхилено', fixed: 'закрито: несправність усунено', new: 'повернуто в нові',
};
/** Поля заявки — у знахідному відмінку після «змінено» / «запит на зміну». */
export const BOOKING_FIELD: Record<string, string> = {
  title: 'назва', event_kind: 'тип заходу', event_format: 'формат', company_id: 'замовник', responsible: 'відповідальна особа',
  participants: 'кількість учасників', layout_type: 'розстановка', layout_note: 'коментар до розстановки', equipment: 'техніка',
  items: 'послуги', dietary_notes: 'харчові обмеження', notes: 'коментар', buffer_extension_min: 'подовження буфера',
  buffer_extension_reason: 'причина подовження буфера', room_keep: 'збереження залу', slots: 'зал і час',
};
export const fieldsText = (keys: string[]) =>
  keys.filter((k) => k !== 'acknowledge_warnings').map((k) => BOOKING_FIELD[k] ?? k).join(', ');

/** Налаштування: підпис і одиниця — для журналу дій. */
const hoursText = (v: number) => count(v, 'година', 'години', 'годин');
const keepText = (v: number) => (v ? count(v, 'день', 'дні', 'днів') : 'без обмеження');
export const SETTING_LABEL: Record<string, { label: string; unit?: (v: number) => string }> = {
  buffer_before_default_min: { label: 'буфер до заходу', unit: minutesText },
  buffer_after_default_min: { label: 'буфер після заходу', unit: minutesText },
  working_hours_from: { label: 'початок звичайного часу заходів' },
  working_hours_to: { label: 'кінець звичайного часу заходів' },
  utilization_norm_hours: { label: 'норма завантаження залу', unit: (v) => `${count(v, 'година', 'години', 'годин')} на робочий день` },
  meal_gap_min: { label: 'розрив між групами в зоні харчування', unit: minutesText },
  turnover_warn_min: { label: 'щільна зміна', unit: minutesText },
  office_hours_from: { label: 'початок робочого дня для строків' },
  office_hours_to: { label: 'кінець робочого дня для строків' },
  admin_response_working_hours: { label: 'строк відповіді адміністратора', unit: workHoursText },
  hold_default_working_days: { label: 'резерв за замовчуванням', unit: workDaysText },
  hold_extension_working_days: { label: 'продовження резерву', unit: workDaysText },
  hold_reminder_days_before: { label: 'нагадування про резерв', unit: (v) => `за ${count(v, 'день', 'дні', 'днів')}` },
  late_cancellation_working_days: { label: 'межа пізнього скасування', unit: workDaysText },
  pending_holds_slot: { label: 'заявка на погодженні тримає зал' },
  busy_visibility: { label: 'що бачать інші бізнеси в календарі' },
  provider_link_days: { label: 'строк дії посилання виконавцю', unit: (v) => count(v, 'день', 'дні', 'днів') },
  reliability_attention_late_per_quarter: { label: 'позначка «увага»: пізніх скасувань за квартал' },
  reliability_attention_cancel_share: { label: 'позначка «увага»: частка скасувань', unit: (v) => `${Math.round(v * 100)} %` },
  accept_before_event_hours: { label: 'відповідь служби потрібна до початку заходу', unit: hoursText },
  ready_check_hours: { label: 'перевірка готовності служб до заходу', unit: hoursText },
  done_reminder_hours: { label: 'нагадати про незакритий запит після заходу', unit: hoursText },
  auto_approve_with_warnings: { label: 'без погодження навіть із застереженнями' },
  placement_consent_required: { label: 'згода замовника на перенесення погодженого заходу' },
  keep_notifications_days: { label: 'зберігати сповіщення', unit: keepText },
  keep_audit_days: { label: 'зберігати журнал змін', unit: keepText },
  keep_personal_days: { label: 'зберігати контакти в заявках після заходу', unit: keepText },
  interception_working_days: { label: 'чужий звільнений час зайняли протягом', unit: workDaysText },
};
const VISIBILITY: Record<string, string> = { busy_only: 'лише «зайнято»', titles: 'назва заходу і бізнес' };

export function settingValueText(key: string, v: unknown) {
  if (typeof v === 'boolean') return v ? 'так' : 'ні';
  if (key === 'busy_visibility') return VISIBILITY[String(v)] ?? String(v);
  const unit = SETTING_LABEL[key]?.unit;
  return typeof v === 'number' && unit ? unit(v) : String(v);
}

/** «щільна зміна: було 120 хв, стало 90 хв» */
export function settingChangeText(key: string, before: unknown, after: unknown) {
  const label = SETTING_LABEL[key]?.label ?? key;
  return `${label}: було ${settingValueText(key, before)}, стало ${settingValueText(key, after)}`;
}

/** Зрізи вивантаження Excel — як у меню «Вивантажити в Excel». */
export const EXPORT_CUT: Record<string, string> = {
  bookings: 'Реєстр заявок', events: 'Журнал подій', utilization: 'Завантаження залів',
  cancellations: 'Скасування', reliability: 'Надійність', service_requests: 'Запити службам',
};

/** Ролі в нижньому регістрі для речень: «адміністратор, HR бізнесу». */
export const roleInText = (label: string) => (/^[А-ЯІЇЄҐ][а-яіїєґ']/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);
