-- AcademyBooking: схема прототипної бази (SQLite).
-- Логічна модель і пояснення полів: docs/12-data-model.md. Дати-час — ISO 8601 в UTC ('...Z'), дати — 'YYYY-MM-DD'.
-- JSON-поля мають суфікс _json.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

-- ---------- Організації й люди ----------
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('internal','external','academy')),
  segment TEXT CHECK (segment IN ('key','other')),          -- для зовнішніх: ключовий клієнт чи інший
  is_active INTEGER NOT NULL DEFAULT 1,
  busy_visibility_override TEXT CHECK (busy_visibility_override IN ('titles','busy_only'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  position TEXT,
  company_id TEXT REFERENCES companies(id),
  service_type_codes_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  -- демо-стенд: persona — вигадана людина для входу без доступів; participant — справжній учасник стенду
  kind TEXT NOT NULL DEFAULT 'persona' CHECK (kind IN ('persona','participant','system')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  PRIMARY KEY (user_id, role)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  active_role TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('invite','guest','email_link','dev')),
  link_id TEXT,                        -- access_links.id, за яким увійшли: замінене посилання закриває й сесію
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS delegations (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  comment TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS approval_rules (
  id TEXT PRIMARY KEY,
  room_id TEXT REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  valid_from TEXT,
  valid_to TEXT,
  comment TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  CHECK ((room_id IS NULL) <> (user_id IS NULL))
);

CREATE TABLE IF NOT EXISTS access_links (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- invite: особисте посилання учасника стенду; provider: «Мої завдання» з листа виконавця
  purpose TEXT NOT NULL CHECK (purpose IN ('invite','provider')),
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  last_used_at TEXT
);

-- Контакти справжніх людей, які будь-коли вписували на стенді: гостю їх не показуємо, навіть якщо в заявці вже інші
CREATE TABLE IF NOT EXISTS private_contacts (
  value TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('name','contact'))
);

-- ---------- Аудиторії й обладнання ----------
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  floor INTEGER,
  area_m2 REAL,
  capacity INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'bookable' CHECK (kind IN ('bookable','office','common')),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','maintenance')),
  maintenance_from TEXT, maintenance_to TEXT, maintenance_note TEXT,
  max_parallel INTEGER NOT NULL DEFAULT 1,
  buffer_before_min INTEGER, buffer_after_min INTEGER,
  description TEXT,
  photos_json TEXT NOT NULL DEFAULT '[]',
  parent_note TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS room_relations (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  related_room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('part_of','requires','blocks','near')),
  note TEXT
);

CREATE TABLE IF NOT EXISTS room_layouts (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  layout_type TEXT NOT NULL,
  capacity INTEGER NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, layout_type)
);

CREATE TABLE IF NOT EXISTS equipment_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  is_critical INTEGER NOT NULL DEFAULT 0,
  is_portable INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS equipment_items (
  id TEXT PRIMARY KEY,
  type_id TEXT NOT NULL REFERENCES equipment_types(id),
  room_id TEXT REFERENCES rooms(id) ON DELETE SET NULL,
  inventory_no TEXT,
  status TEXT NOT NULL DEFAULT 'working' CHECK (status IN ('working','reported','repair','awaiting_parts','written_off')),
  status_note TEXT, status_until TEXT, status_changed_at TEXT, status_changed_by TEXT
);

CREATE TABLE IF NOT EXISTS issue_reports (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  equipment_item_id TEXT REFERENCES equipment_items(id) ON DELETE SET NULL,
  source TEXT NOT NULL CHECK (source IN ('display','admin','provider','customer')),
  comment TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','rejected','fixed')),
  created_at TEXT NOT NULL,
  resolved_by TEXT, resolved_at TEXT
);

-- ---------- Послуги (довідники) ----------
CREATE TABLE IF NOT EXISTS service_types (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  lead_working_days INTEGER NOT NULL,
  accept_sla_working_hours INTEGER NOT NULL DEFAULT 8,
  is_auto INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS service_items (
  id TEXT PRIMARY KEY,
  service_type_id TEXT NOT NULL REFERENCES service_types(id),
  name TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('per_person','per_hour','per_item','fixed')),
  default_quantity TEXT NOT NULL DEFAULT 'participants',
  min_lead_working_days INTEGER NOT NULL DEFAULT 0,
  change_until_working_days INTEGER NOT NULL DEFAULT 0,
  free_cancel_until_working_days INTEGER NOT NULL DEFAULT 0,
  room_codes_json TEXT,
  visible_to_customer INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  meal_kind TEXT CHECK (meal_kind IN ('coffee','lunch')),  -- кава-пауза чи обід: займає зону харчування на duration_min
  duration_min INTEGER,
  pack_label TEXT,                                          -- як рахується: «пачка 50 арк.», «набір 4 кольори»
  suggest_with_json TEXT                                    -- пропонувати разом з обладнанням: ["eq-flipchart"]
);

-- Зони харчування: де подають кава-паузи й обіди. Групи в одній зоні не перетинаються в часі.
CREATE TABLE IF NOT EXISTS catering_zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  floor INTEGER,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  room_id TEXT REFERENCES rooms(id),                        -- якщо зона — це зал (Дзен-сад)
  note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS cancellation_reasons (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS event_formats (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0
);

-- ---------- Бронювання ----------
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  event_kind TEXT NOT NULL CHECK (event_kind IN ('internal','external')),
  event_format TEXT NOT NULL,
  company_id TEXT NOT NULL REFERENCES companies(id),
  responsible_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  responsible_name TEXT NOT NULL,
  responsible_email TEXT,
  responsible_phone TEXT,
  participants INTEGER NOT NULL CHECK (participants > 0),
  status TEXT NOT NULL CHECK (status IN ('draft','pending','tentative','confirmed','completed','rejected','cancelled')),
  hold_until TEXT,
  hold_extensions INTEGER NOT NULL DEFAULT 0,
  respond_by TEXT,
  respond_overdue_notified INTEGER NOT NULL DEFAULT 0,
  needs_review INTEGER NOT NULL DEFAULT 0,
  room_keep INTEGER NOT NULL DEFAULT 0,      -- замовник просить зберегти саме цей зал; інакше адміністратор може перенести
  layout_type TEXT,
  layout_note TEXT,
  equipment_json TEXT NOT NULL DEFAULT '[]',       -- [{equipment_type_id, quantity}]
  items_json TEXT NOT NULL DEFAULT '[]',           -- [{service_item_id, quantity, serve_at, note}]
  dietary_notes TEXT,
  buffer_extension_min INTEGER, buffer_extension_reason TEXT, buffer_extension_approved INTEGER,
  after_hours INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,        -- росте з кожною зміною updated_at (тригер bookings_version у db.ts); за нею видно, що форма застаріла
  submitted_at TEXT,
  approved_by TEXT, approved_on_behalf_of TEXT, approved_at TEXT,
  approval_rule_id TEXT,
  warnings_acknowledged INTEGER NOT NULL DEFAULT 0,
  cancel_reason_id TEXT REFERENCES cancellation_reasons(id),
  cancel_comment TEXT, cancelled_by TEXT, cancelled_at TEXT,
  is_late_cancellation INTEGER NOT NULL DEFAULT 0,
  reject_reason TEXT, rejected_by TEXT, rejected_at TEXT,
  copied_from_id TEXT,
  series_id TEXT,                            -- повторюваний захід: спільний ключ усіх його заявок
  outcome_note TEXT, outcome_by TEXT, outcome_at TEXT,   -- хто й коли записав, як захід пройшов насправді (ТЗ 2.5.4); самі факти — у слотах
  question TEXT, question_by TEXT, question_at TEXT, -- питання адміністратора до заявки на погодженні
  answer TEXT, answered_at TEXT,             -- відповідь замовника; answered_at NULL — ще чекаємо
  ready_checked_at TEXT,                     -- напередодні перевірено, чи всі служби готові
  /* замовнику нагадали, що спливає строк змін послуг */ change_reminded_at TEXT,
  request_key TEXT                           -- ключ повтору від фронту: той самий запит удруге не заводить дубля
);
CREATE INDEX IF NOT EXISTS bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS bookings_company ON bookings(company_id);

CREATE TABLE IF NOT EXISTS booking_slots (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  room_id TEXT REFERENCES rooms(id),          -- NULL: зал призначить адміністратор
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  buffer_before_min INTEGER NOT NULL,
  buffer_after_min INTEGER NOT NULL,
  blocked_from TEXT NOT NULL,
  blocked_to TEXT NOT NULL,
  participants INTEGER,
  outcome TEXT CHECK (outcome IN ('held','not_held')),   -- факт після заходу: відбувся чи ні; NULL — ніхто не записав
  actual_start_at TEXT, actual_end_at TEXT,
  CHECK (end_at > start_at)
);
CREATE INDEX IF NOT EXISTS slots_start ON booking_slots(start_at);
CREATE INDEX IF NOT EXISTS slots_room_time ON booking_slots(room_id, blocked_from, blocked_to);
CREATE INDEX IF NOT EXISTS slots_booking ON booking_slots(booking_id);

CREATE TABLE IF NOT EXISTS change_requests (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  changes_json TEXT NOT NULL,
  base_slots_json TEXT,                -- дні й зали заявки на мить запиту: чи не перенесли її відтоді
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by TEXT, decided_at TEXT, decision_note TEXT
);

-- Постачальники послуг (поки — кейтерингу): замовлення можна надіслати їм листом напряму [П-44]
CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  service_code TEXT NOT NULL,          -- service_types.code, напр. catering
  name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  note TEXT,                           -- що вміють, мінімальне замовлення, за скільки замовляти
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS service_requests (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  service_type_id TEXT NOT NULL REFERENCES service_types(id),
  status TEXT NOT NULL CHECK (status IN ('planned','sent','accepted','problem','done','cancelled')),
  items_json TEXT NOT NULL DEFAULT '[]',
  scheduled_send_at TEXT NOT NULL,
  change_deadline TEXT,
  accept_due_at TEXT,
  escalated_at TEXT,
  done_escalated_at TEXT,                                   -- захід минув, а запит не закрито: про це вже нагадали
  sent_at TEXT, accepted_at TEXT, done_at TEXT, cancelled_at TEXT,
  changed_since_sent INTEGER NOT NULL DEFAULT 0,
  changes_json TEXT NOT NULL DEFAULT '[]',
  is_urgent INTEGER NOT NULL DEFAULT 0,
  is_manual INTEGER NOT NULL DEFAULT 0,
  assignee_id TEXT,
  provider_comment TEXT,
  payload_json TEXT,
  channel TEXT CHECK (channel IN ('service','supplier')),   -- як замовлено: через Д.Сервіс (служба виконує) чи листом напряму постачальнику
  supplier_id TEXT REFERENCES suppliers(id),
  ordered_at TEXT,                                          -- коли лист-замовлення пішов постачальнику
  cancelled_by_hand INTEGER NOT NULL DEFAULT 0,             -- адміністратор скасував сам: не створювати знову, доки потреба та сама
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sr_booking ON service_requests(booking_id);
CREATE INDEX IF NOT EXISTS sr_status ON service_requests(status, scheduled_send_at);

-- ---------- Налаштування, журнали, сповіщення ----------
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS work_calendar (
  date TEXT PRIMARY KEY, is_working INTEGER NOT NULL, name TEXT
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_id TEXT,
  on_behalf_of TEXT,
  via TEXT NOT NULL DEFAULT 'ui',
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL,
  old_json TEXT,
  new_json TEXT
);
CREATE INDEX IF NOT EXISTS audit_entity ON audit(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS booking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  actor_id TEXT,
  actor_company_id TEXT,
  on_behalf_of TEXT,
  kind TEXT NOT NULL,
  approval_rule_id TEXT,
  hours_before_start REAL,
  is_late INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT
);
CREATE INDEX IF NOT EXISTS events_booking ON booking_events(booking_id);
CREATE INDEX IF NOT EXISTS events_at ON booking_events(at);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  to_email TEXT,
  template TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  body_html TEXT,
  link_path TEXT,
  link_kind TEXT NOT NULL DEFAULT 'app' CHECK (link_kind IN ('app','invite','provider')),
  button_label TEXT,
  entity_type TEXT, entity_id TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT,
  -- пошта: none — лише стрічка і «Скринька демо»; queued/sent/failed — справжній лист
  mail_status TEXT NOT NULL DEFAULT 'none' CHECK (mail_status IN ('none','queued','sent','failed')),
  mail_attempts INTEGER NOT NULL DEFAULT 0,
  mail_next_at TEXT,
  mail_sent_at TEXT,
  mail_error TEXT
);
CREATE INDEX IF NOT EXISTS notif_user ON notifications(user_id, created_at);
CREATE INDEX IF NOT EXISTS notif_mail ON notifications(mail_status, mail_next_at);
