// Налаштування системи (ключ — значення). Значення за замовчуванням — з docs/12-data-model.md, розділ 5.
import { json, parse, type Db } from '../db/db.ts';

export const DEFAULT_SETTINGS = {
  buffer_before_default_min: 30,
  buffer_after_default_min: 30,
  working_hours_from: '08:00', // межі звичайного часу заходів [П-14]
  working_hours_to: '20:00',
  utilization_norm_hours: 9, // норма для % завантаження: 9 год у кожен робочий день (умовно 09:00–18:00); заброньовані години — усі, і ранні, і вечірні
  meal_gap_min: 15, // розрив між кава-паузами / обідами різних груп в одній зоні
  turnover_warn_min: 120, // [П-43] менший розрив між заходами в залі — «щільна зміна»
  office_hours_from: 9, // для строків у робочих годинах (відповідь адміна, прийняття службою)
  office_hours_to: 17,
  admin_response_working_hours: 8, // [П-30]
  hold_default_working_days: 5, // [П-10]
  hold_extension_working_days: 3, // [П-31]
  hold_reminder_days_before: 1,
  late_cancellation_working_days: 2, // [П-22]
  pending_holds_slot: true, // [П-9]
  busy_visibility: 'busy_only' as 'busy_only' | 'titles', // [П-33]
  provider_link_days: 30, // [П-38]
  reliability_attention_late_per_quarter: 3, // [П-40]
  reliability_attention_cancel_share: 0.3,
  interception_working_days: 2, // [П-39]
  accept_before_event_hours: 24, // [П-47] відповідь служби чи постачальника потрібна не пізніше ніж за стільки годин до початку
  done_reminder_hours: 3, // [П-47] через скільки годин після заходу нагадати про незакритий запит
  ready_check_hours: 20, // [П-55] за скільки годин до початку перевірити, чи всі служби прийняли запити
  auto_approve_with_warnings: false, // [П-48] «без погодження» не діє, коли є застереження (вечір, вихідний, місткість…)
  placement_consent_required: true, // [П-49] погоджений захід «Розміщення дня» переносить лише з позначкою «замовник згоден»
  keep_notifications_days: 365, // [П-52] строки зберігання; 0 — не видаляти
  keep_audit_days: 1095,
  keep_personal_days: 1095,
};
export type Settings = typeof DEFAULT_SETTINGS;
export type SettingKey = keyof Settings;

export function getSettings(db: Db): Settings {
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of db.all<{ key: string; value_json: string }>('SELECT key, value_json FROM settings'))
    if (Object.hasOwn(s, r.key)) {
      const v = parse<unknown>(r.value_json, null);
      if (typeof v === typeof s[r.key]) s[r.key] = v; // значення не того типу зупинило б фонові правила: беремо типове
    }
  return s as Settings;
}

export function setSetting(db: Db, key: SettingKey, value: unknown) {
  db.run('INSERT INTO settings(key, value_json) VALUES ($k, $v) ON CONFLICT(key) DO UPDATE SET value_json = $v', {
    k: key,
    v: json(value),
  });
}
