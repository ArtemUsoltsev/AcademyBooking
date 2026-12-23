// Повторний аудит 2026-12-23: кожен тест закріплює одне виправлення (docs/audit/2026-12-23/REPORT.md).
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { Db } from '../src/db/db.ts';
import { createAccessLink, loginByLink } from '../src/domain/auth.ts';
import { approveBooking, cancelBooking, createBooking, decideChange, extendHold, getBooking, rejectBooking, requestChange, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { tick } from '../src/domain/jobs.ts';
import { checkShape } from '../src/domain/limits.ts';
import { collectPastContacts, dropDietaryNotes, peopleMask } from '../src/domain/privacy.ts';
import { createManualRequest, orderRequest, providerAction } from '../src/domain/services.ts';
import { setSetting } from '../src/domain/settings.ts';
import { dashboard } from '../src/domain/stats.ts';
import { clock, nowIso, WorkCalendar } from '../src/domain/time.ts';
import { contract } from '../src/http/contract.ts';
import { inviteParticipant, resetStand, upsertParticipant } from '../src/demo/stand.ts';
import { mailConfigFromEnv, processMailQueue } from '../src/mail/queue.ts';
import { actor, admin, at, customer, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const D = '2027-01-20';
const D2 = '2027-01-21';
const backupDir = mkdtempSync(join(tmpdir(), 'ab-audit-'));
afterEach(() => clock.set(null));

const REASON = (db: TestDb) => db.get<{ id: string }>('SELECT id FROM cancellation_reasons LIMIT 1')!.id;
const notes = (db: TestDb, template: string) => db.all<any>('SELECT * FROM notifications WHERE template = $t ORDER BY rowid', { t: template });
const request = (db: TestDb, booking: string, code: string) =>
  db.get<any>(`SELECT r.* FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b AND t.code = $c AND r.status <> 'cancelled'`, { b: booking, c: code });
const coffee = (day = D) => ({ service_item_id: 'si-coffee', quantity: 20, serve_at: at(day, '11:30') });
const base = { title: 'Тренінг', event_format: 'Тренінг', participants: 20 };

/** Погоджена заявка замовника. */
function confirmed(db: TestDb, extra: Record<string, any> = {}, by = customer(db)) {
  const id = createBooking(db, by, { ...base, slots: [slot('room-unity', D, '10:00', '17:00')], ...extra });
  submitBooking(db, by, id, { acknowledge_warnings: true });
  approveBooking(db, admin(db), id, { acknowledge_warnings: true });
  return id;
}
/** Код помилки, з якою впав виклик. */
function code(fn: () => unknown) {
  try { fn(); } catch (e) { return (e as { code?: string }).code; }
  return 'без помилки';
}
/** Відкритий стенд: гість-адміністратор ним не керує. */
function stand(db: TestDb) {
  const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir, secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
  const call = async (path: string, cookie?: string, init: { method?: string; body?: unknown } = {}) => {
    const res = await app.request(`/booking/api${path}`, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined });
    const text = await res.text();
    return { status: res.status, text, json: (text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  const guest = async (persona: string) => (await call('/auth/guest', undefined, { body: { persona_id: persona } })).cookie!;
  return { app, call, guest };
}
const participant = (db: TestDb, roles: any[], extra: Record<string, any> = {}) =>
  upsertParticipant(db, { full_name: 'Справжня Людина', email: 'real.person@corp.example', roles, company_id: 'co-trading', service_type_codes: ['catering'], ...extra });

describe('входи й сесії', () => {
  it('вхід з листа служби — лише роль виконавця, навіть якщо людина ще й адміністратор', async () => {
    const db = freshDb();
    const { call } = stand(db);
    const uid = participant(db, ['admin', 'provider']);
    const { cookie, json } = await call('/auth/link', undefined, { body: { token: createAccessLink(db, uid, 'provider') } });
    expect(json).toMatchObject({ active_role: 'provider', stand_admin: false });
    expect(json.roles.map((r: any) => r.role)).toEqual(['provider']);
    expect((await call('/auth/role', cookie, { body: { role: 'admin' } })).status).toBe(403);
    expect((await call('/audit', cookie)).status).toBe(403);
    expect((await call('/users', cookie)).status).toBe(403);
    expect((await call('/tasks', cookie)).status).toBe(200);
    // роль виконавця забрали — вхід не перетворюється на іншу роль
    db.run(`DELETE FROM user_roles WHERE user_id = $u AND role = 'provider'`, { u: uid });
    expect((await call('/auth/me', cookie)).status).toBe(401);
  });

  it('сесія з листа не живе довше за посилання', () => {
    const db = freshDb();
    const uid = participant(db, ['provider']);
    const token = createAccessLink(db, uid, 'provider');
    clock.set(at('2027-02-05', '09:00'));
    loginByLink(db, token, 'provider');
    const link = db.get<any>('SELECT * FROM access_links')!;
    expect(db.get<any>('SELECT * FROM sessions')).toMatchObject({ link_id: link.id, expires_at: link.expires_at });
  });

  it('нове особисте посилання закриває входи за старим і посилання з листів; власна поточна сесія лишається', () => {
    const db = freshDb();
    const uid = participant(db, ['admin', 'provider']);
    const invite = () => inviteParticipant(db, uid, 'https://example.test', false).url!.split('/i/')[1];
    const first = invite();
    const elsewhere = loginByLink(db, first, 'invite');
    const mine = loginByLink(db, first, 'invite');
    loginByLink(db, createAccessLink(db, uid, 'provider'), 'provider');
    expect(db.all('SELECT * FROM sessions')).toHaveLength(3);
    inviteParticipant(db, uid, 'https://example.test', false, undefined, mine);
    expect(elsewhere).not.toBe(mine);
    expect(db.all<any>('SELECT via FROM sessions')).toEqual([{ via: 'invite' }]);
    expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM access_links WHERE revoked_at IS NULL')!.n).toBe(1);
  });

  it('вимкнений учасник втрачає сесії й посилання назавжди', () => {
    const db = freshDb();
    const uid = participant(db, ['admin']);
    const token = inviteParticipant(db, uid, 'https://example.test', false).url!.split('/i/')[1];
    loginByLink(db, token, 'invite');
    upsertParticipant(db, { full_name: 'Справжня Людина', email: 'real.person@corp.example', roles: ['admin'], is_active: false }, undefined, uid);
    upsertParticipant(db, { full_name: 'Справжня Людина', email: 'real.person@corp.example', roles: ['admin'], is_active: true }, undefined, uid);
    expect(db.all('SELECT * FROM sessions')).toHaveLength(0);
    expect(code(() => loginByLink(db, token, 'invite'))).toBe('link_revoked');
  });

  it('минулі сесії прибирає фонове правило', async () => {
    const db = freshDb();
    await stand(db).guest('u-admin');
    clock.set(at('2027-01-15', '09:00'));
    tick(db);
    expect(db.all('SELECT * FROM sessions')).toHaveLength(1);
    clock.set(at('2027-01-19', '09:00'));
    tick(db);
    expect(db.all('SELECT * FROM sessions')).toHaveLength(0);
  });
});

describe('межі запитів', () => {
  it('забагато днів, задовгий день і далека дата — 400, а не довгий підрахунок', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const c = await guest('u-hr-trading');
    const check = (slots: unknown) => call('/availability/check', c, { body: { slots, participants: 5 } });
    const one = slot('room-unity', D, '10:00', '11:00');
    expect((await check([one])).status).toBe(200);
    expect((await check(Array(31).fill(one))).json.code).toBe('validation_error');
    expect((await check([{ ...one, end_at: at('2027-01-25', '10:00') }])).json.code).toBe('slot_too_long');
    expect((await check([slot('room-unity', '2999-01-20', '10:00', '11:00')])).json.code).toBe('date_out_of_range');
    expect((await call('/bookings', c, { body: { ...base, slots: [slot('room-unity', '2999-01-20', '10:00', '11:00')] } })).json.code).toBe('date_out_of_range');
    expect((await call('/bookings', c, { body: { ...base, notes: 'я'.repeat(100_000), slots: [one] } })).status).toBe(413);
  });

  it('звіт — не більше ніж за рік', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const c = await guest('u-admin');
    expect((await call('/reports/dashboard?from=2028-01-01&to=2028-12-31', c)).status).toBe(200); // високосний рік — ще рік
    expect((await call('/reports/dashboard?from=1900-01-01&to=2100-01-01', c)).json.code).toBe('range_too_long');
    expect((await call('/reports/dashboard?from=2027-02-01&to=2027-01-01', c)).json.code).toBe('bad_range');
  });

  it('налаштування мають верхні межі, а завеликий строк у базі не зациклює сервер', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const c = await guest('u-admin');
    for (const body of [{ buffer_before_default_min: 1e12 }, { hold_extension_working_days: 2e9 }, { provider_link_days: 9e15 }, { working_hours_to: '99:99' }])
      expect((await call('/settings', c, { method: 'PATCH', body })).json?.code, JSON.stringify(body)).toBe('validation_error');
    expect((await call('/settings', c, { method: 'PATCH', body: { working_hours_from: '21:00' } })).json.code).toBe('bad_range');
    setSetting(db, 'hold_extension_working_days', 2e9);
    const id = createBooking(db, admin(db), { ...base, slots: [slot('room-unity', D, '10:00', '17:00')] });
    submitBooking(db, admin(db), id, { acknowledge_warnings: true, hold_until: at('2027-01-15', '18:00') });
    expect(code(() => extendHold(db, admin(db), id))).toBe('range_too_long');
    expect(new WorkCalendar(db).workingDaysBefore(nowIso(), '9999-01-01T00:00:00.000Z')).toBe(1000);
  });

  it('лист, для якого не створилось посилання, не зупиняє чергу', async () => {
    const db = freshDb();
    clock.set(at('2027-01-11', '10:00'));
    db.run(`INSERT INTO meta(key, value) VALUES ('real_mail', '1') ON CONFLICT(key) DO UPDATE SET value = '1'`);
    const uid = participant(db, ['provider']);
    const letter = (id: string, kind: string) => db.insert('notifications', { id, user_id: uid, to_email: 'x@corp.example', template: 't', subject: id, body_text: '', link_path: '/tasks', link_kind: kind, button_label: 'Відкрити', created_at: nowIso(), mail_status: 'queued', mail_next_at: nowIso() });
    letter('n1', 'provider');
    letter('n2', 'app');
    setSetting(db, 'provider_link_days', 9e15);
    const sent: string[] = [];
    await processMailQueue(db, async (m) => { sent.push(m.subject); }, mailConfigFromEnv({}));
    expect(sent).toEqual(['n2']);
    expect(db.get<any>(`SELECT * FROM notifications WHERE id = 'n1'`)).toMatchObject({ mail_status: 'queued', mail_attempts: 1 });
  });
});

describe('дані справжніх людей', () => {
  const typed = { name: 'Колега Вписаний', email: 'typed@corp.example', phone: '+380670003344' };

  it('замінений контакт, контакт із запиту на зміну й колишнє ім\'я гостю не видно', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const uid = participant(db, ['customer']);
    const me = { ...actor(db, uid, 'customer'), sessionVia: 'invite' };
    const id = confirmed(db, { title: 'Справжня Людина запрошує', responsible: typed }, me);
    updateBooking(db, me, id, { responsible: { name: 'Інша Особа', email: 'other@corp.example' } } as any);
    requestChange(db, me, id, { responsible: { name: 'Третя Особа', phone: '+380670009900' } } as any);
    upsertParticipant(db, { full_name: 'Нове Прізвище', email: 'new.name@corp.example', roles: ['customer'] }, undefined, uid);
    const g = await guest('u-admin');
    const seen = (await call('/audit?limit=500', g)).text + (await call(`/bookings/${id}`, g)).text + (await call('/bookings', g)).text;
    expect(seen).toContain('Учасник стенду');
    for (const s of ['Колега Вписаний', 'typed@corp', '380670003344', 'Інша Особа', 'other@corp', 'Третя Особа', '380670009900', 'Справжня Людина', 'Нове Прізвище']) expect(seen).not.toContain(s);
    // база, заповнена до появи переліку контактів: збираємо їх із журналу під час запуску
    db.run('DELETE FROM private_contacts');
    collectPastContacts(db);
    expect(peopleMask(db)('Колега Вписаний, Третя Особа')).toBe('Учасник стенду, Учасник стенду');
  });

  it('вигадана персона, обрана відповідальною, лишається видимою', () => {
    const db = freshDb();
    const uid = participant(db, ['customer']);
    const persona = db.get<{ id: string; full_name: string }>(`SELECT id, full_name FROM users WHERE id = 'u-hr-trading'`)!;
    createBooking(db, actor(db, uid, 'customer'), { ...base, slots: [], responsible: { user_id: persona.id } });
    expect(peopleMask(db)(persona.full_name)).toBe(persona.full_name);
  });

  it('пошук гостя за прихованим іменем нічого не знаходить; табло без входу імен не показує', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const me = { ...actor(db, participant(db, ['customer']), 'customer'), sessionVia: 'invite' };
    clock.set(at(D, '09:00'));
    db.run(`UPDATE service_types SET lead_working_days = 0`);
    confirmed(db, { title: 'Зустріч: Справжня Людина', responsible: typed, slots: [slot('room-unity', D, '10:00', '12:00')] }, me);
    expect((await call(`/bookings?q=${encodeURIComponent('вписан')}`, await guest('u-admin'))).json.total).toBe(0);
    expect((await call(`/bookings?q=${encodeURIComponent('зустріч')}`, await guest('u-admin'))).json.total).toBe(1);
    const room = db.get<{ code: string }>(`SELECT code FROM rooms WHERE id = 'room-unity'`)!.code;
    const display = await call(`/display/${room}`);
    expect(display.text).toContain('Учасник стенду');
    expect(display.text).not.toContain('Справжня Людина');
  });

  it('харчові обмеження отримує лише кейтеринг; давні завдання очищено', () => {
    const db = freshDb();
    const id = confirmed(db, { items: [coffee()], dietary_notes: 'алергія на горіхи' });
    expect(request(db, id, 'catering').payload_json).toContain('горіхи');
    expect(request(db, id, 'cleaning').payload_json).not.toContain('горіхи');
    db.run(`UPDATE service_requests SET payload_json = json_set(payload_json, '$.dietary_notes', 'алергія на горіхи')`);
    dropDietaryNotes(db);
    expect(request(db, id, 'catering').payload_json).toContain('горіхи');
    expect(request(db, id, 'cleaning').payload_json).not.toContain('горіхи');
  });

  it('чужу чернетку, і видалену теж, не відкрити й не знайти в списку', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const id = createBooking(db, customer(db), { ...base, slots: [slot('room-unity', D, '10:00', '17:00')] });
    const boss = await guest('u-admin');
    expect((await call(`/bookings/${id}`, boss)).status).toBe(404);
    cancelBooking(db, customer(db), id);
    expect((await call(`/bookings/${id}`, boss)).status).toBe(404);
    expect((await call('/bookings', boss)).json.total).toBe(0);
    expect((await call('/bookings', await guest('u-hr-trading'))).json.total).toBe(1);
  });
});

describe('постачальники й табло', () => {
  it('гість не впише справжню пошту постачальника, учасник — впише', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const g = await guest('u-admin');
    const set = (c: string, email: string) => call('/suppliers/sup-smak', c, { method: 'PATCH', body: { email } });
    expect((await set(g, 'someone@mail.example.ua')).json.code).toBe('supplier_email_people_only');
    expect((await set(g, 'new@smak.example.com')).status).toBe(200);
    expect((await call('/suppliers', g, { body: { service_code: 'catering', name: 'Новий', email: 'someone@mail.example.ua' } })).status).toBe(403);
    expect((await call('/suppliers/sup-smak', g, { method: 'PATCH', body: { name: '   ' } })).json.code).toBe('name_required');
    const uid = participant(db, ['admin']);
    const token = inviteParticipant(db, uid, 'https://example.test', false).url!.split('/i/')[1];
    expect((await set((await call('/auth/invite', undefined, { body: { token } })).cookie!, 'orders@supplier.example.ua')).status).toBe(200);
  });

  it('скасування замовлення йде на адресу, куди пішло замовлення', () => {
    const db = freshDb();
    const id = confirmed(db, { items: [coffee()] });
    orderRequest(db, admin(db), request(db, id, 'catering').id, { channel: 'supplier', supplier_id: 'sup-smak' });
    db.run(`UPDATE suppliers SET email = 'changed@smak.example.com' WHERE id = 'sup-smak'`);
    cancelBooking(db, admin(db), id, REASON(db));
    expect(notes(db, 'supplier_order_cancelled').map((n) => n.to_email)).toEqual(['events@smak.example.com']);
  });

  it('про ту саму несправність з табло — одне повідомлення, про зал — не частіше ніж тричі за 10 хвилин', async () => {
    const db = freshDb();
    const { call } = stand(db);
    const r = db.get<any>(`SELECT r.code, i.id AS eq FROM rooms r JOIN equipment_items i ON i.room_id = r.id WHERE r.kind = 'bookable' AND i.status = 'working' LIMIT 1`)!;
    const report = (body: unknown) => call(`/display/${r.code}/issues`, undefined, { body });
    const first = await report({ equipment_item_id: r.eq, comment: 'не вмикається' });
    expect(first.status).toBe(201);
    const letters = notes(db, 'issue_reported').length;
    const second = await report({ equipment_item_id: r.eq, comment: 'блимає' });
    expect(second.json).toMatchObject({ id: first.json.id, comment: 'не вмикається; блимає' });
    expect(notes(db, 'issue_reported')).toHaveLength(letters);
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await report({ comment: 'холодно' })).status);
    expect(codes).toEqual([201, 201, 201, 429]);
  });
});

describe('заявки', () => {
  it('запитом на зміну захід не передати іншому бізнесу', () => {
    const db = freshDb();
    const id = confirmed(db);
    expect(code(() => requestChange(db, customer(db), id, { company_id: 'co-energo' } as any))).toBe('own_company_only');
    expect(code(() => requestChange(db, customer(db), id, { event_kind: 'external' } as any))).toBe('external_admin_only');
    expect(getBooking(db, id)!.company_id).toBe('co-trading');
  });

  it('зміну з попередженнями погоджують лише після підтвердження', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const id = confirmed(db);
    const capacity = db.get<{ capacity: number }>(`SELECT capacity FROM rooms WHERE id = 'room-unity'`)!.capacity;
    const cr = requestChange(db, customer(db), id, { participants: capacity + 1 } as any);
    const g = await guest('u-admin');
    const no = await call(`/change-requests/${cr}/decision`, g, { body: { approve: true } });
    expect(no).toMatchObject({ status: 409, json: { code: 'warnings_not_acknowledged' } });
    expect(no.json.details.violations.map((v: any) => v.code)).toContain('CAPACITY_EXCEEDED');
    expect(getBooking(db, id)!.participants).toBe(20);
    expect(db.get<any>('SELECT status FROM change_requests')!.status).toBe('pending');
    expect((await call(`/change-requests/${cr}/decision`, g, { body: { approve: true, acknowledge_warnings: true } })).status).toBe(200);
    expect(getBooking(db, id)!.participants).toBe(capacity + 1);
  });

  it('відхилити зміну можна без жодних підтверджень', () => {
    const db = freshDb();
    const id = confirmed(db);
    const cr = requestChange(db, customer(db), id, { participants: 21 } as any);
    decideChange(db, admin(db), cr, false, 'ні');
    expect(db.get<any>('SELECT status FROM change_requests')!.status).toBe('rejected');
  });

  it('видалена чернетка — не скасування у звітах', () => {
    const db = freshDb();
    const draft = createBooking(db, customer(db), { ...base, slots: [slot('room-unity', D, '10:00', '17:00')] });
    cancelBooking(db, customer(db), draft);
    const real = confirmed(db);
    cancelBooking(db, admin(db), real, REASON(db));
    const d = dashboard(db, { from: '2027-01-01', to: '2027-01-31' });
    expect(d.cancellations.total).toBe(1);
    expect(d.reliability.people.find((p) => p.user_id === 'u-hr-trading')).toMatchObject({ submitted: 1, cancelled: 1 });
  });

  it('відхилити й погодити може лише адміністратор', () => {
    const db = freshDb();
    const id = createBooking(db, customer(db), { ...base, slots: [slot('room-unity', D, '10:00', '17:00')] });
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    expect(code(() => rejectBooking(db, customer(db), id, 'передумали'))).toBe('forbidden');
    expect(code(() => approveBooking(db, customer(db), id, {}))).toBe('forbidden');
    expect(getBooking(db, id)!.status).toBe('pending');
  });

  it('пізнє скасування — коли до початку лишилось менше двох повних робочих днів', () => {
    // захід у середу 20.01: у п'ятницю попереду ще пн і вт (не пізно), у понеділок — лише вт (пізно)
    for (const [day, late] of [['2027-01-15', false], ['2027-01-18', true]] as const) {
      const db = freshDb();
      const id = confirmed(db);
      clock.set(at(day, '10:00'));
      expect(cancelBooking(db, admin(db), id, REASON(db)).is_late, day).toBe(late);
    }
  });
});

describe('запити службам', () => {
  it('захід на кілька днів: у листі всі дні, у темі — що їх кілька', () => {
    const db = freshDb();
    const id = confirmed(db, { slots: [slot('room-unity', D, '10:00', '17:00'), slot('room-excellence', D2, '09:00', '13:00')], items: [coffee()] });
    clock.set(at('2027-01-19', '10:00'));
    tick(db);
    const letter = notes(db, 'service_request_new').find((n) => n.subject.startsWith('Кейтеринг') || n.subject.includes('Кейтеринг'))!;
    expect(letter.subject).toContain('20.01 з 10:00 до 17:00 і ще 1 день');
    expect(letter.body_text).toContain('21.01 з 09:00 до 13:00');
    expect(id).toBeTruthy();
  });

  it('запит, створений вручну, іде за заходом: новий день, зал і час подачі', () => {
    const db = freshDb();
    const id = confirmed(db);
    const sent = createManualRequest(db, admin(db), id, 'catering', [{ name: 'Вода', quantity: 10, serve_at: at(D, '12:00') }], true);
    const planned = createManualRequest(db, admin(db), id, 'tech', [{ name: 'Черговий технік', quantity: 1 }], false);
    providerAction(db, admin(db), sent, 'accept');
    const row = (x: string) => db.get<any>('SELECT * FROM service_requests WHERE id = $id', { id: x })!;
    const plannedBefore = row(planned).scheduled_send_at;
    updateBooking(db, admin(db), id, { slots: [slot('room-excellence', '2027-01-27', '10:00', '17:00')], acknowledge_warnings: true } as any);
    expect(row(sent)).toMatchObject({ status: 'sent', changed_since_sent: 1, accepted_at: null });
    expect(JSON.parse(row(sent).payload_json).slots[0].start_at).toBe(at('2027-01-27', '10:00'));
    expect(JSON.parse(row(sent).items_json)).toMatchObject([{ name: 'Вода', quantity: 10, serve_at: at('2027-01-27', '12:00') }]);
    expect(notes(db, 'service_request_changed').length).toBeGreaterThan(0);
    expect(row(planned).status).toBe('planned');
    expect(row(planned).scheduled_send_at > plannedBefore).toBe(true);
  });
});

describe('робота сервера', () => {
  it('перевірка стану бачить непрацездатну базу', async () => {
    const db = freshDb();
    const { app } = stand(db);
    expect((await app.request('/booking/healthz')).status).toBe(200);
    db.close();
    expect((await app.request('/booking/healthz')).status).toBe(503);
  });

  it('некоректна адреса — 400; сторінки не можна вбудувати на чужий сайт', async () => {
    const { app } = stand(freshDb());
    const web = mkdtempSync(join(tmpdir(), 'ab-web-'));
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(web, 'index.html'), '<!doctype html>');
    const withWeb = createApp(freshDb(), { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir, secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null }, web);
    expect((await withWeb.request('/booking/%')).status).toBe(400);
    expect((await app.request('/booking/healthz')).headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
  });

  it('закрита база не лишає поруч файлів -wal і -shm', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'ab-wal-')), 'a.sqlite');
    const db = new Db(file);
    db.run(`INSERT INTO meta(key, value) VALUES ('x', '1')`);
    expect(existsSync(`${file}-wal`)).toBe(true);
    db.close();
    expect(existsSync(`${file}-wal`)).toBe(false);
    expect(existsSync(`${file}-shm`)).toBe(false);
  });

  it('повне очищення стенду лишає запис у журналі', () => {
    const db = freshDb();
    resetStand(db, 'full', backupDir, admin(db));
    expect(db.all<any>('SELECT action, summary FROM audit')).toMatchObject([{ action: 'reset' }]);
  });
});

describe('незалежний аудит 2026-12-23', () => {
  it('кожне число й кожен перелік у запитах мають межу в контракті', () => {
    const deref = (o: any): any => (o?.$ref ? deref(o.$ref.slice(2).split('/').reduce((x: any, k: string) => x[k], contract)) : o);
    const open: string[] = [];
    const walk = (schema: any, path: string) => {
      const s = deref(schema) ?? {};
      const types = [s.type].flat();
      if ((types.includes('integer') || types.includes('number')) && s.maximum === undefined) open.push(path);
      if (types.includes('array') && s.maxItems === undefined) open.push(path);
      for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${path}.${k}`);
      if (s.items) walk(s.items, `${path}[]`);
      for (const v of [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])]) walk(v, path);
    };
    for (const item of Object.values<any>(contract.paths)) for (const m of ['get', 'post', 'patch', 'put', 'delete']) {
      const op = item[m];
      if (!op) continue;
      for (const p of [...(item.parameters ?? []), ...(op.parameters ?? [])]) walk(deref(p).schema, `${op.operationId}?${deref(p).name}`);
      walk(deref(op.requestBody)?.content?.['application/json']?.schema, op.operationId);
    }
    expect(open).toEqual([]);
  });

  it('місткість залу поза межею не потрапляє в базу, зали читаються далі', async () => {
    const db = freshDb();
    const s = stand(db);
    const cookie = await s.guest('u-admin');
    for (const capacity of [1001, 1e18, 9007199254740993]) expect((await s.call('/rooms/room-unity', cookie, { method: 'PATCH', body: { capacity } })).status).toBe(400);
    expect((await s.call('/rooms/room-unity', cookie, { method: 'PATCH', body: { capacity: 40 } })).json.capacity).toBe(40);
    expect((await s.call('/rooms', cookie)).status).toBe(200);
  });

  it('запобіжник діє й там, де в контракті межу забули: число, перелік, текст, вкладеність', () => {
    const nested = (n: number): unknown => (n ? [nested(n - 1)] : 1);
    for (const bad of [{ n: 1e10 }, { n: -1e300 }, { a: Array(1001).fill('x') }, { t: 'я'.repeat(10001) }, nested(20)]) expect(code(() => checkShape(bad))).toBe('validation_error');
    expect(code(() => checkShape({ n: 1000, a: ['x'], t: 'я'.repeat(10000), z: null }))).toBe('без помилки');
  });

  it('перевірка стану помічає, що зали не читаються', async () => {
    const db = freshDb();
    const s = stand(db);
    db.raw.exec("UPDATE rooms SET capacity = 9007199254740993 WHERE id = 'room-unity'");
    expect((await s.app.request('/booking/healthz')).status).toBe(503);
  });

  it('звіт на межі календаря — відмова, а не нескінченний цикл', async () => {
    const db = freshDb();
    const s = stand(db);
    const cookie = await s.guest('u-admin');
    for (const q of ['from=9999-12-01&to=9999-12-31', 'from=0001-01-01&to=0001-01-31', 'from=2060-01-01&to=2060-01-31']) {
      expect((await s.call(`/reports/dashboard?${q}`, cookie)).json.code).toBe('date_out_of_range');
      expect((await s.call(`/reports/export/bookings?${q}`, cookie)).json.code).toBe('date_out_of_range');
    }
    expect((await s.call('/reports/dashboard?from=2024-01-01&to=2024-12-31', cookie)).status).toBe(200);
    expect(new WorkCalendar().workingDaysIn('9999-12-27', '9999-12-31')).toHaveLength(5);
    expect(code(() => new WorkCalendar().shiftWorkingDays('не дата', 1))).toBe('bad_date');
  });

  it('налаштування поза контрактом не змінити, а зіпсоване значення в базі не зупиняє правил', async () => {
    const db = freshDb();
    const s = stand(db);
    const cookie = await s.guest('u-admin');
    for (const k of ['office_hours_from', 'office_hours_to', 'hold_reminder_days_before', 'constructor', 'щось'])
      expect((await s.call('/settings', cookie, { method: 'PATCH', body: { [k]: 'сміття' } })).status).toBe(400);
    expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM settings')!.n).toBe(0);
    setSetting(db, 'office_hours_from', 'сміття');
    setSetting(db, 'hold_reminder_days_before', { x: 1 });
    const id = createBooking(db, customer(db), { ...base, slots: [slot('room-unity', D, '10:00', '17:00')] });
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    expect(getBooking(db, id)!.respond_by).toMatch(/^2027-01-/);
    expect(() => tick(db)).not.toThrow();
  });

  it('позначити прочитаними можна до 200 сповіщень за раз, і лише свої', async () => {
    const db = freshDb();
    const s = stand(db);
    confirmed(db);
    const cookie = await s.guest('u-hr-trading');
    const mine = (await s.call('/notifications', cookie)).json.items as { id: string }[];
    const alien = db.get<{ id: string }>(`SELECT id FROM notifications WHERE user_id = 'u-admin'`)!.id;
    expect(mine.length).toBeGreaterThan(0);
    expect((await s.call('/notifications/read', cookie, { body: { ids: Array(201).fill('') } })).status).toBe(400);
    expect((await s.call('/notifications/read', cookie, { body: { ids: [mine[0].id, alien] } })).status).toBe(204);
    expect(db.get<any>('SELECT read_at FROM notifications WHERE id = $id', { id: mine[0].id })!.read_at).toBeTruthy();
    expect(db.get<any>('SELECT read_at FROM notifications WHERE id = $id', { id: alien })!.read_at).toBeNull();
  });

  it('ім\'я з апострофом, амперсандом чи іншим написанням приховано і в готовому листі', async () => {
    const db = freshDb();
    const s = stand(db);
    const uid = participant(db, ['customer'], { full_name: "Мар'яна Вигадана & Ко" });
    const me = actor(db, uid, 'customer');
    const id = createBooking(db, me, { ...base, title: 'Захід, веде Мар’яна  Вигадана & Ко', items: [coffee()], slots: [slot('room-unity', D, '10:00', '17:00')] });
    submitBooking(db, me, id, { acknowledge_warnings: true });
    approveBooking(db, admin(db), id, { acknowledge_warnings: true });
    tick(db); clock.set(at('2027-01-19', '10:00')); tick(db); // служби отримали листи з ім'ям контактної особи
    expect(db.all<any>('SELECT body_text FROM notifications').some((n) => n.body_text.includes("Мар'яна"))).toBe(true);
    const cookie = await s.guest('u-admin');
    for (const path of ['/demo/outbox?limit=200', `/bookings/${id}`, '/audit?limit=200']) {
      const res = await s.call(path, cookie);
      expect(res.status).toBe(200);
      expect(res.text).not.toMatch(/Мар(&#39;|['’ʼ])яна|Вигадана/);
    }
    expect(peopleMask(db)('Дзвонила мар&#39;яна вигадана &amp; Ко.')).toBe('Дзвонила Учасник стенду.');
  });
});

describe('дублі заявок', () => {
  const body = { title: 'Тренінг', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', D, '10:00', '17:00')], request_key: 'ключ-повтору-1' };
  const total = (db: TestDb) => db.get<{ n: number }>('SELECT COUNT(*) n FROM bookings')!.n;

  it('той самий запит удруге повертає ту саму чернетку, а після надсилання — відмову', async () => {
    const db = freshDb();
    const s = stand(db);
    const cookie = await s.guest('u-hr-trading');
    const first = await s.call('/bookings', cookie, { body });
    const again = await s.call('/bookings', cookie, { body });
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.json.id).toBe(first.json.id);
    expect(total(db)).toBe(1);
    expect((await s.call(`/bookings/${first.json.id}/submit`, cookie, { body: { acknowledge_warnings: true } })).status).toBe(200);
    const late = await s.call('/bookings', cookie, { body });
    expect([late.status, late.json.code]).toEqual([409, 'already_created']);
    expect(total(db)).toBe(1);
  });

  it('ключ діє лише для своєї людини; інший ключ або запит без ключа — нова заявка', async () => {
    const db = freshDb();
    const s = stand(db);
    const mine = await s.guest('u-hr-trading');
    const ids = [
      await s.call('/bookings', mine, { body }),
      await s.call('/bookings', await s.guest('u-hr-energo'), { body }),
      await s.call('/bookings', mine, { body: { ...body, request_key: 'ключ-повтору-2' } }),
      await s.call('/bookings', mine, { body: { ...body, request_key: undefined } }),
      await s.call('/bookings', mine, { body: { ...body, request_key: undefined } }),
    ].map((x) => x.json.id);
    expect(new Set(ids).size).toBe(5);
    expect((await s.call('/bookings', mine, { body: { ...body, request_key: 'x'.repeat(65) } })).status).toBe(400);
  });

  it('стара база без стовпця отримує його при відкритті, дані на місці', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'ab-old-')), 'old.sqlite');
    const old = new Db(path);
    old.raw.exec('DROP INDEX bookings_request_key; ALTER TABLE bookings DROP COLUMN request_key');
    old.raw.exec(`INSERT INTO companies (id, name, short_name, kind) VALUES ('co-old', 'Стара', 'Стара', 'internal');
      INSERT INTO bookings (id, number, title, event_kind, event_format, company_id, responsible_name, participants, status, created_at, updated_at)
      VALUES ('b-old', 'AB-2026-0001', 'Стара заявка', 'internal', 'Тренінг', 'co-old', 'Хтось', 5, 'draft', '2026-12-01T08:00:00.000Z', '2026-12-01T08:00:00.000Z')`);
    old.raw.close();
    const db = new Db(path);
    expect(db.get<any>(`SELECT title, request_key FROM bookings WHERE id = 'b-old'`)).toEqual({ title: 'Стара заявка', request_key: null });
    db.raw.close();
  });
});
