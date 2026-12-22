// ux-heuristics: виконавець кейтерингу з телефона — приймає, повідомляє проблему, відмічає виконано
import { chromium, loginAs } from './pw.mjs';
const P = 8801, B = `http://localhost:${P}/booking`, S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const persona = process.argv[2] || 'u-catering';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
await loginAs(ctx, P, persona);
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e)));
let n = 0;
const shot = async (tag, full = false) => { const f = `ux-prov-${persona}-${String(++n).padStart(2, '0')}-${tag}.png`; await p.screenshot({ path: S + f, fullPage: full }); console.log('SHOT', f); };
const txt = async (label, loc = 'main, .page', max = 2500) => console.log(`\n--- ${label} (${p.url()})\n` + (await p.locator(loc).first().innerText()).slice(0, max));
await p.goto(B + '/'); await p.waitForTimeout(1800);
await shot('home'); await shot('home-full', true); await txt('home');
// розміри цілей дотику
const small = await p.evaluate(() => [...document.querySelectorAll('button, a, input, select, [role=tab]')].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return { t: (e.innerText || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; }).filter(x => x.h < 44 || x.w < 44));
console.log('targets < 44px:', JSON.stringify(small.slice(0, 30)));
const accept = p.getByRole('button', { name: /^Прийняти/ }).first();
if (await accept.count()) {
  const card = p.locator('.ab-task').filter({ has: accept }).first();
  const ttl = await card.locator('.ab-task__title').innerText();
  await accept.click(); await p.waitForTimeout(1500);
  console.log('accepted', ttl); await shot('after-accept');
  await txt('after accept', 'main, .page', 900);
}
const done = p.getByRole('button', { name: 'Виконано', exact: true }).first();
if (await done.count()) { await done.scrollIntoViewIfNeeded(); await shot('before-done'); await done.click(); await p.waitForTimeout(1500); await shot('after-done'); }
const prob = p.getByRole('button', { name: 'Проблема', exact: true }).first();
if (await prob.count()) { await prob.scrollIntoViewIfNeeded(); await prob.click(); await p.waitForTimeout(500); await shot('problem-form'); await p.getByRole('button', { name: 'Скасувати' }).first().click(); }
// меню
const burger = p.getByRole('button', { name: /Меню|меню/ });
if (await burger.count()) { await burger.first().click(); await p.waitForTimeout(500); await shot('menu'); }
await p.goto(B + '/tasks?view=done'); await p.waitForTimeout(800);
if (errs.length) console.log('ERRORS', errs);
await b.close();
