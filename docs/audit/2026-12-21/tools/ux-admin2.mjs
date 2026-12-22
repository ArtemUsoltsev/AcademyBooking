// ux-heuristics: адміністратор — кейтеринг постачальнику, календар і фільтри, налаштування
import { chromium, loginAs } from './pw.mjs';
const P = 8801, B = `http://localhost:${P}/booking`, S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
await loginAs(ctx, P, 'u-admin');
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e)));
let n = 20;
const shot = async (tag, full = false) => { const f = `ux-admin-${String(++n).padStart(2, '0')}-${tag}.png`; await p.screenshot({ path: S + f, fullPage: full }); console.log('SHOT', f); };
const txt = async (label, loc = 'main, .page', max = 1800) => console.log(`\n--- ${label} (${p.url()})\n` + (await p.locator(loc).first().innerText()).slice(0, max));
if (process.argv[2] !== 'nocat') {
// кейтеринг: знайти запит кейтерингу в стані planned
const tasks = await (await ctx.request.get(`${B}/api/tasks?status=planned,sent&service_code=catering`)).json();
console.log('catering tasks', tasks.length, tasks.slice(0, 3).map(t => [t.status, t.booking_number, t.channel]));
const t = tasks.find(x => x.status === 'planned' && !x.channel) ?? tasks[0];
await p.goto(`${B}/bookings/${t.booking_id}`); await p.waitForTimeout(1500);
await shot('card-catering', true);
const row = p.locator('.svc-row', { hasText: 'Кейтеринг' }).first();
await txt('svc row', '.svc-row:has-text("Кейтеринг")', 800);
await row.getByRole('button', { name: /Як замовити|Замовити інакше/ }).click(); await p.waitForTimeout(800);
await shot('order-open');
const sel = row.locator('select').first();
const opts = await sel.locator('option').allInnerTexts(); console.log('suppliers', opts);
await sel.selectOption({ index: 1 }); await p.waitForTimeout(300);
await row.getByRole('button', { name: 'Переглянути лист' }).click(); await p.waitForTimeout(1200);
await shot('order-preview', true); await txt('order preview', '.order', 1500);
await row.getByRole('button', { name: 'Надіслати замовлення' }).click(); await p.waitForTimeout(1500);
await shot('order-sent'); await txt('after order', '.svc-row:has-text("Кейтеринг")', 900);
}
// календар
await p.goto(`${B}/calendar?date=2026-12-24`); await p.waitForTimeout(1500);
await shot('calendar-day');
await p.getByRole('button', { name: 'Тиждень' }).click(); await p.waitForTimeout(1500);
await shot('calendar-week'); 
await p.getByLabel('Бізнес або клієнт').selectOption({ label: 'Мережі' }); await p.waitForTimeout(1200);
await shot('calendar-week-filter-grids');
await txt('calendar filtered', 'main, .page', 1200);
await p.getByRole('button', { name: 'День', exact: true }).click(); await p.waitForTimeout(800);
// клік по порожньому місцю
await shot('calendar-day-filtered', true);
// налаштування: вкладки
await p.goto(`${B}/settings`); await p.waitForTimeout(1200);
for (const tab of ['Заступник', 'Видимість і строки', 'Каталог послуг', 'Клієнти', 'Постачальники', 'Журнал дій']) {
  await p.getByRole('tab', { name: tab }).or(p.getByRole('button', { name: tab })).first().click(); await p.waitForTimeout(1000);
  await shot('settings-' + tab.replace(/\s+/g, '-'), true);
  await txt('settings ' + tab, 'main, .page', 1500);
}
if (errs.length) console.log('ERRORS', errs);
await b.close();
