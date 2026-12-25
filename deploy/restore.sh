#!/bin/sh
# Відновлення бази демо-стенду з копії. На сервері, від root:
#   sh /root/academybooking/deploy/restore.sh booking-20261223-0337.sqlite
# Без аргументу — перелік копій. Просто скопіювати файл на місце бази НЕ можна: поруч лишаються
# academybooking.sqlite-wal і -shm від попередньої бази, і SQLite накладає старий журнал на нову копію.
# Що робить: 1) перевіряє копію, поки стенд ще працює; 2) зупиняє контейнер; 3) переносить поточну базу
# разом з -wal і -shm у /srv/academybooking-backup/before-restore-<час> (нічого не стирає);
# 4) ставить копію, запускає контейнер і чекає healthz. Не відповів — підказує, як повернути попередню базу.
set -eu
DATA=${DATA_DIR:-/srv/academybooking-data}
BACKUP=${BACKUP_DIR:-/srv/academybooking-backup}
HEALTH=${HEALTH_URL:-http://127.0.0.1:8190/booking/healthz}
WAIT=${WAIT_TRIES:-60}
APP=academybooking-web
IMAGE=academybooking:latest
DB=academybooking.sqlite

if [ $# -ne 1 ]; then
  echo "Копії (нові перші):"; ls -1t "$BACKUP"/*.sqlite 2>/dev/null | head -20 || true
  echo "Запуск: sh deploy/restore.sh <файл копії>"; exit 1
fi
SRC=$1
[ -f "$SRC" ] || SRC="$BACKUP/$1"
[ -f "$SRC" ] || { echo "Немає такої копії: $1"; exit 1; }

NEW="restore-$$.sqlite"
trap 'rm -f "$DATA/$NEW" "$DATA/$NEW-wal" "$DATA/$NEW-shm"' EXIT
cp "$SRC" "$DATA/$NEW"
chown 1000:1000 "$DATA/$NEW"
chmod 600 "$DATA/$NEW"

echo "→ Перевіряю копію $SRC"
# окремий контейнер, а не exec: відновлюють і тоді, коли стенд не запускається
docker run --rm -v "$DATA:/data" --entrypoint node "$IMAGE" -e "
process.on('uncaughtException', (e) => { console.error(e.message); process.exit(1); });
const { DatabaseSync } = require('node:sqlite');
const c = new DatabaseSync('/data/$NEW');
const ok = c.prepare('PRAGMA integrity_check').get().integrity_check;
if (ok !== 'ok') { console.error('integrity: ' + ok); process.exit(1); }
console.log('заявок у копії: ' + c.prepare('SELECT COUNT(*) n FROM bookings').get().n);
// листи, що стояли в черзі, коли робили копію, давно пішли: вдруге їх не надсилаємо
console.log('знято з черги листів: ' + c.prepare(\"UPDATE notifications SET mail_status = 'none' WHERE mail_status = 'queued'\").run().changes);
c.close();
" || { echo "Копія пошкоджена або це не база стенду. Нічого не змінено."; exit 1; }

KEEP="$BACKUP/before-restore-$(date +%Y%m%d-%H%M%S)"
mkdir "$KEEP"
chmod 700 "$KEEP"
echo "→ Зупиняю стенд, поточна база — у $KEEP"
docker stop "$APP" >/dev/null
for f in "$DB" "$DB-wal" "$DB-shm"; do
  if [ -f "$DATA/$f" ]; then mv "$DATA/$f" "$KEEP/$f"; fi
done
mv "$DATA/$NEW" "$DATA/$DB"
docker start "$APP" >/dev/null

echo "→ Чекаю, поки сервер відповість"
i=0
until curl -fsS "$HEALTH" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt "$WAIT" ]; then
    echo "Сервер не відповів. Попередня база ціла. Повернути її:"
    echo "  docker stop $APP && rm -f $DATA/$DB $DATA/$DB-wal $DATA/$DB-shm && cp -p $KEEP/* $DATA/ && docker start $APP"
    exit 1
  fi
  sleep 2
done
echo "$(date -Is) OK: базу відновлено з $SRC. Попередня — у $KEEP, приберіть її, коли переконаєтесь, що все гаразд."
