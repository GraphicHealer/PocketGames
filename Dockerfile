# Game server image: plain HTTP/WebSocket container, meant to sit behind an
# HTTPS/WSS reverse proxy or secure tunnel chosen by the deployer.
# Base image is patch-pinned; updates are applied deliberately via dependency PRs.
ARG NODE_IMAGE=node:26.15.1-bookworm-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app

COPY .npmrc package.json package-lock.json ./
COPY packages/protocol/package.json packages/protocol/
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci

COPY tsconfig.base.json ./
COPY packages/protocol packages/protocol
COPY server server
COPY games games
RUN npm run build -w @pocket-games/protocol \
  && npm run build -w @pocket-games/server \
  && npm prune --omit=dev

FROM ${NODE_IMAGE}
# Release version flows in from the git/release tag at build time — no
# source edits to cut a release. 'dev' marks uncut builds.
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION}
WORKDIR /app

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/protocol/package.json packages/protocol/package.json
COPY --from=build /app/packages/protocol/dist packages/protocol/dist
COPY --from=build /app/server/package.json server/package.json
COPY --from=build /app/server/dist server/dist

# Run as the non-root user shipped with the node image. /data is the only
# writable path: mount a volume there for the SQLite database. Ownership is
# set here so freshly initialized volumes inherit it.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
ENV PORT=8080 \
    HOST=0.0.0.0 \
    DB_PATH=/data/pocket-games.db
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/dist/index.js"]
