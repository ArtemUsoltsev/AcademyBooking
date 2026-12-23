// Номер заявки після 9999-ї за рік (bookings.ts nextNumber): чи створюється наступна заявка. База — копія.
// Запуск з кореня: node --no-warnings docs/audit/2026-12-23-fable/tools/deploy-number.mjs <копія.sqlite>
import { copyFileSync, existsSync, rmSync } from 'node:fs';
import { Db } from '../../../../server/src/db/db.ts';
import { buildActor } from '../../../../server/src/domain/access.ts';
import { createBooking } from '../../../../server/src/domain/bookings.ts';
const work = process.argv[2].replace(/\.sqlite$/, '') + '-number.sqlite';
for (const s of ['', '-wal', '-shm']) if (existsSync(work + s)) rmSync(work + s);
copyFileSync(process.argv[2], work);
const db = new Db(work);
const y = new Date().getFullYear();
const a = buildActor(db, 'u-admin', 'admin');
const input = { title: 'Перевірка номера', event_kind: 'internal', event_format: 'Нарада', company_id: 'co-academy', participants: 5, slots: [] };
const two = db.all('SELECT id FROM bookings LIMIT 1');
db.run(`UPDATE bookings SET number = $n WHERE id = $id`, { n: `AB-${y}-9999`, id: two[0].id });
for (let i = 1; i <= 3; i++) {
  try { const id = createBooking(db, a, input); console.log(`спроба ${i}: створено`, db.get('SELECT number FROM bookings WHERE id = $id', { id }).number); }
  catch (e) { console.log(`спроба ${i}: помилка —`, e.message); }
}
db.close();
for (const s of ['', '-wal', '-shm']) if (existsSync(work + s)) rmSync(work + s);
