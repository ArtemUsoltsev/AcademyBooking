// Наскрізна перевірка після виправлень: node final.mjs <сценарій> [ширина]. Сервер 8810 зі свіжою базою і web/dist.
import { chromium, loginAs } from './pw.mjs';
const P = 8810, B = `http://localhost:${P}/booking`, S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/final-';
const [, , sc, w = '1280'] = process.argv; const vw = Number(w), phone = vw < 500;
const b = await chromium.launch();
const errs = [];
async function as(persona) {
  const ctx = await b.newContext({ viewport: { width: vw, height: phone ? 812 : 800 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await loginAs(ctx, P, persona); const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  p.on('response', (r) => r.status() >= 400 && errs.push(`${r.status()} ${r.request().method()} ${r.url()}`));
  return p;
}
const shot = (p, tag, full = true) => p.screenshot({ path: `${S}${sc}-${vw}-${tag}.png`, fullPage: full });
const text = async (p, label, n = 1500) => console.log(`\n--- ${label} (${p.url().replace(B, '')})\n` + (await p.locator('main').first().innerText()).slice(0, n));
const over = async (p, l) => { const o = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (o > 0) console.log(`!! ${l}: ширше екрана на ${o}px`); };
try {
  if (sc === 'pages') {
    const list = { 'u-admin': ['/today', '/calendar', '/placement?date=2026-12-24', '/bookings', '/tasks', '/rooms', '/reports', '/settings', '/mailbox', '/new', '/stand'], 'u-hr-energo': ['/bookings', '/new', '/calendar', '/rooms', '/mailbox'], 'u-catering': ['/tasks', '/mailbox'], 'u-viewer': ['/calendar'] };
    for (const [who, urls] of Object.entries(list)) { const p = await as(who);
      for (const u of urls) { await p.goto(B + u); await p.waitForLoadState('networkidle'); await p.waitForTimeout(300); await over(p, who + u); console.log(who, u, '→', p.url().replace(B, ''), '|', await p.title(), '| h1:', await p.locator('h1').allInnerTexts()); await shot(p, who + u.replace(/\W/g, '_'), false); } }
  }
  if (sc === 'provider') {
    const p = await as('u-catering'); await p.goto(B + '/tasks'); await p.waitForLoadState('networkidle'); await shot(p, '1', false); await text(p, 'tasks');
    const a = p.getByRole('button', { name: 'Прийняти' }).first(); if (await a.count()) { await a.click(); await p.waitForTimeout(1200); console.log('toast:', await p.locator('.ab-toast').allInnerTexts()); await shot(p, '2', false); }
  }
  if (sc === 'placement') {
    const p = await as('u-admin'); await p.goto(B + '/placement?date=' + (process.argv[4] || '2026-12-25')); await p.waitForLoadState('networkidle'); await shot(p, '1'); await text(p, 'placement', 2500); await over(p, 'placement');
    const a = p.locator('main .ab-btn--primary').first(); console.log('primary:', await a.innerText()); await a.click(); await p.waitForTimeout(600);
    const d = p.locator('dialog[open]'); if (await d.count()) { console.log('dialog:', await d.innerText()); await d.locator('button').last().click(); }
    await p.waitForTimeout(1800); console.log('toast:', await p.locator('.ab-toast').allInnerTexts()); await shot(p, '2'); await text(p, 'after', 1500);
  }
  if (sc === 'conflict') {
    const p = await as('u-hr-grids'); await p.goto(B + '/new'); await p.waitForLoadState('networkidle');
    const next = () => p.locator('.wizard-foot .ab-btn--primary').click();
    await p.getByLabel('Назва заходу').fill('Перевірка «Конфлікт»'); await p.getByLabel('Формат').selectOption({ index: 1 }); await p.getByLabel('Учасників').fill('30');
    await next(); await p.waitForTimeout(800);
    await p.locator('input[type=date]').first().fill('2026-12-24'); await p.locator('.slot select').nth(0).selectOption('09:30'); await p.locator('.slot select').nth(1).selectOption('15:00'); await p.waitForTimeout(1200);
    await shot(p, '1-pick'); await text(p, 'вибір залу', 1800);
    await p.locator('.ab-room').filter({ has: p.getByRole('heading', { name: 'Excellence', exact: true }) }).getByRole('button').first().click(); await p.waitForTimeout(900);
    await next(); await p.waitForTimeout(700); await next(); await p.waitForTimeout(1200); await shot(p, '2-review'); await text(p, 'перевірка', 1800); await over(p, 'review');
    await next(); await p.waitForTimeout(1500); const d = p.locator('dialog[open]'); if (await d.count()) { console.log('dialog:', await d.innerText()); await d.locator('button').last().click(); await p.waitForTimeout(1500); }
    await shot(p, '3-card'); await text(p, 'картка', 1800); await over(p, 'card'); const url = p.url();
    const a = await as('u-admin'); await a.goto(url); await a.waitForLoadState('networkidle'); await shot(a, '4-admin'); await text(a, 'адміністратор', 900);
  }
  if (sc === 'supplier') {
    const p = await as('u-admin'); await p.goto(B + '/tasks'); await p.waitForLoadState('networkidle');
    const o = p.getByRole('button', { name: /Замовити в постачальника/ }).first(); console.log('кнопок:', await o.count()); await o.click(); await p.waitForTimeout(700);
    const d = p.locator('.ab-task, article').filter({ has: p.getByRole('button', { name: 'Закрити', exact: true }) }).last(); console.log('форма:', await d.innerText());
    await d.getByText(/постачальник/i).filter({ visible: true }).first().click(); await p.waitForTimeout(300); await shot(p, '1', false);
    await d.locator('select').first().selectOption({ index: 1 }); await d.getByRole('button', { name: /Переглянути лист/ }).click(); await p.waitForTimeout(1000); console.log('лист:', await d.innerText(), await d.locator('textarea').evaluateAll((x) => x.map((t) => t.value))); await shot(p, '2', false);
    await d.getByRole('button', { name: /Надіслати замовлення/ }).click(); await p.waitForTimeout(1500); console.log('toast:', await p.locator('.ab-toast').allInnerTexts());
  }
} catch (e) { console.log('FAIL', e.message.slice(0, 600)); }
console.log('ERRORS', [...new Set(errs)]);
await b.close();
