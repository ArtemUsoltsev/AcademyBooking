// Проходження Tab: порядок фокусу й чи видно індикатор. Аргументи: persona path [tabs] [w h]
import { chromium, loginAs } from './pw.mjs';
const [who, path, n = 60, w = 1366, h = 768] = process.argv.slice(2);
const P = 8804, U = `http://localhost:${P}/booking`;
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: +w, height: +h }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
if (who !== 'anon') await loginAs(ctx, P, who);
const page = await ctx.newPage();
await page.goto(U + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(800); await page.bringToFront(); await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); });
const seen = [];
for (let i = 0; i < +n; i++) {
  await page.keyboard.press('Tab');
  const r = await page.evaluate(() => {
    const e = document.activeElement; if (!e || e === document.body) return null;
    const cs = getComputedStyle(e); const rc = e.getBoundingClientRect();
    const name = (e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 50);
    const ind = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 ? `outline ${cs.outlineWidth} ${cs.outlineColor}` : (cs.boxShadow !== 'none' ? `shadow ${cs.boxShadow.slice(0, 40)}` : 'NONE');
    return { tag: e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''), role: e.getAttribute('role') || '', name, ind, rect: `${Math.round(rc.x)},${Math.round(rc.y)} ${Math.round(rc.width)}x${Math.round(rc.height)}`, vis: rc.bottom > 0 && rc.top < innerHeight && rc.width > 0 };
  });
  if (!r) { console.log(i, '(body)'); continue; }
  console.log(String(i).padStart(2), r.ind === 'NONE' ? '!!' : '  ', r.vis ? '  ' : 'OFF', r.tag, r.role, '|', r.name, '|', r.ind, '|', r.rect);
}
await b.close();
