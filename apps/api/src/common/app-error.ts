import { ErrorCode } from '@life-os/contracts';

/** 애플리케이션 표준 에러. 필터가 { error: { code, message, details } }로 변환한다. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly status: number,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const Errors = {
  unauthenticated: () => new AppError('UNAUTHENTICATED', 401, '로그인이 필요합니다'),
  notFound: (what = '리소스') => new AppError('NOT_FOUND', 404, `${what}를 찾을 수 없습니다`),
  workspaceForbidden: () => new AppError('WORKSPACE_FORBIDDEN', 403, '이 공간에 접근할 권한이 없습니다'),
  roleInsufficient: (required: string) =>
    new AppError('ROLE_INSUFFICIENT', 403, '이 작업을 할 권한이 없습니다', { requiredRole: required }),
};
