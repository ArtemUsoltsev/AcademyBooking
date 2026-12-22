// 1.4.10: 320 px і 1280 при 200 % (= 640 px); 2.5.8 і правило 44 px на 375×812 з дотиком
import { chromium, loginAs } from './pw.mjs';
const P = 8804, U = `http://localhost:${P}/booking`;
const BK = '9c9f38f7-de2c-45a5-9fe3-072a685ff371';
const b = await chromium.launch();
const go = async (page, p) => { await page.goto(U + p, { waitUntil: 'networkidle' }); await page.waitForTimeout(700); };
const overflow = (page) => page.evaluate(() => {
  const W = document.documentElement.clientWidth; const sw = document.documentElement.scrollWidth;
  // елементи, що вилазять за правий край і не в контейнері з власною прокруткою
  const bad = [];
  for (const e of document.querySelectorAll('main *')) {
    const r = e.getBoundingClientRect(); if (r.width === 0 || r.right <= W + 1) continue;
    let p = e.parentElement, scroll = false;
    while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') { scroll = true; break; } p = p.parentElement; }
    if (!scroll) bad.push(`${e.tagName.toLowerCase()}.${(e.className?.baseVal ?? e.className ?? '').toString().split(' ')[0]} r=${Math.round(r.right)}`);
  }
  return { W, sw, pageScroll: sw > W + 1, bad: [...new Set(bad)].slice(0, 6) };
});
for (const [w, h, who, paths, tag] of [
  [320, 640, 'u-hr-energo', ['/calendar', '/bookings', '/new', '/rooms', `/rooms/room-218`], '320'],
  [320, 640, 'u-catering', ['/tasks'], '320'],
  [640, 384, 'u-admin', ['/today', '/calendar?date=2026-12-24', '/placement?date=2026-12-24', '/bookings', `/bookings/${BK}`, '/reports', '/settings', '/settings?tab=audit'], '200pct'],
]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w === 320, isMobile: w === 320 });
  await loginAs(ctx, P, who); const page = await ctx.newPage();
  for (const p of paths) { await go(page, p); const o = await overflow(page); console.log(tag, who, p, JSON.stringify(o)); await page.screenshot({ path: `../shots/a11y-reflow-${tag}-${p.replace(/[^a-z0-9]+/gi, '_').slice(0, 24)}.png`, fullPage: false }); }
  await ctx.close();
}
// цілі дотику
for (const [who, paths] of [['u-hr-energo', ['/calendar', '/bookings', '/new', `/rooms/room-218`]], ['u-catering', ['/tasks', '/mailbox']], ['u-tech', ['/tasks']]]) {
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  await loginAs(ctx, P, who); const page = await ctx.newPage();
  for (const p of paths) {
    await go(page, p);
    const r = await page.evaluate(() => {
      const els = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab],summary,label:has(input[type=checkbox])')];
      const out = []; let n = 0;
      for (const e of els) {
        const r = e.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
        if (getComputedStyle(e).visibility === 'hidden') continue;
        if (r.right <= 0 || r.left >= innerWidth) continue;
        n++;
        if (r.width < 44 || r.height < 44) out.push(`${Math.round(r.width)}x${Math.round(r.height)} ${e.tagName.toLowerCase()}${e.className ? '.' + String(e.className).split(' ')[0] : ''} «${(e.getAttribute('aria-label') || e.innerText || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 24)}»`);
      }
      const lt24 = out.filter((s) => { const [wh] = s.split(' '); const [w, h] = wh.split('x').map(Number); return w < 24 || h < 24; });
      return { n, small: out.length, lt24: lt24.length, ex: out.slice(0, 14), ex24: lt24.slice(0, 8) };
    });
    console.log('TOUCH', who, p, `visible ${r.n}, <44: ${r.small}, <24: ${r.lt24}`); console.log('   ', r.ex.join(' ; ')); console.log('   <24:', r.ex24.join(' ; '));
  }
  await ctx.close();
}
await b.close();
