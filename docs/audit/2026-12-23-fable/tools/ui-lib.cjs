// Спільні помічники живої перевірки інтерфейсу (аудит 2026-12-23-fable, частина ui-live).
// Запуск скриптів: NODE_PATH=<тимчасова тека>/pw/node_modules node docs/audit/2026-12-23-fable/tools/ui-XX.cjs
// Сервер: http://localhost:8832/booking/ (власна база docs/audit/2026-12-23-fable/data/ui-live.sqlite).
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const BASE = process.env.UI_BASE || 'http://localhost:8832/booking';
const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, 'shots');
const DATA = path.join(ROOT, 'data');
const EXE = process.env.PW_CHROME || path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1255', 'chrome-win64', 'chrome.exe');

const PERSONA = {
  admin: 'u-admin', deputy: 'u-deputy', hr: 'u-hr-energo', hr2: 'u-hr-energo-2', hrGrids: 'u-hr-grids',
  catering: 'u-catering', cleaning: 'u-cleaning', furniture: 'u-furniture',
};

async function launch(opts = {}) {
  return chromium.launch({ executablePath: EXE, headless: true, ...opts });
}

/** Новий контекст з входом персони; збирає консольні помилки й невдалі запити в ctx.log. */
async function ctxFor(browser, persona, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...opts });
  ctx.log = [];
  ctx.on('page', (page) => watch(page, ctx.log));
  if (persona) {
    const r = await ctx.request.post(`${BASE}/api/auth/guest`, { data: { persona_id: persona } });
    if (!r.ok()) throw new Error(`login ${persona}: ${r.status()} ${await r.text()}`);
  }
  return ctx;
}

function watch(page, log) {
  page.on('console', (m) => { if (m.type() === 'error') log.push({ t: 'console', url: page.url(), text: m.text().slice(0, 400) }); });
  page.on('pageerror', (e) => log.push({ t: 'pageerror', url: page.url(), text: String(e).slice(0, 400) }));
  page.on('requestfailed', (r) => log.push({ t: 'requestfailed', url: page.url(), text: `${r.method()} ${r.url()} ${r.failure()?.errorText}` }));
  page.on('response', (r) => { if (r.status() >= 400) log.push({ t: 'http', url: page.url(), text: `${r.status()} ${r.request().method()} ${r.url()}` }); });
}

async function go(page, p) {
  await page.goto(`${BASE}${p}`, { waitUntil: 'networkidle' });
  await settle(page);
}

/** Чекаємо, доки зникнуть заглушки завантаження: під навантаженням машини networkidle настає раніше, ніж React домалює екран. */
async function settle(page, ms = 15000) {
  await page.waitForFunction(() => !document.querySelector('.ab-skel, .boot') && !!document.querySelector('main, .login, .display, #root > *'), null, { timeout: ms }).catch(() => {});
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(250);
}

async function shot(page, name, full = true) {
  const f = path.join(SHOTS, `ui-${name}.png`);
  await page.screenshot({ path: f, fullPage: full });
  return f;
}

async function api(ctx, method, p, data) {
  const r = await ctx.request.fetch(`${BASE}/api${p}`, { method, data, headers: data ? { 'content-type': 'application/json' } : undefined });
  let body = null;
  const text = await r.text();
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: r.status(), body };
}

function save(name, obj) {
  const f = path.join(DATA, `ui-${name}`);
  fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2));
  return f;
}

/** Горизонтальний скрол сторінки й елементи, що виходять за праву межу вікна. */
async function overflow(page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    const vw = de.clientWidth;
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right > vw + 1 || r.left < -1) {
        // пропускаємо те, що лежить у власному прокручуваному контейнері
        let p = el.parentElement; let scrolled = false;
        while (p && p !== document.body) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { scrolled = true; break; } p = p.parentElement; }
        if (scrolled) continue;
        const cs = getComputedStyle(el);
        if (cs.position === 'fixed' && (cs.visibility === 'hidden' || cs.transform !== 'none')) continue;
        out.push({ sel: sel(el), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) });
      }
    }
    function sel(el) { let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; if (el.className && typeof el.className === 'string') s += '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.'); return s + ' «' + (el.textContent || '').trim().slice(0, 30) + '»'; }
    return { vw, scrollW: de.scrollWidth, bodyScrollW: document.body.scrollWidth, hscroll: de.scrollWidth > vw + 1, offenders: out.slice(0, 12), offendersTotal: out.length };
  });
}

/** Цілі дотику менші за min x min px (WCAG 2.5.8): видимі інтерактивні елементи. Вбудовані посилання в тексті — виняток, позначаємо inline. */
async function smallTargets(page, min = 24) {
  return page.evaluate((min) => {
    const q = 'a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=link], [tabindex]:not([tabindex="-1"]), summary';
    const all = [];
    for (const el of document.querySelectorAll(q)) {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') continue;
      if (el.closest('[inert]') || el.closest('[aria-hidden="true"]') || el.closest('dialog:not([open])')) continue;
      let r = el.getBoundingClientRect();
      if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
        const lab = el.closest('label') || (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]'));
        if (lab) { const lr = lab.getBoundingClientRect(); const u = { left: Math.min(r.left, lr.left), top: Math.min(r.top, lr.top), right: Math.max(r.right, lr.right), bottom: Math.max(r.bottom, lr.bottom) }; r = { ...u, width: u.right - u.left, height: u.bottom - u.top }; }
      }
      if (r.width < 1 || r.height < 1) continue;
      // прихований за межами екрана (sr-only, висувне меню)
      if (r.right <= 0 || r.bottom <= 0 || r.left >= document.documentElement.clientWidth) continue;
      const inline = cs.display === 'inline' && el.tagName === 'A' && !!el.parentElement && ['P', 'SPAN', 'LI', 'DD', 'TD', 'DIV', 'SMALL', 'LABEL'].includes(el.parentElement.tagName) && (el.parentElement.innerText || '').trim().length > (el.innerText || '').trim().length + 12;
      all.push({ el, r, small: r.width < min - 0.5 || r.height < min - 0.5, inline, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
    }
    const distRect = (x, y, r) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    const res = [];
    for (const t of all) {
      if (!t.small || t.inline) continue;
      let clash = null;
      for (const o of all) {
        if (o === t || o.el.contains(t.el) || t.el.contains(o.el)) continue;
        const d = o.small ? Math.hypot(o.cx - t.cx, o.cy - t.cy) - 12 : distRect(t.cx, t.cy, o.r);
        if (d < 12) { clash = o; break; }
      }
      const name = (e) => { let s = e.tagName.toLowerCase(); if (typeof e.className === 'string' && e.className) s += '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.'); return s; };
      const text = (e) => (e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || e.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      res.push({ sel: name(t.el), text: text(t.el), w: Math.round(t.r.width * 10) / 10, h: Math.round(t.r.height * 10) / 10, spacingOk: !clash, near: clash ? name(clash.el) + ' «' + text(clash.el).slice(0, 24) + '»' : null });
    }
    return res;
  }, min);
}

module.exports = { BASE, ROOT, SHOTS, DATA, EXE, PERSONA, launch, ctxFor, watch, go, settle, shot, api, save, overflow, smallTargets };
