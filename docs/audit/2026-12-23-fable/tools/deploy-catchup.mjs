// Що зробить перший фоновий тік після простою сервера в N діб (годинник підмінено, база — копія, листів немає).
// Запуск з кореня: node --no-warnings docs/audit/2026-12-23-fable/tools/deploy-catchup.mjs <копія.sqlite> <діб=4>
import { copyFileSync, rmSync, existsSync } from 'node:fs';
import { Db } from '../../../../server/src/db/db.ts';
import { tick } from '../../../../server/src/domain/jobs.ts';
import { clock } from '../../../../server/src/domain/time.ts';

const src = process.argv[2];
const days = Number(process.argv[3] ?? 4);
const work = src.replace(/\.sqlite$/, '') + '-catchup.sqlite';
for (const s of ['', '-wal', '-shm']) if (existsSync(work + s)) rmSync(work + s);
copyFileSync(src, work);
const db = new Db(work);
// як на стенді з учасниками: справжні листи увімкнено, адміністратор і служба — учасники (вигадані адреси example.com)
db.run(`UPDATE meta SET value = '1' WHERE key = 'real_mail'`);
const t0 = performance.now(); const first = tick(db); const t1 = performance.now() - t0;
console.log('тік «зараз» (нічого не прострочено):', JSON.stringify(first), `${t1.toFixed(0)} мс`);
const before = db.get('SELECT (SELECT COUNT(*) FROM notifications) n, (SELECT COUNT(*) FROM audit) a');
const later = new Date(Date.now() + days * 86400000).toISOString();
clock.set(later);
const t2 = performance.now(); const out = tick(db); const t3 = performance.now() - t2;
const after = db.get('SELECT (SELECT COUNT(*) FROM notifications) n, (SELECT COUNT(*) FROM audit) a');
console.log(`тік після простою ${days} діб:`, JSON.stringify(out), `${t3.toFixed(0)} мс; нових сповіщень ${after.n - before.n}, записів журналу ${after.a - before.a}`);
const stale = db.get(`SELECT COUNT(*) n FROM service_requests r WHERE r.sent_at = $t AND (SELECT MAX(end_at) FROM booking_slots s WHERE s.booking_id = r.booking_id) <= $t`, { t: later });
const staleStart = db.get(`SELECT COUNT(*) n FROM service_requests r WHERE r.sent_at = $t AND (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = r.booking_id) <= $t`, { t: later });
console.log('з надісланих цим тіком запитів службам — до заходів, що вже закінчились:', stale.n, '| що вже почались:', staleStart.n);
console.log('сповіщення цього тіку за шаблонами:', JSON.stringify(db.all(`SELECT template, COUNT(*) n FROM notifications WHERE created_at = $t GROUP BY template`, { t: later })));
clock.set(null);
db.close();
for (const s of ['', '-wal', '-shm']) if (existsSync(work + s)) rmSync(work + s);
