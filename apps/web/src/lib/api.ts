import type { ApiErrorBody, ErrorCode } from '@life-os/contracts';

/** API 에러 (서버 표준 에러 형식) */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }

  /** VALIDATION_FAILED의 필드별 오류 → { field: message } */
  fieldErrors(): Record<string, string> {
    const issues = (this.details?.issues ?? []) as { path: string; message: string }[];
    return Object.fromEntries(issues.map((i) => [i.path, i.message]));
  }
}

const BASE = '/api/v1';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

let csrfPromise: Promise<string> | null = null;
async function csrfToken(force = false): Promise<string> {
  const existing = readCookie('lifeos_csrf');
  if (existing && !force) return existing;
  csrfPromise ??= fetch(`${BASE}/auth/csrf`, { credentials: 'same-origin' })
    .then((r) => r.json() as Promise<{ csrfToken: string }>)
    .then((b) => b.csrfToken)
    .finally(() => {
      csrfPromise = null;
    });
  return csrfPromise;
}

/** 여러 요청이 동시에 401을 받아도 refresh는 한 번만 (single-flight) */
let refreshPromise: Promise<boolean> | null = null;
function refreshSession(): Promise<boolean> {
  refreshPromise ??= (async () => {
    const res = await fetch(`${BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': await csrfToken() },
    });
    if (res.ok) return true;
    // 다른 탭이 먼저 회전한 경우: 공유 쿠키가 이미 갱신되어 있으므로 원 요청을 재시도하면 된다
    if (res.status === 409) return true;
    return false;
  })().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

export async function api<T>(path: string, options: RequestOptions = {}, attempt = 0): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  // FormData(파일 업로드)는 브라우저가 multipart 경계를 포함한 Content-Type을 설정한다
  if (options.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (UNSAFE.has(method)) headers['X-CSRF-Token'] = await csrfToken();

  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : isForm ? (options.body as FormData) : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', '서버에 연결할 수 없습니다. 네트워크 상태를 확인하세요');
  }

  if (res.ok) {
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
  const err = new ApiError(res.status, body?.error.code ?? 'INTERNAL', body?.error.message ?? '요청을 처리하지 못했습니다', body?.error.details);

  if (attempt === 0) {
    if (res.status === 401 && err.code === 'UNAUTHENTICATED' && !path.startsWith('/auth/')) {
      if (await refreshSession()) return api<T>(path, options, 1);
    }
    if (err.code === 'CSRF_INVALID') {
      await csrfToken(true);
      return api<T>(path, options, 1);
    }
  }
  throw err;
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

/** 파일 내려받기 (문서). 로그인 만료면 한 번 새로 받고 다시 시도한다. 파일 이름은 Content-Disposition에서 */
export async function apiDownload(path: string, attempt = 0): Promise<{ blob: Blob; fileName: string | null }> {
  let res: Response;
  try {
    res = await fetch(BASE + path, { credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', '서버에 연결할 수 없습니다. 네트워크 상태를 확인하세요');
  }
  if (res.ok) {
    const cd = res.headers.get('Content-Disposition') ?? '';
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd);
    return { blob: await res.blob(), fileName: m ? decodeURIComponent(m[1]!) : null };
  }
  const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
  const err = new ApiError(res.status, body?.error.code ?? 'INTERNAL', body?.error.message ?? '파일을 받지 못했습니다');
  if (attempt === 0 && res.status === 401 && err.code === 'UNAUTHENTICATED' && (await refreshSession())) return apiDownload(path, 1);
  throw err;
}

/** 받은 파일을 브라우저 다운로드로 저장 */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
