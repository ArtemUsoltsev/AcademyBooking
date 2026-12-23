// Ширини 320/375/414/768 і 1366: горизонтальний скрол, цілі дотику < 24 px, axe-core (WCAG 2.2 AA) на головних екранах кожної ролі.
const L = require('./ui-lib.cjs');
const { AxeBuilder } = require('@axe-core/playwright');
const WIDTHS = [320, 375, 414, 768, 1366];
(async () => {
  const b = await L.launch();
  const personas = await (await fetch(L.BASE + '/api/demo/personas')).json();
  const staff = personas.find((p) => p.role === 'academy_staff').id, viewer = personas.find((p) => p.role === 'viewer').id;
  // знайти заявки для карток
  const actx = await L.ctxFor(b, L.PERSONA.admin);
  const pend = (await L.api(actx, 'GET', '/bookings?needs_action=true&limit=50')).body;
  const pick = (st) => pend.items.find((x) => x.status === st)?.id;
  const idPending = pick('pending'), idTent = pick('tentative'), idConf = pick('confirmed');
  const rooms = (await L.api(actx, 'GET', '/rooms')).body;
  const hctx = await L.ctxFor(b, L.PERSONA.hr);
  const hrList = (await L.api(hctx, 'GET', '/bookings?limit=50')).body;
  const hrConf = hrList.items.find((x) => x.status === 'confirmed')?.id, hrAny = hrList.items[0]?.id;
  await actx.close(); await hctx.close();
  const SCREENS = [
    ['anon', null, ['/vhid', '/display/218']],
    ['admin', L.PERSONA.admin, ['/today', '/calendar', '/calendar?view=week', '/placement', '/new', '/bookings', `/bookings/${idPending}`, `/bookings/${idTent}`, `/bookings/${idConf}`, '/rooms', `/rooms/${rooms[0].id}`, '/tasks', '/reports', '/settings', '/mailbox', '/stand']],
    ['hr', L.PERSONA.hr, ['/new', '/bookings', `/bookings/${hrConf || hrAny}`, '/calendar', '/rooms', '/mailbox']],
    ['provider', L.PERSONA.catering, ['/tasks', '/mailbox']],
    ['viewer', viewer, ['/reports', '/bookings', '/calendar']],
    ['staff', staff, ['/new', '/bookings']],
    ['deputy', L.PERSONA.deputy, ['/today']],
  ];
  const res = [];
  for (const [who, pid, routes] of SCREENS) {
    for (const w of WIDTHS) {
      const ctx = await L.ctxFor(b, pid, { viewport: { width: w, height: w < 500 ? 740 : 900 }, isMobile: w < 500, hasTouch: w < 800, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      for (const r of routes) {
        await L.go(page, r);
        const ov = await L.overflow(page);
        const small = await L.smallTargets(page);
        let axe = null;
        if (w === 375 || w === 1366) {
          const a = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
          axe = a.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, n: v.nodes.length, nodes: v.nodes.slice(0, 6).map((n) => ({ target: n.target.join(' '), html: n.html.slice(0, 160), msg: (n.any[0]?.message || n.all[0]?.message || n.none[0]?.message || '').slice(0, 200) })) }));
        }
        const name = `02-${who}-${w}${r.replace(/[\/?=]/g, '-').replace(/-b-[a-z0-9-]+|bookings-[A-Za-z0-9_-]{6,}/, (m) => m.slice(0, 14))}`;
        if (w !== 414) await L.shot(page, name);
        res.push({ who, w, route: r, url: page.url().replace(L.BASE, ''), overflow: ov, small, axe, shot: name });
      }
      res.push({ who, w, log: ctx.log });
      await ctx.close();
    }
  }
  await b.close();
  L.save('02-measure.json', res);
  // зведення
  for (const r of res) {
    if (r.log) { if (r.log.length) console.log('LOG', r.who, r.w, JSON.stringify(r.log).slice(0, 600)); continue; }
    const s = r.small.filter((x) => !x.inline);
    const line = [`${r.who} ${r.w} ${r.route}`];
    if (r.overflow.hscroll) line.push(`HSCROLL ${r.overflow.scrollW}>${r.overflow.vw} [${r.overflow.offenders.slice(0, 3).map((o) => o.sel + ' r=' + o.right).join(' | ')}]`);
    if (s.length) line.push(`small=${s.length} e.g. ${s.slice(0, 4).map((x) => `${x.sel}«${x.text}» ${x.w}x${x.h}`).join('; ')}`);
    if (r.axe?.length) line.push('AXE ' + r.axe.map((v) => `${v.id}(${v.n})`).join(','));
    if (line.length > 1) console.log(line.join('\n    '));
  }
})().catch((e) => { console.error(e); process.exit(1); });
