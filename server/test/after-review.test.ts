// Вади, знайдені під час останнього перегляду змін 2026-12-25: подачі послуг за днями, строки зберігання, люди на стенді, повтор.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { approveBooking, createBooking, getBooking, repeatBooking, submitBooking, updateBooking } from '../src/domain/bookings.ts';
import { shiftServeTimes } from '../src/domain/meals.ts';
import { clock, kyiv } from '../src/domain/time.ts';
import { mailConfigFromEnv, processMailQueue } from '../src/mail/queue.ts';
import { moveServings } from '../../web/src/lib/servings.ts';
import { admin, at, customer, freshDb, slot } from './helpers.ts';

type TestDb = ReturnType<typeof freshDb>;
const D = '2027-01-20', D2 = '2027-01-21', D3 = '2027-01-22';
const dir = mkdtempSync(join(tmpdir(), 'ab-after-'));
beforeEach(() => clock.set(at('2027-01-11', '09:00')));
afterEach(() => clock.set(null));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function guest(db: TestDb, persona: string) {
  const app = createApp(db, { basePath: '/booking', publicUrl: 'https://example.test/booking', backupDir: dir, secureCookie: false, guestStandAdmin: false, mail: mailConfigFromEnv({}), sender: null });
  let cookie = '';
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await app.request(`/booking/api${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (!cookie) cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
  await call('/auth/guest', 'POST', { persona_id: persona });
  return call;
}

describe('форма: подачі лишаються при своїх днях', () => {
  const id = (k: string) => k.split('#')[0];
  const two = { coffee: { day: '' }, 'coffee#2': { day: D2 } };
  const days = (r: Record<string, { day?: string }>, first: string) => Object.values(r).map((v) => v.day || first);
  it('день прибрали — його подача зникає, інша лишається', () => {
    expect(days(moveServings(two, [D, D2], [D], id, 1), D)).toEqual([D]);
    expect(days(moveServings(two, [D, D2], [D2], id, 0), D2)).toEqual([D2]);
  });
  it('єдина подача послуги не зникає разом з днем', () => {
    expect(days(moveServings({ clean: { day: '' } }, [D, D2], [D2], id, 0), D2)).toEqual([D2]);
  });
  it('день перенесли — подача їде за ним, і через порожню дату теж', () => {
    expect(days(moveServings(two, [D, D2], [D3, D2], id), D2)).toEqual([D3, D2]);
    const cleared = moveServings(two, [D, D2], ['', D2], id);
    expect(days(moveServings(cleared, ['', D2], [D3, D2], id), D2)).toEqual([D3, D2]);
  });
  it('перенесли весь захід на день пізніше, день за днем: дні не міняються місцями', () => {
    const half = moveServings(two, [D, D2], [D2, D2], id); // на мить обидва дні мають одну дату
    expect(days(moveServings(half, [D2, D2], [D2, D3], id), D2)).toEqual([D2, D3]);
    const back = moveServings(two, [D, D2], [D, D], id);
    expect(days(moveServings(back, [D, D], ['2027-01-18', D], id), '2027-01-18')).toEqual(['2027-01-18', D]);
  });
  it('два зали одного дня перенесли, потім додали день: кава на своєму дні', () => {
    const one = { coffee: { day: '' } };
    const both = moveServings(moveServings(one, [D, D], [D2, D], id), [D2, D], [D2, D2], id);
    expect(days(moveServings(both, [D2, D2], [D2, D2, D3], id), D2)).toEqual([D2]);
  });
  it('додали день — наявні подачі не рухаються', () => {
    expect(moveServings(two, [D, D2], [D, D2, D3], id)).toEqual(two);
  });
});

describe('сервер: час подачі за перенесеним днем', () => {
  const span = (d: string, a: string, b: string) => ({ start_at: at(d, a), end_at: at(d, b) });
  const show = (xs: { serve_at?: string | null }[]) => xs.map((x) => kyiv(x.serve_at!).toFormat('dd HH:mm'));
  it('два проміжки одного дня: змінили лише зал — кава на місці', () => {
    const s = [span(D, '10:00', '12:00'), span(D, '14:00', '17:00')];
    expect(show(shiftServeTimes([{ serve_at: at(D, '15:00') }], s, s))).toEqual(['20 15:00']);
  });
  it('20–21 → 21–22: по каві на кожен день', () => {
    expect(show(shiftServeTimes([{ serve_at: at(D, '11:30') }, { serve_at: at(D2, '11:30') }],
      [span(D, '10:00', '17:00'), span(D2, '10:00', '17:00')], [span(D2, '10:00', '17:00'), span(D3, '10:00', '17:00')]))).toEqual(['21 11:30', '22 11:30']);
  });
});

describe('відкритий стенд', () => {
  it('гість не скорочує строків зберігання; надто короткі не приймаються ні від кого', async () => {
    const db = freshDb();
    const call = await guest(db, 'u-admin');
    expect((await call('/settings', 'PATCH', { keep_audit_days: 90 })).status).toBe(403);
    expect((await call('/settings', 'PATCH', { turnover_warn_min: 90 })).status).toBe(200);
    expect(db.get(`SELECT 1 FROM settings WHERE key LIKE 'keep_%' AND value_json = '90'`)).toBeUndefined();
  });
  it('про ту саму поломку організатору пишуть один раз', async () => {
    const db = freshDb();
    const item = db.get<{ id: string }>(`SELECT i.id FROM equipment_items i JOIN equipment_types t ON t.id = i.type_id WHERE i.room_id = 'room-unity' AND t.is_critical = 1 AND i.status = 'working'`)!.id;
    const b = createBooking(db, customer(db), { title: 'Тренінг', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', '2027-01-12', '10:00', '12:00')] });
    submitBooking(db, customer(db), b, { acknowledge_warnings: true });
    approveBooking(db, admin(db), b, { acknowledge_warnings: true });
    const call = await guest(db, 'u-admin');
    const said = () => db.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE template = 'equipment_down'`)!.n;
    const seen: number[] = [];
    for (const n of [1, 2]) {
      db.insert('issue_reports', { id: `i${n}`, room_id: 'room-unity', equipment_item_id: item, source: 'display', comment: 'Не вмикається', status: 'new', created_at: at('2027-01-11', '09:00') } as any);
      expect((await call(`/issues/i${n}/resolve`, 'POST', { status: 'confirmed' })).status).toBe(200);
      seen.push(said());
    }
    expect(seen[0]).toBeGreaterThan(0);
    expect(seen[1]).toBe(seen[0]);
  });
  it('перевірка доступності каже про погодження так само, як подача', async () => {
    const db = freshDb();
    const call = await guest(db, 'u-hr-energo'); // діє правило «без погодження» на людину
    const body = { slots: [slot('room-unity', D, '10:00', '12:00')], participants: 20 };
    const kind = async (x: object) => (await call('/availability/check', 'POST', { ...body, ...x })).json.outcome;
    const plain = await kind({}), longer = await kind({ buffer_extension_min: 60 });
    expect(JSON.stringify(plain)).toContain('auto_confirmed');
    expect(JSON.stringify(longer)).not.toContain('auto_confirmed');
  });
});

describe('скорочена адміністратором підготовка залу', () => {
  function shortened(db: TestDb) {
    const id = createBooking(db, customer(db), { title: 'Тренінг', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', D, '10:00', '12:00')] });
    submitBooking(db, customer(db), id, { acknowledge_warnings: true });
    updateBooking(db, admin(db), id, { buffer_extension_min: -30, buffer_extension_reason: 'Та сама група', acknowledge_warnings: true } as any);
    return id;
  }
  it('замовник повторює захід, і підготовка звичайна', () => {
    const db = freshDb();
    const r: any = repeatBooking(db, customer(db), shortened(db), ['2027-01-27']);
    const made = (r.items ?? r)[0];
    expect(made.booking_id).toBeTruthy();
    expect(getBooking(db, made.booking_id)!.buffer_extension_min ?? 0).toBe(0);
  });
  it('замовник зберігає інші поля, не чіпаючи скорочення; сам скоротити не може', () => {
    const db = freshDb();
    const id = shortened(db);
    updateBooking(db, customer(db), id, { title: 'Нова назва', buffer_extension_min: -30 } as any);
    expect(getBooking(db, id)).toMatchObject({ title: 'Нова назва', buffer_extension_min: -30 });
    expect(() => updateBooking(db, customer(db), id, { buffer_extension_min: -45 } as any)).toThrow(/лише адміністратор/);
  });
});

it('листи, що застаріли в черзі, не йдуть, а адміністратор про це знає', async () => {
  const db = freshDb();
  db.insert('notifications', { id: 'old', user_id: 'u-hr-trading', template: 't', subject: 'Старе', body_text: '', created_at: at('2027-01-06', '10:00'), mail_status: 'queued', mail_next_at: at('2027-01-06', '10:00') } as any);
  await processMailQueue(db, async () => {}, mailConfigFromEnv({}));
  expect(db.get<any>(`SELECT mail_status FROM notifications WHERE id = 'old'`).mail_status).toBe('failed');
  expect(db.get<any>(`SELECT COUNT(*) n FROM notifications WHERE template = 'mail_failed'`).n).toBeGreaterThan(0);
});
