#!/bin/sh
# Шість незалежних серверів для аудиторів: порт 880N, база docs/audit/2026-12-21/data/dbN.sqlite
cd "$(dirname "$0")/../../../../server" || exit 1
A=../docs/audit/2026-12-21/data
for i in 1 2 3 4 5 6; do
  MSYS_NO_PATHCONV=1 PORT=880$i BASE_PATH=/booking PUBLIC_URL=http://localhost:880$i/booking DB_PATH=$A/db$i.sqlite BACKUP_DIR=$A/backups$i \
    node --no-warnings src/main.ts > $A/server$i.log 2>&1 &
done
wait
