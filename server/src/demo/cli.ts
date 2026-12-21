// Команди стенду з консолі сервера:
//   node src/demo/cli.ts init                 — порожня база → довідники + демо-дані
//   node src/demo/cli.ts reset <regenerate|keep_participants|full>
//   node src/demo/cli.ts import-people <file> — учасники з people.json (файл лише на сервері)
//   node src/demo/cli.ts invite <email>       — нове особисте посилання учасника (виводиться в консоль)
import { Db } from '../db/db.ts';
import { importPeople, initStand, inviteParticipant, isEmpty, resetStand, type ResetMode } from './stand.ts';

const dbPath = process.env.DB_PATH ?? 'data/academybooking.sqlite';
const backupDir = process.env.BACKUP_DIR ?? 'data/backups';
const publicUrl = process.env.PUBLIC_URL ?? 'http://localhost:8787/booking';
const [cmd, arg] = process.argv.slice(2);
const db = new Db(dbPath);

if (cmd === 'init') {
  if (!isEmpty(db)) console.log('База вже заповнена. Для перезаповнення: reset regenerate');
  else console.log('Готово:', initStand(db));
} else if (cmd === 'reset' && ['regenerate', 'keep_participants', 'full'].includes(arg)) {
  console.log('Готово:', resetStand(db, arg as ResetMode, backupDir));
} else if (cmd === 'import-people' && arg) {
  console.log('Учасників імпортовано:', importPeople(db, arg).length);
} else if (cmd === 'invite' && arg) {
  const u = db.get<{ id: string }>(`SELECT id FROM users WHERE lower(email) = lower($e) AND kind = 'participant'`, { e: arg });
  if (!u) console.log('Учасника з такою адресою немає');
  else console.log(inviteParticipant(db, u.id, publicUrl, false).url);
} else {
  console.log('Команди: init | reset <regenerate|keep_participants|full> | import-people <file> | invite <email>');
}
db.close();
