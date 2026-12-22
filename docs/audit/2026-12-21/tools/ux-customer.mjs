// ux-heuristics: замовник подає заявки (з залом + послуги; без залу; з конфліктом), потім стежить за статусом
import { chromium, loginAs } from './pw.mjs';
const P = 8801, B = `http://localhost:${P}/booking`, S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const persona = process.argv[2] || 'u-hr-grids', vpw = Number(process.argv[3] || 1280), vph = Number(process.argv[4] || 720);
const variant = process.argv[5] || 'room'; // room | any | conflict
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: vpw, height: vph }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...(vpw < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
await loginAs(ctx, P, persona);
const p = await ctx.newPage();
const errs = []; p.on('pageerror', e => errs.push(String(e)));
let n = 0;
const shot = async (tag, full = true) => { const f = `ux-cust-${process.env.TAG || ""}${variant}-${vpw}-${String(++n).padStart(2, '0')}-${tag}.png`; await p.screenshot({ path: S + f, fullPage: full }); console.log('SHOT', f); };
const txt = async (label) => console.log(`\n--- ${label} (${p.url()})\n` + (await p.locator('main, .page').first().innerText()).slice(0, 2200));
await p.goto(B + '/new'); await p.waitForTimeout(1200);
await shot('step1-empty', false);
// спроба далі без заповнення
await p.getByRole('button', { name: /^Далі/ }).click(); await p.waitForTimeout(400);
await shot('step1-errors'); await txt('step1 errors');
await p.getByLabel('Назва заходу').fill(variant === 'conflict' ? 'Тренінг «Конфлікт тест»' : variant === 'any' ? 'Нарада «Без залу тест»' : 'Тренінг «Аудит UX»');
await p.getByLabel('Формат').selectOption({ index: 1 });
await p.getByLabel('Учасників').fill('30');
await p.getByRole('button', { name: /^Далі/ }).click(); await p.waitForTimeout(1500);
// крок 2
const date = variant === 'conflict' ? '2026-12-24' : '2026-12-29';
await p.locator('input[type=date]').first().fill(date);
if (variant === 'conflict') { await p.locator('.slot select').nth(0).selectOption('09:30'); await p.locator('.slot select').nth(1).selectOption('15:00'); }
await p.waitForTimeout(1500);
await shot('step2-picker'); await txt('step2');
if (variant === 'any') await p.getByRole('button', { name: 'Доручити' }).click();
else if (variant === 'conflict') { await p.locator('.ab-room').filter({ has: p.getByRole('heading', { name: 'Excellence', exact: true }) }).getByRole('button').click(); }
else await p.getByRole('button', { name: 'Обрати', exact: true }).first().click();
await p.waitForTimeout(1500);
await shot('step2-picked'); await txt('step2 picked');
await p.getByRole('button', { name: /^Далі/ }).click(); await p.waitForTimeout(1200);
await txt('step3');
// послуги: кава-брейк і канцелярія
const svc = p.locator('.ab-service');
console.log('services:', await svc.count());
const coffee = p.locator('.ab-service', { hasText: /Кава-брейк стандарт/ }).locator('input[type=checkbox]');
if (await coffee.count()) { await coffee.first().check(); await p.waitForTimeout(400); if (process.argv[6] !== 'notime') { await p.locator('.ab-service', { hasText: /Кава-брейк стандарт/ }).locator('select').first().selectOption('11:15'); await p.waitForTimeout(800); } }
const stat = p.locator('.ab-service', { hasText: /Блокнот|Ручк|Канцеляр/ }).locator('input[type=checkbox]');
if (await stat.count()) { await stat.first().check(); }
await p.waitForTimeout(1500);
await shot('step3-services'); await txt('step3 after');
await p.getByRole('button', { name: /^Далі/ }).click(); await p.waitForTimeout(1800);
await shot('step4-review'); await txt('step4');
const submit = p.locator('.wizard-foot .ab-btn--primary');
console.log('submit label:', await submit.innerText(), 'disabled:', await submit.isDisabled());
if (!(await submit.isDisabled())) {
  await submit.click(); await p.waitForTimeout(2500);
  await shot('after-submit'); await txt('after submit');
  // якщо попросили підтвердити попередження
  const yes = p.getByRole('button', { name: 'Так, надіслати' });
  if (await yes.count()) { await yes.click(); await p.waitForTimeout(2500); await shot('after-ack'); await txt('after ack'); }
}
console.log('url', p.url());
await p.goto(B + '/bookings'); await p.waitForTimeout(1500); await shot('my-bookings'); await txt('my bookings');
await p.goto(B + '/today'); await p.waitForTimeout(1500); await shot('today'); await txt('today');
if (errs.length) console.log('ERRORS', errs);
await b.close();
