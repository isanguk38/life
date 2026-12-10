# Life OS API (NestJS). Phase 1: 단순성을 위해 빌드된 워크스페이스 전체를 실행 이미지로 사용한다.
# 이미지 경량화(pnpm deploy + prisma generate 분리)는 Phase 7에서 진행.
FROM node:22-alpine AS build
RUN apk add --no-cache openssl && corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm build:packages && pnpm --filter @life-os/api build

FROM node:22-alpine AS run
RUN apk add --no-cache openssl && corepack enable
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
EXPOSE 4000
# 기동 시 마이그레이션 적용 후 서버 실행
CMD ["sh", "-c", "cd packages/database && npx prisma migrate deploy && cd /app/apps/api && node dist/main.js"]
