// Android Chrome (емулятор) через DevTools: текст 130% як сторінковий зум 1.3 (системний font_scale Chrome на сторінки не переносить).
import { chromium } from './pw.mjs';
import { measure, summarize, SHOTS } from './ph-lib.mjs';
const [persona, ...paths] = process.argv.slice(2);
const b = await chromium.connectOverCDP('http://127.0.0.1:19807');
const pages = b.contexts().flatMap((c) => c.pages()).filter((p) => p.url().includes(':8807'));
const page = pages[pages.length - 1];
if (persona !== '-') {
  await page.goto('http://10.0.2.2:8807/booking/vhid');
  const r = await page.evaluate(async (pid) => (await fetch('/booking/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ persona_id: pid }) })).status, persona);
  console.log('login', persona, r);
}
for (const path of paths) {
  await page.goto('http://10.0.2.2:8807/booking' + path); await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(1200);
  await page.evaluate(() => { document.documentElement.style.zoom = '1.3'; });
  await page.waitForTimeout(500);
  const m = await measure(page);
  const ew = await page.evaluate(() => Math.round(innerWidth / 1.3));
  console.log(summarize(`android zoom1.3 (≈${ew}px) ${persona}`, m).split('\n').filter((l) => !l.includes('small targets')).join('\n'));
  const name = path.replace(/[/?=&]+/g, '-').replace(/^-|-$/g, '') || 'root';
  await page.screenshot({ path: `${SHOTS}/ph-and-zoom130-${name}.png` });
  await page.evaluate(() => { document.documentElement.style.zoom = ''; });
}
process.exit(0);
