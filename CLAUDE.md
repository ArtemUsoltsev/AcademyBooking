# AcademyBooking

> Прототип сервісу підготовки заходів Академії ДТЕК: бронювання аудиторій + послуги; фронт для майбутнього IT Enterprise

**Живе:** https://games.acagame.pp.ua/booking/ (демо-стенд з 2026-12-21; етап 7 з 9, далі розмова з ІТ і пілот — `docs/00-plan.md`)

## Що де лежить
- `docs/00-plan.md` — план робіт, етапи, ролі, стек, архітектурне рішення (фронт ↔ контракт OpenAPI ↔ бекенд)
- `docs/01-questions.md` — відкриті питання до власника; відповіді вписуються туди
- `docs/10-roles-journeys.md` (ролі, дозволи, персони, user journey), `docs/11-lifecycle.md` (статуси, переходи, правила, послуги, сповіщення), `docs/12-data-model.md` (сутності й поля) — етап 1 v0 на припущеннях; `docs/13-assumptions.md` — реєстр `[П-N]`, при відповіді виправляти всі три документи
- `docs/20-screens.md` (карта екранів, меню за ролями), `docs/21-scenarios.md` (12 сценаріїв), `docs/wireframes/index.html` (клікабельні каркаси, один файл без збірки; у вбудованому браузері хеш з адреси губиться — перемикати через `location.hash`)
- `DESIGN.md` — правила дизайну; `design/` — токени, компоненти (`ab-*`, їх же використовує `web/`), іконки (спрайт), тема Tailwind (запас, інтерфейс її не використовує), шрифт Inter; вітрина `design/showcase.html` збирається `node design/build-showcase.mjs` (правити `showcase.src.html`)
- `PRODUCT.md` — продуктовий контекст для дизайну (користувачі, принципи, доступність)
- `api/openapi.yaml` — контракт API (джерело правди: маршрути сервера реєструються з нього за `operationId`, запити перевіряються його схемами); версії й зміни — `api/CHANGELOG.md`
- `server/` — прототипний бекенд: Node 24 запускає TypeScript без збірки, `node:sqlite`, Hono. `src/domain` — правила (`rules.ts` доступність, `bookings.ts` життєвий цикл, `services.ts` запити службам і замовлення постачальникам, `meals.ts` зони й графік харчування, `placement.ts` розміщення дня, `jobs.ts` фонові правила, `stats.ts` і `exportXlsx.ts` статистика, `admin.ts` люди, свята, формати, строки служб), `src/http` — контракт і обробники, `src/demo` — довідники, генератор демо-даних, стенд, `src/mail` — лист і черга, `test/` — vitest
- `web/` — інтерфейс: React 19 + TS + Vite, React Router, TanStack Query, `openapi-fetch`. `src/api` — клієнт і типи з контракту (`schema.d.ts` генерується), `src/ui` — тонкі обгортки над класами `design/components.css`, `src/features` — дії й рядок заявки, `src/features/wizard` — кроки форми заявки (сама форма — `pages/NewBooking.tsx`), `src/pages` — екрани, `src/app.css` — розкладка й адаптив. Без Tailwind і без бібліотек форм — рішення в `docs/00-plan.md`
- `Dockerfile`, `docker-compose.yml`, `deploy/` — викладка стенду (`sh deploy/deploy.sh`), копії бази, блок nginx; як і що — `docs/31-deploy.md`
- `docs/30-demo-stand.md` — демо-стенд на Games: сесія, особисті посилання з роллю, листи Brevo без ознак фішингу
- `docs/report.html` — підсумковий звіт для власника (архітектура, процеси, етапи, функції, наступні кроки, критичні питання); оновлювати після кожного етапу
- `docs/audit/2026-12-25-fixes/PROGRESS.md` — стан кожного зауваження обох повних аудитів (`2026-12-23/`, `2026-12-23-fable/`)
- `docs/audit/2026-12-21/` — аудит інтерфейсу: `REPORT.md` (підсумок і що лишилося), `parts/` (знахідки), `tools/` (скрипти Playwright; `final*.mjs` — наскрізна перевірка, сервер на :8810)
- `docs/presentation/` — презентація для директорів (HTML і PPTX), збірка `build.py`
- `docs/15-product-security.md` — вимоги безпеки й персональних даних до продукту ІТ (що прототип робить інакше)
- `docs/14-benchmark.md` — що запозичити у схожих сервісів, по екранах з пріоритетами P1–P3; сирі дослідження з посиланнями — `docs/research/`
- `docs/source/` — ТЗ v1 (docx і текст)
- `brand/` — брендбук ДТЕК (PDF), логотипи, `BRAND.md` — як застосовувати кольори в інтерфейсі
- `data/halls.json`, `data/floors/` — 10 аудиторій (назви, опис, фото-URL, площа, місткість) і плани поверхів, скопійовано з `C:\Claude\Events`

## Команди
- `npm install` у корені (workspaces); `npm run dev -w server` — сервер на :8787/booking, порожня база заповнюється сама
- `npm test -w server`, `npm run typecheck -w server` (тест «без емоджі» перевіряє й `web/src`, `design/`)
- `npm run dev -w web` — інтерфейс на :5173/booking/ (проксі на :8787); `npm run build -w web` → `web/dist`, його віддає сервер під `/booking/`; `npm run typecheck -w web`
- `PLAYWRIGHT_DIR=<…/node_modules/playwright> npm run e2e -w web [-- назви]` — 14 сценаріїв інтерфейсу на власному сервері й тимчасовій базі (спершу збірка); Playwright у залежностях немає
- `node api/conformance/check.mjs --api <адреса>/api --guest [--write]` — чи відповідає будь-який бекенд контракту (для ІТ; лише тестове середовище); `node api/conformance/diff.mjs <старий.yaml>` — несумісні зміни контракту
- `npm run gen:api -w web` — після зміни `api/openapi.yaml` перегенерувати типи фронту (openapi-typescript через npx з TS 5)
- `.claude/launch.json` — `api` і `web` для вбудованого браузера
- `node src/demo/cli.ts init | reset <regenerate|keep_participants|full> | import-people <файл> | invite <email>` (з теки `server`)

## Правила й пастки
- Бекенд у продукті — IT Enterprise (CRM). Наш бекенд лише прототипний: фронт звертається тільки до контракту API, щоб ІТ підмінив реалізацію.
- Межі вводу (дні, дати, період звіту, розмір запиту) — `domain/limits.ts` і `maximum`/`maxItems` у контракті; нове поле з датою чи переліком — одразу з межею: сервер однопотоковий.
- Вхід з листа (`via='email_link'`) — лише роль виконавця. Вписаний у заявку контакт запам'ятовує `rememberTyped` — за цим переліком маскуються журнал і старі листи.
- Базу відновлювати лише `deploy/restore.sh`: копія поверх файлу псує її через `-wal`.
- Сповіщення: `notifyUsers(db, хто, кому, …)` — «хто» визначає, чи піде справжній лист. Стенд відкритий: нова відповідь API з людьми проходить `domain/privacy.ts` автоматично, окремі файли (вивантаження) — ні, там маску передавати явно.
- Конфлікт і «без залу» замовник подає (warn з `resolvable`), погоджує адміністратор лише без них; генератор демо такі заявки відсіює, крім `placementScenario`.
- Бізнес-правила (буфер 30/30 хв, 218 ↔ 218.1–3, Тераса лише з Дзен-садом, ліміт паралельних заходів у Дзен-саду, резерви з терміном) — на бекенді, фронт показує наслідки.
- Кольори — лише з `brand/BRAND.md`; емоджі в інтерфейсі заборонені, іконки — SVG.
- Відповідність HALL_MAP (пін на плані поверху) — у `C:\Claude\Events\app.py` біля `HALL_MAP`.
- GitHub: `origin` = github.com/ArtemUsoltsev/AcademyBooking. Коміт і пуш — лише за командою власника.
- Стек ІТ ще не відомий; прототип — React + TS + Vite, рішення в `docs/00-plan.md`.
- Нова операція API: спершу в `api/openapi.yaml`, потім обробник з тим самим `operationId` у `server/src/http/handlers.ts` — тест падає, якщо одного з двох бракує. Потім `npm run gen:api -w web`.
- Контракт описує й помилки (`ErrorCode.x-codes`, `x-error-codes` операції), права (`x-permission`, `x-access`, `x-roles`) і межі полів: новий `ApiError`, дозвіл чи поле запиту — одразу туди, інакше падає `server/test/contract.test.ts`. Межі текстових полів фронту — `web/src/lib/limits.ts`, ті самі числа.
- Копія бази поза сервером: `deploy/pull-backup.ps1`, щодня о 10:00 (планувальник Windows) → `C:\Claude\_data\academybooking-backups`; у копіях імена, у репозиторій не класти.
- Викладка проганяє тести на ПК, не на сервері; нова версія не відповіла — `release.sh` сам повертає попередню. Версію Node оновлювати разом у `Dockerfile` (двічі) і `package.json`.
- Відкат стенду: на сервері `deploy/rollback.sh` (попередня версія за секунди), з ПК `sh deploy/deploy.sh <коміт>` (старіша).
- Викладка: лише закомічене (`git archive HEAD`); контейнер `academybooking-web` на 127.0.0.1:8190, база в `/srv/academybooking-data`. Імена й пошти учасників — лише в базі на сервері й `/srv/academybooking-data/people.json`.
- Git Bash перетворює `BASE_PATH=/booking` на шлях Windows — для локальних запусків з такими змінними `MSYS_NO_PATHCONV=1`.
- Фронт: незворотна дія — `await confirmAction()`, результат — `announce()` (`web/src/ui/feedback.tsx`); назви заходів у лапках — `quote()`, числа — `people()`/`plural()` (на сервері те саме в `domain/text.ts`).
- Фронт: дія, що створює або надсилає, — через `useOnce()` (`web/src/lib/useOnce.ts`): `busy` вмикається запізно для подвійного натискання. Жовта кнопка майстра мовчить пів секунди після появи кроку; `POST /bookings` має `request_key` від дублів.
- Одночасні зміни: `bookings.version` росте тригером з кожним записом `updated_at` (службові позначки його не чіпають); дія людини із заявкою передає `version`, яку вона бачила, — застаріла дає 409 `stale_version`. Внутрішні виклики версії не передають. Майстер зводить правки в `web/src/lib/rebase.ts`, діалоги рішень беруть версію на мить відкриття.
- Звіти: години — за датою дня, захід — раз, за першим днем; факт (`outcome`, `actual_*`) важливіший за план; час відповіді — робочі години (`WorkCalendar`). Визначення — `docs/11-lifecycle.md`, розділ 10.
- Новий стовпець бази — і в `schema.sql`, і в `migrate()` (`db.ts`), і `SCHEMA_VERSION` + 1.
- `healthz` → `problems`: `jobs`, `mail`, `backup`; у помилці 500 — номер, той самий у журналі контейнера (`X-Request-Id`).
- Рішення, прийняті за власника 2026-12-25 (П-47…П-56), — у `docs/13-assumptions.md`; більшість — налаштування в `domain/settings.ts`.
- Фронт: таблиця — `Table` з `ui/ui.tsx` (сама прокручується на телефоні); вкладки «Налаштувань» показуються за дозволом.
- Фронт: одна жовта (primary) кнопка на екран; кольори лише змінними з `design/tokens.css`; події «зайнято» в календарі приходять без `booking_id`.
- Дні в майстрі змінювати лише через `setDays()` (`web/src/lib/servings.ts`): подачі прив'язані до днів, `day: ''` — перший день. На сервері те саме робить `shiftServeTimes`.
- «Люди й ролі» на стенді змінює лише учасник за особистим посиланням (`notGuest`), гість бачить; адреси — лише вигадані; справжні колеги — тільки учасниками (сторінка «Учасники й дані»). Тіло запиту до API — лише `application/json`, інакше 415.
- Час у сервері — лише через `clock`/`nowIso()` з `domain/time.ts` (тести й генератор підміняють годинник); дати-час в UTC ISO, показ — Europe/Kyiv.
- TypeScript лише зі стираним синтаксисом (`erasableSyntaxOnly`): без enum, namespace і параметрів-властивостей у конструкторі; імпорти з `.ts`.
- `node:sqlite` пише ExperimentalWarning — це нормально; запуск з `--no-warnings`, щоб прибрати.
- База й копії (`server/data/`, `*.sqlite`) і `people.json` — у `.gitignore`; імена колег лише на сервері.
