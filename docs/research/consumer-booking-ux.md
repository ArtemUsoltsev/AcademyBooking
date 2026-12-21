# Дослідження: споживчі й B2B-сервіси бронювання (UX-патерни)

2026-12-21. Джерела — відкриті сторінки (WebSearch/WebFetch); «не знайдено» означає, що підтвердження не знайшлося. Зведення з іншими напрямами — `../14-benchmark.md`.

## Механіки

### Airbnb
- **Запит із дедлайном:** «Request to Book» → «Pending», господар має 24 год; далі «Declined» / «Expired»; гість може скасувати запит на сторінці бронювання. [help 2810](https://www.airbnb.com/help/article/2810), [статуси 363](https://www.airbnb.com/help/article/363?topic=221)
- **Гнучкі дати:** «± 3 дні» або лише тривалість (вихідні, тиждень, місяць). [help 3224](https://www.airbnb.com/help/article/3224)
- **Альтернатива при малій видачі:** Split Stays — дві послідовні бронювання, що разом покривають дати, з урахуванням фільтрів. [help 3223](https://www.airbnb.com/help/article/3223/booking-split-stays)
- **Фототур по приміщеннях:** фото згруповані за кімнатами. [Skift 2023](https://skift.com/2023/11/08/airbnbs-latest-tools-guest-favorites-ai-photo-tours-and-more/), [help 3509](https://www.airbnb.com/help/article/3509)
- **Повна ціна одразу** — стандарт з 2025. [Airbnb News](https://news.airbnb.com/total-price-display-is-now-standard-globally)

### Booking.com і фільтри загалом
- Показ при нульовій видачі — не знайдено.
- Кількість результатів, легке зняття фільтра ([Algolia](https://www.algolia.com/blog/ux/search-filter-ux-best-practices/)); застосовані фільтри помітні, кожен прибирається окремо ([Baymard](https://baymard.com/blog/how-to-design-applied-filters)).
- **Антипатерн «залишився 1 номер»:** CMA зобов'язала прибрати штучний дефіцит; Which? знайшла неточні повідомлення. [CMA](https://www.gov.uk/government/news/hotel-booking-sites-to-make-major-changes-after-cma-probe), [Which?](https://www.which.co.uk/news/2019/09/booking-com-still-misleading-holidaymakers-with-1-room-left-claims/)

### Peerspace (погодинна оренда майданчиків)
- Шапка картки — числа: місткість, мінімум годин, площа; якорі Photos / About / Amenities / Add-ons / Location / Things to know; окремо години бронювання і політика скасування. Плану приміщення немає. [лістинг](https://www.peerspace.com/uk/pages/listings/64e6866d46ccb9002250246b)
- Панель бронювання: «Add details to view total price» і час відповіді господаря. [там само]
- Add-ons з одиницею тарифікації: за штуку, годину, особу або фіксовано; у суму йдуть лише обрані. [help](https://support.peerspace.com/en/articles/10119132)
- Request to Book: 2 робочі дні на відповідь, потім згорає; менше мінімуму годин → миттєве бронювання стає запитом. [help](https://intercom.help/peerspace-108cf19aff8e/en/articles/10119524)

### Tagvenue
- Пошук: тип заходу, локація, кількість гостей, потім дата; місткість на картці окремо — стоячи, сидячи, банкет.
- Обране можна поширити колегам; запит — кільком залам одразу; без відповіді згорає за 72 год; запит не зобов'язує бронювати. [Tagvenue](https://www.tagvenue.com/blog/how-to-book-a-venue-on-tagvenue/)
- Фільтр за розстановкою і плани поверхів — не знайдено.

### Giggster
- Розмір команди — фільтр і параметр заявки; після бронювання можна змінити години й розмір. [help](https://help.giggster.com/en/articles/8301143-a-renter-wants-to-add-more-hours-to-a-booking-how-do-i-do-that)
- Add-ons згруповані: персонал окремо, обладнання окремо. [гайд](https://giggster.com/blog/ultimate-guide-to-renting-on-giggster/)

### Calendly / Cal.com
- Буфер вбудований у доступність: слот пропонується, лише якщо вільне все вікно «захід + буфери». Чи бачить запрошений буфер — не сказано. [Calendly](https://calendly.com/help/how-to-use-buffers)
- Мінімальний час до початку, горизонт бронювання, буфер до 120 хв. [Cal.com](https://cal.com/features/buffers-and-limits), [minimum notice](https://cal.com/docs/core-features/event-types/minimum-notice)

### OpenTable / Resy
- Сусідні слоти, коли обраний час зайнятий — лише відгуки й блоги, джерела слабкі. [Capterra](https://www.capterra.com/p/17313/OpenTable-for-Restaurants/reviews/?page=8)
- Resy Notify: дата й діапазон часу → сповіщення, коли звільниться; стіл не утримується. [Resy](https://blog.resy.com/2021/09/notify/)

### Outlook / Google Calendar
- Сітка зайнятості Outlook: зайнято — суцільним, попередньо — штриховкою, неробочий час — сірим; найкращий час першим; Room Finder з поля «Місце». [Microsoft](https://support.microsoft.com/en-us/outlook/use-the-scheduling-assistant-and-room-finder-for-meetings-in-outlook)
- Google підказує зали за місткістю, технікою й історією бронювань. [Google blog](https://blog.google/products/calendar/save-time-with-smart-scheduling-in-google-calendar/), [2017](https://workspaceupdates.googleblog.com/2017/01/smarter-meeting-scheduling-with-room-booking-suggestions-and-guest-timezones.html)

### Skedda / Robin
- Бронювання з плану поверху; адмін задає вікна, буфери й погодження за зонами; бронь без check-in знімається. [Skedda](https://www.skedda.com/platform/office-floor-plan)

### Linear (статуси й стрічка)
- Однакові послідовні події групуються, старі згортаються ([changelog](https://linear.app/changelog/2025-04-03-collapsed-issue-history)); подія показує «зі статусу → у статус» ([changelog](https://linear.app/changelog/page/8)); час у статусі при наведенні ([changelog](https://linear.app/changelog/2026-01-29-time-in-status)).

### Трекер замовлення
- Domino's: кілька великих кроків з точним часом під кожним. [IR](https://ir.dominos.com/node/24451)
- Baymard: трекінг — найважливіша функція самообслуговування; дії над замовленням — прямо в списку. [Baymard](https://baymard.com/research-articles/integrate-tracking-info)

### Повторне бронювання
- Mangomint: передзаповнення з минулого, актуальні ціни, зняті послуги сховано. [Mangomint](https://www.mangomint.com/learn/rebooking-past-services-in-online-booking/)
- Resurva: «серія» окремо від «повторити раз». [Resurva](https://support.resurva.com/hc/en-us/articles/10595793564564)

### Mobbin / Page Flows — не знайдено (потрібна реєстрація).

## Baymard: форми й майстри
- Позначати і обов'язкові (зірочка), і необов'язкові поля («(необов'язково)» біля назви). Коли позначали лише необов'язкові — 32% помилок; «всі поля обов'язкові» не працює. [Baymard](https://baymard.com/blog/required-optional-form-fields)
- Рідкісні необов'язкові поля — за посиланням «Додати…», якщо потрібні меншості. [Baymard](https://baymard.com/research-articles/address-line-2)
- Кількість полів важить більше за кількість кроків. [Baymard](https://baymard.com/blog/checkout-flow-ux-optimization)
- Валідація під час введення: не під час набору, прибирати одразу після виправлення, підтверджувати правильне, пояснювати причину. [Baymard](https://baymard.com/blog/inline-form-validation), [Baymard](https://baymard.com/blog/adaptive-validation-error-messages)
- Індикатор прогресу відповідає реальним крокам. [Baymard](https://baymard.com/blog/progress-indicator-ui-ux)
- Окремий крок «Перевірка» з редагуванням; кнопка відправки явно відрізняється (11,6% плутали); пройдені кроки згортаються в підсумки. [Baymard](https://baymard.com/guidelines/648-collapsing-checkout-accordion-steps)

## Топ-10 ідей цього напряму
1. Підбір залу: параметри заходу → «підходить» і «не підходить, бо…», лічильник і плашки фільтрів.
2. Картка аудиторії: числа в шапці, місткість за розстановками, фото за розстановками, пін на плані поверху.
3. Сітка зайнятості з видимим буфером 30/30 (логіка Calendly, візуал Outlook).
4. Альтернативи при зайнятому: сусідні слоти, ± дні, інші зали; «Повідомити, якщо звільниться».
5. Послуги як add-ons з одиницею (на особу / годину / разово), кількість за замовчуванням = учасники.
6. Легка форма за Baymard; дата, час і кількість переносяться з підбору залу.
7. Чесний індикатор прогресу і крок «Перевірка» з редагуванням.
8. Статус заявки з дедлайном відповіді й трекер на 4–5 кроків; дії в рядку списку.
9. Стрічка подій у стилі Linear; адміну — час у статусі.
10. «Повторити заявку» і окремо «Серія» для регулярних тренінгів.

Чого не робити: штучного дефіциту («залишився 1 зал»).
