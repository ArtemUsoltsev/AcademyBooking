# Модель даних v0

> **Джерело правди про поля — `api/openapi.yaml` (0.8.0).** Цей документ пояснює задум етапу 1 і назви сутностей. Де вони розходяться, правий контракт:
> - окремих сутностей `Contact`, `BookingEquipment`, `BookingStationery`, `CateringOrder` немає: контакт, техніка, канцтовари й харчування — поля заявки (`BookingInput`), зокрема харчування — рядки «позиція + день і час + кількість + зона»;
> - розстановка й техніка — одні на заявку, не на день;
> - зал у слоті може бути порожнім («підбере адміністратор»); назва заходу — до 200 знаків;
> - дозволи й ролі — фіксований перелік `x-roles`; ролі людини змінює адміністратор;
> - є те, чого тут немає: `version`, `request_key`, `series_id`, факт заходу (`outcome`, `actual_start_at`, `actual_end_at`), постачальники, зони харчування, робочий календар, формати заходів;
> - IP у журналі прототип не пише, для продукту це вимога ТЗ.

Етап 1, версія 0 (2026-12-21), на припущеннях `[П-N]` (`13-assumptions.md`). Це **логічна** модель: що бекенд має зберігати. В IT Enterprise кожна сутність стане таблицею або документом, статуси — бізнес-процесом. Назви полів англійською — вони ж підуть у контракт API.

Позначки: **обов.** — обов'язкове; ⟶ — посилання на іншу сутність.

## Схема зв'язків

```
Company 1─* User *─* Role *─* Permission
Company 1─* Booking *─1 User (created_by)
Booking 1─* BookingSlot *─1 Room
Room 1─* RoomRelation *─1 Room (part_of: 218.1 → 218; requires: Тераса → Дзен-сад; blocks; near)
Room 1─* RoomLayout
Room 1─* IssueReport *─0..1 EquipmentItem
Room 1─* EquipmentItem *─1 EquipmentType
Booking 1─* BookingEquipment *─1 EquipmentType
Booking 1─* BookingStationery *─1 StationeryItem
Booking 1─0..1 CateringOrder
ServiceType 1─* ServiceItem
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
| kind | `internal` / `external` / `academy`, обов. | 10 бізнесів групи — internal, Академія — academy (у статистиці теж окремий бізнес) |
| short_name | текст | Для календаря |
| color_hint | — | Не потрібен: колір у календарі несе статус, не компанія |
| is_active | так/ні | |
| busy_visibility_override | `titles` / `busy_only` / порожньо | Виняток із глобального режиму видимості для HR цієї компанії [П-33] |

### User — користувач
| Поле | Тип | Примітка |
|---|---|---|
| id | ID | У продукті — ID з AD / Microsoft 365 |
| full_name, email, phone | текст | email обов. |
| company_id | ⟶ Company | Для customer обов.; визначає «свій бізнес» |
| roles | ⟶ Role[] | |
| service_type_ids | ⟶ ServiceType[] | Для provider: які служби |
| is_active | так/ні | Не видаляємо, деактивуємо |

### Delegation — заступник адміністратора [П-37]
| Поле | Тип | Примітка |
|---|---|---|
| id | ID | |
| from_user_id | ⟶ User | Адмін |
| to_user_id | ⟶ User | Заступник |
| valid_from, valid_to | дата-час, обов. | |
| comment | текст | «Відпустка» |
| revoked_at | дата-час | Якщо адмін зняв раніше |

### ApprovalRule — правило «без погодження»
| Поле | Тип | Примітка |
|---|---|---|
| id | ID | |
| room_id | ⟶ Room | Порожньо — правило для людини |
| user_id | ⟶ User | Порожньо — правило для залу |
| valid_from, valid_to | дата | Порожньо — безстроково |
| comment | текст | Чому |
| created_by, created_at, is_active | | |

Рівно одне з `room_id` і `user_id` заповнене. Заявка проходить без погодження, якщо для кожного її слоту діє хоч одне правило [П-36].

### ProviderAccessLink — посилання виконавця з листа [П-38]
| Поле | Тип | Примітка |
|---|---|---|
| id | ID | |
| user_id | ⟶ User | Виконавець |
| token_hash | текст | Зберігаємо хеш, не сам токен |
| expires_at | дата-час | +30 днів, оновлюється з кожним листом |
| revoked_at, last_used_at | дата-час | |

### Session — вхід
| Поле | Тип | Примітка |
|---|---|---|
| token_hash | текст | Зберігаємо хеш, не сам токен |
| user_id | ⟶ User | |
| active_role | код | Для входу з листа — завжди `provider` |
| via | код | `invite`, `email_link`, `guest`, `dev` |
| link_id | ⟶ посилання | За яким увійшли: вхід не живе довше за нього |
| created_at, expires_at, last_seen_at | дата-час | Гостьовий вхід без діла тиждень прибирається |

### PrivateContact — лише для демо-стенду
Імена й контакти справжніх людей, які колись вписали в заявку (`value`, `kind`: ім'я чи контакт). За цим переліком стенд ховає їх від гостей у журналі й старих листах. У продукті не потрібна: там немає гостьового входу.

### Role, Permission
Роль — назва + набір дозволів. Дозволи — фіксований список кодів: `booking.view.all`, `booking.view.own_company`, `booking.create.any`, `booking.create.own_company`, `booking.approve`, `booking.tentative`, `booking.cancel.any`, `booking.cancel.own_company`, `booking.change_request`, `booking.auto_confirm_always`, `service.view.all`, `service.view.own_type`, `service.update.own_type`, `service.manage`, `equipment.update_status`, `rooms.manage`, `settings.manage`, `users.manage`, `approval_rules.manage`, `delegation.manage`, `reports.view`, `reports.export`, `audit.view`. Чужі заходи («назва» або «зайнято») — не дозвіл, а налаштування видимості [П-33]. Ролі прототипу: `admin`, `admin_deputy`, `academy_staff`, `customer`, `provider`, `viewer`.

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
| max_parallel | число, за замовч. 1 | Дзен-сад — 3 |
| buffer_before_min, buffer_after_min | число або порожньо | Порожньо = глобальне значення |
| description | текст | |
| photos | URL[] | Відео — URL, якщо буде |
| floor_plan_pin | {floor, x%, y%} | Пін на плані поверху |
| sort_order | число | |

### RoomRelation — зв'язок між залами
Окремий довідник замість полів у Room (так зроблено в 25Live; у Skedda — «space sharing»). Нові випадки (ще один розділюваний зал, зал, що «закриває» сусідній через шум) додаються без зміни схеми.

| Поле | Тип | Примітка |
|---|---|---|
| id | ID | |
| room_id | ⟶ Room, обов. | Від кого зв'язок |
| related_room_id | ⟶ Room, обов. | До кого |
| kind | `part_of` / `requires` / `blocks` / `near`, обов. | Див. нижче |
| note | текст | Пояснення для адміна |

| kind | Приклад | Правило |
|---|---|---|
| `part_of` | 218.1 → 218 | Взаємне блокування: зайнята частина блокує цілий зал, цілий — усі частини; частини між собою незалежні |
| `requires` | Тераса → Дзен-сад | Перший бронюється лише разом з другим (у тому самому бронюванні, на той самий час) |
| `blocks` | Зал A → Зал B | Однобічне: бронювання A робить B недоступним (наприклад, спільна перегородка або шум) |
| `near` | Excellence → Openness | Без правил, лише для підказок альтернатив |

Блокування через зв'язок діє на **заблокований інтервал**, тобто разом з буфером (як у Skedda).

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
| status | `working` / `reported` / `repair` / `awaiting_parts` / `written_off` | ТЗ 2.2.3; `reported` — повідомили про несправність, ще не перевірено [П-32] |
| status_note, status_changed_at, status_changed_by | | |

### IssueReport — повідомлення про несправність
| Поле | Тип | Примітка |
|---|---|---|
| id, room_id ⟶ Room | | |
| equipment_item_id | ⟶ EquipmentItem або порожньо | Порожньо = «інше» (світло, клімат, меблі) |
| source | `display` / `admin` / `provider` / `customer` | З табло — без входу |
| comment, photo | | |
| status | `new` / `confirmed` / `rejected` / `fixed` | Адмін або ІТ перевіряє |
| created_at, resolved_by, resolved_at | | |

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
| hold_extensions | число | Скільки разів продовжено резерв |
| respond_by | дата-час | Для `pending`: submitted_at + `admin_response_working_hours`; HR бачить «відповімо до …» |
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
| request_key | рядок? | Ключ повтору від фронту: той самий запит тієї самої людини вдруге повертає вже створену чернетку, а не заводить дубль |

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

Обладнання не обрано — у підсумку заявки це сказано словами («не потрібна»); окремої позначки у формі немає.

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
| lead_working_days | число | За скільки робочих днів відправляти (за замовчуванням для позицій) |
| accept_sla_working_hours | число | За скільки робочих годин служба має прийняти запит, інакше ескалація [П-29] |
| recipients | email[] / користувачі / черга helpdesk | |
| channel | `email` / `helpdesk` / `in_app` | |
| is_auto | так/ні | Позаробочий персонал — лише вручну |

### ServiceItem — позиція послуги (налаштування)
Строки задаються для кожної позиції, а не лише для служби (як в Eptura): кава-брейк можна за 2 дні, обід — за 5.

| Поле | Тип | Примітка |
|---|---|---|
| id, service_type_id ⟶ ServiceType, name | | «Кава-брейк стандарт», «Обід бізнес», «Проєктор», «Розстановка «клас»», «Бейджі» |
| unit | `per_person` / `per_hour` / `per_item` / `fixed` | Одиниця (Peerspace) |
| default_quantity | `participants` / число | За замовчуванням = кількість учасників (Eptura) |
| min_lead_working_days | число | Пізніше — попередження «пізно замовляти» |
| change_until_working_days, change_until_time | число, час | До погодження HR змінює позиції сам, після — запитом на зміну; після «змінити до» адміністратор бачить, що запит уже пізній [П-28] |
| free_cancel_until_working_days | число | Пізніше — скасування позиції рахується пізнім |
| min_quantity, max_quantity | число | |
| available_rooms | ⟶ Room[] або всі | Наприклад, обід лише в Дзен-саду |
| visible_to_customer | так/ні | Частину бачить лише адмін |
| is_default | так/ні | Одразу додано у форму |

### ServiceRequest — запит на послугу
| Поле | Тип | Примітка |
|---|---|---|
| id, booking_id, service_type_id | | |
| status | `planned` / `sent` / `accepted` / `problem` / `done` / `cancelled` | |
| items | список: ⟶ ServiceItem, кількість, час подачі, примітка | Рядки замовлення |
| scheduled_send_at | дата-час | Обчислюється з дати заходу і lead_working_days |
| change_deadline | дата-час | Найраніше «змінити до» серед позицій; показується в майстрі й картці |
| accept_due_at, escalated_at | дата-час | Строк прийняття службою; коли спрацювала ескалація |
| sent_at, sent_to, sent_via | | Запис про відправку (ТЗ 2.4.3) |
| payload | структура | Знімок даних, які пішли службі |
| changed_since_sent | так/ні + список змін | |
| is_urgent | так/ні | Підтверджено пізніше за дату відправки |
| assignee_id | ⟶ User | Хто в службі взяв |
| provider_comment | текст | Для `problem` |
| created_by | User або «система» | Вручну чи автоматично |

## 5. Налаштування, календар, журнали

### Settings (ключ — значення, кожна зміна в аудит)
`buffer_before_default_min` = 30, `buffer_after_default_min` = 30, `hold_default_working_days` = 5 [П-10], `hold_reminder_days_before` = 1, `late_cancellation_working_days` = 2 [П-22], `working_hours` = 08:00–20:00 [П-14], `busy_visibility` = `busy_only` (або `titles`) [П-33], `pending_holds_slot` = так [П-9], `admin_response_working_hours` = 8, тобто 1 робочий день [П-30], `hold_extension_working_days` = 3 [П-31], шаблони сповіщень.

### WorkCalendarDay
Дата, `is_working`, назва свята. Для обчислення робочих днів.

### AuditEntry
id, at, actor_id (або `system`), on_behalf_of (для заступника), via (`ui` / `email_link` / `display` / `system`), ip, category, action, entity_type, entity_id, old_values, new_values. Лише додавання, без змін і видалення.

### BookingEvent — подія для статистики
id, booking_id, slot_id, at, actor_id, actor_company_id, kind (`created`, `submitted`, `approved`, `auto_approved`, `held`, `hold_extended`, `rejected`, `changed`, `moved`, `cancelled`, `completed`), approval_rule_id, hours_before_start, is_late, payload. Окремо від аудиту, бо звітам потрібні стабільні поля, а не різниця старих і нових значень. Звіти й вивантаження будуються з цієї таблиці (розділ 10 `11-lifecycle.md`).

### Notification
id, to_user / to_email, channel, template, payload, status (`queued` / `sent` / `failed`), sent_at, read_at (для стрічки в інтерфейсі).

## 6. Що з цього обчислюється, а не зберігається

- Доступність залу на інтервал (з урахуванням зв'язків RoomRelation, ліміту паралельних, обслуговування, буферів, стану обладнання).
- Завантаженість залу за період = сума заброньованих годин (усіх, і поза 09–18) / (норма 9 год × робочі дні періоду) (для звіту ТЗ 2.5.1). Розбивка за бізнесами: 10 бізнесів групи (Академія — окремим рядком) і «Зовнішні клієнти» одним рядком.
- Статистика скасувань за компанією і людиною, пізні скасування (ТЗ 2.5.2).
- Надійність замовника: частка скасувань, пізніх скасувань, перенесень за період [П-40].
- Перехоплення: слот, звільнений скасуванням і зайнятий іншим замовником протягом 2 робочих днів [П-39].
- Чинні правила «без погодження» і делегування на дату.
- Потік для табло: поточний і наступні заходи по залу (ТЗ 5.3).

## 7. Демо-дані для прототипу

- 10 аудиторій з `data/halls.json` + секції 218.1–218.3 у Big idea [П-15] (`part_of`); Тераса `requires` Дзен-сад; Дзен-сад `max_parallel` = 3; кілька `near` для підказок.
- Позиції послуг з різними строками (кава-брейк, обід, фуршет, проєктор, мікрофони, розстановки, канцелярія) — щоб на демо було видно «змінити до …» і «пізно замовляти».
- 1–2 повідомлення про несправність з табло.
- 2 робочі кабінети (для перевірки, що їх не видно в календарі).
- Компанії: 10 бізнесів групи (короткі назви: Енерго, Мережі, Нафтогаз, ВДЕ, КЦ, Трейдинг, Сервіс, Модус X, Академія, Solutions; повні — у `server/src/demo/reference.ts`) і 3 вигадані зовнішні клієнти. Секції 218.1–218.3 поки з фото всієї Big Idea.
- Користувачі: 1 адмін і 1 заступник (з делегуванням на поточний тиждень), 3 фахівці Академії, по 1–2 HR на кілька бізнесів, по 1 виконавцю на службу, 1 керівник.
- Правила «без погодження»: Professionalism і Openness безстроково; Coworking на літо; одна HR на місяць.
- Історія за 6 місяців для дешборду: кількасот подій, зокрема кілька людей з частими й пізніми скасуваннями.
- Обладнання: по 3–6 одиниць на зал, 2 у статусі «в ремонті».
- Бронювання: історія за 6 місяців, докладно — попередній місяць (проведені, скасовані зокрема пізно, автопідтверджені, дії заступника, запити службам з результатами — для дешборду і Excel), поточний місяць у всіх статусах з конфліктним випадком, наступні 2–3 тижні. Генерує скрипт з фіксованим зерном, дати відносно дня запуску (`docs/30-demo-stand.md`, п. 8.6).

## Додано 2026-12-21 (вечір)

| Сутність / поле | Що | Припущення |
|---|---|---|
| `CateringZone` (id, name, floor, capacity, room_id) | Зони харчування: кафетерій 2 поверх (20), Дзен-сад (80) | П-41 |
| `ServiceItem.meal_kind`, `duration_min`, `pack_label`, `suggest_with` | Кава-пауза / обід і їх тривалість; упаковка канцтоварів; «до фліпчарту — аркуші й маркери» | П-41 |
| `Booking.items[].zone_id`, `serve_at` | Зона й час подачі кожної кава-паузи чи обіду | П-41 |
| `Company.segment` (key / other) | Зовнішні клієнти: ключові (окремо у звітах) та інші | П-42 |
| `BookingSlot.room_id` може бути порожнім | «Зал підбере адміністратор»; погодити можна лише з залом | П-46 |
| `Booking.room_keep` | Бажано зберегти саме цей зал | П-46 |
| `Room` Unity 1, Unity 2 (part_of Unity) | Половини Unity по 55 осіб | П-45 |
| `Supplier` (service_code, name, contact_name, email, phone, note, is_active) | Постачальники послуг, поки кейтерингу | П-44 |
| `ServiceRequest.channel` (service / supplier), `supplier_id`, `ordered_at` | Як замовлено: Д.Сервіс чи лист постачальнику | П-44 |
| Налаштування `turnover_warn_min` (120), `meal_gap_min` (15), `utilization_norm_hours` (9) | Щільна зміна, розрив між групами в зоні харчування, норма завантаження | П-43, П-41 |
