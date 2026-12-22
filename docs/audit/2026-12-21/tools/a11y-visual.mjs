// Видимий фокус (знімки до/після), мобільне меню, відновлення 320 px / 200 %, цілі дотику 375×812
import { chromium, loginAs } from './pw.mjs';
const P = 8804, U = `http://localhost:${P}/booking`;
const b = await chromium.launch();
const go = async (page, p) => { await page.goto(U + p, { waitUntil: 'networkidle' }); await page.waitForTimeout(600); };
async function shotFocus(page, loc, name, pad = 12) {
  await page.keyboard.press('Shift'); await loc.focus(); await page.waitForTimeout(150);
  const bb = await loc.boundingBox();
  const clip = { x: Math.max(0, bb.x - pad), y: Math.max(0, bb.y - pad), width: bb.width + pad * 2, height: bb.height + pad * 2 };
  await page.screenshot({ path: `../shots/a11y-focus-${name}.png`, clip });
  const st = await loc.evaluate((e) => { const c = getComputedStyle(e); return `${e.matches(':focus-visible')} outline:${c.outlineStyle} ${c.outlineWidth} ${c.outlineColor} shadow:${c.boxShadow} bg:${c.backgroundColor}`; });
  await page.evaluate(() => document.activeElement.blur());
  await page.screenshot({ path: `../shots/a11y-focus-${name}-off.png`, clip });
  console.log('focus', name, st);
}
{ const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } }); await loginAs(ctx, P, 'u-admin'); const page = await ctx.newPage();
  await go(page, '/calendar?date=2026-12-24');
  await shotFocus(page, page.getByRole('button', { name: 'Тиждень' }), 'seg-week');
  await shotFocus(page, page.locator('.toolbar__date input'), 'date-input');
  await shotFocus(page, page.locator('a.ab-ev.is-review').first(), 'ev-review', 16);
  await shotFocus(page, page.locator('a.ab-ev--confirmed').first(), 'ev-confirmed', 16);
  await page.screenshot({ path: '../shots/a11y-calendar-day.png' });
  await go(page, '/calendar?date=2026-12-24&view=week');
  await shotFocus(page, page.locator('.week__day').first(), 'week-day');
  await go(page, '/settings');
  await shotFocus(page, page.getByRole('tab', { name: 'Заступник' }), 'tab');
  // стрілки у вкладках
  await page.getByRole('tab', { name: 'Без погодження' }).focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200);
  console.log('tabs ArrowRight ->', await page.evaluate(() => document.activeElement?.textContent), '| tabpanel:', await page.locator('[role=tabpanel]').count(), '| aria-controls:', await page.locator('[role=tab][aria-controls]').count(), '| tabindex -1:', await page.locator('[role=tab][tabindex="-1"]').count());
  await go(page, '/today');
  await page.getByRole('button', { name: /Сповіщення/ }).click(); await page.waitForTimeout(300);
  await shotFocus(page, page.locator('.bell__item').nth(1), 'bell-item', 6);
  await go(page, '/reports');
  await page.screenshot({ path: '../shots/a11y-reports.png', fullPage: true });
  const heat = await page.evaluate(() => [...document.querySelectorAll('.heat td')].map((td) => parseFloat(td.style.getPropertyValue('--v'))));
  console.log('heat cells', heat.length, 'in fail band 0.38..0.58:', heat.filter((v) => v > 0.38 && v < 0.58).length);
  await page.getByRole('button', { name: /Вивантажити/ }).click(); await page.waitForTimeout(200);
  console.log('export menu focus:', await page.evaluate(() => document.activeElement?.textContent?.trim()));
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  console.log('export menu open after Esc:', await page.locator('.menu-pop').count());
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  console.log('after 2 Tabs in menu:', await page.evaluate(() => document.activeElement?.textContent?.trim()), 'menu open:', await page.locator('.menu-pop').count());
  // документ title на різних маршрутах
  const titles = [];
  for (const p of ['/today', '/calendar', '/bookings', '/settings']) { await go(page, p); titles.push(await page.title()); }
  console.log('titles:', titles.join(' | '));
  // заголовки й орієнтири /today
  await go(page, '/today');
  console.log('headings /today:', (await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4')].map((h) => h.tagName + ':' + h.textContent.trim().slice(0, 30)))).join(' | '));
  console.log('landmarks:', await page.evaluate(() => [...document.querySelectorAll('header,nav,main,aside,footer,[role=banner],[role=navigation],[role=main],[role=search]')].map((e) => e.tagName + (e.getAttribute('aria-label') ? `[${e.getAttribute('aria-label')}]` : '')).join(' ')));
  console.log('skip link:', await page.evaluate(() => !!document.querySelector('a[href="#main"]')));
  await ctx.close(); }

// мобільне меню
{ const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true }); await loginAs(ctx, P, 'u-hr-energo'); const page = await ctx.newPage();
  await go(page, '/bookings');
  const burger = page.getByRole('button', { name: 'Меню' });
  await burger.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(400);
  await page.screenshot({ path: '../shots/a11y-mobile-menu-open.png' });
  const seq = [];
  for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); seq.push(await page.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); const inSide = !!e.closest('.app__side'); return `${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 22)}${inSide ? '[menu]' : ''}${r.right < 0 || r.left > innerWidth ? '[OFFSCREEN]' : ''}`; })); }
  console.log('mobile menu open, Tab:', seq.join(' > '));
  console.log('main inert?', await page.evaluate(() => document.querySelector('.app__main').inert || document.querySelector('.app__main').getAttribute('aria-hidden')));
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  console.log('after Esc focus:', await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.tagName));
  // меню закрите: чи ховається від Tab
  await go(page, '/bookings');
  const seq2 = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); seq2.push(await page.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return `${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 18)}${r.right <= 0 || r.left >= innerWidth ? '[OFFSCREEN]' : ''}`; })); }
  console.log('mobile menu closed, Tab:', seq2.join(' > '));
  await ctx.close(); }
await b.close();
