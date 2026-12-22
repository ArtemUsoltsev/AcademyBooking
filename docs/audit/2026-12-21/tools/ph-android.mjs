// Android Chrome в емуляторі через DevTools (adb forward tcp:19807 localabstract:chrome_devtools_remote).
// Тапи робимо справжні (MCP mobile), а цим скриптом лише міряємо сторінку й шукаємо координати.
// node ph-android.mjs measure <tag>          — вимірювання активної вкладки стенду
// node ph-android.mjs rect "<css або текст>"  — координати елемента на екрані телефона (після прокрутки до нього)
// node ph-android.mjs eval "<js>"
import { chromium } from './pw.mjs';
import { measure, summarize } from './ph-lib.mjs';

const [cmd, arg] = process.argv.slice(2);
const b = await chromium.connectOverCDP('http://127.0.0.1:19807');
const pages = b.contexts().flatMap((c) => c.pages());
const vis = [];
for (const p of pages) if (p.url().includes(':8807')) { try { if (await p.evaluate(() => document.visibilityState) === 'visible') vis.push(p); } catch {} }
const page = vis[vis.length - 1] ?? pages.find((p) => p.url().includes(':8807'));
if (!page) { console.log('no stand tab'); process.exit(1); }
if (cmd === 'measure') {
  const m = await measure(page);
  console.log(summarize(`android ${arg ?? ''}`, m));
  console.log('rootFs', m.rootFs, 'dpr', await page.evaluate(() => devicePixelRatio));
} else if (cmd === 'rect') {
  const r = await page.evaluate((q) => {
    let el = null;
    try { el = document.querySelector(q); } catch {}
    if (!el) {
      const all = [...document.querySelectorAll('button,a,label,input,select,textarea,[role=tab],summary,h1,h2,h3,span,b,div')].filter((e) => e.checkVisibility?.() !== false);
      el = all.find((e) => (e.innerText || e.getAttribute('aria-label') || '').trim() === q) ?? all.find((e) => e.children.length < 4 && (e.innerText || '').trim().startsWith(q));
    }
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const x = el.getBoundingClientRect();
    return { x: x.x, y: x.y, w: x.width, h: x.height, dpr: devicePixelRatio, ih: innerHeight, sh: screen.height, tag: el.tagName, txt: (el.innerText || '').slice(0, 40) };
  }, arg);
  if (r) {
    await new Promise((res) => setTimeout(res, 400));
    // верх веб-області на екрані: висота екрана мінус innerHeight мінус нижня смуга (оцінка); точніше — передати TOP
    const top = +(process.env.TOP ?? 286);
    console.log(JSON.stringify({ ...r, tapX: Math.round((r.x + r.w / 2) * r.dpr), tapY: Math.round(top + (r.y + r.h / 2) * r.dpr) }));
  } else console.log('not found');
} else if (cmd === 'eval') {
  console.log(JSON.stringify(await page.evaluate(arg), null, 1));
} else if (cmd === 'url') console.log(page.url());
// не закриваємо браузер: лише виходимо, з’єднання рветься саме
process.exit(0);
