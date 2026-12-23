// Чи зависає вкладка після року 12027 і «Далі»: пульс сторінки + стек через CDP
import { chromium, loginAs } from './pw.mjs'; const U = 'http://localhost:8821/booking';
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' }); await loginAs(ctx, 8821, 'u-hr-trading'); const p = await ctx.newPage(); p.setDefaultTimeout(6000);
p.on('crash', () => console.log('ВКЛАДКА ВПАЛА'));
await p.goto(U + '/new', { waitUntil: 'networkidle' }); await p.getByLabel('Назва заходу').fill('Рік'); await p.getByLabel('Формат').selectOption({ index: 1 }); await p.getByLabel('Кількість учасників').fill('12'); await p.locator('.wizard-foot .ab-btn--primary').click(); await p.waitForTimeout(700);
await p.locator('input[type=date]').first().fill('12027-02-20'); await p.waitForTimeout(1500); await p.getByRole('button', { name: /^(Все одно обрати|Обрати)/ }).first().click(); await p.waitForTimeout(500);
const cdp = await ctx.newCDPSession(p); await cdp.send('Debugger.enable'); const stack = new Promise((r) => cdp.once('Debugger.paused', (e) => r(e.callFrames.slice(0, 5).map((f) => `${f.functionName || '(анонім)'} ${f.url.split('/').pop()}:${f.location.lineNumber}:${f.location.columnNumber}`))));
p.locator('.wizard-foot .ab-btn--primary').click().catch(() => {}); await new Promise((r) => setTimeout(r, 4000));
const alive = await Promise.race([p.evaluate(() => document.querySelector('main')?.innerText.slice(0, 80) ?? 'main немає').then((x) => 'жива: ' + x), new Promise((r) => setTimeout(() => r('НЕ ВІДПОВІДАЄ 4 с'), 4000))]); console.log(alive.replace(/\n/g, ' / '));
if (!alive.startsWith('жива')) { await cdp.send('Debugger.pause').catch(() => {}); console.log(await Promise.race([stack, new Promise((r) => setTimeout(() => r('стек не отримано'), 5000))])); }
setTimeout(() => process.exit(0), 3000); await b.close();
