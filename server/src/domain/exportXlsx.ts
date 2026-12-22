// Вивантаження в Excel: 6 готових розрізів; перший аркуш — параметри (docs/11-lifecycle.md, розділ 10).
import ExcelJS from 'exceljs';
import { parse, type Db } from '../db/db.ts';
import type { Actor } from './access.ts';
import { dashboard, periodBookings, type StatsFilter } from './stats.ts';
import { kyiv, nowIso } from './time.ts';
import { ApiError } from './errors.ts';
import { describeItems } from './services.ts';

export const EXPORT_CUTS = {
  bookings: 'Реєстр бронювань',
  events: 'Журнал подій',
  utilization: 'Завантаження залів',
  cancellations: 'Скасування',
  reliability: 'Надійність замовників',
  service_requests: 'Запити службам',
} as const;
export type ExportCut = keyof typeof EXPORT_CUTS;

const STATUS: Record<string, string> = {
  draft: 'Чернетка', pending: 'На погодженні', tentative: 'Резерв', confirmed: 'Погоджено', completed: 'Проведено', rejected: 'Відхилено', cancelled: 'Скасовано',
  planned: 'Заплановано', sent: 'Надіслано', accepted: 'Прийнято', problem: 'Проблема', done: 'Виконано',
};
const EVENT: Record<string, string> = {
  created: 'Створено', submitted: 'Надіслано', approved: 'Погоджено', auto_approved: 'Погоджено автоматично', held: 'Резерв', hold_extended: 'Резерв продовжено',
  rejected: 'Відхилено', changed: 'Змінено', moved: 'Перенесено', cancelled: 'Скасовано', completed: 'Проведено', change_requested: 'Запит на зміну',
};
const dt = (iso: string | null) => (iso ? kyiv(iso).toFormat('dd.MM.yyyy HH:mm') : '');

export async function exportXlsx(db: Db, a: Actor, cut: ExportCut, f: StatsFilter, mask?: <T>(v: T) => T): Promise<{ buffer: Buffer; filename: string }> {
  if (!(cut in EXPORT_CUTS)) throw new ApiError(400, 'unknown_cut', 'Невідомий розріз');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'AcademyBooking';
  const params = wb.addWorksheet('Параметри');
  params.columns = [{ header: 'Параметр', key: 'k', width: 28 }, { header: 'Значення', key: 'v', width: 50 }];
  const companyName = f.company_id ? db.get<{ name: string }>("SELECT CASE kind WHEN 'external' THEN name ELSE short_name END AS name FROM companies WHERE id = $id", { id: f.company_id })?.name : 'усі';
  const roomName = f.room_id ? db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id: f.room_id })?.name : 'усі';
  const userName = f.user_id ? db.get<{ full_name: string }>('SELECT full_name FROM users WHERE id = $id', { id: f.user_id })?.full_name : 'усі';
  params.addRows([
    { k: 'Розріз', v: EXPORT_CUTS[cut] },
    { k: 'Період (за датою заходу)', v: `${f.from} — ${f.to}` },
    { k: 'Зал', v: roomName }, { k: 'Бізнес', v: companyName }, { k: 'Людина', v: userName },
    { k: 'Тип заходу', v: f.event_kind === 'external' ? 'зовнішній' : f.event_kind === 'internal' ? 'внутрішній' : 'усі' },
    { k: 'Вивантажив', v: a.name }, { k: 'Коли', v: dt(nowIso()) },
  ]);
  params.getRow(1).font = { bold: true };

  const ws = wb.addWorksheet(EXPORT_CUTS[cut]);
  const bookings = periodBookings(db, f);
  const ids = new Set(bookings.map((b) => b.id));
  const user = (id: string | null) => (id ? db.get<{ full_name: string }>('SELECT full_name FROM users WHERE id = $id', { id })?.full_name ?? '' : 'Система');

  if (cut === 'bookings') {
    ws.columns = [
      { header: 'Номер', key: 'number', width: 14 }, { header: 'Назва', key: 'title', width: 36 }, { header: 'Статус', key: 'status', width: 16 },
      { header: 'Бізнес', key: 'company', width: 16 }, { header: 'Тип', key: 'kind', width: 12 }, { header: 'Формат', key: 'format', width: 14 },
      { header: 'Зал', key: 'room', width: 18 }, { header: 'Початок', key: 'start', width: 17 }, { header: 'Кінець', key: 'end', width: 17 },
      { header: 'Години', key: 'hours', width: 8 }, { header: 'Учасників', key: 'participants', width: 10 }, { header: 'Створив', key: 'author', width: 22 },
      { header: 'Погодив', key: 'approver', width: 22 }, { header: 'Правило без погодження', key: 'rule', width: 12 }, { header: 'Послуги', key: 'services', width: 40 },
      { header: 'Пізнє скасування', key: 'late', width: 10 },
    ];
    for (const b of bookings)
      for (const s of db.all<any>("SELECT s.*, COALESCE(r.name, 'зал не призначено') AS room FROM booking_slots s LEFT JOIN rooms r ON r.id = s.room_id WHERE s.booking_id = $b ORDER BY s.start_at", { b: b.id }))
        ws.addRow({
          number: b.number, title: b.title, status: STATUS[b.status], company: b.company, kind: b.event_kind === 'external' ? 'зовнішній' : 'внутрішній', format: b.event_format,
          room: s.room, start: dt(s.start_at), end: dt(s.end_at), hours: Math.round(((new Date(s.end_at).getTime() - new Date(s.start_at).getTime()) / 3600000) * 10) / 10,
          participants: s.participants ?? b.participants, author: b.author,
          approver: b.approval_rule_id ? 'автоматично' : user(db.get<any>('SELECT approved_by FROM bookings WHERE id = $id', { id: b.id })?.approved_by) + (b.approved_on_behalf_of ? ' (за дорученням)' : ''),
          rule: b.approval_rule_id ? 'так' : '', services: db.all<any>(`SELECT t.name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b AND r.status <> 'cancelled'`, { b: b.id }).map((x) => x.name).join(', '),
          late: b.is_late_cancellation ? 'так' : '',
        });
  }
  if (cut === 'events') {
    ws.columns = [
      { header: 'Коли', key: 'at', width: 17 }, { header: 'Подія', key: 'kind', width: 22 }, { header: 'Номер', key: 'number', width: 14 }, { header: 'Захід', key: 'title', width: 34 },
      { header: 'Хто', key: 'actor', width: 22 }, { header: 'За дорученням', key: 'behalf', width: 22 }, { header: 'Годин до початку', key: 'hours', width: 10 }, { header: 'Пізнє', key: 'late', width: 8 },
    ];
    for (const e of db.all<any>(`SELECT e.*, b.number, b.title FROM booking_events e JOIN bookings b ON b.id = e.booking_id ORDER BY e.at`).filter((e) => ids.has(e.booking_id)))
      ws.addRow({ at: dt(e.at), kind: EVENT[e.kind] ?? e.kind, number: e.number, title: e.title, actor: user(e.actor_id), behalf: e.on_behalf_of ? user(e.on_behalf_of) : '', hours: e.hours_before_start, late: e.is_late ? 'так' : '' });
  }
  if (cut === 'utilization') {
    const d = dashboard(db, f);
    ws.columns = [{ header: 'Зал', key: 'room', width: 20 }, { header: 'Заходів', key: 'events', width: 10 }, { header: 'Заброньовано, год', key: 'booked', width: 16 },
      { header: 'Норма, год', key: 'available', width: 14 }, { header: 'Завантаження, %', key: 'pct', width: 15 }, { header: 'Скасовано, год', key: 'lost', width: 14 }];
    for (const u of d.utilization) ws.addRow({ room: u.room_name, events: u.events, booked: u.booked_hours, available: u.available_hours, pct: u.utilization_pct, lost: u.cancelled_hours });
  }
  if (cut === 'cancellations') {
    ws.columns = [{ header: 'Номер', key: 'number', width: 14 }, { header: 'Захід', key: 'title', width: 34 }, { header: 'Бізнес', key: 'company', width: 16 },
      { header: 'Хто скасував', key: 'who', width: 22 }, { header: 'Коли', key: 'at', width: 17 }, { header: 'Причина', key: 'reason', width: 24 }, { header: 'Коментар', key: 'comment', width: 30 },
      { header: 'Годин до початку', key: 'hours', width: 10 }, { header: 'Пізнє', key: 'late', width: 8 }, { header: 'Запити службам уже надіслано', key: 'sent', width: 12 }];
    for (const b of bookings.filter((b) => b.status === 'cancelled')) {
      const e = db.get<any>(`SELECT * FROM booking_events WHERE booking_id = $b AND kind = 'cancelled'`, { b: b.id });
      const p = parse<any>(e?.payload_json, {});
      ws.addRow({ number: b.number, title: b.title, company: b.company, who: user(db.get<any>('SELECT cancelled_by FROM bookings WHERE id = $id', { id: b.id })?.cancelled_by), at: dt(b.cancelled_at),
        reason: p.reason ?? '', comment: p.comment ?? '', hours: e?.hours_before_start ?? '', late: b.is_late_cancellation ? 'так' : '', sent: p.requests_already_sent ? 'так' : '' });
    }
  }
  if (cut === 'reliability') {
    const d = dashboard(db, f);
    ws.columns = [{ header: 'Хто', key: 'who', width: 26 }, { header: 'Бізнес', key: 'company', width: 16 }, { header: 'Заявок', key: 'submitted', width: 10 },
      { header: 'Скасовано', key: 'cancelled', width: 10 }, { header: 'З них пізно', key: 'late', width: 10 }, { header: 'Скасувань, %', key: 'pct', width: 12 }, { header: 'Увага', key: 'attention', width: 8 }];
    for (const p of d.reliability.people) ws.addRow({ who: p.name, company: p.company, submitted: p.submitted, cancelled: p.cancelled, late: p.late_cancelled, pct: p.cancel_pct, attention: p.attention ? 'так' : '' });
    ws.addRow({});
    for (const c of d.reliability.companies) ws.addRow({ who: `Бізнес: ${c.company}`, company: c.company, submitted: c.submitted, cancelled: c.cancelled, late: c.late_cancelled, pct: c.cancel_pct, attention: c.attention ? 'так' : '' });
  }
  if (cut === 'service_requests') {
    ws.columns = [{ header: 'Служба', key: 'service', width: 20 }, { header: 'Номер', key: 'number', width: 14 }, { header: 'Захід', key: 'title', width: 32 }, { header: 'Статус', key: 'status', width: 14 },
      { header: 'Позиції', key: 'items', width: 36 }, { header: 'Заплановано надіслати', key: 'planned', width: 17 }, { header: 'Надіслано', key: 'sent', width: 17 }, { header: 'Прийняти до', key: 'due', width: 17 },
      { header: 'Прийнято', key: 'accepted', width: 17 }, { header: 'Виконано', key: 'done', width: 17 }, { header: 'Ескалація', key: 'esc', width: 10 }, { header: 'Терміново', key: 'urgent', width: 10 }, { header: 'Коментар служби', key: 'comment', width: 30 }];
    for (const r of db.all<any>(`SELECT r.*, t.code, t.name AS type_name, b.number, b.title FROM service_requests r JOIN service_types t ON t.id = r.service_type_id JOIN bookings b ON b.id = r.booking_id ORDER BY r.scheduled_send_at`).filter((r) => ids.has(r.booking_id)))
      ws.addRow({ service: r.type_name, number: r.number, title: r.title, status: STATUS[r.status] ?? r.status, items: describeItems(db, r.code ?? null, parse<any[]>(r.items_json, [])),
        planned: dt(r.scheduled_send_at), sent: dt(r.sent_at), due: dt(r.accept_due_at), accepted: dt(r.accepted_at), done: dt(r.done_at), esc: r.escalated_at ? 'так' : '', urgent: r.is_urgent ? 'так' : '', comment: r.provider_comment ?? '' });
  }
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  if (ws.columnCount) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
  if (mask) wb.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => { if (typeof cell.value === 'string') cell.value = mask(cell.value); })));
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, filename: `academybooking-${cut}-${f.from}_${f.to}.xlsx` };
}
