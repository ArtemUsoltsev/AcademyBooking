# Дослідження: корпоративні сервіси бронювання переговорних

2026-12-21. Джерела — офіційні сторінки й довідки вендорів. «(з пошуку)» — сторінка не віддала текст, твердження з фрагмента результатів пошуку. «Не знайдено» — підтвердження немає. Зведення — `../14-benchmark.md`.

## Eptura Engage (колишній Condeco) — найближчий до нас за послугами
- Поля «Setup time» і «Clean-down time» у формі; вибір розстановки, біля кожної — максимум людей; прапорець «Admin support required?»; cost center. [booking form](https://knowledge.eptura.com/Engage/02-End-user_guides/Meeting_spaces/010-Book_a_meeting_space/010-Book_a_meeting_space_from_Condeco_on_the_web/Meeting_space_booking_form)
- Вкладки Food Services / Equipment / AV / Services однакові: позиція, кількість (за замовч. = учасники), час доставки й забирання (за замовч. = час заходу), примітка виконавцю; значок «i» — за скільки замовляти, ціна, мін./макс. кількість. У підсумку бронювання — статус кожної послуги, оновлюється, коли виконавець закриває задачу. [там само]
- Адмін задає, за скільки наперед і з якої мінімальної тривалості можна замовити кейтеринг (з пошуку). [catering](https://knowledge.eptura.com/Engage/04-Administration/Vendors/Vendor_services/Catering_services)
- Статус залу протягом дня: In progress → Awaiting Cleaning → Clean, адмін може змінити вручну. Сітка перемикає колір «за типом / за статусом»: іде, чекає погодження, підтверджено (з пошуку). [booking grid](https://knowledge.eptura.com/Condeco/02-End-user_guides/Meeting_spaces/Booking_grids_for_meeting_spaces_(web_app)/010-Booking_Grid)
- Кабінет виконавця із задачами; кілька бронювань і послуг об'єднуються в «event» з Banquet Event Order. [hospitality](https://eptura.com/our-platform/eptura-engage/hospitality/)
- Зал з погодженням: «Request» замість «Book», статус «Pending approval», лист про рішення; непочате бронювання знімається («bumped») (з пошуку). [start/end](https://knowledge.eptura.com/Condeco/02-End-user_guides/Meeting_spaces/020-View_and_manage_bookings/Start_or_end_a_meeting_space_booking)
- Документація попереджає: типовий setup time може накластися на інше бронювання або на минулий час.
- Термін спливання попереднього бронювання — не знайдено.

## Skedda
- Буфер — правило для залу, до й після; на розкладі світло-сірим; користувачу при спробі — пояснення, адмін може бронювати поверх; діє найбільший з кількох; через space sharing буфер переноситься на пов'язаний зал ще світлішим. [buffer](https://support.skedda.com/en/articles/3653032-buffer-time)
- Розділювані зали: простір на кожну секцію + «увесь зал», space sharing блокує в обидва боки — аналог 218 ↔ 218.1–3. [space sharing](https://support.skedda.com/manage-spaces/space-sharing)
- Погодження за залом, тегом користувача, днем тижня; зал з погодженням має іконку-штамп; сторінка Booking Requests; «схвалити» відкриває форму перевірки, «відхилити» — з нотаткою; конфліктні заявки співіснують, адмін вибирає. Термін заявки й масове погодження — не знайдено. [approvals](https://support.skedda.com/en/articles/11774950-booking-requests-approvals)
- Режим MAP поряд з Day/Month/Grid/List; наведення показує бронювання залу за день; повзунок часу. [maps](https://support.skedda.com/en/articles/4225747-floor-plans-and-maps)

## Robin
- Abandoned meeting protection: без відмітки зал звільняється за 10 хв; на табло відлік; бронювання менш ніж за 2 год підтверджуються автоматично; серію знімають після N пропусків; лист організатору. [help](https://support.robinpowered.com/hc/en-us/articles/360032675532)
- «Report an issue» з табло, вибір обладнання з тегів залу; одностороннє — зал не блокується (з пошуку). [help](https://support.robinpowered.com/hc/en-us/articles/209775043)
- Режим «Request-only» для залу (з пошуку). [help](https://support.robinpowered.com/hc/en-us/articles/360035496232)
- Звіти: «Recaptured time», «meeting fit» — місткість проти кількості учасників. [insights](https://support.robinpowered.com/hc/en-us/articles/360024049872-Space-Insights-usage-dashboard)
- Бронювання з мапи, фільтри тип/місткість/обладнання, обмеження тривалості й горизонту. [room scheduling](https://robinpowered.com/platform/room-scheduling)

## Envoy Rooms
- Світлові індикатори біля дверей; відмітка одним дотиком з табло, Slack або Teams; дострокове завершення звільняє зал; адміну — сповіщення, коли табло потребує уваги; теплова карта за днями тижня. [rooms](https://envoy.com/product/rooms)
- Погодження бронювань залів і повідомлення про несправність — не знайдено.

## Microsoft Teams Rooms / Places
- «Check in» на панелі приблизно за 20 хв; без відмітки зал відхиляє запрошення; банер «час вийшов, на зал чекають» для наступної групи. [check-in](https://learn.microsoft.com/en-us/microsoftteams/devices/check-in-and-auto-release)
- Places finder: будівля → поверх, фільтри місткість / відео / дисплей / аудіо / доступність / власні теги. [finder](https://learn.microsoft.com/en-us/microsoft-365/places/enable-places-finder)
- Аналітика «намір проти факту»: бронювання проти присутності. [analytics](https://learn.microsoft.com/en-us/microsoft-365/places/building-analytics)

## Google Workspace
- Підказки залів за будівлею й поверхом гостей, історією, обладнанням, місткістю. [help](https://support.google.com/a/answer/9025584)
- Автозвільнення, якщо відмовилися всі, крім одного; винятки за залами й групами. [help](https://knowledge.workspace.google.com/admin/calendar/release-unused-calendar-meeting-rooms)
- Автозаміна: якщо зал відхилив, шукається схожий у тій самій будівлі з тим самим обладнанням. [help](https://support.google.com/a/answer/9682138)
- Room Insights: booking rate = години бронювань / 10-годинний день; категорії «надмірна >100% / норма 50–100% / низька / порожньо»; вивантаження. [help](https://support.google.com/a/answer/9025587)

## YArooms
- Конструктор процесів: тригер → умова → дія → затримка; тригери створення, зміна, скасування, відмітка, вихід, неявка; погоджувач — за користувачем, часом, локацією, «власник залу» (з пошуку). [help](https://www.yarooms.com/help/administration/how-to-create-an-approval-workflow)
- Послуги до бронювання (кейтеринг, прибирання, AV, меблі); зміни й скасування автоматично доходять командам; витрати на cost center (з пошуку). [services](https://www.yarooms.com/solutions/workplace-services-booking)

## Tactic (Managed Rooms)
- «Add a workplace request» з бронювання: заявка вже містить зал, час, кількість; поки не взяли — «Unassigned».
- Стрічка «Updates»: прийнято, зал готовий, відмітка, кінець.
- Після заходу автоматично — підзаявка на прибирання (організатор не бачить); у команди черга з лічильником «Unresolved». [managed rooms](https://www.gettactic.com/managed-rooms)

## OfficeSpace
- Заявка пін-позначкою на плані поверху з фото; автопризначення виконавця; SLA на реакцію й вирішення; опитування після закриття. Клієнти: BCG, KPMG, OpenAI, Airbnb, Moderna. [request management](https://www.officespacesoftware.com/features/request-management/)

## deskbird і Joan
- deskbird: відмітка в застосунку, QR або кіоску; нагадування за 2 год, у Teams — з кнопкою «Check in». [deskbird](https://www.deskbird.com/meeting-room-booking)
- Joan: e-paper табло — бронювання без запису, продовження, відмітка (звільнення за 10–15 хв). [Joan](https://getjoan.com/solving-meeting-room-pain-points-with-joan). Несправності й погодження — не знайдено.

## Accruent EMS (коротко; детально — `event-services-platforms.md`)
- Setup time і teardown time; до бронювання прикріплюються кейтеринг, AV, розстановка, охорона; заявки маршрутизуються за типом заходу, залом, бюджетом. [Accruent](https://www.accruent.com/resources/blog-posts/what-event-management-system), [UWM](https://uwm.edu/ties/ems/)

## Топ-10 ідей цього напряму
1. Буфер видно на сітці світлішим тоном; HR не може поставити на буфер і бачить чому, адмін — з попередженням (Skedda, Eptura).
2. Блокування розділюваних залів на сітці: «зайнято через 218» (Skedda space sharing); так само Тераса.
3. Кольори статусів з перемикачем «за типом / за статусом» (Eptura).
4. Позначка «потребує погодження» на залі; погодження через перегляд заявки; відхилення з причиною; конфліктні заявки поруч (Skedda).
5. Послуги як рядки з дедлайном замовлення; кількість = учасники, час = час заходу, примітка виконавцю (Eptura).
6. Стрічка подій у картці бронювання (Tactic, Eptura).
7. Черга виконавця з «Unassigned»/«Unresolved» і автопідзаявкою на прибирання (Tactic, Eptura).
8. Табло: відлік, банер для наступної групи, «Повідомити про несправність» — і в нас це змінює стан обладнання (Robin, Teams).
9. Резерв із терміном і явним відліком — добре зробленого ні в кого немає; плашка «спливає через 2 дні», блок у «Сьогодні».
10. Звіти «намір проти факту», meeting fit, категорії завантаженості, дні тижня, Excel (Microsoft, Robin, Google).

Також: підбір залу з підказкою схожого, якщо потрібний зайнятий (Google auto-replace); план поверху з повзунком часу (Skedda MAP).
