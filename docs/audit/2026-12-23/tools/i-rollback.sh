#!/bin/bash
# Перевірка викладки й відкату без сервера: справжні deploy.sh, release.sh, rollback.sh, backup.sh і коміти з історії,
# підставні ssh, docker, docker-compose, curl, chown. «Збірка» падає, якщо тека не дорівнює коміту з REVISION.
# Запуск з кореня: bash docs/audit/2026-12-23/tools/i-rollback.sh   (скрипти викладки беруться з робочої теки)
set -u
ROOT=$(pwd); T="$ROOT/docs/audit/2026-12-23/data/rollback-$(date +%H%M%S)"; S="$T/st"
mkdir -p "$T/bin" "$S" "$T/srv/app" "$T/srv/data" "$T/srv/backup"
export ROOT T S APP_DIR="$T/srv/app" DATA_DIR="$T/srv/data" BACKUP_DIR="$T/srv/backup" APP_URL=http://x/booking WAIT_TRIES=1 REMOTE="$T/srv/app" HOST=підставний
cat > "$T/bin/ssh" <<'E'
#!/bin/bash
# скрипти викладки ще не закомічено: замість тих, що в HEAD, кладемо з робочої теки
# Windows не перейменовує теку, з якої запущено скрипт (Linux перейменовує), тож запускаємо його копію
case $2 in "sh "*) set -- "$1" $2; cp "$3" "$T/run.sh"; exec sh "$T/run.sh" "$4";; esac
bash -c "$2" || exit $?
case $2 in *REVISION*) d=${2#*-C }; cp "$ROOT"/deploy/*.sh "${d%% *}/deploy/";; esac
E
cat > "$T/bin/docker" <<'E'
#!/bin/bash
g() { cat "$S/$1" 2>/dev/null; }
case $1 in
  inspect) case $4 in academybooking-web) g running;; *:latest) g latest;; *:previous) g previous;; esac;;
  tag) printf %s "$2" > "$S/${3#*:}";;
  ps) [ -s "$S/running" ] && echo academybooking-web; true;;
  exec) [ -e "$S/nobackup" ] && { echo "немає місця"; exit 1; }; n=$(grep -o "booking-[a-z0-9-]*\.sqlite" <<<"$*" | head -1); echo "$(cat "$S/running")" > "$BACKUP_DIR/$n"; echo bookings=1;;
  logs) echo "(журнал контейнера)";;
esac
E
cat > "$T/bin/docker-compose" <<'E'
#!/bin/bash
[ "$PWD" = "$APP_DIR" ] || { echo "не та тека: $PWD"; exit 1; }
[ -f .env ] || { echo "немає .env"; exit 1; }
if [ "$1" = build ]; then
  R=$(cat REVISION); [ -e "$S/failbuild" ] && { echo "тести впали"; exit 1; }
  D=$(diff <(cd "$ROOT"; git -c core.quotepath=off ls-tree -r --name-only "$R" | grep -v ^deploy/ | sort) <(find . -type f | sed 's|^\./||' | grep -vE '^(deploy/|\.env$|REVISION$)' | sort)) || { echo "тека не дорівнює коміту: $(grep -c '^>' <<<"$D") зайвих"; exit 1; }
  printf %s "образ-$R" > "$S/latest"
else cp "$S/latest" "$S/running"; fi
E
cat > "$T/bin/curl" <<'E'
#!/bin/bash
! grep -qxF "$(cat "$S/running")" "$S/broken" 2>/dev/null
E
printf '#!/bin/bash\n' > "$T/bin/chown"; cp "$T/bin/chown" "$T/bin/sleep"; chmod +x "$T"/bin/*; export PATH="$T/bin:$PATH"
echo "ключ=1" > "$APP_DIR/.env"
OK=0; BAD=0; is() { if [ "$2" = "$3" ]; then OK=$((OK+1)); echo "  так  $1"; else BAD=$((BAD+1)); echo "  НІ   $1 — «$2», а мало бути «$3»"; fi; }
st() { echo "$(cat "$APP_DIR/REVISION") $(cat "$S/running" 2>/dev/null) | $(cat "$APP_DIR.prev/REVISION" 2>/dev/null) $(cat "$S/previous" 2>/dev/null) | $(cat "$APP_DIR/.env")"; }
dep() { sh deploy/deploy.sh "$1" > "$T/log" 2>&1; local r=$?; cat "$T/log" >> "$T/all.log"; return $r; }; back() { cp "$APP_DIR/deploy/rollback.sh" "$T/run.sh"; (cd / && sh "$T/run.sh" > "$T/log" 2>&1); }
A=$(git rev-parse --short 0947904); C=$(git rev-parse --short 617527b); N=$(git rev-parse --short 95151e0)
dep "$A"; is "перша викладка" "$? $(st)" "0 $A образ-$A |   | ключ=1"
back; is "відкочуватись нема куди — відмова, нічого не змінено" "$? $(st)" "1 $A образ-$A |   | ключ=1"
dep "$N"; is "нова версія, попередня збережена" "$? $(st)" "0 $N образ-$N | $A образ-$A | ключ=1"
echo "ключ=2" > "$APP_DIR/.env"
back; is "відкат однією командою, .env нинішній" "$? $(st)" "0 $A образ-$A | $N образ-$N | ключ=2"
back; is "другий запуск повертає назад" "$? $(st)" "0 $N образ-$N | $A образ-$A | ключ=2"
dep "$N"; is "повторна викладка не затирає попередньої" "$? $(st)" "0 $N образ-$N | $A образ-$A | ключ=2"
dep "$C"; is "викладка старішого коміту: зайвих файлів немає" "$? $(st)" "0 $C образ-$C | $N образ-$N | ключ=2"
touch "$S/failbuild"; dep "$N"; R=$?; mv "$S/failbuild" "$S/failbuild-off"; is "тести впали — усе як було" "$R $(st)" "1 $C образ-$C | $N образ-$N | ключ=2"
find "$BACKUP_DIR" -type f -exec mv {} "$T/" \;; touch "$S/nobackup"; dep "$A"; R=$?; is "копія бази не вдалася — усе як було" "$R $(st) $(cat "$S/latest")" "1 $C образ-$C | $N образ-$N | ключ=2 образ-$C"
back; R=$?; mv "$S/nobackup" "$S/nobackup-off"; is "відкат працює й без копії" "$R $(st)" "0 $N образ-$N | $C образ-$C | ключ=2"
echo "образ-$A" > "$S/broken"; dep "$A"; is "зламана версія: код помилки й підказка" "$? $(grep -c 'rollback.sh' "$T/log")" "1 1"
back; is "відкат зі зламаної" "$? $(st)" "0 $N образ-$N | $A образ-$A | ключ=2"
dep немає-такого; is "невідомий коміт — відмова" "$? $(st)" "1 $N образ-$N | $A образ-$A | ключ=2"
is "ключ пошти лише в чинній теці" "$(find "$T/srv" -name .env | wc -l | tr -d ' ')" 1
is "проміжних тек не лишилось" "$(ls -d "$T"/srv/app.new-* "$T"/srv/app.swap-* "$T"/srv/app-old/*-hold 2>/dev/null | wc -l | tr -d ' ')" 0
echo "ПІДСУМОК: так $OK, ні $BAD"; [ $BAD = 0 ]
