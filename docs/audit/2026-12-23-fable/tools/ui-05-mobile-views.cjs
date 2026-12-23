// Знімки першого екрана (без прокрутки) на 320 px для перегляду очима + тижневий календар на 1366.
const L = require('./ui-lib.cjs');
(async () => {
  const b = await L.launch();
  const jobs = [
    ['provider', L.PERSONA.catering, 320, ['/tasks']],
    ['hr', L.PERSONA.hr2, 320, ['/new', '/bookings', '/calendar', '/rooms']],
    ['admin', L.PERSONA.admin, 320, ['/today', '/calendar', '/calendar?view=week', '/placement', '/reports', '/settings', '/tasks']],
    ['admin', L.PERSONA.admin, 1366, ['/calendar?view=week']],
    ['anon', null, 320, ['/vhid', '/display/218']],
  ];
  for (const [who, pid, w, routes] of jobs) {
    const ctx = await L.ctxFor(b, pid, { viewport: { width: w, height: w < 500 ? 640 : 900 }, isMobile: w < 500, hasTouch: w < 500 });
    const page = await ctx.newPage();
    for (const r of routes) {
      await L.go(page, r);
      await L.shot(page, `05-${who}-${w}${r.replace(/[\/?=]/g, '-')}-top`, false);
      const h = await page.evaluate(() => document.documentElement.scrollHeight);
      if (h > 1300 && w < 500) { await page.evaluate(() => window.scrollTo(0, 640)); await page.waitForTimeout(200); await L.shot(page, `05-${who}-${w}${r.replace(/[\/?=]/g, '-')}-p2`, false); }
      console.log(who, w, r, 'docH', h, 'url', page.url().replace(L.BASE, ''));
    }
    await ctx.close();
  }
  await b.close();
})();
