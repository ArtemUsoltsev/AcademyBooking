// F5: подати заявку й погодити її лише клавіатурою. node f-keyboard.mjs [порт]
import { chromium, loginAs } from './pw.mjs';
const P = Number(process.argv[2] ?? 8821), U = `http://localhost:${P}/booking`; const b = await chromium.launch(); const title = 'Клавіатура ' + Date.now();
const mk = async (who) => { const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' }); await loginAs(ctx, P, who); const p = await ctx.newPage(); p.setDefaultTimeout(8000); return p; };
const act = (p) => p.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return { tag: e.tagName, type: e.type ?? '', name: (e.getAttribute('aria-label') || e.labels?.[0]?.innerText || e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 70), ring: !!e.closest('.ab-input') || s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== 'none', seen: r.bottom > 0 && r.top < innerHeight && r.width > 0 }; });
const bad = []; const to = async (p, re, max = 90) => { for (let i = 1; i <= max; i++) { await p.keyboard.press('Tab'); const a = await act(p); if (a.tag !== 'BODY' && (!a.ring || !a.seen)) bad.push(a.name || a.tag); if (re.test(a.name)) return { i, ...a }; } throw new Error('Tab не дійшов до ' + re); };
try {
  let p = await mk('u-hr-trading'); await p.goto(U + '/new', { waitUntil: 'networkidle' });
  let n = 0; const step = async (re, keys, wait = 300) => { const a = await to(p, re); n += a.i; console.log(`  Tab ×${a.i} → ${a.name}`); if (keys) for (const k of [].concat(keys)) await (k.length > 1 && /^[A-Z][A-Za-z]+(\+\w+)?$/.test(k) ? p.keyboard.press(k) : p.keyboard.type(k)); await p.waitForTimeout(wait); };
  console.log('ФОРМА'); await step(/^Назва/, title); await step(/^Формат/, 'ArrowDown'); await step(/учасник/i, '12'); await step(/^Далі/, 'Enter', 1500);
  const d = new Date(Date.now() + 30 * 864e5); while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1);
  console.log('після «Далі» фокус:', JSON.stringify(await act(p)));
  await step(/дата$/i, [String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'), String(d.getFullYear())], 1500); console.log('  дата:', await p.locator('input[type=date]').first().inputValue());
  await step(/Обрати|Забронювати/, 'Enter', 1200); console.log('після вибору залу фокус:', JSON.stringify(await act(p)));
  for (let i = 0; i < 4 && !/\/bookings\//.test(p.url()); i++) { await step(/^(Далі|Надіслати|Забронювати|До перевірки|Подати)/, 'Enter', 1500); const dl = p.locator('dialog[open]'); if (await dl.count()) console.log('  діалог:', (await dl.innerText()).slice(0, 120).replace(/\n/g, ' / ')); }
  await p.waitForTimeout(800); console.log('результат:', p.url().replace(U, ''), '| усього Tab:', n, '|', (await p.locator('main').innerText()).slice(0, 120).replace(/\n/g, ' / '));
  const id = p.url().split('/').pop(); console.log('ПОГОДЖЕННЯ'); p = await mk('u-admin'); await p.goto(U + '/bookings/' + id, { waitUntil: 'networkidle' });
  const a = await to(p, /^Погодити/); console.log(`  Tab ×${a.i} → ${a.name}`); await p.keyboard.press('Enter'); await p.waitForTimeout(1200);
  const dl = p.locator('dialog[open]'); if (await dl.count()) { console.log('  діалог:', (await dl.innerText()).slice(0, 160).replace(/\n/g, ' / ')); const c = await to(p, /^(Погодити|Підтвердити|Так)/, 12); console.log('  →', c.name); await p.keyboard.press('Enter'); await p.waitForTimeout(1200); }
  const s = await (await p.request.get(`${U}/api/bookings/${id}`)).json(); console.log('статус:', s.status, '| фокус після:', JSON.stringify(await act(p)));
} catch (e) { console.log('ЗБІЙ', e.message.split('\n')[0]); }
console.log('фокус без видимої рамки або поза екраном:', [...new Set(bad)].slice(0, 15)); await b.close();
