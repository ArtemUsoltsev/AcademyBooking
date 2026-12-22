// P0 і цілі дотику на зібраній версії (8810)
import { chromium, loginAs } from './pw.mjs';
const B = 'http://localhost:8810/booking'; const b = await chromium.launch();
const mk = async (who, vw, touch) => { const c = await b.newContext({ viewport: { width: vw, height: 812 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...(touch ? { isMobile: true, hasTouch: true } : {}) }); await loginAs(c, 8810, who); const p = await c.newPage(); p.setDefaultTimeout(6000); return p; };
try {
  const p = await mk('u-hr-energo', 1280); await p.goto(B + '/bookings'); await p.goto(B + '/new'); await p.waitForLoadState('networkidle');
  await p.getByLabel('Назва заходу').fill('Перевірка P0'); await p.getByLabel('Формат').selectOption({ index: 1 }); await p.getByLabel('Учасників').fill('12');
  await p.locator('.wizard-foot .ab-btn--primary').click(); await p.waitForTimeout(700); console.log('крок', p.url().replace(B, ''));
  // P0 a11y: два дні, зал для дня 1 — лише клавіатурою
  await p.getByRole('button', { name: 'Додати день' }).focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(700);
  const k = p.getByRole('button', { name: /Обрати зал для дня 1/ }); await k.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
  console.log('фокус після вибору дня:', await p.evaluate(() => document.activeElement?.textContent?.slice(0, 60)));
  for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); const t = await p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? ''); if (/^(Обрати|Доручити)/.test(t.trim())) { console.log('натискаю', t); await p.keyboard.press('Enter'); break; } }
  await p.waitForTimeout(700); console.log('слоти:', (await p.locator('.slot').allInnerTexts()).map((t) => t.split('\n').pop()));
  // P0 wdg: «Назад» у браузері не стирає
  await p.goBack(); await p.waitForTimeout(500); console.log('після Назад:', p.url().replace(B, ''), '| назва:', await p.getByLabel('Назва заходу').inputValue());
  await p.goBack(); await p.waitForTimeout(500); console.log('ще Назад: діалог:', await p.locator('dialog[open]').allInnerTexts(), p.url().replace(B, ''));
} catch (e) { console.log('FAIL', e.message.slice(0, 400)); }
for (const [who, u] of [['u-catering', '/tasks'], ['u-tech', '/tasks'], ['u-hr-energo', '/bookings'], ['u-hr-energo', '/new'], ['u-admin', '/today'], ['u-admin', '/placement?date=2026-12-25'], ['u-admin', '/calendar'], ['u-admin', '/settings']]) {
  const p = await mk(who, 375, true); await p.goto(B + u); await p.waitForLoadState('networkidle');
  const small = await p.evaluate(() => [...document.querySelectorAll('main button, main a[href], main select, main input, header button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden' && r.height < 43.5 && !(e.matches('input[type=checkbox],input[type=radio]') && e.closest('label')?.getBoundingClientRect().height >= 43.5); }).map((e) => `${(e.getAttribute('aria-label') ?? e.textContent ?? e.tagName).trim().slice(0, 28)} ${Math.round(e.getBoundingClientRect().height)}`));
  console.log(who, u, 'менші за 44:', small.length, small.slice(0, 6)); await p.context().close();
}
await b.close();
