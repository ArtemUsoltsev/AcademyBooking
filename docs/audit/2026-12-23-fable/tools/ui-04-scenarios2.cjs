// Сценарії, частина 2: погодження вручну (HR без правила), розміщення дня (без залу + конфлікт), відхилення, запит на зміну, скасування (звичайне і пізнє).
const L = require('./ui-lib.cjs');
const W = require('./ui-wiz.cjs');
const fs = require('node:fs');
const out = { steps: [] };
const note = (s, d) => { out.steps.push({ s, ...d }); console.log('-', s, JSON.stringify(d ?? {}).slice(0, 900)); };
const mainText = (page, n = 900) => page.evaluate((n) => (document.querySelector('main')?.innerText ?? document.body.innerText).replace(/\n+/g, ' / ').slice(0, n), n);
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('.ab-toast')].map((t) => t.textContent));
const ids = JSON.parse(fs.readFileSync(L.DATA + '/ui-03-ids.json', 'utf8'));
const TAG = 'UJ' + Date.now().toString(36).slice(-4);
const D1 = '2027-01-26', D2 = '2027-01-27';

(async () => {
  const b = await L.launch();
  const admin = await L.ctxFor(b, L.PERSONA.admin), hr = await L.ctxFor(b, L.PERSONA.hr2), hrG = await L.ctxFor(b, L.PERSONA.hrGrids);
  const pa = await admin.newPage(), ph = await hr.newPage(), pg = await hrG.newPage();
  const run = async (name, fn) => { try { await fn(); } catch (e) { note(name + ' ПОМИЛКА СКРИПТА', { err: String(e).slice(0, 500) }); try { await L.shot(pa, `04-err-${name}-admin`); await L.shot(ph, `04-err-${name}-hr`); } catch {} } };
  let id1, idRej, idTom;

  await run('A погодження', async () => {
    await W.wizard(ph, { title: `${TAG} Тренінг з продажів`, participants: 30, date: D1, start: '10:00', end: '13:00', room: 'Excellence' });
    note('A перевірка', { text: await mainText(ph, 1200) });
    const r = await W.submit(ph); id1 = r.id;
    await L.shot(ph, '04-a-submitted');
    note('A надіслано', { ...r, text: await mainText(ph, 500) });
    await L.go(pa, '/today');
    note('A у черзі «Сьогодні»', { n: await pa.getByText(`${TAG} Тренінг з продажів`).count() });
    await L.go(pa, `/bookings/${id1}`);
    await pa.getByRole('button', { name: 'Погодити', exact: true }).click(); await pa.waitForTimeout(300);
    note('A діалог', { dlg: (await pa.locator('dialog[open]').innerText()).replace(/\n+/g, ' / '), focus: await pa.evaluate(() => document.activeElement?.textContent) });
    await L.shot(pa, '04-a-approve-dialog', false);
    await pa.locator('dialog[open]').getByRole('button', { name: 'Погодити' }).click(); await pa.waitForTimeout(900);
    if (await pa.getByRole('button', { name: 'Погодити попри попередження' }).count()) { note('A попередження', { t: await pa.locator('.ab-notice--warning').first().innerText() }); await pa.getByRole('button', { name: 'Погодити попри попередження' }).click(); await pa.waitForTimeout(900); }
    await L.shot(pa, '04-a-approved');
    note('A погоджено', { toasts: await toasts(pa), text: await mainText(pa, 500), focus: await pa.evaluate(() => (document.activeElement?.className || document.activeElement?.tagName) + '|' + document.activeElement?.getAttribute('aria-label')) });
    await L.go(ph, `/bookings/${id1}`);
    note('A HR бачить', { text: await mainText(ph, 400) });
    await ph.getByRole('button', { name: /^Сповіщення/ }).click(); await ph.waitForTimeout(300);
    note('A сповіщення HR', { label: await ph.getByRole('button', { name: /^Сповіщення/ }).getAttribute('aria-label'), first: (await ph.locator('.bell__list li').first().innerText()).replace(/\n+/g, ' / ') });
    await L.shot(ph, '04-a-hr-bell', false);
    await L.go(ph, '/mailbox');
    note('A скринька HR', { text: await mainText(ph, 500) });
  });

  await run('B розміщення', async () => {
    // заявка без залу з частини 1 (20.01) і конфлікт (19.01)
    await L.go(pa, '/placement?date=2027-01-20');
    const url1 = pa.url();
    const dateVal = await pa.locator('input[type=date]').inputValue();
    note('B розміщення: дата з адреси', { url: url1.replace(L.BASE, ''), dateVal });
    await pa.getByRole('button', { name: /^Застосувати вибрані/ }).click(); await pa.waitForTimeout(500);
    const dlg = await pa.locator('dialog[open]').innerText().catch(() => null);
    note('B діалог застосування', { dlg });
    if (dlg) { await L.shot(pa, '04-b-apply-dialog', false); await pa.locator('dialog[open] .ab-dialog__foot button').last().click(); }
    await pa.waitForTimeout(1200);
    await L.shot(pa, '04-b-applied');
    note('B застосовано', { toasts: await toasts(pa), text: await mainText(pa, 700) });
    const st = (await L.api(admin, 'GET', `/bookings/${ids.idAny}`)).body;
    note('B заявка без залу після', { status: st.status, room: st.slots[0].room_name });
    await L.go(pa, '/placement?date=2027-01-19');
    await L.shot(pa, '04-b-conflict-day');
    note('B день з конфліктом', { text: await mainText(pa, 1500) });
    if (await pa.getByRole('button', { name: /^Застосувати вибрані/ }).count()) {
      await pa.getByRole('button', { name: /^Застосувати вибрані/ }).click(); await pa.waitForTimeout(500);
      if (await pa.locator('dialog[open]').count()) await pa.locator('dialog[open] .ab-dialog__foot button').last().click();
      await pa.waitForTimeout(1200);
      const c = (await L.api(admin, 'GET', `/bookings/${ids.idC}`)).body;
      note('B конфлікт після', { toasts: await toasts(pa), status: c.status, room: c.slots[0].room_name, text: await mainText(pa, 500) });
      await L.shot(pa, '04-b-conflict-resolved');
      await L.go(pg, `/bookings/${ids.idC}`);
      note('B автор конфліктної заявки бачить', { text: await mainText(pg, 700) });
      await L.shot(pg, '04-b-author-sees');
    }
  });

  await run('C відхилення', async () => {
    await W.wizard(ph, { title: `${TAG} Заявка на відхилення`, format: 'Лекція', participants: 25, date: D2, start: '14:00', end: '16:00', room: 'Excellence' });
    const r = await W.submit(ph); idRej = r.id;
    await L.go(pa, `/bookings/${idRej}`);
    await pa.getByRole('button', { name: 'Відхилити', exact: true }).click(); await pa.waitForTimeout(300);
    note('C фокус у діалозі', { focus: await pa.evaluate(() => document.activeElement?.tagName + ':' + (document.activeElement?.textContent || '').slice(0, 30)) });
    await pa.locator('dialog[open]').getByRole('button', { name: 'Відхилити заявку' }).click(); await pa.waitForTimeout(300);
    note('C без причини', { err: await pa.locator('dialog[open] .ab-error').allInnerTexts(), focus: await pa.evaluate(() => document.activeElement?.tagName) });
    await L.shot(pa, '04-c-reject-empty', false);
    await pa.locator('dialog[open] textarea').fill('Зал потрібен для програми Академії, вільний Unity.');
    await pa.locator('dialog[open]').getByRole('button', { name: 'Відхилити заявку' }).click(); await pa.waitForTimeout(900);
    note('C відхилено', { toasts: await toasts(pa), text: await mainText(pa, 400), focus: await pa.evaluate(() => document.activeElement?.tagName + ':' + (document.activeElement?.textContent || '').slice(0, 30)) });
    await L.go(ph, `/bookings/${idRej}`);
    await L.shot(ph, '04-c-hr-rejected');
    note('C HR бачить', { text: await mainText(ph, 600) });
  });

  await run('D запит на зміну', async () => {
    await L.go(ph, `/bookings/${id1}`);
    await ph.getByRole('link', { name: 'Змінити заявку' }).click(); await ph.waitForLoadState('networkidle'); await ph.waitForTimeout(400);
    await L.shot(ph, '04-d-change-step1');
    note('D майстер зміни', { url: ph.url().replace(L.BASE, ''), text: await mainText(ph, 500) });
    await ph.getByLabel('Кількість учасників').fill('45');
    await ph.getByRole('button', { name: /^Далі: коли і де/ }).click(); await ph.waitForTimeout(500);
    await ph.getByLabel('День 1, кінець').selectOption('15:00'); await ph.waitForLoadState('networkidle'); await ph.waitForTimeout(400);
    await ph.getByRole('button', { name: /^Далі: послуги/ }).click(); await ph.waitForTimeout(400);
    await ph.getByRole('button', { name: /^Далі: перевірка/ }).click(); await ph.waitForTimeout(600); await ph.waitForLoadState('networkidle');
    await L.shot(ph, '04-d-change-review');
    note('D перевірка зміни', { text: await mainText(ph, 1400) });
    await ph.getByLabel('Причина зміни').fill('Додалася ще одна група');
    await ph.getByRole('button', { name: 'Надіслати зміну' }).click(); await ph.waitForTimeout(1200); await ph.waitForLoadState('networkidle');
    await L.shot(ph, '04-d-change-sent');
    note('D зміну надіслано', { url: ph.url().replace(L.BASE, ''), toasts: await toasts(ph), text: await mainText(ph, 900) });
    await L.go(pa, `/bookings/${id1}`);
    await L.shot(pa, '04-d-admin-change');
    const crText = await pa.locator('section', { hasText: 'Запити на зміну' }).last().innerText().catch(() => '');
    note('D адмін бачить запит', { crText: crText.replace(/\n+/g, ' / ') });
    await pa.getByRole('button', { name: 'Погодити зміну' }).click(); await pa.waitForTimeout(300);
    note('D діалог рішення', { dlg: await pa.locator('dialog[open]').innerText().catch(() => null) });
    if (await pa.locator('dialog[open]').count()) await pa.locator('dialog[open] .ab-dialog__foot button').last().click();
    await pa.waitForTimeout(1000);
    if (await pa.getByRole('button', { name: /попри/ }).count()) { note('D попередження зміни', { t: await pa.locator('.ab-notice--warning').allInnerTexts() }); await pa.getByRole('button', { name: /попри/ }).first().click(); await pa.waitForTimeout(900); }
    await L.shot(pa, '04-d-admin-change-decided');
    const st = (await L.api(admin, 'GET', `/bookings/${id1}`)).body;
    note('D після рішення', { toasts: await toasts(pa), participants: st.participants, end: st.slots[0].end_at, errs: await pa.locator('.ab-notice--danger').allInnerTexts() });
    // другий запит — відхилити
    await L.go(ph, `/bookings/${id1}/edit`);
    await ph.getByLabel('Кількість учасників').fill('55');
    for (const n of [/^Далі: коли і де/, /^Далі: послуги/, /^Далі: перевірка/]) { await ph.getByRole('button', { name: n }).click(); await ph.waitForTimeout(500); }
    await ph.waitForLoadState('networkidle');
    await ph.getByRole('button', { name: 'Надіслати зміну' }).click(); await ph.waitForTimeout(1200);
    note('D другий запит', { url: ph.url().replace(L.BASE, ''), text: await mainText(ph, 600) });
    // третій запит, поки другий відкритий
    await L.go(ph, `/bookings/${id1}`);
    note('D дії HR, поки запит відкритий', { actions: await ph.locator('.page-head__actions').innerText() });
    await L.go(pa, `/bookings/${id1}`);
    await pa.getByRole('button', { name: 'Відхилити зміну' }).click(); await pa.waitForTimeout(300);
    note('D діалог відхилення зміни', { dlg: await pa.locator('dialog[open]').innerText().catch(() => null) });
    if (await pa.locator('dialog[open]').count()) await pa.locator('dialog[open] .ab-dialog__foot button').last().click();
    await pa.waitForTimeout(900);
    note('D відхилено зміну', { toasts: await toasts(pa) });
    await L.go(ph, `/bookings/${id1}`);
    await L.shot(ph, '04-d-hr-after-decisions');
    note('D HR після рішень', { text: await mainText(ph, 1400) });
  });

  await run('E скасування', async () => {
    // звичайне: id1 (26.01)
    await L.go(ph, `/bookings/${id1}`);
    await ph.getByRole('button', { name: 'Скасувати', exact: true }).click(); await ph.waitForTimeout(300);
    note('E діалог (звичайне)', { dlg: (await ph.locator('dialog[open]').innerText()).replace(/\n+/g, ' / '), focus: await ph.evaluate(() => document.activeElement?.tagName + ':' + (document.activeElement?.textContent || '').slice(0, 30)) });
    await ph.locator('dialog[open]').getByRole('button', { name: 'Скасувати заявку' }).click(); await ph.waitForTimeout(300);
    note('E без причини', { err: await ph.locator('dialog[open] .ab-error').allInnerTexts(), focus: await ph.evaluate(() => document.activeElement?.tagName) });
    await ph.locator('dialog[open] select').selectOption({ index: 1 });
    await ph.locator('dialog[open] textarea').fill('Перенесли на лютий');
    await ph.locator('dialog[open]').getByRole('button', { name: 'Скасувати заявку' }).click(); await ph.waitForTimeout(900);
    await L.shot(ph, '04-e-cancelled');
    note('E скасовано', { toasts: await toasts(ph), text: await mainText(ph, 600) });
    // пізнє: заявка на завтра, адмін погоджує, HR скасовує
    const tomorrow = W.workday(1);
    await W.wizard(ph, { title: `${TAG} Нарада на завтра`, format: 'Нарада', participants: 8, date: tomorrow, start: '18:00', end: '19:00', stopAt: 1 });
    await L.shot(ph, '04-e-tomorrow-rooms');
    const fit = await ph.locator('.ab-room:not(.ab-room--unfit):not(.ab-room--any) .ab-room__name').allInnerTexts();
    note('E зали на завтра', { tomorrow, fit });
    await ph.getByRole('button', { name: new RegExp(`^Обрати ${fit[0]}$`) }).click(); await ph.waitForLoadState('networkidle'); await ph.waitForTimeout(300);
    await ph.getByRole('button', { name: /^Далі: послуги/ }).click(); await ph.waitForTimeout(500);
    await L.shot(ph, '04-e-tomorrow-services');
    note('E послуги на завтра (пізно)', { text: await mainText(ph, 1500) });
    await ph.getByRole('button', { name: /^Далі: перевірка/ }).click(); await ph.waitForTimeout(600); await ph.waitForLoadState('networkidle');
    const r = await W.submit(ph); idTom = r.id;
    note('E подано на завтра', { ...r, text: await mainText(ph, 400) });
    const stat = (await L.api(admin, 'GET', `/bookings/${idTom}`)).body.status;
    if (stat === 'pending') { await L.go(pa, `/bookings/${idTom}`); await pa.getByRole('button', { name: 'Погодити', exact: true }).click(); await pa.waitForTimeout(300); await pa.locator('dialog[open]').getByRole('button', { name: 'Погодити' }).click(); await pa.waitForTimeout(900); if (await pa.getByRole('button', { name: 'Погодити попри попередження' }).count()) { await pa.getByRole('button', { name: 'Погодити попри попередження' }).click(); await pa.waitForTimeout(900); } }
    await L.go(ph, `/bookings/${idTom}`);
    await ph.getByRole('button', { name: 'Скасувати', exact: true }).click(); await ph.waitForTimeout(400);
    await L.shot(ph, '04-e-late-dialog', false);
    note('E діалог (пізнє)', { stat, dlg: (await ph.locator('dialog[open]').innerText()).replace(/\n+/g, ' / ') });
    await ph.locator('dialog[open] select').selectOption({ index: 1 });
    await ph.locator('dialog[open]').getByRole('button', { name: 'Скасувати заявку' }).click(); await ph.waitForTimeout(900);
    await L.shot(ph, '04-e-late-cancelled');
    const c = (await L.api(admin, 'GET', `/bookings/${idTom}`)).body;
    note('E пізнє скасовано', { toasts: await toasts(ph), cancel: c.cancel, text: await mainText(ph, 500) });
  });

  L.save('04-ids.json', { TAG, id1, idRej, idTom });
  out.logs = { admin: admin.log, hr: hr.log, hrG: hrG.log };
  L.save('04-scenarios.json', out);
  console.log('LOGS', JSON.stringify(out.logs).slice(0, 2500));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
