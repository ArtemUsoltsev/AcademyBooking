// Перевірка знахідки W-1 (аудит Fable 2026-12-23): подвійне натискання «Далі: перевірка» на кроці «Послуги».
// Запуск: UI_BASE=http://localhost:8830/booking NODE_PATH=<тека з playwright>/node_modules node tools/verify-w1-dblclick.cjs
const L = require('./ui-lib.cjs');
const W = require('./ui-wiz.cjs');
(async () => {
  const browser = await L.launch();
  const out = {};
  for (const gap of [0, 120, 250, 400]) for (const [who, persona, extra] of [['замовник', 'u-hr-energo-2', {}], ['адміністратор', 'u-admin', { company: 'Трейдинг' }]]) {
    const ctx = await L.ctxFor(browser, persona);
    const page = await ctx.newPage();
    const posts = [];
    page.on('request', (r) => { if (r.method() !== 'GET' && /\/api\/bookings/.test(r.url())) posts.push(`${r.method()} ${r.url().replace(/.*\/api/, '')}`); });
    // 150 учасників у залі на 25 місць: є попередження, яке людина мала б побачити на кроці перевірки
    await W.wizard(page, { title: `W-1 клік ${gap} мс (${who})`, format: 'Нарада', participants: 150, date: W.workday(9), start: '10:00', end: '12:00', room: 'Professionalism', respName: 'Тест Тестовий', stopAt: 2, ...extra });
    const btn = page.getByRole('button', { name: /^Далі: перевірка/ });
    if (gap === 0) await btn.dblclick();
    else { const box = await btn.boundingBox(); const x = box.x + box.width / 2, y = box.y + box.height / 2; await page.mouse.click(x, y); await page.waitForTimeout(gap); await page.mouse.click(x, y); }
    await page.waitForTimeout(2500);
    const st = /\/bookings\/[0-9a-f-]{36}$/.test(page.url()) ? await page.evaluate(async (id) => (await fetch(`/booking/api/bookings/${id}`)).json().then((b) => ({ status: b.status, participants: b.participants })), page.url().split('/').pop()) : null;
    out[`${who}, інтервал ${gap} мс`] = { url_after: page.url().replace(/.*\/booking/, ''), requests: posts, booking: st };
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(out, null, 1));
})();
