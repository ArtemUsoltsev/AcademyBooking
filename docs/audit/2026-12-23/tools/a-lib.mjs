// Спільне для a-*.mjs: сервер 8822 зі свіжою базою docs/audit/2026-12-23/data/a.sqlite і зібраним web/dist.
import { chromium, webkit, loginAs } from './pw.mjs';
export const P = 8822, B = `http://localhost:${P}/booking`;
export const S = 'C:/Claude/AcademyBooking/docs/audit/2026-12-23/shots/a-';
export async function start(kind = 'chromium') {
  const b = await (kind === 'webkit' ? webkit : chromium).launch();
  const errs = [];
  const as = async (persona, { w = 1366, h = 768, touch = w < 700, css } = {}) => {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...(touch ? { isMobile: true, hasTouch: true } : {}) });
    if (persona) await loginAs(ctx, P, persona);
    const p = await ctx.newPage(); p.setDefaultTimeout(7000);
    p.on('pageerror', (e) => errs.push(`${persona} ${String(e).slice(0, 200)}`));
    p.on('response', (r) => r.status() >= 400 && errs.push(`${persona} ${r.status()} ${r.request().method()} ${r.url().replace(B, '')}`));
    p.go = async (u) => { await p.goto(B + u); await p.waitForLoadState('networkidle'); await p.waitForTimeout(250); };
    p.api = async (method, path, data) => { const r = await p.request.fetch(`${B}/api${path}`, { method, data }); const t = await r.text(); let body = null; try { body = t ? JSON.parse(t) : null; } catch { body = t; } return { status: r.status(), body }; };
    p.over = () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    p.focused = () => p.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return 'BODY'; return `${e.tagName}.${String(e.className?.baseVal ?? e.className).split(' ')[0]} «${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 70)}»`; });
    p.shot = (n, full = false) => p.screenshot({ path: `${S}${n}.png`, fullPage: full });
    p.toast = async () => (await p.locator('.ab-toast').allInnerTexts()).join(' | ');
    return p;
  };
  return { b, as, errs };
}
let bad = 0;
export const ok = (id, cond, info = '') => { if (!cond) bad++; console.log(cond ? 'ТАК' : 'НІ ', id, '·', typeof info === 'string' ? info : JSON.stringify(info)); };
export const finish = async (b, errs) => { console.log('помилки сторінок:', JSON.stringify([...new Set(errs)].slice(0, 12)), '| не пройшло:', bad); await b.close(); };
/** Робочий день (пн–пт) не ближче ніж за n діб. */
export const day = (n) => { const d = new Date(Date.now() + n * 864e5); while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
export const iso = (d, t) => new Date(`${d}T${t}:00+02:00`).toISOString();
/** Форма замовника: крок 1 заповнено. */
export async function step1(p, title, people = '20') {
  await p.go('/new'); await p.getByLabel('Назва заходу').fill(title); await p.getByLabel('Формат').selectOption({ index: 1 }); await p.getByLabel('Кількість учасників').fill(people);
}
export const next = (p) => p.locator('.wizard-foot .ab-btn--primary').click();
export const room = (p, name) => p.locator('.ab-room').filter({ has: p.getByRole('heading', { name, exact: true }) });
/** Цілі дотику, нижчі за 44 px (чекбокс рахуємо разом із його підписом). */
export const small = (p, sel = 'main button, main a[href], main select, main input, main summary, header button, header a') => p.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => {
  const r = e.getBoundingClientRect(), c = getComputedStyle(e);
  if (r.width < 2 || r.height < 2 || c.visibility === 'hidden' || r.height >= 43.5) return false;
  if (e.closest('.sr-only')) return false;
  const box = e.closest('.ab-input')?.getBoundingClientRect() ?? e.closest('label')?.getBoundingClientRect() ?? (e.id && document.querySelector(`label[for="${e.id}"]`)?.getBoundingClientRect());
  return !(box && box.height >= 43.5);
}).map((e) => `${(e.getAttribute('aria-label') ?? e.textContent ?? e.tagName).trim().replace(/\s+/g, ' ').slice(0, 32)} ${Math.round(e.getBoundingClientRect().height)}`), sel);
