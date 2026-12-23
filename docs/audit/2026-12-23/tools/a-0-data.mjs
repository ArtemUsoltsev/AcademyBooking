// Розвідка: день прикладу для «Розміщення дня», персони, резерви, щільні зміни.
import { start, finish, day } from './a-lib.mjs';
const { b, as, errs } = await start(); const a = await as('u-admin');
for (let n = 0; n < 14; n++) { const d = new Date(Date.now() + n * 864e5).toISOString().slice(0, 10); const r = await a.api('GET', `/placement?date=${d}`); const x = r.body; if (x.items?.length) console.log(d, 'заходів', x.items.length, 'без залу', x.items.filter((i) => !i.room_id).length, 'перенести', x.moves.length, 'не вміщаються', x.unplaced.length, 'щільних', x.tight.length); }
const t = (await a.api('GET', '/today')).body; console.log('today:', Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Array.isArray(v) ? v.length : v])));
const q = (await a.api('GET', '/bookings?needs_action=true&limit=100')).body.items;
console.log('черга', q.length, q.slice(0, 40).map((x) => `${x.status}${x.needs_review ? '!' : ''} ${x.first_start_at?.slice(0, 10)} ${x.title} r${(x.risks ?? []).map((r) => r.level[0]).join('')} by ${x.created_by ?? ''}`).join('\n'));
for (const st of ['tentative', 'draft', 'cancelled']) console.log(st, (await a.api('GET', `/bookings?status=${st}&limit=3`)).body.total);
for (const who of ['u-hr-energo', 'u-hr-grids', 'u-catering', 'u-tech', 'u-stationery', 'u-viewer', 'u-deputy', 'u-staff-1']) { const p = await as(who); const tk = who.match(/cat|tech|stat/) ? (await p.api('GET', '/tasks?status=sent,accepted,problem')).body : null; const bk = await p.api('GET', '/bookings?limit=200'); console.log(who, 'завдання', Array.isArray(tk) ? tk.map((x) => x.status + (x.is_urgent ? '!' : '')).join(',') : '-', 'заявок', bk.body?.total); await p.context().close(); }
await finish(b, errs);
