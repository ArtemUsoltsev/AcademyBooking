const S = 'file:///C:/Claude/AcademyBooking/server/';
export const H = await import(S + 'test/helpers.ts');
export const B = await import(S + 'src/domain/bookings.ts');
export const R = await import(S + 'src/domain/rules.ts');
export const J = await import(S + 'src/domain/jobs.ts');
export const V = await import(S + 'src/domain/services.ts');
export const P = await import(S + 'src/domain/placement.ts');
export const T = await import(S + 'src/domain/time.ts');
export const M = await import(S + 'src/domain/meals.ts');
export const ACC = await import(S + 'src/domain/access.ts');
export const SET = await import(S + 'src/domain/settings.ts');
export const APP = await import(S + 'src/app.ts');
export const MAIL = await import(S + 'src/mail/queue.ts');
export const { freshDb, admin, customer, actor, at, slot, NOW } = H;
export const { clock, addMinutes, kyivDate, kyiv, nowIso, atKyiv } = T;
export function rng(seed: number) {
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { f, int: (lo: number, hi: number) => lo + Math.floor(f() * (hi - lo + 1)), pick: <X,>(xs: X[]) => xs[Math.floor(f() * xs.length)], chance: (p: number) => f() < p };
}
export const isApi = (e: any) => e?.constructor?.name === 'ApiError';
export const attempt = (fn: () => any) => { try { return { ok: true, value: fn() }; } catch (e: any) { if (!isApi(e)) throw e; return { ok: false, code: e.code, viol: (e.details?.violations ?? []).filter((v: any) => v.level === 'block').map((v: any) => v.code), msg: e.message }; } };
export const reqs = (db: any, id: string) => db.all(`SELECT r.*, t.code FROM service_requests r JOIN service_types t ON t.id=r.service_type_id WHERE booking_id=$b`, { b: id });

// ---------- незалежна перевірка зайнятості (без rules.ts) ----------
const ATOMS: Record<string, string[]> = { 'room-218': ['a1', 'a2', 'a3'], 'room-218-1': ['a1'], 'room-218-2': ['a2'], 'room-218-3': ['a3'], 'room-unity': ['u1', 'u2'], 'room-unity-1': ['u1'], 'room-unity-2': ['u2'] };
const ms = (s: string) => Date.parse(s);
export function occupancy(db: any, statuses = ['confirmed', 'tentative']) {
  const rows = db.all(`SELECT s.*, b.participants bp, b.number, b.status, b.buffer_extension_min ext, b.buffer_extension_approved ea FROM booking_slots s JOIN bookings b ON b.id=s.booking_id WHERE b.status IN (${statuses.map((s) => `'${s}'`)})`);
  const bad: string[] = [];
  for (const r of rows) if (!r.room_id) bad.push(`NOROOM ${r.number} ${r.status}`);
  const norm = rows.filter((r: any) => r.room_id && r.room_id !== 'room-zen');
  const from = (r: any) => ms(r.start_at) - (30 + (r.ea ? r.ext ?? 0 : 0)) * 60000, to = (r: any) => ms(r.end_at) + 30 * 60000;
  for (let i = 0; i < norm.length; i++) for (let j = i + 1; j < norm.length; j++) {
    const x = norm[i], y = norm[j];
    const share = (ATOMS[x.room_id] ?? [x.room_id]).some((a) => (ATOMS[y.room_id] ?? [y.room_id]).includes(a));
    if (share && from(x) < to(y) && from(y) < to(x)) bad.push(`OVERLAP ${x.room_id} ${x.number} ${x.start_at}-${x.end_at} / ${y.room_id} ${y.number} ${y.start_at}-${y.end_at}`);
  }
  const zen = rows.filter((r: any) => r.room_id === 'room-zen');
  for (const z of zen) {
    const now = zen.filter((o: any) => ms(o.start_at) <= ms(z.start_at) && ms(o.end_at) > ms(z.start_at));
    if (now.length > 3) bad.push(`ZEN>3 ${z.start_at} n=${now.length}`);
    const ppl = now.reduce((n: number, o: any) => n + (o.participants ?? o.bp), 0);
    if (ppl > 80) bad.push(`ZEN>80 ${z.start_at} ${now.map((o: any) => o.number + ':' + (o.participants ?? o.bp))}`);
  }
  for (const t of rows.filter((r: any) => r.room_id === 'room-terrace'))
    if (!zen.some((z: any) => z.booking_id === t.booking_id && ms(z.start_at) <= ms(t.start_at) && ms(z.end_at) >= ms(t.end_at))) bad.push(`TERRACE ${t.number}`);
  return bad;
}
