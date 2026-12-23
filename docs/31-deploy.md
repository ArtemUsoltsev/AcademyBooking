# Викладка демо-стенду

Адреса: `https://games.acagame.pp.ua/booking/`. Сервер `45.129.97.102` (спільний, правила — `C:\Claude\_notes\deploy-server.md`).

| Що | Де |
|---|---|
| Код | `/root/academybooking` (точна копія коміту, його номер — у файлі `REVISION`) |
| Попередня версія | `/root/academybooking.prev` і образ `academybooking:previous` — для `rollback.sh` |
| Старіші версії | `/root/academybooking-old`: скрипти їх не стирають, прибирати вручну (одна — близько 15 МБ) |
| Контейнер | `academybooking-web`, `127.0.0.1:8190` → 8787, `mem_limit 256m`, образ `academybooking:latest` (мітка `service=academybooking`) |
| База | `/srv/academybooking-data/academybooking.sqlite` (700, uid 1000) |
| Копії | `/srv/academybooking-backup` (700): 48 погодинних, 14 щоденних, 5 перед викладкою, 10 перед очищенням стенду |
| Копії поза сервером | ПК власника, `C:\Claude\_data\academybooking-backups`: 30 щоденних, див. нижче |
| Налаштування | `/root/academybooking/.env` (600), зразок — `deploy/env.example` |
| nginx | сайт `games`, блок з `deploy/nginx-games-booking.conf` перед `location /`; `/booking/healthz` → 404, особисті посилання не пишуться в журнали, вхід і звіти — не частіше 1 запиту за секунду з однієї адреси із запасом 60 і 30 |
| ServerHub | `deploy/services.yml.snippet` → `/root/serverhub/services.yml` |

## Перша викладка (один раз) — зроблено 2026-12-21

Копії конфігів до змін: `/etc/nginx/sites-available/games.bak-2026-12-21`, `/root/crontab.bak-2026-12-21`, `/root/serverhub/services.yml.bak-2026-12-21`. ServerHub читає `services.yml` лише під час запуску: щоб стенд з'явився в панелі, перезапустити `serverhub-sockguard` і `serverhub`.

1. На сервері: `.env` за зразком `deploy/env.example`, `chmod 600`.
2. `sh deploy/deploy.sh` з ПК (Git Bash, з кореня репозиторію): копіює код, збирає образ (у збірці тести), запускає, перевіряє `healthz`. Порожня база заповнюється демо-даними сама.
3. nginx: спершу `deploy/nginx-booking-limits.conf` → `/etc/nginx/conf.d/booking-limits.conf` (зони обмеження частоти), потім блок у `/etc/nginx/sites-available/games` (копія сайту до зміни — `games.bak-<дата>`), `nginx -t`, `systemctl reload nginx`. Обмеження частоти діє з 2026-12-23, копія сайту до нього — `games.bak-2026-12-23`.
4. cron root: `37 * * * * /root/academybooking/deploy/backup.sh >> /var/log/academybooking-backup.log 2>&1`.
5. ServerHub: запис у `services.yml`.
6. Перший адміністратор стенду: файл `/srv/academybooking-data/people.json` (лише на сервері), потім
   `docker exec academybooking-web node src/demo/cli.ts import-people /data/people.json` і
   `docker exec -e PUBLIC_URL=https://games.acagame.pp.ua/booking academybooking-web node src/demo/cli.ts invite <пошта>` — у консоль виводиться особисте посилання. Решту колег адміністратор додає в адмінці стенду.

## Наступні викладки

`sh deploy/deploy.sh` — лише закомічене. Код розпаковується в нову порожню теку, тож файли різних версій не змішуються. Перед перезапуском — копія бази, після — перевірка. Тести падають або копія не вдалася — тека й образ повертаються, як були, стенд працює далі на старому.

## Відкат

**Попередня версія — за кілька секунд, без збірки.** На сервері:

`sh /root/academybooking/deploy/rollback.sh`

Скрипт робить копію бази, міняє місцями нинішню й попередню версії та чекає `healthz`. Другий запуск повертає все назад. Працює й тоді, коли нова версія не запускається: копії бази тоді не буде, скрипт про це скаже.

**Старіша версія.** На ПК: `sh deploy/deploy.sh <коміт>` (збірка з тестами, 5–7 хвилин). Робоча тека й гілка не змінюються, `git checkout` не потрібен.

Базу відкат не чіпає: заявки, створені новою версією, лишаються, а додані нею стовпці старому коду не заважають (перевірено 2026-12-23 на `95151e0` → `617527b`). Якщо зіпсовано дані, після відкату відновити базу з копії `booking-predeploy-…`.

База — лише скриптом, на сервері:

1. `sh /root/academybooking/deploy/restore.sh` — перелік копій, нові перші;
2. `sh /root/academybooking/deploy/restore.sh <файл копії>` — перевіряє копію, зупиняє стенд, відкладає поточну базу в `/srv/academybooking-backup/before-restore-<час>`, ставить копію, запускає й чекає `healthz`. Якщо сервер не відповів, друкує команду повернення.

**Не копіювати файл поверх `academybooking.sqlite` руками.** Поруч лишаються `-wal` і `-shm` попередньої бази, SQLite накладає їх на копію, і база псується (відтворено 2026-12-23).

Після відновлення:
- посилання й учасники стають такими, якими були в копії: перевірити на стенді «Учасники й дані», чи не ожили закриті посилання;
- теку `before-restore-…` прибрати вручну, коли все гаразд: у ній дані учасників.

## Копія поза сервером

Щодня о 10:00 завдання планувальника Windows «AcademyBooking pull-backup» запускає `deploy/pull-backup.ps1`: забирає найсвіжішу погодинну копію, звіряє контрольну суму, перевіряє цілісність і зберігає 30 останніх. Ноутбук був вимкнений — запуск відбудеться після ввімкнення. Не вдалося після п'яти спроб або сервер понад 6 годин не робив копій — з'являється сповіщення на екрані; журнал — `pull.log` у тій самій теці.

Створити завдання заново (PowerShell, з кореня репозиторію):

```powershell
$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PWD\deploy\pull-backup.ps1`""
$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName 'AcademyBooking pull-backup' -Action $a -Trigger (New-ScheduledTaskTrigger -Daily -At 10:00) -Settings $s
```

У копіях імена, пошти й посилання учасників: теку бачить лише власник комп'ютера, але диск не зашифровано. `.env` навмисно не копіюється, бо в ньому може бути ключ пошти.

### Якщо сервер втрачено

1. Новий сервер: Docker, docker-compose, nginx і Cloudflare — `C:\Claude\_notes\deploy-server.md`; далі розділ «Перша викладка», кроки 1–5. `.env` — за зразком `deploy/env.example`, ключ пошти взяти в Brevo. Стенд підніметься з демо-даними.
2. З ПК: `scp <копія>.sqlite root@<сервер>:/srv/academybooking-backup/`.
3. На сервері: `sh /root/academybooking/deploy/restore.sh <копія>.sqlite`. Учасники й особисті посилання повертаються разом з базою, `people.json` не потрібен.

Перевірено 2026-12-23: сервер, запущений на ПК з такої копії, віддає ті самі заявки. На новому сервері цілком не проходили.

Перевірка скриптів без сервера: `bash docs/audit/2026-12-23/tools/h-restore.sh` (база) і `bash docs/audit/2026-12-23/tools/i-rollback.sh` (викладка й відкат).
