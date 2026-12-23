// Сценарій 3: резерв для зовнішнього клієнта, продовження, підтвердження, зняття.
import { scenario, wizard, workday, plus, freeDay, make, slot, mails, get, expect, RUN, dm, runJobs } from './e-lib.mjs';
await scenario('s03', async (T) => {
  const adm = await T.as('u-admin'), hr = await T.as('u-hr-grids');
  const title = `Конференція клієнта ${RUN}`;
  const day = await freeDay(adm, ['room-218', 'room-218-1', 'room-218-2', 'room-218-3'], workday(16));
  const w = wizard(adm);
  T.step('Резерв через майстер');
  await w.open();
  const comps = await adm.getByLabel('Компанія').locator('option').allInnerTexts(); T.note('компанії', comps.join('; '));
  const alfa = comps.find((c) => /Альфа/.test(c));
  await w.event({ title, format: 'Конференція', company: alfa, people: 100, layout: 'Театр' });
  T.note('контакт за замовчуванням', await adm.getByLabel("Ім'я").inputValue().catch(() => '?'));
  await adm.shot('1-external', true);
  await w.next('Коли і де'); await w.day(1, { date: day, start: '10:00', end: '17:00' }); await w.pick('Big Idea');
  await w.next('Послуги'); await w.next('Перевірка');
  await adm.press(adm.getByText('Поставити резерв замість погодження'));
  const till = workday(5);
  await adm.getByLabel('Резерв до').fill(till);
  await expect(adm.getByText('Зал буде в резерві')).toBeVisible();
  await adm.shot('2-hold', true);
  const id = await w.submit();
  let b = await get(adm, id);
  T.ok('статус «Резерв»', b.status === 'tentative', `${b.status} до ${b.hold_until}`);
  T.ok('службам запитів ще немає', !b.service_requests.length);
  T.note('картка', (await adm.text()).slice(0, 700));

  T.step('Календар: замовник і адміністратор');
  await adm.go(`/calendar?date=${day}`);
  const ev = adm.locator('main .ab-ev').filter({ hasText: title });
  await T.sees('адміністратор бачить резерв', ev, (await ev.first().getAttribute('aria-label').catch(() => '')) + ' | ' + (await ev.first().innerText().catch(() => '')));
  await adm.shot('3-calendar');
  await hr.go(`/calendar?date=${day}`);
  T.ok('HR не бачить назви чужого резерву', !(await hr.text()).includes(title));
  await hr.shot('4-calendar-hr');

  T.step('Продовжити з картки');
  await adm.go(`/bookings/${id}`);
  await adm.press(adm.btn('Продовжити резерв'));
  await expect.poll(async () => (await get(adm, id)).hold_until).not.toBe(b.hold_until);
  const h2 = (await get(adm, id)).hold_until; T.ok('продовжено', true, `${b.hold_until} -> ${h2}`);

  T.step('Резерв, що спливає менш ніж за добу: нагадування і «Сьогодні» → «Продовжити»');
  const day2 = await freeDay(adm, ['room-218', 'room-218-1', 'room-218-2', 'room-218-3'], plus(day, 1));
  const hold = (t, hold_until) => make(adm, { title: t, company_id: 'co-alfa', participants: 90, slots: [slot('room-218', day2, t.startsWith('Скоро') ? '09:00' : '15:00', t.startsWith('Скоро') ? '12:00' : '18:00')] }, { hold_until });
  const soon = `Скоро спливе ${RUN}`, gone = `Сплив ${RUN}`;
  const s1 = await hold(soon, new Date(Date.now() + 20 * 36e5).toISOString());
  const s2 = await hold(gone, new Date(Date.now() + 1500).toISOString());
  T.note('стани', `${s1.status} ${s1.hold_until}; ${s2.status} ${s2.hold_until}`);
  await expect.poll(async () => { await runJobs(adm); return (await get(adm, s2.id)).needs_review; }, { timeout: 15000 }).toBe(true);
  T.ok('нагадування за добу', (await mails(adm, 'u-admin', soon)).some((m) => /спливає/.test(m.subject)), JSON.stringify((await mails(adm, 'u-admin', soon)).map((m) => m.subject)));
  T.ok('лист «Резерв сплив»', (await mails(adm, 'u-admin', gone)).some((m) => /сплив:/.test(m.subject)), JSON.stringify((await mails(adm, 'u-admin', gone)).map((m) => m.subject)));
  T.ok('система сама не скасувала', (await get(adm, s2.id)).status === 'tentative');
  await adm.go('/');
  const panel = adm.locator('.ab-panel').filter({ has: adm.getByRole('heading', { name: 'Резерви спливають до завтра' }) });
  await T.sees('резерв є в «Резерви спливають до завтра»', panel.getByText(soon));
  await adm.press(panel.getByRole('button', { name: `Продовжити резерв «${soon}»` }));
  await expect(adm.toast(/Резерв продовжено до/).first()).toBeVisible();
  const h = (await get(adm, s1.id)).hold_until;
  T.ok('«Продовжити» на «Сьогодні» продовжує резерв', h !== s1.hold_until);
  await adm.shot('5-today-extend');

  T.step('Сплив: черга');
  const all = adm.btn(/^Показати всі/, false); if (await all.count()) await adm.press(all);
  const row = adm.locator('.qitem').filter({ hasText: gone });
  await T.sees('сплив — у черзі «Чекають вашої дії»', row, (await row.allInnerTexts()).join('|'));
  await adm.press(row.getByRole('button', { name: /Продовжити резерв/ }));
  await expect.poll(async () => (await get(adm, s2.id)).hold_until).not.toBe(s2.hold_until);
  b = await get(adm, s2.id);
  T.ok('«Продовжити резерв» у черзі працює', !b.needs_review, b.hold_until);
  T.step('Зняти');
  await adm.go(`/bookings/${s2.id}`); await adm.press(adm.btn('Скасувати'));
  const dlg = adm.getByRole('dialog');
  T.note('діалог скасування', await dlg.first().innerText());
  await dlg.getByLabel('Причина').selectOption({ index: 1 }); await adm.press(dlg.getByRole('button', { name: 'Скасувати заявку' }));
  await expect.poll(async () => (await get(adm, s2.id)).status).toBe('cancelled');
  await adm.go(`/bookings/${id}`);

  T.step('Підтвердити резерв');
  await adm.press(adm.btn('Підтвердити резерв'));
  const d = adm.getByRole('dialog'); await expect(d.first().or(adm.locator('h1').getByText('Погоджено'))).toBeVisible();
  if (await d.count()) { T.note('діалог', await d.first().innerText()); await adm.press(d.getByRole('button').last()); }
  const warn = adm.btn(/попри попередження/, false);
  await expect(adm.locator('h1').getByText('Погоджено').or(warn).first()).toBeVisible();
  if (await warn.count()) { T.note('попередження', (await adm.locator('.ab-notice').allInnerTexts()).join('|')); await adm.press(warn); }
  await expect(adm.locator('h1').getByText('Погоджено')).toBeVisible();
  b = await get(adm, id);
  T.ok('службам створено запити, зокрема охороні', b.service_requests.some((r) => r.service_code === 'security'), b.service_requests.map((r) => r.service_name).join('; '));
  void dm;
});
