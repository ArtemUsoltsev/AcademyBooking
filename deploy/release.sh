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
  docker container prune -f --filter label=service=academybooking >/dev/null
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
fi

# Попередня версія — те, що працювало досі. Повторна викладка того самого образу її не затирає.
cd /
if [ -n "$RUNNING" ] && [ "$RUNNING" != "$(docker inspect -f '{{.Id}}' "$IMAGE:latest")" ]; then
  if [ -d "$APP.prev" ]; then mv "$APP.prev" "$OLD/$STAMP-$(cat "$APP.prev/REVISION" 2>/dev/null || echo невідома)"; fi
  mv "$HOLD" "$APP.prev"
  docker tag "$RUNNING" "$IMAGE:previous"
else
  mv "$HOLD" "$OLD/$STAMP-same"
fi
cd "$APP"
docker-compose up -d

echo "→ Чекаю, поки сервер відповість"
if ! sh deploy/wait.sh "$URL" "$WAIT"; then
  docker logs --tail 30 "$NAME"
  echo "Нова версія не відповідає. Повернути попередню: sh $APP/deploy/rollback.sh"; exit 1
fi

# Старі образи цього сервісу без мітки і контейнери невдалих збірок — не лишати сміття на спільному сервері.
docker image prune -f --filter label=service=academybooking >/dev/null
echo "$(date -Is) OK: викладено $REV"
echo "Теки старіших версій, стирати вручну: $(du -sh "$OLD" | tr '\t' ' ')"
