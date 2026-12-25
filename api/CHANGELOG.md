# Зміни контракту API

Правила сумісності — у вступі `openapi.yaml`, розділ «Версії й сумісність». Нові записи — зверху.

## 0.9.0 — 2026-12-25
- Заявка: питання замовнику й відповідь (`askCustomer`, `answerQuestion`, `question`, `question_open`), відкликання погодження (`reopenBooking`), код `text_required`.
- Довідники: `listCancellationReasons`, `updateCancellationReasons`, `listCateringZones`, `createCateringZone`, `updateCateringZone`, `createRoom`, `createEquipment`; `RoomPatch` має `name` і `kind`.
- Правило `ready_check_hours`: служба, що не підтвердила готовність напередодні, отримує нагадування. `retryMail` — повторити лист, що не пішов.
- Обов'язкові поля позначено в усіх відповідях, які сервер справді завжди віддає; дати мають `format`.
- `ALTERNATIVES` приходить і до `EQUIPMENT_ISSUE`; у звіті `interceptions.kind` — `responsible_changed`.
- На відкритому стенді людей і ролі гість не змінює: 403.
- Приклади запитів у ключових операціях. Перевірка бекенду — `api/conformance/check.mjs`, порівняння версій — `api/conformance/diff.mjs`.

## 0.8.0 — 2026-12-25
- Вступ доповнено: часткові зміни, порядок у переліках, стани, правила за часом, вхід у продукті, адреси екранів, сумісність.
- Таблиці переходів `BookingStatus.x-transitions` і `ServiceRequestStatus.x-transitions`, перелік `x-timed-rules`.
- `Violation.code` — закритий перелік; `Me.via` має значення `sso`.
- Нові коди: `bad_contact` (контакт відповідальної особи з помилкою), `cross_site` (зміну надіслала сторінка іншого сайту).
- `createCompany` — дозвіл `booking.create.any` замість `settings.manage`; заступник має `rooms.manage`.
- Коди довідників: `unknown_equipment`, `unknown_zone`, `unknown_layout`; `unknown_service` замість `service_type_unknown` і `bad_service`. Тіло не `application/json` — 415 `unsupported_media_type`.
- `CheckInput.buffer_extension_min`, `CheckResult.similar`, `BookingPatch.change_note`, `hold_extensions`, `outdated` запиту на зміну з порушенням `CHANGE_OUTDATED`, `ServiceType.has_executor`.
- Статус `closed` запиту на зміну прибрано: його не було. Переставлені дати в `listBookings`, `listTasks`, `listAudit` — `bad_range`.
- Строки зберігання: 0 або від 90 днів; на відкритому стенді гість їх не змінює.
- `details.errors[].message` — українською. Заголовки `X-Request-Id`, `X-Contract-Version`, `Cache-Control: no-store`.

## 0.7.0 — 2026-12-25
- Заявка: `version` і код `stale_version`; `outcome` і фактичний час, повторення за датами, продовження буфера, згода замовника на перенесення (`consent_required`).
- Довідники: люди й ролі, вихідні дні, формати заходів, строки служб.
- `listTasks`: `limit`, `total`. Харчування багатоденного заходу — день у кожній позиції; `item_index` у порушеннях.

## 0.5.0 — 2026-12-25
- Описано коди помилок, статуси, дозволи й межі полів для кожної операції.
