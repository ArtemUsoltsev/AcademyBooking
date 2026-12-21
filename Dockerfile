# Демо-стенд AcademyBooking: прототипний бекенд (Node 24 запускає TypeScript без збірки) + зібраний інтерфейс.
# Збирається на сервері: docker-compose build (deploy/deploy.sh).
FROM node:24-alpine AS build
LABEL service=academybooking
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY api api
COPY data data
COPY design design
COPY server server
COPY web web
# Тести правил і контракту: якщо впадуть, образ не збереться і старий контейнер працюватиме далі.
RUN npm test -w server && npm run build -w web

FROM node:24-alpine
LABEL service=academybooking
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787 \
    BASE_PATH=/booking \
    DB_PATH=/data/academybooking.sqlite \
    BACKUP_DIR=/backup \
    WEB_DIR=/app/web/dist \
    NODE_OPTIONS="--disable-warning=ExperimentalWarning --max-old-space-size=160"
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
# Лише залежності сервера, без інструментів розробки й без бібліотек інтерфейсу (він уже зібраний).
RUN npm ci --omit=dev --workspace server --include-workspace-root=false --no-audit --no-fund && npm cache clean --force
COPY api/openapi.yaml api/openapi.yaml
COPY data/halls.json data/halls.json
COPY server/src server/src
COPY --from=build /app/web/dist web/dist
RUN mkdir -p /data /backup && chown node:node /data /backup
USER node
WORKDIR /app/server
EXPOSE 8787
# Перевірка запускає окремий процес node, тож не частіше ніж раз на 2 хвилини (1 vCPU на сервері).
HEALTHCHECK --interval=2m --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/booking/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/main.ts"]
