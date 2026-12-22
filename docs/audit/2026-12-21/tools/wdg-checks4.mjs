// web-design-guidelines: довга назва заходу через майстер (чернетка) і показ на телефоні (:8803)
import { chromium, loginAs } from './pw.mjs';
const P = 8803, U = `http://localhost:${P}/booking`;
const SH = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const out = (k, v) => console.log(JSON.stringify({ k, v }));
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 375, height: 812 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
await loginAs(c, P, 'u-hr-energo');
const p = await c.newPage();
const widest = () => p.evaluate(() => {
  const cw = document.documentElement.clientWidth; const res = [];
  for (const e of document.querySelectorAll('body *')) { const r = e.getBoundingClientRect(); if (r.right > cw + 1 && r.width > 0) res.push(`${e.tagName}.${(e.className || '').toString().slice(0, 30)} right=${Math.round(r.right)}`); }
  return { sw: document.documentElement.scrollWidth, cw, res: res.slice(0, 6) };
});
try {
  await p.goto(`${U}/new`); await p.waitForSelector('.wizard-foot');
  await p.getByLabel('Назва заходу').fill('Стратегічна_сесія_з_трансформації_енергетичного_бізнесу_ДТЕК_2027_повна_програма_навчання');
  await p.getByLabel('Формат').selectOption({ index: 1 });
  await p.getByRole('button', { name: 'Зберегти чернетку' }).click();
  await p.waitForURL(/bookings\/[^/]+$/); await p.waitForSelector('h1');
  out('card', await widest());
  await p.screenshot({ path: SH + 'wdg-14-long-title-card.png' });
  await p.goto(`${U}/bookings?tab=drafts`); await p.waitForSelector('.bline');
  out('list', await widest());
  await p.screenshot({ path: SH + 'wdg-15-long-title-list.png' });
} catch (e) { out('ERR', String(e).slice(0, 300)); }
await b.close();
