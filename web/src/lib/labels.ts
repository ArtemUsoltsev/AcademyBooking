/** Людські підписи кодів з контракту. */
import type { Role, S } from '../api/client';

export const STATUS: Record<S['BookingStatus'], string> = {
  draft: 'Чернетка',
  pending: 'На погодженні',
  tentative: 'Резерв',
  confirmed: 'Погоджено', // одне слово для дії адміністратора і статусу (ux-copy P1-5)
  completed: 'Проведено',
  rejected: 'Відхилено',
  cancelled: 'Скасовано',
};

export const ROLE: Record<Role, string> = {
  admin: 'Адміністратор',
  admin_deputy: 'Заступник адміністратора',
  academy_staff: 'Фахівець Академії',
  customer: 'HR бізнесу',
  provider: 'Виконавець служби',
  viewer: 'Керівник',
};

export const SR_STATUS: Record<S['ServiceRequest']['status'], string> = {
  planned: 'Заплановано',
  sent: 'Надіслано',
  accepted: 'Прийнято',
  problem: 'Проблема',
  done: 'Виконано',
  cancelled: 'Скасовано',
};

export const EQ_STATUS: Record<S['EquipmentStatus'], string> = {
  working: 'Працює',
  reported: 'Повідомили про несправність',
  repair: 'У ремонті',
  awaiting_parts: 'Чекає запчастин',
  written_off: 'Списано',
};

export const ISSUE_STATUS: Record<S['Issue']['status'], string> = {
  new: 'Нове',
  confirmed: 'Підтверджено',
  rejected: 'Відхилено',
  fixed: 'Виправлено',
};

export const VIA: Record<string, string> = {
  invite: 'за особистим посиланням',
  email_link: 'за посиланням з листа',
  guest: 'гостьовий вхід',
  dev: 'локальний запуск',
  system: 'автоматично',
};

export const CHANGE_STATUS: Record<string, string> = {
  pending: 'Чекає рішення',
  approved: 'Погоджено',
  rejected: 'Відхилено',
  closed: 'Закрито',
};

export const FIELD: Record<string, string> = {
  title: 'Назва',
  participants: 'Учасників',
  slots: 'Час і зал',
  layout_type: 'Розстановка',
  layout_note: 'Коментар до розстановки',
  equipment: 'Техніка',
  buffer_extension_min: 'Час на підготовку залу',
  items: 'Послуги',
  notes: 'Коментар',
  dietary_notes: 'Харчові обмеження',
  responsible: 'Відповідальна особа',
  event_format: 'Формат',
  event_kind: 'Вид заходу',
  company_id: 'Компанія',
  room_keep: 'Не переносити в інший зал',
};
