// Збільшена база для вимірів: генератор демо-даних запускається кілька разів з «тепер», зсунутим у минуле на 2 місяці,
// тож виходить та сама щільність заходів (як на стенді), але за 1 рік і за 3 роки роботи.
// Запуск (з кореня репозиторію): node --no-warnings docs/audit/2026-12-23-fable/tools/deploy-scale.mjs <тека data> <проходів=18>
import { rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DateTime } from 'luxon';
import { Db } from '../../../../server/src/db/db.ts';
import { initStand } from '../../../../server/src/demo/stand.ts';
import { generateDemoData } from '../../../../server/src/demo/generate.ts';
import { tick } from '../../../../server/src/domain/jobs.ts';
import { clock } from '../../../../server/src/domain/time.ts';

const dir = resolve(process.argv[2]);
const passes = Number(process.argv[3] ?? 18);
const work = join(dir, 'deploy-big.sqlite');
for (const s of ['', '-wal', '-shm']) if (existsSync(work + s)) rmSync(work + s);
const db = new Db(work);
const count = () => db.get('SELECT (SELECT COUNT(*) FROM bookings) b, (SELECT COUNT(*) FROM booking_slots) s, (SELECT COUNT(*) FROM audit) a, (SELECT COUNT(*) FROM notifications) n, (SELECT COUNT(*) FROM booking_events) e, (SELECT COUNT(*) FROM service_requests) r');
const snap = (name) => { const f = join(dir, name); if (existsSync(f)) rmSync(f); const t = performance.now(); db.raw.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`); console.log(`знімок ${name}: VACUUM INTO ${(performance.now() - t).toFixed(0)} мс`, JSON.stringify(count())); };

let t0 = performance.now();
console.log('прохід 0 (тепер):', JSON.stringify(initStand(db)), `${((performance.now() - t0) / 1000).toFixed(1)} с`);
let start = DateTime.now().setZone('Europe/Kyiv').minus({ months: 1 }).startOf('month');
for (let k = 1; k < passes; k++) {
  const now = start.minus({ days: 22 }).set({ hour: 12 });
  t0 = performance.now();
  const res = db.tx(() => generateDemoData(db, { seed: 20261221 + k, now: now.toUTC().toISO() }));
  clock.set(null);
  console.log(`прохід ${k} (тепер = ${now.toISODate()}):`, JSON.stringify(res), `${((performance.now() - t0) / 1000).toFixed(1)} с`, JSON.stringify(count()));
  start = now.minus({ months: 1 }).startOf('month');
  if (k === 5) snap('deploy-scale-1y-raw.sqlite');
}
snap('deploy-scale-3y-raw.sqlite');
// перший справжній тік після «простою»: усе прострочене за три роки одразу
t0 = performance.now();
const out = tick(db);
console.log('тік на зсунутих у минуле даних:', JSON.stringify(out), `${(performance.now() - t0).toFixed(0)} мс`, JSON.stringify(count()));
snap('deploy-scale-3y.sqlite');
db.close();
