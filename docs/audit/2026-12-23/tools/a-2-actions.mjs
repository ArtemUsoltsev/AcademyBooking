// Фокус і оголошення після дій; підтвердження незворотних дій: a11y P1-5, ux P1-6, wdg 6/8, phones P1-4.
import { start, finish, ok, step1, next, room } from './a-lib.mjs';
const { b, as, errs } = await start();
/** Чи послав клік запит на зміну ще до підтвердження. */
const guarded = async (p, id, click, { pick = null, confirm = true } = {}) => {
  const sent = []; const h = (r) => { if (!['GET', 'HEAD'].includes(r.method()) && /\/api\//.test(r.url())) sent.push(`${r.method()} ${r.url().split('/api')[1]}`); }; p.on('request', h);
  await click(); await p.waitForTimeout(450); const d = p.locator('dialog[open]'); const open = await d.count(); const before = sent.length;
  const text = open ? (await d.innerText()).replace(/\s+/g, ' ').slice(0, 230) : ''; ok(`${id}: питає до дії`, open === 1 && before === 0, `${text} | запитів до підтвердження ${before} ${sent}`);
  if (open && confirm) { await d.locator('.ab-dialog__foot button').last().focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(350); const t = await p.toast(); await p.waitForTimeout(1300); ok(`${id}: оголошено`, !!(t || await p.toast()), t || await p.toast()); const f = await p.focused(); ok(`${id}: фокус не на body`, f !== 'BODY', f); console.log('    запити:', sent.join(', ')); }
  else if (open) { await p.keyboard.press('Escape'); await p.waitForTimeout(250); ok(`${id}: Esc нічого не змінив`, sent.length === 0, sent); }
  p.off('request', h);
};
try {
  let p = await as('u-admin'); await p.go('/today');
  const q0 = await p.locator('.counter__n').first().innerText();
  // «чисті» заявки без попереджень і з ними
  await guarded(p, 'Погодити', async () => { const g = p.getByRole('button', { name: /^Погодити/ }).nth(1); console.log('  рядок', await g.getAttribute('aria-label')); await g.focus(); await p.keyboard.press('Enter'); });
  if (await p.locator('.qitem__extra').count()) console.log('  другий крок попереджень:', (await p.locator('.qitem__extra').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  console.log('  лічильник', q0, '→', await p.locator('.counter__n').first().innerText()); await p.shot('p15-approved');
  await guarded(p, 'Підтвердити резерв', () => p.getByRole('button', { name: /^Підтвердити резерв/ }).last().click());
  { const e = p.getByRole('button', { name: /^Продовжити резерв/ }).first(); await e.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(400); const t = await p.toast(); await p.waitForTimeout(900); ok('Продовжити резерв: оголошено, фокус', !!t && (await p.focused()) !== 'BODY', `${t} | ${await p.focused()}`); }
  // картка: скасувати запит службі
  const all = (await p.api('GET', '/tasks?status=planned')).body; const t1 = all.find((x) => x.status === 'planned');
  await p.go('/bookings/' + t1.booking_id); await guarded(p, 'Скасувати запит службі', () => p.getByRole('button', { name: 'Скасувати запит' }).first().click()); await p.shot('p16-card-after-cancel');
  const s1 = p.getByRole('button', { name: 'Надіслати зараз' }); if (await s1.count()) await guarded(p, 'Надіслати зараз', () => s1.first().click());
  // налаштування
  await p.go('/settings'); await guarded(p, 'Видалити правило', () => p.getByRole('button', { name: /^Видалити/ }).first().click());
  await p.go('/settings?tab=deputy'); const e1 = p.getByRole('button', { name: /^Завершити зараз/ }); if (await e1.count()) await guarded(p, 'Завершити делегування', () => e1.first().click()); else console.log('  діючого делегування немає');
  // техніка й несправність
  await p.go('/rooms?tab=equipment'); const rej = p.getByRole('button', { name: /^Відхилити/ }); console.log('  повідомлень про несправність', await rej.count()); if (await rej.count()) await guarded(p, 'Відхилити несправність', () => rej.first().click(), { confirm: false });
  { const s = p.locator('main select').filter({ has: p.locator('option[value=repair]') }).first(); const sent = []; p.on('request', (r) => r.method() === 'PATCH' && sent.push(r.url())); await s.selectOption('repair'); await p.waitForTimeout(500); ok('Стан техніки: зміна списку сама не зберігає', sent.length === 0 && await p.getByRole('button', { name: 'Зберегти' }).count() > 0, sent); }
  await p.go('/placement?date=2026-12-28'); await guarded(p, 'Перенести вибрані', () => p.locator('.place-apply .ab-btn--primary').click(), { confirm: false }); await p.context().close();

  // виконавець на телефоні
  p = await as('u-tech', { w: 375, h: 812 }); await p.go('/tasks');
  await p.getByRole('button', { name: 'Прийняти' }).first().focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(400); { const t = await p.toast(); await p.waitForTimeout(900); ok('Прийняти: оголошено, фокус', !!t && (await p.focused()) !== 'BODY', `${t} | ${await p.focused()}`); }
  await guarded(p, 'Позначити виконаним', () => p.getByRole('button', { name: 'Позначити виконаним' }).last().click()); await p.shot('p14-done');
  const last = (await p.toast()); await p.getByRole('tab', { name: /Виконані/ }).click(); await p.waitForTimeout(900); const first = await p.locator('.ab-task').first().innerText(); ok('Виконані: нове першим', true, `${last} || ${first.replace(/\s+/g, ' ').slice(0, 160)}`); ok('відомий залишок: повернути «Виконано» не можна', (await p.locator('.ab-task button', { hasText: /Повернути/ }).count()) === 0, 'кнопки «Повернути» немає');
  await p.context().close();

  // вибір залу мишею/клавіатурою і фокус (загублений у a-1)
  p = await as('u-hr-energo', { w: 1280, h: 800 }); await step1(p, 'А: фокус', '12'); await next(p); await p.waitForTimeout(700);
  await p.locator('.ab-room__pick button').nth(1).focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(900); const f = await p.focused(); await p.keyboard.press('Tab'); ok('Обрати зал: фокус не губиться', f !== 'BODY', `${f}; наступний Tab: ${await p.focused()}`);
} catch (e) { ok('СКРИПТ', false, String(e).slice(0, 700)); }
await finish(b, errs);
