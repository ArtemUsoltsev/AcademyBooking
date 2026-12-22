// ux-heuristics: чи перекривають картки залів липку панель «Далі» на телефоні
import { chromium, loginAs } from './pw.mjs';
const B = 'http://localhost:8801/booking', S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
await loginAs(ctx, 8801, 'u-hr-energo'); const p = await ctx.newPage();
await p.goto(B + '/new'); await p.waitForTimeout(1500);
await p.getByLabel('Назва заходу').fill('Тест телефон'); await p.getByLabel('Формат').selectOption({ index: 1 });
await p.getByRole('button', { name: /^Далі/ }).click(); await p.waitForTimeout(1500);
for (const y of [600, 99999]) {
  await p.evaluate((y) => window.scrollTo(0, y), y); await p.waitForTimeout(400);
  const r = await p.evaluate(() => { const btn = [...document.querySelectorAll('.wizard-foot button')].pop(); const bb = btn.getBoundingClientRect(); const el = document.elementFromPoint(bb.x + bb.width / 2, bb.y + bb.height / 2); const foot = document.querySelector('.wizard-foot'); return { btn: btn.innerText, top: Math.round(bb.top), hit: el === btn || btn.contains(el), hitEl: el && (el.className || el.tagName), footPos: getComputedStyle(foot).position, footZ: getComputedStyle(foot).zIndex, iw: innerWidth, ih: innerHeight, sw: document.documentElement.scrollWidth, wide: [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > 380).slice(0,4).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right)) }; });
  console.log(y, JSON.stringify(r));
  await p.screenshot({ path: S + `ux-mobile-foot-${y}.png` });
}
await b.close();
