// Запуск прототипного сервера. Налаштування — змінні середовища (на сервері — .env поза репозиторієм):
//   PORT, BASE_PATH (/booking), PUBLIC_URL, DB_PATH, BACKUP_DIR, WEB_DIR, PEOPLE_FILE,
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM, MAIL_REPLY_TO, MAIL_DAILY_LIMIT, NODE_ENV
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { createApp, missingHandlers } from './app.ts';
import { Db } from './db/db.ts';
import { tick } from './domain/jobs.ts';
import { collectPastContacts, dropDietaryNotes } from './domain/privacy.ts';
import { importPeople, initStand, isEmpty } from './demo/stand.ts';
import { mailConfigFromEnv, mailTrouble, processMailQueue, smtpSender } from './mail/queue.ts';

const env = process.env;
const port = Number(env.PORT ?? 8787);
const basePath = env.BASE_PATH ?? '/booking';
const dbPath = resolve(env.DB_PATH ?? 'data/academybooking.sqlite');
const production = env.NODE_ENV === 'production';
mkdirSync(dirname(dbPath), { recursive: true });

const missing = missingHandlers();
if (missing.length) console.warn('Операції контракту без обробника:', missing.join(', '));

const db = new Db(dbPath);
if (isEmpty(db)) {
  console.log('Порожня база — заповнюю довідники й демо-дані…');
  console.log(initStand(db));
  if (env.PEOPLE_FILE) console.log('Учасників імпортовано:', importPeople(db, env.PEOPLE_FILE).length);
}

db.tx(() => {
  collectPastContacts(db);
  dropDietaryNotes(db);
});

// Стан для перевірки ззовні (healthz): лише назва того, що не працює, без подробиць
let rulesFailed = false;
let lastRun = Date.now();
function problems() {
  const out: string[] = [];
  if (rulesFailed || Date.now() - lastRun > 5 * 60_000) out.push('jobs');
  if (mailTrouble(db)) out.push('mail');
  if (production && !freshBackup(backupDir, 3)) out.push('backup');
  return out;
}

const backupDir = resolve(env.BACKUP_DIR ?? 'data/backups');
const started = Date.now();
/** Чи є погодинна копія, не старша за стільки годин. Перші години після запуску чекаємо: на новому сервері копій ще немає. */
function freshBackup(dir: string, hours: number) {
  const since = Date.now() - hours * 3600_000;
  if (started > since) return true;
  try {
    return readdirSync(dir).some((f) => /^booking-2.*\.sqlite$/.test(f) && statSync(join(dir, f)).mtimeMs > since);
  } catch {
    return false;
  }
}

const mail = mailConfigFromEnv(env);
const sender = smtpSender(mail);
const app = createApp(db, {
  basePath, publicUrl: mail.publicUrl, backupDir,
  secureCookie: mail.publicUrl.startsWith('https://'), guestStandAdmin: !production, mail, sender,
}, env.WEB_DIR ? resolve(env.WEB_DIR) : resolve('../web/dist'), problems);

// Фонові правила щохвилини: відправка запитів службам, ескалації, резерви, проведені заходи, черга листів
let busy = false;
const timer = setInterval(async () => {
  if (busy) return;
  busy = true;
  try {
    rulesFailed = tick(db).failed > 0;
    // пробний запис: на повному диску читання ще працює, а заявки вже не зберігаються
    db.run(`INSERT INTO meta(key, value) VALUES ('last_tick', $n) ON CONFLICT(key) DO UPDATE SET value = $n`, { n: new Date().toISOString() });
  } catch (e) {
    rulesFailed = true;
    console.error('Фонові правила:', e);
  }
  try {
    await processMailQueue(db, sender, mail);
  } catch (e) {
    console.error('Черга листів:', e);
  } finally {
    lastRun = Date.now();
    busy = false;
  }
}, 60_000);

const server = serve({ fetch: app.fetch, port }, () => console.log(`AcademyBooking API: http://localhost:${port}${basePath}/api (SMTP ${sender ? 'налаштовано' : 'не налаштовано — листи лише в «Скриньці демо»'})`));

// Зупинка контейнера: базу закриваємо самі, щоб журнал -wal влився в основний файл, а не лишився поруч зі старими даними
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  let closed = false;
  const done = async () => {
    if (closed) return;
    closed = true;
    // лист, що саме відправляється, дочекатися: інакше після запуску він піде вдруге
    for (let i = 0; i < 30 && busy; i++) await new Promise((r) => setTimeout(r, 100));
    try { db.close(); } catch (e) { console.error('Закриття бази:', e); }
    process.exit(0);
  };
  server.close(done);
  setTimeout(done, 5000).unref(); // хтось тримає з'єднання відкритим — довше не чекаємо
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
