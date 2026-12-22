// ux-heuristics: адміністратор — черга, погодження, конфлікт, розміщення дня, кейтеринг постачальнику
import { chromium, loginAs } from './pw.mjs';
const P = 8801, B = `http://localhost:${P}/booking`, S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
await loginAs(ctx, P, 'u-admin');
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e)));
let n = 0;
const shot = async (tag, full = false) => { const f = `ux-admin-${String(++n).padStart(2, '0')}-${tag}.png`; await p.screenshot({ path: S + f, fullPage: full }); console.log('SHOT', f); };
const txt = async (label, loc = 'main, .page', max = 1800) => console.log(`\n--- ${label} (${p.url()})\n` + (await p.locator(loc).first().innerText()).slice(0, max));
// 1. Черга: погодити першу заявку «На погодженні» без блоку
await p.goto(B + '/today'); await p.waitForTimeout(1500);
await shot('today-viewport');
await p.getByRole('button', { name: /На погодженні/ }).click(); await p.waitForTimeout(600);
await shot('today-filter-pending');
const items = p.locator('.qitem');
console.log('queue items (pending filter):', await items.count());
const firstEnabled = p.locator('.qitem').filter({ has: p.locator('button:not([disabled])', { hasText: 'Погодити' }) }).first();
const title1 = await firstEnabled.locator('.bline__title a').innerText();
console.log('approving', title1);
await firstEnabled.getByRole('button', { name: 'Погодити' }).click(); await p.waitForTimeout(1500);
await shot('today-after-approve');
const still = await p.locator('.qitem', { hasText: title1 }).count();
console.log('still in queue after approve:', still);
if (still) await txt('qitem after approve', `.qitem:has-text("${title1}")`, 1000);
// 2. Відкрити заявку з конфліктом AB-2026-0637
await p.goto(B + '/bookings?q=AB-2026-0637'); await p.waitForTimeout(1200);
await p.goto(B + '/bookings'); await p.waitForTimeout(1000);
await p.getByLabel('Пошук').fill('Конфлікт тест'); await p.getByRole('button', { name: 'Знайти' }).click(); await p.waitForTimeout(1200);
await shot('bookings-search');
await p.getByRole('link', { name: 'Тренінг «Конфлікт тест»' }).first().click(); await p.waitForTimeout(1500);
await shot('card-conflict', true); await txt('card conflict');
// 3. Розміщення дня
await p.goto(B + '/placement?date=2026-12-24'); await p.waitForTimeout(2000);
await shot('placement', true); await txt('placement', 'main, .page', 2500);
const applyBtn = p.getByRole('button', { name: /Перенести вибрані/ });
if (await applyBtn.count()) { await applyBtn.click(); await p.waitForTimeout(2500); await shot('placement-applied'); await txt('placement after apply', 'main, .page', 1500); }
// 4. Черга після розміщення — чи легко погодити розміщені
await p.goto(B + '/today'); await p.waitForTimeout(1500);
await txt('today after placement', '.lines', 2500);
if (errs.length) console.log('ERRORS', errs);
await b.close();
