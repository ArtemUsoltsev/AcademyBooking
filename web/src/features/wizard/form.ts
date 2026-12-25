/** Форма заявки: поля, перетворення в запит до API і назад, спільні для всіх кроків майстра. */
import { DateTime } from 'luxon';
import { type S } from '../../api/client';
import { isAdminLike } from '../../api/queries';
import { dm, hm, isoDate, nowKyiv, toIso } from '../../lib/format';

export type Slot = { room_id: string; date: string; start: string; end: string }; // room_id '*' — зал підбере адміністратор
export const ANY_ROOM = '*';
export const roomLabel = (rooms: S['Room'][], id: string) => (id === ANY_ROOM ? 'зал підбере адміністратор' : rooms.find((r) => r.id === id)?.name ?? '');
/** day '' — перший день заходу; zone '' — автоматично за кількістю людей */
export type ItemSel = { quantity: number; time: string; note: string; zone: string; day?: string; at?: number };
/** Та сама послуга в різні дні чи двічі на день — окремі рядки: ключі «si-coffee», «si-coffee#2», … */
export const itemId = (key: string) => key.split('#')[0];
export const rowsOf = (items: Record<string, ItemSel>, id: string) => Object.entries(items).filter(([k]) => itemId(k) === id);
export const freeKey = (items: Record<string, ItemSel>, id: string) => { if (!items[id]) return id; let n = 2; while (items[`${id}#${n}`]) n++; return `${id}#${n}`; };
export const daysOf = (slots: Slot[]) => [...new Set(slots.map((s) => s.date).filter(goodDate))].sort();
export type Form = {
  title: string; event_format: string; company_id: string;
  resp_name: string; resp_email: string; resp_phone: string;
  participants: number; layout_type: string; layout_note: string;
  equipment: Record<string, number>;
  items: Record<string, ItemSel>;
  dietary_notes: string; notes: string;
  slots: Slot[];
  room_keep: boolean;
  buffer: number; buffer_reason: string; // додатковий час на підготовку залу, хв
  hold: boolean; hold_until: string;
};

export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// час подачі кава-паузи й обіду — крок 15 хв, щоб розводити групи (12:00, 13:15…)
export const MEAL_TIMES = Array.from({ length: 53 }, (_, i) => fromMin(7 * 60 + i * 15));
export const TIMES = Array.from({ length: 29 }, (_, i) => fromMin(7 * 60 + i * 30));
export const STEPS = ['Захід і люди', 'Коли і де', 'Послуги', 'Перевірка'];
export const SAFE = ['title', 'notes', 'responsible', 'dietary_notes', 'layout_note', 'event_format', 'room_keep'];
/** Служби, яким час подачі не потрібен: канцелярію й прибирання роблять до заходу. */
export const NO_TIME = ['cleaning', 'stationery'];
export const BUFFERS = [0, 15, 30, 60, 90, 120, 180, 240];
/** Сервер приймає дати в межах двох років: рік з п'яти цифр, набраний у полі, — помилка, а не дата. */
export const lastDay = () => nowKyiv().plus({ years: 2 }).toISODate()!;
export const goodDate = (d: string) => /^\d{4}-\d\d-\d\d$/.test(d) && DateTime.fromISO(d).isValid && d <= lastDay();
/** Блокування, які виправляють на кроці «Послуги»; решта — на «Коли і де». */
export const stepOfCode = (code: string) => (code.startsWith('MEAL') || code.startsWith('SERVICE') ? 2 : 1);

/** Дата, час і зал з адреси — лише якщо вони справжні: посилання могли зіпсувати. */
export function emptyForm(me: S['Me'], sp: URLSearchParams, rooms: S['Room'][], firstDay: string): Form {
  const today = nowKyiv().toISODate()!;
  const asked = sp.get('date') ?? '';
  const date = goodDate(asked) && asked >= today ? asked : firstDay;
  const start = TIMES.includes(sp.get('start') ?? '') ? sp.get('start')! : '10:00';
  const room = rooms.some((r) => r.id === sp.get('room') && r.kind === 'bookable') ? sp.get('room')! : '';
  const end = fromMin(Math.min(21 * 60, toMin(start) + 180));
  return {
    title: '', event_format: '', company_id: isAdminLike(me) ? '' : me.user.company?.id ?? '',
    resp_name: me.user.full_name, resp_email: me.user.email ?? '', resp_phone: '',
    participants: 20, layout_type: '', layout_note: '', equipment: {}, items: {}, dietary_notes: '', notes: '',
    slots: [{ room_id: room, date, start, end }], room_keep: false, buffer: 0, buffer_reason: '', hold: false, hold_until: '',
  };
}

export function fromDetail(b: S['BookingDetail']): Form {
  const first = b.slots.map((s) => isoDate(s.start_at)).sort()[0];
  const items: Record<string, ItemSel> = {};
  for (const i of b.items ?? []) {
    if (!i.service_item_id) continue;
    const day = i.serve_at ? isoDate(i.serve_at) : '';
    items[freeKey(items, i.service_item_id)] = { quantity: i.quantity ?? 1, time: i.serve_at ? hm(i.serve_at) : '', note: i.note ?? '', zone: i.zone_id ?? '', day: day === first ? '' : day };
  }
  return {
    title: b.title, event_format: b.event_format ?? '', company_id: b.company?.id ?? '',
    resp_name: b.responsible?.name ?? b.responsible_name ?? '', resp_email: b.responsible?.email ?? '', resp_phone: b.responsible?.phone ?? '',
    participants: b.participants, layout_type: b.layout_type ?? '', layout_note: b.layout_note ?? '',
    equipment: Object.fromEntries((b.equipment ?? []).map((e) => [e.equipment_type_id, e.quantity])),
    items,
    dietary_notes: b.dietary_notes ?? '', notes: b.notes ?? '',
    // копія заявки приходить без днів: даємо один порожній, щоб було куди вписати дату
    slots: b.slots.length ? b.slots.map((s) => ({ room_id: s.room_id ?? ANY_ROOM, date: isoDate(s.start_at!), start: hm(s.start_at), end: hm(s.end_at) })) : [{ room_id: '', date: '', start: '10:00', end: '13:00' }],
    room_keep: !!b.room_keep, buffer: b.buffer_extension_min ?? 0, buffer_reason: b.buffer_extension_reason ?? '', hold: false, hold_until: '',
  };
}

export function toInput(f: Form, ref?: S['Reference']): S['BookingFields'] {
  const kind = ref?.companies.find((c) => c.id === f.company_id)?.kind === 'external' ? 'external' : 'internal';
  const days = daysOf(f.slots); // дні могли додати не по порядку
  const dayOf = (s: ItemSel) => (s.day && days.includes(s.day) ? s.day : days[0]);
  return {
    title: f.title.trim(), event_kind: kind, event_format: f.event_format || undefined, company_id: f.company_id || null,
    responsible: { name: f.resp_name.trim(), email: f.resp_email.trim() || null, phone: f.resp_phone.trim() || null },
    participants: f.participants, layout_type: f.layout_type || null, layout_note: f.layout_note.trim() || null,
    equipment: Object.entries(f.equipment).filter(([, q]) => q > 0).map(([equipment_type_id, quantity]) => ({ equipment_type_id, quantity })),
    items: Object.entries(f.items).map(([key, s]) => ({
      service_item_id: itemId(key), quantity: s.quantity, note: s.note.trim() || null,
      serve_at: s.time && dayOf(s) ? toIso(dayOf(s), s.time) : null, zone_id: s.zone || null,
    })),
    buffer_extension_min: f.buffer || null, buffer_extension_reason: f.buffer ? f.buffer_reason?.trim() || null : null,
    dietary_notes: f.dietary_notes.trim() || null, notes: f.notes.trim() || null,
    room_keep: f.room_keep && f.slots.some((s) => s.room_id && s.room_id !== ANY_ROOM),
    slots: f.slots.filter((s) => s.room_id && goodDate(s.date) && s.start && s.end).map((s) => ({ room_id: s.room_id === ANY_ROOM ? null : s.room_id, start_at: toIso(s.date, s.start), end_at: toIso(s.date, s.end) })),
  };
}

export const FORM_LABEL: Partial<Record<keyof Form, string>> = {
  title: 'Назва', event_format: 'Формат', company_id: 'Компанія', resp_name: 'Відповідальна особа', resp_email: 'Пошта', resp_phone: 'Телефон',
  participants: 'Учасники', layout_type: 'Розстановка', layout_note: 'Примітка до розстановки', equipment: 'Техніка', items: 'Послуги',
  dietary_notes: 'Харчові обмеження', notes: 'Коментар', slots: 'Зал і час', room_keep: 'Зберегти саме цей зал', buffer: 'Додатковий час на підготовку', buffer_reason: 'Навіщо додатковий час',
};
/** Значення поля форми словами — щоб порівняти своє з чужим. */
export function fieldText(f: Form, k: keyof Form, refd: S['Reference'], rooms: S['Room'][]): string {
  const v = f[k];
  if (k === 'slots') return f.slots.map((s) => `${dm(toIso(s.date, s.start))} ${s.start}–${s.end}, ${roomLabel(rooms, s.room_id)}`).join('; ') || 'не вказано';
  if (k === 'items') return Object.entries(f.items).map(([key, s]) => `${refd.service_items.find((i) => i.id === itemId(key))?.name ?? 'послуга'}: ${s.quantity}${s.day ? `, ${dm(toIso(s.day, '12:00'))}` : ''}${s.time ? ` о ${s.time}` : ''}`).join('; ') || 'немає';
  if (k === 'equipment') return Object.entries(f.equipment).filter(([, q]) => q > 0).map(([id, q]) => `${refd.equipment_types.find((e) => e.id === id)?.name ?? 'техніка'}: ${q}`).join('; ') || 'немає';
  if (k === 'layout_type') return refd.layouts.find((l) => l.code === v)?.name ?? 'не вказано';
  if (k === 'company_id') { const c = refd.companies.find((x) => x.id === v); return c?.short_name ?? c?.name ?? 'не вказано'; }
  if (typeof v === 'boolean') return v ? 'так' : 'ні';
  if (k === 'buffer') return v ? `${v} хв` : 'немає';
  return String(v) || 'не вказано';
}

/** Поля, що відрізняються від збереженої заявки: саме їх надсилаємо як запит на зміну. */
export function diffPatch(b: S['BookingDetail'], input: S['BookingFields']) {
  const before = toInput(fromDetail(b));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (k === 'event_kind' || k === 'company_id') continue;
    if (JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k])) out[k] = v;
  }
  return out as S['BookingPatch'];
}
