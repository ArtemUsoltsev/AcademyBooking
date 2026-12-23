// Сценарій 12: дашборд керівника і вивантаження в Excel.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { scenario, expect } from './e-lib.mjs';
/** Мінімальне читання xlsx: імена аркушів і текст кожного (без сторонніх пакетів) */
function xlsx(buf) {
  const files = {}; let p = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); const n = buf.readUInt16LE(p + 10); p = buf.readUInt32LE(p + 16);
  for (let i = 0; i < n; i++) { const m = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + nl); const st = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(st, st + size); files[name] = (m ? inflateRawSync(raw) : raw).toString('utf8'); p += 46 + nl + el + cl; }
  const dec = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const ss = [...(files['xl/sharedStrings.xml'] ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => dec([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
  const names = [...files['xl/workbook.xml'].matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => dec(m[1]));
  return names.map((name, i) => ({ name, rows: [...(files[`xl/worksheets/sheet${i + 1}.xml`] ?? '').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => { const v = c[2]?.match(/<v>([\s\S]*?)<\/v>/)?.[1]; return /t="s"/.test(c[1]) ? ss[v] : v ?? dec(c[2]?.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? ''); })) }));
}
await scenario('s12', async (T) => {
  const v = await T.as('u-viewer'), hr = await T.as('u-hr-energo');
  T.step('Дашборд'); await v.go('/'); T.note('старт керівника', v.url()); await v.go('/reports'); await v.settle();
  T.note('період за замовчуванням', (await v.text()).slice(0, 160));
  await Promise.all([v.waitForResponse((r) => r.url().includes('/reports/dashboard') && r.ok()), v.press(v.getByRole('button', { name: 'Квартал', exact: true }))]); await expect(v.getByText(/робочих днів: [456]\d/)).toBeVisible(); T.note('квартал', (await v.text()).slice(0, 900));
  await T.sees('завантаження по залах', v.getByRole('heading', { name: 'Завантаження залів' })); await T.sees('бізнеси за годинами', v.getByRole('heading', { name: 'Бізнеси за годинами' })); await v.shot('1-load', true);
  await v.press(v.getByRole('tab', { name: 'Бізнеси й надійність' })); await T.sees('надійність людей', v.getByRole('heading', { name: 'Надійність: люди' }));
  T.note('увага', (await v.getByRole('row').filter({ hasText: 'Увага' }).allInnerTexts()).join('|')); await v.shot('2-reliability', true);
  T.step('Фільтр і вивантаження'); await Promise.all([v.waitForResponse((r) => r.url().includes('company_id=co-energo') && r.ok()), v.getByLabel('Компанія').selectOption({ label: await v.getByLabel('Компанія').locator('option').filter({ hasText: 'Енерго' }).first().innerText() })]); 
  const people = v.locator('.ab-panel').filter({ has: v.getByRole('heading', { name: 'Надійність: люди' }) }).getByRole('row');
  await expect(people.filter({ hasText: 'Мережі' })).toHaveCount(0).then(() => T.ok('фільтр діє на «Надійність: люди»', true), async () => T.ok('фільтр діє на «Надійність: люди»', false, (await people.allInnerTexts()).join('|')));
  T.note('де ще є Мережі', (await v.getByRole('row').filter({ hasText: 'Мережі' }).allInnerTexts()).join('|')); await v.shot('2b-filtered', true);
  const names = (await v.getByRole('row').allInnerTexts()).join('|'); T.note('рядки після фільтра', names.slice(0, 500));
  await v.press(v.getByText('Вивантажити в Excel')); await v.shot('3-menu');
  const [dl] = await Promise.all([v.waitForEvent('download'), v.press(v.getByRole('link', { name: /^Скасування/ }).or(v.getByRole('button', { name: /^Скасування/ })))]);
  T.note('файл', dl.suggestedFilename()); const book = xlsx(readFileSync(await dl.path())); T.note('аркуші', book.map((s) => `${s.name}: ${s.rows.length}`).join('; '));
  T.ok('перший аркуш — «Параметри»', book[0].name === 'Параметри', JSON.stringify(book[0].rows)); T.note('таблиця', JSON.stringify(book[1]?.rows.slice(0, 4)));
  const u = new URL(v.url()); T.note('адреса', u.search);
  const from = u.searchParams.get('from'); void from; const data = (await v.api('GET', dl.url().replace(/^.*\/api/, '').replace('/export/cancellations', '/dashboard').replace(/\?.*/, '') + new URL(dl.url()).search)).body;
  T.ok('рядків у файлі стільки, скільки скасувань на екрані', book[1].rows.length - 1 === data?.cancellations?.total, `${book[1].rows.length - 1} / ${data?.cancellations?.total}`);
  T.ok('лише Енерго', book[1].rows.slice(1).every((r) => r.some((c) => /Енерго/.test(c ?? ''))));
  T.step('Межа й невдача'); await v.go('/reports?p=custom&from=2025-01-01&to=2025-01-31'); T.note('порожній період', (await v.text()).slice(0, 700)); await v.shot('4-empty', true);
  await hr.go('/reports'); T.ok('HR звітів не бачить', /Цей екран для іншої ролі/.test(await hr.text()), (await hr.text()).slice(0, 150)); T.ok('і сервер відмовляє', (await hr.api('GET', '/reports/dashboard?from=2026-12-01&to=2026-12-31')).status === 403);
});
