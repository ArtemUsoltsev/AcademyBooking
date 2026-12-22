import { chromium, loginAs } from 'file:///C:/Claude/AcademyBooking/docs/audit/2026-12-21/tools/pw.mjs';
const OUT='C:/Claude/AcademyBooking/docs/presentation/img/raw/';
import fs from 'node:fs'; fs.mkdirSync(OUT,{recursive:true});
const b = await chromium.launch();
async function run(persona, vp, pages){
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1.5, locale:'uk-UA', timezoneId:'Europe/Kyiv' });
  await loginAs(ctx, 8806, persona); const p = await ctx.newPage();
  for (const [name, path] of pages){ await p.goto('http://localhost:8806/booking/'+path); await p.waitForTimeout(1800);
    await p.screenshot({ path: OUT+name+'.png' }); console.log(name, await p.title()); }
  await ctx.close();
}
await run('u-admin',{width:1600,height:900},[['admin-today','today'],['admin-calendar','calendar'],['admin-placement','placement'],['admin-bookings','bookings'],['admin-reports','reports'],['admin-settings','settings'],['admin-new','new'],['admin-rooms','rooms']]);
await run('u-hr-energo',{width:1600,height:900},[['hr-today','today'],['hr-new','new'],['hr-calendar','calendar']]);
await run('u-catering',{width:390,height:844},[['cat-tasks','tasks']]);
await run('u-viewer',{width:1600,height:900},[['viewer-reports','reports']]);
await b.close();
