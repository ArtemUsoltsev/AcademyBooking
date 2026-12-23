// «Сьогодні», календар, розміщення, посилання замовника: imp P1-1..5, ux P1-5/7/8, phones P1-2/6, a11y P1-6/7/8.
import { start, finish, ok, small, B } from './a-lib.mjs';
const { b, as, errs } = await start(); const D = '2026-12-28';
const url = (p) => p.url().replace(B, '');
/** Контраст тексту на суцільному тлі (перше непрозоре тло вгору), з прозорістю предків. */
const contrast = (p, sel, n = 40) => p.evaluate(([s, n]) => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const L = (c) => { const f = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const mix = (a, b2, k) => a.slice(0, 3).map((v, i) => v * k + b2[i] * (1 - k));
  return [...document.querySelectorAll(s)].slice(0, n).map((e) => {
    let bg = [255, 255, 255], op = 1, x = e, found = null, img = ''; while (x) { const c = getComputedStyle(x); op *= +c.opacity; const k = rgb(c.backgroundColor); if (!found && c.backgroundImage !== 'none') img = c.backgroundImage.slice(0, 160); if (!found && k[3] > 0.98) found = k; x = x.parentElement; } if (found) bg = found.slice(0, 3);
    const colors = [bg, ...(img.match(/rgba?\([^)]+\)/g) ?? []).map((c) => { const k = rgb(c); return mix(k, bg, k[3]); })];
    const t = rgb(getComputedStyle(e).color); const r = Math.min(...colors.map((g) => { const tt = mix(t, g, t[3] * op), a = L(tt), d = L(g); return (Math.max(a, d) + 0.05) / (Math.min(a, d) + 0.05); }));
    return { r: Math.round(r * 100) / 100, op, t: e.textContent.trim().slice(0, 26) };
  }).sort((a, b2) => a.r - b2.r);
}, [sel, n]);
try {
  let p = await as('u-admin'); await p.go('/today');
  const m = await p.evaluate(() => { const y = (t) => { const h = [...document.querySelectorAll('h2')].find((e) => e.textContent.startsWith(t)); return h ? Math.round(h.getBoundingClientRect().top + scrollY) : null; }; const s = [...document.querySelectorAll('.ab-panel')].find((e) => /^Служби/.test(e.textContent)); return { events: y('Заходи сьогодні'), holds: y('Резерви спливають'), services: y('Служби'), meals: y('Харчування'), h: document.documentElement.scrollHeight, svcRows: s?.querySelectorAll('.mini-list > li').length, svcText: s?.innerText.replace(/\s+/g, ' ').slice(0, 300) }; });
  ok('imp P1-1 / ux P1-8 «Заходи сьогодні» на першому екрані', m.events < 768 && m.services > m.events, m); await p.shot('today-fold'); await p.shot('today-full', true);
  const dates = (await p.api('GET', '/today')).body; ok('проблеми минулих заходів не на «Сьогодні»', [...dates.service_problems, ...dates.escalations].every((x) => x.first_start_at.slice(0, 10) >= dates.date), `проблем ${dates.service_problems.length}, не прийнятих ${dates.escalations.length}`);
  const rk = await p.evaluate(() => Math.max(...[...document.querySelectorAll('.qitem')].map((q) => q.querySelectorAll('.bline__main > .bline__risks li').length))); console.log('  P2-2/P2-14: найбільше попереджень у рядку без розгортання:', rk, '| рядків у черзі', await p.locator('.qitem').count());

  // --- календар
  await p.go('/calendar?date=' + D);
  const tight = await p.evaluate(() => [...document.querySelectorAll('.cal-tight')].map((e) => { const lane = e.closest('.ab-cal__lane').getBoundingClientRect(), r = e.getBoundingClientRect(); return { title: e.title.slice(0, 50), sr: e.querySelector('.sr-only').textContent, l: Math.round(((r.left - lane.left) / lane.width) * 100), w: Math.round((r.width / lane.width) * 100), fs: getComputedStyle(e.querySelector('span')).fontSize }; }));
  const start0 = await p.evaluate(() => { const c = document.querySelector('.ab-cal'); return [+getComputedStyle(c).getPropertyValue('--start'), +getComputedStyle(c).getPropertyValue('--hours')]; });
  ok('imp P1-2 «щільна зміна» стоїть у своєму проміжку', tight.length > 0 && tight.every((t) => { const [, h, mi] = t.sr.match(/з (\d\d):(\d\d)/); return Math.abs(((+h + mi / 60 - start0[0]) / start0[1]) * 100 - t.l) <= 1.5 && t.w > 1; }), tight); await p.shot('calendar');
  const via = await contrast(p, '.ab-ev--via span:not(.sr-only)'); ok('imp P1-5 контраст «суміжний: …»', via.length > 0 && via[0].r >= 4.5, via.slice(0, 2));
  const rev = await p.locator('.ab-ev.is-review').evaluateAll((e) => e.map((x) => [x.innerText.replace(/\s+/g, ' ').slice(0, 90), x.title])); const leg = await p.locator('.cal-legend').innerText(); ok('a11y P1-7 «Резерв сплив» — текстом і в легенді', rev.length > 0 && rev.every((x) => /Резерв сплив/.test(x[0])) && /Резерв сплив|сплив/.test(leg), [rev.slice(0, 2), leg.replace(/\s+/g, ' ')]);
  await p.go(`/calendar?date=${D}&company=co-energo`); const dim = await contrast(p, '.ab-ev.is-dim b, .ab-ev.is-dim span:not(.sr-only)', 80); ok('a11y P1-6 приглушені події: контраст', dim.length > 0 && dim[0].r >= 4.5, dim.slice(0, 3)); await p.shot('calendar-dim');
  await p.go(`/calendar?date=${D}&company=co-energo&view=week`); const dimw = await contrast(p, '.chip.is-dim', 80); ok('a11y P1-6 те саме в тижні', dimw.length > 0 && dimw[0].r >= 4.5, dimw.slice(0, 2)); await p.shot('week-dim');

  // --- розміщення: конфлікт видно, перерахунок, свій зал
  await p.go('/placement?date=' + D); await p.shot('placement', true);
  const cf = await p.locator('.ab-ev--conflict').evaluateAll((e) => e.map((x) => `${x.innerText.replace(/\s+/g, ' ').slice(0, 60)} | ${getComputedStyle(x).borderColor} | ${x.closest('section').getAttribute('aria-label')}`)); ok('imp P1-4 конфлікт червоним і словом', cf.length > 0 && cf.every((x) => /Конфлікт/.test(x)), cf);
  const state = async () => ({ rows: (await p.locator('.place-table tbody tr').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').slice(0, 60)), un: await p.locator('.place-list li a:first-of-type').count(), sum: (await p.locator('.place-sum').innerText()).replace(/\s+/g, ' ') });
  const s0 = await state(); console.log('  до', s0); await p.locator('.place-check input').first().uncheck(); await p.waitForTimeout(1200); const s1 = await state(); ok('ux P1-5 зняття позначки перераховує', JSON.stringify(s1.sum) !== JSON.stringify(s0.sum) || JSON.stringify(s1.rows) !== JSON.stringify(s0.rows), s1);
  await p.getByRole('button', { name: 'Повернути пропозицію сервісу' }).click(); await p.waitForTimeout(900);
  const sel = p.locator('.place-room select').first(); const o = await sel.locator('option').evaluateAll((x) => x.map((y) => [y.value, y.textContent])); const was = await sel.inputValue(); const other = o.find(([v]) => v !== was); const r = p.waitForResponse((x) => /\/placement\?/.test(x.url())); await sel.selectOption(other[0]); const u = (await r).url(); await p.waitForTimeout(700); ok('ux P1-5 свій зал фіксується', /pin=/.test(u) && (await sel.inputValue()) === other[0], `${other[1]} ${u.split('?')[1].slice(0, 120)}`);
  ok('ux P1-5 інші дні — кнопками', await p.getByRole('button', { name: /^Перенести на / }).count() > 0, (await p.getByRole('button', { name: /^Перенести на / }).allInnerTexts())); await p.getByRole('button', { name: 'Повернути пропозицію сервісу' }).click(); await p.waitForTimeout(900);
  await p.locator('.place-apply .ab-btn--primary').click(); await p.waitForTimeout(400); await p.locator('dialog[open] .ab-dialog__foot button').last().click(); await p.waitForTimeout(2500); console.log('  застосовано:', await p.toast(), '| фокус', await p.focused(), '| лишились:', (await p.locator('.place-left').allInnerTexts()).join().replace(/\s+/g, ' ')); ok('ux P1-5 перенесені погоджено одним кроком', /погоджено/.test(await p.toast()), await p.toast()); ok('a11y P1-5 після «Перенести» фокус не на body', (await p.focused()) !== 'BODY', await p.focused()); await p.shot('placement-after', true);
  // трекер
  const bk = (await p.api('GET', '/bookings?status=confirmed&limit=60&order=start_asc&from=2026-12-24')).body.items; await p.go('/bookings/' + bk[0].id); const tr = await p.locator('.ab-tracker').ariaSnapshot(); const cur = await p.locator('.ab-tracker [aria-current=step]').count(); const marks = await p.locator('.ab-tracker li').evaluateAll((l) => l.map((e) => { const c = getComputedStyle(e.querySelector('b'), '::before'); return `${e.dataset.state ?? 'next'}: mask ${c.maskImage.slice(0, 30)} border ${c.borderStyle} ${c.width}`; })); ok('a11y P1-8 етапи не лише кольором', cur === 1 && /виконано/.test(tr) && new Set(marks).size >= 3, marks); await p.locator('.ab-tracker').screenshot({ path: 'C:/Claude/AcademyBooking/docs/audit/2026-12-23/shots/a-tracker.png' });
  await p.context().close();

  // --- замовник: немає адміністраторських посилань
  for (const who of ['u-hr-energo', 'u-hr-grids']) { p = await as(who, { w: 375, h: 812 }); await p.go('/bookings'); const t = await p.locator('main').innerText(); ok(`imp P1-3 / ux P1-7 / phones P1-6 ${who}`, !/Розвести|оберіть зал перед погодженням/.test(t) && !(await p.locator('main a[href*=placement]').count()), (t.match(/.*[Зз]ал підбере.*/) ?? [''])[0]); ok(`phones P2-1 ${who} ширина`, (await p.over()) <= 0, String(await p.over())); if (who === 'u-hr-energo') { await p.shot('ph-hr-bookings'); await p.go('/placement?date=' + D); await p.waitForTimeout(500); ok('/placement для замовника — порожній стан з виходом', /До моїх заявок/.test(await p.locator('main').innerText()) && !(await p.locator('.ab-skel').count()) && !(await p.locator('.ab-notice--danger').count()), (await p.locator('main').innerText()).replace(/\s+/g, ' ')); await p.go('/today'); ok('ux P2-10 /today для замовника → заявки', url(p) === '/bookings', url(p)); } await p.context().close(); }
} catch (e) { ok('СКРИПТ', false, String(e).slice(0, 700)); }
await finish(b, errs);
