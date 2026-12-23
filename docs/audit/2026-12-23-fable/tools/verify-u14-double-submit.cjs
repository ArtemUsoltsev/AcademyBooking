// U-14: подвійне натискання головної кнопки на кроці перевірки («Надіслати на погодження»).
const L = require('./ui-lib.cjs');
const W = require('./ui-wiz.cjs');
(async () => {
  const browser = await L.launch();
  const out = {};
  for (const [name, room] of [['зал підбере адміністратор', '*'], ['конкретний зал', 'Professionalism']]) {
    const ctx = await L.ctxFor(browser, 'u-hr-energo-2');
    const page = await ctx.newPage();
    const reqs = [];
    page.on('response', (r) => { const q = r.request(); if (q.method() !== 'GET' && /\/api\/bookings/.test(r.url())) reqs.push(`${q.method()} ${r.url().replace(/.*\/api/, '').replace(/[0-9a-f-]{36}/, '<id>')} → ${r.status()}`); });
    const title = `U-14 ${name} ${Date.now()}`;
    await W.wizard(page, { title, format: 'Нарада', participants: 12, date: W.workday(12), start: '14:00', end: '15:00', room, respName: 'Тест Тестовий', stopAt: 3 });
    await page.locator('.wizard-foot__bar .ab-btn--primary').dblclick();
    await page.waitForTimeout(3000);
    const list = await page.evaluate(async (t) => (await fetch(`/booking/api/bookings?q=${encodeURIComponent(t)}`)).json().then((x) => x.items.map((b) => `${b.number} ${b.status}`)), title);
    out[name] = { requests: reqs, bookings_with_this_title: list };
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(out, null, 1));
})();
