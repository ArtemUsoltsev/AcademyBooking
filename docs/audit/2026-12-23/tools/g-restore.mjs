// Блок G2: збій сервера посеред записів, копія, відновлення за docs/31-deploy.md. Порт 8823. Запуск з теки server.
import { spawn } from 'node:child_process'; import { copyFileSync, existsSync, rmSync, statSync } from 'node:fs'; import { DatabaseSync } from 'node:sqlite';
const DIR = '../docs/audit/2026-12-23/data/', F = DIR + 'restore.sqlite', BK = DIR + 'restore-copy.sqlite', B = 'http://localhost:8823/booking';
for (const x of [F, F + '-wal', F + '-shm', BK]) rmSync(x, { force: true });
const start = async () => { const p = spawn(process.execPath, ['--no-warnings', 'src/main.ts'], { env: { ...process.env, PORT: '8823', BASE_PATH: '/booking', DB_PATH: F, BACKUP_DIR: DIR + 'restore-b', WEB_DIR: '../web/dist', PUBLIC_URL: B }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 200; i++) { try { if ((await fetch(B + '/healthz')).ok) return { p, log: () => log }; } catch {} if (p.exitCode != null) break; await new Promise((r) => setTimeout(r, 250)); } return { p, log: () => log, dead: true }; };
const stop = (s, sig) => new Promise((r) => { if (s.p.exitCode != null) return r(); s.p.on('exit', r); s.p.kill(sig); });
const login = async () => { const r = await fetch(B + '/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"persona_id":"u-hr-energo"}' }); return { cookie: r.headers.get('set-cookie').split(';')[0], 'content-type': 'application/json' }; };
const mk = (H, i) => fetch(B + '/api/bookings', { method: 'POST', headers: H, body: JSON.stringify({ title: 'Збій ' + i, event_format: 'Тренінг', participants: 5, slots: [] }) }).then((r) => r.status, () => 'обрив');
const look = (f) => { const d = new DatabaseSync(f, { readOnly: true }); try { return { цілісність: Object.values(d.prepare('PRAGMA integrity_check').get())[0].slice(0, 80), заявок: d.prepare('SELECT COUNT(*) n FROM bookings').get().n }; } catch (e) { return { помилка: e.message }; } finally { d.close(); } };
let s = await start(); let H = await login();
{ const d = new DatabaseSync(F); d.exec(`VACUUM INTO '${BK}'`); d.close(); } console.log('копія:', look(BK));
const got = []; const jobs = Array.from({ length: 200 }, (_, i) => mk(H, i).then((x) => got.push(x))); await new Promise((r) => setTimeout(r, 250)); await stop(s, 'SIGKILL'); await Promise.all(jobs);
const ok = got.filter((x) => x === 201 || x === 200).length; const d1 = new DatabaseSync(F); const n1 = d1.prepare("SELECT COUNT(*) n FROM bookings WHERE title LIKE 'Збій%'").get().n; d1.close();
console.log('збій посеред 200 записів: підтверджено клієнту', ok, '| у базі', n1, '| інші відповіді', [...new Set(got)], look(F));
// відновлення: сервер зупинено, основний файл замінено копією, решту файлів лишено, як каже інструкція
s = await start(); H = await login(); for (let i = 0; i < 60; i++) await mk(H, 'w' + i); await stop(s, 'SIGKILL');
console.log('після зупинки лишився журнал бази:', existsSync(F + '-wal') && statSync(F + '-wal').size, 'байтів');
copyFileSync(BK, F); s = await start(); console.log('А. копія поверх, старий журнал поруч: сервер', s.dead ? 'НЕ ЗАПУСТИВСЯ' : 'працює'); await stop(s, 'SIGKILL'); console.log('   ', look(F), s.dead ? s.log().slice(-300) : '');
for (const x of [F + '-wal', F + '-shm']) rmSync(x, { force: true }); copyFileSync(BK, F); s = await start(); console.log('Б. старий журнал прибрано: сервер', s.dead ? 'НЕ ЗАПУСТИВСЯ' : 'працює'); await stop(s, 'SIGKILL'); console.log('   ', look(F));
