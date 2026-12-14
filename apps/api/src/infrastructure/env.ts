import { z } from 'zod';

/**
 * 쉼표로 구분한 Origin 목록을 정규화한다 (끝 슬래시·경로 제거). 잘못된 항목이 하나라도 있으면 빈 배열.
 * 순수 함수: env 검증과 CSRF 검사가 같이 쓴다.
 */
export function parseOrigins(value: string): string[] {
  const items = value.split(',').map((v) => v.trim()).filter(Boolean);
  const out: string[] = [];
  for (const item of items) {
    let url: URL;
    try {
      url = new URL(item);
    } catch {
      return [];
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return [];
    out.push(url.origin);
  }
  return out;
}

/** .env에 `KEY=`처럼 비워 둔 값은 설정하지 않은 것으로 본다 */
const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

/** 환경변수 스키마. 누락·형식 오류 시 서버가 시작되지 않는다. */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET은 32자 이상이어야 합니다'),
  /** 허용할 웹 Origin. 여러 개면 쉼표로 구분 (예: 공개 HTTPS 주소 + http://localhost:8080) */
  WEB_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .refine((v) => parseOrigins(v).length > 0, 'WEB_ORIGIN에 올바른 주소(https://… 또는 http://…)가 필요합니다'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** 인증 라우트 분당 허용 횟수 (IP 기준) */
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).default(10),
  /** 전역 분당 허용 횟수 (IP 기준) */
  GLOBAL_RATE_LIMIT: z.coerce.number().int().min(1).default(300),
  /** Express trust proxy 설정. 로컬 Next 프록시는 loopback, Docker+Nginx는 uniquelocal */
  TRUST_PROXY: z.string().default('loopback'),
  /** S3 호환 파일 저장소. 엔드포인트·키가 없으면 파일 업로드는 503 FILE_STORAGE_UNAVAILABLE */
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().min(3).max(63).default('lifeos'),
  S3_ACCESS_KEY: z.string().min(1).optional(),
  S3_SECRET_KEY: z.string().min(1).optional(),
  /**
   * 백그라운드 작업(Outbox 이벤트 처리, 자동화 실행, 스케줄러).
   * inline: 이 프로세스 안에서 처리 (개발 기본), off: 처리하지 않음 (API만 띄우고 별도 워커 `node dist/worker.js`가 처리, 테스트).
   * 여러 프로세스가 동시에 돌아도 FOR UPDATE SKIP LOCKED·unique 키로 같은 작업을 나눠 가지지 않는다.
   */
  BACKGROUND_WORKER: z.enum(['inline', 'off']).default('inline'),
  /** Outbox·자동화 실행 대기열 확인 간격 (밀리초) */
  WORKER_POLL_MS: z.coerce.number().int().min(100).default(1000),
  /** 스케줄러(일일 작업·정해진 시간 규칙) 확인 간격 (밀리초) */
  SCHEDULER_POLL_MS: z.coerce.number().int().min(1000).default(30000),
  /**
   * Web Push VAPID 키 (Phase 5). 둘 다 없으면 휴대폰 알림이 꺼진다. 만들기: npx web-push generate-vapid-keys
   * 키를 바꾸면 기존 구독은 모두 다시 켜야 한다.
   */
  VAPID_PUBLIC_KEY: z.preprocess(emptyToUndefined, z.string().min(40).optional()),
  VAPID_PRIVATE_KEY: z.preprocess(emptyToUndefined, z.string().min(20).optional()),
  /** 푸시 서비스가 문제 시 연락할 주소 (mailto: 또는 https:) */
  /**
   * 문서 파일 암호화 키 (Phase 6): base64로 인코딩한 32바이트. 없으면 문서 업로드·다운로드만 503.
   * 만들기: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))". 잃어버리면 기존 문서를 열 수 없다
   */
  FILE_ENCRYPTION_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'FILE_ENCRYPTION_KEY는 base64로 인코딩한 32바이트여야 합니다')
      .optional(),
  ),
  /** 키 교체 중 이전 문서 키 (Phase 7). 읽을 때만 쓰고, ops-cli rotate-file-key가 새 키로 다시 암호화한다 */
  FILE_ENCRYPTION_KEY_PREVIOUS: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'FILE_ENCRYPTION_KEY_PREVIOUS는 base64로 인코딩한 32바이트여야 합니다')
      .optional(),
  ),
  /** /api/v1/metrics Bearer 토큰 (Phase 7). 비우면 지표 경로는 404 */
  METRICS_TOKEN: z.preprocess(emptyToUndefined, z.string().min(24, 'METRICS_TOKEN은 24자 이상').optional()),
  /** 백업 파일 암호화 키 (Phase 7, base64 32바이트). 백업·복원 명령에만 필요 */
  BACKUP_ENCRYPTION_KEY: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'BACKUP_ENCRYPTION_KEY는 base64로 인코딩한 32바이트여야 합니다')
      .optional(),
  ),
  VAPID_SUBJECT: z.string().regex(/^(mailto:|https:\/\/)/).default('mailto:admin@localhost'),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`환경변수 설정 오류:\n${issues}\n.env.example을 참고하세요.`);
  }
  cached = parsed.data;
  return cached;
}

export const isProduction = () => env().NODE_ENV === 'production';
