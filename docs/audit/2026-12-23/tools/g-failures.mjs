// G2: пошта недоступна і зайнята база. Запуск: node --no-warnings docs/audit/2026-12-23/tools/g-failures.mjs
import { DatabaseSync } from 'node:sqlite'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const R = new URL('../../../../server/', import.meta.url).href;
const { Db } = await import(R + 'src/db/db.ts'); const { initStand } = await import(R + 'src/demo/stand.ts'); const { createApp } = await import(R + 'src/app.ts');
const { processMailQueue } = await import(R + 'src/mail/queue.ts'); const { clock } = await import(R + 'src/domain/time.ts');
const file = join(mkdtempSync(join(tmpdir(), 'ab-g2-')), 'x.sqlite'); const db = new Db(file); initStand(db);
const cfg = { publicUrl: 'http://x/booking', dailyLimit: 250 };
const real = clock.now; let t = new Date('2027-01-13T09:00:00Z').getTime(); clock.now = () => new Date(t);
db.run("UPDATE notifications SET mail_status = NULL WHERE mail_status = 'queued'");
db.insert('notifications', { id: 'n-g2', user_id: 'u-tech', to_email: 'x@example.com', template: 'service_request_new', subject: 'Перевірка', body_text: 'Рядок', link_path: '/tasks', link_kind: 'provider', button_label: 'Відкрити', mail_status: 'queued', mail_next_at: new Date(t).toISOString(), created_at: new Date(t).toISOString() });
const links = () => db.get("SELECT COUNT(*) n FROM access_links").n; const l0 = links();
const down = async () => { throw new Error('connect ECONNREFUSED'); };
console.log('== пошта недоступна');
for (let i = 0; i < 7; i++) { const r = await processMailQueue(db, down, cfg); const n = db.get("SELECT * FROM notifications WHERE id='n-g2'"); console.log(new Date(t).toISOString().slice(11, 16), 'спроб', n.mail_attempts, n.mail_status, '| наступна', n.mail_next_at?.slice(11, 16) ?? 'немає', '| результат', JSON.stringify(r)); if (!n.mail_next_at) break; t = new Date(n.mail_next_at).getTime(); }
console.log('зайвих посилань лишилося:', links() - l0);
console.log('повідомлень адміністратору про недоставлений лист:', db.get("SELECT COUNT(*) n FROM notifications WHERE created_at >= '2027-01-13' AND id <> 'n-g2'").n);
clock.now = real;
console.log('== база зайнята іншим процесом');
const app = createApp(db, { basePath: '/booking', publicUrl: 'http://x/booking', backupDir: '.', secureCookie: false, guestStandAdmin: false, mail: {}, sender: null }, '.');
const call = async (m, p, b, c) => { const a = performance.now(); const r = await app.request('/booking/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(c ? { cookie: c } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, ms: Math.round(performance.now() - a), c: r.headers.get('set-cookie')?.split(';')[0], b: (await r.text()).slice(0, 160) }; };
const ck = (await call('POST', '/auth/guest', { persona_id: 'u-admin' })).c;
const other = new DatabaseSync(file); other.exec('BEGIN IMMEDIATE'); const e0 = console.error; const logged = []; console.error = (...a) => logged.push(a.map(String).join(' ').split('\n')[0]);
console.log('читання:', JSON.stringify(await call('GET', '/rooms', null, ck)).slice(0, 90)); console.log('запис:', JSON.stringify(await call('POST', '/auth/guest', { persona_id: 'u-tech' })));
other.exec('ROLLBACK'); console.error = e0; console.log('у журналі:', logged); console.log('після звільнення:', (await call('POST', '/auth/guest', { persona_id: 'u-tech' })).s);
other.close(); db.raw.close();
