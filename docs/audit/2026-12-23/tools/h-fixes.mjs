// Перевірка виправлень першої черги й CSP у браузері. З кореня: node docs/audit/2026-12-23/tools/h-fixes.mjs [ширина]
// Сам піднімає сервер на :8824 зі свіжою базою data/h.sqlite і зібраним web/dist, наприкінці зупиняє його.
import { spawn } from 'node:child_process'; import { rmSync } from 'node:fs';
import { B, expect, iso, scenario, workday } from './e-lib.mjs';
const D = 'docs/audit/2026-12-23/data/';
for (const x of ['', '-wal', '-shm']) rmSync(`${D}h.sqlite${x}`, { force: true });
const srv = spawn(process.execPath, ['--no-warnings', 'src/main.ts'], { cwd: 'server', stdio: 'ignore', env: { ...process.env, PORT: '8824', BASE_PATH: '/booking', DB_PATH: `../${D}h.sqlite`, BACKUP_DIR: `../${D}h-b`, WEB_DIR: '../web/dist', PUBLIC_URL: B } });
for (let i = 0; i < 200; i++) { try { if ((await fetch(B + '/healthz')).ok) break; } catch { /* ще піднімається */ } await new Promise((r) => setTimeout(r, 200)); }

const AXE = await (await fetch('https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js')).text();
const d1 = workday(8), d2 = workday(9), d3 = workday(12);
const slot = (room, d, a, b) => ({ room_id: room, start_at: iso(d, a), end_at: iso(d, b) });
const resp = { name: 'Перевірка Відповідальна', phone: '+380 00 000 00 00' };
await scenario('h-fixes', async (T) => {
  const admin = await T.as('u-admin'); const csp = [];
  const watch = (p) => p.on('console', (m) => /Content Security Policy|Refused to/i.test(m.text()) && csp.push(`${p.url().replace(B, '')}: ${m.text().slice(0, 200)}`));
  watch(admin);
  const axe = async (p, name) => { await p.evaluate(AXE); const v = await p.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }).then((r) => r.violations.map((x) => `${x.id}: ${x.nodes[0].target}`))); T.ok(`axe: ${name}`, v.length === 0 && (await p.over()) <= 0, v.join('; ') || `ширше за екран на ${await p.over()}: ` + (await p.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 4).map((e) => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`).join(', ')))); };
  const make = async (p, title, slots, extra = {}, submit = {}) => {
    const b = await p.api('POST', '/bookings', { title, event_format: 'Тренінг', participants: 10, company_id: 'co-trading', responsible: resp, slots, ...extra });
    if (b.status >= 400) throw new Error(JSON.stringify(b.body));
    const s = await p.api('POST', `/bookings/${b.body.id}/submit`, { acknowledge_warnings: true, ...submit });
    if (s.status >= 400) throw new Error(JSON.stringify(s.body));
    return s.body;
  };
  const rooms = (await admin.api('GET', '/rooms')).body.filter((r) => r.kind === 'bookable'); const at = async (d, a, b) => { // перший зал, вільний у цей час
    for (const r of rooms) { const c = await admin.api('POST', '/availability/check', { slots: [slot(r.id, d, a, b)], participants: 10 }); if (!c.body.violations?.some((v) => v.level === 'block')) return r; } throw new Error('немає вільного залу'); };

  T.step('№3 «Продовжити резерв» у «Резерви спливають»');
  const r1 = await at(d3, '10:00', '12:00');
  const hold = await make(admin, 'Перевірка резерву', [slot(r1.id, d3, '10:00', '12:00')], {}, { hold_until: iso(workday(1), '18:00') });
  const before = hold.hold_until;
  await admin.go('/today'); await axe(admin, '«Сьогодні»');
  const btn = admin.getByRole('button', { name: 'Продовжити резерв «Перевірка резерву»' });
  if (await T.sees('рядок із кнопкою є', btn)) { await admin.press(btn); await T.sees('сказано, до якого дня', admin.locator('.ab-toast', { hasText: 'Резерв продовжено до' }));
    const after = (await admin.api('GET', `/bookings/${hold.id}`)).body.hold_until; T.ok('строк справді пізніший', after > before, `${before} → ${after}`); }

  T.step('№4 заступник без доручення');
  for (const d of (await admin.api('GET', '/delegations')).body) await admin.api('POST', `/delegations/${d.id}/revoke`); // у демо-даних доручення чинне
  const dep = await T.as('u-deputy'); watch(dep);
  const me = (await dep.api('GET', '/auth/me')).body; T.note('роль і права', `${me.active_role} ${me.permissions.join(',')}`);
  await dep.go('/'); T.ok('має екран заявок, а не порожню сторінку', dep.url().endsWith('/bookings') && (await dep.text()).length > 100, dep.url());
  await dep.go('/today'); T.ok('«Сьогодні» веде туди ж', dep.url().endsWith('/bookings'), dep.url());

  T.step('№5 виконавець бачить усі дні');
  const a1 = await at(d1, '10:00', '15:00'), a2 = await at(d2, '10:00', '13:00');
  const multi = await make(admin, 'Перевірка двох днів', [slot(a1.id, d1, '10:00', '15:00'), slot(a2.id, d2, '10:00', '13:00')]);
  if (multi.status !== 'confirmed') await admin.api('POST', `/bookings/${multi.id}/approve`, { acknowledge_warnings: true });
  const sr = await admin.api('POST', `/bookings/${multi.id}/service-requests`, { service_code: 'catering', items: [{ name: 'Вода перевірка', quantity: 10 }], send_now: true });
  T.ok('запит надіслано', sr.status < 300, JSON.stringify(sr.body).slice(0, 200));
  const prov = await T.as('u-catering'); watch(prov); await prov.go('/tasks');
  const card = prov.locator('.ab-task', { hasText: 'Вода перевірка' });
  if (await T.sees('картка є', card)) { const t = await card.first().innerText(); T.ok('обидва дні', t.includes('10:00–15:00') && t.includes('10:00–13:00'), t); await card.first().scrollIntoViewIfNeeded(); await prov.shot('task'); await axe(prov, 'завдання'); }

  T.step('№7 зміна з попередженням');
  const hr = await T.as('u-hr-trading'); watch(hr);
  const c1 = await at(d3, '14:00', '16:00');
  const bk = await make(hr, 'Перевірка зміни', [slot(c1.id, d3, '14:00', '16:00')]);
  if (bk.status !== 'confirmed') await admin.api('POST', `/bookings/${bk.id}/approve`, { acknowledge_warnings: true });
  const cr = await hr.api('POST', `/bookings/${bk.id}/change-requests`, { changes: { participants: c1.capacity + 5, items: [{ service_item_id: 'si-coffee', quantity: 12, serve_at: iso(d3, '15:00') }], slots: [slot(c1.id, d3, '14:30', '16:00')] }, reason: 'більше людей' });
  T.ok('запит створено', cr.status < 300, JSON.stringify(cr.body).slice(0, 300));
  await admin.go(`/bookings/${bk.id}`);
  await T.sees('назва залу в описі зміни', admin.locator('.cr li', { hasText: `14:30–16:00, ${c1.name}` }));
  await admin.press(admin.getByRole('button', { name: 'Погодити зміну' }));
  await admin.press(admin.locator('dialog[open]').getByRole('button', { name: 'Погодити зміну' }));
  await T.sees('показано попередження', admin.getByText('Перевірте попередження'));
  await admin.shot('change'); await axe(admin, 'картка із запитом на зміну');
  T.ok('до підтвердження нічого не змінено', (await admin.api('GET', `/bookings/${bk.id}`)).body.participants === 10);
  await admin.press(admin.getByRole('button', { name: 'Погодити зміну попри попередження' }));
  await T.sees('зміну погоджено', admin.locator('.ab-toast', { hasText: 'Зміну погоджено' }));
  T.ok('учасників стало більше', (await admin.api('GET', `/bookings/${bk.id}`)).body.participants === c1.capacity + 5);

  T.step('Незбережена заявка не дістається іншій людині');
  await hr.go('/new'); await hr.getByLabel('Назва заходу').fill('Таємна назва');
  await expect.poll(() => hr.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('ab-wizard')).length)).toBe(1);
  await hr.context().request.post(`${B}/api/auth/guest`, { data: { persona_id: 'u-hr-energo' } }); // інша людина в тій самій вкладці
  hr.on('dialog', (d) => d.accept()); await hr.go('/new');
  T.ok('поле порожнє', (await hr.getByLabel('Назва заходу').inputValue()) === '');
  await hr.getByLabel('Назва заходу').fill('Друга назва');
  await hr.press(hr.getByRole('button', { name: 'Вийти', exact: true }));
  await T.sees('попереджає перед виходом', hr.locator('dialog[open]', { hasText: 'не зберегли' })); await hr.shot('logout');
  await hr.press(hr.locator('dialog[open]').getByRole('button', { name: 'Вийти і стерти' }));
  await hr.waitForURL('**/vhid'); T.ok('введене стерто', await hr.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('ab-wizard')).length) === 0);

  T.step('Рік з п\'яти цифр у даті');
  const hr2 = await T.as('u-hr-trading'); await hr2.go(`/new?date=12027-01-20&step=0`);
  await hr2.getByLabel('Назва заходу').fill('Рік'); await hr2.getByLabel('Формат').selectOption({ index: 1 });
  await hr2.press(hr2.locator('.wizard-foot .ab-btn--primary')); await hr2.waitForTimeout(550); await hr2.press(hr2.locator('.wizard-foot .ab-btn--primary'));
  await T.sees('сказано про межу дат', hr2.getByText('в межах двох років'));
  T.ok('фокус на полі дати, «Invalid DateTime» не видно', await expect.poll(() => hr2.evaluate(() => document.activeElement?.type)).toBe('date').then(() => true, () => false) && !(await hr2.text()).includes('Invalid')); await hr2.shot('year'); await axe(hr2, 'форма з хибною датою');

  T.step('Налаштування і звіт');
  await admin.go('/settings?tab=system'); let f = admin.locator('[data-setting="hold_default_working_days"]');
  if (!(await f.count())) { await admin.getByRole('tab', { name: /строки/i }).click(); f = admin.locator('[data-setting="hold_default_working_days"]'); }
  await f.fill('9999'); await T.sees('межа налаштування названа', admin.getByText('від 1 до 60').first());
  await admin.go('/reports?p=custom&from=1900-01-01&to=2100-01-01'); await T.sees('звіт за століття — зрозуміла відмова', admin.getByText('не більше ніж за рік'));

  T.step('CSP на всіх екранах');
  for (const u of ['/today', '/calendar', '/placement', '/new', '/bookings', '/rooms', `/rooms/${rooms[0].id}`, '/tasks', '/reports', '/settings', '/mailbox', '/stand', `/display/${rooms[0].code}`]) { await admin.goto(B + u); await admin.waitForLoadState('networkidle'); }
  await admin.go('/rooms'); const img = await admin.evaluate(() => [...document.images].map((i) => [i.src.slice(0, 60), i.naturalWidth])); T.note('фото залів', JSON.stringify(img.slice(0, 3)));
  T.ok('фото завантажені', img.length > 0 && img.some(([, w]) => w > 0));
  await admin.go('/mailbox'); const fr = admin.locator('iframe'); if (!(await fr.count())) { const l = admin.locator('main button, main a').filter({ hasText: /заявк/i }).first(); if (await l.count()) await l.click(); }
  T.note('лист у рамці', (await fr.count()) ? (await admin.frameLocator('iframe').first().locator('body').innerText()).slice(0, 120) : 'рамки немає'); await admin.shot('mailbox');
  T.ok('порушень CSP немає', csp.length === 0, csp.slice(0, 5).join(' | '));
});
srv.kill();
