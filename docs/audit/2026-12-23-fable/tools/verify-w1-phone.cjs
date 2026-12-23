// W-1 на ширині телефона: подвійний дотик/клік по «Далі: перевірка» з різними інтервалами.
const L = require('./ui-lib.cjs');
const W = require('./ui-wiz.cjs');
(async () => {
  const browser = await L.launch();
  const out = {};
  for (const gap of [0, 80, 150, 300]) {
    const ctx = await L.ctxFor(browser, 'u-hr-energo-2', { viewport: { width: 375, height: 800 } });
    const page = await ctx.newPage();
    const posts = [];
    page.on('request', (r) => { if (r.method() !== 'GET' && /\/api\/bookings/.test(r.url())) posts.push(`${r.method()} ${r.url().replace(/.*\/api/, '')} ${(r.postData() || '').includes('"acknowledge_warnings":true') ? '[acknowledge_warnings:true]' : ''}`); });
    await W.wizard(page, { title: `W-1 телефон ${gap} мс`, format: 'Нарада', participants: 150, date: W.workday(10), start: '10:00', end: '12:00', room: 'Professionalism', respName: 'Тест Тестовий', stopAt: 2 });
    const btn = page.getByRole('button', { name: /^Далі: перевірка/ });
    const b = await btn.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
    if (gap === 0) await page.mouse.dblclick(x, y); else { await page.mouse.click(x, y); await page.waitForTimeout(gap); await page.mouse.click(x, y); }
    await page.waitForTimeout(2500);
    const id = /\/bookings\/[0-9a-f-]{36}$/.test(page.url()) ? page.url().split('/').pop() : null;
    const st = id ? await page.evaluate(async (i) => (await fetch(`/booking/api/bookings/${i}`)).json().then((x) => ({ status: x.status, participants: x.participants, number: x.number })), id) : null;
    out[`інтервал ${gap} мс`] = { url: page.url().replace(/.*\/booking/, ''), requests: posts, booking: st };
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(out, null, 1));
})();
