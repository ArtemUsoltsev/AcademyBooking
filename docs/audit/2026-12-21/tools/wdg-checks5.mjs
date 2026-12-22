// web-design-guidelines: додаткові знімки (:8803)
import { chromium, loginAs } from './pw.mjs';
const P = 8803, U = `http://localhost:${P}/booking`;
const SH = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const out = (k, v) => console.log(JSON.stringify({ k, v }));
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1366, height: 768 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
await loginAs(c, P, 'u-admin');
const p = await c.newPage();
try {
  await p.goto(`${U}/placement?date=2026-12-24`); await p.waitForSelector('.place-sum');
  await p.getByRole('button', { name: /Перенести вибрані/ }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: SH + 'wdg-22-placement-apply-no-confirm.png' });
  await p.goto(`${U}/reports`); await p.waitForSelector('.menu-wrap button');
  await p.locator('.menu-wrap button').click(); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.screenshot({ path: SH + 'wdg-23-export-menu-after-esc.png', clip: { x: 700, y: 0, width: 666, height: 420 } });
  const titles = [];
  for (const path of ['/today', '/calendar', '/bookings', '/reports']) { await p.goto(U + path); await p.waitForTimeout(500); titles.push(await p.title()); }
  out('titles', titles);
} catch (e) { out('ERR', String(e).slice(0, 300)); }
await b.close();
