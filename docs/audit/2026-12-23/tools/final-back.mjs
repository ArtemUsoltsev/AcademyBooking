// «Назад» з майстра: діалог виходу і відновлення введеного
import { chromium, loginAs } from './pw.mjs';
const B = 'http://localhost:8821/booking'; const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 1280, height: 800 }, locale: 'uk-UA' });
await loginAs(c, 8821, 'u-hr-energo'); const p = await c.newPage(); p.setDefaultTimeout(6000);
await p.goto(B + '/bookings'); await p.waitForLoadState('networkidle'); await p.getByRole('link', { name: 'Нова заявка' }).first().click(); await p.waitForTimeout(600);
await p.getByLabel('Назва заходу').fill('Перевірка P0'); await p.goBack(); await p.waitForTimeout(600);
console.log('діалог:', await p.locator('dialog[open]').allInnerTexts(), p.url().replace(B, ''));
await p.getByRole('button', { name: /Лишитися/ }).click(); await p.waitForTimeout(400); console.log('лишився:', p.url().replace(B, ''), await p.getByLabel('Назва заходу').inputValue());
await p.reload(); await p.waitForLoadState('networkidle'); await p.waitForTimeout(400); console.log('після перезавантаження:', await p.getByLabel('Назва заходу').inputValue());
await b.close();
