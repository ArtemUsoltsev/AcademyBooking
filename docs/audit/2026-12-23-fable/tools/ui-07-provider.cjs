// Виконавець служби на телефоні (375x740): прийняти, є проблема, позначити виконаним; посилання з листа /t/<токен>; табло; скринька.
const L = require('./ui-lib.cjs');
const note = (s, d) => console.log('-', s, JSON.stringify(d ?? {}).slice(0, 1100));
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('.ab-toast')].map((t) => t.textContent));
(async () => {
  const b = await L.launch();
  const ctx = await L.ctxFor(b, L.PERSONA.catering, { viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await L.go(p, '/tasks');
  const cards = p.locator('article');
  note('завдань на екрані', { n: await cards.count(), groups: await p.locator('.task-group h2, .task-group h3').allInnerTexts() });
  // 1) прийняти
  const accBtn = p.getByRole('button', { name: /^Прийняти/ }).first();
  const card1 = accBtn.locator('xpath=ancestor::article');
  const t1 = (await card1.innerText()).split('\n').slice(0, 3).join(' / ');
  const box = await accBtn.boundingBox();
  note('кнопка «Прийняти»', { title: t1, w: box.width, h: box.height });
  await accBtn.scrollIntoViewIfNeeded(); await accBtn.tap(); await p.waitForTimeout(900);
  await L.shot(p, '07-provider-accepted', false);
  note('після «Прийняти»', { toasts: await toasts(p), focus: await p.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className + ' ' + (document.activeElement?.innerText || '').slice(0, 60)), dialog: await p.locator('dialog[open]').count() });
  // 2) є проблема
  const prBtn = p.getByRole('button', { name: 'Є проблема' }).first();
  await prBtn.scrollIntoViewIfNeeded(); await prBtn.tap(); await p.waitForTimeout(400);
  await L.shot(p, '07-provider-problem-form', false);
  const send = p.getByRole('button', { name: 'Повідомити про проблему' });
  note('форма проблеми', { sendDisabled: await send.isDisabled(), focus: await p.evaluate(() => document.activeElement?.tagName) });
  await p.locator('article textarea').fill('Не вистачає посуду на 20 порцій, можемо подати на 14:00 замість 13:00');
  await send.tap(); await p.waitForTimeout(900);
  await L.shot(p, '07-provider-problem-sent', false);
  note('після проблеми', { toasts: await toasts(p), focus: await p.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className) });
  // 3) виконано
  const doneBtn = p.getByRole('button', { name: 'Позначити виконаним' }).first();
  note('кнопок «Позначити виконаним»', { n: await p.getByRole('button', { name: 'Позначити виконаним' }).count() });
  if (await doneBtn.count()) {
    await doneBtn.scrollIntoViewIfNeeded(); await doneBtn.tap(); await p.waitForTimeout(500);
    const dlg = await p.locator('dialog[open]').innerText().catch(() => null);
    note('діалог «виконано»', { dlg });
    if (dlg) { await L.shot(p, '07-provider-done-dialog', false); const bb = await p.locator('dialog[open]').boundingBox(); note('діалог у межах екрана', bb); await p.locator('dialog[open] .ab-dialog__foot button').last().tap(); await p.waitForTimeout(900); }
    await L.shot(p, '07-provider-done', false);
    note('після «виконано»', { toasts: await toasts(p), focus: await p.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className) });
    await p.getByRole('tab', { name: /Виконані/ }).tap(); await p.waitForTimeout(700);
    await L.shot(p, '07-provider-done-tab', false);
    note('вкладка «Виконані»', { n: await p.locator('article').count(), url: p.url().replace(L.BASE, '') });
  }
  // меню на телефоні
  await p.getByRole('button', { name: 'Меню' }).tap(); await p.waitForTimeout(400);
  await L.shot(p, '07-provider-menu', false);
  note('меню', { items: await p.locator('#app-menu a').allInnerTexts(), focus: await p.evaluate(() => document.activeElement?.innerText) });
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  note('після Esc', { open: await p.locator('.app').getAttribute('data-menu'), focus: await p.evaluate(() => document.activeElement?.getAttribute('aria-label')) });
  // скринька і лист
  await L.go(p, '/mailbox');
  await p.locator('main button, main a').filter({ hasText: /Кейтеринг/ }).first().tap().catch(() => {}); await p.waitForTimeout(800);
  await L.shot(p, '07-provider-mailbox');
  const frame = p.frameLocator('iframe').first();
  const links = await frame.locator('a').evaluateAll((a) => a.map((x) => ({ t: x.textContent.trim().slice(0, 40), h: x.getAttribute('href') }))).catch((e) => String(e).slice(0, 200));
  note('посилання в листі', { links });
  const ov = await L.overflow(p);
  note('скринька: скрол', { hscroll: ov.hscroll, scrollW: ov.scrollW, off: ov.offenders.slice(0, 3) });
  // посилання виконавця /t/<токен>
  const tokenLink = Array.isArray(links) ? links.map((l) => l.h).find((h) => h && /\/t\//.test(h)) : null;
  note('посилання з токеном', { tokenLink });
  if (tokenLink) {
    const c2 = await L.ctxFor(b, null, { viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true });
    const q = await c2.newPage();
    const u = tokenLink.startsWith('http') ? tokenLink.replace(/^https?:\/\/[^/]+/, 'http://localhost:8832') : L.BASE + tokenLink;
    await q.goto(u, { waitUntil: 'networkidle' }); await L.settle(q);
    await L.shot(q, '07-provider-token-link', false);
    note('вхід за посиланням з листа', { url: q.url().replace(L.BASE, ''), text: (await q.locator('body').innerText()).replace(/\n+/g, ' / ').slice(0, 400), log: c2.log });
    for (const r of ['/bookings', '/calendar', '/today', '/settings', '/reports', '/new']) { await L.go(q, r); note('виконавець з листа → ' + r, { url: q.url().replace(L.BASE, ''), text: (await q.locator('main').innerText().catch(() => '')).replace(/\n+/g, ' / ').slice(0, 200) }); }
    await c2.close();
  }
  note('LOG', ctx.log);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
