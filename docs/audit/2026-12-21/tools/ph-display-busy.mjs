// Табло вдень: підміняємо лише поле now у відповіді API (вечір — усе вже минуло), решта даних справжні.
import { webkit, chromium, devices } from './pw.mjs';
import { BASE, SHOTS, measure } from './ph-lib.mjs';
const b = await webkit.launch();
for (const code of ['218', 'unity', 'cinema', 'zen', 'relax', 'openness', 'excellence']) {
  for (const [dn, dev] of [['ipad-land', devices['iPad (gen 7) landscape']], ['tab-land-1280', { viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }]]) {
    const ctx = await b.newContext({ ...dev, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
    const p = await ctx.newPage();
    let picked = null;
    await p.route('**/api/display/**', async (route) => {
      const r = await route.fetch(); const j = await r.json();
      const ev = (j.today ?? []).find((x) => x.start_at) ;
      if (ev) { const mid = new Date((Date.parse(ev.start_at) + Date.parse(ev.end_at)) / 2).toISOString(); j.now = mid; j.current = ev; picked = ev.title; }
      await route.fulfill({ response: r, json: j });
    });
    await p.goto(`${BASE}/display/${code}`); await p.waitForLoadState('networkidle'); await p.waitForTimeout(800);
    const m = await measure(p);
    const info = await p.evaluate(() => { const t = document.querySelector('.ab-sign__title'); return { docH: document.documentElement.scrollHeight, vh: innerHeight, title: t?.innerText, tW: t?.scrollWidth, tCW: t?.clientWidth, lines: t ? Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight)) : 0 }; });
    console.log(dn, code, picked, JSON.stringify(info), 'hScroll', m.hScroll, 'small', m.smallTargets.filter(s=>!s.inline).map(s=>s.el+' '+s.w+'x'+s.h).join('|'));
    if (code === '218' || code === 'zen') await p.screenshot({ path: `${SHOTS}/ph-ios-display-busy-${dn}-${code}.png` });
    if (code === '218' && dn === 'ipad-land') {
      await p.getByRole('button', { name: 'Повідомити про несправність' }).tap(); await p.waitForTimeout(500);
      const m2 = await measure(p);
      console.log('report panel: docH', await p.evaluate(() => document.documentElement.scrollHeight), 'vh', m2.vh, 'small', m2.smallTargets.map(s=>s.el+' '+s.w+'x'+s.h).join('|'));
      await p.screenshot({ path: `${SHOTS}/ph-ios-display-report-${dn}.png`, fullPage: true });
    }
    await ctx.close();
  }
}
await b.close();
