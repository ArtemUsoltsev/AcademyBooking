// Перевірка будь-якого бекенду на відповідність контракту api/openapi.yaml: лише через HTTP, без знання про реалізацію.
// Читання — безпечне; `--write` створює пробні заявки (назви з «Перевірка контракту») і наприкінці скасовує їх.
//
//   node api/conformance/check.mjs --api http://localhost:8787/booking/api --guest [--write]
//   node api/conformance/check.mjs --api https://test.example/api --auth sessions.json --write
//
// sessions.json: { "admin": {"authorization": "Bearer …"}, "customer": {"cookie": "…"}, "other": {…}, "provider": {…} }
//   admin — погоджує заявки; customer і other — замовники двох різних бізнесів; provider — виконавець кейтерингу.
// --guest входить персонами відкритого стенду. Перевіряти тестове середовище, не робоче.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const ROOT = new URL('../../', import.meta.url);
const require = createRequire(new URL('server/package.json', ROOT));
const { Ajv2020 } = require('ajv/dist/2020.js');
const formats = require('ajv-formats');
const YAML = require('yaml');

const esc = (s) => s.replace(/~/g, '~0').replace(/\//g, '~1');
const DAY = 86400000;

export async function check({ api, auth, guest = false, write = false, fetch: send = fetch, now = Date.now() }) {
  const contract = YAML.parse(readFileSync(new URL('api/openapi.yaml', ROOT), 'utf8'));
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  (formats.default ?? formats)(ajv);
  ajv.addSchema(contract, 'c');
  const deref = (s) => (s?.$ref ? deref(s.$ref.slice(2).split('/').reduce((x, k) => x?.[k], contract)) : s);
  const ops = {};
  for (const [path, item] of Object.entries(contract.paths)) for (const [method, op] of Object.entries(item)) if (op?.operationId) ops[op.operationId] = { path, method, op, params: [...(item.parameters ?? []), ...(op.parameters ?? [])].map(deref) };
  const codes = contract.components.schemas.ErrorCode['x-codes'];
  const problems = [];
  const done = { requests: 0, rules: [] };
  const fail = (what, why) => problems.push(`${what}: ${why}`);
  const headers = { ...auth };

  /** Запит з перевіркою: статус описано, тіло відповідає схемі, код помилки відомий і має свій статус. */
  async function call(who, id, { path = {}, query = {}, body } = {}) {
    const o = ops[id];
    const url = `${api}${o.path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(path[k]))}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ''}`;
    const res = await send(url, { method: o.method.toUpperCase(), headers: { ...(headers[who] ?? {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    done.requests++;
    const text = await res.text();
    const json = res.headers.get('content-type')?.includes('json');
    let data = null;
    try { data = json && text ? JSON.parse(text) : null; } catch { fail(`${id} (${who})`, 'тіло не JSON'); }
    const at = `${id} (${who}) ${res.status}`;
    const raw = o.op.responses[res.status] ? String(res.status) : null;
    if (res.status >= 400) {
      const e = codes[data?.code];
      if (!data?.code || typeof data.message !== 'string') fail(at, 'помилка без code і message');
      else if (!e) fail(at, `невідомий код ${data.code}`);
      else if (e.status !== res.status) fail(at, `код ${data.code} має статус ${e.status}`);
    }
    if (!raw) { if (res.status < 400) fail(at, 'статус не описано в контракті'); }
    else if (data && deref(o.op.responses[raw]).content?.['application/json']) {
      const ref = o.op.responses[raw].$ref ? `c${o.op.responses[raw].$ref}` : `c#/paths/${esc(o.path)}/${o.method}/responses/${raw}`;
      const ok = ajv.getSchema(`${ref}/content/application~1json/schema`) ?? ajv.compile({ $ref: `${ref}/content/application~1json/schema` });
      if (!ok(data)) for (const m of new Set(ok.errors.slice(0, 20).map((e) => `${e.instancePath.replace(/\/\d+/g, '[]') || '/'} ${e.message}${e.params.missingProperty ? '' : ` ${JSON.stringify(e.params)}`}`))) fail(at, m);
    }
    return { status: res.status, data, cookie: res.headers.get('set-cookie')?.split(';')[0] };
  }
  /** Правило поведінки: очікуване проти отриманого. */
  const rule = (name, ok, got = '') => { done.rules.push(name); if (!ok) fail(`Правило «${name}»`, `не виконується${got ? ` (${got})` : ''}`); };

  if (guest) for (const [who, persona_id] of Object.entries({ admin: 'u-admin', customer: 'u-hr-grids', other: 'u-hr-oilgas', provider: 'u-catering' })) {
    const r = await call('без входу', 'loginGuest', { body: { persona_id } });
    if (!r.cookie) throw new Error(`Не вдалося увійти як ${persona_id}: ${r.status}`);
    headers[who] = { cookie: r.cookie };
  }
  const roles = Object.keys(headers);

  // ---------- 1. Форма відповідей і права: усе, що читається, кожною роллю ----------
  const iso = (d) => new Date(now + d * DAY).toISOString();
  const sample = { from: iso(-20), to: iso(20), date: iso(1) };
  const first = {};
  for (const [id, key, take] of [['listBookings', '/bookings/{id}', (d) => d.items[0]?.id], ['listRooms', '/rooms/{id}', (d) => d[0]?.id]]) first[key] = take((await call('admin', id)).data ?? { items: [] });
  for (const [id, o] of Object.entries(ops)) {
    if (o.method !== 'get' || !o.op['x-permission'] || o.op['x-permission'] === 'stand_admin' || !o.op.responses['200']?.content?.['application/json']) continue;
    if (o.path.includes('{') && !first[o.path]) continue;
    const query = Object.fromEntries(o.params.filter((p) => p.in === 'query' && p.required).map((p) => [p.name, p.schema.format === 'date-time' ? sample[p.name] : (sample[p.name] ?? '').slice(0, 10)]));
    const anon = await call('без входу', id, { path: { id: first[o.path] }, query });
    if (anon.status !== 401) fail(`${id} без входу`, `очікували 401, прийшло ${anon.status}`);
    for (const who of roles) await call(who, id, { path: { id: first[o.path] }, query });
  }

  // ---------- 2. Правила, на які спирається інтерфейс ----------
  if (write) {
    const rooms = (await call('customer', 'listRooms')).data;
    const ref = (await call('admin', 'getReference')).data;
    const room = rooms.find((r) => r.kind === 'bookable' && (r.max_parallel ?? 1) === 1 && r.capacity >= 10 && !r.has_auto_confirm_rule && !r.relations?.some((x) => x.kind !== 'near'));
    const slot = (day, from, to, room_id = room.id) => ({ room_id, start_at: new Date(Date.parse(`${day}T${from}:00Z`)).toISOString(), end_at: new Date(Date.parse(`${day}T${to}:00Z`)).toISOString() });
    let day = null;
    for (let i = 40; !day && i < 80; i++) {
      const d = new Date(now + i * DAY);
      if (d.getUTCDay() < 1 || d.getUTCDay() > 5) continue;
      const x = d.toISOString().slice(0, 10);
      const c = (await call('customer', 'checkAvailability', { body: { slots: [slot(x, '08:00', '14:00')], participants: 5 } })).data;
      if (c?.ok && !c.violations.some((v) => v.resolvable)) day = x;
    }
    if (!room || !day) throw new Error('Немає вільного залу на пробні заявки');
    const made = [];
    const create = async (who, slots, extra = {}) => {
      const r = await call(who, 'createBooking', { body: { title: 'Перевірка контракту', event_format: ref.event_formats[0], participants: 5, slots, ...extra } });
      if (r.data?.id) made.push(r.data.id);
      return r.data;
    };
    const act = (who, id, b, body = {}) => call(who, id, { path: { id: b.id }, body });
    const has = (r, code) => r.data?.code === code;
    try {
      const a = await create('customer', [slot(day, '08:00', '10:00')]);
      rule('нова заявка — чернетка', a?.status === 'draft', a?.status);
      const foreign = await call('other', 'getBooking', { path: { id: a.id } });
      rule('чужої чернетки не видно: 404', foreign.status === 404, foreign.status);
      const sent = await act('customer', 'submitBooking', a, { acknowledge_warnings: true });
      rule('надіслана заявка чекає погодження', sent.data?.status === 'pending', sent.data?.status ?? sent.data?.code);
      const self = await act('customer', 'approveBooking', a);
      rule('замовник не погоджує сам: 403', self.status === 403, self.status);
      const stale = await act('admin', 'approveBooking', a, { version: sent.data.version - 1, acknowledge_warnings: true });
      rule('застаріла версія: 409 stale_version', has(stale, 'stale_version'), stale.data?.code ?? stale.status);
      const ok = await act('admin', 'approveBooking', a, { version: sent.data.version, acknowledge_warnings: true });
      rule('адміністратор погоджує', ok.data?.status === 'confirmed', ok.data?.status ?? ok.data?.code);
      const near = (await call('other', 'checkAvailability', { body: { slots: [slot(day, '10:15', '11:00')], participants: 5 } })).data;
      rule('час на підготовку між заходами враховано', near.violations.some((v) => v.code === 'OVERLAP'));
      rule('зайнятий зал супроводжують вільні варіанти', near.violations.some((v) => v.code === 'ALTERNATIVES'));
      const b = await create('other', [slot(day, '09:00', '11:00')]);
      const warn = await act('other', 'submitBooking', b);
      rule('конфлікт без згоди: 409 warnings_not_acknowledged', has(warn, 'warnings_not_acknowledged'), warn.data?.code ?? warn.status);
      rule('конфлікт позначено resolvable', !!warn.data?.details?.violations?.some((v) => v.resolvable));
      const soft = await act('other', 'submitBooking', b, { acknowledge_warnings: true });
      rule('замовник може надіслати заявку на зайнятий час', soft.data?.status === 'pending', soft.data?.code);
      const clash = await act('admin', 'approveBooking', b, { acknowledge_warnings: true });
      rule('погодити заявку з конфліктом не можна: 409 conflict', has(clash, 'conflict'), clash.data?.code ?? clash.status);
      const hard = await call('customer', 'updateBooking', { path: { id: a.id }, body: { participants: 6 } });
      rule('погоджене змінюють запитом: 409 change_request_required', has(hard, 'change_request_required'), hard.data?.code ?? hard.status);
      const note = await call('customer', 'updateBooking', { path: { id: a.id }, body: { notes: 'Перевірка' } });
      rule('примітку погодженої заявки змінюють одразу', note.data?.notes === 'Перевірка', note.data?.code);
      const asked = await act('customer', 'requestChange', a, { changes: { participants: 6 } });
      const cr = asked.data?.change_requests?.find((x) => x.status === 'pending');
      rule('запит на зміну не міняє заявку до рішення', !!cr && asked.data.participants === 5);
      if (cr) { const d = await call('admin', 'decideChange', { path: { id: cr.id }, body: { approve: true, acknowledge_warnings: true } }); rule('погоджений запит застосовано', d.data?.participants === 6, d.data?.code); }
      const bad = await act('customer', 'cancelBooking', a);
      rule('скасування погодженої — лише з причиною', bad.status === 400, bad.status);
      const off = await act('customer', 'cancelBooking', a, { reason_id: ref.cancellation_reasons[0].id });
      rule('замовник скасовує свою заявку', off.data?.status === 'cancelled', off.data?.code);
      const again = await act('admin', 'approveBooking', b, { acknowledge_warnings: true });
      rule('скасування звільняє зал', again.data?.status === 'confirmed', again.data?.code);
      const pair = rooms.flatMap((r) => (r.relations ?? []).filter((x) => x.kind === 'contains').map((x) => [r, rooms.find((y) => y.id === x.room_id)])).find(([, y]) => y);
      if (pair) {
        const c = (await call('customer', 'checkAvailability', { body: { slots: [slot(day, '08:00', '09:00', pair[0].id), slot(day, '08:00', '09:00', pair[1].id)], participants: 5 } })).data;
        rule('зал і його частину не бронюють одночасно', c.violations.some((v) => ['SELF_OVERLAP', 'RELATED_BUSY'].includes(v.code)));
      }
    } finally {
      for (const id of made) {
        const s = (await call('admin', 'getBooking', { path: { id } })).data;
        if (s && !['cancelled', 'rejected', 'completed'].includes(s.status)) await call('admin', 'cancelBooking', { path: { id }, body: { reason_id: ref.cancellation_reasons[0].id, comment: 'Перевірка контракту' } });
      }
    }
  }
  return { problems, ...done };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const api = arg('--api');
  const guest = process.argv.includes('--guest');
  if (!api || (!guest && !arg('--auth'))) { console.error('Вкажіть --api <адреса> і --guest або --auth <файл>. Приклади — на початку файлу.'); process.exit(2); }
  const r = await check({ api: api.replace(/\/$/, ''), guest, write: process.argv.includes('--write'), auth: guest ? {} : JSON.parse(readFileSync(arg('--auth'), 'utf8')) });
  for (const p of r.problems) console.log(`- ${p}`);
  console.log(`Запитів: ${r.requests}, правил: ${r.rules.length}, розбіжностей: ${r.problems.length}`);
  process.exit(r.problems.length ? 1 : 0);
}
