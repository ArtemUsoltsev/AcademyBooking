// Поведінка, додана за аудитами 2026-12-23: багатоденні заходи, закриття залу, строки служб, факт заходу, довідники, зберігання даних.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { can } from '../src/domain/access.ts';
import { approveBooking, createBooking, decideChange, getBooking, getSlots, recordOutcome, repeatBooking, requestChange, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { dropOldData, tick } from '../src/domain/jobs.ts';
import { applyPlacement } from '../src/domain/placement.ts';
import { Rules } from '../src/domain/rules.ts';
import { createManualRequest, providerAction, sendRequest } from '../src/domain/services.ts';
import { setSetting } from '../src/domain/settings.ts';
import { clock, WorkCalendar } from '../src/domain/time.ts';
import { mailConfigFromEnv } from '../src/mail/queue.ts';
import { actor, admin, at, customer, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const D = '2027-01-20', D2 = '2027-01-21';
const dir = mkdtempSync(join(tmpdir(), 'ab-pilot-'));
afterEach(() => clock.set(null));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const base = { title: 'Тренінг', event_format: 'Тренінг', participants: 20 };
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return 'гаразд'; };
const codes = (r: { violations: { code: string }[] }) => r.violations.map((v) => v.code);
const requests = (db: TestDb, id: string) => db.all<any>(`SELECT r.*, t.code FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b`, { b: id });
const notes = (db: TestDb, template: string) => db.all<any>('SELECT * FROM notifications WHERE template = $t', { t: template });
const coffee = (day: string, t = '11:00') => ({ service_item_id: 'si-coffee', quantity: 20, serve_at: at(day, t) });
const energo = (db: TestDb) => actor(db, 'u-hr-energo', 'customer'); // діє правило «без погодження» на людину
function pending(db: TestDb, extra: Record<string, any> = {}) {
  const id = createBooking(db, customer(db), { ...base, slots: [slot('room-unity', D, '10:00', '12:00')], ...extra });
  submitBooking(db, customer(db), id, { acknowledge_warnings: true });
  return id;
}
function confirmed(db: TestDb, extra: Record<string, any> = {}) {
  const id = pending(db, extra);
  approveBooking(db, admin(db), id, { acknowledge_warnings: true });
  return id;
}
async function api(db: TestDb, persona: string) {
  const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir: dir, secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
  const raw = (path: string, method: string, body?: unknown, cookie = '') => app.request(`/booking/api${path}`, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const cookie = (await raw('/auth/guest', 'POST', { persona_id: persona })).headers.get('set-cookie')!.split(';')[0];
  return async (path: string, method = 'GET', body?: unknown) => {
    const r = await raw(path, method, body, cookie);
    const t = await r.text();
    return { status: r.status, json: (t ? JSON.parse(t) : null) as any };
  };
}

describe('харчування багатоденного заходу', () => {
  it('та сама послуга в різні дні: кожен день перевіряється окремо, порушення називає позицію', () => {
    const db = freshDb();
    const slots = [slot('room-unity', D, '10:00', '16:00'), slot('room-unity', D2, '10:00', '16:00')];
    confirmed(db, { slots: [slot('room-cinema', D2, '10:00', '16:00')], items: [coffee(D2)] });
    const res = new Rules(db).check({ slots, participants: 20, items: [coffee(D), coffee(D2)] });
    const bad = res.violations.filter((v) => v.code === 'MEAL_CONFLICT') as any[];
    expect(bad.map((v) => v.item_index)).toEqual([1]);
    expect(codes(new Rules(db).check({ slots, participants: 20, items: [coffee(D), coffee(D2, '13:00')] }))).not.toContain('MEAL_CONFLICT');
  });
  it('запит кейтерингу містить обидва дні', () => {
    const db = freshDb();
    const id = confirmed(db, { slots: [slot('room-unity', D, '10:00', '16:00'), slot('room-unity', D2, '10:00', '16:00')], items: [coffee(D), coffee(D2)] });
    const items = JSON.parse(requests(db, id).find((r) => r.code === 'catering').items_json);
    expect(items.map((i: any) => i.serve_at)).toEqual([at(D, '11:00'), at(D2, '11:00')]);
  });
  it('вимкнена в каталозі послуга в уже поданій заявці — попередження, а не глухий кут', () => {
    const db = freshDb();
    db.run(`UPDATE service_items SET is_active = 0 WHERE id = 'si-coffee'`);
    const r = new Rules(db).check({ slots: [slot('room-unity', D, '10:00', '12:00')], participants: 20, items: [coffee(D)] });
    expect(r.violations.find((v) => v.code === 'SERVICE_ITEM_OFF')?.level).toBe('warn');
    expect(r.ok).toBe(true);
  });
});

describe('закриття залу поверх заходів', () => {
  it('адміністратор бачить зачеплені заходи (і в частинах залу) й отримує сигнал; криві дати — відмова', async () => {
    const db = freshDb();
    const part = confirmed(db, { slots: [slot('room-218-2', D, '10:00', '12:00')] });
    confirmed(db, { slots: [slot('room-218-1', '2027-02-10', '10:00', '12:00')] }); // поза строком ремонту
    const call = await api(db, 'u-admin');
    expect((await call('/rooms/room-218', 'PATCH', { status: 'maintenance', maintenance_from: at(D2, '00:00'), maintenance_to: at(D, '00:00') })).status).toBe(400);
    const r = await call('/rooms/room-218', 'PATCH', { status: 'maintenance', maintenance_from: at(D, '00:00'), maintenance_to: at(D2, '00:00') });
    expect(r.status).toBe(200);
    expect(r.json.affected_events.map((e: any) => e.booking_id)).toEqual([part]);
    expect(db.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE user_id = 'u-admin' AND link_path = '/rooms/218'`)!.n).toBe(1);
    // закрита вся зала — закриті й секції, і навпаки
    expect(codes(new Rules(db).check({ slots: [slot('room-218-3', D, '14:00', '15:00')], participants: 10 }))).toContain('ROOM_MAINTENANCE');
    expect(codes(new Rules(db).check({ slots: [slot('room-218-3', '2027-01-22', '14:00', '15:00')], participants: 10 }))).not.toContain('ROOM_MAINTENANCE');
  });
});

describe('«без погодження» — лише для звичайного', () => {
  const send = (db: TestDb, extra: Record<string, any>) => {
    const id = createBooking(db, energo(db), { ...base, slots: [slot('room-unity', D, '10:00', '12:00')], ...extra });
    return submitBooking(db, energo(db), id, { acknowledge_warnings: true });
  };
  it('вихідний, вечір і застереження йдуть до адміністратора; налаштування повертає як було', () => {
    const db = freshDb();
    expect(send(db, {})).toBe('confirmed');
    expect(send(db, { slots: [slot('room-cinema', '2027-01-23', '10:00', '12:00')] })).toBe('pending'); // субота
    expect(send(db, { slots: [slot('room-cinema', D, '19:00', '21:00')] })).toBe('pending');
    const cap = new Rules(db).rooms.get('room-excellence')!.capacity;
    expect(send(db, { participants: cap + 5, slots: [slot('room-excellence', D, '10:00', '12:00')] })).toBe('pending');
    setSetting(db, 'auto_approve_with_warnings', true);
    expect(send(db, { slots: [slot('room-cinema', '2027-01-30', '10:00', '12:00')] })).toBe('confirmed');
  });
});

describe('строки служб', () => {
  const cat = (db: TestDb, id: string) => requests(db, id).find((r) => r.code === 'catering');
  it('сигнал про мовчання — не пізніше ніж за добу до заходу; коли часу обмаль — до половини того, що лишилось', () => {
    const db = freshDb();
    const mon = '2027-01-25';
    const id = confirmed(db, { slots: [slot('room-unity', mon, '10:00', '12:00')], items: [coffee(mon)] });
    clock.set(at('2027-01-22', '12:00')); // п'ятниця: за самими робочими годинами строк сплив би в понеділок опівдні, уже під час заходу
    sendRequest(db, admin(db), cat(db, id).id);
    expect(cat(db, id).accept_due_at).toBe(at('2027-01-24', '10:00'));
    const db2 = freshDb();
    const late = confirmed(db2, { items: [coffee(D)] });
    clock.set(at('2027-01-20', '08:00'));
    sendRequest(db2, admin(db2), cat(db2, late).id);
    expect(cat(db2, late).accept_due_at).toBe(at('2027-01-20', '09:00'));
  });
  it('прийняли й не закрили після заходу — один сигнал на захід', () => {
    const db = freshDb();
    const id = confirmed(db, { items: [coffee(D)] });
    clock.set(at('2027-01-18', '09:00'));
    tick(db);
    providerAction(db, actor(db, 'u-catering', 'provider'), cat(db, id).id, 'accept');
    clock.set(at(D, '14:59'));
    expect(tick(db).not_done_reminded).toBe(0);
    clock.set(at(D, '15:00')); // 3 години після кінця
    expect(tick(db).not_done_reminded).toBe(1);
    expect(notes(db, 'service_not_done').filter((n) => n.user_id === 'u-admin')).toHaveLength(1);
  });
  it('після простою сервера запити на вчорашній захід не надсилаються', () => {
    const db = freshDb();
    const id = confirmed(db, { items: [coffee(D)] });
    clock.set(at('2027-01-25', '09:00'));
    expect(tick(db)).toMatchObject({ sent: 0, completed: 1 });
    expect(new Set(requests(db, id).map((r) => r.status))).toEqual(new Set(['cancelled']));
    expect(notes(db, 'service_request')).toHaveLength(0);
  });
  it('«виконано» багатоденного заходу — лише останнього дня', () => {
    const db = freshDb();
    const id = confirmed(db, { slots: [slot('room-unity', D, '10:00', '12:00'), slot('room-unity', D2, '10:00', '12:00')], items: [coffee(D)] });
    clock.set(at(D, '13:00'));
    tick(db);
    const cook = actor(db, 'u-catering', 'provider');
    expect(code(() => providerAction(db, cook, cat(db, id).id, 'done'))).toBe('invalid_state');
    clock.set(at(D2, '09:00'));
    expect(code(() => providerAction(db, cook, cat(db, id).id, 'done'))).toBe('гаразд');
  });
});

describe('заявки, які не встигли розглянути', () => {
  it('на погодженні — закривається з початком заходу, резерв — після кінця; причину видно замовнику', () => {
    const db = freshDb();
    const id = pending(db);
    clock.set(at(D, '09:59'));
    tick(db);
    expect(getBooking(db, id)!.status).toBe('pending');
    clock.set(at(D, '10:00'));
    expect(tick(db).past_closed).toBe(1);
    expect(getBooking(db, id)).toMatchObject({ status: 'rejected', reject_reason: expect.stringContaining('не встигли розглянути') });
    expect(notes(db, 'booking_expired').map((n) => n.user_id)).toEqual(expect.arrayContaining(['u-admin', 'u-hr-trading']));
  });
  it('один зіпсований запис не зупиняє решту правил', () => {
    const db = freshDb();
    const bad = confirmed(db, { items: [coffee(D)] });
    const good = confirmed(db, { slots: [slot('room-cinema', D, '10:00', '12:00')], items: [coffee(D, '11:45')] });
    db.run(`UPDATE service_requests SET items_json = '{зламано', payload_json = '{зламано' WHERE booking_id = $b`, { b: bad });
    clock.set(at('2027-01-18', '09:00'));
    const err = console.error;
    console.error = () => {};
    try { tick(db); } finally { console.error = err; }
    expect(requests(db, good).find((r) => r.code === 'catering').status).toBe('sent');
  });
});

describe('перенесення погодженого заходу', () => {
  it('лише з позначкою про згоду замовника', () => {
    const db = freshDb();
    const id = confirmed(db);
    const move = { slot_id: getSlots(db, id)[0].id, room_id: 'room-cinema' } as any;
    expect(code(() => applyPlacement(db, admin(db), [move]))).toBe('consent_required');
    expect(getSlots(db, id)[0].room_id).toBe('room-unity');
    applyPlacement(db, admin(db), [{ ...move, consent: true }]);
    expect(getSlots(db, id)[0].room_id).toBe('room-cinema');
  });
});

describe('факт після заходу', () => {
  it('фактичний час і «не відбулося» — лише для дня, що почався, і в розумних межах', () => {
    const db = freshDb();
    const id = confirmed(db);
    const s = getSlots(db, id)[0].id;
    const held = (from: string, to: string) => ({ slots: [{ slot_id: s, outcome: 'held' as const, actual_start_at: at(D, from), actual_end_at: at(D, to) }] });
    expect(code(() => recordOutcome(db, admin(db), id, held('10:00', '12:00')))).toBe('invalid_state');
    clock.set(at(D, '15:00'));
    tick(db);
    expect(code(() => recordOutcome(db, customer(db), id, held('10:10', '12:40')))).toBe('forbidden');
    expect(code(() => recordOutcome(db, admin(db), id, held('12:00', '10:00')))).toBe('bad_range');
    expect(code(() => recordOutcome(db, admin(db), id, held('10:00', '16:00')))).toBe('date_out_of_range'); // ще не настало
    recordOutcome(db, admin(db), id, held('10:10', '12:40'));
    expect(db.get('SELECT start_at, actual_start_at, actual_end_at, outcome FROM booking_slots WHERE id = $s', { s })).toEqual({ start_at: at(D, '10:00'), actual_start_at: at(D, '10:10'), actual_end_at: at(D, '12:40'), outcome: 'held' });
    recordOutcome(db, admin(db), id, { slots: [{ slot_id: s, outcome: 'not_held' }], note: 'Ніхто не прийшов' });
    expect(db.get('SELECT outcome, actual_end_at FROM booking_slots WHERE id = $s', { s })).toEqual({ outcome: 'not_held', actual_end_at: null });
  });
});

describe('повторювані заходи', () => {
  it('спершу перегляд без змін, потім заявки; кава їде разом із днем; зайнята дата не губиться мовчки', () => {
    const db = freshDb();
    const id = pending(db, { items: [coffee(D)] });
    confirmed(db, { slots: [slot('room-unity', '2027-02-03', '10:00', '12:00')] });
    const dates = ['2027-01-27', '2027-02-03'];
    const n = () => db.get<{ n: number }>('SELECT COUNT(*) n FROM bookings')!.n;
    const before = n();
    expect(repeatBooking(db, customer(db), id, dates, { preview: true })).toHaveLength(2);
    expect(n()).toBe(before);
    const res = repeatBooking(db, customer(db), id, dates, { submit: true }) as any[];
    expect(n()).toBe(before + 2);
    const first = getBooking(db, res[0].booking_id)!;
    expect(getSlots(db, first.id)[0].start_at).toBe(at('2027-01-27', '10:00'));
    expect(JSON.parse(first.items_json as any)[0].serve_at).toBe(at('2027-01-27', '11:00'));
    expect(res[1].problems.length).toBeGreaterThan(0);
    expect(code(() => repeatBooking(db, customer(db), id, [D]))).toBe('bad_date');
  });
});

describe('подовження буфера', () => {
  it('прохання замовника діє лише після погодження, і саме воно займає зал', () => {
    const db = freshDb();
    const id = createBooking(db, energo(db), { ...base, buffer_extension_min: 60, buffer_extension_reason: 'Сцена', slots: [slot('room-unity', D, '12:00', '14:00')] });
    expect(submitBooking(db, energo(db), id, { acknowledge_warnings: true })).toBe('pending'); // правило «без погодження» тут не діє
    const from = () => db.get<{ blocked_from: string }>('SELECT blocked_from FROM booking_slots WHERE booking_id = $b', { b: id })!.blocked_from;
    expect(from()).toBe(at(D, '11:30'));
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    expect(from()).toBe(at(D, '10:30'));
  });
});

describe('відповідальна особа в зміні', () => {
  it('порожньо — автор заявки, а не той, хто править; лише телефон — уточнення', () => {
    const db = freshDb();
    const id = pending(db);
    updateBooking(db, admin(db), id, { responsible: { phone: '+380 44 000 11 22' }, acknowledge_warnings: true } as any);
    expect(getBooking(db, id)).toMatchObject({ responsible_user_id: 'u-hr-trading', responsible_phone: '+380 44 000 11 22' });
    updateBooking(db, admin(db), id, { responsible: { name: 'Олена Тестова' }, acknowledge_warnings: true } as any);
    updateBooking(db, admin(db), id, { title: 'Нова назва', acknowledge_warnings: true } as any);
    expect(getBooking(db, id)!.responsible_name).toBe('Олена Тестова');
    updateBooking(db, admin(db), id, { responsible: null, acknowledge_warnings: true } as any);
    expect(getBooking(db, id)!.responsible_user_id).toBe('u-hr-trading');
  });
});

describe('довідники адміністратора', () => {
  it('люди: ролі діють одразу, останнього адміністратора не прибрати, чужу пошту гість не впише', async () => {
    const db = freshDb();
    const call = await api(db, 'u-admin');
    expect((await call('/users', 'POST', { full_name: 'Нова Людина', email: 'nova@example.com', roles: ['viewer'] })).status).toBe(403); // гість людей не заводить
    db.run(`UPDATE sessions SET via = 'invite'`);
    expect((await call('/users', 'POST', { full_name: 'Нова Людина', email: 'nova@corp.ua', roles: ['viewer'] })).json.code).toBe('user_email_people_only');
    const u = (await call('/users', 'POST', { full_name: 'Нова Людина', email: 'Nova@example.com', roles: ['viewer'] })).json;
    expect((await call('/users', 'POST', { full_name: 'Ще одна', email: 'nova@example.com', roles: ['viewer'] })).json.code).toBe('email_taken');
    expect(can(actor(db, u.id, 'viewer'), 'reports.view')).toBe(true);
    const his = await api(db, u.id);
    expect((await his('/auth/me')).status).toBe(200);
    expect((await call(`/users/${u.id}`, 'PATCH', { is_active: false })).status).toBe(200);
    expect((await his('/auth/me')).status).toBe(401);
    expect((await call('/users/u-admin', 'PATCH', { roles: ['viewer'] })).json.code).toBe('last_admin');
    expect((await (await api(db, 'u-hr-trading'))('/users', 'POST', { full_name: 'Хтось', email: 'x@example.com', roles: ['admin'] })).status).toBe(403);
  });
  it('свято зсуває строки; вимкнений формат лишається в старих заявках', async () => {
    const db = freshDb();
    const call = await api(db, 'u-admin');
    const id = pending(db);
    expect(new WorkCalendar(db).shiftWorkingDays('2027-01-11', 1)).toBe('2027-01-12');
    expect((await call('/calendar-days/2027-01-12', 'PUT', { is_working: false, name: 'Свято' })).status).toBe(200);
    expect(new WorkCalendar(db).shiftWorkingDays('2027-01-11', 1)).toBe('2027-01-13');
    expect((await call('/calendar-days/2027-01-12', 'DELETE')).status).toBeLessThan(300);
    expect(new WorkCalendar(db).shiftWorkingDays('2027-01-11', 1)).toBe('2027-01-12');
    expect(getBooking(db, id)!.event_format).toBe('Тренінг');
  });
});

describe('строки зберігання', () => {
  it('старі заявки лишаються в статистиці без контактів; свіжі й відкриті не чіпаємо', () => {
    const db = freshDb();
    const old = confirmed(db, { notes: 'Приватне' });
    clock.set(at('2027-01-21', '09:00'));
    tick(db);
    const s = { keep_notifications_days: 365, keep_audit_days: 1095, keep_personal_days: 1095 };
    clock.set(at('2028-01-10', '09:00'));
    expect(dropOldData(db, s)).toBe(0);
    clock.set(at('2028-02-15', '09:00'));
    expect(dropOldData(db, s)).toBeGreaterThan(0); // сповіщення старші за рік
    expect(getBooking(db, old)!.notes).toBe('Приватне');
    clock.set(at('2030-02-01', '09:00'));
    dropOldData(db, s);
    expect(getBooking(db, old)).toMatchObject({ responsible_name: 'Дані видалено', responsible_phone: null, notes: null, participants: 20, status: 'completed' });
    expect(db.get(`SELECT 1 FROM service_requests WHERE payload_json LIKE '%Приватне%'`)).toBeUndefined();
    expect(dropOldData(db, { keep_notifications_days: 0, keep_audit_days: 0, keep_personal_days: 0 })).toBe(0);
  });
});

describe('переліки', () => {
  it('завдань понад сторінку: total каже, скільки їх насправді', async () => {
    const db = freshDb();
    const id = confirmed(db);
    for (let i = 0; i < 5; i++) createManualRequest(db, admin(db), id, 'tech', [{ name: `Позиція ${i}` }] as any, true);
    const call = await api(db, 'u-admin');
    const r = (await call('/tasks?limit=2')).json;
    expect([r.items.length, r.total > 5]).toEqual([2, true]);
    const next = (await call('/tasks?limit=2&offset=2')).json.items.map((x: any) => x.id);
    expect(next.some((x: string) => r.items.map((y: any) => y.id).includes(x))).toBe(false);
  });
  it('номер заявки після 9 999 за рік', () => {
    const db = freshDb();
    const id = pending(db);
    const y = getBooking(db, id)!.number.slice(0, 8);
    db.run('UPDATE bookings SET number = $n WHERE id = $id', { n: `${y}9999`, id });
    const next = [pending(db, { slots: [slot('room-cinema', D, '10:00', '12:00')] }), pending(db, { slots: [slot('room-excellence', D, '10:00', '12:00')] })];
    expect(next.map((x) => getBooking(db, x)!.number)).toEqual([`${y}10000`, `${y}10001`]);
  });
  it('заступник заводить зовнішнього клієнта й закриває зал, але не змінює налаштувань; HR — ні', () => {
    const db = freshDb();
    const deputy = actor(db, 'u-deputy', 'admin_deputy');
    db.insert('delegations', { id: 'd2', from_user_id: 'u-admin', to_user_id: 'u-deputy', valid_from: at('2027-01-10', '09:00'), valid_to: at('2027-01-14', '18:00'), created_at: at('2027-01-10', '09:00') });
    const now = actor(db, 'u-deputy', 'admin_deputy');
    expect([can(now, 'booking.create.any'), can(now, 'rooms.manage'), can(now, 'audit.view'), can(now, 'settings.manage')]).toEqual([true, true, true, false]);
    expect(can(deputy, 'rooms.manage')).toBe(false);
    expect(can(customer(db), 'booking.create.any')).toBe(false);
  });
  it('про кінець доручення нагадують обом за добу, один раз', () => {
    const db = freshDb();
    db.run('DELETE FROM delegations');
    db.insert('delegations', { id: 'd3', from_user_id: 'u-admin', to_user_id: 'u-deputy', valid_from: at('2027-01-09', '09:00'), valid_to: at('2027-01-14', '18:00'), created_at: at('2027-01-08', '09:00') });
    tick(db); expect(notes(db, 'delegation_ends')).toHaveLength(0);
    clock.set(at('2027-01-13', '18:30')); tick(db); tick(db);
    expect(notes(db, 'delegation_ends').map((n) => n.user_id).sort()).toEqual(['u-admin', 'u-deputy']);
  });
  it('адміністратор переніс заявку ще до погодження — замовник дізнається', () => {
    const db = freshDb();
    const id = pending(db);
    updateBooking(db, admin(db), id, { slots: [slot('room-unity', D, '14:00', '16:00')], acknowledge_warnings: true } as any);
    expect(notes(db, 'booking_changed').some((n) => n.entity_id === id)).toBe(true);
  });
  it('запит на зміну не робить заявку «погодженою» вдруге: рішення — окремий запис', () => {
    const db = freshDb();
    const id = confirmed(db);
    const cr = requestChange(db, customer(db), id, { participants: 25 } as any);
    expect(getBooking(db, id)).toMatchObject({ status: 'confirmed', participants: 20 });
    decideChange(db, admin(db), cr, false, 'Ні');
    expect(getBooking(db, id)!.participants).toBe(20);
  });
});
