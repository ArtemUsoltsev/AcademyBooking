// Аудит (хто що змінив, ТЗ 2.5.3) і журнал подій бронювань для статистики (docs/11-lifecycle.md, розділ 10).
import { json, type Db } from '../db/db.ts';
import type { Actor } from './access.ts';
import { hoursBetween, nowIso } from './time.ts';

export function audit(
  db: Db,
  actor: Actor,
  e: { category: string; action: string; entityType: string; entityId?: string | null; summary: string; old?: unknown; new?: unknown; at?: string },
) {
  db.insert('audit', {
    at: e.at ?? nowIso(),
    actor_id: actor.userId === 'system' ? null : actor.userId,
    on_behalf_of: actor.onBehalfOf,
    via: actor.via,
    category: e.category,
    action: e.action,
    entity_type: e.entityType,
    entity_id: e.entityId ?? null,
    summary: e.summary,
    old_json: e.old === undefined ? null : json(e.old),
    new_json: e.new === undefined ? null : json(e.new),
  });
}

export type EventKind =
  | 'created' | 'submitted' | 'approved' | 'auto_approved' | 'held' | 'hold_extended' | 'rejected'
  | 'changed' | 'moved' | 'cancelled' | 'completed' | 'change_requested' | 'outcome' | 'question' | 'answered' | 'reopened' | 'responsible_changed';

export function bookingEvent(
  db: Db,
  actor: Actor,
  bookingId: string,
  kind: EventKind,
  opts: { at?: string; firstStart?: string; approvalRuleId?: string | null; isLate?: boolean; payload?: unknown } = {},
) {
  const at = opts.at ?? nowIso();
  db.insert('booking_events', {
    booking_id: bookingId,
    at,
    actor_id: actor.userId === 'system' ? null : actor.userId,
    actor_company_id: actor.companyId,
    on_behalf_of: actor.onBehalfOf,
    kind,
    approval_rule_id: opts.approvalRuleId ?? null,
    hours_before_start: opts.firstStart ? Math.round(hoursBetween(at, opts.firstStart) * 10) / 10 : null,
    is_late: opts.isLate ?? false,
    payload_json: opts.payload === undefined ? null : json(opts.payload),
  });
}
