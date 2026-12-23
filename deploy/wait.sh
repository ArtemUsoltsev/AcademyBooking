#!/bin/sh
# Чекає, поки стенд відповість і віддасть інтерфейс: sh wait.sh <адреса> <скільки спроб по 2 с>. Код 1 — не дочекався.
set -eu
i=0
until curl -fsS "$1/healthz" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt "$2" ]; then echo "Сервер не відповів за $(($2 * 2)) с"; exit 1; fi
  sleep 2
done
curl -fsS -o /dev/null "$1/" || { echo "Інтерфейс не віддається"; exit 1; }
