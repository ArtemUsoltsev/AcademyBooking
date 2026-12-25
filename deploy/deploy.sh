#!/bin/sh
# Викладка демо-стенду на сервер. З кореня репозиторію (Git Bash на ПК):
#   sh deploy/deploy.sh            — останній коміт
#   sh deploy/deploy.sh <коміт>    — будь-який старіший коміт (відкат глибше ніж на одну версію); робочу теку не чіпає
# Повернути попередню версію за секунди, без збірки, — на сервері: sh /root/academybooking/deploy/rollback.sh
# Що робить:
#   1) перевіряє, що все закомічено (на сервер іде лише закомічене: git archive);
#   2) копіює код у нову порожню теку: файли попередньої версії не змішуються з новою;
#   3) release.sh на сервері міняє теки, збирає образ (не збереться — усе повертається, як було);
#   4) копія бази перед перезапуском, перезапуск, перевірка /booking/healthz; не відповіла — сама повертає попередню версію.
# Тести проходять на ПК до копіювання (останній коміт; старіші вже перевірено, коли їх викладали). Пропустити: SKIP_TESTS=1.
# Жоден крок не стирає тек: старі версії переносяться в /root/academybooking-old.
# Перша викладка: спершу на сервері .env (deploy/env.example) і теки — див. docs/31-deploy.md.
set -eu
HOST=${HOST:-root@45.129.97.102}
REMOTE=${REMOTE:-/root/academybooking}

if [ $# -eq 0 ] && [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Є незакомічені зміни: на сервер піде лише закомічене. Закомітьте їх і запустіть знову."; exit 1
fi
REV=$(git rev-parse --short --verify "${1:-HEAD}^{commit}") || { echo "Немає такого коміту: $1"; exit 1; }
NEW="$REMOTE.new-$(date +%Y%m%d-%H%M%S)-$REV"
[ -n "$(git branch -r --contains "$REV" 2>/dev/null)" ] || echo "Увага: коміту $REV ще немає на GitHub. Якщо ПК зламається, код стенду лишиться тільки на сервері."
echo "→ Викладаю $REV: $(git log -1 --format=%s "$REV")"

if [ "$REV" = "$(git rev-parse --short HEAD)" ] && [ -z "${SKIP_TESTS:-}" ]; then
  echo "→ Тести на ПК (до хвилини)"
  npm test -w server || { echo "Тести впали. На сервер нічого не надіслано."; exit 1; }
fi

echo "→ Копіюю закомічений код ($REV) на $HOST:$NEW"
# mkdir без -p: якщо така тека вже є, краще зупинитись, ніж накласти одну версію на іншу
# документи, презентація й брендбук серверу не потрібні
git archive --format=tar "$REV" -- . ':(exclude)deploy' ':(exclude)docs' ':(exclude)brand' | gzip | ssh "$HOST" "mkdir $NEW && tar xzf - -C $NEW"
# Скрипти викладки — завжди нинішні: у старому коміті їх може не бути або вони з вадою.
git archive --format=tar HEAD deploy | gzip | ssh "$HOST" "tar xzf - -C $NEW && chmod +x $NEW/deploy/*.sh && echo $REV > $NEW/REVISION"

echo "→ Збираю образ і перезапускаю (кілька хвилин)"
ssh "$HOST" "sh $NEW/deploy/release.sh $NEW"
