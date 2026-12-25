// Як бронювання віддаються фронту: деталі, список, календар. Видимість обрізається тут, на бекенді [П-33].
import { parse, type Db } from '../db/db.ts';
import { can, type Actor } from './access.ts';
import { allowedActions, canSeeDetails, changeOutdated, getSlots, type BookingRow } from './bookings.ts';
import { notFound } from './errors.ts';
import { Rules, ACTIVE_STATUSES } from './rules.ts';
import { getSettings } from './settings.ts';
import { layoutName } from './services.ts';
import { addMinutes, kyiv, kyivDate, nowIso } from './time.ts';

const company = (db: Db, id: string) => db.get<{ id: string; name: string; short_name: string; kind: string; segment: string | null }>('SELECT id, name, short_name, kind, segment FROM companies WHERE id = $id', { id });
const userName = (db: Db, id: string | null) => (id ? db.get<{ full_name: string }>('SELECT full_name FROM users WHERE id = $id', { id })?.full_name ?? null : null);

/** Лише поля контракту: у збереженому JSON бувають службові, фронту вони не потрібні. */
const slotView = (db: Db, s: ReturnType<typeof getSlots>[number]) => ({ id: s.id, room_id: s.room_id, room_name: roomName(db, s.room_id), start_at: s.start_at, end_at: s.end_at });

export function bookingSummary(db: Db, b: BookingRow, a?: Actor) {
  const slots = getSlots(db, b.id);
  const c = company(db, b.company_id);
  return {
    id: b.id,
    number: b.number,
    title: b.title,
    status: b.status,
    version: b.version,
    needs_review: !!b.needs_review,
    event_kind: b.event_kind,
    event_format: b.event_format,
    company: c ? { id: c.id, name: c.name, short_name: c.short_name } : null,
    responsible_name: b.responsible_name,
    participants: b.participants,
    slots: slots.map((s) => slotView(db, s)),
    series_id: b.series_id ?? null,
    first_start_at: slots[0]?.start_at ?? null,
    respond_by: b.respond_by,
    hold_until: b.hold_until,
    auto_approved: !!b.approval_rule_id,
    is_late_cancellation: !!b.is_late_cancellation,
    created_by_name: userName(db, b.created_by),
    created_at: b.created_at,
    question_open: b.status === 'pending' && !!b.question_at && !b.answered_at,
    risks: risks(db, b, a),
  };
}

/** Довшу підготовку залу рахуємо, коли її погоджено або вона чекає рішення: погодження перевіряє саме так. */
const extensionOf = (b: BookingRow) => (b.buffer_extension_approved || ['pending', 'tentative'].includes(b.status) ? b.buffer_extension_min ?? 0 : 0);

const roomName = (db: Db, id: string | null) => (id ? db.get<{ name: string }>('SELECT name FROM rooms WHERE id = $id', { id })?.name ?? '' : 'Зал підбере адміністратор');

/** Короткий перелік ризиків для черги погодження (зламане обладнання, Дзен-сад, позаробочий час…). */
function risks(db: Db, b: BookingRow, a?: Actor) {
  if (!['pending', 'tentative'].includes(b.status)) return [];
  // замовнику — його формулювання: «зал підбере адміністратор», конфлікт розведе адміністратор; адміністратору — що зробити перед погодженням
  const res = new Rules(db).check({
    slots: getSlots(db, b.id), participants: b.participants, layout_type: b.layout_type, equipment: parse(b.equipment_json, []),
    items: parse(b.items_json, []), exclude_booking_id: b.id, buffer_extension_min: extensionOf(b), allow_past: true, soft_conflicts: !!a && !can(a, 'booking.approve'),
  });
  return res.violations.filter((v) => v.code !== 'ALTERNATIVES').map((v) => ({ code: v.code, level: v.level, message: v.message.replace('Заявку можна надіслати: адміністратор', 'Адміністратор'), conflict_booking_id: v.conflict_booking_id ?? null }));
}

export function bookingDetail(db: Db, a: Actor, id: string) {
  const b = db.get<BookingRow>('SELECT * FROM bookings WHERE id = $id', { id });
  if (!b || !canSeeDetails(a, b)) throw notFound('Заявку');
  const slots = getSlots(db, id);
  const showServices = can(a, 'service.view.all') || canSeeDetails(a, b);
  const requests = showServices
    ? db.all<any>(`SELECT r.*, t.code, t.name AS type_name, sp.name AS supplier_name, sp.email AS supplier_email FROM service_requests r JOIN service_types t ON t.id = r.service_type_id LEFT JOIN suppliers sp ON sp.id = r.supplier_id WHERE r.booking_id = $b ORDER BY t.sort_order`, { b: id })
        .map(serviceRequestView)
    : [];
  const history = db.all<any>(`SELECT a.*, u.full_name AS actor_name, o.full_name AS on_behalf_name FROM audit a
      LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN users o ON o.id = a.on_behalf_of
      WHERE (a.entity_type = 'booking' AND a.entity_id = $b) OR (a.entity_type = 'service_request' AND a.entity_id IN (SELECT id FROM service_requests WHERE booking_id = $b))
      ORDER BY a.at DESC, a.id DESC`, { b: id })
    .map((h) => ({ at: h.at, actor_name: h.actor_name ?? 'Система', on_behalf_of_name: h.on_behalf_name, via: h.via, action: h.action, summary: h.summary }));
  const rule = b.approval_rule_id ? db.get<any>('SELECT * FROM approval_rules WHERE id = $id', { id: b.approval_rule_id }) : null;
  const items = parse<any[]>(b.items_json, []).map((i) => {
    const si = db.get<any>('SELECT i.name, t.code FROM service_items i JOIN service_types t ON t.id = i.service_type_id WHERE i.id = $id', { id: i.service_item_id });
    return { ...i, name: si?.name ?? '', service_code: si?.code ?? null };
  });
  const equipment = parse<any[]>(b.equipment_json, []).map((e) => ({ ...e, name: db.get<{ name: string }>('SELECT name FROM equipment_types WHERE id = $id', { id: e.equipment_type_id })?.name ?? '' }));
  const changeRequests = db.all<any>('SELECT * FROM change_requests WHERE booking_id = $b ORDER BY requested_at DESC', { b: id })
    .map((c) => ({ id: c.id, status: c.status, requested_by_name: userName(db, c.requested_by), requested_at: c.requested_at, reason: c.reason, changes: parse(c.changes_json, {}), outdated: c.status === 'pending' && changeOutdated(db, c), decided_at: c.decided_at, decision_note: c.decision_note }));
  const check = ['draft', 'pending', 'tentative', 'confirmed'].includes(b.status)
    ? new Rules(db).check({ slots, participants: b.participants, layout_type: b.layout_type, equipment: parse(b.equipment_json, []), items: parse(b.items_json, []), exclude_booking_id: id, buffer_extension_min: extensionOf(b), allow_past: true, soft_conflicts: b.status === 'pending' && !can(a, 'booking.approve') })
    : null;
  return {
    ...bookingSummary(db, b, a),
    responsible: { user_id: b.responsible_user_id, name: b.responsible_name, email: b.responsible_email, phone: b.responsible_phone },
    layout_type: b.layout_type,
    layout_name: layoutName(b.layout_type),
    layout_note: b.layout_note,
    equipment,
    items,
    dietary_notes: b.dietary_notes,
    notes: b.notes,
    after_hours: !!b.after_hours,
    buffer_extension_min: b.buffer_extension_min,
    buffer_extension_reason: b.buffer_extension_reason,
    buffer_extension_approved: !!b.buffer_extension_approved,
    hold_extensions: b.hold_extensions ?? 0,
    room_keep: !!b.room_keep,
    slots: slots.map((s) => ({
      ...slotView(db, s), participants: s.participants ?? null, blocked_from: s.blocked_from, blocked_to: s.blocked_to,
      buffer_before_min: s.buffer_before_min, buffer_after_min: s.buffer_after_min,
      outcome: s.outcome ?? null, actual_start_at: s.actual_start_at ?? null, actual_end_at: s.actual_end_at ?? null,
    })),
    outcome: b.outcome_at ? { note: b.outcome_note, by_name: userName(db, b.outcome_by), at: b.outcome_at } : null,
    series: b.series_id
      ? db.all<any>(`SELECT b.id, b.number, b.status, (SELECT MIN(start_at) FROM booking_slots s WHERE s.booking_id = b.id) AS first_start_at, b.company_id, b.created_by, b.responsible_user_id FROM bookings b WHERE b.series_id = $s ORDER BY first_start_at LIMIT 60`, { s: b.series_id })
        .filter((x) => canSeeDetails(a, x)).map((x) => ({ id: x.id, number: x.number, status: x.status, first_start_at: x.first_start_at }))
      : [],
    approved_by_name: userName(db, b.approved_by),
    approved_on_behalf_of_name: userName(db, b.approved_on_behalf_of),
    approved_at: b.approved_at,
    approval_rule: rule ? { id: rule.id, description: ruleDescription(db, rule) } : null,
    reject_reason: b.reject_reason,
    cancel: b.status === 'cancelled' ? {
      reason: db.get<{ name: string }>('SELECT name FROM cancellation_reasons WHERE id = $id', { id: b.cancel_reason_id })?.name ?? null,
      comment: b.cancel_comment, by_name: userName(db, b.cancelled_by), at: b.cancelled_at, is_late: !!b.is_late_cancellation,
    } : null,
    question: b.question_at ? { text: b.question, by_name: userName(db, b.question_by), at: b.question_at, answer: b.answer, answered_at: b.answered_at } : null,
    service_requests: requests,
    change_requests: changeRequests,
    violations: check?.violations.filter((v) => v.code !== 'ALTERNATIVES') ?? [],
    history,
    allowed_actions: allowedActions(db, a, b),
  };
}

export function ruleDescription(db: Db, r: { room_id: string | null; user_id: string | null; valid_from: string | null; valid_to: string | null }) {
  const who = r.room_id ? `Зал ${roomName(db, r.room_id)}` : `${userName(db, r.user_id) ?? 'Людина'}`;
  const d = (x: string) => kyiv(x + 'T12:00:00Z').toFormat('dd.MM.yyyy');
  const started = !r.valid_from || r.valid_from <= kyivDate(nowIso());
  const period = r.valid_to
    ? (started ? ` до ${d(r.valid_to)}` : ` з ${d(r.valid_from!)} до ${d(r.valid_to)}`)
    : (started ? ', безстроково' : ` з ${d(r.valid_from!)}, безстроково`);
  return `${who} — без погодження${period}`;
}

export function serviceRequestView(r: any) {
  return {
    id: r.id,
    booking_id: r.booking_id,
    service_code: r.code,
    service_name: r.type_name,
    status: r.status,
    items: parse(r.items_json, []),
    scheduled_send_at: r.scheduled_send_at,
    change_deadline: r.change_deadline,
    sent_at: r.sent_at,
    accept_due_at: r.accept_due_at,
    accepted_at: r.accepted_at,
    done_at: r.done_at,
    escalated: !!r.escalated_at,
    is_urgent: !!r.is_urgent,
    is_manual: !!r.is_manual,
    changed_since_sent: !!r.changed_since_sent,
    changes: parse(r.changes_json, []),
    provider_comment: r.provider_comment,
    details: parse(r.payload_json, null),
    channel: r.channel ?? null,
    supplier: r.supplier_id ? { id: r.supplier_id, name: r.supplier_name ?? '', email: r.supplier_email ?? null } : null,
    ordered_at: r.ordered_at ?? null,
  };
}

/** Календар: зали × слоти з буферами і зайнятістю через зв'язки; деталі за правами. */
export function calendar(db: Db, a: Actor, from: string, to: string, roomIds?: string[]) {
  const s = getSettings(db);
  const rooms = db.all<any>(`SELECT * FROM rooms WHERE kind = 'bookable' ORDER BY sort_order`).filter((r) => !roomIds?.length || roomIds.includes(r.id));
  const relations = db.all<any>('SELECT * FROM room_relations');
  const statuses = can(a, 'booking.view.all') || can(a, 'booking.view.own_company') ? ACTIVE_STATUSES.concat('completed') : [];
  const rows = db.all<any>(
    `SELECT s.*, b.status, b.title, b.company_id, b.created_by, b.responsible_user_id, b.number, b.participants AS booking_participants,
            b.hold_until, b.needs_review, b.event_kind, b.responsible_name
     FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
     WHERE s.blocked_from < $to AND s.blocked_to > $from AND b.status IN (${statuses.map((x) => `'${x}'`).join(',') || "''"})
     ORDER BY s.start_at`, { from, to });
  const companyMode = (cid: string) => {
    if (!a.companyId) return s.busy_visibility;
    return db.get<{ busy_visibility_override: string | null }>('SELECT busy_visibility_override FROM companies WHERE id = $id', { id: a.companyId })?.busy_visibility_override ?? s.busy_visibility;
  };
  const mode = companyMode(a.companyId ?? '');
  const names = new Map<string, string>();
  const userName = (id: string) => names.get(id) ?? names.set(id, db.get<{ full_name: string }>('SELECT full_name FROM users WHERE id = $id', { id })?.full_name ?? '').get(id)!;
  const clientGroup = (c: { kind: string; segment?: string | null } | undefined) => (!c ? null : c.kind === 'external' ? (c.segment === 'key' ? 'key' : 'other') : 'business');

  const events = rows.map((r) => {
    const full = canSeeDetails(a, r);
    const base = { slot_id: r.id, room_id: r.room_id, start_at: r.start_at, end_at: r.end_at, blocked_from: r.blocked_from, blocked_to: r.blocked_to };
    if (full) {
      const c = company(db, r.company_id);
      return {
        ...base, visibility: 'full', booking_id: r.booking_id, number: r.number, title: r.title, status: r.status, needs_review: !!r.needs_review,
        hold_until: r.hold_until, company_short_name: c?.short_name ?? null, company_id: r.company_id, client_group: clientGroup(c),
        organizer: r.created_by ? { id: r.created_by, name: userName(r.created_by) } : null,
        contact: r.responsible_user_id ? { id: r.responsible_user_id, name: userName(r.responsible_user_id) } : r.responsible_name ? { id: null, name: r.responsible_name } : r.created_by ? { id: r.created_by, name: userName(r.created_by) } : null,
        participants: r.participants ?? r.booking_participants,
        is_mine: r.created_by === a.userId || r.responsible_user_id === a.userId,
      };
    }
    if (mode === 'titles') { const c = company(db, r.company_id); return { ...base, visibility: 'title', title: r.title, company_short_name: c?.short_name ?? null, client_group: clientGroup(c), status: 'busy' }; }
    return { ...base, visibility: 'busy', status: 'busy' };
  });

  // зайнятість через зв'язки: частина і ціле, blocks
  const via: any[] = [];
  for (const rel of relations.filter((x) => x.kind === 'part_of' || x.kind === 'blocks')) {
    const pairs = rel.kind === 'part_of' ? [[rel.room_id, rel.related_room_id], [rel.related_room_id, rel.room_id]] : [[rel.related_room_id, rel.room_id]];
    for (const [target, source] of pairs)
      for (const e of rows.filter((r) => r.room_id === source))
        via.push({ room_id: target, through_room_id: source, through_room_name: roomName(db, source), blocked_from: e.blocked_from, blocked_to: e.blocked_to });
  }

  const now = nowIso();
  return {
    from, to,
    rooms: rooms.map((r) => ({
      id: r.id, code: r.code, name: r.name, capacity: r.capacity, max_parallel: r.max_parallel,
      parent_room_id: relations.find((x) => x.kind === 'part_of' && x.room_id === r.id)?.related_room_id ?? null,
      requires_room_id: relations.find((x) => x.kind === 'requires' && x.room_id === r.id)?.related_room_id ?? null,
      has_auto_confirm_rule: !!db.get(`SELECT 1 FROM approval_rules WHERE room_id = $r AND is_active = 1 AND (valid_from IS NULL OR valid_from <= $from) AND (valid_to IS NULL OR valid_to >= $to)`, { r: r.id, from: kyivDate(from), to: kyivDate(addMinutes(to, -1)) }),
      maintenance: r.status === 'maintenance' ? { from: r.maintenance_from, to: r.maintenance_to, note: r.maintenance_note } : null,
    })),
    events,
    blocked_via: via.filter((v) => v.blocked_from < to && v.blocked_to > from),
  };
}
