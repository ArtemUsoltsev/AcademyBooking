// Обробники операцій контракту: ключ — operationId з api/openapi.yaml.
// Тут лише читання з бази й виклики правил домену; самі правила — у src/domain.
import { calendarDays, createEquipment, createRoom, equipmentDown, nameList, removeCalendarDay, saveNameList, saveServiceType, saveZone, zoneList, saveUser, serviceTypeView, setCalendarDay, userView } from '../domain/admin.ts';
import { applyPlacement, dayPlacement, placementOptions } from '../domain/placement.ts';
import { newId, parse, type Db } from '../db/db.ts';
import { can, need, ROLE_LABELS, SYSTEM_ACTOR, type Actor, type Role } from '../domain/access.ts';
import { actorFromSession, createSession, isStandAdmin, loginByLink, loginGuest, logout, switchRole } from '../domain/auth.ts';
import {
  answerQuestion, approveBooking, askCustomer, cancelBooking, checkContact, copyBooking, createBooking, decideChange, extendHold, getBooking, holdBooking, previewOutcome, reopenBooking,
  recordOutcome, rejectBooking, repeatBooking, requestChange, submitBooking, updateBooking, type BookingRow,
} from '../domain/bookings.ts';
import { ApiError, badState, notFound } from '../domain/errors.ts';
import { peopleMask } from '../domain/privacy.ts';
import { exportXlsx, type ExportCut } from '../domain/exportXlsx.ts';
import { tick } from '../domain/jobs.ts';
import { audit } from '../domain/journal.ts';
import { checkMoment, checkReportPeriod, checkServeTimes, checkSlots } from '../domain/limits.ts';
import { adminIds, notifyUsers, providerIds, realMailEnabled } from '../domain/notify.ts';
import { mealSchedule, zones } from '../domain/meals.ts';
import { needsAdminLook, Rules } from '../domain/rules.ts';
import { canMarkDone, cancelRequest, createManualRequest, isFictional, layoutName, orderRequest, providerAction, remindRequest, sendRequest } from '../domain/services.ts';
import { EQUIPMENT_STATUS, EXPORT_CUT, ISSUE_RESOLUTION, quote, settingChangeText } from '../domain/text.ts';
import { DEFAULT_SETTINGS, getSettings, setSetting, type SettingKey } from '../domain/settings.ts';
import { dashboard, type StatsFilter } from '../domain/stats.ts';
import { addMinutes, atKyiv, kyiv, kyivDate, nowIso } from '../domain/time.ts';
import { bookingDetail, bookingSummary, calendar, ruleDescription, serviceRequestView } from '../domain/views.ts';
import {
  inviteParticipant, listBackups, listParticipants, queueWhitelistLetter, resetStand, setRealMail, upsertParticipant, type ResetMode,
} from '../demo/stand.ts';
import { processMailQueue, renderNotification, type MailConfig, type Sender } from '../mail/queue.ts';

export interface AppConfig {
  basePath: string;
  publicUrl: string;
  backupDir: string;
  secureCookie: boolean;
  /** Локальна розробка: гість з роллю адміністратора теж керує стендом. */
  guestStandAdmin: boolean;
  mail: MailConfig;
  sender: Sender | null;
}

export type SessionActor = Actor & { sessionVia?: string };
export interface Ctx {
  db: Db;
  cfg: AppConfig;
  actor: SessionActor | null;
  params: Record<string, string>;
  query: Record<string, any>;
  body: any;
  setSession: (token: string) => void;
  clearSession: () => void;
  token?: string;
}
export class FileResult {
  readonly buffer: Buffer;
  readonly filename: string;
  readonly type: string;
  constructor(buffer: Buffer, filename: string, type: string) {
    this.buffer = buffer;
    this.filename = filename;
    this.type = type;
  }
}
type Handler = (ctx: Ctx) => unknown | Promise<unknown>;

const A = (ctx: Ctx) => {
  if (!ctx.actor) throw new ApiError(401, 'unauthorized', 'Потрібен вхід');
  return ctx.actor;
};
const standAdmin = (ctx: Ctx) => {
  const a = A(ctx);
  if (!(isStandAdmin(a) || (ctx.cfg.guestStandAdmin && a.roles.includes('admin'))))
    throw new ApiError(403, 'stand_admin_only', 'Керувати стендом може адміністратор, що увійшов за особистим посиланням');
  return a;
};
/** Гість стенду (вхід без особистого посилання) і табло без входу не бачать імен і контактів справжніх учасників. На локальному запуску — бачить. */
export const hidesPeople = (ctx: Ctx) => !['invite', 'email_link', 'dev'].includes(ctx.actor?.sessionVia ?? '') && !(ctx.cfg.guestStandAdmin && (!ctx.actor || ctx.actor.roles.includes('admin')));
/** Відкритий стенд: гість у ролі адміністратора не закриває доступ іншим і не дописує імен на сторінку входу. */
const notGuest = (ctx: Ctx) => {
  need(A(ctx), 'users.manage');
  if (hidesPeople(ctx)) throw new ApiError(403, 'forbidden', 'На відкритому стенді людей і ролі змінює лише учасник за особистим посиланням');
};
const bool = (v: unknown) => v === true || v === 'true' || v === 1;
const list = (v: unknown) => (typeof v === 'string' && v ? v.split(',').map((x) => x.trim()).filter(Boolean) : Array.isArray(v) ? v : []);
const inList = (prefix: string, xs: string[], p: Record<string, any>) => {
  xs.forEach((x, i) => (p[`${prefix}${i}`] = x));
  return xs.map((_, i) => `$${prefix}${i}`).join(',');
};
const dayStart = (d: string) => atKyiv(d, '00:00');
const nextDayStart = (d: string) => atKyiv(kyiv(atKyiv(d, '12:00')).plus({ days: 1 }).toISODate()!, '00:00');
const userName = (db: Db, id: string | null) => (id ? db.get<{ full_name: string }>('SELECT full_name FROM users WHERE id = $id', { id })?.full_name ?? null : null);

// ---------- Я ----------
export function meView(db: Db, a: SessionActor, cfg?: AppConfig) {
  const u = db.get<any>('SELECT u.*, c.name AS cname, c.short_name AS cshort, c.kind AS ckind FROM users u LEFT JOIN companies c ON c.id = u.company_id WHERE u.id = $id', { id: a.userId })!;
  const d = a.onBehalfOf ? db.get<{ valid_to: string }>('SELECT valid_to FROM delegations WHERE id = $id', { id: a.delegationId }) : null;
  return {
    user: {
      id: u.id, full_name: u.full_name, email: u.email, position: u.position, kind: u.kind,
      company: u.company_id ? { id: u.company_id, name: u.cname, short_name: u.cshort, kind: u.ckind } : null,
      service_type_codes: parse(u.service_type_codes_json, []),
    },
    active_role: a.role,
    roles: a.roles.map((r) => ({ role: r, label: ROLE_LABELS[r] })),
    permissions: [...a.perms].sort(),
    on_behalf_of: a.onBehalfOf ? { user_id: a.onBehalfOf, name: userName(db, a.onBehalfOf), until: d?.valid_to } : null,
    via: a.sessionVia ?? 'guest',
    stand_admin: isStandAdmin(a) || (!!cfg?.guestStandAdmin && a.roles.includes('admin')),
  };
}
function startSession(ctx: Ctx, token: string) {
  ctx.setSession(token);
  const a = actorFromSession(ctx.db, token);
  if (!a) throw new ApiError(500, 'session_failed', 'Не вдалося створити сесію');
  return meView(ctx.db, a, ctx.cfg);
}

/** Входи й зміна ролі — у журнал сервера, без імен і посилань: у журналі дій стенду гості лише заважали б. */
function accessLog(line: string) {
  if (process.env.NODE_ENV === 'production') console.log(`${nowIso()} доступ: ${line}`);
}
function linkLogin(ctx: Ctx, purpose: 'invite' | 'provider') {
  try {
    return ctx.db.tx(() => loginByLink(ctx.db, ctx.body.token, purpose));
  } catch (e) {
    accessLog(`відмова за посиланням (${purpose}): ${e instanceof ApiError ? e.code : 'помилка'}`);
    throw e;
  }
}

// ---------- Бронювання: вибірка з урахуванням прав ----------
interface BookingQuery { status?: string[]; from?: string; to?: string; company_id?: string; room_id?: string; mine?: boolean; needs_action?: boolean; q?: string; limit?: number; offset?: number; hidePeople?: boolean; order?: 'start_asc' | 'start_desc' | 'respond_by' }
export function queryBookings(db: Db, a: Actor, f: BookingQuery) {
  if (!(can(a, 'booking.view.all') || can(a, 'booking.view.own_company') || can(a, 'booking.create.own_company'))) return { items: [] as BookingRow[], total: 0 };
  const p: Record<string, any> = { me: a.userId, co: a.companyId };
  // чернетку, і видалену теж, бачить лише автор
  const w: string[] = [`(b.submitted_at IS NOT NULL OR b.status NOT IN ('draft','cancelled') OR b.created_by = $me)`];
  if (!can(a, 'booking.view.all'))
    w.push(can(a, 'booking.view.own_company') ? '(b.company_id = $co OR b.created_by = $me OR b.responsible_user_id = $me)' : '(b.created_by = $me OR b.responsible_user_id = $me)');
  if (f.status?.length) w.push(`b.status IN (${inList('st', f.status, p)})`);
  // період — за будь-яким днем заходу: дводенний тренінг видно і на другий день
  let during = '';
  if (f.from) { during += ' AND s.end_at > $from'; p.from = dayStart(f.from); }
  if (f.to) { during += ' AND s.start_at < $to'; p.to = nextDayStart(f.to); }
  if (during) w.push('fs IS NOT NULL');
  if (f.company_id) { w.push('b.company_id = $company'); p.company = f.company_id; }
  if (f.room_id) { w.push('EXISTS (SELECT 1 FROM booking_slots s WHERE s.booking_id = b.id AND s.room_id = $room)'); p.room = f.room_id; }
  if (f.mine) w.push('(b.created_by = $me OR b.responsible_user_id = $me)');
  if (f.needs_action) w.push(`(b.status = 'pending' OR (b.status = 'tentative' AND b.needs_review = 1) OR (b.status IN ('confirmed','tentative') AND EXISTS (SELECT 1 FROM change_requests cr WHERE cr.booking_id = b.id AND cr.status = 'pending')))`);
  if (f.q) {
    // гостю ім'я учасника приховано — тож і кількість знайденого не має його підказувати
    w.push(`(ulower(b.title) LIKE $q ESCAPE '\\' OR ulower(b.number) LIKE $q ESCAPE '\\' OR (ulower(b.responsible_name) LIKE $q ESCAPE '\\'
      AND ($hide = 0 OR NOT EXISTS (SELECT 1 FROM users x WHERE x.kind = 'participant' AND x.id IN (b.created_by, b.responsible_user_id)))))`);
    p.hide = f.hidePeople ? 1 : 0;
    p.q = likeText(f.q);
  }
  const base = `FROM (SELECT b.*, (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id${during}) AS fs FROM bookings b) b WHERE ${w.join(' AND ')}`;
  const order = f.order === 'respond_by' ? 'b.respond_by IS NULL, b.respond_by, fs' : f.order === 'start_asc' ? 'fs IS NULL, fs' : 'fs DESC';
  const total = db.get<{ n: number }>(`SELECT COUNT(*) n ${base}`, p)!.n;
  const items = db.all<BookingRow>(`SELECT b.* ${base} ORDER BY ${order} LIMIT $limit OFFSET $offset`, { ...p, limit: f.limit ?? 100, offset: f.offset ?? 0 });
  return { items, total };
}

function taskView(db: Db, a: Actor, r: any) {
  const b = db.get<any>('SELECT number, title FROM bookings WHERE id = $id', { id: r.booking_id });
  const slots = db.all<{ room_id: string; start_at: string }>('SELECT room_id, start_at FROM booking_slots WHERE booking_id = $b ORDER BY start_at', { b: r.booking_id });
  const own = a.serviceTypeCodes.includes(r.code) && can(a, 'service.update.own_type');
  const mgr = can(a, 'service.manage');
  const actions: string[] = [];
  if (own || mgr) {
    if (['sent', 'problem'].includes(r.status)) actions.push('accept');
    if (['sent', 'accepted', 'problem'].includes(r.status) && canMarkDone(db, r.booking_id)) actions.push('done');
    if (['sent', 'accepted'].includes(r.status)) actions.push('problem');
    if (r.status === 'done') actions.push('reopen');
    if (!['done', 'cancelled'].includes(r.status) && db.get('SELECT 1 FROM suppliers WHERE service_code = $c AND is_active = 1', { c: r.code })) actions.push('order');
  }
  return {
    ...serviceRequestView(r), booking_number: b?.number, booking_title: b?.title, first_start_at: slots[0]?.start_at ?? null,
    rooms: [...new Set(slots.map((s) => (s.room_id ? db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id: s.room_id })?.name : 'зал підбере адміністратор')))].join(', '),
    allowed_actions: actions,
  };
}
const getRequestRow = (db: Db, id: string) => {
  const r = db.get<any>(`SELECT r.*, t.code, t.name AS type_name, sp.name AS supplier_name, sp.email AS supplier_email FROM service_requests r JOIN service_types t ON t.id = r.service_type_id LEFT JOIN suppliers sp ON sp.id = r.supplier_id WHERE r.id = $id`, { id });
  if (!r) throw notFound('Запит');
  return r;
};
function ensureTaskAccess(db: Db, a: Actor, id: string) {
  const r = getRequestRow(db, id);
  if (!(can(a, 'service.view.all') || (can(a, 'service.view.own_type') && a.serviceTypeCodes.includes(r.code)))) throw notFound('Запит');
  return r;
}

function roomView(db: Db, r: any, a: Actor, withEquipment = true) {
  const s = getSettings(db);
  const names = new Map(db.all<{ id: string; name: string }>('SELECT id, name FROM rooms').map((x) => [x.id, x.name]));
  const rel = db.all<any>('SELECT * FROM room_relations WHERE room_id = $r OR related_room_id = $r', { r: r.id }).map((x) => {
    const mine = x.room_id === r.id;
    const kind = mine ? x.kind : ({ part_of: 'contains', requires: 'required_by', blocks: 'blocks', near: 'near' } as Record<string, string>)[x.kind];
    const other = mine ? x.related_room_id : x.room_id;
    return { kind, room_id: other, room_name: names.get(other) ?? '', note: x.note };
  });
  return {
    id: r.id, code: r.code, name: r.name, floor: r.floor, area_m2: r.area_m2, capacity: r.capacity, kind: r.kind, status: r.status,
    maintenance: r.status === 'maintenance' ? { from: r.maintenance_from, to: r.maintenance_to, note: r.maintenance_note } : null,
    ...(can(a, 'booking.approve') ? { affected_events: r.status === 'maintenance' ? new Rules(db).maintenanceHits(r.id) : [] } : {}),
    max_parallel: r.max_parallel, buffer_before_min: r.buffer_before_min ?? s.buffer_before_default_min, buffer_after_min: r.buffer_after_min ?? s.buffer_after_default_min,
    description: r.description, photos: parse(r.photos_json, []),
    layouts: db.all<any>('SELECT * FROM room_layouts WHERE room_id = $r ORDER BY is_default DESC, capacity DESC', { r: r.id })
      .map((l) => ({ layout_type: l.layout_type, name: layoutName(l.layout_type), capacity: l.capacity, is_default: !!l.is_default })),
    relations: rel,
    equipment: withEquipment ? equipmentList(db, { room_id: r.id }) : [],
    has_auto_confirm_rule: !!db.get(`SELECT 1 FROM approval_rules WHERE room_id = $r AND is_active = 1 AND (valid_from IS NULL OR valid_from <= $d) AND (valid_to IS NULL OR valid_to >= $d)`, { r: r.id, d: kyivDate(nowIso()) }),
  };
}
function equipmentList(db: Db, f: { room_id?: string; status?: string; id?: string }) {
  return db.all<any>(`SELECT i.*, t.name, t.is_critical FROM equipment_items i JOIN equipment_types t ON t.id = i.type_id
      WHERE ($id IS NULL OR i.id = $id) AND ($room IS NULL OR i.room_id = $room)
        AND (CASE WHEN $st IS NULL THEN ($id IS NOT NULL OR i.status <> 'written_off') ELSE i.status = $st END)
      ORDER BY i.room_id, t.name`, { id: f.id ?? null, room: f.room_id ?? null, st: f.status ?? null })
    .map((i) => ({ id: i.id, type_id: i.type_id, name: i.name, room_id: i.room_id, inventory_no: i.inventory_no, status: i.status, status_note: i.status_note, status_until: i.status_until, is_critical: !!i.is_critical }));
}
const issueView = (db: Db, i: any) => ({
  id: i.id, room_id: i.room_id, room_name: db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id: i.room_id })?.name ?? '',
  equipment_item_id: i.equipment_item_id,
  equipment_name: i.equipment_item_id ? db.get<{ name: string }>('SELECT t.name FROM equipment_items e JOIN equipment_types t ON t.id = e.type_id WHERE e.id = $id', { id: i.equipment_item_id })?.name ?? null : null,
  source: i.source, comment: i.comment, status: i.status, created_at: i.created_at,
});
const ruleView = (db: Db, r: any) => ({
  id: r.id, room_id: r.room_id, user_id: r.user_id, valid_from: r.valid_from, valid_to: r.valid_to, comment: r.comment, is_active: !!r.is_active,
  description: ruleDescription(db, r), used_count: db.get<{ n: number }>('SELECT COUNT(*) n FROM bookings WHERE approval_rule_id = $id', { id: r.id })!.n,
});
const delegationView = (db: Db, d: any) => ({
  id: d.id, from_user_id: d.from_user_id, from_name: userName(db, d.from_user_id), to_user_id: d.to_user_id, to_name: userName(db, d.to_user_id),
  valid_from: d.valid_from, valid_to: d.valid_to, comment: d.comment, revoked_at: d.revoked_at,
  is_active: !d.revoked_at && d.valid_from <= nowIso() && d.valid_to > nowIso(),
});
const statsFilter = (q: Record<string, any>): StatsFilter => (checkReportPeriod(q.from, q.to), { from: q.from, to: q.to, room_id: q.room_id ?? null, company_id: q.company_id ?? null, user_id: q.user_id ?? null, event_kind: q.event_kind ?? null });

function demoStatus(ctx: Ctx) {
  const db = ctx.db;
  let canManage = false;
  try { if (ctx.actor) { standAdmin(ctx); canManage = true; } } catch { /* ні */ }
  return {
    generated_at: db.get<{ value: string }>(`SELECT value FROM meta WHERE key = 'generated_at'`)?.value ?? null,
    real_mail: realMailEnabled(db),
    smtp_configured: !!ctx.cfg.sender,
    participants: db.get<{ n: number }>(`SELECT COUNT(*) n FROM users WHERE kind = 'participant'`)!.n,
    queued_mail: db.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE mail_status = 'queued'`)!.n,
    oldest_queued_at: db.get<{ t: string | null }>(`SELECT MIN(created_at) t FROM notifications WHERE mail_status = 'queued'`)!.t,
    failed_mail: db.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE mail_status = 'failed' AND created_at >= $d`, { d: addMinutes(nowIso(), -7 * 1440) })!.n,
    can_manage: canManage,
  };
}
const participantView = (db: Db, id: string) => {
  const p = listParticipants(db).find((x) => x.id === id);
  if (!p) throw notFound('Учасника');
  return p;
};

export const handlers: Record<string, Handler> = {
  // ---------- вхід ----------
  getMe: (ctx) => meView(ctx.db, A(ctx), ctx.cfg),
  loginGuest: (ctx) => {
    const me = startSession(ctx, loginGuest(ctx.db, ctx.body.persona_id));
    accessLog(`гість увійшов як ${me.user.id}`);
    return me;
  },
  loginInvite: (ctx) => startSession(ctx, linkLogin(ctx, 'invite')),
  loginLink: (ctx) => startSession(ctx, linkLogin(ctx, 'provider')),
  switchRole: (ctx) => {
    A(ctx);
    switchRole(ctx.db, ctx.token!, ctx.body.role as Role);
    accessLog(`${ctx.actor!.userId} змінив роль: ${ctx.body.role}`);
    return meView(ctx.db, actorFromSession(ctx.db, ctx.token)!, ctx.cfg);
  },
  logout: (ctx) => {
    if (ctx.token) logout(ctx.db, ctx.token);
    if (ctx.actor) accessLog(`${ctx.actor.userId} вийшов`);
    ctx.clearSession();
    return null;
  },

  // ---------- довідники ----------
  createCompany: (ctx) => {
    const a = A(ctx);
    // клієнта заводить той, хто бронює для зовнішніх: заступник не має чекати адміністратора з відпустки
    need(a, 'booking.create.any');
    const b = ctx.body;
    if (!b.name.trim() || !b.short_name.trim()) throw new ApiError(400, 'name_required', 'Вкажіть назву клієнта');
    const id = `co-${newId().slice(0, 8)}`;
    ctx.db.tx(() => {
      ctx.db.insert('companies', { id, name: b.name.trim(), short_name: b.short_name.trim(), kind: 'external', segment: b.segment, is_active: b.is_active ?? true });
      audit(ctx.db, a, { category: 'settings', action: 'company_created', entityType: 'company', entityId: id, summary: `Новий клієнт: ${b.name.trim()} (${b.segment === 'key' ? 'ключовий' : 'інший'})` });
    });
    return companyView(ctx.db, id);
  },
  updateCompany: (ctx) => {
    const a = A(ctx);
    need(a, 'settings.manage');
    const id = ctx.params.company_id;
    const before = ctx.db.get<any>('SELECT * FROM companies WHERE id = $id', { id });
    if (!before) throw notFound('Клієнта');
    const b = ctx.body;
    const patch: Record<string, string | number | null> = {};
    if ((b.name !== undefined && !b.name.trim()) || (b.short_name !== undefined && !b.short_name.trim())) throw new ApiError(400, 'name_required', 'Вкажіть назву клієнта');
    if (b.name !== undefined) patch.name = b.name.trim();
    if (b.short_name !== undefined) patch.short_name = b.short_name.trim();
    if (b.segment !== undefined) {
      if (before.kind !== 'external') throw new ApiError(400, 'not_external', 'Ключовим чи іншим буває лише зовнішній клієнт');
      patch.segment = b.segment;
    }
    if (b.is_active !== undefined) patch.is_active = b.is_active ? 1 : 0;
    if (Object.keys(patch).length) {
      const sets = Object.keys(patch).map((k) => k + ' = $' + k).join(', ');
      ctx.db.tx(() => {
        ctx.db.run('UPDATE companies SET ' + sets + ' WHERE id = $id', { ...patch, id });
        audit(ctx.db, a, { category: 'settings', action: 'company_updated', entityType: 'company', entityId: id, summary: `Клієнт ${before.short_name}: змінено`, old: before, new: patch });
      });
    }
    return companyView(ctx.db, id);
  },
  createServiceItem: (ctx) => {
    const a = A(ctx);
    need(a, 'settings.manage');
    const b = ctx.body;
    const st = ctx.db.get<{ id: string }>('SELECT id FROM service_types WHERE code = $c', { c: b.service_code });
    if (!st) throw new ApiError(400, 'unknown_service', 'Немає такої служби');
    if (!b.name.trim()) throw new ApiError(400, 'name_required', 'Вкажіть назву позиції');
    const id = `si-${newId().slice(0, 8)}`;
    const order = ctx.db.get<{ n: number }>('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM service_items')!.n;
    ctx.db.tx(() => {
      ctx.db.insert('service_items', {
        id, service_type_id: st.id, name: b.name.trim(), unit: b.unit, default_quantity: b.unit === 'per_person' ? 'participants' : '1',
        min_lead_working_days: b.min_lead_working_days ?? 1, change_until_working_days: 1, free_cancel_until_working_days: 1,
        pack_label: b.pack_label?.trim() || null, suggest_with_json: b.suggest_with?.length ? JSON.stringify(b.suggest_with) : null,
        visible_to_customer: b.visible_to_customer ?? true, is_active: b.is_active ?? true, sort_order: order,
      });
      audit(ctx.db, a, { category: 'services', action: 'catalog_created', entityType: 'service_item', entityId: id, summary: `Каталог: нова позиція «${b.name.trim()}»` });
    });
    return serviceItemView(itemRow(ctx.db, id));
  },
  updateServiceItem: (ctx) => {
    const a = A(ctx);
    need(a, 'settings.manage');
    const id = ctx.params.item_id;
    const before = ctx.db.get<any>('SELECT * FROM service_items WHERE id = $id', { id });
    if (!before) throw notFound('Позицію');
    const b = ctx.body;
    const patch: Record<string, string | number | null> = {};
    if (b.name !== undefined && !b.name.trim()) throw new ApiError(400, 'name_required', 'Вкажіть назву позиції');
    if (b.name !== undefined) patch.name = b.name.trim();
    if (b.unit !== undefined) { patch.unit = b.unit; patch.default_quantity = b.unit === 'per_person' ? 'participants' : '1'; }
    if (b.pack_label !== undefined) patch.pack_label = b.pack_label?.trim() || null;
    if (b.min_lead_working_days !== undefined) patch.min_lead_working_days = b.min_lead_working_days;
    if (b.suggest_with !== undefined) patch.suggest_with_json = b.suggest_with.length ? JSON.stringify(b.suggest_with) : null;
    if (b.visible_to_customer !== undefined) patch.visible_to_customer = b.visible_to_customer ? 1 : 0;
    if (b.is_active !== undefined) patch.is_active = b.is_active ? 1 : 0;
    if (!Object.keys(patch).length) return serviceItemView(itemRow(ctx.db, id));
    const sets = Object.keys(patch).map((k) => k + ' = $' + k).join(', ');
    ctx.db.tx(() => {
      ctx.db.run('UPDATE service_items SET ' + sets + ' WHERE id = $id', { ...patch, id });
      audit(ctx.db, a, { category: 'services', action: 'catalog_updated', entityType: 'service_item', entityId: id,
        summary: b.is_active === false ? `Каталог: «${before.name}» прибрано з форми` : `Каталог: змінено «${before.name}»`, old: before, new: patch });
    });
    return serviceItemView(itemRow(ctx.db, id));
  },
  getMealSchedule: (ctx) => {
    const a = A(ctx);
    if (!can(a, 'service.view.all') && !(a.role === 'provider' && a.serviceTypeCodes.includes('catering')))
      throw new ApiError(403, 'forbidden', 'Графік харчування бачать адміністрація, керівник і служба кейтерингу');
    return mealSchedule(ctx.db, ctx.query.date);
  },
  getReference: (ctx) => {
    A(ctx);
    const db = ctx.db;
    const executors = new Set(db.all<{ c: string }>(`SELECT service_type_codes_json AS c FROM users u JOIN user_roles r ON r.user_id = u.id AND r.role = 'provider' WHERE u.is_active = 1`).flatMap((x) => parse<string[]>(x.c, [])));
    return {
      companies: db.all<any>(`SELECT id, name, short_name, kind, segment, is_active FROM companies WHERE ${can(A(ctx), 'settings.manage') ? '1 = 1' : 'is_active = 1'} ORDER BY CASE kind WHEN 'external' THEN (CASE segment WHEN 'key' THEN 1 ELSE 2 END) ELSE 0 END, rowid`)
        .map((c) => ({ ...c, is_active: !!c.is_active })),
      service_types: db.all<any>('SELECT * FROM service_types ORDER BY sort_order').map((t) => ({ ...serviceTypeView(t), has_executor: executors.has(t.code) })),
      // адміністратор бачить і вимкнені позиції (каталог у налаштуваннях); форма показує лише is_active
      service_items: db.all<any>(`SELECT i.*, t.code FROM service_items i JOIN service_types t ON t.id = i.service_type_id WHERE ${can(A(ctx), 'settings.manage') ? '1 = 1' : 'i.is_active = 1'} ${can(A(ctx), 'service.manage') ? '' : 'AND i.visible_to_customer = 1'} ORDER BY i.sort_order`)
        .map(serviceItemView),
      catering_zones: zones(db),
      equipment_types: db.all<any>('SELECT * FROM equipment_types ORDER BY name').map((t) => ({ id: t.id, name: t.name, category: t.category, is_critical: !!t.is_critical, is_portable: !!t.is_portable })),
      layouts: ['theater', 'classroom', 'u_shape', 'islands', 'banquet', 'boardroom', 'cocktail'].map((code) => ({ code, name: layoutName(code) })),
      cancellation_reasons: db.all<any>('SELECT id, name FROM cancellation_reasons WHERE is_active = 1 ORDER BY sort_order'),
      event_formats: nameList(db, 'event_formats').map((f) => f.name),
    };
  },
  listEventFormats: (ctx) => { need(A(ctx), 'settings.manage'); return nameList(ctx.db, 'event_formats', true); },
  updateEventFormats: (ctx) => saveNameList(ctx.db, A(ctx), 'event_formats', ctx.body.items),
  listCancellationReasons: (ctx) => { need(A(ctx), 'settings.manage'); return nameList(ctx.db, 'cancellation_reasons', true); },
  updateCancellationReasons: (ctx) => saveNameList(ctx.db, A(ctx), 'cancellation_reasons', ctx.body.items),
  listCateringZones: (ctx) => { need(A(ctx), 'settings.manage'); return zoneList(ctx.db); },
  createCateringZone: (ctx) => saveZone(ctx.db, A(ctx), ctx.body, null),
  updateCateringZone: (ctx) => saveZone(ctx.db, A(ctx), ctx.body, ctx.params.id),
  updateServiceType: (ctx) => saveServiceType(ctx.db, A(ctx), ctx.params.code, ctx.body),
  listCalendarDays: (ctx) => { A(ctx); return calendarDays(ctx.db, ctx.query.year ?? Number(kyivDate(nowIso()).slice(0, 4))); },
  setCalendarDay: (ctx) => setCalendarDay(ctx.db, A(ctx), ctx.params.date, ctx.body),
  deleteCalendarDay: (ctx) => { removeCalendarDay(ctx.db, A(ctx), ctx.params.date); return null; },
  createUser: (ctx) => { notGuest(ctx); return saveUser(ctx.db, A(ctx), ctx.body, null); },
  updateUser: (ctx) => { notGuest(ctx); return saveUser(ctx.db, A(ctx), ctx.body, ctx.params.id); },
  listUsers: (ctx) => {
    const a = A(ctx);
    need(a, 'users.manage', 'booking.view.all', 'booking.view.own_company', 'booking.create.own_company'); // виконавцю служби перелік людей не потрібен
    const all = can(a, 'users.manage') || can(a, 'booking.view.all');
    const off = bool(ctx.query.include_inactive);
    if (off) need(a, 'users.manage');
    const rows = ctx.db.all<any>(`SELECT * FROM users WHERE (is_active = 1 OR $off = 1) AND kind <> 'system'
        AND ($role IS NULL OR EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = users.id AND r.role = $role))
        AND ($all = 1 OR company_id = $co) AND ($company IS NULL OR company_id = $company)
        AND ($guest = 0 OR kind <> 'participant')
        AND ($q IS NULL OR ulower(full_name) LIKE $q ESCAPE '\\' OR ulower(email) LIKE $q ESCAPE '\\') ORDER BY full_name LIMIT 200`,
      { off: off ? 1 : 0, role: ctx.query.role ?? null, all: all ? 1 : 0, guest: hidesPeople(ctx) ? 1 : 0, co: a.companyId, company: ctx.query.company_id ?? null, q: ctx.query.q ? likeText(ctx.query.q) : null });
    return rows.map((u) => userView(ctx.db, u.id));
  },

  // ---------- зали й обладнання ----------
  listRooms: (ctx) => {
    const a = A(ctx);
    return ctx.db.all<any>(`SELECT * FROM rooms WHERE kind = 'bookable' OR $off = 1 ORDER BY sort_order`, { off: bool(ctx.query.include_offices) ? 1 : 0 }).map((r) => roomView(ctx.db, r, a));
  },
  getRoom: (ctx) => {
    const a = A(ctx);
    const r = ctx.db.get<any>('SELECT * FROM rooms WHERE id = $id OR code = $id', { id: ctx.params.id });
    if (!r) throw notFound('Зал');
    return roomView(ctx.db, r, a);
  },
  createRoom: (ctx) => {
    const id = createRoom(ctx.db, A(ctx), ctx.body);
    return roomView(ctx.db, ctx.db.get<any>('SELECT * FROM rooms WHERE id = $id', { id }), A(ctx));
  },
  updateRoom: (ctx) => {
    const a = A(ctx);
    need(a, 'rooms.manage');
    const db = ctx.db;
    const r = db.get<any>('SELECT * FROM rooms WHERE id = $id', { id: ctx.params.id });
    if (!r) throw notFound('Зал');
    // лише поля з контракту RoomPatch: невідомий ключ не має доходити до SQL
    const patch: Record<string, any> = Object.fromEntries(Object.entries(ctx.body ?? {}).filter(([k]) => ROOM_PATCH_FIELDS.includes(k)));
    if (!Object.keys(patch).length) throw new ApiError(400, 'nothing_to_change', 'Немає полів для зміни');
    if ('name' in patch && !(patch.name = String(patch.name).trim())) throw new ApiError(400, 'name_required', 'Вкажіть назву залу');
    for (const k of ['maintenance_from', 'maintenance_to']) if (patch[k]) patch[k] = new Date(patch[k]).toISOString();
    const next = { ...r, ...patch };
    if (next.status === 'maintenance' && next.maintenance_from && next.maintenance_to && next.maintenance_to <= next.maintenance_from) throw new ApiError(400, 'bad_range', 'Кінець обслуговування має бути пізніше за початок');
    if (patch.status === 'available') Object.assign(patch, { maintenance_from: null, maintenance_to: null, maintenance_note: null });
    db.tx(() => {
      db.update('rooms', r.id, patch);
      // зал закрили, а в ньому вже стоять заходи: адміністратори мають їх перенести
      const hits = next.status === 'maintenance' ? new Rules(db).maintenanceHits(r.id) : [];
      if (hits.length && ['status', 'maintenance_from', 'maintenance_to'].some((k) => k in patch)) notifyUsers(db, a, adminIds(db), {
        template: 'room_closed_with_events', subject: `Зал ${r.name} закрито, а в ньому заходи: ${hits.length}`,
        lines: [`Зал ${quote(r.name)} на обслуговуванні. У цей час у ньому або в пов'язаних з ним залах:`, ...hits.slice(0, 10).map((h) => `${kyiv(h.start_at).toFormat('dd.MM о HH:mm')}, ${h.room_name}: ${quote(h.title)} (${h.number})`), ...(hits.length > 10 ? [`Ще ${hits.length - 10}.`] : []), 'Перенесіть їх в інші зали й попередьте замовників.'],
        button: { label: 'Відкрити зал', path: `/rooms/${r.code}` }, entity: { type: 'room', id: r.id },
      });
      audit(db, a, { category: 'rooms', action: 'updated', entityType: 'room', entityId: r.id, summary: patch.status === 'maintenance' ? `Зал ${quote(r.name)}: обслуговування${patch.maintenance_note ? ' — ' + patch.maintenance_note : ''}` : `Зал ${quote(r.name)}: змінено параметри`, old: r, new: patch });
    });
    return roomView(db, db.get<any>('SELECT * FROM rooms WHERE id = $id', { id: r.id }), a);
  },
  listEquipment: (ctx) => {
    A(ctx);
    return equipmentList(ctx.db, { room_id: ctx.query.room_id, status: ctx.query.status });
  },
  createEquipment: (ctx) => equipmentList(ctx.db, { id: createEquipment(ctx.db, A(ctx), ctx.body) })[0],
  updateEquipmentStatus: (ctx) => {
    const a = A(ctx);
    need(a, 'equipment.update_status', 'rooms.manage');
    const db = ctx.db;
    const e = db.get<any>('SELECT i.*, t.name FROM equipment_items i JOIN equipment_types t ON t.id = i.type_id WHERE i.id = $id', { id: ctx.params.id });
    if (!e) throw notFound('Обладнання');
    db.tx(() => {
      db.update('equipment_items', e.id, {
        status: ctx.body.status, status_note: ctx.body.status_note ?? null,
        status_until: ctx.body.status_until ? atKyiv(ctx.body.status_until, '18:00') : null, status_changed_at: nowIso(), status_changed_by: a.userId,
      });
      if (DOWN.includes(ctx.body.status) && !DOWN.includes(e.status)) equipmentDown(db, a, e.id);
      const room = e.room_id ? db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id: e.room_id })?.name : null;
      audit(db, a, { category: 'equipment', action: 'status', entityType: 'equipment', entityId: e.id,
        summary: `${e.name}${room ? ` у залі ${quote(room)}` : ''}: був стан «${EQUIPMENT_STATUS[e.status] ?? e.status}», тепер «${EQUIPMENT_STATUS[ctx.body.status] ?? ctx.body.status}»${ctx.body.status_note ? ' (' + ctx.body.status_note + ')' : ''}` });
    });
    return equipmentList(db, { id: e.id })[0];
  },
  listIssues: (ctx) => {
    need(A(ctx), 'equipment.update_status', 'rooms.manage');
    return ctx.db.all<any>(`SELECT * FROM issue_reports WHERE ($s IS NULL OR status = $s) ORDER BY created_at DESC LIMIT 200`, { s: ctx.query.status ?? null }).map((i) => issueView(ctx.db, i));
  },
  resolveIssue: (ctx) => {
    const a = A(ctx);
    need(a, 'equipment.update_status', 'rooms.manage');
    const db = ctx.db;
    const i = db.get<any>('SELECT * FROM issue_reports WHERE id = $id', { id: ctx.params.id });
    if (!i) throw notFound('Повідомлення');
    db.tx(() => {
      const was = i.equipment_item_id ? db.get<{ status: string }>('SELECT status FROM equipment_items WHERE id = $id', { id: i.equipment_item_id })?.status ?? '' : '';
      db.update('issue_reports', i.id, { status: ctx.body.status, resolved_by: a.userId, resolved_at: nowIso() });
      if (ctx.body.status === 'confirmed' && i.equipment_item_id) db.update('equipment_items', i.equipment_item_id, { status: 'repair', status_changed_at: nowIso(), status_changed_by: a.userId });
      // про ту саму поломку організаторам пишемо один раз
      if (ctx.body.status === 'confirmed' && i.equipment_item_id && !DOWN.includes(was)) equipmentDown(db, a, i.equipment_item_id);
      // тривога хибна, інших повідомлень про цю річ немає — вона знову справна
      if (ctx.body.status === 'rejected' && i.equipment_item_id && !db.get(`SELECT 1 FROM issue_reports WHERE equipment_item_id = $e AND id <> $id AND status IN ('new','confirmed')`, { e: i.equipment_item_id, id: i.id }))
        db.run(`UPDATE equipment_items SET status = 'working', status_changed_at = $n, status_changed_by = $u WHERE id = $e AND status = 'reported'`, { n: nowIso(), u: a.userId, e: i.equipment_item_id });
      if (ctx.body.status === 'fixed' && i.equipment_item_id) db.update('equipment_items', i.equipment_item_id, { status: 'working', status_note: null, status_until: null, status_changed_at: nowIso(), status_changed_by: a.userId });
      audit(db, a, { category: 'equipment', action: `issue_${ctx.body.status}`, entityType: 'issue', entityId: i.id, summary: `Повідомлення про несправність${issueWhat(db, i)}: ${ISSUE_RESOLUTION[ctx.body.status] ?? ctx.body.status}` });
    });
    return issueView(db, db.get<any>('SELECT * FROM issue_reports WHERE id = $id', { id: i.id }));
  },

  // ---------- доступність і календар ----------
  checkAvailability: (ctx) => {
    const a = A(ctx);
    const b = ctx.body;
    checkSlots(b.slots);
    checkServeTimes(b.items);
    // замовник може подати заявку з конфліктом або без залу — їх розв'яже адміністратор; той, хто підтверджує одразу, бачить конфлікт як блок
    const own = b.exclude_booking_id ? ctx.db.all<{ start_at: string }>(`SELECT s.start_at FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE b.id = $id AND b.status <> 'draft'`, { id: b.exclude_booking_id }) : [];
    const direct = can(a, 'booking.auto_confirm_always');
    const res = new Rules(ctx.db).check({ ...b, buffer_extension_min: direct ? b.buffer_extension_min ?? 0 : 0, started: own.map((s) => s.start_at), exclude_booking_id: b.exclude_booking_id ?? null, soft_conflicts: !direct });
    const needsAdmin = needsAdminLook(res.violations, getSettings(ctx.db)) || !!b.buffer_extension_min; // так само вирішує submitBooking
    const outcome = previewOutcome(ctx.db, a, { event_kind: b.event_kind ?? 'internal', slots: res.slots }, needsAdmin);
    // той самий бізнес уже має захід на цей час: підказка від випадкового дубля, а не заборона
    const similar = a.companyId ? ctx.db.all<any>(`SELECT DISTINCT b.id AS booking_id, b.number, b.title FROM bookings b JOIN booking_slots s ON s.booking_id = b.id
      WHERE b.company_id = $c AND b.id <> $x AND b.status IN ('pending','tentative','confirmed') AND (${res.slots.map((_, i) => `(s.start_at < $e${i} AND s.end_at > $b${i})`).join(' OR ') || '0'}) ORDER BY b.number LIMIT 5`,
      { c: a.companyId, x: b.exclude_booking_id ?? '', ...Object.fromEntries(res.slots.flatMap((s, i) => [[`b${i}`, s.start_at], [`e${i}`, s.end_at]])) }) : [];
    return { ...res, outcome, similar };
  },
  getPlacement: (ctx) => dayPlacement(ctx.db, A(ctx), ctx.query.date, placementOptions(ctx.query)),
  applyPlacement: (ctx) => applyPlacement(ctx.db, A(ctx), ctx.body.moves, { approve: ctx.body.approve }),
  getCalendar: (ctx) => {
    const a = A(ctx);
    checkMoment(ctx.query.from, 'Початок періоду');
    checkMoment(ctx.query.to, 'Кінець періоду');
    const from = new Date(ctx.query.from).toISOString();
    const to = new Date(ctx.query.to).toISOString();
    if (to <= from) throw new ApiError(400, 'bad_range', 'Кінець періоду має бути пізніше за початок');
    if (new Date(to).getTime() - new Date(from).getTime() > 62 * 86400000) throw new ApiError(400, 'range_too_long', 'Не більше двох місяців за раз');
    return calendar(ctx.db, a, from, to, list(ctx.query.room_ids));
  },

  // ---------- бронювання ----------
  listBookings: (ctx) => {
    const a = A(ctx);
    const q = ctx.query;
    checkPeriod(q);
    const { items, total } = queryBookings(ctx.db, a, {
      status: list(q.status), from: q.from, to: q.to, company_id: q.company_id, room_id: q.room_id, mine: bool(q.mine), needs_action: bool(q.needs_action),
      q: q.q, hidePeople: hidesPeople(ctx), limit: q.limit, offset: q.offset, order: bool(q.needs_action) ? 'respond_by' : q.from ? 'start_asc' : 'start_desc',
    });
    return { items: items.map((b) => bookingSummary(ctx.db, b, a)), total };
  },
  createBooking: (ctx) => {
    checkContact(ctx.body.responsible);
    return bookingDetail(ctx.db, A(ctx), createBooking(ctx.db, A(ctx), ctx.body));
  },
  getBooking: (ctx) => bookingDetail(ctx.db, A(ctx), ctx.params.id),
  updateBooking: (ctx) => {
    checkContact(ctx.body.responsible, getBooking(ctx.db, ctx.params.id));
    updateBooking(ctx.db, A(ctx), ctx.params.id, ctx.body);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  submitBooking: (ctx) => {
    submitBooking(ctx.db, A(ctx), ctx.params.id, ctx.body ?? {});
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  approveBooking: (ctx) => {
    approveBooking(ctx.db, A(ctx), ctx.params.id, ctx.body ?? {});
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  rejectBooking: (ctx) => {
    rejectBooking(ctx.db, A(ctx), ctx.params.id, ctx.body.reason, ctx.body.version);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  askCustomer: (ctx) => {
    askCustomer(ctx.db, A(ctx), ctx.params.id, ctx.body.text, ctx.body.version);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  answerQuestion: (ctx) => {
    answerQuestion(ctx.db, A(ctx), ctx.params.id, ctx.body.text);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  reopenBooking: (ctx) => {
    reopenBooking(ctx.db, A(ctx), ctx.params.id, ctx.body.reason, ctx.body.version);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  holdBooking: (ctx) => {
    holdBooking(ctx.db, A(ctx), ctx.params.id, ctx.body?.hold_until ?? null, ctx.body?.version);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  extendHold: (ctx) => {
    extendHold(ctx.db, A(ctx), ctx.params.id);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  cancelBooking: (ctx) => {
    cancelBooking(ctx.db, A(ctx), ctx.params.id, ctx.body.reason_id, ctx.body.comment ?? null);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  repeatBooking: (ctx) => ({ results: repeatBooking(ctx.db, A(ctx), ctx.params.id, ctx.body.dates, { preview: ctx.body.preview, submit: ctx.body.submit }) }),
  recordOutcome: (ctx) => {
    recordOutcome(ctx.db, A(ctx), ctx.params.id, ctx.body);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  copyBooking: (ctx) => bookingDetail(ctx.db, A(ctx), copyBooking(ctx.db, A(ctx), ctx.params.id)),
  requestChange: (ctx) => {
    requestChange(ctx.db, A(ctx), ctx.params.id, ctx.body.changes, ctx.body.reason ?? null, ctx.body.version);
    return bookingDetail(ctx.db, A(ctx), ctx.params.id);
  },
  decideChange: (ctx) => {
    const cr = ctx.db.get<{ booking_id: string }>('SELECT booking_id FROM change_requests WHERE id = $id', { id: ctx.params.id });
    if (!cr) throw notFound('Запит на зміну');
    decideChange(ctx.db, A(ctx), ctx.params.id, ctx.body.approve, ctx.body.note ?? null, !!ctx.body.acknowledge_warnings, ctx.body.version);
    return bookingDetail(ctx.db, A(ctx), cr.booking_id);
  },
  createServiceRequest: (ctx) => {
    const a = A(ctx);
    need(a, 'service.manage');
    if (!ctx.db.get('SELECT 1 FROM service_types WHERE code = $c', { c: ctx.body.service_code })) throw new ApiError(400, 'unknown_service', 'Невідома служба');
    const id = ctx.db.tx(() => createManualRequest(ctx.db, a, ctx.params.id, ctx.body.service_code, ctx.body.items, !!ctx.body.send_now));
    return serviceRequestView(getRequestRow(ctx.db, id));
  },

  // ---------- служби ----------
  listTasks: (ctx) => {
    const a = A(ctx);
    need(a, 'service.view.own_type', 'service.view.all');
    const q = ctx.query;
    checkPeriod(q);
    const p: Record<string, any> = {};
    const w = ['1=1'];
    if (!can(a, 'service.view.all')) {
      w.push(`r.code IN (${inList('c', a.serviceTypeCodes.length ? a.serviceTypeCodes : ['-'], p)})`);
      w.push(`r.status <> 'planned'`);
    }
    const st = list(q.status);
    if (st.length) w.push(`r.status IN (${inList('s', st, p)})`);
    if (q.service_code) { w.push('r.code = $code'); p.code = q.service_code; }
    if (q.from) { w.push('fs >= $from'); p.from = dayStart(q.from); }
    if (q.to) { w.push('fs < $to'); p.to = nextDayStart(q.to); }
    const from = `FROM (SELECT r.*, t.code, t.name AS type_name, sp.name AS supplier_name, sp.email AS supplier_email, (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = r.booking_id) AS fs
        FROM service_requests r JOIN service_types t ON t.id = r.service_type_id LEFT JOIN suppliers sp ON sp.id = r.supplier_id) r
        WHERE ${w.join(' AND ')}`;
    const total = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n ${from}`, p)!.n;
    // закриті — від найсвіжіших: на першій сторінці мають бути останні, а не дворічної давнини
    const rows = q.limit === 0 ? [] : ctx.db.all<any>(`SELECT r.* ${from} ORDER BY CASE r.status WHEN 'sent' THEN 0 WHEN 'problem' THEN 1 WHEN 'accepted' THEN 2 WHEN 'planned' THEN 3 ELSE 4 END,
        CASE WHEN r.status IN ('done','cancelled') THEN NULL ELSE r.fs END, r.fs DESC, r.id LIMIT $l OFFSET $o`, { ...p, l: q.limit ?? 100, o: q.offset ?? 0 });
    return { items: rows.map((r) => taskView(ctx.db, a, r)), total };
  },
  acceptTask: (ctx) => taskAction(ctx, 'accept'),
  completeTask: (ctx) => taskAction(ctx, 'done'),
  reportTaskProblem: (ctx) => taskAction(ctx, 'problem'),
  reopenTask: (ctx) => taskAction(ctx, 'reopen'),
  sendServiceRequestNow: (ctx) => {
    const a = A(ctx);
    need(a, 'service.manage');
    ctx.db.tx(() => (getRequestRow(ctx.db, ctx.params.id).status === 'sent' ? remindRequest : sendRequest)(ctx.db, a, ctx.params.id));
    return serviceRequestView(getRequestRow(ctx.db, ctx.params.id));
  },
  orderServiceRequest: (ctx) => {
    const a = A(ctx);
    const out = ctx.db.tx(() => orderRequest(ctx.db, a, ctx.params.id, ctx.body));
    return { preview: out.preview, request: serviceRequestView(getRequestRow(ctx.db, ctx.params.id)) };
  },
  listSuppliers: (ctx) => {
    const a = A(ctx);
    if (!(can(a, 'settings.manage') || can(a, 'service.manage') || can(a, 'service.update.own_type'))) throw new ApiError(403, 'forbidden', 'Список постачальників — для адміністратора і служб');
    const all = can(a, 'settings.manage');
    return ctx.db.all<any>(`SELECT * FROM suppliers WHERE ($c IS NULL OR service_code = $c) AND ($all = 1 OR is_active = 1) ORDER BY is_active DESC, sort_order, name`,
      { c: ctx.query.service_code ?? null, all: all ? 1 : 0 }).map(supplierView);
  },
  createSupplier: (ctx) => {
    const a = A(ctx);
    need(a, 'settings.manage');
    const b = ctx.body;
    if (!ctx.db.get('SELECT 1 FROM service_types WHERE code = $c', { c: b.service_code })) throw new ApiError(400, 'unknown_service', 'Невідома служба');
    if (!b.name.trim()) throw new ApiError(400, 'name_required', 'Вкажіть назву постачальника');
    guestSupplierEmail(ctx, null);
    const id = `sup-${newId().slice(0, 8)}`;
    ctx.db.tx(() => {
      ctx.db.insert('suppliers', { id, service_code: b.service_code, name: b.name.trim(), contact_name: b.contact_name ?? null, email: b.email?.trim() || null, phone: b.phone ?? null, note: b.note ?? null, is_active: b.is_active ?? true,
        sort_order: (ctx.db.get<{ n: number }>('SELECT COALESCE(MAX(sort_order), 0) + 1 n FROM suppliers')!.n) });
      audit(ctx.db, a, { category: 'settings', action: 'supplier_created', entityType: 'supplier', entityId: id, summary: `Новий постачальник: ${b.name.trim()}` });
    });
    return supplierView(ctx.db.get<any>('SELECT * FROM suppliers WHERE id = $id', { id }));
  },
  updateSupplier: (ctx) => {
    const a = A(ctx);
    need(a, 'settings.manage');
    const id = ctx.params.supplier_id;
    const before = ctx.db.get<any>('SELECT * FROM suppliers WHERE id = $id', { id });
    if (!before) throw notFound('Постачальника');
    if (ctx.body.name !== undefined && !ctx.body.name.trim()) throw new ApiError(400, 'name_required', 'Вкажіть назву постачальника');
    guestSupplierEmail(ctx, before.email);
    const patch: Record<string, string | number | null> = {};
    for (const k of ['name', 'contact_name', 'email', 'phone', 'note'] as const) if (ctx.body[k] !== undefined) patch[k] = typeof ctx.body[k] === 'string' ? ctx.body[k].trim() || null : null;
    if (ctx.body.is_active !== undefined) patch.is_active = ctx.body.is_active ? 1 : 0;
    if (Object.keys(patch).length) {
      const sets = Object.keys(patch).map((k) => k + ' = $' + k).join(', ');
      ctx.db.tx(() => {
        ctx.db.run('UPDATE suppliers SET ' + sets + ' WHERE id = $id', { ...patch, id });
        audit(ctx.db, a, { category: 'settings', action: 'supplier_updated', entityType: 'supplier', entityId: id, summary: `Постачальник ${before.name}: змінено`, old: before, new: patch });
      });
    }
    return supplierView(ctx.db.get<any>('SELECT * FROM suppliers WHERE id = $id', { id }));
  },
  cancelServiceRequest: (ctx) => {
    const a = A(ctx);
    need(a, 'service.manage');
    ctx.db.tx(() => cancelRequest(ctx.db, a, ctx.params.id, ctx.body?.reason || 'Скасовано адміністратором', { byHand: true }));
    return serviceRequestView(getRequestRow(ctx.db, ctx.params.id));
  },

  // ---------- сьогодні і сповіщення ----------
  getToday: (ctx) => {
    const a = A(ctx);
    const db = ctx.db;
    const today = kyivDate(nowIso());
    const events = queryBookings(db, a, { from: today, to: today, status: ['confirmed', 'tentative', 'completed', 'pending'], order: 'start_asc', limit: 200 }).items;
    const admin = can(a, 'booking.approve');
    const tasks = (where: string) => (can(a, 'service.view.all')
      ? db.all<any>(`SELECT r.*, t.code, t.name AS type_name, sp.name AS supplier_name, sp.email AS supplier_email FROM service_requests r JOIN service_types t ON t.id = r.service_type_id LEFT JOIN suppliers sp ON sp.id = r.supplier_id WHERE ${where} ORDER BY r.sent_at`).map((r) => taskView(db, a, r))
      : []);
    const CURRENT_EVENT = `(SELECT MAX(s.end_at) FROM booking_slots s WHERE s.booking_id = r.booking_id) >= '${dayStart(today)}'
      AND (SELECT b.status FROM bookings b WHERE b.id = r.booking_id) NOT IN ('cancelled', 'rejected')`;
    const tomorrowEnd = nextDayStart(kyiv(nowIso()).plus({ days: 1 }).toISODate()!);
    return {
      date: today,
      events: events.map((b) => bookingSummary(db, b, a)),
      queue: admin ? {
        pending: db.get<{ n: number }>(`SELECT COUNT(*) n FROM bookings WHERE status = 'pending'`)!.n,
        holds_to_review: db.get<{ n: number }>(`SELECT COUNT(*) n FROM bookings WHERE status = 'tentative' AND needs_review = 1`)!.n,
        change_requests: db.get<{ n: number }>(`SELECT COUNT(*) n FROM change_requests cr JOIN bookings b ON b.id = cr.booking_id WHERE cr.status = 'pending' AND b.status IN ('confirmed','tentative')`)!.n,
        overdue: db.get<{ n: number }>(`SELECT COUNT(*) n FROM bookings WHERE status = 'pending' AND respond_by <= $n AND (question_at IS NULL OR answered_at IS NOT NULL)`, { n: nowIso() })!.n,
      } : { pending: 0, holds_to_review: 0, change_requests: 0, overdue: 0 },
      // лише до сьогоднішніх і майбутніх заходів: проблеми минулих заходів — у «Мої завдання» / звітах, а не на «Сьогодні»
      service_problems: tasks(`r.status = 'problem' AND ${CURRENT_EVENT}`),
      escalations: tasks(`r.status = 'sent' AND r.escalated_at IS NOT NULL AND ${CURRENT_EVENT}`),
      service_not_done: admin ? tasks(`r.status IN ('sent','accepted','problem') AND r.done_escalated_at IS NOT NULL AND (SELECT MAX(s.end_at) FROM booking_slots s WHERE s.booking_id = r.booking_id) >= '${addMinutes(nowIso(), -14 * 1440)}'`).reverse().slice(0, 50) : [],
      room_conflicts: admin ? closedRoomEvents(db) : [],
      holds_expiring: admin ? db.all<BookingRow>(`SELECT * FROM bookings WHERE status = 'tentative' AND hold_until <= $t ORDER BY hold_until`, { t: tomorrowEnd }).map((b) => bookingSummary(db, b, a)) : [],
      equipment_issues: db.get<{ n: number }>(`SELECT COUNT(*) n FROM equipment_items WHERE status IN ('reported','repair','awaiting_parts')`)!.n,
    };
  },
  listNotifications: (ctx) => {
    const a = A(ctx);
    const rows = ctx.db.all<any>(`SELECT * FROM notifications WHERE user_id = $u AND ($unread = 0 OR read_at IS NULL) ORDER BY created_at DESC LIMIT $l`,
      { u: a.userId, unread: bool(ctx.query.unread) ? 1 : 0, l: ctx.query.limit ?? 50 });
    return {
      items: rows.map((n) => ({ id: n.id, template: n.template, subject: n.subject, body: n.body_text, link_path: n.link_path, button_label: n.button_label, entity_type: n.entity_type, entity_id: n.entity_id, created_at: n.created_at, read: !!n.read_at })),
      unread: ctx.db.get<{ n: number }>('SELECT COUNT(*) n FROM notifications WHERE user_id = $u AND read_at IS NULL', { u: a.userId })!.n,
    };
  },
  markNotificationsRead: (ctx) => {
    const a = A(ctx);
    const p: Record<string, any> = { u: a.userId, t: nowIso() };
    if (ctx.body.all) ctx.db.run('UPDATE notifications SET read_at = $t WHERE user_id = $u AND read_at IS NULL', p);
    else if (ctx.body.ids?.length) ctx.db.run(`UPDATE notifications SET read_at = $t WHERE user_id = $u AND read_at IS NULL AND id IN (SELECT value FROM json_each($ids))`, { ...p, ids: JSON.stringify(ctx.body.ids) });
    return null;
  },

  // ---------- адміністрування ----------
  listApprovalRules: (ctx) => {
    need(A(ctx), 'approval_rules.manage');
    return ctx.db.all<any>('SELECT * FROM approval_rules ORDER BY is_active DESC, created_at DESC').map((r) => ruleView(ctx.db, r));
  },
  createApprovalRule: (ctx) => {
    const a = A(ctx);
    need(a, 'approval_rules.manage');
    const b = ctx.body;
    if (!!b.room_id === !!b.user_id) throw new ApiError(400, 'rule_target', 'Оберіть або зал, або людину');
    if (b.room_id && !ctx.db.get('SELECT 1 FROM rooms WHERE id = $id', { id: b.room_id })) throw new ApiError(400, 'room_not_found', 'Зал не знайдено');
    if (b.user_id && !ctx.db.get('SELECT 1 FROM users WHERE id = $id', { id: b.user_id })) throw new ApiError(400, 'user_not_found', 'Людину не знайдено');
    if (b.valid_from && b.valid_to && b.valid_to < b.valid_from) throw new ApiError(400, 'bad_range', 'Кінець періоду раніше за початок');
    const id = newId();
    ctx.db.tx(() => {
      ctx.db.insert('approval_rules', { id, room_id: b.room_id ?? null, user_id: b.user_id ?? null, valid_from: b.valid_from ?? null, valid_to: b.valid_to ?? null, comment: b.comment ?? null, created_by: a.userId, created_at: nowIso() });
      const r = ctx.db.get<any>('SELECT * FROM approval_rules WHERE id = $id', { id });
      audit(ctx.db, a, { category: 'approval_rules', action: 'created', entityType: 'approval_rule', entityId: id, summary: `Нове правило: ${ruleDescription(ctx.db, r)}` });
    });
    return ruleView(ctx.db, ctx.db.get<any>('SELECT * FROM approval_rules WHERE id = $id', { id }));
  },
  updateApprovalRule: (ctx) => {
    const a = A(ctx);
    need(a, 'approval_rules.manage');
    const r = ctx.db.get<any>('SELECT * FROM approval_rules WHERE id = $id', { id: ctx.params.id });
    if (!r) throw notFound('Правило');
    ctx.db.tx(() => {
      const patch: Record<string, any> = Object.fromEntries(Object.entries(ctx.body ?? {}).filter(([k]) => ['valid_from', 'valid_to', 'comment', 'is_active'].includes(k)));
      if (!Object.keys(patch).length) throw new ApiError(400, 'nothing_to_change', 'Немає полів для зміни');
      const next = { ...r, ...patch };
      if (next.valid_from && next.valid_to && next.valid_to < next.valid_from) throw new ApiError(400, 'bad_range', 'Кінець періоду раніше за початок');
      ctx.db.update('approval_rules', r.id, patch);
      audit(ctx.db, a, { category: 'approval_rules', action: 'updated', entityType: 'approval_rule', entityId: r.id, summary: patch.is_active === false ? `Правило вимкнено: ${ruleDescription(ctx.db, r)}` : `Змінено правило: ${ruleDescription(ctx.db, next)}`, old: r, new: patch });
    });
    return ruleView(ctx.db, ctx.db.get<any>('SELECT * FROM approval_rules WHERE id = $id', { id: r.id }));
  },
  deleteApprovalRule: (ctx) => {
    const a = A(ctx);
    need(a, 'approval_rules.manage');
    const r = ctx.db.get<any>('SELECT * FROM approval_rules WHERE id = $id', { id: ctx.params.id });
    if (!r) throw notFound('Правило');
    ctx.db.tx(() => {
      ctx.db.run('DELETE FROM approval_rules WHERE id = $id', { id: r.id });
      audit(ctx.db, a, { category: 'approval_rules', action: 'deleted', entityType: 'approval_rule', entityId: r.id, summary: `Видалено правило: ${ruleDescription(ctx.db, r)}` });
    });
    return null;
  },
  listDelegations: (ctx) => {
    need(A(ctx), 'delegation.manage');
    return ctx.db.all<any>('SELECT * FROM delegations ORDER BY valid_from DESC').map((d) => delegationView(ctx.db, d));
  },
  createDelegation: (ctx) => {
    const a = A(ctx);
    need(a, 'delegation.manage');
    const b = ctx.body;
    if (!ctx.db.get(`SELECT 1 FROM user_roles WHERE user_id = $u AND role = 'admin_deputy'`, { u: b.to_user_id })) throw new ApiError(400, 'not_deputy', 'Доручити можна лише людині з роллю заступника');
    checkMoment(b.valid_from, 'Початок доручення');
    checkMoment(b.valid_to, 'Кінець доручення');
    const from = new Date(b.valid_from).toISOString();
    const to = new Date(b.valid_to).toISOString();
    if (to <= from) throw new ApiError(400, 'bad_range', 'Кінець доручення має бути пізніше за початок');
    const id = newId();
    ctx.db.tx(() => {
      ctx.db.insert('delegations', { id, from_user_id: a.userId, to_user_id: b.to_user_id, valid_from: from, valid_to: to, comment: b.comment ?? null, created_at: nowIso() });
      audit(ctx.db, a, { category: 'delegation', action: 'created', entityType: 'delegation', entityId: id, summary: `Доручено права адміністратора: ${userName(ctx.db, b.to_user_id)}, з ${kyiv(from).toFormat('dd.MM о HH:mm')} до ${kyiv(to).toFormat('dd.MM о HH:mm')}` });
      notifyUsers(ctx.db, a, [b.to_user_id], {
        template: 'delegation', subject: 'Вам доручено права адміністратора',
        lines: [`${a.name} доручає вам права адміністратора з ${kyiv(from).toFormat('dd.MM о HH:mm')} до ${kyiv(to).toFormat('dd.MM о HH:mm')}.`, 'Ваші дії в сервісі буде позначено «за дорученням».'],
        button: { label: 'Відкрити «Сьогодні»', path: '/today' },
      });
    });
    return delegationView(ctx.db, ctx.db.get<any>('SELECT * FROM delegations WHERE id = $id', { id }));
  },
  revokeDelegation: (ctx) => {
    const a = A(ctx);
    need(a, 'delegation.manage');
    const d = ctx.db.get<any>('SELECT * FROM delegations WHERE id = $id', { id: ctx.params.id });
    if (!d) throw notFound('Доручення');
    if (d.revoked_at) throw badState('Доручення вже відкликано');
    ctx.db.tx(() => {
      ctx.db.update('delegations', d.id, { revoked_at: nowIso() });
      audit(ctx.db, a, { category: 'delegation', action: 'revoked', entityType: 'delegation', entityId: d.id, summary: `Відкликано доручення ${userName(ctx.db, d.to_user_id)}` });
    });
    return delegationView(ctx.db, ctx.db.get<any>('SELECT * FROM delegations WHERE id = $id', { id: d.id }));
  },
  getSettings: (ctx) => {
    A(ctx);
    const s = getSettings(ctx.db) as Record<string, unknown>;
    for (const k of INTERNAL_SETTINGS) delete s[k];
    return s;
  },
  updateSettings: (ctx) => {
    const a = A(ctx);
    need(a, 'settings.manage');
    const before = getSettings(ctx.db) as Record<string, unknown>;
    const day = { ...before, ...ctx.body } as Record<string, string>;
    if (Number(day.office_hours_from) >= Number(day.office_hours_to)) throw new ApiError(400, 'bad_range', 'Кінець робочого дня має бути пізніше за початок');
    if (day.working_hours_from >= day.working_hours_to) throw new ApiError(400, 'bad_range', 'Кінець звичайного часу заходів має бути пізніше за початок');
    // у журнал — лише те, що справді змінилось, людськими словами: «щільна зміна: було 120 хв, стало 90 хв»
    const changed = Object.entries(ctx.body).filter(([k, v]) => Object.hasOwn(DEFAULT_SETTINGS, k) && !INTERNAL_SETTINGS.includes(k) && JSON.stringify(v) !== JSON.stringify(before[k]));
    // строки зберігання видаляють дані назавжди: не для гостя відкритого стенду і не коротші за три місяці
    const keep = changed.filter(([k]) => k.startsWith('keep_'));
    if (keep.length && hidesPeople(ctx)) throw new ApiError(403, 'forbidden', 'Строки зберігання даних змінює лише учасник стенду за особистим посиланням');
    if (keep.some(([, v]) => v !== 0 && Number(v) < 90)) throw new ApiError(400, 'bad_range', 'Строк зберігання — не менше 90 днів або 0, щоб не видаляти');
    if (changed.length) ctx.db.tx(() => {
      for (const [k, v] of changed) setSetting(ctx.db, k as SettingKey, v);
      audit(ctx.db, a, { category: 'settings', action: 'updated', entityType: 'settings', summary: `Змінено налаштування: ${changed.map(([k, v]) => settingChangeText(k, before[k], v)).join('; ')}`,
        old: Object.fromEntries(changed.map(([k]) => [k, before[k]])), new: Object.fromEntries(changed) });
    });
    return handlers.getSettings(ctx);
  },
  listAudit: (ctx) => {
    need(A(ctx), 'audit.view');
    const q = ctx.query;
    checkPeriod(q);
    const p: Record<string, any> = {
      et: q.entity_type ?? null, ei: q.entity_id ?? null, ac: q.actor_id ?? null, cat: q.category ?? null,
      from: q.from ? dayStart(q.from) : null, to: q.to ? nextDayStart(q.to) : null, guest: hidesPeople(ctx) ? 1 : 0,
    };
    // записи про учасників стенду й входи за посиланнями гостю не показуємо
    const where = `($guest = 0 OR a.category NOT IN ('demo','access')) AND ($et IS NULL OR a.entity_type = $et) AND ($ei IS NULL OR a.entity_id = $ei) AND ($ac IS NULL OR a.actor_id = $ac) AND ($cat IS NULL OR a.category = $cat)
      AND ($from IS NULL OR a.at >= $from) AND ($to IS NULL OR a.at < $to)`;
    const total = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM audit a WHERE ${where}`, p)!.n;
    const items = ctx.db.all<any>(`SELECT a.*, u.full_name AS actor_name, o.full_name AS behalf FROM audit a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN users o ON o.id = a.on_behalf_of
        WHERE ${where} ORDER BY a.at DESC, a.id DESC LIMIT $l OFFSET $o`, { ...p, l: q.limit ?? 100, o: q.offset ?? 0 })
      .map((x) => ({ id: x.id, at: x.at, actor_name: x.actor_name ?? 'Система', on_behalf_of_name: x.behalf, via: x.via, category: x.category, action: x.action, entity_type: x.entity_type, entity_id: x.entity_id, summary: x.summary, old: parse(x.old_json, null), new: parse(x.new_json, null) }));
    return { items, total };
  },

  // ---------- звіти ----------
  getDashboard: (ctx) => {
    need(A(ctx), 'reports.view');
    return dashboard(ctx.db, statsFilter(ctx.query));
  },
  exportReport: async (ctx) => {
    const a = A(ctx);
    need(a, 'reports.export');
    const f = await exportXlsx(ctx.db, a, ctx.params.cut as ExportCut, statsFilter(ctx.query), hidesPeople(ctx) ? peopleMask(ctx.db) : undefined);
    audit(ctx.db, a, { category: 'reports', action: 'export', entityType: 'report', entityId: ctx.params.cut, summary: `Вивантажено ${quote(EXPORT_CUT[ctx.params.cut] ?? ctx.params.cut)} за ${kyiv(ctx.query.from + 'T12:00:00Z').toFormat('dd.MM.yyyy')}–${kyiv(ctx.query.to + 'T12:00:00Z').toFormat('dd.MM.yyyy')}` });
    return new FileResult(f.buffer, f.filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  },

  // ---------- табло ----------
  getDisplay: (ctx) => {
    const db = ctx.db;
    const r = db.get<any>(`SELECT * FROM rooms WHERE code = $c AND kind = 'bookable'`, { c: ctx.params.room_code });
    if (!r) throw notFound('Зал');
    const now = nowIso();
    const today = kyivDate(now);
    // зал зайнятий і тоді, коли заброньовано ціле, його частину чи суміжний зал: табло не має казати «вільно»
    const p: Record<string, any> = { from: dayStart(today), to: nextDayStart(today) };
    const related = new Rules(db).conflictingRooms(r.id);
    const rows = db.all<any>(`SELECT s.start_at, s.end_at, s.room_id, b.title, o.name AS room_name FROM booking_slots s JOIN bookings b ON b.id = s.booking_id JOIN rooms o ON o.id = s.room_id
        WHERE s.room_id IN (${inList('r', [...related.keys()], p)}) AND b.status IN ('confirmed','completed','tentative') AND s.start_at < $to AND s.end_at > $from ORDER BY s.start_at`, p)
      .map((x) => {
        const kind = related.get(x.room_id);
        return { ...x, title: kind === 'same' ? x.title : kind === 'parent' || kind === 'child' ? `${x.title} (${x.room_name})` : `Зайнято через захід у залі ${quote(x.room_name)}` };
      });
    const current = rows.find((x) => x.start_at <= now && x.end_at > now) ?? null;
    const next = rows.find((x) => x.start_at > now);
    return {
      room: { code: r.code, name: r.name, capacity: r.capacity }, now,
      current: current ? { title: current.title, start_at: current.start_at, end_at: current.end_at } : null,
      today: rows.map((x) => ({ title: x.title, start_at: x.start_at, end_at: x.end_at })),
      free_until: current ? null : next?.start_at ?? null,
      equipment: numberSameNames(equipmentList(db, { room_id: r.id })).map((e) => ({ id: e.id, name: e.name, status: e.status })),
    };
  },
  reportIssueFromDisplay: (ctx) => {
    const db = ctx.db;
    const r = db.get<any>(`SELECT * FROM rooms WHERE code = $c`, { c: ctx.params.room_code });
    if (!r) throw notFound('Зал');
    const eq = ctx.body.equipment_item_id ? db.get<any>('SELECT i.id, t.name FROM equipment_items i JOIN equipment_types t ON t.id = i.type_id WHERE i.id = $id AND i.room_id = $r', { id: ctx.body.equipment_item_id, r: r.id }) : null;
    if (ctx.body.equipment_item_id && !eq) throw notFound('Обладнання');
    // табло відкрите всім: про ту саму річ — одне повідомлення, доки його не розглянуто; про зал без обладнання — не частіше ніж тричі за 10 хвилин
    const open = eq ? db.get<any>(`SELECT * FROM issue_reports WHERE equipment_item_id = $e AND status IN ('new','confirmed') ORDER BY created_at DESC LIMIT 1`, { e: eq.id }) : null;
    if (open) {
      const extra = ctx.body.comment?.trim();
      if (extra && !(open.comment ?? '').includes(extra)) db.update('issue_reports', open.id, { comment: [open.comment, extra].filter(Boolean).join('; ').slice(0, 500) });
      return issueView(db, db.get<any>('SELECT * FROM issue_reports WHERE id = $id', { id: open.id }));
    }
    if (!eq && db.get<{ n: number }>('SELECT COUNT(*) n FROM issue_reports WHERE room_id = $r AND equipment_item_id IS NULL AND created_at > $since', { r: r.id, since: addMinutes(nowIso(), -10) })!.n >= 3)
      throw new ApiError(429, 'too_many_reports', 'Про цей зал уже повідомили кілька разів. Адміністратор побачить ці повідомлення');
    const id = newId();
    db.tx(() => {
      db.insert('issue_reports', { id, room_id: r.id, equipment_item_id: eq?.id ?? null, source: 'display', comment: ctx.body.comment ?? null, status: 'new', created_at: nowIso() });
      if (eq) db.run(`UPDATE equipment_items SET status = 'reported', status_changed_at = $n WHERE id = $id AND status = 'working'`, { n: nowIso(), id: eq.id });
      notifyUsers(db, ctx.actor ?? { ...SYSTEM_ACTOR, via: 'display' }, [...providerIds(db, 'tech'), ...adminIds(db)], {
        template: 'issue_reported', subject: `Несправність у залі ${r.name}${eq ? ': ' + eq.name : ''}`,
        lines: [`З табло біля залу ${quote(r.name)} повідомили про несправність${eq ? `: ${eq.name}` : ''}.`, ...(ctx.body.comment ? [`Коментар: ${ctx.body.comment}`] : [])],
        button: { label: 'Відкрити повідомлення', path: '/rooms?tab=equipment' }, entity: { type: 'issue', id },
      });
    });
    return issueView(db, db.get<any>('SELECT * FROM issue_reports WHERE id = $id', { id }));
  },

  // ---------- демо-стенд ----------
  getDemoStatus: (ctx) => demoStatus(ctx),
  listPersonas: (ctx) =>
    ctx.db.all<any>(`SELECT u.*, c.short_name AS company FROM users u LEFT JOIN companies c ON c.id = u.company_id WHERE u.kind = 'persona' AND u.is_active = 1 ORDER BY u.id`)
      .map((u) => {
        const roles = ctx.db.all<{ role: Role }>('SELECT role FROM user_roles WHERE user_id = $u', { u: u.id }).map((r) => r.role);
        const role = (['admin', 'admin_deputy', 'academy_staff', 'customer', 'provider', 'viewer'] as Role[]).find((r) => roles.includes(r))!;
        return { id: u.id, full_name: u.full_name, position: u.position, company: u.company, role, role_label: ROLE_LABELS[role], roles };
      })
      .filter((p) => p.role),
  listParticipants: (ctx) => {
    standAdmin(ctx);
    return listParticipants(ctx.db);
  },
  createParticipant: (ctx) => participantView(ctx.db, upsertParticipant(ctx.db, ctx.body, standAdmin(ctx))),
  updateParticipant: (ctx) => {
    const a = standAdmin(ctx);
    const cur = participantView(ctx.db, ctx.params.id);
    return participantView(ctx.db, upsertParticipant(ctx.db, { ...cur, ...ctx.body, roles: ctx.body.roles ?? cur.roles }, a, ctx.params.id));
  },
  inviteParticipant: (ctx) => {
    const a = standAdmin(ctx);
    if (ctx.body?.send_mail && !realMailEnabled(ctx.db)) throw new ApiError(409, 'real_mail_off', 'Справжні листи вимкнено. Увімкніть їх у налаштуваннях стенду або скопіюйте посилання');
    return ctx.db.tx(() => inviteParticipant(ctx.db, ctx.params.id, ctx.cfg.publicUrl, !!ctx.body?.send_mail, a, ctx.params.id === a.userId ? ctx.token : undefined));
  },
  listOutbox: (ctx) => {
    const a = A(ctx);
    // кожен бачить лише свої листи; хто погоджує заявки — ще скриньки вигаданих персон і листи постачальникам; адміністратор стенду — усі.
    // Стенд відкритий: гість у ролі адміністратора не має бачити листів справжніх учасників — у них пошта й особисті посилання.
    // Виконавець служби бачить ще листи постачальникам своєї служби — він сам може замовляти в них.
    const approver = can(a, 'booking.approve');
    let admin = false;
    try { standAdmin(ctx); admin = true; } catch { /* не адміністратор стенду */ }
    const who = ctx.query.user_id ?? null;
    const persona = who ? ctx.db.get<{ kind: string }>('SELECT kind FROM users WHERE id = $id', { id: who })?.kind === 'persona' : false;
    if (who && who !== a.userId && !admin && !(approver && persona)) throw new ApiError(403, 'mailbox_forbidden', 'Чужі листи бачить лише адміністратор. Тут — ваші листи');
    const p: Record<string, any> = { u: who, admin: admin ? 1 : 0, approver: approver ? 1 : 0, me: a.userId, l: ctx.query.limit ?? 50 };
    const own = a.serviceTypeCodes.length && can(a, 'service.update.own_type') ? inList('c', a.serviceTypeCodes, p) : null;
    const rows = ctx.db.all<any>(`SELECT n.*, COALESCE(u.full_name, (SELECT name FROM suppliers WHERE email = n.to_email LIMIT 1), n.to_email) AS full_name, u.kind
        FROM notifications n LEFT JOIN users u ON u.id = n.user_id
        WHERE ${who ? 'n.user_id = $u' : '1 = 1'} AND ($admin = 1 OR n.user_id = $me OR ($approver = 1 AND (u.kind = 'persona' OR n.user_id IS NULL))
          ${own && !who ? `OR (n.user_id IS NULL AND n.entity_type = 'service_request' AND EXISTS (SELECT 1 FROM service_requests r JOIN service_types t ON t.id = r.service_type_id WHERE r.id = n.entity_id AND t.code IN (${own})))` : ''})
        ORDER BY n.created_at DESC LIMIT $l`, p);
    // маску накладаємо до верстки листа: у готовому HTML апостроф в імені вже записано як &#39; і маска його не впізнала б
    const mask = hidesPeople(ctx) ? peopleMask(ctx.db) : <T>(v: T) => v;
    return rows.map(mask).map((n) => {
      const m = renderNotification(ctx.cfg.mail, n);
      return { id: n.id, to_name: n.full_name, to_email: n.to_email, subject: n.subject, html: m.html, text: m.text, created_at: n.created_at, mail_status: n.mail_status };
    });
  },
  retryMail: (ctx) => {
    const a = standAdmin(ctx);
    const n = ctx.db.get<{ id: string; subject: string; mail_status: string }>('SELECT id, subject, mail_status FROM notifications WHERE id = $id', { id: ctx.params.id });
    if (!n) throw notFound('Лист');
    if (n.mail_status !== 'failed') throw badState('Ще раз надсилають лише лист, який не пішов');
    if (!realMailEnabled(ctx.db)) throw new ApiError(409, 'real_mail_off', 'Справжні листи вимкнено');
    const now = nowIso();
    // created_at — теж тепер: чергу старших за три доби листів сервер відкидає
    ctx.db.update('notifications', n.id, { mail_status: 'queued', mail_attempts: 0, mail_error: null, mail_next_at: now, created_at: now });
    audit(ctx.db, a, { category: 'demo', action: 'mail_retry', entityType: 'mail', entityId: n.id, summary: `Лист повернуто в чергу: ${n.subject}` });
    return null;
  },
  updateDemoSettings: (ctx) => {
    setRealMail(ctx.db, !!ctx.body.real_mail, standAdmin(ctx));
    return demoStatus(ctx);
  },
  sendTestMail: (ctx) => {
    standAdmin(ctx);
    if (!realMailEnabled(ctx.db)) throw new ApiError(409, 'real_mail_off', 'Справжні листи вимкнено');
    const u = ctx.db.get<{ kind: string }>('SELECT kind FROM users WHERE id = $id', { id: ctx.body.user_id });
    if (u?.kind !== 'participant') throw notFound('Учасника');
    queueWhitelistLetter(ctx.db, ctx.body.user_id);
    return null;
  },
  resetDemo: (ctx) => {
    const a = standAdmin(ctx);
    const res = resetStand(ctx.db, ctx.body.mode as ResetMode, ctx.cfg.backupDir, a);
    accessLog(`${a.userId} очистив стенд (${ctx.body.mode})`);
    if (ctx.body.mode === 'full') ctx.clearSession();
    return res;
  },
  listBackups: (ctx) => {
    standAdmin(ctx);
    return listBackups(ctx.cfg.backupDir);
  },
  runJobs: async (ctx) => {
    standAdmin(ctx);
    const jobs = tick(ctx.db);
    const mail = await processMailQueue(ctx.db, ctx.cfg.sender, ctx.cfg.mail);
    return { jobs, mail };
  },
};

/**
 * Стенд відкритий: гість у ролі адміністратора править постачальників для показу, але справжньої адреси не впише —
 * на неї пішов би лист від імені учасника. Вигадані адреси (example.com) — будь ласка.
 */
function guestSupplierEmail(ctx: Ctx, before: string | null) {
  const email = ctx.body.email?.trim() || null;
  if (hidesPeople(ctx) && email && email !== before && !isFictional(email))
    throw new ApiError(403, 'supplier_email_people_only', 'Справжню пошту постачальника на демо-стенді вказує лише учасник, що увійшов за особистим посиланням. Для показу впишіть адресу на example.com');
}

/** Налаштування, яких немає в контракті: змінюються лише в коді. */
const INTERNAL_SETTINGS: string[] = [];
/** Переставлені дати дали б порожній список, схожий на «нічого немає». */
const checkPeriod = (q: { from?: string; to?: string }) => {
  if (q.from && q.to && q.to < q.from) throw new ApiError(400, 'bad_range', 'Кінець періоду раніше за початок');
};
const DOWN = ['repair', 'awaiting_parts', 'written_off'];
/** Символи % і _ у пошуку — звичайні, а не шаблон. */
export const likeText = (s: string) => `%${s.trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;

/** Заходи в залах, які закрито на обслуговування: кожен раз по одному, найближчі першими. */
function closedRoomEvents(db: Db) {
  const rules = new Rules(db);
  const seen = new Set<string>();
  return [...rules.rooms.values()].filter((r) => r.status === 'maintenance').flatMap((r) => rules.maintenanceHits(r.id).map((h) => ({ ...h, closed_room_name: r.name })))
    .filter((h) => { const k = h.booking_id + h.start_at; return !seen.has(k) && !!seen.add(k); }).sort((x, y) => x.start_at.localeCompare(y.start_at)).slice(0, 50);
}

const ROOM_PATCH_FIELDS = ['status', 'maintenance_from', 'maintenance_to', 'maintenance_note', 'buffer_before_min', 'buffer_after_min', 'max_parallel', 'description', 'capacity', 'name', 'kind'];

/** «Проєктор 1», «Проєктор 2» — щоб на табло було зрозуміло, який саме зламався. */
function numberSameNames<T extends { name: string; inventory_no?: string | null }>(items: T[]): T[] {
  const total = new Map<string, number>();
  for (const e of items) total.set(e.name, (total.get(e.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return items.map((e) => {
    if ((total.get(e.name) ?? 0) < 2) return e;
    const n = (seen.get(e.name) ?? 0) + 1;
    seen.set(e.name, n);
    return { ...e, name: `${e.name} ${n}` };
  });
}

function issueWhat(db: Db, i: any) {
  const room = db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id: i.room_id })?.name;
  const eq = i.equipment_item_id ? db.get<{ name: string }>('SELECT t.name FROM equipment_items e JOIN equipment_types t ON t.id = e.type_id WHERE e.id = $id', { id: i.equipment_item_id })?.name : null;
  return `${eq ? ` (${eq})` : ''}${room ? ` у залі ${quote(room)}` : ''}`;
}

function taskAction(ctx: Ctx, action: 'accept' | 'done' | 'problem' | 'reopen') {
  const a = A(ctx);
  ensureTaskAccess(ctx.db, a, ctx.params.id);
  ctx.db.tx(() => providerAction(ctx.db, a, ctx.params.id, action, ctx.body?.comment ?? undefined));
  return taskView(ctx.db, a, getRequestRow(ctx.db, ctx.params.id));
}

function itemRow(db: Db, id: string) {
  return db.get<any>('SELECT i.*, t.code FROM service_items i JOIN service_types t ON t.id = i.service_type_id WHERE i.id = $id', { id });
}
function serviceItemView(i: any) {
  return {
    id: i.id, service_code: i.code, name: i.name, unit: i.unit, pack_label: i.pack_label ?? null,
    min_lead_working_days: i.min_lead_working_days, change_until_working_days: i.change_until_working_days, free_cancel_until_working_days: i.free_cancel_until_working_days,
    room_codes: parse(i.room_codes_json, null), meal_kind: i.meal_kind ?? null, duration_min: i.duration_min ?? null,
    suggest_with: parse<string[]>(i.suggest_with_json, []), visible_to_customer: !!i.visible_to_customer, is_active: !!i.is_active,
  };
}
function companyView(db: Db, id: string) {
  const c = db.get<any>('SELECT id, name, short_name, kind, segment, is_active FROM companies WHERE id = $id', { id });
  return { ...c, is_active: !!c.is_active };
}
function supplierView(s: any) {
  return { id: s.id, service_code: s.service_code, name: s.name, contact_name: s.contact_name, email: s.email, phone: s.phone, note: s.note, is_active: !!s.is_active };
}
