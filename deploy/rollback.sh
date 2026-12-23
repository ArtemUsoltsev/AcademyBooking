#!/bin/sh
# Повернути попередню версію стенду, без збірки, за кілька секунд. На сервері, від root:
#   sh /root/academybooking/deploy/rollback.sh
# Міняє місцями нинішню й попередню версії (тека й образ), тож другий запуск повертає все назад.
# Базу НЕ чіпає: заявки, створені новою версією, лишаються. Стовпці, які нова версія додала, старій не заважають.
# Якщо зіпсовано й дані — після цього deploy/restore.sh з копією booking-predeploy-….
set -eu
APP=${APP_DIR:-/root/academybooking}
URL=${APP_URL:-http://127.0.0.1:8190/booking}
WAIT=${WAIT_TRIES:-60}
NAME=academybooking-web
IMAGE=academybooking

[ -f "$APP.prev/REVISION" ] || { echo "Попередньої версії немає ($APP.prev). Старіший коміт — з ПК: sh deploy/deploy.sh <коміт>"; exit 1; }
FROM=$(cat "$APP/REVISION")
TO=$(cat "$APP.prev/REVISION")
PREV=$(docker inspect -f '{{.Id}}' "$IMAGE:previous" 2>/dev/null) || { echo "Немає образу $IMAGE:previous. З ПК: sh deploy/deploy.sh $TO"; exit 1; }
NOW=$(docker inspect -f '{{.Id}}' "$IMAGE:latest")
echo "→ Повертаю $TO замість $FROM"

# Копія бази бажана, але не обов'язкова: відкат потрібен і тоді, коли контейнер не запускається.
BACKUP_TAG=predeploy sh "$APP/deploy/backup.sh" || echo "Увага: копії бази не зроблено. База лишається на місці, продовжую."

# Налаштування й скрипти викладки — нинішні, код — попередній.
cd /
mkdir -p "$APP.prev/deploy"
cp -Rp "$APP/deploy/." "$APP.prev/deploy/"
SWAP="$APP.swap-$$"
mv "$APP" "$SWAP"
mv "$APP.prev" "$APP" || { mv "$SWAP" "$APP"; echo "Не вдалося поставити попередню теку. Нічого не змінено."; exit 1; }
mv "$SWAP" "$APP.prev"
mv "$APP.prev/.env" "$APP/.env"
docker tag "$PREV" "$IMAGE:latest"
docker tag "$NOW" "$IMAGE:previous"
cd "$APP"
docker-compose up -d --no-build

echo "→ Чекаю, поки сервер відповість"
if ! sh deploy/wait.sh "$URL" "$WAIT"; then
  docker logs --tail 30 "$NAME"
  echo "Версія $TO теж не відповідає. Повернути $FROM: sh $APP/deploy/rollback.sh"; exit 1
fi
echo "$(date -Is) OK: працює $TO. Повернутися на $FROM: sh $APP/deploy/rollback.sh"
