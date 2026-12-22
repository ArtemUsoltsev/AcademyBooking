// impeccable detect --cdp по сторінках з входом персоною
import { chromium, loginAs } from './pw.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const B = 'http://localhost:8802/booking';
const ids = JSON.parse(fs.readFileSync(new URL('../shots/imp-ids.json', import.meta.url)));
const br = await chromium.launch({ channel: 'chromium', args: ['--remote-debugging-port=9334'] });
const out = {};
const runs = [
  ['u-admin', 1366, 768, ['/today', '/calendar?date=2026-12-22', '/placement?date=2026-12-24', '/bookings', '/bookings/' + ids.caterId, '/settings?tab=suppliers', '/settings?tab=catalog', '/new', '/reports']],
  ['u-catering', 375, 812, ['/tasks']],
  ['u-hr-energo', 375, 812, ['/new', '/bookings']],
];
for (const [who, w, h, paths] of runs) {
  const ctx = await br.newContext({ viewport: { width: w, height: h } }); await loginAs(ctx, 8802, who);
  const p = await ctx.newPage();
  for (const path of paths) {
    await p.goto(B + path, { waitUntil: 'networkidle' }); await p.waitForTimeout(800);
    let res;
    try { res = execFileSync('bash', ['C:/Users/user/.claude/skills/impeccable/scripts/impeccable', 'detect', '--cdp', '9334', '--json'], { encoding: 'utf8' }); }
    catch (e) { res = e.stdout || String(e.message).slice(0, 300); }
    let j; try { j = JSON.parse(res); } catch { j = res.slice(0, 400); }
    out[`${who} ${w} ${path}`] = j;
    console.log(who, w, path, Array.isArray(j) ? j.length + ' findings: ' + [...new Set(j.map(x => x.antipattern))].join(',') : j);
  }
  await ctx.close();
}
fs.writeFileSync(new URL('../shots/imp-detect-live.json', import.meta.url), JSON.stringify(out, null, 1));
await br.close();
