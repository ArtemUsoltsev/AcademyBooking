import { chromium, webkit, loginAs } from './pw.mjs';
for (const t of [chromium, webkit]) {
  const b = await t.launch(); const ctx = await b.newContext({ viewport: { width: 375, height: 812 } });
  await loginAs(ctx, 8801, 'u-admin'); const p = await ctx.newPage();
  await p.goto('http://localhost:8801/booking/today'); await p.waitForTimeout(1500);
  console.log(t.name(), await p.locator('h1').first().innerText()); await b.close();
}
