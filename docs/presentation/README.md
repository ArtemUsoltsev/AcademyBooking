# Презентація для директорів ДТЕК

Сервіс підготовки заходів Академії ДТЕК (AcademyBooking): проблема, ролі, ключові можливості, архітектура, де ми, рішення. 15 слайдів, 1920×1080, світла тема в кольорах ДТЕК, без емоджі (іконки — спрайт `design/icons.svg`).

## Як відкрити

- `index.html` — відкрити в браузері (поруч мають лежати `img/` і `fonts/`).
- `academybooking-dlia-dyrektoriv.html` — те саме одним файлом (~1,4 МБ, усе вшито), для пересилання; працює без інтернету.
- Гортати: стрілки, пробіл, PageUp/PageDown, клік (ліва третина — назад), свайп. `F` — на весь екран. `#N` в адресі — слайд N.
- PDF: друк з Chrome, «Зберегти як PDF», поля «Немає», увімкнути фонову графіку — кожен слайд стає сторінкою.

## Як змінити

- Правити `deck.src.html`, потім з кореня репо: `python docs/presentation/build.py` (вставляє іконки й QR, збирає обидва HTML).
- Знімки екранів — з локального сервера з демо-даними (вигадані люди), скрипти в `tools/` (Playwright з `docs/audit/2026-12-21/tools/pw.mjs`, порт 8806). Кадрування — у `img/*.webp`.
- `node docs/presentation/tools/review.mjs [файл] [номери]` — знімки слайдів 1920×1080 і пошук переповнення.

## Хостинг

Викладено 2026-12-21 з погодження власника: https://games.acagame.pp.ua/slides/sYi013q5dBaipWog/ (тека `/var/www/presentations/sYi013q5dBaipWog/`: `index.html`, `img/`, `fonts/`, `academybooking-dlia-dyrektoriv.html`). Оновлення: `tar cf - index.html academybooking-dlia-dyrektoriv.html img fonts | ssh root@45.129.97.102 "tar xf - -C /var/www/presentations/sYi013q5dBaipWog --no-same-owner"`, права 755/644. Картинки Cloudflare кешує до 4 год.
