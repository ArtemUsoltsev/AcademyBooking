// ux-heuristics: ширина сторінки майстра заявки на телефоні по кроках
import { chromium, loginAs } from './pw.mjs';
const B = 'http://localhost:8801/booking', S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
await loginAs(ctx, 8801, 'u-hr-energo'); const p = await ctx.newPage();
const m = (s) => p.evaluate((s) => ({ step: s, iw: innerWidth, sw: document.documentElement.scrollWidth, foot: [...document.querySelectorAll('.wizard-foot > *')].map(e => `${e.innerText || e.className}:${Math.round(e.getBoundingClientRect().width)}`) }), s);
await p.goto(B + '/new'); await p.waitForTimeout(1500); console.log(JSON.stringify(await m(1)));
await p.getByLabel('Назва заходу').fill('Тест телефон'); await p.getByLabel('Формат').selectOption({ index: 1 });
await p.evaluate(() => [...document.querySelectorAll('.wizard-foot button')].pop().click()); await p.waitForTimeout(1500); console.log(JSON.stringify(await m(2)));
await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.innerText === 'Обрати').click()); await p.waitForTimeout(800);
await p.evaluate(() => [...document.querySelectorAll('.wizard-foot button')].pop().click()); await p.waitForTimeout(1500); console.log(JSON.stringify(await m(3)));
await p.screenshot({ path: S + 'ux-mobile-step3.png' });
await p.evaluate(() => [...document.querySelectorAll('.wizard-foot button')].pop().click()); await p.waitForTimeout(1500); console.log(JSON.stringify(await m(4)));
await p.screenshot({ path: S + 'ux-mobile-step4.png' });
await b.close();
