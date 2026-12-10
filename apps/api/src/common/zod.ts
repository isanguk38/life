import { PipeTransform, applyDecorators } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';
import { AppError } from './app-error';

/** Zod 스키마로 입력을 검증·변환하는 파이프. 실패 시 400 VALIDATION_FAILED */
export class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) {
      throw new AppError('VALIDATION_FAILED', 400, '입력값이 올바르지 않습니다', {
        issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    return result.data;
  }
}

export const zod = <T extends z.ZodType>(schema: T) => new ZodPipe(schema);

function toSchemaObject(schema: z.ZodType): Record<string, unknown> {
  try {
    return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  } catch {
    return { type: 'object' };
  }
}

/** Swagger 문서에 Zod 스키마를 요청 본문으로 표시한다. */
export const ApiZodBody = (schema: z.ZodType) => applyDecorators(ApiBody({ schema: toSchemaObject(schema) as never }));

/** Swagger 문서에 Zod 객체 스키마의 각 필드를 쿼리 파라미터로 표시한다. */
export const ApiZodQuery = (schema: z.ZodObject) =>
  applyDecorators(
    ...Object.keys(schema.shape).map((name) => ApiQuery({ name, required: false })),
  );
