#!/usr/bin/env node
// Аудит 2026-12-23 (fable): відповіді сервера проти схем контракту api/openapi.yaml.
// Сервер перевіряє схемами лише запити; цей скрипт перевіряє ВІДПОВІДІ: статус описано чи ні, тіло проти схеми (ajv),
// поля поза схемою (контракт не закриває об'єкти, тож ajv їх не бачить — окремий обхід), неописані структури, заголовки.
//
// Запуск (сервер уже працює на окремій базі):
//   node docs/audit/2026-12-23-fable/tools/contract-check.mjs [--api http://localhost:8831/booking/api] [--out <файл.json>] [--reset]
// --reset наприкінці викликає resetDemo(regenerate) — лише на власній базі.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../../../../', import.meta.url);
const require = createRequire(new URL('server/package.json', ROOT));
const { Ajv2020 } = require('ajv/dist/2020.js');
const addFormats = require('ajv-formats');
const YAML = require('yaml');

const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };
const API = arg('--api', 'http://localhost:8831/booking/api');
const OUT = arg('--out', fileURLToPath(new URL('../data/contract-check-results.json', import.meta.url)));
const RESET = process.argv.includes('--reset');

const contract = YAML.parse(readFileSync(new URL('api/openapi.yaml', ROOT), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
(addFormats.default ?? addFormats)(ajv);
ajv.addSchema(contract, 'openapi');

// ---------- контракт ----------
const esc = (s) => s.replace(/~/g, '~0').replace(/\//g, '~1');
const pointer = (ref) => ref.replace(/^#\//, '').split('/').reduce((x, k) => x?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], contract);
const deref = (s) => { let n = 0; while (s && s.$ref && n++ < 20) s = pointer(s.$ref); return s; };
const OPS = {};
for (const [path, item] of Object.entries(contract.paths))
  for (const method of ['get', 'post', 'patch', 'put', 'delete'])
    if (item[method]) OPS[item[method].operationId] = { id: item[method].operationId, method, path, op: item[method], item };

const validators = new Map();
function responseValidator(o, status) {
  const key = `${o.id}:${status}`;
  if (validators.has(key)) return validators.get(key);
  const raw = o.op.responses?.[status];
  let out = { documented: !!raw, schema: null, fn: null, contentTypes: [] };
  if (raw) {
    const resp = deref(raw);
    out.contentTypes = Object.keys(resp.content ?? {});
    const json = resp.content?.['application/json'];
    if (json?.schema) {
      const p = raw.$ref
        ? `openapi#/components/responses/${raw.$ref.split('/').pop()}/content/application~1json/schema`
        : `openapi#/paths/${esc(o.path)}/${o.method}/responses/${status}/content/application~1json/schema`;
      out.schema = json.schema;
      out.fn = ajv.compile({ $ref: p });
    }
  }
  validators.set(key, out);
  return out;
}
const errorFn = ajv.compile({ $ref: 'openapi#/components/schemas/Error' });

// ---------- обхід «поля поза схемою» ----------
const seen = new Map(); // схема-об'єкт -> Set бачених ключів
function parts(schema) {
  const s = deref(schema);
  if (!s || typeof s !== 'object') return [];
  const out = [s];
  for (const k of ['allOf', 'anyOf', 'oneOf']) for (const sub of s[k] ?? []) out.push(...parts(sub));
  return out;
}
function walk(schema, data, path, rep) {
  if (data === null || typeof data !== 'object') return;
  const ps = parts(schema);
  if (Array.isArray(data)) {
    const items = ps.map((p) => p.items).filter(Boolean);
    if (!items.length) { if (data.length) rep.untyped.add(`${path}[] (масив без опису елементів)`); return; }
    for (const d of data) walk(items.length === 1 ? items[0] : { allOf: items }, d, `${path}[]`, rep);
    return;
  }
  const props = {};
  let open = false;
  let typed = false;
  for (const p of ps) {
    if (p.properties) {
      typed = true;
      Object.assign(props, p.properties);
      if (!seen.has(p)) seen.set(p, new Set());
      for (const k of Object.keys(data)) if (k in p.properties) seen.get(p).add(k);
    }
    if (p.additionalProperties !== undefined && p.additionalProperties !== false) open = p.additionalProperties;
  }
  if (!typed) {
    if (open && typeof open === 'object') { for (const v of Object.values(data)) walk(open, v, `${path}.*`, rep); return; }
    if (Object.keys(data).length) rep.untyped.add(`${path} {${Object.keys(data).sort().join(', ')}}`);
    return;
  }
  for (const [k, v] of Object.entries(data)) {
    if (!(k in props)) { if (!open) rep.extra.add(`${path}.${k}`); continue; }
    walk(props[k], v, `${path}.${k}`, rep);
  }
}

// ---------- клієнт ----------
const results = [];
const headerNotes = new Map();
const retried = [];
class Client {
  constructor(who) { this.who = who; this.cookie = null; }
  async call(opId, { path = {}, query = {}, body, rawBody, headers = {}, note = '' } = {}) {
    const o = OPS[opId];
    if (!o) throw new Error(`Немає операції ${opId}`);
    let url = API + o.path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(path[k] ?? ''));
    const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
    if ([...qs].length) url += `?${qs}`;
    const init = { method: o.method.toUpperCase(), headers: { ...headers } };
    if (this.cookie) init.headers.cookie = this.cookie;
    if (rawBody !== undefined) { init.body = rawBody; init.headers['content-type'] ??= 'application/json'; }
    else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
    const t0 = performance.now();
    let res;
    try { res = await fetch(url, init); } catch (e) {
      // після 413 сервер закриває з'єднання, а клієнт устигає взяти його з пулу — повторюємо один раз
      retried.push(`${opId}: ${e.cause?.code ?? e.message}`);
      res = await fetch(url, init);
    }
    const ms = Math.round(performance.now() - t0);
    const setCookie = res.headers.getSetCookie?.() ?? [];
    for (const c of setCookie) if (c.startsWith('ab_session=')) {
      const v = c.split(';')[0];
      this.cookie = v === 'ab_session=' ? null : v;
      headerNotes.set(`set-cookie:${opId}`, c.replace(/ab_session=[^;]+/, 'ab_session=<токен>'));
    }
    const ctype = res.headers.get('content-type') ?? '';
    const buf = Buffer.from(await res.arrayBuffer());
    let data;
    let parseError = null;
    if (ctype.includes('json')) { try { data = JSON.parse(buf.toString('utf8')); } catch (e) { parseError = String(e); } }
    const status = String(res.status);
    const v = responseValidator(o, status);
    const rep = { extra: new Set(), untyped: new Set() };
    let errors = [];
    if (parseError) errors.push(`тіло не JSON: ${parseError}`);
    if (v.fn && data !== undefined) {
      if (!v.fn(data)) errors = errors.concat(fmtErrors(v.fn.errors));
      walk(v.schema, data, '$', rep);
    } else if (v.documented && v.contentTypes.length && !v.contentTypes.some((c) => ctype.startsWith(c))) {
      errors.push(`Content-Type ${ctype || '(немає)'} замість ${v.contentTypes.join(' | ')}`);
    } else if (v.documented && !v.contentTypes.length && buf.length) {
      errors.push(`відповідь описано без тіла, а прийшло ${buf.length} байт (${ctype})`);
    }
    // статус поза контрактом: тіло все одно має бути схемою Error
    let errorShape = null;
    if (res.status >= 400) {
      if (data === undefined) errorShape = `не JSON (${ctype || 'без Content-Type'})`;
      else if (!errorFn(data)) errorShape = fmtErrors(errorFn.errors).join('; ');
      else errorShape = 'Error';
    }
    const r = {
      who: this.who, op: opId, method: init.method, url: url.replace(API, ''), status: res.status, documented: v.documented, ms,
      ctype, bytes: buf.length, errors, extra: [...rep.extra], untyped: [...rep.untyped], errorShape,
      code: res.status >= 400 ? data?.code : undefined, message: res.status >= 400 ? data?.message : undefined, note,
      cache: res.headers.get('cache-control'), disposition: res.headers.get('content-disposition'),
    };
    results.push(r);
    return { status: res.status, data, res, r, buf };
  }
}
function fmtErrors(errs) {
  const m = new Map();
  for (const e of errs ?? []) {
    const k = `${(e.instancePath || '/').replace(/\/\d+/g, '/[]')} ${e.message}${e.params?.allowedValues ? ' ' + JSON.stringify(e.params.allowedValues) : ''}${e.params?.missingProperty ? '' : ''}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].map(([k, n]) => (n > 1 ? `${k} (×${n})` : k));
}
const step = async (name, fn) => { try { return await fn(); } catch (e) { results.push({ who: '-', op: name, status: 0, documented: false, errors: [`скрипт: ${e.stack ?? e}`], extra: [], untyped: [] }); console.error(`КРОК ${name}:`, e.message); } };

// ---------- дані ----------
const pad = (n) => String(n).padStart(2, '0');
const dayIso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const today = new Date();
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
/** Київський час у лютому–березні й грудні — UTC+2. */
const at = (day, hhmm) => new Date(`${day}T${hhmm}:00+02:00`).toISOString();
function workdays(fromOffset, count) {
  const out = [];
  for (let i = fromOffset; out.length < count; i++) { const d = addDays(today, i); if (d.getUTCDay() >= 1 && d.getUTCDay() <= 5) out.push(dayIso(d)); }
  return out;
}

async function login(who, personaId) {
  const c = new Client(who);
  const r = await c.call('loginGuest', { body: { persona_id: personaId } });
  if (r.status !== 200) throw new Error(`Не вдалося увійти як ${personaId}: ${r.status}`);
  return c;
}

async function allGets(c, ctx) {
  const d0 = dayIso(today);
  const from = new Date(today.getTime() - 7 * 86400000).toISOString();
  const to = new Date(today.getTime() + 30 * 86400000).toISOString();
  await c.call('getMe');
  await c.call('getReference');
  await c.call('listSuppliers');
  await c.call('listSuppliers', { query: { service_code: 'catering' } });
  await c.call('getMealSchedule', { query: { date: d0 } });
  for (const d of ctx.busyDays ?? []) await c.call('getMealSchedule', { query: { date: d } });
  await c.call('listUsers');
  await c.call('listUsers', { query: { q: 'ко', role: 'customer' } });
  await c.call('listRooms');
  await c.call('listRooms', { query: { include_offices: true } });
  await c.call('getRoom', { path: { id: ctx.rooms[0].id } });
  await c.call('getRoom', { path: { id: ctx.rooms[0].code }, note: 'за кодом залу (у контракті не описано)' });
  await c.call('listEquipment');
  await c.call('listEquipment', { query: { room_id: ctx.rooms[0].id, status: 'working' } });
  await c.call('listIssues');
  await c.call('getPlacement', { query: { date: d0 } });
  for (const d of ctx.busyDays ?? []) await c.call('getPlacement', { query: { date: d } });
  await c.call('getCalendar', { query: { from, to } });
  await c.call('getCalendar', { query: { from, to, room_ids: ctx.rooms.slice(0, 2).map((r) => r.id).join(',') } });
  const list = await c.call('listBookings', { query: { limit: 500 } });
  await c.call('listBookings', { query: { status: 'pending,tentative', needs_action: true } });
  await c.call('listBookings', { query: { from: d0, to: dayIso(addDays(today, 14)), mine: true, q: 'а', limit: 5, offset: 1 } });
  const ids = (list.data?.items ?? []).map((b) => b.id);
  for (const id of ids.slice(0, ctx.deep ? 500 : 12)) await c.call('getBooking', { path: { id } });
  if (ctx.foreignBooking) await c.call('getBooking', { path: { id: ctx.foreignBooking }, note: 'заявка, яку створив адміністратор (чужа для більшості ролей)' });
  await c.call('listTasks');
  await c.call('listTasks', { query: { status: 'sent,accepted', service_code: 'catering' } });
  await c.call('getToday');
  await c.call('listNotifications');
  await c.call('listNotifications', { query: { unread: true, limit: 5 } });
  await c.call('listApprovalRules');
  await c.call('listDelegations');
  await c.call('getSettings');
  await c.call('listAudit', { query: { limit: 200 } });
  await c.call('listAudit', { query: { category: 'booking', from: dayIso(addDays(today, -30)), to: d0, limit: 5, offset: 2 } });
  const q = { from: dayIso(addDays(today, -90)), to: d0 };
  await c.call('getDashboard', { query: q });
  await c.call('getDashboard', { query: { ...q, event_kind: 'internal', room_id: ctx.rooms[0].id } });
  for (const cut of ['bookings', 'events', 'utilization', 'cancellations', 'reliability', 'service_requests']) await c.call('exportReport', { path: { cut }, query: q });
  await c.call('getDisplay', { path: { room_code: ctx.rooms[0].code } });
  await c.call('getDemoStatus');
  await c.call('listPersonas');
  await c.call('listParticipants');
  await c.call('listOutbox');
  await c.call('listOutbox', { query: { user_id: 'u-hr-energo', limit: 5 } });
  await c.call('listBackups');
  return ids;
}

// ---------- сценарій ----------
async function main() {
  const anon = new Client('без входу');
  await anon.call('getDemoStatus');
  const personas = (await anon.call('listPersonas')).data;
  await anon.call('getMe', { note: 'без cookie' });
  await anon.call('listBookings', { note: 'без cookie' });
  await anon.call('logout', { note: 'без cookie' });
  await anon.call('loginGuest', { body: { persona_id: 'немає-такої' } });
  await anon.call('loginGuest', { body: {}, note: 'без persona_id' });
  await anon.call('loginInvite', { body: { token: 'x'.repeat(32) } });
  await anon.call('loginLink', { body: { token: 'x'.repeat(32) } });
  await anon.call('getDisplay', { path: { room_code: 'немає' } });

  const byRole = (role, i = 0) => personas.filter((p) => p.role === role)[i]?.id;
  const A = await login('admin', byRole('admin'));
  const rooms = (await A.call('listRooms')).data;
  const ref = (await A.call('getReference')).data;
  const ctx = { rooms, busyDays: [], deep: false };
  for (const r of rooms) await anon.call('getDisplay', { path: { room_code: r.code } });

  // дні, на які в демо-даних є заходи — для графіка харчування й розміщення
  const cal = (await A.call('getCalendar', { query: { from: new Date(today.getTime() - 3 * 86400000).toISOString(), to: new Date(today.getTime() + 40 * 86400000).toISOString() } })).data;
  const perDay = new Map();
  for (const e of cal?.events ?? []) perDay.set(e.start_at.slice(0, 10), (perDay.get(e.start_at.slice(0, 10)) ?? 0) + 1);
  ctx.busyDays = [...perDay].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([d]) => d);

  const roles = {
    admin: A,
    admin_deputy: await login('admin_deputy', byRole('admin_deputy')),
    academy_staff: await login('academy_staff', byRole('academy_staff')),
    customer: await login('customer', 'u-hr-grids'),
    customer2: await login('customer (інший бізнес)', 'u-hr-oilgas'),
    customer_rule: await login('customer (з правилом «без погодження»)', 'u-hr-energo'),
    provider_catering: await login('provider (кейтеринг)', 'u-catering'),
    provider_tech: await login('provider (техніка)', 'u-tech'),
    provider_security: await login('provider (охорона)', 'u-security'),
    viewer: await login('viewer', byRole('viewer')),
  };
  const C = roles.customer;
  const C2 = roles.customer2;

  // --- усі GET кожною роллю ---
  await step('GET: admin', () => allGets(A, { ...ctx, deep: true }));
  const adminDraft = (await A.call('createBooking', { body: { title: 'Аудит: чернетка адміністратора', event_format: 'Нарада', participants: 5, company_id: ref.companies.find((c) => c.kind === 'internal')?.id } })).data;
  for (const [name, c] of Object.entries(roles)) if (name !== 'admin') await step(`GET: ${name}`, () => allGets(c, { ...ctx, foreignBooking: adminDraft?.id }));

  // --- життєвий цикл ---
  const days = workdays(30, 12);
  const coffee = ref.service_items.find((i) => i.meal_kind === 'coffee' && i.is_active);
  const plainItem = ref.service_items.find((i) => !i.meal_kind && i.is_active && i.visible_to_customer);
  const eqType = ref.equipment_types.find((t) => t.is_portable) ?? ref.equipment_types[0];
  const reason = ref.cancellation_reasons[0];
  const state = {};

  await step('цикл 1: чернетка → подання → погодження → зміна → скасування', async () => {
    const draft = (await C.call('createBooking', { body: { title: 'Аудит контракту: тренінг', event_format: 'Тренінг', participants: 12 } })).data;
    state.b1 = draft.id;
    // пошук вільного залу
    let slot = null;
    outer: for (const day of days) for (const r of rooms.filter((x) => x.capacity >= 12 && x.max_parallel === 1)) {
      const s = { room_id: r.id, start_at: at(day, '10:00'), end_at: at(day, '13:00') };
      const chk = await C.call('checkAvailability', { body: { slots: [s], participants: 12, event_kind: 'internal' } });
      if (chk.status === 200 && chk.data.ok && chk.data.outcome?.outcome === 'pending' && !chk.data.violations.some((v) => v.level === 'block' || v.resolvable)) { slot = s; state.day1 = day; break outer; }
    }
    if (!slot) throw new Error('Не знайшов вільного залу');
    state.slot1 = slot;
    const items = [];
    if (coffee) items.push({ service_item_id: coffee.id, quantity: 12, serve_at: at(state.day1, '11:30'), note: 'Без цукру' });
    if (plainItem) items.push({ service_item_id: plainItem.id, quantity: 2 });
    await C.call('checkAvailability', { body: { slots: [slot], participants: 12, layout_type: 'classroom', equipment: [{ equipment_type_id: eqType.id, quantity: 1 }], items, event_kind: 'internal', exclude_booking_id: draft.id } });
    await C.call('updateBooking', { path: { id: draft.id }, body: { slots: [slot], layout_type: 'classroom', layout_note: 'Проєктор по центру', equipment: [{ equipment_type_id: eqType.id, quantity: 1 }], items, notes: 'Аудит', dietary_notes: null, responsible: { name: 'Тест Тестенко', email: 'test@example.com', phone: '+380000000000' } } });
    let sub = await C.call('submitBooking', { path: { id: draft.id }, body: {} });
    if (sub.status === 409) sub = await C.call('submitBooking', { path: { id: draft.id }, body: { acknowledge_warnings: true } });
    await C.call('submitBooking', { path: { id: draft.id }, body: {}, note: 'повторне надсилання' });
    await C.call('getBooking', { path: { id: draft.id } });
    await A.call('getBooking', { path: { id: draft.id } });
    await A.call('listBookings', { query: { needs_action: true, limit: 500 } });
    await C.call('approveBooking', { path: { id: draft.id }, body: {}, note: 'замовник погоджує сам' });
    let ap = await A.call('approveBooking', { path: { id: draft.id }, body: { comment: 'Аудит' } });
    if (ap.status === 409) ap = await A.call('approveBooking', { path: { id: draft.id }, body: { comment: 'Аудит', acknowledge_warnings: true } });
    await A.call('getPlacement', { query: { date: state.day1 } });
    await A.call('getMealSchedule', { query: { date: state.day1 } });
    await roles.provider_catering.call('getMealSchedule', { query: { date: state.day1 } });
    await A.call('getCalendar', { query: { from: at(state.day1, '00:00'), to: at(state.day1, '23:59') } });
    await C2.call('getCalendar', { query: { from: at(state.day1, '00:00'), to: at(state.day1, '23:59') } });
    // замовник у підтвердженій
    await C.call('updateBooking', { path: { id: draft.id }, body: { notes: 'Змінена примітка' } });
    await C.call('updateBooking', { path: { id: draft.id }, body: { participants: 14 }, note: 'небезпечне поле в підтвердженій' });
    const cr = await C.call('requestChange', { path: { id: draft.id }, body: { changes: { participants: 14 }, reason: 'Більше людей' } });
    await C.call('requestChange', { path: { id: draft.id }, body: { changes: { participants: 15 } }, note: 'другий запит поспіль' });
    const crId = cr.data?.change_requests?.find((x) => x.status === 'pending')?.id;
    await A.call('getBooking', { path: { id: draft.id } });
    await C.call('decideChange', { path: { id: crId ?? 'x' }, body: { approve: true }, note: 'замовник вирішує сам' });
    let dc = await A.call('decideChange', { path: { id: crId ?? 'x' }, body: { approve: true, note: 'Гаразд' } });
    if (dc.status === 409) dc = await A.call('decideChange', { path: { id: crId ?? 'x' }, body: { approve: true, note: 'Гаразд', acknowledge_warnings: true } });
    await A.call('decideChange', { path: { id: crId ?? 'x' }, body: { approve: false }, note: 'вже розглянутий запит' });
    await A.call('decideChange', { path: { id: 'немає' }, body: { approve: false } });
    // відхилений запит на зміну
    const cr2 = await C.call('requestChange', { path: { id: draft.id }, body: { changes: { slots: [{ ...slot, end_at: at(state.day1, '14:00') }] }, reason: null } });
    const cr2Id = cr2.data?.change_requests?.find((x) => x.status === 'pending')?.id;
    if (cr2Id) await A.call('decideChange', { path: { id: cr2Id }, body: { approve: false, note: 'Ні' } });
    // конфлікт: інший бізнес на той самий зал і час
    const d2 = (await C2.call('createBooking', { body: { title: 'Аудит контракту: конфлікт', event_format: 'Нарада', participants: 8, slots: [slot] } })).data;
    state.b2 = d2.id;
    await C2.call('checkAvailability', { body: { slots: [slot], participants: 8, exclude_booking_id: d2.id } });
    await C2.call('submitBooking', { path: { id: d2.id }, body: {}, note: 'конфлікт без підтвердження' });
    await C2.call('submitBooking', { path: { id: d2.id }, body: { acknowledge_warnings: true } });
    await C2.call('getBooking', { path: { id: d2.id } });
    await C2.call('getBooking', { path: { id: draft.id }, note: 'чужа заявка' });
    await A.call('approveBooking', { path: { id: d2.id }, body: { acknowledge_warnings: true }, note: 'погодження заявки з конфліктом' });
    await C.call('requestChange', { path: { id: draft.id }, body: { changes: { participants: 13 } }, note: 'зміна підтвердженої, коли на той самий час є чужа заявка на погодженні' });
    await A.call('rejectBooking', { path: { id: d2.id }, body: { reason: 'Аудит: зал зайнятий' } });
    // служби
    const det = (await A.call('getBooking', { path: { id: draft.id } })).data;
    state.requests = det?.service_requests ?? [];
    const sr = await A.call('createServiceRequest', { path: { id: draft.id }, body: { service_code: 'security', items: [{ name: 'Черговий охоронець', quantity: 1, note: 'Аудит' }], send_now: false } });
    await C.call('createServiceRequest', { path: { id: draft.id }, body: { service_code: 'security', items: [{ name: 'x' }] }, note: 'замовник створює запит службі' });
    await A.call('createServiceRequest', { path: { id: draft.id }, body: { service_code: 'немає', items: [{ name: 'x' }] } });
    if (sr.data?.id) {
      await A.call('sendServiceRequestNow', { path: { id: sr.data.id } });
      await A.call('sendServiceRequestNow', { path: { id: sr.data.id }, note: 'повторно' });
      const S = roles.provider_security;
      await S.call('listTasks');
      await roles.provider_catering.call('acceptTask', { path: { id: sr.data.id }, note: 'чужа служба' });
      await S.call('acceptTask', { path: { id: sr.data.id } });
      await S.call('reportTaskProblem', { path: { id: sr.data.id }, body: { comment: 'Немає людей' } });
      await S.call('acceptTask', { path: { id: sr.data.id } });
      await S.call('completeTask', { path: { id: sr.data.id }, body: { comment: 'Готово' } });
      await A.call('getToday');
      await A.call('cancelServiceRequest', { path: { id: sr.data.id }, body: { reason: 'Аудит' } });
      await A.call('cancelServiceRequest', { path: { id: sr.data.id }, body: {}, note: 'повторно' });
    }
    const cat = state.requests.find((r) => r.service_code === 'catering');
    const sup = (await A.call('listSuppliers', { query: { service_code: 'catering' } })).data?.[0];
    if (cat && sup) {
      await A.call('orderServiceRequest', { path: { id: cat.id }, body: { channel: 'supplier', supplier_id: sup.id, note: 'Аудит', preview: true } });
      await A.call('orderServiceRequest', { path: { id: cat.id }, body: { channel: 'supplier', preview: true }, note: 'без постачальника' });
      await roles.provider_catering.call('orderServiceRequest', { path: { id: cat.id }, body: { channel: 'service', preview: true } });
      await roles.provider_tech.call('orderServiceRequest', { path: { id: cat.id }, body: { channel: 'service', preview: true }, note: 'чужа служба' });
      await A.call('orderServiceRequest', { path: { id: cat.id }, body: { channel: 'service' } });
      await roles.provider_catering.call('listTasks');
    }
    await A.call('getBooking', { path: { id: draft.id } });
    await A.call('listTasks');
    // скасування
    await C.call('cancelBooking', { path: { id: draft.id }, body: {}, note: 'без причини' });
    await C2.call('cancelBooking', { path: { id: draft.id }, body: { reason_id: reason.id }, note: 'чужий бізнес' });
    await C.call('cancelBooking', { path: { id: draft.id }, body: { reason_id: reason.id, comment: 'Аудит' } });
    await C.call('cancelBooking', { path: { id: draft.id }, body: { reason_id: reason.id }, note: 'повторно' });
    await C.call('getBooking', { path: { id: draft.id } });
    await C.call('copyBooking', { path: { id: draft.id } });
    await C.call('updateBooking', { path: { id: draft.id }, body: { notes: 'x' }, note: 'зміна скасованої' });
  });

  await step('цикл 2: резерв, продовження, відхилення', async () => {
    const slot = { ...state.slot1, start_at: at(state.day1, '15:00'), end_at: at(state.day1, '17:00') };
    const b = (await C.call('createBooking', { body: { title: 'Аудит контракту: резерв', event_format: 'Нарада', participants: 6, slots: [slot] } })).data;
    await C.call('submitBooking', { path: { id: b.id }, body: { acknowledge_warnings: true } });
    await C.call('holdBooking', { path: { id: b.id }, body: {}, note: 'замовник ставить резерв' });
    await A.call('holdBooking', { path: { id: b.id }, body: {} });
    await A.call('holdBooking', { path: { id: b.id }, body: {}, note: 'повторно' });
    await A.call('extendHold', { path: { id: b.id } });
    await C.call('getBooking', { path: { id: b.id } });
    await A.call('getToday');
    await A.call('rejectBooking', { path: { id: b.id }, body: { reason: 'Аудит' } });
    await A.call('rejectBooking', { path: { id: b.id }, body: { reason: 'Аудит' }, note: 'повторно' });
    await A.call('rejectBooking', { path: { id: b.id }, body: {}, note: 'без причини' });
    await A.call('extendHold', { path: { id: b.id }, note: 'не резерв' });
    await C.call('getBooking', { path: { id: b.id } });
  });

  await step('цикл 3: адміністратор — одразу підтверджено, резерв до дати, зовнішній клієнт, без залу', async () => {
    const slot = { ...state.slot1, start_at: at(days[days.length - 1], '10:00'), end_at: at(days[days.length - 1], '12:00') };
    const ext = ref.companies.find((c) => c.kind === 'external');
    const b = (await A.call('createBooking', { body: { title: 'Аудит контракту: зовнішній', event_kind: 'external', event_format: 'Конференція', participants: 10, company_id: ext?.id, slots: [slot], buffer_extension_min: 30, buffer_extension_reason: 'Монтаж', room_keep: true } })).data;
    await A.call('submitBooking', { path: { id: b.id }, body: { acknowledge_warnings: true, hold_until: at(days[3], '18:00') } });
    await A.call('getBooking', { path: { id: b.id } });
    await A.call('approveBooking', { path: { id: b.id }, body: { acknowledge_warnings: true } });
    await A.call('updateBooking', { path: { id: b.id }, body: { participants: 11, acknowledge_warnings: true } });
    await A.call('getBooking', { path: { id: b.id } });
    await roles.provider_security.call('listTasks');
    await A.call('copyBooking', { path: { id: b.id } });
    await A.call('cancelBooking', { path: { id: b.id }, body: { reason_id: reason.id } });
    // без залу
    const day = days[days.length - 2];
    const nr = (await C.call('createBooking', { body: { title: 'Аудит контракту: без залу', event_format: 'Нарада', participants: 9, slots: [{ room_id: null, start_at: at(day, '10:00'), end_at: at(day, '12:00') }] } })).data;
    await C.call('checkAvailability', { body: { slots: [{ room_id: null, start_at: at(day, '10:00'), end_at: at(day, '12:00') }], participants: 9 } });
    await C.call('submitBooking', { path: { id: nr.id }, body: { acknowledge_warnings: true } });
    const det = (await A.call('getBooking', { path: { id: nr.id } })).data;
    await A.call('approveBooking', { path: { id: nr.id }, body: { acknowledge_warnings: true }, note: 'заявка без залу' });
    await A.call('listBookings', { query: { needs_action: true } });
    const pl = (await A.call('getPlacement', { query: { date: day } })).data;
    const slotId = det?.slots?.[0]?.id;
    const target = pl?.moves?.find((m) => m.slot_id === slotId)?.to_room_id ?? rooms.find((r) => r.capacity >= 9 && r.max_parallel === 1)?.id;
    await A.call('getPlacement', { query: { date: day, keep: slotId, pin: `${slotId}:${target}` } });
    await C.call('applyPlacement', { body: { moves: [{ slot_id: slotId, room_id: target }] }, note: 'замовник' });
    await A.call('applyPlacement', { body: { moves: [{ slot_id: 'немає', room_id: target }] }, note: 'неіснуючий слот' });
    await A.call('applyPlacement', { body: { moves: [{ slot_id: slotId, room_id: target }], approve: true } });
    await A.call('getBooking', { path: { id: nr.id } });
    // чернетки
    const dr = (await C.call('createBooking', { body: { title: 'Аудит: чернетка', event_format: 'Нарада', participants: 3 } })).data;
    await C.call('submitBooking', { path: { id: dr.id }, body: {}, note: 'чернетка без днів' });
    await A.call('getBooking', { path: { id: dr.id }, note: 'чужа чернетка' });
    await C.call('cancelBooking', { path: { id: dr.id }, body: {} });
    await C.call('getBooking', { path: { id: dr.id }, note: 'видалена чернетка' });
    await roles.viewer.call('createBooking', { body: { title: 'x', event_format: 'Нарада', participants: 3 } });
    await C.call('createBooking', { body: { title: 'x', event_kind: 'external', event_format: 'Нарада', participants: 3 }, note: 'зовнішній захід замовником' });
    await C.call('createBooking', { body: { title: 'x', event_format: 'Нарада', participants: 3, slots: [{ room_id: 'немає', start_at: at(day, '10:00'), end_at: at(day, '12:00') }] } });
    await C.call('getBooking', { path: { id: 'немає' } });
  });

  await step('довідники й налаштування', async () => {
    const s = (await A.call('getSettings')).data;
    await A.call('updateSettings', { body: s, note: 'ті самі значення' });
    await A.call('updateSettings', { body: { turnover_warn_min: s.turnover_warn_min === 90 ? 120 : 90 } });
    await A.call('updateSettings', { body: { turnover_warn_min: s.turnover_warn_min } });
    await A.call('updateSettings', { body: { working_hours_from: '21:00' }, note: 'початок після кінця' });
    await A.call('updateSettings', { body: { working_hours_from: '25:00' } });
    await roles.viewer.call('updateSettings', { body: { turnover_warn_min: 60 } });
    const r = rooms[0];
    await A.call('updateRoom', { path: { id: r.id }, body: { description: r.description } });
    await A.call('updateRoom', { path: { id: r.id }, body: { status: 'maintenance', maintenance_from: at(days[5], '08:00'), maintenance_to: at(days[5], '20:00'), maintenance_note: 'Аудит' } });
    await A.call('getRoom', { path: { id: r.id } });
    await A.call('getCalendar', { query: { from: at(days[5], '00:00'), to: at(days[5], '23:00') } });
    await A.call('updateRoom', { path: { id: r.id }, body: { status: 'available', maintenance_from: null, maintenance_to: null, maintenance_note: null } });
    await A.call('updateRoom', { path: { id: r.id }, body: {}, note: 'порожнє тіло' });
    await A.call('updateRoom', { path: { id: 'немає' }, body: { description: 'x' } });
    await C.call('updateRoom', { path: { id: r.id }, body: { description: 'x' } });
    await anon.call('getRoom', { path: { id: 'немає' } });
    await A.call('getRoom', { path: { id: 'немає' } });
    const eq = (await A.call('listEquipment', { query: { room_id: r.id } })).data?.[0] ?? (await A.call('listEquipment')).data?.[0];
    if (eq) {
      await A.call('updateEquipmentStatus', { path: { id: eq.id }, body: { status: 'repair', status_note: 'Аудит', status_until: days[2] } });
      await roles.provider_tech.call('updateEquipmentStatus', { path: { id: eq.id }, body: { status: 'working' } });
      await C.call('updateEquipmentStatus', { path: { id: eq.id }, body: { status: 'working' } });
      await A.call('updateEquipmentStatus', { path: { id: 'немає' }, body: { status: 'working' } });
      const code = rooms.find((x) => x.id === eq.room_id)?.code ?? r.code;
      const iss = await anon.call('reportIssueFromDisplay', { path: { room_code: code }, body: { equipment_item_id: eq.id, comment: 'Аудит: не вмикається' } });
      await anon.call('reportIssueFromDisplay', { path: { room_code: code }, body: { equipment_item_id: eq.id, comment: 'Аудит: ще раз' }, note: 'повторно про те саме' });
      await anon.call('reportIssueFromDisplay', { path: { room_code: code }, body: { equipment_item_id: 'немає' } });
      await anon.call('reportIssueFromDisplay', { path: { room_code: 'немає' }, body: {} });
      for (let i = 0; i < 4; i++) await anon.call('reportIssueFromDisplay', { path: { room_code: code }, body: { comment: `Аудит: зал ${i}` }, note: i === 3 ? 'четверте за 10 хв' : '' });
      await anon.call('getDisplay', { path: { room_code: code } });
      await A.call('listIssues', { query: { status: 'new' } });
      await roles.provider_tech.call('listIssues');
      if (iss.data?.id) {
        await A.call('resolveIssue', { path: { id: iss.data.id }, body: { status: 'confirmed' } });
        await roles.provider_tech.call('resolveIssue', { path: { id: iss.data.id }, body: { status: 'fixed' } });
      }
      await A.call('resolveIssue', { path: { id: 'немає' }, body: { status: 'fixed' } });
      await C.call('resolveIssue', { path: { id: iss.data?.id ?? 'x' }, body: { status: 'fixed' } });
    }
    // правила «без погодження»
    const rule = (await A.call('createApprovalRule', { body: { room_id: rooms[1].id, valid_from: dayIso(today), valid_to: days[6], comment: 'Аудит' } })).data;
    const personRule = (await A.call('createApprovalRule', { body: { user_id: 'u-hr-grids', valid_to: days[11] } })).data;
    await A.call('createApprovalRule', { body: {}, note: 'ні зал, ні людина' });
    await A.call('createApprovalRule', { body: { room_id: rooms[1].id, user_id: 'u-hr-energo' }, note: 'і зал, і людина' });
    await A.call('createApprovalRule', { body: { room_id: 'немає' } });
    await C.call('createApprovalRule', { body: { room_id: rooms[1].id } });
    if (rule?.id) {
      await A.call('updateApprovalRule', { path: { id: rule.id }, body: { is_active: false, comment: null } });
      await A.call('updateApprovalRule', { path: { id: rule.id }, body: {}, note: 'порожнє тіло' });
      await A.call('listApprovalRules');
      await A.call('getRoom', { path: { id: rooms[1].id } });
      await A.call('deleteApprovalRule', { path: { id: rule.id } });
      await A.call('deleteApprovalRule', { path: { id: rule.id }, note: 'повторно' });
    }
    // автопогодження за правилом на людину
    const slot = { ...state.slot1, start_at: at(days[7], '10:00'), end_at: at(days[7], '11:00') };
    const R = roles.customer_rule;
    const chk = await R.call('checkAvailability', { body: { slots: [slot], participants: 4 } });
    const auto = (await R.call('createBooking', { body: { title: 'Аудит: автопогодження', event_format: 'Нарада', participants: 4, slots: [slot] } })).data;
    if (chk.status === 200 && auto?.id) {
      await R.call('submitBooking', { path: { id: auto.id }, body: { acknowledge_warnings: true } });
      await R.call('getBooking', { path: { id: auto.id } });
      await A.call('getBooking', { path: { id: auto.id } });
      await A.call('getDashboard', { query: { from: dayIso(today), to: days[11] } });
    }
    if (personRule?.id) await A.call('deleteApprovalRule', { path: { id: personRule.id } });
    // доручення
    const dep = byRole('admin_deputy');
    const dl = (await A.call('createDelegation', { body: { to_user_id: dep, valid_from: new Date(Date.now() - 60000).toISOString(), valid_to: new Date(Date.now() + 86400000).toISOString(), comment: 'Аудит' } })).data;
    await A.call('createDelegation', { body: { to_user_id: 'u-hr-energo', valid_from: new Date().toISOString(), valid_to: new Date(Date.now() + 86400000).toISOString() }, note: 'не заступник' });
    await A.call('createDelegation', { body: { to_user_id: dep, valid_from: new Date(Date.now() + 86400000).toISOString(), valid_to: new Date().toISOString() }, note: 'кінець раніше за початок' });
    await roles.admin_deputy.call('getMe', { note: 'заступник з чинним дорученням' });
    await step('GET: admin_deputy з дорученням', () => allGets(roles.admin_deputy, ctx));
    await roles.admin_deputy.call('createDelegation', { body: { to_user_id: dep, valid_from: new Date().toISOString(), valid_to: new Date(Date.now() + 86400000).toISOString() } });
    await A.call('listDelegations');
    if (dl?.id) {
      await A.call('revokeDelegation', { path: { id: dl.id } });
      await A.call('revokeDelegation', { path: { id: dl.id }, note: 'повторно' });
    }
    await A.call('revokeDelegation', { path: { id: 'немає' } });
    // клієнти, постачальники, каталог
    const tag = Date.now().toString(36);
    const co = (await A.call('createCompany', { body: { name: `Аудит клієнт ${tag}`, short_name: `Аудит ${tag}`, segment: 'other' } })).data;
    await A.call('createCompany', { body: { name: 'x' }, note: 'без обов\'язкових' });
    await C.call('createCompany', { body: { name: 'Аудит', short_name: 'А', segment: 'key' } });
    if (co?.id) await A.call('updateCompany', { path: { company_id: co.id }, body: { segment: 'key', is_active: false } });
    await A.call('updateCompany', { path: { company_id: ref.companies.find((c) => c.kind !== 'external').id }, body: { segment: 'key' }, note: 'сегмент не зовнішньому' });
    await A.call('updateCompany', { path: { company_id: 'немає' }, body: { name: 'Аудит' } });
    const sp = (await A.call('createSupplier', { body: { service_code: 'catering', name: `Аудит постачальник ${tag}`, contact_name: 'Тест', email: `audit-${tag}@example.com`, phone: '+380000000000', note: 'Аудит' } })).data;
    await A.call('createSupplier', { body: { service_code: 'немає', name: 'Аудит' } });
    await A.call('createSupplier', { body: { service_code: 'catering', name: 'Аудит', email: 'не-пошта' } });
    if (sp?.id) await A.call('updateSupplier', { path: { supplier_id: sp.id }, body: { note: null, is_active: false } });
    await A.call('updateSupplier', { path: { supplier_id: 'немає' }, body: { name: 'Аудит' } });
    await roles.provider_catering.call('createSupplier', { body: { service_code: 'catering', name: 'Аудит' } });
    const it = (await A.call('createServiceItem', { body: { service_code: 'stationery', name: `Аудит позиція ${tag}`, unit: 'per_item', pack_label: 'пачка', min_lead_working_days: 2, suggest_with: [eqType.id], visible_to_customer: true } })).data;
    await A.call('createServiceItem', { body: { service_code: 'немає', name: 'Аудит', unit: 'fixed' } });
    if (it?.id) await A.call('updateServiceItem', { path: { item_id: it.id }, body: { pack_label: null, is_active: false } });
    await A.call('updateServiceItem', { path: { item_id: 'немає' }, body: { name: 'Аудит' } });
    await A.call('getReference');
    await C.call('getReference');
    // сповіщення
    const n = (await A.call('listNotifications', { query: { limit: 200 } })).data;
    await A.call('markNotificationsRead', { body: { ids: (n?.items ?? []).slice(0, 2).map((x) => x.id) } });
    await A.call('markNotificationsRead', { body: { all: true } });
    await A.call('markNotificationsRead', { body: {}, note: 'порожнє тіло' });
    await C.call('listNotifications', { query: { limit: 200 } });
    await roles.provider_catering.call('listNotifications', { query: { limit: 200 } });
    await A.call('listAudit', { query: { limit: 500 } });
    await A.call('listAudit', { query: { entity_type: 'booking', entity_id: state.b1 } });
  });

  await step('ролі й вихід', async () => {
    const D = roles.admin_deputy;
    await D.call('switchRole', { body: { role: 'academy_staff' } });
    await D.call('switchRole', { body: { role: 'admin' }, note: 'не призначена роль' });
    await D.call('switchRole', { body: { role: 'король' }, note: 'невідома роль' });
    await D.call('getMe');
    const tmp = await login('тимчасовий', 'u-viewer');
    const old = tmp.cookie;
    await tmp.call('logout');
    tmp.cookie = old; // стара cookie після виходу має перестати діяти
    await tmp.call('getMe', { note: 'після виходу, зі старою cookie' });
  });

  await step('демо-стенд', async () => {
    const tag = Date.now().toString(36);
    await C.call('listParticipants', { note: 'не адміністратор стенду' });
    await C.call('runJobs');
    await C.call('listBackups');
    await C.call('updateDemoSettings', { body: { real_mail: false } });
    await C.call('resetDemo', { body: { mode: 'regenerate', confirm: 'ОЧИСТИТИ' }, note: 'не адміністратор стенду' });
    const p = (await A.call('createParticipant', { body: { full_name: 'Аудит Учасник', email: `audit-${tag}@example.com`, roles: ['admin', 'provider'], service_type_codes: ['catering'], position: 'Тест' } })).data;
    await A.call('createParticipant', { body: { full_name: 'Аудит Учасник', email: `audit-${tag}@example.com`, roles: ['customer'] }, note: 'та сама пошта' });
    await A.call('createParticipant', { body: { full_name: 'А', email: 'x', roles: [] }, note: 'некоректні дані' });
    if (p?.id) {
      await A.call('updateParticipant', { path: { id: p.id }, body: { position: null, company_id: ref.companies[0].id } });
      const inv = (await A.call('inviteParticipant', { path: { id: p.id }, body: { send_mail: false } })).data;
      await A.call('inviteParticipant', { path: { id: p.id }, body: { send_mail: true }, note: 'лист при вимкнених справжніх листах' });
      await A.call('listParticipants');
      const token = inv?.url?.split('/').pop();
      if (token) {
        const P = new Client('учасник (особисте посилання)');
        await P.call('loginInvite', { body: { token } });
        await P.call('getMe');
        await P.call('getDemoStatus');
        await P.call('listParticipants');
        await P.call('listOutbox');
        await P.call('listUsers');
        await P.call('logout');
      }
      await A.call('sendTestMail', { body: { user_id: p.id }, note: 'справжні листи вимкнено' });
      await A.call('updateParticipant', { path: { id: p.id }, body: { is_active: false } });
    }
    await A.call('updateParticipant', { path: { id: 'немає' }, body: { position: 'x' } });
    await A.call('inviteParticipant', { path: { id: 'немає' }, body: {} });
    await A.call('sendTestMail', { body: { user_id: 'немає' } });
    await A.call('updateDemoSettings', { body: { real_mail: false } });
    await A.call('listOutbox', { query: { limit: 200 } });
    await roles.provider_catering.call('listOutbox', { query: { limit: 200 } });
    await C.call('listOutbox', { query: { user_id: 'u-admin' }, note: 'чужа скринька' });
    await A.call('listBackups');
    await A.call('runJobs');
    await A.call('resetDemo', { body: { mode: 'regenerate', confirm: 'так' }, note: 'не те слово' });
  });

  await step('формат помилок і заголовки', async () => {
    await C.call('createBooking', { body: { title: '', event_format: 'Нарада', participants: 0 }, note: 'порушення схеми' });
    await C.call('createBooking', { rawBody: '{"title": ', note: 'зіпсований JSON' });
    await C.call('createBooking', { rawBody: '', note: 'порожнє тіло' });
    await C.call('createBooking', { rawBody: JSON.stringify({ title: 'x', event_format: 'y', participants: 1, notes: 'я'.repeat(140000) }), note: 'тіло понад 128 КБ' });
    await C.call('createBooking', { rawBody: 'title=x', headers: { 'content-type': 'application/x-www-form-urlencoded' }, note: 'не JSON' });
    await C.call('listBookings', { query: { limit: 0 } });
    await C.call('listBookings', { query: { limit: 'багато' } });
    await C.call('getCalendar', { query: { from: 'вчора', to: 'завтра' } });
    await C.call('getCalendar', { query: {}, note: 'без обов\'язкових параметрів' });
    await C.call('getDashboard', { query: { from: dayIso(today), to: dayIso(today) }, note: 'замовник' });
    await A.call('getDashboard', { query: { from: '2026-01-01', to: '2027-06-01' }, note: 'довший за рік' });
    await A.call('exportReport', { path: { cut: 'немає' }, query: { from: dayIso(today), to: dayIso(today) } });
    for (const [url, init] of [['/nope', {}], ['/bookings', { method: 'DELETE' }], ['/openapi.yaml', {}], ['/../healthz', {}]]) {
      const res = await fetch(API + url, { ...init, headers: { cookie: C.cookie ?? '' } });
      const text = await res.text();
      let ok = null;
      try { ok = errorFn(JSON.parse(text)) ? 'Error' : 'не Error'; } catch { ok = `не JSON (${res.headers.get('content-type')})`; }
      results.push({ who: 'customer', op: `(поза контрактом) ${init.method ?? 'GET'} ${url}`, status: res.status, documented: false, errors: [], extra: [], untyped: [], errorShape: res.status >= 400 ? ok : null, ctype: res.headers.get('content-type'), note: text.slice(0, 80) });
    }
  });

  if (RESET) await step('resetDemo', async () => { await A.call('resetDemo', { body: { mode: 'regenerate', confirm: 'ОЧИСТИТИ' } }); await A.call('getDemoStatus'); await A.call('listBackups'); });

  report();
}

// ---------- звіт ----------
function report() {
  // поля схем, яких сервер жодного разу не повернув
  const unseen = [];
  const named = new Map();
  const name = (schema, label) => {
    const s = deref(schema);
    if (!s || typeof s !== 'object' || named.has(s)) return;
    named.set(s, label);
    for (const [k, v] of Object.entries(s.properties ?? {})) name(v, `${label}.${k}`);
    if (s.items) name(s.items, `${label}[]`);
    for (const k of ['allOf', 'anyOf', 'oneOf']) (s[k] ?? []).forEach((x, i) => name(x, x.$ref ? x.$ref.split('/').pop() : `${label}<${k}${i}>`));
    if (s.additionalProperties && typeof s.additionalProperties === 'object') name(s.additionalProperties, `${label}.*`);
  };
  for (const [n, s] of Object.entries(contract.components.schemas)) name(s, n);
  for (const o of Object.values(OPS)) for (const [code, r] of Object.entries(o.op.responses ?? {})) { const sch = deref(r)?.content?.['application/json']?.schema; if (sch) name(sch, `${o.id}:${code}`); }
  for (const [s, keys] of seen) {
    const missing = Object.keys(s.properties).filter((k) => !keys.has(k));
    if (missing.length) unseen.push({ schema: named.get(s) ?? '?', never_returned: missing });
  }

  const byOp = new Map();
  for (const r of results) {
    const x = byOp.get(r.op) ?? { op: r.op, calls: 0, statuses: new Map(), undocumented: new Map(), errors: new Map(), extra: new Set(), untyped: new Set(), errorShapes: new Set(), roles: new Map() };
    x.calls++;
    x.statuses.set(r.status, (x.statuses.get(r.status) ?? 0) + 1);
    if (!r.documented) x.undocumented.set(`${r.status}${r.code ? ' ' + r.code : ''}`, (x.undocumented.get(`${r.status}${r.code ? ' ' + r.code : ''}`) ?? 0) + 1);
    for (const e of r.errors ?? []) x.errors.set(`[${r.status}] ${e.replace(/ \(×\d+\)$/, '')}`, (x.errors.get(`[${r.status}] ${e.replace(/ \(×\d+\)$/, '')}`) ?? 0) + 1);
    for (const e of r.extra ?? []) x.extra.add(e);
    for (const e of r.untyped ?? []) x.untyped.add(e);
    if (r.errorShape && r.errorShape !== 'Error') x.errorShapes.add(`${r.status}: ${r.errorShape}`);
    if (r.who) x.roles.set(r.who, [...new Set([...(x.roles.get(r.who) ?? []), r.status])]);
    byOp.set(r.op, x);
  }
  const notCalled = Object.keys(OPS).filter((id) => !byOp.has(id));
  const summary = [...byOp.values()].map((x) => ({
    op: x.op, calls: x.calls, statuses: Object.fromEntries(x.statuses), undocumented: Object.fromEntries(x.undocumented),
    schema_errors: Object.fromEntries(x.errors), extra_fields: [...x.extra].sort(), untyped: [...x.untyped].sort(), error_shapes: [...x.errorShapes],
    roles: Object.fromEntries(x.roles),
  }));
  const codes = new Map();
  for (const r of results) if (r.status >= 400 && r.code) codes.set(`${r.status} ${r.code}`, (codes.get(`${r.status} ${r.code}`) ?? 0) + 1);
  const slow = results.filter((r) => r.ms > 1500).map((r) => ({ op: r.op, who: r.who, url: r.url, ms: r.ms, bytes: r.bytes }));
  const big = results.filter((r) => r.bytes > 400000).map((r) => ({ op: r.op, who: r.who, url: r.url, ms: r.ms, bytes: r.bytes }));
  const cache = [...new Set(results.filter((r) => r.status === 200).map((r) => `${r.cache ?? '(немає Cache-Control)'}`))];
  writeFileSync(OUT, JSON.stringify({ retried, api: API, at: new Date().toISOString(), calls: results.length, notCalled, summary, error_codes: Object.fromEntries([...codes].sort()), unseen, slow, big, cache_control_on_200: cache, headers: Object.fromEntries(headerNotes), results }, null, 1));

  console.log(`\nВикликів: ${results.length}; операцій контракту: ${Object.keys(OPS).length}; не викликано: ${notCalled.join(', ') || '—'}`);
  console.log('\n| Операція | Виклики | Статуси | Поза контрактом | Схема | Поля поза схемою |\n|---|---|---|---|---|---|');
  for (const s of summary.sort((a, b) => a.op.localeCompare(b.op)))
    console.log(`| ${s.op} | ${s.calls} | ${Object.entries(s.statuses).map(([k, v]) => `${k}×${v}`).join(' ')} | ${Object.keys(s.undocumented).join(', ') || '—'} | ${Object.keys(s.schema_errors).length ? Object.keys(s.schema_errors).length + ' вид(ів) порушень' : 'ok'} | ${s.extra_fields.length || '—'} |`);
  console.log('\nПорушення схем:');
  for (const s of summary) for (const [e, n] of Object.entries(s.schema_errors)) console.log(`  ${s.op}: ${e} ×${n}`);
  console.log('\nПоля поза схемою:');
  for (const s of summary) if (s.extra_fields.length) console.log(`  ${s.op}: ${s.extra_fields.join(', ')}`);
  console.log('\nНеописані структури:');
  for (const s of summary) if (s.untyped.length) console.log(`  ${s.op}: ${s.untyped.join(' | ')}`);
  console.log('\nТіло помилки не за схемою Error:');
  for (const s of summary) if (s.error_shapes.length) console.log(`  ${s.op}: ${s.error_shapes.join(' | ')}`);
  console.log('\nКоди помилок, що траплялись:', Object.fromEntries([...codes].sort()));
  console.log('\nОписані поля, яких сервер жодного разу не повернув:');
  for (const u of unseen) console.log(`  ${u.schema}: ${u.never_returned.join(', ')}`);
  console.log('\nПовільні (>1,5 с):', slow);
  console.log('Великі (>400 КБ):', big);
  console.log('Cache-Control на 200:', cache);
  console.log('Set-Cookie:', Object.fromEntries(headerNotes));
  console.log('Повторені через обрив з\'єднання:', retried);
  console.log(`\nПовний результат: ${OUT}`);
}

main().catch((e) => { console.error(e); report(); process.exit(1); });
