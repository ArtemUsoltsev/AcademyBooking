#!/bin/bash
# Перевірка deploy/restore.sh без Docker: підставні docker і chown, справжній сервер на :8823.
# Запуск з кореня: bash docs/audit/2026-12-23/tools/h-restore.sh
set -eu
ROOT=$(pwd); T="$ROOT/docs/audit/2026-12-23/data/h-restore"
rm -rf "$T"; mkdir -p "$T/bin" "$T/data" "$T/backup"
W=$(cygpath -m "$T" 2>/dev/null || echo "$T")
export T W ROOT
cat > "$T/bin/docker" <<'E'
#!/bin/bash
case $1 in
  run) shift; while [ "$1" != "-e" ]; do shift; done; exec node --no-warnings -e "${2//\/data\//$W/data/}";;
  # SIGKILL — найгірший випадок: журнал -wal лишається поруч з базою
  stop) kill -9 "$(cat "$T/pid")" 2>/dev/null || true; sleep 1;;
  start) cd "$ROOT/server"; PORT=8823 MSYS_NO_PATHCONV=1 BASE_PATH=/booking DB_PATH="$W/data/academybooking.sqlite" BACKUP_DIR="$W/backup" PUBLIC_URL=http://localhost:8823/booking node --no-warnings src/main.ts > "$T/log" 2>&1 & echo $! > "$T/pid";;
esac
E
printf '#!/bin/bash\n' > "$T/bin/chown"; chmod +x "$T"/bin/*
export PATH="$T/bin:$PATH" DATA_DIR="$T/data" BACKUP_DIR="$T/backup" HEALTH_URL=http://localhost:8823/booking/healthz WAIT_TRIES=20
B=http://localhost:8823/booking
q() { node --no-warnings -e "const{DatabaseSync:D}=require('node:sqlite');const d=new D('$1');console.log(Object.values(d.prepare(\"$2\").get()).join(' '));d.close()"; }
up() { docker start x; for _ in $(seq 60); do curl -fs $B/healthz >/dev/null && return; sleep 0.5; done; cat "$T/log"; exit 1; }
make() { curl -s -c "$T/c" -H 'content-type: application/json' -d '{"persona_id":"u-hr-energo"}' $B/api/auth/guest >/dev/null
  for i in $(seq "$1"); do curl -s -o /dev/null -b "$T/c" -H 'content-type: application/json' -d "{\"title\":\"Test $i\",\"event_format\":\"Тренінг\",\"participants\":5,\"slots\":[]}" $B/api/bookings; done; }
trap 'docker stop x' EXIT
up
q "$W/data/academybooking.sqlite" "SELECT COUNT(*) FROM bookings" > "$T/before"
node --no-warnings -e "const{DatabaseSync:D}=require('node:sqlite');const d=new D('$W/data/academybooking.sqlite');d.exec(\"VACUUM INTO '$W/backup/copy.sqlite'\");d.close()"
make 25
echo "у копії $(cat "$T/before"), у поточній $(q "$W/data/academybooking.sqlite" "SELECT COUNT(*) FROM bookings"), журнал $(stat -c %s "$T/data/academybooking.sqlite-wal") байтів"
echo "--- пошкоджена копія"; head -c 50000 "$T/backup/copy.sqlite" > "$T/backup/bad.sqlite"
sh deploy/restore.sh bad.sqlite && { echo "ПОМИЛКА: прийнято пошкоджену"; exit 1; } || true
curl -fs $B/healthz >/dev/null && echo "стенд працює далі"
echo "--- справна копія"; sh deploy/restore.sh copy.sqlite
AFTER=$(q "$W/data/academybooking.sqlite" "SELECT COUNT(*) FROM bookings"); INT=$(q "$W/data/academybooking.sqlite" "PRAGMA integrity_check")
KEEP=$(ls -d "$T"/backup/before-restore-*); OLD=$(q "$W/backup/$(basename "$KEEP")/academybooking.sqlite" "SELECT COUNT(*) FROM bookings")
echo "після: $AFTER заявок, цілісність $INT; попередня база збережена: $OLD; у теці даних: $(ls "$T/data" | tr '\n' ' ')"
[ "$AFTER" = "$(cat "$T/before")" ] && [ "$INT" = ok ] && [ "$OLD" = $(( $(cat "$T/before") + 25 )) ] && echo "УСЕ ГАРАЗД" || { echo "НЕ ЗБІГАЄТЬСЯ"; exit 1; }
