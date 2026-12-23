// Перевірка копії бази: цілісність, режим журналу, лічильники, що лишається поруч після читання.
// Запуск: node --no-warnings deploy-checkcopy.mjs <файл копії> [rw]
import { readdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const f = process.argv[2];
const rw = process.argv[3] === 'rw';
const near = () => readdirSync(dirname(f)).filter((x) => x.startsWith(basename(f))).map((x) => `${x} ${statSync(join(dirname(f), x)).size}`);
console.log('до:', near());
const c = new DatabaseSync(f, rw ? {} : { readOnly: true });
const one = (sql) => Object.values(c.prepare(sql).get())[0];
console.log({
  integrity: one('PRAGMA integrity_check'), fk_errors: c.prepare('PRAGMA foreign_key_check').all().length, journal_mode: one('PRAGMA journal_mode'),
  page_count: one('PRAGMA page_count'), freelist: one('PRAGMA freelist_count'),
  bookings: one('SELECT COUNT(*) FROM bookings'), slots: one('SELECT COUNT(*) FROM booking_slots'), events: one('SELECT COUNT(*) FROM booking_events'),
  audit: one('SELECT COUNT(*) FROM audit'), notifications: one('SELECT COUNT(*) FROM notifications'), service_requests: one('SELECT COUNT(*) FROM service_requests'),
  sessions: one('SELECT COUNT(*) FROM sessions'), access_links: one('SELECT COUNT(*) FROM access_links'), users: one('SELECT COUNT(*) FROM users'),
  queued_mail: one("SELECT COUNT(*) FROM notifications WHERE mail_status = 'queued'"),
});
console.log('під час читання:', near());
c.close();
console.log('після закриття:', near());
