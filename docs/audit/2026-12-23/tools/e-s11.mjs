// Сценарій 11: видимість чужих заходів для HR.
import { scenario, workday, freeDay, make, slot, get, expect, RUN } from './e-lib.mjs';
await scenario('s11', async (T) => {
  const adm = await T.as('u-admin'), hr = await T.as('u-hr-trading'), en = await T.as('u-hr-grids'), st = await T.as('u-staff-1');
  const d = await freeDay(adm, ['room-218-1', 'room-218', 'room-unity', 'room-unity-1', 'room-unity-2'], workday(13)), title = `Переговори з банком ${RUN}`, mine = `Своє ${RUN}`;
  const b = await make(en, { title, participants: 14, notes: 'таємний коментар', slots: [slot('room-218-1', d, '10:00', '12:00')] }); await adm.api('POST', `/bookings/${b.id}/approve`, { acknowledge_warnings: true });
  await make(hr, { title: mine, participants: 14, slots: [slot('room-unity', d, '10:00', '12:00')] });
  const was = (await adm.api('GET', '/settings')).body.busy_visibility; T.note('режим був', was);
  const mode = async (label) => { await adm.go('/settings'); await adm.press(adm.getByRole('tab', { name: 'Видимість і строки' })); await adm.settle(); const r = adm.getByRole('radio', { name: new RegExp(label) }); await (await r.count() ? r.check({ force: true }) : adm.press(adm.getByText(label))); const save = adm.getByRole('button', { name: 'Зберегти', exact: true }).first(); if (await save.isEnabled()) await adm.press(save); };
  try {
    T.step('«Лише зайнято»'); await mode('Лише «зайнято»'); await expect.poll(async () => (await adm.api('GET', '/settings')).body.busy_visibility).toBe('busy_only'); await adm.shot('1-settings', true);
    await hr.go(`/calendar?date=${d}`); let t = await hr.text(); T.ok('свій захід видно', t.includes(mine)); T.ok('чужий — без назви', !t.includes(title) && /Зайнято/.test(t), (await hr.locator('main .ab-ev').allInnerTexts()).join('|')); await hr.shot('2-busy');
    T.ok('у відповіді сервера назви теж немає', !JSON.stringify((await hr.api('GET', `/calendar?from=${d}T00:00:00Z&to=${d}T23:00:00Z`)).body).includes(title));
    T.ok('невдача: картка за прямим посиланням закрита', [403, 404].includes((await hr.api('GET', `/bookings/${b.id}`)).status)); await hr.go(`/bookings/${b.id}`); T.note('екран', (await hr.text()).slice(0, 200));
    await st.go(`/calendar?date=${d}`); T.ok('фахівець Академії бачить назву', (await st.text()).includes(title));
    T.step('«Назва заходу»'); await mode('Назва заходу'); await expect.poll(async () => (await adm.api('GET', '/settings')).body.busy_visibility).toBe('titles');
    await hr.go(`/calendar?date=${d}`); t = await hr.text(); T.ok('назва й бізнес видно', t.includes(title) && /Мережі/.test(t), (await hr.locator('main .ab-ev').allInnerTexts()).join('|')); await hr.shot('3-titles');
    const raw = JSON.stringify((await hr.api('GET', `/calendar?from=${d}T00:00:00Z&to=${d}T23:00:00Z`)).body.events.find((e) => (e.title ?? '').includes(title))); T.ok('без контактів, людей і коментаря', !/Ткаченко|\+380|таємний|@/.test(raw), raw);
    T.ok('картка й далі закрита', [403, 404].includes((await hr.api('GET', `/bookings/${b.id}`)).status));
    const ev = hr.locator('main .ab-ev').filter({ hasText: title }); T.note('тег елемента', await ev.first().evaluate((e) => e.tagName + ' ' + (e.getAttribute('href') ?? '') + ' ' + (e.getAttribute('title') ?? '')));
    await st.go(`/bookings/${b.id}`); T.ok('фахівець Академії відкриває деталі', /таємний коментар/.test(await st.text())); await st.shot('4-staff', true);
  } finally { await adm.api('PATCH', '/settings', { busy_visibility: was }); }
  void get;
});
