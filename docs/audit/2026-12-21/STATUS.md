# Стан робіт: аудит і виправлення 2026-12-21

**Завершено 2026-12-22.** Підсумок — `REPORT.md`. Нижче — журнал роботи; деплой лише за командою власника.

**2026-12-23:** проведено `code-review` і `security-review`, усі 25 знахідок виправлено, тести пройшли, викладено на стенд за командою власника.

Цей файл — щоб продовжити роботу після обриву сесії. Оновлюється після кожного кроку.

## Що вже зроблено
- Коміт `8818e30` (харчування, клієнти, календар, розміщення дня, постачальники, логотип) запушено в `stage1-research` і викладено на https://games.acagame.pp.ua/booking/
- **Аудит UI/UX за стандартом `C:\Claude\TG-main\docs\AUDIT-STANDARD.md`.** Завдання аудиторам — `BRIEF.md`. Звіти — у `parts/`:
  - `ux-heuristics.md` — 0 / 10 / 15;
  - `impeccable.md` — 0 / 7 / 13;
  - `web-design-guidelines.md` — 1 / 10 / 15;
  - `accessibility.md` — 1 / 9 / 17;
  - `ux-copy.md` — 0 / 7 / 21;
  - `phones.md` — 0 / 7 / 14; знахідки роздано виправникам booking, ops, plan і base.
- **Презентація для директорів** — `docs/presentation/`: 15 слайдів, HTML і PPTX. Викладено на https://games.acagame.pp.ua/slides/sYi013q5dBaipWog/ , запис є в `C:\Claude\_notes\presentations-hosting.md`. **Не закомічено.**

## Що зараз триває
**Виправлення всіх P0, P1 і P2** (власник: «виправляй усе зразу»). Завдання виправникам — `FIX-BRIEF.md`, там поділ файлів. Спільну основу зроблено:
- `web/src/ui/feedback.tsx` — `announce()` і `confirmAction()`, `<FeedbackHost/>` у `main.tsx`;
- стилі `.ab-toast*` в `app.css`;
- `aria-labelledby` у `Dialog`;
- `API_PORT` у `web/vite.config.ts`.

Виправники (паралельно, кожен у своїх файлах):

| Ім'я | Що | Vite | API |
|---|---|---|---|
| base | дизайн-система, ui.tsx, Shell, lib, дрібні сторінки, тест «без емоджі» | 5181 | 8801 |
| booking | NewBooking, BookingCard, Bookings, BookingLine, actions, OrderSupplier | 5182 | 8802 |
| ops | Today, Tasks, Settings, MealsPanel, Catalog, Clients, Suppliers | 5183 | 8803 |
| plan | Calendar, Placement, `.ab-ev*`/`.ab-cal*`, `server/src/domain/placement.ts` | 5184 | 8814 |
| server | `server/src/**`, тести, `api/openapi.yaml`, gen:api | — | 8815 |

Стан кожного (оновлювати):
- base — готово (звіт у `progress/base.md`; його «Для інших» передано plan, booking, ops, server)
- booking — готово (`progress/booking.md`)
- ops — готово (`progress/ops.md`); не зроблено без нового API: «повернути виконане», «Розібрано» для проблеми служби
- plan — готово (`progress/plan.md`); DESIGN.md і tokens.css оновлено під світлі погоджені події
- server — готово (`progress/server.md`)
- phones (аудит) — готово; знахідки роздано

## Як продовжити після обриву
1. `git status` і `git diff --stat`: незакомічені правки виправників лишаються в робочому дереві, нічого не відкочувати.
2. Сервери аудиту — `sh docs/audit/2026-12-21/tools/servers.sh` (у фоні; порти 8801–8806, бази в `data/`, не в git).
3. Для кожного виправника зі статусом «у роботі»:
   - прочитати `FIX-BRIEF.md`;
   - звірити його файли з `parts/*.md`;
   - доробити, що лишилось.
   Якщо агента не можна продовжити, запустити нового з тим самим завданням і словами «частину вже зроблено, перевір diff своїх файлів».
4. Знахідки з `parts/phones.md` роздано власникам файлів. Якщо виправника перезапускаєш, нагадай йому і про цей звіт.
5. Після всіх виправлень:
   - `npm run typecheck -w web`, `npm run typecheck -w server`, `npm test -w server`, `npm run build -w web`;
   - перевірити наживо головні сценарії (заявка без залу й з конфліктом, розміщення дня, замовлення постачальнику, виконавець на телефоні);
   - написати `REPORT.md`: знахідки й статус виправлення;
   - закомітити разом з `docs/presentation/` і `docs/audit/` (знімки й бази в `.gitignore`).
6. **Деплой — лише за командою власника.**
