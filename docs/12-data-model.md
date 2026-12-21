# Модель даних v0

Етап 1, версія 0 (2026-12-21), на припущеннях `[П-N]` (`13-assumptions.md`). Це **логічна** модель: що бекенд має зберігати. В IT Enterprise кожна сутність стане таблицею або документом, статуси — бізнес-процесом. Назви полів англійською — вони ж підуть у контракт API.

Позначки: **обов.** — обов'язкове; ⟶ — посилання на іншу сутність.

## Схема зв'язків

```
Company 1─* User *─* Role *─* Permission
Company 1─* Booking *─1 User (created_by)
Booking 1─* BookingSlot *─1 Room
Room 1─* Room (parent → sections: 218 → 218.1..3)
Room *─1 Room (requires: Тераса → Дзен-сад)
Room 1─* RoomLayout
Room 1─* EquipmentItem *─1 EquipmentType
Booking 1─* BookingEquipment *─1 EquipmentType
Booking 1─* BookingStationery *─1 StationeryItem
Booking 1─0..1 CateringOrder
Booking 1─* ServiceRequest *─1 ServiceType
Booking 1─* ChangeRequest
Booking *─0..1 CancellationReason
AuditEntry, Notification — посилаються на будь-що (entity_type + entity_id)
Settings, WorkCalendarDay — глобальні
```

## 1. Організації й люди

### Company — компанія-замовник
| Поле | Тип | Примітка |
|---|---|---|
| id | ID | |
| name | текст, обов. | «ДТЕК Енерго», «Д.Трейдинг»… |
| kind | `internal` / `external`, обов. | 10 бізнесів групи — internal |
| short_name | текст | Для календаря |
| color_hint | — | Не потрібен: колір у календарі несе статус, не компанія |
| is_active | так/ні | |

### User — користувач
| Поле | Тип | Примітка |
|---|---|---|
| id | ID | У продукті — ID з AD / Microsoft 365 |
| full_name, email, phone | текст | email обов. |
| company_id | ⟶ Company | Для customer обов.; визначає «свій бізнес» |
| roles | ⟶ Role[] | |
| service_type_ids | ⟶ ServiceType[] | Для provider: які служби |
| is_active | так/ні | Не видаляємо, деактивуємо |

### Role, Permission
Роль — назва + набір дозволів. Дозволи — фіксований список кодів, наприклад: `booking.view.all`, `booking.view.own_company`, `booking.view.busy_only`, `booking.create.any`, `booking.create.own_company`, `booking.approve`, `booking.tentative`, `booking.cancel.any`, `booking.cancel.own_company`, `booking.change_request`, `service.view.all`, `service.update.own_type`, `room.manage`, `equipment.update_status`, `settings.manage`, `users.manage`, `reports.view`, `audit.view`.

### Contact — контакт зовнішнього клієнта [П-24]
| Поле | Тип |
|---|---|
| id, company_id ⟶ Company | |
| full_name, email, phone, position | текст |

## 2. Аудиторії й обладнання

### Room — аудиторія / простір
| Поле | Тип | Примітка |
|---|---|---|
| id | ID | |
| code | текст, обов. | «218», «218.1», «Excellence» |
| name | текст, обов. | «Ексселенс» |
| floor | число | 1, 2 |
| area_m2 | число | |
| capacity | число, обов. | Максимум людей |
| kind | `bookable` / `office` / `common` | `office` — робочий кабінет, у календарі не показується (ТЗ 2.2.2) |
| status | `available` / `maintenance` | `maintenance` — тимчасово не бронюється, з датами і причиною |
| maintenance_from, maintenance_to, maintenance_note | | |
| parent_id | ⟶ Room | Для секцій 218.1–218.3 |
| requires_room_id | ⟶ Room | Тераса → Дзен-сад |
| max_parallel | число, за замовч. 1 | Дзен-сад — 3 |
| buffer_before_min, buffer_after_min | число або порожньо | Порожньо = глобальне значення |
| description | текст | |
| photos | URL[] | Відео — URL, якщо буде |
| floor_plan_pin | {floor, x%, y%} | Пін на плані поверху |
| sort_order | число | |

### RoomLayout — розстановка меблів у залі
| Поле | Тип | Примітка |
|---|---|---|
| id, room_id ⟶ Room | | |
| layout_type | `theater` / `classroom` / `u_shape` / `islands` / `banquet` / `boardroom` / `cocktail` | Довідник, розширюваний |
| capacity | число | Місткість саме при цій розстановці |
| is_default | так/ні | Стандартна для залу: не потребує запиту на розстановку [П-19] |
| scheme_image | URL | Схема |

### EquipmentType — вид обладнання
| Поле | Тип | Примітка |
|---|---|---|
| id, name | | «Проєктор», «Радіомікрофон», «Фліпчарт», «Ноутбук», «ВКЗ» |
| category | `av` / `it` / `furniture` / `other` | |
| is_critical | так/ні | Зламане критичне → попередження при бронюванні |
| is_portable | так/ні | Переносне (з загального запасу) чи закріплене за залом |

### EquipmentItem — конкретна одиниця
| Поле | Тип | Примітка |
|---|---|---|
| id, type_id ⟶ EquipmentType | | |
| room_id | ⟶ Room або порожньо | Порожньо = загальний запас |
| inventory_no | текст | |
| status | `working` / `repair` / `awaiting_parts` / `written_off` | ТЗ 2.2.3 |
| status_note, status_changed_at, status_changed_by | | |

## 3. Бронювання

### Booking — захід (одне бронювання = один захід)
| Поле | Тип | Примітка |
|---|---|---|
| id | ID | |
| number | текст | Людський номер «AB-2026-0142» |
| title | текст, обов., ≤255 | Назва заходу |
| event_kind | `internal` / `external`, обов. | Тип заходу з ТЗ |
| event_format | ⟶ довідник | Тренінг, конференція, нарада, стратсесія, обід… [П-25] |
| company_id | ⟶ Company, обов. | |
| responsible | обов. | User (internal) або Contact (external): ім'я, email, телефон |
| participants | число, обов., > 0 | |
| status | див. `11-lifecycle.md` | |
| hold_until | дата-час | Для `tentative` |
| needs_review | так/ні | Резерв прострочено |
| layout_type | ⟶ RoomLayout.layout_type | Розстановка (рекомендоване) |
| layout_note | текст | Опис, якщо нестандартна |
| catering_required | так/ні, за замовч. ні | |
| stationery_note | текст | Додаткові матеріали понад список |
| buffer_extension_min, buffer_extension_reason, buffer_extension_approved | | Запит на довший буфер |
| after_hours | так/ні | Обчислюється |
| notes | текст | Для адміна і служб |
| created_by ⟶ User, created_at, updated_at | | |
| submitted_at, approved_by, approved_at | | |
| cancel_reason_id ⟶ CancellationReason, cancel_comment, cancelled_by, cancelled_at, is_late_cancellation | | ТЗ 2.1.4 |
| reject_reason | текст | |
| copied_from_id | ⟶ Booking | «Скопіювати з минулого заходу» |

### BookingSlot — коли і де
Один захід може мати кілька слотів: кілька днів або кілька приміщень (Дзен-сад + Тераса, зал для пленарки + секції).

| Поле | Тип | Примітка |
|---|---|---|
| id, booking_id ⟶ Booking | | |
| room_id | ⟶ Room, обов. | |
| start_at, end_at | дата-час, обов. | `end_at > start_at` |
| buffer_before_min, buffer_after_min | число | Фактичні, з урахуванням налаштувань і погодженого подовження; зберігаються, щоб зміна налаштувань не зсувала старі бронювання |
| blocked_from, blocked_to | дата-час | Обчислюються: start − buffer_before, end + buffer_after |
| participants | число | Якщо відрізняється від заходу (секції) |
| layout_type | | Якщо в різних залах різна розстановка |
| actual_start_at, actual_end_at | дата-час | ТЗ 2.5.4, вносить адмін |

### BookingEquipment — потрібне обладнання
| Поле | Тип |
|---|---|
| booking_id, slot_id (або порожньо = всі слоти) | |
| equipment_type_id ⟶ EquipmentType, quantity, note | |

Ознака «обладнання не потрібне» — явний вибір у формі, бо поле в ТЗ обов'язкове.

### StationeryItem і BookingStationery — канцелярія
Довідник позицій (блокноти, ручки, бейджі, стікери, маркери, папір для фліпчарту) + кількість у бронюванні + вільний текст у `Booking.stationery_note`. «Канцелярія не потрібна» — явний вибір.

### CateringOrder — кейтеринг
| Поле | Тип | Примітка |
|---|---|---|
| booking_id | ⟶ Booking | |
| items | список: формат (`coffee_break` / `lunch` / `buffet` / `dinner` / `water`), дата-час подачі, кількість осіб, місце (зал / Дзен-сад) | Кілька кава-брейків на день |
| dietary_notes | текст | Вегетаріанське, без глютену… [П-26] |
| contact | | За замовч. відповідальна особа |

### ChangeRequest — запит на зміну від замовника
| Поле | Тип |
|---|---|
| id, booking_id, requested_by, requested_at | |
| changes | структура «поле: було → стане» |
| reason | текст |
| status | `pending` / `approved` / `rejected`; decided_by, decided_at, decision_note |

### CancellationReason — довідник причин
id, name, is_active.

## 4. Послуги

### ServiceType — вид послуги (налаштування)
| Поле | Тип | Примітка |
|---|---|---|
| id, code, name | | `tech`, `furniture`, `catering`, `stationery`, `cleaning`, `security`, `after_hours` |
| trigger | опис правила | Див. `11-lifecycle.md` розділ 6 |
| lead_working_days | число | За скільки робочих днів відправляти |
| recipients | email[] / користувачі / черга helpdesk | |
| channel | `email` / `helpdesk` / `in_app` | |
| is_auto | так/ні | Позаробочий персонал — лише вручну |

### ServiceRequest — запит на послугу
| Поле | Тип | Примітка |
|---|---|---|
| id, booking_id, service_type_id | | |
| status | `planned` / `sent` / `accepted` / `problem` / `done` / `cancelled` | |
| scheduled_send_at | дата-час | Обчислюється з дати заходу і lead_working_days |
| sent_at, sent_to, sent_via | | Запис про відправку (ТЗ 2.4.3) |
| payload | структура | Знімок даних, які пішли службі |
| changed_since_sent | так/ні + список змін | |
| is_urgent | так/ні | Підтверджено пізніше за дату відправки |
| assignee_id | ⟶ User | Хто в службі взяв |
| provider_comment | текст | Для `problem` |
| created_by | User або «система» | Вручну чи автоматично |

## 5. Налаштування, календар, журнали

### Settings (ключ — значення, кожна зміна в аудит)
`buffer_before_default_min` = 30, `buffer_after_default_min` = 30, `hold_default_working_days` = 5 [П-10], `hold_reminder_days_before` = 1, `late_cancellation_working_days` = 2 [П-22], `working_hours` = 08:00–20:00 [П-14], `customer_can_see_busy_titles` = ні [П-3], `pending_holds_slot` = так [П-9], шаблони сповіщень.

### WorkCalendarDay
Дата, `is_working`, назва свята. Для обчислення робочих днів.

### AuditEntry
id, at, actor_id (або `system`), ip, category, action, entity_type, entity_id, old_values, new_values. Лише додавання, без змін і видалення.

### Notification
id, to_user / to_email, channel, template, payload, status (`queued` / `sent` / `failed`), sent_at, read_at (для стрічки в інтерфейсі).

## 6. Що з цього обчислюється, а не зберігається

- Доступність залу на інтервал (з урахуванням батьківських/дочірніх, ліміту паралельних, обслуговування, буферів).
- Завантаженість залу за період = сума заброньованих годин / робочі години (для звіту ТЗ 2.5.1).
- Статистика скасувань за компанією (ТЗ 2.5.2).
- Потік для табло: поточний і наступні заходи по залу (ТЗ 5.3).

## 7. Демо-дані для прототипу

- 10 аудиторій з `data/halls.json` + секції 218.1–218.3 у Big idea [П-15]; Тераса пов'язана з Дзен-садом; Дзен-сад `max_parallel` = 3.
- 2 робочі кабінети (для перевірки, що їх не видно в календарі).
- Компанії: 10 внутрішніх бізнесів [П-27] і 3 зовнішні клієнти.
- Користувачі: 2 адміни, по 1–2 HR на кілька бізнесів, по 1 виконавцю на службу, 1 керівник.
- Обладнання: по 3–6 одиниць на зал, 2 у статусі «в ремонті».
- Бронювання на 3 тижні (минулий, поточний, наступний) у всіх статусах, зокрема конфліктний випадок для демо.
