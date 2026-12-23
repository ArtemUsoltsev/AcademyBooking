// W-1, уточнення: де стоїть головна кнопка на кроках 2 і 3 і що опиняється під курсором після переходу.
const L = require('./ui-lib.cjs');
const W = require('./ui-wiz.cjs');
(async () => {
  const browser = await L.launch();
  const out = {};
  for (const [who, persona, extra, vp] of [['замовник 1366', 'u-hr-energo-2', {}, { width: 1366, height: 900 }], ['адміністратор 1366', 'u-admin', { company: 'Трейдинг' }, { width: 1366, height: 900 }], ['замовник 375', 'u-hr-energo-2', {}, { width: 375, height: 800 }]]) {
    const ctx = await L.ctxFor(browser, persona, { viewport: vp });
    const page = await ctx.newPage();
    const posts = [];
    page.on('request', (r) => { if (r.method() !== 'GET' && /\/api\/bookings/.test(r.url())) posts.push(`${r.method()} ${r.url().replace(/.*\/api/, '')}`); });
    await W.wizard(page, { title: `W-1 геометрія (${who})`, format: 'Нарада', participants: 150, date: W.workday(9), start: '10:00', end: '12:00', room: 'Professionalism', respName: 'Тест Тестовий', stopAt: 2, ...extra });
    const btn = page.getByRole('button', { name: /^Далі: перевірка/ });
    const b2 = await btn.boundingBox(); const x = b2.x + b2.width / 2, y = b2.y + b2.height / 2;
    await page.mouse.click(x, y);
    await page.waitForTimeout(200);
    const under = await page.evaluate(([px, py]) => { const e = document.elementFromPoint(px, py); const b = e?.closest('button'); return { tag: e?.tagName, button: b ? b.textContent.trim() : null, disabled: b ? b.disabled : null, aria: b?.getAttribute('aria-disabled') ?? null }; }, [x, y]);
    const b3 = await page.locator('.wizard-foot__bar .ab-btn--primary').boundingBox();
    await page.mouse.click(x, y); // другий клік у те саме місце через 200 мс
    await page.waitForTimeout(2500);
    out[who] = { step2_button: b2, step3_button: b3, under_cursor_after_step_change: under, requests_after_second_click: posts, url: page.url().replace(/.*\/booking/, '') };
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify(out, null, 1));
})();
