# syntax=docker/dockerfile:1

# ---- build: install everything, compile the server, build the web console, drop dev deps ----
FROM node:22-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY prisma ./prisma
RUN npm ci

COPY tsconfig.json ./
COPY apps ./apps
RUN npx prisma generate && npm run build && npm prune --omit=dev

# ---- runtime: compiled app + production dependencies only ----
FROM node:22-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production

COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/apps/web/dist ./apps/web/dist

USER node
EXPOSE 3000

# Apply pending migrations, then start. Safe to run on every boot: already-applied ones are skipped.
# `exec` makes Node the main process so it receives the stop signal and shuts down cleanly.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/apps/server/src/index.js"]
