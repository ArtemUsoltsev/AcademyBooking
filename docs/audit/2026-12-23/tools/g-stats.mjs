// Блок G1: числа звітів на базі, порахованій вручну. Запуск з теки server: node --no-warnings ../docs/audit/2026-12-23/tools/g-stats.mjs
const R = 'file:///C:/Claude/AcademyBooking/server/';
const { freshDb, actor, admin, at, slot } = await import(R + 'test/helpers.ts');
const B = await import(R + 'src/domain/bookings.ts');
const { dashboard } = await import(R + 'src/domain/stats.ts');
const { exportXlsx } = await import(R + 'src/domain/exportXlsx.ts');
const { tick } = await import(R + 'src/domain/jobs.ts');
const { clock } = await import(R + 'src/domain/time.ts');
const { createRequire } = await import('node:module'); const ExcelJS = createRequire(R + 'package.json')('exceljs');
const db = freshDb(), a = admin(db), hr = actor(db, 'u-hr-trading', 'customer'), en = actor(db, 'u-hr-energo', 'customer');
const reason = db.get('SELECT id FROM cancellation_reasons LIMIT 1').id; let bad = 0;
const eq = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(ok ? 'ТАК ' : 'НІ  ', n, '| є', JSON.stringify(got), ok ? '' : '| має бути ' + JSON.stringify(want)); };
const mk = (who, title, slots, n = 10) => { const id = B.createBooking(db, who, { title, event_format: 'Тренінг', participants: n, slots }); return id; };
const go = (id, who) => { if (B.submitBooking(db, who, id, { acknowledge_warnings: true }) === 'pending') B.approveBooking(db, a, id, { acknowledge_warnings: true }); };
const [unity, exc, big] = ['room-unity', 'room-excellence', db.get("SELECT id FROM rooms WHERE code='218'").id];
// лютий 2027: 20 робочих днів, норма 180 год на зал
const x1 = mk(hr, '=1+1', [slot(unity, '2027-02-01', '10:00', '14:00')]); go(x1, hr);                                  // 4 год
const x2 = mk(en, 'Два зали', [slot(unity, '2027-02-02', '10:00', '12:00'), slot(exc, '2027-02-03', '10:00', '15:00')]); go(x2, en); // 2 + 5 год
const x3 = mk(hr, 'Скасований', [slot(exc, '2027-02-04', '10:00', '13:00')]); go(x3, hr); B.cancelBooking(db, hr, x3, reason);
const x4 = mk(hr, 'Чернетка', [slot(exc, '2027-02-05', '10:00', '13:00')]); B.cancelBooking(db, hr, x4);                     // видалена чернетка
const x5 = mk(en, 'На межі місяців', [slot(unity, '2027-02-26', '10:00', '12:00'), slot(unity, '2027-03-01', '10:00', '16:00')]); go(x5, en); // 2 + 6
const x6 = mk(en, 'Увесь 218', [slot(big, '2027-02-08', '09:00', '18:00')], 100); go(x6, en);                                // 9 год
const x7 = mk(hr, 'Пів на десяту', [slot(exc, '2027-02-10', '09:30', '10:30')]); go(x7, hr);                                 // 1 год, 0,5 + 0,5
const feb = { from: '2027-02-01', to: '2027-02-28' }, d = dashboard(db, feb), mar = dashboard(db, { from: '2027-03-01', to: '2027-03-31' });
const room = (dd, id) => dd.utilization.find((r) => r.room_id === id), comp = (dd, n) => dd.companies.find((c) => c.company.includes(n));
eq('робочих днів у лютому', d.working_days, 20);
eq('Unity: години лютого', room(d, unity).booked_hours, 8);
eq('Unity: години березня', room(mar, unity).booked_hours, 6);
eq('Excellence: години', room(d, exc).booked_hours, 6);
eq('скасовано (без видаленої чернетки)', d.cancellations.total, 1);
eq('заявок усього (без видаленої чернетки)', d.totals.bookings, 6);
eq('людина: подано / скасовано', (({ submitted, cancelled }) => [submitted, cancelled])(d.reliability.people.find((p) => p.user_id === 'u-hr-trading')), [3, 1]);
const ex = dashboard(db, { ...feb, room_id: exc });
eq('фільтр «Excellence»: години бізнесів = години залу', Math.round(ex.companies.reduce((s, c) => s + c.hours, 0) * 10) / 10, room(ex, exc).booked_hours);
const wed = d.heatmap[2].hours, roomsN = d.utilization.length; const h = (n) => wed.find((x) => x.hour === n).pct;
eq('теплова карта, середа: 9-та і 10-та година діляться навпіл (з 09:30 до 10:30; 10-та ще має 1 год «Два зали»)', [h(9), h(10)], [0.5, 1.5].map((v) => Math.round((v / (roomsN * 4)) * 1000) / 10));
const secs = d.utilization.filter((r) => /218\.[123]/.test(r.room_name) || /218\.[123]/.test(r.room_id));
console.log('     218 зайнято 9 год; секції показують', secs.map((s) => `${s.room_name}: ${s.booked_hours}`).join(', '), '| залів у знаменнику', roomsN);
for (const f of [{ from: '2027-02-06', to: '2027-02-07' }, { from: '2028-08-01', to: '2028-08-31' }, { from: '2027-02-28', to: '2027-02-01' }]) { try { const e = dashboard(db, f); const bs = JSON.stringify(e); console.log('     період', f.from, f.to, '| днів', e.working_days, '| завантаження', e.totals.utilization_pct, '| NaN/null:', /NaN|Infinity/.test(bs)); } catch (e) { console.log('     період', f.from, f.to, 'ПОМИЛКА', e.message); } }
const load = async (cut, f = feb) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await exportXlsx(db, a, cut, f)).buffer); return wb.worksheets[1]; };
const reg = await load('bookings'); const rows = []; reg.eachRow((r, i) => i > 1 && rows.push(r.values));
eq('Excel: назва «=1+1» лишилась текстом', [rows[0][2], typeof rows[0][2]], ['=1+1', 'string']);
eq('Excel: рядків у реєстрі (слоти без видаленої чернетки)', rows.length, 8);
const ut = await load('utilization'); const uv = {}; ut.eachRow((r, i) => i > 1 && (uv[r.getCell(1).value] = r.getCell(3).value));
eq('Excel: завантаження = дашборд', d.utilization.every((u) => uv[u.room_name] === u.booked_hours), true);
const ca = await load('cancellations'); eq('Excel: скасувань', ca.rowCount - 1, 1);
console.log('розбіжностей:', bad);
