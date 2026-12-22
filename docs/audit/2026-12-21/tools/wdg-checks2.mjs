// web-design-guidelines: живі перевірки, частина 2 (:8803)
import { chromium, loginAs } from './pw.mjs';
const P = 8803, U = `http://localhost:${P}/booking`;
const SH = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const out = (k, v) => console.log(JSON.stringify({ k, v }));
const b = await chromium.launch();
async function ctxFor(persona, vp = { width: 1366, height: 768 }, extra = {}) {
  const c = await b.newContext({ viewport: vp, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...extra });
  await loginAs(c, P, persona); return c;
}
const step = async (name, fn) => { try { await fn(); } catch (e) { out(name + ':ERR', String(e).slice(0, 300)); } };

// 1. Часовий пояс: той самий день календаря з Києва й з Нью-Йорка / Токіо
await step('tz', async () => {
  const texts = {};
  for (const tz of ['Europe/Kyiv', 'America/New_York', 'Asia/Tokyo']) {
    const c = await ctxFor('u-admin', { width: 1366, height: 768 }, { timezoneId: tz }); const p = await c.newPage();
    await p.goto(`${U}/calendar?date=2026-12-22`); await p.waitForSelector('.ab-ev');
    const evs = await p.locator('.ab-cal__lane a.ab-ev').evaluateAll((a) => a.slice(0, 4).map((x) => x.getAttribute('title')));
    await p.goto(`${U}/new?date=2026-12-22&start=10:00`); await p.waitForSelector('.wizard-foot');
    const today = await p.evaluate(() => document.querySelector('.page-head__sub')?.textContent);
    await p.goto(`${U}/today`); await p.waitForSelector('.page-head');
    texts[tz] = { evs, todaySub: await p.locator('.page-head__sub').innerText() };
    await c.close();
  }
  out('tz', texts);
});

// 2. Горизонтальне переповнення на телефоні
await step('overflow', async () => {
  const res = {};
  for (const [persona, paths] of [['u-hr-energo', ['/bookings', '/calendar', '/calendar?view=week', '/new', '/rooms', '/rooms/r-218']], ['u-catering', ['/tasks']], ['u-admin', ['/today', '/placement?date=2026-12-24', '/settings?tab=rules', '/reports', '/mailbox']]]) {
    const c = await ctxFor(persona, { width: 375, height: 812 }); const p = await c.newPage();
    for (const path of paths) {
      await p.goto(U + path); await p.waitForTimeout(1500);
      res[persona + ' ' + path] = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      if (['/calendar', '/today', '/placement?date=2026-12-24', '/settings?tab=rules'].includes(path)) await p.screenshot({ path: SH + `wdg-08-phone${path.replace(/[/?=&]/g, '_')}.png`, fullPage: false });
    }
    await c.close();
  }
  out('overflow', res);
});

// 3. Заявки: пошук, вкладка, «Показати ще», картка і «Назад»
await step('bookingsBack', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  await p.goto(`${U}/bookings`); await p.waitForSelector('.bline');
  out('bookings.searchInput', await p.evaluate(() => { const i = document.querySelector('.filters__q input'); return { type: i.type, name: i.name, ekh: i.getAttribute('enterkeyhint'), ac: i.getAttribute('autocomplete') }; }));
  await p.getByRole('tab', { name: 'Майбутні' }).click(); await p.waitForTimeout(600);
  await p.getByRole('tab', { name: 'Минулі' }).click(); await p.waitForTimeout(600);
  await p.getByRole('button', { name: 'Показати ще' }).click().catch(() => {}); await p.waitForTimeout(900);
  const n1 = await p.locator('.bline').count();
  await p.mouse.wheel(0, 3000); await p.waitForTimeout(300);
  const y1 = await p.evaluate(() => scrollY);
  await p.locator('.bline a').nth(50).click().catch(async () => p.locator('.bline a').last().click()); await p.waitForTimeout(800);
  await p.goBack(); await p.waitForTimeout(1200);
  out('bookings.back', { url: p.url(), before: { n1, y1 }, after: { n: await p.locator('.bline').count(), y: await p.evaluate(() => scrollY) } });
  await p.goBack(); await p.waitForTimeout(800);
  out('bookings.back2', p.url());
  // пошук у URL, потім «Назад» — чи синхронізується поле
  await p.goto(`${U}/bookings?tab=upcoming`); await p.waitForSelector('.bline');
  await p.fill('.filters__q input', 'Тренінг'); await p.press('.filters__q input', 'Enter'); await p.waitForTimeout(700);
  const u1 = p.url();
  await p.fill('.filters__q input', 'Воркшоп'); await p.press('.filters__q input', 'Enter'); await p.waitForTimeout(700);
  await p.goBack(); await p.waitForTimeout(700);
  out('bookings.searchBack', { u1, now: p.url(), input: await p.inputValue('.filters__q input').catch(() => '?') });
  await c.close();
});

// 4. Налаштування: дробове число, NaN, незбережені зміни при зміні вкладки
await step('settingsNum', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  await p.goto(`${U}/settings?tab=settings`); await p.waitForSelector('.field-narrow input');
  const inp = p.getByLabel('Норма завантаження залу');
  await inp.click(); await inp.press('Control+a'); await p.keyboard.type('7.5', { delay: 50 });
  const v1 = await inp.inputValue();
  await inp.press('Control+a'); await p.keyboard.type('7,5', { delay: 50 });
  const v2 = await inp.inputValue();
  await inp.press('Control+a'); await p.keyboard.type('abc', { delay: 50 });
  const v3 = await inp.inputValue();
  await p.screenshot({ path: SH + 'wdg-09-settings-nan.png', clip: { x: 0, y: 200, width: 1366, height: 500 } });
  await p.getByRole('tab', { name: 'Заступник' }).click(); await p.waitForTimeout(400);
  await p.getByRole('tab', { name: 'Видимість і строки' }).click(); await p.waitForTimeout(600);
  out('settingsNum', { typed75: v1, typed7comma5: v2, typedAbc: v3, afterTabSwitch: await p.getByLabel('Норма завантаження залу').inputValue() });
  // правила: видалення без підтвердження (лише рахуємо кнопки, не тиснемо)
  await p.goto(`${U}/settings?tab=rules`); await p.waitForSelector('.ab-table');
  out('rules.deleteBtns', await p.locator('button[aria-label^="Видалити"]').count());
  await p.screenshot({ path: SH + 'wdg-10-rules-delete-x.png', clip: { x: 0, y: 60, width: 1366, height: 500 } });
  await c.close();
});

// 5. Меню експорту, дзвоник: клавіатура
await step('menus', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  await p.goto(`${U}/reports`); await p.waitForSelector('.menu-wrap button');
  await p.locator('.menu-wrap button').focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
  const opened = await p.locator('.menu-pop').count();
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  const afterEsc = await p.locator('.menu-pop').count();
  await p.mouse.click(10, 700); await p.waitForTimeout(200);
  const afterOutside = await p.locator('.menu-pop').count();
  out('exportMenu', { opened, afterEsc, afterOutside, linkHref: await p.locator('.menu-link').first().getAttribute('href').catch(() => null) });
  // вкладки звіту в URL?
  await p.locator('.menu-wrap button').click().catch(() => {});
  await p.getByRole('tab', { name: 'Процес і служби' }).click(); const u = p.url(); await p.reload(); await p.waitForSelector('.ab-tab');
  out('reportsTab', { url: u, selectedAfterReload: await p.locator('.ab-tab[aria-selected="true"]').innerText() });
  // дзвоник
  await p.goto(`${U}/today`); await p.waitForSelector('.bell button');
  await p.locator('.bell button').focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
  out('bell', await p.evaluate(() => ({ active: document.activeElement?.className, popRole: document.querySelector('.bell__pop')?.getAttribute('role'), items: document.querySelectorAll('.bell__item').length })));
  await p.screenshot({ path: SH + 'wdg-11-bell-open.png', clip: { x: 700, y: 0, width: 666, height: 600 } });
  await c.close();
});

// 6. Мережа: календар без зв'язку, відправка заявки без зв'язку (чи лишається введене)
await step('network', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  await p.route('**/api/calendar**', (r) => r.abort());
  await p.goto(`${U}/calendar?date=2026-12-22`); await p.waitForTimeout(6000);
  out('net.calendar', { notice: await p.locator('.ab-notice').allInnerTexts(), skel: await p.locator('.ab-skel').count() });
  await p.screenshot({ path: SH + 'wdg-12-calendar-offline.png' });
  await c.close();
});

// 7. Дія «Погодити» з черги: чи є оголошення результату (live), куди йде фокус
await step('approveLive', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  await p.goto(`${U}/today`); await p.waitForSelector('.qitem');
  const live = await p.evaluate(() => [...document.querySelectorAll('[aria-live],[role=status],[role=alert]')].map((e) => e.tagName + ':' + (e.getAttribute('aria-live') || e.getAttribute('role'))));
  const btn = p.getByRole('button', { name: 'Погодити', exact: true }).filter({ hasNot: p.locator('[disabled]') }).first();
  const title = await btn.locator('xpath=ancestor::div[contains(@class,"qitem")]//a').first().innerText();
  await btn.focus(); await btn.click(); await p.waitForTimeout(1500);
  out('approve', { liveRegionsBefore: live, title, active: await p.evaluate(() => document.activeElement?.tagName + ' ' + (document.activeElement?.textContent || '').slice(0, 30)), notice: await p.locator('.ab-notice').allInnerTexts(), stillListed: await p.getByText(title).count() });
  const dis = await p.locator('.qitem button[disabled]').first().getAttribute('title').catch(() => null);
  out('approve.disabledTitle', dis);
  await c.close();
});

await b.close();
