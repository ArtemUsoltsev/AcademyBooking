// Великий шрифт (130%) на телефоні: Chromium з профілем Pixel 7 і зумом сторінки 1.3 — так Chrome Android застосовує «Масштаб тексту».
import { chromium, devices, loginAs } from './pw.mjs';
import { BASE, PORT, SHOTS } from './ph-lib.mjs';
const b = await chromium.launch();
const runs = [['u-catering', ['/tasks']], ['u-tech', ['/tasks']], ['u-hr-energo', ['/bookings', '/new', '/bookings/c575998c-0353-4644-9351-a09a64020e36']], ['u-admin', ['/today', '/placement?date=2026-12-24']]];
for (const [persona, paths] of runs) {
  const ctx = await b.newContext({ ...devices['Pixel 7'], locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  await loginAs(ctx, PORT, persona);
  const p = await ctx.newPage();
  for (const path of paths) {
    await p.goto(BASE + path); await p.waitForLoadState('networkidle'); await p.waitForTimeout(600);
    await p.addStyleTag({ content: 'html{zoom:1.3}' }); await p.waitForTimeout(400);
    const r = await p.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const over = [];
      for (const el of document.querySelectorAll('main *, header *')) {
        const q = el.getBoundingClientRect(); if (q.width < 1) continue;
        if (el.closest('.app__side')) continue;
        let clip = false; for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(a).overflowX)) { clip = true; break; }
        if (!clip && q.right > vw + 1 && el.children.length < 3) over.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} «${(el.innerText||'').trim().slice(0,30)}» →${Math.round(q.right)}`);
      }
      const cut = [...document.querySelectorAll('main *')].filter((e) => { const s = getComputedStyle(e); return /(hidden|clip)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 2 && e.children.length < 3 && (e.innerText||'').trim() && !e.classList.contains('sr-only'); }).map((e) => `«${e.innerText.trim().slice(0, 30)}»`);
      return { vw, hScroll: document.documentElement.scrollWidth - vw, over: [...new Set(over)].slice(0, 8), cut: [...new Set(cut)].slice(0, 6) };
    });
    console.log(`zoom1.3 ${persona} ${path} vw(css)=${Math.round(r.vw / 1.3)} hScroll=${r.hScroll}\n  over: ${r.over.join(' | ')}\n  cut: ${r.cut.join(' | ')}`);
    const name = `${persona}-${path.split(/[/?]/).filter(Boolean).slice(0, 2).join('-').slice(0, 20)}`;
    await p.screenshot({ path: `${SHOTS}/ph-zoom130-${name}.png` });
  }
  await ctx.close();
}
await b.close();
