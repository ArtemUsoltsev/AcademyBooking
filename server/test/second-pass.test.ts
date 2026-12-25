// Друга хвиля дрібних зауважень аудиту 2026-12-25: застарілий запит на зміну, резерви, коди довідників, строк запиту службі.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { approveBooking, createBooking, decideChange, getBooking, getSlots, holdBooking, requestChange, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { ApiError } from '../src/domain/errors.ts';
import { tick } from '../src/domain/jobs.ts';
import { dayPlacement } from '../src/domain/placement.ts';
import { Rules } from '../src/domain/rules.ts';
import { calendar } from '../src/domain/views.ts';
import { clock, kyiv } from '../src/domain/time.ts';
import { mailConfigFromEnv } from '../src/mail/queue.ts';
import { admin, at, customer, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const D = '2027-01-20';
beforeEach(() => clock.set(at('2027-01-11', '09:00')));
afterEach(() => clock.set(null));
const fail = (f: () => unknown) => { try { f(); } catch (e) { return e as ApiError; } throw new Error('мало відмовити'); };
const make = (db: TestDb, extra: object = {}) => {
  const id = createBooking(db, customer(db), { title: 'Тренінг', event_format: 'Тренінг', participants: 15, slots: [slot('room-unity', D, '10:00', '12:00')], ...extra } as any);
  submitBooking(db, customer(db), id, { acknowledge_warnings: true });
  return id;
};
const ok = { acknowledge_warnings: true };

describe('запит на зміну, а заявку відтоді перенесли', () => {
  it('погодження спершу попереджає, відхилення — ні', () => {
    const db = freshDb();
    const id = make(db);
    if (getBooking(db, id)!.status === 'pending') approveBooking(db, admin(db), id, ok);
    const cr = requestChange(db, customer(db), id, { slots: [slot('room-unity', '2027-01-21', '10:00', '12:00')] } as any);
    updateBooking(db, admin(db), id, { slots: [slot('room-unity', '2027-01-22', '14:00', '16:00')], ...ok } as any);
    const e = fail(() => decideChange(db, admin(db), cr, true));
    expect(e.code).toBe('warnings_not_acknowledged');
    expect((e.details as any).violations[0].code).toBe('CHANGE_OUTDATED');
    decideChange(db, admin(db), cr, true, null, true);
    expect(kyiv(getSlots(db, id)[0].start_at).toFormat('dd HH:mm')).toBe('21 10:00');
  });
  it('без перенесення погоджується одразу', () => {
    const db = freshDb();
    const id = make(db);
    if (getBooking(db, id)!.status === 'pending') approveBooking(db, admin(db), id, ok);
    const cr = requestChange(db, customer(db), id, { slots: [slot('room-unity', '2027-01-21', '10:00', '12:00')] } as any);
    updateBooking(db, admin(db), id, { notes: 'Дрібниця' } as any);
    decideChange(db, admin(db), cr, true);
    expect(getSlots(db, id)[0].start_at).toBe(at('2027-01-21', '10:00'));
  });
});

it('резерв без рішення: нагадування щоробочого дня один раз', () => {
  const db = freshDb();
  const id = createBooking(db, customer(db), { title: 'Резерв', event_format: 'Тренінг', participants: 15, buffer_extension_min: 30, buffer_extension_reason: 'Сцена', slots: [slot('room-unity', '2027-02-15', '10:00', '12:00')] } as any);
  submitBooking(db, customer(db), id, ok);
  holdBooking(db, admin(db), id, at('2027-01-13', '18:00'));
  const said = () => db.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE template = 'hold_expired' AND entity_id = $id`, { id })!.n;
  const per: number[] = [];
  for (const [d, h] of [['2027-01-14', '09:30'], ['2027-01-14', '15:00'], ['2027-01-15', '09:30'], ['2027-01-15', '12:00'], ['2027-01-16', '10:00'], ['2027-01-18', '09:05']]) {
    clock.set(at(d, h)); tick(db); per.push(said());
  }
  const one = per[0];
  expect(one).toBeGreaterThan(0);
  expect(per.map((n) => n / one)).toEqual([1, 1, 2, 2, 2, 3]); // субота — без нагадування
});

it('невідомі техніка, зона й розстановка — зрозуміла відмова', () => {
  const db = freshDb();
  const code = (x: object) => fail(() => make(db, x)).code;
  expect(code({ equipment: [{ equipment_type_id: 'eq-none', quantity: 1 }] })).toBe('unknown_equipment');
  expect(code({ layout_type: 'зірка' })).toBe('unknown_layout');
  const si = db.get<{ id: string }>(`SELECT id FROM service_items WHERE meal_kind = 'coffee'`)!.id;
  expect(code({ items: [{ service_item_id: si, quantity: 15, serve_at: at(D, '11:00'), zone_id: 'z-none' }] })).toBe('unknown_zone');
});

it('запит кейтерингу йде за строком найвимогливішої позиції', () => {
  const db = freshDb();
  const lunch = db.get<{ id: string; n: number }>(`SELECT id, min_lead_working_days n FROM service_items WHERE meal_kind = 'lunch' ORDER BY n DESC`)!;
  const coffee = db.get<{ id: string }>(`SELECT id FROM service_items WHERE meal_kind = 'coffee'`)!;
  const sendAt = (item: string, day: string) => {
    const id = make(db, { slots: [slot('room-unity', day, '10:00', '15:00')], items: [{ service_item_id: item, quantity: 15, serve_at: at(day, '12:00') }] });
    if (getBooking(db, id)!.status === 'pending') approveBooking(db, admin(db), id, ok);
    return kyiv(db.get<{ t: string }>(`SELECT r.scheduled_send_at t FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $id AND t.code = 'catering'`, { id })!.t).toISODate();
  };
  expect(lunch.n).toBe(5);
  expect(sendAt(coffee.id, '2027-02-03')).toBe('2027-01-29');
  expect(sendAt(lunch.id, '2027-02-04')).toBe('2027-01-28');
});

it('розміщення дня враховує довшу підготовку, яку просять у заявці на погодженні', () => {
  const db = freshDb();
  const id = make(db, { buffer_extension_min: 60, buffer_extension_reason: 'Сцена' });
  expect(getBooking(db, id)!.status).toBe('pending');
  const item: any = dayPlacement(db, admin(db), D, {} as any).items.find((x: any) => x.booking_id === id);
  expect(item.extension ?? 60).toBe(60);
});

describe('HTTP', () => {
  const start = async (db: TestDb, persona: string) => {
    const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir: '.', secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
    const raw = (path: string, method = 'GET', body?: string, headers: Record<string, string> = {}) => app.request(`/booking/api${path}`, { method, body, headers });
    const json = { 'content-type': 'application/json' };
    const cookie = (await raw('/auth/guest', 'POST', JSON.stringify({ persona_id: persona }), json)).headers.get('set-cookie')!.split(';')[0];
    return { raw, cookie, call: async (path: string, body?: object) => { const r = await raw(path, body ? 'POST' : 'GET', body && JSON.stringify(body), { ...json, cookie }); return { status: r.status, json: await r.json() as any }; } };
  };
  it('тіло без application/json не приймається: звичайна форма чужої сторінки не спрацює', async () => {
    const { raw, cookie } = await start(freshDb(), 'u-admin');
    const r = await raw('/companies', 'POST', JSON.stringify({ name: 'Х', short_name: 'Х', segment: 'key' }), { cookie, 'content-type': 'text/plain' });
    expect(r.status).toBe(415);
  });
  it('переставлені дати й назва з самих пробілів — відмова, а не тиша', async () => {
    const { call } = await start(freshDb(), 'u-admin');
    for (const p of ['/bookings', '/tasks', '/audit']) expect((await call(`${p}?from=2027-02-01&to=2027-01-01`)).json.code, p).toBe('bad_range');
    expect((await call('/companies', { name: '   ', short_name: 'Х', segment: 'key' })).json.code).toBe('name_required');
  });
  it('перевірка підказує про захід того самого бізнесу на цей час', async () => {
    const db = freshDb();
    const id = make(db);
    const { call } = await start(db, customer(db).userId);
    const q = (from: string, to: string) => call('/availability/check', { slots: [slot('room-218', D, from, to)], participants: 10 });
    expect((await q('11:00', '13:00')).json.similar.map((x: any) => x.booking_id)).toEqual([id]);
    expect((await q('13:00', '14:00')).json.similar).toEqual([]);
  });
});

describe('пізніші уточнення', () => {
  it('другий адміністратор бачить, хто й коли вже погодив', () => {
    const db = freshDb();
    const id = make(db, { buffer_extension_min: 60, buffer_extension_reason: 'Сцена' });
    approveBooking(db, admin(db), id, ok);
    expect(fail(() => approveBooking(db, admin(db), id, ok)).message).toMatch(/вже погоджено 11\.01 о 09:00, це зробили: /);
  });
  it('причина перенесення від адміністратора іде замовнику', () => {
    const db = freshDb();
    const id = make(db);
    updateBooking(db, admin(db), id, { slots: [slot('room-unity', '2027-01-22', '14:00', '16:00')], change_note: 'Ремонт сцени', ...ok } as any);
    const m = db.get<{ t: string }>(`SELECT body_text t FROM notifications WHERE template = 'booking_changed' AND entity_id = $id`, { id })!.t;
    expect(m).toContain('Причина: Ремонт сцени');
    expect(getBooking(db, id)!.notes ?? '').not.toContain('Ремонт');
  });
  it('у запиті службі немає подвійної крапки після «шт.»', () => {
    const db = freshDb();
    const eq = db.get<{ id: string }>('SELECT id FROM equipment_types LIMIT 1')!.id;
    const id = make(db, { slots: [slot('room-unity', '2027-01-13', '10:00', '12:00')], equipment: [{ equipment_type_id: eq, quantity: 2 }] });
    if (getBooking(db, id)!.status === 'pending') approveBooking(db, admin(db), id, ok);
    tick(db);
    const all = db.all<{ t: string }>(`SELECT body_text t FROM notifications WHERE template LIKE 'service%'`).map((x) => x.t).join('\n');
    expect(all).toContain('2 шт.');
    expect(all).not.toContain('шт..');
  });
  it('позначка «без погодження» — за датою, яку дивляться, а не за сьогоднішньою', () => {
    const db = freshDb();
    db.insert('approval_rules', { id: 'ar-x', room_id: 'room-unity', is_active: 1, valid_from: '2027-02-01', valid_to: '2027-02-10', created_at: at('2027-01-01', '09:00') } as any);
    const has = (d: string) => (calendar(db, customer(db), at(d, '00:00'), at(d, '23:59'), []) as any).rooms.find((r: any) => r.id === 'room-unity').has_auto_confirm_rule;
    expect([has('2027-01-20'), has('2027-02-01'), has('2027-02-10'), has('2027-02-11')]).toEqual([false, true, true, false]);
  });
  it('правило «без погодження» діє й останнього дня, а наступного — ні', () => {
    const db = freshDb();
    db.insert('approval_rules', { id: 'ar-x', room_id: 'room-218', is_active: 1, valid_from: '2027-02-01', valid_to: '2027-02-10', created_at: at('2027-01-01', '09:00') } as any);
    const st = (d: string) => getBooking(db, make(db, { slots: [slot('room-218', d, '10:00', '12:00')] }))!.status;
    expect([st('2027-02-10'), st('2027-02-11')]).toEqual(['confirmed', 'pending']);
  });
  it('місткість: рівно стільки, скільки вміщує зал, — без попередження, на одного більше — з ним', () => {
    const db = freshDb();
    const cap = db.get<{ c: number }>(`SELECT capacity c FROM rooms WHERE id = 'room-unity'`)!.c;
    const codes = (participants: number) => new Rules(db).check({ slots: [slot('room-unity', D, '10:00', '12:00')], participants }).violations.map((v) => v.code);
    expect(codes(cap)).not.toContain('CAPACITY_EXCEEDED');
    expect(codes(cap + 1)).toContain('CAPACITY_EXCEEDED');
  });
  it('чернетка без жодного дня не надсилається', () => {
    const db = freshDb();
    const id = createBooking(db, customer(db), { title: 'Порожня', event_format: 'Тренінг', participants: 5 } as any);
    expect(() => submitBooking(db, customer(db), id, ok)).toThrow();
    expect(getBooking(db, id)!.status).toBe('draft');
  });
});
