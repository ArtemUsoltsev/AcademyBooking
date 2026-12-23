// Повторний вимір на телефонних ширинах з очікуванням домальованого екрана:
// горизонтальний скрол, цілі дотику < 24 px з урахуванням винятку «відстань» (WCAG 2.5.8), обрізаний текст.
const L = require('./ui-lib.cjs');
const WIDTHS = [320, 375, 414, 768];
(async () => {
  const b = await L.launch();
  const personas = await (await fetch(L.BASE + '/api/demo/personas')).json();
  const viewer = personas.find((p) => p.role === 'viewer').id;
  const actx = await L.ctxFor(b, L.PERSONA.admin);
  const pend = (await L.api(actx, 'GET', '/bookings?needs_action=true&limit=50')).body;
  const idPending = pend.items.find((x) => x.status === 'pending')?.id;
  const hctx = await L.ctxFor(b, L.PERSONA.hr2);
  const hrConf = (await L.api(hctx, 'GET', '/bookings?limit=50')).body.items.find((x) => x.status === 'confirmed')?.id;
  await actx.close(); await hctx.close();
  const SCREENS = [
    ['anon', null, ['/vhid', '/display/218']],
    ['provider', L.PERSONA.catering, ['/tasks', '/mailbox']],
    ['hr', L.PERSONA.hr2, ['/new', '/new?step=1', '/bookings', `/bookings/${hrConf}`, '/calendar', '/rooms', '/rooms/room-218', '/mailbox']],
    ['admin', L.PERSONA.admin, ['/today', '/calendar', '/calendar?view=week', '/placement', '/bookings', `/bookings/${idPending}`, '/tasks', '/reports', '/settings', '/stand']],
    ['viewer', viewer, ['/reports']],
  ];
  const res = [];
  for (const [who, pid, routes] of SCREENS) for (const w of WIDTHS) {
    const ctx = await L.ctxFor(b, pid, { viewport: { width: w, height: w < 500 ? 740 : 1024 }, isMobile: w < 500, hasTouch: true });
    const page = await ctx.newPage();
    for (const r of routes) {
      await L.go(page, r);
      const skel = await page.locator('.ab-skel, .boot').count();
      const ov = await L.overflow(page);
      const small = (await L.smallTargets(page)).filter((x) => !x.spacingOk);
      const clipped = await page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('main *, header *')) {
          if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const cs = getComputedStyle(el);
          if (el.closest('.sr-only') || cs.visibility === 'hidden') continue;
          if (el.scrollWidth > el.clientWidth + 1 && /(hidden|clip)/.test(cs.overflowX) && el.clientWidth > 0)
            out.push({ sel: el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0], ellipsis: cs.textOverflow === 'ellipsis', text: el.textContent.trim().slice(0, 50), cw: el.clientWidth, sw: el.scrollWidth });
        }
        return out;
      });
      res.push({ who, w, route: r, skel, overflow: ov, small, clipped });
    }
    await ctx.close();
  }
  await b.close();
  L.save('06-targets.json', res);
  const g = {};
  for (const x of res) {
    if (x.skel) console.log('!! skeleton still shown', x.who, x.w, x.route);
    if (x.overflow.hscroll) console.log('HSCROLL', x.who, x.w, x.route.slice(0, 30), `${x.overflow.scrollW}>${x.overflow.vw}`, x.overflow.offenders.slice(0, 2).map((o) => o.sel.slice(0, 60) + ' r=' + o.right).join(' | '));
    for (const s of x.small) { const k = `${s.sel} «${s.text.replace(/\d+/g, 'N').slice(0, 22)}»`; (g[k] ??= { n: 0, min: [999, 999], where: new Set(), near: s.near }); g[k].n++; g[k].min = [Math.min(g[k].min[0], s.w), Math.min(g[k].min[1], s.h)]; g[k].where.add(`${x.who} ${x.w} ${x.route.slice(0, 20)}`); }
  }
  console.log('### цілі < 24 px без достатньої відстані');
  for (const [k, v] of Object.entries(g).sort((a, b) => b[1].n - a[1].n)) console.log(v.n, k, 'min', v.min.join('x'), 'near', v.near, '|', [...v.where].slice(0, 4).join('; '));
  console.log('### обрізаний текст (без «…»)');
  const c = {};
  for (const x of res) for (const t of x.clipped) if (!t.ellipsis) { const k = t.sel; (c[k] ??= { n: 0, ex: t, where: new Set() }); c[k].n++; c[k].where.add(`${x.who} ${x.w} ${x.route.slice(0, 20)}`); }
  for (const [k, v] of Object.entries(c)) console.log(v.n, k, JSON.stringify(v.ex), [...v.where].slice(0, 4).join('; '));
  console.log('### скорочено з «…»');
  const e = {};
  for (const x of res) for (const t of x.clipped) if (t.ellipsis) { const k = t.sel; (e[k] ??= { n: 0, ex: t, where: new Set() }); e[k].n++; e[k].where.add(`${x.who} ${x.w} ${x.route.slice(0, 20)}`); }
  for (const [k, v] of Object.entries(e)) console.log(v.n, k, JSON.stringify(v.ex), [...v.where].slice(0, 4).join('; '));
})().catch((e) => { console.error(e); process.exit(1); });
