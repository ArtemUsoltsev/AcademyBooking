#!/bin/sh
# Виконується на сервері з /root/academybooking (його запускає deploy/deploy.sh).
set -eu
cd /root/academybooking
test -f .env || { echo "Немає /root/academybooking/.env — див. deploy/env.example"; exit 1; }
mkdir -p /srv/academybooking-data /srv/academybooking-backup
chown 1000:1000 /srv/academybooking-data /srv/academybooking-backup
chmod 700 /srv/academybooking-data /srv/academybooking-backup

echo "$(date -Is) збірка $(cat REVISION 2>/dev/null)"
docker-compose build || {
  # Невдала збірка (впали тести) лишає зупинений контейнер і проміжний образ — прибрати, стенд працює на старому.
  docker container prune -f --filter label=service=academybooking >/dev/null
  docker image prune -f --filter label=service=academybooking >/dev/null
  echo "$(date -Is) ЗБІРКА НЕ ВДАЛАСЯ — стенд працює на попередній версії"; exit 1
}

if docker ps --format '{{.Names}}' | grep -qx academybooking-web; then
  BACKUP_TAG=predeploy sh deploy/backup.sh || { echo "Копія перед викладкою не вдалася — зупиняюсь"; exit 1; }
fi
docker-compose up -d

echo "→ Чекаю, поки сервер відповість"
i=0
until curl -fsS http://127.0.0.1:8190/booking/healthz >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then echo "Сервер не відповів за 2 хвилини"; docker logs --tail 30 academybooking-web; exit 1; fi
  sleep 2
done
curl -fsS -o /dev/null http://127.0.0.1:8190/booking/ || { echo "Інтерфейс не віддається"; exit 1; }

# Старі образи цього сервісу і контейнери невдалих збірок — не лишати сміття на спільному сервері.
docker image prune -f --filter label=service=academybooking >/dev/null
echo "$(date -Is) OK: викладено $(cat REVISION 2>/dev/null)"
