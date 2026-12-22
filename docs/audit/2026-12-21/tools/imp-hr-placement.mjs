// impeccable: що бачить HR за посиланням «Розвести заходи в розміщенні дня»
import { chromium, loginAs } from './pw.mjs';
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
await loginAs(c, 8802, 'u-hr-energo'); const p = await c.newPage();
await p.goto('http://localhost:8802/booking/bookings', { waitUntil: 'networkidle' });
const l = p.getByRole('link', { name: 'Розвести заходи в розміщенні дня' }).first();
console.log('links', await p.getByRole('link', { name: 'Розвести заходи в розміщенні дня' }).count());
await l.click(); await p.waitForLoadState('networkidle'); await p.waitForTimeout(800);
console.log(p.url(), (await p.locator('main, .page').first().innerText()).slice(0, 300));
await p.screenshot({ path: 'shots/imp-hr-375-placement-link.png' });
await b.close();
