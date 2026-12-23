// Сценарій 4: 218 цілком блокує секції, і навпаки.
import { scenario, wizard, workday, plus, freeDay, make, slot, get, RUN } from './e-lib.mjs';
await scenario('s04', async (T) => {
  const hr = await T.as('u-hr-grids'), adm = await T.as('u-admin'); const w = wizard(hr);
  const all = ['room-218', 'room-218-1', 'room-218-2', 'room-218-3'];
  const d1 = await freeDay(adm, all, workday(20)), d2 = await freeDay(adm, all, plus(d1, 1));
  const whole = await make(adm, { title: `Усе 218 ${RUN}`, company_id: 'co-energo', participants: 100, slots: [slot('room-218', d1, '10:00', '14:00')] });
  if ((await get(adm, whole.id)).status !== 'confirmed') await adm.api('POST', `/bookings/${whole.id}/approve`, { acknowledge_warnings: true });
  const part = await make(adm, { title: `Секція 1 ${RUN}`, company_id: 'co-energo', participants: 20, slots: [slot('room-218-1', d2, '10:00', '14:00')] });
  if ((await get(adm, part.id)).status !== 'confirmed') await adm.api('POST', `/bookings/${part.id}/approve`, { acknowledge_warnings: true });
  await w.open(); await w.event({ title: `Спроба 218.2 ${RUN}`, people: 20 }); await w.next('Коли і де');
  T.step('218 зайнято — секції не підходять');
  await w.day(1, { date: d1, start: '11:00', end: '13:00' });
  for (const s of ['218.1', '218.2', '218.3']) T.ok(`${s}: не підходить через Big Idea`, /Не підходить: заброньовано суміжний зал Big Idea/.test(await w.room(s).innerText()), await w.room(s).innerText());
  await w.room('218.2').scrollIntoViewIfNeeded(); await hr.shot('1-sections');
  T.step('Межа: одразу після (буфер 30 хв) і через 30 хв');
  await w.day(1, { date: d1, start: '14:30', end: '16:00' }); T.note('14:30', await w.room('218.2').innerText());
  await w.day(1, { date: d1, start: '15:00', end: '16:00' }); T.note('15:00', await w.room('218.2').innerText());
  T.ok('через годину вільно', /Підходить/.test(await w.room('218.2').innerText()));
  T.step('Секція 218.1 зайнята — 218 цілком не підходить, 218.2 вільна');
  await w.day(1, { date: d2, start: '11:00', end: '13:00' });
  T.ok('Big Idea не підходить через 218.1', /Не підходить: заброньовано суміжний зал 218\.1/.test(await w.room('Big Idea').innerText()), await w.room('Big Idea').innerText());
  T.ok('218.2 підходить', /Підходить/.test(await w.room('218.2').innerText()), await w.room('218.2').innerText());
  T.step('Невдача: замовник усе одно подає, адміністратор не може погодити');
  await w.day(1, { date: d1, start: '11:00', end: '13:00' }); await w.pick('218.2'); await w.next('Послуги'); await w.next('Перевірка');
  T.note('перевірка', (await hr.text()).slice(300, 1500)); await hr.shot('2-review', true);
  await w.submit().catch(async () => { await hr.press(hr.getByRole('button', { name: 'Так, надіслати' })); await hr.waitForURL(/bookings\/[0-9a-f-]{36}$/); });
  const id = hr.bookingId(); await adm.go(`/bookings/${id}`);
  T.ok('«Погодити» вимкнено', await adm.btn('Погодити').isDisabled(), (await adm.locator('.ab-notice').allInnerTexts()).join('|'));
  T.step('Календар');
  for (const [d, n] of [[d1, 'whole'], [d2, 'part']]) { await adm.go(`/calendar?date=${d}`); await T.sees(`календар: штриховий блок «суміжний» (${n})`, adm.locator('main .ab-ev--via').filter({ hasText: n === 'whole' ? 'Big Idea' : '218.1' })); await adm.shot(`3-calendar-${n}`); }
});
