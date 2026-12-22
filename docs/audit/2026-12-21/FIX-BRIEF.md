# Виправлення за аудитом 2026-12-21: спільне завдання

Власник: «виправляй усе зразу: P0, P1 і P2». Звіти лежать у `docs/audit/2026-12-21/parts/`:
- `ux-heuristics.md`;
- `impeccable.md`;
- `web-design-guidelines.md`;
- `accessibility.md`;
- `ux-copy.md`;
- `phones.md` — з'явиться пізніше.

Прочитай їх **повністю** і виправ кожну знахідку, що стосується **твоїх файлів**. Список файлів — нижче, у твоєму завданні. Одну проблему часто знайшли кілька аудиторів — виправляй її один раз. Тексти (ux-copy) у твоїх файлах — теж твої.

## Хто чим володіє
Редагуй лише свої файли. Чуже не чіпай, навіть якщо бачиш помилку: опиши її у звіті в розділі «Для інших», я передам.

- **base** — `design/components.css` (крім `.ab-ev*` і `.ab-cal*`), `design/tokens.css`, `design/icons.svg`, `web/src/ui/ui.tsx`, `web/src/app/Shell.tsx`, `web/src/app/routes.tsx`, `web/src/lib/*`, `web/src/pages/{Login,Rooms,RoomCard,Display,Mailbox,Stand,Reports,NotFound}.tsx`, `web/src/features/` крім перелічених нижче, тест «без емоджі» в `server/test/`.
- **booking** — `web/src/pages/{NewBooking,BookingCard,Bookings}.tsx`, `web/src/features/{BookingLine,actions,OrderSupplier}.tsx`.
- **ops** — `web/src/pages/{Today,Tasks,Settings}.tsx`, `web/src/features/{MealsPanel,Catalog,Clients,Suppliers}.tsx`.
- **plan** — `web/src/pages/{Calendar,Placement}.tsx`, `.ab-ev*` і `.ab-cal*` у `design/components.css`, `server/src/domain/placement.ts`, `server/test/placement.test.ts`.
- **server** — решта `server/src/**` і `server/test/**`, `api/openapi.yaml`. Лише він запускає `npm run gen:api -w web` (переписує `web/src/api/schema.d.ts`).

`web/src/app.css` спільний:
- кожен правит лише правила для селекторів своїх екранів;
- нові правила дописує в кінець блоком з коментарем `/* <ім'я>: ... */`;
- перед кожною правкою перечитує файл: інші теж його правлять.

## Спільні засоби (уже є, користуйся)
`web/src/ui/feedback.tsx`:
- `announce(text, tone?)` — видиме повідомлення про результат дії плюс оголошення для скринрідера. Використовуй після «Погодити», «Прийняти», «Перенести», «Зберегти» тощо замість мовчання;
- `await confirmAction({ title, body, confirm, danger })` — підтвердження незворотних дій. Використовуй для скасування, видалення, розсилки листів, дострокового завершення.

`Dialog` уже має правильний `aria-labelledby`.

Якщо потрібна нова API-операція чи поле від сервера — не вигадуй його на фронті. Напиши в «Для інших» (власник — server) і зроби фронт так, щоб він працював і без цього.

## Правила проєкту
Прочитай `CLAUDE.md` і `DESIGN.md`:
- одна жовта (primary) кнопка на екран;
- кольори лише змінними з `design/tokens.css`;
- жодних емоджі й символів-замінників (→ × ★ ✓ …) — лише SVG-іконки зі спрайта;
- світла тема без чорних площин;
- цілі дотику ≥ 44 px на телефоні;
- TypeScript лише зі стираним синтаксисом;
- бізнес-правила — на сервері.

Відповіді й тексти — українською.

## Перевірка
- `npm run typecheck -w web` (і `-w server`, якщо правив сервер). Інші правлять паралельно: якщо помилки не у твоїх файлах — зачекай хвилину й повтори, не виправляй чужого.
- Наживо — свій vite: `cd web && API_PORT=<твій api> npx vite --port <твій порт> --strictPort`, у фоні. Сторінка: `http://localhost:<порт>/booking/`. Вхід персоною — Playwright з `docs/audit/2026-12-21/tools/pw.mjs` (`loginAs(ctx, <порт vite>, 'u-admin')`; функція бере порт з аргументу).
- **Не запускай** `npm run build -w web` і не чіпай `web/dist`: з нього зараз працює аудитор телефонів.
- Вбудований браузер не використовуй.
- Нічого не комітиш.

## Звіт
Поверни:
- список виправленого: ID або коротка назва знахідки зі звіту, файл;
- чого не виправив і чому;
- «Для інших».
