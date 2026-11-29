# syntax=docker/dockerfile:1.7
#   docker build -f apps/api/Dockerfile -t dineflow-api .
#   docker run --env-file .env -p 3001:3001 dineflow-api                      # HTTP API
#   docker run --env-file .env dineflow-api npx prisma migrate deploy          # release step (needs MIGRATION_DATABASE_URL)

FROM node:22-bookworm-slim AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN pnpm install --no-frozen-lockfile --filter "@dineflow/api..."
RUN pnpm --filter @dineflow/shared build \
 && pnpm --filter @dineflow/api exec prisma generate \
 && pnpm --filter @dineflow/api build
RUN pnpm --filter @dineflow/api deploy --legacy --prod /out \
 && cd /out && ./node_modules/.bin/prisma generate

FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
