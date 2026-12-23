// Доповнення до сценарію 1: дводенний захід очима служб (запит, лист, «Мої завдання», графік харчування) і замовника.
import { scenario, workday, isWork, plus, today, slot, mails, get, expect, RUN, wizard, dm } from './e-lib.mjs';
await scenario('s13', async (T) => {
  const hr = await T.as('u-hr-grids'), adm = await T.as('u-admin'), tech = await T.as('u-tech'), cat = await T.as('u-catering'), cl = await T.as('u-cleaning');
  const title = `Дводенний ${RUN}`; let d1 = workday(1), d2;
  for (;;) { d2 = plus(d1, 1); if (isWork(d2)) break; d1 = workday(1, d1); } // два робочі дні поспіль, запити йдуть одразу
  let b;
  for (const r of ['room-relax', 'room-cinema', 'room-unity-1', 'room-unity-2', 'room-218-3', 'room-218-2', 'room-218-1', 'room-coworking', 'room-excellence']) {
    const c = await hr.api('POST', '/bookings', { title, event_format: 'Тренінг', participants: 18, equipment: [{ equipment_type_id: 'eq-projector', quantity: 1 }], items: [{ service_item_id: 'si-coffee', quantity: 18, serve_at: slot('x', d1, '19:00', '20:00').start_at }], slots: [slot(r, d1, '18:00', '20:30'), slot(r, d2, '18:00', '20:30')] });
    const s = await hr.api('POST', `/bookings/${c.body.id}/submit`, { acknowledge_warnings: true }); if (s.status >= 300) continue;
    if (s.body.status === 'pending') await adm.api('POST', `/bookings/${c.body.id}/approve`, { acknowledge_warnings: true });
    b = await get(adm, c.body.id); if (b.status === 'confirmed') break; await adm.api('POST', `/bookings/${c.body.id}/cancel`, { reason_id: 'cr-mistake' });
  }
  T.note('захід', `${d1} і ${d2}, ${b.status}, ${b.slots[0].room_name}; ${b.service_requests.map((r) => r.service_name + ':' + r.status + ':' + r.scheduled_send_at).join('; ')}`);
  await adm.api('POST', `/service-requests/${b.service_requests.find((r) => r.service_code === 'cleaning').id}/send`); // щоб не чекати ранку дня заходу
  for (const [p, u, n] of [[tech, 'u-tech', 'техніка'], [cat, 'u-catering', 'кейтеринг'], [cl, 'u-cleaning', 'прибирання']]) {
    T.step(n); await p.go('/tasks'); const card = p.getByRole('article').filter({ hasText: title }); const t = (await card.allInnerTexts()).join('|'); T.note('картка', t || 'немає');
    if (t) T.ok(`${n}: у «Моїх завданнях» видно обидва дні`, t.includes(dm(d1)) && t.includes(dm(d2))); await card.first().scrollIntoViewIfNeeded().catch(() => {}); await p.shot(`1-${u}`);
    const m = (await mails(adm, u, title))[0]; T.note('лист', m ? m.subject + ' :: ' + m.text.slice(0, 600) : 'немає'); if (m) T.ok(`${n}: у листі обидва дні`, m.text.includes(dm(d1)) && m.text.includes(dm(d2)));
    if (m && n === 'кейтеринг') { T.ok('лист кейтерингу: час подачі', /19:00/.test(m.text)); T.ok('лист кейтерингу: місце подачі', /[Кк]афетері/.test(m.text)); }
  }
  T.step('Графік харчування'); for (const d of [d1, d2]) T.note(d, JSON.stringify((await adm.api('GET', `/meals?date=${d}`)).body).includes(title) ? 'є' : 'немає');
  T.step('Майстер: чи можна замовити каву на другий день'); const w = wizard(hr);
  await w.open(); await w.event({ title: `Форма ${RUN}`, people: 18 }); await w.next('Коли і де'); const f1 = workday(12); let f = f1; while (!isWork(plus(f, 1))) f = plus(f, 1);
  await w.day(1, { date: f, start: '09:00', end: '17:00' }); await w.anyRoom(); await w.addDay(); await w.next('Послуги'); await w.service('Кава-пауза стандарт', { time: '11:00' });
  const line = hr.locator('.svc-line').filter({ has: hr.getByRole('checkbox', { name: /^Кава-пауза стандарт/ }) }); T.note('рядок кави', (await line.innerText()).replace(/(\d\d:\d\d\n)+/g, '')); const s3 = await hr.text();
  T.ok('форма каже, на який день буде кава', /(перш\S+ день|кожн\S+ день|щодня|день 1|день 2)/i.test(s3)); await w.next('Перевірка');
  T.note('перевірка', (await hr.text()).match(/Послуги\s*\n?Кава[^\n]*/)?.[0] ?? (await hr.text()).match(/Кава-пауза[^\n]*/)?.[0]); await hr.shot('2-review', true);
  void today; void expect;
});
