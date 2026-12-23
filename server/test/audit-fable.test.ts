// Незалежний аудит 2026-12-23 (docs/audit/2026-12-23-fable/REPORT.md): межі вводу й приховування людей на відкритому стенді.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { approveBooking, createBooking, submitBooking } from '../src/domain/bookings.ts';
import { tick } from '../src/domain/jobs.ts';
import { peopleMask } from '../src/domain/privacy.ts';
import { DEFAULT_SETTINGS, getSettings } from '../src/domain/settings.ts';
import { clock, WorkCalendar } from '../src/domain/time.ts';
import { upsertParticipant } from '../src/demo/stand.ts';
import { contract } from '../src/http/contract.ts';
import { mailConfigFromEnv } from '../src/mail/queue.ts';
import { actor, at, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const backupDir = mkdtempSync(join(tmpdir(), 'ab-fable-'));
const HUGE = Number.MAX_SAFE_INTEGER + 2;
afterEach(() => clock.set(null));

/** Відкритий стенд: гість входить будь-якою вигаданою персоною, але стендом не керує. */
function stand(db: TestDb) {
  const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir, secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
  const call = async (method: string, path: string, cookie?: string, body?: unknown) => {
    const res = await app.request(`/booking${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, json: (text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  const guest = async (persona: string) => (await call('POST', '/api/auth/guest', undefined, { persona_id: persona })).cookie!;
  return { app, call, guest };
}

describe('числа за межами', () => {
  it('завелика місткість — 400, зали й далі читаються', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const admin = await guest('u-admin');
    for (const capacity of [HUGE, 1e300, 5001]) expect((await call('PATCH', '/api/rooms/room-218', admin, { capacity })).status).toBe(400);
    expect((await call('GET', '/api/rooms', admin)).status).toBe(200);
    expect((await call('PATCH', '/api/rooms/room-218', admin, { capacity: 200 })).json.capacity).toBe(200);
  });

  it('небезпечне ціле не проходить ні в полі поза контрактом, ні в параметрі', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const admin = await guest('u-admin');
    expect((await call('PATCH', '/api/rooms/room-218', admin, { capacity: 200, sort_order: HUGE })).status).toBe(400);
    expect((await call('GET', `/api/bookings?offset=${'9'.repeat(30)}`, admin)).status).toBe(400);
    expect((await call('GET', '/api/rooms', admin)).status).toBe(200);
  });

  it('дуже глибоке тіло запиту — 400, а не збій', async () => {
    const db = freshDb();
    const { app, guest } = stand(db);
    const admin = await guest('u-admin');
    // поле поза контрактом схема пропускає, тож вкладеність доходить до загальної перевірки вводу: вона не має впасти з переповненням стека
    const raw = (inner: string) => app.request('/booking/api/rooms/room-218', { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: admin }, body: `{"capacity":200,"x":${'['.repeat(50000)}${inner}${']'.repeat(50000)}}` });
    for (const inner of ['', '1e999']) expect((await raw(inner)).status).toBe(400);
    expect((await app.request('/booking/api/rooms/room-218', { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: admin }, body: '{"capacity":200,"x":[[1]]}' })).status).toBe(200);
  });

  it('перевірка стану бачить зіпсований довідник залів', async () => {
    const db = freshDb();
    const { call } = stand(db);
    expect((await call('GET', '/healthz')).status).toBe(200);
    db.raw.exec(`UPDATE rooms SET capacity = ${2n ** 60n} WHERE id = 'room-218'`);
    expect((await call('GET', '/healthz')).status).toBe(503);
  });
});

describe('дати за межами', () => {
  it('робочі дні наприкінці календаря рахуються й закінчуються', () => {
    expect(new WorkCalendar().workingDaysIn('9999-12-27', '9999-12-31')).toEqual(['9999-12-27', '9999-12-28', '9999-12-29', '9999-12-30', '9999-12-31']);
    expect(new WorkCalendar().workingDaysIn('2027-01-08', '2027-01-11')).toEqual(['2027-01-08', '2027-01-11']);
  });

  it('далека дата: звіт — 400, решта списків відповідає одразу й без збою', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const admin = await guest('u-admin');
    for (const path of ['/reports/dashboard?from=9999-01-01&to=9999-12-31', '/reports/dashboard?from=0001-01-01&to=0001-12-31', '/reports/export/bookings?from=9999-01-01&to=9999-12-31'])
      expect([path, (await call('GET', `/api${path}`, admin)).status]).toEqual([path, 400]);
    for (const path of ['/placement?date=9999-12-31', '/placement?date=0001-01-01', '/meals?date=9999-12-31', '/bookings?to=9999-12-31', '/bookings?from=9999-12-31',
      '/tasks?to=9999-12-31', '/tasks?from=9999-12-31', '/audit?to=9999-12-31', '/audit?from=0001-01-01'])
      expect([path, (await call('GET', `/api${path}`, admin)).status]).toEqual([path, 200]);
    expect((await call('GET', '/api/reports/dashboard?from=2026-12-01&to=2026-12-31', admin)).status).toBe(200);
  });
});

describe('налаштування', () => {
  it('ключ поза контрактом — 400, і жоден інший у тому самому запиті не змінюється', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const admin = await guest('u-admin');
    for (const extra of [{ office_hours_from: {} }, { office_hours_to: 'вечір' }, { hold_reminder_days_before: 'x' }, { constructor: 1 }])
      expect((await call('PATCH', '/api/settings', admin, { meal_gap_min: 20, ...extra })).status).toBe(400);
    expect(getSettings(db)).toEqual(DEFAULT_SETTINGS);
    expect((await call('PATCH', '/api/settings', admin, { meal_gap_min: 20 })).json.meal_gap_min).toBe(20);
  });

  it('зіпсоване значення, що вже лежить у базі, не зупиняє ні подання, ні фонові правила', () => {
    const db = freshDb();
    for (const [k, v] of [['office_hours_from', '{}'], ['office_hours_to', '"вечір"'], ['hold_reminder_days_before', '"x"'], ['meal_gap_min', 'null']])
      db.run('INSERT OR REPLACE INTO settings(key, value_json) VALUES ($k, $v)', { k, v });
    expect(getSettings(db)).toEqual(DEFAULT_SETTINGS);
    const hr = actor(db, 'u-hr-energo', 'customer');
    const id = createBooking(db, hr, { title: 'Нарада', event_format: 'Нарада', participants: 10, slots: [slot('room-unity', '2027-01-20', '10:00', '12:00')] });
    submitBooking(db, hr, id, { acknowledge_warnings: true });
    expect(() => tick(db)).not.toThrow();
  });
});

describe('переліки', () => {
  it('завеликий перелік сповіщень — 400', async () => {
    const db = freshDb();
    const { call, guest } = stand(db);
    const hr = await guest('u-hr-energo');
    expect((await call('POST', '/api/notifications/read', hr, { ids: Array(201).fill('') })).status).toBe(400);
    expect((await call('POST', '/api/notifications/read', hr, { ids: Array(200).fill('') })).status).toBe(204);
  });

  it('у контракті кожен перелік і кожне число на вході мають верхню межу', () => {
    const missing = new Set<string>();
    const deref = (o: any): any => (o?.$ref ? deref(o.$ref.slice(2).split('/').reduce((x: any, k: string) => x[k], contract)) : o);
    const walk = (raw: any, at: string, seen: string[] = []) => {
      if (raw?.$ref && seen.includes(raw.$ref)) return;
      const next = raw?.$ref ? [...seen, raw.$ref] : seen;
      const s = deref(raw);
      if (!s) return;
      const types = [s.type ?? []].flat();
      if (types.includes('array') && s.maxItems == null) missing.add(at);
      if ((types.includes('integer') || types.includes('number')) && s.maximum == null) missing.add(at);
      if (s.items) walk(s.items, `${at}[]`, next);
      for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${at}.${k}`, next);
      for (const k of ['allOf', 'anyOf', 'oneOf']) for (const v of s[k] ?? []) walk(v, at, next);
    };
    for (const item of Object.values<any>(contract.paths))
      for (const method of ['get', 'post', 'patch', 'put', 'delete']) {
        const op = item[method];
        if (!op) continue;
        for (const p of [...(item.parameters ?? []), ...(op.parameters ?? [])].map(deref)) walk(p.schema, `${op.operationId}?${p.name}`);
        walk(deref(op.requestBody)?.content?.['application/json']?.schema, op.operationId);
      }
    expect([...missing]).toEqual([]);
  });
});

describe('дані справжніх людей', () => {
  it('ім\'я з апострофом, амперсандом чи лапками не видно гостю і в розмітці листа', async () => {
    for (const full_name of ["Дар'я Вигадана-Тестова", 'Люб’ява Вигадана', 'Вигадана & Партнери', 'Ганна "Тест" Вигадана']) {
      const db = freshDb();
      const { call, guest } = stand(db);
      const uid = upsertParticipant(db, { full_name, email: 'real.person@corp.example', roles: ['customer'], company_id: 'co-trading' });
      const by = actor(db, uid, 'customer');
      // заявка з обладнанням: за день до заходу служба отримує лист з рядком про відповідальну особу — у ньому ім'я учасника
      const id = createBooking(db, by, { title: 'Тренінг', event_format: 'Тренінг', participants: 12, slots: [slot('room-unity', '2027-01-20', '10:00', '12:00')],
        equipment: [{ equipment_type_id: db.get<{ id: string }>('SELECT id FROM equipment_types LIMIT 1')!.id, quantity: 1 }] });
      submitBooking(db, by, id, { acknowledge_warnings: true });
      approveBooking(db, actor(db, 'u-admin', 'admin'), id, { acknowledge_warnings: true });
      clock.set(at('2027-01-19', '10:00'));
      tick(db);
      expect(db.all<any>('SELECT body_text FROM notifications').some((n) => n.body_text.includes(full_name))).toBe(true);
      const letters = (await call('GET', '/api/demo/outbox?limit=200', await guest('u-admin'))).json as any[];
      expect(letters.some((l) => l.html.includes('Учасник стенду') && l.text.includes('Учасник стенду'))).toBe(true);
      const decoded = JSON.stringify(letters).replaceAll('&#39;', "'").replaceAll('&amp;', '&').replaceAll('&quot;', '\\"');
      expect(decoded).not.toContain(JSON.stringify(full_name).slice(1, -1));
      expect(decoded).not.toContain('Вигадана');
    }
  });

  it('апостроф можна набрати інакше, ніж у списку учасників', () => {
    const db = freshDb();
    upsertParticipant(db, { full_name: "Дар'я Вигадана", email: 'real.person@corp.example', roles: ['customer'], company_id: 'co-trading' });
    for (const typed of ["Дар'я Вигадана", 'Дар’я Вигадана', 'Дарʼя Вигадана', 'ДАР`Я ВИГАДАНА']) expect(peopleMask(db)(`Контакт: ${typed}.`)).toBe('Контакт: Учасник стенду.');
  });
});
