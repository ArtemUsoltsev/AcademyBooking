// Операції стенду на локальному сервері аудиту: перелік копій, очищення з копією, блокування сервера на час операції,
// перевірка копії (integrity_check, journal_mode, -wal/-shm).
// Запуск: node --no-warnings deploy-stand.mjs <base> <backupDir> <mode=regenerate>
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const base = process.argv[2] ?? 'http://localhost:8835/booking';
const backupDir = process.argv[3];
const mode = process.argv[4] ?? 'regenerate';
if (!/^http:\/\/(localhost|127\.0\.0\.1):883[56]\//.test(base)) throw new Error('лише локальний сервер аудиту');
const api = base + '/api';
let cookie = '';
async function call(method, path, body, withCookie = true) {
  const t0 = performance.now();
  const r = await fetch(api + path, { method, headers: { 'content-type': 'application/json', ...(withCookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  const sc = r.headers.getSetCookie?.() ?? [];
  if (sc.length && withCookie) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, ms: +(performance.now() - t0).toFixed(1), text };
}
const ls = () => readdirSync(backupDir).map((f) => `${f} ${statSync(join(backupDir, f)).size}`);

await call('POST', '/auth/guest', { persona_id: 'u-admin' });
const me = JSON.parse((await call('GET', '/auth/me')).text);
console.log('stand_admin (гість на локальному запуску):', me.stand_admin);
console.log('копії до:', (await call('GET', '/demo/backups')).text.slice(0, 400));

// поки триває очищення — щопівсекунди простий запит без входу: скільки він чекає
const probes = [];
const failed = [];
let stop = false;
const prober = (async () => {
  while (!stop) {
    const t0 = performance.now();
    try { const p = await call('GET', '/demo/status', undefined, false); probes.push(p.ms); }
    catch (e) { failed.push(`${e.cause?.code ?? e.message} після ${(performance.now() - t0).toFixed(0)} мс`); }
    await new Promise((r) => setTimeout(r, 100));
  }
})();
await new Promise((r) => setTimeout(r, 500));
const noConfirm = await call('POST', '/demo/reset', { mode, confirm: 'так' });
console.log('без слова-підтвердження:', noConfirm.status, noConfirm.text.slice(0, 120));
const reset = await call('POST', '/demo/reset', { mode, confirm: 'ОЧИСТИТИ' });
stop = true; await prober;
console.log(`reset ${mode}:`, reset.status, reset.ms + ' мс', reset.text.slice(0, 300));
console.log('найдовше очікування стороннього запиту під час очищення, мс:', Math.max(...probes), 'проб:', probes.length, 'обірваних запитів:', failed);

const after = JSON.parse((await call('GET', '/demo/backups')).text);
console.log('копії після:', JSON.stringify(after));
console.log('файли в теці копій:', ls());
for (const b of after.slice(0, 1)) {
  const f = join(backupDir, b.file);
  const c = new DatabaseSync(f, { readOnly: true });
  console.log('перевірка', b.file, {
    integrity: c.prepare('PRAGMA integrity_check').get().integrity_check,
    fk_errors: c.prepare('PRAGMA foreign_key_check').all().length,
    journal_mode: c.prepare('PRAGMA journal_mode').get().journal_mode,
    bookings: c.prepare('SELECT COUNT(*) n FROM bookings').get().n,
    sessions: c.prepare('SELECT COUNT(*) n FROM sessions').get().n,
    access_links: c.prepare('SELECT COUNT(*) n FROM access_links').get().n,
    notifications_queued: c.prepare("SELECT COUNT(*) n FROM notifications WHERE mail_status = 'queued'").get().n,
  });
  c.close();
  console.log('файли після читання копії:', ls());
}
