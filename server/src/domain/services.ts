// Запити на послуги: які створюються з бронювання, коли йдуть службі, як змінюються (docs/11-lifecycle.md, розділ 6).
import { planMeals } from './meals.ts';
import { json, newId, parse, type Db } from '../db/db.ts';
import type { Actor } from './access.ts';
import { audit } from './journal.ts';
import { adminIds, mayMail, notifyUsers, providerIds, realMailEnabled } from './notify.ts';
import { getSettings } from './settings.ts';
import { addMinutes, atKyiv, kyiv, kyivDate, nowIso, WorkCalendar } from './time.ts';
import { ApiError, badState, notFound } from './errors.ts';
import { count, participantsText, quantityText, quote, REQUEST_STATE_WHY, seatsText } from './text.ts';

export interface RequestItem { name: string; quantity: number | null; serve_at?: string | null; until?: string | null; place?: string | null; note?: string | null; service_item_id?: string | null }
interface BookingLike {
  id: string; number: string; title: string; event_kind: string; participants: number; layout_type: string | null;
  equipment_json: string; items_json: string; dietary_notes: string | null; status: string; notes: string | null;
  responsible_name: string; responsible_phone: string | null;
}
interface SlotLike { room_id: string | null; start_at: string; end_at: string }

const LAYOUT_NAMES: Record<string, string> = {
  theater: 'Театр', classroom: 'Клас', u_shape: 'П-подібна', islands: 'Острівці', banquet: 'Банкет', boardroom: 'Переговорна', cocktail: 'Фуршет',
};
export const isLayout = (t: string) => Object.hasOwn(LAYOUT_NAMES, t);
export const layoutName = (t: string | null) => (t ? LAYOUT_NAMES[t] ?? t : null);

/** Які запити потрібні бронюванню зараз: код служби → позиції. */
export function desiredRequests(db: Db, b: BookingLike, slots: SlotLike[]): Map<string, RequestItem[]> {
  const out = new Map<string, RequestItem[]>();
  const add = (code: string, it: RequestItem) => out.set(code, [...(out.get(code) ?? []), it]);

  for (const e of parse<{ equipment_type_id: string; quantity: number }[]>(b.equipment_json, [])) {
    const t = db.get<{ name: string }>('SELECT name FROM equipment_types WHERE id = $id', { id: e.equipment_type_id });
    add('tech', { name: t?.name ?? 'Обладнання', quantity: e.quantity });
  }
  if (b.layout_type) {
    const nonDefault = slots.some((s) => s.room_id && !db.get('SELECT 1 FROM room_layouts WHERE room_id = $r AND layout_type = $l AND is_default = 1', { r: s.room_id, l: b.layout_type }));
    if (nonDefault) add('furniture', { name: `Розстановка «${layoutName(b.layout_type)}»`, quantity: b.participants });
  }
  const itemsIn = parse<{ service_item_id: string; quantity?: number; serve_at?: string; note?: string; zone_id?: string | null }[]>(b.items_json, []);
  for (const it of itemsIn) {
    const si = db.get<{ name: string; code: string; pack_label: string | null }>(
      'SELECT i.name, t.code, i.pack_label FROM service_items i JOIN service_types t ON t.id = i.service_type_id WHERE i.id = $id', { id: it.service_item_id });
    const meal = planMeals(db, [it], b.participants)[0]; // та сама позиція може повторюватися: кава двічі на день або щодня
    if (si) add(si.code, {
      name: si.pack_label ? `${si.name} (${si.pack_label})` : si.name, quantity: it.quantity ?? b.participants, serve_at: it.serve_at ?? null,
      until: meal?.end_at ?? null, place: meal?.zone.name ?? null, note: it.note ?? null, service_item_id: it.service_item_id,
    });
  }
  if (slots.length) add('cleaning', { name: 'Прибирання після заходу', quantity: null, note: out.has('catering') ? 'Був кейтеринг' : null });
  if (b.event_kind === 'external') add('security', { name: 'Пропуски для гостей', quantity: b.participants });
  return out;
}

function schedule(db: Db, code: string, slots: SlotLike[], items: RequestItem[]) {
  const st = db.get<{ id: string; lead_working_days: number; name: string }>('SELECT id, lead_working_days, name FROM service_types WHERE code = $c', { c: code });
  if (!st) throw new ApiError(500, 'service_type_missing', `Немає служби ${code}`);
  const cal = new WorkCalendar(db);
  const first = slots.map((s) => s.start_at).sort()[0];
  const day = kyivDate(first);
  // позиція може потребувати більше днів, ніж служба загалом (обід — 5, кава — 3): запит іде за найдовшим строком
  const lead = Math.max(st.lead_working_days, ...items.map((i) => (i.service_item_id && db.get<{ n: number }>('SELECT min_lead_working_days AS n FROM service_items WHERE id = $id', { id: i.service_item_id })?.n) || 0));
  // прибирання — у день заходу о 08:00; до раннього заходу — напередодні, інакше служба дізнається запізно
  const send = code === 'cleaning' ? (first < atKyiv(day, '10:00') ? atKyiv(cal.shiftWorkingDays(day, -1), '15:00') : atKyiv(day, '08:00')) : atKyiv(cal.shiftWorkingDays(day, -lead), '09:00');
  let changeDeadline: string | null = null;
  for (const it of items) {
    if (!it.service_item_id) continue;
    const si = db.get<{ change_until_working_days: number }>('SELECT change_until_working_days FROM service_items WHERE id = $id', { id: it.service_item_id });
    if (!si) continue;
    const d = atKyiv(cal.shiftWorkingDays(day, -si.change_until_working_days), '17:00');
    if (!changeDeadline || d < changeDeadline) changeDeadline = d;
  }
  return { st, send, changeDeadline };
}

/**
 * До якого часу чекаємо відповіді служби чи постачальника: строк у робочих годинах, але не пізніше, ніж за accept_before_event_hours
 * до початку [П-47]. Якщо часу вже менше — до середини того, що лишилося: сигнал має прийти, поки ще можна щось зробити.
 */
export function acceptDue(db: Db, now: string, slaHours: number, firstStart: string | undefined) {
  const sla = new WorkCalendar(db).addWorkingHours(now, slaHours);
  if (!firstStart || firstStart <= now) return sla;
  const latest = addMinutes(firstStart, -getSettings(db).accept_before_event_hours * 60);
  const half = new Date((new Date(now).getTime() + new Date(firstStart).getTime()) / 2).toISOString();
  return [sla, latest > now && latest > half ? latest : half].sort()[0];
}
const firstOf = (slots: SlotLike[]) => slots.map((s) => new Date(s.start_at).toISOString()).sort().find((s) => s > nowIso());

/** `code` — служба: харчові обмеження (дані про здоров'я) отримує лише кейтеринг. */
function payload(db: Db, code: string, b: BookingLike, slots: SlotLike[], items: RequestItem[]) {
  return {
    booking_number: b.number,
    title: b.title,
    participants: b.participants,
    layout: layoutName(b.layout_type),
    ...(code === 'catering' ? { dietary_notes: b.dietary_notes } : {}),
    notes: b.notes,
    responsible: { name: b.responsible_name, phone: b.responsible_phone },
    slots: slots.map((s) => ({ room: s.room_id ? db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id: s.room_id })?.name : 'зал підбере адміністратор', start_at: s.start_at, end_at: s.end_at })),
    items,
  };
}

/** Позиція запиту словами: «Кава-пауза стандарт: 53 порції», «Ноутбук: 1 шт.», «Розстановка «Клас»: на 30 осіб». */
export function itemText(db: Db, code: string | null, i: RequestItem) {
  if (!i.quantity) return i.name;
  const unit = i.service_item_id ? db.get<{ unit: string }>('SELECT unit FROM service_items WHERE id = $id', { id: i.service_item_id })?.unit ?? null : null;
  const q = !i.service_item_id && code === 'furniture' ? `на ${seatsText(i.quantity)}`
    : !i.service_item_id && code === 'security' ? count(i.quantity, 'пропуск', 'пропуски', 'пропусків')
    : quantityText(unit, i.quantity);
  return q ? `${i.name}: ${q}` : i.name;
}
export const describeItems = (db: Db, code: string | null, items: RequestItem[]) => items.map((i) =>
  `${itemText(db, code, i)}${i.serve_at ? `, ${kyiv(i.serve_at).toFormat('dd.MM')} ${i.until ? `з ${hm(i.serve_at)} до ${hm(i.until)}` : `о ${hm(i.serve_at)}`}` : ''}${i.place ? `, ${i.place}` : ''}`).join('; ');
/** Крапка в кінці, якщо її ще немає: «2 шт.» уже з крапкою. */
const sentence = (s: string) => (s.endsWith('.') ? s : `${s}.`);
const hm = (iso: string) => kyiv(iso).toFormat('HH:mm');
const when = (slots: SlotLike[]) => {
  const s = [...slots].sort((a, b) => a.start_at.localeCompare(b.start_at))[0];
  return s ? `${kyiv(s.start_at).toFormat('dd.MM')} з ${hm(s.start_at)} до ${hm(s.end_at)}${slots.length > 1 ? ` і ще ${count(slots.length - 1, 'день', 'дні', 'днів')}` : ''}` : '';
};
/** Усі дні заходу з залами — для тексту листа: служба готується до кожного. */
const whereWhen = (p: { slots?: { room?: string; start_at: string; end_at: string }[] }) =>
  (p.slots ?? []).map((s) => `${s.room}, ${kyiv(s.start_at).toFormat('dd.MM')} з ${hm(s.start_at)} до ${hm(s.end_at)}`).join('; ');

/** Узгодити запити з бронюванням після підтвердження або зміни. */
export function syncRequests(db: Db, actor: Actor, b: BookingLike, slots: SlotLike[]) {
  const desired = desiredRequests(db, b, slots);
  const existing = db.all<{ id: string; status: string; items_json: string; code: string; type_name: string; is_manual: number; changes_json: string; channel: string | null; supplier_id: string | null }>(
    `SELECT r.id, r.status, r.items_json, r.is_manual, r.changes_json, r.channel, r.supplier_id, t.code, t.name AS type_name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id
     WHERE r.booking_id = $b AND r.status <> 'cancelled' ORDER BY r.created_at, r.rowid`, { b: b.id });
  const now = nowIso();

  for (const [code, items] of desired) {
    const { st, send, changeDeadline } = schedule(db, code, slots, items);
    const p = payload(db, code, b, slots, items);
    const auto = existing.filter((e) => e.code === code && !e.is_manual);
    const cur = auto.find((e) => e.status !== 'done') ?? auto.at(-1);
    // службі вже нічого робити, а заявку змінили на майбутні дні: виконаний запит лишається, поруч — новий
    const redoDone = cur?.status === 'done' && slots.some((s) => s.end_at > now)
      && payloadChange(db, code, parse(cur.items_json, []), items, parse(db.get<{ p: string }>('SELECT payload_json AS p FROM service_requests WHERE id = $id', { id: cur.id })?.p, {}), p).redo;
    if (!cur || redoDone) {
      // адміністратор скасував цей запит сам: не повертаємо його, доки заявка просить те саме
      if (db.get(`SELECT 1 FROM service_requests WHERE booking_id = $b AND service_type_id = $t AND status = 'cancelled' AND cancelled_by_hand = 1 AND is_manual = 0 AND items_json = $i`,
        { b: b.id, t: st.id, i: json(items) })) continue;
      const id = newId();
      db.insert('service_requests', {
        id, booking_id: b.id, service_type_id: st.id, status: 'planned', items_json: json(items), scheduled_send_at: send,
        change_deadline: changeDeadline, payload_json: json(p), created_at: now,
      });
      if (send <= now) sendRequest(db, actor, id, true);
      continue;
    }
    applyChange(cur, items, send, changeDeadline, p);
  }
  // запити, створені вручну: що саме потрібно, вирішив адміністратор, а зал, день і кількість людей — із заявки
  for (const cur of existing.filter((e) => e.is_manual && e.status !== 'done')) {
    const was = parse<any>(db.get<{ payload_json: string }>('SELECT payload_json FROM service_requests WHERE id = $id', { id: cur.id })?.payload_json, {});
    const items = shiftItems(parse<RequestItem[]>(cur.items_json, []), was?.slots, slots);
    const { send, changeDeadline } = schedule(db, cur.code, slots, items);
    applyChange(cur, items, send, changeDeadline, payload(db, cur.code, b, slots, items));
  }

  /** Запланований запит оновлюємо мовчки, надісланий — позначаємо зміненим і повідомляємо службу. */
  function applyChange(cur: (typeof existing)[number], items: RequestItem[], send: string, changeDeadline: string | null, p: ReturnType<typeof payload>) {
    const code = cur.code;
    const before = parse<RequestItem[]>(cur.items_json, []);
    const oldPayload = parse<any>(db.get<{ payload_json: string }>('SELECT payload_json FROM service_requests WHERE id = $id', { id: cur.id })?.payload_json, {});
    const change = payloadChange(db, code, before, items, oldPayload, p);
    if (!change.redo && !change.info) return;
    if (cur.status === 'planned') {
      db.update('service_requests', cur.id, { items_json: json(items), scheduled_send_at: send, change_deadline: changeDeadline, payload_json: json(p) });
      if (send <= now) sendRequest(db, actor, cur.id, true);
    } else if (['sent', 'accepted', 'problem'].includes(cur.status)) {
      db.update('service_requests', cur.id, {
        items_json: json(items), payload_json: json(p), change_deadline: changeDeadline,
        changed_since_sent: 1, changes_json: json([...parse<unknown[]>(cur.changes_json, []), { at: now, summary: change.summary }]),
        // змінилось те, що служба готує, — запит треба прийняти ще раз; назву, контакт чи коментар — лише повідомляємо
        ...(change.redo ? { status: 'sent', accepted_at: null, accept_due_at: acceptDue(db, now, st_sla(db, code), firstOf(slots)), escalated_at: null } : {}),
      });
      const sup = cur.channel === 'supplier' ? supplierName(db, cur.supplier_id) : null;
      notifyUsers(db, actor, providerIds(db, code), {
        template: 'service_request_changed', subject: `Змінено запит: ${b.title}`,
        lines: [`Запит змінено: ${quote(b.title)} (${b.number}).`, change.summary, `Де і коли: ${whereWhen(p)}.`,
          sup ? `Замовлення виконує постачальник ${quote(sup)}: він отримає зміни, лише коли йому надішлють оновлене замовлення.`
            : change.redo || cur.status === 'sent' ? 'Прийміть зміни в «Моїх завданнях».' : 'Приймати запит ще раз не потрібно.'],
        button: { label: 'Відкрити «Мої завдання»', path: `/tasks?request=${cur.id}`, kind: 'provider' }, entity: { type: 'service_request', id: cur.id },
      });
      if (sup) notifyUsers(db, actor, adminIds(db), {
        template: 'supplier_order_outdated', subject: `Повідомте постачальника про зміну: ${b.title}`,
        lines: [`Заявку ${quote(b.title)} (${b.number}) змінено, а замовлення (${cur.type_name.toLowerCase()}) уже надіслано постачальнику ${quote(sup)}. Сам він про зміну не дізнається.`, change.summary,
          'На картці заявки біля цього запиту натисніть «Замовити інакше» і надішліть постачальнику оновлене замовлення.'],
        button: { label: 'Відкрити заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
      });
    }
  }
  // запити, які більше не потрібні
  for (const e of existing) {
    if (e.is_manual || desired.has(e.code) || e.status === 'done') continue;
    cancelRequest(db, actor, e.id, 'Послугу прибрано із заявки');
  }
  // послугу прибрали із заявки: якщо її замовлять знову, це вже нова потреба, і давнє ручне скасування не діє
  for (const r of db.all<{ id: string; code: string }>(
    `SELECT r.id, t.code FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b AND r.cancelled_by_hand = 1`, { b: b.id }))
    if (!desired.has(r.code)) db.update('service_requests', r.id, { cancelled_by_hand: 0 });
}

/** Захід перенесли — час подачі у запиті зсуваємо так само, як зсунувся початок. */
function shiftItems(items: RequestItem[], was: { start_at: string }[] | undefined, slots: SlotLike[]) {
  const first = (xs: { start_at: string }[]) => xs.map((s) => s.start_at).sort()[0];
  const min = was?.length && slots.length ? (new Date(first(slots)).getTime() - new Date(first(was)).getTime()) / 60000 : 0;
  if (!min) return items;
  const move = (v: string | null | undefined) => (v && !Number.isNaN(new Date(v).getTime()) ? addMinutes(v, min) : v);
  return items.map((i) => ({ ...i, ...(i.serve_at ? { serve_at: move(i.serve_at) } : {}), ...(i.until ? { until: move(i.until) } : {}) }));
}

const st_sla = (db: Db, code: string) => db.get<{ accept_sla_working_hours: number }>('SELECT accept_sla_working_hours FROM service_types WHERE code = $c', { c: code })?.accept_sla_working_hours ?? 8;

const supplierName = (db: Db, id: string | null) => (id ? db.get<{ name: string }>('SELECT name FROM suppliers WHERE id = $id', { id })?.name ?? null : null);

/** Що змінилось для служби: `redo` — те, що вона готує (приймає ще раз), `info` — лише до відома. */
function payloadChange(db: Db, code: string, before: RequestItem[], after: RequestItem[], oldP: any, newP: any) {
  const parts: string[] = [];
  const differs = (k: string) => json(oldP[k]) !== json(newP[k]);
  if (json(oldP.slots) !== json(newP.slots)) parts.push(`зал і час тепер: ${(newP.slots ?? []).map((s: any) => `${s.room}, ${kyiv(s.start_at).toFormat('dd.MM')} з ${hm(s.start_at)} до ${hm(s.end_at)}`).join('; ')}`);
  if (oldP.participants !== newP.participants) parts.push(`учасників було ${oldP.participants}, стало ${newP.participants}`);
  const norm = (xs: RequestItem[]) => json(xs.map((i) => (i.serve_at && !Number.isNaN(Date.parse(i.serve_at)) ? { ...i, serve_at: new Date(i.serve_at).toISOString() } : i)));
  if (norm(before) !== norm(after)) parts.push(`послуги тепер: ${describeItems(db, code, after) || 'немає'}`);
  if (code === 'catering' && differs('dietary_notes')) parts.push(newP.dietary_notes ? `харчові обмеження тепер: ${newP.dietary_notes}` : 'харчових обмежень більше немає');
  const redo = parts.length > 0;
  if (differs('title')) parts.push(`назва тепер: ${quote(newP.title)}`);
  if (differs('responsible')) parts.push(`відповідальна особа тепер: ${newP.responsible?.name ?? ''}${newP.responsible?.phone ? `, ${newP.responsible.phone}` : ''}`);
  if (differs('notes')) parts.push(newP.notes ? `коментар тепер: ${newP.notes}` : 'коментар прибрано');
  return { redo, info: parts.length > 0 && !redo, summary: 'Що змінилось: ' + parts.join('; ') };
}

export function sendRequest(db: Db, actor: Actor, id: string, urgent = false) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name, t.accept_sla_working_hours FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id });
  if (!r) throw notFound('Запит');
  if (r.status !== 'planned') throw badState('Запит уже надіслано або закрито');
  const now = nowIso();
  const b = db.get<any>('SELECT * FROM bookings WHERE id = $id', { id: r.booking_id });
  const slots = db.all<SlotLike>('SELECT room_id, start_at, end_at FROM booking_slots WHERE booking_id = $b ORDER BY start_at', { b: r.booking_id });
  const isUrgent = urgent ? 1 : 0; // терміново — лише коли бронювання підтвердили пізніше строку відправки
  db.update('service_requests', id, {
    status: 'sent', sent_at: now, is_urgent: isUrgent,
    accept_due_at: acceptDue(db, now, r.accept_sla_working_hours, firstOf(slots)),
    payload_json: json(payload(db, r.code, b, slots, parse(r.items_json, []))),
  });
  const items = parse<RequestItem[]>(r.items_json, []);
  const p = payload(db, r.code, b, slots, items);
  const people = providerIds(db, r.code);
  if (!people.length) noProvider(db, actor, r, b);
  notifyUsers(db, actor, people, {
    template: 'service_request_new',
    subject: `${isUrgent ? 'Терміново: ' : ''}${r.type_name} — ${b.title}, ${when(slots)}`,
    lines: [
      `Новий запит для служби «${r.type_name}»${isUrgent ? ' (терміново: заявку погоджено пізно)' : ''}.`,
      `Захід: ${quote(b.title)} (${b.number}), ${participantsText(b.participants)}.`,
      `Де і коли: ${whereWhen(p) || when(slots)}.`,
      sentence(`Що потрібно: ${describeItems(db, r.code, items)}`),
      ...(b.dietary_notes && r.code === 'catering' ? [`Харчові обмеження: ${b.dietary_notes}.`] : []),
      `Відповідальна особа: ${b.responsible_name}${b.responsible_phone ? ', ' + b.responsible_phone : ''}.`,
      'Прийміть запит у «Моїх завданнях» — вхід за кнопкою, без пароля.',
    ],
    button: { label: 'Відкрити «Мої завдання»', path: `/tasks?request=${id}`, kind: 'provider' },
    entity: { type: 'service_request', id },
  });
  audit(db, actor, { category: 'services', action: 'sent', entityType: 'service_request', entityId: id, summary: `Запит «${r.type_name}» надіслано службі${isUrgent ? ' (терміново)' : ''}` });
}

/** У службі немає жодного активного виконавця: лист не прочитає ніхто, тож адміністратор дізнається одразу, а не за строком. */
function noProvider(db: Db, actor: Actor, r: any, b: { id: string; title: string; number: string }) {
  db.update('service_requests', r.id, { escalated_at: nowIso() });
  notifyUsers(db, actor, adminIds(db), {
    template: 'service_no_provider', subject: `Запит нікому отримати: ${r.type_name} — ${b.title}`,
    lines: [`У службі «${r.type_name}» немає активного виконавця, тож запит для заходу ${quote(b.title)} (${b.number}) ніхто не побачить.`, 'Призначте виконавця в «Налаштуваннях» або домовтеся зі службою самі.'],
    button: { label: 'Відкрити заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
  });
}

/** Служба мовчить: нагадати їй і почати строк відповіді заново. */
export function remindRequest(db: Db, actor: Actor, id: string) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name, t.accept_sla_working_hours FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id });
  if (!r) throw notFound('Запит');
  if (r.status !== 'sent') throw badState('Нагадати можна лише про запит, який служба ще не прийняла');
  if (r.channel === 'supplier') throw badState('Це замовлення в постачальника. Зателефонуйте йому або надішліть оновлене замовлення');
  const b = db.get<any>('SELECT * FROM bookings WHERE id = $id', { id: r.booking_id });
  const slots = db.all<SlotLike>('SELECT room_id, start_at, end_at FROM booking_slots WHERE booking_id = $b ORDER BY start_at', { b: r.booking_id });
  db.update('service_requests', id, { accept_due_at: acceptDue(db, nowIso(), r.accept_sla_working_hours, firstOf(slots)), escalated_at: null });
  const people = providerIds(db, r.code);
  if (!people.length) noProvider(db, actor, r, b);
  notifyUsers(db, actor, people, {
    template: 'service_request_reminder', subject: `Нагадування: ${r.type_name} — ${b.title}, ${when(slots)}`,
    lines: [`Запит для служби «${r.type_name}» ще не прийнято.`, `Захід: ${quote(b.title)} (${b.number}), ${participantsText(b.participants)}.`, `Де і коли: ${when(slots)}.`,
      sentence(`Що потрібно: ${describeItems(db, r.code, parse(r.items_json, []))}`), 'Прийміть запит у «Моїх завданнях» або напишіть, що заважає.'],
    button: { label: 'Відкрити «Мої завдання»', path: `/tasks?request=${id}`, kind: 'provider' }, entity: { type: 'service_request', id },
  });
  audit(db, actor, { category: 'services', action: 'reminded', entityType: 'service_request', entityId: id, summary: `Службі «${r.type_name}» нагадано про запит` });
}

/** `byHand` — адміністратор скасував саме цей запит: зміна заявки не має створити його знову. */
export function cancelRequest(db: Db, actor: Actor, id: string, why: string, opts: { byHand?: boolean } = {}) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id });
  if (!r) throw notFound('Запит');
  if (['cancelled', 'done'].includes(r.status)) return;
  db.update('service_requests', id, { status: 'cancelled', cancelled_at: nowIso(), cancelled_by_hand: opts.byHand ? 1 : 0 });
  if (r.status !== 'planned') {
    const b = db.get<any>('SELECT title, number FROM bookings WHERE id = $id', { id: r.booking_id });
    notifyUsers(db, actor, providerIds(db, r.code), {
      template: 'service_request_cancelled', subject: `Скасовано: ${r.type_name} — ${b.title}`,
      lines: [`Запит служби «${r.type_name}» для заходу ${quote(b.title)} (${b.number}) скасовано.`, why],
      button: { label: 'Відкрити «Мої завдання»', path: '/tasks', kind: 'provider' }, entity: { type: 'service_request', id },
    });
    if (r.channel === 'supplier') withdrawOrder(db, actor, r);
  }
  audit(db, actor, { category: 'services', action: 'cancelled', entityType: 'service_request', entityId: id, summary: `Запит «${r.type_name}» скасовано: ${why}` });
}

/** «Виконано» — з останнього дня заходу (за Києвом) і пізніше: завтрашню воду не позначити виконаною сьогодні. */
export function canMarkDone(db: Db, bookingId: string, now = nowIso()) {
  const last = db.get<{ s: string | null }>('SELECT MAX(start_at) AS s FROM booking_slots WHERE booking_id = $b', { b: bookingId })?.s;
  return !last || kyivDate(now) >= kyivDate(last);
}

/** Дії виконавця: прийняти, виконано, проблема. */
export function providerAction(db: Db, actor: Actor, id: string, action: 'accept' | 'done' | 'problem' | 'reopen', comment?: string) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id });
  if (!r) throw notFound('Запит');
  const own = actor.serviceTypeCodes.includes(r.code);
  if (!(actor.perms.has('service.manage') || (actor.perms.has('service.update.own_type') && own))) throw new ApiError(403, 'forbidden', 'Це завдання іншої служби');
  const now = nowIso();
  const allowed: Record<string, string[]> = { accept: ['sent', 'problem'], done: ['sent', 'accepted', 'problem'], problem: ['sent', 'accepted'], reopen: ['done'] };
  if (!allowed[action].includes(r.status)) throw badState(`${REQUEST_STATE_WHY[r.status] ?? 'Стан запиту змінився'}, тому цю дію виконати не можна. Оновіть сторінку`);
  if (action === 'done' && !canMarkDone(db, r.booking_id, now)) throw badState('Позначити виконаним можна в день заходу або пізніше, а багатоденний захід — в останній день');
  if (action === 'reopen') db.update('service_requests', id, { status: 'accepted', done_at: null, done_escalated_at: null });
  if (action === 'accept') db.update('service_requests', id, { status: 'accepted', accepted_at: now, assignee_id: actor.userId, changed_since_sent: 0 });
  if (action === 'done') db.update('service_requests', id, { status: 'done', done_at: now, accepted_at: r.accepted_at ?? now, assignee_id: r.assignee_id ?? actor.userId });
  if (action === 'problem') {
    if (!comment?.trim()) throw new ApiError(400, 'comment_required', 'Опишіть проблему');
    db.update('service_requests', id, { status: 'problem', provider_comment: comment, escalated_at: now });
    const b = db.get<any>('SELECT id, title, number FROM bookings WHERE id = $id', { id: r.booking_id });
    notifyUsers(db, actor, adminIds(db), {
      template: 'service_problem', subject: `Проблема від служби «${r.type_name}»: ${b.title}`,
      lines: [`Служба «${r.type_name}» повідомила про проблему із заходом ${quote(b.title)} (${b.number}).`, `Коментар: ${comment}`],
      button: { label: 'Відкрити заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
    });
  }
  const names = { accept: 'прийнято', done: 'виконано', problem: 'проблема', reopen: 'повернуто в роботу' };
  audit(db, actor, { category: 'services', action, entityType: 'service_request', entityId: id, summary: `Запит «${r.type_name}»: ${names[action]}${comment ? ` (${comment})` : ''}` });
}

/** Ручний запит адміна (позаробочий персонал або будь-яка служба). */
export function createManualRequest(db: Db, actor: Actor, bookingId: string, code: string, items: RequestItem[], sendNow: boolean) {
  const b = db.get<any>('SELECT * FROM bookings WHERE id = $id', { id: bookingId });
  if (!b) throw notFound('Заявку');
  if (!['confirmed', 'tentative'].includes(b.status)) throw badState('Запит службі можна створити лише для погодженої заявки або резерву');
  const slots = db.all<SlotLike>('SELECT room_id, start_at, end_at FROM booking_slots WHERE booking_id = $b ORDER BY start_at', { b: bookingId });
  const { st, send, changeDeadline } = schedule(db, code, slots, items);
  const id = newId();
  db.insert('service_requests', {
    id, booking_id: bookingId, service_type_id: st.id, status: 'planned', items_json: json(items), scheduled_send_at: sendNow ? nowIso() : send,
    change_deadline: changeDeadline, payload_json: json(payload(db, code, b, slots, items)), created_at: nowIso(), is_manual: 1,
  });
  audit(db, actor, { category: 'services', action: 'created', entityType: 'service_request', entityId: id, summary: `Створено запит «${st.name}» вручну` });
  if (sendNow) sendRequest(db, actor, id);
  return id;
}

export function cancelAllForBooking(db: Db, actor: Actor, bookingId: string, why: string) {
  for (const r of db.all<{ id: string }>(`SELECT id FROM service_requests WHERE booking_id = $b AND status NOT IN ('cancelled','done')`, { b: bookingId }))
    cancelRequest(db, actor, r.id, why);
}

export const lateCancelThreshold = (db: Db) => getSettings(db).late_cancellation_working_days;

// ---------- Постачальники [П-44] ----------
// Кейтеринг можна замовити двома шляхами: через Д.Сервіс (служба отримує запит у системі і виконує) або листом напряму
// постачальнику з довідника. Лист складає система з даних заявки; підтвердження постачальника адміністратор позначає вручну.

/** Лист постачальнику — у ту саму чергу пошти. Справжній — лише за дією учасника стенду й на справжню адресу; інакше його видно в «Скриньці демо». */
function mailSupplier(db: Db, actor: Actor, to: string, requestId: string, template: string, subject: string, text: string) {
  const now = nowIso();
  const real = realMailEnabled(db) && isEmail(to) && !isFictional(to) && mayMail(db, actor, { type: 'service_request', id: requestId });
  db.insert('notifications', {
    id: newId(), user_id: null, to_email: to, template, subject, body_text: text,
    link_path: null, link_kind: 'app', button_label: null, entity_type: 'service_request', entity_id: requestId, created_at: now,
    mail_status: real ? 'queued' : 'none', mail_next_at: real ? now : null,
  });
}
const isEmail = (s: string) => /^[^\s@,;:<>()"]+@[^\s@,;:<>()"]+\.[^\s@,;:<>()"]+$/.test(s);
/** Домени з RFC 2606 — для вигаданих постачальників демо-даних, разом з піддоменами (smak.example.com). */
export const isFictional = (s: string) => /[@.](example\.(com|org|net)|example|test|invalid|localhost)$/i.test(s);

/** Замовлення вже в постачальника, а воно більше не потрібне: лист про скасування йому і нагадування адміністраторам. */
function withdrawOrder(db: Db, actor: Actor, r: any) {
  const sup = r.supplier_id ? db.get<any>('SELECT * FROM suppliers WHERE id = $id', { id: r.supplier_id }) : null;
  if (!sup) return;
  const b = db.get<any>('SELECT id, title, number FROM bookings WHERE id = $id', { id: r.booking_id });
  const start = db.get<{ s: string | null }>('SELECT MIN(start_at) AS s FROM booking_slots WHERE booking_id = $b', { b: r.booking_id })?.s;
  const date = start ? kyiv(start).toFormat('dd.MM.yyyy') : '';
  const what = r.type_name.toLowerCase();
  // скасування — туди, куди пішло замовлення: адресу в довіднику могли відтоді змінити
  const to = db.get<{ to_email: string }>(`SELECT to_email FROM notifications WHERE entity_type = 'service_request' AND entity_id = $id AND template = 'supplier_order' ORDER BY created_at DESC, rowid DESC LIMIT 1`, { id: r.id })?.to_email ?? sup.email;
  if (to)
    mailSupplier(db, actor, to, r.id, 'supplier_order_cancelled', `Скасування замовлення: ${what}${date ? ` на ${date}` : ''} — Академія ДТЕК`, [
      `Добрий день${sup.contact_name ? ', ' + sup.contact_name : ''}!`,
      `Академія ДТЕК скасовує замовлення (${what}) для заходу ${quote(b.title)}${date ? `, ${date}` : ''}.`,
      `Номер замовлення в Академії: ${b.number}.`,
      'Будь ласка, підтвердьте скасування відповіддю на цей лист.',
      'З повагою,',
      actor.perms.has('service.manage') && actor.via !== 'system' ? `${actor.name}, Академія ДТЕК${actor.email ? ', ' + actor.email : ''}` : 'Академія ДТЕК',
    ].join('\n'));
  notifyUsers(db, actor, adminIds(db), {
    template: 'supplier_order_withdrawn', subject: `Замовлення в постачальника скасовано: ${b.title}`,
    lines: [`Замовлення (${what}) для заходу ${quote(b.title)} (${b.number}) більше не потрібне.`,
      to ? `Постачальнику ${quote(sup.name)} надіслано лист про скасування. Дочекайтеся підтвердження${sup.phone ? ` або зателефонуйте: ${sup.phone}` : ''}.`
        : `У постачальника ${quote(sup.name)} не вказано пошту. Повідомте його самі${sup.phone ? `: ${sup.phone}` : ''}.`],
    button: { label: 'Відкрити заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
  });
}

export interface OrderInput { channel: 'service' | 'supplier'; supplier_id?: string | null; note?: string | null; preview?: boolean }

export function supplierLetter(db: Db, actor: Actor, requestId: string, supplierId: string, note?: string | null) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id: requestId });
  if (!r) throw notFound('Запит');
  const sup = db.get<any>('SELECT * FROM suppliers WHERE id = $id', { id: supplierId });
  if (!sup || !sup.is_active || sup.service_code !== r.code) throw new ApiError(400, 'bad_supplier', 'Оберіть постачальника цієї послуги зі списку');
  if (!sup.email) throw new ApiError(400, 'supplier_no_email', `У постачальника «${sup.name}» не вказано пошту — додайте її в налаштуваннях`);
  if (!isEmail(sup.email)) throw new ApiError(400, 'supplier_bad_email', `Пошта постачальника «${sup.name}» записана з помилкою — виправте її в налаштуваннях`);
  const b = db.get<any>('SELECT * FROM bookings WHERE id = $id', { id: r.booking_id });
  const slots = db.all<SlotLike>('SELECT room_id, start_at, end_at FROM booking_slots WHERE booking_id = $b ORDER BY start_at', { b: r.booking_id });
  const items = parse<RequestItem[]>(r.items_json, []);
  const first = slots[0];
  const date = first ? kyiv(first.start_at).toFormat('dd.MM.yyyy') : '';
  const people = b.participants;
  const line = (i: RequestItem) => {
    const on = i.serve_at && (slots.length > 1 || kyivDate(i.serve_at) !== kyivDate(first?.start_at ?? i.serve_at)) ? ` ${kyiv(i.serve_at).toFormat('dd.MM')}` : '';
    const time = i.serve_at ? (i.until ? `, подати${on} з ${hm(i.serve_at)} до ${hm(i.until)}` : `, подати${on} о ${hm(i.serve_at)}`) : '';
    return `— ${itemText(db, r.code, i)}${time}${i.place ? `, місце: ${i.place}` : ''}`;
  };
  // той самий постачальник уже має це замовлення: лист має замінити попередній, а не стати другим замовленням
  const again = r.channel === 'supplier' && r.supplier_id === sup.id && r.ordered_at ? kyiv(r.ordered_at).toFormat('dd.MM.yyyy') : null;
  const subject = `${again ? 'Оновлене замовлення' : 'Замовлення'}: ${r.type_name.toLowerCase()} на ${date}, ${participantsText(people)} — Академія ДТЕК`;
  const lines = [
    `Добрий день${sup.contact_name ? ', ' + sup.contact_name : ''}!`,
    `Академія ДТЕК замовляє ${r.type_name.toLowerCase()} для заходу ${quote(b.title)}, ${date}, ${participantsText(people)}.`,
    ...(again ? [`Це оновлене замовлення: воно замінює надіслане ${again}.`] : []),
    `Номер замовлення в Академії: ${b.number}.`,
    'Що потрібно:',
    ...items.map(line),
    ...(b.dietary_notes && r.code === 'catering' ? [`Харчові обмеження: ${b.dietary_notes}.`] : []),
    ...(note?.trim() ? [note.trim()] : []),
    `Контакт на місці: ${b.responsible_name}${b.responsible_phone ? ', ' + b.responsible_phone : ''}.`,
    'Будь ласка, підтвердьте замовлення і вартість відповіддю на цей лист.',
    'З повагою,',
    `${actor.name}, Академія ДТЕК${actor.email ? ', ' + actor.email : ''}`,
  ];
  return { r, sup, b, slots, items, to: sup.email as string, to_name: sup.name as string, subject, text: lines.join('\n'), lines };
}

export function orderRequest(db: Db, actor: Actor, id: string, input: OrderInput) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id });
  if (!r) throw notFound('Запит');
  const own = actor.serviceTypeCodes.includes(r.code);
  if (!(actor.perms.has('service.manage') || (actor.perms.has('service.update.own_type') && own))) throw new ApiError(403, 'forbidden', 'Замовляти може адміністратор або виконавець цієї служби');
  if (['done', 'cancelled'].includes(r.status)) throw badState('Запит уже закрито');
  if (input.channel === 'service') {
    if (input.preview) return { preview: null };
    const fromSupplier = r.channel === 'supplier' && r.status !== 'planned';
    if (fromSupplier) withdrawOrder(db, actor, r);
    // служба цього запиту ще не приймала: повертаємо його на початок і надсилаємо їй зі своїм строком
    db.update('service_requests', id, { channel: 'service', supplier_id: null, ordered_at: null,
      ...(fromSupplier ? { status: 'planned', accepted_at: null, escalated_at: null, assignee_id: null, changed_since_sent: 0 } : {}) });
    if (r.status === 'planned' || fromSupplier) sendRequest(db, actor, id);
    else audit(db, actor, { category: 'services', action: 'channel', entityType: 'service_request', entityId: id, summary: `Запит «${r.type_name}» виконує Д.Сервіс` });
    return { preview: null };
  }
  if (!input.supplier_id) throw new ApiError(400, 'supplier_required', 'Оберіть постачальника');
  const L = supplierLetter(db, actor, id, input.supplier_id, input.note);
  if (input.preview) return { preview: { to: L.to, to_name: L.to_name, subject: L.subject, text: L.text } };
  const now = nowIso();
  if (r.channel === 'supplier' && r.supplier_id && r.supplier_id !== L.sup.id) withdrawOrder(db, actor, r); // попередній постачальник не має готувати
  mailSupplier(db, actor, L.to, id, 'supplier_order', L.subject, L.text);
  db.update('service_requests', id, {
    channel: 'supplier', supplier_id: L.sup.id, ordered_at: now, changed_since_sent: 0,
    // постачальник ще не підтвердив саме це замовлення: чекаємо відповіді зі строком, як від служби
    status: 'sent', sent_at: r.sent_at ?? now, accepted_at: null, escalated_at: null,
    accept_due_at: acceptDue(db, now, st_sla(db, r.code), firstOf(L.slots)),
    ...(r.status === 'planned' ? { payload_json: json(payload(db, r.code, L.b, L.slots, L.items)) } : {}),
  });
  audit(db, actor, { category: 'services', action: 'ordered', entityType: 'service_request', entityId: id, summary: `Замовлення «${r.type_name}» надіслано постачальнику ${L.sup.name} (${L.to})` });
  return { preview: null };
}
