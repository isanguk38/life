#!/bin/sh
# Render 배포용 API·워커 시작 스크립트 (render.yaml의 dockerCommand).
# Render는 서비스끼리 환경변수 값을 이어 붙일 수 없어서, 여기서 DB·S3 주소를 만든 뒤
# 마이그레이션을 적용하고 앱을 실행한다. 사용: render-start.sh main | worker
set -e

if [ -z "$DATABASE_URL" ]; then
  : "${POSTGRES_HOST:?POSTGRES_HOST가 필요합니다}"
  : "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD가 필요합니다}"
  # 생성된 비밀번호에 + / = 가 들어갈 수 있어 URL 인코딩한다
  PG_PASS=$(node -e 'process.stdout.write(encodeURIComponent(process.env.POSTGRES_PASSWORD))')
  export DATABASE_URL="postgresql://${POSTGRES_USER:-lifeos}:${PG_PASS}@${POSTGRES_HOST}:${POSTGRES_PORT:-5432}/${POSTGRES_DB:-lifeos}?schema=public"
fi

if [ -z "$S3_ENDPOINT" ] && [ -n "$S3_HOST" ]; then
  export S3_ENDPOINT="http://${S3_HOST}:${S3_PORT:-9000}"
fi

# DB 서비스가 아직 뜨는 중일 수 있어 마이그레이션을 몇 번 다시 시도한다.
# API와 워커가 동시에 실행해도 Prisma가 DB 잠금으로 한 번만 적용한다.
cd /app/packages/database
i=0
until npx prisma migrate deploy; do
  i=$((i + 1))
  if [ "$i" -ge 12 ]; then
    echo "마이그레이션 실패: DB에 연결할 수 없습니다" >&2
    exit 1
  fi
  echo "DB 준비 대기 중... (${i}/12)"
  sleep 5
done

cd /app/apps/api
exec node "dist/${1:-main}.js"
