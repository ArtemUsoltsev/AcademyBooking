// Готує картинки для PPTX: іконки зі спрайта design/icons.svg у PNG (256 px) і знімки екранів у PNG.
import { chromium } from 'file:///C:/Claude/AcademyBooking/docs/audit/2026-12-21/tools/pw.mjs';
import fs from 'node:fs';
const ROOT = 'C:/Claude/AcademyBooking/';
const OUT = ROOT + 'docs/presentation/pptx-assets/';
const sprite = fs.readFileSync(ROOT + 'design/icons.svg', 'utf8');
const ids = ['bell','calendar','chair','chart','check','check-circle','chevron-right','clean','clock','coffee','display','eye','filter','link','list','lock','mail','pen','phone','plus','projector','refresh','repeat','room','sheet','shield','tasks','today','user','users','warning'];
const variants = [...ids.map((id) => [id, '#000000', id]), ['warning', '#8A4B00', 'warning-warn'], ['check', '#1D6B3A', 'check-ok']];
const html = `<!doctype html><body style="margin:0;background:transparent">${sprite}` +
  variants.map(([id, c, name]) => `<svg id="v-${name}" width="256" height="256" style="display:block;color:${c}"><use href="#i-${id}"/></svg>`).join('') + '</body>';
const b = await chromium.launch(); const p = await b.newPage();
await p.setContent(html);
for (const [, , name] of variants) await p.locator('#v-' + name).screenshot({ path: OUT + 'icons/' + name + '.png', omitBackground: true });
// QR як PNG
const qr = fs.readFileSync(ROOT + 'docs/presentation/img/qr-stand.svg', 'utf8').replace('<svg ', '<svg width="580" height="580" ');
await p.setContent(`<body style="margin:0">${qr}</body>`); await p.locator('svg').screenshot({ path: OUT + 'qr-stand.png' });
await b.close(); console.log('icons', variants.length);
