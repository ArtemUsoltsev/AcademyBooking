#!/bin/sh
# Копії бази демо-стенду. Cron root:
#   37 * * * * /root/academybooking/deploy/backup.sh >> /var/log/academybooking-backup.log 2>&1
# /srv/academybooking-backup: booking-YYYYMMDD-HHMM.sqlite — 48 погодинних, booking-daily-YYYYMMDD.sqlite — 14 щоденних,
# booking-predeploy-… — 5 останніх (BACKUP_TAG=predeploy, викликає release.sh). Копії перед очищенням стенду
# (academybooking-*.sqlite) робить сам сервер у ту саму теку; тут зберігаються 10 останніх.
# У базі імена й робочі адреси учасників стенду: тека доступна лише root і контейнеру (700).
set -eu
DIR=${BACKUP_DIR:-/srv/academybooking-backup}
TAG=${BACKUP_TAG:-}
NAME="booking-${TAG:+$TAG-}$(date +%Y%m%d-%H%M).sqlite"

docker ps --format '{{.Names}}' | grep -qx academybooking-web || { echo "$(date -Is) контейнер academybooking-web не працює"; exit 1; }
# Друга копія за ту саму хвилину: VACUUM INTO не пише поверх, а прибирання після помилки стерло б першу, справну.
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
" > /tmp/academybooking-backup.out 2>&1 || { echo "$(date -Is) ПОМИЛКА $(cat /tmp/academybooking-backup.out)"; rm -f "$DIR/$NAME"; exit 1; }
chmod 600 "$DIR/$NAME"

if [ "$TAG" = "predeploy" ]; then
  ls -1 "$DIR"/booking-predeploy-*.sqlite 2>/dev/null | sort -r | tail -n +6 | xargs -r rm -f
else
  [ "$(date +%H)" = "03" ] && cp -p "$DIR/$NAME" "$DIR/booking-daily-$(date +%Y%m%d).sqlite"
  ls -1 "$DIR"/booking-2*.sqlite 2>/dev/null | sort -r | tail -n +49 | xargs -r rm -f
  ls -1 "$DIR"/booking-daily-*.sqlite 2>/dev/null | sort -r | tail -n +15 | xargs -r rm -f
  ls -1 "$DIR"/academybooking-*.sqlite 2>/dev/null | sort -r | tail -n +11 | xargs -r rm -f
fi
echo "$(date -Is) ok $NAME $(cat /tmp/academybooking-backup.out)"
