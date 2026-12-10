import { z } from 'zod';

/** 환경변수 스키마. 누락·형식 오류 시 서버가 시작되지 않는다. */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET은 32자 이상이어야 합니다'),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** 인증 라우트 분당 허용 횟수 (IP 기준) */
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).default(10),
  /** 전역 분당 허용 횟수 (IP 기준) */
  GLOBAL_RATE_LIMIT: z.coerce.number().int().min(1).default(300),
  /** Express trust proxy 설정. 로컬 Next 프록시는 loopback, Docker+Nginx는 uniquelocal */
  TRUST_PROXY: z.string().default('loopback'),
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
