// Відтворення логіки копій і відновлення на власних файлах (без сервера й без скриптів deploy/):
//  1) коректне закриття бази — чи зникає -wal;  2) аварія (kill -9) — -wal лишається;
//  3) «наївне» відновлення: копія поверх файлу бази зі старим -wal;  4) відновлення за схемою restore.sh (прибрати базу, -wal і -shm);
//  5) VACUUM INTO у файл, що вже є (друга копія тієї ж хвилини);  6) VACUUM INTO з іншого процесу під час довгої транзакції запису.
// Запуск з кореня: node --no-warnings docs/audit/2026-12-23-fable/tools/deploy-waltest.mjs <копія-джерело.sqlite> <робоча тека>
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../../../../server/src/db/db.ts';

const src = resolve(process.argv[2]);
const dir = resolve(process.argv[3]);
const role = process.argv[4];
const ls = (d = dir) => readdirSync(d).map((f) => `${f}:${statSync(join(d, f)).size}`).join('  ');
const check = (f) => { const c = new DatabaseSync(f); try { return { integrity: c.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check).join(' | ').slice(0, 300), bookings: c.prepare('SELECT COUNT(*) n FROM bookings').get().n, audit: c.prepare('SELECT COUNT(*) n FROM audit').get().n, marker: c.prepare("SELECT value FROM meta WHERE key = 'audit_marker'").get()?.value ?? null }; } catch (e) { return { error: e.message }; } finally { c.close(); } };

if (role === 'crash') {
  // дочірній процес: пише в базу й гине без закриття
  const db = new Db(join(dir, 'live.sqlite'));
  db.raw.exec('PRAGMA wal_autocheckpoint = 0');
  db.tx(() => {
    db.run(`INSERT INTO meta(key, value) VALUES ('audit_marker', 'після копії') ON CONFLICT(key) DO UPDATE SET value = 'після копії'`);
    db.run('DELETE FROM audit WHERE id % 2 = 0');
    db.run(`UPDATE bookings SET title = title || ' (змінено)'`);
    db.run(`DELETE FROM bookings WHERE id IN (SELECT id FROM bookings ORDER BY id LIMIT 100)`);
  });
  process.kill(process.pid, 'SIGKILL');
}
if (role === 'writer') {
  const db = new Db(join(dir, 'live.sqlite'));
  db.raw.exec('BEGIN IMMEDIATE');
  db.run(`UPDATE bookings SET title = title || ' (транзакція)'`);
  console.log('writer: транзакція відкрита'); // сигнал батькові
  await new Promise((r) => setTimeout(r, 4000));
  db.raw.exec('COMMIT');
  db.close();
  process.exit(0);
}

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const live = join(dir, 'live.sqlite');

console.log('== 1. коректне закриття');
copyFileSync(src, live);
let db = new Db(live);
db.run(`INSERT INTO meta(key, value) VALUES ('audit_marker', 'до копії') ON CONFLICT(key) DO UPDATE SET value = 'до копії'`);
console.log('відкрита:', ls());
db.close();
console.log('закрита :', ls());

console.log('== копія «до» (VACUUM INTO, як backup.sh)');
const backup = join(dir, 'backup.sqlite');
db = new Db(live); db.raw.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`); db.close();
console.log('копія:', JSON.stringify(check(backup)));

console.log('== 2. аварія після змін (kill -9 без закриття)');
const r = spawnSync(process.execPath, ['--no-warnings', process.argv[1], src, dir, 'crash']);
console.log('дочірній процес: signal =', r.signal, 'status =', r.status, '| файли:', ls());

console.log('== 3. наївне відновлення: cp копії поверх файлу бази, -wal лишився');
const naive = join(dir, 'naive'); mkdirSync(naive);
for (const s of ['', '-wal', '-shm']) if (existsSync(live + s)) copyFileSync(live + s, join(naive, 'live.sqlite' + s));
copyFileSync(backup, join(naive, 'live.sqlite'));
console.log('файли:', ls(naive));
console.log('результат:', JSON.stringify(check(join(naive, 'live.sqlite'))), '(очікувалось: marker «до копії», bookings і audit як у копії)');

console.log('== 4. за схемою restore.sh: базу, -wal і -shm перенести, поставити копію');
const good = join(dir, 'good'); mkdirSync(good); mkdirSync(join(good, 'keep'));
for (const s of ['', '-wal', '-shm']) if (existsSync(live + s)) copyFileSync(live + s, join(good, 'live.sqlite' + s));
for (const s of ['', '-wal', '-shm']) if (existsSync(join(good, 'live.sqlite' + s))) renameSync(join(good, 'live.sqlite' + s), join(good, 'keep', 'live.sqlite' + s));
copyFileSync(backup, join(good, 'live.sqlite'));
console.log('результат:', JSON.stringify(check(join(good, 'live.sqlite'))));
const viaApp = new Db(join(good, 'live.sqlite')); console.log('через Db (схема + міграції + WAL):', JSON.stringify(viaApp.get('SELECT COUNT(*) n FROM bookings')), viaApp.raw.prepare('PRAGMA journal_mode').get()); viaApp.close();
console.log('відкладена база з журналом читається:', JSON.stringify(check(join(good, 'keep', 'live.sqlite'))));

console.log('== 5. VACUUM INTO у файл, який уже існує');
db = new Db(join(good, 'live.sqlite'));
try { db.raw.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`); console.log('несподівано вдалося'); } catch (e) { console.log('помилка:', e.message, '| наявна копія ціла:', JSON.stringify(check(backup).integrity)); }
db.close();

console.log('== 6. VACUUM INTO з іншого процесу під час довгої транзакції запису');
for (const s of ['-wal', '-shm']) if (existsSync(live + s)) rmSync(live + s);
copyFileSync(backup, live);
const w = spawn(process.execPath, ['--no-warnings', process.argv[1], src, dir, 'writer'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res) => w.stdout.once('data', res));
const t0 = performance.now();
const during = join(dir, 'during.sqlite');
const c = new DatabaseSync(live);
try { c.exec(`VACUUM INTO '${during.replace(/'/g, "''")}'`); console.log(`копія під час запису: ${(performance.now() - t0).toFixed(0)} мс`, JSON.stringify(check(during))); } catch (e) { console.log(`помилка через ${(performance.now() - t0).toFixed(0)} мс:`, e.message); }
c.close();
await new Promise((res) => w.once('exit', res));
console.log('після завершення транзакції, змінених назв у базі:', new DatabaseSync(live).prepare(`SELECT COUNT(*) n FROM bookings WHERE title LIKE '%(транзакція)'`).get().n, '| у копії:', new DatabaseSync(during).prepare(`SELECT COUNT(*) n FROM bookings WHERE title LIKE '%(транзакція)'`).get().n);
