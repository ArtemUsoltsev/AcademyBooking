// axe-core по всіх екранах і ролях. Результат: final-axe-results.json, знімки shots/final-axe-*.png
import { chromium, loginAs } from './pw.mjs';
import fs from 'node:fs';
const P = 8810, U = `http://localhost:${P}/booking`;
const AXE = 'https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js';
const BK = '30093776-ab28-4906-9c64-0238c4c029da';
const runs = [
  ['anon', { width: 1366, height: 768 }, ['/vhid', '/display/218']],
  ['u-admin', { width: 1366, height: 768 }, ['/today', '/calendar?date=2026-12-25', '/placement?date=2026-12-25', '/bookings', `/bookings/${BK}`, '/new', '/rooms', '/rooms/room-218', '/reports', '/settings', '/mailbox', '/stand', '/tasks']],
  ['u-deputy', { width: 1366, height: 768 }, ['/today', '/settings']],
  ['u-staff-1', { width: 1366, height: 768 }, ['/today', '/bookings']],
  ['u-hr-energo', { width: 1280, height: 720 }, ['/calendar', '/bookings', '/new', '/rooms']],
  ['u-hr-energo', { width: 375, height: 812, mobile: true }, ['/calendar', '/bookings', '/new', '/rooms/room-218']],
  ['u-catering', { width: 375, height: 812, mobile: true }, ['/tasks', '/mailbox']],
  ['u-tech', { width: 375, height: 812, mobile: true }, ['/tasks']],
  ['u-viewer', { width: 1366, height: 768 }, ['/reports', '/calendar']],
];
const out = [];
const b = await chromium.launch();
for (const [who, vp, paths] of runs) {
  const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: !!vp.mobile, isMobile: !!vp.mobile, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  if (who !== 'anon') await loginAs(ctx, P, who);
  const page = await ctx.newPage();
  for (const path of paths) {
    await page.goto(U + path, { waitUntil: 'networkidle' }); await page.waitForTimeout(800);
    await page.addScriptTag({ url: AXE });
    const r = await page.evaluate(async () => {
      const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }, resultTypes: ['violations', 'incomplete'] });
      const m = (v) => ({ id: v.id, impact: v.impact, tags: v.tags.filter((t) => t.startsWith('wcag')), help: v.help, n: v.nodes.length, nodes: v.nodes.slice(0, 6).map((n) => ({ t: n.target.join(' '), html: n.html.slice(0, 200), msg: (n.any[0]?.message || n.all[0]?.message || n.none[0]?.message || '').slice(0, 220) })) });
      return { title: document.title, lang: document.documentElement.lang, v: res.violations.map(m), inc: res.incomplete.map(m) };
    });
    const tag = `${who}-${vp.width}-${path.replace(/[^a-z0-9]+/gi, '_').slice(0, 30)}`;
    await page.screenshot({ path: `../shots/final-axe-${tag}.png`, fullPage: false });
    out.push({ who, vp: `${vp.width}x${vp.height}`, path, ...r });
    console.log(tag, r.title, '| viol:', r.v.map((x) => `${x.id}(${x.impact},${x.n})`).join(' '));
  }
  await ctx.close();
}
fs.writeFileSync('docs/audit/2026-12-21/tools/final-axe-results.json', JSON.stringify(out, null, 1));
await b.close();
