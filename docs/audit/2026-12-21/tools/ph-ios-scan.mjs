// iPhone (WebKit): обхід екранів за ролями, вимірювання і знімки. node ph-ios-scan.mjs [landscape]
import { webkit, devices, loginAs } from './pw.mjs';
import { BASE, PORT, SHOTS, measure, summarize } from './ph-lib.mjs';

const land = process.argv[2] === 'landscape';
const dev = land ? devices['iPhone 15 landscape'] : devices['iPhone 15'];
const tag = land ? 'ios-land' : 'ios';
const b = await webkit.launch();

async function as(persona, routes) {
  const ctx = await b.newContext({ ...dev, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' });
  await loginAs(ctx, PORT, persona);
  const p = await ctx.newPage();
  for (const [name, path] of routes) {
    await p.goto(BASE + path); await p.waitForLoadState('networkidle'); await p.waitForTimeout(600);
    const m = await measure(p);
    console.log(summarize(`${persona} ${name}`, m));
    await p.screenshot({ path: `${SHOTS}/ph-${tag}-${persona}-${name}.png`, fullPage: !land && m.docH < 9000 });
  }
  if (persona === 'u-admin') {
    // id заявки для картки
    const href = await p.goto(BASE + '/bookings').then(() => p.waitForTimeout(800)).then(() => p.locator('a[href*="/bookings/"]').first().getAttribute('href'));
    console.log('first booking', href);
    await p.goto('http://localhost:' + PORT + href); await p.waitForLoadState('networkidle'); await p.waitForTimeout(600);
    const mc = await measure(p); console.log(summarize(`${persona} card`, mc));
    await p.screenshot({ path: `${SHOTS}/ph-${tag}-${persona}-card.png`, fullPage: !land && mc.docH < 9000 });
  }
  await ctx.close();
}

await as('u-catering', [['tasks', '/tasks']]);
await as('u-tech', [['tasks', '/tasks']]);
await as('u-hr-energo', [['today', '/today'], ['bookings', '/bookings'], ['new', '/new'], ['rooms', '/rooms']]);
await as('u-admin', [['today', '/today'], ['calendar', '/calendar'], ['placement', '/placement?date=2026-12-24'], ['bookings', '/bookings']]);
await b.close();
