// Сценарій 6: скасування з причиною; пізнє скасування. node e-s06.mjs [1280|375]
import { scenario, workday, today, make, slot, mails, get, expect, RUN } from './e-lib.mjs';
await scenario('s06', async (T) => {
  const hr = await T.as('u-hr-energo'), adm = await T.as('u-admin'), cat = await T.as('u-catering');
  const title = `Кава з партнерами ${RUN}`;
  const rooms = ['room-relax', 'room-cinema', 'room-coworking', 'room-unity-1', 'room-218-3', 'room-excellence', 'room-218-2'];
  let b, d = workday(1);
  for (const r of rooms) { // завтрашній день завантажений: перший зал, де о 18:00 вільно
    const c = await hr.api('POST', '/bookings', { title, event_format: 'Нарада', participants: 10, items: [{ service_item_id: 'si-coffee', quantity: 10, serve_at: slot('x', d, '18:00', '18:30').start_at }], slots: [slot(r, d, '18:00', '20:00')] });
    const s = await hr.api('POST', `/bookings/${c.body.id}/submit`, { acknowledge_warnings: true });
    if (s.status >= 300) continue;
    b = s.body; if (b.status === 'pending') await adm.api('POST', `/bookings/${b.id}/approve`, { acknowledge_warnings: true });
    if ((await get(adm, b.id)).status === 'confirmed') break;
    await adm.api('POST', `/bookings/${b.id}/cancel`, { reason_id: 'cr-mistake' });
  }
  T.note('захід', `${d}, ${(await get(adm, b.id)).status}, ${(await get(adm, b.id)).slots[0].room_name}`);
  const dash = async () => (await adm.api('GET', `/reports/dashboard?from=${d.slice(0, 8)}01&to=${d.slice(0, 8)}28`)).body;
  const me0 = JSON.stringify((await dash()).reliability ?? '');

  T.step('Кейтеринг прийняв');
  await cat.go('/tasks'); const task = cat.getByRole('article').filter({ hasText: title });
  await T.sees('запит у кейтерингу', task, (await task.allInnerTexts()).join('|'));
  await cat.press(task.getByRole('button', { name: 'Прийняти' }));
  await expect.poll(async () => (await get(adm, b.id)).service_requests.find((r) => r.service_code === 'catering')?.status).toBe('accepted');

  T.step('Діалог скасування');
  await hr.go(`/bookings/${b.id}`); await hr.press(hr.btn('Скасувати'));
  const dlg = hr.dialog('Скасувати заявку'); await expect(dlg).toBeVisible();
  T.note('діалог', await dlg.innerText()); await hr.shot('1-dialog');
  await T.sees('попередження «Це буде пізнє скасування»', dlg.getByText('Це буде пізнє скасування'));
  T.ok('сказано, що служби вже працюють', /служб\S* (вже )?(отримали|прийнял)|прийнято/i.test(await dlg.innerText()));
  await hr.press(dlg.getByRole('button', { name: 'Скасувати заявку' }));
  await T.sees('невдача: без причини не дає', dlg.getByText('Оберіть причину.'));
  await dlg.getByLabel('Причина').selectOption({ label: 'Не набралась група' });
  await dlg.getByLabel('Коментар').fill('Половина групи у відрядженні');
  await hr.press(dlg.getByRole('button', { name: 'Скасувати заявку' }));
  await expect(hr.locator('h1').getByText('Скасовано')).toBeVisible();
  await T.sees('на картці «Пізнє скасування»', hr.locator('main').getByText('Пізнє скасування'), (await hr.locator('.ab-notice').allInnerTexts()).join('|'));
  T.note('листи замовнику про скасування', JSON.stringify((await mails(adm, 'u-hr-energo', title)).map((m) => m.subject)));
  await hr.shot('2-cancelled', true);

  T.step('Інші ролі');
  T.ok('лист кейтерингу «Скасовано»', (await mails(adm, 'u-catering', title)).some((m) => /^Скасовано/.test(m.subject)), JSON.stringify((await mails(adm, 'u-catering', title)).map((m) => m.subject)));
  T.ok('лист адміністратору', (await mails(adm, 'u-admin', title)).some((m) => /скасовано/i.test(m.subject)), JSON.stringify((await mails(adm, 'u-admin', title)).map((m) => m.subject)));
  await cat.go('/tasks'); await cat.settle();
  T.note('завдання кейтерингу після скасування', (await cat.getByRole('article').filter({ hasText: title }).allInnerTexts()).join('|') || 'немає сліду'); await cat.shot('3-catering', true);
  await adm.go(`/calendar?date=${d}`); T.ok('зал у календарі вільний', !(await adm.text()).includes(title));

  T.step('Звіт');
  await adm.go('/reports'); await adm.press(adm.getByRole('button', { name: 'Цей місяць' })); await adm.press(adm.getByRole('tab', { name: 'Бізнеси й надійність' }));
  await expect(adm.getByRole('heading', { name: 'Надійність: люди' })).toBeVisible(); await adm.settle();
  const row = adm.getByRole('row').filter({ hasText: 'Наталія Кравець' }).first();
  T.note('рядок', await row.innerText().catch(() => 'немає'));
  const me1 = JSON.stringify((await dash()).reliability ?? '');
  const late = (j) => JSON.parse(j || '{}').people?.find((p) => p.user_id === 'u-hr-energo');
  T.ok('+1 пізнє скасування в надійності', (late(me1)?.late_cancelled ?? 0) === (late(me0)?.late_cancelled ?? 0) + 1, `${JSON.stringify(late(me0))} -> ${JSON.stringify(late(me1))}`);
  await adm.shot('4-report', true);

  T.step('Межа: 2 і 3 робочі дні');
  for (const [n, exp] of [[2, true], [3, false]]) {
    const day = workday(n); let x;
    for (const r of rooms) { const c = await make(hr, { title: `Межа ${n} ${RUN}`, participants: 10, items: [{ service_item_id: 'si-coffee', quantity: 10, serve_at: slot('x', day, '18:30', '19:00').start_at }], slots: [slot(r, day, '18:00', '20:00')] }); if (c.status === 'pending') await adm.api('POST', `/bookings/${c.id}/approve`, { acknowledge_warnings: true }); x = await get(adm, c.id); if (x.status === 'confirmed') break; await adm.api('POST', `/bookings/${c.id}/cancel`, { reason_id: 'cr-mistake' }); }
    await hr.go(`/bookings/${x.id}`); await hr.press(hr.btn('Скасувати'));
    T.note('строк кави в картці', (await hr.locator('.svc-row').filter({ hasText: 'Кейтеринг' }).innerText().catch(() => '')));
    const says = await dlg.getByText('Це буде пізнє скасування').count() > 0;
    await dlg.getByLabel('Причина').selectOption({ index: 1 }); await hr.press(dlg.getByRole('button', { name: 'Скасувати заявку' }));
    await expect.poll(async () => (await get(adm, x.id)).status).toBe('cancelled');
    const real = !!(await get(adm, x.id)).cancel?.is_late;
    T.ok(`за ${n} робочі дні (${day}, сьогодні ${today()}): діалог і сервер згодні`, says === real && real === exp, `діалог ${says}, сервер ${real}`);
  }
});
