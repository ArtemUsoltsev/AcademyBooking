// Запити на послуги: які створюються з бронювання, коли йдуть службі, як змінюються (docs/11-lifecycle.md, розділ 6).
import { planMeals } from './meals.ts';
import { json, newId, parse, type Db } from '../db/db.ts';
import type { Actor } from './access.ts';
import { audit } from './journal.ts';
import { adminIds, notifyUsers, providerIds, realMailEnabled } from './notify.ts';
import { getSettings } from './settings.ts';
import { atKyiv, kyiv, kyivDate, nowIso, WorkCalendar } from './time.ts';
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
  const meals = new Map(planMeals(db, itemsIn, b.participants).map((m) => [m.service_item_id, m]));
  for (const it of itemsIn) {
    const si = db.get<{ name: string; code: string; pack_label: string | null }>(
      'SELECT i.name, t.code, i.pack_label FROM service_items i JOIN service_types t ON t.id = i.service_type_id WHERE i.id = $id', { id: it.service_item_id });
    const meal = meals.get(it.service_item_id);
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
  const send = code === 'cleaning' ? atKyiv(day, '08:00') : atKyiv(cal.shiftWorkingDays(day, -st.lead_working_days), '09:00');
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

function payload(db: Db, b: BookingLike, slots: SlotLike[], items: RequestItem[]) {
  return {
    booking_number: b.number,
    title: b.title,
    participants: b.participants,
    layout: layoutName(b.layout_type),
    dietary_notes: b.dietary_notes,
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
export const describeItems = (db: Db, code: string | null, items: RequestItem[]) => items.map((i) => itemText(db, code, i)).join('; ');
const hm = (iso: string) => kyiv(iso).toFormat('HH:mm');
const when = (slots: SlotLike[]) => {
  const s = [...slots].sort((a, b) => a.start_at.localeCompare(b.start_at))[0];
  return s ? `${kyiv(s.start_at).toFormat('dd.MM')} з ${hm(s.start_at)} до ${hm(s.end_at)}` : '';
};

/** Узгодити запити з бронюванням після підтвердження або зміни. */
export function syncRequests(db: Db, actor: Actor, b: BookingLike, slots: SlotLike[]) {
  const desired = desiredRequests(db, b, slots);
  const existing = db.all<{ id: string; status: string; items_json: string; code: string; is_manual: number; changes_json: string }>(
    `SELECT r.id, r.status, r.items_json, r.is_manual, r.changes_json, t.code FROM service_requests r JOIN service_types t ON t.id = r.service_type_id
     WHERE r.booking_id = $b AND r.status <> 'cancelled'`, { b: b.id });
  const now = nowIso();

  for (const [code, items] of desired) {
    const { st, send, changeDeadline } = schedule(db, code, slots, items);
    const p = payload(db, b, slots, items);
    const cur = existing.find((e) => e.code === code && !e.is_manual);
    if (!cur) {
      const id = newId();
      db.insert('service_requests', {
        id, booking_id: b.id, service_type_id: st.id, status: 'planned', items_json: json(items), scheduled_send_at: send,
        change_deadline: changeDeadline, payload_json: json(p), created_at: now,
      });
      if (send <= now) sendRequest(db, actor, id, true);
      continue;
    }
    const before = parse<RequestItem[]>(cur.items_json, []);
    const oldPayload = parse<any>(db.get<{ payload_json: string }>('SELECT payload_json FROM service_requests WHERE id = $id', { id: cur.id })?.payload_json, {});
    const changed = json(before) !== json(items) || json(oldPayload.slots) !== json(p.slots) || oldPayload.participants !== p.participants;
    if (!changed) continue;
    if (cur.status === 'planned') {
      db.update('service_requests', cur.id, { items_json: json(items), scheduled_send_at: send, change_deadline: changeDeadline, payload_json: json(p) });
      if (send <= now) sendRequest(db, actor, cur.id, true);
    } else if (['sent', 'accepted', 'problem'].includes(cur.status)) {
      const change = { at: now, summary: changeSummary(db, code, before, items, oldPayload, p) };
      db.update('service_requests', cur.id, {
        items_json: json(items), payload_json: json(p), change_deadline: changeDeadline, status: 'sent', accepted_at: null,
        changed_since_sent: 1, changes_json: json([...parse<unknown[]>(cur.changes_json, []), change]),
        accept_due_at: new WorkCalendar(db).addWorkingHours(now, st_sla(db, code)), escalated_at: null,
      });
      notifyUsers(db, providerIds(db, code), {
        template: 'service_request_changed', subject: `Змінено запит: ${b.title}`,
        lines: [`Запит змінено: ${quote(b.title)} (${b.number}).`, change.summary, `Коли: ${when(slots)}.`, 'Прийміть зміни в «Моїх завданнях».'],
        button: { label: 'Відкрити «Мої завдання»', path: `/tasks?request=${cur.id}`, kind: 'provider' }, entity: { type: 'service_request', id: cur.id },
      });
    }
  }
  // запити, які більше не потрібні
  for (const e of existing) {
    if (e.is_manual || desired.has(e.code) || e.status === 'done') continue;
    cancelRequest(db, actor, e.id, 'Послугу прибрано із заявки');
  }
}

const st_sla = (db: Db, code: string) => db.get<{ accept_sla_working_hours: number }>('SELECT accept_sla_working_hours FROM service_types WHERE code = $c', { c: code })?.accept_sla_working_hours ?? 8;

function changeSummary(db: Db, code: string, before: RequestItem[], after: RequestItem[], oldP: any, newP: any) {
  const parts: string[] = [];
  if (json(oldP.slots) !== json(newP.slots)) parts.push(`зал і час тепер: ${(newP.slots ?? []).map((s: any) => `${s.room}, ${kyiv(s.start_at).toFormat('dd.MM')} о ${hm(s.start_at)}`).join('; ')}`);
  if (oldP.participants !== newP.participants) parts.push(`учасників було ${oldP.participants}, стало ${newP.participants}`);
  if (json(before) !== json(after)) parts.push(`послуги тепер: ${describeItems(db, code, after) || 'немає'}`);
  return 'Що змінилось: ' + (parts.join('; ') || 'деталі заходу');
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
    accept_due_at: new WorkCalendar(db).addWorkingHours(now, r.accept_sla_working_hours),
    payload_json: json(payload(db, b, slots, parse(r.items_json, []))),
  });
  const items = parse<RequestItem[]>(r.items_json, []);
  const p = payload(db, b, slots, items);
  notifyUsers(db, providerIds(db, r.code), {
    template: 'service_request_new',
    subject: `${isUrgent ? 'Терміново: ' : ''}${r.type_name} — ${b.title}, ${when(slots)}`,
    lines: [
      `Новий запит для служби «${r.type_name}»${isUrgent ? ' (терміново: заявку погоджено пізно)' : ''}.`,
      `Захід: ${quote(b.title)} (${b.number}), ${participantsText(b.participants)}.`,
      `Де і коли: ${(p.slots ?? []).map((s: any) => `${s.room}, ${kyiv(s.start_at).toFormat('dd.MM')} з ${hm(s.start_at)} до ${hm(s.end_at)}`).join('; ') || when(slots)}.`,
      `Що потрібно: ${describeItems(db, r.code, items)}.`,
      ...(b.dietary_notes && r.code === 'catering' ? [`Харчові обмеження: ${b.dietary_notes}.`] : []),
      `Відповідальна особа: ${b.responsible_name}${b.responsible_phone ? ', ' + b.responsible_phone : ''}.`,
      'Прийміть запит у «Моїх завданнях» — вхід за кнопкою, без пароля.',
    ],
    button: { label: 'Відкрити «Мої завдання»', path: `/tasks?request=${id}`, kind: 'provider' },
    entity: { type: 'service_request', id },
  });
  audit(db, actor, { category: 'services', action: 'sent', entityType: 'service_request', entityId: id, summary: `Запит «${r.type_name}» надіслано службі${isUrgent ? ' (терміново)' : ''}` });
}

export function cancelRequest(db: Db, actor: Actor, id: string, why: string) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id });
  if (!r) throw notFound('Запит');
  if (['cancelled', 'done'].includes(r.status)) return;
  db.update('service_requests', id, { status: 'cancelled', cancelled_at: nowIso() });
  if (r.status !== 'planned') {
    const b = db.get<any>('SELECT title, number FROM bookings WHERE id = $id', { id: r.booking_id });
    notifyUsers(db, providerIds(db, r.code), {
      template: 'service_request_cancelled', subject: `Скасовано: ${r.type_name} — ${b.title}`,
      lines: [`Запит служби «${r.type_name}» для заходу ${quote(b.title)} (${b.number}) скасовано.`, why],
      button: { label: 'Відкрити «Мої завдання»', path: '/tasks', kind: 'provider' }, entity: { type: 'service_request', id },
    });
  }
  audit(db, actor, { category: 'services', action: 'cancelled', entityType: 'service_request', entityId: id, summary: `Запит «${r.type_name}» скасовано: ${why}` });
}

/** «Виконано» — з дня заходу (за Києвом) і пізніше: завтрашню воду не позначити виконаною сьогодні. */
export function canMarkDone(db: Db, bookingId: string, now = nowIso()) {
  const first = db.get<{ s: string | null }>('SELECT MIN(start_at) AS s FROM booking_slots WHERE booking_id = $b', { b: bookingId })?.s;
  return !first || kyivDate(now) >= kyivDate(first);
}

/** Дії виконавця: прийняти, виконано, проблема. */
export function providerAction(db: Db, actor: Actor, id: string, action: 'accept' | 'done' | 'problem', comment?: string) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id });
  if (!r) throw notFound('Запит');
  const own = actor.serviceTypeCodes.includes(r.code);
  if (!(actor.perms.has('service.manage') || (actor.perms.has('service.update.own_type') && own))) throw new ApiError(403, 'forbidden', 'Це завдання іншої служби');
  const now = nowIso();
  const allowed: Record<string, string[]> = { accept: ['sent', 'problem'], done: ['sent', 'accepted', 'problem'], problem: ['sent', 'accepted'] };
  if (!allowed[action].includes(r.status)) throw badState(`${REQUEST_STATE_WHY[r.status] ?? 'Стан запиту змінився'}, тому цю дію виконати не можна. Оновіть сторінку`);
  if (action === 'done' && !canMarkDone(db, r.booking_id, now)) throw badState('Позначити виконаним можна в день заходу або пізніше');
  if (action === 'accept') db.update('service_requests', id, { status: 'accepted', accepted_at: now, assignee_id: actor.userId, changed_since_sent: 0 });
  if (action === 'done') db.update('service_requests', id, { status: 'done', done_at: now, accepted_at: r.accepted_at ?? now, assignee_id: r.assignee_id ?? actor.userId });
  if (action === 'problem') {
    if (!comment?.trim()) throw new ApiError(400, 'comment_required', 'Опишіть проблему');
    db.update('service_requests', id, { status: 'problem', provider_comment: comment, escalated_at: now });
    const b = db.get<any>('SELECT id, title, number FROM bookings WHERE id = $id', { id: r.booking_id });
    notifyUsers(db, adminIds(db), {
      template: 'service_problem', subject: `Проблема від служби «${r.type_name}»: ${b.title}`,
      lines: [`Служба «${r.type_name}» повідомила про проблему із заходом ${quote(b.title)} (${b.number}).`, `Коментар: ${comment}`],
      button: { label: 'Відкрити заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
    });
  }
  const names = { accept: 'прийнято', done: 'виконано', problem: 'проблема' };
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
    change_deadline: changeDeadline, payload_json: json(payload(db, b, slots, items)), created_at: nowIso(), is_manual: 1,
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

export interface OrderInput { channel: 'service' | 'supplier'; supplier_id?: string | null; note?: string | null; preview?: boolean }

export function supplierLetter(db: Db, actor: Actor, requestId: string, supplierId: string, note?: string | null) {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = $id`, { id: requestId });
  if (!r) throw notFound('Запит');
  const sup = db.get<any>('SELECT * FROM suppliers WHERE id = $id', { id: supplierId });
  if (!sup || !sup.is_active || sup.service_code !== r.code) throw new ApiError(400, 'bad_supplier', 'Оберіть постачальника цієї послуги зі списку');
  if (!sup.email) throw new ApiError(400, 'supplier_no_email', `У постачальника «${sup.name}» не вказано пошту — додайте її в налаштуваннях`);
  const b = db.get<any>('SELECT * FROM bookings WHERE id = $id', { id: r.booking_id });
  const slots = db.all<SlotLike>('SELECT room_id, start_at, end_at FROM booking_slots WHERE booking_id = $b ORDER BY start_at', { b: r.booking_id });
  const items = parse<RequestItem[]>(r.items_json, []);
  const first = slots[0];
  const date = first ? kyiv(first.start_at).toFormat('dd.MM.yyyy') : '';
  const people = b.participants;
  const line = (i: RequestItem) => {
    const time = i.serve_at ? (i.until ? `, подати з ${hm(i.serve_at)} до ${hm(i.until)}` : `, подати о ${hm(i.serve_at)}`) : '';
    return `— ${itemText(db, r.code, i)}${time}${i.place ? `, місце: ${i.place}` : ''}`;
  };
  const subject = `Замовлення: ${r.type_name.toLowerCase()} на ${date}, ${participantsText(people)} — Академія ДТЕК`;
  const lines = [
    `Добрий день${sup.contact_name ? ', ' + sup.contact_name : ''}!`,
    `Академія ДТЕК замовляє ${r.type_name.toLowerCase()} для заходу ${quote(b.title)}, ${date}, ${participantsText(people)}.`,
    `Номер замовлення в Академії: ${b.number}.`,
    'Що потрібно:',
    ...items.map(line),
    ...(b.dietary_notes ? [`Харчові обмеження: ${b.dietary_notes}.`] : []),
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
    db.update('service_requests', id, { channel: 'service', supplier_id: null });
    if (r.status === 'planned') sendRequest(db, actor, id);
    else audit(db, actor, { category: 'services', action: 'channel', entityType: 'service_request', entityId: id, summary: `Запит «${r.type_name}» виконує Д.Сервіс` });
    return { preview: null };
  }
  if (!input.supplier_id) throw new ApiError(400, 'supplier_required', 'Оберіть постачальника');
  const L = supplierLetter(db, actor, id, input.supplier_id, input.note);
  if (input.preview) return { preview: { to: L.to, to_name: L.to_name, subject: L.subject, text: L.text } };
  const now = nowIso();
  // лист іде в ту саму чергу пошти; на демо-стенді адреси постачальників вигадані — лист видно лише в «Скриньці демо»
  const real = realMailEnabled(db) && !/@example\.(com|test)$/i.test(L.to);
  db.insert('notifications', {
    id: newId(), user_id: null, to_email: L.to, template: 'supplier_order', subject: L.subject, body_text: L.text,
    link_path: null, link_kind: 'app', button_label: null, entity_type: 'service_request', entity_id: id, created_at: now,
    mail_status: real ? 'queued' : 'none', mail_next_at: real ? now : null,
  });
  db.update('service_requests', id, {
    channel: 'supplier', supplier_id: L.sup.id, ordered_at: now,
    ...(r.status === 'planned' ? { status: 'sent', sent_at: now, payload_json: json(payload(db, L.b, L.slots, L.items)) } : {}),
  });
  audit(db, actor, { category: 'services', action: 'ordered', entityType: 'service_request', entityId: id, summary: `Замовлення «${r.type_name}» надіслано постачальнику ${L.sup.name} (${L.to})` });
  return { preview: null };
}
