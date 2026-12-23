// Доповнення до сценаріїв 1–2: запит замовника на зміну після погодження (11-lifecycle.md, розділ 2).
import { scenario, wizard, workday, freeDay, make, slot, mails, get, expect, RUN } from './e-lib.mjs';
await scenario('s14', async (T) => {
  const hr = await T.as('u-hr-grids'), adm = await T.as('u-admin'), trd = await T.as('u-hr-trading'); const w = wizard(hr);
  const d = await freeDay(adm, ['room-218-1', 'room-218-2', 'room-218-3', 'room-218'], workday(15)), title = `Зміна залу ${RUN}`;
  const b = await make(hr, { title, participants: 20, slots: [slot('room-218-1', d, '10:00', '12:00')], equipment: [{ equipment_type_id: 'eq-flipchart', quantity: 1 }] }); await adm.api('POST', `/bookings/${b.id}/approve`, { acknowledge_warnings: true });
  T.step('Замовник просить інший зал');
  await hr.go(`/bookings/${b.id}`); await hr.press(hr.getByRole('link', { name: 'Змінити заявку' })); await hr.waitForURL(/edit/); await hr.settle();
  await hr.press(hr.getByRole('button', { name: /Коли і де/ }).first()); await w.roomsReady(); await w.pick('218.3'); await w.next('Послуги'); await w.next('Перевірка');
  await hr.getByLabel('Причина зміни').fill('Потрібен зал ближче до виходу'); T.note('кнопка', await w.submitBtn().innerText()); await w.submit();
  T.note('замовник', (await hr.text()).match(/Запити на зміну[\s\S]{0,300}/)?.[0]);
  T.step('Адміністратор'); T.note('лист', (await mails(adm, 'u-admin', title)).map((m) => m.subject + ' :: ' + m.text.slice(0, 350))[0]);
  await adm.go(`/bookings/${b.id}`); const p = adm.locator('.cr').first(); await expect(p).toContainText('218.').catch(() => {}); const t = await p.innerText(); T.note('запит на картці', t); T.ok('адміністратор бачить, який зал просять', /218\.3/.test(t)); await adm.shot('1-change', true);
  await adm.go('/'); T.note('рядок на «Сьогодні»', (await adm.text()).match(new RegExp(`[^\\n]*${title}[\\s\\S]{0,250}`))?.[0]);
  await adm.go(`/bookings/${b.id}`); await adm.press(p.getByRole('button', { name: 'Погодити зміну' })); await adm.press(adm.dialog('Погодити зміну?').getByRole('button', { name: 'Погодити зміну' })); await expect.poll(async () => (await get(adm, b.id)).slots[0].room_id).toBe('room-218-3'); T.ok('зал змінено після погодження', true);
  T.note('лист замовнику', (await mails(adm, 'u-hr-grids', title)).map((m) => m.subject + ' :: ' + m.text.slice(0, 250))[0]);
  T.step('Зайнятий зал: форма і сервер'); const x = await make(trd, { title: `Зайняв 218.2 ${RUN}`, participants: 20, slots: [slot('room-218-2', d, '10:00', '12:00')] }); await adm.api('POST', `/bookings/${x.id}/approve`, { acknowledge_warnings: true });
  await hr.go(`/bookings/${b.id}/edit`); await hr.press(hr.getByRole('button', { name: /Коли і де/ }).first()); await w.roomsReady(); await w.pick('218.2'); await w.next('Послуги'); await w.next('Перевірка');
  T.note('перевірка', (await hr.locator('.ab-notice').allInnerTexts()).join('|')); const en = await w.submitBtn().isEnabled(); T.note('кнопка активна', en);
  if (en) { await hr.press(w.submitBtn()); const confirm = hr.getByRole('button', { name: 'Так, надіслати' }); await expect(confirm.or(hr.locator('.ab-notice').filter({ hasText: /недоступн/ })).first()).toBeVisible().catch(() => {}); if (await confirm.count()) await hr.press(confirm); await hr.settle(); await hr.shot('2-conflict', true); T.ok('форма, що обіцяє «можна надіслати», справді надсилає', /\/bookings\/[0-9a-f-]{36}$/.test(hr.url()), (await hr.locator('.ab-notice').allInnerTexts()).join('|')); }
});
