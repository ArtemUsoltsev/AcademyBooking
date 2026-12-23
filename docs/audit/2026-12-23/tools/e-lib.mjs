// Спільне для e-sNN.mjs (блок E: 12 сценаріїв). Сервер 8824 з базою docs/audit/2026-12-23/data/e.sqlite і зібраним web/dist.
// Правила: шукаємо за роллю й назвою, чекаємо на умову (expect.poll / waitFor), пауз за часом немає.
import { chromium, loginAs } from './pw.mjs';
import { expect as pwExpect } from 'file:///C:/Claude/secretsanta/node_modules/playwright/test.mjs';
export const expect = pwExpect.configure({ timeout: 8000 });
export const P = Number(process.env.E_PORT ?? 8824), B = `http://localhost:${P}/booking`;
const SHOTS = 'C:/Claude/AcademyBooking/docs/audit/2026-12-23/shots/';
export const RUN = String(Date.now()).slice(-6); // мітка запуску: назви заходів не збігаються між запусками

/* ---------- дати ---------- */
const DAY = 864e5;
export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' }).format(new Date());
export const plus = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const weekday = (d) => new Date(`${d}T12:00:00Z`).getUTCDay(); // 0 — неділя
export const isWork = (d) => ![0, 6].includes(weekday(d));
/** n-й робочий день після сьогодні */
export const workday = (n, from = today()) => { let d = from; while (n > 0) { d = plus(d, 1); if (isWork(d)) n--; } return d; };
/** «25.01» */
export const dm = (d) => `${d.slice(8)}.${d.slice(5, 7)}`;
/** київський час → ISO; зсув беремо з самої дати, тож літній час теж правильний */
export const iso = (d, t) => {
  const guess = new Date(`${d}T${t}:00Z`);
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', hourCycle: 'h23' }).format(guess));
  return new Date(guess.getTime() - ((h - guess.getUTCHours() + 24) % 24) * 36e5).toISOString();
};

/* ---------- запуск ---------- */
export async function scenario(name, fn, { w = Number(process.argv[2]) || 1280 } = {}) {
  const phone = w < 500;
  const b = await chromium.launch();
  const st = { ok: 0, bad: [], errs: [] };
  const tag = `${name}-${w}`;
  const T = {
    w, phone, tag,
    /** перевірка: рядок «ТАК/НІ» і підсумок; не зупиняє сценарій */
    ok: (what, cond, info = '') => { if (cond) st.ok++; else st.bad.push(what); console.log(cond ? '  так ' : '  НІ  ', what, info ? `— ${String(info).replace(/\s+/g, ' ').slice(0, 420)}` : ''); return !!cond; },
    /** перевірка з очікуванням: true, якщо умова настала */
    sees: async (what, locator, info) => { let good = true; try { await expect(locator.first()).toBeVisible(); } catch { good = false; } return T.ok(what, good, info); },
    note: (what, info = '') => console.log('  ..  ', what, String(info).replace(/\s+/g, ' ').slice(0, 900)),
    step: (s) => console.log(`\n${s}`),
    as: async (persona) => {
      const ctx = await b.newContext({ viewport: { width: w, height: phone ? 812 : 800 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', acceptDownloads: true, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      if (persona) await loginAs(ctx, P, persona);
      return wrap(await ctx.newPage(), persona ?? 'гість', st, tag, phone);
    },
  };
  console.log(`=== ${tag} · запуск ${RUN} · сьогодні ${today()} ===`);
  try { await fn(T); } catch (e) { st.bad.push(`зупинка: ${String(e.message ?? e).slice(0, 500)}`); console.log('  СТОП ', String(e.stack ?? e).slice(0, 1100)); }
  await b.close();
  if (st.errs.length) console.log('\nпомилки сторінок і відповіді 4xx/5xx:', [...new Set(st.errs)].slice(0, 12));
  console.log(`\nПІДСУМОК ${tag}: так ${st.ok}, ні ${st.bad.length}${st.bad.length ? '\n - ' + st.bad.join('\n - ') : ''}`);
  process.exitCode = st.bad.length ? 1 : 0;
}

function wrap(p, who, st, tag, phone) {
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => st.errs.push(`${who}: ${String(e).slice(0, 200)}`));
  p.on('response', (r) => r.status() >= 400 && r.url().includes('/api/') && st.errs.push(`${who}: ${r.status()} ${r.request().method()} ${r.url().replace(B, '')}`));
  const main = p.locator('main');
  return Object.assign(p, {
    who, phone,
    /** відкрити екран і дочекатись, доки зникнуть заглушки завантаження */
    go: async (u) => { await p.goto(u.startsWith('http') ? u : B + u); await p.settle(); },
    settle: async () => { await main.first().waitFor(); await expect(p.locator('.ab-skel')).toHaveCount(0); },
    /** натиснути мишею або пальцем */
    press: async (loc) => { const l = loc.first(); await l.scrollIntoViewIfNeeded(); await (phone ? l.tap() : l.click()); },
    text: () => main.first().innerText(),
    shot: (n, full = false) => p.screenshot({ path: `${SHOTS}e-${tag}-${n}.png`, fullPage: full }),
    over: () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    api: async (method, path, data) => { const r = await p.request.fetch(`${B}/api${path}`, { method, data }); const t = await r.text(); let body = null; try { body = t ? JSON.parse(t) : null; } catch { body = t; } return { status: r.status(), body }; },
    dialog: (name) => p.getByRole('dialog', name ? { name } : {}),
    btn: (name, exact = true) => main.getByRole('button', { name, exact }),
    toast: (t) => p.getByRole('status').filter({ hasText: t }),
    bookingId: () => new URL(p.url()).pathname.split('/').at(-1),
  });
}

/* ---------- майстер заявки ---------- */
export const wizard = (p) => ({
  open: (q = '') => p.go('/new' + q),
  async event({ title, format = 'Тренінг', people, company, layout, equipment = {}, phone, notes }) {
    await p.getByLabel('Назва заходу').fill(title);
    await p.getByLabel('Формат').selectOption(format);
    if (company) await p.getByLabel('Компанія').selectOption({ label: company });
    if (phone) await p.getByLabel('Телефон').fill(phone);
    await p.getByLabel('Кількість учасників').fill(String(people));
    if (layout) await p.press(p.getByRole('group', { name: 'Розстановка' }).getByRole('button', { name: layout, exact: true }));
    for (const [name, qty] of Object.entries(equipment)) {
      await p.press(p.getByRole('group', { name: 'Техніка' }).getByRole('button', { name, exact: true }));
      for (let i = 1; i < qty; i++) await p.press(p.getByRole('group', { name: `${name}, кількість` }).getByRole('button', { name: 'Більше' }));
    }
    if (notes) await p.getByLabel('Коментар для адміністратора').fill(notes);
  },
  /** день n (з 1): дата, початок, кінець */
  async day(n, { date, start, end }) {
    await p.getByLabel(`День ${n}, дата`).fill(date);
    if (start) await p.getByLabel(`День ${n}, початок`).selectOption(start);
    if (end) await p.getByLabel(`День ${n}, кінець`).selectOption(end);
    await this.roomsReady();
  },
  addDay: () => p.press(p.getByRole('button', { name: 'Додати день' })),
  roomsReady: async () => { await expect(p.getByText(/^підходить \d+ з \d+$/)).toBeVisible(); await expect(p.getByText('Перевіряємо зали і час…')).toHaveCount(0); },
  /** картка залу у підборі */
  room: (name) => p.locator('.ab-room').filter({ has: p.getByRole('heading', { name, exact: true }) }),
  async pick(name) { await p.press(p.getByRole('button', { name: new RegExp(`^(Обрати|Все одно обрати) ${name.replace(/[.]/g, '\\.')}$`) })); await expect(this.room(name).getByText('Обрано')).toBeVisible(); await this.roomsReady(); },
  anyRoom: () => p.press(p.getByRole('button', { name: 'Доручити адміністратору' })),
  async service(name, { time, qty } = {}) {
    const cb = p.getByRole('checkbox', { name: new RegExp(`^${name}`) });
    await cb.scrollIntoViewIfNeeded();
    if (p.phone) await p.press(p.locator(`label[for="${await cb.getAttribute('id')}"]`)); else await cb.check();
    await expect(cb).toBeChecked();
    if (time) await p.getByLabel(`${name}, час подачі`).selectOption(time);
    void qty;
  },
  next: async (to) => { await p.press(p.getByRole('button', { name: /^Далі: / })); if (to) await expect(p.getByRole('form', { name: to })).toBeVisible(); await p.waitForTimeout(550); }, // пів секунди після появи кроку кнопка навмисно мовчить (подвійний дотик)
  /** остання кнопка майстра */
  submitBtn: () => p.locator('.wizard-foot').getByRole('button', { name: /^(Надіслати на погодження|Забронювати|Поставити резерв|Зберегти зміни|Надіслати зміну)$/ }),
  async submit() {
    await expect(this.submitBtn()).toBeEnabled();
    await p.press(this.submitBtn());
    await p.waitForURL(/\/bookings\/[0-9a-f-]{36}$/); await p.settle();
    return p.bookingId();
  },
});

/* ---------- стан через API ---------- */
export const slot = (room, d, a, b) => ({ room_id: room, start_at: iso(d, a), end_at: iso(d, b) });
/** Створити й надіслати заявку від імені сторінки p; кидає помилку, якщо не вийшло */
export async function make(p, data, submit = {}) {
  const c = await p.api('POST', '/bookings', { event_format: 'Тренінг', participants: 12, ...data });
  if (c.status >= 300) throw new Error(`createBooking ${c.status} ${JSON.stringify(c.body).slice(0, 300)}`);
  const s = await p.api('POST', `/bookings/${c.body.id}/submit`, { acknowledge_warnings: true, ...submit });
  if (s.status >= 300) throw new Error(`submitBooking ${s.status} ${JSON.stringify(s.body).slice(0, 400)}`);
  return s.body;
}
/** Перший робочий день від `from`, коли в залах нічого немає (перевіряє адміністратор) */
export async function freeDay(admin, rooms, from, ok = isWork) {
  for (let d = from, i = 0; i < 120; d = plus(d, 1), i++) {
    if (!ok(d)) continue;
    const c = (await admin.api('GET', `/calendar?from=${iso(d, '00:00')}&to=${iso(plus(d, 1), '00:00')}`)).body;
    if (!c.events.some((e) => rooms.includes(e.room_id)) && !c.blocked_via.some((e) => rooms.includes(e.room_id))) return d;
  }
  throw new Error('немає вільного дня');
}
/** Листи персони зі «Скриньки демо», новіші першими, лише з назвою заходу */
export const mails = async (admin, user, part) => ((await admin.api('GET', `/demo/outbox?user_id=${user}&limit=60`)).body ?? []).filter((m) => (m.subject + m.text).includes(part));
export const get = async (p, id) => (await p.api('GET', `/bookings/${id}`)).body;
/** Виконати фонові правила зараз (локальний запуск дозволяє адміністратору) */
export const runJobs = (admin) => admin.api('POST', '/demo/tick');
