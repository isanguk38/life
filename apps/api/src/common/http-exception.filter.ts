import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { ApiErrorBody, ErrorCode } from '@life-os/contracts';
import type { Response } from 'express';
import { AppError } from './app-error';

/** 모든 예외를 표준 에러 형식으로 변환한다. 내부 오류 상세는 로그에만 남긴다. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.toResponse(exception);
    if (status >= 500) this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    res.status(status).json(body);
  }

  private toResponse(exception: unknown): { status: number; body: ApiErrorBody } {
    if (exception instanceof AppError) {
      return {
        status: exception.status,
        body: { error: { code: exception.code, message: exception.message, details: exception.details } },
      };
    }
    if (exception instanceof ThrottlerException) {
      return { status: 429, body: { error: { code: 'RATE_LIMITED', message: '요청이 너무 많습니다. 잠시 후 다시 시도하세요' } } };
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status === 413) {
        return { status, body: { error: { code: 'FILE_TOO_LARGE', message: '파일이 너무 큽니다 (최대 5MB)' } } };
      }
      const code: ErrorCode = status === 404 ? 'NOT_FOUND' : status === 401 ? 'UNAUTHENTICATED' : status === 400 ? 'VALIDATION_FAILED' : 'INTERNAL';
      const message = status === 404 ? '요청한 경로를 찾을 수 없습니다' : exception.message;
      return { status, body: { error: { code, message } } };
    }
    return { status: 500, body: { error: { code: 'INTERNAL', message: '서버 오류가 발생했습니다' } } };
  }
}
