// Псує по одному правилу в копії проєкту й дивиться, чи впаде хоч один тест. Копія поза репозиторієм.
import { readFileSync, writeFileSync } from 'node:fs'; import { spawnSync } from 'node:child_process';
const C = process.env.MUT_COPY + '/server/'; const D = C + 'src/domain/'; // MUT_COPY — копія проєкту ПОЗА репозиторієм, інакше зіпсується робочий код
const M = [
  ['перетин: нестроге порівняння', D + 'time.ts', 'aFrom < bTo && bFrom < aTo', 'aFrom <= bTo && bFrom <= aTo'],
  ['218 не блокує секції (батько → діти)', D + 'rules.ts', "if (rel.related_room_id === roomId) out.set(rel.room_id, 'child');", ''],
  ['секція не блокує 218 (дитина → батько)', D + 'rules.ts', "if (rel.room_id === roomId) out.set(rel.related_room_id, 'parent');", ''],
  ['Дзен-сад: на один захід більше', D + 'rules.ts', 'if (together >= room.max_parallel)', 'if (together > room.max_parallel)'],
  ['пізнє скасування: межа на день далі', D + 'bookings.ts', '< s.late_cancellation_working_days', '<= s.late_cancellation_working_days'],
  ['чужий бізнес бачить деталі', D + 'bookings.ts', "(can(a, 'booking.view.own_company') && !!a.companyId && b.company_id === a.companyId)", "(can(a, 'booking.view.own_company') && !!a.companyId)"],
  ['маскування: телефон не ховається', D + 'privacy.ts', '[p.phone, CONTACT]', '[null, CONTACT]'],
  ['погодити може будь-хто', D + 'bookings.ts', "export function approveBooking(db: Db, a: Actor, id: string, opts: { comment?: string | null; acknowledge_warnings?: boolean }) {\n  need(a, 'booking.approve');", 'export function approveBooking(db: Db, a: Actor, id: string, opts: { comment?: string | null; acknowledge_warnings?: boolean }) {'],
  ['відхилити може будь-хто', D + 'bookings.ts', "export function rejectBooking(db: Db, a: Actor, id: string, reason: string) {\n  need(a, 'booking.approve');", 'export function rejectBooking(db: Db, a: Actor, id: string, reason: string) {'],
  ['скасування заявки не скасовує запити', D + 'bookings.ts', 'cancelAllForBooking(db, a, id, `Захід скасовано: ${why}`);', ''],
  ['ескалація вимкнена', D + 'jobs.ts', "WHERE r.status = 'sent' AND r.accept_due_at <= $now", "WHERE r.status = 'sent' AND 1 = 0 AND r.accept_due_at <= $now"],
  ['служба діє із завданням іншої служби', D + 'services.ts', "if (!(actor.perms.has('service.manage') || (actor.perms.has('service.update.own_type') && own))) throw new ApiError(403, 'forbidden', 'Це завдання іншої служби');", ''],
  ['Тераса без Дзен-саду', D + 'rules.ts', "x.kind === 'requires' && x.room_id === s.room_id", "x.kind === 'requires' && false && x.room_id === s.room_id"],
  ['харчування: конфлікт зон лише попереджає', D + 'meals.ts', "code: 'MEAL_CONFLICT', level: 'block'", "code: 'MEAL_CONFLICT', level: 'warn'"],
];
if (!process.env.MUT_COPY || /AcademyBooking$/.test(process.env.MUT_COPY)) throw new Error('Вкажіть MUT_COPY: теку з копією');
const [from, to] = process.argv.slice(2).map(Number);
for (const [n, f, a, b] of M.slice(from ?? 0, to ?? M.length)) {
  const src = readFileSync(f, 'utf8'), lf = src.replace(/\r\n/g, '\n'); if (lf.split(a).length !== 2) { console.log('НЕ ЗНАЙДЕНО', n, lf.split(a).length - 1); continue; }
  writeFileSync(f, lf.replace(a, () => b)); const t = Date.now();
  const r = spawnSync(process.execPath, ['C:/Claude/AcademyBooking/node_modules/vitest/vitest.mjs', 'run', '--bail', '1', '--exclude', '**/no-emoji*', '--maxWorkers', '4'], { cwd: C, encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  writeFileSync(f, src); const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, ''); const hit = out.match(/FAIL\s+(.+)/)?.[1];
  console.log(r.status === 0 ? 'ПРОГАЛИНА' : 'спіймано  ', n, '|', r.status === 0 ? 'усі тести зелені' : (hit ?? out.slice(-300)).slice(0, 150), `| ${Math.round((Date.now() - t) / 1000)} с`);
}
