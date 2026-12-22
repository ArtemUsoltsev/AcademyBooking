// iPhone (WebKit): сценарії з діями. node ph-ios-flows.mjs <exec|customer|admin|display|land>
import { webkit, devices, loginAs } from './pw.mjs';
import { BASE, PORT, SHOTS, measure, summarize } from './ph-lib.mjs';

const which = process.argv[2];
const b = await webkit.launch();
const shot = (p, name, full = false) => p.screenshot({ path: `${SHOTS}/ph-ios-${name}.png`, fullPage: full });
const log = async (p, tag) => { const m = await measure(p); console.log(summarize(tag, m)); return m; };
async function ctxAs(persona, dev = devices['iPhone 15']) {
  const ctx = await b.newContext({ ...dev, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  await loginAs(ctx, PORT, persona);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  return { ctx, p };
}
const go = async (p, path) => { await p.goto(BASE + path); await p.waitForLoadState('networkidle'); await p.waitForTimeout(500); };

if (which === 'exec') {
  const { p } = await ctxAs('u-tech');
  await go(p, '/tasks');
  const card = p.locator('article.ab-task').filter({ has: p.getByRole('button', { name: 'Прийняти' }) }).first();
  console.log('tech: tasks with accept', await p.locator('article.ab-task').filter({ has: p.getByRole('button', { name: 'Прийняти' }) }).count());
  if (await card.count()) {
    await card.scrollIntoViewIfNeeded();
    await card.getByRole('button', { name: 'Прийняти' }).tap();
    await p.waitForTimeout(800);
    console.log('after accept, statuses:', await p.locator('article.ab-task .ab-badge').allInnerTexts().then((x) => x.slice(0, 6).join(',')));
  }
  // проблема: фокус і клавіатура (лише WebKit-оцінка)
  const idx2 = await p.locator('article.ab-task').evaluateAll((els) => els.findIndex((e) => [...e.querySelectorAll('button')].some((x) => x.innerText.trim() === 'Проблема')));
  const c2 = p.locator('article.ab-task').nth(idx2);
  await c2.getByRole('button', { name: 'Проблема' }).tap(); await p.waitForTimeout(400);
  console.log('focused after Проблема:', await p.evaluate(() => document.activeElement?.tagName));
  await p.keyboard.type('Проектор не вмикається, привеземо запасний');
  await shot(p, 'tech-problem');
  await c2.getByRole('button', { name: 'Надіслати проблему' }).tap(); await p.waitForTimeout(800);
  console.log('after problem: first badge', await c2.locator('.ab-badge').first().innerText().catch(() => '?'));
  const c3 = p.locator('article.ab-task').filter({ has: p.getByRole('button', { name: 'Виконано' }) }).first();
  const title = await c3.locator('.ab-task__title').innerText();
  await c3.getByRole('button', { name: 'Виконано' }).tap(); await p.waitForTimeout(800);
  console.log('done tapped on', title, '; toast/undo present:', await p.locator('[role=status],[role=alert],.ab-toast').count(), await p.getByRole('button', { name: /Скасувати|Повернути/ }).count());
  await log(p, 'ios tech tasks after actions');

  const k = await ctxAs('u-catering');
  await go(k.p, '/tasks');
  const idx3 = await k.p.locator('article.ab-task').evaluateAll((els) => els.findIndex((e) => /Замовити в постачальника/.test(e.innerText)));
  const oc = k.p.locator('article.ab-task').nth(idx3);
  await oc.getByRole('button', { name: /Замовити в постачальника/ }).tap(); await k.p.waitForTimeout(500);
  await oc.getByRole('button', { name: 'Листом постачальнику' }).tap().catch(() => {});
  await oc.locator('select').first().selectOption({ index: 1 }); await k.p.waitForTimeout(300);
  await oc.getByRole('button', { name: 'Переглянути лист' }).tap(); await k.p.waitForTimeout(800);
  await oc.scrollIntoViewIfNeeded();
  await log(k.p, 'ios catering order panel');
  await oc.screenshot({ path: `${SHOTS}/ph-ios-catering-order.png` });
  // харчування: завтра
  await k.p.getByRole('tab', { name: 'Завтра' }).first().tap().catch(async () => k.p.locator('.ab-tab', { hasText: 'Завтра' }).first().tap());
  await k.p.waitForTimeout(600); await k.p.evaluate(() => scrollTo(0, 0));
  await shot(k.p, 'catering-meals-tomorrow');
}

if (which === 'customer') {
  const { p } = await ctxAs('u-hr-energo');
  await go(p, '/new');
  await p.getByLabel('Назва заходу').fill('Тест з телефона: стратегічна сесія');
  await p.getByLabel('Формат').selectOption({ index: 1 });
  await p.getByLabel('Телефон').fill('+380501234567');
  await p.getByLabel('Учасників').fill('18');
  await log(p, 'ios new step1');
  await p.getByRole('button', { name: /Далі: коли/ }).tap(); await p.waitForTimeout(800);
  // крок 2: дата і час
  const date = p.getByLabel('Дата').first();
  await date.fill('2026-12-29');
  await p.getByLabel('Початок').first().selectOption('14:00');
  await p.waitForTimeout(500);
  console.log('end after start=14:00 →', await p.getByLabel('Кінець').first().inputValue());
  await p.getByLabel('Кінець').first().selectOption('17:00');
  await p.waitForTimeout(800);
  await log(p, 'ios new step2');
  await shot(p, 'hr-new-step2', true);
  const foot = await p.locator('.wizard-foot').boundingBox();
  const btns = await p.locator('.wizard-foot .ab-btn').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return `${e.innerText.trim()} [${Math.round(r.left)}..${Math.round(r.right)}]x${Math.round(r.height)}`; }));
  console.log('wizard-foot', JSON.stringify(foot), btns.join(' | '), 'vw', await p.evaluate(() => innerWidth));
  await p.getByRole('button', { name: 'Доручити' }).first().tap(); await p.waitForTimeout(800);
  await p.getByRole('button', { name: /Далі: послуги/ }).tap(); await p.waitForTimeout(1000);
  // крок 3: послуги
  await log(p, 'ios new step3 (before)');
  const svc = async (name) => { const cb = p.getByRole('checkbox', { name }); await cb.scrollIntoViewIfNeeded(); await cb.tap(); await p.waitForTimeout(500); };
  const cat = await p.locator('.svc-check').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label')}${e.disabled ? '(off)' : ''}`));
  console.log('services:', cat.join('; '));
  const coffee = cat.find((x) => /кава/i.test(x) && !x.endsWith('(off)'))?.replace(/\(off\)$/, '');
  const stat = cat.find((x) => /блокнот|ручк|канцел|фліпчарт|папір/i.test(x) && !x.endsWith('(off)'))?.replace(/\(off\)$/, '');
  if (coffee) {
    await svc(coffee);
    const row = p.locator('.ab-service').filter({ has: p.getByRole('checkbox', { name: coffee }) });
    const sel = row.locator('select');
    const opts = await sel.locator('option').allInnerTexts();
    console.log('coffee time options', opts.length, opts.slice(0, 4).join(','));
    await sel.selectOption('15:30'); await p.waitForTimeout(800);
    const zone = p.locator('.svc-meal select').first();
    console.log('zones:', (await zone.locator('option').allInnerTexts()).join(' / '));
    await zone.selectOption({ index: 1 }); await p.waitForTimeout(800);
    await row.scrollIntoViewIfNeeded();
    await p.locator('.svc-meal').first().screenshot({ path: `${SHOTS}/ph-ios-hr-new-meal-zone.png` }).catch(() => {});
  }
  if (stat) await svc(stat);
  const m3 = await log(p, 'ios new step3 (after)');
  await shot(p, 'hr-new-step3', m3.docH < 9000);
  const cbBox = await p.locator('.svc-check').first().boundingBox();
  console.log('checkbox box', JSON.stringify(cbBox));
  await p.getByRole('button', { name: /Далі: перевірка/ }).tap(); await p.waitForTimeout(1200);
  const m4 = await log(p, 'ios new step4');
  await shot(p, 'hr-new-step4', m4.docH < 9000);
  const submit = p.locator('.wizard-foot .ab-btn--primary');
  console.log('submit:', await submit.innerText(), 'disabled', await submit.isDisabled());
  await submit.tap(); await p.waitForTimeout(1500);
  const confirm = p.getByRole('button', { name: 'Так, надіслати' });
  if (await confirm.count()) { await confirm.tap(); await p.waitForTimeout(1500); }
  console.log('after submit url', p.url());
  const mc = await log(p, 'ios new card after submit');
  await shot(p, 'hr-card-after-submit', mc.docH < 9000);
  // свої заявки, прокрутка зберігається при переході до картки?
  await go(p, '/bookings');
  await shot(p, 'hr-bookings-tabs');
  const tabs = await p.locator('.ab-tabs').first().evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, ox: getComputedStyle(e).overflowX }));
  console.log('bookings tabs', JSON.stringify(tabs));
  const links = p.locator('.bline__title a');
  const n = await links.count();
  await links.nth(Math.min(n - 1, 12)).scrollIntoViewIfNeeded();
  const yList = await p.evaluate(() => scrollY);
  await links.nth(Math.min(n - 1, 12)).tap(); await p.waitForTimeout(1200);
  console.log('scroll restore: list y', yList, '→ card y', await p.evaluate(() => scrollY), p.url());
  await shot(p, 'hr-card-from-list');
}

if (which === 'admin') {
  const { p } = await ctxAs('u-admin');
  await go(p, '/calendar');
  const cal = p.locator('.ab-cal').first();
  const info = await cal.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight, ox: getComputedStyle(e).overflowX }));
  console.log('calendar box', JSON.stringify(info));
  const box = await cal.boundingBox();
  // жест: горизонтальний свайп пальцем по сітці (WebKit touch), далі перевіряємо scrollLeft і закріплену колонку
  await cal.evaluate((e) => { e.scrollLeft = 300; });
  await p.waitForTimeout(300);
  const sticky = await p.locator('.ab-cal__room').first().evaluate((e) => Math.round(e.getBoundingClientRect().left));
  console.log('after scrollLeft=300: scrollLeft', await cal.evaluate((e) => e.scrollLeft), 'room column left', sticky, 'page hScroll', await p.evaluate(() => document.documentElement.scrollWidth - innerWidth));
  await cal.scrollIntoViewIfNeeded();
  await shot(p, 'admin-calendar-scrolled');
  // тиждень
  await p.getByRole('button', { name: 'Тиждень' }).tap().catch(() => {}); await p.waitForTimeout(800);
  await log(p, 'ios admin calendar week');
  await shot(p, 'admin-calendar-week');
  // розміщення
  await go(p, '/placement?date=2026-12-24');
  const tb = p.locator('.table-scroll, .ab-panel').filter({ has: p.locator('table') }).first();
  console.log('placement table wrapper', await p.locator('table.ab-table').first().evaluate((t) => { const w = t.parentElement; return { parent: w.className, pw: w.clientWidth, tw: t.scrollWidth, ox: getComputedStyle(w).overflowX }; }));
  const cb = await p.locator('table input[type=checkbox]').first().boundingBox();
  console.log('placement checkbox', JSON.stringify(cb));
  // розклад залів: заголовок і перемикач
  const segRow = await p.getByText('Розклад залів').first().evaluate((e) => { const r = e.getBoundingClientRect(); const s = e.parentElement.querySelector('.ab-seg'); const q = s?.getBoundingClientRect(); return { h: [Math.round(r.left), Math.round(r.right)], seg: q ? [Math.round(q.left), Math.round(q.right)] : null }; }).catch(() => null);
  console.log('placement schedule head', JSON.stringify(segRow));
  // картка
  await go(p, '/bookings');
  await p.locator('.bline__title a').first().tap(); await p.waitForTimeout(1200);
  const mc = await log(p, 'ios admin card');
  await shot(p, 'admin-card-full', mc.docH < 9000);
  // меню-шухляда
  await go(p, '/today');
  await p.locator('.app__burger').tap(); await p.waitForTimeout(500);
  await log(p, 'ios admin drawer open');
  await shot(p, 'admin-drawer');
}

if (which === 'land') {
  for (const [persona, path] of [['u-catering', '/tasks'], ['u-hr-energo', '/new'], ['u-admin', '/calendar'], ['u-admin', '/placement?date=2026-12-24']]) {
    const { p, ctx } = await ctxAs(persona, devices['iPhone 15 landscape']);
    await go(p, path);
    const m = await log(p, `ios-land ${persona}`);
    const head = await p.locator('.ab-header').boundingBox();
    const foot = await p.locator('.wizard-foot').boundingBox().catch(() => null);
    console.log('  header h', head?.height, 'wizard-foot h', foot?.height, 'free for content', m.vh - (head?.height ?? 0) - (foot?.height ?? 0));
    await shot(p, `land-${persona}-${path.split(/[/?]/)[1]}`);
    await ctx.close();
  }
}

if (which === 'display') {
  const { p } = await ctxAs('u-admin');
  await go(p, '/rooms');
  const codes = await p.evaluate(async () => (await (await fetch('/booking/api/rooms')).json()).map((r) => r.code).filter(Boolean));
  console.log('room codes', codes.join(','));
  for (const [dn, dev] of [['ipad-land', devices['iPad (gen 7) landscape']], ['ipad-mini-land', devices['iPad Mini landscape']]]) {
    for (const code of codes.slice(0, 10)) {
      const ctx = await b.newContext({ ...dev, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
      const q = await ctx.newPage();
      await q.goto(`${BASE}/display/${code}`); await q.waitForLoadState('networkidle'); await q.waitForTimeout(800);
      const m = await measure(q);
      const fit = await q.evaluate(() => ({ docH: document.documentElement.scrollHeight, vh: innerHeight, title: document.querySelector('.ab-sign__title')?.innerText, titleW: document.querySelector('.ab-sign__title')?.scrollWidth, signW: document.querySelector('.ab-sign')?.clientWidth }));
      console.log(`${dn} ${code}`, JSON.stringify(fit), 'hScroll', m.hScroll, m.overflowing.slice(0, 3).join(' | '));
      if (['big-idea', 'BI', codes[0], codes[3]].includes(code)) await q.screenshot({ path: `${SHOTS}/ph-ios-display-${dn}-${code}.png` });
      await ctx.close();
    }
  }
}
await b.close();
