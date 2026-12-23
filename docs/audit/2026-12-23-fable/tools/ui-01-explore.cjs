// Перший прохід: кожна роль, кожен головний екран, 1366 px — знімок, текст, консольні помилки.
const L = require('./ui-lib.cjs');
const ROUTES = {
  admin: ['/today', '/calendar', '/placement', '/new', '/bookings', '/rooms', '/tasks', '/reports', '/settings', '/mailbox', '/stand'],
  deputy: ['/today', '/settings', '/bookings'],
  hr: ['/new', '/bookings', '/calendar', '/rooms', '/mailbox', '/today', '/placement', '/reports', '/settings', '/tasks', '/nope'],
  catering: ['/tasks', '/mailbox', '/calendar', '/bookings'],
};
(async () => {
  const b = await L.launch();
  const out = {};
  const personas = (await (await fetch(L.BASE + '/api/demo/personas')).json());
  L.save('personas.json', personas.map((p) => ({ id: p.id, role: p.role, roles: p.roles, company: p.company, position: p.position })));
  const extra = { staff: personas.find((p) => p.role === 'academy_staff')?.id, viewer: personas.find((p) => p.role === 'viewer')?.id };
  ROUTES.staff = ['/new', '/bookings', '/calendar']; ROUTES.viewer = ['/reports', '/bookings', '/calendar'];
  for (const [who, routes] of Object.entries(ROUTES)) {
    const pid = L.PERSONA[who] || extra[who];
    const ctx = await L.ctxFor(b, pid);
    const page = await ctx.newPage();
    for (const r of routes) {
      await L.go(page, r);
      const name = `01-${who}${r.replace(/\//g, '-')}`;
      await L.shot(page, name);
      const text = await page.evaluate(() => document.querySelector('main')?.innerText.slice(0, 1500) ?? document.body.innerText.slice(0, 1500));
      out[`${who} ${r}`] = { url: page.url(), title: await page.title(), text };
    }
    out[`${who} LOG`] = ctx.log;
    await ctx.close();
  }
  // без входу
  const ctx = await L.ctxFor(b, null);
  const page = await ctx.newPage();
  for (const r of ['/vhid', '/display/218', '/display/zzz', '/today']) {
    await L.go(page, r);
    await L.shot(page, `01-anon${r.replace(/\//g, '-')}`);
    out[`anon ${r}`] = { url: page.url(), title: await page.title(), text: (await page.evaluate(() => document.body.innerText)).slice(0, 1200) };
  }
  out['anon LOG'] = ctx.log;
  await b.close();
  L.save('01-explore.json', out);
  for (const [k, v] of Object.entries(out)) { if (k.endsWith('LOG')) console.log(k, JSON.stringify(v).slice(0, 1500)); else console.log('==', k, '|', v.url.replace(L.BASE, ''), '|', v.title, '\n', v.text.replace(/\n+/g, ' / ').slice(0, 500)); }
})().catch((e) => { console.error(e); process.exit(1); });
