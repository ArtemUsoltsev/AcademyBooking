// Ролі й дозволи. Права перевіряються за кодом дозволу, а не за назвою ролі (docs/10-roles-journeys.md).
import { parse, type Db } from '../db/db.ts';
import { nowIso } from './time.ts';
import { ApiError } from './errors.ts';

export const PERMISSIONS = [
  'booking.view.all', // усі заходи з деталями
  'booking.view.own_company', // свої й свого бізнесу; чужі — за режимом видимості
  'booking.create.any', // для будь-якої компанії, зокрема зовнішньої
  'booking.create.own_company',
  'booking.approve', // погодити, відхилити, змінити напряму
  'booking.tentative', // поставити й продовжити резерв
  'booking.cancel.any',
  'booking.cancel.own_company',
  'booking.change_request',
  'booking.auto_confirm_always', // завжди без погодження (адмін і заступник)
  'service.view.all',
  'service.view.own_type',
  'service.update.own_type',
  'service.manage', // створити, надіслати, скасувати запит вручну
  'equipment.update_status',
  'rooms.manage',
  'settings.manage',
  'users.manage',
  'approval_rules.manage',
  'delegation.manage',
  'reports.view',
  'reports.export',
  'audit.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ['admin', 'admin_deputy', 'academy_staff', 'customer', 'provider', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Адміністратор',
  admin_deputy: 'Заступник адміністратора',
  academy_staff: 'Фахівець Академії',
  customer: 'HR бізнесу',
  provider: 'Виконавець служби',
  viewer: 'Керівник (перегляд і звіти)',
};

const ADMIN_WORK: Permission[] = [
  'booking.view.all', 'booking.create.any', 'booking.approve', 'booking.tentative', 'booking.cancel.any',
  'booking.auto_confirm_always', 'service.view.all', 'service.manage', 'equipment.update_status', 'rooms.manage',
  'reports.view', 'reports.export', 'audit.view',
];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  admin: [...PERMISSIONS],
  // Права заступника діють лише під час чинного делегування; поза ним — як у фахівця Академії [П-37]
  admin_deputy: ADMIN_WORK,
  academy_staff: ['booking.view.all', 'booking.create.own_company', 'booking.cancel.own_company', 'booking.change_request', 'service.view.all'],
  customer: ['booking.view.own_company', 'booking.create.own_company', 'booking.cancel.own_company', 'booking.change_request'],
  provider: ['service.view.own_type', 'service.update.own_type'],
  viewer: ['booking.view.all', 'service.view.all', 'reports.view', 'reports.export'],
};

export interface Actor {
  userId: string;
  name: string;
  email: string;
  role: Role;
  roles: Role[];
  companyId: string | null;
  companyKind: string | null;
  serviceTypeCodes: string[];
  perms: Set<Permission>;
  /** Якщо діє як заступник — id адміністратора, за чиїм дорученням. */
  onBehalfOf: string | null;
  delegationId: string | null;
  via: 'ui' | 'email_link' | 'display' | 'system';
  sessionVia?: string;
}

export function activeDelegation(db: Db, userId: string, at = nowIso()) {
  return db.get<{ id: string; from_user_id: string; valid_to: string }>(
    `SELECT id, from_user_id, valid_to FROM delegations
     WHERE to_user_id = $u AND revoked_at IS NULL AND valid_from <= $at AND valid_to > $at
     ORDER BY valid_to DESC LIMIT 1`,
    { u: userId, at },
  );
}

export function buildActor(db: Db, userId: string, role: Role, via: Actor['via'] = 'ui'): Actor {
  const u = db.get(
    `SELECT u.*, c.kind AS company_kind FROM users u LEFT JOIN companies c ON c.id = u.company_id WHERE u.id = $id AND u.is_active = 1`,
    { id: userId },
  );
  if (!u) throw new ApiError(401, 'unauthorized', 'Користувача не знайдено або вимкнено');
  const roles = db.all<{ role: Role }>('SELECT role FROM user_roles WHERE user_id = $id', { id: userId }).map((r) => r.role);
  if (!roles.includes(role)) throw new ApiError(403, 'role_not_assigned', 'Цю роль вам не призначено');

  let perms: Permission[] = ROLE_PERMISSIONS[role];
  let onBehalfOf: string | null = null;
  let delegationId: string | null = null;
  if (role === 'admin_deputy') {
    const d = activeDelegation(db, userId);
    if (d) {
      onBehalfOf = d.from_user_id;
      delegationId = d.id;
    } else perms = ROLE_PERMISSIONS.academy_staff;
  }
  if (role === 'provider' && parse<string[]>(u.service_type_codes_json, []).includes('tech'))
    perms = [...perms, 'equipment.update_status']; // [П-7]

  return {
    userId: u.id,
    name: u.full_name,
    email: u.email,
    role,
    roles,
    companyId: u.company_id,
    companyKind: u.company_kind ?? null,
    serviceTypeCodes: parse<string[]>(u.service_type_codes_json, []),
    perms: new Set(perms),
    onBehalfOf,
    delegationId,
    via,
  };
}

export const can = (a: Actor, p: Permission) => a.perms.has(p);
export function need(a: Actor, ...anyOf: Permission[]) {
  if (!anyOf.some((p) => a.perms.has(p))) throw new ApiError(403, 'forbidden', 'Недостатньо прав для цієї дії');
}

export const SYSTEM_ACTOR: Actor = {
  userId: 'system', name: 'Система', email: '', role: 'admin', roles: ['admin'], companyId: null, companyKind: null,
  serviceTypeCodes: [], perms: new Set(PERMISSIONS), onBehalfOf: null, delegationId: null, via: 'system',
};
