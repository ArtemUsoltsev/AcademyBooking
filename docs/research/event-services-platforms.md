# Дослідження: системи управління заходами й приміщеннями з послугами

2026-12-21. Частина документації закрита (EMS docs переадресовують у customer center, Tripleseat support — 403, Eptura — сама навігація), тому частину фактів узято з посібників університетів, що користуються цими системами, і з пошукових фрагментів. Маркетингові й вторинні джерела позначено. Зведення — `../14-benchmark.md`.

## Accruent EMS
- **Вікно змін послуг:** у Harvard Law School послуги додають і змінюють до 17:00 за 4 робочі дні; потім не можна змінити ні бронювання, ні послуги; дата в майстрі одразу стоїть на «+4 робочі дні». [HLS](https://hls.harvard.edu/wp-content/uploads/2024/06/Creating-a-Reservation-New-Guide.pdf). Інші строки: кейтеринг за 7 р.д. [UVM](https://www.uvm.edu/sites/default/files/University-Event-Services/How_to_Request_A_Room_or_Event_in_EMS.pdf), facilities за 36 год [Babson](https://www.babson.edu/media/babson/site-assets/content-assets/events-management/emo-faqs-guidelines-and-templates/ems-faq-space-requestors.pdf).
- **Майстер:** тип бронювання плиткою → кількість людей → лише зали, де вміщаються; клік на назві — вікно з фото й характеристиками. [HLS]
- **Послуги:** список залежить від розташування залу; послуга з майстра йде на всі дати й зали, для однієї дати — після подачі; у «моїх бронюваннях» колонка Services і кнопки Manage / Cancel Services; шаблон «лише послуги, без залу»; скасування бронювання скасовує послуги. [CU Anschutz](https://www.cuanschutz.edu/docs/default-source/offices-oit-documents/ems-documentation/ems_web_app_users_guide.pdf)
- **Сповіщення службам:** окремі правила на нове, змінене, скасоване замовлення; фільтр за категорією, станом, ресурсом (з пошуку). [EMS docs](https://docs.emssoftware.com/Content/EMSDesktopClient/ConfigurationGuide/ConfigNotRules.htm). Виконавець бачить лише свою категорію (відгук). [TrustRadius](https://www.trustradius.com/products/ems-software/reviews?f=50)
- **Комбіновані зали:** окремі зали A, B, C + «Combo Room» з них. [EMS docs](https://docs.emssoftware.com/Content/EMSDesktopClient/ConfigurationGuide/OverviewConfigRooms.html)
- **Щоденні звіти служб:** Service Order Schedule на дату за категоріями, бланк на замовлення, BEO з розстановкою й нотатками [Babson](https://babson.edu/media/babson/assets/events-management-office/ems-reports-guide.pdf); Setup Worksheet для розстановки [Bloomsburg](https://facstaff.bloomu.edu/kdunlap/reports_printing.html).
- **Табло:** Room Sign App на планшеті [Accruent](https://help.accruent.com/ems/Content/EMSRoomSignApp/RoomSignApp.html); кіоски [Accruent](https://www.accruent.com/products/ems/digital-signage-kiosk).
- **UX у відгуках:** головний мінус — незручний, неінтуїтивний інтерфейс; Eptura Engage хвалять за простоту. [G2](https://www.g2.com/products/accruent-ems/reviews), [порівняння](https://www.g2.com/compare/accruent-ems-vs-eptura-engage)

## CollegeNET 25Live
- **Зв'язки приміщень:** Divides Into / Subdivision Of (взаємні), Also Assign (бронювання одного додає другий), Blocked By (односторонній блок), Close To (для підказок). [Admin Guide](https://25live.collegenet.com/v26.2/admin/help/25Live%20Data%20Adminstration%20Guide/25LiveAdminHelp/4admin_data__locations-04_4.html)
- **Місткість за розстановкою** для кожного залу. [SCU](https://www.scu.edu/media/offices/event-planning/25live/Viewing-Location-Details_Guide.pdf), [FIU](https://centralreservations.fiu.edu/resources/setups-and-layouts/)
- **Підготовка/прибирання** додається після подачі, для кожного залу 1–5 год [BU](https://www.bu.edu/reservations/25live/setup-takedown); якщо розстановку не змінили за 3 р.д. — готують як у заявці [Loyola](https://www.luc.edu/campus_reservations/reservationsteps/2roomsetup/).
- **Стан заходу окремо від погодження ресурсів:** Draft / Tentative / Confirmed / Sealed [UAA](https://www.uaa.alaska.edu/about/administrative-services/departments/information-technology-services/our-services/25Live/user-help/event-states.cshtml); Sealed блокує редагування, тому ним не всі користуються [Montclair](https://www.montclair.edu/25live/).
- **Tasks:** групи Overdue / Outstanding (червоний лічильник) / Flagged / Completed / Assigned by You; типи Authorization, FYI, Assign, To Do; колонка «Respond By»; іконка конфлікту з підказкою; список або тижневий календар; віджет «у вас N задач сьогодні». [Xavier](https://www.xavier.edu/25live/documents/viewing_tasks.pdf)

## Tripleseat
- **Статуси** (з пошуку, сторінка 403): Prospect (може перетинатися з іншими), Tentative (тримає зал до підпису), Definite, Waitlist (заявка на зайнятий зал). Статус бронювання і окремих заходів у ньому можуть різнитися. [support](https://support.tripleseat.com/hc/en-us/articles/9789065410967-Booking-status-definitions); календар за статусами з фільтром [manual](https://issuu.com/waltershospitality/docs/tripleseat_manual).
- **Автозадачі** за тригером з дедлайном і листом відповідальному; фільтр за типом заходу. [support](https://support.tripleseat.com/hc/en-us/articles/1500008952582-How-Do-I-Create-an-Automatic-Task), [приклади](https://support.tripleseat.com/hc/en-us/articles/39023506348823-Automation-Recommendations-and-Best-Practices-for-Hotels)
- **BEO:** шаблони, окремі вигляди для клієнта, продажів і кухні; сповіщення, коли клієнт переглянув або підписав. [blog](https://tripleseat.com/blog/everything-you-need-to-know-about-tripleseats-beos)
- Термін дії холду — не знайдено.

## Momentus (колишній Ungerboeck), Priava
- Work orders для кейтерингу, прибирання, обслуговування; мобільні наряди «лише мої»; особистий дашборд; схема розстановки сама стає нарядом (маркетинг). [Momentus](https://gomomentus.com/platform)
- **Ранги холдів:** 1-ша, 2-га опція; новий холд отримує наступний ранг; статуси перейменовуються (request / hold / pencil / confirmed); дата рішення ставиться при першому твердому статусі. [support](https://elitesupportcenter.ungerboeck.com/hc/en-us/articles/17437560376215), [support](https://supportcenter.ungerboeck.com/hc/en-us/articles/204552078). Що буває, коли холд спливає — не знайдено.
- Priava, схоже, поглинута Momentus (джерело — сайт конкурента). [Ticket Fairy](https://www.ticketfairy.com/compare/event-management/priava-alternatives)

## Eptura Engage — налаштування позиції послуги
Notification (мінімальний строк), Create or change before (до якого дня й години), Cut-off (до якого часу скасування не йде у звіт), Set-up / Clean-down, доступність за локаціями й часом, мін./макс. кількість, «Default» (одразу у формі), «Visible to admins only». [Eptura KB](https://knowledge.eptura.com/Engage/04-Administration/Vendors/Vendor_services/Catering_services). Як виконавець приймає — не знайдено.

## Cvent Event Diagramming (Social Tables)
Масштабні схеми з CAD/PDF, каталог меблів; посилання для підрядника без акаунта з коментарями; імпорт BEO (маркетинг). [Cvent](https://www.cvent.com/en/event-diagramming-and-seating). Автопідрахунок місць — не знайдено.

## Skedda
Space sharing двосторонній і транзитивний: цілий корт блокує обидві половини, половина блокує цілий, друга половина вільна. [Skedda](https://support.skedda.com/manage-spaces/space-sharing). Буфери поширюються через зв'язки; адмін бронює поверх буфера; «Unavailable» ігнорує правила. [buffer](https://support.skedda.com/en/articles/3653032-buffer-time)

**Ліміту паралельних заходів у спільному просторі (наш Дзен-сад) не знайдено ні в кого — проєктуємо самі.**

## Інші
- Холд із терміном і автозняттям [Aluvii](https://support.aluvii.com/hc/en-us/articles/12314925103885-Managing-Holds-for-Events); продовження на 24 год [Oracle Hospitality](https://docs.oracle.com/cd/F26413_61/books/Hospitality/c-About-Space-Holds-nf1046574.html).
- Combo: зайнята частина блокує комбінований зал. [Amadeus](https://help.amadeus-hospitality.com/sales-and-event-management/advanced/content/function-room-combo-overview.html)
- Event Temple: описано лише Workflows. [Event Temple](https://www.eventtemple.com/features)

## Топ-10 ідей цього напряму
1. Видимий дедлайн послуг «можна змінити до 17:00, 12.03 (ще 3 р.д.)», потім поля блокуються; без змін — лишається як у заявці.
2. Строки для кожної позиції послуги: мінімальний строк, «змінити до», безкоштовне скасування, підготовка/прибирання.
3. Пошук залу від кількості людей і розстановки; місткість за розстановкою; плитки з фото й деталями.
4. Зв'язки між залами як довідник (складається з / лише разом з / блокується); буфер переходить на пов'язані; блок через зв'язок — штрихування з причиною.
5. Буфер 30/30 окремими блоками; адмін може перекрити з позначкою.
6. Задачі виконавця як 25Live Tasks: прострочено / до виконання / позначені / виконано, «відповісти до», конфлікт, список або тиждень, «лише моя служба».
7. Статус бронювання окремо від статусів служб; прийнятий запит не підтверджує бронювання.
8. Резерв із терміном і рангом (1-ша / 2-га опція), відлік, автозняття, «продовжити на 24 год», сповіщення другій опції.
9. Щоденний лист служб (за службами, для меблів — розстановка й кількість місць), версія для друку.
10. Автозадачі й ескалація: окремо нове / змінене / скасоване; «не прийнято за 1 р.д. → сповістити адміна»; розстановка сама створює наряд.

Урок з відгуків про EMS: щільний «десктопний» інтерфейс дратує — майстер HR простий, налаштування лише в адміна.
