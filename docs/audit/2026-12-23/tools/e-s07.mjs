// Сценарій 7: виконавець з листа без пароля приймає запит і позначає виконаним. node e-s07.mjs [1280|375]
import { scenario, today, slot, mails, get, make, expect, RUN, B, workday } from './e-lib.mjs';
import { letterFor } from './e-letter.mjs';
await scenario('s07', async (T) => {
  const hr = await T.as('u-hr-grids'), adm = await T.as('u-admin');
  const title = `Технічна сесія ${RUN}`, d = today();
  let b; // захід сьогодні: «Виконано» дозволено лише з дня заходу
  for (const r of ['room-relax', 'room-cinema', 'room-unity-1', 'room-218-3', 'room-coworking', 'room-excellence']) {
    b = await make(hr, { title, participants: 10, responsible: { name: 'Сергій Ткаченко', phone: '+380 50 000 00 00' }, equipment: [{ equipment_type_id: 'eq-projector', quantity: 1 }, { equipment_type_id: 'eq-mic', quantity: 2 }], slots: [slot(r, d, '18:00', '20:30')] });
    if (b.status === 'pending') await adm.api('POST', `/bookings/${b.id}/approve`, { acknowledge_warnings: true });
    b = await get(adm, b.id); if (b.status === 'confirmed') break;
    await adm.api('POST', `/bookings/${b.id}/cancel`, { reason_id: 'cr-mistake' });
  }
  T.ok('підтверджено, запит техніці надіслано', b.service_requests.some((r) => r.service_code === 'tech' && r.status === 'sent'), `${b.status}; ${b.service_requests.map((r) => r.service_name + ':' + r.status).join(', ')}`);

  T.step('Лист');
  await adm.go('/mailbox'); await adm.getByLabel('Чия скринька').selectOption({ label: await adm.getByLabel('Чия скринька').locator('option').filter({ hasText: 'Волков' }).first().innerText() });
  await T.sees('лист видно в «Скриньці демо»', adm.locator('.mailbox__item').filter({ hasText: title })); await adm.shot('1-mailbox');
  const l = letterFor('u-tech', title, B);
  T.note('лист', l.subject + ' :: ' + l.text.replace(/\/t\/[^?\s]+/g, '/t/<токен>')); T.note('кнопки', l.links.map((x) => x.label).join(' | '));
  T.ok('у листі є все: що, де, коли, кількість, контакт', ['Проєктор: 1', 'Радіомікрофон: 2', '18:00', 'Сергій Ткаченко', '+380 50 000 00 00'].every((x) => l.text.includes(x)));
  const link = l.links.find((x) => x.url.includes('/t/'));

  T.step('Перехід з листа без входу');
  const tech = await T.as(null); await tech.go(link.url); await tech.waitForURL(/\/tasks/); await tech.settle();
  const card = tech.getByRole('article').filter({ hasText: title });
  await T.sees('відкрито «Мої завдання» з потрібною карткою', card, (await card.allInnerTexts()).join('|'));
  T.ok('пароля не питали', !(await tech.getByRole('button', { name: /Увійти/ }).count())); await tech.shot('2-tasks');
  await tech.press(card.getByRole('button', { name: 'Прийняти' }));
  await T.sees('повідомлення «Прийнято»', tech.toast('Прийнято'));
  await expect.poll(async () => (await get(adm, b.id)).service_requests.find((r) => r.service_code === 'tech').status).toBe('accepted');
  await tech.press(card.getByRole('button', { name: 'Позначити виконаним' }));
  await tech.press(tech.dialog('Позначити виконаним?').getByRole('button', { name: 'Позначити виконаним' }));
  await expect.poll(async () => (await get(adm, b.id)).service_requests.find((r) => r.service_code === 'tech').status).toBe('done');
  await T.sees('повідомлення «виконаним»', tech.toast('виконаним'));
  await tech.press(tech.getByRole('tab', { name: 'Виконані за 2 тижні' })); await T.sees('видно у «Виконаних»', card); await tech.shot('3-done');
  T.ok('горизонтального зсуву немає', await tech.over() <= 0);
  T.note('меню виконавця', await tech.locator('nav').allInnerTexts().then((x) => x.join(' | ')).catch(() => ''));

  T.step('Замовник');
  await hr.go(`/bookings/${b.id}`); const svc = hr.locator('.svc-row').filter({ hasText: 'Техніка' });
  T.ok('рядок служби «Виконано»', /Виконано/.test(await svc.innerText()), await svc.innerText());
  T.note('історія', (await hr.locator('.ab-history').innerText()).slice(0, 400)); await hr.shot('4-customer', true);

  T.step('Невдачі: чуже й зламане посилання, завдання на завтра, проблема');
  const bad = await T.as(null); await bad.go('/t/nema-takoho?next=/tasks'); await T.sees('зламане посилання пояснено', bad.getByRole('heading', { name: 'Посилання не спрацювало' }), await bad.text()); await bad.shot('5-bad-link');
  await tech.go('/settings'); T.note('виконавець відкриває /settings', `${tech.url()} ${(await tech.text()).slice(0, 160)}`);
  for (const r of ['room-relax', 'room-cinema', 'room-unity-1', 'room-218-3', 'room-coworking', 'room-excellence', 'room-218-2', 'room-openness']) { // перший зал, вільний завтра о 20:00
    const f = await make(hr, { title: `Завтра ${RUN}`, participants: 8, equipment: [{ equipment_type_id: 'eq-flipchart', quantity: 1 }], slots: [slot(r, workday(1), '19:00', '20:30')] });
    if (f.status === 'pending') await adm.api('POST', `/bookings/${f.id}/approve`, { acknowledge_warnings: true });
    if ((await get(adm, f.id)).status === 'confirmed') break;
    await adm.api('POST', `/bookings/${f.id}/cancel`, { reason_id: 'cr-mistake' });
  }
  await tech.go('/tasks'); const t2 = tech.getByRole('article').filter({ hasText: `Завтра ${RUN}` });
  T.note('завтрашнє', (await t2.allInnerTexts()).join('|')); T.ok('завтрашнє не можна позначити виконаним', !(await t2.getByRole('button', { name: 'Позначити виконаним' }).count()));
  await tech.press(t2.getByRole('button', { name: 'Є проблема' })); await tech.getByRole('textbox').first().fill('Немає вільного фліпчарта'); await tech.press(tech.getByRole('button', { name: /Надіслати|Повідомити/ }).first());
  await expect.poll(async () => (await mails(adm, 'u-admin', `Завтра ${RUN}`)).some((m) => /^Проблема/.test(m.subject))).toBe(true).then(() => T.ok('проблема дійшла адміністратору', true), () => T.ok('проблема дійшла адміністратору', false));
});
