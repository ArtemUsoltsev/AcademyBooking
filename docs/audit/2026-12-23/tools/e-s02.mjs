// Сценарій 2: адміністратор погоджує заявку, а в залі проєктор у ремонті; зал міняє на Unity.
import { scenario, wizard, workday, freeDay, make, slot, mails, get, iso, expect, RUN } from './e-lib.mjs';
await scenario('s02', async (T) => {
  const hr = await T.as('u-hr-grids'), adm = await T.as('u-admin');
  const title = `Навчання керівників ${RUN}`;
  const rooms = (await adm.api('GET', '/rooms')).body;
  const eq = (room, type) => rooms.find((r) => r.id === room)?.equipment?.find((e) => (e.type_id ?? e.equipment_type_id) === type);
  const ex = eq('room-excellence', 'eq-projector'), un = eq('room-unity', 'eq-projector'), exm = eq('room-excellence', 'eq-mic');
  T.note('техніка', JSON.stringify([ex, un, exm]));
  const was = [ex, un].map((e) => ({ id: e.id, status: e.status, status_note: e.status_note ?? null, status_until: e.status_until ?? null }));
  try {
    const day = await freeDay(adm, ['room-excellence', 'room-unity', 'room-unity-1', 'room-unity-2'], workday(9));
    const b = await make(hr, { title, participants: 38, layout_type: 'classroom', equipment: [{ equipment_type_id: 'eq-projector', quantity: 1 }], items: [{ service_item_id: 'si-water', quantity: 38 }], slots: [slot('room-excellence', day, '10:00', '16:00')] });
    await adm.api('PATCH', `/equipment/${ex.id}`, { status: 'repair', status_until: null });
    await adm.api('PATCH', `/equipment/${un.id}`, { status: 'working' });

    T.step('Черга і картка');
    await adm.go('/');
    const all = adm.btn(/^Показати всі/, false); if (await all.count()) await adm.press(all);
    const row = adm.locator('.qitem').filter({ hasText: title });
    await T.sees('у черзі видно попередження про проєктор', row.getByText(/Проєктор у залі «Excellence»/), (await row.allInnerTexts()).join('|'));
    await row.first().scrollIntoViewIfNeeded(); await adm.shot('1-queue');
    await adm.go(`/bookings/${b.id}`);
    T.note('картка', (await adm.text()).slice(0, 900));
    T.ok('картка пропонує інший зал замість зламаної техніки', /Unity/.test(await adm.text()));
    await adm.shot('2-card', true);

    T.step('Заміна залу');
    await adm.press(adm.getByRole('link', { name: 'Змінити', exact: true }));
    await adm.waitForURL(/\/edit/); await adm.settle();
    const w = wizard(adm);
    await adm.press(adm.getByRole('button', { name: /Коли і де/ }).first());
    await w.roomsReady();
    T.note('Unity', await w.room('Unity').innerText());
    await w.pick('Unity');
    await adm.shot('3-room', true);
    await w.next('Послуги'); await w.next('Перевірка');
    await expect(w.submitBtn()).toBeVisible();
    T.note('кнопка', await w.submitBtn().innerText());
    await w.submit();
    const mid = await get(adm, b.id);
    T.ok('зал у заявці — Unity', mid.slots[0].room_id === 'room-unity', mid.slots[0].room_name);
    T.note('листи замовнику після зміни залу', JSON.stringify((await mails(adm, 'u-hr-grids', title)).map((m) => m.subject)));

    T.step('Погодження');
    await adm.press(adm.btn('Погодити'));
    await adm.press(adm.dialog('Погодити заявку?').getByRole('button', { name: 'Погодити', exact: true }));
    const warn = adm.btn('Погодити попри попередження');
    await expect(adm.getByText('Погоджено', { exact: true }).first().or(warn)).toBeVisible();
    if (await warn.count()) { T.note('друге підтвердження', (await adm.locator('.ab-notice').allInnerTexts()).join('|')); await adm.press(warn); }
    await expect(adm.locator('h1').getByText('Погоджено')).toBeVisible();
    await adm.shot('4-approved', true);
    const c = await get(adm, b.id);
    T.ok('підтверджено', c.status === 'confirmed', c.status);
    T.ok('службам створено запити', c.service_requests.length >= 3, c.service_requests.map((r) => `${r.service_name}: ${r.status}`).join('; '));
    const ms = await mails(adm, 'u-hr-grids', title);
    T.note('листи замовнику', ms.map((m) => `[${m.subject}] ${m.text}`).join(' ### ').slice(0, 1800));
    T.ok('замовника попередили, що зал змінено, і чому', ms.some((m) => /змінено/i.test(m.text) && /Unity/.test(m.text)));
    await hr.go(`/bookings/${b.id}`);
    T.note('замовник бачить', (await hr.text()).slice(0, 1600));
    await hr.shot('5-customer', true);

    T.step('Невдача: погодити заявку з конфліктом залу не можна');
    const c1 = await make(hr, { title: `Конфлікт ${RUN}`, participants: 20, slots: [slot('room-unity', day, '12:00', '14:00')] });
    await adm.go(`/bookings/${c1.id}`);
    T.ok('кнопка «Погодити» вимкнена', await adm.btn('Погодити').isDisabled());
    T.note('пояснення', (await adm.locator('#approve-why').allInnerTexts()).join() + (await adm.locator('.ab-notice').allInnerTexts()).join('|'));
    T.note('API', JSON.stringify((await adm.api('POST', `/bookings/${c1.id}/approve`, { acknowledge_warnings: true }))).slice(0, 300));
    await adm.shot('6-conflict', true);
    void iso;
  } finally { for (const { id, ...e } of was) await adm.api('PATCH', `/equipment/${id}`, e); }
});
