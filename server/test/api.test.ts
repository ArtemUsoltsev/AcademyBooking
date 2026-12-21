// API на відповідність контракту api/openapi.yaml і механіка демо-стенду.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, missingHandlers } from '../src/app.ts';
import { Db } from '../src/db/db.ts';
import { initStand, upsertParticipant } from '../src/demo/stand.ts';
import { clock } from '../src/domain/time.ts';
import { operations, validateResponse } from '../src/http/contract.ts';
import { handlers } from '../src/http/handlers.ts';
import { mailConfigFromEnv } from '../src/mail/queue.ts';
import { NOW } from './helpers.ts';

const ops = new Map(operations().map((o) => [o.id, o]));
const backupDir = mkdtempSync(join(tmpdir(), 'ab-backup-'));
let db: Db;
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  clock.set(NOW);
  db = new Db(':memory:');
  initStand(db, { seed: 7, now: NOW });
  clock.set(NOW);
  app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir, secureCookie: false, guestStandAdmin: true, mail: mailConfigFromEnv({}), sender: null });
});
afterAll(() => clock.set(null));

/** Запит до API з перевіркою статусу і схеми відповіді з контракту. */
async function call(opId: string, path: string, init: { method?: string; body?: unknown; cookie?: string; status?: number } = {}) {
  const res = await app.request(`/booking/api${path}`, {
    method: init.method ?? ops.get(opId)!.method.toUpperCase(),
    headers: { 'content-type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const expected = init.status ?? ops.get(opId)!.successStatus;
  const text = await res.text();
  const data = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
  expect(res.status, `${opId}: ${text.slice(0, 300)}`).toBe(expected);
  if (res.status < 300) expect(validateResponse(ops.get(opId)!, data), opId).toEqual([]);
  return { data, cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
async function login(persona: string) {
  return (await call('loginGuest', '/auth/guest', { body: { persona_id: persona } })).cookie!;
}

describe('контракт', () => {
  it('кожна операція з api/openapi.yaml має обробник, і зайвих обробників немає', () => {
    expect(missingHandlers()).toEqual([]);
    expect(Object.keys(handlers).filter((k) => !ops.has(k))).toEqual([]);
  });
  it('без входу — 401, з некоректним тілом — 400 з поясненням', async () => {
    await call('listBookings', '/bookings', { status: 401 });
    const c = await login('u-hr-trading');
    const { data } = await call('createBooking', '/bookings', { cookie: c, body: { title: '' }, status: 400 });
    expect(data.code).toBe('validation_error');
  });
});

describe('сценарій замовника й адміністратора через API', () => {
  it('перевірка → чернетка → надсилання → погодження → картка з історією', async () => {
    const hr = await login('u-hr-trading');
    const me = (await call('getMe', '/auth/me', { cookie: hr })).data;
    expect(me.active_role).toBe('customer');
    const slots = [{ room_id: 'room-excellence', start_at: '2027-02-17T08:00:00.000Z', end_at: '2027-02-17T12:00:00.000Z' }];
    const chk = (await call('checkAvailability', '/availability/check', { cookie: hr, body: { slots, participants: 20 } })).data;
    expect(chk.outcome.outcome).toBe('pending');
    const b = (await call('createBooking', '/bookings', { cookie: hr, body: { title: 'Воркшоп з продажів', event_format: 'Воркшоп', participants: 20, slots, items: [{ service_item_id: 'si-coffee', serve_at: '2027-02-17T09:00:00.000Z' }] } })).data;
    expect(b.status).toBe('draft');
    expect(b.allowed_actions).toContain('submit');
    const sent = (await call('submitBooking', `/bookings/${b.id}/submit`, { cookie: hr, body: {} })).data;
    expect(sent.status).toBe('pending');
    const adm = await login('u-admin');
    const queue = (await call('listBookings', '/bookings?needs_action=true', { cookie: adm })).data;
    expect(queue.items.some((x: any) => x.id === b.id)).toBe(true);
    const ok = (await call('approveBooking', `/bookings/${b.id}/approve`, { cookie: adm, body: { comment: 'Гарного заходу' } })).data;
    expect(ok.status).toBe('confirmed');
    expect(ok.service_requests.map((r: any) => r.service_code)).toEqual(expect.arrayContaining(['catering', 'cleaning']));
    expect(ok.history.length).toBeGreaterThanOrEqual(3);
    await call('getCalendar', `/calendar?from=2027-02-17T00:00:00Z&to=2027-02-18T00:00:00Z`, { cookie: hr });
    await call('getToday', '/today', { cookie: adm });
    await call('listNotifications', '/notifications', { cookie: hr });
  });
  it('виконавець бачить лише свою службу', async () => {
    const cat = await login('u-catering');
    const tasks = (await call('listTasks', '/tasks', { cookie: cat })).data;
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((t: any) => t.service_code === 'catering' && t.status !== 'planned')).toBe(true);
    await call('listBookings', '/bookings', { cookie: cat });
  });
  it('довідники, зали, налаштування, правила, журнал, звіти, табло', async () => {
    const adm = await login('u-admin');
    for (const [op, path] of [
      ['getReference', '/reference'], ['listRooms', '/rooms'], ['getRoom', '/rooms/room-218'], ['listUsers', '/users?q=а'], ['listEquipment', '/equipment?room_id=room-unity'],
      ['listIssues', '/issues'], ['getSettings', '/settings'], ['listApprovalRules', '/approval-rules'], ['listDelegations', '/delegations'],
      ['listAudit', '/audit?limit=20'], ['getDashboard', '/reports/dashboard?from=2026-12-01&to=2026-12-31'],
    ] as const) await call(op, path, { cookie: adm });
    const d = (await call('getDisplay', '/display/unity')).data;
    expect(d.room.name).toBe('Unity');
    const res = await app.request('/booking/api/reports/export/cancellations?from=2026-12-01&to=2026-12-31', { headers: { cookie: adm } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/spreadsheetml/);
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(3000);
  });
  it('замовник не бачить налаштувань звітів і журналу', async () => {
    const hr = await login('u-hr-energo');
    await call('getDashboard', '/reports/dashboard?from=2026-12-01&to=2026-12-31', { cookie: hr, status: 403 });
    await call('listAudit', '/audit', { cookie: hr, status: 403 });
  });
});

describe('демо-стенд', () => {
  it('статистика за минулий місяць заповнена', async () => {
    const adm = await login('u-admin');
    const d = (await call('getDashboard', '/reports/dashboard?from=2026-12-01&to=2026-12-31', { cookie: adm })).data;
    expect(d.totals.held).toBeGreaterThan(50);
    expect(d.cancellations.late).toBeGreaterThan(0);
    expect(d.process.auto_approved).toBeGreaterThan(0);
    expect(d.process.on_behalf_actions).toBeGreaterThan(0);
  });
  it('генератор детермінований', { timeout: 240_000 }, () => {
    const a = new Db(':memory:');
    const b = new Db(':memory:');
    clock.set(NOW);
    initStand(a, { seed: 3, now: NOW });
    clock.set(NOW);
    initStand(b, { seed: 3, now: NOW });
    const q = `SELECT number, title, status FROM bookings ORDER BY number`;
    expect(a.all(q)).toEqual(b.all(q));
    clock.set(NOW);
  });
  it('учасник з особистим посиланням; очищення «нові демо-дані» зберігає учасників і робить копію', async () => {
    const pid = upsertParticipant(db, { full_name: 'Тестовий Учасник', email: 'tester@example.com', roles: ['admin', 'customer'] });
    const adm = await login('u-admin');
    const inv = (await call('inviteParticipant', `/demo/participants/${pid}/invite`, { cookie: adm, body: {} })).data;
    const token = inv.url.split('/i/')[1];
    const sess = await call('loginInvite', '/auth/invite', { body: { token } });
    expect(sess.data.stand_admin).toBe(true);
    const roles = (await call('switchRole', '/auth/role', { cookie: sess.cookie, body: { role: 'customer' } })).data;
    expect(roles.active_role).toBe('customer');
    await call('switchRole', '/auth/role', { cookie: sess.cookie, body: { role: 'viewer' }, status: 403 });
    await call('resetDemo', '/demo/reset', { cookie: sess.cookie, body: { mode: 'regenerate', confirm: 'так' }, status: 400 });
    const r = (await call('resetDemo', '/demo/reset', { cookie: sess.cookie, body: { mode: 'regenerate', confirm: 'ОЧИСТИТИ' } })).data;
    expect(r.backup).toMatch(/\.sqlite$/);
    clock.set(NOW);
    expect((await call('listBackups', '/demo/backups', { cookie: sess.cookie })).data.length).toBe(1);
    expect((await call('listParticipants', '/demo/participants', { cookie: sess.cookie })).data.map((p: any) => p.email)).toEqual(['tester@example.com']);
    await call('getMe', '/auth/me', { cookie: sess.cookie }); // сесія учасника пережила очищення
    expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM bookings')!.n).toBeGreaterThan(100);
    await call('listOutbox', '/demo/outbox?limit=5', { cookie: sess.cookie });
    await call('getDemoStatus', '/demo/status', { cookie: sess.cookie });
  });
  it('повне очищення прибирає і учасників', async () => {
    const adm = await login('u-admin');
    await call('resetDemo', '/demo/reset', { cookie: adm, body: { mode: 'full', confirm: 'ОЧИСТИТИ' } });
    clock.set(NOW);
    expect(db.get<{ n: number }>(`SELECT COUNT(*) n FROM users WHERE kind = 'participant'`)!.n).toBe(0);
    expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM bookings')!.n).toBe(0);
    expect(db.get<{ n: number }>('SELECT COUNT(*) n FROM rooms')!.n).toBeGreaterThan(10);
  });
});


describe('тексти без емоджі', () => {
  it('у коді сервера, інтерфейсу й контракті немає емоджі', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f))));
    const here = (rel: string) => new URL(rel, import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
    walk(here('../src'));
    walk(here('../../web/src'));
    walk(here('../../design'));
    files.push(new URL('../../api/openapi.yaml', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
    const bad = files.filter((f) => !/\.(woff2?|png|jpe?g|pdf)$/i.test(f)).filter((f) => /\p{Extended_Pictographic}/u.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
