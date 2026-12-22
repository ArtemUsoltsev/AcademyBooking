// Перевірка коду й безпеки 2026-12-22: кожен тест — окрема знахідка.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { createAccessLink, loginByLink } from '../src/domain/auth.ts';
import { approveBooking, createBooking, getBooking, getSlots, holdBooking, rejectBooking, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { tick } from '../src/domain/jobs.ts';
import { applyPlacement } from '../src/domain/placement.ts';
import { Rules } from '../src/domain/rules.ts';
import { cancelRequest, createManualRequest, orderRequest, providerAction } from '../src/domain/services.ts';
import { clock, nowIso } from '../src/domain/time.ts';
import { inviteParticipant, upsertParticipant } from '../src/demo/stand.ts';
import { mailConfigFromEnv, processMailQueue } from '../src/mail/queue.ts';
import { actor, admin, at, customer, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const D = '2027-01-20';
const backupDir = mkdtempSync(join(tmpdir(), 'ab-review-'));
afterEach(() => clock.set(null));

const realMail = (db: TestDb) => db.run(`INSERT INTO meta(key, value) VALUES ('real_mail', '1')`);
const queued = (db: TestDb) => db.all<any>(`SELECT * FROM notifications WHERE mail_status = 'queued'`);
const notes = (db: TestDb, template: string) => db.all<any>('SELECT * FROM notifications WHERE template = $t', { t: template });
const request = (db: TestDb, booking: string, code = 'catering') =>
  db.get<any>(`SELECT r.* FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b AND t.code = $c AND r.status <> 'cancelled'`, { b: booking, c: code });
const coffee = (time = '11:30', day = D) => ({ service_item_id: 'si-coffee', quantity: 20, serve_at: at(day, time) });

/** Погоджена заявка замовника; запити службам уже надіслано. */
function confirmed(db: TestDb, extra: Record<string, any> = {}) {
  const id = createBooking(db, customer(db), { title: 'Тренінг', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', D, '10:00', '17:00')], items: [coffee()], ...extra });
  submitBooking(db, customer(db), id, { acknowledge_warnings: true });
  approveBooking(db, admin(db), id, { acknowledge_warnings: true });
  clock.set(at('2027-01-18', '09:00'));
  tick(db);
  return id;
}
/** Відкритий стенд: гість-адміністратор ним не керує. */
function stand(db: TestDb) {
  const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir, secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
  const call = (path: string, cookie?: string, init: { method?: string; body?: unknown } = {}) =>
    app.request(`/booking/api${path}`, { method: init.method ?? 'GET', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined });
  const guest = async (persona: string) => (await call('/auth/guest', undefined, { method: 'POST', body: { persona_id: persona } })).headers.get('set-cookie')!.split(';')[0];
  return { call, guest };
}

describe('безпека відкритого стенду', () => {
  it('гість не бачить імен, пошт і телефонів учасників у жодній відповіді; учасник за посиланням бачить', async () => {
    const db = freshDb();
    const pid = upsertParticipant(db, { full_name: 'Справжня Людина', email: 'real.person@corp.example', roles: ['admin', 'customer'], company_id: 'co-trading' });
    db.run(`UPDATE users SET phone = '+380670001122' WHERE id = $id`, { id: pid });
    const me = { ...actor(db, pid, 'customer'), sessionVia: 'invite' };
    const id = createBooking(db, me, { title: 'Захід', event_format: 'Нарада', participants: 20, slots: [slot('room-unity', D, '10:00', '12:00')], items: [coffee('10:30')] });
    submitBooking(db, me, id, { acknowledge_warnings: true });
    approveBooking(db, { ...actor(db, pid, 'admin'), sessionVia: 'invite' }, id, { acknowledge_warnings: true });
    const byHand = createBooking(db, me, { title: 'Ще', event_format: 'Нарада', participants: 5, slots: [slot('room-excellence', D, '10:00', '12:00')], responsible: { name: 'Колега Вписаний', email: 'typed@corp.example', phone: '+380670003344' } });
    submitBooking(db, me, byHand, { acknowledge_warnings: true });
    clock.set(at('2027-01-18', '09:00'));
    tick(db);
    orderRequest(db, { ...actor(db, pid, 'admin'), sessionVia: 'invite' }, request(db, id).id, { channel: 'supplier', supplier_id: 'sup-smak' });

    const secret = /Справжня Людина|real\.person|0001122|Колега Вписаний|typed@corp|0003344/i;
    const { call, guest } = stand(db);
    const adm = await guest('u-admin');
    const paths = ['/users', '/users?q=real.person', `/bookings/${id}`, `/bookings/${byHand}`, '/bookings', '/audit?limit=200', '/tasks', '/today', '/demo/outbox?limit=200',
      `/calendar?from=${D}T00:00:00Z&to=2027-01-21T00:00:00Z`, `/reports/dashboard?from=2027-01-01&to=2027-01-31`];
    for (const p of paths) {
      const res = await call(p, adm);
      expect(res.status, p).toBe(200);
      expect(await res.text(), p).not.toMatch(secret);
    }
    expect(((await (await call('/users?q=real.person', adm)).json()) as any[])).toEqual([]);
    const xlsx = new ExcelJS.Workbook();
    await xlsx.xlsx.load(await (await call('/reports/export/bookings?from=2027-01-01&to=2027-01-31', adm)).arrayBuffer() as any);
    const cells: string[] = [];
    xlsx.eachSheet((s) => s.eachRow((r) => r.eachCell((c) => cells.push(String(c.value)))));
    expect(cells.join('\n')).toContain('Захід');
    expect(cells.join('\n')).not.toMatch(secret);

    // вхід за посиланням у браузері, де була гостьова сесія, одразу показує своє ім'я
    const token = createAccessLink(db, pid, 'invite');
    const login = await call('/auth/invite', adm, { method: 'POST', body: { token } });
    const own = login.headers.get('set-cookie')!.split(';')[0];
    expect(await login.text()).toContain('Справжня Людина');
    expect(await (await call(`/bookings/${id}`, own)).text()).toContain('real.person@corp.example');
  });

  it('справжній лист постачальнику — лише за дією учасника й на справжню адресу', () => {
    const db = freshDb();
    realMail(db);
    const r = request(db, confirmed(db));
    db.run(`UPDATE suppliers SET email = 'orders@real-supplier.ua' WHERE id = 'sup-smak'`);
    const order = (via: string, sup: string) => orderRequest(db, { ...admin(db), sessionVia: via }, r.id, { channel: 'supplier', supplier_id: sup });
    order('guest', 'sup-smak');
    expect(queued(db)).toHaveLength(0);
    order('invite', 'sup-smak');
    expect(queued(db).map((n) => n.to_email)).toEqual(['orders@real-supplier.ua']);
    order('invite', 'sup-kava'); // вигадана адреса з піддоменом example.com; попередньому — лист про скасування
    expect(queued(db).map((n) => n.template)).toEqual(['supplier_order', 'supplier_order_cancelled']);
    db.run(`UPDATE suppliers SET email = 'a@b.ua, c@d.ua' WHERE id = 'sup-bufet'`);
    expect(() => order('invite', 'sup-bufet')).toThrow(expect.objectContaining({ code: 'supplier_bad_email' }));
  });

  it('пошту постачальника перевіряє контракт', async () => {
    const { call, guest } = stand(freshDb());
    const adm = await guest('u-admin');
    const add = (email: string | null) => call('/suppliers', adm, { method: 'POST', body: { service_code: 'catering', name: 'Новий', email } });
    expect((await add('не пошта')).status).toBe(400);
    expect((await add(null)).status).toBeLessThan(300);
  });

  it('повідомлення з табло і дії гостя не йдуть на справжні пошти — ні одразу, ні фоновими правилами', async () => {
    const db = freshDb();
    realMail(db);
    upsertParticipant(db, { full_name: 'Служба Техніки', email: 'tech@corp.ua', roles: ['admin', 'provider'], service_type_codes: ['tech', 'catering'] });
    const { call } = stand(db);
    expect((await call('/display/unity/issues', undefined, { method: 'POST', body: { comment: 'Довільний текст' } })).status).toBeLessThan(300);
    expect(notes(db, 'issue_reported').length).toBeGreaterThan(1); // у стрічці повідомлення є
    const id = confirmed(db); // гостьові дії + tick, що надсилає запити службам
    expect(request(db, id).status).toBe('sent');
    expect(queued(db)).toHaveLength(0);
  });

  it('заявка, яку останнім змінював учасник: фонові правила надсилають справжні листи', () => {
    const db = freshDb();
    realMail(db);
    const pid = upsertParticipant(db, { full_name: 'Служба Кухні', email: 'cook@corp.ua', roles: ['admin', 'provider'], service_type_codes: ['catering'] });
    const me = { ...actor(db, pid, 'admin'), sessionVia: 'invite' };
    const id = createBooking(db, me, { title: 'Тренінг', event_format: 'Тренінг', participants: 20, company_id: 'co-trading', slots: [slot('room-unity', D, '10:00', '17:00')], items: [coffee()] });
    submitBooking(db, me, id, { acknowledge_warnings: true });
    clock.set(at('2027-01-18', '09:00'));
    tick(db);
    expect(queued(db).map((n) => n.template)).toContain('service_request_new');
  });
});

describe('служби дізнаються про зміни', () => {
  it('харчові обмеження: кейтеринг приймає запит ще раз; назва й контакт — лише до відома', () => {
    const db = freshDb();
    const id = confirmed(db);
    const cook = actor(db, 'u-catering', 'provider');
    providerAction(db, cook, request(db, id).id, 'accept');
    updateBooking(db, customer(db), id, { title: 'Тренінг з продажів' } as any);
    expect(request(db, id)).toMatchObject({ status: 'accepted', changed_since_sent: 1 });
    expect(notes(db, 'service_request_changed').at(-1).body_text).toMatch(/назва тепер: «Тренінг з продажів»[\s\S]*ще раз не потрібно/);
    updateBooking(db, customer(db), id, { dietary_notes: 'Алергія на горіхи' } as any);
    const r = request(db, id);
    expect(r).toMatchObject({ status: 'sent', accepted_at: null });
    expect(JSON.parse(r.payload_json).dietary_notes).toBe('Алергія на горіхи');
    expect(notes(db, 'service_request_changed').at(-1).body_text).toContain('харчові обмеження тепер: Алергія на горіхи');
  });

  it('замовлення в постачальника: про зміну нагадуємо адміністратору, про скасування пишемо постачальнику', () => {
    const db = freshDb();
    const id = confirmed(db);
    orderRequest(db, admin(db), request(db, id).id, { channel: 'supplier', supplier_id: 'sup-smak' });
    updateBooking(db, admin(db), id, { participants: 24, items: [{ ...coffee(), quantity: 24 }], acknowledge_warnings: true } as any);
    const note = notes(db, 'supplier_order_outdated');
    expect(note.map((n) => n.user_id)).toContain('u-admin');
    expect(note[0].body_text).toContain('Замовити інакше');
    expect(request(db, id).changed_since_sent).toBe(1);
    orderRequest(db, admin(db), request(db, id).id, { channel: 'supplier', supplier_id: 'sup-smak' });
    expect(notes(db, 'supplier_order').at(-1).body_text).toContain('Це оновлене замовлення: воно замінює надіслане 18.01.2027');
    expect(request(db, id).changed_since_sent).toBe(0);
    updateBooking(db, admin(db), id, { items: [], acknowledge_warnings: true } as any);
    const letter = notes(db, 'supplier_order_cancelled');
    expect(letter).toHaveLength(1);
    expect(letter[0].to_email).toBe('events@smak.example.com');
    expect(notes(db, 'supplier_order_withdrawn').map((n) => n.user_id)).toContain('u-admin');
  });

  it('з постачальника на Д.Сервіс: служба отримує запит заново, зі своїм строком', () => {
    const db = freshDb();
    const id = confirmed(db);
    const rid = request(db, id).id;
    orderRequest(db, admin(db), rid, { channel: 'supplier', supplier_id: 'sup-smak' });
    providerAction(db, admin(db), rid, 'accept'); // «постачальник підтвердив»
    const before = notes(db, 'service_request_new').filter((n) => n.entity_id === rid).length;
    clock.set(at('2027-01-18', '12:00'));
    orderRequest(db, admin(db), rid, { channel: 'service' });
    expect(request(db, id)).toMatchObject({ channel: 'service', supplier_id: null, status: 'sent', accepted_at: null, sent_at: nowIso() });
    expect(notes(db, 'service_request_new').filter((n) => n.entity_id === rid).length).toBeGreaterThan(before);
    expect(notes(db, 'supplier_order_cancelled')).toHaveLength(1);
  });

  it('скасований вручну запит не повертається після правки, доки не зміниться сама потреба', () => {
    const db = freshDb();
    const id = confirmed(db);
    cancelRequest(db, admin(db), request(db, id).id, 'Кава не потрібна', { byHand: true });
    updateBooking(db, admin(db), id, { slots: [slot('room-unity', D, '10:00', '16:00')], acknowledge_warnings: true } as any);
    expect(request(db, id)).toBeUndefined();
    updateBooking(db, admin(db), id, { items: [], acknowledge_warnings: true } as any);
    updateBooking(db, admin(db), id, { items: [coffee()], acknowledge_warnings: true } as any); // замовили знову
    expect(request(db, id)).toBeTruthy();
  });

  it('відхилений резерв скасовує запити, створені вручну', () => {
    const db = freshDb();
    const id = createBooking(db, customer(db), { title: 'Нарада', event_format: 'Нарада', participants: 10, slots: [slot('room-unity', D, '10:00', '12:00')] });
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    holdBooking(db, admin(db), id);
    const rid = createManualRequest(db, admin(db), id, 'tech', [{ name: 'Ноутбук', quantity: 1 }], true);
    rejectBooking(db, admin(db), id, 'Зал закрито');
    expect(db.get<any>('SELECT status FROM service_requests WHERE id = $id', { id: rid }).status).toBe('cancelled');
  });
});

describe('заявка і правила', () => {
  it('захід, що вже йде: коментар і послуги змінити можна, новий час у минулому — ні', () => {
    const db = freshDb();
    const id = confirmed(db);
    clock.set(at(D, '11:00'));
    updateBooking(db, customer(db), id, { notes: 'Потрібна вода' } as any);
    updateBooking(db, admin(db), id, { participants: 22, slots: [slot('room-unity', D, '10:00', '18:00')], acknowledge_warnings: true } as any);
    expect(getBooking(db, id)).toMatchObject({ notes: 'Потрібна вода', participants: 22 });
    expect(() => updateBooking(db, admin(db), id, { slots: [slot('room-unity', D, '09:00', '18:00')], acknowledge_warnings: true } as any)).toThrow(expect.objectContaining({ code: 'conflict' }));
  });

  it('ознака «позаробочий час» перераховується після зміни часу', () => {
    const db = freshDb();
    const id = confirmed(db, { items: [] });
    expect(getBooking(db, id)!.after_hours).toBe(0);
    updateBooking(db, admin(db), id, { slots: [slot('room-unity', D, '10:00', '21:00')], acknowledge_warnings: true } as any);
    expect(getBooking(db, id)!.after_hours).toBe(1);
    updateBooking(db, admin(db), id, { slots: [slot('room-unity', D, '10:00', '15:00')], acknowledge_warnings: true } as any);
    expect(getBooking(db, id)!.after_hours).toBe(0);
  });

  it('Дзен-сад: рахуємо заходи, що йдуть одночасно, а не всі за проміжок', () => {
    const db = freshDb();
    for (const [f, t] of [['09:00', '11:00'], ['11:00', '13:00'], ['13:00', '15:00']]) {
      const id = createBooking(db, admin(db), { title: `З ${f}`, event_format: 'Нетворкінг', participants: 30, company_id: 'co-trading', slots: [slot('room-zen', D, f, t)] });
      submitBooking(db, admin(db), id, { acknowledge_warnings: true });
    }
    const codes = (people: number) => new Rules(db).check({ slots: [slot('room-zen', D, '09:00', '15:00')], participants: people }).violations.map((v) => v.code);
    expect(codes(20)).toContain('SHARED_PARALLEL');
    expect(codes(20)).not.toContain('SHARED_LIMIT');
    expect(codes(60)).toContain('SHARED_CAPACITY');
  });

  it('серед вільних варіантів немає Тераси, яку дають лише із Дзен-садом', () => {
    const db = freshDb();
    confirmed(db);
    clock.set(at('2027-01-11', '09:00'));
    const res = new Rules(db).check({ slots: [slot('room-unity', D, '10:00', '12:00')], participants: 20 });
    const rooms = res.violations.find((v) => v.code === 'ALTERNATIVES')!.alternatives!.rooms.map((r) => r.room_id);
    expect(rooms.length).toBeGreaterThan(0);
    expect(rooms).not.toContain('room-terrace');
    const s = { ...new Rules(db).computeSlot(slot('room-unity', D, '10:00', '12:00')) };
    for (const people of [20, 90]) expect(new Rules(db).alternatives(s, people).rooms.map((r) => r.room_id)).not.toContain('room-terrace');
  });

  it('пошук не залежить від регістру кирилиці', async () => {
    const db = freshDb();
    const id = createBooking(db, admin(db), { title: 'ЩОРІЧНИЙ Їжак', event_format: 'Нарада', participants: 5, company_id: 'co-trading', slots: [slot('room-unity', D, '10:00', '12:00')] });
    submitBooking(db, admin(db), id, { acknowledge_warnings: true });
    const { call, guest } = stand(db);
    const adm = await guest('u-admin');
    for (const q of ['щорічний їжак', 'ЇЖАК']) expect(((await (await call(`/bookings?q=${encodeURIComponent(q)}`, adm)).json()) as any).items.map((b: any) => b.id)).toEqual([id]);
    const name = db.get<{ n: string }>(`SELECT full_name AS n FROM users WHERE id = 'u-hr-trading'`)!.n;
    expect(((await (await call(`/users?q=${encodeURIComponent(name.toLowerCase())}`, adm)).json()) as any[]).map((u) => u.id)).toContain('u-hr-trading');
  });

  it('дводенний захід видно в «Сьогодні» і на другий день', async () => {
    const db = freshDb();
    const id = createBooking(db, admin(db), { title: 'Два дні', event_format: 'Тренінг', participants: 10, company_id: 'co-trading', slots: [slot('room-unity', '2027-01-19', '10:00', '12:00'), slot('room-unity', D, '14:00', '16:00')] });
    submitBooking(db, admin(db), id, { acknowledge_warnings: true });
    clock.set(at(D, '09:00'));
    const { call, guest } = stand(db);
    const today = (await (await call('/today', await guest('u-admin'))).json()) as any;
    expect(today.events.map((e: any) => e.id)).toContain(id);
  });

  it('табло частини залу показує захід, що займає весь зал, і навпаки', async () => {
    const db = freshDb();
    const id = createBooking(db, admin(db), { title: 'Стратегія', event_format: 'Нарада', participants: 40, company_id: 'co-trading', slots: [slot('room-218', D, '10:00', '12:00')] });
    submitBooking(db, admin(db), id, { acknowledge_warnings: true });
    clock.set(at(D, '10:30'));
    const code = db.get<{ code: string }>(`SELECT r.code FROM rooms r JOIN room_relations x ON x.room_id = r.id WHERE x.kind = 'part_of' AND x.related_room_id = 'room-218' LIMIT 1`)!.code;
    const d = (await (await stand(db).call(`/display/${code}`)).json()) as any;
    expect(d.current.title).toContain('Стратегія');
    expect(d.free_until).toBeNull();
  });
});

describe('розміщення дня', () => {
  it('перенесення на інший день: кава їде разом із заходом, лист називає старий зал', () => {
    const db = freshDb();
    const id = confirmed(db);
    const s = getSlots(db, id)[0];
    applyPlacement(db, admin(db), [{ slot_id: s.id, room_id: 'room-cinema', date: '2027-01-21' }]);
    expect(JSON.parse(getBooking(db, id)!.items_json)[0].serve_at).toBe(at('2027-01-21', '11:30'));
    const unity = db.get<{ name: string }>(`SELECT name FROM rooms WHERE id = 'room-unity'`)!.name;
    expect(notes(db, 'booking_changed').at(-1).body_text).toContain(`було ${unity}`);
  });
});

describe('черга листів', () => {
  const cfg = mailConfigFromEnv({ PUBLIC_URL: 'https://example.test/booking' });
  function invited(db: TestDb) {
    realMail(db);
    const pid = upsertParticipant(db, { full_name: 'Тестова Особа', email: 'p@corp.ua', roles: ['admin'] });
    const old = createAccessLink(db, pid, 'invite');
    inviteParticipant(db, pid, cfg.publicUrl, true);
    return { pid, old };
  }
  it('невдала відправка запрошення лишає чинним старе посилання; вдала — замінює його', async () => {
    const db = freshDb();
    const { pid, old } = invited(db);
    expect(await processMailQueue(db, async () => { throw new Error('SMTP'); }, cfg)).toMatchObject({ failed: 1 });
    expect(() => loginByLink(db, old, 'invite')).not.toThrow();
    expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM access_links WHERE user_id = $u AND revoked_at IS NULL', { u: pid })!.n).toBe(1);
    clock.set(at('2027-01-11', '10:00'));
    let text = '';
    expect(await processMailQueue(db, async (m) => { text = m.text; }, cfg)).toMatchObject({ sent: 1 });
    expect(() => loginByLink(db, old, 'invite')).toThrow(expect.objectContaining({ code: 'link_revoked' }));
    expect(() => loginByLink(db, text.match(/\/i\/([\w-]+)/)![1], 'invite')).not.toThrow();
  });
  it('два запуски одночасно надсилають лист один раз', async () => {
    const db = freshDb();
    invited(db);
    let n = 0;
    const slow = async () => { n++; await new Promise((r) => setTimeout(r, 20)); };
    await Promise.all([processMailQueue(db, slow, cfg), processMailQueue(db, slow, cfg)]);
    expect(n).toBe(1);
  });
});
