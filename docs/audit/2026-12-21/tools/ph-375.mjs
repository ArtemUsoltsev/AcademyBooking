// 375×812 (розмір з BRIEF), WebKit: горизонтальна прокрутка на основних екранах замовника й виконавця.
import { webkit, loginAs } from './pw.mjs';
import { BASE, PORT, measure } from './ph-lib.mjs';
const b = await webkit.launch();
for (const [persona, paths] of [['u-catering', ['/tasks']], ['u-hr-energo', ['/today', '/bookings', '/new', '/bookings/c575998c-0353-4644-9351-a09a64020e36', '/rooms']]]) {
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  await loginAs(ctx, PORT, persona); const p = await ctx.newPage();
  for (const path of paths) { await p.goto(BASE + path); await p.waitForLoadState('networkidle'); await p.waitForTimeout(500); const m = await measure(p); console.log(persona, path, 'hScroll', m.hScroll, m.overflowing.slice(0, 4).join(' | ')); }
  await ctx.close();
}
await b.close();
