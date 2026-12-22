// Перевірка екранів після code review 2026-12-22: node review.mjs. Сервер 8811 зі свіжою базою і web/dist.
import { chromium, loginAs } from './pw.mjs';
const P = 8811, B = `http://localhost:${P}/booking`, S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/review-';
const b = await chromium.launch();
const errs = [];
let failed = 0;
const ok = (name, cond, info = '') => { if (!cond) failed++; console.log(cond ? 'ТАК ' : 'НІ  ', name, info); };
async function as(persona) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  await loginAs(ctx, P, persona); const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errs.push(String(e)));
  return p;
}
const api = async (p, method, path, data) => { const r = await p.request.fetch(`${B}/api${path}`, { method, data }); const t = await r.text(); return { status: r.status(), body: t ? JSON.parse(t) : null }; };
const day = (n) => { const d = new Date(Date.now() + n * 864e5); while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const open = async (p, u) => { await p.goto(B + u); await p.waitForLoadState('networkidle'); await p.waitForTimeout(300); };
const iso = (d, t) => new Date(`${d}T${t}:00+02:00`).toISOString();
try {
  const a = await as('u-admin');
  // обслуговування: лише в дати, коли зал справді закритий
  const D1 = day(30), D2 = day(45);
  await api(a, 'PATCH', '/rooms/room-cinema', { status: 'maintenance', maintenance_from: iso(D1, '00:00'), maintenance_to: iso(D1, '23:59'), maintenance_note: 'Заміна проєктора' });
  await open(a, '/rooms'); ok('каталог каже, з якого числа', (await a.locator('.room-card', { hasText: 'Cinema' }).innerText()).includes('Обслуговування з ' + D1.slice(8) + '.' + D1.slice(5, 7)));
  await open(a, '/rooms/room-cinema'); ok('картка залу: закриють', /закриють на обслуговування з/i.test(await a.locator('main').innerText()));
  const c = await as('u-hr-energo');
  const fill = async (title) => { await open(c, '/new'); await c.getByLabel('Назва заходу').fill(title); await c.getByLabel('Формат').selectOption({ index: 1 }); await c.getByLabel('Учасників').fill('15'); };
  const next = () => c.locator('.wizard-foot .ab-btn--primary').click();
  await fill('Перевірка обслуговування'); await next(); await c.waitForTimeout(500);
  const cinema = c.locator('.ab-room').filter({ has: c.getByRole('heading', { name: 'Cinema', exact: true }) });
  await c.locator('input[type=date]').first().fill(D1); await c.waitForTimeout(900); ok('у день обслуговування зал не підходить', (await cinema.innerText()).includes('на обслуговуванні'));
  await c.locator('input[type=date]').first().fill(D2); await c.waitForTimeout(900); ok('в інший день — без позначки', !(await cinema.innerText()).includes('на обслуговуванні'));
  await a.screenshot({ path: S + 'room.png' });

  // невдала спроба надіслати й повтор: одна заявка, а не дві
  const T = 'Перевірка дублів ' + Date.now();
  await fill(T); await next(); await c.waitForTimeout(500);
  await c.locator('input[type=date]').first().fill(D2); await c.waitForTimeout(900);
  await c.locator('.ab-room').filter({ hasNotText: 'Не підходить' }).nth(1).getByRole('button').first().click(); await c.waitForTimeout(700);
  await next(); await c.waitForTimeout(500); await next(); await c.waitForTimeout(900);
  let block = true;
  await c.route('**/submit', (r) => (block ? r.abort() : r.continue()));
  await next(); await c.waitForTimeout(900); block = false; await next(); await c.waitForURL(/\/bookings\/[^/]+$/);
  const same = (await api(c, 'GET', `/bookings?q=${encodeURIComponent(T.toLowerCase())}&limit=50`)).body.items;
  ok('після повтору заявка одна', same.length === 1, `знайдено ${same.length}: ${same.map((x) => x.status)}`);
  await fill(T + ' друга'); const left = await c.evaluate(() => Object.keys(sessionStorage).filter((k) => k.endsWith(':draft'))); ok('нова заявка не чіпляється до попередньої', left.length === 0);

  // обід — у перший день заходу, навіть якщо дні додано не по порядку
  const LATE = day(47), EARLY = day(40), T2 = 'Перевірка днів ' + Date.now();
  await fill(T2); await next(); await c.waitForTimeout(400);
  await c.getByRole('button', { name: 'Зал підбере' }).or(c.getByRole('button', { name: 'Доручити адміністратору' })).first().click();
  await c.locator('input[type=date]').first().fill(LATE); await c.getByRole('button', { name: 'Додати день' }).click(); await c.locator('input[type=date]').nth(1).fill(EARLY); await c.waitForTimeout(900);
  await next(); await c.waitForTimeout(600);
  await c.locator('#svc-si-lunch').check(); await c.locator('.svc-line', { has: c.locator('#svc-si-lunch') }).locator('select').first().selectOption('12:00'); await c.waitForTimeout(300);
  await c.getByRole('button', { name: 'Зберегти чернетку' }).first().click(); await c.waitForURL(/\/bookings\/[^/]+$/);
  const made = (await api(c, 'GET', '/bookings/' + c.url().split('/').pop().split('?')[0])).body;
  ok('обід у перший день', made.items[0].serve_at?.slice(0, 10) === EARLY, `${made.items[0].serve_at} / ${EARLY}`);

  // стан техніки: після зміни в іншому місці список показує нове
  const eq = (await api(a, 'GET', '/equipment')).body.find((e) => e.room_id && e.status === 'working');
  await open(a, '/rooms/' + eq.room_id); const row = a.locator('tr', { hasText: eq.inventory_no ?? eq.name }).first(), sel = row.locator('select');
  await sel.selectOption('repair'); await row.getByRole('button', { name: 'Зберегти' }).click(); await a.waitForTimeout(900);
  ok('стан збережено і кнопки зникли', (await sel.inputValue()) === 'repair' && (await row.getByRole('button', { name: 'Зберегти' }).count()) === 0);
  await api(a, 'PATCH', '/equipment/' + eq.id, { status: 'working' }); await a.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); }); await a.goto(B + '/rooms'); await a.goBack(); await a.waitForLoadState('networkidle'); await a.waitForTimeout(500);
  ok('список показує стан з бази', (await sel.inputValue()) === 'working' && (await row.getByRole('button', { name: 'Зберегти' }).count()) === 0);

  // розміщення: дві частини дня однієї заявки мають свій час у кожному рядку
  const D3 = day(60), T3 = 'Дві частини ' + Date.now();
  const mk = await api(c, 'POST', '/bookings', { title: T3, event_format: 'Тренінг', participants: 12, slots: [{ room_id: null, start_at: iso(D3, '09:00'), end_at: iso(D3, '11:00') }, { room_id: null, start_at: iso(D3, '14:00'), end_at: iso(D3, '16:00') }] });
  await api(c, 'POST', `/bookings/${mk.body.id}/submit`, { acknowledge_warnings: true });
  await open(a, '/placement?date=' + D3); const rows = await a.locator('.place-table tbody tr', { hasText: T3 }).allInnerTexts();
  ok('у розміщенні різний час двох слотів', rows.some((r) => r.includes('09:00–11:00')) && rows.some((r) => r.includes('14:00–16:00')), JSON.stringify(rows.map((r) => r.replace(/\s+/g, ' ').slice(0, 90))));
  await a.screenshot({ path: S + 'placement.png' });
  await open(a, '/today'); ok('«Сьогодні» відкривається', /Заходи сьогодні/.test(await a.locator('main').innerText())); await a.screenshot({ path: S + 'today.png' });
} catch (e) { failed++; console.log('ПОМИЛКА', String(e).slice(0, 600)); }
console.log('помилки сторінок:', errs.length, errs.slice(0, 5)); console.log(failed ? `НЕ ПРОЙШЛО: ${failed}` : 'УСЕ ПРОЙШЛО');
await b.close();
