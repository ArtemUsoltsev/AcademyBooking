// web-design-guidelines: живі перевірки на :8803. node wdg-checks1.mjs
import { chromium, loginAs } from './pw.mjs';
const P = 8803, U = `http://localhost:${P}/booking`;
const SH = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const out = (k, v) => console.log(JSON.stringify({ k, v }));
const b = await chromium.launch();

async function ctxFor(persona, vp = { width: 1366, height: 768 }, extra = {}) {
  const c = await b.newContext({ viewport: vp, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...extra });
  await loginAs(c, P, persona);
  return c;
}
const step = async (name, fn) => { try { await fn(); } catch (e) { out(name + ':ERR', String(e).slice(0, 300)); } };

// 1. Видимий фокус на вкладках, сегментах, степері, заголовках днів тижня
await step('focus', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  await p.goto(`${U}/calendar`); await p.waitForSelector('.ab-seg');
  const probe = async (sel) => {
    const el = p.locator(sel).first();
    await el.focus(); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab');
    return p.evaluate((s) => { const e = document.activeElement; const cs = getComputedStyle(e); return { tag: e.tagName, cls: e.className, txt: e.textContent?.trim().slice(0, 20), outline: cs.outlineStyle + ' ' + cs.outlineWidth, shadow: cs.boxShadow, bg: cs.backgroundColor, matches: e.matches(s) }; }, sel);
  };
  out('focus.seg', await probe('.ab-seg button'));
  await p.locator('.ab-seg button').first().focus(); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab');
  await p.screenshot({ path: SH + 'wdg-01-seg-focus.png', clip: { x: 0, y: 60, width: 1366, height: 200 } });
  await p.goto(`${U}/bookings`); await p.waitForSelector('.ab-tab');
  out('focus.tab', await probe('.ab-tab'));
  await p.screenshot({ path: SH + 'wdg-02-tab-focus.png', clip: { x: 0, y: 60, width: 1366, height: 260 } });
  await p.goto(`${U}/calendar?view=week`); await p.waitForSelector('.week__day');
  out('focus.weekday', await probe('.week__day'));
  // кнопки на ab-btn і ab-iconbtn для порівняння
  await p.goto(`${U}/today`); await p.waitForSelector('.counter');
  out('focus.counter', await probe('.counter'));
  await c.close();
});

// 2. Мобільне меню: закрите, але фокусоване?
await step('mobileNav', async () => {
  const c = await ctxFor('u-hr-energo', { width: 375, height: 812 }); const p = await c.newPage();
  await p.goto(`${U}/bookings`); await p.waitForSelector('h1');
  const seq = [];
  for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); seq.push(await p.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return `${e.tagName}.${(e.className||'').toString().slice(0,20)} "${(e.textContent||e.getAttribute('aria-label')||'').trim().slice(0,22)}" x=${Math.round(r.x)} inSide=${!!e.closest('.app__side')}`; })); }
  out('mobileNav.tabSeq', seq);
  await p.screenshot({ path: SH + 'wdg-03-mobile-hidden-nav-focus.png' });
  // бургер: aria-controls, фокус після відкриття
  await p.click('.app__burger');
  out('mobileNav.afterOpen', await p.evaluate(() => ({ active: document.activeElement?.className, controls: document.querySelector('.app__burger')?.getAttribute('aria-controls') })));
  await c.close();
});

// 3. Майстер заявки: помилки, фокус, «Назад» у браузері, втрата введеного
await step('wizard', async () => {
  const c = await ctxFor('u-hr-energo', { width: 375, height: 812 }); const p = await c.newPage();
  await p.goto(`${U}/bookings`); await p.waitForSelector('h1');
  await p.goto(`${U}/new`); await p.waitForSelector('.wizard-foot');
  out('wizard.formTags', await p.evaluate(() => ({ forms: document.querySelectorAll('form').length, inputs: [...document.querySelectorAll('input,select,textarea')].map((e) => ({ n: e.getAttribute('name'), t: e.getAttribute('type'), ac: e.getAttribute('autocomplete'), im: e.getAttribute('inputmode'), ekh: e.getAttribute('enterkeyhint'), fs: getComputedStyle(e).fontSize })) })));
  // очистити учасників і натиснути «Далі»
  const part = p.getByLabel('Учасників'); await part.fill('');
  await p.getByRole('button', { name: /Далі/ }).click(); await p.waitForTimeout(300);
  out('wizard.afterInvalidNext', await p.evaluate(() => {
    const a = document.activeElement; const errs = [...document.querySelectorAll('.ab-error')].map((e) => e.textContent);
    const inv = [...document.querySelectorAll('input,select')].map((e) => ({ id: e.id, invalid: e.getAttribute('aria-invalid'), describedby: e.getAttribute('aria-describedby') })).filter((x) => x.id);
    const firstErr = document.querySelector('.ab-error'); const r = firstErr?.getBoundingClientRect();
    return { active: a?.tagName + ' ' + a?.textContent?.slice(0, 30), errs, inv, firstErrTop: r?.top, vh: innerHeight, scrollY };
  }));
  await p.screenshot({ path: SH + 'wdg-04-wizard-invalid-phone.png' });
  // Enter у полі назви — чи відправляє крок?
  await p.getByLabel('Назва заходу').fill('Тест Enter'); await p.getByLabel('Назва заходу').press('Enter'); await p.waitForTimeout(200);
  out('wizard.enterInTitle', await p.evaluate(() => document.querySelector('[aria-current="step"]')?.textContent));
  // заповнити крок 1 і перейти на крок 2
  await part.fill('25');
  await p.getByLabel('Формат').selectOption({ index: 1 });
  await p.getByRole('button', { name: /Далі/ }).click(); await p.waitForTimeout(500);
  out('wizard.urlStep2', p.url());
  out('wizard.stepNow', await p.evaluate(() => document.querySelector('[aria-current="step"]')?.textContent));
  await p.goBack(); await p.waitForTimeout(800);
  out('wizard.afterBack', { url: p.url(), h1: await p.locator('h1').first().innerText() });
  await p.goForward(); await p.waitForTimeout(800);
  out('wizard.afterForward', { url: p.url(), title: await p.getByLabel('Назва заходу').inputValue().catch(() => 'немає поля') });
  await p.screenshot({ path: SH + 'wdg-05-wizard-after-back-forward.png' });
  await c.close();
});

// 4. Діалоги: доступна назва, фокус, Enter
await step('dialog', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  await p.goto(`${U}/today`); await p.waitForSelector('.qitem');
  out('dialog.count', await p.evaluate(() => ({ dialogs: document.querySelectorAll('dialog').length, ids: [...document.querySelectorAll('dialog')].map((d) => d.getAttribute('aria-labelledby')).slice(0, 4) })));
  await p.getByRole('button', { name: 'Відхилити', exact: true }).first().click();
  await p.waitForSelector('dialog[open]');
  out('dialog.open', await p.evaluate(() => { const d = document.querySelector('dialog[open]'); const ids = (d.getAttribute('aria-labelledby') || '').split(/\s+/); return { labelledby: d.getAttribute('aria-labelledby'), resolved: ids.map((i) => !!document.getElementById(i)), active: document.activeElement?.tagName + ' ' + (document.activeElement?.textContent || '').slice(0, 20) }; }));
  const snap = await p.locator('dialog[open]').ariaSnapshot().catch((e) => String(e));
  out('dialog.aria', snap.slice(0, 300));
  await p.keyboard.press('Tab');
  await p.screenshot({ path: SH + 'wdg-06-reject-dialog.png' });
  await p.keyboard.press('Escape');
  await c.close();
});

// 5. Невалідна дата в URL календаря і розміщення
await step('badDate', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await p.goto(`${U}/calendar?date=2026-13-45`); await p.waitForTimeout(1500);
  out('badDate.calendar', { h: await p.locator('h1,h2,h3').allInnerTexts(), errs });
  await p.screenshot({ path: SH + 'wdg-07-calendar-bad-date.png' });
  await p.goto(`${U}/placement?date=abc`); await p.waitForTimeout(1500);
  out('badDate.placement', { h: await p.locator('h1,h2,h3').allInnerTexts(), errs });
  await c.close();
});

await b.close();
