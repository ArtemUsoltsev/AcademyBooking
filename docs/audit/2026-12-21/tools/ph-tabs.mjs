import { chromium } from './pw.mjs';
const b = await chromium.connectOverCDP('http://127.0.0.1:19807');
for (const p of b.contexts().flatMap((c) => c.pages())) { let v='?'; try { v = await Promise.race([p.evaluate(() => document.visibilityState + ' ' + scrollY), new Promise(r=>setTimeout(()=>r('timeout'),1500))]); } catch(e){v='err'} console.log(p.url(), v); }
process.exit(0);
