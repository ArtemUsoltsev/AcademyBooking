// Довідники й люди, якими керує адміністратор: користувачі, робочий календар, формати заходів, строки служб.
import { json, newId, parse, type Db } from '../db/db.ts';
import { need, ROLE_LABELS, type Actor, type Role } from './access.ts';
import { revokeAccess } from './auth.ts';
import { ApiError, notFound } from './errors.ts';
import { audit } from './journal.ts';
import { checkMoment } from './limits.ts';
import { adminIds, customerIds, notifyUsers } from './notify.ts';
import { isFictional } from './services.ts';
import { quote, roleInText } from './text.ts';
import { atKyiv, kyiv, kyivDate, nowIso, WorkCalendar } from './time.ts';

// ---------- користувачі ----------
export interface UserInput {
  full_name?: string; email?: string; phone?: string | null; position?: string | null; company_id?: string | null;
  roles?: Role[]; service_type_codes?: string[]; is_active?: boolean;
}
export const userView = (db: Db, id: string) => {
  const u = db.get<any>('SELECT * FROM users WHERE id = $id', { id });
  return {
    id: u.id, full_name: u.full_name, email: u.email, phone: u.phone, position: u.position, company_id: u.company_id, is_active: !!u.is_active,
    service_type_codes: parse<string[]>(u.service_type_codes_json, []), kind: u.kind,
    roles: db.all<{ role: Role }>('SELECT role FROM user_roles WHERE user_id = $u', { u: u.id }).map((r) => r.role),
  };
};

/** Тут — лише вигадані люди: за цим переліком на стенд заходить будь-хто, і бачать його всі. Справжніх колег додають як учасників. */
export function saveUser(db: Db, a: Actor, input: UserInput, id: string | null) {
  need(a, 'users.manage');
  return db.tx(() => {
    const before = id ? db.get<any>(`SELECT * FROM users WHERE id = $id AND kind <> 'system'`, { id }) : null;
    if (id && !before) throw notFound('Людину');
    if (before?.kind === 'participant') throw new ApiError(403, 'forbidden', 'Учасників стенду змінюють на сторінці «Стенд»');
    if (id && !Object.keys(input).length) throw new ApiError(400, 'nothing_to_change', 'Немає полів для зміни');
    const roles = input.roles ?? (before ? userView(db, before.id).roles : []);
    const row: Record<string, any> = {};
    if (input.full_name !== undefined) row.full_name = input.full_name.trim();
    if (input.email !== undefined) row.email = input.email.trim().toLowerCase();
    if (row.full_name === '') throw new ApiError(400, 'name_required', 'Вкажіть ім\'я');
    if (row.email && row.email !== before?.email && !isFictional(row.email))
      throw new ApiError(403, 'user_email_people_only', 'На демо-стенді тут заводять лише вигаданих людей: впишіть адресу на example.com. Справжнього колегу додає адміністратор стенду на сторінці «Учасники й дані»');
    if (row.email && db.get('SELECT 1 FROM users WHERE lower(email) = $e AND id <> $id', { e: row.email, id: id ?? '' })) throw new ApiError(409, 'email_taken', 'Людина з такою поштою вже є');
    if (input.company_id && !db.get('SELECT 1 FROM companies WHERE id = $id', { id: input.company_id })) throw new ApiError(400, 'company_not_found', 'Компанію не знайдено');
    for (const c of input.service_type_codes ?? []) if (!db.get('SELECT 1 FROM service_types WHERE code = $c', { c })) throw new ApiError(400, 'unknown_service', 'Невідома служба');
    for (const k of ['phone', 'position', 'company_id'] as const) if (input[k] !== undefined) row[k] = typeof input[k] === 'string' ? input[k]!.trim() || null : null;
    if (input.service_type_codes) row.service_type_codes_json = json([...new Set(input.service_type_codes)]);
    if (input.is_active !== undefined) row.is_active = input.is_active;
    // без адміністратора ніхто не погодить заявку й не поверне права
    const staysAdmin = roles.includes('admin') && (input.is_active ?? !!(before?.is_active ?? 1));
    if (before && !staysAdmin && userView(db, before.id).roles.includes('admin') && before.is_active) {
      if (id === a.userId) throw new ApiError(409, 'last_admin', 'Забрати права адміністратора в себе не можна. Попросіть іншого адміністратора');
      if (!db.get(`SELECT 1 FROM users u JOIN user_roles r ON r.user_id = u.id AND r.role = 'admin' WHERE u.is_active = 1 AND u.id <> $id`, { id })) throw new ApiError(409, 'last_admin', 'Це єдиний адміністратор. Спершу призначте іншого');
    }
    const uid = id ?? `u-${newId().slice(0, 12)}`;
    if (before) db.update('users', uid, row);
    else db.insert('users', { id: uid, company_id: null, ...row, kind: 'persona', created_at: nowIso() } as any);
    if (input.roles) {
      db.run('DELETE FROM user_roles WHERE user_id = $u', { u: uid });
      for (const r of new Set(input.roles)) db.insert('user_roles', { user_id: uid, role: r });
      // сесії з відібраною роллю закриваємо одразу
      db.run('DELETE FROM sessions WHERE user_id = $u AND active_role NOT IN (SELECT role FROM user_roles WHERE user_id = $u)', { u: uid });
      if (!input.roles.includes('provider')) revokeAccess(db, uid);
    }
    if (input.is_active === false) revokeAccess(db, uid, { all: true });
    const v = userView(db, uid);
    audit(db, a, { category: 'users', action: before ? 'updated' : 'created', entityType: 'user', entityId: uid,
      summary: `${before ? 'Змінено' : 'Додано'} людину ${v.full_name}: ${v.roles.map((r) => roleInText(ROLE_LABELS[r])).join(', ') || 'без ролей'}${v.is_active ? '' : ', доступ вимкнено'}` });
    return v;
  });
}

// ---------- робочий календар ----------
const day = (d: string) => kyiv(atKyiv(d, '12:00')).toFormat('dd.MM.yyyy');
export const calendarDays = (db: Db, year: number) =>
  db.all<any>('SELECT date, is_working, name FROM work_calendar WHERE date >= $f AND date <= $t ORDER BY date', { f: `${year}-01-01`, t: `${year}-12-31` })
    .map((d) => ({ date: d.date, is_working: !!d.is_working, name: d.name }));

export function setCalendarDay(db: Db, a: Actor, date: string, input: { is_working: boolean; name?: string | null }) {
  need(a, 'settings.manage');
  checkMoment(atKyiv(date, '12:00'), 'День');
  return db.tx(() => {
    const name = input.name?.trim() || null;
    db.run('INSERT INTO work_calendar(date, is_working, name) VALUES ($d, $w, $n) ON CONFLICT(date) DO UPDATE SET is_working = $w, name = $n', { d: date, w: input.is_working, n: name });
    audit(db, a, { category: 'settings', action: 'calendar_day', entityType: 'calendar_day', entityId: date, summary: `Робочий календар: ${day(date)} — ${input.is_working ? 'робочий день' : 'вихідний'}${name ? ` (${name})` : ''}` });
    return { date, is_working: input.is_working, name };
  });
}
export function removeCalendarDay(db: Db, a: Actor, date: string) {
  need(a, 'settings.manage');
  db.tx(() => {
    if (!db.get('SELECT 1 FROM work_calendar WHERE date = $d', { d: date })) throw notFound('День календаря');
    db.run('DELETE FROM work_calendar WHERE date = $d', { d: date });
    audit(db, a, { category: 'settings', action: 'calendar_day_removed', entityType: 'calendar_day', entityId: date, summary: `Робочий календар: ${day(date)} — знову як звичайний день тижня` });
  });
}

// ---------- прості переліки: формати заходів, причини скасування ----------
const LISTS = {
  event_formats: { one: 'формату', whom: 'Формат', title: 'Формати заходів', prefix: 'ef', empty: 'Лишіть хоча б один формат: без нього заявку не подати' },
  cancellation_reasons: { one: 'причини', whom: 'Причину', title: 'Причини скасування', prefix: 'cr', empty: 'Лишіть хоча б одну причину: без неї заявку не скасувати' },
} as const;
type ListName = keyof typeof LISTS;
export type NameItem = { id?: string | null; name: string; is_active?: boolean };
export const nameList = (db: Db, list: ListName, all = false) =>
  db.all<{ id: string; name: string; is_active: number }>(`SELECT id, name, is_active FROM ${list} WHERE $all = 1 OR is_active = 1 ORDER BY sort_order, name`, { all: all ? 1 : 0 })
    .map((f) => ({ id: f.id, name: f.name, is_active: !!f.is_active }));

/** Увесь перелік одразу, у потрібному порядку. Формат, якого в переліку немає, вимикається: у старих заявках назва лишається. */
export function saveNameList(db: Db, a: Actor, list: ListName, items: NameItem[]) {
  const L = LISTS[list];
  need(a, 'settings.manage');
  return db.tx(() => {
    const names = items.map((i) => i.name.trim());
    if (names.some((n) => !n)) throw new ApiError(400, 'name_required', `Вкажіть назву ${L.one}`);
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw new ApiError(400, 'name_repeated', `Дві однакові назви ${L.one}`);
    if (!items.some((i) => i.is_active !== false)) throw new ApiError(400, 'name_required', L.empty);
    const kept: string[] = [];
    items.forEach((it, n) => {
      const cur = it.id ? db.get(`SELECT 1 FROM ${list} WHERE id = $id`, { id: it.id }) : null;
      if (it.id && !cur) throw notFound(L.whom);
      const id = it.id ?? `${L.prefix}-${newId().slice(0, 8)}`;
      const row = { name: it.name.trim(), is_active: it.is_active ?? true, sort_order: n + 1 };
      if (cur) db.update(list, id, row); else db.insert(list, { id, ...row });
      kept.push(id);
    });
    db.run(`UPDATE ${list} SET is_active = 0 WHERE id NOT IN (SELECT value FROM json_each($ids))`, { ids: json(kept) });
    audit(db, a, { category: 'settings', action: list, entityType: list, summary: `${L.title}: ${nameList(db, list).map((f) => f.name).join(', ')}` });
    return nameList(db, list, true);
  });
}

// ---------- зони харчування ----------
export interface ZoneInput { name?: string; floor?: number | null; capacity?: number; note?: string | null; is_active?: boolean }
export const zoneList = (db: Db) =>
  db.all<any>('SELECT * FROM catering_zones ORDER BY is_active DESC, sort_order, name')
    .map((z) => ({ id: z.id, name: z.name, floor: z.floor, capacity: z.capacity, room_id: z.room_id, note: z.note, is_active: !!z.is_active }));

export function saveZone(db: Db, a: Actor, input: ZoneInput, id: string | null) {
  need(a, 'settings.manage');
  return db.tx(() => {
    const before = id ? db.get<any>('SELECT * FROM catering_zones WHERE id = $id', { id }) : null;
    if (id && !before) throw notFound('Зону харчування');
    const row: Record<string, any> = {};
    for (const k of ['name', 'floor', 'capacity', 'note', 'is_active'] as const) if (input[k] !== undefined) row[k] = typeof input[k] === 'string' ? (input[k] as string).trim() || null : input[k];
    if (!Object.keys(row).length) throw new ApiError(400, 'nothing_to_change', 'Немає полів для зміни');
    if (row.name === null) throw new ApiError(400, 'name_required', 'Вкажіть назву зони');
    if (row.name && db.all<{ name: string }>('SELECT name FROM catering_zones WHERE id <> $id', { id: id ?? '' }).some((z) => z.name.toLowerCase() === row.name.toLowerCase())) throw new ApiError(400, 'name_repeated', 'Зона з такою назвою вже є');
    // без жодної зони кава й обід лишилися б без місця
    if (before && input.is_active === false && !db.get('SELECT 1 FROM catering_zones WHERE is_active = 1 AND id <> $id', { id })) throw new ApiError(409, 'invalid_state', 'Це остання зона харчування: спершу додайте іншу');
    const zid = id ?? `zone-${newId().slice(0, 8)}`;
    if (before) db.update('catering_zones', zid, row);
    else db.insert('catering_zones', { id: zid, ...row, sort_order: 100 } as any);
    const z = zoneList(db).find((x) => x.id === zid)!;
    audit(db, a, { category: 'settings', action: before ? 'zone_updated' : 'zone_created', entityType: 'catering_zone', entityId: zid, summary: `Зона харчування ${quote(z.name)}: до ${z.capacity} осіб${z.is_active ? '' : ', вимкнена'}` });
    return z;
  });
}

// ---------- нові зали й техніка ----------
export interface RoomInput { name: string; capacity: number; floor?: number | null; area_m2?: number | null; description?: string | null }
/** Новий зал одразу можна бронювати; розстановки, зв'язки з іншими залами й фото — справа довідників ІТ. */
export function createRoom(db: Db, a: Actor, input: RoomInput) {
  need(a, 'rooms.manage');
  return db.tx(() => {
    const name = input.name.trim();
    if (!name) throw new ApiError(400, 'name_required', 'Вкажіть назву залу');
    if (db.all<{ name: string }>('SELECT name FROM rooms').some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new ApiError(400, 'name_repeated', 'Зал з такою назвою вже є');
    const id = `room-${newId().slice(0, 8)}`;
    db.insert('rooms', { id, code: id.slice(5), name, capacity: input.capacity, floor: input.floor ?? null, area_m2: input.area_m2 ?? null, description: input.description?.trim() || null, kind: 'bookable', photos_json: '[]', sort_order: 150 });
    audit(db, a, { category: 'rooms', action: 'created', entityType: 'room', entityId: id, summary: `Додано зал ${quote(name)}, до ${input.capacity} осіб` });
    return id;
  });
}

export interface EquipmentInput { type_id?: string | null; type_name?: string | null; room_id?: string | null; inventory_no?: string | null }
/** Одиниця техніки в залі або переносна (без залу). Нового виду немає в довіднику — його заводимо тут же за назвою. */
export function createEquipment(db: Db, a: Actor, input: EquipmentInput) {
  need(a, 'rooms.manage');
  return db.tx(() => {
    const room = input.room_id ? db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id: input.room_id }) : null;
    if (input.room_id && !room) throw new ApiError(400, 'room_not_found', 'Зал не знайдено');
    const name = input.type_name?.trim();
    let type = input.type_id ? db.get<{ id: string; name: string }>('SELECT id, name FROM equipment_types WHERE id = $id', { id: input.type_id })
      : name ? db.all<{ id: string; name: string }>('SELECT id, name FROM equipment_types').find((t) => t.name.toLowerCase() === name.toLowerCase()) : undefined;
    if (!type && input.type_id) throw new ApiError(400, 'unknown_equipment', 'Такої техніки немає в довіднику');
    if (!type) {
      if (!name) throw new ApiError(400, 'name_required', 'Оберіть вид техніки або впишіть назву нового');
      type = { id: `eq-${newId().slice(0, 8)}`, name };
      db.insert('equipment_types', { id: type.id, name, category: 'інше', is_critical: 0, is_portable: input.room_id ? 0 : 1 });
    }
    const id = `eqi-${newId().slice(0, 8)}`;
    db.insert('equipment_items', { id, type_id: type.id, room_id: input.room_id ?? null, inventory_no: input.inventory_no?.trim() || null, status: 'working' });
    audit(db, a, { category: 'equipment', action: 'created', entityType: 'equipment', entityId: id, summary: `Додано техніку: ${type.name}${room ? `, зал ${quote(room.name)}` : ', переносна'}` });
    return id;
  });
}

// ---------- строки служб ----------
export const serviceTypeView = (t: any) => ({ id: t.id, code: t.code, name: t.name, lead_working_days: t.lead_working_days, accept_sla_working_hours: t.accept_sla_working_hours, is_auto: !!t.is_auto });
export function saveServiceType(db: Db, a: Actor, code: string, patch: { lead_working_days?: number; accept_sla_working_hours?: number }) {
  need(a, 'settings.manage');
  return db.tx(() => {
    const t = db.get<any>('SELECT * FROM service_types WHERE code = $c', { c: code });
    if (!t) throw notFound('Службу');
    const row = Object.fromEntries((['lead_working_days', 'accept_sla_working_hours'] as const).filter((k) => patch[k] !== undefined && patch[k] !== t[k]).map((k) => [k, patch[k]]));
    if (Object.keys(row).length) {
      db.update('service_types', t.id, row);
      const n = { ...t, ...row };
      audit(db, a, { category: 'settings', action: 'service_type', entityType: 'service_type', entityId: t.id, summary: `Служба «${t.name}»: запит за ${n.lead_working_days} роб. дн. до заходу, відповідь протягом ${n.accept_sla_working_hours} роб. год`, old: t, new: row });
    }
    return serviceTypeView({ ...t, ...row });
  });
}

// ---------- техніка зламалась перед заходом ----------
/** Замовникам погоджених заходів на два найближчі робочі дні, яким ця річ потрібна, і адміністраторам. */
export function equipmentDown(db: Db, a: Actor, itemId: string) {
  const e = db.get<any>(`SELECT i.id, i.room_id, i.type_id, i.status_until, t.name, t.is_critical, r.name AS room FROM equipment_items i JOIN equipment_types t ON t.id = i.type_id JOIN rooms r ON r.id = i.room_id WHERE i.id = $id`, { id: itemId });
  if (!e) return 0;
  const now = nowIso();
  const until = atKyiv(new WorkCalendar(db).shiftWorkingDays(kyivDate(now), 2), '23:59');
  const rows = db.all<any>(`SELECT DISTINCT b.id, b.title, b.number, b.equipment_json, MIN(s.start_at) AS start_at FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
      WHERE s.room_id = $r AND b.status = 'confirmed' AND s.end_at > $now AND s.start_at <= $until AND ($fixed IS NULL OR s.start_at < $fixed) GROUP BY b.id`, { r: e.room_id, now, until, fixed: e.status_until })
    .filter((b) => e.is_critical || parse<any[]>(b.equipment_json, []).some((x) => x.equipment_type_id === e.type_id));
  for (const b of rows) notifyUsers(db, a, [...customerIds(db, b.id), ...adminIds(db)], {
    template: 'equipment_down', subject: `Несправність перед заходом: ${b.title}`,
    lines: [`У залі ${quote(e.room)} не працює: ${e.name}. Захід ${quote(b.title)} (${b.number}) — ${kyiv(b.start_at).toFormat('dd.MM о HH:mm')}.`, 'Адміністратор знайде заміну або запропонує інший зал. Якщо ця річ вам не потрібна, напишіть про це в заявці.'],
    button: { label: 'Відкрити заявку', path: `/bookings/${b.id}` }, entity: { type: 'booking', id: b.id },
  });
  return rows.length;
}
