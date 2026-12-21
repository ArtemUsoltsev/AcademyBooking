#!/bin/sh
# Викладка демо-стенду на сервер. З кореня репозиторію (Git Bash на ПК):  sh deploy/deploy.sh
# Що робить:
#   1) перевіряє, що все закомічено (на сервер іде лише закомічене: git archive HEAD);
#   2) копіює код у /root/academybooking (база й копії лежать поза нею, у /srv/academybooking-*);
#   3) збирає образ (у збірці проходять тести; якщо впадуть — старий контейнер працює далі);
#   4) копія бази перед перезапуском, перезапуск, перевірка /booking/healthz, прибирання старих образів.
# Перша викладка: спершу на сервері .env (deploy/env.example) і теки — див. docs/31-deploy.md.
set -eu
HOST=${HOST:-root@45.129.97.102}
REMOTE=/root/academybooking

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Є незакомічені зміни: на сервер піде лише закомічене. Закомітьте їх і запустіть знову."; exit 1
fi
REV=$(git rev-parse --short HEAD)

echo "→ Копіюю закомічений код ($REV) на $HOST:$REMOTE"
git archive --format=tar HEAD | gzip \
  | ssh "$HOST" "mkdir -p $REMOTE && tar xzf - -C $REMOTE && chmod +x $REMOTE/deploy/*.sh && echo $REV > $REMOTE/REVISION"

echo "→ Збираю образ і перезапускаю (кілька хвилин: у збірці тести)"
ssh "$HOST" "cd $REMOTE && sh deploy/release.sh"
