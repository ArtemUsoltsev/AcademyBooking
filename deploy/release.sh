#!/bin/sh
# Виконується на сервері, його запускає deploy/deploy.sh: release.sh <тека нової версії>.
# Після вдалої викладки лишається попередня версія для rollback.sh: тека academybooking.prev і образ academybooking:previous.
# Тек не стирає: старіші версії й невдалі збірки переносить в academybooking-old.
set -eu
NEW=${1:?"запускайте deploy/deploy.sh з ПК"}
APP=${APP_DIR:-/root/academybooking}
DATA=${DATA_DIR:-/srv/academybooking-data}
BACKUP=${BACKUP_DIR:-/srv/academybooking-backup}
URL=${APP_URL:-http://127.0.0.1:8190/booking}
WAIT=${WAIT_TRIES:-60}
OLD="$APP-old"
NAME=academybooking-web
IMAGE=academybooking
test -f "$APP/.env" || { echo "Немає $APP/.env — див. deploy/env.example"; exit 1; }
test -f "$NEW/REVISION" || { echo "Немає $NEW/REVISION — запускайте deploy/deploy.sh з ПК"; exit 1; }
mkdir -p "$DATA" "$BACKUP" "$OLD"
# Без місця на диску збірка обірветься посередині, а база перестане писатися
FREE=$(df -Pm "$DATA" | awk 'NR==2 {print $4}')
[ "${FREE:-0}" -ge "${MIN_FREE_MB:-1500}" ] || { echo "На диску лише ${FREE} МБ. Звільніть місце (старі версії — у $OLD) і запустіть знову."; exit 1; }
chown 1000:1000 "$DATA" "$BACKUP"
chmod 700 "$DATA" "$BACKUP"
REV=$(cat "$NEW/REVISION")
STAMP=$(date +%Y%m%d-%H%M%S)

# Нова тека стає на місце старої: проєкт compose названо за текою, а cron бере звідти backup.sh, тож шлях сталий.
# .env переїжджає, а не копіюється: ключ пошти лежить лише в чинній теці.
cd /
HOLD="$OLD/$STAMP-hold"
mv "$APP" "$HOLD"
mv "$NEW" "$APP" || { mv "$HOLD" "$APP"; echo "Не вдалося поставити нову теку. Нічого не змінено."; exit 1; }
mv "$HOLD/.env" "$APP/.env"
back() { # до перезапуску працює стара версія, то й тека має бути її
  cd /
  mv "$APP/.env" "$HOLD/.env"
  mv "$APP" "$OLD/$STAMP-$REV-failed"
  mv "$HOLD" "$APP"
}
cd "$APP"

echo "$(date -Is) збірка $REV"
RUNNING=$(docker inspect -f '{{.Image}}' "$NAME" 2>/dev/null || true)
docker-compose build || {
  # Невдала збірка (впали тести) лишає зупинений контейнер і проміжний образ — прибрати, стенд працює на старому.
  # Але не тоді, коли зупинений сам стенд (триває відновлення бази): інакше прибрали б і його.
  if docker ps --format '{{.Names}}' | grep -qx "$NAME"; then docker container prune -f --filter label=service=academybooking >/dev/null; fi
  docker image prune -f --filter label=service=academybooking >/dev/null
  back
  echo "$(date -Is) ЗБІРКА НЕ ВДАЛАСЯ — стенд працює на попередній версії"; exit 1
}

if docker ps --format '{{.Names}}' | grep -qx "$NAME"; then
  BACKUP_TAG=predeploy sh deploy/backup.sh || {
    docker tag "$RUNNING" "$IMAGE:latest"
    back
    echo "Копія перед викладкою не вдалася — зупиняюсь, стенд працює на попередній версії"; exit 1
  }
elif [ -n "$RUNNING" ]; then
  echo "УВАГА: стенд зупинено, копії бази перед цією викладкою немає. Останні копії: $(ls -t "$BACKUP" 2>/dev/null | head -1)"
fi

# Попередня версія — те, що працювало досі. Повторна викладка того самого образу її не затирає.
cd /
if [ -n "$RUNNING" ] && [ "$RUNNING" != "$(docker inspect -f '{{.Id}}' "$IMAGE:latest")" ]; then
  if [ -d "$APP.prev" ]; then mv "$APP.prev" "$OLD/$STAMP-$(cat "$APP.prev/REVISION" 2>/dev/null || echo невідома)"; fi
  mv "$HOLD" "$APP.prev"
  docker tag "$RUNNING" "$IMAGE:previous"
  SAME=
else
  SAME=1
  mv "$HOLD" "$OLD/$STAMP-same"
fi
cd "$APP"
# відмова запуску (наприклад, Docker не прийняв обмеження) не має обірвати скрипт: далі перевірка й повернення попередньої версії
docker-compose up -d || echo "Контейнер не запустився"

echo "→ Чекаю, поки сервер відповість"
if ! sh deploy/wait.sh "$URL" "$WAIT"; then
  docker logs --tail 30 "$NAME"
  # той самий образ щойно працював: причина не в коді, а попередня версія — вже інша, старіша
  if [ -n "$SAME" ]; then echo "Версія $REV не відповідає, хоча образ не змінився: дивіться docker logs $NAME і вільне місце на диску."; exit 1; fi
  if [ ! -f "$APP.prev/REVISION" ]; then echo "Версія $REV не відповідає, а попередньої немає."; exit 1; fi
  echo "Версія $REV не відповідає — повертаю попередню"
  # копія скрипта: rollback.sh переставляє теку, з якої його запущено
  cp deploy/rollback.sh "$OLD/rollback-run.sh"
  cd /
  sh "$OLD/rollback-run.sh" || echo "Попередня теж не відповіла: дивіться docker logs $NAME"
  echo "$(date -Is) ВИКЛАДКА НЕ ВДАЛАСЯ: $REV. Спробувати її знову на сервері: sh $APP/deploy/rollback.sh"; exit 1
fi

# Старі образи цього сервісу без мітки і контейнери невдалих збірок — не лишати сміття на спільному сервері.
docker image prune -f --filter label=service=academybooking >/dev/null
echo "$(date -Is) OK: викладено $REV"
echo "Теки старіших версій, стирати вручну: $(du -sh "$OLD" | tr '\t' ' ')"
