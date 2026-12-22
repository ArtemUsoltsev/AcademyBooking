# base: хід виправлень (для відновлення роботи)

Зроблено:
- tokens.css: --ab-line-control (n-500), --ab-control-h-sm (28/44 на coarse), --ab-fs-input (16px на coarse), scroll-padding під шапку.
- components.css: фокус для all:unset кнопок (кінець файлу), межі полів/сегментів/лічильника line-control, вибраний ab-choice з чорною межею,
  активний пункт меню з чорною межею, вкладки з прокруткою вбік, трекер зі значками стану і вертикальний на <=520px,
  h2 у Panel/Empty/Dialog, табло h1 і uppercase через CSS, цілі 44px на coarse (меню, вкладки, ab-menu, фільтр), btn--sm через токен.

Далі (план):
- ui.tsx: Btn busy -> aria-disabled; Notice role=status; Field aria-* через DOM; Tabs стрілки + TabPanel; Panel h2; Empty h2; PageHead document.title; focusFirstInvalid.
- Shell: inert/visibility меню, фокус у меню, skip-link, лічильник sr-only, дзвоник без role=dialog і пункти-посилання, ScrollRestoration(getKey pathname), «Зали», «Показники і звіти», «Запити службам».
- routes: гард прав (today -> home, placement/reports/settings -> NoAccess), NotFound h1.
- app.css (лише шапка/меню/сторінка): bell__dot 12px, меню visibility, page-head h1 overflow-wrap, шапка нелипка на низьких екранах, тост без бічної смуги.
- Сторінки: Display, Rooms, Reports, Stand, Mailbox, Login (тексти з ux-copy, форми, th sr-only, ExportMenu Esc).
- labels.ts confirmed -> Погоджено; format.ts nbsp, until().
- server/test/no-emoji.test.ts з символами-замінниками (прибрати блок з api.test.ts).
- phones.md: прочитати.

Оновлення 2: зроблено ui.tsx (Btn aria-disabled+ref, Notice status, Field aria через DOM, Tabs/TabPanel, focusFirstInvalid, useDocTitle, h2),
Shell (меню inert/фокус, skip-link, ScrollRestoration, дзвоник-посилання, назви пунктів), app.css (base-блок у кінці, меню visibility, тост, heat),
routes (guard, NoAccess, NotFound h1), Reports, Rooms, Display, Stand, Mailbox, Login, labels, format (until, nbsp), Logo, index.html,
components (ab-steps лічильник для WebKit). Лишилось: тест no-emoji, showcase, перевірка наживо, звіт.

Оновлення 3 (готово): тест server/test/no-emoji.test.ts (емоджі + символи-замінники поза коментарями; блок з api.test.ts прибрано), showcase без × і →,
стан техніки у вузькій панелі не вилазить. Перевірка наживо (vite 5181, api 8801): фокус видно, меню на телефоні поза Tab, вкладки 44 px,
sm 44 px, поля 16 px, гарди /today і /placement, aria-invalid/describedby/required. web typecheck чистий, no-emoji тест зелений. Звіт віддано координатору.
