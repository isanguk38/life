# Life OS Web (Next.js). rewrites 대상(API 주소)은 빌드 시점에 결정되므로 빌드 인자로 받는다.
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /app
# Compose는 API_INTERNAL_URL(http://api:4000), Render는 API_INTERNAL_HOST(사설망 호스트)를 넘긴다
ARG API_INTERNAL_URL=
ARG API_INTERNAL_HOST=
ARG API_INTERNAL_PORT=4000
ENV API_INTERNAL_URL=$API_INTERNAL_URL API_INTERNAL_HOST=$API_INTERNAL_HOST API_INTERNAL_PORT=$API_INTERNAL_PORT NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @life-os/contracts build && pnpm --filter @life-os/web build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
