# Web (APP=web, port 3000) or admin console (APP=admin, port 3001).
FROM node:22-slim AS build
ARG APP=web
ARG BAYYINAH_API_ORIGIN=http://api:8000
ENV NEXT_TELEMETRY_DISABLED=1 BAYYINAH_API_ORIGIN=${BAYYINAH_API_ORIGIN}
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
COPY apps/admin ./apps/admin
RUN pnpm install --frozen-lockfile && pnpm --filter @bayyinah/${APP} build

FROM node:22-slim
ARG APP=web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 APP=${APP}
WORKDIR /repo
COPY --from=build /repo /repo
USER node
EXPOSE 3000 3001
CMD ["sh", "-c", "cd apps/$APP && exec node_modules/.bin/next start --port ${PORT:-3000} --hostname 0.0.0.0"]
