#!/bin/sh
# Чи справді з останньої копії можна піднятися. На сервері, від root, раз на тиждень:
#   20 5 * * 0 /root/academybooking/deploy/restore-test.sh >> /var/log/academybooking-backup.log 2>&1
# Копію кладе в тимчасову теку й запускає на ній окремий контейнер без мережі назовні й без ключа пошти:
# листів він не надішле, живий стенд і його базу не чіпає. Наприкінці прибирає лише своє.
set -eu
BACKUP=${BACKUP_DIR:-/srv/academybooking-backup}
IMAGE=${IMAGE:-academybooking:latest}
NAME=academybooking-restore-test
SRC=$(ls -1 "$BACKUP"/booking-2*.sqlite 2>/dev/null | sort | tail -n 1)
[ -n "$SRC" ] || { echo "$(date -Is) ПЕРЕВІРКА ВІДНОВЛЕННЯ: немає жодної копії"; exit 1; }
TMP=$(mktemp -d /tmp/academybooking-restore.XXXXXX)
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -f "${TMP:?}"/academybooking.sqlite*; rmdir "${TMP:?}"' EXIT
cp "$SRC" "$TMP/academybooking.sqlite"
chmod 700 "$TMP"
chown -R 1000:1000 "$TMP"
docker run -d --name "$NAME" --network none --memory 256m --cpus 0.5 -v "$TMP:/data" "$IMAGE" >/dev/null
i=0
until docker exec "$NAME" node -e "fetch('http://127.0.0.1:8787/booking/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt "${WAIT_TRIES:-30}" ]; then
    docker logs --tail 20 "$NAME"
    echo "$(date -Is) ПЕРЕВІРКА ВІДНОВЛЕННЯ НЕ ВДАЛАСЯ: $(basename "$SRC")"; exit 1
  fi
  sleep 2
done
echo "$(date -Is) ok відновлення перевірено: $(basename "$SRC")"
