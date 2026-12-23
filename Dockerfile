# Dungeon of CMD - multi-stage build (Node 22 slim)
# build:  docker build -t dungeon-of-cmd .
# run:    docker run -d -p 8088:8088 -v dungeon-data:/app/data --name dungeon dungeon-of-cmd

FROM node:22-bookworm-slim AS build
WORKDIR /app
# better-sqlite3 needs a toolchain when no prebuilt binary matches
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=8088 \
    HOST=0.0.0.0 \
    DB_FILE=/app/data/dungeon.db \
    CLIENT_DIR=/app/dist/client
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/scripts ./scripts
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 8088
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8088)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
