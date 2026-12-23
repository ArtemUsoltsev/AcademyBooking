// Вимір часу відповіді головних операцій на локальному сервері аудиту (лише порт 8835/8836).
// Запуск: node deploy-perf.mjs [base=http://localhost:8835/booking] [повторів=5] [persona=u-admin]
const base = process.argv[2] ?? 'http://localhost:8835/booking';
const reps = Number(process.argv[3] ?? 5);
const persona = process.argv[4] ?? 'u-admin';
if (!/^http:\/\/(localhost|127\.0\.0\.1):883[56]\//.test(base)) throw new Error('лише локальний сервер аудиту');
const api = base + '/api';

let cookie = '';
async function call(method, path, body) {
  const t0 = performance.now();
  const r = await fetch(api + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  const ms = performance.now() - t0;
  const sc = r.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, ms, bytes: buf.length, buf };
}
const json = (x) => JSON.parse(x.buf.toString('utf8'));

const login = await call('POST', '/auth/guest', { persona_id: persona });
if (login.status !== 200) throw new Error('вхід: ' + login.status + ' ' + login.buf.toString());
const me = json(login);

const today = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
const monthFrom = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
const monthTo = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
const yearFrom = iso(addDays(today, -340));
const yearTo = iso(addDays(today, 21));

const ref = json(await call('GET', '/reference'));
const rooms = json(await call('GET', '/rooms'));
const room = rooms.find((r) => r.kind === 'bookable') ?? rooms[0];
const first = json(await call('GET', '/bookings?limit=1'));
const anyId = first.items[0]?.id;
const d2 = addDays(today, 9);
const day = iso(d2.getUTCDay() === 0 ? addDays(d2, 1) : d2.getUTCDay() === 6 ? addDays(d2, 2) : d2);

const ops = [
  ['GET /auth/me', 'GET', '/auth/me'],
  ['GET /reference', 'GET', '/reference'],
  ['GET /today', 'GET', '/today'],
  ['GET /bookings (100)', 'GET', '/bookings?limit=100'],
  ['GET /bookings (500)', 'GET', '/bookings?limit=500'],
  ['GET /bookings needs_action', 'GET', '/bookings?needs_action=true&limit=100'],
  ['GET /bookings q=тренінг', 'GET', '/bookings?q=' + encodeURIComponent('тренінг') + '&limit=100'],
  ['GET /bookings/{id}', 'GET', '/bookings/' + anyId],
  ['GET /calendar (місяць)', 'GET', `/calendar?from=${monthFrom.toISOString()}&to=${monthTo.toISOString()}`],
  ['GET /calendar (62 дні)', 'GET', `/calendar?from=${addDays(today, -31).toISOString()}&to=${addDays(today, 30).toISOString()}`],
  ['GET /placement (день)', 'GET', `/placement?date=${day}`],
  ['POST /availability/check', 'POST', '/availability/check', { slots: [{ room_id: room.id, start_at: `${day}T08:00:00Z`, end_at: `${day}T12:00:00Z` }], participants: 12, event_kind: 'internal' }],
  ['GET /reports/dashboard (місяць)', 'GET', `/reports/dashboard?from=${iso(monthFrom)}&to=${iso(addDays(monthTo, -1))}`],
  ['GET /reports/dashboard (рік)', 'GET', `/reports/dashboard?from=${yearFrom}&to=${yearTo}`],
  ['GET /reports/export/bookings (рік)', 'GET', `/reports/export/bookings?from=${yearFrom}&to=${yearTo}`],
  ['GET /reports/export/events (рік)', 'GET', `/reports/export/events?from=${yearFrom}&to=${yearTo}`],
  ['GET /reports/export/service_requests (рік)', 'GET', `/reports/export/service_requests?from=${yearFrom}&to=${yearTo}`],
  ['GET /reports/export/reliability (рік)', 'GET', `/reports/export/reliability?from=${yearFrom}&to=${yearTo}`],
  ['GET /audit (100)', 'GET', '/audit?limit=100'],
  ['GET /notifications', 'GET', '/notifications'],
  ['GET /tasks', 'GET', '/tasks'],
  ['GET /demo/outbox', 'GET', '/demo/outbox'],
  ['GET /demo/status (без входу)', 'GET', '/demo/status'],
];

const out = [];
for (const [name, method, path, body] of ops) {
  const times = [];
  let last;
  for (let i = 0; i < reps; i++) { last = await call(method, path, body); times.push(last.ms); }
  times.sort((a, b) => a - b);
  out.push({ op: name, status: last.status, median_ms: +times[Math.floor(times.length / 2)].toFixed(1), max_ms: +times[times.length - 1].toFixed(1), kb: +(last.bytes / 1024).toFixed(1) });
}
console.log(JSON.stringify({ base, persona: me.user?.id, role: me.active_role, total_bookings: first.total, reps, day }, null, 0));
console.table(out);
