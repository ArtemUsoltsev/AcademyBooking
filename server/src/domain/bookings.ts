// Бронювання: створення, надсилання, погодження, резерв, скасування, зміни (docs/11-lifecycle.md, розділи 1–2, 7).
import { json, newId, parse, type Db } from '../db/db.ts';
import { can, need, type Actor } from './access.ts';
import { ApiError, badState, notFound } from './errors.ts';
import { audit, bookingEvent } from './journal.ts';
import { checkMoment, checkServeTimes, checkSlots } from './limits.ts';
import { shiftServeTimes } from './meals.ts';
import { adminIds, customerIds, notifyUsers, providerIds } from './notify.ts';
import { CONTACT, rememberTyped } from './privacy.ts';
import { matchApprovalRules, needsAdminLook, Rules, type CheckResult, type SlotDraft } from './rules.ts';
import { cancelAllForBooking, isLayout, syncRequests } from './services.ts';
import { getSettings } from './settings.ts';
import { count, fieldsText, participantsText, quantityText, quote } from './text.ts';
import { addMinutes, atKyiv, daysBetween, kyiv, kyivDate, nowIso, shiftDays, WorkCalendar } from './time.ts';

export interface BookingInput {
  title: string;
  event_kind?: 'internal' | 'external';
  event_format: string;
  company_id?: string | null;
  responsible?: { user_id?: string | null; name?: string; email?: string | null; phone?: string | null } | null;
  participants: number;
  layout_type?: string | null;
  layout_note?: string | null;
  equipment?: { equipment_type_id: string; quantity: number }[];
  items?: { service_item_id: string; quantity?: number; serve_at?: string | null; note?: string | null; zone_id?: string | null }[];
  dietary_notes?: string | null;
  notes?: string | null;
  buffer_extension_min?: number | null;
  buffer_extension_reason?: string | null;
  /** Бажано зберегти саме цей зал; без позначки адміністратор може перенести захід в інший зал, щоб розмістити всіх */
  room_keep?: boolean;
  slots?: SlotDraft[];
  /** Версія, яку людина бачила (лише при зміні): застаріла — 409 `stale_version` */
  version?: number;
  /** Ключ повтору (лише при створенні): той самий запит удруге повертає вже створену чернетку */
  request_key?: string;
}

export type BookingRow = Record<string, any> & { id: string; status: string; company_id: string; created_by: string };

const ACTIVE = ['draft', 'pending', 'tentative', 'confirmed'];
/** Поля, які замовник змінює сам навіть у підтвердженому бронюванні [П-11]. */
const SAFE_FIELDS = ['title', 'notes', 'responsible', 'dietary_notes', 'layout_note', 'event_format', 'room_keep'];

export const getBooking = (db: Db, id: string) => db.get<BookingRow>('SELECT * FROM bookings WHERE id = $id', { id });
export const getSlots = (db: Db, id: string) =>
  db.all<SlotDraft & { id: string; blocked_from: string; blocked_to: string; buffer_before_min: number; buffer_after_min: number; outcome?: string | null; actual_start_at?: string | null; actual_end_at?: string | null }>(
    'SELECT * FROM booking_slots WHERE booking_id = $id ORDER BY start_at', { id });

const firstStart = (db: Db, id: string) => getSlots(db, id)[0]?.start_at;
const fmtWhen = (slots: { start_at: string; end_at: string }[]) => {
  const s = [...slots].sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())[0];
  if (!s) return 'без дати';
  const extra = slots.length > 1 ? ` і ще ${count(slots.length - 1, 'день', 'дні', 'днів')}` : '';
  return `${kyiv(s.start_at).toFormat('dd.MM')} з ${kyiv(s.start_at).toFormat('HH:mm')} до ${kyiv(s.end_at).toFormat('HH:mm')}${extra}`;
};
const roomNames = (db: Db, slots: { room_id: string | null }[]) =>
  [...new Set(slots.map((s) => (s.room_id ? db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id: s.room_id })?.name : 'зал підбере адміністратор')))].join(', ');

/** Зал у слоті має існувати, а дата — бути розумною: інакше 400 з людським текстом, а не 500 з бази чи вічний підрахунок. */
function validateSlots(db: Db, slots: SlotDraft[] | undefined) {
  checkSlots(slots);
  (slots ?? []).forEach((s, i) => {
    if (s.room_id && !db.get('SELECT 1 FROM rooms WHERE id = $id', { id: s.room_id }))
      throw new ApiError(400, 'room_not_found', `Зал для дня ${i + 1} не знайдено. Оберіть зал зі списку`);
  });
}

/** Коди з довідників: невідома техніка чи зона інакше мовчки перетворилась би на безіменне «Обладнання» або автоматичну зону. */
function checkCodes(db: Db, input: Partial<BookingInput>) {
  for (const e of input.equipment ?? [])
    if (!db.get('SELECT 1 FROM equipment_types WHERE id = $id', { id: e.equipment_type_id })) throw new ApiError(400, 'unknown_equipment', 'Такої техніки немає в довіднику. Оновіть сторінку й оберіть зі списку');
  for (const i of (input.items ?? []) as { zone_id?: string | null }[])
    if (i.zone_id && !db.get('SELECT 1 FROM catering_zones WHERE id = $id', { id: i.zone_id })) throw new ApiError(400, 'unknown_zone', 'Такої зони харчування немає. Оновіть сторінку й оберіть зі списку');
  if (input.layout_type && !isLayout(input.layout_type)) throw new ApiError(400, 'unknown_layout', 'Такої розстановки немає в довіднику');
}

/** Дні й зали для порівняння «чи не перенесли заявку відтоді». */
const slotKeys = (xs: { room_id: string | null; start_at: string; end_at: string }[]) => json(xs.map((s) => [s.room_id, s.start_at, s.end_at]));

const itemsText = (db: Db, items: { service_item_id: string; quantity?: number | null; serve_at?: string | null }[]) =>
  items.map((i) => {
    const si = db.get<{ name: string; unit: string }>('SELECT name, unit FROM service_items WHERE id = $id', { id: i.service_item_id });
    if (!si) return '';
    const q = i.quantity ? quantityText(si.unit, i.quantity) : '';
    return `${q ? `${si.name}: ${q}` : si.name}${i.serve_at ? ` (${kyiv(i.serve_at).toFormat('dd.MM о HH:mm')})` : ''}`;
  }).filter(Boolean).join('; ') || 'немає';

/** Що змінюється в заявці — рядки для листів: «Учасників було 5, стало 7.» */
export function changeLines(db: Db, b: BookingRow, oldSlots: { room_id: string | null; start_at: string; end_at: string }[], ch: Partial<BookingInput>): string[] {
  const out: string[] = [];
  if (ch.participants != null && ch.participants !== b.participants) out.push(`Учасників було ${b.participants}, стало ${ch.participants}.`);
  if (ch.slots) {
    const was = `${roomNames(db, oldSlots)}, ${fmtWhen(oldSlots)}`;
    const now = `${roomNames(db, ch.slots)}, ${fmtWhen(ch.slots)}`;
    if (was !== now) out.push(`Зал і час: було ${was}; стало ${now}.`);
  }
  if (ch.title?.trim() && ch.title.trim() !== b.title) out.push(`Назва: було ${quote(b.title)}, стало ${quote(ch.title.trim())}.`);
  if (ch.items) {
    const was = itemsText(db, parse(b.items_json, []));
    const now = itemsText(db, ch.items);
    if (was !== now) out.push(`Послуги: було ${was}; стало ${now}.`);
  }
  const same = (k: string) => {
    const v = (ch as Record<string, unknown>)[k];
    if (k === 'responsible') return (v as BookingInput['responsible'])?.name === b.responsible_name || (v as BookingInput['responsible'])?.user_id === b.responsible_user_id;
    if (k === 'equipment') return JSON.stringify(v ?? []) === (b.equipment_json ?? '[]');
    if (k === 'room_keep') return !!v === !!b.room_keep;
    return String(v ?? '') === String(b[k] ?? '');
  };
  const rest = Object.keys(ch).filter((k) => !['participants', 'slots', 'title', 'items', 'acknowledge_warnings'].includes(k) && !same(k));
  if (rest.length) out.push(`Також змінено: ${fieldsText(rest)}.`);
  return out;
}

/** Чи бачить людина деталі заходу (назва, контакти, послуги). */
export function canSeeDetails(a: Actor, b: { company_id: string; created_by: string | null; responsible_user_id?: string | null; status?: string; submitted_at?: string | null }) {
  if (b.status === 'draft' || (b.status === 'cancelled' && b.submitted_at === null)) return b.created_by === a.userId; // чернетку, і видалену, бачить лише автор, як і в списку
  return can(a, 'booking.view.all') || b.created_by === a.userId || b.responsible_user_id === a.userId ||
    (can(a, 'booking.view.own_company') && !!a.companyId && b.company_id === a.companyId);
}

/** Людина діє з тим, що бачила: якщо заявку відтоді змінили, спершу показати нове. Без `version` перевірки немає. */
function mustBeFresh(b: BookingRow, version: number | null | undefined) {
  if (version != null && version !== b.version)
    throw new ApiError(409, 'stale_version', 'Заявку тим часом змінили. Перегляньте її і повторіть дію', { version: b.version });
}

function canManageOwn(a: Actor, b: BookingRow) {
  if (can(a, 'booking.approve')) return true;
  return b.created_by === a.userId || (!!a.companyId && b.company_id === a.companyId && (can(a, 'booking.create.own_company')));
}

function nextNumber(db: Db, at: string) {
  const y = kyiv(at).year;
  // найбільше саме число, а не рядок: «10000» за абеткою менше за «9999»
  const last = db.get<{ n: number | null }>(`SELECT MAX(CAST(substr(number, 9) AS INTEGER)) AS n FROM bookings WHERE number LIKE $p`, { p: `AB-${y}-%` })!.n ?? 0;
  return `AB-${y}-${String(last + 1).padStart(4, '0')}`;
}

const badEmail = (s: string) => !/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(s.trim());
const badPhone = (s: string) => s.replace(/\D/g, '').length < 7 || /[a-zа-яіїєґ]/i.test(s.replace(/(доб|вн|ext)\.?/gi, ''));
/** Контакт із помилкою: на нього дзвонитимуть у день заходу. Те, що вже записано (зокрема приховане від гостя), не перевіряємо повторно. */
export function checkContact(r: BookingInput['responsible'], base?: BookingRow) {
  if (r?.email?.trim() && r.email !== base?.responsible_email && r.email !== CONTACT && badEmail(r.email))
    throw new ApiError(400, 'bad_contact', 'Пошта відповідальної особи записана з помилкою: має бути на кшталт name@dtek.com');
  if (r?.phone?.trim() && r.phone !== base?.responsible_phone && r.phone !== CONTACT && badPhone(r.phone))
    throw new ApiError(400, 'bad_contact', 'Телефон відповідальної особи записано з помилкою');
}

/** Порожньо — автор заявки, хоч би хто її правив; лише телефон чи пошта — уточнення до того, хто вже записаний. */
function resolveResponsible(db: Db, a: Actor, r: BookingInput['responsible'], base?: BookingRow) {
  if (r?.user_id) {
    const u = db.get<{ id: string; full_name: string; email: string; phone: string | null }>('SELECT id, full_name, email, phone FROM users WHERE id = $id', { id: r.user_id });
    if (!u) throw new ApiError(400, 'responsible_not_found', 'Відповідальну особу не знайдено');
    return { responsible_user_id: u.id, responsible_name: u.full_name, responsible_email: u.email, responsible_phone: r.phone ?? u.phone };
  }
  // форма надсилає ім'я, пошту й телефон: доки людина та сама, її обліковий запис лишається прив'язаним, інакше вона перестала б отримувати сповіщення
  const author = db.get<{ id: string; full_name: string; email: string }>('SELECT id, full_name, email FROM users WHERE id = $id', { id: base?.created_by ?? a.userId });
  const linked = !r?.name ? null
    : base?.responsible_user_id && r.name === base.responsible_name && (r.email == null || r.email === base.responsible_email || r.email === CONTACT) ? base.responsible_user_id
    : author && r.name === author.full_name && r.email?.toLowerCase() === author.email?.toLowerCase() ? author.id : null;
  if (r?.name) return { responsible_user_id: linked, responsible_name: r.name, responsible_email: r.email ?? null, responsible_phone: r.phone ?? null };
  if (r && base && (r.phone !== undefined || r.email !== undefined))
    return { ...(r.phone !== undefined ? { responsible_phone: r.phone } : {}), ...(r.email !== undefined ? { responsible_email: r.email } : {}) };
  const me = db.get<{ id: string; full_name: string; email: string; phone: string | null }>('SELECT id, full_name, email, phone FROM users WHERE id = $id', { id: base?.created_by ?? a.userId })!;
  return { responsible_user_id: me.id, responsible_name: me.full_name, responsible_email: me.email, responsible_phone: r?.phone ?? me.phone };
}

/** Подовження (або, від адміністратора, скорочення) буфера «до», що вже діє. */
const activeExtension = (b: { buffer_extension_approved?: unknown; [k: string]: any; buffer_extension_min?: number | null }) => (b.buffer_extension_approved ? b.buffer_extension_min ?? 0 : 0);

function writeSlots(db: Db, rules: Rules, bookingId: string, slots: SlotDraft[], extension = 0) {
  const facts = db.all<any>('SELECT room_id, start_at, outcome, actual_start_at, actual_end_at FROM booking_slots WHERE booking_id = $b AND outcome IS NOT NULL', { b: bookingId });
  db.run('DELETE FROM booking_slots WHERE booking_id = $b', { b: bookingId });
  for (const s of slots) {
    const c = rules.computeSlot(s, extension);
    const fact = facts.find((x) => x.room_id === c.room_id && x.start_at === c.start_at);
    db.insert('booking_slots', {
      id: newId(), booking_id: bookingId, room_id: c.room_id, start_at: c.start_at, end_at: c.end_at,
      buffer_before_min: c.buffer_before_min, buffer_after_min: c.buffer_after_min, blocked_from: c.blocked_from, blocked_to: c.blocked_to,
      participants: s.participants ?? null,
      ...(fact ? { outcome: fact.outcome, actual_start_at: fact.actual_start_at, actual_end_at: fact.actual_end_at } : {}),
    });
  }
}

function fieldsFrom(db: Db, a: Actor, input: BookingInput, base?: BookingRow) {
  checkCodes(db, input);
  const kind = input.event_kind ?? base?.event_kind ?? 'internal';
  let companyId = input.company_id ?? base?.company_id ?? a.companyId;
  if (!can(a, 'booking.create.any')) {
    if (kind !== 'internal') throw new ApiError(403, 'external_admin_only', 'Заходи зовнішніх клієнтів бронює адміністратор');
    if (companyId !== a.companyId) throw new ApiError(403, 'own_company_only', 'Можна бронювати лише від свого бізнесу');
  }
  if (!companyId) throw new ApiError(400, 'company_required', 'Вкажіть компанію-замовника');
  const company = db.get<{ kind: string }>('SELECT kind FROM companies WHERE id = $id', { id: companyId });
  if (!company) throw new ApiError(400, 'company_not_found', 'Компанію не знайдено');
  if (kind === 'external' && company.kind !== 'external') throw new ApiError(400, 'company_kind_mismatch', 'Для зовнішнього заходу оберіть зовнішнього клієнта');
  const out: Record<string, any> = {
    title: input.title?.trim() ?? base?.title,
    event_kind: kind,
    event_format: input.event_format ?? base?.event_format,
    company_id: companyId,
    participants: input.participants ?? base?.participants,
  };
  if (!out.title) throw new ApiError(400, 'title_required', 'Вкажіть назву заходу');
  if ((input.buffer_extension_min ?? 0) < 0 && input.buffer_extension_min !== base?.buffer_extension_min && !can(a, 'booking.approve')) throw new ApiError(403, 'forbidden', 'Скоротити час на підготовку залу може лише адміністратор');
  if ('responsible' in input || !base) {
    Object.assign(out, resolveResponsible(db, a, input.responsible, base));
    rememberTyped(db, [a.userId, base?.created_by], input.responsible);
  }
  for (const k of ['layout_type', 'layout_note', 'dietary_notes', 'notes', 'buffer_extension_min', 'buffer_extension_reason'] as const)
    if (k in input) out[k] = input[k] ?? null;
  if ('equipment' in input) out.equipment_json = json(input.equipment ?? []);
  // один запис часу для всіх: «09:30Z» і «09:30:00.000Z» — та сама мить, і служба не має приймати запит удруге
  if ('items' in input) out.items_json = json((input.items ?? []).map((i) => (i.serve_at ? { ...i, serve_at: new Date(i.serve_at).toISOString() } : i)));
  if ('room_keep' in input) out.room_keep = input.room_keep ? 1 : 0;
  // погоджує довшу підготовку той, хто її вписав чи змінив; незмінене значення з форми адміністратора — ще не погодження
  if ('buffer_extension_min' in input && (!base || (input.buffer_extension_min ?? null) !== (base.buffer_extension_min ?? null))) out.buffer_extension_approved = can(a, 'booking.approve') && input.buffer_extension_min ? 1 : 0;
  return out;
}

function checkFor(db: Db, b: BookingRow, slots?: SlotDraft[], opts: { allowPast?: boolean; soft?: boolean; started?: SlotDraft[] } = {}): CheckResult {
  const rules = new Rules(db);
  return rules.check({
    slots: slots ?? getSlots(db, b.id),
    participants: b.participants,
    layout_type: b.layout_type,
    equipment: parse(b.equipment_json, []),
    items: parse(b.items_json, []),
    exclude_booking_id: b.id,
    buffer_extension_min: activeExtension(b),
    allow_past: opts.allowPast,
    soft_conflicts: opts.soft,
    started: opts.started?.map((s) => s.start_at),
  });
}

/**
 * Зал і час не змінюють — чужа заявка, що вже претендує на той самий час, не заважає: вона чекає рішення, а наш захід стоїть.
 * Інакше заявка іншого бізнесу «на розгляді» не давала б погодженому заходу змінити навіть кількість учасників.
 */
function onlyNew(res: CheckResult, was: () => CheckResult): CheckResult {
  if (res.ok) return res;
  const key = (v: { code: string; conflict_booking_id?: string }) => `${v.code}|${v.conflict_booking_id}`;
  const known = new Set(was().violations.filter((v) => ['OVERLAP', 'RELATED_BUSY', 'SHARED_LIMIT'].includes(v.code)).map(key));
  const violations = res.violations.filter((v) => !known.has(key(v)));
  return { ...res, violations, ok: !violations.some((v) => v.level === 'block') };
}

/** Блокування — помилка 409 зі списком порушень; попередження — 409, доки людина їх не підтвердить. */
function enforce(res: CheckResult, acknowledged: boolean) {
  if (!res.ok) throw new ApiError(409, 'conflict', 'Заявку не можна зберегти: є конфлікти', { violations: res.violations });
  const warns = res.violations.filter((v) => v.level === 'warn' && v.code !== 'ALTERNATIVES');
  if (warns.length && !acknowledged)
    throw new ApiError(409, 'warnings_not_acknowledged', 'Є попередження. Перегляньте їх і підтвердіть', { violations: res.violations });
}

export function createBooking(db: Db, a: Actor, input: BookingInput): string {
  need(a, 'booking.create.any', 'booking.create.own_company');
  return db.tx(() => {
    if (input.request_key) {
      const made = db.get<{ id: string; status: string }>('SELECT id, status FROM bookings WHERE created_by = $u AND request_key = $k', { u: a.userId, k: input.request_key });
      if (made?.status === 'draft') return made.id;
      if (made) throw new ApiError(409, 'already_created', 'Цю заявку вже створено раніше. Відкрийте її у списку заявок.', { booking_id: made.id });
    }
    const rules = new Rules(db);
    const now = nowIso();
    const id = newId();
    validateSlots(db, input.slots);
    checkServeTimes(input.items);
    const f = fieldsFrom(db, a, input);
    db.insert('bookings', {
      id, number: nextNumber(db, now), status: 'draft', created_by: a.userId, created_at: now, updated_at: now,
      equipment_json: '[]', items_json: '[]', request_key: input.request_key ?? null, ...f,
    });
    writeSlots(db, rules, id, input.slots ?? [], activeExtension(f));
    bookingEvent(db, a, id, 'created', { firstStart: firstStart(db, id) });
    audit(db, a, { category: 'booking', action: 'created', entityType: 'booking', entityId: id, summary: `Створено чернетку ${quote(f.title)}` });
    return id;
  });
}

export function updateBooking(db: Db, a: Actor, id: string, { version, change_note, ...input }: BookingInput & { acknowledge_warnings?: boolean; change_note?: string | null }, opts: { notify?: boolean; oldSlots?: ReturnType<typeof getSlots> } = {}): string[] {
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b || !canSeeDetails(a, b)) throw notFound('Заявку');
    if (!ACTIVE.includes(b.status)) throw badState('Заявку закрито, змінити її вже не можна');
    const admin = can(a, 'booking.approve');
    if (!admin && !canManageOwn(a, b)) throw new ApiError(403, 'forbidden', 'Змінювати може автор, свій бізнес або адміністратор');
    mustBeFresh(b, version); // до перевірки «лише через запит на зміну»: якщо заявку щойно погодили, форма має це показати
    if (!admin && ['confirmed', 'tentative'].includes(b.status)) {
      const extra = Object.keys(input).filter((k) => !SAFE_FIELDS.includes(k) && k !== 'acknowledge_warnings');
      if (extra.length) throw new ApiError(409, 'change_request_required', 'Зал, час, кількість учасників і послуги погодженої заявки змінюються через запит на зміну', { fields: extra });
    }
    validateSlots(db, input.slots);
    checkServeTimes(input.items);
    const rules = new Rules(db);
    const oldSlots = opts.oldSlots ?? getSlots(db, id); // розміщення дня вже зняло зали зі слотів і передає, як було
    // перенесли лише дні — кава й обід їдуть разом із заходом
    if (input.slots && !input.items) {
      const items = parse<NonNullable<BookingInput['items']>>(b.items_json, []);
      const moved = shiftServeTimes(items, oldSlots, input.slots);
      if (json(moved) !== json(items)) input.items = moved;
    }
    const f = fieldsFrom(db, a, input, b);
    const lines = changeLines(db, b, oldSlots, input);
    const next = { ...b, ...f } as BookingRow;
    const slotsChanged = !!input.slots && JSON.stringify(input.slots.map((s) => [s.room_id, new Date(s.start_at).toISOString(), new Date(s.end_at).toISOString()])) !==
      JSON.stringify(oldSlots.map((s) => [s.room_id, s.start_at, s.end_at]));
    const peopleInSlots = !!input.slots && json(input.slots.map((s) => s.participants ?? null)) !== json(oldSlots.map((s) => s.participants ?? null));
    const extensionChanged = activeExtension(next) !== activeExtension(b);
    // правила перевіряємо, лише коли змінилось те, від чого вони залежать: коментар чи контакт можна виправити й під час заходу
    const matters = slotsChanged || peopleInSlots || extensionChanged || next.participants !== b.participants || (next.layout_type ?? null) !== (b.layout_type ?? null) ||
      next.equipment_json !== b.equipment_json || next.items_json !== b.items_json || (next.buffer_extension_min ?? null) !== (b.buffer_extension_min ?? null);
    // замовник може лишити конфлікт у заявці на погодженні; адміністратор зберігає лише без конфліктів, крім заявок, що ще чекають рішення
    if (b.status !== 'draft' && matters) {
      const opts = { soft: !admin || b.status === 'pending', started: oldSlots };
      const res = checkFor(db, next, input.slots ?? oldSlots, opts);
      enforce(slotsChanged || extensionChanged ? res : onlyNew(res, () => checkFor(db, b, oldSlots, opts)), !!input.acknowledge_warnings);
    }
    db.update('bookings', id, { ...f, updated_at: nowIso(), ...(slotsChanged ? { ready_checked_at: null } : {}),
      ...(input.slots ? { after_hours: input.slots.some((s) => rules.isAfterHours(new Date(s.start_at).toISOString(), new Date(s.end_at).toISOString())) ? 1 : 0 } : {}) });
    if (input.slots || extensionChanged) writeSlots(db, rules, id, input.slots ?? oldSlots, activeExtension(next));
    if (b.status !== 'draft') {
      bookingEvent(db, a, id, slotsChanged ? 'moved' : 'changed', { firstStart: firstStart(db, id), payload: { fields: Object.keys(input) } });
      if (next.responsible_name !== b.responsible_name) bookingEvent(db, a, id, 'responsible_changed', { firstStart: firstStart(db, id) });
      if (b.status === 'confirmed') syncRequests(db, a, getBooking(db, id) as any, getSlots(db, id));
      if (opts.notify !== false && (b.status !== 'pending' || slotsChanged) && b.created_by !== a.userId)
        notifyUsers(db, a, customerIds(db, id), {
          template: 'booking_changed', subject: `Змінено заявку: ${next.title}`,
          lines: [`Адміністратор змінив заявку ${quote(next.title)} (${b.number}).`, ...(lines.length ? lines : [`Тепер: ${roomNames(db, getSlots(db, id))}, ${fmtWhen(getSlots(db, id))}.`]), ...(change_note?.trim() ? [`Причина: ${change_note.trim()}`] : [])],
          button: { label: 'Відкрити заявку', path: `/bookings/${id}` }, entity: { type: 'booking', id },
        });
    }
    if (!admin && openQuestion(b)) settleQuestion(db, a, b, null);
    audit(db, a, { category: 'booking', action: slotsChanged ? 'moved' : 'updated', entityType: 'booking', entityId: id,
      summary: (slotsChanged ? `Змінено зал і час: ${roomNames(db, getSlots(db, id))}, ${fmtWhen(getSlots(db, id))}` : `Змінено: ${fieldsText(Object.keys(input)) || 'дані заявки'}`) + (change_note?.trim() ? `. Причина: ${change_note.trim()}` : ''),
      old: { ...pick(b, Object.keys(f)), slots: oldSlots.map((s) => pick(s, ['room_id', 'start_at', 'end_at'])) }, new: { ...f, slots: input.slots } });
    return lines;
  });
}

const pick = (o: Record<string, any>, keys: string[]) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

/** Що станеться після надсилання: для підказки «Що далі» у майстрі. */
export function previewOutcome(db: Db, a: Actor, b: { event_kind: string; slots: { room_id: string | null; start_at: string }[] }, needsAdmin = false) {
  if (can(a, 'booking.auto_confirm_always')) return { outcome: 'confirmed' as const, rule_ids: [] as string[], respond_by: null };
  if (b.event_kind === 'internal' && !needsAdmin) {
    const rules = matchApprovalRules(db, a.userId, b.slots);
    if (rules) return { outcome: 'auto_confirmed' as const, rule_ids: rules, respond_by: null };
  }
  const s = getSettings(db);
  const respondBy = new WorkCalendar(db).addWorkingHours(nowIso(), s.admin_response_working_hours, s.office_hours_from, s.office_hours_to);
  return { outcome: 'pending' as const, rule_ids: [] as string[], respond_by: respondBy };
}

export function submitBooking(db: Db, a: Actor, id: string, opts: { acknowledge_warnings?: boolean; hold_until?: string | null; version?: number }) {
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b || !canSeeDetails(a, b)) throw notFound('Заявку');
    if (b.status !== 'draft') throw badState('Заявку вже надіслано: надіслати можна лише чернетку');
    if (!canManageOwn(a, b)) throw new ApiError(403, 'forbidden', 'Надіслати може автор або адміністратор');
    mustBeFresh(b, opts.version);
    checkMoment(opts.hold_until, 'Резерв');
    const slots = getSlots(db, id);
    // адміністратор, що підтверджує одразу, розводить конфлікти сам; решта подає і з конфліктом — він піде на погодження
    const direct = can(a, 'booking.auto_confirm_always');
    const checked = direct ? approvedExtension(b) : b;
    const res = checkFor(db, checked, undefined, { soft: !direct });
    enforce(res, !!opts.acknowledge_warnings);
    const needsAdmin = needsAdminLook(res.violations, getSettings(db)) || !!b.buffer_extension_min;
    const now = nowIso();
    const first = slots[0].start_at;
    if (direct) applyExtension(db, b);
    const base = { submitted_at: now, updated_at: now, warnings_acknowledged: opts.acknowledge_warnings ? 1 : 0,
      after_hours: slots.some((s) => new Rules(db).isAfterHours(s.start_at, s.end_at)) ? 1 : 0 };

    if (direct) {
      if (opts.hold_until) {
        const until = holdLimit(new Date(opts.hold_until).toISOString(), first);
        db.update('bookings', id, { ...base, status: 'tentative', hold_until: until, approved_by: a.userId, approved_on_behalf_of: a.onBehalfOf });
        bookingEvent(db, a, id, 'held', { firstStart: first });
        audit(db, a, { category: 'booking', action: 'held', entityType: 'booking', entityId: id, summary: `Поставлено резерв до ${kyiv(until).toFormat('dd.MM')}` });
      } else {
        db.update('bookings', id, { ...base, status: 'confirmed', approved_by: a.userId, approved_on_behalf_of: a.onBehalfOf, approved_at: now });
        bookingEvent(db, a, id, 'approved', { firstStart: first });
        audit(db, a, { category: 'booking', action: 'confirmed', entityType: 'booking', entityId: id, summary: 'Погоджено адміністратором під час створення' });
        syncRequests(db, a, getBooking(db, id) as any, slots);
      }
      return getBooking(db, id)!.status;
    }

    const p = previewOutcome(db, a, { event_kind: b.event_kind, slots }, needsAdmin);
    db.update('bookings', id, { ...base, status: 'pending' });
    bookingEvent(db, a, id, 'submitted', { firstStart: first });
    if (p.outcome === 'auto_confirmed') {
      db.update('bookings', id, { status: 'confirmed', approved_at: now, approval_rule_id: p.rule_ids[0] });
      bookingEvent(db, a, id, 'auto_approved', { firstStart: first, approvalRuleId: p.rule_ids[0] });
      audit(db, a, { category: 'booking', action: 'auto_confirmed', entityType: 'booking', entityId: id, summary: 'Погоджено автоматично за правилом «без погодження»', new: { rules: p.rule_ids } });
      syncRequests(db, a, getBooking(db, id) as any, slots);
      notifyUsers(db, a, adminIds(db), {
        template: 'booking_auto_confirmed', subject: `До відома: погоджено автоматично — ${b.title}`,
        lines: [`Заявку ${quote(b.title)} (${b.number}) погоджено автоматично за правилом «без погодження».`, `${roomNames(db, slots)}, ${fmtWhen(slots)}, ${participantsText(b.participants)}.`, 'Якщо потрібно, ви можете змінити або скасувати її.'],
        button: { label: 'Відкрити заявку', path: `/bookings/${id}` }, entity: { type: 'booking', id },
      });
      return 'confirmed';
    }
    db.update('bookings', id, { respond_by: p.respond_by });
    audit(db, a, { category: 'booking', action: 'submitted', entityType: 'booking', entityId: id, summary: 'Надіслано на погодження' });
    notifyUsers(db, a, adminIds(db), {
      template: 'booking_submitted', subject: `Нова заявка: ${b.title}, ${fmtWhen(slots)}`,
      lines: [`Нова заявка на погодження: ${quote(b.title)} (${b.number}).`, `${roomNames(db, slots)}, ${fmtWhen(slots)}, ${participantsText(b.participants)}.`, `Відповісти до ${kyiv(p.respond_by!).toFormat('dd.MM')} о ${kyiv(p.respond_by!).toFormat('HH:mm')}.`],
      button: { label: 'Переглянути заявку', path: `/bookings/${id}` }, entity: { type: 'booking', id },
    });
    return 'pending';
  });
}

/** Резерв діє в майбутньому й не довше, ніж до початку заходу. */
function holdLimit(until: string, first: string | undefined) {
  if (until <= nowIso()) throw new ApiError(400, 'hold_in_past', 'Резерв можна поставити лише до майбутньої дати');
  return first && first < until ? first : until;
}

const approvedExtension = (b: BookingRow): BookingRow => ({ ...b, buffer_extension_approved: b.buffer_extension_min ? 1 : 0 });
/** Разом із заявкою адміністратор погоджує і прохання про довшу підготовку залу: відтепер вона тримає час. */
function applyExtension(db: Db, b: BookingRow) {
  if (!b.buffer_extension_min || b.buffer_extension_approved) return;
  db.update('bookings', b.id, { buffer_extension_approved: 1 });
  writeSlots(db, new Rules(db), b.id, getSlots(db, b.id), b.buffer_extension_min);
}

/** Двоє адміністраторів вирішують одну заявку: другий має знати, хто й коли встиг. */
function decidedBy(db: Db, b: BookingRow) {
  if (b.status !== 'confirmed' || !b.approved_at) return null;
  const who = b.approved_by && db.get<{ full_name: string }>('SELECT full_name FROM users WHERE id = $id', { id: b.approved_by })?.full_name;
  return `Заявку вже погоджено ${kyiv(b.approved_at).toFormat('dd.MM о HH:mm')}${who ? `, це зробили: ${who}` : ' автоматично'}`;
}

export function approveBooking(db: Db, a: Actor, id: string, opts: { comment?: string | null; acknowledge_warnings?: boolean; version?: number }) {
  need(a, 'booking.approve');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b) throw notFound('Заявку');
    if (!['pending', 'tentative'].includes(b.status)) throw badState(decidedBy(db, b) ?? 'Погодити можна заявку на погодженні або резерв');
    mustBeFresh(b, opts.version);
    enforce(checkFor(db, approvedExtension(b)), !!opts.acknowledge_warnings);
    applyExtension(db, b);
    const now = nowIso();
    db.update('bookings', id, { status: 'confirmed', approved_by: a.userId, approved_on_behalf_of: a.onBehalfOf, approved_at: now, needs_review: 0, updated_at: now });
    const slots = getSlots(db, id);
    bookingEvent(db, a, id, 'approved', { firstStart: slots[0]?.start_at, payload: opts.comment ? { comment: opts.comment } : undefined });
    audit(db, a, { category: 'booking', action: 'approved', entityType: 'booking', entityId: id, summary: `Погоджено${a.onBehalfOf ? ' (за дорученням)' : ''}${opts.comment ? ': ' + opts.comment : ''}` });
    syncRequests(db, a, getBooking(db, id) as any, slots);
    notifyUsers(db, a, customerIds(db, id), {
      template: 'booking_confirmed', subject: `Погоджено: ${b.title}, ${fmtWhen(slots)}`,
      lines: [`Заявку ${quote(b.title)} (${b.number}) погоджено.`, `${roomNames(db, slots)}, ${fmtWhen(slots)}.`, ...(opts.comment ? [`Коментар адміністратора: ${opts.comment}`] : []), 'Запити службам підуть автоматично у свій строк.'],
      button: { label: 'Відкрити заявку', path: `/bookings/${id}` }, entity: { type: 'booking', id },
    });
  });
}

export function rejectBooking(db: Db, a: Actor, id: string, reason: string, version?: number) {
  need(a, 'booking.approve');
  if (!reason?.trim()) throw new ApiError(400, 'reason_required', 'Вкажіть причину відхилення');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b) throw notFound('Заявку');
    if (!['pending', 'tentative'].includes(b.status)) throw badState(decidedBy(db, b) ?? 'Відхилити можна заявку на погодженні або резерв');
    mustBeFresh(b, version);
    const now = nowIso();
    db.update('bookings', id, { status: 'rejected', needs_review: 0, reject_reason: reason, rejected_by: a.userId, rejected_at: now, updated_at: now });
    bookingEvent(db, a, id, 'rejected', { firstStart: firstStart(db, id), payload: { reason } });
    audit(db, a, { category: 'booking', action: 'rejected', entityType: 'booking', entityId: id, summary: `Відхилено: ${reason}` });
    cancelAllForBooking(db, a, id, `Заявку відхилено: ${reason}`); // у резерві могли бути запити, створені вручну
    notifyUsers(db, a, customerIds(db, id), {
      template: 'booking_rejected', subject: `Відхилено: ${b.title}`,
      lines: [`Заявку ${quote(b.title)} (${b.number}) відхилено.`, `Причина: ${reason}`, 'Щоб подати її знову, натисніть «Повторити» на картці заявки й оберіть інший зал або час.'],
      button: { label: 'Відкрити заявку', path: `/bookings/${id}` }, entity: { type: 'booking', id },
    });
  });
}

/** Адміністраторові бракує даних: питання замовнику, заявка лишається на погодженні, а строк відповіді чекає на нього. */
export function askCustomer(db: Db, a: Actor, id: string, text: string, version?: number) {
  need(a, 'booking.approve');
  if (!text?.trim()) throw new ApiError(400, 'text_required', 'Напишіть питання');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b) throw notFound('Заявку');
    if (b.status !== 'pending') throw badState('Питання ставлять до заявки на погодженні');
    mustBeFresh(b, version);
    const now = nowIso();
    db.update('bookings', id, { question: text.trim(), question_by: a.userId, question_at: now, answer: null, answered_at: null, updated_at: now });
    bookingEvent(db, a, id, 'question', { firstStart: firstStart(db, id) });
    audit(db, a, { category: 'booking', action: 'question', entityType: 'booking', entityId: id, summary: `Питання замовнику: ${text.trim()}` });
    notifyUsers(db, a, customerIds(db, id), {
      template: 'booking_question', subject: `Питання щодо заявки: ${b.title}`,
      lines: [`Адміністратор уточнює щодо заявки ${quote(b.title)} (${b.number}):`, text.trim(), 'Дайте відповідь на картці заявки або змініть її. До того заявка чекає.'],
      button: { label: 'Відповісти', path: `/bookings/${id}` }, entity: { type: 'booking', id },
    });
  });
}

const openQuestion = (b: BookingRow) => b.status === 'pending' && !!b.question_at && !b.answered_at;

/** Замовник відповів (словами або зміною заявки): строк відповіді адміністратора рахується заново. */
function settleQuestion(db: Db, a: Actor, b: BookingRow, answer: string | null) {
  const s = getSettings(db);
  const now = nowIso();
  db.update('bookings', b.id, { answer, answered_at: now, respond_overdue_notified: 0, updated_at: now,
    respond_by: new WorkCalendar(db).addWorkingHours(now, s.admin_response_working_hours, s.office_hours_from, s.office_hours_to) });
  bookingEvent(db, a, b.id, 'answered', { firstStart: firstStart(db, b.id) });
  notifyUsers(db, a, adminIds(db), {
    template: 'booking_answered', subject: `Відповідь щодо заявки: ${b.title}`,
    lines: [`Питання щодо заявки ${quote(b.title)} (${b.number}): ${b.question}`, answer ? `Відповідь: ${answer}` : 'Замовник змінив заявку.'],
    button: { label: 'Переглянути заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
  });
}

export function answerQuestion(db: Db, a: Actor, id: string, text: string) {
  if (!text?.trim()) throw new ApiError(400, 'text_required', 'Напишіть відповідь');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b || !canSeeDetails(a, b)) throw notFound('Заявку');
    if (!canManageOwn(a, b)) throw new ApiError(403, 'forbidden', 'Відповісти може автор, свій бізнес або адміністратор');
    if (!openQuestion(b)) throw badState('Питання без відповіді тут немає');
    settleQuestion(db, a, b, text.trim());
    audit(db, a, { category: 'booking', action: 'answered', entityType: 'booking', entityId: id, summary: `Відповідь на питання: ${text.trim()}` });
  });
}

/** Погодили помилково: заявка повертається на погодження, служби отримують скасування запитів, замовник — лист. */
export function reopenBooking(db: Db, a: Actor, id: string, reason: string, version?: number) {
  need(a, 'booking.approve');
  if (!reason?.trim()) throw new ApiError(400, 'reason_required', 'Вкажіть, чому погодження відкликано');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b) throw notFound('Заявку');
    if (b.status !== 'confirmed' || (firstStart(db, id) ?? '') <= nowIso()) throw badState('Відкликати погодження можна лише до початку заходу');
    if (db.get(`SELECT 1 FROM change_requests WHERE booking_id = $b AND status = 'pending'`, { b: id })) throw badState('Спершу вирішіть запит на зміну цієї заявки');
    mustBeFresh(b, version);
    const s = getSettings(db);
    const now = nowIso();
    cancelAllForBooking(db, a, id, `Погодження відкликано: ${reason.trim()}`);
    db.update('bookings', id, { status: 'pending', approved_by: null, approved_on_behalf_of: null, approved_at: null, approval_rule_id: null, respond_overdue_notified: 0, change_reminded_at: null, ready_checked_at: null,
      respond_by: new WorkCalendar(db).addWorkingHours(now, s.admin_response_working_hours, s.office_hours_from, s.office_hours_to), updated_at: now });
    bookingEvent(db, a, id, 'reopened', { firstStart: firstStart(db, id), payload: { reason: reason.trim() } });
    audit(db, a, { category: 'booking', action: 'reopened', entityType: 'booking', entityId: id, summary: `Погодження відкликано: ${reason.trim()}` });
    notifyUsers(db, a, customerIds(db, id), {
      template: 'booking_reopened', subject: `Погодження відкликано: ${b.title}`,
      lines: [`Заявка ${quote(b.title)} (${b.number}) знову чекає погодження.`, `Причина: ${reason.trim()}`, 'Зал поки лишається за вами. Рішення надійде окремим листом.'],
      button: { label: 'Відкрити заявку', path: `/bookings/${id}` }, entity: { type: 'booking', id },
    });
  });
}

export function holdBooking(db: Db, a: Actor, id: string, holdUntil?: string | null, version?: number) {
  need(a, 'booking.tentative');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b) throw notFound('Заявку');
    if (b.status !== 'pending') throw badState('Поставити резерв можна лише для заявки на погодженні');
    mustBeFresh(b, version);
    enforce(checkFor(db, approvedExtension(b)), true);
    checkMoment(holdUntil, 'Резерв');
    const s = getSettings(db);
    const until = holdLimit(holdUntil ? new Date(holdUntil).toISOString() : atKyiv(new WorkCalendar(db).shiftWorkingDays(kyivDate(nowIso()), s.hold_default_working_days), '18:00'), firstStart(db, id));
    applyExtension(db, b);
    db.update('bookings', id, { status: 'tentative', hold_until: until, updated_at: nowIso() });
    bookingEvent(db, a, id, 'held', { firstStart: firstStart(db, id) });
    audit(db, a, { category: 'booking', action: 'held', entityType: 'booking', entityId: id, summary: `Поставлено резерв до ${kyiv(until).toFormat('dd.MM')} о ${kyiv(until).toFormat('HH:mm')}` });
    notifyUsers(db, a, customerIds(db, id), {
      template: 'booking_held', subject: `Резерв до ${kyiv(until).toFormat('dd.MM')}: ${b.title}`,
      lines: [`Для заявки ${quote(b.title)} (${b.number}) зал тримаємо в резерві до ${kyiv(until).toFormat('dd.MM')} о ${kyiv(until).toFormat('HH:mm')}.`, 'Адміністратор погодить заявку або зв\'яжеться з вами.'],
      button: { label: 'Відкрити заявку', path: `/bookings/${id}` }, entity: { type: 'booking', id },
    });
  });
}

export function extendHold(db: Db, a: Actor, id: string) {
  need(a, 'booking.tentative');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b) throw notFound('Заявку');
    if (b.status !== 'tentative') throw badState('Продовжити можна лише резерв: заявка вже не в резерві');
    const s = getSettings(db);
    const from = b.hold_until && b.hold_until > nowIso() ? b.hold_until : nowIso();
    const first = firstStart(db, id);
    if (first && (first <= nowIso() || b.hold_until === first)) throw badState('Довше резерв не продовжити: він уже діє до самого початку заходу. Погодьте заявку або відхиліть її');
    const until = holdLimit(atKyiv(new WorkCalendar(db).shiftWorkingDays(kyivDate(from), s.hold_extension_working_days), '18:00'), first);
    db.update('bookings', id, { hold_until: until, hold_extensions: (b.hold_extensions ?? 0) + 1, needs_review: 0, updated_at: nowIso() });
    bookingEvent(db, a, id, 'hold_extended', { firstStart: firstStart(db, id) });
    audit(db, a, { category: 'booking', action: 'hold_extended', entityType: 'booking', entityId: id, summary: `Резерв продовжено до ${kyiv(until).toFormat('dd.MM')}` });
  });
}

export function cancelBooking(db: Db, a: Actor, id: string, reasonId?: string | null, comment?: string | null) {
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b || !canSeeDetails(a, b)) throw notFound('Заявку');
    if (!ACTIVE.includes(b.status)) throw badState('Заявку вже закрито');
    const ownCompany = !!a.companyId && b.company_id === a.companyId && can(a, 'booking.cancel.own_company');
    if (!(can(a, 'booking.cancel.any') || ownCompany || (b.created_by === a.userId && b.status === 'draft')))
      throw new ApiError(403, 'forbidden', 'Скасувати може адміністратор або замовник свого бізнесу');
    // чернетку видаляють без причини: її бачив лише автор, у статистику скасувань вона не йде
    const reason = reasonId ? db.get<{ name: string }>('SELECT name FROM cancellation_reasons WHERE id = $id', { id: reasonId }) : null;
    if (!reason && b.status !== 'draft') throw new ApiError(400, 'reason_required', 'Оберіть причину скасування');
    const s = getSettings(db);
    const first = firstStart(db, id);
    const now = nowIso();
    const late = !!first && ['confirmed', 'tentative'].includes(b.status) &&
      new WorkCalendar(db).workingDaysBefore(now, first) < s.late_cancellation_working_days;
    const sentBefore = db.get<{ n: number }>(`SELECT COUNT(*) n FROM service_requests WHERE booking_id = $b AND status IN ('sent','accepted','problem','done')`, { b: id })!.n;
    db.update('bookings', id, { status: 'cancelled', needs_review: 0, cancel_reason_id: reason ? reasonId : null, cancel_comment: comment ?? null, cancelled_by: a.userId, cancelled_at: now, is_late_cancellation: late ? 1 : 0, updated_at: now });
    const why = reason?.name ?? 'чернетку видалено';
    bookingEvent(db, a, id, 'cancelled', { firstStart: first, isLate: late, payload: { reason: reason?.name ?? null, comment, requests_already_sent: sentBefore } });
    cancelAllForBooking(db, a, id, `Захід скасовано: ${why}`);
    audit(db, a, { category: 'booking', action: 'cancelled', entityType: 'booking', entityId: id,
      summary: b.status === 'draft' ? `Чернетку видалено${reason ? ': ' + reason.name : ''}` : `Скасовано: ${why}${late ? ' (пізнє скасування)' : ''}${comment ? '. ' + comment : ''}` });
    if (b.status !== 'draft') {
      const slots = getSlots(db, id);
      notifyUsers(db, a, [...adminIds(db), ...customerIds(db, id)].filter((u) => u !== a.userId), {
        template: 'booking_cancelled', subject: `Скасовано: ${b.title}, ${fmtWhen(slots)}`,
        lines: [`Заявку ${quote(b.title)} (${b.number}) скасовано.`, `${roomNames(db, slots)}, ${fmtWhen(slots)}.`, `Причина: ${why}${comment ? '. ' + comment : ''}.`, ...(late ? ['Це пізнє скасування: воно буде у звітах.'] : [])],
        button: { label: 'Відкрити заявку', path: `/bookings/${id}` }, entity: { type: 'booking', id },
      });
    }
    return { is_late: late };
  });
}

export function copyBooking(db: Db, a: Actor, id: string): string {
  const b = getBooking(db, id);
  if (!b || !canSeeDetails(a, b)) throw notFound('Заявку');
  const newIdV = createBooking(db, a, {
    title: b.title, event_kind: b.event_kind, event_format: b.event_format, company_id: can(a, 'booking.create.any') ? b.company_id : a.companyId,
    responsible: b.responsible_user_id ? { user_id: b.responsible_user_id } : { name: b.responsible_name, email: b.responsible_email, phone: b.responsible_phone },
    participants: b.participants, layout_type: b.layout_type, layout_note: b.layout_note, equipment: parse(b.equipment_json, []),
    items: parse<any[]>(b.items_json, []).map((i) => ({ ...i, serve_at: null })), dietary_notes: b.dietary_notes, notes: b.notes, slots: [],
  });
  db.update('bookings', newIdV, { copied_from_id: id });
  return newIdV;
}

// ---------- Повторюваний захід ----------
export interface RepeatResult { date: string; booking_id: string | null; number: string | null; status: string | null; problems: { level: string; message: string }[] }

/** Той самий захід в інші дні: кожен повтор — окрема заявка зі своїм погодженням. `preview` — лише показати, що завадить. */
export function repeatBooking(db: Db, a: Actor, id: string, dates: string[], opts: { preview?: boolean; submit?: boolean } = {}): RepeatResult[] {
  need(a, 'booking.create.any', 'booking.create.own_company');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b || !canSeeDetails(a, b)) throw notFound('Заявку');
    if (!canManageOwn(a, b)) throw new ApiError(403, 'forbidden', 'Повторити може автор, свій бізнес або адміністратор');
    const slots = getSlots(db, id);
    if (!slots.length) throw badState('Спершу вкажіть у заявці зал і час: повторювати поки нічого');
    const day0 = kyivDate(slots[0].start_at);
    const items = parse<NonNullable<BookingInput['items']>>(b.items_json, []);
    const series = b.series_id ?? id;
    const direct = can(a, 'booking.auto_confirm_always');
    const taken: string[] = [];
    return [...new Set(dates)].sort().map((date): RepeatResult => {
      const days = daysBetween(day0, date);
      if (!days) throw new ApiError(400, 'bad_date', 'Серед дат повтору є день самого заходу');
      const moved: SlotDraft[] = slots.map((s) => ({ room_id: s.room_id, start_at: shiftDays(s.start_at, days), end_at: shiftDays(s.end_at, days), participants: s.participants }));
      checkSlots(moved);
      const draft: BookingInput = {
        title: b.title, event_kind: b.event_kind, event_format: b.event_format, company_id: can(a, 'booking.create.any') ? b.company_id : a.companyId,
        responsible: b.responsible_user_id ? { user_id: b.responsible_user_id, phone: b.responsible_phone } : { name: b.responsible_name, email: b.responsible_email, phone: b.responsible_phone },
        participants: b.participants, layout_type: b.layout_type, layout_note: b.layout_note, equipment: parse(b.equipment_json, []),
        items: items.map((i) => (i.serve_at ? { ...i, serve_at: shiftDays(i.serve_at, days) } : i)),
        dietary_notes: b.dietary_notes, notes: b.notes, room_keep: !!b.room_keep, slots: moved,
        // скоротити підготовку залу може лише адміністратор: у повторі замовника вона звичайна
        ...((b.buffer_extension_min ?? 0) < 0 && !can(a, 'booking.approve') ? {} : { buffer_extension_min: b.buffer_extension_min, buffer_extension_reason: b.buffer_extension_reason }),
      };
      const res = checkFor(db, { ...b, id: '', items_json: json(draft.items) } as BookingRow, moved, { soft: !direct });
      const problems = res.violations.filter((v) => v.code !== 'ALTERNATIVES').map((v) => ({ level: v.level, message: v.message }));
      if (moved.some((m) => taken.includes(kyivDate(m.start_at)))) problems.push({ level: 'block', message: 'Дні повторів накладаються один на одного' });
      taken.push(...moved.map((m) => kyivDate(m.start_at)));
      if (opts.preview) return { date, booking_id: null, number: null, status: null, problems };
      const made = createBooking(db, a, draft);
      db.update('bookings', made, { copied_from_id: id, series_id: series });
      if (!b.series_id) db.update('bookings', id, { series_id: series });
      const blocked = problems.some((p) => p.level === 'block');
      const status = opts.submit && !blocked ? submitBooking(db, a, made, { acknowledge_warnings: true }) : 'draft';
      return { date, booking_id: made, number: getBooking(db, made)!.number, status, problems };
    });
  });
}

// ---------- Факт після заходу (ТЗ 2.5.4) ----------
export interface OutcomeInput { slots: { slot_id: string; outcome: 'held' | 'not_held'; actual_start_at?: string | null; actual_end_at?: string | null }[]; note?: string | null; version?: number }

/** Адміністратор записує, як було насправді: чи відбувся захід і коли зайшли й вийшли. План у заявці не змінюється. */
export function recordOutcome(db: Db, a: Actor, id: string, input: OutcomeInput) {
  need(a, 'booking.approve');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b) throw notFound('Заявку');
    if (!['confirmed', 'completed'].includes(b.status)) throw badState('Факт записують лише для погодженого або проведеного заходу');
    mustBeFresh(b, input.version);
    const now = nowIso();
    const slots = getSlots(db, id);
    const lines: string[] = [];
    for (const x of input.slots) {
      const s = slots.find((y) => y.id === x.slot_id);
      if (!s) throw notFound('День заходу');
      if (s.start_at > now) throw badState('Цей день заходу ще не почався');
      const held = x.outcome === 'held';
      const from = held && x.actual_start_at ? new Date(x.actual_start_at).toISOString() : null;
      const to = held && x.actual_end_at ? new Date(x.actual_end_at).toISOString() : null;
      const day = kyiv(s.start_at).toFormat('dd.MM');
      if ((from ?? s.start_at) >= (to ?? s.end_at)) throw new ApiError(400, 'bad_range', `${day}: фактичний кінець має бути пізніше за початок`);
      for (const t of [from, to]) if (t && (t < addMinutes(s.start_at, -720) || t > addMinutes(s.end_at, 720) || t > now))
        throw new ApiError(400, 'date_out_of_range', `${day}: фактичний час має бути в минулому й у межах 12 годин від запланованого`);
      db.update('booking_slots', s.id, { outcome: x.outcome, actual_start_at: from, actual_end_at: to });
      lines.push(held ? `${day} відбувся${from || to ? `, фактично з ${kyiv(from ?? s.start_at).toFormat('HH:mm')} до ${kyiv(to ?? s.end_at).toFormat('HH:mm')}` : ' за планом'}` : `${day} не відбувся`);
    }
    db.update('bookings', id, { outcome_note: input.note?.trim() || null, outcome_by: a.userId, outcome_at: now, updated_at: now });
    bookingEvent(db, a, id, 'outcome', { firstStart: slots[0]?.start_at });
    audit(db, a, { category: 'booking', action: 'outcome', entityType: 'booking', entityId: id, summary: `Факт: ${lines.join('; ')}${input.note?.trim() ? '. ' + input.note.trim() : ''}` });
  });
}

// ---------- Запит на зміну від замовника ----------
export function requestChange(db: Db, a: Actor, id: string, { version: _inner, ...changes }: BookingInput, reason?: string | null, version?: number) {
  need(a, 'booking.change_request', 'booking.approve');
  return db.tx(() => {
    const b = getBooking(db, id);
    if (!b || !canSeeDetails(a, b)) throw notFound('Заявку');
    if (!['confirmed', 'tentative'].includes(b.status)) throw badState('Запит на зміну можна подати лише для погодженої заявки або резерву');
    if (!canManageOwn(a, b)) throw new ApiError(403, 'forbidden', 'Запит на зміну може подати замовник свого бізнесу');
    mustBeFresh(b, version);
    if (db.get(`SELECT 1 FROM change_requests WHERE booking_id = $b AND status = 'pending'`, { b: id }))
      throw badState('Уже є запит на зміну, що чекає рішення');
    // ті самі межі, що й для прямої зміни: чужий бізнес і зовнішній захід через запит теж не проходять
    if (!can(a, 'booking.create.any')) {
      if (changes.event_kind && changes.event_kind !== b.event_kind) throw new ApiError(403, 'external_admin_only', 'Вид заходу змінює адміністратор');
      if (changes.company_id && changes.company_id !== b.company_id) throw new ApiError(403, 'own_company_only', 'Передати захід іншому бізнесу може лише адміністратор');
    }
    validateSlots(db, changes.slots);
    checkCodes(db, changes);
    checkServeTimes(changes.items);
    if (changes.slots || changes.participants != null || changes.items || changes.equipment || 'layout_type' in changes) {
      const now = getSlots(db, id);
      const items = changes.items ?? (changes.slots ? shiftServeTimes(parse<any[]>(b.items_json, []), now, changes.slots) : null);
      const found = checkFor(db, { ...b, participants: changes.participants ?? b.participants, ...('layout_type' in changes ? { layout_type: changes.layout_type } : {}),
        ...(items ? { items_json: json(items) } : {}), ...(changes.equipment ? { equipment_json: json(changes.equipment) } : {}) } as BookingRow, changes.slots ?? now, { started: now });
      const res = changes.slots ? found : onlyNew(found, () => checkFor(db, b, now, { started: now }));
      if (!res.ok) throw new ApiError(409, 'conflict', changes.slots ? 'Новий зал або час недоступні' : 'Таку зміну виконати не можна', { violations: res.violations });
    }
    checkContact(changes.responsible, b);
    rememberTyped(db, [a.userId, b.created_by], changes.responsible);
    const crId = newId();
    db.insert('change_requests', { id: crId, booking_id: id, requested_by: a.userId, requested_at: nowIso(), changes_json: json(changes), base_slots_json: slotKeys(getSlots(db, id)), reason: reason ?? null });
    bookingEvent(db, a, id, 'change_requested', { firstStart: firstStart(db, id) });
    audit(db, a, { category: 'booking', action: 'change_requested', entityType: 'booking', entityId: id, summary: `Запит на зміну: ${fieldsText(Object.keys(changes))}${reason ? '. Причина: ' + reason : ''}`, new: changes });
    notifyUsers(db, a, adminIds(db), {
      template: 'change_requested', subject: `Запит на зміну: ${b.title}`,
      lines: [`${a.name} просить змінити заявку ${quote(b.title)} (${b.number}).`, ...changeLines(db, b, getSlots(db, id), changes), ...(reason ? [`Причина: ${reason}`] : [])],
      button: { label: 'Розглянути', path: `/bookings/${id}` }, entity: { type: 'booking', id },
    });
    return crId;
  });
}

/** Запит змінює зал чи час, а заявку після нього вже перенесли. */
export const changeOutdated = (db: Db, cr: { booking_id: string; changes_json: string; base_slots_json: string | null }) =>
  !!cr.base_slots_json && !!parse<BookingInput>(cr.changes_json, {} as BookingInput).slots && cr.base_slots_json !== slotKeys(getSlots(db, cr.booking_id));

/** Погодження з попередженнями — лише після `acknowledged`: інакше 409 зі списком, як і під час погодження заявки. */
export function decideChange(db: Db, a: Actor, crId: string, approve: boolean, note?: string | null, acknowledged = false, version?: number) {
  need(a, 'booking.approve');
  return db.tx(() => {
    const cr = db.get<any>('SELECT * FROM change_requests WHERE id = $id', { id: crId });
    if (!cr) throw notFound('Запит на зміну');
    if (cr.status !== 'pending') throw badState('Запит уже розглянуто');
    const b = getBooking(db, cr.booking_id)!;
    mustBeFresh(b, version);
    const asked = parse<BookingInput>(cr.changes_json, {} as BookingInput);
    // запит просив перенести з одного дня на інший, а заявку відтоді вже перенесли: погодити можна, але свідомо
    if (approve && !acknowledged && changeOutdated(db, cr))
      throw new ApiError(409, 'warnings_not_acknowledged', 'Є попередження. Перегляньте їх і підтвердіть', { violations: [{ code: 'CHANGE_OUTDATED', level: 'warn',
        message: `Після цього запиту заявку вже перенесли. Зараз: ${roomNames(db, getSlots(db, b.id))}, ${fmtWhen(getSlots(db, b.id))}. Погодження поставить зал і час із запиту: ${roomNames(db, asked.slots!)}, ${fmtWhen(asked.slots!)}` }] });
    // після погодження замовник отримує один лист «Зміну погоджено» з тим, що змінилось, а не два
    const changed = approve ? updateBooking(db, a, cr.booking_id, { ...asked, acknowledge_warnings: acknowledged } as any, { notify: false }) : [];
    db.update('change_requests', crId, { status: approve ? 'approved' : 'rejected', decided_by: a.userId, decided_at: nowIso(), decision_note: note ?? null });
    audit(db, a, { category: 'booking', action: approve ? 'change_approved' : 'change_rejected', entityType: 'booking', entityId: b.id, summary: `Запит на зміну ${approve ? 'погоджено' : 'відхилено'}${note ? ': ' + note : ''}` });
    notifyUsers(db, a, [cr.requested_by], {
      template: 'change_decided', subject: `${approve ? 'Зміну погоджено' : 'Зміну відхилено'}: ${b.title}`,
      lines: [`Ваш запит на зміну заявки ${quote(b.title)} (${b.number}) ${approve ? 'погоджено' : 'відхилено'}.`, ...changed, ...(note ? [`Коментар адміністратора: ${note}`] : [])],
      button: { label: 'Відкрити заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
    });
  });
}

/** Дії, доступні людині для цього бронювання (фронт показує лише їх). */
export function allowedActions(db: Db, a: Actor, b: BookingRow): string[] {
  const out: string[] = [];
  const own = canManageOwn(a, b);
  const admin = can(a, 'booking.approve');
  if (b.status === 'draft' && own) out.push('edit', 'submit');
  if (b.status === 'pending' && admin) out.push('approve', 'reject', 'hold', 'edit');
  if (b.status === 'pending' && admin) out.push('ask');
  if (b.status === 'pending' && !admin && own) out.push('edit');
  if (openQuestion(b) && own) out.push('answer');
  if (b.status === 'confirmed' && admin && (firstStart(db, b.id) ?? '') > nowIso()) out.push('reopen');
  if (b.status === 'tentative' && admin) out.push('approve', 'reject', 'extend_hold', 'edit');
  if (b.status === 'confirmed' && admin) out.push('edit', 'add_service_request');
  if (['confirmed', 'tentative'].includes(b.status) && !admin && own) out.push('edit_safe_fields', 'change_request');
  if (admin && ['confirmed', 'completed'].includes(b.status) && getSlots(db, b.id).some((s) => s.end_at <= nowIso())) out.push('record_outcome');
  if (ACTIVE.includes(b.status) && (can(a, 'booking.cancel.any') || (own && (can(a, 'booking.cancel.own_company') || b.status === 'draft')))) out.push('cancel');
  if (can(a, 'booking.create.any') || (own && can(a, 'booking.create.own_company'))) out.push('copy');
  if (b.status !== 'draft' && own && (can(a, 'booking.create.any') || can(a, 'booking.create.own_company')) && firstStart(db, b.id)) out.push('repeat');
  if (admin && db.get(`SELECT 1 FROM change_requests WHERE booking_id = $b AND status = 'pending'`, { b: b.id })) out.push('decide_change');
  return out;
}

export { providerIds };
