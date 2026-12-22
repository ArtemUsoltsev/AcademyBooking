// ux-copy: обійти екрани під різними персонами, зберегти текст сторінок і знімки.
import { chromium, loginAs } from './pw.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
const PORT = 8805, BASE = `http://localhost:${PORT}/booking`;
const OUT = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots';
const TXT = 'C:/Users/user/AppData/Local/Temp/claude/s/606816221485/scratchpad/copy';
mkdirSync(TXT, { recursive: true });
const plan = [
  ['u-admin', { width: 1366, height: 768 }, ['/today', '/calendar?date=2026-12-24', '/placement?date=2026-12-24', '/bookings', '/bookings?tab=upcoming', '/new', '/rooms', '/rooms?tab=equipment', '/tasks', '/reports', '/settings', '/settings?tab=settings', '/settings?tab=catalog', '/settings?tab=audit', '/mailbox']],
  ['u-hr-energo', { width: 1280, height: 720 }, ['/bookings', '/calendar?date=2026-12-24', '/new', '/mailbox']],
  ['u-catering', { width: 375, height: 812 }, ['/tasks', '/mailbox']],
  ['u-tech', { width: 375, height: 812 }, ['/tasks']],
  ['u-viewer', { width: 1366, height: 768 }, ['/reports', '/bookings']],
];
const b = await chromium.launch();
for (const [who, vp, paths] of plan) {
  const ctx = await b.newContext({ viewport: vp, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  await loginAs(ctx, PORT, who);
  const p = await ctx.newPage();
  for (const path of paths) {
    await p.goto(BASE + path); await p.waitForTimeout(1800);
    const name = `${who}_${path.replace(/[\/?=&]+/g, '_').replace(/^_/, '')}`;
    writeFileSync(`${TXT}/${name}.txt`, await p.locator('body').innerText());
  }
  await ctx.close();
}
// вхід і табло
const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
const p = await ctx.newPage();
await p.goto(BASE + '/vhid'); await p.waitForTimeout(1500);
writeFileSync(`${TXT}/vhid.txt`, await p.locator('body').innerText());
await p.screenshot({ path: `${OUT}/copy-vhid.png`, fullPage: true });
await p.goto(BASE + '/i/bad-token'); await p.waitForTimeout(1500);
writeFileSync(`${TXT}/invite-bad.txt`, await p.locator('body').innerText());
await p.goto(BASE + '/t/bad-token'); await p.waitForTimeout(1500);
writeFileSync(`${TXT}/link-bad.txt`, await p.locator('body').innerText());
await p.goto(BASE + '/display/nope'); await p.waitForTimeout(1500);
writeFileSync(`${TXT}/display-bad.txt`, await p.locator('body').innerText());
await b.close();
console.log('ok');
