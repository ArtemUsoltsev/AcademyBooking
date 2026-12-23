// Клавіатура й фокус: a11y P0-1/P1-1/P1-2/P1-3/P1-5, wdg 2/3/5/8/11.
import { start, finish, ok, step1, next, day } from './a-lib.mjs';
const { b, as, errs } = await start();
const vis = (p) => p.evaluate(() => { const c = getComputedStyle(document.activeElement); return { o: `${c.outlineStyle} ${c.outlineWidth} ${c.outlineColor} off ${c.outlineOffset}`, ok: c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2, fv: document.activeElement.matches(':focus-visible') }; });
const tabTo = async (p, sel, max = 80) => { for (let i = 0; i < max; i++) { await p.keyboard.press('Tab'); if (await p.evaluate((s) => document.activeElement?.matches(s), sel)) return true; } return false; };
try {
  // --- P0: зал для іншого дня самою клавіатурою (без focus() зі скрипта: лише Tab)
  let p = await as('u-hr-energo', { w: 1280, h: 800 }); await step1(p, 'А: два дні', '12'); await next(p); await p.waitForTimeout(700);
  await p.locator('input[type=date]').first().fill(day(20));
  await p.waitForTimeout(500); await p.getByRole('button', { name: 'Додати день' }).focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(700);
  const head = () => p.locator('#room-pick-h').innerText();
  console.log('після «Додати день»:', await head());
  ok('P0-1 Tab до кнопки дня 1', await tabTo(p, '.slot:nth-child(1) .slot__pick'), await p.focused());
  await p.keyboard.press('Enter'); await p.waitForTimeout(600);
  ok('P0-1 підбір перейшов на день 1', /дня 1/.test(await head()), await head()); console.log('фокус:', await p.focused());
  ok('P0-1 Tab до «Обрати»', await tabTo(p, '.ab-room:nth-child(3) .ab-room__pick button', 12), await p.focused());
  await p.keyboard.press('Enter'); await p.waitForTimeout(800); console.log('фокус після вибору:', await p.focused());
  const rooms = async () => (await p.locator('.slot__room').allInnerTexts());
  const r1 = await rooms(); ok('P0-1 зал дня 1 обрано, день 2 без змін', !/не обрано/.test(r1[0]) && /не обрано/.test(r1[1]), r1);
  await p.shot('p01-two-days', true);
  // зміна поля дня 2 клавіатурою теж перемикає
  await p.locator('.slot').nth(1).locator('select').nth(1).focus(); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(500); ok('P0-1 зміна часу дня 2 перемикає підбір', /дня 2/.test(await head()), await head());
  await p.context().close();

  // --- фокус видно
  p = await as('u-admin'); await p.go('/calendar?date=2026-12-28');
  for (const [n, sel] of [['сегмент', '.ab-seg button'], ['подія «резерв сплив»', '.ab-ev.is-review']]) { const got = await tabTo(p, sel, 90); ok(`P1-1 фокус: ${n}`, got && (await vis(p)).ok, (await vis(p)).o); if (/подія/.test(n)) await p.shot('p11-review-focus'); }
  await p.go('/calendar?date=2026-12-28&view=week'); ok('P1-1 фокус: день тижня', await tabTo(p, '.week__day') && (await vis(p)).ok, (await vis(p)).o); await p.shot('p11-week-focus');
  await p.go('/settings'); ok('P1-1 фокус: вкладка', await tabTo(p, '.ab-tab') && (await vis(p)).ok, (await vis(p)).o); await p.shot('p11-tab-focus');
  await p.go('/today'); await p.locator('header button[aria-label^="Сповіщення"]').focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
  ok('P1-1 фокус: пункт сповіщень', await tabTo(p, '.ab-menu a, .ab-menu button', 8) && (await vis(p)).ok, `${(await vis(p)).o} ${await p.focused()}`);
  await p.keyboard.press('Escape');
  await p.go('/new'); await p.getByRole('button', { name: 'Ноутбук' }).first().click().catch(() => {}); if (await p.locator('.ab-stepper button').count()) ok('P1-1 фокус: лічильник', await tabTo(p, '.ab-stepper button', 5) && (await vis(p)).ok, (await vis(p)).o); else console.log('лічильника немає', await p.locator('.eq-choice').allInnerTexts());

  // --- P1-3/5: назва діалогу, дублі id; P1-5/8: фокус і оголошення після дії
  await p.go('/today');
  const dup = await p.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return { dialogs: document.querySelectorAll('dialog').length, dup: [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))], live: document.querySelectorAll('[role=status],[aria-live]').length }; });
  ok('wdg5 дублів id і зайвих діалогів немає', dup.dialogs <= 3 && !dup.dup.length, dup);
  await p.getByRole('button', { name: /^Відхилити/ }).first().click(); await p.waitForTimeout(300);
  const named = await p.locator('dialog[open]').ariaSnapshot(); ok('P1-3 діалог має назву', /^- dialog "Відхилити заявку"/.test(named), named.split('\n')[0]); await p.keyboard.press('Escape'); await p.waitForTimeout(200); console.log('фокус після Esc:', await p.focused());
  const names = {};
  await p.go('/today'); const hold = p.getByRole('button', { name: /^Скасувати резерв/ }).first(); await hold.click(); await p.waitForTimeout(300); names.cancel = (await p.locator('dialog[open]').ariaSnapshot()).split('\n')[0]; await p.keyboard.press('Escape');
  const g = p.getByRole('button', { name: /^Погодити/ }).first(); const gname = await g.getAttribute('aria-label'); await g.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(400); names.confirm = (await p.locator('dialog[open]').ariaSnapshot()).split('\n')[0]; console.log('назви діалогів', names); ok('P1-3 інші діалоги', Object.values(names).every((x) => /dialog "/.test(x)), names);
  await p.shot('p16-confirm'); await p.keyboard.press('Enter'); await p.waitForTimeout(250); const stat = await p.locator('.ab-toasts').innerText(); await p.waitForTimeout(1200);
  const f = await p.focused(); ok('P1-5 після «Погодити» фокус не на body', f !== 'BODY', `${gname} → ${f}`); ok('P1-5 результат оголошено', /погоджено/i.test(stat + (await p.toast())), stat || await p.toast()); await p.shot('p15-after-approve');
  await p.context().close();

  // --- закрите меню на телефоні
  for (const w of [375, 683]) { p = await as('u-hr-energo', { w, h: 800, touch: w < 500 }); await p.go('/bookings'); const seq = []; for (let i = 0; i < 9; i++) { await p.keyboard.press('Tab'); seq.push(await p.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(); return `${(e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 22)}${r.right <= 0 || e.closest('.app__side') ? ' [МЕНЮ/ЗА ЕКРАНОМ]' : ''}`; })); } ok(`P1-2 закрите меню поза Tab, ${w}px`, !seq.some((s) => /МЕНЮ/.test(s)), seq);
    await p.locator('header button[aria-label="Меню"]').click(); await p.waitForTimeout(400); console.log('відкрите меню, фокус:', await p.focused()); await p.keyboard.press('Escape'); await p.waitForTimeout(300); console.log('після Esc:', await p.focused()); await p.context().close(); }
} catch (e) { ok('СКРИПТ', false, String(e).slice(0, 700)); }
await finish(b, errs);
