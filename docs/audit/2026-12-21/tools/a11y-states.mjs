// axe на станах: вкладки, кроки форми, діалоги, меню, фільтр календаря. + дерево доступності діалогу
import { chromium, loginAs } from './pw.mjs';
import fs from 'node:fs';
const P = 8804, U = `http://localhost:${P}/booking`;
const AXE = 'https://cdnjs.cloudflare.com/ajax/libs/axe-core/4.10.2/axe.min.js';
const b = await chromium.launch();
const out = [];
async function axe(page, label) {
  await page.addScriptTag({ url: AXE }).catch(() => {});
  const r = await page.evaluate(async () => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    return res.violations.map((v) => ({ id: v.id, impact: v.impact, tags: v.tags.filter((t) => t.startsWith('wcag')), n: v.nodes.length, nodes: v.nodes.slice(0, 5).map((n) => ({ t: n.target.join(' '), html: n.html.slice(0, 160), msg: (n.any[0]?.message || n.all[0]?.message || n.none[0]?.message || '').slice(0, 200) })) }));
  });
  out.push({ label, v: r });
  console.log(label, '|', r.map((x) => `${x.id}(${x.impact},${x.n})`).join(' '));
}
const mk = async (who, vp = { width: 1366, height: 768 }, mobile = false) => {
  const ctx = await b.newContext({ viewport: vp, hasTouch: mobile, isMobile: mobile, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  await loginAs(ctx, P, who); return { ctx, page: await ctx.newPage() };
};
const go = async (page, p) => { await page.goto(U + p, { waitUntil: 'networkidle' }); await page.waitForTimeout(600); };

{ const { ctx, page } = await mk('u-admin');
  for (const t of ['deputy', 'settings', 'catalog', 'clients', 'suppliers', 'audit']) { await go(page, `/settings?tab=${t}`); await axe(page, `settings:${t}`); }
  await go(page, '/reports');
  for (const t of ['Бізнеси й надійність', 'Процес і служби']) { await page.getByRole('tab', { name: t }).click(); await page.waitForTimeout(500); await axe(page, `reports:${t}`); }
  await go(page, '/rooms?tab=equipment'); await axe(page, 'rooms:equipment');
  await go(page, '/calendar?date=2026-12-24&view=week'); await axe(page, 'calendar:week');
  await go(page, '/calendar?date=2026-12-24&company=co-energo'); await axe(page, 'calendar:filtered');
  await page.screenshot({ path: '../shots/a11y-calendar-filtered-dim.png' });
  // сповіщення
  await go(page, '/today');
  await page.getByRole('button', { name: /Сповіщення/ }).click(); await page.waitForTimeout(400);
  console.log('bell focus after open:', await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 90)));
  await axe(page, 'today:bell-open');
  await page.screenshot({ path: '../shots/a11y-bell-open.png' });
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  console.log('bell focus after Esc:', await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 90)));
  // діалоги на картці заявки на погодженні
  const pend = await (await ctx.request.get(`${U}/api/bookings?needs_action=true&limit=20`)).json();
  const p0 = pend.items.find((x) => x.status === 'pending');
  await go(page, `/bookings/${p0.id}`);
  const btns = await page.locator('main button').allInnerTexts(); console.log('card buttons:', btns.join(' | '));
  await page.getByRole('button', { name: 'Відхилити', exact: true }).first().click(); await page.waitForTimeout(400);
  const dlg = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d && { labelledby: d.getAttribute('aria-labelledby'), resolved: (d.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => !!document.getElementById(id)), focus: document.activeElement?.outerHTML.slice(0, 100) }; });
  console.log('dialog:', JSON.stringify(dlg));
  console.log('dialog aria snapshot:', (await page.locator('dialog[open]').ariaSnapshot()).slice(0, 300));
  const snap = await page.accessibility?.snapshot?.({ root: await page.$('dialog[open]') }).catch(() => null);
  console.log('dialog a11y name:', snap ? JSON.stringify({ role: snap.role, name: snap.name }) : 'n/a');
  await axe(page, 'card:reject-dialog');
  await page.screenshot({ path: '../shots/a11y-dialog-reject.png' });
  // натиснути «Відхилити заявку» без причини — чи оголошено помилку
  await page.locator('dialog[open] .ab-btn--danger').click(); await page.waitForTimeout(300);
  console.log('reject empty -> ', await page.evaluate(() => { const t = document.querySelector('dialog[open] textarea'); return { invalid: t?.getAttribute('aria-invalid'), describedby: t?.getAttribute('aria-describedby'), err: document.querySelector('dialog[open] .ab-error')?.textContent, focus: document.activeElement?.outerHTML.slice(0, 80) }; }));
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  console.log('focus after dialog Esc:', await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 90)));
  await ctx.close(); }

{ const { ctx, page } = await mk('u-hr-energo', { width: 1280, height: 720 });
  await go(page, '/new');
  await page.getByRole('button', { name: /^Далі/ }).click(); await page.waitForTimeout(400);
  const e = await page.evaluate(() => ({ focus: document.activeElement?.outerHTML.slice(0, 100), errs: [...document.querySelectorAll('.ab-error')].map((x) => x.textContent), invalid: [...document.querySelectorAll('[aria-invalid]')].length, describedby: [...document.querySelectorAll('input[aria-describedby],select[aria-describedby]')].length, required: [...document.querySelectorAll('[required],[aria-required]')].length, live: [...document.querySelectorAll('[role=alert],[aria-live]')].map((x) => x.outerHTML.slice(0, 80)) }));
  console.log('new: empty Next ->', JSON.stringify(e));
  await page.screenshot({ path: '../shots/a11y-new-errors.png', fullPage: true });
  await axe(page, 'new:step0-errors');
  await page.getByLabel(/Назва/).first().fill('Тест доступності');
  await page.locator('select').first().selectOption({ index: 1 });
  const part = page.getByLabel(/Учасник|Кількість|людей/i).first(); await part.fill('12');
  await page.getByRole('button', { name: /^Далі/ }).click(); await page.waitForTimeout(1500);
  console.log('step1 focus:', await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 100)), 'h:', await page.locator('h1,h2,h3').allInnerTexts().then((x) => x.slice(0, 6).join(' / ')));
  await axe(page, 'new:step1-rooms');
  await page.screenshot({ path: '../shots/a11y-new-step1.png', fullPage: true });
  const pick = await page.evaluate(() => [...document.querySelectorAll('.rooms-pick button')].map((x) => x.innerText.trim()).slice(0, 12));
  console.log('room pick buttons:', pick.join(' | '));
  fs.writeFileSync('a11y-states-results.json', JSON.stringify(out, null, 1));
  await ctx.close(); }
fs.writeFileSync('a11y-states-results.json', JSON.stringify(out, null, 1));
await b.close();
