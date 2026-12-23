// Повтор: фокус після дії (a11y P1-5, wdg 8) і редагування багатоденної заявки клавіатурою (a11y P0-1).
import { start, finish, ok, iso, B } from './a-lib.mjs';
const { b, as, errs } = await start();
const after = async (p, id) => { const seq = []; for (const ms of [200, 800, 1500]) { await p.waitForTimeout(ms); seq.push(await p.focused()); } await p.keyboard.press('Tab'); ok(id, seq.at(-1) !== 'BODY', `${seq.join(' > ')}; наступний Tab: ${await p.focused()}; оголошено: ${await p.toast()}`); };
try {
  let p = await as('u-catering', { w: 375, h: 812 }); await p.go('/tasks'); const a1 = p.getByRole('button', { name: 'Прийняти' }).first(); if (await a1.count()) { await a1.focus(); await p.keyboard.press('Enter'); await after(p, 'Прийняти, кейтеринг'); }
  await p.context().close();
  p = await as('u-admin'); const all = (await p.api('GET', '/tasks?status=planned')).body.filter((x) => x.status === 'planned');
  for (const x of all.slice(0, 2)) { await p.go('/bookings/' + x.booking_id); await p.getByRole('button', { name: 'Скасувати запит' }).first().focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(400); await p.locator('dialog[open] .ab-dialog__foot button').last().focus(); await p.keyboard.press('Enter'); await after(p, 'Скасувати запит службі'); }
  await p.go('/today'); const r = p.getByRole('button', { name: /^Відхилити/ }).first(); await r.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(400); await p.locator('dialog[open] textarea, dialog[open] input').first().fill('Перевірка'); const s = p.locator('dialog[open] select'); if (await s.count()) await s.selectOption({ index: 1 }); await p.locator('dialog[open] .ab-dialog__foot button').last().focus(); await p.keyboard.press('Enter'); await after(p, 'Відхилити на «Сьогодні»');
  // багатоденна заявка: редагування самою клавіатурою
  const E = ['2027-01-27', '2027-01-28']; const h = await as('u-hr-energo', { w: 1280, h: 800 }); const m = await h.api('POST', '/bookings', { title: 'А: дві дати', event_format: 'Тренінг', company_id: 'co-energo', participants: 12, slots: E.map((d) => ({ start_at: iso(d, '10:00'), end_at: iso(d, '13:00'), room_id: null })) });
  await h.go(`/bookings/${m.body.id}/edit`); const nx = h.locator('.wizard-foot .ab-btn--primary'); if (await h.locator('.slot').count() === 0) { await nx.click(); await h.waitForTimeout(800); }
  const pick = h.locator('.slot__pick'); console.log('  днів', await h.locator('.slot').count(), 'кнопок вибору дня', await pick.count()); for (const i of [1, 0]) { await pick.nth(i).focus(); await h.keyboard.press('Enter'); await h.waitForTimeout(600); const t = await h.locator('#room-pick-h').innerText(); const btn = h.locator('.ab-room__pick button').nth(1 + i); await btn.focus(); await h.keyboard.press('Enter'); await h.waitForTimeout(600); console.log('  ', t, '→', await h.locator('.slot__room').allInnerTexts()); }
  const rooms = await h.locator('.slot__room').allInnerTexts(); ok('P0-1 редагування: різні зали двох днів клавіатурою', new Set(rooms).size === 2 && !rooms.some((x) => /не обрано|підбере/.test(x)), rooms);
} catch (e) { ok('СКРИПТ', false, String(e).slice(0, 700)); }
await finish(b, errs);
