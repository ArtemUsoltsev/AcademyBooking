// Водій майстра заявки: проходить /new так, як людина (поля за підписами, кнопки за назвами).
const L = require('./ui-lib.cjs');

/** o: {title, format, participants, company?, date (YYYY-MM-DD), start, end, room ('*' — доручити адміну | назва залу), services?: [назви], notes?, stopAt? (0..3), hold?} */
async function wizard(page, o) {
  await L.go(page, o.path || '/new');
  if (await page.getByRole('button', { name: 'Почати спочатку' }).count()) await page.getByRole('button', { name: 'Почати спочатку' }).click();
  await page.getByLabel('Назва заходу').fill(o.title);
  if (o.format !== null) await page.getByLabel('Формат').selectOption({ label: o.format || 'Тренінг' });
  if (o.company) await page.getByLabel('Компанія').selectOption({ label: o.company });
  if (o.participants != null) await page.getByLabel('Кількість учасників').fill(String(o.participants));
  if (o.notes) await page.getByLabel('Коментар для адміністратора').fill(o.notes);
  if (o.respName != null) await page.getByLabel("Ім'я").fill(o.respName);
  if (o.stopAt === 0) return;
  await page.getByRole('button', { name: /^Далі: коли і де/ }).click();
  await page.waitForURL(/step=1/, { timeout: 5000 });
  await setSlot(page, 1, o);
  if (o.stopAt === 1) return;
  await page.getByRole('button', { name: /^Далі: послуги/ }).click();
  await page.waitForURL(/step=2/, { timeout: 5000 });
  for (const s of o.services || []) await page.getByRole('checkbox', { name: new RegExp(s) }).first().check();
  if (o.stopAt === 2) return;
  await page.getByRole('button', { name: /^Далі: перевірка/ }).click();
  await page.waitForURL(/step=3/, { timeout: 5000 });
  await page.waitForLoadState('networkidle');
  if (o.hold) await page.getByLabel('Поставити резерв замість погодження').check();
}

async function setSlot(page, n, o) {
  if (o.date) await page.getByLabel(`День ${n}, дата`).fill(o.date);
  if (o.start) await page.getByLabel(`День ${n}, початок`).selectOption(o.start);
  if (o.end) await page.getByLabel(`День ${n}, кінець`).selectOption(o.end);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  if (o.room === '*') await page.getByRole('button', { name: 'Доручити адміністратору' }).click();
  else if (o.room) await page.getByRole('button', { name: new RegExp(`^(Обрати|Все одно обрати) ${o.room.replace('.', '\\.')}$`) }).click();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
}

/** Натиснути головну кнопку останнього кроку; підтвердити попередження, якщо попросять. Повертає id заявки з адреси або null. */
async function submit(page, { ack = true } = {}) {
  const btn = page.locator('.wizard-foot__bar .ab-btn--primary');
  const label = (await btn.textContent()).trim();
  await btn.click();
  await page.waitForTimeout(600);
  if (ack && await page.getByRole('button', { name: 'Так, надіслати' }).count()) await page.getByRole('button', { name: 'Так, надіслати' }).click();
  try { await page.waitForURL(/\/bookings\/[^/]+$/, { timeout: 6000 }); } catch { return { label, id: null }; }
  await page.waitForLoadState('networkidle');
  return { label, id: page.url().split('/').pop() };
}

/** Наступний робочий день (за Києвом) через n календарних днів від сьогодні, не раніше. */
function workday(offset) {
  const d = new Date(Date.now() + offset * 86400000);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

module.exports = { wizard, setSlot, submit, workday };
