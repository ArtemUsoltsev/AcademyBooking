# Викладка демо-стенду

Адреса: `https://games.acagame.pp.ua/booking/`. Сервер `45.129.97.102` (спільний, правила — `C:\Claude\_notes\deploy-server.md`).

| Що | Де |
|---|---|
| Код | `/root/academybooking` (копія закоміченого, `git archive HEAD`) |
| Контейнер | `academybooking-web`, `127.0.0.1:8190` → 8787, `mem_limit 256m`, образ `academybooking:latest` (мітка `service=academybooking`) |
| База | `/srv/academybooking-data/academybooking.sqlite` (700, uid 1000) |
| Копії | `/srv/academybooking-backup` (700): 48 погодинних, 14 щоденних, 5 перед викладкою, 10 перед очищенням стенду |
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

`sh deploy/deploy.sh` — лише закомічене. Перед перезапуском — копія бази, після — перевірка, старі образи прибираються. Тести падають — образ не збирається, стенд працює далі на старому.

## Відкат

Попередній код: `git checkout <коміт>` на ПК і `sh deploy/deploy.sh`.

База — лише скриптом, на сервері:

1. `sh /root/academybooking/deploy/restore.sh` — перелік копій, нові перші;
2. `sh /root/academybooking/deploy/restore.sh <файл копії>` — перевіряє копію, зупиняє стенд, відкладає поточну базу в `/srv/academybooking-backup/before-restore-<час>`, ставить копію, запускає й чекає `healthz`. Якщо сервер не відповів, друкує команду повернення.

**Не копіювати файл поверх `academybooking.sqlite` руками.** Поруч лишаються `-wal` і `-shm` попередньої бази, SQLite накладає їх на копію, і база псується (відтворено 2026-12-23).

Після відновлення:
- посилання й учасники стають такими, якими були в копії: перевірити на стенді «Учасники й дані», чи не ожили закриті посилання;
- теку `before-restore-…` прибрати вручну, коли все гаразд: у ній дані учасників.

Перевірка скрипта без сервера: `bash docs/audit/2026-12-23/tools/h-restore.sh`.
