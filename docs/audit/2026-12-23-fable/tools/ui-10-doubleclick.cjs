// Подвійне натискання «Надіслати на погодження» без жодної затримки мережі, заявка «зал підбере адміністратор». Двічі.
const L = require('./ui-lib.cjs');
const W = require('./ui-wiz.cjs');
(async () => {
  const b = await L.launch();
  const hr = await L.ctxFor(b, L.PERSONA.hr2); const p = await hr.newPage();
  p.on('dialog', (d) => (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}));
  for (const n of [1, 2]) {
    const title = `UM${Date.now().toString(36).slice(-4)} Подвійний ${n}`;
    await W.wizard(p, { title, participants: 10, date: n === 1 ? '2027-02-10' : '2027-02-11', start: '10:00', end: '12:00', room: '*' });
    const posts = []; const on = (r) => { if (r.method() !== 'GET' && /\/api\/bookings/.test(r.url())) posts.push(r.method() + ' ' + r.url().replace(L.BASE, '').replace(/[0-9a-f-]{36}/, '<id>')); };
    p.on('request', on);
    await p.locator('.wizard-foot__bar .ab-btn--primary').dblclick();
    await p.waitForTimeout(3000); p.off('request', on);
    const r = (await L.api(hr, 'GET', `/bookings?limit=50&q=${encodeURIComponent(title)}`)).body;
    console.log(JSON.stringify({ n, title, url: p.url().replace(L.BASE, ''), posts, total: r.total, items: r.items.map((x) => `${x.number} ${x.status}`) }));
    await L.go(p, '/bookings'); await p.getByLabel('Пошук').fill(title).catch(() => {}); await p.keyboard.press('Enter'); await p.waitForTimeout(800);
    await L.shot(p, `10-doubleclick-${n}`);
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
