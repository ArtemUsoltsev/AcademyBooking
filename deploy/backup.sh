#!/bin/sh
# Копії бази демо-стенду. Cron root:
#   37 * * * * /root/academybooking/deploy/backup.sh >> /var/log/academybooking-backup.log 2>&1
# /srv/academybooking-backup: booking-YYYYMMDD-HHMMSS.sqlite — 48 погодинних, booking-daily-YYYYMMDD.sqlite — 14 щоденних,
# booking-predeploy-… — 5 останніх (BACKUP_TAG=predeploy, викликає release.sh). Копії перед очищенням стенду
# (academybooking-*.sqlite) робить сам сервер у ту саму теку; тут зберігаються 10 останніх.
# Про збій каже сам стенд: healthz повертає problems: ["backup"], коли погодинної копії немає понад 3 години,
# а щоденний pull-backup.ps1 на ПК власника показує це сповіщенням.
# У базі імена й робочі адреси учасників стенду: тека доступна лише root і контейнеру (700).
set -eu
DIR=${BACKUP_DIR:-/srv/academybooking-backup}
DATA=${DATA_DIR:-/srv/academybooking-data}
TAG=${BACKUP_TAG:-}
NAME="booking-${TAG:+$TAG-}$(date +%Y%m%d-%H%M%S).sqlite"
OUT=$(mktemp)
trap 'rm -f "${OUT:?}"' EXIT

docker ps --format '{{.Names}}' | grep -qx academybooking-web || { echo "$(date -Is) контейнер academybooking-web не працює"; exit 1; }
# База копіюється цілком: без запасу місця копія обірветься й забере те, що лишилось базі
SIZE=$(du -m "$DATA/academybooking.sqlite" 2>/dev/null | cut -f1)
FREE=$(df -Pm "$DIR" | awk 'NR==2 {print $4}')
[ "${FREE:-0}" -gt $((${SIZE:-0} * 2 + 100)) ] || { echo "$(date -Is) ПОМИЛКА мало місця на диску: ${FREE} МБ"; exit 1; }
# Друга копія за ту саму секунду: VACUUM INTO не пише поверх, а прибирання після помилки стерло б першу, справну.
[ -e "$DIR/$NAME" ] && { echo "$(date -Is) ok $NAME уже є"; exit 0; }
# VACUUM INTO з працюючого процесу безпечний: SQLite сам узгоджує доступ. Потім перевірка цілісності копії.
docker exec academybooking-web node -e "
const { DatabaseSync } = require('node:sqlite');
const src = new DatabaseSync('/data/academybooking.sqlite');
src.exec(\"VACUUM INTO '/backup/$NAME'\"); src.close();
const c = new DatabaseSync('/backup/$NAME', { readOnly: true });
const ok = c.prepare('PRAGMA integrity_check').get().integrity_check;
const n = c.prepare('SELECT COUNT(*) n FROM bookings').get().n;
c.close();
if (ok !== 'ok') { console.error('integrity: ' + ok); process.exit(1); }
console.log('bookings=' + n);
" > "$OUT" 2>&1 || { echo "$(date -Is) ПОМИЛКА $(cat "$OUT")"; rm -f "${DIR:?}/${NAME:?}"; exit 1; }
chmod 600 "$DIR/$NAME"

if [ "$TAG" = "predeploy" ]; then
  ls -1 "$DIR"/booking-predeploy-*.sqlite 2>/dev/null | sort -r | tail -n +6 | xargs -r rm -f
else
  # перша вдала копія після третьої ночі: якщо о 03:37 сервер не працював, щоденну зробить наступний запуск
  DAILY="$DIR/booking-daily-$(date +%Y%m%d).sqlite"
  if [ "$(date +%H)" -ge 3 ] && [ ! -e "$DAILY" ]; then cp -p "$DIR/$NAME" "$DAILY"; fi
  ls -1 "$DIR"/booking-2*.sqlite 2>/dev/null | sort -r | tail -n +49 | xargs -r rm -f
  ls -1 "$DIR"/booking-daily-*.sqlite 2>/dev/null | sort -r | tail -n +15 | xargs -r rm -f
  ls -1 "$DIR"/academybooking-*.sqlite 2>/dev/null | sort -r | tail -n +11 | xargs -r rm -f
fi
echo "$(date -Is) ok $NAME $(cat "$OUT")"
