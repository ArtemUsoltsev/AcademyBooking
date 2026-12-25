/**
 * Автотести основних сценаріїв інтерфейсу: справжній браузер, справжній сервер, тимчасова база.
 *   npm run build -w web && npm run e2e -w web            усі сценарії
 *   npm run e2e -w web -- change phone                    лише названі
 * Playwright у цьому репозиторії не встановлено (нові пакети — за рішенням власника). Скрипт бере його з
 * PLAYWRIGHT_DIR — теки `node_modules/playwright` іншого проєкту або глобальної; без неї пояснює, що робити.
 * Живий стенд не чіпає: піднімає власний сервер на вільному порту й прибирає його за собою.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const guess = [process.env.PLAYWRIGHT_DIR, join(root, 'node_modules/playwright')].filter(Boolean).find((d) => existsSync(join(d, 'index.mjs')));
if (!guess) { console.error('Немає Playwright. Вкажіть PLAYWRIGHT_DIR=<шлях до node_modules/playwright>.'); process.exit(2); }
if (!existsSync(join(root, 'web/dist/index.html'))) { console.error('Немає збірки. Спершу: npm run build -w web'); process.exit(2); }
const { chromium } = await import(pathToFileURL(join(guess, 'index.mjs')).href);

const port = await new Promise((ok) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const dir = mkdtempSync(join(tmpdir(), 'ab-e2e-'));
const api = `http://localhost:${port}/booking/api`, app = `http://localhost:${port}/booking`;
const server = spawn(process.execPath, ['--no-warnings', 'src/main.ts'], {
  cwd: join(root, 'server'), stdio: ['ignore', 'pipe', 'pipe'],
  // без SMTP_*: справжній лист звідси піти не може
  env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(port), BASE_PATH: '/booking', PUBLIC_URL: app, DB_PATH: join(dir, 'e2e.sqlite'), BACKUP_DIR: join(dir, 'backups') },
});
let log = '';
await new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error(`Сервер не піднявся:\n${log}`)), 60_000);
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { log += d; if (log.includes('AcademyBooking API')) { clearTimeout(t); ok(); } });
  server.on('exit', () => no(new Error(`Сервер зупинився:\n${log}`)));
});
const browser = await chromium.launch();

/** Сторінка від імені персони. Помилки сторінки збираються і валять сценарій; очікувані — у `allow`. */
async function as(persona, { width = 1280, allow = [] } = {}) {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 812 : 850 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  const r = await ctx.request.post(`${api}/auth/guest`, { data: { persona_id: persona } });
  assert.ok(r.ok(), `вхід ${persona}: ${r.status()}`);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.problems = [];
  p.on('pageerror', (e) => p.problems.push(String(e)));
  p.on('response', (x) => { if (x.status() >= 400 && !allow.includes(x.status())) p.problems.push(`${x.status()} ${x.request().method()} ${x.url()}`); });
  p.open = async (u) => { await p.goto(app + u); await p.waitForLoadState('networkidle'); };
  p.api = async (method, path, data) => { const x = await ctx.request.fetch(api + path, { method, data }); assert.ok(x.ok(), `${method} ${path}: ${x.status()} ${await x.text()}`); return x.json(); };
  return p;
}
const clean = (...ps) => { for (const p of ps) assert.deepEqual(p.problems, [], 'помилки на сторінці'); };
/** Робочий день за n тижнів, щоб сценарії не заважали один одному. */
const day = (weeks, plus = 0) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + weeks * 7 - ((d.getUTCDay() + 6) % 7) + plus); return d.toISOString().slice(0, 10); };
const utc = (date, hm) => { // стінний час Києва → UTC
  const guessUtc = new Date(`${date}T${hm}:00Z`);
  const wall = new Date(guessUtc.toLocaleString('sv-SE', { timeZone: 'Europe/Kyiv' }).replace(' ', 'T') + 'Z');
  return new Date(guessUtc.getTime() - (wall - guessUtc)).toISOString();
};
/** Наступний крок майстра. Жовта кнопка перші пів секунди після появи кроку мовчить навмисно, тож чекаємо. */
const next = async (p) => {
  const b = p.locator('.wizard-foot .ab-btn--primary');
  await p.waitForTimeout(600);
  await b.click();
};
const step = (p, name) => p.locator('main [aria-current="step"]').filter({ hasText: name }).waitFor();
const dialog = (p) => p.locator('dialog[open]');
const toast = (p, re) => p.locator('.ab-toast').filter({ hasText: re }).first().waitFor();
async function make(p, title, date, room, extra = {}) {
  const me = await p.api('GET', '/auth/me');
  const b = await p.api('POST', '/bookings', { title, event_format: 'Тренінг', company_id: me.user.company_id, responsible: { name: me.user.full_name }, participants: 12, slots: [{ room_id: room, start_at: utc(date, '10:00'), end_at: utc(date, '12:00') }], items: [], equipment: [], ...extra });
  return p.api('POST', `/bookings/${b.id}/submit`, { acknowledge_warnings: true });
}
/** Майстер: перші два кроки. */
async function wizard(p, { title, people, date, from, to, room }) {
  await p.open('/new');
  await p.getByLabel('Назва заходу').fill(title);
  await p.getByLabel('Формат').selectOption({ index: 1 });
  await p.getByLabel('Учасників').fill(String(people));
  await next(p);
  await step(p, 'Коли і де');
  await p.locator('input[type=date]').first().fill(date);
  await p.locator('.slot select').nth(0).selectOption(from);
  await p.locator('.slot select').nth(1).selectOption(to);
  await p.locator('.ab-room').filter({ has: p.getByRole('heading', { name: room, exact: true }) }).getByRole('button').first().click();
}

const scenarios = {
  /** Подачі за днями: прибрали перший день — кава другого лишається при своєму часі, а не переїжджає на чужий. */
  async days() {
    const p = await as('u-hr-trading');
    await wizard(p, { title: 'Сценарій: дні', people: 18, date: day(12, 1), from: '10:00', to: '14:00', room: 'Excellence' });
    await p.getByRole('button', { name: 'Додати день' }).click();
    await next(p);
    await step(p, 'Послуги');
    await p.getByRole('checkbox', { name: /Кава-пауза стандарт/ }).check();
    const times = p.getByLabel(/Кава-пауза стандарт.*час подачі/), days = p.getByLabel(/Кава-пауза стандарт, день/);
    await times.nth(0).selectOption('11:00');
    await times.nth(1).selectOption('12:30');
    const second = await days.nth(1).inputValue();
    await p.getByRole('button', { name: 'Назад' }).click();
    await step(p, 'Коли і де');
    await p.getByRole('button', { name: 'Прибрати день 1' }).click();
    assert.equal(await p.locator('.slot input[type=date]').inputValue(), second);
    await next(p);
    await step(p, 'Послуги');
    assert.equal(await times.count(), 1, 'одна подача');
    assert.equal(await times.inputValue(), '12:30', 'час другого дня');
  },
  /** Замовник подає заявку з кавою, адміністратор погоджує, замовник просить зміну: заявка не «погоджена» вдруге. */
  async change() {
    const p = await as('u-hr-trading'), a = await as('u-admin'), date = day(5, 1);
    await wizard(p, { title: 'Сценарій: зміна', people: 18, date, from: '10:00', to: '14:00', room: 'Excellence' });
    await next(p);
    await step(p, 'Послуги');
    await p.getByRole('checkbox', { name: /Кава-пауза стандарт/ }).check();
    await p.getByLabel(/Кава-пауза стандарт.*час подачі/).selectOption('11:00');
    await next(p);
    await p.getByText('Усе разом').waitFor();
    await next(p);
    await p.getByText('Заявку надіслано на погодження').waitFor();
    const url = new URL(p.url()).pathname.replace('/booking', '');
    await a.open(url);
    await a.getByRole('button', { name: 'Погодити', exact: true }).first().click();
    if (await dialog(a).count()) await dialog(a).locator('.ab-btn').last().click();
    await toast(a, /погоджено/i);
    await p.open(`${url}/edit`);
    await p.getByLabel('Учасників').fill('20');
    for (let i = 0; i < 3; i++) await next(p);
    await p.getByText('Усе разом').waitFor();
    await p.locator('main textarea').last().fill('Більше людей');
    await next(p);
    await p.getByText('Запит на зміну надіслано').waitFor();
    assert.equal(await p.locator('.ab-notice').filter({ hasText: /^Погоджено/ }).count(), 0, 'хибне «Погоджено»');
    clean(p, a);
  },

  /** Вхід сплив під час заповнення: пояснення, а після входу заповнене на місці. */
  async session() {
    const p = await as('u-hr-energo', { allow: [401] });
    await wizard(p, { title: 'Сценарій: сплив вхід', people: 15, date: day(6, 2), from: '10:00', to: '12:00', room: 'Excellence' });
    await p.context().clearCookies();
    await p.evaluate(() => window.dispatchEvent(new Event('focus'))); // далі сервіс сам звернеться до сервера
    if (!await dialog(p).count()) await next(p).catch(() => {});
    await dialog(p).filter({ hasText: 'Сеанс закінчився' }).waitFor();
    await dialog(p).getByRole('button', { name: 'Увійти' }).click();
    await p.waitForURL(/vhid/);
    await p.getByRole('button', { name: /Наталія Кравець/ }).click();
    await p.waitForURL(/\/new/);
    // заповнене на місці: назва видна в полі або в підсумку кроку
    await p.waitForFunction(() => document.querySelector('main')?.innerText.includes('Сценарій: сплив вхід') || [...document.querySelectorAll('main input')].some((x) => x.value === 'Сценарій: сплив вхід'), null, { timeout: 8000 });
    clean(p);
  },

  /** Перевірка залу не відповіла: людина бачить це, а не «вільно». */
  async check() {
    const p = await as('u-hr-trading', { allow: [500] });
    await p.route('**/availability/check', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"internal","message":"Збій"}' }));
    await wizard(p, { title: 'Сценарій: збій перевірки', people: 15, date: day(6, 3), from: '10:00', to: '12:00', room: 'Excellence' });
    await p.getByText('Зали й час не перевірено').waitFor({ timeout: 15_000 });
    clean(p);
  },

  /** Зал закривають поверх заходу: перед закриттям — питання, після — перелік заходів, які треба перенести. */
  async maintenance() {
    const a = await as('u-admin'), date = day(7, 1);
    await make(a, 'Сценарій: зал закрили', date, 'room-cinema');
    await a.open('/rooms/room-cinema');
    await a.getByLabel('З', { exact: true }).fill(date);
    await a.getByLabel('По', { exact: true }).fill(date);
    await a.getByRole('button', { name: 'Закрити на обслуговування' }).click();
    await dialog(a).getByRole('button', { name: 'Закрити зал' }).click();
    await a.locator('.ab-notice--danger').getByRole('link', { name: 'Сценарій: зал закрили' }).waitFor();
    await a.getByRole('button', { name: 'Повернути зал у роботу' }).click();
    await toast(a, /знову в роботі/);
    clean(a);
  },

  /** Минулий захід: записати «не відбувся». Повтор заявки на іншу дату. */
  async after() {
    const a = await as('u-admin');
    const past = (await a.api('GET', '/bookings?status=completed&limit=1')).items[0];
    await a.open(`/bookings/${past.id}`);
    await a.getByRole('button', { name: /Як пройшов|Записати/ }).first().click();
    for (const r of await dialog(a).getByLabel('Не відбувся').all()) await r.check();
    await dialog(a).getByRole('button', { name: 'Записати' }).click();
    await toast(a, /Записано/);
    await a.getByText('не відбувся', { exact: false }).first().waitFor();
    const b = await make(a, 'Сценарій: повтор', day(8, 1), 'room-excellence');
    await a.open(`/bookings/${b.id}`);
    await a.getByRole('button', { name: 'Повторити' }).click();
    await dialog(a).getByRole('button', { name: 'Перевірити дати' }).click();
    await dialog(a).getByRole('button', { name: /Створити 1 заявку/ }).click();
    await dialog(a).getByRole('link', { name: /AB-/ }).waitFor();
    clean(a);
  },

  /** Довідники: людина, свято, формат, строк служби. */
  async admin() {
    const a = await as('u-admin');
    await a.open('/settings?tab=people');
    await a.getByRole('button', { name: 'Додати людину' }).click();
    await a.getByLabel("Ім'я та прізвище").fill('Тестова Людина');
    await a.getByLabel('Робоча пошта').fill('test.person@example.com');
    await a.getByRole('button', { name: 'Додати', exact: true }).click();
    await toast(a, /Додано: Тестова Людина/);
    await a.getByRole('button', { name: 'Закрити доступ: Тестова Людина' }).click();
    await dialog(a).getByRole('button', { name: 'Закрити доступ' }).click();
    await a.getByRole('button', { name: 'Повернути доступ: Тестова Людина' }).waitFor();
    await a.open('/settings?tab=workdays');
    await a.getByLabel('Дата').fill(day(30, 2));
    await a.getByLabel('Назва').fill('Свято сценарію');
    await a.getByRole('button', { name: 'Додати день' }).click();
    await a.getByRole('cell', { name: 'Свято сценарію' }).waitFor();
    await a.open('/settings?tab=formats');
    await a.getByPlaceholder('Новий формат').fill('Хакатон');
    await a.getByRole('button', { name: 'Додати формат' }).click();
    await toast(a, /Хакатон/);
    await a.open('/new');
    assert.ok((await a.getByLabel('Формат').innerText()).includes('Хакатон'), 'новий формат у формі');
    await a.open('/settings?tab=settings');
    await a.getByLabel(/Кейтеринг: робочих днів/).fill('4');
    await a.getByRole('button', { name: /Зберегти строки/ }).click();
    await toast(a, /Збережено строки/);
    clean(a);
  },

  /** Служба приймає запит і закриває його; клавіатурою, без миші. */
  async provider() {
    const p = await as('u-catering');
    await p.open('/tasks');
    const accept = p.getByRole('button', { name: 'Прийняти' }).first();
    await accept.focus();
    await p.keyboard.press('Enter');
    await toast(p, /прийнято/i);
    await p.waitForLoadState('networkidle');
    await p.waitForFunction(() => document.activeElement !== document.body, null, { timeout: 3000 }).catch(() => assert.fail('фокус загубився після дії'));
    clean(p);
  },

  /** Вікно: фокус усередині, Esc закриває, фокус вертається на кнопку. */
  async focus() {
    const p = await as('u-hr-trading');
    const b = await make(p, 'Сценарій: фокус', day(9, 1), 'room-excellence');
    await p.open(`/bookings/${b.id}`);
    const cancel = p.getByRole('button', { name: /Скасувати/ }).first();
    await cancel.focus();
    await p.keyboard.press('Enter');
    await dialog(p).waitFor();
    assert.ok(await p.evaluate(() => !!document.activeElement?.closest('dialog')), 'фокус поза вікном');
    await p.keyboard.press('Escape');
    await dialog(p).waitFor({ state: 'detached' }).catch(() => {});
    assert.ok(await cancel.evaluate((el) => el === document.activeElement), 'фокус не повернувся');
    clean(p);
  },

  /** Захід у суботу видно в тижні, а ранній — на сітці дня. */
  async weekend() {
    const a = await as('u-admin'), sat = day(10, 5);
    await make(a, 'Сценарій: субота', sat, 'room-excellence', { slots: [{ room_id: 'room-excellence', start_at: utc(sat, '05:00'), end_at: utc(sat, '09:00') }] });
    await a.open(`/calendar?view=week&date=${day(10, 1)}`);
    await a.getByRole('link', { name: /Сценарій: субота/ }).waitFor();
    await a.open(`/calendar?view=day&date=${sat}`);
    assert.ok((await a.locator('.ab-cal__hours').innerText()).includes('05:00'), 'сітка дня не розсунулась');
    clean(a);
  },

  /** Телефон: жоден екран не ширший за екран. */
  async phone() {
    const pages = { 'u-admin': ['/today', '/calendar', '/calendar?view=week', '/placement', '/bookings', '/tasks', '/rooms', '/rooms/room-excellence', '/reports', '/settings', '/settings?tab=people', '/settings?tab=audit', '/new', '/stand'], 'u-hr-energo': ['/bookings', '/new', '/calendar'], 'u-catering': ['/tasks'] };
    await Promise.all(Object.entries(pages).map(async ([who, urls]) => {
      const p = await as(who, { width: 375 });
      for (const u of urls) {
        await p.open(u);
        const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(over <= 0, `${who} ${u}: ширше за екран на ${over}px`);
      }
      clean(p);
    }));
  },
};

const wanted = process.argv.slice(2);
const names = Object.keys(scenarios).filter((n) => !wanted.length || wanted.includes(n));
let failed = 0;
const queue = [...names];
// по три сценарії разом: швидко й без перевантаження комп'ютера
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let n = queue.shift(); n; n = queue.shift()) {
    const t = Date.now();
    try { await scenarios[n](); console.log(`гаразд  ${n} (${Date.now() - t} мс)`); }
    catch (e) { failed++; console.log(`ПОМИЛКА ${n}: ${String(e.message).slice(0, 900)}`); }
  }
}));
await browser.close();
server.removeAllListeners('exit');
await new Promise((ok) => { server.on('exit', ok); server.kill(); });
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(failed ? `Не пройшло: ${failed} з ${names.length}` : `Усі сценарії пройшли: ${names.length}`);
process.exit(failed ? 1 : 0);
