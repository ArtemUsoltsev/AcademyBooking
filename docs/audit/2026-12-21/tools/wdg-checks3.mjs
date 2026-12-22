// web-design-guidelines: живі перевірки, частина 3 (:8803)
import { chromium, loginAs } from './pw.mjs';
const P = 8803, U = `http://localhost:${P}/booking`;
const SH = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/';
const out = (k, v) => console.log(JSON.stringify({ k, v }));
const b = await chromium.launch();
async function ctxFor(persona, vp = { width: 1366, height: 768 }, extra = {}) {
  const c = await b.newContext({ viewport: vp, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...extra });
  await loginAs(c, P, persona); return c;
}
const step = async (name, fn) => { try { await fn(); } catch (e) { out(name + ':ERR', String(e).slice(0, 300)); } };
const widest = (p) => p.evaluate(() => {
  const cw = document.documentElement.clientWidth; const res = [];
  for (const e of document.querySelectorAll('body *')) { const r = e.getBoundingClientRect(); if (r.right > cw + 1 && r.width > 0) res.push(`${e.tagName}.${(e.className || '').toString().slice(0, 30)} right=${Math.round(r.right)} "${(e.textContent || '').trim().slice(0, 30)}"`); }
  return res.slice(0, 8);
});

// 1. Що переповнює /bookings на телефоні (замовник)
await step('bookingsPhone', async () => {
  const c = await ctxFor('u-hr-energo', { width: 375, height: 812 }); const p = await c.newPage();
  await p.goto(`${U}/bookings`); await p.waitForSelector('.ab-tab');
  out('bookingsPhone.wide', await widest(p));
  await p.screenshot({ path: SH + 'wdg-13-bookings-phone.png' });
  await p.evaluate(() => scrollTo(400, 0)); await p.waitForTimeout(200);
  await p.screenshot({ path: SH + 'wdg-13b-bookings-phone-scrolled-x.png' });
  await c.close();
});

// 2. Довга назва без пробілів: чернетка через API і показ у списку й картці на телефоні
await step('longTitle', async () => {
  const c = await ctxFor('u-hr-energo', { width: 375, height: 812 }); const p = await c.newPage();
  const ref = await (await c.request.get(`${U}/api/reference`)).json();
  const me = await (await c.request.get(`${U}/api/auth/me`)).json();
  const title = 'Стратегічна_сесія_з_трансформації_енергетичного_бізнесу_ДТЕК_2027_повна_програма';
  const r = await c.request.post(`${U}/api/bookings`, { data: {
    title, event_kind: 'internal', event_format: ref.event_formats[0], company_id: me.user.company.id,
    responsible: { name: 'Тест', email: null, phone: null }, participants: 10, equipment: [], items: [],
    slots: [{ room_id: 'r-218', start_at: '2027-01-05T08:00:00Z', end_at: '2027-01-05T10:00:00Z' }] } });
  const bk = await r.json(); out('longTitle.create', { status: r.status(), id: bk.id, msg: bk.message });
  if (!bk.id) return;
  await p.goto(`${U}/bookings/${bk.id}`); await p.waitForSelector('h1');
  out('longTitle.card', await widest(p));
  await p.screenshot({ path: SH + 'wdg-14-long-title-card.png' });
  await p.goto(`${U}/bookings?tab=drafts`); await p.waitForSelector('.bline');
  out('longTitle.list', await widest(p));
  await p.screenshot({ path: SH + 'wdg-15-long-title-list.png' });
  await c.close();
});

// 3. Майстер, крок 2: другий день — чи можна з клавіатури перемкнути «активний» день
await step('slotKeyboard', async () => {
  const c = await ctxFor('u-hr-energo'); const p = await c.newPage();
  await p.goto(`${U}/new`); await p.waitForSelector('.wizard-foot');
  await p.getByLabel('Назва заходу').fill('Перевірка днів');
  await p.getByLabel('Формат').selectOption({ index: 1 });
  await p.getByRole('button', { name: /Далі/ }).click(); await p.waitForSelector('.slot');
  await p.getByRole('button', { name: 'Додати день' }).click(); await p.waitForTimeout(400);
  const h = async () => p.locator('.rooms-pick').locator('xpath=ancestor::section').locator('h3').first().innerText().catch(() => p.locator('.ab-panel h3').nth(1).innerText());
  const before = await h();
  // фокус у дату першого дня з клавіатури
  await p.locator('.slot').first().locator('input[type=date]').focus(); await p.keyboard.press('ArrowUp'); await p.waitForTimeout(400);
  const afterKey = await h();
  await p.locator('.slot').first().click({ position: { x: 5, y: 5 } }); await p.waitForTimeout(400);
  out('slotKeyboard', { before, afterKeyboardInDay1: afterKey, afterMouseClick: await h(), slotRole: await p.locator('.slot').first().getAttribute('role'), slotTab: await p.locator('.slot').first().getAttribute('tabindex') });
  await p.screenshot({ path: SH + 'wdg-16-wizard-two-days.png', fullPage: false });
  // кроки на телефоні
  await p.setViewportSize({ width: 375, height: 812 }); await p.waitForTimeout(300);
  await p.screenshot({ path: SH + 'wdg-17-wizard-step2-phone.png' });
  out('wizardPhone.wide', await widest(p));
  // календар: чи можна почати заявку з клавіатури з вільного місця
  await c.close();
});

// 4. Виконавець з листа: ?request=<id> — чи видно картку без прокрутки
await step('taskFocus', async () => {
  const c = await ctxFor('u-catering', { width: 375, height: 812 }); const p = await c.newPage();
  const tasks = await (await c.request.get(`${U}/api/tasks?status=sent,accepted,problem`)).json();
  const last = tasks[tasks.length - 1]; if (!last) { out('taskFocus', 'немає завдань'); return; }
  await p.goto(`${U}/tasks?request=${last.id}`); await p.waitForSelector('.ab-task'); await p.waitForTimeout(800);
  out('taskFocus', await p.evaluate((id) => { const e = document.getElementById('task-' + id); const r = e?.getBoundingClientRect(); return { found: !!e, top: r && Math.round(r.top), vh: innerHeight, scrollY, active: document.activeElement?.tagName, count: document.querySelectorAll('.ab-task').length }; }, last.id));
  await p.screenshot({ path: SH + 'wdg-18-tasks-request-link.png' });
  // проблема: autoFocus і цілі дотику
  out('taskTargets', await p.evaluate(() => [...document.querySelectorAll('.ab-task button, .ab-task a')].slice(0, 10).map((e) => { const r = e.getBoundingClientRect(); return `${(e.textContent || '').trim().slice(0, 22)} ${Math.round(r.width)}x${Math.round(r.height)}`; })));
  await c.close();
});

// 5. Запит службі вручну: поле кількості не стирається
await step('qty', async () => {
  const c = await ctxFor('u-admin'); const p = await c.newPage();
  const list = await (await c.request.get(`${U}/api/bookings?status=confirmed&from=2026-12-28&limit=5`)).json();
  const id = list.items[0]?.id; await p.goto(`${U}/bookings/${id}`); await p.waitForSelector('h1');
  await p.getByRole('button', { name: 'Додати запит' }).click(); await p.waitForSelector('dialog[open]');
  const q = p.getByLabel('Кількість');
  await q.click(); await q.press('Control+a'); await q.press('Backspace'); const v0 = await q.inputValue();
  await p.keyboard.type('5'); const v1 = await q.inputValue();
  out('qty', { afterClear: v0, afterType5: v1 });
  await p.screenshot({ path: SH + 'wdg-19-add-service-qty.png' });
  await p.keyboard.press('Escape');
  // кнопки «Скасувати запит» службам на картці — без підтвердження
  out('svcCancelBtns', await p.getByRole('button', { name: 'Скасувати запит' }).count());
  await p.locator('.svc-row').first().scrollIntoViewIfNeeded().catch(() => {});
  await p.screenshot({ path: SH + 'wdg-20-service-cancel-no-confirm.png' });
  await c.close();
});

// 6. Календар день на телефоні: що видно, чи прокручується сітка
await step('calPhone', async () => {
  const c = await ctxFor('u-hr-energo', { width: 375, height: 812 }); const p = await c.newPage();
  await p.goto(`${U}/calendar?date=2026-12-22`); await p.waitForSelector('.ab-cal');
  out('calPhone', await p.evaluate(() => { const g = document.querySelector('.ab-cal'); return { calSW: g.scrollWidth, calCW: g.clientWidth, evs: document.querySelectorAll('.ab-ev').length, firstEvW: Math.round(document.querySelector('.ab-cal__lane .ab-ev:not(.ab-ev--buffer)')?.getBoundingClientRect().width ?? 0) }; }));
  await p.screenshot({ path: SH + 'wdg-21-calendar-day-phone.png' });
  await c.close();
});

await b.close();
