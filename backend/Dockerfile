# ── Stage 1: builder ─────────────────────────────────────────────────────────
# Has the dev dependencies (Prisma CLI, TypeScript). docker-compose also uses
# this stage to run migrations and the demo seed.
FROM node:22-alpine AS builder

# Prisma reads `openssl version` to pick its query engine; the Alpine image has
# the OpenSSL 3 libraries but not the binary, so Prisma would guess wrong.
RUN apk add --no-cache openssl

WORKDIR /app

# Manifests first so the dependency layer is cached between code changes.
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci --ignore-scripts && npx prisma generate

COPY . .
RUN npm run build

# ── Stage 2: production dependencies only ────────────────────────────────────
FROM builder AS prod-deps
# Drop dev dependencies but keep the generated client in node_modules/.prisma.
RUN npm prune --omit=dev --ignore-scripts

# ── Stage 3: runtime ─────────────────────────────────────────────────────────
FROM node:22-alpine AS production

RUN apk add --no-cache openssl

WORKDIR /app
ENV NODE_ENV=production

COPY --chown=node:node package.json ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist

# The official image already has an unprivileged "node" user.
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD wget -qO- http://localhost:3000/api/v1/health || exit 1

CMD ["node", "dist/main"]
