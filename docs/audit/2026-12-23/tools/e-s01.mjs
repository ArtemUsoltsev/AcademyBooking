// Сценарій 1: HR подає дводенний тренінг з харчуванням і розстановкою «клас». node e-s01.mjs [1280|375]
import { scenario, wizard, workday, plus, dm, isWork, freeDay, make, slot, mails, get, expect, RUN } from './e-lib.mjs';
await scenario('s01', async (T) => {
  const hr = await T.as('u-hr-grids'), adm = await T.as('u-admin'), trd = await T.as('u-hr-trading');
  const title = `Тренінг з продажів ${RUN}`;
  // два вільні дні поспіль, не раніше ніж за 10 робочих днів
  let d1 = workday(10), d2;
  for (;;) { d1 = await freeDay(adm, ['room-218', 'room-218-1', 'room-218-2', 'room-218-3', 'room-excellence', 'room-unity', 'room-unity-1', 'room-unity-2'], d1); d2 = plus(d1, 1); if (isWork(d2) && await freeDay(adm, ['room-excellence', 'room-unity', 'room-unity-1', 'room-unity-2'], d2) === d2) break; d1 = d2; }
  await make(trd, { title: `Зайнято у Big Idea ${RUN}`, participants: 100, slots: [slot('room-218', d1, '10:00', '16:00')] });
  T.note('дні', `${d1}, ${d2}`);
  const w = wizard(hr);

  T.step('Крок 1. Захід і люди');
  await w.open();
  await hr.press(hr.getByRole('button', { name: /^Далі: / }));
  await T.sees('порожня форма: далі не пускає, помилка біля поля', hr.locator('.ab-error'), (await hr.locator('.ab-error').allInnerTexts()).join('; '));
  T.ok('фокус на першому полі з помилкою', await hr.getByLabel('Назва заходу').evaluate((e) => e === document.activeElement));
  await w.event({ title, people: 40, layout: 'Клас', equipment: { 'Проєктор': 1, 'Радіомікрофон': 2, 'Фліпчарт': 1 }, phone: '+380 50 000 00 00' });
  await hr.shot('1-event', true);
  T.note('екран', await hr.text());
  await w.next('Коли і де');

  T.step('Крок 2. Коли і де');
  await w.day(1, { date: d1, start: '09:00', end: '17:00' });
  await w.pick('Excellence');
  const day1Big = await w.room('Big Idea').innerText();
  await w.addDay();
  await w.day(2, { date: d2, start: '09:00', end: '17:00' });
  for (const r of ['Unity', 'Excellence', 'Openness', 'Big Idea']) T.note(r, await w.room(r).first().innerText().catch(() => 'немає картки'));
  await hr.shot('2-rooms', true);
  if (!(await w.room('Excellence').getByText('Обрано').count())) await w.pick('Excellence');
  T.note('день 1 і 2', JSON.stringify(await hr.locator('.slot__room').allInnerTexts()));
  T.ok('Big Idea у день 1 зайнятий, причину видно', /зайнято/i.test(day1Big), day1Big);
  T.ok('смуга буфера до і після заходу', /буфер|підготовк/i.test(await hr.text()));
  await hr.shot('2-picked', true);
  await w.next('Послуги');

  T.step('Крок 3. Послуги');
  await w.service('Кава-пауза стандарт', { time: '11:00' });
  await w.service('Обід бізнес', { time: '13:00' });
  await hr.press(hr.getByRole('button', { name: 'Додати', exact: true })); // підказка «До фліпчарту зазвичай беруть»
  await expect(hr.getByRole('checkbox', { name: /^Аркуші для фліпчарту/ })).toBeChecked();
  T.note('екран', await hr.text());
  await hr.shot('3-services', true);
  await w.next('Перевірка');

  T.step('Крок 4. Перевірка');
  T.note('екран', await hr.text());
  await hr.shot('4-review', true);
  await T.sees('«Що далі»: піде на погодження', hr.getByText('Піде на погодження'));
  const id = await w.submit();
  await hr.shot('5-card', true);
  const b = await get(hr, id);
  T.ok('статус «На погодженні»', b.status === 'pending', b.status);
  T.note('картка', await hr.text());
  T.ok('горизонтального зсуву немає', await hr.over() <= 0);

  T.note('дні подачі харчування', JSON.stringify((b.services ?? []).map((x) => [x.name ?? x.service_item_id, x.quantity, x.serve_at])));
  T.step('Календар: пунктир');
  await hr.go(`/calendar?date=${d1}`);
  const ev = hr.getByRole('main').getByRole('link', { name: new RegExp(title) }).or(hr.getByRole('main').getByRole('button', { name: new RegExp(title) }));
  if (await T.sees('захід видно в календарі замовника', ev)) T.note('вигляд', await ev.first().evaluate((e) => e.className + ' | ' + getComputedStyle(e).borderStyle + ' | ' + (e.getAttribute('aria-label') ?? e.textContent)));
  await hr.shot('6-calendar');
  T.step('Адміністратор');
  await adm.go('/');
  const all = adm.btn(/^Показати всі/, false); if (await all.count()) await adm.press(all);
  await T.sees('заявка в черзі «Сьогодні»', adm.locator('.qitem').filter({ hasText: title }));
  T.ok('лист адміністратору', (await mails(adm, 'u-admin', title)).length > 0, JSON.stringify((await mails(adm, 'u-admin', title)).map((m) => m.subject)));
  await adm.shot('6-today', true);
  await adm.go(`/bookings/${id}`);
  await T.sees('адміністратор відкриває картку', adm.getByRole('heading', { name: new RegExp(title) }));

  T.step('Дводенне харчування: що бачить кейтеринг після погодження');
  const ap = await adm.api('POST', `/bookings/${id}/approve`, { acknowledge_warnings: true });
  T.note('погодження', ap.status);
  const cat = await T.as('u-catering');
  await cat.go('/tasks');
  const card = cat.getByRole('article').filter({ hasText: title });
  T.note('завдання кейтерингу', (await card.allInnerTexts()).join(' || '));
  T.note('лист кейтерингу', (await mails(adm, 'u-catering', title)).map((m) => m.text).join(' || ').slice(0, 900));
  await cat.shot('7-catering', true);
  await hr.go(`/bookings/${id}`);
  T.note('картка замовника', (await hr.text()).slice(0, 2500));
  await hr.shot('8-card-approved', true);
  void dm;
});
