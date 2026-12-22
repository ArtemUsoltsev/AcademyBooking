// node final-shot.mjs <персона> <шлях> <ширина> <файл> [full]
import { chromium, loginAs } from './pw.mjs';
const [, , who, path, w, out, full] = process.argv; const vw = Number(w);
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: vw, height: 800 }, locale: 'uk-UA', timezoneId: 'Europe/Kyiv', ...(vw < 500 ? { isMobile: true, hasTouch: true } : {}) });
await loginAs(ctx, 8810, who); const p = await ctx.newPage();
await p.goto('http://localhost:8810/booking' + path); await p.waitForLoadState('networkidle'); await p.waitForTimeout(300);
await p.screenshot({ path: `C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots/${out}.png`, fullPage: !!full }); await b.close();
