// Сценарії ролей наскрізь: подача → погодження; конфлікт; без залу; резерв; відхилення; зміна; скасування.
const L = require('./ui-lib.cjs');
const W = require('./ui-wiz.cjs');
const out = { steps: [] };
const note = (s, d) => { out.steps.push({ s, ...d }); console.log('-', s, JSON.stringify(d ?? {}).slice(0, 700)); };
const mainText = (page, n = 900) => page.evaluate((n) => (document.querySelector('main')?.innerText ?? document.body.innerText).replace(/\n+/g, ' / ').slice(0, n), n);
const toasts = (page) => page.evaluate(() => [...document.querySelectorAll('.ab-toast')].map((t) => t.textContent));
const D1 = '2027-01-19', D2 = '2027-01-20', D3 = '2027-01-21';
const TAG = 'UI' + Date.now().toString(36).slice(-4);

(async () => {
  const b = await L.launch();
  const admin = await L.ctxFor(b, L.PERSONA.admin), hr = await L.ctxFor(b, L.PERSONA.hr), hrG = await L.ctxFor(b, L.PERSONA.hrGrids);
  const pa = await admin.newPage(), ph = await hr.newPage(), pg = await hrG.newPage();
  const run = async (name, fn) => { try { await fn(); } catch (e) { note(name + ' ПОМИЛКА СКРИПТА', { err: String(e).slice(0, 500) }); try { await L.shot(pa, `03-err-${name}-admin`); await L.shot(ph, `03-err-${name}-hr`); } catch {} } };

  let id1, idC, idAny, idRes, idRej;
  await run('S1', async () => {
    await W.wizard(ph, { title: `${TAG} Тренінг з переговорів`, participants: 30, date: D1, start: '10:00', end: '13:00', room: 'Excellence', services: ['Кава-пауза стандарт'], stopAt: 2 });
    await L.shot(ph, '03-s1-step3-services');
    note('S1 крок послуг', { text: await mainText(ph, 1500) });
    await ph.getByRole('button', { name: /^Далі: перевірка/ }).click();
    await ph.waitForTimeout(800);
    note('S1 після «Далі: перевірка»', { url: ph.url().replace(L.BASE, ''), foot: await ph.locator('.wizard-foot__err').textContent() });
    if (!/step=3/.test(ph.url())) {
      // час подачі обов'язковий
      const sel = ph.locator('.svc-time select').first();
      const opts = await sel.locator('option').allTextContents();
      note('S1 час подачі: варіанти', { opts });
      await sel.selectOption(opts[2] || opts[1]);
      await ph.getByRole('button', { name: /^Далі: перевірка/ }).click();
      await ph.waitForURL(/step=3/);
    }
    await ph.waitForLoadState('networkidle');
    await L.shot(ph, '03-s1-step4-review');
    note('S1 перевірка', { text: await mainText(ph, 1500) });
    const r = await W.submit(ph);
    id1 = r.id;
    await L.shot(ph, '03-s1-submitted');
    note('S1 надіслано', { ...r, text: await mainText(ph, 700), toasts: await toasts(ph) });
    // адмін
    await L.go(pa, '/today');
    const inQueue = await pa.getByText(`${TAG} Тренінг з переговорів`).count();
    note('S1 адмін бачить у «Сьогодні»', { inQueue });
    await L.go(pa, `/bookings/${id1}`);
    await L.shot(pa, '03-s1-admin-card');
    note('S1 адмін картка', { text: await mainText(pa, 900) });
    await pa.getByRole('button', { name: 'Погодити', exact: true }).click();
    await pa.waitForTimeout(300);
    const dlg = await pa.locator('dialog[open]').innerText().catch(() => null);
    note('S1 діалог погодження', { dlg, focused: await pa.evaluate(() => document.activeElement?.textContent) });
    await pa.locator('dialog[open]').getByRole('button', { name: 'Погодити' }).click();
    await pa.waitForTimeout(800);
    if (await pa.getByRole('button', { name: 'Погодити попри попередження' }).count()) { note('S1 попередження при погодженні', { text: await pa.locator('.ab-notice--warning').first().innerText() }); await pa.getByRole('button', { name: 'Погодити попри попередження' }).click(); await pa.waitForTimeout(800); }
    await L.shot(pa, '03-s1-admin-approved');
    note('S1 погоджено', { toasts: await toasts(pa), text: await mainText(pa, 500), focus: await pa.evaluate(() => document.activeElement?.className + '|' + document.activeElement?.getAttribute('aria-label')) });
    await L.go(ph, `/bookings/${id1}`);
    note('S1 HR бачить', { text: await mainText(ph, 500) });
    await L.shot(ph, '03-s1-hr-confirmed');
  });

  await run('S2 конфлікт', async () => {
    await W.wizard(pg, { title: `${TAG} Конфліктна нарада`, format: 'Нарада', participants: 20, date: D1, start: '11:00', end: '14:00', stopAt: 1 });
    await L.shot(pg, '03-s2-step2-before-pick');
    const reason = await pg.locator('.ab-room', { hasText: 'Excellence' }).first().innerText();
    note('S2 Excellence у підборі', { reason: reason.replace(/\n+/g, ' / ') });
    await pg.getByRole('button', { name: /^(Обрати|Все одно обрати) Excellence$/ }).click();
    await pg.waitForLoadState('networkidle'); await pg.waitForTimeout(500);
    await L.shot(pg, '03-s2-step2-picked');
    note('S2 після вибору зайнятого залу', { text: (await pg.locator('.slots').innerText()).replace(/\n+/g, ' / '), notices: await pg.locator('.ab-notice').allInnerTexts() });
    await pg.getByRole('button', { name: /^Далі: послуги/ }).click(); await pg.waitForTimeout(500);
    note('S2 чи пустило на послуги', { url: pg.url().replace(L.BASE, ''), foot: await pg.locator('.wizard-foot__err').textContent() });
    await pg.getByRole('button', { name: /^Далі: перевірка/ }).click(); await pg.waitForTimeout(800); await pg.waitForLoadState('networkidle');
    await L.shot(pg, '03-s2-step4');
    note('S2 перевірка', { text: await mainText(pg, 1400), btn: await pg.locator('.wizard-foot__bar .ab-btn--primary').textContent(), disabled: await pg.locator('.wizard-foot__bar .ab-btn--primary').isDisabled() });
    const r = await W.submit(pg, { ack: false });
    await L.shot(pg, '03-s2-after-first-click');
    note('S2 перше натискання', { ...r, warnbox: await pg.locator('.ab-notice--warning').allInnerTexts() });
    if (!r.id && await pg.getByRole('button', { name: 'Так, надіслати' }).count()) { await pg.getByRole('button', { name: 'Так, надіслати' }).click(); await pg.waitForURL(/\/bookings\/[^/]+$/, { timeout: 6000 }).catch(() => {}); await pg.waitForLoadState('networkidle'); }
    idC = /\/bookings\/[^/]+$/.test(pg.url()) && !/edit/.test(pg.url()) ? pg.url().split('/').pop() : null;
    await L.shot(pg, '03-s2-submitted');
    note('S2 результат', { idC, text: await mainText(pg, 800) });
    if (idC) {
      await L.go(pa, `/bookings/${idC}`);
      await L.shot(pa, '03-s2-admin-card');
      const ap = pa.getByRole('button', { name: 'Погодити', exact: true });
      note('S2 адмін картка', { text: await mainText(pa, 900), approveCount: await ap.count(), approveDisabled: await ap.count() ? await ap.isDisabled() : null, actions: await pa.locator('.page-head__actions').innerText() });
      await L.go(pa, '/today');
      const line = pa.locator('li, article, .bline, .queue__item, div').filter({ hasText: `${TAG} Конфліктна нарада` }).last();
      note('S2 рядок у «Сьогодні»', { text: (await line.locator('xpath=ancestor-or-self::*[self::li or self::article][1]').innerText().catch(async () => await line.innerText())).replace(/\n+/g, ' / ').slice(0, 500) });
    }
  });

  await run('S3 без залу', async () => {
    await W.wizard(ph, { title: `${TAG} Воркшоп без залу`, format: 'Воркшоп', participants: 15, date: D2, start: '10:00', end: '12:00', room: '*' });
    await L.shot(ph, '03-s3-step4');
    note('S3 перевірка', { text: await mainText(ph, 1200) });
    const r = await W.submit(ph);
    idAny = r.id;
    note('S3 надіслано', { ...r, text: await mainText(ph, 600) });
    await L.shot(ph, '03-s3-submitted');
    await L.go(pa, `/bookings/${idAny}`);
    await L.shot(pa, '03-s3-admin-card');
    const ap = pa.getByRole('button', { name: 'Погодити', exact: true });
    note('S3 адмін картка', { text: await mainText(pa, 1000), approveDisabled: await ap.count() ? await ap.isDisabled() : 'немає', links: await pa.locator('main a').evaluateAll((a) => a.map((x) => x.textContent + ' -> ' + x.getAttribute('href')).slice(0, 12)) });
    await L.go(pa, `/placement?date=${D2}`);
    await L.shot(pa, '03-s3-placement');
    note('S3 розміщення дня', { url: pa.url().replace(L.BASE, ''), text: await mainText(pa, 1500) });
  });

  await run('S4 резерв', async () => {
    await W.wizard(pa, { title: `${TAG} Резерв для клієнта`, format: 'Конференція', company: 'ТОВ «Альфа Консалт»', participants: 40, date: D3, start: '10:00', end: '15:00', room: 'Unity', hold: true });
    await L.shot(pa, '03-s4-step4-hold');
    note('S4 перевірка з резервом', { text: await mainText(pa, 1500) });
    const r = await W.submit(pa);
    idRes = r.id;
    await L.shot(pa, '03-s4-reserved');
    note('S4 резерв поставлено', { ...r, text: await mainText(pa, 700), actions: await pa.locator('.page-head__actions').innerText().catch(() => '') });
    if (idRes) {
      const before = (await L.api(admin, 'GET', `/bookings/${idRes}`)).body.hold_until;
      await pa.getByRole('button', { name: 'Продовжити резерв' }).click(); await pa.waitForTimeout(800);
      const after = (await L.api(admin, 'GET', `/bookings/${idRes}`)).body.hold_until;
      note('S4 продовження резерву', { before, after, toasts: await toasts(pa) });
      await pa.getByRole('button', { name: 'Продовжити резерв' }).click(); await pa.waitForTimeout(800);
      const after2 = (await L.api(admin, 'GET', `/bookings/${idRes}`)).body.hold_until;
      note('S4 продовження вдруге', { after2, toasts: await toasts(pa), err: await pa.locator('.ab-notice--danger').allInnerTexts() });
      await L.shot(pa, '03-s4-extended');
      await L.go(pa, `/calendar?date=${D3}`);
      await L.shot(pa, '03-s4-calendar');
    }
  });

  await run('S5 відхилення', async () => {
    await W.wizard(ph, { title: `${TAG} Заявка на відхилення`, format: 'Лекція', participants: 25, date: D2, start: '14:00', end: '16:00', room: 'Excellence' });
    const r = await W.submit(ph); idRej = r.id;
    note('S5 подано', r);
    await L.go(pa, `/bookings/${idRej}`);
    await pa.getByRole('button', { name: 'Відхилити', exact: true }).click(); await pa.waitForTimeout(300);
    await pa.locator('dialog[open]').getByRole('button', { name: 'Відхилити заявку' }).click(); await pa.waitForTimeout(300);
    note('S5 відхилення без причини', { err: await pa.locator('dialog[open] .ab-error').allInnerTexts(), focus: await pa.evaluate(() => document.activeElement?.tagName) });
    await pa.locator('dialog[open] textarea').fill('Зал потрібен для програми Академії, вільний Unity.');
    await pa.locator('dialog[open]').getByRole('button', { name: 'Відхилити заявку' }).click(); await pa.waitForTimeout(800);
    await L.shot(pa, '03-s5-rejected');
    note('S5 відхилено', { toasts: await toasts(pa), text: await mainText(pa, 500) });
    await L.go(ph, `/bookings/${idRej}`);
    await L.shot(ph, '03-s5-hr-rejected');
    note('S5 HR бачить', { text: await mainText(ph, 700), actions: await ph.locator('.page-head__actions').innerText().catch(() => '') });
  });

  L.save('03-ids.json', { TAG, id1, idC, idAny, idRes, idRej });
  out.logs = { admin: admin.log, hr: hr.log, hrG: hrG.log };
  L.save('03-scenarios.json', out);
  console.log('LOGS', JSON.stringify(out.logs).slice(0, 2500));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
