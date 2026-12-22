// impeccable: знімки й вимірювання. node tools/imp-shots.mjs
import { chromium, loginAs } from './pw.mjs';
import fs from 'node:fs';
const PORT = 8802, BASE = `http://localhost:${PORT}/booking`;
const OUT = new URL('../shots/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const metrics = [];
const b = await chromium.launch();

async function measure(p, name, mobile) {
  return p.evaluate(({ mobile }) => {
    const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const prim = [...document.querySelectorAll('.ab-btn--primary')].filter(vis).map(e => e.textContent.trim().slice(0, 40));
    const h1 = [...document.querySelectorAll('h1')].map(e => e.textContent.trim().slice(0, 60));
    const over = document.documentElement.scrollWidth - window.innerWidth;
    const wide = [];
    if (over > 0) for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.right > window.innerWidth + 1 && vis(el) && el.children.length < 6) { wide.push((el.className?.toString?.() || el.tagName).slice(0, 50) + ' r=' + Math.round(r.right)); if (wide.length > 6) break; } }
    let small = [];
    if (mobile) for (const el of document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], summary, label.ab-choice')) {
      if (!vis(el)) continue; const r = el.getBoundingClientRect();
      if (r.height < 44 || (r.width < 44 && el.tagName !== 'A')) small.push(`${el.tagName.toLowerCase()}.${(el.className?.toString?.()||'').split(' ')[0]} "${(el.textContent||el.getAttribute('aria-label')||'').trim().slice(0,24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const txt = document.body.innerText;
    const emoji = (txt.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u2190-\u21FF\u2713\u2714\u2715\u2716\u00D7\u2605\u2606\u24C2]/gu) || []);
    const dark = [];
    for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.width * r.height < 20000 || !vis(el)) continue; const bg = getComputedStyle(el).backgroundColor; const m = bg.match(/\d+/g); if (m && +m[3 ?? 1] !== 0 && m.length >= 3 && (+m[0] + +m[1] + +m[2]) < 150 && (m[3] === undefined || +m[3] > 0.5)) dark.push((el.className?.toString?.() || el.tagName).slice(0, 40) + ` ${Math.round(r.width)}x${Math.round(r.height)}`); }
    return { prim, h1, over, wide, smallCount: small.length, small: small.slice(0, 12), emoji: [...new Set(emoji)], dark: dark.slice(0, 5), height: document.documentElement.scrollHeight };
  }, { mobile });
}

async function ctxFor(persona, vp, mobile = false) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
  if (persona) await loginAs(ctx, PORT, persona);
  return ctx;
}

async function shot(ctx, path, name, { mobile = false, full = true, act } = {}) {
  const p = await ctx.newPage(); const errs = [];
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });
  p.on('pageerror', e => errs.push('pageerror ' + e.message.slice(0, 120)));
  await p.goto(BASE + path, { waitUntil: 'networkidle' }).catch(e => errs.push('goto ' + e.message.slice(0, 80)));
  await p.waitForTimeout(700);
  if (act) { try { await act(p); await p.waitForTimeout(700); } catch (e) { errs.push('act ' + e.message.slice(0, 100)); } }
  await p.screenshot({ path: OUT + `imp-${name}.png`, fullPage: full });
  if (full) await p.screenshot({ path: OUT + `imp-${name}-fold.png`, fullPage: false });
  const m = await measure(p, name, mobile);
  metrics.push({ name, path, errs, ...m });
  await p.close();
}

// пошук заявок
const api = await ctxFor('u-admin', { width: 1366, height: 768 });
const list = (await (await api.request.get(BASE + '/api/bookings?limit=300')).json()).items;
let caterId = null, pendingId = list.find(x => x.status === 'pending')?.id, confirmedId = null;
for (const x of list.filter(x => ['pending', 'confirmed', 'tentative'].includes(x.status))) {
  const d = await (await api.request.get(BASE + '/api/bookings/' + x.id)).json();
  const s = JSON.stringify(d);
  const fut = (d.slots?.[0]?.start_at || '') > '2026-12-21';
  if (fut && s.includes('"catering"') && !caterId && x.status === 'confirmed') caterId = x.id;
  if (fut && x.status === 'confirmed' && !confirmedId) confirmedId = x.id;
}
console.log({ caterId, pendingId, confirmedId });
fs.writeFileSync(OUT + 'imp-ids.json', JSON.stringify({ caterId, pendingId, confirmedId }));
await api.close();

// адміністратор 1366 і 1920
for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
  const t = vp.width; const ctx = await ctxFor('u-admin', vp);
  await shot(ctx, '/today', `admin-${t}-today`);
  await shot(ctx, '/calendar?date=2026-12-22', `admin-${t}-calendar`);
  await shot(ctx, '/calendar?date=2026-12-22&view=week', `admin-${t}-calendar-week`);
  await shot(ctx, '/placement?date=2026-12-24', `admin-${t}-placement`);
  await shot(ctx, '/bookings', `admin-${t}-bookings`);
  await shot(ctx, '/bookings/' + pendingId, `admin-${t}-card-pending`);
  if (caterId) await shot(ctx, '/bookings/' + caterId, `admin-${t}-card-catering`);
  if (t === 1366) {
    if (caterId) await shot(ctx, '/bookings/' + caterId, `admin-1366-order-supplier`, { act: async p => { await p.getByRole('button', { name: /Як замовити|Замовити інакше/ }).first().click(); await p.waitForTimeout(500); await p.locator('text=Як замовити').first().scrollIntoViewIfNeeded(); } });
    await shot(ctx, '/new', `admin-1366-new`);
    await shot(ctx, '/rooms', `admin-1366-rooms`);
    await shot(ctx, '/rooms/room-218', `admin-1366-room-218`);
    await shot(ctx, '/tasks', `admin-1366-tasks`);
    await shot(ctx, '/reports', `admin-1366-reports`);
    for (const tab of ['rules', 'deputy', 'settings', 'catalog', 'clients', 'suppliers', 'audit']) await shot(ctx, '/settings?tab=' + tab, `admin-1366-settings-${tab}`);
    await shot(ctx, '/mailbox', `admin-1366-mailbox`);
    await shot(ctx, '/stand', `admin-1366-stand`);
    // порожні стани
    await shot(ctx, '/bookings?q=zzzzqq', `admin-1366-empty-bookings`);
    await shot(ctx, '/placement?date=2026-12-27', `admin-1366-empty-placement`);
    await shot(ctx, '/calendar?date=2027-03-02', `admin-1366-empty-calendar`);
    await shot(ctx, '/nope', `admin-1366-404`);
  }
  await ctx.close();
}
// вхід
{ const c = await ctxFor(null, { width: 1366, height: 768 }); await shot(c, '/vhid', 'login-1366'); await c.close(); }
{ const c = await ctxFor(null, { width: 375, height: 812 }, true); await shot(c, '/vhid', 'login-375', { mobile: true }); await c.close(); }
// табло
{ const c = await ctxFor(null, { width: 1920, height: 1080 }); await shot(c, '/display/218', 'display-1920', { full: false }); await c.close(); }
// замовник
{ const c = await ctxFor('u-hr-energo', { width: 1280, height: 720 });
  await shot(c, '/new', 'hr-1280-new'); await shot(c, '/bookings', 'hr-1280-bookings'); await shot(c, '/calendar?date=2026-12-22', 'hr-1280-calendar');
  await c.close(); }
{ const c = await ctxFor('u-hr-energo', { width: 375, height: 812 }, true);
  for (const [p, n] of [['/new', 'new'], ['/bookings', 'bookings'], ['/calendar?date=2026-12-22', 'calendar'], ['/rooms', 'rooms']]) await shot(c, p, 'hr-375-' + n, { mobile: true });
  const mine = (await (await c.request.get(BASE + '/api/bookings?limit=50')).json()).items[0]?.id;
  if (mine) await shot(c, '/bookings/' + mine, 'hr-375-card', { mobile: true });
  await c.close(); }
// адмін на телефоні
{ const c = await ctxFor('u-admin', { width: 375, height: 812 }, true);
  for (const [p, n] of [['/today', 'today'], ['/calendar?date=2026-12-22', 'calendar'], ['/placement?date=2026-12-24', 'placement'], ['/bookings', 'bookings'], ['/bookings/' + caterId, 'card'], ['/settings?tab=suppliers', 'settings-suppliers']]) await shot(c, p, 'admin-375-' + n, { mobile: true });
  await c.close(); }
// виконавці
for (const who of ['u-catering', 'u-tech', 'u-stationery']) { const c = await ctxFor(who, { width: 375, height: 812 }, true); await shot(c, '/tasks', `${who.slice(2)}-375-tasks`, { mobile: true }); await c.close(); }
// керівник
{ const c = await ctxFor('u-viewer', { width: 1366, height: 768 }); await shot(c, '/reports', 'viewer-1366-reports'); await shot(c, '/calendar?date=2026-12-22', 'viewer-1366-calendar'); await c.close(); }

fs.writeFileSync(OUT + 'imp-metrics.json', JSON.stringify(metrics, null, 1));
for (const m of metrics) console.log(m.name, '| h1', m.h1.join('/'), '| prim', m.prim.length, m.prim.join(';'), '| over', m.over, '| small', m.smallCount, '| emoji', m.emoji.join(''), '| dark', m.dark.length, '| errs', m.errs.length, '| H', m.height);
await b.close();
