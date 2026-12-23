// G3: час відповіді сервера на великих даних. Демо-дані (бл. 660 заявок) повторено з кроком 8 тижнів у минуле, доки не набереться 10 000.
// Запуск: node --no-warnings docs/audit/2026-12-23/tools/g-speed.mjs [скільки заявок]. Міряти, коли ноутбук нічим не зайнятий.
import { Db } from '../../../../server/src/db/db.ts'; import { initStand } from '../../../../server/src/demo/stand.ts'; import { createApp } from '../../../../server/src/app.ts'; import { tick } from '../../../../server/src/domain/jobs.ts';
const want = Number(process.argv[2] ?? 10000); const db = new Db(':memory:'); initStand(db);
const app = createApp(db, { basePath: '/booking', publicUrl: 'http://x/booking', backupDir: '.', secureCookie: false, guestStandAdmin: false, mail: {}, sender: null }, '.');
const call = async (m, p, b, c) => { const a = performance.now(); const r = await app.request('/booking/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(c ? { cookie: c } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); return { s: r.status, ms: performance.now() - a, kb: x.length / 1024, c: r.headers.get('set-cookie')?.split(';')[0], x }; };
const ck = (await call('POST', '/auth/guest', { persona_id: 'u-admin' })).c;
const d = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const ops = [
  ['Календар, тиждень', 'GET', `/calendar?from=${d(-3)}T00:00:00Z&to=${d(4)}T00:00:00Z`], ['Календар, місяць', 'GET', `/calendar?from=${d(-15)}T00:00:00Z&to=${d(15)}T00:00:00Z`],
  ['Сьогодні', 'GET', '/today'], ['Заявки', 'GET', '/bookings'], ['Заявки, пошук', 'GET', '/bookings?q=' + encodeURIComponent('тренінг')],
  ['Перевірка залу', 'POST', '/availability/check', { participants: 20, slots: [{ room_id: 'room-unity', start_at: d(10) + 'T08:00:00Z', end_at: d(10) + 'T10:00:00Z' }] }],
  ['Розміщення дня', 'GET', `/placement?date=${d(5)}`], ['Дешборд, місяць', 'GET', `/reports/dashboard?from=${d(-30)}&to=${d(0)}`],
  ['Дешборд, рік', 'GET', `/reports/dashboard?from=${d(-365)}&to=${d(0)}`], ['Журнал дій', 'GET', '/audit'], ['Завдання служб', 'GET', '/tasks'],
];
const measure = async () => { const out = {}; for (const [n, m, p, b] of ops) { await call(m, p, b, ck); const t = []; let r; for (let i = 0; i < 5 && (i < 2 || t[0] < 1000); i++) { r = await call(m, p, b, ck); t.push(r.ms); } t.sort((x, y) => x - y); out[n] = [r.s, t[Math.floor(t.length / 2)], t.at(-1), r.kb]; } const a = performance.now(); tick(db); out['Щохвилинні правила'] = ['', performance.now() - a, 0, 0]; return out; };
const count = () => db.get('SELECT COUNT(*) n FROM bookings').n; const n1 = count(); const before = await measure();
const src = Object.fromEntries(['bookings', 'booking_slots', 'service_requests', 'audit', 'booking_events'].map((t) => [t, db.all(`SELECT * FROM ${t}`)]));
const date = /^\d{4}-\d\d-\d\dT/; db.raw.exec('PRAGMA foreign_keys = OFF');
for (let k = 1; count() < want; k++) { const sh = (v) => typeof v === 'string' && date.test(v) ? new Date(new Date(v).getTime() - k * 56 * 864e5).toISOString() : v;
  db.tx(() => { for (const [t, rows] of Object.entries(src)) for (const r of rows) { const x = Object.fromEntries(Object.entries(r).map(([c, v]) => [c, sh(v)])); if ('id' in x) x.id = typeof x.id === 'number' ? null : `${x.id}~${k}`; if (x.booking_id) x.booking_id += `~${k}`; if (t === 'bookings') { x.number = `X${k}-${x.number}`; if (['pending', 'tentative'].includes(x.status)) x.status = 'rejected'; } if (t === 'service_requests' && x.status !== 'done') x.status = 'cancelled'; if (t === 'audit' && x.entity_type === 'booking') x.entity_id += `~${k}`; db.insert(t, x); } }); }
const n2 = count(), after = await measure();
console.log(`| Запит | ${n1} заявок, мс | ${n2} заявок, мс | найдовше, мс | КБ |\n|---|---|---|---|---|`);
for (const n of Object.keys(after)) console.log(`| ${n} | ${Math.round(before[n][1])} | ${Math.round(after[n][1])} | ${Math.round(after[n][2])} | ${Math.round(after[n][3])} |${after[n][0] === 200 || after[n][0] === '' ? '' : ' СТАТУС ' + after[n][0]}`);
