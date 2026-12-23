// Сценарій 9: бронювання без погодження за правилами залу і людини.
import { scenario, wizard, workday, plus, freeDay, mails, get, expect, RUN, isWork } from './e-lib.mjs';
await scenario('s09', async (T) => {
  const hr = await T.as('u-hr-trading'), nat = await T.as('u-hr-energo'), adm = await T.as('u-admin');
  await adm.go('/settings'); await adm.settle(); T.note('правила', (await adm.text()).slice(0, 1500)); await adm.shot('0-rules', true);
  const rooms = ['room-openness', 'room-unity', 'room-unity-1', 'room-unity-2'];
  let d = await freeDay(adm, rooms, workday(12)), d2; for (;;) { d2 = plus(d, 1); if (isWork(d2) && await freeDay(adm, rooms, d2) === d2) break; d = await freeDay(adm, rooms, d2); }
  T.step('1. Інший HR, Openness'); const w = wizard(hr); const t1 = `Openness одразу ${RUN}`;
  await w.open(); await w.event({ title: t1, people: 20 }); await w.next('Коли і де'); await w.day(1, { date: d, start: '10:00', end: '12:00' });
  T.ok('у підборі позначка «без погодження»', /без погодження/i.test(await w.room('Openness').innerText()), await w.room('Openness').innerText()); await w.pick('Openness'); await hr.shot('1-rooms');
  await w.next('Послуги'); await w.next('Перевірка'); await expect(hr.getByText(/Буде погоджено одразу/)).toBeVisible();
  const n = (await hr.text()).match(/Буде погоджено[\s\S]{0,300}/)?.[0]; T.note('що далі', n); T.ok('названо правило (зал Openness)', /правил/i.test(n) && /Openness/.test(n)); await hr.shot('2-review', true);
  T.ok('кнопка «Забронювати»', (await w.submitBtn().innerText()) === 'Забронювати'); const id = await w.submit(); const b = await get(adm, id);
  T.ok('погоджено автоматично', b.status === 'confirmed' && b.auto_approved, JSON.stringify(b.approval_rule)); T.note('картка', (await hr.text()).slice(0, 500));
  T.ok('лист адміністратору «До відома»', (await mails(adm, 'u-admin', t1)).some((m) => /До відома/.test(m.subject)), (await mails(adm, 'u-admin', t1)).map((m) => m.subject).join('|'));
  await adm.go('/'); T.ok('у черзі погодження її немає', !(await adm.locator('.qitem').filter({ hasText: t1 }).count())); T.note('блок «автоматично» на «Сьогодні»', (await adm.text()).match(/[^\n]*автоматичн[^\n]*/gi)?.join('|') ?? 'немає');
  T.step('2. Openness + Unity на два дні'); const t2 = `Два зали ${RUN}`;
  await w.open(); await w.event({ title: t2, people: 20 }); await w.next('Коли і де'); await w.day(1, { date: d, start: '14:00', end: '16:00' }); await w.pick('Openness'); await w.addDay(); await w.day(2, { date: d2, start: '14:00', end: '16:00' }); await w.pick('Unity');
  await w.next('Послуги'); await w.next('Перевірка'); await expect(hr.getByText('Піде на погодження')).toBeVisible();
  const n2 = (await hr.text()).match(/Піде на погодження[\s\S]{0,200}/)?.[0]; T.note('що далі', n2); T.ok('сказано, що Unity без правила', /Unity/.test(n2)); await hr.shot('3-two-rooms', true);
  T.ok('у стані «На погодженні»', (await get(adm, await w.submit())).status === 'pending');
  T.step('3. Наталія, Unity'); const wn = wizard(nat);
  await wn.open(); await wn.event({ title: `Наталія Unity ${RUN}`, people: 20 }); await wn.next('Коли і де'); await wn.day(1, { date: d, start: '10:00', end: '12:00' }); T.note('Unity', await wn.room('Unity').innerText()); await wn.pick('Unity'); await wn.next('Послуги'); await wn.next('Перевірка');
  T.note('що далі', (await nat.text()).match(/(Буде погоджено|Піде на)[\s\S]{0,200}/)?.[0]); await nat.shot('4-natalia', true); const nb = await get(adm, await wn.submit()); T.ok('Наталія: погоджено одразу', nb.status === 'confirmed', JSON.stringify(nb.approval_rule));
  T.step('4. Межа: дата після строку правила'); const far = await freeDay(adm, rooms, '2027-02-01');
  await wn.open(); await wn.event({ title: `Наталія лютий ${RUN}`, people: 20 }); await wn.next('Коли і де'); await wn.day(1, { date: far, start: '10:00', end: '12:00' }); await wn.pick('Unity'); await wn.next('Послуги'); await wn.next('Перевірка');
  T.ok('після 31.01 — на погодження', await nat.getByText('Піде на погодження').count() > 0, (await nat.text()).match(/(Буде погоджено|Піде на)[\s\S]{0,200}/)?.[0]);
  T.step('5. Правило залу до певної дати: позначка в підборі для пізнішого дня');
  const until = plus(d, -1); const rule = await adm.api('POST', '/approval-rules', { scope: 'room', room_id: 'room-excellence', valid_to: until, description: `Excellence до ${until}` }); T.note('правило', rule.status + JSON.stringify(rule.body).slice(0, 300));
  const f3 = await freeDay(adm, ['room-excellence'], plus(d, 7));
  await w.open(); await w.event({ title: `Excellence пізніше ${RUN}`, people: 20 }); await w.next('Коли і де'); await w.day(1, { date: f3, start: '10:00', end: '12:00' }); const badge = await w.room('Excellence').innerText(); await w.pick('Excellence'); await hr.shot('5-badge'); await w.next('Послуги'); await w.next('Перевірка');
  const real = await hr.getByText('Піде на погодження').count() > 0; T.ok('позначка в підборі збігається з кроком 4', /без погодження/i.test(badge) !== real, `${f3}: підбір «${badge.replace(/\n/g, ' ')}», крок 4: ${real ? 'піде на погодження' : 'одразу'}`);
  if (rule.body?.id) await adm.api('DELETE', `/approval-rules/${rule.body.id}`);
});
