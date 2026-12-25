// Правила, порушення яких досі не помітив би жоден тест (незалежний аудит 2026-12-23, розділ 5).
// Очікуваний час записано літералами UTC, а не через atKyiv: помилка в самому поясі теж має впасти.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { can } from '../src/domain/access.ts';
import { createAccessLink, createSession, actorFromSession, loginByLink, loginGuest } from '../src/domain/auth.ts';
import { approveBooking, cancelBooking, createBooking, extendHold, getBooking, getSlots, holdBooking, rejectBooking, requestChange, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { tick } from '../src/domain/jobs.ts';
import { notifyUsers } from '../src/domain/notify.ts';
import { applyPlacement, dayPlacement } from '../src/domain/placement.ts';
import { Rules } from '../src/domain/rules.ts';
import { createManualRequest, providerAction, sendRequest } from '../src/domain/services.ts';
import { atKyiv, clock, shiftDays, WorkCalendar } from '../src/domain/time.ts';
import { calendar } from '../src/domain/views.ts';
import { upsertParticipant } from '../src/demo/stand.ts';
import { mailConfigFromEnv, mailTrouble, processMailQueue } from '../src/mail/queue.ts';
import { contract } from '../src/http/contract.ts';
import { actor, admin, at, customer, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const D = '2027-01-20'; // середа
const dir = mkdtempSync(join(tmpdir(), 'ab-guards-'));
afterEach(() => clock.set(null));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const REASON = (db: TestDb) => db.get<{ id: string }>('SELECT id FROM cancellation_reasons LIMIT 1')!.id;
const base = { title: 'Тренінг', event_format: 'Тренінг', participants: 20 };
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { code?: string }).code; } return 'гаразд'; };
const codes = (r: { violations: { code: string }[] }) => r.violations.map((v) => v.code);
const count = (db: TestDb, sql: string, p: Record<string, any> = {}) => db.get<{ n: number }>(`SELECT COUNT(*) n FROM ${sql}`, p)!.n;
const requests = (db: TestDb, id: string) => db.all<any>(`SELECT r.*, t.code FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.booking_id = $b`, { b: id });
const draft = (db: TestDb, extra: Record<string, any> = {}, by = customer(db)) => createBooking(db, by, { ...base, slots: [slot('room-unity', D, '10:00', '12:00')], ...extra });
function pending(db: TestDb, extra: Record<string, any> = {}, by = customer(db)) {
  const id = draft(db, extra, by);
  submitBooking(db, by, id, { acknowledge_warnings: true });
  return id;
}
function confirmed(db: TestDb, extra: Record<string, any> = {}) {
  const id = pending(db, extra);
  approveBooking(db, admin(db), id, { acknowledge_warnings: true });
  return id;
}
function stand(db: TestDb) {
  const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir: dir, secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
  const call = async (path: string, cookie?: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const res = await app.request(`/booking/api${path}`, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...init.headers }, body: init.body ? JSON.stringify(init.body) : undefined });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: (text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null) as any };
  };
  const guest = async (persona: string) => (await call('/auth/guest', undefined, { body: { persona_id: persona } })).headers.get('set-cookie')!.split(';')[0];
  return { call, guest };
}

describe('буфер 30/30: обидва боки й точна межа', () => {
  const ok = (db: TestDb, room: string, from: string, to: string) => new Rules(db).check({ slots: [slot(room, D, from, to)], participants: 10 }).ok;
  it.each([['room-unity', 'room-unity'], ['room-218', 'room-218-2'], ['room-218-2', 'room-218']])('%s зайнято → %s', (busy, asked) => {
    const db = freshDb();
    const id = draft(db, { slots: [slot(busy, D, '10:00', '12:00')], company_id: 'co-energo' }, admin(db));
    submitBooking(db, admin(db), id, { acknowledge_warnings: true });
    expect(db.get('SELECT blocked_from, blocked_to FROM booking_slots WHERE booking_id = $b', { b: id })).toEqual({ blocked_from: '2027-01-20T07:30:00.000Z', blocked_to: '2027-01-20T10:30:00.000Z' });
    expect(ok(db, asked, '12:59', '14:00')).toBe(false);
    expect(ok(db, asked, '13:00', '14:00')).toBe(true);
    expect(ok(db, asked, '08:00', '09:01')).toBe(false);
    expect(ok(db, asked, '08:00', '09:00')).toBe(true);
  });
});

describe('стани: дозволено лише те, що в таблиці переходів', () => {
  type S = 'draft' | 'pending' | 'tentative' | 'confirmed' | 'rejected' | 'cancelled' | 'completed';
  const make: Record<S, (db: TestDb) => string> = {
    draft: (db) => draft(db),
    pending: (db) => pending(db),
    tentative: (db) => { const id = pending(db); holdBooking(db, admin(db), id); return id; },
    confirmed: (db) => confirmed(db),
    rejected: (db) => { const id = pending(db); rejectBooking(db, admin(db), id, 'Немає місця'); return id; },
    cancelled: (db) => { const id = confirmed(db); cancelBooking(db, admin(db), id, REASON(db)); return id; },
    completed: (db) => { const id = confirmed(db); clock.set(at('2027-01-21', '09:00')); tick(db); clock.set(at('2027-01-19', '09:00')); return id; },
  };
  const act: Record<string, (db: TestDb, id: string) => unknown> = {
    submit: (db, id) => submitBooking(db, customer(db), id, { acknowledge_warnings: true }),
    approve: (db, id) => approveBooking(db, admin(db), id, { acknowledge_warnings: true }),
    reject: (db, id) => rejectBooking(db, admin(db), id, 'Ні'),
    hold: (db, id) => holdBooking(db, admin(db), id),
    extendHold: (db, id) => extendHold(db, admin(db), id),
    cancel: (db, id) => cancelBooking(db, getBooking(db, id)!.status === 'draft' ? customer(db) : admin(db), id, REASON(db)),
    requestChange: (db, id) => requestChange(db, customer(db), id, { participants: 22 } as any),
    update: (db, id) => updateBooking(db, getBooking(db, id)!.status === 'draft' ? customer(db) : admin(db), id, { title: 'Інша назва', acknowledge_warnings: true } as any),
  };
  /** Дозволені дії і стан після них; решта — 409 без жодного сліду. */
  const allowed: Record<S, Record<string, S>> = {
    draft: { submit: 'pending', cancel: 'cancelled', update: 'draft' },
    pending: { approve: 'confirmed', reject: 'rejected', hold: 'tentative', cancel: 'cancelled', update: 'pending' },
    tentative: { approve: 'confirmed', reject: 'rejected', extendHold: 'tentative', cancel: 'cancelled', requestChange: 'tentative', update: 'tentative' },
    confirmed: { cancel: 'cancelled', requestChange: 'confirmed', update: 'confirmed' },
    rejected: {}, cancelled: {}, completed: {},
  };
  it.each(Object.keys(make) as S[])('%s', (from) => {
    for (const [name, run] of Object.entries(act)) {
      const db = freshDb();
      const id = make[from](db);
      const slots = getSlots(db, id);
      const before = getBooking(db, id)!;
      expect(before.status, `підготовка ${from}`).toBe(from);
      const to = allowed[from][name];
      const got = code(() => run(db, id));
      if (to) expect([name, got, getBooking(db, id)!.status]).toEqual([name, 'гаразд', to]);
      else {
        expect([name, got]).toEqual([name, expect.stringMatching(/^(invalid_state|not_found)$/)]);
        expect(getBooking(db, id)).toEqual(before);
      }
      if (name !== 'update') expect(getSlots(db, id).map((s) => [s.room_id, s.start_at])).toEqual(slots.map((s) => [s.room_id, s.start_at]));
    }
  });
  it('таблиця в контракті називає справжні операції і стани', () => {
    const ops = new Set(Object.values<any>(contract.paths).flatMap((p) => Object.values<any>(p).map((o) => o?.operationId)));
    for (const name of ['BookingStatus', 'ServiceRequestStatus']) {
      const s = contract.components.schemas[name];
      for (const t of s['x-transitions']) {
        if (t.by) expect(ops.has(t.by), t.by).toBe(true);
        for (const v of [t.from, t.to].filter(Boolean).flatMap((x: string) => x.split(' | '))) expect(s.enum, `${name}: ${v}`).toContain(v);
      }
      const reach = new Set(s['x-transitions'].flatMap((t: any) => t.to.split(' | ')));
      expect(s.enum.filter((x: string) => !reach.has(x))).toEqual([]);
    }
    for (const [from, list] of Object.entries(allowed)) for (const [name, to] of Object.entries(list)) {
      if (from === to || name === 'update') continue;
      expect(contract.components.schemas.BookingStatus['x-transitions'].some((t: any) => t.from?.split(' | ').includes(from) && t.to.split(' | ').includes(to)), `${from} → ${to}`).toBe(true);
    }
  });
});

describe('час: пояс, вихідні, свята, перехід годинника', () => {
  it('київський час узимку й улітку; доба через перехід — той самий час, а не 24 години', () => {
    expect(atKyiv('2027-01-11', '09:00')).toBe('2027-01-11T07:00:00.000Z');
    expect(atKyiv('2027-07-12', '09:00')).toBe('2027-07-12T06:00:00.000Z');
    expect(shiftDays('2027-03-27T08:00:00.000Z', 1)).toBe('2027-03-28T07:00:00.000Z'); // 28.03 годинник переведено вперед
    expect(shiftDays('2027-10-30T07:00:00.000Z', 1)).toBe('2027-10-31T08:00:00.000Z');
  });
  it('робочі години: ніч, вихідні, свято, робоча субота', () => {
    const db = freshDb();
    const cal = () => new WorkCalendar(db);
    expect(cal().addWorkingHours('2027-01-15T14:00:00.000Z', 8)).toBe('2027-01-18T14:00:00.000Z'); // пт 16:00 → пн 16:00
    expect(cal().addWorkingHours('2027-01-16T10:00:00.000Z', 2)).toBe('2027-01-18T09:00:00.000Z'); // сб 12:00 → пн 11:00
    expect(cal().addWorkingHours('2027-01-18T05:00:00.000Z', 1)).toBe('2027-01-18T08:00:00.000Z'); // пн 07:00 → пн 10:00
    expect(cal().addWorkingHours('2027-03-26T15:00:00.000Z', 1)).toBe('2027-03-29T07:00:00.000Z'); // пт 17:00 → пн 10:00 вже за літнім часом
    db.run(`INSERT INTO work_calendar(date, is_working, name) VALUES ('2027-01-18', 0, 'Свято'), ('2027-01-16', 1, 'Робоча субота')`);
    expect(cal().addWorkingHours('2027-01-15T15:00:00.000Z', 9)).toBe('2027-01-19T08:00:00.000Z'); // субота робоча, понеділок — ні
    expect(cal().shiftWorkingDays('2027-01-15', 2)).toBe('2027-01-19');
    expect(cal().workingDaysBefore('2027-01-15T10:00:00.000Z', '2027-01-20T10:00:00.000Z')).toBe(2);
    expect(cal().workingHoursBetween('2027-01-15T14:00:00.000Z', '2027-01-19T08:00:00.000Z')).toBe(10); // 1 + 8 + 1
  });
  it('захід після переходу годинника: запит службі йде о 09:00 за Києвом', () => {
    const db = freshDb();
    const id = confirmed(db, { slots: [slot('room-unity', '2027-03-30', '10:00', '12:00')], items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: '2027-03-30T08:00:00.000Z' }] });
    expect(requests(db, id).find((r) => r.code === 'catering').scheduled_send_at).toBe('2027-03-25T07:00:00.000Z');
  });
});

describe('входи: строки й призначення', () => {
  it('минула сесія не діє', () => {
    const db = freshDb();
    const t = createSession(db, 'u-admin', 'guest');
    expect(actorFromSession(db, t)?.userId).toBe('u-admin');
    clock.set(at('2027-02-10', '08:59'));
    expect(actorFromSession(db, t)).not.toBeNull();
    clock.set(at('2027-02-10', '09:00'));
    expect(actorFromSession(db, t)).toBeNull();
  });
  it('чуже, минуле, відкликане посилання й посилання вимкненої людини сесії не створюють', () => {
    const db = freshDb();
    const p = upsertParticipant(db, { full_name: 'Справжня Людина', email: 'real@corp.example', roles: ['provider'], service_type_codes: ['catering'] });
    const provider = createAccessLink(db, p, 'provider');
    expect(code(() => loginByLink(db, provider, 'invite'))).toBe('link_invalid');
    expect(code(() => loginByLink(db, 'немає-такого', 'provider'))).toBe('link_invalid');
    const old = createAccessLink(db, p, 'invite');
    createAccessLink(db, p, 'invite');
    expect(code(() => loginByLink(db, old, 'invite'))).toBe('link_revoked');
    clock.set(at('2027-02-10', '09:00'));
    expect(code(() => loginByLink(db, provider, 'provider'))).toBe('link_expired');
    clock.set(at('2027-01-11', '10:00'));
    db.run('UPDATE users SET is_active = 0 WHERE id = $id', { id: p });
    expect(code(() => loginByLink(db, provider, 'provider'))).toBe('user_disabled');
    expect(code(() => loginGuest(db, p))).toBe('not_found'); // гостем справжньою людиною не стати
    expect(count(db, 'sessions')).toBe(0);
  });
});

describe('резерв і фонові правила', () => {
  it('строк за замовчуванням — 5 робочих днів до 18:00, продовження — ще 3; нагадування одне', () => {
    const db = freshDb();
    const id = pending(db, { slots: [slot('room-unity', '2027-02-24', '10:00', '12:00')] });
    holdBooking(db, admin(db), id);
    expect(getBooking(db, id)!.hold_until).toBe('2027-01-18T16:00:00.000Z');
    extendHold(db, admin(db), id);
    expect(getBooking(db, id)!.hold_until).toBe('2027-01-21T16:00:00.000Z');
    clock.set('2027-01-20T16:30:00.000Z');
    expect(tick(db).holds_reminded).toBe(1);
    expect(tick(db).holds_reminded).toBe(0);
    clock.set('2027-01-21T16:00:00.000Z');
    expect(tick(db).holds_expired).toBe(1);
    expect(getBooking(db, id)).toMatchObject({ status: 'tentative', needs_review: 1 });
  });
  it('повторний запуск у той самий момент нічого не робить і нікого не сповіщає', () => {
    const db = freshDb();
    confirmed(db, { items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }] });
    const p = pending(db, { slots: [slot('room-cinema', '2027-01-27', '10:00', '12:00')] });
    const h = pending(db, { slots: [slot('room-excellence', '2027-01-28', '10:00', '12:00')] });
    holdBooking(db, admin(db), h);
    const c = confirmed(db, { slots: [slot('room-relax', D, '14:00', '15:00')], participants: 8 });
    requestChange(db, customer(db), c, { participants: 9 } as any);
    const seen: Record<string, number> = {};
    for (const [d, t] of [['2027-01-13', '10:00'], ['2027-01-15', '10:00'], ['2027-01-18', '10:00'], ['2027-01-18', '18:30'], ['2027-01-20', '08:05'], ['2027-01-20', '16:00'], ['2027-01-21', '12:00'], ['2027-01-27', '10:30'], ['2027-01-29', '10:00']]) {
      clock.set(at(d, t));
      for (const [k, n] of Object.entries(tick(db))) seen[k] = (seen[k] ?? 0) + (n as number);
      const n = count(db, 'notifications');
      expect(Object.entries(tick(db)).filter(([, v]) => v !== 0), `${d} ${t}`).toEqual([]);
      expect(count(db, 'notifications')).toBe(n);
    }
    // усі правила, крім збоїв, справді спрацювали — інакше перевірка порожня
    for (const k of ['sent', 'escalated', 'holds_expired', 'respond_overdue', 'completed', 'change_requests_closed', 'past_closed', 'not_done_reminded', 'change_deadline_reminded']) expect(seen[k], k).toBeGreaterThan(0);
    expect(seen.failed).toBe(0);
    expect(getBooking(db, p)!.status).toBe('rejected');
  });
  it('дводенний захід проведено лише після другого дня; за резервом запити службам самі не йдуть', () => {
    const db = freshDb();
    const id = confirmed(db, { slots: [slot('room-unity', D, '10:00', '12:00'), slot('room-unity', '2027-01-21', '10:00', '12:00')] });
    const h = pending(db, { slots: [slot('room-cinema', D, '10:00', '12:00')] });
    holdBooking(db, admin(db), h);
    const r = createManualRequest(db, admin(db), h, 'cleaning', [{ name: 'Прибрати' }] as any, false);
    clock.set(at(D, '20:00'));
    tick(db);
    expect(getBooking(db, id)!.status).toBe('confirmed');
    expect(db.get<{ status: string }>('SELECT status FROM service_requests WHERE id = $r', { r })!.status).not.toBe('sent');
    clock.set(at('2027-01-21', '12:00'));
    tick(db);
    expect(getBooking(db, id)!.status).toBe('completed');
  });
});

describe('видимість чужого', () => {
  it('HR іншого бізнесу не бачить заявки ні в списку, ні за адресою; у календарі — лише «зайнято»', async () => {
    const db = freshDb();
    const mine = confirmed(db), secret = draft(db, { title: 'Чернетка колеги', slots: [slot('room-cinema', D, '10:00', '12:00')] });
    const { call, guest } = stand(db);
    const other = await guest('u-hr-energo'), owner = await guest('u-hr-trading');
    expect((await call('/bookings', owner)).json.items.map((b: any) => b.id)).toContain(mine);
    const list = (await call('/bookings', other)).json;
    expect([list.items.map((b: any) => b.id), list.total]).toEqual([[], 0]);
    expect((await call(`/bookings/${mine}`, other)).status).toBe(404);
    expect((await call(`/bookings/${secret}`, other)).status).toBe(404);
    const ev = calendar(db, actor(db, 'u-hr-energo', 'customer'), at(D, '00:00'), at(D, '23:59')).events;
    expect(ev.length).toBeGreaterThan(0);
    for (const e of ev as any[]) expect([e.title ?? null, e.booking_id ?? null, e.responsible_name ?? null]).toEqual([null, null, null]);
  });
  it('виконавець служби не має ні заявок, ні переліку людей, ні журналу', async () => {
    const db = freshDb();
    confirmed(db);
    const { call, guest } = stand(db);
    const c = await guest('u-catering');
    expect((await call('/bookings', c)).json?.items ?? []).toEqual([]);
    for (const p of ['/users', '/audit']) expect((await call(p, c)).status, p).toBe(403);
  });
  it('журнал гостю-адміністратору — без імен і пошт учасників', async () => {
    const db = freshDb();
    const p = upsertParticipant(db, { full_name: 'Справжня Людина', email: 'real@corp.example', roles: ['customer'], company_id: 'co-trading' });
    const id = pending(db, {}, actor(db, p, 'customer'));
    const { call, guest } = stand(db);
    const g = await guest('u-admin');
    for (const path of ['/audit', `/bookings/${id}`, '/bookings', '/users', '/notifications']) {
      const r = await call(path, g);
      expect([path, r.status]).toEqual([path, 200]);
      expect(r.text).not.toMatch(/Справжня|real@corp/);
    }
  });
});

describe('запити службам за складом заявки', () => {
  const external = (db: TestDb, extra: Record<string, any> = {}) => {
    const co = db.get<{ id: string }>(`SELECT id FROM companies WHERE kind = 'external' LIMIT 1`)!.id;
    const id = createBooking(db, admin(db), { ...base, event_kind: 'external', company_id: co, slots: [slot('room-unity', D, '10:00', '12:00')], ...extra });
    submitBooking(db, admin(db), id, { acknowledge_warnings: true });
    return id;
  };
  it('охорона — лише для зовнішнього; меблі — лише за нестандартної розстановки; прибирання завжди', () => {
    const db = freshDb();
    const std = db.get<{ layout: string }>(`SELECT layout_type AS layout FROM room_layouts WHERE room_id = 'room-unity' AND is_default = 1`)!.layout;
    const other = db.get<{ layout_type: string }>(`SELECT layout_type FROM room_layouts WHERE room_id = 'room-unity' AND layout_type <> $s LIMIT 1`, { s: std })!.layout_type;
    const plain = requests(db, confirmed(db, { layout_type: std })).map((r) => r.code);
    expect(plain).toContain('cleaning');
    expect(plain).not.toContain('security');
    expect(plain).not.toContain('furniture');
    const guest = requests(db, external(db, { slots: [slot('room-unity', '2027-01-21', '10:00', '12:00')], layout_type: other })).map((r) => r.code);
    expect(guest).toEqual(expect.arrayContaining(['security', 'furniture', 'cleaning']));
  });
  it('строк прийняття — 8 робочих годин; «проблема» — сигнал одразу; скасований запит не оживити', () => {
    const db = freshDb();
    const id = confirmed(db, { items: [{ service_item_id: 'si-coffee', quantity: 20, serve_at: at(D, '11:00') }], dietary_notes: 'без глютену' });
    const cat = requests(db, id).find((r) => r.code === 'catering');
    expect(requests(db, id).filter((r) => r.payload_json.includes('без глютену')).map((r) => r.code)).toEqual(['catering']);
    clock.set('2027-01-15T07:00:00.000Z');
    sendRequest(db, admin(db), cat.id);
    expect(db.get<any>('SELECT * FROM service_requests WHERE id = $i', { i: cat.id }).accept_due_at).toBe('2027-01-15T15:00:00.000Z');
    const cook = actor(db, 'u-catering', 'provider');
    expect(code(() => providerAction(db, cook, cat.id, 'problem', '  '))).toBe('comment_required');
    providerAction(db, cook, cat.id, 'problem', 'Немає кухаря');
    expect(db.get<any>('SELECT * FROM service_requests WHERE id = $i', { i: cat.id })).toMatchObject({ status: 'problem', escalated_at: '2027-01-15T07:00:00.000Z' });
    expect(count(db, `notifications WHERE template = 'service_problem' AND user_id = 'u-admin'`)).toBe(1);
    cancelBooking(db, admin(db), id, REASON(db));
    for (const a of ['accept', 'done', 'problem'] as const) expect(code(() => providerAction(db, cook, cat.id, a, 'x'))).toBe('invalid_state');
  });
});

describe('харчування: точні межі', () => {
  const meal = (db: TestDb, room: string, people: number, t: string, item = 'si-coffee') =>
    new Rules(db).check({ slots: [slot(room, D, '09:00', '17:00')], participants: people, items: [{ service_item_id: item, serve_at: at(D, t) }] });
  it('20 осіб — ще кафетерій, 21 — уже Дзен-сад; розрив 14 хв — конфлікт, 15 — ні', () => {
    const db = freshDb();
    const id = draft(db, { participants: 20, company_id: 'co-energo', slots: [slot('room-unity', D, '09:00', '17:00')], items: [{ service_item_id: 'si-coffee', serve_at: at(D, '11:00') }] }, admin(db));
    submitBooking(db, admin(db), id, { acknowledge_warnings: true }); // кафетерій 11:00–11:30
    expect(codes(meal(db, 'room-cinema', 20, '11:44'))).toContain('MEAL_CONFLICT');
    expect(codes(meal(db, 'room-cinema', 20, '11:45'))).not.toContain('MEAL_CONFLICT');
    expect(codes(meal(db, 'room-cinema', 20, '10:16'))).toContain('MEAL_CONFLICT');
    expect(codes(meal(db, 'room-cinema', 20, '10:15'))).not.toContain('MEAL_CONFLICT');
    expect(codes(meal(db, 'room-cinema', 21, '11:00'))).not.toContain('MEAL_CONFLICT'); // інша зона
  });
  it('поза часом заходу й понад найбільшу зону — попередження', () => {
    const db = freshDb();
    expect(codes(meal(db, 'room-unity', 20, '18:00'))).toContain('MEAL_OUTSIDE_EVENT');
    expect(codes(meal(db, 'room-218', 200, '12:00'))).toContain('MEAL_OVER_CAPACITY');
  });
  it('харчування заявки на погодженні теж займає зону', () => {
    const db = freshDb();
    pending(db, { slots: [slot('room-unity', D, '09:00', '17:00')], items: [{ service_item_id: 'si-coffee', serve_at: at(D, '11:00') }] });
    expect(codes(meal(db, 'room-cinema', 15, '11:10'))).toContain('MEAL_CONFLICT');
  });
});

describe('розміщення дня: чого не пропонує', () => {
  it('Дзен-сад, Тераса й закритий зал не пропонуються; буфер і частини залу збережено; замовник не застосує', () => {
    const db = freshDb();
    db.run(`UPDATE rooms SET status = 'maintenance' WHERE id = 'room-excellence'`);
    for (let i = 0; i < 7; i++) pending(db, { participants: 18 + i, slots: [{ ...slot('room-cinema', D, i % 2 ? '12:20' : '10:00', i % 2 ? '15:00' : '12:00'), room_id: i < 2 ? 'room-cinema' : null }] });
    const p = dayPlacement(db, admin(db), D);
    const to = p.moves.map((m) => m.to_room_id);
    expect(to.length).toBeGreaterThan(3);
    for (const r of ['room-zen', 'room-terrace', 'room-excellence']) expect(to).not.toContain(r);
    expect(code(() => applyPlacement(db, customer(db), p.moves.map((m) => ({ slot_id: m.slot_id, room_id: m.to_room_id }))))).toBe('forbidden');
    applyPlacement(db, admin(db), p.moves.map((m) => ({ slot_id: m.slot_id, room_id: m.to_room_id })));
    const rules = new Rules(db);
    for (const s of db.all<any>(`SELECT s.*, b.participants AS people FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE s.room_id IS NOT NULL`)) {
      const c = codes(rules.check({ slots: [{ room_id: s.room_id, start_at: s.start_at, end_at: s.end_at }], participants: s.people, exclude_booking_id: s.booking_id } as any));
      if (!p.unplaced.some((u: any) => u.booking_id === s.booking_id)) expect(c.filter((x) => ['OVERLAP', 'RELATED_BUSY', 'CAPACITY_EXCEEDED'].includes(x))).toEqual([]);
    }
  });
});

describe('листи: кому й коли', () => {
  const cfg = mailConfigFromEnv({ PUBLIC_URL: 'https://example.test/booking', MAIL_DAILY_LIMIT: '3' });
  const letter = (to: string) => ({ template: 't', subject: `Лист ${to}`, lines: ['x'] });
  function real(db: TestDb, n = 1) {
    db.run(`INSERT INTO meta(key, value) VALUES ('real_mail', '1')`);
    return Array.from({ length: n }, (_, i) => upsertParticipant(db, { full_name: `Людина ${i}`, email: `p${i}@corp.example`, roles: ['customer'], company_id: 'co-trading' }));
  }
  const invited = (db: TestDb) => ({ ...admin(db), sessionVia: 'invite' }) as any;
  it('персоні й вимкненій людині лист не йде; за дією гостя — нікому', () => {
    const db = freshDb();
    const [p, off] = real(db, 2);
    db.run('UPDATE users SET is_active = 0 WHERE id = $o', { o: off });
    notifyUsers(db, invited(db), [p, off, 'u-admin'], letter('a'));
    expect(db.all(`SELECT user_id, mail_status FROM notifications WHERE template = 't' ORDER BY user_id`)).toEqual([{ user_id: p, mail_status: 'queued' }, { user_id: 'u-admin', mail_status: 'none' }].sort((a, b) => (a.user_id < b.user_id ? -1 : 1)));
    notifyUsers(db, { ...admin(db), sessionVia: 'guest' } as any, [p], letter('b'));
    expect(count(db, `notifications WHERE mail_status = 'queued'`)).toBe(1);
  });
  it('тихі години 22:00–08:00 і денний ліміт', async () => {
    const db = freshDb();
    const people = real(db, 5);
    clock.set(at('2027-01-11', '22:00'));
    notifyUsers(db, invited(db), people, letter('a'));
    let n = 0;
    const send = async () => { n++; };
    await processMailQueue(db, send, cfg);
    clock.set(at('2027-01-12', '07:59'));
    await processMailQueue(db, send, cfg);
    expect(n).toBe(0);
    clock.set(at('2027-01-12', '08:00'));
    expect(await processMailQueue(db, send, cfg)).toMatchObject({ sent: 3, deferred: 2 });
    await processMailQueue(db, send, cfg);
    expect(n).toBe(3);
    clock.set(at('2027-01-13', '08:00'));
    await processMailQueue(db, send, cfg);
    expect(n).toBe(5);
  });
  it('повтори через 5, 30, 120 і 360 хв, далі — «не надіслано» й один сигнал адміністратору', async () => {
    const db = freshDb();
    const [p] = real(db);
    notifyUsers(db, invited(db), [p], letter('a'));
    const fail = async () => { throw new Error('SMTP'); };
    let t = new Date(at('2027-01-11', '09:00')).getTime();
    for (const wait of [5, 30, 120, 360]) {
      clock.set(new Date(t));
      expect(await processMailQueue(db, fail, cfg)).toMatchObject({ failed: 1 });
      clock.set(new Date(t + (wait - 1) * 60_000));
      expect(await processMailQueue(db, fail, cfg)).toMatchObject({ failed: 0 });
      t += wait * 60_000;
    }
    expect(mailTrouble(db)).toBe(false);
    clock.set(new Date(t));
    await processMailQueue(db, fail, cfg);
    expect(db.get<any>(`SELECT mail_status FROM notifications WHERE template = 't'`).mail_status).toBe('failed');
    expect(count(db, `notifications WHERE template = 'mail_failed' AND user_id = 'u-admin'`)).toBe(1);
    expect(mailTrouble(db)).toBe(true);
  });
});

describe('заступник: права лише за чинним дорученням', () => {
  it('до початку, під час і після', () => {
    const db = freshDb();
    const id = db.get<{ user_id: string }>(`SELECT user_id FROM user_roles WHERE role = 'admin_deputy'`)!.user_id;
    db.run('DELETE FROM delegations');
    const may = () => can(actor(db, id, 'admin_deputy'), 'booking.approve');
    db.insert('delegations', { id: 'd1', from_user_id: 'u-admin', to_user_id: id, valid_from: at('2027-01-12', '09:00'), valid_to: at('2027-01-14', '18:00'), created_at: at('2027-01-11', '09:00') });
    expect(may()).toBe(false);
    clock.set(at('2027-01-12', '09:00')); expect(may()).toBe(true);
    clock.set(at('2027-01-14', '18:01')); expect(may()).toBe(false);
  });
});

describe('відповіді сервера', () => {
  it('номер запиту, версія контракту, заборона кешу; чужий сайт змін не робить; помилки схеми — українською', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const c = await guest('u-hr-trading');
    const me = await call('/auth/me', c);
    expect([me.headers.get('cache-control'), me.headers.get('x-contract-version'), me.headers.get('x-request-id')]).toEqual(['no-store', contract.info.version, expect.stringMatching(/^[\da-f]{8}$/)]);
    const body = { ...base, slots: [slot('room-unity', D, '10:00', '12:00')] };
    for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }, { origin: 'null' }] as Record<string, string>[]) {
      const r = await call('/bookings', c, { body, headers });
      expect([r.status, r.json.code]).toEqual([403, 'cross_site']);
    }
    expect(count(db, 'bookings')).toBe(0);
    for (const headers of [{ 'sec-fetch-site': 'same-origin' }, { origin: 'https://example.test' }] as Record<string, string>[]) expect((await call('/bookings', c, { body, headers })).status).toBeLessThan(300);
    const bad = await call('/bookings', c, { body: { ...body, participants: 5000 } });
    expect(bad.json.details.errors[0]).toMatchObject({ path: '/participants', message: 'не більше 1000' });
    expect((await call('/bookings', c, { body: { ...body, responsible: { name: 'Олена', phone: '12' } } })).json.code).toBe('bad_contact');
    expect((await call('/bookings', c, { body: { ...body, responsible: { name: 'Олена', email: 'olena@' } } })).json.code).toBe('bad_contact');
  });
});
