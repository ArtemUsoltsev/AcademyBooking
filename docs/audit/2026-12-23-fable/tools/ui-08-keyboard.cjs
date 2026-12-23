// Клавіатура: порядок Tab, видимий фокус, фокус не закритий липкими смугами (WCAG 2.4.11), пропуск до вмісту, діалоги (фокус усередину, Esc, повернення).
const L = require('./ui-lib.cjs');
const note = (s, d) => console.log('-', s, JSON.stringify(d ?? {}).slice(0, 1600));

/** Стан елемента у фокусі: чи видно індикатор, чи не закритий він іншим шаром. */
const probe = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return { tag: 'BODY' };
  const cs = getComputedStyle(el);
  const wrap = el.closest('.ab-input, .ab-stepper, .ab-switch, .keep, .svc-line, label');
  const ws = wrap ? getComputedStyle(wrap) : null;
  const ring = (s) => !!s && ((s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== 'none'));
  const r = el.getBoundingClientRect();
  const inView = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  let covered = null;
  if (inView && r.width && r.height) {
    const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 3, r.top + 3], [r.right - 3, r.bottom - 3]];
    const hit = pts.map(([x, y]) => document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, x)), Math.min(innerHeight - 1, Math.max(0, y))));
    const own = (h) => h && (el.contains(h) || h.contains(el) || (wrap && wrap.contains(h)));
    const bad = hit.filter((h) => !own(h));
    if (bad.length === hit.length) covered = 'повністю: ' + bad[0]?.className; else if (bad.length) covered = 'частково: ' + bad[0]?.className;
  }
  return {
    tag: el.tagName, cls: String(el.className).slice(0, 40), name: (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('name') || el.type || '').trim().replace(/\s+/g, ' ').slice(0, 40),
    ring: ring(cs) || ring(ws), outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`, inView, covered, w: Math.round(r.width), h: Math.round(r.height),
  };
};

async function tabThrough(page, max = 80) {
  const stops = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(40);
    const s = await page.evaluate(probe);
    stops.push(s);
    if (i > 3 && s.tag === 'BODY') break;
  }
  return stops;
}
const summarize = (stops) => ({
  n: stops.length,
  noRing: stops.filter((s) => s.tag !== 'BODY' && !s.ring).map((s) => `${s.tag}.${s.cls} «${s.name}» ${s.outline}`),
  covered: stops.filter((s) => s.covered).map((s) => `${s.tag}.${s.cls} «${s.name}» ${s.covered}`),
  offscreen: stops.filter((s) => s.tag !== 'BODY' && s.inView === false).map((s) => `${s.tag}.${s.cls} «${s.name}»`),
  tiny: stops.filter((s) => s.tag !== 'BODY' && (s.w < 2 || s.h < 2)).map((s) => `${s.tag}.${s.cls} «${s.name}» ${s.w}x${s.h}`),
  order: stops.slice(0, 40).map((s) => s.name || s.tag),
});

(async () => {
  const b = await L.launch();
  const all = {};
  // 1. Вхід
  { const ctx = await L.ctxFor(b, null); const p = await ctx.newPage(); await L.go(p, '/vhid'); const st = await tabThrough(p, 30); all.vhid = summarize(st); note('vhid', all.vhid);
    // вхід клавіатурою
    await L.go(p, '/vhid'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await p.waitForTimeout(1500); note('vhid Enter на першій персоні', { url: p.url().replace(L.BASE, ''), focus: await p.evaluate(probe), title: await p.title() }); await ctx.close(); }
  // 2. Оболонка, пропуск до вмісту, головні екрани
  for (const [who, pid, routes, vp] of [
    ['admin', L.PERSONA.admin, ['/today', '/calendar', '/placement', '/bookings', '/tasks', '/reports', '/settings', '/rooms', '/mailbox'], { width: 1366, height: 800 }],
    ['hr', L.PERSONA.hr2, ['/new', '/bookings', '/calendar'], { width: 1366, height: 800 }],
    ['hr-375', L.PERSONA.hr2, ['/new', '/bookings'], { width: 375, height: 740 }],
    ['provider-375', L.PERSONA.catering, ['/tasks'], { width: 375, height: 740 }],
  ]) {
    const ctx = await L.ctxFor(b, pid, { viewport: vp }); const p = await ctx.newPage();
    for (const r of routes) {
      await L.go(p, r);
      await p.keyboard.press('Tab');
      const first = await p.evaluate(probe);
      let skip = null;
      if (/Перейти до вмісту/.test(first.name)) { await p.keyboard.press('Enter'); await p.waitForTimeout(150); skip = await p.evaluate(() => ({ focus: document.activeElement?.id || document.activeElement?.tagName, hash: location.hash, path: location.pathname })); }
      await L.go(p, r);
      const st = await tabThrough(p, r === '/today' || r === '/bookings' || r === '/tasks' ? 60 : 140);
      const s = summarize(st);
      all[`${who} ${r}`] = { first: first.name, firstVisible: first.inView && first.w > 2, skip, ...s };
      note(`${who} ${r}`, { first: first.name, firstVisible: first.inView && first.w > 2, skip, n: s.n, noRing: s.noRing.slice(0, 6), covered: s.covered.slice(0, 8), offscreen: s.offscreen.slice(0, 5), tiny: s.tiny.slice(0, 5) });
    }
    await ctx.close();
  }
  L.save('08-keyboard.json', all);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
