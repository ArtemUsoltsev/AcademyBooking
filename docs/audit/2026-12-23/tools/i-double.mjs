// W-1 і U-14 з незалежного аудиту: подвійний дотик не проскакує крок перевірки й не створює дублів.
// З кореня: node docs/audit/2026-12-23/tools/i-double.mjs [ширина] [1|2]. Частини 1 (кроки) і 2 (дублі) та ширини мають свої порти, тож ідуть паралельно.
import { spawn } from 'node:child_process'; import { rmSync } from 'node:fs';
const W = Number(process.argv[2]) || 1280, PART = process.argv[3], PORT = String(8830 + (W < 500 ? 1 : 0) + (PART === '2' ? 2 : 0));
process.env.E_PORT = PORT;
const { B, expect, RUN, scenario, wizard, workday } = await import('./e-lib.mjs');
const D = 'docs/audit/2026-12-23/data/', DB = `i-${W}-${PART ?? ''}`;
for (const x of ['', '-wal', '-shm']) rmSync(`${D}${DB}.sqlite${x}`, { force: true });
const srv = spawn(process.execPath, ['--no-warnings', 'src/main.ts'], { cwd: 'server', stdio: 'ignore', env: { ...process.env, PORT, BASE_PATH: '/booking', DB_PATH: `../${D}${DB}.sqlite`, BACKUP_DIR: `../${D}i-b`, WEB_DIR: '../web/dist', PUBLIC_URL: B } });
for (let i = 0; i < 200; i++) { try { if ((await fetch(B + '/healthz')).ok) break; } catch { /* ще піднімається */ } await new Promise((r) => setTimeout(r, 200)); }

const day = workday(12);
await scenario('i-double', async (T) => {
  /** Відкрита форма; stop — на якому кроці зупинитись */
  const open = async (title, stop, people = 12) => {
    const p = await T.as('u-hr-energo-2'); const w = wizard(p); const posts = [];
    p.on('request', (r) => { if (r.method() !== 'GET' && /\/api\/bookings/.test(r.url())) posts.push(`${r.method()} ${r.url().replace(/.*\/api/, '').replace(/[0-9a-f-]{36}/, '<id>')}`); });
    await w.open(); await w.event({ title, format: 'Нарада', people });
    if (stop > 0) { await w.next('Коли і де'); await w.day(1, { date: day, start: '14:00', end: '15:00' }); await w.anyRoom(); }
    if (stop > 1) { await w.next('Послуги'); }
    if (stop > 2) { await w.next('Перевірка'); await expect(w.submitBtn()).toBeEnabled(); }
    return { p, w, posts };
  };
  const main = (p) => p.locator('.wizard-foot__bar .ab-btn--primary');
  /** Два натискання в одну точку екрана, як робить людина: друге — що б там не опинилося */
  const twice = async (p, gap) => {
    await main(p).scrollIntoViewIfNeeded(); const b = await main(p).boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
    const hit = () => (p.phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y));
    await hit(); if (gap) await p.waitForTimeout(gap); await hit();
  };
  const found = async (p, title) => (await p.api('GET', `/bookings?q=${encodeURIComponent(title)}`)).body.items.map((b) => b.status);
  const step = (p) => new URL(p.url()).searchParams.get('step');

  if (PART !== '2') {
  T.step('W-1: два дотики до «Далі: перевірка»');
  for (const gap of [0, 80, 150, 300, 450]) {
    const title = `Два дотики ${gap} ${RUN}`; const { p, posts } = await open(title, 2, 150);
    await twice(p, gap); await p.waitForTimeout(1500);
    T.ok(`${gap} мс: лишились на перевірці, нічого не надіслано`, step(p) === '3' && posts.length === 0 && (await found(p, title)).length === 0, `${p.url().replace(B, '')} ${posts.join(', ')}`);
    if (gap === 150) { await p.shot('review'); T.note('фокус', await p.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute('aria-label') ?? ''}`)); }
    if (gap === 300) { await p.waitForTimeout(100); await p.press(main(p)); await p.waitForURL(/\/bookings\/[0-9a-f-]{36}$/); T.ok('після перевірки заявка надсилається одним натисканням', (await found(p, title)).length === 1, posts.join(', ')); }
    await p.context().close();
  }

  T.step('Два дотики не проскакують і крок послуг');
  { const { p } = await open(`Крок послуг ${RUN}`, 1); await twice(p, 150); await p.waitForTimeout(800); T.ok('стоїмо на послугах', step(p) === '2', p.url().replace(B, '')); await p.context().close(); }

  T.step('Клавіатура: Enter кілька разів поспіль');
  { const title = `Enter ${RUN}`; const { p, posts } = await open(title, 2); await main(p).focus(); for (let i = 0; i < 6; i++) { await p.keyboard.press('Enter'); await p.waitForTimeout(200); }
    T.ok('на перевірці, нічого не надіслано', step(p) === '3' && posts.length === 0, posts.join(', ')); await p.context().close(); }

  }
  if (PART === '1') return;
  T.step('U-14: два натискання «Надіслати»');
  for (const gap of [0, 30, 80, 150, 300]) {
    const title = `Дубль ${gap} ${RUN}`; const { p, posts } = await open(title, 3);
    await twice(p, gap); await p.waitForURL(/\/bookings\/[0-9a-f-]{36}$/); await p.waitForTimeout(600);
    const f = await found(p, title); T.ok(`${gap} мс: одна заявка`, f.length === 1 && posts.length === 2, `${f.join(', ')} · ${posts.join(', ')}`); await p.context().close();
  }

  T.step('Два натискання «Зберегти чернетку»');
  { const title = `Чернетка ${RUN}`; const { p, posts } = await open(title, 0); const b = p.getByRole('button', { name: 'Зберегти чернетку' }).filter({ visible: true }).first();
    await b.dblclick(); await p.waitForURL(/\/bookings\/[0-9a-f-]{36}$/); await p.waitForTimeout(600); T.ok('одна чернетка', (await found(p, title)).length === 1, posts.join(', '));
    const c = p.getByRole('button', { name: 'Повторити' }).filter({ visible: true }).first();
    if (await c.count()) { await c.dblclick(); await p.waitForTimeout(1200); T.ok('«Повторити» двічі — одна копія', (await found(p, title)).length === 2); } else T.note('«Повторити» на чернетці немає'); await p.context().close(); }

  T.step('«Повторити» на поданій заявці');
  { const title = `Копія ${RUN}`; const { p, w } = await open(title, 3); await w.submit(); const n = (await found(p, title)).length;
    const c = p.getByRole('button', { name: 'Повторити' }).filter({ visible: true }).first();
    if (await c.count()) { await c.dblclick(); await p.waitForURL(/\/edit/); await p.waitForTimeout(600); T.ok('одна копія', (await found(p, title)).length === n + 1); } else T.note('«Повторити» немає'); await p.context().close(); }

  T.step('Зв\'язок обірвався, коли сервер уже створив заявку');
  { const title = `Обрив ${RUN}`; const { p } = await open(title, 3); let cut = true;
    await p.route('**/api/bookings', async (r) => { if (r.request().method() === 'POST' && cut) { cut = false; await r.fetch(); await r.abort(); } else await r.continue(); });
    await p.press(main(p)); await T.sees('сказано про зв\'язок', p.getByText('Немає зв\'язку із сервером')); await p.press(main(p));
    await p.waitForURL(/\/bookings\/[0-9a-f-]{36}$/); await p.waitForTimeout(500); const f = await found(p, title); T.ok('повторна спроба не заводить другої заявки', f.length === 1 && f[0] !== 'draft', f.join(', ')); await p.context().close(); }
}, { w: W });
srv.kill();
