import { chromium, loginAs } from './pw.mjs';
const [persona, path, js] = [process.argv[2], process.argv[3], process.argv[4]];
const vp = process.argv[5] === 'm' ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 768 } };
const b = await chromium.launch(); const ctx = await b.newContext({ ...vp, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
await loginAs(ctx, 8801, persona); const p = await ctx.newPage();
await p.goto('http://localhost:8801/booking' + path); await p.waitForTimeout(3000); console.log(p.url());
console.log(JSON.stringify(await p.evaluate(js), null, 1));
await b.close();
