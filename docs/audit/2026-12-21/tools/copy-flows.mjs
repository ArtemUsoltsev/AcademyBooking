// ux-copy: сценарії, що породжують тексти: запит на зміну, картка з історією, лист, чернетка, помилки сервера.
import { chromium, loginAs } from './pw.mjs';
import { writeFileSync } from 'node:fs';
const PORT = 8805, BASE = `http://localhost:${PORT}/booking`, API = BASE + '/api';
const OUT = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots';
const TXT = 'C:/Users/user/AppData/Local/Temp/claude/s/606816221485/scratchpad/copy';
const b = await chromium.launch();
const log = [];
// 1. HR: запит на зміну підтвердженого бронювання
const hr = await b.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Europe/Kyiv' });
await loginAs(hr, PORT, 'u-hr-energo');
const list = await (await hr.request.get(API + '/bookings?tab=upcoming&limit=50')).json();
const conf = list.items.find((x) => x.status === 'confirmed' && x.can_manage !== false);
log.push('confirmed: ' + conf?.id + ' ' + conf?.title);
let r = await hr.request.post(`${API}/bookings/${conf.id}/change-requests`, { data: { changes: { participants: conf.participants + 2, notes: 'тест' }, reason: 'Більше людей' } });
log.push('change-request: ' + r.status() + ' ' + (await r.text()).slice(0, 300));
// помилки: подати другий запит; скасувати без причини; змінити поле, що потребує запиту
r = await hr.request.post(`${API}/bookings/${conf.id}/change-requests`, { data: { changes: { participants: 5 } } });
log.push('second change: ' + r.status() + ' ' + (await r.text()).slice(0, 300));
r = await hr.request.patch(`${API}/bookings/${conf.id}`, { data: { participants: 3 } });
log.push('patch confirmed: ' + r.status() + ' ' + (await r.text()).slice(0, 300));
// чернетка: створити і подивитися діалог видалення
const p = await hr.newPage();
await p.goto(BASE + '/bookings?tab=drafts'); await p.waitForTimeout(1500);
const d = p.locator('a[href*="/bookings/"]').first();
if (await d.count()) {
  await d.click(); await p.waitForTimeout(1500);
  const del = p.getByRole('button', { name: 'Видалити чернетку' });
  if (await del.count()) { await del.click(); await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/copy-draft-delete.png` }); log.push('draft dialog: ' + (await p.locator('dialog').innerText())); }
  else log.push('no draft delete btn: ' + (await p.locator('main').innerText()).slice(0, 400));
} else log.push('no drafts');
// картка підтвердженого бронювання очима HR
await p.goto(`${BASE}/bookings/${conf.id}`); await p.waitForTimeout(1800);
writeFileSync(`${TXT}/hr-card.txt`, await p.locator('main').innerText());
await p.screenshot({ path: `${OUT}/copy-hr-card.png`, fullPage: true });
await p.getByRole('button', { name: 'Скасувати' }).first().click().catch(() => {});
await p.waitForTimeout(500);
if (await p.locator('dialog[open]').count()) { log.push('cancel dialog: ' + (await p.locator('dialog[open]').innerText())); await p.locator('dialog[open]').getByRole('button', { name: 'Скасувати бронювання' }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/copy-cancel-dialog.png` }); }
await hr.close();
// 2. Адміністратор: картка з запитом на зміну, журнал, лист у скриньці
const ad = await b.newContext({ viewport: { width: 1366, height: 768 }, timezoneId: 'Europe/Kyiv' });
await loginAs(ad, PORT, 'u-admin');
const q = await ad.newPage();
await q.goto(`${BASE}/bookings/${conf.id}`); await q.waitForTimeout(1800);
writeFileSync(`${TXT}/admin-card-change.txt`, await q.locator('main').innerText());
await q.screenshot({ path: `${OUT}/copy-admin-card-change.png`, fullPage: true });
// Погодити зміну
await q.getByRole('button', { name: 'Погодити зміну' }).click().catch(() => {}); await q.waitForTimeout(1500);
writeFileSync(`${TXT}/admin-card-change-after.txt`, await q.locator('main').innerText());
// картка з першої заявки черги
await q.goto(`${BASE}/today`); await q.waitForTimeout(1500);
const first = q.locator('main a[href*="/bookings/"]').first(); await first.click(); await q.waitForTimeout(1800);
writeFileSync(`${TXT}/admin-card-queue.txt`, await q.locator('main').innerText());
await q.screenshot({ path: `${OUT}/copy-admin-card-queue.png`, fullPage: true });
// журнал: зміна налаштувань і стану техніки
const eq = await (await ad.request.get(API + '/equipment')).json().catch(() => null);
log.push('equipment api: ' + JSON.stringify(eq)?.slice(0, 200));
await q.goto(`${BASE}/settings?tab=audit`); await q.waitForTimeout(1500);
writeFileSync(`${TXT}/admin-audit-after.txt`, await q.locator('main').innerText());
// лист
await q.goto(`${BASE}/mailbox`); await q.waitForTimeout(1500);
await q.locator('.mailbox__list button, .mailbox__list a').first().click().catch(() => {}); await q.waitForTimeout(1000);
writeFileSync(`${TXT}/admin-mail-1.txt`, await q.locator('main').innerText());
await q.screenshot({ path: `${OUT}/copy-mailbox.png`, fullPage: false });
// табло
const rooms = await (await ad.request.get(API + '/rooms')).json();
log.push('rooms: ' + rooms.map((x) => `${x.code}:${x.name}`).join(', '));
const disp = await b.newPage({ viewport: { width: 1280, height: 800 } });
await disp.goto(`${BASE}/display/${rooms[0].code}`); await disp.waitForTimeout(1800);
writeFileSync(`${TXT}/display.txt`, await disp.locator('body').innerText());
await disp.screenshot({ path: `${OUT}/copy-display.png` });
await disp.getByRole('button', { name: 'Повідомити про несправність' }).click(); await disp.waitForTimeout(500);
writeFileSync(`${TXT}/display-report.txt`, await disp.locator('body').innerText());
await ad.close();
writeFileSync(`${TXT}/flows-log.txt`, log.join('\n\n'));
await b.close();
console.log(log.join('\n\n'));
