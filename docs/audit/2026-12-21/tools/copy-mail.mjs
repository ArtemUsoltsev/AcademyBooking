// ux-copy: тексти всіх видів листів зі «Скриньки демо» (по одному на тему) і сповіщення.
import { chromium, loginAs } from './pw.mjs';
import { writeFileSync } from 'node:fs';
const PORT = 8805, API = `http://localhost:${PORT}/booking/api`;
const TXT = 'C:/Users/user/AppData/Local/Temp/claude/s/606816221485/scratchpad/copy';
const b = await chromium.launch();
const out = [];
for (const who of ['u-admin', 'u-hr-energo', 'u-catering', 'u-tech']) {
  const ctx = await b.newContext(); await loginAs(ctx, PORT, who);
  const r = await ctx.request.get(API + '/demo/outbox?limit=200');
  const j = await r.json().catch(() => null);
  const items = Array.isArray(j) ? j : j?.items ?? [];
  const seen = new Set();
  for (const m of items) {
    const key = m.template ?? m.subject.split(':')[0];
    if (seen.has(key)) continue; seen.add(key);
    const page = await ctx.newPage(); await page.setContent(m.html); 
    out.push(`### ${who} · ${key}\nТема: ${m.subject}\n${await page.locator('body').innerText()}`); await page.close();
  }
  const n = await (await ctx.request.get(API + '/notifications?limit=30')).json();
  out.push(`### ${who} · сповіщення\n` + n.items.slice(0, 12).map((x) => x.subject).join('\n'));
  await ctx.close();
}
writeFileSync(`${TXT}/mails.txt`, out.join('\n\n'));
await b.close(); console.log(out.length);
