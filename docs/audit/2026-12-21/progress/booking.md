# booking: хід виправлень (для відновлення роботи)

Агент «booking». Файли: NewBooking.tsx, BookingCard.tsx, Bookings.tsx, features/{BookingLine,actions,OrderSupplier}.tsx, правила майстра/картки/рядка в app.css (блок `/* booking: ... */` у кінці).
Vite: `cd web && API_PORT=8802 npx vite --port 5182 --strictPort --bypass-lock`.

## План (позначка [x] — зроблено)
- [x] actions.tsx: useApprove з confirmAction (один раз, без повтору після попереджень) + announce; announce у Reject/Cancel/Hold; CancelDialog для чернетки (без причини, reason «Інше»); тексти «Не ставити», «Зал закріплено за», «Скасувати заявку / Не скасовувати».
- [x] BookingLine: посилання на розміщення лише з booking.approve; ROOM_UNASSIGNED для замовника — «Зал підбере адміністратор»; без дубля «Резерв сплив»; ризики: блокувальні першими, 2 видно, решта в details; «Погоджено автоматично».
- [x] OrderSupplier: текст OrderedVia для виконавця; підказка під неактивним «Переглянути лист».
- [x] BookingCard: послуги з b.items до запитів; трекер з позначками (check, aria-current, sr-only), вертикальний на ≤480; svc-row колонкою на ≤640; confirm «Скасувати запит», «Надіслати зараз», рішення по зміні; announce; таблиця в .table-scroll; тексти (Автор, Погоджено:, Послуги, без ×, пробіл перед ·, accept_due_at); AddServiceDialog (Закрити, кількість рядком, «на суботу»); фокус після «Погодити».
- [x] Bookings: порожній стан пошуку; type=search; вкладка push, limit в URL.
- [x] NewBooking: P0 вибір дня з клавіатури (кнопка «Обрати зал для дня N» + onFocusCapture + фокус на заголовок підбору); крок у URL (?step=); useBlocker + beforeunload + sessionStorage; stepOk(2) вимагає час кави; на «Перевірці» кнопки на потрібний крок і «Поставити HH:MM»; фокус на перше поле з помилкою + role=status; кінець зсувається з початком; час кави в межах заходу; помилка кави лише після спроби; канцелярія без часу; зона в підсумку; учасники select-on-focus + підказка 500; рядок послуги — label, ціль 44 px; нижня панель на телефоні; номер кроку в розмітці (WebKit); прибрати aria-selected; aria-label «Обрати <зал>»; тексти ux-copy; <form> з Enter; чернетка без назви — пояснення.
- [x] app.css блок booking.
- [ ] typecheck, перевірка наживо 375 і 1280.
- [ ] Звіт.

## Для інших (зібрано)
- base: Field без aria-invalid/aria-describedby (ui.tsx); `.ab-tabs` overflow-x на телефоні; `.ab-btn--sm` 44 px на coarse; `.ab-room[aria-selected]` → додати `.is-picked`; labels.ts «Підтверджено» → «Погоджено»; page-head h1 overflow-wrap; ScrollRestoration; Dialog-форми (Enter).
- ops: Today використовує useApprove — він тепер сам питає підтвердження й оголошує результат; не додавати свого. Передавати `useApprove(b.id, { title: b.title, status: b.status })`. Тексти «Продовжити резерв», «Скасувати резерв».
- server: скасування чернетки без reason_id.

## Стан
- 2026-12-22: TSX усіх моїх файлів переписано, typecheck чистий. Далі: CSS-блок booking у кінці app.css, перевірка наживо.
- Після паузи: BookingCard виправлено (закрито <li>), трекер — розмітка + sr-only, позначки й вертикаль робить base у components.css; until(), focusFirstInvalid(), діалог виходу через portal (main стає inert при відкритій шухляді). Далі: перевірка наживо 375/1280 (скрипт scratchpad/bk/wiz.mjs), звіт.
- 2026-12-22, кінець: typecheck web чистий. Наживо (vite 5182, api 8802) подано заявки: із залом, без залу, на 2 дні, з кава-брейком — 1280 і 375, ширина документа = ширині екрана на всіх кроках і в картці. Діалог виходу: «Лишитися» працює (portal), кнопки стовпцем на телефоні; відновлення з sessionStorage працює. Замовник: у списку 0 посилань на розміщення; адміністратор: «Погодити» → підтвердження → announce → фокус на статус. Дописано: quote() у моїх файлах, видалення чернетки з порожнім тілом, OrderedVia executor (Tasks), «Чекає рішення: підтвердіть, продовжте або скасуйте резерв», «Автоматично, за правилом». vite зупинено. Залишився лише звіт.
