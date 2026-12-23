// Сценарій 5: Тераса лише з Дзен-садом; ліміт людей і паралельних заходів у Дзен-саду.
import { scenario, wizard, workday, freeDay, make, slot, get, expect, RUN } from './e-lib.mjs';
await scenario('s05', async (T) => {
  const hr = await T.as('u-hr-grids'), trd = await T.as('u-hr-trading'), adm = await T.as('u-admin'); const w = wizard(hr);
  const d = await freeDay(adm, ['room-zen', 'room-terrace'], workday(18));
  const approve = async (b) => (await get(adm, b.id)).status === 'confirmed' ? 200 : (await adm.api('POST', `/bookings/${b.id}/approve`, { acknowledge_warnings: true })).status;
  T.note('обід на 30', await approve(await make(trd, { title: `Обід 1 ${RUN}`, participants: 30, slots: [slot('room-zen', d, '12:00', '14:00')] })));
  T.step('Тераса → підказка → Дзен-сад додано');
  await w.open(); await w.event({ title: `Обід на терасі ${RUN}`, people: 40, layout: 'Банкет' }); await w.next('Коли і де');
  await w.day(1, { date: d, start: '12:00', end: '14:00' });
  T.note('Тераса', await w.room('Тераса').innerText()); T.note('Дзен-сад', await w.room('Дзен-сад').innerText());
  await w.pick('Тераса');
  const add = hr.getByRole('button', { name: 'Додати «Дзен-сад» на той самий час' });
  await T.sees('пропонує додати Дзен-сад', add, await w.room('Тераса').innerText()); await hr.shot('1-terrace', true);
  T.step('Невдача: без Дзен-саду');
  await hr.press(hr.getByRole('button', { name: /^Далі: / }));
  await hr.settle(); if (await hr.getByRole('form', { name: 'Послуги' }).count()) { await w.next('Перевірка'); T.note('без Дзен-саду', (await hr.locator('.ab-notice').allInnerTexts()).join('|')); T.ok('надіслати не можна', await w.submitBtn().isDisabled()); await hr.press(hr.getByRole('button', { name: /Коли і де/ }).first()); await w.roomsReady(); }
  await hr.press(add); await w.roomsReady();
  T.note('слоти', JSON.stringify(await hr.locator('.slot').allInnerTexts()).slice(-300));
  T.ok('два рядки з тим самим часом', (await hr.locator('.slot__room').allInnerTexts()).join() === 'Тераса,Дзен-сад');
  T.note('Дзен-сад тепер', await w.room('Дзен-сад').innerText());
  await w.next('Послуги'); await w.next('Перевірка');
  await expect(w.submitBtn()).toBeVisible();
  T.note('перевірка', (await hr.locator('.ab-notice').allInnerTexts()).join('|')); await hr.shot('2-review', true);
  await w.submit().catch(async () => { await hr.press(hr.getByRole('button', { name: 'Так, надіслати' })); await hr.waitForURL(/bookings\/[0-9a-f-]{36}$/); });
  const second = hr.bookingId(); T.ok('другий захід (70 з 80) можна погодити', await approve({ id: second }) === 200);
  T.step('Межа: ще 10 (рівно 80) і 20 (понад 80)');
  for (const n of [10, 20]) {
    const c = await trd.api('POST', '/availability/check', { title: 'x', event_format: 'Нарада', participants: n, slots: [slot('room-zen', d, '12:30', '13:30')] });
    T.note(`${n} осіб`, c.status + JSON.stringify(c.body?.violations?.map((v) => v.level + ':' + v.message) ?? c.body));
  }
  const w3 = wizard(trd); await w3.open(); await w3.event({ title: `Третій ${RUN}`, people: 20 }); await w3.next('Коли і де');
  await w3.day(1, { date: d, start: '12:30', end: '13:30' });
  const t3 = await w3.room('Дзен-сад').innerText(); T.ok('третій захід на 20 осіб: «не підходить», понад 80', /Не підходить.*80/s.test(t3), t3);
  await trd.shot('3-third', true);
  await w3.pick('Дзен-сад'); T.note('після вибору', (await trd.locator('.slot').innerText()).slice(-160)); await trd.shot('4-third-picked');
  await w3.next('Послуги'); await w3.next('Перевірка'); T.note('перевірка', (await trd.locator('.ab-notice').allInnerTexts()).join('|')); await trd.shot('5-third-review', true);
  const third = await make(trd, { title: `Третій ${RUN}`, participants: 20, slots: [slot('room-zen', d, '12:30', '13:30')] });
  T.ok('понад 80 погодити не можна', await approve(third) === 409);
});
