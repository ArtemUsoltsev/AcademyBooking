// ux-heuristics: обхід екранів по ролях, знімки + текст сторінки
import { chromium, loginAs } from './pw.mjs';
import fs from 'node:fs';
const P = 8801, B = `http://localhost:${P}/booking`;
const S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const plan = JSON.parse(process.argv[2]);
const b = await chromium.launch();
for (const [persona, vp, pages] of plan) {
  const ctx = await b.newContext({ viewport: vp, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  if (persona) await loginAs(ctx, P, persona);
  const p = await ctx.newPage();
  const errs = []; p.on('console', m => m.type() === 'error' && errs.push(m.text())); p.on('pageerror', e => errs.push(String(e)));
  for (const path of pages) {
    await p.goto(B + path); await p.waitForTimeout(1500);
    const name = `ux-${persona || 'anon'}-${vp.width}-${path.replace(/[^a-z0-9]+/gi, '_')}`.slice(0, 90);
    await p.screenshot({ path: S + name + '.png', fullPage: true });
    const txt = await p.locator('body').innerText();
    console.log(`\n===== ${persona} ${vp.width} ${path} -> ${p.url()} [${name}]\n` + txt.slice(0, 2500));
  }
  if (errs.length) console.log('CONSOLE ERRORS', errs.slice(0, 5));
  await ctx.close();
}
await b.close();
