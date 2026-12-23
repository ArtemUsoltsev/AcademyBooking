// Стислий прогін: скрипт у назві й коментарі, довга назва, обрив/500/подвійний клік при подачі, минула сесія, два погоджувачі, часовий пояс браузера і дні переходу часу.
const L = require('./ui-lib.cjs');
const W = require('./ui-wiz.cjs');
const res = {};
const note = (s, d) => { res[s] = d; console.log('-', s, JSON.stringify(d ?? {}).slice(0, 1300)); };
const mainText = (page, n = 500) => page.evaluate((n) => (document.querySelector('main')?.innerText ?? document.body.innerText).replace(/\n+/g, ' / ').slice(0, n), n);
const T = 'UL' + Date.now().toString(36).slice(-4);
const count = async (ctx, q) => { const r = (await L.api(ctx, 'GET', `/bookings?limit=50&q=${encodeURIComponent(q)}`)).body; return { total: r.total, statuses: (r.items || []).map((x) => x.status) }; };
(async () => {
  const b = await L.launch();
  const admin = await L.ctxFor(b, L.PERSONA.admin), hr = await L.ctxFor(b, L.PERSONA.hr2);
  const pa = await admin.newPage(), ph = await hr.newPage();
  const run = async (name, fn) => { try { await fn(); } catch (e) { note(name + ' ПОМИЛКА СКРИПТА', { err: String(e).slice(0, 400) }); } };
  let dialogs = 0; for (const p of [pa, ph]) p.on('dialog', (d) => { dialogs++; (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}); });
  let idX, idP;

  if (0) await run('1', async () => {
    const evil = `${T}<img src=x onerror="window.__xss=1"><script>window.__xss=2</script><b>жирний</b>`;
    await W.wizard(ph, { title: evil, notes: evil, respName: `Тест<img src=x onerror="window.__xss=3">`, participants: 12, date: '2027-02-02', start: '10:00', end: '12:00', room: 'Excellence' });
    const r = await W.submit(ph); idX = r.id;
    const chk = async (p, where) => ({ where, xss: await p.evaluate(() => window.__xss ?? null), injected: await p.evaluate(() => document.querySelectorAll('main img[src="x"], main script, main b:not([class])').length), rawShown: await p.evaluate((t) => document.body.innerText.includes(t + '<img'), T) });
    const out = [await chk(ph, 'картка HR')];
    for (const u of [`/bookings/${idX}`, '/today', '/bookings', '/calendar?date=2027-02-02', '/placement?date=2027-02-02', '/tasks', '/mailbox']) { await L.go(pa, u); out.push(await chk(pa, 'адмін ' + u)); }
    await L.go(pa, '/mailbox'); const fr = pa.frameLocator('iframe').first();
    out.push({ where: 'лист', imgs: await fr.locator('img[src="x"]').count().catch(() => 'n/a') });
    await L.go(pa, `/bookings/${idX}`); await L.shot(pa, '09-xss-card');
    note('1 скрипт у назві', { id: idX, dialogs, out });
  });

  if (0) await run('2', async () => {
    const long = T + 'Д'.repeat(190);
    await W.wizard(ph, { title: long, participants: 1, date: '2027-02-03', start: '10:00', end: '12:00', room: '*' });
    const r = await W.submit(ph);
    const m = {};
    for (const w of [375, 1366]) { await ph.setViewportSize({ width: w, height: 800 }); await L.go(ph, `/bookings/${r.id}`); const o = await L.overflow(ph); m['card' + w] = `${o.scrollW}/${o.vw}`; await L.shot(ph, `09-long-card-${w}`); await L.go(ph, '/bookings?tab=draft'); const o2 = await L.overflow(ph); m['list' + w] = `${o2.scrollW}/${o2.vw}`; }
    await ph.setViewportSize({ width: 1366, height: 900 });
    await L.go(pa, '/today'); const o3 = await L.overflow(pa); m.today1366 = `${o3.scrollW}/${o3.vw}`;
    note('2 довга назва (190 без пробілів), 1 учасник', { id: r.id, label: r.label, m });
    // 0 учасників і 99999
    await W.wizard(ph, { title: `${T} нуль`, participants: 0, stopAt: 0 });
    await ph.getByRole('button', { name: /^Далі: коли і де/ }).click(); await ph.waitForTimeout(400);
    const zero = { url: ph.url().replace(L.BASE, ''), err: await ph.locator('.ab-error').allInnerTexts() };
    await ph.getByLabel('Кількість учасників').fill('99999'); await ph.waitForTimeout(200);
    note('2 учасники 0 і 99999', { zero, big: await ph.getByLabel('Кількість учасників').inputValue(), hint: await ph.locator('.ab-hint').allInnerTexts() });
    // дата в минулому
    await ph.getByLabel('Кількість учасників').fill('10'); await ph.getByRole('button', { name: /^Далі: коли і де/ }).click(); await ph.waitForTimeout(500);
    await ph.getByLabel('День 1, дата').fill('2026-12-01'); await ph.waitForTimeout(800);
    await ph.getByRole('button', { name: 'Доручити адміністратору' }).click().catch(() => {}); await ph.waitForTimeout(600);
    await ph.getByRole('button', { name: /^Далі: послуги/ }).click(); await ph.waitForTimeout(500);
    await ph.getByRole('button', { name: /^Далі: перевірка/ }).click().catch(() => {}); await ph.waitForTimeout(900);
    note('2 дата в минулому', { url: ph.url().replace(L.BASE, ''), text: await mainText(ph, 900), btnDisabled: await ph.locator('.wizard-foot__bar .ab-btn--primary').isDisabled().catch(() => null) });
    await L.shot(ph, '09-past-date');
  });

  await run('3 мережа', async () => {
    const title = `${T} Обрив`;
    await W.wizard(ph, { title, participants: 10, date: '2027-02-04', start: '10:00', end: '12:00', room: 'Excellence' });
    await ph.route('**/api/bookings', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
    await ph.locator('.wizard-foot__bar .ab-btn--primary').click(); await ph.waitForTimeout(1500);
    await L.shot(ph, '09-net-abort');
    note('3 обрив при подачі', { url: ph.url().replace(L.BASE, ''), alerts: await ph.locator('[role=alert]').allInnerTexts(), titleKept: await ph.evaluate((t) => document.body.innerText.includes(t), title), count: await count(hr, title) });
    await ph.unroute('**/api/bookings');
    // 500 на submit: чернетку вже створено, повтор не має плодити другу
    await ph.route('**/api/bookings/*/submit', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"internal","message":"boom"}' }));
    await ph.locator('.wizard-foot__bar .ab-btn--primary').click(); await ph.waitForTimeout(1500);
    note('3 помилка 500 на submit', { url: ph.url().replace(L.BASE, ''), alerts: await ph.locator('[role=alert]').allInnerTexts(), count: await count(hr, title) });
    await L.shot(ph, '09-net-500');
    await ph.unroute('**/api/bookings/*/submit');
    await ph.locator('.wizard-foot__bar .ab-btn--primary').click(); await ph.waitForTimeout(2000);
    note('3 повтор після 500', { url: ph.url().replace(L.BASE, ''), count: await count(hr, title) });
    // повільна мережа 3 с і подвійний клік
    const t2 = `${T} Повільно`;
    await W.wizard(ph, { title: t2, participants: 10, date: '2027-02-05', start: '10:00', end: '12:00', room: 'Excellence' });
    await ph.route('**/api/bookings', async (r) => { if (r.request().method() === 'POST') await new Promise((x) => setTimeout(x, 3000)); await r.continue(); });
    const btn = ph.locator('.wizard-foot__bar .ab-btn--primary');
    await btn.dblclick(); await ph.waitForTimeout(300); await btn.click({ force: true }).catch(() => {});
    note('3 під час очікування', { busy: await btn.getAttribute('aria-busy').catch(() => null), label: await btn.textContent().catch(() => null) });
    await ph.waitForTimeout(5500); await ph.unroute('**/api/bookings');
    note('3 подвійний клік на повільній мережі', { url: ph.url().replace(L.BASE, ''), count: await count(hr, t2) });
    idP = /\/bookings\/[^/]+$/.test(ph.url()) ? ph.url().split('/').pop() : null;
  });

  await run('4 двоє погоджують', async () => {
    const dep = await L.ctxFor(b, L.PERSONA.deputy); const pd = await dep.newPage();
    const st = (await L.api(admin, 'GET', `/bookings/${idP}`)).body.status;
    await L.go(pa, `/bookings/${idP}`); await L.go(pd, `/bookings/${idP}`);
    const ap = async (p) => { await p.getByRole('button', { name: 'Погодити', exact: true }).click(); await p.waitForTimeout(300); await p.locator('dialog[open]').getByRole('button', { name: 'Погодити' }).click(); await p.waitForTimeout(1200); if (await p.getByRole('button', { name: 'Погодити попри попередження' }).count()) { await p.getByRole('button', { name: 'Погодити попри попередження' }).click(); await p.waitForTimeout(1200); } };
    await ap(pa);
    const a1 = { toasts: await pa.locator('.ab-toast').allInnerTexts() };
    await ap(pd);
    await L.shot(pd, '09-second-approver');
    note('4 другий погоджувач', { before: st, first: a1, second: { toasts: await pd.locator('.ab-toast').allInnerTexts(), alerts: await pd.locator('[role=alert]').allInnerTexts(), text: await mainText(pd, 350) } });
    // HR редагує, поки адмін відхиляє: нова заявка
    await W.wizard(ph, { title: `${T} Гонка`, participants: 10, date: '2027-02-08', start: '10:00', end: '12:00', room: 'Excellence' });
    const r = await W.submit(ph);
    await L.go(ph, `/bookings/${r.id}/edit`); await ph.getByLabel('Кількість учасників').fill('14');
    await L.go(pa, `/bookings/${r.id}`); await ap(pa);
    for (const n of [/^Далі: коли і де/, /^Далі: послуги/, /^Далі: перевірка/]) { await ph.getByRole('button', { name: n }).click(); await ph.waitForTimeout(500); }
    const lbl = await ph.locator('.wizard-foot__bar .ab-btn--primary').textContent();
    await ph.locator('.wizard-foot__bar .ab-btn--primary').click(); await ph.waitForTimeout(1500);
    await L.shot(ph, '09-edit-after-approve');
    const bk = (await L.api(admin, 'GET', `/bookings/${r.id}`)).body;
    note('4 HR зберігає правку після погодження', { lbl, url: ph.url().replace(L.BASE, ''), alerts: await ph.locator('[role=alert]').allInnerTexts(), status: bk.status, participants: bk.participants, text: await mainText(ph, 300) });
    await dep.close();
  });

  await run('5 минула сесія', async () => {
    await W.wizard(ph, { title: `${T} Сесія`, participants: 10, date: '2027-02-09', start: '10:00', end: '12:00', room: 'Excellence' });
    await hr.clearCookies();
    await ph.locator('.wizard-foot__bar .ab-btn--primary').click(); await ph.waitForTimeout(2000);
    await L.shot(ph, '09-session-expired');
    note('5 подача без сесії', { url: ph.url().replace(L.BASE, ''), alerts: await ph.locator('[role=alert]').allInnerTexts(), text: (await ph.locator('body').innerText()).replace(/\n+/g, ' / ').slice(0, 300), stored: await ph.evaluate(() => Object.keys(sessionStorage)) });
  });

  if (0) await run('6', async () => {
    for (const tz of ['America/New_York', 'Asia/Tokyo']) {
      const c = await L.ctxFor(b, L.PERSONA.hrGrids, { timezoneId: tz }); const p = await c.newPage();
      const o = {};
      for (const d of ['2027-03-28', '2027-10-31']) {
        await W.wizard(p, { title: `${T} ${tz.split('/')[1]} ${d}`, participants: 10, date: d, start: '10:00', end: '12:00', room: '*' });
        o[d + ' review'] = (await p.locator('.facts--wide').innerText()).replace(/\n+/g, ' / ').match(/Час і зал[^/]*\/[^/]*/)?.[0];
        const r = await W.submit(p);
        const bk = r.id ? (await L.api(c, 'GET', `/bookings/${r.id}`)).body : null;
        o[d + ' saved'] = bk ? `${bk.slots[0].start_at} – ${bk.slots[0].end_at}` : 'не подано: ' + (await p.locator('[role=alert]').allInnerTexts()).join('|');
        o[d + ' card'] = r.id ? (await p.locator('table.ab-table tbody tr').first().innerText()).replace(/\s+/g, ' ') : null;
      }
      await L.go(p, '/calendar'); o.calToday = await p.locator('main').innerText().then((t) => t.split('\n').slice(0, 12).join(' / ').slice(0, 200));
      o.dateInput = await p.locator('input[type=date]').first().inputValue();
      await L.go(p, '/new'); o.newDefaultDate = '';
      await p.getByLabel('Назва заходу').fill('x'); await p.getByLabel('Формат').selectOption({ index: 1 }); await p.getByRole('button', { name: /^Далі: коли і де/ }).click(); await p.waitForTimeout(500);
      o.newDefaultDate = await p.getByLabel('День 1, дата').inputValue(); o.minDate = await p.getByLabel('День 1, дата').getAttribute('min');
      note('6 ' + tz, o);
      await c.close();
    }
  });
  note('LOG', { admin: admin.log.slice(0, 12), hr: hr.log.slice(0, 20), dialogs });
  L.save('09b-net-race-session.json', res);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
