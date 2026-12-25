// Контракт api/openapi.yaml каже ІТ правду: коди помилок, права й межі звірено з кодом і зі справжніми відповідями сервера.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { Db } from '../src/db/db.ts';
import { initStand } from '../src/demo/stand.ts';
import { PERMISSIONS, ROLE_PERMISSIONS, ROLES } from '../src/domain/access.ts';
import { clock } from '../src/domain/time.ts';
import { contract, operations } from '../src/http/contract.ts';
import { mailConfigFromEnv } from '../src/mail/queue.ts';
import { MAX, MAX_PEOPLE } from '../../web/src/lib/limits.ts';
import { errorProblems, NOW } from './helpers.ts';

const METHODS = ['get', 'post', 'patch', 'put', 'delete'];
const spec = new Map<string, any>();
for (const item of Object.values<any>(contract.paths))
  for (const m of METHODS) if (item[m]) spec.set(item[m].operationId, { ...item[m], parameters: [...(item.parameters ?? []), ...(item[m].parameters ?? [])] });
const ops = operations();
const codes: Record<string, { status: number; on?: string }> = contract.components.schemas.ErrorCode['x-codes'];
const deref = (s: any): any => (s?.$ref ? deref(s.$ref.replace(/^#\//, '').split('/').reduce((x: any, k: string) => x[k], contract)) : s);
const tokens = (op: any): string[] => (op['x-permission'] ?? '').split('|').map((x: string) => x.trim()).filter(Boolean);

describe('помилки в контракті', () => {
  it('перелік кодів збігається з тим, що кидає сервер', () => {
    // недосяжні через API: значення відсікає схема, файл читає лише консоль, решта — збій самого сервера
    const internal = ['bad_role', 'unknown_cut', 'file_not_found', 'service_type_missing', 'session_failed'];
    const src = fileURLToPath(new URL('../src', import.meta.url));
    const thrown = new Map<string, number>();
    for (const f of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.ts'))) {
      const text = readFileSync(join(src, f), 'utf8');
      for (const m of text.matchAll(/new ApiError\((\d+), '(\w+)'/g)) thrown.set(m[2], Number(m[1]));
      if (f === 'app.ts') for (const m of text.matchAll(/c\.json\(\{ code: '(\w+)'.*?\}, (\d+)\)/g)) thrown.set(m[1], Number(m[2]));
    }
    for (const c of internal) expect(thrown.delete(c), c).toBe(true);
    expect(Object.fromEntries([...thrown].sort())).toEqual(Object.fromEntries(Object.entries(codes).map(([c, x]) => [c, x.status] as const).sort()));
    expect(contract.components.schemas.ErrorCode.enum).toEqual(Object.keys(codes));
  });
  it('статуси кожної операції відповідають її кодам', () => {
    for (const o of ops) {
      const op = spec.get(o.id);
      const own: string[] = op['x-error-codes'] ?? [];
      expect(own.filter((c) => !codes[c] || codes[c].on), o.id).toEqual([]);
      const want = new Set(own.map((c) => codes[c].status));
      if (op.parameters.length || op.requestBody) want.add(400);
      if (op.requestBody) want.add(413).add(415);
      if (!o.public) want.add(401);
      expect(Object.keys(op.responses).filter((s) => /^[45]/.test(s)).map(Number).sort(), o.id).toEqual([...want].sort());
      expect(op.responses.default, o.id).toBeTruthy();
    }
  });
});

describe('межі в контракті', () => {
  it('кожне поле запиту має межу: довжину, кількість або найбільше значення', () => {
    const loose: string[] = [];
    const walk = (schema: any, path: string) => {
      const s = deref(schema);
      const type = [s.type].flat();
      if (type.includes('string') && !(s.enum || s.const !== undefined || s.pattern || s.maxLength || ['date', 'date-time'].includes(s.format))) loose.push(path);
      if ((type.includes('integer') || type.includes('number')) && s.maximum === undefined) loose.push(path);
      if (type.includes('array')) { if (s.maxItems === undefined) loose.push(path); walk(s.items, `${path}[]`); }
      for (const [k, v] of Object.entries(s.properties ?? {})) walk(v, `${path}.${k}`);
      for (const part of s.allOf ?? []) walk(part, path);
    };
    for (const [id, op] of spec) {
      for (const p of op.parameters.map(deref)) walk(p.schema, `${id}?${p.name}`);
      if (op.requestBody) walk(op.requestBody.content['application/json'].schema, id);
    }
    expect(loose).toEqual([]);
  });
  it('форми інтерфейсу обмежені тими самими числами', () => {
    const f = contract.components.schemas;
    const body = (op: string) => spec.get(op).requestBody.content['application/json'].schema.properties;
    expect(MAX_PEOPLE).toBe(f.BookingFields.properties.participants.maximum);
    expect(MAX).toEqual({
      title: f.BookingFields.properties.title.maxLength, text: f.BookingFields.properties.notes.maxLength, person: f.Responsible.properties.name.maxLength, phone: f.Responsible.properties.phone.maxLength,
      requestItem: f.RequestItem.properties.name.maxLength, orderNote: body('orderServiceRequest').note.maxLength, issue: body('reportIssueFromDisplay').comment.maxLength,
      search: spec.get('listBookings').parameters.find((p: any) => p.name === 'q').schema.maxLength,
    });
  });
});

describe('права в контракті', () => {
  it('дозволи й набори ролей ті самі, що на сервері', () => {
    expect(contract.components.schemas.Permission.enum).toEqual([...PERMISSIONS]);
    expect(Object.keys(contract['x-roles'])).toEqual([...ROLES]);
    for (const r of ROLES) expect([...contract['x-roles'][r].permissions].sort(), r).toEqual([...ROLE_PERMISSIONS[r]].sort());
  });
  it('дозвіл вказано в кожній операції, що потребує входу, і лише в них', () => {
    const known = [...PERMISSIONS, 'signed_in', 'stand_admin'] as string[];
    for (const o of ops) {
      const t = tokens(spec.get(o.id));
      expect(t.filter((x) => !known.includes(x)), o.id).toEqual([]);
      expect(t.length > 0, o.id).toBe(!o.public);
    }
  });

  describe('справжні відповіді для кожної ролі', () => {
    let db: Db;
    let app: ReturnType<typeof createApp>;
    const people = { admin: 'u-admin', academy_staff: '', customer: '', provider: 'u-catering', viewer: 'u-viewer' } as Record<string, string>;
    const cookies: Record<string, string> = {};
    beforeAll(async () => {
      clock.set(NOW);
      db = new Db(':memory:');
      initStand(db, { seed: 7, now: NOW });
      clock.set(NOW);
      app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir: '.', secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
      people.academy_staff = db.get<{ id: string }>(`SELECT u.id FROM users u WHERE u.kind = 'persona' AND (SELECT GROUP_CONCAT(role) FROM user_roles r WHERE r.user_id = u.id) = 'academy_staff' LIMIT 1`)!.id;
      people.customer = db.get<{ created_by: string }>(`SELECT b.created_by FROM bookings b JOIN user_roles r ON r.user_id = b.created_by AND r.role = 'customer' JOIN service_requests q ON q.booking_id = b.id JOIN service_types t ON t.id = q.service_type_id
        WHERE b.status = 'confirmed' AND t.code = 'catering' LIMIT 1`)!.created_by;
      for (const [role, id] of Object.entries(people)) {
        const res = await app.request('/booking/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ persona_id: id }) });
        cookies[role] = res.headers.get('set-cookie')!.split(';')[0];
      }
    });
    afterAll(() => clock.set(null));

    /** Найменше тіло, яке проходить схему: лише обов'язкові поля. */
    const sample = (schema: any): any => {
      const s = deref(schema);
      if (s.allOf) return sampleRequired(s);
      if (s.const !== undefined) return s.const;
      if (s.enum) return s.enum[0];
      const type = [s.type].flat()[0];
      if (type === 'object') return sampleRequired(s);
      if (type === 'array') return Array.from({ length: s.minItems ?? 0 }, () => sample(s.items));
      if (type === 'boolean') return false;
      if (type === 'integer' || type === 'number') return s.minimum ?? 1;
      return s.format === 'email' ? 'a@example.com' : s.format === 'date-time' ? '2027-02-01T09:00:00Z' : s.format === 'date' ? '2027-02-01' : 'x'.repeat(Math.max(s.minLength ?? 1, 1));
    };
    const props = (s: any): Record<string, any> => ({ ...deref(s).properties, ...Object.assign({}, ...(deref(s).allOf ?? []).map(props)) });
    const required = (s: any): string[] => [...(deref(s).required ?? []), ...(deref(s).allOf ?? []).flatMap(required)];
    const sampleRequired = (s: any) => Object.fromEntries(required(s).map((k) => [k, sample(props(s)[k])]));

    it('без дозволу — 403 або 404, з дозволом — не 403; кожна помилка описана', { timeout: 120_000 }, async () => {
      const id = (sql: string, p: Record<string, any> = {}) => {
        const row = db.get<{ id: string }>(sql, p);
        expect(row, sql).toBeTruthy(); // без справжнього запису всі отримали б 404, і перевірка нічого б не довела
        return row!.id;
      };
      const booking = id(`SELECT b.id FROM bookings b JOIN service_requests q ON q.booking_id = b.id JOIN service_types t ON t.id = q.service_type_id WHERE b.status = 'confirmed' AND t.code = 'catering' AND b.created_by = $u LIMIT 1`, { u: people.customer });
      const request = id(`SELECT q.id FROM service_requests q JOIN service_types t ON t.id = q.service_type_id WHERE t.code = 'catering' AND q.status = 'sent' LIMIT 1`);
      // дозвіл «свого бізнесу» перевіряємо на своїй заявці, надсилання — на чернетці
      const academy = id(`SELECT id FROM bookings WHERE status = 'confirmed' AND company_id = 'co-academy' LIMIT 1`);
      const draft = id(`SELECT id FROM bookings WHERE status = 'draft' LIMIT 1`);
      const pathId = (path: string, role: string) =>
        path.endsWith('/submit') ? draft
        : path.startsWith('/bookings') ? (role === 'academy_staff' ? academy : booking)
        : /^\/(tasks|service-requests)/.test(path) ? request
        : path.startsWith('/equipment') ? id('SELECT id FROM equipment_items LIMIT 1')
        : path.startsWith('/rooms') ? 'room-unity'
        : path.startsWith('/approval-rules') ? id('SELECT id FROM approval_rules LIMIT 1')
        : path.startsWith('/calendar-days') ? '2027-02-01'
        : path.startsWith('/users') ? 'u-viewer'
        : path.startsWith('/catering-zones') ? id('SELECT id FROM catering_zones LIMIT 1')
        : path.startsWith('/service-types') ? 'catering'
        : 'нема-такого';
      const wrong: string[] = [];
      let denied = 0;
      let allowed = 0;
      for (const o of ops) {
        const op = spec.get(o.id);
        const need = tokens(op);
        if (!need.length || o.id === 'switchRole') continue;
        const query = new URLSearchParams(op.parameters.map(deref).filter((p: any) => p.in === 'query' && p.required)
          .map((p: any) => [p.name, p.schema.format === 'date-time' ? `2027-02-0${p.name === 'to' ? 2 : 1}T09:00:00Z` : `2027-02-0${p.name === 'to' ? 2 : 1}`]));
        const body = op.requestBody ? JSON.stringify(sample(op.requestBody.content['application/json'].schema)) : undefined;
        for (const [role, cookie] of Object.entries(cookies)) {
          const path = o.path.replace('{cut}', 'cancellations').replace(/\{\w+\}/g, encodeURIComponent(pathId(o.path, role)));
          const has = need.includes('signed_in') || need.some((p) => (ROLE_PERMISSIONS as Record<string, string[]>)[role].includes(p));
          // кожен запит — на тих самих даних: зміни відкочуємо
          db.raw.exec('SAVEPOINT probe');
          // гість-адміністратор людей не змінює (правило відкритого стенду): тут адміністратор — за особистим посиланням
          if (/^(create|update)User$/.test(o.id)) db.run(`UPDATE sessions SET via = 'invite'`);
          const tx = db.tx.bind(db);
          db.tx = (fn) => fn();
          let res: Response;
          try { res = await app.request(`/booking/api${path}?${query}`, { method: o.method.toUpperCase(), headers: { cookie, 'content-type': 'application/json' }, body }); }
          finally { db.tx = tx; db.raw.exec('ROLLBACK TO probe'); db.raw.exec('RELEASE probe'); }
          const data = res.status >= 400 ? await res.json() : null;
          const where = `${o.id} ${role}: ${res.status} ${data?.code ?? ''}`;
          if (has ? res.status === 403 || res.status >= 500 : ![403, 404].includes(res.status)) wrong.push(where);
          if (data) wrong.push(...errorProblems(o.id, res.status, data).map((x) => `${where}: ${x}`));
          if (has) allowed++; else denied++;
        }
      }
      expect(wrong).toEqual([]);
      expect(denied).toBeGreaterThan(100);
      expect(allowed).toBeGreaterThan(100);
    });
  });
});
