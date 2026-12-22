// Клавіатурні сценарії: куди дівається фокус після дії, вибір дня у формі, розміщення дня
import { chromium, loginAs } from './pw.mjs';
const P = 8804, U = `http://localhost:${P}/booking`;
const b = await chromium.launch();
const go = async (page, p) => { await page.goto(U + p, { waitUntil: 'networkidle' }); await page.waitForTimeout(700); };
const act = (page) => page.evaluate(() => { const e = document.activeElement; return e === document.body ? 'BODY' : `${e.tagName.toLowerCase()} «${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40)}»`; });
const live = (page) => page.evaluate(() => [...document.querySelectorAll('[role=status],[role=alert],[aria-live]')].map((x) => `${x.getAttribute('role') || 'live=' + x.getAttribute('aria-live')}: ${x.textContent.trim().slice(0, 60)}`));

// 1. Виконавець: «Прийняти» з клавіатури
{ const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true }); await loginAs(ctx, P, 'u-catering'); const page = await ctx.newPage();
  await go(page, '/tasks');
  const btn = page.getByRole('button', { name: /^Прийняти/ }).first();
  await btn.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
  console.log('tasks: after Enter on Прийняти focus =', await act(page), '| live:', JSON.stringify(await live(page)));
  await page.screenshot({ path: '../shots/a11y-tasks-after-accept.png' });
  await ctx.close(); }

// 2. Адмін: «Підтвердити» резерв на «Сьогодні»
{ const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } }); await loginAs(ctx, P, 'u-admin'); const page = await ctx.newPage();
  await go(page, '/today');
  const btn = page.getByRole('button', { name: 'Погодити' }).first();
  await btn.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
  console.log('today: after Enter on Погодити focus =', await act(page), '| live:', JSON.stringify(await live(page)));
  // 3. Розміщення дня: чекбокс і «Перенести вибрані»
  await go(page, '/placement?date=2026-12-24');
  const cb = page.locator('table input[type=checkbox]').first();
  console.log('placement checkbox name:', await cb.getAttribute('aria-label'));
  await cb.focus(); await page.keyboard.press('Space'); await page.waitForTimeout(200);
  console.log('placement: Space toggles ->', await cb.isChecked());
  await page.keyboard.press('Space');
  const apply = page.getByRole('button', { name: /Перенести вибрані/ });
  await apply.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(2500);
  console.log('placement: after apply focus =', await act(page), '| live:', JSON.stringify(await live(page)), '| notice:', await page.locator('.ab-notice--success').count());
  await page.screenshot({ path: '../shots/a11y-placement-after-apply.png', fullPage: true });
  // календар: чи є в доріжці щось фокусоване для створення заявки
  await go(page, '/calendar?date=2026-12-28');
  console.log('calendar lanes focusable:', await page.locator('.ab-cal__lane[tabindex], .ab-cal__lane button').count(), '| pickable lanes:', await page.locator('.ab-cal__lane.is-pickable').count());
  await ctx.close(); }

// 4. Замовник: два дні у формі, повернутися клавіатурою до вибору залу для дня 1
{ const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } }); await loginAs(ctx, P, 'u-hr-energo'); const page = await ctx.newPage();
  await go(page, '/new');
  await page.getByLabel(/Назва/).first().fill('Тест доступності');
  await page.locator('select').first().selectOption({ index: 1 });
  await page.getByRole('button', { name: /^Далі/ }).click(); await page.waitForTimeout(1200);
  const heading = () => page.locator('h3', { hasText: 'Зал для дня' }).innerText();
  console.log('form: picker for', await heading());
  await page.getByRole('button', { name: 'Додати день' }).click(); await page.waitForTimeout(800);
  console.log('form: after Додати день picker for', await heading());
  // клавіатурою: фокус у поле дати дня 1, змінити час стрілками
  const d1 = page.locator('.slot').first().locator('select').first();
  await d1.focus(); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(800);
  console.log('form: after keyboard change in day 1, picker for', await heading());
  await page.locator('.slot').first().locator('input[type=date]').focus(); await page.keyboard.press('Tab'); await page.waitForTimeout(300);
  console.log('form: after Tab through day 1, picker for', await heading());
  await page.screenshot({ path: '../shots/a11y-new-two-days.png', fullPage: true });
  await page.locator('.slot').first().click({ position: { x: 5, y: 5 } }); await page.waitForTimeout(500);
  console.log('form: after mouse click on day 1, picker for', await heading());
  await ctx.close(); }
await b.close();
